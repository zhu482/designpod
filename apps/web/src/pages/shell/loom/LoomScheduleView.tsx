import type { Bot, Group, Routine, RoutineRun } from "@designpod/contracts";
import { formatRoutineRunAt, normalizeRunError, routineRunAt } from "@designpod/core";
import { translateRunError } from "@designpod/i18n/run-error";
import {
  BotAvatar,
  Button,
  FailureStateCard,
  humanizeUiError,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  toast,
} from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RefreshCw as RotateCw,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useConfirm } from "../../../components/ConfirmDialog";
import { loomWorkflowsApi } from "../../../lib/loom/loom-api-client";
import { emitLoomWorkflowsChanged } from "../../../lib/loom/loom-workflow-bridge";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import type {
  RoutineFeedState,
  RoutineWorkflowRunRecord,
  ScheduledWorkflowProjection,
} from "../../../lib/routines/routine-extras-api";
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
  formatRelativeDate,
  formatRoutineSchedule,
  getMonthGridDays,
  getRangeBounds,
  getWeekDateKeys,
  parseDateKey,
  projectCalendarEntries,
  resolveViewerTimeZone,
  shiftAnchorKey,
  toDateKey,
  WEEKDAY_SHORT_DESCRIPTORS,
} from "../../../lib/routines/schedule-calendar";
import { ShellTopBarSlot } from "../shell-topbar-context";
import { LoomScheduleTaskModal } from "./LoomScheduleTaskModal";
import type { ScheduleTaskSubmitInput } from "./use-loom-schedule";
import { useLoomSchedule } from "./use-loom-schedule";

const TAB_OPTIONS: ReadonlyArray<{ id: CalendarViewMode; label: MessageDescriptor }> = [
  { id: "day", label: msg`Day` },
  { id: "week", label: msg`Week` },
  { id: "month", label: msg`Month` },
];

type InspectorListTab = "upcoming" | "all";

function EntryStatusIcon({ status }: { status: CalendarEntry["status"] }) {
  if (status === "completed") {
    return <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />;
  }
  if (status === "failed") {
    return <X className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />;
  }
  if (status === "running") {
    return (
      <LoaderCircle className="size-3.5 shrink-0 animate-spin text-warning" aria-hidden="true" />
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
    return { label: coreT`Active`, dotClass: "bg-success" };
  }
  return { label: coreT`Paused`, dotClass: "bg-muted-foreground/50" };
}

function runStatusLabel(run: RoutineRun): { label: string; textClass: string } {
  switch (run.status) {
    case "completed":
      return { label: coreT`Completed`, textClass: "text-success" };
    case "failed":
      return { label: coreT`Failed`, textClass: "text-destructive" };
    case "cancelled":
      return { label: coreT`Cancelled`, textClass: "text-muted-foreground" };
    case "queued":
    case "running":
    case "leased":
    case "waiting_input":
    case "waiting_takeover":
      return { label: coreT`Running`, textClass: "text-warning" };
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
  onOpenWorkflow,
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
  onOpenWorkflow?: (workflowId: string) => void;
  onBotUpdated?: (botId: string, patch: Partial<Bot>) => void;
  onRoutineMutated?: (botId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const tz = resolveViewerTimeZone(viewerTimezone);
  const {
    now,
    routines,
    scheduledWorkflows,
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
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorListTab>("upcoming");
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [resendingRunId, setResendingRunId] = useState<string | null>(null);
  const [feedOpen, setFeedOpen] = useState(false);
  const [feedState, setFeedState] = useState<RoutineFeedState | null>(null);
  const [feedBusy, setFeedBusy] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm();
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

  const workflowRunsByRoutineId = useMemo(() => {
    const map = new Map<string, readonly RoutineWorkflowRunRecord[]>();
    for (const [id, entry] of Object.entries(extrasByRoutineId)) {
      if (entry.workflowRuns?.length) {
        map.set(id, entry.workflowRuns);
      }
    }
    return map;
  }, [extrasByRoutineId]);

  const entriesByDay = useMemo(
    () =>
      projectCalendarEntries({
        routines,
        runsByRoutineId,
        workflowRunsByRoutineId,
        scheduledWorkflows,
        rangeStart: rangeBounds.start,
        rangeEnd: rangeBounds.end,
        visibleDateKeys: new Set(rangeBounds.dateKeys),
        now,
        viewerTimeZone: tz,
      }),
    [
      routines,
      now,
      rangeBounds.dateKeys,
      rangeBounds.end,
      rangeBounds.start,
      runsByRoutineId,
      scheduledWorkflows,
      tz,
      workflowRunsByRoutineId,
    ],
  );

  const upcomingEntries = useMemo(
    () => buildUpcomingEntries(routines, now, tz, 16, scheduledWorkflows),
    [routines, now, tz, i18n.locale, scheduledWorkflows],
  );

  const selectedWorkflow: ScheduledWorkflowProjection | null = useMemo(() => {
    if (selectedWorkflowId) {
      return scheduledWorkflows.find((wf) => wf.workflowId === selectedWorkflowId) ?? null;
    }
    if (!selectedRoutineId && routines.length === 0 && scheduledWorkflows[0]) {
      return scheduledWorkflows[0];
    }
    return null;
  }, [routines.length, scheduledWorkflows, selectedRoutineId, selectedWorkflowId]);

  const selectedRoutine = useMemo(() => {
    if (selectedWorkflow) return null;
    if (selectedRoutineId) {
      const found = routines.find((r) => r.id === selectedRoutineId);
      if (found) return found;
    }
    const firstUpcomingRoutine = upcomingEntries.find((item) => !item.scheduledWorkflow);
    if (firstUpcomingRoutine) {
      return firstUpcomingRoutine.routine;
    }
    return routines[0] ?? null;
  }, [routines, selectedRoutineId, selectedWorkflow, upcomingEntries]);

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
      | { kind: "workflow_run"; atMs: number; wfRun: RoutineWorkflowRunRecord }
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
    const wfRuns: TimelineItem[] = (selectedRoutineExtras?.workflowRuns ?? []).map((wfRun) => ({
      kind: "workflow_run",
      atMs: Date.parse(wfRun.startedAt) || 0,
      wfRun,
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
    return [...runs, ...wfRuns, ...activities].sort((a, b) => b.atMs - a.atMs);
  }, [selectedRoutineExtras?.activity, selectedRoutineExtras?.workflowRuns, selectedRoutineRuns]);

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
      setSelectedWorkflowId(null);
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
    setSelectedWorkflowId(null);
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
      setActionError(errorText(err, t`Failed to run now, please try again later`));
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
      setActionError(errorText(err, t`Failed to toggle schedule state`));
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
        toast.success(t`Redelivered to ${updated.targetLabel}`);
      } else {
        toast.error(updated.error ? t`Redelivery failed: ${updated.error}` : t`Redelivery failed`);
      }
    } catch (err) {
      setActionError(errorText(err, t`Failed to redeliver`));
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

  async function handleRunWorkflowNow(wf: ScheduledWorkflowProjection) {
    if (runningWorkflowId) return;
    setRunningWorkflowId(wf.workflowId);
    setActionError(null);
    try {
      await loomWorkflowsApi.startRun(wf.workflowId, {
        ...(activeBotId ? { agentId: activeBotId } : {}),
      });
      emitLoomWorkflowsChanged(wf.workflowId);
      refresh();
      toast.success(t`Started workflow "${wf.name}"`);
    } catch (err) {
      setActionError(errorText(err, t`Failed to run now, please try again later`));
    } finally {
      setRunningWorkflowId(null);
    }
  }

  function handleSelectDay(dateKey: string) {
    setSelectedDateKey(dateKey);
    if (viewMode === "day") {
      setAnchorKey(dateKey);
    }
    const firstOnDay = entriesByDay.get(dateKey)?.[0];
    if (firstOnDay) {
      if (firstOnDay.scheduledWorkflow) {
        setSelectedRoutineId(null);
        setSelectedWorkflowId(firstOnDay.scheduledWorkflow.workflowId);
      } else {
        setSelectedWorkflowId(null);
        setSelectedRoutineId(firstOnDay.routineId);
      }
    }
  }

  function handleSelectEntry(entry: CalendarEntry) {
    setSelectedDateKey(entry.dateKey);
    if (entry.scheduledWorkflow) {
      setSelectedRoutineId(null);
      setSelectedWorkflowId(entry.scheduledWorkflow.workflowId);
      return;
    }
    setSelectedWorkflowId(null);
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
              aria-label={t`Previous period`}
              onClick={() => shiftRange(-1)}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={jumpToToday}
              className="h-7 rounded-full bg-card px-2.5 text-label font-medium text-foreground shadow-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t`Today`}
            </button>
            <button
              type="button"
              aria-label={t`Next period`}
              onClick={() => shiftRange(1)}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>

          <span className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap tabular-nums">
            {rangeTitle}
          </span>

          <span className="hidden font-mono text-label text-muted-foreground whitespace-nowrap lg:inline">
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
                  aria-label={t`Subscribe to calendar`}
                  className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-label font-medium text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CalendarPlus className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">{t`Subscribe`}</span>
                </button>
              }
            />
            <PopoverContent align="end" className="w-80 space-y-3 rounded-2xl p-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body-sm font-semibold text-foreground">
                    {t`Subscribe in System Calendar`}
                  </span>
                  {feedState?.enabled ? (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-caption font-medium text-success">
                      {t`Enabled`}
                    </span>
                  ) : null}
                </div>
                <p className="text-caption leading-relaxed text-muted-foreground">
                  {t`Generate a standard .ics feed URL for Apple Calendar, Google Calendar, or Feishu Calendar.`}
                </p>
              </div>

              {feedBusy && !feedState ? (
                <div className="flex items-center gap-2 py-2 text-label text-muted-foreground">
                  <Spinner className="size-3.5" />
                  <span>{t`Loading subscription status…`}</span>
                </div>
              ) : feedState?.enabled && resolvedFeedUrl ? (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="schedule-feed-bot-filter"
                      className="block text-caption text-muted-foreground"
                    >
                      {t`Scope`}
                    </label>
                    <OptionSelect
                      id="schedule-feed-bot-filter"
                      aria-label={t`Subscription scope`}
                      value={feedBotFilter}
                      options={[
                        { value: "all", label: t`All assistants` },
                        ...activeBots.map((bot) => ({ value: bot.id, label: t`${bot.name} only` })),
                      ]}
                      onValueChange={setFeedBotFilter}
                    />
                  </div>

                  <div className="flex items-center gap-1.5 rounded-xl border border-border/55 bg-muted/40 px-2.5 py-1.5">
                    <code className="min-w-0 flex-1 truncate font-mono text-caption text-foreground">
                      {resolvedFeedUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(resolvedFeedUrl);
                        toast.success(t`Calendar feed URL copied`);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-caption font-medium text-primary-foreground"
                    >
                      <Copy className="size-3" aria-hidden="true" />
                      <span>{t`Copy`}</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-caption">
                    <button
                      type="button"
                      disabled={feedBusy}
                      onClick={async () => {
                        const ok = await confirm({
                          title: t`Reset calendar subscription link?`,
                          description: t`The existing subscription URL will stop working immediately, and external calendar apps will need the new URL.`,
                          confirmLabel: t`Confirm Reset`,
                        });
                        if (!ok) return;
                        setFeedBusy(true);
                        void routineExtrasApi
                          .rotateFeed()
                          .then((res) => {
                            setFeedState(res);
                            toast.success(t`Subscription link reset`);
                          })
                          .finally(() => setFeedBusy(false));
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <RotateCw className="size-3" aria-hidden="true" />
                      <span>{t`Reset link`}</span>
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
                      {t`Disable`}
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
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-primary py-2 text-label font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <CalendarPlus className="size-3.5" aria-hidden="true" />
                  <span>{feedBusy ? t`Generating…` : t`Generate Calendar Link`}</span>
                </button>
              )}
            </PopoverContent>
          </Popover>

          <div
            role="tablist"
            aria-label={t`Calendar view switcher`}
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
                  className={`h-7 rounded-full px-2.5 text-label font-medium whitespace-nowrap transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    selected
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {i18n._(tab.label)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="schedule-create-button"
            disabled={activeBots.length === 0}
            onClick={() => openCreateModal(selectedDateKey)}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-45 whitespace-nowrap"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{t`New Schedule`}</span>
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
              reason={t`Failed to load scheduled automations. Check your connection and retry.`}
              primaryAction={{ label: t`Retry`, onClick: refresh }}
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
              <p className="text-body-sm text-muted-foreground">
                {t`Loading schedules and run history…`}
              </p>
            </div>
          ) : viewMode === "week" ? (
            <section
              aria-label={t`This week's schedules`}
              className="rk-scroll grid min-h-0 flex-1 grid-cols-7 gap-2.5 overflow-y-auto p-1"
            >
              {weekKeys.map((dateKey, idx) => {
                const dayNum = parseDateKey(dateKey).day;
                const isToday = dateKey === todayKey;
                const isSelected = dateKey === selectedDateKey;
                const isWeekend = idx >= 5;
                const dayList = entriesByDay.get(dateKey) ?? [];
                const dayName = i18n._(WEEKDAY_SHORT_DESCRIPTORS[idx]!);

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
                          className={`text-label font-medium ${
                            isToday || isSelected ? "text-foreground" : "text-muted-foreground"
                          }`}
                        >
                          {dayName}
                        </span>
                        {isToday ? (
                          <span className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-caption leading-none font-medium text-primary-foreground tabular-nums">
                            {dayNum}
                          </span>
                        ) : (
                          <span
                            className={`text-body font-semibold tabular-nums ${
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
                          aria-label={t`Add schedule on ${dayName}`}
                          onClick={() => openCreateModal(dateKey)}
                          className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                        </button>
                      ) : isToday ? (
                        <span className="text-caption font-medium text-muted-foreground">
                          {t`Today`}
                        </span>
                      ) : (
                        <span className="font-mono text-caption text-muted-foreground tabular-nums">
                          {dayList.length}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col gap-1.5">
                      {dayList.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => handleSelectDay(dateKey)}
                          className="flex flex-1 items-center justify-center rounded-xl text-caption text-muted-foreground/50 transition-colors hover:bg-muted/30 hover:text-muted-foreground"
                        >
                          {t`No schedules`}
                        </button>
                      ) : (
                        dayList.map((entry) => {
                          const bot = botById.get(entry.botId);
                          const isDirectWf =
                            Boolean(entry.scheduledWorkflow) ||
                            extrasByRoutineId[entry.routineId]?.config.executionTarget?.kind ===
                              "workflow";
                          const isActiveEntry =
                            isSelected &&
                            (entry.scheduledWorkflow
                              ? selectedWorkflow?.workflowId === entry.scheduledWorkflow.workflowId
                              : selectedRoutine?.id === entry.routineId);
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
                                <span className="inline-flex items-center gap-1 font-mono text-caption tabular-nums">
                                  <EntryStatusIcon status={entry.status} />
                                  <span>{entry.timeLabel}</span>
                                </span>
                                {entry.scheduledWorkflow ? (
                                  <Workflow
                                    className="size-3.5 shrink-0 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                ) : bot ? (
                                  <span className="inline-flex items-center gap-1">
                                    {isDirectWf ? (
                                      <Workflow
                                        className="size-3 shrink-0 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    <BotAvatar
                                      avatarSet={bot.avatarSet}
                                      color={bot.color}
                                      identity={bot.id}
                                      status={bot.status}
                                      size={16}
                                    />
                                  </span>
                                ) : null}
                              </div>
                              <p className="line-clamp-2 text-label font-medium leading-snug">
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
              aria-label={t`Day schedule`}
              className="flex min-h-0 flex-1 flex-col justify-between gap-4 rounded-2xl border border-border/50 bg-card/95 p-6 shadow-[0_12px_40px_rgba(20,21,24,0.06)] backdrop-blur-md"
            >
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b border-border/50 pb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-full bg-primary px-2.5 py-0.5 text-label font-medium text-primary-foreground">
                      {anchorKey === todayKey ? t`Today` : formatDayMonthLabel(anchorKey)}
                    </span>
                    <span className="text-body-sm text-muted-foreground">
                      {dayEntries.length === 0
                        ? t`No scheduled runs or history for this day`
                        : t`${dayEntries.length} scheduled task(s)${dayCompletedCount > 0 ? `, ${dayCompletedCount} completed` : ""}${dayFailedCount > 0 ? `, ${dayFailedCount} failed` : ""}`}
                    </span>
                  </div>
                  <span className="font-mono text-label text-muted-foreground tabular-nums">
                    {dayCompletedCount} / {dayEntries.length}
                  </span>
                </div>

                {dayEntries.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center">
                    <CalendarClock className="size-9 text-muted-foreground/45" aria-hidden="true" />
                    <p className="text-body-sm text-muted-foreground">
                      {t`No scheduled tasks for this day yet`}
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
                      {t`New schedule on this day`}
                    </Button>
                  </div>
                ) : (
                  <div className="rk-scroll flex-1 divide-y divide-border/45 overflow-y-auto pt-2">
                    {dayEntries.map((entry) => {
                      const bot = botById.get(entry.botId);
                      const isSelectedEntry = entry.workflowId
                        ? selectedWorkflow?.workflowId === entry.workflowId
                        : selectedRoutine?.id === entry.routineId;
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
                            <span className="w-14 shrink-0 font-mono text-body-sm text-muted-foreground tabular-nums">
                              {entry.timeLabel}
                            </span>
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/80">
                              <EntryStatusIcon status={entry.status} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-body font-medium text-foreground">
                                {entry.routine.name}
                              </p>
                              <p className="truncate text-label text-muted-foreground">
                                {entry.timeLabel} · {formatRoutineSchedule(entry.routine)} ·{" "}
                                {entry.status === "completed"
                                  ? t`Completed`
                                  : entry.status === "failed"
                                    ? t`Failed`
                                    : entry.status === "running"
                                      ? t`Running`
                                      : entry.status === "paused"
                                        ? t`Paused`
                                        : t`Planned`}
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
                                className="rounded-full text-label"
                              >
                                {t`View Chat`}
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={
                                entry.scheduledWorkflow
                                  ? runningWorkflowId === entry.scheduledWorkflow.workflowId
                                  : busyIds.has(entry.routineId)
                              }
                              onClick={() =>
                                entry.scheduledWorkflow
                                  ? void handleRunWorkflowNow(entry.scheduledWorkflow)
                                  : void handleRunNow(entry.routine)
                              }
                              className="rounded-full text-label"
                            >
                              {t`Run Now`}
                            </Button>
                            {entry.scheduledWorkflow ? (
                              <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                                <Workflow className="size-3.5" aria-hidden="true" />
                              </span>
                            ) : bot ? (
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
                  className="inline-flex items-center gap-1.5 rounded-full bg-muted/70 px-3.5 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{t`New Automation`}</span>
                </button>
                <span className="font-mono text-caption text-muted-foreground">{tz}</span>
              </div>
            </section>
          ) : (
            <section
              aria-label={t`Month schedule`}
              className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden"
            >
              <div className="grid grid-cols-7 gap-2 px-1">
                {WEEKDAY_SHORT_DESCRIPTORS.map((dayDesc, idx) => {
                  const dayLabel = i18n._(dayDesc);
                  return (
                    <span key={idx} className="text-label font-medium text-muted-foreground">
                      {dayLabel}
                    </span>
                  );
                })}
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
                            <span className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-caption leading-none font-medium text-primary-foreground">
                              {cell.dayNumber}
                            </span>
                          ) : (
                            <span
                              className={`text-label font-medium tabular-nums ${
                                cell.inMonth ? "text-foreground" : "text-muted-foreground"
                              }`}
                            >
                              {cell.dayNumber}
                            </span>
                          )}
                        </button>
                        {isToday ? (
                          <span className="text-caption font-medium text-muted-foreground">
                            {t`Today`}
                          </span>
                        ) : isSelected && activeBots.length > 0 ? (
                          <button
                            type="button"
                            aria-label={t`New schedule on ${cell.dateKey}`}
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
                              <Check
                                className="size-3 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            ) : entry.status === "failed" ? (
                              <X
                                className="size-3 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            ) : entry.status === "running" ? (
                              <RefreshCw
                                className="size-3 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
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
                              className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-start font-mono text-caption leading-tight transition-colors hover:opacity-85 ${pillClass}`}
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
                            className="px-1 text-start text-caption font-medium text-muted-foreground hover:text-foreground"
                          >
                            {t`+${hiddenCount} more`}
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
          aria-label={t`Upcoming runs and task details`}
          className="flex w-[292px] shrink-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-border/50 bg-card/95 p-4 shadow-[0_12px_40px_rgba(20,21,24,0.06)] backdrop-blur-md"
        >
          {/* Top List: Upcoming vs All */}
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-full bg-muted/60 p-0.5">
                <button
                  type="button"
                  onClick={() => setInspectorTab("upcoming")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-label font-medium transition-colors ${
                    inspectorTab === "upcoming"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{t`Upcoming`}</span>
                  <span className="font-mono text-caption text-muted-foreground tabular-nums">
                    {upcomingEntries.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("all")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-label font-medium transition-colors ${
                    inspectorTab === "all"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{t`All Tasks`}</span>
                  <span className="font-mono text-caption text-muted-foreground tabular-nums">
                    {routines.length + scheduledWorkflows.length}
                  </span>
                </button>
              </div>
            </div>

            <div className="rk-scroll flex-1 space-y-1.5 overflow-y-auto pe-0.5">
              {inspectorTab === "upcoming" ? (
                upcomingEntries.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 px-3 py-8 text-center">
                    <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <Clock className="size-4" aria-hidden="true" />
                    </span>
                    <p className="text-label text-muted-foreground">
                      {t`No scheduled runs in the next 14 days`}
                    </p>
                  </div>
                ) : (
                  upcomingEntries.map((item) => {
                    const bot = botById.get(item.botId);
                    const isSelectedItem = item.scheduledWorkflow
                      ? selectedWorkflow?.workflowId === item.scheduledWorkflow.workflowId
                      : selectedRoutine?.id === item.routineId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedDateKey(item.dateKey);
                          if (item.scheduledWorkflow) {
                            setSelectedRoutineId(null);
                            setSelectedWorkflowId(item.scheduledWorkflow.workflowId);
                          } else {
                            setSelectedWorkflowId(null);
                            setSelectedRoutineId(item.routineId);
                            openEditModal(item.routine);
                          }
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-xl p-2 text-start transition-colors ${
                          isSelectedItem
                            ? "bg-muted/80 ring-1 ring-inset ring-border"
                            : "hover:bg-muted/50"
                        }`}
                      >
                        {item.scheduledWorkflow ? (
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                            <Workflow className="size-3.5" aria-hidden="true" />
                          </span>
                        ) : bot ? (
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
                          <p className="truncate text-label font-medium text-foreground">
                            {item.routine.name}
                          </p>
                          <p className="truncate font-mono text-caption text-muted-foreground">
                            {item.relativeLabel} · {item.scheduleLabel}
                          </p>
                        </div>
                      </button>
                    );
                  })
                )
              ) : routines.length === 0 && scheduledWorkflows.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-3 py-8 text-center">
                  <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <Clock className="size-4" aria-hidden="true" />
                  </span>
                  <p className="text-label text-muted-foreground">
                    {t`No automations yet. Click "New Schedule" above to create one.`}
                  </p>
                </div>
              ) : (
                <>
                  {routines.map((routine) => {
                    const bot = botById.get(routine.botId);
                    const isSelectedItem = selectedRoutine?.id === routine.id;
                    return (
                      <button
                        key={routine.id}
                        type="button"
                        onClick={() => {
                          setSelectedWorkflowId(null);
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
                            <p className="truncate text-label font-medium text-foreground">
                              {routine.name}
                            </p>
                            <span
                              className={`size-1.5 shrink-0 rounded-full ${
                                routine.active ? "bg-success" : "bg-muted-foreground/45"
                              }`}
                            />
                          </div>
                          <p className="truncate font-mono text-caption text-muted-foreground">
                            {formatRoutineSchedule(routine)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                  {scheduledWorkflows.map((wf) => {
                    const isSelectedItem = selectedWorkflow?.workflowId === wf.workflowId;
                    return (
                      <button
                        key={`wf:${wf.workflowId}`}
                        type="button"
                        onClick={() => {
                          setSelectedRoutineId(null);
                          setSelectedWorkflowId(wf.workflowId);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-xl p-2 text-start transition-colors ${
                          isSelectedItem
                            ? "bg-muted/80 ring-1 ring-inset ring-border"
                            : "hover:bg-muted/50"
                        }`}
                      >
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                          <Workflow className="size-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <p className="truncate text-label font-medium text-foreground">
                              {wf.name}
                            </p>
                            <span className="size-1.5 shrink-0 rounded-full bg-success" />
                          </div>
                          <p className="truncate font-mono text-caption text-muted-foreground">
                            {wf.scheduleTime} · {t`Workflow`}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </>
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
                    <h2 className="min-w-0 truncate text-body-sm font-semibold text-foreground">
                      {selectedRoutine.name}
                    </h2>
                    <span className="inline-flex shrink-0 items-center gap-1 text-caption font-medium text-foreground">
                      <span
                        className={`size-1.5 rounded-full ${statusPillLabel(selectedRoutine).dotClass}`}
                      />
                      <span>{statusPillLabel(selectedRoutine).label}</span>
                    </span>
                  </div>

                  <p className="font-mono text-caption text-muted-foreground">
                    {formatRoutineSchedule(selectedRoutine)}
                    {selectedRoutine.nextRunAt
                      ? (() => {
                          const relDate = formatRelativeDate(
                            toDateKey(new Date(selectedRoutine.nextRunAt), tz),
                            todayKey,
                          );
                          const timeStr = toDateKey(new Date(selectedRoutine.nextRunAt), tz)
                            ? new Date(selectedRoutine.nextRunAt).toLocaleTimeString(
                                i18n.locale || "en",
                                {
                                  timeZone: tz,
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: false,
                                },
                              )
                            : "";
                          return t` · Next ${relDate} ${timeStr}`;
                        })()
                      : ""}
                  </p>

                  <p className="line-clamp-2 text-label leading-relaxed text-muted-foreground">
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
                        className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted/60 px-2 py-0.5 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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
                        className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Users className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{targetGroup.name}</span>
                      </button>
                    );
                  })()}
                  {selectedRoutineExtras?.config.executionTarget?.kind === "workflow" ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenWorkflow?.(
                          selectedRoutineExtras.config.executionTarget?.workflowId ?? "",
                        )
                      }
                      className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Workflow className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{t`Workflow`}</span>
                      <ExternalLink className="size-2.5 shrink-0" aria-hidden="true" />
                    </button>
                  ) : null}
                  {selectedRoutine.scheduleDelayed ? (
                    <span className="inline-flex items-center rounded-full bg-warning/15 px-2 py-0.5 text-caption font-medium text-warning">
                      {t`Delayed`}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Compact / Expandable Run & Event History */}
              {selectedHistoryItems.length > 0 ? (
                <div className="space-y-1.5 rounded-xl bg-muted/40 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-caption font-medium text-muted-foreground">
                      {t`Run & Trigger History`}
                    </span>
                    {selectedHistoryItems.length > 3 ? (
                      <button
                        type="button"
                        onClick={() => setHistoryExpanded((prev) => !prev)}
                        className="text-caption font-medium text-primary hover:underline"
                      >
                        {historyExpanded
                          ? t`Collapse`
                          : t`Show all (${selectedHistoryItems.length})`}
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
                      if (item.kind === "workflow_run") {
                        const wfRun = item.wfRun;
                        const toneClass =
                          wfRun.status === "succeeded"
                            ? "text-success"
                            : wfRun.status === "failed" || wfRun.status === "cancelled"
                              ? "text-destructive"
                              : "text-warning";
                        const label =
                          wfRun.status === "succeeded"
                            ? t`Completed`
                            : wfRun.status === "waiting"
                              ? t`Awaiting confirmation`
                              : wfRun.status === "failed"
                                ? t`Failed`
                                : wfRun.status === "cancelled"
                                  ? t`Stopped`
                                  : t`Running`;
                        return (
                          <button
                            key={wfRun.workflowRunId}
                            type="button"
                            onClick={() => onOpenWorkflow?.(wfRun.workflowId)}
                            className="flex w-full flex-col gap-0.5 rounded-lg px-1.5 py-1 text-start transition-colors hover:bg-card"
                          >
                            <div className="flex w-full items-center gap-1.5">
                              <span className="truncate text-caption text-foreground">
                                {new Date(wfRun.startedAt).toLocaleString(i18n.locale, {
                                  month: "numeric",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              <span className={`ms-auto shrink-0 text-caption ${toneClass}`}>
                                {label}
                              </span>
                              <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                            </div>
                            {wfRun.waitingNodeTitle || wfRun.summary || wfRun.error ? (
                              <p className="truncate text-caption text-muted-foreground/80">
                                {wfRun.error || wfRun.waitingNodeTitle || wfRun.summary}
                              </p>
                            ) : null}
                          </button>
                        );
                      }

                      if (item.kind === "activity") {
                        return (
                          <div key={item.id} className="space-y-0.5 rounded-lg px-1.5 py-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-caption text-muted-foreground">
                                {new Date(item.at).toLocaleString(i18n.locale, {
                                  month: "numeric",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              <span className="ms-auto shrink-0 text-caption text-warning">
                                {item.reason}
                              </span>
                            </div>
                            {item.detail ? (
                              <p className="truncate text-caption text-muted-foreground/80">
                                {item.detail}
                              </p>
                            ) : null}
                          </div>
                        );
                      }

                      const run = item.run;
                      const tone = runStatusLabel(run);
                      const timeText = formatRoutineRunAt(run, i18n.locale);
                      const canJump = Boolean(run.messageId);
                      const delivery = deliveryByRunId.get(run.id);
                      const rowContent = (
                        <>
                          <time
                            dateTime={routineRunAt(run)}
                            className="truncate text-caption text-foreground"
                          >
                            {timeText}
                          </time>
                          <span className={`ms-auto shrink-0 text-caption ${tone.textClass}`}>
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
                            <p className="truncate px-1.5 text-caption text-destructive">
                              {normalizeRunError(run.error, translateRunError, i18n.locale).summary}
                            </p>
                          ) : null}
                          {delivery ? (
                            <div className="flex items-center justify-between gap-2 px-1.5 text-caption">
                              <span
                                className={
                                  delivery.status === "sent"
                                    ? "truncate text-success"
                                    : "truncate text-destructive"
                                }
                              >
                                {delivery.status === "sent"
                                  ? t`Delivered · ${delivery.targetLabel}`
                                  : delivery.error
                                    ? t`Delivery failed (${delivery.error})`
                                    : t`Delivery failed`}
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
                                  <span>
                                    {resendingRunId === run.id ? t`Resending…` : t`Resend`}
                                  </span>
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
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-primary py-1.5 text-label font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="size-3" aria-hidden="true" />
                  <span>{busyIds.has(selectedRoutine.id) ? t`Running…` : t`Run Now`}</span>
                </button>
                <button
                  type="button"
                  disabled={busyIds.has(selectedRoutine.id)}
                  onClick={() => void handleToggleActive(selectedRoutine)}
                  className="inline-flex items-center justify-center gap-1 rounded-full bg-muted px-3 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted/80 disabled:opacity-50 whitespace-nowrap"
                >
                  {selectedRoutine.active ? (
                    <>
                      <Pause className="size-3" aria-hidden="true" />
                      <span>{t`Pause`}</span>
                    </>
                  ) : (
                    <>
                      <Play className="size-3" aria-hidden="true" />
                      <span>{t`Enable`}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : selectedWorkflow ? (
            <div className="shrink-0 space-y-3 border-t border-border/50 pt-3.5">
              <div className="space-y-1.5">
                <div className="flex w-full items-start justify-between gap-2">
                  <h2 className="min-w-0 truncate text-body-sm font-semibold text-foreground">
                    {selectedWorkflow.name}
                  </h2>
                  <span className="inline-flex shrink-0 items-center gap-1 text-caption font-medium text-foreground">
                    <span className="size-1.5 rounded-full bg-success" />
                    <span>{t`Workflow`}</span>
                  </span>
                </div>
                <p className="font-mono text-caption text-muted-foreground">
                  {selectedWorkflow.scheduleTime}
                  {selectedWorkflow.nextRunAt
                    ? ` · ${formatRelativeDate(toDateKey(new Date(selectedWorkflow.nextRunAt), tz), todayKey)}`
                    : ""}
                </p>
                {selectedWorkflow.description ? (
                  <p className="line-clamp-2 text-label leading-relaxed text-muted-foreground">
                    {selectedWorkflow.description}
                  </p>
                ) : null}
              </div>

              {selectedWorkflow.latestRun ? (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/40 px-2.5 py-2 text-caption">
                  <span className="truncate text-muted-foreground">
                    {new Date(selectedWorkflow.latestRun.startedAt).toLocaleString(i18n.locale, {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span
                    className={
                      selectedWorkflow.latestRun.status === "succeeded"
                        ? "text-success"
                        : selectedWorkflow.latestRun.status === "failed"
                          ? "text-destructive"
                          : selectedWorkflow.latestRun.status === "cancelled"
                            ? "text-muted-foreground"
                            : "text-warning"
                    }
                  >
                    {selectedWorkflow.latestRun.status === "succeeded"
                      ? t`Completed`
                      : selectedWorkflow.latestRun.status === "failed"
                        ? t`Failed`
                        : selectedWorkflow.latestRun.status === "waiting"
                          ? t`Awaiting confirmation`
                          : selectedWorkflow.latestRun.status === "cancelled"
                            ? t`Stopped`
                            : t`Running`}
                  </span>
                </div>
              ) : null}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={runningWorkflowId === selectedWorkflow.workflowId}
                  onClick={() => void handleRunWorkflowNow(selectedWorkflow)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-primary py-1.5 text-label font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="size-3" aria-hidden="true" />
                  <span>
                    {runningWorkflowId === selectedWorkflow.workflowId ? t`Running…` : t`Run Now`}
                  </span>
                </button>
                {onOpenWorkflow ? (
                  <button
                    type="button"
                    onClick={() => onOpenWorkflow(selectedWorkflow.workflowId)}
                    className="inline-flex items-center justify-center gap-1 rounded-full bg-muted px-3 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted/80 whitespace-nowrap"
                  >
                    <ExternalLink className="size-3" aria-hidden="true" />
                    <span>{t`Edit`}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="border-t border-border/50 pt-3.5 text-center text-label text-muted-foreground">
              {t`Select any schedule card to view details and run history`}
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
      {confirmDialog}
    </div>
  );
}
