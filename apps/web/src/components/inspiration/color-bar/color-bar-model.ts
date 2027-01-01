/**
 * One continuous color bar: a black→white run, a short soft blend, then the full hue circle.
 * A position on the bar maps to the color shown there, which is what the gallery searches for.
 */

export type GalleryColorName =
  | "black"
  | "gray"
  | "white"
  | "pink"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "cyan"
  | "blue"
  | "purple";

export interface GalleryColorPick {
  readonly position: number;
  readonly hex: string;
  readonly name: GalleryColorName;
  /** OKLCH hue in degrees, or null for black / gray / white. */
  readonly hue: number | null;
  /** OKLCH lightness of a neutral pick (0..1); unused for hues. */
  readonly lightness: number;
}

/** Share of the image the picked color should cover when ranking results. */
export const GALLERY_COLOR_TARGET_PCT = 45;

type Rgb = readonly [number, number, number];

const NEUTRAL_END = 0.18;
const HUE_START = 0.23;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function oklchToLinearRgb(l: number, c: number, h: number): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const lc = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mc = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sc = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc,
    -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc,
    -0.0041960863 * lc - 0.7034186147 * mc + 1.707614701 * sc,
  ];
}

function inGamut(rgb: readonly number[]): boolean {
  return rgb.every((v) => v >= -0.0005 && v <= 1.0005);
}

function toSrgb8([r, g, b]: readonly [number, number, number]): Rgb {
  const channel = (v: number) => {
    const c = clamp01(v);
    const srgb = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(clamp01(srgb) * 255);
  };
  return [channel(r), channel(g), channel(b)];
}

function hueRgb(hue: number): Rgb {
  // Lift lightness around yellow so every hue reads equally vivid on the strip.
  const l = 0.64 + 0.22 * Math.exp(-((hueDistance(hue, 105) / 38) ** 2));
  let chroma = 0.16;
  if (!inGamut(oklchToLinearRgb(l, chroma, hue))) {
    let lo = 0;
    let hi = chroma;
    for (let i = 0; i < 14; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinearRgb(l, mid, hue))) lo = mid;
      else hi = mid;
    }
    chroma = lo;
  }
  return toSrgb8(oklchToLinearRgb(l, chroma, hue));
}

function neutralLightness(f: number): number {
  return 0.1 + clamp01(f) * 0.88;
}

function neutralRgb(f: number): Rgb {
  return toSrgb8(oklchToLinearRgb(neutralLightness(f), 0, 0));
}

function hueAt(position: number): number {
  return ((position - HUE_START) / (1 - HUE_START)) * 360;
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function hueName(hue: number): GalleryColorName {
  if (hue < 15 || hue >= 330) return "pink";
  if (hue < 45) return "red";
  if (hue < 75) return "orange";
  if (hue < 115) return "yellow";
  if (hue < 170) return "green";
  if (hue < 220) return "cyan";
  if (hue < 285) return "blue";
  return "purple";
}

/** The color painted at a bar position, including the soft blend between white and the hues. */
export function colorBarRgb(position: number): Rgb {
  const p = clamp01(position);
  if (p < NEUTRAL_END) return neutralRgb(p / NEUTRAL_END);
  if (p < HUE_START) {
    const t = (p - NEUTRAL_END) / (HUE_START - NEUTRAL_END);
    const eased = t * t * (3 - 2 * t);
    const from = neutralRgb(1);
    const to = hueRgb(0);
    const mix = (i: 0 | 1 | 2) => Math.round(from[i] + (to[i] - from[i]) * eased);
    return [mix(0), mix(1), mix(2)];
  }
  return hueRgb(hueAt(p));
}

/** The searchable color at a bar position. The blend zone snaps to whichever end is nearer. */
export function colorPickAt(position: number): GalleryColorPick {
  const p = clamp01(position);
  if (p < (NEUTRAL_END + HUE_START) / 2) {
    const f = Math.min(1, p / NEUTRAL_END);
    return {
      position: p,
      hex: toHex(neutralRgb(f)),
      name: f < 0.3 ? "black" : f > 0.72 ? "white" : "gray",
      hue: null,
      lightness: neutralLightness(f),
    };
  }
  const hue = p < HUE_START ? 0 : hueAt(p);
  return { position: p, hex: toHex(hueRgb(hue)), name: hueName(hue), hue, lightness: 0 };
}
