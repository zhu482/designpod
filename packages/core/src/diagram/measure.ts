export const DIAGRAM_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif';

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  if (typeof document === "undefined") {
    measureCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    measureCtx = canvas.getContext("2d");
  } catch {
    measureCtx = null;
  }
  return measureCtx;
}

function isWideGlyph(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x3000 && code <= 0x303f) ||
    code >= 0x20000
  );
}

function fallbackTextWidth(text: string, fontSize: number, weight: number): number {
  let width = 0;
  const boldFactor = weight >= 600 ? 1.04 : 1;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (isWideGlyph(code)) {
      width += fontSize * 1.02;
    } else if (ch === " ") {
      width += fontSize * 0.3;
    } else if ("ilI1|.,:;!'`".includes(ch)) {
      width += fontSize * 0.32;
    } else if ("mwMW@#%&".includes(ch)) {
      width += fontSize * 0.84;
    } else if (/[A-Z]/.test(ch)) {
      width += fontSize * 0.68;
    } else if (/[0-9]/.test(ch)) {
      width += fontSize * 0.58;
    } else {
      width += fontSize * 0.56;
    }
  }
  return width * boldFactor;
}

/**
 * Measures rendered pixel width for CJK + Latin mixed strings using the live browser 2D canvas
 * font metrics when available, with a calibrated deterministic fallback for SSR/Vitest.
 */
export function measureTextWidth(text: string, fontSize: number, weight = 400): number {
  if (!text) return 0;
  const ctx = getMeasureContext();
  if (ctx) {
    ctx.font = `${weight} ${fontSize}px ${DIAGRAM_FONT_FAMILY}`;
    const measured = ctx.measureText(text).width;
    if (Number.isFinite(measured) && measured > 0) {
      // Tiny 3% safety margin accounts for SVG subpixel kerning differences across platforms.
      return Math.ceil(measured * 1.03);
    }
  }
  return Math.ceil(fallbackTextWidth(text, fontSize, weight));
}

const BREAK_AFTER = new Set([" ", "、", "，", "。", "：", "；", "·", "/", "-", "—", ")", "）", "】"]);

/**
 * Wraps a label cleanly into 1–3 visually balanced lines within maxWidth, avoiding ugly single-char
 * orphans at the end of Chinese titles.
 */
export function wrapLabelLines(
  text: string,
  fontSize: number,
  weight: number,
  maxWidth: number,
  maxLines = 2,
): { lines: string[]; width: number } {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return { lines: [], width: 0 };

  const fullWidth = measureTextWidth(cleaned, fontSize, weight);
  if (fullWidth <= maxWidth || maxLines <= 1) {
    return { lines: [cleaned], width: fullWidth };
  }

  // If 2 lines suffice, find the cleanest balanced split point near the visual middle.
  if (maxLines === 2 && fullWidth <= maxWidth * 1.92) {
    const chars = Array.from(cleaned);
    let bestSplit = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = 1; i < chars.length; i += 1) {
      const left = chars.slice(0, i).join("").trim();
      const right = chars.slice(i).join("").trim();
      if (!left || !right) continue;
      if (right.length === 1 && chars.length > 4) continue; // avoid 1-char orphan
      const lw = measureTextWidth(left, fontSize, weight);
      const rw = measureTextWidth(right, fontSize, weight);
      if (lw > maxWidth || rw > maxWidth) continue;
      const prevChar = chars[i - 1] ?? "";
      const breakBonus = BREAK_AFTER.has(prevChar) ? -22 : 0;
      const balancePenalty = Math.abs(lw - rw);
      const score = balancePenalty + breakBonus;
      if (score < bestScore) {
        bestScore = score;
        bestSplit = i;
      }
    }
    if (bestSplit > 0) {
      const left = chars.slice(0, bestSplit).join("").trim();
      const right = chars.slice(bestSplit).join("").trim();
      return {
        lines: [left, right],
        width: Math.max(measureTextWidth(left, fontSize, weight), measureTextWidth(right, fontSize, weight)),
      };
    }
  }

  // Greedy multi-line wrap fallback
  const chars = Array.from(cleaned);
  const lines: string[] = [];
  let current = "";
  for (const ch of chars) {
    const candidate = current + ch;
    if (current && measureTextWidth(candidate, fontSize, weight) > maxWidth && lines.length < maxLines - 1) {
      lines.push(current.trim());
      current = ch === " " ? "" : ch;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) lines.push(current.trim());
  const width = lines.reduce((acc, line) => Math.max(acc, measureTextWidth(line, fontSize, weight)), 0);
  return { lines, width };
}

export function snapGrid(value: number, step = 4): number {
  return Math.ceil(value / step) * step;
}
