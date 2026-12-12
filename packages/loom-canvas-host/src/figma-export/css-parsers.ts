import type {
  FigBlendMode,
  FigColor,
  FigColorStop,
  FigEffectInput,
  FigMatrix,
  FigPaintInput,
} from "./fig-schema";

let cachedColorCtx: CanvasRenderingContext2D | null | undefined;

function getColorScratchCtx(): CanvasRenderingContext2D | null {
  if (cachedColorCtx !== undefined) return cachedColorCtx;
  if (typeof document === "undefined") {
    cachedColorCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    cachedColorCtx = canvas.getContext("2d");
  } catch {
    cachedColorCtx = null;
  }
  return cachedColorCtx;
}

const NAMED_BASIC_COLORS: Record<string, FigColor> = {
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 1, g: 1, b: 1, a: 1 },
  red: { r: 1, g: 0, b: 0, a: 1 },
  green: { r: 0, g: 128 / 255, b: 0, a: 1 },
  blue: { r: 0, g: 0, b: 1, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
};

function parseAlphaToken(raw: string | undefined): number {
  if (!raw) return 1;
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : 1;
  }
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 1;
}

function parseChannelToken(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : null;
  }
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num / 255)) : null;
}

function parseHexColor(hex: string): FigColor | null {
  const clean = hex.slice(1).trim();
  if (clean.length === 3 || clean.length === 4) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16);
    const g = Number.parseInt(clean[1]! + clean[1]!, 16);
    const b = Number.parseInt(clean[2]! + clean[2]!, 16);
    const a = clean.length === 4 ? Number.parseInt(clean[3]! + clean[3]!, 16) : 255;
    if ([r, g, b, a].some(Number.isNaN)) return null;
    return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 };
  }
  if (clean.length === 6 || clean.length === 8) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
    if ([r, g, b, a].some(Number.isNaN)) return null;
    return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 };
  }
  return null;
}

function hslToRgb(hDeg: number, sPct: number, lPct: number, a: number): FigColor {
  const h = ((hDeg % 360) + 360) % 360;
  const s = Math.max(0, Math.min(1, sPct / 100));
  const l = Math.max(0, Math.min(1, lPct / 100));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) {
    r1 = c;
    g1 = x;
  } else if (h < 120) {
    r1 = x;
    g1 = c;
  } else if (h < 180) {
    g1 = c;
    b1 = x;
  } else if (h < 240) {
    g1 = x;
    b1 = c;
  } else if (h < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }
  return { r: r1 + m, g: g1 + m, b: b1 + m, a };
}

export function parseCssColor(raw: string | null | undefined): FigColor | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "none" || trimmed === "initial" || trimmed === "inherit") {
    return null;
  }
  if (trimmed in NAMED_BASIC_COLORS) {
    return NAMED_BASIC_COLORS[trimmed]!;
  }
  if (trimmed.startsWith("#")) {
    return parseHexColor(trimmed);
  }
  const rgbMatch = /^rgba?\((.+)\)$/.exec(trimmed);
  if (rgbMatch?.[1]) {
    const inner = rgbMatch[1].trim();
    const slashParts = inner.split("/");
    const coordParts = slashParts[0]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (coordParts.length >= 3) {
      const r = parseChannelToken(coordParts[0]!);
      const g = parseChannelToken(coordParts[1]!);
      const b = parseChannelToken(coordParts[2]!);
      const alphaRaw = slashParts[1] ?? coordParts[3];
      if (r !== null && g !== null && b !== null) {
        return { r, g, b, a: parseAlphaToken(alphaRaw) };
      }
    }
  }
  const hslMatch = /^hsla?\((.+)\)$/.exec(trimmed);
  if (hslMatch?.[1]) {
    const inner = hslMatch[1].trim();
    const slashParts = inner.split("/");
    const coordParts = slashParts[0]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (coordParts.length >= 3) {
      const h = Number.parseFloat(coordParts[0]!);
      const s = Number.parseFloat(coordParts[1]!);
      const l = Number.parseFloat(coordParts[2]!);
      const a = parseAlphaToken(slashParts[1] ?? coordParts[3]);
      if (Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l)) {
        return hslToRgb(h, s, l, a);
      }
    }
  }
  const ctx = getColorScratchCtx();
  if (ctx) {
    ctx.fillStyle = "#010203";
    ctx.fillStyle = raw.trim();
    const normalized = ctx.fillStyle;
    if (typeof normalized === "string") {
      if (normalized.startsWith("#")) return parseHexColor(normalized);
      if (normalized.startsWith("rgb")) return parseCssColor(normalized);
    }
  }
  return null;
}

export function splitTopLevelCommaList(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote && input[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function splitTopLevelSpaces(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote && input[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (/\s/.test(ch) && depth === 0) {
      if (i > start) parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  if (start < input.length) parts.push(input.slice(start));
  return parts;
}

const STOP_POSITION_RE = /\s+(?=[-+]?[\d.]+(?:%|px|deg|rad|grad|turn)?\s*$)/i;

function parseLinearAngleDegrees(token: string): number | null {
  const trimmed = token.trim().toLowerCase();
  if (trimmed.startsWith("to ")) {
    const dir = trimmed.slice(3).trim().split(/\s+/).sort().join(" ");
    switch (dir) {
      case "top":
        return 0;
      case "right top":
        return 45;
      case "right":
        return 90;
      case "bottom right":
        return 135;
      case "bottom":
        return 180;
      case "bottom left":
        return 225;
      case "left":
        return 270;
      case "left top":
        return 315;
      default:
        return 180;
    }
  }
  if (trimmed.endsWith("deg")) {
    const n = Number.parseFloat(trimmed.slice(0, -3));
    return Number.isFinite(n) ? n : null;
  }
  if (trimmed.endsWith("rad")) {
    const n = Number.parseFloat(trimmed.slice(0, -3));
    return Number.isFinite(n) ? (n * 180) / Math.PI : null;
  }
  if (trimmed.endsWith("turn")) {
    const n = Number.parseFloat(trimmed.slice(0, -4));
    return Number.isFinite(n) ? n * 360 : null;
  }
  if (trimmed.endsWith("grad")) {
    const n = Number.parseFloat(trimmed.slice(0, -4));
    return Number.isFinite(n) ? n * 0.9 : null;
  }
  return null;
}

export function calculateLinearGradientTransform(
  angleDegrees: number,
  box: { width: number; height: number },
): FigMatrix {
  const radians = (angleDegrees * Math.PI) / 180;
  const dirX = Math.sin(radians);
  const dirY = -Math.cos(radians);
  const w = box.width > 0 ? box.width : 1;
  const h = box.height > 0 ? box.height : 1;
  const lineLength = Math.abs(w * dirX) + Math.abs(h * dirY);
  if (lineLength <= 0.0001) {
    return { m00: 0, m01: 1, m02: 0, m10: -1, m11: 0, m12: 1 };
  }
  const m00 = (w * dirX) / lineLength;
  const m01 = (h * dirY) / lineLength;
  return {
    m00,
    m01,
    m02: 0.5 - 0.5 * (m00 + m01),
    m10: -m01,
    m11: m00,
    m12: 0.5 - 0.5 * (m00 - m01),
  };
}

function calculateRadialGradientTransform(): FigMatrix {
  const scale = 1 / Math.SQRT2;
  const offset = 0.5 - 0.5 * scale;
  return {
    m00: scale,
    m01: 0,
    m02: offset,
    m10: 0,
    m11: scale,
    m12: offset,
  };
}

function resolveStopPosition(raw: string | undefined, lineLenPx: number): number | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (t.endsWith("%")) {
    const pct = Number.parseFloat(t.slice(0, -1));
    return Number.isFinite(pct) ? pct / 100 : null;
  }
  if (t.endsWith("px") && lineLenPx > 0) {
    const px = Number.parseFloat(t.slice(0, -2));
    return Number.isFinite(px) ? px / lineLenPx : null;
  }
  if (t.endsWith("deg")) {
    const deg = Number.parseFloat(t.slice(0, -3));
    return Number.isFinite(deg) ? deg / 360 : null;
  }
  return null;
}

function parseColorStops(stopTokens: string[], lineLenPx: number): FigColorStop[] {
  const parsed: Array<{ color: FigColor; position: number | null }> = [];
  for (const token of stopTokens) {
    const match = STOP_POSITION_RE.exec(token);
    if (match) {
      const colorStr = token.slice(0, match.index).trim();
      const posStr = token.slice(match.index).trim();
      const color = parseCssColor(colorStr);
      if (!color) continue;
      parsed.push({ color, position: resolveStopPosition(posStr, lineLenPx) });
    } else {
      const color = parseCssColor(token);
      if (!color) continue;
      parsed.push({ color, position: null });
    }
  }
  if (parsed.length === 0) return [];
  if (parsed.length === 1) {
    return [
      { color: parsed[0]!.color, position: 0 },
      { color: parsed[0]!.color, position: 1 },
    ];
  }
  if (parsed[0]!.position === null) parsed[0]!.position = 0;
  if (parsed[parsed.length - 1]!.position === null) parsed[parsed.length - 1]!.position = 1;

  for (let i = 0; i < parsed.length; i += 1) {
    if (parsed[i]!.position !== null) continue;
    let nextIdx = i + 1;
    while (nextIdx < parsed.length && parsed[nextIdx]!.position === null) nextIdx += 1;
    const prevPos = parsed[i - 1]!.position ?? 0;
    const nextPos = parsed[nextIdx]?.position ?? 1;
    const span = nextIdx - (i - 1);
    parsed[i]!.position = prevPos + ((nextPos - prevPos) * 1) / span;
  }
  return parsed.map((entry) => ({
    color: entry.color,
    position: Math.max(0, Math.min(1, entry.position ?? 0)),
  }));
}

export function parseCssGradientPaint(
  layer: string,
  box: { width: number; height: number },
): FigPaintInput | null {
  const trimmed = layer.trim();
  const openIdx = trimmed.indexOf("(");
  const closeIdx = trimmed.lastIndexOf(")");
  if (openIdx <= 0 || closeIdx <= openIdx) return null;
  const fnName = trimmed.slice(0, openIdx).trim().toLowerCase();
  const body = trimmed.slice(openIdx + 1, closeIdx);
  const args = splitTopLevelCommaList(body);
  if (args.length === 0) return null;

  if (fnName === "linear-gradient" || fnName === "repeating-linear-gradient") {
    let angle = 180;
    let startIdx = 0;
    const parsedAngle = parseLinearAngleDegrees(args[0]!);
    if (parsedAngle !== null) {
      angle = parsedAngle;
      startIdx = 1;
    }
    const radians = (angle * Math.PI) / 180;
    const lineLen =
      Math.abs((box.width || 1) * Math.sin(radians)) +
      Math.abs((box.height || 1) * Math.cos(radians));
    const stops = parseColorStops(args.slice(startIdx), lineLen);
    if (stops.length < 2) return null;
    return {
      type: "GRADIENT_LINEAR",
      opacity: 1,
      visible: true,
      blendMode: "NORMAL",
      stops,
      transform: calculateLinearGradientTransform(angle, box),
    };
  }

  if (fnName === "radial-gradient" || fnName === "repeating-radial-gradient") {
    const first = args[0]!.trim().toLowerCase();
    const hasShape =
      first.includes("circle") ||
      first.includes("ellipse") ||
      first.includes("at ") ||
      first.includes("closest-") ||
      first.includes("farthest-");
    const stops = parseColorStops(args.slice(hasShape ? 1 : 0), Math.max(box.width, box.height));
    if (stops.length < 2) return null;
    return {
      type: "GRADIENT_RADIAL",
      opacity: 1,
      visible: true,
      blendMode: "NORMAL",
      stops,
      transform: calculateRadialGradientTransform(),
    };
  }

  if (fnName === "conic-gradient" || fnName === "repeating-conic-gradient") {
    const first = args[0]!.trim().toLowerCase();
    const hasPrelude = first.startsWith("from ") || first.includes("at ");
    const stops = parseColorStops(args.slice(hasPrelude ? 1 : 0), 360);
    if (stops.length < 2) return null;
    return {
      type: "GRADIENT_ANGULAR",
      opacity: 1,
      visible: true,
      blendMode: "NORMAL",
      stops,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    };
  }

  return null;
}

export interface BackgroundImageLayerSpec {
  readonly kind: "paint" | "image-url";
  readonly paint?: FigPaintInput;
  readonly url?: string;
}

export function extractCssUrl(layer: string): string | null {
  const match = /^url\(\s*(['"]?)(.*?)\1\s*\)$/i.exec(layer.trim());
  if (!match?.[2]) return null;
  return match[2].trim();
}

export function parseCssBackgroundLayers(
  backgroundColorCss: string | null | undefined,
  backgroundImageCss: string | null | undefined,
  box: { width: number; height: number },
): BackgroundImageLayerSpec[] {
  const bottomToTop: BackgroundImageLayerSpec[] = [];
  const bgColor = parseCssColor(backgroundColorCss);
  if (bgColor && bgColor.a > 0) {
    bottomToTop.push({
      kind: "paint",
      paint: {
        type: "SOLID",
        color: { r: bgColor.r, g: bgColor.g, b: bgColor.b, a: 1 },
        opacity: bgColor.a,
        visible: true,
        blendMode: "NORMAL",
      },
    });
  }
  const trimmedImage = backgroundImageCss?.trim();
  if (!trimmedImage || trimmedImage === "none") return bottomToTop;

  // CSS lists background layers top-to-bottom; Figma draws paints bottom-to-top.
  const cssLayers = splitTopLevelCommaList(trimmedImage).reverse();
  for (const layer of cssLayers) {
    const url = extractCssUrl(layer);
    if (url) {
      bottomToTop.push({ kind: "image-url", url });
      continue;
    }
    const gradient = parseCssGradientPaint(layer, box);
    if (gradient) {
      bottomToTop.push({ kind: "paint", paint: gradient });
    }
  }
  return bottomToTop;
}

function parseSingleBoxShadow(rawShadow: string): FigEffectInput | null {
  const tokens = splitTopLevelSpaces(rawShadow.trim());
  if (tokens.length === 0) return null;
  let isInset = false;
  const lengths: number[] = [];
  const colorParts: string[] = [];

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === "inset") {
      isInset = true;
      continue;
    }
    const lengthMatch = /^(-?[\d.]+)(px)?$/i.exec(lower);
    if (lengthMatch && (lengthMatch[2] || lower === "0") && lengths.length < 4) {
      const val = Number.parseFloat(lengthMatch[1]!);
      if (Number.isFinite(val)) {
        lengths.push(val);
        continue;
      }
    }
    colorParts.push(token);
  }

  if (lengths.length < 2) return null;
  const color = parseCssColor(colorParts.join(" ")) ?? { r: 0, g: 0, b: 0, a: 0.25 };
  return {
    type: isInset ? "INNER_SHADOW" : "DROP_SHADOW",
    color,
    offset: { x: lengths[0] ?? 0, y: lengths[1] ?? 0 },
    radius: Math.max(0, lengths[2] ?? 0),
    spread: lengths[3] ?? 0,
    visible: true,
    blendMode: "NORMAL",
    showShadowBehindNode: true,
  };
}

function isPureRingShadow(effect: FigEffectInput): boolean {
  return (
    effect.type === "DROP_SHADOW" &&
    (effect.offset?.x ?? 0) === 0 &&
    (effect.offset?.y ?? 0) === 0 &&
    (effect.radius ?? 0) === 0 &&
    (effect.spread ?? 0) > 0 &&
    (effect.color?.a ?? 0) > 0
  );
}

function parseBlurEffectsFromFilter(
  filterCss: string | null | undefined,
  effectType: "FOREGROUND_BLUR" | "BACKGROUND_BLUR",
): FigEffectInput[] {
  if (!filterCss || filterCss === "none") return [];
  const effects: FigEffectInput[] = [];
  const blurRe = /blur\(\s*([\d.]+)\s*px\s*\)/gi;
  let match: RegExpExecArray | null = blurRe.exec(filterCss);
  while (match !== null) {
    const sigma = Number.parseFloat(match[1]!);
    if (Number.isFinite(sigma) && sigma > 0) {
      effects.push({
        type: effectType,
        radius: sigma * 2,
        visible: true,
      });
    }
    match = blurRe.exec(filterCss);
  }
  return effects;
}

function parseDropShadowsFromFilter(filterCss: string | null | undefined): FigEffectInput[] {
  if (!filterCss || filterCss === "none") return [];
  const out: FigEffectInput[] = [];
  const token = "drop-shadow(";
  let start = filterCss.indexOf(token);
  while (start !== -1) {
    let depth = 1;
    let i = start + token.length;
    while (i < filterCss.length && depth > 0) {
      if (filterCss[i] === "(") depth += 1;
      else if (filterCss[i] === ")") depth -= 1;
      i += 1;
    }
    const arg = filterCss.slice(start + token.length, i - 1).trim();
    const effect = parseSingleBoxShadow(arg);
    if (effect) out.push(effect);
    start = filterCss.indexOf(token, i);
  }
  return out;
}

const CSS_BLEND_TO_FIGMA: Record<string, FigBlendMode> = {
  normal: "NORMAL",
  multiply: "MULTIPLY",
  screen: "SCREEN",
  overlay: "OVERLAY",
  darken: "DARKEN",
  lighten: "LIGHTEN",
  "color-dodge": "COLOR_DODGE",
  "color-burn": "COLOR_BURN",
  "hard-light": "HARD_LIGHT",
  "soft-light": "SOFT_LIGHT",
  difference: "DIFFERENCE",
  exclusion: "EXCLUSION",
  hue: "HUE",
  saturation: "SATURATION",
  color: "COLOR",
  luminosity: "LUMINOSITY",
};

export function mapCssBlendMode(mixBlendMode: string | null | undefined): FigBlendMode {
  const key = mixBlendMode?.trim().toLowerCase() ?? "normal";
  return CSS_BLEND_TO_FIGMA[key] ?? "NORMAL";
}

/**
 * Figma `FRAME`s isolate children when `blendMode === "NORMAL"`, whereas CSS containers default to
 * non-isolated pass-through (`isolation: auto`). Returning `"PASS_THROUGH"` for normal un-isolated
 * frames ensures child `mix-blend-mode` (e.g. `luminosity`, `multiply`) blends against the real
 * backdrop instead of transparent.
 */
export function mapCssFrameBlendMode(
  mixBlendMode: string | null | undefined,
  isolation: string | null | undefined,
): FigBlendMode {
  const key = mixBlendMode?.trim().toLowerCase() ?? "normal";
  if (key && key !== "normal" && key in CSS_BLEND_TO_FIGMA) {
    return CSS_BLEND_TO_FIGMA[key]!;
  }
  return isolation?.trim().toLowerCase() === "isolate" ? "NORMAL" : "PASS_THROUGH";
}

const PIXEL_FILTER_RE =
  /(?:grayscale|invert|sepia|saturate|brightness|contrast|hue-rotate)\([^)]*\)/gi;

/** Extracts canvas-compatible color/tone CSS filters for rasterizing `<img>` elements. */
export function extractPixelFilterCss(filterCss: string | null | undefined): string | undefined {
  if (!filterCss) return undefined;
  const trimmed = filterCss.trim();
  if (!trimmed || trimmed === "none") return undefined;
  const matches = trimmed.match(PIXEL_FILTER_RE);
  if (!matches || matches.length === 0) return undefined;
  return matches.join(" ");
}

export interface ParsedBorderAndEffects {
  readonly effects: FigEffectInput[];
  readonly strokePaints: FigPaintInput[];
  readonly strokeWeight: number;
  readonly strokeAlign: "INSIDE" | "OUTSIDE" | "CENTER";
  readonly borderStrokeWeightsIndependent?: boolean;
  readonly borderTopWeight?: number;
  readonly borderRightWeight?: number;
  readonly borderBottomWeight?: number;
  readonly borderLeftWeight?: number;
  readonly dashPattern?: number[];
  readonly cornerRadius?: number;
  readonly rectangleCornerRadiiIndependent?: boolean;
  readonly rectangleTopLeftCornerRadius?: number;
  readonly rectangleTopRightCornerRadius?: number;
  readonly rectangleBottomRightCornerRadius?: number;
  readonly rectangleBottomLeftCornerRadius?: number;
}

function parsePixelRadius(raw: string | null | undefined, boxSize: number): number {
  if (!raw) return 0;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(pct) ? (pct / 100) * boxSize : 0;
  }
  const n = Number.parseFloat(trimmed);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function parseCssEffectsAndBorders(
  style: CSSStyleDeclaration,
  box: { width: number; height: number },
): ParsedBorderAndEffects {
  const minDim = Math.min(box.width, box.height);
  const maxRadius = Math.max(0, minDim / 2);
  let tl = Math.min(maxRadius, parsePixelRadius(style.borderTopLeftRadius, minDim));
  let tr = Math.min(maxRadius, parsePixelRadius(style.borderTopRightRadius, minDim));
  let br = Math.min(maxRadius, parsePixelRadius(style.borderBottomRightRadius, minDim));
  let bl = Math.min(maxRadius, parsePixelRadius(style.borderBottomLeftRadius, minDim));
  if (tl === 0 && tr === 0 && br === 0 && bl === 0 && style.borderRadius) {
    const parts = (style.borderRadius.split("/")[0] ?? "").trim().split(/\s+/).filter(Boolean);
    const expand =
      parts.length === 1
        ? [parts[0]!, parts[0]!, parts[0]!, parts[0]!]
        : parts.length === 2
          ? [parts[0]!, parts[1]!, parts[0]!, parts[1]!]
          : parts.length === 3
            ? [parts[0]!, parts[1]!, parts[2]!, parts[1]!]
            : parts.length >= 4
              ? [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
              : [];
    if (expand.length === 4) {
      tl = Math.min(maxRadius, parsePixelRadius(expand[0], minDim));
      tr = Math.min(maxRadius, parsePixelRadius(expand[1], minDim));
      br = Math.min(maxRadius, parsePixelRadius(expand[2], minDim));
      bl = Math.min(maxRadius, parsePixelRadius(expand[3], minDim));
    }
  }

  const uniformRadius =
    Math.abs(tl - tr) < 0.1 && Math.abs(tl - br) < 0.1 && Math.abs(tl - bl) < 0.1;

  const sideDefs = [
    {
      width: Number.parseFloat(style.borderTopWidth) || 0,
      style: style.borderTopStyle,
      color: parseCssColor(style.borderTopColor),
    },
    {
      width: Number.parseFloat(style.borderRightWidth) || 0,
      style: style.borderRightStyle,
      color: parseCssColor(style.borderRightColor),
    },
    {
      width: Number.parseFloat(style.borderBottomWidth) || 0,
      style: style.borderBottomStyle,
      color: parseCssColor(style.borderBottomColor),
    },
    {
      width: Number.parseFloat(style.borderLeftWidth) || 0,
      style: style.borderLeftStyle,
      color: parseCssColor(style.borderLeftColor),
    },
  ] as const;

  const activeWeights = sideDefs.map((side) =>
    side.style !== "none" &&
    side.style !== "hidden" &&
    side.width > 0 &&
    side.color &&
    side.color.a > 0
      ? side.width
      : 0,
  ) as [number, number, number, number];

  const primaryBorderSide = sideDefs.find((_, i) => activeWeights[i]! > 0);
  const hasCssBorder = Boolean(primaryBorderSide);

  let strokePaints: FigPaintInput[] = [];
  let strokeWeight = 0;
  let strokeAlign: "INSIDE" | "OUTSIDE" | "CENTER" = "INSIDE";
  let independentBorders = false;
  let dashPattern: number[] | undefined;

  if (primaryBorderSide?.color) {
    strokePaints = [
      {
        type: "SOLID",
        color: {
          r: primaryBorderSide.color.r,
          g: primaryBorderSide.color.g,
          b: primaryBorderSide.color.b,
          a: 1,
        },
        opacity: primaryBorderSide.color.a,
        visible: true,
        blendMode: "NORMAL",
      },
    ];
    strokeWeight = Math.max(...activeWeights);
    independentBorders = activeWeights.some((w) => Math.abs(w - strokeWeight) > 0.1);
    if (primaryBorderSide.style === "dashed") {
      dashPattern = [Math.max(4, strokeWeight * 3), Math.max(4, strokeWeight * 3)];
    } else if (primaryBorderSide.style === "dotted") {
      dashPattern = [Math.max(1, strokeWeight), Math.max(2, strokeWeight * 2)];
    }
  }

  const effects: FigEffectInput[] = [];
  const boxShadowRaw = style.boxShadow?.trim();
  if (boxShadowRaw && boxShadowRaw !== "none") {
    for (const part of splitTopLevelCommaList(boxShadowRaw)) {
      const parsed = parseSingleBoxShadow(part);
      if (!parsed) continue;
      if (!hasCssBorder && isPureRingShadow(parsed) && parsed.color && strokePaints.length === 0) {
        strokeWeight = parsed.spread ?? 1;
        strokeAlign = "OUTSIDE";
        strokePaints = [
          {
            type: "SOLID",
            color: { r: parsed.color.r, g: parsed.color.g, b: parsed.color.b, a: 1 },
            opacity: parsed.color.a,
            visible: true,
            blendMode: "NORMAL",
          },
        ];
        continue;
      }
      effects.push(parsed);
    }
  }

  effects.push(...parseBlurEffectsFromFilter(style.filter, "FOREGROUND_BLUR"));
  effects.push(...parseDropShadowsFromFilter(style.filter));

  const backdropCss =
    style.backdropFilter ||
    (style as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter;
  effects.push(...parseBlurEffectsFromFilter(backdropCss, "BACKGROUND_BLUR"));

  return {
    effects,
    strokePaints,
    strokeWeight,
    strokeAlign,
    ...(independentBorders
      ? {
          borderStrokeWeightsIndependent: true,
          borderTopWeight: activeWeights[0],
          borderRightWeight: activeWeights[1],
          borderBottomWeight: activeWeights[2],
          borderLeftWeight: activeWeights[3],
        }
      : {}),
    ...(dashPattern ? { dashPattern } : {}),
    ...(uniformRadius
      ? tl > 0
        ? { cornerRadius: tl }
        : {}
      : {
          rectangleCornerRadiiIndependent: true,
          rectangleTopLeftCornerRadius: tl,
          rectangleTopRightCornerRadius: tr,
          rectangleBottomRightCornerRadius: br,
          rectangleBottomLeftCornerRadius: bl,
        }),
  };
}
