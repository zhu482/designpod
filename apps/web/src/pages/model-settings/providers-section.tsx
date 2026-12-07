import { t as coreT } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { LoomCliProviderId, LoomCliProviderStatus } from "@loom/contracts/ipc";
import { useListSearch } from "@opendesignbot/chat-ui/hooks";
import {
  MAX_MODEL_CONNECTION_LABEL,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@opendesignbot/contracts";
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  cn,
  Input,
  ListSearchInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SectionHeading,
  Switch,
} from "@opendesignbot/ui-web";
import { ChevronRight, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import type { ModelCredential } from "../../lib/models/model-auth";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import type { ConnectableProvider } from "./role-model-picker";

function isLocalBaseUrl(baseUrl?: string): boolean {
  if (!baseUrl) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/i.test(
    baseUrl.trim(),
  );
}

const OFFICIAL_CODING_PLAN_PROVIDER_IDS = new Set([
  "kimi-coding",
  "opencode-go",
  "qwen-token-plan",
  "qwen-token-plan-cn",
  "qwen-token-plan-individual",
  "qwen-token-plan-individual-cn",
  "xiaomi-token-plan-ams",
  "xiaomi-token-plan-cn",
  "xiaomi-token-plan-sgp",
  "zai",
  "zai-coding-cn",
]);

function credentialSourceBadge(credential: ModelCredential): string | null {
  if (credential.authKind === "oauth") return coreT`Subscription`;
  if (credential.baseUrl) {
    if (isLocalBaseUrl(credential.baseUrl)) return coreT`Local`;
    if (/coding|token-plan/i.test(credential.baseUrl)) return coreT`Plan`;
    return coreT`Custom`;
  }
  if (OFFICIAL_CODING_PLAN_PROVIDER_IDS.has(credential.provider)) return coreT`Plan`;
  if (credential.authKind === "openai_compatible") return coreT`Custom`;
  if (credential.authKind === "api_key") return "API";
  return null;
}

function normalizeUrl(url?: string): string {
  return (url ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

function isCustomApiProvider(provider: ConnectableProvider): boolean {
  return provider.id === OPENAI_COMPATIBLE_PROVIDER_ID && !provider.baseUrl;
}

function providerDisplayName(provider: ConnectableProvider): string {
  return isCustomApiProvider(provider)
    ? coreT`Custom API (OpenAI / Anthropic Compatible)`
    : provider.name;
}

/** Every connection the member has, with the way to add another, even for a connected provider. */
export function ProvidersSection({
  heading,
  sectionTestId = "model-providers",
  headerAction,
  emptyMessage,
  emptyActionLabel,
  onEmptyAction,
  hideAddRow = false,
  credentials,
  readyCliProviders = [],
  togglingCliId,
  togglingCredentialId,
  providers,
  name: nameOf,
  disabled,
  externalQuery,
  onAdd,
  onOpen,
  onOpenCliProvider,
  onToggleCliEnabled,
  onToggleCredentialEnabled,
  panel,
}: {
  heading?: ReactNode;
  sectionTestId?: string;
  headerAction?: ReactNode;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  hideAddRow?: boolean;
  credentials: ModelCredential[];
  readyCliProviders?: readonly LoomCliProviderStatus[];
  togglingCliId?: LoomCliProviderId | null;
  togglingCredentialId?: string | null;
  /** Every provider that can be connected, connected ones included. */
  providers: ConnectableProvider[];
  /** A connection's name, such as "OpenAI" or "OpenAI (Work)". */
  name: (credential: ModelCredential) => string;
  disabled?: boolean;
  externalQuery?: string;
  onAdd: (provider: ConnectableProvider) => void;
  /** Opens a connection's page. */
  onOpen: (credential: ModelCredential) => void;
  /** Opens a ready CLI provider's detail page. */
  onOpenCliProvider?: (providerId: LoomCliProviderId) => void;
  /** Toggles whether an installed+signed-in CLI is enabled. */
  onToggleCliEnabled?: (providerId: LoomCliProviderId, enabled: boolean) => void;
  /** Toggles whether a connected account credential is enabled. */
  onToggleCredentialEnabled?: (credentialId: string, enabled: boolean) => void;
  /** The form for a new connection, shown after the list. */
  panel?: ReactNode;
}) {
  const { t } = useLingui();
  const [search, setSearch] = useState("");
  const unifiedSwitchColumn = Boolean(onToggleCredentialEnabled || onToggleCliEnabled);
  const sortedCredentials = [...credentials].sort((left, right) =>
    nameOf(left).localeCompare(nameOf(right)),
  );
  const needle = (externalQuery !== undefined ? externalQuery : search).trim().toLowerCase();
  const visibleCredentials = needle
    ? sortedCredentials.filter(
        (credential) =>
          nameOf(credential).toLowerCase().includes(needle) ||
          credential.provider.toLowerCase().includes(needle),
      )
    : sortedCredentials;
  const visibleReadyClis = needle
    ? readyCliProviders.filter((item) =>
        `${item.name} ${item.id} ${item.description} ${item.authSummary}`
          .toLowerCase()
          .includes(needle),
      )
    : readyCliProviders;
  const matchingAvailable =
    externalQuery !== undefined && needle
      ? providers.filter((item) => {
          const alreadyConnected = item.baseUrl
            ? credentials.some(
                (credential) => normalizeUrl(credential.baseUrl) === normalizeUrl(item.baseUrl),
              )
            : credentials.some((credential) => credential.provider === item.id);
          if (alreadyConnected) return false;
          const text = [
            providerDisplayName(item),
            item.name,
            item.id,
            item.badge,
            ...(item.keywords ?? []),
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return text.includes(needle);
        })
      : [];

  return (
    <section className="mb-8" data-testid={sectionTestId}>
      <div className="mb-2 flex items-center justify-between gap-3 px-0.5">
        <SectionHeading className="mb-0">{heading ?? <Trans>Providers</Trans>}</SectionHeading>
        <div className="flex items-center gap-2">
          {externalQuery === undefined && credentials.length >= 4 ? (
            <div className="w-44">
              <ListSearchInput
                query={search}
                setQuery={setSearch}
                label={t`Search providers`}
                placeholder={t`Search`}
              />
            </div>
          ) : null}
          {headerAction}
        </div>
      </div>
      <ul className="overflow-hidden divide-y divide-border/45 rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        {visibleCredentials.map((credential) => {
          const sourceBadge = credentialSourceBadge(credential);
          const displayName = nameOf(credential);
          const credentialEnabled = !credential.disabled;
          return (
            <li
              key={credential.id}
              data-testid={`model-provider-${credential.id}`}
              className="flex items-center"
            >
              <div className="min-w-0 flex-1">
                <SettingsListRow
                  disabled={disabled}
                  showChevron={!unifiedSwitchColumn}
                  onClick={() => onOpen(credential)}
                  leading={
                    <ProviderBrandIcon
                      providerId={credential.provider}
                      name={displayName}
                      baseUrl={credential.baseUrl}
                      kind="provider"
                    />
                  }
                  label={displayName}
                  labelTestId="provider-row-name"
                >
                  {sourceBadge ? (
                    <span className="shrink-0 rounded-full bg-secondary/85 px-2.5 py-0.5 text-label font-medium text-muted-foreground">
                      {sourceBadge}
                    </span>
                  ) : null}
                  {credential.reconnectRequired ? (
                    <span className="shrink-0 text-body-sm text-warning">
                      <Trans>Sign in again</Trans>
                    </span>
                  ) : (
                    <span
                      className={`size-2 shrink-0 rounded-full ${
                        credentialEnabled ? "bg-success" : "bg-muted-foreground/40"
                      }`}
                      aria-hidden
                    />
                  )}
                </SettingsListRow>
              </div>
              {unifiedSwitchColumn ? (
                <div className="shrink-0 pe-6">
                  <Switch
                    size="sm"
                    checked={credentialEnabled}
                    disabled={
                      disabled ||
                      togglingCredentialId === credential.id ||
                      !onToggleCredentialEnabled
                    }
                    aria-label={t`Enable ${displayName}`}
                    data-testid={`credential-toggle-${credential.id}`}
                    onCheckedChange={(checked) =>
                      onToggleCredentialEnabled?.(credential.id, checked)
                    }
                  />
                </div>
              ) : null}
            </li>
          );
        })}
        {visibleReadyClis.map((item) => (
          <li
            key={`cli-${item.id}`}
            data-testid={`mixed-cli-provider-${item.id}`}
            className="flex items-center"
          >
            <div className="min-w-0 flex-1">
              <SettingsListRow
                disabled={disabled || !onOpenCliProvider}
                showChevron={!unifiedSwitchColumn}
                onClick={() => onOpenCliProvider?.(item.id)}
                leading={<ProviderBrandIcon providerId={item.id} name={item.name} kind="cli" />}
                label={item.name}
                labelTestId="cli-provider-row-name"
              >
                <span className="shrink-0 rounded-full bg-secondary/85 px-2.5 py-0.5 text-label font-medium text-muted-foreground">
                  {t`Local CLI`}
                </span>
                {item.runtimeSupported && item.category === "both" ? (
                  <span className="shrink-0 rounded-full bg-accent px-2.5 py-0.5 text-label font-medium text-foreground">
                    {t`Chat & Image`}
                  </span>
                ) : !item.runtimeSupported && item.category === "both" ? (
                  <span className="shrink-0 rounded-full bg-accent px-2.5 py-0.5 text-label font-medium text-foreground">
                    {t`Image Ready`}
                  </span>
                ) : !item.runtimeSupported ? (
                  <span className="shrink-0 rounded-full bg-secondary/85 px-2.5 py-0.5 text-label font-medium text-muted-foreground">
                    {t`Manage Only`}
                  </span>
                ) : null}
                {item.updateAvailable && item.latestVersion ? (
                  <span className="shrink-0 rounded-full bg-primary px-2.5 py-0.5 text-label font-medium text-primary-foreground">
                    {t`Update v${item.latestVersion}`}
                  </span>
                ) : null}
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    item.enabled ? "bg-success" : "bg-muted-foreground/40"
                  }`}
                  aria-hidden
                />
              </SettingsListRow>
            </div>
            {onToggleCliEnabled ? (
              <div className="shrink-0 pe-6">
                <Switch
                  size="sm"
                  checked={item.enabled}
                  disabled={disabled || togglingCliId === item.id}
                  aria-label={t`Enable ${item.name}`}
                  data-testid={`cli-toggle-${item.id}`}
                  onCheckedChange={(checked) => onToggleCliEnabled(item.id, checked)}
                />
              </div>
            ) : null}
          </li>
        ))}
        {needle && visibleCredentials.length === 0 && visibleReadyClis.length === 0 ? (
          <li className="px-6 py-4 text-body-sm text-muted-foreground">
            <Trans>No matching providers</Trans>
          </li>
        ) : null}
        {!needle &&
        visibleCredentials.length === 0 &&
        visibleReadyClis.length === 0 &&
        emptyMessage ? (
          <li className="flex items-center justify-between gap-3 px-6 py-4">
            <span className="text-body-sm text-muted-foreground">{emptyMessage}</span>
            {emptyActionLabel && onEmptyAction ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={onEmptyAction}
                className="shrink-0 rounded-full"
              >
                {emptyActionLabel}
              </Button>
            ) : null}
          </li>
        ) : null}
        {hideAddRow ? null : (
          <li>
            <AddProvider providers={providers} disabled={disabled} onPick={onAdd} />
          </li>
        )}
      </ul>
      {matchingAvailable.length > 0 ? (
        <div className="mt-3" data-testid="provider-search-quick-add">
          <div className="mb-1.5 px-0.5 text-label font-medium text-muted-foreground">
            {t`Quick-connect available providers`}
          </div>
          <ul className="overflow-hidden divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/95 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
            {matchingAvailable.slice(0, 8).map((item) => (
              <li key={`${item.id}:${item.baseUrl ?? ""}`}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onAdd(item)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start text-body-sm transition-colors hover:bg-muted/40 disabled:opacity-50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <ProviderBrandIcon
                      providerId={item.id}
                      name={item.name}
                      baseUrl={item.baseUrl}
                      kind="provider"
                      size="sm"
                    />
                    <span className="truncate font-medium text-foreground">
                      {providerDisplayName(item)}
                    </span>
                    {item.badge ? (
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                        {item.badge}
                      </span>
                    ) : null}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted/70 px-2.5 py-0.5 text-caption font-medium text-foreground">
                    <Plus className="size-3" />
                    <span>{t`Connect`}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {panel}
    </section>
  );
}

/** Renames a connection: a button that opens its name field, saved on its own. */
export function ConnectionNameField({
  credential,
  disabled,
}: {
  credential: ModelCredential;
  /** Another save on the connection is in flight. */
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [name, setName] = useState<string | null>(null);
  const rename = useSave({
    save: (label: string, rpc) => rpc.models.rename({ credentialId: credential.id, label }),
    stale: [queries.models.credentials.key()],
    onSaved: () => setName(null),
  });
  const saving = rename.pending;
  if (name === null)
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => setName(credential.label)}
      >
        <Trans>Rename</Trans>
      </Button>
    );
  const trimmed = name.trim();
  return (
    <form
      className="w-full"
      onSubmit={(event) => {
        event.preventDefault();
        if (!trimmed || trimmed === credential.label) return setName(null);
        rename.run(trimmed);
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-label={t`Name`}
          autoFocus
          maxLength={MAX_MODEL_CONNECTION_LABEL}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setName(null);
          }}
          size="lg"
          className="text-foreground"
        />
        <Button
          type="submit"
          variant="secondary"
          size="lg"
          disabled={saving || disabled || !trimmed}
        >
          {saving ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
        </Button>
      </div>
      {rename.error ? (
        <p className="mt-2 text-body text-destructive">
          {errorText(rename.error, t`Could not rename connection`)}
        </p>
      ) : null}
    </form>
  );
}

function renderProviderCommandItem(
  provider: ConnectableProvider,
  onPick: (provider: ConnectableProvider) => void,
  close: () => void,
) {
  const customApi = isCustomApiProvider(provider);
  const label = providerDisplayName(provider);
  const badge = provider.badge ?? (customApi ? coreT`Custom URL` : undefined);
  return (
    <CommandItem
      key={`${provider.id}:${provider.baseUrl ?? ""}`}
      value={`${provider.id}:${provider.baseUrl ?? ""}`}
      onSelect={() => {
        close();
        onPick(provider);
      }}
    >
      <ProviderBrandIcon
        providerId={provider.id}
        name={provider.name}
        baseUrl={provider.baseUrl}
        kind="provider"
        size="sm"
        className="me-2"
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge ? (
        <span className="ms-2 shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
          {badge}
        </span>
      ) : null}
    </CommandItem>
  );
}

function AddProvider({
  providers,
  disabled,
  onPick,
}: {
  providers: ConnectableProvider[];
  disabled?: boolean;
  onPick: (provider: ConnectableProvider) => void;
}) {
  const { t } = useLingui();
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const {
    query,
    setQuery,
    showSearch,
    visible: matching,
  } = useListSearch(providers, {
    text: (provider) =>
      [providerDisplayName(provider), provider.name, provider.badge, ...(provider.keywords ?? [])]
        .filter(Boolean)
        .join(" "),
  });
  const hasCategories =
    matching.some((provider) => provider.category !== undefined) ||
    matching.some(isCustomApiProvider);
  const groupedSections = hasCategories
    ? [
        {
          key: "custom-api",
          heading: t`Custom API`,
          items: matching.filter(isCustomApiProvider),
        },
        {
          key: "subscription",
          heading: t`One-Click Subscriptions`,
          items: matching.filter((p) => p.category === "subscription"),
        },
        {
          key: "coding-plan",
          heading: t`Coding / Token Plans`,
          items: matching.filter((p) => p.category === "coding-plan"),
        },
        {
          key: "official",
          heading: t`Official APIs`,
          items: matching.filter((p) => !isCustomApiProvider(p) && !p.category && !p.baseUrl),
        },
        {
          key: "cloud",
          heading: t`Cloud API Presets`,
          items: matching.filter(
            (p) => p.category === "cloud" || (!p.category && Boolean(p.baseUrl)),
          ),
        },
        {
          key: "local",
          heading: t`Local Model Servers`,
          items: matching.filter((p) => p.category === "local"),
        },
      ].filter((section) => section.items.length > 0)
    : [];

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setQuery("");
        setOpen(next);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            className="flex w-full items-center gap-1.5 rounded-b-3xl px-6 py-3 text-start text-body-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Plus className="size-4" aria-hidden />
            <Trans>Add provider</Trans>
          </button>
        }
      />
      <PopoverContent
        align="start"
        sideOffset={6}
        initialFocus={showSearch ? searchRef : undefined}
        className="w-[min(380px,var(--available-width))] gap-0 overflow-hidden p-0 motion-reduce:animate-none"
      >
        <Command
          tabIndex={showSearch ? undefined : 0}
          label={t`Add provider`}
          shouldFilter={false}
          loop
        >
          {showSearch ? (
            <ListSearchInput
              command
              inputRef={searchRef}
              query={query}
              setQuery={setQuery}
              label={t`Add provider`}
              placeholder={t`Search`}
            />
          ) : null}
          <CommandList className="rk-scroll max-h-80">
            <CommandEmpty>
              <Trans>No results</Trans>
            </CommandEmpty>
            {hasCategories ? (
              groupedSections.map((section) => (
                <CommandGroup key={section.key} heading={section.heading}>
                  {section.items.map((provider) =>
                    renderProviderCommandItem(provider, onPick, () => setOpen(false)),
                  )}
                </CommandGroup>
              ))
            ) : (
              <CommandGroup>
                {matching.map((provider) =>
                  renderProviderCommandItem(provider, onPick, () => setOpen(false)),
                )}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** One row of a settings list that opens its own page. */
export function SettingsListRow({
  leading,
  label,
  labelTestId,
  disabled,
  showChevron = true,
  onClick,
  className,
  children,
}: {
  leading?: ReactNode;
  label: ReactNode;
  labelTestId?: string;
  disabled?: boolean;
  showChevron?: boolean;
  onClick: () => void;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-[56px] w-full items-center gap-3 py-3 ps-6 pe-3 text-start outline-none first:rounded-t-2xl hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      {leading}
      <span
        data-testid={labelTestId}
        className="min-w-0 flex-1 truncate text-body font-semibold tracking-[-0.01em] text-foreground"
      >
        {label}
      </span>
      {children}
      {showChevron ? (
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
          aria-hidden
        />
      ) : null}
    </button>
  );
}
