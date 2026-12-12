import type { DailyReport, ReportItem } from "@designpod/canvas-contracts/inspiration";

export const TRANSLATE_ENDPOINT = "https://api.deepseek.com/chat/completions";
export const TRANSLATE_MODEL = "deepseek-flash";
export const TRANSLATE_KEY_ENV = "DESIGNPOD_DAILY_REPORT_TRANSLATE_KEY";

export interface TranslateOptions {
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
  batchSize?: number;
  timeoutMs?: number;
  promptRunner?: ((prompt: string) => Promise<string>) | null;
  onlyZh?: boolean;
}

const HAN = /[\u4e00-\u9fff]/;

export function isChineseText(text: string): boolean {
  const t = text ?? "";
  if (!HAN.test(t)) return false;
  const han = (t.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (t.match(/[A-Za-z]/g) ?? []).length;
  return han * 2 >= latin || han >= 6;
}

type Pending = { key: string; title: string; summary: string; target: "zh" | "en" };

const TRANSLATE_SYSTEM_ZH =
  '你是专业的科技/设计新闻译者。把输入 JSON 中每条的 title 和 summary 翻译成简体中文，产品名、公司名、人名保留原文。只输出 JSON 对象 {"items":[{"id":"...","title":"...","summary":"..."}]}，id 原样返回，summary 为空则返回空字符串。';

const TRANSLATE_SYSTEM_EN =
  '你是专业的科技/设计新闻译者（English translator）。把输入 JSON 中每条的 title 和 summary 翻译成地道、简洁的英文（English），产品名、公司名、人名用通用英文写法。只输出 JSON 对象 {"items":[{"id":"...","title":"...","summary":"..."}]}，id 原样返回，summary 为空则返回空字符串。';

function systemFor(target: "zh" | "en"): string {
  return target === "en" ? TRANSLATE_SYSTEM_EN : TRANSLATE_SYSTEM_ZH;
}

function parseTranslateItems(raw: string): Map<string, { title: string; summary: string }> {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const parsed = JSON.parse(cleaned.slice(cleaned.indexOf("{"), cleaned.lastIndexOf("}") + 1)) as {
    items?: Array<{ id?: unknown; title?: unknown; summary?: unknown }>;
  };
  const out = new Map<string, { title: string; summary: string }>();
  for (const row of Array.isArray(parsed?.items) ? parsed.items : []) {
    if (row && typeof row.id === "string" && typeof row.title === "string" && row.title.trim()) {
      out.set(row.id, {
        title: row.title.trim(),
        summary: typeof row.summary === "string" ? row.summary.trim() : "",
      });
    }
  }
  return out;
}

async function translateBatch(
  batch: Pending[],
  target: "zh" | "en",
  apiKey: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Map<string, { title: string; summary: string }>> {
  const payload = batch.map((b) => ({ id: b.key, title: b.title, summary: b.summary }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(TRANSLATE_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
      body: JSON.stringify({
        model: TRANSLATE_MODEL,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemFor(target) },
          { role: "user", content: JSON.stringify({ items: payload }) },
        ],
      }),
    });
    if (!resp.ok) throw new Error(`translate http ${resp.status}`);
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return parseTranslateItems(String(data?.choices?.[0]?.message?.content ?? ""));
  } finally {
    clearTimeout(timer);
  }
}

async function translateBatchViaRunner(
  batch: Pending[],
  target: "zh" | "en",
  promptRunner: (prompt: string) => Promise<string>,
): Promise<Map<string, { title: string; summary: string }>> {
  const payload = batch.map((b) => ({ id: b.key, title: b.title, summary: b.summary }));
  const prompt = `${systemFor(target)}\n输入：\n${JSON.stringify({ items: payload })}`;
  return parseTranslateItems(await promptRunner(prompt));
}

async function runPendingBatches(
  all: Pending[],
  options: TranslateOptions,
): Promise<{ results: Map<string, { title: string; summary: string }>; error?: string }> {
  const apiKey = options.apiKey ?? null;
  const runner = options.promptRunner ?? null;
  const fetchImpl = options.fetchImpl ?? fetch;
  const batchSize = Math.max(1, options.batchSize ?? 20);
  const timeoutMs = options.timeoutMs ?? 30_000;
  const results = new Map<string, { title: string; summary: string }>();
  let error: string | undefined;
  for (const target of ["zh", "en"] as const) {
    const group = all.filter((p) => p.target === target);
    for (let i = 0; i < group.length; i += batchSize) {
      try {
        const slice = group.slice(i, i + batchSize);
        const got = apiKey
          ? await translateBatch(slice, target, apiKey, fetchImpl, timeoutMs)
          : await translateBatchViaRunner(slice, target, runner!);
        for (const [k, v] of got) results.set(k, v);
      } catch (e) {
        error = `translate: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
  }
  return { results, ...(error ? { error } : {}) };
}

export async function translateReportItems(
  lists: Array<readonly ReportItem[]>,
  options: TranslateOptions = {},
): Promise<{ lists: ReportItem[][]; translatedCount: number; error?: string }> {
  const fill = (i: ReportItem): ReportItem => {
    const summary = i.summary ?? "";
    const zh = isChineseText(i.headline);
    return {
      ...i,
      titleZh: i.titleZh ?? i.headline,
      titleEn: i.titleEn ?? i.headline,
      summary,
      summaryZh: i.summaryZh ?? summary,
      summaryEn: i.summaryEn ?? summary,
      translated: zh
        ? Boolean(i.titleEn && i.titleEn !== i.headline && !isChineseText(i.titleEn))
        : Boolean(i.titleZh && i.titleZh !== i.headline && isChineseText(i.titleZh)),
      ...(i.why && !i.whyEn && !isChineseText(i.why) ? { whyEn: i.why } : {}),
      ...(i.take && !i.takeEn && !isChineseText(i.take) ? { takeEn: i.take } : {}),
    };
  };
  const filled = lists.map((l) => l.map(fill));
  const apiKey = options.apiKey ?? null;
  const runner = options.promptRunner ?? null;
  const pending = new Map<string, Pending>();
  for (const l of filled) {
    for (const i of l) {
      if (i.translated || pending.has(i.id)) continue;
      const zh = isChineseText(i.headline);
      if (zh && options.onlyZh) continue;
      const bodyText = (i.summary || i.why || "").replace(/（原文未翻译）$/, "");
      pending.set(i.id, {
        key: i.id,
        title: i.headline,
        summary: bodyText,
        target: zh ? "en" : "zh",
      });
    }
  }
  if ((!apiKey && !runner) || pending.size === 0) {
    return {
      lists: filled,
      translatedCount: 0,
      ...(apiKey || runner ? {} : { error: "no translate key or runner" }),
    };
  }
  const { results, error } = await runPendingBatches([...pending.values()], options);
  const out = filled.map((l) =>
    l.map((i) => {
      const r = results.get(i.id);
      if (!r || i.translated) return i;
      const zh = isChineseText(i.headline);
      if (zh) {
        return {
          ...i,
          titleEn: r.title,
          summaryEn: r.summary || i.summary || "",
          ...(i.why && !i.whyEn && r.summary ? { whyEn: r.summary } : {}),
          translated: true,
        };
      }
      return {
        ...i,
        titleZh: r.title,
        summaryZh: r.summary || i.summary || "",
        translated: true,
      };
    }),
  );
  return { lists: out, translatedCount: results.size, ...(error ? { error } : {}) };
}

export async function translateReportEditorial(
  report: DailyReport,
  options: TranslateOptions = {},
): Promise<DailyReport> {
  const apiKey = options.apiKey ?? null;
  const runner = options.promptRunner ?? null;
  if (!apiKey && !runner) return report;
  const pending: Pending[] = [];
  if (report.headline && isChineseText(report.headline) && (!report.headlineEn || isChineseText(report.headlineEn))) {
    pending.push({
      key: "__head__",
      title: report.headline,
      summary:
        report.lede && isChineseText(report.lede) && (!report.ledeEn || isChineseText(report.ledeEn))
          ? report.lede
          : "",
      target: "en",
    });
  } else if (report.lede && isChineseText(report.lede) && (!report.ledeEn || isChineseText(report.ledeEn))) {
    pending.push({ key: "__lede__", title: report.lede, summary: "", target: "en" });
  }
  (report.takeaways ?? []).forEach((t, idx) => {
    const needLead = Boolean(t.lead && isChineseText(t.lead) && (!t.leadEn || isChineseText(t.leadEn)));
    const needText = Boolean(t.text && isChineseText(t.text) && (!t.textEn || isChineseText(t.textEn)));
    if (needLead || needText) {
      pending.push({
        key: `__tk_${idx}__`,
        title: t.lead || t.text,
        summary: t.lead ? t.text : "",
        target: "en",
      });
    }
  });
  if (pending.length === 0) return report;
  const { results } = await runPendingBatches(pending, options);
  const headRes = results.get("__head__");
  const ledeRes = results.get("__lede__");
  const nextHeadlineEn = headRes?.title || report.headlineEn;
  const nextLedeEn = headRes?.summary || ledeRes?.title || report.ledeEn;
  const nextTakeaways = report.takeaways?.map((t, idx) => {
    const r = results.get(`__tk_${idx}__`);
    if (!r) return t;
    return {
      ...t,
      ...(t.lead ? { leadEn: r.title, ...(r.summary ? { textEn: r.summary } : {}) } : { textEn: r.title }),
    };
  });
  return {
    ...report,
    ...(nextHeadlineEn ? { headlineEn: nextHeadlineEn } : {}),
    ...(nextLedeEn ? { ledeEn: nextLedeEn } : {}),
    ...(nextTakeaways ? { takeaways: nextTakeaways } : {}),
  };
}
