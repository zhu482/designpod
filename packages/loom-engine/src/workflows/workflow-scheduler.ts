import { existsSync, readdirSync } from "node:fs";
import { computeNextScheduleRunAt, isWorkflowScheduleDue } from "./schedule-math.js";
import type { LoomWorkflowRunner } from "./workflow-runner.js";
import type { LoomWorkflowStore } from "./workflow-store.js";

export type { OnceScheduleTarget, ZonedDateParts } from "./schedule-math.js";
export {
  computeNextScheduleRunAt,
  computeWorkflowScheduleIndex,
  getZonedDateParts,
  isCronDueAtMinute,
  isWorkflowScheduleDue,
  parseOnceScheduleTarget,
  workflowScheduleToCron,
} from "./schedule-math.js";

export interface LoomWorkflowSchedulerDeps {
  readonly workflowsRootDir: string;
  readonly getWorkflowStore: (spaceId: string) => LoomWorkflowStore;
  readonly getWorkflowRunner: (spaceId: string) => LoomWorkflowRunner;
  readonly intervalMs?: number;
  readonly onError?: (spaceId: string, workflowId: string, error: unknown) => void;
}

/**
 * Lightweight minute-granularity scheduler that executes workflows whose Trigger Node is
 * configured with `triggerType === "schedule"`. Uses SQLite's persisted `has_schedule` /
 * `next_run_at` index so ticks only touch due scheduled workflows (never parsing non-scheduled or
 * future workflows), prevents double-firing within the same minute, persists one-shot (`once`)
 * completion, and skips workflows that already have an active run in progress.
 */
export class LoomWorkflowScheduler {
  readonly #deps: LoomWorkflowSchedulerDeps;
  readonly #lastFiredMinute = new Map<string, string>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #ticking = false;

  constructor(deps: LoomWorkflowSchedulerDeps) {
    this.#deps = deps;
  }

  start(): void {
    if (this.#timer) return;
    const ms = this.#deps.intervalMs ?? 30_000;
    this.#timer = setInterval(() => {
      void this.tick(new Date());
    }, ms);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<string[]> {
    if (this.#ticking) return [];
    this.#ticking = true;
    const startedRunIds: string[] = [];
    try {
      if (!existsSync(this.#deps.workflowsRootDir)) return startedRunIds;
      const entries = readdirSync(this.#deps.workflowsRootDir, { withFileTypes: true });
      const nowMs = now.getTime();
      const nextMinuteDate = new Date(Math.floor(nowMs / 60_000) * 60_000 + 60_000);

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const spaceId = entry.name;
        let store: LoomWorkflowStore;
        try {
          store = this.#deps.getWorkflowStore(spaceId);
        } catch (error) {
          this.#deps.onError?.(spaceId, "", error);
          continue;
        }
        const dueWorkflows = store.listDueScheduled(nowMs);
        for (const wf of dueWorkflows) {
          const trigger = wf.nodes.find((n) => n.kind === "trigger");
          if (!trigger) {
            store.updateScheduleIndex(wf.id, false, null);
            continue;
          }
          const evalResult = isWorkflowScheduleDue(trigger.config, now);
          if (!evalResult.due) {
            // Advance stale index only for real-time ticks (not simulated past dates).
            if (nowMs >= wf.updatedAt) {
              const nextAt = evalResult.isOnce
                ? null
                : computeNextScheduleRunAt(trigger.config, nextMinuteDate);
              store.updateScheduleIndex(wf.id, nextAt !== null, nextAt);
            }
            continue;
          }

          const dedupeKey = `${spaceId}::${wf.id}`;
          if (this.#lastFiredMinute.get(dedupeKey) === evalResult.stamp) continue;

          const onceMetaKey = `schedule_once_fired:${wf.id}:${trigger.id}`;
          if (evalResult.isOnce) {
            const firedStamp = store.getMeta(onceMetaKey);
            if (firedStamp === evalResult.stamp || trigger.config.onceCompletedAt) {
              store.updateScheduleIndex(wf.id, false, null);
              continue;
            }
          }

          const recentRuns = store.listRuns(wf.id, 1);
          if (recentRuns[0]?.status === "running" || recentRuns[0]?.status === "waiting") {
            continue;
          }

          this.#lastFiredMinute.set(dedupeKey, evalResult.stamp);
          try {
            const runner = this.#deps.getWorkflowRunner(spaceId);
            const defaultInput =
              typeof trigger.config.defaultInput === "string" && trigger.config.defaultInput.trim()
                ? trigger.config.defaultInput.trim()
                : undefined;
            const run = runner.startRun(wf.id, {
              ...(defaultInput ? { triggerInput: defaultInput } : {}),
              origin: {
                kind: "schedule",
                scheduledFor: now.toISOString(),
              },
            });
            if (evalResult.isOnce) {
              store.setMeta(onceMetaKey, evalResult.stamp);
              store.updateScheduleIndex(wf.id, false, null);
            } else {
              const nextAt = computeNextScheduleRunAt(trigger.config, nextMinuteDate);
              store.updateScheduleIndex(wf.id, nextAt !== null, nextAt);
            }
            startedRunIds.push(run.id);
          } catch (error) {
            this.#deps.onError?.(spaceId, wf.id, error);
          }
        }
      }
      return startedRunIds;
    } finally {
      this.#ticking = false;
    }
  }
}
