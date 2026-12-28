import { randomUUID } from "node:crypto";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
} from "@designpod/canvas-contracts/design-system";
import type { DesignSystemFilterCounts } from "@designpod/canvas-contracts/design-system-filters";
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

export type CloudInspirationChannel = "visual" | "web" | "slides" | "dataviz" | "design_systems";

export class CloudSearchHttpError extends Error {
  readonly status: number;
  readonly code?: string | undefined;
  readonly retryAfterSec?: number | undefined;

  constructor(
    status: number,
    message: string,
    options?: { readonly code?: string | undefined; readonly retryAfterSec?: number | undefined },
  ) {
    super(message);
    this.name = "CloudSearchHttpError";
    this.status = status;
    this.code = options?.code;
    this.retryAfterSec = options?.retryAfterSec;
  }
}

export interface CloudDesignSystemSearchInput {
  readonly q?: string | undefined;
  readonly tag?: string | undefined;
  readonly tone?: "all" | "light" | "dark" | undefined;
  readonly colorHue?: string | undefined;
  readonly domain?: string | undefined;
  readonly websiteCategory?: string | undefined;
  readonly style?: string | undefined;
  readonly layout?: string | undefined;
  readonly fontStyle?: string | undefined;
  readonly granularity?: "site" | "section" | "all" | undefined;
  readonly offset?: number | undefined;
  readonly limit?: number | undefined;
  readonly includeCounts?: boolean | undefined;
}

export interface CloudDesignSystemSearchResponse {
  readonly items: readonly DesignSystemAssetSummary[];
  readonly total: number;
  readonly browsableTotal: number;
  readonly catalogTotal: number;
  readonly offset: number;
  readonly limit: number;
  readonly hasMore: boolean;
  readonly capped?: boolean | undefined;
  readonly counts?: DesignSystemFilterCounts | undefined;
}

interface CachedAnonSession {
  readonly token: string;
  readonly expiresAt: number;
}

const PROCESS_ANON_DEVICE_ID = `dp-dev-${randomUUID()}`;
const SHARED_ANON_SESSIONS = new Map<string, CachedAnonSession>();
const INFLIGHT_ANON_SESSIONS = new Map<string, Promise<string | null>>();
const ANON_SESSION_REFRESH_SKEW_MS = 5 * 60 * 1000;

export function clearCachedCloudSearchSessions(): void {
  SHARED_ANON_SESSIONS.clear();
  INFLIGHT_ANON_SESSIONS.clear();
}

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

  private async ensureAnonSessionToken(
    baseUrl: string,
    options?: {
      readonly rejectedToken?: string | null | undefined;
      readonly timeoutMs?: number | undefined;
    },
  ): Promise<string | null> {
    const rejectedToken = options?.rejectedToken ?? null;
    const cached = SHARED_ANON_SESSIONS.get(baseUrl);
    if (
      cached &&
      cached.token !== rejectedToken &&
      cached.expiresAt - ANON_SESSION_REFRESH_SKEW_MS > Date.now()
    ) {
      return cached.token;
    }
    if (rejectedToken && cached?.token === rejectedToken) {
      SHARED_ANON_SESSIONS.delete(baseUrl);
    }
    const existing = INFLIGHT_ANON_SESSIONS.get(baseUrl);
    if (existing) return existing;

    const handshakeTimeout = Math.min(options?.timeoutMs ?? CLOUD_TIMEOUT_MS, CLOUD_TIMEOUT_MS);
    const task = (async (): Promise<string | null> => {
      try {
        const res = await this.fetchImpl(`${baseUrl}/v1/session/anon`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId: PROCESS_ANON_DEVICE_ID }),
          signal: AbortSignal.timeout(handshakeTimeout),
        });
        if (!res.ok) return null;
        const parsed = (await res.json()) as {
          readonly ok?: boolean;
          readonly token?: string;
          readonly expiresAt?: number;
          readonly ttlSec?: number;
        };
        if (!parsed?.token || typeof parsed.token !== "string") return null;
        const expiresAt =
          typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt)
            ? parsed.expiresAt
            : Date.now() + Math.max(60, Number(parsed.ttlSec ?? 86_400)) * 1000;
        SHARED_ANON_SESSIONS.set(baseUrl, { token: parsed.token, expiresAt });
        return parsed.token;
      } catch {
        return null;
      }
    })();
    const tracked = task.finally(() => {
      if (INFLIGHT_ANON_SESSIONS.get(baseUrl) === tracked) {
        INFLIGHT_ANON_SESSIONS.delete(baseUrl);
      }
    });
    INFLIGHT_ANON_SESSIONS.set(baseUrl, tracked);
    return tracked;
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
    const hasExplicitAuth = Boolean(cfg.headers.Authorization || cfg.headers.authorization);

    const doFetch = async (
      rejectedToken: string | null,
    ): Promise<{ res: Response; usedToken: string | null }> => {
      const authHeaders: Record<string, string> = {};
      let usedToken: string | null = null;
      if (!hasExplicitAuth) {
        usedToken = await this.ensureAnonSessionToken(cfg.baseUrl, {
          rejectedToken,
          timeoutMs,
        });
        if (usedToken) {
          authHeaders.Authorization = `Bearer ${usedToken}`;
        }
      }
      const res = await this.fetchImpl(`${cfg.baseUrl}${path}`, {
        method: init.method,
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
          ...cfg.headers,
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { res, usedToken };
    };

    let attempt = await doFetch(null);
    if (attempt.res.status === 401 && !hasExplicitAuth) {
      attempt = await doFetch(attempt.usedToken);
    }
    const res = attempt.res;
    if (!res.ok) {
      let code: string | undefined;
      let retryAfterSec: number | undefined;
      try {
        const errBody = (await res.json()) as {
          readonly error?: unknown;
          readonly retryAfterSec?: unknown;
        };
        if (typeof errBody?.error === "string" && errBody.error) {
          code = errBody.error;
        }
        if (typeof errBody?.retryAfterSec === "number" && Number.isFinite(errBody.retryAfterSec)) {
          retryAfterSec = errBody.retryAfterSec;
        }
      } catch {
        // ignore non-JSON error payload
      }
      if (retryAfterSec === undefined) {
        const headerRetry = Number.parseInt(res.headers.get("retry-after") ?? "", 10);
        if (Number.isFinite(headerRetry) && headerRetry > 0) {
          retryAfterSec = headerRetry;
        }
      }
      throw new CloudSearchHttpError(
        res.status,
        `Cloud search API returned HTTP ${res.status}${code ? ` (${code})` : ""}`,
        { code, retryAfterSec },
      );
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
      ...(input.subjectMode && input.subjectMode !== "all"
        ? { subject_mode: input.subjectMode }
        : {}),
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

  async searchDesignSystems(
    input: CloudDesignSystemSearchInput = {},
    options?: { readonly timeoutMs?: number | undefined },
  ): Promise<CloudDesignSystemSearchResponse> {
    const body = {
      ...(input.q ? { q: input.q } : {}),
      ...(input.tag ? { tag: input.tag } : {}),
      ...(input.tone && input.tone !== "all" ? { tone: input.tone } : {}),
      ...(input.colorHue ? { colorHue: input.colorHue } : {}),
      ...(input.domain ? { domain: input.domain } : {}),
      ...(input.websiteCategory ? { websiteCategory: input.websiteCategory } : {}),
      ...(input.style ? { style: input.style } : {}),
      ...(input.layout ? { layout: input.layout } : {}),
      ...(input.fontStyle ? { fontStyle: input.fontStyle } : {}),
      ...(input.granularity ? { granularity: input.granularity } : {}),
      ...(input.offset !== undefined ? { offset: input.offset } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.includeCounts !== undefined ? { includeCounts: input.includeCounts } : {}),
    };
    return this.requestJson<CloudDesignSystemSearchResponse>("/v1/design-systems/search", {
      method: "POST",
      body,
      timeoutMs: options?.timeoutMs,
    });
  }

  async getDesignSystem(id: string): Promise<DesignSystemAsset | null> {
    const cleanId = id.trim();
    if (!cleanId) return null;
    try {
      const data = await this.requestJson<{ readonly asset?: DesignSystemAsset | null }>(
        `/v1/design-systems/${encodeURIComponent(cleanId)}`,
        { method: "GET" },
      );
      return data?.asset ?? null;
    } catch (err) {
      if (err instanceof CloudSearchHttpError && err.status === 429) {
        throw err;
      }
      return null;
    }
  }

  async similarDesignSystems(id: string, limit = 12): Promise<readonly DesignSystemAssetSummary[]> {
    const cleanId = id.trim();
    if (!cleanId) return [];
    try {
      const data = await this.requestJson<{ readonly items?: readonly DesignSystemAssetSummary[] }>(
        `/v1/design-systems/${encodeURIComponent(cleanId)}/similar?limit=${Math.max(1, Math.min(24, Math.round(limit)))}`,
        { method: "GET" },
      );
      return data?.items ?? [];
    } catch {
      return [];
    }
  }
}
