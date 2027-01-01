import type { BrandAssetTaxonomy, WebAssetTaxonomy } from "./asset-taxonomy.js";
import type { DesignSystemAssetSummary } from "./design-system.js";

/**
 * Loom Inspiration Hub contracts (即梦灵感 + 灵感画廊 + 灵感日报).
 * The OpenBot IPC barrel re-exports this module so existing callers keep the same types.
 */

export interface InspirationImage {
  readonly url: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly expiresAt: string | null;
}

export interface InspirationItem {
  readonly source: "jimeng";
  readonly id: string;
  readonly itemType: 9 | 109;
  readonly sourceUrl: string;
  readonly title: string;
  readonly author: { readonly id: string | null; readonly name: string };
  readonly thumbnailUrl: string | null;
  readonly images: readonly InspirationImage[];
  readonly prompt: string | null;
  readonly model: string | null;
  readonly publishedAt: string | null;
}

export interface InspirationCategories {
  readonly source: "jimeng";
  readonly categories: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly scenes: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  }>;
  readonly fetchedAt: string;
}

export interface InspirationFeedQuery {
  readonly categoryId: string;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface InspirationFeed {
  readonly source: "jimeng";
  readonly categoryId: string;
  readonly items: readonly InspirationItem[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly skippedCount: number;
  readonly fetchedAt: string;
}

export interface InspirationDetail {
  readonly item: InspirationItem;
  readonly fetchedAt: string;
}

export type InspirationErrorCode =
  | "INVALID_INPUT"
  | "UPSTREAM_REJECTED"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_CHANGED"
  | "BUSY"
  | "NOT_FOUND";

export interface PromptGalleryPaletteSwatch {
  readonly hex: string;
  readonly pct: number;
}

export interface PromptGalleryListItem {
  readonly id: string;
  readonly source: string;
  readonly url: string;
  readonly title: string | null;
  readonly prompt: string | null;
  readonly model: string | null;
  readonly tags: readonly string[];
  readonly thumbnailUrl: string | null;
  readonly author: string | null;
  readonly aspect: string | null;
  readonly purpose?: string | undefined;
  readonly style?: string | undefined;
  readonly origin?: "local" | "jimeng" | "cloud" | undefined;
  readonly itemType?: number | undefined;
  readonly domain?: string | undefined;
  readonly tone?: string | undefined;
  readonly hue?: string | undefined;
  readonly density?: string | undefined;
  readonly palette?: readonly PromptGalleryPaletteSwatch[] | undefined;
  readonly dnaZh?: string | undefined;
  readonly dnaEn?: string | undefined;
  readonly vecScore?: number | undefined;
  readonly attributionUrl?: string | null | undefined;
  readonly attributionLabel?: string | null | undefined;
}

export interface PromptGalleryItem extends PromptGalleryListItem {
  readonly description: string | null;
  readonly params: Record<string, unknown>;
  readonly imageUrls: readonly string[];
  readonly publishedAt: string | null;
  readonly fetchedAt: string | null;
}

export interface PromptGallerySearchResponse {
  readonly items: readonly PromptGalleryListItem[];
  readonly nextCursor: string | null;
  readonly totalCount?: number | undefined;
  readonly searchId?: string | undefined;
}

export interface PromptGalleryFacetValue {
  readonly value: string;
  readonly count: number;
  readonly id?: string | undefined;
}

export interface PromptGalleryFacetsResponse {
  readonly sources: readonly PromptGalleryFacetValue[];
  readonly models: readonly PromptGalleryFacetValue[];
  readonly tags: readonly PromptGalleryFacetValue[];
  readonly purposes?: readonly PromptGalleryFacetValue[] | undefined;
  readonly styles?: readonly PromptGalleryFacetValue[] | undefined;
  readonly aspects?: readonly PromptGalleryFacetValue[] | undefined;
  readonly tones?: readonly PromptGalleryFacetValue[] | undefined;
  readonly hues?: readonly PromptGalleryFacetValue[] | undefined;
  readonly domains?: readonly PromptGalleryFacetValue[] | undefined;
}

export type VisualSubjectMode = "all" | "no_human" | "object" | "graphic" | "human";
const VISUAL_SUBJECT_MODES: readonly VisualSubjectMode[] = [
  "all",
  "no_human",
  "object",
  "graphic",
  "human",
];

export function isVisualSubjectMode(value: unknown): value is VisualSubjectMode {
  return typeof value === "string" && (VISUAL_SUBJECT_MODES as readonly string[]).includes(value);
}

export interface PromptGalleryColorTarget {
  readonly hex: string;
  readonly pct?: number | undefined;
}

const GALLERY_COLOR_TOKEN = /^#?([0-9a-f]{6})(?::(\d{1,3}))?$/i;
const MAX_GALLERY_COLORS = 3;

/** Query-string form of gallery color targets: `RRGGBB:pct,RRGGBB`. */
export function serializeGalleryColors(colors: readonly PromptGalleryColorTarget[]): string {
  return colors
    .slice(0, MAX_GALLERY_COLORS)
    .map((c) => {
      const hex = c.hex.replace(/^#/, "").toUpperCase();
      return c.pct === undefined ? hex : `${hex}:${Math.round(c.pct)}`;
    })
    .join(",");
}

export function parseGalleryColors(raw: string | undefined): PromptGalleryColorTarget[] {
  if (!raw) return [];
  const out: PromptGalleryColorTarget[] = [];
  for (const token of raw.split(",")) {
    const match = GALLERY_COLOR_TOKEN.exec(token.trim());
    if (!match?.[1]) continue;
    const pct = match[2] === undefined ? undefined : Number(match[2]);
    out.push({
      hex: `#${match[1].toUpperCase()}`,
      ...(pct !== undefined && pct >= 1 && pct <= 100 ? { pct } : {}),
    });
    if (out.length === MAX_GALLERY_COLORS) break;
  }
  return out;
}

export interface PromptGallerySearchInput {
  readonly q?: string | undefined;
  readonly negQuery?: string | undefined;
  readonly mode?: "gallery" | "ai_reference" | undefined;
  readonly subjectMode?: VisualSubjectMode | undefined;
  readonly source?: string | undefined;
  readonly model?: string | undefined;
  readonly tag?: string | undefined;
  readonly purpose?: string | undefined;
  readonly domain?: string | undefined;
  readonly style?: string | undefined;
  readonly aspect?: string | undefined;
  readonly tone?: string | undefined;
  readonly hue?: string | undefined;
  readonly density?: string | undefined;
  readonly skeleton?: string | undefined;
  readonly hasText?: "all" | "yes" | "no" | undefined;
  readonly angle?: string | undefined;
  readonly excludeWords?: readonly string[] | undefined;
  readonly excludeIds?: readonly string[] | undefined;
  readonly diversify?: number | undefined;
  readonly colors?: readonly PromptGalleryColorTarget[] | undefined;
  readonly sort?: "score" | "latest" | "random" | undefined;
  readonly seed?: number | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface PromptGallerySimilarInput {
  readonly seedId: string;
  readonly q?: string | undefined;
  readonly negQuery?: string | undefined;
  readonly mixAlpha?: number | undefined;
  readonly sameDomain?: boolean | undefined;
  readonly tone?: string | undefined;
  readonly excludeWords?: readonly string[] | undefined;
  readonly searchId?: string | undefined;
  readonly rankPos?: number | undefined;
  readonly limit?: number | undefined;
}

export interface PromptGallerySimilarResponse {
  readonly seedId: string;
  readonly seedDomain?: string | undefined;
  readonly remixQuery?: string | null | undefined;
  readonly items: readonly PromptGalleryListItem[];
  readonly latencyMs?: number | undefined;
}

export interface PromptGalleryImageSearchInput {
  readonly imageBase64: string;
  readonly q?: string | undefined;
  readonly negQuery?: string | undefined;
  readonly mixAlpha?: number | undefined;
  readonly domain?: string | undefined;
  readonly purpose?: string | undefined;
  readonly style?: string | undefined;
  readonly aspect?: string | undefined;
  readonly tone?: string | undefined;
  readonly hue?: string | undefined;
  readonly excludeWords?: readonly string[] | undefined;
  readonly limit?: number | undefined;
}

export interface PromptGalleryImageSearchResponse {
  readonly items: readonly PromptGalleryListItem[];
  readonly nextCursor: string | null;
  readonly totalCount?: number | undefined;
  readonly searchId?: string | undefined;
  readonly latencyMs?: number | undefined;
  readonly encodeMs?: number | undefined;
}

export interface PromptGalleryFacetsInput {
  readonly source?: string | undefined;
  readonly model?: string | undefined;
  readonly tag?: string | undefined;
  readonly q?: string | undefined;
  readonly purpose?: string | undefined;
  readonly style?: string | undefined;
  readonly aspect?: string | undefined;
  readonly tone?: string | undefined;
  readonly hue?: string | undefined;
}

export const PROMPT_GALLERY_COLLECT_SOURCES = [
  "sref-archive",
  "designhint",
  "kajimelo",
  "promptsgalleryai",
] as const;
export type PromptGalleryCollectSource = (typeof PROMPT_GALLERY_COLLECT_SOURCES)[number];

export type PromptGalleryCollectState = "idle" | "running" | "done" | "error";

export interface PromptGalleryCollectSourceCount {
  readonly source: PromptGalleryCollectSource;
  readonly stored: number;
  readonly errors: number;
  readonly skipped: number;
  readonly total?: number | undefined;
  readonly remaining?: number | undefined;
  readonly seconds?: number | undefined;
}

export interface PromptGalleryCollectStatus {
  readonly state: PromptGalleryCollectState;
  readonly currentSource: PromptGalleryCollectSource | null;
  readonly sources: readonly PromptGalleryCollectSourceCount[];
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly error: string | null;
  readonly message?: string | null | undefined;
}

export const PROMPT_GALLERY_LIVE_SOURCE = "jimeng" as const;

export const PROMPT_GALLERY_PURPOSE_BUCKETS = [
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

export const PROMPT_GALLERY_STYLE_BUCKETS = [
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

export interface PromptGallerySafetyResponse {
  readonly showSensitive: boolean;
  readonly hidden: readonly string[];
}

export interface UpdatePromptGallerySafetyInput {
  readonly showSensitive?: boolean | undefined;
  readonly hide?: readonly string[] | undefined;
  readonly unhide?: readonly string[] | undefined;
}

export interface LoomInspirationFetchImageInput {
  readonly url: string;
  readonly itemId?: string | undefined;
  readonly itemType?: number | undefined;
  readonly index?: number | undefined;
}

export interface LoomInspirationImageDataResult {
  readonly base64: string;
  readonly contentType: string;
}

export interface LoomInspirationGetItemInput {
  readonly id: string;
}

export interface LoomInspirationJimengDetailInput {
  readonly id: string;
  readonly itemType?: number | undefined;
}

export type DailyReportKind = "design" | "ai";
export const DAILY_REPORT_KINDS: readonly DailyReportKind[] = ["design", "ai"];

export function isDailyReportKind(value: unknown): value is DailyReportKind {
  return typeof value === "string" && (DAILY_REPORT_KINDS as readonly string[]).includes(value);
}

export interface ReportSource {
  readonly name: string;
  readonly domain?: string | undefined;
  readonly favicon?: string | undefined;
  readonly mark: string;
  readonly bg: string;
  readonly fg: string;
}

export interface ReportItem {
  readonly id: string;
  readonly kicker?: string | undefined;
  readonly headline: string;
  readonly titleZh?: string | undefined;
  readonly titleEn?: string | undefined;
  readonly summary?: string | undefined;
  readonly summaryZh?: string | undefined;
  readonly summaryEn?: string | undefined;
  readonly translated?: boolean | undefined;
  readonly why?: string | undefined;
  readonly whyEn?: string | undefined;
  readonly source: string;
  readonly thumbnail?: string | undefined;
  readonly time?: string | undefined;
  readonly take?: string | undefined;
  readonly takeEn?: string | undefined;
  readonly href?: string | undefined;
}

export interface ReportMetric {
  readonly label: string;
  readonly value: string;
  readonly unit?: string | undefined;
  readonly delta?: string | undefined;
  readonly trend?: "up" | "down" | "flat" | undefined;
}

export interface ReportNext {
  readonly id: string;
  readonly text: string;
  readonly when?: string | undefined;
  readonly owner: "loom" | "you";
  readonly done?: boolean | undefined;
}

export interface ReportSection {
  readonly id: string;
  readonly title: string;
  readonly label: string;
  readonly layout: "feature" | "list" | "ledger";
  readonly items: readonly ReportItem[];
  readonly note?: string | undefined;
}

export interface DailyReportSourceStatus {
  readonly id: string;
  readonly name: string;
  readonly category?: DailyReportKind | undefined;
  readonly ok: boolean;
  readonly itemCount: number;
  readonly error?: string | undefined;
  readonly fromFixture?: boolean | undefined;
  readonly skipped?: boolean | undefined;
  readonly userDisabled?: boolean | undefined;
}

export interface DailyReportSelectionMeta {
  readonly classCounts: Readonly<Record<string, number>>;
  readonly primaryCount: number;
  readonly primaryTarget: number;
  readonly primaryShortfall: number;
  readonly zhMediaCount: number;
  readonly aiCount: number;
}

export interface DailyReportMeta {
  readonly generatedAt: string;
  readonly model?: string | null | undefined;
  readonly sourcesScanned: number;
  readonly sourceStatus: readonly DailyReportSourceStatus[];
  readonly degraded: boolean;
  readonly degradedReason?: string | undefined;
  readonly repeatDropped?: number | undefined;
  readonly selection?: DailyReportSelectionMeta | undefined;
}

export interface DailyReportTakeaway {
  readonly lead: string;
  readonly leadEn?: string | undefined;
  readonly text: string;
  readonly textEn?: string | undefined;
}

export interface DailyReport {
  readonly id: string;
  readonly version?: string | undefined;
  readonly kind?: DailyReportKind | undefined;
  readonly issue: number;
  readonly date: string;
  readonly dateLabel: string;
  readonly weekday: string;
  readonly generatedAt: string;
  readonly readMinutes: number;
  readonly isExample?: boolean | undefined;
  readonly headline: string;
  readonly headlineEn?: string | undefined;
  readonly lede: string;
  readonly ledeEn?: string | undefined;
  readonly takeaways?: readonly DailyReportTakeaway[] | undefined;
  readonly cover?: { readonly src: string; readonly caption: string } | undefined;
  readonly metrics: readonly ReportMetric[];
  readonly highlights: readonly ReportItem[];
  readonly sections: readonly ReportSection[];
  readonly next: readonly ReportNext[];
  readonly worthALook?: readonly ReportItem[] | undefined;
  readonly sourcesScanned: number;
  readonly nextIssue: string;
  readonly sources?: Readonly<Record<string, ReportSource>> | undefined;
  readonly meta?: DailyReportMeta | undefined;
}

export interface DailyReportVersionEntry {
  readonly id: string;
  readonly generatedAt: string;
  readonly headline: string;
  readonly headlineEn?: string | undefined;
}

export interface DailyReportListEntry {
  readonly kind?: DailyReportKind | undefined;
  readonly date: string;
  readonly issue: number;
  readonly headline: string;
  readonly headlineEn?: string | undefined;
  readonly itemCount: number;
  readonly degraded: boolean;
  readonly versions: readonly DailyReportVersionEntry[];
  readonly sourcesDisabled?: readonly string[] | undefined;
}

export interface DailyReportDeleteResult {
  readonly deleted: { readonly reports: readonly string[]; readonly thumbs: readonly string[] };
}

export interface DailyReportJobStatus {
  readonly jobId: string;
  readonly kind?: DailyReportKind | undefined;
  readonly date: string;
  readonly status: "running" | "succeeded" | "failed";
  readonly version?: string | undefined;
  readonly report?: DailyReport | undefined;
  readonly error?: string | undefined;
}

export interface DailyReportSourceInfo {
  readonly id: string;
  readonly name: string;
  readonly domain?: string | undefined;
  readonly mark: string;
  readonly bg: string;
  readonly fg: string;
  readonly category: DailyReportKind;
  readonly weight: number;
  readonly sourceClass?: string | undefined;
  readonly dailyCap?: number | undefined;
  readonly kind: string;
  readonly url?: string | undefined;
  readonly enabled: boolean;
  readonly defaultEnabled: boolean;
  readonly userDisabled: boolean;
  readonly fetchable: boolean;
  readonly skipReason?: string | undefined;
}

export interface DailyReportSourcesResponse {
  readonly kind: DailyReportKind;
  readonly sources: readonly DailyReportSourceInfo[];
  readonly disabled: readonly string[];
  readonly optedIn?: readonly string[] | undefined;
}

export interface DailyReportSettings {
  readonly enabled: boolean;
  readonly byKind: Readonly<Partial<Record<DailyReportKind, { readonly enabled: boolean }>>>;
}

export interface DailyReportKindSettings {
  readonly kind: DailyReportKind;
  readonly enabled: boolean;
}

export interface DailyReportGetInput {
  readonly kind?: DailyReportKind | undefined;
  readonly date?: string | undefined;
  readonly version?: string | undefined;
}

export interface DailyReportGetResult {
  readonly report: DailyReport | null;
  readonly latest?: string | undefined;
}

export interface DailyReportListInput {
  readonly kind?: DailyReportKind | undefined;
  readonly limit?: number | undefined;
}

export interface DailyReportListResult {
  readonly items: readonly DailyReportListEntry[];
}

export interface DailyReportDeleteInput {
  readonly kind?: DailyReportKind | undefined;
  readonly date: string;
  readonly version?: string | undefined;
}

export interface DailyReportSourcesInput {
  readonly kind: DailyReportKind;
}

export interface DailyReportUpdateSourcesInput {
  readonly kind: DailyReportKind;
  readonly disabled?: readonly string[] | undefined;
  readonly optedIn?: readonly string[] | undefined;
  readonly sources?: Readonly<Record<string, boolean>> | undefined;
}

export interface DailyReportUpdateSettingsInput {
  readonly kind?: DailyReportKind | undefined;
  readonly enabled: boolean;
}

export interface DailyReportGenerateInput {
  readonly kind?: DailyReportKind | undefined;
  readonly date?: string | undefined;
  readonly force?: boolean | undefined;
}

export interface DailyReportJobQueryInput {
  readonly jobId: string;
}

export interface NewsFeedItem {
  readonly id: string;
  readonly title: string;
  readonly titleZh?: string | undefined;
  readonly titleEn?: string | undefined;
  readonly summary: string;
  readonly summaryZh?: string | undefined;
  readonly summaryEn?: string | undefined;
  readonly url: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceMark: string;
  readonly sourceBg: string;
  readonly sourceFg: string;
  readonly category: DailyReportKind;
  readonly tag?: string | undefined;
  readonly lang: "zh" | "en" | "other";
  readonly publishedAt: number;
  readonly fetchedAt: number;
  readonly thumbnail?: string | undefined;
  readonly kicker?: string | undefined;
  readonly translated?: boolean | undefined;
  readonly points?: number | undefined;
  readonly comments?: number | undefined;
}

export interface NewsFeedSourceStat {
  readonly id: string;
  readonly name: string;
  readonly mark: string;
  readonly bg: string;
  readonly fg: string;
  readonly category: DailyReportKind;
  readonly count: number;
  readonly enabled: boolean;
  readonly ok?: boolean | undefined;
  readonly error?: string | undefined;
}

export interface NewsFeedQueryInput {
  readonly category?: "all" | DailyReportKind | undefined;
  readonly sourceId?: string | undefined;
  readonly q?: string | undefined;
  readonly limit?: number | undefined;
}

export interface NewsFeedResponse {
  readonly items: readonly NewsFeedItem[];
  readonly total: number;
  readonly categoryCounts: {
    readonly all: number;
    readonly design: number;
    readonly ai: number;
  };
  readonly sources: readonly NewsFeedSourceStat[];
  readonly updatedAt: string | null;
  readonly refreshing: boolean;
}

export interface NativeAiBriefItem {
  readonly id: string;
  readonly title: string;
  readonly titleEn?: string | undefined;
  readonly reason: string;
  readonly reasonEn?: string | undefined;
  readonly url: string;
  readonly originalSource: string;
  readonly category?: string | undefined;
  readonly importanceLabel?: string | undefined;
  readonly importanceScore?: number | undefined;
  readonly sourceCount?: number | undefined;
  readonly publishedAt: number | null;
}

export interface NativeAiTopicDigest {
  readonly id: string;
  readonly slug: string;
  readonly label: string;
  readonly labelEn?: string | undefined;
  readonly fullTitle: string;
  readonly date: string;
  readonly url: string;
  readonly excerpt: string;
  readonly markdown: string;
  readonly charCount: number;
  readonly readMinutes: number;
}

export interface NativeAiDailyDigestResponse {
  readonly date: string;
  readonly availableDates: readonly string[];
  readonly generatedAt: string | null;
  readonly briefItems: readonly NativeAiBriefItem[];
  readonly topicDigests: readonly NativeAiTopicDigest[];
  readonly refreshing: boolean;
}

export type WebInspirationScope = "full-site" | "module";
export type WebInspirationPlatform = "web" | "mobile";
export type WebInspirationWebScope = "full-site" | "section" | "b-end";
export type WebInspirationTone = "light" | "dark";
export type WebInspirationCarrier = "live-page" | "screenshot";

export interface WebInspirationItem {
  readonly id: string;
  readonly title: string;
  readonly description?: string | undefined;
  readonly thumbnailUrl: string;
  /** Optional lightweight looping video preview (e.g. MP4) for card hover playback. */
  readonly previewVideoUrl?: string | undefined;
  /** Optional HD looping video URL for detail modal playback. */
  readonly videoUrl?: string | undefined;
  /** Portable relative image path in the cloud mirror (e.g. `images/<hash>.webp`). */
  readonly imagePath?: string | undefined;
  readonly imageWidth?: number | undefined;
  readonly imageHeight?: number | undefined;
  readonly scope: WebInspirationScope;
  readonly platform?: WebInspirationPlatform | undefined;
  readonly webScope?: WebInspirationWebScope | undefined;
  readonly tone?: WebInspirationTone | undefined;
  readonly industry?: string | undefined;
  readonly carrier: WebInspirationCarrier;
  readonly liveUrl?: string | undefined;
  readonly detailUrl?: string | undefined;
  readonly category: string;
  readonly styles: readonly string[];
  readonly tags: readonly string[];
  readonly color?: string | undefined;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly fetchedAt: number;
  /** Unified Asset Taxonomy v1 structured facets (optional until backfilled). */
  readonly taxonomy?: WebAssetTaxonomy | BrandAssetTaxonomy | undefined;
}

export interface WebInspirationSourceStat {
  readonly id: string;
  readonly name: string;
  readonly scope: WebInspirationScope;
  readonly count: number;
  readonly ok?: boolean | undefined;
  readonly error?: string | undefined;
}

export interface WebInspirationQueryInput {
  readonly scope?: "all" | WebInspirationScope | undefined;
  readonly platform?: "all" | WebInspirationPlatform | undefined;
  readonly webScope?: "all" | WebInspirationWebScope | undefined;
  readonly tone?: "all" | WebInspirationTone | undefined;
  readonly colorHue?: string | undefined;
  readonly industry?: string | undefined;
  readonly carrier?: "all" | WebInspirationCarrier | undefined;
  readonly category?: string | undefined;
  readonly style?: string | undefined;
  readonly sourceId?: string | undefined;
  readonly pageType?: string | undefined;
  readonly heroMedium?: string | undefined;
  readonly surfaceCraft?: string | undefined;
  readonly layout?: string | undefined;
  readonly fontStyle?: string | undefined;
  readonly density?: string | undefined;
  readonly minScore?: number | undefined;
  readonly appStyle?: string | undefined;
  readonly viewType?: string | undefined;
  readonly q?: string | undefined;
  readonly sort?: "score" | "latest" | "random" | undefined;
  readonly seed?: number | undefined;
  readonly offset?: number | undefined;
  readonly limit?: number | undefined;
}

export interface WebInspirationResponse {
  readonly items: readonly WebInspirationItem[];
  readonly total: number;
  /** Maximum number of items browsable via pagination when cloud server caps deep offsets. */
  readonly browsableTotal?: number | undefined;
  /** Whether additional paginated items remain within the browsable cap. */
  readonly hasMore?: boolean | undefined;
  /** True when the server reached its anonymous pagination cap for the active query. */
  readonly capped?: boolean | undefined;
  /** Optional fine-filter keys automatically relaxed when strict criteria yielded too few matches. */
  readonly relaxedFilters?: readonly string[] | undefined;
  /** Optional concise self-correction note explaining any automatic filter relaxation. */
  readonly filterNote?: string | undefined;
  readonly scopeCounts: {
    readonly all: number;
    readonly fullSite: number;
    readonly module: number;
  };
  readonly platformCounts?:
    | {
        readonly web: number;
        readonly mobile: number;
      }
    | undefined;
  readonly webScopeCounts?:
    | {
        readonly all: number;
        readonly fullSite: number;
        readonly section: number;
        readonly bEnd: number;
      }
    | undefined;
  readonly toneCounts?:
    | {
        readonly all: number;
        readonly light: number;
        readonly dark: number;
      }
    | undefined;
  readonly carrierCounts: {
    readonly all: number;
    readonly livePage: number;
    readonly screenshot: number;
  };
  readonly searchId?: string | undefined;
  readonly categories?: readonly PromptGalleryFacetValue[] | undefined;
  readonly fullSiteCategories: readonly PromptGalleryFacetValue[];
  readonly moduleCategories: readonly PromptGalleryFacetValue[];
  readonly styles: readonly PromptGalleryFacetValue[];
  readonly tones?: readonly PromptGalleryFacetValue[] | undefined;
  readonly hues?: readonly PromptGalleryFacetValue[] | undefined;
  readonly industries?: readonly PromptGalleryFacetValue[] | undefined;
  readonly sources: readonly WebInspirationSourceStat[];
  readonly updatedAt: string | null;
  readonly refreshing: boolean;
}

export const INSPIRATION_DRAG_MIME = "application/x-loom-inspiration-item";
export const INSPIRATION_DROP_EVENT = "loom:inspiration-item-drop";

export type InspirationCanvasDragPayload =
  | {
      readonly kind: "media";
      readonly projectId: string;
      readonly url: string;
      readonly fallbackUrl?: string | undefined;
      readonly cardKind?: "image" | "browser" | undefined;
      readonly browserUrl?: string | undefined;
      readonly itemId?: string | undefined;
      readonly itemType?: number | undefined;
      readonly title: string;
      readonly prompt?: string | undefined;
      readonly source?: string | undefined;
    }
  | {
      readonly kind: "design-system";
      readonly projectId: string;
      readonly designSystemId: string;
      readonly name: string;
      readonly description?: string | undefined;
      readonly displayFont?: string | undefined;
      readonly bodyFont?: string | undefined;
      readonly previewSwatches?: DesignSystemAssetSummary["previewSwatches"] | undefined;
      readonly previewTheme?: DesignSystemAssetSummary["previewTheme"] | undefined;
      readonly coverImageUrl?: string | undefined;
      readonly liveUrl?: string | undefined;
    };

export interface InspirationCanvasDropDetail {
  readonly payload: InspirationCanvasDragPayload;
  readonly x: number;
  readonly y: number;
  readonly clientX: number;
  readonly clientY: number;
}

export type MotionInspirationPreviewTheme = "paper" | "obsidian" | "editorial";

export interface MotionInspirationIndexItem {
  readonly id: string;
  readonly name: string;
  readonly name_en?: string | undefined;
  readonly category: string;
  readonly content_shape?: string | undefined;
  readonly narrative_jobs?: readonly string[] | undefined;
  readonly energy_role?: string | undefined;
  readonly footprint?: string | undefined;
  readonly tags: readonly string[];
  readonly mediums: readonly string[];
  readonly drivers: readonly string[];
  readonly placements?: readonly string[] | undefined;
  readonly intents?: readonly string[] | undefined;
  readonly requires_assets: readonly string[];
  readonly feel: string;
  readonly quality_score: number;
  readonly risk_tier: string;
  readonly summary: string;
  readonly use_when: readonly string[];
  readonly engine: string;
  readonly dependencies: readonly string[];
  readonly supports_progress_t: boolean;
  readonly slot_keys: readonly string[];
  readonly origin?: "bundled" | "overlay" | undefined;
}

export interface MotionInspirationFacetEntry {
  readonly value: string;
  readonly count: number;
}

export interface MotionInspirationFacets {
  readonly total: number;
  readonly categories: readonly MotionInspirationFacetEntry[];
  readonly content_shapes: readonly MotionInspirationFacetEntry[];
  readonly narrative_jobs: readonly MotionInspirationFacetEntry[];
  readonly energy_roles: readonly MotionInspirationFacetEntry[];
  readonly footprints: readonly MotionInspirationFacetEntry[];
  readonly mediums: readonly MotionInspirationFacetEntry[];
  readonly drivers: readonly MotionInspirationFacetEntry[];
  readonly feels: readonly MotionInspirationFacetEntry[];
  readonly requires_assets: readonly MotionInspirationFacetEntry[];
}

export interface MotionInspirationSearchInput {
  readonly q?: string | undefined;
  readonly category?: string | undefined;
  readonly contentShape?: string | undefined;
  readonly narrativeJob?: string | undefined;
  readonly energyRole?: string | undefined;
  readonly footprint?: string | undefined;
  readonly feel?: string | undefined;
  readonly driver?: string | undefined;
  readonly limit?: number | undefined;
}

export interface MotionInspirationSearchResponse {
  readonly ok: true;
  readonly total: number;
  readonly items: readonly MotionInspirationIndexItem[];
  readonly facets: MotionInspirationFacets;
  readonly relaxedFilters?: readonly string[] | undefined;
}

export interface MotionInspirationItemDetail {
  readonly ok: true;
  readonly meta: {
    readonly id: string;
    readonly name: string;
    readonly name_en?: string | undefined;
    readonly category: string;
    readonly content_shape?: string | undefined;
    readonly narrative_jobs?: readonly string[] | undefined;
    readonly energy_role?: string | undefined;
    readonly footprint?: string | undefined;
    readonly tags: readonly string[];
    readonly mediums: readonly string[];
    readonly drivers: readonly string[];
    readonly requires_assets: readonly string[];
    readonly feel: string;
    readonly quality_score: number;
    readonly risk_tier: string;
    readonly summary: string;
    readonly use_when?: readonly string[] | undefined;
    readonly avoid_when?: readonly string[] | undefined;
    readonly runtime: {
      readonly engine: string;
      readonly dependencies: readonly string[];
      readonly supports_progress_t: boolean;
      readonly fallback: string;
    };
    readonly tokens_contract: readonly string[];
    readonly source?: {
      readonly origin: string;
      readonly reference?: string | undefined;
      readonly license: string;
    };
  };
  readonly templateHtml: string;
  readonly origin: "bundled" | "overlay";
  readonly requestedTarget: "html" | "react" | "vue";
  readonly adapterHint?: string | undefined;
}
