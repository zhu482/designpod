import { useLingui } from "@lingui/react/macro";
import { formatCleanModelLabel } from "@designpod/canvas-components";
import type { LoomMediaModelSpec, LoomMediaProviderSpec } from "@designpod/canvas-contracts/ipc";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ListSearchInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@designpod/ui-web";
import { ChevronDown, Ellipsis as MoreHorizontal, Plus } from "lucide-react";
import type { ReactElement } from "react";
import { useMemo, useRef, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import type { LoomMediaModalityTab, ReadyMediaModelOption } from "./LoomMediaConfigSection";

function MediaModelPopoverPicker({
  trigger,
  label,
  options,
  currentId,
  autoLabel,
  disabled,
  testIdPrefix,
  onPick,
}: {
  trigger: ReactElement;
  label: string;
  options: readonly ReadyMediaModelOption[];
  currentId?: string | null;
  autoLabel?: string | null;
  disabled?: boolean;
  testIdPrefix: string;
  onPick: (nextModelId: string | null) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const showSearch = options.length >= 6;
  const needle = query.trim().toLowerCase();

  const grouped = useMemo(() => {
    const map = new Map<string, ReadyMediaModelOption[]>();
    for (const opt of options) {
      if (needle) {
        const hay = `${opt.model.label} ${opt.model.id} ${opt.providerLabel}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      const list = map.get(opt.providerLabel) ?? [];
      list.push(opt);
      map.set(opt.providerLabel, list);
    }
    return [...map.entries()];
  }, [options, needle]);

  const canPick = Boolean(autoLabel) || options.length > 0;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setOpen(false);
          return;
        }
        setQuery("");
        setOpen(true);
      }}
    >
      <PopoverTrigger render={trigger} aria-label={label} disabled={disabled || !canPick} />
      <PopoverContent
        align="end"
        sideOffset={6}
        initialFocus={showSearch ? searchRef : undefined}
        className="w-[min(340px,var(--available-width))] gap-0 overflow-hidden rounded-2xl border border-border/70 bg-popover p-0 shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] motion-reduce:animate-none dark:shadow-lg"
      >
        <Command label={t`Search models`} shouldFilter={false} loop>
          {showSearch ? (
            <ListSearchInput
              command
              inputRef={searchRef}
              query={query}
              setQuery={setQuery}
              label={t`Search models`}
              placeholder={t`Search models or engines...`}
            />
          ) : null}
          <CommandList label={t`Model options`} className="rk-scroll max-h-80">
            <CommandEmpty>{t`No matching ready models`}</CommandEmpty>
            {autoLabel && !needle ? (
              <CommandGroup>
                <CommandItem
                  value="__auto__"
                  data-testid={`${testIdPrefix}-option-auto`}
                  data-checked={!currentId}
                  onSelect={() => {
                    onPick(null);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{autoLabel}</span>
                </CommandItem>
              </CommandGroup>
            ) : null}
            {grouped.map(([providerName, entries]) => (
              <CommandGroup key={providerName} heading={providerName}>
                {entries.map((entry) => {
                  const selected = entry.model.id === currentId;
                  return (
                    <CommandItem
                      key={entry.model.id}
                      value={entry.model.id}
                      data-checked={selected}
                      data-testid={`${testIdPrefix}-option-${entry.model.id}`}
                      onSelect={() => {
                        if (!selected) {
                          onPick(entry.model.id);
                        }
                        setOpen(false);
                      }}
                    >
                      <ProviderBrandIcon
                        size="sm"
                        providerId={entry.model.provider}
                        modelId={entry.model.id}
                        name={entry.model.label}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {formatCleanModelLabel(entry.model.label)}
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Shared media default + ordered fallback selector matching Loom's native `SettingsRow` +
 * `SETTINGS_SELECT_PILL` grammar: clean row inside `SettingsGroup`, right-aligned pill trigger
 * with searchable Popover+Command picker, and compact inline fallback pills below.
 */
export function MediaModelRoleList({
  surface,
  title,
  autoLabel,
  readyOptions,
  catalogModels,
  providers,
  defaultModel,
  fallbackModels,
  saving = false,
  testIdPrefix = "loom-media",
  onChangeDefault,
  onChangeFallbacks,
}: {
  surface: LoomMediaModalityTab;
  title: string;
  autoLabel?: string;
  readyOptions: readonly ReadyMediaModelOption[];
  catalogModels: readonly LoomMediaModelSpec[];
  providers: readonly LoomMediaProviderSpec[];
  defaultModel: string | null | undefined;
  fallbackModels: readonly string[];
  saving?: boolean;
  testIdPrefix?: string;
  onChangeDefault: (nextDefault: string | null, nextFallbacks?: string[]) => void;
  onChangeFallbacks: (nextFallbacks: string[]) => void;
}) {
  const { t } = useLingui();
  const resolvedAutoLabel = autoLabel ?? t`Auto (prioritize ready)`;
  const readyById = new Map(readyOptions.map((opt) => [opt.model.id, opt]));
  const catalogById = new Map(catalogModels.map((m) => [m.id, m]));
  const providerById = new Map(providers.map((p) => [p.id, p]));

  const currentDefault = defaultModel?.trim() || null;
  const defaultIsReady = currentDefault ? readyById.has(currentDefault) : true;
  const activeDefaultReadyEntry = currentDefault ? readyById.get(currentDefault) : undefined;
  const activeDefaultCatalog = currentDefault
    ? (activeDefaultReadyEntry?.model ?? catalogById.get(currentDefault))
    : undefined;
  const activeDefaultProvider = activeDefaultCatalog
    ? providerById.get(activeDefaultCatalog.provider)
    : undefined;

  const primaryLabel = currentDefault
    ? formatCleanModelLabel(activeDefaultCatalog?.label ?? currentDefault)
    : readyOptions.length === 0
      ? t`No ready engines`
      : resolvedAutoLabel;
  const primaryProviderLabel = currentDefault
    ? (activeDefaultReadyEntry?.providerLabel ??
      activeDefaultProvider?.label ??
      activeDefaultCatalog?.provider)
    : undefined;

  const availableBackupOptions = readyOptions.filter(
    (opt) => opt.model.id !== currentDefault && !fallbackModels.includes(opt.model.id),
  );

  const moveFallback = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= fallbackModels.length) return;
    const next = [...fallbackModels];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(nextIdx, 0, moved);
    onChangeFallbacks(next);
  };

  return (
    <div className="px-6 py-4" data-testid={`${testIdPrefix}-routing-card-${surface}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0">
          <div className="text-body leading-[20px] font-semibold tracking-[-0.01em] text-foreground">
            {title}
          </div>
          <p className="mt-0.5 text-label leading-[18px] text-muted-foreground">
            {readyOptions.length > 0
              ? fallbackModels.length > 0
                ? t`${readyOptions.length} ready models available · ${fallbackModels.length} fallbacks set`
                : t`${readyOptions.length} ready models available`
              : t`No ready engines yet — configure one in Providers first`}
          </p>
        </div>

        <MediaModelPopoverPicker
          trigger={
            <button
              type="button"
              data-testid={`${testIdPrefix}-default-trigger-${surface}`}
              className="inline-flex h-9 w-full max-w-[280px] sm:w-64 cursor-pointer items-center justify-between gap-2 rounded-full border border-border/70 bg-secondary/80 px-3.5 text-label font-medium text-foreground shadow-none outline-none transition-colors hover:border-border hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55 dark:bg-muted/60"
            >
              <span className="flex min-w-0 flex-1 items-center gap-2">
                {currentDefault && activeDefaultCatalog ? (
                  <ProviderBrandIcon
                    size="sm"
                    providerId={activeDefaultCatalog.provider}
                    modelId={activeDefaultCatalog.id}
                    name={activeDefaultCatalog.label}
                  />
                ) : null}
                <span className="min-w-0 truncate text-start">{primaryLabel}</span>
                {currentDefault && !defaultIsReady ? (
                  <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                    {t`Not ready`}
                  </span>
                ) : null}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          }
          label={t`Select ${title}`}
          options={readyOptions}
          currentId={defaultIsReady ? currentDefault : null}
          autoLabel={resolvedAutoLabel}
          disabled={saving}
          testIdPrefix={testIdPrefix}
          onPick={(nextDefault) => {
            const nextFallbacks =
              nextDefault && fallbackModels.includes(nextDefault)
                ? fallbackModels.filter((id) => id !== nextDefault)
                : undefined;
            onChangeDefault(nextDefault, nextFallbacks);
          }}
        />
      </div>

      {fallbackModels.length > 0 || availableBackupOptions.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {fallbackModels.length > 0 ? (
            <span className="me-0.5 text-caption font-medium text-muted-foreground">
              {t`Fallbacks`}
            </span>
          ) : null}

          {fallbackModels.map((fallbackId, idx) => {
            const readyEntry = readyById.get(fallbackId);
            const catalogSpec = readyEntry?.model ?? catalogById.get(fallbackId);
            const providerSpec = catalogSpec ? providerById.get(catalogSpec.provider) : undefined;
            const displayLabel = formatCleanModelLabel(catalogSpec?.label ?? fallbackId);
            const providerId = catalogSpec?.provider ?? fallbackId;
            const providerName = providerSpec?.label ?? readyEntry?.providerLabel ?? providerId;
            const isReady = Boolean(readyEntry);
            const slotOptions = readyOptions.filter(
              (opt) =>
                opt.model.id === fallbackId ||
                (opt.model.id !== currentDefault && !fallbackModels.includes(opt.model.id)),
            );
            return (
              <div
                key={fallbackId}
                data-testid={`${testIdPrefix}-fallback-item-${fallbackId}`}
                className="inline-flex h-7 max-w-full items-center gap-1 rounded-full border border-border/60 bg-background pl-1.5 pr-1 text-caption font-medium text-foreground shadow-2xs transition-colors hover:border-border dark:bg-secondary/50"
              >
                <span className="grid size-4 shrink-0 place-items-center rounded-full bg-secondary font-mono text-[10px] text-muted-foreground tabular-nums">
                  {idx + 1}
                </span>
                <ProviderBrandIcon
                  size="sm"
                  providerId={providerId}
                  modelId={catalogSpec?.id ?? fallbackId}
                  name={catalogSpec?.label ?? providerName}
                />
                <MediaModelPopoverPicker
                  trigger={
                    <button
                      type="button"
                      className="min-w-0 max-w-[168px] cursor-pointer truncate rounded-sm px-0.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      {displayLabel}
                    </button>
                  }
                  label={t`Replace fallback ${displayLabel}`}
                  options={slotOptions}
                  currentId={fallbackId}
                  disabled={saving}
                  testIdPrefix={testIdPrefix}
                  onPick={(replacementId) => {
                    if (!replacementId) return;
                    const next = fallbackModels.map((id, i) => (i === idx ? replacementId : id));
                    onChangeFallbacks(next);
                  }}
                />
                {!isReady ? (
                  <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                    {t`Not ready`}
                  </span>
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={t`More actions for ${displayLabel}`}
                        disabled={saving}
                      />
                    }
                  >
                    <MoreHorizontal className="size-3.5" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[160px]">
                    <DropdownMenuItem
                      disabled={idx === 0}
                      onClick={() => moveFallback(idx, -1)}
                    >
                      {t`Move up`}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={idx === fallbackModels.length - 1}
                      onClick={() => moveFallback(idx, 1)}
                    >
                      {t`Move down`}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() =>
                        onChangeFallbacks(fallbackModels.filter((id) => id !== fallbackId))
                      }
                    >
                      {t`Remove`}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })}

          {availableBackupOptions.length > 0 ? (
            <MediaModelPopoverPicker
              trigger={
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-add-fallback-${surface}`}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-dashed border-border/80 bg-transparent px-2.5 text-caption font-medium text-muted-foreground outline-none transition-colors hover:border-foreground/30 hover:bg-secondary/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="size-3" aria-hidden />
                  <span>{t`Add fallback model`}</span>
                </button>
              }
              label={t`Add fallback model for ${title}`}
              options={availableBackupOptions}
              disabled={saving}
              testIdPrefix={testIdPrefix}
              onPick={(addedId) => {
                if (!addedId || fallbackModels.includes(addedId)) return;
                onChangeFallbacks([...fallbackModels, addedId]);
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
