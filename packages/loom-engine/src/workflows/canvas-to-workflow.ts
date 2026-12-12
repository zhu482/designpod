import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import type { LoomWorkflowEdge, LoomWorkflowNode } from "@designpod/canvas-contracts/workflow-graph";

export interface ConvertCanvasToWorkflowOptions {
  readonly nodeIds?: readonly string[] | undefined;
  readonly defaultTitle?: string | undefined;
}

export interface ConvertCanvasToWorkflowResult {
  readonly title: string;
  readonly nodes: LoomWorkflowNode[];
  readonly edges: LoomWorkflowEdge[];
  readonly mappedCount: number;
}

const SUPPORTED_ASPECTS = new Set(["1:1", "4:3", "16:9", "9:16", "4:5", "5:4", "3:4"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeAspect(raw: string): string {
  if (SUPPORTED_ASPECTS.has(raw)) return raw;
  return "1:1";
}

interface RawCanvasCard {
  readonly id: string;
  readonly bucket: "image" | "basic" | "instance" | "legacy";
  readonly rawKind: string;
  readonly title: string;
  readonly prompt: string;
  readonly content: string;
  readonly filePath: string;
  readonly aspect: string;
  readonly model: string;
  readonly x: number;
  readonly y: number;
  readonly data: Record<string, unknown>;
}

function extractRawCards(canvasState: LoomCanvasRecord): RawCanvasCard[] {
  const out: RawCanvasCard[] = [];
  const seen = new Set<string>();

  const pushCard = (raw: unknown, bucket: RawCanvasCard["bucket"]) => {
    if (!isRecord(raw)) return;
    const id = asNonEmptyString(raw.id);
    if (!id || seen.has(id)) return;
    const data = isRecord(raw.data) ? raw.data : raw;
    const rawKind = (
      asNonEmptyString(raw.kind) ||
      asNonEmptyString(data.kind) ||
      asNonEmptyString(raw.artifactFormat) ||
      asNonEmptyString(data.artifactFormat) ||
      asNonEmptyString(raw.type) ||
      (bucket === "image" ? "image" : "note")
    ).toLowerCase();

    if (
      rawKind === "group" ||
      rawKind === "flowframe" ||
      rawKind === "flow-frame" ||
      rawKind === "organizationgroup"
    ) {
      return;
    }
    seen.add(id);

    const pos = isRecord(raw.position) ? raw.position : null;
    const x =
      typeof raw.x === "number"
        ? raw.x
        : pos && typeof pos.x === "number"
          ? pos.x
          : out.length * 420;
    const y =
      typeof raw.y === "number"
        ? raw.y
        : pos && typeof pos.y === "number"
          ? pos.y
          : 180;

    const title =
      asNonEmptyString(raw.title) ||
      asNonEmptyString(raw.name) ||
      asNonEmptyString(data.title) ||
      asNonEmptyString(data.name) ||
      asNonEmptyString(data.label) ||
      id;

    const prompt =
      asNonEmptyString(raw.prompt) ||
      asNonEmptyString(data.prompt) ||
      "";

    const content =
      asNonEmptyString(raw.text) ||
      asNonEmptyString(raw.content) ||
      asNonEmptyString(data.text) ||
      asNonEmptyString(data.content) ||
      "";

    const filePath =
      asNonEmptyString(raw.projectFilePath) ||
      asNonEmptyString(raw.filePath) ||
      asNonEmptyString(raw.path) ||
      asNonEmptyString(data.projectFilePath) ||
      asNonEmptyString(data.filePath) ||
      asNonEmptyString(data.path) ||
      "";

    const aspect =
      asNonEmptyString(raw.ratio) ||
      asNonEmptyString(raw.aspectRatio) ||
      asNonEmptyString(raw.videoAspect) ||
      asNonEmptyString(data.ratio) ||
      "1:1";

    const model = asNonEmptyString(raw.model) || asNonEmptyString(data.model) || "";

    out.push({
      id,
      bucket,
      rawKind,
      title,
      prompt,
      content,
      filePath,
      aspect,
      model,
      x,
      y,
      data,
    });
  };

  if (Array.isArray(canvasState.workbenchBasicNodes)) {
    for (const item of canvasState.workbenchBasicNodes) pushCard(item, "basic");
  }
  if (Array.isArray(canvasState.workbenchImages)) {
    for (const item of canvasState.workbenchImages) pushCard(item, "image");
  }
  if (Array.isArray(canvasState.workbenchInstances)) {
    for (const item of canvasState.workbenchInstances) pushCard(item, "instance");
  }
  if (Array.isArray(canvasState.nodes)) {
    for (const item of canvasState.nodes) pushCard(item, "legacy");
  }

  return out;
}

/**
 * Converts a persisted Loom canvas project state (cards + edges) into an executable
 * workflow graph (`trigger` + mapped asset/artifact/form nodes + preserved DAG edges).
 */
export function convertCanvasStateToWorkflowGraph(
  canvasState: LoomCanvasRecord,
  options: ConvertCanvasToWorkflowOptions = {},
): ConvertCanvasToWorkflowResult | null {
  const allCards = extractRawCards(canvasState);
  const requestedIds =
    options.nodeIds && options.nodeIds.length > 0
      ? new Set(options.nodeIds.map((id) => id.trim()).filter(Boolean))
      : null;

  const eligible = (requestedIds ? allCards.filter((card) => requestedIds.has(card.id)) : allCards)
    .slice()
    .sort((a, b) => (Math.abs(a.x - b.x) > 40 ? a.x - b.x : a.y - b.y));

  if (eligible.length === 0) return null;

  const selectedIds = new Set(eligible.map((c) => c.id));
  const rawEdges = [
    ...(Array.isArray(canvasState.workbenchEdges) ? canvasState.workbenchEdges : []),
    ...(Array.isArray(canvasState.edges) ? canvasState.edges : []),
  ];

  const internalEdges: Array<{ source: string; target: string; label?: string }> = [];
  const incomingCount = new Map<string, number>();
  for (const card of eligible) incomingCount.set(card.id, 0);

  const seenEdgePairs = new Set<string>();
  for (const edge of rawEdges) {
    if (!isRecord(edge)) continue;
    const source = asNonEmptyString(edge.source) || asNonEmptyString(edge.from) || asNonEmptyString(edge.sourceId);
    const target = asNonEmptyString(edge.target) || asNonEmptyString(edge.to) || asNonEmptyString(edge.targetId);
    if (!source || !target || source === target) continue;
    if (!selectedIds.has(source) || !selectedIds.has(target)) continue;
    const key = `${source}->${target}`;
    if (seenEdgePairs.has(key)) continue;
    seenEdgePairs.add(key);
    const label = asNonEmptyString(edge.label) || undefined;
    internalEdges.push({ source, target, ...(label ? { label } : {}) });
    incomingCount.set(target, (incomingCount.get(target) ?? 0) + 1);
  }

  const triggerId = "n-trigger";
  const nodes: LoomWorkflowNode[] = [
    {
      id: triggerId,
      kind: "trigger",
      title: "画布流程触发",
      position: { x: 60, y: 200 },
      config: {
        triggerType: "manual",
        defaultInput: "",
      },
    },
  ];
  const oldToNewId = new Map<string, string>();
  const newKindById = new Map<string, LoomWorkflowNode["kind"]>();
  const titleParts: string[] = [];

  eligible.forEach((card, index) => {
    const hasUpstream = (incomingCount.get(card.id) ?? 0) > 0;
    const artifactFormat = asNonEmptyString(card.data.artifactFormat).toLowerCase();
    const role = asNonEmptyString(card.data.role).toLowerCase();
    titleParts.push(card.title);

    if (card.rawKind === "canvasform" || card.rawKind === "form") {
      if (role === "trigger") {
        // Root trigger already injected; map extra trigger form as asset input text.
        const nodeId = `n-asset-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "asset");
        nodes.push({
          id: nodeId,
          kind: "asset",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: { text: card.content || card.prompt || card.title },
        });
        return;
      }
      if (role === "approval") {
        const nodeId = `n-approval-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "approval");
        nodes.push({
          id: nodeId,
          kind: "approval",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            mode: "ai",
            questionPrompt: card.content || asNonEmptyString(card.data.description) || `请确认「${card.title}」的方向`,
          },
        });
        return;
      }
      if (role === "condition") {
        const nodeId = `n-condition-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "condition");
        nodes.push({
          id: nodeId,
          kind: "condition",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            rule: card.content || asNonEmptyString(card.data.description) || card.title,
            routes: [
              { id: "yes", label: "通过" },
              { id: "no", label: "重试" },
            ],
          },
        });
        return;
      }
      if (role === "output") {
        const nodeId = `n-notify-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "notify");
        nodes.push({
          id: nodeId,
          kind: "notify",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            target: asNonEmptyString(card.data.outputTarget) || "notify",
            title: card.title,
          },
        });
        return;
      }
    }

    if (card.bucket === "image" || card.rawKind === "image" || card.rawKind === "imageasset") {
      if (card.prompt || hasUpstream) {
        const nodeId = `n-image-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "artifact");
        nodes.push({
          id: nodeId,
          kind: "artifact",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            kind: "image",
            title: card.title,
            prompt: card.prompt || `基于上游内容生成视觉图：${card.title}`,
            aspect: normalizeAspect(card.aspect),
            ...(card.model ? { model: card.model } : {}),
            deliverToCanvas: true,
          },
        });
      } else {
        const nodeId = `n-asset-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "asset");
        nodes.push({
          id: nodeId,
          kind: "asset",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            text: `参考图片：${card.title}${card.filePath ? ` (${card.filePath})` : ""}`,
          },
        });
      }
      return;
    }

    if (card.rawKind === "video") {
      const nodeId = `n-video-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "artifact");
      nodes.push({
        id: nodeId,
        kind: "artifact",
        title: card.title,
        position: { x: 480 + index * 420, y: 200 },
        config: {
          kind: "video",
          title: card.title,
          prompt: card.prompt || card.content || `生成视频：${card.title}`,
          aspect: normalizeAspect(card.aspect),
          deliverToCanvas: true,
        },
      });
      return;
    }

    if (
      card.rawKind === "webpage" ||
      card.rawKind === "page" ||
      card.rawKind === "presentation" ||
      artifactFormat === "presentation"
    ) {
      const isSlides = card.rawKind === "presentation" || artifactFormat === "presentation";
      const nodeId = `n-${isSlides ? "slides" : "webpage"}-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "artifact");
      nodes.push({
        id: nodeId,
        kind: "artifact",
        title: card.title,
        position: { x: 480 + index * 420, y: 200 },
        config: {
          kind: isSlides ? "slides" : "webpage",
          title: card.title,
          prompt: card.prompt || card.content || `根据上游内容生成${isSlides ? "演示文稿" : "网页"}：${card.title}`,
          deliverToCanvas: true,
        },
      });
      return;
    }

    if (card.rawKind === "reasoning" || card.rawKind === "sketch" || card.rawKind === "whiteboard") {
      if (hasUpstream) {
        const nodeId = `n-whiteboard-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "artifact");
        nodes.push({
          id: nodeId,
          kind: "artifact",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            kind: "whiteboard",
            title: card.title,
            prompt: card.prompt || card.content || `整理白板结构：${card.title}`,
            deliverToCanvas: true,
          },
        });
      } else {
        const nodeId = `n-asset-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "asset");
        nodes.push({
          id: nodeId,
          kind: "asset",
          title: card.title,
          position: { x: 480 + index * 420, y: 200 },
          config: {
            text: card.content || card.prompt || card.title,
          },
        });
      }
      return;
    }

    // document, note, table, storyboard, etc.
    if (hasUpstream) {
      const nodeId = `n-doc-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "artifact");
      nodes.push({
        id: nodeId,
        kind: "artifact",
        title: card.title,
        position: { x: 480 + index * 420, y: 200 },
        config: {
          kind: "document",
          title: card.title,
          prompt: card.prompt || card.content || `基于上游内容撰写文档：${card.title}`,
          deliverToCanvas: true,
        },
      });
    } else {
      const nodeId = `n-asset-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "asset");
      nodes.push({
        id: nodeId,
        kind: "asset",
        title: card.title,
        position: { x: 480 + index * 420, y: 200 },
        config: {
          text: card.content || card.prompt || `${card.title}${card.filePath ? ` (${card.filePath})` : ""}`,
        },
      });
    }
  });

  const edges: LoomWorkflowEdge[] = [];
  const wiredTargetIds = new Set<string>();
  const edgeKeys = new Set<string>();

  for (const edge of internalEdges) {
    const srcNew = oldToNewId.get(edge.source);
    const dstNew = oldToNewId.get(edge.target);
    if (!srcNew || !dstNew || srcNew === dstNew) continue;
    const srcKind = newKindById.get(srcNew);
    const dstKind = newKindById.get(dstNew);
    if (srcKind === "note" || dstKind === "trigger" || dstKind === "note") continue;
    const key = `${srcNew}->${dstNew}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    wiredTargetIds.add(dstNew);
    edges.push({
      id: `e-${srcNew}-${dstNew}`,
      source: srcNew,
      target: dstNew,
      ...(srcKind === "condition" ? { branch: "yes", label: edge.label || "通过" } : edge.label ? { label: edge.label } : {}),
    });
  }

  for (const card of eligible) {
    const newId = oldToNewId.get(card.id);
    if (!newId) continue;
    if ((incomingCount.get(card.id) ?? 0) === 0 || !wiredTargetIds.has(newId)) {
      const key = `${triggerId}->${newId}`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push({
          id: `e-${triggerId}-${newId}`,
          source: triggerId,
          target: newId,
        });
      }
    }
  }

  const title =
    options.defaultTitle?.trim() ||
    (titleParts.slice(0, 2).join(" → ") + (titleParts.length > 2 ? ` 等${titleParts.length}步` : "")) ||
    "画布转化工作流";

  return {
    title,
    nodes,
    edges,
    mappedCount: eligible.length,
  };
}
