import { useListSearch } from "@designpod/chat-ui/hooks";
import type { ConnectionModel } from "@designpod/core";
import { Button, cn, ListSearchInput, SectionHeading, Spinner, Switch } from "@designpod/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { CircleAlert as AlertCircle, Check, Plus, RefreshCw, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { SettingsPageHeader } from "../../components/settings/SettingsPageHeader";
import { SettingsListRow } from "./providers-section";

type ProviderModel = ConnectionModel;

export interface ProviderAccountEntry {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
  readonly reconnectRequired?: boolean;
}

export interface ProviderVisibleModelEntry {
  readonly id: string;
  readonly label: string;
  readonly isDefault?: boolean;
}

export interface ProviderConnectionDiagnostic {
  readonly busy: boolean;
  readonly result: {
    readonly ok: boolean;
    readonly latencyMs?: number;
    readonly message: string;
  } | null;
  readonly onTest: () => void;
}

export interface ProviderCatalogRefresh {
  readonly busy: boolean;
  readonly onRefresh: () => void;
}

/** One connection: its own diagnostics & settings, sibling accounts, model visibility toggles, and per-model overrides. */
export function ProviderPage({
  title,
  connection,
  footer,
  models,
  accounts,
  catalogModels,
  enabledModelIds,
  disabledModelIds,
  togglingModelId = null,
  onToggleModelVisibility,
  onToggleDisabledModels,
  modelCatalogRefresh,
  connectionDiagnostic,
  hideHeader = false,
  onSelectAccount,
  onAddAccount,
  onBack,
  onOpenModel,
}: {
  title: string;
  /** The connection's sign-in or key controls. */
  connection: ReactNode;
  /** Rename and disconnect, after everything else. */
  footer: ReactNode;
  models: ProviderModel[];
  accounts?: readonly ProviderAccountEntry[];
  catalogModels?: readonly ProviderVisibleModelEntry[];
  enabledModelIds?: readonly string[];
  disabledModelIds?: readonly string[];
  togglingModelId?: string | null;
  onToggleModelVisibility?: (nextEnabledModelIds: string[], toggledModelId: string) => void;
  onToggleDisabledModels?: (nextDisabledModelIds: string[], toggledModelId: string) => void;
  modelCatalogRefresh?: ProviderCatalogRefresh;
  connectionDiagnostic?: ProviderConnectionDiagnostic;
  hideHeader?: boolean;
  onSelectAccount?: (credentialId: string) => void;
  onAddAccount?: () => void;
  onBack: () => void;
  onOpenModel: (modelId: string) => void;
}) {
  const { t } = useLingui();
  const {
    query,
    setQuery,
    showSearch,
    visible: matching,
  } = useListSearch(models, {
    text: (model) => `${model.label} ${model.id}`,
    id: (model) => model.id,
  });
  const visibilityList = catalogModels ?? [];
  const {
    query: visibilityQuery,
    setQuery: setVisibilityQuery,
    showSearch: showVisibilitySearch,
    visible: matchingVisibility,
  } = useListSearch(visibilityList, {
    text: (model) => `${model.label} ${model.id}`,
    id: (model) => model.id,
    threshold: 6,
  });
  const disabledSet = new Set(disabledModelIds ?? []);
  const activeVisibilitySet =
    enabledModelIds && enabledModelIds.length > 0 && disabledSet.size === 0
      ? new Set(enabledModelIds)
      : new Set(visibilityList.filter((item) => !disabledSet.has(item.id)).map((item) => item.id));
  const enabledCount = visibilityList.filter((item) => activeVisibilitySet.has(item.id)).length;
  const hasVisibilityControls = Boolean(
    visibilityList.length >= 2 && (onToggleDisabledModels || onToggleModelVisibility),
  );
  const showAccountsSection = Boolean(accounts && (accounts.length > 1 || onAddAccount));

  return (
    <div data-testid="model-provider-page">
      {!hideHeader ? (
        <div className="mb-6">
          <SettingsPageHeader title={title} onBack={onBack} />
        </div>
      ) : null}
      {showAccountsSection ? (
        <section className="mb-6" data-testid="provider-accounts-section">
          <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
            <SectionHeading className="mb-0">
              <Trans>Accounts</Trans>
            </SectionHeading>
            {onAddAccount ? (
              <Button type="button" variant="secondary" size="sm" onClick={onAddAccount}>
                <Plus className="size-3.5" data-icon="inline-start" />
                <Trans>Add account</Trans>
              </Button>
            ) : null}
          </div>
          {accounts && accounts.length > 1 ? (
            <ul className="overflow-hidden divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/95 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
              {accounts.map((account) => (
                <li key={account.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!account.active) onSelectAccount?.(account.id);
                    }}
                    aria-current={account.active ? "true" : undefined}
                    className={cn(
                      "flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 py-2 text-start text-body-sm transition-colors",
                      account.active
                        ? "bg-muted/60 font-medium text-foreground"
                        : "text-foreground hover:bg-accent/50",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{account.label}</span>
                    {account.reconnectRequired ? (
                      <span className="shrink-0 text-label text-warning">
                        <Trans>Sign in again</Trans>
                      </span>
                    ) : null}
                    {account.active ? (
                      <Check className="size-4 shrink-0 text-foreground" aria-hidden />
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {connectionDiagnostic ? (
        <section
          data-testid="provider-connection-diagnostic"
          className="mb-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-body-sm font-semibold text-foreground">
              {t`Connection diagnostics`}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {modelCatalogRefresh && !hasVisibilityControls ? (
                <Button
                  type="button"
                  data-testid="provider-refresh-models-button"
                  variant="secondary"
                  size="sm"
                  disabled={modelCatalogRefresh.busy}
                  onClick={modelCatalogRefresh.onRefresh}
                  className="rounded-full"
                >
                  <RefreshCw
                    className={cn("size-3.5", modelCatalogRefresh.busy && "animate-spin")}
                    aria-hidden
                  />
                  <span>{modelCatalogRefresh.busy ? t`Refreshing…` : t`Refresh models`}</span>
                </Button>
              ) : null}
              <Button
                type="button"
                data-testid="provider-test-connection-button"
                variant="secondary"
                size="sm"
                disabled={connectionDiagnostic.busy}
                onClick={connectionDiagnostic.onTest}
                className="rounded-full"
              >
                {connectionDiagnostic.busy ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Zap className="size-3.5" />
                )}
                <span>{connectionDiagnostic.busy ? t`Testing…` : t`Test connection`}</span>
              </Button>
            </div>
          </div>
          {connectionDiagnostic.result ? (
            <div
              role={connectionDiagnostic.result.ok ? "status" : "alert"}
              data-testid="provider-test-connection-result"
              className={cn(
                "mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-body-sm",
                connectionDiagnostic.result.ok
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "bg-destructive/10 text-destructive",
              )}
            >
              {connectionDiagnostic.result.ok ? (
                <Check className="mt-0.5 size-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1 break-words">
                {connectionDiagnostic.result.message}
                {typeof connectionDiagnostic.result.latencyMs === "number"
                  ? ` (${connectionDiagnostic.result.latencyMs}ms)`
                  : ""}
              </span>
            </div>
          ) : null}
        </section>
      ) : null}
      {connection}
      {hasVisibilityControls ? (
        <section className="mt-8" data-testid="provider-model-visibility">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <SectionHeading className="mb-0">{t`Enabled models`}</SectionHeading>
              <span className="rounded-full bg-muted px-2 py-0.5 text-caption font-medium text-muted-foreground">
                {t`${enabledCount} / ${visibilityList.length} enabled`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {modelCatalogRefresh ? (
                <Button
                  type="button"
                  data-testid="provider-refresh-models-button"
                  variant="secondary"
                  size="sm"
                  disabled={modelCatalogRefresh.busy}
                  onClick={modelCatalogRefresh.onRefresh}
                  className="rounded-full"
                >
                  <RefreshCw
                    className={cn("size-3.5", modelCatalogRefresh.busy && "animate-spin")}
                    aria-hidden
                  />
                  <span>{modelCatalogRefresh.busy ? t`Refreshing…` : t`Refresh models`}</span>
                </Button>
              ) : null}
              {enabledCount < visibilityList.length ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={togglingModelId !== null}
                  onClick={() => {
                    if (onToggleDisabledModels) onToggleDisabledModels([], "__all__");
                    else onToggleModelVisibility?.([], "__all__");
                  }}
                  className="rounded-full"
                >
                  {t`Enable all`}
                </Button>
              ) : null}
            </div>
          </div>
          {showVisibilitySearch ? (
            <div className="mb-2.5">
              <ListSearchInput
                query={visibilityQuery}
                setQuery={setVisibilityQuery}
                label={t`Search available models`}
                placeholder={t`Search model name or ID`}
              />
            </div>
          ) : null}
          <ul className="overflow-hidden divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/95 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
            {matchingVisibility.map((item) => {
              const isEnabled = activeVisibilitySet.has(item.id);
              const locked = Boolean(item.isDefault) || (isEnabled && enabledCount <= 1);
              return (
                <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-body-sm font-medium text-foreground">
                        {item.label}
                      </span>
                      {item.isDefault ? (
                        <span className="rounded-full bg-primary px-2 py-0.5 text-caption font-medium text-primary-foreground">
                          {t`Default`}
                        </span>
                      ) : null}
                    </div>
                    {item.id !== item.label ? (
                      <p className="mt-0.5 truncate font-mono text-caption text-muted-foreground">
                        {item.id}
                      </p>
                    ) : null}
                  </div>
                  <Switch
                    checked={isEnabled}
                    disabled={locked || togglingModelId !== null}
                    aria-label={item.label}
                    onCheckedChange={(checked) => {
                      if (onToggleDisabledModels) {
                        const nextDisabledIds = visibilityList
                          .filter((candidate) =>
                            candidate.id === item.id
                              ? !checked
                              : !activeVisibilitySet.has(candidate.id),
                          )
                          .map((candidate) => candidate.id);
                        onToggleDisabledModels(nextDisabledIds, item.id);
                        return;
                      }
                      const nextIds = visibilityList
                        .filter((candidate) =>
                          candidate.id === item.id
                            ? checked
                            : activeVisibilitySet.has(candidate.id),
                        )
                        .map((candidate) => candidate.id);
                      const normalized = nextIds.length >= visibilityList.length ? [] : nextIds;
                      onToggleModelVisibility?.(normalized, item.id);
                    }}
                  />
                </li>
              );
            })}
            {matchingVisibility.length === 0 ? (
              <li className="px-4 py-3 text-body-sm text-muted-foreground">
                {t`No matching models`}
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}
      {models.length ? (
        <section className="mt-8" data-testid="model-provider-models">
          <SectionHeading className="mb-2.5">
            <Trans>Models</Trans>
          </SectionHeading>
          {showSearch ? (
            <div className="mb-2.5">
              <ListSearchInput
                query={query}
                setQuery={setQuery}
                label={t`Search models`}
                placeholder={t`Search`}
              />
            </div>
          ) : null}
          <ul className="divide-y divide-border rounded-xl border border-border">
            {matching.map((model) => (
              <li key={model.id}>
                <SettingsListRow
                  onClick={() => onOpenModel(model.id)}
                  label={model.label}
                  className="last:rounded-b-xl"
                />
              </li>
            ))}
            {matching.length ? null : (
              <li className="px-3 py-3 text-body text-muted-foreground">
                <Trans>No matching models</Trans>
              </li>
            )}
          </ul>
        </section>
      ) : null}
      {footer}
    </div>
  );
}
