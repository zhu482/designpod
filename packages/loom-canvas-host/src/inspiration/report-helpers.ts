import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  DailyReportTakeaway,
  ReportItem,
  ReportSource,
} from "@loom/contracts";

export type ReportLang = "zh" | "en";

export const KINDS: DailyReportKind[] = ["design", "ai"];
export const KIND_LABEL: Record<DailyReportKind, string> = { design: "设计日报", ai: "AI 日报" };
export const KIND_LABEL_EN: Record<DailyReportKind, string> = { design: "Design Daily", ai: "AI Daily" };

const HAN_RE = /[\u4e00-\u9fff]/;

export function hasChinese(s: string | undefined): boolean {
  return Boolean(s && HAN_RE.test(s));
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  raquo: "»",
  laquo: "«",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function cleanText(s: string | undefined): string | undefined {
  if (s == null) return s;
  let out = s;
  for (let pass = 0; pass < 2 && /&(#x?[0-9a-f]+|[a-z]+);/i.test(out); pass++) {
    out = out.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      return NAMED[e.toLowerCase()] ?? m;
    });
  }
  return out.replace(/\s*Continue reading on[\s\S]*?(»|&raquo;)?\s*$/i, "").trim();
}

export function itemTitles(item: ReportItem, lang: ReportLang = "zh"): { title: string; original?: string } {
  const head = cleanText(item.headline) ?? "";
  if (lang === "en") {
    const en = cleanText(item.titleEn);
    return en && en !== head ? { title: en, original: head } : { title: en || head };
  }
  const zh = cleanText(item.titleZh);
  return zh && zh !== head ? { title: zh, original: head } : { title: zh || head };
}

export function itemSummary(item: ReportItem, lang: ReportLang = "zh"): string | undefined {
  if (lang === "en") {
    const enSummary = cleanText(item.summaryEn);
    const enWhy = cleanText(item.whyEn);
    const rawSummary = cleanText(item.summary);
    const rawWhy = cleanText(item.why);
    const nonZh = [enSummary, enWhy, rawSummary, rawWhy].find((s) => s && !hasChinese(s));
    return nonZh || enSummary || enWhy || rawSummary || rawWhy || cleanText(item.summaryZh) || undefined;
  }
  return cleanText(item.summaryZh || item.why || item.summary || item.summaryEn || item.whyEn) || undefined;
}

export function reportHeadline(
  r: { headline: string; headlineEn?: string | undefined },
  lang: ReportLang = "zh",
): string {
  if (lang === "en") return cleanText(r.headlineEn) || cleanText(r.headline) || "";
  return cleanText(r.headline) || cleanText(r.headlineEn) || "";
}

export function reportLede(r: { lede: string; ledeEn?: string | undefined }, lang: ReportLang = "zh"): string {
  if (lang === "en") return cleanText(r.ledeEn) || cleanText(r.lede) || "";
  return cleanText(r.lede) || cleanText(r.ledeEn) || "";
}

export function reportTakeaway(t: DailyReportTakeaway, lang: ReportLang = "zh"): { lead: string; text: string } {
  if (lang === "en") {
    return {
      lead: cleanText(t.leadEn) || cleanText(t.lead) || "",
      text: cleanText(t.textEn) || cleanText(t.text) || "",
    };
  }
  return {
    lead: cleanText(t.lead) || cleanText(t.leadEn) || "",
    text: cleanText(t.text) || cleanText(t.textEn) || "",
  };
}

const KICKER_EN: Record<string, string> = {
  行业: "Industry",
  设计: "Design",
  资讯: "Brief",
  作品: "Work",
  模板: "Template",
  记忆: "Memory",
  待你确认: "Needs review",
};

export function itemKicker(kicker: string | undefined, lang: ReportLang = "zh"): string | undefined {
  if (!kicker) return undefined;
  return lang === "en" ? (KICKER_EN[kicker] ?? kicker) : kicker;
}

export function itemTime(time: string | undefined, lang: ReportLang = "zh"): string | undefined {
  if (!time || lang !== "en") return time;
  if (time.startsWith("昨天 ")) return `Yesterday ${time.slice(3)}`;
  const m = /^(\d{1,2})月(\d{1,2})日$/.exec(time);
  if (m) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${months[Number(m[1]) - 1] ?? m[1]} ${Number(m[2])}`;
  }
  return time;
}

export function isInternalLede(text: string | undefined): boolean {
  return (
    !text ||
    /拆分而来|扫描到|按相关度选出|^本期.*共\s*\d+\s*条|^Scanned \d+ items across|^No sources returned/i.test(text)
  );
}

export function issueKey(kind: DailyReportKind, date: string): string {
  return `${kind}:${date}`;
}

export function todayIsoInShanghai(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const byType: Record<string, string> = {};
  for (const part of parts) byType[part.type] = part.value;
  return `${byType.year}-${byType.month}-${byType.day}`;
}

export function shortDate(iso: string): { md: string; wd: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return { md: iso, wd: "" };
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const wds = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return { md: `${Number(m[2])}月${Number(m[3])}日`, wd: wds[d.getUTCDay()] ?? "" };
}

export function relativeDay(iso: string): string | undefined {
  const today = todayIsoInShanghai();
  if (iso === today) return "今天";
  const t = Date.parse(`${today}T00:00:00Z`);
  const x = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isFinite(t) && Number.isFinite(x)) {
    const diff = Math.round((t - x) / 86_400_000);
    if (diff === 1) return "昨天";
    if (diff === 2) return "前天";
  }
  return undefined;
}

export function versionTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export interface DayGroup {
  date: string;
  entries: Partial<Record<DailyReportKind, DailyReportListEntry>>;
}

export function groupByDate(issues: Record<DailyReportKind, readonly DailyReportListEntry[]>): DayGroup[] {
  const map = new Map<string, Partial<Record<DailyReportKind, DailyReportListEntry>>>();
  for (const kind of KINDS) {
    for (const entry of issues[kind] ?? []) {
      const k = entry.kind ?? kind;
      let rec = map.get(entry.date);
      if (!rec) {
        rec = {};
        map.set(entry.date, rec);
      }
      rec[k] = entry;
    }
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, entries]) => ({ date, entries }));
}

export function frontPage(report: DailyReport) {
  const seen = new Set<string>();
  const pool: ReportItem[] = [];
  for (const it of [...report.highlights, ...report.sections.flatMap((s) => s.items)]) {
    if (!seen.has(it.id)) {
      seen.add(it.id);
      pool.push(it);
    }
  }
  const [lead, ...rest] = pool;
  const head = rest.slice(0, 8);
  const pictured = head.filter((i) => i.thumbnail);
  const grid = [...pictured, ...head.filter((i) => !i.thumbnail)].slice(0, 4);
  const gridIds = new Set(grid.map((g) => g.id));
  const list = rest.filter((i) => !gridIds.has(i.id));
  const worth = (report.worthALook ?? []).filter((w) => !seen.has(w.id));
  return { lead, grid, list, worth };
}

export const FALLBACK_REPORT_SOURCE: ReportSource = { name: "", mark: "·", bg: "#f2f1ee", fg: "#555" };
