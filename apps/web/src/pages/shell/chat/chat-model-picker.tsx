import { Trans, useLingui } from "@lingui/react/macro";
import { useListSearch } from "@opendesignbot/chat-ui/hooks";
import type { ChatModelChoice, ModelMark } from "@opendesignbot/core";
import {
  collapseOlderModels,
  groupModelChoices,
  modelChoiceSearchText,
  modelMark,
} from "@opendesignbot/core";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  ListSearchInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@opendesignbot/ui-web";
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  Plus as PlusIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useRef, useState } from "react";
import { ModelMarkIcon } from "../../../components/models/ModelMarkIcon";
import { ProviderBrandIcon } from "../../../components/models/ProviderBrandIcon";

/**
 * A bot's model as one settings row, or as a small button in the message box (`compact`): either
 * names the model in use and opens the list.
 */
export function ChatModelPicker({
  id,
  choices,
  value,
  onChange,
  compact = false,
  selectedLabel,
  mark,
  detail,
  aside,
  staysOpen,
  onConnect,
  disabled,
  open: openProp,
  onOpenChange,
  hint,
  keyShortcuts,
  providerTabMeta,
  headerSlot,
  resetKey,
  loading = false,
  emptyStateText,
  emptyConnectLabel,
  providerIconKind = "provider",
}: {
  id?: string;
  choices: readonly ChatModelChoice[];
  value: string;
  onChange: (key: string) => void;
  compact?: boolean;
  /** What the button calls the selected choice, when that differs from its row in the list. */
  selectedLabel?: string;
  /** The selected model's maker, marked on the compact button. */
  mark?: ModelMark;
  /** Shown after the model on the compact button, such as its thinking level. */
  detail?: string;
  /** More of the model's settings beside the list (`compact` only); `close` shuts the panel. */
  aside?: (close: () => void) => ReactNode;
  /** Whether picking this model leaves the panel open, so its other settings can be changed next. */
  staysOpen?: (key: string) => boolean;
  /** Offered at the end of the list, to connect a provider's models. */
  onConnect?: () => void;
  disabled?: boolean;
  /** Controls whether the list is open, for a caller that also opens it from the keyboard. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Shown on hover over the compact button, such as its keyboard shortcuts. */
  hint?: ReactNode;
  /** The compact button's shortcuts, in `aria-keyshortcuts` form. */
  keyShortcuts?: string;
  /** Optional top-left header replacement in compact mode (e.g. Chat / Image mode switcher). */
  headerSlot?: ReactNode;
  /** Resets search, expanded sections, and active provider tab when this key changes. */
  resetKey?: string;
  /** Shows a loading spinner instead of empty/connect state while options load. */
  loading?: boolean;
  /** Optional message shown above the connect button when no providers are available. */
  emptyStateText?: string;
  /** Custom label for the empty-state connect CTA. */
  emptyConnectLabel?: string;
  /** Fallback icon category passed to ProviderBrandIcon for non-CLI providers in the rail. */
  providerIconKind?: "provider" | "media";
  /** Optional compact provider tab badge (e.g. quota micro-ring) and hover detail card. */
  providerTabMeta?: (section: {
    key: string;
    heading: string;
    provider: string;
    modelCount: number;
    isActive: boolean;
  }) => {
    badge?: ReactNode;
    tooltip?: ReactNode;
  } | null;
}) {
  const { t } = useLingui();
  const [openState, setOpen] = useState(false);
  const open = openProp ?? openState;
  const { query, setQuery, showSearch, visible } = useListSearch(choices, {
    text: modelChoiceSearchText,
  });
  // In compact chat mode all models stay expanded; in Settings older versions collapse behind Show more.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const sections = useMemo(() => {
    const grouped = groupModelChoices(visible, "");
    if (compact) return grouped.map((section) => ({ ...section, collapsed: false }));
    return collapseOlderModels(grouped, value, expanded);
  }, [compact, visible, value, expanded]);
  const allProviderSections = useMemo(() => groupModelChoices(choices, ""), [choices]);
  const railSections = useMemo(() => {
    const providerOnly = allProviderSections.filter(
      (sec) => Boolean(sec.heading) && sec.data.some((item) => Boolean(item.provider)),
    );
    const owningIndex = providerOnly.findIndex((sec) => sec.data.some((c) => c.key === value));
    if (owningIndex <= 0) return providerOnly;
    const owning = providerOnly[owningIndex];
    if (!owning) return providerOnly;
    return [owning, ...providerOnly.slice(0, owningIndex), ...providerOnly.slice(owningIndex + 1)];
  }, [allProviderSections, value]);
  const [activeProviderKey, setActiveProviderKey] = useState<string>("__auto__");
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  const railButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const selected = choices.find((choice) => choice.key === value);
  const model = selectedLabel ?? selected?.label ?? t`Choose a model`;

  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    if (query) setQuery("");
    if (expanded.size) setExpanded(new Set());
    if (activeProviderKey !== "__auto__") setActiveProviderKey("__auto__");
  }

  // A list closed by its owner (a keyboard shortcut) starts unfiltered next time too.
  if (!open && query) setQuery("");
  if (!open && expanded.size) setExpanded(new Set());
  if (!open && activeProviderKey !== "__auto__") setActiveProviderKey("__auto__");

  const resolvedProviderKey = useMemo(() => {
    if (query.trim() || railSections.length === 0) return null;
    if (activeProviderKey !== "__auto__" && railSections.some((s) => s.key === activeProviderKey)) {
      return activeProviderKey;
    }
    if (railSections.length <= 1) return null;
    const owning = railSections.find((s) => s.data.some((c) => c.key === value));
    return owning?.key ?? railSections[0]?.key ?? null;
  }, [activeProviderKey, query, railSections, value]);

  const displayedSections = useMemo(() => {
    if (!compact || !resolvedProviderKey) return sections;
    return sections.filter((s) => s.key === "" || s.key === resolvedProviderKey);
  }, [compact, resolvedProviderKey, sections]);

  function openChange(next: boolean) {
    setOpen(next);
    onOpenChange?.(next);
  }
  const bottomBar = compact && open ? aside?.(() => openChange(false)) : null;
  const compactTrigger = (
    <PopoverTrigger
      id={id}
      disabled={disabled}
      data-composer-model-trigger="true"
      aria-label={detail ? t`Model: ${model}, ${detail}` : t`Model: ${model}`}
      aria-keyshortcuts={keyShortcuts}
      title={detail ? `${model} · ${detail}` : model}
      className={`flex h-7 min-w-0 max-w-[168px] cursor-pointer items-center gap-1 rounded-full px-2 text-label text-muted-foreground outline-none transition-colors hover:bg-muted/65 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${
        open ? "bg-muted/75 text-foreground" : "bg-transparent"
      }`}
    >
      <ModelMarkIcon mark={mark} className="size-3.5 shrink-0 text-foreground/85" />
      <span className="min-w-0 max-w-[108px] truncate font-medium text-foreground/90">{model}</span>
      {detail ? (
        <span className="shrink-0 text-caption text-muted-foreground/75">· {detail}</span>
      ) : null}
      <ChevronDownIcon className="size-3 shrink-0 opacity-55" aria-hidden="true" />
    </PopoverTrigger>
  );

  return (
    <Popover open={open} onOpenChange={openChange}>
      {compact ? (
        hint ? (
          // The tooltip stays mounted so the button keeps its focus, and hides while the list is open.
          <Tooltip>
            <TooltipTrigger render={compactTrigger} />
            {open ? null : <TooltipContent>{hint}</TooltipContent>}
          </Tooltip>
        ) : (
          compactTrigger
        )
      ) : (
        <PopoverTrigger
          id={id}
          disabled={disabled}
          className="flex min-h-12 w-full items-center justify-between gap-3 text-start text-body text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="shrink-0 whitespace-nowrap">
            <Trans>Model</Trans>
          </span>
          <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <span className="min-w-0 truncate">{model}</span>
            <ChevronRightIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
          </span>
        </PopoverTrigger>
      )}
      {open ? (
        <PopoverContent
          align={compact ? "end" : "start"}
          side={compact ? "top" : "bottom"}
          sideOffset={10}
          collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
          className={`${
            !compact
              ? "w-(--anchor-width) bg-popover"
              : "w-[min(416px,calc(100vw-2rem))] flex-col rounded-[24px] border border-border/60 bg-card/95 backdrop-blur-md shadow-[0_24px_60px_rgba(20,21,24,0.12),0_4px_14px_rgba(20,21,24,0.04)] dark:bg-popover"
          } max-h-(--available-height) gap-0 overflow-hidden p-0 opacity-100 animate-none! backdrop-filter-none`}
        >
          {compact ? (
            <div className="flex max-h-[min(480px,var(--available-height))] flex-col overflow-hidden">
              {allProviderSections.length > 0 || showSearch || onConnect || headerSlot ? (
                <div className="shrink-0 border-b border-border/50 px-4 pt-3.5 pb-2.5">
                  {(() => {
                    const activeSection = railSections.find((s) => s.key === resolvedProviderKey);
                    const displayedCount = displayedSections.reduce(
                      (total, sec) => total + sec.data.length,
                      0,
                    );
                    const headingTitle = query.trim()
                      ? t`Search results`
                      : shortProviderLabel(
                          activeSection?.heading || railSections[0]?.heading || t`Select model`,
                        );
                    return (
                      <div className="flex items-center justify-between gap-2">
                        {headerSlot ? (
                          headerSlot
                        ) : (
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-body font-semibold tracking-tight text-foreground">
                              {headingTitle}
                            </span>
                            {choices.length > 0 ? (
                              <span className="shrink-0 rounded-full bg-muted/80 px-2 py-0.5 text-caption font-medium text-muted-foreground tabular-nums">
                                {displayedCount}
                              </span>
                            ) : null}
                          </div>
                        )}
                        <div className="flex shrink-0 items-center gap-1.5">
                          {showSearch ? (
                            <ListSearchInput
                              query={query}
                              setQuery={setQuery}
                              label={t`Search models`}
                              placeholder={t`Search…`}
                              shape="pill"
                              size="sm"
                              surface="muted"
                              clearable={false}
                              className="w-[134px] transition-[width,border-color,background-color] focus-within:w-[164px]"
                            />
                          ) : null}
                          {onConnect ? (
                            showSearch ? (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <button
                                      type="button"
                                      data-testid="chat-model-rail-add"
                                      onClick={() => {
                                        openChange(false);
                                        onConnect();
                                      }}
                                      aria-label={t`Connect or manage providers`}
                                      className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/60 bg-card/90 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                      <PlusIcon className="size-3.5 shrink-0" aria-hidden="true" />
                                    </button>
                                  }
                                />
                                <TooltipContent
                                  arrow={false}
                                  side="top"
                                  sideOffset={6}
                                  className="rounded-xl border border-border/70 bg-card/95 px-2.5 py-1 text-label font-medium text-foreground shadow-md backdrop-blur-md"
                                >
                                  {t`Connect or manage providers`}
                                </TooltipContent>
                              </Tooltip>
                            ) : (
                              <button
                                type="button"
                                data-testid="chat-model-rail-add"
                                onClick={() => {
                                  openChange(false);
                                  onConnect();
                                }}
                                aria-label={t`Connect or manage providers`}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-label font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <PlusIcon className="size-3.5 shrink-0" aria-hidden="true" />
                                <span>{t`Providers`}</span>
                              </button>
                            )
                          ) : null}
                        </div>
                      </div>
                    );
                  })()}

                  {railSections.length > 0 ? (
                    <div
                      role="tablist"
                      aria-orientation="horizontal"
                      aria-label={t`Model platforms`}
                      data-testid="chat-model-provider-rail"
                      className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    >
                      {railSections.map((sec) => {
                        const isActive =
                          resolvedProviderKey === null ? false : sec.key === resolvedProviderKey;
                        const ownsSelectedModel = sec.data.some((c) => c.key === value);
                        const rawProvider = sec.data[0]?.provider ?? "";
                        const providerMark = sectionMark(sec.data);
                        const fullHeading = sec.heading || sec.key;
                        const pillLabel = shortProviderLabel(fullHeading);
                        const monogram = pillLabel.slice(0, 2);
                        const tabMeta =
                          providerTabMeta?.({
                            key: sec.key,
                            heading: fullHeading,
                            provider: rawProvider,
                            modelCount: sec.data.length,
                            isActive,
                          }) ?? null;
                        const tabTrigger = (
                          <button
                            ref={(node) => {
                              if (node) railButtonRefs.current.set(sec.key, node);
                              else railButtonRefs.current.delete(sec.key);
                            }}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-label={fullHeading}
                            onClick={() => setActiveProviderKey(sec.key)}
                            onKeyDown={(event) => {
                              const delta =
                                event.key === "ArrowRight" || event.key === "ArrowDown"
                                  ? 1
                                  : event.key === "ArrowLeft" || event.key === "ArrowUp"
                                    ? -1
                                    : 0;
                              if (!delta || railSections.length === 0) return;
                              event.preventDefault();
                              const idx = railSections.findIndex((item) => item.key === sec.key);
                              const nextSection =
                                railSections[
                                  (idx + delta + railSections.length) % railSections.length
                                ];
                              if (!nextSection) return;
                              setActiveProviderKey(nextSection.key);
                              railButtonRefs.current.get(nextSection.key)?.focus();
                            }}
                            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-label font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              isActive
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : ownsSelectedModel
                                  ? "border border-foreground/25 bg-card/90 text-foreground hover:bg-muted/60"
                                  : "border border-border/60 bg-card/90 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                            }`}
                          >
                            {rawProvider ? (
                              <ProviderBrandIcon
                                providerId={rawProvider}
                                name={fullHeading}
                                size="sm"
                                kind={
                                  rawProvider.endsWith("-cli") || rawProvider === "claude-code"
                                    ? "cli"
                                    : providerIconKind
                                }
                              />
                            ) : providerMark ? (
                              <ModelMarkIcon mark={providerMark} className="size-3.5 shrink-0" />
                            ) : (
                              <span className="text-caption font-semibold uppercase">
                                {monogram}
                              </span>
                            )}
                            <span className="max-w-[92px] truncate">{pillLabel}</span>
                            {tabMeta?.badge}
                          </button>
                        );

                        return (
                          <Tooltip key={sec.key}>
                            <TooltipTrigger render={tabTrigger} />
                            <TooltipContent
                              arrow={false}
                              side="top"
                              sideOffset={8}
                              className={
                                tabMeta?.tooltip
                                  ? "pointer-events-none flex w-[236px] flex-col items-stretch gap-2 rounded-xl border border-border/70 bg-card/95 p-3 text-foreground shadow-[0_10px_28px_rgba(20,21,24,0.12)] backdrop-blur-md dark:bg-card"
                                  : "flex flex-col items-start gap-0.5 rounded-xl border border-border/70 bg-card/95 px-2.5 py-1.5 text-foreground shadow-md backdrop-blur-md"
                              }
                            >
                              {tabMeta?.tooltip ?? (
                                <>
                                  <span className="text-label font-medium">{fullHeading}</span>
                                  <span className="text-caption text-muted-foreground">
                                    {t`${sec.data.length} models`}
                                  </span>
                                </>
                              )}
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div
                role="listbox"
                aria-label={t`Available models`}
                className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2.5 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {loading ? (
                  <div className="flex items-center justify-center py-8 text-muted-foreground">
                    <Spinner className="size-4" />
                  </div>
                ) : displayedSections.length === 0 ? (
                  railSections.length === 0 && onConnect && !query.trim() ? null : (
                    <div className="py-6 text-center text-label text-muted-foreground">
                      <Trans>No matching models</Trans>
                    </div>
                  )
                ) : (
                  displayedSections.map((section) => (
                    <div key={section.key} className="flex flex-col gap-0.5">
                      {!resolvedProviderKey && section.heading ? (
                        <div className="flex items-center gap-1.5 px-3 pb-1 pt-1.5 text-caption font-medium text-muted-foreground">
                          {sectionMark(section.data) ? (
                            <ModelMarkIcon
                              mark={sectionMark(section.data)}
                              className="size-3.5 opacity-75"
                            />
                          ) : null}
                          <span className="truncate">{section.heading}</span>
                        </div>
                      ) : null}
                      {section.data.map((choice) => {
                        const isChecked = choice.key === value;
                        const contextLabel = formatContextWindow(choice.contextWindow);
                        return (
                          <button
                            key={choice.key}
                            type="button"
                            role="option"
                            aria-selected={isChecked}
                            data-checked={isChecked ? "true" : "false"}
                            aria-label={choice.label}
                            onClick={() => {
                              onChange(choice.key);
                              if (!staysOpen?.(choice.key)) openChange(false);
                            }}
                            className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2.5 rounded-full px-3.5 py-2 text-left transition-colors ${
                              isChecked
                                ? "bg-muted text-foreground"
                                : "text-foreground hover:bg-muted/50"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={`truncate text-body-sm leading-5 ${
                                  isChecked ? "font-semibold" : "font-medium"
                                }`}
                              >
                                {choice.title ?? choice.label}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {contextLabel ? (
                                <span
                                  data-testid="model-context-window"
                                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-caption font-medium tabular-nums text-muted-foreground ${
                                    isChecked ? "bg-card/85" : "bg-muted/70"
                                  }`}
                                >
                                  {contextLabel}
                                </span>
                              ) : null}
                              <CheckIcon
                                aria-hidden="true"
                                className={`size-4 shrink-0 transition-opacity ${
                                  isChecked ? "text-foreground opacity-100" : "opacity-0"
                                }`}
                              />
                            </div>
                          </button>
                        );
                      })}
                      {section.collapsed ? (
                        <div className="mt-1 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setExpanded(new Set(expanded).add(section.key))}
                            className="flex h-8 w-full cursor-pointer items-center justify-center gap-1 rounded-full text-label font-medium text-muted-foreground transition-colors hover:bg-muted/55 hover:text-foreground"
                          >
                            <span>{t`Show more models`}</span>
                            <ChevronDownIcon className="size-3.5" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
                {!loading && railSections.length === 0 && onConnect && !query.trim() ? (
                  <div className="flex flex-col items-center gap-2 py-2">
                    {emptyStateText ? (
                      <p className="text-center text-label text-muted-foreground">
                        {emptyStateText}
                      </p>
                    ) : null}
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      aria-label={emptyConnectLabel ?? t`Connect a model`}
                      onClick={() => {
                        openChange(false);
                        onConnect();
                      }}
                      className="flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-border/70 px-3.5 py-2 text-body-sm font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                    >
                      <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      <span>{emptyConnectLabel ?? t`Connect a model`}</span>
                    </button>
                  </div>
                ) : null}
              </div>

              {bottomBar ? (
                <div className="shrink-0 border-t border-border/50 bg-muted/30 px-3.5 py-2.5">
                  {bottomBar}
                </div>
              ) : null}
            </div>
          ) : (
            <Command
              shouldFilter={false}
              className="h-auto min-h-0 max-h-(--available-height) rounded-none bg-popover *:data-[slot=command-input-wrapper]:shrink-0"
            >
              {showSearch ? (
                <ListSearchInput
                  command
                  query={query}
                  setQuery={setQuery}
                  label={t`Search models`}
                  placeholder={t`Search`}
                />
              ) : null}
              <CommandList className="max-h-80 min-h-0 flex-1 overflow-y-auto">
                <CommandEmpty>
                  <Trans>No matching models</Trans>
                </CommandEmpty>
                {sections.map((section) => (
                  <CommandGroup
                    key={section.key}
                    heading={
                      section.heading ? (
                        <span className="flex items-center gap-1.5">
                          {sectionMark(section.data) ? (
                            <ModelMarkIcon mark={sectionMark(section.data)} className="size-3" />
                          ) : null}
                          {section.heading}
                        </span>
                      ) : undefined
                    }
                  >
                    {section.data.map((choice) => (
                      <CommandItem
                        key={choice.key}
                        aria-label={choice.label}
                        value={choice.key}
                        data-checked={choice.key === value}
                        onSelect={() => {
                          onChange(choice.key);
                          if (!staysOpen?.(choice.key)) openChange(false);
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {choice.title ?? choice.label}
                        </span>
                      </CommandItem>
                    ))}
                    {section.collapsed ? (
                      <CommandItem
                        value={`more:${section.key}`}
                        className="text-muted-foreground"
                        onSelect={() => setExpanded(new Set(expanded).add(section.key))}
                      >
                        {t`Show more`}
                      </CommandItem>
                    ) : null}
                  </CommandGroup>
                ))}
                {onConnect ? (
                  <CommandGroup>
                    <CommandItem
                      value="connect-a-model"
                      onSelect={() => {
                        openChange(false);
                        onConnect();
                      }}
                    >
                      <PlusIcon aria-hidden="true" className="size-4" />
                      {t`Connect a model`}
                    </CommandItem>
                  </CommandGroup>
                ) : null}
              </CommandList>
            </Command>
          )}
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

/** A provider section's maker, when its models share one. */
function sectionMark(models: readonly ChatModelChoice[]) {
  const first = models[0] ? modelMark(models[0]) : undefined;
  return first && models.every((model) => modelMark(model) === first) ? first : undefined;
}

/** Trim trailing parenthetical account/email details and redundant suffixes so platform pills stay short. */
function shortProviderLabel(heading: string) {
  const withoutAccount = heading.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const compact = withoutAccount.replace(/(?:\s+CLI|\s*订阅)$/i, "").trim();
  return compact || withoutAccount || heading;
}

/** Format a model's context window size compactly (e.g. `200K`, `256K`, `1M`). */
function formatContextWindow(tokens?: number): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    if (tokens % 1_048_576 === 0) return `${tokens / 1_048_576}M`;
    return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  }
  if (tokens >= 1_000) {
    if (tokens % 1_024 === 0 && (tokens / 1_024) % 16 === 0) {
      return `${tokens / 1_024}K`;
    }
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}
