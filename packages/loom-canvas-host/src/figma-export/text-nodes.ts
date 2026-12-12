import { mapCssBlendMode, parseCssColor, parseCssGradientPaint } from "./css-parsers";
import type { FigGuid, FigNodeChangeInput, FigPaintInput, FigTextLineData } from "./fig-schema";

const GENERIC_SYSTEM_FONTS = new Set([
  "system-ui",
  "-apple-system",
  "blinkmacsystemfont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "emoji",
  "math",
  "fangsong",
]);

const WEIGHT_NAMES: Record<number, string> = {
  100: "Thin",
  200: "ExtraLight",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
};

interface FigmaFontSpec {
  readonly canonical: string;
  readonly weights: readonly number[];
  readonly hasItalic: boolean;
}

const FIGMA_BUILTIN_FONTS: Record<string, FigmaFontSpec> = {
  "noto sans sc": {
    canonical: "Noto Sans SC",
    weights: [100, 300, 400, 500, 700, 900],
    hasItalic: false,
  },
  "noto serif sc": {
    canonical: "Noto Serif SC",
    weights: [300, 400, 500, 700, 900],
    hasItalic: false,
  },
  "noto sans tc": {
    canonical: "Noto Sans TC",
    weights: [100, 300, 400, 500, 700, 900],
    hasItalic: false,
  },
  "noto sans jp": {
    canonical: "Noto Sans JP",
    weights: [100, 300, 400, 500, 700, 900],
    hasItalic: false,
  },
  "noto sans kr": {
    canonical: "Noto Sans KR",
    weights: [100, 300, 400, 500, 700, 900],
    hasItalic: false,
  },
  inter: {
    canonical: "Inter",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  "space grotesk": {
    canonical: "Space Grotesk",
    weights: [300, 400, 500, 600, 700],
    hasItalic: false,
  },
  "plus jakarta sans": {
    canonical: "Plus Jakarta Sans",
    weights: [200, 300, 400, 500, 600, 700, 800],
    hasItalic: true,
  },
  "dm sans": {
    canonical: "DM Sans",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  roboto: { canonical: "Roboto", weights: [100, 300, 400, 500, 700, 900], hasItalic: true },
  "open sans": {
    canonical: "Open Sans",
    weights: [300, 400, 500, 600, 700, 800],
    hasItalic: true,
  },
  lato: { canonical: "Lato", weights: [100, 300, 400, 700, 900], hasItalic: true },
  montserrat: {
    canonical: "Montserrat",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  poppins: {
    canonical: "Poppins",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  manrope: { canonical: "Manrope", weights: [200, 300, 400, 500, 600, 700, 800], hasItalic: false },
  outfit: {
    canonical: "Outfit",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: false,
  },
  "work sans": {
    canonical: "Work Sans",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  "source sans 3": {
    canonical: "Source Sans 3",
    weights: [200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  "playfair display": {
    canonical: "Playfair Display",
    weights: [400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  merriweather: { canonical: "Merriweather", weights: [300, 400, 700, 900], hasItalic: true },
  lora: { canonical: "Lora", weights: [400, 500, 600, 700], hasItalic: true },
  newsreader: {
    canonical: "Newsreader",
    weights: [200, 300, 400, 500, 600, 700, 800],
    hasItalic: true,
  },
  "cormorant garamond": {
    canonical: "Cormorant Garamond",
    weights: [300, 400, 500, 600, 700],
    hasItalic: true,
  },
  "instrument serif": { canonical: "Instrument Serif", weights: [400], hasItalic: true },
  syne: { canonical: "Syne", weights: [400, 500, 600, 700, 800], hasItalic: false },
  "jetbrains mono": {
    canonical: "JetBrains Mono",
    weights: [100, 200, 300, 400, 500, 600, 700, 800],
    hasItalic: true,
  },
  "ibm plex mono": {
    canonical: "IBM Plex Mono",
    weights: [100, 200, 300, 400, 500, 600, 700],
    hasItalic: true,
  },
  "fira code": { canonical: "Fira Code", weights: [300, 400, 500, 600, 700], hasItalic: false },
  "roboto mono": {
    canonical: "Roboto Mono",
    weights: [100, 200, 300, 400, 500, 600, 700],
    hasItalic: true,
  },
  "space mono": { canonical: "Space Mono", weights: [400, 700], hasItalic: true },
  "source code pro": {
    canonical: "Source Code Pro",
    weights: [200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  "noto sans": {
    canonical: "Noto Sans",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
  "noto serif": {
    canonical: "Noto Serif",
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    hasItalic: true,
  },
};

function snapFontWeight(weight: number, supported: readonly number[]): number {
  let best = supported[0] ?? 400;
  let bestDist = Math.abs(weight - best);
  for (const w of supported) {
    const d = Math.abs(weight - w);
    if (d < bestDist || (d === bestDist && w > best)) {
      best = w;
      bestDist = d;
    }
  }
  return best;
}

export function normalizeFigmaFont(
  fontFamilyCss: string | null | undefined,
  fontWeightCss: string | null | undefined,
  fontStyleCss: string | null | undefined,
  sampleText: string,
): {
  readonly family: string;
  readonly style: string;
  readonly weight: number;
  readonly italic: boolean;
} {
  const hasCjk = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/.test(
    sampleText,
  );
  const candidates = (fontFamilyCss ?? "")
    .split(",")
    .map((part) => part.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean);
  const lowerList = candidates.map((c) => c.toLowerCase());
  const wantsMono = lowerList.some(
    (c) => c.includes("mono") || c.includes("code") || c === "consolas" || c === "menlo",
  );
  const wantsSerif =
    !wantsMono &&
    lowerList.some(
      (c) =>
        (c.includes("serif") && !c.includes("sans-serif")) ||
        c.includes("song") ||
        c.includes("ming") ||
        c.includes("kai") ||
        c === "georgia" ||
        c === "times new roman",
    );

  let spec: FigmaFontSpec;
  if (hasCjk) {
    spec = wantsSerif
      ? FIGMA_BUILTIN_FONTS["noto serif sc"]!
      : FIGMA_BUILTIN_FONTS["noto sans sc"]!;
  } else {
    let matched: FigmaFontSpec | undefined;
    for (const lower of lowerList) {
      if (GENERIC_SYSTEM_FONTS.has(lower)) continue;
      if (FIGMA_BUILTIN_FONTS[lower]) {
        matched = FIGMA_BUILTIN_FONTS[lower];
        break;
      }
    }
    spec =
      matched ??
      (wantsMono
        ? FIGMA_BUILTIN_FONTS["jetbrains mono"]!
        : wantsSerif
          ? FIGMA_BUILTIN_FONTS.merriweather!
          : FIGMA_BUILTIN_FONTS.inter!);
  }

  let rawWeight = 400;
  const wLower = (fontWeightCss ?? "400").trim().toLowerCase();
  if (wLower === "bold") rawWeight = 700;
  else if (wLower === "semibold" || wLower === "demibold") rawWeight = 600;
  else if (wLower === "medium") rawWeight = 500;
  else if (wLower === "light") rawWeight = 300;
  else {
    const parsedW = Number.parseInt(wLower, 10);
    if (Number.isFinite(parsedW)) {
      rawWeight = Math.max(100, Math.min(900, Math.round(parsedW / 100) * 100));
    }
  }

  const weight = snapFontWeight(rawWeight, spec.weights);
  const italic = spec.hasItalic && (fontStyleCss ?? "normal").trim().toLowerCase() === "italic";
  const weightLabel = WEIGHT_NAMES[weight] ?? "Regular";
  const style = italic
    ? weightLabel === "Regular"
      ? "Italic"
      : `${weightLabel} Italic`
    : weightLabel;

  return { family: spec.canonical, style, weight, italic };
}

export interface BoxRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TextSegment {
  readonly text: string;
  readonly style: CSSStyleDeclaration;
}

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "HEAD",
  "META",
  "LINK",
  "TITLE",
  "BASE",
]);

const INLINE_TEXT_TAGS = new Set([
  "SPAN",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "DEL",
  "MARK",
  "A",
  "SMALL",
  "CODE",
  "KBD",
  "SUB",
  "SUP",
  "BR",
  "ABBR",
  "CITE",
  "TIME",
]);

export function isIgnoredDomElement(el: Element): boolean {
  const tag = el.tagName?.toUpperCase() ?? "";
  if (SKIP_TAGS.has(tag)) return true;
  return (
    el.hasAttribute("data-loom-editor-ignore") || el.hasAttribute("data-loom-canvas-stabilizer")
  );
}

export function applyCssTextTransform(
  text: string,
  transformCss: string | null | undefined,
): string {
  switch ((transformCss ?? "none").trim().toLowerCase()) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return text.replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
    default:
      return text;
  }
}

export function normalizeWhitespace(raw: string, whiteSpaceCss: string | null | undefined): string {
  const ws = (whiteSpaceCss ?? "normal").trim().toLowerCase();
  if (ws === "pre" || ws === "pre-wrap" || ws === "break-spaces") {
    return raw;
  }
  return raw.replace(/[\r\n\t ]+/g, " ");
}

export function elementHasVisibleBoxChrome(style: CSSStyleDeclaration): boolean {
  const bg = parseCssColor(style.backgroundColor);
  if (bg && bg.a > 0.005) return true;
  if (style.backgroundImage && style.backgroundImage !== "none") {
    const bgClip =
      style.backgroundClip ||
      (style as unknown as { webkitBackgroundClip?: string }).webkitBackgroundClip ||
      "";
    if (!bgClip.includes("text")) return true;
  }
  if (style.boxShadow && style.boxShadow !== "none") return true;
  const borderWidths = [
    style.borderTopWidth,
    style.borderRightWidth,
    style.borderBottomWidth,
    style.borderLeftWidth,
  ].some((w, i) => {
    const styles = [
      style.borderTopStyle,
      style.borderRightStyle,
      style.borderBottomStyle,
      style.borderLeftStyle,
    ];
    return styles[i] !== "none" && styles[i] !== "hidden" && (Number.parseFloat(w) || 0) > 0;
  });
  if (borderWidths) return true;
  const pad =
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0) +
    (Number.parseFloat(style.paddingTop) || 0) +
    (Number.parseFloat(style.paddingBottom) || 0);
  return pad > 4;
}

export function isPureInlineTextContainer(el: Element, win: Window): boolean {
  if (el.namespaceURI === "http://www.w3.org/2000/svg") return false;
  const tag = el.tagName.toUpperCase();
  if (
    tag === "IMG" ||
    tag === "CANVAS" ||
    tag === "VIDEO" ||
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT"
  ) {
    return false;
  }
  let hasText = false;
  const check = (node: Node): boolean => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        if ((child.textContent ?? "").trim().length > 0) hasText = true;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const cEl = child as Element;
      if (isIgnoredDomElement(cEl)) continue;
      if (cEl.namespaceURI === "http://www.w3.org/2000/svg") return false;
      const cTag = cEl.tagName.toUpperCase();
      if (!INLINE_TEXT_TAGS.has(cTag)) return false;
      const cStyle = win.getComputedStyle(cEl);
      if (cStyle.display === "none") continue;
      if (cTag !== "BR") {
        if (
          !cStyle.display.startsWith("inline") ||
          cStyle.display === "inline-block" ||
          cStyle.display === "inline-flex" ||
          cStyle.display === "inline-grid"
        ) {
          return false;
        }
        if (cStyle.position === "absolute" || cStyle.position === "fixed") return false;
        if (elementHasVisibleBoxChrome(cStyle)) return false;
      }
      if (!check(cEl)) return false;
    }
    return true;
  };
  return check(el) && hasText;
}

export function collectInlineTextSegments(
  root: Element,
  win: Window,
  baseStyle: CSSStyleDeclaration,
): TextSegment[] {
  const segments: TextSegment[] = [];
  const walkInline = (node: Node, curStyle: CSSStyleDeclaration) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        const normalized = normalizeWhitespace(child.textContent ?? "", curStyle.whiteSpace);
        if (normalized) {
          const transformed = applyCssTextTransform(normalized, curStyle.textTransform);
          if (transformed) segments.push({ text: transformed, style: curStyle });
        }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (isIgnoredDomElement(el)) continue;
      if (el.tagName.toUpperCase() === "BR") {
        segments.push({ text: "\n", style: curStyle });
        continue;
      }
      const nextStyle = win.getComputedStyle(el);
      if (nextStyle.display === "none") continue;
      walkInline(el, nextStyle);
    }
  };
  walkInline(root, baseStyle);

  if (segments.length > 0 && !baseStyle.whiteSpace.startsWith("pre")) {
    const first = segments[0]!;
    segments[0] = { text: first.text.replace(/^ +/, ""), style: first.style };
    const lastIdx = segments.length - 1;
    const last = segments[lastIdx]!;
    segments[lastIdx] = { text: last.text.replace(/ +$/, ""), style: last.style };
  }
  return segments.filter((seg) => seg.text.length > 0);
}

export function measureTextContentBounds(
  doc: Document,
  target: Node,
  fallbackRect: BoxRect,
): { rect: BoxRect; isSingleVisualLine: boolean } {
  try {
    const range = doc.createRange();
    range.selectNodeContents(target);
    const rect = range.getBoundingClientRect();
    const clientRects = range.getClientRects();
    const distinctLines = new Set<number>();
    for (let i = 0; i < clientRects.length; i += 1) {
      const cr = clientRects[i]!;
      if (cr.width > 0.5 && cr.height > 0.5) {
        distinctLines.add(Math.round(cr.top / 4));
      }
    }
    const validRect =
      rect.width > 0.5 && rect.height > 0.5
        ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
        : fallbackRect;
    return {
      rect: validRect,
      isSingleVisualLine: distinctLines.size <= 1,
    };
  } catch {
    return { rect: fallbackRect, isSingleVisualLine: true };
  }
}

export function resolveLineHeightPx(style: CSSStyleDeclaration, fontSizePx: number): number {
  const raw = style.lineHeight?.trim().toLowerCase() ?? "normal";
  if (raw === "normal" || !raw) return Math.round(fontSizePx * 1.2 * 100) / 100;
  if (raw.endsWith("px")) {
    const n = Number.parseFloat(raw.slice(0, -2));
    return Number.isFinite(n) && n > 0 ? n : fontSizePx * 1.2;
  }
  const factor = Number.parseFloat(raw);
  return Number.isFinite(factor) && factor > 0 ? factor * fontSizePx : fontSizePx * 1.2;
}

function resolveLetterSpacingPx(style: CSSStyleDeclaration): number {
  const raw = style.letterSpacing?.trim().toLowerCase() ?? "normal";
  if (raw === "normal" || !raw) return 0;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

function resolveTextDecoration(style: CSSStyleDeclaration): "NONE" | "UNDERLINE" | "STRIKETHROUGH" {
  const line = (style.textDecorationLine || style.textDecoration || "").toLowerCase();
  if (line.includes("underline")) return "UNDERLINE";
  if (line.includes("line-through")) return "STRIKETHROUGH";
  return "NONE";
}

function buildTextFills(
  hostStyle: CSSStyleDeclaration,
  textStyle: CSSStyleDeclaration,
  textBox: BoxRect,
): FigPaintInput[] {
  const color = parseCssColor(textStyle.color) ?? { r: 0.08, g: 0.08, b: 0.09, a: 1 };
  const bgClip =
    hostStyle.backgroundClip ||
    (hostStyle as unknown as { webkitBackgroundClip?: string }).webkitBackgroundClip ||
    "";
  if (
    bgClip.includes("text") &&
    color.a < 0.05 &&
    hostStyle.backgroundImage &&
    hostStyle.backgroundImage !== "none"
  ) {
    const gradient = parseCssGradientPaint(hostStyle.backgroundImage, textBox);
    if (gradient) return [gradient];
  }
  return [
    {
      type: "SOLID",
      color: { r: color.r, g: color.g, b: color.b, a: 1 },
      opacity: color.a,
      visible: true,
      blendMode: "NORMAL",
    },
  ];
}

export function buildFigmaTextNode(options: {
  guid: FigGuid;
  parentGuid: FigGuid;
  position: string;
  relX: number;
  relY: number;
  boxWidth: number;
  boxHeight: number;
  isSingleLine: boolean;
  hostStyle: CSSStyleDeclaration;
  segments: readonly TextSegment[];
  alignOverride?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  verticalAlign?: "TOP" | "CENTER" | "BOTTOM";
  opacity?: number;
  positioning?: "AUTO" | "ABSOLUTE";
  childGrow?: number;
}): FigNodeChangeInput {
  const fullText = options.segments.map((s) => s.text).join("");
  const baseStyle = options.segments[0]?.style ?? options.hostStyle;
  const baseFontSize = Math.max(1, Number.parseFloat(baseStyle.fontSize) || 14);
  const baseFont = normalizeFigmaFont(
    baseStyle.fontFamily,
    baseStyle.fontWeight,
    baseStyle.fontStyle,
    fullText,
  );
  const baseColor = parseCssColor(baseStyle.color) ?? { r: 0.08, g: 0.08, b: 0.09, a: 1 };
  const baseDeco = resolveTextDecoration(baseStyle);
  const baseLetterSpacing = resolveLetterSpacingPx(baseStyle);
  const baseLineHeight = resolveLineHeightPx(baseStyle, baseFontSize);

  const charStyleIDs: number[] = [];
  const styleOverrideTable: FigNodeChangeInput[] = [];
  const styleKeyToId = new Map<string, number>();

  for (const seg of options.segments) {
    const segFontSize = Math.max(1, Number.parseFloat(seg.style.fontSize) || baseFontSize);
    const segFont = normalizeFigmaFont(
      seg.style.fontFamily,
      seg.style.fontWeight,
      seg.style.fontStyle,
      seg.text,
    );
    const segColor = parseCssColor(seg.style.color) ?? baseColor;
    const segDeco = resolveTextDecoration(seg.style);
    const segLetterSpacing = resolveLetterSpacingPx(seg.style);

    const sameAsBase =
      segFont.family === baseFont.family &&
      segFont.style === baseFont.style &&
      Math.abs(segFontSize - baseFontSize) < 0.1 &&
      Math.abs(segColor.r - baseColor.r) < 0.01 &&
      Math.abs(segColor.g - baseColor.g) < 0.01 &&
      Math.abs(segColor.b - baseColor.b) < 0.01 &&
      Math.abs(segColor.a - baseColor.a) < 0.01 &&
      segDeco === baseDeco &&
      Math.abs(segLetterSpacing - baseLetterSpacing) < 0.05;

    let styleID = 0;
    if (!sameAsBase) {
      const overrideKey = `${segFont.family}|${segFont.style}|${segFontSize}|${segColor.r.toFixed(3)},${segColor.g.toFixed(3)},${segColor.b.toFixed(3)},${segColor.a.toFixed(3)}|${segDeco}|${segLetterSpacing}`;
      const existingId = styleKeyToId.get(overrideKey);
      if (existingId !== undefined) {
        styleID = existingId;
      } else {
        styleID = styleOverrideTable.length + 1;
        styleKeyToId.set(overrideKey, styleID);
        styleOverrideTable.push({
          styleID,
          fontName: { family: segFont.family, style: segFont.style, postscript: "" },
          fontSize: segFontSize,
          fillPaints: [
            {
              type: "SOLID",
              color: { r: segColor.r, g: segColor.g, b: segColor.b, a: 1 },
              opacity: segColor.a,
              visible: true,
              blendMode: "NORMAL",
            },
          ],
          ...(segDeco !== "NONE" ? { textDecoration: segDeco } : {}),
          ...(segLetterSpacing !== 0
            ? { letterSpacing: { value: segLetterSpacing, units: "PIXELS" } }
            : {}),
        });
      }
    }
    for (let i = 0; i < seg.text.length; i += 1) {
      charStyleIDs.push(styleID);
    }
  }

  const textAlignRaw = (options.hostStyle.textAlign || "left").trim().toLowerCase();
  const textAlignHorizontal: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED" =
    options.alignOverride ??
    (textAlignRaw === "center"
      ? "CENTER"
      : textAlignRaw === "right" || textAlignRaw === "end"
        ? "RIGHT"
        : textAlignRaw === "justify"
          ? "JUSTIFIED"
          : "LEFT");

  const useSingleLineWidthAndHeight = options.isSingleLine && !fullText.includes("\n");
  const nodeWidth = Math.max(
    1,
    useSingleLineWidthAndHeight ? Math.ceil(options.boxWidth) + 2 : Math.ceil(options.boxWidth) + 4,
  );
  const nodeHeight = Math.max(1, Math.ceil(options.boxHeight));
  const fillPaints = buildTextFills(options.hostStyle, baseStyle, {
    x: 0,
    y: 0,
    width: nodeWidth,
    height: nodeHeight,
  });

  const paragraphLines: FigTextLineData[] = fullText.split("\n").map(() => ({
    lineType: "PLAIN",
    indentationLevel: 0,
    directionality: "LTR",
    listStartOffset: 0,
    isFirstLineOfList: false,
    sourceDirectionality: "AUTO",
    styleId: 0,
  }));

  return {
    guid: options.guid,
    phase: "CREATED",
    parentIndex: { guid: options.parentGuid, position: options.position },
    type: "TEXT",
    name: fullText.trim().slice(0, 48) || "Text",
    visible: true,
    opacity: options.opacity ?? 1,
    blendMode: mapCssBlendMode(options.hostStyle.mixBlendMode),
    size: { x: nodeWidth, y: nodeHeight },
    transform: { m00: 1, m01: 0, m02: options.relX, m10: 0, m11: 1, m12: options.relY },
    fontSize: baseFontSize,
    fontName: { family: baseFont.family, style: baseFont.style, postscript: "" },
    lineHeight: { value: baseLineHeight, units: "PIXELS" },
    letterSpacing: { value: baseLetterSpacing, units: "PIXELS" },
    textAlignHorizontal,
    textAlignVertical: options.verticalAlign ?? "TOP",
    textAutoResize: useSingleLineWidthAndHeight ? "WIDTH_AND_HEIGHT" : "HEIGHT",
    ...(baseDeco !== "NONE" ? { textDecoration: baseDeco } : {}),
    fillPaints,
    strokeWeight: 1,
    strokeAlign: "OUTSIDE",
    strokeJoin: "MITER",
    fontVariantCommonLigatures: true,
    fontVariantContextualLigatures: true,
    fontVariantDiscretionaryLigatures: false,
    fontVersion: "2",
    textUserLayoutVersion: 4,
    textExplicitLayoutVersion: 1,
    textBidiVersion: 1,
    textDecorationSkipInk: true,
    autoRename: true,
    ...(options.positioning ? { stackPositioning: options.positioning } : {}),
    ...(options.childGrow && options.childGrow > 0
      ? { stackChildPrimaryGrow: options.childGrow }
      : {}),
    textData: {
      characters: fullText,
      ...(styleOverrideTable.length > 0
        ? { characterStyleIDs: charStyleIDs, styleOverrideTable }
        : {}),
      lines: paragraphLines,
    },
  };
}
