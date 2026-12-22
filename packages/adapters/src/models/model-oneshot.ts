import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { normalizeRunError } from "@designpod/core";
import { getLogger } from "@designpod/logging";
import type {
  Api,
  Context,
  ImageContent,
  Model,
  ModelThinkingLevel,
  TextContent,
} from "@earendil-works/pi-ai";
import { clampThinkingLevel } from "@earendil-works/pi-ai";
import { isLocalCliProvider } from "../cli-models/agent-clis.js";
import { withChatCompletionsCompatibility } from "../runtime/chat-completions-compat.js";
import {
  effectiveOutputReserve,
  operatorMaxTokens,
  REASONING_MODEL_MAX_TOKENS,
  resolveCompletionMaxTokens,
} from "../runtime/pi/pi-runtime-limits.js";
import { resolveRuntimeModel, thinkingLevelFor } from "../runtime/pi/pi-runtime-models.js";
import { reliableModelStream } from "../runtime/pi/stream/pi-runtime-stream.js";
import { withCloudflareAuth } from "./endpoints/cloudflare-ai-gateway.js";

const DEFAULT_ONESHOT_IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_ONESHOT_MAX_TOKENS = 1200;
const CLI_FAILURE_PREFIX = /^(?:I hit a problem:|Unknown model )/i;

/**
 * Reasoning models bill thinking tokens against `maxTokens`, so a modest caller
 * hint like 1200 or 4096 can be completely consumed by reasoning before a single
 * visible text token is emitted. Ensure reasoning models always receive at least
 * `REASONING_MODEL_MAX_TOKENS` (still bounded by connection/model/context caps
 * inside `resolveCompletionMaxTokens`).
 */
export function resolveOneShotMaxTokens(
  model: Pick<Model<Api>, "reasoning">,
  requestedMaxTokens: number | undefined,
): number {
  const base =
    typeof requestedMaxTokens === "number" && requestedMaxTokens >= 1
      ? requestedMaxTokens
      : DEFAULT_ONESHOT_MAX_TOKENS;
  return model.reasoning ? Math.max(base, REASONING_MODEL_MAX_TOKENS) : base;
}

/**
 * Mirrors `lengthRecovery` in `pi-runtime-fallback.ts` for one-shot completions:
 * when a model (including a live-discovered reasoning model whose static entry
 * has `reasoning: false`) hits `stopReason: "length"` with zero visible text,
 * escalate the output budget toward `REASONING_MODEL_MAX_TOKENS` (bounded by the
 * model's ceiling and context reserve) unless the user explicitly pinned `config.maxTokens`.
 */
export function resolveEmptyLengthRetryMaxTokens(
  model: Pick<Model<Api>, "maxTokens" | "contextWindow">,
  configuredMaxTokens: number | undefined,
  sentMaxTokens: number,
): number | undefined {
  if (typeof configuredMaxTokens === "number" && configuredMaxTokens >= 1) {
    return undefined;
  }
  const modelCeiling =
    typeof model.maxTokens === "number" && model.maxTokens >= 1
      ? model.maxTokens
      : REASONING_MODEL_MAX_TOKENS;
  const target = Math.min(modelCeiling, Math.max(sentMaxTokens * 4, REASONING_MODEL_MAX_TOKENS));
  const bounded =
    typeof model.contextWindow === "number" && model.contextWindow >= 1
      ? effectiveOutputReserve(model.contextWindow, target)
      : target;
  return bounded > sentMaxTokens ? bounded : undefined;
}

export type OneShotModelErrorCode = "model_not_configured" | "vision_unsupported";

export class OneShotModelError extends Error {
  readonly code: OneShotModelErrorCode;

  constructor(code: OneShotModelErrorCode, message: string) {
    super(message);
    this.name = "OneShotModelError";
    this.code = code;
  }
}

export interface IdleWatchdog {
  readonly signal: AbortSignal;
  readonly touch: () => void;
  readonly stop: () => void;
}

/**
 * Activity-based idle watchdog: never kills a long-running generation while the
 * model or background media pipeline is actively producing events; only aborts
 * after `idleTimeoutMs` of complete silence (or when an external signal aborts).
 */
export function createIdleWatchdog(
  idleTimeoutMs: number,
  externalSignals: readonly (AbortSignal | undefined)[] = [],
): IdleWatchdog {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const reset = () => {
    if (controller.signal.aborted) return;
    if (timer) clearTimeout(timer);
    if (Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0) {
      timer = setTimeout(() => {
        controller.abort(new Error(`Generation idle for ${Math.round(idleTimeoutMs / 1000)}s`));
      }, idleTimeoutMs);
    }
  };
  const stop = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  reset();
  const activeSignals = [
    controller.signal,
    ...externalSignals.filter((s): s is AbortSignal => Boolean(s)),
  ];
  const signal = activeSignals.length === 1 ? activeSignals[0]! : AbortSignal.any(activeSignals);
  return { signal, touch: reset, stop };
}

export interface OneShotModelScope {
  userId: string;
  spaceId: string;
  botId?: string;
}

export interface OneShotModelPromptInput {
  prompt: string;
  imagePaths?: readonly string[];
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  runtime?: AgentRuntime;
  scope?: OneShotModelScope;
}

function imageMimeFromPath(filePath: string): AgentInputImage["mimeType"] {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/png";
}

async function runViaLocalCliRuntime(
  config: AgentRunModel,
  input: OneShotModelPromptInput,
  runtime: AgentRuntime,
  watchdog: IdleWatchdog,
): Promise<string> {
  const currentTurnImages: AgentInputImage[] = [];
  if (input.imagePaths?.length) {
    for (const imgPath of input.imagePaths) {
      const bytes = await readFile(imgPath);
      currentTurnImages.push({
        name: basename(imgPath) || "image.png",
        mimeType: imageMimeFromPath(imgPath),
        data: new Uint8Array(bytes),
      });
    }
  }

  const runId = randomUUID();
  const chunks: string[] = [];
  let doneText: string | undefined;

  for await (const event of runtime.run(
    {
      botId: input.scope?.botId ?? "oneshot",
      threadId: `oneshot:${runId}`,
      runId,
      usageOperationKind: "setup",
      prompt: input.prompt,
      instructions:
        "Follow the user prompt directly and return only the requested output without running unrelated workspace edits.",
      history: [],
      tools: [],
      model: { ...config, thinkingLevel: config.thinkingLevel ?? "off" },
      ...(currentTurnImages.length ? { currentTurnImages } : {}),
      allowSilentEmpty: true,
    },
    {
      operationId: `oneshot-${runId}`,
      traceId: `oneshot-${runId}`,
      ...(input.scope?.userId ? { userId: input.scope.userId } : {}),
      ...(input.scope?.spaceId ? { spaceId: input.scope.spaceId } : {}),
      signal: watchdog.signal,
    },
  )) {
    watchdog.touch();
    if (event.type === "text") {
      chunks.push(event.text);
    } else if (event.type === "done" && typeof event.text === "string") {
      doneText = event.text;
    }
  }

  const text = (doneText?.trim() ? doneText : chunks.join("")).trim();
  if (!text) {
    throw new Error("AI 模型未返回有效内容");
  }
  if (CLI_FAILURE_PREFIX.test(text)) {
    const failure = normalizeRunError(text);
    throw new Error(failure?.summary || text);
  }
  return text;
}

/**
 * Runs a single-turn text or multimodal (image + text) prompt against the resolved
 * runtime model (API key, OAuth, or local CLI runtime) and returns the assistant text output.
 */
export async function runOneShotModelPrompt(
  config: AgentRunModel,
  input: OneShotModelPromptInput,
): Promise<string> {
  if (config.provider === "scripted") {
    throw new OneShotModelError("model_not_configured", "请先在设置中连接可用默认模型。");
  }

  const idleTimeoutMs = input.timeoutMs ?? DEFAULT_ONESHOT_IDLE_TIMEOUT_MS;
  const watchdog = createIdleWatchdog(idleTimeoutMs, [input.signal]);

  try {
    if (isLocalCliProvider(config.provider)) {
      if (!input.runtime) {
        throw new Error("当前调用上下文缺少本地 CLI 运行时，无法使用所选默认模型。");
      }
      return await runViaLocalCliRuntime(config, input, input.runtime, watchdog);
    }

    const { models, model, apiKey, credentials } = resolveRuntimeModel(config);
    if (!model || (!apiKey && !credentials)) {
      throw new OneShotModelError(
        "model_not_configured",
        "请先在设置中连接可用模型后再使用 AI 自动总结。",
      );
    }

    const content: Array<TextContent | ImageContent> = [{ type: "text", text: input.prompt }];
    if (input.imagePaths?.length) {
      if (!model.input.includes("image")) {
        const label = model.name || model.id;
        throw new OneShotModelError(
          "vision_unsupported",
          `当前默认模型（${label}）不支持识图，请在设置中切换到支持视觉的多模态模型。`,
        );
      }
      for (const imgPath of input.imagePaths) {
        const bytes = await readFile(imgPath);
        content.push({
          type: "image",
          data: bytes.toString("base64"),
          mimeType: imageMimeFromPath(imgPath),
        });
      }
    }

    const context: Context = {
      messages: [
        {
          role: "user",
          content,
          timestamp: Date.now(),
        },
      ],
    };

    const effectiveApiKey = credentials?.accessToken ?? apiKey;
    const effectiveMaxTokens = resolveOneShotMaxTokens(model, input.maxTokens);
    const initialThinking: ModelThinkingLevel = model.reasoning
      ? thinkingLevelFor(model, config.thinkingLevel)
      : "off";

    const runAttempt = async (
      thinkingLevel: ModelThinkingLevel,
      optionsMaxTokens: number,
      configuredMaxTokens: number | undefined,
    ) => {
      const reasoning = thinkingLevel === "off" ? undefined : thinkingLevel;
      const sentMaxTokens = resolveCompletionMaxTokens(
        model.maxTokens,
        configuredMaxTokens,
        optionsMaxTokens,
        model.reasoning,
        model.contextWindow,
        operatorMaxTokens(model),
      );
      const stream = reliableModelStream(
        models,
        model,
        context,
        withChatCompletionsCompatibility(
          model,
          withCloudflareAuth(config, {
            ...(effectiveApiKey ? { apiKey: effectiveApiKey } : {}),
            ...(reasoning ? { reasoning } : {}),
            signal: watchdog.signal,
            maxRetries: 1,
            maxTokens: optionsMaxTokens,
          }) ?? {},
        ),
        configuredMaxTokens,
        () => credentials?.accessToken ?? apiKey,
      );

      for await (const _event of stream) {
        // Every streamed chunk/event extends the idle watchdog — no total duration cap.
        watchdog.touch();
      }

      const result = await stream.result();
      if (result.stopReason === "error") {
        const failure = result.errorMessage ? normalizeRunError(result.errorMessage) : null;
        throw new Error(failure?.summary || result.errorMessage || "AI 模型调用失败");
      }

      const text = result.content
        .filter((block): block is TextContent => block.type === "text")
        .map((block) => block.text)
        .join("\n")
        .trim();

      return { result, text, sentMaxTokens };
    };

    let attempt = await runAttempt(initialThinking, effectiveMaxTokens, config.maxTokens);

    // If a reasoning model (including a live-discovered model whose static entry
    // has `reasoning: false`) or a transient empty completion produced no visible text,
    // retry once with an escalated output budget (when truncated by length) and/or
    // lower reasoning effort so thinking tokens cannot starve the reply.
    if (!attempt.text && !watchdog.signal.aborted) {
      getLogger().warn("oneshot.empty_text", {
        provider: model.provider,
        model: model.id,
        stopReason: attempt.result.stopReason,
        reasoning: initialThinking,
        sentMaxTokens: attempt.sentMaxTokens,
        outputTokens: attempt.result.usage?.output,
        blockTypes: attempt.result.content.map((block) => block.type),
      });

      const escalatedMaxTokens =
        attempt.result.stopReason === "length"
          ? resolveEmptyLengthRetryMaxTokens(model, config.maxTokens, attempt.sentMaxTokens)
          : undefined;
      const retryThinking: ModelThinkingLevel = model.reasoning
        ? clampThinkingLevel(model, "low")
        : "off";
      attempt = await runAttempt(
        retryThinking,
        escalatedMaxTokens ?? effectiveMaxTokens,
        escalatedMaxTokens ?? config.maxTokens,
      );
    }

    if (!attempt.text) {
      getLogger().warn("oneshot.empty_text_final", {
        provider: model.provider,
        model: model.id,
        stopReason: attempt.result.stopReason,
        sentMaxTokens: attempt.sentMaxTokens,
        outputTokens: attempt.result.usage?.output,
        blockTypes: attempt.result.content.map((block) => block.type),
      });
      if (attempt.result.stopReason === "length") {
        throw new Error(
          `AI 模型思考过程耗尽了输出长度上限（${attempt.sentMaxTokens} tokens），未能返回正文，请精简提示词或调整模型输出上限后重试`,
        );
      }
      throw new Error("AI 模型未返回有效内容");
    }
    return attempt.text;
  } finally {
    watchdog.stop();
  }
}
