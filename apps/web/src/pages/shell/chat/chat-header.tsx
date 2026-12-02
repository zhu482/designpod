import { useLingui } from "@lingui/react/macro";
import type { LoomProjectSummary } from "@loom/contracts/ipc";
import type { Bot, Group, ThreadSnapshot } from "@rakazo/contracts";
import { MEETING_CALENDAR_RETURN_PARAM } from "@rakazo/contracts";
import {
  BotAvatar,
  Button,
  GroupAvatar,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@rakazo/ui-web";
import {
  Check,
  ChevronDown,
  Gift,
  LayoutGrid,
  Menu,
  MessageSquare,
  PanelRight,
  Phone,
  Plus,
  Video,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { IconTooltip } from "../../../components/IconTooltip";
import { InviteDialog } from "../../../components/spaces/InviteDialog";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";
import { ShellTopBarSlot, useShellTopBar } from "../shell-topbar-context";

const MeetingsDialog = lazy(() => import("../meetings/meetings-dialog"));

export type WorkspaceMode = "chat" | "canvas";

/**
 * Unified 48px Titlebar Slot for Chat & Canvas (5.html styling, 100% original positions & functions):
 * - Left slot: hosts SidebarHeader (`AI 助手 ← → ◫ +`) in Chat mode, or Canvas Tab Bar (`主画布` + open tabs + `+ 新建创作文件`) in Canvas mode.
 * - Right slot: optional Call/Meetings/Invite + Bot Avatar (Canvas: bot switcher; Chat: toggle right panel) + Project Switcher dropdown + 对话 / 画布 segmented toggle + right PanelRight button.
 */
export function ChatHeader({
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  bots = [],
  loomProjects = [],
  activeLoomProjectId,
  workspaceMode = "chat",
  unseenCanvasCount = 0,
  onWorkspaceModeChange,
  onSelectBot,
  onSelectLoomProject,
  onCreateLoomProject,
  phoneCallsEnabled,
  meetingsEnabled,
  voiceReady,
  inCall,
  panelOpen,
  onOpenNavigation,
  onTogglePanel,
  onCall,
  onNewChat,
}: {
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  bots?: readonly Bot[];
  loomProjects?: readonly LoomProjectSummary[];
  activeLoomProjectId?: string;
  workspaceMode?: WorkspaceMode;
  unseenCanvasCount?: number;
  onWorkspaceModeChange?: (mode: WorkspaceMode) => void;
  onSelectBot?: (botId: string) => void;
  onSelectLoomProject?: (projectId: string) => void;
  onCreateLoomProject?: () => void;
  phoneCallsEnabled: boolean;
  meetingsEnabled?: boolean;
  voiceReady: boolean;
  inCall: boolean;
  panelOpen: boolean;
  onOpenNavigation: () => void;
  onTogglePanel: () => void;
  onCall: (bot: Bot) => void;
  onNewChat?: () => void;
}) {
  const { t } = useLingui();
  const referral = useBilling().status?.referral;
  const [inviteOpen, setInviteOpen] = useState(false);
  const [botMenuOpen, setBotMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const shellTopBar = useShellTopBar();
  const setChatLeftSlotElement = shellTopBar?.setChatLeftSlotElement;
  const bindChatLeftSlot = useCallback(
    (node: HTMLDivElement | null) => {
      setChatLeftSlotElement?.(node);
    },
    [setChatLeftSlotElement],
  );
  const macChrome = windowChromeKind(desktopBridge()) === "darwin";
  const visibleBots = bots.filter((bot) => !bot.archivedAt);

  const chatName = inGroup
    ? (activeGroup?.name ?? activeSnapshot?.groupName ?? t`Group`)
    : (active?.name ?? "AI 助手");
  const activeProject =
    loomProjects.find((p) => p.id === activeLoomProjectId) ?? loomProjects[0] ?? null;
  const activeProjectLabel = activeProject?.title || "默认项目";

  return (
    <>
      <ShellTopBarSlot owner="chat" fallbackTestId="chat-header">
        {/* Left: Mobile drawer trigger + contextual left slot (Chat: AI 助手 controls; Canvas: 主画布 + detail tabs + '+' new file) */}
        <div
          data-testid="chat-header-left"
          className="app-no-drag flex min-w-0 flex-1 items-center gap-1.5"
        >
          {!shellTopBar && macChrome ? <WindowChrome className="md:hidden" /> : null}
          <Button
            variant="ghost"
            size="icon-sm"
            data-navigation-trigger=""
            aria-label={t`Open navigation`}
            onClick={onOpenNavigation}
            className="size-8 shrink-0 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground md:hidden"
          >
            <Menu strokeWidth={1.75} className="size-4" />
          </Button>

          <div
            ref={bindChatLeftSlot}
            data-testid="chat-topbar-left-slot"
            className="flex min-w-0 flex-1 items-center gap-1.5"
          />
        </div>

        {/* Right: Exact original right-anchored control group styled in clean 5.html 48px pill rhythm */}
        <div
          data-testid="chat-header-right"
          className="app-no-drag flex shrink-0 items-center justify-end gap-1.5"
        >
          {phoneCallsEnabled && !inGroup && active ? (
            <IconTooltip label={inCall ? t`Open call` : t`Call`}>
              <button
                type="button"
                data-testid="call-button"
                aria-label={inCall ? t`Open call` : t`Call`}
                onClick={() => onCall(active)}
                data-active={inCall ? "" : undefined}
                data-voice-ready={voiceReady ? "" : undefined}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Phone strokeWidth={1.75} className="size-4" />
              </button>
            </IconTooltip>
          ) : null}

          {meetingsEnabled && !inGroup && active ? (
            <MeetingsControl key={active.id} botId={active.id} />
          ) : null}

          {referral && !inGroup && active ? (
            <IconTooltip label={t`Invite a friend`}>
              <button
                type="button"
                aria-label={t`Invite a friend`}
                onClick={() => setInviteOpen(true)}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Gift strokeWidth={1.75} className="size-4" />
              </button>
            </IconTooltip>
          ) : null}

          {/* Right control cluster: Bot Avatar + Project Switcher + divider + 对话/画布 */}
          <div className="flex h-8 max-w-full items-center gap-1">
            {/* Clickable Bot Avatar -> in canvas mode opens bot switcher popover; in chat mode toggles right panel */}
            {inGroup || active ? (
              workspaceMode === "canvas" ? (
                <Popover open={botMenuOpen} onOpenChange={setBotMenuOpen}>
                  <IconTooltip label={`${chatName} · 点击切换助手`}>
                    <PopoverTrigger
                      data-testid="bot-switcher-trigger"
                      aria-label="切换助手"
                      className="relative flex size-8 shrink-0 items-center justify-center rounded-full transition-colors duration-120 hover:bg-secondary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {inGroup ? (
                        <GroupAvatar
                          members={activeSnapshot?.members ?? activeGroup?.members ?? []}
                          size={22}
                        />
                      ) : active ? (
                        <BotAvatar
                          avatarSet={active.avatarSet}
                          color={active.color}
                          identity={active.id}
                          size={22}
                          status={active.status}
                        />
                      ) : null}
                      <span
                        aria-hidden="true"
                        className="absolute end-0.5 bottom-0.5 size-2 rounded-full bg-success ring-2 ring-card"
                      />
                    </PopoverTrigger>
                  </IconTooltip>
                  {botMenuOpen ? (
                    <PopoverContent
                      align="end"
                      sideOffset={8}
                      className="w-60 gap-0 rounded-2xl border border-border/80 bg-popover/95 p-1.5 shadow-[0_12px_36px_rgba(20,21,24,0.10)] backdrop-blur-md data-closed:animate-none"
                    >
                      <div className="px-2.5 py-1.5 text-[11px] font-medium text-faint-foreground">
                        切换助手
                      </div>
                      <div className="max-h-64 overflow-y-auto">
                        {visibleBots.map((bot) => {
                          const isCurrent = !inGroup && bot.id === active?.id;
                          return (
                            <button
                              key={bot.id}
                              type="button"
                              onClick={() => {
                                setBotMenuOpen(false);
                                onSelectBot?.(bot.id);
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <BotAvatar
                                  avatarSet={bot.avatarSet}
                                  color={bot.color}
                                  identity={bot.id}
                                  size={22}
                                  status={bot.status}
                                />
                                <span className="truncate font-medium" dir="auto">
                                  {bot.name}
                                </span>
                              </span>
                              {isCurrent ? (
                                <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2} />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                      {onNewChat ? (
                        <>
                          <div className="my-1 h-px bg-border/60" />
                          <button
                            type="button"
                            onClick={() => {
                              setBotMenuOpen(false);
                              onNewChat();
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-start text-body-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <Plus className="size-3.5" />
                            <span>新建助手</span>
                          </button>
                        </>
                      ) : null}
                    </PopoverContent>
                  ) : null}
                </Popover>
              ) : (
                <IconTooltip label={`${chatName} · 点击切换助手主页`}>
                  <button
                    type="button"
                    data-testid="bot-settings-trigger"
                    aria-expanded={panelOpen}
                    onClick={onTogglePanel}
                    className="relative flex size-8 shrink-0 items-center justify-center rounded-full transition-colors duration-120 hover:bg-secondary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {inGroup ? (
                      <GroupAvatar
                        members={activeSnapshot?.members ?? activeGroup?.members ?? []}
                        size={22}
                      />
                    ) : active ? (
                      <BotAvatar
                        avatarSet={active.avatarSet}
                        color={active.color}
                        identity={active.id}
                        size={22}
                        status={active.status}
                      />
                    ) : null}
                    <span
                      aria-hidden="true"
                      className="absolute end-0.5 bottom-0.5 size-2 rounded-full bg-success ring-2 ring-card"
                    />
                  </button>
                </IconTooltip>
              )
            ) : null}

            {/* Active Real Loom Project Dropdown (stays on right, exact original position & function) */}
            <Popover open={projectMenuOpen} onOpenChange={setProjectMenuOpen}>
              <PopoverTrigger
                aria-label="切换当前项目"
                data-testid="project-switcher-trigger"
                className="flex h-8 max-w-[160px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-foreground transition-colors duration-120 hover:bg-secondary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-[200px]"
              >
                <span className="truncate" dir="auto">
                  {activeProjectLabel}
                </span>
                <ChevronDown
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </PopoverTrigger>
              {projectMenuOpen ? (
                <PopoverContent
                  align="end"
                  sideOffset={8}
                  className="w-64 gap-0 rounded-2xl border border-border/80 bg-popover/95 p-1.5 shadow-[0_12px_36px_rgba(20,21,24,0.10)] backdrop-blur-md data-closed:animate-none"
                >
                  <div className="px-2.5 py-1.5 text-[11px] font-medium text-faint-foreground">
                    {chatName} 的项目
                  </div>
                  {loomProjects.length > 0 ? (
                    loomProjects.map((project) => {
                      const isCurrent = project.id === activeProject?.id;
                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => {
                            setProjectMenuOpen(false);
                            onSelectLoomProject?.(project.id);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`size-2 shrink-0 rounded-full ${
                                isCurrent ? "bg-success" : "bg-border"
                              }`}
                            />
                            <span className="min-w-0">
                              <span className="block truncate font-medium">{project.title}</span>
                              <span className="block truncate text-[11px] text-faint-foreground">
                                {project.cardCount} 张卡片
                                {project.deliverableCount
                                  ? ` · ${project.deliverableCount} 定稿`
                                  : ""}
                              </span>
                            </span>
                          </span>
                          {isCurrent ? (
                            <Check className="size-3.5 shrink-0 text-foreground" strokeWidth={2} />
                          ) : null}
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2.5 py-2 text-label text-muted-foreground">
                      {activeProjectLabel}
                    </div>
                  )}
                  {onCreateLoomProject ? (
                    <>
                      <div className="my-1 border-t border-border/70" />
                      <button
                        type="button"
                        onClick={() => {
                          setProjectMenuOpen(false);
                          onCreateLoomProject();
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-start text-body-sm font-medium text-foreground transition-colors hover:bg-muted"
                      >
                        <Plus className="size-3.5 text-muted-foreground" strokeWidth={2} />
                        <span>新建项目</span>
                      </button>
                    </>
                  ) : null}
                </PopoverContent>
              ) : null}
            </Popover>

            {/* Hairline vertical divider */}
            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border/70" />

            {/* Segmented Mode Toggle: 对话 / 画布 */}
            <div
              role="tablist"
              aria-label="工作模式切换"
              className="flex h-8 items-center gap-0.5 rounded-full bg-secondary/90 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === "chat"}
                data-testid="mode-tab-chat"
                onClick={() => onWorkspaceModeChange?.("chat")}
                className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  workspaceMode === "chat"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <MessageSquare className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                <span>对话</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === "canvas"}
                data-testid="mode-tab-canvas"
                onClick={() => onWorkspaceModeChange?.("canvas")}
                className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  workspaceMode === "canvas"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <LayoutGrid className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                <span>画布</span>
                {workspaceMode === "chat" && unseenCanvasCount > 0 ? (
                  <span
                    data-testid="canvas-sync-badge"
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground/10 px-1 text-[10px] font-semibold tabular-nums text-foreground"
                  >
                    {unseenCanvasCount > 99 ? "+99+" : `+${unseenCanvasCount}`}
                  </span>
                ) : null}
              </button>
            </div>
          </div>

          {workspaceMode === "chat" && !panelOpen ? (
            <IconTooltip label="展开助手主页">
              <button
                type="button"
                data-testid="right-workspace-toggle"
                aria-label="展开助手主页"
                onClick={onTogglePanel}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PanelRight className="size-4" strokeWidth={1.75} />
              </button>
            </IconTooltip>
          ) : null}
        </div>
      </ShellTopBarSlot>

      {referral ? (
        <InviteDialog referral={referral} open={inviteOpen} onOpenChange={setInviteOpen} />
      ) : null}
    </>
  );
}

function MeetingsControl({ botId }: { botId: string }) {
  const { t } = useLingui();
  const { botId: routeBotId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const returningToCalendar =
    routeBotId === botId && searchParams.get(MEETING_CALENDAR_RETURN_PARAM) === "1";
  const [view, setView] = useState<"closed" | "meetings" | "calendar">(
    returningToCalendar ? "calendar" : "closed",
  );
  useEffect(() => {
    if (!returningToCalendar) return;
    const next = new URLSearchParams(searchParams);
    next.delete(MEETING_CALENDAR_RETURN_PARAM);
    setSearchParams(next, { replace: true });
  }, [returningToCalendar, searchParams, setSearchParams]);
  return (
    <>
      <IconTooltip label={t`Meetings`}>
        <button
          type="button"
          aria-label={t`Meetings`}
          onClick={() => setView("meetings")}
          className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Video strokeWidth={1.75} className="size-4" />
        </button>
      </IconTooltip>
      {view !== "closed" ? (
        <Suspense>
          <MeetingsDialog
            botId={botId}
            showCalendar={view === "calendar"}
            onClose={() => setView("closed")}
          />
        </Suspense>
      ) : null}
    </>
  );
}
