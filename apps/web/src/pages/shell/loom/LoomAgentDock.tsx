import type { CanvasCardRef } from "@rakazo/chat-ui/web";
import { ChatMarkdown, RemoteImagesContext } from "@rakazo/chat-ui/web";
import type {
  Bot,
  MessageBlock,
  ProductEvent,
  ThreadMessage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import { isAttachmentImageMimeType } from "@rakazo/contracts";
import {
  activeThreadRuns,
  applyThreadSendReceipt,
  inferAttachmentMimeType,
  isRunTerminalEvent,
  isThreadSnapshotEvent,
  newClientId,
  reduceThreadSnapshot,
} from "@rakazo/core";
import { BotAvatar, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  Bot as BotIcon,
  Check,
  Copy,
  Download,
  Ellipsis,
  EyeOff,
  FileText,
  ImagePlus,
  Maximize2,
  PanelRightClose,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Square,
  X,
  ZoomIn,
} from "lucide-react";
import type { ReactNode, PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LoomCanvasCardInlinePreview } from "../../../components/messages/LoomCanvasCardInlinePreview";
import { readFileAsBase64 } from "../../../lib/composer/pending-attachments";
import { prepareImage } from "../../../lib/composer/prepare-image";
import { useOpenCanvasCard } from "../../../lib/loom/loom-canvas-navigation";
import { useArtifactImage } from "../../../lib/pages/use-artifact-image";
import { desktopBridge } from "../../../lib/platform/desktop";
import {
  agentDockPreference,
  pinBotToDock,
  reorderDockBots,
  resolveDockBotIds,
  subscribeAgentDockExpanded,
  unpinBotFromDock,
} from "../../../lib/preferences/loom-personal-preferences";
import { followStream } from "../../../lib/query/follow-stream";
import { useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";

export type PendingDockImage = {
  id: string;
  file: File;
  previewUrl: string;
};

type LightboxImage = {
  src: string;
  name: string;
};

type ContextMenuState = {
  botId: string;
  topPx: number;
};

function matchesDockShortcut(event: KeyboardEvent, shortcut: string): boolean {
  if (!shortcut) return false;
  const key = event.key.toLowerCase();
  if (shortcut === "Alt+D") {
    return (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (key === "d" || event.code === "KeyD")
    );
  }
  if (shortcut === "CommandOrControl+Shift+D") {
    return (event.metaKey || event.ctrlKey) && event.shiftKey && key === "d";
  }
  return false;
}

function messageVisibleInDock(message: ThreadMessage): boolean {
  if (message.id.startsWith("progress:")) return false;
  return message.blocks.some(
    (block) =>
      block.kind === "text" ||
      block.kind === "image" ||
      block.kind === "file" ||
      block.kind === "ask",
  );
}

function LoomDockImageTile({
  botId,
  artifactId,
  name,
  onZoom,
}: {
  botId: string;
  artifactId: string;
  name: string;
  onZoom: (img: LightboxImage) => void;
}) {
  const target = useMemo(() => ({ botId }), [botId]);
  const src = useArtifactImage(target, artifactId, true);

  if (!src) {
    return (
      <div
        data-testid={`dock-image-loading-${artifactId}`}
        className="flex h-36 w-full items-center justify-center rounded-xl border border-border/50 bg-muted/60 text-caption text-muted-foreground animate-pulse"
      >
        加载图片中…
      </div>
    );
  }

  return (
    <button
      type="button"
      data-testid={`dock-image-${artifactId}`}
      onClick={() => onZoom({ src, name })}
      className="group relative block w-full overflow-hidden rounded-xl border border-border/60 bg-muted/30 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img
        src={src}
        alt={name}
        className="max-h-56 w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
      />
      <span className="pointer-events-none absolute end-2 bottom-2 flex size-7 items-center justify-center rounded-full bg-background/85 text-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
        <ZoomIn className="size-3.5" />
      </span>
    </button>
  );
}

function DockMessageBubble({
  botId,
  message,
  onZoomImage,
}: {
  botId: string;
  message: ThreadMessage;
  onZoomImage: (img: LightboxImage) => void;
}) {
  const openCanvasCard = useOpenCanvasCard();
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);

  const plainText = message.blocks
    .filter((b): b is Extract<MessageBlock, { kind: "text" }> => b.kind === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  async function copyReply() {
    if (!plainText) return;
    try {
      await navigator.clipboard.writeText(plainText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Ignore clipboard failures in restricted frames.
    }
  }

  return (
    <div
      data-testid={`dock-msg-${message.role}`}
      className={`group flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
    >
      <div
        className={`relative max-w-[88%] px-3.5 py-2.5 text-body-sm ${
          isUser
            ? "rounded-[18px] rounded-ee-[6px] bg-primary text-primary-foreground shadow-[0_2px_10px_rgba(20,21,24,0.12)] dark:shadow-none"
            : "rounded-[18px] rounded-es-[6px] border border-border/50 bg-secondary/55 text-foreground"
        }`}
      >
        <div className="space-y-2 break-words">
          {message.blocks.map((block, idx) => {
            if (block.kind === "text") {
              if (!block.text.trim()) return null;
              if (isUser) {
                return (
                  <p key={idx} className="whitespace-pre-wrap leading-relaxed">
                    {block.text}
                  </p>
                );
              }
              return (
                <div key={idx} className="prose prose-sm max-w-none dark:prose-invert">
                  <ChatMarkdown
                    streaming={message.id.startsWith("streaming:")}
                    onOpenCanvasCard={openCanvasCard}
                    renderCanvasCard={
                      openCanvasCard
                        ? (cardRef: CanvasCardRef, label: ReactNode) => (
                            <LoomCanvasCardInlinePreview
                              cardRef={cardRef}
                              label={label}
                              agentIdOverride={botId}
                            />
                          )
                        : undefined
                    }
                  >
                    {block.text}
                  </ChatMarkdown>
                </div>
              );
            }
            if (block.kind === "image") {
              return (
                <LoomDockImageTile
                  key={block.artifactId || idx}
                  botId={botId}
                  artifactId={block.artifactId}
                  name={block.name}
                  onZoom={onZoomImage}
                />
              );
            }
            if (block.kind === "file") {
              if (isAttachmentImageMimeType(block.mimeType)) {
                return (
                  <LoomDockImageTile
                    key={block.artifactId || idx}
                    botId={botId}
                    artifactId={block.artifactId}
                    name={block.name}
                    onZoom={onZoomImage}
                  />
                );
              }
              return (
                <div
                  key={block.artifactId || idx}
                  className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-caption ${
                    isUser
                      ? "border-primary-foreground/20 bg-primary-foreground/10 text-primary-foreground"
                      : "border-border/60 bg-background/80 text-foreground"
                  }`}
                >
                  <FileText className="size-3.5 shrink-0" />
                  <span className="truncate">{block.name}</span>
                </div>
              );
            }
            if (block.kind === "ask") {
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-body-sm text-foreground"
                >
                  <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    需要你确认
                  </div>
                  <div className="mt-0.5">{block.text}</div>
                </div>
              );
            }
            return null;
          })}
        </div>

        {!isUser && plainText ? (
          <button
            type="button"
            aria-label="复制回复"
            onClick={() => void copyReply()}
            className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground"
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Floating chat popover bound to one BOT; multi-bot switching lives on the adjacent vertical rail. */
export function LoomDockChatPopover({
  bot,
  draft,
  onDraftChange,
  pendingImages,
  onAddImages,
  onRemovePendingImage,
  onClearPendingImages,
  onClose,
  onOpenInMain,
  onUnpinBot,
  onOpenSettings,
  onZoomImage,
}: {
  bot: Bot;
  draft: string;
  onDraftChange: (next: string) => void;
  pendingImages: readonly PendingDockImage[];
  onAddImages: (files: FileList | File[]) => string | null;
  onRemovePendingImage: (id: string) => void;
  onClearPendingImages: () => void;
  onClose: () => void;
  onOpenInMain: (botId: string) => void;
  onUnpinBot?: (botId: string) => void;
  onOpenSettings?: () => void;
  onZoomImage: (img: LightboxImage) => void;
}) {
  const spaceRpc = useSpaceRpc();
  const botId = bot.id;

  const [snapshot, setSnapshot] = useState<ThreadSnapshot | null>(null);
  const snapshotRef = useRef<ThreadSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSendError(null);
    setHeaderMenuOpen(false);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, [botId]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, []);

  const refreshThread = useCallback(
    async (targetBotId: string, signal?: AbortSignal) => {
      if (!targetBotId) return null;
      const next = await spaceRpc.threads.get({ botId: targetBotId }, { signal });
      snapshotRef.current = next;
      setSnapshot(next);
      return next;
    },
    [spaceRpc],
  );

  useEffect(() => {
    if (!botId) return;
    const abort = new AbortController();
    setLoading(true);
    setLoadError(null);
    setSnapshot(null);
    snapshotRef.current = null;
    let stopStream: () => void = () => undefined;

    void refreshThread(botId, abort.signal)
      .then((initial) => {
        if (abort.signal.aborted || !initial) return;
        scrollToBottom();
        stopStream = followStream<ProductEvent>(
          (signal) => spaceRpc.threads.subscribe({ botId, cursor: initial.cursor }, { signal }),
          (event) => {
            if (isThreadSnapshotEvent(event)) {
              const reduced = reduceThreadSnapshot(snapshotRef.current, event);
              if (reduced) {
                snapshotRef.current = reduced;
                setSnapshot(reduced);
                scrollToBottom();
              }
            }
            if (isRunTerminalEvent(event)) {
              void refreshThread(botId, abort.signal).catch(() => undefined);
            }
          },
        );
      })
      .catch((err) => {
        if (!abort.signal.aborted) {
          setLoadError(errorText(err, "加载对话失败"));
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });

    return () => {
      abort.abort();
      stopStream();
    };
  }, [botId, refreshThread, scrollToBottom, spaceRpc]);

  async function handleSend() {
    if (!botId || sending) return;
    const text = draft.trim();
    if (!text && pendingImages.length === 0) return;

    setSending(true);
    setSendError(null);
    const clientNonce = newClientId();
    try {
      const artifactIds: string[] = [];
      for (const item of pendingImages) {
        const prepared = await prepareImage(item.file);
        const mimeType = inferAttachmentMimeType(prepared.name, prepared.type) || "image/png";
        const contentBase64 = await readFileAsBase64(prepared);
        if (!contentBase64) continue;
        const artifact = await spaceRpc.artifacts.create({
          botId,
          name: item.file.name,
          mimeType,
          contentBase64,
          clientNonce: `dock:${botId}:${item.id}`,
        });
        artifactIds.push(artifact.id);
      }

      const sent = await spaceRpc.threads.send({
        botId,
        clientNonce,
        imageHandling: "confirm",
        text: text || undefined,
        artifactIds: artifactIds.length ? artifactIds : undefined,
      });

      if (sent && snapshotRef.current) {
        const nextSnap = applyThreadSendReceipt(snapshotRef.current, {
          botId,
          runId: sent.runId,
          taskId: sent.taskId,
        });
        snapshotRef.current = nextSnap;
        setSnapshot(nextSnap);
      }
      void refreshThread(botId).catch(() => undefined);

      onDraftChange("");
      onClearPendingImages();
      scrollToBottom();
    } catch (err) {
      setSendError(errorText(err, "发送失败，请重试"));
    } finally {
      setSending(false);
    }
  }

  const visibleMessages = useMemo(
    () => (snapshot?.messages ?? []).filter(messageVisibleInDock).slice(-40),
    [snapshot],
  );
  const runningRuns = snapshot ? activeThreadRuns(snapshot) : [];
  const isWorking = runningRuns.length > 0 || bot.status === "working";
  const statusSubtitle = isWorking ? "正在思考…" : bot.unread ? "有新消息" : "随时待命";

  return (
    <RemoteImagesContext.Provider value={true}>
      <section
        data-testid="agent-dock-panel"
        aria-label={`与 ${bot.name} 对话`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files.length > 0) {
            const err = onAddImages(e.dataTransfer.files);
            if (err) setSendError(err);
          }
        }}
        className="relative flex h-full w-full flex-col overflow-hidden rounded-[24px] border border-border/70 bg-card/96 backdrop-blur-xl shadow-[0_20px_56px_rgba(20,21,24,0.14)] dark:shadow-[0_20px_56px_rgba(0,0,0,0.5)] animate-in fade-in-0 zoom-in-95 duration-200"
      >
        {/* Ambient Mist Header Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -end-16 size-52 rounded-full bg-[#C7BEDB]/22 blur-3xl dark:bg-[#C7BEDB]/10"
        />

        {/* Header */}
        <header className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <BotAvatar
              avatarSet={bot.avatarSet}
              color={bot.color}
              identity={bot.id}
              size={34}
              status={bot.status}
            />
            <div className="min-w-0">
              <div className="truncate text-body font-semibold text-foreground">{bot.name}</div>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span
                  className={`size-1.5 rounded-full ${
                    isWorking
                      ? "bg-emerald-500 animate-pulse"
                      : bot.unread
                        ? "bg-amber-500"
                        : "bg-emerald-500/80"
                  }`}
                />
                <span>{statusSubtitle}</span>
              </div>
            </div>
          </div>

          <div className="relative flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label="刷新对话"
              title="刷新对话"
              onClick={() => void refreshThread(botId)}
              className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <RefreshCw className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="在主窗口打开"
              title="在主窗口打开"
              data-testid="agent-dock-open-main"
              onClick={() => onOpenInMain(botId)}
              className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <Maximize2 className="size-3.5" />
            </button>
            {onUnpinBot || onOpenSettings ? (
              <button
                type="button"
                aria-label="更多操作"
                title="更多操作"
                data-testid="agent-dock-more-btn"
                onClick={() => setHeaderMenuOpen((v) => !v)}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <Ellipsis className="size-4" />
              </button>
            ) : null}
            <button
              type="button"
              aria-label="收起停靠栏"
              title="收起"
              data-testid="agent-dock-close"
              onClick={onClose}
              className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="size-4" />
            </button>

            {headerMenuOpen ? (
              <div
                data-testid="agent-dock-header-menu"
                className="absolute end-0 top-9 z-30 min-w-36 rounded-2xl border border-border/70 bg-card/98 p-1.5 shadow-[0_12px_32px_rgba(20,21,24,0.14)] backdrop-blur-xl dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
              >
                {onUnpinBot ? (
                  <button
                    type="button"
                    data-testid="agent-dock-header-unpin"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onUnpinBot(botId);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
                  >
                    <PanelRightClose className="size-3.5 text-muted-foreground" />
                    <span>移出停靠栏</span>
                  </button>
                ) : null}
                {onOpenSettings ? (
                  <button
                    type="button"
                    data-testid="agent-dock-header-settings"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
                  >
                    <Settings className="size-3.5 text-muted-foreground" />
                    <span>停靠栏设置</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </header>

        {/* Active run bar */}
        {isWorking ? (
          <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-emerald-500/8 px-4 py-1.5 text-caption">
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              <Spinner className="size-3" />
              <span>助手正在处理当前任务…</span>
            </span>
            <button
              type="button"
              data-testid="agent-dock-stop"
              onClick={() => void spaceRpc.threads.stop({ botId })}
              className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-2xs hover:bg-secondary"
            >
              <Square className="size-2.5 fill-current" />
              <span>停止</span>
            </button>
          </div>
        ) : null}

        {/* Transcript */}
        <div
          ref={scrollRef}
          className="rk-scroll relative z-10 min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3"
        >
          {loading && !snapshot ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-body-sm text-muted-foreground">
              <Spinner className="size-4" />
              <span>加载最近对话…</span>
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-body-sm text-destructive">
              {loadError}
            </div>
          ) : visibleMessages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
              <p className="text-body-sm font-medium text-foreground">随时向 {bot.name} 发起对话</p>
              <p className="text-caption text-muted-foreground">
                支持直接粘贴截图或拖入图片，回复里的图片也能高清预览。
              </p>
            </div>
          ) : (
            visibleMessages.map((msg) => (
              <DockMessageBubble
                key={msg.id}
                botId={botId}
                message={msg}
                onZoomImage={onZoomImage}
              />
            ))
          )}
        </div>

        {/* Composer */}
        <footer className="relative z-10 shrink-0 border-t border-border/60 bg-card/85 p-3">
          {pendingImages.length > 0 ? (
            <div className="mb-2 flex flex-wrap gap-2">
              {pendingImages.map((img) => (
                <div
                  key={img.id}
                  className="relative size-14 overflow-hidden rounded-xl border border-border/60 bg-muted"
                >
                  <img
                    src={img.previewUrl}
                    alt={img.file.name}
                    className="size-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`移除 ${img.file.name}`}
                    onClick={() => onRemovePendingImage(img.id)}
                    className="absolute end-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-background/90 text-foreground shadow-xs"
                  >
                    <X className="size-2.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {sendError ? <p className="mb-2 text-caption text-destructive">{sendError}</p> : null}

          <div className="flex items-end gap-2 rounded-2xl border border-border/60 bg-secondary/45 px-3 py-2 transition-all focus-within:border-foreground/25 focus-within:bg-background focus-within:shadow-[0_2px_12px_rgba(20,21,24,0.06)]">
            <button
              type="button"
              aria-label="添加图片"
              title="上传图片（也支持 Ctrl/Cmd+V 粘贴截图）"
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = "image/*";
                input.multiple = true;
                input.addEventListener(
                  "change",
                  () => {
                    if (input.files) {
                      const err = onAddImages(input.files);
                      if (err) setSendError(err);
                    }
                  },
                  { once: true },
                );
                input.click();
              }}
              className="mb-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <ImagePlus className="size-4" strokeWidth={1.8} />
            </button>
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              data-testid="agent-dock-input"
              placeholder={`给 ${bot.name} 发消息或粘贴截图…`}
              onChange={(e) => onDraftChange(e.target.value)}
              onPaste={(e) => {
                const files = e.clipboardData?.files;
                if (files && files.length > 0) {
                  const err = onAddImages(files);
                  if (err) setSendError(err);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              className="max-h-28 min-h-7 flex-1 resize-none bg-transparent py-1 text-body-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="button"
              aria-label="发送消息"
              data-testid="agent-dock-send"
              disabled={sending || (!draft.trim() && pendingImages.length === 0)}
              onClick={() => void handleSend()}
              className="mb-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {sending ? <Spinner className="size-3.5" /> : <ArrowUp className="size-4" />}
            </button>
          </div>
        </footer>

        {/* Drag overlay */}
        {dragActive ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[24px] border-2 border-dashed border-primary/60 bg-background/85 backdrop-blur-xs">
            <span className="rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground">
              松手添加图片到对话
            </span>
          </div>
        ) : null}
      </section>
    </RemoteImagesContext.Provider>
  );
}

/** Vertical Multi-Bot Edge Rail + Floating Chat Popover (shared across Web preview & Electron /app/dock). */
function LoomMultiBotDock({
  bots,
  preferredBotId,
  standalone = false,
  onExpandedChange,
  onOpenInMain,
  onOpenSettings,
}: {
  bots: readonly Bot[];
  preferredBotId?: string;
  standalone?: boolean;
  onExpandedChange?: (openBotId: string | null) => void;
  onOpenInMain: (botId: string) => void;
  onOpenSettings?: () => void;
}) {
  const dockConfig = agentDockPreference.use();
  const [openBotId, setOpenBotIdState] = useState<string | null>(null);
  const [lastBotId, setLastBotId] = useState<string | null>(null);
  const [railUntucked, setRailUntucked] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [draggedBotId, setDraggedBotId] = useState<string | null>(null);
  const [hoveredSeat, setHoveredSeat] = useState<{
    id: string;
    name: string;
    working: boolean;
    centerY: number;
  } | null>(null);
  const [dragYPercent, setDragYPercent] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);

  const [draftsByBot, setDraftsByBot] = useState<Record<string, string>>({});
  const [pendingImagesByBot, setPendingImagesByBot] = useState<Record<string, PendingDockImage[]>>(
    {},
  );
  const pendingImagesRef = useRef(pendingImagesByBot);
  pendingImagesRef.current = pendingImagesByBot;
  const tuckTimerRef = useRef<number | null>(null);

  const allBotIds = useMemo(() => bots.map((b) => b.id), [bots]);
  const pinnedBotIds = useMemo(
    () => resolveDockBotIds(bots, dockConfig.pinnedBotIds),
    [bots, dockConfig.pinnedBotIds],
  );
  const botMap = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const pinnedBots = useMemo(
    () => pinnedBotIds.map((id) => botMap.get(id)).filter((b): b is Bot => Boolean(b)),
    [pinnedBotIds, botMap],
  );
  const unpinnedBots = useMemo(() => {
    const pinnedSet = new Set(pinnedBotIds);
    return bots.filter((b) => !pinnedSet.has(b.id));
  }, [bots, pinnedBotIds]);

  const setOpenBotId = useCallback(
    (next: string | null) => {
      setOpenBotIdState(next);
      if (next) {
        setLastBotId(next);
        setAddMenuOpen(false);
        setContextMenu(null);
      }
      onExpandedChange?.(next);
    },
    [onExpandedChange],
  );

  // Close popover cleanly if its bot disappears or gets removed.
  useEffect(() => {
    if (openBotId && !botMap.has(openBotId)) {
      setOpenBotId(null);
    }
  }, [botMap, openBotId, setOpenBotId]);

  useEffect(() => {
    return () => {
      if (tuckTimerRef.current !== null) window.clearTimeout(tuckTimerRef.current);
      for (const list of Object.values(pendingImagesRef.current)) {
        for (const item of list) URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    return subscribeAgentDockExpanded((expanded, requestedBotId) => {
      if (!expanded) {
        setOpenBotId(null);
        return;
      }
      setRailUntucked(true);
      const targetId =
        (requestedBotId && botMap.has(requestedBotId) ? requestedBotId : null) ??
        (lastBotId && botMap.has(lastBotId) ? lastBotId : null) ??
        (preferredBotId && botMap.has(preferredBotId) ? preferredBotId : null) ??
        pinnedBots[0]?.id ??
        bots[0]?.id ??
        null;
      setOpenBotId(targetId);
    });
  }, [botMap, bots, lastBotId, pinnedBots, preferredBotId, setOpenBotId]);

  useEffect(() => {
    if (!dockConfig.enabled || !dockConfig.shortcut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (lightbox && event.key === "Escape") {
        event.stopPropagation();
        setLightbox(null);
        return;
      }
      if (matchesDockShortcut(event, dockConfig.shortcut)) {
        event.preventDefault();
        if (openBotId) {
          setOpenBotId(null);
        } else {
          setRailUntucked(true);
          const targetId =
            (lastBotId && botMap.has(lastBotId) ? lastBotId : null) ??
            (preferredBotId && botMap.has(preferredBotId) ? preferredBotId : null) ??
            pinnedBots[0]?.id ??
            bots[0]?.id ??
            null;
          setOpenBotId(targetId);
        }
        return;
      }
      if (event.key === "Escape") {
        if (addMenuOpen) {
          setAddMenuOpen(false);
          return;
        }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (openBotId && dockConfig.autoHideOnBlur) {
          setOpenBotId(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    addMenuOpen,
    botMap,
    bots,
    contextMenu,
    dockConfig.autoHideOnBlur,
    dockConfig.enabled,
    dockConfig.shortcut,
    lastBotId,
    lightbox,
    openBotId,
    pinnedBots,
    preferredBotId,
    setOpenBotId,
  ]);

  function clearTuckTimer() {
    if (tuckTimerRef.current !== null) {
      window.clearTimeout(tuckTimerRef.current);
      tuckTimerRef.current = null;
    }
  }

  function scheduleTuckIfIdle() {
    if (!dockConfig.autoHideRail || openBotId || addMenuOpen || contextMenu) return;
    clearTuckTimer();
    tuckTimerRef.current = window.setTimeout(() => {
      tuckTimerRef.current = null;
      setRailUntucked(false);
    }, 700);
  }

  function handleAddImages(targetBotId: string, files: FileList | File[]): string | null {
    const nextItems: PendingDockImage[] = [];
    for (const file of Array.from(files)) {
      const mime = inferAttachmentMimeType(file.name, file.type);
      if (!mime || !isAttachmentImageMimeType(mime)) continue;
      nextItems.push({
        id: newClientId(),
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (nextItems.length === 0) return "请选择或粘贴图片文件";
    setPendingImagesByBot((prev) => ({
      ...prev,
      [targetBotId]: [...(prev[targetBotId] ?? []), ...nextItems].slice(0, 6),
    }));
    return null;
  }

  function handleRemovePendingImage(targetBotId: string, imageId: string) {
    setPendingImagesByBot((prev) => {
      const current = prev[targetBotId] ?? [];
      const target = current.find((item) => item.id === imageId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return {
        ...prev,
        [targetBotId]: current.filter((item) => item.id !== imageId),
      };
    });
  }

  function handleClearPendingImages(targetBotId: string) {
    setPendingImagesByBot((prev) => {
      for (const item of prev[targetBotId] ?? []) URL.revokeObjectURL(item.previewUrl);
      if (!(targetBotId in prev)) return prev;
      const copy = { ...prev };
      delete copy[targetBotId];
      return copy;
    });
  }

  function handlePinBot(botId: string) {
    pinBotToDock(botId, allBotIds);
    setAddMenuOpen(false);
    setAddQuery("");
    setOpenBotId(botId);
  }

  function handleUnpinBot(botId: string) {
    unpinBotFromDock(botId, allBotIds);
    setContextMenu(null);
    if (openBotId === botId) {
      setOpenBotId(null);
    }
  }

  function handleDisableDock() {
    setContextMenu(null);
    setAddMenuOpen(false);
    setOpenBotId(null);
    const next = { ...dockConfig, enabled: false };
    agentDockPreference.set(next);
    const bridge = desktopBridge()?.agentDock;
    if (bridge) {
      void bridge
        .set({ enabled: false })
        .then((saved) => agentDockPreference.set({ ...next, ...saved }))
        .catch(() => undefined);
    }
  }

  const isLeft = dockConfig.side === "left";
  const effectiveYPercent = dragYPercent ?? dockConfig.offsetYPercent;
  const isTucked =
    !standalone &&
    dockConfig.autoHideRail &&
    !railUntucked &&
    !openBotId &&
    !addMenuOpen &&
    !contextMenu;
  const hasWorkingOrUnread = pinnedBots.some((b) => b.status === "working" || b.unread);
  const activeChatBot = openBotId ? (botMap.get(openBotId) ?? null) : null;

  function commitOffsetYPercent(rawPercent: number) {
    const clamped = Math.min(86, Math.max(14, Math.round(rawPercent)));
    const next = { ...agentDockPreference.get(), offsetYPercent: clamped };
    agentDockPreference.set(next);
    const bridge = desktopBridge()?.agentDock;
    if (bridge) {
      void bridge
        .set({ offsetYPercent: clamped })
        .then((saved) => agentDockPreference.set({ ...next, ...saved }))
        .catch(() => undefined);
    }
  }

  function handleRailDragStart(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    clearTuckTimer();
    setHoveredSeat(null);
    const startY = event.clientY;
    const startPercent = dockConfig.offsetYPercent;
    let latestPercent = startPercent;
    setDragYPercent(startPercent);

    const onMove = (ev: PointerEvent) => {
      const viewportH = Math.max(window.innerHeight || 800, 1);
      const deltaPercent = ((ev.clientY - startY) / viewportH) * 100;
      latestPercent = Math.min(86, Math.max(14, startPercent + deltaPercent));
      setDragYPercent(latestPercent);
    };

    const onEnd = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      setDragYPercent(null);
      commitOffsetYPercent(latestPercent);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  const filteredAddBots = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    if (!q) return unpinnedBots;
    return unpinnedBots.filter((b) => b.name.toLowerCase().includes(q));
  }, [addQuery, unpinnedBots]);

  if (!dockConfig.enabled || bots.length === 0) {
    return null;
  }

  return (
    <>
      {/* Click-outside backdrop stays z-40 while both rail & popover are z-50 */}
      {!standalone && (openBotId || addMenuOpen || contextMenu) && dockConfig.autoHideOnBlur ? (
        <div
          aria-hidden="true"
          data-testid="agent-dock-backdrop"
          className="fixed inset-0 z-40 bg-transparent"
          onClick={() => {
            setAddMenuOpen(false);
            setContextMenu(null);
            if (openBotId) setOpenBotId(null);
          }}
        />
      ) : null}

      {/* Floating Edge Container: holds the slim strip OR vertical multi-bot capsule + adjacent popover */}
      {isTucked ? (
        <button
          type="button"
          data-testid="agent-dock-handle"
          aria-label="展开智能体停靠栏"
          title={`展开智能体停靠栏${dockConfig.shortcut ? ` (${dockConfig.shortcut})` : ""}`}
          style={{ top: `${effectiveYPercent}%` }}
          onClick={() => setRailUntucked(true)}
          onMouseEnter={() => {
            if (dockConfig.trigger === "hover") setRailUntucked(true);
          }}
          className={`fixed z-50 flex h-28 w-2 -translate-y-1/2 items-center justify-center transition-all hover:w-3 ${
            isLeft ? "start-0 rounded-e-full" : "end-0 rounded-s-full"
          } ${
            hasWorkingOrUnread
              ? "bg-emerald-500/75 shadow-[0_0_12px_rgba(16,185,129,0.5)] animate-pulse"
              : "bg-foreground/20 hover:bg-primary/70"
          }`}
        />
      ) : (
        <aside
          data-testid="agent-dock-rail"
          aria-label="智能体停靠栏"
          style={standalone ? undefined : { top: `${effectiveYPercent}%` }}
          onMouseEnter={clearTuckTimer}
          onMouseLeave={() => {
            setHoveredSeat(null);
            scheduleTuckIfIdle();
          }}
          className={`fixed z-50 flex w-[62px] -translate-y-1/2 flex-col items-center border border-border/65 bg-card/96 px-[9px] py-2 backdrop-blur-xl ${
            standalone ? "top-1/2" : ""
          } ${
            dragYPercent !== null
              ? "shadow-[0_18px_46px_rgba(20,21,24,0.16)] dark:shadow-[0_20px_48px_rgba(0,0,0,0.58)] transition-none"
              : "shadow-[0_12px_36px_rgba(20,21,24,0.09),0_2px_8px_rgba(20,21,24,0.04)] dark:shadow-[0_16px_42px_rgba(0,0,0,0.48)] transition-[top,box-shadow] duration-150"
          } ${
            isLeft ? "start-0 rounded-e-[28px] border-s-0" : "end-0 rounded-s-[28px] border-e-0"
          }`}
        >
          {/* Multi-Bot Seat List */}
          <nav
            aria-label="停靠栏助手列表"
            onScroll={() => setHoveredSeat(null)}
            className="flex max-h-[min(58vh,400px)] w-full flex-col items-center gap-1.5 overflow-y-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {pinnedBots.length > 0 ? (
              pinnedBots.map((bot) => {
                const selected = openBotId === bot.id;
                const isWorking = bot.status === "working";
                return (
                  <button
                    key={bot.id}
                    type="button"
                    draggable
                    data-testid={`agent-dock-seat-${bot.id}`}
                    aria-label={`与 ${bot.name} 对话`}
                    aria-pressed={selected}
                    onDragStart={() => {
                      setHoveredSeat(null);
                      setDraggedBotId(bot.id);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (draggedBotId && draggedBotId !== bot.id) {
                        reorderDockBots(draggedBotId, bot.id, allBotIds);
                      }
                      setDraggedBotId(null);
                    }}
                    onDragEnd={() => setDraggedBotId(null)}
                    onClick={() => {
                      setContextMenu(null);
                      setAddMenuOpen(false);
                      setHoveredSeat(null);
                      setOpenBotId(selected ? null : bot.id);
                    }}
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setHoveredSeat({
                        id: bot.id,
                        name: bot.name,
                        working: isWorking,
                        centerY: rect.top + rect.height / 2,
                      });
                      if (dockConfig.trigger === "hover" && !openBotId) {
                        setOpenBotId(bot.id);
                      }
                    }}
                    onMouseLeave={() => {
                      setHoveredSeat((cur) => (cur?.id === bot.id ? null : cur));
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setAddMenuOpen(false);
                      setHoveredSeat(null);
                      setContextMenu({
                        botId: bot.id,
                        topPx: Math.max(8, Math.min(window.innerHeight - 160, e.clientY)),
                      });
                    }}
                    className={`group relative flex size-[44px] shrink-0 items-center justify-center rounded-[16px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selected
                        ? "bg-foreground/[0.08] shadow-[inset_0_0_0_1.5px_rgba(20,21,24,0.14)] dark:bg-white/[0.12] dark:shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.22)]"
                        : "bg-transparent hover:bg-foreground/[0.045] active:scale-[0.95]"
                    }`}
                  >
                    {selected ? (
                      <span
                        aria-hidden="true"
                        className={`absolute top-1/2 h-4.5 w-[3px] -translate-y-1/2 rounded-full bg-foreground ${
                          isLeft ? "end-[2px]" : "start-[2px]"
                        }`}
                      />
                    ) : null}
                    <span
                      className={`flex items-center justify-center transition-all duration-150 ${
                        selected ? "scale-[1.06]" : "opacity-90 group-hover:opacity-100"
                      }`}
                    >
                      <BotAvatar
                        avatarSet={bot.avatarSet}
                        color={bot.color}
                        identity={bot.id}
                        size={30}
                      />
                    </span>
                    {isWorking ? (
                      <span
                        aria-label="运行中"
                        className="absolute end-1 bottom-1 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card animate-pulse"
                      />
                    ) : bot.unread ? (
                      <span
                        aria-label="未读消息"
                        className="absolute end-1 bottom-1 size-2.5 rounded-full bg-amber-500 ring-2 ring-card"
                      />
                    ) : null}
                  </button>
                );
              })
            ) : (
              <div className="flex size-10 items-center justify-center text-muted-foreground/60">
                <BotIcon className="size-4" />
              </div>
            )}
          </nav>

          {/* Divider + Add (+) Seat */}
          <div className="my-1.5 h-px w-7 bg-border/70" />
          <div className="relative flex items-center justify-center">
            <button
              type="button"
              data-testid="agent-dock-add-btn"
              aria-label="管理停靠栏助手"
              title="添加或管理助手"
              aria-expanded={addMenuOpen}
              onClick={() => {
                setContextMenu(null);
                setHoveredSeat(null);
                setAddQuery("");
                setAddMenuOpen((prev) => !prev);
              }}
              className={`flex size-9 items-center justify-center rounded-full transition-colors ${
                addMenuOpen
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Plus className="size-4" />
            </button>

            {addMenuOpen ? (
              <div
                data-testid="agent-dock-add-menu"
                className={`absolute bottom-0 z-[60] w-56 rounded-2xl border border-border/70 bg-card/98 p-1.5 backdrop-blur-xl shadow-[0_16px_42px_rgba(20,21,24,0.16)] dark:shadow-[0_16px_42px_rgba(0,0,0,0.5)] ${
                  isLeft ? "start-[60px]" : "end-[60px]"
                }`}
              >
                <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                  添加到停靠栏
                </div>
                {unpinnedBots.length > 5 ? (
                  <div className="relative mx-1 mb-1">
                    <Search className="pointer-events-none absolute top-1/2 start-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="search"
                      value={addQuery}
                      onChange={(e) => setAddQuery(e.target.value)}
                      placeholder="搜索助手…"
                      className="h-8 w-full rounded-xl border border-border/60 bg-background/80 ps-8 pe-2 text-body-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                  </div>
                ) : null}

                <div className="rk-scroll max-h-56 overflow-y-auto">
                  {filteredAddBots.length > 0 ? (
                    filteredAddBots.map((bot) => (
                      <button
                        key={bot.id}
                        type="button"
                        data-testid={`agent-dock-add-item-${bot.id}`}
                        onClick={() => handlePinBot(bot.id)}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
                      >
                        <BotAvatar
                          avatarSet={bot.avatarSet}
                          color={bot.color}
                          identity={bot.id}
                          size={22}
                        />
                        <span className="truncate">{bot.name}</span>
                      </button>
                    ))
                  ) : (
                    <div className="px-2.5 py-2 text-caption text-muted-foreground">
                      {unpinnedBots.length === 0 ? "全部助手已在停靠栏中" : "未找到匹配助手"}
                    </div>
                  )}
                </div>

                {onOpenSettings ? (
                  <>
                    <div className="my-1 h-px bg-border/60" />
                    <button
                      type="button"
                      data-testid="agent-dock-open-settings"
                      onClick={() => {
                        setAddMenuOpen(false);
                        setOpenBotId(null);
                        onOpenSettings();
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
                    >
                      <Settings className="size-3.5 text-muted-foreground" />
                      <span>管理停靠栏设置</span>
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Vertical Drag-to-Reposition Handle */}
          <button
            type="button"
            data-testid="agent-dock-drag-handle"
            aria-label="上下拖动停靠栏位置"
            title="上下拖动调整停靠栏位置，双击居中"
            onPointerDown={handleRailDragStart}
            onDoubleClick={() => commitOffsetYPercent(50)}
            className="group/drag mt-1 flex h-5 w-full cursor-grab items-center justify-center rounded-full select-none active:cursor-grabbing"
          >
            <span className="h-1 w-6 rounded-full bg-foreground/20 transition-all group-hover/drag:h-1.5 group-hover/drag:w-7 group-hover/drag:bg-foreground/45" />
          </button>
        </aside>
      )}

      {/* Unclipped Floating Hover Tooltip */}
      {hoveredSeat && dragYPercent === null && hoveredSeat.id !== openBotId ? (
        <div
          aria-hidden="true"
          style={{ top: `${hoveredSeat.centerY}px` }}
          className={`pointer-events-none fixed z-[60] -translate-y-1/2 rounded-full bg-primary px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-primary-foreground shadow-md ${
            isLeft ? "start-[72px]" : "end-[72px]"
          }`}
        >
          {hoveredSeat.name}
          {hoveredSeat.working ? " · 处理中" : ""}
        </div>
      ) : null}

      {/* Right-click context menu for individual rail seats */}
      {contextMenu && botMap.has(contextMenu.botId) ? (
        <div
          data-testid="agent-dock-seat-menu"
          style={{ top: `${contextMenu.topPx}px` }}
          className={`fixed z-[60] w-44 rounded-2xl border border-border/70 bg-card/98 p-1.5 backdrop-blur-xl shadow-[0_16px_42px_rgba(20,21,24,0.16)] dark:shadow-[0_16px_42px_rgba(0,0,0,0.5)] ${
            isLeft ? "start-[72px]" : "end-[72px]"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              const targetId = contextMenu.botId;
              setContextMenu(null);
              setOpenBotId(null);
              onOpenInMain(targetId);
            }}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
          >
            <Maximize2 className="size-3.5 text-muted-foreground" />
            <span>在主窗口打开</span>
          </button>
          <button
            type="button"
            data-testid="agent-dock-seat-unpin"
            onClick={() => handleUnpinBot(contextMenu.botId)}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
          >
            <PanelRightClose className="size-3.5 text-muted-foreground" />
            <span>移出停靠栏</span>
          </button>
          {onOpenSettings ? (
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                setOpenBotId(null);
                onOpenSettings();
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
            >
              <Settings className="size-3.5 text-muted-foreground" />
              <span>停靠栏设置</span>
            </button>
          ) : null}
          <div className="my-1 h-px bg-border/60" />
          <button
            type="button"
            onClick={handleDisableDock}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <EyeOff className="size-3.5" />
            <span>关闭停靠栏</span>
          </button>
        </div>
      ) : null}

      {/* Expanded Floating Chat Popover anchored beside the vertical rail */}
      {activeChatBot ? (
        <div
          data-testid="agent-dock-drawer"
          style={
            standalone
              ? undefined
              : {
                  top: `clamp(calc(min(38vh, 330px) + 16px), ${effectiveYPercent}%, calc(100vh - min(38vh, 330px) - 16px))`,
                }
          }
          className={`fixed z-50 h-[76vh] max-h-[660px] w-[388px] max-w-[calc(100vw-88px)] -translate-y-1/2 ${
            standalone ? "top-1/2" : ""
          } ${isLeft ? "start-[72px]" : "end-[72px]"}`}
        >
          <LoomDockChatPopover
            bot={activeChatBot}
            draft={draftsByBot[activeChatBot.id] ?? ""}
            onDraftChange={(next) =>
              setDraftsByBot((prev) => ({ ...prev, [activeChatBot.id]: next }))
            }
            pendingImages={pendingImagesByBot[activeChatBot.id] ?? []}
            onAddImages={(files) => handleAddImages(activeChatBot.id, files)}
            onRemovePendingImage={(imgId) => handleRemovePendingImage(activeChatBot.id, imgId)}
            onClearPendingImages={() => handleClearPendingImages(activeChatBot.id)}
            onClose={() => setOpenBotId(null)}
            onOpenInMain={(id) => {
              setOpenBotId(null);
              onOpenInMain(id);
            }}
            onUnpinBot={(id) => handleUnpinBot(id)}
            onOpenSettings={
              onOpenSettings
                ? () => {
                    setOpenBotId(null);
                    onOpenSettings();
                  }
                : undefined
            }
            onZoomImage={setLightbox}
          />
        </div>
      ) : null}

      {/* Shared High-Res Image Lightbox */}
      {lightbox ? (
        <div
          data-testid="agent-dock-lightbox"
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setLightbox(null)}
        >
          <div
            className="mb-3 flex w-full max-w-2xl items-center justify-between text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="truncate text-body-sm font-medium">{lightbox.name}</span>
            <div className="flex items-center gap-2">
              <a
                href={lightbox.src}
                download={lightbox.name}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3 text-caption font-medium text-white hover:bg-white/25"
              >
                <Download className="size-3.5" />
                <span>下载</span>
              </a>
              <button
                type="button"
                aria-label="关闭大图"
                onClick={() => setLightbox(null)}
                className="flex size-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>
          <img
            src={lightbox.src}
            alt={lightbox.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-full rounded-xl object-contain shadow-2xl"
          />
        </div>
      ) : null}
    </>
  );
}

/** Web floating multi-bot side dock mounted inside Shell when desktop's separate OS window isn't active. */
export function LoomAgentDockOverlay({
  bots,
  activeBotId,
  onOpenInMain,
  onOpenSettings,
}: {
  bots: readonly Bot[];
  activeBotId?: string;
  onOpenInMain: (botId: string) => void;
  onOpenSettings?: () => void;
}) {
  if (desktopBridge()?.agentDock) {
    return null;
  }

  return (
    <LoomMultiBotDock
      bots={bots}
      preferredBotId={activeBotId}
      onOpenInMain={onOpenInMain}
      onOpenSettings={onOpenSettings}
    />
  );
}

/** Standalone page rendered inside Electron's frameless always-on-top `/app/dock` window. */
export function LoomAgentDockPage() {
  const queries = useSpaceQueries();
  const navigate = useNavigate();
  const dockConfig = agentDockPreference.use();
  const botsQuery = useQuery(queries.bots.list.queryOptions());
  const bots = botsQuery.data ?? [];

  useEffect(() => {
    const bridge = desktopBridge()?.agentDock;
    if (!bridge) return;
    void bridge
      .get()
      .then((cfg) => agentDockPreference.set({ ...agentDockPreference.get(), ...cfg }))
      .catch(() => undefined);
  }, []);

  function handleExpandedChange(openBotId: string | null) {
    const bridge = desktopBridge()?.agentDock;
    if (bridge) void bridge.setExpanded(Boolean(openBotId));
  }

  function handleOpenInMain(botId: string) {
    const bridge = desktopBridge()?.agentDock;
    if (bridge) {
      void bridge.openInMain(botId);
    } else {
      navigate(`/app/${botId}`);
    }
  }

  return (
    <div data-testid="agent-dock-page" className="h-full w-full bg-transparent">
      {!dockConfig.enabled ? null : (
        <LoomMultiBotDock
          bots={bots}
          standalone
          onExpandedChange={handleExpandedChange}
          onOpenInMain={handleOpenInMain}
        />
      )}
    </div>
  );
}
