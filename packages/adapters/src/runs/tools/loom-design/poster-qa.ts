import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import sharp from "sharp";
import type { PosterReferenceEssence } from "./poster-ideation.js";
import { extractJsonObject, runPosterLlm } from "./poster-llm.js";
import { POSTER_SKILL_FILES, readPosterReviewText } from "./poster-skill-assets.js";

/**
 * Lightweight P0 Hard-Defect Poster Sentinel:
 * A single fast, objective vision check after poster generation that ONLY catches P0 hard defects:
 *   1. Core text/glyph errors (misspelt, missing user-requested copy, garbled Chinese strokes, or text in plate mode)
 *   2. Reference leakage (original brand logo, watermark, trademark, reference text, or reference face)
 *   3. Severe visual corruption (malformed hands/anatomy, torn edges, obvious watermarks/gibberish)
 *
 * Intentionally does NOT score subjective aesthetics, creativity, layout taste, or color preferences.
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
  /** Derived health score: 100 when 0 P0 defects, penalized strictly per P0 hard defect. */
  readonly score: number;
  readonly textFound: readonly string[];
  readonly issues: readonly PosterQaIssue[];
  readonly keep: readonly string[];
  readonly summary: string;
}

export const POSTER_QA_PASS_SCORE = 80;
export const POSTER_QA_PLATE_PASS_SCORE = 75;
export const POSTER_QA_TIMEOUT_MS = 40_000;
/** Downsampled 64x64 grayscale Mean Absolute Difference (0-255) below which two posters are visually identical. */
export const POSTER_VISUAL_DIFF_IDENTICAL_MAD = 2.5;

const DIMENSIONS: readonly PosterQaDimension[] = [
  "text",
  "concept",
  "poster_feel",
  "layout",
  "quality",
  "artifacts",
];

// ---------------------------------------------------------------------------------------------
// Expected copy
// ---------------------------------------------------------------------------------------------

const NEGATIVE_QUOTE_PREFIX_RE =
  /(?:严禁|禁止|切忌|不要|别|避免|绝不|不得|退化成|变成|而非|不是|禁加|去掉|删除)(?:出现|使用|包含|添加|加|带|保留|画|放|生成|写成|印上)?\s*$/;
const INSTRUCTION_FORMULA_RE = /(?:\s\+\s|->|→|≤|≥|\b(?:px|rem|em|vw|vh)\b)/i;

/** Quoted strings in a user prompt that are plausibly on-poster copy (1–40 chars, not instructions). */
export function extractQuotedCopy(prompt: string): string[] {
  const out: string[] = [];
  const re = /[“"「『]([^”"」』\n]{1,40})[”"」』]/g;
  for (const m of prompt.matchAll(re)) {
    const text = m[1]?.trim();
    if (!text) continue;
    if (/[，。；;！!？?]{1}.*[，。；;！!？?]/.test(text)) continue;
    if (INSTRUCTION_FORMULA_RE.test(text)) continue;
    const matchIndex = m.index ?? 0;
    const prefix = prompt.slice(Math.max(0, matchIndex - 14), matchIndex);
    if (NEGATIVE_QUOTE_PREFIX_RE.test(prefix)) continue;
    out.push(text);
  }
  return [...new Set(out)];
}

/** Lowercase, drop whitespace and punctuation so "A · B" and "A B" compare equal. */
export function normalizeCopy(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\u3000·•・,.，。、:：;；!！?？'"“”‘’「」『』()（）\-_—–/\\|｜]+/g, "");
}

/**
 * Splits paired/flanking badge copy like "赏 / 味" or "礼赠佳品 · 团圆共赏" into independent
 * segments so flanking badges around a center title never false-fail copy matching.
 */
function splitCopySegments(text: string): string[] {
  return text
    .split(/\s*[/\\|｜·•・]\s*/)
    .map(normalizeCopy)
    .filter(Boolean);
}

export interface CopyCheck {
  readonly missing: readonly string[];
  readonly extra: readonly string[];
}

/**
 * Deterministic copy comparison on top of the model's reading of the image.
 * - `missing`: required `expected` strings not found (paired delimited badges like "赏 / 味"
 *   match when every sub-segment is present anywhere in `found`).
 * - `extra`: found fragments not covered by `expected` or `allowed` (catches leaked reference text).
 */
export function compareCopy(
  expected: readonly string[],
  found: readonly string[],
  allowed: readonly string[] = [],
): CopyCheck {
  const foundJoined = normalizeCopy(found.join(""));
  const allowedPool = [...expected, ...allowed];
  const allowedJoined = allowedPool.map(normalizeCopy).filter(Boolean).join("");
  const allowedSegments = new Set(allowedPool.flatMap(splitCopySegments));

  const missing = expected.filter((e) => {
    const whole = normalizeCopy(e);
    if (!whole) return false;
    if (foundJoined.includes(whole)) return false;
    const segments = splitCopySegments(e);
    if (segments.length >= 2 && segments.every((seg) => foundJoined.includes(seg))) {
      return false;
    }
    return true;
  });

  const extra = found.filter((f) => {
    const n = normalizeCopy(f);
    if (n.length <= 1) return false;
    if (allowedJoined.includes(n)) return false;
    if (allowedSegments.has(n)) return false;
    return true;
  });

  return { missing, extra };
}

// ---------------------------------------------------------------------------------------------
// Evaluation (Objective P0 Hard-Defect Sentinel)
// ---------------------------------------------------------------------------------------------

const FALLBACK_RUBRIC =
  "极简 P0 硬伤哨兵：只查 3 类客观硬伤——(1) 文字硬伤（错字、漏字、笔画残缺/粘连/错繁体，或纯图底版偷出文字）；(2) 参考图泄漏（原图商标、Logo、原文字、原人物脸残留）；(3) 严重画面崩坏（大水印、畸形手指/肢体、明显断裂或大块乱码）。不做主观审美/立意/构图/配色偏好打分，无上述硬伤直接 issues=[] 通过。";

function buildQaInstructions(): string {
  const rubric = readPosterReviewText(POSTER_SKILL_FILES.reviewRubric) ?? FALLBACK_RUBRIC;
  return [
    "You are a fast, strictly objective Poster P0 Hard-Defect Sentinel with NO tools.",
    "Your ONLY job is to catch objective, undeniable P0 defects: broken/wrong Chinese glyphs or missing required copy, leaked reference logos/brands/text/faces, or severe visual corruption (obvious watermarks, malformed hands/anatomy, torn/garbled image blocks).",
    "DO NOT critique subjective aesthetics, creativity, 'poster feel', color taste, or minor layout preferences. If there are no objective P0 defects, return issues: [].",
    "<rubric>",
    rubric.slice(0, 1800),
    "</rubric>",
    "GLYPH CHECK (mandatory when expected copy is given): vision models silently autocorrect broken characters, so inspect each required Chinese character's actual drawn strokes. Mark ok=false ONLY when strokes/components are clearly fused, missing, extra, cut off, traditional when simplified is required (e.g. 筑→築), or misreadable as another character (e.g. 白→自, 圆→圓). Allow normal stylistic brush/woodcut/condensed typography.",
    'Return ONLY strict JSON: {"text_found": string[] (visible text in reading order), "glyph_check": [{"char": string, "ok": boolean, "seen_as": string}], "issues": [{"severity": "P0", "dimension": "text|artifacts", "note": "specific objective defect", "fix": "one precise surgical fix instruction"}], "keep": string[] (1-2 things repair must preserve), "summary": string (<=50 chars)}.',
  ].join("\n");
}

export function stripEndPunct(text: string): string {
  return text.trim().replace(/[。.；;，,！!\s]+$/u, "");
}

export interface PosterQaContext {
  readonly mode: PosterQaMode;
  readonly userPrompt: string;
  readonly expectedCopy: readonly string[];
  /** Optional planned decorative/secondary copy allowed on-poster without being treated as reference leakage. */
  readonly allowedCopy?: readonly string[] | undefined;
  readonly concept?:
    | {
        readonly idea: string;
        readonly subjectScene?: string | undefined;
      }
    | undefined;
  readonly referenceImage?: AgentInputImage | undefined;
  readonly referenceEssence?: PosterReferenceEssence | undefined;
}

export function buildPosterQaPrompt(ctx: PosterQaContext): string {
  const lines: string[] = [`用户需求：${ctx.userPrompt.trim().slice(0, 400)}`];
  if (ctx.mode === "plate") {
    lines.push(
      "模式：纯图底版硬伤检查。画面必须零文字、零字母、零数字、零水印、零 Logo；任何可读文字都记 P0（text）。同时检查是否有严重画面崩坏或参考图残留。",
    );
  } else if (ctx.mode === "text-only") {
    lines.push(
      `模式：核心文字硬伤检查。必出文案：\n${ctx.expectedCopy.map((t) => `「${t}」`).join("\n")}\n只检查错字、字形崩坏与明显漏字，不评审美。`,
    );
  } else {
    if (ctx.expectedCopy.length > 0) {
      lines.push(
        `模式：P0 硬伤筛查。必须准确呈现的核心文案：\n${ctx.expectedCopy.map((t) => `「${t}」`).join("\n")}`,
      );
    } else {
      lines.push(
        "模式：P0 硬伤筛查。检查画面已出现的文字是否存在错别字/乱码/糊字，以及是否有严重画面崩坏。",
      );
    }
    if (ctx.referenceImage || ctx.referenceEssence) {
      lines.push(
        "附图说明：图1 = 风格参考图（仅用于排查泄漏，不评审美相似度）；图2 = 待检成品海报。",
      );
      const forbidden = ctx.referenceEssence?.forbiddenFromRef?.length
        ? `重点排查是否残留参考图元素：${ctx.referenceEssence.forbiddenFromRef.join("；")}。`
        : "";
      lines.push(
        `只核对 3 类客观 P0 硬伤：(1) 图2文字是否有错字、糊字、乱码或笔画残缺；(2) 图2是否泄漏了图1的原商标/Logo/原文字/原人物脸（有即 P0 artifacts）；(3) 图2是否有明显水印、畸形手指/肢体或画面撕裂崩坏（有即 P0 artifacts）。${forbidden} 没有上述硬伤就输出 issues: []。`,
      );
    } else {
      lines.push(
        "只核对 2 类客观 P0 硬伤：(1) 文字是否有错字、糊字、乱码、笔画残缺或漏掉核心文案；(2) 是否有明显水印、未授权品牌 Logo、畸形手指/肢体或画面崩坏。不做审美/创意挑刺，没有硬伤就输出 issues: []。",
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
    const severity =
      r.severity === "P0" || r.severity === "P1" || r.severity === "P2" ? r.severity : "P2";
    const dimension = DIMENSIONS.includes(r.dimension as PosterQaDimension)
      ? (r.dimension as PosterQaDimension)
      : "quality";
    const note = typeof r.note === "string" ? r.note.trim().slice(0, 200) : "";
    const fix = typeof r.fix === "string" ? r.fix.trim().slice(0, 240) : "";
    if (note) out.push({ severity, dimension, note, fix: fix || note });
  }
  return out.slice(0, 8);
}

/** Pure decision logic: parses model JSON, re-verifies core copy in code, and gates strictly on P0 hard defects. */
export function interpretPosterQa(raw: string, ctx: PosterQaContext): PosterQaResult | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const found = Array.isArray(obj.text_found)
    ? obj.text_found
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => t.trim())
    : [];

  // Sentinel only acts on objective P0 hard defects; drop subjective P1/P2 taste nitpicks.
  const issues = parseIssues(obj.issues).filter((i) => i.severity === "P0");

  if (ctx.mode === "plate") {
    const stray = found.filter((f) => normalizeCopy(f).length > 0);
    if (stray.length > 0) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `纯图底版里出现了文字：${stray
          .slice(0, 3)
          .map((s) => `「${s}」`)
          .join("")}`,
        fix: "移除画面中所有文字、字母、数字和水印，用与周围一致的背景自然补全。",
      });
    }
  } else if (ctx.expectedCopy.length > 0) {
    const check = compareCopy(ctx.expectedCopy, found, ctx.allowedCopy ?? []);
    const alreadyFlagged = issues.some((i) => i.severity === "P0" && i.dimension === "text");
    if (check.missing.length > 0 && !alreadyFlagged) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `文字与要求不符：缺少或写错 ${check.missing.map((m) => `「${m}」`).join("")}；画面读到 ${found.map((f) => `「${f}」`).join("") || "（无文字）"}`,
        fix: `把相关文字改为逐字正确：${check.missing.map((m) => `「${m}」`).join("")}（画面当前写成了 ${found.map((f) => `「${f}」`).join("") || "（无文字）"}），字体、字号、位置、颜色保持不变。`,
      });
    }
    // Only flag stray extra text as leaked reference copy when a reference image was used (or in full mode
    // against the full allowed pool including planned microText).
    if (
      ctx.mode === "full" &&
      check.missing.length === 0 &&
      check.extra.length > 0 &&
      !issues.some((i) => /多出|多余|额外|残留/.test(i.note))
    ) {
      issues.unshift({
        severity: "P0",
        dimension: "text",
        note: `出现了不在文案清单里的残留文字：${check.extra
          .slice(0, 3)
          .map((e) => `「${e}」`)
          .join("")}`,
        fix: `删除这些多余/残留文字：${check.extra
          .slice(0, 3)
          .map((e) => `「${e}」`)
          .join("")}，用周围的背景自然补全。`,
      });
    }
  }

  // Per-glyph structural check: catches corrupted characters the reviewer would otherwise autocorrect.
  if (ctx.mode !== "plate" && Array.isArray(obj.glyph_check)) {
    const bad: Array<{ char: string; seen: string }> = [];
    for (const rawGlyph of obj.glyph_check) {
      if (!rawGlyph || typeof rawGlyph !== "object") continue;
      const g = rawGlyph as Record<string, unknown>;
      if (g.ok === false && typeof g.char === "string" && g.char.trim()) {
        const seen =
          typeof g.seen_as === "string" && g.seen_as.trim()
            ? `（${g.seen_as
                .trim()
                .replace(/[「」]/g, "")
                .slice(0, 18)}）`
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

  const p0Count = issues.filter((i) => i.severity === "P0").length;
  const passed = p0Count === 0;
  const score = passed ? 100 : Math.max(0, 100 - p0Count * 30);

  const keep = Array.isArray(obj.keep)
    ? obj.keep
        .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        .map((k) => k.trim())
        .slice(0, 2)
    : [];
  const summary = typeof obj.summary === "string" ? obj.summary.trim().slice(0, 80) : "";

  return { mode: ctx.mode, passed, score, textFound: found, issues, keep, summary };
}

/**
 * Computes a fast 64x64 grayscale Mean Absolute Difference (0..255) between two poster buffers.
 * Returns `null` if either buffer cannot be decoded.
 */
export async function computePosterVisualDiffMad(
  bufA: Buffer,
  bufB: Buffer,
): Promise<number | null> {
  try {
    const [rawA, rawB] = await Promise.all([
      sharp(bufA).rotate().resize(64, 64, { fit: "fill" }).grayscale().raw().toBuffer(),
      sharp(bufB).rotate().resize(64, 64, { fit: "fill" }).grayscale().raw().toBuffer(),
    ]);
    const len = Math.min(rawA.length, rawB.length);
    if (len === 0) return null;
    let totalDiff = 0;
    for (let i = 0; i < len; i += 1) {
      totalDiff += Math.abs((rawA[i] ?? 0) - (rawB[i] ?? 0));
    }
    return totalDiff / len;
  } catch {
    return null;
  }
}

/**
 * True when a "repaired" image is visually indistinguishable from the original (no-op edit guard).
 */
export async function isRepairVisuallyIdentical(
  originalBytes: Buffer,
  repairedBytes: Buffer,
  thresholdMad = POSTER_VISUAL_DIFF_IDENTICAL_MAD,
): Promise<boolean> {
  const mad = await computePosterVisualDiffMad(originalBytes, repairedBytes);
  return mad !== null && mad < thresholdMad;
}

export async function normalizePosterForQa(
  buf: Buffer,
  name: string,
): Promise<AgentInputImage | null> {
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

/** Strictly objective P0 hard defects only — never trigger a full image regeneration for P1/P2 taste nitpicks. */
export function selectRepairIssues(qa: PosterQaResult): PosterQaIssue[] {
  return qa.issues.filter((i) => i.severity === "P0");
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
      `画面中的核心文字必须包含并逐字准确呈现：${expectedCopy.map((t) => `「${t}」`).join("")}，字符与笔画清晰完整，严禁残留参考图旧文字。`,
    );
  }
  if (qa.keep.length > 0) {
    lines.push(`务必保留：${qa.keep.map(stripEndPunct).join("；")}。`);
  }
  return lines.join("\n");
}
