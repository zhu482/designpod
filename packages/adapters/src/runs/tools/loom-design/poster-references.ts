import type { AgentInputImage } from "@designpod/adapter-kit";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import sharp from "sharp";
import type { PosterLanguage } from "./poster-ideation.js";

/**
 * Live reference search for poster briefs: fetches 3 clean, domain-relevant candidate posters
 * from curated/design sources BEFORE ideation, using randomized seeds and noise filtering.
 * Ideation visually screens those 3 candidates and forwards ONLY the single best 1 (or 0) to
 * the image generator. Only pixels are used; gallery prompts/titles never reach the image model.
 */

export type PosterGalleryAspect = "竖图" | "横图" | "方图";

export type PosterRefArchetype =
  | "object-hero"
  | "typography-editorial"
  | "cinematic-scene"
  | "concept-art";

export interface PosterReference {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly image: AgentInputImage;
}

/** Human-curated or design-site sources. AI-style archives (sref/jimeng/designhint/kajimelo) are excluded. */
export const PREFERRED_POSTER_SOURCES: ReadonlySet<string> = new Set([
  "odb-curated",
  "pinterest",
  "huaban",
  "same_energy",
  "arena",
  "cosmos",
  "designspiration",
  "east-asian-graphics-archive",
  "savee",
  "bpando",
]);

type GalleryStyle =
  | "平面·极简"
  | "摄影写实"
  | "复古·印刷"
  | "插画·绘画"
  | "3D·CG"
  | "国风·东方";

const LANGUAGE_TO_STYLE: Readonly<Record<PosterLanguage, GalleryStyle>> = {
  A: "平面·极简",
  B: "复古·印刷",
  C: "平面·极简",
  D: "摄影写实",
  E: "插画·绘画",
  F: "复古·印刷",
};

const ARCHETYPE_TO_STYLE: Readonly<Record<PosterRefArchetype, GalleryStyle>> = {
  "object-hero": "摄影写实",
  "typography-editorial": "平面·极简",
  "cinematic-scene": "摄影写实",
  "concept-art": "插画·绘画",
};

const BRIEF_QUERY_RULES: readonly { readonly test: RegExp; readonly queries: readonly string[] }[] = [
  {
    test: /(?:咖啡|美式|拿铁|抹茶|茶饮|饮品|气泡水|果汁|冷萃|奶茶|饮料|特调)/i,
    queries: ["咖啡 海报", "饮品 海报", "茶 海报"],
  },
  {
    test: /(?:耳机|音箱|音响|手机|相机|电脑|芯片|硬件|数码|科技|智能|手表|腕表)/i,
    queries: ["耳机", "科技 海报", "数码 海报", "工业设计 海报"],
  },
  {
    test: /(?:夜跑|跑步|运动|音乐节|演出|派对|市集|活动|招募|露营|骑行|马拉松|演唱会)/i,
    queries: ["运动 海报", "音乐节 海报", "活动 海报", "派对 海报"],
  },
  {
    test: /(?:护肤|精华|美妆|口红|香水|抗老|面霜|防晒|香氛|洁面|精华液|精华油|化妆品)/i,
    queries: ["护肤 海报", "美妆 海报", "香水 海报", "化妆品 海报"],
  },
  {
    test: /(?:建筑|展览|美术馆|画展|论坛|讲座|设计展|艺术展|双年展)/i,
    queries: ["建筑 海报", "展览 海报", "艺术 海报"],
  },
  {
    test: /(?:中秋|春节|端午|国风|节气|新中式|水墨|岩彩|敦煌)/i,
    queries: ["国风 海报", "中秋 海报", "东方 海报"],
  },
];

const COMMERCIAL_PROMO_RE = /(?:促销|上新|新品|大促|买一送一|开业|门店|优惠|特惠|限时)/i;

/**
 * Extracts 1–2 word Chinese OR-ladder queries matching real gallery titles/tags for a brief.
 */
export function extractBriefReferenceQueries(userPrompt: string): string[] {
  const clean = userPrompt.trim();
  if (!clean) return ["海报"];
  const queries: string[] = [];
  for (const rule of BRIEF_QUERY_RULES) {
    if (rule.test.test(clean)) {
      queries.push(...rule.queries);
    }
  }
  if (COMMERCIAL_PROMO_RE.test(clean)) {
    queries.push("活动 海报", "商业 海报");
  }
  if (queries.length === 0) return ["海报"];
  return [...new Set(queries)];
}

/**
 * Rejects common off-topic gallery noise (photo studios, hiring templates, fan-support collages)
 * unless the user prompt explicitly asks for that domain.
 */
export function isOffTopicNoiseTitle(title: string, userPrompt: string): boolean {
  const cleanTitle = title.trim();
  if (!cleanTitle) return false;
  if (
    /(?:影楼|婚纱|写真拼团|海量入册|乔迁拼团)/i.test(cleanTitle) &&
    !/(?:婚纱|影楼|写真)/i.test(userPrompt)
  ) {
    return true;
  }
  if (
    /(?:招聘|hiring|简历|about\s*me|id\s*card)/i.test(cleanTitle) &&
    !/(?:招聘|求职|简历|hiring|招人)/i.test(userPrompt)
  ) {
    return true;
  }
  if (
    /(?:应援|爱豆|粉丝|饭制)/i.test(cleanTitle) &&
    !/(?:明星|应援|粉丝|爱豆)/i.test(userPrompt)
  ) {
    return true;
  }
  return false;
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

/** Query ladder: all keywords, then the first two, then the first one. */
export function buildReferenceQueries(refQuery: readonly string[]): string[] {
  const words = refQuery.map((w) => w.trim()).filter(Boolean);
  if (words.length === 0) return [];
  const ladder = [words.join(" "), words.slice(0, 2).join(" "), words[0]!];
  return [...new Set(ladder)];
}

async function normalizeForImageModel(buf: Buffer, name: string): Promise<AgentInputImage | null> {
  try {
    const out = await sharp(buf)
      .rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    return { name, mimeType: "image/jpeg", data: out };
  } catch {
    return null;
  }
}

export interface SearchPosterReferencesInput {
  readonly inspirationService: LoomInspirationService | undefined;
  readonly aspectRatio: string;
  readonly userPrompt?: string | undefined;
  readonly archetype?: PosterRefArchetype | undefined;
  readonly language?: PosterLanguage | undefined;
  readonly refQuery?: readonly string[] | undefined;
  readonly maxRefs?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly rng?: (() => number) | undefined;
}

function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const FALLBACK_SOURCES = [
  "odb-curated",
  "huaban",
  "pinterest",
  "east-asian-graphics-archive",
] as const;
const DOWNLOAD_TIMEOUT_MS = 4_000;

/**
 * Starts every download at once and returns as soon as `want` succeed (or all settle), so one dead
 * image host can never hold the whole search hostage. Each download has its own timeout.
 */
export async function collectFirstReferences<C>(
  candidates: readonly C[],
  want: number,
  load: (candidate: C) => Promise<PosterReference | null>,
  perItemTimeoutMs = DOWNLOAD_TIMEOUT_MS,
): Promise<PosterReference[]> {
  if (candidates.length === 0 || want <= 0) return [];
  return new Promise<PosterReference[]>((resolveAll) => {
    const refs: PosterReference[] = [];
    let pending = candidates.length;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolveAll(refs.slice(0, want));
    };
    for (const candidate of candidates) {
      const timer = new Promise<null>((r) => setTimeout(() => r(null), perItemTimeoutMs));
      Promise.race([load(candidate), timer])
        .then((ref) => {
          if (ref && refs.length < want) refs.push(ref);
        })
        .catch(() => undefined)
        .finally(() => {
          pending -= 1;
          if (refs.length >= want || pending === 0) finish();
        });
    }
  });
}

function resolveFallbackStyle(input: SearchPosterReferencesInput): GalleryStyle {
  if (input.language) return LANGUAGE_TO_STYLE[input.language];
  const prompt = input.userPrompt ?? "";
  if (
    input.archetype === "concept-art" &&
    /(?:国风|中秋|春节|水墨|岩彩|新中式|端午|节气)/i.test(prompt)
  ) {
    return "国风·东方";
  }
  if (input.archetype) return ARCHETYPE_TO_STYLE[input.archetype];
  return "平面·极简";
}

function nextSeed(rng: () => number): number {
  return Math.floor(rng() * 1_000_000) + 1;
}

export async function searchPosterReferences(
  input: SearchPosterReferencesInput,
): Promise<PosterReference[]> {
  const service = input.inspirationService;
  const maxRefs = input.maxRefs ?? 3;
  if (!service || maxRefs <= 0) return [];
  const rng = input.rng ?? Math.random;
  const aspect = aspectBucketForRatio(input.aspectRatio);
  const userPrompt = input.userPrompt ?? "";

  const run = async (): Promise<PosterReference[]> => {
    interface Candidate {
      readonly id: string;
      readonly title: string;
      readonly source: string;
      readonly url: string;
      readonly fallbackUrl?: string;
    }
    const pool = new Map<string, Candidate>();
    const add = (
      items: readonly {
        id: string;
        source: string;
        url: string;
        title: string | null;
        thumbnailUrl: string | null;
      }[],
    ) => {
      for (const item of items) {
        if (!PREFERRED_POSTER_SOURCES.has(item.source)) continue;
        const title = item.title || "海报参考";
        if (isOffTopicNoiseTitle(title, userPrompt)) continue;
        const url = item.thumbnailUrl || item.url;
        if (!url || pool.has(item.id)) continue;
        pool.set(item.id, {
          id: item.id,
          title,
          source: item.source,
          url,
          ...(item.url && item.url !== url ? { fallbackUrl: item.url } : {}),
        });
      }
    };

    const queries = [
      ...(input.refQuery && input.refQuery.length > 0 ? buildReferenceQueries(input.refQuery) : []),
      ...(userPrompt.trim() ? extractBriefReferenceQueries(userPrompt) : []),
    ];
    const uniqueQueries = [...new Set(queries)];

    for (const q of uniqueQueries) {
      if (pool.size >= maxRefs * 3) break;
      try {
        const res = await service.searchGallery({
          q,
          purpose: "海报·品牌",
          aspect,
          sort: "random",
          seed: nextSeed(rng),
          limit: 24,
        });
        add(res.items);
      } catch {
        // Try the next, looser query.
      }
    }

    if (pool.size < maxRefs * 2) {
      const style = resolveFallbackStyle(input);
      await Promise.all(
        FALLBACK_SOURCES.map(async (source) => {
          try {
            const res = await service.searchGallery({
              source,
              purpose: "海报·品牌",
              style,
              aspect,
              sort: "random",
              seed: nextSeed(rng),
              limit: 12,
            });
            add(res.items);
          } catch {
            // Non-blocking: fewer references is acceptable.
          }
        }),
      );
    }

    const candidates = shuffled([...pool.values()], rng).slice(0, maxRefs + 3);
    return collectFirstReferences(candidates, maxRefs, async (c) => {
      const bufRes = await service.getOriginalImageBuffer({
        url: c.url,
        ...(c.fallbackUrl ? { fallbackUrl: c.fallbackUrl } : {}),
      });
      const image = await normalizeForImageModel(bufRes.body, `poster-ref-${c.id}.jpg`);
      return image ? { id: c.id, title: c.title, source: c.source, image } : null;
    });
  };

  const timeoutMs = input.timeoutMs ?? 7_000;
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
