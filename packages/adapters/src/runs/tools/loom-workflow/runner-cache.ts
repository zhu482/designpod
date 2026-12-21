import type { LoomWorkflowRun } from "@designpod/canvas-contracts/workflow-graph";
import { abortableDelay } from "@designpod/core";
import type { LoomWorkflowRunner } from "@designpod/studio-engine/workflows/workflow-runner";
import type { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";
import { registerLoomServicesDisposeHook } from "../run-tools-loom-shared.js";

export const DEFAULT_WORKFLOW_WAIT_MS = 12_000;
export const MAX_WORKFLOW_WAIT_MS = 25_000;
const MAX_CACHED_RUNNERS = 40;
const RUNNER_IDLE_TTL_MS = 30 * 60_000;

interface CachedRunnerEntry {
  readonly runner: LoomWorkflowRunner;
  touchedAt: number;
}

const activeRunnersByRunId = new Map<string, CachedRunnerEntry>();

registerLoomServicesDisposeHook(() => {
  for (const entry of activeRunnersByRunId.values()) {
    entry.runner.dispose();
  }
  activeRunnersByRunId.clear();
});

export function isTerminalWorkflowRunStatus(status: LoomWorkflowRun["status"]): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

function pruneStaleRunners(): void {
  const cutoff = Date.now() - RUNNER_IDLE_TTL_MS;
  for (const [id, entry] of activeRunnersByRunId) {
    if (entry.runner.hasActiveExecution(id)) continue;
    if (entry.touchedAt < cutoff) {
      entry.runner.dispose();
      activeRunnersByRunId.delete(id);
    }
  }
  if (activeRunnersByRunId.size > MAX_CACHED_RUNNERS) {
    for (const [id, entry] of activeRunnersByRunId) {
      if (activeRunnersByRunId.size <= MAX_CACHED_RUNNERS) break;
      if (entry.runner.hasActiveExecution(id)) continue;
      entry.runner.dispose();
      activeRunnersByRunId.delete(id);
    }
  }
}

export function getCachedWorkflowRunner(runId: string): LoomWorkflowRunner | undefined {
  const entry = activeRunnersByRunId.get(runId);
  if (!entry) return undefined;
  entry.touchedAt = Date.now();
  return entry.runner;
}

export function cacheWorkflowRunner(runId: string, runner: LoomWorkflowRunner): void {
  activeRunnersByRunId.delete(runId);
  activeRunnersByRunId.set(runId, { runner, touchedAt: Date.now() });
  pruneStaleRunners();
}

export function dropCachedWorkflowRunner(runId: string): void {
  activeRunnersByRunId.delete(runId);
}

export async function waitForWorkflowWindow(
  runner: LoomWorkflowRunner,
  store: LoomWorkflowStore,
  runId: string,
  waitMs: number,
  fallbackRun: LoomWorkflowRun,
): Promise<LoomWorkflowRun> {
  void runner.waitForIdle(runId).finally(() => {
    const current = store.getRun(runId);
    if (!current || isTerminalWorkflowRunStatus(current.status)) {
      if (activeRunnersByRunId.get(runId)?.runner === runner) {
        activeRunnersByRunId.delete(runId);
      }
    }
  });
  if (waitMs > 0) {
    const controller = new AbortController();
    try {
      await Promise.race([
        runner.waitForIdle(runId),
        abortableDelay(waitMs, controller.signal).catch(() => undefined),
      ]);
    } finally {
      controller.abort();
    }
  }
  const latest = store.getRun(runId) ?? fallbackRun;
  if (isTerminalWorkflowRunStatus(latest.status)) {
    activeRunnersByRunId.delete(runId);
  }
  return latest;
}
