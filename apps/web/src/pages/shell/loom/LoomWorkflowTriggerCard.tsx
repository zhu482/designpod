import { Handle, Position } from "@loom/canvas-workbench";
import type { LoomWorkflowNode, LoomWorkflowStepRun } from "@loom/contracts/workflow-graph";
import { toast } from "@opendesignbot/ui-web";
import {
  CalendarClock,
  Check,
  ChevronDown,
  Copy,
  Loader2,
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
  label: string;
  iconBg: string;
  icon: typeof CalendarClock;
}> = [
  {
    id: "chat",
    label: "对话唤起",
    iconBg: "bg-[#C7BEDB]/35",
    icon: MessageSquareText,
  },
  {
    id: "schedule",
    label: "定时",
    iconBg: "bg-[#F0B699]/30",
    icon: CalendarClock,
  },
  {
    id: "manual",
    label: "手动",
    iconBg: "bg-[#EFEFF2]",
    icon: MousePointerClick,
  },
  {
    id: "webhook",
    label: "Webhook",
    iconBg: "bg-[#F4F2F7]",
    icon: Webhook,
  },
];

const FREQ_OPTIONS = ["一次", "每小时", "每天", "每周", "每月", "每年", "自定义"] as const;
const TIME_PRESETS = ["09:00", "12:30", "18:00", "21:00"] as const;
const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
const MONTH_DAYS = ["1 日", "5 日", "10 日", "15 日", "20 日", "25 日"] as const;

function buildCronFromSchedule(freq: string, subfreq: string, time: string): string {
  const [hourRaw, minRaw] = time.split(":");
  const hour = Number.parseInt(hourRaw || "9", 10);
  const minute = Number.parseInt(minRaw || "0", 10);
  const h = Number.isFinite(hour) ? hour : 9;
  const m = Number.isFinite(minute) ? minute : 0;

  if (freq === "每小时") return `${m} * * * *`;
  if (freq === "每周") {
    const idx = WEEKDAYS.indexOf(subfreq as (typeof WEEKDAYS)[number]);
    const dow = idx >= 0 ? (idx + 1) % 7 : 1;
    return `${m} ${h} * * ${dow}`;
  }
  if (freq === "每月") {
    const dayNum = Number.parseInt(subfreq, 10);
    const dom = Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31 ? dayNum : 1;
    return `${m} ${h} ${dom} * *`;
  }
  return `${m} ${h} * * *`;
}

function formatNextRunPreview(freq: string, time: string): string {
  if (freq === "每小时") {
    const next = new Date(Date.now() + 60 * 60 * 1000);
    return `${next.getMonth() + 1}月${next.getDate()}日 ${String(next.getHours()).padStart(2, "0")}:00`;
  }
  const [hourRaw, minRaw] = time.split(":");
  const targetH = Number.parseInt(hourRaw || "9", 10) || 9;
  const targetM = Number.parseInt(minRaw || "0", 10) || 0;
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetH, targetM, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  const weekdayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
  return `${next.getMonth() + 1}月${next.getDate()}日${weekdayNames[next.getDay()]} ${String(targetH).padStart(2, "0")}:${String(targetM).padStart(2, "0")}`;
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
  const cardRootRef = useRef<HTMLDivElement | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false);
  const [freqDropdownOpen, setFreqDropdownOpen] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [justTriggered, setJustTriggered] = useState(false);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    const onDocPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (cardRootRef.current && cardRootRef.current.contains(target)) return;
      setModeDropdownOpen(false);
      setFreqDropdownOpen(false);
    };
    document.addEventListener("mousedown", onDocPointerDown);
    return () => document.removeEventListener("mousedown", onDocPointerDown);
  }, []);

  const asStr = (key: string, fallback = "") =>
    typeof node.config[key] === "string" ? (node.config[key] as string) : fallback;

  const rawTriggerType = asStr("triggerType", "manual");
  const triggerType: TriggerModeId = TRIGGER_MODE_LIST.some((m) => m.id === rawTriggerType)
    ? (rawTriggerType as TriggerModeId)
    : "manual";
  const activeMode =
    TRIGGER_MODE_LIST.find((m) => m.id === triggerType) ?? TRIGGER_MODE_LIST[2]!;
  const ActiveModeIcon = activeMode.icon;

  const includeCanvasContext = node.config.includeCanvasContext === true;
  const scheduleFreq = asStr("scheduleFreq", "每天");
  const scheduleTime = asStr("scheduleTime", "09:00");
  const scheduleSubfreq = asStr(
    "scheduleSubfreq",
    scheduleFreq === "每周" ? "周一" : scheduleFreq === "每月" ? "1 日" : scheduleFreq,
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

  const updateSchedule = (nextFreq: string, nextSubfreq: string, nextTime: string) => {
    onUpdateNode({
      config: {
        ...node.config,
        scheduleFreq: nextFreq,
        scheduleSubfreq: nextSubfreq,
        scheduleTime: nextTime,
        cron: buildCronFromSchedule(nextFreq, nextSubfreq, nextTime),
      },
    });
  };

  const handleCycleSubfreq = () => {
    if (scheduleFreq === "每周") {
      const idx = WEEKDAYS.indexOf(scheduleSubfreq as (typeof WEEKDAYS)[number]);
      const nextSub = WEEKDAYS[(idx + 1) % WEEKDAYS.length]!;
      updateSchedule(scheduleFreq, nextSub, scheduleTime);
    } else if (scheduleFreq === "每月") {
      const idx = MONTH_DAYS.indexOf(scheduleSubfreq as (typeof MONTH_DAYS)[number]);
      const nextSub = MONTH_DAYS[(idx + 1) % MONTH_DAYS.length]!;
      updateSchedule(scheduleFreq, nextSub, scheduleTime);
    } else {
      setFreqDropdownOpen((v) => !v);
      setModeDropdownOpen(false);
    }
  };

  const handleCycleTime = () => {
    const idx = TIME_PRESETS.indexOf(scheduleTime as (typeof TIME_PRESETS)[number]);
    const nextTime = TIME_PRESETS[(idx + 1) % TIME_PRESETS.length]!;
    updateSchedule(scheduleFreq, scheduleSubfreq, nextTime);
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "表单入口" ? node.subtitle : "画布 · 表单卡(入口)";

  const cardRingClass = selected
    ? "border-[#141518] ring-[3px] ring-[#141518]/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-[#E6E7EB] shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-[#8E929B]/70";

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
          aria-label="节点操作"
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title="删除节点"
            aria-label="删除节点"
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
          <span className="inline-flex items-center gap-1 text-[#141518]">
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
                className="nodrag w-28 rounded border border-[#E6E7EB] bg-white px-1.5 py-0.5 text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518] outline-none"
              />
            ) : (
              <button
                type="button"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingTitle(true);
                }}
                title="双击修改节点名称"
                className="truncate text-left text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518]"
              >
                {node.title}
              </button>
            )}
          </span>

          <span className="truncate rounded-full border border-[#E6E7EB] bg-white/90 px-3 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">
          {statusBadge}
        </div>
      </div>

      {/* Outer Card Shell */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-white p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Right-Side Output Connector Port (+) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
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
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !text-[#5B5E66] !shadow-md !transition-colors hover:!border-[#8E929B] hover:!text-[#141518]"
        >
          <Plus className="pointer-events-none size-4" />
        </Handle>

        {/* Bottom-Right Decorative Corner Handle */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-br-lg border-r-2 border-b-2 border-[#8E929B]/60"
        />

        {/* Inner Tonal Container */}
        <div
          onMouseDown={stopCanvasInteraction}
          className="nodrag nowheel relative divide-y divide-[#E6E7EB] rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7]"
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
              className="flex w-full items-center justify-between rounded-t-[16px] px-3 py-3 transition-colors duration-120 hover:bg-[#EFEFF2]/70"
            >
              <span className="flex items-center gap-3">
                <span
                  className={`flex size-8 items-center justify-center rounded-[12px] text-[#141518] ${activeMode.iconBg}`}
                >
                  <ActiveModeIcon className="size-4" />
                </span>
                <span className="text-[14px] font-semibold leading-[20px] tracking-[-0.14px] text-[#141518]">
                  {activeMode.label}
                </span>
              </span>
              <ChevronDown
                className={`size-4 text-[#5B5E66] transition-transform duration-150 ${
                  modeDropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {/* Mode Glass Dropdown Menu */}
            {modeDropdownOpen && (
              <div
                role="menu"
                aria-label="选择触发方式"
                className="absolute left-0 top-full z-50 mt-1 flex w-56 flex-col gap-1 rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1 shadow-2xl backdrop-blur-2xl"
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
                      className={`flex w-full items-center justify-between rounded-[12px] px-2 py-2 transition-colors duration-120 hover:bg-[#EFEFF2] ${
                        isCurrent ? "bg-[#EFEFF2]" : ""
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <span
                          className={`flex size-7 items-center justify-center rounded-[12px] ${
                            isCurrent
                              ? "bg-white text-[#141518]"
                              : "bg-[#EFEFF2] text-[#5B5E66]"
                          }`}
                        >
                          <OptIcon className="size-3.5" />
                        </span>
                        <span className="text-[14px] leading-[21px] text-[#141518]">
                          {item.label}
                        </span>
                      </span>
                      {isCurrent && <Check className="size-4 text-[#141518]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Dynamic Body: Mode = Schedule (定时) */}
          {triggerType === "schedule" && (
            <div className="divide-y divide-[#E6E7EB]">
              <div className="relative flex flex-wrap items-center gap-2 px-3 py-3">
                <button
                  type="button"
                  aria-expanded={freqDropdownOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setModeDropdownOpen(false);
                    setFreqDropdownOpen((v) => !v);
                  }}
                  className="rounded-[10px] border border-[#E6E7EB] bg-[#EFEFF2] px-3 py-1 text-[14px] leading-[21px] text-[#141518] transition-colors duration-120 hover:border-[#8E929B] hover:bg-white"
                >
                  {scheduleFreq}
                </button>
                <span className="text-[14px] leading-[21px] text-[#5B5E66]">在</span>
                <button
                  type="button"
                  onClick={handleCycleSubfreq}
                  className="rounded-[10px] border border-[#E6E7EB] bg-[#EFEFF2] px-3 py-1 text-[14px] leading-[21px] text-[#141518] transition-colors duration-120 hover:border-[#8E929B] hover:bg-white"
                >
                  {scheduleSubfreq}
                </button>
                <span className="text-[14px] leading-[21px] text-[#5B5E66]">于</span>
                <button
                  type="button"
                  onClick={handleCycleTime}
                  title="点击切换运行时间"
                  className="rounded-[10px] border border-[#E6E7EB] bg-[#EFEFF2] px-3 py-1 font-mono text-[12px] leading-[18px] text-[#141518] transition-colors duration-120 hover:border-[#8E929B] hover:bg-white"
                >
                  {scheduleTime}
                </button>

                {scheduleFreq === "自定义" && (
                  <input
                    type="text"
                    value={asStr("cron", "0 9 * * *")}
                    onChange={(e) =>
                      onUpdateNode({ config: { ...node.config, cron: e.target.value } })
                    }
                    placeholder="Cron: 0 9 * * *"
                    className="mt-1 w-full rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1 font-mono text-[12px] text-[#141518] focus:border-[#8E929B] focus:outline-none"
                  />
                )}

                {freqDropdownOpen && (
                  <div
                    role="menu"
                    aria-label="选择重复频率"
                    className="absolute left-3 top-full z-50 mt-1 flex w-44 flex-col gap-1 rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1 shadow-2xl backdrop-blur-2xl"
                  >
                    {FREQ_OPTIONS.map((opt) => {
                      const isCurrent = scheduleFreq === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            const nextSub =
                              opt === "每周" ? "周一" : opt === "每月" ? "1 日" : opt;
                            updateSchedule(opt, nextSub, scheduleTime);
                            setFreqDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-[12px] px-3 py-1 text-[14px] leading-[21px] text-[#141518] transition-colors duration-120 hover:bg-[#EFEFF2] ${
                            isCurrent ? "bg-[#EFEFF2]" : ""
                          }`}
                        >
                          <span>{opt}</span>
                          {isCurrent && <Check className="size-4 text-[#141518]" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 px-3 py-3">
                <span className="text-[14px] leading-[21px] text-[#5B5E66]">下次运行</span>
                <span className="text-[14px] leading-[21px] text-[#141518] tabular-nums">
                  {formatNextRunPreview(scheduleFreq, scheduleTime)}
                </span>
              </div>
            </div>
          )}

          {/* Dynamic Body: Mode = Chat (对话唤起) */}
          {triggerType === "chat" && (
            <div className="divide-y divide-[#E6E7EB]">
              <div className="flex flex-col gap-2 px-3 py-3">
                <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
                  唤起指令或关键词
                </span>
                <div className="flex items-center gap-2 rounded-[10px] border border-[#E6E7EB] bg-white px-3 py-1.5 focus-within:border-[#8E929B]">
                  <span className="font-mono text-[12px] leading-[18px] text-[#5B5E66]">/</span>
                  <input
                    type="text"
                    value={asStr("scenario")}
                    placeholder="poster-gen 或描述适用对话场景..."
                    onChange={(e) =>
                      onUpdateNode({ config: { ...node.config, scenario: e.target.value } })
                    }
                    className="w-full border-0 bg-transparent p-0 font-mono text-[12px] leading-[18px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between px-3 py-3">
                <span className="text-[12px] leading-[18px] text-[#5B5E66]">
                  携带对话上下文与图片
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateNode({
                      config: { ...node.config, includeCanvasContext: !includeCanvasContext },
                    })
                  }
                  className={`rounded-full px-2.5 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] transition-colors ${
                    includeCanvasContext
                      ? "bg-[#141518] text-white"
                      : "bg-[#EFEFF2] text-[#141518] hover:bg-white"
                  }`}
                >
                  {includeCanvasContext ? "已开启" : "开启"}
                </button>
              </div>
            </div>
          )}

          {/* Dynamic Body: Mode = Manual (手动) */}
          {triggerType === "manual" && (
            <div className="divide-y divide-[#E6E7EB]">
              <div className="flex flex-col gap-1.5 px-3 py-3">
                <span className="text-[14px] leading-[21px] text-[#141518]">按需手动触发</span>
                <p className="text-[12px] leading-[18px] text-[#5B5E66]">
                  点击下方「立即运行」或顶栏「运行工作流」按钮即可开始执行。
                </p>
                <input
                  type="text"
                  value={asStr("defaultInput")}
                  placeholder="默认入参主题（可选）..."
                  onChange={(e) =>
                    onUpdateNode({ config: { ...node.config, defaultInput: e.target.value } })
                  }
                  className="mt-1 w-full rounded-[10px] border border-[#E6E7EB] bg-white px-3 py-1.5 text-[12px] leading-[18px] text-[#141518] placeholder:text-[#8E929B] focus:border-[#8E929B] focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between px-3 py-3">
                <span className="text-[12px] leading-[18px] text-[#5B5E66]">运行前带入画布</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateNode({
                      config: { ...node.config, includeCanvasContext: !includeCanvasContext },
                    })
                  }
                  className={`rounded-full px-2.5 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] transition-colors ${
                    includeCanvasContext
                      ? "bg-[#141518] text-white"
                      : "bg-[#EFEFF2] text-[#5B5E66] hover:text-[#141518]"
                  }`}
                >
                  {includeCanvasContext ? "已开启" : "关闭"}
                </button>
              </div>
            </div>
          )}

          {/* Dynamic Body: Mode = Webhook */}
          {triggerType === "webhook" && (
            <div className="divide-y divide-[#E6E7EB]">
              <div className="flex flex-col gap-2 px-3 py-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
                    回调地址
                  </span>
                  <span className="rounded-[6px] bg-[#EFEFF2] px-1.5 py-0.5 font-mono text-[12px] leading-[18px] text-[#141518]">
                    POST
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1.5">
                  <span className="truncate font-mono text-[12px] leading-[18px] text-[#141518]">
                    {`/api/loom/workflows/${workflowId || "..."}/webhook`}
                  </span>
                  <button
                    type="button"
                    title="复制地址"
                    aria-label="复制地址"
                    onClick={() => {
                      const origin =
                        typeof window !== "undefined"
                          ? window.location.origin
                          : "http://127.0.0.1:5203";
                      const url = `${origin}/api/loom/workflows/${workflowId || "wf"}/webhook`;
                      void navigator.clipboard.writeText(url);
                      setCopiedWebhook(true);
                      toast.success("已复制 Webhook 地址");
                      setTimeout(() => setCopiedWebhook(false), 1500);
                    }}
                    className="shrink-0 text-[#5B5E66] hover:text-[#141518]"
                  >
                    {copiedWebhook ? (
                      <Check className="size-3.5 text-[#2E9E5B]" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-3">
                <span className="shrink-0 text-[12px] leading-[18px] text-[#5B5E66]">
                  鉴权密钥
                </span>
                <input
                  type="text"
                  value={asStr("webhookSecret")}
                  placeholder="HMAC-SHA256 / 密钥"
                  onChange={(e) =>
                    onUpdateNode({ config: { ...node.config, webhookSecret: e.target.value } })
                  }
                  className="min-w-0 flex-1 border-0 bg-transparent p-0 text-right font-mono text-[12px] leading-[18px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-[#FFDAD6] px-3 py-2 text-[11.5px] text-[#93000A]">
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
          className="nodrag flex w-full cursor-pointer items-center justify-center gap-2 rounded-[16px] bg-[#141518] py-3 text-[13px] font-medium leading-[18px] text-white shadow-sm transition-colors duration-120 hover:bg-[#26282E] disabled:opacity-60"
        >
          <span>
            {isRunningWorkflow
              ? "触发中..."
              : justTriggered
                ? "已触发工作流"
                : "立即运行"}
          </span>
          {isRunningWorkflow ? (
            <Loader2 className="size-3.5 animate-spin" />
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
