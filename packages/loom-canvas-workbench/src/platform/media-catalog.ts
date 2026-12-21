import type { LoomMediaSpeechCapability } from "@designpod/canvas-contracts/ipc";
import { useEffect, useSyncExternalStore } from "react";
import { cr } from "../locales/canvas-remainder";
import { platformFetch } from "./api-base";
import { onLoomCanvasEvent } from "./canvas-event-bus";
import { isCanvasMediaProviderEnabled } from "./media-policy";

export type CanvasMediaProviderHealth = {
  status: "healthy" | "degraded";
  kind?: "auth" | "network" | "rate_limit" | "timeout" | "other";
  reason?: string;
  updatedAt?: string;
};

export type CanvasMediaModel = {
  id: string;
  label: string;
  hint?: string;
  provider: string;
  transport?: "cli" | "api";
  caps: string[];
  default?: boolean;
  imageCapabilities?: { imageEdit?: boolean; transparentBackground?: boolean };
  health?: CanvasMediaProviderHealth;
};
type Catalog = {
  aspects?: string[];
  videoLengthsSec?: number[];
  musicLengthsSec?: number[];
  image?: CanvasMediaModel[];
  video?: CanvasMediaModel[];
  music?: CanvasMediaModel[];
  speech?: LoomMediaSpeechCapability;
  providers?: Array<{ id: string; label?: string; integrated?: boolean; capabilities?: string[] }>;
};
type Config = {
  defaultImageModel?: string | null;
  defaultVideoModel?: string | null;
  defaultMusicModel?: string | null;
  fallbackImageModels?: string[] | null;
  fallbackVideoModels?: string[] | null;
  fallbackMusicModels?: string[] | null;
  providers?: Record<
    string,
    { configured?: boolean; label?: string; model?: string; health?: CanvasMediaProviderHealth }
  >;
};
export type CanvasMediaSnapshot = {
  aspects?: string[];
  videoLengthsSec?: number[];
  musicLengthsSec?: number[];
  providers?: Array<{ id: string; label?: string }>;
  image: CanvasMediaModel[];
  video: CanvasMediaModel[];
  music?: CanvasMediaModel[];
  speech?: LoomMediaSpeechCapability;
  ready: boolean;
};

const legacyImages: CanvasMediaModel[] = [];

function isCustomMediaProvider(providerId: string): boolean {
  return (
    providerId === "custom-image" ||
    providerId === "custom-video" ||
    providerId === "custom-music" ||
    providerId.startsWith("custom-image:") ||
    providerId.startsWith("custom-video:") ||
    providerId.startsWith("custom-music:")
  );
}

/** Configuration is discovery, not proof that an upstream request will succeed. */
export function configuredCanvasModels(
  catalog: Catalog,
  config: Config,
  codexInstalled: boolean,
): CanvasMediaSnapshot {
  const configuredDefault = config.defaultImageModel?.trim();
  const normalizedDefault =
    configuredDefault === "codex-gpt-image-2" ? "codex-gpt2" : configuredDefault;
  const configuredVideoDefault = config.defaultVideoModel?.trim();
  const configuredMusicDefault = config.defaultMusicModel?.trim();
  const select = (surface: "image" | "video" | "music") => {
    const base = (catalog[surface] ?? [])
      .filter((model) => {
        const provider = catalog.providers?.find((item) => item.id === model.provider);
        if (!isCanvasMediaProviderEnabled(model.provider) || model.provider === "hyperframes")
          return false;
        if (model.provider === "codex")
          return (
            surface === "image" && (codexInstalled || config.providers?.codex?.configured === true)
          );
        if (model.transport === "cli") {
          return (
            (provider?.capabilities?.includes(surface) ?? surface === "image") &&
            config.providers?.[model.provider]?.configured === true
          );
        }
        return (
          provider?.integrated === true &&
          provider.capabilities?.includes(surface) &&
          config.providers?.[model.provider]?.configured === true
        );
      })
      .map((model) => {
        const mappedId = model.id === "codex-gpt-image-2" ? "codex-gpt2" : model.id;
        const isCustomPlaceholder =
          isCustomMediaProvider(model.provider) ||
          model.provider === "midjourney" ||
          model.provider === "suno";
        const providerCfg = config.providers?.[model.provider];
        const providerHealth = providerCfg?.health;
        const customModelName = providerCfg?.model?.trim();
        const customProviderLabel = providerCfg?.label?.trim();
        const resolvedLabel =
          isCustomPlaceholder && customModelName
            ? customProviderLabel
              ? `${customProviderLabel} · ${customModelName}`
              : cr().modelCustom(customModelName)
            : model.label;
        return {
          ...model,
          id: mappedId,
          label: resolvedLabel,
          ...(providerHealth ? { health: providerHealth } : {}),
        };
      });

    // Mirror Settings (`collectReadyModelsForSurface`): include any user-configured custom model ID
    // (e.g. Volcengine Ark endpoint ID, custom FAL/OpenRouter/DashScope/SiliconFlow model) on ready providers.
    const seenIds = new Set(base.map((item) => item.id));
    for (const provider of catalog.providers ?? []) {
      if (
        !provider.integrated ||
        !provider.capabilities?.includes(surface) ||
        !isCanvasMediaProviderEnabled(provider.id) ||
        provider.id === "hyperframes"
      ) {
        continue;
      }
      const isPlaceholderOnly =
        isCustomMediaProvider(provider.id) ||
        provider.id === "midjourney" ||
        provider.id === "suno";
      if (isPlaceholderOnly) continue;
      const providerCfg = config.providers?.[provider.id];
      const customId = providerCfg?.model?.trim();
      if (!providerCfg?.configured || !customId || seenIds.has(customId)) continue;
      seenIds.add(customId);
      base.push({
        id: customId,
        label: customId,
        provider: provider.id,
        transport: "api",
        caps: surface === "music" ? ["t2m"] : surface === "video" ? ["t2v", "i2v"] : ["t2i", "i2i"],
        ...(providerCfg.health ? { health: providerCfg.health } : {}),
      });
    }
    return base;
  };
  const prioritizeHealthy = (list: CanvasMediaModel[]): CanvasMediaModel[] => {
    const healthy = list.filter((item) => item.health?.status !== "degraded");
    const degraded = list.filter((item) => item.health?.status === "degraded");
    return [...healthy, ...degraded];
  };
  let images = prioritizeHealthy(select("image"));
  if (normalizedDefault && images.some((item) => item.id === normalizedDefault)) {
    const defaultItem = images.find((item) => item.id === normalizedDefault);
    const hasHealthyAlternative = images.some((item) => item.health?.status !== "degraded");
    if (defaultItem?.health?.status !== "degraded" || !hasHealthyAlternative) {
      images = images.map((item) => ({ ...item, default: item.id === normalizedDefault }));
    } else {
      images = images.map((item) => ({ ...item, default: false }));
    }
  } else {
    images = images.map((item) =>
      item.health?.status === "degraded" ? { ...item, default: false } : item,
    );
  }
  let videos = prioritizeHealthy(select("video"));
  if (configuredVideoDefault && videos.some((item) => item.id === configuredVideoDefault)) {
    videos = videos.map((item) => ({ ...item, default: item.id === configuredVideoDefault }));
  }
  let music = prioritizeHealthy(select("music"));
  if (configuredMusicDefault && music.some((item) => item.id === configuredMusicDefault)) {
    music = music.map((item) => ({ ...item, default: item.id === configuredMusicDefault }));
  }
  return {
    image: [
      ...legacyImages.filter((model) => isCanvasMediaProviderEnabled(model.provider)),
      ...images,
    ],
    video: videos,
    music,
    ...(catalog.speech ? { speech: catalog.speech } : {}),
    ready: true,
    ...(catalog.aspects ? { aspects: catalog.aspects } : {}),
    ...(catalog.videoLengthsSec ? { videoLengthsSec: catalog.videoLengthsSec } : {}),
    ...(catalog.musicLengthsSec ? { musicLengthsSec: catalog.musicLengthsSec } : {}),
    ...(catalog.providers
      ? {
          providers: catalog.providers.map((p) => ({
            id: p.id,
            ...(p.label ? { label: p.label } : {}),
          })),
        }
      : {}),
  };
}

let snapshot: CanvasMediaSnapshot = { image: legacyImages, video: [], ready: false };
const listeners = new Set<() => void>();
let pending: Promise<void> | undefined;
let refreshAgain = false;
export function refreshCanvasMediaCatalog(): Promise<void> {
  if (pending) {
    refreshAgain = true;
    return pending;
  }
  pending = (async () => {
    try {
      const [models, config, agents] = await Promise.all([
        platformFetch("/api/media/models"),
        platformFetch("/api/media/config"),
        platformFetch("/api/agents").catch(() => null),
      ]);
      if (!models.ok || !config.ok) throw new Error("Media configuration unavailable");
      const agentData = agents?.ok ? await agents.json().catch(() => []) : [];
      const agentList = Array.isArray(agentData) ? agentData : (agentData.agents ?? []);
      snapshot = configuredCanvasModels(
        await models.json(),
        await config.json(),
        agentList.some(
          (agent: { id: string; available?: boolean }) => agent.id === "codex" && agent.available,
        ),
      );
    } catch {
      // Fail closed for configured APIs; never substitute another paid provider.
      snapshot = {
        image: legacyImages.filter((model) => isCanvasMediaProviderEnabled(model.provider)),
        video: [],
        ready: true,
      };
    }
    listeners.forEach((listener) => listener());
  })().finally(() => {
    pending = undefined;
    if (refreshAgain) {
      refreshAgain = false;
      void refreshCanvasMediaCatalog();
    }
  });
  return pending;
}
let offMediaConfigSaved: (() => void) | null = null;
const subscribe = (listener: () => void) => {
  if (!listeners.size && typeof window !== "undefined") {
    window.addEventListener("focus", refreshOnFocus);
    offMediaConfigSaved = onLoomCanvasEvent("loom:media-config-saved", refreshOnSave);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== "undefined") {
      window.removeEventListener("focus", refreshOnFocus);
      offMediaConfigSaved?.();
      offMediaConfigSaved = null;
    }
  };
};
function refreshOnFocus() {
  if (!pending) void refreshCanvasMediaCatalog();
}
function refreshOnSave() {
  void refreshCanvasMediaCatalog();
}
export function getCanvasMediaSnapshot(): CanvasMediaSnapshot {
  return snapshot;
}
export function useCanvasMediaCatalog(): CanvasMediaSnapshot {
  const result = useSyncExternalStore(subscribe, getCanvasMediaSnapshot, getCanvasMediaSnapshot);
  useEffect(() => {
    if (listeners.size === 1 || !snapshot.ready) {
      if (!pending) void refreshCanvasMediaCatalog();
    }
  }, []);
  return result;
}

export function useCanvasImageModels() {
  return useCanvasMediaCatalog().image.map((model) => ({
    value: model.id,
    label: model.label,
    provider: model.provider,
    ...(model.transport ? { transport: model.transport } : {}),
    ...(model.health ? { health: model.health } : {}),
  }));
}
