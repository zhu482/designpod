import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web";
import { ArrowLeft, ArrowRight, PanelLeft, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { IconTooltip } from "../../../components/IconTooltip";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";
import { useAppRail } from "../app-rail";
import { BotCreatePicker } from "../bots/bot-picker";
import type { Panel } from "../right-panel-state";
import { ChatTopBarLeftSlot, useShellTopBar } from "../shell-topbar-context";

const ICON = "size-4";
const TOGGLE_ICON = `${ICON} rtl:rotate-180`;
const STROKE = 1.75;

export function SidebarHeader({
  mini = false,
  isMobile = false,
  createMenuOpen,
  setCreateMenuOpen,
  activityMode,
  searchQuery = "",
  onSearchQueryChange,
  onClearSearch,
  activityFiltersExpanded = false,
  onToggleActivityFilters,
  activityFiltersId,
  activityFilterCount = 0,
  setBotsSidebarCollapsedPref,
  bots,
  setMobileSidebarOpen,
  setPanel,
  navigate,
  setNewSpaceOpen,
  openAgentImport,
  setCreateBotOpen,
}: {
  mini?: boolean;
  isMobile?: boolean;
  createMenuOpen: boolean;
  setCreateMenuOpen: (open: boolean) => void;
  activityMode: boolean;
  toggleActivityMode?: () => void;
  searchOpen?: boolean;
  onSearch?: () => void;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  onClearSearch?: () => void;
  activityFiltersExpanded?: boolean;
  onToggleActivityFilters?: () => void;
  activityFiltersId?: string;
  activityFilterCount?: number;
  setBotsSidebarCollapsedPref: (collapsed: boolean) => void;
  bots: Bot[];
  setMobileSidebarOpen: (open: boolean) => void;
  setPanel: (panel: Panel) => void;
  navigate: (path: string) => void;
  setNewSpaceOpen: (open: boolean) => void;
  openAgentImport: () => void;
  setCreateBotOpen: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const shellTopBar = useShellTopBar();
  const chromeKind = windowChromeKind(desktopBridge());
  const hasWindowChrome = chromeKind !== "none";
  const rail = useAppRail();
  const labelSide = mini ? "inline-end" : undefined;
  const railTile = mini ? "size-12 rounded-xl text-muted-foreground" : "";

  const createPopover = (
    <Popover open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
      <IconTooltip label={t`Create`} side={labelSide}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className={`app-no-drag shrink-0 ${mini ? railTile : "size-8.5 rounded-lg text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"}`}
            />
          }
          aria-label={t`Create`}
          data-testid="create-menu-trigger"
        >
          <Plus className={ICON} strokeWidth={STROKE} aria-hidden="true" />
        </PopoverTrigger>
      </IconTooltip>
      {createMenuOpen ? (
        <PopoverContent
          align="end"
          className="app-no-drag w-auto gap-0 overflow-hidden p-0 data-closed:animate-none"
        >
          <BotCreatePicker
            bots={bots}
            onCreateBot={() => {
              setCreateMenuOpen(false);
              setMobileSidebarOpen(false);
              setCreateBotOpen(true);
            }}
            onImportAgent={() => {
              setCreateMenuOpen(false);
              setMobileSidebarOpen(false);
              openAgentImport();
            }}
            onOpenBot={(id) => {
              setCreateMenuOpen(false);
              setMobileSidebarOpen(false);
              navigate(`/app/${id}`);
            }}
            onCreateGroup={() => {
              setCreateMenuOpen(false);
              setMobileSidebarOpen(false);
              setPanel("create-group");
            }}
            onCreateSpace={() => {
              setCreateMenuOpen(false);
              setMobileSidebarOpen(false);
              setNewSpaceOpen(true);
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );

  if (mini) {
    return (
      <div
        className={`app-drag flex flex-col items-center gap-1 px-0 pb-3 ${hasWindowChrome && !rail ? "pt-5" : "pt-2.5"}`}
      >
        {hasWindowChrome ? <WindowChrome className={rail ? "md:hidden" : undefined} /> : null}
        <IconTooltip label={t`Show bots`} side="inline-end">
          <Button
            variant="ghost"
            size="icon"
            className={`app-no-drag hidden md:inline-flex ${railTile}`}
            aria-label={t`Show bots`}
            data-testid="restore-bots-sidebar"
            onClick={() => setBotsSidebarCollapsedPref(false)}
          >
            <PanelLeft className={TOGGLE_ICON} strokeWidth={STROKE} aria-hidden="true" />
          </Button>
        </IconTooltip>
        {createPopover}
      </div>
    );
  }

  const titleRow = (
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 items-center gap-1">
        {hasWindowChrome && isMobile ? <WindowChrome className="md:hidden" /> : null}
        <h2 className="truncate text-[14px] leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
          AI 助手
        </h2>
        <div className="app-no-drag ms-0.5 flex items-center gap-0.5">
          <IconTooltip label="返回上一页">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="返回上一页"
              onClick={() => window.history.back()}
              className="size-7 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
            </Button>
          </IconTooltip>
          <IconTooltip label="前进下一页">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="前进下一页"
              onClick={() => window.history.forward()}
              className="size-7 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <ArrowRight className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
            </Button>
          </IconTooltip>
          <IconTooltip label={t`Minimize bots`}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t`Minimize bots`}
              data-testid="minimize-bots-sidebar"
              onClick={() => setBotsSidebarCollapsedPref(true)}
              className="hidden size-7 rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground md:inline-flex"
            >
              <PanelLeft className="size-3.5" strokeWidth={STROKE} aria-hidden="true" />
            </Button>
          </IconTooltip>
        </div>
      </div>
    </div>
  );

  const portalToTopBar = Boolean(shellTopBar) && !isMobile;

  return (
    <div className="flex flex-col gap-2.5 px-3 pt-3 pb-2.5">
      {portalToTopBar ? (
        <ChatTopBarLeftSlot active={true}>{titleRow}</ChatTopBarLeftSlot>
      ) : (
        <div className="flex items-center justify-between gap-2 px-1">{titleRow}</div>
      )}

      {/* Full-pill pure-white search bar + create button on the right */}
      <div className="app-no-drag flex min-w-0 items-center gap-1.5">
        <div
          data-testid="sidebar-search"
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full border border-border/70 bg-card px-3 text-muted-foreground transition-colors focus-within:border-foreground/25 focus-within:ring-1 focus-within:ring-border"
        >
          <Search className="size-3.5 shrink-0 opacity-75" strokeWidth={1.9} aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange?.(e.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229)
                return;
              event.preventDefault();
              onClearSearch?.();
              event.currentTarget.blur();
            }}
            placeholder={activityMode ? t`Search runs` : "搜索助手或会话..."}
            aria-label={activityMode ? t`Search runs` : t`Search`}
            autoComplete="off"
            name="sidebar-search"
            className="min-w-0 flex-1 bg-transparent text-body-sm text-foreground placeholder:text-faint-foreground outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label={t`Clear search`}
              onClick={() => onClearSearch?.()}
              className="grid size-4 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
          {activityMode && onToggleActivityFilters ? (
            <button
              type="button"
              aria-label={t`Filters`}
              aria-expanded={activityFiltersExpanded}
              aria-controls={activityFiltersId}
              onClick={onToggleActivityFilters}
              className="relative grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              {activityFilterCount > 0 ? (
                <span
                  data-testid="activity-filter-indicator"
                  aria-hidden="true"
                  className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary"
                />
              ) : null}
            </button>
          ) : null}
        </div>
        <div className="shrink-0 [&_button]:size-8 [&_button]:rounded-full [&_button]:border [&_button]:border-border/70 [&_button]:bg-card [&_button]:text-muted-foreground [&_button]:hover:border-foreground/20 [&_button]:hover:bg-secondary [&_button]:hover:text-foreground">
          {createPopover}
        </div>
      </div>
    </div>
  );
}
