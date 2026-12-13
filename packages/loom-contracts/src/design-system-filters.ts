import type { DesignSystemAssetSummary } from "./design-system.js";

export type DesignSystemTone = "all" | "light" | "dark";
export type DesignSystemColorHue =
  | ""
  | "neutral"
  | "blue"
  | "purple"
  | "green"
  | "red"
  | "orange"
  | "yellow";
export type DesignSystemDomainId =
  | "ai"
  | "dev-tech"
  | "saas"
  | "fintech"
  | "creative"
  | "consumer"
  | "health"
  | "media";
export type DesignSystemStyleId =
  | "minimal"
  | "editorial"
  | "precision"
  | "organic"
  | "dark-glow"
  | "swiss-grid"
  | "glass-3d"
  | "vibrant";
export type DesignSystemLayoutId =
  | "centered"
  | "bento"
  | "split"
  | "fullbleed"
  | "single-col"
  | "workspace";
export type DesignSystemFontStyle = "" | "sans" | "geometric" | "serif";
export type DesignSystemWebsiteCategoryId =
  | "landing"
  | "saas"
  | "ecommerce"
  | "portfolio"
  | "agency"
  | "editorial"
  | "corporate"
  | "pricing";

export interface DesignSystemFilterState {
  readonly tone: DesignSystemTone;
  readonly colorHue: DesignSystemColorHue;
  readonly domain: string;
  readonly websiteCategory?: DesignSystemWebsiteCategoryId | "" | undefined;
  readonly style: string;
  readonly layout: string;
  readonly fontStyle: DesignSystemFontStyle;
}

export const EMPTY_DESIGN_SYSTEM_FILTERS: DesignSystemFilterState = {
  tone: "all",
  colorHue: "",
  domain: "",
  websiteCategory: "",
  style: "",
  layout: "",
  fontStyle: "",
};

export interface DesignSystemBucketSpec<T extends string = string> {
  readonly id: T;
  readonly keywords: readonly string[];
}

export interface DesignSystemHueSpec {
  readonly id: Exclude<DesignSystemColorHue, "">;
  readonly hex: string;
}

export const DESIGN_SYSTEM_HUE_SPECS: readonly DesignSystemHueSpec[] = [
  { id: "neutral", hex: "#141518" },
  { id: "blue", hex: "#3B82F6" },
  { id: "purple", hex: "#8B5CF6" },
  { id: "green", hex: "#10B981" },
  { id: "red", hex: "#EF4444" },
  { id: "orange", hex: "#F97316" },
  { id: "yellow", hex: "#EAB308" },
];

export const DESIGN_SYSTEM_DOMAIN_SPECS: readonly DesignSystemBucketSpec<DesignSystemDomainId>[] = [
  {
    id: "ai",
    keywords: [
      "ai产品",
      "ai 产品",
      "ai基",
      "ai 基",
      "人工智能",
      "智能体",
      "大模型",
      "agent",
      "llm",
    ],
  },
  {
    id: "dev-tech",
    keywords: ["开发者", "开发工具", "基础设施", "云服务", "开源", "硬件", "机器人", "科技", "api"],
  },
  {
    id: "saas",
    keywords: [
      "企业服务",
      "saas",
      "效率工具",
      "生产力",
      "协同",
      "办公",
      "b2b",
      "工作流",
      "管理后台",
      "b端",
    ],
  },
  {
    id: "fintech",
    keywords: ["金融", "支付", "银行", "web3", "加密", "投资", "风投", "保险", "fintech"],
  },
  {
    id: "creative",
    keywords: [
      "创意机构",
      "设计工作室",
      "设计工具",
      "创意工作室",
      "创意工具",
      "品牌设计",
      "作品集",
      "设计机构",
      "建筑",
    ],
  },
  {
    id: "consumer",
    keywords: [
      "电商",
      "消费",
      "零售",
      "时尚",
      "餐饮",
      "食品",
      "美妆",
      "家居",
      "出行",
      "汽车",
      "生活方式",
      "服饰",
      "c端",
    ],
  },
  {
    id: "health",
    keywords: ["医疗", "健康", "生物", "运动", "健身", "心理", "睡眠"],
  },
  {
    id: "media",
    keywords: [
      "媒体",
      "出版",
      "社区",
      "教育",
      "音频",
      "视频",
      "娱乐",
      "游戏",
      "文化",
      "艺术",
      "音乐",
    ],
  },
];

export const DESIGN_SYSTEM_STYLE_SPECS: readonly DesignSystemBucketSpec<DesignSystemStyleId>[] = [
  {
    id: "minimal",
    keywords: ["极简留白", "极简主义", "现代极简", "瑞士极简", "极简编辑", "极简"],
  },
  {
    id: "editorial",
    keywords: ["编辑杂志", "编辑排版", "社论", "印刷", "复古"],
  },
  {
    id: "precision",
    keywords: ["精密工程", "工业", "参数", "终端", "技术感", "精密"],
  },
  {
    id: "organic",
    keywords: ["纸感有机", "暖调", "自然", "温暖", "手作", "温润"],
  },
  {
    id: "dark-glow",
    keywords: ["暗黑", "光影", "霓虹", "流光", "深邃", "赛博", "beam", "glow"],
  },
  {
    id: "swiss-grid",
    keywords: ["瑞士", "粗野", "国际主义", "几何网格", "模块化网格"],
  },
  {
    id: "glass-3d",
    keywords: ["玻璃", "磨砂", "拟态", "3d", "立体", "空间", "glass"],
  },
  {
    id: "vibrant",
    keywords: ["撞色", "鲜明", "高饱和", "波普", "活力", "多彩", "趣味"],
  },
];

export const DESIGN_SYSTEM_LAYOUT_SPECS: readonly DesignSystemBucketSpec<DesignSystemLayoutId>[] = [
  {
    id: "centered",
    keywords: ["居中"],
  },
  {
    id: "bento",
    keywords: ["bento", "便当盒", "模块化网格", "卡片网格", "模块网格"],
  },
  {
    id: "split",
    keywords: ["分栏", "双栏", "非对称", "不对称"],
  },
  {
    id: "fullbleed",
    keywords: ["全幅", "全出血", "沉浸", "画廊"],
  },
  {
    id: "single-col",
    keywords: ["编辑单栏", "单栏", "长文", "文档"],
  },
  {
    id: "workspace",
    keywords: ["仪表盘", "工作台", "后台", "交互演示", "终端", "应用界面", "看板"],
  },
];

export const DESIGN_SYSTEM_FONT_IDS: readonly Exclude<DesignSystemFontStyle, "">[] = [
  "sans",
  "geometric",
  "serif",
];

export const DESIGN_SYSTEM_WEBSITE_CATEGORY_IDS: readonly DesignSystemWebsiteCategoryId[] = [
  "landing",
  "saas",
  "ecommerce",
  "portfolio",
  "agency",
  "editorial",
  "corporate",
  "pricing",
];

export function classifyDesignSystemWebsiteCategory(
  item: DesignSystemAssetSummary,
): DesignSystemWebsiteCategoryId {
  const tax = item.taxonomy;
  const pt = (tax?.pageType ?? "").toLowerCase();
  const domain = (tax?.domain ?? []).map((d) => d.toLowerCase());
  const style = (tax?.style ?? []).map((s) => s.toLowerCase());
  const tags = item.tags.map((t) => t.toLowerCase());
  const text = [
    item.name,
    item.description,
    ...tags,
    tax?.visualSummary ?? "",
    ...(item.facets?.pageType ?? []),
    ...(item.facets?.domain ?? []),
  ]
    .join(" ")
    .toLowerCase();

  if (
    pt === "pricing" ||
    tags.some((t) => t === "pricing" || t === "定价") ||
    /\b(pricing|waitlist|conference|summit|hackathon|festival|event)\b/.test(text)
  ) {
    return "pricing";
  }

  if (
    pt === "portfolio" ||
    tags.some((t) => t === "portfolio" || t === "个人作品集") ||
    /\b(portfolio|personal site|photographer|illustrator|freelance|product designer|brand designer|creative director|curriculum|resume)\b/.test(
      text,
    )
  ) {
    return "portfolio";
  }

  if (
    pt === "agency" ||
    tags.some((t) => t === "agency" || t === "studio" || t === "创意机构") ||
    (domain.includes("creative") &&
      /\b(agency|studio|collective|bureau|atelier|consultancy|branding|design partner)\b/.test(
        text,
      ))
  ) {
    return "agency";
  }

  if (
    pt === "ecommerce" ||
    tags.some((t) => t === "ecommerce" || t === "shop" || t === "store") ||
    /\b(ecommerce|e-commerce|online store|online shop|retail|checkout|cart|apparel|fashion|sneaker|skincare|beauty|footwear|jewellery|jewelry|merch)\b/.test(
      text,
    ) ||
    (domain.includes("consumer") &&
      /\b(shop|store|collection|furniture|coffee|beverage|watch|fragrance|ceramic|brand goods)\b/.test(
        text,
      ))
  ) {
    return "ecommerce";
  }

  if (
    pt === "editorial" ||
    domain.includes("media") ||
    /\b(magazine|editorial|journal|publication|newsletter|blog|newspaper|press|publishing|museum|exhibition)\b/.test(
      text,
    ) ||
    (style.includes("editorial") &&
      !domain.includes("saas") &&
      !domain.includes("dev-tech") &&
      !domain.includes("ai"))
  ) {
    return "editorial";
  }

  if (
    /\b(corporate|ventures|capital|holdings|group|foundation|institute|bank|insurance|legal|law firm|real estate|architecture|automotive|logistics|manufacturing)\b/.test(
      text,
    ) ||
    (domain.includes("fintech") &&
      !/\b(saas|software|platform|api|sdk|app|wallet|workspace|dashboard|analytics|developer)\b/.test(
        text,
      ))
  ) {
    return "corporate";
  }

  if (
    pt === "saas" ||
    pt === "docs" ||
    pt === "workspace" ||
    domain.includes("saas") ||
    domain.includes("dev-tech") ||
    domain.includes("ai") ||
    (domain.includes("fintech") &&
      /\b(saas|software|platform|api|sdk|app|wallet|workspace|dashboard|analytics)\b/.test(text)) ||
    /\b(saas|software|platform|api|sdk|cloud|workspace|analytics|crm|workflow|automation|developer)\b/.test(
      text,
    )
  ) {
    if (
      pt === "brand-showcase" ||
      (/\b(hardware|device|headphone|camera|earbud|watch|drone|speaker|gadget|unboxing)\b/.test(
        text,
      ) &&
        !/\b(sdk|api|cli|cloud|saas)\b/.test(text))
    ) {
      return "landing";
    }
    return "saas";
  }

  return "landing";
}

const DOMAIN_SPEC_MAP = new Map<string, DesignSystemBucketSpec>(
  DESIGN_SYSTEM_DOMAIN_SPECS.map((s) => [s.id, s] as const),
);
const STYLE_SPEC_MAP = new Map<string, DesignSystemBucketSpec>(
  DESIGN_SYSTEM_STYLE_SPECS.map((s) => [s.id, s] as const),
);
const LAYOUT_SPEC_MAP = new Map<string, DesignSystemBucketSpec>(
  DESIGN_SYSTEM_LAYOUT_SPECS.map((s) => [s.id, s] as const),
);

function hexToRgbHsl(hex: string): { h: number; s: number; l: number } | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const num = parseInt(m[1]!, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return { h: 0, s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return { h: (h / 6) * 360, s, l };
}

function classifySingleHex(hex: string): Exclude<DesignSystemColorHue, ""> | null {
  const hsl = hexToRgbHsl(hex);
  if (!hsl) return null;
  if (hsl.s < 0.22 || hsl.l < 0.12 || hsl.l > 0.9) return "neutral";
  const deg = hsl.h;
  if (deg < 18 || deg >= 338) return "red";
  if (deg < 44) return "orange";
  if (deg < 75) return "yellow";
  if (deg < 168) return "green";
  if (deg < 252) return "blue";
  return "purple";
}

export function classifyDesignSystemHue(
  item: DesignSystemAssetSummary,
): Exclude<DesignSystemColorHue, ""> {
  const candidates: (string | undefined)[] = [
    item.previewTheme?.primary,
    ...item.previewSwatches
      .filter((s) => s.key !== "background" && s.key !== "surface" && s.key !== "secondary")
      .map((s) => s.value),
  ];
  for (const hex of candidates) {
    if (!hex) continue;
    const hue = classifySingleHex(hex);
    if (hue && hue !== "neutral") return hue;
  }
  return "neutral";
}

export function classifyDesignSystemFont(
  displayFont: string | undefined,
): Exclude<DesignSystemFontStyle, ""> {
  const fl = (displayFont || "").toLowerCase();
  if (
    /(serif|garamond|times|georgia|playfair|reckless|fraunces|canela|editorial|baskerville|caslon|bodoni|didot|newsreader|lora|merriweather|crimson|tiempos|gt super|ivy|freight|lyon|plantin|sabon|cambon|romie|migra)/.test(
      fl,
    )
  ) {
    return "serif";
  }
  if (
    /(display|grotesk|grotesque|monument|druk|clash|syne|unbounded|bricolage|outfit|sora|urbanist|cabinet|satoshi|general sans)/.test(
      fl,
    )
  ) {
    return "geometric";
  }
  return "sans";
}

function matchesKeywords(haystack: string, keywords: readonly string[]): boolean {
  for (const kw of keywords) {
    if (haystack.includes(kw)) return true;
  }
  return false;
}

function matchesBucketOrKeyword(
  haystack: string,
  value: string,
  specMap: ReadonlyMap<string, DesignSystemBucketSpec>,
): boolean {
  const clean = value.trim().toLowerCase();
  if (!clean) return true;
  const spec = specMap.get(clean);
  if (spec) return matchesKeywords(haystack, spec.keywords);
  return haystack.includes(clean);
}

function itemDomainHaystack(item: DesignSystemAssetSummary): string {
  const f = item.facets;
  if (f && ((f.domain?.length ?? 0) > 0 || (f.pageType?.length ?? 0) > 0)) {
    return [...(f.domain ?? []), ...(f.pageType ?? []), ...item.tags].join(" ").toLowerCase();
  }
  return [...item.tags, item.description].join(" ").toLowerCase();
}

function itemStyleHaystack(item: DesignSystemAssetSummary): string {
  const f = item.facets;
  if (f && (f.style?.length ?? 0) > 0) {
    return (f.style ?? []).join(" ").toLowerCase();
  }
  return [...item.tags, item.materialArchetype].join(" ").toLowerCase();
}

function itemLayoutHaystack(item: DesignSystemAssetSummary): string {
  const f = item.facets;
  if (f && (f.layout?.length ?? 0) > 0) {
    return [...(f.layout ?? []), ...(f.pageType ?? [])].join(" ").toLowerCase();
  }
  return item.tags.join(" ").toLowerCase();
}

export function isItemDarkTone(item: DesignSystemAssetSummary): boolean {
  if (item.taxonomy?.tone === "dark") return true;
  if (item.taxonomy?.tone === "light") return false;
  return (
    item.previewTheme?.isDark ??
    /dark|暗黑/i.test(`${item.materialArchetype} ${item.tags.join(" ")}`)
  );
}

export function matchesDesignSystemFilters(
  item: DesignSystemAssetSummary,
  filters: DesignSystemFilterState,
  query = "",
  legacyTag = "",
): boolean {
  const tax = item.taxonomy;
  if (filters.tone !== "all") {
    const isDark = isItemDarkTone(item);
    if (filters.tone === "dark" && !isDark) return false;
    if (filters.tone === "light" && isDark) return false;
  }

  if (filters.colorHue) {
    const resolvedHue = tax?.colorHue ?? classifyDesignSystemHue(item);
    if (resolvedHue !== filters.colorHue) return false;
  }

  if (filters.domain) {
    const domainHit =
      (tax?.domain?.includes(filters.domain as DesignSystemDomainId) ?? false) ||
      matchesBucketOrKeyword(itemDomainHaystack(item), filters.domain, DOMAIN_SPEC_MAP);
    if (!domainHit) return false;
  }

  if (filters.websiteCategory) {
    if (classifyDesignSystemWebsiteCategory(item) !== filters.websiteCategory) {
      return false;
    }
  }

  if (filters.style) {
    const styleHit =
      (tax?.style?.includes(filters.style as DesignSystemStyleId) ?? false) ||
      matchesBucketOrKeyword(itemStyleHaystack(item), filters.style, STYLE_SPEC_MAP);
    if (!styleHit) return false;
  }

  if (filters.layout) {
    const layoutHit =
      tax?.layout === filters.layout ||
      matchesBucketOrKeyword(itemLayoutHaystack(item), filters.layout, LAYOUT_SPEC_MAP);
    if (!layoutHit) return false;
  }

  if (filters.fontStyle) {
    const resolvedFont =
      tax?.fontStyle && tax.fontStyle !== "mono"
        ? tax.fontStyle
        : classifyDesignSystemFont(item.displayFont);
    if (resolvedFont !== filters.fontStyle) return false;
  }

  const facetValues = [
    ...(item.facets?.domain ?? []),
    ...(item.facets?.style ?? []),
    ...(item.facets?.layout ?? []),
    ...(item.facets?.mood ?? []),
    ...(item.facets?.pageType ?? []),
    ...(tax
      ? [
          tax.pageType,
          tax.heroMedium,
          tax.layout,
          tax.surfaceCraft,
          tax.fontStyle,
          tax.density,
          ...tax.domain,
          ...tax.style,
          ...(tax.uiPatterns ?? []),
          ...(tax.visualSummary ? [tax.visualSummary] : []),
        ]
      : []),
  ];

  if (legacyTag.trim()) {
    const tagQ = legacyTag.trim().toLowerCase();
    const tagHay =
      `${item.tags.join(" ")} ${facetValues.join(" ")} ${item.materialArchetype} ${item.description}`.toLowerCase();
    if (!tagHay.includes(tagQ)) return false;
  }

  const q = query.trim().toLowerCase();
  if (q) {
    const matched =
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      (item.liveUrl || "").toLowerCase().includes(q) ||
      item.displayFont.toLowerCase().includes(q) ||
      item.materialArchetype.toLowerCase().includes(q) ||
      item.tags.some((tag) => tag.toLowerCase().includes(q)) ||
      facetValues.some((tag) => tag.toLowerCase().includes(q));
    if (!matched) return false;
  }

  return true;
}

export interface DesignSystemFilterCounts {
  readonly colorHue: Record<string, number>;
  readonly domain: Record<string, number>;
  readonly websiteCategory: Record<string, number>;
  readonly style: Record<string, number>;
  readonly layout: Record<string, number>;
  readonly fontStyle: Record<string, number>;
}

/**
 * Computes per-option hit counts across all axes using cross-filtering
 * (each axis is counted after applying all OTHER active axes + search query).
 */
export function computeDesignSystemFilterCounts(
  items: readonly DesignSystemAssetSummary[],
  filters: DesignSystemFilterState,
  query = "",
): DesignSystemFilterCounts {
  const colorHue: Record<string, number> = {};
  const domain: Record<string, number> = {};
  const websiteCategory: Record<string, number> = {};
  const style: Record<string, number> = {};
  const layout: Record<string, number> = {};
  const fontStyle: Record<string, number> = {};

  for (const h of DESIGN_SYSTEM_HUE_SPECS) colorHue[h.id] = 0;
  for (const d of DESIGN_SYSTEM_DOMAIN_SPECS) domain[d.id] = 0;
  for (const c of DESIGN_SYSTEM_WEBSITE_CATEGORY_IDS) websiteCategory[c] = 0;
  for (const s of DESIGN_SYSTEM_STYLE_SPECS) style[s.id] = 0;
  for (const l of DESIGN_SYSTEM_LAYOUT_SPECS) layout[l.id] = 0;
  for (const f of DESIGN_SYSTEM_FONT_IDS) fontStyle[f] = 0;

  const baseFilters = (omit: keyof DesignSystemFilterState): DesignSystemFilterState => ({
    ...filters,
    [omit]: omit === "tone" ? "all" : "",
  });

  const withoutHue = baseFilters("colorHue");
  const withoutDomain = baseFilters("domain");
  const withoutWebsiteCategory = baseFilters("websiteCategory");
  const withoutStyle = baseFilters("style");
  const withoutLayout = baseFilters("layout");
  const withoutFont = baseFilters("fontStyle");

  for (const item of items) {
    const tax = item.taxonomy;
    if (matchesDesignSystemFilters(item, withoutHue, query)) {
      const hue = tax?.colorHue ?? classifyDesignSystemHue(item);
      colorHue[hue] = (colorHue[hue] ?? 0) + 1;
    }
    if (matchesDesignSystemFilters(item, withoutDomain, query)) {
      const hay = itemDomainHaystack(item);
      for (const opt of DESIGN_SYSTEM_DOMAIN_SPECS) {
        if ((tax?.domain?.includes(opt.id) ?? false) || matchesKeywords(hay, opt.keywords)) {
          domain[opt.id] = (domain[opt.id] ?? 0) + 1;
        }
      }
    }
    if (matchesDesignSystemFilters(item, withoutWebsiteCategory, query)) {
      const cat = classifyDesignSystemWebsiteCategory(item);
      websiteCategory[cat] = (websiteCategory[cat] ?? 0) + 1;
    }
    if (matchesDesignSystemFilters(item, withoutStyle, query)) {
      const hay = itemStyleHaystack(item);
      for (const opt of DESIGN_SYSTEM_STYLE_SPECS) {
        if ((tax?.style?.includes(opt.id) ?? false) || matchesKeywords(hay, opt.keywords)) {
          style[opt.id] = (style[opt.id] ?? 0) + 1;
        }
      }
    }
    if (matchesDesignSystemFilters(item, withoutLayout, query)) {
      const hay = itemLayoutHaystack(item);
      for (const opt of DESIGN_SYSTEM_LAYOUT_SPECS) {
        if (tax?.layout === opt.id || matchesKeywords(hay, opt.keywords)) {
          layout[opt.id] = (layout[opt.id] ?? 0) + 1;
        }
      }
    }
    if (matchesDesignSystemFilters(item, withoutFont, query)) {
      const fs =
        tax?.fontStyle && tax.fontStyle !== "mono"
          ? tax.fontStyle
          : classifyDesignSystemFont(item.displayFont);
      fontStyle[fs] = (fontStyle[fs] ?? 0) + 1;
    }
  }

  return { colorHue, domain, websiteCategory, style, layout, fontStyle };
}

export function countActiveDesignSystemFilters(filters: DesignSystemFilterState): number {
  let n = 0;
  if (filters.tone !== "all") n++;
  if (filters.colorHue) n++;
  if (filters.domain) n++;
  if (filters.websiteCategory) n++;
  if (filters.style) n++;
  if (filters.layout) n++;
  if (filters.fontStyle) n++;
  return n;
}

export function hasActiveDesignSystemFilters(
  filters: DesignSystemFilterState,
  query = "",
): boolean {
  return countActiveDesignSystemFilters(filters) > 0 || query.trim().length > 0;
}
