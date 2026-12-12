import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  NativeAiBriefItem,
  NativeAiDailyDigestResponse,
  NativeAiTopicDigest,
} from "@designpod/canvas-contracts/inspiration";
import { extractTagBlocks, firstTagRaw, firstTagText } from "../html-xml.js";
import { isLoomZhLocale } from "../../locale-utils.js";
import { decodeHtmlEntities } from "./clean.js";
import { canonicalizeUrl, sha1 } from "./pipeline.js";
import { todayInShanghai } from "./report.js";
import { AGENTS_RADAR_URLS, LEARNPROMPT_URLS } from "./sources.js";

interface StoredNativeAiDateSnapshot {
  date: string;
  generatedAt: string;
  briefItems: NativeAiBriefItem[];
  topicDigests: NativeAiTopicDigest[];
}

interface StoredNativeAiDigestFile {
  updatedAt: string;
  byDate: Record<string, StoredNativeAiDateSnapshot>;
}

const TOPIC_META: Array<{ match: RegExp; slug: string; label: string; labelEn: string; order: number }> = [
  { match: /官方内容追踪/, slug: "official", label: "官方动态追踪", labelEn: "Official Updates", order: 1 },
  { match: /开源趋势/, slug: "opensource", label: "开源趋势", labelEn: "Open-Source Trends", order: 2 },
  { match: /Product Hunt/i, slug: "producthunt", label: "Product Hunt 产品", labelEn: "Product Hunt", order: 3 },
  { match: /Hacker News/i, slug: "hn", label: "HN 社区热议", labelEn: "Hacker News", order: 4 },
  { match: /ArXiv/i, slug: "arxiv", label: "ArXiv 论文", labelEn: "ArXiv Papers", order: 5 },
  { match: /技术社区/, slug: "tech-community", label: "技术社区动态", labelEn: "Tech Community", order: 6 },
  { match: /Agents?\s*生态/i, slug: "agents", label: "Agents 生态", labelEn: "Agents Ecosystem", order: 7 },
  { match: /CLI\s*工具/i, slug: "ai-cli", label: "AI CLI 工具", labelEn: "AI CLI Tools", order: 8 },
  { match: /基础设施/, slug: "infra", label: "AI 基础设施", labelEn: "AI Infrastructure", order: 9 },
];

const TOPIC_LABEL_EN_BY_SLUG: Readonly<Record<string, string>> = Object.fromEntries(
  TOPIC_META.map((row) => [row.slug, row.labelEn]),
);

const HAN_RE = /[\u4e00-\u9fff]/;

function classifyTopic(title: string): { slug: string; label: string; order: number } {
  for (const row of TOPIC_META) {
    if (row.match.test(title)) return row;
  }
  const cleanLabel = title
    .replace(/\s*\d{4}-\d{2}-\d{2}\s*/g, "")
    .replace(/日报|报告/g, "")
    .trim();
  return { slug: sha1(title).slice(0, 8), label: cleanLabel || title, order: 50 };
}

function extractDateFromTitle(title: string, pubDate?: string): string {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(title);
  if (m?.[1]) return m[1];
  if (pubDate) {
    const ts = Date.parse(pubDate);
    if (Number.isFinite(ts)) {
      return todayInShanghai(new Date(ts));
    }
  }
  return todayInShanghai();
}

export function htmlDigestToMarkdown(rawHtml: string): string {
  if (!rawHtml) return "";
  let s = rawHtml
    .replace(/^<!\[CDATA\[/, "")
    .replace(/\]\]>$/, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  // Links first so nested text is preserved
  s = s.replace(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, inner: string) => {
      const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
      const cleanHref = decodeHtmlEntities(href).trim();
      if (!cleanHref || !/^https?:\/\//i.test(cleanHref)) return text;
      return text ? `[${text}](${cleanHref})` : cleanHref;
    },
  );

  // Headings
  s = s.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, inner: string) => `\n# ${stripInline(inner)}\n\n`);
  s = s.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, inner: string) => `\n## ${stripInline(inner)}\n\n`);
  s = s.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, inner: string) => `\n### ${stripInline(inner)}\n\n`);
  s = s.replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, (_m, inner: string) => `\n#### ${stripInline(inner)}\n\n`);

  // Inline emphasis
  s = s.replace(/<(?:strong|b)[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner: string) => {
    const t = stripInline(inner);
    return t ? `**${t}**` : "";
  });
  s = s.replace(/<(?:em|i)[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_m, inner: string) => {
    const t = stripInline(inner);
    return t ? `*${t}*` : "";
  });
  s = s.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
    const t = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
    return t ? `\`${t}\`` : "";
  });

  // Structural blocks
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
    const lines = stripInline(inner)
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.length ? `\n${lines.map((l) => `> ${l}`).join("\n")}\n\n` : "";
  });
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `\n- ${stripInline(inner)}`);
  s = s.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_m, inner: string) => {
    const cells = [...inner.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
      stripInline(c[1] ?? "").replace(/\|/g, " "),
    );
    return cells.length ? `\n| ${cells.join(" | ")} |` : "";
  });
  s = s.replace(/<hr\s*\/?>/gi, "\n---\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>/gi, "\n\n");
  s = s.replace(/<\/(?:ul|ol|table|div|section)>/gi, "\n\n");

  // Strip remaining tags
  s = decodeHtmlEntities(s.replace(/<[^>]+>/g, ""));
  return s
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripInline(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .trim();
}

function extractDigestExcerpt(markdown: string): string {
  const lines = markdown
    .split("\n")
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 24 &&
        !l.startsWith("#") &&
        !l.startsWith(">") &&
        !l.startsWith("|") &&
        !l.startsWith("---") &&
        !l.startsWith("数据来源"),
    );
  const plain = (lines[0] ?? markdown)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.slice(0, 140);
}

function parseLearnPromptDailyBrief(body: string): {
  date: string;
  generatedAt: string;
  items: NativeAiBriefItem[];
} {
  const payload = JSON.parse(body) as {
    generated_at?: string;
    items?: Array<Record<string, unknown>>;
  };
  const generatedAt = typeof payload.generated_at === "string" ? payload.generated_at : new Date().toISOString();
  const parsedTs = Date.parse(generatedAt);
  const date = Number.isFinite(parsedTs) ? todayInShanghai(new Date(parsedTs)) : todayInShanghai();
  const rawList = Array.isArray(payload.items) ? payload.items : [];

  const items: NativeAiBriefItem[] = [];
  const seen = new Set<string>();

  for (const raw of rawList) {
    const primaryItem =
      raw.primary_item && typeof raw.primary_item === "object"
        ? (raw.primary_item as Record<string, unknown>)
        : undefined;
    const firstSrc =
      Array.isArray(raw.sources) && raw.sources[0] && typeof raw.sources[0] === "object"
        ? (raw.sources[0] as Record<string, unknown>)
        : undefined;
    const url = String(raw.primary_url || raw.url || primaryItem?.url || firstSrc?.url || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const canon = canonicalizeUrl(url) || url;
    if (seen.has(canon)) continue;
    seen.add(canon);

    const rawTitleZh = String(
      firstSrc?.title_zh || primaryItem?.title_zh || raw.title_zh || "",
    ).trim();
    const rawTitleEn = String(
      firstSrc?.title_en || primaryItem?.title_en || raw.title_en || "",
    ).trim();
    const fallbackTitle = String(raw.title || primaryItem?.title || firstSrc?.title || "").trim();
    const splitTitle = fallbackTitle.includes(" / ") ? fallbackTitle.split(" / ")[0]?.trim() || fallbackTitle : fallbackTitle;
    const title = rawTitleZh || splitTitle;
    if (!title) continue;

    const reason = String(
      firstSrc?.recommend_reason_zh ||
        primaryItem?.recommend_reason_zh ||
        raw.recommend_reason_zh ||
        (Array.isArray(raw.reasons) ? raw.reasons.join("；") : "") ||
        firstSrc?.summary ||
        "",
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 320);

    const originalSource = String(
      raw.source || firstSrc?.source || primaryItem?.source || raw.source_name || "AI 资讯",
    ).trim();

    const pubStr = String(
      firstSrc?.published_at || primaryItem?.published_at || raw.latest_at || raw.earliest_at || "",
    ).trim();
    const pubMs = pubStr ? Date.parse(pubStr) : NaN;

    const impScore = Number(raw.importance_score ?? raw.score);
    const srcCount = Number(raw.source_count);

    items.push({
      id: String(raw.story_id || sha1(canon)),
      title,
      ...(rawTitleEn && rawTitleEn !== title ? { titleEn: rawTitleEn } : {}),
      reason,
      url,
      originalSource,
      ...(typeof raw.category === "string" && raw.category.trim()
        ? { category: raw.category.trim() }
        : {}),
      ...(typeof raw.importance_label === "string" && raw.importance_label.trim()
        ? { importanceLabel: raw.importance_label.trim() }
        : {}),
      ...(Number.isFinite(impScore) ? { importanceScore: impScore } : {}),
      ...(Number.isFinite(srcCount) && srcCount > 1 ? { sourceCount: srcCount } : {}),
      publishedAt: Number.isFinite(pubMs) ? pubMs : null,
    });
  }

  return { date, generatedAt, items };
}

function parseAgentsRadarDigests(feedXml: string): Map<string, NativeAiTopicDigest[]> {
  const byDate = new Map<string, NativeAiTopicDigest[]>();

  for (const node of extractTagBlocks(feedXml, "item")) {
    const itemXml = node.innerXml;
    const title = decodeHtmlEntities(firstTagText(itemXml, "title")).trim();
    if (!title || /\bDigest\b|\bReport\b|\bTrends\b/i.test(title) || !/[\u4e00-\u9fff]/.test(title)) {
      continue;
    }
    const pubDate = firstTagText(itemXml, "pubDate");
    const date = extractDateFromTitle(title, pubDate);
    const link = firstTagText(itemXml, "link").trim();
    const contentRaw =
      firstTagRaw(itemXml, "content:encoded") || firstTagRaw(itemXml, "description") || "";
    const markdown = htmlDigestToMarkdown(contentRaw);
    if (markdown.length < 120) continue;

    const topic = classifyTopic(title);
    const list = byDate.get(date) ?? [];
    if (list.some((d) => d.slug === topic.slug)) continue;
    const charCount = markdown.length;
    list.push({
      id: `agents-radar:${date}:${topic.slug}`,
      slug: topic.slug,
      label: topic.label,
      fullTitle: title,
      date,
      url: link || AGENTS_RADAR_URLS.feed,
      excerpt: extractDigestExcerpt(markdown),
      markdown,
      charCount,
      readMinutes: Math.max(1, Math.round(charCount / 900)),
    });
    byDate.set(date, list);
  }

  for (const [date, list] of byDate) {
    list.sort((a, b) => {
      const oa = TOPIC_META.find((t) => t.slug === a.slug)?.order ?? 50;
      const ob = TOPIC_META.find((t) => t.slug === b.slug)?.order ?? 50;
      return oa - ob;
    });
    byDate.set(date, list);
  }
  return byDate;
}

async function fetchWithCache(url: string, cacheDir: string, timeoutMs = 15_000): Promise<string | null> {
  const file = path.join(cacheDir, `${sha1(url)}.json`);
  let cached: { etag?: string; lastModified?: string; body?: string } | null = null;
  try {
    cached = JSON.parse(fs.readFileSync(file, "utf8")) as {
      etag?: string;
      lastModified?: string;
      body?: string;
    };
  } catch {
    cached = null;
  }

  const headers: Record<string, string> = {
    "user-agent": "Loom-DailyReport/1.0",
    accept: "application/json, application/rss+xml, text/xml, */*;q=0.8",
  };
  if (cached?.etag) headers["if-none-match"] = cached.etag;
  if (cached?.lastModified) headers["if-modified-since"] = cached.lastModified;

  try {
    const resp = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (resp.status === 304 && typeof cached?.body === "string") {
      return cached.body;
    }
    if (!resp.ok) {
      return typeof cached?.body === "string" ? cached.body : null;
    }
    const body = await resp.text();
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(
        file,
        JSON.stringify({
          fetchedAt: Date.now(),
          ...(resp.headers.get("etag") ? { etag: resp.headers.get("etag") } : {}),
          ...(resp.headers.get("last-modified")
            ? { lastModified: resp.headers.get("last-modified") }
            : {}),
          body,
        }),
        "utf8",
      );
    } catch {
      // best-effort cache write
    }
    return body;
  } catch {
    return typeof cached?.body === "string" ? cached.body : null;
  }
}

export class NativeAiDigestManager {
  private inflight: Promise<void> | null = null;
  private readonly filePath: string;
  private fileCache: { mtimeMs: number; size: number; data: StoredNativeAiDigestFile } | null = null;

  constructor(
    private readonly reportDir: string,
    private readonly cacheDir: string,
  ) {
    this.filePath = path.join(this.reportDir, "native-ai-digest.json");
  }

  private readFile(): StoredNativeAiDigestFile | null {
    try {
      const info = fs.statSync(this.filePath);
      if (
        this.fileCache &&
        this.fileCache.mtimeMs === info.mtimeMs &&
        this.fileCache.size === info.size
      ) {
        return this.fileCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<StoredNativeAiDigestFile>;
      if (!parsed || typeof parsed.byDate !== "object" || !parsed.byDate) return null;
      const data: StoredNativeAiDigestFile = {
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
        byDate: parsed.byDate,
      };
      this.fileCache = { mtimeMs: info.mtimeMs, size: info.size, data };
      return data;
    } catch {
      this.fileCache = null;
      return null;
    }
  }

  private writeFile(data: StoredNativeAiDigestFile): void {
    fs.mkdirSync(this.reportDir, { recursive: true });
    const tmp = `${this.filePath}.${randomUUID().slice(0, 8)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
    fs.renameSync(tmp, this.filePath);
    try {
      const info = fs.statSync(this.filePath);
      this.fileCache = { mtimeMs: info.mtimeMs, size: info.size, data };
    } catch {
      this.fileCache = null;
    }
  }

  private async runRefresh(): Promise<void> {
    const [briefRaw, radarRaw] = await Promise.all([
      fetchWithCache(LEARNPROMPT_URLS.dailyBrief, this.cacheDir, 15_000),
      fetchWithCache(AGENTS_RADAR_URLS.feed, this.cacheDir, 20_000),
    ]);

    const existing = this.readFile();
    const byDate: Record<string, StoredNativeAiDateSnapshot> = {
      ...(existing?.byDate ?? {}),
    };

    if (radarRaw) {
      const digestsByDate = parseAgentsRadarDigests(radarRaw);
      for (const [date, topicDigests] of digestsByDate) {
        const prev = byDate[date];
        byDate[date] = {
          date,
          generatedAt: prev?.generatedAt ?? new Date().toISOString(),
          briefItems: prev?.briefItems ?? [],
          topicDigests,
        };
      }
    }

    if (briefRaw) {
      try {
        const parsed = parseLearnPromptDailyBrief(briefRaw);
        const targetDate = parsed.date;
        const prev = byDate[targetDate];
        // If agents-radar only has yesterday's date (UTC vs CST), share latest available digests cleanly
        const fallbackDigests =
          prev?.topicDigests?.length
            ? prev.topicDigests
            : Object.values(byDate)
                .sort((a, b) => b.date.localeCompare(a.date))
                .find((s) => s.topicDigests.length > 0)?.topicDigests ?? [];
        byDate[targetDate] = {
          date: targetDate,
          generatedAt: parsed.generatedAt,
          briefItems: parsed.items,
          topicDigests: fallbackDigests,
        };
      } catch {
        // ignore invalid brief JSON
      }
    }

    // Keep at most 14 most recent dates
    const sortedDates = Object.keys(byDate).sort().reverse().slice(0, 14);
    const trimmed: Record<string, StoredNativeAiDateSnapshot> = {};
    for (const d of sortedDates) {
      if (byDate[d]) trimmed[d] = byDate[d]!;
    }

    this.writeFile({
      updatedAt: new Date().toISOString(),
      byDate: trimmed,
    });
  }

  async refresh(date?: string, locale?: string | null): Promise<NativeAiDailyDigestResponse> {
    if (!this.inflight) {
      this.inflight = this.runRefresh().finally(() => {
        this.inflight = null;
      });
    }
    try {
      await this.inflight;
    } catch {
      // non-fatal
    }
    return this.get(date, { triggerAutoRefresh: false, locale });
  }

  get(
    date?: string,
    options: { triggerAutoRefresh?: boolean; locale?: string | null } = {},
  ): NativeAiDailyDigestResponse {
    const stored = this.readFile();
    const updatedMs = stored?.updatedAt ? Date.parse(stored.updatedAt) : NaN;
    const isStale = !stored || !Number.isFinite(updatedMs) || Date.now() - updatedMs > 30 * 60_000;
    if (options.triggerAutoRefresh !== false && isStale && !this.inflight) {
      this.inflight = this.runRefresh()
        .catch(() => undefined)
        .finally(() => {
          this.inflight = null;
        });
    }

    const availableDates = Object.keys(stored?.byDate ?? {}).sort().reverse();
    const targetDate =
      (date && stored?.byDate[date] ? date : availableDates[0]) ?? todayInShanghai();
    const snap = stored?.byDate[targetDate];
    const isZh = isLoomZhLocale(options.locale);

    const briefItems: NativeAiBriefItem[] = (snap?.briefItems ?? []).map((item) => {
      if (isZh) return item;
      const cleanTitleEn = item.titleEn?.trim();
      const title = cleanTitleEn && !HAN_RE.test(cleanTitleEn) ? cleanTitleEn : item.title;
      const cleanReasonEn = item.reasonEn?.trim();
      const reason =
        cleanReasonEn && !HAN_RE.test(cleanReasonEn)
          ? cleanReasonEn
          : HAN_RE.test(item.reason || "")
            ? ""
            : item.reason;
      return {
        ...item,
        title,
        reason,
      };
    });

    const topicDigests: NativeAiTopicDigest[] = (snap?.topicDigests ?? []).map((topic) => {
      if (isZh) return topic;
      const labelEn =
        topic.labelEn?.trim() ||
        TOPIC_LABEL_EN_BY_SLUG[topic.slug] ||
        (!HAN_RE.test(topic.label) ? topic.label : topic.slug);
      return {
        ...topic,
        label: labelEn,
        labelEn,
      };
    });

    // If selected date lacks briefItems (e.g. older agents-radar date), keep it empty or show its digests
    return {
      date: targetDate,
      availableDates,
      generatedAt: snap?.generatedAt ?? stored?.updatedAt ?? null,
      briefItems,
      topicDigests,
      refreshing: this.inflight !== null,
    };
  }
}
