import type {
  LoomCliCatalogSnapshot,
  LoomCliProviderId,
  LoomCliProviderStatus,
} from "@designpod/canvas-contracts/ipc";
import { Button, SectionHeading, Switch } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { loomCliProvidersApi } from "../../lib/loom/loom-api-client";

function isCliUsable(item: LoomCliProviderStatus): boolean {
  return item.installed && (item.loggedIn || item.authOptional === true);
}

function cliSortTier(item: LoomCliProviderStatus): number {
  if (isCliUsable(item)) return item.enabled ? 0 : 1;
  if (item.installed) return 2;
  return 3;
}

export function LoomCliProvidersSection({
  searchQuery = "",
  externalSnapshot,
  refreshingExternal,
  onRefreshUpdates,
  filterMode = "all",
  togglingCliId,
  onToggleCliEnabled,
  onOpenProvider,
}: {
  searchQuery?: string;
  externalSnapshot?: LoomCliCatalogSnapshot | null;
  refreshingExternal?: boolean;
  onRefreshUpdates?: () => void;
  filterMode?: "all" | "other-only";
  togglingCliId?: LoomCliProviderId | null;
  onToggleCliEnabled?: (providerId: LoomCliProviderId, enabled: boolean) => void;
  onOpenProvider: (providerId: LoomCliProviderId) => void;
}) {
  const { t } = useLingui();
  const [internalSnapshot, setInternalSnapshot] = useState<LoomCliCatalogSnapshot | null>(null);
  const [internalRefreshing, setInternalRefreshing] = useState(false);
  const [showUninstalled, setShowUninstalled] = useState(false);

  const load = useCallback(async (checkUpdates = false) => {
    if (checkUpdates) setInternalRefreshing(true);
    try {
      const next = await loomCliProvidersApi.list(checkUpdates);
      setInternalSnapshot(next);
    } catch {
      // Gracefully hide section if the deployment does not expose CLI management routes.
    } finally {
      setInternalRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (externalSnapshot !== undefined) return;
    void load(false);
  }, [externalSnapshot, load]);

  const snapshot = externalSnapshot !== undefined ? externalSnapshot : internalSnapshot;
  if (!snapshot) return null;

  const isRefreshing =
    externalSnapshot !== undefined ? Boolean(refreshingExternal) : internalRefreshing;
  const handleRefresh = () => {
    if (externalSnapshot !== undefined) {
      onRefreshUpdates?.();
      return;
    }
    void load(true);
  };

  const chatScopedProviders = snapshot.providers.filter((item) => item.category !== "media");
  const scopedProviders =
    filterMode === "other-only"
      ? chatScopedProviders.filter((item) => !isCliUsable(item))
      : chatScopedProviders;

  if (scopedProviders.length === 0) return null;

  const sortedProviders = [...scopedProviders].sort((left, right) => {
    const tierDiff = cliSortTier(left) - cliSortTier(right);
    if (tierDiff !== 0) return tierDiff;
    return left.name.localeCompare(right.name);
  });

  const needle = searchQuery.trim().toLowerCase();
  const visibleProviders = needle
    ? sortedProviders.filter((item) =>
        `${item.name} ${item.id} ${item.description} ${item.authSummary}`
          .toLowerCase()
          .includes(needle),
      )
    : sortedProviders;

  if (needle && visibleProviders.length === 0) return null;

  const readyCount = scopedProviders.filter((item) => isCliUsable(item)).length;
  const installedList = visibleProviders.filter((item) => item.installed);
  const uninstalledList = visibleProviders.filter((item) => !item.installed);
  const canCollapseUninstalled =
    filterMode === "all" && !needle && installedList.length > 0 && uninstalledList.length > 0;
  const displayedProviders =
    canCollapseUninstalled && !showUninstalled ? installedList : visibleProviders;

  return (
    <section className="mb-8" data-testid="loom-cli-providers-section">
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <SectionHeading className="mb-0">
            {filterMode === "other-only" ? t`More Local CLI Tools` : t`Local CLIs (Auto-Scanned)`}
          </SectionHeading>
          {filterMode === "all" ? (
            <span className="rounded-full bg-secondary/85 px-2.5 py-0.5 font-mono text-caption tabular-nums text-muted-foreground">
              {t`${readyCount}/${scopedProviders.length} ready`}
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          data-testid="loom-cli-check-updates"
          variant="ghost"
          size="sm"
          disabled={isRefreshing}
          onClick={handleRefresh}
          className="rounded-full"
        >
          <RefreshCw className={`size-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
          <span>
            {isRefreshing ? t`Scanning…` : filterMode === "all" ? t`Rescan` : t`Check updates`}
          </span>
        </Button>
      </div>

      <ul className="overflow-hidden divide-y divide-border/45 rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        {displayedProviders.map((item) => {
          const usable = isCliUsable(item);
          const statusLabel = !item.installed
            ? t`Not installed`
            : item.loggedIn
              ? !item.enabled
                ? item.version
                  ? t`Signed in · Disabled · v${item.version}`
                  : t`Signed in · Disabled`
                : item.version
                  ? t`Signed in · v${item.version}`
                  : t`Signed in`
              : item.authOptional
                ? !item.enabled
                  ? item.version
                    ? t`Ready · Disabled · v${item.version}`
                    : t`Ready · Disabled`
                  : item.version
                    ? t`Ready · v${item.version}`
                    : t`Ready`
                : item.version
                  ? t`Installed v${item.version} · Auth needed`
                  : t`Installed · Auth needed`;
          const canToggle = usable && item.runtimeSupported && Boolean(onToggleCliEnabled);
          const rightAction = canToggle ? (
            <Switch
              size="sm"
              checked={item.enabled}
              disabled={togglingCliId === item.id}
              aria-label={t`Enable ${item.name}`}
              data-testid={`cli-toggle-${item.id}`}
              onCheckedChange={(checked) => onToggleCliEnabled?.(item.id, checked)}
            />
          ) : item.installed && !usable ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid={`cli-login-${item.id}`}
              onClick={() => onOpenProvider(item.id)}
              className="h-7 rounded-full px-3 text-label font-medium"
            >
              {item.loginSupported === false ? t`Configure` : t`Sign in`}
            </Button>
          ) : !item.installed ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid={`cli-install-${item.id}`}
              onClick={() => onOpenProvider(item.id)}
              className="h-7 rounded-full px-3 text-label font-medium"
            >
              {item.managedInstallSupported ? t`Install` : t`Configure`}
            </Button>
          ) : null;
          return (
            <li
              key={item.id}
              data-testid={`loom-cli-provider-${item.id}`}
              className="flex items-center"
            >
              <button
                type="button"
                onClick={() => onOpenProvider(item.id)}
                className="group flex min-w-0 flex-1 items-center justify-between gap-3 ps-6 pe-3 py-3.5 text-start transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <ProviderBrandIcon
                    providerId={item.id}
                    name={item.name}
                    kind="cli"
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body font-semibold tracking-[-0.01em] text-foreground">
                        {item.name}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-secondary/80 px-2.5 py-0.5 font-mono text-caption text-foreground">
                        <span
                          className={`size-2 rounded-full ${
                            !item.installed
                              ? "bg-muted-foreground/40"
                              : usable && item.enabled
                                ? "bg-success"
                                : "bg-warning"
                          }`}
                        />
                        {statusLabel}
                      </span>
                      {item.updateAvailable && item.latestVersion ? (
                        <span className="rounded-full bg-primary px-2.5 py-0.5 text-caption font-medium text-primary-foreground">
                          {t`Update v${item.latestVersion}`}
                        </span>
                      ) : null}
                      <span className="rounded-full bg-secondary/85 px-2.5 py-0.5 text-label font-medium text-muted-foreground">
                        {item.category === "both"
                          ? t`Chat & Image`
                          : item.category === "media"
                            ? t`Image & Video`
                            : t`Chat`}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-label text-muted-foreground">
                      {item.authSummary}
                    </p>
                  </div>
                </div>
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180"
                  aria-hidden
                />
              </button>
              <div className="flex w-[96px] shrink-0 items-center justify-end pe-6">
                {rightAction}
              </div>
            </li>
          );
        })}
        {canCollapseUninstalled ? (
          <li>
            <button
              type="button"
              data-testid="cli-uninstalled-toggle"
              onClick={() => setShowUninstalled((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-6 py-3 text-start text-label font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span>
                {showUninstalled
                  ? t`Hide uninstalled local CLIs`
                  : t`Show ${uninstalledList.length} uninstalled local CLIs (one-click install)`}
              </span>
              <ChevronDown
                className={`size-4 shrink-0 transition-transform duration-150 ${
                  showUninstalled ? "rotate-180" : ""
                }`}
                aria-hidden
              />
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
