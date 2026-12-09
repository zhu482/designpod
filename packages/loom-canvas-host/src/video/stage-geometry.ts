import { clampNumber } from "./engine";
import type { LoomVideoClip } from "./types";

export interface StageBoxSize {
  width: number;
  height: number;
}

export interface MediaDimensions {
  w: number;
  h: number;
}

/**
 * Computes the tight rendered box `(width, height)` for a visual media clip inside `stageBox`.
 * - For `contain` (default): matches the exact media aspect ratio so portrait/square assets
 *   get a tight selection box and never block pointer clicks on underlying layers.
 * - For `cover`: matches `stageBox` so all 4 resize handles remain visible and grabbable.
 */
export function computeMediaLayerBox(
  clip: LoomVideoClip,
  stageBox: StageBoxSize,
  projectDims: StageBoxSize,
  naturalDims?: MediaDimensions,
): StageBoxSize {
  const stageW = Math.max(1, stageBox.width);
  const stageH = Math.max(1, stageBox.height);
  if (clip.transform.fit === "cover") {
    return { width: stageW, height: stageH };
  }
  const mediaW = naturalDims?.w || clip.intrinsicWidth || projectDims.width || stageW;
  const mediaH = naturalDims?.h || clip.intrinsicHeight || projectDims.height || stageH;
  const mediaAspect = Math.max(0.05, mediaW / Math.max(1, mediaH));
  const stageAspect = stageW / stageH;
  if (mediaAspect >= stageAspect) {
    return { width: stageW, height: stageW / mediaAspect };
  }
  return { width: stageH * mediaAspect, height: stageH };
}

/**
 * Builds GPU-composited `transform` in stage-pixel coordinates so drag offsets track the
 * pointer 1:1 regardless of whether the layer is portrait, landscape, or auto-sized text.
 */
export function buildLayerTransformCss(
  clip: LoomVideoClip,
  vs: { offsetXPercent: number; offsetYPercent: number; scaleMult: number },
  stageBox: StageBoxSize,
): string {
  const offsetXPx = ((clip.transform.x + vs.offsetXPercent) / 100) * stageBox.width;
  const offsetYPx = ((clip.transform.y + vs.offsetYPercent) / 100) * stageBox.height;
  const sx = clip.transform.scale * vs.scaleMult * (clip.transform.flipH ? -1 : 1);
  const sy = clip.transform.scale * vs.scaleMult * (clip.transform.flipV ? -1 : 1);
  return `translate3d(calc(-50% + ${offsetXPx.toFixed(2)}px), calc(-50% + ${offsetYPx.toFixed(2)}px), 0) rotate(${clip.transform.rotation}deg) scale(${sx}, ${sy})`;
}

/**
 * Builds the unscaled selection overlay transform (position + rotation only; scale is applied
 * to width/height directly so borders stay 1.5px crisp and corner handles never distort).
 */
export function buildSelectionTransformCss(
  clip: LoomVideoClip,
  vs: { offsetXPercent: number; offsetYPercent: number },
  stageBox: StageBoxSize,
): string {
  const offsetXPx = ((clip.transform.x + vs.offsetXPercent) / 100) * stageBox.width;
  const offsetYPx = ((clip.transform.y + vs.offsetYPercent) / 100) * stageBox.height;
  return `translate3d(calc(-50% + ${offsetXPx.toFixed(2)}px), calc(-50% + ${offsetYPx.toFixed(2)}px), 0) rotate(${clip.transform.rotation}deg)`;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return `rgba(20, 21, 24, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${clampNumber(alpha, 0, 1)})`;
}
