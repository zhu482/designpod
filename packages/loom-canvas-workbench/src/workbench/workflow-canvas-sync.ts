import type { Node } from "@xyflow/react";
import { getCanvasActiveLocale } from "../platform/canvas-locale";
import type {
  CanvasWorkflowActiveChatRun,
  CanvasWorkflowDetail,
  CanvasWorkflowFieldValue,
  CanvasWorkflowGraph,
  CanvasWorkflowGraphEdge,
  CanvasWorkflowGraphNode,
} from "../platform/workflow-bridge";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import type { CanvasFormCardNode, CanvasFormCardRole } from "./CanvasFormCard";
import type { CanvasWorkflowFlowInstance } from "./CanvasWorkflowFlowFrame";
import type { WorkbenchImage } from "./ImageAssetNode";
import type { CanvasEdge } from "./model/canvas-domain";

const ANNOTATION_KINDS = new Set(["text", "note", "shape"]);
const FORM_ROLES = new Set(["trigger", "asset", "prompt", "approval", "condition", "output"]);
const FRAME_PAD_X = 28;
const FRAME_PAD_TOP = 38;
const FRAME_PAD_BOTTOM = 28;

function strField(node: CanvasWorkflowGraphNode, key: string): string {
  const val = node.fields[key];
  return typeof val === "string" ? val : "";
}

function nodeTitleFromGraph(node: CanvasWorkflowGraphNode): string {
  return (
    strField(node, "artifactTitle").trim() ||
    strField(node, "label").trim() ||
    strField(node, "title").trim() ||
    node.id
  );
}

function formRoleForKind(kind: string): CanvasFormCardRole {
  if (kind === "trigger") return "trigger";
  if (kind === "asset" || kind === "prompt") return "asset";
  if (kind === "approval") return "approval";
  if (kind === "condition") return "condition";
  return "output";
}

function parseRawConfigJson(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function patchRawConfigJson(
  existingRaw: unknown,
  patch: Record<string, unknown>,
): string | undefined {
  const base = parseRawConfigJson(existingRaw);
  const merged = { ...base, ...patch };
  if (Object.keys(merged).length === 0) return undefined;
  try {
    return JSON.stringify(merged);
  } catch {
    return typeof existingRaw === "string" ? existingRaw : undefined;
  }
}

function estimateImageRect(img: WorkbenchImage): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const width = img.width && img.width > 0 ? img.width : 300;
  const height = img.height && img.height > 0 ? img.height : 300;
  return { x: img.x, y: img.y, width, height };
}

/**
 * Serializes currently selected React Flow cards & internal edges into a LoomCanvasRecord-compatible
 * snapshot so `POST /api/loom/workflows/distill` operates on exact live unsaved canvas edits.
 */
export function serializeCanvasSelectionForDistill(input: {
  selectedNodes: readonly Node[];
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms: readonly CanvasFormCardNode[];
  edges: readonly CanvasEdge[];
}): Record<string, unknown> {
  const selectedIds = new Set(input.selectedNodes.map((n) => n.id));
  const rfTopLevelPosById = new Map(
    input.selectedNodes.filter((n) => !n.parentId).map((n) => [n.id, n.position]),
  );

  const workbenchBasicNodes = input.basicNodes
    .filter((b) => selectedIds.has(b.id))
    .map((b) => {
      const pos = rfTopLevelPosById.get(b.id);
      return {
        ...b,
        x: pos?.x ?? b.x,
        y: pos?.y ?? b.y,
      };
    });

  const workbenchImages = input.images
    .filter((img) => selectedIds.has(img.id))
    .map((img) => {
      const pos = rfTopLevelPosById.get(img.id);
      return {
        ...img,
        x: pos?.x ?? img.x,
        y: pos?.y ?? img.y,
      };
    });

  const workbenchCanvasForms = input.canvasForms
    .filter((f) => selectedIds.has(f.id))
    .map((f) => {
      const pos = rfTopLevelPosById.get(f.id);
      return {
        ...f,
        x: pos?.x ?? f.x,
        y: pos?.y ?? f.y,
      };
    });

  const workbenchEdges = input.edges
    .filter((e) => selectedIds.has(e.source) && selectedIds.has(e.target))
    .map((e) => ({ id: e.id, source: e.source, target: e.target }));

  return {
    workbenchBasicNodes,
    workbenchImages,
    workbenchCanvasForms,
    workbenchEdges,
  };
}

export interface InPlaceWorkflowFlowResult {
  readonly flow: CanvasWorkflowFlowInstance;
  readonly newFormCards: CanvasFormCardNode[];
  readonly updatedFormIds: ReadonlyMap<string, Partial<CanvasFormCardNode>>;
  readonly updatedBasicIds: ReadonlyMap<string, Partial<CanvasBasicNode>>;
  readonly updatedImageIds: ReadonlyMap<string, Partial<WorkbenchImage>>;
  readonly newEdges: CanvasEdge[];
}

/**
 * Upgrades selected canvas cards IN-PLACE into a live, runnable `CanvasWorkflowFlowInstance`.
 * Preserves every existing card's exact position, dimensions, and generated media while attaching
 * a left trigger input card only if the selection did not already include one.
 */
export function buildInPlaceWorkflowFlow(input: {
  detail: CanvasWorkflowDetail;
  cardIdByNodeId: Record<string, string>;
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms: readonly CanvasFormCardNode[];
  edges: readonly CanvasEdge[];
}): InPlaceWorkflowFlowResult | null {
  const stepNodes = input.detail.graph.nodes.filter((n) => !ANNOTATION_KINDS.has(n.kind));
  if (stepNodes.length === 0) return null;

  const basicById = new Map(input.basicNodes.map((b) => [b.id, b]));
  const imageById = new Map(input.images.map((i) => [i.id, i]));
  const formById = new Map(input.canvasForms.map((f) => [f.id, f]));

  const instanceId = `wf-flow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const nodeMap: Record<string, string> = {};
  const nodeKinds: Record<string, "canvasForm" | "basicCanvas" | "imageAsset"> = {};
  const stepOrder = stepNodes.map((n) => n.id);

  const memberRects: Array<{ x: number; y: number; width: number; height: number }> = [];
  const updatedFormIds = new Map<string, Partial<CanvasFormCardNode>>();
  const updatedBasicIds = new Map<string, Partial<CanvasBasicNode>>();
  const updatedImageIds = new Map<string, Partial<WorkbenchImage>>();
  const newFormCards: CanvasFormCardNode[] = [];

  for (const wfNode of stepNodes) {
    const existingCardId = input.cardIdByNodeId[wfNode.id];
    if (!existingCardId) continue;

    if (formById.has(existingCardId)) {
      const form = formById.get(existingCardId)!;
      nodeMap[wfNode.id] = existingCardId;
      nodeKinds[wfNode.id] = "canvasForm";
      memberRects.push({
        x: form.x,
        y: form.y,
        width: form.width ?? 300,
        height: form.height ?? 224,
      });
      updatedFormIds.set(existingCardId, {
        flowInstanceId: instanceId,
        workflowId: input.detail.summary.id,
        workflowNodeId: wfNode.id,
        title: nodeTitleFromGraph(wfNode),
        ...(wfNode.kind === "trigger" && strField(wfNode, "defaultPrompt").trim()
          ? { defaultText: strField(wfNode, "defaultPrompt").trim() }
          : {}),
      });
    } else if (imageById.has(existingCardId)) {
      const img = imageById.get(existingCardId)!;
      nodeMap[wfNode.id] = existingCardId;
      nodeKinds[wfNode.id] = "imageAsset";
      memberRects.push(estimateImageRect(img));
      const nextPrompt = strField(wfNode, "prompt").trim();
      if (nextPrompt && nextPrompt !== (img.prompt ?? "").trim()) {
        updatedImageIds.set(existingCardId, { prompt: nextPrompt });
      }
    } else if (basicById.has(existingCardId)) {
      const basic = basicById.get(existingCardId)!;
      nodeMap[wfNode.id] = existingCardId;
      nodeKinds[wfNode.id] = "basicCanvas";
      memberRects.push({
        x: basic.x,
        y: basic.y,
        width: basic.width ?? 340,
        height: basic.height ?? 280,
      });
      const nextPrompt = strField(wfNode, "prompt").trim();
      if (nextPrompt) {
        updatedBasicIds.set(
          existingCardId,
          basic.kind === "video" ? { videoPrompt: nextPrompt } : { textInstruction: nextPrompt },
        );
      }
    }
  }

  if (memberRects.length === 0) return null;

  let minX = Math.min(...memberRects.map((r) => r.x));
  let minY = Math.min(...memberRects.map((r) => r.y));
  let maxX = Math.max(...memberRects.map((r) => r.x + r.width));
  let maxY = Math.max(...memberRects.map((r) => r.y + r.height));

  // If the workflow has an auto-synthesized trigger node not mapped to an existing card,
  // place one compact native trigger form card neatly to the left of the existing selection.
  const triggerNode = stepNodes.find((n) => n.kind === "trigger");
  if (triggerNode && !nodeMap[triggerNode.id]) {
    const trigW = 300;
    const trigH = 224;
    const trigX = Math.round(minX - trigW - 56);
    const trigY = Math.round((minY + maxY) / 2 - trigH / 2);
    const trigCanvasId = `${instanceId}-${triggerNode.id}`;
    nodeMap[triggerNode.id] = trigCanvasId;
    nodeKinds[triggerNode.id] = "canvasForm";
    newFormCards.push({
      id: trigCanvasId,
      flowInstanceId: instanceId,
      workflowId: input.detail.summary.id,
      workflowNodeId: triggerNode.id,
      role: "trigger",
      title: nodeTitleFromGraph(triggerNode),
      x: trigX,
      y: trigY,
      width: trigW,
      height: trigH,
      textValue: "",
      defaultText: strField(triggerNode, "defaultPrompt").trim(),
      description: "",
    });
    minX = Math.min(minX, trigX);
    minY = Math.min(minY, trigY);
    maxX = Math.max(maxX, trigX + trigW);
    maxY = Math.max(maxY, trigY + trigH);
  }

  // Add only missing internal workflow edges (avoiding duplicates against existing canvas edges)
  const existingEdgeKeys = new Set(input.edges.map((e) => `${e.source}->${e.target}`));
  const newEdges: CanvasEdge[] = [];
  for (const wfEdge of input.detail.graph.edges) {
    const srcCanvas = nodeMap[wfEdge.from];
    const dstCanvas = nodeMap[wfEdge.to];
    if (!srcCanvas || !dstCanvas || srcCanvas === dstCanvas) continue;
    const key = `${srcCanvas}->${dstCanvas}`;
    if (existingEdgeKeys.has(key)) continue;
    existingEdgeKeys.add(key);
    newEdges.push({
      id: `${instanceId}-edge-${wfEdge.id}`,
      source: srcCanvas,
      ...(nodeKinds[wfEdge.from] === "canvasForm" ? { sourceHandle: "output" } : {}),
      target: dstCanvas,
      ...(nodeKinds[wfEdge.to] === "canvasForm" ? { targetHandle: "input" } : {}),
      data: {
        flowInstanceId: instanceId,
        workflowEdgeId: wfEdge.id,
        ...(wfEdge.branch ? { branch: wfEdge.branch } : {}),
      },
    });
  }

  const flow: CanvasWorkflowFlowInstance = {
    id: instanceId,
    workflowId: input.detail.summary.id,
    title: input.detail.summary.title,
    syncedRevision: input.detail.revision,
    nodeMap,
    stepOrder,
    nodeKinds,
    x: Math.round(minX - FRAME_PAD_X),
    y: Math.round(minY - FRAME_PAD_TOP),
    width: Math.max(380, Math.round(maxX - minX + FRAME_PAD_X * 2)),
    height: Math.max(280, Math.round(maxY - minY + FRAME_PAD_TOP + FRAME_PAD_BOTTOM)),
  };

  const mergedBasics = input.basicNodes.map((b) => {
    const p = updatedBasicIds.get(b.id);
    return p ? { ...b, ...p } : b;
  });
  const mergedImages = input.images.map((img) => {
    const p = updatedImageIds.get(img.id);
    return p ? { ...img, ...p } : img;
  });
  const mergedForms = [
    ...input.canvasForms.map((f) => {
      const p = updatedFormIds.get(f.id);
      return p ? { ...f, ...p } : f;
    }),
    ...newFormCards,
  ];
  flow.syncedFingerprint = computeCanvasFlowLocalFingerprint({
    nodeMap,
    nodeKinds,
    basicNodes: mergedBasics,
    images: mergedImages,
    canvasForms: mergedForms,
  });

  return {
    flow,
    newFormCards,
    updatedFormIds,
    updatedBasicIds,
    updatedImageIds,
    newEdges,
  };
}

/**
 * Deterministic canonical fingerprint of mapped canvas cards' editable workflow definition fields.
 * Immune to upstream template updates and ignores transient run outputs / one-off trigger textValue.
 */
export function computeCanvasFlowLocalFingerprint(input: {
  nodeMap: Record<string, string>;
  nodeKinds: Record<string, "canvasForm" | "basicCanvas" | "imageAsset">;
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms: readonly CanvasFormCardNode[];
}): string {
  const basicById = new Map(input.basicNodes.map((b) => [b.id, b]));
  const imageById = new Map(input.images.map((i) => [i.id, i]));
  const formById = new Map(input.canvasForms.map((f) => [f.id, f]));

  const parts: string[] = [];
  for (const wfNodeId of Object.keys(input.nodeMap).sort()) {
    const canvasId = input.nodeMap[wfNodeId]!;
    const kind = input.nodeKinds[wfNodeId];
    if (kind === "imageAsset") {
      const img = imageById.get(canvasId);
      if (!img) continue;
      parts.push(
        `I:${wfNodeId}:${(img.name || "").trim()}|${(img.prompt ?? "").trim()}|${img.ratio ?? ""}|${(img.model ?? "").trim()}`,
      );
    } else if (kind === "basicCanvas") {
      const basic = basicById.get(canvasId);
      if (!basic) continue;
      const inst =
        basic.kind === "video"
          ? (basic.videoPrompt ?? "").trim()
          : (basic.textInstruction ?? "").trim();
      parts.push(
        `B:${wfNodeId}:${(basic.title || "").trim()}|${inst}|${basic.kind === "video" ? (basic.videoAspect ?? "") : ""}`,
      );
    } else if (kind === "canvasForm") {
      const form = formById.get(canvasId);
      if (!form) continue;
      const assetVal =
        form.role === "asset" ? (form.textValue || form.defaultText || "").trim() : "";
      parts.push(`F:${wfNodeId}:${(form.title || "").trim()}|${assetVal}`);
    }
  }
  return parts.join("\n");
}

/**
 * Returns true if any mapped canvas card inside the workflow group has local definition edits
 * relative to the flow's last-synced canvas state (`syncedFingerprint`).
 * Strictly immune to upstream template changes so upstream edits never falsely trigger conflicts.
 */
export function computeCanvasFlowLocalDirty(input: {
  flow: CanvasWorkflowFlowInstance;
  detail: CanvasWorkflowDetail | null;
  hasUpstreamUpdate?: boolean;
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms: readonly CanvasFormCardNode[];
}): boolean {
  if (input.flow.syncedFingerprint !== undefined) {
    const current = computeCanvasFlowLocalFingerprint({
      nodeMap: input.flow.nodeMap,
      nodeKinds: input.flow.nodeKinds,
      basicNodes: input.basicNodes,
      images: input.images,
      canvasForms: input.canvasForms,
    });
    return current !== input.flow.syncedFingerprint;
  }

  // Fallback for legacy persisted flows created before `syncedFingerprint` existed:
  // never flag local dirty while an upstream update is pending (otherwise every upstream edit looks like a conflict).
  if (!input.detail || input.hasUpstreamUpdate) return false;
  const wfNodeById = new Map(input.detail.graph.nodes.map((n) => [n.id, n]));
  const basicById = new Map(input.basicNodes.map((b) => [b.id, b]));
  const imageById = new Map(input.images.map((i) => [i.id, i]));
  const formById = new Map(input.canvasForms.map((f) => [f.id, f]));

  for (const [wfNodeId, canvasId] of Object.entries(input.flow.nodeMap)) {
    const wfNode = wfNodeById.get(wfNodeId);
    if (!wfNode) continue;
    const expectedTitle = nodeTitleFromGraph(wfNode);
    const kind = input.flow.nodeKinds[wfNodeId];

    if (kind === "imageAsset") {
      const img = imageById.get(canvasId);
      if (!img) continue;
      if ((img.name || "").trim() !== expectedTitle) return true;
      const expectedPrompt = strField(wfNode, "prompt").trim();
      if ((img.prompt ?? "").trim() !== expectedPrompt) return true;
      const expectedAspect = strField(wfNode, "aspect").trim();
      if (expectedAspect && img.ratio && img.ratio !== expectedAspect) return true;
      const expectedModel = strField(wfNode, "model").trim();
      if (expectedModel && (img.model ?? "").trim() !== expectedModel) return true;
    } else if (kind === "basicCanvas") {
      const basic = basicById.get(canvasId);
      if (!basic) continue;
      if ((basic.title || "").trim() !== expectedTitle) return true;
      const expectedPrompt = strField(wfNode, "prompt").trim();
      if (basic.kind === "video") {
        if (basic.videoPrompt !== undefined && basic.videoPrompt.trim() !== expectedPrompt) {
          return true;
        }
      } else if (
        basic.textInstruction !== undefined &&
        basic.textInstruction.trim() !== expectedPrompt &&
        expectedPrompt.length > 0
      ) {
        return true;
      }
    } else if (kind === "canvasForm") {
      const form = formById.get(canvasId);
      if (!form) continue;
      if ((form.title || "").trim() !== expectedTitle) return true;
      if (form.role === "asset") {
        const expectedText = strField(wfNode, "text").trim();
        const currentText = (form.textValue || form.defaultText || "").trim();
        if (currentText && currentText !== expectedText) return true;
      }
    }
  }

  return false;
}

export interface PullWorkflowUpdatesResult {
  readonly flow: CanvasWorkflowFlowInstance;
  readonly updatedForms: ReadonlyMap<string, Partial<CanvasFormCardNode>>;
  readonly updatedBasics: ReadonlyMap<string, Partial<CanvasBasicNode>>;
  readonly updatedImages: ReadonlyMap<string, Partial<WorkbenchImage>>;
  readonly addedFormCards: CanvasFormCardNode[];
  readonly addedBasicNodes: CanvasBasicNode[];
  readonly addedImages: WorkbenchImage[];
  readonly addedEdges: CanvasEdge[];
}

/**
 * Pulls upstream template updates into a canvas workflow group IN-PLACE:
 * - Updates titles, prompts, instructions, and form definitions on existing mapped cards
 *   while strictly preserving card coordinates, dimensions, and already-generated outputs/images.
 * - Materializes newly added steps neatly on the right edge of the group.
 * - Detaches removed steps cleanly without deleting user artwork.
 */
export function pullWorkflowUpdatesIntoCanvas(input: {
  flow: CanvasWorkflowFlowInstance;
  detail: CanvasWorkflowDetail;
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms: readonly CanvasFormCardNode[];
  edges: readonly CanvasEdge[];
}): PullWorkflowUpdatesResult {
  const isZh = getCanvasActiveLocale() === "zh-CN";
  const stepNodes = input.detail.graph.nodes.filter((n) => !ANNOTATION_KINDS.has(n.kind));
  const basicById = new Map(input.basicNodes.map((b) => [b.id, b]));
  const imageById = new Map(input.images.map((i) => [i.id, i]));
  const formById = new Map(input.canvasForms.map((f) => [f.id, f]));

  const nextNodeMap: Record<string, string> = {};
  const nextNodeKinds: Record<string, "canvasForm" | "basicCanvas" | "imageAsset"> = {};
  const stepOrder = stepNodes.map((n) => n.id);

  const updatedForms = new Map<string, Partial<CanvasFormCardNode>>();
  const updatedBasics = new Map<string, Partial<CanvasBasicNode>>();
  const updatedImages = new Map<string, Partial<WorkbenchImage>>();
  const addedFormCards: CanvasFormCardNode[] = [];
  const addedBasicNodes: CanvasBasicNode[] = [];
  const addedImages: WorkbenchImage[] = [];

  let cursorX = input.flow.x + input.flow.width - FRAME_PAD_X + 48;
  const baseY = input.flow.y + FRAME_PAD_TOP + 24;
  let addedOffset = 0;

  for (const wfNode of stepNodes) {
    const existingCanvasId = input.flow.nodeMap[wfNode.id];
    const title = nodeTitleFromGraph(wfNode);

    if (
      existingCanvasId &&
      (formById.has(existingCanvasId) ||
        imageById.has(existingCanvasId) ||
        basicById.has(existingCanvasId))
    ) {
      nextNodeMap[wfNode.id] = existingCanvasId;
      const existingKind = formById.has(existingCanvasId)
        ? "canvasForm"
        : imageById.has(existingCanvasId)
          ? "imageAsset"
          : "basicCanvas";
      nextNodeKinds[wfNode.id] = existingKind;

      if (existingKind === "canvasForm") {
        const patch: Partial<CanvasFormCardNode> = { title };
        if (wfNode.kind === "trigger") {
          patch.defaultText = strField(wfNode, "defaultPrompt").trim();
        } else if (wfNode.kind === "asset" || wfNode.kind === "prompt") {
          patch.defaultText = strField(wfNode, "text").trim();
          patch.textValue = "";
        } else if (wfNode.kind === "approval") {
          patch.description =
            strField(wfNode, "selectTitle").trim() || strField(wfNode, "question").trim();
          patch.questionsJson = strField(wfNode, "questionsJson") || undefined;
        } else if (wfNode.kind === "condition") {
          patch.description = strField(wfNode, "rule").trim();
        }
        updatedForms.set(existingCanvasId, patch);
      } else if (existingKind === "imageAsset") {
        const aspect = strField(wfNode, "aspect").trim();
        const validRatio = ["1:1", "3:4", "4:3", "9:16", "16:9"].includes(aspect)
          ? (aspect as WorkbenchImage["ratio"])
          : undefined;
        updatedImages.set(existingCanvasId, {
          name: title,
          prompt: strField(wfNode, "prompt").trim(),
          ...(validRatio ? { ratio: validRatio } : {}),
          ...(strField(wfNode, "model").trim() ? { model: strField(wfNode, "model").trim() } : {}),
        });
      } else {
        const basic = basicById.get(existingCanvasId)!;
        const prompt = strField(wfNode, "prompt").trim();
        updatedBasics.set(existingCanvasId, {
          title,
          ...(basic.kind === "video" ? { videoPrompt: prompt } : { textInstruction: prompt }),
        });
      }
      continue;
    }

    // Materialize newly added workflow step cleanly on the right side of the frame,
    // ensuring unique IDs even if an earlier detached card still exists with `${flow.id}-${wfNode.id}`.
    const baseCandidateId = `${input.flow.id}-${wfNode.id}`;
    const idExists =
      formById.has(baseCandidateId) ||
      imageById.has(baseCandidateId) ||
      basicById.has(baseCandidateId);
    const newCanvasId = idExists
      ? `${baseCandidateId}-${Date.now().toString(36)}-${addedOffset}`
      : baseCandidateId;
    const cardX = Math.round(cursorX);
    const cardY = Math.round(baseY + addedOffset * 40);
    addedOffset += 1;
    cursorX += 356;
    nextNodeMap[wfNode.id] = newCanvasId;

    if (FORM_ROLES.has(wfNode.kind)) {
      nextNodeKinds[wfNode.id] = "canvasForm";
      addedFormCards.push({
        id: newCanvasId,
        flowInstanceId: input.flow.id,
        workflowId: input.detail.summary.id,
        workflowNodeId: wfNode.id,
        role: formRoleForKind(wfNode.kind),
        title,
        x: cardX,
        y: cardY,
        width: 300,
        height: 224,
        textValue: "",
        defaultText:
          wfNode.kind === "trigger"
            ? strField(wfNode, "defaultPrompt").trim()
            : strField(wfNode, "text").trim(),
        description:
          wfNode.kind === "approval"
            ? strField(wfNode, "question").trim()
            : wfNode.kind === "condition"
              ? strField(wfNode, "rule").trim()
              : "",
        questionsJson: wfNode.kind === "approval" ? strField(wfNode, "questionsJson") : undefined,
      });
    } else if (
      wfNode.kind === "image" &&
      (strField(wfNode, "artifactKind") || strField(wfNode, "media") || "image") === "image"
    ) {
      nextNodeKinds[wfNode.id] = "imageAsset";
      const aspect = strField(wfNode, "aspect").trim();
      const ratio = ["1:1", "3:4", "4:3", "9:16", "16:9"].includes(aspect)
        ? (aspect as WorkbenchImage["ratio"])
        : "1:1";
      addedImages.push({
        id: newCanvasId,
        name: title,
        x: cardX,
        y: cardY,
        status: "ready",
        ratio,
        prompt: strField(wfNode, "prompt").trim(),
        model: strField(wfNode, "model").trim() || undefined,
        workflowPending: true,
      });
    } else {
      nextNodeKinds[wfNode.id] = "basicCanvas";
      const prompt = strField(wfNode, "prompt").trim();
      addedBasicNodes.push({
        id: newCanvasId,
        kind: "text",
        title,
        text: prompt
          ? `${isZh ? "【新增工作流步骤】" : "[Added Workflow Step]"}\n${prompt}`
          : isZh
            ? "【新增工作流步骤】"
            : "[Added Workflow Step]",
        textInstruction: prompt,
        x: cardX,
        y: cardY,
        width: 320,
        height: 260,
      });
    }
  }

  // Detach forms that were removed from upstream workflow without deleting them
  const nextMappedCanvasIds = new Set(Object.values(nextNodeMap));
  for (const prevCanvasId of Object.values(input.flow.nodeMap)) {
    if (!nextMappedCanvasIds.has(prevCanvasId) && formById.has(prevCanvasId)) {
      updatedForms.set(prevCanvasId, { flowInstanceId: undefined });
    }
  }

  // Reconcile internal edges for any newly added steps
  const existingEdgeKeys = new Set(input.edges.map((e) => `${e.source}->${e.target}`));
  const addedEdges: CanvasEdge[] = [];
  for (const wfEdge of input.detail.graph.edges) {
    const srcCanvas = nextNodeMap[wfEdge.from];
    const dstCanvas = nextNodeMap[wfEdge.to];
    if (!srcCanvas || !dstCanvas || srcCanvas === dstCanvas) continue;
    const key = `${srcCanvas}->${dstCanvas}`;
    if (existingEdgeKeys.has(key)) continue;
    existingEdgeKeys.add(key);
    addedEdges.push({
      id: `${input.flow.id}-edge-${wfEdge.id}`,
      source: srcCanvas,
      ...(nextNodeKinds[wfEdge.from] === "canvasForm" ? { sourceHandle: "output" } : {}),
      target: dstCanvas,
      ...(nextNodeKinds[wfEdge.to] === "canvasForm" ? { targetHandle: "input" } : {}),
      data: {
        flowInstanceId: input.flow.id,
        workflowEdgeId: wfEdge.id,
        ...(wfEdge.branch ? { branch: wfEdge.branch } : {}),
      },
    });
  }

  const expandedWidth =
    addedOffset > 0
      ? Math.max(input.flow.width, Math.round(cursorX - input.flow.x + FRAME_PAD_X))
      : input.flow.width;

  const mergedBasics = [
    ...input.basicNodes.map((b) => {
      const p = updatedBasics.get(b.id);
      return p ? { ...b, ...p } : b;
    }),
    ...addedBasicNodes,
  ];
  const mergedImages = [
    ...input.images.map((img) => {
      const p = updatedImages.get(img.id);
      return p ? { ...img, ...p } : img;
    }),
    ...addedImages,
  ];
  const mergedForms = [
    ...input.canvasForms.map((f) => {
      const p = updatedForms.get(f.id);
      return p ? { ...f, ...p } : f;
    }),
    ...addedFormCards,
  ];
  const syncedFingerprint = computeCanvasFlowLocalFingerprint({
    nodeMap: nextNodeMap,
    nodeKinds: nextNodeKinds,
    basicNodes: mergedBasics,
    images: mergedImages,
    canvasForms: mergedForms,
  });

  return {
    flow: {
      ...input.flow,
      title: input.detail.summary.title,
      syncedRevision: input.detail.revision,
      syncedFingerprint,
      nodeMap: nextNodeMap,
      stepOrder,
      nodeKinds: nextNodeKinds,
      width: expandedWidth,
    },
    updatedForms,
    updatedBasics,
    updatedImages,
    addedFormCards,
    addedBasicNodes,
    addedImages,
    addedEdges,
  };
}

/**
 * Extracts an updated `CanvasWorkflowGraph` from the current canvas group's cards & internal edges
 * to push back to the authoritative workflow template, preserving untouched backend `rawConfigJson`.
 */
export function extractCanvasFlowPushGraph(input: {
  flow: CanvasWorkflowFlowInstance;
  detail: CanvasWorkflowDetail;
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms: readonly CanvasFormCardNode[];
  edges: readonly CanvasEdge[];
}): CanvasWorkflowGraph {
  const basicById = new Map(input.basicNodes.map((b) => [b.id, b]));
  const imageById = new Map(input.images.map((i) => [i.id, i]));
  const formById = new Map(input.canvasForms.map((f) => [f.id, f]));

  const canvasToWfId = new Map<string, string>();
  for (const [wfId, canvasId] of Object.entries(input.flow.nodeMap)) {
    canvasToWfId.set(canvasId, wfId);
  }

  const nextNodes: CanvasWorkflowGraphNode[] = input.detail.graph.nodes.map((wfNode) => {
    const canvasId = input.flow.nodeMap[wfNode.id];
    if (!canvasId) return wfNode;
    const kind = input.flow.nodeKinds[wfNode.id];
    const nextFields: Record<string, CanvasWorkflowFieldValue> = { ...wfNode.fields };
    const configPatch: Record<string, unknown> = {};

    if (kind === "imageAsset") {
      const img = imageById.get(canvasId);
      if (img) {
        const title = (img.name || "").trim();
        if (title) {
          nextFields.artifactTitle = title;
          configPatch.title = title;
        }
        if (img.prompt !== undefined) {
          nextFields.prompt = img.prompt.trim();
          configPatch.prompt = img.prompt.trim();
        }
        if (img.ratio) {
          nextFields.aspect = img.ratio;
          configPatch.aspect = img.ratio;
        }
        if (img.model) {
          nextFields.model = img.model;
          configPatch.model = img.model;
        }
      }
    } else if (kind === "basicCanvas") {
      const basic = basicById.get(canvasId);
      if (basic) {
        const title = (basic.title || "").trim();
        if (title) {
          if (wfNode.kind === "image") nextFields.artifactTitle = title;
          else nextFields.label = title;
          configPatch.title = title;
        }
        const prompt =
          basic.kind === "video" ? basic.videoPrompt?.trim() : basic.textInstruction?.trim();
        if (prompt) {
          nextFields.prompt = prompt;
          configPatch.prompt = prompt;
          if (wfNode.kind === "image") configPatch.requirements = prompt;
        }
        if (basic.kind === "video" && basic.videoAspect) {
          nextFields.aspect = basic.videoAspect;
          configPatch.aspect = basic.videoAspect;
        }
      }
    } else if (kind === "canvasForm") {
      const form = formById.get(canvasId);
      if (form) {
        const title = (form.title || "").trim();
        if (title) nextFields.label = title;
        if (form.role === "asset") {
          const text = (form.textValue || form.defaultText || "").trim();
          if (text) {
            nextFields.text = text;
            configPatch.text = text;
          }
        }
      }
    }

    if (Object.keys(configPatch).length > 0) {
      const patchedJson = patchRawConfigJson(wfNode.fields.rawConfigJson, configPatch);
      if (patchedJson) nextFields.rawConfigJson = patchedJson;
    }

    return { ...wfNode, fields: nextFields };
  });

  // Preserve all existing template edges and merge any newly drawn internal canvas edges
  const nextEdges: CanvasWorkflowGraphEdge[] = [...input.detail.graph.edges];
  const existingEdgeKeys = new Set(nextEdges.map((e) => `${e.from}->${e.to}`));
  for (const cEdge of input.edges) {
    const srcWf = canvasToWfId.get(cEdge.source);
    const dstWf = canvasToWfId.get(cEdge.target);
    if (!srcWf || !dstWf || srcWf === dstWf) continue;
    const key = `${srcWf}->${dstWf}`;
    if (existingEdgeKeys.has(key)) continue;
    existingEdgeKeys.add(key);
    nextEdges.push({
      id: `e-${srcWf}-${dstWf}`,
      from: srcWf,
      to: dstWf,
      type: "text",
    });
  }

  return {
    nodes: nextNodes,
    edges: nextEdges,
    strokes: input.detail.graph.strokes,
  };
}

const IN_FLIGHT_CHAT_RUN_WINDOW_MS = 10 * 60 * 1000;
const MOUNT_CLOCK_SKEW_MS = 2_000;

/**
 * Selects newly initiated or currently in-flight chat-triggered workflow runs that the live
 * canvas should auto-attach to (either by binding an existing flow frame or materializing one).
 * Never re-attaches historical finished runs from before mount or runs already claimed/dismissed.
 */
export function selectActiveChatRunsToAttach(input: {
  runs: readonly CanvasWorkflowActiveChatRun[];
  flows: readonly CanvasWorkflowFlowInstance[];
  claimedRunIds: ReadonlySet<string>;
  mountedAtMs: number;
  nowMs?: number;
}): CanvasWorkflowActiveChatRun[] {
  const nowMs = input.nowMs ?? Date.now();
  const alreadyBoundRunIds = new Set<string>();
  for (const flow of input.flows) {
    if (flow.lastRunId) alreadyBoundRunIds.add(flow.lastRunId);
  }

  const picked: CanvasWorkflowActiveChatRun[] = [];
  const pickedWorkflowIds = new Set<string>();
  for (const run of input.runs) {
    if (!run.runId || !run.workflowId) continue;
    if (input.claimedRunIds.has(run.runId) || alreadyBoundRunIds.has(run.runId)) continue;
    if (pickedWorkflowIds.has(run.workflowId)) continue;

    const isInFlight =
      run.status === "running" || run.status === "approval" || run.status === "stopping";
    const startedAfterMount = run.startedAtMs >= input.mountedAtMs - MOUNT_CLOCK_SKEW_MS;
    const isFreshInFlight = isInFlight && nowMs - run.startedAtMs <= IN_FLIGHT_CHAT_RUN_WINDOW_MS;

    if (!startedAfterMount && !isFreshInFlight) continue;
    pickedWorkflowIds.add(run.workflowId);
    picked.push(run);
  }
  return picked;
}
