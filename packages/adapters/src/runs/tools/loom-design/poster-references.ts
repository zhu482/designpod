import type { AgentInputImage } from "@designpod/adapter-kit";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceOrigin, ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import {
  parseReferenceStrategy,
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "@designpod/studio-engine/reference-hub";
import type { OverlayOptions } from "sharp";
import sharp from "sharp";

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
  | "art_illustration"
  | "logo_vi"
  | "element_texture";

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
  /** Original CDN URL preserved so hi-res 1024px download happens ONLY for the 1 chosen winner. */
  readonly imageUrl?: string | undefined;
  readonly fallbackUrl?: string | undefined;
  /** Server-issued searchId & 1-based rank position for clean Step-2 payload + DPO telemetry. */
  readonly searchId?: string | undefined;
  readonly rankPos?: number | undefined;
  readonly domain?: string | undefined;
  readonly tone?: string | undefined;
  readonly style?: string | undefined;
  readonly summary?: string | undefined;
  readonly paletteSummary?: string | undefined;
  /** Populated ONLY after the single winner is selected (via Step-2 `/v1/items/{id}/payload`). */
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
  /** Optional tone lock ("light" | "dark") from Beat-1 Creative Spark. */
  readonly tone?: "light" | "dark" | undefined;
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

async function normalizeImageBuffer(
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
      const timer = new Promise<null>((r) => setTimeout(() => r(null), perItemTimeoutMs));
      Promise.race([load(candidate, idx), timer])
        .then((ref) => {
          if (ref && !done) {
            slots[idx] = ref;
            succeeded += 1;
          }
        })
        .catch(() => undefined)
        .finally(() => {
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
  if (input.category) return input.category;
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
  }
  if (domain === "illus_graphic") {
    if (/(?:logo|品牌\s*vi|标志)/i.test(text)) return "logo_vi";
    if (/(?:背景纹理|纹理图|抽象背景|肌理底图)/i.test(text)) return "element_texture";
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
  const userPrompt = input.userPrompt ?? "";
  const queryText = (input.aestheticQuery?.trim() || userPrompt.trim() || "极简当代视觉设计").slice(
    0,
    280,
  );
  const domain = resolveDefaultDomain(input);
  const category = resolveDefaultCategory(input, domain);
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
      readonly domain?: string;
      readonly tone?: string;
      readonly style?: string;
      readonly summary?: string;
      readonly paletteSummary?: string;
    }

    const pool = new Map<string, CandidateMeta>();
    const addItems = (
      items: readonly {
        id: string;
        source: string;
        url: string;
        title: string | null;
        thumbnailUrl: string | null;
        domain?: string | undefined;
        tone?: string | undefined;
        style?: string | undefined;
        prompt?: string | null | undefined;
        dnaZh?: string | undefined;
        palette?:
          | ReadonlyArray<{ readonly hex: string; readonly pct?: number | undefined }>
          | undefined;
      }[],
      searchId?: string,
    ) => {
      items.forEach((item, idx) => {
        const url = item.thumbnailUrl || item.url;
        if (!url || pool.has(item.id)) return;
        pool.set(item.id, {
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
          ...(item.dnaZh || item.prompt
            ? { summary: (item.dnaZh || item.prompt || "").slice(0, 90) }
            : {}),
          ...(formatPaletteSummary(item.palette)
            ? { paletteSummary: formatPaletteSummary(item.palette) }
            : {}),
        });
      });
    };

    // Pass 1: Strict domain (+ fine-grained category when known) + aspect (+ optional tone) + anti-copy
    try {
      const primary = await service.searchGallery({
        mode: "ai_reference",
        q: queryText,
        domain,
        ...(category ? { purpose: category } : {}),
        aspect,
        ...(input.tone ? { tone: input.tone } : {}),
        ...(excludeWords.length > 0 ? { excludeWords } : {}),
        limit: Math.max(publicNeeded * 2, 12),
      });
      addItems(primary.items, primary.searchId);
    } catch {
      // Fall through to relaxed search below.
    }

    // Pass 2 (when category was set and pool still short): keep category + domain, relax tone/aspect
    // so niche categories like `character_ip` are not drowned out by larger sibling categories.
    if (category && pool.size < publicNeeded) {
      try {
        const sameCategory = await service.searchGallery({
          mode: "ai_reference",
          q: queryText,
          domain,
          purpose: category,
          ...(excludeWords.length > 0 ? { excludeWords } : {}),
          limit: Math.max(publicNeeded * 2, 12),
        });
        addItems(sameCategory.items, sameCategory.searchId);
      } catch {
        // Non-blocking fallback.
      }
    }

    // Pass 3 (only if still fewer than publicNeeded): relax category/tone/aspect while keeping domain & anti-copy
    if (pool.size < publicNeeded) {
      try {
        const relaxed = await service.searchGallery({
          mode: "ai_reference",
          q: queryText,
          domain,
          ...(excludeWords.length > 0 ? { excludeWords } : {}),
          limit: Math.max(publicNeeded * 2, 12),
        });
        addItems(relaxed.items, relaxed.searchId);
      } catch {
        // Non-blocking fallback.
      }
    }

    // Strictly preserve pure-aesthetic rank order (Top 6 highest-scoring matches; no rank-3..10 shuffle).
    const allOrdered = [...pool.values()].slice(0, publicNeeded + 3);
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
        ...(c.domain ? { domain: c.domain } : {}),
        ...(c.tone ? { tone: c.tone } : {}),
        ...(c.style ? { style: c.style } : {}),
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

  const timeoutMs = input.timeoutMs ?? 8_000;
  try {
    return await Promise.race([
      run(),
      new Promise<PosterReference[]>((resolveTimeout) =>
        setTimeout(() => resolveTimeout([]), timeoutMs),
      ),
    ]);
  } catch {
    return [];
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

  const composites: OverlayOptions[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const ref = list[i]!;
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
      composites.push({ input: fitted, left, top });

      // Crisp high-contrast circular badge `1..6` in top-left corner of each tile
      const num = i + 1;
      const badgeSvg = Buffer.from(
        `<svg width="46" height="46" xmlns="http://www.w3.org/2000/svg">` +
          `<circle cx="23" cy="23" r="20" fill="#111111" fill-opacity="0.88" stroke="#FFFFFF" stroke-width="2.5"/>` +
          `<text x="23" y="30" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#FFFFFF">${num}</text>` +
          `</svg>`,
      );
      composites.push({ input: badgeSvg, left: left + 10, top: top + 10 });
    } catch {
      // Skip any unreadable candidate cleanly.
    }
  }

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

  // 1. Fetch Step-2 payload (logs clean DPO pick telemetry for ONLY this winner!)
  try {
    const full =
      typeof service.getGalleryItemAsync === "function"
        ? await service.getGalleryItemAsync(chosen.id, chosen.searchId, chosen.rankPos)
        : null;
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
  } catch {
    // Non-blocking: proceed with available candidate metadata.
  }

  // 2. Upgrade the single winner to 1024px quality for the image generation model
  if (chosen.imageUrl) {
    try {
      const bufRes = await service.getOriginalImageBuffer({
        url: chosen.imageUrl,
        ...(chosen.fallbackUrl ? { fallbackUrl: chosen.fallbackUrl } : {}),
      });
      const upgraded = await normalizeImageBuffer(
        bufRes.body,
        `visual-ref-${chosen.id}.jpg`,
        1024,
        88,
      );
      if (upgraded) hiResImage = upgraded;
    } catch {
      // Keep the already-downloaded 360px image rather than failing.
    }
  }

  return {
    ...chosen,
    image: hiResImage,
    ...(dnaZh ? { dnaZh } : {}),
    ...(rawObject ? { rawObject } : {}),
    ...(skeletonRaw ? { skeletonRaw } : {}),
    ...(paletteSummary ? { paletteSummary } : {}),
  };
}
