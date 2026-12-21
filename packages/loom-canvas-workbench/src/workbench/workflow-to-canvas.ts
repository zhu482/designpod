import { getCanvasActiveLocale } from "../platform/canvas-locale";
import type { CanvasWorkflowDetail, CanvasWorkflowGraphNode } from "../platform/workflow-bridge";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import type { CanvasFormCardNode, CanvasFormCardRole } from "./CanvasFormCard";
import type { CanvasWorkflowFlowInstance } from "./CanvasWorkflowFlowFrame";
import type { WorkbenchImage } from "./ImageAssetNode";
import type { CanvasEdge } from "./model/canvas-domain";
import { computeCanvasFlowLocalFingerprint } from "./workflow-canvas-sync";

const ANNOTATION_KINDS = new Set(["text", "note", "shape"]);
const FORM_ROLES = new Set<string>([
  "trigger",
  "asset",
  "prompt",
  "approval",
  "condition",
  "output",
]);

const FRAME_PAD_X = 28;
const FRAME_PAD_TOP = 38;
const FRAME_PAD_BOTTOM = 28;
const COL_GAP = 64;
const ROW_GAP = 48;

export type CanvasRectBox = { x: number; y: number; width: number; height: number };

export type SpreadWorkflowFlowResult = {
  flow: CanvasWorkflowFlowInstance;
  formCards: CanvasFormCardNode[];
  basicNodes: CanvasBasicNode[];
  images: WorkbenchImage[];
  edges: CanvasEdge[];
};

function strField(node: CanvasWorkflowGraphNode, key: string): string {
  const val = node.fields[key];
  return typeof val === "string" ? val : "";
}

function estimateCardSize(node: CanvasWorkflowGraphNode): { width: number; height: number } {
  if (node.kind === "condition" || node.kind === "output") return { width: 264, height: 184 };
  if (node.kind === "trigger") return { width: 300, height: 224 };
  if (node.kind === "asset" || node.kind === "prompt") return { width: 300, height: 214 };
  if (node.kind === "approval") return { width: 300, height: 260 };
  if (node.kind === "llm" || node.kind === "agent") return { width: 340, height: 320 };
  if (node.kind === "image") {
    const artifact = strField(node, "artifactKind") || strField(node, "media") || "image";
    if (artifact === "image") return { width: 300, height: 300 };
    if (artifact === "video") return { width: 380, height: 280 };
    if (artifact === "webpage" || artifact === "presentation") return { width: 534, height: 300 };
    return { width: 340, height: 320 };
  }
  return { width: 300, height: 240 };
}

function formRoleForWorkflowKind(kind: string): CanvasFormCardRole {
  if (kind === "trigger") return "trigger";
  if (kind === "asset" || kind === "prompt") return "asset";
  if (kind === "approval") return "approval";
  if (kind === "condition") return "condition";
  return "output";
}

function defaultCardTitle(node: CanvasWorkflowGraphNode): string {
  const isZh = getCanvasActiveLocale() === "zh-CN";
  const explicit =
    strField(node, "artifactTitle").trim() ||
    strField(node, "label").trim() ||
    strField(node, "title").trim();
  if (explicit) return explicit;
  if (node.kind === "trigger") return isZh ? "入口" : "Trigger";
  if (node.kind === "asset" || node.kind === "prompt") return isZh ? "素材" : "Asset";
  if (node.kind === "llm" || node.kind === "agent") return isZh ? "AI 处理" : "AI Step";
  if (node.kind === "approval") return isZh ? "用户确认" : "Approval";
  if (node.kind === "condition") return isZh ? "条件分流" : "Condition";
  if (node.kind === "output") return isZh ? "输出" : "Output";
  if (node.kind === "browser") return isZh ? "浏览器操作" : "Browser";
  if (node.kind === "tool") return isZh ? "工具调用" : "Tool";
  if (node.kind === "canvas_op") return isZh ? "画布操作" : "Canvas Op";
  if (node.kind === "subworkflow") return isZh ? "子工作流" : "Subworkflow";
  if (node.kind === "image") {
    const artifact = strField(node, "artifactKind") || strField(node, "media") || "image";
    if (artifact === "video") return isZh ? "视频" : "Video";
    if (artifact === "doc") return isZh ? "文档" : "Document";
    if (artifact === "webpage") return isZh ? "网页" : "Webpage";
    if (artifact === "presentation") return isZh ? "演示文稿" : "Slides";
    if (artifact === "whiteboard") return isZh ? "白板" : "Whiteboard";
    return isZh ? "图片" : "Image";
  }
  return isZh ? "步骤" : "Step";
}

/**
 * Strictly 1-to-1 materializes a Workflow onto the Design Canvas:
 * - Control/input nodes (trigger, asset, prompt, approval, condition, output) -> composable CanvasFormCard
 * - Content/artifact nodes (llm, agent, image/video/doc/webpage/presentation/whiteboard) -> native Canvas cards
 * - All workflow edges -> real CanvasEdges
 * - Wrapped inside one clean Glass-Box WorkflowFlowInstance frame in open space.
 */
export function buildSpreadWorkflowFlow(
  detail: CanvasWorkflowDetail,
  preferredOrigin: { x: number; y: number },
  existingRects: readonly CanvasRectBox[],
): SpreadWorkflowFlowResult | null {
  const stepNodes = detail.graph.nodes
    .filter((n) => !ANNOTATION_KINDS.has(n.kind))
    .sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y);

  if (stepNodes.length === 0) return null;

  const stepSet = new Set(stepNodes.map((n) => n.id));
  const validEdges = detail.graph.edges.filter(
    (e) => stepSet.has(e.from) && stepSet.has(e.to) && e.from !== e.to,
  );

  // Compute topological column depth (ignoring back-edges/cycles cleanly).
  const incomingCount = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of stepNodes) incomingCount.set(n.id, 0);
  for (const e of validEdges) {
    incomingCount.set(e.to, (incomingCount.get(e.to) ?? 0) + 1);
    const list = outgoing.get(e.from);
    if (list) list.push(e.to);
    else outgoing.set(e.from, [e.to]);
  }

  const depthById = new Map<string, number>();
  const queue: string[] = [];
  for (const n of stepNodes) {
    if ((incomingCount.get(n.id) ?? 0) === 0) {
      depthById.set(n.id, 0);
      queue.push(n.id);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = depthById.get(cur) ?? 0;
    for (const next of outgoing.get(cur) ?? []) {
      const nextDepth = d + 1;
      if (nextDepth > (depthById.get(next) ?? -1) && nextDepth < stepNodes.length) {
        depthById.set(next, nextDepth);
        queue.push(next);
      }
    }
  }
  for (const n of stepNodes) {
    if (!depthById.has(n.id)) depthById.set(n.id, 0);
  }

  // Group into columns and measure relative coordinates.
  const columns = new Map<number, CanvasWorkflowGraphNode[]>();
  for (const n of stepNodes) {
    const col = depthById.get(n.id) ?? 0;
    const bucket = columns.get(col);
    if (bucket) bucket.push(n);
    else columns.set(col, [n]);
  }
  const sortedCols = [...columns.keys()].sort((a, b) => a - b);
  const relPos = new Map<string, CanvasRectBox>();

  let cursorX = FRAME_PAD_X;
  let maxColHeight = 0;
  const colHeights = new Map<number, number>();
  for (const col of sortedCols) {
    const bucket = columns.get(col)!;
    bucket.sort((a, b) => a.at.y - b.at.y);
    const h = bucket.reduce(
      (sum, n, idx) => sum + estimateCardSize(n).height + (idx > 0 ? ROW_GAP : 0),
      0,
    );
    colHeights.set(col, h);
    if (h > maxColHeight) maxColHeight = h;
  }

  for (const col of sortedCols) {
    const bucket = columns.get(col)!;
    const colWidth = Math.max(...bucket.map((n) => estimateCardSize(n).width));
    const colHeight = colHeights.get(col) ?? 0;
    let cursorY = FRAME_PAD_TOP + Math.round((maxColHeight - colHeight) / 2);
    for (const n of bucket) {
      const sz = estimateCardSize(n);
      relPos.set(n.id, { x: cursorX, y: cursorY, width: sz.width, height: sz.height });
      cursorY += sz.height + ROW_GAP;
    }
    cursorX += colWidth + COL_GAP;
  }

  const totalWidth = Math.max(460, cursorX - COL_GAP + FRAME_PAD_X);
  const totalHeight = Math.max(300, FRAME_PAD_TOP + maxColHeight + FRAME_PAD_BOTTOM);

  // Place entire frame cleanly in open canvas space without overlapping existing cards.
  let frameX = Math.round(preferredOrigin.x - totalWidth / 2);
  let frameY = Math.round(preferredOrigin.y - totalHeight / 2);
  const hitsObstacle = (fx: number, fy: number) =>
    existingRects.some(
      (r) =>
        fx < r.x + r.width + 64 &&
        fx + totalWidth + 64 > r.x &&
        fy < r.y + r.height + 64 &&
        fy + totalHeight + 64 > r.y,
    );

  if (hitsObstacle(frameX, frameY)) {
    // Try placing cleanly below all existing canvas content, or to the right.
    const maxBottom = existingRects.reduce((acc, r) => Math.max(acc, r.y + r.height), frameY);
    const minLeft = existingRects.reduce((acc, r) => Math.min(acc, r.x), frameX);
    const belowY = Math.round(maxBottom + 96);
    const belowX = Math.round(minLeft);
    if (!hitsObstacle(belowX, belowY)) {
      frameX = belowX;
      frameY = belowY;
    } else {
      const maxRight = existingRects.reduce((acc, r) => Math.max(acc, r.x + r.width), frameX);
      frameX = Math.round(maxRight + 110);
      frameY = Math.round(preferredOrigin.y - totalHeight / 2);
    }
  }

  const instanceId = `wf-flow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const nodeMap: Record<string, string> = {};
  const nodeKinds: Record<string, "canvasForm" | "basicCanvas" | "imageAsset"> = {};
  const stepOrder = stepNodes.map((n) => n.id);

  const formCards: CanvasFormCardNode[] = [];
  const basicNodes: CanvasBasicNode[] = [];
  const images: WorkbenchImage[] = [];

  for (const wfNode of stepNodes) {
    const box = relPos.get(wfNode.id)!;
    const absX = frameX + box.x;
    const absY = frameY + box.y;
    const canvasId = `${instanceId}-${wfNode.id}`;
    const title = defaultCardTitle(wfNode);
    nodeMap[wfNode.id] = canvasId;

    if (FORM_ROLES.has(wfNode.kind)) {
      nodeKinds[wfNode.id] = "canvasForm";
      const role = formRoleForWorkflowKind(wfNode.kind);
      const defaultText =
        wfNode.kind === "trigger"
          ? strField(wfNode, "defaultPrompt").trim()
          : strField(wfNode, "text").trim();
      const rawConfirmMode = strField(wfNode, "confirmMode").trim();
      const confirmMode: "form" | "select" | undefined =
        wfNode.kind === "approval"
          ? rawConfirmMode === "select" || rawConfirmMode === "approve"
            ? "select"
            : "form"
          : undefined;
      const formMode: "manual" | "auto" | undefined =
        wfNode.kind === "approval"
          ? strField(wfNode, "formMode").trim() === "auto"
            ? "auto"
            : "manual"
          : undefined;
      const rawSelectMode = strField(wfNode, "selectMode").trim();
      const selectMode: "single" | "multiple" | "none" | undefined =
        wfNode.kind === "approval"
          ? rawSelectMode === "multiple"
            ? "multiple"
            : rawSelectMode === "none" || rawConfirmMode === "approve"
              ? "none"
              : "single"
          : undefined;
      const description =
        wfNode.kind === "approval"
          ? confirmMode === "select"
            ? strField(wfNode, "selectTitle").trim() || strField(wfNode, "question").trim()
            : strField(wfNode, "question").trim()
          : wfNode.kind === "condition"
            ? strField(wfNode, "rule").trim()
            : strField(wfNode, "title").trim();
      formCards.push({
        id: canvasId,
        flowInstanceId: instanceId,
        workflowId: detail.summary.id,
        workflowNodeId: wfNode.id,
        role,
        title,
        x: absX,
        y: absY,
        width: box.width,
        height: box.height,
        textValue: "",
        defaultText,
        description,
        questionsJson: wfNode.kind === "approval" ? strField(wfNode, "questionsJson") : undefined,
        confirmMode,
        formMode,
        autoInstruction:
          wfNode.kind === "approval"
            ? strField(wfNode, "autoInstruction").trim() || undefined
            : undefined,
        selectMode,
        continueLabel:
          wfNode.kind === "approval"
            ? strField(wfNode, "continueLabel").trim() || undefined
            : undefined,
        allowRegenerate:
          wfNode.kind === "approval"
            ? strField(wfNode, "allowRegenerate").trim() !== "no"
            : undefined,
        feedbackRequired:
          wfNode.kind === "approval"
            ? strField(wfNode, "feedbackRequired").trim() === "yes"
            : undefined,
        outputTarget: wfNode.kind === "output" ? strField(wfNode, "target") || "notify" : undefined,
      });
      continue;
    }

    if (wfNode.kind === "image") {
      const artifact = strField(wfNode, "artifactKind") || strField(wfNode, "media") || "image";
      const prompt = strField(wfNode, "prompt").trim();
      if (artifact === "image") {
        nodeKinds[wfNode.id] = "imageAsset";
        const aspect = strField(wfNode, "aspect");
        const ratio = ["1:1", "3:4", "4:3", "9:16", "16:9"].includes(aspect)
          ? (aspect as WorkbenchImage["ratio"])
          : "1:1";
        images.push({
          id: canvasId,
          name: title,
          x: absX,
          y: absY,
          status: "ready",
          ratio,
          prompt,
          model: strField(wfNode, "model") || undefined,
          workflowPending: true,
        });
        continue;
      }

      nodeKinds[wfNode.id] = "basicCanvas";
      if (artifact === "video") {
        basicNodes.push({
          id: canvasId,
          kind: "video",
          title,
          text: prompt,
          videoPrompt: prompt,
          x: absX,
          y: absY,
          width: box.width,
          height: box.height,
          videoAspect: strField(wfNode, "aspect") || "16:9",
          videoLength: typeof wfNode.fields.duration === "number" ? wfNode.fields.duration : 5,
          videoResolution: strField(wfNode, "resolution") || "720p",
        });
      } else if (artifact === "webpage" || artifact === "presentation") {
        basicNodes.push({
          id: canvasId,
          kind: "page",
          artifactFormat: artifact === "presentation" ? "presentation" : "html",
          title,
          text: prompt,
          textInstruction: prompt,
          x: absX,
          y: absY,
          width: box.width,
          height: box.height,
        });
      } else if (artifact === "whiteboard") {
        basicNodes.push({
          id: canvasId,
          kind: "sketch",
          title,
          text: prompt,
          textInstruction: prompt,
          x: absX,
          y: absY,
          width: box.width,
          height: box.height,
        });
      } else {
        const isZh = getCanvasActiveLocale() === "zh-CN";
        basicNodes.push({
          id: canvasId,
          kind: "text",
          title,
          text: prompt ? `${isZh ? "【待生成文档】" : "[Pending Document]"}\n${prompt}` : "",
          textInstruction: prompt,
          x: absX,
          y: absY,
          width: box.width,
          height: box.height,
        });
      }
      continue;
    }

    // llm / agent / browser / tool / canvas_op / subworkflow -> native Canvas text card
    nodeKinds[wfNode.id] = "basicCanvas";
    const isZh = getCanvasActiveLocale() === "zh-CN";
    let stepSummary = strField(wfNode, "prompt").trim() || strField(wfNode, "task").trim();
    if (!stepSummary) {
      if (wfNode.kind === "browser") {
        stepSummary = [
          strField(wfNode, "action"),
          strField(wfNode, "url"),
          strField(wfNode, "instruction"),
        ]
          .filter(Boolean)
          .join(" · ");
      } else if (wfNode.kind === "tool") {
        stepSummary = strField(wfNode, "toolName");
      } else if (wfNode.kind === "canvas_op") {
        stepSummary = strField(wfNode, "operation");
      } else if (wfNode.kind === "subworkflow") {
        stepSummary = strField(wfNode, "workflowId");
      }
    }
    const pendingTag =
      wfNode.kind === "browser"
        ? isZh
          ? "【浏览器步骤】"
          : "[Browser Step]"
        : wfNode.kind === "tool"
          ? isZh
            ? "【工具步骤】"
            : "[Tool Step]"
          : wfNode.kind === "canvas_op"
            ? isZh
              ? "【画布操作】"
              : "[Canvas Op]"
            : wfNode.kind === "subworkflow"
              ? isZh
                ? "【子工作流】"
                : "[Subworkflow]"
              : isZh
                ? "【等待运行 AI 处理】"
                : "[Pending AI Step]";
    basicNodes.push({
      id: canvasId,
      kind: "text",
      title,
      text: stepSummary ? `${pendingTag}\n${stepSummary}` : pendingTag,
      textInstruction: stepSummary,
      x: absX,
      y: absY,
      width: box.width,
      height: box.height,
    });
  }

  const edges: CanvasEdge[] = validEdges.map((e, idx) => ({
    id: `${instanceId}-edge-${idx + 1}`,
    source: nodeMap[e.from]!,
    sourceHandle: FORM_ROLES.has(stepNodes.find((n) => n.id === e.from)?.kind || "")
      ? "output"
      : undefined,
    target: nodeMap[e.to]!,
    targetHandle: FORM_ROLES.has(stepNodes.find((n) => n.id === e.to)?.kind || "")
      ? "input"
      : undefined,
    data: {
      flowInstanceId: instanceId,
      workflowEdgeId: e.id,
      ...(e.branch ? { branch: e.branch } : {}),
    },
  }));

  const syncedFingerprint = computeCanvasFlowLocalFingerprint({
    nodeMap,
    nodeKinds,
    basicNodes,
    images,
    canvasForms: formCards,
  });

  const flow: CanvasWorkflowFlowInstance = {
    id: instanceId,
    workflowId: detail.summary.id,
    title: detail.summary.title,
    syncedRevision: detail.revision,
    syncedFingerprint,
    nodeMap,
    stepOrder,
    nodeKinds,
    appliedOutputs: [],
    collapsed: false,
    x: frameX,
    y: frameY,
    width: totalWidth,
    height: totalHeight,
  };

  return { flow, formCards, basicNodes, images, edges };
}

/** Recomputes a workflow flow frame's tight bounding box around its current member positions. */
export function computeWorkflowFlowBounds(
  flow: CanvasWorkflowFlowInstance,
  memberRects: readonly CanvasRectBox[],
): { x: number; y: number; width: number; height: number } {
  if (memberRects.length === 0) {
    return { x: flow.x, y: flow.y, width: flow.width, height: flow.height };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of memberRects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return {
    x: Math.round(minX - FRAME_PAD_X),
    y: Math.round(minY - FRAME_PAD_TOP),
    width: Math.max(460, Math.round(maxX - minX + FRAME_PAD_X * 2)),
    height: Math.max(260, Math.round(maxY - minY + FRAME_PAD_TOP + FRAME_PAD_BOTTOM)),
  };
}
