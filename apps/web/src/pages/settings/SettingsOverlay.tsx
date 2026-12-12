import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@opendesignbot/chat-ui/hooks";
import type { BotAvatarSet, SpaceMemoryConfig } from "@opendesignbot/contracts";
import { Button, ListSearchInput } from "@opendesignbot/ui-web";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft as CaretLeft,
  ChevronRight as CaretRight,
  Search as MagnifyingGlass,
  X,
} from "lucide-react";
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
import { LoomFigmaSettingsPanel } from "./LoomFigmaSettingsPanel";
import { LoomNotificationChannelsPanel } from "./LoomNotificationChannelsPanel";
import {
  LoomAgentDockPanel,
  LoomApiMcpPanel,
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
  LoomRemoteDesktopPanel,
  LoomSitesSettingsPanel,
  LoomStorageSettingsPanel,
  LoomWorkspaceGeneralPanel,
} from "./LoomWorkspaceSettingsPanels";
import { MemorySettingsOverlay } from "./MemorySettingsOverlay";
import { MessagingSettingsPanel } from "./MessagingSettingsPanel";
import type { OrganizationPage } from "./OrganizationSettingsPanel";
import { OrganizationOptionsMenu } from "./OrganizationSettingsPanel";
import { PaymentWalletSettingsPanel } from "./PaymentWalletSettingsPanel";
import type { SettingsNavItem } from "./settings-nav";
import {
  normalizeSettingsSection,
  settingsScopeForSection,
  useSettingsNavItems,
} from "./settings-nav";
import { UsageSettingsPanel } from "./UsageSettingsPanel";
import { VoiceSettingsOverlay } from "./VoiceSettingsOverlay";

export function SettingsOverlay({
  space,
  spaces = [],
  onOpenSpace,
  onSelectSpace,
  onNewSpace,
  onRenameSpace,
  onDeleteSpace,
  email,
  name,
  image,
  section: requestedSection,
  onSectionChange,
  onNameSaved,
  timezone,
  onTimezoneChange,
  botAvatarSet,
  onBotAvatarSetChange,
  onAccountImported,
  onImportAgent,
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
  onSelectSpace?: (spaceId: string) => void;
  onNewSpace?: () => void;
  onRenameSpace?: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  email?: string | null;
  name: string;
  image?: string | null;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onNameSaved?: () => Promise<void>;
  timezone: string | null;
  onTimezoneChange: (timezone: string, client: RpcClient) => Promise<void>;
  botAvatarSet?: BotAvatarSet;
  onBotAvatarSetChange?: (set: BotAvatarSet) => Promise<void>;
  onAccountImported?: () => Promise<void>;
  onImportAgent?: () => void;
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
    (requestedSection === "wallet" && !paymentWalletProvider)
      ? "general"
      : requestedSection;
  const panelBusy = memoryBusy || voiceBusy;
  const normalizedSection = normalizeSettingsSection(section);
  const navScope = settingsScopeForSection(normalizedSection);
  const effectiveSpaceId = space?.id ?? spaces[0]?.id ?? null;

  const resolvedSettingsSpace: SettingsSpace | null = useMemo(() => {
    if (!effectiveSpaceId) return space ?? null;
    if (space && space.id === effectiveSpaceId) return space;
    const listed = spaces.find((candidate) => candidate.id === effectiveSpaceId);
    if (!listed) return space ?? null;
    return {
      id: listed.id,
      name: listed.name,
      canRename: false,
      canDelete: false,
    };
  }, [effectiveSpaceId, space, spaces]);

  const activeSpaceName =
    resolvedSettingsSpace?.name ??
    spaces.find((candidate) => candidate.id === effectiveSpaceId)?.name ??
    null;

  // Bind workspace RPC scope whenever the user opens a workspace-scoped section.
  const spaceId = navScope === "workspace" ? (effectiveSpaceId ?? undefined) : undefined;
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
    if (section === "usage") {
      usageRef.current?.focus({ preventScroll: true });
    }
  }, [section]);

  const navItems = useSettingsNavItems({
    messaging: messagingEnabled,
    wallet: Boolean(paymentWalletProvider),
    computer: showComputer,
    billing: billingEnabled,
    updates: showUpdates,
  });
  const [searchQuery, setSearchQuery] = useState("");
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

  const globalAiItems = useMemo(
    () => navItems.filter((item) => item.group === "global_ai"),
    [navItems],
  );
  const workspaceItems = useMemo(
    () => navItems.filter((item) => item.group === "workspace"),
    [navItems],
  );
  const personalItems = useMemo(
    () => navItems.filter((item) => item.group === "personal"),
    [navItems],
  );
  const deviceItems = useMemo(() => navItems.filter((item) => item.group === "device"), [navItems]);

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

  const activeNavItem = navItems.find((item) => item.id === normalizedSection);
  const sectionTitle =
    activeNavItem?.label ?? (normalizedSection === "general" ? t`General` : t`Settings`);

  const sectionDescription = activeNavItem?.description;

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

  const scopeItemCount = navItems.length;

  function renderNavButton(item: SettingsNavItem) {
    const Icon = item.icon;
    const active = item.id === normalizedSection;
    return (
      <button
        key={item.id}
        type="button"
        data-testid={`settings-nav-${item.id}`}
        aria-current={active ? "page" : undefined}
        disabled={panelBusy}
        onClick={() => onSectionChange(item.id)}
        className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-start text-label transition-colors duration-120 disabled:pointer-events-none disabled:opacity-50 ${
          active
            ? "border border-border/60 bg-card font-medium text-foreground shadow-xs dark:bg-accent dark:shadow-none"
            : "border border-transparent font-normal text-muted-foreground hover:bg-card/70 hover:text-foreground dark:hover:bg-accent/60"
        }`}
      >
        <Icon className="size-4 shrink-0" />
        <span className="whitespace-nowrap">{item.label}</span>
      </button>
    );
  }

  const activeModelsDetail = normalizedSection === "models" ? modelsDetail : null;
  const scopeHeading = t`Settings`;
  const topbarSubtitle = activeModelsDetail
    ? `${sectionTitle} · ${activeModelsDetail.title}`
    : sectionTitle;

  const headerContent = (
    <div
      data-testid="settings-header"
      className="mx-auto flex w-full max-w-3xl items-start justify-between gap-4"
    >
      <div className="flex min-w-0 items-center gap-2">
        {activeModelsDetail ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="-ms-2 shrink-0 rounded-full"
            aria-label={t`Back`}
            disabled={panelBusy}
            onClick={() => activeModelsDetail.onBack()}
          >
            <CaretLeft className="size-4 rtl:rotate-180" />
          </Button>
        ) : null}
        <div className="min-w-0">
          {activeModelsDetail ? (
            <h2
              data-testid="settings-provider-breadcrumb"
              className="flex min-w-0 flex-wrap items-center gap-1.5 text-heading2 leading-[28px] font-semibold tracking-[-0.02em] text-foreground"
            >
              <button
                type="button"
                onClick={activeModelsDetail.onBack}
                className="shrink-0 rounded-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {sectionTitle}
              </button>
              <span
                className="shrink-0 select-none font-normal text-muted-foreground/55"
                aria-hidden="true"
              >
                /
              </span>
              <span className="min-w-0 truncate text-foreground">{activeModelsDetail.title}</span>
            </h2>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-words text-heading2 leading-[28px] font-semibold tracking-[-0.02em] text-foreground">
                {sectionTitle}
              </h2>
              {navScope === "workspace" && activeSpaceName ? (
                <span
                  data-testid="settings-workspace-scope-badge"
                  className="inline-flex shrink-0 items-center rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 text-caption font-medium text-muted-foreground"
                >
                  {t`Scope: ${activeSpaceName}`}
                </span>
              ) : null}
            </div>
          )}
          {sectionDescription && !activeModelsDetail ? (
            <p className="mt-0.5 text-label leading-[18px] text-muted-foreground">
              {sectionDescription}
            </p>
          ) : null}
        </div>
      </div>
      {!shellTopBar ? (
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 py-1 text-label font-medium text-muted-foreground shadow-xs sm:inline-flex dark:shadow-none">
            <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
            <span>{t`Auto-saved`}</span>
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
            <X className="size-4" />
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
            <span className="shrink-0 text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
              {scopeHeading}
            </span>
            <span className="truncate text-label text-muted-foreground whitespace-nowrap">
              {topbarSubtitle}
            </span>
          </div>

          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <span className="hidden h-7 items-center gap-1.5 rounded-full bg-secondary/80 px-2.5 text-label font-medium text-muted-foreground whitespace-nowrap sm:inline-flex">
              <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
              <span>{t`Auto-saved`}</span>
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
              <X className="size-4" />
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
          <CaretLeft className="size-4 rtl:rotate-180" />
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
                <span className="rounded-full border border-border/60 bg-card px-2 py-0.5 font-mono text-label text-muted-foreground tabular-nums">
                  {scopeItemCount}
                </span>
              </div>
            ) : null}

            <ListSearchInput
              query={searchQuery}
              setQuery={setSearchQuery}
              label={t`Search settings`}
              placeholder={t`Search settings...`}
              clearLabel={t`Clear search`}
              data-testid="settings-search-input"
              shape="pill"
              size="sm"
              surface="card"
              onKeyDown={(event) => {
                if (event.key === "Escape" && searchQuery) {
                  event.preventDefault();
                  setSearchQuery("");
                }
              }}
            />
          </div>

          <div className="loom-no-scrollbar flex min-h-0 flex-row gap-1 md:flex-1 md:flex-col md:overflow-y-auto md:pe-0.5">
            {trimmedSearch ? (
              filteredSearchItems.length > 0 ? (
                filteredSearchItems.map(renderNavButton)
              ) : (
                <div className="hidden px-3 py-6 text-center text-body-sm text-muted-foreground md:block">
                  {t`No matching settings`}
                </div>
              )
            ) : (
              <>
                {globalAiItems.length > 0 ? (
                  <div className="contents md:flex md:flex-col md:gap-0.5">
                    <div className="hidden px-2.5 pb-1 text-caption font-medium text-muted-foreground md:block">
                      {t`AI & Security (Global)`}
                    </div>
                    {globalAiItems.map(renderNavButton)}
                  </div>
                ) : null}

                {workspaceItems.length > 0 ? (
                  <div className="contents md:mt-3.5 md:flex md:flex-col md:gap-0.5 md:border-t md:border-border/50 md:pt-3">
                    <div
                      data-testid="settings-workspace-header"
                      className="hidden items-center justify-between gap-1.5 px-2.5 pb-1.5 md:flex"
                    >
                      <span className="shrink-0 text-caption font-medium text-muted-foreground">
                        {t`Workspace`}
                      </span>
                      {activeSpaceName ? (
                        <span
                          data-testid="settings-workspace-name-badge"
                          className="truncate rounded-full bg-muted/60 px-2 py-0.5 text-caption font-medium text-foreground"
                        >
                          {activeSpaceName}
                        </span>
                      ) : null}
                    </div>
                    {workspaceItems.map(renderNavButton)}
                  </div>
                ) : null}

                {personalItems.length > 0 ? (
                  <div className="contents md:mt-3.5 md:flex md:flex-col md:gap-0.5 md:border-t md:border-border/50 md:pt-3">
                    <div className="hidden px-2.5 pb-1 text-caption font-medium text-muted-foreground md:block">
                      {t`Personal & Preferences`}
                    </div>
                    {personalItems.map(renderNavButton)}
                  </div>
                ) : null}

                {deviceItems.length > 0 ? (
                  <div className="contents md:mt-3.5 md:flex md:flex-col md:gap-0.5 md:border-t md:border-border/50 md:pt-3">
                    <div className="hidden px-2.5 pb-1 text-caption font-medium text-muted-foreground md:block">
                      {t`Device & System`}
                    </div>
                    {deviceItems.map(renderNavButton)}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </nav>
        <Button
          variant="ghost"
          size="icon-sm"
          className={`shrink-0 md:hidden ${navOverflow.previous || navOverflow.next ? "" : "invisible"}`}
          aria-label={t`Next settings sections`}
          disabled={!navOverflow.next || panelBusy}
          onClick={() => scrollSections(1)}
        >
          <CaretRight className="size-4 rtl:rotate-180" />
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
            {normalizedSection !== "memory" ? <div className="mb-5">{headerContent}</div> : null}
            <div
              className={
                normalizedSection === "memory"
                  ? "contents"
                  : normalizedSection === "usage" || normalizedSection === "billing"
                    ? "mx-auto w-full max-w-3xl space-y-4"
                    : SETTINGS_CONTENT_WIDTH
              }
            >
              {normalizedSection === "general" ? <LoomGeneralPanel /> : null}
              {normalizedSection === "appearance" ? (
                <LoomAppearancePanel
                  timezone={timezone}
                  onTimezoneChange={onTimezoneChange}
                  botAvatarSet={botAvatarSet}
                  onBotAvatarSetChange={onBotAvatarSetChange}
                />
              ) : null}
              {normalizedSection === "notifications" ? <LoomNotificationsPanel /> : null}
              {normalizedSection === "profile" ? (
                <LoomProfilePanel
                  email={email}
                  name={name}
                  image={image}
                  onNameSaved={onNameSaved}
                  onAccountImported={onAccountImported}
                  onImportAgent={onImportAgent}
                />
              ) : null}
              {normalizedSection === "usage" || normalizedSection === "billing" ? (
                <>
                  <PlanUsage />
                  <UsageSettingsPanel panelRef={usageRef} />
                </>
              ) : null}
              {normalizedSection === "app-behavior" ? <LoomAppBehaviorPanel /> : null}
              {normalizedSection === "agent-dock" ? (
                <LoomAgentDockPanel
                  onOpenDock={() => {
                    requestClose();
                    import("../../lib/preferences/loom-personal-preferences").then((m) =>
                      m.requestAgentDockExpanded(true),
                    );
                  }}
                />
              ) : null}
              {normalizedSection === "screenshot" ? <LoomScreenshotSettingsPanel /> : null}
              {normalizedSection === "workspace-general" ? (
                <LoomWorkspaceGeneralPanel
                  space={resolvedSettingsSpace}
                  spaces={spaces}
                  onOpenSpace={onOpenSpace}
                  onNewSpace={onNewSpace && (() => leaveSettings(onNewSpace))}
                  onRenameSpace={onRenameSpace}
                  onDeleteSpace={
                    effectiveSpaceId && onDeleteSpace
                      ? () => onDeleteSpace(effectiveSpaceId)
                      : undefined
                  }
                  onClose={requestClose}
                  onBusyChange={setVoiceBusy}
                />
              ) : null}
              {normalizedSection === "bot-defaults" ? (
                <LoomBotDefaultsPanel
                  spaceId={effectiveSpaceId}
                  showChatModelOverride={Boolean(resolvedSettingsSpace)}
                  onClose={requestClose}
                  onBusyChange={setVoiceBusy}
                />
              ) : null}
              {normalizedSection === "browser-profiles" ? (
                <LoomBrowserProfilesPanel spaceId={effectiveSpaceId} />
              ) : null}
              {normalizedSection === "sites" ? <LoomSitesSettingsPanel /> : null}
              {normalizedSection === "members" ? <LoomMembersDirectPanel /> : null}
              {normalizedSection === "audit-log" ? <LoomAuditLogDirectPanel /> : null}
              {normalizedSection === "storage" ? (
                <LoomStorageSettingsPanel spaceId={effectiveSpaceId} />
              ) : null}
              {normalizedSection === "migration" ? (
                <LoomMigrationPanel
                  onAccountImported={onAccountImported}
                  onImportAgent={onImportAgent}
                />
              ) : null}
              {normalizedSection === "remote-desktop" ? (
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
              {normalizedSection === "confirmations" ? (
                <ApprovalRulesSettings scope="account" />
              ) : null}
              {normalizedSection === "vault" ? <VaultSettings scope="account" /> : null}
              {normalizedSection === "api-mcp" ? <LoomApiMcpPanel /> : null}
              {normalizedSection === "figma" ? <LoomFigmaSettingsPanel /> : null}
              {normalizedSection === "messaging" ? (
                <div className="space-y-8">
                  <LoomNotificationChannelsPanel spaceId={effectiveSpaceId} />
                  {messagingEnabled ? <MessagingSettingsPanel /> : null}
                </div>
              ) : null}
              {normalizedSection === "wallet" && paymentWalletProvider ? (
                <PaymentWalletSettingsPanel provider={paymentWalletProvider} />
              ) : null}
              {normalizedSection === "computer" ? (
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
              {normalizedSection === "updates" ? <LoomUpdatesPanel /> : null}
              {normalizedSection === "models" ? (
                <ModelSettingsOverlay
                  embedded
                  scope="account"
                  onClose={requestClose}
                  onDetailChange={setModelsDetail}
                />
              ) : null}
              {normalizedSection === "memory" ? (
                <MemorySettingsOverlay
                  embedded
                  onClose={requestClose}
                  config={memoryConfig}
                  onConfigChange={onMemoryConfigChange}
                  onBusyChange={setMemoryBusy}
                />
              ) : null}
              {normalizedSection === "voice" ? (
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
