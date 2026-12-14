import { join, resolve, sep } from "node:path";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { imageSizeOfBytes } from "@designpod/studio-engine/image-size";
import type {
  WhiteboardArrowShape,
  WhiteboardDiagramType,
  WhiteboardDirection,
  WhiteboardExtraElementInput,
  WhiteboardFlowEdgeInput,
  WhiteboardFlowGroupInput,
  WhiteboardFlowNodeInput,
  WhiteboardMindLayout,
  WhiteboardMindmapInput,
  WhiteboardStrokeStyle,
  WhiteboardThemeName,
} from "@designpod/studio-engine/whiteboard-engine";
import {
  addWhiteboardElements,
  deleteWhiteboardElements,
  drawWhiteboardFlowchart,
  drawWhiteboardMindmap,
  inspectWhiteboard,
  updateWhiteboardElement,
} from "@designpod/studio-engine/whiteboard-engine";
import {
  layoutDiagram,
  mergeDiagramIntoWhiteboardJson,
  normalizeDiagramSpec,
  parseDiagramSpec,
} from "@designpod/core/diagram";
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
): Promise<{ projectId: string; cardId?: string; revision?: number }> {
  const { canvasStore } = getLoomServices(ctx.deps.dataDir!);
  await canvasStore.writeFile({
    agentId: target.scopedKey,
    path: target.filePath,
    text: json,
  });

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
      type: title || target.newlyLinked ? "update-card" : "touch-card",
      id: target.cardId,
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

async function loomWhiteboard(ctx: RunContext, call: ToolCall) {
  const action = optString(call.args.action);
  if (!action) {
    return call.finish({
      error:
        "action is required (inspect | draw_diagram | draw_flowchart | draw_mindmap | add_elements | update_element | delete_elements | clear).",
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
      action === "draw_diagram" ||
      action === "draw_flowchart" ||
      action === "draw_mindmap" ||
      action === "add_elements";
    const target = await resolveWhiteboardTarget(ctx, call, allowCreate);
    if ("error" in target) return call.finish({ error: target.error });
    const title = optString(call.args.title);

    if (action === "draw_diagram") {
      const rawDiagram = call.args.diagram;
      const spec =
        typeof rawDiagram === "string"
          ? parseDiagramSpec(rawDiagram)
          : normalizeDiagramSpec(
              rawDiagram && typeof rawDiagram === "object" && !Array.isArray(rawDiagram)
                ? {
                    ...(title ? { title } : {}),
                    ...(rawDiagram as Record<string, unknown>),
                  }
                : {
                    type: optString(call.args.type) ?? optString(call.args.diagram_type),
                    ...(title ? { title } : {}),
                    direction: optString(call.args.direction),
                    groups: call.args.groups,
                    nodes: call.args.nodes,
                    edges: call.args.edges,
                    root: call.args.root,
                  },
            );
      if (!spec) {
        return call.finish({
          error:
            "draw_diagram requires a valid diagram spec: { type: 'architecture' | 'flow', groups?, nodes, edges } or { type: 'tree', root }.",
        });
      }
      const layout = layoutDiagram(spec);
      const merged = mergeDiagramIntoWhiteboardJson(target.existingJson, spec, layout, {
        replaceBoard: call.args.replace_board === true,
        markdown: rawString(call.args.markdown),
      });
      const resolvedTitle = title ?? spec.title;
      const persisted = await persistWhiteboardMutation(ctx, target, merged.json, resolvedTitle);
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

    if (action === "draw_flowchart") {
      const dirRaw = optString(call.args.direction)?.toUpperCase();
      const direction: WhiteboardDirection | undefined =
        dirRaw === "LR" ? "LR" : dirRaw === "TD" || dirRaw === "TB" ? "TD" : undefined;
      const dtRaw = optString(call.args.diagram_type)?.toLowerCase();
      const diagramType: WhiteboardDiagramType | undefined =
        dtRaw === "flowchart" ||
        dtRaw === "stages" ||
        dtRaw === "architecture" ||
        dtRaw === "matrix" ||
        dtRaw === "timeline"
          ? dtRaw
          : undefined;
      const themeRaw = optString(call.args.theme)?.toLowerCase();
      const theme: WhiteboardThemeName | undefined =
        themeRaw === "mist" || themeRaw === "warm" || themeRaw === "slate" ? themeRaw : undefined;

      const rawNodes = Array.isArray(call.args.nodes)
        ? (call.args.nodes as Array<Record<string, unknown>>).map(
            (n): WhiteboardFlowNodeInput => ({
              id: optString(n.id),
              label: optString(n.label) ?? optString(n.title) ?? "节点",
              kind: optString(n.kind) ?? optString(n.shape),
              note: optString(n.note),
              group: optString(n.group),
              fill: optString(n.fill),
              strokeColor: optString(n.stroke_color) ?? optString(n.strokeColor),
              strokeStyle: (optString(n.stroke_style) ?? optString(n.strokeStyle)) as
                | WhiteboardStrokeStyle
                | undefined,
              x: optNumber(n.x),
              y: optNumber(n.y),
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

      const hasManualCoords =
        Array.isArray(call.args.nodes) &&
        (call.args.nodes as Array<Record<string, unknown>>).some(
          (n) => optNumber(n.x) !== undefined || optNumber(n.y) !== undefined,
        );
      const canUseUnifiedEngine =
        !rawString(call.args.mermaid) &&
        diagramType !== "matrix" &&
        diagramType !== "timeline" &&
        call.args.auto_layout !== false &&
        (!theme || theme === "mist") &&
        !hasManualCoords &&
        Array.isArray(call.args.nodes) &&
        call.args.nodes.length > 0;

      if (canUseUnifiedEngine) {
        const unifiedNodes = (call.args.nodes as Array<Record<string, unknown>>).map((n) => {
          const rawKind = (optString(n.kind) ?? optString(n.shape) ?? "").toLowerCase();
          const kind =
            rawKind === "decision" || rawKind === "diamond"
              ? "decision"
              : rawKind === "focus" || rawKind === "highlight"
                ? "focus"
                : rawKind === "muted" || rawKind === "note" || rawKind === "warning"
                  ? "muted"
                  : "card";
          return {
            id: optString(n.id),
            title: optString(n.title) ?? optString(n.label) ?? "节点",
            subtitle: optString(n.subtitle) ?? optString(n.note),
            kind,
            group: optString(n.group),
            role: optString(n.role),
          };
        });
        const unifiedEdges = Array.isArray(call.args.edges)
          ? (call.args.edges as Array<Record<string, unknown>>).map((e) => {
              const strokeStyle = (
                optString(e.style) ??
                optString(e.stroke_style) ??
                optString(e.strokeStyle) ??
                ""
              ).toLowerCase();
              return {
                from: String(e.from ?? "").trim(),
                to: String(e.to ?? "").trim(),
                label: optString(e.label),
                style: strokeStyle === "dashed" ? "dashed" : "solid",
                emphasis: e.emphasis === true,
              };
            })
          : [];
        const unifiedGroups = Array.isArray(call.args.groups)
          ? (call.args.groups as Array<Record<string, unknown>>)
              .map((g) => ({
                id: optString(g.id) ?? "",
                title: optString(g.title) ?? optString(g.label) ?? "分组",
                variant: optString(g.variant),
                row: optNumber(g.row),
              }))
              .filter((g) => g.id.length > 0)
          : undefined;
        const unifiedType =
          diagramType === "architecture" ||
          diagramType === "stages" ||
          (unifiedGroups && unifiedGroups.length > 0)
            ? "architecture"
            : "flow";
        const unifiedSpec = normalizeDiagramSpec({
          type: unifiedType,
          ...(title ? { title } : {}),
          direction: direction === "TD" ? "TD" : "LR",
          groups: unifiedGroups,
          nodes: unifiedNodes,
          edges: unifiedEdges,
        });
        if (unifiedSpec) {
          const layout = layoutDiagram(unifiedSpec);
          const merged = mergeDiagramIntoWhiteboardJson(target.existingJson, unifiedSpec, layout, {
            replaceBoard: call.args.replace_board === true,
            markdown: rawString(call.args.markdown),
          });
          const persisted = await persistWhiteboardMutation(
            ctx,
            target,
            merged.json,
            title ?? unifiedSpec.title,
          );
          return call.finish({
            ok: true,
            action,
            format: "loom-whiteboard-v3",
            layoutUsed: unifiedSpec.type,
            ...persisted,
            filePath: target.filePath,
            nodeCount: merged.nodeCount,
            edgeCount: merged.edgeCount,
            elementCount: merged.elementCount,
            addedIds: merged.addedIds,
            note: "Layout, grouping, corridor routing, and typography are deterministically finalized by the unified DesignPod diagram engine — do not inspect or nudge element coordinates unless fixing a factual text mistake.",
          });
        }
      }

      const updated = drawWhiteboardFlowchart(target.existingJson, {
        title,
        mermaid: rawString(call.args.mermaid),
        diagramType,
        theme,
        direction,
        nodes: rawNodes,
        edges: rawEdges,
        groups: rawGroups,
        autoLayout: call.args.auto_layout !== false,
        replaceBoard: call.args.replace_board === true,
        markdown: rawString(call.args.markdown),
      });
      const persisted = await persistWhiteboardMutation(ctx, target, updated.json, title);
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        layoutUsed: updated.layoutUsed ?? diagramType ?? "flowchart",
        ...persisted,
        filePath: target.filePath,
        nodeCount: updated.nodeCount,
        edgeCount: updated.edgeCount,
        elementCount: updated.elementCount,
        addedIds: updated.addedIds,
        note: "Layout, alignment, balanced CJK wrapping, and port routing are deterministically finalized by the whiteboard engine — do not inspect or nudge element coordinates unless fixing a factual content error.",
      });
    }

    if (action === "draw_mindmap") {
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

      const updated = drawWhiteboardMindmap(target.existingJson, {
        title,
        mindmap:
          call.args.mindmap &&
          typeof call.args.mindmap === "object" &&
          !Array.isArray(call.args.mindmap)
            ? (call.args.mindmap as WhiteboardMindmapInput)
            : undefined,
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
        replaceBoard: call.args.replace_board === true,
        markdown: rawString(call.args.markdown),
      });
      const persisted = await persistWhiteboardMutation(ctx, target, updated.json, title);
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        ...persisted,
        filePath: target.filePath,
        elementCount: updated.elementCount,
        addedIds: updated.addedIds,
        updatedIds: updated.updatedIds,
        deletedIds: updated.deletedIds,
      });
    }

    if (action === "add_elements") {
      const rawItems = Array.isArray(call.args.elements)
        ? (call.args.elements as Array<Record<string, unknown>>)
        : [];
      if (rawItems.length === 0) {
        return call.finish({ error: "elements array is required for action='add_elements'." });
      }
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
      const updated = addWhiteboardElements(target.existingJson, mapped, {
        title,
        replaceBoard: call.args.replace_board === true,
      });
      const persisted = await persistWhiteboardMutation(ctx, target, updated.json, title);
      return call.finish({
        ok: true,
        action,
        format: "loom-whiteboard-v3",
        ...persisted,
        filePath: target.filePath,
        elementCount: updated.elementCount,
        addedIds: updated.addedIds,
      });
    }

    if (action === "update_element") {
      const elementId = optString(call.args.element_id);
      if (!elementId) {
        return call.finish({ error: "element_id is required for action='update_element'." });
      }
      const updated = updateWhiteboardElement(target.existingJson, elementId, {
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
      if (updated.updatedIds.length === 0) {
        return call.finish({
          error: `Element "${elementId}" was not found on whiteboard "${target.filePath}". Call action='inspect' first to list valid element IDs.`,
        });
      }
      const persisted = await persistWhiteboardMutation(ctx, target, updated.json, title);
      return call.finish({
        ok: true,
        action,
        ...persisted,
        filePath: target.filePath,
        updatedIds: updated.updatedIds,
        elementCount: updated.elementCount,
      });
    }

    if (action === "delete_elements") {
      const ids = Array.isArray(call.args.element_ids)
        ? call.args.element_ids.filter(
            (x): x is string => typeof x === "string" && x.trim().length > 0,
          )
        : optString(call.args.element_id)
          ? [optString(call.args.element_id)!]
          : [];
      if (ids.length === 0) {
        return call.finish({
          error: "element_ids (or element_id) is required for action='delete_elements'.",
        });
      }
      const updated = deleteWhiteboardElements(target.existingJson, ids);
      const persisted = await persistWhiteboardMutation(ctx, target, updated.json, title);
      return call.finish({
        ok: true,
        action,
        ...persisted,
        filePath: target.filePath,
        deletedIds: updated.deletedIds,
        elementCount: updated.elementCount,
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
        ...persisted,
        filePath: target.filePath,
        elementCount: updated.elementCount,
      });
    }

    return call.finish({
      error: `Unsupported loom_whiteboard action: "${action}".`,
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export const loomWhiteboardToolHandlers: ToolHandlers = {
  loom_whiteboard: loomWhiteboard,
};
