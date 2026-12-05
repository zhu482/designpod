import type { Bot, Group, Routine, RoutineRun } from "@opendesignbot/contracts";
import { formatRoutineRunAt, normalizeRunError, routineRunAt } from "@opendesignbot/core";
import { translateRunError } from "@opendesignbot/i18n/run-error";
import {
  BotAvatar,
  Button,
  FailureStateCard,
  humanizeUiError,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  toast,
} from "@opendesignbot/ui-web";
import {
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RefreshCw as RotateCw,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import type { RoutineFeedState } from "../../../lib/routines/routine-extras-api";
import { routineExtrasApi } from "../../../lib/routines/routine-extras-api";
import type {
  CalendarEntry,
  CalendarViewMode,
  MonthGridCell,
} from "../../../lib/routines/schedule-calendar";
import {
  buildUpcomingEntries,
  formatDayMonthLabel,
  formatRangeTitle,
  formatRelativeDateZh,
  formatRoutineScheduleZh,
  getMonthGridDays,
  getRangeBounds,
  getWeekDateKeys,
  parseDateKey,
  projectCalendarEntries,
  resolveViewerTimeZone,
  shiftAnchorKey,
  toDateKey,
  WEEKDAY_SHORT_ZH,
} from "../../../lib/routines/schedule-calendar";
import { ShellTopBarSlot } from "../shell-topbar-context";
import { LoomScheduleTaskModal } from "./LoomScheduleTaskModal";
import type { ScheduleTaskSubmitInput } from "./use-loom-schedule";
import { useLoomSchedule } from "./use-loom-schedule";

const TAB_OPTIONS: ReadonlyArray<{ id: CalendarViewMode; label: string }> = [
  { id: "day", label: "日" },
  { id: "week", label: "周" },
  { id: "month", label: "月" },
];

type InspectorListTab = "upcoming" | "all";

function EntryStatusIcon({ status }: { status: CalendarEntry["status"] }) {
  if (status === "completed") {
    return (
      <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />
    );
  }
  if (status === "failed") {
    return (
      <X className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
    );
  }
  if (status === "running") {
    return (
      <Loader2
        className="size-3.5 shrink-0 animate-spin text-warning"
        aria-hidden="true"
      />
    );
  }
  if (status === "paused") {
    return (
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full border border-muted-foreground/70"
      />
    );
  }
  return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />;
}

function statusPillLabel(routine: Routine): { label: string; dotClass: string } {
  if (routine.active) {
    return { label: "启用中", dotClass: "bg-success" };
  }
  return { label: "已暂停", dotClass: "bg-muted-foreground/50" };
}

function runStatusLabelZh(run: RoutineRun): { label: string; textClass: string } {
  switch (run.status) {
    case "completed":
      return { label: "已完成", textClass: "text-success" };
    case "failed":
      return { label: "失败", textClass: "text-destructive" };
    case "cancelled":
      return { label: "已取消", textClass: "text-muted-foreground" };
    case "queued":
    case "running":
    case "leased":
    case "waiting_input":
    case "waiting_takeover":
      return { label: "运行中", textClass: "text-warning" };
  }
}

export function LoomScheduleView({
  bots,
  groups = [],
  rpc,
  viewerTimezone,
  activeBotId,
  messageProviders,
  inboundOrigin,
  initialRoutineId,
  onConsumeInitialRoutine,
  initialDraft,
  onConsumeInitialDraft,
  onOpenBotChat,
  onOpenGroupChat,
  onBotUpdated,
  onRoutineMutated,
}: {
  bots: readonly Bot[];
  groups?: readonly Group[];
  rpc: ReturnType<typeof createSpaceRpc>;
  viewerTimezone?: string | null;
  activeBotId?: string;
  messageProviders?: string[];
  inboundOrigin?: string;
  initialRoutineId?: string | null;
  onConsumeInitialRoutine?: () => void;
  initialDraft?: { name: string; prompt: string; botId?: string } | null;
  onConsumeInitialDraft?: () => void;
  onOpenBotChat: (botId: string, messageId?: string) => void;
  onOpenGroupChat: (groupId: string, messageId?: string) => void;
  onBotUpdated?: (botId: string, patch: Partial<Bot>) => void;
  onRoutineMutated?: (botId: string) => void;
}) {
  const tz = resolveViewerTimeZone(viewerTimezone);
  const {
    now,
    routines,
    runsByRoutineId,
    extrasByRoutineId,
    isLoading,
    isError,
    busyIds,
    refresh,
    createTask,
    updateTask,
    toggleTaskActive,
    runTaskNow,
    deleteTask,
    resendDelivery,
    testWebhook,
  } = useLoomSchedule({ bots, rpc, onMutated: onRoutineMutated, onBotUpdated });

  const todayKey = toDateKey(now, tz);
  const [viewMode, setViewMode] = useState<CalendarViewMode>("week");
  const [anchorKey, setAnchorKey] = useState<string>(() => todayKey);
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => todayKey);
  const [selectedRoutineId, setSelectedRoutineId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorListTab>("upcoming");
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [resendingRunId, setResendingRunId] = useState<string | null>(null);
  const [feedOpen, setFeedOpen] = useState(false);
  const [feedState, setFeedState] = useState<RoutineFeedState | null>(null);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedBotFilter, setFeedBotFilter] = useState("all");
  const [actionError, setActionError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalDefaultDateKey, setModalDefaultDateKey] = useState<string>(() => todayKey);
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null);
  const [pendingDraft, setPendingDraft] = useState<{
    name: string;
    prompt: string;
    botId?: string;
  } | null>(null);

  const activeBots = useMemo(() => bots.filter((b) => !b.archivedAt), [bots]);
  const botById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots]);
  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);

  const rangeBounds = useMemo(
    () => getRangeBounds(viewMode, anchorKey, tz),
    [anchorKey, tz, viewMode],
  );

  const entriesByDay = useMemo(
    () =>
      projectCalendarEntries({
        routines,
        runsByRoutineId,
        rangeStart: rangeBounds.start,
        rangeEnd: rangeBounds.end,
        visibleDateKeys: new Set(rangeBounds.dateKeys),
        now,
        viewerTimeZone: tz,
      }),
    [routines, now, rangeBounds.dateKeys, rangeBounds.end, rangeBounds.start, runsByRoutineId, tz],
  );

  const upcomingEntries = useMemo(
    () => buildUpcomingEntries(routines, now, tz, 16),
    [routines, now, tz],
  );

  const selectedRoutine = useMemo(() => {
    if (selectedRoutineId) {
      const found = routines.find((r) => r.id === selectedRoutineId);
      if (found) return found;
    }
    if (upcomingEntries[0]) {
      return upcomingEntries[0].routine;
    }
    return routines[0] ?? null;
  }, [routines, selectedRoutineId, upcomingEntries]);

  const selectedRoutineRuns = useMemo(() => {
    if (!selectedRoutine) return [] as readonly RoutineRun[];
    return runsByRoutineId.get(selectedRoutine.id) ?? [];
  }, [runsByRoutineId, selectedRoutine]);

  const selectedRoutineExtras = selectedRoutine
    ? (extrasByRoutineId[selectedRoutine.id] ?? null)
    : null;

  const selectedHistoryItems = useMemo(() => {
    type TimelineItem =
      | { kind: "run"; atMs: number; run: RoutineRun }
      | {
          kind: "activity";
          atMs: number;
          id: string;
          activityKind: "skipped" | "ignored" | "handoff";
          at: string;
          reason: string;
          detail?: string;
        };
    const runs: TimelineItem[] = selectedRoutineRuns.map((run) => ({
      kind: "run",
      atMs: Date.parse(routineRunAt(run)) || 0,
      run,
    }));
    const activities: TimelineItem[] = (selectedRoutineExtras?.activity ?? []).map((item) => ({
      kind: "activity",
      atMs: Date.parse(item.at) || 0,
      id: item.id,
      activityKind: item.kind,
      at: item.at,
      reason: item.reason,
      detail: item.detail,
    }));
    return [...runs, ...activities].sort((a, b) => b.atMs - a.atMs);
  }, [selectedRoutineExtras?.activity, selectedRoutineRuns]);

  const deliveryByRunId = useMemo(
    () => new Map((selectedRoutineExtras?.deliveries ?? []).map((d) => [d.runId, d])),
    [selectedRoutineExtras?.deliveries],
  );

  useEffect(() => {
    setHistoryExpanded(false);
  }, [selectedRoutine?.id]);

  useEffect(() => {
    if (!feedOpen || feedState !== null) return;
    setFeedBusy(true);
    void routineExtrasApi
      .getFeed()
      .then((res) => setFeedState(res))
      .catch(() => undefined)
      .finally(() => setFeedBusy(false));
  }, [feedOpen, feedState]);

  const resolvedFeedUrl = useMemo(() => {
    if (!feedState?.enabled || !feedState.url) return "";
    if (feedBotFilter === "all") return feedState.url;
    const sep = feedState.url.includes("?") ? "&" : "?";
    return `${feedState.url}${sep}botId=${encodeURIComponent(feedBotFilter)}`;
  }, [feedBotFilter, feedState]);

  const rangeTitle = formatRangeTitle(viewMode, anchorKey, todayKey);
  const weekKeys = useMemo(() => getWeekDateKeys(anchorKey), [anchorKey]);
  const monthCells = useMemo(() => getMonthGridDays(anchorKey), [anchorKey]);
  const monthRowClass = monthCells.length > 35 ? "grid-rows-6" : "grid-rows-5";

  function openCreateModal(dateKey = selectedDateKey) {
    setActionError(null);
    setEditingRoutine(null);
    setPendingDraft(null);
    setModalDefaultDateKey(dateKey);
    setModalOpen(true);
  }

  function openEditModal(routine: Routine) {
    setActionError(null);
    setEditingRoutine(routine);
    setPendingDraft(null);
    setModalDefaultDateKey(selectedDateKey);
    setModalOpen(true);
  }

  useEffect(() => {
    if (!initialRoutineId || isLoading) return;
    const found = routines.find((r) => r.id === initialRoutineId);
    if (found) {
      setSelectedRoutineId(found.id);
      if (found.nextRunAt) {
        const nextKey = toDateKey(new Date(found.nextRunAt), tz);
        setSelectedDateKey(nextKey);
      }
      setActionError(null);
      setEditingRoutine(found);
      setPendingDraft(null);
      setModalOpen(true);
    }
    onConsumeInitialRoutine?.();
  }, [initialRoutineId, isLoading, onConsumeInitialRoutine, routines, tz]);

  useEffect(() => {
    if (!initialDraft) return;
    setActionError(null);
    setEditingRoutine(null);
    setPendingDraft(initialDraft);
    setModalDefaultDateKey(todayKey);
    setModalOpen(true);
    onConsumeInitialDraft?.();
  }, [initialDraft, onConsumeInitialDraft, todayKey]);

  async function handleModalSubmit(input: ScheduleTaskSubmitInput, editing: Routine | null) {
    const saved = editing ? await updateTask(editing, input) : await createTask(input);
    setSelectedRoutineId(saved.id);
    if (saved.nextRunAt) {
      const nextKey = toDateKey(new Date(saved.nextRunAt), tz);
      setSelectedDateKey(nextKey);
    }
  }

  async function handleRunNow(routine: Routine) {
    setActionError(null);
    try {
      const res = await runTaskNow(routine);
      if (res.groupId) {
        onOpenGroupChat(res.groupId);
      }
    } catch (err) {
      setActionError(errorText(err, "立即运行失败，请稍后重试"));
    }
  }

  async function handleToggleActive(routine: Routine) {
    setActionError(null);
    try {
      const result = await toggleTaskActive(routine, !routine.active);
      if (result.needsEdit) {
        openEditModal(routine);
      }
    } catch (err) {
      setActionError(errorText(err, "切换任务状态失败"));
    }
  }

  async function handleModalDelete(routine: Routine) {
    setActionError(null);
    await deleteTask(routine);
    if (selectedRoutineId === routine.id) {
      setSelectedRoutineId(null);
    }
  }

  async function handleResendDelivery(routineId: string, runId: string) {
    if (resendingRunId) return;
    setResendingRunId(runId);
    setActionError(null);
    try {
      const updated = await resendDelivery(routineId, runId);
      if (updated.status === "sent") {
        toast.success(`已重新投递至 ${updated.targetLabel}`);
      } else {
        toast.error(updated.error ? `重发失败：${updated.error}` : "重发失败");
      }
    } catch (err) {
      setActionError(errorText(err, "重新投递失败"));
    } finally {
      setResendingRunId(null);
    }
  }

  function jumpToToday() {
    setAnchorKey(todayKey);
    setSelectedDateKey(todayKey);
  }

  function shiftRange(delta: -1 | 1) {
    const next = shiftAnchorKey(viewMode, anchorKey, delta);
    setAnchorKey(next);
    if (viewMode === "day") {
      setSelectedDateKey(next);
    }
  }

  function handleSelectDay(dateKey: string) {
    setSelectedDateKey(dateKey);
    if (viewMode === "day") {
      setAnchorKey(dateKey);
    }
    const firstOnDay = entriesByDay.get(dateKey)?.[0];
    if (firstOnDay) {
      setSelectedRoutineId(firstOnDay.routineId);
    }
  }

  function handleSelectEntry(entry: CalendarEntry) {
    setSelectedDateKey(entry.dateKey);
    setSelectedRoutineId(entry.routineId);
    openEditModal(entry.routine);
  }

  function handleOpenEntryChat(entry: CalendarEntry) {
    if (!entry.messageId) return;
    if (entry.groupId) {
      onOpenGroupChat(entry.groupId, entry.messageId);
    } else {
      onOpenBotChat(entry.botId, entry.messageId);
    }
  }

  const dayEntries = entriesByDay.get(anchorKey) ?? [];
  const dayCompletedCount = dayEntries.filter((e) => e.status === "completed").length;
  const dayFailedCount = dayEntries.filter((e) => e.status === "failed").length;

  return (
    <div
      data-testid="loom-schedule-view"
      className="relative z-10 flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
    >
      {/* Unified 48px Titlebar Slot (5.html #topbar-schedule) */}
      <ShellTopBarSlot owner="schedule">
        <div className="app-no-drag flex min-w-0 items-center gap-3">
          <div className="flex h-8 items-center gap-0.5 rounded-full bg-secondary/90 p-0.5">
            <button
              type="button"
              aria-label="上一周期"
              onClick={() => shiftRange(-1)}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={jumpToToday}
              className="h-7 rounded-full bg-card px-2.5 text-[12px] font-medium text-foreground shadow-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              今天
            </button>
            <button
              type="button"
              aria-label="下一周期"
              onClick={() => shiftRange(1)}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>

          <span className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap tabular-nums">
            {rangeTitle}
          </span>

          <span className="hidden font-mono text-[12px] text-muted-foreground whitespace-nowrap lg:inline">
            {tz}
          </span>
        </div>

        <div className="app-no-drag flex shrink-0 items-center gap-2">
          <Popover open={feedOpen} onOpenChange={setFeedOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  data-testid="schedule-ics-button"
                  aria-label="订阅日历"
                  className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CalendarPlus className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">订阅日历</span>
                </button>
              }
            />
            <PopoverContent align="end" className="w-80 space-y-3 rounded-2xl p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-foreground">
                    订阅日程到系统日历
                  </span>
                  {feedState?.enabled ? (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-medium text-success">
                      已开启
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  生成标准 .ics 订阅链接，可直接添加到 Apple 日历、Google Calendar 或飞书日历。
                </p>
              </div>

              {feedBusy && !feedState ? (
                <div className="flex items-center gap-2 py-2 text-[12px] text-muted-foreground">
                  <Spinner className="size-3.5" />
                  <span>正在读取订阅状态…</span>
                </div>
              ) : feedState?.enabled && resolvedFeedUrl ? (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="schedule-feed-bot-filter"
                      className="block text-[11px] text-muted-foreground"
                    >
                      订阅范围
                    </label>
                    <select
                      id="schedule-feed-bot-filter"
                      value={feedBotFilter}
                      onChange={(e) => setFeedBotFilter(e.target.value)}
                      className="h-8 w-full rounded-lg border border-border/60 bg-background px-2.5 text-[12px] text-foreground outline-none"
                    >
                      <option value="all">全部助手日程</option>
                      {activeBots.map((bot) => (
                        <option key={bot.id} value={bot.id}>
                          仅 {bot.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5 rounded-xl border border-border/55 bg-muted/40 px-2.5 py-1.5">
                    <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
                      {resolvedFeedUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(resolvedFeedUrl);
                        toast.success("已复制日历订阅链接");
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground"
                    >
                      <Copy className="size-3" aria-hidden="true" />
                      <span>复制</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <button
                      type="button"
                      disabled={feedBusy}
                      onClick={() => {
                        setFeedBusy(true);
                        void routineExtrasApi
                          .rotateFeed()
                          .then((res) => {
                            setFeedState(res);
                            toast.success("已重置订阅链接");
                          })
                          .finally(() => setFeedBusy(false));
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <RotateCw className="size-3" aria-hidden="true" />
                      <span>重置链接</span>
                    </button>
                    <button
                      type="button"
                      disabled={feedBusy}
                      onClick={() => {
                        setFeedBusy(true);
                        void routineExtrasApi
                          .disableFeed()
                          .then((res) => setFeedState(res))
                          .finally(() => setFeedBusy(false));
                      }}
                      className="rounded-full px-2 py-1 text-destructive hover:bg-destructive/10"
                    >
                      停用订阅
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={feedBusy}
                  onClick={() => {
                    setFeedBusy(true);
                    void routineExtrasApi
                      .enableFeed()
                      .then((res) => setFeedState(res))
                      .finally(() => setFeedBusy(false));
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-primary py-2 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <CalendarPlus className="size-3.5" aria-hidden="true" />
                  <span>{feedBusy ? "生成中…" : "生成日历订阅链接"}</span>
                </button>
              )}
            </PopoverContent>
          </Popover>

          <div
            role="tablist"
            aria-label="日程视图切换"
            className="flex h-8 items-center gap-0.5 rounded-full bg-secondary/90 p-0.5"
          >
            {TAB_OPTIONS.map((tab) => {
              const selected = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setViewMode(tab.id)}
                  className={`h-7 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    selected
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="schedule-create-button"
            disabled={activeBots.length === 0}
            onClick={() => openCreateModal(selectedDateKey)}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-45 whitespace-nowrap"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>新建日程</span>
          </button>
        </div>
      </ShellTopBarSlot>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 gap-5 overflow-hidden p-5">
        {/* Left/Center Main Calendar */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {isError ? (
            <FailureStateCard
              variant="bar"
              reason="读取自动化日程失败，请检查服务连接后重试。"
              primaryAction={{ label: "重试", onClick: refresh }}
            />
          ) : null}

          {actionError ? (
            <FailureStateCard
              variant="bar"
              error={actionError}
              reason={humanizeUiError(actionError)}
              onDismiss={() => setActionError(null)}
            />
          ) : null}

          {isLoading && routines.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-border/50 bg-card/85 backdrop-blur-md">
              <Spinner className="size-5 text-muted-foreground" />
              <p className="text-[13px] text-muted-foreground">正在加载定时任务与执行记录…</p>
            </div>
          ) : viewMode === "week" ? (
            <section
              aria-label="本周自动化日程"
              className="rk-scroll grid min-h-0 flex-1 grid-cols-7 gap-2.5 overflow-y-auto p-1"
            >
              {weekKeys.map((dateKey, idx) => {
                const dayNum = parseDateKey(dateKey).day;
                const isToday = dateKey === todayKey;
                const isSelected = dateKey === selectedDateKey;
                const isWeekend = idx >= 5;
                const dayList = entriesByDay.get(dateKey) ?? [];

                return (
                  <div
                    key={dateKey}
                    className={`flex min-h-[260px] flex-col gap-2 rounded-2xl border p-2.5 transition-all ${
                      isSelected
                        ? "border-primary bg-card ring-1 ring-inset ring-primary shadow-[0_10px_28px_rgba(20,21,24,0.08)]"
                        : isToday
                          ? "border-primary/25 bg-card/95 shadow-[0_8px_24px_rgba(20,21,24,0.04)]"
                          : isWeekend
                            ? "border-border/40 bg-card/65"
                            : "border-border/50 bg-card/85"
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-border/40 px-1 pb-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectDay(dateKey)}
                        className="flex items-center gap-1.5 text-start"
                      >
                        <span
                          className={`text-[12px] font-medium ${
                            isToday || isSelected ? "text-foreground" : "text-muted-foreground"
                          }`}
                        >
                          {WEEKDAY_SHORT_ZH[idx]}
                        </span>
                        {isToday ? (
                          <span className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-[11px] leading-none font-medium text-primary-foreground tabular-nums">
                            {dayNum}
                          </span>
                        ) : (
                          <span
                            className={`text-[14px] font-semibold tabular-nums ${
                              isSelected ? "text-foreground" : "text-muted-foreground"
                            }`}
                          >
                            {dayNum}
                          </span>
                        )}
                      </button>

                      {isSelected && activeBots.length > 0 ? (
                        <button
                          type="button"
                          aria-label={`在${WEEKDAY_SHORT_ZH[idx]}添加日程`}
                          onClick={() => openCreateModal(dateKey)}
                          className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                        </button>
                      ) : isToday ? (
                        <span className="text-[11px] font-medium text-muted-foreground">今天</span>
                      ) : (
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {dayList.length}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col gap-1.5">
                      {dayList.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => handleSelectDay(dateKey)}
                          className="flex flex-1 items-center justify-center rounded-xl text-[11px] text-muted-foreground/50 transition-colors hover:bg-muted/30 hover:text-muted-foreground"
                        >
                          无排期
                        </button>
                      ) : (
                        dayList.map((entry) => {
                          const bot = botById.get(entry.botId);
                          const isActiveEntry =
                            isSelected && selectedRoutine?.id === entry.routineId;
                          const toneClass =
                            entry.status === "failed"
                              ? "border-destructive/25 bg-destructive/10 text-destructive"
                              : entry.status === "paused"
                                ? "border-dashed border-border/70 bg-muted/30 text-muted-foreground"
                                : entry.isPastRun
                                  ? "border-border/40 bg-muted/45 text-foreground"
                                  : isActiveEntry
                                    ? "border-primary/40 bg-muted/60 ring-1 ring-inset ring-primary/35 text-foreground"
                                    : "border-border/50 bg-card text-foreground hover:bg-muted/35";

                          return (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() => handleSelectEntry(entry)}
                              className={`flex w-full flex-col gap-1 rounded-xl border p-2 text-start transition-all ${toneClass}`}
                            >
                              <div className="flex w-full items-center justify-between gap-1">
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
                                  <EntryStatusIcon status={entry.status} />
                                  <span>{entry.timeLabel}</span>
                                </span>
                                {bot ? (
                                  <BotAvatar
                                    avatarSet={bot.avatarSet}
                                    color={bot.color}
                                    identity={bot.id}
                                    status={bot.status}
                                    size={16}
                                  />
                                ) : null}
                              </div>
                              <p className="line-clamp-2 text-[12px] font-medium leading-snug">
                                {entry.routine.name}
                              </p>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          ) : viewMode === "day" ? (
            <section
              aria-label="当日自动化日程"
              className="flex min-h-0 flex-1 flex-col justify-between gap-4 rounded-2xl border border-border/50 bg-card/95 p-6 shadow-[0_12px_40px_rgba(20,21,24,0.06)] backdrop-blur-md"
            >
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b border-border/50 pb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-full bg-primary px-2.5 py-0.5 text-[12px] font-medium text-primary-foreground">
                      {anchorKey === todayKey ? "今天" : formatDayMonthLabel(anchorKey)}
                    </span>
                    <span className="text-[13px] text-muted-foreground">
                      {dayEntries.length === 0
                        ? "当日暂无定时执行或历史记录"
                        : `共 ${dayEntries.length} 项自动化任务${dayCompletedCount > 0 ? `，已完成 ${dayCompletedCount} 项` : ""}${dayFailedCount > 0 ? `，失败 ${dayFailedCount} 项` : ""}`}
                    </span>
                  </div>
                  <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
                    {dayCompletedCount} / {dayEntries.length}
                  </span>
                </div>

                {dayEntries.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center">
                    <CalendarClock className="size-9 text-muted-foreground/45" aria-hidden="true" />
                    <p className="text-[13px] text-muted-foreground">
                      这一天还没有排定的自动化任务
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      disabled={activeBots.length === 0}
                      onClick={() => openCreateModal(anchorKey)}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      在这一天新建日程
                    </Button>
                  </div>
                ) : (
                  <div className="rk-scroll flex-1 divide-y divide-border/45 overflow-y-auto pt-2">
                    {dayEntries.map((entry) => {
                      const bot = botById.get(entry.botId);
                      const isSelectedEntry = selectedRoutine?.id === entry.routineId;
                      return (
                        <div
                          key={entry.id}
                          className={`flex items-center justify-between gap-4 rounded-xl px-3 py-3.5 transition-colors ${
                            isSelectedEntry ? "bg-muted/55" : "hover:bg-muted/35"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectEntry(entry)}
                            className="flex min-w-0 flex-1 items-center gap-4 text-start"
                          >
                            <span className="w-14 shrink-0 font-mono text-[13px] text-muted-foreground tabular-nums">
                              {entry.timeLabel}
                            </span>
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/80">
                              <EntryStatusIcon status={entry.status} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[14px] font-medium text-foreground">
                                {entry.routine.name}
                              </p>
                              <p className="truncate text-[12px] text-muted-foreground">
                                {entry.timeLabel} · {formatRoutineScheduleZh(entry.routine)} ·{" "}
                                {entry.status === "completed"
                                  ? "已完成"
                                  : entry.status === "failed"
                                    ? "执行失败"
                                    : entry.status === "running"
                                      ? "运行中"
                                      : entry.status === "paused"
                                        ? "已暂停"
                                        : "待运行"}
                              </p>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-2">
                            {entry.messageId ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => handleOpenEntryChat(entry)}
                                className="rounded-full text-[12px]"
                              >
                                查看对话
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={busyIds.has(entry.routineId)}
                              onClick={() => void handleRunNow(entry.routine)}
                              className="rounded-full text-[12px]"
                            >
                              立即运行
                            </Button>
                            {bot ? (
                              <BotAvatar
                                avatarSet={bot.avatarSet}
                                color={bot.color}
                                identity={bot.id}
                                status={bot.status}
                                size={26}
                              />
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border/50 pt-4">
                <button
                  type="button"
                  disabled={activeBots.length === 0}
                  onClick={() => openCreateModal(anchorKey)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-muted/70 px-3.5 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>新建自动化任务</span>
                </button>
                <span className="font-mono text-[11px] text-muted-foreground">{tz}</span>
              </div>
            </section>
          ) : (
            <section
              aria-label="本月自动化日程"
              className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden"
            >
              <div className="grid grid-cols-7 gap-2 px-1">
                {WEEKDAY_SHORT_ZH.map((dayName) => (
                  <span key={dayName} className="text-[12px] font-medium text-muted-foreground">
                    {dayName}
                  </span>
                ))}
              </div>

              <div className={`grid min-h-0 flex-1 grid-cols-7 ${monthRowClass} gap-2 p-1`}>
                {monthCells.map((cell: MonthGridCell) => {
                  const isToday = cell.dateKey === todayKey;
                  const isSelected = cell.dateKey === selectedDateKey;
                  const list = entriesByDay.get(cell.dateKey) ?? [];
                  const visibleItems = list.slice(0, 3);
                  const hiddenCount = Math.max(0, list.length - visibleItems.length);

                  return (
                    <div
                      key={cell.dateKey}
                      className={`flex min-h-0 flex-col justify-between gap-1 rounded-xl border p-2 transition-all ${
                        isSelected
                          ? "border-primary bg-card ring-1 ring-inset ring-primary shadow-[0_8px_20px_rgba(20,21,24,0.08)]"
                          : isToday
                            ? "border-primary/25 bg-card/95 shadow-xs"
                            : cell.inMonth
                              ? "border-border/45 bg-card/85"
                              : "border-border/30 bg-card/50"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => handleSelectDay(cell.dateKey)}
                          className="flex items-center gap-1.5"
                        >
                          {isToday ? (
                            <span className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-[11px] leading-none font-medium text-primary-foreground">
                              {cell.dayNumber}日
                            </span>
                          ) : (
                            <span
                              className={`text-[12px] font-medium tabular-nums ${
                                cell.inMonth ? "text-foreground" : "text-muted-foreground"
                              }`}
                            >
                              {cell.dayNumber}日
                            </span>
                          )}
                        </button>
                        {isToday ? (
                          <span className="text-[11px] font-medium text-muted-foreground">
                            今天
                          </span>
                        ) : isSelected && activeBots.length > 0 ? (
                          <button
                            type="button"
                            aria-label={`在${cell.dateKey}新建日程`}
                            onClick={() => openCreateModal(cell.dateKey)}
                            className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>

                      <div className="flex min-h-0 flex-col gap-1 overflow-hidden">
                        {visibleItems.map((entry) => {
                          const markerIcon =
                            entry.status === "completed" ? (
                              <Check className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            ) : entry.status === "failed" ? (
                              <X className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            ) : entry.status === "running" ? (
                              <RefreshCw className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <span
                                className="size-1.5 shrink-0 rounded-full bg-current opacity-60"
                                aria-hidden="true"
                              />
                            );
                          const pillClass =
                            entry.status === "failed"
                              ? "bg-destructive/15 text-destructive"
                              : entry.status === "paused"
                                ? "border border-dashed border-border/70 text-muted-foreground"
                                : "bg-muted/70 text-foreground";
                          return (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() => handleSelectEntry(entry)}
                              className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-start font-mono text-[11px] leading-tight transition-colors hover:opacity-85 ${pillClass}`}
                            >
                              {markerIcon}
                              <span className="truncate">
                                {entry.timeLabel} {entry.routine.name}
                              </span>
                            </button>
                          );
                        })}
                        {hiddenCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDateKey(cell.dateKey);
                              setAnchorKey(cell.dateKey);
                              setViewMode("day");
                            }}
                            className="px-1 text-start text-[11px] font-medium text-muted-foreground hover:text-foreground"
                          >
                            还有 {hiddenCount} 个
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Floating Inspector */}
        <aside
          aria-label="即将运行与任务详情"
          className="flex w-[292px] shrink-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-border/50 bg-card/95 p-4 shadow-[0_12px_40px_rgba(20,21,24,0.06)] backdrop-blur-md"
        >
          {/* Top List: Upcoming vs All */}
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-full bg-muted/60 p-0.5">
                <button
                  type="button"
                  onClick={() => setInspectorTab("upcoming")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    inspectorTab === "upcoming"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>即将运行</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {upcomingEntries.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("all")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    inspectorTab === "all"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>全部任务</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {routines.length}
                  </span>
                </button>
              </div>
            </div>

            <div className="rk-scroll flex-1 space-y-1.5 overflow-y-auto pe-0.5">
              {inspectorTab === "upcoming" ? (
                upcomingEntries.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border/60 px-3 py-6 text-center text-[12px] text-muted-foreground">
                    未来 14 天内暂无待运行定时任务
                  </div>
                ) : (
                  upcomingEntries.map((item) => {
                    const bot = botById.get(item.botId);
                    const isSelectedItem = selectedRoutine?.id === item.routineId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedRoutineId(item.routineId);
                          setSelectedDateKey(item.dateKey);
                          openEditModal(item.routine);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-xl p-2 text-start transition-colors ${
                          isSelectedItem
                            ? "bg-muted/80 ring-1 ring-inset ring-border"
                            : "hover:bg-muted/50"
                        }`}
                      >
                        {bot ? (
                          <BotAvatar
                            avatarSet={bot.avatarSet}
                            color={bot.color}
                            identity={bot.id}
                            status={bot.status}
                            size={24}
                          />
                        ) : (
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                            <Clock className="size-3.5" aria-hidden="true" />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] font-medium text-foreground">
                            {item.routine.name}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            {item.relativeLabel} · {item.scheduleLabel}
                          </p>
                        </div>
                      </button>
                    );
                  })
                )
              ) : routines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/60 px-3 py-6 text-center text-[12px] text-muted-foreground">
                  暂无自动化任务，点击右上角「新建日程」创建
                </div>
              ) : (
                routines.map((routine) => {
                  const bot = botById.get(routine.botId);
                  const isSelectedItem = selectedRoutine?.id === routine.id;
                  return (
                    <button
                      key={routine.id}
                      type="button"
                      onClick={() => {
                        setSelectedRoutineId(routine.id);
                        openEditModal(routine);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl p-2 text-start transition-colors ${
                        isSelectedItem
                          ? "bg-muted/80 ring-1 ring-inset ring-border"
                          : "hover:bg-muted/50"
                      }`}
                    >
                      {bot ? (
                        <BotAvatar
                          avatarSet={bot.avatarSet}
                          color={bot.color}
                          identity={bot.id}
                          status={bot.status}
                          size={24}
                        />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <p className="truncate text-[12px] font-medium text-foreground">
                            {routine.name}
                          </p>
                          <span
                            className={`size-1.5 shrink-0 rounded-full ${
                              routine.active ? "bg-success" : "bg-muted-foreground/45"
                            }`}
                          />
                        </div>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {formatRoutineScheduleZh(routine)}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Bottom Selected Task Quick Inspector */}
          {selectedRoutine ? (
            <div className="shrink-0 space-y-3 border-t border-border/50 pt-3.5">
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => openEditModal(selectedRoutine)}
                  className="-mx-2 flex w-[calc(100%+1rem)] flex-col gap-1.5 rounded-xl px-2 py-1.5 text-start transition-colors hover:bg-muted/50"
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <h2 className="min-w-0 truncate text-[13px] font-semibold text-foreground">
                      {selectedRoutine.name}
                    </h2>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-foreground">
                      <span
                        className={`size-1.5 rounded-full ${statusPillLabel(selectedRoutine).dotClass}`}
                      />
                      <span>{statusPillLabel(selectedRoutine).label}</span>
                    </span>
                  </div>

                  <p className="font-mono text-[11px] text-muted-foreground">
                    {formatRoutineScheduleZh(selectedRoutine)}
                    {selectedRoutine.nextRunAt
                      ? ` · 下次 ${formatRelativeDateZh(toDateKey(new Date(selectedRoutine.nextRunAt), tz), todayKey)} ${toDateKey(new Date(selectedRoutine.nextRunAt), tz) ? new Date(selectedRoutine.nextRunAt).toLocaleTimeString("zh-CN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }) : ""}`
                      : ""}
                  </p>

                  <p className="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                    {selectedRoutine.prompt}
                  </p>
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const bot = botById.get(selectedRoutine.botId);
                    if (!bot) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => onOpenBotChat(bot.id)}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <BotAvatar
                          avatarSet={bot.avatarSet}
                          color={bot.color}
                          identity={bot.id}
                          status={bot.status}
                          size={14}
                        />
                        <span className="truncate">{bot.name}</span>
                        <ExternalLink className="size-2.5 shrink-0" aria-hidden="true" />
                      </button>
                    );
                  })()}
                  {(() => {
                    const targetGroup = selectedRoutine.groupId
                      ? groupById.get(selectedRoutine.groupId)
                      : null;
                    if (!targetGroup) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => onOpenGroupChat(targetGroup.id)}
                        className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Users className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{targetGroup.name}</span>
                      </button>
                    );
                  })()}
                  {selectedRoutine.scheduleDelayed ? (
                    <span className="inline-flex items-center rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-medium text-warning">
                      延迟执行中
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Compact / Expandable Run & Event History */}
              {selectedHistoryItems.length > 0 ? (
                <div className="space-y-1.5 rounded-xl bg-muted/40 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      运行与触发记录
                    </span>
                    {selectedHistoryItems.length > 3 ? (
                      <button
                        type="button"
                        onClick={() => setHistoryExpanded((prev) => !prev)}
                        className="text-[11px] font-medium text-primary hover:underline"
                      >
                        {historyExpanded ? "收起" : `展开全部 (${selectedHistoryItems.length})`}
                      </button>
                    ) : null}
                  </div>
                  <div
                    className={
                      historyExpanded
                        ? "rk-scroll max-h-48 space-y-1 overflow-y-auto pe-0.5"
                        : "space-y-1"
                    }
                  >
                    {(historyExpanded
                      ? selectedHistoryItems
                      : selectedHistoryItems.slice(0, 3)
                    ).map((item) => {
                      if (item.kind === "activity") {
                        return (
                          <div key={item.id} className="space-y-0.5 rounded-lg px-1.5 py-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[11px] text-muted-foreground">
                                {new Date(item.at).toLocaleString("zh-CN", {
                                  month: "numeric",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              <span className="ms-auto shrink-0 text-[11px] text-warning">
                                {item.reason}
                              </span>
                            </div>
                            {item.detail ? (
                              <p className="truncate text-[10px] text-muted-foreground/80">
                                {item.detail}
                              </p>
                            ) : null}
                          </div>
                        );
                      }

                      const run = item.run;
                      const tone = runStatusLabelZh(run);
                      const timeText = formatRoutineRunAt(run, "zh-CN");
                      const canJump = Boolean(run.messageId);
                      const delivery = deliveryByRunId.get(run.id);
                      const rowContent = (
                        <>
                          <time
                            dateTime={routineRunAt(run)}
                            className="truncate text-[11px] text-foreground"
                          >
                            {timeText}
                          </time>
                          <span className={`ms-auto shrink-0 text-[11px] ${tone.textClass}`}>
                            {tone.label}
                          </span>
                          {canJump ? (
                            <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                          ) : null}
                        </>
                      );

                      return (
                        <div key={run.id} className="space-y-0.5">
                          {canJump ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (!run.messageId) return;
                                if (run.groupId) onOpenGroupChat(run.groupId, run.messageId);
                                else onOpenBotChat(run.botId, run.messageId);
                              }}
                              className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-start transition-colors hover:bg-card"
                            >
                              {rowContent}
                            </button>
                          ) : (
                            <div className="flex items-center gap-1.5 px-1.5 py-1">
                              {rowContent}
                            </div>
                          )}
                          {run.status === "failed" && run.error ? (
                            <p className="truncate px-1.5 text-[11px] text-destructive">
                              {normalizeRunError(run.error, translateRunError, "zh-CN").summary}
                            </p>
                          ) : null}
                          {delivery ? (
                            <div className="flex items-center justify-between gap-2 px-1.5 text-[10px]">
                              <span
                                className={
                                  delivery.status === "sent"
                                    ? "truncate text-success"
                                    : "truncate text-destructive"
                                }
                              >
                                {delivery.status === "sent"
                                  ? `已投递 · ${delivery.targetLabel}`
                                  : `投递失败${delivery.error ? `（${delivery.error}）` : ""}`}
                              </span>
                              {delivery.status === "failed" ? (
                                <button
                                  type="button"
                                  disabled={resendingRunId === run.id}
                                  onClick={() =>
                                    void handleResendDelivery(selectedRoutine.id, run.id)
                                  }
                                  className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary hover:underline disabled:opacity-50"
                                >
                                  <RefreshCw className="size-2.5" aria-hidden="true" />
                                  <span>{resendingRunId === run.id ? "重发中…" : "重发"}</span>
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Primary Quick Actions */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyIds.has(selectedRoutine.id)}
                  onClick={() => void handleRunNow(selectedRoutine)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-primary py-1.5 text-[12px] font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="size-3" aria-hidden="true" />
                  <span>{busyIds.has(selectedRoutine.id) ? "处理中…" : "立即运行"}</span>
                </button>
                <button
                  type="button"
                  disabled={busyIds.has(selectedRoutine.id)}
                  onClick={() => void handleToggleActive(selectedRoutine)}
                  className="inline-flex items-center justify-center gap-1 rounded-full bg-muted px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-muted/80 disabled:opacity-50 whitespace-nowrap"
                >
                  {selectedRoutine.active ? (
                    <>
                      <Pause className="size-3" aria-hidden="true" />
                      <span>暂停</span>
                    </>
                  ) : (
                    <>
                      <Play className="size-3" aria-hidden="true" />
                      <span>启用</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="border-t border-border/50 pt-3.5 text-center text-[12px] text-muted-foreground">
              选择任意日程卡片查看详情与运行记录
            </div>
          )}
        </aside>
      </div>

      {/* Create / Edit Modal */}
      <LoomScheduleTaskModal
        open={modalOpen}
        onOpenChange={(nextOpen) => {
          setModalOpen(nextOpen);
          if (!nextOpen) {
            setPendingDraft(null);
          }
        }}
        bots={bots}
        groups={groups}
        rpc={rpc}
        defaultBotId={activeBotId}
        defaultDateKey={modalDefaultDateKey}
        defaultTimezone={tz}
        editingRoutine={editingRoutine}
        extras={editingRoutine ? (extrasByRoutineId[editingRoutine.id] ?? null) : null}
        initialDraft={pendingDraft}
        messageProviders={messageProviders}
        inboundOrigin={inboundOrigin}
        onBotUpdated={onBotUpdated}
        onTestWebhook={testWebhook}
        onSubmit={handleModalSubmit}
        onDelete={handleModalDelete}
      />
    </div>
  );
}
