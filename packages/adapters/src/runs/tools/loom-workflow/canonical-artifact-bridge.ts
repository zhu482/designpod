import { randomUUID } from "node:crypto";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { normalizeDiagramSpec } from "@designpod/core/diagram";
import { pickLoomText } from "@designpod/studio-engine";
import type {
  LoomWorkflowCanonicalArtifactInput,
  LoomWorkflowCanonicalArtifactResult,
} from "@designpod/studio-engine/workflows/workflow-runner";
import { runOneShotModelPrompt } from "../../../models/model-oneshot.js";
import { resolveRuntimeModel } from "../../../runtime/pi/pi-runtime-models.js";
import type { RunContext } from "../../assembly/run-context.js";
import type { ToolCall, ToolHandler } from "../run-tool-gate.js";
import { loomGenerateMedia } from "../run-tools-loom.js";
import { loomGenerateArtifact } from "../run-tools-loom-artifact.js";
import {
  getLoomServices,
  resolveTargetProjectId,
  sanitizeSegment,
} from "../run-tools-loom-shared.js";
import { loomWhiteboard } from "../run-tools-loom-whiteboard.js";

export interface WorkflowCanonicalArtifactBridgeHost {
  readonly dataDir: string;
  readonly spaceId: string;
  readonly runtime?: AgentRuntime | undefined;
  readonly resolveUserId: () => Promise<string | undefined>;
  readonly resolveRunModel: (input: {
    userId: string;
    spaceId: string;
    botId?: string | undefined;
    requestedModel?: string | undefined;
  }) => Promise<AgentRunModel>;
  readonly getLocale?: (() => string | null | undefined) | undefined;
  readonly shutdownSignal?: AbortSignal | undefined;
  readonly existingRunContext?: RunContext | undefined;
}

function findBoundDesignSystemIdOnCanvas(canvasState: unknown): string | undefined {
  if (!canvasState || typeof canvasState !== "object") return undefined;
  const basicNodes = (canvasState as Record<string, unknown>).workbenchBasicNodes;
  if (!Array.isArray(basicNodes)) return undefined;
  for (const raw of basicNodes) {
    if (!raw || typeof raw !== "object") continue;
    const node = raw as Record<string, unknown>;
    if (node.kind !== "design-system") continue;
    const explicitId = asTrimmedString(node.designSystemId);
    if (explicitId) return explicitId;
    const nodeId = asTrimmedString(node.id);
    if (nodeId) return nodeId;
  }
  return undefined;
}

function asTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function detailLevelDirective(detailLevel: string | undefined): string {
  switch (detailLevel) {
    case "compact":
      return "篇幅精简：提炼核心重点与结构化要点，避免冗余展开。";
    case "detailed":
      return "篇幅详细：充分展开细节、案例、数据支撑与完整结构。";
    default:
      return "";
  }
}

function buildWorkflowToolRunContext(input: {
  host: WorkflowCanonicalArtifactBridgeHost;
  userId: string;
  agentId: string;
  runId: string;
  prompt: string;
  runModel: AgentRunModel;
  signal?: AbortSignal | undefined;
}): RunContext {
  const { host, userId, agentId, runId, prompt, runModel, signal } = input;
  const modelSeesImages = (() => {
    try {
      if (runModel.acceptsImages === false) return false;
      const { model } = resolveRuntimeModel(runModel);
      return Boolean(model?.input.includes("image"));
    } catch {
      return false;
    }
  })();
  const existing = host.existingRunContext;
  const mergedSignal =
    signal && host.shutdownSignal
      ? AbortSignal.any([signal, host.shutdownSignal])
      : (signal ?? host.shutdownSignal);

  if (existing) {
    return {
      ...existing,
      bot: {
        ...existing.bot,
        id: agentId || existing.bot.id,
      },
      run: {
        ...existing.run,
        id: runId || existing.run.id,
        userId: userId || existing.run.userId,
        spaceId: host.spaceId || existing.run.spaceId,
      },
      task: {
        ...existing.task,
        prompt,
      },
      runModel,
      computer: {
        ...existing.computer,
        modelSeesImages,
      },
      context: {
        ...existing.context,
        userId: userId || existing.context?.userId || existing.run.userId,
        traceId: runId || existing.context?.traceId,
        ...(mergedSignal ? { signal: mergedSignal } : {}),
      },
      deps: {
        ...existing.deps,
        dataDir: host.dataDir,
        ...(host.runtime ? { runtime: host.runtime } : {}),
        ...(mergedSignal ? { shutdownSignal: mergedSignal } : {}),
      },
    } as RunContext;
  }

  return {
    runId,
    workerId: "workflow-canonical-bridge",
    fence: 0,
    scripted: true,
    bot: { id: agentId || "default" },
    run: {
      id: runId,
      spaceId: host.spaceId,
      userId,
      trigger: "manual",
    },
    thread: {
      id: "",
      groupId: null,
    },
    task: {
      prompt,
    },
    runModel,
    computer: {
      modelSeesImages,
    },
    context: {
      userId,
      traceId: runId,
      ...(mergedSignal ? { signal: mergedSignal } : {}),
    },
    state: {},
    deps: {
      dataDir: host.dataDir,
      runtime: host.runtime,
      ...(mergedSignal ? { shutdownSignal: mergedSignal } : {}),
    },
  } as unknown as RunContext;
}

async function invokeCanonicalTool(
  handler: ToolHandler,
  ctx: RunContext,
  name: string,
  args: Record<string, unknown>,
  executionId = `wf-canon-${randomUUID().slice(0, 10)}`,
): Promise<Record<string, unknown>> {
  let finished: unknown;
  const call: ToolCall = {
    name,
    args,
    executionId,
    observer: undefined,
    connectorCall: {
      provider: "loom",
      operation: name,
      target: executionId,
    } as unknown as ToolCall["connectorCall"],
    effectKey: executionId,
    applied: undefined,
    nextApprovedTool: undefined,
    bypassApproval: true,
    spend: undefined,
    claimedEffect: false,
    persistEffectResult: async () => true,
    finish: async (result) => {
      finished = result;
      return result;
    },
    claimOrReturn: async () => undefined,
  };
  const ret = await handler(ctx, call);
  const payload = finished !== undefined ? finished : ret;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Canonical tool "${name}" returned an invalid payload.`);
  }
  const rec = payload as Record<string, unknown>;
  if (typeof rec.error === "string" && rec.error.trim()) {
    throw Object.assign(new Error(rec.error.trim()), {
      code: rec.code,
      ...(typeof rec.cardId === "string" && rec.cardId.trim() ? { cardId: rec.cardId.trim() } : {}),
    });
  }
  return rec;
}

function parseJsonObjectLoose(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function buildFallbackMindmapArgs(title: string, rawContent: string): Record<string, unknown> {
  const lines = rawContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const branches: Array<{ label: string; children: Array<{ label: string }> }> = [];
  let current: { label: string; children: Array<{ label: string }> } | null = null;
  for (const line of lines) {
    if (line.startsWith("#")) {
      const label = line.replace(/^#+\s*/, "").trim();
      if (!label) continue;
      current = { label: label.slice(0, 48), children: [] };
      branches.push(current);
      if (branches.length >= 8) break;
    } else if (/^[-*•\d.]+\s+/.test(line)) {
      const text = line.replace(/^[-*•\d.]+\s+/, "").trim();
      if (!text) continue;
      if (!current) {
        current = { label: "核心要点", children: [] };
        branches.push(current);
      }
      if (current.children.length < 6) {
        current.children.push({ label: text.slice(0, 64) });
      }
    }
  }
  if (branches.length === 0) {
    branches.push({
      label: "核心内容",
      children: [{ label: (rawContent.trim() || title).slice(0, 64) }],
    });
  }
  return {
    mindmap: {
      root: {
        label: title.slice(0, 48),
        children: branches,
      },
    },
    markdown: rawContent,
  };
}

async function structureWhiteboardDrawArgs(input: {
  title: string;
  prompt: string;
  detailLevel?: string | undefined;
  runModel: AgentRunModel;
  runtime?: AgentRuntime | undefined;
  scope: { userId: string; spaceId: string; botId?: string | undefined };
  signal?: AbortSignal | undefined;
}): Promise<Record<string, unknown>> {
  const detailHint = detailLevelDirective(input.detailLevel);
  const structuringPrompt = [
    "请把以下需求/上游内容整理成一个结构清晰的白板图表 JSON（严格只输出 JSON，不要解释文字）。",
    "优先根据内容形态在以下三种格式中选最合适的一种：",
    '1. 流程/架构图：{"diagram":{"type":"architecture"|"flow","title":"标题","direction":"LR"|"TD","groups":[{"id":"g1","title":"分组"}],"nodes":[{"id":"n1","label":"简短标题","note":"一句要点","group":"g1"}],"edges":[{"from":"n1","to":"n2","label":"关系"}]}}',
    '2. 思维导图/层级拆解：{"diagram":{"type":"tree","title":"标题","root":{"label":"中心主题","children":[{"label":"分支","children":[{"label":"要点"}]}]}}}',
    "要求：节点文案简短大白话（每个 label ≤ 16字），连线清晰，总节点数 5~16 个。",
    detailHint,
    `标题：${input.title}`,
    "内容：",
    input.prompt.slice(0, 8000),
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const raw = await runOneShotModelPrompt(input.runModel, {
      prompt: structuringPrompt,
      ...(input.runtime ? { runtime: input.runtime } : {}),
      scope: input.scope,
      maxTokens: 2400,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const parsed = parseJsonObjectLoose(raw);
    if (parsed) {
      const candidateDiagram = parsed.diagram ?? parsed;
      const spec = normalizeDiagramSpec(candidateDiagram);
      if (spec) {
        return {
          diagram: spec,
          markdown: input.prompt,
        };
      }
      if (parsed.mindmap && typeof parsed.mindmap === "object") {
        return {
          mindmap: parsed.mindmap,
          markdown: input.prompt,
        };
      }
    }
  } catch (err) {
    if (input.signal?.aborted) throw err;
  }

  return buildFallbackMindmapArgs(input.title, input.prompt);
}

/**
 * Single-source canonical artifact bridge for workflows.
 *
 * Delegates every workflow artifact modality directly to the exact same tool entrypoints
 * used by Main Chat (`loomGenerateArtifact`, `loomGenerateMedia`, `loomWhiteboard`) so
 * DesignPod's DESIGN.md, Personal Asset Library recall, Public Inspiration search,
 * poster director/QA, L1–L5 webpage & PPT pipelines, and rendered DOM visual audit stay
 * 100% unified with zero duplicated pipelines.
 */
export function createWorkflowCanonicalArtifactBridge(
  host: WorkflowCanonicalArtifactBridgeHost,
): (input: LoomWorkflowCanonicalArtifactInput) => Promise<LoomWorkflowCanonicalArtifactResult> {
  return async (input) => {
    const locale = host.getLocale?.();
    const userId = await host.resolveUserId();
    if (!userId) {
      throw new Error(
        pickLoomText(
          locale,
          "未找到当前工作区操作者，无法调用主产线生成产物。",
          "Unable to resolve workspace user for canonical artifact generation.",
        ),
      );
    }

    const cleanAgent = sanitizeSegment(input.agentId) ?? "default";
    const botId =
      cleanAgent !== "default" && !cleanAgent.startsWith("group-") ? cleanAgent : undefined;
    const isMediaModality = input.modality === "image" || input.modality === "video";
    const runModel = await host.resolveRunModel({
      userId,
      spaceId: host.spaceId,
      ...(botId ? { botId } : {}),
      // Media nodes store image/video model IDs in `input.model`, not text LLM IDs.
      ...(!isMediaModality && input.model ? { requestedModel: input.model } : {}),
    });

    const toolCtx = buildWorkflowToolRunContext({
      host,
      userId,
      agentId: cleanAgent,
      runId: input.runId,
      prompt: input.prompt,
      runModel,
      signal: input.signal,
    });

    const services = getLoomServices(host.dataDir);
    const spaceKey = sanitizeSegment(host.spaceId) ?? "default";
    const scopedKey = `${spaceKey}::${cleanAgent}`;
    const referenceStrategy = input.referenceStrategy ?? "auto";

    if (input.modality === "image" || input.modality === "video") {
      let effectiveDesignSystemId = input.designSystemId;
      if (input.modality === "image" && !effectiveDesignSystemId && referenceStrategy !== "off") {
        try {
          const targetProjectId = await resolveTargetProjectId(
            services.canvasStore,
            scopedKey,
            input.projectId,
          );
          const canvasSnap = await services.canvasStore
            .getCanvasState(scopedKey, targetProjectId)
            .catch(() => null);
          const boundDsId = findBoundDesignSystemIdOnCanvas(canvasSnap?.state);
          if (boundDsId) {
            effectiveDesignSystemId = boundDsId;
          }
        } catch {
          // Non-blocking: proceed cleanly without bound design system.
        }
      }

      const invocation = JSON.stringify([
        input.workflowId,
        input.runId,
        input.nodeId,
        input.loopCount ?? 0,
        input.batchIndex,
      ]);
      const buildMediaArgs = (
        includeModel: boolean,
        fallbackCardId?: string,
      ): Record<string, unknown> => {
        const effectiveCardId = fallbackCardId ?? input.mappedCanvasCardId;
        return {
          action: "generate",
          kind: input.modality,
          title: input.title,
          prompt: input.prompt,
          ...(input.aspect ? { aspect_ratio: input.aspect } : {}),
          ...(includeModel && input.model ? { model_id: input.model } : {}),
          ...(input.resolution ? { resolution: input.resolution } : {}),
          ...(typeof input.length === "number" ? { length: input.length } : {}),
          ...(input.modality === "image" && input.background === "transparent"
            ? { operation: "cutout" }
            : {}),
          ...(effectiveDesignSystemId ? { design_system_id: effectiveDesignSystemId } : {}),
          ...(input.upstreamImagePaths && input.upstreamImagePaths.length > 0
            ? { reference_images: [...input.upstreamImagePaths] }
            : {}),
          ...(input.projectId ? { project_id: input.projectId } : {}),
          ...(input.deliverToCanvas && effectiveCardId ? { card_id: effectiveCardId } : {}),
          reference_strategy: referenceStrategy,
          place_on_canvas: input.deliverToCanvas,
          wait: true,
          wait_timeout_ms: 240_000,
        };
      };

      let mediaResult: Record<string, unknown>;
      try {
        mediaResult = await invokeCanonicalTool(
          loomGenerateMedia,
          toolCtx,
          "loom_media",
          buildMediaArgs(true),
          invocation,
        );
      } catch (err) {
        if (
          !input.model ||
          input.signal?.aborted ||
          !(err instanceof Error && "code" in err && err.code === "MEDIA_MODEL_REMOVED")
        )
          throw err;
        // Reuse the placeholder card created on the first attempt so retrying with the default
        // model never leaves a duplicate failed orphan card behind on the canvas.
        const priorCardId =
          "cardId" in err && typeof err.cardId === "string" && err.cardId.trim()
            ? err.cardId.trim()
            : undefined;
        mediaResult = await invokeCanonicalTool(
          loomGenerateMedia,
          toolCtx,
          "loom_media",
          buildMediaArgs(false, priorCardId),
          invocation,
        );
      }

      let outputPath = asTrimmedString(mediaResult.path);
      const taskRec =
        mediaResult.task && typeof mediaResult.task === "object"
          ? (mediaResult.task as Record<string, unknown>)
          : undefined;
      if (!outputPath && mediaResult.pending === true && typeof taskRec?.taskId === "string") {
        const waited = await services.mediaService.waitForTask(taskRec.taskId, 240_000);
        if (
          waited.status === "failed" ||
          waited.status === "interrupted" ||
          waited.status === "cancelled"
        ) {
          throw new Error(
            waited.error || pickLoomText(locale, "媒体生成失败", "Media generation failed"),
          );
        }
        outputPath = asTrimmedString(waited.file?.name);
      }

      const canvasCardRec =
        mediaResult.canvasCard && typeof mediaResult.canvasCard === "object"
          ? (mediaResult.canvasCard as Record<string, unknown>)
          : undefined;
      const cardId = asTrimmedString(canvasCardRec?.nodeId);
      const previewUrl = outputPath
        ? `/api/loom/files/agent/${encodeURIComponent(cleanAgent)}/${outputPath
            .split("/")
            .map((seg) => encodeURIComponent(seg))
            .join("/")}`
        : undefined;
      const text = outputPath
        ? pickLoomText(locale, `已生成产物：${outputPath}`, `Generated artifact: ${outputPath}`)
        : pickLoomText(locale, "媒体生成任务已完成", "Media generation completed");

      return {
        text,
        ...(outputPath ? { outputPath } : {}),
        ...(previewUrl ? { previewUrl } : {}),
        ...(cardId ? { cardId } : {}),
      };
    }

    if (input.modality === "whiteboard") {
      const drawArgs = await structureWhiteboardDrawArgs({
        title: input.title,
        prompt: input.prompt,
        detailLevel: input.detailLevel,
        runModel,
        runtime: host.runtime,
        scope: { userId, spaceId: host.spaceId, ...(botId ? { botId } : {}) },
        signal: input.signal,
      });
      const wbResult = await invokeCanonicalTool(loomWhiteboard, toolCtx, "loom_whiteboard", {
        action: "draw",
        title: input.title,
        ...(input.projectId ? { project_id: input.projectId } : {}),
        ...(input.deliverToCanvas && input.mappedCanvasCardId
          ? { card_id: input.mappedCanvasCardId }
          : {}),
        place_on_canvas: input.deliverToCanvas,
        replace_board: true,
        ...drawArgs,
      });
      const outputPath = asTrimmedString(wbResult.filePath);
      const cardId = asTrimmedString(wbResult.cardId);
      const nodeCount = typeof wbResult.nodeCount === "number" ? wbResult.nodeCount : undefined;
      const text = pickLoomText(
        locale,
        `已通过白板引擎生成「${input.title}」${nodeCount ? `（共 ${nodeCount} 个节点）` : ""}`,
        `Generated whiteboard "${input.title}"${nodeCount ? ` (${nodeCount} nodes)` : ""}`,
      );
      return {
        text,
        ...(outputPath ? { outputPath } : {}),
        ...(cardId ? { cardId } : {}),
      };
    }

    // Webpage, Presentation (Slides), and Document — all delegate 100% to `loomGenerateArtifact`.
    const format = input.modality === "slides" ? "presentation" : input.modality;
    const detailHint = detailLevelDirective(input.detailLevel);
    const fullPrompt = detailHint ? `${detailHint}\n\n${input.prompt}` : input.prompt;
    const artifactResult = await invokeCanonicalTool(
      loomGenerateArtifact,
      toolCtx,
      "loom_generate_artifact",
      {
        format,
        title: input.title,
        prompt: fullPrompt,
        ...(format === "presentation" && input.slideCount ? { slides: input.slideCount } : {}),
        ...(input.designSystemId ? { design_system_id: input.designSystemId } : {}),
        ...(input.projectId ? { project_id: input.projectId } : {}),
        ...(input.deliverToCanvas && input.mappedCanvasCardId
          ? { card_id: input.mappedCanvasCardId }
          : {}),
        reference_strategy: referenceStrategy,
        place_on_canvas: input.deliverToCanvas,
        wait: true,
      },
    );

    const outputPath = asTrimmedString(artifactResult.filePath);
    const cardId = input.deliverToCanvas ? asTrimmedString(artifactResult.nodeId) : undefined;
    const matchedDsRec =
      artifactResult.matchedDesignSystem && typeof artifactResult.matchedDesignSystem === "object"
        ? (artifactResult.matchedDesignSystem as Record<string, unknown>)
        : undefined;
    const matchedDesignSystemName = asTrimmedString(matchedDsRec?.name);

    let text = "";
    if (format === "document" && outputPath) {
      try {
        const readBack = await services.canvasStore.readTextFile(scopedKey, outputPath);
        text = readBack.content;
      } catch {
        // Non-blocking fallback below.
      }
    }
    if (!text) {
      const dsNote = matchedDesignSystemName
        ? pickLoomText(
            locale,
            `（已套用「${matchedDesignSystemName}」设计规范）`,
            ` (styled with "${matchedDesignSystemName}")`,
          )
        : "";
      const kindLabel =
        format === "presentation"
          ? pickLoomText(locale, "演示文稿", "slides")
          : format === "webpage"
            ? pickLoomText(locale, "网页", "webpage")
            : pickLoomText(locale, "文档", "document");
      text = pickLoomText(
        locale,
        `已生成${kindLabel}「${input.title}」${dsNote}，可在画布查看。`,
        `Generated ${kindLabel} "${input.title}"${dsNote}. Open on canvas to view.`,
      );
    }

    return {
      text,
      ...(outputPath ? { outputPath } : {}),
      ...(cardId ? { cardId } : {}),
      ...(matchedDesignSystemName ? { matchedDesignSystemName } : {}),
    };
  };
}
