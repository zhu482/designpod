import type { AgentInputImage } from "@designpod/adapter-kit";
import type { VisualSubjectMode } from "@designpod/canvas-contracts/inspiration";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { ReferenceSearchLaneSpec } from "@designpod/studio-engine/inspiration/visual-reference-lanes";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  parseReferenceStrategy,
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "@designpod/studio-engine/reference-hub";
import type { OverlayOptions } from "sharp";
import sharp from "sharp";
import type { PosterStyleRole } from "./poster-inputs.js";

/**
 * Clean Phase-B Visual Reference Resolver:
 * 1. Under `auto` (default), balances Personal Asset Library (capped at half the slots) with
 *    cloud `ai_reference` candidates so both compete side-by-side; `library_first` / `library_only`
 *    prioritize personal refs when explicitly requested.
 *    pure-aesthetic `ai_reference` engine up to `maxRefs` (default 6).
 * 2. Composites the 6 candidates into ONE numbered 2×3 contact sheet (`1..6`) so the director
 *    LLM visually compares all 6 in a single image token budget.
 * 3. Fetches full Step-2 payload (`GET /v1/items/{id}/payload` -> `dnaZh`, `rawObject`, palette,
 *    and DPO pick telemetry) + hi-res image ONLY for the single chosen winner.
 */

export type PosterGalleryAspect = "竖图" | "横图" | "方图";

export type VisualAestheticDomain =
  | "editorial_poster"
  | "object_space"
  | "portrait_char"
  | "illus_graphic";

export type VisualAestheticCategory =
  | "cultural_poster"
  | "commercial_poster"
  | "media_cover"
  | "typography_art"
  | "product_still"
  | "packaging"
  | "scene_space"
  | "portrait_fashion"
  | "character_ip"
  | "illustration_art"
  | "brand_vi_logo"
  | "elements_bg";

export type VisualDensity = "minimal" | "moderate" | "rich";
export type VisualMedium = "摄影" | "3D渲染" | "平面排版" | "插画绘画" | "综合媒介" | "超现实数字";
export type VisualHue = "neutral" | "red" | "orange" | "yellow" | "green" | "blue" | "purple";
export type VisualSkeleton =
  | "symmetrical"
  | "centered"
  | "asymmetrical"
  | "grid"
  | "framed"
  | "fullbleed"
  | "collage";

const CANONICAL_VISUAL_CATEGORIES: ReadonlySet<VisualAestheticCategory> = new Set([
  "cultural_poster",
  "commercial_poster",
  "media_cover",
  "typography_art",
  "product_still",
  "packaging",
  "scene_space",
  "portrait_fashion",
  "character_ip",
  "illustration_art",
  "brand_vi_logo",
  "elements_bg",
]);

const LEGACY_CATEGORY_ALIASES: Readonly<Record<string, VisualAestheticCategory>> = {
  art_illustration: "illustration_art",
  logo_vi: "brand_vi_logo",
  element_texture: "elements_bg",
  商业海报: "commercial_poster",
  文化海报: "cultural_poster",
  媒体封面: "media_cover",
  字效字体: "typography_art",
  产品静物: "product_still",
  包装设计: "packaging",
  场景·空间: "scene_space",
  场景空间: "scene_space",
  人像·时尚: "portrait_fashion",
  人像时尚: "portrait_fashion",
  角色·IP: "character_ip",
  艺术插画: "illustration_art",
  Logo·VI: "brand_vi_logo",
  元素纹理: "elements_bg",
};

/** Normalizes any canonical or legacy category slug/label into the cloud DB's exact category slug. */
export function normalizeVisualCategory(raw?: string | null): VisualAestheticCategory | undefined {
  const clean = raw?.trim();
  if (!clean || clean === "any" || clean === "all") return undefined;
  if (CANONICAL_VISUAL_CATEGORIES.has(clean as VisualAestheticCategory)) {
    return clean as VisualAestheticCategory;
  }
  return LEGACY_CATEGORY_ALIASES[clean];
}

export type PosterRefArchetype =
  | "object-hero"
  | "typography-editorial"
  | "cinematic-scene"
  | "concept-art";

export interface PosterReference {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly origin?: ReferenceOrigin | undefined;
  readonly image: AgentInputImage;
  readonly directionIdea?: string | undefined;
  readonly role?: PosterStyleRole | undefined;
  readonly path?: string | undefined;
  /** 1-based attachment position for an explicit user selection. */
  readonly position?: number | undefined;
  /** Candidate URL used as a fallback when the detail payload has no original image. */
  readonly imageUrl?: string | undefined;
  readonly fallbackUrl?: string | undefined;
  /** Server-issued searchId & 1-based rank position for clean Step-2 payload + DPO telemetry. */
  readonly searchId?: string | undefined;
  readonly rankPos?: number | undefined;
  readonly domain?: string | undefined;
  readonly tone?: string | undefined;
  readonly style?: string | undefined;
  readonly density?: string | undefined;
  readonly vecScore?: number | undefined;
  readonly summary?: string | undefined;
  readonly paletteSummary?: string | undefined;
  /** Populated only for chosen references (via Step-2 `/v1/items/{id}/payload`). */
  readonly dnaZh?: string | undefined;
  readonly rawObject?: string | undefined;
  readonly skeletonRaw?: string | undefined;
}

export interface SearchPosterReferencesInput {
  readonly inspirationService: LoomInspirationService | undefined;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly aspectRatio: string;
  readonly userPrompt?: string | undefined;
  /** Pure aesthetic description produced by Beat-1 Creative Spark (composition/lighting/mood). */
  readonly aestheticQuery?: string | undefined;
  /** Canonical 4-domain aesthetic lock from Beat-1 Creative Spark. */
  readonly domain?: VisualAestheticDomain | undefined;
  /** Optional fine-grained category slug (e.g. `character_ip`, `product_still`) tried before relaxing to domain. */
  readonly category?: VisualAestheticCategory | undefined;
  /** Optional target visual density ("minimal" | "moderate" | "rich"). */
  readonly density?: VisualDensity | undefined;
  /** Optional explicit visual medium ("摄影" | "3D渲染" | ...). */
  readonly medium?: VisualMedium | undefined;
  /** Optional tone lock ("light" | "dark") from Beat-1 Creative Spark. */
  readonly tone?: "light" | "dark" | undefined;
  /** Optional dominant color hue ("red" | "orange" | ...). */
  readonly hue?: VisualHue | undefined;
  /** Optional composition skeleton. */
  readonly skeleton?: VisualSkeleton | undefined;
  /** Optional text presence preference ("yes" | "no"). */
  readonly hasText?: "all" | "yes" | "no" | undefined;
  /** Optional anti-aesthetic exclusion query subtracted in vector space. */
  readonly negQuery?: string | undefined;
  /** Optional subject-mode bucket filter (`no_human` | `object` | `graphic` | `human`). */
  readonly subjectMode?: VisualSubjectMode | undefined;
  /** Optional 3-lane orthogonal search specs (`object` + `graphic` + `contrast`) run in parallel for 3×2 recall. */
  readonly referenceLanes?: readonly ReferenceSearchLaneSpec[] | undefined;
  /** Concrete subject nouns to exclude from reference candidates (anti-copy). */
  readonly excludeWords?: readonly string[] | undefined;
  readonly archetype?: PosterRefArchetype | undefined;
  readonly maxRefs?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly rng?: (() => number) | undefined;
}

export function aspectBucketForRatio(aspectRatio: string): PosterGalleryAspect {
  if (aspectRatio === "1:1") return "方图";
  if (
    aspectRatio === "16:9" ||
    aspectRatio === "21:9" ||
    aspectRatio === "4:3" ||
    aspectRatio === "3:2"
  ) {
    return "横图";
  }
  return "竖图";
}

const FALLBACK_ANTI_COPY_TERMS: readonly string[] = [
  "月饼",
  "粽子",
  "咖啡",
  "拿铁",
  "美式",
  "抹茶",
  "奶茶",
  "茶叶",
  "茶罐",
  "耳机",
  "音箱",
  "音响",
  "手表",
  "腕表",
  "香水",
  "口红",
  "面霜",
  "精华",
  "护肤",
  "蛋糕",
  "面包",
  "拉面",
  "火锅",
  "汉堡",
  "啤酒",
  "红酒",
  "白酒",
  "手机",
  "相机",
  "汽车",
  "跑鞋",
  "球鞋",
  "眼镜",
];

/** Fallback noun extractor used only when Creative Spark did not provide `excludeWords`. */
export function extractAntiCopyExcludeWords(userPrompt: string): string[] {
  const clean = userPrompt.trim();
  if (!clean) return [];
  const found: string[] = [];
  for (const term of FALLBACK_ANTI_COPY_TERMS) {
    if (clean.includes(term)) found.push(term);
    if (found.length >= 6) break;
  }
  return found;
}

const DOWNLOAD_TIMEOUT_MS = 4_500;

export async function normalizeImageBuffer(
  buf: Buffer,
  name: string,
  maxEdge: number,
  quality: number,
): Promise<AgentInputImage | null> {
  try {
    const out = await sharp(buf)
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    return { name, mimeType: "image/jpeg", data: out };
  } catch {
    return null;
  }
}

/**
 * Starts every download at once and returns as soon as `want` succeed (or all settle), preserving
 * candidate rank order so top aesthetic matches stay at slot #1..#6.
 */
export async function collectFirstReferences<C>(
  candidates: readonly C[],
  want: number,
  load: (candidate: C, index: number) => Promise<PosterReference | null>,
  perItemTimeoutMs = DOWNLOAD_TIMEOUT_MS,
): Promise<PosterReference[]> {
  if (candidates.length === 0 || want <= 0) return [];
  return new Promise<PosterReference[]>((resolveAll) => {
    const slots: Array<PosterReference | null> = Array.from(
      { length: candidates.length },
      () => null,
    );
    let succeeded = 0;
    let pending = candidates.length;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolveAll(slots.filter((r): r is PosterReference => r !== null).slice(0, want));
    };
    candidates.forEach((candidate, idx) => {
      let timeout: ReturnType<typeof setTimeout>;
      const timer = new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), perItemTimeoutMs);
      });
      Promise.race([load(candidate, idx), timer])
        .then((ref) => {
          if (ref && !done) {
            slots[idx] = ref;
            succeeded += 1;
          }
        })
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(timeout);
          pending -= 1;
          if (succeeded >= want || pending === 0) finish();
        });
    });
  });
}

function resolveDefaultDomain(input: SearchPosterReferencesInput): VisualAestheticDomain {
  if (input.domain) return input.domain;
  const text = (input.userPrompt ?? "").trim();
  if (/(?:人像|模特|时尚大片|写真|盲盒|潮玩|ip|吉祥物|角色|公仔|手办|虚拟人)/i.test(text)) {
    return "portrait_char";
  }
  if (/(?:静物|产品图|产品摄影|包装|礼盒|瓶身|铝罐|空间|建筑|室内|展厅|场景)/i.test(text)) {
    return /(?:海报|poster|封面|banner|\bkv\b|主视觉)/i.test(text)
      ? "editorial_poster"
      : "object_space";
  }
  if (/(?:插画|版画|水墨|岩彩|logo|品牌\s*vi|3d\s*图标|图标|背景纹理|纹理|抽象背景)/i.test(text)) {
    return "illus_graphic";
  }
  if (input.archetype === "concept-art") return "illus_graphic";
  if (input.archetype === "object-hero" && !/(?:海报|poster|封面|banner|\bkv\b)/i.test(text)) {
    return "object_space";
  }
  return "editorial_poster";
}

function resolveDefaultCategory(
  input: SearchPosterReferencesInput,
  domain: VisualAestheticDomain,
): VisualAestheticCategory | undefined {
  const normalized = normalizeVisualCategory(input.category);
  if (normalized) return normalized;
  const text = (input.userPrompt ?? "").trim();
  if (domain === "portrait_char") {
    if (
      /(?:盲盒|潮玩|手办|公仔|吉祥物|ip\s*(?:形象|角色|公仔)|卡通角色|虚拟形象|vinyl\s*toy|figurine)/i.test(
        text,
      )
    ) {
      return "character_ip";
    }
    if (/(?:人像|模特|时尚大片|写真|肖像)/i.test(text)) {
      return "portrait_fashion";
    }
  }
  if (domain === "object_space") {
    if (/(?:包装|礼盒|瓶身设计|外盒|包装盒)/i.test(text)) return "packaging";
    if (/(?:建筑|室内|展厅|空间|咖啡馆|餐厅|酒店|场景)/i.test(text)) return "scene_space";
    if (/(?:静物|产品图|产品摄影|单品|棚拍)/i.test(text)) return "product_still";
  }
  if (domain === "editorial_poster") {
    if (/(?:字效|艺术字|创意字体|字体海报)/i.test(text)) return "typography_art";
    if (/(?:封面|杂志|专辑|书封)/i.test(text)) return "media_cover";
    if (
      /(?:大促|促销|双11|双十一|618|年货节|狂欢|满减|立减|半价|买一送一|第二[杯件份]|买赠|立省|特惠|秒杀|折扣|早鸟|拼单|尝鲜|上新|新品|限定|商业海报|运营海报|活动海报|电商海报|营销海报|首图|主图)/i.test(
        text,
      )
    ) {
      return "commercial_poster";
    }
    if (/(?:展览|艺术展|双年展|音乐节|演出|电影节|话剧|美术馆|招贴)/i.test(text)) {
      return "cultural_poster";
    }
  }
  if (domain === "illus_graphic") {
    if (/(?:logo|品牌\s*vi|标志)/i.test(text)) return "brand_vi_logo";
    if (/(?:3d\s*图标|立体图标|背景纹理|纹理图|抽象背景|肌理底图)/i.test(text)) {
      return "elements_bg";
    }
    if (/(?:插画|绘本|版画|水墨|原画)/i.test(text)) return "illustration_art";
  }
  return undefined;
}

function formatPaletteSummary(
  palette: ReadonlyArray<{ readonly hex: string; readonly pct?: number | undefined }> | undefined,
): string | undefined {
  if (!palette || palette.length === 0) return undefined;
  return palette
    .slice(0, 4)
    .map((p) => (typeof p.pct === "number" ? `${p.hex}(${Math.round(p.pct)}%)` : p.hex))
    .join(" ");
}

/**
 * Retrieves up to `maxRefs` (default 6) pure-aesthetic reference candidates:
 * - Under `auto` (default), personal refs take at most `personalCap` (half) slots while cloud
 *   `ai_reference` fills the rest so fresh inspiration always competes side-by-side.
 */
export async function searchPosterReferences(
  input: SearchPosterReferencesInput,
): Promise<PosterReference[]> {
  const service = input.inspirationService;
  const maxRefs = input.maxRefs ?? 6;
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  const initialPlan = planLayeredReferenceCounts(strategy, maxRefs, 0);
  if (maxRefs <= 0 || (!initialPlan.allowPersonal && !initialPlan.allowPublic)) return [];
  if (!input.personalAssetStore && !service) return [];

  const aspect = aspectBucketForRatio(input.aspectRatio);
  const isScarceAspect = aspect === "横图" || aspect === "方图";
  const userPrompt = input.userPrompt ?? "";
  const queryText = (
    input.aestheticQuery?.trim() ||
    userPrompt.trim() ||
    "当代商业与视觉设计"
  ).slice(0, 280);
  const domain = resolveDefaultDomain(input);
  const category = resolveDefaultCategory(input, domain);
  const density = input.density;
  const medium = input.medium;
  const hue = input.hue;
  const skeleton = input.skeleton;
  const hasText = input.hasText;
  const negQuery = input.negQuery?.trim() || undefined;
  const subjectMode = input.subjectMode;
  const referenceLanes =
    input.referenceLanes && input.referenceLanes.length >= 2
      ? input.referenceLanes.slice(0, 3)
      : undefined;
  const excludeWords =
    input.excludeWords && input.excludeWords.length > 0
      ? [...new Set(input.excludeWords.map((w) => w.trim()).filter(Boolean))].slice(0, 6)
      : extractAntiCopyExcludeWords(userPrompt);

  const run = async (): Promise<PosterReference[]> => {
    // Layer 1: Personal Asset Library (capped by `personalCap` so `auto` never crowds out public refs).
    const personalRefs: PosterReference[] = [];
    if (initialPlan.allowPersonal && initialPlan.personalCap > 0 && input.personalAssetStore) {
      try {
        const personalHits = await recallPersonalStyleReferences({
          store: input.personalAssetStore,
          modality: "poster",
          query: userPrompt || queryText,
          aspectRatio: input.aspectRatio,
          maxRefs: initialPlan.personalCap,
          strategy,
        });
        for (const hit of personalHits) {
          if (personalRefs.length >= initialPlan.personalCap) break;
          const rawBytes = hit.readBytes();
          if (!rawBytes) continue;
          const image = await normalizeImageBuffer(
            rawBytes,
            `visual-personal-${hit.assetId}.jpg`,
            1024,
            85,
          );
          if (!image) continue;
          personalRefs.push({
            id: hit.id,
            title: hit.title,
            source: "personal-library",
            origin: "personal-library",
            image,
          });
        }
      } catch {
        // Non-blocking: fall through cleanly to public cloud search.
      }
    }

    // Layer 2: Cloud pure-aesthetic search fills remaining quota.
    const { allowPublic, publicNeeded } = planLayeredReferenceCounts(
      strategy,
      maxRefs,
      personalRefs.length,
    );
    if (!allowPublic || publicNeeded <= 0 || !service) {
      return personalRefs.slice(0, maxRefs);
    }

    interface CandidateMeta {
      readonly id: string;
      readonly title: string;
      readonly source: string;
      readonly url: string;
      readonly fallbackUrl?: string;
      readonly searchId?: string;
      readonly rankPos: number;
      readonly directionIdea?: string | undefined;
      readonly domain?: string;
      readonly tone?: string;
      readonly style?: string;
      readonly density?: string;
      readonly vecScore?: number;
      readonly summary?: string;
      readonly paletteSummary?: string;
    }

    const pool = new Map<string, CandidateMeta>();
    const toMeta = (
      item: {
        id: string;
        source: string;
        url: string;
        title: string | null;
        thumbnailUrl: string | null;
        domain?: string | undefined;
        tone?: string | undefined;
        style?: string | undefined;
        density?: string | undefined;
        vecScore?: number | undefined;
        prompt?: string | null | undefined;
        dnaZh?: string | undefined;
        palette?:
          | ReadonlyArray<{ readonly hex: string; readonly pct?: number | undefined }>
          | undefined;
      },
      idx: number,
      searchId?: string,
    ): CandidateMeta | null => {
      const url = item.thumbnailUrl || item.url;
      if (!url) return null;
      return {
        id: item.id,
        title: item.title || "视觉参考",
        source: item.source || "odb-curated",
        url,
        ...(item.url && item.url !== url ? { fallbackUrl: item.url } : {}),
        ...(searchId ? { searchId } : {}),
        rankPos: idx + 1,
        ...(item.domain ? { domain: item.domain } : {}),
        ...(item.tone ? { tone: item.tone } : {}),
        ...(item.style ? { style: item.style } : {}),
        ...(item.density ? { density: item.density } : {}),
        ...(typeof item.vecScore === "number" ? { vecScore: item.vecScore } : {}),
        ...(item.dnaZh || item.prompt
          ? { summary: (item.dnaZh || item.prompt || "").slice(0, 90) }
          : {}),
        ...(formatPaletteSummary(item.palette)
          ? { paletteSummary: formatPaletteSummary(item.palette) }
          : {}),
      };
    };
    const addItems = (
      items: readonly Parameters<typeof toMeta>[0][],
      searchId?: string,
      prepend = false,
    ) => {
      if (prepend) {
        const fresh: CandidateMeta[] = [];
        items.forEach((item, idx) => {
          const meta = toMeta(item, idx, searchId);
          if (meta && !pool.has(meta.id)) fresh.push(meta);
        });
        if (fresh.length > 0) {
          const prev = [...pool.entries()];
          pool.clear();
          for (const m of fresh) pool.set(m.id, m);
          for (const [k, v] of prev) if (!pool.has(k)) pool.set(k, v);
        }
        return;
      }
      items.forEach((item, idx) => {
        if (pool.has(item.id)) return;
        const meta = toMeta(item, idx, searchId);
        if (meta) pool.set(meta.id, meta);
      });
    };

    const recentExcludeIds =
      !process.env.VITEST && typeof service.getRecentVisualPicks === "function"
        ? service.getRecentVisualPicks(100)
        : [];
    const recentExcludeSet = new Set(recentExcludeIds);
    const liveRng = input.rng ?? (process.env.VITEST ? undefined : Math.random);
    const baseSeed = liveRng ? Math.floor(liveRng() * 0x7ffffffe) + 1 : undefined;
    const searchDiversify = 0.38;

    // Multi-lane orthogonal parallel search (`object` + `graphic` + `contrast` -> 3×2 = 6 diverse high-craft refs).
    if (referenceLanes && publicNeeded >= 2) {
      const laneCount = referenceLanes.length;
      const baseQuota = Math.floor(publicNeeded / laneCount);
      const remainder = publicNeeded % laneCount;
      const laneQuotas = referenceLanes.map((_, idx) => baseQuota + (idx < remainder ? 1 : 0));

      const laneResults = await Promise.all(
        referenceLanes.map(async (lane, idx) => {
          const laneCategory =
            lane.category !== undefined ? normalizeVisualCategory(lane.category) : category;
          try {
            const res = await service.searchGallery({
              mode: "ai_reference",
              q: lane.query,
              ...(lane.negQuery ? { negQuery: lane.negQuery } : negQuery ? { negQuery } : {}),
              domain,
              ...(laneCategory ? { purpose: laneCategory } : {}),
              subjectMode: lane.subjectMode,
              aspect,
              ...(lane.tone ? { tone: lane.tone } : {}),
              ...(lane.hue ? { hue: lane.hue } : {}),
              ...(lane.density ? { density: lane.density } : {}),
              ...(hasText ? { hasText } : {}),
              ...(excludeWords.length > 0 ? { excludeWords } : {}),
              ...(recentExcludeIds.length > 0 ? { excludeIds: recentExcludeIds } : {}),
              diversify: searchDiversify,
              ...(baseSeed !== undefined ? { seed: baseSeed + idx * 7919 } : {}),
              limit: Math.max((laneQuotas[idx] ?? 2) * 4, 10),
            });
            return { items: res.items, searchId: res.searchId };
          } catch {
            return { items: [] as readonly Parameters<typeof toMeta>[0][], searchId: undefined };
          }
        }),
      );

      // Phase A: Take each lane's quota cleanly with strict global cross-lane ID dedup, preferring non-cooldown items.
      const overflow: CandidateMeta[] = [];
      laneResults.forEach((lr, laneIdx) => {
        const quota = laneQuotas[laneIdx] ?? 2;
        let taken = 0;
        const orderedLaneItems =
          recentExcludeSet.size > 0
            ? [
                ...lr.items.filter((it) => !recentExcludeSet.has(it.id)),
                ...lr.items.filter((it) => recentExcludeSet.has(it.id)),
              ]
            : lr.items;
        orderedLaneItems.forEach((item, rankIdx) => {
          const metadata = toMeta(item, rankIdx, lr.searchId);
          const meta = metadata && { ...metadata, directionIdea: referenceLanes[laneIdx]?.idea };
          if (!meta || pool.has(meta.id)) return;
          if (taken < quota) {
            pool.set(meta.id, meta);
            taken += 1;
          } else {
            overflow.push(meta);
          }
        });
      });

      // Phase B: Backfill any shortfall from overflow candidates before falling back to relaxed search.
      for (const meta of overflow) {
        if (pool.size >= publicNeeded + 3) break;
        if (!pool.has(meta.id)) pool.set(meta.id, meta);
      }
    } else {
      // Single-lane Pass 1: Full visual coordinates (domain + category + density + medium + tone + hue + skeleton + aspect + subjectMode + negQuery + anti-copy)
      let pass1Items: readonly Parameters<typeof toMeta>[0][] = [];
      try {
        const primary = await service.searchGallery({
          mode: "ai_reference",
          q: queryText,
          ...(negQuery ? { negQuery } : {}),
          domain,
          ...(category ? { purpose: category } : {}),
          ...(subjectMode && subjectMode !== "all" ? { subjectMode } : {}),
          ...(density ? { density } : {}),
          ...(medium ? { style: medium } : {}),
          aspect,
          ...(input.tone ? { tone: input.tone } : {}),
          ...(hue ? { hue } : {}),
          ...(skeleton ? { skeleton } : {}),
          ...(hasText ? { hasText } : {}),
          ...(excludeWords.length > 0 ? { excludeWords } : {}),
          ...(recentExcludeIds.length > 0 ? { excludeIds: recentExcludeIds } : {}),
          diversify: searchDiversify,
          ...(baseSeed !== undefined ? { seed: baseSeed } : {}),
          limit: Math.max(publicNeeded * 4, 24),
        });
        pass1Items = primary.items;
        addItems(primary.items, primary.searchId);
      } catch {
        // Fall through to relaxed search below.
      }

      // 10ms Pre-Vision Data Gate: if top candidates clearly mismatch requested density (e.g. rich wanted
      // but >=5/6 came back minimal) or top-1 relevance is weak (<0.34), run ONE fast cloud retry with
      // strengthened opposing negQuery and relaxed secondary tags BEFORE downloading thumbnails or calling vision LLM.
      const topCheck = pass1Items.slice(0, 6);
      const minimalFlood =
        density === "rich" &&
        topCheck.length >= 4 &&
        topCheck.filter((it) => it.density === "minimal").length >=
          Math.min(5, topCheck.length - 1);
      const richFlood =
        density === "minimal" &&
        topCheck.length >= 4 &&
        topCheck.filter((it) => it.density === "rich").length >= Math.min(5, topCheck.length - 1);
      const top1Score = topCheck[0]?.vecScore;
      const weakRelevance = typeof top1Score === "number" && top1Score < 0.34;
      if (pass1Items.length > 0 && (minimalFlood || richFlood || weakRelevance)) {
        const retryNeg = minimalFlood
          ? [negQuery, "大面积留白 冷淡黑白 细线网格"].filter(Boolean).join(" ")
          : richFlood
            ? [negQuery, "高饱和杂乱 喧闹满版"].filter(Boolean).join(" ")
            : negQuery;
        try {
          const retried = await service.searchGallery({
            mode: "ai_reference",
            q: queryText,
            ...(retryNeg ? { negQuery: retryNeg } : {}),
            domain,
            ...(category ? { purpose: category } : {}),
            ...(subjectMode && subjectMode !== "all" ? { subjectMode } : {}),
            ...(density ? { density } : {}),
            ...(medium ? { style: medium } : {}),
            ...(isScarceAspect ? { aspect } : {}),
            ...(hasText ? { hasText } : {}),
            ...(excludeWords.length > 0 ? { excludeWords } : {}),
            ...(recentExcludeIds.length > 0 ? { excludeIds: recentExcludeIds } : {}),
            diversify: searchDiversify,
            ...(baseSeed !== undefined ? { seed: baseSeed + 101 } : {}),
            limit: Math.max(publicNeeded * 3, 18),
          });
          const retryBetter =
            retried.items.length > 0 &&
            ((minimalFlood && retried.items.some((it) => it.density !== "minimal")) ||
              (richFlood && retried.items.some((it) => it.density !== "rich")) ||
              (weakRelevance &&
                typeof retried.items[0]?.vecScore === "number" &&
                retried.items[0].vecScore > (top1Score ?? 0) + 0.03));
          addItems(retried.items, retried.searchId, retryBetter);
        } catch {
          // Non-blocking: keep Pass 1 items cleanly.
        }
      }
    }

    // Pass 2 (when category was set and pool still short): keep category + domain + density + negQuery (+ scarce aspect),
    // relax tone/hue/skeleton/medium so niche categories like `character_ip` are not drowned out.
    if (category && pool.size < publicNeeded) {
      try {
        const sameCategory = await service.searchGallery({
          mode: "ai_reference",
          q: queryText,
          ...(negQuery ? { negQuery } : {}),
          domain,
          purpose: category,
          ...(subjectMode && subjectMode !== "all" ? { subjectMode } : {}),
          ...(density ? { density } : {}),
          ...(isScarceAspect ? { aspect } : {}),
          ...(excludeWords.length > 0 ? { excludeWords } : {}),
          ...(recentExcludeIds.length > 0 ? { excludeIds: recentExcludeIds } : {}),
          diversify: searchDiversify,
          ...(baseSeed !== undefined ? { seed: baseSeed + 211 } : {}),
          limit: Math.max(publicNeeded * 3, 18),
        });
        addItems(sameCategory.items, sameCategory.searchId);
      } catch {
        // Non-blocking fallback.
      }
    }

    // Pass 3 (only if still fewer than publicNeeded): relax category/tone/hue/skeleton while keeping domain, density, negQuery & anti-copy
    if (pool.size < publicNeeded) {
      try {
        const relaxed = await service.searchGallery({
          mode: "ai_reference",
          q: queryText,
          ...(negQuery ? { negQuery } : {}),
          domain,
          ...(subjectMode && subjectMode !== "all" ? { subjectMode } : {}),
          ...(density ? { density } : {}),
          ...(excludeWords.length > 0 ? { excludeWords } : {}),
          ...(recentExcludeIds.length > 0 ? { excludeIds: recentExcludeIds } : {}),
          diversify: searchDiversify,
          ...(baseSeed !== undefined ? { seed: baseSeed + 307 } : {}),
          limit: Math.max(publicNeeded * 3, 18),
        });
        addItems(relaxed.items, relaxed.searchId);
      } catch {
        // Non-blocking fallback.
      }
    }

    // Client-side cooldown ordering safeguard: always surface fresh candidates before recently used ones
    // while keeping recently used items as a safe fallback for scarce buckets.
    const rawOrdered = [...pool.values()];
    const orderedPool =
      recentExcludeSet.size > 0
        ? [
            ...rawOrdered.filter((c) => !recentExcludeSet.has(c.id)),
            ...rawOrdered.filter((c) => recentExcludeSet.has(c.id)),
          ]
        : rawOrdered;
    const allOrdered = orderedPool.slice(0, publicNeeded + 3);
    const loadRef = async (c: CandidateMeta): Promise<PosterReference | null> => {
      const bufRes = await service.getOriginalImageBuffer({
        url: c.url,
        ...(c.fallbackUrl ? { fallbackUrl: c.fallbackUrl } : {}),
      });
      const thumb = await normalizeImageBuffer(bufRes.body, `visual-thumb-${c.id}.jpg`, 360, 80);
      if (!thumb) return null;
      return {
        id: c.id,
        title: c.title,
        source: c.source,
        origin: "public-inspiration",
        image: thumb,
        imageUrl: c.url,
        ...(c.fallbackUrl ? { fallbackUrl: c.fallbackUrl } : {}),
        ...(c.searchId ? { searchId: c.searchId } : {}),
        rankPos: c.rankPos,
        directionIdea: c.directionIdea,
        ...(c.domain ? { domain: c.domain } : {}),
        ...(c.tone ? { tone: c.tone } : {}),
        ...(c.style ? { style: c.style } : {}),
        ...(c.density ? { density: c.density } : {}),
        ...(typeof c.vecScore === "number" ? { vecScore: c.vecScore } : {}),
        ...(c.summary ? { summary: c.summary } : {}),
        ...(c.paletteSummary ? { paletteSummary: c.paletteSummary } : {}),
      };
    };

    // Fetch exact Top-N first so a smaller/faster rank #8 thumbnail never overtakes rank #6.
    // Only touch the backup tail if any of Top-N fail or time out.
    const primaryBatch = allOrdered.slice(0, publicNeeded);
    const backupBatch = allOrdered.slice(publicNeeded);
    const primaryRefs = await collectFirstReferences(primaryBatch, publicNeeded, loadRef);
    const publicRefs =
      primaryRefs.length < publicNeeded && backupBatch.length > 0
        ? [
            ...primaryRefs,
            ...(await collectFirstReferences(
              backupBatch,
              publicNeeded - primaryRefs.length,
              loadRef,
            )),
          ]
        : primaryRefs;

    return [...personalRefs, ...publicRefs].slice(0, maxRefs);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<PosterReference[]>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout([]), input.timeoutMs ?? 8_000);
      }),
    ]);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Composites 1..6 candidate references into ONE crisp numbered contact sheet (`1..6`) so the
 * multimodal director compares all 6 side-by-side at the cost of a single image input.
 */
export async function buildReferenceContactSheet(
  candidates: readonly PosterReference[],
): Promise<AgentInputImage | null> {
  const list = candidates.slice(0, 6);
  if (list.length === 0) return null;

  const cols = Math.min(3, list.length);
  const rows = Math.ceil(list.length / cols);
  const cellW = 360;
  const cellH = 380;
  const gap = 16;
  const pad = 16;
  const sheetW = pad * 2 + cols * cellW + (cols - 1) * gap;
  const sheetH = pad * 2 + rows * cellH + (rows - 1) * gap;

  const tileBatches = await Promise.all(
    list.map(async (ref, i): Promise<OverlayOptions[]> => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const left = pad + col * (cellW + gap);
      const top = pad + row * (cellH + gap);

      try {
        const fitted = await sharp(Buffer.from(ref.image.data))
          .resize({
            width: cellW,
            height: cellH,
            fit: "contain",
            background: { r: 242, g: 242, b: 245, alpha: 1 },
          })
          .jpeg({ quality: 82 })
          .toBuffer();

        // Crisp high-contrast circular badge `1..6` in top-left corner of each tile
        const num = i + 1;
        const badgeSvg = Buffer.from(
          `<svg width="46" height="46" xmlns="http://www.w3.org/2000/svg">` +
            `<circle cx="23" cy="23" r="20" fill="#111111" fill-opacity="0.88" stroke="#FFFFFF" stroke-width="2.5"/>` +
            `<text x="23" y="30" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#FFFFFF">${num}</text>` +
            `</svg>`,
        );
        return [
          { input: fitted, left, top },
          { input: badgeSvg, left: left + 10, top: top + 10 },
        ];
      } catch {
        // Skip any unreadable candidate cleanly.
        return [];
      }
    }),
  );
  const composites: OverlayOptions[] = tileBatches.flat();

  if (composites.length === 0) return null;

  try {
    const out = await sharp({
      create: {
        width: sheetW,
        height: sheetH,
        channels: 3,
        background: { r: 232, g: 233, b: 238 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer();

    return {
      name: "reference-candidates-contact-sheet.jpg",
      mimeType: "image/jpeg",
      data: out,
    };
  } catch {
    return null;
  }
}

/**
 * Step-2 Hydration ONLY for the single chosen winner:
 * 1. Calls `GET /v1/items/{id}/payload?search_id=...&rank_pos=...` to obtain pre-extracted
 *    `dnaZh`, `rawObject` (anti-copy ban list), `skeletonRaw`, and record a clean DPO pick signal.
 * 2. Downloads the clean 1024px image for the image generation model (if not already hi-res).
 */
export async function hydrateChosenReference(
  service: LoomInspirationService | undefined,
  chosen: PosterReference,
): Promise<PosterReference> {
  if (chosen.origin === "personal-library" || !service) {
    return chosen;
  }
  let dnaZh = chosen.dnaZh;
  let rawObject = chosen.rawObject;
  let skeletonRaw = chosen.skeletonRaw;
  let paletteSummary = chosen.paletteSummary;
  let hiResImage = chosen.image;

  // A search result URL may be the attribution page. Only the item's payload
  // identifies the original pixels; never use a cached thumb as an "upgrade".
  const full = await Promise.resolve()
    .then(() => service.getGalleryItemAsync?.(chosen.id, chosen.searchId, chosen.rankPos))
    .catch(() => null);
  const url = full?.imageUrls?.[0] || chosen.imageUrl;
  if (url) {
    try {
      const { body } = await service.getOriginalImageBuffer({ url });
      const upgraded = await normalizeImageBuffer(body, `visual-ref-${chosen.id}.jpg`, 1024, 88);
      if (upgraded) hiResImage = upgraded;
    } catch {
      // Keep the already decoded candidate if its original is unavailable.
    }
  }

  if (full) {
    dnaZh = full.dnaZh || full.description || dnaZh;
    const params = full.params as Record<string, unknown> | undefined;
    if (typeof params?.rawObject === "string" && params.rawObject.trim()) {
      rawObject = params.rawObject.trim();
    }
    if (typeof params?.skeleton === "string" && params.skeleton.trim()) {
      skeletonRaw = params.skeleton.trim();
    }
    if (full.palette && full.palette.length > 0) {
      paletteSummary = formatPaletteSummary(full.palette) ?? paletteSummary;
    }
  }
  return {
    ...chosen,
    image: hiResImage,
    imageUrl: url,
    ...(dnaZh ? { dnaZh } : {}),
    ...(rawObject ? { rawObject } : {}),
    ...(skeletonRaw ? { skeletonRaw } : {}),
    ...(paletteSummary ? { paletteSummary } : {}),
  };
}
