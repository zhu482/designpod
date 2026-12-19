import type {
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { Handle, Position } from "@designpod/canvas-workbench";
import { toast } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  CalendarClock,
  Check,
  ChevronDown,
  Copy,
  LoaderCircle,
  MessageSquare as MessageSquareText,
  MousePointerClick,
  Play,
  Plus,
  Trash2,
  Webhook,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

type TriggerModeId = "chat" | "schedule" | "manual" | "webhook";

const TRIGGER_MODE_LIST: ReadonlyArray<{
  id: TriggerModeId;
  label: MessageDescriptor;
  iconBg: string;
  icon: typeof CalendarClock;
}> = [
  {
    id: "chat",
    label: msg`Chat Mention`,
    iconBg: "bg-[#C7BEDB]/35",
    icon: MessageSquareText,
  },
  {
    id: "schedule",
    label: msg`Schedule`,
    iconBg: "bg-[#F0B699]/30",
    icon: CalendarClock,
  },
  {
    id: "manual",
    label: msg`Manual`,
    iconBg: "bg-muted",
    icon: MousePointerClick,
  },
  {
    id: "webhook",
    label: msg`Webhook`,
    iconBg: "bg-muted",
    icon: Webhook,
  },
];

const FREQ_OPTIONS: ReadonlyArray<{ value: string; label: MessageDescriptor }> = [
  { value: "一次", label: msg`Once` },
  { value: "每小时", label: msg`Hourly` },
  { value: "每天", label: msg`Daily` },
  { value: "每周", label: msg`Weekly` },
  { value: "每月", label: msg`Monthly` },
  { value: "每年", label: msg`Yearly` },
  { value: "自定义", label: msg`Custom` },
];
const TIME_PRESETS = ["09:00", "12:30", "18:00", "21:00"] as const;
const WEEKDAYS: ReadonlyArray<{ value: string; label: MessageDescriptor }> = [
  { value: "周一", label: msg`Mon` },
  { value: "周二", label: msg`Tue` },
  { value: "周三", label: msg`Wed` },
  { value: "周四", label: msg`Thu` },
  { value: "周五", label: msg`Fri` },
  { value: "周六", label: msg`Sat` },
  { value: "周日", label: msg`Sun` },
];
const MONTH_DAYS: ReadonlyArray<{ value: string; label: MessageDescriptor }> = [
  { value: "1 日", label: msg`1st` },
  { value: "5 日", label: msg`5th` },
  { value: "10 日", label: msg`10th` },
  { value: "15 日", label: msg`15th` },
  { value: "20 日", label: msg`20th` },
  { value: "25 日", label: msg`25th` },
];

function buildCronFromSchedule(
  freq: string,
  subfreq: string,
  time: string,
  scheduleDate?: string,
): string {
  const [hourRaw, minRaw] = time.split(":");
  const hour = Number.parseInt(hourRaw || "9", 10);
  const minute = Number.parseInt(minRaw || "0", 10);
  const h = Number.isFinite(hour) ? hour : 9;
  const m = Number.isFinite(minute) ? minute : 0;

  if (freq === "每小时") return `${m} * * * *`;
  if (freq === "一次") {
    const match = scheduleDate?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      const month = Number.parseInt(match[2]!, 10);
      const day = Number.parseInt(match[3]!, 10);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${m} ${h} ${day} ${month} *`;
      }
    }
    const now = new Date();
    return `${m} ${h} ${now.getDate()} ${now.getMonth() + 1} *`;
  }
  if (freq === "每周") {
    const idx = WEEKDAYS.findIndex((item) => item.value === subfreq);
    const dow = idx >= 0 ? (idx + 1) % 7 : 1;
    return `${m} ${h} * * ${dow}`;
  }
  if (freq === "每月") {
    const dayNum = Number.parseInt(subfreq, 10);
    const dom = Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31 ? dayNum : 1;
    return `${m} ${h} ${dom} * *`;
  }
  if (freq === "每年") {
    const match = subfreq.match(/^(\d{1,2})[-/月](\d{1,2})/);
    const month = match ? Number.parseInt(match[1]!, 10) : 1;
    const day = match ? Number.parseInt(match[2]!, 10) : 1;
    const safeMonth = Number.isFinite(month) && month >= 1 && month <= 12 ? month : 1;
    const safeDay = Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1;
    return `${m} ${h} ${safeDay} ${safeMonth} *`;
  }
  return `${m} ${h} * * *`;
}

function formatNextRunPreview(freq: string, time: string, locale: string): string {
  if (freq === "每小时" || freq === "hourly") {
    const next = new Date(Date.now() + 60 * 60 * 1000);
    const datePart = next.toLocaleDateString(locale, { month: "short", day: "numeric" });
    return `${datePart} ${String(next.getHours()).padStart(2, "0")}:00`;
  }
  const [hourRaw, minRaw] = time.split(":");
  const parsedH = Number.parseInt(hourRaw ?? "9", 10);
  const parsedM = Number.parseInt(minRaw ?? "0", 10);
  const targetH = Number.isFinite(parsedH) && parsedH >= 0 && parsedH <= 23 ? parsedH : 9;
  const targetM = Number.isFinite(parsedM) && parsedM >= 0 && parsedM <= 59 ? parsedM : 0;
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetH, targetM, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  const datePart = next.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    weekday: "short",
  });
  return `${datePart} ${String(targetH).padStart(2, "0")}:${String(targetM).padStart(2, "0")}`;
}

export interface LoomWorkflowTriggerCardProps {
  workflowId?: string | undefined;
  node: LoomWorkflowNode;
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  statusBadge: React.ReactNode;
}

export function LoomWorkflowTriggerCard({
  workflowId,
  node,
  stepRun,
  selected,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  statusBadge,
}: LoomWorkflowTriggerCardProps) {
  const { t, i18n } = useLingui();
  const cardRootRef = useRef<HTMLDivElement | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false);
  const [freqDropdownOpen, setFreqDropdownOpen] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [justTriggered, setJustTriggered] = useState(false);
  const [webhookSecretDraft, setWebhookSecretDraft] = useState("");

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    setWebhookSecretDraft("");
  }, [node.id]);

  useEffect(() => {
    if (!modeDropdownOpen && !freqDropdownOpen) return;
    const onDocPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (cardRootRef.current && cardRootRef.current.contains(target)) return;
      setModeDropdownOpen(false);
      setFreqDropdownOpen(false);
    };
    document.addEventListener("mousedown", onDocPointerDown);
    return () => document.removeEventListener("mousedown", onDocPointerDown);
  }, [modeDropdownOpen, freqDropdownOpen]);

  const asStr = (key: string, fallback = "") =>
    typeof node.config[key] === "string" ? (node.config[key] as string) : fallback;

  const rawTriggerType = asStr("triggerType", "manual");
  const triggerType: TriggerModeId = TRIGGER_MODE_LIST.some((m) => m.id === rawTriggerType)
    ? (rawTriggerType as TriggerModeId)
    : "manual";
  const activeMode = TRIGGER_MODE_LIST.find((m) => m.id === triggerType) ?? TRIGGER_MODE_LIST[2]!;
  const ActiveModeIcon = activeMode.icon;

  const includeCanvasContext = node.config.includeCanvasContext === true;
  const scheduleFreq = asStr("scheduleFreq", "每天");
  const scheduleTime = asStr("scheduleTime", "09:00");
  const scheduleDate = asStr("scheduleDate", new Date().toISOString().slice(0, 10));
  const scheduleSubfreq = asStr(
    "scheduleSubfreq",
    scheduleFreq === "每周"
      ? "周一"
      : scheduleFreq === "每月"
        ? "1 日"
        : scheduleFreq === "每年"
          ? "01-01"
          : scheduleFreq,
  );

  const stopCanvasInteraction = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== node.title) {
      onUpdateNode({ title: trimmed });
    } else {
      setTitleDraft(node.title);
    }
  };

  const updateSchedule = (
    nextFreq: string,
    nextSubfreq: string,
    nextTime: string,
    nextDate = scheduleDate,
  ) => {
    const nextConfig: Record<string, unknown> = {
      ...node.config,
      scheduleFreq: nextFreq,
      scheduleSubfreq: nextSubfreq,
      scheduleTime: nextTime,
      ...(nextFreq === "一次" ? { scheduleDate: nextDate } : {}),
    };
    if (nextFreq === "自定义") {
      if (typeof node.config.cron !== "string" || !node.config.cron.trim()) {
        nextConfig.cron = buildCronFromSchedule("每天", "每天", nextTime);
      }
    } else {
      nextConfig.cron = buildCronFromSchedule(nextFreq, nextSubfreq, nextTime, nextDate);
    }
    onUpdateNode({ config: nextConfig });
  };

  const handleCycleSubfreq = () => {
    if (scheduleFreq === "每周") {
      const idx = WEEKDAYS.findIndex((item) => item.value === scheduleSubfreq);
      const nextSub = WEEKDAYS[(idx + 1) % WEEKDAYS.length]!.value;
      updateSchedule(scheduleFreq, nextSub, scheduleTime);
    } else if (scheduleFreq === "每月") {
      const idx = MONTH_DAYS.findIndex((item) => item.value === scheduleSubfreq);
      const nextSub = MONTH_DAYS[(idx + 1) % MONTH_DAYS.length]!.value;
      updateSchedule(scheduleFreq, nextSub, scheduleTime);
    } else {
      setFreqDropdownOpen((v) => !v);
      setModeDropdownOpen(false);
    }
  };

  const resolveScheduleLabel = (rawValue: string): string => {
    const match =
      FREQ_OPTIONS.find((item) => item.value === rawValue) ??
      WEEKDAYS.find((item) => item.value === rawValue) ??
      MONTH_DAYS.find((item) => item.value === rawValue);
    return match ? i18n._(match.label) : rawValue;
  };

  const handleCycleTime = () => {
    const idx = TIME_PRESETS.indexOf(scheduleTime as (typeof TIME_PRESETS)[number]);
    const nextTime = TIME_PRESETS[(idx + 1) % TIME_PRESETS.length]!;
    updateSchedule(scheduleFreq, scheduleSubfreq, nextTime);
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "表单入口" ? node.subtitle : t`Canvas · Form Card (Entry)`;

  const cardRingClass = selected
    ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-border shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-foreground/25";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={modeDropdownOpen || freqDropdownOpen ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      {/* Floating Node Action Toolbar Above Card (Selection Only) */}
      {selected && (
        <div
          role="toolbar"
          aria-label={t`Node actions`}
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={t`Delete node`}
            aria-label={t`Delete node`}
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-destructive/15 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Floating Header Outside Card Top-Left */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 text-foreground">
            <Zap className="size-3.5 shrink-0" />
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onMouseDown={stopCanvasInteraction}
                onClick={stopCanvasInteraction}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(node.title);
                    setEditingTitle(false);
                  }
                }}
                className="nodrag w-28 rounded border border-input bg-card px-1.5 py-0.5 text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground outline-none"
              />
            ) : (
              <button
                type="button"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingTitle(true);
                }}
                title={t`Double-click to rename node`}
                className="truncate text-left text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground"
              >
                {node.title}
              </button>
            )}
          </span>

          <span className="truncate rounded-full border border-border bg-card/90 px-3 py-1 text-label font-medium leading-[16px] tracking-[0.1px] text-muted-foreground">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">{statusBadge}</div>
      </div>

      {/* Outer Card Shell */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-card p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Right-Side Output Connector Port (+) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-border"
        />
        <Handle
          type="source"
          position={Position.Right}
          style={{
            left: "calc(100% + 12px)",
            right: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-border !bg-card !text-muted-foreground !shadow-md !transition-colors hover:!border-foreground/35 hover:!text-foreground"
        >
          <Plus className="pointer-events-none size-4" />
        </Handle>

        {/* Bottom-Right Decorative Corner Handle */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-br-lg border-r-2 border-b-2 border-foreground/25"
        />

        {/* Inner Tonal Container */}
        <div
          onMouseDown={stopCanvasInteraction}
          className="nodrag nowheel relative divide-y divide-border rounded-[16px] border border-border/80 bg-background"
        >
          {/* Row 1: Trigger Mode Selector */}
          <div className="relative">
            <button
              type="button"
              aria-expanded={modeDropdownOpen}
              onClick={(e) => {
                e.stopPropagation();
                setFreqDropdownOpen(false);
                setModeDropdownOpen((v) => !v);
              }}
              className="flex w-full items-center justify-between rounded-t-[16px] px-3 py-3 transition-colors duration-120 hover:bg-muted/70"
            >
              <span className="flex items-center gap-3">
                <span
                  className={`flex size-8 items-center justify-center rounded-[12px] text-foreground ${activeMode.iconBg}`}
                >
                  <ActiveModeIcon className="size-4" />
                </span>
                <span className="text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground">
                  {i18n._(activeMode.label)}
                </span>
              </span>
              <ChevronDown
                className={`size-4 text-muted-foreground transition-transform duration-150 ${
                  modeDropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {/* Mode Glass Dropdown Menu */}
            {modeDropdownOpen && (
              <div
                role="menu"
                aria-label={t`Select trigger mode`}
                className="absolute left-0 top-full z-[var(--z-popover,50)] mt-1 flex w-56 flex-col gap-0.5 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
              >
                {TRIGGER_MODE_LIST.map((item) => {
                  const OptIcon = item.icon;
                  const isCurrent = item.id === triggerType;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onUpdateNode({ config: { ...node.config, triggerType: item.id } });
                        setModeDropdownOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-[12px] px-2 py-2 transition-colors duration-120 hover:bg-muted ${
                        isCurrent ? "bg-muted" : ""
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <span
                          className={`flex size-7 items-center justify-center rounded-[12px] ${
                            isCurrent ? "bg-card text-foreground" : "bg-muted text-muted-foreground"
                          }`}
                        >
                          <OptIcon className="size-3.5" />
                        </span>
                        <span className="text-body leading-[21px] text-foreground">
                          {i18n._(item.label)}
                        </span>
                      </span>
                      {isCurrent && <Check className="size-4 text-foreground" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Dynamic Body: Mode = Schedule */}
          {triggerType === "schedule" && (
            <div className="divide-y divide-border">
              <div className="relative flex flex-wrap items-center gap-2 px-3 py-3">
                <button
                  type="button"
                  aria-expanded={freqDropdownOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setModeDropdownOpen(false);
                    setFreqDropdownOpen((v) => !v);
                  }}
                  className="rounded-lg border border-border bg-muted px-3 py-1 text-body leading-[21px] text-foreground transition-colors duration-120 hover:border-foreground/30 hover:bg-card"
                >
                  {resolveScheduleLabel(scheduleFreq)}
                </button>
                <span className="text-body leading-[21px] text-muted-foreground">{t`on`}</span>
                <button
                  type="button"
                  onClick={handleCycleSubfreq}
                  className="rounded-lg border border-border bg-muted px-3 py-1 text-body leading-[21px] text-foreground transition-colors duration-120 hover:border-foreground/30 hover:bg-card"
                >
                  {resolveScheduleLabel(scheduleSubfreq)}
                </button>
                <span className="text-body leading-[21px] text-muted-foreground">{t`at`}</span>
                <button
                  type="button"
                  onClick={handleCycleTime}
                  title={t`Click to cycle run time`}
                  className="rounded-lg border border-border bg-muted px-3 py-1 font-mono text-label leading-[18px] text-foreground transition-colors duration-120 hover:border-foreground/30 hover:bg-card"
                >
                  {scheduleTime}
                </button>

                {scheduleFreq === "一次" && (
                  <input
                    type="date"
                    aria-label={t`Run date`}
                    value={scheduleDate}
                    onChange={(e) =>
                      updateSchedule("一次", scheduleSubfreq, scheduleTime, e.target.value)
                    }
                    className="mt-1 w-full rounded-[10px] border border-input bg-card px-2.5 py-1 font-mono text-label text-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none"
                  />
                )}

                {scheduleFreq === "每年" && (
                  <input
                    type="text"
                    aria-label={t`Month and day (MM-DD)`}
                    value={scheduleSubfreq}
                    onChange={(e) => updateSchedule("每年", e.target.value, scheduleTime)}
                    placeholder="MM-DD (e.g. 01-01)"
                    className="mt-1 w-full rounded-[10px] border border-input bg-card px-2.5 py-1 font-mono text-label text-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none"
                  />
                )}

                {scheduleFreq === "自定义" && (
                  <input
                    type="text"
                    value={asStr("cron", "0 9 * * *")}
                    onChange={(e) =>
                      onUpdateNode({ config: { ...node.config, cron: e.target.value } })
                    }
                    placeholder="Cron: 0 9 * * *"
                    className="mt-1 w-full rounded-[10px] border border-input bg-card px-2.5 py-1 font-mono text-label text-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none"
                  />
                )}

                {freqDropdownOpen && (
                  <div
                    role="menu"
                    aria-label={t`Select repeat frequency`}
                    className="absolute left-3 top-full z-[var(--z-popover,50)] mt-1 flex w-44 flex-col gap-0.5 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
                  >
                    {FREQ_OPTIONS.map((opt) => {
                      const isCurrent = scheduleFreq === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            const nextSub =
                              opt.value === "每周"
                                ? "周一"
                                : opt.value === "每月"
                                  ? "1 日"
                                  : opt.value === "每年"
                                    ? "01-01"
                                    : opt.value;
                            updateSchedule(opt.value, nextSub, scheduleTime);
                            setFreqDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-[12px] px-3 py-1 text-body leading-[21px] text-foreground transition-colors duration-120 hover:bg-muted ${
                            isCurrent ? "bg-muted" : ""
                          }`}
                        >
                          <span>{i18n._(opt.label)}</span>
                          {isCurrent && <Check className="size-4 text-foreground" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 px-3 py-3">
                <span className="text-body leading-[21px] text-muted-foreground">
                  {t`Next run`}
                </span>
                <span className="text-body leading-[21px] text-foreground tabular-nums">
                  {formatNextRunPreview(scheduleFreq, scheduleTime, i18n.locale)}
                </span>
              </div>
            </div>
          )}

          {/* Dynamic Body: Mode = Chat */}
          {triggerType === "chat" && (
            <div className="divide-y divide-border">
              <div className="flex flex-col gap-2 px-3 py-3">
                <span className="text-label font-medium leading-[16px] tracking-[0.1px] text-muted-foreground">
                  {t`Trigger command or keywords`}
                </span>
                <div className="flex items-center gap-2 rounded-[10px] border border-border bg-card px-3 py-1.5 focus-within:border-foreground/30">
                  <span className="font-mono text-label leading-[18px] text-muted-foreground">
                    /
                  </span>
                  <input
                    type="text"
                    value={asStr("scenario")}
                    placeholder={t`poster-gen or describe matching chat scenarios...`}
                    onChange={(e) =>
                      onUpdateNode({ config: { ...node.config, scenario: e.target.value } })
                    }
                    className="w-full border-0 bg-transparent p-0 font-mono text-label leading-[18px] text-foreground placeholder:text-faint-foreground focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between px-3 py-3">
                <span className="text-label leading-[18px] text-muted-foreground">
                  {t`Include chat context and images`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateNode({
                      config: { ...node.config, includeCanvasContext: !includeCanvasContext },
                    })
                  }
                  className={`rounded-full px-2.5 py-1 text-label font-medium leading-[16px] tracking-[0.1px] transition-colors ${
                    includeCanvasContext
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-foreground hover:bg-card"
                  }`}
                >
                  {includeCanvasContext ? t`On` : t`Enable`}
                </button>
              </div>
            </div>
          )}

          {/* Dynamic Body: Mode = Manual */}
          {triggerType === "manual" && (
            <div className="divide-y divide-border">
              <div className="flex flex-col gap-1.5 px-3 py-3">
                <span className="text-body leading-[21px] text-foreground">
                  {t`Manual trigger`}
                </span>
                <p className="text-label leading-[18px] text-muted-foreground">
                  {t`Click "Run Now" below or "Run Workflow" in the top bar to start.`}
                </p>
                <input
                  type="text"
                  value={asStr("defaultInput")}
                  placeholder={t`Default input topic (optional)...`}
                  onChange={(e) =>
                    onUpdateNode({ config: { ...node.config, defaultInput: e.target.value } })
                  }
                  className="mt-1 w-full rounded-[10px] border border-input bg-card px-3 py-1.5 text-label leading-[18px] text-foreground placeholder:text-faint-foreground focus:border-ring focus:ring-3 focus:ring-ring/30 focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between px-3 py-3">
                <span className="text-label leading-[18px] text-muted-foreground">
                  {t`Include canvas context before run`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateNode({
                      config: { ...node.config, includeCanvasContext: !includeCanvasContext },
                    })
                  }
                  className={`rounded-full px-2.5 py-1 text-label font-medium leading-[16px] tracking-[0.1px] transition-colors ${
                    includeCanvasContext
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {includeCanvasContext ? t`On` : t`Off`}
                </button>
              </div>
            </div>
          )}

          {/* Dynamic Body: Mode = Webhook */}
          {triggerType === "webhook" && (
            <div className="divide-y divide-border">
              <div className="flex flex-col gap-2 px-3 py-3">
                <div className="flex items-center justify-between">
                  <span className="text-label font-medium leading-[16px] tracking-[0.1px] text-muted-foreground">
                    {t`Callback URL`}
                  </span>
                  <span className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-label leading-[18px] text-foreground">
                    POST
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-card px-2.5 py-1.5">
                  <span className="truncate font-mono text-label leading-[18px] text-foreground">
                    {asStr("webhookId")
                      ? `/api/loom/webhook/workflows/${asStr("webhookId")}`
                      : `/api/loom/workflows/${workflowId || "..."}/webhook`}
                  </span>
                  <button
                    type="button"
                    title={t`Copy URL`}
                    aria-label={t`Copy URL`}
                    onClick={() => {
                      const origin =
                        typeof window !== "undefined"
                          ? window.location.origin
                          : "http://127.0.0.1:5203";
                      const webhookPath = asStr("webhookId")
                        ? `/api/loom/webhook/workflows/${asStr("webhookId")}`
                        : `/api/loom/workflows/${workflowId || "wf"}/webhook`;
                      const url = `${origin}${webhookPath}`;
                      void navigator.clipboard.writeText(url);
                      setCopiedWebhook(true);
                      toast.success(t`Webhook URL copied`);
                      setTimeout(() => setCopiedWebhook(false), 1500);
                    }}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    {copiedWebhook ? (
                      <Check className="size-3.5 text-success" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-2 px-3 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-label leading-[18px] text-muted-foreground">
                    {t`Auth secret`}
                  </span>
                  {node.config.hasWebhookSecret === true && (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-label font-medium text-success">
                      {t`Configured`}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    value={webhookSecretDraft}
                    placeholder={
                      node.config.hasWebhookSecret === true
                        ? t`Enter new secret to rotate`
                        : t`Bearer / HMAC-SHA256 secret`
                    }
                    onChange={(e) => setWebhookSecretDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && webhookSecretDraft.trim()) {
                        const nextConfig: Record<string, unknown> = {
                          ...node.config,
                          webhookSecret: webhookSecretDraft.trim(),
                        };
                        delete nextConfig.clearWebhookSecret;
                        onUpdateNode({ config: nextConfig });
                        setWebhookSecretDraft("");
                        toast.success(t`Webhook secret updated`);
                      }
                    }}
                    className="min-w-0 flex-1 rounded-[8px] border border-input bg-card px-2 py-1 font-mono text-label leading-[18px] text-foreground placeholder:text-faint-foreground focus:border-ring focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!webhookSecretDraft.trim()}
                    onClick={() => {
                      const trimmed = webhookSecretDraft.trim();
                      if (!trimmed) return;
                      const nextConfig: Record<string, unknown> = {
                        ...node.config,
                        webhookSecret: trimmed,
                      };
                      delete nextConfig.clearWebhookSecret;
                      onUpdateNode({ config: nextConfig });
                      setWebhookSecretDraft("");
                      toast.success(t`Webhook secret updated`);
                    }}
                    className="shrink-0 rounded-[8px] bg-primary px-2.5 py-1 text-label font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40"
                  >
                    {node.config.hasWebhookSecret === true ? t`Rotate` : t`Save`}
                  </button>
                  {node.config.hasWebhookSecret === true && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextConfig: Record<string, unknown> = {
                          ...node.config,
                          clearWebhookSecret: true,
                        };
                        delete nextConfig.webhookSecret;
                        onUpdateNode({ config: nextConfig });
                        setWebhookSecretDraft("");
                        toast.info(t`Webhook secret cleared`);
                      }}
                      className="shrink-0 rounded-[8px] border border-border bg-card px-2 py-1 text-label text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
                    >
                      {t`Clear`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-destructive/15 px-3 py-2 text-label text-destructive">
            {stepRun.error}
          </div>
        )}

        {/* Bottom Primary CTA Button */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={() => {
            setJustTriggered(true);
            setTimeout(() => setJustTriggered(false), 1200);
            onRunWorkflow(asStr("defaultInput"));
          }}
          className="nodrag flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary py-3 text-body-sm font-medium leading-[18px] text-primary-foreground shadow-sm transition-colors duration-120 hover:bg-primary-hover disabled:opacity-60"
        >
          <span>
            {isRunningWorkflow
              ? t`Triggering...`
              : justTriggered
                ? t`Workflow triggered`
                : t`Run Now`}
          </span>
          {isRunningWorkflow ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : justTriggered ? (
            <Check className="size-3.5" />
          ) : (
            <Play className="size-3.5 fill-current" />
          )}
        </button>
      </article>
    </div>
  );
}
