import { createHash } from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import type {
  PromptGalleryFacetValue,
  WebInspirationItem,
  WebInspirationQueryInput,
  WebInspirationResponse,
  WebInspirationScope,
  WebInspirationSourceStat,
} from "@loom/contracts/inspiration";
import { resolveWebInspirationMirrorBase } from "../cloud-mirror.js";

const WEB_IMAGE_FILE_RE = /^[a-f0-9]{10,64}\.(?:webp|png|jpe?g|avif|gif)$/i;
const WEB_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
const WEB_IMAGE_MEM_MAX_ENTRIES = 300;
const WEB_IMAGE_MEM_MAX_BYTES = 64 * 1024 * 1024;

function mimeFromImageFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

function extractMirrorImageFilename(imagePath: string | undefined): string | null {
  if (!imagePath) return null;
  const trimmed = imagePath.trim().replace(/^\/+/, "");
  const name = trimmed.startsWith("images/") ? trimmed.slice("images/".length) : trimmed;
  return WEB_IMAGE_FILE_RE.test(name) ? name : null;
}

export interface CloudWebInspirationManifest {
  readonly schemaVersion: 1;
  readonly updatedAt: string;
  readonly facets?: {
    readonly fullSiteCategories: readonly string[];
    readonly moduleCategories: readonly string[];
    readonly styles: readonly string[];
  };
  readonly items: WebInspirationItem[];
  readonly sourceStatus?: Record<string, { ok: boolean; error?: string }>;
}

interface WebSourceDef {
  readonly id: string;
  readonly name: string;
  readonly scope: WebInspirationScope;
  readonly url: string;
  readonly parse: (html: string, fetchedAt: number) => WebInspirationItem[];
}

interface StoredWebInspirationFile {
  readonly schemaVersion?: number;
  readonly updatedAt: string;
  readonly items: WebInspirationItem[];
  readonly sourceStatus: Record<string, { ok: boolean; error?: string }>;
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FETCH_TIMEOUT_MS = 12_000;
const STALE_MS = 6 * 60 * 60_000;

export const WEB_FULL_SITE_CATEGORIES = [
  "AI 产品",
  "SaaS 工具",
  "开发与科技",
  "金融与 Web3",
  "电商与消费",
  "创意机构",
  "个人作品集",
  "建站模板",
  "健康与生活",
  "教育与内容",
  "建筑与空间",
  "产品落地页",
] as const;

export const WEB_MODULE_CATEGORIES = [
  "Hero 首屏",
  "导航栏",
  "Bento 网格",
  "特性展示",
  "定价页",
  "CTA 行动召唤",
  "页脚",
  "用户评价与信任",
  "FAQ 与表单联系",
  "登录与注册",
  "关于与团队",
  "404 与空状态",
  "动态 Shader",
  "背景纹理",
  "OG 社交卡片",
  "品牌社媒视觉",
  "3D 与动效",
  "UI 交互组件",
  "移动端界面",
  "图标字体与品牌",
] as const;

export const BRAND_INSPIRATION_CATEGORIES = [
  "新品与功能发布",
  "品牌与活动海报",
  "数据与融资里程碑",
  "OG 社交分享卡",
  "封面与社媒头图",
  "Logo 与字体",
] as const;

export const WEB_STYLE_BUCKETS = [
  "极简留白",
  "暗黑科技",
  "创意动效",
  "3D 立体",
  "编辑杂志",
  "毛玻璃",
  "色彩鲜明",
  "复古排版",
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

export interface WebInspirationServiceOptions {
  readonly fileName?: string;
  readonly imageApiPrefix?: string;
  readonly mirrorBaseResolver?: () => string | null;
  readonly canonicalFullSiteCategories?: readonly string[];
  readonly canonicalModuleCategories?: readonly string[];
  readonly disableInlineFallback?: boolean;
}

export class WebInspirationService {
  private readonly filePath: string;
  private readonly thumbsDir: string;
  private readonly imageApiPrefix: string;
  private readonly mirrorBaseResolver: () => string | null;
  private readonly canonicalFullSiteCategories: readonly string[];
  private readonly canonicalModuleCategories: readonly string[];
  private readonly disableInlineFallback: boolean;
  private inflight: Promise<void> | null = null;
  private fileCache: { mtimeMs: number; size: number; data: StoredWebInspirationFile } | null = null;
  private imageMem = new Map<string, { contentType: string; body: Buffer }>();
  private imageMemBytes = 0;
  private imageInflight = new Map<string, Promise<{ contentType: string; body: Buffer } | null>>();

  constructor(private readonly dataDir: string, options: WebInspirationServiceOptions = {}) {
    this.filePath = path.join(this.dataDir, options.fileName ?? "web-inspiration.json");
    this.thumbsDir = path.join(this.dataDir, "thumbs");
    this.imageApiPrefix = (options.imageApiPrefix ?? "/api/loom/inspiration/web/image").replace(/\/+$/, "");
    this.mirrorBaseResolver = options.mirrorBaseResolver ?? resolveWebInspirationMirrorBase;
    this.canonicalFullSiteCategories = options.canonicalFullSiteCategories ?? WEB_FULL_SITE_CATEGORIES;
    this.canonicalModuleCategories = options.canonicalModuleCategories ?? WEB_MODULE_CATEGORIES;
    this.disableInlineFallback = options.disableInlineFallback === true;
  }

  private rememberImage(filename: string, val: { contentType: string; body: Buffer }): void {
    const prev = this.imageMem.get(filename);
    if (prev) {
      this.imageMemBytes -= prev.body.byteLength;
      this.imageMem.delete(filename);
    }
    this.imageMem.set(filename, val);
    this.imageMemBytes += val.body.byteLength;
    while (
      this.imageMem.size > WEB_IMAGE_MEM_MAX_ENTRIES ||
      this.imageMemBytes > WEB_IMAGE_MEM_MAX_BYTES
    ) {
      const oldest = this.imageMem.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.imageMemBytes -= this.imageMem.get(oldest)!.body.byteLength;
      this.imageMem.delete(oldest);
    }
  }

  private async fetchCloudManifest(): Promise<StoredWebInspirationFile | null> {
    const mirrorBase = this.mirrorBaseResolver();
    if (!mirrorBase) return null;
    try {
      const res = await fetch(`${mirrorBase}/index.json`, {
        signal: AbortSignal.timeout(10_000),
        headers: { accept: "application/json" },
      });
      if (!res.ok) return null;
      const parsed = (await res.json()) as Partial<CloudWebInspirationManifest>;
      if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) return null;
      return {
        schemaVersion: 1,
        updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt ? parsed.updatedAt : new Date().toISOString(),
        items: parsed.items,
        sourceStatus: parsed.sourceStatus ?? {},
      };
    } catch {
      return null;
    }
  }

  /**
   * On-demand read-through image cache for web inspiration thumbnails:
   * 1. In-memory LRU
   * 2. Local disk cache (populated lazily only for thumbnails the user previews)
   * 3. Shared cloud mirror (`${mirrorBase}/images/${filename}`), written through to disk
   * 4. Original upstream `thumbnailUrl` fallback if cloud mirror misses
   */
  async getImage(filename: string): Promise<{ contentType: string; body: Buffer } | null> {
    if (!WEB_IMAGE_FILE_RE.test(filename)) return null;
    const hit = this.imageMem.get(filename);
    if (hit) {
      this.rememberImage(filename, hit);
      return hit;
    }
    const existing = this.imageInflight.get(filename);
    if (existing) return existing;

    const task = this.loadImage(filename).finally(() => {
      this.imageInflight.delete(filename);
    });
    this.imageInflight.set(filename, task);
    return task;
  }

  private async loadImage(filename: string): Promise<{ contentType: string; body: Buffer } | null> {
    const diskPath = path.join(this.thumbsDir, filename);
    try {
      const body = await fsPromises.readFile(diskPath);
      if (body.byteLength > 0 && body.byteLength <= WEB_IMAGE_MAX_BYTES) {
        const val = { contentType: mimeFromImageFilename(filename), body };
        this.rememberImage(filename, val);
        return val;
      }
    } catch {
      // disk miss — fetch online on demand
    }

    const mirrorBase = this.mirrorBaseResolver();
    const candidates: string[] = [];
    if (mirrorBase) {
      candidates.push(`${mirrorBase}/images/${encodeURIComponent(filename)}`);
    }
    const stored = this.readFile();
    const matched = stored?.items.find((it) => extractMirrorImageFilename(it.imagePath) === filename);
    if (matched?.thumbnailUrl && /^https?:\/\//i.test(matched.thumbnailUrl)) {
      candidates.push(matched.thumbnailUrl);
    }

    for (const url of candidates) {
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(10_000),
          referrerPolicy: "no-referrer",
          headers: {
            Accept: "image/avif,image/webp,image/*;q=0.8",
            "User-Agent": USER_AGENT,
          },
        });
        if (!res.ok) continue;
        const ct = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
        if (ct && (!ct.startsWith("image/") || ct === "image/svg+xml")) continue;
        const body = Buffer.from(await res.arrayBuffer());
        if (body.byteLength === 0 || body.byteLength > WEB_IMAGE_MAX_BYTES) continue;
        const val = { contentType: ct.startsWith("image/") ? ct : mimeFromImageFilename(filename), body };
        this.rememberImage(filename, val);
        try {
          await fsPromises.mkdir(this.thumbsDir, { recursive: true });
          await fsPromises.writeFile(diskPath, body);
        } catch {
          // best-effort disk write-through
        }
        return val;
      } catch {
        // try next candidate
      }
    }
    return null;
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
    // Cloud-first bootstrap/sync: load curated catalog directly from the shared cloud mirror
    // so fresh desktop installs get instant results without crawling overseas sites directly.
    const cloud = await this.fetchCloudManifest();
    if (cloud && cloud.items.length > 0) {
      this.writeFile(cloud);
      return;
    }

    const existing = this.readFile();
    // Never overwrite a populated local curated catalog when the cloud mirror is unreachable,
    // and never fall back to legacy web scrapers for dedicated non-web catalogs (e.g. brand).
    if (this.disableInlineFallback || (existing && existing.items.length > 0)) {
      return;
    }

    const now = Date.now();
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

    // Deduplicate across sources by thumbnail or liveUrl+scope/module-category
    const seen = new Set<string>();
    const deduped: WebInspirationItem[] = [];
    for (const item of collected) {
      const ns = item.scope === "module" ? `module:${item.category}` : "full-site";
      const key = `${ns}:${normalizeUrlKey(item.liveUrl || item.thumbnailUrl)}`;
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

    const buildOrderedFacets = (
      canonical: readonly string[],
      counts: ReadonlyMap<string, number>,
    ): PromptGalleryFacetValue[] => {
      const seen = new Set<string>();
      const ordered: PromptGalleryFacetValue[] = [];
      for (const value of canonical) {
        const count = counts.get(value) ?? 0;
        if (count > 0) {
          ordered.push({ value, count });
          seen.add(value);
        }
      }
      const extras: PromptGalleryFacetValue[] = [];
      for (const [value, count] of counts.entries()) {
        if (!seen.has(value) && count > 0) {
          extras.push({ value, count });
        }
      }
      extras.sort((a, b) => b.count - a.count);
      return [...ordered, ...extras];
    };

    const fullSiteCategories = buildOrderedFacets(this.canonicalFullSiteCategories, fullCatMap);
    const moduleCategories = buildOrderedFacets(this.canonicalModuleCategories, modCatMap);
    const styles = buildOrderedFacets(WEB_STYLE_BUCKETS, styleCountMap);

    const sourceMeta = new Map<string, { name: string; scope: WebInspirationScope }>();
    for (const it of allItems) {
      if (!sourceMeta.has(it.sourceId)) {
        sourceMeta.set(it.sourceId, { name: it.sourceName || it.sourceId, scope: it.scope });
      }
    }
    const sources: WebInspirationSourceStat[] = [...sourceMeta.entries()]
      .map(([id, meta]) => {
        const st = stored?.sourceStatus?.[id];
        return {
          id,
          name: meta.name,
          scope: meta.scope,
          count: sourceCountMap.get(id) ?? 0,
          ...(st ? { ok: st.ok, ...(st.error ? { error: st.error } : {}) } : {}),
        };
      })
      .sort((a, b) => b.count - a.count);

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

    const offset = Math.max(0, Math.floor(query.offset ?? 0));
    const limit = Math.min(300, Math.max(1, Math.floor(query.limit ?? 120)));
    const resolvedItems = ordered.slice(offset, offset + limit).map((item) => {
      const filename = extractMirrorImageFilename(item.imagePath);
      if (!filename) return item;
      return {
        ...item,
        thumbnailUrl: `${this.imageApiPrefix}/${encodeURIComponent(filename)}`,
      };
    });

    return {
      items: resolvedItems,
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
