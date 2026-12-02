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
  PromptGalleryCollectSource,
  PromptGalleryCollectStatus,
  PromptGalleryFacetsInput,
  PromptGalleryFacetsResponse,
  PromptGalleryItem,
  PromptGalleryListItem,
  PromptGallerySafetyResponse,
  PromptGallerySearchInput,
  PromptGallerySearchResponse,
  PromptGallerySourceInfo,
  PromptGallerySourcesResponse,
  UpdatePromptGallerySafetyInput,
  UpdatePromptGallerySourcesInput,
} from "@loom/contracts/inspiration";
import {
  isDailyReportKind,
  PROMPT_GALLERY_COLLECT_SOURCES,
  PROMPT_GALLERY_CURATED_SOURCES,
  PROMPT_GALLERY_LIVE_SOURCE,
} from "@loom/contracts/inspiration";
import {
  isCollectSource,
  isJimengDisabled,
  loadDisabledSources,
  PROMPT_GALLERY_SOURCE_LABEL,
  PromptGalleryCollector,
  saveDisabledSources,
} from "./collector.js";
import { DailyReportService } from "./daily-report/service.js";
import { THUMB_FILE_RE, thumbsDir } from "./daily-report/thumbs.js";
import { isValidReportDate } from "./daily-report/report.js";
import { createJimengService, type JimengService } from "./jimeng.js";
import { isJimengImageUrl } from "./jimeng-parser.js";
import { JimengGalleryDb, JimengThumbService, jimengThumbPath } from "./jimeng-cache.js";
import { fetchPublicResource } from "./public-fetch.js";
import { isNsfwText, loadSafety, saveSafety } from "./safety.js";
import { ensureGallerySeedFile, resolveSeedFile } from "./seed-import.js";
import {
  ASPECT_BUCKETS,
  type AspectBucket,
  classifyAspect,
  type GallerySort,
  PROMPT_GALLERY_DEFAULT_LIMIT,
  PromptGalleryStore,
  promptGalleryDbPath,
} from "./store.js";
import {
  classifyTaxonomy,
  isPurposeBucket,
  isStyleBucket,
  JIMENG_DEFAULT_SCENE,
  PURPOSE_TO_JIMENG_SCENE,
  type PurposeBucket,
  type StyleBucket,
} from "./taxonomy.js";
import { ThumbProxy } from "./thumb-proxy.js";

const ORIGINAL_IMAGE_MIMES = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/avif"];
const JIMENG_SCENE_TTL_MS = 5 * 60_000;
const ORIG_CACHE_MAX_ENTRIES = 48;
const ORIG_CACHE_MAX_BYTES = 48 * 1024 * 1024;

function sniffImageMime(buf: Buffer): string {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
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

export class LoomInspirationService {
  readonly inspirationDir: string;
  readonly store: PromptGalleryStore;
  readonly jimeng: JimengService;
  readonly jimengDb: JimengGalleryDb;
  readonly jimengThumbs: JimengThumbService;
  readonly thumbProxy: ThumbProxy;
  readonly collector: PromptGalleryCollector;
  readonly dailyReport: DailyReportService;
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
    this.thumbProxy = new ThumbProxy({
      diskCacheDir: path.join(this.inspirationDir, "thumbs", "external"),
    });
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
  }

  ensureSeeded(): void {
    if (this.#seedChecked) return;
    this.#seedChecked = true;
    const seedFile = resolveSeedFile(this.#resourcesDir);
    if (seedFile) {
      ensureGallerySeedFile(promptGalleryDbPath(this.inspirationDir), seedFile);
    }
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

  private disabledSources(): string[] {
    const out: string[] = loadDisabledSources(this.inspirationDir);
    if (isJimengDisabled(this.inspirationDir)) out.push(PROMPT_GALLERY_LIVE_SOURCE);
    return out;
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
    const feed = await this.jimeng.feed({ categoryId: scene, limit, ...(cursor ? { cursor } : {}) });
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

  private rememberOriginalImage(key: string, result: LoomInspirationImageDataResult, bytes: number): void {
    if (this.origCache.has(key)) {
      const prev = this.origCache.get(key)!;
      this.origCacheBytes -= prev.bytes;
      this.origCache.delete(key);
    }
    this.origCache.set(key, { ...result, bytes });
    this.origCacheBytes += bytes;
    while (this.origCache.size > ORIG_CACHE_MAX_ENTRIES || this.origCacheBytes > ORIG_CACHE_MAX_BYTES) {
      const oldest = this.origCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.origCacheBytes -= this.origCache.get(oldest)!.bytes;
      this.origCache.delete(oldest);
    }
  }

  async searchGallery(input: PromptGallerySearchInput): Promise<PromptGallerySearchResponse> {
    this.ensureSeeded();
    const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? PROMPT_GALLERY_DEFAULT_LIMIT)));
    const q = input.q?.trim() ? input.q.trim().slice(0, 500) : undefined;
    const purpose = input.purpose?.trim() || undefined;
    if (purpose && !isPurposeBucket(purpose)) throw new Error(`invalid purpose: ${purpose}`);
    const styles = parseStyleList(input.style);
    const aspect = input.aspect?.trim() || undefined;
    if (aspect && !(ASPECT_BUCKETS as readonly string[]).includes(aspect)) {
      throw new Error(`invalid aspect: ${aspect}`);
    }
    const sort = input.sort === "random" ? ("random" as GallerySort) : ("latest" as GallerySort);
    const ex = this.disabledSources();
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
      sort,
      ...(typeof input.seed === "number" && Number.isInteger(input.seed) ? { seed: input.seed } : {}),
      ...(input.cursor ? { cursor: input.cursor } : {}),
      ...(ex.length ? { excludeSources: ex } : {}),
      safety,
    });
    if ("error" in r) throw new Error("invalid cursor");

    const jimengOn = !isJimengDisabled(this.inspirationDir);
    if (q || !jimengOn || input.source === "jimeng") {
      if (input.source === "jimeng" && jimengOn && !q) {
        const scene = (purpose && PURPOSE_TO_JIMENG_SCENE[purpose as PurposeBucket]) || JIMENG_DEFAULT_SCENE;
        // Prefer persisted local SQLite Jimeng corpus (instant pagination across thousands of cached works).
        if (r.items.length > 0 || input.cursor) {
          if (!input.cursor) {
            this.triggerJimengBackgroundRefresh(scene, Math.min(40, limit));
          }
          return r;
        }
        try {
          const { feed, items: mapped } = await this.liveJimeng(scene, Math.min(40, limit), input.cursor);
          let items = filterJimengSafety(mapped, safety);
          if (purpose) items = items.filter((x) => x.purpose === purpose);
          if (styles?.length) items = items.filter((x) => x.style && styles.includes(x.style as StyleBucket));
          if (aspect) items = items.filter((x) => classifyAspect(x.aspect) === aspect);
          return { items: items.slice(0, limit), nextCursor: feed.nextCursor };
        } catch {
          return r;
        }
      }
      return r;
    }

    // Default mixed gallery: return local SQLite rows immediately (which already include
    // persisted Jimeng rows) and refresh Jimeng in the background so filters/tabs stay snappy.
    if (!input.cursor && !input.source) {
      const scene = (purpose && PURPOSE_TO_JIMENG_SCENE[purpose as PurposeBucket]) || JIMENG_DEFAULT_SCENE;
      this.triggerJimengBackgroundRefresh(scene, Math.min(40, Math.ceil(limit / 2)));
    }
    return r;
  }

  getGalleryItem(id: string): PromptGalleryItem | null {
    this.ensureSeeded();
    return this.store.item(id);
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
    const ex = this.disabledSources();
    const safety = loadSafety(this.inspirationDir);
    return this.store.facets({
      ...(input.source ? { source: input.source } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.tag ? { tag: input.tag } : {}),
      ...(input.q?.trim() ? { q: input.q.trim() } : {}),
      ...(purpose ? { purpose: purpose as PurposeBucket } : {}),
      ...(styles ? { styles } : {}),
      ...(aspect ? { aspect: aspect as AspectBucket } : {}),
      ...(ex.length ? { excludeSources: ex } : {}),
      safety,
    });
  }

  getGallerySources(): PromptGallerySourcesResponse {
    this.ensureSeeded();
    const disabled = new Set(loadDisabledSources(this.inspirationDir));
    const stats = this.store.sourceStats();
    const collectSources: PromptGallerySourceInfo[] = PROMPT_GALLERY_COLLECT_SOURCES.map((source) => ({
      source,
      label: PROMPT_GALLERY_SOURCE_LABEL[source],
      enabled: !disabled.has(source),
      count: stats[source]?.count ?? 0,
      lastCollectedAt: stats[source]?.lastCollectedAt ?? null,
    }));
    const curatedSourceLabels: Record<(typeof PROMPT_GALLERY_CURATED_SOURCES)[number], string> = {
      "east-asian-graphics-archive": "东亚平面档案",
    };
    const extraSources: PromptGallerySourceInfo[] = PROMPT_GALLERY_CURATED_SOURCES.filter(
      (src) => (stats[src]?.count ?? 0) > 0,
    ).map((src) => ({
      source: src,
      label: curatedSourceLabels[src],
      enabled: true,
      count: stats[src]?.count ?? 0,
      lastCollectedAt: stats[src]?.lastCollectedAt ?? null,
    }));
    const jimeng: PromptGallerySourceInfo = {
      source: PROMPT_GALLERY_LIVE_SOURCE,
      label: "即梦",
      enabled: !isJimengDisabled(this.inspirationDir),
      live: true,
      count: stats[PROMPT_GALLERY_LIVE_SOURCE]?.count ?? 0,
      lastCollectedAt: stats[PROMPT_GALLERY_LIVE_SOURCE]?.lastCollectedAt ?? null,
    };
    return { sources: [...collectSources, ...extraSources, jimeng] };
  }

  setGallerySources(input: UpdatePromptGallerySourcesInput): PromptGallerySourcesResponse {
    const disabled = new Set<PromptGalleryCollectSource>(loadDisabledSources(this.inspirationDir));
    let jimengDisabled = isJimengDisabled(this.inspirationDir);
    for (const [key, enabled] of Object.entries(input.sources)) {
      if (typeof enabled !== "boolean") continue;
      if (key === PROMPT_GALLERY_LIVE_SOURCE) {
        jimengDisabled = !enabled;
      } else if (isCollectSource(key)) {
        if (enabled) disabled.delete(key);
        else disabled.add(key);
      }
    }
    saveDisabledSources(this.inspirationDir, [...disabled], jimengDisabled);
    return this.getGallerySources();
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

  getSafety(): PromptGallerySafetyResponse {
    return loadSafety(this.inspirationDir);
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
      showSensitive: input.showSensitive === undefined ? cur.showSensitive : Boolean(input.showSensitive),
      hidden,
    });
  }

  getJimengDetail(id: string, itemType = 9): Promise<InspirationDetail> {
    return this.jimeng.detail(id, itemType);
  }

  async getOriginalImageBuffer(
    input: LoomInspirationFetchImageInput & { readonly fallbackUrl?: string | undefined },
  ): Promise<{ body: Buffer; contentType: string }> {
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

  async fetchOriginalImage(input: LoomInspirationFetchImageInput): Promise<LoomInspirationImageDataResult> {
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
          const out = { base64: cachedThumb.body.toString("base64"), contentType: cachedThumb.contentType };
          this.rememberOriginalImage(cacheKey, out, cachedThumb.body.byteLength);
          return out;
        }
      }
      const res = await this.jimeng.image(input.itemId, input.itemType ?? 9, input.index ?? 0);
      const out = { base64: res.body.toString("base64"), contentType: res.contentType };
      this.rememberOriginalImage(cacheKey, out, res.body.byteLength);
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

  getDailyReport(input: DailyReportGetInput): DailyReportGetResult {
    const kind = input.kind && isDailyReportKind(input.kind) ? input.kind : undefined;
    const date = input.date?.trim() || undefined;
    if (date && !isValidReportDate(date)) throw new Error(`invalid date: ${date}`);
    const report = date
      ? this.dailyReport.readReport(date, kind, input.version)
      : this.dailyReport.latestReport(kind);
    const latest = this.dailyReport.listReports(1, kind)[0]?.date;
    return { report, ...(latest ? { latest } : {}) };
  }

  listDailyReports(input: DailyReportListInput): DailyReportListResult {
    const kind = input.kind && isDailyReportKind(input.kind) ? input.kind : undefined;
    const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 30)));
    return { items: this.dailyReport.listReports(limit, kind) };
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

  updateDailyReportSettings(input: DailyReportUpdateSettingsInput): DailyReportSettings | DailyReportKindSettings {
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

  getNativeAiDigest(date?: string): NativeAiDailyDigestResponse {
    return this.dailyReport.getNativeAiDigest(date);
  }

  refreshNativeAiDigest(date?: string): Promise<NativeAiDailyDigestResponse> {
    return this.dailyReport.refreshNativeAiDigest(date);
  }
}
