/**
 * Standalone, zero-UI-coupling Design Grounding Core for ODB & Loom (MCP-ready).
 *
 * Keeps deterministic plumbing minimal and safe while leaving creative choices to the AI:
 * 1. Bilingual fine-grained 13-dim taxonomy filtering with graceful soft-fallback relaxation
 *    (never crashes or dead-ends on overly narrow filters; returns a clear self-correction note).
 * 2. Per-track anti-repeat & layout/surfaceCraft diversity keys so results rotate naturally.
 * 3. Progressive disclosure helpers: lean search candidate cards vs. full 13-dim Craft Anatomy
 *    + auto-derived Anti-Pattern Red Lines for the chosen reference.
 * 4. Personal asset auto-recall safety guard (never auto-embeds `style-reference-only` items).
 */

import type {
  AppStyleId,
  AppViewTypeId,
  PersonalAssetTaxonomy,
  TaxonomyOptionSpec,
  UnifiedDensityId,
  WebAssetTaxonomy,
  WebFontStyleId,
  WebHeroMediumId,
  WebLayoutId,
  WebPageTypeId,
  WebSurfaceCraftId,
} from "@designpod/canvas-contracts/asset-taxonomy";
import {
  APP_STYLE_SPECS,
  APP_VIEW_TYPE_SPECS,
  matchTaxonomyOption,
  UNIFIED_COLOR_HUE_SPECS,
  UNIFIED_DOMAIN_SPECS,
  UNIFIED_STYLE_SPECS,
  UNIFIED_TONE_SPECS,
  WEB_FONT_STYLE_SPECS,
  WEB_HERO_MEDIUM_SPECS,
  WEB_LAYOUT_SPECS,
  WEB_PAGE_TYPE_SPECS,
  WEB_SURFACE_CRAFT_SPECS,
  WEB_SURFACE_SCOPE_SPECS,
  WEB_UI_PATTERN_SPECS,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";

export interface WebFineTaxonomyFilters {
  readonly pageType?: string | undefined;
  readonly heroMedium?: string | undefined;
  readonly surfaceCraft?: string | undefined;
  readonly layout?: string | undefined;
  readonly fontStyle?: string | undefined;
  readonly density?: string | undefined;
  readonly minScore?: number | undefined;
  readonly appStyle?: string | undefined;
  readonly viewType?: string | undefined;
}

export interface NormalizedWebFineFilters {
  readonly pageType?: WebPageTypeId;
  readonly heroMedium?: WebHeroMediumId;
  readonly surfaceCraft?: WebSurfaceCraftId;
  readonly layout?: WebLayoutId;
  readonly fontStyle?: WebFontStyleId;
  readonly density?: UnifiedDensityId;
  readonly minScore?: number;
  readonly appStyle?: AppStyleId;
  readonly viewType?: AppViewTypeId;
}

export interface SoftFilterResult<T> {
  readonly items: readonly T[];
  readonly strictCount: number;
  readonly relaxedFilters: readonly string[];
  readonly note?: string | undefined;
}

export interface CompactWebSearchCandidate {
  readonly id: string;
  readonly itemRef: string;
  readonly title: string;
  readonly scope: WebInspirationItem["scope"];
  readonly platform?: WebInspirationItem["platform"];
  readonly webScope?: WebInspirationItem["webScope"];
  readonly category: string;
  readonly tone?: string;
  readonly aestheticScore?: number;
  readonly craft?: {
    readonly pageType: WebPageTypeId;
    readonly heroMedium: WebHeroMediumId;
    readonly layout: WebLayoutId;
    readonly surfaceCraft: WebSurfaceCraftId;
    readonly fontStyle: WebFontStyleId;
    readonly density: UnifiedDensityId;
    readonly appStyle?: AppStyleId;
    readonly viewType?: AppViewTypeId;
    readonly components?: readonly string[];
    readonly uiPatterns?: readonly string[];
    readonly visualSummary?: string;
  };
  readonly styles?: readonly string[];
  readonly summary?: string;
  readonly thumbnailUrl: string;
  readonly liveUrl?: string;
  readonly sourceName: string;
}

const DENSITY_SPECS: readonly TaxonomyOptionSpec<UnifiedDensityId>[] = [
  {
    id: "airy",
    labelZh: "大留白呼吸感",
    labelEn: "Airy",
    aliases: ["大留白", "呼吸感", "宽松", "稀疏", "airy", "spacious", "generous", "minimal"],
  },
  {
    id: "comfortable",
    labelZh: "均衡舒适",
    labelEn: "Comfortable",
    aliases: ["均衡", "适中", "舒适", "标准", "comfortable", "balanced", "medium"],
  },
  {
    id: "compact",
    labelZh: "高密度紧凑",
    labelEn: "Compact",
    aliases: ["紧凑", "高密度", "密集", "信息密集", "compact", "dense", "tight"],
  },
];

const FILTER_LABELS_ZH: Readonly<Record<keyof NormalizedWebFineFilters, string>> = {
  pageType: "页面类型",
  heroMedium: "首屏主角",
  surfaceCraft: "表面工艺",
  layout: "版式结构",
  fontStyle: "字体气质",
  density: "留白密度",
  minScore: "最低审美分",
  appStyle: "应用风格",
  viewType: "页面形态",
};

/**
 * Relaxation order from least structural to most structural so the core page intent
 * (`pageType` / `viewType` / `layout`) is preserved longest when an overly narrow query yields too few hits.
 */
const RELAXATION_ORDER: readonly (keyof NormalizedWebFineFilters)[] = [
  "fontStyle",
  "density",
  "surfaceCraft",
  "heroMedium",
  "appStyle",
  "minScore",
  "layout",
  "viewType",
  "pageType",
];

function labelOf<T extends string>(
  id: T | undefined,
  specs: readonly TaxonomyOptionSpec<T>[],
): string | undefined {
  if (!id) return undefined;
  return specs.find((s) => s.id === id)?.labelZh ?? id;
}

export function asWebAssetTaxonomy(
  taxonomy: WebInspirationItem["taxonomy"],
): WebAssetTaxonomy | undefined {
  if (!taxonomy) return undefined;
  if (taxonomy.kind === "web" || taxonomy.kind === "design-system") {
    return taxonomy;
  }
  return undefined;
}

export function normalizeWebFineFilters(raw: WebFineTaxonomyFilters): NormalizedWebFineFilters {
  const pageType = matchTaxonomyOption(raw.pageType, WEB_PAGE_TYPE_SPECS) ?? undefined;
  const heroMedium = matchTaxonomyOption(raw.heroMedium, WEB_HERO_MEDIUM_SPECS) ?? undefined;
  const surfaceCraft = matchTaxonomyOption(raw.surfaceCraft, WEB_SURFACE_CRAFT_SPECS) ?? undefined;
  const layout = matchTaxonomyOption(raw.layout, WEB_LAYOUT_SPECS) ?? undefined;
  const fontStyle = matchTaxonomyOption(raw.fontStyle, WEB_FONT_STYLE_SPECS) ?? undefined;
  const density = matchTaxonomyOption(raw.density, DENSITY_SPECS) ?? undefined;
  const minScore =
    typeof raw.minScore === "number" && Number.isFinite(raw.minScore)
      ? Math.max(1, Math.min(9, Math.round(raw.minScore)))
      : undefined;
  const appStyle = matchTaxonomyOption(raw.appStyle, APP_STYLE_SPECS) ?? undefined;
  const viewType = matchTaxonomyOption(raw.viewType, APP_VIEW_TYPE_SPECS) ?? undefined;

  return {
    ...(pageType ? { pageType } : {}),
    ...(heroMedium ? { heroMedium } : {}),
    ...(surfaceCraft ? { surfaceCraft } : {}),
    ...(layout ? { layout } : {}),
    ...(fontStyle ? { fontStyle } : {}),
    ...(density ? { density } : {}),
    ...(minScore !== undefined ? { minScore } : {}),
    ...(appStyle ? { appStyle } : {}),
    ...(viewType ? { viewType } : {}),
  };
}

function itemMatchesFineFilters(
  item: { readonly taxonomy?: WebInspirationItem["taxonomy"] | undefined },
  filters: NormalizedWebFineFilters,
): boolean {
  const tax = asWebAssetTaxonomy(item.taxonomy);
  if (!tax) return false;
  if (filters.pageType && tax.pageType !== filters.pageType) return false;
  if (filters.heroMedium && tax.heroMedium !== filters.heroMedium) return false;
  if (filters.surfaceCraft && tax.surfaceCraft !== filters.surfaceCraft) return false;
  if (filters.layout && tax.layout !== filters.layout) return false;
  if (filters.fontStyle && tax.fontStyle !== filters.fontStyle) return false;
  if (filters.density && tax.density !== filters.density) return false;
  if (filters.appStyle && tax.appStyle !== filters.appStyle) return false;
  if (filters.viewType && tax.viewType !== filters.viewType) return false;
  if (filters.minScore !== undefined) {
    const score = typeof tax.aestheticScore === "number" ? tax.aestheticScore : 0;
    if (score < filters.minScore) return false;
  }
  return true;
}

/**
 * Applies structured 13-dim taxonomy filters with graceful soft-fallback relaxation:
 * if strict criteria match fewer than `minDesired` items, relaxes the least structural
 * filters one by one until enough strong candidates remain, returning an actionable
 * self-correction note so the AI never dead-ends on an empty result.
 */
export function applyWebFineFiltersWithSoftFallback<
  T extends { readonly taxonomy?: WebInspirationItem["taxonomy"] | undefined },
>(
  items: readonly T[],
  rawFilters: WebFineTaxonomyFilters,
  options?: { readonly minDesired?: number | undefined },
): SoftFilterResult<T> {
  const filters = normalizeWebFineFilters(rawFilters);
  const activeKeys = (Object.keys(filters) as Array<keyof NormalizedWebFineFilters>).filter(
    (k) => filters[k] !== undefined,
  );
  if (activeKeys.length === 0 || items.length === 0) {
    return { items, strictCount: items.length, relaxedFilters: [] };
  }

  const minDesired = Math.max(1, Math.min(options?.minDesired ?? 3, items.length));
  const strictMatches = items.filter((item) => itemMatchesFineFilters(item, filters));
  if (strictMatches.length >= minDesired) {
    return {
      items: strictMatches,
      strictCount: strictMatches.length,
      relaxedFilters: [],
    };
  }

  const remaining: Record<string, unknown> = { ...filters };
  const relaxed: Array<keyof NormalizedWebFineFilters> = [];
  let best: readonly T[] = strictMatches;

  for (const key of RELAXATION_ORDER) {
    if (remaining[key] === undefined) continue;
    delete remaining[key];
    relaxed.push(key);
    const candidateMatches =
      Object.keys(remaining).length === 0
        ? items
        : items.filter((item) =>
            itemMatchesFineFilters(item, remaining as NormalizedWebFineFilters),
          );
    if (candidateMatches.length > best.length) {
      best = candidateMatches;
    }
    if (best.length >= minDesired) {
      break;
    }
  }

  const relaxedLabels = relaxed.map((k) => FILTER_LABELS_ZH[k]).join("、");
  const note =
    strictMatches.length === 0
      ? `严格细标签条件未命中条目，已自动放宽「${relaxedLabels}」补齐 ${best.length} 条相近候选；你也可减少筛选条件或换词重搜。`
      : `严格细标签条件仅命中 ${strictMatches.length} 条，已自动放宽「${relaxedLabels}」补齐至 ${best.length} 条相近候选。`;

  return {
    items: best.length > 0 ? best : items,
    strictCount: strictMatches.length,
    relaxedFilters: relaxed,
    note,
  };
}

/**
 * Diversity grouping key upgraded to structural taxonomy (`tone + layout + surfaceCraft`)
 * so diversified candidate lists genuinely span distinct visual architectures.
 */
export function buildWebDiversityStyleKey(item: WebInspirationItem): string {
  const tax = asWebAssetTaxonomy(item.taxonomy);
  if (tax?.appStyle) {
    return `${tax.tone}:${tax.appStyle}:${tax.viewType ?? tax.layout}`;
  }
  if (tax) {
    return `${tax.tone}:${tax.layout}:${tax.surfaceCraft}`;
  }
  const tone = item.tone ?? "light";
  return `${tone}:${item.styles[0] ?? item.category}`;
}

/**
 * Track-isolated anti-repeat pool key so full-site, section, b-end, and mobile searches
 * each maintain their own rotation memory instead of evicting one another.
 */
export function buildWebAntiRepeatPoolKey(
  prefix: string,
  track: {
    readonly platform?: string | undefined;
    readonly webScope?: string | undefined;
    readonly scope?: string | undefined;
  },
): string {
  const bucket =
    track.platform === "mobile"
      ? "mobile"
      : track.webScope && track.webScope !== "all"
        ? track.webScope
        : track.scope && track.scope !== "all"
          ? track.scope
          : "all";
  return `web-insp:${prefix}:${bucket}`;
}

/**
 * Progressive Disclosure Step 1: Compact candidate card for search results so the
 * orchestrating AI scans 8+ options cheaply before expanding full craft anatomy on the chosen pick.
 */
export function formatCompactWebSearchCandidate(
  item: WebInspirationItem,
): CompactWebSearchCandidate {
  const tax = asWebAssetTaxonomy(item.taxonomy);
  const summary =
    tax?.visualSummary?.trim() ||
    (item.description ? item.description.trim().slice(0, 120) : undefined);

  return {
    id: item.id,
    itemRef: `inspiration:web:${item.id}`,
    title: item.title,
    scope: item.scope,
    ...(item.platform ? { platform: item.platform } : {}),
    ...(item.webScope ? { webScope: item.webScope } : {}),
    category: item.category,
    ...((tax?.tone ?? item.tone) ? { tone: tax?.tone ?? item.tone } : {}),
    ...(typeof tax?.aestheticScore === "number" ? { aestheticScore: tax.aestheticScore } : {}),
    ...(tax
      ? {
          craft: {
            pageType: tax.pageType,
            heroMedium: tax.heroMedium,
            layout: tax.layout,
            surfaceCraft: tax.surfaceCraft,
            fontStyle: tax.fontStyle,
            density: tax.density,
            ...(tax.appStyle ? { appStyle: tax.appStyle } : {}),
            ...(tax.viewType ? { viewType: tax.viewType } : {}),
            ...(tax.components?.length ? { components: tax.components.slice(0, 6) } : {}),
            ...(tax.uiPatterns?.length ? { uiPatterns: tax.uiPatterns.slice(0, 4) } : {}),
            ...(tax.visualSummary ? { visualSummary: tax.visualSummary } : {}),
          },
        }
      : { styles: item.styles.slice(0, 3) }),
    ...(summary ? { summary } : {}),
    thumbnailUrl: item.thumbnailUrl,
    ...(item.liveUrl ? { liveUrl: item.liveUrl } : {}),
    sourceName: item.sourceName,
  };
}

/**
 * Derives 2–3 concrete, craft-specific Anti-Pattern Red Lines from structured 13-dim taxonomy.
 * Industry benchmarks (Superdesign / Impeccable / Anthropic) consistently show targeted negative
 * constraints prevent regression to generic AI-slop templates far better than vague praise.
 */
export function deriveWebAntiPatternRedLines(tax: WebAssetTaxonomy): readonly string[] {
  const rules: string[] = [];

  if (tax.appStyle === "liquid-glass") {
    rules.push(
      "液态玻璃仅用于核心浮层/控制舱与媒体条，必须保住文字对比度与 1px 高光折射描边，禁止整屏糊成一团失焦白雾。",
    );
  } else if (tax.appStyle === "soft-aurora") {
    rules.push(
      "弥散柔光只作底层轻柔渐变氛围场，前景数据卡必须干净高可读，禁止高饱和刺眼彩虹霓虹块。",
    );
  } else if (tax.appStyle === "tactile-skeuo") {
    rules.push(
      "轻拟物保持单向 45° 受光与微高光/内凹刻度，禁止把表单列表退化成 2010 年重金属贴图或纯平白框。",
    );
  } else if (tax.appStyle === "precision-ui") {
    rules.push(
      "精密工程风格坚持 1px 细线分隔与等宽对齐（tabular-nums），禁止大圆角重投影气泡卡片。",
    );
  } else if (tax.appStyle === "editorial") {
    rules.push("纸感编辑风格保持暖白纸底、衬线标题与克制墨色，禁止退回冷灰通用后台模板。");
  } else if (tax.appStyle === "playful-pop") {
    rules.push("波普撞色控制在 1–2 个高识别强调色与清晰状态徽章内，禁止全屏杂乱色块互抢重心。");
  } else if (tax.appStyle === "neobrutalism") {
    rules.push("新粗野坚持干脆粗边框与硬偏移阴影，禁止混入柔焦毛玻璃与淡灰投影。");
  } else if (tax.surfaceCraft === "flat-open" || tax.surfaceCraft === "hairline-grid") {
    rules.push("禁止把每个区块都包进重阴影、大圆角的通用小卡片；坚持通透开放或 1px 极细线分界。");
  } else if (tax.surfaceCraft === "paper-grain") {
    rules.push("禁止使用高饱和赛博霓虹光晕或生硬纯黑纯白高反差，保持纸感温润材质与克制墨色。");
  } else if (tax.surfaceCraft === "frosted-glass") {
    rules.push("磨砂层仅用于关键悬浮层或导航，禁止全页过度堆叠模糊卡片导致文字对比度下降。");
  } else if (tax.surfaceCraft === "brutalist-border") {
    rules.push("禁止退回柔和渐变和淡灰圆角模板，保持干脆硬边框与明确区块切割。");
  }

  if (tax.tone === "light" && tax.density === "airy") {
    rules.push(
      "严禁套用紫蓝渐变发光背景或堆砌假数据指标（如 99.9% / 10,000+），用大留白与字阶立住高级感。",
    );
  } else if (tax.tone === "dark" && tax.surfaceCraft !== "glow-gradient") {
    rules.push("深色底保持克制层次与细微明度差，禁止滥用高饱和炫光和花哨霓虹描边。");
  }

  if (tax.fontStyle === "serif") {
    rules.push("标题保持编辑部衬线体的克制字重与呼吸感，禁止退回粗黑体 PPT 大字。");
  } else if (tax.heroMedium === "typography-led") {
    rules.push("首屏靠巨型字阶比例与留白撑起焦点，禁止硬塞多余装饰图标或廉价配图稀释重心。");
  }

  if (rules.length < 2) {
    rules.push("严禁退回通用三列圆角卡片 + 紫蓝渐变 AI 模板脸，严格对齐上述版式、工艺与留白密度。");
  }

  return rules.slice(0, 3);
}

/**
 * Progressive Disclosure Step 2: Full 13-dim Craft Anatomy + Auto-Derived Anti-Pattern Red Lines
 * for the chosen reference(s), ready to feed into any webpage generator or external MCP client.
 */
export function buildWebReferenceCraftBrief(
  item: Pick<
    WebInspirationItem,
    "title" | "scope" | "category" | "styles" | "description" | "liveUrl" | "taxonomy"
  >,
  options?: {
    readonly index?: number | undefined;
    readonly roleLabel?: string | undefined;
    readonly hasBoundDesignSystem?: boolean | undefined;
  },
): string {
  const tax = asWebAssetTaxonomy(item.taxonomy);
  const idxPrefix = options?.index !== undefined ? `${options.index}. ` : "";
  const isAppReference = Boolean(tax?.appStyle || tax?.viewType);
  const defaultRole = isAppReference
    ? options?.hasBoundDesignSystem
      ? "应用骨骼参考（学交互结构、页面形态与组件排布；配色字体严格听已绑定设计规范）"
      : "应用界面全屏参考（学页面形态、组件排布、表面工艺与层次节奏）"
    : item.scope === "module"
      ? "局部模块参考（仅借此区块的组件排布与交互结构）"
      : options?.hasBoundDesignSystem
        ? "主整站骨骼参考（学全局构图、首屏比例与留白节奏；配色与字体严格听已绑定设计规范）"
        : "主整站参考（统筹全局构图、首屏比例、表面工艺、色彩与留白节奏）";
  const roleTag = options?.roleLabel ?? defaultRole;

  const lines: string[] = [`${idxPrefix}《${item.title}》[${roleTag}]`];

  if (tax) {
    const toneLabel = labelOf(tax.tone, UNIFIED_TONE_SPECS);
    const hueLabel = labelOf(tax.colorHue, UNIFIED_COLOR_HUE_SPECS);
    const scopeLabel = labelOf(tax.surfaceScope, WEB_SURFACE_SCOPE_SPECS);
    const pageLabel = labelOf(tax.pageType, WEB_PAGE_TYPE_SPECS);
    const heroLabel = labelOf(tax.heroMedium, WEB_HERO_MEDIUM_SPECS);
    const layoutLabel = labelOf(tax.layout, WEB_LAYOUT_SPECS);
    const craftLabel = labelOf(tax.surfaceCraft, WEB_SURFACE_CRAFT_SPECS);
    const fontLabel = labelOf(tax.fontStyle, WEB_FONT_STYLE_SPECS);
    const densityLabel = labelOf(tax.density, DENSITY_SPECS);
    const appStyleLabel = labelOf(tax.appStyle, APP_STYLE_SPECS);
    const viewTypeLabel = labelOf(tax.viewType, APP_VIEW_TYPE_SPECS);
    const domainLabels = (tax.domain ?? [])
      .map((d) => labelOf(d, UNIFIED_DOMAIN_SPECS))
      .filter(Boolean)
      .join("/");
    const styleLabels = (tax.style ?? [])
      .map((s) => labelOf(s, UNIFIED_STYLE_SPECS))
      .filter(Boolean)
      .join("/");
    const patternLabels = (tax.uiPatterns ?? [])
      .map((p) => labelOf(p, WEB_UI_PATTERN_SPECS))
      .filter(Boolean)
      .join("、");
    const appComponentLabels = (tax.components ?? []).filter(Boolean).join("、");

    const scoreNote =
      typeof tax.aestheticScore === "number" ? `审美评级 ${tax.aestheticScore}/9` : undefined;
    const toneHue = [toneLabel, hueLabel].filter(Boolean).join("/");
    const anatomyParts = [
      scopeLabel,
      pageLabel,
      toneHue || undefined,
      densityLabel,
      scoreNote,
    ].filter(Boolean);
    if (anatomyParts.length > 0) {
      lines.push(`   - 13 维工艺解剖：${anatomyParts.join(" · ")}`);
    }
    const skeletonParts = [
      heroLabel ? `首屏主角「${heroLabel}」` : undefined,
      layoutLabel ? `版式「${layoutLabel}」` : undefined,
      craftLabel ? `表面工艺「${craftLabel}」` : undefined,
      fontLabel ? `字体「${fontLabel}」` : undefined,
    ].filter(Boolean);
    if (skeletonParts.length > 0) {
      lines.push(`   - 核心视觉骨架：${skeletonParts.join(" · ")}`);
    }
    const extras: string[] = [];
    if (appStyleLabel) extras.push(`应用风格=${appStyleLabel}`);
    if (viewTypeLabel) extras.push(`页面形态=${viewTypeLabel}`);
    if (appComponentLabels) extras.push(`核心组件=${appComponentLabels}`);
    if (domainLabels) extras.push(`行业=${domainLabels}`);
    if (styleLabels) extras.push(`气质=${styleLabels}`);
    if (!appComponentLabels && patternLabels) extras.push(`关键组件=${patternLabels}`);
    if (extras.length > 0) {
      lines.push(`   - 细项特征：${extras.join(" · ")}`);
    }
    if (tax.visualSummary) {
      lines.push(`   - 画面大白话：${tax.visualSummary}`);
    } else if (item.description?.trim()) {
      lines.push(`   - 参考描述：${item.description.trim().slice(0, 180)}`);
    }
    const redLines = deriveWebAntiPatternRedLines(tax);
    lines.push(`   - 反面红线（必须避开）：${redLines.join(" ")}`);
  } else {
    const styles = item.styles ?? [];
    const styleStr = styles.length > 0 ? styles.join("/") : "克制现代";
    const descPart = item.description ? ` — ${item.description.trim().slice(0, 180)}` : "";
    lines.push(`   - 站点特征：${item.category} · ${styleStr}${descPart}`);
  }

  return lines.join("\n");
}

/**
 * Safety guard for background personal-asset auto-recall:
 * prevents style-only reference screenshots saved in the user's personal library from being
 * silently embedded as `<img src="...">` product photos (explicit AI/user requests still win).
 */
const EXPLICIT_EMBEDDABLE_ROLES = new Set([
  "brand-logo",
  "real-product",
  "ui-screenshot",
  "people-team",
  "brand-document",
]);

export function isPersonalAssetAutoEmbeddable(asset: {
  readonly taxonomy?: PersonalAssetTaxonomy | undefined;
  readonly source?:
    | { readonly origin?: string | undefined; readonly url?: string | undefined }
    | undefined;
}): boolean {
  const tax = asset.taxonomy;
  if (tax?.assetRole === "style-reference-only") return false;
  if (tax?.slotFit === "not-for-embed") return false;
  const origin = asset.source?.origin;
  const isSavedReferenceOrigin =
    origin === "inspiration" ||
    origin === "browser-capture" ||
    origin === "canvas-output" ||
    Boolean(asset.source?.url?.trim());
  if (isSavedReferenceOrigin && (!tax || !EXPLICIT_EMBEDDABLE_ROLES.has(tax.assetRole))) {
    return false;
  }
  return true;
}
