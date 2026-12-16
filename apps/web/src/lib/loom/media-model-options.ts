import type {
  LoomMediaConfigSnapshot,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
} from "@designpod/canvas-contracts/ipc";
import { isCustomMediaProviderId } from "@designpod/canvas-contracts/ipc";
import { t as coreT } from "@lingui/core/macro";

export type LoomMediaModalityTab = "image" | "video" | "music";

export interface MediaProviderStatusInfo {
  readonly ready: boolean;
  readonly statusLabel: string;
  readonly detailText?: string;
}

export function resolveMediaProviderStatus(
  spec: LoomMediaProviderSpec,
  config: LoomMediaConfigSnapshot,
): MediaProviderStatusInfo {
  const view = config.providers[spec.id];
  if (spec.transport === "cli") {
    const cli =
      config.cliStatus.providers?.[spec.id] ??
      (spec.id === "codex"
        ? config.cliStatus.codex
        : spec.id === "grok-cli"
          ? config.cliStatus.grok
          : undefined);
    const ready = Boolean(cli?.available || view?.configured);
    const version = cli?.version ?? view?.cliVersion;
    const message = cli?.message ?? view?.cliMessage;
    return {
      ready,
      statusLabel: ready ? (version ? coreT`Ready · ${version}` : coreT`Ready`) : coreT`Not ready`,
      ...(message ? { detailText: message } : {}),
    };
  }
  const ready = Boolean(view?.configured);
  return {
    ready,
    statusLabel: ready
      ? view?.maskedKey
        ? coreT`Configured · ${view.maskedKey}`
        : coreT`Configured`
      : coreT`Not configured`,
  };
}

export interface LoomMediaReadyCounts {
  readonly image: number;
  readonly video: number;
  readonly music: number;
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
  const providersWithCatalogModel = new Set<LoomMediaProviderId>();

  for (const model of catalogList) {
    if (!readyProviderIds.has(model.provider) || seenIds.has(model.id)) continue;
    seenIds.add(model.id);
    providersWithCatalogModel.add(model.provider);
    const providerCfg = config.providers[model.provider];
    const isCustom = isCustomMediaProviderId(model.provider);
    const configuredModelName = providerCfg?.model?.trim();
    const resolvedModel =
      isCustom && configuredModelName && model.label !== configuredModelName
        ? { ...model, label: configuredModelName }
        : model;
    options.push({
      model: resolvedModel,
      providerLabel:
        providerCfg?.label?.trim() ||
        providerById.get(model.provider)?.label ||
        (model.transport === "cli" ? "CLI" : model.provider),
    });
  }

  // Include user-specified custom models on ready providers when not already represented in catalog.
  for (const spec of models.providers) {
    if (!readyProviderIds.has(spec.id) || !(spec.capabilities ?? []).includes(surface)) continue;
    const isPlaceholderProvider =
      isCustomMediaProviderId(spec.id) || spec.id === "midjourney" || spec.id === "suno";
    if (isPlaceholderProvider && providersWithCatalogModel.has(spec.id)) {
      continue;
    }
    const providerCfg = config.providers[spec.id];
    const customId = providerCfg?.model?.trim();
    if (!customId) continue;
    const optionModelId = isCustomMediaProviderId(spec.id) ? spec.id : customId;
    if (seenIds.has(optionModelId)) continue;
    seenIds.add(optionModelId);
    const providerLabel = providerCfg?.label?.trim() || spec.label;
    options.push({
      model: {
        id: optionModelId,
        label: customId,
        hint: coreT`${providerLabel} custom model`,
        provider: spec.id,
        transport: spec.transport,
        caps: surface === "music" ? ["t2m"] : surface === "video" ? ["t2v"] : ["t2i"],
      },
      providerLabel,
    });
  }

  return options;
}
