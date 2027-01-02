import fs from "node:fs";
import path from "node:path";
import type {
  DailyReportDeleteInput,
  DailyReportDeleteResult,
  DailyReportGenerateInput,
  DailyReportGetInput,
  DailyReportGetResult,
  DailyReportJobStatus,
  DailyReportKind,
  DailyReportKindSettings,
  DailyReportListInput,
  DailyReportListResult,
  DailyReportSettings,
  DailyReportSourcesResponse,
  DailyReportUpdateSettingsInput,
  DailyReportUpdateSourcesInput,
  InspirationDetail,
  InspirationItem,
  LoomInspirationFetchImageInput,
  LoomInspirationImageDataResult,
  NativeAiDailyDigestResponse,
  NewsFeedQueryInput,
  NewsFeedResponse,
  PromptGalleryCollectStatus,
  PromptGalleryFacetsInput,
  PromptGalleryFacetsResponse,
  PromptGalleryImageSearchInput,
  PromptGalleryImageSearchResponse,
  PromptGalleryItem,
  PromptGalleryListItem,
  PromptGallerySafetyResponse,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  PromptGallerySimilarInput,
  PromptGallerySimilarResponse,
  UpdatePromptGallerySafetyInput,
  WebInspirationQueryInput,
  WebInspirationResponse,
} from "@designpod/canvas-contracts/inspiration";
import { isDailyReportKind } from "@designpod/canvas-contracts/inspiration";
import {
  isLoomVisualGalleryEnabled,
  resolveDatavizInspirationMirrorBase,
  resolveSlidesInspirationMirrorBase,
} from "../cloud-mirror.js";
import type {
  CloudChannelSimilarInput,
  CloudChannelSimilarResponse,
  CloudInspirationSchema,
} from "./cloud-search-client.js";
import { CloudAestheticSearchClient } from "./cloud-search-client.js";
import { PromptGalleryCollector } from "./collector.js";
import { isValidReportDate } from "./daily-report/report.js";
import { DailyReportService } from "./daily-report/service.js";
import { THUMB_FILE_RE, thumbsDir } from "./daily-report/thumbs.js";
import type { JimengService } from "./jimeng.js";
import { createJimengService } from "./jimeng.js";
import { JimengGalleryDb, JimengThumbService, jimengThumbPath } from "./jimeng-cache.js";
import { isJimengImageUrl } from "./jimeng-parser.js";
import type {
  MotionCastPlanInput,
  MotionCastPlanResult,
  MotionFacetsResponse,
  MotionItemDetail,
  MotionSearchInput,
  MotionSearchResult,
} from "./motion-library-service.js";
import { MotionLibraryService } from "./motion-library-service.js";
import type { MotionPreviewOptions, MotionPreviewTheme } from "./motion-preview-html.js";
import { readMotionPosterAsset, readMotionPreviewAsset } from "./motion-preview-html.js";
import { fetchPublicResource } from "./public-fetch.js";
import { RecentPicksStore } from "./recent-picks-store.js";
import { isNsfwText, loadSafety, saveSafety } from "./safety.js";
import {
  ensureGalleryPerformanceIndexes,
  ensureGallerySeedFile,
  resolveSeedFile,
} from "./seed-import.js";
import type { AspectBucket, CopyrightReportInput, GallerySort } from "./store.js";
import {
  ASPECT_BUCKETS,
  classifyAspect,
  PROMPT_GALLERY_DEFAULT_LIMIT,
  PromptGalleryStore,
  promptGalleryDbPath,
  submitCopyrightReport,
} from "./store.js";
import type { PurposeBucket, StyleBucket } from "./taxonomy.js";
import {
  classifyTaxonomy,
  isPurposeBucket,
  isStyleBucket,
  JIMENG_DEFAULT_SCENE,
  PURPOSE_TO_JIMENG_SCENE,
} from "./taxonomy.js";
import { ThumbProxy } from "./thumb-proxy.js";
import { cleanReferenceSearchQuery } from "./unified-reference-search.js";
import type { VisualAtlasIndexPayload } from "./visual-atlas-mirror.js";
import { VisualAtlasIndexMirror } from "./visual-atlas-mirror.js";
import {
  DATAVIZ_INSPIRATION_CATEGORIES,
  SLIDES_INSPIRATION_CATEGORIES,
  SLIDES_INSPIRATION_STYLES,
  WebInspirationService,
} from "./web-inspiration-service.js";

const ORIGINAL_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
];
const JIMENG_SCENE_TTL_MS = 5 * 60_000;
const ORIG_CACHE_MAX_ENTRIES = 48;
const ORIG_CACHE_MAX_BYTES = 48 * 1024 * 1024;

function sniffImageMime(buf: Buffer): string {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)
    return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 6 && buf.toString("ascii", 0, 3) === "GIF") return "image/gif";
  return "image/jpeg";
}

function parseStyleList(raw: string | undefined): StyleBucket[] | undefined {
  if (!raw) return undefined;
  const out: StyleBucket[] = [];
  for (const part of raw.split(",")) {
    const t = part.trim();
    if (!t) continue;
    if (!isStyleBucket(t)) throw new Error(`invalid style: ${t}`);
    if (!out.includes(t)) out.push(t);
  }
  return out.length ? out : undefined;
}

function jimengToGallery(item: InspirationItem, jimengCategory?: string): PromptGalleryListItem {
  const img = item.images[0];
  const aspect = img?.width && img.height ? `${img.width}:${img.height}` : null;
  const sceneTags = jimengCategory ? jimengCategory.split("/").filter(Boolean) : [];
  const tax = classifyTaxonomy({
    title: item.title,
    prompt: item.prompt,
    tags: sceneTags,
    jimengCategory: jimengCategory ?? null,
  });
  return {
    id: `jimeng:${item.id}`,
    source: "jimeng",
    url: item.sourceUrl,
    title: item.title || null,
    prompt: item.prompt,
    model: item.model,
    tags: sceneTags,
    thumbnailUrl: jimengThumbPath(item.id),
    author: item.author?.name ?? null,
    aspect,
    purpose: tax.purpose,
    style: tax.style,
    origin: "jimeng",
    itemType: item.itemType,
  };
}

function filterJimengSafety(
  items: readonly PromptGalleryListItem[],
  safety: { showSensitive: boolean; hidden: readonly string[] },
): PromptGalleryListItem[] {
  const hidden = new Set(safety.hidden);
  return items.filter((it) => {
    if (hidden.has(it.id)) return false;
    if (safety.showSensitive) return true;
    return !isNsfwText(it.title, it.prompt, it.tags);
  });
}

const MIRRORED_GALLERY_IMAGE_RE =
  /^\/api\/loom\/inspiration\/(web|dataviz|slides|visual)\/image\/([^/?#]+)(?:[?#].*)?$/;

export class LoomInspirationImageNotFoundError extends Error {
  readonly status = 404;

  constructor(url: string) {
    super(`Gallery image not found: ${url}`);
    this.name = "LoomInspirationImageNotFoundError";
  }
}

export class LoomInspirationService {
  readonly inspirationDir: string;
  readonly store: PromptGalleryStore;
  readonly jimeng: JimengService;
  readonly jimengDb: JimengGalleryDb;
  readonly jimengThumbs: JimengThumbService;
  readonly thumbProxy: ThumbProxy;
  readonly cloudSearch: CloudAestheticSearchClient;
  readonly collector: PromptGalleryCollector;
  readonly dailyReport: DailyReportService;
  readonly webInspiration: WebInspirationService;
  readonly datavizInspiration: WebInspirationService;
  readonly slidesInspiration: WebInspirationService;
  readonly motionLibrary: MotionLibraryService;
  readonly recentPicks: RecentPicksStore;
  #seedChecked = false;
  readonly #resourcesDir: string | null;
  private jimengSceneRefreshedAt = new Map<string, number>();
  private jimengSceneInflight = new Map<string, Promise<void>>();
  private origCache = new Map<string, { base64: string; contentType: string; bytes: number }>();
  private origCacheBytes = 0;
  private origInflight = new Map<string, Promise<LoomInspirationImageDataResult>>();

  constructor(
    userDataDir: string,
    options: {
      resourcesDir?: string | null | undefined;
      jimeng?: JimengService | undefined;
      fetchSources?: typeof import("./daily-report/fetcher").fetchAllSources | undefined;
      llmPrompt?: ((prompt: string) => Promise<string>) | null | undefined;
      dailyReportThumbnails?: false | undefined;
    } = {},
  ) {
    this.inspirationDir = path.join(userDataDir, "loom-inspiration");
    this.#resourcesDir = options.resourcesDir ?? null;
    const dbPath = promptGalleryDbPath(this.inspirationDir);
    this.store = new PromptGalleryStore(dbPath);
    this.jimeng = options.jimeng ?? createJimengService();
    this.jimengDb = new JimengGalleryDb(dbPath);
    this.jimengThumbs = new JimengThumbService({
      db: this.jimengDb,
      jimeng: this.jimeng,
      inspirationDir: this.inspirationDir,
    });
    // Visual gallery assets stream directly via browser CDN cache; do not hoard thumbnails on disk.
    this.thumbProxy = new ThumbProxy({});
    this.cloudSearch = new CloudAestheticSearchClient();
    this.collector = new PromptGalleryCollector({
      inspirationDir: this.inspirationDir,
      resourcesDir: this.#resourcesDir,
    });
    this.dailyReport = new DailyReportService({
      reportDir: path.join(this.inspirationDir, "daily-report"),
      ...(options.fetchSources ? { fetchSources: options.fetchSources } : {}),
      ...(options.llmPrompt !== undefined ? { llmPrompt: options.llmPrompt } : {}),
      ...(options.dailyReportThumbnails === false ? { thumbnails: false } : {}),
    });
    this.webInspiration = new WebInspirationService(
      path.join(this.inspirationDir, "web-inspiration"),
    );
    this.datavizInspiration = new WebInspirationService(
      path.join(this.inspirationDir, "dataviz-inspiration"),
      {
        fileName: "dataviz-inspiration.json",
        imageApiPrefix: "/api/loom/inspiration/dataviz/image",
        mirrorBaseResolver: resolveDatavizInspirationMirrorBase,
        canonicalFullSiteCategories: [],
        canonicalModuleCategories: DATAVIZ_INSPIRATION_CATEGORIES,
        disableInlineFallback: true,
      },
    );
    this.slidesInspiration = new WebInspirationService(
      path.join(this.inspirationDir, "slides-inspiration"),
      {
        fileName: "slides-inspiration.json",
        imageApiPrefix: "/api/loom/inspiration/slides/image",
        mirrorBaseResolver: resolveSlidesInspirationMirrorBase,
        canonicalFullSiteCategories: [],
        canonicalModuleCategories: SLIDES_INSPIRATION_CATEGORIES,
        canonicalStyles: SLIDES_INSPIRATION_STYLES,
        disableInlineFallback: true,
      },
    );
    this.motionLibrary = new MotionLibraryService({
      resourcesDir: this.#resourcesDir,
      overlayDir: path.join(this.inspirationDir, "motion-library"),
    });
    this.recentPicks = new RecentPicksStore(this.inspirationDir);
  }

  getRecentVisualPicks(limit = 100): string[] {
    return this.recentPicks.getRecentIds("visual-adopted", limit);
  }

  recordRecentVisualPicks(ids: readonly string[]): void {
    this.recentPicks.recordPicks("visual-adopted", ids);
  }

  getRecentVisualImpressions(limit = 100): string[] {
    return this.recentPicks.getRecentIds("visual-reference", limit);
  }

  recordVisualImpressions(ids: readonly string[]): void {
    this.recentPicks.recordPicks("visual-reference", ids);
  }

  ensureSeeded(): void {
    if (this.#seedChecked) return;
    this.#seedChecked = true;
    if (!isLoomVisualGalleryEnabled() && process.env.VITEST !== "true") {
      return;
    }
    const dbPath = promptGalleryDbPath(this.inspirationDir);
    const seedFile = resolveSeedFile(this.#resourcesDir);
    if (seedFile) {
      ensureGallerySeedFile(dbPath, seedFile);
    }
    ensureGalleryPerformanceIndexes(dbPath);
  }

  setLlmPrompt(runner: ((prompt: string) => Promise<string>) | null): void {
    this.dailyReport.setLlmPrompt(runner);
  }

  startDailyReportScheduler(): void {
    this.dailyReport.startScheduler();
  }

  close(): void {
    this.dailyReport.stopScheduler();
    this.collector.stop();
    this.store.close();
    this.jimengDb.close();
  }

  private async jimengSceneName(scene: string): Promise<string | null> {
    try {
      const cats = await this.jimeng.categories();
      for (const c of cats.categories) {
        for (const sc of c.scenes) {
          if (sc.id === scene) return `${c.name}/${sc.name}`;
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  private async liveJimeng(scene: string, limit: number, cursor?: string) {
    const feed = await this.jimeng.feed({
      categoryId: scene,
      limit,
      ...(cursor ? { cursor } : {}),
    });
    const cat = await this.jimengSceneName(scene);
    this.jimengDb.upsert(feed.items, cat);
    if (!cursor) {
      this.jimengSceneRefreshedAt.set(scene, Date.now());
    }
    return { feed, items: feed.items.map((it) => jimengToGallery(it, cat ?? undefined)) };
  }

  private triggerJimengBackgroundRefresh(scene: string, limit: number): void {
    const lastAt = this.jimengSceneRefreshedAt.get(scene) ?? 0;
    if (Date.now() - lastAt < JIMENG_SCENE_TTL_MS) return;
    if (this.jimengSceneInflight.has(scene)) return;
    const task = this.liveJimeng(scene, limit)
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        this.jimengSceneInflight.delete(scene);
      });
    this.jimengSceneInflight.set(scene, task);
  }

  private rememberOriginalImage(
    key: string,
    result: LoomInspirationImageDataResult,
    bytes: number,
  ): void {
    if (this.origCache.has(key)) {
      const prev = this.origCache.get(key)!;
      this.origCacheBytes -= prev.bytes;
      this.origCache.delete(key);
    }
    this.origCache.set(key, { ...result, bytes });
    this.origCacheBytes += bytes;
    while (
      this.origCache.size > ORIG_CACHE_MAX_ENTRIES ||
      this.origCacheBytes > ORIG_CACHE_MAX_BYTES
    ) {
      const oldest = this.origCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.origCacheBytes -= this.origCache.get(oldest)!.bytes;
      this.origCache.delete(oldest);
    }
  }

  async searchGallery(input: PromptGallerySearchInput): Promise<PromptGallerySearchResponse> {
    if (this.cloudSearch.isConfigured() && input.source !== "jimeng") {
      try {
        return await this.cloudSearch.searchVisual(input);
      } catch {
        // Non-blocking: fall back to local visual gallery DB when cloud times out or is offline.
      }
    }
    this.ensureSeeded();
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(input.limit ?? PROMPT_GALLERY_DEFAULT_LIMIT)),
    );
    const q = input.q?.trim() ? input.q.trim().slice(0, 500) : undefined;
    const purpose = input.purpose?.trim() || undefined;
    if (purpose && !isPurposeBucket(purpose)) throw new Error(`invalid purpose: ${purpose}`);
    const styles = parseStyleList(input.style);
    const aspect = input.aspect?.trim() || undefined;
    if (aspect && !(ASPECT_BUCKETS as readonly string[]).includes(aspect)) {
      throw new Error(`invalid aspect: ${aspect}`);
    }
    const sort: GallerySort =
      input.sort === "random" ? "random" : input.sort === "latest" ? "latest" : "score";
    const safety = loadSafety(this.inspirationDir);

    const r = this.store.search({
      limit,
      ...(q ? { q } : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.tag ? { tag: input.tag } : {}),
      ...(purpose ? { purpose: purpose as PurposeBucket } : {}),
      ...(styles ? { styles } : {}),
      ...(aspect ? { aspect: aspect as AspectBucket } : {}),
      ...(input.tone && (input.tone === "light" || input.tone === "dark")
        ? { tone: input.tone }
        : {}),
      ...(input.hue?.trim() ? { hue: input.hue.trim() } : {}),
      sort,
      ...(typeof input.seed === "number" && Number.isInteger(input.seed)
        ? { seed: input.seed }
        : {}),
      ...(input.cursor ? { cursor: input.cursor } : {}),
      safety,
    });
    if ("error" in r) throw new Error("invalid cursor");

    const withCount: PromptGallerySearchResponse = !input.cursor
      ? { ...r, totalCount: this.store.totalCount() }
      : r;

    if (q || input.source === "jimeng") {
      if (input.source === "jimeng" && !q) {
        const scene =
          (purpose && PURPOSE_TO_JIMENG_SCENE[purpose as PurposeBucket]) || JIMENG_DEFAULT_SCENE;
        // Prefer persisted local SQLite Jimeng corpus (instant pagination across thousands of cached works).
        if (withCount.items.length > 0 || input.cursor) {
          if (!input.cursor) {
            this.triggerJimengBackgroundRefresh(scene, Math.min(40, limit));
          }
          return withCount;
        }
        try {
          const { feed, items: mapped } = await this.liveJimeng(
            scene,
            Math.min(40, limit),
            input.cursor,
          );
          let items = filterJimengSafety(mapped, safety);
          if (purpose) items = items.filter((x) => x.purpose === purpose);
          if (styles?.length)
            items = items.filter((x) => x.style && styles.includes(x.style as StyleBucket));
          if (aspect) items = items.filter((x) => classifyAspect(x.aspect) === aspect);
          return { items: items.slice(0, limit), nextCursor: feed.nextCursor };
        } catch {
          return withCount;
        }
      }
      return withCount;
    }

    // Default mixed gallery: return local SQLite rows immediately (which already include
    // persisted Jimeng rows) and refresh Jimeng in the background so filters/tabs stay snappy.
    if (!input.cursor && !input.source) {
      const scene =
        (purpose && PURPOSE_TO_JIMENG_SCENE[purpose as PurposeBucket]) || JIMENG_DEFAULT_SCENE;
      this.triggerJimengBackgroundRefresh(scene, Math.min(40, Math.ceil(limit / 2)));
    }
    return withCount;
  }

  getGalleryItem(id: string): PromptGalleryItem | null {
    this.ensureSeeded();
    return this.store.item(id);
  }

  async getGalleryItemAsync(
    id: string,
    searchId?: string,
    rankPos?: number,
  ): Promise<PromptGalleryItem | null> {
    if (this.cloudSearch.isConfigured()) {
      const cloudItem = await this.cloudSearch.getVisualItemPayload(id, searchId, rankPos);
      if (cloudItem) return cloudItem;
    }
    return this.getGalleryItem(id);
  }

  async getSimilarGallery(input: PromptGallerySimilarInput): Promise<PromptGallerySimilarResponse> {
    if (!this.cloudSearch.isConfigured()) {
      return { seedId: input.seedId, items: [] };
    }
    try {
      return await this.cloudSearch.similarVisual(input);
    } catch {
      return { seedId: input.seedId, items: [] };
    }
  }

  async searchGalleryByImage(
    input: PromptGalleryImageSearchInput,
  ): Promise<PromptGalleryImageSearchResponse> {
    if (!this.cloudSearch.isConfigured()) {
      throw new Error("Cloud visual search is not configured");
    }
    return await this.cloudSearch.searchVisualByImage(input);
  }

  submitCopyrightReport(input: CopyrightReportInput): {
    readonly id: number;
    readonly status: "pending";
  } {
    this.ensureSeeded();
    return submitCopyrightReport(promptGalleryDbPath(this.inspirationDir), input);
  }

  async getVisualInspirationImage(
    filename: string,
  ): Promise<{ readonly body: Buffer; readonly contentType: string } | null> {
    const safe = path.basename(filename);
    if (!safe || safe !== filename || !/\.(jpg|jpeg|png|webp)$/i.test(safe)) return null;
    const candidates = [
      path.join(this.inspirationDir, "training-v1", "harvest_2026_10k", "images", safe),
      path.join(this.inspirationDir, "training-v1", "harvest_modern_200", "images", safe),
      path.join(this.inspirationDir, "curated-global", "images", safe),
      path.join(this.inspirationDir, "curated-global", "images_curated_cn", safe),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const body = await fs.promises.readFile(p);
        const ext = path.extname(p).toLowerCase();
        const contentType =
          ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : "image/jpeg";
        return { body, contentType };
      }
    }
    return null;
  }

  getGalleryFacets(input: PromptGalleryFacetsInput): PromptGalleryFacetsResponse {
    this.ensureSeeded();
    const purpose = input.purpose?.trim() || undefined;
    if (purpose && !isPurposeBucket(purpose)) throw new Error(`invalid purpose: ${purpose}`);
    const styles = parseStyleList(input.style);
    const aspect = input.aspect?.trim() || undefined;
    if (aspect && !(ASPECT_BUCKETS as readonly string[]).includes(aspect)) {
      throw new Error(`invalid aspect: ${aspect}`);
    }
    const safety = loadSafety(this.inspirationDir);
    return this.store.facets({
      ...(input.source ? { source: input.source } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.tag ? { tag: input.tag } : {}),
      ...(input.q?.trim() ? { q: input.q.trim() } : {}),
      ...(purpose ? { purpose: purpose as PurposeBucket } : {}),
      ...(styles ? { styles } : {}),
      ...(aspect ? { aspect: aspect as AspectBucket } : {}),
      safety,
    });
  }

  async getGalleryFacetsAsync(
    input: PromptGalleryFacetsInput,
  ): Promise<PromptGalleryFacetsResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.getVisualFacets();
      } catch {
        // Non-blocking: fall back to local gallery facets when cloud is unreachable.
      }
    }
    return this.getGalleryFacets(input);
  }

  private atlasMirror?: VisualAtlasIndexMirror;

  async getVisualAtlasIndex(): Promise<VisualAtlasIndexPayload | null> {
    if (!this.atlasMirror) {
      this.atlasMirror = new VisualAtlasIndexMirror(this.inspirationDir);
    }
    return this.atlasMirror.getIndex();
  }

  startCollect(): PromptGalleryCollectStatus {
    this.ensureSeeded();
    return this.collector.start().status;
  }

  pauseCollect(): PromptGalleryCollectStatus {
    return this.collector.pause();
  }

  getCollectStatus(): PromptGalleryCollectStatus {
    return this.collector.getStatus();
  }

  updateSafety(input: UpdatePromptGallerySafetyInput): PromptGallerySafetyResponse {
    const cur = loadSafety(this.inspirationDir);
    let hidden = [...cur.hidden];
    if (input.hide?.length) {
      const add = new Set(input.hide.filter((x) => typeof x === "string" && x));
      hidden = [...new Set([...hidden, ...add])];
    }
    if (input.unhide?.length) {
      const drop = new Set(input.unhide);
      hidden = hidden.filter((id) => !drop.has(id));
    }
    return saveSafety(this.inspirationDir, {
      showSensitive: false,
      hidden,
    });
  }

  getJimengDetail(id: string, itemType = 9): Promise<InspirationDetail> {
    return this.jimeng.detail(id, itemType);
  }

  private async resolveMirroredGalleryImage(
    rawUrl: string,
  ): Promise<
    { matched: false } | { matched: true; image: { body: Buffer; contentType: string } | null }
  > {
    const match = MIRRORED_GALLERY_IMAGE_RE.exec(rawUrl.trim());
    if (!match?.[1] || !match[2]) return { matched: false };
    let filename: string;
    try {
      filename = decodeURIComponent(match[2]);
    } catch {
      return { matched: true, image: null };
    }
    switch (match[1]) {
      case "web":
        return { matched: true, image: await this.webInspiration.getImage(filename) };
      case "dataviz":
        return { matched: true, image: await this.datavizInspiration.getImage(filename) };
      case "slides":
        return { matched: true, image: await this.slidesInspiration.getImage(filename) };
      case "visual":
        return { matched: true, image: await this.getVisualInspirationImage(filename) };
      default:
        return { matched: false };
    }
  }

  async getOriginalImageBuffer(
    input: LoomInspirationFetchImageInput & { readonly fallbackUrl?: string | undefined },
  ): Promise<{ body: Buffer; contentType: string }> {
    if (!input.itemId) {
      const mirrored = await this.resolveMirroredGalleryImage(input.url);
      if (mirrored.matched) {
        if (!mirrored.image) throw new LoomInspirationImageNotFoundError(input.url);
        return mirrored.image;
      }
    }
    if (input.itemId && (input.index ?? 0) === 0) {
      const cachedThumb = await this.jimengThumbs.getCached(input.itemId);
      if (cachedThumb) {
        return { body: cachedThumb.body, contentType: cachedThumb.contentType };
      }
    }
    if (!input.itemId) {
      for (const candidate of [input.url, input.fallbackUrl]) {
        if (!candidate) continue;
        const cached = await this.thumbProxy.getCached(candidate);
        if (cached) {
          return { body: cached.body, contentType: cached.contentType };
        }
      }
    }
    const res = await this.fetchOriginalImage(input);
    return { body: Buffer.from(res.base64, "base64"), contentType: res.contentType };
  }

  async fetchOriginalImage(
    input: LoomInspirationFetchImageInput,
  ): Promise<LoomInspirationImageDataResult> {
    const cacheKey = input.itemId
      ? `jimeng:${input.itemId}:${input.itemType ?? 9}:${input.index ?? 0}`
      : `url:${input.url}`;
    const hit = this.origCache.get(cacheKey);
    if (hit) {
      this.origCache.delete(cacheKey);
      this.origCache.set(cacheKey, hit);
      return { base64: hit.base64, contentType: hit.contentType };
    }
    const existing = this.origInflight.get(cacheKey);
    if (existing) return existing;

    const task = this.loadOriginalImage(cacheKey, input).finally(() => {
      this.origInflight.delete(cacheKey);
    });
    this.origInflight.set(cacheKey, task);
    return task;
  }

  private async loadOriginalImage(
    cacheKey: string,
    input: LoomInspirationFetchImageInput,
  ): Promise<LoomInspirationImageDataResult> {
    if (input.itemId) {
      if ((input.index ?? 0) === 0) {
        const cachedThumb = await this.jimengThumbs.getCached(input.itemId);
        if (cachedThumb) {
          const out = {
            base64: cachedThumb.body.toString("base64"),
            contentType: cachedThumb.contentType,
          };
          this.rememberOriginalImage(cacheKey, out, cachedThumb.body.byteLength);
          return out;
        }
      }
      const res = await this.jimeng.image(input.itemId, input.itemType ?? 9, input.index ?? 0);
      const out = { base64: res.body.toString("base64"), contentType: res.contentType };
      this.rememberOriginalImage(cacheKey, out, res.body.byteLength);
      return out;
    }

    const mirrored = await this.resolveMirroredGalleryImage(input.url);
    if (mirrored.matched) {
      if (!mirrored.image) throw new LoomInspirationImageNotFoundError(input.url);
      const out = {
        base64: mirrored.image.body.toString("base64"),
        contentType: mirrored.image.contentType,
      };
      this.rememberOriginalImage(cacheKey, out, mirrored.image.body.byteLength);
      return out;
    }

    const cached = await this.thumbProxy.getCached(input.url);
    if (cached) {
      const out = { base64: cached.body.toString("base64"), contentType: cached.contentType };
      this.rememberOriginalImage(cacheKey, out, cached.body.byteLength);
      return out;
    }

    if (isJimengImageUrl(input.url)) {
      const res = await fetchPublicResource(input.url, {
        maxBytes: 32 * 1024 * 1024,
        timeoutMs: 30_000,
        allowedMimeTypes: ORIGINAL_IMAGE_MIMES,
        authorizeUrl: isJimengImageUrl,
      });
      const out = { base64: res.body.toString("base64"), contentType: res.contentType };
      this.rememberOriginalImage(cacheKey, out, res.body.byteLength);
      return out;
    }
    const res = await fetchPublicResource(input.url, {
      maxBytes: 32 * 1024 * 1024,
      timeoutMs: 30_000,
      allowedMimeTypes: ORIGINAL_IMAGE_MIMES,
    });
    const out = { base64: res.body.toString("base64"), contentType: res.contentType };
    this.rememberOriginalImage(cacheKey, out, res.body.byteLength);
    return out;
  }

  async resolveThumb(
    kind: "gallery" | "jimeng" | "daily-report",
    key: string,
  ): Promise<{ body: Buffer; contentType: string } | null> {
    if (kind === "gallery") {
      const r = await this.thumbProxy.get(key);
      return r.ok ? { body: r.body, contentType: r.contentType } : null;
    }
    if (kind === "jimeng") {
      const r = await this.jimengThumbs.get(key);
      return r.ok ? { body: r.body, contentType: r.contentType } : null;
    }
    if (!THUMB_FILE_RE.test(key)) return null;
    const filePath = path.join(thumbsDir(path.join(this.inspirationDir, "daily-report")), key);
    if (!fs.existsSync(filePath)) return null;
    const body = fs.readFileSync(filePath);
    return { body, contentType: sniffImageMime(body) };
  }

  getDailyReport(input: DailyReportGetInput, locale?: string | null): DailyReportGetResult {
    const kind = input.kind && isDailyReportKind(input.kind) ? input.kind : undefined;
    const date = input.date?.trim() || undefined;
    if (date && !isValidReportDate(date)) throw new Error(`invalid date: ${date}`);
    const report = date
      ? this.dailyReport.readReport(date, kind, input.version, locale)
      : this.dailyReport.latestReport(kind, locale);
    const latest = this.dailyReport.listReports(1, kind, locale)[0]?.date;
    return { report, ...(latest ? { latest } : {}) };
  }

  listDailyReports(input: DailyReportListInput, locale?: string | null): DailyReportListResult {
    const kind = input.kind && isDailyReportKind(input.kind) ? input.kind : undefined;
    const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 30)));
    return { items: this.dailyReport.listReports(limit, kind, locale) };
  }

  deleteDailyReport(input: DailyReportDeleteInput): DailyReportDeleteResult | null {
    const kind = input.kind && isDailyReportKind(input.kind) ? input.kind : undefined;
    return this.dailyReport.deleteReport({
      date: input.date,
      ...(kind ? { kind } : {}),
      ...(input.version ? { version: input.version } : {}),
    });
  }

  getDailyReportSources(kind: DailyReportKind): DailyReportSourcesResponse {
    return this.dailyReport.listSources(kind);
  }

  setDailyReportSources(input: DailyReportUpdateSourcesInput): DailyReportSourcesResponse {
    const res = this.dailyReport.updateSources(input.kind, {
      ...(input.disabled ? { disabled: input.disabled } : {}),
      ...(input.optedIn ? { optedIn: input.optedIn } : {}),
      ...(input.sources ? { sourcesMap: input.sources } : {}),
    });
    if (!res.ok) throw new Error(res.message);
    return res.response;
  }

  getDailyReportSettings(): DailyReportSettings {
    return this.dailyReport.getSettings();
  }

  updateDailyReportSettings(
    input: DailyReportUpdateSettingsInput,
  ): DailyReportSettings | DailyReportKindSettings {
    if (input.kind) return this.dailyReport.setKindSettings(input.kind, input.enabled);
    return this.dailyReport.setSettings(input.enabled);
  }

  generateDailyReport(input: DailyReportGenerateInput): DailyReportJobStatus {
    const kind = input.kind && isDailyReportKind(input.kind) ? input.kind : undefined;
    return this.dailyReport.enqueue({
      ...(kind ? { kind } : {}),
      ...(input.date ? { date: input.date } : {}),
      force: input.force === true,
    });
  }

  getDailyReportJobStatus(jobId: string): DailyReportJobStatus | null {
    return this.dailyReport.jobStatus(jobId);
  }

  getNewsFeed(input: NewsFeedQueryInput = {}): NewsFeedResponse {
    return this.dailyReport.getNewsFeed(input);
  }

  refreshNewsFeed(input: NewsFeedQueryInput = {}): Promise<NewsFeedResponse> {
    return this.dailyReport.refreshNewsFeed(input);
  }

  getNativeAiDigest(date?: string, locale?: string | null): NativeAiDailyDigestResponse {
    return this.dailyReport.getNativeAiDigest(date, locale);
  }

  refreshNativeAiDigest(
    date?: string,
    locale?: string | null,
  ): Promise<NativeAiDailyDigestResponse> {
    return this.dailyReport.refreshNativeAiDigest(date, locale);
  }

  async getInspirationSchemaAsync(): Promise<CloudInspirationSchema> {
    const motionFacets = this.motionLibrary.getFacets();
    const motionChannelEntry = {
      id: "motion",
      total: motionFacets.total,
      vectorBacked: false,
      supportsSimilar: false,
      facets: {
        categories: motionFacets.categories,
        mediums: motionFacets.mediums,
        drivers: motionFacets.drivers,
        requires_assets: motionFacets.requires_assets,
        feels: motionFacets.feels,
        risk_tiers: motionFacets.risk_tiers,
      },
    };
    if (this.cloudSearch.isConfigured()) {
      try {
        const cloud = await this.cloudSearch.getSchema();
        if (cloud.channels.some((ch) => ch.id === "motion")) return cloud;
        return { ...cloud, channels: [...cloud.channels, motionChannelEntry] };
      } catch {
        // Non-blocking: fall back to local schema totals when cloud is unreachable.
      }
    }
    const visualFacets = this.getGalleryFacets({});
    const visualPurposes = visualFacets.purposes ?? [];
    const visualStyles = visualFacets.styles ?? [];
    const visualAspects = visualFacets.aspects ?? [];
    const webRes = this.webInspiration.search({ limit: 1 });
    const slidesRes = this.slidesInspiration.search({ limit: 1 });
    const datavizRes = this.datavizInspiration.search({ limit: 1 });
    return {
      version: "2.0-local",
      channels: [
        {
          id: "visual",
          total: visualPurposes.reduce((acc, p) => acc + p.count, 0),
          vectorBacked: false,
          supportsSimilar: false,
          facets: {
            categories: visualPurposes,
            styles: visualStyles,
            aspects: visualAspects,
          },
        },
        {
          id: "web",
          total: webRes.total,
          vectorBacked: false,
          supportsSimilar: false,
          facets: {
            categories: webRes.categories ?? [],
            styles: webRes.styles,
          },
        },
        {
          id: "slides",
          total: slidesRes.total,
          vectorBacked: false,
          supportsSimilar: false,
          facets: {
            categories: slidesRes.categories ?? [],
            styles: slidesRes.styles,
          },
        },
        {
          id: "dataviz",
          total: datavizRes.total,
          vectorBacked: false,
          supportsSimilar: false,
          facets: {
            categories: datavizRes.categories ?? [],
            styles: datavizRes.styles,
          },
        },
        motionChannelEntry,
      ],
    };
  }

  searchMotion(input: MotionSearchInput = {}): MotionSearchResult {
    return this.motionLibrary.search(input);
  }

  planMotionCast(input: MotionCastPlanInput): MotionCastPlanResult {
    return this.motionLibrary.planCast(input);
  }

  getMotionItem(
    id: string,
    options?: { readonly target?: string | undefined },
  ): MotionItemDetail | null {
    return this.motionLibrary.getItem(id, options);
  }

  getMotionFacets(): MotionFacetsResponse {
    return this.motionLibrary.getFacets();
  }

  getMotionPreviewHtml(id: string, options?: MotionPreviewOptions): string | null {
    return this.motionLibrary.getPreviewHtml(id, options);
  }

  getMotionPreviewAsset(
    filename: string,
  ): { readonly body: Buffer; readonly contentType: string } | null {
    return readMotionPreviewAsset(filename);
  }

  getMotionPosterAsset(
    id: string,
    theme: MotionPreviewTheme = "paper",
  ): { readonly body: Buffer; readonly contentType: string } | null {
    return readMotionPosterAsset(id, theme);
  }

  async searchWebInspirationAsync(
    input: WebInspirationQueryInput = {},
    options?: { diversify?: boolean; locale?: string | null; timeoutMs?: number },
  ): Promise<WebInspirationResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.searchChannel("web", input, {
          timeoutMs: options?.timeoutMs,
        });
      } catch {
        // Non-blocking: seamlessly fall back to local web catalog when cloud times out or is offline.
      }
    }
    return this.searchWebInspiration(input, options);
  }

  async getWebInspirationItemAsync(id: string, searchId?: string) {
    if (this.cloudSearch.isConfigured()) {
      const item = await this.cloudSearch.getChannelItem(id, searchId);
      if (item) return item;
    }
    return this.getWebInspirationItem(id);
  }

  async searchDatavizInspirationAsync(
    input: WebInspirationQueryInput = {},
    options?: { diversify?: boolean; locale?: string | null; timeoutMs?: number },
  ): Promise<WebInspirationResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.searchChannel("dataviz", input, {
          timeoutMs: options?.timeoutMs,
        });
      } catch {
        // Non-blocking: fall back to local dataviz catalog when cloud times out or is offline.
      }
    }
    return this.searchDatavizInspiration(input, options);
  }

  async getDatavizInspirationItemAsync(id: string, searchId?: string) {
    if (this.cloudSearch.isConfigured()) {
      const item = await this.cloudSearch.getChannelItem(id, searchId);
      if (item) return item;
    }
    return this.getDatavizInspirationItem(id);
  }

  async searchSlidesInspirationAsync(
    input: WebInspirationQueryInput = {},
    options?: { diversify?: boolean; locale?: string | null; timeoutMs?: number },
  ): Promise<WebInspirationResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.searchChannel("slides", input, {
          timeoutMs: options?.timeoutMs,
        });
      } catch {
        // Non-blocking: fall back to local slides catalog when cloud times out or is offline.
      }
    }
    return this.searchSlidesInspiration(input, options);
  }

  async getSlidesInspirationItemAsync(id: string, searchId?: string) {
    if (this.cloudSearch.isConfigured()) {
      const item = await this.cloudSearch.getChannelItem(id, searchId);
      if (item) return item;
    }
    return this.getSlidesInspirationItem(id);
  }

  async getSimilarChannelAsync(
    channel: "web" | "slides" | "dataviz",
    input: CloudChannelSimilarInput,
  ): Promise<CloudChannelSimilarResponse> {
    if (!this.cloudSearch.isConfigured()) {
      return { channel, seedId: input.seedId, items: [] };
    }
    try {
      return await this.cloudSearch.similarChannel(channel, input);
    } catch {
      return { channel, seedId: input.seedId, items: [] };
    }
  }

  searchWebInspiration(
    input: WebInspirationQueryInput = {},
    options?: { diversify?: boolean; locale?: string | null },
  ): WebInspirationResponse {
    return this.webInspiration.search(input, options);
  }

  getWebInspirationItem(id: string) {
    return this.webInspiration.getItemById(id);
  }

  async refreshWebInspiration(
    input: WebInspirationQueryInput = {},
    options?: { locale?: string | null },
  ): Promise<WebInspirationResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.searchChannel("web", input);
      } catch {
        // Non-blocking: fall back to local refresh when cloud is unreachable.
      }
    }
    return this.webInspiration.refresh(input, options);
  }

  getWebInspirationImage(filename: string): Promise<{ contentType: string; body: Buffer } | null> {
    return this.webInspiration.getImage(filename);
  }

  searchDatavizInspiration(
    input: WebInspirationQueryInput = {},
    options?: { diversify?: boolean; locale?: string | null },
  ): WebInspirationResponse {
    return this.datavizInspiration.search(input, options);
  }

  getDatavizInspirationItem(id: string) {
    return this.datavizInspiration.getItemById(id);
  }

  async refreshDatavizInspiration(
    input: WebInspirationQueryInput = {},
    options?: { locale?: string | null },
  ): Promise<WebInspirationResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.searchChannel("dataviz", input);
      } catch {
        // Non-blocking: fall back to local refresh when cloud is unreachable.
      }
    }
    return this.datavizInspiration.refresh(input, options);
  }

  getDatavizInspirationImage(
    filename: string,
  ): Promise<{ contentType: string; body: Buffer } | null> {
    return this.datavizInspiration.getImage(filename);
  }

  searchSlidesInspiration(
    input: WebInspirationQueryInput = {},
    options?: { diversify?: boolean; locale?: string | null },
  ): WebInspirationResponse {
    return this.slidesInspiration.search(input, options);
  }

  getSlidesInspirationItem(id: string) {
    return this.slidesInspiration.getItemById(id);
  }

  async refreshSlidesInspiration(
    input: WebInspirationQueryInput = {},
    options?: { locale?: string | null },
  ): Promise<WebInspirationResponse> {
    if (this.cloudSearch.isConfigured()) {
      try {
        return await this.cloudSearch.searchChannel("slides", input);
      } catch {
        // Non-blocking: fall back to local refresh when cloud is unreachable.
      }
    }
    return this.slidesInspiration.refresh(input, options);
  }

  getSlidesInspirationImage(
    filename: string,
  ): Promise<{ contentType: string; body: Buffer } | null> {
    return this.slidesInspiration.getImage(filename);
  }

  /**
   * Pick a cohesive 3-slide Deck Style Anchor Set from the SAME design aesthetic & polarity:
   * Anchor 1 (Cover/Section) + Anchor 2 (Metrics/Chart) + Anchor 3 (Architecture/Bento/Case).
   * AI inspects all 3 anchors in one tool turn to lock a consistent deck-level DESIGN.md.
   */
  private resolveSlidesAnchorStyle(input: {
    readonly style?: string | undefined;
    readonly q?: string | undefined;
  }): string {
    const aliasMap: Record<string, string> = {
      "swiss-international": "国际瑞士网格",
      swiss: "国际瑞士网格",
      "swiss international": "国际瑞士网格",
      "contemporary-editorial": "当代编辑社论",
      editorial: "当代编辑社论",
      "contemporary editorial": "当代编辑社论",
      "keynote-minimal": "科技发布会",
      keynote: "科技发布会",
      "keynote minimal": "科技发布会",
      "technical-schematic": "工程蓝图",
      technical: "工程蓝图",
      schematic: "工程蓝图",
      "technical schematic": "工程蓝图",
      "bold-brand": "先锋品牌视觉",
      bold: "先锋品牌视觉",
      "bold brand": "先锋品牌视觉",
      "quiet-luxury": "静奢画册",
      luxury: "静奢画册",
      "quiet luxury": "静奢画册",
    };
    const rawStyle = input.style?.trim() ?? "";
    let resolvedStyle =
      SLIDES_INSPIRATION_STYLES.find((s) => s === rawStyle) ?? aliasMap[rawStyle.toLowerCase()];
    if (!resolvedStyle && input.q) {
      const qLow = input.q.toLowerCase();
      if (/工程|架构|蓝图|研发|系统|sdk|infra|blueprint|schematic/.test(qLow)) {
        resolvedStyle = "工程蓝图";
      } else if (/奢|高端|画册|建筑|美妆|地产|艺术|luxury|minimalist/.test(qLow)) {
        resolvedStyle = "静奢画册";
      } else if (/杂志|编辑|人文|咨询|研报|年报|editorial|report/.test(qLow)) {
        resolvedStyle = "当代编辑社论";
      } else if (/品牌|创意|营销|潮|撞色|brand|campaign|studio/.test(qLow)) {
        resolvedStyle = "先锋品牌视觉";
      } else if (/发布|路演|ai|科技|产品|keynote|launch|pitch/.test(qLow)) {
        resolvedStyle = "科技发布会";
      }
    }
    return resolvedStyle ?? "国际瑞士网格";
  }

  private selectSlidesAnchorItems(
    pool: ReturnType<WebInspirationService["search"]>["items"],
    total: number,
    aesthetic: string,
    tone: "light" | "dark" | "all",
    preserveRelevanceOrder = false,
  ) {
    const scoreOf = (it: (typeof pool)[number]): number => {
      const tax = it.taxonomy as { aestheticScore?: number } | undefined;
      return typeof tax?.aestheticScore === "number" ? tax.aestheticScore : 7;
    };
    // When `q` semantic search ran, keep semantic relevance order while prioritizing >=8 aesthetic tier
    // instead of wiping out query relevance by sorting purely on aestheticScore.
    const ranked = preserveRelevanceOrder
      ? [...pool.filter((it) => scoreOf(it) >= 8), ...pool.filter((it) => scoreOf(it) < 8)]
      : [...pool].sort((a, b) => scoreOf(b) - scoreOf(a));
    const topPool = ranked.filter((it) => scoreOf(it) >= 8);
    const primaryPool = topPool.length >= 3 ? topPool : ranked;

    const slotGroups: ReadonlyArray<readonly string[]> = [
      ["封面 / 章节过渡", "观点宣言 / 结尾"],
      ["核心指标 / KPI", "数据图表", "对比 / 矩阵"],
      ["架构 / 流程拆解", "要点 / Bento 卡片", "产品 / 案例展示", "路线图 / 时间轴"],
    ];
    const picked: Array<(typeof pool)[number]> = [];
    const usedIds = new Set<string>();

    // Anchor 1 sets the winning aesthetic cohesion when semantic search spanned multiple styles
    let lockedStyle: string | undefined;
    for (let slotIdx = 0; slotIdx < slotGroups.length; slotIdx += 1) {
      const roles = slotGroups[slotIdx]!;
      const matchesLockedStyle = (it: (typeof pool)[number]): boolean =>
        !lockedStyle || it.styles.includes(lockedStyle);
      const match =
        primaryPool.find(
          (it) => !usedIds.has(it.id) && roles.includes(it.category) && matchesLockedStyle(it),
        ) ??
        primaryPool.find((it) => !usedIds.has(it.id) && roles.includes(it.category)) ??
        ranked.find(
          (it) => !usedIds.has(it.id) && roles.includes(it.category) && matchesLockedStyle(it),
        ) ??
        ranked.find((it) => !usedIds.has(it.id) && roles.includes(it.category));
      if (match) {
        picked.push(match);
        usedIds.add(match.id);
        if (slotIdx === 0 && !lockedStyle && match.styles[0]) {
          lockedStyle = match.styles[0];
        }
      }
    }
    for (const it of primaryPool) {
      if (picked.length >= 3) break;
      if (!usedIds.has(it.id) && (!lockedStyle || it.styles.includes(lockedStyle))) {
        picked.push(it);
        usedIds.add(it.id);
      }
    }
    for (const it of primaryPool) {
      if (picked.length >= 3) break;
      if (!usedIds.has(it.id)) {
        picked.push(it);
        usedIds.add(it.id);
      }
    }
    return {
      aesthetic: lockedStyle ?? aesthetic,
      tone,
      totalInAesthetic: total,
      items: picked,
    };
  }

  async pickSlidesAnchorSetAsync(input: {
    readonly style?: string | undefined;
    readonly tone?: "light" | "dark" | "all" | undefined;
    readonly q?: string | undefined;
    readonly seed?: number | undefined;
  }) {
    const cleanQ = input.q ? cleanReferenceSearchQuery(input.q) || undefined : undefined;
    const explicitStyle = input.style?.trim() || undefined;
    const resolvedStyle = this.resolveSlidesAnchorStyle(input);
    const tone = input.tone === "light" || input.tone === "dark" ? input.tone : "all";

    // Single-pass structured retrieval: Track 2 cloud engine applies soft tag scoring + bilingual
    // BM25 so explicit style/tone never zero-out; keep one clean style-bucket fallback for local offline mode.
    if (cleanQ) {
      const semanticRes = await this.searchSlidesInspirationAsync(
        {
          q: cleanQ,
          ...(explicitStyle ? { style: resolvedStyle } : {}),
          ...(tone !== "all" ? { tone } : {}),
          limit: 60,
          ...(input.seed !== undefined ? { sort: "random" as const, seed: input.seed } : {}),
        },
        { diversify: true },
      );
      if (semanticRes.items.length >= 3) {
        return this.selectSlidesAnchorItems(
          semanticRes.items,
          semanticRes.total,
          resolvedStyle,
          tone,
          true,
        );
      }
    }

    const fallbackRes = await this.searchSlidesInspirationAsync(
      {
        style: resolvedStyle,
        ...(tone !== "all" ? { tone } : {}),
        limit: 60,
        ...(input.seed !== undefined ? { sort: "random" as const, seed: input.seed } : {}),
      },
      { diversify: true },
    );
    return this.selectSlidesAnchorItems(
      fallbackRes.items,
      fallbackRes.total,
      resolvedStyle,
      tone,
      false,
    );
  }

  pickSlidesAnchorSet(input: {
    readonly style?: string | undefined;
    readonly tone?: "light" | "dark" | "all" | undefined;
    readonly q?: string | undefined;
    readonly seed?: number | undefined;
  }): {
    readonly aesthetic: string;
    readonly tone: "light" | "dark" | "all";
    readonly totalInAesthetic: number;
    readonly items: ReturnType<WebInspirationService["search"]>["items"];
  } {
    const cleanQ = input.q ? cleanReferenceSearchQuery(input.q) || undefined : undefined;
    const explicitStyle = input.style?.trim() || undefined;
    const resolvedStyle = this.resolveSlidesAnchorStyle(input);
    const tone = input.tone === "light" || input.tone === "dark" ? input.tone : "all";

    if (cleanQ) {
      const semanticRes = this.slidesInspiration.search(
        {
          q: cleanQ,
          ...(explicitStyle ? { style: resolvedStyle } : {}),
          ...(tone !== "all" ? { tone } : {}),
          limit: 80,
          ...(input.seed !== undefined ? { sort: "random" as const, seed: input.seed } : {}),
        },
        { diversify: true },
      );
      if (semanticRes.items.length >= 3) {
        return this.selectSlidesAnchorItems(
          semanticRes.items,
          semanticRes.total,
          resolvedStyle,
          tone,
          true,
        );
      }
    }

    const poolRes = this.slidesInspiration.search(
      {
        style: resolvedStyle,
        ...(cleanQ ? { q: cleanQ } : {}),
        ...(tone !== "all" ? { tone } : {}),
        limit: 160,
        ...(input.seed !== undefined ? { sort: "random" as const, seed: input.seed } : {}),
      },
      { diversify: true },
    );
    if (poolRes.items.length >= 3) {
      return this.selectSlidesAnchorItems(
        poolRes.items,
        poolRes.total,
        resolvedStyle,
        tone,
        Boolean(cleanQ),
      );
    }
    const fallbackRes = this.slidesInspiration.search(
      {
        style: resolvedStyle,
        ...(tone !== "all" ? { tone } : {}),
        limit: 160,
      },
      { diversify: true },
    );
    return this.selectSlidesAnchorItems(fallbackRes.items, fallbackRes.total, resolvedStyle, tone);
  }
}
