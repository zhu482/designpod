import { createHmac } from "node:crypto";
import type { LoomWorkflowRunOriginKind } from "@designpod/canvas-contracts/workflow-graph";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";

export interface DispatchRoutineWorkflowInput {
  readonly spaceId: string;
  readonly userId: string;
  readonly workflowId: string;
  readonly routineId: string;
  readonly botId?: string | undefined;
  readonly threadId?: string | undefined;
  readonly runId?: string | undefined;
  readonly text?: string | undefined;
  readonly instruction?: string | undefined;
  readonly triggerInput?: string | undefined;
  readonly scheduledFor?: string | undefined;
  readonly originKind?: LoomWorkflowRunOriginKind | undefined;
  readonly apiBase?: string | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}

export interface DispatchRoutineWorkflowResult {
  readonly ok: boolean;
  readonly status?: number | undefined;
  readonly workflowRunId?: string | undefined;
  readonly workflowName?: string | undefined;
  readonly error?: string | undefined;
}

/**
 * Signed internal trigger bridging worker/executor processes into the API's full-capability
 * workflow runner (`POST /api/internal/loom/routines/handoff-workflow`).
 * Shared by both direct-workflow routines (zero LLM turn) and post-run workflow handoffs.
 */
export async function dispatchRoutineWorkflow(
  input: DispatchRoutineWorkflowInput,
): Promise<DispatchRoutineWorkflowResult> {
  const apiBase = (
    input.apiBase ||
    process.env.API_URL ||
    `http://127.0.0.1:${process.env.API_PORT || process.env.PORT || 3100}`
  ).replace(/\/+$/, "");

  const body = JSON.stringify({
    spaceId: input.spaceId,
    userId: input.userId,
    workflowId: input.workflowId,
    routineId: input.routineId,
    ...(input.botId ? { botId: input.botId } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.text ? { text: input.text } : {}),
    ...(input.instruction ? { instruction: input.instruction } : {}),
    ...(input.triggerInput ? { triggerInput: input.triggerInput } : {}),
    ...(input.scheduledFor ? { scheduledFor: input.scheduledFor } : {}),
    ...(input.originKind ? { originKind: input.originKind } : {}),
  });

  const baseSecret = resolveEncryptionKey(process.env) || process.env.BETTER_AUTH_SECRET || "";
  if (!baseSecret) {
    return { ok: false, error: "Internal workflow handoff secret is not configured" };
  }
  const ts = String(Date.now());
  const signingKey = createHmac("sha256", baseSecret)
    .update("designpod-routine-handoff-v1")
    .digest();
  const sig = createHmac("sha256", signingKey).update(`${ts}.${body}`).digest("hex");
  const fetcher = input.fetchFn ?? fetch;

  try {
    const res = await fetcher(`${apiBase}/api/internal/loom/routines/handoff-workflow`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-loom-handoff-ts": ts,
        "x-loom-handoff-signature": sig,
      },
      body,
      signal: AbortSignal.timeout(8_000),
    });
    interface HandoffResponsePayload {
      ok?: boolean;
      runId?: string;
      workflowName?: string;
      error?: string;
    }
    let payload: HandoffResponsePayload | null = null;
    const textBody = await res.text();
    if (textBody.trim()) {
      try {
        payload = JSON.parse(textBody) as HandoffResponsePayload;
      } catch {
        payload = null;
      }
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: payload?.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: res.status,
      ...(payload?.runId ? { workflowRunId: payload.runId } : {}),
      ...(payload?.workflowName ? { workflowName: payload.workflowName } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "network error",
    };
  }
}
