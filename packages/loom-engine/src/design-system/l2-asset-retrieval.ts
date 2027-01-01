/**
 * L2 Unified Design System Retrieval & Priority Weighting Engine.
 *
 * Implements DesignPod's 2x2 symmetric website asset model (`site` | `section` x `full` | `visual`)
 * with:
 * - Zero-migration compatibility for legacy v2.4 / v3.0 / v4.0 assets (auto-resolved as `visual`),
 * - Priority weighting that surfaces advanced `depth: "full"` (v6 complete) specs first,
 * - Relevance-gated boost for user-owned custom specs (prevents cross-industry hijacking),
 * - Industry polarity safety gate (e.g. hospitality/cafe/gallery resists dark cyber templates),
 * - Structured plug-in `vectorScores` slot ready for future cloud vector integration with zero API churn.
 */

import {
  computeAestheticScoreBoost,
  countMatchedTaxonomyAxes,
  taxonomyToSearchTerms,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  DesignSystemAssetSummary,
  DesignSystemDepth,
  DesignSystemGranularity,
  DesignSystemPageArchetype,
} from "@designpod/canvas-contracts/design-system";
import type {
  DesignSystemColorHue,
  DesignSystemFontStyle,
  DesignSystemTone,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  classifyDesignSystemHue,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  isItemDarkTone,
  matchesDesignSystemFilters,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "../design-query-engine.js";
import { applyWebFineFiltersWithSoftFallback } from "../inspiration/web-grounding-core.js";
import { LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE } from "../web-design/l1-entry-router.js";
import { resolveDesignSystemDepth } from "./compiler.js";

export type L2OwnershipScope = "all" | "official" | "custom";

export interface L2DesignSystemSearchInput {
  readonly query?: string | undefined;
  readonly scope?: L2OwnershipScope | undefined;
  readonly granularity?: DesignSystemGranularity | "all" | undefined;
  readonly depth?: DesignSystemDepth | "all" | undefined;
  readonly tone?: DesignSystemTone | undefined;
  readonly colorHue?: DesignSystemColorHue | undefined;
  readonly domain?: string | undefined;
  readonly style?: string | undefined;
  readonly layout?: string | undefined;
  readonly fontStyle?: DesignSystemFontStyle | undefined;
  readonly pageType?: string | undefined;
  readonly pageArchetype?: DesignSystemPageArchetype | undefined;
  readonly sectionBlock?: string | undefined;
  readonly motionPrimitive?: string | undefined;
  readonly heroMedium?: string | undefined;
  readonly surfaceCraft?: string | undefined;
  readonly density?: string | undefined;
  readonly minScore?: number | undefined;
  /** Minimum pre-boost relevance score required when `query` is non-empty (prevents weak auto-matches). */
  readonly minRelevanceScore?: number | undefined;
  readonly limit?: number | undefined;
  readonly poolKey?: string | undefined;
  /** Optional deterministic seed for reproducible tests. */
  readonly seed?: number | undefined;
  readonly recordRecent?: boolean | undefined;
  /**
   * Future vector-retrieval plug-in slot (`id -> normalized similarity score in [0, 1]`).
   * Unused today while catalog size is served in <10ms by structured 8-dim retrieval;
   * enables zero-refactor cloud vector integration once catalog scales.
   */
  readonly vectorScores?: ReadonlyMap<string, number> | undefined;
}

export interface L2DesignSystemSearchResult {
  readonly total: number;
  readonly matched: number;
  readonly items: readonly DesignSystemAssetSummary[];
}

export const L2_DEPTH_FULL_QUERY_BOOST = 28;
export const L2_V6_VISUAL_QUERY_BOOST = 4;
export const L2_V4_LEGACY_QUERY_BOOST = 1;
export const L2_QUERY_MIN_RELEVANCE_SCORE = 12;
export const L2_PERSONAL_HIGH_MATCH_THRESHOLD = 12;
export const L2_PERSONAL_HIGH_MATCH_BOOST = 8;
export const L2_VECTOR_SCORE_WEIGHT = 18;

const LIGHT_POLARITY_DOMAIN_RE = LIGHT_POLARITY_HOSPITALITY_DOMAIN_RE;
const GENERIC_WEB_CARRIER_FILLER_RE =
  /(?:做一个|帮我做|设计一个|生成一个|打造一个|品牌官网|官方网站|官方站点|官网首页|品牌站|官网|网站|落地页|着陆页|独立站|页面|网页|\bwebsite\b|\blanding\s*page\b|\bhomepage\b|\bweb\s*page\b)/gi;

export function resolveSummaryDepth(summary: DesignSystemAssetSummary): DesignSystemDepth {
  if (summary.depth === "full" || summary.depth === "visual") {
    return summary.depth;
  }
  return resolveDesignSystemDepth({
    schemaVersion: summary.schemaVersion,
    explicitDepth: summary.depth,
  });
}

export function resolveSummaryGranularity(
  summary: DesignSystemAssetSummary,
): DesignSystemGranularity {
  return summary.granularity === "section" ? "section" : "site";
}

/**
 * Computes the priority boost for a candidate design system so advanced (`depth: "full"`)
 * specs naturally rank ahead of legacy/visual specs while personal custom specs only outrank
 * official specs when they pass the relevance threshold.
 */
export function computeDesignSystemPriorityBoost(input: {
  readonly item: DesignSystemAssetSummary;
  readonly relevanceScore: number;
  readonly hasQuery: boolean;
  readonly vectorScore?: number | undefined;
}): number {
  const { item, relevanceScore, hasQuery, vectorScore } = input;
  const depth = resolveSummaryDepth(item);
  let boost = 0;

  if (hasQuery) {
    const meetsRelevanceGate =
      relevanceScore >= L2_QUERY_MIN_RELEVANCE_SCORE ||
      (typeof vectorScore === "number" && Number.isFinite(vectorScore) && vectorScore >= 0.45);
    if (meetsRelevanceGate) {
      if (depth === "full") {
        // Strong proportional preference for full-depth v6 specs so shallow visual stubs
        // (e.g. off-domain visual cards) never outrank complete multi-act design systems.
        boost += Math.min(L2_DEPTH_FULL_QUERY_BOOST, relevanceScore * 0.48);
      } else if (item.schemaVersion === "7.0" || item.schemaVersion === "6.0") {
        boost += Math.min(L2_V6_VISUAL_QUERY_BOOST, relevanceScore * 0.12);
      } else if (item.schemaVersion === "4.0") {
        boost += L2_V4_LEGACY_QUERY_BOOST;
      }
    }
    if (!item.isPreset && relevanceScore >= L2_PERSONAL_HIGH_MATCH_THRESHOLD) {
      boost += L2_PERSONAL_HIGH_MATCH_BOOST;
    }
  } else {
    if (depth === "full") {
      boost += 28;
    } else if (item.schemaVersion === "7.0" || item.schemaVersion === "6.0") {
      boost += 10;
    } else if (item.schemaVersion === "4.0") {
      boost += 6;
    } else {
      boost += 4;
    }
  }

  if (typeof vectorScore === "number" && Number.isFinite(vectorScore) && vectorScore > 0) {
    boost += Math.min(1, vectorScore) * L2_VECTOR_SCORE_WEIGHT;
  }

  return boost;
}

interface PrebuiltL2SearchEntry {
  readonly fields: readonly {
    readonly text: string;
    readonly weight: number;
    readonly preLowered: true;
  }[];
  readonly isDark: boolean;
  readonly styleKey: string;
  readonly groupKey: string;
  readonly aestheticBoost: number;
}

const prebuiltL2SearchCache = new WeakMap<DesignSystemAssetSummary, PrebuiltL2SearchEntry>();

function getPrebuiltL2SearchEntry(item: DesignSystemAssetSummary): PrebuiltL2SearchEntry {
  const cached = prebuiltL2SearchCache.get(item);
  if (cached) return cached;

  const taxTerms = taxonomyToSearchTerms(item.taxonomy);
  const facetText = [
    ...(item.facets?.domain ?? []),
    ...(item.facets?.style ?? []),
    ...(item.facets?.layout ?? []),
    ...(item.facets?.mood ?? []),
    ...(item.facets?.pageType ?? []),
    ...taxTerms,
  ].join(" ");

  const v7FacetText = [
    item.pageArchetype ?? "",
    ...(item.sectionBlocks ?? []),
    ...(item.motionPrimitives ?? []),
    ...(item.interactionPatterns ?? []),
  ].join(" ");

  const rawFields: Array<{ readonly text: string; readonly weight: number }> = [
    { text: item.name, weight: 10 },
    ...(v7FacetText.trim() ? [{ text: v7FacetText, weight: 9 }] : []),
    {
      text: `${item.tags.join(" ")} ${(item.tagsEn ?? []).join(" ")} ${facetText}`,
      weight: 8,
    },
    {
      text: `${item.aestheticSummary ?? ""} ${item.taxonomy?.visualSummary ?? ""} ${item.description} ${item.descriptionEn ?? ""} ${item.materialArchetype}`,
      weight: 6,
    },
    { text: `${item.displayFont} ${item.bodyFont} ${item.liveUrl ?? ""}`, weight: 3 },
  ];
  const fields: Array<{
    readonly text: string;
    readonly weight: number;
    readonly preLowered: true;
  }> = [];
  for (const rf of rawFields) {
    const clean = rf.text.trim();
    if (clean.length > 0) {
      fields.push({ text: clean.toLowerCase(), weight: rf.weight, preLowered: true });
    }
  }

  const isDark = isItemDarkTone(item);
  const styleKey = item.taxonomy
    ? `${item.taxonomy.tone}:${item.taxonomy.layout}:${item.taxonomy.surfaceCraft}`
    : `${isDark ? "dark" : "light"}:${classifyDesignSystemHue(item)}`;
  const groupKey = item.name.split(/[·—–-]/)[0]?.trim() || item.id;
  const aestheticBoost = computeAestheticScoreBoost(item.taxonomy);

  const entry: PrebuiltL2SearchEntry = {
    fields,
    isDark,
    styleKey,
    groupKey,
    aestheticBoost,
  };
  prebuiltL2SearchCache.set(item, entry);
  return entry;
}

export function searchDesignSystemCatalog(
  allAssets: readonly DesignSystemAssetSummary[],
  input: L2DesignSystemSearchInput,
): L2DesignSystemSearchResult {
  const scope: L2OwnershipScope = input.scope ?? "all";
  const granularity = input.granularity ?? "site";
  const depthFilter = input.depth ?? "all";
  const limit = Math.max(1, Math.min(50, Math.round(input.limit ?? 20)));
  const query = (input.query ?? "").trim();

  const scopedAssets = allAssets.filter((item) => {
    if (scope === "official" && !item.isPreset) return false;
    if (scope === "custom" && item.isPreset) return false;
    if (granularity !== "all" && resolveSummaryGranularity(item) !== granularity) return false;
    if (depthFilter !== "all" && resolveSummaryDepth(item) !== depthFilter) return false;
    if (input.pageArchetype && item.pageArchetype && item.pageArchetype !== input.pageArchetype) {
      return false;
    }
    if (
      input.sectionBlock &&
      !(item.sectionBlocks ?? []).some((b) =>
        b.toLowerCase().includes(input.sectionBlock!.toLowerCase()),
      )
    ) {
      return false;
    }
    if (
      input.motionPrimitive &&
      !(item.motionPrimitives ?? []).some((m) =>
        m.toLowerCase().includes(input.motionPrimitive!.toLowerCase()),
      )
    ) {
      return false;
    }
    return true;
  });

  const hasStructuralFilters = Boolean(
    (input.tone && input.tone !== "all") ||
      input.colorHue ||
      input.domain ||
      input.style ||
      input.layout ||
      input.fontStyle,
  );
  const filters = {
    ...EMPTY_DESIGN_SYSTEM_FILTERS,
    tone: input.tone ?? "all",
    colorHue: input.colorHue ?? "",
    domain: input.domain ?? "",
    style: input.style ?? "",
    layout: input.layout ?? "",
    fontStyle: input.fontStyle ?? "",
  };

  const structurallyFiltered = hasStructuralFilters
    ? scopedAssets.filter((item) => matchesDesignSystemFilters(item, filters, ""))
    : scopedAssets;

  const fineFilterArgs = {
    pageType: input.pageType,
    heroMedium: input.heroMedium,
    surfaceCraft: input.surfaceCraft,
    layout: input.layout,
    fontStyle: input.fontStyle,
    density: input.density,
    minScore: input.minScore,
  };

  const poolKey = input.poolKey ?? `design-systems-${scope}-${granularity}`;
  const recordRecent = input.recordRecent ?? !process.env.VITEST;
  const seed = input.seed ?? (process.env.VITEST ? 1 : undefined);

  if (query) {
    const minRel = input.minRelevanceScore ?? 0;
    const strippedCarrierQuery =
      minRel > 0
        ? query.replace(GENERIC_WEB_CARRIER_FILLER_RE, " ").replace(/\s+/g, " ").trim()
        : query;
    const effectiveQuery = strippedCarrierQuery.length >= 2 ? strippedCarrierQuery : query;
    const expanded = tokenizeAndExpandDesignQuery(effectiveQuery);
    const softPreferLight =
      !expanded.wantsDark && !expanded.wantsLight && LIGHT_POLARITY_DOMAIN_RE.test(query);

    const scored: Array<{ readonly item: DesignSystemAssetSummary; readonly score: number }> = [];
    for (const item of structurallyFiltered) {
      const pre = getPrebuiltL2SearchEntry(item);
      const hit = scoreDesignCandidate(expanded, pre.fields);
      const axisHits = item.taxonomy ? countMatchedTaxonomyAxes(effectiveQuery, item.taxonomy) : 0;
      const vectorScore = input.vectorScores?.get(item.id);
      const relevanceScore = hit.score + axisHits * 6;
      const hasStrongVector = Boolean(vectorScore && vectorScore >= 0.45);
      if (relevanceScore <= 0 && !(vectorScore && vectorScore > 0)) continue;
      if (minRel > 0 && relevanceScore < minRel && !hasStrongVector) continue;

      let score =
        relevanceScore +
        pre.aestheticBoost +
        computeDesignSystemPriorityBoost({
          item,
          relevanceScore,
          hasQuery: true,
          vectorScore,
        });

      if (expanded.wantsDark) score += pre.isDark ? 6 : -4;
      if (expanded.wantsLight) score += !pre.isDark ? 6 : -4;
      if (softPreferLight) score += pre.isDark ? -10 : 3;
      if (item.coverImageUrl) score += 1.5;

      scored.push({ item, score });
    }
    scored.sort((a, b) => b.score - a.score);

    const fineRes = applyWebFineFiltersWithSoftFallback(
      scored.map((e) => e.item),
      fineFilterArgs,
    );
    const allowedIds = new Set(fineRes.items.map((i) => i.id));
    const fineScored = scored.filter((e) => allowedIds.has(e.item.id));

    const ranked = diversifyRankedCandidates(fineScored, {
      limit,
      getId: (entry) => entry.item.id,
      getScore: (entry) => entry.score,
      getGroupKey: (entry) => getPrebuiltL2SearchEntry(entry.item).groupKey,
      getStyleKey: (entry) => getPrebuiltL2SearchEntry(entry.item).styleKey,
      poolKey,
      recordRecent,
      ...(seed !== undefined ? { seed } : {}),
    }).map((entry) => entry.item);

    return {
      total: scopedAssets.length,
      matched: fineScored.length,
      items: ranked,
    };
  }

  const fineRes = applyWebFineFiltersWithSoftFallback(structurallyFiltered, fineFilterArgs);
  if (fineRes.items.length <= 1) {
    return {
      total: scopedAssets.length,
      matched: fineRes.items.length,
      items: fineRes.items.slice(0, limit),
    };
  }

  const pool = fineRes.items
    .map((item, idx) => {
      const pre = getPrebuiltL2SearchEntry(item);
      return {
        item,
        score:
          computeDesignSystemPriorityBoost({
            item,
            relevanceScore: 0,
            hasQuery: false,
            vectorScore: input.vectorScores?.get(item.id),
          }) +
          (item.coverImageUrl ? 3 : 0) +
          pre.aestheticBoost -
          idx * 0.005,
      };
    })
    .sort((a, b) => b.score - a.score);

  const ranked = diversifyRankedCandidates(pool, {
    limit,
    getId: (entry) => entry.item.id,
    getScore: (entry) => entry.score,
    getGroupKey: (entry) => getPrebuiltL2SearchEntry(entry.item).groupKey,
    getStyleKey: (entry) => getPrebuiltL2SearchEntry(entry.item).styleKey,
    poolKey,
    recordRecent,
    ...(seed !== undefined ? { seed } : {}),
  }).map((entry) => entry.item);

  return {
    total: scopedAssets.length,
    matched: fineRes.items.length,
    items: ranked,
  };
}

export interface SimilarDesignSystemsInput {
  readonly seedId: string;
  readonly limit?: number | undefined;
  /** Optional future vector similarity scores (`id -> normalized [0, 1]`). */
  readonly vectorScores?: ReadonlyMap<string, number> | undefined;
}

function normalizedSet(values: readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  if (!values) return out;
  for (const raw of values) {
    const clean = raw.trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

function countOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0;
  for (const v of a) {
    if (b.has(v)) count += 1;
  }
  return count;
}

function extractSeedHost(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Finds visually and structurally similar design systems for a given seed asset
 * using structured 8-dim taxonomy, polarity, palette hue, typography, tags, and
 * an optional plug-in `vectorScores` slot for future aesthetic embeddings.
 */
export function findSimilarDesignSystems(
  assets: readonly DesignSystemAssetSummary[],
  input: SimilarDesignSystemsInput,
): readonly DesignSystemAssetSummary[] {
  const limit = Math.max(1, Math.min(24, input.limit ?? 12));
  const seed = assets.find((a) => a.id === input.seedId);
  if (!seed) return [];

  const seedGranularity = resolveSummaryGranularity(seed);
  const seedDark = isItemDarkTone(seed);
  const seedTone = seed.taxonomy?.tone ?? (seedDark ? "dark" : "light");
  const seedHue = seed.taxonomy?.colorHue ?? classifyDesignSystemHue(seed);
  const seedStyles = normalizedSet([
    ...(seed.taxonomy?.style ?? []),
    ...(seed.facets?.style ?? []),
  ]);
  const seedDomains = normalizedSet([
    ...(seed.taxonomy?.domain ?? []),
    ...(seed.facets?.domain ?? []),
  ]);
  const seedTags = normalizedSet([...seed.tags, ...(seed.tagsEn ?? [])]);
  const seedFontStyle = seed.taxonomy?.fontStyle ?? "";
  const seedDisplayFont = (seed.displayFont || "").trim().toLowerCase();
  const seedLayout = seed.taxonomy?.layout ?? "";
  const seedCraft = seed.taxonomy?.surfaceCraft ?? "";
  const seedArchetype = (seed.materialArchetype || "").trim().toLowerCase();
  const seedHost = extractSeedHost(seed.liveUrl);

  const sameGranularityPool = assets.filter(
    (item) => item.id !== seed.id && resolveSummaryGranularity(item) === seedGranularity,
  );
  const candidates =
    sameGranularityPool.length >= 2
      ? sameGranularityPool
      : assets.filter((item) => item.id !== seed.id);

  const scored: Array<{ readonly item: DesignSystemAssetSummary; readonly score: number }> = [];

  for (const item of candidates) {
    const itemDark = isItemDarkTone(item);
    const itemTone = item.taxonomy?.tone ?? (itemDark ? "dark" : "light");
    const itemHue = item.taxonomy?.colorHue ?? classifyDesignSystemHue(item);
    const itemStyles = normalizedSet([
      ...(item.taxonomy?.style ?? []),
      ...(item.facets?.style ?? []),
    ]);
    const itemDomains = normalizedSet([
      ...(item.taxonomy?.domain ?? []),
      ...(item.facets?.domain ?? []),
    ]);
    const itemTags = normalizedSet([...item.tags, ...(item.tagsEn ?? [])]);

    let score = 0;

    // 1. Polarity / tone alignment (strongest first-impression axis)
    if (itemTone === seedTone) score += 14;
    else if (itemDark === seedDark) score += 8;
    else score -= 6;

    // 2. Style & aesthetic overlap
    const styleHits = countOverlap(seedStyles, itemStyles);
    score += Math.min(22, styleHits * 10);

    // 3. Color hue alignment
    if (seedHue && itemHue === seedHue) score += 8;

    // 4. Domain / industry alignment
    const domainHits = countOverlap(seedDomains, itemDomains);
    score += Math.min(14, domainHits * 7);

    // 5. Typography, surface craft, layout, density & archetype
    if (seedFontStyle && item.taxonomy?.fontStyle === seedFontStyle) score += 5;
    if (seedDisplayFont && (item.displayFont || "").trim().toLowerCase() === seedDisplayFont) {
      score += 4;
    }
    if (seedCraft && item.taxonomy?.surfaceCraft === seedCraft) score += 5;
    if (seedLayout && item.taxonomy?.layout === seedLayout) score += 4;
    if (item.density === seed.density) score += 2.5;
    if (seedArchetype && (item.materialArchetype || "").trim().toLowerCase() === seedArchetype) {
      score += 4;
    }

    // 6. Tag overlap
    const tagHits = countOverlap(seedTags, itemTags);
    score += Math.min(12, tagHits * 3);

    // 7. Quality & visual readiness preference
    if (resolveSummaryDepth(item) === "full") score += 4;
    if (item.coverImageUrl) score += 3;

    // 8. Avoid recommending the exact same site when browsing sibling sections
    const itemHost = extractSeedHost(item.liveUrl);
    if (seedHost && itemHost && itemHost === seedHost) {
      score -= 10;
    }

    // 9. Future aesthetic vector plug-in slot
    const vectorScore = input.vectorScores?.get(item.id);
    if (typeof vectorScore === "number" && Number.isFinite(vectorScore)) {
      score += Math.max(0, Math.min(1, vectorScore)) * 24;
    }

    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));

  // Deduplicate by live host so the similar grid shows visually diverse sites
  const seenHosts = new Set<string>();
  const picked: DesignSystemAssetSummary[] = [];
  for (const entry of scored) {
    const host = extractSeedHost(entry.item.liveUrl);
    if (host && seenHosts.has(host) && scored.length > limit * 2) continue;
    if (host) seenHosts.add(host);
    picked.push(entry.item);
    if (picked.length >= limit) break;
  }

  return picked;
}
