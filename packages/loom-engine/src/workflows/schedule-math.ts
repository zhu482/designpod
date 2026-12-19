import type { LoomWorkflowNode } from "@designpod/canvas-contracts/workflow-graph";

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

const INTL_WEEKDAY_MAP: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export interface ZonedDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly dayOfWeek: number;
}

export interface OnceScheduleTarget {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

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

function resolveTimezone(config: Readonly<Record<string, unknown>>): string | undefined {
  const raw =
    typeof config.timezone === "string"
      ? config.timezone.trim()
      : typeof config.scheduleTimezone === "string"
        ? config.scheduleTimezone.trim()
        : "";
  if (!raw) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    return undefined;
  }
}

export function getZonedDateParts(date: Date, timeZone?: string): ZonedDateParts {
  if (!timeZone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      dayOfWeek: date.getDay(),
    };
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const readNum = (type: string, fallback: number): number => {
    const found = parts.find((p) => p.type === type)?.value;
    const n = found !== undefined ? Number(found) : Number.NaN;
    return Number.isFinite(n) ? n : fallback;
  };
  const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "";
  const rawHour = readNum("hour", date.getHours());
  return {
    year: readNum("year", date.getFullYear()),
    month: readNum("month", date.getMonth() + 1),
    day: readNum("day", date.getDate()),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: readNum("minute", date.getMinutes()),
    dayOfWeek: INTL_WEEKDAY_MAP[weekdayStr] ?? date.getDay(),
  };
}

/**
 * Parses a one-shot (`once` / `一次`) trigger config into an exact calendar target including year.
 * Returns `null` if the trigger is not a valid one-shot schedule.
 */
export function parseOnceScheduleTarget(
  config: Readonly<Record<string, unknown>>,
): OnceScheduleTarget | null {
  if (config.triggerType !== "schedule") return null;
  if (config.enabled === false || config.schedulePaused === true) return null;
  const freq = typeof config.scheduleFreq === "string" ? config.scheduleFreq.trim() : "";
  if (freq !== "一次" && freq !== "once") return null;
  const sub = typeof config.scheduleSubfreq === "string" ? config.scheduleSubfreq.trim() : "";
  const dateStr =
    (typeof config.scheduleDate === "string" && config.scheduleDate.trim()) ||
    (typeof config.runAtIso === "string" && config.runAtIso.trim()) ||
    sub;
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/.exec(dateStr);
  if (!isoMatch) return null;
  const year = Number(isoMatch[1]);
  const month = Number(isoMatch[2]);
  const day = Number(isoMatch[3]);
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const maxDayInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > maxDayInMonth) return null;
  const clock =
    isoMatch[4] !== undefined && isoMatch[5] !== undefined
      ? { hour: Number(isoMatch[4]), minute: Number(isoMatch[5]) }
      : parseClockTime(config.scheduleTime);
  if (clock.hour < 0 || clock.hour > 23 || clock.minute < 0 || clock.minute > 59) return null;
  return { year, month, day, hour: clock.hour, minute: clock.minute };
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

  if (freq === "自定义" || freq === "custom" || freq === "cron") {
    const custom =
      (typeof config.cron === "string" && config.cron.trim()) ||
      (typeof config.customCron === "string" && config.customCron.trim()) ||
      (typeof config.scheduleCron === "string" && config.scheduleCron.trim()) ||
      sub;
    const fields = custom.split(/\s+/).filter(Boolean);
    return fields.length === 5 ? fields.join(" ") : null;
  }
  if (freq === "一次" || freq === "once") {
    const target = parseOnceScheduleTarget(config);
    if (!target) return null;
    return `${target.minute} ${target.hour} ${target.day} ${target.month} *`;
  }
  if (freq === "每年" || freq === "yearly") {
    const md = /(\d{1,2})\D+(\d{1,2})/.exec(sub);
    const month = md ? Math.min(12, Math.max(1, Number(md[1]))) : 1;
    const dom = md ? Math.min(31, Math.max(1, Number(md[2]))) : 1;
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
    const dom = dayMatch ? Math.min(31, Math.max(1, Number(dayMatch[1]))) : 1;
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
    const slashIdx = trimmed.indexOf("/");
    const rangePart = slashIdx >= 0 ? trimmed.slice(0, slashIdx) : trimmed;
    const stepPart = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : undefined;
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) continue;

    if (rangePart === "*") {
      if ((value - min) % step === 0) return true;
      continue;
    }
    if (rangePart.includes("-")) {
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
    if (!Number.isInteger(exact) || exact < min || exact > max) continue;
    if (stepPart !== undefined) {
      // Standard cron N/step semantics (e.g. 5/15 => 5, 20, 35, 50)
      if (value >= exact && value <= max && (value - exact) % step === 0) return true;
      continue;
    }
    if (exact === value) return true;
  }
  return false;
}

/**
 * Evaluates whether a standard 5-field cron expression matches the given Date (to the minute),
 * honoring an optional IANA `timeZone` and POSIX dom/dow OR semantics.
 */
export function isCronDueAtMinute(cron: string, date: Date, timeZone?: string): boolean {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields as [string, string, string, string, string];
  const parts = getZonedDateParts(date, timeZone);
  if (!matchCronField(minF, parts.minute, 0, 59)) return false;
  if (!matchCronField(hourF, parts.hour, 0, 23)) return false;
  if (!matchCronField(monF, parts.month, 1, 12)) return false;

  const domWild = domF.trim() === "*";
  const dowWild = dowF.trim() === "*";
  const domMatch = matchCronField(domF, parts.day, 1, 31);
  const dowMatch =
    matchCronField(dowF, parts.dayOfWeek, 0, 7) ||
    (parts.dayOfWeek === 0 && matchCronField(dowF, 7, 0, 7));

  if (!domWild && !dowWild) {
    // POSIX cron: when both day-of-month and day-of-week are restricted, match if EITHER matches.
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
}

/**
 * Evaluates whether a workflow trigger's schedule config is due at `date`, enforcing full-year
 * exact matching for one-shot (`once` / `一次`) triggers and optional IANA timezone conversion.
 */
export function isWorkflowScheduleDue(
  config: Readonly<Record<string, unknown>>,
  date: Date,
): { due: boolean; isOnce: boolean; stamp: string } {
  const timeZone = resolveTimezone(config);
  const parts = getZonedDateParts(date, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}${timeZone ? `@${timeZone}` : ""}`;

  if (config.triggerType !== "schedule") return { due: false, isOnce: false, stamp };
  if (config.enabled === false || config.schedulePaused === true) {
    return { due: false, isOnce: false, stamp };
  }

  const freq = typeof config.scheduleFreq === "string" ? config.scheduleFreq.trim() : "每天";
  if (freq === "一次" || freq === "once") {
    const target = parseOnceScheduleTarget(config);
    if (!target) return { due: false, isOnce: true, stamp };
    const due =
      parts.year === target.year &&
      parts.month === target.month &&
      parts.day === target.day &&
      parts.hour === target.hour &&
      parts.minute === target.minute;
    return { due, isOnce: true, stamp };
  }

  const cron = workflowScheduleToCron(config);
  if (!cron) return { due: false, isOnce: false, stamp };
  return { due: isCronDueAtMinute(cron, date, timeZone), isOnce: false, stamp };
}

function resolveOnceEpochMs(target: OnceScheduleTarget, timeZone?: string): number {
  if (!timeZone) {
    return new Date(
      target.year,
      target.month - 1,
      target.day,
      target.hour,
      target.minute,
      0,
      0,
    ).getTime();
  }
  let guess = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute, 0, 0);
  const desiredUtc = guess;
  for (let i = 0; i < 3; i += 1) {
    const parts = getZonedDateParts(new Date(guess), timeZone);
    const actualAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
      0,
    );
    const delta = desiredUtc - actualAsUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return guess;
}

/**
 * Computes the next minute-aligned epoch ms at or after `fromDate` when a scheduled trigger will
 * fire, or `null` if the trigger is not an active schedule.
 */
export function computeNextScheduleRunAt(
  config: Readonly<Record<string, unknown>>,
  fromDate: Date,
): number | null {
  if (config.triggerType !== "schedule") return null;
  if (config.enabled === false || config.schedulePaused === true) return null;

  const timeZone = resolveTimezone(config);
  const freq = typeof config.scheduleFreq === "string" ? config.scheduleFreq.trim() : "每天";
  if (freq === "一次" || freq === "once") {
    if (config.onceCompletedAt) return null;
    const target = parseOnceScheduleTarget(config);
    if (!target) return null;
    return resolveOnceEpochMs(target, timeZone);
  }

  const cron = workflowScheduleToCron(config);
  if (!cron) return null;
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minF, hourF, domF, monF, dowF] = fields as [string, string, string, string, string];
  const domWild = domF.trim() === "*";
  const dowWild = dowF.trim() === "*";

  let cursorMs = Math.floor(fromDate.getTime() / 60_000) * 60_000;
  const maxEndMs = cursorMs + 400 * 24 * 60 * 60_000;

  for (let iter = 0; iter < 2_500 && cursorMs <= maxEndMs; iter += 1) {
    const parts = getZonedDateParts(new Date(cursorMs), timeZone);
    if (!matchCronField(monF, parts.month, 1, 12)) {
      const minsToNextDay = Math.max(1, (24 - parts.hour) * 60 - parts.minute);
      cursorMs += minsToNextDay * 60_000;
      continue;
    }
    const domMatch = matchCronField(domF, parts.day, 1, 31);
    const dowMatch =
      matchCronField(dowF, parts.dayOfWeek, 0, 7) ||
      (parts.dayOfWeek === 0 && matchCronField(dowF, 7, 0, 7));
    const dayMatches = !domWild && !dowWild ? domMatch || dowMatch : domMatch && dowMatch;
    if (!dayMatches) {
      const minsToNextDay = Math.max(1, (24 - parts.hour) * 60 - parts.minute);
      cursorMs += minsToNextDay * 60_000;
      continue;
    }
    if (!matchCronField(hourF, parts.hour, 0, 23)) {
      const minsToNextHour = Math.max(1, 60 - parts.minute);
      cursorMs += minsToNextHour * 60_000;
      continue;
    }
    if (!matchCronField(minF, parts.minute, 0, 59)) {
      cursorMs += 60_000;
      continue;
    }
    return cursorMs;
  }
  return null;
}

/** Computes persisted schedule index fields (`hasSchedule`, `nextRunAt`) for a workflow's nodes. */
export function computeWorkflowScheduleIndex(
  nodes: readonly LoomWorkflowNode[],
  fromDate: Date,
): { hasSchedule: boolean; nextRunAt: number | null } {
  const trigger = nodes.find((n) => n.kind === "trigger");
  if (!trigger?.config || typeof trigger.config !== "object") {
    return { hasSchedule: false, nextRunAt: null };
  }
  const nextRunAt = computeNextScheduleRunAt(trigger.config, fromDate);
  return {
    hasSchedule: nextRunAt !== null,
    nextRunAt,
  };
}
