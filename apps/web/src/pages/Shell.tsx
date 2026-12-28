import {
  emitLoomCanvasEvent,
  onLoomCanvasEvent,
  tagFileWithCanvasNode,
} from "@designpod/canvas-workbench";
import type { CanvasCardRef } from "@designpod/chat-ui/web";
import type { Bot, MessageAuthor } from "@designpod/contracts";
import { DEFAULT_NEW_BOT_AVATAR_SET } from "@designpod/contracts";
import { chatWoke, formatInlineSkillPrompt, liveActivityLine } from "@designpod/core";
import { bestEffort } from "@designpod/logging/best-effort";
import { BotAvatar, Button, toast } from "@designpod/ui-web";
import { useIsMobile } from "@designpod/ui-web/hooks/use-mobile";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Maximize2, PanelBottom, PanelRight, Plus } from "lucide-react";
import type { Ref, RefObject } from "react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useParams } from "react-router-dom";
import { ActiveBotGlyph } from "../components/ai/CollaborationMarker";
import { CallCard } from "../components/call/CallCard";
import { IncomingCall } from "../components/call/IncomingCall";
import { ComputerUpdateProgress } from "../components/computers/ComputerUpdateProgress";
import { SubagentDetailDialog } from "../components/messages/subagent/SubagentDetailDialog";
import { SubagentHeaderPill } from "../components/messages/subagent/SubagentHeaderPill";
import type { ThreadSubagentEntry } from "../components/messages/subagent/subagent-utils";
import { extractThreadSubagents } from "../components/messages/subagent/subagent-utils";
import { PageLoading } from "../components/PageLoading";
import { PageViewHost } from "../components/pages/PageViewHost";
import { HostConnectionBanner } from "../components/shell/HostConnectionBanner";
import { recordStarNudgeMilestone } from "../components/shell/star-nudge-state";
import { authClient } from "../lib/auth/auth";
import { toolActivityPreference } from "../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../lib/composer/composer-enter-to-send-pref";
import { useComposerQueue } from "../lib/composer/composer-queue";
import { connectMcpOauth } from "../lib/integrations/mcp-connect";
import {
  appendLibraryItemsToCanvas,
  appendNewsNotesToCanvas,
  extensionFromMime,
} from "../lib/loom/canvas-insert-helper";
import {
  createOdbLoomBackend,
  loomFigmaApi,
  loomInspirationApi,
  loomPersonalAssetsApi,
} from "../lib/loom/loom-api-client";
import { LoomCanvasNavigationProvider } from "../lib/loom/loom-canvas-navigation";
import type { LoomScreenshotConfig } from "../lib/loom/screenshot-settings";
import {
  captureScreenForOverlay,
  copyScreenshotDataUrl,
  dataUrlToPngFile,
  loadScreenshotConfig,
  matchesAccelerator,
  onScreenshotConfigChanged,
  readLocalScreenshotConfig,
} from "../lib/loom/screenshot-settings";
import { useChatCanvasSync } from "../lib/loom/use-chat-canvas-sync";
import { PagesProvider, usePagesForChat } from "../lib/pages/pages";
import { desktopBridge } from "../lib/platform/desktop";
import { usePreloadRecoveryState } from "../lib/platform/preload-recovery";
import { botsSidebarDensityPreference } from "../lib/preferences/bots-sidebar-density-pref";
import { chatPreferencesQuery, useChatPreferences } from "../lib/preferences/chat-preferences";
import { workspaceModePreference } from "../lib/preferences/workspace-mode-pref";
import { queryClient, spaceQueries } from "../lib/query/query";
import type { RpcClient } from "../lib/query/rpc";
import { createSpaceRpc, selectedSpaceId } from "../lib/query/rpc";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { InboundOriginProvider } from "../lib/routines/inbound-url";
import type { CreateBotDialogInput } from "./shell/bots/create-bot-dialog";
import { useTeaching } from "./shell/bots/use-teaching";
import type { FloatingChatPlacement, FloatingDrawerController } from "./shell/chat/chat-column";
import { ChatColumn, useFloatingChatPlacement } from "./shell/chat/chat-column";
import { useChatMenu } from "./shell/chat/chat-context-menu";
import type { WorkspaceMode } from "./shell/chat/chat-header";
import { ChatHeader } from "./shell/chat/chat-header";
import { Transcript } from "./shell/chat/transcript";
import { useChatRead } from "./shell/chat/use-chat-read";
import { useMessageActions } from "./shell/chat/use-message-actions";
import { useMessageJump } from "./shell/chat/use-message-jump";
import { useReadAloud } from "./shell/chat/use-read-aloud";
import { useThreadState } from "./shell/chat/use-thread-state";
import { useThreadSync } from "./shell/chat/use-thread-sync";
import { useTranscriptView } from "./shell/chat/use-transcript-view";
import type { CanvasDetailComposerScope } from "./shell/composer/chat-composer-area";
import { ChatComposerArea } from "./shell/composer/chat-composer-area";
import { useComposerActions } from "./shell/composer/use-composer-actions";
import { useComposerMentions } from "./shell/composer/use-composer-mentions";
import { useComposerModelShortcuts } from "./shell/composer/use-composer-model-shortcuts";
import type { WorkflowComposerScope } from "./shell/composer/workflow-focus-context";
import { ComputerOverlay } from "./shell/computers/computer-overlay";
import { ComputerPanel } from "./shell/computers/computer-panel";
import { useComputerControls, useComputerState } from "./shell/computers/use-computer";
import { HostComputerPrompt } from "./shell/host-computer-prompt";
import { KeyboardShortcutsDialog } from "./shell/keyboard-shortcuts-dialog";
import { LoomAgentDockOverlay } from "./shell/loom/LoomAgentDock";
import type { InspirationHubTab } from "./shell/loom/LoomInspirationView";
import type { ScreenshotActionKind } from "./shell/loom/LoomScreenshotOverlay";
import type { ScreenshotLibraryDraft } from "./shell/loom/LoomScreenshotSaveLibraryModal";
import type { GalleryChannel } from "./shell/loom/LoomWebInspirationView";
import { useLoomProjects } from "./shell/loom/use-loom-projects";
import { WorkflowFloatingChatDock } from "./shell/loom/WorkflowFloatingChatDock";
import { rightPanelStorageKey } from "./shell/right-panel-state";
import { ShellDialogs, useShellDialogs } from "./shell/shell-dialogs";
import {
  AppOverlays,
  PeerMessagesOverlayHost,
  preloadSettingsOverlay,
  SettingsOverlays,
} from "./shell/shell-overlays";
import { isApplePlatform } from "./shell/shell-shortcuts";
import type { ShellTopBarOwner } from "./shell/shell-topbar-context";
import { ShellTopBarProvider, ShellTrafficZone } from "./shell/shell-topbar-context";
import { ShellSidePanel } from "./shell/side-panel";

const loadLoomCanvasStage = () =>
  import("./shell/loom/LoomCanvasStage").then((m) => ({ default: m.LoomCanvasStage }));
const LoomCanvasStage = lazy(loadLoomCanvasStage);
const LoomFigmaImportModalView = lazy(() =>
  import("@designpod/canvas-host/canvas").then((m) => ({ default: m.LoomFigmaImportModalView })),
);
const LoomInspirationView = lazy(() =>
  import("./shell/loom/LoomInspirationView").then((m) => ({ default: m.LoomInspirationView })),
);
const LoomLibraryView = lazy(() =>
  import("./shell/loom/LoomLibraryView").then((m) => ({ default: m.LoomLibraryView })),
);
const LoomMarketplaceView = lazy(() =>
  import("./shell/loom/LoomMarketplaceView").then((m) => ({ default: m.LoomMarketplaceView })),
);
const LoomScheduleView = lazy(() =>
  import("./shell/loom/LoomScheduleView").then((m) => ({ default: m.LoomScheduleView })),
);
const LoomWorkflowsView = lazy(() =>
  import("./shell/loom/LoomWorkflowsView").then((m) => ({ default: m.LoomWorkflowsView })),
);
const LoomScreenshotOverlay = lazy(() =>
  import("./shell/loom/LoomScreenshotOverlay").then((m) => ({ default: m.LoomScreenshotOverlay })),
);
const LoomScreenshotSaveLibraryModal = lazy(() =>
  import("./shell/loom/LoomScreenshotSaveLibraryModal").then((m) => ({
    default: m.LoomScreenshotSaveLibraryModal,
  })),
);

import { ArchivedChats } from "./shell/sidebar/archived-chats";
import { ShellSidebar } from "./shell/sidebar/shell-sidebar";
import { BotsSidebarLayout } from "./shell/sidebar/sidebar-layout";
import { SidebarRoster } from "./shell/sidebar/sidebar-roster";
import { SnoozedChats } from "./shell/sidebar/snoozed-chats";
import { useChatSnooze } from "./shell/sidebar/use-chat-snooze";
import { useMobileSidebar } from "./shell/sidebar/use-mobile-sidebar";
import { useSidebarExpansion } from "./shell/sidebar/use-sidebar-expansion";
import { useSidebarScroll } from "./shell/sidebar/use-sidebar-scroll";
import { useSidebarSearch } from "./shell/sidebar/use-sidebar-search";
import { useSidebarView } from "./shell/sidebar/use-sidebar-view";
import { useSnoozeClock } from "./shell/sidebar/use-snooze-clock";
import {
  useRosterDrop,
  useSpaceBootstrap,
  useSpaceRoster,
  useSpaceRosterSeed,
} from "./shell/sidebar/use-space-roster";
import { WorkspacePageRail } from "./shell/sidebar/workspace-page-rail";
import { useSpaceEpoch } from "./shell/space-switch";
import { TimezonePrompt, withSavedTimezone } from "./shell/timezone-prompt";
import { useActiveChat } from "./shell/use-active-chat";
import { useBotCall } from "./shell/use-bot-call";
import { useBrowserNotifications } from "./shell/use-browser-notifications";
import { usePaletteActions } from "./shell/use-palette-actions";
import { useReportedUiLocale } from "./shell/use-reported-ui-locale";
import { useRightPanel, useRightPanelRestore } from "./shell/use-right-panel";
import { useShellNavigation } from "./shell/use-shell-navigation";
import { useShellReadyMarks } from "./shell/use-shell-ready-marks";
import { useShellSettings } from "./shell/use-shell-settings";
import { useShellShortcutActions } from "./shell/use-shell-shortcut-actions";
import { useShellStatus } from "./shell/use-shell-status";
import { useSpaceActions } from "./shell/use-space-actions";
import { useOpenSpaceChat } from "./shell/use-space-switch";

export function ShellPage() {
  // Reset the Space's shell while keeping the scroll position of the shared roster.
  const spaceEpoch = useSpaceEpoch();
  const sidebarScrollRef = useSidebarScroll();
  return <SpaceShell key={spaceEpoch} sidebarScrollRef={sidebarScrollRef} />;
}

function SpaceShell({ sidebarScrollRef }: { sidebarScrollRef: Ref<HTMLDivElement> }) {
  const { t } = useLingui();
  const { botId, groupId } = useParams();
  const [shellSpaceId] = useState(selectedSpaceId);
  const [rpc] = useState(() => createSpaceRpc(shellSpaceId));
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  // Held from the first render, so Cmd/Ctrl+N works before the sidebar has data.
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const { seed, startChat } = useSpaceRosterSeed(userId ?? null, shellSpaceId, botId, groupId);
  const {
    navigate,
    navigationRevision,
    overlayRevision,
    alive,
    searchParams,
    setSearchParams,
    searchParamsRef,
    redirectKeepingOverlay,
    overlay,
    setOverlay,
  } = useShellNavigation();
  const queries = spaceQueries(userId ?? null, shellSpaceId);
  const roster = useSpaceRoster({ rpc, seed, navigate, redirectKeepingOverlay });
  const {
    groups,
    setGroups,
    groupsRef,
    bots,
    setBots,
    botsRef,
    botSections,
    spaces,
    setSpaces,
    firstBotDue,
    archivedBots,
    archivedGroups,
    initialBotsLoaded,
    initialLoadFailed,
    bootstrapMe,
    setBootstrapMe,
    refreshBots,
  } = roster;
  const snoozeNow = useSnoozeClock([
    ...bots,
    ...groups,
    ...spaces.flatMap((space) => [...space.bots, ...space.groups]),
  ]);
  const snooze = useChatSnooze({
    rpc,
    openSpaceId: bootstrapMe?.spaceId,
    setBots,
    setGroups,
    setSpaces,
    refreshBots,
  });
  const { collapsedSidebarSections, toggleSidebarSection } = useSidebarExpansion(userId);
  const search = useSidebarSearch({ rpc, navigate });
  const { data: me } = useQuery({
    ...chatPreferencesQuery(queries, userId),
    placeholderData: bootstrapMe && bootstrapMe.userId === userId ? bootstrapMe : undefined,
  });
  const chatPreferences = useChatPreferences(me?.chatPreferences);
  const enterToSend = composerEnterToSendPreference.use();
  const showToolActivity = toolActivityPreference.use();
  const thread = useThreadState(chatPreferences.streamReplies);
  const { snapshot } = thread;
  const botsSidebarDensity = botsSidebarDensityPreference.use();
  const rightPanel = useRightPanel({ searchParams, setSearchParams });
  const { panel, setPanel, modelFocusRequest, setModelFocusRequest } = rightPanel;
  const workspaceMode = workspaceModePreference.use();
  const [inspirationOpen, setInspirationOpen] = useState(false);
  const [inspirationTab, setInspirationTab] = useState<InspirationHubTab | undefined>(undefined);
  const [inspirationGalleryChannel, setInspirationGalleryChannel] = useState<
    GalleryChannel | undefined
  >(undefined);
  const [figmaImportOpen, setFigmaImportOpen] = useState(false);
  const figmaEnsuredSpacesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!userId || !shellSpaceId) return;
    const ensureKey = `${userId}:${shellSpaceId}`;
    if (figmaEnsuredSpacesRef.current.has(ensureKey)) return;
    figmaEnsuredSpacesRef.current.add(ensureKey);
    void loomFigmaApi
      .ensureMcp()
      .then((result) => {
        if (result?.created) {
          void queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() });
        }
      })
      .catch(() => {
        figmaEnsuredSpacesRef.current.delete(ensureKey);
      });
  }, [queries, shellSpaceId, userId]);
  const handleListFigmaMcpServers = useCallback(async () => {
    await loomFigmaApi.ensureMcp().catch(() => undefined);
    const rows = await rpc.mcp.servers.list();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      command: row.command ?? "",
      args: [],
      url: row.endpoint ?? "",
      enabled: row.enabled,
      oauthStatus: row.oauthStatus,
      healthStatus: row.health.status,
    }));
  }, [rpc]);
  const handleConnectFigmaMcpServer = useCallback(
    async (serverId: string) => {
      const result = await connectMcpOauth(serverId, shellSpaceId);
      await queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() });
      if (result === "cancelled") {
        toast.info(t`Figma authorization cancelled. You can authorize again anytime.`);
      } else {
        toast.success(t`Figma official MCP connected`);
      }
    },
    [queries, shellSpaceId],
  );
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [canvasDetailTabOpen, setCanvasDetailTabOpen] = useState(false);
  const [canvasDetailScope, setCanvasDetailScope] = useState<CanvasDetailComposerScope | null>(
    null,
  );
  const floatingDrawerControllerRef = useRef<FloatingDrawerController | null>(null);
  const canvasTranscriptScrollRef = useRef<HTMLDivElement | null>(null);
  const [floatingChatPlacement, setFloatingChatPlacement] = useFloatingChatPlacement();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleInitialRoutineId, setScheduleInitialRoutineId] = useState<string | null>(null);
  const [scheduleInitialDraft, setScheduleInitialDraft] = useState<{
    name: string;
    prompt: string;
    botId?: string;
  } | null>(null);
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const [marketplaceTab, setMarketplaceTab] = useState<"apps" | "assistants" | "skills">("apps");
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const [workflowsInitialId, setWorkflowsInitialId] = useState<string | null>(null);
  const [workflowCopilotModel, setWorkflowCopilotModel] = useState<{
    modelProvider: string | null;
    modelId: string | null;
  } | null>(null);
  const [workflowComposerScope, setWorkflowComposerScope] = useState<WorkflowComposerScope | null>(
    null,
  );
  const [topbarSlotEl, setTopbarSlotEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (overlay) {
      setInspirationOpen(false);
      setLibraryOpen(false);
      setScheduleOpen(false);
      setMarketplaceOpen(false);
      setWorkflowsOpen(false);
    }
  }, [overlay]);
  const [canvasMounted, setCanvasMounted] = useState(() => workspaceMode === "canvas");
  const [inspirationMounted, setInspirationMounted] = useState(() => inspirationOpen);
  const [libraryMounted, setLibraryMounted] = useState(() => libraryOpen);
  useEffect(() => {
    if (workspaceMode === "canvas" && !canvasMounted) {
      setCanvasMounted(true);
    }
  }, [workspaceMode, canvasMounted]);
  useEffect(() => {
    if (inspirationOpen && !inspirationMounted) {
      setInspirationMounted(true);
    }
  }, [inspirationOpen, inspirationMounted]);
  useEffect(() => {
    if (libraryOpen && !libraryMounted) {
      setLibraryMounted(true);
    }
  }, [libraryOpen, libraryMounted]);
  const workspaceModeRef = useRef(workspaceMode);
  workspaceModeRef.current = workspaceMode;
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const lastPanelBeforeCanvasRef = useRef<typeof panel>(workspaceMode === "canvas" ? null : panel);
  useEffect(() => {
    if (workspaceMode === "canvas" && panel !== null) {
      lastPanelBeforeCanvasRef.current = panel;
      setPanel(null);
    }
  }, [workspaceMode, panel, setPanel]);
  const handleWorkspaceModeChange = useCallback(
    (nextMode: WorkspaceMode) => {
      if (nextMode === workspaceModeRef.current) {
        if (nextMode === "canvas") {
          emitLoomCanvasEvent("loom:canvas-focus-main");
        }
        return;
      }
      workspaceModePreference.set(nextMode);
      if (nextMode === "canvas") {
        setCanvasMounted(true);
        lastPanelBeforeCanvasRef.current = panelRef.current;
        if (panelRef.current !== null) {
          setPanel(null);
        }
      } else if (lastPanelBeforeCanvasRef.current !== panelRef.current) {
        setPanel(lastPanelBeforeCanvasRef.current);
      }
    },
    [setPanel],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLoomCanvasStage();
    }, 600);
    return () => window.clearTimeout(timer);
  }, []);
  const [peerConversation, setPeerConversation] = usePreloadRecoveryState<{
    peerBotId: string;
    peerBotName: string;
  } | null>("peerConversation", null);
  const {
    agentSkills,
    refreshAgentSkills,
    messagingEnabled: messagingSurfaceEnabled,
    messagingProviders,
    memoryProviderConfig,
    voiceStatus,
  } = useShellStatus(queries, Boolean(session.data?.user));
  const { call, callBot, openCall } = useBotCall({
    phoneCallsEnabled: Boolean(bootstrapMe?.phoneCallsEnabled),
    voiceStatus,
    openVoiceSettings: () => openSettings("voice"),
  });
  const { mobileSidebarOpen, setMobileSidebarOpen, swipeHandlers } = useMobileSidebar();
  const isMobileSidebar = useIsMobile();
  const [panelCoversChat, setPanelCoversChat] = useState(false);
  const [panelOverlays, setPanelOverlays] = useState(false);
  const pages = usePagesForChat();
  const sidebar = useSidebarView({
    userId,
    isMobile: isMobileSidebar,
    bootstrapMe,
    spaces,
    bots,
    groups,
    botSections,
    searchQuery: search.query,
    now: snoozeNow,
  });
  const { inGroup, routeChat, active, activeGroup, activeBotId, activeGroupId, userBubble } =
    useActiveChat({ botId, groupId, startChat, bots, groups, now: snoozeNow });
  const loomAgentId = activeGroup ? `group-${activeGroup.id}` : (active?.id ?? "default");
  const loom = useLoomProjects(loomAgentId, {
    spaceId: shellSpaceId || me?.spaceId,
    userId: userId ?? me?.userId,
  });
  useEffect(() => {
    if (workspaceMode !== "chat" || !canvasMounted) return;
    if (loom.projects.length === 0) {
      void loom.refreshProjects();
    }
  }, [workspaceMode, canvasMounted, loom.projects.length, loom.refreshProjects]);
  const [projectFocusDismissed, setProjectFocusDismissed] = useState(false);
  useEffect(() => {
    setProjectFocusDismissed(false);
  }, [loomAgentId, loom.activeProjectId]);
  const handleSelectLoomProject = useCallback(
    async (projectId: string) => {
      setProjectFocusDismissed(false);
      await loom.selectProject(projectId);
    },
    [loom],
  );
  const handleCreateLoomProject = useCallback(async () => {
    const created = await loom.createProject();
    if (created) {
      setProjectFocusDismissed(false);
    }
  }, [loom]);
  const [locateCardRequest, setLocateCardRequest] = useState<{
    projectId: string;
    cardId: string;
    nonce: number;
  } | null>(null);
  const handleOpenCanvasCard = useCallback(
    async (ref: CanvasCardRef) => {
      setCanvasMounted(true);
      floatingDrawerControllerRef.current?.setOpen(false);
      handleWorkspaceModeChange("canvas");
      if (ref.projectId && ref.projectId !== "active" && ref.projectId !== loom.activeProjectId) {
        await loom.selectProject(ref.projectId);
      }
      setLocateCardRequest({ projectId: ref.projectId, cardId: ref.cardId, nonce: Date.now() });
    },
    [handleWorkspaceModeChange, loom],
  );
  const selectBot = useCallback(
    (id: string) => {
      setMobileSidebarOpen(false);
      navigate(`/app/${id}`);
    },
    [navigate, setMobileSidebarOpen],
  );
  const computerState = useComputerState({ rpc, panel, activeId: active?.id, activeBotId });
  const { computerOpen, setComputerOpen, commitComputer } = computerState;
  useReportedUiLocale(rpc, bootstrapMe?.locale);
  const dialogs = useShellDialogs();
  const openSpaceChatRef = useRef<(spaceId: string, path: string) => void>(() => {});
  const rosterSignals = useSpaceBootstrap({
    roster,
    thread,
    commitComputer,
    userId,
    shellSpaceId,
    seed,
    startChat,
    botId,
    groupId,
    chat: groupId ? { groupId } : active ? { botId: active.id } : undefined,
    navigate,
    redirectKeepingOverlay,
    openSpaceChat: openSpaceChatRef,
  });
  const { notifyBrowserForEvent, flushPendingBrowserNotifications } = useBrowserNotifications(
    bots,
    botsRef,
    {
      rpc,
      activeBotId,
      activeGroupId,
      notificationSounds: me?.chatPreferences?.notificationSounds,
      openChat: (alert) => {
        setMobileSidebarOpen(false);
        navigate(alert.groupId ? `/app/g/${alert.groupId}` : `/app/${alert.botId}`);
      },
      meId: userId,
      groupsRef,
      roster: rosterSignals,
    },
  );
  const { speakingMessageId, speakMessage, callHoldsSpeaker } = useReadAloud({
    active,
    snapshot,
    callBotId: call?.botId,
    activeBotId,
    openVoiceSettings: () => openSettings("voice"),
  });
  const read = useChatRead({ rpc, active, groupId, activeGroup, setBots, setGroups });
  // A chat that wakes while it is open is already seen: read it, which ends the snooze.
  const openChatWoke = active
    ? chatWoke(active, snoozeNow)
    : activeGroup
      ? chatWoke(activeGroup, snoozeNow)
      : false;
  useEffect(() => {
    if (!openChatWoke) return;
    if (groupId) read.markGroupReadOnReply(groupId);
    else if (active) read.markBotReadIfVisible(active.id);
  }, [openChatWoke]);
  const {
    refreshThread,
    refreshGroupThread,
    refreshThreadRef,
    refreshGroupThreadRef,
    refreshActiveThread,
    loadOlder,
    loadingOlder,
    terminalRunReceipts,
  } = useThreadSync({
    rpc,
    queries,
    thread,
    computerState,
    seed,
    active,
    inGroup,
    groupId,
    activeGroup,
    activeBotId,
    activeGroupId,
    botsRef,
    searchParamsRef,
    refreshBots,
    notifyBrowserForEvent,
    markBotReadIfVisible: read.markBotReadIfVisible,
    markGroupReadOnReply: read.markGroupReadOnReply,
    meId: userId,
  });
  // Until this visit's read lands, a bot shows the skills it had last time.
  const activeTaughtSkills = !active
    ? []
    : thread.taughtSkillsBotId === active.id
      ? thread.taughtSkills
      : (queryClient.getQueryData(queries.skills.list.queryKey({ input: { botId: active.id } })) ??
        []);
  const recordingSkill = activeTaughtSkills.find((skill) => skill.status === "recording") ?? null;
  const modelShortcuts = useComposerModelShortcuts({
    botId: inGroup ? undefined : active?.id,
    enabled: chatPreferences.composerModelPicker && !recordingSkill,
  });
  const {
    chatPanelOpen,
    toggleChatPanel,
    focusComposer,
    registerQuoteShortcut,
    shortcutsOpen,
    setShortcutsOpen,
    findOpen,
    setFindOpen,
    findInputRef,
  } = useShellShortcutActions({
    botId,
    groupId,
    active,
    activeGroup,
    bots,
    botSections,
    snoozeNow,
    navigate,
    selectBot,
    setCommandPaletteOpen: dialogs.setCommandPaletteOpen,
    setCreateMenuOpen,
    setCreateGroupOpen: dialogs.setCreateGroupOpen,
    setOverlay,
    panel,
    setPanel,
    panelOverlays,
    computerOpen,
    isMobileSidebar,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    sidebarCollapsed: sidebar.collapsed,
    setSidebarCollapsed: sidebar.setCollapsedPref,
    openSidebarSearch: () => search.setSearchOpen(true),
    modelShortcuts,
    refreshThread,
  });
  const {
    settingsSpaceId,
    settingsSpace,
    openSettings,
    openSpaceSettings,
    openImportSetup,
    openAgentImport,
  } = useShellSettings({
    overlay,
    setOverlay,
    searchParams,
    setSearchParams,
    spaces,
    currentSpaceId: selectedSpaceId() ?? bootstrapMe?.spaceId ?? null,
    initialBotsLoaded,
    refreshActiveThread,
  });

  const openSpaceChat = useOpenSpaceChat({
    bootstrapSpaceId: bootstrapMe?.spaceId,
    userId,
    navigate,
    navigationRevision,
    overlayRevision,
    closeMobileSidebar: () => setMobileSidebarOpen(false),
    beginSpaceSwitch: roster.beginSpaceSwitch,
  });
  useLayoutEffect(() => {
    openSpaceChatRef.current = openSpaceChat;
  }, [openSpaceChat]);

  useEffect(() => {
    const idleWin = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof idleWin.requestIdleCallback === "function") {
      const id = idleWin.requestIdleCallback(() => preloadSettingsOverlay(), { timeout: 2000 });
      return () => idleWin.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => preloadSettingsOverlay(), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  const view = useTranscriptView({
    snapshot,
    inGroup,
    groupId,
    active,
    activeGroup,
    bots,
    archivedBots,
    meId: userId,
  });
  const { activeSnapshot, transcript, composerRunning, waitingForReply } = view;
  const prevRunningRef = useRef(composerRunning);
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = composerRunning;
    if (wasRunning && !composerRunning) {
      void loom.refreshProjects();
      if (!waitingForReply) {
        recordStarNudgeMilestone("chat_completed");
      }
    }
  }, [composerRunning, loom.refreshProjects, waitingForReply]);
  useEffect(() => {
    if (workspaceMode !== "chat" || panel !== "workspace") return;
    if (loom.projects.length === 0) {
      void loom.refreshProjects();
      return;
    }
    const timer = window.setTimeout(() => {
      void loom.refreshProjects();
    }, 240);
    return () => window.clearTimeout(timer);
  }, [workspaceMode, panel, loom.projects.length, loom.refreshProjects]);
  const { composerMentionTargets, footerLogos, setFooterLogos } = useComposerMentions({
    rpc,
    queries,
    bots,
    groups,
    inGroup,
    groupId,
    integrationsOpen: overlay?.kind === "integrations",
    initialBotsLoaded,
    loomAgentId,
    activeLoomProjectId: loom.activeProjectId,
  });
  // Not while the shell is leaving: a roster with nothing anywhere is on its way to onboarding,
  // and a reopened group chat is on its way to that group.
  const showNewBotPrompt =
    initialBotsLoaded &&
    bots.length === 0 &&
    !activeGroup &&
    !routeChat?.groupId &&
    (groups.length > 0 ||
      archivedBots.length > 0 ||
      archivedGroups.length > 0 ||
      spaces.some((space) => space.hasContent) ||
      // Someone who has chatted before, in a new organization: nothing is on its way to them.
      !firstBotDue);
  const shellReady =
    initialBotsLoaded &&
    (inGroup
      ? Boolean(activeGroup && activeSnapshot)
      : bots.length === 0 || Boolean(active && activeSnapshot));

  useShellReadyMarks({
    botsLoaded: initialBotsLoaded,
    active,
    snapshotBotId: snapshot?.botId,
    ready: shellReady,
  });

  const openScheduleRoutine = useCallback((routineId: string) => {
    setInspirationOpen(false);
    setLibraryOpen(false);
    setMarketplaceOpen(false);
    setWorkflowsOpen(false);
    setScheduleInitialRoutineId(routineId);
    setScheduleOpen(true);
  }, []);

  const addSkillRoutine = useCallback(
    (name: string, prompt: string) => {
      setInspirationOpen(false);
      setLibraryOpen(false);
      setMarketplaceOpen(false);
      setWorkflowsOpen(false);
      setScheduleInitialDraft({ name, prompt, botId: active?.id });
      setScheduleOpen(true);
    },
    [active?.id],
  );

  useEffect(() => {
    return onLoomCanvasEvent("loom:open-routine", (detail) => {
      if (detail?.routineId) {
        openScheduleRoutine(detail.routineId);
      }
    });
  }, [openScheduleRoutine]);

  const isChatViewVisible =
    workspaceMode === "chat" &&
    !libraryOpen &&
    !inspirationOpen &&
    !scheduleOpen &&
    !marketplaceOpen &&
    !workflowsOpen;

  const { scrollRequest, clearScrollRequest, jumpToReplyMessage } = useMessageJump({
    rpc,
    queries,
    thread,
    commitComputer,
    transcript,
    active,
    inGroup,
    groupId,
    activeBotId,
    activeGroupId,
    searchParams,
    setSearchParams,
    onOpenRoutine: openScheduleRoutine,
    isVisible: isChatViewVisible,
  });
  const computerControls = useComputerControls({
    rpc,
    state: computerState,
    panel,
    active,
    bots,
    botsRef,
    activeBotId,
    activeGroupId,
    runStatus: snapshot?.run?.status,
    sandboxProvider: bootstrapMe?.sandboxProvider,
    refreshThread,
    refreshGroupThread: (id) => refreshGroupThreadRef.current(id),
    onUpgrade: () => openSettings("billing"),
    onSendError: (message) => composer.setSendError(message),
  });
  const { computerBot, openComputer } = computerControls;
  const composer = useComposerActions({
    rpc,
    pageSession: pages.session,
    activeId: active?.id,
    inGroup,
    groupId,
    activeBotId,
    activeGroupId,
    botsRef,
    bootstrapMe,
    activeSnapshot,
    navigate,
    refreshBots,
    refreshThreadRef,
    refreshGroupThreadRef,
    updateSnapshot: thread.updateSnapshot,
    terminalRunReceipts,
    computerRef: computerState.computerRef,
    commitComputer,
    clearReadBoundary: read.clearReadBoundary,
    flushPendingBrowserNotifications,
  });
  const { sending, sendError, stopRun } = composer;

  function openChatSettings(kind: "bot" | "group", id: string) {
    const destKey =
      userId && bootstrapMe?.spaceId
        ? rightPanelStorageKey(userId, bootstrapMe.spaceId, kind, id)
        : null;
    rightPanel.openPanelInChat(destKey, kind === "bot" ? "settings" : "group-settings", () =>
      navigate(kind === "bot" ? `/app/${id}` : `/app/g/${id}`),
    );
  }

  useRightPanelRestore({
    rightPanel,
    userId,
    spaceId: bootstrapMe?.spaceId,
    inGroup,
    panelTarget: inGroup ? activeGroup?.id : active?.id,
    searchParams,
  });
  const rosterDrop = useRosterDrop({
    rpc,
    bots,
    reorderRosterBot: roster.reorderRosterBot,
    refreshBots,
    refreshGroupThread: (id) => refreshGroupThreadRef.current(id),
    activeGroupId,
    setSendError: composer.setSendError,
  });

  const openBot = useCallback((id: string) => navigate(`/app/${id}`), [navigate]);
  const { replyToMessage, quoteMessage, markMessageUnread } = useMessageActions({
    activeId: active?.id,
    groupId,
    setReplyTarget: composer.setReplyTarget,
    setReplyQuote: composer.setReplyQuote,
    focusComposer,
    quoteBlocked: computerOpen || mobileSidebarOpen || Boolean(isMobileSidebar && panel),
    markBotUnread: read.markBotUnread,
    markGroupUnreadFrom: read.markGroupUnreadFrom,
  });
  const openPeerMessages = useCallback(
    (peer: { peerBotId: string; peerBotName: string }) => {
      setPeerConversation(peer);
    },
    [setPeerConversation],
  );
  const { teachBusy, stopTeaching, refreshActiveTeaching } = useTeaching({
    rpc,
    queries,
    thread,
    activeBotId,
    refreshThreadRef,
    closeComputer: () => setComputerOpen(false),
  });

  const paletteActions = usePaletteActions({
    me: bootstrapMe,
    messagingEnabled: messagingSurfaceEnabled,
    onNewBot: () => dialogs.setCreateBotOpen(true),
    onNewGroup: () => dialogs.setCreateGroupOpen(true),
    onShortcuts: () => setShortcutsOpen(true),
    setOverlay,
    openSettings,
  });
  const { renameSpace, removeSpace, leftSpace } = useSpaceActions({
    rpc,
    alive,
    setSpaces,
    refreshBots,
    bootstrapMe,
    closePanel: () => setPanel(null),
  });

  function openCreatedBot(bot: Bot) {
    roster.addCreatedBot(bot);
    navigate(`/app/${bot.id}`);
    setPanel(null);
  }

  async function createBot(input: CreateBotDialogInput, client: RpcClient) {
    const isFirstBot = botsRef.current.length === 0;
    const bot = await client.bots.create({ ...input });
    openCreatedBot(bot);
    dialogs.setCreateBotOpen(false);
    await composer.startFocusPrompt(bot.id, isFirstBot);
    await bestEffort("refresh bots after creating one", refreshBots());
  }

  async function createGroup(input: { name: string; botIds: string[] }) {
    const group = await rpc.groups.create(input);
    setGroups((current) =>
      current.some((item) => item.id === group.id) ? current : [group, ...current],
    );
    navigate(`/app/g/${group.id}`);
    dialogs.setCreateGroupOpen(false);
    setPanel(null);
    await bestEffort("refresh bots after creating a group", refreshBots());
  }

  const chatMenu = useChatMenu({
    bots,
    groups,
    rpc,
    sections: botSections,
    spaceId: bootstrapMe?.spaceId,
    refreshBots,
    read,
    snooze,
    dialogs,
    openChatSettings,
    navigate,
  });
  const activeMessages = activeSnapshot?.messages ?? [];
  const activeThreadId = activeSnapshot?.threadId;
  const threadSubagents = useMemo(() => extractThreadSubagents(activeMessages), [activeMessages]);
  const [inspectedSubagentId, setInspectedSubagentId] = useState<string | null>(null);
  const inspectedSubagent = useMemo(
    () =>
      inspectedSubagentId
        ? (threadSubagents.find((entry) => entry.messageId === inspectedSubagentId) ?? null)
        : null,
    [inspectedSubagentId, threadSubagents],
  );
  const subagentTarget = useMemo(
    () =>
      inGroup && activeGroup ? { groupId: activeGroup.id } : active ? { botId: active.id } : null,
    [inGroup, activeGroup, active],
  );
  const handleStopSubagent = useCallback(
    async (entry: ThreadSubagentEntry) => {
      if (entry.messageId.startsWith("subagent:")) return;
      if (inGroup && activeGroup) {
        return rpc.threads.stopHelper({ groupId: activeGroup.id, messageId: entry.messageId });
      }
      const targetBotId = entry.botId ?? active?.id;
      if (!targetBotId) return;
      return rpc.threads.stopHelper({ botId: targetBotId, messageId: entry.messageId });
    },
    [inGroup, activeGroup, active?.id, rpc],
  );
  const activeChatKey = inGroup ? `group:${groupId}` : active?.id ? `bot:${active.id}` : undefined;
  const { items: activeQueuedMessages } = useComposerQueue(activeChatKey);
  const {
    unseenCanvasCount,
    locateChatArtifact,
    locatePendingAttachment,
    sendRichOutputToCanvas,
    restoreCanvasCard,
  } = useChatCanvasSync({
    agentId: activeGroup || active ? loomAgentId : undefined,
    projectId: loom.activeProjectId,
    artifactTarget: view.artifactTarget,
    messages: activeMessages,
    pendingAttachments: composer.activePendingAttachments,
    workspaceMode,
    onOpenCanvasCard: handleOpenCanvasCard,
  });

  const handleRetryCanvasCard = useCallback(
    async (target: CanvasCardRef & { title?: string | undefined; kind?: string | undefined }) => {
      const retryDetail = { cardId: target.cardId, handled: false };
      emitLoomCanvasEvent("loom:canvas-retry-card", retryDetail);
      if (retryDetail.handled) {
        toast.success(t`Regeneration submitted`);
        return;
      }
      const label = target.title?.trim() || target.cardId;
      const accepted = await composer.sendMessage(
        t`Regenerate canvas card "${label}" (node_id: ${target.cardId}) while preserving its original intent and updating the canvas.`,
        [],
        crypto.randomUUID(),
      );
      if (accepted) {
        toast.success(t`Regeneration request sent`);
      } else {
        toast.error(t`Chat is busy right now. Try again later.`);
      }
    },
    [composer, t],
  );

  const handleRestoreCanvasCard = useCallback(
    async (ref: CanvasCardRef): Promise<boolean> => {
      const ok = await restoreCanvasCard(ref.cardId);
      if (ok) {
        await handleOpenCanvasCard(ref);
        toast.success(t`Restored to canvas`);
      } else {
        toast.error(t`No restorable source file found for this card`);
      }
      return ok;
    },
    [handleOpenCanvasCard, restoreCanvasCard, t],
  );

  useEffect(() => {
    const offSendToChat = onLoomCanvasEvent("loom:canvas-send-selection-to-chat", () => {
      floatingDrawerControllerRef.current?.setOpen(true);
      window.setTimeout(() => focusComposer(), 60);
    });
    const offStageContext = onLoomCanvasEvent("loom:stage-composer-context", (detail) => {
      if (!detail?.openChat) return;
      handleWorkspaceModeChange("chat");
      window.setTimeout(() => focusComposer(), 60);
    });
    return () => {
      offSendToChat();
      offStageContext();
    };
  }, [focusComposer, handleWorkspaceModeChange]);

  const composerRef = useRef(composer);
  composerRef.current = composer;
  const loomRefreshProjectsRef = useRef(loom.refreshProjects);
  loomRefreshProjectsRef.current = loom.refreshProjects;
  const handleCanvasProjectsMutated = useCallback(() => {
    void loomRefreshProjectsRef.current();
  }, []);
  const handleCanvasSendMessage = useCallback(
    async (text: string, attachments?: File[]) => {
      const accepted = await composerRef.current.sendMessage(
        text,
        [],
        crypto.randomUUID(),
        undefined,
        attachments,
      );
      if (!accepted) {
        throw new Error(t`Chat is currently running or could not send command. Try again later.`);
      }
    },
    [t],
  );
  const handleCanvasStageAttachments = useCallback((files: readonly File[]) => {
    composerRef.current.onAttachmentPick(files);
  }, []);
  const handleCanvasSwitchToChat = useCallback(() => {
    handleWorkspaceModeChange("chat");
  }, [handleWorkspaceModeChange]);
  const handleOpenIntegrations = useCallback(() => {
    setOverlay({ kind: "integrations" });
  }, []);
  const handleOpenWorkflowsFromCanvas = useCallback((workflowId?: string) => {
    setWorkflowsInitialId(workflowId ?? null);
    setInspirationOpen(false);
    setLibraryOpen(false);
    setScheduleOpen(false);
    setMarketplaceOpen(false);
    setWorkflowsOpen(true);
  }, []);

  // Avoid re-rendering hidden LoomCanvasStage on every streaming token while in Chat mode.
  // Pending canvas text tasks still reconcile the moment streaming finishes or Canvas becomes active.
  const stableCanvasTranscriptRef = useRef(activeSnapshot?.messages ?? []);
  if (workspaceMode === "canvas" || !composerRunning) {
    const nextMessages = activeSnapshot?.messages;
    if (nextMessages && nextMessages !== stableCanvasTranscriptRef.current) {
      stableCanvasTranscriptRef.current = nextMessages;
    } else if (!nextMessages && stableCanvasTranscriptRef.current.length > 0) {
      stableCanvasTranscriptRef.current = [];
    }
  }
  const canvasTranscriptProp = stableCanvasTranscriptRef.current;

  const handleTranscriptCallBack = useMemo(
    () =>
      bootstrapMe?.phoneCallsEnabled && !inGroup && active ? () => callBot(active) : undefined,
    [active, bootstrapMe?.phoneCallsEnabled, callBot, inGroup],
  );

  const transcriptViewer = useMemo<MessageAuthor | undefined>(() => {
    const user = session.data?.user;
    if (!user?.id) return undefined;
    return {
      id: user.id,
      name: user.name || user.email || "",
      image: user.image ?? null,
    };
  }, [session.data?.user]);

  const renderSharedTranscript = (
    scrollRef: RefObject<HTMLDivElement | null>,
    options?: { showTimelineScrubber?: boolean },
  ) => (
    <Transcript
      key={activeSnapshot?.threadId}
      meId={userId}
      viewer={transcriptViewer}
      showOwnAuthor
      scrollRef={scrollRef}
      scrollRequest={scrollRequest}
      onScrollRequestHandled={clearScrollRequest}
      {...view.transcriptProps}
      {...composer.transcriptProps}
      markedUnreadMessageId={read.markedUnreadMessageId}
      showToolActivity={showToolActivity}
      unreadAfterSeq={read.unreadAfterSeq}
      loadingOlder={loadingOlder}
      userBubble={userBubble}
      onCallBack={handleTranscriptCallBack}
      onLoadOlder={loadOlder}
      onOpenBot={openBot}
      onAnswer={composer.answerMessage}
      onReply={replyToMessage}
      onMarkUnread={markMessageUnread}
      onQuote={quoteMessage}
      onQuoteShortcutChange={registerQuoteShortcut}
      onReact={composer.reactToMessage}
      onJumpToMessage={jumpToReplyMessage}
      onOpenPeerMessages={openPeerMessages}
      onRefresh={refreshActiveThread}
      onBotChanged={refreshBots}
      onAddRoutine={addSkillRoutine}
      voiceReady={Boolean(voiceStatus?.ready)}
      speakingMessageId={speakingMessageId}
      callHoldsSpeaker={callHoldsSpeaker}
      onSpeak={speakMessage}
      onOpenComputer={computerControls.onOpenComputer}
      onReleaseComputer={computerControls.onReleaseComputer}
      onOpenImportSetup={openImportSetup}
      onOpenAgentImport={openAgentImport}
      showTimelineScrubber={options?.showTimelineScrubber ?? false}
      isVisible={isChatViewVisible}
      onInspectSubagent={setInspectedSubagentId}
      rpc={rpc}
    />
  );

  const isBottomOnlyDetail =
    workspaceMode === "canvas" &&
    !canvasDetailTabOpen &&
    (canvasDetailScope?.kind === "webpage" ||
      canvasDetailScope?.kind === "presentation" ||
      canvasDetailScope?.kind === "reasoning");
  const isRightDockedDetail =
    workspaceMode === "canvas" && !canvasDetailTabOpen && canvasDetailScope?.kind === "timeline";
  const effectiveCanvasFloatingPlacement: FloatingChatPlacement = isRightDockedDetail
    ? "right"
    : isBottomOnlyDetail
      ? "bottom"
      : floatingChatPlacement;

  const canvasFloatingDrawer =
    workspaceMode === "canvas" && !canvasDetailTabOpen ? (
      <>
        <div
          data-floating-drag-handle={isRightDockedDetail ? undefined : "true"}
          title={
            effectiveCanvasFloatingPlacement === "right" && !isRightDockedDetail
              ? t`Drag header to move, double-click to reset position`
              : undefined
          }
          className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-white px-4 dark:border-border/70 dark:bg-card"
        >
          <div className="flex min-w-0 items-center gap-2">
            {active ? (
              <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-lg ring-1 ring-[#C7BEDB]/60">
                <BotAvatar
                  avatarSet={active.avatarSet}
                  color={active.color}
                  identity={active.id}
                  size={24}
                  status={active.status}
                />
              </span>
            ) : null}
            <span className="truncate text-body font-semibold text-foreground">
              {active?.name || activeGroup?.name || t`AI Bot`}
            </span>
            {canvasDetailScope?.scopeLabel || loom.activeProject?.title ? (
              <span
                title={canvasDetailScope?.scopeLabel || loom.activeProject?.title}
                className="max-w-[116px] truncate text-label text-muted-foreground"
              >
                · {canvasDetailScope?.scopeLabel || loom.activeProject?.title}
              </span>
            ) : null}
            {waitingForReply || composerRunning ? (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium ${
                  waitingForReply
                    ? "bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                    : "bg-[#F4F2F7] text-foreground dark:bg-muted"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    waitingForReply ? "bg-amber-500" : "animate-pulse bg-[#2E9E5B]"
                  }`}
                />
                <span>{waitingForReply ? t`Waiting for reply` : t`Replying…`}</span>
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <SubagentHeaderPill
              entries={threadSubagents}
              onSelectEntry={(entry) => setInspectedSubagentId(entry.messageId)}
              onStopEntry={handleStopSubagent}
              align="end"
            />
            {!isBottomOnlyDetail && !isRightDockedDetail ? (
              <button
                type="button"
                data-testid="canvas-chat-placement-toggle"
                onClick={() => {
                  const next = effectiveCanvasFloatingPlacement === "right" ? "bottom" : "right";
                  setFloatingChatPlacement(next);
                  floatingDrawerControllerRef.current?.setOpen(true);
                }}
                title={
                  effectiveCanvasFloatingPlacement === "right"
                    ? t`Move chat to bottom center`
                    : t`Dock chat to right floating panel`
                }
                aria-label={
                  effectiveCanvasFloatingPlacement === "right"
                    ? t`Move chat to bottom center`
                    : t`Dock chat to right floating panel`
                }
                className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground dark:hover:bg-muted"
              >
                {effectiveCanvasFloatingPlacement === "right" ? (
                  <PanelBottom className="size-3.5" />
                ) : (
                  <PanelRight className="size-3.5" />
                )}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                floatingDrawerControllerRef.current?.setOpen(false);
                handleWorkspaceModeChange("chat");
              }}
              title={t`Expand full chat`}
              aria-label={t`Expand full chat`}
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground dark:hover:bg-muted"
            >
              <Maximize2 className="size-3.5" />
            </button>
            {effectiveCanvasFloatingPlacement !== "right" ? (
              <button
                type="button"
                onClick={() => floatingDrawerControllerRef.current?.setOpen(false)}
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
          {renderSharedTranscript(canvasTranscriptScrollRef)}
        </div>
      </>
    ) : null;

  const workflowFloatingComposer = useMemo(
    () =>
      workflowsOpen ? (
        <WorkflowFloatingChatDock
          rpc={rpc}
          queries={queries}
          spaceId={shellSpaceId}
          userId={userId}
          bootstrapMe={bootstrapMe}
          sourceBotId={active?.id}
          workflowScope={workflowComposerScope}
          streamReplies={chatPreferences.streamReplies}
          enterToSend={enterToSend}
          showToolActivity={showToolActivity}
          composerModelPickerEnabled={chatPreferences.composerModelPicker}
          dictationTranscribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
          mentionTargets={composerMentionTargets}
          navigate={navigate}
          openSettings={openSettings}
          openChatSettings={openChatSettings}
          setPanel={setPanel}
          setModelFocusRequest={setModelFocusRequest}
          onOpenBot={openBot}
          onAddRoutine={addSkillRoutine}
          onBotModelChange={setWorkflowCopilotModel}
        />
      ) : null,
    [
      workflowsOpen,
      rpc,
      queries,
      shellSpaceId,
      userId,
      bootstrapMe,
      active?.id,
      workflowComposerScope,
      chatPreferences.streamReplies,
      enterToSend,
      showToolActivity,
      chatPreferences.composerModelPicker,
      voiceStatus,
      composerMentionTargets,
      navigate,
      openSettings,
      openChatSettings,
      setPanel,
      setModelFocusRequest,
      openBot,
      addSkillRoutine,
    ],
  );

  const workflowBots = useMemo(
    () =>
      bots.map((b) => ({
        id: b.id,
        name: b.name,
        model: b.modelId || b.modelProvider || null,
        color: b.color,
        avatarSet: b.avatarSet,
      })),
    [bots],
  );
  const handleConsumeInitialWorkflow = useCallback(() => {
    setWorkflowsInitialId(null);
  }, []);
  const handleOpenWorkflowCanvasCard = useCallback(
    (target: { projectId: string; cardId: string }) => {
      setWorkflowsOpen(false);
      void handleOpenCanvasCard(target);
    },
    [handleOpenCanvasCard],
  );
  const handleOpenWorkflowLibrary = useCallback(() => {
    setWorkflowsOpen(false);
    setLibraryOpen(true);
  }, []);
  const handleOpenWorkflowMessagingSettings = useCallback(() => {
    openSettings("messaging");
  }, [openSettings]);

  const [screenshotConfig, setScreenshotConfig] = useState<LoomScreenshotConfig>(() =>
    readLocalScreenshotConfig(),
  );
  const screenshotConfigRef = useRef(screenshotConfig);
  screenshotConfigRef.current = screenshotConfig;
  const [screenshotSession, setScreenshotSession] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [screenshotLibraryDraft, setScreenshotLibraryDraft] =
    useState<ScreenshotLibraryDraft | null>(null);

  const lastScreenshotTriggerRef = useRef(0);
  const handleScreenshotActionRef = useRef<
    | ((
        action: ScreenshotActionKind,
        rendered: { dataUrl: string; width: number; height: number },
      ) => Promise<void>)
    | null
  >(null);

  const openScreenshotResult = useCallback(
    (result: {
      ok: boolean;
      dataUrl?: string;
      width?: number;
      height?: number;
      error?: string;
    }) => {
      if (result.ok && result.dataUrl) {
        setScreenshotSession({
          dataUrl: result.dataUrl,
          width: result.width ?? window.innerWidth,
          height: result.height ?? window.innerHeight,
        });
      } else if (
        result.error &&
        result.error !== "已取消截图" &&
        result.error !== "Screenshot cancelled"
      ) {
        toast.error(result.error);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void loadScreenshotConfig().then((cfg) => {
      if (active) setScreenshotConfig(cfg);
    });
    const offChanged = onScreenshotConfigChanged((next) => setScreenshotConfig(next));
    const offCaptured = desktopBridge()?.screenshot?.onCaptured((result) => {
      if (!screenshotConfigRef.current.enabled) return;
      lastScreenshotTriggerRef.current = Date.now();
      openScreenshotResult(result);
    });
    const offAction = desktopBridge()?.screenshot?.onAction?.((payload) => {
      if (!payload?.action) return;
      if (payload.action === "copy") {
        toast.success(t`Copied screenshot to clipboard`);
        return;
      }
      if (!payload.dataUrl) return;
      void handleScreenshotActionRef.current?.(payload.action, {
        dataUrl: payload.dataUrl,
        width: payload.width,
        height: payload.height,
      });
    });
    return () => {
      active = false;
      offChanged();
      offCaptured?.();
      offAction?.();
    };
  }, [openScreenshotResult, t]);

  const triggerScreenshotCapture = useCallback(async () => {
    const now = Date.now();
    if (now - lastScreenshotTriggerRef.current < 450) return;
    lastScreenshotTriggerRef.current = now;
    const cfg = screenshotConfigRef.current;
    if (!cfg.enabled) {
      toast.info(t`Screenshot is disabled. Enable it in Settings → Screenshot.`);
      return;
    }
    const result = await captureScreenForOverlay({ hideWindow: cfg.hideWindowOnCapture });
    openScreenshotResult(result);
  }, [openScreenshotResult, t]);

  useEffect(() => {
    const onTriggerEvent = () => {
      void triggerScreenshotCapture();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const cfg = screenshotConfigRef.current;
      if (!cfg.enabled || !cfg.shortcut) return;
      if (matchesAccelerator(event, cfg.shortcut)) {
        event.preventDefault();
        void triggerScreenshotCapture();
      }
    };
    const offTrigger = onLoomCanvasEvent("loom:trigger-screenshot", () => onTriggerEvent());
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      offTrigger();
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [triggerScreenshotCapture]);

  const handleScreenshotAction = useCallback(
    async (
      action: ScreenshotActionKind,
      rendered: { dataUrl: string; width: number; height: number },
    ) => {
      const cfg = screenshotConfigRef.current;
      const base64 = rendered.dataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T.Z]/g, "")
        .slice(0, 14);
      const filename = `screenshot-${stamp}.png`;

      if (action === "copy") {
        const ok = await copyScreenshotDataUrl(rendered.dataUrl);
        setScreenshotSession(null);
        if (ok) toast.success(t`Copied screenshot to clipboard`);
        else toast.error(t`Failed to copy. Check clipboard permissions.`);
        return;
      }

      if (cfg.autoCopy) {
        void copyScreenshotDataUrl(rendered.dataUrl);
      }

      if (action === "send-to-ai") {
        const file = await dataUrlToPngFile(rendered.dataUrl, "screenshot");
        setScreenshotSession(null);
        setOverlay(null);
        setInspirationOpen(false);
        setLibraryOpen(false);
        setScheduleOpen(false);
        setMarketplaceOpen(false);
        setWorkflowsOpen(false);
        if (workspaceMode === "canvas") {
          floatingDrawerControllerRef.current?.setOpen(true);
        } else {
          handleWorkspaceModeChange("chat");
        }
        const attached = composer.onAttachmentPick([file]);
        if (!attached && !active && !inGroup && bots[0]) {
          openBot(bots[0].id);
          window.setTimeout(() => {
            composer.onAttachmentPick([file]);
            focusComposer();
          }, 120);
        } else {
          window.setTimeout(() => focusComposer(), 80);
        }
        toast.success(t`Screenshot added to composer`);
        return;
      }

      if (action === "save-to-library") {
        setScreenshotSession(null);
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        const ss = String(now.getSeconds()).padStart(2, "0");
        setScreenshotLibraryDraft({
          dataUrl: rendered.dataUrl,
          width: rendered.width,
          height: rendered.height,
          defaultName: t`Screenshot ${hh}:${mm}:${ss}`,
          autoAnalyze: cfg.autoAiSummary,
        });
        return;
      }

      if (action === "add-to-canvas") {
        setScreenshotSession(null);
        try {
          const relPath = `assets/${filename}`;
          const backend = createOdbLoomBackend({ getAgents: () => bots });
          await backend.writeFile({
            agentId: loomAgentId,
            path: relPath,
            base64,
          });
          setOverlay(null);
          setInspirationOpen(false);
          setLibraryOpen(false);
          setScheduleOpen(false);
          setMarketplaceOpen(false);
          setWorkflowsOpen(false);
          handleWorkspaceModeChange("canvas");
          window.setTimeout(() => {
            const stampHh = stamp.slice(8, 10);
            const stampMm = stamp.slice(10, 12);
            emitLoomCanvasEvent("loom:browser-spawn-image", {
              path: relPath,
              title: t`Screenshot ${stampHh}:${stampMm}`,
            });
          }, 120);
          toast.success(t`Screenshot added to canvas`);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t`Failed to add to canvas`);
        }
      }
    },
    [
      active,
      bots,
      composer,
      focusComposer,
      handleWorkspaceModeChange,
      inGroup,
      loomAgentId,
      openBot,
      setOverlay,
      t,
      workspaceMode,
    ],
  );
  handleScreenshotActionRef.current = handleScreenshotAction;

  const settingsOpen =
    overlay?.kind === "settings" && (settingsSpaceId === null || Boolean(settingsSpace));

  const activeTopBarOwner: ShellTopBarOwner = settingsOpen
    ? "settings"
    : inspirationOpen
      ? "inspiration"
      : libraryOpen
        ? "library"
        : scheduleOpen
          ? "schedule"
          : marketplaceOpen
            ? "marketplace"
            : workflowsOpen
              ? "workflows"
              : "chat";

  const shell = (
    <ShellTopBarProvider slotElement={topbarSlotEl} activeOwner={activeTopBarOwner}>
      <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background">
        {/* Ambient Ethereal Mist Glows behind frosted chrome */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <div
            style={{ backgroundColor: "rgba(199, 190, 219, 0.25)" }}
            className="absolute -top-24 left-1/4 size-96 rounded-full blur-3xl dark:opacity-40"
          />
          <div
            style={{ backgroundColor: "rgba(240, 182, 153, 0.20)" }}
            className="absolute right-1/5 bottom-0 size-96 rounded-full blur-3xl dark:opacity-40"
          />
        </div>

        {/* Unified 48px Full-Width macOS Titlebar (solid mist surface avoids full-width GPU backdrop resampling during canvas pan/zoom) */}
        <header
          data-testid="shell-topbar"
          className="app-drag relative z-40 flex h-12 w-full shrink-0 items-center border-b border-border/60 bg-card/98 pr-4"
        >
          <ShellTrafficZone />
          <div
            ref={setTopbarSlotEl}
            data-testid="shell-topbar-slot"
            className="flex min-w-0 flex-1 items-center justify-between gap-3 pl-2"
          />
        </header>

        {/* Main Workspace Row: Slim 56px Left Rail + Active Page */}
        <div className="relative z-10 flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <WorkspacePageRail
            overlay={overlay}
            setOverlay={setOverlay}
            panel={panel}
            setPanel={setPanel}
            inspirationOpen={inspirationOpen}
            onToggleInspiration={() => {
              setLibraryOpen(false);
              setScheduleOpen(false);
              setMarketplaceOpen(false);
              setWorkflowsOpen(false);
              setInspirationOpen((prev) => !prev);
            }}
            onCloseInspiration={() => setInspirationOpen(false)}
            libraryOpen={libraryOpen}
            onToggleLibrary={() => {
              setInspirationOpen(false);
              setScheduleOpen(false);
              setMarketplaceOpen(false);
              setWorkflowsOpen(false);
              setLibraryOpen((prev) => !prev);
            }}
            onCloseLibrary={() => setLibraryOpen(false)}
            scheduleOpen={scheduleOpen}
            onToggleSchedule={() => {
              setInspirationOpen(false);
              setLibraryOpen(false);
              setMarketplaceOpen(false);
              setWorkflowsOpen(false);
              setScheduleOpen((prev) => !prev);
            }}
            onCloseSchedule={() => setScheduleOpen(false)}
            marketplaceOpen={marketplaceOpen}
            onToggleMarketplace={() => {
              setInspirationOpen(false);
              setLibraryOpen(false);
              setScheduleOpen(false);
              setWorkflowsOpen(false);
              setMarketplaceTab("apps");
              setMarketplaceOpen((prev) => !prev);
            }}
            onCloseMarketplace={() => setMarketplaceOpen(false)}
            workflowsOpen={workflowsOpen}
            onToggleWorkflows={() => {
              setInspirationOpen(false);
              setLibraryOpen(false);
              setScheduleOpen(false);
              setMarketplaceOpen(false);
              setWorkflowsOpen((prev) => !prev);
            }}
            onCloseWorkflows={() => setWorkflowsOpen(false)}
            activityMode={search.activityMode}
            toggleActivityMode={search.toggleActivityMode}
            bots={bots}
            activeBot={active}
            onBotSaved={(updated) =>
              setBots((current) => current.map((bot) => (bot.id === updated.id ? updated : bot)))
            }
            user={session.data?.user}
            navLinks={desktopBridge() ? [] : (bootstrapMe?.navLinks ?? [])}
            navigate={navigate}
            openSettings={openSettings}
            openIntegrations={() => setOverlay({ kind: "integrations" })}
            openSkills={() => {
              setOverlay(null);
              setLibraryOpen(false);
              setScheduleOpen(false);
              setMarketplaceOpen(false);
              setWorkflowsOpen(false);
              setInspirationTab("skills");
              setInspirationOpen(true);
            }}
            openAgentImport={() => setOverlay({ kind: "import" })}
            openSpaceChat={openSpaceChat}
            composerRunning={composerRunning}
          />
          <div className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
            {settingsOpen ? (
              <div className="absolute inset-0 z-30 flex min-h-0 min-w-0 overflow-hidden bg-background">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-gradient-to-br from-background via-secondary/50 to-background dark:via-background"
                >
                  <div
                    style={{ backgroundColor: "rgba(199, 190, 219, 0.22)" }}
                    className="absolute -top-24 right-1/4 size-[420px] rounded-full blur-3xl dark:opacity-45"
                  />
                  <div
                    style={{ backgroundColor: "rgba(240, 182, 153, 0.18)" }}
                    className="absolute right-10 bottom-0 size-[340px] rounded-full blur-3xl dark:opacity-45"
                  />
                </div>
                <Suspense fallback={null}>
                  <SettingsOverlays
                    rpc={rpc}
                    queries={queries}
                    overlay={overlay}
                    setOverlay={setOverlay}
                    settingsSpace={settingsSpace}
                    showSettings={settingsSpaceId === null || Boolean(settingsSpace)}
                    spaces={spaces}
                    renameSpace={renameSpace}
                    removeSpace={removeSpace}
                    leftSpace={leftSpace}
                    refreshSpaces={() => refreshBots()}
                    alive={alive}
                    user={session.data?.user}
                    refetchSession={() => session.refetch({ query: { disableCookieCache: true } })}
                    bootstrapMe={bootstrapMe}
                    setBootstrapMe={setBootstrapMe}
                    messagingEnabled={messagingSurfaceEnabled}
                    memoryConfig={memoryProviderConfig}
                    openNewSpace={() => dialogs.setNewSpaceOpen(true)}
                    onOpenBot={(bot) => {
                      openCreatedBot(bot);
                      void bestEffort("refresh bots after opening one", refreshBots());
                    }}
                  />
                </Suspense>
              </div>
            ) : null}
            {inspirationMounted ? (
              <div className={inspirationOpen ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
                <Suspense fallback={<div className="flex min-h-0 min-w-0 flex-1" />}>
                  <LoomInspirationView
                    active={inspirationOpen}
                    initialTab={inspirationTab}
                    initialGalleryChannel={inspirationGalleryChannel}
                    marketplaceProps={{
                      activeBotId: active?.id,
                      bots,
                      onConnectedAppsChange: setFooterLogos,
                      onOpenCustomMcp: (add?: boolean) =>
                        setOverlay(add ? { kind: "mcp", add: true } : { kind: "mcp" }),
                      onCreateSkillWithAi: () => {
                        setInspirationOpen(false);
                        handleWorkspaceModeChange("chat");
                        refreshAgentSkills();
                        window.setTimeout(() => {
                          emitLoomCanvasEvent("loom:select-composer-skill", {
                            skillName: "DesignPod Skill Creator",
                            description:
                              "Create or refine reusable custom skills and save them to the DesignPod skill library",
                          });
                          focusComposer();
                        }, 60);
                        toast.success(t`Switched to chat with "DesignPod Skill Creator" selected`);
                      },
                      onEditSkillWithAi: (skill) => {
                        setInspirationOpen(false);
                        handleWorkspaceModeChange("chat");
                        refreshAgentSkills();
                        window.setTimeout(() => {
                          emitLoomCanvasEvent("loom:select-composer-skill", {
                            skillName: "DesignPod Skill Creator",
                            description:
                              "Create or refine reusable custom skills and save them to the DesignPod skill library",
                          });
                          emitLoomCanvasEvent("loom:stage-composer-context", {
                            id: `skill-edit:${skill.name}`,
                            kind: "canvas",
                            label: t`Edit skill · ${skill.name.slice(0, 20)}`,
                            hiddenContext: t`First call ${`skill_read({ name: "${skill.name}" })`} to read the current skill content, then call skill_update to modify and save per my request. Current description: ${skill.description || t`None`}`,
                          });
                          focusComposer();
                        }, 60);
                        toast.success(
                          t`Selected "DesignPod Skill Creator" with skill "${skill.name}" attached`,
                        );
                      },
                      onCreateBot: () => dialogs.setCreateBotOpen(true),
                      onOpenBot: (bot) => {
                        setInspirationOpen(false);
                        openCreatedBot(bot);
                      },
                      onUseSkill: (payload) => {
                        setInspirationOpen(false);
                        handleWorkspaceModeChange("chat");
                        refreshAgentSkills();
                        window.setTimeout(() => {
                          if (payload.installed) {
                            emitLoomCanvasEvent("loom:select-composer-skill", {
                              skillName: payload.name,
                              description: payload.description,
                            });
                            if (payload.prompt) {
                              emitLoomCanvasEvent("loom:stage-composer-context", {
                                id: `skill-prompt:${payload.name}`,
                                kind: "canvas",
                                label: t`Example · ${payload.title.slice(0, 18)}`,
                                hiddenContext: t`Reference direction: ${payload.prompt}`,
                                suggestedInput: payload.prompt,
                              });
                            }
                          } else {
                            emitLoomCanvasEvent("loom:stage-composer-context", {
                              id: `skill-use:${payload.name}`,
                              kind: "canvas",
                              label: t`Skill · ${payload.title.slice(0, 20)}`,
                              hiddenContext: formatInlineSkillPrompt(payload),
                              ...(payload.prompt ? { suggestedInput: payload.prompt } : {}),
                            });
                          }
                          focusComposer();
                        }, 60);
                        toast.success(t`Loaded skill "${payload.title}" into chat`);
                      },
                    }}
                    onRemix={async (payload) => {
                      let attachedFile: File | null = null;
                      let stagedPath: string | null = null;
                      try {
                        const added = await loomInspirationApi.addToCanvas({
                          agentId: loomAgentId,
                          projectId: loom.activeProjectId,
                          url: payload.originalUrl,
                          fallbackUrl: payload.thumbnailRawUrl,
                          itemId: payload.itemId,
                          itemType: payload.itemType,
                          title: payload.title,
                          prompt: payload.prompt,
                          source: payload.sourceLabel,
                        });
                        stagedPath = added.relPath ?? null;
                        emitLoomCanvasEvent("loom:canvas-refresh-now");
                        recordStarNudgeMilestone("inspiration_added");
                        if (added.src) {
                          const ext = extensionFromMime(added.contentType ?? "image/webp");
                          const filename = `inspiration-ref-${Date.now()}.${ext}`;
                          const blobRes = await fetch(added.src, { credentials: "include" });
                          if (blobRes.ok) {
                            const blob = await blobRes.blob();
                            attachedFile = tagFileWithCanvasNode(
                              new File([blob], filename, {
                                type: added.contentType || blob.type || "image/webp",
                              }),
                              added.cardId,
                            );
                          }
                        }
                      } catch {
                        // Continue with text-only draft if reference image fetch fails
                      }
                      setInspirationOpen(false);
                      handleWorkspaceModeChange("chat");
                      if (attachedFile) {
                        composer.onAttachmentPick([attachedFile]);
                      }
                      const hiddenDetails = [
                        `参考灵感「${payload.title}」（来源：${payload.sourceLabel}${payload.aspect ? `，比例：${payload.aspect}` : ""}）`,
                        stagedPath ? `工作区参考图路径：${stagedPath}` : "",
                        payload.prompt ? `原始提示词：${payload.prompt}` : "",
                      ]
                        .filter(Boolean)
                        .join("\n");
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: `inspiration:${payload.itemId || payload.title}`,
                        kind: "canvas",
                        label: t`Inspiration · ${payload.title.slice(0, 24)}`,
                        hiddenContext: hiddenDetails,
                      });
                      window.setTimeout(() => focusComposer(), 60);
                      toast.success(t`Added to canvas and attached to composer`);
                    }}
                    onSaveToLibrary={async (payload) => {
                      const imgData = await loomInspirationApi.fetchOriginalImage({
                        url: payload.originalUrl,
                        itemId: payload.itemId,
                        itemType: payload.itemType,
                      });
                      const ext = extensionFromMime(imgData.contentType);
                      const created = await loomPersonalAssetsApi.create({
                        name: payload.title.slice(0, 60) || t`Inspiration image`,
                        kind: "image",
                        description: payload.description || payload.prompt || undefined,
                        style: payload.style,
                        usage: payload.purpose,
                        tags: payload.tags,
                        ...(payload.rating ? { rating: payload.rating } : {}),
                        ...(payload.spaceId ? { spaceId: payload.spaceId } : {}),
                        base64: imgData.base64,
                        mime: imgData.contentType,
                        filename: `inspiration-${Date.now()}.${ext}`,
                        source: { url: payload.originalUrl },
                        skipAutoAnalyze: true,
                      });
                      if (payload.prompt?.trim()) {
                        await loomPersonalAssetsApi
                          .patch(created.id, {
                            prompt: {
                              text: payload.prompt.trim(),
                              versionId: created.versions[0]?.id ?? "v1",
                              generatedAt: Date.now(),
                            },
                          })
                          .catch(() => undefined);
                      }
                      toast.success(t`Saved to personal assets`);
                    }}
                    onAddToCanvas={async (payload) => {
                      const added = await loomInspirationApi.addToCanvas({
                        agentId: loomAgentId,
                        projectId: loom.activeProjectId,
                        url: payload.originalUrl,
                        fallbackUrl: payload.thumbnailRawUrl,
                        cardKind: payload.cardKind,
                        browserUrl: payload.browserUrl,
                        itemId: payload.itemId,
                        itemType: payload.itemType,
                        title: payload.title,
                        prompt: payload.prompt,
                        source: payload.sourceLabel,
                      });
                      setInspirationOpen(false);
                      await handleOpenCanvasCard({
                        projectId: loom.activeProjectId || "active",
                        cardId: added.cardId,
                      });
                      emitLoomCanvasEvent("loom:canvas-refresh-now");
                      if (added.cardKind === "browser") {
                        toast.success(t`Added browser card to canvas`);
                      } else if (payload.cardKind === "image") {
                        toast.success(t`Added image reference card to canvas`);
                      } else {
                        toast.success(t`Added to canvas with prompt prefilled`);
                      }
                    }}
                    onUseDesignSystem={(asset) => {
                      setInspirationOpen(false);
                      handleWorkspaceModeChange("chat");
                      window.setTimeout(() => {
                        emitLoomCanvasEvent("loom:stage-composer-context", {
                          id: `design-system:${asset.id}`,
                          kind: "canvas",
                          label: t`Design Spec · ${asset.name.slice(0, 24)}`,
                          hiddenContext: `[引用官方设计规范：name: ${asset.name}, design_system_id: ${asset.id}${asset.description ? `, summary: ${asset.description}` : ""}（调用 loom_webpage / loom_slides 时直接绑定 design_system_id="${asset.id}"，或调用 loom_inspiration(action="get_design_system", asset_id="${asset.id}") 读取完整 DESIGN.md）]`,
                        });
                        focusComposer();
                      }, 60);
                      toast.success(t`Attached design system "${asset.name}" to chat`);
                    }}
                    onUseMotion={(motion) => {
                      setInspirationOpen(false);
                      handleWorkspaceModeChange("chat");
                      window.setTimeout(() => {
                        emitLoomCanvasEvent("loom:stage-composer-context", {
                          id: `motion:${motion.id}`,
                          kind: "canvas",
                          label: t`Motion · ${motion.name.slice(0, 24)}`,
                          hiddenContext: `[Motion inspiration reference: name="${motion.name}", motion_id="${motion.id}"${motion.summary ? `, summary="${motion.summary}"` : ""}. Call loom_inspiration({ action: "get_motion", item_id: "${motion.id}" }) to load the lossless HTML/CSS/JS template and bind it cleanly to the active DESIGN.md tokens.]`,
                        });
                        focusComposer();
                      }, 60);
                      toast.success(t`Attached motion "${motion.name}" to chat`);
                    }}
                    onChatAboutReportItem={(payload) => {
                      setInspirationOpen(false);
                      handleWorkspaceModeChange("chat");
                      let chipLabel: string;
                      let hiddenContext: string;
                      if (
                        payload.mode === "topic-summary" &&
                        payload.items &&
                        payload.items.length > 1
                      ) {
                        const listLines = payload.items
                          .map((item, idx) =>
                            [
                              `${idx + 1}. ${item.title}（来源：${item.source}）`,
                              item.summary ? `   摘要：${item.summary}` : "",
                              item.href ? `   原文：${item.href}` : "",
                            ]
                              .filter(Boolean)
                              .join("\n"),
                          )
                          .join("\n\n");
                        chipLabel = t`Topic digest · ${payload.items.length}`;
                        hiddenContext = `参考以下 ${payload.items.length} 条行业资讯：\n\n${listLines}`;
                      } else {
                        const kindLabel =
                          payload.kind === "ai" ? t`AI & model news` : t`Design & creative news`;
                        const metaLines = [
                          `- 标题：${payload.headline}`,
                          payload.source ? `- 来源：${payload.source}` : "",
                          payload.href ? `- 原文链接：${payload.href}` : "",
                          payload.summary ? `- 摘要：${payload.summary}` : "",
                        ].filter(Boolean);
                        const headlineOrKind = (payload.headline || kindLabel).slice(0, 24);
                        chipLabel = t`News · ${headlineOrKind}`;
                        hiddenContext = `参考这篇来自「${kindLabel}」的报道：\n\n${metaLines.join("\n")}`;
                      }
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: `news:${chipLabel}`,
                        kind: "canvas",
                        label: chipLabel,
                        hiddenContext,
                      });
                      window.setTimeout(() => focusComposer(), 60);
                      toast.success(t`Added news reference to composer`);
                    }}
                    onAddNewsToCanvas={async (items) => {
                      const { cardIds } = await appendNewsNotesToCanvas({
                        agentId: loomAgentId,
                        projectId: loom.activeProjectId,
                        items: items.map((item) => ({
                          title: item.title,
                          summary: item.summary,
                          source: item.source,
                          href: item.href,
                          category: item.category,
                          timeLabel: item.timeLabel,
                        })),
                      });
                      setInspirationOpen(false);
                      if (cardIds[0]) {
                        await handleOpenCanvasCard({
                          projectId: loom.activeProjectId || "active",
                          cardId: cardIds[0],
                        });
                      }
                      emitLoomCanvasEvent("loom:canvas-refresh-now");
                      toast.success(
                        items.length > 1
                          ? t`Added ${items.length} news notes to canvas`
                          : t`Added news note to canvas`,
                      );
                    }}
                    onSaveNewsToLibrary={async (items) => {
                      const encoder = new TextEncoder();
                      for (const item of items) {
                        const md = [
                          `# ${item.title}`,
                          `> ${t`Source:`} ${item.source}${item.timeLabel ? ` · ${item.timeLabel}` : ""}`,
                          item.summary || "",
                          item.href ? `${t`Original link:`} ${item.href}` : "",
                        ]
                          .filter(Boolean)
                          .join("\n\n");
                        const bytes = encoder.encode(md);
                        let binary = "";
                        const chunk = 0x8000;
                        for (let i = 0; i < bytes.length; i += chunk) {
                          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
                        }
                        await loomPersonalAssetsApi.create({
                          name: item.title.slice(0, 60) || t`Industry news note`,
                          kind: "text",
                          description: item.summary.slice(0, 240) || t`News from ${item.source}`,
                          usage: item.category === "ai" ? t`AI news` : t`Design news`,
                          tags: [
                            item.category === "ai" ? t`AI news` : t`Design news`,
                            item.source,
                            ...(item.kicker ? [item.kicker] : []),
                          ].filter(Boolean),
                          base64: btoa(binary),
                          mime: "text/markdown",
                          filename: `news-${Date.now()}-${Math.random().toString(36).slice(2, 5)}.md`,
                          ...(item.href ? { source: { url: item.href } } : {}),
                          skipAutoAnalyze: true,
                        });
                      }
                      toast.success(
                        items.length > 1
                          ? t`Saved ${items.length} news notes to library`
                          : t`Saved to personal library`,
                      );
                    }}
                  />
                </Suspense>
              </div>
            ) : null}
            {libraryMounted ? (
              <div className={libraryOpen ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
                <Suspense fallback={<div className="flex min-h-0 min-w-0 flex-1" />}>
                  <LoomLibraryView
                    active={libraryOpen}
                    bots={bots}
                    onBrowseDesignSystemMarket={() => {
                      setLibraryOpen(false);
                      setInspirationTab("gallery");
                      setInspirationGalleryChannel("design-system");
                      setInspirationOpen(true);
                    }}
                    onUseDesignSystem={(asset) => {
                      setLibraryOpen(false);
                      handleWorkspaceModeChange("chat");
                      window.setTimeout(() => {
                        emitLoomCanvasEvent("loom:stage-composer-context", {
                          id: `design-system:${asset.id}`,
                          kind: "canvas",
                          label: t`Design Spec · ${asset.name.slice(0, 24)}`,
                          hiddenContext: `[引用个人资产库设计规范：name: ${asset.name}, design_system_id: ${asset.id}${asset.description ? `, summary: ${asset.description}` : ""}（调用 loom_webpage / loom_slides 时直接绑定 design_system_id="${asset.id}"，或调用 loom_library(action="get_design_system", asset_id="${asset.id}") 读取完整 DESIGN.md）]`,
                        });
                        focusComposer();
                      }, 60);
                      toast.success(t`Attached design system "${asset.name}" to chat`);
                    }}
                    onUseInChat={async (selected) => {
                      setLibraryOpen(false);
                      handleWorkspaceModeChange("chat");
                      const filesToAttach: File[] = [];
                      const unattachedItems: Array<{
                        id: string;
                        name: string;
                        extLabel: string;
                        description: string;
                        stagedPath?: string;
                      }> = [];

                      for (const item of selected) {
                        let stagedPath: string | undefined;
                        let attached = false;
                        if (item.sourceType === "personal") {
                          try {
                            const used = await loomPersonalAssetsApi.useInWorkspace({
                              assetId: item.id,
                              agentId: loomAgentId,
                            });
                            stagedPath = used.file.path;
                          } catch {
                            // Workspace staging is best-effort; still attach the binary file below.
                          }
                          if (item.previewUrl) {
                            try {
                              const resp = await fetch(item.previewUrl, { credentials: "include" });
                              if (resp.ok) {
                                const blob = await resp.blob();
                                filesToAttach.push(
                                  new File([blob], item.name, {
                                    type: item.mimeType || blob.type || "application/octet-stream",
                                  }),
                                );
                                attached = true;
                              }
                            } catch {
                              // Ignore fetch error for individual attachment
                            }
                          }
                        }
                        if (!attached) {
                          unattachedItems.push({
                            id: item.id,
                            name: item.name,
                            extLabel: item.extLabel,
                            description: item.description,
                            stagedPath,
                          });
                        }
                      }

                      if (filesToAttach.length > 0) {
                        composer.onAttachmentPick(filesToAttach);
                      }
                      for (const item of unattachedItems) {
                        const contextLines = [
                          `引用资料库文件：${item.name} [${item.extLabel}]`,
                          item.description ? `说明：${item.description}` : "",
                          item.stagedPath ? `工作区路径：${item.stagedPath}` : "",
                        ].filter(Boolean);
                        emitLoomCanvasEvent("loom:stage-composer-context", {
                          id: `library:${item.id}`,
                          kind: "file",
                          label: item.name,
                          hiddenContext: contextLines.join("\n"),
                        });
                      }
                      focusComposer();
                      toast.success(
                        filesToAttach.length > 0
                          ? t`Added ${filesToAttach.length} library items to composer`
                          : t`Added library references to composer`,
                      );
                    }}
                    onAddToCanvas={async (selected) => {
                      await appendLibraryItemsToCanvas({
                        agentId: loomAgentId,
                        projectId: loom.activeProjectId,
                        items: selected,
                      });
                      void loom.refreshProjects();
                    }}
                  />
                </Suspense>
              </div>
            ) : null}
            {scheduleOpen ? (
              <Suspense fallback={<div className="flex min-h-0 min-w-0 flex-1" />}>
                <LoomScheduleView
                  bots={bots}
                  groups={groups}
                  rpc={rpc}
                  viewerTimezone={bootstrapMe?.timezone}
                  activeBotId={active?.id}
                  messageProviders={messagingProviders}
                  inboundOrigin={bootstrapMe?.inboundOrigin}
                  initialRoutineId={scheduleInitialRoutineId}
                  onConsumeInitialRoutine={() => setScheduleInitialRoutineId(null)}
                  initialDraft={scheduleInitialDraft}
                  onConsumeInitialDraft={() => setScheduleInitialDraft(null)}
                  onOpenBotChat={(targetBotId, messageId) => {
                    setScheduleOpen(false);
                    navigate(
                      messageId
                        ? `/app/${encodeURIComponent(targetBotId)}?m=${encodeURIComponent(messageId)}`
                        : `/app/${encodeURIComponent(targetBotId)}`,
                    );
                  }}
                  onOpenGroupChat={(targetGroupId, messageId) => {
                    setScheduleOpen(false);
                    navigate(
                      messageId
                        ? `/app/g/${encodeURIComponent(targetGroupId)}?m=${encodeURIComponent(messageId)}`
                        : `/app/g/${encodeURIComponent(targetGroupId)}`,
                    );
                  }}
                  onOpenWorkflow={(workflowId) => {
                    setScheduleOpen(false);
                    setWorkflowsInitialId(workflowId);
                    setWorkflowsOpen(true);
                  }}
                  onBotUpdated={(targetBotId, patch) => {
                    setBots((current) =>
                      current.map((item) =>
                        item.id === targetBotId ? { ...item, ...patch } : item,
                      ),
                    );
                  }}
                  onRoutineMutated={(targetBotId) => {
                    if (active?.id === targetBotId && !inGroup) {
                      void refreshThread(targetBotId);
                    }
                  }}
                />
              </Suspense>
            ) : marketplaceOpen ? (
              <Suspense fallback={<div className="flex min-h-0 min-w-0 flex-1" />}>
                <LoomMarketplaceView
                  activeBotId={active?.id}
                  bots={bots}
                  initialTab={marketplaceTab}
                  onConnectedAppsChange={setFooterLogos}
                  onOpenCustomMcp={(add?: boolean) =>
                    setOverlay(add ? { kind: "mcp", add: true } : { kind: "mcp" })
                  }
                  onCreateSkillWithAi={() => {
                    setMarketplaceOpen(false);
                    handleWorkspaceModeChange("chat");
                    refreshAgentSkills();
                    window.setTimeout(() => {
                      emitLoomCanvasEvent("loom:select-composer-skill", {
                        skillName: "DesignPod Skill Creator",
                        description:
                          "Create or refine reusable custom skills and save them to the DesignPod skill library",
                      });
                      focusComposer();
                    }, 60);
                    toast.success(t`Switched to chat with "DesignPod Skill Creator" selected`);
                  }}
                  onEditSkillWithAi={(skill) => {
                    setMarketplaceOpen(false);
                    handleWorkspaceModeChange("chat");
                    refreshAgentSkills();
                    window.setTimeout(() => {
                      emitLoomCanvasEvent("loom:select-composer-skill", {
                        skillName: "DesignPod Skill Creator",
                        description:
                          "Create or refine reusable custom skills and save them to the DesignPod skill library",
                      });
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: `skill-edit:${skill.name}`,
                        kind: "canvas",
                        label: t`Edit skill · ${skill.name.slice(0, 20)}`,
                        hiddenContext: `请先调用 skill_read({ name: "${skill.name}" }) 读取当前技能内容，再按我的要求调用 skill_update 修改并保存。当前描述：${skill.description || "无"}`,
                      });
                      focusComposer();
                    }, 60);
                    toast.success(
                      t`Selected "DesignPod Skill Creator" with skill "${skill.name}" attached`,
                    );
                  }}
                  onCreateBot={() => dialogs.setCreateBotOpen(true)}
                  onOpenBot={(bot) => {
                    setMarketplaceOpen(false);
                    openCreatedBot(bot);
                  }}
                  onUseSkill={(payload) => {
                    setMarketplaceOpen(false);
                    handleWorkspaceModeChange("chat");
                    refreshAgentSkills();
                    window.setTimeout(() => {
                      if (payload.installed) {
                        emitLoomCanvasEvent("loom:select-composer-skill", {
                          skillName: payload.name,
                          description: payload.description,
                        });
                        if (payload.prompt) {
                          emitLoomCanvasEvent("loom:stage-composer-context", {
                            id: `skill-prompt:${payload.name}`,
                            kind: "canvas",
                            label: t`Example · ${payload.title.slice(0, 18)}`,
                            hiddenContext: `参考示例方向：${payload.prompt}`,
                            suggestedInput: payload.prompt,
                          });
                        }
                      } else {
                        emitLoomCanvasEvent("loom:stage-composer-context", {
                          id: `skill-use:${payload.name}`,
                          kind: "canvas",
                          label: t`Skill · ${payload.title.slice(0, 20)}`,
                          hiddenContext: formatInlineSkillPrompt(payload),
                          ...(payload.prompt ? { suggestedInput: payload.prompt } : {}),
                        });
                      }
                      focusComposer();
                    }, 60);
                    toast.success(t`Loaded skill "${payload.title}" into chat`);
                  }}
                />
              </Suspense>
            ) : workflowsOpen ? (
              <Suspense fallback={<div className="flex min-h-0 min-w-0 flex-1" />}>
                <LoomWorkflowsView
                  agentId={loomAgentId}
                  projectId={loom.activeProjectId}
                  bots={workflowBots}
                  activeModelProvider={
                    workflowCopilotModel?.modelProvider ?? active?.modelProvider ?? null
                  }
                  activeModelId={workflowCopilotModel?.modelId ?? active?.modelId ?? null}
                  initialWorkflowId={workflowsInitialId}
                  onConsumeInitialWorkflow={handleConsumeInitialWorkflow}
                  onOpenCanvasCard={handleOpenWorkflowCanvasCard}
                  onOpenLibrary={handleOpenWorkflowLibrary}
                  onOpenMessagingSettings={handleOpenWorkflowMessagingSettings}
                  floatingComposer={workflowFloatingComposer}
                  onWorkflowScopeChange={setWorkflowComposerScope}
                />
              </Suspense>
            ) : null}
            <BotsSidebarLayout
              userId={userId}
              collapsed={sidebar.collapsed}
              onCollapsedChange={sidebar.setCollapsedPref}
              onPreviewCollapsedChange={sidebar.setCollapsed}
              computerOpen={computerOpen || workspaceMode === "canvas"}
              data-testid="shell-root"
              data-ready={shellReady}
              aria-hidden={settingsOpen || undefined}
              className={
                inspirationOpen || libraryOpen || scheduleOpen || marketplaceOpen || workflowsOpen
                  ? "hidden"
                  : settingsOpen
                    ? "invisible pointer-events-none relative z-10 flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent text-foreground/90"
                    : "relative z-10 flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent text-foreground/90 [&[data-resizing-sidebar]_*[data-slot=sidebar-gap]]:transition-none [&[data-resizing-sidebar]_*[data-slot=sidebar-container]]:transition-none"
              }
              {...swipeHandlers}
            >
              <HostConnectionBanner />
              <ComputerUpdateProgress
                onCompleted={() => {
                  if (active) void refreshThread(active.id);
                }}
              />
              {bootstrapMe !== undefined ? (
                <HostComputerPrompt
                  initialMe={bootstrapMe ?? undefined}
                  onMeUpdated={setBootstrapMe}
                />
              ) : null}
              {userId && bootstrapMe ? (
                <TimezonePrompt
                  key={userId}
                  userId={userId}
                  timezone={bootstrapMe.timezone}
                  onSaved={(me, adopted) =>
                    setBootstrapMe((prev) => withSavedTimezone(prev, me, adopted))
                  }
                />
              ) : null}
              <ShellSidebar
                scrollRef={sidebarScrollRef}
                isMobile={isMobileSidebar}
                mobileOpen={mobileSidebarOpen}
                setMobileOpen={setMobileSidebarOpen}
                density={botsSidebarDensity}
                collapsed={sidebar.collapsed}
                mini={sidebar.mini}
                hiddenForCanvas={workspaceMode === "canvas"}
                setCollapsedPref={sidebar.setCollapsedPref}
                createMenuOpen={createMenuOpen}
                setCreateMenuOpen={setCreateMenuOpen}
                search={search}
                bots={bots}
                groups={groups}
                collapsedSidebarSections={collapsedSidebarSections}
                toggleSidebarSection={toggleSidebarSection}
                navigate={navigate}
                setCreateBotOpen={dialogs.setCreateBotOpen}
                setCreateGroupOpen={dialogs.setCreateGroupOpen}
                chatMenu={chatMenu}
                roster={
                  <SidebarRoster
                    mini={false}
                    sidebarGroups={sidebar.sidebarGroups}
                    collapsedSidebarSections={collapsedSidebarSections}
                    bootstrapMe={bootstrapMe}
                    botSections={botSections}
                    spaces={spaces}
                    rosterDropKey={rosterDrop.rosterDropKey}
                    setRosterDropKey={rosterDrop.setRosterDropKey}
                    rosterDropAction={rosterDrop.rosterDropAction}
                    applyRosterDrop={rosterDrop.applyRosterDrop}
                    openSpaceChat={openSpaceChat}
                    openSpaceSettings={openSpaceSettings}
                    setRenameSectionTarget={dialogs.setRenameSectionTarget}
                    setDeleteSectionTarget={dialogs.setDeleteSectionTarget}
                    toggleSidebarSection={toggleSidebarSection}
                    inGroup={inGroup}
                    active={active}
                    activeGroup={activeGroup}
                    botsSidebarDensity={botsSidebarDensity}
                    dismissedRunErrorIds={composer.dismissedRunErrorIds}
                    displayedRunError={composer.displayedRunError}
                    draggedBotId={rosterDrop.draggedBotId}
                    setDraggedBotId={rosterDrop.setDraggedBotId}
                    chatMenu={chatMenu}
                    reorderRosterBot={roster.reorderRosterBot}
                    activeSnapshot={activeSnapshot}
                    activeWaitingForReply={waitingForReply}
                  />
                }
                archived={
                  <>
                    <SnoozedChats
                      snoozed={sidebar.snoozed}
                      showSpaceSearch={search.showSpaceSearch}
                      now={snoozeNow}
                      snooze={snooze}
                      openSpaceChat={openSpaceChat}
                    />
                    <ArchivedChats
                      archivedBots={archivedBots}
                      archivedGroups={archivedGroups}
                      showSpaceSearch={search.showSpaceSearch}
                      rpc={rpc}
                      refreshBots={refreshBots}
                      setDeleteTarget={dialogs.setDeleteTarget}
                      setDeleteGroupTarget={dialogs.setDeleteGroupTarget}
                    />
                  </>
                }
                footerLogos={footerLogos}
                user={session.data?.user}
                navLinks={desktopBridge() ? [] : (bootstrapMe?.navLinks ?? [])}
                openSettings={openSettings}
                openIntegrations={() => setOverlay({ kind: "integrations" })}
                openSkills={() => {
                  setOverlay(null);
                  setLibraryOpen(false);
                  setScheduleOpen(false);
                  setMarketplaceOpen(false);
                  setWorkflowsOpen(false);
                  setInspirationTab("skills");
                  setInspirationOpen(true);
                }}
                openAgentImport={() => setOverlay({ kind: "import" })}
                openSpaceChat={openSpaceChat}
              />

              <ChatColumn
                drawerOpen={mobileSidebarOpen}
                covered={panelCoversChat}
                hideTopFade={workspaceMode === "canvas"}
                floatingComposer={workspaceMode === "canvas"}
                floatingDrawerEnabled={workspaceMode === "canvas" && !canvasDetailTabOpen}
                floatingPlacement={effectiveCanvasFloatingPlacement}
                dockedRightComposer={isRightDockedDetail}
                floatingDrawerControllerRef={floatingDrawerControllerRef}
                floatingDrawer={canvasFloatingDrawer}
                floatingStatus={
                  workspaceMode === "canvas" &&
                  !canvasDetailTabOpen &&
                  activeQueuedMessages.length === 0 &&
                  (composerRunning || view.transcriptProps.running) ? (
                    <ActiveBotGlyph
                      bots={view.transcriptProps.workingBots}
                      label={
                        liveActivityLine(
                          composer.transcriptProps.transcript?.messages ??
                            view.transcriptProps.transcript?.messages ??
                            [],
                        ) ??
                        (view.transcriptProps.workingRoutine
                          ? t`Running ${view.transcriptProps.workingRoutine}…`
                          : t`Thinking…`)
                      }
                    />
                  ) : null
                }
                findOpen={findOpen}
                findInputRef={findInputRef}
                onCloseFind={() => {
                  setFindOpen(false);
                  if (workspaceMode !== "canvas" || floatingDrawerControllerRef.current?.isOpen()) {
                    focusComposer();
                  }
                }}
                header={
                  <ChatHeader
                    inGroup={inGroup}
                    active={active}
                    activeGroup={activeGroup}
                    activeSnapshot={activeSnapshot}
                    waitingForReply={waitingForReply}
                    bots={bots}
                    loomProjects={loom.projects}
                    activeLoomProjectId={loom.activeProjectId}
                    workspaceMode={workspaceMode}
                    unseenCanvasCount={unseenCanvasCount}
                    onWorkspaceModeChange={handleWorkspaceModeChange}
                    onSelectBot={(botId) => openBot(botId)}
                    onSelectLoomProject={(projectId) => void handleSelectLoomProject(projectId)}
                    onCreateLoomProject={() => void handleCreateLoomProject()}
                    phoneCallsEnabled={Boolean(bootstrapMe?.phoneCallsEnabled)}
                    meetingsEnabled={Boolean(bootstrapMe?.meetingsEnabled)}
                    voiceReady={Boolean(voiceStatus?.ready)}
                    inCall={Boolean(active) && call?.botId === active?.id}
                    panelOpen={chatPanelOpen}
                    onOpenNavigation={() => setMobileSidebarOpen(true)}
                    onTogglePanel={toggleChatPanel}
                    onCall={openCall}
                    onNewChat={() => dialogs.setCreateBotOpen(true)}
                    subagentEntries={threadSubagents}
                    onSelectSubagent={(entry) => setInspectedSubagentId(entry.messageId)}
                    onStopSubagent={handleStopSubagent}
                  />
                }
                composer={
                  workflowsOpen || (workspaceMode === "canvas" && canvasDetailTabOpen) ? null : (
                    <ChatComposerArea
                      composer={composer}
                      inGroup={inGroup}
                      groupId={groupId}
                      active={active}
                      activeGroup={activeGroup}
                      activeSnapshot={activeSnapshot}
                      meId={userId}
                      memberName={view.resolveMemberName}
                      recordingSkill={Boolean(recordingSkill)}
                      running={composerRunning}
                      waitingForReply={waitingForReply}
                      enterToSend={enterToSend}
                      modelPicker={
                        chatPreferences.composerModelPicker ? modelShortcuts.pickerProps : null
                      }
                      onBotSaved={(updated) =>
                        setBots((current) =>
                          current.map((bot) => (bot.id === updated.id ? updated : bot)),
                        )
                      }
                      phoneCallsEnabled={bootstrapMe?.phoneCallsEnabled === true}
                      dictationTranscribe={
                        voiceStatus ? Boolean(voiceStatus.transcribe) : undefined
                      }
                      artifactTarget={view.artifactTarget}
                      mentionTargets={composerMentionTargets}
                      agentSkills={agentSkills}
                      onSlashOpen={refreshAgentSkills}
                      openSettings={openSettings}
                      openChatSettings={openChatSettings}
                      setPanel={setPanel}
                      setModelFocusRequest={setModelFocusRequest}
                      focusedLoomProject={
                        workspaceMode !== "canvas" && !projectFocusDismissed && loom.activeProject
                          ? { id: loom.activeProject.id, title: loom.activeProject.title }
                          : null
                      }
                      onDismissFocusedLoomProject={() => setProjectFocusDismissed(true)}
                      activeCanvasProject={
                        workspaceMode === "canvas" && loom.activeProject
                          ? { id: loom.activeProject.id, title: loom.activeProject.title }
                          : null
                      }
                      canvasCardFocusActive={
                        workspaceMode === "canvas" && !canvasDetailTabOpen && !canvasDetailScope
                      }
                      canvasCardFocusResetKey={`${loom.activeProjectId ?? ""}:${loomAgentId ?? ""}`}
                      onImportFigma={() => setFigmaImportOpen(true)}
                      onStopTeaching={recordingSkill ? () => void stopTeaching() : undefined}
                      loomAgentId={loomAgentId}
                      onOpenLibrary={() => {
                        setInspirationOpen(false);
                        setScheduleOpen(false);
                        setMarketplaceOpen(false);
                        setWorkflowsOpen(false);
                        setLibraryOpen(true);
                      }}
                      onOpenWorkflows={() => {
                        setInspirationOpen(false);
                        setLibraryOpen(false);
                        setScheduleOpen(false);
                        setMarketplaceOpen(false);
                        setWorkflowsOpen(true);
                      }}
                      onOpenSchedule={() => {
                        setInspirationOpen(false);
                        setLibraryOpen(false);
                        setMarketplaceOpen(false);
                        setWorkflowsOpen(false);
                        setScheduleOpen(true);
                      }}
                      onOpenInspiration={() => {
                        setLibraryOpen(false);
                        setScheduleOpen(false);
                        setMarketplaceOpen(false);
                        setWorkflowsOpen(false);
                        setInspirationOpen(true);
                      }}
                      teachBusy={teachBusy}
                      canvasDetailScope={workspaceMode === "canvas" ? canvasDetailScope : null}
                    />
                  )
                }
              >
                <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                  {canvasMounted ? (
                    <div
                      aria-hidden={workspaceMode !== "canvas" || undefined}
                      inert={workspaceMode !== "canvas"}
                      style={{
                        width:
                          workspaceMode !== "canvas" && !isMobileSidebar && !sidebar.collapsed
                            ? "calc(100% + var(--sidebar-width, 0px))"
                            : "100%",
                        height: workspaceMode !== "canvas" ? "calc(100svh - 3rem)" : "100%",
                        contain: "layout paint style",
                        contentVisibility: workspaceMode !== "canvas" ? "hidden" : "visible",
                      }}
                      className={`canvas-dot-grid top-0 start-0 absolute flex min-h-0 flex-col overflow-hidden ${
                        workspaceMode === "canvas"
                          ? "visible pointer-events-auto z-10 opacity-100"
                          : "invisible pointer-events-none z-0 opacity-0"
                      }`}
                    >
                      <Suspense
                        fallback={
                          <div className="canvas-dot-grid flex flex-1 items-center justify-center text-body-sm text-muted-foreground">
                            {t`Preparing canvas…`}
                          </div>
                        }
                      >
                        <LoomCanvasStage
                          agentId={loomAgentId}
                          projectId={loom.activeProjectId}
                          projectTitle={loom.activeProject?.title ?? t`Default project`}
                          bots={bots}
                          transcript={canvasTranscriptProp}
                          isAgentRunning={composerRunning}
                          isActive={workspaceMode === "canvas"}
                          locateCardRequest={locateCardRequest}
                          onProjectsMutated={handleCanvasProjectsMutated}
                          onSendMessage={handleCanvasSendMessage}
                          onStageAttachments={handleCanvasStageAttachments}
                          onSwitchToChat={handleCanvasSwitchToChat}
                          onOpenIntegrations={handleOpenIntegrations}
                          onListMcpServers={handleListFigmaMcpServers}
                          onConnectMcpServer={handleConnectFigmaMcpServer}
                          onOpenWorkflows={handleOpenWorkflowsFromCanvas}
                          onOpenInspiration={() => {
                            setLibraryOpen(false);
                            setScheduleOpen(false);
                            setMarketplaceOpen(false);
                            setWorkflowsOpen(false);
                            setInspirationOpen(true);
                          }}
                          onActiveTabChange={setCanvasDetailTabOpen}
                          onDetailComposerScopeChange={setCanvasDetailScope}
                        />
                      </Suspense>
                    </div>
                  ) : null}
                  <div
                    aria-hidden={workspaceMode === "canvas" || undefined}
                    inert={workspaceMode === "canvas"}
                    style={{
                      contain: "layout paint style",
                      contentVisibility: workspaceMode === "canvas" ? "hidden" : "visible",
                    }}
                    className={`absolute inset-0 flex min-h-0 flex-col ${
                      workspaceMode === "canvas"
                        ? "invisible pointer-events-none z-0 opacity-0"
                        : "visible pointer-events-auto z-10 opacity-100"
                    }`}
                  >
                    {showNewBotPrompt ? (
                      <div className="grid flex-1 place-items-center">
                        <Button onClick={() => dialogs.setCreateBotOpen(true)}>
                          <Plus size={16} aria-hidden="true" />
                          <Trans>New bot</Trans>
                        </Button>
                      </div>
                    ) : (
                      renderSharedTranscript(thread.messageScroll, { showTimelineScrubber: true })
                    )}
                  </div>
                </div>
              </ChatColumn>

              <PageViewHost />
              <CallCard onSettings={() => openSettings("voice")} />
              <IncomingCall
                bots={bootstrapMe?.phoneCallsEnabled ? bots : []}
                transcribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
                onAnswered={(botId) => navigate(`/app/${botId}`)}
              />

              <ShellSidePanel
                rpc={rpc}
                panel={workspaceMode === "canvas" ? null : panel}
                setPanel={setPanel}
                active={active}
                activeGroup={activeGroup}
                waitingForReply={waitingForReply}
                bots={bots}
                groups={groups}
                loomProjects={loom.projects}
                activeLoomProjectId={loom.activeProjectId}
                loadingLoomProjects={loom.loading}
                routinesCount={thread.routines.length}
                onOpenLoomProject={(projectId) => void handleSelectLoomProject(projectId)}
                onCreateLoomProject={() => void handleCreateLoomProject()}
                onRenameLoomProject={(projectId, title) =>
                  void loom.renameProject(projectId, title)
                }
                onDeleteLoomProject={(projectId) => void loom.deleteProject(projectId)}
                onOpenLibrary={() => {
                  setInspirationOpen(false);
                  setScheduleOpen(false);
                  setMarketplaceOpen(false);
                  setLibraryOpen(true);
                }}
                onOpenSchedule={() => {
                  setInspirationOpen(false);
                  setLibraryOpen(false);
                  setMarketplaceOpen(false);
                  setScheduleOpen(true);
                }}
                onOpenUsage={() => openSettings("usage")}
                onOpenMarketplace={(tab) => {
                  setLibraryOpen(false);
                  setScheduleOpen(false);
                  setMarketplaceOpen(false);
                  setWorkflowsOpen(false);
                  setInspirationTab(tab ?? "apps");
                  setInspirationOpen(true);
                }}
                setBots={setBots}
                setGroups={setGroups}
                navigate={navigate}
                refreshBots={refreshBots}
                refreshGroupThread={refreshGroupThread}
                discardChatAttachments={composer.discardThreadAttachments}
                onCoversChat={setPanelCoversChat}
                onOverlays={setPanelOverlays}
                computerOpen={computerOpen}
                computerPanel={
                  active ? (
                    <ComputerPanel
                      {...computerControls.panelProps(active)}
                      sandboxProvider={bootstrapMe?.sandboxProvider}
                      onRecovered={(sandboxProvider) => {
                        setBootstrapMe((prev) => (prev ? { ...prev, sandboxProvider } : prev));
                        computerControls.holdComputerRecovery();
                      }}
                      onOpenComputerSettings={
                        bootstrapMe?.computerSettingsEnabled === true
                          ? () => openSettings("computer")
                          : undefined
                      }
                    />
                  ) : null
                }
                openBot={openBot}
                modelFocusRequest={modelFocusRequest}
                onClearBot={(bot) => dialogs.setClearTarget({ kind: "bot", chat: bot })}
              />

              <Suspense fallback={null}>
                <ShellDialogs
                  dialogs={dialogs}
                  rpc={rpc}
                  bots={bots}
                  activeId={active?.id}
                  activeGroupId={activeGroup?.id}
                  alive={alive}
                  navigate={navigate}
                  setPanel={setPanel}
                  refreshBots={refreshBots}
                  closeMobileSidebar={() => setMobileSidebarOpen(false)}
                  createBot={createBot}
                  createGroup={createGroup}
                  botAvatarSet={bootstrapMe?.botAvatarSet ?? DEFAULT_NEW_BOT_AVATAR_SET}
                  discardChatAttachments={composer.discardThreadAttachments}
                  clearOpenThread={thread.clearOpenThread}
                  paletteActions={paletteActions}
                />
                <AppOverlays
                  overlay={overlay}
                  setOverlay={setOverlay}
                  activeBotId={activeBotId.current}
                  stdioEnabled={bootstrapMe?.mcpStdioEnabled === true}
                  messagingEnabled={messagingSurfaceEnabled}
                  onConnectedAppsChange={setFooterLogos}
                  onOpenBot={(bot) => {
                    openCreatedBot(bot);
                    void bestEffort("refresh bots after opening one", refreshBots());
                  }}
                />
              </Suspense>

              <Suspense fallback={null}>
                <PeerMessagesOverlayHost
                  peerConversation={peerConversation}
                  setPeerConversation={setPeerConversation}
                  active={active}
                  peerBot={view.resolveBot}
                />
              </Suspense>

              <KeyboardShortcutsDialog
                open={shortcutsOpen}
                onOpenChange={setShortcutsOpen}
                host={{ desktop: Boolean(desktopBridge()), apple: isApplePlatform() }}
                dictation={Boolean(bootstrapMe?.phoneCallsEnabled)}
                modelPicker={chatPreferences.composerModelPicker}
              />

              {computerOpen && computerBot ? (
                <ComputerOverlay
                  {...computerControls.screenProps}
                  bot={computerBot}
                  computerViewport={computerState.computerViewport}
                  recordingSkill={recordingSkill}
                  teachBusy={teachBusy}
                  hasControl={computerControls.hasControl}
                  composerRunning={composerRunning}
                  sending={sending}
                  sendError={sendError}
                  onStopTeaching={stopTeaching}
                  onStopRun={() => void stopRun()}
                  onRelease={computerControls.releaseComputer}
                  onTakeControl={() => void openComputer(computerBot.id, true)}
                  onStart={() => void openComputer(computerBot.id)}
                  onRefreshTeaching={refreshActiveTeaching}
                  onClose={() => setComputerOpen(false)}
                />
              ) : null}
              {figmaImportOpen ? (
                <Suspense fallback={null}>
                  <LoomFigmaImportModalView
                    open={figmaImportOpen}
                    agentId={loomAgentId}
                    onClose={() => setFigmaImportOpen(false)}
                    onListMcpServers={handleListFigmaMcpServers}
                    onConnectMcpServer={handleConnectFigmaMcpServer}
                    onImportFigmaFile={async ({ filename, base64, notes }) => {
                      const result = await loomFigmaApi.importFile({
                        agentId: loomAgentId,
                        filename,
                        base64,
                        notes,
                      });
                      void loom.refreshProjects();
                      return result;
                    }}
                    onStageFileResult={({ promptText, filename }) => {
                      setFigmaImportOpen(false);
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: `figma-file:${filename}`,
                        kind: "figma",
                        label: `Figma · ${filename}`,
                        hiddenContext: promptText,
                      });
                      focusComposer();
                      toast.success(t`Added ${filename} as a design reference`);
                    }}
                    onStageUrlPrompt={(promptText) => {
                      setFigmaImportOpen(false);
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: "figma-url",
                        kind: "figma",
                        label: t`Figma link`,
                        hiddenContext: promptText,
                      });
                      focusComposer();
                      toast.success(t`Added Figma design reference to composer`);
                    }}
                    onOpenPluginSetup={() => {
                      setFigmaImportOpen(false);
                      setOverlay({ kind: "integrations" });
                    }}
                  />
                </Suspense>
              ) : null}
            </BotsSidebarLayout>
          </div>
        </div>
        {(workflowsOpen && floatingChatPlacement === "right") ||
        (effectiveCanvasFloatingPlacement === "right" &&
          workspaceMode === "canvas" &&
          !canvasDetailTabOpen &&
          !inspirationOpen &&
          !libraryOpen &&
          !scheduleOpen &&
          !marketplaceOpen) ? null : (
          <LoomAgentDockOverlay
            bots={bots}
            activeBotId={active?.id}
            onOpenSettings={() => openSettings("agent-dock")}
            onOpenInMain={(botIdToOpen) => {
              setOverlay(null);
              setInspirationOpen(false);
              setLibraryOpen(false);
              setScheduleOpen(false);
              setMarketplaceOpen(false);
              setWorkflowsOpen(false);
              openBot(botIdToOpen);
            }}
          />
        )}
        {screenshotSession ? (
          <Suspense fallback={null}>
            <LoomScreenshotOverlay
              imageDataUrl={screenshotSession.dataUrl}
              imageWidth={screenshotSession.width}
              imageHeight={screenshotSession.height}
              onClose={() => setScreenshotSession(null)}
              onAction={handleScreenshotAction}
            />
          </Suspense>
        ) : null}
        {screenshotLibraryDraft ? (
          <Suspense fallback={null}>
            <LoomScreenshotSaveLibraryModal
              draft={screenshotLibraryDraft}
              onClose={() => setScreenshotLibraryDraft(null)}
            />
          </Suspense>
        ) : null}
        <SubagentDetailDialog
          entry={inspectedSubagent}
          target={subagentTarget}
          onClose={() => setInspectedSubagentId(null)}
          onStop={handleStopSubagent}
        />
      </div>
    </ShellTopBarProvider>
  );

  // Render nothing until the first bot list lands so the chat chrome does not flash a bot-less state.
  return (
    <SpaceRpcProvider spaceId={shellSpaceId}>
      {initialBotsLoaded || initialLoadFailed ? (
        <InboundOriginProvider value={bootstrapMe?.inboundOrigin}>
          <LoomCanvasNavigationProvider
            agentId={loomAgentId}
            activeProjectId={loom.activeProjectId}
            onOpenCanvasCard={handleOpenCanvasCard}
            onOpenWorkflow={handleOpenWorkflowsFromCanvas}
            onLocateChatArtifact={locateChatArtifact}
            onLocatePendingAttachment={locatePendingAttachment}
            onSendToCanvas={sendRichOutputToCanvas}
            onRetryCanvasCard={handleRetryCanvasCard}
            onRestoreCanvasCard={handleRestoreCanvasCard}
          >
            <PagesProvider value={pages}>{shell}</PagesProvider>
          </LoomCanvasNavigationProvider>
        </InboundOriginProvider>
      ) : (
        <PageLoading />
      )}
    </SpaceRpcProvider>
  );
}
