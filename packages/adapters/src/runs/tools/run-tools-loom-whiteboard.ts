import { join, resolve, sep } from "node:path";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import type { DiagramSpec } from "@designpod/core/diagram";
import {
  layoutDiagram,
  mergeDiagramIntoWhiteboardJson,
  normalizeDiagramSpec,
  parseDiagramSpec,
} from "@designpod/core/diagram";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import type {
  WhiteboardArrowShape,
  WhiteboardDirection,
  WhiteboardExtraElementInput,
  WhiteboardFlowEdgeInput,
  WhiteboardFlowGroupInput,
  WhiteboardFlowNodeInput,
  WhiteboardMindLayout,
  WhiteboardMindmapInput,
  WhiteboardStrokeStyle,
} from "@designpod/studio-engine/whiteboard-engine";
import {
  addWhiteboardElements,
  deleteWhiteboardElements,
  drawWhiteboardFlowchart,
  drawWhiteboardMindmap,
  inspectWhiteboard,
  updateWhiteboardElement,
} from "@designpod/studio-engine/whiteboard-engine";
import { detectImageMimeType } from "../../media/image-mime-type.js";
import type { RunContext } from "../assembly/run-context.js";
import { loadLocalImageFileBytes } from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  applyCanvasOpOnProject,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveLoomWorkspacePathForRun,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function rawString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function findCardFilePath(state: LoomCanvasRecord, cardId: string): string | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
    : [];
  const basic = basicNodes.find((n) => n?.id === cardId);
  if (basic && typeof basic.projectFilePath === "string" && basic.projectFilePath.trim()) {
    return basic.projectFilePath.trim();
  }
  const nodes = Array.isArray(state.nodes) ? (state.nodes as Array<Record<string, unknown>>) : [];
  const node = nodes.find((n) => n?.id === cardId);
  if (node && typeof node.filePath === "string" && node.filePath.trim()) {
    return node.filePath.trim();
  }
  return undefined;
}

function findCardIdByFilePath(state: LoomCanvasRecord, filePath: string): string | undefined {
  const normalized = filePath.replace(/^\/+/, "");
  const basicNodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as Array<Record<string, unknown>>)
    : [];
  const match = basicNodes.find(
    (n) =>
      typeof n?.projectFilePath === "string" &&
      n.projectFilePath.trim().replace(/^\/+/, "") === normalized,
  );
  return typeof match?.id === "string" ? match.id : undefined;
}

function resolveWorkspaceImageAsDataUrl(
  ctx: RunContext,
  imagePath: string,
  explicitWidth?: number,
  explicitHeight?: number,
): { url: string; width: number; height: number } | null {
  const workspaceRoot = resolveLoomWorkspacePathForRun(
    ctx.deps.dataDir,
    ctx.run.spaceId,
    ctx.bot.id,
    ctx.thread.groupId,
  );
  if (!workspaceRoot) return null;
  const rel = imagePath.replace(/^\/+/, "");
  const rootResolved = resolve(workspaceRoot);
  const abs = resolve(join(rootResolved, rel));
  if (abs !== rootResolved && !abs.startsWith(`${rootResolved}${sep}`)) {
    return null;
  }
  const bytes = loadLocalImageFileBytes(abs);
  if (!bytes) return null;
  const mime = detectImageMimeType(bytes) ?? "image/png";
  const measured = imageSizeOfBytes(bytes);
  let width = explicitWidth ?? 360;
  let height = explicitHeight ?? 240;
  if (measured && measured.width > 0 && measured.height > 0) {
    if (explicitWidth && !explicitHeight) {
      height = Math.max(80, Math.round((explicitWidth * measured.height) / measured.width));
    } else if (!explicitWidth && explicitHeight) {
      width = Math.max(80, Math.round((explicitHeight * measured.width) / measured.height));
    } else if (!explicitWidth && !explicitHeight) {
      width = Math.min(420, Math.max(220, measured.width));
      height = Math.max(80, Math.round((width * measured.height) / measured.width));
    }
  }
  const b64 = Buffer.from(bytes).toString("base64");
  return {
    url: `data:${mime};base64,${b64}`,
    width,
    height,
  };
}

function slugifyFileStem(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return ascii || `whiteboard-${Date.now().toString(36)}`;
}

function convertMindmapNodeToDiagramTree(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? { title: trimmed, children: [] } : null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const title = optString(rec.title) ?? optString(rec.topic) ?? optString(rec.label);
  if (!title) return null;
  const subtitle = optString(rec.subtitle) ?? optString(rec.note);
  const children = Array.isArray(rec.children)
    ? rec.children
        .map((child) => convertMindmapNodeToDiagramTree(child))
        .filter((child): child is Record<string, unknown> => child !== null)
    : [];
  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    children,
  };
}

function resolveUnifiedDiagramSpec(
  args: Record<string, unknown>,
  title: string | undefined,
): DiagramSpec | null {
  const rawDiagram = args.diagram;
  if (typeof rawDiagram === "string") {
    return parseDiagramSpec(rawDiagram);
  }
  if (rawDiagram && typeof rawDiagram === "object" && !Array.isArray(rawDiagram)) {
    return normalizeDiagramSpec({
      ...(title ? { title } : {}),
      ...(rawDiagram as Record<string, unknown>),
    });
  }
  if (args.mindmap && typeof args.mindmap === "object" && !Array.isArray(args.mindmap)) {
    const root = convertMindmapNodeToDiagramTree(args.mindmap);
    if (root) {
      const mindLayout = optString(args.layout)?.toLowerCase();
      return normalizeDiagramSpec({
        type: "tree",
        direction: mindLayout === "downward" ? "TD" : "LR",
        ...(title ? { title } : {}),
        root,
      });
    }
  }
  const hasNodes = Array.isArray(args.nodes) && args.nodes.length > 0;
  const hasGroups = Array.isArray(args.groups) && args.groups.length > 0;
  const inferredType =
    optString(args.type) ??
    (args.root ? "tree" : hasGroups ? "architecture" : hasNodes ? "flow" : undefined);
  if (!inferredType) return null;
  return normalizeDiagramSpec({
    type: inferredType,
    ...(title ? { title } : {}),
    direction: optString(args.direction),
    groups: args.groups,
    nodes: args.nodes,
    edges: args.edges,
    root: args.root,
  });
}

async function resolveWhiteboardTarget(
  ctx: RunContext,
  call: ToolCall,
  allowCreate: boolean,
): Promise<
  | {
      scopedKey: string;
      projectId: string;
      cardId?: string;
      filePath: string;
      existingJson: string;
      newlyLinked: boolean;
      newlyCreatedCard: boolean;
    }
  | { error: string }
> {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return { error: "Unable to resolve Loom workspace for this chat." };
  }
  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const requestedProjectId = optString(call.args.project_id);
  const requestedCardId = optString(call.args.card_id);
  const requestedFilePath = optString(call.args.file_path);
  const title = optString(call.args.title);

  const projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
  const snap = await canvasStore.getCanvasState(scoped.key, projectId);
  const state = (snap.state ?? {}) as LoomCanvasRecord;

  const cardId =
    requestedCardId ??
    (requestedFilePath ? findCardIdByFilePath(state, requestedFilePath) : undefined);
  let filePath = requestedFilePath ?? (cardId ? findCardFilePath(state, cardId) : undefined);
  let newlyLinked = false;
  let newlyCreatedCard = false;

  if (!filePath && cardId) {
    filePath = `outputs/whiteboards/${cardId}.reasoning.json`;
    newlyLinked = true;
  } else if (!filePath && !cardId) {
    if (!allowCreate) {
      return { error: "Provide either card_id or file_path for loom_whiteboard." };
    }
    const stem = slugifyFileStem(title ?? "whiteboard");
    filePath = `outputs/whiteboards/${stem}-${Date.now().toString(36).slice(-4)}.reasoning.json`;
    newlyCreatedCard = true;
  }

  let existingJson = "";
  if (filePath) {
    try {
      existingJson = (await canvasStore.readTextFile(scoped.key, filePath)).content;
    } catch {
      existingJson = "";
    }
  }

  return {
    scopedKey: scoped.key,
    projectId,
    ...(cardId ? { cardId } : {}),
    filePath: filePath!,
    existingJson,
    newlyLinked,
    newlyCreatedCard,
  };
}

async function persistWhiteboardMutation(
  ctx: RunContext,
  target: {
    scopedKey: string;
    projectId: string;
    cardId?: string;
    filePath: string;
    newlyLinked: boolean;
    newlyCreatedCard: boolean;
  },
  json: string,
  title: string | undefined,
  placeOnCanvas = true,
): Promise<{ projectId: string; cardId?: string; revision?: number }> {
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  await canvasStore.writeFile({
    agentId: target.scopedKey,
    path: target.filePath,
    text: json,
  });

  if (!placeOnCanvas) {
    return { projectId: target.projectId };
  }

  if (target.newlyCreatedCard) {
    const upserted = await upsertNodeOnCanvas(canvasStore, target.scopedKey, {
      projectId: target.projectId,
      kind: "reasoning",
      title: title || "思考白板",
      filePath: target.filePath,
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: upserted.projectId,
      revision: upserted.revision,
      nodeIds: [upserted.nodeId],
      phase: "updated",
    });
    return {
      projectId: upserted.projectId,
      cardId: upserted.nodeId,
      revision: upserted.revision,
    };
  }

  if (target.cardId) {
    const applied = await applyCanvasOpOnProject(canvasStore, target.scopedKey, target.projectId, {
      type: "update-card",
      id: target.cardId,
      status: "done",
      ...(title ? { title } : {}),
      ...(target.newlyLinked ? { file: target.filePath, mime: "application/json" } : {}),
    });
    await notifyLoomCanvasUpdated(ctx, {
      projectId: applied.projectId,
      revision: applied.revision,
      nodeIds: [target.cardId],
      phase: "updated",
    });
    return {
      projectId: applied.projectId,
      cardId: target.cardId,
      revision: applied.revision,
    };
  }

  return { projectId: target.projectId };
}

export async function loomWhiteboard(ctx: RunContext, call: ToolCall) {
  const action = optString(call.args.action);
  const placeOnCanvas = call.args.place_on_canvas !== false;
  if (!action) {
    return call.finish({
      error: "action is required (draw | edit | inspect | clear).",
    });
  }

  try {
    if (action === "inspect") {
      const target = await resolveWhiteboardTarget(ctx, call, false);
      if ("error" in target) return call.finish({ error: target.error });
      const info = inspectWhiteboard(target.existingJson);
      return call.finish({
        ok: true,
        action,
        projectId: target.projectId,
        ...(target.cardId ? { cardId: target.cardId } : {}),
        filePath: target.filePath,
        ...info,
      });
    }

    const allowCreate =
      action === "draw" || (action === "edit" && Array.isArray(call.args.elements));
    const target = await resolveWhiteboardTarget(ctx, call, allowCreate);
    if ("error" in target) return call.finish({ error: target.error });
    const title = optString(call.args.title);

    if (action === "draw") {
      const dtRaw = optString(call.args.diagram_type)?.toLowerCase();
      const specialtyType = dtRaw === "matrix" || dtRaw === "timeline" ? dtRaw : undefined;
      const mermaidInput = rawString(call.args.mermaid)?.trim();

      if (specialtyType || mermaidInput) {
        const dirRaw = optString(call.args.direction)?.toUpperCase();
        const direction: WhiteboardDirection | undefined =
          dirRaw === "LR" ? "LR" : dirRaw === "TD" || dirRaw === "TB" ? "TD" : undefined;
        const rawNodes = Array.isArray(call.args.nodes)
          ? (call.args.nodes as Array<Record<string, unknown>>).map(
              (n): WhiteboardFlowNodeInput => ({
                id: optString(n.id),
                label: optString(n.label) ?? optString(n.title) ?? "节点",
                kind: optString(n.kind) ?? optString(n.shape),
                note: optString(n.note) ?? optString(n.subtitle),
                group: optString(n.group),
                fill: optString(n.fill),
                strokeColor: optString(n.stroke_color) ?? optString(n.strokeColor),
                strokeStyle: (optString(n.stroke_style) ?? optString(n.strokeStyle)) as
                  | WhiteboardStrokeStyle
                  | undefined,
              }),
            )
          : undefined;
        const rawEdges = Array.isArray(call.args.edges)
          ? (call.args.edges as Array<Record<string, unknown>>).map(
              (e): WhiteboardFlowEdgeInput => ({
                from: String(e.from ?? "").trim(),
                to: String(e.to ?? "").trim(),
                label: optString(e.label),
                shape: (optString(e.shape) ?? optString(e.arrow_shape)) as
                  | WhiteboardArrowShape
                  | undefined,
                strokeStyle: (optString(e.stroke_style) ?? optString(e.strokeStyle)) as
                  | WhiteboardStrokeStyle
                  | undefined,
                strokeColor: optString(e.stroke_color) ?? optString(e.strokeColor),
                bidirectional: e.bidirectional === true,
              }),
            )
          : undefined;
        const rawGroups = Array.isArray(call.args.groups)
          ? (call.args.groups as Array<Record<string, unknown>>)
              .map(
                (g): WhiteboardFlowGroupInput => ({
                  id: optString(g.id) ?? "",
                  title: optString(g.title) ?? optString(g.label) ?? "分组",
                  fill: optString(g.fill),
                  strokeColor: optString(g.stroke_color) ?? optString(g.strokeColor),
                }),
              )
              .filter((g) => g.id.length > 0)
          : undefined;

        const updated = drawWhiteboardFlowchart(target.existingJson, {
          title,
          mermaid: mermaidInput,
          diagramType: specialtyType,
          direction,
          nodes: rawNodes,
          edges: rawEdges,
          groups: rawGroups,
          autoLayout: true,
          replaceBoard: call.args.replace_board === true,
          markdown: rawString(call.args.markdown),
        });
        const persisted = await persistWhiteboardMutation(
          ctx,
          target,
          updated.json,
          title,
          placeOnCanvas,
        );
        return call.finish({
          ok: true,
          action,
          format: "loom-whiteboard-v3",
          layoutUsed: updated.layoutUsed ?? specialtyType ?? "mermaid",
          ...persisted,
          filePath: target.filePath,
          nodeCount: updated.nodeCount,
          edgeCount: updated.edgeCount,
          elementCount: updated.elementCount,
          addedIds: updated.addedIds,
          note: "Layout and typography are finalized deterministically — do not loop on inspect/edit unless fixing a factual text error.",
        });
      }

      const spec = resolveUnifiedDiagramSpec(call.args, title);
      if (!spec) {
        return call.finish({
          error:
            "draw requires a valid diagram ({ type: 'architecture' | 'flow' | 'tree', groups?, nodes?, edges?, root? }), mindmap, mermaid, or diagram_type ('matrix' | 'timeline').",
        });
      }
      const layout = layoutDiagram(spec);
      const merged = mergeDiagramIntoWhiteboardJson(target.existingJson, spec, layout, {
        replaceBoard: call.args.replace_board === true,
        markdown: rawString(call.args.markdown),
      });
      const resolvedTitle = title ?? spec.title;
      const persisted = await persistWhiteboardMutation(
        ctx,
        target,
        merged.json,
        resolvedTitle,
        placeOnCanvas,
      );
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        layoutUsed: spec.type,
        ...persisted,
        filePath: target.filePath,
        nodeCount: merged.nodeCount,
        edgeCount: merged.edgeCount,
        elementCount: merged.elementCount,
        addedIds: merged.addedIds,
        note: "Layout, grouping, corridor routing, and typography are deterministically finalized by the unified DesignPod diagram engine — do not inspect or nudge element coordinates unless fixing a factual text mistake.",
      });
    }

    if (action === "edit") {
      const updateTopicObj =
        call.args.update_topic &&
        typeof call.args.update_topic === "object" &&
        !Array.isArray(call.args.update_topic)
          ? (call.args.update_topic as Record<string, unknown>)
          : undefined;
      const summaryObj =
        call.args.add_summary &&
        typeof call.args.add_summary === "object" &&
        !Array.isArray(call.args.add_summary)
          ? (call.args.add_summary as Record<string, unknown>)
          : undefined;
      const hasMindmapEdit = Boolean(
        optString(call.args.append_to_topic) ||
          updateTopicObj ||
          optString(call.args.delete_topic) ||
          summaryObj,
      );

      let currentJson = target.existingJson;
      const addedIds: string[] = [];
      const updatedIds: string[] = [];
      const deletedIds: string[] = [];
      let elementCount = 0;
      let mutated = false;

      if (hasMindmapEdit) {
        const res = drawWhiteboardMindmap(currentJson, {
          title,
          appendToTopic: optString(call.args.append_to_topic),
          branches: Array.isArray(call.args.branches)
            ? (call.args.branches as Array<string | WhiteboardMindmapInput>)
            : undefined,
          updateTopic:
            updateTopicObj &&
            optString(updateTopicObj.target) &&
            optString(updateTopicObj.new_topic ?? updateTopicObj.newTopic)
              ? {
                  target: optString(updateTopicObj.target)!,
                  newTopic: optString(updateTopicObj.new_topic ?? updateTopicObj.newTopic)!,
                }
              : undefined,
          deleteTopic: optString(call.args.delete_topic),
          addSummary:
            summaryObj &&
            Array.isArray(summaryObj.child_topics ?? summaryObj.childTopics) &&
            optString(summaryObj.summary_text ?? summaryObj.summaryText)
              ? {
                  parentTopic: optString(summaryObj.parent_topic ?? summaryObj.parentTopic),
                  childTopics: ((summaryObj.child_topics ?? summaryObj.childTopics) as unknown[])
                    .map((x) => (typeof x === "string" ? x.trim() : ""))
                    .filter(Boolean),
                  summaryText: optString(summaryObj.summary_text ?? summaryObj.summaryText)!,
                }
              : undefined,
          layout: optString(call.args.layout) as WhiteboardMindLayout | undefined,
          replaceBoard: false,
          markdown: rawString(call.args.markdown),
        });
        currentJson = res.json;
        addedIds.push(...res.addedIds);
        updatedIds.push(...res.updatedIds);
        deletedIds.push(...res.deletedIds);
        elementCount = res.elementCount;
        mutated = true;
      }

      const rawItems = Array.isArray(call.args.elements)
        ? (call.args.elements as Array<Record<string, unknown>>)
        : [];
      if (rawItems.length > 0) {
        const mapped: WhiteboardExtraElementInput[] = [];
        for (const raw of rawItems) {
          const kind = (optString(raw.kind) ?? "note") as WhiteboardExtraElementInput["kind"];
          let imageUrl = optString(raw.image_url) ?? optString(raw.imageUrl);
          let width = optNumber(raw.width);
          let height = optNumber(raw.height);
          if (kind === "image" && !imageUrl) {
            const imagePath = optString(raw.image_path) ?? optString(raw.imagePath);
            if (imagePath) {
              const resolved = resolveWorkspaceImageAsDataUrl(ctx, imagePath, width, height);
              if (resolved) {
                imageUrl = resolved.url;
                width = resolved.width;
                height = resolved.height;
              }
            }
          }
          mapped.push({
            kind,
            id: optString(raw.id),
            text: rawString(raw.text),
            title: optString(raw.title),
            note: optString(raw.note),
            shape: optString(raw.shape),
            x: optNumber(raw.x),
            y: optNumber(raw.y),
            width,
            height,
            fill: optString(raw.fill),
            strokeColor: optString(raw.stroke_color) ?? optString(raw.strokeColor),
            strokeStyle: (optString(raw.stroke_style) ?? optString(raw.strokeStyle)) as
              | WhiteboardStrokeStyle
              | undefined,
            textColor: optString(raw.text_color) ?? optString(raw.textColor),
            bold: raw.bold === true,
            align: optString(raw.align) as "left" | "center" | "right" | undefined,
            imageUrl,
            fromId: optString(raw.from_id) ?? optString(raw.fromId) ?? optString(raw.from),
            toId: optString(raw.to_id) ?? optString(raw.toId) ?? optString(raw.to),
            label: optString(raw.label),
            arrowShape: (optString(raw.arrow_shape) ?? optString(raw.arrowShape)) as
              | WhiteboardArrowShape
              | undefined,
          });
        }
        const res = addWhiteboardElements(currentJson, mapped, {
          title,
          replaceBoard: call.args.replace_board === true,
        });
        currentJson = res.json;
        addedIds.push(...res.addedIds);
        elementCount = res.elementCount;
        mutated = true;
      }

      const deleteIds = Array.isArray(call.args.delete_element_ids)
        ? call.args.delete_element_ids.filter(
            (x): x is string => typeof x === "string" && x.trim().length > 0,
          )
        : [];
      if (deleteIds.length > 0) {
        const res = deleteWhiteboardElements(currentJson, deleteIds);
        currentJson = res.json;
        deletedIds.push(...res.deletedIds);
        elementCount = res.elementCount;
        mutated = true;
      }

      const elementId = optString(call.args.element_id);
      if (elementId) {
        const res = updateWhiteboardElement(currentJson, elementId, {
          text: rawString(call.args.text),
          title: optString(call.args.element_title),
          note: rawString(call.args.note),
          fill: optString(call.args.fill),
          strokeColor: optString(call.args.stroke_color),
          strokeStyle: optString(call.args.stroke_style) as WhiteboardStrokeStyle | undefined,
          x: optNumber(call.args.x),
          y: optNumber(call.args.y),
          width: optNumber(call.args.width),
          height: optNumber(call.args.height),
        });
        if (res.updatedIds.length === 0) {
          return call.finish({
            error: `Element "${elementId}" was not found on whiteboard "${target.filePath}". Call action='inspect' first to list valid element IDs.`,
          });
        }
        currentJson = res.json;
        updatedIds.push(...res.updatedIds);
        elementCount = res.elementCount;
        mutated = true;
      }

      if (!mutated) {
        return call.finish({
          error:
            "edit requires at least one change: elements, element_id, delete_element_ids, or mindmap edit (append_to_topic / update_topic / delete_topic / add_summary).",
        });
      }

      const persisted = await persistWhiteboardMutation(ctx, target, currentJson, title);
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        ...persisted,
        filePath: target.filePath,
        elementCount,
        addedIds,
        updatedIds,
        deletedIds,
      });
    }

    if (action === "clear") {
      const updated = addWhiteboardElements(target.existingJson, [], {
        title,
        replaceBoard: true,
      });
      const persisted = await persistWhiteboardMutation(ctx, target, updated.json, title);
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        ...persisted,
        filePath: target.filePath,
        elementCount: updated.elementCount,
      });
    }

    return call.finish({
      error: `Unsupported loom_whiteboard action: "${action}". Use draw | edit | inspect | clear.`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomWhiteboardToolHandlers: ToolHandlers = {
  loom_whiteboard: loomWhiteboard,
};
