import type {
  FigBaseline,
  FigDerivedTextData,
  FigFontMetaData,
  FigFontName,
  FigGlyph,
  FigNodeChangeInput,
  FigNumber,
} from "./fig-schema";
import type { FigmaBlobTable } from "./image-assets";

export interface BakedGlyphEntry {
  readonly bytes: Uint8Array;
  readonly adv: number;
}

export interface BakeGlyphsResponse {
  readonly ok?: boolean;
  readonly ascent?: number;
  readonly regular?: Record<string, { readonly b64: string; readonly adv: number }>;
  readonly bold?: Record<string, { readonly b64: string; readonly adv: number }>;
}

export interface BakeDerivedTextDataOptions {
  readonly apiBaseUrl?: string;
  readonly fetcher?: typeof fetch;
}

const DEFAULT_ASCENT = 0.85;
const BAKE_TIMEOUT_MS = 4000;
const glyphCacheRegular = new Map<string, BakedGlyphEntry>();
const glyphCacheBold = new Map<string, BakedGlyphEntry>();
let cachedAscent = DEFAULT_ASCENT;

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function weightFromFontStyle(style: string | undefined): number {
  const s = (style ?? "").toLowerCase();
  if (s.includes("black") || s.includes("heavy")) return 900;
  if (s.includes("extrabold") || s.includes("ultrabold")) return 800;
  if (s.includes("semibold") || s.includes("demibold")) return 600;
  if (s.includes("bold")) return 700;
  if (s.includes("medium")) return 500;
  if (s.includes("extralight") || s.includes("ultralight")) return 200;
  if (s.includes("light")) return 300;
  if (s.includes("thin") || s.includes("hairline")) return 100;
  return 400;
}

function isItalicFontStyle(style: string | undefined): boolean {
  const s = (style ?? "").toLowerCase();
  return s.includes("italic") || s.includes("oblique");
}

function applyTextCase(ch: string, textCase: FigNodeChangeInput["textCase"]): string {
  if (textCase === "UPPER") return ch.toUpperCase();
  if (textCase === "LOWER") return ch.toLowerCase();
  return ch;
}

function resolveLetterSpacingPx(letterSpacing: FigNumber | undefined, fontSize: number): number {
  if (!letterSpacing || !Number.isFinite(letterSpacing.value)) return 0;
  if (letterSpacing.units === "PERCENT") return (letterSpacing.value / 100) * fontSize;
  return letterSpacing.value;
}

function resolveLineHeightPx(lineHeight: FigNumber | undefined, fontSize: number): number {
  if (!lineHeight || !Number.isFinite(lineHeight.value) || lineHeight.value <= 0) {
    return fontSize * 1.25;
  }
  if (lineHeight.units === "PERCENT") return (lineHeight.value / 100) * fontSize;
  if (lineHeight.units === "RAW") return lineHeight.value * fontSize;
  return lineHeight.value;
}

function isCjkOrBreakableCodePoint(cp: number): boolean {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xffef)
  );
}

interface CharRun {
  readonly ch: string;
  readonly displayCh: string;
  readonly index: number;
  readonly length: number;
  readonly fontSize: number;
  readonly isBold: boolean;
  readonly styleID: number;
  readonly letterSpacingPx: number;
  readonly advancePx: number;
  readonly advanceEm: number;
  readonly glyphBytes: Uint8Array | null;
}

function buildStyleOverrideMap(node: FigNodeChangeInput): Map<number, FigNodeChangeInput> {
  const map = new Map<number, FigNodeChangeInput>();
  const table = node.textData?.styleOverrideTable;
  if (!table) return map;
  for (const entry of table) {
    if (typeof entry.styleID === "number") {
      map.set(entry.styleID, entry);
    }
  }
  return map;
}

function collectCharsForBaking(nodeChanges: readonly FigNodeChangeInput[]): {
  regularMissing: string[];
  boldMissing: string[];
} {
  const regularSet = new Set<string>();
  const boldSet = new Set<string>();
  for (const node of nodeChanges) {
    if (node.type !== "TEXT") continue;
    const chars = node.textData?.characters;
    if (!chars) continue;
    const styleIDs = node.textData?.characterStyleIDs;
    const overrides = buildStyleOverrideMap(node);
    const baseBold = weightFromFontStyle(node.fontName?.style) >= 600;
    let i = 0;
    while (i < chars.length) {
      const cp = chars.codePointAt(i)!;
      const step = cp > 0xffff ? 2 : 1;
      const rawCh = chars.slice(i, i + step);
      const sid = styleIDs?.[i] ?? 0;
      const ov = sid > 0 ? overrides.get(sid) : undefined;
      const textCase = ov?.textCase ?? node.textCase;
      const displayCh = applyTextCase(rawCh, textCase);
      const isBold =
        ov?.fontName !== undefined ? weightFromFontStyle(ov.fontName.style) >= 600 : baseBold;
      if (displayCh !== "\n" && displayCh !== "\r" && displayCh !== "\t") {
        if (isBold) {
          if (!glyphCacheBold.has(displayCh)) boldSet.add(displayCh);
        } else {
          if (!glyphCacheRegular.has(displayCh)) regularSet.add(displayCh);
        }
      }
      i += step;
    }
  }
  return {
    regularMissing: Array.from(regularSet),
    boldMissing: Array.from(boldSet),
  };
}

async function fetchMissingGlyphs(
  regularMissing: readonly string[],
  boldMissing: readonly string[],
  options: BakeDerivedTextDataOptions,
): Promise<boolean> {
  if (regularMissing.length === 0 && boldMissing.length === 0) {
    return glyphCacheRegular.size > 0 || glyphCacheBold.size > 0;
  }
  const fetchFn =
    options.fetcher ?? (typeof globalThis.fetch === "function" ? globalThis.fetch : null);
  if (!fetchFn) return false;

  const apiBase = (options.apiBaseUrl ?? "").replace(/\/+$/, "");
  const url = `${apiBase}/api/loom/figma/bake-glyphs`;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller !== null ? setTimeout(() => controller.abort(), BAKE_TIMEOUT_MS) : null;

  try {
    const res = await fetchFn(url, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        regularChars: regularMissing,
        boldChars: boldMissing,
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as BakeGlyphsResponse;
    if (typeof data.ascent === "number" && data.ascent > 0.3 && data.ascent <= 1.2) {
      cachedAscent = data.ascent;
    }
    if (data.regular) {
      for (const [ch, entry] of Object.entries(data.regular)) {
        if (!entry || typeof entry.b64 !== "string" || typeof entry.adv !== "number") continue;
        glyphCacheRegular.set(ch, {
          bytes: decodeBase64ToBytes(entry.b64),
          adv: entry.adv,
        });
      }
    }
    if (data.bold) {
      for (const [ch, entry] of Object.entries(data.bold)) {
        if (!entry || typeof entry.b64 !== "string" || typeof entry.adv !== "number") continue;
        glyphCacheBold.set(ch, {
          bytes: decodeBase64ToBytes(entry.b64),
          adv: entry.adv,
        });
      }
    }
    return glyphCacheRegular.size > 0 || glyphCacheBold.size > 0;
  } catch {
    return false;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function lookupGlyph(ch: string, isBold: boolean): BakedGlyphEntry | null {
  if (isBold) {
    return glyphCacheBold.get(ch) ?? glyphCacheRegular.get(ch) ?? null;
  }
  return glyphCacheRegular.get(ch) ?? glyphCacheBold.get(ch) ?? null;
}

function wrapRunsIntoVisualLines(
  runs: readonly CharRun[],
  maxWidth: number,
  allowWrap: boolean,
): CharRun[][] {
  if (runs.length === 0) return [];
  const lines: CharRun[][] = [];
  let current: CharRun[] = [];
  let currentWidth = 0;

  const pushCurrent = () => {
    lines.push(current);
    current = [];
    currentWidth = 0;
  };

  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    if (run.ch === "\n") {
      pushCurrent();
      continue;
    }
    if (!allowWrap || current.length === 0 || currentWidth + run.advancePx <= maxWidth) {
      current.push(run);
      currentWidth += run.advancePx;
      continue;
    }

    // Soft wrap: prefer breaking at the last whitespace or CJK boundary on this line.
    let breakAt = -1;
    for (let j = current.length - 1; j >= 0; j -= 1) {
      const prev = current[j]!;
      const cp = prev.displayCh.codePointAt(0) ?? 0;
      if (prev.ch === " " || prev.ch === "\t" || prev.ch === "-") {
        breakAt = j + 1;
        break;
      }
      if (isCjkOrBreakableCodePoint(cp)) {
        breakAt = j + 1;
        break;
      }
    }
    const curCp = run.displayCh.codePointAt(0) ?? 0;
    if (breakAt <= 0 && isCjkOrBreakableCodePoint(curCp)) {
      breakAt = current.length;
    }

    if (breakAt > 0 && breakAt < current.length) {
      const head = current.slice(0, breakAt);
      const tail = current.slice(breakAt);
      lines.push(head);
      current = [...tail, run];
      currentWidth = current.reduce((acc, item) => acc + item.advancePx, 0);
    } else {
      pushCurrent();
      if (run.ch !== " ") {
        current.push(run);
        currentWidth = run.advancePx;
      }
    }
  }

  if (current.length > 0 || lines.length === 0) {
    lines.push(current);
  }
  return lines;
}

function buildFontMetaDataList(node: FigNodeChangeInput): FigFontMetaData[] {
  const seen = new Set<string>();
  const out: FigFontMetaData[] = [];
  const pushFont = (fn: FigFontName | undefined) => {
    if (!fn) return;
    const key = `${fn.family}::${fn.style}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key: { family: fn.family, style: fn.style, postscript: fn.postscript ?? "" },
      fontLineHeight: 1.25,
      fontStyle: isItalicFontStyle(fn.style) ? "ITALIC" : "NORMAL",
      fontWeight: weightFromFontStyle(fn.style),
    });
  };
  pushFont(node.fontName);
  const table = node.textData?.styleOverrideTable;
  if (table) {
    for (const entry of table) {
      pushFont(entry.fontName);
    }
  }
  return out;
}

function buildDerivedTextDataForNode(
  node: FigNodeChangeInput,
  blobTable: FigmaBlobTable,
): FigDerivedTextData | null {
  const chars = node.textData?.characters;
  if (!chars || chars.length === 0) return null;

  const baseFontSize = Math.max(1, node.fontSize ?? 14);
  const baseLineHeightPx = resolveLineHeightPx(node.lineHeight, baseFontSize);
  const baseBold = weightFromFontStyle(node.fontName?.style) >= 600;
  const styleIDs = node.textData?.characterStyleIDs;
  const overrides = buildStyleOverrideMap(node);

  const runs: CharRun[] = [];
  let hasAnyGlyph = false;
  let i = 0;
  while (i < chars.length) {
    const cp = chars.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = chars.slice(i, i + step);
    const sid = styleIDs?.[i] ?? 0;
    const ov = sid > 0 ? overrides.get(sid) : undefined;
    const fontSize = Math.max(1, ov?.fontSize ?? baseFontSize);
    const isBold =
      ov?.fontName !== undefined ? weightFromFontStyle(ov.fontName.style) >= 600 : baseBold;
    const textCase = ov?.textCase ?? node.textCase;
    const displayCh = applyTextCase(ch, textCase);
    const letterSpacingPx = resolveLetterSpacingPx(
      ov?.letterSpacing ?? node.letterSpacing,
      fontSize,
    );

    if (ch === "\n" || ch === "\r") {
      runs.push({
        ch: "\n",
        displayCh: "\n",
        index: i,
        length: step,
        fontSize,
        isBold,
        styleID: sid,
        letterSpacingPx: 0,
        advancePx: 0,
        advanceEm: 0,
        glyphBytes: null,
      });
      i += step;
      continue;
    }

    const baked = lookupGlyph(displayCh, isBold);
    const fallbackEm = isCjkOrBreakableCodePoint(cp) ? 1.0 : ch === " " ? 0.28 : 0.56;
    const advanceEm = baked ? baked.adv : fallbackEm;
    const glyphBytes = baked && baked.bytes.byteLength > 0 ? baked.bytes : null;
    if (glyphBytes) hasAnyGlyph = true;

    runs.push({
      ch,
      displayCh,
      index: i,
      length: step,
      fontSize,
      isBold,
      styleID: sid,
      letterSpacingPx,
      advancePx: Math.max(0, advanceEm * fontSize + letterSpacingPx),
      advanceEm,
      glyphBytes,
    });
    i += step;
  }

  if (!hasAnyGlyph) return null;

  const boxWidth = Math.max(1, node.size?.x ?? 1);
  const boxHeight = Math.max(1, node.size?.y ?? baseLineHeightPx);
  const allowWrap = node.textAutoResize !== "WIDTH_AND_HEIGHT" && boxWidth > 1;
  const lines = wrapRunsIntoVisualLines(runs, boxWidth + 2, allowWrap);

  const totalHeight = Math.max(baseLineHeightPx, lines.length * baseLineHeightPx);
  const yOffset =
    node.textAlignVertical === "CENTER"
      ? Math.max(0, (boxHeight - totalHeight) / 2)
      : node.textAlignVertical === "BOTTOM"
        ? Math.max(0, boxHeight - totalHeight)
        : 0;

  const baselines: FigBaseline[] = [];
  const glyphs: FigGlyph[] = [];
  const offsets = new Array<number>(chars.length).fill(0);
  const derivedLines: Array<{ readonly directionality: "LTR" | "RTL" }> = [];
  let maxLineWidth = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const lineRuns = lines[lineIdx]!;
    // Trim trailing space width for visual centering/right-alignment.
    let visibleCount = lineRuns.length;
    while (visibleCount > 0 && lineRuns[visibleCount - 1]!.ch === " ") {
      visibleCount -= 1;
    }
    let lineWidth = 0;
    let lineMaxFontSize = baseFontSize;
    for (let k = 0; k < visibleCount; k += 1) {
      const r = lineRuns[k]!;
      lineWidth += r.advancePx;
      if (r.fontSize > lineMaxFontSize) lineMaxFontSize = r.fontSize;
    }
    if (lineWidth > maxLineWidth) maxLineWidth = lineWidth;

    const lineStartX =
      node.textAlignHorizontal === "CENTER"
        ? Math.max(0, (boxWidth - lineWidth) / 2)
        : node.textAlignHorizontal === "RIGHT"
          ? Math.max(0, boxWidth - lineWidth)
          : 0;

    const lineY = yOffset + lineIdx * baseLineHeightPx;
    const lineAscent = lineMaxFontSize * cachedAscent;
    const halfLeading = Math.max(0, (baseLineHeightPx - lineMaxFontSize) / 2);
    const baselineY = lineY + halfLeading + lineAscent;

    const firstChar = lineRuns.length > 0 ? lineRuns[0]!.index : 0;
    const lastRun = lineRuns.length > 0 ? lineRuns[lineRuns.length - 1]! : null;
    const endChar = lastRun ? lastRun.index + lastRun.length : firstChar;

    baselines.push({
      position: { x: lineStartX, y: baselineY },
      width: lineWidth,
      lineY,
      lineHeight: baseLineHeightPx,
      firstCharacter: firstChar,
      endCharacter: endChar,
      lineAscent,
    });
    derivedLines.push({ directionality: "LTR" });

    let penX = lineStartX;
    for (const run of lineRuns) {
      for (let u = 0; u < run.length; u += 1) {
        if (run.index + u < offsets.length) {
          offsets[run.index + u] = penX;
        }
      }
      if (run.glyphBytes) {
        const { index: blobIndex } = blobTable.add(run.glyphBytes);
        glyphs.push({
          commandsBlob: blobIndex,
          position: { x: penX, y: baselineY },
          ...(run.styleID > 0 ? { styleID: run.styleID } : {}),
          fontSize: run.fontSize,
          firstCharacter: run.index,
          advance: run.advanceEm,
          rotation: 0,
        });
      }
      penX += run.advancePx;
    }
  }

  return {
    layoutSize: {
      x: node.textAutoResize === "WIDTH_AND_HEIGHT" ? Math.max(boxWidth, maxLineWidth) : boxWidth,
      y: Math.max(boxHeight, totalHeight),
    },
    baselines,
    glyphs,
    fontMetaData: buildFontMetaDataList(node),
    truncationStartIndex: -1,
    truncatedHeight: -1,
    logicalIndexToCharacterOffsetMap: offsets,
    derivedLines,
  };
}

/**
 * Fetches normalized TrueType glyph outlines once per export from `/api/loom/figma/bake-glyphs`,
 * registers deduplicated outline blobs in `blobTable`, and populates `derivedTextData` on every
 * `TEXT` node so Figma renders every line immediately on paste (Frame 0) without waiting for a
 * page switch or double-click.
 */
export async function bakeDerivedTextDataForNodes(
  nodeChanges: FigNodeChangeInput[],
  blobTable: FigmaBlobTable,
  options: BakeDerivedTextDataOptions = {},
): Promise<number> {
  const { regularMissing, boldMissing } = collectCharsForBaking(nodeChanges);
  const ready = await fetchMissingGlyphs(regularMissing, boldMissing, options);
  if (!ready) return 0;

  let bakedCount = 0;
  for (let i = 0; i < nodeChanges.length; i += 1) {
    const node = nodeChanges[i]!;
    if (node.type !== "TEXT") continue;
    const derivedTextData = buildDerivedTextDataForNode(node, blobTable);
    if (!derivedTextData) continue;
    nodeChanges[i] = { ...node, derivedTextData };
    bakedCount += 1;
  }
  return bakedCount;
}

/** Exposed for unit tests to keep runs isolated. */
export function clearBakedGlyphCacheForTests(): void {
  glyphCacheRegular.clear();
  glyphCacheBold.clear();
  cachedAscent = DEFAULT_ASCENT;
}
