import type { Bot, ComputerStatus, Me, ProductEvent, ThreadSnapshot } from "@designpod/contracts";
import {
  chatUserBubbleColors,
  createRefreshCoalescer,
  isRunTerminalEvent,
  isThreadSnapshotEvent,
  liveActivityLine,
  needsThreadSnapshotAfterEvent,
  reconcileRefreshedThread,
  reduceThreadSnapshot,
  rememberTerminalRun,
  runThreadSubscription,
} from "@designpod/core";
import { bestEffort } from "@designpod/logging/best-effort";
import { BotAvatar, Spinner, toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown, PanelBottom, PanelRight, Trash2, Workflow } from "lucide-react";
import type { ComponentProps } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { ActiveBotGlyph } from "../../../components/ai/CollaborationMarker";
import { useComposerQueue } from "../../../lib/composer/composer-queue";
import { loomWorkflowsApi } from "../../../lib/loom/loom-api-client";
import { emitLoomWorkflowsChanged } from "../../../lib/loom/loom-workflow-bridge";
import { createPageSession } from "../../../lib/pages/pages";
import type { SpaceQueries } from "../../../lib/query/query";
import { queryClient } from "../../../lib/query/query";
import type { RpcClient } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import type { FloatingDrawerController } from "../chat/chat-column";
import { FloatingCanvasDock, useFloatingChatPlacement } from "../chat/chat-column";
import { Transcript } from "../chat/transcript";
import { useThreadState } from "../chat/use-thread-state";
import { useTranscriptView } from "../chat/use-transcript-view";
import { ChatComposerArea } from "../composer/chat-composer-area";
import { useComposerActions } from "../composer/use-composer-actions";
import { useComposerModelShortcuts } from "../composer/use-composer-model-shortcuts";
import type { WorkflowComposerScope } from "../composer/workflow-focus-context";
import type { Panel } from "../right-panel-state";
import type { SettingsSection } from "../shell-overlay-url";

const EMPTY_BOTS: Bot[] = [];
const copilotCacheBySpace = new Map<string, Bot>();

function copilotPinnedStorageKey(cacheKey: string): string {
  return `loom:workflow-copilot-pinned-model:${cacheKey}`;
}

function readCopilotModelPinned(cacheKey: string): boolean {
  try {
    return window.localStorage.getItem(copilotPinnedStorageKey(cacheKey)) === "1";
  } catch {
    return false;
  }
}

function writeCopilotModelPinned(cacheKey: string, pinned: boolean): void {
  try {
    if (pinned) window.localStorage.setItem(copilotPinnedStorageKey(cacheKey), "1");
    else window.localStorage.removeItem(copilotPinnedStorageKey(cacheKey));
  } catch {
    // Ignore storage quota/privacy failures
  }
}

export interface WorkflowFloatingChatDockProps {
  readonly rpc: RpcClient;
  readonly queries: SpaceQueries;
  readonly spaceId: string | null;
  readonly userId: string | undefined;
  readonly bootstrapMe: Me | null | undefined;
  readonly sourceBotId: string | undefined;
  readonly workflowScope: WorkflowComposerScope | null;
  readonly streamReplies: boolean;
  readonly enterToSend: boolean;
  readonly showToolActivity: boolean;
  readonly composerModelPickerEnabled: boolean;
  readonly dictationTranscribe: boolean | undefined;
  readonly mentionTargets: ComponentProps<typeof ChatComposerArea>["mentionTargets"];
  readonly navigate: NavigateFunction;
  readonly openSettings: (section: SettingsSection) => void;
  readonly openChatSettings: (kind: "bot" | "group", id: string) => void;
  readonly setPanel: (panel: Panel) => void;
  readonly setModelFocusRequest: (request: number) => void;
  readonly onOpenBot: (botId: string) => void;
  readonly onAddRoutine: (name: string, prompt: string) => void;
  readonly onBotModelChange?: (choice: {
    modelProvider: string | null;
    modelId: string | null;
  }) => void;
}

export function WorkflowFloatingChatDock({
  rpc,
  queries,
  spaceId,
  userId,
  bootstrapMe,
  sourceBotId,
  workflowScope,
  streamReplies,
  enterToSend,
  showToolActivity,
  composerModelPickerEnabled,
  dictationTranscribe,
  mentionTargets,
  navigate,
  openSettings,
  openChatSettings,
  setPanel,
  setModelFocusRequest,
  onOpenBot,
  onAddRoutine,
  onBotModelChange,
}: WorkflowFloatingChatDockProps) {
  const { t } = useLingui();
  const cacheKey = `${userId ?? "anon"}::${spaceId ?? "default"}`;
  const [workflowBot, setWorkflowBot] = useState<Bot | undefined>(() =>
    copilotCacheBySpace.get(cacheKey),
  );
  const [copilotLoading, setCopilotLoading] = useState(!copilotCacheBySpace.has(cacheKey));
  const [copilotError, setCopilotError] = useState<string | null>(null);
  const [copilotRetryNonce, setCopilotRetryNonce] = useState(0);
  const [clearing, setClearing] = useState(false);

  const drawerControllerRef = useRef<FloatingDrawerController | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const [floatingChatPlacement, setFloatingChatPlacement] = useFloatingChatPlacement();
  const pageSession = useMemo(() => createPageSession(), []);
  const thread = useThreadState(streamReplies);
  const { snapshot, snapshotRef, commitSnapshot, updateSnapshot } = thread;

  const activeBotIdRef = useRef<string | undefined>(workflowBot?.id);
  activeBotIdRef.current = workflowBot?.id;
  const cacheKeyRef = useRef(cacheKey);
  cacheKeyRef.current = cacheKey;
  const activeGroupIdRef = useRef<string | undefined>(undefined);
  const botsList = useMemo(() => (workflowBot ? [workflowBot] : EMPTY_BOTS), [workflowBot]);
  const botsRef = useRef<Bot[]>(botsList);
  botsRef.current = botsList;
  const computerRef = useRef<ComputerStatus | null>(null);
  const terminalRunReceiptsRef = useRef<Set<string>>(new Set());
  const sourceBotIdRef = useRef(sourceBotId);
  sourceBotIdRef.current = sourceBotId;

  useEffect(() => {
    if (!workflowBot) return;
    onBotModelChange?.({
      modelProvider: workflowBot.modelProvider ?? null,
      modelId: workflowBot.modelId ?? null,
    });
  }, [onBotModelChange, workflowBot]);

  // Resolve or create the hidden space-scoped Workflow Copilot bot and align its model
  // with the active canvas bot unless the user explicitly pinned a dedicated copilot model
  // (falling back automatically if a previously pinned model was deleted/disconnected).
  useEffect(() => {
    const cached = copilotCacheBySpace.get(cacheKey);
    if (cached) {
      setWorkflowBot(cached);
      setCopilotLoading(false);
      setCopilotError(null);
    } else {
      setWorkflowBot(undefined);
      setCopilotLoading(true);
      setCopilotError(null);
    }
    let cancelled = false;
    const preservePinned = readCopilotModelPinned(cacheKey);
    void loomWorkflowsApi
      .ensureCopilot({ sourceBotId: sourceBotIdRef.current, preservePinned })
      .then((res) => {
        if (cancelled) return;
        if (res.fallbackApplied) {
          writeCopilotModelPinned(cacheKey, false);
        }
        copilotCacheBySpace.set(cacheKey, res.bot);
        setWorkflowBot(res.bot);
        setCopilotLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (!cached) {
          setCopilotError(errorText(error, t`Failed to initialize workflow copilot`));
          setCopilotLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, copilotRetryNonce, sourceBotId, t]);

  const refreshThread = useCallback(
    async (botId: string, signal?: AbortSignal): Promise<ThreadSnapshot> => {
      const snap = await rpc.threads.get({ botId }, signal ? { signal } : undefined);
      if (activeBotIdRef.current !== botId) return snap;
      const reconciled = reconcileRefreshedThread(
        snapshotRef.current,
        snap,
        computerRef.current,
        false,
      );
      commitSnapshot(reconciled.snapshot);
      computerRef.current = reconciled.computer;
      queryClient.setQueryData(
        queries.threads.get.queryKey({ input: { botId } }),
        reconciled.snapshot,
      );
      return reconciled.snapshot;
    },
    [commitSnapshot, queries, rpc, snapshotRef],
  );

  const refreshThreadRef = useRef<(id: string, signal?: AbortSignal) => Promise<ThreadSnapshot>>(
    (id, signal) => refreshThread(id, signal),
  );
  refreshThreadRef.current = (id, signal) => refreshThread(id, signal);
  const refreshGroupThreadRef = useRef<(id: string) => Promise<ThreadSnapshot>>(async () => {
    throw new Error("Group threads are not supported in workflow copilot");
  });

  const refreshCopilotBot = useCallback(async () => {
    const botId = activeBotIdRef.current;
    const targetCacheKey = cacheKeyRef.current;
    if (!botId) return;
    try {
      const latest = await rpc.bots.get({ botId });
      if (activeBotIdRef.current !== botId || cacheKeyRef.current !== targetCacheKey) return;
      copilotCacheBySpace.set(targetCacheKey, latest);
      setWorkflowBot(latest);
    } catch {
      // Keep current bot metadata on transient fetch error.
    }
  }, [rpc]);

  // Dedicated live SSE subscription strictly for the Workflow Copilot thread.
  useEffect(() => {
    const botId = workflowBot?.id;
    if (!botId) return;
    const threadKey = queries.threads.get.queryKey({ input: { botId } });
    const cachedThread = queryClient.getQueryData<ThreadSnapshot>(threadKey);
    if (cachedThread && snapshotRef.current?.botId !== botId) {
      commitSnapshot(cachedThread);
    }
    const snapshotRefresh = createRefreshCoalescer(() => refreshThreadRef.current(botId));
    const abort = new AbortController();

    const applyEvent = (event: ProductEvent) => {
      if (isThreadSnapshotEvent(event)) {
        const next = reduceThreadSnapshot(snapshotRef.current, event);
        commitSnapshot(next);
      }
    };

    void runThreadSubscription({
      signal: abort.signal,
      loadInitial: () => refreshThreadRef.current(botId, abort.signal),
      loadHead: () => rpc.threads.head({ botId }, { signal: abort.signal }),
      refresh: () => refreshThreadRef.current(botId, abort.signal),
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor, signal) => rpc.threads.subscribe({ botId, cursor }, { signal }),
      applyEvent,
      onEvent: (event) => {
        if (isRunTerminalEvent(event)) {
          rememberTerminalRun(terminalRunReceiptsRef.current, event);
          emitLoomWorkflowsChanged();
        }
        if (needsThreadSnapshotAfterEvent(event)) {
          void bestEffort("refresh workflow copilot snapshot", snapshotRefresh.invalidate());
        }
      },
    });

    return () => {
      snapshotRefresh.dispose();
      abort.abort();
      const left = snapshotRef.current;
      if (left?.botId === botId && !left.groupId) {
        queryClient.setQueryData(threadKey, left);
      }
    };
  }, [commitSnapshot, queries, rpc, snapshotRef, workflowBot?.id]);

  const view = useTranscriptView({
    snapshot,
    inGroup: false,
    groupId: undefined,
    active: workflowBot,
    activeGroup: undefined,
    bots: botsList,
    archivedBots: EMPTY_BOTS,
    meId: userId,
  });
  const { activeSnapshot, composerRunning, waitingForReply } = view;

  const composer = useComposerActions({
    rpc,
    pageSession,
    activeId: workflowBot?.id,
    inGroup: false,
    groupId: undefined,
    activeBotId: activeBotIdRef,
    activeGroupId: activeGroupIdRef,
    botsRef,
    bootstrapMe,
    activeSnapshot,
    navigate,
    refreshBots: refreshCopilotBot,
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

  const modelShortcuts = useComposerModelShortcuts({
    botId: workflowBot?.id,
    enabled: composerModelPickerEnabled && Boolean(workflowBot),
  });

  const chatKey = workflowBot ? `bot:${workflowBot.id}` : undefined;
  const { items: queuedMessages } = useComposerQueue(chatKey);

  // Live-sync Workflow canvas whenever the copilot invokes workflow tools mid-turn or finishes a run.
  const prevRunningRef = useRef(false);
  const hydratedToolSigRef = useRef(false);
  const toolSigRef = useRef("");
  const transcriptMessages =
    composer.transcriptProps.transcript?.messages ?? view.transcriptProps.transcript?.messages;

  useEffect(() => {
    prevRunningRef.current = false;
    hydratedToolSigRef.current = false;
    toolSigRef.current = "";
  }, [workflowBot?.id]);

  useEffect(() => {
    const runningNow = composerRunning || view.transcriptProps.running;
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = runningNow;

    const snapshotReady = Boolean(workflowBot?.id && activeSnapshot?.botId === workflowBot.id);
    const recent = (transcriptMessages ?? []).slice(-6);
    const sigParts: string[] = [];
    for (const msg of recent) {
      if (msg.role !== "bot" || !Array.isArray(msg.blocks)) continue;
      for (const block of msg.blocks) {
        if (block.kind !== "steps") continue;
        for (const step of block.steps) {
          sigParts.push(`${msg.id}:${step.label}:${step.count}`);
        }
      }
    }
    const nextSig = sigParts.join("|");
    if (!hydratedToolSigRef.current) {
      if (snapshotReady) {
        hydratedToolSigRef.current = true;
        toolSigRef.current = nextSig;
      }
      return;
    }
    const stepProgressed = Boolean(nextSig && nextSig !== toolSigRef.current);
    if (nextSig) {
      toolSigRef.current = nextSig;
    }

    if (stepProgressed || (wasRunning && !runningNow)) {
      emitLoomWorkflowsChanged();
    }
  }, [
    activeSnapshot?.botId,
    composerRunning,
    transcriptMessages,
    view.transcriptProps.running,
    workflowBot?.id,
  ]);

  const hasMessages = (transcriptMessages?.length ?? 0) > 0;
  const userBubble = useMemo(
    () => (workflowBot ? chatUserBubbleColors(workflowBot.color, workflowBot.id) : undefined),
    [workflowBot?.color, workflowBot?.id],
  );

  const handleClearConversation = useCallback(async () => {
    if (!workflowBot || clearing || composerRunning) return;
    setClearing(true);
    try {
      await rpc.threads.clear({ botId: workflowBot.id });
      await refreshThread(workflowBot.id);
      toast.success(t`Cleared workflow conversation`);
    } catch (error: unknown) {
      toast.error(errorText(error, t`Failed to clear conversation`));
    } finally {
      setClearing(false);
    }
  }, [clearing, composerRunning, refreshThread, rpc, t, workflowBot]);

  const handleBotSaved = useCallback(
    (updated: Bot) => {
      // Remember explicit model pin when the user picks a concrete model in the workflow copilot;
      // clear pin when reset to follow default (modelProvider/modelId null).
      writeCopilotModelPinned(cacheKey, Boolean(updated.modelProvider && updated.modelId));
      copilotCacheBySpace.set(cacheKey, updated);
      setWorkflowBot(updated);
    },
    [cacheKey],
  );

  const floatingDrawer = (
    <>
      <div
        data-floating-drag-handle="true"
        title={
          floatingChatPlacement === "right"
            ? t`Drag header to move, double-click to reset position`
            : undefined
        }
        className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-white px-4 dark:border-border/70 dark:bg-card"
      >
        <div className="flex min-w-0 items-center gap-2">
          {workflowBot ? (
            <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-lg ring-1 ring-[#C7BEDB]/60">
              <BotAvatar
                avatarSet={workflowBot.avatarSet}
                color={workflowBot.color}
                identity={workflowBot.id}
                size={24}
                status={
                  waitingForReply
                    ? "waiting_input"
                    : composerRunning
                      ? "working"
                      : workflowBot.status
                }
              />
            </span>
          ) : (
            <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-foreground/8 text-foreground">
              <Workflow className="size-3.5" />
            </span>
          )}
          <span className="truncate text-body font-semibold text-foreground">
            {t`Workflow Copilot`}
          </span>
          {workflowScope?.workflow?.name ? (
            <span className="truncate text-label text-muted-foreground">
              · {workflowScope.workflow.name}
            </span>
          ) : null}
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium ${
              waitingForReply
                ? "bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                : "bg-[#F4F2F7] text-foreground dark:bg-muted"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                waitingForReply
                  ? "bg-amber-500"
                  : `bg-[#2E9E5B] ${composerRunning ? "animate-pulse" : ""}`
              }`}
            />
            <span>
              {waitingForReply
                ? t`Waiting for reply`
                : composerRunning
                  ? t`Replying…`
                  : t`Workflow canvas`}
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="workflow-chat-placement-toggle"
            onClick={() => {
              const next = floatingChatPlacement === "right" ? "bottom" : "right";
              setFloatingChatPlacement(next);
              drawerControllerRef.current?.setOpen(true);
            }}
            title={
              floatingChatPlacement === "right"
                ? t`Move chat to bottom center`
                : t`Dock chat to right floating panel`
            }
            aria-label={
              floatingChatPlacement === "right"
                ? t`Move chat to bottom center`
                : t`Dock chat to right floating panel`
            }
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground dark:hover:bg-muted"
          >
            {floatingChatPlacement === "right" ? (
              <PanelBottom className="size-3.5" />
            ) : (
              <PanelRight className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            data-testid="workflow-copilot-clear"
            onClick={() => void handleClearConversation()}
            disabled={!workflowBot || !hasMessages || clearing || composerRunning}
            title={t`Clear workflow conversation`}
            aria-label={t`Clear workflow conversation`}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground disabled:pointer-events-none disabled:opacity-35 dark:hover:bg-muted"
          >
            <Trash2 className="size-3.5" />
          </button>
          {floatingChatPlacement !== "right" ? (
            <button
              type="button"
              onClick={() => drawerControllerRef.current?.setOpen(false)}
              title={t`Collapse to input`}
              aria-label={t`Collapse to input`}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground dark:hover:bg-muted"
            >
              <ChevronDown className="size-4" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="rk-canvas-mini-transcript relative flex h-[var(--floating-drawer-height,340px)] min-h-0 shrink flex-col overflow-hidden bg-muted/35 dark:bg-muted/15">
        {copilotLoading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-body-sm text-muted-foreground">
            <Spinner className="size-4" />
            <span>{t`Preparing workflow copilot…`}</span>
          </div>
        ) : copilotError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
            <p className="text-body-sm text-destructive">{copilotError}</p>
            <button
              type="button"
              onClick={() => setCopilotRetryNonce((n) => n + 1)}
              className="rounded-full bg-foreground px-3 py-1 text-caption font-medium text-background transition-opacity hover:opacity-85"
            >
              {t`Retry`}
            </button>
          </div>
        ) : !hasMessages ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
            <span className="mb-1 flex size-9 items-center justify-center rounded-2xl border border-black/[0.06] bg-white text-foreground shadow-2xs dark:border-border dark:bg-card">
              <Workflow className="size-4" />
            </span>
            <p className="text-body-sm font-medium text-foreground">
              {t`Dedicated workflow conversation`}
            </p>
            <p className="max-w-[360px] text-caption text-muted-foreground">
              {t`Isolated from canvas chat. Describe a flow to create, inspect capabilities, optimize nodes, or run tests.`}
            </p>
          </div>
        ) : (
          <Transcript
            key={activeSnapshot?.threadId}
            meId={userId}
            scrollRef={transcriptScrollRef}
            scrollRequest={null}
            onScrollRequestHandled={() => undefined}
            {...view.transcriptProps}
            {...composer.transcriptProps}
            showToolActivity={showToolActivity}
            unreadAfterSeq={null}
            loadingOlder={false}
            userBubble={userBubble}
            onLoadOlder={() => undefined}
            onOpenBot={onOpenBot}
            onAnswer={composer.answerMessage}
            onReply={(message) => {
              composer.setReplyTarget(message);
              composer.setReplyQuote(null);
            }}
            onMarkUnread={() => undefined}
            onQuote={(message, text) => {
              composer.setReplyTarget(message);
              composer.setReplyQuote(text);
            }}
            onReact={composer.reactToMessage}
            onJumpToMessage={() => undefined}
            onOpenPeerMessages={() => undefined}
            onRefresh={async () => {
              if (workflowBot) await refreshThread(workflowBot.id);
            }}
            onBotChanged={refreshCopilotBot}
            onAddRoutine={onAddRoutine}
            voiceReady={false}
            speakingMessageId={null}
            callHoldsSpeaker={false}
            onSpeak={() => undefined}
            onOpenComputer={() => undefined}
            onReleaseComputer={async () => undefined}
            compactWorkflowReceipt
            rpc={rpc}
          />
        )}
      </div>
    </>
  );

  return (
    <FloatingCanvasDock
      floating
      dropZone={null}
      floatingDrawerEnabled
      placement={floatingChatPlacement}
      rightTopOffsetClass="top-6"
      floatingDrawerControllerRef={drawerControllerRef}
      floatingDrawer={floatingDrawer}
      floatingStatus={
        queuedMessages.length === 0 && (composerRunning || view.transcriptProps.running) ? (
          <ActiveBotGlyph
            bots={view.transcriptProps.workingBots}
            label={
              liveActivityLine(transcriptMessages ?? []) ??
              (view.transcriptProps.workingRoutine
                ? t`Running ${view.transcriptProps.workingRoutine}…`
                : t`Thinking…`)
            }
          />
        ) : null
      }
      composer={
        <ChatComposerArea
          composer={composer}
          inGroup={false}
          groupId={undefined}
          active={workflowBot}
          activeGroup={undefined}
          activeSnapshot={activeSnapshot}
          meId={userId}
          memberName={view.resolveMemberName}
          recordingSkill={false}
          running={composerRunning}
          waitingForReply={waitingForReply}
          enterToSend={enterToSend}
          modelPicker={composerModelPickerEnabled ? modelShortcuts.pickerProps : null}
          onBotSaved={handleBotSaved}
          phoneCallsEnabled={false}
          dictationTranscribe={dictationTranscribe}
          artifactTarget={view.artifactTarget}
          mentionTargets={mentionTargets}
          agentSkills={[]}
          onSlashOpen={() => undefined}
          openSettings={openSettings}
          openChatSettings={openChatSettings}
          setPanel={setPanel}
          setModelFocusRequest={setModelFocusRequest}
          loomAgentId={workflowBot?.id}
          workflowScope={workflowScope}
        />
      }
    />
  );
}
