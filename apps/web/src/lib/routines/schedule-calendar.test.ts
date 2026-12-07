import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { Routine, RoutineRun } from "@opendesignbot/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addDaysToKey,
  buildCronFromConfig,
  buildUpcomingEntries,
  formatDayMonthLabel,
  formatRangeTitle,
  formatRelativeDate,
  formatRoutineSchedule,
  formatSingleCron,
  getMonthGridDays,
  getRangeBounds,
  getWeekDateKeys,
  getWeekdayChipOptions,
  getWeekdayShortLabels,
  parseConfigFromRoutine,
  previewNextCronRuns,
  projectCalendarEntries,
  shiftAnchorKey,
  startOfWeekMondayKey,
  WEEKDAY_SHORT_DESCRIPTORS,
} from "./schedule-calendar";

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

function makeRoutine(overrides: Partial<Routine> = {}): Routine {
  return {
    id: "rt-1",
    botId: "bot-1",
    name: "每日早报",
    prompt: "汇总今日待办与重点新闻",
    crons: ["30 8 * * *"],
    timezone: "Asia/Shanghai",
    active: true,
    notify: true,
    inChat: false,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    emailSenders: null,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    watch: null,
    watchState: null,
    lastRunAt: null,
    nextRunAt: "2026-12-02T00:30:00.000Z", // 08:30 CST
    endsAt: null,
    createdAt: "2026-11-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeRun(overrides: Partial<RoutineRun> = {}): RoutineRun {
  return {
    id: "run-1",
    botId: "bot-1",
    groupId: null,
    status: "completed",
    error: null,
    createdAt: "2026-12-01T00:30:02.000Z",
    startedAt: "2026-12-01T00:30:05.000Z", // 08:30:05 CST
    lateSince: null,
    completedAt: "2026-12-01T00:31:00.000Z",
    messageId: "msg-1",
    ...overrides,
  };
}

describe("schedule-calendar date & grid helpers", () => {
  it("computes Monday-first week keys around Tuesday 2026-12-01", () => {
    expect(startOfWeekMondayKey("2026-12-01")).toBe("2026-11-30");
    expect(getWeekDateKeys("2026-12-01")).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
  });

  it("renders 35 cells for Dec 2026 (Mon 11/30 to Sun 01/03)", () => {
    const cells = getMonthGridDays("2026-12-01");
    expect(cells).toHaveLength(35);
    expect(cells[0]?.dateKey).toBe("2026-11-30");
    expect(cells[0]?.inMonth).toBe(false);
    expect(cells[1]?.dateKey).toBe("2026-12-01");
    expect(cells[1]?.inMonth).toBe(true);
    expect(cells.at(-1)?.dateKey).toBe("2027-01-03");
    expect(cells.at(-1)?.inMonth).toBe(false);
  });

  it("uses 42 cells when a month spans 6 calendar weeks (e.g. Nov 2026)", () => {
    const cells = getMonthGridDays("2026-11-01");
    expect(cells).toHaveLength(42);
    expect(cells[0]?.dateKey).toBe("2026-10-26");
    expect(cells[6]?.dateKey).toBe("2026-11-01");
  });

  it("shifts anchors and formats locale-aware range titles correctly", () => {
    expect(addDaysToKey("2026-11-30", 2)).toBe("2026-12-02");
    expect(shiftAnchorKey("week", "2026-12-01", 1)).toBe("2026-12-08");
    expect(shiftAnchorKey("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(formatRangeTitle("day", "2026-12-01", "2026-12-01")).toBe("Dec 1 Tue");
    expect(formatRangeTitle("week", "2026-12-01", "2026-12-01")).toBe("Nov 30 – Dec 6");
    expect(formatRangeTitle("month", "2026-12-01", "2026-12-01")).toBe("December 2026");
    expect(formatDayMonthLabel("2026-12-01")).toBe("Dec 1");
    expect(getWeekdayShortLabels()).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(getWeekdayChipOptions().map((o) => o.label)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);

    const todayMsg = msg`Today`;
    i18n.load("zh-CN", {
      [WEEKDAY_SHORT_DESCRIPTORS[1]!.id ?? "Tue"]: "周二",
      [todayMsg.id ?? "Today"]: "今天",
    });
    i18n.activate("zh-CN");
    expect(formatRangeTitle("day", "2026-12-01", "2026-12-01")).toBe("12月1日 周二");
    expect(formatRangeTitle("week", "2026-12-01", "2026-12-01")).toBe("11月30日 – 12月6日");
    expect(formatRangeTitle("month", "2026-12-01", "2026-12-01")).toBe("2026年12月");
    expect(formatRelativeDate("2026-12-01", "2026-12-01")).toBe("今天");
  });

  it("formats cron and routine schedules using active locale", () => {
    expect(formatSingleCron("30 8 * * *")).toBe("Daily 08:30");
    expect(formatSingleCron("0 9 * * 1-5")).toBe("Weekdays 09:00");
    expect(formatSingleCron("0 10 * * 1,3")).toBe("Weekly (Mon, Wed) 10:00");
    expect(
      formatRoutineSchedule(
        makeRoutine({
          crons: [],
          watch: { kind: "http", url: "https://example.com", everyMinutes: 5, loud: false },
        }),
      ),
    ).toBe("Watch condition");
    expect(formatRoutineSchedule(makeRoutine({ crons: [] }))).toBe("No trigger configured");
  });
});

describe("schedule-calendar cron builder and parser", () => {
  it("builds and parses daily, weekdays, weekly, monthly, interval and custom configs", () => {
    const tz = "Asia/Shanghai";
    const dailyCron = buildCronFromConfig({
      mode: "daily",
      time: "08:30",
      weekdays: [1],
      monthDay: 1,
      onceDate: "2026-12-02",
      intervalValue: 10,
      intervalUnit: "minutes",
      customCron: "",
    });
    expect(dailyCron).toBe("30 8 * * *");
    expect(
      parseConfigFromRoutine(makeRoutine({ crons: [dailyCron] }), "2026-12-01", tz),
    ).toMatchObject({
      mode: "daily",
      time: "08:30",
    });

    const weekdaysCron = buildCronFromConfig({
      mode: "weekdays",
      time: "09:00",
      weekdays: [1],
      monthDay: 1,
      onceDate: "2026-12-02",
      intervalValue: 1,
      intervalUnit: "hours",
      customCron: "",
    });
    expect(weekdaysCron).toBe("0 9 * * 1-5");
    expect(
      parseConfigFromRoutine(makeRoutine({ crons: [weekdaysCron] }), "2026-12-01", tz),
    ).toMatchObject({
      mode: "weekdays",
      time: "09:00",
    });

    const weeklyCron = buildCronFromConfig({
      mode: "weekly",
      time: "15:30",
      weekdays: [5, 1, 0],
      monthDay: 1,
      onceDate: "2026-12-02",
      intervalValue: 1,
      intervalUnit: "hours",
      customCron: "",
    });
    expect(weeklyCron).toBe("30 15 * * 1,5,0");
    const parsedWeekly = parseConfigFromRoutine(
      makeRoutine({ crons: [weeklyCron] }),
      "2026-12-01",
      tz,
    );
    expect(parsedWeekly.mode).toBe("weekly");
    expect(parsedWeekly.time).toBe("15:30");
    expect(parsedWeekly.weekdays).toEqual([1, 5, 0]);

    const monthlyCron = buildCronFromConfig({
      mode: "monthly",
      time: "10:15",
      weekdays: [1],
      monthDay: 15,
      onceDate: "2026-12-02",
      intervalValue: 1,
      intervalUnit: "hours",
      customCron: "",
    });
    expect(monthlyCron).toBe("15 10 15 * *");
    expect(
      parseConfigFromRoutine(makeRoutine({ crons: [monthlyCron] }), "2026-12-01", tz),
    ).toMatchObject({
      mode: "monthly",
      time: "10:15",
      monthDay: 15,
    });

    const intervalCron = buildCronFromConfig({
      mode: "interval",
      time: "09:00",
      weekdays: [1],
      monthDay: 1,
      onceDate: "2026-12-02",
      intervalValue: 4,
      intervalUnit: "hours",
      customCron: "",
    });
    expect(intervalCron).toBe("0 */4 * * *");
    expect(
      parseConfigFromRoutine(makeRoutine({ crons: [intervalCron] }), "2026-12-01", tz),
    ).toMatchObject({
      mode: "interval",
      intervalValue: 4,
      intervalUnit: "hours",
    });
  });

  it("validates cron previews and rejects malformed expressions", () => {
    const valid = previewNextCronRuns(
      "0 9 * * 1-5",
      "Asia/Shanghai",
      3,
      new Date("2026-12-01T00:00:00Z"),
    );
    expect(valid.valid).toBe(true);
    expect(valid.dates).toHaveLength(3);

    const invalid = previewNextCronRuns("not a cron", "Asia/Shanghai", 3);
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toBeTruthy();
  });
});

describe("projectCalendarEntries & buildUpcomingEntries", () => {
  it("merges actual past runs and future projected occurrences without duplicates", () => {
    const tz = "Asia/Shanghai";
    // Dec 1, 2026 12:00 CST = 04:00 UTC
    const now = new Date("2026-12-01T04:00:00.000Z");
    const bounds = getRangeBounds("week", "2026-12-01", tz);
    const routine = makeRoutine({ id: "r-daily", crons: ["30 8 * * *"] });
    const paused = makeRoutine({
      id: "r-paused",
      name: "周末复盘",
      crons: ["0 16 * * 5"],
      active: false,
    });
    const oneShot = makeRoutine({
      id: "r-once",
      name: "一次性发布提醒",
      crons: ["@once"],
      nextRunAt: "2026-12-03T06:00:00.000Z", // Dec 3 14:00 CST
    });

    const runsByRoutineId = new Map<string, RoutineRun[]>([
      [
        "r-daily",
        [
          makeRun({
            id: "run-mon",
            status: "failed",
            error: "Provider rate limit",
            startedAt: "2026-11-30T00:30:04.000Z",
          }),
          makeRun({
            id: "run-tue",
            status: "completed",
            startedAt: "2026-12-01T00:30:02.000Z",
          }),
        ],
      ],
    ]);

    const projected = projectCalendarEntries({
      routines: [routine, paused, oneShot],
      runsByRoutineId,
      rangeStart: bounds.start,
      rangeEnd: bounds.end,
      visibleDateKeys: new Set(bounds.dateKeys),
      now,
      viewerTimeZone: tz,
    });

    expect(projected.get("2026-11-30")?.[0]).toMatchObject({
      status: "failed",
      timeLabel: "08:30",
      isPastRun: true,
    });
    expect(projected.get("2026-12-01")?.[0]).toMatchObject({
      status: "completed",
      timeLabel: "08:30",
      isPastRun: true,
    });
    // Wednesday..Sunday planned for daily routine
    expect(projected.get("2026-12-02")?.[0]).toMatchObject({
      status: "planned",
      timeLabel: "08:30",
      isPastRun: false,
    });
    // Thursday has both 08:30 daily and 14:00 oneShot
    expect(projected.get("2026-12-03")?.map((e) => e.routineId)).toEqual(["r-daily", "r-once"]);
    // Friday has paused 16:00 alongside active 08:30
    expect(projected.get("2026-12-04")?.map((e) => e.status)).toEqual(["planned", "paused"]);
  });

  it("respects routine endsAt cutoff and high-frequency per-day cap", () => {
    const tz = "Asia/Shanghai";
    const now = new Date("2026-12-01T00:00:00.000Z");
    const bounds = getRangeBounds("week", "2026-12-01", tz);
    const frequent = makeRoutine({
      id: "r-freq",
      crons: ["*/5 * * * *"],
      endsAt: "2026-12-02T15:59:59.000Z", // end of Dec 2 CST
    });

    const projected = projectCalendarEntries({
      routines: [frequent],
      runsByRoutineId: new Map(),
      rangeStart: bounds.start,
      rangeEnd: bounds.end,
      visibleDateKeys: new Set(bounds.dateKeys),
      now,
      viewerTimeZone: tz,
    });

    expect((projected.get("2026-12-01") ?? []).length).toBeLessThanOrEqual(6);
    expect(projected.get("2026-12-03")).toBeUndefined();
  });

  it("builds chronologically sorted upcoming runs across active routines", () => {
    const tz = "Asia/Shanghai";
    const now = new Date("2026-12-01T00:00:00.000Z"); // 08:00 CST
    const r1 = makeRoutine({
      id: "r1",
      name: "Daily source check",
      crons: ["30 8 * * *"],
      nextRunAt: "2026-12-01T00:30:00.000Z", // Today 08:30 CST
    });
    const r2 = makeRoutine({
      id: "r2",
      name: "Morning launch brief",
      crons: ["0 9 * * 1-5"],
      nextRunAt: "2026-12-01T01:00:00.000Z", // Today 09:00 CST
    });
    const rPaused = makeRoutine({
      id: "r3",
      name: "Paused item",
      active: false,
      crons: ["0 7 * * *"],
      nextRunAt: null,
    });

    const upcoming = buildUpcomingEntries([r2, r1, rPaused], now, tz, 6);
    expect(upcoming.length).toBeGreaterThanOrEqual(4);
    expect(upcoming[0]?.routineId).toBe("r1");
    expect(upcoming[0]?.relativeLabel).toBe("Today 08:30");
    expect(upcoming[1]?.routineId).toBe("r2");
    expect(upcoming[1]?.relativeLabel).toBe("Today 09:00");
    expect(upcoming.some((item) => item.routineId === "r3")).toBe(false);
  });
});
