import type {
  DailyReport,
  DailyReportKind,
  DailyReportMeta,
  ReportItem,
  ReportSource,
} from "@designpod/canvas-contracts/inspiration";
import { isLoomZhLocale, pickLoomText } from "../../locale-utils.js";
import { USER_DISABLED_SKIP_REASON } from "./source-config.js";
import { AI_SELECT_LIMIT, DAILY_REPORT_SCHEDULE_TIME, DAILY_REPORT_TIMEZONE } from "./sources.js";
import type { DailyReportSourceDef, ScoredItem, SourceFetchResult } from "./types.js";

const WEEKDAYS_ZH = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS_SHORT_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function dateInTimezone(timezone: string, at = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function todayInShanghai(at = new Date()): string {
  return dateInTimezone(DAILY_REPORT_TIMEZONE, at);
}

export function isValidReportDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T00:00:00Z`));
}

export function dateLabelForLocale(
  date: string,
  locale?: string | null,
): { dateLabel: string; weekday: string } {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const dayIdx = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (isLoomZhLocale(locale)) {
    return {
      dateLabel: `${y} 年 ${m} 月 ${d} 日`,
      weekday: WEEKDAYS_ZH[dayIdx] ?? "",
    };
  }
  return {
    dateLabel: `${MONTHS_SHORT_EN[m - 1] ?? m} ${d}, ${y}`,
    weekday: WEEKDAYS_EN[dayIdx] ?? "",
  };
}

export function dateLabelZh(
  date: string,
  locale?: string | null,
): { dateLabel: string; weekday: string } {
  return dateLabelForLocale(date, locale);
}

export function nextIssueLabel(date: string, locale?: string | null): string {
  const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 24 * 3600_000);
  if (isLoomZhLocale(locale)) {
    return `${nextDay.getUTCMonth() + 1} 月 ${nextDay.getUTCDate()} 日 ${DAILY_REPORT_SCHEDULE_TIME}`;
  }
  const monthLabel = MONTHS_SHORT_EN[nextDay.getUTCMonth()] ?? String(nextDay.getUTCMonth() + 1);
  return `${monthLabel} ${nextDay.getUTCDate()} ${DAILY_REPORT_SCHEDULE_TIME}`;
}

function timeLabelForLocale(
  publishedAt: number | null,
  now: number,
  locale?: string | null,
): string | undefined {
  if (publishedAt == null) return undefined;
  const dayMs = 24 * 3600_000;
  const at = new Date(publishedAt);
  const hm = new Intl.DateTimeFormat(isLoomZhLocale(locale) ? "zh-CN" : "en-US", {
    timeZone: DAILY_REPORT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
  const pubDate = dateInTimezone(DAILY_REPORT_TIMEZONE, at);
  const today = dateInTimezone(DAILY_REPORT_TIMEZONE, new Date(now));
  const yesterday = dateInTimezone(DAILY_REPORT_TIMEZONE, new Date(now - dayMs));
  if (pubDate === today) return hm;
  if (pubDate === yesterday) return pickLoomText(locale, `昨天 ${hm}`, `Yesterday ${hm}`);
  const [, m = 0, d = 0] = pubDate.split("-").map(Number);
  return pickLoomText(locale, `${m}月${d}日`, `${MONTHS_SHORT_EN[m - 1] ?? m} ${d}`);
}

function firstSentence(text: string): string {
  const t = (text ?? "").trim();
  if (!t) return "";
  const m = t.match(/^[^。！？.!?\n]{4,120}[。！？.!?]?/);
  return (m ? m[0] : t.slice(0, 120)).trim();
}

export function sourceDisplay(defs: DailyReportSourceDef[]): Record<string, ReportSource> {
  const out: Record<string, ReportSource> = {};
  for (const def of defs) {
    out[def.id] = {
      name: def.name,
      ...(def.domain ? { domain: def.domain } : {}),
      mark: def.mark,
      bg: def.bg,
      fg: def.fg,
    };
  }
  return out;
}

const KICKER_BY_CATEGORY_ZH = { ai: "行业", design: "设计" } as const;
const KICKER_BY_CATEGORY_EN = { ai: "AI", design: "Design" } as const;

export interface ItemOverrides {
  why?: string | undefined;
  whyEn?: string | undefined;
  take?: string | undefined;
  takeEn?: string | undefined;
}

export function toReportItem(
  item: ScoredItem,
  overrides: ItemOverrides,
  now: number,
  locale?: string | null,
): ReportItem {
  const why =
    overrides.why ??
    (() => {
      const s = firstSentence(item.summary);
      if (!s) return undefined;
      return item.lang === "zh" ? s : pickLoomText(locale, `${s}（原文未翻译）`, s);
    })();
  const whyEn =
    overrides.whyEn ??
    (() => {
      if (item.lang !== "zh") return firstSentence(item.summary) || undefined;
      return undefined;
    })();
  const time = timeLabelForLocale(item.publishedAt, now, locale);
  const kicker = isLoomZhLocale(locale)
    ? (KICKER_BY_CATEGORY_ZH[item.category] ?? "资讯")
    : (KICKER_BY_CATEGORY_EN[item.category] ?? "News");
  return {
    id: item.id,
    kicker,
    headline: item.title,
    ...(why ? { why } : {}),
    ...(whyEn ? { whyEn } : {}),
    source: item.source,
    ...(time ? { time } : {}),
    ...(overrides.take ? { take: overrides.take } : {}),
    ...(overrides.takeEn ? { takeEn: overrides.takeEn } : {}),
    ...(item.url ? { href: item.url } : {}),
  };
}

interface LlmPick {
  id: string;
  why?: string;
  whyEn?: string;
  take?: string;
  takeEn?: string;
}
interface LlmSection {
  title?: string;
  label?: string;
  items?: LlmPick[];
}

interface LlmOutput {
  headline?: string;
  headlineEn?: string;
  lede?: string;
  ledeEn?: string;
  takeaways?: Array<{ lead?: string; leadEn?: string; text?: string; textEn?: string } | string>;
  highlights?: LlmPick[];
  sections?: LlmSection[];
  items?: Record<string, { why?: string; whyEn?: string; take?: string; takeEn?: string }>;
  worthALook?: LlmPick[];
}

function buildLlmPrompt(date: string, candidates: ScoredItem[], kind?: DailyReportKind): string {
  const maxCands = kind === "design" ? 28 : 18;
  const lines = candidates.slice(0, maxCands).map(
    (c, i) =>
      `[${i + 1}] id=${c.id}\n标题: ${c.title}\n来源: ${c.originalSource || c.source}${c.alsoFrom.length ? `（另见 ${c.alsoFrom.join("/")}）` : ""}\n摘要: ${(c.summary || "（无）").slice(0, 180)}`,
  );

  if (kind === "design") {
    return [
      `你是一名资深视觉、品牌与产品体验设计主编。今天是 ${date}。下面是来自 18 个国内外设计媒体的候选文章（已限制单源数量以保证多元视角）。`,
      "你的核心任务是做「严选减法」与「趋势归纳」：",
      "1) 严格剔除纯大模型参数/融资/芯片/泛科技八卦等与设计工作无关的水文，只挑选对平面视觉、品牌识别、字体排版、UI/UX 交互、设计系统或 AI 设计工作流真正有启发的好文；",
      "2) 整期只精选 6-8 篇最值得读的文章（宁缺毋滥，不要凑数），并把它们合理分入「highlights（3 篇今日头条）」和「sections（1-2 个设计专题栏目，共 3-5 篇，且不与头条重复）」；",
      "3) 读完这批好文后，横向提炼今天设计圈真正值得关注的共性信号。",
      "请严格只输出一个合法 JSON 对象（不要 markdown 代码块、不要前后解释），字段如下：",
      '- "headline": 今日设计总判断标题（简体中文，≤24字，提炼跨文章趋势，严禁照抄单条原标题）',
      '- "lede": 今日核心综述（简体中文，2 句，点出今日最突出的视觉/交互/设计工作流趋势，不说套话）',
      '- "takeaways": 3 条结构化核心结论，数组，每条 {"lead":"结论关键词 ≤8字","text":"有理有据的设计洞察与实践建议，28-55字"}',
      '- "highlights": 3 篇今日必读头条，数组，每条 {"id":"<候选id>","why":"为什么值得设计师看（≤36字）","take":"可落地的审美/体验启发（≤42字）"}',
      '- "sections": 1-2 个专题栏目，数组，每项 {"title":"栏目名如 视觉与品牌 / 交互与工具","label":"短副标如 3篇精选","items":[{"id":"<候选id>","why":"一句话看点（≤34字）","take":"一句设计启发（≤40字）"}]}',
      "硬性规则：1) 只能引用上面给出的候选 id，且 highlights 与 sections 之间 id 不可重复；2) 严禁编造事实或 URL；3) 字符串内部如需引号一律用中文「」或单引号，严禁出现未转义英文双引号；4) 必须输出合法 JSON。",
      "",
      ...lines,
    ].join("\n");
  }

  return [
    `你是一名资深 AI 产品与技术主编。今天是 ${date}。下面是编号候选资讯（按时效与来源权重初筛）。`,
    "你的任务不是罗列新闻，而是读完所有候选条目后，横向归纳出“今天行业到底发生了什么变化”的清晰结论。",
    "请严格只输出一个合法 JSON 对象（不要 markdown 代码块、不要前后解释），字段如下：",
    '- "headline": 今日总判断标题（简体中文，≤26字，综合多条资讯提炼主线趋势，严禁直接照抄某条新闻原标题）',
    '- "lede": 今日核心综述（简体中文，2-3 句，概括今天最突出的 2-3 个共性趋势或关键转折，不说套话）',
    '- "takeaways": 3-4 条结构化核心结论，数组，每条 {"lead":"结论关键词 ≤8字","text":"跨条归纳的具体判断与可落地启发，30-60字"}',
    '- "highlights": 4 条最值得深读的代表新闻，数组，每条 {"id":"<候选id>","why":"为什么值得关注（≤38字）","take":"编辑点评/对产品工作的启发（≤45字）"}',
    '- "worthALook": 可选 2 条次要但有趣的条目，数组，每条 {"id":"<候选id>","why":"一句话理由（≤32字）"}',
    "硬性规则：1) 只能引用上面给出的候选 id；2) 严禁编造 URL、数字或事实；3) 字符串内部如需引号请一律用中文「」或单引号，严禁出现未转义英文双引号；4) 确保输出是完整合法的 JSON。",
    "",
    ...lines,
  ].join("\n");
}

function extractJson(raw: string): LlmOutput {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("LLM output is not JSON");
  const slice = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(slice) as LlmOutput;
  } catch {
    const repaired = slice
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/[\u0000-\u0019]+/g, " ");
    return JSON.parse(repaired) as LlmOutput;
  }
}

export interface AssembleOptions {
  date: string;
  items: ScoredItem[];
  fetchResults: SourceFetchResult[];
  sources: DailyReportSourceDef[];
  issueNumber: number;
  kind?: DailyReportKind;
  now?: number;
  llm?: ((prompt: string) => Promise<string>) | null;
  repeatDropped?: number;
  locale?: string | null;
}

export async function assembleReport(options: AssembleOptions): Promise<DailyReport> {
  const { date, items, fetchResults, sources, locale } = options;
  const now = options.now ?? Date.now();
  const { dateLabel, weekday } = dateLabelForLocale(date, locale);
  const totalScanned = fetchResults.reduce((n, r) => n + r.items.length, 0);

  const meta: { -readonly [K in keyof DailyReportMeta]: DailyReportMeta[K] } = {
    generatedAt: new Date(now).toISOString(),
    sourcesScanned: fetchResults.length,
    sourceStatus: fetchResults.map((r) => {
      const userDisabled =
        r.skipped === true &&
        (r.error === USER_DISABLED_SKIP_REASON || r.def.skipReason === USER_DISABLED_SKIP_REASON);
      return {
        id: r.def.id,
        name: r.def.name,
        category: r.def.category,
        ok: r.ok,
        itemCount: r.items.length,
        ...(r.error ? { error: r.error } : {}),
        ...(r.fromFixture ? { fromFixture: true } : {}),
        ...(r.skipped ? { skipped: true } : {}),
        ...(userDisabled ? { userDisabled: true } : {}),
      };
    }),
    degraded: true,
    ...(options.repeatDropped ? { repeatDropped: options.repeatDropped } : {}),
  };

  const idSet = new Set(items.map((i) => i.id));
  const overrides = new Map<string, ItemOverrides>();
  let headline =
    items[0]?.title ??
    pickLoomText(locale, "今日暂无可摘录的资讯", "No articles to highlight today");
  let headlineEn: string | undefined = items[0] && items[0].lang !== "zh" ? items[0].title : undefined;
  let lede = items.length
    ? pickLoomText(
        locale,
        `本期从 ${fetchResults.length} 个来源扫描到 ${totalScanned} 条内容，以下按相关度选出。`,
        `Scanned ${totalScanned} items across ${fetchResults.length} sources, ranked by relevance below.`,
      )
    : pickLoomText(
        locale,
        "所有来源今天都没有返回可用条目。",
        "No sources returned usable items today.",
      );
  let ledeEn: string | undefined = items.length
    ? `Scanned ${totalScanned} items across ${fetchResults.length} sources, ranked by relevance below.`
    : "No sources returned usable items today.";
  let highlightIds = items.slice(0, options.kind === "design" ? 3 : 4).map((i) => i.id);
  let worthIds = options.kind === "design" ? [] : items.slice(4, 7).map((i) => i.id);
  let takeaways: DailyReport["takeaways"];
  let llmThemedSections: Array<{ id: string; title: string; label: string; itemIds: string[] }> = [];

  if (options.llm && items.length > 0) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const out = extractJson(await options.llm(buildLlmPrompt(date, items, options.kind)));
        const validPick = (p: LlmPick | undefined): p is LlmPick =>
          !!p && typeof p.id === "string" && idSet.has(p.id);
        const llmHighlights = (out.highlights ?? []).filter(validPick).slice(0, options.kind === "design" ? 4 : 5);
        if (typeof out.headline === "string" && out.headline.trim()) {
          headline = out.headline.trim();
          headlineEn = undefined;
        }
        if (typeof out.headlineEn === "string" && out.headlineEn.trim()) {
          headlineEn = out.headlineEn.trim();
        }
        if (typeof out.lede === "string" && out.lede.trim()) {
          lede = out.lede.trim();
          ledeEn = undefined;
        }
        if (typeof out.ledeEn === "string" && out.ledeEn.trim()) {
          ledeEn = out.ledeEn.trim();
        }
        if (llmHighlights.length >= 2) highlightIds = llmHighlights.map((p) => p.id);
        for (const p of llmHighlights) {
          overrides.set(p.id, { why: p.why, whyEn: p.whyEn, take: p.take, takeEn: p.takeEn });
        }
        if (Array.isArray(out.sections)) {
          const used = new Set(highlightIds);
          llmThemedSections = [];
          for (let idx = 0; idx < out.sections.length; idx += 1) {
            const sec = out.sections[idx];
            if (!sec || typeof sec.title !== "string" || !sec.title.trim()) continue;
            const picks = (sec.items ?? []).filter(validPick).filter((p) => !used.has(p.id)).slice(0, 4);
            if (picks.length === 0) continue;
            for (const p of picks) {
              used.add(p.id);
              overrides.set(p.id, { why: p.why, whyEn: p.whyEn, take: p.take, takeEn: p.takeEn });
            }
            llmThemedSections.push({
              id: `theme-${idx + 1}`,
              title: sec.title.trim(),
              label:
                (typeof sec.label === "string" && sec.label.trim()) ||
                pickLoomText(locale, `${picks.length} 篇精选`, `${picks.length} featured`),
              itemIds: picks.map((p) => p.id),
            });
          }
        }
        for (const [id, v] of Object.entries(out.items ?? {})) {
          if (idSet.has(id) && v && typeof v === "object") {
            overrides.set(id, { why: v.why, whyEn: v.whyEn, take: v.take, takeEn: v.takeEn });
          }
        }
        const llmWorth = (out.worthALook ?? []).filter(validPick).slice(0, 3);
        if (llmWorth.length > 0 && options.kind !== "design") {
          worthIds = llmWorth.map((p) => p.id);
          for (const p of llmWorth) {
            overrides.set(p.id, { ...overrides.get(p.id), why: p.why, whyEn: p.whyEn });
          }
        }
        const parsed = (out.takeaways ?? [])
          .map((t) => (typeof t === "string" ? { lead: "", text: t } : t))
          .filter(
            (t): t is { lead?: string; leadEn?: string; text?: string; textEn?: string } =>
              !!t && typeof t.text === "string" && t.text.trim().length > 0,
          )
          .slice(0, 4)
          .map((t) => ({
            lead: (t.lead ?? "").trim(),
            ...(typeof t.leadEn === "string" && t.leadEn.trim() ? { leadEn: t.leadEn.trim() } : {}),
            text: t.text!.trim(),
            ...(typeof t.textEn === "string" && t.textEn.trim() ? { textEn: t.textEn.trim() } : {}),
          }));
        if (parsed.length) takeaways = parsed;
        meta.degraded = false;
        break;
      } catch (error) {
        meta.degradedReason = `llm: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  } else if (items.length > 0 && !options.llm) {
    meta.degradedReason = "no background model configured";
  }

  const byId = new Map(items.map((i) => [i.id, i]));
  const sortByPublishedDesc = (list: ScoredItem[]): ScoredItem[] =>
    options.kind === "design"
      ? [...list].sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
      : list;

  const highlightItems = sortByPublishedDesc(
    highlightIds
      .map((id) => byId.get(id))
      .filter((i): i is ScoredItem => !!i),
  ).map((i) => toReportItem(i, overrides.get(i.id) ?? {}, now, locale));

  const sectionCapFor = (category: string) => {
    if (category === "design" && options.kind === "design") {
      return Math.max(0, 8 - highlightIds.length);
    }
    if (category === "ai") {
      return Math.max(0, AI_SELECT_LIMIT - highlightIds.length);
    }
    return 10;
  };

  const sectionOf = (id: string, label: string, title: string, category: string, note?: string) => ({
    id,
    label,
    title,
    layout: "list" as const,
    ...(note ? { note } : {}),
    items: items
      .filter((i) => i.category === category && !highlightIds.includes(i.id))
      .slice(0, sectionCapFor(category))
      .map((i) => toReportItem(i, overrides.get(i.id) ?? {}, now, locale)),
  });

  const sections =
    llmThemedSections.length > 0
      ? llmThemedSections.map((sec) => ({
          id: sec.id,
          label: sec.label,
          title: sec.title,
          layout: "list" as const,
          items: sortByPublishedDesc(
            sec.itemIds
              .map((id) => byId.get(id))
              .filter((i): i is ScoredItem => !!i),
          ).map((i) => toReportItem(i, overrides.get(i.id) ?? {}, now, locale)),
        }))
      : [
          sectionOf(
            "ai",
            pickLoomText(locale, "资讯精选", "Featured"),
            pickLoomText(locale, "AI 行业动态", "AI Highlights"),
            "ai",
            pickLoomText(
              locale,
              `从 ${totalScanned} 条中按相关度选出`,
              `Selected by relevance from ${totalScanned} items`,
            ),
          ),
          sectionOf(
            "design",
            pickLoomText(locale, "设计精选", "Featured"),
            pickLoomText(locale, "视觉与产品精选", "Design Highlights"),
            "design",
          ),
        ].filter((s) => s.items.length > 0 && (!options.kind || s.id === options.kind));

  const usedInSections = new Set(sections.flatMap((s) => s.items.map((i) => i.id)));
  const worthALook = worthIds
    .filter((id) => !highlightIds.includes(id) && !usedInSections.has(id))
    .map((id) => byId.get(id))
    .filter((i): i is ScoredItem => !!i)
    .map((i) => toReportItem(i, overrides.get(i.id) ?? {}, now, locale));

  const generatedAtLabel = new Intl.DateTimeFormat(isLoomZhLocale(locale) ? "zh-CN" : "en-US", {
    timeZone: DAILY_REPORT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(now));

  const withSummary = (list: ReportItem[]): ReportItem[] =>
    list.map((r) => ({ ...r, summary: r.summary || byId.get(r.id)?.summary || "" }));

  return {
    id: options.kind ? `${options.kind}-${date}` : date,
    ...(options.kind ? { kind: options.kind } : {}),
    issue: options.issueNumber,
    date,
    dateLabel,
    weekday,
    generatedAt: generatedAtLabel,
    readMinutes: Math.max(1, Math.round(items.length / 8)),
    headline,
    ...(headlineEn ? { headlineEn } : {}),
    lede,
    ...(ledeEn ? { ledeEn } : {}),
    ...(takeaways ? { takeaways } : {}),
    metrics: [
      {
        label: pickLoomText(locale, "精选资讯", "Featured"),
        value: String(items.length),
        unit: `/ ${totalScanned}`,
        trend: "flat",
      },
    ],
    highlights: withSummary(highlightItems),
    sections: sections.map((sec) => ({ ...sec, items: withSummary(sec.items) })),
    next: [],
    ...(worthALook.length ? { worthALook: withSummary(worthALook) } : {}),
    sourcesScanned: fetchResults.length,
    nextIssue: nextIssueLabel(date, locale),
    sources: sourceDisplay(sources),
    meta,
  };
}

function localizeReportItemEn(item: ReportItem): ReportItem {
  let kicker = item.kicker;
  if (kicker === "行业") kicker = "AI";
  else if (kicker === "设计") kicker = "Design";
  else if (kicker === "资讯") kicker = "News";

  let time = item.time;
  if (time) {
    const yesterdayMatch = /^昨天\s+(\d{2}:\d{2})$/.exec(time);
    if (yesterdayMatch) {
      time = `Yesterday ${yesterdayMatch[1]}`;
    } else {
      const mdMatch = /^(\d{1,2})月(\d{1,2})日$/.exec(time);
      if (mdMatch) {
        const m = Number(mdMatch[1]);
        const d = Number(mdMatch[2]);
        time = `${MONTHS_SHORT_EN[m - 1] ?? m} ${d}`;
      }
    }
  }

  const why = item.why?.replace(/（原文未翻译）$/, "");

  return {
    ...item,
    ...(kicker !== undefined ? { kicker } : {}),
    ...(time !== undefined ? { time } : {}),
    ...(why !== undefined ? { why } : {}),
  };
}

/**
 * Localizes structural date/weekday/section/kicker/metric labels on an existing `DailyReport`
 * without mutating stored content or stripping original bilingual fields (`headlineEn`, `ledeEn`, etc.).
 */
export function localizeDailyReport(report: DailyReport, locale?: string | null): DailyReport {
  if (isLoomZhLocale(locale)) return report;

  const dateLabels = isValidReportDate(report.date)
    ? dateLabelForLocale(report.date, locale)
    : { dateLabel: report.dateLabel, weekday: report.weekday };
  const nextIssue = isValidReportDate(report.date)
    ? nextIssueLabel(report.date, locale)
    : report.nextIssue;

  const headline =
    report.headline === "今日暂无可摘录的资讯"
      ? "No articles to highlight today"
      : report.headline;

  let lede = report.lede;
  if (lede === "所有来源今天都没有返回可用条目。") {
    lede = "No sources returned usable items today.";
  } else {
    const scannedMatch = /^本期从\s*(\d+)\s*个来源扫描到\s*(\d+)\s*条内容，以下按相关度选出。$/.exec(
      lede,
    );
    if (scannedMatch) {
      lede = `Scanned ${scannedMatch[2]} items across ${scannedMatch[1]} sources, ranked by relevance below.`;
    }
  }

  const metrics = report.metrics.map((m) =>
    m.label === "精选资讯" ? { ...m, label: "Featured" } : m,
  );

  const sections = report.sections.map((sec) => {
    let label = sec.label;
    if (label === "资讯精选" || label === "设计精选") {
      label = "Featured";
    } else {
      const countMatch = /^(\d+)\s*篇精选$/.exec(label);
      if (countMatch) label = `${countMatch[1]} featured`;
    }

    let title = sec.title;
    if (sec.id === "ai" && title === "AI 行业动态") title = "AI Highlights";
    else if (sec.id === "design" && title === "视觉与产品精选") title = "Design Highlights";

    let note = sec.note;
    if (note) {
      const noteMatch = /^从\s*(\d+)\s*条中按相关度选出$/.exec(note);
      if (noteMatch) note = `Selected by relevance from ${noteMatch[1]} items`;
    }

    return {
      ...sec,
      label,
      title,
      ...(note !== undefined ? { note } : {}),
      items: sec.items.map(localizeReportItemEn),
    };
  });

  return {
    ...report,
    dateLabel: dateLabels.dateLabel,
    weekday: dateLabels.weekday,
    headline,
    lede,
    metrics,
    highlights: report.highlights.map(localizeReportItemEn),
    sections,
    ...(report.worthALook ? { worthALook: report.worthALook.map(localizeReportItemEn) } : {}),
    nextIssue,
  };
}
