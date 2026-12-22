import type {
  PromptGalleryFacetsResponse,
  PromptGalleryItem,
  PromptGalleryListItem,
  PromptGalleryPaletteSwatch,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  PromptGallerySimilarInput,
  PromptGallerySimilarResponse,
  WebInspirationItem,
  WebInspirationQueryInput,
  WebInspirationResponse,
} from "@designpod/canvas-contracts/inspiration";
import { resolveCloudSearchApiConfig } from "../cloud-mirror.js";

export type CloudInspirationChannel = "visual" | "web" | "slides" | "dataviz";

export interface CloudSchemaFacetOption {
  readonly value: string;
  readonly label?: string | undefined;
  readonly count: number;
}

export interface CloudChannelSchemaEntry {
  readonly id: string;
  readonly total: number;
  readonly vectorBacked: boolean;
  readonly supportsSimilar: boolean;
  readonly supportsColorRatio?: boolean | undefined;
  readonly supportsAntiCopy?: boolean | undefined;
  readonly facets: Readonly<Record<string, readonly CloudSchemaFacetOption[]>>;
}

export interface CloudInspirationSchema {
  readonly version: string;
  readonly channels: readonly CloudChannelSchemaEntry[];
}

export interface CloudChannelSimilarInput {
  readonly seedId: string;
  readonly q?: string | undefined;
  readonly mixAlpha?: number | undefined;
  readonly sameDomain?: boolean | undefined;
  readonly searchId?: string | undefined;
  readonly limit?: number | undefined;
}

export interface CloudChannelSimilarResponse {
  readonly channel: string;
  readonly seedId: string;
  readonly remixQuery?: string | null | undefined;
  readonly items: readonly WebInspirationItem[];
  readonly latencyMs?: number | undefined;
}

const CLOUD_TIMEOUT_MS = 8_000;

interface CloudRawCard {
  readonly id: string;
  readonly imageUrl?: string | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly width?: number | null | undefined;
  readonly height?: number | null | undefined;
  readonly title?: string | null | undefined;
  readonly purpose?: string | undefined;
  readonly category?: string | undefined;
  readonly domain?: string | undefined;
  readonly style?: string | undefined;
  readonly tone?: string | undefined;
  readonly hue?: string | undefined;
  readonly aspect?: string | undefined;
  readonly density?: string | undefined;
  readonly palette?: readonly PromptGalleryPaletteSwatch[] | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly summary?: string | undefined;
  readonly dnaZh?: string | undefined;
  readonly dnaEn?: string | undefined;
  readonly skeletonRaw?: string | undefined;
  readonly rawObject?: string | undefined;
  readonly aestheticScore?: number | undefined;
  readonly match?: { readonly vecScore?: number | undefined } | undefined;
  readonly attributionUrl?: string | null | undefined;
  readonly attributionLabel?: string | null | undefined;
}

function mapAspectToGalleryLabel(
  aspect: string | undefined,
  width?: number | null,
  height?: number | null,
): string | null {
  if (typeof width === "number" && typeof height === "number" && width > 0 && height > 0) {
    return `${Math.round(width)}:${Math.round(height)}`;
  }
  if (!aspect) return null;
  if (aspect === "portrait") return "3:4";
  if (aspect === "landscape") return "4:3";
  if (aspect === "square") return "1:1";
  return aspect;
}

function mapCloudCardToListItem(raw: CloudRawCard): PromptGalleryListItem {
  const imgUrl = raw.imageUrl ?? raw.thumbnailUrl ?? "";
  return {
    id: raw.id,
    source: raw.attributionLabel?.toLowerCase() || "odb-curated",
    url: raw.attributionUrl || imgUrl,
    title: raw.title ?? null,
    prompt: raw.dnaZh ?? raw.summary ?? null,
    model: null,
    tags: raw.tags ?? [],
    thumbnailUrl: raw.thumbnailUrl ?? imgUrl,
    author: null,
    aspect: mapAspectToGalleryLabel(raw.aspect, raw.width, raw.height),
    purpose: raw.purpose,
    style: raw.style,
    origin: "cloud",
    domain: raw.domain,
    tone: raw.tone,
    hue: raw.hue,
    density: raw.density,
    palette: raw.palette,
    dnaZh: raw.dnaZh,
    dnaEn: raw.dnaEn,
    ...(typeof raw.match?.vecScore === "number" ? { vecScore: raw.match.vecScore } : {}),
    attributionUrl: raw.attributionUrl ?? null,
    attributionLabel: raw.attributionLabel ?? null,
  };
}

function mapCloudCardToFullItem(raw: CloudRawCard): PromptGalleryItem {
  const base = mapCloudCardToListItem(raw);
  const imgUrl = raw.imageUrl ?? raw.thumbnailUrl ?? "";
  return {
    ...base,
    description: raw.dnaZh ?? raw.summary ?? null,
    params: {
      ...(raw.skeletonRaw ? { skeleton: raw.skeletonRaw } : {}),
      ...(raw.rawObject ? { rawObject: raw.rawObject } : {}),
      ...(raw.aestheticScore !== undefined ? { aestheticScore: raw.aestheticScore } : {}),
      ...(raw.dnaEn ? { dnaEn: raw.dnaEn } : {}),
    },
    imageUrls: imgUrl ? [imgUrl] : [],
    publishedAt: null,
    fetchedAt: null,
  };
}

export class CloudAestheticSearchClient {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }

  isConfigured(): boolean {
    return resolveCloudSearchApiConfig() !== null;
  }

  private async requestJson<T>(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown; timeoutMs?: number | undefined },
  ): Promise<T> {
    const cfg = resolveCloudSearchApiConfig();
    if (!cfg) {
      throw new Error("Cloud search API is not configured");
    }
    const timeoutMs =
      typeof init.timeoutMs === "number" && Number.isFinite(init.timeoutMs) && init.timeoutMs > 0
        ? Math.min(30_000, Math.max(200, Math.round(init.timeoutMs)))
        : CLOUD_TIMEOUT_MS;
    const res = await this.fetchImpl(`${cfg.baseUrl}${path}`, {
      method: init.method,
      headers: {
        "Content-Type": "application/json",
        ...cfg.headers,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Cloud search API returned HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  async searchVisual(input: PromptGallerySearchInput): Promise<PromptGallerySearchResponse> {
    const body = {
      channel: "visual",
      mode: input.mode ?? "gallery",
      ...(input.q ? { q: input.q } : {}),
      ...(input.negQuery ? { neg_query: input.negQuery } : {}),
      ...(input.domain ? { domain: input.domain } : {}),
      ...(input.purpose ? { purpose: input.purpose } : {}),
      ...(input.style ? { style: input.style } : {}),
      ...(input.aspect ? { aspect: input.aspect } : {}),
      ...(input.tone ? { tone: input.tone } : {}),
      ...(input.hue ? { hue: input.hue } : {}),
      ...(input.density ? { density: input.density } : {}),
      ...(input.skeleton ? { skeleton: input.skeleton } : {}),
      ...(input.hasText ? { has_text: input.hasText } : {}),
      ...(input.angle ? { angle: input.angle } : {}),
      ...(input.excludeWords?.length ? { exclude_words: input.excludeWords } : {}),
      ...(input.colors?.length ? { colors: input.colors } : {}),
      ...(input.sort ? { sort: input.sort } : {}),
      ...(input.seed !== undefined ? { seed: input.seed } : {}),
      ...(input.cursor ? { cursor: input.cursor } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    };
    const data = await this.requestJson<{
      readonly searchId?: string | undefined;
      readonly totalMatched?: number | undefined;
      readonly items?: readonly CloudRawCard[] | undefined;
      readonly nextCursor?: string | null | undefined;
    }>("/v1/search", { method: "POST", body });
    return {
      items: (data.items ?? []).map(mapCloudCardToListItem),
      nextCursor: data.nextCursor ?? null,
      totalCount: data.totalMatched,
      searchId: data.searchId,
    };
  }

  async similarVisual(input: PromptGallerySimilarInput): Promise<PromptGallerySimilarResponse> {
    const body = {
      channel: "visual",
      seed_id: input.seedId,
      ...(input.q ? { q: input.q } : {}),
      ...(input.negQuery ? { neg_query: input.negQuery } : {}),
      ...(input.mixAlpha !== undefined ? { mix_alpha: input.mixAlpha } : {}),
      ...(input.sameDomain !== undefined ? { same_domain: input.sameDomain } : {}),
      ...(input.tone ? { tone: input.tone } : {}),
      ...(input.excludeWords?.length ? { exclude_words: input.excludeWords } : {}),
      ...(input.searchId ? { search_id: input.searchId } : {}),
      ...(input.rankPos !== undefined ? { rank_pos: input.rankPos } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    };
    const data = await this.requestJson<{
      readonly seedId: string;
      readonly seedDomain?: string | undefined;
      readonly remixQuery?: string | null | undefined;
      readonly items?: readonly CloudRawCard[] | undefined;
      readonly latencyMs?: number | undefined;
    }>("/v1/similar", { method: "POST", body });
    return {
      seedId: data.seedId,
      seedDomain: data.seedDomain,
      remixQuery: data.remixQuery ?? null,
      items: (data.items ?? []).map(mapCloudCardToListItem),
      latencyMs: data.latencyMs,
    };
  }

  async getVisualItemPayload(
    id: string,
    searchId?: string,
    rankPos?: number,
  ): Promise<PromptGalleryItem | null> {
    const qs = new URLSearchParams();
    if (searchId) qs.set("search_id", searchId);
    if (rankPos !== undefined) qs.set("rank_pos", String(rankPos));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    try {
      const raw = await this.requestJson<CloudRawCard>(
        `/v1/items/${encodeURIComponent(id)}/payload${suffix}`,
        { method: "GET" },
      );
      return mapCloudCardToFullItem(raw);
    } catch {
      return null;
    }
  }

  async getVisualFacets(): Promise<PromptGalleryFacetsResponse> {
    const data = await this.requestJson<{
      readonly purposes?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
      readonly styles?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
      readonly aspects?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
      readonly tones?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
      readonly hues?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
      readonly domains?: ReadonlyArray<{ readonly value: string; readonly count: number }>;
    }>("/v1/facets?channel=visual", { method: "GET" });
    return {
      sources: [],
      models: [],
      tags: [],
      purposes: data.purposes ?? [],
      styles: data.styles ?? [],
      aspects: (data.aspects ?? []).map((a) => ({
        value: a.value === "portrait" ? "竖图" : a.value === "landscape" ? "横图" : "方图",
        count: a.count,
      })),
      tones: data.tones ?? [],
      hues: data.hues ?? [],
      domains: data.domains ?? [],
    };
  }

  async getSchema(): Promise<CloudInspirationSchema> {
    return this.requestJson<CloudInspirationSchema>("/v1/schema", { method: "GET" });
  }

  async searchChannel(
    channel: "web" | "slides" | "dataviz",
    input: WebInspirationQueryInput = {},
    options?: { readonly timeoutMs?: number | undefined },
  ): Promise<WebInspirationResponse> {
    const body = {
      channel,
      ...(input.q ? { q: input.q } : {}),
      ...(input.platform ? { platform: input.platform } : {}),
      ...(input.webScope ? { webScope: input.webScope } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      ...(input.carrier ? { carrier: input.carrier } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.style ? { style: input.style } : {}),
      ...(input.tone ? { tone: input.tone } : {}),
      ...(input.colorHue ? { colorHue: input.colorHue } : {}),
      ...(input.industry ? { industry: input.industry } : {}),
      ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      ...(input.appStyle ? { appStyle: input.appStyle } : {}),
      ...(input.viewType ? { viewType: input.viewType } : {}),
      ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
      ...(input.sort ? { sort: input.sort } : {}),
      ...(input.seed !== undefined ? { seed: input.seed } : {}),
      ...(input.offset !== undefined ? { offset: input.offset } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    };
    return this.requestJson<WebInspirationResponse>("/v1/search", {
      method: "POST",
      body,
      timeoutMs: options?.timeoutMs,
    });
  }

  async getChannelItem(id: string, searchId?: string): Promise<WebInspirationItem | null> {
    const qs = searchId ? `?search_id=${encodeURIComponent(searchId)}` : "";
    try {
      return await this.requestJson<WebInspirationItem>(
        `/v1/items/${encodeURIComponent(id)}/payload${qs}`,
        { method: "GET" },
      );
    } catch {
      return null;
    }
  }

  async similarChannel(
    channel: "web" | "slides" | "dataviz",
    input: CloudChannelSimilarInput,
  ): Promise<CloudChannelSimilarResponse> {
    const body = {
      channel,
      seed_id: input.seedId,
      ...(input.q ? { q: input.q } : {}),
      ...(input.mixAlpha !== undefined ? { mix_alpha: input.mixAlpha } : {}),
      ...(input.sameDomain !== undefined ? { same_domain: input.sameDomain } : {}),
      ...(input.searchId ? { search_id: input.searchId } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    };
    return this.requestJson<CloudChannelSimilarResponse>("/v1/similar", { method: "POST", body });
  }
}
