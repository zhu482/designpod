import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, Group, NavLink } from "@rakazo/contracts";
import { accountDisplay } from "@rakazo/core";
import { formatBillingDate } from "@rakazo/i18n/billing";
import { Button, Popover, PopoverContent, PopoverTrigger, Sidebar } from "@rakazo/ui-web";
import { PanelLeft, Plus, Search, X } from "lucide-react";
import type { ReactNode, Ref, UIEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { PasskeyOffer } from "../../../components/account/PasskeyOffer";
import { useUsageHint } from "../../../components/billing/PlanUsage";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { IconTooltip } from "../../../components/IconTooltip";
import { CreateOrganizationDialog } from "../../../components/spaces/CreateOrganizationDialog";
import { InviteDialog } from "../../../components/spaces/InviteDialog";
import { useSignOut } from "../../../lib/auth/sign-out";
import type { BotsSidebarDensity } from "../../../lib/preferences/bots-sidebar-density-pref";
import { useQueryUserId } from "../../../lib/query/query";
import { switchOrganization, useOrganizations } from "../../../lib/spaces/organizations";
import { ActivityList } from "../../space/ActivityList";
import { SpaceSearchResults } from "../../space/SpaceSearch";
import { useAppRail } from "../app-rail";
import { BotCreatePicker } from "../bots/bot-picker";
import type { ChatMenuState } from "../chat/chat-context-menu";
import type { Panel } from "../right-panel-state";
import type { SettingsSection } from "../shell-overlay-url";
import { ChatTopBarLeftSlot, useShellTopBar } from "../shell-topbar-context";
import { SidebarFooter } from "./sidebar-footer";
import { SidebarHeader } from "./sidebar-header";
import type { SidebarSearch } from "./use-sidebar-search";

/** Focuses the search box once it renders, its text selected so typing replaces it. */
export function focusSidebarSearch() {
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>('input[name="sidebar-search"]');
    input?.focus();
    input?.select();
  });
}

/**
 * Chromium keeps the top fade drawn when collapsing sections shrinks a scrolled list until it no
 * longer scrolls; replaying the fade's scroll-driven animations lets it settle at the top.
 */
function resetFadeWhenUnscrollable(event: UIEvent<HTMLDivElement>) {
  const list = event.currentTarget;
  if (list.scrollHeight > list.clientHeight) return;
  for (const animation of list.getAnimations()) {
    animation.cancel();
    animation.play();
  }
}

type User = { name?: string | null; email?: string; image?: string | null };

/** The bots sidebar: a drawer on phones, collapsible to icons elsewhere. */
export function ShellSidebar({
  scrollRef,
  isMobile,
  mobileOpen,
  setMobileOpen,
  density,
  collapsed,
  mini,
  hiddenForCanvas = false,
  setCollapsedPref,
  createMenuOpen,
  setCreateMenuOpen,
  search,
  bots,
  groups,
  collapsedSidebarSections,
  toggleSidebarSection,
  setPanel,
  navigate,
  setNewSpaceOpen,
  openAgentImport,
  setCreateBotOpen,
  chatMenu,
  roster,
  archived,
  footerLogos,
  user,
  boardEnabled,
  navLinks,
  openSettings,
  openIntegrations,
  openSkills,
  openSpaceChat,
}: {
  scrollRef: Ref<HTMLDivElement>;
  isMobile: boolean;
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
  density: BotsSidebarDensity;
  collapsed: boolean;
  mini: boolean;
  hiddenForCanvas?: boolean;
  setCollapsedPref: (collapsed: boolean) => void;
  createMenuOpen: boolean;
  setCreateMenuOpen: (open: boolean) => void;
  search: SidebarSearch;
  bots: Bot[];
  groups: Group[];
  collapsedSidebarSections: ReadonlySet<string>;
  toggleSidebarSection: (key: string) => void;
  setPanel: (panel: Panel) => void;
  navigate: (path: string) => void;
  setNewSpaceOpen: (open: boolean) => void;
  openAgentImport: () => void;
  setCreateBotOpen: (open: boolean) => void;
  chatMenu: ChatMenuState;
  roster: ReactNode;
  archived: ReactNode;
  footerLogos: Array<{ name: string; logo?: string | null }>;
  user: User | undefined;
  boardEnabled: boolean;
  navLinks: NavLink[];
  openSettings: (section: SettingsSection) => void;
  openIntegrations: () => void;
  openSkills: () => void;
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  const { t } = useLingui();
  const rail = useAppRail();
  const {
    query,
    setQuery,
    searchOpen,
    setSearchOpen,
    searchHits,
    searchLoading,
    searchError,
    retrySearch,
    showSpaceSearch,
    jumpToSearchHit,
    activityMode,
    toggleActivityMode,
    activityFilters,
    setActivityFilters,
    activityFiltersExpanded,
    setActivityFiltersExpanded,
    activityFiltersId,
    activityFilterCount,
  } = search;
  return (
    <>
      <button
        type="button"
        aria-label={t`Close navigation`}
        aria-hidden={mobileOpen ? undefined : true}
        inert={mobileOpen ? undefined : true}
        tabIndex={mobileOpen ? undefined : -1}
        onClick={() => setMobileOpen(false)}
        className={`absolute inset-y-0 end-0 start-[min(calc(100%-48px),316px)] z-30 bg-overlay transition-opacity duration-150 ease-out motion-reduce:transition-none md:hidden ${
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      {hiddenForCanvas && !isMobile ? null : !isMobile && collapsed ? (
        <CollapsedSidebarTrigger
          bots={bots}
          createMenuOpen={createMenuOpen}
          setCreateMenuOpen={setCreateMenuOpen}
          setCollapsedPref={setCollapsedPref}
          setMobileSidebarOpen={setMobileOpen}
          setPanel={setPanel}
          navigate={navigate}
          setNewSpaceOpen={setNewSpaceOpen}
          openAgentImport={openAgentImport}
          setCreateBotOpen={setCreateBotOpen}
          query={query}
          setQuery={setQuery}
          setSearchOpen={setSearchOpen}
          showSpaceSearch={showSpaceSearch}
          searchHits={searchHits}
          searchLoading={searchLoading}
          searchError={searchError}
          retrySearch={retrySearch}
          jumpToSearchHit={jumpToSearchHit}
          chatMenu={chatMenu}
          roster={roster}
        />
      ) : (
        <Sidebar
          collapsible={isMobile ? "none" : "icon"}
          side={document.documentElement.dir === "rtl" ? "right" : "left"}
          data-testid="bots-sidebar"
          data-space-switch="sidebar"
          inert={isMobile && !mobileOpen ? true : undefined}
          aria-hidden={isMobile && !mobileOpen ? true : undefined}
          data-bots-sidebar-density={density}
          data-collapsed={collapsed ? "true" : "false"}
          className={
            isMobile
              ? `absolute inset-y-0 start-0 z-40 flex w-[calc(100%-48px)] max-w-[316px] shrink-0 flex-col border-e border-border/50 bg-card/95 backdrop-blur-md transition-transform duration-200 ease-out motion-reduce:transition-none ${mobileOpen ? "translate-x-0" : "-translate-x-full rtl:translate-x-full"}`
              : // Align below the unified 48px titlebar and beside the slim 56px left rail (or 72px legacy rail).
                `!top-12 !h-[calc(100svh-3rem)] overflow-hidden border-e border-border/50 bg-card/65 backdrop-blur-md transition-opacity duration-200 [&>[data-slot=sidebar-inner]]:bg-transparent ${
                  rail
                    ? "data-[side=left]:!left-18 data-[side=right]:!right-18"
                    : "data-[side=left]:!left-14 data-[side=right]:!right-14"
                }`
          }
        >
          <SidebarHeader
            mini={mini}
            isMobile={isMobile}
            createMenuOpen={createMenuOpen}
            setCreateMenuOpen={setCreateMenuOpen}
            activityMode={activityMode}
            toggleActivityMode={toggleActivityMode}
            searchOpen={searchOpen}
            searchQuery={activityMode ? activityFilters.query : query}
            onSearchQueryChange={(value) => {
              if (activityMode) setActivityFilters({ ...activityFilters, query: value });
              else setQuery(value);
            }}
            onClearSearch={() => {
              if (activityMode) setActivityFilters({ ...activityFilters, query: "" });
              else setQuery("");
              setSearchOpen(false);
            }}
            activityFiltersExpanded={activityFiltersExpanded}
            onToggleActivityFilters={() => setActivityFiltersExpanded((expanded) => !expanded)}
            activityFiltersId={activityFiltersId}
            activityFilterCount={activityFilterCount}
            setBotsSidebarCollapsedPref={setCollapsedPref}
            bots={bots}
            setMobileSidebarOpen={setMobileOpen}
            setPanel={setPanel}
            navigate={navigate}
            setNewSpaceOpen={setNewSpaceOpen}
            openAgentImport={openAgentImport}
            setCreateBotOpen={setCreateBotOpen}
          />
          <div
            ref={scrollRef}
            onScroll={resetFadeWhenUnscrollable}
            className="rk-scroll scroll-fade-y scroll-fade-12 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2.5"
          >
            {showSpaceSearch && !mini ? (
              <SpaceSearchResults
                hits={searchHits}
                loading={searchLoading}
                error={searchError}
                onRetry={retrySearch}
                onSelect={(hit) => jumpToSearchHit(hit)}
                chatMenu={chatMenu}
              />
            ) : activityMode && !mini ? (
              <ActivityList
                bots={bots}
                groups={groups}
                toggledSections={collapsedSidebarSections}
                onToggleSection={toggleSidebarSection}
                onOpenBot={(bot) => {
                  setMobileOpen(false);
                  navigate(`/app/${bot.id}`);
                }}
                onOpenGroup={(group) => {
                  setMobileOpen(false);
                  navigate(`/app/g/${group.id}`);
                }}
                filters={activityFilters}
                onFiltersChange={setActivityFilters}
                filtersExpanded={activityFiltersExpanded}
                filtersId={activityFiltersId}
                onOpenRun={(run) => {
                  setMobileOpen(false);
                  if (run.groupId) navigate(`/app/g/${run.groupId}`);
                  else navigate(`/app/${run.botId}`);
                }}
              />
            ) : (
              roster
            )}
          </div>
          {/* One height limit for every shelf, so open shelves never squeeze out the chat list. */}
          <div
            className={
              mini || activityMode
                ? "hidden"
                : "rk-scroll flex max-h-[40vh] shrink-0 flex-col overflow-y-auto px-2.5 pb-1"
            }
          >
            {archived}
          </div>
          <div className={mini ? "hidden" : "contents"}>
            <PasskeyOffer />
          </div>
          <div className="md:hidden">
            <ShellSidebarFooter
              mini={mini}
              logos={footerLogos}
              user={user}
              boardEnabled={boardEnabled}
              navLinks={navLinks}
              closeMobileSidebar={() => setMobileOpen(false)}
              navigate={navigate}
              openSettings={openSettings}
              openIntegrations={openIntegrations}
              openSkills={openSkills}
              openSpaceChat={openSpaceChat}
            />
          </div>
        </Sidebar>
      )}
    </>
  );
}

function CollapsedSidebarTrigger({
  bots,
  createMenuOpen,
  setCreateMenuOpen,
  setCollapsedPref,
  setMobileSidebarOpen,
  setPanel,
  navigate,
  setNewSpaceOpen,
  openAgentImport,
  setCreateBotOpen,
  query,
  setQuery,
  setSearchOpen,
  showSpaceSearch,
  searchHits,
  searchLoading,
  searchError,
  retrySearch,
  jumpToSearchHit,
  chatMenu,
  roster,
}: {
  bots: Bot[];
  createMenuOpen: boolean;
  setCreateMenuOpen: (open: boolean) => void;
  setCollapsedPref: (collapsed: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  setPanel: (panel: Panel) => void;
  navigate: (path: string) => void;
  setNewSpaceOpen: (open: boolean) => void;
  openAgentImport: () => void;
  setCreateBotOpen: (open: boolean) => void;
  query: string;
  setQuery: (value: string) => void;
  setSearchOpen: (open: boolean) => void;
  showSpaceSearch: boolean;
  searchHits: SidebarSearch["searchHits"];
  searchLoading: boolean;
  searchError: SidebarSearch["searchError"];
  retrySearch: SidebarSearch["retrySearch"];
  jumpToSearchHit: SidebarSearch["jumpToSearchHit"];
  chatMenu: ChatMenuState;
  roster: ReactNode;
}) {
  const { t } = useLingui();
  const shellTopBar = useShellTopBar();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const pointerInsideRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openPopover = () => {
    pointerInsideRef.current = true;
    clearCloseTimer();
    setHoverOpen(true);
  };

  const scheduleClose = () => {
    pointerInsideRef.current = false;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      if (!pointerInsideRef.current) {
        setHoverOpen(false);
      }
    }, 160);
  };

  useEffect(() => () => clearCloseTimer(), []);

  const popoverVisible = hoverOpen || createMenuOpen || searchFocused;

  const triggerNode = (
    <div
      className={
        shellTopBar
          ? "app-no-drag relative hidden md:block"
          : "app-no-drag absolute start-3 top-2.5 z-30 hidden md:block"
      }
      onPointerEnter={openPopover}
      onPointerLeave={scheduleClose}
    >
      <IconTooltip label="展开 AI 助手栏" side="bottom">
        <button
          type="button"
          data-testid="restore-bots-sidebar"
          aria-label={t`Show bots`}
          aria-expanded={popoverVisible}
          onClick={() => {
            clearCloseTimer();
            setHoverOpen(false);
            setCollapsedPref(false);
          }}
          className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PanelLeft className="size-4 rtl:rotate-180" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </IconTooltip>

      {popoverVisible ? (
        <div data-testid="collapsed-sidebar-popover" className="absolute start-0 top-full pt-2">
          <div className="flex max-h-[min(460px,calc(100vh-5.5rem))] w-[276px] flex-col overflow-hidden rounded-2xl border border-white/80 bg-card/95 shadow-[0_14px_36px_rgba(20,21,24,0.10)] backdrop-blur-md dark:border-border">
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5 pb-2">
              <span className="text-[13px] font-semibold tracking-tight text-foreground">
                AI 助手
              </span>
              <div className="flex items-center gap-1">
                <IconTooltip label="固定展开助手栏">
                  <button
                    type="button"
                    aria-label="固定展开助手栏"
                    onClick={() => {
                      clearCloseTimer();
                      setHoverOpen(false);
                      setCollapsedPref(false);
                    }}
                    className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <PanelLeft className="size-3.5 rtl:rotate-180" strokeWidth={1.8} />
                  </button>
                </IconTooltip>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 px-2.5 pb-2">
              <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-2.5 text-muted-foreground transition-all focus-within:border-foreground/25 focus-within:bg-card">
                <Search
                  className="size-3.5 shrink-0 opacity-70"
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => {
                    setSearchFocused(false);
                    if (!pointerInsideRef.current) setHoverOpen(false);
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key !== "Escape" ||
                      event.nativeEvent.isComposing ||
                      event.keyCode === 229
                    ) {
                      return;
                    }
                    event.preventDefault();
                    if (query) {
                      setQuery("");
                      setSearchOpen(false);
                    } else {
                      event.currentTarget.blur();
                      setHoverOpen(false);
                    }
                  }}
                  placeholder="搜索助手或会话..."
                  aria-label={t`Search`}
                  autoComplete="off"
                  name="sidebar-search"
                  className="min-w-0 flex-1 bg-transparent text-label text-foreground placeholder:text-faint-foreground outline-none"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label={t`Clear search`}
                    onClick={() => {
                      setQuery("");
                      setSearchOpen(false);
                    }}
                    className="grid size-4 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <Popover open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
                <IconTooltip label={t`Create`}>
                  <PopoverTrigger
                    aria-label={t`Create`}
                    data-testid="create-menu-trigger"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground transition-colors hover:border-foreground/20 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Plus className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                  </PopoverTrigger>
                </IconTooltip>
                {createMenuOpen ? (
                  <PopoverContent
                    align="start"
                    side="right"
                    sideOffset={8}
                    className="app-no-drag w-auto gap-0 overflow-hidden p-0 data-closed:animate-none"
                  >
                    <BotCreatePicker
                      bots={bots}
                      onCreateBot={() => {
                        setCreateMenuOpen(false);
                        setHoverOpen(false);
                        setMobileSidebarOpen(false);
                        setCreateBotOpen(true);
                      }}
                      onImportAgent={() => {
                        setCreateMenuOpen(false);
                        setHoverOpen(false);
                        setMobileSidebarOpen(false);
                        openAgentImport();
                      }}
                      onOpenBot={(id) => {
                        setCreateMenuOpen(false);
                        setHoverOpen(false);
                        setMobileSidebarOpen(false);
                        navigate(`/app/${id}`);
                      }}
                      onCreateGroup={() => {
                        setCreateMenuOpen(false);
                        setHoverOpen(false);
                        setMobileSidebarOpen(false);
                        setPanel("create-group");
                      }}
                      onCreateSpace={() => {
                        setCreateMenuOpen(false);
                        setHoverOpen(false);
                        setMobileSidebarOpen(false);
                        setNewSpaceOpen(true);
                      }}
                    />
                  </PopoverContent>
                ) : null}
              </Popover>
            </div>

            <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {showSpaceSearch ? (
                <SpaceSearchResults
                  hits={searchHits}
                  loading={searchLoading}
                  error={searchError}
                  onRetry={retrySearch}
                  onSelect={(hit) => {
                    setHoverOpen(false);
                    jumpToSearchHit(hit);
                  }}
                  chatMenu={chatMenu}
                />
              ) : (
                roster
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );

  return shellTopBar ? (
    <ChatTopBarLeftSlot active={true}>{triggerNode}</ChatTopBarLeftSlot>
  ) : (
    triggerNode
  );
}

function ShellSidebarFooter({
  mini,
  logos,
  user,
  boardEnabled,
  navLinks,
  closeMobileSidebar,
  navigate,
  openSettings,
  openIntegrations,
  openSkills,
  openSpaceChat,
}: {
  mini: boolean;
  logos: Array<{ name: string; logo?: string | null }>;
  user: User | undefined;
  boardEnabled: boolean;
  navLinks: NavLink[];
  closeMobileSidebar: () => void;
  navigate: (path: string) => void;
  openSettings: (section: SettingsSection) => void;
  openIntegrations: () => void;
  openSkills: () => void;
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  const { t, i18n } = useLingui();
  const userId = useQueryUserId();
  const { organizations, activeOrganizationId } = useOrganizations();
  const { status: billing, showPlans } = useBilling();
  const freeUntil =
    billing?.funding === "byok" &&
    billing.byokFreeUntil &&
    new Date(billing.byokFreeUntil) > new Date()
      ? billing.byokFreeUntil
      : null;
  const usage = useUsageHint();
  const [menuOpen, setMenuOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const referral = billing?.referral;
  const [logOutError, setLogOutError] = useState<string | null>(null);
  const { signingOut, logOut } = useSignOut("/sign-in", (message) => {
    // A failed sign-out reloads the page: reopen the menu so its error shows.
    setMenuOpen(true);
    setLogOutError(message);
  });
  const { label: userName, initial: initials } = accountDisplay(user ?? {}, t`You`);
  const day = freeUntil ? formatBillingDate(freeUntil, i18n.locale || "en") : "";
  return (
    <>
      {freeUntil && !mini ? (
        <div className="mx-2.5 flex items-center justify-between gap-2 ps-2.5 text-body text-muted-foreground">
          <span className="min-w-0 truncate">
            <Trans>Free plan ends {day}</Trans>
          </span>
          {billing?.canManage ? (
            <Button variant="outline" size="sm" onClick={showPlans}>
              <Trans>Upgrade</Trans>
            </Button>
          ) : null}
        </div>
      ) : null}
      <SidebarFooter
        mini={mini}
        logos={logos}
        name={userName}
        initials={initials}
        image={user?.image}
        email={user?.email}
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open) setLogOutError(null);
        }}
        onIntegrations={() => {
          setMenuOpen(false);
          openIntegrations();
        }}
        onSkills={() => {
          setMenuOpen(false);
          openSkills();
        }}
        onBoard={
          boardEnabled
            ? () => {
                setMenuOpen(false);
                closeMobileSidebar();
                navigate("/app/board");
              }
            : undefined
        }
        links={navLinks}
        onLink={(link) => {
          setMenuOpen(false);
          closeMobileSidebar();
          navigate(`/app/x/${link.id}`);
        }}
        onSharedPages={() => {
          setMenuOpen(false);
          closeMobileSidebar();
          navigate("/review");
        }}
        onArtifacts={() => {
          setMenuOpen(false);
          closeMobileSidebar();
          navigate("/app/artifacts");
        }}
        onSettings={() => {
          setMenuOpen(false);
          openSettings("general");
        }}
        usage={usage}
        onUsage={() => {
          setMenuOpen(false);
          openSettings("usage");
        }}
        onInvite={
          referral
            ? () => {
                setMenuOpen(false);
                setInviteOpen(true);
              }
            : undefined
        }
        onLogOut={() => {
          setLogOutError(null);
          void logOut();
        }}
        signingOut={signingOut}
        logOutError={logOutError}
        organizations={organizations}
        activeOrganizationId={activeOrganizationId}
        onSwitchOrganization={(organization) => {
          setMenuOpen(false);
          if (organization.id !== activeOrganizationId)
            void switchOrganization(userId, organization, openSpaceChat);
        }}
        onCreateOrganization={() => {
          setMenuOpen(false);
          setCreatingOrganization(true);
        }}
      />
      <CreateOrganizationDialog
        open={creatingOrganization}
        onOpenChange={setCreatingOrganization}
        openSpaceChat={openSpaceChat}
      />
      {referral ? (
        <InviteDialog referral={referral} open={inviteOpen} onOpenChange={setInviteOpen} />
      ) : null}
    </>
  );
}
