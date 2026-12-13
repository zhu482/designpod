import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import sharp from "sharp";
import type { PosterReferenceEssence } from "./poster-ideation.js";
import { extractJsonObject, runPosterLlm } from "./poster-llm.js";
import { POSTER_SKILL_FILES, readPosterReviewText } from "./poster-skill-assets.js";

/**
 * Independent poster QA: a separate vision call (never the generating call) reads the finished
 * image, scores it against `skills/dp-poster-review`, and the text check is re-verified in code.
 */

export type PosterQaMode = "full" | "text-only" | "plate";
export type PosterIssueSeverity = "P0" | "P1" | "P2";
export type PosterQaDimension =
  | "text"
  | "concept"
  | "poster_feel"
  | "layout"
  | "quality"
  | "artifacts";

export interface PosterQaIssue {
  readonly severity: PosterIssueSeverity;
  readonly dimension: PosterQaDimension;
  readonly note: string;
  /** Actionable edit instruction for the repair pass. */
  readonly fix: string;
}

export interface PosterQaResult {
  readonly mode: PosterQaMode;
  readonly passed: boolean;
  /** 0–100, recomputed from per-dimension scores. */
  readonly score: number;
  readonly textFound: readonly string[];
  readonly issues: readonly PosterQaIssue[];
  readonly keep: readonly string[];
  readonly summary: string;
}

export const POSTER_QA_PASS_SCORE = 80;
export const POSTER_QA_PLATE_PASS_SCORE = 75;
export const POSTER_QA_TIMEOUT_MS = 40_000;

const DIM_MAX: Readonly<Record<PosterQaDimension, number>> = {
  text: 25,
  concept: 20,
  poster_feel: 20,
  layout: 15,
  quality: 10,
  artifacts: 10,
};

const DIMENSIONS = Object.keys(DIM_MAX) as PosterQaDimension[];

// ---------------------------------------------------------------------------------------------
// Expected copy
// ---------------------------------------------------------------------------------------------

/** Quoted strings in a user prompt that are plausibly on-poster copy (1–40 chars, not a sentence). */
export function extractQuotedCopy(prompt: string): string[] {
  const out: string[] = [];
  const re = /[“"「『]([^”"」』\n]{1,40})[”"」』]/g;
  for (const m of prompt.matchAll(re)) {
    const text = m[1]?.trim();
    if (text && !/[，。；;！!？?]{1}.*[，。；;！!？?]/.test(text)) out.push(text);
  }
  return [...new Set(out)];
}

/** Lowercase, drop whitespace and punctuation so "A · B" and "A B" compare equal. */
export function normalizeCopy(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\u3000·•・,.，。、:：;；!！?？'"“”‘’「」『』()（）\-_—–/\\|]+/g, "");
}

export interface CopyCheck {
  readonly missing: readonly string[];
  readonly extra: readonly string[];
}

/**
 * Deterministic copy comparison on top of the model's reading of the image.
 * `missing`: expected strings not found; `extra`: found fragments that are not part of the expected copy.
 */
export function compareCopy(expected: readonly string[], found: readonly string[]): CopyCheck {
  const foundJoined = normalizeCopy(found.join(""));
  const expectedNorm = expected.map(normalizeCopy).filter(Boolean);
  const expectedJoined = expectedNorm.join("");
  const missing = expected.filter((e) => {
    const n = normalizeCopy(e);
    return n.length > 0 && !foundJoined.includes(n);
  });
  const extra = found.filter((f) => {
    const n = normalizeCopy(f);
    return n.length > 1 && !expectedJoined.includes(n);
  });
  return { missing, extra };
}

// ---------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------

const FALLBACK_RUBRIC =
  "维度权重：文字准确25、立意与物象20、海报感20、版式与排印15、质感与色彩10、画面瑕疵10。P0=错字/品牌或人物泄漏/画面崩坏；P1=立意不清/层级乱/质感差；P2=可选打磨。";

function buildQaInstructions(): string {
  const rubric = readPosterReviewText(POSTER_SKILL_FILES.reviewRubric) ?? FALLBACK_RUBRIC;
  return [
    "You are an independent, strict Poster QA reviewer (art-director level) with NO tools. You did not make this image. Never flatter.",
    "Read the image carefully, including tiny text. First transcribe every piece of visible text exactly as drawn (do not autocorrect; keep wrong characters as they appear).",
    "Then score each dimension using the rubric below. Judge the poster, not your preferences about the topic.",
    "<rubric>",
    rubric.slice(0, 2600),
    "</rubric>",
    "GLYPH CHECK (mandatory): vision models silently autocorrect broken characters, so do not trust your first reading. For every Chinese character in the expected copy that you are given, look at the drawn glyph itself and decide from its strokes and components whether it is a valid, standard simplified character. Fused, missing, extra or garbled components, or a different character that merely looks similar (e.g. 白→自, 圆→圓), or a traditional form where simplified is required (e.g. 筑→築), mean ok=false. Judge the shape, never the context. Allow stylistic variation (brush, woodcut, distressed, condensed, rough edges, ink bleed): mark ok=false only when a reader could misread it as another character, when components are clearly missing/extra/fused, or when strokes are cut off by the image edge.",
    'Return ONLY strict JSON: {"text_found": string[] (each visible text item, reading order), "glyph_check": [{"char": string, "ok": boolean, "seen_as": string (what the drawn shape actually looks like when wrong; empty when ok)}], "scores": {"text": 0-25, "concept": 0-20, "poster_feel": 0-20, "layout": 0-15, "quality": 0-10, "artifacts": 0-10}, "issues": [{"severity": "P0|P1|P2", "dimension": "text|concept|poster_feel|layout|quality|artifacts", "note": "what is wrong, specific", "fix": "one precise edit instruction an image editor can follow"}], "keep": string[] (1-2 strengths a repair must not change), "summary": string (<=60 chars, no numbers or scores)}.',
  ].join("\n");
}

export function stripEndPunct(text: string): string {
  return text.trim().replace(/[。.；;，,！!\s]+$/u, "");
}

export interface PosterQaContext {
  readonly mode: PosterQaMode;
  readonly userPrompt: string;
  readonly expectedCopy: readonly string[];
  readonly concept?: {
    readonly idea: string;
    readonly objects: readonly string[];
    readonly titleInterlock: string;
  } | undefined;
  readonly referenceImage?: AgentInputImage | undefined;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
}

export function buildPosterQaPrompt(ctx: PosterQaContext): string {
  const lines: string[] = [`用户需求：${ctx.userPrompt.trim().slice(0, 600)}`];
  if (ctx.mode === "plate") {
    lines.push(
      "模式：纯图底版。画面应当没有任何文字、字母、数字、水印或 Logo；任何可读文字都算 P0。同时检查是否留有干净的标题安全区。",
    );
  } else if (ctx.mode === "text-only") {
    lines.push(
      `模式：只查文字。用户要求出现的文字（带引号的可能不全是画面文案，明显不是画面文案的请忽略）：\n${ctx.expectedCopy.map((t) => `「${t}」`).join("\n")}\n只在 text 维度打分并报告文字问题；其他维度给满分，不提审美意见。`,
    );
  } else {
    lines.push(
      `模式：完整质检。画面应当且只应当出现以下文字，逐字一致：\n${ctx.expectedCopy.map((t) => `「${t}」`).join("\n")}`,
    );
    if (ctx.referenceEssence) {
      const e = ctx.referenceEssence;
      lines.push(
        "附图说明：图1 = 审美与版式母版参考图（仅用于核对精髓还原度，其原有文字/人物/品牌严禁出现）；图2 = 待检成品海报。",
      );
      lines.push(
        "重点核对 3 件事：(1) 图2文字与字形是否逐字准确；(2) 图2是否残留图1的文字、人像或品牌商标（含衣服/产品上的小 Logo，有即 P0）；(3) 图2是否真正继承了图1的机位占比、统一媒介、色彩纪律和字体克制度，有没有退化成廉价淘宝/传单风（如果退化严重，在 poster_feel / layout 扣分并记 P1）。",
      );
      const essenceBullets = [
        e.cameraAndScale ? `- 机位与占比：${e.cameraAndScale}` : "",
        e.mediumAndTexture ? `- 统一媒介与质感：${e.mediumAndTexture}` : "",
        e.colorDiscipline ? `- 色彩纪律：${e.colorDiscipline}` : "",
        e.typeSystem ? `- 字体与微排版：${e.typeSystem}` : "",
        e.tensionHook ? `- 核心张力点：${e.tensionHook}` : "",
      ].filter(Boolean);
      if (essenceBullets.length > 0) {
        lines.push(`预期继承的参考图精髓：\n${essenceBullets.join("\n")}`);
      }
    } else if (ctx.concept) {
      lines.push(
        `立意：${ctx.concept.idea}\n应出现的物体：${ctx.concept.objects.join("、") || "（未列）"}\n标题与画面的咬合：${ctx.concept.titleInterlock || "（未写）"}`,
      );
    }
  }
  const glyphs = uniqueCjkChars(ctx.expectedCopy);
  if (glyphs.length > 0) {
    lines.push(`需要逐字核对字形的汉字（glyph_check 里每个都要给出结论）：${glyphs.join(" ")}`);
  }
  lines.push("看图后只输出 JSON。");
  return lines.join("\n\n");
}

/** Missing dimension scores are not free points: a reviewer that skips one gets 60% of it. */
function clampScore(value: unknown, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : max * 0.6;
  return Math.max(0, Math.min(max, n));
}

const CJK_RE = /[\u3400-\u9fff]/;

export function uniqueCjkChars(texts: readonly string[], limit = 24): string[] {
  const seen = new Set<string>();
  for (const text of texts) {
    for (const ch of text) {
      if (CJK_RE.test(ch)) seen.add(ch);
      if (seen.size >= limit) return [...seen];
    }
  }
  return [...seen];
}

function parseIssues(value: unknown): PosterQaIssue[] {
  if (!Array.isArray(value)) return [];
  const out: PosterQaIssue[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const severity = r.severity === "P0" || r.severity === "P1" || r.severity === "P2" ? r.severity : "P2";
    const dimension = DIMENSIONS.includes(r.dimension as PosterQaDimension)
      ? (r.dimension as PosterQaDimension)
      : "quality";
    const note = typeof r.note === "string" ? r.note.trim().slice(0, 200) : "";
    const fix = typeof r.fix === "string" ? r.fix.trim().slice(0, 240) : "";
    if (note) out.push({ severity, dimension, note, fix: fix || note });
  }
  return out.slice(0, 8);
}

/** Pure decision logic: parses model JSON, re-verifies copy in code, and decides PASS/FIX. */
export function interpretPosterQa(raw: string, ctx: PosterQaContext): PosterQaResult | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const scoresObj =
    obj.scores && typeof obj.scores === "object" ? (obj.scores as Record<string, unknown>) : {};
  const scores = Object.fromEntries(
    DIMENSIONS.map((d) => [d, clampScore(scoresObj[d], DIM_MAX[d])]),
  ) as Record<PosterQaDimension, number>;

  const found = Array.isArray(obj.text_found)
    ? obj.text_found.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
    : [];

  const issues = parseIssues(obj.issues);

  if (ctx.mode === "plate") {
    const stray = found.filter((f) => normalizeCopy(f).length > 0);
    if (stray.length > 0) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `纯图底版里出现了文字：${stray.slice(0, 3).map((s) => `「${s}」`).join("")}`,
        fix: "移除画面中所有文字、字母、数字和水印，用与周围一致的背景自然补全。",
      });
    }
  } else if (ctx.expectedCopy.length > 0) {
    const check = compareCopy(ctx.expectedCopy, found);
    const alreadyFlagged = issues.some((i) => i.severity === "P0" && i.dimension === "text");
    if (check.missing.length > 0 && !alreadyFlagged) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `文字与要求不符：缺少或写错 ${check.missing.map((m) => `「${m}」`).join("")}；画面读到 ${found.map((f) => `「${f}」`).join("") || "（无文字）"}`,
        fix: `把相关文字改为逐字正确：${check.missing.map((m) => `「${m}」`).join("")}（画面当前写成了 ${found.map((f) => `「${f}」`).join("") || "（无文字）"}），字体、字号、位置、颜色保持不变。`,
      });
    }
    // When copy is missing, stray fragments are almost always the misspelt version of it, so the
    // single "fix the wording" issue above already covers them; only report extras on their own.
    if (
      ctx.mode === "full" &&
      check.missing.length === 0 &&
      check.extra.length > 0 &&
      !issues.some((i) => /多出|多余|额外/.test(i.note))
    ) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `出现了不在文案清单里的文字：${check.extra.slice(0, 3).map((e) => `「${e}」`).join("")}`,
        fix: `删除这些多余文字：${check.extra.slice(0, 3).map((e) => `「${e}」`).join("")}，用周围的背景自然补全。`,
      });
    }
  }

  // Per-glyph structural check: catches corrupted characters the reviewer would otherwise autocorrect.
  if (ctx.mode !== "plate" && Array.isArray(obj.glyph_check)) {
    const bad: Array<{ char: string; seen: string }> = [];
    for (const raw of obj.glyph_check) {
      if (!raw || typeof raw !== "object") continue;
      const g = raw as Record<string, unknown>;
      if (g.ok === false && typeof g.char === "string" && g.char.trim()) {
        const seen =
          typeof g.seen_as === "string" && g.seen_as.trim()
            ? `（${g.seen_as.trim().replace(/[「」]/g, "").slice(0, 18)}）`
            : "";
        bad.push({ char: g.char.trim(), seen });
      }
    }
    if (bad.length > 0) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `字形不规范：${bad.map((b) => `「${b.char}」${b.seen}`).join("、")}`,
        fix: `重绘这些字，使笔画结构完整、符合标准简体字形：${bad.map((b) => `「${b.char}」`).join("")}；字体、字号、位置、颜色保持不变`,
      });
    }
  }

  const hasP0 = issues.some((i) => i.severity === "P0");
  const textPenalty = issues.some((i) => i.severity === "P0" && i.dimension === "text");
  if (textPenalty) scores.text = Math.min(scores.text, 8);

  const score = Math.round(DIMENSIONS.reduce((sum, d) => sum + scores[d], 0));
  const passScore = ctx.mode === "plate" ? POSTER_QA_PLATE_PASS_SCORE : POSTER_QA_PASS_SCORE;
  const passed = ctx.mode === "text-only" ? !hasP0 : !hasP0 && score >= passScore;

  const keep = Array.isArray(obj.keep)
    ? obj.keep.filter((k): k is string => typeof k === "string" && k.trim().length > 0).map((k) => k.trim()).slice(0, 2)
    : [];
  const summary = typeof obj.summary === "string" ? obj.summary.trim().slice(0, 80) : "";

  return { mode: ctx.mode, passed, score, textFound: found, issues, keep, summary };
}

export async function normalizePosterForQa(buf: Buffer, name: string): Promise<AgentInputImage | null> {
  try {
    const out = await sharp(buf)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();
    return { name, mimeType: "image/jpeg", data: out };
  } catch {
    return null;
  }
}

export interface EvaluatePosterInput extends PosterQaContext {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly image: AgentInputImage;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
}

/** Returns `null` when the reviewer is unavailable or unparseable (caller reports "not checked"). */
export async function evaluatePoster(input: EvaluatePosterInput): Promise<PosterQaResult | null> {
  const images =
    input.referenceImage && input.mode === "full"
      ? [input.referenceImage, input.image]
      : [input.image];
  const raw = await runPosterLlm({
    runtime: input.runtime,
    runModel: input.runModel,
    label: "poster-qa",
    instructions: buildQaInstructions(),
    prompt: buildPosterQaPrompt(input),
    images,
    timeoutMs: input.timeoutMs ?? POSTER_QA_TIMEOUT_MS,
    botId: input.botId,
    spaceId: input.spaceId,
    userId: input.userId,
    traceId: input.traceId,
    parentSignal: input.signal,
  });
  return raw ? interpretPosterQa(raw, input) : null;
}

// ---------------------------------------------------------------------------------------------
// Repair
// ---------------------------------------------------------------------------------------------

/** Dimensions an image editor can fix locally; concept and poster-feel problems need a re-conception, not an edit. */
const EDITABLE_DIMENSIONS: ReadonlySet<PosterQaDimension> = new Set([
  "text",
  "layout",
  "quality",
  "artifacts",
]);

/** All P0 plus at most two P1 that an edit can actually fix. */
export function selectRepairIssues(qa: PosterQaResult): PosterQaIssue[] {
  const p0 = qa.issues.filter((i) => i.severity === "P0");
  const p1 = qa.issues
    .filter((i) => i.severity === "P1" && EDITABLE_DIMENSIONS.has(i.dimension))
    .slice(0, 2);
  return [...p0, ...p1];
}

/** Merges the selected issues into one surgical edit instruction against the original image. */
export function buildPosterRepairPrompt(
  qa: PosterQaResult,
  expectedCopy: readonly string[],
): string {
  const picked = selectRepairIssues(qa);
  const lines = [
    "基于附带的原图做一次定点修正。严格保持构图、主体、配色、材质、光线与所有未提及的元素不变，只修改下面列出的问题：",
    ...picked.map((i, n) => `${n + 1}. ${stripEndPunct(i.fix)}。`),
  ];
  if (qa.mode === "plate") {
    lines.push("成图仍必须零文字、零字母、零数字、零水印。");
  } else if (expectedCopy.length > 0) {
    lines.push(
      `画面中的文字必须逐字为：${expectedCopy.map((t) => `「${t}」`).join("")}，简体中文、笔画完整，除此之外不得有任何其他文字。`,
    );
  }
  if (qa.keep.length > 0) {
    lines.push(`务必保留：${qa.keep.map(stripEndPunct).join("；")}。`);
  }
  return lines.join("\n");
}
