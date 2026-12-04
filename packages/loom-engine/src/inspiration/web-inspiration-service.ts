import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  PromptGalleryFacetValue,
  WebInspirationItem,
  WebInspirationQueryInput,
  WebInspirationResponse,
  WebInspirationScope,
  WebInspirationSourceStat,
} from "@loom/contracts/inspiration";

interface WebSourceDef {
  readonly id: string;
  readonly name: string;
  readonly scope: WebInspirationScope;
  readonly url: string;
  readonly parse: (html: string, fetchedAt: number) => WebInspirationItem[];
}

interface StoredWebInspirationFile {
  readonly updatedAt: string;
  readonly items: WebInspirationItem[];
  readonly sourceStatus: Record<string, { ok: boolean; error?: string }>;
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 12_000;
const STALE_MS = 6 * 60 * 60_000;

export const WEB_FULL_SITE_CATEGORIES = [
  "官网品牌",
  "产品落地页",
  "SaaS 应用",
  "AI 产品",
  "作品集",
  "创意机构",
] as const;

export const WEB_MODULE_CATEGORIES = [
  "404 / 空状态",
  "Hero 首屏",
  "定价页",
  "导航栏",
  "页脚",
] as const;

export const WEB_STYLE_BUCKETS = [
  "极简留白",
  "暗黑科技",
  "创意动效",
  "编辑杂志",
  "毛玻璃",
  "色彩鲜明",
] as const;

function sha1Short(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 14);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&#8217;|&#x2019;/gi, "'")
    .replace(/&#8211;|&#x2013;/gi, "–")
    .replace(/&#8212;|&#x2014;/gi, "—")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExternalUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const decoded = decodeHtmlEntities(raw).trim();
  if (!/^https?:\/\//i.test(decoded)) return undefined;
  try {
    const u = new URL(decoded);
    const drop = /^(utm_|ref$|via$|source$|partner$|campaign_)/i;
    for (const key of [...u.searchParams.keys()]) {
      if (drop.test(key)) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return decoded;
  }
}

function normalizeUrlKey(raw?: string | null): string {
  if (!raw) return "";
  try {
    const u = new URL(raw.trim());
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

function inferStyles(text: string, defaults: readonly string[] = []): string[] {
  const hay = text.toLowerCase();
  const out = new Set<string>(defaults);
  if (/\b(minimal|clean|simple|white|monochrome|swiss)\b/.test(hay)) out.add("极简留白");
  if (/\b(dark|black|neon|cyber|obsidian|night)\b/.test(hay)) out.add("暗黑科技");
  if (/\b(3d|animated|motion|webgl|interactive|scroll|playful|fun)\b/.test(hay)) out.add("创意动效");
  if (/\b(editorial|magazine|typography|serif|brutalist|publishing|blog)\b/.test(hay)) out.add("编辑杂志");
  if (/\b(blur|blurred|glass|translucent|frosted|gradient)\b/.test(hay)) out.add("毛玻璃");
  if (/\b(colorful|vibrant|illustrated|illustration|pastel|bold)\b/.test(hay)) out.add("色彩鲜明");
  if (out.size === 0) out.add("极简留白");
  return [...out];
}

function inferFullSiteCategory(text: string, fallback: string): string {
  const hay = text.toLowerCase();
  if (/\b(ai|llm|agent|gpt|copilot|machine learning|neural|model)\b/.test(hay)) return "AI 产品";
  if (/\b(saas|dashboard|software|platform|analytics|devtool|developer|cloud|api|app)\b/.test(hay)) return "SaaS 应用";
  if (/\b(studio|agency|creative|design studio|labs|collective)\b/.test(hay)) return "创意机构";
  if (/\b(portfolio|designer|engineer|architect|personal|freelance|photographer)\b/.test(hay)) return "作品集";
  if (/\b(landing|launch|waitlist|product|startup)\b/.test(hay)) return "产品落地页";
  return fallback;
}

// ---------------------------------------------------------------------------
// Source Parsers (all 8 live-verified)
// ---------------------------------------------------------------------------

function parseDarkDesign(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const unescaped = html.replace(/\\"/g, '"');
  const re =
    /"url":"(https?:\/\/[^"]+)","slug":"([^"]+)","description":"((?:[^"\\]|\\.)*)","screenshot_url":"(https?:\/\/[^"]+)"[\s\S]{0,420}?"categories":\{"id":"[^"]+","name":"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(unescaped)) !== null) {
    const liveUrl = cleanExternalUrl(match[1]);
    const slug = match[2] ?? "";
    const description = decodeHtmlEntities((match[3] ?? "").replace(/\\n/g, " "));
    const thumbnailUrl = match[4] ?? "";
    const rawCat = decodeHtmlEntities(match[5] ?? "");
    if (!liveUrl || !thumbnailUrl || /sponsor/i.test(thumbnailUrl)) continue;
    const key = normalizeUrlKey(liveUrl);
    if (seen.has(key)) continue;
    seen.add(key);

    const slugTitle = slug
      .replace(/-\d{10,}$/, "")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
    const title = slugTitle || new URL(liveUrl).hostname.replace(/^www\./, "");
    const category = inferFullSiteCategory(`${rawCat} ${title} ${description}`, "官网品牌");
    const styles = inferStyles(`${rawCat} ${description}`, ["暗黑科技"]);

    items.push({
      id: `web:dark:${sha1Short(liveUrl)}`,
      title,
      ...(description ? { description: description.slice(0, 180) } : {}),
      thumbnailUrl,
      scope: "full-site",
      carrier: "live-page",
      liveUrl,
      detailUrl: `https://www.dark.design/website/${slug}`,
      category,
      styles,
      tags: rawCat ? [rawCat] : [],
      sourceId: "dark-design",
      sourceName: "Dark.Design",
      fetchedAt,
    });
    // Keep 1 clean full-site item as a layout showcase sample
    if (items.length >= 1) break;
  }
  return items;
}

function parse404sDesign(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const blockRe =
    /data-gallery-item([^>]*)>([\s\S]{0,2200}?)(?=data-gallery-item|<\/section>|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const color = /data-color="(#[0-9a-fA-F]{3,8})"/i.exec(attrs)?.[1];
    const filterName = /data-filter-name="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    const ariaLabel = /aria-label="([^"]+)"/i.exec(body)?.[1] ?? "";
    const detailSlug = /href="(\/sites\/[^"]+)"/i.exec(body)?.[1];
    const imgSrc = /<img[^>]+src="(https:\/\/cdn\.sanity\.io\/images\/[^"]+)"/i.exec(body)?.[1];
    const extUrl =
      /<a[^>]+href="(https?:\/\/[^"]+(?:via=404sdesign|\/404)[^"]*)"/i.exec(body)?.[1] ??
      /<a[^>]+href="(https?:\/\/(?!www\.mobbin|mobbin|404s\.design|x\.com|twitter\.com)[^"]+)"/i.exec(
        body,
      )?.[1];

    if (!imgSrc) continue;
    const thumbnailUrl = decodeHtmlEntities(imgSrc);
    const liveUrl = cleanExternalUrl(extUrl);
    const detailUrl = detailSlug ? `https://www.404s.design${detailSlug}` : "https://www.404s.design/";
    const dedupKey = normalizeUrlKey(liveUrl || detailUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const rawTitle = decodeHtmlEntities(ariaLabel || detailSlug?.replace(/^\/sites\//, "") || "404 页面");
    const title = rawTitle.replace(/\s+404\s+page$/i, "").trim() + " · 404";
    const filterTokens = filterName
      .split(/\s+/)
      .filter((t) => t && !t.startsWith("color-"));
    const styles = inferStyles(filterName, ["创意动效"]);

    items.push({
      id: `web:404:${sha1Short(dedupKey)}`,
      title,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl,
      category: "404 / 空状态",
      styles,
      tags: filterTokens.slice(0, 4),
      ...(color ? { color } : {}),
      sourceId: "404s-design",
      sourceName: "404s.design",
      fetchedAt,
    });
    if (items.length >= 48) break;
  }
  return items;
}

function parseNavbarGallery(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const re =
    /<div\s+class="card"\s+data-slug="([^"]+)"\s+data-site="([^"]*)"\s+data-types="([^"]*)"\s+data-styles="([^"]*)"[^>]*>[\s\S]{0,900}?<img[^>]+src="(https:\/\/cdn\.navbar\.gallery\/[^"]+)"[^>]*alt="([^"]*)"/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const slug = match[1] ?? "";
    const liveUrl = cleanExternalUrl(match[2]);
    const typesRaw = match[3] ?? "";
    const stylesRaw = match[4] ?? "";
    const thumbnailUrl = decodeHtmlEntities(match[5] ?? "");
    const alt = decodeHtmlEntities(match[6] ?? slug);
    if (!thumbnailUrl) continue;
    const dedupKey = normalizeUrlKey(liveUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const cleanName = alt.replace(/\s+navbar$/i, "").trim() || slug;
    const rawTags = [...typesRaw.split("|"), ...stylesRaw.split("|")].filter(Boolean);
    const styles = inferStyles(stylesRaw, ["极简留白"]);

    items.push({
      id: `web:nav:${sha1Short(dedupKey)}`,
      title: `${cleanName} · 导航栏`,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: `https://www.navbar.gallery/navbar/${slug}`,
      category: "导航栏",
      styles,
      tags: rawTags.slice(0, 4),
      sourceId: "navbar-gallery",
      sourceName: "Navbar Gallery",
      fetchedAt,
    });
    if (items.length >= 36) break;
  }
  return items;
}

function parsePricingPages(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/class="gallery_item w-dyn-item"/i).slice(1);
  for (const block of blocks) {
    const snippet = block.slice(0, 2600);
    const title = decodeHtmlEntities(/aria-label="([^"]+)"/i.exec(snippet)?.[1] ?? "");
    const imgSrc =
      /<img[^>]+src="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+)"/i.exec(snippet)?.[1];
    const detailSlug = /href="(\/sites\/[^"]+)"/i.exec(snippet)?.[1];
    const extUrl =
      /<a\s+href="(https?:\/\/[^"]+)"[^>]*class="button tertiary/i.exec(snippet)?.[1] ??
      /<a[^>]+href="(https?:\/\/(?!www\.google\.com|cdn\.prod\.website-files)[^"]+)"[^>]*>[\s\S]{0,60}?Visit site/i.exec(
        snippet,
      )?.[1];
    if (!title || !imgSrc) continue;
    const liveUrl = cleanExternalUrl(extUrl);
    const thumbnailUrl = decodeHtmlEntities(imgSrc);
    const dedupKey = normalizeUrlKey(liveUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    items.push({
      id: `web:pricing:${sha1Short(dedupKey)}`,
      title: `${title} · 定价页`,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: detailSlug
        ? `https://www.pricingpages.design${detailSlug}`
        : "https://www.pricingpages.design/",
      category: "定价页",
      styles: inferStyles(title, ["极简留白"]),
      tags: ["Pricing", "SaaS"],
      sourceId: "pricing-pages",
      sourceName: "Pricing Pages",
      fetchedAt,
    });
    if (items.length >= 30) break;
  }
  return items;
}

function parseFooterDesign(html: string, fetchedAt: number): WebInspirationItem[] {
  const items: WebInspirationItem[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/class="gallery_item w-dyn-item"/i).slice(1);
  for (const block of blocks) {
    const snippet = block.slice(0, 2200);
    const title = decodeHtmlEntities(/aria-label="([^"]+)"/i.exec(snippet)?.[1] ?? "");
    const imgSrc =
      /<img[^>]+src="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+)"/i.exec(snippet)?.[1];
    const detailSlug = /href="(\/sites\/[^"]+)"/i.exec(snippet)?.[1];
    const extUrl =
      /<a[^>]+href="(https?:\/\/(?!www\.google\.com|cdn\.prod\.website-files|footr\.substack)[^"]+)"/i.exec(
        snippet,
      )?.[1];
    if (!title || !imgSrc) continue;
    const liveUrl = cleanExternalUrl(extUrl);
    const thumbnailUrl = decodeHtmlEntities(imgSrc);
    const dedupKey = normalizeUrlKey(liveUrl || thumbnailUrl);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    items.push({
      id: `web:footer:${sha1Short(dedupKey)}`,
      title: `${title} · 页脚`,
      thumbnailUrl,
      scope: "module",
      carrier: liveUrl ? "live-page" : "screenshot",
      ...(liveUrl ? { liveUrl } : {}),
      detailUrl: detailSlug ? `https://www.footer.design${detailSlug}` : "https://www.footer.design/",
      category: "页脚",
      styles: inferStyles(title, ["极简留白"]),
      tags: ["Footer"],
      sourceId: "footer-design",
      sourceName: "Footer.design",
      fetchedAt,
    });
    if (items.length >= 30) break;
  }
  return items;
}

const WEB_INSPIRATION_SOURCES: readonly WebSourceDef[] = [
  {
    id: "dark-design",
    name: "Dark.Design（示例）",
    scope: "full-site",
    url: "https://www.dark.design/",
    parse: parseDarkDesign,
  },
  {
    id: "404s-design",
    name: "404s.design",
    scope: "module",
    url: "https://www.404s.design/",
    parse: parse404sDesign,
  },
  {
    id: "navbar-gallery",
    name: "Navbar Gallery",
    scope: "module",
    url: "https://www.navbar.gallery/",
    parse: parseNavbarGallery,
  },
  {
    id: "pricing-pages",
    name: "Pricing Pages",
    scope: "module",
    url: "https://www.pricingpages.design/",
    parse: parsePricingPages,
  },
  {
    id: "footer-design",
    name: "Footer.design",
    scope: "module",
    url: "https://www.footer.design/",
    parse: parseFooterDesign,
  },
];

function interleaveBySource(items: readonly WebInspirationItem[]): WebInspirationItem[] {
  const buckets = new Map<string, WebInspirationItem[]>();
  for (const item of items) {
    const arr = buckets.get(item.sourceId) ?? [];
    arr.push(item);
    buckets.set(item.sourceId, arr);
  }
  const queues = [...buckets.values()];
  const out: WebInspirationItem[] = [];
  let round = 0;
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const q of queues) {
      const it = q[round];
      if (it) {
        out.push(it);
        remaining = true;
      }
    }
    round += 1;
  }
  return out;
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = (Math.floor(seed) || 1) >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

async function fetchHtml(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export class WebInspirationService {
  private readonly filePath: string;
  private inflight: Promise<void> | null = null;
  private fileCache: { mtimeMs: number; size: number; data: StoredWebInspirationFile } | null = null;

  constructor(private readonly dataDir: string) {
    this.filePath = path.join(this.dataDir, "web-inspiration.json");
  }

  private readFile(): StoredWebInspirationFile | null {
    try {
      const info = fs.statSync(this.filePath);
      if (
        this.fileCache &&
        this.fileCache.mtimeMs === info.mtimeMs &&
        this.fileCache.size === info.size
      ) {
        return this.fileCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as StoredWebInspirationFile;
      if (!parsed || !Array.isArray(parsed.items)) return null;
      this.fileCache = { mtimeMs: info.mtimeMs, size: info.size, data: parsed };
      return parsed;
    } catch {
      this.fileCache = null;
      return null;
    }
  }

  private writeFile(data: StoredWebInspirationFile): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
    try {
      const info = fs.statSync(this.filePath);
      this.fileCache = { mtimeMs: info.mtimeMs, size: info.size, data };
    } catch {
      this.fileCache = null;
    }
  }

  private async runRefresh(): Promise<void> {
    const now = Date.now();
    const existing = this.readFile();
    const prevBySource = new Map<string, WebInspirationItem[]>();
    for (const item of existing?.items ?? []) {
      const arr = prevBySource.get(item.sourceId) ?? [];
      arr.push(item);
      prevBySource.set(item.sourceId, arr);
    }

    const sourceStatus: Record<string, { ok: boolean; error?: string }> = {};
    const collected: WebInspirationItem[] = [];

    await Promise.all(
      WEB_INSPIRATION_SOURCES.map(async (src) => {
        try {
          const html = await fetchHtml(src.url);
          const parsed = src.parse(html, now);
          if (parsed.length > 0) {
            sourceStatus[src.id] = { ok: true };
            collected.push(...parsed);
          } else {
            sourceStatus[src.id] = { ok: false, error: "empty parse result" };
            collected.push(...(prevBySource.get(src.id) ?? []));
          }
        } catch (err) {
          sourceStatus[src.id] = {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
          collected.push(...(prevBySource.get(src.id) ?? []));
        }
      }),
    );

    // Deduplicate across sources by thumbnail or liveUrl+scope
    const seen = new Set<string>();
    const deduped: WebInspirationItem[] = [];
    for (const item of collected) {
      const key = `${item.scope}:${normalizeUrlKey(item.liveUrl || item.thumbnailUrl)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    const interleaved = interleaveBySource(deduped);
    this.writeFile({
      updatedAt: new Date(now).toISOString(),
      items: interleaved,
      sourceStatus,
    });
  }

  async refresh(query: WebInspirationQueryInput = {}): Promise<WebInspirationResponse> {
    if (!this.inflight) {
      this.inflight = this.runRefresh().finally(() => {
        this.inflight = null;
      });
    }
    try {
      await this.inflight;
    } catch {
      // non-fatal; return whatever is stored
    }
    return this.search(query, { triggerAutoRefresh: false });
  }

  search(
    query: WebInspirationQueryInput = {},
    options: { triggerAutoRefresh?: boolean } = {},
  ): WebInspirationResponse {
    const stored = this.readFile();
    const updatedMs = stored?.updatedAt ? Date.parse(stored.updatedAt) : NaN;
    const isStale = !stored || stored.items.length === 0 || !Number.isFinite(updatedMs) || Date.now() - updatedMs > STALE_MS;

    if (options.triggerAutoRefresh !== false && isStale && !this.inflight) {
      this.inflight = this.runRefresh()
        .catch(() => {})
        .finally(() => {
          this.inflight = null;
        });
    }

    const allItems = stored?.items ?? [];

    // Compute top-level facets on full dataset
    const fullSiteItems = allItems.filter((i) => i.scope === "full-site");
    const moduleItems = allItems.filter((i) => i.scope === "module");
    const liveItems = allItems.filter((i) => i.carrier === "live-page");
    const screenshotItems = allItems.filter((i) => i.carrier === "screenshot");

    const countBy = (list: readonly WebInspirationItem[], keyFn: (i: WebInspirationItem) => string) => {
      const m = new Map<string, number>();
      for (const it of list) {
        const k = keyFn(it);
        if (k) m.set(k, (m.get(k) ?? 0) + 1);
      }
      return m;
    };

    const fullCatMap = countBy(fullSiteItems, (i) => i.category);
    const modCatMap = countBy(moduleItems, (i) => i.category);
    const sourceCountMap = countBy(allItems, (i) => i.sourceId);

    const styleCountMap = new Map<string, number>();
    for (const it of allItems) {
      for (const s of it.styles) {
        styleCountMap.set(s, (styleCountMap.get(s) ?? 0) + 1);
      }
    }

    const fullSiteCategories: PromptGalleryFacetValue[] = WEB_FULL_SITE_CATEGORIES.map((value) => ({
      value,
      count: fullCatMap.get(value) ?? 0,
    })).filter((f) => f.count > 0);

    const moduleCategories: PromptGalleryFacetValue[] = WEB_MODULE_CATEGORIES.map((value) => ({
      value,
      count: modCatMap.get(value) ?? 0,
    })).filter((f) => f.count > 0);

    const styles: PromptGalleryFacetValue[] = WEB_STYLE_BUCKETS.map((value) => ({
      value,
      count: styleCountMap.get(value) ?? 0,
    })).filter((f) => f.count > 0);

    const sources: WebInspirationSourceStat[] = WEB_INSPIRATION_SOURCES.map((s) => {
      const st = stored?.sourceStatus?.[s.id];
      return {
        id: s.id,
        name: s.name,
        scope: s.scope,
        count: sourceCountMap.get(s.id) ?? 0,
        ...(st ? { ok: st.ok, ...(st.error ? { error: st.error } : {}) } : {}),
      };
    });

    // Apply filters
    let filtered = allItems;
    if (query.scope === "full-site" || query.scope === "module") {
      filtered = filtered.filter((i) => i.scope === query.scope);
    }
    if (query.carrier === "live-page" || query.carrier === "screenshot") {
      filtered = filtered.filter((i) => i.carrier === query.carrier);
    }
    if (query.category?.trim()) {
      const cat = query.category.trim();
      filtered = filtered.filter((i) => i.category === cat);
    }
    if (query.style?.trim()) {
      const st = query.style.trim();
      filtered = filtered.filter((i) => i.styles.includes(st));
    }
    if (query.sourceId?.trim()) {
      const sid = query.sourceId.trim();
      filtered = filtered.filter((i) => i.sourceId === sid);
    }
    if (query.q?.trim()) {
      const q = query.q.trim().toLowerCase();
      filtered = filtered.filter((i) => {
        const hay = [
          i.title,
          i.description,
          i.category,
          i.sourceName,
          ...i.styles,
          ...i.tags,
          i.liveUrl,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
    }

    const ordered =
      query.sort === "random"
        ? seededShuffle(filtered, query.seed ?? Date.now())
        : filtered;

    const limit = Math.min(300, Math.max(1, Math.floor(query.limit ?? 120)));

    return {
      items: ordered.slice(0, limit),
      total: ordered.length,
      scopeCounts: {
        all: allItems.length,
        fullSite: fullSiteItems.length,
        module: moduleItems.length,
      },
      carrierCounts: {
        all: allItems.length,
        livePage: liveItems.length,
        screenshot: screenshotItems.length,
      },
      fullSiteCategories,
      moduleCategories,
      styles,
      sources,
      updatedAt: stored?.updatedAt ?? null,
      refreshing: this.inflight !== null,
    };
  }
}
