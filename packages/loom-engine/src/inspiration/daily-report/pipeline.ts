import { createHash } from "node:crypto";
import { cleanSummary } from "./clean.js";
import {
  type DailyReportSourceClass,
  PRIMARY_SOURCE_CLASSES,
  type RawItem,
  type ScoredItem,
  SOURCE_CLASS_PRIORITY,
} from "./types.js";

export function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

export function canonicalizeUrl(url: string): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed.startsWith("//") ? `https:${trimmed}` : trimmed);
    if (u.protocol === "http:") u.protocol = "https:";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    u.hash = "";
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.replace(/\/+$/, "");
    }
    const drop =
      /^(utm_|ref$|ref_|fbclid|gclid|spm|source$|src$|position$|partner$|campaign_date$|mc_cid$|mc_eid$|gi$|sk$|igshid$|si$)/i;
    for (const key of [...u.searchParams.keys()]) {
      if (drop.test(key)) u.searchParams.delete(key);
    }
    u.searchParams.sort();
    let out = u.toString();
    if (out.endsWith("/") && u.pathname === "/" && !u.search) out = out.slice(0, -1);
    return out;
  } catch {
    return trimmed;
  }
}

export function registrableDomain(url: string): string {
  try {
    const host = new URL(url.startsWith("//") ? `https:${url}` : url).hostname.toLowerCase();
    const parts = host.split(".").filter(Boolean);
    if (parts.length <= 2) return host;
    const multi = new Set(["co.uk", "com.cn", "co.jp", "com.au", "github.io", "blogspot.com"]);
    const last2 = parts.slice(-2).join(".");
    const last3 = parts.slice(-3).join(".");
    if (multi.has(last2) && parts.length >= 3) return last3;
    if (last2 === "github.io") return last3;
    return last2;
  } catch {
    return "";
  }
}

export function normalizeTitleKey(title: string): string {
  return (title ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function guessLang(text: string): "zh" | "en" | "other" {
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ASCII check
  if (/^[\x00-\x7f]*$/.test(text)) return "en";
  return "other";
}

export function stripHtml(html: string, limit = 600): string {
  return cleanSummary(html, limit);
}

function trigrams(text: string): Set<string> {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const compact = normalized.replace(/\s+/g, "");
  const grams = new Set<string>();
  if (compact.length <= 3) {
    if (compact) grams.add(compact);
    return grams;
  }
  for (let i = 0; i <= compact.length - 3; i += 1) {
    grams.add(compact.slice(i, i + 3));
  }
  return grams;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const g of a) if (b.has(g)) inter += 1;
  return inter / (a.size + b.size - inter);
}

const KEY_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "your", "about", "after", "over", "more", "than",
  "have", "has", "how", "why", "what", "new", "now", "its", "are", "was", "will", "says", "said", "just",
  "ai", "agent", "agents", "model", "models", "launch", "launches", "release", "releases", "show", "using",
  "hn", "open", "source", "tool", "tools", "design", "data", "files", "initiated", "voluntary",
]);
const ZH_EVENT_MAP: Array<[RegExp, string]> = [
  [/破产/, "bankruptcy"], [/收购/, "acquisition"], [/融资/, "funding"], [/裁员/, "layoffs"], [/开源/, "opensource"],
];
const ZH_ENTITY_MAP: Array<[RegExp, string]> = [
  [/谷歌/, "@google"], [/微软/, "@microsoft"], [/英伟达/, "@nvidia"], [/苹果/, "@apple"],
  [/亚马逊/, "@amazon"], [/深度求索/, "@deepseek"], [/阿里/, "@alibaba"], [/腾讯/, "@tencent"],
  [/字节/, "@bytedance"], [/月之暗面/, "@kimi"], [/智谱/, "@zhipu"],
];
const EN_EVENT_MAP: Array<[RegExp, string]> = [
  [/\bbankrupt(cy)?\b/i, "bankruptcy"], [/\bacqui(re|res|red|sition|hire)\b/i, "acquisition"],
  [/\b(raises?|funding)\b/i, "funding"], [/\blay\s?offs?\b/i, "layoffs"],
];

export function titleKeyTokens(title: string): Set<string> {
  const out = new Set<string>();
  const t = title ?? "";
  for (const m of t.matchAll(/[A-Za-z][A-Za-z0-9.+\-]*[A-Za-z0-9]|\d+/g)) {
    const raw = m[0];
    const low = raw.toLowerCase().replace(/\.$/, "");
    if (KEY_STOPWORDS.has(low) || low.length < 3 || /^\d+$/.test(low)) continue;
    const entity = (/[A-Z]/.test(raw[0]!) && raw.length >= 3) || /[.\d]/.test(raw);
    out.add(entity ? `@${low}` : low);
  }
  for (const [re, key] of [...ZH_EVENT_MAP, ...EN_EVENT_MAP]) if (re.test(t)) out.add(`#${key}`);
  for (const [re, key] of ZH_ENTITY_MAP) if (re.test(t)) out.add(key);
  return out;
}

export function sameStory(a: Set<string>, b: Set<string>): boolean {
  let entity = false;
  let shared = 0;
  for (const tok of a) {
    if (!b.has(tok)) continue;
    shared += 1;
    if (tok.startsWith("@")) entity = true;
  }
  return entity && shared >= 2;
}

export interface DedupeOptions {
  classBySource?: Record<string, DailyReportSourceClass | undefined>;
}

function classRank(source: string, classBySource?: DedupeOptions["classBySource"]): number {
  const cls = classBySource?.[source];
  return cls ? SOURCE_CLASS_PRIORITY[cls] : 4.5;
}

export function dedupeItems(items: RawItem[], options: DedupeOptions = {}): ScoredItem[] {
  const clusters: Array<{ rep: ScoredItem; grams: Set<string>; keys: Set<string> }> = [];
  const rank = (source: string) => classRank(source, options.classBySource);
  for (const item of items) {
    const grams = trigrams(item.title);
    const keys = titleKeyTokens(item.title);
    let target: (typeof clusters)[number] | null = null;
    const titleKey = normalizeTitleKey(item.title);
    const domain = registrableDomain(item.canonUrl || item.url);
    for (const cluster of clusters) {
      const sameUrl = !!(item.canonUrl && item.canonUrl === cluster.rep.canonUrl);
      const sameTitleDomain = !!(
        titleKey &&
        domain &&
        titleKey === normalizeTitleKey(cluster.rep.title) &&
        domain === registrableDomain(cluster.rep.canonUrl || cluster.rep.url)
      );
      if (sameUrl || sameTitleDomain || jaccard(grams, cluster.grams) >= 0.6 || sameStory(keys, cluster.keys)) {
        target = cluster;
        break;
      }
    }
    if (!target) {
      clusters.push({ rep: { ...item, score: 0, alsoFrom: [] }, grams, keys });
    } else {
      const rep = target.rep;
      const itemRank = rank(item.source);
      const repRank = rank(rep.source);
      const better =
        itemRank !== repRank
          ? itemRank < repRank
          : (!rep.summary && !!item.summary) ||
            (!rep.image && !!item.image) ||
            (item.points ?? 0) > (rep.points ?? 0);
      for (const k of keys) target.keys.add(k);
      if (better) {
        const alsoFrom = [rep.source, ...rep.alsoFrom].filter((s, i, arr) => s !== item.source && arr.indexOf(s) === i);
        target.rep = {
          ...item,
          summary: item.summary || rep.summary,
          ...(item.image || rep.image ? { image: item.image || rep.image } : {}),
          ...((item.points ?? rep.points) != null ? { points: item.points ?? rep.points } : {}),
          score: 0,
          alsoFrom,
        };
      } else if (!rep.alsoFrom.includes(item.source) && item.source !== rep.source) {
        rep.alsoFrom.push(item.source);
      }
    }
  }
  return clusters.map((c) => c.rep);
}

const DAY_MS = 24 * 3600_000;
export const RECENT_WINDOW_HOURS = 24;
export const DESIGN_RECENT_WINDOW_HOURS = 24 * 7; // 7 days so weekly design journals (NN/g, Smashing, etc.) qualify

export function filterRecentItems<T extends { publishedAt: number | null }>(
  items: T[],
  options: { date?: string; now?: number; hours?: number } = {},
): T[] {
  const now = options.now ?? Date.now();
  const hours = options.hours ?? RECENT_WINDOW_HOURS;
  const dayEnd = options.date ? Date.parse(`${options.date}T00:00:00+08:00`) + DAY_MS : now;
  const end = Math.min(now, Number.isFinite(dayEnd) ? dayEnd : now);
  const start = end - hours * 3600_000;
  return items.filter((i) => i.publishedAt == null || (i.publishedAt >= start && i.publishedAt <= end + 3600_000));
}

const RELEASE_NOTE_PATTERNS: RegExp[] = [
  /release\s*notes?/i,
  /change\s*log/i,
  /what'?s\s+new\s+in\s+v?\d/i,
  /更新日志/,
  /版本更新/,
  /发布说明/,
  /\bv\d+\.\d+(\.\d+)?\b/i,
  /^\s*(version\s+)?\d+\.\d+\.\d+\b/i,
  /^(?:released?\s*:?\s+)?(?:@[a-z0-9][\w.-]*\/)?[a-z][\w.-]*\s+v?\d+\.\d+(?:\.\d+)?(?:\s*(?:[-:–—]\s*)?(?:is\s+out|released?|available|now\s+available|changelog|release\s*notes?|what'?s\s+new)\b.*)?\s*$/i,
];

const LOW_QUALITY_PATTERNS: RegExp[] = [
  /sponsored|\bsponsor\b|\bdeals?\b|\bdiscount\b|% off|coupon|giveaway|black friday|prime day/i,
  /\bbest\s+.+\s+(deals?|to buy)\b|\bbuying guide\b|\bhow to watch\b|\bwordle\b/i,
  /we'?re hiring|\bjob(s)? board\b|\bwebinar\b|register now/i,
  /^(welcome to|欢迎来到)/i,
  /招聘|优惠|折扣|限时|福利|抽奖|报名|直播预告|广告|推广|赞助|免费领|课程|征集|大赛|征稿|实战营|训练营|创意赛/,
  /彻底告别|一键搞定|吊打|封神|太强了|必备神器|保姆级/,
];

export function isLowQualityTitle(title: string): boolean {
  const t = (title ?? "").trim();
  if (t.length < 8) return true;
  return LOW_QUALITY_PATTERNS.some((re) => re.test(t));
}

export function isReleaseNoteTitle(title: string): boolean {
  return RELEASE_NOTE_PATTERNS.some((re) => re.test(title ?? ""));
}

const AI_CROSSOVER = /\b(ai|aigc|llm|gpt|agents?|genai|machine learning|claude|gemini|midjourney)\b|人工智能|大模型|智能体|生成式|AIGC/i;

export function tagDesignAiCrossover<T extends RawItem>(item: T): T {
  if (item.category !== "design" || item.tag === "design-ai") return item;
  return AI_CROSSOVER.test(`${item.title} ${item.summary}`) ? { ...item, tag: "design-ai" } : item;
}

export const DEFAULT_INTEREST_KEYWORDS = [
  "ai", "aigc", "agent", "agents", "llm", "gpt", "claude", "gemini", "codex",
  "diffusion", "video model", "image model", "figma", "design tool",
  "设计", "模板", "品牌", "字体", "排版", "智能体", "大模型", "生成式",
];

export const DESIGN_INTEREST_KEYWORDS = [
  "设计", "视觉", "品牌", "字体", "排版", "插画", "海报", "交互", "体验", "界面",
  "色彩", "动效", "包装", "设计系统", "创意", "平面", "图标", "网页设计", "作品集",
  "figma", "typography", "branding", "identity", "packaging", "illustration", "editorial",
  "design system", "ui", "ux", "interface", "motion", "interaction", "graphic", "visual",
  "product design", "design tool", "layout", "css", "accessibility", "prototype",
];

const PURE_AI_TECH_NOISE_RE =
  /\b(llm|benchmark|sota|arxiv|open[- ]?weights?|inference|gpu|cuda|token|financing|valuation)\b|大模型|融资|估值|算力|推理引擎|黑马|芯片|开源模型/i;
const DESIGN_CRAFT_RE =
  /设计|视觉|品牌|字体|排版|插画|交互|体验|界面|色彩|动效|包装|海报|审美|构图|创意|figma|typography|branding|ux|ui|design|visual|illustration|interface|layout|motion|creative|art/i;

export interface ScoreOptions {
  now?: number;
  weightBySource?: Record<string, number>;
  keywords?: string[];
  mode?: "ai" | "design";
}

export function scoreItem(item: ScoredItem, options: ScoreOptions = {}): number {
  const now = options.now ?? Date.now();
  const isDesignMode = options.mode === "design" || item.category === "design";
  const published = item.publishedAt ?? now - 36 * 3600_000;
  const ageHours = Math.max(0, (now - published) / 3600_000);
  // Design editorial sources publish weekly; use a 72h half-life so fresh items rank higher
  // without burying 2-5 day old high-craft essays from NN/g, Smashing, or Design Observer.
  const recencyHalfLifeHours = isDesignMode ? 72 : 12;
  const recency = 0.5 ** (ageHours / recencyHalfLifeHours);
  const sourceWeight = options.weightBySource?.[item.source] ?? 0.7;
  const engagementBase = item.points ?? item.comments ?? 0;
  const engagement = Math.min(1, Math.log10(1 + engagementBase) / 2.5);
  const haystack = `${item.title} ${item.summary}`.toLowerCase();
  const keywords = options.keywords ?? (isDesignMode ? DESIGN_INTEREST_KEYWORDS : DEFAULT_INTEREST_KEYWORDS);
  const hits = keywords.filter((k) => haystack.includes(k.toLowerCase())).length;
  const interest = Math.min(1, hits / 3);
  const multiSource = Math.min(1, item.alsoFrom.length / 2);
  const undatedPenalty = item.publishedAt == null ? 0.65 : 1;
  // Prevent generic AI hype / model gossip from hijacking the Design Daily Report
  const offTopicPenalty =
    isDesignMode && PURE_AI_TECH_NOISE_RE.test(haystack) && !DESIGN_CRAFT_RE.test(item.title)
      ? 0.32
      : 1;
  return (
    undatedPenalty *
    offTopicPenalty *
    (0.28 * recency + 0.27 * sourceWeight + 0.15 * engagement + 0.25 * interest + 0.05 * multiSource)
  );
}

export interface SelectionStats {
  classCounts: Record<string, number>;
  primaryCount: number;
  primaryTarget: number;
  primaryShortfall: number;
  zhMediaCount: number;
  aiCount: number;
}

export interface SelectOptions extends ScoreOptions {
  limit?: number;
  perSourceCap?: number;
  capBySource?: Record<string, number | undefined>;
  classBySource?: Record<string, DailyReportSourceClass | undefined>;
  zhMediaCap?: number;
  primaryFloor?: number;
  stats?: SelectionStats;
}

export function selectTopItems(items: RawItem[], options: SelectOptions = {}): ScoredItem[] {
  const limit = options.limit ?? 30;
  const fallbackCap = options.perSourceCap ?? Number.POSITIVE_INFINITY;
  const classOf = (i: ScoredItem) => options.classBySource?.[i.source];
  const capOf = (i: ScoredItem) => options.capBySource?.[i.source] ?? fallbackCap;
  const zhCap = options.zhMediaCap ?? Number.POSITIVE_INFINITY;
  const isPrimary = (i: ScoredItem) => {
    const c = classOf(i);
    return i.category === "ai" && !!c && PRIMARY_SOURCE_CLASSES.includes(c);
  };
  const isZh = (i: ScoredItem) => i.category === "ai" && classOf(i) === "media-zh";

  const perSource = new Map<string, number>();
  let zhCount = 0;
  const capKey = (i: ScoredItem) => `${i.category}:${i.source}`;
  const eligible = (i: ScoredItem) =>
    (perSource.get(capKey(i)) ?? 0) < capOf(i) && (!isZh(i) || zhCount < zhCap);
  const take = (i: ScoredItem) => {
    perSource.set(capKey(i), (perSource.get(capKey(i)) ?? 0) + 1);
    if (isZh(i)) zhCount += 1;
  };
  const release = (i: ScoredItem) => {
    perSource.set(capKey(i), (perSource.get(capKey(i)) ?? 1) - 1);
    if (isZh(i)) zhCount -= 1;
  };
  const scored = dedupeItems(items, options.classBySource ? { classBySource: options.classBySource } : {}).map(
    (item) => ({
      ...item,
      score: scoreItem(item, options),
    }),
  );
  scored.sort((a, b) => b.score - a.score);

  const floors: Array<[string, number]> = [
    ["ai", 8],
    ["design", 5],
  ];
  let picked: ScoredItem[] = [];
  const pickedIds = new Set<string>();
  for (const [category, floor] of floors) {
    let count = 0;
    for (const item of scored) {
      if (count >= floor) break;
      if (item.category !== category || pickedIds.has(item.id) || !eligible(item)) continue;
      take(item);
      picked.push(item);
      pickedIds.add(item.id);
      count += 1;
    }
  }
  for (const item of scored) {
    if (picked.length >= limit) break;
    if (pickedIds.has(item.id) || !eligible(item)) continue;
    take(item);
    picked.push(item);
    pickedIds.add(item.id);
  }

  const floor = options.primaryFloor ?? 0;
  const aiCount = picked.filter((i) => i.category === "ai").length;
  const target = Math.ceil(floor * aiCount);
  let primaryCount = picked.filter(isPrimary).length;
  if (primaryCount < target) {
    const candidates = scored.filter((i) => isPrimary(i) && !pickedIds.has(i.id));
    for (const cand of candidates) {
      if (primaryCount >= target) break;
      if (!eligible(cand)) continue;
      const victim = [...picked].reverse().find((i) => i.category === "ai" && !isPrimary(i));
      if (!victim) break;
      release(victim);
      pickedIds.delete(victim.id);
      picked = picked.filter((i) => i !== victim);
      take(cand);
      picked.push(cand);
      pickedIds.add(cand.id);
      primaryCount += 1;
    }
    picked.sort((a, b) => b.score - a.score);
  }

  if (options.stats) {
    const ai = picked.filter((i) => i.category === "ai");
    const classCounts: Record<string, number> = {};
    for (const i of ai) {
      const c = classOf(i) ?? "other";
      classCounts[c] = (classCounts[c] ?? 0) + 1;
    }
    Object.assign(options.stats, {
      classCounts,
      primaryCount,
      primaryTarget: target,
      primaryShortfall: Math.max(0, target - primaryCount),
      zhMediaCount: ai.filter(isZh).length,
      aiCount: ai.length,
    } satisfies SelectionStats);
  }
  return picked;
}
