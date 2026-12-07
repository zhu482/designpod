import { isLoomZhLocale } from "../locale-utils.js";

export const PURPOSE_BUCKETS = [
  "海报·品牌",
  "电商·产品",
  "人像·时尚",
  "角色·IP",
  "场景·空间",
  "自然·静物",
  "图形·元素",
  "图标·UI",
  "其他",
] as const;
export type PurposeBucket = (typeof PURPOSE_BUCKETS)[number];

export const STYLE_BUCKETS = [
  "摄影写实",
  "3D·CG",
  "插画·绘画",
  "动漫·卡通",
  "国风·东方",
  "平面·极简",
  "复古·印刷",
  "奇幻·科幻",
  "其他",
] as const;
export type StyleBucket = (typeof STYLE_BUCKETS)[number];

export const TAXONOMY_VERSION = 3;

export const PURPOSE_IDS: Record<PurposeBucket, string> = {
  "海报·品牌": "purpose.poster_brand",
  "电商·产品": "purpose.ecommerce_product",
  "人像·时尚": "purpose.portrait_fashion",
  "角色·IP": "purpose.character_ip",
  "场景·空间": "purpose.scene_space",
  "自然·静物": "purpose.nature_still",
  "图形·元素": "purpose.graphic_element",
  "图标·UI": "purpose.icon_ui",
  "其他": "purpose.other",
};

export const STYLE_IDS: Record<StyleBucket, string> = {
  "摄影写实": "style.photo_real",
  "3D·CG": "style.cg_3d",
  "插画·绘画": "style.illustration",
  "动漫·卡通": "style.anime_cartoon",
  "国风·东方": "style.eastern",
  "平面·极简": "style.flat_minimal",
  "复古·印刷": "style.retro_print",
  "奇幻·科幻": "style.fantasy_scifi",
  "其他": "style.other",
};

export const PURPOSE_LABELS_EN: Record<PurposeBucket, string> = {
  "海报·品牌": "Posters & Branding",
  "电商·产品": "E-commerce & Product",
  "人像·时尚": "Portrait & Fashion",
  "角色·IP": "Character & IP",
  "场景·空间": "Scenes & Spaces",
  "自然·静物": "Nature & Still Life",
  "图形·元素": "Graphics & Elements",
  "图标·UI": "Icons & UI",
  "其他": "Other",
};

export const STYLE_LABELS_EN: Record<StyleBucket, string> = {
  "摄影写实": "Photorealistic",
  "3D·CG": "3D & CG",
  "插画·绘画": "Illustration & Painting",
  "动漫·卡通": "Anime & Cartoon",
  "国风·东方": "Eastern & Traditional",
  "平面·极简": "Flat & Minimal",
  "复古·印刷": "Retro & Print",
  "奇幻·科幻": "Fantasy & Sci-Fi",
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
  "平面设计/海报": "海报·品牌",
  "平面设计/品牌设计": "海报·品牌",
  "电商/电商头图": "电商·产品",
  "影视作品/视觉设定": "场景·空间",
  "动画动漫/视觉设定": "角色·IP",
};

export const JIMENG_STYLE: Record<string, StyleBucket> = {
  "动画动漫/视觉设定": "动漫·卡通",
};

export const PURPOSE_TO_JIMENG_SCENE: Partial<Record<PurposeBucket, string>> = {
  "海报·品牌": "19442373123084",
  "电商·产品": "19442373125132",
  "角色·IP": "19442373129228",
  "场景·空间": "19442373121804",
};

export const JIMENG_DEFAULT_SCENE = "19442373123084";

const STRONG_PURPOSE: Record<string, PurposeBucket> = {
  "cat:portrait": "人像·时尚",
  "cat:fashion": "人像·时尚",
  "cat:landscape": "场景·空间",
  "cat:architecture": "场景·空间",
  "cat:nature": "自然·静物",
  poster: "海报·品牌",
  "font-design": "海报·品牌",
  packaging: "电商·产品",
  ecommerce: "电商·产品",
  mockup: "电商·产品",
  "ip-3d": "角色·IP",
  icon: "图标·UI",
  elements: "图形·元素",
  backgrounds: "图形·元素",
  背景: "图形·元素",
  电脑样机: "电商·产品",
  "poster art": "海报·品牌",
  typography: "海报·品牌",
  "still life": "自然·静物",
  "character design": "角色·IP",
  font: "海报·品牌",
  background: "图形·元素",
  ip3d: "角色·IP",
  element: "图形·元素",
  portraits: "人像·时尚",
  portrait: "人像·时尚",
  fashion: "人像·时尚",
  products: "电商·产品",
  product: "电商·产品",
  "product photography": "电商·产品",
  food: "自然·静物",
  animals: "自然·静物",
  nature: "自然·静物",
  landscapes: "场景·空间",
  landscape: "场景·空间",
  architecture: "场景·空间",
  interiors: "场景·空间",
  characters: "角色·IP",
  logos: "海报·品牌",
  posters: "海报·品牌",
  icons: "图标·UI",
  patterns: "图形·元素",
  wallpapers: "图形·元素",
  ui: "图标·UI",
  ux: "图标·UI",
  "web-design": "图标·UI",
  "landing-page": "图标·UI",
  navbar: "图标·UI",
  navigation: "图标·UI",
  footer: "图标·UI",
  website: "图标·UI",
  sotd: "图标·UI",
  "mobile-ui": "图标·UI",
  "ui-pattern": "图标·UI",
  "app-icon": "图标·UI",
  interaction: "图标·UI",
  brutalist: "图标·UI",
  branding: "海报·品牌",
  editorial: "海报·品牌",
  print: "海报·品牌",
  "brand-identity": "海报·品牌",
};

const STRONG_STYLE: Record<string, StyleBucket> = {
  "cat:photography": "摄影写实",
  "cat:cinematic": "摄影写实",
  "cat:3d render": "3D·CG",
  "cat:illustration": "插画·绘画",
  "cat:painting": "插画·绘画",
  "cat:animated": "动漫·卡通",
  "cat:minimal": "平面·极简",
  "cat:print": "复古·印刷",
  "cat:collage": "复古·印刷",
  "cat:retro": "复古·印刷",
  "cat:sci-fi": "奇幻·科幻",
  "cat:fantasy": "奇幻·科幻",
  photography: "摄影写实",
  illustration: "插画·绘画",
  "ip-3d": "3D·CG",
  photorealism: "摄影写实",
  cinematic: "摄影写实",
  "3d rendering": "3D·CG",
  "3d style": "3D·CG",
  anime: "动漫·卡通",
  manga: "动漫·卡通",
  "comic art": "动漫·卡通",
  cute: "动漫·卡通",
  kawaii: "动漫·卡通",
  watercolor: "插画·绘画",
  ink: "插画·绘画",
  "hand drawn": "插画·绘画",
  sketch: "插画·绘画",
  woodcut: "复古·印刷",
  linocut: "复古·印刷",
  retro: "复古·印刷",
  vintage: "复古·印刷",
  collage: "复古·印刷",
  papercut: "复古·印刷",
  minimal: "平面·极简",
  "white-space": "平面·极简",
  outline: "平面·极简",
  fantasy: "奇幻·科幻",
  futuristic: "奇幻·科幻",
  dystopian: "奇幻·科幻",
  surreal: "奇幻·科幻",
  "font-design": "平面·极简",
  font: "平面·极简",
  ip3d: "3D·CG",
  chrome: "3D·CG",
  "3d render": "3D·CG",
  "glossy cgi": "3D·CG",
  claymation: "3D·CG",
  "fine art": "插画·绘画",
  classical: "插画·绘画",
  neoclassic: "插画·绘画",
  "line art": "插画·绘画",
  folk: "插画·绘画",
  storybook: "插画·绘画",
  crosshatch: "插画·绘画",
  "editorial illustration": "插画·绘画",
  "digital painting": "插画·绘画",
  "storybook illustration": "插画·绘画",
  abstract: "平面·极简",
  flat: "平面·极简",
  geometric: "平面·极简",
  "flat vector illustration": "平面·极简",
  "photo overlay": "复古·印刷",
  "art nouveau": "复古·印刷",
  "90s": "复古·印刷",
  "screenprint aesthetic": "复古·印刷",
  retrofuturism: "复古·印刷",
  realistic: "摄影写实",
  "35mm film photography": "摄影写实",
  "cinematic still": "摄影写实",
  "editorial photography": "摄影写实",
  "studio photography": "摄影写实",
  glitch: "奇幻·科幻",
  mythic: "奇幻·科幻",
  print: "复古·印刷",
  "brand-identity": "平面·极简",
};

const KW_PURPOSE: Record<Exclude<PurposeBucket, "其他">, RegExp> = {
  "海报·品牌": /字标|vi设计|\bvis?\b|标签设计|wordmark|lettering|酒标|poster|logo|brand|typograph|font|album cover|book cover|flyer|海报|品牌|标志|字体|招贴|封面|排版|字体设计/,
  "电商·产品": /广告|advert|商业摄影|新品|product|e-?commerce|packag|bottle|sneaker|cosmetic|perfume|packshot|产品|电商|商品|包装|主图|静物摄影|样机/,
  "人像·时尚": /portrait|headshot|fashion|\bmodel\b|人物肖像|人像|时尚|写真|模特|半身像|面部特写/,
  "角色·IP": /吉祥物|三视图|character sheet|character|mascot|chibi|\bip\b|角色|人设|形象设计|盲盒|手办|卡通形象/,
  "场景·空间": /全景|酒楼|宫殿|街道|cityscape|concept art|landscape|architect|interior|cityscape|\bstreet\b|\broom\b|forest|mountain|scene|场景|建筑|室内|城市|风景|草原|森林|空间/,
  "自然·静物": /botanical|flower|floral|animal|\bfood\b|still life|花|动物|美食|植物|静物/,
  "图形·元素": /wallpaper|background|pattern|texture|贴纸|壁纸|背景图|纹理|素材|元素/,
  "图标·UI": /\bicon|\bui\b|\bux\b|interface|sticker|emoji|infograph|landing page|web ?design|navbar|\bfooter\b|图标|界面|信息图|app界面/,
};

const KW_STYLE: Record<Exclude<StyleBucket, "其他">, RegExp> = {
  "摄影写实": /studio shot|editorial|commercial photo|\bphoto\b|电影感|商业摄影|产品摄影|实景|photograph|35mm|\bfilm\b|bokeh|lens|realistic|摄影|写实|胶片|实拍|镜头|质感摄影|写真|胶片感/,
  "3D·CG": /\bglass|chrome|metallic|claymation|玻璃|金属|\b3d\b|cgi|octane|render|clay|c4d|blender|isometric|渲染|三维|黏土|粘土|立体/,
  "插画·绘画": /笔触|肌理|工笔|绘本|油画|picture book|illustrat|painting|gouache|watercolor|oil paint|sketch|line art|drawing|插画|手绘|水彩|油画|绘本|绘画/,
  "动漫·卡通": /anime|manga|cartoon|ghibli|pixar|cel[ -]?shad|comic|chibi|动漫|动画|卡通|二次元|漫画|q版|日系/,
  "国风·东方": /国潮|中式|苗族|唐代|宋代|敦煌|chinese|ink wash|ukiyo|国风|中国风|东方|水墨|古风|仙侠|新中式|汉服|和风/,
  "平面·极简": /typograph|gradient|layout|graphic design|排版|渐变|版式|字体设计|minimal|flat|vector|geometric|negative space|bauhaus|swiss|极简|扁平|矢量|几何|留白|平面设计/,
  "复古·印刷": /retro|vintage|screenprint|risograph|halftone|woodblock|linocut|collage|art deco|y2k|复古|丝网|半调|怀旧|印刷感/,
  "奇幻·科幻": /修真|仙境|魔法|sci-fi|cyberpunk|futuris|fantasy|dragon|mecha|surreal|科幻|赛博|奇幻|未来|超现实|潮流/,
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
