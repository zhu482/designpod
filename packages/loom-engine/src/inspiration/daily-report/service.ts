import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DAILY_REPORT_KINDS,
  type DailyReport,
  type DailyReportDeleteResult,
  type DailyReportJobStatus,
  type DailyReportKind,
  type DailyReportKindSettings,
  type DailyReportListEntry,
  type DailyReportSettings,
  type DailyReportSourcesResponse,
  type NativeAiDailyDigestResponse,
  type NewsFeedItem,
  type NewsFeedQueryInput,
  type NewsFeedResponse,
  type NewsFeedSourceStat,
  type ReportItem,
} from "@designpod/canvas-contracts/inspiration";
import {
  isLoomZhLocale,
  type LoomLocale,
  pickLoomText,
  resolveLoomLocale,
} from "../../locale-utils.js";
import { fetchAllSources } from "./fetcher.js";
import { NativeAiDigestManager } from "./native-ai-digest.js";
import {
  canonicalizeUrl,
  DESIGN_RECENT_WINDOW_HOURS,
  filterRecentItems,
  isLowQualityTitle,
  isReleaseNoteTitle,
  normalizeTitleKey,
  RECENT_WINDOW_HOURS,
  type SelectionStats,
  selectTopItems,
  tagDesignAiCrossover,
} from "./pipeline.js";
import { assembleReport, isValidReportDate, localizeDailyReport, todayInShanghai } from "./report.js";
import {
  applySourceConfig,
  describeSourcesForKind,
  disabledIdsForKind,
  getDailyReportSettings,
  isDailyReportKindEnabled,
  loadSourceConfig,
  overridesFromSourcesMap,
  setDailyReportEnabled,
  setDailyReportKindEnabled,
  setDisabledForKind,
} from "./source-config.js";
import {
  AI_SELECT_LIMIT,
  DAILY_REPORT_TIMEZONE,
  dailyReportSources,
  DESIGN_SELECT_LIMIT,
} from "./sources.js";
import { attachThumbnails, type ThumbDeps, thumbsDir } from "./thumbs.js";
import {
  isChineseText,
  TRANSLATE_KEY_ENV,
  translateReportEditorial,
  translateReportItems,
} from "./translate.js";
import type { SourceFetchResult } from "./types.js";

export const LEGACY_VERSION_ID = "legacy";
export const VERSION_ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

export function isValidVersionId(id: unknown): id is string {
  return typeof id === "string" && (id === LEGACY_VERSION_ID || VERSION_ID_RE.test(id));
}

export function versionIdFromMs(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, "-");
}

export function versionIdToIso(id: string): string {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(id);
  return m ? `${m[1]}:${m[2]}:${m[3]}.${m[4]}Z` : "";
}

const THUMB_REF_RE =
  /loom-file:\/\/daily-report-thumb\/([0-9a-f]{40}\.(?:jpg|jpeg|png|webp|gif|avif))/g;

export function thumbRefs(report: DailyReport): Set<string> {
  const out = new Set<string>();
  for (const m of JSON.stringify(report).matchAll(THUMB_REF_RE)) out.add(m[1]!);
  return out;
}

export class DailyReportBusyError extends Error {
  constructor(date: string, kind?: DailyReportKind) {
    super(
      `a ${kind ?? "combined"} daily report for ${date} is being generated; retry when the job finishes`,
    );
    this.name = "DailyReportBusyError";
  }
}

export class DailyReportDisabledError extends Error {
  readonly reason = "disabled" as const;
  readonly kind: DailyReportKind | undefined;
  constructor(kind?: DailyReportKind) {
    super(kind ? `${kind} daily report is disabled` : "daily report is disabled");
    this.kind = kind;
    this.name = "DailyReportDisabledError";
  }
}

interface StoredVersion {
  id: string;
  generatedAt: string;
  file: string;
  report: DailyReport;
}

export interface DailyReportServiceDeps {
  reportDir: string;
  llmPrompt?: ((prompt: string) => Promise<string>) | null;
  fetchSources?: typeof fetchAllSources;
  now?: () => number;
  translateKey?: string | null;
  translateFetch?: typeof fetch;
  thumbnails?: ThumbDeps | false;
}

interface Job {
  jobId: string;
  kind?: DailyReportKind;
  date: string;
  status: "running" | "succeeded" | "failed";
  report?: DailyReport;
  error?: string;
}

export interface GenerateOptions {
  kind?: DailyReportKind;
  date?: string;
  force?: boolean;
  locale?: string | null;
}

export interface LoomDailyReportLogFields {
  readonly [key: string]: unknown;
}

/** Host log sink. OpenBot installs a redacting logger; other hosts can leave the console default. */
export interface LoomDailyReportLogger {
  warn(message: string, fields?: LoomDailyReportLogFields): void;
}

const consoleDailyReportLogger: LoomDailyReportLogger = {
  warn(message, fields) {
    if (fields) console.warn(message, fields);
    else console.warn(message);
  },
};

let dailyReportLogger: LoomDailyReportLogger = consoleDailyReportLogger;

export function setDailyReportLogger(logger: LoomDailyReportLogger): void {
  dailyReportLogger = logger;
}

const SCHEDULE_HOUR_SHANGHAI = 6;
const DEFAULT_STARTUP_DELAY_MS = 10_000;
const DEFAULT_SCHEDULE_POLL_MS = 15 * 60_000;
const SCHEDULE_RETRY_COOLDOWN_MS = 30 * 60_000;
const NEWS_FEED_STALE_MS = 30 * 60_000;
const NEWS_FEED_MAX_ITEMS_DESIGN = 400;
const NEWS_FEED_MAX_ITEMS_AI = 250;
const NEWS_FEED_DESIGN_RETENTION_MS = 30 * 24 * 3600_000; // Keep up to 30 days of design articles
const NEWS_FEED_AI_RETENTION_MS = 14 * 24 * 3600_000; // Keep up to 14 days of AI articles

interface StoredNewsFeedFile {
  updatedAt: string;
  items: NewsFeedItem[];
  sourceStatus: Record<string, { ok: boolean; error?: string }>;
}

function normalizeNewsUrl(url: string | undefined): string {
  if (!url) return "";
  return canonicalizeUrl(url).toLowerCase();
}

const AGGREGATOR_WRAPPER_HOSTS = new Set(["heydesigner.com", "sidebar.io", "muz.li"]);

function newsItemRichnessScore(item: NewsFeedItem): number {
  let score = 0;
  if (item.thumbnail) score += 20;
  if (item.translated || item.titleZh) score += 10;
  score += Math.min(20, Math.floor((item.summaryZh || item.summary || "").length / 20));
  try {
    const host = new URL(item.url).hostname.toLowerCase().replace(/^www\./, "");
    if (!AGGREGATOR_WRAPPER_HOSTS.has(host)) score += 8;
  } catch {
    // ignore malformed url
  }
  return score;
}

function mergeDuplicateNewsItems(a: NewsFeedItem, b: NewsFeedItem): NewsFeedItem {
  const scoreA = newsItemRichnessScore(a);
  const scoreB = newsItemRichnessScore(b);
  const primary =
    scoreA > scoreB ||
    (scoreA === scoreB && (a.publishedAt || a.fetchedAt) >= (b.publishedAt || b.fetchedAt))
      ? a
      : b;
  const secondary = primary === a ? b : a;
  return {
    ...primary,
    ...(primary.titleZh ? {} : secondary.titleZh ? { titleZh: secondary.titleZh } : {}),
    ...(primary.titleEn ? {} : secondary.titleEn ? { titleEn: secondary.titleEn } : {}),
    ...(primary.summary ? {} : secondary.summary ? { summary: secondary.summary } : {}),
    ...(primary.summaryZh ? {} : secondary.summaryZh ? { summaryZh: secondary.summaryZh } : {}),
    ...(primary.summaryEn ? {} : secondary.summaryEn ? { summaryEn: secondary.summaryEn } : {}),
    ...(primary.thumbnail ? {} : secondary.thumbnail ? { thumbnail: secondary.thumbnail } : {}),
    ...(primary.kicker ? {} : secondary.kicker ? { kicker: secondary.kicker } : {}),
    ...(primary.translated || secondary.translated ? { translated: true } : {}),
    publishedAt:
      Math.max(primary.publishedAt || 0, secondary.publishedAt || 0) || primary.publishedAt,
  };
}

function dedupeNewsFeedItems(items: readonly NewsFeedItem[]): NewsFeedItem[] {
  const out: NewsFeedItem[] = [];
  const byId = new Map<string, number>();
  const byUrl = new Map<string, number>();
  const byTitle = new Map<string, number>();

  for (const item of items) {
    const idKey = item.id ? `${item.category}:${item.id}` : "";
    const urlKey = normalizeNewsUrl(item.url);
    const titleNorm = normalizeTitleKey(item.title || item.titleZh || item.titleEn || "");
    const titleKey = titleNorm.length >= 8 ? `${item.category}:${titleNorm}` : "";

    let existingIdx: number | undefined;
    if (idKey && byId.has(idKey)) existingIdx = byId.get(idKey);
    if (existingIdx === undefined && urlKey && byUrl.has(urlKey)) existingIdx = byUrl.get(urlKey);
    if (existingIdx === undefined && titleKey && byTitle.has(titleKey))
      existingIdx = byTitle.get(titleKey);

    if (existingIdx !== undefined) {
      const merged = mergeDuplicateNewsItems(out[existingIdx]!, item);
      out[existingIdx] = merged;
      if (idKey) byId.set(idKey, existingIdx);
      if (urlKey) byUrl.set(urlKey, existingIdx);
      if (titleKey) byTitle.set(titleKey, existingIdx);
      const mergedUrlKey = normalizeNewsUrl(merged.url);
      if (mergedUrlKey) byUrl.set(mergedUrlKey, existingIdx);
    } else {
      const idx = out.length;
      out.push(item);
      if (idKey) byId.set(idKey, idx);
      if (urlKey) byUrl.set(urlKey, idx);
      if (titleKey) byTitle.set(titleKey, idx);
    }
  }

  return out;
}

function cleanNewsExcerpt(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 420);
}

const HAN_CHAR_RE = /[\u4e00-\u9fff]/;

function localizeKickerEn(kicker: string | undefined): string | undefined {
  if (kicker === "行业") return "AI";
  if (kicker === "设计") return "Design";
  if (kicker === "资讯") return "News";
  return kicker;
}

function isCjkNewsTitle(item: NewsFeedItem): boolean {
  return isChineseText(item.title) || (item.lang === "zh" && HAN_CHAR_RE.test(item.title));
}

function localizeListHeadlineEn(headline: string, headlineEn?: string): string {
  if (headline === "今日暂无可摘录的资讯") return "No articles to highlight today";
  if (headlineEn && !isChineseText(headlineEn)) return headlineEn;
  return headline;
}

export class DailyReportService {
  private readonly dir: string;
  private readonly cacheDir: string;
  private readonly nativeAiDigest: NativeAiDigestManager;
  private readonly jobs = new Map<string, Job>();
  private readonly inflight = new Map<string, Promise<DailyReport>>();
  private newsFeedInflight = new Map<string, Promise<void>>();
  private newsFeedFileCache: { mtimeMs: number; size: number; data: StoredNewsFeedFile } | null =
    null;
  private reportOverlayCache: {
    at: number;
    locale: LoomLocale;
    value: { byUrl: Map<string, ReportItem>; fallbackItems: NewsFeedItem[] };
  } | null = null;
  private llmPromptRunner: ((prompt: string) => Promise<string>) | null | undefined;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;
  private scheduledInflight: Promise<void> | null = null;
  private lastScheduledAttemptMs = 0;

  constructor(private readonly deps: DailyReportServiceDeps) {
    this.dir = deps.reportDir;
    this.cacheDir = path.join(this.dir, "cache");
    this.nativeAiDigest = new NativeAiDigestManager(this.dir, this.cacheDir);
    this.llmPromptRunner = deps.llmPrompt;
  }

  setLlmPrompt(runner: ((prompt: string) => Promise<string>) | null): void {
    this.llmPromptRunner = runner;
  }

  thumbsDir(): string {
    return thumbsDir(this.dir);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  kindDir(kind?: DailyReportKind): string {
    return kind ? path.join(this.dir, kind) : this.dir;
  }

  reportPath(date: string, kind?: DailyReportKind): string {
    return path.join(this.kindDir(kind), `${date}.json`);
  }

  issueDir(date: string, kind?: DailyReportKind): string {
    return path.join(this.kindDir(kind), date);
  }

  private versionPath(date: string, version: string, kind?: DailyReportKind): string {
    return version === LEGACY_VERSION_ID
      ? this.reportPath(date, kind)
      : path.join(this.issueDir(date, kind), `${version}.json`);
  }

  private readJson(file: string): DailyReport | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      return parsed && typeof parsed === "object" ? (parsed as DailyReport) : null;
    } catch {
      return null;
    }
  }

  listVersions(date: string, kind?: DailyReportKind): StoredVersion[] {
    if (!isValidReportDate(date)) return [];
    const out: StoredVersion[] = [];
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.issueDir(date, kind));
    } catch {
      names = [];
    }
    for (const name of names) {
      const id = name.endsWith(".json") ? name.slice(0, -5) : "";
      if (!VERSION_ID_RE.test(id)) continue;
      const file = path.join(this.issueDir(date, kind), name);
      const report = this.readJson(file);
      if (!report) continue;
      out.push({ id, generatedAt: versionIdToIso(id), file, report: { ...report, version: id } });
    }
    const legacyFile = this.reportPath(date, kind);
    const legacy = fs.existsSync(legacyFile) ? this.readJson(legacyFile) : null;
    if (legacy) {
      let generatedAt = legacy.meta?.generatedAt ?? "";
      if (!generatedAt || !Number.isFinite(Date.parse(generatedAt))) {
        try {
          generatedAt = fs.statSync(legacyFile).mtime.toISOString();
        } catch {
          generatedAt = "";
        }
      }
      out.push({
        id: LEGACY_VERSION_ID,
        generatedAt,
        file: legacyFile,
        report: { ...legacy, version: LEGACY_VERSION_ID },
      });
    }
    return out.sort((a, b) =>
      a.generatedAt < b.generatedAt ? 1 : a.generatedAt > b.generatedAt ? -1 : 0,
    );
  }

  readReport(
    date: string,
    kind?: DailyReportKind,
    version?: string,
    locale?: string | null,
  ): DailyReport | null {
    const versions = this.listVersions(date, kind);
    const report = !version
      ? (versions[0]?.report ?? null)
      : (versions.find((v) => v.id === version)?.report ?? null);
    return report ? localizeDailyReport(report, locale) : null;
  }

  latestReport(kind?: DailyReportKind, locale?: string | null): DailyReport | null {
    const latest = this.listReports(1, kind)[0];
    return latest ? this.readReport(latest.date, kind ?? latest.kind, undefined, locale) : null;
  }

  private seenItemIdsBefore(date: string, kind?: DailyReportKind): Set<string> {
    const seen = new Set<string>();
    const scopes: Array<DailyReportKind | undefined> = kind ? [kind] : ["ai", "design", undefined];
    for (const scope of scopes) {
      for (const d of this.storedDates(scope)) {
        if (d >= date) continue;
        for (const v of this.listVersions(d, scope)) {
          const r = v.report;
          for (const item of [
            ...(r.highlights ?? []),
            ...(r.sections ?? []).flatMap((s) => s.items ?? []),
            ...(r.worthALook ?? []),
          ]) {
            if (item?.id) seen.add(item.id);
          }
        }
      }
    }
    return seen;
  }

  private storedDates(kind?: DailyReportKind): string[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.kindDir(kind));
    } catch {
      return [];
    }
    const dates = new Set<string>();
    for (const name of names) {
      const m = /^(\d{4}-\d{2}-\d{2})(\.json)?$/.exec(name);
      if (m && isValidReportDate(m[1]!)) dates.add(m[1]!);
    }
    return [...dates].sort().reverse();
  }

  private listReportsForScope(
    limit: number,
    kind?: DailyReportKind,
    locale?: string | null,
  ): DailyReportListEntry[] {
    const out: DailyReportListEntry[] = [];
    const isZh = isLoomZhLocale(locale);
    const sourceCfg = loadSourceConfig(this.dir);
    for (const date of this.storedDates(kind)) {
      if (out.length >= Math.max(1, limit)) break;
      const versions = this.listVersions(date, kind);
      const report = versions[0]?.report;
      if (!report) continue;
      const effectiveKind = kind ?? report.kind;
      const entry: DailyReportListEntry = {
        ...(effectiveKind ? { kind: effectiveKind } : {}),
        date: report.date,
        issue: report.issue,
        headline: isZh ? report.headline : localizeListHeadlineEn(report.headline, report.headlineEn),
        ...(report.headlineEn ? { headlineEn: report.headlineEn } : {}),
        itemCount:
          report.sections.reduce((n, s) => n + s.items.length, 0) + report.highlights.length,
        degraded: report.meta?.degraded === true,
        versions: versions.map((v) => ({
          id: v.id,
          generatedAt: v.generatedAt,
          headline: isZh
            ? v.report.headline
            : localizeListHeadlineEn(v.report.headline, v.report.headlineEn),
          ...(v.report.headlineEn ? { headlineEn: v.report.headlineEn } : {}),
        })),
        ...(effectiveKind ? { sourcesDisabled: disabledIdsForKind(sourceCfg, effectiveKind) } : {}),
      };
      out.push(entry);
    }
    return out;
  }

  listReports(
    limit = 30,
    kind?: DailyReportKind,
    locale?: string | null,
  ): DailyReportListEntry[] {
    const cap = Math.max(1, limit);
    if (kind) return this.listReportsForScope(cap, kind, locale);
    const kindOrder: Record<string, number> = { "": 0, design: 1, ai: 2 };
    const merged: DailyReportListEntry[] = [
      ...this.listReportsForScope(cap, undefined, locale),
      ...DAILY_REPORT_KINDS.flatMap((k) => this.listReportsForScope(cap, k, locale)),
    ];
    merged.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (kindOrder[a.kind ?? ""] ?? 2) - (kindOrder[b.kind ?? ""] ?? 2);
    });
    const combinedDates = new Set(merged.filter((e) => !e.kind).map((e) => e.date));
    const deduped = merged.filter((e) => !e.kind || !combinedDates.has(e.date));
    return deduped.slice(0, cap);
  }

  isGenerating(date: string, kind?: DailyReportKind): boolean {
    return this.inflight.has(`${kind ?? "combined"}:${date}`);
  }

  deleteReport(options: {
    date: string;
    kind?: DailyReportKind;
    version?: string;
  }): DailyReportDeleteResult | null {
    const { date, kind, version } = options;
    if (!isValidReportDate(date)) return null;
    if (version !== undefined && !isValidVersionId(version)) return null;
    if (this.isGenerating(date, kind)) throw new DailyReportBusyError(date, kind);
    const versions = this.listVersions(date, kind);
    const targets = version ? versions.filter((v) => v.id === version) : versions;
    if (targets.length === 0) return null;

    const rel = (file: string) => path.relative(this.dir, file).split(path.sep).join("/");
    const candidateThumbs = new Set<string>();
    const reports: string[] = [];
    for (const t of targets) {
      for (const name of thumbRefs(t.report)) candidateThumbs.add(name);
      fs.rmSync(t.file, { force: true });
      reports.push(rel(t.file));
    }
    this.reportOverlayCache = null;
    try {
      const dirPath = this.issueDir(date, kind);
      if (fs.existsSync(dirPath) && fs.readdirSync(dirPath).length === 0) fs.rmdirSync(dirPath);
    } catch {
      // best-effort
    }

    const remaining = this.allThumbRefs();
    const thumbs: string[] = [];
    const tdir = thumbsDir(this.dir);
    for (const name of candidateThumbs) {
      if (remaining.has(name)) continue;
      const file = path.join(tdir, name);
      if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
        thumbs.push(rel(file));
      }
    }
    if (!version || versions.length === targets.length) {
      const diag = path.join(tdir, `_report-${kind ?? "combined"}-${date}.json`);
      if (fs.existsSync(diag)) {
        fs.rmSync(diag, { force: true });
        thumbs.push(rel(diag));
      }
    }
    return { deleted: { reports, thumbs } };
  }

  private allThumbRefs(): Set<string> {
    const refs = new Set<string>();
    for (const kind of [undefined, ...DAILY_REPORT_KINDS] as Array<DailyReportKind | undefined>) {
      for (const date of this.storedDates(kind)) {
        for (const v of this.listVersions(date, kind)) {
          for (const name of thumbRefs(v.report)) refs.add(name);
        }
      }
    }
    return refs;
  }

  getSettings(): DailyReportSettings {
    return getDailyReportSettings(this.dir);
  }

  setSettings(enabled: boolean): DailyReportSettings {
    return setDailyReportEnabled(this.dir, enabled);
  }

  setKindSettings(kind: DailyReportKind, enabled: boolean): DailyReportKindSettings {
    return setDailyReportKindEnabled(this.dir, kind, enabled);
  }

  isEnabled(kind?: DailyReportKind): boolean {
    if (kind) return isDailyReportKindEnabled(this.dir, kind);
    return DAILY_REPORT_KINDS.some((k) => isDailyReportKindEnabled(this.dir, k));
  }

  enabledKinds(): DailyReportKind[] {
    return DAILY_REPORT_KINDS.filter((k) => isDailyReportKindEnabled(this.dir, k));
  }

  listSources(kind: DailyReportKind): DailyReportSourcesResponse {
    return describeSourcesForKind(this.dir, kind, process.env, this.now());
  }

  updateSources(
    kind: DailyReportKind,
    options: {
      disabled?: readonly string[];
      optedIn?: readonly string[];
      sourcesMap?: Readonly<Record<string, boolean>>;
    },
  ): { ok: true; response: DailyReportSourcesResponse } | { ok: false; message: string } {
    let disabled: readonly string[];
    let optedIn: readonly string[] | undefined;
    if (options.disabled !== undefined) {
      disabled = options.disabled;
      optedIn = options.optedIn;
    } else if (options.sourcesMap) {
      const config = loadSourceConfig(this.dir);
      const mapped = overridesFromSourcesMap(
        kind,
        options.sourcesMap,
        config,
        process.env,
        this.now(),
      );
      if (!mapped.ok) return { ok: false, message: mapped.message };
      disabled = mapped.disabled;
      optedIn = mapped.optedIn;
    } else {
      return { ok: false, message: "disabled[] or sources{} is required" };
    }
    const result = setDisabledForKind(this.dir, kind, disabled, process.env, this.now(), optedIn);
    if (!result.ok) return { ok: false, message: result.message };
    return { ok: true, response: result.response };
  }

  private newVersionId(date: string, kind?: DailyReportKind): string {
    let at = this.now();
    for (;;) {
      const id = versionIdFromMs(at);
      if (!fs.existsSync(this.versionPath(date, id, kind))) return id;
      at += 1;
    }
  }

  private nextIssueNumber(kind?: DailyReportKind): number {
    return this.listReports(500, kind).length + 1;
  }

  private resolveDate(date?: string): string {
    return date && isValidReportDate(date) ? date : todayInShanghai(new Date(this.now()));
  }

  async generate(options: GenerateOptions = {}): Promise<DailyReport> {
    if (!this.isEnabled(options.kind)) throw new DailyReportDisabledError(options.kind);
    const date = this.resolveDate(options.date);
    const kind = options.kind;
    const locale = options.locale;
    const existing = this.readReport(date, kind);
    if (existing && !options.force) return localizeDailyReport(existing, locale);

    const key = `${kind ?? "combined"}:${date}`;
    const running = this.inflight.get(key);
    if (running) return running.then((r) => localizeDailyReport(r, locale));

    const promise = this.generateNow(date, existing, kind, locale).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  private async generateNow(
    date: string,
    existing: DailyReport | null,
    kind?: DailyReportKind,
    locale?: string | null,
  ): Promise<DailyReport> {
    const config = loadSourceConfig(this.dir);
    const sources = applySourceConfig(dailyReportSources(process.env, this.now()), config, kind);
    const fetcher = this.deps.fetchSources ?? fetchAllSources;
    const results: SourceFetchResult[] = (
      await fetcher(sources, {
        cacheDir: this.cacheDir,
        concurrency: 6,
      })
    ).filter((r) => !kind || r.def.category === kind);
    const okItems = results
      .filter((r) => r.ok)
      .flatMap((r) => r.items)
      .filter((item) => !kind || item.category === kind)
      .filter((item) => !isReleaseNoteTitle(item.title) && !isLowQualityTitle(item.title))
      .map((item) => tagDesignAiCrossover(item));
    const recentItems = filterRecentItems(okItems, {
      date,
      now: this.now(),
      hours: kind === "design" ? DESIGN_RECENT_WINDOW_HOURS : RECENT_WINDOW_HOURS,
    });
    const seenIds = this.seenItemIdsBefore(date, kind);
    const freshItems = seenIds.size ? recentItems.filter((i) => !seenIds.has(i.id)) : recentItems;
    const repeatDropped = recentItems.length - freshItems.length;

    if (okItems.length === 0) {
      const failures = results.map((r) => `${r.def.id}: ${r.error ?? "empty"}`).join("; ");
      if (existing) {
        throw new Error(`all daily-report sources failed; kept stored issue (${failures})`);
      }
      throw new Error(`all daily-report sources failed (${failures})`);
    }

    const weightBySource = Object.fromEntries(sources.map((s) => [s.id, s.weight]));
    const stats = {} as SelectionStats;
    const isDesignReport = kind === "design";
    const limit = isDesignReport
      ? 28
      : kind === "ai"
        ? AI_SELECT_LIMIT
        : Math.max(DESIGN_SELECT_LIMIT, AI_SELECT_LIMIT) + 8;
    const capBySource = isDesignReport
      ? Object.fromEntries(sources.map((s) => [s.id, Math.min(2, s.dailyCap ?? 2)]))
      : Object.fromEntries(sources.map((s) => [s.id, s.dailyCap]));
    const items = selectTopItems(freshItems, {
      now: this.now(),
      weightBySource,
      capBySource,
      ...(isDesignReport ? { perSourceCap: 2, mode: "design" as const } : {}),
      classBySource: Object.fromEntries(sources.map((s) => [s.id, s.sourceClass])),
      limit,
      stats,
    });

    const llm = this.llmPromptRunner ?? null;
    let report = await assembleReport({
      date,
      items,
      fetchResults: results,
      sources,
      repeatDropped,
      issueNumber: existing?.issue ?? this.nextIssueNumber(kind),
      now: this.now(),
      llm,
      ...(kind ? { kind } : {}),
      ...(locale !== undefined ? { locale } : {}),
    });

    if (stats.aiCount > 0 && report.meta) {
      report = { ...report, meta: { ...report.meta, selection: stats } };
    }

    report = await this.translate(report, llm);
    report = await this.thumbnails(report, items, date, kind);

    const version = this.newVersionId(date, kind);
    fs.mkdirSync(this.issueDir(date, kind), { recursive: true });
    const { version: _drop, ...body } = report;
    fs.writeFileSync(
      this.versionPath(date, version, kind),
      `${JSON.stringify(body, null, 2)}\n`,
      "utf8",
    );
    return { ...report, version };
  }

  private async thumbnails(
    report: DailyReport,
    items: Array<{ id: string; image?: string; source: string }>,
    date: string,
    kind?: DailyReportKind,
  ): Promise<DailyReport> {
    if (this.deps.thumbnails === false) return report;
    try {
      const imageById = new Map(items.map((i) => [i.id, i.image]));
      const { report: next, results } = await attachThumbnails(
        report,
        imageById,
        this.dir,
        this.deps.thumbnails ?? {},
      );
      try {
        const sourceById = new Map(items.map((i) => [i.id, i.source]));
        const entries = [...results.entries()].map(([id, r]) => ({
          id,
          source: sourceById.get(id) ?? null,
          origin: r.origin ?? null,
          rssImage: Boolean(imageById.get(id)),
        }));
        const dir = thumbsDir(this.dir);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, `_report-${kind ?? "combined"}-${date}.json`),
          `${JSON.stringify(entries, null, 2)}\n`,
          "utf8",
        );
      } catch {
        // best-effort
      }
      return next;
    } catch {
      return report;
    }
  }

  private async translate(
    report: DailyReport,
    llm?: ((prompt: string) => Promise<string>) | null,
  ): Promise<DailyReport> {
    const apiKey =
      this.deps.translateKey !== undefined
        ? this.deps.translateKey
        : process.env[TRANSLATE_KEY_ENV]?.trim() || null;
    try {
      const opts = {
        apiKey,
        ...(this.deps.translateFetch ? { fetchImpl: this.deps.translateFetch } : {}),
        promptRunner: llm ?? null,
        onlyZh: true,
      };
      const sectionLists = report.sections.map((s) => s.items);
      const { lists } = await translateReportItems(
        [report.highlights, report.worthALook ?? [], ...sectionLists],
        opts,
      );
      const [highlights = [], worth = [], ...secs] = lists;
      const withItems: DailyReport = {
        ...report,
        highlights,
        ...(report.worthALook ? { worthALook: worth } : {}),
        sections: report.sections.map((s, i) => ({ ...s, items: secs[i] ?? s.items })),
      };
      return await translateReportEditorial(withItems, opts);
    } catch {
      return report;
    }
  }

  enqueue(options: GenerateOptions = {}): DailyReportJobStatus {
    if (!this.isEnabled(options.kind)) throw new DailyReportDisabledError(options.kind);
    const date = this.resolveDate(options.date);
    const kind = options.kind;
    const job: Job = {
      jobId: `drj-${randomUUID()}`,
      ...(kind ? { kind } : {}),
      date,
      status: "running",
    };
    this.jobs.set(job.jobId, job);
    // Keep at most 40 recent completed jobs in memory to prevent unbounded growth.
    if (this.jobs.size > 40) {
      for (const [id, entry] of this.jobs.entries()) {
        if (this.jobs.size <= 40) break;
        if (entry.status !== "running" && id !== job.jobId) {
          this.jobs.delete(id);
        }
      }
    }
    this.generate({
      ...(kind ? { kind } : {}),
      date,
      force: options.force === true,
      ...(options.locale !== undefined ? { locale: options.locale } : {}),
    })
      .then((report) => {
        job.status = "succeeded";
        job.report = report;
      })
      .catch((error) => {
        job.status = "failed";
        job.error = error instanceof Error ? error.message : String(error);
      });
    return this.jobStatus(job.jobId)!;
  }

  jobStatus(jobId: string): DailyReportJobStatus | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    return {
      jobId: job.jobId,
      ...(job.kind ? { kind: job.kind } : {}),
      date: job.date,
      status: job.status,
      ...(job.report?.version ? { version: job.report.version } : {}),
      ...(job.report ? { report: job.report } : {}),
      ...(job.error ? { error: job.error } : {}),
    };
  }

  private shanghaiHour(at: Date): number {
    const hourStr = new Intl.DateTimeFormat("en-US", {
      timeZone: DAILY_REPORT_TIMEZONE,
      hour: "2-digit",
      hour12: false,
    }).format(at);
    const parsed = Number.parseInt(hourStr, 10);
    return Number.isFinite(parsed) ? parsed % 24 : 0;
  }

  async generateScheduled(options: { force?: boolean } = {}): Promise<DailyReport[]> {
    const kinds = this.enabledKinds();
    if (!kinds.length) throw new DailyReportDisabledError();
    const date = todayInShanghai(new Date(this.now()));
    const out: DailyReport[] = [];
    const errors: string[] = [];
    for (const kind of kinds) {
      try {
        out.push(await this.generate({ kind, date, force: options.force === true }));
      } catch (error) {
        if (error instanceof DailyReportDisabledError) throw error;
        errors.push(`${kind}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!out.length) throw new Error(errors.join("; ") || "daily report generation failed");
    if (errors.length) {
      dailyReportLogger.warn("Scheduled daily report partially failed.", { errors });
    }
    return out;
  }

  catchUpOnStart(): void {
    this.checkDailySchedule(true);
  }

  private checkDailySchedule(forceAfterBoot: boolean): void {
    if (this.scheduledInflight) return;
    const kinds = this.enabledKinds();
    if (!kinds.length) return;
    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    if (!forceAfterBoot && this.shanghaiHour(nowDate) < SCHEDULE_HOUR_SHANGHAI) return;
    const today = todayInShanghai(nowDate);
    if (kinds.every((k) => this.readReport(today, k))) return;
    if (nowMs - this.lastScheduledAttemptMs < SCHEDULE_RETRY_COOLDOWN_MS) return;

    this.lastScheduledAttemptMs = nowMs;
    this.scheduledInflight = this.generateScheduled()
      .then(() => undefined)
      .catch((error) => {
        dailyReportLogger.warn("Scheduled daily report run failed.", { cause: error });
      })
      .finally(() => {
        this.scheduledInflight = null;
      });
  }

  startScheduler(options: { startupDelayMs?: number; pollIntervalMs?: number } = {}): void {
    this.stopScheduler();
    const startupDelayMs = Math.max(0, options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS);
    const pollIntervalMs = Math.max(10_000, options.pollIntervalMs ?? DEFAULT_SCHEDULE_POLL_MS);
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      this.checkDailySchedule(true);
    }, startupDelayMs);
    this.startupTimer.unref?.();

    this.scheduleTimer = setInterval(() => {
      this.checkDailySchedule(false);
    }, pollIntervalMs);
    this.scheduleTimer.unref?.();
  }

  stopScheduler(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.scheduleTimer) {
      clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
  }

  private newsFeedPath(): string {
    return path.join(this.dir, "news-feed.json");
  }

  private readNewsFeedFile(): StoredNewsFeedFile | null {
    try {
      const target = this.newsFeedPath();
      const info = fs.statSync(target);
      if (
        this.newsFeedFileCache &&
        this.newsFeedFileCache.mtimeMs === info.mtimeMs &&
        this.newsFeedFileCache.size === info.size
      ) {
        return this.newsFeedFileCache.data;
      }
      const raw = fs.readFileSync(target, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredNewsFeedFile>;
      if (!parsed || !Array.isArray(parsed.items)) return null;
      const data: StoredNewsFeedFile = {
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
        items: parsed.items.filter((item): item is NewsFeedItem =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof item.id === "string" &&
              typeof item.url === "string",
          ),
        ),
        sourceStatus:
          parsed.sourceStatus && typeof parsed.sourceStatus === "object" ? parsed.sourceStatus : {},
      };
      this.newsFeedFileCache = { mtimeMs: info.mtimeMs, size: info.size, data };
      return data;
    } catch {
      this.newsFeedFileCache = null;
      return null;
    }
  }

  private writeNewsFeedFile(data: StoredNewsFeedFile): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const target = this.newsFeedPath();
    const tmp = `${target}.${randomUUID().slice(0, 8)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
    fs.renameSync(tmp, target);
    try {
      const info = fs.statSync(target);
      this.newsFeedFileCache = { mtimeMs: info.mtimeMs, size: info.size, data };
    } catch {
      this.newsFeedFileCache = null;
    }
  }

  private collectReportOverlay(locale?: string | null): {
    byUrl: Map<string, ReportItem>;
    fallbackItems: NewsFeedItem[];
  } {
    const nowMs = this.now();
    const resolvedLocale = resolveLoomLocale(locale);
    if (
      this.reportOverlayCache &&
      this.reportOverlayCache.locale === resolvedLocale &&
      nowMs - this.reportOverlayCache.at < 30_000
    ) {
      return this.reportOverlayCache.value;
    }
    const byUrl = new Map<string, ReportItem>();
    const fallbackItems: NewsFeedItem[] = [];
    const seenFallback = new Set<string>();
    const allSources = dailyReportSources(process.env, nowMs);
    const sourceByName = new Map(allSources.map((s) => [s.name.toLowerCase(), s]));

    for (const kind of DAILY_REPORT_KINDS) {
      for (const date of this.storedDates(kind).slice(0, 10)) {
        const report = this.listVersions(date, kind)[0]?.report;
        if (!report) continue;
        const isoCandidate = report.meta?.generatedAt || `${report.date}T08:00:00+08:00`;
        const parsedDateMs = Date.parse(isoCandidate);
        const baseTs = Number.isFinite(parsedDateMs) ? parsedDateMs : nowMs;
        const items: ReportItem[] = [
          ...(report.highlights ?? []),
          ...(report.sections ?? []).flatMap((sec) => sec.items ?? []),
          ...(report.worthALook ?? []),
        ];
        for (const item of items) {
          const normUrl = normalizeNewsUrl(item.href);
          if (normUrl && !byUrl.has(normUrl)) {
            byUrl.set(normUrl, item);
          }
          if (normUrl && !seenFallback.has(normUrl)) {
            seenFallback.add(normUrl);
            const isZh = resolvedLocale === "zh-CN";
            const matchedSrc = sourceByName.get((item.source || "").toLowerCase());
            const srcMeta = report.sources?.[item.source];
            const cleanTitleEn =
              item.titleEn && !isChineseText(item.titleEn) ? item.titleEn : undefined;
            const rawSummaryEn = cleanNewsExcerpt(item.summaryEn || "");
            const cleanSummaryEn =
              rawSummaryEn && !isChineseText(rawSummaryEn) ? rawSummaryEn : undefined;
            const rawFallbackSummary = cleanNewsExcerpt(item.summary || item.take || "");
            const takeEnFallback = cleanNewsExcerpt(item.takeEn || "");
            const cleanKicker = !isZh ? localizeKickerEn(item.kicker) : item.kicker;
            fallbackItems.push({
              id: item.id || `report-${normUrl}`,
              title: isZh ? item.titleZh || item.headline : cleanTitleEn ?? item.headline,
              ...(item.titleZh ? { titleZh: item.titleZh } : {}),
              ...(item.titleEn ? { titleEn: item.titleEn } : {}),
              summary: isZh
                ? cleanNewsExcerpt(item.summaryZh || item.summary || item.take || "")
                : cleanSummaryEn ??
                  (isChineseText(rawFallbackSummary) && takeEnFallback && !isChineseText(takeEnFallback)
                    ? takeEnFallback
                    : rawFallbackSummary),
              ...(item.summaryZh ? { summaryZh: cleanNewsExcerpt(item.summaryZh) } : {}),
              ...(item.summaryEn ? { summaryEn: cleanNewsExcerpt(item.summaryEn) } : {}),
              url: item.href || "",
              sourceId:
                matchedSrc?.id ?? (item.source || "unknown").toLowerCase().replace(/\s+/g, "-"),
              sourceName:
                matchedSrc?.name ?? (item.source || pickLoomText(locale, "资讯源", "News source")),
              sourceMark: matchedSrc?.mark ?? srcMeta?.mark ?? (item.source?.slice(0, 2) || "NW"),
              sourceBg: matchedSrc?.bg ?? srcMeta?.bg ?? "#141518",
              sourceFg: matchedSrc?.fg ?? srcMeta?.fg ?? "#ffffff",
              category: kind,
              lang: item.translated ? "en" : /[\u4e00-\u9fa5]/.test(item.headline) ? "zh" : "en",
              publishedAt: baseTs,
              fetchedAt: baseTs,
              ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
              ...(cleanKicker ? { kicker: cleanKicker } : {}),
              ...(item.translated ? { translated: true } : {}),
            });
          }
        }
      }
    }
    const value = { byUrl, fallbackItems };
    this.reportOverlayCache = { at: nowMs, locale: resolvedLocale, value };
    return value;
  }

  private activeSourcesForFeed(category?: DailyReportKind) {
    const config = loadSourceConfig(this.dir);
    const allDefs = dailyReportSources(process.env, this.now());
    const designSources = applySourceConfig(allDefs, config, "design");
    const aiSources = applySourceConfig(allDefs, config, "ai");
    if (category === "design") return designSources;
    if (category === "ai") return aiSources;
    const merged = new Map(designSources.map((s) => [s.id, s]));
    for (const s of aiSources) {
      if (!merged.has(s.id)) merged.set(s.id, s);
    }
    return [...merged.values()];
  }

  private async runNewsFeedRefresh(category?: DailyReportKind): Promise<void> {
    const nowMs = this.now();
    const sources = this.activeSourcesForFeed(category);
    const sourceMap = new Map(sources.map((s) => [s.id, s]));
    const fetcher = this.deps.fetchSources ?? fetchAllSources;
    const results: SourceFetchResult[] = await fetcher(sources, {
      cacheDir: this.cacheDir,
      concurrency: 8,
    });

    const existingFile = this.readNewsFeedFile();
    const existingByUrl = new Map<string, NewsFeedItem>();
    for (const item of existingFile?.items ?? []) {
      const key = normalizeNewsUrl(item.url);
      if (key) existingByUrl.set(key, item);
    }

    const sourceStatus: Record<string, { ok: boolean; error?: string }> = {
      ...(existingFile?.sourceStatus ?? {}),
    };

    const mergedByUrl = new Map<string, NewsFeedItem>(existingByUrl);

    for (const res of results) {
      if (res.skipped) continue;
      sourceStatus[res.def.id] = {
        ok: res.ok,
        ...(res.error ? { error: res.error } : {}),
      };
      if (!res.ok) continue;
      for (const raw of res.items) {
        if (!raw.title?.trim() || !raw.url?.trim()) continue;
        if (isReleaseNoteTitle(raw.title) || isLowQualityTitle(raw.title)) continue;
        const tagged = tagDesignAiCrossover(raw);
        const normUrl = normalizeNewsUrl(tagged.canonUrl || tagged.url);
        if (!normUrl) continue;
        const def = sourceMap.get(tagged.source) ?? res.def;
        const prev = mergedByUrl.get(normUrl);
        const cleanedTitle = cleanNewsExcerpt(tagged.title).slice(0, 220);
        const cleanedSummary = cleanNewsExcerpt(tagged.summary);
        const publishedAt =
          typeof tagged.publishedAt === "number" &&
          Number.isFinite(tagged.publishedAt) &&
          tagged.publishedAt > 0
            ? Math.min(tagged.publishedAt, nowMs + 60_000)
            : (prev?.publishedAt ?? nowMs);
        const isZh = tagged.lang === "zh" || /[\u4e00-\u9fa5]/.test(cleanedTitle);

        mergedByUrl.set(normUrl, {
          id: prev?.id ?? tagged.id,
          title: cleanedTitle,
          ...(prev?.titleZh ? { titleZh: prev.titleZh } : isZh ? { titleZh: cleanedTitle } : {}),
          ...(prev?.titleEn ? { titleEn: prev.titleEn } : !isZh ? { titleEn: cleanedTitle } : {}),
          summary: cleanedSummary || prev?.summary || "",
          ...(prev?.summaryZh
            ? { summaryZh: prev.summaryZh }
            : isZh && cleanedSummary
              ? { summaryZh: cleanedSummary }
              : {}),
          ...(prev?.summaryEn
            ? { summaryEn: prev.summaryEn }
            : !isZh && cleanedSummary
              ? { summaryEn: cleanedSummary }
              : {}),
          url: canonicalizeUrl(tagged.canonUrl || tagged.url) || tagged.url,
          sourceId: def.id,
          sourceName: tagged.originalSource || def.name,
          sourceMark: def.mark,
          sourceBg: def.bg,
          sourceFg: def.fg,
          category: tagged.category,
          ...(tagged.tag ? { tag: tagged.tag } : {}),
          lang: tagged.lang,
          publishedAt,
          fetchedAt: prev?.fetchedAt ?? nowMs,
          ...(tagged.image || prev?.thumbnail
            ? { thumbnail: tagged.image || prev?.thumbnail }
            : {}),
          ...(prev?.kicker ? { kicker: prev.kicker } : {}),
          ...(prev?.translated ? { translated: true } : {}),
          ...(typeof tagged.points === "number" ? { points: tagged.points } : {}),
          ...(typeof tagged.comments === "number" ? { comments: tagged.comments } : {}),
        });
      }
    }

    const dedupedAll = dedupeNewsFeedItems([...mergedByUrl.values()]).sort(
      (a, b) => (b.publishedAt || b.fetchedAt) - (a.publishedAt || a.fetchedAt),
    );
    const designCutoff = nowMs - NEWS_FEED_DESIGN_RETENTION_MS;
    const aiCutoff = nowMs - NEWS_FEED_AI_RETENTION_MS;
    const designItems = dedupedAll
      .filter((i) => i.category === "design" && (i.publishedAt || i.fetchedAt) >= designCutoff)
      .slice(0, NEWS_FEED_MAX_ITEMS_DESIGN);
    const aiItems = dedupedAll
      .filter((i) => i.category === "ai" && (i.publishedAt || i.fetchedAt) >= aiCutoff)
      .slice(0, NEWS_FEED_MAX_ITEMS_AI);
    const sortedItems = [...designItems, ...aiItems].sort(
      (a, b) => (b.publishedAt || b.fetchedAt) - (a.publishedAt || a.fetchedAt),
    );

    this.writeNewsFeedFile({
      updatedAt: new Date(nowMs).toISOString(),
      items: sortedItems,
      sourceStatus,
    });
  }

  async refreshNewsFeed(
    input: {
      category?: "all" | DailyReportKind | undefined;
      sourceId?: string | undefined;
      q?: string | undefined;
      limit?: number | undefined;
      locale?: string | null | undefined;
    } = {},
    options: { locale?: string | null } = {},
  ): Promise<NewsFeedResponse> {
    const fetchCategory =
      input.category === "design" || input.category === "ai" ? input.category : undefined;
    const inflightKey = fetchCategory ?? "all";
    let inflight = this.newsFeedInflight.get(inflightKey) ?? this.newsFeedInflight.get("all");
    if (!inflight) {
      inflight = this.runNewsFeedRefresh(fetchCategory).finally(() => {
        if (this.newsFeedInflight.get(inflightKey) === inflight) {
          this.newsFeedInflight.delete(inflightKey);
        }
      });
      this.newsFeedInflight.set(inflightKey, inflight);
    }
    try {
      await inflight;
    } catch (error) {
      dailyReportLogger.warn("News feed refresh failed.", { cause: error });
    }
    return this.getNewsFeed(input, {
      triggerAutoRefresh: false,
      locale: options.locale ?? input.locale,
    });
  }

  getNewsFeed(
    input: NewsFeedQueryInput & { readonly locale?: string | null } = {},
    options: { triggerAutoRefresh?: boolean; locale?: string | null } = {},
  ): NewsFeedResponse {
    const locale = options.locale ?? input.locale;
    const isZh = isLoomZhLocale(locale);
    const stored = this.readNewsFeedFile();
    const { byUrl, fallbackItems } = this.collectReportOverlay(locale);
    const allSources = this.activeSourcesForFeed();
    const enabledSourceIds = new Set(allSources.filter((s) => s.enabled).map((s) => s.id));

    const updatedMs = stored?.updatedAt ? Date.parse(stored.updatedAt) : NaN;
    const isStale =
      !stored || !Number.isFinite(updatedMs) || this.now() - updatedMs > NEWS_FEED_STALE_MS;
    if (options.triggerAutoRefresh !== false && isStale && !this.newsFeedInflight.has("all")) {
      const autoRefresh = this.runNewsFeedRefresh()
        .catch((error) => {
          dailyReportLogger.warn("Background news feed refresh failed.", { cause: error });
        })
        .finally(() => {
          if (this.newsFeedInflight.get("all") === autoRefresh) {
            this.newsFeedInflight.delete("all");
          }
        });
      this.newsFeedInflight.set("all", autoRefresh);
    }

    const baseItems = stored?.items.length ? stored.items : fallbackItems;
    const enriched: NewsFeedItem[] = dedupeNewsFeedItems(
      baseItems
        .filter(
          (item) =>
            enabledSourceIds.size === 0 ||
            enabledSourceIds.has(item.sourceId) ||
            !allSources.some((s) => s.id === item.sourceId),
        )
        .map((item) => {
          const rep = byUrl.get(normalizeNewsUrl(item.url));
          const localizedSourceName =
            !isZh && item.sourceName === "资讯源" ? "News source" : item.sourceName;
          if (!rep) {
            const localizedKicker = !isZh ? localizeKickerEn(item.kicker) : item.kicker;
            if (localizedSourceName === item.sourceName && localizedKicker === item.kicker) {
              return item;
            }
            return {
              ...item,
              sourceName: localizedSourceName,
              ...(localizedKicker ? { kicker: localizedKicker } : {}),
            };
          }
          const repTitleEn = rep.titleEn;
          const nextTitleEn =
            repTitleEn && !isChineseText(repTitleEn)
              ? repTitleEn
              : item.titleEn && !isChineseText(item.titleEn)
                ? item.titleEn
                : (repTitleEn ?? item.titleEn);
          const repSummaryEn = rep.summaryEn ? cleanNewsExcerpt(rep.summaryEn) : undefined;
          const nextSummaryEn =
            repSummaryEn && !isChineseText(repSummaryEn)
              ? repSummaryEn
              : item.summaryEn && !isChineseText(item.summaryEn)
                ? item.summaryEn
                : (repSummaryEn ?? item.summaryEn);
          const rawKicker = rep.kicker ?? item.kicker;
          const localizedKicker = !isZh ? localizeKickerEn(rawKicker) : rawKicker;
          return {
            ...item,
            sourceName: localizedSourceName,
            ...(rep.titleZh ? { titleZh: rep.titleZh } : {}),
            ...(nextTitleEn ? { titleEn: nextTitleEn } : {}),
            ...(rep.summaryZh ? { summaryZh: cleanNewsExcerpt(rep.summaryZh) } : {}),
            ...(nextSummaryEn ? { summaryEn: nextSummaryEn } : {}),
            ...(rep.thumbnail ? { thumbnail: rep.thumbnail } : {}),
            ...(localizedKicker ? { kicker: localizedKicker } : {}),
            ...(rep.translated ? { translated: true } : {}),
          };
        }),
    ).sort((a, b) => (b.publishedAt || b.fetchedAt) - (a.publishedAt || a.fetchedAt));

    const localized: NewsFeedItem[] = !isZh
      ? enriched.map((item) => {
          const nextTitle =
            !isChineseText(item.titleEn ?? "") && item.titleEn ? item.titleEn : item.title;
          const nextSummary =
            !isChineseText(item.summaryEn ?? "") && item.summaryEn ? item.summaryEn : item.summary;
          const nextKicker = localizeKickerEn(item.kicker);
          return {
            ...item,
            title: nextTitle,
            summary: nextSummary,
            ...(nextKicker ? { kicker: nextKicker } : {}),
          };
        })
      : enriched;

    const nonCjk = !isZh ? localized.filter((item) => !isCjkNewsTitle(item)) : localized;
    const visibleEnriched = !isZh && nonCjk.length >= 10 ? nonCjk : localized;

    const designCount = visibleEnriched.filter((i) => i.category === "design").length;
    const aiCount = visibleEnriched.filter((i) => i.category === "ai").length;

    const categoryFilter =
      input.category === "design" || input.category === "ai" ? input.category : "all";
    const categoryFiltered =
      categoryFilter === "all"
        ? visibleEnriched
        : visibleEnriched.filter((i) => i.category === categoryFilter);

    const countBySource = new Map<string, number>();
    for (const item of categoryFiltered) {
      countBySource.set(item.sourceId, (countBySource.get(item.sourceId) ?? 0) + 1);
    }

    const sourcesStats: NewsFeedSourceStat[] = allSources
      .filter((s) => s.enabled && (categoryFilter === "all" || s.category === categoryFilter))
      .map((s) => {
        const st = stored?.sourceStatus[s.id];
        return {
          id: s.id,
          name: s.name,
          mark: s.mark,
          bg: s.bg,
          fg: s.fg,
          category: s.category,
          count: countBySource.get(s.id) ?? 0,
          enabled: s.enabled,
          ...(st ? { ok: st.ok, ...(st.error ? { error: st.error } : {}) } : {}),
        };
      })
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    let filtered = categoryFiltered;
    const sourceId = input.sourceId?.trim();
    if (sourceId) {
      filtered = filtered.filter((i) => i.sourceId === sourceId);
    }
    const q = input.q?.trim().toLowerCase();
    if (q) {
      filtered = filtered.filter((i) => {
        const haystack = [
          i.title,
          i.titleZh,
          i.titleEn,
          i.summary,
          i.summaryZh,
          i.summaryEn,
          i.sourceName,
          i.kicker,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      });
    }

    const limit = Math.min(400, Math.max(1, Math.floor(input.limit ?? 180)));
    return {
      items: filtered.slice(0, limit),
      total: filtered.length,
      categoryCounts: {
        all: visibleEnriched.length,
        design: designCount,
        ai: aiCount,
      },
      sources: sourcesStats,
      updatedAt: stored?.updatedAt || null,
      refreshing: this.newsFeedInflight.size > 0,
    };
  }

  getNativeAiDigest(date?: string, locale?: string | null): NativeAiDailyDigestResponse {
    return this.nativeAiDigest.get(date, { locale });
  }

  refreshNativeAiDigest(
    date?: string,
    locale?: string | null,
  ): Promise<NativeAiDailyDigestResponse> {
    return this.nativeAiDigest.refresh(date, locale);
  }
}
