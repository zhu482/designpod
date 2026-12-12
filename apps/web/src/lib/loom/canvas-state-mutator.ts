import type { LoomCanvasBackend } from "@designpod/canvas-host";
import type { LoomCanvasJsonValue } from "@designpod/canvas-host/canvas";
import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";

export type CanvasStateMutationPlan<TResult> =
  | {
      readonly skip: true;
      readonly result: TResult;
    }
  | {
      readonly skip?: false;
      readonly changes: Record<string, LoomCanvasJsonValue>;
      readonly base?: Record<string, LoomCanvasJsonValue>;
      readonly result: TResult;
    };

/**
 * Shared optimistic-concurrency canvas state writer.
 *
 * Centralizes snapshot read -> pure/async delta computation -> `expectedRevision`
 * patch -> conflict retry -> `loom:canvas-refresh-now` notification so every
 * insertion/sync flow behaves identically without copy-pasting retry loops.
 */
export async function mutateCanvasStateWithRetry<TResult>(options: {
  readonly backend: Pick<LoomCanvasBackend, "getCanvasState" | "patchCanvasState">;
  readonly agentId: string;
  readonly projectId?: string | null | undefined;
  readonly maxRetries?: number;
  readonly emitRefresh?: boolean;
  readonly shouldAbort?: () => boolean;
  readonly plan: (
    remoteState: Record<string, LoomCanvasJsonValue>,
    revision: number,
  ) => Promise<CanvasStateMutationPlan<TResult>> | CanvasStateMutationPlan<TResult>;
}): Promise<TResult> {
  const maxRetries = options.maxRetries ?? 1;
  const emitRefresh = options.emitRefresh ?? true;
  const normalizedProjectId = options.projectId ?? undefined;

  let attempt = 0;
  while (true) {
    const snap = await options.backend.getCanvasState(options.agentId, normalizedProjectId);
    const remoteState = (snap.state ?? {}) as Record<string, LoomCanvasJsonValue>;
    const planned = await options.plan(remoteState, snap.revision);

    if (planned.skip) {
      return planned.result;
    }
    if (options.shouldAbort?.()) {
      return planned.result;
    }

    const base: Record<string, LoomCanvasJsonValue> = planned.base ?? {};
    if (!planned.base) {
      for (const key of Object.keys(planned.changes)) {
        if (remoteState[key] !== undefined) {
          base[key] = remoteState[key]!;
        }
      }
    }

    try {
      await options.backend.patchCanvasState({
        agentId: options.agentId,
        ...(normalizedProjectId ? { projectId: normalizedProjectId } : {}),
        changes: planned.changes,
        base,
        expectedRevision: snap.revision,
      });
      if (emitRefresh) {
        emitLoomCanvasEvent("loom:canvas-refresh-now");
      }
      return planned.result;
    } catch (error) {
      if (attempt < maxRetries && !options.shouldAbort?.()) {
        attempt += 1;
        continue;
      }
      throw error;
    }
  }
}
