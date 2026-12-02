import type {
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
} from "@loom/contracts/ipc";
import { Button, Spinner } from "@rakazo/ui-web";
import { Check, ChevronRight, Image as ImageIcon, RefreshCw, Video } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { loomMediaApi } from "../../lib/loom/loom-api-client";
import {
  LoomMediaProviderDetailPage,
  resolveMediaProviderStatus,
} from "./LoomMediaProviderDetailPage";

function MediaProviderListGroup({
  title,
  providers,
  config,
  onOpen,
}: {
  title: string;
  providers: readonly LoomMediaProviderSpec[];
  config: LoomMediaConfigSnapshot;
  onOpen: (providerId: LoomMediaProviderId) => void;
}) {
  if (providers.length === 0) return null;
  return (
    <div className="mt-4">
      <div className="mb-2 px-0.5 text-label font-medium text-muted-foreground">{title}</div>
      <ul className="overflow-hidden divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/95 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
        {providers.map((spec) => {
          const status = resolveMediaProviderStatus(spec, config);
          return (
            <li key={spec.id} data-testid={`loom-media-provider-${spec.id}`}>
              <button
                type="button"
                onClick={() => onOpen(spec.id)}
                className="group flex w-full items-center justify-between gap-3 px-4 py-3.5 text-start transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <ProviderBrandIcon
                    providerId={spec.id}
                    name={spec.label}
                    kind={spec.transport === "cli" ? "cli" : "media"}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body-sm font-semibold text-foreground">
                        {spec.label}
                      </span>
                      <span className="shrink-0 rounded-full bg-muted/80 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {spec.transport === "cli" ? "本机 CLI · 免 Key" : "云端 API"}
                      </span>
                      {status.ready ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 font-mono text-[12px] text-foreground">
                          <span className="size-1.5 rounded-full bg-emerald-500" />
                          {status.statusLabel}
                        </span>
                      ) : (
                        <span className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] text-muted-foreground">
                          {status.statusLabel}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-label text-muted-foreground">
                      {status.detailText || spec.hint}
                    </p>
                  </div>
                </div>
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180"
                  aria-hidden
                />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Loom Media Generation center mounted inside Model Settings.
 * Displays both local CLI engines (Codex CLI / Grok CLI) and Cloud API engines
 * in a clean master-detail rhythm matching the Providers section.
 */
export function LoomMediaConfigSection({
  searchQuery = "",
  compactTop = false,
  onReadyCountChange,
  onOpenProvider,
}: {
  searchQuery?: string;
  compactTop?: boolean;
  onReadyCountChange?: (count: number) => void;
  onOpenProvider?: (providerId: LoomMediaProviderId) => void;
} = {}) {
  const [models, setModels] = useState<LoomMediaModelsResult | null>(null);
  const [config, setConfig] = useState<LoomMediaConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [standaloneDetailId, setStandaloneDetailId] = useState<LoomMediaProviderId | null>(null);

  const load = useCallback(async (refreshCli = false) => {
    if (refreshCli) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [m, c] = await Promise.all([
        loomMediaApi.getModels(),
        loomMediaApi.getConfig(refreshCli),
      ]);
      setModels(m);
      setConfig(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 Loom 媒体模型配置失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!models || !config || !onReadyCountChange) return;
    const readyCount = models.providers.filter(
      (spec) => resolveMediaProviderStatus(spec, config).ready,
    ).length;
    onReadyCountChange(readyCount);
  }, [models, config, onReadyCountChange]);

  const savePatch = async (patch: LoomMediaConfigSaveInput, successMessage: string) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await loomMediaApi.saveConfig(patch);
      setConfig(updated);
      setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存媒体配置失败");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className={compactTop ? "mb-8" : "mt-8 border-t border-border pt-6"}>
        <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <Spinner className="size-4" />
          <span>正在加载 Loom 画布生图与生视频模型配置…</span>
        </div>
      </section>
    );
  }

  if (!models || !config) return null;

  if (!onOpenProvider && standaloneDetailId) {
    return (
      <section
        data-testid="loom-media-config-section"
        className={compactTop ? "mb-8" : "mt-8 border-t border-border/50 pt-6"}
      >
        <LoomMediaProviderDetailPage
          providerId={standaloneDetailId}
          onBack={() => {
            setStandaloneDetailId(null);
            void load(false);
          }}
        />
      </section>
    );
  }

  const needle = searchQuery.trim().toLowerCase();
  const matchesMediaProvider = (p: LoomMediaProviderSpec) => {
    if (!needle) return true;
    if (`${p.label} ${p.id} ${p.hint}`.toLowerCase().includes(needle)) return true;
    return [...models.image, ...models.video]
      .filter((m) => m.provider === p.id)
      .some((m) => `${m.label} ${m.id} ${m.hint ?? ""}`.toLowerCase().includes(needle));
  };
  const matchingProviders = models.providers.filter((p) => matchesMediaProvider(p));
  if (needle && matchingProviders.length === 0) {
    return null;
  }
  const readyProviders = matchingProviders.filter(
    (p) => resolveMediaProviderStatus(p, config).ready,
  );
  const otherProviders = matchingProviders.filter(
    (p) => !resolveMediaProviderStatus(p, config).ready,
  );
  const handleOpen = (providerId: LoomMediaProviderId) => {
    if (onOpenProvider) {
      onOpenProvider(providerId);
    } else {
      setStandaloneDetailId(providerId);
    }
  };

  return (
    <section
      data-testid="loom-media-config-section"
      className={compactTop ? "mb-8" : "mt-8 border-t border-border/50 pt-6"}
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold text-foreground">图像与视频创作引擎</h3>
          <p className="mt-1 text-body-sm text-muted-foreground">
            配置用于画布出图、抠图、分镜与视频生成的本机 CLI 与云端 API 引擎，保存后在画布与 AI
            助手中实时生效。
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={refreshing}
          onClick={() => void load(true)}
          className="shrink-0 rounded-full"
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>刷新检测</span>
        </Button>
      </div>

      {error ? (
        <p
          role="alert"
          className="mb-3 rounded-xl bg-destructive/10 px-3 py-2 text-body-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="mb-3 flex items-center gap-1.5 rounded-xl bg-emerald-500/10 px-3 py-2 text-body-sm text-emerald-700 dark:text-emerald-400"
        >
          <Check className="size-4 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}

      {/* Default Image & Video Model Selectors */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card/95 p-3.5 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <span className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
            <ImageIcon className="size-3.5" />
            <span>默认生图模型</span>
          </span>
          <select
            disabled={saving}
            value={config.defaultImageModel ?? ""}
            onChange={(e) =>
              void savePatch({ defaultImageModel: e.target.value || null }, "已更新默认生图模型")
            }
            className="h-9 rounded-full border border-border/60 bg-muted/60 px-3.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring"
          >
            <option value="">自动选择（按已配置引擎）</option>
            {models.image.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({m.transport === "cli" ? "CLI" : m.provider})
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card/95 p-3.5 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <span className="flex items-center gap-1.5 text-label font-medium text-muted-foreground">
            <Video className="size-3.5" />
            <span>默认生视频模型</span>
          </span>
          <select
            disabled={saving}
            value={config.defaultVideoModel ?? ""}
            onChange={(e) =>
              void savePatch({ defaultVideoModel: e.target.value || null }, "已更新默认生视频模型")
            }
            className="h-9 rounded-full border border-border/60 bg-muted/60 px-3.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring"
          >
            <option value="">自动选择（按已配置引擎）</option>
            {models.video.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({m.transport === "cli" ? "CLI" : m.provider})
              </option>
            ))}
          </select>
        </label>
      </div>

      <MediaProviderListGroup
        title="已就绪创作引擎"
        providers={readyProviders}
        config={config}
        onOpen={handleOpen}
      />

      <MediaProviderListGroup
        title="其他创作引擎"
        providers={otherProviders}
        config={config}
        onOpen={handleOpen}
      />
    </section>
  );
}
