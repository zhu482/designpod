import type { Routine, RoutineRun } from "@designpod/contracts";
import {
  formatCron,
  isOneShotRoutineCrons,
  nextCronDate,
  validTimezoneOrUtc,
  wallClock,
  zonedDateTime,
} from "@designpod/core";
import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";
import type { RoutineWorkflowRunRecord, ScheduledWorkflowProjection } from "./routine-extras-api";

export type CalendarViewMode = "day" | "week" | "month";

export type ScheduleBuilderMode =
  | "daily"
  | "weekdays"
  | "weekly"
  | "monthly"
  | "once"
  | "interval"
  | "custom";

export type ScheduleIntervalUnit = "minutes" | "hours" | "days";

export type ScheduleDraftConfig = {
  mode: ScheduleBuilderMode;
  time: string; // "HH:mm"
  /** ISO/Cron weekday numbers: 1=Mon .. 6=Sat, 0=Sun */
  weekdays: number[];
  monthDay: number; // 1..31
  onceDate: string; // "YYYY-MM-DD"
  intervalValue: number;
  intervalUnit: ScheduleIntervalUnit;
  customCron: string;
};

export type CalendarEntryStatus = "completed" | "failed" | "running" | "planned" | "paused";

export type CalendarEntry = {
  id: string;
  routineId: string;
  routine: Routine;
  botId: string;
  at: Date;
  dateKey: string;
  timeLabel: string;
  status: CalendarEntryStatus;
  isPastRun: boolean;
  runId?: string;
  messageId?: string | null;
  groupId?: string | null;
  error?: string | null;
  lateSince?: string | null;
  scheduledWorkflow?: ScheduledWorkflowProjection | null;
};

export type UpcomingScheduleEntry = {
  id: string;
  routineId: string;
  routine: Routine;
  botId: string;
  at: Date;
  dateKey: string;
  timeLabel: string;
  relativeLabel: string;
  scheduleLabel: string;
  scheduledWorkflow?: ScheduledWorkflowProjection | null;
};

export type MonthGridCell = {
  dateKey: string;
  dayNumber: number;
  inMonth: boolean;
  weekdayIndex: number; // 0=Mon .. 6=Sun
};

export const WEEKDAY_SHORT_DESCRIPTORS: readonly MessageDescriptor[] = [
  msg`Mon`,
  msg`Tue`,
  msg`Wed`,
  msg`Thu`,
  msg`Fri`,
  msg`Sat`,
  msg`Sun`,
];

function translateDescriptor(descriptor: MessageDescriptor): string {
  return i18n.locale ? i18n._(descriptor) : (descriptor.message ?? String(descriptor.id ?? ""));
}

export function getWeekdayShortLabels(): string[] {
  return WEEKDAY_SHORT_DESCRIPTORS.map(translateDescriptor);
}

export const WEEKDAY_CHIP_DESCRIPTORS: ReadonlyArray<{
  value: number;
  label: MessageDescriptor;
}> = [
  { value: 1, label: msg`Mon` },
  { value: 2, label: msg`Tue` },
  { value: 3, label: msg`Wed` },
  { value: 4, label: msg`Thu` },
  { value: 5, label: msg`Fri` },
  { value: 6, label: msg`Sat` },
  { value: 0, label: msg`Sun` },
];

export function getWeekdayChipOptions(): Array<{ value: number; label: string }> {
  return WEEKDAY_CHIP_DESCRIPTORS.map((opt) => ({
    value: opt.value,
    label: translateDescriptor(opt.label),
  }));
}

export const QUICK_SCHEDULE_TIMES = [
  "08:30",
  "09:00",
  "10:00",
  "12:00",
  "15:30",
  "18:00",
  "21:00",
] as const;

const MAX_OCCURRENCES_PER_DAY = 6;
const MAX_OCCURRENCES_PER_RANGE = 90;
const RUN_DEDUP_WINDOW_MS = 120_000;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function resolveViewerTimeZone(fallback?: string | null): string {
  const browserZone =
    typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
  return validTimezoneOrUtc(fallback || browserZone || "Asia/Shanghai");
}

export function toDateKey(date: Date, timeZone: string): string {
  return wallClock(date, validTimezoneOrUtc(timeZone)).slice(0, 10);
}

export function formatClockHHMM(date: Date, timeZone: string): string {
  return wallClock(date, validTimezoneOrUtc(timeZone)).slice(11, 16);
}

export function parseDateKey(key: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) {
    return { year: 2026, month: 1, day: 1 };
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

export function addDaysToKey(key: string, delta: number): string {
  const { year, month, day } = parseDateKey(key);
  const utc = new Date(Date.UTC(year, month - 1, day + delta));
  return formatDateKey(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

/** Monday = 0, Tuesday = 1, ..., Sunday = 6 */
export function weekdayIndexMondayFirst(key: string): number {
  const { year, month, day } = parseDateKey(key);
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
  return (jsDay + 6) % 7;
}

/** Cron weekday number: 0=Sun, 1=Mon..6=Sat */
export function cronWeekdayFromDateKey(key: string): number {
  const { year, month, day } = parseDateKey(key);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function startOfWeekMondayKey(dateKey: string): string {
  return addDaysToKey(dateKey, -weekdayIndexMondayFirst(dateKey));
}

export function getWeekDateKeys(anchorKey: string): string[] {
  const start = startOfWeekMondayKey(anchorKey);
  return Array.from({ length: 7 }, (_, i) => addDaysToKey(start, i));
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getMonthGridDays(anchorKey: string): MonthGridCell[] {
  const { year, month } = parseDateKey(anchorKey);
  const firstOfMonth = formatDateKey(year, month, 1);
  const leadDays = weekdayIndexMondayFirst(firstOfMonth);
  const monthDays = daysInMonth(year, month);
  const totalNeeded = leadDays + monthDays;
  const totalCells = totalNeeded <= 35 ? 35 : 42;
  const startKey = addDaysToKey(firstOfMonth, -leadDays);

  const cells: MonthGridCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const dateKey = addDaysToKey(startKey, i);
    const parsed = parseDateKey(dateKey);
    cells.push({
      dateKey,
      dayNumber: parsed.day,
      inMonth: parsed.year === year && parsed.month === month,
      weekdayIndex: i % 7,
    });
  }
  return cells;
}

export function shiftAnchorKey(mode: CalendarViewMode, anchorKey: string, delta: -1 | 1): string {
  if (mode === "day") return addDaysToKey(anchorKey, delta);
  if (mode === "week") return addDaysToKey(anchorKey, delta * 7);

  const { year, month, day } = parseDateKey(anchorKey);
  const rawMonth = month - 1 + delta;
  const nextYear = year + Math.floor(rawMonth / 12);
  const nextMonth = (((rawMonth % 12) + 12) % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(nextYear, nextMonth));
  return formatDateKey(nextYear, nextMonth, clampedDay);
}

function activeCalendarLocale(): string {
  return i18n.locale || "en";
}

function formatMonthDayParts(
  year: number,
  month: number,
  day: number,
  includeYear: boolean,
): string {
  return new Intl.DateTimeFormat(activeCalendarLocale(), {
    ...(includeYear ? { year: "numeric" } : {}),
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatRangeTitle(
  mode: CalendarViewMode,
  anchorKey: string,
  todayKey?: string,
): string {
  const currentYear = todayKey ? parseDateKey(todayKey).year : parseDateKey(anchorKey).year;
  const anchor = parseDateKey(anchorKey);

  if (mode === "day") {
    const weekday = getWeekdayShortLabels()[weekdayIndexMondayFirst(anchorKey)] ?? "";
    const datePart = formatMonthDayParts(
      anchor.year,
      anchor.month,
      anchor.day,
      anchor.year !== currentYear,
    );
    return `${datePart} ${weekday}`;
  }

  if (mode === "week") {
    const weekKeys = getWeekDateKeys(anchorKey);
    const first = parseDateKey(weekKeys[0] ?? anchorKey);
    const last = parseDateKey(weekKeys[6] ?? anchorKey);
    const firstPart = formatMonthDayParts(
      first.year,
      first.month,
      first.day,
      first.year !== currentYear,
    );
    const lastPart = formatMonthDayParts(last.year, last.month, last.day, last.year !== first.year);
    return `${firstPart} – ${lastPart}`;
  }

  return new Intl.DateTimeFormat(activeCalendarLocale(), {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(anchor.year, anchor.month - 1, 1)));
}

export function formatDayMonthLabel(dateKey: string): string {
  const { year, month, day } = parseDateKey(dateKey);
  return formatMonthDayParts(year, month, day, false);
}

export function getRangeBounds(
  mode: CalendarViewMode,
  anchorKey: string,
  timeZone: string,
): { start: Date; end: Date; dateKeys: string[] } {
  const zone = validTimezoneOrUtc(timeZone);
  const dateKeys =
    mode === "day"
      ? [anchorKey]
      : mode === "week"
        ? getWeekDateKeys(anchorKey)
        : getMonthGridDays(anchorKey).map((cell) => cell.dateKey);

  const firstKey = dateKeys[0] ?? anchorKey;
  const lastKey = dateKeys.at(-1) ?? anchorKey;

  const rawStart = zonedDateTime(`${firstKey}T00:00:00`, zone) ?? new Date(`${firstKey}T00:00:00Z`);
  const rawEnd = zonedDateTime(`${lastKey}T23:59:59`, zone) ?? new Date(`${lastKey}T23:59:59Z`);
  // Pad by 12h so routines running in other timezones near midnight never miss their local day key.
  return {
    start: new Date(rawStart.getTime() - 12 * 3_600_000),
    end: new Date(rawEnd.getTime() + 12 * 3_600_000),
    dateKeys,
  };
}

function parseTimeHHMM(time: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  const hour = match ? Math.min(23, Math.max(0, Number(match[1]))) : 9;
  const minute = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  return { hour, minute };
}

export function buildCronFromConfig(config: ScheduleDraftConfig): string {
  if (config.mode === "once") return "@once";
  if (config.mode === "custom") return config.customCron.trim() || "0 9 * * *";
  if (config.mode === "interval") {
    const val = Math.max(1, Math.floor(config.intervalValue || 1));
    if (config.intervalUnit === "minutes") {
      return `*/${Math.min(59, val)} * * * *`;
    }
    if (config.intervalUnit === "hours") {
      return `0 */${Math.min(23, val)} * * *`;
    }
    return `0 0 */${Math.min(31, val)} * *`;
  }

  const { hour, minute } = parseTimeHHMM(config.time);
  if (config.mode === "weekdays") return `${minute} ${hour} * * 1-5`;
  if (config.mode === "weekly") {
    const days = config.weekdays.length > 0 ? [...new Set(config.weekdays)] : [1];
    days.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    return `${minute} ${hour} * * ${days.join(",")}`;
  }
  if (config.mode === "monthly") {
    const dom = Math.min(31, Math.max(1, Math.floor(config.monthDay || 1)));
    return `${minute} ${hour} ${dom} * *`;
  }
  return `${minute} ${hour} * * *`;
}

function parseWeekdayList(dow: string): number[] | null {
  const set = new Set<number>();
  for (const part of dow.split(",")) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!match) return null;
    const from = Number(match[1]);
    const to = match[2] !== undefined ? Number(match[2]) : from;
    if (from > to || to > 7) return null;
    for (let d = from; d <= to; d++) set.add(d % 7);
  }
  return [...set];
}

export function parseConfigFromRoutine(
  routine: Pick<Routine, "crons" | "nextRunAt" | "timezone">,
  fallbackDateKey: string,
  viewerTimeZone: string,
): ScheduleDraftConfig {
  const fallback = parseDateKey(fallbackDateKey);
  const base: ScheduleDraftConfig = {
    mode: "daily",
    time: "09:00",
    weekdays: [cronWeekdayFromDateKey(fallbackDateKey)],
    monthDay: fallback.day,
    onceDate: fallbackDateKey,
    intervalValue: 30,
    intervalUnit: "minutes",
    customCron: routine.crons[0] ?? "0 9 * * *",
  };

  if (isOneShotRoutineCrons(routine.crons)) {
    if (routine.nextRunAt) {
      const next = new Date(routine.nextRunAt);
      if (Number.isFinite(next.getTime())) {
        const zone = validTimezoneOrUtc(routine.timezone || viewerTimeZone);
        return {
          ...base,
          mode: "once",
          onceDate: toDateKey(next, zone),
          time: formatClockHHMM(next, zone),
        };
      }
    }
    return { ...base, mode: "once" };
  }

  const cron = routine.crons[0]?.trim() ?? "";
  if (!cron) return base;

  const parts = cron.split(/\s+/);
  if (parts.length !== 5) {
    return { ...base, mode: "custom", customCron: cron };
  }
  const [minute = "*", hour = "*", dom = "*", month = "*", dow = "*"] = parts;
  if (month !== "*") {
    return { ...base, mode: "custom", customCron: cron };
  }

  const minStep = /^\*\/(\d+)$/.exec(minute);
  if (minStep && hour === "*" && dom === "*" && dow === "*") {
    return {
      ...base,
      mode: "interval",
      intervalValue: Number(minStep[1]),
      intervalUnit: "minutes",
    };
  }
  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (minute === "0" && hourStep && dom === "*" && dow === "*") {
    return { ...base, mode: "interval", intervalValue: Number(hourStep[1]), intervalUnit: "hours" };
  }
  const dayStep = /^\*\/(\d+)$/.exec(dom);
  if (minute === "0" && hour === "0" && dayStep && dow === "*") {
    return { ...base, mode: "interval", intervalValue: Number(dayStep[1]), intervalUnit: "days" };
  }

  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) {
    return { ...base, mode: "custom", customCron: cron };
  }
  const mNum = Number(minute);
  const hNum = Number(hour);
  if (mNum > 59 || hNum > 23) {
    return { ...base, mode: "custom", customCron: cron };
  }
  const time = `${pad2(hNum)}:${pad2(mNum)}`;

  if (dom === "*" && dow === "*") {
    return { ...base, mode: "daily", time };
  }
  if (dom === "*" && dow === "1-5") {
    return { ...base, mode: "weekdays", time };
  }
  if (dom === "*" && dow !== "*") {
    const parsedDays = parseWeekdayList(dow);
    if (parsedDays && parsedDays.length > 0) {
      return { ...base, mode: "weekly", time, weekdays: parsedDays };
    }
  }
  if (dow === "*" && /^\d+$/.test(dom)) {
    const dNum = Number(dom);
    if (dNum >= 1 && dNum <= 31) {
      return { ...base, mode: "monthly", time, monthDay: dNum };
    }
  }

  return { ...base, mode: "custom", customCron: cron };
}

export function defaultConfigForDate(dateKey: string): ScheduleDraftConfig {
  return {
    mode: "daily",
    time: "09:00",
    weekdays: [cronWeekdayFromDateKey(dateKey)],
    monthDay: parseDateKey(dateKey).day,
    onceDate: dateKey,
    intervalValue: 30,
    intervalUnit: "minutes",
    customCron: "0 9 * * *",
  };
}

export function formatSingleCron(cron: string): string {
  const trimmed = cron.trim();
  if (trimmed === "@once") return t`One-time`;
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5) return formatCron(trimmed);
  const [minute = "*", hour = "*", dom = "*", month = "*", dow = "*"] = parts;
  if (month !== "*") return formatCron(trimmed);

  const minStep = /^\*\/(\d+)$/.exec(minute);
  if (minStep && hour === "*" && dom === "*" && dow === "*") {
    const count = minStep[1] ?? "1";
    return t`Every ${count} min`;
  }
  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (minute === "0" && hourStep && dom === "*" && dow === "*") {
    const count = hourStep[1] ?? "1";
    return t`Every ${count} hr`;
  }
  if (minute === "0" && hour === "*" && dom === "*" && dow === "*") {
    return t`Hourly`;
  }
  const dayStep = /^\*\/(\d+)$/.exec(dom);
  if (minute === "0" && hour === "0" && dayStep && dow === "*") {
    const count = dayStep[1] ?? "1";
    return t`Every ${count} days`;
  }

  if (/^\d+$/.test(minute) && /^\d+$/.test(hour)) {
    const hhmm = `${pad2(Number(hour))}:${pad2(Number(minute))}`;
    if (dom === "*" && dow === "*") return t`Daily ${hhmm}`;
    if (dom === "*" && dow === "1-5") return t`Weekdays ${hhmm}`;
    if (dom === "*" && (dow === "0,6" || dow === "6,0")) return t`Weekends ${hhmm}`;
    if (dom === "*" && dow !== "*") {
      const parsed = parseWeekdayList(dow);
      if (parsed && parsed.length > 0) {
        parsed.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
        const shortLabels = getWeekdayShortLabels();
        const names = parsed.map((d) => shortLabels[(d + 6) % 7] ?? String(d));
        const dayList = names.join(", ");
        return t`Weekly (${dayList}) ${hhmm}`;
      }
    }
    if (dow === "*" && /^\d+$/.test(dom)) {
      const dayNum = Number(dom);
      return t`Monthly day ${dayNum} ${hhmm}`;
    }
  }

  return formatCron(trimmed);
}

export function formatRoutineSchedule(routine: Routine): string {
  if (routine.crons.length > 0) {
    return routine.crons.map(formatSingleCron).join(" · ");
  }
  if (routine.watch) return t`Watch condition`;
  if (routine.webhookEnabled) return t`Webhook trigger`;
  if (routine.githubEnabled) return t`GitHub event`;
  if (routine.messageProvider) return t`Message event`;
  if (routine.emailSenders) return t`Email trigger`;
  return t`No trigger configured`;
}

export function previewNextCronRuns(
  cron: string,
  timeZone: string,
  count = 3,
  from = new Date(),
): { valid: boolean; dates: Date[]; error?: string } {
  const trimmed = cron.trim();
  if (!trimmed) {
    return { valid: false, dates: [], error: t`Enter a Cron expression` };
  }
  if (trimmed === "@once") {
    return { valid: true, dates: [] };
  }
  const zone = validTimezoneOrUtc(timeZone);
  const dates: Date[] = [];
  let cursor = from;
  for (let i = 0; i < count; i++) {
    try {
      const next = nextCronDate(trimmed, cursor, zone);
      dates.push(next);
      cursor = next;
    } catch {
      return {
        valid: false,
        dates: [],
        error: t`Invalid Cron expression (expected 5 fields, e.g. 0 9 * * 1-5)`,
      };
    }
  }
  return { valid: true, dates };
}

function mapRunStatusToEntryStatus(run: RoutineRun): CalendarEntryStatus {
  switch (run.status) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return run.error ? "failed" : "completed";
    case "queued":
    case "running":
    case "leased":
    case "waiting_input":
    case "waiting_takeover":
      return "running";
  }
}

function mapWorkflowRunStatusToEntryStatus(status: string): CalendarEntryStatus {
  if (status === "succeeded") return "completed";
  if (status === "failed" || status === "cancelled") return "failed";
  return "running";
}

function scheduledWorkflowToVirtualRoutine(
  wf: ScheduledWorkflowProjection,
  fallbackZone: string,
): Routine {
  const crons = wf.cron ? [wf.cron] : wf.scheduleMode === "once" ? ["@once"] : [];
  return {
    id: `wf:${wf.workflowId}`,
    botId: "",
    groupId: null,
    name: wf.name,
    prompt: wf.description,
    crons,
    timezone: wf.scheduleTimezone || fallbackZone,
    active: true,
    notify: false,
    inChat: false,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    emailSenders: null,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    watch: null,
    lastRunAt: wf.latestRun?.startedAt ?? null,
    nextRunAt: wf.nextRunAt,
    endsAt: null,
    createdAt: wf.latestRun?.startedAt ?? new Date().toISOString(),
    editable: false,
    runsAs: null,
    scheduleDelayed: false,
  } as Routine;
}

export function projectCalendarEntries({
  routines,
  runsByRoutineId,
  workflowRunsByRoutineId,
  scheduledWorkflows = [],
  rangeStart,
  rangeEnd,
  visibleDateKeys,
  now,
  viewerTimeZone,
}: {
  routines: readonly Routine[];
  runsByRoutineId: ReadonlyMap<string, readonly RoutineRun[]>;
  workflowRunsByRoutineId?: ReadonlyMap<string, readonly RoutineWorkflowRunRecord[]>;
  scheduledWorkflows?: readonly ScheduledWorkflowProjection[];
  rangeStart: Date;
  rangeEnd: Date;
  visibleDateKeys: ReadonlySet<string>;
  now: Date;
  viewerTimeZone: string;
}): Map<string, CalendarEntry[]> {
  const zone = validTimezoneOrUtc(viewerTimeZone);
  const byDay = new Map<string, CalendarEntry[]>();
  const actualRunTimesByRoutine = new Map<string, number[]>();
  const workflowByVirtualId = new Map<string, ScheduledWorkflowProjection>();

  function pushEntry(entry: CalendarEntry) {
    if (!visibleDateKeys.has(entry.dateKey)) return;
    const list = byDay.get(entry.dateKey);
    if (list) list.push(entry);
    else byDay.set(entry.dateKey, [entry]);
  }

  const allRoutines: Routine[] = [...routines];
  const routineOwnedWorkflowRunIds = new Set<string>();
  if (workflowRunsByRoutineId) {
    for (const wfRuns of workflowRunsByRoutineId.values()) {
      for (const item of wfRuns) {
        routineOwnedWorkflowRunIds.add(item.workflowRunId);
      }
    }
  }
  for (const wf of scheduledWorkflows) {
    const virtual = scheduledWorkflowToVirtualRoutine(wf, zone);
    workflowByVirtualId.set(virtual.id, wf);
    allRoutines.push(virtual);
  }

  for (const routine of allRoutines) {
    const projectedWorkflow = workflowByVirtualId.get(routine.id) ?? null;
    const runs = projectedWorkflow ? [] : (runsByRoutineId.get(routine.id) ?? []);
    for (const run of runs) {
      const atIso = run.startedAt ?? run.createdAt;
      const at = new Date(atIso);
      const ms = at.getTime();
      if (!Number.isFinite(ms)) continue;
      if (ms < rangeStart.getTime() || ms > rangeEnd.getTime()) continue;

      const dateKey = toDateKey(at, zone);
      const times = actualRunTimesByRoutine.get(routine.id) ?? [];
      times.push(ms);
      actualRunTimesByRoutine.set(routine.id, times);

      pushEntry({
        id: `run:${run.id}`,
        routineId: routine.id,
        routine,
        botId: routine.botId,
        at,
        dateKey,
        timeLabel: formatClockHHMM(at, zone),
        status: mapRunStatusToEntryStatus(run),
        isPastRun: true,
        runId: run.id,
        messageId: run.messageId,
        groupId: run.groupId,
        error: run.error,
        lateSince: run.lateSince,
      });
    }

    const wfRuns = projectedWorkflow
      ? projectedWorkflow.latestRun &&
        !routineOwnedWorkflowRunIds.has(projectedWorkflow.latestRun.id)
        ? [
            {
              workflowRunId: projectedWorkflow.latestRun.id,
              workflowId: projectedWorkflow.workflowId,
              workflowName: projectedWorkflow.name,
              status: projectedWorkflow.latestRun.status as RoutineWorkflowRunRecord["status"],
              startedAt: projectedWorkflow.latestRun.startedAt,
              updatedAt:
                projectedWorkflow.latestRun.finishedAt ?? projectedWorkflow.latestRun.startedAt,
              error: projectedWorkflow.latestRun.error,
            },
          ]
        : []
      : (workflowRunsByRoutineId?.get(routine.id) ?? []);

    for (const wfRun of wfRuns) {
      const at = new Date(wfRun.startedAt);
      const ms = at.getTime();
      if (!Number.isFinite(ms) || ms < rangeStart.getTime() || ms > rangeEnd.getTime()) continue;
      const dateKey = toDateKey(at, zone);
      const times = actualRunTimesByRoutine.get(routine.id) ?? [];
      times.push(ms);
      actualRunTimesByRoutine.set(routine.id, times);
      pushEntry({
        id: `wfrun:${routine.id}:${wfRun.workflowRunId}`,
        routineId: routine.id,
        routine,
        botId: routine.botId,
        at,
        dateKey,
        timeLabel: formatClockHHMM(at, zone),
        status: mapWorkflowRunStatusToEntryStatus(wfRun.status),
        isPastRun: true,
        runId: wfRun.workflowRunId,
        error: wfRun.error,
        scheduledWorkflow: projectedWorkflow,
      });
    }

    if (routine.crons.length === 0) continue;

    if (isOneShotRoutineCrons(routine.crons)) {
      if (!routine.nextRunAt) continue;
      const at = new Date(routine.nextRunAt);
      const ms = at.getTime();
      if (!Number.isFinite(ms) || ms < rangeStart.getTime() || ms > rangeEnd.getTime()) continue;
      const actualTimes = actualRunTimesByRoutine.get(routine.id) ?? [];
      if (actualTimes.some((t) => Math.abs(t - ms) <= RUN_DEDUP_WINDOW_MS)) continue;

      const dateKey = toDateKey(at, zone);
      pushEntry({
        id: `once:${routine.id}:${ms}`,
        routineId: routine.id,
        routine,
        botId: routine.botId,
        at,
        dateKey,
        timeLabel: formatClockHHMM(at, zone),
        status: routine.active ? "planned" : "paused",
        isPastRun: false,
        scheduledWorkflow: projectedWorkflow,
      });
      continue;
    }

    const routineEndMs = routine.endsAt ? Date.parse(routine.endsAt) : Number.POSITIVE_INFINITY;
    const effectiveEndMs = Math.min(rangeEnd.getTime(), routineEndMs);
    const startCursorMs = Math.max(rangeStart.getTime(), now.getTime()) - 1_000;
    if (startCursorMs >= effectiveEndMs) continue;

    const routineZone = validTimezoneOrUtc(routine.timezone || zone);
    const actualTimes = actualRunTimesByRoutine.get(routine.id) ?? [];
    const seenDatesCount = new Map<string, number>();
    let totalEmitted = 0;

    for (const cron of routine.crons) {
      let cursor = new Date(startCursorMs);
      while (totalEmitted < MAX_OCCURRENCES_PER_RANGE) {
        let next: Date;
        try {
          next = nextCronDate(cron, cursor, routineZone);
        } catch {
          break;
        }
        const ms = next.getTime();
        if (ms > effectiveEndMs) break;
        cursor = next;

        if (actualTimes.some((t) => Math.abs(t - ms) <= RUN_DEDUP_WINDOW_MS)) continue;

        const dateKey = toDateKey(next, zone);
        const dayCount = seenDatesCount.get(dateKey) ?? 0;
        if (dayCount >= MAX_OCCURRENCES_PER_DAY) {
          continue;
        }
        seenDatesCount.set(dateKey, dayCount + 1);
        totalEmitted += 1;

        pushEntry({
          id: `proj:${routine.id}:${ms}`,
          routineId: routine.id,
          routine,
          botId: routine.botId,
          at: next,
          dateKey,
          timeLabel: formatClockHHMM(next, zone),
          status: routine.active ? "planned" : "paused",
          isPastRun: false,
          scheduledWorkflow: projectedWorkflow,
        });
      }
    }
  }

  for (const entries of byDay.values()) {
    entries.sort(
      (a, b) => a.at.getTime() - b.at.getTime() || a.routine.name.localeCompare(b.routine.name),
    );
  }

  return byDay;
}

export function formatRelativeDate(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return t`Today`;
  if (dateKey === addDaysToKey(todayKey, 1)) return t`Tomorrow`;
  if (dateKey === addDaysToKey(todayKey, -1)) return t`Yesterday`;
  return formatDayMonthLabel(dateKey);
}

export function buildUpcomingEntries(
  routines: readonly Routine[],
  now: Date,
  viewerTimeZone: string,
  limit = 12,
  scheduledWorkflows: readonly ScheduledWorkflowProjection[] = [],
): UpcomingScheduleEntry[] {
  const zone = validTimezoneOrUtc(viewerTimeZone);
  const todayKey = toDateKey(now, zone);
  const horizonEndMs = now.getTime() + 14 * 86_400_000;
  const items: UpcomingScheduleEntry[] = [];
  const workflowByVirtualId = new Map<string, ScheduledWorkflowProjection>();
  const allRoutines: Routine[] = [...routines];
  for (const wf of scheduledWorkflows) {
    const virtual = scheduledWorkflowToVirtualRoutine(wf, zone);
    workflowByVirtualId.set(virtual.id, wf);
    allRoutines.push(virtual);
  }

  for (const routine of allRoutines) {
    if (!routine.active) continue;
    const projectedWorkflow = workflowByVirtualId.get(routine.id) ?? null;
    const scheduleLabel = formatRoutineSchedule(routine);

    if (isOneShotRoutineCrons(routine.crons)) {
      if (!routine.nextRunAt) continue;
      const at = new Date(routine.nextRunAt);
      if (!Number.isFinite(at.getTime()) || at.getTime() <= now.getTime()) continue;
      const dateKey = toDateKey(at, zone);
      const timeLabel = formatClockHHMM(at, zone);
      items.push({
        id: `up:${routine.id}:${at.getTime()}`,
        routineId: routine.id,
        routine,
        botId: routine.botId,
        at,
        dateKey,
        timeLabel,
        relativeLabel: `${formatRelativeDate(dateKey, todayKey)} ${timeLabel}`,
        scheduleLabel,
        scheduledWorkflow: projectedWorkflow,
      });
      continue;
    }

    if (routine.crons.length === 0) continue;

    const routineZone = validTimezoneOrUtc(routine.timezone || zone);
    const endLimitMs = routine.endsAt
      ? Math.min(horizonEndMs, Date.parse(routine.endsAt))
      : horizonEndMs;
    const candidateDates: Date[] = [];

    if (routine.nextRunAt) {
      const next = new Date(routine.nextRunAt);
      if (
        Number.isFinite(next.getTime()) &&
        next.getTime() > now.getTime() &&
        next.getTime() <= endLimitMs
      ) {
        candidateDates.push(next);
      }
    }

    for (const cron of routine.crons) {
      let cursor = candidateDates.length > 0 ? (candidateDates[0] ?? now) : now;
      let steps = 0;
      while (steps < 3 && candidateDates.length < 4) {
        try {
          const next = nextCronDate(cron, cursor, routineZone);
          if (next.getTime() > endLimitMs) break;
          if (!candidateDates.some((d) => Math.abs(d.getTime() - next.getTime()) < 30_000)) {
            candidateDates.push(next);
          }
          cursor = next;
          steps += 1;
        } catch {
          break;
        }
      }
    }

    for (const at of candidateDates.slice(0, 3)) {
      const dateKey = toDateKey(at, zone);
      const timeLabel = formatClockHHMM(at, zone);
      items.push({
        id: `up:${routine.id}:${at.getTime()}`,
        routineId: routine.id,
        routine,
        botId: routine.botId,
        at,
        dateKey,
        timeLabel,
        relativeLabel: `${formatRelativeDate(dateKey, todayKey)} ${timeLabel}`,
        scheduleLabel,
        scheduledWorkflow: projectedWorkflow,
      });
    }
  }

  items.sort((a, b) => a.at.getTime() - b.at.getTime());
  return items.slice(0, limit);
}
