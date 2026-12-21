import type { LoomWorkflowStepRun } from "@designpod/canvas-contracts/workflow-graph";
import { pickLoomText } from "../../../locale-utils.js";
import { asString, resolveWorkflowTemplate, stripCodeFences } from "../graph-utils.js";
import type { LoomWorkflowArtifactModality, WorkflowNodeExecutionContext } from "../types.js";

export async function executeArtifactNode(
  ctx: WorkflowNodeExecutionContext,
): Promise<LoomWorkflowStepRun> {
  const {
    deps,
    node,
    workflow,
    run,
    stepRuns,
    upstream,
    startedAt,
    locale,
    signal,
    shouldSkipCanvasDelivery,
  } = ctx;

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

  if (modality === "image" || modality === "video") {
    let mediaOutputPath: string | undefined;
    let mediaPreviewUrl: string | undefined;
    let mediaText = pickLoomText(
      locale,
      `媒体提示词已就绪：\n${composedInput}`,
      `Media prompt ready:\n${composedInput}`,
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
        ? `${composedInput}\n\n[Background requirement: isolated subject on a clean transparent background (PNG alpha cutout, no backdrop).]`
        : composedInput;
      const mediaRes = await deps.generateMedia({
        agentId: run.agentId || "default",
        surface: modality,
        prompt: mediaPrompt,
        ...(asString(node.config.aspect) ? { aspect: asString(node.config.aspect) } : {}),
        ...(asString(node.config.model) ? { model: asString(node.config.model) } : {}),
        ...(asString(node.config.resolution)
          ? { resolution: asString(node.config.resolution) }
          : {}),
        ...(durationNum ? { length: durationNum } : {}),
        ...(asString(node.config.background)
          ? { background: asString(node.config.background) }
          : {}),
        ...(upstream.imagePaths.length > 0 ? { images: upstream.imagePaths } : {}),
        ...(run.projectId ? { projectId: run.projectId } : {}),
        signal,
      });
      if (signal.aborted) {
        return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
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

    if (deliverToCanvas && deps.saveArtifactToCanvas && mediaOutputPath) {
      const skipCanvas = Boolean(run.skipCanvasDelivery) || shouldSkipCanvasDelivery(run.id);
      const saved = await deps.saveArtifactToCanvas({
        agentId: run.agentId || "default",
        ...(run.projectId ? { projectId: run.projectId } : {}),
        workflowId: run.workflowId,
        runId: run.id,
        nodeId: node.id,
        title,
        content: mediaText,
        imagePath: mediaOutputPath,
        kind: modality,
        deliverToCanvas: !skipCanvas,
        signal,
      });
      if (signal.aborted) {
        return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
      }
      const outAssetIds = saved.assetId
        ? Array.from(new Set([...upstream.assetIds, saved.assetId]))
        : upstream.assetIds;
      return {
        nodeId: node.id,
        status: "succeeded",
        startedAt,
        finishedAt: Date.now(),
        outputText: mediaText,
        outputPath: saved.path || mediaOutputPath,
        ...(saved.cardId ? { outputCanvasCardId: saved.cardId } : {}),
        ...(mediaPreviewUrl ? { outputImageUrl: mediaPreviewUrl } : {}),
        ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
      };
    }

    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      outputText: mediaText,
      ...(mediaOutputPath ? { outputPath: mediaOutputPath } : {}),
      ...(mediaPreviewUrl ? { outputImageUrl: mediaPreviewUrl } : {}),
      ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
    };
  }

  let finalContent = composedInput;
  if (tpl || modality !== "document") {
    const detailLevel = asString(node.config.detailLevel, "standard");
    const detailHint =
      detailLevel === "compact"
        ? "篇幅精简：提炼重点清单，结构紧凑。"
        : detailLevel === "detailed"
          ? "篇幅详细：充分展开细节、案例与结构化段落。"
          : "篇幅标准：结构完整、层次清晰。";
    const modalityPrompt =
      modality === "webpage"
        ? `请生成一个完整、可直接渲染的单文件 HTML 互动网页（从 <!DOCTYPE html> 到 </html> 完整闭合，CSS 保持精炼紧凑，确保 body 内容与交互模块完整呈现），直接输出 HTML 代码，不要包裹解释文字：\n${detailHint}\n\n标题：${title}\n需求与上游内容：\n${composedInput}`
        : modality === "whiteboard"
          ? `请生成清晰的白板思维导图 / 推演结构（使用 Markdown 层级大纲与分组）：\n${detailHint}\n\n主题：${title}\n输入：\n${composedInput}`
          : modality === "slides"
            ? `请生成结构化的演示文稿（按「第 X 页：标题 / 核心观点 / 视觉建议」分段输出）：\n${detailHint}\n\n汇报主题：${title}\n输入：\n${composedInput}`
            : `请整理并撰写一份完整清晰的 Markdown 文档：\n${detailHint}\n\n文档标题：${title}\n输入：\n${composedInput}`;
    const artifactModel = asString(node.config.model).trim() || undefined;
    finalContent = await deps.runLlmPrompt(
      modalityPrompt,
      upstream.imagePaths.length > 0 ? upstream.imagePaths : undefined,
      {
        ...(artifactModel ? { model: artifactModel } : {}),
        ...(run.agentId ? { agentId: run.agentId } : {}),
        maxTokens: modality === "webpage" || modality === "slides" ? 12000 : 4096,
        signal,
      },
    );
    if (signal.aborted) {
      return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
    }
    if (modality === "webpage") {
      finalContent = stripCodeFences(finalContent);
    }
  }

  if (!deliverToCanvas || !deps.saveArtifactToCanvas) {
    return {
      nodeId: node.id,
      status: "succeeded",
      startedAt,
      finishedAt: Date.now(),
      outputText: finalContent,
      ...(upstream.assetIds.length > 0 ? { outputAssetIds: upstream.assetIds } : {}),
    };
  }

  const skipCanvas = Boolean(run.skipCanvasDelivery) || shouldSkipCanvasDelivery(run.id);
  const saved = await deps.saveArtifactToCanvas({
    agentId: run.agentId || "default",
    ...(run.projectId ? { projectId: run.projectId } : {}),
    workflowId: run.workflowId,
    runId: run.id,
    nodeId: node.id,
    title,
    content: finalContent,
    kind: modality,
    deliverToCanvas: !skipCanvas,
    signal,
  });
  if (signal.aborted) {
    return { nodeId: node.id, status: "cancelled", startedAt, finishedAt: Date.now() };
  }
  const outAssetIds = saved.assetId
    ? Array.from(new Set([...upstream.assetIds, saved.assetId]))
    : upstream.assetIds;
  return {
    nodeId: node.id,
    status: "succeeded",
    startedAt,
    finishedAt: Date.now(),
    outputText: finalContent,
    ...(saved.path ? { outputPath: saved.path } : {}),
    ...(saved.cardId ? { outputCanvasCardId: saved.cardId } : {}),
    ...(outAssetIds.length > 0 ? { outputAssetIds: outAssetIds } : {}),
  };
}
