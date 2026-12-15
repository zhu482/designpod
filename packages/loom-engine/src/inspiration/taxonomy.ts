import { isLoomZhLocale } from "../locale-utils.js";

export const PURPOSE_BUCKETS = [
  "商业海报",
  "文化海报",
  "媒体封面",
  "字效字体",
  "Logo·VI",
  "包装设计",
  "角色·IP",
  "人像·时尚",
  "产品静物",
  "场景·空间",
  "艺术插画",
  "元素纹理",
  "其他",
] as const;
export type PurposeBucket = (typeof PURPOSE_BUCKETS)[number];

export const STYLE_BUCKETS = [
  "摄影",
  "3D渲染",
  "平面排版",
  "插画绘画",
  "综合媒介",
  "超现实数字",
  "其他",
] as const;
export type StyleBucket = (typeof STYLE_BUCKETS)[number];

export const TAXONOMY_VERSION = 4;

export const PURPOSE_IDS: Record<PurposeBucket, string> = {
  "商业海报": "purpose.commercial_poster",
  "文化海报": "purpose.cultural_poster",
  "媒体封面": "purpose.media_cover",
  "字效字体": "purpose.typography_art",
  "Logo·VI": "purpose.brand_vi_logo",
  "包装设计": "purpose.packaging",
  "角色·IP": "purpose.character_ip",
  "人像·时尚": "purpose.portrait_fashion",
  "产品静物": "purpose.product_still",
  "场景·空间": "purpose.scene_space",
  "艺术插画": "purpose.illustration_art",
  "元素纹理": "purpose.elements_bg",
  "其他": "purpose.other",
};

export const STYLE_IDS: Record<StyleBucket, string> = {
  "摄影": "medium.photography",
  "3D渲染": "medium.render_3d",
  "平面排版": "medium.graphic_2d",
  "插画绘画": "medium.illustration",
  "综合媒介": "medium.mixed_media",
  "超现实数字": "medium.surreal_digital",
  "其他": "medium.other",
};

export const PURPOSE_LABELS_EN: Record<PurposeBucket, string> = {
  "商业海报": "Commercial Poster",
  "文化海报": "Cultural Poster",
  "媒体封面": "Media Cover",
  "字效字体": "Typography",
  "Logo·VI": "Logo & VI",
  "包装设计": "Packaging",
  "角色·IP": "Character & IP",
  "人像·时尚": "Portrait & Fashion",
  "产品静物": "Product & Still",
  "场景·空间": "Scene & Space",
  "艺术插画": "Illustration",
  "元素纹理": "Elements & Texture",
  "其他": "Other",
};

export const STYLE_LABELS_EN: Record<StyleBucket, string> = {
  "摄影": "Photography",
  "3D渲染": "3D Render",
  "平面排版": "Graphic & Type",
  "插画绘画": "Illustration",
  "综合媒介": "Mixed Media",
  "超现实数字": "Surreal Digital",
  "其他": "Other",
};

/**
 * Localizes a canonical Chinese taxonomy bucket label (`PurposeBucket` / `StyleBucket`)
 * for display without mutating persisted IDs or bucket keys.
 */
export function localizeTaxonomyLabel(bucket: string, locale?: string | null): string {
  if (isLoomZhLocale(locale)) return bucket;
  if (isPurposeBucket(bucket)) return PURPOSE_LABELS_EN[bucket];
  if (isStyleBucket(bucket)) return STYLE_LABELS_EN[bucket];
  return bucket;
}

export const OTHER_PURPOSE: PurposeBucket = "其他";
export const OTHER_STYLE: StyleBucket = "其他";

export const JIMENG_PURPOSE: Record<string, PurposeBucket> = {
  "平面设计/海报": "商业海报",
  "平面设计/品牌设计": "Logo·VI",
  "电商/电商头图": "产品静物",
  "影视作品/视觉设定": "场景·空间",
  "动画动漫/视觉设定": "角色·IP",
};

export const JIMENG_STYLE: Record<string, StyleBucket> = {
  "动画动漫/视觉设定": "插画绘画",
};

export const PURPOSE_TO_JIMENG_SCENE: Partial<Record<PurposeBucket, string>> = {
  "商业海报": "19442373123084",
  "文化海报": "19442373123084",
  "产品静物": "19442373125132",
  "角色·IP": "19442373129228",
  "场景·空间": "19442373121804",
};

export const JIMENG_DEFAULT_SCENE = "19442373123084";

const STRONG_PURPOSE: Record<string, PurposeBucket> = {
  "cat:portrait": "人像·时尚",
  "cat:fashion": "人像·时尚",
  "cat:landscape": "场景·空间",
  "cat:architecture": "场景·空间",
  "cat:nature": "产品静物",
  poster: "商业海报",
  "poster art": "文化海报",
  "font-design": "字效字体",
  typography: "字效字体",
  font: "字效字体",
  packaging: "包装设计",
  ecommerce: "产品静物",
  mockup: "包装设计",
  "ip-3d": "角色·IP",
  ip3d: "角色·IP",
  "character design": "角色·IP",
  characters: "角色·IP",
  elements: "元素纹理",
  backgrounds: "元素纹理",
  background: "元素纹理",
  element: "元素纹理",
  patterns: "元素纹理",
  wallpapers: "元素纹理",
  背景: "元素纹理",
  portraits: "人像·时尚",
  portrait: "人像·时尚",
  fashion: "人像·时尚",
  products: "产品静物",
  product: "产品静物",
  "product photography": "产品静物",
  "still life": "产品静物",
  food: "产品静物",
  landscapes: "场景·空间",
  landscape: "场景·空间",
  architecture: "场景·空间",
  interiors: "场景·空间",
  logos: "Logo·VI",
  branding: "Logo·VI",
  "brand-identity": "Logo·VI",
  posters: "商业海报",
  editorial: "媒体封面",
  print: "文化海报",
  illustration: "艺术插画",
};

const STRONG_STYLE: Record<string, StyleBucket> = {
  "cat:photography": "摄影",
  "cat:cinematic": "摄影",
  "cat:3d render": "3D渲染",
  "cat:illustration": "插画绘画",
  "cat:painting": "插画绘画",
  "cat:animated": "插画绘画",
  "cat:minimal": "平面排版",
  "cat:print": "平面排版",
  "cat:collage": "综合媒介",
  "cat:retro": "综合媒介",
  "cat:sci-fi": "超现实数字",
  "cat:fantasy": "超现实数字",
  photography: "摄影",
  photorealism: "摄影",
  cinematic: "摄影",
  realistic: "摄影",
  "35mm film photography": "摄影",
  "cinematic still": "摄影",
  "editorial photography": "摄影",
  "studio photography": "摄影",
  "ip-3d": "3D渲染",
  ip3d: "3D渲染",
  "3d rendering": "3D渲染",
  "3d style": "3D渲染",
  "3d render": "3D渲染",
  chrome: "3D渲染",
  "glossy cgi": "3D渲染",
  claymation: "3D渲染",
  illustration: "插画绘画",
  anime: "插画绘画",
  manga: "插画绘画",
  "comic art": "插画绘画",
  watercolor: "插画绘画",
  ink: "插画绘画",
  "hand drawn": "插画绘画",
  sketch: "插画绘画",
  "fine art": "插画绘画",
  "line art": "插画绘画",
  "editorial illustration": "插画绘画",
  "digital painting": "插画绘画",
  minimal: "平面排版",
  "white-space": "平面排版",
  "font-design": "平面排版",
  font: "平面排版",
  abstract: "平面排版",
  flat: "平面排版",
  geometric: "平面排版",
  "brand-identity": "平面排版",
  collage: "综合媒介",
  papercut: "综合媒介",
  "photo overlay": "综合媒介",
  "screenprint aesthetic": "综合媒介",
  fantasy: "超现实数字",
  futuristic: "超现实数字",
  surreal: "超现实数字",
  glitch: "超现实数字",
};

const KW_PURPOSE: Record<Exclude<PurposeBucket, "其他">, RegExp> = {
  "商业海报": /大促|活动|宣发|新品|商业海报|运营海报|广告|advert|campaign|commercial poster|flyer|poster|海报/,
  "文化海报": /展览|音乐节|电影|演出|艺术海报|瑞士网格|招贴|exhibition|festival|film poster|art poster/,
  "媒体封面": /杂志封面|书籍封面|专辑封面|自媒体|封面|magazine cover|book cover|album cover|editorial/,
  "字效字体": /字标|字体设计|艺术字|字效|wordmark|lettering|typograph|font|typeface/,
  "Logo·VI": /vi设计|\bvis?\b|名片|标志|logo|brand identity|monogram|emblem/,
  "包装设计": /包装|礼盒|瓶身|易拉罐|酒标|packag|bottle|can label|box design/,
  "角色·IP": /吉祥物|三视图|character sheet|character|mascot|chibi|\bip\b|角色|人设|形象设计|盲盒|手办|卡通形象/,
  "人像·时尚": /portrait|headshot|fashion|\bmodel\b|人物肖像|人像|时尚|写真|模特|半身像|面部特写/,
  "产品静物": /商业摄影|产品|电商|商品|主图|静物|product|e-?commerce|sneaker|cosmetic|perfume|packshot|still life|\bfood\b/,
  "场景·空间": /全景|建筑|室内|城市|风景|空间|场景|cityscape|concept art|landscape|architect|interior|\bstreet\b|\broom\b|forest|mountain|scene/,
  "艺术插画": /插画|绘本|原画|illustrat|painting|drawing|storybook/,
  "元素纹理": /wallpaper|background|pattern|texture|贴纸|壁纸|背景图|纹理|素材|元素/,
};

const KW_STYLE: Record<Exclude<StyleBucket, "其他">, RegExp> = {
  "摄影": /studio shot|editorial|commercial photo|\bphoto\b|电影感|商业摄影|产品摄影|实景|photograph|35mm|\bfilm\b|bokeh|lens|realistic|摄影|写实|胶片|实拍|镜头|写真/,
  "3D渲染": /\bglass|chrome|metallic|claymation|玻璃|金属|\b3d\b|cgi|octane|render|clay|c4d|blender|isometric|渲染|三维|黏土|粘土|立体/,
  "平面排版": /typograph|gradient|layout|graphic design|排版|版式|字体设计|minimal|flat|vector|geometric|negative space|bauhaus|swiss|极简|扁平|矢量|几何|留白|平面/,
  "插画绘画": /笔触|肌理|工笔|绘本|油画|picture book|illustrat|painting|gouache|watercolor|oil paint|sketch|line art|drawing|anime|manga|cartoon|插画|手绘|水彩|动漫|漫画/,
  "综合媒介": /collage|mixed media|risograph|screenprint|halftone|papercut|拼贴|综合媒介|丝网|孔版|半调|剪纸/,
  "超现实数字": /sci-fi|cyberpunk|futuris|fantasy|surreal|glitch|科幻|赛博|奇幻|未来|超现实/,
};

export interface TaxonomyInput {
  title?: string | null;
  prompt?: string | null;
  tags?: readonly string[] | null;
  jimengCategory?: string | null;
  sourceLabels?: readonly string[] | null;
}

export interface TaxonomyResult {
  purpose: PurposeBucket;
  style: StyleBucket;
}

function scoreAxis<T extends string>(
  input: TaxonomyInput,
  strong: Record<string, T>,
  jimengMap: Record<string, T>,
  keywords: Record<string, RegExp>,
  opts: { jimengWeight: number; stripTexture: boolean },
): { bucket: T | null; score: number } {
  const sc = new Map<string, number>();
  const bump = (k: string, n: number) => sc.set(k, (sc.get(k) ?? 0) + n);
  for (const t of input.tags ?? []) {
    const key = t.toLowerCase();
    if (strong[key]) bump(strong[key]!, 5);
    if (strong[t]) bump(strong[t]!, 5);
  }
  for (const t of input.sourceLabels ?? []) {
    const key = t.trim().toLowerCase();
    if (strong[key]) bump(strong[key]!, 5);
    for (const [bucket, re] of Object.entries(keywords)) if (re.test(key)) bump(bucket, 2);
  }
  if (input.jimengCategory && jimengMap[input.jimengCategory]) {
    bump(jimengMap[input.jimengCategory]!, opts.jimengWeight);
  }
  const title = (input.title ?? "").toLowerCase();
  const prompt = (input.prompt ?? "").slice(0, 400).toLowerCase();
  const text = `${title} ${prompt}`;
  for (const [bucket, re] of Object.entries(keywords)) {
    const hits = text.match(new RegExp(re.source, "gi"))?.length ?? 0;
    if (!hits) continue;
    const titleHit = re.test(title) ? 2 : 1;
    bump(bucket, Math.min(hits, 3) * titleHit);
  }
  const tagTexts = (input.tags ?? [])
    .map((t) => t.toLowerCase())
    .map((t) => (opts.stripTexture ? t.replace(/textur\w*/g, "") : t));
  for (const [bucket, re] of Object.entries(keywords)) {
    let n = 0;
    for (const t of tagTexts) if (t && re.test(t)) n++;
    if (n) bump(bucket, Math.min(n, 2));
  }
  let best: string | null = null;
  let bestScore = 0;
  for (const [k, v] of sc) {
    if (v > bestScore) {
      best = k;
      bestScore = v;
    }
  }
  return { bucket: bestScore >= 2 ? (best as T) : null, score: bestScore };
}

export function classifyTaxonomy(input: TaxonomyInput): TaxonomyResult {
  const p = scoreAxis(input, STRONG_PURPOSE, JIMENG_PURPOSE, KW_PURPOSE, { jimengWeight: 6, stripTexture: true });
  const s = scoreAxis(input, STRONG_STYLE, JIMENG_STYLE, KW_STYLE, { jimengWeight: 3, stripTexture: false });
  return {
    purpose: (p.bucket as PurposeBucket | null) ?? OTHER_PURPOSE,
    style: (s.bucket as StyleBucket | null) ?? OTHER_STYLE,
  };
}

export function isPurposeBucket(v: unknown): v is PurposeBucket {
  return typeof v === "string" && (PURPOSE_BUCKETS as readonly string[]).includes(v);
}

export function isStyleBucket(v: unknown): v is StyleBucket {
  return typeof v === "string" && (STYLE_BUCKETS as readonly string[]).includes(v);
}

function strList(v: unknown): string[] {
  if (typeof v === "string") return v.split(",").map((x) => x.trim()).filter(Boolean);
  if (Array.isArray(v)) return v.flatMap(strList);
  if (v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string") {
    return [(v as { name: string }).name];
  }
  return [];
}

export function taxonomyInputFromRow(row: {
  source: string;
  title?: string | null;
  prompt?: string | null;
  tags?: string[] | null;
  params?: Record<string, unknown> | null;
}): TaxonomyInput {
  const p = row.params ?? {};
  const labels: string[] = [];
  if (row.source === "designhint") labels.push(...strList(p.genre));
  if (row.source === "promptsgalleryai") labels.push(...strList(p.category), ...strList(p.style));
  const jc = row.source === "jimeng" && typeof p.jimengCategory === "string" ? p.jimengCategory : null;
  return {
    title: row.title ?? null,
    prompt: row.prompt ?? null,
    tags: row.tags ?? [],
    ...(jc ? { jimengCategory: jc } : {}),
    ...(labels.length ? { sourceLabels: labels } : {}),
  };
}
