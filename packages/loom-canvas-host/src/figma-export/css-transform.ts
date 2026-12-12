import type { FigMatrix } from "./fig-schema";
import type { BoxRect } from "./text-nodes";

/** 2D affine matrix `[a, b, c, d, e, f]` matching SVG/CSS `matrix(a, b, c, d, e, f)`. */
export type Affine2D = readonly [number, number, number, number, number, number];

export const IDENTITY_AFFINE: Affine2D = [1, 0, 0, 1, 0, 0];

export function isIdentityLinear(m: Affine2D): boolean {
  return (
    Math.abs(m[0] - 1) < 1e-4 &&
    Math.abs(m[1]) < 1e-4 &&
    Math.abs(m[2]) < 1e-4 &&
    Math.abs(m[3] - 1) < 1e-4
  );
}

export function mulAffine(m1: Affine2D, m2: Affine2D): Affine2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function invertAffine(m: Affine2D): Affine2D | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return null;
  const inv = 1 / det;
  const a = m[3] * inv;
  const b = -m[1] * inv;
  const c = -m[2] * inv;
  const d = m[0] * inv;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export function affineToFigMatrix(m: Affine2D): FigMatrix {
  return {
    m00: m[0],
    m01: m[2],
    m02: m[4],
    m10: m[1],
    m11: m[3],
    m12: m[5],
  };
}

/**
 * Parses the 2x2 linear part `[a, b, c, d]` of a computed CSS `transform` (`matrix(...)` or
 * `matrix3d(...)`). Returns `null` when the transform is `none` or identity linear.
 */
export function parseCssTransformLinear(
  rawTransform: string | null | undefined,
): readonly [number, number, number, number] | null {
  if (!rawTransform) return null;
  const trimmed = rawTransform.trim();
  if (!trimmed || trimmed === "none") return null;

  const m2 = /^matrix\(\s*([^)]+)\s*\)$/i.exec(trimmed);
  if (m2?.[1]) {
    const nums = m2[1].split(/[\s,]+/).map(Number.parseFloat);
    if (nums.length >= 4 && nums.slice(0, 4).every(Number.isFinite)) {
      const [a, b, c, d] = nums as [number, number, number, number];
      if (!isIdentityLinear([a, b, c, d, 0, 0])) return [a, b, c, d];
    }
    return null;
  }

  const m3 = /^matrix3d\(\s*([^)]+)\s*\)$/i.exec(trimmed);
  if (m3?.[1]) {
    const nums = m3[1].split(/[\s,]+/).map(Number.parseFloat);
    if (nums.length >= 16 && nums.every(Number.isFinite)) {
      // Column-major 4x4: a=m0, b=m1, c=m4, d=m5
      const a = nums[0]!;
      const b = nums[1]!;
      const c = nums[4]!;
      const d = nums[5]!;
      if (!isIdentityLinear([a, b, c, d, 0, 0])) return [a, b, c, d];
    }
  }
  return null;
}

export interface ResolvedElementAffineGeometry {
  readonly localWidth: number;
  readonly localHeight: number;
  readonly worldMatrix: Affine2D;
  readonly relMatrix: Affine2D;
  readonly hasNonIdentityTransform: boolean;
}

function readPreTransformLocalSize(
  el: Element,
  style: CSSStyleDeclaration,
  fallbackRect: BoxRect,
): { width: number; height: number } | null {
  if (typeof HTMLElement !== "undefined" && el instanceof HTMLElement) {
    // Wait: in jsdom offsetWidth/offsetHeight are both 0; fall back to CSS explicit dimensions.
    const ow = el.offsetWidth;
    const oh = el.offsetHeight;
    if (ow > 0 || oh > 0) {
      return { width: ow, height: oh };
    }
  }
  const cssW = Number.parseFloat(style.width);
  const cssH = Number.parseFloat(style.height);
  if (Number.isFinite(cssW) && Number.isFinite(cssH) && (cssW > 0 || cssH > 0)) {
    return { width: Math.max(0, cssW), height: Math.max(0, cssH) };
  }
  const attrW = Number.parseFloat(el.getAttribute("width") ?? "");
  const attrH = Number.parseFloat(el.getAttribute("height") ?? "");
  if (Number.isFinite(attrW) && Number.isFinite(attrH) && (attrW > 0 || attrH > 0)) {
    return { width: Math.max(0, attrW), height: Math.max(0, attrH) };
  }
  if (fallbackRect.width > 0 || fallbackRect.height > 0) {
    return { width: fallbackRect.width, height: fallbackRect.height };
  }
  return null;
}

/**
 * Recovers an element's exact pre-transform local size and exact 2D affine matrix in both
 * viewport (`worldMatrix`) and parent-local (`relMatrix`) coordinates.
 *
 * Uses the exact AABB-corner identity: for any linear transform `[[a, c], [b, d]]` applied to a
 * box `(localW, localH)`, `rect.left = originX + min(0, a*w, c*h, a*w + c*h)` and
 * `rect.top = originY + min(0, b*w, d*h, b*w + d*h)`, which automatically accounts for flex/grid,
 * scroll, `transform-origin`, and arbitrarily nested ancestor transforms.
 */
export function resolveElementAffineGeometry(
  el: Element,
  style: CSSStyleDeclaration,
  rect: BoxRect,
  parentWorld: Affine2D,
): ResolvedElementAffineGeometry | null {
  const localLinear = parseCssTransformLinear(style.transform);
  const parentHasLinear = !isIdentityLinear(parentWorld);

  if (!localLinear && !parentHasLinear) {
    const worldMatrix: Affine2D = [1, 0, 0, 1, rect.x, rect.y];
    const relMatrix: Affine2D = [1, 0, 0, 1, rect.x - parentWorld[4], rect.y - parentWorld[5]];
    return {
      localWidth: rect.width,
      localHeight: rect.height,
      worldMatrix,
      relMatrix,
      hasNonIdentityTransform: false,
    };
  }

  const localSize = readPreTransformLocalSize(el, style, rect);
  if (!localSize) return null;

  const [la, lb, lc, ld] = localLinear ?? [1, 0, 0, 1];
  // Compose parent world linear part with element's local linear transform.
  const wa = parentWorld[0] * la + parentWorld[2] * lb;
  const wb = parentWorld[1] * la + parentWorld[3] * lb;
  const wc = parentWorld[0] * lc + parentWorld[2] * ld;
  const wd = parentWorld[1] * lc + parentWorld[3] * ld;

  const det = wa * wd - wb * wc;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) {
    return null;
  }

  const w = localSize.width;
  const h = localSize.height;
  const minDx = Math.min(0, wa * w, wc * h, wa * w + wc * h);
  const minDy = Math.min(0, wb * w, wd * h, wb * w + wd * h);
  const wx = rect.x - minDx;
  const wy = rect.y - minDy;
  const worldMatrix: Affine2D = [wa, wb, wc, wd, wx, wy];

  const invParent = invertAffine(parentWorld);
  const relMatrix: Affine2D = invParent
    ? mulAffine(invParent, worldMatrix)
    : [la, lb, lc, ld, wx - parentWorld[4], wy - parentWorld[5]];

  return {
    localWidth: w,
    localHeight: h,
    worldMatrix,
    relMatrix,
    hasNonIdentityTransform: !isIdentityLinear(relMatrix),
  };
}
