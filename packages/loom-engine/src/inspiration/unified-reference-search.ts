/**
 * Unified Reference Search Engine ("1 Engine + Thin Channel Profiles").
 *
 * Consolidates all DesignPod reference retrieval channels (`website`, `app-ui`,
 * `slides-layout`, `dataviz`) onto a single strict pipeline:
 * 1. Query cleaning (`cleanReferenceSearchQuery`) — strips meta task filler while preserving
 *    concrete topic, visual, diagram, and morphology keywords.
 * 2. Cloud-first semantic retrieval with strict abortable timeout guard (`1.5–1.8s`) and
 *    seamless local fallback when offline, unconfigured, or timed out.
 * 3. Hard channel boundary enforcement (e.g., C-side websites never pull `b-end` admin panels;
 *    mobile App UI rejects wide desktop/landscape thumbnails).
 * 4. Single-fetch in-memory tiered soft-fallback (eliminates 4-hop serial HTTP retries).
 * 5. Semantic-first ranking with bounded quality/alignment tie-breakers + top-band
 *    diversification so high-aesthetic generic items never drown out query relevance.
 * 6. Short-TTL LRU cache (60s) to deduplicate identical lookups inside a generation wave.
 */

import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import {
  diversifyRankedCandidates,
  recordRecentPoolPicks,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "../design-query-engine.js";
import { asWebAssetTaxonomy } from "./web-grounding-core.js";

export type ReferenceSearchProfileId = "website" | "app-ui" | "slides-layout" | "dataviz";

export type ReferenceSoftFilterKey =
  | "category"
  | "style"
  | "tone"
  | "minScore"
  | "appStyle"
  | "viewType";

export interface ReferenceChannelProfile {
  readonly id: ReferenceSearchProfileId;
  readonly cloudChannel: "web" | "slides" | "dataviz";
  readonly defaultTimeoutMs: number;
  readonly defaultFetchLimit: number;
  readonly defaultReturnLimit: number;
  /** Ordered from least structural (relaxed first) to most structural (preserved longest). */
  readonly relaxationOrder: readonly ReferenceSoftFilterKey[];
  readonly diversifyPoolKey: string;
  readonly topBandMinRatio: number;
}

export const REFERENCE_CHANNEL_PROFILES: Readonly<
  Record<ReferenceSearchProfileId, ReferenceChannelProfile>
> = {
  website: {
    id: "website",
    cloudChannel: "web",
    defaultTimeoutMs: 2_500,
    defaultFetchLimit: 12,
    defaultReturnLimit: 3,
    relaxationOrder: ["minScore", "style", "tone", "category"],
    diversifyPoolKey: "unified-ref:website",
    topBandMinRatio: 0.82,
  },
  "app-ui": {
    id: "app-ui",
    cloudChannel: "web",
    defaultTimeoutMs: 2_800,
    defaultFetchLimit: 24,
    defaultReturnLimit: 1,
    relaxationOrder: ["tone", "appStyle", "minScore", "viewType"],
    diversifyPoolKey: "unified-ref:app-ui",
    topBandMinRatio: 0.88,
  },
  "slides-layout": {
    id: "slides-layout",
    cloudChannel: "slides",
    defaultTimeoutMs: 3_000,
    defaultFetchLimit: 24,
    defaultReturnLimit: 6,
    relaxationOrder: ["style", "minScore", "tone", "category"],
    diversifyPoolKey: "unified-ref:slides-layout",
    topBandMinRatio: 0.85,
  },
  dataviz: {
    id: "dataviz",
    cloudChannel: "dataviz",
    defaultTimeoutMs: 3_000,
    defaultFetchLimit: 24,
    defaultReturnLimit: 6,
    // Relax minScore before category, and category before tone, so light decks never pull dark charts
    // when tone-matched charts exist.
    relaxationOrder: ["minScore", "category", "tone"],
    diversifyPoolKey: "unified-ref:dataviz",
    topBandMinRatio: 0.85,
  },
};

export interface UnifiedReferenceHardFilters {
  readonly viewport?: "mobile" | "desktop" | undefined;
  readonly excludeBEnd?: boolean | undefined;
  readonly requireCuratedOrHighScore?: boolean | undefined;
  readonly excludeIds?: ReadonlySet<string> | readonly string[] | undefined;
}

export interface UnifiedReferenceSoftFilters {
  readonly category?: string | undefined;
  readonly style?: string | undefined;
  readonly tone?: "light" | "dark" | undefined;
  readonly minScore?: number | undefined;
  readonly appStyle?: string | undefined;
  readonly viewType?: string | undefined;
}

export interface ScoredReferenceItem {
  readonly item: WebInspirationItem;
  readonly score: number;
  readonly relevanceScore: number;
  readonly tieBreakerScore: number;
}

export interface UnifiedReferenceSearchResult {
  readonly items: readonly WebInspirationItem[];
  readonly scoredItems: readonly ScoredReferenceItem[];
  readonly source: "cloud" | "local";
  readonly cleanedQuery: string;
  readonly relaxedFilters: readonly ReferenceSoftFilterKey[];
  readonly cacheHit: boolean;
  readonly elapsedMs: number;
}

export interface UnifiedReferenceSearchInput {
  readonly profile: ReferenceSearchProfileId;
  readonly rawQuery: string | readonly (string | undefined)[];
  readonly hardFilters?: UnifiedReferenceHardFilters | undefined;
  readonly softFilters?: UnifiedReferenceSoftFilters | undefined;
  readonly limit?: number | undefined;
  readonly minDesired?: number | undefined;
  readonly timeoutMs?: number | undefined;
  /** Enables mild top-band rotation to avoid repeating the exact same #1 pick across runs. */
  readonly diversify?: boolean | undefined;
  readonly seed?: number | undefined;
  /** Optional cache namespace; when provided and `bypassCache` is not true, enables 60s LRU caching. */
  readonly cacheNamespace?: string | undefined;
  readonly bypassCache?: boolean | undefined;
  /** Primary cloud fetcher (called with cleaned query & abortable timeout). */
  readonly fetchCloud?:
    | ((params: {
        readonly q: string;
        readonly timeoutMs: number;
        readonly broad: boolean;
      }) => Promise<readonly WebInspirationItem[]>)
    | undefined;
  /** Fallback local catalog fetcher (called synchronously or asynchronously if cloud misses/times out). */
  readonly fetchLocal?:
    | ((params: {
        readonly q: string;
      }) => readonly WebInspirationItem[] | Promise<readonly WebInspirationItem[]>)
    | undefined;
}

// ---------------------------------------------------------------------------
// 1. Query Cleaning
// ---------------------------------------------------------------------------

const CN_FILLER_PHRASES_RE =
  /(?:请你?|麻烦你?|帮我|给我|我想|我要|需要|希望|帮忙|重新)?(?:生成|制作|设计|搭建|创建|打造|画|写|做|来)(?:一个|一套|一份|一张|几个|一些|一款)?|高级感|有高级感|大气一点|好看一点|精美一点|漂亮一点|现代感|专业一点|质感一点|要有导航栏|要有联系表单|带导航栏|带页脚|带联系表单|响应式布局|完整页面|不要太乱|看起来很?专业/gu;

const CN_META_NOUNS_RE =
  /(?:演示文稿|幻灯片|落地页|官方网站|官网|网页|网站|页面|应用界面|手机端应用|移动端应用|桌面端应用|界面设计|管理后台界面|PPT|ppt|Deck|deck)/gu;

const EN_FILLER_PHRASES_RE =
  /\b(?:please|can you|could you|help me|i want to|i need to)\s+(?:create|build|design|generate|make)?\s*(?:a|an|the|me a|me an)?\b|\b(?:create|build|design|generate|make)\s+(?:a|an|the|me a|me an)\b|\b(?:high[- ]end|modern[- ]looking|nice[- ]looking|clean[- ]looking|beautiful|stunning|awesome|professional)\b|\b(?:landing\s+page|web\s*page|website|web\s*site|slide\s*deck|presentation|powerpoint|ui\s+design|with\s+navbar|with\s+contact\s+form)\b/gi;

/**
 * Strips generic CN/EN task filler ("帮我做一个高级的官网，要有导航栏") while keeping
 * concrete domain, topic, visual, diagram, and morphology keywords intact.
 */
export function cleanReferenceSearchQuery(
  raw: string | readonly (string | undefined)[],
  options?: { readonly maxLength?: number | undefined },
): string {
  const maxLength = Math.max(24, Math.min(300, options?.maxLength ?? 160));
  const rawParts = Array.isArray(raw) ? raw : [raw];
  const joined = rawParts
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(" ")
    .normalize("NFKC")
    .replace(/[\r\n\t]+/g, " ")
    .trim();

  if (!joined) return "";

  const stripped = joined
    .replace(CN_FILLER_PHRASES_RE, " ")
    .replace(CN_META_NOUNS_RE, " ")
    .replace(EN_FILLER_PHRASES_RE, " ")
    .replace(/[，。、；：！？,.;:!?()（）【】[\]「」『』《》"“”'‘’|]+/gu, " ")
    .replace(/(?:^|\s)的+(?=[\u4e00-\u9fff])/gu, " ")
    .replace(/(?:^|\s)[的了呢吗吧呀]+(?=\s|$)/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Deduplicate repeated tokens while preserving original order
  const seen = new Set<string>();
  const uniqueTokens: string[] = [];
  for (const token of stripped.split(" ")) {
    const clean = token.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueTokens.push(clean);
  }

  const cleaned = uniqueTokens.join(" ").trim();
  const effective = cleaned.length >= 2 ? cleaned : joined.replace(/\s+/g, " ").trim();
  return effective.slice(0, maxLength).trim();
}

const SLIDE_ARCHETYPE_QUERY_HINTS: Readonly<Record<string, string>> = {
  "timeline-rail": "时间轴 里程碑 演进路线",
  "layered-stack": "分层架构 系统结构 流程图",
  "chart-focus": "数据图表 指标对比 趋势图",
  "process-flow": "步骤流程 链路图",
  "comparison-matrix": "对比矩阵 优劣对比 表格",
  "split-asymmetric": "分栏卡片 要点拆解 Bento",
  "kpi-grid": "核心指标 KPI 大数字",
  "mono-statement": "大标题宣言 封面",
  "closing-action": "总结展望 结尾行动",
};

/**
 * Builds a compact, high-signal semantic query for a single PPT slide or dataviz slot.
 */
export function buildSlideSemanticQuery(
  slide: {
    readonly title?: string | undefined;
    readonly coreMessage?: string | undefined;
    readonly visualAnchor?: string | undefined;
    readonly archetype?: string | undefined;
    readonly role?: string | undefined;
    readonly items?: ReadonlyArray<{ readonly label?: string | undefined }> | undefined;
  },
  extraHint?: string,
): string {
  const archetypeHint = slide.archetype ? SLIDE_ARCHETYPE_QUERY_HINTS[slide.archetype] : undefined;
  const itemLabels = (slide.items ?? [])
    .slice(0, 3)
    .map((it) => it.label?.trim())
    .filter((s): s is string => Boolean(s))
    .join(" ");
  return cleanReferenceSearchQuery(
    [slide.title, slide.coreMessage, slide.visualAnchor, extraHint, archetypeHint, itemLabels],
    { maxLength: 140 },
  );
}

// ---------------------------------------------------------------------------
// 2. Short-TTL LRU Cache (60s, max 128 entries)
// ---------------------------------------------------------------------------

interface CachedCandidatePool {
  readonly ranked: readonly ScoredReferenceItem[];
  readonly source: "cloud" | "local";
  readonly cleanedQuery: string;
  readonly relaxedFilters: readonly ReferenceSoftFilterKey[];
}

interface CacheEntry {
  readonly expiresAt: number;
  readonly pool: CachedCandidatePool;
}

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 128;
const searchCache = new Map<string, CacheEntry>();

export function clearUnifiedReferenceSearchCache(): void {
  searchCache.clear();
}

function getCachedPool(key: string): CachedCandidatePool | undefined {
  const entry = searchCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return undefined;
  }
  // Refresh LRU recency
  searchCache.delete(key);
  searchCache.set(key, entry);
  return entry.pool;
}

function setCachedPool(key: string, pool: CachedCandidatePool): void {
  if (searchCache.has(key)) {
    searchCache.delete(key);
  } else if (searchCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey !== undefined) searchCache.delete(oldestKey);
  }
  searchCache.set(key, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    pool,
  });
}

// ---------------------------------------------------------------------------
// 3. Hard Boundary Filtering & In-Memory Tiered Soft-Fallback
// ---------------------------------------------------------------------------

export function isPortraitOrSquareMobileItem(item: WebInspirationItem): boolean {
  const w = item.imageWidth;
  const h = item.imageHeight;
  if (typeof w === "number" && typeof h === "number" && w > 0 && h > 0) {
    return w <= h * 1.1;
  }
  return true;
}

export function isCuratedAppItem(item: WebInspirationItem): boolean {
  return (
    item.id.startsWith("curated-app-5k:") ||
    (typeof item.sourceId === "string" && item.sourceId.startsWith("curated-app-5k"))
  );
}

export function applyHardReferenceBoundaries(
  items: readonly WebInspirationItem[],
  profile: ReferenceSearchProfileId,
  hardFilters?: UnifiedReferenceHardFilters,
): WebInspirationItem[] {
  const excluded =
    hardFilters?.excludeIds instanceof Set
      ? hardFilters.excludeIds
      : Array.isArray(hardFilters?.excludeIds)
        ? new Set(hardFilters.excludeIds)
        : undefined;

  const out: WebInspirationItem[] = [];
  const seenIds = new Set<string>();

  for (const item of items) {
    if (!item?.id || seenIds.has(item.id)) continue;
    if (excluded?.has(item.id)) continue;

    if (profile === "website" || hardFilters?.excludeBEnd) {
      if (item.platform === "mobile") continue;
      if (item.webScope === "b-end") continue;
      const tax = asWebAssetTaxonomy(item.taxonomy);
      if (tax?.surfaceScope === "mobile-ui") continue;
    }

    if (profile === "app-ui") {
      if (item.sourceId === "unsection") continue;
      if (hardFilters?.requireCuratedOrHighScore !== false) {
        const aestheticScore = Number(item.taxonomy?.aestheticScore ?? 0);
        if (!isCuratedAppItem(item) && aestheticScore < 8) continue;
      }
      if (hardFilters?.viewport === "mobile") {
        if (item.platform !== "mobile") continue;
        if (!isPortraitOrSquareMobileItem(item)) continue;
      } else if (hardFilters?.viewport === "desktop") {
        if (item.platform !== "web" || item.webScope !== "b-end") continue;
      }
    }

    seenIds.add(item.id);
    out.push(item);
  }

  return out;
}

function itemToneOf(item: WebInspirationItem): "light" | "dark" | undefined {
  const tax = item.taxonomy as { readonly tone?: string } | undefined;
  const raw = item.tone ?? tax?.tone;
  return raw === "light" || raw === "dark" ? raw : undefined;
}

function itemMatchesSoftFilter(
  item: WebInspirationItem,
  key: ReferenceSoftFilterKey,
  filters: UnifiedReferenceSoftFilters,
): boolean {
  const tax = asWebAssetTaxonomy(item.taxonomy);
  switch (key) {
    case "category": {
      if (!filters.category) return true;
      const want = filters.category.trim().toLowerCase();
      return (item.category ?? "").trim().toLowerCase() === want;
    }
    case "style": {
      if (!filters.style) return true;
      const want = filters.style.trim().toLowerCase();
      const styles = [...(item.styles ?? []), ...(tax?.style ?? [])];
      return styles.some((s) => s.trim().toLowerCase() === want || s.toLowerCase().includes(want));
    }
    case "tone": {
      if (!filters.tone) return true;
      return itemToneOf(item) === filters.tone;
    }
    case "minScore": {
      if (filters.minScore === undefined) return true;
      const score = Number(item.taxonomy?.aestheticScore ?? 0);
      return score >= filters.minScore;
    }
    case "appStyle": {
      if (!filters.appStyle) return true;
      return tax?.appStyle === filters.appStyle;
    }
    case "viewType": {
      if (!filters.viewType) return true;
      return tax?.viewType === filters.viewType;
    }
  }
}

export function applyInMemorySoftFallback(
  items: readonly WebInspirationItem[],
  softFilters: UnifiedReferenceSoftFilters | undefined,
  relaxationOrder: readonly ReferenceSoftFilterKey[],
  minDesired: number,
): {
  readonly items: readonly WebInspirationItem[];
  readonly relaxedFilters: readonly ReferenceSoftFilterKey[];
} {
  if (!softFilters || items.length === 0) {
    return { items, relaxedFilters: [] };
  }

  const activeKeys = (Object.keys(softFilters) as ReferenceSoftFilterKey[]).filter(
    (k) => softFilters[k] !== undefined && softFilters[k] !== "",
  );
  if (activeKeys.length === 0) {
    return { items, relaxedFilters: [] };
  }

  const targetCount = Math.max(1, Math.min(minDesired, items.length));
  const matchesAll = (keys: readonly ReferenceSoftFilterKey[]) =>
    items.filter((item) => keys.every((k) => itemMatchesSoftFilter(item, k, softFilters)));

  const strict = matchesAll(activeKeys);
  if (strict.length >= targetCount) {
    return { items: strict, relaxedFilters: [] };
  }

  const remaining = new Set<ReferenceSoftFilterKey>(activeKeys);
  const relaxed: ReferenceSoftFilterKey[] = [];
  let best: readonly WebInspirationItem[] = strict;

  for (const key of relaxationOrder) {
    if (!remaining.has(key)) continue;
    remaining.delete(key);
    relaxed.push(key);
    const candidate = remaining.size === 0 ? items : matchesAll([...remaining]);
    if (candidate.length > best.length) {
      best = candidate;
    }
    if (candidate.length >= targetCount) {
      return { items: candidate, relaxedFilters: relaxed };
    }
  }

  return {
    items: best.length > 0 ? best : items,
    relaxedFilters: relaxed,
  };
}

// ---------------------------------------------------------------------------
// 4. Semantic-First Ranking + Bounded Tie-Breakers + Top-Band Diversification
// ---------------------------------------------------------------------------

function buildCandidateSearchText(item: WebInspirationItem): string {
  const tax = asWebAssetTaxonomy(item.taxonomy);
  return [
    item.title,
    item.description,
    item.category,
    item.industry,
    ...(item.tags ?? []),
    ...(item.styles ?? []),
    tax?.visualSummary,
    tax?.visualSummaryEn,
    ...(tax?.components ?? []),
    ...(tax?.visualKeywords ?? []),
    ...(tax?.visualKeywordsEn ?? []),
    tax?.appStyle,
    tax?.viewType,
  ]
    .filter(Boolean)
    .join(" ");
}

function extractCjkBigrams(text: string): string[] {
  const runs = text.match(/[\u4e00-\u9fff]{2,}/g);
  if (!runs) return [];
  const bigrams = new Set<string>();
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i += 1) {
      bigrams.add(run.slice(i, i + 2));
    }
  }
  return [...bigrams];
}

/**
 * Unsegmented CJK bigram coverage (0..40) so long Chinese queries without spaces
 * (e.g. "桌面端企业财务风控审批发票对账后台") still give strong relevance credit to
 * domain compound terms that aren't in the synonym cluster dictionary.
 */
function computeCjkBigramOverlapScore(
  queryBigrams: readonly string[],
  primaryText: string,
  secondaryText: string,
): number {
  if (queryBigrams.length === 0) return 0;
  let weightedHits = 0;
  for (const bg of queryBigrams) {
    if (primaryText.includes(bg)) {
      weightedHits += 1;
    } else if (secondaryText.includes(bg)) {
      weightedHits += 0.55;
    }
  }
  if (weightedHits === 0) return 0;
  const ratio = weightedHits / queryBigrams.length;
  return Math.min(40, ratio * 32 + Math.min(8, weightedHits * 1.4));
}

export function rankReferenceCandidates(params: {
  readonly items: readonly WebInspirationItem[];
  readonly cleanedQuery: string;
  readonly source: "cloud" | "local";
  readonly profile: ReferenceSearchProfileId;
  readonly softFilters?: UnifiedReferenceSoftFilters | undefined;
  /** Optional map of item ID -> original cloud rank (0 = top vector hit). */
  readonly cloudRankById?: ReadonlyMap<string, number> | undefined;
}): ScoredReferenceItem[] {
  const { items, cleanedQuery, source, profile, softFilters, cloudRankById } = params;
  const expanded = cleanedQuery ? tokenizeAndExpandDesignQuery(cleanedQuery) : null;
  const queryCjkBigrams = cleanedQuery ? extractCjkBigrams(cleanedQuery) : [];
  const totalCloudPool = Math.max(1, cloudRankById?.size ?? items.length);

  const scored: ScoredReferenceItem[] = items.map((item, idx) => {
    const tax = asWebAssetTaxonomy(item.taxonomy);
    const fullText = buildCandidateSearchText(item);
    const lexicalRaw =
      expanded && expanded.groups.length > 0
        ? scoreDesignCandidate(expanded, [
            { text: item.title, weight: 3.2 },
            { text: [...(item.tags ?? []), ...(tax?.components ?? [])].join(" "), weight: 2.6 },
            {
              text: `${item.category ?? ""} ${(item.styles ?? []).join(" ")} ${item.industry ?? ""}`,
              weight: 2.0,
            },
            { text: fullText, weight: 1.5 },
          ]).score
        : 0;
    const cjkOverlap = computeCjkBigramOverlapScore(
      queryCjkBigrams,
      `${item.title} ${(item.tags ?? []).join(" ")} ${(tax?.components ?? []).join(" ")}`,
      fullText,
    );

    // Relevance ALWAYS leads:
    // - Cloud semantic results preserve vector similarity rank (60 -> 18) plus lexical confirmation.
    // - Local results rely heavily on scaled bilingual lexical + CJK bigram coverage so topic
    //   relevance decisively beats bounded quality/curated tie-breakers.
    let relevanceScore = 0;
    if (cleanedQuery) {
      if (source === "cloud") {
        const rank = cloudRankById?.get(item.id) ?? idx;
        const rankRatio = 1 - rank / Math.max(1, totalCloudPool);
        const cloudRankPoints = 18 + rankRatio * 42; // 18..60
        relevanceScore = cloudRankPoints + lexicalRaw * 1.4 + cjkOverlap * 0.6;
      } else {
        relevanceScore = lexicalRaw * 2.2 + cjkOverlap;
      }
    }

    // Bounded tie-breakers: meaningfully break ties & enforce alignment WITHOUT drowning out relevance.
    let tieBreakerScore = 0;
    if (softFilters?.viewType && tax?.viewType === softFilters.viewType) {
      tieBreakerScore += 16;
    }
    if (
      softFilters?.category &&
      (item.category ?? "").trim().toLowerCase() === softFilters.category.trim().toLowerCase()
    ) {
      tieBreakerScore += 14;
    }
    if (softFilters?.appStyle && tax?.appStyle === softFilters.appStyle) {
      tieBreakerScore += 10;
    }
    if (softFilters?.style) {
      const wantStyle = softFilters.style.trim().toLowerCase();
      const styles = [...(item.styles ?? []), ...(tax?.style ?? [])];
      if (styles.some((s) => s.toLowerCase().includes(wantStyle))) {
        tieBreakerScore += 10;
      }
    }
    if (softFilters?.tone) {
      const tone = itemToneOf(item);
      if (tone === softFilters.tone) tieBreakerScore += 12;
      else if (tone && tone !== softFilters.tone) tieBreakerScore -= 12;
    }
    if (profile === "app-ui" && isCuratedAppItem(item)) {
      tieBreakerScore += 10;
    }
    const aestheticScore = Number(item.taxonomy?.aestheticScore ?? 0);
    if (aestheticScore >= 9) {
      tieBreakerScore += 6;
    } else if (aestheticScore >= 8) {
      tieBreakerScore += 3;
    } else if (aestheticScore >= 7) {
      tieBreakerScore += 1;
    }

    return {
      item,
      score: Math.round((relevanceScore + tieBreakerScore) * 10) / 10,
      relevanceScore: Math.round(relevanceScore * 10) / 10,
      tieBreakerScore: Math.round(tieBreakerScore * 10) / 10,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aAesthetic = Number(a.item.taxonomy?.aestheticScore ?? 0);
    const bAesthetic = Number(b.item.taxonomy?.aestheticScore ?? 0);
    if (bAesthetic !== aAesthetic) return bAesthetic - aAesthetic;
    return a.item.id.localeCompare(b.item.id);
  });

  return scored;
}

// ---------------------------------------------------------------------------
// 5. Main Unified Pipeline Execution
// ---------------------------------------------------------------------------

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Unified reference search timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function searchUnifiedReferences(
  input: UnifiedReferenceSearchInput,
): Promise<UnifiedReferenceSearchResult> {
  const startedAt = performance.now();
  const profileSpec = REFERENCE_CHANNEL_PROFILES[input.profile];
  const cleanedQuery = cleanReferenceSearchQuery(input.rawQuery);
  const timeoutMs = input.timeoutMs ?? profileSpec.defaultTimeoutMs;
  const returnLimit = Math.max(1, input.limit ?? profileSpec.defaultReturnLimit);
  const minDesired = Math.max(1, input.minDesired ?? Math.min(3, returnLimit));

  // Cache the pre-diversification ranked candidate pool so repeated queries skip redundant
  // network hops while Step 5 still rotates fresh picks across the high-relevance top band.
  const useCache = Boolean(input.cacheNamespace) && !input.bypassCache;
  const excludeKey =
    input.hardFilters?.excludeIds instanceof Set
      ? [...input.hardFilters.excludeIds].sort().join(",")
      : Array.isArray(input.hardFilters?.excludeIds)
        ? [...input.hardFilters.excludeIds].sort().join(",")
        : "";
  const cacheKey = useCache
    ? JSON.stringify([
        input.cacheNamespace,
        input.profile,
        cleanedQuery,
        input.hardFilters?.viewport ?? "",
        input.hardFilters?.excludeBEnd ?? false,
        input.hardFilters?.requireCuratedOrHighScore ?? true,
        excludeKey,
        input.softFilters ?? {},
        minDesired,
      ])
    : "";

  const finalizeSelection = (
    ranked: readonly ScoredReferenceItem[],
    source: "cloud" | "local",
    relaxedFilters: readonly ReferenceSoftFilterKey[],
    cacheHit: boolean,
  ): UnifiedReferenceSearchResult => {
    let selected: readonly ScoredReferenceItem[];
    const shouldDiversify =
      Boolean(input.diversify) &&
      ranked.length > 1 &&
      (!process.env.VITEST || input.seed !== undefined);
    if (shouldDiversify) {
      selected = diversifyRankedCandidates(ranked, {
        limit: returnLimit,
        poolKey: profileSpec.diversifyPoolKey,
        getId: (entry) => entry.item.id,
        getScore: (entry) => entry.score,
        getGroupKey: (entry) => entry.item.sourceId || entry.item.category || "default",
        getStyleKey: (entry) =>
          asWebAssetTaxonomy(entry.item.taxonomy)?.appStyle ??
          entry.item.styles?.[0] ??
          entry.item.category ??
          "default",
        minScoreRatio: profileSpec.topBandMinRatio,
        seed: input.seed,
      });
      recordRecentPoolPicks(
        profileSpec.diversifyPoolKey,
        selected.map((s) => s.item.id),
      );
    } else {
      selected = ranked.slice(0, returnLimit);
    }

    return {
      items: selected.map((s) => s.item),
      scoredItems: selected,
      source,
      cleanedQuery,
      relaxedFilters,
      cacheHit,
      elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  };

  if (useCache) {
    const cachedPool = getCachedPool(cacheKey);
    if (cachedPool) {
      return finalizeSelection(
        cachedPool.ranked,
        cachedPool.source,
        cachedPool.relaxedFilters,
        true,
      );
    }
  }

  let rawItems: readonly WebInspirationItem[] = [];
  let source: "cloud" | "local" = "local";
  let cloudRankById: Map<string, number> | undefined;

  // Step 1: Cloud-first semantic fetch with strict timeout guard
  if (input.fetchCloud) {
    try {
      const primaryCloud = await runWithTimeout(
        input.fetchCloud({ q: cleanedQuery, timeoutMs, broad: false }),
        timeoutMs,
      );
      const validPrimary = applyHardReferenceBoundaries(
        primaryCloud,
        input.profile,
        input.hardFilters,
      );

      if (validPrimary.length >= minDesired) {
        rawItems = validPrimary;
        source = "cloud";
      } else {
        // At most 1 safety-net broad cloud fetch if strict cloud filter yielded too few items
        const remainingMs = Math.max(400, timeoutMs - (performance.now() - startedAt));
        try {
          const broadCloud = await runWithTimeout(
            input.fetchCloud({ q: cleanedQuery, timeoutMs: remainingMs, broad: true }),
            remainingMs,
          );
          const merged = applyHardReferenceBoundaries(
            [...validPrimary, ...broadCloud],
            input.profile,
            input.hardFilters,
          );
          if (merged.length > 0) {
            rawItems = merged;
            source = "cloud";
          }
        } catch {
          if (validPrimary.length > 0) {
            rawItems = validPrimary;
            source = "cloud";
          }
        }
      }

      if (source === "cloud") {
        cloudRankById = new Map<string, number>();
        for (let idx = 0; idx < rawItems.length; idx += 1) {
          cloudRankById.set(rawItems[idx]!.id, idx);
        }
      }
    } catch {
      // Cloud failed or timed out: seamlessly fall through to local catalog below
    }
  }

  // Step 2: Seamless local fallback when cloud is unconfigured, timed out, or returned 0 valid items
  if (rawItems.length === 0 && input.fetchLocal) {
    try {
      const localItems = await input.fetchLocal({ q: cleanedQuery });
      rawItems = applyHardReferenceBoundaries(localItems, input.profile, input.hardFilters);
      source = "local";
    } catch {
      rawItems = [];
    }
  }

  if (rawItems.length === 0) {
    return {
      items: [],
      scoredItems: [],
      source,
      cleanedQuery,
      relaxedFilters: [],
      cacheHit: false,
      elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }

  // Step 3: Single-fetch in-memory tiered soft-fallback
  const softRes = applyInMemorySoftFallback(
    rawItems,
    input.softFilters,
    profileSpec.relaxationOrder,
    minDesired,
  );

  // Step 4: Semantic-first ranking + bounded tie-breakers
  const ranked = rankReferenceCandidates({
    items: softRes.items,
    cleanedQuery,
    source,
    profile: input.profile,
    softFilters: input.softFilters,
    cloudRankById,
  });

  if (useCache && ranked.length > 0) {
    setCachedPool(cacheKey, {
      ranked,
      source,
      cleanedQuery,
      relaxedFilters: softRes.relaxedFilters,
    });
  }

  return finalizeSelection(ranked, source, softRes.relaxedFilters, false);
}
