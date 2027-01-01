import type { PromptGalleryPaletteSwatch } from "@designpod/canvas-contracts/inspiration";
import type { GalleryColorPick } from "./color-bar-model";
import { hueDistance } from "./color-bar-model";

/** Below this chroma a swatch counts as black, gray or white rather than a hue. */
const NEUTRAL_CHROMA = 0.045;
const HUE_TOLERANCE = 20;
const LIGHTNESS_TOLERANCE = 0.17;
/** The picked color must cover at least this share of the image to count as a match. */
const MIN_COLOR_COVERAGE = 0.15;
const SWATCHES_PER_ITEM = 5;

/**
 * Palettes of a whole catalog flattened into typed arrays (five swatch slots per item), so
 * scoring every item for a new pick is one tight loop that keeps up with a drag.
 */
export interface ColorIndex {
  readonly size: number;
  readonly lightness: Float32Array;
  readonly chroma: Float32Array;
  readonly hue: Float32Array;
  readonly share: Float32Array;
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function hexToOklch(hex: string): readonly [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const value = Number.parseInt(match[1], 16);
  const r = srgbToLinear((value >> 16) & 255);
  const g = srgbToLinear((value >> 8) & 255);
  const b = srgbToLinear(value & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [lightness, Math.hypot(a, bb), ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360];
}

export function buildColorIndex(
  items: readonly { readonly palette?: readonly PromptGalleryPaletteSwatch[] | undefined }[],
): ColorIndex {
  const slots = items.length * SWATCHES_PER_ITEM;
  const index: ColorIndex = {
    size: items.length,
    lightness: new Float32Array(slots),
    chroma: new Float32Array(slots),
    hue: new Float32Array(slots),
    share: new Float32Array(slots),
  };
  const converted = new Map<string, readonly [number, number, number] | null>();
  items.forEach((item, i) => {
    item.palette?.slice(0, SWATCHES_PER_ITEM).forEach((swatch, k) => {
      let lch = converted.get(swatch.hex);
      if (lch === undefined) {
        lch = hexToOklch(swatch.hex);
        converted.set(swatch.hex, lch);
      }
      if (!lch) return;
      const slot = i * SWATCHES_PER_ITEM + k;
      index.lightness[slot] = lch[0];
      index.chroma[slot] = lch[1];
      index.hue[slot] = lch[2];
      index.share[slot] = swatch.pct / 100;
    });
  });
  return index;
}

/**
 * Scores every item for a pick: the share of the image the picked color covers, rounded to
 * tenths, or 0 when it covers too little to count. Aligned with the items the index was built from.
 */
export function scoreColorIndex(index: ColorIndex, pick: GalleryColorPick): Float32Array {
  const scores = new Float32Array(index.size);
  const { lightness, chroma, hue, share } = index;
  for (let i = 0; i < index.size; i += 1) {
    let covered = 0;
    for (let slot = i * SWATCHES_PER_ITEM; slot < (i + 1) * SWATCHES_PER_ITEM; slot += 1) {
      const swatchShare = share[slot] ?? 0;
      if (swatchShare === 0) continue;
      const c = chroma[slot] ?? 0;
      const matches =
        pick.hue === null
          ? c < NEUTRAL_CHROMA &&
            Math.abs((lightness[slot] ?? 0) - pick.lightness) <= LIGHTNESS_TOLERANCE
          : c >= NEUTRAL_CHROMA && hueDistance(hue[slot] ?? 0, pick.hue) <= HUE_TOLERANCE;
      if (matches) covered += swatchShare;
    }
    scores[i] = covered >= MIN_COLOR_COVERAGE ? Math.round(covered * 10) / 10 : 0;
  }
  return scores;
}
