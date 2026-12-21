import type { LoomCanvasRecord } from "./ipc.js";
import type { LoomWorkflowEdge, LoomWorkflowNode } from "./workflow-graph.js";

export interface NormalizedCanvasCardInput {
  readonly id: string;
  readonly bucket: "image" | "basic" | "instance" | "form" | "prompt" | "legacy";
  readonly rawKind: string;
  readonly title: string;
  readonly prompt: string;
  readonly content: string;
  readonly filePath: string;
  readonly aspect: string;
  readonly model: string;
  readonly duration?: number | undefined;
  readonly resolution?: string | undefined;
  readonly x: number;
  readonly y: number;
  readonly data: Record<string, unknown>;
}

export interface NormalizedCanvasEdgeInput {
  readonly source: string;
  readonly target: string;
  readonly label?: string | undefined;
}

export interface ConvertCanvasCardsOptions {
  readonly defaultTitle?: string | undefined;
  readonly locale?: string | null | undefined;
}

export interface ConvertCanvasToWorkflowOptions extends ConvertCanvasCardsOptions {
  readonly nodeIds?: readonly string[] | undefined;
}

export interface ConvertCanvasToWorkflowResult {
  readonly title: string;
  readonly nodes: LoomWorkflowNode[];
  readonly edges: LoomWorkflowEdge[];
  readonly mappedCount: number;
  /** Exact 1:1 mapping from generated workflow nodeId -> source canvas card id. */
  readonly cardIdByNodeId: Record<string, string>;
}

const SUPPORTED_ASPECTS = new Set(["1:1", "4:3", "3:4", "16:9", "9:16", "4:5", "5:4"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isZhLocale(locale?: string | null): boolean {
  if (!locale) return true;
  return locale.toLowerCase().startsWith("zh");
}

function pickText(isZh: boolean, zh: string, en: string): string {
  return isZh ? zh : en;
}

export function normalizeCanvasAspect(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (trimmed && SUPPORTED_ASPECTS.has(trimmed)) return trimmed;
  return "1:1";
}

function extractRawCardsFromRecord(canvasState: LoomCanvasRecord): NormalizedCanvasCardInput[] {
  const out: NormalizedCanvasCardInput[] = [];
  const seen = new Set<string>();

  const pushCard = (raw: unknown, bucket: NormalizedCanvasCardInput["bucket"]) => {
    if (!isRecord(raw)) return;
    const id = asNonEmptyString(raw.id);
    if (!id || seen.has(id)) return;
    const data = isRecord(raw.data) ? raw.data : raw;
    const rawKind = (
      (bucket === "form" ? "canvasform" : "") ||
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
      rawKind === "workflowflowframe" ||
      rawKind === "organizationgroup" ||
      rawKind === "imagegroup" ||
      rawKind === "storyboardassetgroup" ||
      rawKind === "storyboardgallery" ||
      rawKind === "storyboardimagestack"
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
    const y = typeof raw.y === "number" ? raw.y : pos && typeof pos.y === "number" ? pos.y : 180;

    const title =
      asNonEmptyString(raw.title) ||
      asNonEmptyString(raw.name) ||
      asNonEmptyString(data.title) ||
      asNonEmptyString(data.name) ||
      asNonEmptyString(data.label) ||
      id;

    const prompt =
      asNonEmptyString(raw.videoPrompt) ||
      asNonEmptyString(data.videoPrompt) ||
      asNonEmptyString(raw.textInstruction) ||
      asNonEmptyString(data.textInstruction) ||
      asNonEmptyString(raw.prompt) ||
      asNonEmptyString(data.prompt) ||
      "";

    const content =
      asNonEmptyString(raw.textValue) ||
      asNonEmptyString(raw.defaultText) ||
      asNonEmptyString(raw.text) ||
      asNonEmptyString(raw.content) ||
      asNonEmptyString(data.textValue) ||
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
      asNonEmptyString(raw.videoAspect) ||
      asNonEmptyString(raw.ratio) ||
      asNonEmptyString(raw.aspectRatio) ||
      asNonEmptyString(data.ratio) ||
      "1:1";

    const model = asNonEmptyString(raw.model) || asNonEmptyString(data.model) || "";
    const duration =
      typeof raw.videoLength === "number"
        ? raw.videoLength
        : typeof data.videoLength === "number"
          ? data.videoLength
          : undefined;
    const resolution =
      asNonEmptyString(raw.videoResolution) || asNonEmptyString(data.videoResolution) || undefined;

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
      duration,
      resolution,
      x,
      y,
      data,
    });
  };

  if (Array.isArray(canvasState.workbenchCanvasForms)) {
    for (const item of canvasState.workbenchCanvasForms) pushCard(item, "form");
  }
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
 * Single authoritative Canvas -> Workflow converter shared by frontend canvas selection
 * export and backend `loom_save_workflow(from_canvas_project)`.
 *
 * Guarantees:
 * - Single `trigger` node (merges selected `canvasForm(role="trigger")` into the root trigger)
 * - Preserves `3:4` and all standard aspect ratios without lossy remapping
 * - Maps all `canvasForm` roles (`trigger`, `asset`, `approval`, `condition`, `output`)
 * - Computes BFS topological column layout (left-to-right, stacked vertical siblings)
 * - Assigns legal `branch` labels (`yes` / `no`) on edges leaving `condition` nodes
 * - Supports ZH / EN localization via `options.locale`
 */
export function convertNormalizedCanvasCardsToWorkflowGraph(
  rawCards: readonly NormalizedCanvasCardInput[],
  rawEdges: readonly NormalizedCanvasEdgeInput[],
  options: ConvertCanvasCardsOptions = {},
): ConvertCanvasToWorkflowResult | null {
  const isZh = isZhLocale(options.locale);
  const eligible = rawCards
    .slice()
    .sort((a, b) => (Math.abs(a.x - b.x) > 40 ? a.x - b.x : a.y - b.y));

  if (eligible.length === 0) return null;

  const selectedIds = new Set(eligible.map((c) => c.id));
  const internalEdges: NormalizedCanvasEdgeInput[] = [];
  const incomingCount = new Map<string, number>();
  const outgoingById = new Map<string, string[]>();
  for (const card of eligible) incomingCount.set(card.id, 0);

  const seenEdgePairs = new Set<string>();
  for (const edge of rawEdges) {
    if (!edge.source || !edge.target || edge.source === edge.target) continue;
    if (!selectedIds.has(edge.source) || !selectedIds.has(edge.target)) continue;
    const key = `${edge.source}->${edge.target}`;
    if (seenEdgePairs.has(key)) continue;
    seenEdgePairs.add(key);
    internalEdges.push(edge);
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    const list = outgoingById.get(edge.source);
    if (list) list.push(edge.target);
    else outgoingById.set(edge.source, [edge.target]);
  }

  // BFS topological column assignment for clean left-to-right workflow layout.
  const depthById = new Map<string, number>();
  const queue: string[] = [];
  for (const card of eligible) {
    if ((incomingCount.get(card.id) ?? 0) === 0) {
      depthById.set(card.id, 1);
      queue.push(card.id);
    }
  }
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentDepth = depthById.get(current) ?? 1;
    for (const target of outgoingById.get(current) ?? []) {
      const nextDepth = currentDepth + 1;
      if (nextDepth > (depthById.get(target) ?? 0) && nextDepth <= eligible.length + 1) {
        depthById.set(target, nextDepth);
        queue.push(target);
      }
    }
  }
  for (const card of eligible) {
    if (!depthById.has(card.id)) depthById.set(card.id, 1);
  }

  const columnBuckets = new Map<number, NormalizedCanvasCardInput[]>();
  for (const card of eligible) {
    const col = depthById.get(card.id) ?? 1;
    const bucket = columnBuckets.get(col);
    if (bucket) bucket.push(card);
    else columnBuckets.set(col, [card]);
  }
  const positionByOldId = new Map<string, { x: number; y: number }>();
  for (const [col, bucket] of columnBuckets.entries()) {
    bucket.sort((a, b) => a.y - b.y);
    const colX = 80 + col * 420;
    const totalHeight = (bucket.length - 1) * 340;
    const startY = Math.round(240 - totalHeight / 2);
    bucket.forEach((card, rowIndex) => {
      positionByOldId.set(card.id, { x: colX, y: startY + rowIndex * 340 });
    });
  }

  // If the selection includes a canvasForm with role="trigger", absorb the first one into the root trigger
  // so we never create an invalid double-trigger graph.
  const primaryTriggerCard = eligible.find(
    (card) =>
      (card.bucket === "form" || card.rawKind === "canvasform" || card.rawKind === "form") &&
      asNonEmptyString(card.data.role).toLowerCase() === "trigger",
  );

  const triggerId = "n-trigger";
  const nodes: LoomWorkflowNode[] = [
    {
      id: triggerId,
      kind: "trigger",
      title: primaryTriggerCard?.title || pickText(isZh, "画布流程触发", "Canvas Trigger"),
      subtitle: pickText(isZh, "画布入口", "Canvas entry"),
      position: { x: 80, y: 240 },
      config: {
        triggerType: "manual",
        defaultInput: primaryTriggerCard
          ? primaryTriggerCard.content || primaryTriggerCard.prompt
          : "",
        includeCanvasContext: true,
      },
    },
  ];

  const oldToNewId = new Map<string, string>();
  const newKindById = new Map<string, LoomWorkflowNode["kind"]>([[triggerId, "trigger"]]);
  const titleParts: string[] = [];

  if (primaryTriggerCard) {
    oldToNewId.set(primaryTriggerCard.id, triggerId);
    titleParts.push(primaryTriggerCard.title);
  }

  eligible.forEach((card, index) => {
    if (primaryTriggerCard && card.id === primaryTriggerCard.id) return;

    const at = positionByOldId.get(card.id) ?? { x: 480 + index * 420, y: 240 };
    const hasUpstream = (incomingCount.get(card.id) ?? 0) > 0;
    const artifactFormat = asNonEmptyString(card.data.artifactFormat).toLowerCase();
    const role = asNonEmptyString(card.data.role).toLowerCase();
    titleParts.push(card.title);

    if (card.bucket === "form" || card.rawKind === "canvasform" || card.rawKind === "form") {
      if (role === "trigger") {
        // Extra trigger form -> map as asset input text so graph keeps a single trigger.
        const nodeId = `n-asset-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "asset");
        nodes.push({
          id: nodeId,
          kind: "asset",
          title: card.title,
          subtitle: pickText(isZh, "参考素材", "Reference asset"),
          position: at,
          config: { assetIds: [], text: card.content || card.prompt || card.title },
        });
        return;
      }
      if (role === "approval") {
        const nodeId = `n-approval-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "approval");
        const confirmMode = asNonEmptyString(card.data.confirmMode);
        const formMode = asNonEmptyString(card.data.formMode);
        const selectMode = asNonEmptyString(card.data.selectMode);
        let parsedQuestions: unknown[] | undefined;
        const rawQJson = asNonEmptyString(card.data.questionsJson);
        if (rawQJson) {
          try {
            const parsed = JSON.parse(rawQJson);
            if (Array.isArray(parsed)) parsedQuestions = parsed;
          } catch {
            // Ignore malformed questions JSON
          }
        }
        nodes.push({
          id: nodeId,
          kind: "approval",
          title: card.title,
          subtitle: pickText(isZh, "人工拍板", "Decision gate"),
          position: at,
          config: {
            mode: formMode === "manual" ? "custom" : "ai",
            confirmType:
              confirmMode === "select" ? (selectMode === "none" ? "approve" : "pick") : "questions",
            questionPrompt:
              card.content ||
              asNonEmptyString(card.data.description) ||
              pickText(
                isZh,
                `请确认「${card.title}」的方向`,
                `Confirm direction for "${card.title}"`,
              ),
            ...(parsedQuestions ? { questions: parsedQuestions } : {}),
            allowRegenerate: card.data.allowRegenerate !== false,
            feedbackRequired: card.data.feedbackRequired === true,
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
          subtitle: pickText(isZh, "智能分流", "Smart branch"),
          position: at,
          config: {
            rule: card.content || asNonEmptyString(card.data.description) || card.title,
            routes: [
              { id: "yes", label: pickText(isZh, "通过", "Pass") },
              { id: "no", label: pickText(isZh, "重试", "Retry") },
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
          subtitle: pickText(isZh, "结果同步", "Result delivery"),
          position: at,
          config: {
            target: asNonEmptyString(card.data.outputTarget) || "notify",
            message: card.title,
          },
        });
        return;
      }
      // role === "asset" or default form
      const nodeId = `n-asset-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "asset");
      nodes.push({
        id: nodeId,
        kind: "asset",
        title: card.title,
        subtitle: pickText(isZh, "参考素材", "Reference asset"),
        position: at,
        config: { assetIds: [], text: card.content || card.prompt || card.title },
      });
      return;
    }

    if (card.bucket === "prompt" || card.rawKind === "promptcard") {
      const nodeId = `n-asset-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "asset");
      nodes.push({
        id: nodeId,
        kind: "asset",
        title: card.title,
        subtitle: pickText(isZh, "提示词素材", "Prompt asset"),
        position: at,
        config: { assetIds: [], text: card.content || card.prompt || card.title },
      });
      return;
    }

    if (
      card.bucket === "image" ||
      card.bucket === "instance" ||
      card.rawKind === "image" ||
      card.rawKind === "imageasset" ||
      card.rawKind === "workbenchcard"
    ) {
      if (card.prompt || hasUpstream || card.bucket === "instance") {
        const nodeId = `n-image-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "artifact");
        nodes.push({
          id: nodeId,
          kind: "artifact",
          title: card.title,
          subtitle: pickText(isZh, "生图产物", "Image artifact"),
          position: at,
          config: {
            kind: "image",
            title: card.title,
            prompt:
              card.prompt ||
              pickText(
                isZh,
                `基于上游素材生成：${card.title}`,
                `Generate from upstream: ${card.title}`,
              ),
            aspect: normalizeCanvasAspect(card.aspect),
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
          subtitle: pickText(isZh, "参考图片", "Reference image"),
          position: at,
          config: {
            assetIds: [],
            text: `${pickText(isZh, "参考图片：", "Reference image: ")}${card.title}${card.filePath ? ` (${card.filePath})` : ""}`,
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
        subtitle: pickText(isZh, "视频产物", "Video artifact"),
        position: at,
        config: {
          kind: "video",
          title: card.title,
          prompt:
            card.prompt ||
            card.content ||
            pickText(isZh, `生成视频：${card.title}`, `Generate video: ${card.title}`),
          aspect: card.aspect ? normalizeCanvasAspect(card.aspect) : "16:9",
          ...(card.duration !== undefined ? { length: card.duration } : {}),
          ...(card.resolution ? { resolution: card.resolution } : {}),
          ...(card.model ? { model: card.model } : {}),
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
        subtitle: isSlides
          ? pickText(isZh, "演示文稿", "Slides artifact")
          : pickText(isZh, "网页产物", "Webpage artifact"),
        position: at,
        config: {
          kind: isSlides ? "slides" : "webpage",
          title: card.title,
          prompt:
            card.prompt ||
            card.content ||
            (isSlides
              ? pickText(
                  isZh,
                  `根据上游内容生成演示文稿：${card.title}`,
                  `Generate slides: ${card.title}`,
                )
              : pickText(
                  isZh,
                  `根据上游内容生成网页：${card.title}`,
                  `Generate webpage: ${card.title}`,
                )),
          deliverToCanvas: true,
        },
      });
      return;
    }

    if (
      card.rawKind === "reasoning" ||
      card.rawKind === "sketch" ||
      card.rawKind === "whiteboard"
    ) {
      if (hasUpstream || card.rawKind === "sketch") {
        const nodeId = `n-whiteboard-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "artifact");
        nodes.push({
          id: nodeId,
          kind: "artifact",
          title: card.title,
          subtitle: pickText(isZh, "思维白板", "Whiteboard artifact"),
          position: at,
          config: {
            kind: "whiteboard",
            title: card.title,
            prompt:
              card.prompt ||
              card.content ||
              pickText(isZh, `生成推演白板：${card.title}`, `Generate whiteboard: ${card.title}`),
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
          subtitle: pickText(isZh, "参考素材", "Reference asset"),
          position: at,
          config: { assetIds: [], text: card.content || card.prompt || card.title },
        });
      }
      return;
    }

    if (card.rawKind === "storyboard" || card.rawKind === "clip") {
      const structuredSummary = (() => {
        if (card.rawKind === "storyboard") {
          const sb = isRecord(card.data.storyboard) ? card.data.storyboard : null;
          if (!sb) return "";
          const shots = Array.isArray(sb.shots) ? sb.shots.filter(isRecord) : [];
          const header = [
            asNonEmptyString(sb.aspectRatio) ? `Aspect: ${asNonEmptyString(sb.aspectRatio)}` : "",
            asNonEmptyString(sb.visualStyle) ? `Style: ${asNonEmptyString(sb.visualStyle)}` : "",
            shots.length > 0 ? `${shots.length} shots` : "",
          ]
            .filter(Boolean)
            .join(" | ");
          const shotLines = shots
            .slice(0, 12)
            .map((shot, idx) => {
              const desc =
                asNonEmptyString(shot.description) ||
                asNonEmptyString(shot.finalPrompt) ||
                asNonEmptyString(shot.title);
              return desc ? `${idx + 1}. ${desc}` : "";
            })
            .filter(Boolean);
          return [header, ...shotLines].filter(Boolean).join("\n");
        }
        const tl = isRecord(card.data.clipTimeline) ? card.data.clipTimeline : null;
        if (!tl) return "";
        const clips = Array.isArray(tl.clips) ? tl.clips.filter(isRecord) : [];
        if (clips.length === 0) return "";
        return clips
          .slice(0, 12)
          .map((clip, idx) => {
            const name = asNonEmptyString(clip.name) || `Clip ${idx + 1}`;
            const dur =
              typeof clip.duration === "number" && Number.isFinite(clip.duration)
                ? ` (${clip.duration}s)`
                : "";
            return `${idx + 1}. ${name}${dur}`;
          })
          .join("\n");
      })();
      const summaryText = card.prompt || card.content || structuredSummary;
      if (hasUpstream || card.prompt) {
        const nodeId = `n-${card.rawKind}-${index + 1}`;
        oldToNewId.set(card.id, nodeId);
        newKindById.set(nodeId, "artifact");
        nodes.push({
          id: nodeId,
          kind: "artifact",
          title: card.title,
          subtitle:
            card.rawKind === "storyboard"
              ? pickText(isZh, "分镜脚本", "Storyboard")
              : pickText(isZh, "时间轴剪辑", "Clip timeline"),
          position: at,
          config: {
            kind: "document",
            title: card.title,
            prompt:
              summaryText ||
              pickText(
                isZh,
                `根据上游内容生成：${card.title}`,
                `Generate from upstream: ${card.title}`,
              ),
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
          subtitle:
            card.rawKind === "storyboard"
              ? pickText(isZh, "分镜参考", "Storyboard reference")
              : pickText(isZh, "剪辑素材", "Clip timeline asset"),
          position: at,
          config: {
            assetIds: [],
            text: summaryText || `${card.title}${card.filePath ? ` (${card.filePath})` : ""}`,
          },
        });
      }
      return;
    }

    // document, note, table, etc.
    const isGenerativeText = Boolean(card.prompt) || hasUpstream;
    if (isGenerativeText) {
      const nodeId = `n-doc-${index + 1}`;
      oldToNewId.set(card.id, nodeId);
      newKindById.set(nodeId, "artifact");
      nodes.push({
        id: nodeId,
        kind: "artifact",
        title: card.title,
        subtitle: pickText(isZh, "文档产物", "Document artifact"),
        position: at,
        config: {
          kind: "document",
          title: card.title,
          prompt:
            card.prompt ||
            card.content ||
            pickText(
              isZh,
              `基于上游内容撰写文档：${card.title}`,
              `Synthesize document: ${card.title}`,
            ),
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
        subtitle: pickText(isZh, "参考素材", "Reference asset"),
        position: at,
        config: {
          assetIds: [],
          text:
            card.content ||
            card.prompt ||
            `${card.title}${card.filePath ? ` (${card.filePath})` : ""}`,
        },
      });
    }
  });

  const edges: LoomWorkflowEdge[] = [];
  const wiredTargetIds = new Set<string>();
  const edgeKeys = new Set<string>();
  const conditionBranchCount = new Map<string, number>();

  for (const edge of internalEdges) {
    const srcNew = oldToNewId.get(edge.source);
    const dstNew = oldToNewId.get(edge.target);
    if (!srcNew || !dstNew || srcNew === dstNew) continue;
    const srcKind = newKindById.get(srcNew);
    const dstKind = newKindById.get(dstNew);
    if (srcKind === "note" || dstKind === "trigger" || dstKind === "note") continue;

    let branch: string | undefined;
    let label = edge.label;
    if (srcKind === "condition") {
      const idx = conditionBranchCount.get(srcNew) ?? 0;
      conditionBranchCount.set(srcNew, idx + 1);
      branch = idx === 0 ? "yes" : "no";
      label =
        label ||
        (branch === "yes" ? pickText(isZh, "通过", "Pass") : pickText(isZh, "重试", "Retry"));
    }

    const key = `${srcNew}->${dstNew}:${branch ?? ""}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    wiredTargetIds.add(dstNew);
    edges.push({
      id: `e-${srcNew}-${dstNew}${branch ? `-${branch}` : ""}`,
      source: srcNew,
      target: dstNew,
      ...(branch ? { branch } : {}),
      ...(label ? { label } : {}),
    });
  }

  for (const card of eligible) {
    const newId = oldToNewId.get(card.id);
    if (!newId || newId === triggerId) continue;
    if ((incomingCount.get(card.id) ?? 0) === 0 || !wiredTargetIds.has(newId)) {
      const key = `${triggerId}->${newId}:`;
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
    (titleParts.length >= 2
      ? `${titleParts[0]!.slice(0, 14)} → ${titleParts[titleParts.length - 1]!.slice(0, 14)}${
          titleParts.length > 2
            ? pickText(isZh, ` 等${titleParts.length}步`, ` (${titleParts.length} steps)`)
            : ""
        }`
      : titleParts[0]
        ? pickText(
            isZh,
            `${titleParts[0].slice(0, 18)} 工作流`,
            `${titleParts[0].slice(0, 18)} Workflow`,
          )
        : pickText(isZh, "画布转化工作流", "Canvas Workflow"));

  const cardIdByNodeId: Record<string, string> = {};
  for (const [cardId, nodeId] of oldToNewId.entries()) {
    cardIdByNodeId[nodeId] = cardId;
  }

  return {
    title,
    nodes,
    edges,
    mappedCount: eligible.length,
    cardIdByNodeId,
  };
}

/**
 * Converts a persisted Loom canvas project state (cards + form cards + edges) into an executable
 * workflow graph (`trigger` + mapped asset/artifact/form nodes + preserved DAG edges).
 */
export function convertCanvasStateToWorkflowGraph(
  canvasState: LoomCanvasRecord,
  options: ConvertCanvasToWorkflowOptions = {},
): ConvertCanvasToWorkflowResult | null {
  const allCards = extractRawCardsFromRecord(canvasState);
  const requestedIds =
    options.nodeIds && options.nodeIds.length > 0
      ? new Set(options.nodeIds.map((id) => id.trim()).filter(Boolean))
      : null;

  const filteredCards = requestedIds
    ? allCards.filter((card) => requestedIds.has(card.id))
    : allCards;
  if (filteredCards.length === 0) return null;

  const rawEdgeItems = [
    ...(Array.isArray(canvasState.workbenchEdges) ? canvasState.workbenchEdges : []),
    ...(Array.isArray(canvasState.edges) ? canvasState.edges : []),
  ];
  const normalizedEdges: NormalizedCanvasEdgeInput[] = [];
  for (const edge of rawEdgeItems) {
    if (!isRecord(edge)) continue;
    const source =
      asNonEmptyString(edge.source) ||
      asNonEmptyString(edge.from) ||
      asNonEmptyString(edge.sourceId);
    const target =
      asNonEmptyString(edge.target) || asNonEmptyString(edge.to) || asNonEmptyString(edge.targetId);
    if (!source || !target) continue;
    const label = asNonEmptyString(edge.label) || undefined;
    normalizedEdges.push({ source, target, ...(label ? { label } : {}) });
  }

  return convertNormalizedCanvasCardsToWorkflowGraph(filteredCards, normalizedEdges, options);
}
