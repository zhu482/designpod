export type RotateCorner = 'nw' | 'ne' | 'sw' | 'se';

export type RotateFramingMode = 'contain' | 'fill';

export type RotateTransform = {
  angle: number;
  flipX: boolean;
  flipY: boolean;
  framing: RotateFramingMode;
};

export type InitialRotateDrag = {
  corner: RotateCorner;
  pointerId: number;
  clientX: number;
  clientY: number;
  centerX: number;
  centerY: number;
};

const CARDINAL_SNAP_ANGLES = [0, 45, 90, 135, 180, -135, -90, -45] as const;

/** Normalize any degree value into `(-180, 180]` rounded to 0.1°. */
export function normalizeAngle(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  let wrapped = ((degrees + 180) % 360 + 360) % 360 - 180;
  wrapped = Math.round(wrapped * 10) / 10;
  if (Math.abs(wrapped) < 0.05) return 0;
  if (wrapped <= -180 || Math.abs(wrapped - 180) < 0.05) return 180;
  return wrapped;
}

function angularDistance(a: number, b: number): number {
  const diff = Math.abs((((a - b + 180) % 360) + 360) % 360 - 180);
  return diff;
}

/** Snap to 15° increments with Shift, or softly magnetize near cardinal 45° stops. */
export function snapAngle(
  degrees: number,
  options?: { shiftKey?: boolean; magneticThreshold?: number },
): { angle: number; snapped: boolean } {
  const normalized = normalizeAngle(degrees);
  if (options?.shiftKey) {
    return {
      angle: normalizeAngle(Math.round(normalized / 15) * 15),
      snapped: true,
    };
  }
  const threshold = options?.magneticThreshold ?? 2.5;
  for (const target of CARDINAL_SNAP_ANGLES) {
    if (angularDistance(normalized, target) <= threshold) {
      return { angle: target, snapped: true };
    }
  }
  return { angle: normalized, snapped: false };
}

/** Signed sweep angle delta (degrees) around `center` from `start` to `current`. */
export function computePointerDeltaAngle(
  center: { x: number; y: number },
  start: { x: number; y: number },
  current: { x: number; y: number },
): number {
  const a0 = Math.atan2(start.y - center.y, start.x - center.x) * (180 / Math.PI);
  const a1 = Math.atan2(current.y - center.y, current.x - center.x) * (180 / Math.PI);
  return a1 - a0;
}

/** Output pixel dimensions and cover scale for either `contain` (transparent corners) or `fill` (straighten crop). */
export function computeRotateOutputMetrics(
  naturalWidth: number,
  naturalHeight: number,
  angle: number,
  framing: RotateFramingMode,
): { width: number; height: number; fillScale: number } {
  const W = Math.max(1, Math.round(naturalWidth) || 1);
  const H = Math.max(1, Math.round(naturalHeight) || 1);
  const norm = normalizeAngle(angle);

  const quarterRemainder = Math.abs(((norm % 90) + 90) % 90);
  if (quarterRemainder < 1e-6 || Math.abs(quarterRemainder - 90) < 1e-6) {
    const quarterTurns = Math.round(norm / 90);
    const swap = Math.abs(quarterTurns) % 2 === 1;
    return {
      width: swap ? H : W,
      height: swap ? W : H,
      fillScale: 1,
    };
  }

  if (framing === 'contain') {
    const rad = (norm * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const s = Math.abs(Math.sin(rad));
    return {
      width: Math.max(1, Math.round(W * c + H * s)),
      height: Math.max(1, Math.round(W * s + H * c)),
      fillScale: 1,
    };
  }

  const nearestQuarter = Math.round(norm / 90);
  const swap = Math.abs(nearestQuarter) % 2 === 1;
  const width = swap ? H : W;
  const height = swap ? W : H;
  const remDeg = norm - nearestQuarter * 90;
  const remRad = (remDeg * Math.PI) / 180;
  const rc = Math.cos(remRad);
  const rs = Math.abs(Math.sin(remRad));
  const fillScale = Math.max(rc + (height / width) * rs, (width / height) * rs + rc);
  return { width, height, fillScale };
}

export function isIdentityRotate(transform: RotateTransform): boolean {
  return Math.abs(normalizeAngle(transform.angle)) < 0.05 && !transform.flipX && !transform.flipY;
}

export function formatAngle(degrees: number): string {
  const norm = normalizeAngle(degrees);
  const text = Number.isInteger(norm) ? String(norm) : norm.toFixed(1).replace(/\.0$/, '');
  return `${text}°`;
}
