import { msg, t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type {
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
} from "@loom/contracts/ipc";
import {
  Button,
  FailureStateCard,
  humanizeUiError,
  SectionHeading,
  Spinner,
  toast,
} from "@opendesignbot/ui-web";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SettingsGroup } from "../../components/settings/SettingsRows";
import { loomMediaApi } from "../../lib/loom/loom-api-client";
import {
  LoomMediaProviderDetailPage,
  resolveMediaProviderStatus,
} from "./LoomMediaProviderDetailPage";
import { MediaModelRoleList } from "./MediaModelRoleList";

export type LoomMediaModalityTab = "image" | "video" | "music";

export interface LoomMediaReadyCounts {
  readonly image: number;
  readonly video: number;
  readonly music: number;
}

const MEDIA_CAPABILITY_LABELS: Readonly<Record<string, ReturnType<typeof msg>>> = {
  image: msg`Image`,
  video: msg`Video`,
  music: msg`Music`,
};

function isCustomOrGatewayMediaProvider(provider: LoomMediaProviderSpec): boolean {
  return (
    provider.id === "custom-image" ||
    provider.id === "custom-video" ||
    provider.id === "custom-music" ||
    provider.id === "midjourney" ||
    provider.id === "suno"
  );
}

export function computeMediaReadyCounts(
  providers: readonly LoomMediaProviderSpec[],
  config: LoomMediaConfigSnapshot,
): LoomMediaReadyCounts {
  let image = 0;
  let video = 0;
  let music = 0;
  for (const spec of providers) {
    if (!resolveMediaProviderStatus(spec, config).ready) continue;
    const caps = spec.capabilities ?? [];
    if (caps.includes("image")) image += 1;
    if (caps.includes("video")) video += 1;
    if (caps.includes("music")) music += 1;
  }
  return { image, video, music };
}

export interface ReadyMediaModelOption {
  readonly model: LoomMediaModelSpec;
  readonly providerLabel: string;
}

export function collectReadyModelsForSurface(
  surface: LoomMediaModalityTab,
  models: LoomMediaModelsResult,
  config: LoomMediaConfigSnapshot,
): ReadyMediaModelOption[] {
  const providerById = new Map<LoomMediaProviderId, LoomMediaProviderSpec>();
  const readyProviderIds = new Set<LoomMediaProviderId>();
  for (const spec of models.providers) {
    providerById.set(spec.id, spec);
    if (resolveMediaProviderStatus(spec, config).ready) {
      readyProviderIds.add(spec.id);
    }
  }

  const catalogList =
    surface === "image" ? models.image : surface === "video" ? models.video : (models.music ?? []);
  const options: ReadyMediaModelOption[] = [];
  const seenIds = new Set<string>();

  for (const model of catalogList) {
    if (!readyProviderIds.has(model.provider) || seenIds.has(model.id)) continue;
    seenIds.add(model.id);
    options.push({
      model,
      providerLabel:
        providerById.get(model.provider)?.label ??
        (model.transport === "cli" ? "CLI" : model.provider),
    });
  }

  // Include user-specified custom models on ready custom/gateway providers when not yet in catalog.
  for (const spec of models.providers) {
    if (!readyProviderIds.has(spec.id) || !(spec.capabilities ?? []).includes(surface)) continue;
    const customId = config.providers[spec.id]?.model?.trim();
    if (!customId || seenIds.has(customId)) continue;
    seenIds.add(customId);
    options.push({
      model: {
        id: customId,
        label: customId,
        hint: coreT`${spec.label} custom model`,
        provider: spec.id,
        transport: spec.transport,
        caps: surface === "music" ? ["t2m"] : surface === "video" ? ["t2v"] : ["t2i"],
      },
      providerLabel: spec.label,
    });
  }

  return options;
}

function MediaProviderListGroup({
  title,
  testId,
  providers,
  config,
  modality,
  onOpen,
}: {
  title: string;
  testId: string;
  providers: readonly LoomMediaProviderSpec[];
  config: LoomMediaConfigSnapshot;
  modality?: LoomMediaModalityTab | undefined;
  onOpen: (providerId: LoomMediaProviderId) => void;
}) {
  const { i18n } = useLingui();
  if (providers.length === 0) return null;
  const fallbackKind = modality === "video" ? "video" : modality === "music" ? "music" : "media";
  return (
    <div className="mt-6" data-testid={testId}>
      <SectionHeading className="mb-2 px-0.5">{title}</SectionHeading>
      <ul className="overflow-hidden divide-y divide-border/45 rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none">
        {providers.map((spec) => {
          const status = resolveMediaProviderStatus(spec, config);
          return (
            <li key={spec.id} data-testid={`loom-media-provider-${spec.id}`}>
              <button
                type="button"
                onClick={() => onOpen(spec.id)}
                className="group flex w-full items-center justify-between gap-3 px-5 py-3.5 text-start transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <ProviderBrandIcon
                    providerId={spec.id}
                    name={spec.label}
                    kind={spec.transport === "cli" ? "cli" : fallbackKind}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-body-sm font-semibold text-foreground">
                        {spec.label}
                      </span>
                      {(spec.capabilities ?? []).map((cap) => (
                        <span
                          key={cap}
                          className="shrink-0 rounded-full bg-muted/80 px-2 py-0.5 text-caption font-medium text-muted-foreground"
                        >
                          {MEDIA_CAPABILITY_LABELS[cap] ? i18n._(MEDIA_CAPABILITY_LABELS[cap]) : cap}
                        </span>
                      ))}
                    </div>
                    <p className="mt-0.5 truncate text-label text-muted-foreground">
                      {status.detailText || spec.hint}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  {status.ready ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 font-mono text-label text-foreground">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      {status.statusLabel}
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-2.5 py-0.5 text-label text-muted-foreground">
                      {status.statusLabel}
                    </span>
                  )}
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180"
                    aria-hidden
                  />
                </div>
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
  modality,
  searchQuery = "",
  compactTop = false,
  onReadyCountChange,
  onReadyCountsChange,
  onOpenProvider,
}: {
  modality?: LoomMediaModalityTab | undefined;
  searchQuery?: string;
  compactTop?: boolean;
  onReadyCountChange?: (count: number) => void;
  onReadyCountsChange?: (counts: LoomMediaReadyCounts) => void;
  onOpenProvider?: (providerId: LoomMediaProviderId) => void;
} = {}) {
  const { t } = useLingui();
  const [models, setModels] = useState<LoomMediaModelsResult | null>(null);
  const [config, setConfig] = useState<LoomMediaConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      setError(err instanceof Error ? err.message : t`Failed to load media model configuration`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!models || !config) return;
    if (onReadyCountChange) {
      const readyCount = models.providers.filter(
        (spec) => resolveMediaProviderStatus(spec, config).ready,
      ).length;
      onReadyCountChange(readyCount);
    }
    if (onReadyCountsChange) {
      onReadyCountsChange(computeMediaReadyCounts(models.providers, config));
    }
  }, [models, config, onReadyCountChange, onReadyCountsChange]);

  const savePatch = async (patch: LoomMediaConfigSaveInput, successMessage: string) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await loomMediaApi.saveConfig(patch);
      setConfig(updated);
      toast.success(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to save media configuration`);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className={compactTop ? "mb-8" : "mt-8 border-t border-border pt-6"}>
        <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <Spinner className="size-4" />
          <span>{t`Loading creative engines and model configuration…`}</span>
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

  const scopedProviders = modality
    ? models.providers.filter((p) => (p.capabilities ?? []).includes(modality))
    : models.providers;

  const needle = searchQuery.trim().toLowerCase();
  const searchableModels =
    modality === "image"
      ? models.image
      : modality === "video"
        ? models.video
        : modality === "music"
          ? (models.music ?? [])
          : [...models.image, ...models.video, ...(models.music ?? [])];

  const matchesMediaProvider = (p: LoomMediaProviderSpec) => {
    if (!needle) return true;
    if (`${p.label} ${p.id} ${p.hint}`.toLowerCase().includes(needle)) return true;
    return searchableModels
      .filter((m) => m.provider === p.id)
      .some((m) => `${m.label} ${m.id} ${m.hint ?? ""}`.toLowerCase().includes(needle));
  };
  const matchingProviders = scopedProviders.filter((p) => matchesMediaProvider(p));
  if (needle && matchingProviders.length === 0) {
    return null;
  }
  const sortReadyFirst = (list: readonly LoomMediaProviderSpec[]) =>
    [...list].sort(
      (a, b) =>
        Number(resolveMediaProviderStatus(b, config).ready) -
        Number(resolveMediaProviderStatus(a, config).ready),
    );
  const subscriptionProviders = sortReadyFirst(
    matchingProviders.filter((p) => p.transport === "cli"),
  );
  const apiProviders = sortReadyFirst(
    matchingProviders.filter((p) => p.transport === "api" && !isCustomOrGatewayMediaProvider(p)),
  );
  const customProviders = sortReadyFirst(
    matchingProviders.filter((p) => p.transport === "api" && isCustomOrGatewayMediaProvider(p)),
  );
  const handleOpen = (providerId: LoomMediaProviderId) => {
    if (onOpenProvider) {
      onOpenProvider(providerId);
    } else {
      setStandaloneDetailId(providerId);
    }
  };

  const defaultGroupTitle =
    modality === "image"
      ? t`Default image models`
      : modality === "video"
        ? t`Default video models`
        : modality === "music"
          ? t`Default music models`
          : t`Default creative models`;

  const showImagePicker = !modality || modality === "image";
  const showVideoPicker = !modality || modality === "video";
  const showMusicPicker = modality === "music" || (!modality && (models.music?.length ?? 0) > 0);
  const musicModels = models.music ?? [];

  return (
    <section
      data-testid="loom-media-config-section"
      data-modality={modality ?? "all"}
      className={compactTop ? "mb-8" : "mt-8 border-t border-border/50 pt-6"}
    >
      {error ? (
        <FailureStateCard
          variant="bar"
          className="mb-3"
          error={error}
          reason={humanizeUiError(error)}
          onDismiss={() => setError(null)}
        />
      ) : null}

      <SettingsGroup
        title={defaultGroupTitle}
        action={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={refreshing}
            onClick={() => void load(true)}
            className="shrink-0 rounded-full text-label text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>{t`Refresh detection`}</span>
          </Button>
        }
      >
        {showImagePicker ? (
          <MediaModelRoleList
            surface="image"
            title={t`Default image model`}
            readyOptions={collectReadyModelsForSurface("image", models, config)}
            catalogModels={models.image}
            providers={models.providers}
            defaultModel={config.defaultImageModel}
            fallbackModels={config.fallbackImageModels ?? []}
            saving={saving}
            onChangeDefault={(nextDefault, nextFallbacks) =>
              void savePatch(
                {
                  defaultImageModel: nextDefault,
                  ...(nextFallbacks !== undefined ? { fallbackImageModels: nextFallbacks } : {}),
                },
                t`Updated default image model`,
              )
            }
            onChangeFallbacks={(nextFallbacks) =>
              void savePatch({ fallbackImageModels: nextFallbacks }, t`Updated image fallback models`)
            }
          />
        ) : null}

        {showVideoPicker ? (
          <MediaModelRoleList
            surface="video"
            title={t`Default video model`}
            readyOptions={collectReadyModelsForSurface("video", models, config)}
            catalogModels={models.video}
            providers={models.providers}
            defaultModel={config.defaultVideoModel}
            fallbackModels={config.fallbackVideoModels ?? []}
            saving={saving}
            onChangeDefault={(nextDefault, nextFallbacks) =>
              void savePatch(
                {
                  defaultVideoModel: nextDefault,
                  ...(nextFallbacks !== undefined ? { fallbackVideoModels: nextFallbacks } : {}),
                },
                t`Updated default video model`,
              )
            }
            onChangeFallbacks={(nextFallbacks) =>
              void savePatch({ fallbackVideoModels: nextFallbacks }, t`Updated video fallback models`)
            }
          />
        ) : null}

        {showMusicPicker ? (
          <MediaModelRoleList
            surface="music"
            title={t`Default music model`}
            readyOptions={collectReadyModelsForSurface("music", models, config)}
            catalogModels={musicModels}
            providers={models.providers}
            defaultModel={config.defaultMusicModel}
            fallbackModels={config.fallbackMusicModels ?? []}
            saving={saving}
            onChangeDefault={(nextDefault, nextFallbacks) =>
              void savePatch(
                {
                  defaultMusicModel: nextDefault,
                  ...(nextFallbacks !== undefined ? { fallbackMusicModels: nextFallbacks } : {}),
                },
                t`Updated default music model`,
              )
            }
            onChangeFallbacks={(nextFallbacks) =>
              void savePatch({ fallbackMusicModels: nextFallbacks }, t`Updated music fallback models`)
            }
          />
        ) : null}
      </SettingsGroup>

      <MediaProviderListGroup
        title={t`Official Subscriptions · Local No-Key`}
        testId="loom-media-group-subscription"
        providers={subscriptionProviders}
        config={config}
        modality={modality}
        onOpen={handleOpen}
      />

      <MediaProviderListGroup
        title={t`Official & Aggregator APIs`}
        testId="loom-media-group-api"
        providers={apiProviders}
        config={config}
        modality={modality}
        onOpen={handleOpen}
      />

      <MediaProviderListGroup
        title={t`Custom & Third-Party Gateways`}
        testId="loom-media-group-custom"
        providers={customProviders}
        config={config}
        modality={modality}
        onOpen={handleOpen}
      />
    </section>
  );
}
