import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { BotAvatarSet, LabFeature, SpaceMemoryConfig } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Layers, Search, User, X, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlanUsage } from "../../components/billing/PlanUsage";
import {
  CloudComputerSizes,
  useCloudComputers,
} from "../../components/computers/CloudComputerSizes";
import {
  ComputerDeviceSettings,
  userDevicesQuery,
  useThisComputer,
} from "../../components/computers/ComputerDeviceSettings";
import { computersAreUnavailable } from "../../components/computers/ComputersUnavailableHint";
import { ApprovalRulesSettings } from "../../components/settings/ApprovalRulesSettings";
import { SETTINGS_CONTENT_WIDTH } from "../../components/settings/SettingsRows";
import { VaultSettings } from "../../components/vault/VaultSettings";
import { canChooseOwnComputer } from "../../lib/computers/computer-sandbox";
import { desktopBridge } from "../../lib/platform/desktop";
import { useQueryUserId } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { ModelSettingsOverlay } from "../model-settings/ModelSettingsOverlay";
import type { SettingsSpace } from "../shell/create-delete-dialogs";
import type { SettingsSection } from "../shell/shell-overlay-url";
import { ShellTopBarSlot, useShellTopBar } from "../shell/shell-topbar-context";
import { ComputerSettingsPanel } from "./AccountSettingsOverlay";
import { BillingSettingsPanel } from "./BillingSettingsPanel";
import { LabsSettingsPanel } from "./LabsSettingsPanel";
import {
  LoomNotificationChannelsPanel,
  MessagingAppsReadinessCard,
} from "./LoomNotificationChannelsPanel";
import {
  LoomAgentDockPanel,
  LoomAppBehaviorPanel,
  LoomAppearancePanel,
  LoomComputerUsePanel,
  LoomGeneralPanel,
  LoomNotificationsPanel,
  LoomProfilePanel,
  LoomUpdatesPanel,
} from "./LoomPersonalSettingsPanels";
import { LoomScreenshotSettingsPanel } from "./LoomScreenshotSettingsPanel";
import {
  LoomAuditLogDirectPanel,
  LoomBotDefaultsPanel,
  LoomBrowserProfilesPanel,
  LoomMembersDirectPanel,
  LoomMigrationPanel,
  LoomPersonalityPanel,
  LoomRemoteDesktopPanel,
  LoomSitesSettingsPanel,
  LoomStorageSettingsPanel,
  LoomWorkspaceGeneralPanel,
} from "./LoomWorkspaceSettingsPanels";
import { MemorySettingsOverlay } from "./MemorySettingsOverlay";
import { MessagingSettingsPanel } from "./MessagingSettingsPanel";
import type { OrganizationPage } from "./OrganizationSettingsPanel";
import { OrganizationOptionsMenu, OrganizationSettingsPanel } from "./OrganizationSettingsPanel";
import { PaymentWalletSettingsPanel } from "./PaymentWalletSettingsPanel";
import { SpaceSettingsPanel } from "./SpaceSettingsPanel";
import { SpacesSettingsPanel } from "./SpacesSettingsPanel";
import type { SettingsNavItem } from "./settings-nav";
import { settingsScopeForSection, useSettingsNavItems } from "./settings-nav";
import { UsageSettingsPanel } from "./UsageSettingsPanel";
import { VoiceSettingsOverlay } from "./VoiceSettingsOverlay";

export function SettingsOverlay({
  space,
  spaces = [],
  onOpenSpace,
  onNewSpace,
  onRenameSpace,
  onDeleteSpace,
  email,
  name,
  section: requestedSection,
  onSectionChange,
  onNameSaved,
  timezone,
  onTimezoneChange,
  botAvatarSet,
  onBotAvatarSetChange,
  onAccountImported,
  onImportAgent,
  labs,
  labsAvailable,
  onLabsChange,
  billingEnabled = false,
  sandboxProvider,
  onSandboxProviderChange,
  canConfigureComputers = false,
  computerSettingsEnabled = false,
  messagingEnabled = false,
  paymentWalletProvider = null,
  memoryConfig,
  onMemoryConfigChange,
  onClose,
  onVoiceStatusMaybeChanged,
  onLeftSpace,
  shellRpc,
}: {
  /** The space the Space page edits; it need not be the selected space. */
  space?: SettingsSpace | null;
  spaces?: { id: string; name: string }[];
  onOpenSpace?: (spaceId: string) => void;
  onNewSpace?: () => void;
  onRenameSpace?: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  email?: string | null;
  name: string;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onNameSaved?: () => Promise<void>;
  timezone: string | null;
  onTimezoneChange: (timezone: string, client: RpcClient) => Promise<void>;
  botAvatarSet?: BotAvatarSet;
  onBotAvatarSetChange?: (set: BotAvatarSet) => Promise<void>;
  onAccountImported?: () => Promise<void>;
  onImportAgent?: () => void;
  labs: readonly LabFeature[];
  /** The Labs features this account can switch; Labs is hidden when there are none. */
  labsAvailable: readonly LabFeature[];
  onLabsChange: (labs: LabFeature[], client: RpcClient) => Promise<void>;
  billingEnabled?: boolean;
  sandboxProvider?: string | null;
  onSandboxProviderChange?: (sandboxProvider: string) => void;
  /** Admins choose where new computers run. */
  canConfigureComputers?: boolean;
  computerSettingsEnabled?: boolean;
  messagingEnabled?: boolean;
  /** The wallet this deployment lets bots spend from; none hides Wallet. */
  paymentWalletProvider?: { id: string; name: string } | null;
  memoryConfig: SpaceMemoryConfig | null | undefined;
  onMemoryConfigChange: (config: SpaceMemoryConfig | null) => void;
  onClose: () => void;
  onVoiceStatusMaybeChanged?: () => void | Promise<void>;
  /** After leaving a space, with the space the server moved this person to. */
  onLeftSpace?: (spaceId: string, activeSpaceId: string) => void;
  /** Pinned to the space this window shows; billing acts on it. */
  shellRpc: RpcClient;
}) {
  const { t, i18n } = useLingui();
  const shellTopBar = useShellTopBar();
  const panelRef = useRef<HTMLDivElement>(null);
  // State, not a ref: the overflow watcher must follow the nav when it remounts.
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const [navOverflow, setNavOverflow] = useState({ previous: false, next: false });
  const usageRef = useRef<HTMLDivElement>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [organizationPage, setOrganizationPage] = useState<OrganizationPage>("main");
  const [modelsDetail, setModelsDetail] = useState<{ title: string; onBack: () => void } | null>(
    null,
  );
  // A new object holds the hint for another four seconds; null lets it go.
  const [recoveryHold, setRecoveryHold] = useState<object | null>(null);
  const keepComputerRecovery = recoveryHold !== null;
  const showComputerSetup =
    computerSettingsEnabled &&
    (canConfigureComputers ||
      canChooseOwnComputer(sandboxProvider) ||
      keepComputerRecovery ||
      computersAreUnavailable(sandboxProvider));
  const cloud = useCloudComputers();
  const devices = useQuery(userDevicesQuery(useQueryUserId()));
  const { thisComputer, plainHttp } = useThisComputer();
  const showComputer =
    showComputerSetup ||
    (cloud.data?.computers.length ?? 0) > 0 ||
    cloud.isError ||
    (devices.data?.length ?? 0) > 0 ||
    devices.isError ||
    thisComputer !== null ||
    plainHttp;
  const showUpdates = Boolean(desktopBridge()?.update);
  // A section that isn't available yet (billing before its flag loads) shows General until it is.
  const section =
    (requestedSection === "billing" && !billingEnabled) ||
    (requestedSection === "wallet" && !paymentWalletProvider) ||
    (requestedSection === "labs" && labsAvailable.length === 0)
      ? "general"
      : requestedSection;
  const panelBusy = memoryBusy || voiceBusy;
  // Only a space's own page binds to it; every other section, memory included, acts on the
  // space the app is showing.
  const spaceId = section === "space" ? (space?.id ?? null) : undefined;
  const releaseComputerRecovery = useCallback(() => setRecoveryHold(null), []);
  const holdComputerRecovery = useCallback(() => setRecoveryHold({}), []);
  useTimeout(releaseComputerRecovery, recoveryHold ? 4000 : null, recoveryHold);

  useEffect(() => {
    if (section !== "computer") releaseComputerRecovery();
  }, [section, releaseComputerRecovery]);

  useEffect(() => {
    if (section !== "organization") setOrganizationPage("main");
    if (section !== "models") setModelsDetail(null);
  }, [section]);

  useEffect(() => {
    if (section === "usage") usageRef.current?.focus({ preventScroll: true });
  }, [section]);

  const navItems = useSettingsNavItems({
    messaging: messagingEnabled,
    wallet: Boolean(paymentWalletProvider),
    computer: showComputer,
    billing: billingEnabled,
    updates: showUpdates,
    labs: labsAvailable.length > 0,
  });
  const isZh = i18n.locale.startsWith("zh");
  const [searchQuery, setSearchQuery] = useState("");
  const navScope = settingsScopeForSection(section);
  const trimmedSearch = searchQuery.trim().toLowerCase();

  const filteredSearchItems = useMemo(() => {
    if (!trimmedSearch) return [];
    return navItems.filter((item) => {
      const haystack = [item.label, item.description ?? "", ...(item.keywords ?? [])]
        .join(" ")
        .toLowerCase();
      return haystack.includes(trimmedSearch);
    });
  }, [navItems, trimmedSearch]);

  const personalCoreItems = useMemo(
    () => navItems.filter((item) => item.group === "core"),
    [navItems],
  );
  const personalAccountItems = useMemo(
    () => navItems.filter((item) => item.group === "account"),
    [navItems],
  );
  const personalDeviceItems = useMemo(
    () => navItems.filter((item) => item.group === "device"),
    [navItems],
  );
  const workspaceTopItems = useMemo(
    () => navItems.filter((item) => item.group === "workspace_top"),
    [navItems],
  );
  const workspaceBotItems = useMemo(
    () => navItems.filter((item) => item.group === "workspace_bots"),
    [navItems],
  );
  const workspacePeopleItems = useMemo(
    () => navItems.filter((item) => item.group === "workspace_people"),
    [navItems],
  );
  const workspaceSystemItems = useMemo(
    () => navItems.filter((item) => item.group === "workspace_system"),
    [navItems],
  );
  const workspaceItems = useMemo(
    () => [
      ...workspaceTopItems,
      ...workspaceBotItems,
      ...workspacePeopleItems,
      ...workspaceSystemItems,
    ],
    [workspaceTopItems, workspaceBotItems, workspacePeopleItems, workspaceSystemItems],
  );

  const measureNav = () => {
    if (!nav) return;
    const offset = Math.abs(nav.scrollLeft);
    setNavOverflow({
      previous: offset > 1,
      next: nav.scrollWidth - nav.clientWidth - offset > 1,
    });
  };
  useEventListener(nav, "scroll", measureNav);
  useEffect(() => {
    if (!nav) return;
    const isDesktop =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(min-width: 768px)").matches;
    if (isDesktop) return;
    const revealSection = () => {
      if (nav.scrollWidth > nav.clientWidth) {
        nav.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({
          block: "nearest",
          inline: "nearest",
        });
      }
      measureNav();
    };
    revealSection();
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(revealSection);
    observer?.observe(nav);
    return () => observer?.disconnect();
  }, [nav, i18n.locale]);

  function scrollSections(direction: number) {
    if (!nav) return;
    const rtl = getComputedStyle(nav).direction === "rtl";
    nav.scrollBy({ left: nav.clientWidth * 0.75 * direction * (rtl ? -1 : 1), behavior: "smooth" });
  }

  const sectionTitle =
    section === "space"
      ? (space?.name ?? t`Space`)
      : (navItems.find((item) => item.id === section)?.label ??
        (section === "general" ? t`General` : t`Settings`));

  const sectionDescription =
    section === "space" ? undefined : navItems.find((item) => item.id === section)?.description;

  const closeLabel =
    section === "models"
      ? t`Close model settings`
      : section === "memory"
        ? t`Close memory settings`
        : section === "voice"
          ? t`Close voice settings`
          : t`Close user settings`;

  async function refreshVoiceStatus() {
    await onVoiceStatusMaybeChanged?.();
  }

  // Leaving is immediate, so the URL updates in the same tick; voice readiness refreshes behind it.
  function leaveSettings(next: () => void) {
    if (panelBusy) return;
    void refreshVoiceStatus();
    next();
  }

  function requestClose() {
    leaveSettings(onClose);
  }

  const scopeItemCount = useMemo(
    () =>
      navScope === "workspace"
        ? workspaceItems.length
        : personalCoreItems.length + personalAccountItems.length + personalDeviceItems.length,
    [
      navScope,
      workspaceItems.length,
      personalCoreItems.length,
      personalAccountItems.length,
      personalDeviceItems.length,
    ],
  );

  function renderNavButton(item: SettingsNavItem) {
    const Icon = item.icon;
    // Legacy/nested sections map cleanly to their top-level parent item in the nav.
    const normalizedSection =
      section === "space" || section === "spaces" || section === "organization"
        ? "workspace-general"
        : section;
    const active = item.id === normalizedSection;
    return (
      <button
        key={item.id}
        type="button"
        data-testid={`settings-nav-${item.id}`}
        aria-current={active ? "page" : undefined}
        disabled={panelBusy}
        onClick={() => onSectionChange(item.id)}
        className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-start text-[12px] transition-colors duration-120 disabled:pointer-events-none disabled:opacity-50 ${
          active
            ? "border border-border/60 bg-card font-medium text-foreground shadow-xs dark:bg-accent dark:shadow-none"
            : "border border-transparent font-normal text-muted-foreground hover:bg-card/70 hover:text-foreground dark:hover:bg-accent/60"
        }`}
      >
        <Icon className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="whitespace-nowrap">{item.label}</span>
      </button>
    );
  }

  const activeModelsDetail = section === "models" ? modelsDetail : null;
  const scopeHeading =
    navScope === "workspace" && !trimmedSearch
      ? isZh
        ? "工作区设置"
        : "Workspace"
      : isZh
        ? "个人设置"
        : t`Settings`;
  const topbarSubtitle = activeModelsDetail
    ? `${sectionTitle} · ${activeModelsDetail.title}`
    : sectionTitle;

  const headerContent = (
    <div
      data-testid="settings-header"
      className="mx-auto flex w-full max-w-3xl items-start justify-between gap-4"
    >
      <div className="flex min-w-0 items-center gap-2">
        {section === "space" || activeModelsDetail ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="-ms-2 shrink-0 rounded-full"
            aria-label={t`Back`}
            disabled={panelBusy}
            onClick={() =>
              activeModelsDetail ? activeModelsDetail.onBack() : onSectionChange("spaces")
            }
          >
            <ChevronLeft className="rtl:rotate-180" />
          </Button>
        ) : null}
        <div className="min-w-0">
          {activeModelsDetail ? (
            <h2
              data-testid="settings-provider-breadcrumb"
              className="flex min-w-0 flex-wrap items-center gap-1.5 text-[22px] leading-[28px] font-semibold tracking-[-0.02em] text-foreground"
            >
              <button
                type="button"
                onClick={activeModelsDetail.onBack}
                className="shrink-0 rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {sectionTitle}
              </button>
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                aria-hidden
              />
              <span className="min-w-0 truncate text-foreground">{activeModelsDetail.title}</span>
            </h2>
          ) : (
            <h2 className="break-words text-[22px] leading-[28px] font-semibold tracking-[-0.02em] text-foreground">
              {sectionTitle}
            </h2>
          )}
          {sectionDescription && !activeModelsDetail ? (
            <p className="mt-0.5 text-[12px] leading-[18px] text-muted-foreground">
              {sectionDescription}
            </p>
          ) : null}
        </div>
      </div>
      {!shellTopBar ? (
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 py-1 text-[12px] font-medium text-muted-foreground shadow-xs sm:inline-flex dark:shadow-none">
            <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
            <span>{isZh ? "已自动保存" : t`Auto-saved`}</span>
          </span>
          {section === "organization" && organizationPage === "main" ? (
            <OrganizationOptionsMenu onActivityLog={() => setOrganizationPage("log")} />
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={closeLabel}
            disabled={panelBusy}
            onClick={requestClose}
            className="size-8 rounded-full border border-border/70 bg-card text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground dark:shadow-none"
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      data-testid="user-settings"
      data-settings-section={section}
      className="relative z-10 flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent outline-none md:flex-row"
    >
      {/* Unified 48px Titlebar Slot (5.html #topbar-settings) */}
      {shellTopBar ? (
        <ShellTopBarSlot owner="settings">
          <div className="app-no-drag flex min-w-0 items-center gap-3">
            <span className="shrink-0 text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
              {scopeHeading}
            </span>
            <span className="truncate text-[12px] text-muted-foreground whitespace-nowrap">
              {topbarSubtitle}
            </span>
          </div>

          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <span className="hidden h-7 items-center gap-1.5 rounded-full bg-secondary/80 px-2.5 text-[12px] font-medium text-muted-foreground whitespace-nowrap sm:inline-flex">
              <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
              <span>{isZh ? "已自动保存" : t`Auto-saved`}</span>
            </span>
            {section === "organization" && organizationPage === "main" ? (
              <OrganizationOptionsMenu onActivityLog={() => setOrganizationPage("log")} />
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={closeLabel}
              disabled={panelBusy}
              onClick={requestClose}
              className="size-8 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <XIcon className="size-4" />
            </Button>
          </div>
        </ShellTopBarSlot>
      ) : null}

      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 bg-background/90 px-3 md:contents">
        {/* Reserve arrow space so showing controls does not change the overflow measurement. */}
        <Button
          variant="ghost"
          size="icon-sm"
          className={`shrink-0 md:hidden ${navOverflow.previous || navOverflow.next ? "" : "invisible"}`}
          aria-label={t`Previous settings sections`}
          disabled={!navOverflow.previous || panelBusy}
          onClick={() => scrollSections(-1)}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <nav
          ref={setNav}
          data-testid="settings-nav"
          aria-label={t`Settings`}
          className="flex min-w-0 flex-1 flex-row gap-1 overflow-x-auto py-3 md:w-56 md:shrink-0 md:flex-none md:flex-col md:overflow-hidden md:border-e md:border-border/50 md:bg-card/65 md:p-3 md:backdrop-blur-md"
        >
          <div className="mb-2.5 hidden flex-col gap-2 md:flex">
            {!shellTopBar ? (
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="truncate text-[16px] leading-[22px] font-semibold tracking-[-0.015em] text-foreground">
                  {scopeHeading}
                </span>
                <span className="rounded-full border border-border/60 bg-card px-2 py-0.5 font-mono text-[12px] text-muted-foreground tabular-nums">
                  {scopeItemCount}
                </span>
              </div>
            ) : null}

            <div className="flex h-8 w-full items-center gap-2 rounded-full border border-border/70 bg-card px-3 transition-colors focus-within:border-foreground/25 focus-within:ring-1 focus-within:ring-border">
              <Search
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label={isZh ? "搜索设置项" : "Search settings"}
                value={searchQuery}
                data-testid="settings-search-input"
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && searchQuery) {
                    event.preventDefault();
                    setSearchQuery("");
                  }
                }}
                placeholder={isZh ? "搜索设置项..." : "Search settings..."}
                className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-[12px] text-foreground placeholder:text-muted-foreground/80 outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label={isZh ? "清除搜索" : "Clear search"}
                  onClick={() => setSearchQuery("")}
                  className="flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="rk-scroll flex min-h-0 flex-row gap-1 md:flex-1 md:flex-col md:overflow-y-auto md:pe-0.5">
            {trimmedSearch ? (
              filteredSearchItems.length > 0 ? (
                filteredSearchItems.map(renderNavButton)
              ) : (
                <div className="hidden px-3 py-6 text-center text-body-sm text-muted-foreground md:block">
                  {isZh ? "没有匹配的设置项" : "No matching settings"}
                </div>
              )
            ) : navScope === "workspace" ? (
              <>
                <div className="flex flex-row gap-1 md:flex-col">
                  {workspaceTopItems.map(renderNavButton)}
                </div>

                {workspaceBotItems.length > 0 ? (
                  <div className="contents md:mt-4 md:flex md:flex-col md:gap-0.5">
                    <div className="hidden px-2.5 pb-1 text-[12px] font-medium text-muted-foreground md:block">
                      {isZh ? "助手" : "Assistants"}
                    </div>
                    {workspaceBotItems.map(renderNavButton)}
                  </div>
                ) : null}

                {workspacePeopleItems.length > 0 ? (
                  <div className="contents md:mt-4 md:flex md:flex-col md:gap-0.5">
                    <div className="hidden px-2.5 pb-1 text-[12px] font-medium text-muted-foreground md:block">
                      {isZh ? "人员" : "People"}
                    </div>
                    {workspacePeopleItems.map(renderNavButton)}
                  </div>
                ) : null}

                {workspaceSystemItems.length > 0 ? (
                  <div className="contents md:mt-4 md:flex md:flex-col md:gap-0.5">
                    <div className="hidden px-2.5 pb-1 text-[12px] font-medium text-muted-foreground md:block">
                      {isZh ? "工作区" : "Workspace"}
                    </div>
                    {workspaceSystemItems.map(renderNavButton)}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className="flex flex-row gap-1 md:flex-col">
                  <div className="hidden px-2.5 pb-1 text-[12px] font-medium text-muted-foreground md:block">
                    {isZh ? "基础偏好" : "Core"}
                  </div>
                  {personalCoreItems.map(renderNavButton)}
                </div>

                {personalAccountItems.length > 0 ? (
                  <div className="contents md:mt-4 md:flex md:flex-col md:gap-0.5">
                    <div className="hidden px-2.5 pb-1 text-[12px] font-medium text-muted-foreground md:block">
                      {isZh ? "账号与配额" : "Account & Quota"}
                    </div>
                    {personalAccountItems.map(renderNavButton)}
                  </div>
                ) : null}

                {personalDeviceItems.length > 0 ? (
                  <div className="contents md:mt-4 md:flex md:flex-col md:gap-0.5">
                    <div className="hidden px-2.5 pb-1 text-[12px] font-medium text-muted-foreground md:block">
                      {isZh ? "这台电脑" : "This computer"}
                    </div>
                    {personalDeviceItems.map(renderNavButton)}
                  </div>
                ) : null}
              </>
            )}
          </div>

          {!trimmedSearch ? (
            <div className="mt-3 hidden pt-2 md:block">
              {navScope === "personal" ? (
                <button
                  type="button"
                  data-testid="settings-open-workspace"
                  disabled={panelBusy}
                  onClick={() => onSectionChange("models")}
                  className="flex w-full items-center justify-between gap-2 rounded-2xl border border-border/60 bg-card px-3 py-2.5 text-start shadow-[0_2px_8px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-secondary/60 dark:shadow-none"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Layers className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {space?.name
                        ? isZh
                          ? `${space.name} · 工作区设置`
                          : `${space.name} Settings`
                        : isZh
                          ? "工作区设置"
                          : "Workspace settings"}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="settings-bottom-personal"
                  disabled={panelBusy}
                  onClick={() => onSectionChange("general")}
                  className="flex w-full items-center justify-between gap-2 rounded-2xl border border-border/60 bg-card px-3 py-2.5 text-start shadow-[0_2px_8px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-secondary/60 dark:shadow-none"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <User className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {isZh ? "个人设置" : "Personal settings"}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              )}
            </div>
          ) : null}
        </nav>
        <Button
          variant="ghost"
          size="icon-sm"
          className={`shrink-0 md:hidden ${navOverflow.previous || navOverflow.next ? "" : "invisible"}`}
          aria-label={t`Next settings sections`}
          disabled={!navOverflow.next || panelBusy}
          onClick={() => scrollSections(1)}
        >
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
        {section === "memory" ? (
          <div className="shrink-0 px-6 pt-5 pb-3 sm:px-8">{headerContent}</div>
        ) : null}

        <SpaceRpcProvider spaceId={spaceId}>
          <div
            key={spaceId ?? "selected"}
            data-testid="settings-scroll"
            className={`min-h-0 flex-1 ${
              section === "memory"
                ? "flex flex-col overflow-hidden bg-transparent"
                : "rk-scroll overflow-y-auto overscroll-contain bg-transparent px-6 py-6 pb-14 sm:px-8"
            }`}
          >
            {section !== "memory" ? <div className="mb-5">{headerContent}</div> : null}
            {/* Memory scrolls its own body and applies the same width there; Usage's table needs the room. */}
            <div
              className={
                section === "memory"
                  ? "contents"
                  : section === "usage"
                    ? "mx-auto w-full max-w-3xl space-y-4"
                    : SETTINGS_CONTENT_WIDTH
              }
            >
              {section === "general" ? <LoomGeneralPanel /> : null}
              {section === "appearance" ? (
                <LoomAppearancePanel
                  timezone={timezone}
                  onTimezoneChange={onTimezoneChange}
                  botAvatarSet={botAvatarSet}
                  onBotAvatarSetChange={onBotAvatarSetChange}
                />
              ) : null}
              {section === "notifications" ? <LoomNotificationsPanel /> : null}
              {section === "profile" ? (
                <LoomProfilePanel
                  email={email}
                  name={name}
                  onNameSaved={onNameSaved}
                  onAccountImported={onAccountImported}
                  onImportAgent={onImportAgent}
                />
              ) : null}
              {section === "app-behavior" ? <LoomAppBehaviorPanel /> : null}
              {section === "screenshot" ? <LoomScreenshotSettingsPanel /> : null}
              {section === "agent-dock" ? (
                <LoomAgentDockPanel
                  onOpenDock={() => {
                    requestClose();
                    import("../../lib/preferences/loom-personal-preferences").then((m) =>
                      m.requestAgentDockExpanded(true),
                    );
                  }}
                />
              ) : null}
              {section === "workspace-general" ? (
                <LoomWorkspaceGeneralPanel
                  spaces={spaces}
                  onOpenSpace={(spaceId) => onOpenSpace?.(spaceId)}
                  onNewSpace={onNewSpace && (() => leaveSettings(onNewSpace))}
                  onBusyChange={setVoiceBusy}
                />
              ) : null}
              {section === "personality" ? <LoomPersonalityPanel /> : null}
              {section === "bot-defaults" ? <LoomBotDefaultsPanel /> : null}
              {section === "browser-profiles" ? <LoomBrowserProfilesPanel /> : null}
              {section === "sites" ? <LoomSitesSettingsPanel /> : null}
              {section === "members" ? <LoomMembersDirectPanel /> : null}
              {section === "audit-log" ? <LoomAuditLogDirectPanel /> : null}
              {section === "storage" ? <LoomStorageSettingsPanel /> : null}
              {section === "remote-desktop" ? (
                <LoomRemoteDesktopPanel showComputer={showComputer}>
                  {showComputer ? (
                    <>
                      {showComputerSetup ? (
                        <ComputerSettingsPanel
                          sandboxProvider={sandboxProvider}
                          onSandboxProviderChange={(next) => {
                            onSandboxProviderChange?.(next);
                            holdComputerRecovery();
                          }}
                          onRecoveryDismissed={releaseComputerRecovery}
                          canConfigureComputers={canConfigureComputers}
                          computerSettingsEnabled={computerSettingsEnabled}
                        />
                      ) : null}
                      <CloudComputerSizes
                        onUpgrade={billingEnabled ? () => onSectionChange("billing") : undefined}
                      />
                      <ComputerDeviceSettings />
                    </>
                  ) : null}
                </LoomRemoteDesktopPanel>
              ) : null}
              {section === "migration" ? (
                <LoomMigrationPanel
                  onAccountImported={onAccountImported}
                  onImportAgent={onImportAgent}
                />
              ) : null}
              {section === "spaces" ? (
                <SpacesSettingsPanel
                  spaces={spaces}
                  onOpenSpace={(spaceId) => onOpenSpace?.(spaceId)}
                  onNewSpace={onNewSpace && (() => leaveSettings(onNewSpace))}
                />
              ) : null}
              {section === "space" && space ? (
                <SpaceSettingsPanel
                  key={space.id}
                  space={space}
                  lone={spaces.length <= 1}
                  onRename={(name, client) =>
                    onRenameSpace?.(space.id, name, client) ?? Promise.resolve()
                  }
                  onDelete={() => onDeleteSpace?.(space.id) ?? Promise.resolve()}
                  onLeft={(activeSpaceId) => onLeftSpace?.(space.id, activeSpaceId)}
                  onClose={requestClose}
                  onBusyChange={setVoiceBusy}
                />
              ) : null}
              {section === "organization" ? (
                <OrganizationSettingsPanel
                  page={organizationPage}
                  onPageChange={setOrganizationPage}
                  onBusyChange={setVoiceBusy}
                />
              ) : null}
              {section === "confirmations" ? <ApprovalRulesSettings scope="account" /> : null}
              {section === "vault" ? <VaultSettings scope="account" /> : null}
              {section === "messaging" ? (
                <div className="space-y-8">
                  <LoomNotificationChannelsPanel />
                  {messagingEnabled ? <MessagingSettingsPanel /> : <MessagingAppsReadinessCard />}
                </div>
              ) : null}
              {section === "wallet" && paymentWalletProvider ? (
                <PaymentWalletSettingsPanel provider={paymentWalletProvider} />
              ) : null}
              {section === "usage" ? (
                <>
                  <PlanUsage />
                  <UsageSettingsPanel panelRef={usageRef} />
                </>
              ) : null}
              {section === "computer" ? (
                <LoomComputerUsePanel hasCloudOrDevices={showComputer}>
                  {showComputer ? (
                    <>
                      {showComputerSetup ? (
                        <ComputerSettingsPanel
                          sandboxProvider={sandboxProvider}
                          onSandboxProviderChange={(next) => {
                            onSandboxProviderChange?.(next);
                            holdComputerRecovery();
                          }}
                          onRecoveryDismissed={releaseComputerRecovery}
                          canConfigureComputers={canConfigureComputers}
                          computerSettingsEnabled={computerSettingsEnabled}
                        />
                      ) : null}
                      <CloudComputerSizes
                        onUpgrade={billingEnabled ? () => onSectionChange("billing") : undefined}
                      />
                      <ComputerDeviceSettings />
                    </>
                  ) : null}
                </LoomComputerUsePanel>
              ) : null}
              {section === "labs" ? (
                <LabsSettingsPanel
                  labs={labs}
                  available={labsAvailable}
                  onLabsChange={onLabsChange}
                />
              ) : null}
              {section === "billing" && billingEnabled ? (
                <BillingSettingsPanel client={shellRpc} />
              ) : null}
              {section === "updates" ? <LoomUpdatesPanel /> : null}
              {section === "models" ? (
                <ModelSettingsOverlay
                  embedded
                  scope="account"
                  onClose={requestClose}
                  onDetailChange={setModelsDetail}
                />
              ) : null}
              {section === "memory" ? (
                <MemorySettingsOverlay
                  embedded
                  onClose={requestClose}
                  config={memoryConfig}
                  onConfigChange={onMemoryConfigChange}
                  onBusyChange={setMemoryBusy}
                />
              ) : null}
              {section === "voice" ? (
                <VoiceSettingsOverlay
                  embedded
                  scope="account"
                  onClose={requestClose}
                  onBusyChange={setVoiceBusy}
                />
              ) : null}
            </div>
          </div>
        </SpaceRpcProvider>
      </div>
    </div>
  );
}
