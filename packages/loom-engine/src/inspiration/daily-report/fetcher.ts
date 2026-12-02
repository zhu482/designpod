import fs from "node:fs";
import path from "node:path";
import {
  decodeBasicXmlText,
  extractHtmlImgSrcs,
  extractTagBlocks,
  firstTagRaw,
  firstTagText,
  parseTagAttrs,
} from "../html-xml.js";
import { decodeHtmlEntities } from "./clean.js";
import { canonicalizeUrl, guessLang, sha1, stripHtml } from "./pipeline.js";
import { LEARNPROMPT_URLS, UISDC_HANGYE_URL, ZCOOL_ARTICLE_URL } from "./sources.js";
import type { DailyReportSourceDef, RawItem, SourceFetchResult } from "./types.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_ITEMS_PER_SOURCE = 100;
const AGENTS_RADAR_LINKS_PER_DIGEST = 8;
const AGENTS_RADAR_MAX_EXPANDED = 80;

interface CacheEntry {
  etag?: string;
  lastModified?: string;
  fetchedAt: number;
  body: string;
}

function cachePath(cacheDir: string, url: string): string {
  return path.join(cacheDir, `${sha1(url)}.json`);
}

function readCache(cacheDir: string, url: string): CacheEntry | null {
  if (!cacheDir) return null;
  try {
    const raw = fs.readFileSync(cachePath(cacheDir, url), "utf8");
    const parsed = JSON.parse(raw) as CacheEntry;
    return typeof parsed?.body === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(cacheDir: string, url: string, entry: CacheEntry): void {
  if (!cacheDir) return;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachePath(cacheDir, url), JSON.stringify(entry), "utf8");
  } catch {
    // best-effort
  }
}

async function fetchText(
  url: string,
  cacheDir: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ body: string; fromCache: boolean }> {
  if (url.startsWith("file://")) {
    return { body: await fs.promises.readFile(url.slice("file://".length), "utf8"), fromCache: false };
  }
  const cached = readCache(cacheDir, url);
  const headers: Record<string, string> = {
    "user-agent": "Loom-DailyReport/1.0",
    accept: "application/rss+xml, application/atom+xml, application/json, text/xml, text/html;q=0.9, */*;q=0.8",
  };
  if (cached?.etag) headers["if-none-match"] = cached.etag;
  if (cached?.lastModified) headers["if-modified-since"] = cached.lastModified;

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const resp = await fetchImpl(url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.status === 304 && cached) {
        return { body: cached.body, fromCache: true };
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const body = await resp.text();
      const entry: CacheEntry = { fetchedAt: Date.now(), body };
      const etag = resp.headers.get("etag");
      const lastModified = resp.headers.get("last-modified");
      if (etag) entry.etag = etag;
      if (lastModified) entry.lastModified = lastModified;
      writeCache(cacheDir, url, entry);
      return { body, fromCache: false };
    } catch (error) {
      lastError = error;
      if (attempt === 1 && cached) return { body: cached.body, fromCache: true };
    }
  }
  if (cached) return { body: cached.body, fromCache: true };
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function parseDateValue(...candidates: Array<string | undefined | null>): number | null {
  for (const c of candidates) {
    if (!c) continue;
    const t = Date.parse(c.trim());
    if (Number.isFinite(t)) return t;
  }
  return null;
}

const IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif)(?:[?#]|$)/i;

function absolutize(raw: string | undefined, base: string | undefined): string | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  try {
    const u = new URL(decodeHtmlEntities(v), base || undefined);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function extractXmlItemImage(itemXml: string, itemUrl?: string): string | undefined {
  const base = itemUrl && /^https?:/i.test(itemUrl) ? itemUrl : undefined;
  for (const node of extractTagBlocks(itemXml, "enclosure")) {
    const type = (node.attrs.type ?? "").toLowerCase();
    const href = node.attrs.url ?? node.attrs.href;
    if (type.startsWith("image/") || (!type && IMAGE_EXT_RE.test(href ?? ""))) {
      const u = absolutize(href, base);
      if (u) return u;
    }
  }
  for (const node of extractTagBlocks(itemXml, "link")) {
    if (node.attrs.rel === "enclosure" && (node.attrs.type ?? "").startsWith("image/")) {
      const u = absolutize(node.attrs.href, base);
      if (u) return u;
    }
  }
  for (const node of extractTagBlocks(itemXml, "media:thumbnail")) {
    const u = absolutize(node.attrs.url, base);
    if (u) return u;
  }
  for (const node of extractTagBlocks(itemXml, "media:content")) {
    const type = (node.attrs.type ?? "").toLowerCase();
    const medium = (node.attrs.medium ?? "").toLowerCase();
    const href = node.attrs.url;
    if (medium === "image" || type.startsWith("image/") || (!type && !medium && IMAGE_EXT_RE.test(href ?? ""))) {
      const u = absolutize(href, base);
      if (u) return u;
    }
  }
  for (const node of extractTagBlocks(itemXml, "itunes:image")) {
    const u = absolutize(node.attrs.href, base);
    if (u) return u;
  }
  const htmlBodies = [
    firstTagRaw(itemXml, "content:encoded"),
    firstTagRaw(itemXml, "description"),
    firstTagRaw(itemXml, "content"),
    firstTagRaw(itemXml, "summary"),
  ];
  for (const html of htmlBodies) {
    if (!html || !/<img/i.test(html)) continue;
    for (const src of extractHtmlImgSrcs(html)) {
      const u = absolutize(src, base);
      if (u && !/\b(?:pixel|tracking|feedburner|spacer)\b/i.test(u)) return u;
    }
  }
  return undefined;
}

function pushRaw(
  def: DailyReportSourceDef,
  items: RawItem[],
  fields: {
    title?: string;
    url?: string;
    originalSource?: string;
    publishedAt?: number | null;
    summary?: string;
    image?: string | undefined;
    points?: number;
  },
): void {
  const title = decodeHtmlEntities(fields.title ?? "").replace(/\s+/g, " ").trim();
  if (!title) return;
  const url = (fields.url ?? "").trim();
  const canonUrl = canonicalizeUrl(url) || url;
  items.push({
    id: sha1(canonUrl || title),
    title,
    url,
    canonUrl,
    source: def.id,
    ...(fields.originalSource ? { originalSource: fields.originalSource } : {}),
    lang: guessLang(title),
    category: def.category,
    ...(def.tag ? { tag: def.tag } : {}),
    publishedAt: fields.publishedAt ?? null,
    summary: stripHtml(fields.summary ?? "", 600),
    ...(fields.image ? { image: fields.image } : {}),
    ...(fields.points != null && Number.isFinite(fields.points) ? { points: fields.points } : {}),
  });
}

function extractXmlLink(itemXml: string): string {
  for (const l of extractTagBlocks(itemXml, "link")) {
    const rel = l.attrs.rel ?? "alternate";
    if (rel !== "alternate") continue;
    if (l.attrs.href) return l.attrs.href.trim();
    const inner = decodeBasicXmlText(l.innerXml).trim();
    if (inner) return inner;
  }
  return firstTagText(itemXml, "guid");
}

export function parseXmlItems(def: DailyReportSourceDef, body: string): RawItem[] {
  const rssItems = extractTagBlocks(body, "item");
  const nodes = rssItems.length > 0 ? rssItems : extractTagBlocks(body, "entry");
  const items: RawItem[] = [];
  for (const node of nodes.slice(0, MAX_ITEMS_PER_SOURCE)) {
    const itemXml = node.innerXml;
    const url = extractXmlLink(itemXml);
    const image = extractXmlItemImage(itemXml, url);
    pushRaw(def, items, {
      title: firstTagText(itemXml, "title"),
      url,
      publishedAt: parseDateValue(
        firstTagText(itemXml, "pubDate"),
        firstTagText(itemXml, "published"),
        firstTagText(itemXml, "updated"),
        firstTagText(itemXml, "dc:date"),
      ),
      summary:
        firstTagRaw(itemXml, "description") ||
        firstTagRaw(itemXml, "summary") ||
        firstTagRaw(itemXml, "content") ||
        firstTagRaw(itemXml, "content:encoded"),
      ...(image ? { image } : {}),
    });
  }
  return items;
}

export function parseAiNewsRadarItems(def: DailyReportSourceDef, body: string): RawItem[] {
  let payload: Record<string, unknown> | unknown[];
  try {
    payload = JSON.parse(body) as Record<string, unknown> | unknown[];
  } catch {
    throw new Error("ai-news-radar: response is not JSON");
  }
  const list: Array<Record<string, unknown>> = Array.isArray(payload)
    ? (payload as Array<Record<string, unknown>>)
    : Array.isArray(payload?.items)
      ? (payload.items as Array<Record<string, unknown>>)
      : Array.isArray(payload?.items_all)
        ? (payload.items_all as Array<Record<string, unknown>>)
        : [];
  const items: RawItem[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (items.length >= MAX_ITEMS_PER_SOURCE) break;
    const nested = Array.isArray(raw?.sources) ? (raw.sources[0] as Record<string, unknown> | undefined) : undefined;
    const title = String(
      raw?.title_zh || raw?.title || raw?.title_en || nested?.title_zh || nested?.title || "",
    ).trim();
    const url = String(raw?.primary_url || raw?.url || nested?.url || "").trim();
    if (!title || !url || !/^https?:\/\//i.test(url)) continue;
    const canonUrl = canonicalizeUrl(url) || url;
    if (seen.has(canonUrl)) continue;
    seen.add(canonUrl);
    const enObj = raw?.en && typeof raw.en === "object" ? (raw.en as Record<string, unknown>) : undefined;
    const summary = String(
      raw?.recommend_reason_zh ||
        raw?.summary ||
        nested?.recommend_reason_zh ||
        nested?.summary ||
        enObj?.reason ||
        "",
    );
    const score = Number(raw?.ai_score ?? raw?.score);
    const origSource = String(
      raw?.source || nested?.source || raw?.source_name || "",
    ).trim();
    pushRaw(def, items, {
      title,
      url,
      ...(origSource ? { originalSource: origSource } : {}),
      publishedAt: parseDateValue(
        typeof raw?.published_at === "string" ? raw.published_at : undefined,
        typeof raw?.publishedAt === "string" ? raw.publishedAt : undefined,
        typeof nested?.published_at === "string" ? nested.published_at : undefined,
        typeof raw?.first_seen_at === "string" ? raw.first_seen_at : undefined,
      ),
      summary,
      ...(Number.isFinite(score) ? { points: Math.round(score * 100) } : {}),
    });
  }
  return items;
}

const MD_LINK_RE = /\[([^\]]{1,200})\]\((https?:\/\/[^)\s]+)\)/g;
const BARE_URL_RE = /(?<!\()(https?:\/\/[^\s)\]>"'<]+)/g;

function isAgentsRadarSelfUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "duanyytop.github.io" && u.pathname.includes("agents-radar");
  } catch {
    return false;
  }
}

function linkPriority(url: string): number {
  try {
    const u = new URL(url);
    const p = u.pathname;
    if (/\/(issues|pull|discussions)\/\d+/.test(p)) return 0;
    if (/\/releases\//.test(p) || /\/changelog/i.test(p)) return 1;
    if (u.hostname.includes("arxiv.org") || u.hostname.includes("huggingface.co")) return 2;
    if (/\/(blog|news|posts?)\//i.test(p)) return 2;
    if (u.hostname === "github.com" && p.split("/").filter(Boolean).length === 2) return 5;
    return 3;
  } catch {
    return 9;
  }
}

export function extractOutboundLinks(body: string): Array<{ title: string; url: string }> {
  const out: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  const add = (title: string, url: string) => {
    const cleaned = url.replace(/[.,;:!?)]+$/, "");
    if (!/^https?:\/\//i.test(cleaned) || isAgentsRadarSelfUrl(cleaned)) return;
    const canon = canonicalizeUrl(cleaned) || cleaned;
    if (seen.has(canon)) return;
    let t = decodeHtmlEntities(title).replace(/\s+/g, " ").trim();
    if (t.length < 3) {
      try {
        const u = new URL(cleaned);
        const parts = u.pathname.split("/").filter(Boolean);
        t = parts.length >= 2 ? parts.slice(-2).join("/") : parts[0] ? `${u.hostname}/${parts[0]}` : u.hostname;
      } catch {
        t = cleaned;
      }
    }
    if (t.length < 3) return;
    seen.add(canon);
    out.push({ title: t.slice(0, 200), url: cleaned });
  };
  for (const m of body.matchAll(MD_LINK_RE)) add(m[1]!, m[2]!);
  for (const m of body.matchAll(BARE_URL_RE)) {
    const canon = canonicalizeUrl(m[1]!.replace(/[.,;:!?)]+$/, "")) || m[1]!;
    if (seen.has(canon)) continue;
    add("", m[1]!);
  }
  out.sort((a, b) => linkPriority(a.url) - linkPriority(b.url));
  return out;
}

function isZhAgentsDigestTitle(title: string): boolean {
  if (/\bDigest\b/i.test(title)) return false;
  return /日报|动态|社区|生态|基础设施|趋势|热榜/.test(title) || /[\u4e00-\u9fff]/.test(title);
}

export function parseAgentsRadarItems(def: DailyReportSourceDef, body: string): RawItem[] {
  const expanded: RawItem[] = [];
  const seen = new Set<string>();
  const digests: RawItem[] = [];

  for (const node of extractTagBlocks(body, "item")) {
    const itemXml = node.innerXml;
    const title = firstTagText(itemXml, "title");
    const url = extractXmlLink(itemXml);
    const publishedAt = parseDateValue(firstTagText(itemXml, "pubDate"));
    const content = firstTagRaw(itemXml, "content:encoded") || firstTagRaw(itemXml, "description") || "";
    if (!title || !url) continue;
    if (!isZhAgentsDigestTitle(title)) continue;

    const links = extractOutboundLinks(content).slice(0, AGENTS_RADAR_LINKS_PER_DIGEST);
    if (links.length === 0) {
      digests.push({
        id: sha1(canonicalizeUrl(url) || title),
        title,
        url,
        canonUrl: canonicalizeUrl(url) || url,
        source: def.id,
        lang: guessLang(title),
        category: def.category,
        publishedAt,
        summary: stripHtml(content, 600),
      });
      continue;
    }
    for (const link of links) {
      if (expanded.length >= AGENTS_RADAR_MAX_EXPANDED) break;
      const canonUrl = canonicalizeUrl(link.url) || link.url;
      if (seen.has(canonUrl)) continue;
      seen.add(canonUrl);
      pushRaw(def, expanded, {
        title: link.title,
        url: link.url,
        publishedAt,
        summary: `via ${title}`,
      });
    }
  }
  const merged = expanded.length > 0 ? expanded : digests;
  return merged.slice(0, MAX_ITEMS_PER_SOURCE);
}

const UISDC_DETAIL_LIMIT = 12;
const UISDC_DETAIL_CONCURRENCY = 3;

export function parseUisdcHangyeItems(def: DailyReportSourceDef, body: string): RawItem[] {
  const items: RawItem[] = [];
  const seen = new Set<string>();
  const segments = body.split(/<div[^>]*class=["'][^"']*\bhangye-list-item\b[^"']*["'][^>]*>/i).slice(1);
  for (const seg of segments) {
    const titleMatch = /class=["'][^"']*\bhy-title\b[^"']*["'][^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(seg);
    if (!titleMatch) continue;
    const aAttrs = parseTagAttrs(titleMatch[1] ?? "");
    const url = absolutize(aAttrs.href, UISDC_HANGYE_URL);
    const title = decodeHtmlEntities((titleMatch[2] ?? "").replace(/<[^>]+>/g, " ")).trim();
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);

    const descMatch = /class=["'][^"']*\bhy-desc\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(seg);
    const summary = descMatch ? descMatch[1] : "";
    const thumbMatch = /class=["'][^"']*\bhy-thumb\b[^"']*["'][^>]*>[\s\S]*?<img\b([^>]*)>/i.exec(seg);
    const imgAttrs = thumbMatch ? parseTagAttrs(thumbMatch[1] ?? "") : {};
    const image = absolutize(imgAttrs.src ?? imgAttrs["data-src"], url);

    pushRaw(def, items, { title, url, summary, image, publishedAt: null });
    if (items.length >= MAX_ITEMS_PER_SOURCE) break;
  }
  if (items.length === 0) throw new Error("优设: no .hangye-list-item entries");
  return items;
}

export function parseUisdcPublishedAt(html: string): number | null {
  const m =
    /property=["'](?:og:)?article:published_time["'][^>]*content=["']([^"']+)["']/i.exec(html) ??
    /content=["']([^"']+)["'][^>]*property=["'](?:og:)?article:published_time["']/i.exec(html);
  const raw = m?.[1]?.trim();
  if (!raw) return null;
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(raw);
  return parseDateValue(local ? `${local[1]}T${local[2]}+08:00` : raw);
}

async function enrichUisdcDates(
  items: RawItem[],
  cacheDir: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      if (!item || item.publishedAt != null || !/^https?:/i.test(item.url)) continue;
      try {
        const { body } = await fetchText(item.url, cacheDir, timeoutMs, fetchImpl);
        item.publishedAt = parseUisdcPublishedAt(body);
      } catch {
        // best effort
      }
    }
  };
  await Promise.all(Array.from({ length: UISDC_DETAIL_CONCURRENCY }, worker));
}

interface ZcoolListContent {
  objectType?: number;
  title?: string;
  pageUrl?: string;
  cover?: string;
  publishTime?: number;
  cateStr?: string;
  creatorObj?: { username?: string };
  tags?: Array<{ name?: string } | string>;
}

export function parseZcoolArticleItems(def: DailyReportSourceDef, body: string): RawItem[] {
  let rows: Array<{ objectType?: number; content?: ZcoolListContent }> = [];
  const trimmed = body.trim();
  let data: { props?: { pageProps?: { listResult?: { data?: unknown } } }; datas?: unknown; data?: unknown };
  if (trimmed.startsWith("{")) {
    data = JSON.parse(trimmed) as typeof data;
  } else {
    const m = /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(body);
    if (!m) throw new Error("站酷: __NEXT_DATA__ not found");
    data = JSON.parse(m[1]!) as typeof data;
  }
  const list = data?.props?.pageProps?.listResult?.data ?? data?.datas ?? data?.data;
  if (Array.isArray(list)) rows = list as typeof rows;

  const items: RawItem[] = [];
  for (const row of rows) {
    const c = row?.content;
    if (!c) continue;
    if ((row.objectType ?? c.objectType) !== 8) continue;
    const url = absolutize(c.pageUrl, ZCOOL_ARTICLE_URL);
    if (!url || !c.title) continue;
    const tags = (c.tags ?? [])
      .map((t) => (typeof t === "string" ? t : t?.name ?? ""))
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 4);
    const summary = [c.creatorObj?.username, c.cateStr, tags.join(" / ")].filter(Boolean).join(" · ");
    pushRaw(def, items, {
      title: c.title,
      url,
      summary,
      image: absolutize(c.cover, url),
      publishedAt: typeof c.publishTime === "number" && c.publishTime > 0 ? c.publishTime : null,
    });
    if (items.length >= MAX_ITEMS_PER_SOURCE) break;
  }
  return items;
}

function parseItems(def: DailyReportSourceDef, body: string): RawItem[] {
  switch (def.kind) {
    case "rss":
    case "atom":
      return parseXmlItems(def, body);
    case "ai-news-radar":
      if (/^\s*</.test(body)) return parseXmlItems(def, body);
      return parseAiNewsRadarItems(def, body);
    case "agents-radar":
      return parseAgentsRadarItems(def, body);
    case "uisdc-hangye":
      return parseUisdcHangyeItems(def, body);
    case "zcool-article":
      return parseZcoolArticleItems(def, body);
  }
}

function learnpromptFallbacks(primary: string): string[] {
  if (primary.startsWith("file://")) return [primary];
  const chain = [
    primary,
    LEARNPROMPT_URLS.latest24h,
    LEARNPROMPT_URLS.dailyBrief,
    LEARNPROMPT_URLS.feed,
    LEARNPROMPT_URLS.latest24hMain,
    LEARNPROMPT_URLS.feedMain,
  ];
  return [...new Set(chain)];
}

export async function fetchSourceItems(
  def: DailyReportSourceDef,
  options: { cacheDir: string; timeoutMs?: number; fetchImpl?: typeof fetch } = { cacheDir: "" },
): Promise<SourceFetchResult> {
  if (!def.enabled && def.skipReason) {
    return { def, ok: false, items: [], skipped: true, error: def.skipReason };
  }
  if (!def.enabled) {
    return { def, ok: false, items: [], error: "disabled" };
  }
  const timeoutMs = Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, def.timeoutMs ?? 0);
  const fetchImpl = options.fetchImpl ?? fetch;
  const urls = def.kind === "ai-news-radar" ? learnpromptFallbacks(def.url) : [def.url];
  let lastError: unknown = null;
  let fromCache = false;
  for (const url of urls) {
    try {
      const fetched = await fetchText(url, options.cacheDir, timeoutMs, fetchImpl);
      fromCache = fetched.fromCache;
      let items = parseItems(def, fetched.body);
      if (def.kind === "uisdc-hangye") {
        items = items.slice(0, UISDC_DETAIL_LIMIT);
        if (!url.startsWith("file://")) {
          await enrichUisdcDates(items, options.cacheDir, timeoutMs, fetchImpl);
        }
      }
      if (items.length === 0 && def.kind === "ai-news-radar" && url !== urls[urls.length - 1]) {
        continue;
      }
      return {
        def,
        ok: true,
        items,
        fromCache,
        fromFixture: def.url.startsWith("file://") || url.startsWith("file://"),
      };
    } catch (error) {
      lastError = error;
    }
  }
  return {
    def,
    ok: false,
    items: [],
    error: lastError instanceof Error ? lastError.message : String(lastError),
  };
}

export async function fetchAllSources(
  defs: DailyReportSourceDef[],
  options: { cacheDir: string; timeoutMs?: number; concurrency?: number; fetchImpl?: typeof fetch },
): Promise<SourceFetchResult[]> {
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const results: SourceFetchResult[] = new Array(defs.length);
  let next = 0;
  const worker = async () => {
    while (next < defs.length) {
      const i = next++;
      const def = defs[i];
      if (!def) continue;
      results[i] = await fetchSourceItems(def, options);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, defs.length) }, worker));
  return results;
}

