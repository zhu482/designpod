import type { CanvasCardRef } from "@designpod/chat-ui/web";
import { ChatMarkdown, RemoteImagesContext } from "@designpod/chat-ui/web";
import type {
  Bot,
  ComputerStatus,
  Group,
  MessageBlock,
  ThreadMessage,
  ThreadSnapshot,
} from "@designpod/contracts";
import { consecutiveImageRun, isAttachmentImageMimeType } from "@designpod/contracts";
import { activeThreadRuns } from "@designpod/core";
import { BotAvatar, FailureStateCard, ListSearchInput, Spinner } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot as BotIcon,
  Check,
  Copy,
  Download,
  Ellipsis,
  EyeOff,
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
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MediaLightbox } from "../../../components/MediaLightbox";
import { ArtifactFileCard } from "../../../components/messages/ArtifactFileCard";
import { LoomCanvasCardInlinePreview } from "../../../components/messages/LoomCanvasCardInlinePreview";
import { composerEnterToSendPreference } from "../../../lib/composer/composer-enter-to-send-pref";
import { parseUserMessageDisplay } from "../../../lib/loom/chat-message-display";
import {
  LoomCanvasNavigationProvider,
  useOpenCanvasCard,
  useSendToCanvas,
} from "../../../lib/loom/loom-canvas-navigation";
import { createPageSession } from "../../../lib/pages/pages";
import { useArtifactImage } from "../../../lib/pages/use-artifact-image";
import { desktopBridge } from "../../../lib/platform/desktop";
import { useChatPreferences } from "../../../lib/preferences/chat-preferences";
import {
  agentDockPreference,
  pinBotToDock,
  reorderDockBots,
  resolveDockBotIds,
  subscribeAgentDockExpanded,
  unpinBotFromDock,
} from "../../../lib/preferences/loom-personal-preferences";
import { useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { ChatComposerArea } from "../composer/chat-composer-area";
import { useComposerActions } from "../composer/use-composer-actions";
import { FileDropZoneContext } from "../composer/use-composer-file-drop";
import { useComposerMentions } from "../composer/use-composer-mentions";
import { useShellStatus } from "../use-shell-status";

const EMPTY_GROUPS: Group[] = [];
const DOCK_THREAD_FETCH_TIMEOUT_MS = 10_000;
const DOCK_POLL_WORKING_MS = 1_200;
const DOCK_POLL_IDLE_MS = 4_500;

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
  if (message.id.startsWith("progress:")) {
    return message.blocks.some(
      (block) =>
        (block.kind === "progress" && !block.activity && Boolean(block.text.trim())) ||
        (block.kind === "text" && Boolean(block.text.trim())),
    );
  }
  return message.blocks.some(
    (block) =>
      block.kind === "text" ||
      block.kind === "image" ||
      block.kind === "file" ||
      block.kind === "ask" ||
      block.kind === "card" ||
      block.kind === "steps" ||
      block.kind === "progress",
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
  const { t } = useLingui();
  const target = useMemo(() => ({ botId }), [botId]);
  const src = useArtifactImage(target, artifactId, true);

  if (!src) {
    return (
      <div
        data-testid={`dock-image-loading-${artifactId}`}
        className="flex h-36 w-full items-center justify-center rounded-xl border border-border/50 bg-muted/60 text-caption text-muted-foreground animate-pulse"
      >
        {t`Loading image…`}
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
  onOpenInMain,
}: {
  botId: string;
  message: ThreadMessage;
  onZoomImage: (img: LightboxImage) => void;
  onOpenInMain: (botId: string) => void;
}) {
  const { t } = useLingui();
  const contextOpenCanvasCard = useOpenCanvasCard();
  const sendToCanvas = useSendToCanvas();
  const handleOpenCanvasCard = useCallback(
    (ref: CanvasCardRef) => {
      if (contextOpenCanvasCard) {
        contextOpenCanvasCard(ref);
      } else {
        onOpenInMain(botId);
      }
    },
    [botId, contextOpenCanvasCard, onOpenInMain],
  );
  const artifactTarget = useMemo(() => ({ botId }), [botId]);
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);

  const plainText = message.blocks
    .filter((b): b is Extract<MessageBlock, { kind: "text" }> => b.kind === "text")
    .map((b) => (isUser ? parseUserMessageDisplay(b.text).body : b.text))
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

  const blocks = message.blocks;

  return (
    <div
      data-testid={`dock-msg-${message.role}`}
      className={`group flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
    >
      <div
        className={`relative max-w-[92%] px-3.5 py-2.5 text-body-sm ${
          isUser
            ? "rounded-[18px] rounded-ee-[6px] bg-primary text-primary-foreground shadow-[0_2px_10px_rgba(20,21,24,0.12)] dark:shadow-none"
            : "rounded-[18px] rounded-es-[6px] border border-border/50 bg-secondary/55 text-foreground"
        }`}
      >
        <div className="space-y-2 break-words">
          {blocks.map((block, idx) => {
            if (block.kind === "text") {
              if (!block.text.trim()) return null;
              if (isUser) {
                const parsed = parseUserMessageDisplay(block.text);
                return (
                  <div key={idx} className="space-y-1">
                    {parsed.tags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {parsed.tags.map((tag, tagIdx) => (
                          <span
                            key={`${tag.kind}:${tag.label}:${tagIdx}`}
                            className="inline-flex max-w-[220px] items-center truncate rounded-full bg-primary-foreground/15 px-2 py-0.5 text-caption font-medium text-primary-foreground/90"
                          >
                            {tag.label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {parsed.body ? (
                      <p className="whitespace-pre-wrap leading-relaxed">{parsed.body}</p>
                    ) : null}
                  </div>
                );
              }
              return (
                <div key={idx} className="prose prose-sm max-w-none dark:prose-invert">
                  <ChatMarkdown
                    streaming={
                      message.id.startsWith("streaming:") || message.id.startsWith("progress:")
                    }
                    onOpenCanvasCard={handleOpenCanvasCard}
                    onSendToCanvas={sendToCanvas}
                    renderCanvasCard={(cardRef: CanvasCardRef, label: ReactNode) => (
                      <LoomCanvasCardInlinePreview
                        cardRef={cardRef}
                        label={label}
                        agentIdOverride={botId}
                      />
                    )}
                  >
                    {block.text}
                  </ChatMarkdown>
                </div>
              );
            }
            if (block.kind === "image") {
              const run = consecutiveImageRun(blocks, idx);
              if (!run) return null;
              if (run.length === 1) {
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
                <div key={block.artifactId || idx} className="grid grid-cols-2 gap-1.5">
                  {run.map((img, imgIdx) => (
                    <LoomDockImageTile
                      key={img.artifactId || imgIdx}
                      botId={botId}
                      artifactId={img.artifactId}
                      name={img.name}
                      onZoom={onZoomImage}
                    />
                  ))}
                </div>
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
                <div key={block.artifactId || idx} className="max-w-full">
                  <ArtifactFileCard
                    target={artifactTarget}
                    artifactId={block.artifactId}
                    name={block.name}
                    mimeType={block.mimeType}
                    size={block.size}
                    zone={isUser ? "moodboard" : "creation"}
                  />
                </div>
              );
            }
            if (block.kind === "card") {
              return (
                <div
                  key={idx}
                  className="space-y-1 rounded-xl border border-border/60 bg-card/85 px-3 py-2 text-caption"
                >
                  {block.lines.map((line, lineIdx) => (
                    <div key={lineIdx} className="flex items-baseline gap-2">
                      <span className="shrink-0 font-medium text-muted-foreground">{line.k}</span>
                      <span className="min-w-0 break-words text-foreground">{line.v}</span>
                    </div>
                  ))}
                </div>
              );
            }
            if (block.kind === "steps") {
              const stepCount = block.steps.length;
              if (stepCount === 0) return null;
              const lastStep = block.steps[stepCount - 1];
              return (
                <div
                  key={idx}
                  className="flex items-center gap-1.5 rounded-xl bg-background/60 px-2.5 py-1.5 text-caption text-muted-foreground"
                >
                  <span className="truncate">
                    {t`${stepCount} steps invoked`}
                    {lastStep?.label ? ` · ${lastStep.label}` : ""}
                  </span>
                </div>
              );
            }
            if (block.kind === "progress" && block.text.trim()) {
              if (block.activity) {
                return (
                  <p key={idx} className="text-caption text-muted-foreground">
                    {block.text}
                  </p>
                );
              }
              return (
                <div key={idx} className="prose prose-sm max-w-none dark:prose-invert">
                  <ChatMarkdown
                    streaming={true}
                    onOpenCanvasCard={handleOpenCanvasCard}
                    onSendToCanvas={sendToCanvas}
                    renderCanvasCard={(cardRef: CanvasCardRef, label: ReactNode) => (
                      <LoomCanvasCardInlinePreview
                        cardRef={cardRef}
                        label={label}
                        agentIdOverride={botId}
                      />
                    )}
                  >
                    {block.text}
                  </ChatMarkdown>
                </div>
              );
            }
            if (block.kind === "ask") {
              const isAnswered = block.status === "answered";
              return (
                <div
                  key={idx}
                  className={
                    isAnswered
                      ? "rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-body-sm text-muted-foreground"
                      : "rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-body-sm text-foreground"
                  }
                >
                  <div
                    className={
                      isAnswered
                        ? "text-caption font-medium text-muted-foreground"
                        : "text-caption font-medium text-amber-700 dark:text-amber-300"
                    }
                  >
                    {isAnswered
                      ? block.expired
                        ? t`Expired`
                        : t`Answered`
                      : t`Needs your confirmation`}
                  </div>
                  <div className="mt-0.5">{block.text}</div>
                  {!isAnswered ? (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => onOpenInMain(botId)}
                        className="inline-flex items-center rounded-full border border-border/80 bg-card px-2.5 py-1 text-caption font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        {t`Open in main window`}
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            }
            return null;
          })}
        </div>

        {!isUser && plainText ? (
          <button
            type="button"
            aria-label={t`Copy reply`}
            onClick={() => void copyReply()}
            className="mt-1.5 inline-flex items-center gap-1 text-caption text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground"
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            <span>{copied ? t`Copied` : t`Copy`}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Floating chat popover bound to one BOT; reuses the exact canvas ChatComposerArea. */
export function LoomDockChatPopover({
  bot,
  bots,
  onClose,
  onOpenInMain,
  onUnpinBot,
  onOpenSettings,
  onZoomImage,
}: {
  bot: Bot;
  bots: readonly Bot[];
  onClose: () => void;
  onOpenInMain: (botId: string) => void;
  onUnpinBot?: (botId: string) => void;
  onOpenSettings?: () => void;
  onZoomImage: (img: LightboxImage) => void;
}) {
  const { t } = useLingui();
  const parentSendToCanvas = useSendToCanvas();
  const spaceRpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const botId = bot.id;

  const threadQueryKey = useMemo(
    () => queries.threads.get.queryKey({ input: { botId } }),
    [queries, botId],
  );
  const [snapshot, setSnapshot] = useState<ThreadSnapshot | null>(
    () => queryClient.getQueryData<ThreadSnapshot>(threadQueryKey) ?? null,
  );
  const snapshotRef = useRef<ThreadSnapshot | null>(snapshot);
  snapshotRef.current = snapshot;
  const activeBotIdRef = useRef<string | undefined>(botId);
  activeBotIdRef.current = botId;
  const activeGroupIdRef = useRef<string | undefined>(undefined);
  const mutableBots = useMemo(() => [...bots], [bots]);
  const botsRef = useRef<Bot[]>(mutableBots);
  botsRef.current = mutableBots;
  const terminalRunReceiptsRef = useRef<Set<string>>(new Set());
  const computerRef = useRef<ComputerStatus | null>(null);
  const [pageSession] = useState(createPageSession);
  const [panelEl, setPanelEl] = useState<HTMLElement | null>(null);

  const [loading, setLoading] = useState(() => !snapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollContentRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const inFlightRefreshRef = useRef(false);

  const meQuery = useQuery(queries.me.queryOptions());
  const bootstrapMe = meQuery.data ?? null;
  const chatPreferences = useChatPreferences(bootstrapMe?.chatPreferences);
  const enterToSend = composerEnterToSendPreference.use();
  const { agentSkills, refreshAgentSkills, voiceStatus } = useShellStatus(queries, true);
  const { composerMentionTargets } = useComposerMentions({
    rpc: spaceRpc,
    queries,
    bots: mutableBots,
    groups: EMPTY_GROUPS,
    inGroup: false,
    groupId: undefined,
    integrationsOpen: false,
    initialBotsLoaded: bots.length > 0,
    loomAgentId: botId,
  });

  useEffect(() => {
    setHeaderMenuOpen(false);
  }, [botId]);

  const scrollToBottom = useCallback((force = false) => {
    if (force) followingRef.current = true;
    if (!followingRef.current) return;
    const snap = () => {
      const el = scrollRef.current;
      if (!el || !followingRef.current) return;
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      lastScrollHeightRef.current = el.scrollHeight;
    };
    snap();
    requestAnimationFrame(snap);
  }, []);

  const refreshThread = useCallback(
    async (targetBotId: string, externalSignal?: AbortSignal): Promise<ThreadSnapshot> => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller.abort(new Error(t`Loading conversation timed out. Please retry.`)),
        DOCK_THREAD_FETCH_TIMEOUT_MS,
      );
      const onExternalAbort = () => controller.abort(externalSignal?.reason);
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
      if (externalSignal?.aborted) controller.abort(externalSignal.reason);

      inFlightRefreshRef.current = true;
      try {
        const next = await spaceRpc.threads.get(
          { botId: targetBotId },
          { signal: controller.signal },
        );
        queryClient.setQueryData(
          queries.threads.get.queryKey({ input: { botId: targetBotId } }),
          next,
        );
        if (activeBotIdRef.current === targetBotId) {
          const prevLastId = snapshotRef.current?.messages.at(-1)?.id;
          const prevLen = snapshotRef.current?.messages.length ?? 0;
          snapshotRef.current = next;
          setSnapshot(next);
          setLoadError(null);
          const nextLastId = next.messages.at(-1)?.id;
          if (next.messages.length > prevLen || (nextLastId && nextLastId !== prevLastId)) {
            scrollToBottom(false);
          }
        }
        return next;
      } finally {
        inFlightRefreshRef.current = false;
        window.clearTimeout(timeoutId);
        externalSignal?.removeEventListener("abort", onExternalAbort);
      }
    },
    [queries, queryClient, scrollToBottom, spaceRpc, t],
  );

  const refreshThreadRef = useRef<(id: string) => Promise<ThreadSnapshot>>((id) =>
    refreshThread(id),
  );
  refreshThreadRef.current = (id) => refreshThread(id);
  const refreshGroupThreadRef = useRef<(id: string) => Promise<ThreadSnapshot>>(async () => {
    throw new Error("Group threads are not supported in the side dock");
  });

  const refreshBots = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queries.bots.list.queryKey() });
  }, [queries, queryClient]);

  const updateSnapshot = useCallback(
    (update: (prev: ThreadSnapshot | null) => ThreadSnapshot | null) => {
      setSnapshot((prev) => {
        const next = update(prev);
        snapshotRef.current = next;
        if (next) {
          queryClient.setQueryData(threadQueryKey, next);
        }
        return next;
      });
    },
    [queryClient, threadQueryKey],
  );

  const composer = useComposerActions({
    rpc: spaceRpc,
    pageSession,
    activeId: botId,
    inGroup: false,
    groupId: undefined,
    activeBotId: activeBotIdRef,
    activeGroupId: activeGroupIdRef,
    botsRef,
    bootstrapMe,
    activeSnapshot: snapshot,
    navigate,
    refreshBots,
    refreshThreadRef,
    refreshGroupThreadRef,
    updateSnapshot,
    terminalRunReceipts: terminalRunReceiptsRef,
    computerRef,
    commitComputer: (next) => {
      computerRef.current = next;
    },
    clearReadBoundary: () => undefined,
    flushPendingBrowserNotifications: () => undefined,
  });

  // Load initial thread snapshot without pinning a persistent HTTP/1.1 SSE socket
  // (avoids exhausting Chromium's 6-connection-per-origin pool shared with the main window).
  useEffect(() => {
    if (!botId) return;
    const abort = new AbortController();
    followingRef.current = true;
    const cached = queryClient.getQueryData<ThreadSnapshot>(threadQueryKey) ?? null;
    snapshotRef.current = cached;
    setSnapshot(cached);
    setLoading(!cached);
    setLoadError(null);
    if (cached) scrollToBottom(true);

    void refreshThread(botId, abort.signal)
      .then(() => {
        if (!abort.signal.aborted) scrollToBottom(true);
      })
      .catch((err) => {
        if (!abort.signal.aborted && !snapshotRef.current) {
          setLoadError(errorText(err, t`Failed to load conversation`));
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });

    return () => {
      abort.abort();
    };
  }, [botId, queryClient, refreshThread, reloadNonce, scrollToBottom, t, threadQueryKey]);

  const runningRuns = snapshot ? activeThreadRuns(snapshot) : [];
  const isWorking = runningRuns.length > 0 || bot.status === "working";

  // Lightweight short-lived polling while the popover is open; releases the HTTP socket immediately.
  useEffect(() => {
    if (!botId) return;
    const intervalMs = isWorking ? DOCK_POLL_WORKING_MS : DOCK_POLL_IDLE_MS;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden" || inFlightRefreshRef.current) return;
      void refreshThread(botId).catch(() => undefined);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [botId, isWorking, refreshThread]);

  const transcriptMessages =
    composer.transcriptProps.transcript?.messages ?? snapshot?.messages ?? [];
  const visibleMessages = useMemo(
    () => transcriptMessages.filter(messageVisibleInDock).slice(-40),
    [transcriptMessages],
  );
  const dockFollowRequest = composer.transcriptProps.followRequest;
  const dockTailKey = useMemo(() => {
    const last = visibleMessages.at(-1);
    if (!last) return `${botId}:0`;
    const textLen = last.blocks.reduce(
      (sum, block) =>
        sum + ("text" in block && typeof block.text === "string" ? block.text.length : 0),
      0,
    );
    return `${botId}:${visibleMessages.length}:${last.id}:${last.blocks.length}:${textLen}`;
  }, [botId, visibleMessages]);

  // Always snap to the latest message whenever the user sends in this dock.
  const prevDockFollowRequestRef = useRef(dockFollowRequest);
  useEffect(() => {
    if (prevDockFollowRequestRef.current === dockFollowRequest) return;
    prevDockFollowRequestRef.current = dockFollowRequest;
    scrollToBottom(true);
  }, [dockFollowRequest, scrollToBottom]);

  // Follow new messages and streaming text growth even when >= 40 messages are loaded.
  useEffect(() => {
    if (visibleMessages.length > 0) scrollToBottom(false);
  }, [dockTailKey, scrollToBottom, visibleMessages.length]);

  // Keep pinned to the bottom as async images or inline previews finish laying out.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const content = scrollContentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(() => {
      if (followingRef.current) scrollToBottom(false);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [scrollToBottom]);
  const statusSubtitle = isWorking ? t`Thinking…` : bot.unread ? t`New message` : t`Ready`;
  const memberName = useCallback(
    (id: string | undefined) => (id ? botsRef.current.find((b) => b.id === id)?.name : undefined),
    [],
  );
  const handleBotSaved = useCallback(
    (updated: Bot) => {
      queryClient.setQueryData<Bot[]>(queries.bots.list.queryKey(), (prev) =>
        prev ? prev.map((item) => (item.id === updated.id ? updated : item)) : prev,
      );
    },
    [queries, queryClient],
  );

  return (
    <LoomCanvasNavigationProvider
      agentId={botId}
      onOpenCanvasCard={() => onOpenInMain(botId)}
      onSendToCanvas={parentSendToCanvas}
    >
      <RemoteImagesContext.Provider value={true}>
        <FileDropZoneContext.Provider value={panelEl}>
          <section
            ref={setPanelEl}
            data-testid="agent-dock-panel"
            data-floating-chat-drop-zone="true"
            aria-label={t`Chat with ${bot.name}`}
            className="relative flex h-full w-full flex-col overflow-hidden rounded-[22px] border border-border/80 bg-card shadow-none"
          >
            {/* Header */}
            <header className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-card px-4 py-3">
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
                  <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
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
                  aria-label={t`Refresh conversation`}
                  title={t`Refresh conversation`}
                  onClick={() => void refreshThread(botId)}
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <RefreshCw className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={t`Open in main window`}
                  title={t`Open in main window`}
                  data-testid="agent-dock-open-main"
                  onClick={() => onOpenInMain(botId)}
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <Maximize2 className="size-3.5" />
                </button>
                {onUnpinBot || onOpenSettings ? (
                  <button
                    type="button"
                    aria-label={t`More actions`}
                    title={t`More actions`}
                    data-testid="agent-dock-more-btn"
                    onClick={() => setHeaderMenuOpen((v) => !v)}
                    className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <Ellipsis className="size-4" />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={t`Collapse dock`}
                  title={t`Collapse`}
                  data-testid="agent-dock-close"
                  onClick={onClose}
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <X className="size-4" />
                </button>

                {headerMenuOpen ? (
                  <div
                    data-testid="agent-dock-header-menu"
                    className="absolute end-0 top-9 z-30 min-w-36 rounded-2xl border border-border/80 bg-card p-1.5 shadow-sm"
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
                        <span>{t`Remove from dock`}</span>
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
                        <span>{t`Dock settings`}</span>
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
                  <span>{t`Assistant is working on the current task…`}</span>
                </span>
                <button
                  type="button"
                  data-testid="agent-dock-stop"
                  onClick={() => void spaceRpc.threads.stop({ botId })}
                  className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-0.5 text-caption font-medium text-foreground shadow-2xs hover:bg-secondary"
                >
                  <Square className="size-2.5 fill-current" />
                  <span>{t`Stop`}</span>
                </button>
              </div>
            ) : null}

            {/* Transcript */}
            <div
              ref={scrollRef}
              onScroll={(event) => {
                const el = event.currentTarget;
                const top = el.scrollTop;
                const prevTop = lastScrollTopRef.current;
                const prevHeight = lastScrollHeightRef.current;
                const curHeight = el.scrollHeight;
                lastScrollTopRef.current = top;
                lastScrollHeightRef.current = curHeight;
                const nearBottom = curHeight - top - el.clientHeight < 80;
                if (nearBottom) {
                  followingRef.current = true;
                } else if (curHeight <= prevHeight + 2 || top < prevTop - 2) {
                  followingRef.current = false;
                }
              }}
              className="loom-no-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto px-3.5 py-3"
            >
              <div ref={scrollContentRef} className="space-y-2.5">
                {loading && !snapshot ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-body-sm text-muted-foreground">
                    <Spinner className="size-4" />
                    <span>{t`Loading recent messages…`}</span>
                  </div>
                ) : loadError && !snapshot ? (
                  <div className="flex h-full items-center justify-center px-3">
                    <FailureStateCard
                      variant="card"
                      tone="error"
                      title={t`Failed to load conversation`}
                      reason={loadError}
                      primaryAction={{
                        label: t`Retry`,
                        onClick: () => setReloadNonce((n) => n + 1),
                      }}
                    />
                  </div>
                ) : visibleMessages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
                    <p className="text-body-sm font-medium text-foreground">
                      {t`Start chatting with ${bot.name} anytime`}
                    </p>
                    <p className="text-caption text-muted-foreground">
                      {t`Paste screenshots or drag images directly. Reply images support HD preview.`}
                    </p>
                  </div>
                ) : (
                  visibleMessages.map((msg) => (
                    <DockMessageBubble
                      key={msg.id}
                      botId={botId}
                      message={msg}
                      onZoomImage={onZoomImage}
                      onOpenInMain={onOpenInMain}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Shared Canvas Composer (exact same component, styling & capabilities) */}
            <ChatComposerArea
              embedded
              composer={composer}
              inGroup={false}
              groupId={undefined}
              active={bot}
              activeGroup={undefined}
              activeSnapshot={snapshot}
              meId={bootstrapMe?.userId}
              memberName={memberName}
              recordingSkill={false}
              running={isWorking}
              enterToSend={enterToSend}
              modelPicker={chatPreferences.composerModelPicker ? {} : null}
              onBotSaved={handleBotSaved}
              phoneCallsEnabled={bootstrapMe?.phoneCallsEnabled === true}
              dictationTranscribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
              artifactTarget={{ botId }}
              mentionTargets={composerMentionTargets}
              agentSkills={agentSkills}
              onSlashOpen={refreshAgentSkills}
              openSettings={() => {
                if (onOpenSettings) onOpenSettings();
                else onOpenInMain(botId);
              }}
              openChatSettings={(_, targetId) => onOpenInMain(targetId)}
              setPanel={() => undefined}
              setModelFocusRequest={() => undefined}
              loomAgentId={botId}
              onOpenLibrary={() => onOpenInMain(botId)}
              onOpenWorkflows={() => onOpenInMain(botId)}
              onOpenSchedule={() => onOpenInMain(botId)}
              onOpenInspiration={() => onOpenInMain(botId)}
            />
          </section>
        </FileDropZoneContext.Provider>
      </RemoteImagesContext.Provider>
    </LoomCanvasNavigationProvider>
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
  onExpandedChange?: (expanded: boolean) => Promise<void> | void;
  onOpenInMain: (botId: string) => void;
  onOpenSettings?: () => void;
}) {
  const { t } = useLingui();
  const dockConfig = agentDockPreference.use();
  const [openBotId, setOpenBotIdState] = useState<string | null>(null);
  const [lastBotId, setLastBotId] = useState<string | null>(null);
  const [railUntucked, setRailUntucked] = useState(false);
  const [railHovered, setRailHovered] = useState(false);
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

  const [windowExpandedReady, setWindowExpandedReady] = useState(!standalone);
  const expandReqIdRef = useRef(0);

  const syncDesktopExpanded = useCallback(
    async (wantExpanded: boolean): Promise<void> => {
      if (!standalone) return;
      const reqId = ++expandReqIdRef.current;
      if (!wantExpanded) {
        setWindowExpandedReady(false);
        await onExpandedChange?.(false);
        return;
      }
      await onExpandedChange?.(true);
      if (expandReqIdRef.current !== reqId) return;
      // Wait one animation frame after OS window resize so Chromium finishes updating viewport bounds.
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      if (expandReqIdRef.current !== reqId) return;
      setWindowExpandedReady(true);
    },
    [standalone, onExpandedChange],
  );

  const setOpenBotId = useCallback((next: string | null) => {
    setOpenBotIdState(next);
    if (next) {
      setLastBotId(next);
      setAddMenuOpen(false);
      setContextMenu(null);
    }
  }, []);

  const anyFloatingPanelOpen = Boolean(openBotId || addMenuOpen || contextMenu);

  // Expand OS window before revealing panels; collapse immediately once all panels close.
  useEffect(() => {
    if (!standalone) return;
    void syncDesktopExpanded(anyFloatingPanelOpen);
  }, [standalone, anyFloatingPanelOpen, syncDesktopExpanded]);

  // When Electron blurs & collapses the dock window, clear React popover state so no clipped menu remains.
  useEffect(() => {
    if (!standalone) return;
    const onBlur = () => {
      setRailHovered(false);
      setHoveredSeat(null);
      if (dockConfig.autoHideOnBlur) {
        setAddMenuOpen(false);
        setContextMenu(null);
        setOpenBotIdState(null);
        setWindowExpandedReady(false);
      }
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [standalone, dockConfig.autoHideOnBlur]);

  // Close popover cleanly if its bot disappears or gets removed.
  useEffect(() => {
    if (openBotId && !botMap.has(openBotId)) {
      setOpenBotId(null);
    }
  }, [botMap, openBotId, setOpenBotId]);

  useEffect(() => {
    return () => {
      if (tuckTimerRef.current !== null) window.clearTimeout(tuckTimerRef.current);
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

  function handleRailDragStart(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    clearTuckTimer();
    setHoveredSeat(null);
    const startY = event.clientY;
    const startScreenY = event.screenY;
    const startPercent = dockConfig.offsetYPercent;
    let latestPercent = startPercent;
    let lastSyncedPercent = Math.round(startPercent);
    let rafId: number | null = null;
    setDragYPercent(startPercent);

    const pushDesktopOffset = (pct: number) => {
      const rounded = Math.min(86, Math.max(14, Math.round(pct)));
      if (rounded === lastSyncedPercent) return;
      lastSyncedPercent = rounded;
      const bridge = desktopBridge()?.agentDock;
      if (bridge) {
        void bridge.set({ offsetYPercent: rounded }).catch(() => undefined);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (standalone && desktopBridge()?.agentDock) {
        const screenH = Math.max(window.screen?.availHeight || window.innerHeight || 800, 1);
        const deltaPercent = ((ev.screenY - startScreenY) / screenH) * 100;
        latestPercent = Math.min(86, Math.max(14, startPercent + deltaPercent));
        setDragYPercent(latestPercent);
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            pushDesktopOffset(latestPercent);
          });
        }
        return;
      }
      const viewportH = Math.max(window.innerHeight || 800, 1);
      const deltaPercent = ((ev.clientY - startY) / viewportH) * 100;
      latestPercent = Math.min(86, Math.max(14, startPercent + deltaPercent));
      setDragYPercent(latestPercent);
    };

    const onEnd = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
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

  function handleRailSurfacePointerDown(event: ReactPointerEvent<HTMLElement>) {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, a, [data-testid='agent-dock-add-menu']")) {
      return;
    }
    handleRailDragStart(event);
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
      {addMenuOpen || contextMenu || (openBotId && dockConfig.autoHideOnBlur) ? (
        <div
          aria-hidden="true"
          data-testid="agent-dock-backdrop"
          className="fixed inset-0 z-40 bg-transparent"
          onClick={() => {
            setAddMenuOpen(false);
            setContextMenu(null);
            if (openBotId && dockConfig.autoHideOnBlur) setOpenBotId(null);
          }}
        />
      ) : null}

      {/* Floating Edge Container: holds the slim strip OR vertical multi-bot capsule + adjacent popover */}
      {isTucked ? (
        <button
          type="button"
          data-testid="agent-dock-handle"
          aria-label={t`Expand agent dock`}
          title={
            dockConfig.shortcut
              ? t`Expand agent dock (${dockConfig.shortcut})`
              : t`Expand agent dock`
          }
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
          aria-label={t`Agent dock`}
          style={standalone ? undefined : { top: `${effectiveYPercent}%` }}
          onPointerDown={handleRailSurfacePointerDown}
          onMouseEnter={() => {
            setRailHovered(true);
            clearTuckTimer();
          }}
          onMouseLeave={() => {
            setRailHovered(false);
            setHoveredSeat(null);
            scheduleTuckIfIdle();
          }}
          className={`fixed z-50 flex w-[60px] cursor-grab flex-col items-center border bg-card px-1 py-2 shadow-none active:cursor-grabbing ${
            standalone ? "top-[calc(50%-32px)] transition-none" : "-translate-y-1/2"
          } ${
            dragYPercent !== null
              ? "border-primary/45 transition-none"
              : standalone
                ? "border-border/80 hover:border-foreground/30"
                : "border-border/80 transition-[top,border-color] duration-150 hover:border-foreground/30"
          } ${
            isLeft ? "start-0 rounded-e-[24px] border-s-0" : "end-0 rounded-s-[24px] border-e-0"
          }`}
        >
          {/* Invisible edge-hover drag zones (top, bottom, outer rim) — no visible gray bar */}
          <span
            aria-hidden="true"
            title={t`Drag edge to reposition dock, double-click to center`}
            onPointerDown={handleRailDragStart}
            onDoubleClick={() => commitOffsetYPercent(50)}
            className="absolute inset-x-0 top-0 z-10 h-3 cursor-grab select-none active:cursor-grabbing"
          />
          <span
            aria-hidden="true"
            title={t`Drag edge to reposition dock, double-click to center`}
            onPointerDown={handleRailDragStart}
            onDoubleClick={() => commitOffsetYPercent(50)}
            className={`absolute inset-y-2 z-10 w-2.5 cursor-grab select-none active:cursor-grabbing ${
              isLeft ? "end-0" : "start-0"
            }`}
          />
          <span
            data-testid="agent-dock-drag-handle"
            aria-label={t`Drag dock vertically`}
            title={t`Drag edge to reposition dock, double-click to center`}
            onPointerDown={handleRailDragStart}
            onDoubleClick={() => commitOffsetYPercent(50)}
            className="absolute inset-x-0 bottom-0 z-10 h-3 cursor-grab select-none active:cursor-grabbing"
          />
          {/* Multi-Bot Seat List */}
          <nav
            aria-label={t`Docked assistants`}
            onScroll={() => setHoveredSeat(null)}
            className="flex max-h-[min(58vh,400px)] w-full flex-col items-center gap-1.5 overflow-y-auto overflow-x-visible py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
                    aria-label={t`Chat with ${bot.name}`}
                    title={
                      standalone ? (isWorking ? t`${bot.name} · Working` : bot.name) : undefined
                    }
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
                    className={`group relative flex size-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selected
                        ? "bg-foreground/[0.08] ring-1 ring-foreground/15 dark:bg-white/[0.12] dark:ring-white/25"
                        : "bg-transparent hover:bg-foreground/[0.06]"
                    }`}
                  >
                    <span className="flex items-center justify-center">
                      <BotAvatar
                        avatarSet={bot.avatarSet}
                        color={bot.color}
                        identity={bot.id}
                        size={36}
                      />
                    </span>
                    {isWorking ? (
                      <span
                        aria-label={t`Working`}
                        className="absolute end-1 bottom-1 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card animate-pulse"
                      />
                    ) : bot.unread ? (
                      <span
                        aria-label={t`Unread message`}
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

          {/* Divider + Add (+) Seat — hidden at rest, expands downward on hover without shifting avatars */}
          <div
            data-testid="agent-dock-add-section"
            data-expanded={
              railHovered || addMenuOpen || openBotId || pinnedBots.length === 0 ? "true" : "false"
            }
            className={`relative flex w-full flex-col items-center transition-all duration-150 ${
              railHovered || addMenuOpen || openBotId || pinnedBots.length === 0
                ? "mt-1 max-h-14 overflow-visible opacity-100"
                : "pointer-events-none max-h-0 overflow-hidden opacity-0"
            }`}
          >
            <div className="mb-1.5 h-px w-7 bg-border/70" />
            <button
              type="button"
              data-testid="agent-dock-add-btn"
              aria-label={t`Manage dock assistants`}
              title={t`Add or manage assistants`}
              aria-expanded={addMenuOpen}
              onClick={() => {
                setContextMenu(null);
                setHoveredSeat(null);
                setAddQuery("");
                setAddMenuOpen((prev) => !prev);
              }}
              className={`flex size-9 cursor-pointer items-center justify-center rounded-full transition-colors ${
                addMenuOpen
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Plus className="size-4" />
            </button>

            {addMenuOpen && windowExpandedReady ? (
              <div
                data-testid="agent-dock-add-menu"
                className={`absolute bottom-0 z-[60] w-56 rounded-2xl border border-border/80 bg-card p-1.5 shadow-none ${
                  isLeft ? "start-[66px]" : "end-[66px]"
                }`}
              >
                <div className="px-2.5 py-1 text-caption font-medium text-muted-foreground">
                  {t`Add to dock`}
                </div>
                {unpinnedBots.length > 5 ? (
                  <div className="mx-1 mb-1">
                    <ListSearchInput
                      query={addQuery}
                      setQuery={setAddQuery}
                      label={t`Search assistants`}
                      placeholder={t`Search assistants…`}
                      shape="default"
                      size="sm"
                      surface="muted"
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
                      {unpinnedBots.length === 0
                        ? t`All assistants are in the dock`
                        : t`No matching assistants`}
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
                      <span>{t`Manage dock settings`}</span>
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </aside>
      )}

      {/* Unclipped Floating Hover Tooltip — skipped when standalone window is narrow/collapsed so it never clips */}
      {(!standalone || Boolean(openBotId)) &&
      hoveredSeat &&
      dragYPercent === null &&
      hoveredSeat.id !== openBotId ? (
        <div
          aria-hidden="true"
          style={{ top: `${hoveredSeat.centerY}px` }}
          className={`pointer-events-none fixed z-[60] -translate-y-1/2 rounded-full bg-primary px-2.5 py-1 text-caption font-medium whitespace-nowrap text-primary-foreground shadow-none ${
            isLeft ? "start-[70px]" : "end-[70px]"
          }`}
        >
          {hoveredSeat.working ? t`${hoveredSeat.name} · Working` : hoveredSeat.name}
        </div>
      ) : null}

      {/* Right-click context menu for individual rail seats */}
      {contextMenu && windowExpandedReady && botMap.has(contextMenu.botId) ? (
        <div
          data-testid="agent-dock-seat-menu"
          style={{ top: `${contextMenu.topPx}px` }}
          className={`fixed z-[60] w-44 rounded-2xl border border-border/80 bg-card p-1.5 shadow-none ${
            isLeft ? "start-[68px]" : "end-[68px]"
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
            <span>{t`Open in main window`}</span>
          </button>
          <button
            type="button"
            data-testid="agent-dock-seat-unpin"
            onClick={() => handleUnpinBot(contextMenu.botId)}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-secondary"
          >
            <PanelRightClose className="size-3.5 text-muted-foreground" />
            <span>{t`Remove from dock`}</span>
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
              <span>{t`Dock settings`}</span>
            </button>
          ) : null}
          <div className="my-1 h-px bg-border/60" />
          <button
            type="button"
            onClick={handleDisableDock}
            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <EyeOff className="size-3.5" />
            <span>{t`Turn off dock`}</span>
          </button>
        </div>
      ) : null}

      {/* Expanded Floating Chat Popover anchored beside the vertical rail */}
      {activeChatBot && windowExpandedReady ? (
        <div
          data-testid="agent-dock-drawer"
          style={
            standalone
              ? undefined
              : {
                  top: `clamp(calc(min(38vh, 330px) + 16px), ${effectiveYPercent}%, calc(100vh - min(38vh, 330px) - 16px))`,
                }
          }
          className={
            standalone
              ? `fixed inset-y-3 z-50 ${isLeft ? "start-[68px] end-3" : "start-3 end-[68px]"}`
              : `fixed z-50 h-[76vh] max-h-[660px] w-[388px] max-w-[calc(100vw-88px)] -translate-y-1/2 ${
                  isLeft ? "start-[70px]" : "end-[70px]"
                }`
          }
        >
          <LoomDockChatPopover
            bot={activeChatBot}
            bots={bots}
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

      {/* Unified High-Res Image Lightbox */}
      {lightbox ? (
        <MediaLightbox
          open
          testId="agent-dock-lightbox"
          onClose={() => setLightbox(null)}
          title={lightbox.name}
          downloadHref={lightbox.src}
          downloadFilename={lightbox.name}
          closeLabel={t`Close preview`}
        >
          <img
            src={lightbox.src}
            alt={lightbox.name}
            className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
          />
        </MediaLightbox>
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

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.loomDock = "true";
    return () => {
      delete root.dataset.loomDock;
    };
  }, []);

  useEffect(() => {
    const bridge = desktopBridge()?.agentDock;
    if (!bridge) return;
    void bridge
      .get()
      .then((cfg) => agentDockPreference.set({ ...agentDockPreference.get(), ...cfg }))
      .catch(() => undefined);
  }, []);

  const handleExpandedChange = useCallback(async (expanded: boolean) => {
    const bridge = desktopBridge()?.agentDock;
    if (bridge) await bridge.setExpanded(expanded);
  }, []);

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
