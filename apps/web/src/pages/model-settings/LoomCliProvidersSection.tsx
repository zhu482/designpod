import type { LoomCliCatalogSnapshot, LoomCliProviderId } from "@loom/contracts/ipc";
import { Button, SectionHeading, Switch } from "@opendesignbot/ui-web";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { loomCliProvidersApi } from "../../lib/loom/loom-api-client";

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
  const [internalSnapshot, setInternalSnapshot] = useState<LoomCliCatalogSnapshot | null>(null);
  const [internalRefreshing, setInternalRefreshing] = useState(false);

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

  const scopedProviders =
    filterMode === "other-only"
      ? snapshot.providers.filter((item) => !(item.installed && item.loggedIn))
      : snapshot.providers;

  if (scopedProviders.length === 0) return null;

  const needle = searchQuery.trim().toLowerCase();
  const visibleProviders = needle
    ? scopedProviders.filter((item) =>
        `${item.name} ${item.id} ${item.description} ${item.authSummary}`
          .toLowerCase()
          .includes(needle),
      )
    : scopedProviders;

  if (needle && visibleProviders.length === 0) return null;

  return (
    <section className="mb-8" data-testid="loom-cli-providers-section">
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
        <SectionHeading className="mb-0">
          {filterMode === "other-only"
            ? "更多本机 CLI 工具"
            : "本机 CLI 引擎（安装 / 更新 / 登录）"}
        </SectionHeading>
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
          <span>{isRefreshing ? "检查中…" : "检查更新"}</span>
        </Button>
      </div>

      <ul className="overflow-hidden divide-y divide-border/45 rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        {visibleProviders.map((item) => {
          const statusLabel = !item.installed
            ? "未安装"
            : item.loggedIn
              ? !item.enabled
                ? item.version
                  ? `已登录 · 已停用 · v${item.version}`
                  : "已登录 · 已停用"
                : item.version
                  ? `已登录 · v${item.version}`
                  : "已登录"
              : item.version
                ? `已安装 v${item.version} · 未登录`
                : "已安装 · 未登录";
          const canToggle =
            item.installed && item.loggedIn && item.runtimeSupported && Boolean(onToggleCliEnabled);
          return (
            <li
              key={item.id}
              data-testid={`loom-cli-provider-${item.id}`}
              className="flex items-center"
            >
              <button
                type="button"
                onClick={() => onOpenProvider(item.id)}
                className="group flex min-w-0 flex-1 items-center justify-between gap-3 px-6 py-3.5 text-start transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
                      <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                        {item.name}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-secondary/80 px-2.5 py-0.5 font-mono text-[11px] text-foreground">
                        <span
                          className={`size-2 rounded-full ${
                            !item.installed
                              ? "bg-muted-foreground/40"
                              : item.loggedIn && item.enabled
                                ? "bg-success"
                                : "bg-warning"
                          }`}
                        />
                        {statusLabel}
                      </span>
                      {item.updateAvailable && item.latestVersion ? (
                        <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground">
                          可更新 v{item.latestVersion}
                        </span>
                      ) : null}
                      <span className="rounded-full bg-secondary/85 px-2.5 py-0.5 text-[12px] font-medium text-muted-foreground">
                        {item.category === "both" ? "对话 & 生图" : "对话"}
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
              {canToggle ? (
                <div className="shrink-0 pe-6">
                  <Switch
                    size="sm"
                    checked={item.enabled}
                    disabled={togglingCliId === item.id}
                    aria-label={`启用 ${item.name}`}
                    data-testid={`cli-toggle-${item.id}`}
                    onCheckedChange={(checked) => onToggleCliEnabled?.(item.id, checked)}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
