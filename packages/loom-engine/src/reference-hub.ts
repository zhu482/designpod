/**
 * Unified Reference Hub for ODB & Loom.
 *
 * Single source of truth coordinating Personal Asset Library recall and Public Inspiration
 * fallback across all visual generation modalities (poster, slides, dataviz, webpage).
 *
 * Core invariants:
 * 1. Explicit user/AI-selected references always win at the caller layer (L0).
 * 2. When auto-resolving references, `auto` (default) balances Personal Asset Library and Public
 *    Inspiration fairly (capping personal slots at half when maxTotal >= 2 so public benchmarks
 *    always compete side-by-side); `library_first` prioritizes personal assets when explicitly asked.
 *    Personal Asset Library FIRST, and only supplements remaining slots from Public Inspiration.
 * 3. `brand-logo` and `brand-document` assets are never misclassified as visual style references.
 * 4. Reuses `searchPersonalAssetsWithGraph` (including its `semanticScorer` hook) so future
 *    aesthetic vector models plug into this single module and benefit every modality at once.
 */

import type { LoomPersonalAsset, LoomPersonalAssetKind } from "@designpod/canvas-contracts/ipc";
import type { AssetRecallSemanticScorer } from "./personal-asset-recall.js";
import { searchPersonalAssetsWithGraph } from "./personal-asset-recall.js";
import type { LoomPersonalAssetStore } from "./personal-assets-store.js";

export type ReferenceStrategy =
  | "auto"
  | "library_first"
  | "library_only"
  | "inspiration_only"
  | "off";
export type ReferenceOrigin = "personal-library" | "public-inspiration";
export type ReferenceModality = "poster" | "slides" | "dataviz" | "webpage";
export type PersonalAssetUsageRole = "style-reference" | "subject-embed";

export const REFERENCE_STRATEGIES: readonly ReferenceStrategy[] = [
  "auto",
  "library_first",
  "library_only",
  "inspiration_only",
  "off",
];

export function parseReferenceStrategy(
  raw: unknown,
  fallback: ReferenceStrategy = "auto",
): ReferenceStrategy {
  if (typeof raw !== "string") return fallback;
  const clean = raw.trim().toLowerCase();
  if (
    clean === "auto" ||
    clean === "library_first" ||
    clean === "library_only" ||
    clean === "inspiration_only" ||
    clean === "off"
  ) {
    return clean;
  }
  return fallback;
}

export interface LayeredReferencePlan {
  readonly allowPersonal: boolean;
  readonly allowPublic: boolean;
  readonly personalCap: number;
  readonly publicNeeded: number;
}

/**
 * Pure deterministic quota planner shared by poster, webpage, and presentation pipelines.
 */
export function planLayeredReferenceCounts(
  strategy: ReferenceStrategy,
  maxTotal: number,
  personalCount = 0,
): LayeredReferencePlan {
  const safeMax = Math.max(0, Math.floor(maxTotal));
  const safePersonal = Math.max(0, Math.floor(personalCount));
  if (strategy === "off" || safeMax === 0) {
    return { allowPersonal: false, allowPublic: false, personalCap: 0, publicNeeded: 0 };
  }
  if (strategy === "library_only") {
    return { allowPersonal: true, allowPublic: false, personalCap: safeMax, publicNeeded: 0 };
  }
  if (strategy === "inspiration_only") {
    return { allowPersonal: false, allowPublic: true, personalCap: 0, publicNeeded: safeMax };
  }
  if (strategy === "auto") {
    // Balanced dynamic mode: cap personal refs at half the slots when maxTotal >= 2 so
    // fresh public inspiration always competes side-by-side without getting sliced off.
    const personalCap = safeMax >= 2 ? Math.floor(safeMax / 2) : safeMax;
    const effectivePersonal = Math.min(safePersonal, personalCap);
    const publicNeeded = Math.max(0, safeMax - effectivePersonal);
    return { allowPersonal: true, allowPublic: true, personalCap, publicNeeded };
  }
  return {
    allowPersonal: true,
    allowPublic: true,
    personalCap: safeMax,
    publicNeeded: Math.max(0, safeMax - safePersonal),
  };
}

const STYLE_REF_CUE_RE =
  /(?:参考|标杆|模板|灵感|样页|海报参考|视觉参考|风格参考|style[\s-]?ref|reference|benchmark|moodboard|inspiration)/i;
const LOGO_OR_DOC_NAME_RE =
  /(?:^|[\s_-])(?:logo|标志|商标|徽标|品牌手册|文档|prd|pdf|spec)(?:$|[\s_.-])/i;
const POSTER_VISUAL_CUE_RE =
  /(?:海报|poster|主视觉|key\s*visual|\bkv\b|封面|banner|宣传|广告|展板|易拉宝|活动|节气|中秋|新品|视觉)/i;
const SLIDE_CUE_RE =
  /(?:ppt|slides?|deck|演示|幻灯片|汇报|路演|样页|封面页|目录页|版式|presentation)/i;
const DATAVIZ_CUE_RE =
  /(?:图表|数据|可视化|折线|柱状|饼图|雷达|漏斗|仪表盘|看板|趋势|占比|chart|dataviz|graph|kpi|dashboard|metrics)/i;
const WEBPAGE_CUE_RE =
  /(?:网页|官网|落地页|首页|界面|应用|后台|工作台|控制台|网站|页面|ui|web|app|landing|saas|dashboard|portfolio)/i;

function isLogoOrDocumentAsset(asset: LoomPersonalAsset): boolean {
  const role = asset.taxonomy?.assetRole;
  if (role === "brand-logo" || role === "brand-document") return true;
  if (asset.kind === "text" || asset.kind === "script" || asset.kind === "file") return true;
  if (role === "style-reference-only") return false;
  return (
    LOGO_OR_DOC_NAME_RE.test(asset.name) &&
    !STYLE_REF_CUE_RE.test(`${asset.name} ${asset.usage ?? ""} ${asset.tags.join(" ")}`)
  );
}

/**
 * Classifies a Personal Library asset into either:
 * - `"style-reference"`: visual benchmark / template / saved deck or webpage / style-only reference;
 * - `"subject-embed"`: real product photo, logo, portrait, or brand document meant to be embedded.
 */
export function classifyPersonalAssetUsageRole(asset: LoomPersonalAsset): PersonalAssetUsageRole {
  if (asset.taxonomy?.assetRole === "style-reference-only") return "style-reference";
  if (
    asset.taxonomy?.slotFit === "not-for-embed" &&
    asset.taxonomy.assetRole !== "brand-document"
  ) {
    return "style-reference";
  }
  if (asset.kind === "slides" || asset.kind === "webpage") return "style-reference";
  if (isLogoOrDocumentAsset(asset)) return "subject-embed";
  const origin = asset.source?.origin;
  if (
    (origin === "inspiration" || origin === "canvas-output" || origin === "browser-capture") &&
    asset.taxonomy?.assetRole !== "real-product" &&
    asset.taxonomy?.assetRole !== "people-team"
  ) {
    return "style-reference";
  }
  if (asset.taxonomy?.assetRole === "scene-atmosphere") {
    return "style-reference";
  }
  const cueText = `${asset.name} ${asset.usage ?? ""} ${asset.description} ${asset.tags.join(" ")} ${(asset.aiTags ?? []).join(" ")}`;
  if (STYLE_REF_CUE_RE.test(cueText)) return "style-reference";
  return "subject-embed";
}

function desiredOrientationForAspectRatio(
  aspectRatio?: string,
): "portrait" | "landscape" | "square" | undefined {
  const clean = aspectRatio?.trim();
  if (!clean) return undefined;
  if (clean === "1:1") return "square";
  if (clean === "16:9" || clean === "21:9" || clean === "4:3" || clean === "3:2") {
    return "landscape";
  }
  if (clean === "3:4" || clean === "2:3" || clean === "9:16" || clean === "4:5") {
    return "portrait";
  }
  return undefined;
}

export interface PersonalStyleReferenceHit {
  readonly id: string;
  readonly assetId: string;
  readonly title: string;
  readonly origin: "personal-library";
  readonly source: "personal-library";
  readonly kind: LoomPersonalAssetKind;
  readonly score: number;
  readonly matchedBy: readonly string[];
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly readBytes: () => Buffer | null;
}

export interface RecallPersonalStyleReferencesInput {
  readonly store: LoomPersonalAssetStore | undefined;
  readonly modality: ReferenceModality;
  readonly query: string;
  readonly aspectRatio?: string | undefined;
  readonly maxRefs?: number | undefined;
  readonly strategy?: ReferenceStrategy | undefined;
  readonly semanticScorer?: AssetRecallSemanticScorer | undefined;
}

function assetCueBlob(asset: LoomPersonalAsset): string {
  return [
    asset.name,
    asset.description,
    asset.usage ?? "",
    asset.style ?? "",
    ...asset.tags,
    ...(asset.aiTags ?? []),
    asset.taxonomy?.visualSummary ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

function isEligibleForModality(
  asset: LoomPersonalAsset,
  modality: ReferenceModality,
  usageRole: PersonalAssetUsageRole,
): boolean {
  if (asset.deletedAt || asset.kind === "folder") return false;
  if (isLogoOrDocumentAsset(asset)) return false;

  const blob = assetCueBlob(asset);
  const name = asset.name || "";
  const isNamedPoster = POSTER_VISUAL_CUE_RE.test(name);
  const isNamedSlide = SLIDE_CUE_RE.test(name);
  const isNamedDataviz = DATAVIZ_CUE_RE.test(name);
  const isNamedWebpage = WEBPAGE_CUE_RE.test(name);

  if (modality === "poster") {
    if (asset.kind !== "image") return false;
    if (!isNamedPoster && (isNamedSlide || isNamedDataviz || isNamedWebpage)) return false;
    return usageRole === "style-reference" || POSTER_VISUAL_CUE_RE.test(blob);
  }
  if (modality === "slides") {
    if (asset.kind === "slides") return true;
    if (asset.kind !== "image") return false;
    if (!isNamedSlide && (isNamedDataviz || isNamedWebpage || isNamedPoster)) return false;
    if (SLIDE_CUE_RE.test(blob)) return true;
    return (
      usageRole === "style-reference" &&
      !POSTER_VISUAL_CUE_RE.test(blob) &&
      !DATAVIZ_CUE_RE.test(blob) &&
      !WEBPAGE_CUE_RE.test(blob)
    );
  }
  if (modality === "dataviz") {
    if (asset.kind !== "image") return false;
    return DATAVIZ_CUE_RE.test(blob);
  }
  if (modality === "webpage") {
    if (asset.kind === "webpage") return true;
    if (asset.kind !== "image") return false;
    if (!isNamedWebpage && (isNamedSlide || isNamedDataviz || isNamedPoster)) return false;
    if (WEBPAGE_CUE_RE.test(blob)) return true;
    return (
      usageRole === "style-reference" &&
      !POSTER_VISUAL_CUE_RE.test(blob) &&
      !SLIDE_CUE_RE.test(blob) &&
      !DATAVIZ_CUE_RE.test(blob)
    );
  }
  return false;
}

const MODALITY_GENERIC_NOISE_RE: Readonly<Record<ReferenceModality, RegExp>> = {
  poster:
    /(?:帮我|请你|请|给我|生成一[张幅个份]|做一[张幅个份]|设计一[张幅个份]|画一[张幅个份]|来一[张幅个份]|再生成|生成|设计|制作|海报|主视觉|宣传图|封面|banner|poster|key\s*visual|\bkv\b|的)/gi,
  slides:
    /(?:帮我|请你|请|给我|做一[份套个]|生成一[份套个]|制作一[份套个]|生成|设计|制作|ppt|slides?|deck|演示文稿|演示|幻灯片|的)/gi,
  dataviz:
    /(?:帮我|请你|请|给我|画一[张个]|做一[张个]|生成|设计|制作|图表|可视化|数据图|chart|dataviz|graph|的)/gi,
  webpage:
    /(?:帮我|请你|请|给我|做一[个套]|生成一[个套]|开发一[个套]|生成|设计|制作|网页|网站|官网|落地页|首页|页面|应用|web|page|landing|website|的)/gi,
};

/**
 * Strips generic modality/request filler words (like "生成一个", "海报", "PPT", "网页") so
 * personal library recall matches on actual subject/style/domain instead of cross-matching
 * every asset that merely shares the word "海报" or "PPT".
 */
function extractSpecificRecallQuery(rawQuery: string, modality: ReferenceModality): string {
  const clean = rawQuery.trim();
  if (!clean) return "";
  const stripped = clean
    .replace(MODALITY_GENERIC_NOISE_RE[modality], " ")
    .replace(/[\s,，。、；;：:！!？?（）()【】[\]]+/g, " ")
    .trim();
  return stripped;
}

/**
 * Recalls modality-matched style/layout references from the user's Personal Asset Library.
 * Enforces strict domain/modality guardrails so logos, documents, or unrelated photos never leak.
 */
function isUntaggedFreshUploadEligible(
  asset: LoomPersonalAsset,
  modality: ReferenceModality,
): boolean {
  if (asset.deletedAt || asset.kind === "folder") return false;
  if (isLogoOrDocumentAsset(asset)) return false;
  const hasAnyTag =
    asset.tags.length > 0 ||
    (asset.aiTags?.length ?? 0) > 0 ||
    asset.description.trim().length > 0 ||
    Boolean(asset.usage?.trim()) ||
    Boolean(asset.style?.trim());
  if (hasAnyTag) return false;
  if (modality === "slides" && asset.kind === "slides") return true;
  if (modality === "webpage" && asset.kind === "webpage") return true;
  if (asset.kind !== "image") return false;
  const name = asset.name || "";
  if (
    modality === "poster" &&
    (SLIDE_CUE_RE.test(name) || DATAVIZ_CUE_RE.test(name) || WEBPAGE_CUE_RE.test(name))
  ) {
    return false;
  }
  if (
    modality === "slides" &&
    (POSTER_VISUAL_CUE_RE.test(name) || DATAVIZ_CUE_RE.test(name) || WEBPAGE_CUE_RE.test(name))
  ) {
    return false;
  }
  if (
    modality === "webpage" &&
    (POSTER_VISUAL_CUE_RE.test(name) || SLIDE_CUE_RE.test(name) || DATAVIZ_CUE_RE.test(name))
  ) {
    return false;
  }
  return true;
}

export async function recallPersonalStyleReferences(
  input: RecallPersonalStyleReferencesInput,
): Promise<PersonalStyleReferenceHit[]> {
  const strategy = parseReferenceStrategy(input.strategy, "auto");
  const maxRefs = Math.max(0, Math.floor(input.maxRefs ?? 3));
  if (!input.store || maxRefs <= 0) return [];
  const plan = planLayeredReferenceCounts(strategy, maxRefs, 0);
  if (!plan.allowPersonal) return [];

  let allAssets: LoomPersonalAsset[];
  try {
    allAssets = input.store.list();
  } catch {
    return [];
  }
  if (allAssets.length === 0) return [];

  const assetById = new Map<string, LoomPersonalAsset>();
  const eligibleAssets: LoomPersonalAsset[] = [];
  const untaggedFallbackAssets: LoomPersonalAsset[] = [];
  let taggedEligibleCount = 0;
  for (const asset of allAssets) {
    const usageRole = classifyPersonalAssetUsageRole(asset);
    const isUntagged = isUntaggedFreshUploadEligible(asset, input.modality);
    if (isEligibleForModality(asset, input.modality, usageRole)) {
      assetById.set(asset.id, asset);
      eligibleAssets.push(asset);
      if (!isUntagged) {
        taggedEligibleCount += 1;
      } else if (strategy === "library_first" || strategy === "library_only") {
        untaggedFallbackAssets.push(asset);
      }
    } else if ((strategy === "library_first" || strategy === "library_only") && isUntagged) {
      assetById.set(asset.id, asset);
      untaggedFallbackAssets.push(asset);
    }
  }
  if (eligibleAssets.length === 0 && untaggedFallbackAssets.length === 0) return [];

  const graphLinks =
    typeof input.store.listGraphLinks === "function" ? input.store.listGraphLinks() : [];
  const useCounts =
    typeof input.store.listUseCountsForAgent === "function"
      ? input.store.listUseCountsForAgent()
      : undefined;

  const specificQuery = extractSpecificRecallQuery(input.query, input.modality);
  const recallRes =
    specificQuery.length > 0 || input.semanticScorer
      ? await searchPersonalAssetsWithGraph(
          eligibleAssets,
          {
            query: specificQuery || input.query.trim(),
            limit: Math.min(20, Math.max(maxRefs * 4, 12)),
            includeLineage: true,
          },
          {
            graphLinks,
            useCounts,
            ...(input.semanticScorer ? { semanticScorer: input.semanticScorer } : {}),
          },
        )
      : { hits: [] };

  // Under `library_only`, if keyword query matched nothing directly, browse the user's explicit
  // modality-matched style references/favorites so `library_only` still honors saved benchmarks.
  let baseHits = recallRes.hits;
  let browsedFallback = false;
  if (baseHits.length === 0 && strategy === "library_only") {
    const explicitRefs = eligibleAssets.filter(
      (a) => classifyPersonalAssetUsageRole(a) === "style-reference" || a.favorite,
    );
    if (explicitRefs.length > 0) {
      const browseRes = await searchPersonalAssetsWithGraph(explicitRefs, {
        query: "",
        limit: Math.min(20, maxRefs * 2),
        includeLineage: false,
      });
      baseHits = browseRes.hits;
      browsedFallback = true;
    }
  }
  if (baseHits.length === 0 && untaggedFallbackAssets.length === 0) return [];

  const desiredOrientation = desiredOrientationForAspectRatio(input.aspectRatio);
  const minScore = strategy === "library_only" ? 6 : 10;
  const store = input.store;

  const ranked: PersonalStyleReferenceHit[] = [];
  const pickedIds = new Set<string>();
  for (const hit of baseHits) {
    const asset = assetById.get(hit.assetId);
    if (!asset) continue;
    const usageRole = classifyPersonalAssetUsageRole(asset);
    let finalScore = browsedFallback ? 8 : hit.score;
    if (usageRole === "style-reference") finalScore += 6;
    if (asset.favorite) finalScore += 3;
    if (typeof asset.rating === "number" && asset.rating >= 4) finalScore += 2;
    if (desiredOrientation && asset.taxonomy?.orientation === desiredOrientation) {
      finalScore += 4;
    }
    if (finalScore < minScore) continue;

    pickedIds.add(asset.id);
    ranked.push({
      id: `personal-asset:${asset.id}`,
      assetId: asset.id,
      title: asset.name || "个人资产参考",
      origin: "personal-library",
      source: "personal-library",
      kind: asset.kind,
      score: finalScore,
      matchedBy: hit.matchedBy,
      ...(asset.style ? { style: asset.style } : {}),
      ...(asset.usage ? { usage: asset.usage } : {}),
      readBytes: () => {
        try {
          const payload = store.content(asset.id);
          return payload.bytes && payload.bytes.byteLength > 0 ? Buffer.from(payload.bytes) : null;
        } catch {
          return null;
        }
      },
    });
  }

  // Safe untagged upload fallback:
  // - Under `library_only`: always backfill remaining slots with untagged fresh uploads.
  // - Under `library_first`: surface untagged uploads when the user has no tagged style refs yet
  //   for this modality (so freshly uploaded screenshots never vanish silently on day one).
  const allowUntaggedFallback =
    strategy === "library_only" || (strategy === "library_first" && taggedEligibleCount === 0);
  if (ranked.length < maxRefs && untaggedFallbackAssets.length > 0 && allowUntaggedFallback) {
    const sortedUntagged = [...untaggedFallbackAssets]
      .filter((a) => !pickedIds.has(a.id))
      .sort((a, b) => {
        const oriA = desiredOrientation && a.taxonomy?.orientation === desiredOrientation ? 1 : 0;
        const oriB = desiredOrientation && b.taxonomy?.orientation === desiredOrientation ? 1 : 0;
        if (oriB !== oriA) return oriB - oriA;
        const favA = a.favorite ? 1 : 0;
        const favB = b.favorite ? 1 : 0;
        if (favB !== favA) return favB - favA;
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      });
    for (const asset of sortedUntagged) {
      if (ranked.length >= maxRefs) break;
      let fallbackScore = 7;
      if (asset.favorite) fallbackScore += 3;
      if (desiredOrientation && asset.taxonomy?.orientation === desiredOrientation) {
        fallbackScore += 4;
      }
      ranked.push({
        id: `personal-asset:${asset.id}`,
        assetId: asset.id,
        title: asset.name || "个人资产参考",
        origin: "personal-library",
        source: "personal-library",
        kind: asset.kind,
        score: fallbackScore,
        matchedBy: ["untagged-recent-fallback"],
        readBytes: () => {
          try {
            const payload = store.content(asset.id);
            return payload.bytes && payload.bytes.byteLength > 0
              ? Buffer.from(payload.bytes)
              : null;
          } catch {
            return null;
          }
        },
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, maxRefs);
}
