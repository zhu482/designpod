import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { randomUUID } from "node:crypto";

/**
 * Shared single-shot, tool-less LLM call used by the poster ideation stage and the poster QA stage.
 * Aborts the underlying run on timeout (instead of racing and leaking the run).
 */
export interface PosterLlmCallInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly label: string;
  readonly instructions: string;
  readonly prompt: string;
  readonly images?: readonly AgentInputImage[] | undefined;
  readonly timeoutMs: number;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly parentSignal?: AbortSignal | undefined;
}

export async function runPosterLlm(input: PosterLlmCallInput): Promise<string | null> {
  const runId = `${input.label}-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (input.parentSignal) {
    if (input.parentSignal.aborted) return null;
    input.parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  // Director/QA helper calls are fast single-shot structured JSON stages; always cap
  // thinkingLevel at "low" so medium/high chat reasoning modes (e.g. Grok 4.7 / Claude)
  // don't burn 25–45s thinking and time out the reference pipeline.
  const model: AgentRunModel = { ...input.runModel, thinkingLevel: "low" };

  try {
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: runId,
        runId,
        model,
        instructions: input.instructions,
        prompt: input.prompt,
        ...(input.images && input.images.length > 0 ? { currentTurnImages: [...input.images] } : {}),
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: runId,
        traceId: input.traceId ?? runId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId,
        signal: controller.signal,
      },
    )) {
      if (controller.signal.aborted) return null;
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    if (controller.signal.aborted) return null;
    const raw = chunks.join("").trim() || (doneText ?? "").trim();
    return raw || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    input.parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

/** Extracts the first top-level JSON object from raw model text (tolerates ``` fences and chatter). */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*\r?\n/i, "")
    .replace(/\r?\n```\s*$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
