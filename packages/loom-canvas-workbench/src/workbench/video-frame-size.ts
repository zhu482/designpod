import { isCanvasCardAspectMismatched, resolveVideoAspectSize } from '@designpod/canvas-contracts/canvas-layout';

export const VIDEO_FRAME_HEIGHT = 300;

export const VIDEO_FRAME_SIZES: Record<string, { width: number; height: number }> = {
  '1:1': { width: 300, height: VIDEO_FRAME_HEIGHT },
  '3:4': { width: 225, height: VIDEO_FRAME_HEIGHT },
  '4:3': { width: 400, height: VIDEO_FRAME_HEIGHT },
  '9:16': { width: 169, height: VIDEO_FRAME_HEIGHT },
  '16:9': { width: 534, height: VIDEO_FRAME_HEIGHT },
  '21:9': { width: 560, height: 240 },
};

function greatestCommonDivisor(left: number, right: number): number {
  let a = Math.round(Math.abs(left));
  let b = Math.round(Math.abs(right));
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

/** Return the exact reduced ratio stored on the connected source image. */
export function imageAspectFromDimensions(width?: number, height?: number): string | undefined {
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
  const divisor = greatestCommonDivisor(width, height);
  return `${Math.round(width) / divisor}:${Math.round(height) / divisor}`;
}

const LEGACY_VIDEO_FRAME_SIZES = [
  { width: 320, height: 320 },
  { width: 420, height: 315 },
  { width: 420, height: 236 },
  { width: 460, height: 560 },
  { width: 440, height: 520 },
  { width: 420, height: 440 },
  { width: 640, height: 360 },
];

export function getVideoFrameSize(aspect = '16:9') {
  return VIDEO_FRAME_SIZES[aspect] ?? resolveVideoAspectSize(aspect);
}

export function isLegacyVideoFrameSize(width?: number, height?: number) {
  if (!width || !height) return true;
  return LEGACY_VIDEO_FRAME_SIZES.some(size => size.width === width && size.height === height);
}

export function resolveVideoFrameSize(width?: number, height?: number, aspect = '16:9') {
  const target = getVideoFrameSize(aspect);
  if (isLegacyVideoFrameSize(width, height) || isCanvasCardAspectMismatched(width, height, target.width, target.height)) {
    return target;
  }
  return { width: width!, height: height! };
}
