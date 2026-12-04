import { Handle, Position } from "@loom/canvas-workbench";
import type {
  LoomNotificationChannel,
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@loom/contracts/workflow-graph";
import { BotAvatar, toast } from "@opendesignbot/ui-web";
import {
  TriangleAlert as AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  FileText,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquare,
  Play,
  Send,
  Settings,
  Trash2,
  LockOpen as Unlock,
  Webhook,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { NOTIFICATION_PROVIDER_META } from "../../settings/LoomNotificationChannelsPanel";
import type { LoomWorkflowBotOption } from "./LoomWorkflowNodeCard";

type NotifyTargetId = "notify" | "messaging" | "channel" | "file" | "webhook";

const CHANNEL_OPTIONS: ReadonlyArray<{
  id: NotifyTargetId;
  label: string;
  cta: string;
  icon: typeof Bell;
}> = [
  { id: "notify", label: "通知", cta: "运行", icon: Bell },
  { id: "messaging", label: "推送到通讯软件", cta: "发送通知", icon: MessageCircle },
  { id: "channel", label: "发送到对话", cta: "发送到对话", icon: MessageSquare },
  { id: "file", label: "保存文件", cta: "保存文件", icon: FileText },
  { id: "webhook", label: "推送 Webhook", cta: "推送 Webhook", icon: Webhook },
];

export interface LoomWorkflowNotifyCardProps {
  node: LoomWorkflowNode;
  bots?: readonly LoomWorkflowBotOption[];
  notificationChannels?: readonly LoomNotificationChannel[];
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: { title?: string; subtitle?: string; config?: Record<string, unknown> }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  onOpenMessagingSettings?: () => void;
  statusBadge?: ReactNode;
}

export function LoomWorkflowNotifyCard({
  node,
  bots = [],
  notificationChannels = [],
  stepRun,
  selected,
  hasUpstreamInput,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onRerunStep,
  onOpenMessagingSettings,
  statusBadge,
}: LoomWorkflowNotifyCardProps) {
  const cardRootRef = useRef<HTMLDivElement | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [lockedView, setLockedView] = useState(false);
  const [openMenu, setOpenMenu] = useState<"channel" | "bot" | null>(null);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRootRef.current && !cardRootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [openMenu]);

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

  const rawTarget = typeof node.config.target === "string" ? node.config.target : "notify";
  const notifyTarget: NotifyTargetId =
    rawTarget === "messaging" ||
    rawTarget === "channel" ||
    rawTarget === "file" ||
    rawTarget === "webhook"
      ? rawTarget
      : "notify";

  const activeChannel =
    CHANNEL_OPTIONS.find((c) => c.id === notifyTarget) ?? CHANNEL_OPTIONS[0]!;
  const ChannelIcon = activeChannel.icon;

  const message = typeof node.config.message === "string" ? node.config.message : "";
  const filePath = typeof node.config.filePath === "string" ? node.config.filePath : "";
  const webhookUrl = typeof node.config.webhookUrl === "string" ? node.config.webhookUrl : "";
  const targetBotId = typeof node.config.targetBotId === "string" ? node.config.targetBotId : "";

  const enabledChannels = notificationChannels.filter((c) => c.enabled);
  const rawChannelIds = Array.isArray(node.config.channelIds)
    ? node.config.channelIds.filter((id): id is string => typeof id === "string")
    : typeof node.config.channelId === "string" && node.config.channelId.trim()
      ? [node.config.channelId.trim()]
      : [];
  const enabledChannelIdSet = new Set(enabledChannels.map((c) => c.id));
  const selectedChannelIds = rawChannelIds.filter((id) => enabledChannelIdSet.has(id));

  const toggleMessagingChannel = (channelId: string) => {
    const exists = selectedChannelIds.includes(channelId);
    const nextIds = exists
      ? selectedChannelIds.filter((id) => id !== channelId)
      : [...selectedChannelIds, channelId];
    onUpdateNode({
      config: { ...node.config, channelIds: nextIds },
    });
  };

  const activeBot = bots.find((b) => b.id === targetBotId);
  const activeBotName = activeBot?.name || "当前运行助手对话频道";

  const canRun =
    hasUpstreamInput &&
    (notifyTarget !== "webhook" || webhookUrl.trim().length > 0) &&
    (notifyTarget !== "messaging" || selectedChannelIds.length > 0);

  const handleRunClick = () => {
    if (!hasUpstreamInput) {
      toast.info("连接一个上游输入后再运行该步骤");
      return;
    }
    if (notifyTarget === "messaging" && selectedChannelIds.length === 0) {
      toast.info("请先在「设置 → 消息渠道」连接并选择推送渠道");
      return;
    }
    if (notifyTarget === "webhook" && !webhookUrl.trim()) {
      toast.info("请先填写 Webhook 接收地址");
      return;
    }
    if (stepRun) onRerunStep();
    else onRunWorkflow();
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "通知与同步" && node.subtitle !== "结果通知"
      ? node.subtitle
      : "画布 · 表单卡(输出)";

  const cardRingClass = selected
    ? "border-[#141518] ring-[3px] ring-[#141518]/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-[#E6E7EB] shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-[#8E929B]/70";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={openMenu !== null ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      {/* Floating Node Action Toolbar Above Card (Absolute Overlay) */}
      {selected && (
        <div
          role="toolbar"
          aria-label="节点操作"
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-[#E6E7EB] bg-white/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={lockedView ? "解锁卡片编辑" : "锁定卡片"}
            aria-label={lockedView ? "解锁卡片编辑" : "锁定卡片"}
            onClick={() =>
              setLockedView((v) => {
                const next = !v;
                if (next) setOpenMenu(null);
                return next;
              })
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-[#EFEFF2] text-[#141518]"
                : "text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-[#E6E7EB]" />
          <button
            type="button"
            title="删除节点"
            aria-label="删除节点"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-120 hover:bg-[#FFDAD6] hover:text-[#93000A]"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Outside Eyebrow Header (Matches html (14).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium leading-[20px] tracking-[-0.07px] text-[#141518]">
            <Send className="size-3.5 shrink-0 text-[#5B5E66]" />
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
                className="nodrag w-28 rounded-md border border-[#E6E7EB] bg-white px-1.5 py-0.5 text-[13px] font-medium text-[#141518] outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={stopCanvasInteraction}
                onDoubleClick={() => {
                  if (!lockedView) setEditingTitle(true);
                }}
                className="truncate text-left hover:text-black"
                title="双击重命名"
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
        {/* Left Input Port (•) Outside Card (Terminal node: no right source port) */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
        />
        <Handle
          type="target"
          position={Position.Left}
          style={{
            right: "calc(100% + 12px)",
            left: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !shadow-md"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none size-2 rounded-full ${
              hasUpstreamInput ? "bg-[#2E9E5B]" : "bg-[#5B5E66]"
            }`}
          />
        </Handle>

        {/* Bottom-Right Corner Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-[#141518]/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />

        {/* Tonal Container */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7] ${
            openMenu !== null ? "z-30" : ""
          }`}
        >
          {/* Row 1: Channel Selector */}
          <div className="relative">
            <button
              type="button"
              disabled={lockedView}
              aria-expanded={openMenu === "channel"}
              onClick={() => {
                if (!lockedView) {
                  setOpenMenu((v) => (v === "channel" ? null : "channel"));
                }
              }}
              className="flex w-full items-center justify-between rounded-t-[16px] px-3 py-2.5 text-left transition-colors duration-120 hover:bg-[#EFEFF2]/70 disabled:cursor-not-allowed disabled:opacity-75"
            >
              <span className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-[10px] bg-[#C7BEDB]/35 text-[#141518]">
                  <ChannelIcon className="size-3.5" />
                </span>
                <span className="text-[13.5px] font-semibold text-[#141518]">
                  {activeChannel.label}
                </span>
              </span>
              <ChevronDown className="size-3.5 text-[#8E929B]" />
            </button>

            {openMenu === "channel" && (
              <div
                role="menu"
                aria-label="选择通知或同步渠道"
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute left-1 top-[calc(100%+4px)] z-50 flex w-56 flex-col gap-0.5 rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1.5 shadow-[0_12px_32px_rgba(20,21,24,0.14)] backdrop-blur-2xl"
              >
                {CHANNEL_OPTIONS.map((opt) => {
                  const OptIcon = opt.icon;
                  const isSel = opt.id === notifyTarget;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onUpdateNode({
                          config: { ...node.config, target: opt.id },
                        });
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-[#141518] transition-colors ${
                        isSel ? "bg-[#EFEFF2] font-medium" : "hover:bg-[#EFEFF2]/70"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="flex size-7 items-center justify-center rounded-[10px] border border-[#E6E7EB] bg-white text-[#141518]">
                          <OptIcon className="size-3.5" />
                        </span>
                        <span>{opt.label}</span>
                      </span>
                      {isSel && <Check className="size-3.5 text-[#141518]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Row 2: Channel-Specific Body */}
          {notifyTarget === "notify" && (
            <div className="rounded-b-[16px] border-t border-[#E6E7EB]/60 px-3 py-2.5">
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder="标题"
                aria-label="通知标题"
                className="w-full border-0 bg-transparent p-0 text-[13px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none disabled:opacity-75"
              />
            </div>
          )}

          {notifyTarget === "messaging" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-[#E6E7EB]/60 px-3 py-2.5">
              {enabledChannels.length === 0 ? (
                <div className="flex items-center justify-between gap-2 rounded-[12px] border border-dashed border-[#D6D8DE] bg-white/80 px-3 py-2.5">
                  <span className="text-[12px] text-[#5B5E66]">
                    尚未连接飞书、钉钉等通讯渠道
                  </span>
                  {onOpenMessagingSettings && (
                    <button
                      type="button"
                      onClick={onOpenMessagingSettings}
                      className="shrink-0 rounded-full bg-[#141518] px-3 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-black"
                    >
                      去设置连接
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span className="text-[11.5px] font-medium text-[#5B5E66]">
                      已选 {selectedChannelIds.length} 个推送渠道
                    </span>
                    {onOpenMessagingSettings && (
                      <button
                        type="button"
                        onClick={onOpenMessagingSettings}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] text-[#5B5E66] transition-colors hover:bg-[#EFEFF2] hover:text-[#141518]"
                      >
                        <Settings className="size-3" />
                        <span>管理渠道</span>
                      </button>
                    )}
                  </div>
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
                    {enabledChannels.map((ch) => {
                      const selectedChannel = selectedChannelIds.includes(ch.id);
                      const providerMeta = NOTIFICATION_PROVIDER_META[ch.provider];
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          disabled={lockedView}
                          onClick={() => toggleMessagingChannel(ch.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-[10px] border px-2.5 py-1.5 text-left text-[12px] transition-colors disabled:opacity-75 ${
                            selectedChannel
                              ? "border-[#141518]/30 bg-white font-medium text-[#141518] shadow-[0_1px_3px_rgba(20,21,24,0.06)]"
                              : "border-[#E6E7EB]/80 bg-white/60 text-[#5B5E66] hover:bg-white hover:text-[#141518]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${providerMeta.badgeClass}`}
                            >
                              {providerMeta.shortLabel}
                            </span>
                            <span className="truncate">{ch.name}</span>
                            {ch.lastTestStatus === "ok" && (
                              <span
                                title="已测试连通"
                                className="size-1.5 shrink-0 rounded-full bg-[#2E9E5B]"
                              />
                            )}
                          </span>
                          {selectedChannel && <Check className="size-3.5 shrink-0 text-[#141518]" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder="发送附带标题或摘要..."
                aria-label="附带消息"
                className="w-full border-0 bg-transparent p-0 text-[12.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
              />
            </div>
          )}

          {notifyTarget === "channel" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-[#E6E7EB]/60 px-3 py-2.5">
              <div className="relative">
                <button
                  type="button"
                  disabled={lockedView}
                  aria-expanded={openMenu === "bot"}
                  onClick={() => {
                    if (!lockedView) {
                      setOpenMenu((v) => (v === "bot" ? null : "bot"));
                    }
                  }}
                  className="flex w-full items-center justify-between rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1.5 text-left text-[12px] font-medium text-[#141518] hover:bg-[#EFEFF2]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {activeBot && (
                      <BotAvatar
                        avatarSet={activeBot.avatarSet}
                        color={activeBot.color ?? "sky"}
                        identity={activeBot.id}
                        size={18}
                      />
                    )}
                    <span className="truncate">{activeBotName}</span>
                  </span>
                  <ChevronDown className="size-3.5 shrink-0 text-[#8E929B]" />
                </button>

                {openMenu === "bot" && (
                  <div
                    role="menu"
                    aria-label="选择目标对话"
                    onMouseDown={stopCanvasInteraction}
                    className="nodrag absolute left-0 top-[calc(100%+4px)] z-50 flex w-full max-h-44 flex-col gap-0.5 overflow-y-auto rounded-[14px] border border-[#E6E7EB] bg-white/95 p-1 shadow-[0_12px_32px_rgba(20,21,24,0.14)] backdrop-blur-2xl"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateNode({ config: { ...node.config, targetBotId: "" } });
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[12px] text-[#141518] ${
                        targetBotId === "" ? "bg-[#EFEFF2] font-medium" : "hover:bg-[#EFEFF2]/70"
                      }`}
                    >
                      <span>当前运行助手对话频道</span>
                      {targetBotId === "" && <Check className="size-3.5" />}
                    </button>
                    {bots.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          onUpdateNode({ config: { ...node.config, targetBotId: b.id } });
                          setOpenMenu(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[12px] text-[#141518] ${
                          targetBotId === b.id
                            ? "bg-[#EFEFF2] font-medium"
                            : "hover:bg-[#EFEFF2]/70"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <BotAvatar
                            avatarSet={b.avatarSet}
                            color={b.color ?? "sky"}
                            identity={b.id}
                            size={18}
                          />
                          <span className="truncate">{b.name}</span>
                        </span>
                        {targetBotId === b.id && <Check className="size-3.5 shrink-0" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder="发送附带消息..."
                aria-label="附带消息"
                className="w-full border-0 bg-transparent p-0 text-[12.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
              />
            </div>
          )}

          {notifyTarget === "file" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-[#E6E7EB]/60 px-3 py-2.5">
              <input
                type="text"
                disabled={lockedView}
                value={filePath}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, filePath: e.target.value } })
                }
                placeholder="outputs/summary.md"
                aria-label="保存路径"
                className="w-full rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
              />
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder="附加说明或模板内容..."
                aria-label="附加说明"
                className="w-full border-0 bg-transparent p-0 text-[12.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
              />
            </div>
          )}

          {notifyTarget === "webhook" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-[#E6E7EB]/60 px-3 py-2.5">
              <input
                type="url"
                disabled={lockedView}
                value={webhookUrl}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, webhookUrl: e.target.value } })
                }
                placeholder="https://example.com/webhook"
                aria-label="接口地址"
                className="w-full rounded-[10px] border border-[#E6E7EB] bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
              />
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder="推送文案或摘要..."
                aria-label="推送文案"
                className="w-full border-0 bg-transparent p-0 text-[12.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Step Output / Error */}
        {stepRun?.outputText && stepRun.status === "succeeded" && (
          <div className="rounded-[12px] bg-[#2E9E5B]/10 px-3 py-1.5 text-[11.5px] text-[#2E9E5B] line-clamp-2">
            {stepRun.outputText}
          </div>
        )}

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-[#FFDAD6] px-3 py-2 text-[11.5px] text-[#93000A]">
            {stepRun.error}
          </div>
        )}

        {/* Upstream Input Validation Banner */}
        {!hasUpstreamInput && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[14px] border border-[#F0B699]/60 bg-[#F0B699]/30 px-3 py-2 text-[12px] text-[#141518]"
          >
            <AlertTriangle className="size-4 shrink-0 text-[#C47000]" />
            <span>连接一个输入后才能运行该步骤。</span>
          </div>
        )}

        {/* Primary Run Button */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={handleRunClick}
          className={`nodrag flex w-full items-center justify-center gap-1.5 rounded-[16px] py-2.5 text-[14px] font-medium text-white transition-all duration-120 disabled:opacity-50 ${
            canRun
              ? "bg-[#141518] shadow-[0_2px_8px_rgba(20,21,24,0.12)] hover:bg-black active:scale-[0.99]"
              : "cursor-not-allowed bg-[#6C7078]/60 hover:bg-[#6C7078]/70"
          }`}
        >
          {isRunningWorkflow ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <>
              <span>{activeChannel.cta}</span>
              <Play className="size-3.5 fill-current" />
            </>
          )}
        </button>
      </article>
    </div>
  );
}
