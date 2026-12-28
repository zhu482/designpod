import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "../design-query-engine.js";
import type { MotionPreviewOptions } from "./motion-preview-html.js";
import { buildMotionPreviewHtml } from "./motion-preview-html.js";
import { resolveInspirationResourceDir } from "./seed-import.js";

export const MOTION_CATEGORIES = [
  "typography",
  "media-showcase",
  "transitions",
  "surfaces-optics",
  "data-callouts",
  "camera-spatial",
  "interactions",
] as const;
export type MotionCategory = (typeof MOTION_CATEGORIES)[number];

export const MOTION_CONTENT_SHAPES = [
  "headline-only",
  "before-after-pair",
  "feature-to-metric-pair",
  "multi-item-cards",
  "single-hero-media",
  "single-kpi-number",
  "nav-links-or-icons",
  "action-button",
  "sortable-list",
  "logo-or-gallery-strip",
  "metric-series",
  "overlay-sheet",
] as const;
export type MotionContentShape = (typeof MOTION_CONTENT_SHAPES)[number];

export const MOTION_NARRATIVE_JOBS = [
  "prove-contrast",
  "reveal-payoff",
  "unpack-steps",
  "focus-on-detail",
  "elevate-number",
  "reward-interaction",
  "establish-atmosphere",
  "organize-items",
] as const;
export type MotionNarrativeJob = (typeof MOTION_NARRATIVE_JOBS)[number];

export const MOTION_ENERGY_ROLES = ["signature", "choreographed", "micro"] as const;
export type MotionEnergyRole = (typeof MOTION_ENERGY_ROLES)[number];

export const MOTION_FOOTPRINTS = [
  "full-viewport",
  "section-block",
  "card-unit",
  "inline-control",
] as const;
export type MotionFootprint = (typeof MOTION_FOOTPRINTS)[number];

export const MOTION_MEDIUMS = ["web", "slides", "video", "app"] as const;
export type MotionMedium = (typeof MOTION_MEDIUMS)[number];

export const MOTION_DRIVERS = ["timeline", "scroll", "pointer", "click"] as const;
export type MotionDriver = (typeof MOTION_DRIVERS)[number];

export const MOTION_PLACEMENTS = [
  "hero",
  "section",
  "card",
  "nav",
  "modal",
  "control",
  "inline",
  "full-bleed",
] as const;
export type MotionPlacement = (typeof MOTION_PLACEMENTS)[number];

export const MOTION_INTENTS = [
  "reveal",
  "compare",
  "morph",
  "navigate",
  "feedback",
  "showcase",
  "callout",
  "scroll-story",
  "reorder",
] as const;
export type MotionIntent = (typeof MOTION_INTENTS)[number];

export const MOTION_ASSET_REQUIREMENTS = [
  "none",
  "single-image",
  "multi-image",
  "cutout-png",
  "dual-aligned-image",
  "data-series",
  "video-frames",
] as const;
export type MotionAssetRequirement = (typeof MOTION_ASSET_REQUIREMENTS)[number];

export const MOTION_FEELS = ["heavy", "crisp", "smooth", "fluid", "light"] as const;
export type MotionFeel = (typeof MOTION_FEELS)[number];

export const MOTION_RISK_TIERS = ["safe", "conditional", "gated"] as const;
export type MotionRiskTier = (typeof MOTION_RISK_TIERS)[number];

export const MOTION_ENGINES = [
  "css",
  "vanilla-js",
  "vanilla-svg",
  "canvas-2d",
  "gsap",
  "webgl-ogl",
  "threejs",
] as const;
export type MotionEngine = (typeof MOTION_ENGINES)[number];

export const MOTION_TARGETS = ["html", "react", "vue"] as const;
export type MotionTarget = (typeof MOTION_TARGETS)[number];

export interface MotionSlotSpec {
  readonly key: string;
  readonly type: "text" | "text-list" | "image" | "image-list" | "data-array" | "html";
  readonly required: boolean;
  readonly description?: string | undefined;
}

export interface MotionParamSpec {
  readonly type: "number" | "string" | "boolean";
  readonly default: number | string | boolean;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly description?: string | undefined;
}

export interface MotionRuntimeSpec {
  readonly engine: MotionEngine;
  readonly dependencies: readonly string[];
  readonly supports_progress_t: boolean;
  readonly fallback: string;
  readonly perf_budget?: string | undefined;
}

export interface MotionItemMeta {
  readonly id: string;
  readonly name: string;
  readonly name_en?: string | undefined;
  readonly category: MotionCategory;
  readonly content_shape?: MotionContentShape | undefined;
  readonly narrative_jobs?: readonly MotionNarrativeJob[] | undefined;
  readonly energy_role?: MotionEnergyRole | undefined;
  readonly footprint?: MotionFootprint | undefined;
  readonly tags: readonly string[];
  readonly mediums?: readonly MotionMedium[] | undefined;
  readonly drivers: readonly MotionDriver[];
  readonly placements?: readonly MotionPlacement[] | undefined;
  readonly intents?: readonly MotionIntent[] | undefined;
  readonly requires_assets: readonly MotionAssetRequirement[];
  readonly feel: MotionFeel;
  readonly quality_score: number;
  readonly risk_tier: MotionRiskTier;
  readonly summary: string;
  readonly use_when?: readonly string[] | undefined;
  readonly avoid_when?: readonly string[] | undefined;
  readonly runtime: MotionRuntimeSpec;
  readonly tokens_contract: readonly string[];
  readonly slots: readonly MotionSlotSpec[];
  readonly params?: Readonly<Record<string, MotionParamSpec>> | undefined;
  readonly files: {
    readonly template: string;
    readonly demo?: string | undefined;
  };
  readonly media?:
    | {
        readonly poster?: string | undefined;
        readonly preview?: string | undefined;
      }
    | undefined;
  readonly provenance?:
    | {
        readonly kind: "original" | "mit-adapted" | "reference-distilled";
        readonly license?: string | undefined;
        readonly inspiration?: string | undefined;
        readonly author?: string | undefined;
      }
    | undefined;
}

export interface MotionIndexEntry {
  readonly id: string;
  readonly name: string;
  readonly name_en?: string | undefined;
  readonly category: MotionCategory;
  readonly content_shape?: MotionContentShape | undefined;
  readonly narrative_jobs?: readonly MotionNarrativeJob[] | undefined;
  readonly energy_role?: MotionEnergyRole | undefined;
  readonly footprint?: MotionFootprint | undefined;
  readonly tags: readonly string[];
  readonly mediums: readonly MotionMedium[];
  readonly drivers: readonly MotionDriver[];
  readonly placements?: readonly MotionPlacement[] | undefined;
  readonly intents?: readonly MotionIntent[] | undefined;
  readonly requires_assets: readonly MotionAssetRequirement[];
  readonly feel: MotionFeel;
  readonly quality_score: number;
  readonly risk_tier: MotionRiskTier;
  readonly summary: string;
  readonly use_when?: readonly string[] | undefined;
  readonly engine: MotionEngine;
  readonly dependencies: readonly string[];
  readonly supports_progress_t: boolean;
  readonly slot_keys: readonly string[];
  readonly poster?: string | undefined;
  readonly preview?: string | undefined;
}

export interface MotionSearchItem extends MotionIndexEntry {
  readonly origin: "bundled" | "overlay";
}

export interface MotionFacetCount {
  readonly value: string;
  readonly count: number;
}

export interface MotionFacetsResponse {
  readonly total: number;
  readonly categories: readonly MotionFacetCount[];
  readonly content_shapes: readonly MotionFacetCount[];
  readonly narrative_jobs: readonly MotionFacetCount[];
  readonly energy_roles: readonly MotionFacetCount[];
  readonly footprints: readonly MotionFacetCount[];
  readonly mediums: readonly MotionFacetCount[];
  readonly drivers: readonly MotionFacetCount[];
  readonly placements: readonly MotionFacetCount[];
  readonly intents: readonly MotionFacetCount[];
  readonly requires_assets: readonly MotionFacetCount[];
  readonly feels: readonly MotionFacetCount[];
  readonly risk_tiers: readonly MotionFacetCount[];
}

export interface MotionSearchInput {
  readonly q?: string | undefined;
  readonly category?: string | undefined;
  readonly contentShape?: string | undefined;
  readonly narrativeJob?: string | undefined;
  readonly energyRole?: string | undefined;
  readonly footprint?: string | undefined;
  /** Advisory soft boost only — never hides adaptable cross-medium blocks. */
  readonly medium?: string | undefined;
  readonly driver?: string | undefined;
  readonly placement?: string | undefined;
  readonly intent?: string | undefined;
  readonly feel?: string | undefined;
  readonly riskTier?: string | undefined;
  readonly availableAssets?: readonly string[] | undefined;
  readonly supportsProgressT?: boolean | undefined;
  readonly minScore?: number | undefined;
  readonly diversify?: boolean | undefined;
  readonly seed?: number | undefined;
  readonly limit?: number | undefined;
}

export interface MotionSearchResult {
  readonly total: number;
  readonly filteredTotal: number;
  readonly items: readonly MotionSearchItem[];
  readonly categories: readonly MotionFacetCount[];
  readonly relaxedFilters?: readonly string[] | undefined;
  readonly appliedFilters: {
    readonly q?: string | undefined;
    readonly category?: MotionCategory | undefined;
    readonly contentShape?: MotionContentShape | undefined;
    readonly narrativeJob?: MotionNarrativeJob | undefined;
    readonly energyRole?: MotionEnergyRole | undefined;
    readonly footprint?: MotionFootprint | undefined;
    readonly medium?: MotionMedium | undefined;
    readonly driver?: MotionDriver | undefined;
    readonly placement?: MotionPlacement | undefined;
    readonly intent?: MotionIntent | undefined;
    readonly feel?: MotionFeel | undefined;
    readonly riskTier?: MotionRiskTier | undefined;
    readonly availableAssets?: readonly MotionAssetRequirement[] | undefined;
    readonly supportsProgressT?: boolean | undefined;
    readonly minScore: number;
  };
}

export interface MotionCastSectionInput {
  readonly name: string;
  readonly contentShape?: string | undefined;
  readonly narrativeJob?: string | undefined;
  readonly q?: string | undefined;
  readonly availableAssets?: readonly string[] | undefined;
  readonly preferredEnergy?: string | undefined;
  readonly footprint?: string | undefined;
}

export interface MotionCastAssignment {
  readonly section: string;
  readonly decision: "assigned" | "keep-static";
  readonly reason: string;
  readonly block?: MotionSearchItem | undefined;
}

export interface MotionCastPlanInput {
  readonly sections: readonly MotionCastSectionInput[];
  readonly preferredFeel?: string | undefined;
  readonly maxSignatures?: number | undefined;
  readonly maxChoreographed?: number | undefined;
  readonly maxMicro?: number | undefined;
  readonly supportsProgressT?: boolean | undefined;
  readonly diversify?: boolean | undefined;
  readonly seed?: number | undefined;
}

export interface MotionCastPlanResult {
  readonly lockedFeel: MotionFeel | null;
  readonly budget: {
    readonly signaturesUsed: number;
    readonly maxSignatures: number;
    readonly choreographedUsed: number;
    readonly maxChoreographed: number;
    readonly microUsed: number;
    readonly maxMicro: number;
    readonly quietCount: number;
    readonly totalSections: number;
  };
  readonly pacingRule: string;
  readonly assignments: readonly MotionCastAssignment[];
}

export interface MotionItemDetail {
  readonly meta: MotionItemMeta;
  readonly templateHtml: string;
  readonly requestedTarget: MotionTarget;
  readonly adapterHint?: string | undefined;
  readonly adaptationContract: string;
  readonly hasDemo: boolean;
  readonly origin: "bundled" | "overlay";
}

const MOTION_ID_RE = /^mb-[a-z0-9-]+$/;
const DEFAULT_MIN_QUALITY_SCORE = 8.0;

const CATEGORY_SET = new Set<string>(MOTION_CATEGORIES);
const CONTENT_SHAPE_SET = new Set<string>(MOTION_CONTENT_SHAPES);
const NARRATIVE_JOB_SET = new Set<string>(MOTION_NARRATIVE_JOBS);
const ENERGY_ROLE_SET = new Set<string>(MOTION_ENERGY_ROLES);
const FOOTPRINT_SET = new Set<string>(MOTION_FOOTPRINTS);
const MEDIUM_SET = new Set<string>(MOTION_MEDIUMS);
const DRIVER_SET = new Set<string>(MOTION_DRIVERS);
const PLACEMENT_SET = new Set<string>(MOTION_PLACEMENTS);
const INTENT_SET = new Set<string>(MOTION_INTENTS);
const ASSET_SET = new Set<string>(MOTION_ASSET_REQUIREMENTS);
const FEEL_SET = new Set<string>(MOTION_FEELS);
const RISK_SET = new Set<string>(MOTION_RISK_TIERS);
const TARGET_SET = new Set<string>(MOTION_TARGETS);

/**
 * Motion-specific bilingual synonym clusters supplementing design-query-engine
 * so Chinese and English motion queries match functional motion blocks cleanly.
 */
const MOTION_SYNONYM_CLUSTERS: readonly (readonly string[])[] = [
  [
    "排版",
    "标题",
    "文字",
    "字体",
    "揭幕",
    "裁切",
    "typography",
    "kinetic",
    "headline",
    "line",
    "mask",
    "title",
  ],
  [
    "透视",
    "拆解",
    "液态",
    "液体",
    "液滴",
    "双图",
    "内部",
    "结构",
    "xray",
    "x-ray",
    "liquid",
    "gooey",
    "reveal",
    "cutaway",
    "product",
  ],
  [
    "转场",
    "扩张",
    "视口",
    "全屏",
    "切屏",
    "过渡",
    "portal",
    "clip",
    "transition",
    "expand",
    "hero",
    "cinema",
  ],
  [
    "探照灯",
    "聚光灯",
    "边框",
    "发光",
    "光束",
    "高光",
    "卡片",
    "网格",
    "光学",
    "flashlight",
    "spotlight",
    "border",
    "optics",
    "bento",
    "glow",
  ],
  [
    "数据",
    "图表",
    "柱状",
    "指标",
    "条形",
    "递增",
    "计数",
    "标注",
    "data",
    "chart",
    "bar",
    "metric",
    "kpi",
    "callout",
    "counter",
  ],
  [
    "横滚",
    "横移",
    "画卷",
    "卷轴",
    "摄影机",
    "空间",
    "视差",
    "倾斜",
    "惯性",
    "horizontal",
    "reel",
    "camera",
    "spatial",
    "scroll",
    "velocity",
    "skew",
  ],
  [
    "抽屉",
    "弹窗",
    "弹层",
    "弹簧",
    "手势",
    "交互",
    "可打断",
    "微交互",
    "drawer",
    "sheet",
    "spring",
    "interactive",
    "interruptible",
    "modal",
    "panel",
  ],
  [
    "翻面",
    "翻转",
    "卡片翻转",
    "双面",
    "结论",
    "成果",
    "3d",
    "flip",
    "card-flip",
    "outcome",
    "bento",
    "specular",
  ],
  [
    "堆叠",
    "叠卡",
    "层叠",
    "粘性",
    "滚轮叙事",
    "分步",
    "stacking",
    "stack",
    "sticky",
    "story",
    "cards",
  ],
  ["夹图", "撑开", "图文", "文字展开", "between", "media-between-text", "split-open", "editorial"],
  [
    "变形",
    "原位展开",
    "共享元素",
    "详情弹窗",
    "morph",
    "morphing",
    "dialog",
    "shared-layout",
    "flip-layout",
    "app-store",
  ],
  ["dock", "底部栏", "导航栏", "缩放栏", "macos", "magnify", "toolbar", "nav", "icons"],
  ["磁吸", "吸附", "跟随按钮", "magnetic", "attract", "cta", "button"],
  [
    "对比",
    "前后",
    "拉杆",
    "擦除",
    "分割线",
    "before-after",
    "compare",
    "comparison",
    "slider",
    "scrub",
  ],
  ["长按", "蓄力", "防误触", "确认按钮", "hold", "confirm", "press", "destructive"],
  ["拖拽", "重排", "排序", "列表", "drag", "reorder", "sortable", "list"],
  [
    "数字",
    "滚轮数字",
    "机械计数器",
    "定价",
    "跳动",
    "sliding-number",
    "ticker",
    "odometer",
    "pricing",
    "number",
  ],
  [
    "可变字体",
    "字重",
    "距感",
    "variable-font",
    "proximity",
    "weight",
    "hover-text",
    "letter-swap",
    "3d-swap",
    "text-morph",
  ],
  ["跑马灯", "无限滚动", "logo墙", "作品条", "marquee", "infinite-slider", "carousel", "gallery"],
  ["毛玻璃", "渐进模糊", "景深模糊", "progressive-blur", "backdrop", "blur-card", "glass"],
];

interface LoadedCatalogItem {
  readonly entry: MotionSearchItem;
  readonly itemDir: string;
}

interface MotionIndexFile {
  readonly version?: string | undefined;
  readonly items?: readonly MotionIndexEntry[] | undefined;
}

export function isMotionCategory(value: string | undefined): value is MotionCategory {
  return typeof value === "string" && CATEGORY_SET.has(value);
}

export function isMotionContentShape(value: string | undefined): value is MotionContentShape {
  return typeof value === "string" && CONTENT_SHAPE_SET.has(value);
}

export function isMotionNarrativeJob(value: string | undefined): value is MotionNarrativeJob {
  return typeof value === "string" && NARRATIVE_JOB_SET.has(value);
}

export function isMotionEnergyRole(value: string | undefined): value is MotionEnergyRole {
  return typeof value === "string" && ENERGY_ROLE_SET.has(value);
}

export function isMotionFootprint(value: string | undefined): value is MotionFootprint {
  return typeof value === "string" && FOOTPRINT_SET.has(value);
}

export function isMotionMedium(value: string | undefined): value is MotionMedium {
  return typeof value === "string" && MEDIUM_SET.has(value);
}

export function isMotionDriver(value: string | undefined): value is MotionDriver {
  return typeof value === "string" && DRIVER_SET.has(value);
}

export function isMotionPlacement(value: string | undefined): value is MotionPlacement {
  return typeof value === "string" && PLACEMENT_SET.has(value);
}

export function isMotionIntent(value: string | undefined): value is MotionIntent {
  return typeof value === "string" && INTENT_SET.has(value);
}

export function isMotionAssetRequirement(
  value: string | undefined,
): value is MotionAssetRequirement {
  return typeof value === "string" && ASSET_SET.has(value);
}

export function isMotionFeel(value: string | undefined): value is MotionFeel {
  return typeof value === "string" && FEEL_SET.has(value);
}

export function isMotionRiskTier(value: string | undefined): value is MotionRiskTier {
  return typeof value === "string" && RISK_SET.has(value);
}

export function isMotionTarget(value: string | undefined): value is MotionTarget {
  return typeof value === "string" && TARGET_SET.has(value);
}

function resolveBundledMotionDir(resourcesDir?: string | null): string | null {
  const inspDir = resolveInspirationResourceDir(resourcesDir);
  if (inspDir) {
    const candidate = path.join(inspDir, "motion");
    if (fs.existsSync(candidate)) return candidate;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 7; i += 1) {
    const candidate = path.join(dir, "resources", "inspiration", "motion");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function toIndexEntryFromMeta(meta: MotionItemMeta): MotionIndexEntry {
  return {
    id: meta.id,
    name: meta.name,
    ...(meta.name_en ? { name_en: meta.name_en } : {}),
    category: meta.category,
    ...(meta.content_shape ? { content_shape: meta.content_shape } : {}),
    ...(Array.isArray(meta.narrative_jobs) ? { narrative_jobs: meta.narrative_jobs } : {}),
    ...(meta.energy_role ? { energy_role: meta.energy_role } : {}),
    ...(meta.footprint ? { footprint: meta.footprint } : {}),
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    mediums: Array.isArray(meta.mediums) ? meta.mediums : ["web"],
    drivers: meta.drivers,
    placements: Array.isArray(meta.placements) ? meta.placements : [],
    intents: Array.isArray(meta.intents) ? meta.intents : [],
    requires_assets: meta.requires_assets,
    feel: meta.feel,
    quality_score: meta.quality_score,
    risk_tier: meta.risk_tier,
    summary: meta.summary,
    use_when: Array.isArray(meta.use_when) ? meta.use_when : [],
    engine: meta.runtime?.engine ?? "vanilla-js",
    dependencies: Array.isArray(meta.runtime?.dependencies) ? meta.runtime.dependencies : [],
    supports_progress_t: Boolean(meta.runtime?.supports_progress_t),
    slot_keys: Array.isArray(meta.slots) ? meta.slots.map((slot) => slot.key) : [],
    ...(meta.media?.poster ? { poster: `items/${meta.id}/${meta.media.poster}` } : {}),
    ...(meta.media?.preview ? { preview: `items/${meta.id}/${meta.media.preview}` } : {}),
  };
}

function loadItemsFromRoot(rootDir: string, origin: "bundled" | "overlay"): LoadedCatalogItem[] {
  const itemsRoot = path.join(rootDir, "items");
  const indexPath = path.join(rootDir, "index.json");

  if (fs.existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8")) as MotionIndexFile;
      if (Array.isArray(parsed.items)) {
        const loaded: LoadedCatalogItem[] = [];
        for (const raw of parsed.items) {
          if (!raw || typeof raw.id !== "string" || !MOTION_ID_RE.test(raw.id)) continue;
          const itemDir = path.join(itemsRoot, raw.id);
          if (!fs.existsSync(path.join(itemDir, "meta.json"))) continue;
          loaded.push({
            entry: { ...raw, origin },
            itemDir,
          });
        }
        return loaded;
      }
    } catch {
      // Fall through to directory scan if index.json is malformed.
    }
  }

  if (!fs.existsSync(itemsRoot)) return [];
  const loaded: LoadedCatalogItem[] = [];
  for (const dirent of fs.readdirSync(itemsRoot, { withFileTypes: true })) {
    if (!dirent.isDirectory() || !MOTION_ID_RE.test(dirent.name)) continue;
    const itemDir = path.join(itemsRoot, dirent.name);
    const metaPath = path.join(itemDir, "meta.json");
    if (!fs.existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as MotionItemMeta;
      if (meta.id !== dirent.name) continue;
      loaded.push({
        entry: { ...toIndexEntryFromMeta(meta), origin },
        itemDir,
      });
    } catch {
      // Skip malformed item directory without breaking the catalog.
    }
  }
  return loaded;
}

function expandMotionQueryTerms(rawQuery: string): string[] {
  const lower = rawQuery.normalize("NFKC").trim().toLowerCase();
  if (!lower) return [];
  const expanded = new Set<string>();
  const tokens = lower
    .split(/[\s,，。、;；:：/\\|()（）【】[\]!?！？"“”'‘’·—–-]+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const tok of tokens) {
    expanded.add(tok);
    for (const cluster of MOTION_SYNONYM_CLUSTERS) {
      const matched = cluster.some((term) => {
        if (/[\u4e00-\u9fff]/.test(term)) {
          return tok.includes(term) || term.includes(tok);
        }
        return tok === term || (tok.length >= 3 && (tok.includes(term) || term.includes(tok)));
      });
      if (matched) {
        for (const syn of cluster) expanded.add(syn);
      }
    }
  }
  return [...expanded];
}

function scoreMotionEntry(
  rawQuery: string,
  entry: MotionSearchItem,
  expandedDesign: ReturnType<typeof tokenizeAndExpandDesignQuery>,
  motionTerms: readonly string[],
): number {
  const fields = [
    { text: entry.id, weight: 4.0 },
    { text: entry.name, weight: 3.6 },
    { text: entry.name_en ?? "", weight: 3.2 },
    { text: entry.category, weight: 2.6 },
    { text: entry.tags.join(" "), weight: 2.8 },
    { text: entry.summary, weight: 2.0 },
    { text: (entry.use_when ?? []).join(" "), weight: 2.2 },
    {
      text: `${entry.content_shape ?? ""} ${(entry.narrative_jobs ?? []).join(" ")} ${entry.energy_role ?? ""} ${entry.footprint ?? ""} ${entry.feel} ${entry.engine} ${entry.drivers.join(" ")} ${(entry.placements ?? []).join(" ")} ${(entry.intents ?? []).join(" ")} ${entry.slot_keys.join(" ")}`,
      weight: 1.8,
    },
  ];

  const baseScore = scoreDesignCandidate(expandedDesign, fields).score;
  const haystack = fields.map((f) => f.text.toLowerCase()).join(" ");

  let motionBonus = 0;
  const queryLower = rawQuery.normalize("NFKC").trim().toLowerCase();
  if (queryLower.length >= 2 && haystack.includes(queryLower)) {
    motionBonus += 8.0;
  }
  let matchedMotionTerms = 0;
  for (const term of motionTerms) {
    if (term.length < 2) continue;
    if (haystack.includes(term)) {
      matchedMotionTerms += 1;
      motionBonus += entry.tags.some((t) => t.toLowerCase() === term) ? 2.4 : 1.1;
    }
  }
  if (matchedMotionTerms >= 2) {
    motionBonus += matchedMotionTerms * 1.2;
  }

  return baseScore + motionBonus;
}

function buildFacetCounts<T extends string>(
  items: readonly MotionSearchItem[],
  orderedValues: readonly T[],
  extractor: (item: MotionSearchItem) => readonly T[],
): MotionFacetCount[] {
  const counts = new Map<T, number>();
  for (const val of orderedValues) counts.set(val, 0);
  for (const item of items) {
    for (const val of extractor(item)) {
      counts.set(val, (counts.get(val) ?? 0) + 1);
    }
  }
  return orderedValues.map((value) => ({ value, count: counts.get(value) ?? 0 }));
}

export class MotionLibraryService {
  readonly #bundledDir: string | null;
  readonly #overlayDir: string | null;
  #cachedItems: Map<string, LoadedCatalogItem> | null = null;
  #cachedCatalogSignature: string | null = null;

  constructor(
    options: {
      readonly resourcesDir?: string | null | undefined;
      readonly bundledDir?: string | null | undefined;
      readonly overlayDir?: string | null | undefined;
    } = {},
  ) {
    this.#bundledDir =
      options.bundledDir !== undefined
        ? options.bundledDir
        : resolveBundledMotionDir(options.resourcesDir);
    this.#overlayDir = options.overlayDir ?? null;
  }

  private dirSignature(dir: string | null): number | null {
    if (!dir || !fs.existsSync(dir)) return null;
    try {
      const indexPath = path.join(dir, "index.json");
      if (fs.existsSync(indexPath)) {
        return fs.statSync(indexPath).mtimeMs;
      }
      const itemsPath = path.join(dir, "items");
      if (fs.existsSync(itemsPath)) {
        return fs.statSync(itemsPath).mtimeMs;
      }
      return fs.statSync(dir).mtimeMs;
    } catch {
      return null;
    }
  }

  private loadCatalog(): Map<string, LoadedCatalogItem> {
    const signature = `${this.dirSignature(this.#bundledDir) ?? "none"}|${this.dirSignature(this.#overlayDir) ?? "none"}`;
    if (this.#cachedItems && this.#cachedCatalogSignature === signature) {
      return this.#cachedItems;
    }

    const byId = new Map<string, LoadedCatalogItem>();
    if (this.#bundledDir && fs.existsSync(this.#bundledDir)) {
      for (const item of loadItemsFromRoot(this.#bundledDir, "bundled")) {
        byId.set(item.entry.id, item);
      }
    }
    if (this.#overlayDir && fs.existsSync(this.#overlayDir)) {
      for (const item of loadItemsFromRoot(this.#overlayDir, "overlay")) {
        byId.set(item.entry.id, item);
      }
    }

    this.#cachedItems = byId;
    this.#cachedCatalogSignature = signature;
    return byId;
  }

  invalidateCache(): void {
    this.#cachedItems = null;
    this.#cachedCatalogSignature = null;
  }

  getFacets(): MotionFacetsResponse {
    const items = [...this.loadCatalog().values()].map((c) => c.entry);
    return {
      total: items.length,
      categories: buildFacetCounts(items, MOTION_CATEGORIES, (item) => [item.category]),
      content_shapes: buildFacetCounts(items, MOTION_CONTENT_SHAPES, (item) =>
        item.content_shape ? [item.content_shape] : [],
      ),
      narrative_jobs: buildFacetCounts(
        items,
        MOTION_NARRATIVE_JOBS,
        (item) => item.narrative_jobs ?? [],
      ),
      energy_roles: buildFacetCounts(items, MOTION_ENERGY_ROLES, (item) =>
        item.energy_role ? [item.energy_role] : [],
      ),
      footprints: buildFacetCounts(items, MOTION_FOOTPRINTS, (item) =>
        item.footprint ? [item.footprint] : [],
      ),
      mediums: buildFacetCounts(items, MOTION_MEDIUMS, (item) => item.mediums),
      drivers: buildFacetCounts(items, MOTION_DRIVERS, (item) => item.drivers),
      placements: buildFacetCounts(items, MOTION_PLACEMENTS, (item) => item.placements ?? []),
      intents: buildFacetCounts(items, MOTION_INTENTS, (item) => item.intents ?? []),
      requires_assets: buildFacetCounts(
        items,
        MOTION_ASSET_REQUIREMENTS,
        (item) => item.requires_assets,
      ),
      feels: buildFacetCounts(items, MOTION_FEELS, (item) => [item.feel]),
      risk_tiers: buildFacetCounts(items, MOTION_RISK_TIERS, (item) => [item.risk_tier]),
    };
  }

  search(input: MotionSearchInput = {}): MotionSearchResult {
    const rawCategory = input.category?.trim() || undefined;
    let category: MotionCategory | undefined;
    if (rawCategory !== undefined) {
      if (!isMotionCategory(rawCategory)) {
        throw new Error(
          `Invalid motion category "${rawCategory}". Expected one of: ${MOTION_CATEGORIES.join(", ")}`,
        );
      }
      category = rawCategory;
    }

    const rawContentShape = input.contentShape?.trim() || undefined;
    let contentShape: MotionContentShape | undefined;
    if (rawContentShape !== undefined) {
      if (!isMotionContentShape(rawContentShape)) {
        throw new Error(
          `Invalid motion content_shape "${rawContentShape}". Expected one of: ${MOTION_CONTENT_SHAPES.join(", ")}`,
        );
      }
      contentShape = rawContentShape;
    }

    const rawNarrativeJob = input.narrativeJob?.trim() || undefined;
    let narrativeJob: MotionNarrativeJob | undefined;
    if (rawNarrativeJob !== undefined) {
      if (!isMotionNarrativeJob(rawNarrativeJob)) {
        throw new Error(
          `Invalid motion narrative_job "${rawNarrativeJob}". Expected one of: ${MOTION_NARRATIVE_JOBS.join(", ")}`,
        );
      }
      narrativeJob = rawNarrativeJob;
    }

    const rawEnergyRole = input.energyRole?.trim() || undefined;
    let energyRole: MotionEnergyRole | undefined;
    if (rawEnergyRole !== undefined) {
      if (!isMotionEnergyRole(rawEnergyRole)) {
        throw new Error(
          `Invalid motion energy_role "${rawEnergyRole}". Expected one of: ${MOTION_ENERGY_ROLES.join(", ")}`,
        );
      }
      energyRole = rawEnergyRole;
    }

    const rawFootprint = input.footprint?.trim() || undefined;
    let footprint: MotionFootprint | undefined;
    if (rawFootprint !== undefined) {
      if (!isMotionFootprint(rawFootprint)) {
        throw new Error(
          `Invalid motion footprint "${rawFootprint}". Expected one of: ${MOTION_FOOTPRINTS.join(", ")}`,
        );
      }
      footprint = rawFootprint;
    }

    const rawMedium = input.medium?.trim() || undefined;
    let medium: MotionMedium | undefined;
    if (rawMedium !== undefined) {
      if (!isMotionMedium(rawMedium)) {
        throw new Error(
          `Invalid motion medium "${rawMedium}". Expected one of: ${MOTION_MEDIUMS.join(", ")}`,
        );
      }
      medium = rawMedium;
    }

    const rawDriver = input.driver?.trim() || undefined;
    let driver: MotionDriver | undefined;
    if (rawDriver !== undefined) {
      if (!isMotionDriver(rawDriver)) {
        throw new Error(
          `Invalid motion driver "${rawDriver}". Expected one of: ${MOTION_DRIVERS.join(", ")}`,
        );
      }
      driver = rawDriver;
    }

    const rawPlacement = input.placement?.trim() || undefined;
    let placement: MotionPlacement | undefined;
    if (rawPlacement !== undefined) {
      if (!isMotionPlacement(rawPlacement)) {
        throw new Error(
          `Invalid motion placement "${rawPlacement}". Expected one of: ${MOTION_PLACEMENTS.join(", ")}`,
        );
      }
      placement = rawPlacement;
    }

    const rawIntent = input.intent?.trim() || undefined;
    let intent: MotionIntent | undefined;
    if (rawIntent !== undefined) {
      if (!isMotionIntent(rawIntent)) {
        throw new Error(
          `Invalid motion intent "${rawIntent}". Expected one of: ${MOTION_INTENTS.join(", ")}`,
        );
      }
      intent = rawIntent;
    }

    const rawFeel = input.feel?.trim() || undefined;
    let feel: MotionFeel | undefined;
    if (rawFeel !== undefined) {
      if (!isMotionFeel(rawFeel)) {
        throw new Error(
          `Invalid motion feel "${rawFeel}". Expected one of: ${MOTION_FEELS.join(", ")}`,
        );
      }
      feel = rawFeel;
    }

    const rawRiskTier = input.riskTier?.trim() || undefined;
    let riskTier: MotionRiskTier | undefined;
    if (rawRiskTier !== undefined) {
      if (!isMotionRiskTier(rawRiskTier)) {
        throw new Error(
          `Invalid motion risk_tier "${rawRiskTier}". Expected one of: ${MOTION_RISK_TIERS.join(", ")}`,
        );
      }
      riskTier = rawRiskTier;
    }

    let normalizedAssets: MotionAssetRequirement[] | undefined;
    if (input.availableAssets !== undefined) {
      normalizedAssets = [];
      for (const raw of input.availableAssets) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        if (!isMotionAssetRequirement(trimmed)) {
          throw new Error(
            `Invalid available_assets entry "${trimmed}". Expected one of: ${MOTION_ASSET_REQUIREMENTS.join(", ")}`,
          );
        }
        if (!normalizedAssets.includes(trimmed)) normalizedAssets.push(trimmed);
      }
    }

    const minScore =
      typeof input.minScore === "number" && Number.isFinite(input.minScore)
        ? Math.max(0, Math.min(10, input.minScore))
        : DEFAULT_MIN_QUALITY_SCORE;
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(500, Math.round(input.limit)))
        : 12;

    const allEntries = [...this.loadCatalog().values()].map((c) => c.entry);
    const availableAssetSet = normalizedAssets ? new Set(normalizedAssets) : null;

    // Hard physical/technical gates only (medium is intentionally soft — never hides adaptable blocks).
    const hardFiltered = allEntries.filter((entry) => {
      if (riskTier && entry.risk_tier !== riskTier) return false;
      if (
        typeof input.supportsProgressT === "boolean" &&
        entry.supports_progress_t !== input.supportsProgressT
      ) {
        return false;
      }
      if (entry.quality_score < minScore) return false;
      if (availableAssetSet) {
        const compatible = entry.requires_assets.every(
          (req) => req === "none" || availableAssetSet.has(req),
        );
        if (!compatible) return false;
      }
      return true;
    });

    // Soft structural filters with graceful tiered relaxation (never returns 0 when compatible blocks exist).
    const softPredicates: Array<{
      readonly key: string;
      readonly match: (e: MotionSearchItem) => boolean;
    }> = [];
    if (category) softPredicates.push({ key: "category", match: (e) => e.category === category });
    if (contentShape) {
      softPredicates.push({ key: "content_shape", match: (e) => e.content_shape === contentShape });
    }
    if (narrativeJob) {
      softPredicates.push({
        key: "narrative_job",
        match: (e) => (e.narrative_jobs ?? []).includes(narrativeJob),
      });
    }
    if (energyRole) {
      softPredicates.push({ key: "energy_role", match: (e) => e.energy_role === energyRole });
    }
    if (intent) {
      softPredicates.push({ key: "intent", match: (e) => (e.intents ?? []).includes(intent) });
    }
    if (placement) {
      softPredicates.push({
        key: "placement",
        match: (e) => (e.placements ?? []).includes(placement),
      });
    }
    if (footprint) {
      softPredicates.push({ key: "footprint", match: (e) => e.footprint === footprint });
    }
    if (driver) softPredicates.push({ key: "driver", match: (e) => e.drivers.includes(driver) });
    if (feel) softPredicates.push({ key: "feel", match: (e) => e.feel === feel });

    // Relax from least-structural (rightmost: feel -> driver -> footprint -> placement -> intent -> energy_role -> narrative_job -> content_shape -> category)
    const activeSoft = [...softPredicates];
    const relaxedFilters: string[] = [];
    let filtered = hardFiltered.filter((e) => activeSoft.every((p) => p.match(e)));
    while (filtered.length === 0 && activeSoft.length > 0) {
      const dropped = activeSoft.pop();
      if (dropped) relaxedFilters.push(dropped.key);
      filtered = hardFiltered.filter((e) => activeSoft.every((p) => p.match(e)));
    }

    const q = input.q?.trim() || undefined;
    const expandedDesign = q ? tokenizeAndExpandDesignQuery(q) : null;
    const motionTerms = q ? expandMotionQueryTerms(q) : [];

    const scoreCandidate = (entry: MotionSearchItem): number => {
      let score = q && expandedDesign ? scoreMotionEntry(q, entry, expandedDesign, motionTerms) : 0;
      if (q && score <= 0 && softPredicates.length === 0) return 0;
      // Soft structural alignment bonuses preserve ranking precision even after relaxation
      if (contentShape && entry.content_shape === contentShape) score += 8.0;
      if (narrativeJob && (entry.narrative_jobs ?? []).includes(narrativeJob)) score += 6.0;
      if (energyRole && entry.energy_role === energyRole) score += 3.5;
      if (footprint && entry.footprint === footprint) score += 2.5;
      if (feel && entry.feel === feel) score += 2.5;
      if (driver && entry.drivers.includes(driver)) score += 2.0;
      if (medium && entry.mediums.includes(medium)) score += 1.6;
      if (placement && (entry.placements ?? []).includes(placement)) score += 2.0;
      if (intent && (entry.intents ?? []).includes(intent)) score += 2.5;
      if (category && entry.category === category) score += 3.0;
      if (!q && score === 0) score = entry.quality_score;
      return score;
    };

    const scoredPairs = filtered
      .map((entry) => ({ entry, score: scoreCandidate(entry) }))
      .filter((pair) => (q && softPredicates.length === 0 ? pair.score > 0 : true))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.entry.quality_score !== a.entry.quality_score) {
          return b.entry.quality_score - a.entry.quality_score;
        }
        return a.entry.id.localeCompare(b.entry.id);
      });

    let ranked = scoredPairs.map((pair) => pair.entry);
    if (input.diversify && scoredPairs.length > 1) {
      ranked = diversifyRankedCandidates(scoredPairs, {
        limit,
        getId: (p) => p.entry.id,
        getScore: (p) => p.score,
        getGroupKey: (p) => p.entry.category,
        getStyleKey: (p) => p.entry.feel,
        poolKey: `motion-search:${contentShape ?? "any"}:${narrativeJob ?? "any"}:${energyRole ?? "any"}`,
        minScoreRatio: 0.78,
        ...(typeof input.seed === "number" ? { seed: input.seed } : {}),
      }).map((p) => p.entry);
    }

    return {
      total: allEntries.length,
      filteredTotal: scoredPairs.length,
      items: ranked.slice(0, limit),
      categories: buildFacetCounts(ranked, MOTION_CATEGORIES, (item) => [item.category]),
      ...(relaxedFilters.length > 0 ? { relaxedFilters } : {}),
      appliedFilters: {
        ...(q ? { q } : {}),
        ...(category ? { category } : {}),
        ...(contentShape ? { contentShape } : {}),
        ...(narrativeJob ? { narrativeJob } : {}),
        ...(energyRole ? { energyRole } : {}),
        ...(footprint ? { footprint } : {}),
        ...(medium ? { medium } : {}),
        ...(driver ? { driver } : {}),
        ...(placement ? { placement } : {}),
        ...(intent ? { intent } : {}),
        ...(feel ? { feel } : {}),
        ...(riskTier ? { riskTier } : {}),
        ...(normalizedAssets ? { availableAssets: normalizedAssets } : {}),
        ...(typeof input.supportsProgressT === "boolean"
          ? { supportsProgressT: input.supportsProgressT }
          : {}),
        minScore,
      },
    };
  }

  planCast(input: MotionCastPlanInput): MotionCastPlanResult {
    const maxSignatures = Math.max(0, Math.min(3, Math.round(input.maxSignatures ?? 1)));
    const maxChoreographed = Math.max(0, Math.min(4, Math.round(input.maxChoreographed ?? 1)));
    const maxMicro = Math.max(0, Math.min(6, Math.round(input.maxMicro ?? 2)));
    const totalSections = input.sections.length;
    // Enforce 35%-50% calm editorial breathing sections on multi-section pages (4+ sections)
    const maxAssignedTotal =
      totalSections >= 4 ? Math.max(2, Math.floor(totalSections * 0.6)) : totalSections;

    const rawFeel = input.preferredFeel?.trim() || undefined;
    let lockedFeel: MotionFeel | null = null;
    if (rawFeel) {
      if (!isMotionFeel(rawFeel)) {
        throw new Error(
          `Invalid preferred_feel "${rawFeel}". Expected one of: ${MOTION_FEELS.join(", ")}`,
        );
      }
      lockedFeel = rawFeel;
    }

    let signaturesUsed = 0;
    let choreographedUsed = 0;
    let microUsed = 0;
    let assignedTotal = 0;
    let quietCount = 0;
    let prevWasHeavy = false;
    const usedIds = new Set<string>();
    const assignments: MotionCastAssignment[] = [];

    for (const sec of input.sections) {
      if (assignedTotal >= maxAssignedTotal) {
        quietCount += 1;
        prevWasHeavy = false;
        assignments.push({
          section: sec.name,
          decision: "keep-static",
          reason:
            "已达到整页克制动效上限（至少保留 40% 安静排版呼吸屏），本区块保持纯静谧版式以衬托主高潮",
        });
        continue;
      }

      const requestedEnergy =
        sec.preferredEnergy && isMotionEnergyRole(sec.preferredEnergy)
          ? sec.preferredEnergy
          : undefined;

      const res = this.search({
        ...(sec.q ? { q: sec.q } : {}),
        ...(sec.contentShape ? { contentShape: sec.contentShape } : {}),
        ...(sec.narrativeJob ? { narrativeJob: sec.narrativeJob } : {}),
        ...(sec.footprint ? { footprint: sec.footprint } : {}),
        ...(requestedEnergy ? { energyRole: requestedEnergy } : {}),
        ...(lockedFeel ? { feel: lockedFeel } : {}),
        ...(sec.availableAssets !== undefined ? { availableAssets: sec.availableAssets } : {}),
        ...(typeof input.supportsProgressT === "boolean"
          ? { supportsProgressT: input.supportsProgressT }
          : {}),
        ...(input.diversify ? { diversify: true } : {}),
        ...(typeof input.seed === "number" ? { seed: input.seed } : {}),
        limit: 16,
      });

      let chosen: MotionSearchItem | undefined;
      for (const cand of res.items) {
        if (usedIds.has(cand.id)) continue;
        const role = cand.energy_role ?? "choreographed";
        const isHeavy = role === "signature" || role === "choreographed";
        if (role === "signature" && signaturesUsed >= maxSignatures) continue;
        if (role === "choreographed" && choreographedUsed >= maxChoreographed) continue;
        if (role === "micro" && microUsed >= maxMicro) continue;
        // Never stack two heavy interactive stages back-to-back
        if (prevWasHeavy && isHeavy) continue;
        chosen = cand;
        break;
      }

      if (!chosen) {
        const blockedByPrevHeavy = prevWasHeavy;
        quietCount += 1;
        prevWasHeavy = false;
        assignments.push({
          section: sec.name,
          decision: "keep-static",
          reason: blockedByPrevHeavy
            ? "上一屏已安排重型主舞台，本屏强制静谧留白，避免连续高能轰炸"
            : signaturesUsed >= maxSignatures && choreographedUsed >= maxChoreographed
              ? "整页高潮与主叙事预算已满，本区块保持静态呼吸留白以衬托高光"
              : "未找到满足当前素材与节奏预算的未重复动效，本区块保持克制静态排版",
        });
        continue;
      }

      usedIds.add(chosen.id);
      const role = chosen.energy_role ?? "choreographed";
      if (role === "signature") signaturesUsed += 1;
      else if (role === "choreographed") choreographedUsed += 1;
      else microUsed += 1;
      assignedTotal += 1;
      prevWasHeavy = role === "signature" || role === "choreographed";
      if (!lockedFeel) lockedFeel = chosen.feel;

      assignments.push({
        section: sec.name,
        decision: "assigned",
        reason: `匹配 ${chosen.content_shape ?? chosen.category}（${role} · ${chosen.feel} 手感；装配时必须取核脱壳，不可照搬预览白盒外框）`,
        block: chosen,
      });
    }

    return {
      lockedFeel,
      budget: {
        signaturesUsed,
        maxSignatures,
        choreographedUsed,
        maxChoreographed,
        microUsed,
        maxMicro,
        quietCount,
        totalSections,
      },
      pacingRule:
        "Restrained cast enforced: at most 1 signature + 1 choreographed + 2 micro, zero consecutive heavy stages, and >=40% quiet breathing sections on 4+ section pages. De-shell every assigned block into the host DESIGN.md layout.",
      assignments,
    };
  }

  getItem(id: string, options?: { readonly target?: string | undefined }): MotionItemDetail | null {
    const cleanId = id.trim();
    if (!MOTION_ID_RE.test(cleanId)) return null;
    const loaded = this.loadCatalog().get(cleanId);
    if (!loaded) return null;

    const rawTarget = options?.target?.trim() || "html";
    if (!isMotionTarget(rawTarget)) {
      throw new Error(
        `Invalid motion target "${rawTarget}". Expected one of: ${MOTION_TARGETS.join(", ")}`,
      );
    }
    const requestedTarget: MotionTarget = rawTarget;

    const metaPath = path.join(loaded.itemDir, "meta.json");
    if (!fs.existsSync(metaPath)) return null;

    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as MotionItemMeta;
    const templateRel = meta.files?.template;
    if (!templateRel) return null;

    const dirPrefix = loaded.itemDir.endsWith(path.sep)
      ? loaded.itemDir
      : `${loaded.itemDir}${path.sep}`;
    const resolvedTemplate = path.resolve(loaded.itemDir, templateRel);
    if (!resolvedTemplate.startsWith(dirPrefix) || !fs.existsSync(resolvedTemplate)) {
      return null;
    }

    const templateHtml = fs.readFileSync(resolvedTemplate, "utf8");
    let adapterHint: string | undefined;
    if (requestedTarget === "react") {
      adapterHint =
        "Translate templateHtml into a clean React component: preserve all CSS variables, curves, and spring physics verbatim; wrap mount(ref.current, props) inside useEffect and call inst.destroy() on cleanup (or map state transitions to motion/react while keeping identical physics constants).";
    } else if (requestedTarget === "vue") {
      adapterHint =
        "Translate templateHtml into a clean Vue 3 SFC (<script setup>): preserve all CSS variables, curves, and spring physics verbatim; wrap mount(el.value, props) inside onMounted and call inst.destroy() inside onUnmounted.";
    }

    const demoRel = meta.files?.demo;
    const hasDemo =
      typeof demoRel === "string" &&
      demoRel.length > 0 &&
      path.resolve(loaded.itemDir, demoRel).startsWith(dirPrefix) &&
      fs.existsSync(path.resolve(loaded.itemDir, demoRel));

    const adaptationContract =
      "DE-SHELL BEFORE INTEGRATING (Extract Physics Kernel Only): Reuse ONLY the core spring/easing math, canvas/scroll/pointer physics, and prefers-reduced-motion fallback from templateHtml. NEVER copy-paste the standalone 960x600 preview card frame, outer demo box, demo header/eyebrows, parameter badges (e.g. BEZIER, DETENTS, AUTO SCAN, FPS), or replay buttons into a real page. Re-author HTML/CSS natively inside the host page's own DESIGN.md grid, whitespace, and typography.";

    return {
      meta,
      templateHtml,
      requestedTarget,
      ...(adapterHint ? { adapterHint } : {}),
      adaptationContract,
      hasDemo,
      origin: loaded.entry.origin,
    };
  }

  getPreviewHtml(id: string, options?: MotionPreviewOptions): string | null {
    const detail = this.getItem(id);
    if (!detail) return null;
    return buildMotionPreviewHtml({
      id: detail.meta.id,
      templateHtml: detail.templateHtml,
      meta: detail.meta,
      options,
    });
  }
}
