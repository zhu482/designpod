import type {
  LoomWorkflowArtifactOutputItem,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import {
  normalizeWorkflowArtifactBatchConfig,
  normalizeWorkflowReferenceStrategy,
} from "@designpod/canvas-contracts/workflow-graph";
import { pickLoomText } from "../../../locale-utils.js";
import {
  asString,
  parseJsonObject,
  resolveWorkflowTemplate,
  stripCodeFences,
} from "../graph-utils.js";
import type {
  LoomWorkflowArtifactModality,
  WorkflowNodeExecutionContext,
  WorkflowUpstreamMediaItem,
} from "../types.js";

interface PlannedArtifactItem {
  readonly title: string;
  readonly prompt: string;
  readonly placement?: string | undefined;
  readonly caption?: string | undefined;
}

interface SingleArtifactExecResult {
  readonly item: LoomWorkflowArtifactOutputItem;
  readonly text: string;
  readonly imagePath?: string | undefined;
  readonly imageUrl?: string | undefined;
  readonly assetId?: string | undefined;
  readonly cardId?: string | undefined;
}

function modalityChineseLabel(modality: LoomWorkflowArtifactModality): string {
  switch (modality) {
    case "image":
      return "配图";
    case "video":
      return "视频片段";
    case "webpage":
      return "网页";
    case "slides":
      return "演示文稿";
    case "whiteboard":
      return "白板";
    default:
      return "文档";
  }
}

function buildUpstreamMediaManifest(
  media: readonly WorkflowUpstreamMediaItem[],
  agentId: string,
  modality: LoomWorkflowArtifactModality,
): string {
  if (media.length === 0) return "";
  const cleanAgent = encodeURIComponent(agentId || "default");
  const lines = media.map((m, idx) => {
    const encodedPath = m.path
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const renderUrl = m.url?.trim() || `/api/loom/files/agent/${cleanAgent}/${encodedPath}`;
    const meta = [m.placement, m.caption].filter(Boolean).join(" · ");
    return `${idx + 1}. [${m.kind === "video" ? "视频" : "图片"}] ${m.title}${meta ? `（位置/说明：${meta}）` : ""} -> src="${renderUrl}"`;
  });

  if (modality === "webpage" || modality === "slides") {
    return [
      "【上游已生成的真实媒体素材（请直接用 <img> / <video> 的 src 属性原样嵌入对应段落，禁止虚构占位图或外部链接）】",
      ...lines,
    ].join("\n");
  }
  return [
    "【上游已生成的真实配图（请在文档对应章节使用 Markdown 图片语法 ![图片说明](src) 嵌入）】",
    ...lines,
  ].join("\n");
}

function parseSlideCount(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const n = Math.trunc(raw);
    return n >= 2 && n <= 24 ? n : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || trimmed === "auto") return null;
    const n = Math.trunc(Number(trimmed));
    return Number.isFinite(n) && n >= 2 && n <= 24 ? n : null;
  }
  return null;
}

async function planArtifactBatch(params: {
  ctx: WorkflowNodeExecutionContext;
  modality: LoomWorkflowArtifactModality;
  baseTitle: string;
  composedInput: string;
  countMode: "fixed" | "auto";
  count: number;
  maxCount: number;
}): Promise<PlannedArtifactItem[]> {
  const { ctx, modality, baseTitle, composedInput, countMode, count, maxCount } = params;
  const targetMax = countMode === "fixed" ? count : maxCount;
  const kindLabel = modalityChineseLabel(modality);
  const countInstruction =
    countMode === "fixed"
      ? `请严格拆解出恰好 ${count} 个互不重复、各具侧重的「${kindLabel}」子项。`
      : `请根据上游正文的结构、章节与表达需要，自主判断最合适的「${kindLabel}」数量（1 到 ${maxCount} 个之间，绝不要超过 ${maxCount} 个，也不要凑数重复）。`;

  const modalityRules =
    modality === "image"
      ? "每个子项的 prompt 必须是可直接用于 AI 生图的完整画面描述（主体、构图、光线、色调、画风，不含多余解说）；placement 标明该图用于文章/流程的哪个具体位置（如「封面主图」「第1节·核心痛点配图」）。"
      : modality === "video"
        ? "每个子项的 prompt 必须是可直接用于 AI 生视频的镜头描述（景别、运镜、主体动作、光线氛围）；placement 标明该镜头在成片中的位置（如「镜头1·开场悬念」）。"
        : `每个子项的 prompt 必须明确该份「${kindLabel}」的独立主题、受众或视角，避免内容重叠；placement 标明该份产物的定位。`;

  const plannerPrompt = [
    `你是创意工作流编排规划师。${countInstruction}`,
    modalityRules,
    "严格只输出 JSON（不要 Markdown 代码块外的多余解释）：",
    '{"items":[{"title":"简短标题(≤24字)","placement":"插入位置或用途","caption":"一句简短说明","prompt":"该子项的完整独立生成提示词"}]}',
    "",
    `主任务标题：${baseTitle}`,
    "上游内容与要求：",
    composedInput.slice(0, 8000),
  ].join("\n");

  try {
    const artifactModel = asString(ctx.node.config.model).trim() || undefined;
    const raw = await ctx.deps.runLlmPrompt(
      plannerPrompt,
      modality === "image" || modality === "video"
        ? ctx.upstream.imagePaths.length > 0
          ? ctx.upstream.imagePaths.slice(0, 4)
          : undefined
        : undefined,
      {
        ...(artifactModel && modality !== "image" && modality !== "video"
          ? { model: artifactModel }
          : {}),
        ...(ctx.run.agentId ? { agentId: ctx.run.agentId } : {}),
        maxTokens: 2400,
        signal: ctx.signal,
      },
    );
    const parsed = parseJsonObject<{ items?: unknown } | unknown[]>(raw);
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.items)
        ? parsed.items
        : [];
    const normalized: PlannedArtifactItem[] = [];
    for (let i = 0; i < rawList.length && normalized.length < targetMax; i += 1) {
      const entry = rawList[i];
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const prompt = typeof rec.prompt === "string" ? rec.prompt.trim() : "";
      if (!prompt) continue;
      const itemTitle =
        (typeof rec.title === "string" && rec.title.trim()) || `${baseTitle} ${i + 1}`;
      const placement =
        typeof rec.placement === "string" && rec.placement.trim()
          ? rec.placement.trim().slice(0, 80)
          : undefined;
      const caption =
        typeof rec.caption === "string" && rec.caption.trim()
          ? rec.caption.trim().slice(0, 160)
          : undefined;
      normalized.push({
        title: itemTitle.slice(0, 64),
        prompt,
        ...(placement ? { placement } : {}),
        ...(caption ? { caption } : {}),
      });
    }
    if (normalized.length > 0) {
      if (countMode === "fixed" && normalized.length < count) {
        for (let idx = normalized.length; idx < count; idx += 1) {
          normalized.push({
            title: `${baseTitle} ${idx + 1}`,
            placement: pickLoomText(ctx.locale, `第 ${idx + 1} 组`, `Part ${idx + 1}`),
            prompt: `${composedInput}\n\n[子项 ${idx + 1}/${count}：提供与前面版本不同的构图或视角]`,
          });
        }
      }
      return normalized.slice(0, targetMax);
    }
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    // Fall back deterministically below if planner output is unparseable or transient error occurs.
  }

  const fallbackCount = countMode === "fixed" ? count : Math.min(2, maxCount);
  return Array.from({ length: fallbackCount }, (_, idx) => ({
    title: fallbackCount === 1 ? baseTitle : `${baseTitle} ${idx + 1}`,
    ...(fallbackCount > 1
      ? { placement: pickLoomText(ctx.locale, `第 ${idx + 1} 组`, `Part ${idx + 1}`) }
      : {}),
    prompt:
      fallbackCount === 1
        ? composedInput
        : `${composedInput}\n\n[第 ${idx + 1}/${fallbackCount} 份：围绕主题给出差异化构图与表达]`,
  }));
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length && !signal.aborted) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () =>
    runWorker(),
  );
  await Promise.all(workers);
  return results;
}

async function executeCanonicalArtifactItem(params: {
  ctx: WorkflowNodeExecutionContext;
  modality: LoomWorkflowArtifactModality;
  item: PlannedArtifactItem;
  batchIndex: number;
  deliverToCanvas: boolean;
}): Promise<SingleArtifactExecResult> {
  const { ctx, modality, item, batchIndex, deliverToCanvas } = params;
  const { deps, node, run, upstream, locale, signal, shouldSkipCanvasDelivery } = ctx;
  const skipCanvas = Boolean(run.skipCanvasDelivery) || shouldSkipCanvasDelivery(run.id);
  const effectiveDeliver = deliverToCanvas && !skipCanvas;
  const durationNum =
    typeof node.config.length === "number"
      ? node.config.length
      : typeof node.config.duration === "number"
        ? node.config.duration
        : undefined;
  const slideCount =
    modality === "slides" ? (parseSlideCount(node.config.slideCount) ?? undefined) : undefined;
  const detailLevel = asString(node.config.detailLevel).trim() || undefined;
  const referenceStrategy = normalizeWorkflowReferenceStrategy(
    node.config.referenceStrategy ?? node.config.reference_strategy,
    "auto",
  );
  const designSystemId =
    asString(node.config.designSystemId).trim() ||
    asString(node.config.design_system_id).trim() ||
    undefined;
  const mediaManifest =
    modality === "webpage" || modality === "slides" || modality === "document"
      ? buildUpstreamMediaManifest(upstream.generatedMedia, run.agentId || "default", modality)
      : "";
  const canonicalPrompt = mediaManifest ? `${item.prompt}\n\n${mediaManifest}` : item.prompt;

  const loopCount = ctx.stepRuns[node.id]?.loopCount ?? 0;
  const res = await deps.generateCanonicalArtifact!({
    agentId: run.agentId || "default",
    ...(run.projectId ? { projectId: run.projectId } : {}),
    workflowId: run.workflowId,
    runId: run.id,
    nodeId: node.id,
    ...(loopCount > 0 ? { loopCount } : {}),
    batchIndex,
    modality,
    title: item.title,
    prompt: canonicalPrompt,
    ...(detailLevel ? { detailLevel } : {}),
    ...(slideCount ? { slideCount } : {}),
    ...(asString(node.config.aspect) ? { aspect: asString(node.config.aspect) } : {}),
    ...(asString(node.config.model) ? { model: asString(node.config.model) } : {}),
    ...(asString(node.config.resolution) ? { resolution: asString(node.config.resolution) } : {}),
    ...(durationNum ? { length: durationNum } : {}),
    ...(asString(node.config.background) ? { background: asString(node.config.background) } : {}),
    ...(designSystemId ? { designSystemId } : {}),
    referenceStrategy,
    ...(upstream.imagePaths.length > 0 ? { upstreamImagePaths: upstream.imagePaths } : {}),
    deliverToCanvas: effectiveDeliver,
    signal,
  });

  if (signal.aborted) {
    throw new Error(pickLoomText(locale, "产物生成已取消", "Artifact generation cancelled"));
  }

  const outItem: LoomWorkflowArtifactOutputItem = {
    title: item.title,
    kind: modality,
    ...(item.placement ? { placement: item.placement } : {}),
    ...(item.caption ? { caption: item.caption } : {}),
    ...(res.outputPath ? { outputPath: res.outputPath } : {}),
    ...(res.previewUrl ? { outputImageUrl: res.previewUrl } : {}),
    ...(res.cardId ? { outputCanvasCardId: res.cardId } : {}),
    ...(res.assetId ? { assetId: res.assetId } : {}),
  };

  return {
    item: outItem,
    text: res.text,
    ...(modality === "image" || modality === "video"
      ? {
          ...(res.outputPath ? { imagePath: res.outputPath } : {}),
          ...(res.previewUrl ? { imageUrl: res.previewUrl } : {}),
        }
      : {}),
    ...(res.assetId ? { assetId: res.assetId } : {}),
    ...(res.cardId ? { cardId: res.cardId } : {}),
  };
}

async function executeSingleMediaArtifact(params: {
  ctx: WorkflowNodeExecutionContext;
  modality: "image" | "video";
  item: PlannedArtifactItem;
  batchIndex: number;
  deliverToCanvas: boolean;
}): Promise<SingleArtifactExecResult> {
  const { ctx, modality, item, batchIndex, deliverToCanvas } = params;
  const { deps, node, run, upstream, locale, signal, shouldSkipCanvasDelivery } = ctx;

  let mediaOutputPath: string | undefined;
  let mediaPreviewUrl: string | undefined;
  let mediaText = pickLoomText(
    locale,
    `媒体提示词已就绪：\n${item.prompt}`,
    `Media prompt ready:\n${item.prompt}`,
  );

  if (deps.generateMedia) {
    const durationNum =
      typeof node.config.length === "number"
        ? node.config.length
        : typeof node.config.duration === "number"
          ? node.config.duration
          : undefined;
    const wantsTransparent = modality === "image" && node.config.background === "transparent";
    const mediaPrompt = wantsTransparent
      ? `${item.prompt}\n\n[Background requirement: isolated subject on a clean transparent background (PNG alpha cutout, no backdrop).]`
      : item.prompt;
    const loopCount = ctx.stepRuns[node.id]?.loopCount ?? 0;
    const mediaRes = await deps.generateMedia({
      agentId: run.agentId || "default",
      surface: modality,
      ...(modality === "image"
        ? {
            clientRequestId: encodeURIComponent(
              JSON.stringify([run.id, node.id, loopCount, batchIndex]),
            ),
          }
        : {}),
      prompt: mediaPrompt,
      ...(asString(node.config.aspect) ? { aspect: asString(node.config.aspect) } : {}),
      ...(asString(node.config.model) ? { model: asString(node.config.model) } : {}),
      ...(asString(node.config.resolution) ? { resolution: asString(node.config.resolution) } : {}),
      ...(durationNum ? { length: durationNum } : {}),
      ...(asString(node.config.background) ? { background: asString(node.config.background) } : {}),
      ...(upstream.imagePaths.length > 0 ? { images: upstream.imagePaths } : {}),
      ...(run.projectId ? { projectId: run.projectId } : {}),
      signal,
    });
    if (signal.aborted) {
      throw new Error(pickLoomText(locale, "媒体生成已取消", "Media generation cancelled"));
    }
    mediaOutputPath = mediaRes.outputPath;
    mediaPreviewUrl = mediaRes.previewUrl;
    mediaText = mediaOutputPath
      ? pickLoomText(
          locale,
          `已生成产物：${mediaOutputPath}`,
          `Generated artifact: ${mediaOutputPath}`,
        )
      : pickLoomText(locale, "媒体生成任务已完成", "Media generation completed");
  }

  let savedPath = mediaOutputPath;
  let savedAssetId: string | undefined;
  let savedCardId: string | undefined;

  if (deliverToCanvas && deps.saveArtifactToCanvas && mediaOutputPath) {
    const skipCanvas = Boolean(run.skipCanvasDelivery) || shouldSkipCanvasDelivery(run.id);
    const saved = await deps.saveArtifactToCanvas({
      agentId: run.agentId || "default",
      ...(run.projectId ? { projectId: run.projectId } : {}),
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: node.id,
      batchIndex,
      title: item.title,
      content: mediaText,
      imagePath: mediaOutputPath,
      kind: modality,
      deliverToCanvas: !skipCanvas,
      signal,
    });
    savedPath = saved.path || mediaOutputPath;
    savedAssetId = saved.assetId;
    savedCardId = saved.cardId;
  }

  const outItem: LoomWorkflowArtifactOutputItem = {
    title: item.title,
    kind: modality,
    ...(item.placement ? { placement: item.placement } : {}),
    ...(item.caption ? { caption: item.caption } : {}),
    ...(savedPath ? { outputPath: savedPath } : {}),
    ...(mediaPreviewUrl ? { outputImageUrl: mediaPreviewUrl } : {}),
    ...(savedCardId ? { outputCanvasCardId: savedCardId } : {}),
    ...(savedAssetId ? { assetId: savedAssetId } : {}),
  };

  return {
    item: outItem,
    text: mediaText,
    ...(savedPath ? { imagePath: savedPath } : {}),
    ...(mediaPreviewUrl ? { imageUrl: mediaPreviewUrl } : {}),
    ...(savedAssetId ? { assetId: savedAssetId } : {}),
    ...(savedCardId ? { cardId: savedCardId } : {}),
  };
}

async function executeSingleTextualArtifact(params: {
  ctx: WorkflowNodeExecutionContext;
  modality: "document" | "webpage" | "slides" | "whiteboard";
  item: PlannedArtifactItem;
  batchIndex: number;
  deliverToCanvas: boolean;
  hasExplicitPrompt: boolean;
  isBatch: boolean;
}): Promise<SingleArtifactExecResult> {
  const { ctx, modality, item, batchIndex, deliverToCanvas, hasExplicitPrompt, isBatch } = params;
  const { deps, node, run, upstream, signal, shouldSkipCanvasDelivery } = ctx;

  const mediaManifest = buildUpstreamMediaManifest(
    upstream.generatedMedia,
    run.agentId || "default",
    modality,
  );
  const fullInput = mediaManifest ? `${item.prompt}\n\n${mediaManifest}` : item.prompt;

  let finalContent = fullInput;
  if (hasExplicitPrompt || isBatch || modality !== "document" || mediaManifest) {
    const detailLevel = asString(node.config.detailLevel, "standard");
    const detailHint =
      detailLevel === "compact"
        ? "篇幅精简：提炼重点清单，结构紧凑。"
        : detailLevel === "detailed"
          ? "篇幅详细：充分展开细节、案例与结构化段落。"
          : "篇幅标准：结构完整、层次清晰。";
    const slideCount = parseSlideCount(node.config.slideCount);
    const slideCountHint = slideCount
      ? `请生成恰好 ${slideCount} 页 1280×720 演示文稿。`
      : "请根据内容篇幅自动规划 5–10 页节奏分明的 1280×720 演示文稿（封面 + 核心章节 + 总结页）。";

    const modalityPrompt =
      modality === "webpage"
        ? `请生成一个完整、可直接渲染的单文件 HTML 互动网页（从 <!DOCTYPE html> 到 </html> 完整闭合，CSS 保持精炼紧凑，确保 body 内容与交互模块完整呈现；若上游提供了真实媒体素材 src，必须原样嵌入对应段落的 <img>/<video> 标签，禁止使用占位图），直接输出 HTML 代码，不要包裹解释文字：\n${detailHint}\n\n标题：${item.title}\n需求与上游内容：\n${fullInput}`
        : modality === "slides"
          ? `请生成一个完整、可直接播放的 16:9 演示文稿单文件 HTML（从 <!DOCTYPE html> 到 </html> 完整闭合）。${slideCountHint}\n必须严格遵守以下 DOM 规范：\n- 每一页使用独立 <section class="loom-slide" data-loom-slide="N" data-slide-title="本页标题"><div data-loom-slide-root="N" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;position:relative">...</div></section>，第 1 页附加 is-active 类。\n- 包含简洁的高级配色与清晰排版，绝不嵌套 <section>；若上游提供了真实配图 src，请直接用 <img> 嵌入相应页面。\n- 直接输出 HTML 代码，不要包裹解释文字。\n${detailHint}\n\n演示标题：${item.title}\n输入：\n${fullInput}`
          : modality === "whiteboard"
            ? `请生成清晰的白板思维导图 / 推演结构（使用 Markdown 层级大纲与分组）：\n${detailHint}\n\n主题：${item.title}\n输入：\n${fullInput}`
            : `请整理并撰写一份完整清晰的 Markdown 文档（若上游提供了真实配图 src，请在对应章节使用 ![配图说明](src) 原样插入）：\n${detailHint}\n\n文档标题：${item.title}\n输入：\n${fullInput}`;

    const artifactModel = asString(node.config.model).trim() || undefined;
    finalContent = await deps.runLlmPrompt(
      modalityPrompt,
      upstream.imagePaths.length > 0 ? upstream.imagePaths.slice(0, 6) : undefined,
      {
        ...(artifactModel ? { model: artifactModel } : {}),
        ...(run.agentId ? { agentId: run.agentId } : {}),
        maxTokens: modality === "webpage" || modality === "slides" ? 12000 : 4096,
        signal,
      },
    );
    if (modality === "webpage" || modality === "slides") {
      finalContent = stripCodeFences(finalContent);
    }
  }

  let savedPath: string | undefined;
  let savedAssetId: string | undefined;
  let savedCardId: string | undefined;

  if (deliverToCanvas && deps.saveArtifactToCanvas) {
    const skipCanvas = Boolean(run.skipCanvasDelivery) || shouldSkipCanvasDelivery(run.id);
    const saved = await deps.saveArtifactToCanvas({
      agentId: run.agentId || "default",
      ...(run.projectId ? { projectId: run.projectId } : {}),
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: node.id,
      batchIndex,
      title: item.title,
      content: finalContent,
      kind: modality,
      deliverToCanvas: !skipCanvas,
      signal,
    });
    savedPath = saved.path;
    savedAssetId = saved.assetId;
    savedCardId = saved.cardId;
  }

  const outItem: LoomWorkflowArtifactOutputItem = {
    title: item.title,
    kind: modality,
    ...(item.placement ? { placement: item.placement } : {}),
    ...(item.caption ? { caption: item.caption } : {}),
    ...(savedPath ? { outputPath: savedPath } : {}),
    ...(savedCardId ? { outputCanvasCardId: savedCardId } : {}),
    ...(savedAssetId ? { assetId: savedAssetId } : {}),
  };

  return {
    item: outItem,
    text: finalContent,
    ...(savedAssetId ? { assetId: savedAssetId } : {}),
    ...(savedCardId ? { cardId: savedCardId } : {}),
  };
}

export async function executeArtifactNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const { node, workflow, run, stepRuns, upstream, startedAt, locale, signal } = ctx;

  const explicitKind = asString(node.config.kind);
  const rawKind =
    explicitKind ||
    (node.kind === "media" ? (node.config.surface === "video" ? "video" : "image") : "document");
  const modality: LoomWorkflowArtifactModality =
    rawKind === "image" ||
    rawKind === "video" ||
    rawKind === "whiteboard" ||
    rawKind === "webpage" ||
    rawKind === "slides"
      ? rawKind
      : "document";
  const title =
    asString(node.config.title).trim() ||
    node.title ||
    pickLoomText(locale, "工作流产物", "Workflow Artifact");
  const deliverToCanvas = node.config.deliverToCanvas !== false;
  const rerunFeedback =
    stepRuns[node.id]?.status === "running" && stepRuns[node.id]?.outputText?.trim()
      ? stepRuns[node.id]!.outputText!.trim()
      : "";
  const tpl = asString(node.config.prompt).trim() || asString(node.config.requirements).trim();
  const fallbackInput = upstream.text || run.triggerInput || "";
  const resolvedTpl = tpl ? resolveWorkflowTemplate(tpl, workflow, stepRuns, fallbackInput) : "";
  const baseComposedInput = resolvedTpl
    ? tpl.includes("{{input}}") || tpl.includes("{{prev}}")
      ? resolvedTpl
      : [resolvedTpl, upstream.text].filter(Boolean).join("\n\n")
    : fallbackInput || `产出：${title}`;
  const composedInput = rerunFeedback
    ? `${rerunFeedback}\n\n${baseComposedInput}`
    : baseComposedInput;

  const batch = normalizeWorkflowArtifactBatchConfig(node.config, modality);
  const isBatchMode =
    batch.countMode === "auto" || (batch.countMode === "fixed" && batch.count > 1);

  const plannedItems: PlannedArtifactItem[] = isBatchMode
    ? await planArtifactBatch({
        ctx,
        modality,
        baseTitle: title,
        composedInput,
        countMode: batch.countMode === "auto" ? "auto" : "fixed",
        count: batch.count,
        maxCount: batch.maxCount,
      })
    : [{ title, prompt: composedInput }];

  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }

  const concurrency = modality === "video" ? 2 : 3;
  const hasExplicitPrompt = Boolean(tpl);
  const isBatch = plannedItems.length > 1;
  const useCanonicalPipeline =
    typeof ctx.deps.generateCanonicalArtifact === "function" &&
    (modality !== "document" || hasExplicitPrompt || isBatch || upstream.generatedMedia.length > 0);

  const results = await runWithConcurrency(plannedItems, concurrency, signal, (item, idx) =>
    useCanonicalPipeline
      ? executeCanonicalArtifactItem({
          ctx,
          modality,
          item,
          batchIndex: idx,
          deliverToCanvas,
        })
      : modality === "image" || modality === "video"
        ? executeSingleMediaArtifact({
            ctx,
            modality,
            item,
            batchIndex: idx,
            deliverToCanvas,
          })
        : executeSingleTextualArtifact({
            ctx,
            modality,
            item,
            batchIndex: idx,
            deliverToCanvas,
            hasExplicitPrompt,
            isBatch,
          }),
  );

  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }

  const completed = results.filter((r): r is SingleArtifactExecResult => Boolean(r));
  const first = completed[0];
  const outputItems = completed.map((r) => r.item);
  const outputImagePaths = completed
    .map((r) => (modality === "image" ? r.imagePath : undefined))
    .filter((p): p is string => Boolean(p));
  const outputImageUrls = completed.map((r) => r.imageUrl).filter((u): u is string => Boolean(u));
  const outputCanvasCardIds = completed
    .map((r) => r.cardId)
    .filter((id): id is string => Boolean(id));
  const outAssetIds = Array.from(
    new Set([
      ...upstream.assetIds,
      ...completed.map((r) => r.assetId).filter((id): id is string => Boolean(id)),
    ]),
  );

  const outputText =
    completed.length <= 1
      ? (first?.text ?? "")
      : [
          pickLoomText(
            locale,
            `已批量生成 ${completed.length} 份「${title}」：`,
            `Generated ${completed.length} "${title}" outputs:`,
          ),
          ...outputItems.map((item, idx) => {
            const loc = item.placement ? `（${item.placement}）` : "";
            const ref = item.outputImageUrl || item.outputPath || "";
            return `${idx + 1}. ${item.title}${loc}${ref ? ` — ${ref}` : ""}`;
          }),
        ].join("\n");

  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText,
    ...(first?.item.outputPath ? { outputPath: first.item.outputPath } : {}),
    ...(first?.cardId ? { outputCanvasCardId: first.cardId } : {}),
    ...(outputCanvasCardIds.length > 0 ? { outputCanvasCardIds } : {}),
    ...(first?.imageUrl ? { outputImageUrl: first.imageUrl } : {}),
    ...(outputImageUrls.length > 0 ? { outputImageUrls } : {}),
    ...(outputImagePaths.length > 0 ? { outputImagePaths } : {}),
    ...(outputItems.length > 0 ? { outputItems } : {}),
    ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
  };
}
