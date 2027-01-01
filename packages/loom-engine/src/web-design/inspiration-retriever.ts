/**
 * Fast, precision webpage design reference retriever & 4-level fallback engine:
 * - Track classification: cleanly separates C-side showcase/brand pages from B-side admin consoles & dashboards.
 * - L0: Explicit user-provided DESIGN.md / personal library brand spec (highest priority).
 * - L1: Bilingual precision search over Loom's 14,479-item local web inspiration library,
 *       delivering REAL cached reference screenshots (`thumbnailUrl`) + optional live-URL structural DNA (`liveUrl`)
 *       directly to the multimodal webpage generator (never empty 4-word captions).
 * - L2: 16 shared curated DESIGN.md presets (12 C-side + 4 B-side) emitted as a crisp 10-line compact token card
 *       (never a bloated 330-line YAML dump that contradicts visual references).
 * - L3: Deterministic Golden Skeleton safety net when primary output fails rendering/audit gates.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  computeAestheticScoreBoost,
  countMatchedTaxonomyAxes,
  projectDesignSystemToWebTaxonomy,
  taxonomyToSearchTerms,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { writeFileAtomicSync } from "../atomic-fs.js";
import {
  diversifyRankedCandidates,
  scoreDesignCandidate,
  tokenizeAndExpandDesignQuery,
} from "../design-query-engine.js";
import { compileDesignSystemSpec } from "../design-system/compiler.js";
import {
  L2_DEPTH_FULL_QUERY_BOOST,
  resolveSummaryDepth,
} from "../design-system/l2-asset-retrieval.js";
import type { BuiltInDesignSystemPreset } from "../design-system/presets.js";
import { BUILT_IN_DESIGN_SYSTEM_PRESETS } from "../design-system/presets.js";
import { CloudAestheticSearchClient } from "../inspiration/cloud-search-client.js";
import { assertOutboundHttpUrl } from "../inspiration/public-fetch.js";
import { searchUnifiedReferences } from "../inspiration/unified-reference-search.js";
import {
  buildWebDiversityStyleKey,
  buildWebReferenceCraftBrief,
} from "../inspiration/web-grounding-core.js";
import type { ReferenceOrigin, ReferenceStrategy } from "../reference-hub.js";
import { parseReferenceStrategy } from "../reference-hub.js";
import { classifyWebEntryChannel, detectAppViewport } from "./l1-entry-router.js";

export type WebpageTrack = "c-side-showcase" | "b-side-admin" | "b-side-dashboard";

export type ReferenceResolutionLevel = "L0-explicit" | "L1-inspiration" | "L2-preset" | "L3-golden";

export type SupportedRefImageMimeType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

export interface RetrievedInspirationRef {
  readonly id: string;
  readonly title: string;
  readonly scope: "full-site" | "module";
  readonly category: string;
  readonly styles: readonly string[];
  readonly description: string;
  readonly thumbnailUrl?: string;
  readonly liveUrl?: string;
  readonly detailUrl?: string;
  readonly sourceName?: string;
  readonly taxonomy?: WebInspirationItem["taxonomy"];
}

export interface LiveSiteStructuralDna {
  readonly url: string;
  readonly fetchedAt: string;
  readonly pageTitle?: string;
  readonly metaDescription?: string;
  readonly themeColor?: string;
  readonly navItems: readonly string[];
  readonly headings: readonly string[];
  readonly sectionCount: number;
  readonly fontHints: readonly string[];
  readonly colorHints: readonly string[];
}

export interface HydratedInspirationReference {
  readonly ref: RetrievedInspirationRef;
  readonly screenshotPath?: string;
  readonly screenshotMimeType?: SupportedRefImageMimeType;
  readonly liveStructure?: LiveSiteStructuralDna;
}

export interface MatchedV4DesignSystem {
  readonly id: string;
  readonly name: string;
  readonly coverImageUrl?: string;
  readonly liveUrl?: string;
  readonly score: number;
  readonly rawScore?: number;
  readonly isCustom?: boolean;
  readonly origin?: ReferenceOrigin;
  readonly depth?: "full" | "visual";
  readonly granularity?: "site" | "section";
  readonly schemaVersion?: string;
}

export interface WebDesignReferenceResolution {
  readonly track: WebpageTrack;
  readonly level: ReferenceResolutionLevel;
  readonly presetId?: string;
  readonly presetName?: string;
  readonly presetMarkdown?: string;
  readonly compactTokensBlock?: string;
  readonly matchedDesignSystem?: MatchedV4DesignSystem;
  readonly inspirationRefs: readonly RetrievedInspirationRef[];
  readonly promptBlock: string;
  readonly retrievalMs: number;
}

interface CachedV4DesignSystemIndex {
  readonly filePath: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly summaries: readonly DesignSystemAssetSummary[];
}

const cachedV4DsIndexes = new Map<string, CachedV4DesignSystemIndex>();

interface CachedInspirationIndex {
  readonly filePath: string;
  readonly mtimeMs: number;
  readonly items: readonly WebInspirationItem[];
  readonly liveUrlByBrand: ReadonlyMap<string, string>;
}

let cachedIndex: CachedInspirationIndex | null = null;

/**
 * Classifies a webpage request into one of three distinct tracks so C-side marketing/brand
 * pages and B-side admin/dashboard tools never share conflicting visual rules.
 */
export function classifyWebpageTrack(prompt: string, designSystemText?: string): WebpageTrack {
  return classifyWebEntryChannel(prompt, designSystemText).legacyTrack;
}

function normalizeBrandKey(title: string): string {
  return title
    .split(/[·|—–-]/)[0]!
    .trim()
    .toLowerCase();
}

function loadLocalInspirationIndex(dataDir?: string): CachedInspirationIndex | null {
  const candidates: string[] = [];
  if (dataDir) {
    candidates.push(
      path.join(
        dataDir,
        "loom-engine",
        "loom-inspiration",
        "web-inspiration",
        "web-inspiration.json",
      ),
    );
    candidates.push(
      path.join(dataDir, "loom-inspiration", "web-inspiration", "web-inspiration.json"),
    );
  }
  candidates.push(
    path.resolve(
      process.cwd(),
      "data/loom-engine/loom-inspiration/web-inspiration/web-inspiration.json",
    ),
  );

  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const stat = statSync(candidate);
      if (
        cachedIndex &&
        cachedIndex.filePath === candidate &&
        cachedIndex.mtimeMs === stat.mtimeMs
      ) {
        return cachedIndex;
      }
      const parsed = JSON.parse(readFileSync(candidate, "utf8")) as {
        items?: WebInspirationItem[];
      };
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const liveUrlByBrand = new Map<string, string>();
      for (const item of items) {
        if (!item.liveUrl || !item.title) continue;
        const key = normalizeBrandKey(item.title);
        if (key.length >= 3 && !liveUrlByBrand.has(key)) {
          liveUrlByBrand.set(key, item.liveUrl);
        }
      }
      cachedIndex = { filePath: candidate, mtimeMs: stat.mtimeMs, items, liveUrlByBrand };
      return cachedIndex;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

interface DomainMatchRule {
  readonly id: string;
  readonly pattern: RegExp;
  readonly fullSiteCategories: readonly string[];
  readonly preferredStyles: readonly string[];
  /** Bilingual terms matched against English/Chinese titles, descriptions, and tags. */
  readonly includeTerms: readonly string[];
  /** Reject blatantly off-topic results (e.g. checkout screenshots, neon CDs, crypto). */
  readonly excludePattern?: RegExp;
  readonly presetIds: readonly string[];
}

const DOMAIN_RULES: readonly DomainMatchRule[] = [
  {
    id: "architecture-spatial",
    pattern:
      /建筑|室内|空间|民宿|茶室|书店|画廊|美术馆|家居|家具|architecture|interior|spatial|gallery|hotel|ceramic/i,
    fullSiteCategories: ["金融与空间", "创意机构"],
    preferredStyles: ["极简克制", "编辑杂志"],
    includeTerms: [
      "architect",
      "architecture",
      "interior",
      "spatial",
      "residential",
      "building",
      "housing",
      "timber",
      "concrete",
      "hospitality",
      "gallery",
      "furniture",
      "home",
      "建筑",
      "空间",
    ],
    excludePattern: /\b(checkout|crypto|web3|nft|saas|pricing|login|dashboard|gambling|neon)\b/i,
    presetIds: [
      "preset-architectural-daylight",
      "preset-editorial-archival-serif",
      "preset-swiss-editorial-hairline",
    ],
  },
  {
    id: "hardware-industrial",
    pattern:
      /硬件|耳机|音箱|旋钮|计时器|手表|相机|手机|汽车|工业设计|hardware|dial|headphone|camera|watch|industrial/i,
    fullSiteCategories: ["电商消费", "AI 与科技", "SaaS 工具", "金融与空间", "创意机构"],
    preferredStyles: ["科技未来", "极简克制", "3D 立体"],
    includeTerms: [
      "hardware",
      "industrial",
      "device",
      "wearable",
      "audio",
      "speaker",
      "headphone",
      "camera",
      "watch",
      "timer",
      "clock",
      "object",
      "physical",
      "rimowa",
      "logitech",
      "product design",
      "hardware startup",
      "gadget",
      "bike",
      "lamp",
    ],
    excludePattern:
      /\b(checkout|coming-soon|neon\s+green|laser|crypto|nft|web3|defi|portfolio\s+hero|resume|blog)\b/i,
    presetIds: [
      "preset-dark-hardware-atelier",
      "preset-swiss-grid-vermilion",
      "preset-raycast-crimson-dark",
    ],
  },
  {
    id: "consumer-dtc",
    pattern:
      /饮品|咖啡|烘焙|餐饮|食品|美妆|香水|潮牌|服饰|消费品|电商|零售|coffee|bakery|beverage|fashion|ecommerce|dtc/i,
    fullSiteCategories: ["电商消费", "金融与空间", "SaaS 工具"],
    preferredStyles: ["插画趣味", "编辑杂志", "极简克制"],
    includeTerms: [
      "coffee",
      "drink",
      "beverage",
      "bakery",
      "food",
      "restaurant",
      "skincare",
      "perfume",
      "fragrance",
      "fashion",
      "apparel",
      "store",
      "shop",
      "brand",
      "bottle",
    ],
    excludePattern: /\b(checkout|crypto|nft|saas|developer|api)\b/i,
    presetIds: [
      "preset-bold-consumer-pop",
      "preset-editorial-archival-serif",
      "preset-tactile-paper-zine",
    ],
  },
  {
    id: "developer-devtools",
    pattern:
      /cli|终端|开源|sdk|api|编译器|数据库|基础设施|开发者|developer|terminal|devtools|infra|open\s*source/i,
    fullSiteCategories: ["AI 与科技", "SaaS 工具"],
    preferredStyles: ["科技未来", "极简克制"],
    includeTerms: [
      "developer",
      "cli",
      "terminal",
      "database",
      "api",
      "sdk",
      "cloud",
      "infrastructure",
      "code",
      "deploy",
      "open source",
      "runtime",
      "engine",
    ],
    excludePattern: /\b(checkout|fashion|restaurant|wedding|jewelry)\b/i,
    presetIds: [
      "preset-retro-phosphor-terminal",
      "preset-raycast-crimson-dark",
      "preset-swiss-editorial-hairline",
    ],
  },
  {
    id: "studio-editorial",
    pattern:
      /工作室|设计机构|作品集|艺术|策展|出版|杂志|博客|写作|studio|agency|portfolio|editorial|zine/i,
    fullSiteCategories: ["创意机构", "个人作品集", "文化内容"],
    preferredStyles: ["编辑杂志", "复古印刷", "极简克制"],
    includeTerms: [
      "studio",
      "agency",
      "editorial",
      "portfolio",
      "creative",
      "magazine",
      "publication",
      "typography",
      "brand",
      "exhibition",
    ],
    excludePattern: /\b(checkout|crypto|nft|gambling)\b/i,
    presetIds: [
      "preset-tactile-paper-zine",
      "preset-brutalist-print-poster",
      "preset-editorial-archival-serif",
    ],
  },
  {
    id: "fintech-finance",
    pattern: /金融|支付|银行|理财|财税|fintech|finance|treasury|billing|accounting/i,
    fullSiteCategories: ["金融与空间", "SaaS 工具"],
    preferredStyles: ["极简克制", "科技未来"],
    includeTerms: [
      "finance",
      "fintech",
      "banking",
      "payment",
      "treasury",
      "wealth",
      "capital",
      "card",
      "money",
    ],
    excludePattern: /\b(checkout|meme|casino|gambling)\b/i,
    presetIds: [
      "preset-swiss-grid-vermilion",
      "preset-swiss-editorial-hairline",
      "preset-b2b-finance-ledger",
    ],
  },
  {
    id: "b2b-admin-crm",
    pattern:
      /crm|erp|工单|权限|管理后台|企业内部|后台系统|控制台|仪表盘|admin|console|dashboard|workbench|backoffice/i,
    fullSiteCategories: ["SaaS 工具", "AI 与科技"],
    preferredStyles: ["极简克制", "科技未来"],
    includeTerms: [
      "saas",
      "workspace",
      "workbench",
      "dashboard",
      "admin",
      "console",
      "enterprise",
      "table",
      "crm",
      "linear",
      "retool",
      "analytics",
      "工具",
    ],
    excludePattern:
      /\b(dam|weather|rainfall|fashion|wedding|museum|ceramic|restaurant|cafe|coffee|bakery)\b|水坝|蓄水|降雨|咖啡馆|烘焙/i,
    presetIds: [
      "preset-b2b-linear-workspace",
      "preset-b2b-precision-light",
      "preset-b2b-ops-dark-console",
    ],
  },
  {
    id: "ai-saas-productivity",
    pattern:
      /ai|语音|笔记|知识|效率|协作|桌面软件|saas|工具|产品|app|software|productivity|workspace/i,
    fullSiteCategories: ["AI 与科技", "SaaS 工具"],
    preferredStyles: ["极简克制", "毛玻璃", "科技未来"],
    includeTerms: [
      "app",
      "workspace",
      "productivity",
      "notes",
      "mac",
      "desktop",
      "writing",
      "calendar",
      "ai",
      "agent",
      "software",
      "tool",
      "editor",
      "canvas",
    ],
    excludePattern: /\b(checkout|crypto|nft|fashion|wedding)\b/i,
    presetIds: [
      "preset-ethereal-mist-obsidian",
      "preset-celoxis-frosted-glass",
      "preset-swiss-grid-vermilion",
    ],
  },
];

function selectPresetForTrackAndPrompt(
  track: WebpageTrack,
  prompt: string,
  excludePresetIds?: readonly string[],
): BuiltInDesignSystemPreset {
  const excluded = new Set(excludePresetIds ?? []);
  const byId = (id: string) =>
    !excluded.has(id) ? BUILT_IN_DESIGN_SYSTEM_PRESETS.find((p) => p.presetId === id) : undefined;

  if (track === "b-side-dashboard") {
    const isFinance = /金融|财务|营收|结算|账单|bi|财报|finance|revenue|ledger/i.test(prompt);
    const isLightExplicit = /浅色|亮色|白底|light\s*mode/i.test(prompt);
    if (isFinance || isLightExplicit) {
      return (
        byId("preset-b2b-finance-ledger") ??
        byId("preset-b2b-precision-light") ??
        BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!
      );
    }
    return (
      byId("preset-b2b-ops-dark-console") ??
      byId("preset-b2b-finance-ledger") ??
      BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!
    );
  }

  if (track === "b-side-admin") {
    const isDarkExplicit = /暗色|深色|黑底|dark\s*mode/i.test(prompt);
    const isLinearStyle = /协作|项目|任务|工单|issue|sprint|linear|研发/i.test(prompt);
    const isFinance = /财务|结算|对账|资金|账单|finance|billing/i.test(prompt);
    if (isDarkExplicit) {
      return byId("preset-b2b-ops-dark-console") ?? BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!;
    }
    if (isFinance) {
      return (
        byId("preset-b2b-finance-ledger") ??
        byId("preset-b2b-precision-light") ??
        BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!
      );
    }
    if (isLinearStyle) {
      return (
        byId("preset-b2b-linear-workspace") ??
        byId("preset-b2b-precision-light") ??
        BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!
      );
    }
    return byId("preset-b2b-precision-light") ?? BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!;
  }

  for (const rule of DOMAIN_RULES) {
    if (rule.pattern.test(prompt)) {
      for (const id of rule.presetIds) {
        const hit = byId(id);
        if (hit) return hit;
      }
    }
  }
  return byId("preset-swiss-grid-vermilion") ?? BUILT_IN_DESIGN_SYSTEM_PRESETS[0]!;
}

/**
 * Formats a crisp 8-line visual token anchor from a shared L2 preset,
 * replacing the old 330-line full Material 3 YAML dump that diluted instructions.
 */
export function formatCompactPresetTokens(preset: BuiltInDesignSystemPreset): string {
  const ir = preset.ir;
  const isDark = /dark polarity|matte-dark/i.test(`${ir.colorsSummary} ${ir.description}`);
  const scheme = isDark ? ir.colors.dark : ir.colors.light;
  const accents = ir.colors.accents ?? {};
  const brandAccent = accents["brand-accent"] ?? scheme.primary;
  const surfaceAlt = accents["surface-alt"] ?? scheme["surface-container"];
  const hairline = accents["hairline-border"] ?? scheme["outline-variant"];

  return [
    `[基础视觉令牌锚点 · ${ir.name}（${isDark ? "深色" : "浅色"}极性）]`,
    `- 色彩：画布底色 ${scheme.background} · 表层 ${scheme.surface} · 次表面 ${surfaceAlt} · 主文字 ${scheme["on-background"]} · 辅助字 ${scheme["on-surface-variant"]} · 细线 ${hairline} · 唯一强调色 ${brandAccent}`,
    `- 字体：${ir.typographySummary}（使用 var(--loom-font-display) / var(--loom-font-body) / var(--loom-font-mono)）`,
    `- 质感与边界：${ir.materialsSummary}`,
    `- 工艺纪律：${ir.craftSummary}`,
  ].join("\n");
}

function isStandardImageUrl(url?: string): boolean {
  if (!url) return false;
  return /\.(?:jpe?g|png|webp|gif)(?:[?#]|$)/i.test(url);
}

function tokenizeLatinKeywords(text: string): string[] {
  const stop = new Set([
    "page",
    "landing",
    "website",
    "design",
    "style",
    "with",
    "from",
    "that",
    "this",
    "for",
    "and",
    "the",
  ]);
  return [
    ...new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !stop.has(w))),
  ].slice(0, 12);
}

function pickLocalInspirationRefs(
  index: CachedInspirationIndex | null,
  prompt: string,
): RetrievedInspirationRef[] {
  if (!index || index.items.length === 0) return [];
  const matchedRule = DOMAIN_RULES.find((r) => r.pattern.test(prompt));
  const expanded = tokenizeAndExpandDesignQuery(prompt);
  const targetCats = new Set(
    matchedRule?.fullSiteCategories ?? ["AI 产品", "SaaS 工具", "产品落地页"],
  );
  const targetStyles = new Set(matchedRule?.preferredStyles ?? ["极简留白", "编辑杂志"]);
  const includeTerms = matchedRule?.includeTerms ?? [];
  const excludePattern = matchedRule?.excludePattern;
  const promptLatin = tokenizeLatinKeywords(prompt);

  const scoreFullSite = (item: WebInspirationItem): { score: number; domainHits: number } => {
    const titleDesc =
      `${item.title} ${item.description ?? ""} ${(item.tags ?? []).join(" ")}`.toLowerCase();
    if (excludePattern && excludePattern.test(titleDesc)) {
      return { score: -100, domainHits: 0 };
    }
    // Reject stub descriptions like "Checkout Page screenshot"
    if (/screenshot$/i.test((item.description ?? "").trim())) {
      return { score: -100, domainHits: 0 };
    }

    let score = 0;
    let domainHits = 0;

    // Bilingual concept scoring + Unified Asset Taxonomy stepped multi-axis re-ranking
    const taxTerms = taxonomyToSearchTerms(item.taxonomy);
    const bilingual = scoreDesignCandidate(expanded, [
      { text: item.title, weight: 8 },
      {
        text: `${item.category} ${(item.styles ?? []).join(" ")} ${(item.tags ?? []).join(" ")} ${taxTerms.join(" ")}`,
        weight: 6,
      },
      {
        text: `${item.taxonomy?.visualSummary ?? ""} ${item.taxonomy?.visualSummaryEn ?? ""} ${item.description ?? ""}`,
        weight: 4,
      },
    ]);
    if (bilingual.score > 0) {
      score += Math.min(26, bilingual.score * 0.75);
      domainHits += bilingual.matchedGroups;
    }
    const axisHits = countMatchedTaxonomyAxes(prompt, item.taxonomy);
    if (axisHits > 0) {
      score += Math.min(24, axisHits * 5);
      domainHits += axisHits;
    }
    score += computeAestheticScoreBoost(item.taxonomy);

    for (const term of includeTerms) {
      if (titleDesc.includes(term.toLowerCase())) {
        domainHits += 1;
        score += 4;
      }
    }
    for (const kw of promptLatin) {
      if (titleDesc.includes(kw)) {
        domainHits += 1;
        score += 3;
      }
    }

    if (targetCats.has(item.category)) score += 4;
    if (item.styles?.some((s) => targetStyles.has(s))) score += 2;

    const isDarkItem = item.tone === "dark" || item.styles?.includes("暗黑科技");
    if (expanded.wantsDark) score += isDarkItem ? 5 : -4;
    if (expanded.wantsLight) score += !isDarkItem ? 5 : -4;

    const resolvedLiveUrl = item.liveUrl || index.liveUrlByBrand.get(normalizeBrandKey(item.title));
    if (resolvedLiveUrl) score += 4;
    if (item.thumbnailUrl) score += 2;
    if (isStandardImageUrl(item.thumbnailUrl)) score += 2;
    if ((item.description ?? "").trim().length >= 40) score += 2;

    return { score, domainHits };
  };

  const wantsMobile = detectAppViewport(prompt) === "mobile";
  const wantsBEnd = classifyWebEntryChannel(prompt).isAppUi;
  const hasAnyFullSite = index.items.some((it) => it.scope === "full-site");
  const candidates = index.items
    .filter((it) => {
      if (!it.thumbnailUrl) return false;
      if (wantsMobile) return it.platform === "mobile";
      if (hasAnyFullSite) return it.scope === "full-site";
      // Unified catalog: full-sites live in official Design Systems, so web-inspiration supplies
      // complementary desktop section / B2B structural modules when no full-sites remain here.
      if (it.platform === "mobile") return false;
      if (wantsBEnd) return it.webScope === "b-end";
      return it.webScope !== "b-end";
    })
    .map((item) => {
      const { score, domainHits } = scoreFullSite(item);
      return { item, score, domainHits };
    })
    // Strict domain relevance gate: must match at least 1 real domain term OR exact category + liveUrl
    .filter(
      (x) =>
        x.score >= 10 &&
        (x.domainHits >= 1 || (targetCats.has(x.item.category) && Boolean(x.item.liveUrl))),
    )
    .sort((a, b) => b.score - a.score);

  if (candidates.length === 0) return [];

  const toRef = (it: WebInspirationItem): RetrievedInspirationRef => {
    const liveUrl = it.liveUrl || index.liveUrlByBrand.get(normalizeBrandKey(it.title));
    const preferredDescription = (it.taxonomy?.visualSummary || it.description || "").trim();
    return {
      id: it.id,
      title: it.title,
      scope: it.scope === "module" ? "module" : "full-site",
      category: it.category,
      styles: it.styles ?? [],
      description: preferredDescription.slice(0, 220),
      ...(it.thumbnailUrl ? { thumbnailUrl: it.thumbnailUrl } : {}),
      ...(liveUrl ? { liveUrl } : {}),
      ...(it.detailUrl ? { detailUrl: it.detailUrl } : {}),
      ...(it.sourceName ? { sourceName: it.sourceName } : {}),
      ...(it.taxonomy ? { taxonomy: it.taxonomy } : {}),
    };
  };

  // Top-K Pool Diversified Selection + Anti-Repeat Rotation:
  // Picks 1–2 genuinely relevant, brand-distinct full-site references from the top relevance band
  // so repeated runs explore across the curated library instead of freezing on candidates[0] forever.
  const picked = diversifyRankedCandidates(candidates, {
    limit: 2,
    getId: (c) => c.item.id,
    getScore: (c) => c.score,
    getGroupKey: (c) => normalizeBrandKey(c.item.title),
    getStyleKey: (c) => buildWebDiversityStyleKey(c.item),
    poolKey: wantsMobile
      ? "auto-web-insp:mobile"
      : wantsBEnd
        ? "auto-web-insp:b-end"
        : "auto-web-insp:full-site",
    minScoreRatio: 0.7,
    candidatePoolCap: 24,
    recordRecent: !process.env.VITEST,
    ...(process.env.VITEST ? { seed: 1 } : {}),
  });

  const primary = picked[0];
  if (!primary) return [];
  const selected: RetrievedInspirationRef[] = [toRef(primary.item)];
  const secondary = picked[1];
  if (
    secondary &&
    normalizeBrandKey(secondary.item.title) !== normalizeBrandKey(primary.item.title) &&
    secondary.domainHits >= 1 &&
    isStandardImageUrl(secondary.item.thumbnailUrl)
  ) {
    selected.push(toRef(secondary.item));
  }

  return selected;
}

function readV4SummariesFromIndex(candidate: string): {
  filePath: string;
  mtimeMs: number;
  size: number;
  summaries: DesignSystemAssetSummary[];
} | null {
  try {
    if (!existsSync(candidate)) return null;
    const stat = statSync(candidate);
    const parsed = JSON.parse(readFileSync(candidate, "utf8")) as {
      summaries?: DesignSystemAssetSummary[];
    };
    const summaries = Array.isArray(parsed.summaries)
      ? parsed.summaries.filter(
          (s) =>
            s &&
            s.isPreset &&
            (s.schemaVersion === "7.0" || s.schemaVersion === "6.0" || s.schemaVersion === "4.0"),
        )
      : [];
    return { filePath: candidate, mtimeMs: stat.mtimeMs, size: stat.size, summaries };
  } catch {
    return null;
  }
}

function readCustomSummariesFromIndex(candidate: string): DesignSystemAssetSummary[] {
  try {
    if (!existsSync(candidate)) return [];
    const parsed = JSON.parse(readFileSync(candidate, "utf8")) as {
      summaries?: DesignSystemAssetSummary[];
    };
    return Array.isArray(parsed.summaries)
      ? parsed.summaries
          .filter((s) => Boolean(s && !s.isPreset && s.id && s.name))
          .map((s) => ({
            ...s,
            tags: Array.isArray(s.tags) ? s.tags : [],
            previewSwatches: Array.isArray(s.previewSwatches) ? s.previewSwatches : [],
          }))
      : [];
  } catch {
    return [];
  }
}

/**
 * Loads user-created (custom, `!isPreset`) Design Systems strictly from the active space.
 * Never leaks custom Design Systems from other spaces.
 */
export function loadLocalCustomDesignSystems(
  dataDir?: string,
  spaceId?: string,
): readonly DesignSystemAssetSummary[] {
  const cleanSpace = spaceId?.trim() || "default";
  const candidates: string[] = [];
  if (dataDir) {
    candidates.push(
      path.join(dataDir, "loom-engine", "design-systems", cleanSpace, "index.json"),
      path.join(dataDir, "design-systems", cleanSpace, "index.json"),
    );
  } else {
    candidates.push(
      path.resolve(process.cwd(), "data/loom-engine/design-systems", cleanSpace, "index.json"),
    );
  }
  const seen = new Set<string>();
  const out: DesignSystemAssetSummary[] = [];
  for (const filePath of candidates) {
    for (const item of readCustomSummariesFromIndex(filePath)) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

export function loadLocalV4DesignSystems(
  dataDir?: string,
  spaceId?: string,
): readonly DesignSystemAssetSummary[] {
  const cleanSpace = spaceId?.trim() || "";
  const cacheKey = `${dataDir ?? ""}::${cleanSpace}`;
  const cached = cachedV4DsIndexes.get(cacheKey);
  if (cached) {
    try {
      if (existsSync(cached.filePath)) {
        const stat = statSync(cached.filePath);
        if (stat.mtimeMs === cached.mtimeMs && stat.size === cached.size) {
          return cached.summaries;
        }
      }
    } catch {
      // Cache stale; reload cleanly below.
    }
    cachedV4DsIndexes.delete(cacheKey);
  }

  const spaceCandidates: string[] = [];
  const fallbackCandidates: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (list: string[], filePath: string) => {
    if (!seen.has(filePath)) {
      seen.add(filePath);
      list.push(filePath);
    }
  };

  if (dataDir) {
    const roots = [
      path.join(dataDir, "loom-engine", "design-systems"),
      path.join(dataDir, "design-systems"),
    ];
    if (cleanSpace) {
      for (const root of roots) {
        pushUnique(spaceCandidates, path.join(root, cleanSpace, "index.json"));
      }
    }
    for (const root of roots) {
      pushUnique(fallbackCandidates, path.join(root, "default", "index.json"));
      try {
        if (existsSync(root)) {
          for (const entry of readdirSync(root, { withFileTypes: true })) {
            if (
              entry.isDirectory() &&
              entry.name !== "default" &&
              entry.name !== "shared-media" &&
              entry.name !== cleanSpace
            ) {
              pushUnique(fallbackCandidates, path.join(root, entry.name, "index.json"));
            }
          }
        }
      } catch {
        // ignore unreadable root
      }
    }
  } else {
    pushUnique(
      fallbackCandidates,
      path.resolve(process.cwd(), "data/loom-engine/design-systems/default/index.json"),
    );
  }

  // 1. Prefer the active space's own non-empty v4 index.json.
  for (const candidate of spaceCandidates) {
    const loaded = readV4SummariesFromIndex(candidate);
    if (loaded && loaded.summaries.length > 0) {
      cachedV4DsIndexes.set(cacheKey, loaded);
      return loaded.summaries;
    }
  }

  // 2. Never settle on an empty/legacy v0 directory — select the richest non-empty v4 index.
  let bestFallback: CachedV4DesignSystemIndex | null = null;
  for (const candidate of fallbackCandidates) {
    const loaded = readV4SummariesFromIndex(candidate);
    if (!loaded || loaded.summaries.length === 0) continue;
    if (!bestFallback || loaded.summaries.length > bestFallback.summaries.length) {
      bestFallback = loaded;
    }
  }

  if (bestFallback) {
    cachedV4DsIndexes.set(cacheKey, bestFallback);
    return bestFallback.summaries;
  }
  return [];
}

interface V4ScoreContext {
  readonly queryLower: string;
  readonly prompt: string;
  readonly track: WebpageTrack;
  readonly expanded: ReturnType<typeof tokenizeAndExpandDesignQuery>;
  readonly matchedRules: readonly DomainMatchRule[];
  readonly includeTerms: readonly string[];
  readonly promptLatin: readonly string[];
  readonly wantsDark: boolean;
  readonly wantsLight: boolean;
  readonly wantsHighEnergyPromo: boolean;
  readonly wantsMinimal: boolean;
}

const HIGH_ENERGY_PROMO_RE =
  /(?:大促|促销|双11|双十一|618|年货节|狂欢|满减|秒杀|活动页|爆款|热卖|promo|campaign|mega\s*sale|flash\s*sale|festival\s*sale)/i;
const EXPLICIT_MINIMAL_RE =
  /(?:极简|克制|留白|冷淡|禅意|编辑风|瑞士网格|minimal|minimalist|whitespace|editorial)/i;
const SPEC_MINIMAL_AUSTERE_RE =
  /(?:minimal|minimalist|minimalism|editorial|swiss|monochrome|quiet|austere|zen|极简|留白|克制|杂志|编辑)/i;
const SPEC_PROMO_VIBRANT_RE =
  /(?:promo|campaign|vibrant|bold|colorful|playful|ecommerce|e-commerce|retail|festive|neon|3d|大促|促销|电商|高饱和|撞色|活力|热闹)/i;

function inferWebIndustryFromPrompt(prompt: string): string | undefined {
  if (
    /(?:电商|大促|双11|双十一|618|商城|购物|零售|卖货|ecommerce|e-commerce|shop|store)/i.test(
      prompt,
    )
  ) {
    return "电商";
  }
  if (/(?:\bai\b|人工智能|大模型|智能体|copilot|llm|agent)/i.test(prompt)) return "AI";
  if (/(?:金融|支付|银行|理财|fintech|finance|crypto|wallet)/i.test(prompt)) return "金融";
  if (/(?:saas|企业软件|云服务|b2b|开发者|devtools)/i.test(prompt)) return "SaaS";
  if (/(?:作品集|工作室|设计机构|画廊|portfolio|agency|studio)/i.test(prompt)) return "创意设计";
  if (/(?:效率|协作|办公|工作台|productivity|workspace)/i.test(prompt)) return "效率工具";
  return undefined;
}

function createV4ScoreContext(prompt: string, track: WebpageTrack): V4ScoreContext {
  const expanded = tokenizeAndExpandDesignQuery(prompt);
  const matchedRules = DOMAIN_RULES.filter((r) => r.pattern.test(prompt));
  const wantsMinimal = EXPLICIT_MINIMAL_RE.test(prompt);
  const wantsHighEnergyPromo = HIGH_ENERGY_PROMO_RE.test(prompt) && !wantsMinimal;
  return {
    queryLower: prompt.toLowerCase(),
    prompt,
    track,
    expanded,
    matchedRules,
    includeTerms: matchedRules.flatMap((r) => r.includeTerms),
    promptLatin: tokenizeLatinKeywords(prompt),
    wantsDark: expanded.wantsDark,
    wantsLight: expanded.wantsLight,
    wantsHighEnergyPromo,
    wantsMinimal,
  };
}

function scoreV4Summary(
  s: DesignSystemAssetSummary,
  ctx: V4ScoreContext,
  allowExclude: boolean,
): {
  excluded: boolean;
  score: number;
  rawScore: number;
  domainHits: number;
  isBSideMatch: boolean;
} {
  const projectedTax = s.taxonomy ?? projectDesignSystemToWebTaxonomy(s);
  const projectedTerms = taxonomyToSearchTerms(projectedTax);
  const facetText = [
    (s.facets?.domain ?? []).join(" "),
    (s.facets?.style ?? []).join(" "),
    (s.facets?.layout ?? []).join(" "),
    (s.facets?.mood ?? []).join(" "),
    (s.facets?.pageType ?? []).join(" "),
    projectedTerms.join(" "),
  ].join(" ");
  const searchable = [
    s.name,
    s.description,
    s.descriptionEn ?? "",
    s.tags.join(" "),
    (s.tagsEn ?? []).join(" "),
    facetText,
    s.displayFont ?? "",
    s.bodyFont ?? "",
    s.materialArchetype ?? "",
  ]
    .join(" ")
    .toLowerCase();

  if (allowExclude && ctx.matchedRules.some((r) => r.excludePattern?.test(searchable))) {
    return { excluded: true, score: 0, rawScore: 0, domainHits: 0, isBSideMatch: false };
  }

  let score = 0;
  let domainHits = 0;

  const cleanName = s.name.trim().toLowerCase();
  if (cleanName.length >= 3 && ctx.queryLower.includes(cleanName)) {
    score += 18;
    domainHits += 2;
  }

  const bilingual = scoreDesignCandidate(ctx.expanded, [
    { text: s.name, weight: 8 },
    { text: `${s.tags.join(" ")} ${(s.tagsEn ?? []).join(" ")} ${facetText}`, weight: 6 },
    { text: `${s.description} ${s.descriptionEn ?? ""} ${s.materialArchetype ?? ""}`, weight: 4 },
  ]);
  if (bilingual.score > 0) {
    score += Math.min(26, bilingual.score * 0.7);
    domainHits += bilingual.matchedGroups;
  }
  const axisHits = countMatchedTaxonomyAxes(ctx.prompt, projectedTax);
  if (axisHits > 0) {
    score += Math.min(20, axisHits * 4);
    domainHits += axisHits;
  }

  for (const term of ctx.includeTerms) {
    if (searchable.includes(term.toLowerCase())) {
      score += 3;
      domainHits += 1;
    }
  }
  for (const kw of ctx.promptLatin) {
    if (searchable.includes(kw)) {
      score += 4;
      domainHits += 1;
    }
  }

  let isBSideMatch = false;
  if (ctx.track === "b-side-admin" || ctx.track === "b-side-dashboard") {
    const isOffTopicForBSide =
      /(luxury|editorial|ceramic|fashion|restaurant|magazine|gallery|museum|dam|weather|rainfall|水坝|蓄水|降雨|杂志|建筑|时尚|餐饮)/i.test(
        searchable,
      );
    if (isOffTopicForBSide) {
      score -= 10;
    } else if (
      /(saas|b2b|dashboard|console|analytics|telemetry|admin|crm|workspace|workbench|erp|数据|看板|监控|后台|工作台)/i.test(
        searchable,
      )
    ) {
      score += 6;
      domainHits += 1;
      isBSideMatch = true;
    }
  } else if (s.coverImageUrl) {
    score += 2;
  }

  const isDark = s.previewTheme?.isDark === true;
  if (ctx.wantsDark) score += isDark ? 6 : -8;
  if (ctx.wantsLight) score += !isDark ? 6 : -8;

  // Density/vibe polarity guard: stop austere minimalist DESIGN.md specs from hijacking
  // high-energy commercial promo pages (while keeping explicit minimalist promos safe).
  const isSpecMinimal = SPEC_MINIMAL_AUSTERE_RE.test(searchable);
  const isSpecPromoVibrant = SPEC_PROMO_VIBRANT_RE.test(searchable);
  if (ctx.wantsHighEnergyPromo) {
    if (isSpecPromoVibrant) {
      score += 6;
    } else if (isSpecMinimal) {
      score -= 10;
    }
  } else if (ctx.wantsMinimal) {
    if (isSpecMinimal) {
      score += 4;
    } else if (isSpecPromoVibrant) {
      score -= 5;
    }
  }

  const rawScore = score;
  // L2 Priority Layer: surface advanced `depth: "full"` (v6 complete) specs ahead of legacy v4/visual.
  // Relevance gating MUST inspect `rawScore` so low-relevance specs cannot pass via the depth bonus alone.
  if (rawScore > 0 && resolveSummaryDepth(s) === "full") {
    score += L2_DEPTH_FULL_QUERY_BOOST;
  }

  return { excluded: false, score, rawScore, domainHits, isBSideMatch };
}

export function pickMatchingV4DesignSystem(
  summaries: readonly DesignSystemAssetSummary[],
  prompt: string,
  track: WebpageTrack,
): MatchedV4DesignSystem | undefined {
  if (summaries.length === 0 || !prompt.trim()) return undefined;
  const ctx = createV4ScoreContext(prompt, track);
  const isBSideTrack = track === "b-side-admin" || track === "b-side-dashboard";
  const candidates: Array<{ summary: DesignSystemAssetSummary; score: number; rawScore: number }> =
    [];

  for (const s of summaries) {
    const hit = scoreV4Summary(s, ctx, true);
    if (hit.excluded || hit.domainHits < 1) continue;
    // Gate on pre-depth `rawScore` so unrelated `depth: "full"` sites cannot hijack low-match queries.
    const minRawScore = isBSideTrack ? (hit.isBSideMatch ? 12 : 22) : 12;
    if (hit.rawScore >= minRawScore && hit.score >= 12) {
      candidates.push({ summary: s, score: hit.score, rawScore: hit.rawScore });
    }
  }

  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => b.score - a.score);

  // Rotate inside top high-relevance band so all 885+ design systems participate instead of locking on #1
  const [best] = diversifyRankedCandidates(candidates, {
    limit: 1,
    getId: (c) => c.summary.id,
    getScore: (c) => c.score,
    getGroupKey: (c) => c.summary.name.split(/[·—–-]/)[0]?.trim() || c.summary.id,
    getStyleKey: (c) =>
      `${c.summary.previewTheme?.isDark ? "dark" : "light"}:${c.summary.materialArchetype ?? ""}`,
    poolKey: "auto-v4-ds",
    minScoreRatio: 0.72,
    candidatePoolCap: 18,
    recordRecent: !process.env.VITEST,
    ...(process.env.VITEST ? { seed: 1 } : {}),
  });

  if (!best) return undefined;
  return {
    id: best.summary.id,
    name: best.summary.name,
    ...(best.summary.coverImageUrl ? { coverImageUrl: best.summary.coverImageUrl } : {}),
    ...(best.summary.liveUrl ? { liveUrl: best.summary.liveUrl } : {}),
    score: best.score,
    rawScore: best.rawScore,
    depth: resolveSummaryDepth(best.summary),
    granularity: best.summary.granularity === "section" ? "section" : "site",
    ...(best.summary.schemaVersion ? { schemaVersion: best.summary.schemaVersion } : {}),
  };
}

function pickMatchingCustomDesignSystem(
  summaries: readonly DesignSystemAssetSummary[],
  prompt: string,
  track: WebpageTrack,
  strategy: ReferenceStrategy,
): MatchedV4DesignSystem | undefined {
  if (summaries.length === 0 || !prompt.trim()) return undefined;
  const ctx = createV4ScoreContext(prompt, track);
  const candidates: Array<{ summary: DesignSystemAssetSummary; score: number }> = [];
  for (const s of summaries) {
    const hit = scoreV4Summary(s, ctx, false);
    const minThreshold = strategy === "library_only" ? 4 : 10;
    const minDomains = strategy === "library_only" ? 0 : 1;
    if (!hit.excluded && hit.score >= minThreshold && hit.domainHits >= minDomains) {
      candidates.push({ summary: s, score: hit.score });
    }
  }
  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0]!;
  return {
    id: best.summary.id,
    name: best.summary.name,
    ...(best.summary.coverImageUrl ? { coverImageUrl: best.summary.coverImageUrl } : {}),
    ...(best.summary.liveUrl ? { liveUrl: best.summary.liveUrl } : {}),
    score: best.score,
    isCustom: true,
    origin: "personal-library",
    depth: resolveSummaryDepth(best.summary),
    granularity: best.summary.granularity === "section" ? "section" : "site",
    ...(best.summary.schemaVersion ? { schemaVersion: best.summary.schemaVersion } : {}),
  };
}

/**
 * Builds a diverse shortlist of design systems for semantic LLM selection.
 * Under `auto` (default), relevant active-space custom Design Systems and official v4 presets
 * compete fairly on relevance score; `library_first` boosts custom DS above presets;
 * `library_only` restricts to custom DS; `inspiration_only` uses official presets only;
 * `off` returns `[]`.
 */
export function buildV4DesignSystemShortlist(input: {
  readonly dataDir?: string;
  readonly spaceId?: string;
  readonly prompt: string;
  readonly title?: string;
  readonly track: WebpageTrack;
  readonly limit?: number;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
}): readonly DesignSystemAssetSummary[] {
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  if (strategy === "off") return [];

  const customSummaries =
    strategy === "auto" || strategy === "library_first" || strategy === "library_only"
      ? loadLocalCustomDesignSystems(input.dataDir, input.spaceId)
      : [];
  const presetSummaries =
    strategy === "auto" || strategy === "library_first" || strategy === "inspiration_only"
      ? loadLocalV4DesignSystems(input.dataDir, input.spaceId)
      : [];
  const summaries = [...customSummaries, ...presetSummaries];
  if (summaries.length === 0) return [];

  const limit = Math.max(1, Math.min(32, Math.round(input.limit ?? 16)));
  const fullQuery = `${input.title ?? ""}\n${input.prompt}`.trim();
  const ctx = createV4ScoreContext(fullQuery, input.track);

  const scorePass = (allowExclude: boolean) => {
    const list: Array<{ summary: DesignSystemAssetSummary; score: number }> = [];
    for (const s of summaries) {
      const isCustom = !s.isPreset;
      const hit = scoreV4Summary(s, ctx, isCustom ? false : allowExclude);
      if (hit.excluded) continue;
      // Under `auto` or `library_first`, only include custom Design Systems that actually relate to
      // the query so an unrelated personal spec never hijacks a fresh topic.
      if (isCustom && (strategy === "auto" || strategy === "library_first") && hit.score <= 0) {
        continue;
      }
      const tax = s.taxonomy ?? projectDesignSystemToWebTaxonomy(s);
      const isDark = s.previewTheme?.isDark === true;
      let softScore = hit.score + (s.auditPassed ? 3 : 0) + (s.coverImageUrl ? 2 : 0);
      softScore += Math.max(0, Math.min(10, tax.aestheticScore ?? 7)) * 0.5;
      if (resolveSummaryDepth(s) === "full") {
        softScore += L2_DEPTH_FULL_QUERY_BOOST;
      }
      if (isCustom && strategy === "library_first") {
        softScore += 18;
      }
      // Unless dark mode is requested on showcase pages, favor clean light/editorial systems
      // so fallback candidates suit reading, history, and general editorial experiences cleanly.
      if (input.track === "c-side-showcase" && !ctx.wantsDark && !ctx.wantsLight) {
        if (!isDark) softScore += 2.5;
        if (tax.style?.some((st) => st === "editorial" || st === "minimal")) {
          softScore += 2;
        }
      }
      list.push({ summary: s, score: softScore });
    }
    return list;
  };

  let scored = scorePass(true);
  if (scored.length === 0) {
    scored = scorePass(false);
  }
  scored.sort((a, b) => b.score - a.score);

  const diverse = diversifyRankedCandidates(scored, {
    limit,
    getId: (c) => c.summary.id,
    getScore: (c) => c.score,
    getGroupKey: (c) => c.summary.name.split(/[·—–-]/)[0]?.trim() || c.summary.id,
    getStyleKey: (c) => {
      const tax = c.summary.taxonomy ?? projectDesignSystemToWebTaxonomy(c.summary);
      return `${c.summary.previewTheme?.isDark ? "dark" : "light"}:${tax.style?.[0] ?? c.summary.materialArchetype ?? ""}`;
    },
    minScoreRatio: 0.15,
    candidatePoolCap: Math.min(scored.length, Math.max(48, limit * 5)),
    recordRecent: false,
    ...(process.env.VITEST ? { seed: 1 } : {}),
  });

  if (diverse.length > 0) {
    return diverse.map((item) => item.summary);
  }
  return scored.slice(0, limit).map((item) => item.summary);
}

/**
 * Cloud-backed async variant of `buildV4DesignSystemShortlist`:
 * Queries `CloudAestheticSearchClient.searchDesignSystems` when local disk has no bulk-mirrored
 * official v4/v6 catalog (the hardened production default), while still merging active-space
 * custom Design Systems according to `referenceStrategy`.
 */
export async function buildV4DesignSystemShortlistAsync(input: {
  readonly dataDir?: string;
  readonly spaceId?: string;
  readonly prompt: string;
  readonly title?: string;
  readonly track: WebpageTrack;
  readonly limit?: number;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly cloudClient?:
    | Pick<CloudAestheticSearchClient, "isConfigured" | "searchDesignSystems">
    | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<readonly DesignSystemAssetSummary[]> {
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  if (strategy === "off") return [];

  const localShortlist = buildV4DesignSystemShortlist(input);
  if (strategy === "library_only") return localShortlist;

  const localPresets = loadLocalV4DesignSystems(input.dataDir, input.spaceId);
  const client = input.cloudClient ?? cloudWebRetriever;
  if (localPresets.length > 0 || !client.isConfigured()) {
    return localShortlist;
  }

  const fullQuery = `${input.title ?? ""}\n${input.prompt}`.trim();
  const ctx = createV4ScoreContext(fullQuery, input.track);
  const limit = Math.max(1, Math.min(32, Math.round(input.limit ?? 16)));
  let cloudPresets: readonly DesignSystemAssetSummary[] = [];
  try {
    const res = await client.searchDesignSystems(
      {
        q: fullQuery.slice(0, 120),
        ...(ctx.wantsDark ? { tone: "dark" } : ctx.wantsLight ? { tone: "light" } : {}),
        granularity: "site",
        limit: Math.min(48, Math.max(24, limit * 2)),
        includeCounts: false,
      },
      { timeoutMs: input.timeoutMs ?? 4_000 },
    );
    cloudPresets = res.items;
    if (cloudPresets.length === 0) {
      const broad = await client.searchDesignSystems(
        {
          ...(ctx.wantsDark ? { tone: "dark" } : ctx.wantsLight ? { tone: "light" } : {}),
          granularity: "site",
          limit: Math.min(36, Math.max(16, limit * 2)),
          includeCounts: false,
        },
        { timeoutMs: input.timeoutMs ?? 4_000 },
      );
      cloudPresets = broad.items;
    }
  } catch {
    return localShortlist;
  }

  const customSummaries =
    strategy === "auto" || strategy === "library_first"
      ? loadLocalCustomDesignSystems(input.dataDir, input.spaceId)
      : [];
  const merged = [...customSummaries, ...cloudPresets];
  if (merged.length === 0) return localShortlist;

  const scored: Array<{ summary: DesignSystemAssetSummary; score: number }> = [];
  for (const s of merged) {
    const isCustom = !s.isPreset;
    const hit = scoreV4Summary(s, ctx, !isCustom);
    if (hit.excluded) continue;
    if (isCustom && (strategy === "auto" || strategy === "library_first") && hit.score <= 0) {
      continue;
    }
    const tax = s.taxonomy ?? projectDesignSystemToWebTaxonomy(s);
    const isDark = s.previewTheme?.isDark === true;
    let softScore = hit.score + (s.auditPassed ? 3 : 0) + (s.coverImageUrl ? 2 : 0);
    softScore += Math.max(0, Math.min(10, tax.aestheticScore ?? 7)) * 0.5;
    if (resolveSummaryDepth(s) === "full") softScore += L2_DEPTH_FULL_QUERY_BOOST;
    if (isCustom && strategy === "library_first") softScore += 18;
    if (input.track === "c-side-showcase" && !ctx.wantsDark && !ctx.wantsLight) {
      if (!isDark) softScore += 2.5;
      if (tax.style?.some((st) => st === "editorial" || st === "minimal")) softScore += 2;
    }
    scored.push({ summary: s, score: softScore });
  }
  scored.sort((a, b) => b.score - a.score);
  return (scored.length > 0 ? scored : merged.map((summary) => ({ summary, score: 1 })))
    .slice(0, limit)
    .map((entry) => entry.summary);
}

/**
 * Resolves the active webpage track + 4-level visual/design-system reference in < 10ms.
 */
export function retrieveWebDesignReference(input: {
  prompt: string;
  title?: string;
  dataDir?: string;
  spaceId?: string;
  explicitDesignSystem?: { readonly name: string; readonly markdown: string };
  fastMode?: boolean;
  skipLegacyWebRefs?: boolean;
  excludePresetIds?: readonly string[];
  referenceStrategy?: ReferenceStrategy | undefined;
}): WebDesignReferenceResolution {
  const start = Date.now();
  const fullQuery = `${input.title ?? ""}\n${input.prompt}`.trim();
  const track = classifyWebpageTrack(fullQuery, input.explicitDesignSystem?.markdown);
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");

  // L0: User explicitly attached or recalled a DESIGN.md
  if (input.explicitDesignSystem?.markdown?.trim()) {
    return {
      track,
      level: "L0-explicit",
      presetName: input.explicitDesignSystem.name,
      inspirationRefs: [],
      promptBlock: [
        `[设计寻源 · L0 用户绑定规范（轨道=${track}）]`,
        `- 严格锁定设计规范「${input.explicitDesignSystem.name}」，不擅自漂移色彩与字体。`,
      ].join("\n"),
      retrievalMs: Date.now() - start,
    };
  }

  const preset = selectPresetForTrackAndPrompt(track, fullQuery, input.excludePresetIds);
  const presetMarkdown = compileDesignSystemSpec(preset.ir).markdown;
  const compactTokensBlock = formatCompactPresetTokens(preset);

  if (strategy === "off") {
    return {
      track,
      level: "L2-preset",
      presetId: preset.presetId,
      presetName: preset.ir.name,
      presetMarkdown,
      compactTokensBlock,
      inspirationRefs: [],
      promptBlock: compactTokensBlock,
      retrievalMs: Date.now() - start,
    };
  }

  const customSummaries =
    !input.fastMode &&
    (strategy === "auto" || strategy === "library_first" || strategy === "library_only")
      ? loadLocalCustomDesignSystems(input.dataDir, input.spaceId)
      : [];
  const matchedCustom = pickMatchingCustomDesignSystem(customSummaries, fullQuery, track, strategy);

  const v4Summaries =
    !input.fastMode &&
    (!matchedCustom || strategy === "auto") &&
    (strategy === "auto" || strategy === "library_first" || strategy === "inspiration_only")
      ? loadLocalV4DesignSystems(input.dataDir, input.spaceId)
      : [];
  const matchedPreset =
    !matchedCustom || strategy === "auto"
      ? pickMatchingV4DesignSystem(v4Summaries, fullQuery, track)
      : undefined;
  const preferPresetInAuto =
    strategy === "auto" &&
    matchedCustom &&
    matchedPreset &&
    matchedPreset.score > matchedCustom.score;
  const matchedDesignSystem: MatchedV4DesignSystem | undefined = preferPresetInAuto
    ? { ...matchedPreset, origin: "public-inspiration" }
    : (matchedCustom ??
      (matchedPreset ? { ...matchedPreset, origin: "public-inspiration" } : undefined));
  const matchedDsLine = matchedDesignSystem
    ? matchedDesignSystem.isCustom
      ? `[用户自建设计规范优先匹配：${matchedDesignSystem.name}（id: ${matchedDesignSystem.id}）${matchedDesignSystem.coverImageUrl ? " · 已附带封面截图参考" : ""}]`
      : `[官方设计系统自动匹配：${matchedDesignSystem.name}（id: ${matchedDesignSystem.id}）${matchedDesignSystem.coverImageUrl ? " · 已附带真实视觉封面截图参考" : ""}]`
    : undefined;

  // B-side admin & dashboard, `library_only`, explicit skip, or Route A (`depth: "full"`)
  // skip scanning the 20MB legacy screenshot `web-inspiration.json` index.
  if (
    track !== "c-side-showcase" ||
    input.fastMode ||
    input.skipLegacyWebRefs ||
    strategy === "library_only" ||
    (matchedDesignSystem?.depth === "full" &&
      (matchedDesignSystem.isCustom === true || (matchedDesignSystem.rawScore ?? 0) >= 20))
  ) {
    return {
      track,
      level: "L2-preset",
      presetId: preset.presetId,
      presetName: preset.ir.name,
      presetMarkdown,
      compactTokensBlock,
      ...(matchedDesignSystem ? { matchedDesignSystem } : {}),
      inspirationRefs: [],
      promptBlock: matchedDsLine ? `${matchedDsLine}\n\n${compactTokensBlock}` : compactTokensBlock,
      retrievalMs: Date.now() - start,
    };
  }

  // L1: C-side showcase searches our 14,479-item local web inspiration library with bilingual precision
  const index = loadLocalInspirationIndex(input.dataDir);
  const refs = pickLocalInspirationRefs(index, fullQuery);

  if (refs.length > 0) {
    return {
      track,
      level: "L1-inspiration",
      presetId: preset.presetId,
      presetName: preset.ir.name,
      presetMarkdown,
      compactTokensBlock,
      ...(matchedDesignSystem ? { matchedDesignSystem } : {}),
      inspirationRefs: refs,
      promptBlock: [
        ...(matchedDsLine ? [matchedDsLine, ""] : []),
        formatReferenceSummaryBlock(refs),
        "",
        compactTokensBlock,
      ].join("\n"),
      retrievalMs: Date.now() - start,
    };
  }

  // Fallback to L2 when local inspiration index has no strongly matched site
  return {
    track,
    level: "L2-preset",
    presetId: preset.presetId,
    presetName: preset.ir.name,
    presetMarkdown,
    compactTokensBlock,
    ...(matchedDesignSystem ? { matchedDesignSystem } : {}),
    inspirationRefs: [],
    promptBlock: matchedDsLine ? `${matchedDsLine}\n\n${compactTokensBlock}` : compactTokensBlock,
    retrievalMs: Date.now() - start,
  };
}

const cloudWebRetriever = new CloudAestheticSearchClient();

/**
 * Cloud-first async variant of `retrieveWebDesignReference`:
 * Uses the unified cloud inspiration API (`/v1/search`, `channel: "web"`) for L1 references
 * instead of reading local `web-inspiration.json` from disk, falling back cleanly when offline.
 */
export async function retrieveWebDesignReferenceAsync(input: {
  prompt: string;
  title?: string;
  dataDir?: string;
  spaceId?: string;
  explicitDesignSystem?: { readonly name: string; readonly markdown: string };
  fastMode?: boolean;
  skipLegacyWebRefs?: boolean;
  excludePresetIds?: readonly string[];
  referenceStrategy?: ReferenceStrategy | undefined;
  /** Optional cloud client injection for deterministic unit tests. */
  cloudClient?:
    | (Pick<CloudAestheticSearchClient, "isConfigured" | "searchChannel"> &
        Partial<Pick<CloudAestheticSearchClient, "searchDesignSystems">>)
    | undefined;
  timeoutMs?: number | undefined;
}): Promise<WebDesignReferenceResolution> {
  const start = Date.now();
  const base = retrieveWebDesignReference({ ...input, fastMode: true });
  if (
    base.level === "L0-explicit" ||
    input.fastMode ||
    input.referenceStrategy === "off" ||
    input.referenceStrategy === "library_only"
  ) {
    return base;
  }

  // Re-run full sync resolution only for local custom/v4 DS matching + preset baseline when not fastMode
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  const fullQuery = `${input.title ?? ""}\n${input.prompt}`.trim();
  const track = base.track;
  const activeCloudClient = input.cloudClient ?? cloudWebRetriever;
  if (track !== "c-side-showcase" || !activeCloudClient.isConfigured()) {
    return retrieveWebDesignReference(input);
  }

  const customSummaries =
    strategy === "auto" || strategy === "library_first"
      ? loadLocalCustomDesignSystems(input.dataDir, input.spaceId)
      : [];
  const matchedCustom = pickMatchingCustomDesignSystem(customSummaries, fullQuery, track, strategy);
  let v4Summaries: readonly DesignSystemAssetSummary[] =
    !matchedCustom || strategy === "auto"
      ? loadLocalV4DesignSystems(input.dataDir, input.spaceId)
      : [];
  if (
    v4Summaries.length === 0 &&
    (!matchedCustom || strategy === "auto") &&
    activeCloudClient.searchDesignSystems
  ) {
    try {
      const prelimCtx = createV4ScoreContext(fullQuery, track);
      const cloudDsRes = await activeCloudClient.searchDesignSystems(
        {
          q: fullQuery.slice(0, 120),
          ...(prelimCtx.wantsDark
            ? { tone: "dark" }
            : prelimCtx.wantsLight
              ? { tone: "light" }
              : {}),
          granularity: "site",
          limit: 24,
          includeCounts: false,
        },
        { timeoutMs: input.timeoutMs ?? 4_000 },
      );
      v4Summaries = cloudDsRes.items;
    } catch {
      // Non-fatal: continue with local presets and web visual references
    }
  }
  const matchedPreset =
    !matchedCustom || strategy === "auto"
      ? pickMatchingV4DesignSystem(v4Summaries, fullQuery, track)
      : undefined;
  const preferPresetInAuto =
    strategy === "auto" &&
    matchedCustom &&
    matchedPreset &&
    matchedPreset.score > matchedCustom.score;
  const matchedDesignSystem: MatchedV4DesignSystem | undefined = preferPresetInAuto
    ? { ...matchedPreset, origin: "public-inspiration" }
    : (matchedCustom ??
      (matchedPreset ? { ...matchedPreset, origin: "public-inspiration" } : undefined));
  const matchedDsLine = matchedDesignSystem
    ? matchedDesignSystem.isCustom
      ? `[用户自建设计规范优先匹配：${matchedDesignSystem.name}（id: ${matchedDesignSystem.id}）${matchedDesignSystem.coverImageUrl ? " · 已附带封面截图参考" : ""}]`
      : `[官方设计系统自动匹配：${matchedDesignSystem.name}（id: ${matchedDesignSystem.id}）${matchedDesignSystem.coverImageUrl ? " · 已附带真实视觉封面截图参考" : ""}]`
    : undefined;

  const queryCtx = createV4ScoreContext(fullQuery, track);
  // Fast-path short-circuit: skip remote screenshot lookup when caller explicitly opts out or
  // L2 already matched a self-contained `depth: "full"` spec — EXCEPT on high-energy promo
  // campaigns where visual reference diversity prevents austere specs from dominating.
  const canShortCircuitFullDs =
    matchedDesignSystem?.depth === "full" &&
    (!queryCtx.wantsHighEnergyPromo || matchedDesignSystem.isCustom === true) &&
    (matchedDesignSystem.isCustom === true || (matchedDesignSystem.rawScore ?? 0) >= 20);
  if (input.skipLegacyWebRefs || canShortCircuitFullDs) {
    return {
      track,
      level: "L2-preset",
      presetId: base.presetId,
      presetName: base.presetName,
      presetMarkdown: base.presetMarkdown,
      compactTokensBlock: base.compactTokensBlock,
      ...(matchedDesignSystem ? { matchedDesignSystem } : {}),
      inspirationRefs: [],
      promptBlock: matchedDsLine
        ? `${matchedDsLine}\n\n${base.compactTokensBlock ?? ""}`
        : (base.compactTokensBlock ?? ""),
      retrievalMs: Date.now() - start,
    };
  }

  const inferredTone = queryCtx.wantsDark ? "dark" : queryCtx.wantsLight ? "light" : undefined;
  const inferredIndustry = inferWebIndustryFromPrompt(fullQuery);

  try {
    const unified = await searchUnifiedReferences({
      profile: "website",
      rawQuery: [input.title, input.prompt],
      hardFilters: { excludeBEnd: true },
      limit: 3,
      minDesired: 2,
      diversify: true,
      timeoutMs: input.timeoutMs,
      cacheNamespace: input.cloudClient ? undefined : "webpage-cloud-fallback",
      fetchCloud: async ({ q, timeoutMs }) => {
        const res = await activeCloudClient.searchChannel(
          "web",
          {
            ...(q ? { q } : {}),
            platform: "web",
            ...(inferredTone ? { tone: inferredTone } : {}),
            ...(inferredIndustry ? { industry: inferredIndustry } : {}),
            limit: 12,
          },
          { timeoutMs },
        );
        return res.items ?? [];
      },
    });
    const refs: RetrievedInspirationRef[] = unified.items.slice(0, 3).map((item) => ({
      id: item.id,
      title: item.title,
      scope: item.scope === "full-site" ? "full-site" : "module",
      category: item.category,
      styles: item.styles ?? [],
      description: (item.description ?? "").trim().slice(0, 220),
      ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
      ...(item.liveUrl ? { liveUrl: item.liveUrl } : {}),
      ...(item.detailUrl ? { detailUrl: item.detailUrl } : {}),
      ...(item.sourceName ? { sourceName: item.sourceName } : {}),
      ...(item.taxonomy ? { taxonomy: item.taxonomy } : {}),
    }));
    if (refs.length > 0) {
      return {
        ...base,
        level: "L1-inspiration",
        ...(matchedDesignSystem ? { matchedDesignSystem } : {}),
        inspirationRefs: refs,
        promptBlock: [
          ...(matchedDsLine ? [matchedDsLine, ""] : []),
          formatReferenceSummaryBlock(refs),
          "",
          base.compactTokensBlock ?? base.promptBlock,
        ].join("\n"),
        retrievalMs: Date.now() - start,
      };
    }
  } catch {
    // Non-blocking: fall back to sync preset/local resolution below.
  }

  return retrieveWebDesignReference(input);
}

function formatReferenceSummaryBlock(refs: readonly RetrievedInspirationRef[]): string {
  const lines = refs.map((r, idx) => {
    const urlPart = r.liveUrl ? ` · 官网：${r.liveUrl}` : "";
    const styleStr = r.styles.length ? r.styles.join("/") : "现代克制";
    const descPart = r.description ? ` — ${r.description}` : "";
    return `${idx + 1}. 《${r.title}》（${r.category} · ${styleStr}${urlPart}）${descPart}`;
  });
  return [
    `[真实获奖网站视觉参考（Sample, don't bite）]`,
    ...lines,
    `- 用法：若同时附带了上述网站的真实截图与页面结构，请**直接照着参考图的版式比例、首屏留白、区块节奏与字号反差来搭骨架**，将品牌、文案、交互与数据 100% 替换为本次中文需求，严禁照抄原站文字或品牌名。`,
  ].join("\n");
}

function sanitizeCacheKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 96);
}

function mimeFromUrlOrHeader(
  url: string,
  contentType?: string | null,
): { mime: SupportedRefImageMimeType; ext: string } | null {
  const ct = (contentType ?? "").toLowerCase();
  if (ct.includes("image/jpeg") || ct.includes("image/jpg"))
    return { mime: "image/jpeg", ext: ".jpg" };
  if (ct.includes("image/png")) return { mime: "image/png", ext: ".png" };
  if (ct.includes("image/webp")) return { mime: "image/webp", ext: ".webp" };
  if (ct.includes("image/gif")) return { mime: "image/gif", ext: ".gif" };
  const cleanUrl = url.split(/[?#]/)[0]!.toLowerCase();
  if (cleanUrl.endsWith(".jpg") || cleanUrl.endsWith(".jpeg"))
    return { mime: "image/jpeg", ext: ".jpg" };
  if (cleanUrl.endsWith(".png")) return { mime: "image/png", ext: ".png" };
  if (cleanUrl.endsWith(".webp")) return { mime: "image/webp", ext: ".webp" };
  if (cleanUrl.endsWith(".gif")) return { mime: "image/gif", ext: ".gif" };
  return null;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractLiveSiteStructuralDnaFromHtml(url: string, html: string): LiveSiteStructuralDna {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const pageTitle = titleMatch ? stripTags(titleMatch[1] ?? "").slice(0, 100) : undefined;

  const metaDescMatch =
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i.exec(html);
  const metaDescription = metaDescMatch?.[1]?.trim().slice(0, 180);

  const themeColorMatch =
    /<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']theme-color["']/i.exec(html);
  const themeColor = themeColorMatch?.[1]?.trim();

  // Extract concise navigation link labels from <header> or <nav>
  const navBlock =
    /<nav\b[^>]*>([\s\S]*?)<\/nav>/i.exec(html)?.[1] ??
    /<header\b[^>]*>([\s\S]*?)<\/header>/i.exec(html)?.[1] ??
    "";
  const navItems: string[] = [];
  for (const m of navBlock.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = stripTags(m[1] ?? "");
    if (label && label.length <= 28 && !navItems.includes(label)) {
      navItems.push(label);
      if (navItems.length >= 7) break;
    }
  }

  // Extract top H1 / H2 headings in document order
  const headings: string[] = [];
  for (const m of html.matchAll(/<(h[12])\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = stripTags(m[2] ?? "");
    if (text && text.length >= 2 && text.length <= 90 && !headings.includes(text)) {
      headings.push(`${m[1]!.toUpperCase()}: ${text}`);
      if (headings.length >= 8) break;
    }
  }

  const sectionCount = (html.match(/<section\b/gi) ?? []).length;

  // Detect webfont families from Google Fonts links or inline font-family rules
  const fontSet = new Set<string>();
  for (const m of html.matchAll(/fonts\.googleapis\.com\/css2?\?[^"'>]*family=([^"'&>]+)/gi)) {
    const fam = decodeURIComponent(m[1] ?? "")
      .split(":")[0]!
      .replace(/\+/g, " ")
      .trim();
    if (fam && fam.length <= 40) fontSet.add(fam);
  }
  for (const m of html.matchAll(/font-family\s*:\s*["']?([A-Za-z][A-Za-z0-9\s-]{2,28})/gi)) {
    const fam = (m[1] ?? "").trim();
    if (
      fam &&
      !/^(inherit|sans-serif|serif|monospace|system-ui|ui-sans-serif|-apple-system)$/i.test(fam)
    ) {
      fontSet.add(fam);
      if (fontSet.size >= 4) break;
    }
  }

  // Detect recurring hex colors from inline <style> blocks
  const styleText = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] ?? "")
    .join("\n")
    .slice(0, 60_000);
  const colorCounts = new Map<string, number>();
  for (const m of styleText.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
    const hex = m[0].toUpperCase();
    colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1);
  }
  const colorHints = [...colorCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hex]) => hex);

  return {
    url,
    fetchedAt: new Date().toISOString(),
    ...(pageTitle ? { pageTitle } : {}),
    ...(metaDescription ? { metaDescription } : {}),
    ...(themeColor ? { themeColor } : {}),
    navItems,
    headings,
    sectionCount,
    fontHints: [...fontSet].slice(0, 4),
    colorHints,
  };
}

/**
 * Downloads & caches reference screenshots (`thumbnailUrl`) and lightweight live-site structural DNA (`liveUrl`)
 * so the multimodal webpage generator ACTUALLY SEES the winning reference site and its real page skeleton.
 * Cached on disk under `<dataDir>/loom-engine/loom-inspiration/ref-cache/` so repeat hits take 0ms.
 * Never throws; any timeout/network failure gracefully degrades.
 */
export async function hydrateInspirationReferences(
  refs: readonly RetrievedInspirationRef[],
  options?: {
    readonly dataDir?: string;
    readonly maxRefs?: number;
    readonly fetchLiveUrl?: boolean;
    readonly timeoutMs?: number;
  },
): Promise<HydratedInspirationReference[]> {
  if (refs.length === 0) return [];
  const maxRefs = Math.max(1, Math.min(2, options?.maxRefs ?? 1));
  const screenshotTimeoutMs = options?.timeoutMs ?? 8_000;
  const liveTimeoutMs = Math.min(options?.timeoutMs ?? 5_000, 6_000);
  // Default false: 13-dim craft anatomy + high-res screenshot outperform slow live HTML scraping
  // (avoids 2-6s network timeout drag on overseas showcase sites).
  const fetchLive = options?.fetchLiveUrl === true;

  const cacheDir = options?.dataDir
    ? path.join(options.dataDir, "loom-engine", "loom-inspiration", "ref-cache")
    : path.resolve(process.cwd(), "data/loom-engine/loom-inspiration/ref-cache");

  try {
    mkdirSync(cacheDir, { recursive: true });
  } catch {
    return refs.slice(0, maxRefs).map((ref) => ({ ref }));
  }

  const hydrateOne = async (
    ref: RetrievedInspirationRef,
  ): Promise<HydratedInspirationReference> => {
    const safeKey = sanitizeCacheKey(ref.id);
    let screenshotPath: string | undefined;
    let screenshotMimeType: SupportedRefImageMimeType | undefined;
    let liveStructure: LiveSiteStructuralDna | undefined;

    // 1. Hydrate reference screenshot (thumbnailUrl) with disk cache
    if (ref.thumbnailUrl) {
      const exts: Array<{ ext: string; mime: SupportedRefImageMimeType }> = [
        { ext: ".webp", mime: "image/webp" },
        { ext: ".jpg", mime: "image/jpeg" },
        { ext: ".png", mime: "image/png" },
        { ext: ".gif", mime: "image/gif" },
      ];
      for (const candidate of exts) {
        const cachedFile = path.join(cacheDir, `${safeKey}${candidate.ext}`);
        if (existsSync(cachedFile)) {
          screenshotPath = cachedFile;
          screenshotMimeType = candidate.mime;
          break;
        }
      }
      if (!screenshotPath) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), screenshotTimeoutMs);
        try {
          const safeThumbUrl = (await assertOutboundHttpUrl(ref.thumbnailUrl)).toString();
          const resp = await fetch(safeThumbUrl, {
            signal: controller.signal,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              Accept: "image/webp,image/png,image/jpeg,image/*,*/*;q=0.8",
            },
          });
          if (resp.ok) {
            const len = Number(resp.headers.get("content-length") ?? "0");
            const detected = mimeFromUrlOrHeader(
              ref.thumbnailUrl,
              resp.headers.get("content-type"),
            );
            if (detected && (!Number.isFinite(len) || len <= 6 * 1024 * 1024)) {
              const buf = Buffer.from(await resp.arrayBuffer());
              if (buf.length > 512 && buf.length <= 6 * 1024 * 1024) {
                const outPath = path.join(cacheDir, `${safeKey}${detected.ext}`);
                writeFileAtomicSync(outPath, buf);
                screenshotPath = outPath;
                screenshotMimeType = detected.mime;
              }
            }
          }
        } catch {
          // Non-blocking: proceed without cached screenshot
        } finally {
          clearTimeout(timer);
        }
      }
    }

    // 2. Hydrate lightweight live-URL structural DNA (with disk cache)
    if (fetchLive && ref.liveUrl) {
      const siteCachePath = path.join(cacheDir, `${safeKey}.site.json`);
      if (existsSync(siteCachePath)) {
        try {
          liveStructure = JSON.parse(readFileSync(siteCachePath, "utf8")) as LiveSiteStructuralDna;
        } catch {
          // Re-fetch if corrupted
        }
      }
      if (!liveStructure) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), liveTimeoutMs);
        try {
          const safeLiveUrl = (await assertOutboundHttpUrl(ref.liveUrl)).toString();
          const resp = await fetch(safeLiveUrl, {
            signal: controller.signal,
            redirect: "follow",
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            },
          });
          if (resp.ok) {
            const ct = resp.headers.get("content-type") ?? "";
            if (ct.includes("html") || ct === "") {
              const html = (await resp.text()).slice(0, 220_000);
              liveStructure = extractLiveSiteStructuralDnaFromHtml(ref.liveUrl, html);
              writeFileAtomicSync(siteCachePath, JSON.stringify(liveStructure, null, 2));
            }
          }
        } catch {
          // Non-blocking: screenshot alone is still valuable
        } finally {
          clearTimeout(timer);
        }
      }
    }

    return {
      ref,
      ...(screenshotPath ? { screenshotPath } : {}),
      ...(screenshotMimeType ? { screenshotMimeType } : {}),
      ...(liveStructure ? { liveStructure } : {}),
    };
  };

  // Hydrate candidates in order and ensure we keep references whose real screenshot downloaded cleanly
  const hydratedAll = await Promise.all(refs.slice(0, Math.max(maxRefs, 2)).map(hydrateOne));
  const withScreenshots = hydratedAll.filter((h) => Boolean(h.screenshotPath));
  if (withScreenshots.length >= maxRefs) {
    return withScreenshots.slice(0, maxRefs);
  }
  return hydratedAll.slice(0, maxRefs);
}

/**
 * Formats hydrated visual screenshots + real live-site structural DNA into a crisp prompt block.
 */
export function formatHydratedReferencePromptBlock(
  hydrated: readonly HydratedInspirationReference[],
  options?: { readonly hasBoundDesignSystem?: boolean | undefined },
): string {
  if (hydrated.length === 0) return "";
  const lines: string[] = [
    "[真实获奖网站视觉参考（已附带参考截图与 13 维工艺解剖，请直接看图吸收版式与留白节奏）]",
  ];

  for (let i = 0; i < hydrated.length; i++) {
    const item = hydrated[i]!;
    const ref = item.ref;
    lines.push(
      buildWebReferenceCraftBrief(ref, {
        index: i + 1,
        hasBoundDesignSystem: options?.hasBoundDesignSystem,
      }),
    );
    const metaBits: string[] = [];
    if (ref.liveUrl) metaBits.push(`原站：${ref.liveUrl}`);
    if (item.screenshotPath) metaBits.push(`已附带视觉参考图 #${i + 1}`);
    if (metaBits.length > 0) {
      lines.push(`   - 附件：${metaBits.join(" · ")}`);
    }
    const dna = item.liveStructure;
    if (dna) {
      const dnaBits: string[] = [];
      if (dna.navItems.length > 0) {
        dnaBits.push(`导航结构(${dna.navItems.length}项)：${dna.navItems.slice(0, 5).join(" / ")}`);
      }
      if (dna.sectionCount > 0) {
        dnaBits.push(`页面主区块数：约 ${dna.sectionCount} 段`);
      }
      if (dna.fontHints.length > 0) {
        dnaBits.push(`字体气质：${dna.fontHints.join(", ")}`);
      }
      if (dna.themeColor || dna.colorHints.length > 0) {
        const colors = [dna.themeColor, ...dna.colorHints].filter(Boolean).slice(0, 5);
        dnaBits.push(`实测色板参考：${colors.join(" ")}`);
      }
      if (dna.headings.length > 0) {
        dnaBits.push(`实站标题节奏示例：${dna.headings.slice(0, 4).join(" | ")}`);
      }
      if (dnaBits.length > 0) {
        lines.push(`   - 实站结构拆解：${dnaBits.join("；")}`);
      }
    }
  }

  lines.push(
    "- **强指令（Sample, don't bite）**：请直接观察附带参考图的**首屏构图比例、留白密度、非对称网格、字号反差、细线分割与去卡片化手法**并迁移到本次页面；参考图严禁作为 `<img>` 直接贴进网页；品牌名、中文文案、真实交互与数据必须 100% 属于本次用户需求，严禁照抄原站内容。",
  );
  return lines.join("\n");
}

/**
 * Builds a concise surgical repair prompt fed ONLY the verified audit defects (fast 1-pass auto-fix).
 */
export function buildSurgicalAuditRepairPrompt(input: {
  html: string;
  issues: readonly {
    readonly severity: string;
    readonly code: string;
    readonly message: string;
    readonly viewport: string;
  }[];
  track: WebpageTrack;
}): string {
  const defectLines = input.issues.map(
    (issue, idx) =>
      `${idx + 1}. [${issue.severity.toUpperCase()} · ${issue.viewport} · ${issue.code}] ${issue.message}`,
  );
  return [
    "[Loom 视觉审计定点精修指令]",
    "无头浏览器刚对当前网页做了桌面(1440px)与移动(390px)双端实机检测，发现以下必须修复的真实缺陷：",
    ...defectLines,
    "",
    "精修要求：",
    "1. 只做手术刀式修复上述每一项缺陷（例如修复低对比度文字颜色、消除移动端横向溢出、修好 0 宽高 SVG 或折行短按钮、减少多余圆角盒子嵌套），保留页面原本的优秀排版与完整交互功能。",
    input.track === "c-side-showcase"
      ? "2. 若同时发现任何浅底白字、深底黑字或简笔画假插画问题，一并修正为高对比度与干净排版。"
      : "2. 保持 B 端工作台高可读性、等宽数字与零冗余装饰。",
    "3. 直接返回修复后的完整独立 HTML5 文档（<!DOCTYPE html> 开头，</html> 结尾），不要输出解释。",
    "",
    "```html",
    input.html.slice(0, 95_000),
    "```",
  ].join("\n");
}

/**
 * L3 Ultimate Safe Fallback: if primary HTML generation fails completely or remains broken,
 * produces a clean, accessible, zero-error golden-skeleton page grounded in the matched L2 preset.
 */
export function buildEmergencyGoldenSkeletonHtml(input: {
  title: string;
  prompt: string;
  track: WebpageTrack;
}): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const safeTitle = esc(input.title.trim() || "ODB 网页预览");
  const safeDesc = esc(input.prompt.trim().slice(0, 360));
  const isDark = input.track === "b-side-dashboard";
  const bg = isDark ? "#0B0D11" : "#FFFFFF";
  const surface = isDark ? "#131720" : "#F7F8FA";
  const ink = isDark ? "#EEF1F6" : "#111318";
  const muted = isDark ? "#8B95A7" : "#555E6D";
  const border = isDark ? "#232A36" : "#E4E7EC";
  const accent = isDark ? "#F59E0B" : "#111318";
  const onAccent = isDark ? "#0B0D11" : "#FFFFFF";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; background: ${bg}; color: ${ink}; font-family: var(--loom-font-body, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif); line-height: 1.65; }
    header { border-bottom: 1px solid ${border}; padding: 18px 28px; display: flex; justify-content: space-between; align-items: center; }
    .brand { font-weight: 600; font-size: 15px; letter-spacing: -0.01em; }
    main { max-width: 960px; margin: 0 auto; padding: 64px 28px 80px; }
    h1 { font-family: var(--loom-font-display, inherit); font-size: clamp(32px, 5vw, 56px); font-weight: 500; line-height: 1.12; letter-spacing: -0.03em; margin: 0 0 20px; }
    p.lead { font-size: 16px; color: ${muted}; max-width: 640px; margin: 0 0 32px; }
    .panel { background: ${surface}; border: 1px solid ${border}; border-radius: 8px; padding: 24px; }
    .cta { display: inline-flex; align-items: center; padding: 10px 20px; background: ${accent}; color: ${onAccent}; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: 500; border: 0; cursor: pointer; }
  </style>
</head>
<body>
  <header>
    <span class="brand">${safeTitle}</span>
    <span style="font-size:12px;color:${muted};">安全兜底预览</span>
  </header>
  <main>
    <h1>${safeTitle}</h1>
    <p class="lead">${safeDesc}</p>
    <section class="panel">
      <p style="margin:0 0 16px;color:${muted};font-size:14px;">当前页面已通过安全黄金骨架兜底渲染，确保高对比度可读与零脚本报错。你可以直接在右侧对话中继续补充细节或点击重新生成。</p>
      <button type="button" class="cta" onclick="window.location.reload()">刷新视图</button>
    </section>
  </main>
</body>
</html>`;
}
