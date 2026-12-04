import { Trans } from "@lingui/react/macro";
import { emitLoomCanvasEvent, onLoomCanvasEvent } from "@loom/canvas-workbench";
import type { CanvasCardRef } from "@opendesignbot/chat-ui/web";
import type { Bot } from "@opendesignbot/contracts";
import { DEFAULT_NEW_BOT_AVATAR_SET, hasLab } from "@opendesignbot/contracts";
import { chatWoke, liveActivityLine } from "@opendesignbot/core";
import { bestEffort } from "@opendesignbot/logging/best-effort";
import { BotAvatar, Button, toast } from "@opendesignbot/ui-web";
import { useIsMobile } from "@opendesignbot/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Maximize2, Plus } from "lucide-react";
import type { Ref, RefObject } from "react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { ActiveBotGlyph } from "../components/ai/CollaborationMarker";
import { CallCard } from "../components/call/CallCard";
import { IncomingCall } from "../components/call/IncomingCall";
import { ComputerUpdateProgress } from "../components/computers/ComputerUpdateProgress";
import { PageLoading } from "../components/PageLoading";
import { PageViewHost } from "../components/pages/PageViewHost";
import { authClient } from "../lib/auth/auth";
import { toolActivityPreference } from "../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../lib/composer/composer-enter-to-send-pref";
import { useComposerQueue } from "../lib/composer/composer-queue";
import {
  appendLibraryItemsToCanvas,
  appendNewsNotesToCanvas,
  extensionFromMime,
} from "../lib/loom/canvas-insert-helper";
import {
  createRakazoLoomBackend,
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
import { ChatColumn } from "./shell/chat/chat-column";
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
import type { FocusedCanvasCard } from "./shell/composer/canvas-focus-context";
import { parseFocusedCanvasCards } from "./shell/composer/canvas-focus-context";
import type { CanvasDetailComposerScope } from "./shell/composer/chat-composer-area";
import { ChatComposerArea } from "./shell/composer/chat-composer-area";
import { useComposerActions } from "./shell/composer/use-composer-actions";
import { useComposerMentions } from "./shell/composer/use-composer-mentions";
import { useComposerModelShortcuts } from "./shell/composer/use-composer-model-shortcuts";
import { ComputerOverlay } from "./shell/computers/computer-overlay";
import { ComputerPanel } from "./shell/computers/computer-panel";
import { useComputerControls, useComputerState } from "./shell/computers/use-computer";
import { HostComputerPrompt } from "./shell/host-computer-prompt";
import { KeyboardShortcutsDialog } from "./shell/keyboard-shortcuts-dialog";
import { LoomAgentDockOverlay } from "./shell/loom/LoomAgentDock";
import type { InspirationHubTab } from "./shell/loom/LoomInspirationView";
import type { ScreenshotActionKind } from "./shell/loom/LoomScreenshotOverlay";
import type { ScreenshotLibraryDraft } from "./shell/loom/LoomScreenshotSaveLibraryModal";
import { useLoomProjects } from "./shell/loom/use-loom-projects";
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
  import("@loom/canvas-host/canvas").then((m) => ({ default: m.LoomFigmaImportModalView })),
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
  const [figmaImportOpen, setFigmaImportOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [canvasDetailTabOpen, setCanvasDetailTabOpen] = useState(false);
  const [canvasDetailScope, setCanvasDetailScope] = useState<CanvasDetailComposerScope | null>(
    null,
  );
  const [selectedCanvasCards, setSelectedCanvasCards] = useState<FocusedCanvasCard[]>([]);
  const [dismissedCanvasCardIds, setDismissedCanvasCardIds] = useState<string[]>([]);
  const prevSelectedCardKeyRef = useRef("");
  const [canvasChatOpen, setCanvasChatOpen] = useState(false);
  const canvasTranscriptScrollRef = useRef<HTMLDivElement | null>(null);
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
  const lastPanelBeforeCanvasRef = useRef<typeof panel>(workspaceMode === "canvas" ? null : panel);
  useEffect(() => {
    if (workspaceMode === "canvas" && panel !== null) {
      lastPanelBeforeCanvasRef.current = panel;
      setPanel(null);
    }
  }, [workspaceMode, panel, setPanel]);
  const handleWorkspaceModeChange = useCallback(
    (nextMode: WorkspaceMode) => {
      if (nextMode === workspaceMode) {
        if (nextMode === "canvas") {
          emitLoomCanvasEvent("loom:canvas-focus-main");
        }
        return;
      }
      workspaceModePreference.set(nextMode);
      if (nextMode === "canvas") {
        setCanvasMounted(true);
        lastPanelBeforeCanvasRef.current = panel;
        setPanel(null);
      } else {
        setPanel(lastPanelBeforeCanvasRef.current);
      }
    },
    [panel, setPanel, workspaceMode],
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
  const loom = useLoomProjects(loomAgentId);
  useEffect(() => {
    if (workspaceMode === "chat" && canvasMounted) {
      void loom.refreshProjects();
    }
  }, [workspaceMode, canvasMounted, loom.refreshProjects]);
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
      setCanvasChatOpen(false);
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
  const { activeSnapshot, transcript, composerRunning } = view;
  const prevRunningRef = useRef(composerRunning);
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = composerRunning;
    if (wasRunning && !composerRunning) {
      void loom.refreshProjects();
    }
  }, [composerRunning, loom.refreshProjects]);
  useEffect(() => {
    if (workspaceMode === "chat" && panel === "workspace") {
      void loom.refreshProjects();
    }
  }, [workspaceMode, panel, loom.refreshProjects]);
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
    onNewGroup: () => setPanel("create-group"),
    onNewSpace: () => dialogs.setNewSpaceOpen(true),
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
    const bot = await client.bots.create({ ...input, notifyOnFinish: true });
    openCreatedBot(bot);
    dialogs.setCreateBotOpen(false);
    await composer.startFocusPrompt(bot.id, isFirstBot);
    await bestEffort("refresh bots after creating one", refreshBots());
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
        toast.success("已提交重新生成");
        return;
      }
      const label = target.title?.trim() || target.cardId;
      const accepted = await composer.sendMessage(
        `请重新生成画布卡片「${label}」（node_id: ${target.cardId}），沿用原卡片意图并更新到画布。`,
        [],
        crypto.randomUUID(),
      );
      if (accepted) {
        toast.success("已发送重新生成请求");
      } else {
        toast.error("当前对话忙碌中，请稍后重试");
      }
    },
    [composer],
  );

  const handleRestoreCanvasCard = useCallback(
    async (ref: CanvasCardRef): Promise<boolean> => {
      const ok = await restoreCanvasCard(ref.cardId);
      if (ok) {
        await handleOpenCanvasCard(ref);
        toast.success("已恢复到画布");
      } else {
        toast.error("该卡片暂无可恢复的源文件");
      }
      return ok;
    },
    [handleOpenCanvasCard, restoreCanvasCard],
  );

  useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-selection-changed", (detail) => {
      const nextCards = parseFocusedCanvasCards(detail?.selectedNodes);
      const idsKey = nextCards.map((c) => c.id).join(",");
      if (idsKey !== prevSelectedCardKeyRef.current) {
        prevSelectedCardKeyRef.current = idsKey;
        setDismissedCanvasCardIds([]);
      }
      setSelectedCanvasCards((prev) => {
        if (
          prev.length === nextCards.length &&
          prev.every(
            (card, idx) =>
              card.id === nextCards[idx]?.id &&
              card.title === nextCards[idx]?.title &&
              card.kind === nextCards[idx]?.kind &&
              card.browserUrl === nextCards[idx]?.browserUrl &&
              card.filePath === nextCards[idx]?.filePath,
          )
        ) {
          return prev;
        }
        return nextCards;
      });
    });
  }, []);

  useEffect(() => {
    const offSendToChat = onLoomCanvasEvent("loom:canvas-send-selection-to-chat", () => {
      setCanvasChatOpen(true);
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

  useEffect(() => {
    prevSelectedCardKeyRef.current = "";
    setSelectedCanvasCards([]);
    setDismissedCanvasCardIds([]);
  }, [loom.activeProjectId, loomAgentId]);

  const composerRef = useRef(composer);
  composerRef.current = composer;
  const loomRefreshProjectsRef = useRef(loom.refreshProjects);
  loomRefreshProjectsRef.current = loom.refreshProjects;
  const handleCanvasProjectsMutated = useCallback(() => {
    void loomRefreshProjectsRef.current();
  }, []);
  const handleCanvasSendMessage = useCallback(async (text: string, attachments?: File[]) => {
    const accepted = await composerRef.current.sendMessage(
      text,
      [],
      crypto.randomUUID(),
      undefined,
      attachments,
    );
    if (!accepted) {
      throw new Error("当前对话正在运行中或未能发送指令，请稍后重试");
    }
  }, []);
  const handleCanvasStageAttachments = useCallback((files: readonly File[]) => {
    composerRef.current.onAttachmentPick(files);
  }, []);
  const handleCanvasSwitchToChat = useCallback(() => {
    handleWorkspaceModeChange("chat");
  }, [handleWorkspaceModeChange]);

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

  const visibleFocusedCanvasCards =
    workspaceMode === "canvas" && !canvasDetailTabOpen && !canvasDetailScope
      ? selectedCanvasCards.filter((card) => !dismissedCanvasCardIds.includes(card.id))
      : [];

  const renderSharedTranscript = (scrollRef: RefObject<HTMLDivElement | null>) => (
    <Transcript
      key={activeSnapshot?.threadId}
      meId={userId}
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
      onCallBack={
        bootstrapMe?.phoneCallsEnabled && !inGroup && active ? () => callBot(active) : undefined
      }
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
      rpc={rpc}
    />
  );

  const canvasFloatingDrawer =
    workspaceMode === "canvas" && !canvasDetailTabOpen ? (
      <>
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-white px-4 dark:border-border/70 dark:bg-card">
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
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {active?.name || activeGroup?.name || "AI 助手"}
            </span>
            {loom.activeProject?.title ? (
              <span className="truncate text-[12px] text-muted-foreground">
                · {loom.activeProject.title}
              </span>
            ) : null}
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F4F2F7] px-2 py-0.5 text-[11px] font-medium text-foreground dark:bg-muted">
              <span
                className={`size-1.5 rounded-full bg-[#2E9E5B] ${composerRunning ? "animate-pulse" : ""}`}
              />
              <span>{composerRunning ? "正在回复…" : "聚焦画布"}</span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setCanvasChatOpen(false);
                handleWorkspaceModeChange("chat");
              }}
              title="展开全屏对话"
              aria-label="展开全屏对话"
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground dark:hover:bg-muted"
            >
              <Maximize2 className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCanvasChatOpen(false)}
              title="收起为输入框"
              aria-label="收起为输入框"
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#F5F5F7] hover:text-foreground dark:hover:bg-muted"
            >
              <ChevronDown className="size-4" />
            </button>
          </div>
        </div>
        <div className="rk-canvas-mini-transcript relative flex h-[var(--floating-drawer-height,340px)] min-h-0 shrink flex-col overflow-hidden bg-muted/35 dark:bg-muted/15">
          {renderSharedTranscript(canvasTranscriptScrollRef)}
        </div>
      </>
    ) : null;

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
      } else if (result.error && result.error !== "已取消截图") {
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
        toast.success("已复制截图到剪贴板");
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
  }, [openScreenshotResult]);

  const triggerScreenshotCapture = useCallback(async () => {
    const now = Date.now();
    if (now - lastScreenshotTriggerRef.current < 450) return;
    lastScreenshotTriggerRef.current = now;
    const cfg = screenshotConfigRef.current;
    if (!cfg.enabled) {
      toast.info("截图功能已关闭，可在「设置 → 截图」中开启");
      return;
    }
    const result = await captureScreenForOverlay({ hideWindow: cfg.hideWindowOnCapture });
    openScreenshotResult(result);
  }, [openScreenshotResult]);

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
        if (ok) toast.success("已复制截图到剪贴板");
        else toast.error("复制失败，请检查剪贴板权限");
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
          setCanvasChatOpen(true);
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
        toast.success("截图已填入对话框，输入指令即可发给 AI");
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
          defaultName: `屏幕截图 ${hh}:${mm}:${ss}`,
          autoAnalyze: cfg.autoAiSummary,
        });
        return;
      }

      if (action === "add-to-canvas") {
        setScreenshotSession(null);
        try {
          const relPath = `assets/${filename}`;
          const backend = createRakazoLoomBackend({ getAgents: () => bots });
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
            emitLoomCanvasEvent("loom:browser-spawn-image", {
              path: relPath,
              title: `截图 ${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`,
            });
          }, 120);
          toast.success("截图已添加到当前画布");
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "添加到画布失败");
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

        {/* Unified 48px Full-Width Frosted macOS Titlebar */}
        <header
          data-testid="shell-topbar"
          className="app-drag relative z-40 flex h-12 w-full shrink-0 items-center border-b border-border/50 bg-card/85 pr-4 backdrop-blur-md"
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
            boardEnabled={hasLab(bootstrapMe?.labs, "board")}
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
                        skillName: "Open DesignBot Skill Creator",
                        description:
                          "Create or refine reusable custom skills and save them to the Open DesignBot skill library",
                      });
                      focusComposer();
                    }, 60);
                    toast.success("已切到助手对话并选中「Open DesignBot Skill Creator」，输入想创建的技能即可");
                  },
                  onEditSkillWithAi: (skill) => {
                    setInspirationOpen(false);
                    handleWorkspaceModeChange("chat");
                    refreshAgentSkills();
                    window.setTimeout(() => {
                      emitLoomCanvasEvent("loom:select-composer-skill", {
                        skillName: "Open DesignBot Skill Creator",
                        description:
                          "Create or refine reusable custom skills and save them to the Open DesignBot skill library",
                      });
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: `skill-edit:${skill.name}`,
                        kind: "canvas",
                        label: `修改技能 · ${skill.name.slice(0, 20)}`,
                        hiddenContext: `请先调用 skill_read({ name: "${skill.name}" }) 读取当前技能内容，再按我的要求调用 skill_update 修改并保存。当前描述：${skill.description || "无"}`,
                      });
                      focusComposer();
                    }, 60);
                    toast.success(`已选中「Open DesignBot Skill Creator」并挂载技能「${skill.name}」，直接说明想改的地方即可`);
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
                            label: `示例参考 · ${payload.title.slice(0, 18)}`,
                            hiddenContext: `参考示例方向：${payload.prompt}`,
                            suggestedInput: payload.prompt,
                          });
                        }
                      } else {
                        emitLoomCanvasEvent("loom:stage-composer-context", {
                          id: `skill-use:${payload.name}`,
                          kind: "canvas",
                          label: `技能 · ${payload.title.slice(0, 20)}`,
                          hiddenContext: [
                            `请按技能「${payload.title}」${payload.categoryLabel ? `（${payload.categoryLabel}${payload.spec ? ` · ${payload.spec}` : ""}）` : ""}的规范执行本次任务：`,
                            payload.prompt ? `参考方向：${payload.prompt}` : "",
                            payload.content ? `\n技能规范参考：\n${payload.content}` : "",
                          ]
                            .filter(Boolean)
                            .join("\n"),
                          ...(payload.prompt ? { suggestedInput: payload.prompt } : {}),
                        });
                      }
                      focusComposer();
                    }, 60);
                    toast.success(`已带入技能「${payload.title}」，输入需求即可直接使用`);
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
                    if (added.src) {
                      const ext = extensionFromMime(added.contentType ?? "image/webp");
                      const filename = `inspiration-ref-${Date.now()}.${ext}`;
                      const blobRes = await fetch(added.src, { credentials: "include" });
                      if (blobRes.ok) {
                        const blob = await blobRes.blob();
                        attachedFile = new File([blob], filename, {
                          type: added.contentType || blob.type || "image/webp",
                        });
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
                    label: `灵感 · ${payload.title.slice(0, 24)}`,
                    hiddenContext: hiddenDetails,
                  });
                  window.setTimeout(() => focusComposer(), 60);
                  toast.success("已带入画布并附加到对话框，输入指令即可发送");
                }}
                onSaveToLibrary={async (payload) => {
                  const imgData = await loomInspirationApi.fetchOriginalImage({
                    url: payload.originalUrl,
                    itemId: payload.itemId,
                    itemType: payload.itemType,
                  });
                  const ext = extensionFromMime(imgData.contentType);
                  const created = await loomPersonalAssetsApi.create({
                    name: payload.title.slice(0, 60) || "灵感图片",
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
                  toast.success("已保存到个人素材库");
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
                    toast.success("已作为浏览器网页卡写入画布");
                  } else if (payload.cardKind === "image") {
                    toast.success("已作为图片参考卡写入画布");
                  } else {
                    toast.success("已加入画布，提示词已预填到图片卡输入框");
                  }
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
                    chipLabel = `专题资讯 · ${payload.items.length} 条`;
                    hiddenContext = `参考以下 ${payload.items.length} 条行业资讯：\n\n${listLines}`;
                  } else {
                    const kindLabel = payload.kind === "ai" ? "AI 与模型资讯" : "设计与创意资讯";
                    const metaLines = [
                      `- 标题：${payload.headline}`,
                      payload.source ? `- 来源：${payload.source}` : "",
                      payload.href ? `- 原文链接：${payload.href}` : "",
                      payload.summary ? `- 摘要：${payload.summary}` : "",
                    ].filter(Boolean);
                    chipLabel = `资讯 · ${(payload.headline || kindLabel).slice(0, 24)}`;
                    hiddenContext = `参考这篇来自「${kindLabel}」的报道：\n\n${metaLines.join("\n")}`;
                  }
                  emitLoomCanvasEvent("loom:stage-composer-context", {
                    id: `news:${chipLabel}`,
                    kind: "canvas",
                    label: chipLabel,
                    hiddenContext,
                  });
                  window.setTimeout(() => focusComposer(), 60);
                  toast.success("已将资讯作为引用标签加入对话框，输入指令即可发送");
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
                      ? `已将 ${items.length} 条资讯笔记加入画布`
                      : "已将资讯笔记加入画布",
                  );
                }}
                onSaveNewsToLibrary={async (items) => {
                  const encoder = new TextEncoder();
                  for (const item of items) {
                    const md = [
                      `# ${item.title}`,
                      `> 来源：${item.source}${item.timeLabel ? ` · ${item.timeLabel}` : ""}`,
                      item.summary || "",
                      item.href ? `原文链接：${item.href}` : "",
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
                      name: item.title.slice(0, 60) || "行业资讯笔记",
                      kind: "text",
                      description: item.summary.slice(0, 240) || `来自 ${item.source} 的资讯`,
                      usage: item.category === "ai" ? "AI 资讯" : "设计资讯",
                      tags: [
                        item.category === "ai" ? "AI 资讯" : "设计资讯",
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
                    items.length > 1 ? `已将 ${items.length} 条资讯存入资料库` : "已存入个人资料库",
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
                      ? `已添加 ${filesToAttach.length} 项资料到对话框，输入指令即可发送`
                      : "已将资料引用加入对话框，输入指令即可发送",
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
                onBotUpdated={(targetBotId, patch) => {
                  setBots((current) =>
                    current.map((item) => (item.id === targetBotId ? { ...item, ...patch } : item)),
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
                      skillName: "Open DesignBot Skill Creator",
                      description:
                        "Create or refine reusable custom skills and save them to the Open DesignBot skill library",
                    });
                    focusComposer();
                  }, 60);
                  toast.success("已切到助手对话并选中「Open DesignBot Skill Creator」，输入想创建的技能即可");
                }}
                onEditSkillWithAi={(skill) => {
                  setMarketplaceOpen(false);
                  handleWorkspaceModeChange("chat");
                  refreshAgentSkills();
                  window.setTimeout(() => {
                    emitLoomCanvasEvent("loom:select-composer-skill", {
                      skillName: "Open DesignBot Skill Creator",
                      description:
                        "Create or refine reusable custom skills and save them to the Open DesignBot skill library",
                    });
                    emitLoomCanvasEvent("loom:stage-composer-context", {
                      id: `skill-edit:${skill.name}`,
                      kind: "canvas",
                      label: `修改技能 · ${skill.name.slice(0, 20)}`,
                      hiddenContext: `请先调用 skill_read({ name: "${skill.name}" }) 读取当前技能内容，再按我的要求调用 skill_update 修改并保存。当前描述：${skill.description || "无"}`,
                    });
                    focusComposer();
                  }, 60);
                  toast.success(`已选中「Open DesignBot Skill Creator」并挂载技能「${skill.name}」，直接说明想改的地方即可`);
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
                          label: `示例参考 · ${payload.title.slice(0, 18)}`,
                          hiddenContext: `参考示例方向：${payload.prompt}`,
                          suggestedInput: payload.prompt,
                        });
                      }
                    } else {
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: `skill-use:${payload.name}`,
                        kind: "canvas",
                        label: `技能 · ${payload.title.slice(0, 20)}`,
                        hiddenContext: [
                          `请按技能「${payload.title}」${payload.categoryLabel ? `（${payload.categoryLabel}${payload.spec ? ` · ${payload.spec}` : ""}）` : ""}的规范执行本次任务：`,
                          payload.prompt ? `参考方向：${payload.prompt}` : "",
                          payload.content ? `\n技能规范参考：\n${payload.content}` : "",
                        ]
                          .filter(Boolean)
                          .join("\n"),
                        ...(payload.prompt ? { suggestedInput: payload.prompt } : {}),
                      });
                    }
                    focusComposer();
                  }, 60);
                  toast.success(`已带入技能「${payload.title}」，输入需求即可直接使用`);
                }}
              />
              </Suspense>
            ) : workflowsOpen ? (
              <Suspense fallback={<div className="flex min-h-0 min-w-0 flex-1" />}>
              <LoomWorkflowsView
                agentId={loomAgentId}
                projectId={loom.activeProjectId}
                bots={workflowBots}
                onOpenLibrary={() => {
                  setWorkflowsOpen(false);
                  setLibraryOpen(true);
                }}
                onOpenMessagingSettings={() => openSettings("messaging")}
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
                setPanel={setPanel}
                navigate={navigate}
                setNewSpaceOpen={dialogs.setNewSpaceOpen}
                setCreateBotOpen={dialogs.setCreateBotOpen}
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
                boardEnabled={hasLab(bootstrapMe?.labs, "board")}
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
                floatingDrawerOpen={
                  workspaceMode === "canvas" && !canvasDetailTabOpen && canvasChatOpen
                }
                floatingDrawer={canvasFloatingDrawer}
                floatingStatus={
                  workspaceMode === "canvas" &&
                  !canvasDetailTabOpen &&
                  !canvasChatOpen &&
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
                          ? `Running ${view.transcriptProps.workingRoutine}…`
                          : "思考中…")
                      }
                    />
                  ) : null
                }
                onFloatingComposerInteract={() => {
                  if (!canvasChatOpen) setCanvasChatOpen(true);
                }}
                onFloatingDrawerClose={() => setCanvasChatOpen(false)}
                findOpen={findOpen}
                findInputRef={findInputRef}
                onCloseFind={() => {
                  setFindOpen(false);
                  if (workspaceMode !== "canvas" || canvasChatOpen) {
                    focusComposer();
                  }
                }}
                header={
                  <ChatHeader
                    inGroup={inGroup}
                    active={active}
                    activeGroup={activeGroup}
                    activeSnapshot={activeSnapshot}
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
                  />
                }
                composer={
                  workspaceMode === "canvas" && canvasDetailTabOpen ? null : (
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
                      focusedCanvasCards={visibleFocusedCanvasCards}
                      onDismissFocusedCanvasCard={(id) =>
                        setDismissedCanvasCardIds((prev) =>
                          prev.includes(id) ? prev : [...prev, id],
                        )
                      }
                      onImportFigma={() => setFigmaImportOpen(true)}
                      onTeachTask={
                        !inGroup && active ? () => void openComputer(active.id, true) : undefined
                      }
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
                {canvasMounted ? (
                  <div
                    className={
                      workspaceMode === "canvas"
                        ? "canvas-dot-grid relative flex min-h-0 flex-1 flex-col overflow-hidden"
                        : "hidden"
                    }
                  >
                    <Suspense
                      fallback={
                        <div className="canvas-dot-grid flex flex-1 items-center justify-center text-body-sm text-muted-foreground">
                          正在准备画布…
                        </div>
                      }
                    >
                      <LoomCanvasStage
                        agentId={loomAgentId}
                        projectId={loom.activeProjectId}
                        projectTitle={loom.activeProject?.title ?? "默认项目"}
                        bots={bots}
                        transcript={canvasTranscriptProp}
                        isAgentRunning={composerRunning}
                        isActive={workspaceMode === "canvas"}
                        locateCardRequest={locateCardRequest}
                        onProjectsMutated={handleCanvasProjectsMutated}
                        onSendMessage={handleCanvasSendMessage}
                        onStageAttachments={handleCanvasStageAttachments}
                        onSwitchToChat={handleCanvasSwitchToChat}
                        onActiveTabChange={setCanvasDetailTabOpen}
                        onDetailComposerScopeChange={setCanvasDetailScope}
                      />
                    </Suspense>
                  </div>
                ) : null}
                {workspaceMode === "canvas" ? null : showNewBotPrompt ? (
                  <div className="grid flex-1 place-items-center">
                    <Button onClick={() => dialogs.setCreateBotOpen(true)}>
                      <Plus size={16} aria-hidden="true" />
                      <Trans>New bot</Trans>
                    </Button>
                  </div>
                ) : (
                  renderSharedTranscript(thread.messageScroll)
                )}
              </ChatColumn>

              <PageViewHost />
              <CallCard onSettings={() => openSettings("voice")} />
              <IncomingCall
                bots={bootstrapMe?.phoneCallsEnabled ? bots : []}
                transcribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
                onAnswered={(botId) => navigate(`/app/${botId}`)}
              />

              {workspaceMode === "canvas" ? null : (
                <ShellSidePanel
                  rpc={rpc}
                  panel={panel}
                  setPanel={setPanel}
                  active={active}
                  activeGroup={activeGroup}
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
              )}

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
                      toast.success(`已将 ${filename} 作为设计稿引用加入输入框`);
                    }}
                    onStageUrlPrompt={(promptText) => {
                      setFigmaImportOpen(false);
                      emitLoomCanvasEvent("loom:stage-composer-context", {
                        id: "figma-url",
                        kind: "figma",
                        label: "Figma 链接",
                        hiddenContext: promptText,
                      });
                      focusComposer();
                      toast.success("已将 Figma 设计稿引用加入输入框");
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
