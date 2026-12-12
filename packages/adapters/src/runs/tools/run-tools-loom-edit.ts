import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";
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
  updateReasoningWhiteboard,
} from "@designpod/studio-engine/surgical-edits";
import { auditAiSlopSignals, resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  applyCanvasOpOnProject,
  claimPrecreatedCanvasCard,
  discardSupersededPrecreatedCard,
  getLoomServices,
  notifyLoomCanvasUpdated,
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

function buildQueuedCanvasOp(args: Record<string, unknown>): LoomCanvasRecord {
  const action = optString(args.action) ?? "";
  const cardId = optString(args.card_id);
  const title = optString(args.title);

  switch (action) {
    case "add_storyboard": {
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

    case "update_storyboard": {
      if (!cardId) throw new Error("card_id is required for action='update_storyboard'.");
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

    case "update_visual": {
      if (!cardId) throw new Error("card_id is required for action='update_visual'.");
      const models = stringList(args.models);
      return {
        type: "update-visual",
        id: cardId,
        ...(title ? { title } : {}),
        ...(rawString(args.prompt) !== undefined ? { prompt: rawString(args.prompt) } : {}),
        ...(rawString(args.negative_prompt) !== undefined
          ? { negativePrompt: rawString(args.negative_prompt) }
          : {}),
        ...(models ? { models } : {}),
        ...(optString(args.ratio) ? { ratio: optString(args.ratio) } : {}),
        ...(optString(args.resolution) ? { resolution: optString(args.resolution) } : {}),
        ...(typeof args.image_count === "number" ? { imageCount: args.image_count } : {}),
        ...(typeof args.run === "boolean" ? { run: args.run } : {}),
      };
    }

    case "move": {
      if (!cardId || typeof args.x !== "number" || typeof args.y !== "number") {
        throw new Error("card_id, x, and y are required for action='move'.");
      }
      return { type: "move", id: cardId, x: args.x, y: args.y };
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

    default:
      throw new Error(`Unsupported loom_edit_canvas action: "${action}".`);
  }
}

async function loomEditCanvas(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const action = optString(call.args.action);
  if (!action) {
    if (pre && !pre.existedBefore) {
      const { canvasStore } = getLoomServices(ctx.deps.dataDir);
      await applyCanvasOpOnProject(canvasStore, scoped.key, pre.projectId, {
        type: "delete",
        id: pre.cardId,
      }).catch(() => undefined);
    }
    return call.finish({ error: "action is required." });
  }

  const requestedProjectId = optString(call.args.project_id) ?? pre?.projectId;
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  if (action !== "add_storyboard" && pre && !pre.existedBefore) {
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, undefined);
  }

  try {
    if (action === "update_slide") {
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
        action,
        slideAction: edited.action,
        projectId: applied.projectId,
        cardId: target.cardId,
        filePath: target.filePath,
        slideIndex: edited.slideIndex,
        slideCount: edited.slideCount,
        ...(edited.aspectRatio ? { aspectRatio: edited.aspectRatio } : {}),
        revision: applied.revision,
      });
    }

    if (action === "patch_webpage") {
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
        action,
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
    }

    if (action === "update_reasoning") {
      const requestedCardId = optString(call.args.card_id);
      const requestedFilePath = optString(call.args.file_path);
      if (!requestedCardId && !requestedFilePath) {
        return call.finish({
          error: "Provide either card_id or file_path for action='update_reasoning'.",
        });
      }
      const targetProjectId = await resolveTargetProjectId(
        canvasStore,
        scoped.key,
        requestedProjectId,
      );
      const snap = await canvasStore.getCanvasState(scoped.key, targetProjectId);
      const existingState = (snap.state ?? {}) as LoomCanvasRecord;
      const normalizedReqPath = requestedFilePath?.replace(/^\/+/, "");
      const matchedCardId =
        requestedCardId ??
        (normalizedReqPath
          ? (
              (Array.isArray(existingState.workbenchBasicNodes)
                ? existingState.workbenchBasicNodes
                : []) as Array<Record<string, unknown>>
            ).find(
              (n) =>
                typeof n?.projectFilePath === "string" &&
                n.projectFilePath.trim().replace(/^\/+/, "") === normalizedReqPath,
            )?.id
          : undefined);
      const cardId = typeof matchedCardId === "string" ? matchedCardId : undefined;
      let filePath =
        requestedFilePath ?? (cardId ? findCardFilePath(existingState, cardId) : undefined);
      let existingJson = "";
      let newlyLinked = false;
      if (filePath) {
        try {
          existingJson = (await canvasStore.readTextFile(scoped.key, filePath)).content;
        } catch {
          existingJson = "";
        }
      } else if (cardId) {
        if (!findBasicNode(existingState, cardId)) {
          return call.finish({ error: `Reasoning card "${cardId}" not found on canvas.` });
        }
        filePath = `outputs/whiteboards/${cardId}.reasoning.json`;
        newlyLinked = true;
      } else {
        return call.finish({ error: "Unable to resolve whiteboard file_path." });
      }
      const rawMindmap =
        call.args.mindmap &&
        typeof call.args.mindmap === "object" &&
        !Array.isArray(call.args.mindmap)
          ? (call.args.mindmap as Parameters<typeof updateReasoningWhiteboard>[1]["mindmap"])
          : undefined;
      const updated = updateReasoningWhiteboard(existingJson, {
        addNote: rawString(call.args.add_note),
        markdown: rawString(call.args.markdown),
        title: optString(call.args.title),
        mermaid: rawString(call.args.mermaid),
        direction:
          optString(call.args.direction)?.toUpperCase() === "LR"
            ? "LR"
            : optString(call.args.direction)?.toUpperCase() === "TD"
              ? "TD"
              : undefined,
        nodes: Array.isArray(call.args.nodes) ? call.args.nodes : undefined,
        edges: Array.isArray(call.args.edges) ? call.args.edges : undefined,
        mindmap: rawMindmap,
        appendToTopic: optString(call.args.append_to_topic),
        branches: Array.isArray(call.args.branches) ? call.args.branches : undefined,
        replaceBoard: call.args.replace_board === true,
      });
      await canvasStore.writeFile({
        agentId: scoped.key,
        path: filePath,
        text: updated.json,
      });
      const title = optString(call.args.title);
      let appliedProjectId = targetProjectId;
      let appliedRevision: number | undefined;
      if (cardId) {
        const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
          type: title || newlyLinked ? "update-card" : "touch-card",
          id: cardId,
          ...(title ? { title } : {}),
          ...(newlyLinked ? { file: filePath, mime: "application/json" } : {}),
        });
        appliedProjectId = applied.projectId;
        appliedRevision = applied.revision;
        await notifyLoomCanvasUpdated(ctx, {
          projectId: applied.projectId,
          revision: applied.revision,
          nodeIds: [cardId],
          phase: "updated",
        });
      }
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        projectId: appliedProjectId,
        ...(cardId ? { cardId } : {}),
        filePath,
        notesCount: updated.notesCount,
        nodeCount: updated.nodeCount,
        edgeCount: updated.edgeCount,
        elementCount: updated.elementCount,
        ...(appliedRevision !== undefined ? { revision: appliedRevision } : {}),
      });
    }

    if (action === "patch_table") {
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
        action,
        tableAction: edited.action,
        projectId: applied.projectId,
        cardId,
        filePath,
        columns: edited.columns,
        rowCount: edited.rowCount,
        revision: applied.revision,
      });
    }

    if (action === "list_card_history") {
      const cardId = optString(call.args.card_id);
      if (!cardId) {
        return call.finish({ error: "card_id is required for action='list_card_history'." });
      }
      const targetProjectId = await resolveTargetProjectId(
        canvasStore,
        scoped.key,
        requestedProjectId,
      );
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

    if (action === "set_primary_version") {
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
      const targetProjectId = await resolveTargetProjectId(
        canvasStore,
        scoped.key,
        requestedProjectId,
      );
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

    if (action === "bind_storyboard_assets") {
      const cardId = optString(call.args.card_id);
      if (!cardId) {
        return call.finish({ error: "card_id is required for action='bind_storyboard_assets'." });
      }
      if (!Array.isArray(call.args.assets) || call.args.assets.length === 0) {
        return call.finish({
          error: "assets array is required for action='bind_storyboard_assets'.",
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
          }
        } else if (rawImagePath) {
          assetRec.imagePath = rawImagePath;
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

    if (action === "generate_storyboard_shots") {
      const cardId = optString(call.args.card_id);
      if (!cardId) {
        return call.finish({
          error: "card_id is required for action='generate_storyboard_shots'.",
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
            .map((shot, idx) =>
              typeof shot?.imagePath !== "string" || !shot.imagePath.trim() ? idx : -1,
            )
            .filter((idx) => idx >= 0);
      const limitedIndices = [...new Set(targetIndices)].slice(0, 6);
      if (limitedIndices.length === 0) {
        return call.finish({ error: "No target storyboard shots selected or needing images." });
      }

      const boundAssets = Array.isArray(storyboard.assets)
        ? (storyboard.assets as Array<Record<string, unknown>>)
        : [];
      const assetSummary = boundAssets
        .map((a) =>
          typeof a.name === "string"
            ? `${a.name}${typeof a.appearance === "string" && a.appearance ? `(${a.appearance})` : ""}`
            : "",
        )
        .filter(Boolean)
        .join(", ");
      const assetRefImages = boundAssets
        .map((a) => (typeof a.imagePath === "string" ? a.imagePath.trim() : ""))
        .filter(Boolean);
      const explicitRefs = stringList(call.args.reference_images) ?? [];
      const refImages = [...new Set([...assetRefImages, ...explicitRefs])].slice(0, 6);
      const visualStyle =
        typeof storyboard.visualStyle === "string" ? storyboard.visualStyle.trim() : "";
      const aspectRatio =
        parsePresentationAspectRatio(storyboard.aspectRatio) ??
        parsePresentationAspectRatio(call.args.aspect_ratio) ??
        "16:9";
      const waitForCompletion = call.args.wait !== false;

      const launched = await Promise.allSettled(
        limitedIndices.map(async (shotIndex) => {
          const shot = shots[shotIndex] ?? {};
          const shotPrompt = [
            visualStyle ? `Visual style: ${visualStyle}.` : "",
            assetSummary ? `Consistent cast/props: ${assetSummary}.` : "",
            typeof shot.title === "string" && shot.title ? `Shot: ${shot.title}.` : "",
            typeof shot.prompt === "string" && shot.prompt
              ? shot.prompt
              : typeof shot.description === "string" && shot.description
                ? shot.description
                : typeof shot.dialogue === "string" && shot.dialogue
                  ? shot.dialogue
                  : `Scene shot ${shotIndex + 1}`,
            typeof shot.camera === "string" && shot.camera ? `Camera: ${shot.camera}.` : "",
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
              taskId: task.taskId,
              status: task.status,
            };
          }
          const done = await services.mediaService.waitForTask(task.taskId, 330_000);
          return {
            shotIndex,
            shotId: optString(shot.id),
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
          const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, targetProjectId, {
            type: "update-storyboard",
            id: cardId,
            action: "update",
            shotIndex: shotIndex + 1,
            ...(val.shotId ? { shotId: val.shotId } : {}),
            shot: {
              imagePath: val.filePath,
              images: [...new Set([...prevImages, val.filePath])],
            } as LoomJsonValue,
          });
          latestRevision = applied.revision;
          updatedAny = true;
          results.push({ shotIndex, ok: true, filePath: val.filePath, taskId: val.taskId });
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

    if (action === "edit_image") {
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
          ...(optString(call.args.aspect_ratio)
            ? { aspect: optString(call.args.aspect_ratio) }
            : {}),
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
    }

    if (action === "place_design_system") {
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
      const title = optString(call.args.title);
      const targetCardIds = stringList(call.args.target_card_ids);
      const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, requestedProjectId, {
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

    const op = buildQueuedCanvasOp(call.args);
    if (action === "add_storyboard" && pre && !op.id) {
      op.id = pre.cardId;
      op.phase = "updated";
      op.status = "done";
    }
    const applied = await applyCanvasOpOnProject(canvasStore, scoped.key, requestedProjectId, op);
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: applied.touchedNodeIds,
      phase: action === "add_storyboard" && !pre ? "creating" : "updated",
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

async function loomManageProject(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const action = optString(call.args.action);
  if (!action) return call.finish({ error: "action is required." });

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const projectId = optString(call.args.project_id);
  const title = optString(call.args.title);

  try {
    switch (action) {
      case "create": {
        const created = await canvasStore.createProject(scoped.key, title);
        return call.finish({ ok: true, action, project: created });
      }
      case "select": {
        if (!projectId)
          return call.finish({ error: "project_id is required for action='select'." });
        const result = await canvasStore.selectProject(scoped.key, projectId);
        return call.finish({ ok: true, action, ...result });
      }
      case "rename": {
        if (!projectId || !title) {
          return call.finish({ error: "project_id and title are required for action='rename'." });
        }
        const project = await canvasStore.renameProject(scoped.key, projectId, title);
        return call.finish({ ok: true, action, project });
      }
      case "delete": {
        if (!projectId)
          return call.finish({ error: "project_id is required for action='delete'." });
        const result = await canvasStore.deleteProject(scoped.key, projectId);
        return call.finish({ ok: true, action, ...result });
      }
      case "get_meta": {
        const targetId = await resolveTargetProjectId(canvasStore, scoped.key, projectId);
        const meta = await canvasStore.getProjectMeta(scoped.key, targetId);
        return call.finish({ ok: true, action, projectId: targetId, meta });
      }
      case "update_meta": {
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
            title: optString(call.args.title) ?? "",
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
      default:
        return call.finish({ error: `Unsupported loom_manage_project action: "${action}".` });
    }
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomEditToolHandlers: ToolHandlers = {
  loom_edit_canvas: loomEditCanvas,
  loom_card_tools: loomEditCanvas,
  loom_manage_project: loomManageProject,
};
