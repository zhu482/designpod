import { existsSync, readdirSync } from "node:fs";
import type { LoomWorkflowDefinition } from "@designpod/canvas-contracts/workflow-graph";
import type { LoomWorkflowRunner } from "./workflow-runner.js";
import type { LoomWorkflowStore } from "./workflow-store.js";

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  周日: 0,
  星期日: 0,
  sun: 0,
  sunday: 0,
  周一: 1,
  星期一: 1,
  mon: 1,
  monday: 1,
  周二: 2,
  星期二: 2,
  tue: 2,
  tuesday: 2,
  周三: 3,
  星期三: 3,
  wed: 3,
  wednesday: 3,
  周四: 4,
  星期四: 4,
  thu: 4,
  thursday: 4,
  周五: 5,
  星期五: 5,
  fri: 5,
  friday: 5,
  周六: 6,
  星期六: 6,
  sat: 6,
  saturday: 6,
};

function parseClockTime(raw: unknown): { hour: number; minute: number } {
  if (typeof raw === "string") {
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
    if (m) {
      const hour = Number(m[1]);
      const minute = Number(m[2]);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return { hour, minute };
      }
    }
  }
  return { hour: 9, minute: 0 };
}

/**
 * Converts a Workflow Trigger Node's `config` (`triggerType === "schedule"`) into a standard
 * 5-field cron expression (`minute hour dayOfMonth month dayOfWeek`), or `null` if invalid/not scheduled.
 */
export function workflowScheduleToCron(config: Readonly<Record<string, unknown>>): string | null {
  if (config.triggerType !== "schedule") return null;
  if (config.enabled === false || config.schedulePaused === true) return null;

  const freq = typeof config.scheduleFreq === "string" ? config.scheduleFreq.trim() : "每天";
  const sub = typeof config.scheduleSubfreq === "string" ? config.scheduleSubfreq.trim() : "";
  const { hour, minute } = parseClockTime(config.scheduleTime);

  if (freq === "自定义" || freq === "custom") {
    const custom =
      (typeof config.cron === "string" && config.cron.trim()) ||
      (typeof config.customCron === "string" && config.customCron.trim()) ||
      (typeof config.scheduleCron === "string" && config.scheduleCron.trim()) ||
      sub;
    const fields = custom.split(/\s+/).filter(Boolean);
    return fields.length === 5 ? fields.join(" ") : null;
  }
  if (freq === "一次" || freq === "once") {
    const dateStr = (typeof config.scheduleDate === "string" && config.scheduleDate.trim()) || sub;
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateStr);
    if (!m) return null;
    const month = Number(m[2]);
    const dom = Number(m[3]);
    if (month < 1 || month > 12 || dom < 1 || dom > 31) return null;
    return `${minute} ${hour} ${dom} ${month} *`;
  }
  if (freq === "每年" || freq === "yearly") {
    const md = /(\d{1,2})\D+(\d{1,2})/.exec(sub);
    const month = md ? Math.min(12, Math.max(1, Number(md[1]))) : 1;
    const dom = md ? Math.min(28, Math.max(1, Number(md[2]))) : 1;
    return `${minute} ${hour} ${dom} ${month} *`;
  }
  if (freq === "每小时" || freq === "hourly") {
    return `${minute} * * * *`;
  }
  if (freq === "每周" || freq === "weekly") {
    const dow = WEEKDAY_MAP[sub.toLowerCase()] ?? WEEKDAY_MAP[sub] ?? 1;
    return `${minute} ${hour} * * ${dow}`;
  }
  if (freq === "每月" || freq === "monthly") {
    const dayMatch = /(\d{1,2})/.exec(sub);
    const dom = dayMatch ? Math.min(28, Math.max(1, Number(dayMatch[1]))) : 1;
    return `${minute} ${hour} ${dom} * *`;
  }
  // Default: "每天" / "daily"
  return `${minute} ${hour} * * *`;
}

function matchCronField(field: string, value: number, min: number, max: number): boolean {
  const parts = field.split(",");
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [rangePart, stepPart] = trimmed.split("/");
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) continue;

    if (rangePart === "*") {
      if ((value - min) % step === 0) return true;
      continue;
    }
    if (rangePart && rangePart.includes("-")) {
      const [startStr, endStr] = rangePart.split("-");
      const start = Number(startStr);
      const end = Number(endStr);
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= min &&
        end <= max &&
        value >= start &&
        value <= end &&
        (value - start) % step === 0
      ) {
        return true;
      }
      continue;
    }
    const exact = Number(rangePart);
    if (Number.isInteger(exact) && exact === value) return true;
  }
  return false;
}

/** Evaluates whether a standard 5-field cron expression matches the given local Date (to the minute). */
export function isCronDueAtMinute(cron: string, date: Date): boolean {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields as [string, string, string, string, string];
  const dow = date.getDay();
  const dowMatch = matchCronField(dowF, dow, 0, 7) || (dow === 0 && matchCronField(dowF, 7, 0, 7));
  return (
    matchCronField(minF, date.getMinutes(), 0, 59) &&
    matchCronField(hourF, date.getHours(), 0, 23) &&
    matchCronField(domF, date.getDate(), 1, 31) &&
    matchCronField(monF, date.getMonth() + 1, 1, 12) &&
    dowMatch
  );
}

function minuteStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface LoomWorkflowSchedulerDeps {
  readonly workflowsRootDir: string;
  readonly getWorkflowStore: (spaceId: string) => LoomWorkflowStore;
  readonly getWorkflowRunner: (spaceId: string) => LoomWorkflowRunner;
  readonly intervalMs?: number;
}

/**
 * Lightweight minute-granularity scheduler that actually executes workflows whose Trigger Node is
 * configured with `triggerType === "schedule"`. Prevents double-firing within the same minute and
 * skips workflows that already have an active run in progress.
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
      const stamp = minuteStamp(now);
      const entries = readdirSync(this.#deps.workflowsRootDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const spaceId = entry.name;
        let store: LoomWorkflowStore;
        try {
          store = this.#deps.getWorkflowStore(spaceId);
        } catch {
          continue;
        }
        const summaries = store.list();
        for (const summary of summaries) {
          const wf: LoomWorkflowDefinition | null = store.get(summary.id);
          if (!wf) continue;
          const trigger = wf.nodes.find((n) => n.kind === "trigger");
          if (!trigger) continue;
          const cron = workflowScheduleToCron(trigger.config);
          if (!cron || !isCronDueAtMinute(cron, now)) continue;

          const dedupeKey = `${spaceId}::${wf.id}`;
          if (this.#lastFiredMinute.get(dedupeKey) === stamp) continue;

          const recentRuns = store.listRuns(wf.id, 1);
          if (recentRuns[0]?.status === "running" || recentRuns[0]?.status === "waiting") {
            continue;
          }

          this.#lastFiredMinute.set(dedupeKey, stamp);
          try {
            const runner = this.#deps.getWorkflowRunner(spaceId);
            const defaultInput =
              typeof trigger.config.defaultInput === "string" && trigger.config.defaultInput.trim()
                ? trigger.config.defaultInput.trim()
                : undefined;
            const run = runner.startRun(wf.id, {
              ...(defaultInput ? { triggerInput: defaultInput } : {}),
            });
            startedRunIds.push(run.id);
          } catch {
            // Non-fatal: individual scheduled workflow failures must never stall other spaces.
          }
        }
      }
      return startedRunIds;
    } finally {
      this.#ticking = false;
    }
  }
}
