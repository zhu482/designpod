import type {
  NormalizedCanvasCardInput,
  NormalizedCanvasEdgeInput,
} from "@designpod/canvas-contracts/workflow-canvas-convert";
import { convertNormalizedCanvasCardsToWorkflowGraph } from "@designpod/canvas-contracts/workflow-canvas-convert";
import type { LoomWorkflowNode } from "@designpod/canvas-contracts/workflow-graph";
import type { Node } from "@xyflow/react";
import { getCanvasActiveLocale } from "../platform/canvas-locale";
import type {
  CanvasWorkflowFieldValue,
  CanvasWorkflowGraph,
  CanvasWorkflowGraphEdge,
  CanvasWorkflowGraphNode,
} from "../platform/workflow-bridge";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import type { CanvasFormCardNode } from "./CanvasFormCard";
import type { WorkbenchImage } from "./ImageAssetNode";
import type { CanvasEdge } from "./model/canvas-domain";

export type CanvasToWorkflowInput = {
  selectedNodes: readonly Node[];
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms?: readonly CanvasFormCardNode[];
  edges: readonly CanvasEdge[];
  defaultTitle?: string;
};

export type CanvasToWorkflowResult = {
  title: string;
  graph: CanvasWorkflowGraph;
  mappedCount: number;
};

function loomNodeToCanvasWorkflowNode(node: LoomWorkflowNode): CanvasWorkflowGraphNode {
  const cfg = node.config ?? {};
  const at = { x: node.position.x, y: node.position.y };
  const fields: Record<string, CanvasWorkflowFieldValue> = {};
  if (Object.keys(cfg).length > 0) {
    try {
      fields.rawConfigJson = JSON.stringify(cfg);
    } catch {
      // Ignore unserializable config
    }
  }

  if (node.kind === "trigger") {
    fields.label = node.title;
    fields.trigger = typeof cfg.triggerType === "string" ? cfg.triggerType : "manual";
    fields.defaultPrompt = typeof cfg.defaultInput === "string" ? cfg.defaultInput : "";
    return { id: node.id, kind: "trigger", at, fields };
  }
  if (node.kind === "asset") {
    fields.label = node.title;
    fields.text = typeof cfg.text === "string" ? cfg.text : "";
    return { id: node.id, kind: "asset", at, fields };
  }
  if (node.kind === "approval") {
    const confirmType = typeof cfg.confirmType === "string" ? cfg.confirmType : "";
    fields.label = node.title;
    fields.confirmMode = confirmType === "pick" || confirmType === "approve" ? "select" : "form";
    fields.formMode = cfg.mode === "custom" ? "manual" : "auto";
    fields.selectMode = confirmType === "approve" ? "none" : "single";
    fields.question = typeof cfg.questionPrompt === "string" ? cfg.questionPrompt : "";
    fields.allowRegenerate = cfg.allowRegenerate === false ? "no" : "yes";
    fields.feedbackRequired = cfg.feedbackRequired === true ? "yes" : "no";
    if (Array.isArray(cfg.questions) && cfg.questions.length > 0) {
      try {
        fields.questionsJson = JSON.stringify(cfg.questions);
      } catch {
        // Ignore unserializable questions
      }
    }
    return { id: node.id, kind: "approval", at, fields };
  }
  if (node.kind === "condition") {
    fields.label = node.title;
    fields.rule = typeof cfg.rule === "string" ? cfg.rule : "";
    return { id: node.id, kind: "condition", at, fields };
  }
  if (node.kind === "notify") {
    fields.title = node.title;
    fields.target = typeof cfg.target === "string" ? cfg.target : "notify";
    return { id: node.id, kind: "output", at, fields };
  }
  if (node.kind === "artifact" || node.kind === "media") {
    const rawKind = typeof cfg.kind === "string" ? cfg.kind : "document";
    const artifactKind =
      rawKind === "slides" ? "presentation" : rawKind === "document" ? "doc" : rawKind;
    fields.artifactKind = artifactKind;
    fields.media = artifactKind === "video" ? "video" : "image";
    fields.artifactTitle =
      typeof cfg.title === "string" && cfg.title.trim() ? cfg.title : node.title;
    fields.prompt = typeof cfg.prompt === "string" ? cfg.prompt : "";
    if (typeof cfg.aspect === "string" && cfg.aspect) fields.aspect = cfg.aspect;
    if (typeof cfg.model === "string" && cfg.model) fields.model = cfg.model;
    if (typeof cfg.length === "number") fields.duration = cfg.length;
    if (typeof cfg.resolution === "string" && cfg.resolution) fields.resolution = cfg.resolution;
    fields.autoToCanvas = cfg.deliverToCanvas !== false;
    return { id: node.id, kind: "image", at, fields };
  }
  fields.label = node.title;
  fields.prompt = typeof cfg.prompt === "string" ? cfg.prompt : "";
  return { id: node.id, kind: node.kind, at, fields };
}

/**
 * Converts a user-selected subgraph of native Design Canvas cards into an editable
 * Workflow graph via the single shared converter in `@designpod/canvas-contracts/workflow-canvas-convert`.
 */
export function buildWorkflowGraphFromCanvasSelection(
  input: CanvasToWorkflowInput,
): CanvasToWorkflowResult | null {
  const basicById = new Map(input.basicNodes.map((item) => [item.id, item]));
  const imageById = new Map(input.images.map((item) => [item.id, item]));
  const formById = new Map((input.canvasForms ?? []).map((item) => [item.id, item]));
  const locale = getCanvasActiveLocale();
  const isZh = locale === "zh-CN";

  const cards: NormalizedCanvasCardInput[] = [];
  for (const rfNode of input.selectedNodes) {
    if (rfNode.type === "imageAsset") {
      const image = imageById.get(rfNode.id);
      cards.push({
        id: rfNode.id,
        bucket: "image",
        rawKind: "image",
        title: (image?.name || (isZh ? "参考图片" : "Reference image")).trim(),
        prompt: (image?.prompt || "").trim(),
        content: "",
        filePath: image?.path || "",
        aspect: image?.ratio || "1:1",
        model: image?.model || "",
        x: rfNode.position.x,
        y: rfNode.position.y,
        data: {},
      });
    } else if (rfNode.type === "promptCard") {
      const rawData = rfNode.data as { card?: { text?: string } } | undefined;
      const text = (rawData?.card?.text || "").trim();
      cards.push({
        id: rfNode.id,
        bucket: "prompt",
        rawKind: "promptcard",
        title: text ? text.slice(0, 16) : isZh ? "提示词素材" : "Prompt asset",
        prompt: "",
        content: text,
        filePath: "",
        aspect: "1:1",
        model: "",
        x: rfNode.position.x,
        y: rfNode.position.y,
        data: {},
      });
    } else if (rfNode.type === "canvasForm") {
      const form = formById.get(rfNode.id);
      if (!form) continue;
      cards.push({
        id: rfNode.id,
        bucket: "form",
        rawKind: "canvasform",
        title: (form.title || (isZh ? "表单节点" : "Form step")).trim(),
        prompt: "",
        content: (form.textValue || form.defaultText || "").trim(),
        filePath: "",
        aspect: "1:1",
        model: "",
        x: rfNode.position.x,
        y: rfNode.position.y,
        data: {
          role: form.role,
          description: form.description,
          confirmMode: form.confirmMode,
          formMode: form.formMode,
          selectMode: form.selectMode,
          questionsJson: form.questionsJson,
          allowRegenerate: form.allowRegenerate,
          feedbackRequired: form.feedbackRequired,
          outputTarget: form.outputTarget,
        },
      });
    } else if (rfNode.type === "workbenchCard") {
      const rawData = rfNode.data as { instance?: { title?: string; prompt?: string } } | undefined;
      cards.push({
        id: rfNode.id,
        bucket: "instance",
        rawKind: "workbenchcard",
        title: (rawData?.instance?.title || (isZh ? "生图任务" : "Image task")).trim(),
        prompt: (rawData?.instance?.prompt || "").trim(),
        content: "",
        filePath: "",
        aspect: "1:1",
        model: "",
        x: rfNode.position.x,
        y: rfNode.position.y,
        data: {},
      });
    } else if (rfNode.type === "basicCanvas") {
      const basic = basicById.get(rfNode.id);
      if (!basic) continue;
      cards.push({
        id: rfNode.id,
        bucket: "basic",
        rawKind: basic.kind,
        title: (basic.title || (isZh ? "画布卡片" : "Canvas card")).trim(),
        prompt: (basic.videoPrompt || basic.textInstruction || "").trim(),
        content: (basic.text || "").trim(),
        filePath: basic.projectFilePath || "",
        aspect: basic.videoAspect || "1:1",
        model: "",
        duration: basic.videoLength,
        resolution: basic.videoResolution,
        x: rfNode.position.x,
        y: rfNode.position.y,
        data: { artifactFormat: basic.artifactFormat },
      });
    }
  }

  const edges: NormalizedCanvasEdgeInput[] = input.edges.map((e) => ({
    source: e.source,
    target: e.target,
  }));

  const converted = convertNormalizedCanvasCardsToWorkflowGraph(cards, edges, {
    defaultTitle: input.defaultTitle,
    locale,
  });
  if (!converted) return null;

  const kindById = new Map(converted.nodes.map((n) => [n.id, n.kind]));
  const graphNodes: CanvasWorkflowGraphNode[] = converted.nodes.map(loomNodeToCanvasWorkflowNode);
  const graphEdges: CanvasWorkflowGraphEdge[] = converted.edges.map((e) => {
    const srcKind = kindById.get(e.source);
    const dstKind = kindById.get(e.target);
    const isMediaEdge =
      (srcKind === "artifact" || srcKind === "media") &&
      (dstKind === "artifact" || dstKind === "media");
    return {
      id: e.id,
      from: e.source,
      to: e.target,
      type: isMediaEdge ? "image" : "text",
      ...(e.branch ? { branch: e.branch } : {}),
    };
  });

  return {
    title: converted.title,
    graph: { nodes: graphNodes, edges: graphEdges, strokes: [] },
    mappedCount: converted.mappedCount,
  };
}
