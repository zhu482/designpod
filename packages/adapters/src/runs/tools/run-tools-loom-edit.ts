import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { normalizeStoryboardAspectRatio } from "@designpod/canvas-contracts";
import type {
  LoomCanvasRecord,
  LoomJsonValue,
  LoomProjectDecisionSource,
  LoomProjectMetaPatchInput,
  LoomProjectStage,
} from "@designpod/canvas-contracts/ipc";
import { summarizeAsset } from "@designpod/studio-engine/design-system";
import type { PresentationAspectRatio } from "@designpod/studio-engine/surgical-edits";
import {
  editCsvTable,
  editPresentationSlide,
  patchWebpageHtml,
} from "@designpod/studio-engine/surgical-edits";
import {
  auditAiSlopSignals,
  hydrateLoomIconsInHtml,
  resolveFfmpegBinary,
} from "@designpod/studio-engine/web-design";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { loomImportFigma } from "./run-tools-loom-figma.js";
import type { LoomCanvasDeltaPayload } from "./run-tools-loom-shared.js";
import {
  applyCanvasOpOnProject,
  claimPrecreatedCanvasCard,
  defaultGeneratingStatusText,
  discardSupersededPrecreatedCard,
  findExistingCardIdByPath,
  getLoomServices,
  inferArtifactKind,
  notifyLoomCanvasUpdated,
  resolveRunLocale,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const execFileAsync = promisify(execFile);

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function rawString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  return items.length > 0 ? items : undefined;
}

function findCardFilePath(state: LoomCanvasRecord, cardId: string): string | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const node of basicNodes) {
    if (!node || typeof node !== "object") continue;
    const rec = node as Record<string, unknown>;
    if (
      rec.id === cardId &&
      typeof rec.projectFilePath === "string" &&
      rec.projectFilePath.trim()
    ) {
      return rec.projectFilePath.trim();
    }
  }
  return undefined;
}

function findBasicNode(
  state: LoomCanvasRecord,
  cardId: string,
): Record<string, unknown> | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const node of basicNodes) {
    if (!node || typeof node !== "object") continue;
    const rec = node as Record<string, unknown>;
    if (rec.id === cardId) return rec;
  }
  return undefined;
}

function findImageCard(
  state: LoomCanvasRecord,
  cardId: string,
): Record<string, unknown> | undefined {
  const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
  for (const img of images) {
    if (!img || typeof img !== "object") continue;
    const rec = img as Record<string, unknown>;
    if (rec.id === cardId) return rec;
  }
  return undefined;
}

function parsePresentationAspectRatio(value: unknown): PresentationAspectRatio | undefined {
  const raw = optString(value);
  if (raw === "16:9" || raw === "4:3" || raw === "9:16" || raw === "1:1") {
    return raw;
  }
  return undefined;
}

function numberList(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const nums = value.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return nums.length > 0 ? nums : undefined;
}

function collectCardVersions(
  state: LoomCanvasRecord,
  cardId: string,
): {
  currentPath?: string;
  versions: Array<Record<string, unknown>>;
} {
  const seen = new Set<string>();
  const versions: Array<Record<string, unknown>> = [];
  const pushVersion = (entry: Record<string, unknown>) => {
    const path = typeof entry.path === "string" ? entry.path.trim() : "";
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const dedupKey = `${id}::${path}`;
    if ((!id && !path) || seen.has(dedupKey)) return;
    seen.add(dedupKey);
    versions.push(entry);
  };

  const targetImage = findImageCard(state, cardId);
  if (targetImage) {
    const currentPath =
      typeof targetImage.path === "string" && targetImage.path.trim()
        ? targetImage.path.trim()
        : undefined;
    const siblingKey =
      typeof targetImage.sourceInstanceId === "string" && targetImage.sourceInstanceId
        ? ("sourceInstanceId" as const)
        : typeof targetImage.parentGroupId === "string" && targetImage.parentGroupId
          ? ("parentGroupId" as const)
          : null;
    const siblingVal = siblingKey ? targetImage[siblingKey] : null;
    const allImages: unknown[] = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
    const family: Record<string, unknown>[] =
      siblingKey && siblingVal
        ? allImages.filter(
            (img): img is Record<string, unknown> =>
              Boolean(img && typeof img === "object") &&
              (img as Record<string, unknown>)[siblingKey] === siblingVal,
          )
        : [targetImage];
    for (const img of family) {
      pushVersion({
        id: img.id,
        path: img.path,
        isPrimary: img.isPrimary === true || img.embeddedInSource === true || img.id === cardId,
        ...(typeof img.model === "string" ? { model: img.model } : {}),
        ...(typeof img.prompt === "string" ? { prompt: img.prompt } : {}),
        ...(typeof img.createdAt === "number" ? { createdAt: img.createdAt } : {}),
      });
      if (Array.isArray(img.resultHistory)) {
        for (const h of img.resultHistory) {
          if (!h || typeof h !== "object") continue;
          const hr = h as Record<string, unknown>;
          pushVersion({
            id: typeof hr.id === "string" ? hr.id : undefined,
            path: hr.path,
            isPrimary: hr.path === currentPath,
            ...(typeof hr.model === "string" ? { model: hr.model } : {}),
            ...(typeof hr.prompt === "string" ? { prompt: hr.prompt } : {}),
            ...(typeof hr.createdAt === "number" ? { createdAt: hr.createdAt } : {}),
          });
        }
      }
    }
    return { ...(currentPath ? { currentPath } : {}), versions };
  }

  const node = findBasicNode(state, cardId);
  if (!node) {
    return { versions };
  }
  const currentPath =
    typeof node.projectFilePath === "string" && node.projectFilePath.trim()
      ? node.projectFilePath.trim()
      : undefined;
  const primaryId =
    typeof node.primaryVersionId === "string" && node.primaryVersionId.trim()
      ? node.primaryVersionId.trim()
      : undefined;
  if (currentPath) {
    pushVersion({
      id: primaryId ?? `${cardId}-current`,
      path: currentPath,
      isPrimary: true,
    });
  }
  const combined = [
    ...(Array.isArray(node.videoResults) ? node.videoResults : []),
    ...(Array.isArray(node.resultHistory) ? node.resultHistory : []),
  ];
  for (const item of combined) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const recPath = typeof rec.path === "string" ? rec.path.trim() : "";
    const recId = typeof rec.id === "string" ? rec.id.trim() : undefined;
    pushVersion({
      id: recId,
      path: recPath,
      isPrimary:
        (primaryId ? recId === primaryId : false) ||
        (Boolean(currentPath) && recPath === currentPath),
      ...(typeof rec.model === "string" ? { model: rec.model } : {}),
      ...(typeof rec.prompt === "string" ? { prompt: rec.prompt } : {}),
      ...(typeof rec.createdAt === "number" ? { createdAt: rec.createdAt } : {}),
    });
  }
  return { ...(currentPath ? { currentPath } : {}), versions };
}

async function resolveCardFile(
  ctx: RunContext,
  scopedKey: string,
  projectId: string | undefined,
  cardId: string | undefined,
  explicitPath: string | undefined,
): Promise<{ projectId: string; cardId: string; filePath: string }> {
  const id = cardId?.trim() ?? "";
  if (!id) throw new Error("card_id is required.");
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  const targetProjectId = await resolveTargetProjectId(canvasStore, scopedKey, projectId);
  let filePath = explicitPath?.trim();
  if (!filePath) {
    const snap = await canvasStore.getCanvasState(scopedKey, targetProjectId);
    filePath = findCardFilePath((snap.state ?? {}) as LoomCanvasRecord, id);
  }
  if (!filePath) {
    throw new Error(`Card "${id}" has no linked file and file_path was not provided.`);
  }
  return { projectId: targetProjectId, cardId: id, filePath };
}

function buildQueuedCanvasSpatialOp(args: Record<string, unknown>): LoomCanvasRecord {
  const action = optString(args.action) ?? "";
  const cardId = optString(args.card_id);
  const title = optString(args.title);

  switch (action) {
    case "move": {
      if (!cardId || typeof args.x !== "number" || typeof args.y !== "number") {
        throw new Error("card_id, x, and y are required for action='move'.");
      }
      return { type: "move", id: cardId, x: args.x, y: args.y };
    }

    case "resize": {
      const hasWidth =
        typeof args.width === "number" && Number.isFinite(args.width) && args.width > 0;
      const hasHeight =
        typeof args.height === "number" && Number.isFinite(args.height) && args.height > 0;
      if (!cardId || (!hasWidth && !hasHeight)) {
        throw new Error(
          "card_id and positive width and/or height are required for action='resize'.",
        );
      }
      return {
        type: "resize",
        id: cardId,
        ...(hasWidth ? { width: args.width as number } : {}),
        ...(hasHeight ? { height: args.height as number } : {}),
      };
    }

    case "rename": {
      if (!cardId || !title) {
        throw new Error("card_id and title are required for action='rename'.");
      }
      return { type: "rename", id: cardId, title };
    }

    case "duplicate": {
      if (!cardId) throw new Error("card_id is required for action='duplicate'.");
      return {
        type: "duplicate",
        id: cardId,
        ...(title ? { title } : {}),
        ...(typeof args.offset_x === "number" && Number.isFinite(args.offset_x)
          ? { offsetX: args.offset_x }
          : {}),
        ...(typeof args.offset_y === "number" && Number.isFinite(args.offset_y)
          ? { offsetY: args.offset_y }
          : {}),
      };
    }

    case "delete": {
      if (!cardId) throw new Error("card_id is required for action='delete'.");
      return { type: "delete", id: cardId };
    }

    case "align": {
      const ids = stringList(args.card_ids);
      const mode = optString(args.align_mode);
      if (!ids || ids.length < 2 || !mode) {
        throw new Error("card_ids (>=2) and align_mode are required for action='align'.");
      }
      return { type: "align", ids, mode };
    }

    case "auto_layout": {
      const requestedMode = optString(args.layout_mode) ?? optString(args.mode);
      return {
        type: "auto-layout",
        ...(requestedMode === "type" ? { mode: "type" } : { mode: "flow" }),
      };
    }

    case "group": {
      const memberIds = stringList(args.card_ids);
      if (!memberIds || memberIds.length === 0) {
        throw new Error("card_ids is required for action='group'.");
      }
      return {
        type: "group",
        ...(optString(args.group_id) ? { id: optString(args.group_id) } : {}),
        ...(optString(args.name) ? { name: optString(args.name) } : {}),
        memberIds,
      };
    }

    case "rename_group": {
      const id = optString(args.group_id) ?? cardId;
      const name = optString(args.name);
      if (!id || !name)
        throw new Error("group_id and name are required for action='rename_group'.");
      return { type: "rename-group", id, name };
    }

    case "ungroup": {
      const id = optString(args.group_id) ?? cardId;
      if (!id) throw new Error("group_id is required for action='ungroup'.");
      return { type: "ungroup", id };
    }

    case "connect":
    case "disconnect": {
      const from = optString(args.from_card_id);
      const to = optString(args.to_card_id);
      if (!from || !to) {
        throw new Error(`from_card_id and to_card_id are required for action='${action}'.`);
      }
      return { type: action, from, to };
    }

    case "pause_edge":
    case "resume_edge": {
      const id = optString(args.edge_id);
      const from = optString(args.from_card_id);
      const to = optString(args.to_card_id);
      if (!id && (!from || !to)) {
        throw new Error(`Provide edge_id or from_card_id + to_card_id for action='${action}'.`);
      }
      return {
        type: action === "pause_edge" ? "pause-edge" : "resume-edge",
        ...(id ? { id } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      };
    }

    case "refresh_downstream": {
      if (!cardId) throw new Error("card_id is required for action='refresh_downstream'.");
      return {
        type: "refresh-downstream",
        id: cardId,
        onlyStale: args.only_stale !== false,
      };
    }

    case "viewport": {
      const mode = optString(args.viewport_mode) ?? optString(args.mode);
      if (
        mode !== "fit_view" &&
        mode !== "zoom_in" &&
        mode !== "zoom_out" &&
        mode !== "zoom_to" &&
        mode !== "focus"
      ) {
        throw new Error(
          "mode must be one of fit_view, zoom_in, zoom_out, zoom_to, focus for action='viewport'.",
        );
      }
      const zoom =
        typeof args.zoom === "number" && Number.isFinite(args.zoom) ? args.zoom : undefined;
      if (mode === "zoom_to" && zoom === undefined) {
        throw new Error("zoom (number 0.1–3) is required for viewport mode='zoom_to'.");
      }
      const nodeIds = stringList(args.card_ids) ?? (cardId ? [cardId] : undefined);
      if (mode === "focus" && (!nodeIds || nodeIds.length === 0)) {
        throw new Error("card_id or card_ids is required for viewport mode='focus'.");
      }
      return {
        type: "viewport",
        mode,
        ...(zoom !== undefined ? { zoom } : {}),
        ...(nodeIds ? { nodeIds } : {}),
        ...(typeof args.select === "boolean" ? { select: args.select } : {}),
      };
    }

    case "view_settings": {
      const background = optString(args.background);
      const tone = optString(args.tone);
      const connectionsVisible =
        typeof args.connections_visible === "boolean" ? args.connections_visible : undefined;
      if (
        background !== undefined &&
        background !== "dots" &&
        background !== "grid" &&
        background !== "none"
      ) {
        throw new Error("background must be one of dots, grid, none.");
      }
      if (
        tone !== undefined &&
        tone !== "default" &&
        tone !== "warm-gray" &&
        tone !== "cool-gray"
      ) {
        throw new Error("tone must be one of default, warm-gray, cool-gray.");
      }
      if (background === undefined && tone === undefined && connectionsVisible === undefined) {
        throw new Error(
          "Provide at least one of background, tone, or connections_visible for action='view_settings'.",
        );
      }
      return {
        type: "view-settings",
        ...(background ? { background } : {}),
        ...(tone ? { tone } : {}),
        ...(connectionsVisible !== undefined ? { connectionsVisible } : {}),
      };
    }

    default:
      throw new Error(`Unsupported loom_canvas action: "${action}".`);
  }
}

function buildQueuedStoryboardOp(args: Record<string, unknown>): LoomCanvasRecord {
  const action = optString(args.action) ?? "";
  const cardId = optString(args.card_id);
  const title = optString(args.title);

  switch (action) {
    case "create": {
      const plan: Record<string, unknown> = {
        ...(optString(args.aspect_ratio) ? { aspectRatio: optString(args.aspect_ratio) } : {}),
        ...(rawString(args.visual_style) !== undefined
          ? { visualStyle: rawString(args.visual_style) }
          : {}),
        ...(Array.isArray(args.shots) ? { shots: args.shots } : {}),
        ...(Array.isArray(args.assets) ? { assets: args.assets } : {}),
      };
      return {
        type: "add-storyboard",
        ...(cardId ? { id: cardId } : {}),
        ...(title ? { title } : {}),
        plan: plan as LoomJsonValue,
        ...(typeof args.x === "number" ? { x: args.x } : {}),
        ...(typeof args.y === "number" ? { y: args.y } : {}),
      };
    }

    case "update": {
      if (!cardId) throw new Error("card_id is required for action='update'.");
      return {
        type: "update-storyboard",
        id: cardId,
        action: optString(args.storyboard_action) ?? "update",
        ...(title ? { title } : {}),
        ...(optString(args.aspect_ratio) ? { aspectRatio: optString(args.aspect_ratio) } : {}),
        ...(rawString(args.visual_style) !== undefined
          ? { visualStyle: rawString(args.visual_style) }
          : {}),
        ...(typeof args.shot_index === "number" ? { shotIndex: args.shot_index } : {}),
        ...(optString(args.shot_id) ? { shotId: optString(args.shot_id) } : {}),
        ...(args.shot && typeof args.shot === "object" ? { shot: args.shot as LoomJsonValue } : {}),
        ...(args.asset && typeof args.asset === "object"
          ? { asset: args.asset as LoomJsonValue }
          : {}),
      };
    }

    default:
      throw new Error(`Unsupported loom_storyboard action: "${action}".`);
  }
}

export async function loomMediaUpdateVisual(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const cardId = optString(call.args.card_id);
  if (!cardId) return call.finish({ error: "card_id is required for action='update_visual'." });
  const title = optString(call.args.title);
  const models = stringList(call.args.models);
  const requestedProjectId = optString(call.args.project_id);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, requestedProjectId, {
      type: "update-visual",
      id: cardId,
      ...(title ? { title } : {}),
      ...(rawString(call.args.prompt) !== undefined ? { prompt: rawString(call.args.prompt) } : {}),
      ...(rawString(call.args.negative_prompt) !== undefined
        ? { negativePrompt: rawString(call.args.negative_prompt) }
        : {}),
      ...(models ? { models } : {}),
      ...(optString(call.args.ratio) ? { ratio: optString(call.args.ratio) } : {}),
      ...(optString(call.args.resolution) ? { resolution: optString(call.args.resolution) } : {}),
      ...(typeof call.args.image_count === "number" ? { imageCount: call.args.image_count } : {}),
      ...(typeof call.args.run === "boolean" ? { run: call.args.run } : {}),
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: applied.touchedNodeIds,
      phase: "updated",
    });
    return call.finish({
      ok: true,
      action: "update_visual",
      ...applied,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export async function loomUpdateSlide(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const requestedProjectId = optString(call.args.project_id);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const target = await resolveCardFile(
      ctx,
      scoped.key,
      requestedProjectId,
      optString(call.args.card_id),
      optString(call.args.file_path),
    );
    const file = await canvasStore.readTextFile(scoped.key, target.filePath);
    const slideActionRaw = optString(call.args.slide_action);
    const slideAction =
      slideActionRaw === "add" ||
      slideActionRaw === "delete" ||
      slideActionRaw === "reorder" ||
      slideActionRaw === "set_aspect_ratio"
        ? slideActionRaw
        : "update";
    const aspectRatio = parsePresentationAspectRatio(call.args.aspect_ratio);
    if (slideAction === "set_aspect_ratio" && !aspectRatio) {
      return call.finish({
        error: "aspect_ratio must be one of '16:9', '4:3', '9:16', '1:1' for set_aspect_ratio.",
      });
    }
    const edited = editPresentationSlide(file.content, {
      action: slideAction,
      slideIndex: typeof call.args.slide_index === "number" ? call.args.slide_index : undefined,
      fromIndex: typeof call.args.from_index === "number" ? call.args.from_index : undefined,
      toIndex: typeof call.args.to_index === "number" ? call.args.to_index : undefined,
      order: numberList(call.args.order),
      aspectRatio,
      title: rawString(call.args.title),
      bodyHtml: rawString(call.args.body_html),
      speakerNotes: rawString(call.args.speaker_notes),
    });
    await canvasStore.writeFile({
      agentId: scoped.key,
      path: target.filePath,
      text: edited.html,
    });
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, target.projectId, {
      type: "touch-card",
      id: target.cardId,
      note: `slide:${edited.action}:${edited.slideIndex}`,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: [target.cardId],
      phase: "updated",
    });
    return call.finish({
      ok: true,
      action: "update_slide",
      slideAction: edited.action,
      projectId: applied.projectId,
      cardId: target.cardId,
      filePath: target.filePath,
      slideIndex: edited.slideIndex,
      slideCount: edited.slideCount,
      ...(edited.aspectRatio ? { aspectRatio: edited.aspectRatio } : {}),
      revision: applied.revision,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export async function loomPatchWebpage(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const requestedProjectId = optString(call.args.project_id);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const target = await resolveCardFile(
      ctx,
      scoped.key,
      requestedProjectId,
      optString(call.args.card_id),
      optString(call.args.file_path),
    );
    const file = await canvasStore.readTextFile(scoped.key, target.filePath);
    const patched = patchWebpageHtml(file.content, {
      find: rawString(call.args.find),
      replace: rawString(call.args.replace),
      appendBody: rawString(call.args.append_body),
    });
    await canvasStore.writeFile({
      agentId: scoped.key,
      path: target.filePath,
      text: patched.html,
    });
    const slopIssues = auditAiSlopSignals(patched.html);
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, target.projectId, {
      type: "touch-card",
      id: target.cardId,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: [target.cardId],
      phase: "updated",
    });
    return call.finish({
      ok: true,
      action: "patch",
      mode: patched.mode,
      projectId: applied.projectId,
      cardId: target.cardId,
      filePath: target.filePath,
      revision: applied.revision,
      ...(slopIssues.length > 0
        ? {
            auditWarnings: slopIssues.map((issue) => ({
              code: issue.code,
              severity: issue.severity,
              message: issue.message,
            })),
          }
        : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export async function loomPatchTable(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const requestedProjectId = optString(call.args.project_id);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const cardId = optString(call.args.card_id);
    const tableAction = optString(call.args.table_action);
    if (!cardId) return call.finish({ error: "card_id is required for action='patch_table'." });
    if (
      tableAction !== "add_row" &&
      tableAction !== "update_cell" &&
      tableAction !== "update_row" &&
      tableAction !== "delete_row" &&
      tableAction !== "add_column" &&
      tableAction !== "delete_column" &&
      tableAction !== "sort"
    ) {
      return call.finish({
        error:
          "table_action must be one of add_row, update_cell, update_row, delete_row, add_column, delete_column, sort.",
      });
    }
    const targetProjectId = await resolveTargetProjectId(
      canvasStore,
      scoped.key,
      requestedProjectId,
    );
    const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
    const existingState = (snap.state ?? {}) as LoomCanvasRecord;
    const node = findBasicNode(existingState, cardId);
    let filePath = optString(call.args.file_path) ?? findCardFilePath(existingState, cardId);
    if (!filePath && !node) {
      return call.finish({ error: `Table card "${cardId}" not found on canvas.` });
    }
    let currentCsv = typeof node?.text === "string" ? node.text : "";
    if (filePath) {
      try {
        currentCsv = (await canvasStore.readTextFile(scoped.key, filePath)).content;
      } catch {
        // fall back to inline node text
      }
    } else {
      filePath = `outputs/tables/${cardId}.csv`;
    }
    const edited = editCsvTable(currentCsv, {
      action: tableAction,
      rowIndex: typeof call.args.row_index === "number" ? call.args.row_index : undefined,
      column:
        typeof call.args.column === "number" || typeof call.args.column === "string"
          ? call.args.column
          : undefined,
      value: typeof call.args.value === "string" ? call.args.value : undefined,
      values: Array.isArray(call.args.values)
        ? call.args.values.map((v) => String(v ?? ""))
        : call.args.values && typeof call.args.values === "object"
          ? (call.args.values as Record<string, unknown>)
          : undefined,
      columnName: optString(call.args.column_name),
      defaultValue:
        typeof call.args.default_value === "string" ? call.args.default_value : undefined,
      direction:
        call.args.direction === "desc" || call.args.direction === "asc"
          ? call.args.direction
          : undefined,
    });
    await canvasStore.writeFile({
      agentId: scoped.key,
      path: filePath,
      text: edited.csv,
    });
    const title = optString(call.args.title);
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
      type: "update-card",
      id: cardId,
      ...(title ? { title } : {}),
      file: filePath,
      mime: "text/csv",
      text: edited.csv,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: [cardId],
      phase: "updated",
    });
    return call.finish({
      ok: true,
      action: "patch_table",
      tableAction: edited.action,
      projectId: applied.projectId,
      cardId,
      filePath,
      columns: edited.columns,
      rowCount: edited.rowCount,
      revision: applied.revision,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function loomStoryboard(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const action = optString(call.args.action);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  if (!action) {
    if (pre && !pre.existedBefore) {
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({
      error:
        "action is required (create | update | bind_assets | generate_shots | generate_videos).",
    });
  }
  const requestedProjectId = optString(call.args.project_id) ?? pre?.projectId;
  if (action !== "create" && pre && !pre.existedBefore) {
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, undefined);
  }

  try {
    if (action === "bind_assets") {
      const cardId = optString(call.args.card_id);
      if (!cardId) {
        return call.finish({ error: "card_id is required for action='bind_assets'." });
      }
      if (!Array.isArray(call.args.assets) || call.args.assets.length === 0) {
        return call.finish({
          error: "assets array is required for action='bind_assets'.",
        });
      }
      const services = getLoomServices(ctx.deps.dataDir);
      const personalAssetStore = services.getPersonalAssetStore(ctx.run.spaceId);
      const targetProjectId = await resolveTargetProjectId(
        canvasStore,
        scoped.key,
        requestedProjectId,
      );
      const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
      const node = findBasicNode((snap.state ?? {}) as LoomCanvasRecord, cardId);
      if (!node || node.kind !== "storyboard") {
        return call.finish({ error: `Storyboard card "${cardId}" not found on canvas.` });
      }

      const boundAssets: Array<Record<string, unknown>> = [];
      let latestRevision = snap.revision;
      for (const rawAsset of call.args.assets) {
        if (!rawAsset || typeof rawAsset !== "object" || Array.isArray(rawAsset)) continue;
        const assetRec = { ...(rawAsset as Record<string, unknown>) };
        const rawImagePath =
          typeof assetRec.imagePath === "string"
            ? assetRec.imagePath.trim()
            : typeof assetRec.image_path === "string"
              ? assetRec.image_path.trim()
              : "";
        if (rawImagePath.startsWith("personal-asset:")) {
          const assetId = rawImagePath.slice("personal-asset:".length).trim();
          if (assetId) {
            const { file } = await personalAssetStore.useInWorkspace(canvasStore, {
              agentId: scoped.key,
              assetId,
            });
            assetRec.imagePath = file.path;
            assetRec.referencePath = file.path;
          }
        } else if (rawImagePath) {
          assetRec.imagePath = rawImagePath;
          assetRec.referencePath = rawImagePath;
        }
        delete assetRec.image_path;
        if (typeof assetRec.name !== "string" || !assetRec.name.trim()) continue;
        const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
          type: "update-storyboard",
          id: cardId,
          action: "upsert-asset",
          asset: assetRec as LoomJsonValue,
        });
        latestRevision = applied.revision;
        boundAssets.push(assetRec);
      }

      if (boundAssets.length === 0) {
        return call.finish({ error: "No valid storyboard assets (with name) provided." });
      }
      await notifyLoomCanvasUpdated(ctx, {
        projectId: targetProjectId,
        revision: latestRevision,
        nodeIds: [cardId],
        phase: "updated",
      });
      return call.finish({
        ok: true,
        action,
        projectId: targetProjectId,
        cardId,
        boundCount: boundAssets.length,
        assets: boundAssets,
        revision: latestRevision,
      });
    }

    if (action === "generate_shots") {
      const cardId = optString(call.args.card_id);
      if (!cardId) {
        return call.finish({
          error: "card_id is required for action='generate_shots'.",
        });
      }
      const services = getLoomServices(ctx.deps.dataDir);
      await services.mediaReady;
      const targetProjectId = await resolveTargetProjectId(
        canvasStore,
        scoped.key,
        requestedProjectId,
      );
      const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
      const node = findBasicNode((snap.state ?? {}) as LoomCanvasRecord, cardId);
      const storyboard =
        node && node.kind === "storyboard" && node.storyboard && typeof node.storyboard === "object"
          ? (node.storyboard as Record<string, unknown>)
          : null;
      if (!storyboard || !Array.isArray(storyboard.shots)) {
        return call.finish({ error: `Storyboard card "${cardId}" not found or has no shots.` });
      }

      const shots = storyboard.shots as Array<Record<string, unknown>>;
      const requestedIndices = numberList(call.args.shot_indices);
      const targetIndices: number[] = requestedIndices
        ? requestedIndices.map((n) => Math.trunc(n)).filter((i) => i >= 0 && i < shots.length)
        : shots
            .map((shot, idx) => {
              const hasImage =
                (typeof shot?.selectedImagePath === "string" &&
                  shot.selectedImagePath.trim().length > 0) ||
                (typeof shot?.imageNodeId === "string" && shot.imageNodeId.trim().length > 0) ||
                (typeof shot?.imagePath === "string" && shot.imagePath.trim().length > 0);
              return !hasImage ? idx : -1;
            })
            .filter((idx) => idx >= 0);
      const limitedIndices = [...new Set(targetIndices)].slice(0, 6);
      if (limitedIndices.length === 0) {
        return call.finish({ error: "No target storyboard shots selected or needing images." });
      }

      const globalStoryboardAssets = Array.isArray(snap.state?.workbenchStoryboardAssets)
        ? (snap.state.workbenchStoryboardAssets as Array<Record<string, unknown>>)
        : [];
      const localStoryboardAssets = Array.isArray(storyboard.assets)
        ? (storyboard.assets as Array<Record<string, unknown>>)
        : [];
      const assetById = new Map<string, Record<string, unknown>>();
      for (const a of [...localStoryboardAssets, ...globalStoryboardAssets]) {
        if (a && typeof a === "object" && typeof a.id === "string" && a.id) {
          assetById.set(a.id, a);
        }
      }
      const extractAssetRefImage = (
        asset: Record<string, unknown>,
        preferredVariantId?: string,
      ): string => {
        const variants = Array.isArray(asset.variants)
          ? (asset.variants as Array<Record<string, unknown>>)
          : [];
        const activeId =
          preferredVariantId ||
          (typeof asset.activeVariantId === "string" ? asset.activeVariantId : undefined);
        const variant = variants.find((v) => v?.id === activeId) ?? variants[0];
        if (variant && typeof variant.referencePath === "string" && variant.referencePath.trim()) {
          return variant.referencePath.trim();
        }
        if (variant && typeof variant.imagePath === "string" && variant.imagePath.trim()) {
          return variant.imagePath.trim();
        }
        if (typeof asset.referencePath === "string" && asset.referencePath.trim()) {
          return asset.referencePath.trim();
        }
        return typeof asset.imagePath === "string" ? asset.imagePath.trim() : "";
      };
      const formatAssetDescriptor = (asset: Record<string, unknown>): string => {
        if (typeof asset.name !== "string" || !asset.name.trim()) return "";
        const detail =
          (typeof asset.description === "string" && asset.description.trim()) ||
          (typeof asset.appearance === "string" && asset.appearance.trim()) ||
          "";
        return detail ? `${asset.name.trim()}(${detail})` : asset.name.trim();
      };
      const mergedLocalAssets = localStoryboardAssets.map((a) =>
        typeof a.id === "string" && assetById.has(a.id) ? assetById.get(a.id)! : a,
      );
      const fallbackAssetSummary = mergedLocalAssets
        .map(formatAssetDescriptor)
        .filter(Boolean)
        .join(", ");
      const fallbackAssetRefImages = mergedLocalAssets
        .map((a) => extractAssetRefImage(a))
        .filter(Boolean);
      const explicitRefs = stringList(call.args.reference_images) ?? [];
      const visualStyle =
        typeof storyboard.visualStyle === "string" ? storyboard.visualStyle.trim() : "";
      const aspectRatio = normalizeStoryboardAspectRatio(
        storyboard.aspectRatio ?? call.args.aspect_ratio,
        "16:9",
      );
      const waitForCompletion = call.args.wait !== false;

      const launched = await Promise.allSettled(
        limitedIndices.map(async (shotIndex) => {
          const shot = shots[shotIndex] ?? {};
          const linkedRefs: Array<{ assetId: string; variantId?: string }> = [];
          if (Array.isArray(shot.characters)) {
            for (const item of shot.characters) {
              if (
                item &&
                typeof item === "object" &&
                typeof (item as Record<string, unknown>).assetId === "string"
              ) {
                const rec = item as Record<string, unknown>;
                linkedRefs.push({
                  assetId: String(rec.assetId),
                  ...(typeof rec.variantId === "string" ? { variantId: rec.variantId } : {}),
                });
              }
            }
          }
          if (
            shot.scene &&
            typeof shot.scene === "object" &&
            typeof (shot.scene as Record<string, unknown>).assetId === "string"
          ) {
            const rec = shot.scene as Record<string, unknown>;
            linkedRefs.push({
              assetId: String(rec.assetId),
              ...(typeof rec.variantId === "string" ? { variantId: rec.variantId } : {}),
            });
          }
          const linkedAssets = linkedRefs
            .map((ref) => ({ asset: assetById.get(ref.assetId), variantId: ref.variantId }))
            .filter(
              (entry): entry is { asset: Record<string, unknown>; variantId: string | undefined } =>
                entry.asset !== undefined,
            );
          const shotAssetSummary =
            linkedAssets.length > 0
              ? linkedAssets
                  .map((entry) => formatAssetDescriptor(entry.asset))
                  .filter(Boolean)
                  .join(", ")
              : fallbackAssetSummary;
          const shotAssetRefImages =
            linkedAssets.length > 0
              ? linkedAssets
                  .map((entry) => extractAssetRefImage(entry.asset, entry.variantId))
                  .filter(Boolean)
              : fallbackAssetRefImages;
          const refImages = [...new Set([...shotAssetRefImages, ...explicitRefs])].slice(0, 6);

          const mainBody =
            (typeof shot.finalPrompt === "string" && shot.finalPrompt.trim()) ||
            (typeof shot.prompt === "string" && shot.prompt.trim()) ||
            (typeof shot.description === "string" && shot.description.trim()) ||
            (typeof shot.dialogue === "string" && shot.dialogue.trim()) ||
            `Scene shot ${shotIndex + 1}`;
          const framing = (typeof shot.shotSize === "string" && shot.shotSize.trim()) || "";
          const cameraMove =
            (typeof shot.cameraMovement === "string" && shot.cameraMovement.trim()) ||
            (typeof shot.camera === "string" && shot.camera.trim()) ||
            "";
          const lighting = typeof shot.lighting === "string" ? shot.lighting.trim() : "";
          const shotPrompt = [
            visualStyle ? `Visual style: ${visualStyle}.` : "",
            shotAssetSummary ? `Consistent cast/scene: ${shotAssetSummary}.` : "",
            typeof shot.title === "string" && shot.title.trim()
              ? `Shot: ${shot.title.trim()}.`
              : "",
            mainBody,
            framing ? `Shot size: ${framing}.` : "",
            cameraMove ? `Camera movement: ${cameraMove}.` : "",
            lighting ? `Lighting: ${lighting}.` : "",
          ]
            .filter(Boolean)
            .join(" ");
          const task = await services.mediaService.generate({
            agentId: scoped.key,
            surface: "image",
            prompt: shotPrompt,
            aspect: aspectRatio,
            ...(optString(call.args.model_id) ? { model: optString(call.args.model_id) } : {}),
            ...(refImages.length > 0 ? { images: refImages } : {}),
            projectId: targetProjectId,
          });
          if (!waitForCompletion) {
            return {
              shotIndex,
              shotId: optString(shot.id),
              prompt: shotPrompt,
              taskId: task.taskId,
              status: task.status,
            };
          }
          const done = await services.mediaService.waitForTask(task.taskId, 330_000);
          return {
            shotIndex,
            shotId: optString(shot.id),
            prompt: shotPrompt,
            taskId: task.taskId,
            status: done.status,
            filePath: done.file?.name,
            error: done.error,
          };
        }),
      );

      const results: Array<Record<string, unknown>> = [];
      let latestRevision = snap.revision;
      let updatedAny = false;
      for (let i = 0; i < launched.length; i++) {
        const outcome = launched[i]!;
        const shotIndex = limitedIndices[i]!;
        if (outcome.status === "rejected") {
          results.push({
            shotIndex,
            ok: false,
            error:
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          });
          continue;
        }
        const val = outcome.value;
        if (val.status === "done" && val.filePath) {
          const shot = shots[shotIndex] ?? {};
          const prevImages = Array.isArray(shot.images)
            ? shot.images.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
            : [];
          const prevHistoryIds = Array.isArray(shot.imageNodeHistoryIds)
            ? shot.imageNodeHistoryIds.filter(
                (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
              )
            : [];
          const prevImageNodeId =
            typeof shot.imageNodeId === "string" && shot.imageNodeId.trim()
              ? shot.imageNodeId.trim()
              : undefined;
          const imageNodeId = `sb-shot-img-${randomUUID().slice(0, 8)}`;
          const imageId = `img-${randomUUID().slice(0, 8)}`;
          const nextHistoryIds = [
            ...new Set([
              ...prevHistoryIds,
              ...(prevImageNodeId ? [prevImageNodeId] : []),
              imageNodeId,
            ]),
          ];
          const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
            type: "update-storyboard",
            id: cardId,
            action: "update",
            shotIndex: shotIndex + 1,
            ...(val.shotId ? { shotId: val.shotId } : {}),
            shot: {
              imageNodeId,
              imageNodeHistoryIds: nextHistoryIds,
              selectedImagePath: val.filePath,
              imagePath: val.filePath,
              images: [...new Set([...prevImages, val.filePath])],
            } as LoomJsonValue,
            workbenchImage: {
              id: imageId,
              sourceInstanceId: imageNodeId,
              name: `Shot ${shotIndex + 1}`,
              path: val.filePath,
              prompt: val.prompt,
              status: "ready",
              ratio: aspectRatio,
              x: 0,
              y: 0,
              chatSyncZone: "creation",
            } as LoomJsonValue,
          });
          latestRevision = applied.revision;
          updatedAny = true;
          results.push({
            shotIndex,
            ok: true,
            filePath: val.filePath,
            imageNodeId,
            taskId: val.taskId,
          });
        } else {
          results.push({
            shotIndex,
            ok: !val.error && val.status !== "failed" && val.status !== "interrupted",
            status: val.status,
            taskId: val.taskId,
            ...(val.error ? { error: val.error } : {}),
          });
        }
      }

      if (updatedAny) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: targetProjectId,
          revision: latestRevision,
          nodeIds: [cardId],
          phase: "updated",
        });
      }
      return call.finish({
        ok: true,
        action,
        projectId: targetProjectId,
        cardId,
        shotCount: limitedIndices.length,
        succeededCount: results.filter((r) => r.ok && typeof r.filePath === "string").length,
        results,
        revision: latestRevision,
      });
    }

    if (action === "generate_videos") {
      const cardId = optString(call.args.card_id);
      if (!cardId) {
        return call.finish({ error: "card_id is required for action='generate_videos'." });
      }
      const services = getLoomServices(ctx.deps.dataDir);
      await services.mediaReady;
      const targetProjectId = await resolveTargetProjectId(
        canvasStore,
        scoped.key,
        requestedProjectId,
      );
      const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
      const basicNodes = Array.isArray(snap.state?.workbenchBasicNodes)
        ? (snap.state.workbenchBasicNodes as Array<Record<string, unknown>>)
        : [];
      const imageNodes = Array.isArray(snap.state?.workbenchImages)
        ? (snap.state.workbenchImages as Array<Record<string, unknown>>)
        : [];
      const sbNode = basicNodes.find((n) => n && n.id === cardId && n.kind === "storyboard");
      const storyboard =
        sbNode && typeof sbNode.storyboard === "object" && sbNode.storyboard
          ? (sbNode.storyboard as Record<string, unknown>)
          : null;
      const shots = Array.isArray(storyboard?.shots)
        ? (storyboard.shots as Array<Record<string, unknown>>)
        : [];
      if (!sbNode || !storyboard || shots.length === 0) {
        return call.finish({
          error: `Storyboard card '${cardId}' not found or has no shots to generate videos for.`,
        });
      }

      const resolveShotKeyframePath = (shot: Record<string, unknown>): string => {
        if (typeof shot.selectedImagePath === "string" && shot.selectedImagePath.trim()) {
          return shot.selectedImagePath.trim();
        }
        if (typeof shot.imagePath === "string" && shot.imagePath.trim()) {
          return shot.imagePath.trim();
        }
        if (typeof shot.imageNodeId === "string" && shot.imageNodeId.trim()) {
          const matched = imageNodes.find(
            (img) => img.sourceInstanceId === shot.imageNodeId || img.id === shot.imageNodeId,
          );
          if (matched && typeof matched.path === "string" && matched.path.trim()) {
            return matched.path.trim();
          }
        }
        return "";
      };

      const requestedIndices = Array.isArray(call.args.shot_indices)
        ? call.args.shot_indices.filter((n): n is number => typeof n === "number")
        : [];
      const targetIndices = requestedIndices.length
        ? requestedIndices.map((n) => Math.trunc(n)).filter((i) => i >= 0 && i < shots.length)
        : shots
            .map((shot, idx) => {
              const hasVideo =
                typeof shot?.videoNodeId === "string" && shot.videoNodeId.trim().length > 0;
              return !hasVideo ? idx : -1;
            })
            .filter((idx) => idx >= 0);
      const limitedIndices = [...new Set(targetIndices)].slice(0, 4);
      if (limitedIndices.length === 0) {
        return call.finish({ error: "No target storyboard shots selected or needing videos." });
      }

      const visualStyle =
        typeof storyboard.visualStyle === "string" ? storyboard.visualStyle.trim() : "";
      const aspectRatio = normalizeStoryboardAspectRatio(
        storyboard.aspectRatio ?? call.args.aspect_ratio,
        "16:9",
      );
      const waitForCompletion = call.args.wait !== false;
      const requestedLength =
        typeof call.args.length === "number" && Number.isFinite(call.args.length)
          ? Math.max(1, Math.min(20, Math.round(call.args.length)))
          : undefined;
      const requestedResolution = optString(call.args.resolution);
      const generateAudio =
        typeof call.args.generate_audio === "boolean" ? call.args.generate_audio : undefined;

      const launched = await Promise.allSettled(
        limitedIndices.map(async (shotIndex) => {
          const shot = shots[shotIndex] ?? {};
          const firstFrame = resolveShotKeyframePath(shot);
          const tailFrameObj =
            shot.tailFrame && typeof shot.tailFrame === "object"
              ? (shot.tailFrame as Record<string, unknown>)
              : null;
          const tailFrame = tailFrameObj ? resolveShotKeyframePath(tailFrameObj) : "";
          const framePaths = [firstFrame, tailFrame].filter(Boolean);
          const videoMode: "t2v" | "i2v" | "firstlast" =
            framePaths.length >= 2 ? "firstlast" : framePaths.length === 1 ? "i2v" : "t2v";

          const mainBody =
            (typeof shot.finalPrompt === "string" && shot.finalPrompt.trim()) ||
            (typeof shot.prompt === "string" && shot.prompt.trim()) ||
            (typeof shot.description === "string" && shot.description.trim()) ||
            `Shot ${shotIndex + 1}`;
          const shotSize = typeof shot.shotSize === "string" ? shot.shotSize.trim() : "";
          const cameraMove =
            (typeof shot.cameraMovement === "string" && shot.cameraMovement.trim()) ||
            (typeof shot.camera === "string" && shot.camera.trim()) ||
            "";
          const lighting = typeof shot.lighting === "string" ? shot.lighting.trim() : "";
          const sound = typeof shot.sound === "string" ? shot.sound.trim() : "";
          const dialogue = typeof shot.dialogue === "string" ? shot.dialogue.trim() : "";
          const videoPrompt = [
            visualStyle ? `Visual style: ${visualStyle}.` : "",
            typeof shot.title === "string" && shot.title.trim()
              ? `Shot: ${shot.title.trim()}.`
              : "",
            mainBody,
            shotSize ? `Shot size: ${shotSize}.` : "",
            cameraMove ? `Camera movement: ${cameraMove}.` : "",
            lighting ? `Lighting: ${lighting}.` : "",
            sound ? `Sound: ${sound}.` : "",
            dialogue ? `Dialogue: ${dialogue}.` : "",
          ]
            .filter(Boolean)
            .join(" ");

          const shotLength =
            requestedLength ??
            (typeof shot.durationSec === "number" && Number.isFinite(shot.durationSec)
              ? Math.max(2, Math.min(15, Math.round(shot.durationSec)))
              : 5);

          const task = await services.mediaService.generate({
            agentId: scoped.key,
            surface: "video",
            videoMode,
            prompt: videoPrompt,
            aspect: aspectRatio,
            length: shotLength,
            ...(requestedResolution ? { resolution: requestedResolution } : {}),
            ...(generateAudio !== undefined ? { generateAudio } : {}),
            ...(optString(call.args.model_id) ? { model: optString(call.args.model_id) } : {}),
            ...(framePaths.length > 0 ? { images: framePaths } : {}),
            projectId: targetProjectId,
          });
          if (!waitForCompletion) {
            return {
              shotIndex,
              shotId: optString(shot.id),
              shotTitle:
                typeof shot.title === "string" && shot.title.trim()
                  ? shot.title.trim()
                  : `Shot ${shotIndex + 1}`,
              prompt: videoPrompt,
              videoMode,
              taskId: task.taskId,
              status: task.status,
            };
          }
          const done = await services.mediaService.waitForTask(task.taskId, 480_000);
          return {
            shotIndex,
            shotId: optString(shot.id),
            shotTitle:
              typeof shot.title === "string" && shot.title.trim()
                ? shot.title.trim()
                : `Shot ${shotIndex + 1}`,
            prompt: videoPrompt,
            videoMode,
            taskId: task.taskId,
            status: done.status,
            filePath: done.file?.name,
            error: done.error,
          };
        }),
      );

      const results: Array<Record<string, unknown>> = [];
      let latestRevision = snap.revision;
      const updatedNodeIds: string[] = [];
      for (let i = 0; i < launched.length; i++) {
        const outcome = launched[i]!;
        const shotIndex = limitedIndices[i]!;
        if (outcome.status === "rejected") {
          results.push({
            shotIndex,
            ok: false,
            error:
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          });
          continue;
        }
        const val = outcome.value;
        if (val.status === "done" && val.filePath) {
          const placed = await upsertNodeOnCanvas(canvasStore, scoped.key, {
            projectId: targetProjectId,
            title: val.shotTitle,
            kind: "video",
            filePath: val.filePath,
            prompt: val.prompt,
            aspectRatio,
            upstreamNodeId: cardId,
            status: "done",
            phase: "creating",
          });
          const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
            type: "update-storyboard",
            id: cardId,
            action: "update",
            shotIndex: shotIndex + 1,
            ...(val.shotId ? { shotId: val.shotId } : {}),
            shot: {
              videoNodeId: placed.nodeId,
            } as LoomJsonValue,
          });
          latestRevision = applied.revision;
          updatedNodeIds.push(placed.nodeId);
          results.push({
            shotIndex,
            ok: true,
            videoMode: val.videoMode,
            filePath: val.filePath,
            videoNodeId: placed.nodeId,
            taskId: val.taskId,
          });
        } else {
          results.push({
            shotIndex,
            ok:
              !val.error &&
              val.status !== "failed" &&
              val.status !== "interrupted" &&
              val.status !== "cancelled",
            status: val.status,
            videoMode: val.videoMode,
            taskId: val.taskId,
            ...(val.error ? { error: val.error } : {}),
          });
        }
      }

      if (updatedNodeIds.length > 0) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: targetProjectId,
          revision: latestRevision,
          nodeIds: [cardId, ...updatedNodeIds],
          phase: "updated",
        });
      }
      return call.finish({
        ok: true,
        action,
        projectId: targetProjectId,
        cardId,
        shotCount: limitedIndices.length,
        succeededCount: results.filter((r) => r.ok && typeof r.filePath === "string").length,
        results,
        revision: latestRevision,
      });
    }

    const op = buildQueuedStoryboardOp(call.args);
    if (action === "create" && pre && !op.id) {
      op.id = pre.cardId;
      op.phase = "updated";
      op.status = "done";
    }
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, requestedProjectId, op);
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: applied.touchedNodeIds,
      phase: action === "create" && !pre ? "creating" : "updated",
    });
    return call.finish({
      ok: true,
      action,
      ...applied,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title: optString(call.args.title) ?? pre.title,
        kind: pre.kind,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: pre.kind,
            title: pre.title,
          }),
        )
        .catch(() => undefined);
    }
    return call.finish({ error: message });
  }
}

export async function loomMediaEditImage(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = "edit_image";
  const requestedProjectId = optString(call.args.project_id);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  try {
    const cardId = optString(call.args.card_id);
    const editMode = optString(call.args.edit_mode);
    if (!cardId) return call.finish({ error: "card_id is required for action='edit_image'." });
    if (
      editMode !== "inpaint" &&
      editMode !== "replace" &&
      editMode !== "cutout" &&
      editMode !== "crop" &&
      editMode !== "rotate" &&
      editMode !== "adjust"
    ) {
      return call.finish({
        error: "edit_mode must be one of inpaint, replace, cutout, crop, rotate, adjust.",
      });
    }

    const targetProjectId = await resolveTargetProjectId(
      canvasStore,
      scoped.key,
      requestedProjectId,
    );
    const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
    const state = (snap.state ?? {}) as LoomCanvasRecord;
    const imageCard = findImageCard(state, cardId);
    const currentPath =
      optString(call.args.file_path) ??
      (imageCard && typeof imageCard.path === "string" ? imageCard.path.trim() : undefined) ??
      findCardFilePath(state, cardId);
    if (!currentPath) {
      return call.finish({ error: `Image card "${cardId}" has no image path.` });
    }

    if (editMode === "inpaint" || editMode === "replace" || editMode === "cutout") {
      const prompt =
        rawString(call.args.prompt)?.trim() ||
        (editMode === "cutout"
          ? "remove background, clean cutout with transparent background"
          : "");
      if (!prompt) {
        return call.finish({ error: `prompt is required for edit_mode='${editMode}'.` });
      }
      const services = getLoomServices(ctx.deps.dataDir);
      await services.mediaReady;
      const task = await services.mediaService.generate({
        agentId: scoped.key,
        surface: "image",
        prompt,
        images: [currentPath],
        ...(editMode === "cutout" ? { operation: "cutout" as const } : {}),
        ...(optString(call.args.aspect_ratio) ? { aspect: optString(call.args.aspect_ratio) } : {}),
        ...(optString(call.args.model_id) ? { model: optString(call.args.model_id) } : {}),
        projectId: targetProjectId,
      });
      const done = await services.mediaService.waitForTask(task.taskId, 330_000);
      if (done.status !== "done" || !done.file?.name) {
        return call.finish({ error: done.error || `Image ${editMode} failed (${done.status}).` });
      }
      const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
        type: "set-primary-version",
        id: cardId,
        filePath: done.file.name,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: applied.projectId,
        revision: applied.revision,
        nodeIds: applied.touchedNodeIds.length > 0 ? applied.touchedNodeIds : [cardId],
        phase: "updated",
      });
      return call.finish({
        ok: true,
        action,
        editMode,
        projectId: applied.projectId,
        cardId,
        previousPath: currentPath,
        filePath: done.file.name,
        taskId: task.taskId,
        revision: applied.revision,
      });
    }

    let vf = "";
    if (editMode === "crop") {
      const rect =
        call.args.crop_rect && typeof call.args.crop_rect === "object"
          ? (call.args.crop_rect as Record<string, unknown>)
          : null;
      const x = typeof rect?.x === "number" ? Math.max(0, Math.round(rect.x)) : 0;
      const y = typeof rect?.y === "number" ? Math.max(0, Math.round(rect.y)) : 0;
      const width = typeof rect?.width === "number" ? Math.round(rect.width) : 0;
      const height = typeof rect?.height === "number" ? Math.round(rect.height) : 0;
      if (width <= 0 || height <= 0) {
        return call.finish({
          error: "crop_rect with positive width and height is required for edit_mode='crop'.",
        });
      }
      vf = `crop=${width}:${height}:${x}:${y}`;
    } else if (editMode === "rotate") {
      const deg = typeof call.args.rotate_deg === "number" ? call.args.rotate_deg : Number.NaN;
      if (!Number.isFinite(deg)) {
        return call.finish({ error: "rotate_deg is required for edit_mode='rotate'." });
      }
      const norm = ((deg % 360) + 360) % 360;
      if (norm === 90) vf = "transpose=1";
      else if (norm === 180) vf = "transpose=1,transpose=1";
      else if (norm === 270) vf = "transpose=2";
      else if (norm === 0) vf = "null";
      else vf = `rotate=${((deg * Math.PI) / 180).toFixed(6)}:fillcolor=none`;
    } else {
      const brightness =
        typeof call.args.brightness === "number"
          ? Math.max(-1, Math.min(1, call.args.brightness))
          : 0;
      const contrast =
        typeof call.args.contrast === "number" ? Math.max(0, Math.min(3, call.args.contrast)) : 1;
      const saturation =
        typeof call.args.saturation === "number"
          ? Math.max(0, Math.min(3, call.args.saturation))
          : 1;
      vf = `eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`;
    }

    const ffmpeg = await resolveFfmpegBinary();
    if (!ffmpeg) {
      return call.finish({
        error: `ffmpeg binary is not available to execute local image ${editMode}.`,
      });
    }
    const absInput = await canvasStore.resolveSafeFilePath(scoped.key, currentPath);
    if (!existsSync(absInput)) {
      return call.finish({ error: `Source image file not found: "${currentPath}".` });
    }
    const relOut = `outputs/images/edit-${Date.now()}-${editMode}.png`;
    const absOut = await canvasStore.resolveSafeFilePath(scoped.key, relOut);
    mkdirSync(dirname(absOut), { recursive: true });
    await execFileAsync(ffmpeg, ["-y", "-i", absInput, "-vf", vf, "-frames:v", "1", absOut], {
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
      ...(ctx.context?.signal ? { signal: ctx.context.signal } : {}),
    });

    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
      type: "set-primary-version",
      id: cardId,
      filePath: relOut,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: applied.touchedNodeIds.length > 0 ? applied.touchedNodeIds : [cardId],
      phase: "updated",
    });
    return call.finish({
      ok: true,
      action,
      editMode,
      projectId: applied.projectId,
      cardId,
      previousPath: currentPath,
      filePath: relOut,
      revision: applied.revision,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function handleUpsertCardAction(
  ctx: RunContext,
  call: ToolCall,
  scoped: { key: string; spaceKey: string },
  pre: Awaited<ReturnType<typeof claimPrecreatedCanvasCard>>,
) {
  const filePath = optString(call.args.file_path);
  const content = typeof call.args.content === "string" ? call.args.content : undefined;
  const rawTitle = typeof call.args.title === "string" ? call.args.title.trim() : "";
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  if (!rawTitle && !filePath && !content) {
    if (pre && !pre.existedBefore) {
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "title is required." });
  }
  const kind =
    typeof call.args.kind === "string" && call.args.kind.trim()
      ? call.args.kind.trim()
      : filePath
        ? inferArtifactKind(filePath, content)
        : (pre?.kind ?? "note");
  const locale = await resolveRunLocale(ctx);
  const title = resolveSmartCardTitle({
    explicitTitle: rawTitle || undefined,
    filePath,
    content,
    kind,
    locale,
  });
  const projectId = optString(call.args.project_id) ?? pre?.projectId;
  const cardId = optString(call.args.card_id) ?? pre?.cardId;
  const rawStatus = typeof call.args.status === "string" ? call.args.status.trim() : "";
  const status: "generating" | "done" | "failed" =
    rawStatus === "generating" || rawStatus === "failed" || rawStatus === "done"
      ? rawStatus
      : "done";
  const statusText =
    optString(call.args.status_text) ??
    (status === "generating" ? defaultGeneratingStatusText(kind, locale) : undefined);
  const phase =
    status === "generating"
      ? "creating"
      : status === "failed"
        ? "failed"
        : pre
          ? "updated"
          : "creating";

  let resolvedUpsertCardId = optString(call.args.card_id);
  if (!resolvedUpsertCardId && filePath) {
    const resolvedProject = await resolveTargetProjectId(canvasStore, scoped.key, projectId).catch(
      () => undefined,
    );
    if (resolvedProject) {
      const snap = await canvasStore.getCanvasState(scoped.key, resolvedProject).catch(() => null);
      if (snap?.state) {
        resolvedUpsertCardId = findExistingCardIdByPath(
          snap.state as LoomCanvasRecord,
          filePath,
          pre?.existedBefore ? undefined : pre?.cardId,
        );
      }
    }
  }
  const effectiveUpsertCardId = resolvedUpsertCardId ?? cardId;
  try {
    const result = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      cardId: effectiveUpsertCardId,
      title,
      kind,
      content,
      filePath,
      status,
      statusText,
      phase,
      x: typeof call.args.x === "number" ? call.args.x : undefined,
      y: typeof call.args.y === "number" ? call.args.y : undefined,
      width: typeof call.args.width === "number" ? call.args.width : undefined,
      height: typeof call.args.height === "number" ? call.args.height : undefined,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: result.projectId,
      revision: result.revision,
      nodeIds: [result.nodeId],
      phase,
      kind,
      title,
      ...(result.delta ? { delta: result.delta } : {}),
    });
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, result.nodeId);
    return call.finish({ ok: true, action: "upsert_card", ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title,
        kind,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind,
            title,
          }),
        )
        .catch(() => undefined);
    }
    return call.finish({ error: message });
  }
}

async function handleWriteFileAction(
  ctx: RunContext,
  call: ToolCall,
  scoped: NonNullable<ReturnType<typeof scopedKeyForRun>>,
  pre: Awaited<ReturnType<typeof claimPrecreatedCanvasCard>>,
) {
  const relPath = optString(call.args.path) ?? optString(call.args.file_path) ?? "";
  const text =
    typeof call.args.text === "string"
      ? call.args.text
      : typeof call.args.content === "string"
        ? call.args.content
        : "";
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  if (!relPath) {
    if (pre && !pre.existedBefore) {
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "path is required." });
  }
  const addToCanvas = call.args.add_to_canvas !== false;
  const projectId = optString(call.args.project_id) ?? pre?.projectId;
  const explicitCardId = optString(call.args.card_id);
  const kind = inferArtifactKind(relPath, text);
  const locale = await resolveRunLocale(ctx);
  const cardTitle = resolveSmartCardTitle({
    explicitTitle: optString(call.args.card_title) ?? optString(call.args.title),
    filePath: relPath,
    content: text,
    kind,
    locale,
  });

  let cardId = explicitCardId;
  if (!cardId) {
    const resolvedProject = await resolveTargetProjectId(canvasStore, scoped.key, projectId).catch(
      () => undefined,
    );
    if (resolvedProject) {
      const snap = await canvasStore.getCanvasState(scoped.key, resolvedProject).catch(() => null);
      if (snap?.state) {
        cardId = findExistingCardIdByPath(
          snap.state as LoomCanvasRecord,
          relPath,
          pre?.existedBefore ? undefined : pre?.cardId,
        );
      }
    }
  }
  if (!cardId) {
    cardId = pre?.cardId;
  }
  try {
    let finalText = text;
    if (/\.html?$/i.test(relPath) && /data-(?:loom-)?icon=/i.test(text)) {
      const hydrated = await hydrateLoomIconsInHtml(text);
      finalText = hydrated.html;
    }
    const saved = await canvasStore.writeFile({
      agentId: scoped.key,
      path: relPath,
      text: finalText,
    });
    let canvasCard:
      | {
          nodeId: string;
          revision: number;
          projectId: string;
          existedBefore?: boolean;
          delta?: LoomCanvasDeltaPayload;
        }
      | undefined;
    if (addToCanvas) {
      const passContentToCanvas =
        kind === "document" ||
        kind === "note" ||
        kind === "text" ||
        kind === "table" ||
        kind === "storyboard" ||
        kind === "clip";
      const resolvedPhase = pre || cardId ? "updated" : "creating";
      canvasCard = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId,
        title: cardTitle,
        kind,
        ...(passContentToCanvas ? { content: text } : {}),
        filePath: relPath,
        status: "done",
        phase: resolvedPhase,
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: canvasCard.projectId,
        revision: canvasCard.revision,
        nodeIds: [canvasCard.nodeId],
        phase: resolvedPhase,
        kind,
        title: cardTitle,
        ...(canvasCard.delta ? { delta: canvasCard.delta } : {}),
      });
      await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, canvasCard.nodeId);
    } else if (pre && !pre.existedBefore) {
      const removed = await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => null);
      if (removed) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId: removed.projectId,
          revision: removed.revision,
          nodeIds: [],
          phase: "updated",
        });
      }
    }
    return call.finish({
      ok: true,
      action: "write_file",
      file: saved,
      ...(canvasCard ? { canvasCard } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title: cardTitle,
        kind: pre.kind,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: pre.kind,
            title: cardTitle,
          }),
        )
        .catch(() => undefined);
    }
    return call.finish({ error: message });
  }
}

async function loomCanvas(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const action = optString(call.args.action);
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  if (!action) {
    if (pre && !pre.existedBefore) {
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "action is required." });
  }

  if (action === "upsert_card") {
    return handleUpsertCardAction(ctx, call, scoped, pre);
  }
  if (action === "write_file") {
    return handleWriteFileAction(ctx, call, scoped, pre);
  }
  if (pre && !pre.existedBefore) {
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, undefined);
  }
  if (action === "import_figma") {
    return loomImportFigma(ctx, call);
  }

  const projectId = optString(call.args.project_id);
  const title = optString(call.args.title);

  try {
    // ── Project lifecycle & metadata ──
    switch (action) {
      case "list_projects": {
        const locale = await resolveRunLocale(ctx);
        const listed = await canvasStore.listProjects(scoped.key, locale);
        return call.finish({ ok: true, action, ...listed });
      }
      case "create_project": {
        const created = await canvasStore.createProject(scoped.key, title);
        return call.finish({ ok: true, action, project: created });
      }
      case "select_project": {
        if (!projectId) {
          return call.finish({ error: "project_id is required for action='select_project'." });
        }
        const result = await canvasStore.selectProject(scoped.key, projectId);
        return call.finish({ ok: true, action, ...result });
      }
      case "rename_project": {
        if (!projectId || !title) {
          return call.finish({
            error: "project_id and title are required for action='rename_project'.",
          });
        }
        const project = await canvasStore.renameProject(scoped.key, projectId, title);
        return call.finish({ ok: true, action, project });
      }
      case "delete_project": {
        if (!projectId) {
          return call.finish({ error: "project_id is required for action='delete_project'." });
        }
        const result = await canvasStore.deleteProject(scoped.key, projectId);
        return call.finish({ ok: true, action, ...result });
      }
      case "get_project_meta": {
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const meta = await canvasStore.getProjectMeta(scoped.key, targetId);
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "update_project_meta": {
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const briefPatch: Record<string, unknown> = {};
        if (rawString(call.args.goal) !== undefined) briefPatch.goal = rawString(call.args.goal);
        if (rawString(call.args.audience) !== undefined) {
          briefPatch.audience = rawString(call.args.audience);
        }
        if (rawString(call.args.style_notes) !== undefined) {
          briefPatch.styleNotes = rawString(call.args.style_notes);
        }
        const targetDeliverables = stringList(call.args.target_deliverables);
        if (targetDeliverables) briefPatch.targetDeliverables = targetDeliverables;

        const addDecisionRaw =
          call.args.add_decision && typeof call.args.add_decision === "object"
            ? (call.args.add_decision as Record<string, unknown>)
            : undefined;
        const updateDecisionRaw =
          call.args.update_decision_status && typeof call.args.update_decision_status === "object"
            ? (call.args.update_decision_status as Record<string, unknown>)
            : undefined;

        const stageRaw = optString(call.args.stage);
        const stage =
          stageRaw === "brief" ||
          stageRaw === "explore" ||
          stageRaw === "review" ||
          stageRaw === "deliver" ||
          stageRaw === "archived"
            ? (stageRaw as LoomProjectStage)
            : undefined;

        const addDecisionSummary = addDecisionRaw ? optString(addDecisionRaw.summary) : undefined;
        const decisionKind = addDecisionRaw ? optString(addDecisionRaw.kind) : undefined;
        const decisionSource = addDecisionRaw ? optString(addDecisionRaw.source) : undefined;

        const patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId"> = {
          ...(stage ? { stage } : {}),
          ...(Object.keys(briefPatch).length > 0 ? { brief: briefPatch } : {}),
          ...(optString(call.args.add_todo)
            ? { addTodo: { text: optString(call.args.add_todo)! } }
            : {}),
          ...(optString(call.args.toggle_todo_id)
            ? { toggleTodoId: optString(call.args.toggle_todo_id) }
            : {}),
          ...(optString(call.args.remove_todo_id)
            ? { removeTodoId: optString(call.args.remove_todo_id) }
            : {}),
          ...(addDecisionSummary
            ? {
                addDecision: {
                  summary: addDecisionSummary,
                  ...(decisionKind === "decision" ||
                  decisionKind === "conclusion" ||
                  decisionKind === "avoid"
                    ? { kind: decisionKind }
                    : {}),
                  ...(decisionSource === "conversation" ||
                  decisionSource === "canvas" ||
                  decisionSource === "doc" ||
                  decisionSource === "feedback" ||
                  decisionSource === "manual"
                    ? { source: decisionSource as LoomProjectDecisionSource }
                    : {}),
                  ...(addDecisionRaw && optString(addDecisionRaw.evidence_card_id)
                    ? { evidenceCardId: optString(addDecisionRaw.evidence_card_id) }
                    : {}),
                },
              }
            : {}),
          ...(updateDecisionRaw &&
          optString(updateDecisionRaw.id) &&
          (updateDecisionRaw.status === "active" || updateDecisionRaw.status === "deprecated")
            ? {
                updateDecisionStatus: {
                  id: optString(updateDecisionRaw.id)!,
                  status: updateDecisionRaw.status,
                },
              }
            : {}),
        };
        const meta = await canvasStore.updateProjectMeta(scoped.key, targetId, patch);
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "mark_deliverable": {
        const cardId = optString(call.args.card_id);
        if (!cardId) {
          return call.finish({ error: "card_id is required for action='mark_deliverable'." });
        }
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const note = rawString(call.args.deliverable_note);
        const meta = await canvasStore.updateProjectMeta(scoped.key, targetId, {
          upsertDeliverable: {
            cardId,
            title: title ?? "",
            kind: "other",
            ...(note !== undefined ? { note } : {}),
          },
        });
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "unmark_deliverable": {
        const cardId = optString(call.args.card_id);
        if (!cardId) {
          return call.finish({ error: "card_id is required for action='unmark_deliverable'." });
        }
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const meta = await canvasStore.updateProjectMeta(scoped.key, targetId, {
          removeDeliverableCardId: cardId,
        });
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "list_card_history": {
        const cardId = optString(call.args.card_id);
        if (!cardId) {
          return call.finish({ error: "card_id is required for action='list_card_history'." });
        }
        const targetProjectId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
        const existingState = (snap.state ?? {}) as LoomCanvasRecord;
        if (!findImageCard(existingState, cardId) && !findBasicNode(existingState, cardId)) {
          return call.finish({ error: `Card "${cardId}" not found on canvas.` });
        }
        const history = collectCardVersions(existingState, cardId);
        return call.finish({
          ok: true,
          action,
          projectId: targetProjectId,
          cardId,
          currentPath: history.currentPath ?? null,
          versionCount: history.versions.length,
          versions: history.versions,
        });
      }
      case "set_primary_version": {
        const cardId = optString(call.args.card_id);
        const versionId = optString(call.args.version_id);
        const filePath = optString(call.args.file_path);
        if (!cardId) {
          return call.finish({ error: "card_id is required for action='set_primary_version'." });
        }
        if (!versionId && !filePath) {
          return call.finish({
            error: "Provide version_id or file_path for action='set_primary_version'.",
          });
        }
        const targetProjectId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
          type: "set-primary-version",
          id: cardId,
          ...(versionId ? { versionId } : {}),
          ...(filePath ? { filePath } : {}),
        });
        if (applied.touchedNodeIds.length === 0) {
          return call.finish({
            error: `No matching card/version found for card "${cardId}" to promote as primary.`,
          });
        }
        await notifyLoomCanvasUpdated(ctx, {
          projectId: applied.projectId,
          revision: applied.revision,
          nodeIds: applied.touchedNodeIds,
          phase: "updated",
        });
        return call.finish({
          ok: true,
          action,
          projectId: applied.projectId,
          cardId,
          ...(versionId ? { versionId } : {}),
          ...(filePath ? { filePath } : {}),
          revision: applied.revision,
        });
      }
      case "place_design_system": {
        const designSystemId = optString(call.args.design_system_id);
        if (!designSystemId) {
          return call.finish({
            error: "design_system_id is required for action='place_design_system'.",
          });
        }
        const services = getLoomServices(ctx.deps.dataDir);
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        const asset = await dsStore.getWithMirror(designSystemId);
        if (!asset) {
          return call.finish({ error: `Design system "${designSystemId}" not found.` });
        }
        const summary = summarizeAsset(asset);
        const cardId = optString(call.args.card_id);
        const targetCardIds = stringList(call.args.target_card_ids);
        const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, projectId, {
          type: "add-design-system",
          designSystemId: asset.id,
          designSystemSnapshot: summary as unknown as LoomJsonValue,
          text: asset.markdown,
          ...(cardId ? { id: cardId } : {}),
          ...(title ? { title } : {}),
          ...(targetCardIds ? { targetCardIds } : {}),
          ...(typeof call.args.x === "number" ? { x: call.args.x } : {}),
          ...(typeof call.args.y === "number" ? { y: call.args.y } : {}),
        });
        await notifyLoomCanvasUpdated(ctx, {
          projectId: applied.projectId,
          revision: applied.revision,
          nodeIds: applied.touchedNodeIds,
          phase: "creating",
        });
        return call.finish({
          ok: true,
          action,
          projectId: applied.projectId,
          cardId: applied.touchedNodeIds[0] ?? cardId,
          designSystemId: asset.id,
          ...(targetCardIds ? { targetCardIds } : {}),
          revision: applied.revision,
        });
      }
      default:
        break;
    }

    // ── Spatial layout, card ops, connections, viewport & view settings ──
    const op = buildQueuedCanvasSpatialOp(call.args);
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, projectId, op);
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: applied.touchedNodeIds,
      phase: action === "duplicate" ? "creating" : "updated",
    });
    return call.finish({
      ok: true,
      action,
      ...applied,
      ...(action === "duplicate" && applied.touchedNodeIds[0]
        ? { nodeId: applied.touchedNodeIds[0], sourceCardId: optString(call.args.card_id) }
        : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomEditToolHandlers: ToolHandlers = {
  loom_canvas: loomCanvas,
  loom_storyboard: loomStoryboard,
};
