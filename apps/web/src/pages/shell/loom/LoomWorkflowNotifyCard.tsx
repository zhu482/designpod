import type {
  LoomNotificationChannel,
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { Handle, Position } from "@designpod/canvas-workbench";
import { BotAvatar, toast } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  TriangleAlert as AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  FileText,
  LoaderCircle,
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
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { NOTIFICATION_PROVIDER_META } from "../../settings/LoomNotificationChannelsPanel";
import type { LoomWorkflowBotOption } from "./LoomWorkflowNodeCard";

type NotifyTargetId = "notify" | "messaging" | "channel" | "file" | "webhook";

const CHANNEL_OPTIONS: ReadonlyArray<{
  id: NotifyTargetId;
  label: MessageDescriptor;
  cta: MessageDescriptor;
  icon: typeof Bell;
}> = [
  { id: "notify", label: msg`Notify`, cta: msg`Run`, icon: Bell },
  {
    id: "messaging",
    label: msg`Push to Messaging`,
    cta: msg`Send notification`,
    icon: MessageCircle,
  },
  { id: "channel", label: msg`Send to Chat`, cta: msg`Send to Chat`, icon: MessageSquare },
  { id: "file", label: msg`Save File`, cta: msg`Save File`, icon: FileText },
  { id: "webhook", label: msg`Push Webhook`, cta: msg`Push Webhook`, icon: Webhook },
];

export interface LoomWorkflowNotifyCardProps {
  node: LoomWorkflowNode;
  bots?: readonly LoomWorkflowBotOption[];
  notificationChannels?: readonly LoomNotificationChannel[];
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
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
  const { t, i18n } = useLingui();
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

  const rawTarget =
    typeof node.config.target === "string" && node.config.target.trim()
      ? node.config.target.trim()
      : typeof node.config.channel === "string" && node.config.channel.trim()
        ? node.config.channel.trim()
        : "notify";
  const notifyTarget: NotifyTargetId =
    rawTarget === "messaging" ||
    rawTarget === "channel" ||
    rawTarget === "file" ||
    rawTarget === "webhook"
      ? rawTarget
      : "notify";

  const activeChannel = CHANNEL_OPTIONS.find((c) => c.id === notifyTarget) ?? CHANNEL_OPTIONS[0]!;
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
    const nextConfig: Record<string, unknown> = { ...node.config, channelIds: nextIds };
    delete nextConfig.channelId;
    onUpdateNode({ config: nextConfig });
  };

  const activeBot = bots.find((b) => b.id === targetBotId);
  const activeBotName = activeBot?.name || t`Current assistant chat channel`;

  const canRun =
    hasUpstreamInput &&
    (notifyTarget !== "webhook" || webhookUrl.trim().length > 0) &&
    (notifyTarget !== "messaging" || selectedChannelIds.length > 0);

  const handleRunClick = () => {
    if (!hasUpstreamInput) {
      toast.info(t`Connect an upstream input before running this step`);
      return;
    }
    if (notifyTarget === "messaging" && selectedChannelIds.length === 0) {
      toast.info(t`Connect and select a push channel in Settings → Messaging Channels first`);
      return;
    }
    if (notifyTarget === "webhook" && !webhookUrl.trim()) {
      toast.info(t`Enter a Webhook target URL first`);
      return;
    }
    if (stepRun) onRerunStep();
    else onRunWorkflow();
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "通知与同步" && node.subtitle !== "结果通知"
      ? node.subtitle
      : t`Canvas · Form Card (Output)`;

  const cardRingClass = selected
    ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-border shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-foreground/25";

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
          aria-label={t`Node actions`}
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={lockedView ? t`Unlock card editing` : t`Lock card`}
            aria-label={lockedView ? t`Unlock card editing` : t`Lock card`}
            onClick={() =>
              setLockedView((v) => {
                const next = !v;
                if (next) setOpenMenu(null);
                return next;
              })
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-border" />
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

      {/* Outside Eyebrow Header (Matches html (14).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-body font-medium leading-[20px] tracking-[-0.07px] text-foreground">
            <Send className="size-3.5 shrink-0 text-muted-foreground" />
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
                className="nodrag w-28 rounded-md border border-input bg-card px-1.5 py-0.5 text-body-sm font-medium text-foreground outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={stopCanvasInteraction}
                onDoubleClick={() => {
                  if (!lockedView) setEditingTitle(true);
                }}
                className="truncate text-left hover:text-foreground"
                title={t`Double-click to rename`}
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
        {/* Left Input Port (•) Outside Card (Terminal node: no right source port) */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-border"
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
          className="!flex !items-center !justify-center !rounded-full !border !border-border !bg-card !shadow-md"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none size-2 rounded-full ${
              hasUpstreamInput ? "bg-success" : "bg-muted-foreground"
            }`}
          />
        </Handle>

        {/* Bottom-Right Corner Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-foreground/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />

        {/* Tonal Container */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col rounded-[16px] border border-border/80 bg-background ${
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
              className="flex w-full items-center justify-between rounded-t-[16px] px-3 py-2.5 text-left transition-colors duration-120 hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-75"
            >
              <span className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-[10px] bg-[#C7BEDB]/35 text-foreground">
                  <ChannelIcon className="size-3.5" />
                </span>
                <span className="text-body font-semibold text-foreground">
                  {i18n._(activeChannel.label)}
                </span>
              </span>
              <ChevronDown className="size-3.5 text-faint-foreground" />
            </button>

            {openMenu === "channel" && (
              <div
                role="menu"
                aria-label={t`Select notification or sync channel`}
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute left-1 top-[calc(100%+4px)] z-[var(--z-popover,50)] flex w-56 flex-col gap-0.5 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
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
                        const nextConfig: Record<string, unknown> = {
                          ...node.config,
                          target: opt.id,
                        };
                        delete nextConfig.channel;
                        onUpdateNode({ config: nextConfig });
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors ${
                        isSel ? "bg-muted font-medium" : "hover:bg-muted/70"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="flex size-7 items-center justify-center rounded-[10px] border border-border bg-card text-foreground">
                          <OptIcon className="size-3.5" />
                        </span>
                        <span>{i18n._(opt.label)}</span>
                      </span>
                      {isSel && <Check className="size-3.5 text-foreground" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Row 2: Channel-Specific Body */}
          {notifyTarget === "notify" && (
            <div className="rounded-b-[16px] border-t border-border/60 px-3 py-2.5">
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder={t`Title`}
                aria-label={t`Notification title`}
                className="w-full border-0 bg-transparent p-0 text-body-sm text-foreground placeholder:text-faint-foreground focus:outline-none disabled:opacity-75"
              />
            </div>
          )}

          {notifyTarget === "messaging" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-border/60 px-3 py-2.5">
              {enabledChannels.length === 0 ? (
                <div className="flex items-center justify-between gap-2 rounded-[12px] border border-dashed border-border bg-card/80 px-3 py-2.5">
                  <span className="text-label text-muted-foreground">
                    {t`No messaging channels connected yet (Feishu, DingTalk, etc.)`}
                  </span>
                  {onOpenMessagingSettings && (
                    <button
                      type="button"
                      onClick={onOpenMessagingSettings}
                      className="shrink-0 rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                    >
                      {t`Connect in Settings`}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span className="text-label font-medium text-muted-foreground">
                      {t`${selectedChannelIds.length} push channel(s) selected`}
                    </span>
                    {onOpenMessagingSettings && (
                      <button
                        type="button"
                        onClick={onOpenMessagingSettings}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Settings className="size-3" />
                        <span>{t`Manage channels`}</span>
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
                          className={`flex w-full items-center justify-between gap-2 rounded-[10px] border px-2.5 py-1.5 text-left text-label transition-colors disabled:opacity-75 ${
                            selectedChannel
                              ? "border-foreground/30 bg-card font-medium text-foreground shadow-[0_1px_3px_rgba(20,21,24,0.06)]"
                              : "border-border/80 bg-card/60 text-muted-foreground hover:bg-card hover:text-foreground"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`shrink-0 rounded-full border px-1.5 py-0.5 text-caption font-medium ${providerMeta.badgeClass}`}
                            >
                              {providerMeta.shortLabel}
                            </span>
                            <span className="truncate">{ch.name}</span>
                            {ch.lastTestStatus === "ok" && (
                              <span
                                title={t`Connectivity tested`}
                                className="size-1.5 shrink-0 rounded-full bg-success"
                              />
                            )}
                          </span>
                          {selectedChannel && (
                            <Check className="size-3.5 shrink-0 text-foreground" />
                          )}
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
                placeholder={t`Send accompanying title or summary...`}
                aria-label={t`Accompanying message`}
                className="w-full border-0 bg-transparent p-0 text-body-sm text-foreground placeholder:text-faint-foreground focus:outline-none"
              />
            </div>
          )}

          {notifyTarget === "channel" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-border/60 px-3 py-2.5">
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
                  className="flex w-full items-center justify-between rounded-[10px] border border-border bg-card px-2.5 py-1.5 text-left text-label font-medium text-foreground hover:bg-muted"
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
                  <ChevronDown className="size-3.5 shrink-0 text-faint-foreground" />
                </button>

                {openMenu === "bot" && (
                  <div
                    role="menu"
                    aria-label={t`Select target chat`}
                    onMouseDown={stopCanvasInteraction}
                    className="nodrag absolute left-0 top-[calc(100%+4px)] z-[var(--z-popover,50)] flex w-full max-h-44 flex-col gap-0.5 overflow-y-auto rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateNode({ config: { ...node.config, targetBotId: "" } });
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-label text-foreground ${
                        targetBotId === "" ? "bg-muted font-medium" : "hover:bg-muted/70"
                      }`}
                    >
                      <span>{t`Current assistant chat channel`}</span>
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
                        className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-label text-foreground ${
                          targetBotId === b.id ? "bg-muted font-medium" : "hover:bg-muted/70"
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
                placeholder={t`Send accompanying message...`}
                aria-label={t`Accompanying message`}
                className="w-full border-0 bg-transparent p-0 text-body-sm text-foreground placeholder:text-faint-foreground focus:outline-none"
              />
            </div>
          )}

          {notifyTarget === "file" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-border/60 px-3 py-2.5">
              <input
                type="text"
                disabled={lockedView}
                value={filePath}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, filePath: e.target.value } })
                }
                placeholder="outputs/summary.md"
                aria-label={t`Save path`}
                className="w-full rounded-[10px] border border-input bg-card px-2.5 py-1.5 font-mono text-label text-foreground placeholder:text-faint-foreground focus:outline-none"
              />
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder={t`Additional notes or template content...`}
                aria-label={t`Additional notes`}
                className="w-full border-0 bg-transparent p-0 text-body-sm text-foreground placeholder:text-faint-foreground focus:outline-none"
              />
            </div>
          )}

          {notifyTarget === "webhook" && (
            <div className="flex flex-col gap-2 rounded-b-[16px] border-t border-border/60 px-3 py-2.5">
              <input
                type="url"
                disabled={lockedView}
                value={webhookUrl}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, webhookUrl: e.target.value } })
                }
                placeholder="https://example.com/webhook"
                aria-label={t`Endpoint URL`}
                className="w-full rounded-[10px] border border-input bg-card px-2.5 py-1.5 font-mono text-label text-foreground placeholder:text-faint-foreground focus:outline-none"
              />
              <input
                type="text"
                disabled={lockedView}
                value={message}
                onChange={(e) =>
                  onUpdateNode({ config: { ...node.config, message: e.target.value } })
                }
                placeholder={t`Push copy or summary...`}
                aria-label={t`Push copy`}
                className="w-full border-0 bg-transparent p-0 text-body-sm text-foreground placeholder:text-faint-foreground focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Step Output / Error */}
        {stepRun?.outputText && stepRun.status === "succeeded" && (
          <div className="rounded-[12px] bg-success/10 px-3 py-1.5 text-label text-success line-clamp-2">
            {stepRun.outputText}
          </div>
        )}

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-destructive/15 px-3 py-2 text-label text-destructive">
            {stepRun.error}
          </div>
        )}

        {/* Upstream Input Validation Banner */}
        {!hasUpstreamInput && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[14px] border border-[#F0B699]/60 bg-[#F0B699]/30 px-3 py-2 text-label text-foreground"
          >
            <AlertTriangle className="size-4 shrink-0 text-warning" />
            <span>{t`Connect an upstream input before running this step.`}</span>
          </div>
        )}

        {/* Primary Run Button */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={handleRunClick}
          className={`nodrag flex w-full items-center justify-center gap-1.5 rounded-full py-2.5 text-body font-medium transition-all duration-120 disabled:opacity-50 ${
            canRun
              ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)] hover:bg-primary-hover active:scale-[0.99]"
              : "cursor-not-allowed bg-muted text-muted-foreground hover:bg-muted/80"
          }`}
        >
          {isRunningWorkflow ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <>
              <span>{i18n._(activeChannel.cta)}</span>
              <Play className="size-3.5 fill-current" />
            </>
          )}
        </button>
      </article>
    </div>
  );
}
