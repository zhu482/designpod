/** H8 optical vector reconstruction. One closed outline; two genuine counter holes. */
export type Point = [number, number];
export type Segment = {
  start: Point;
  c1: Point;
  c2: Point;
  end: Point;
  row?: number;
};

type CubicRow = [number, number, number, number, number, number, number, number];

const rows: readonly CubicRow[] = [
  [13.9, 23.5, 13.9, 11, 32.7, 11, 32.7, 23.5],
  [32.7, 23.5, 32.7, 49.5, 32.7, 75.5, 32.7, 101.4],
  [32.7, 101.4, 32.7, 120.7, 42.6, 131, 57.4, 131],
  [57.4, 131, 63, 131, 67.6, 130, 71.6, 128],
  [71.6, 128, 68.3, 121, 66.5, 113, 66.5, 104.6],
  [66.5, 104.6, 66.5, 78.3, 88.9, 57, 116.6, 57],
  [116.6, 57, 133.8, 57, 149, 65.6, 158.1, 78.7],
  [158.1, 78.7, 167.2, 65.6, 182.4, 57, 199.6, 57],
  [199.6, 57, 221.3, 57, 239.3, 71, 246, 90.8],
  [246, 90.8, 252.5, 80.2, 260.3, 71.1, 272.7, 64.1],
  [272.7, 64.1, 292.8, 52, 317.9, 59.1, 331.9, 76.4],
  [331.9, 76.4, 341, 65.1, 354.9, 58.5, 368.6, 58.5],
  [368.6, 58.5, 395.9, 58.5, 415.7, 78.1, 415.7, 105.7],
  [415.7, 105.7, 415.7, 117.3, 415.7, 128.9, 415.7, 140.5],
  [415.7, 140.5, 415.7, 145.7, 411.5, 149.9, 406.3, 149.9],
  [406.3, 149.9, 401.1, 149.9, 396.9, 145.7, 396.9, 140.5],
  [396.9, 140.5, 396.9, 128.9, 396.9, 117.3, 396.9, 105.7],
  [396.9, 105.7, 396.9, 88.6, 384.4, 77.3, 368.6, 77.3],
  [368.6, 77.3, 353.1, 77.3, 341.1, 88.1, 341.1, 104.5],
  [341.1, 104.5, 341.1, 116.4, 341.1, 128.4, 341.1, 140.3],
  [341.1, 140.3, 341.1, 145.5, 336.9, 149.7, 331.7, 149.7],
  [331.7, 149.7, 326.5, 149.7, 322.3, 145.5, 322.3, 140.3],
  [322.3, 140.3, 322.3, 127.7, 322.3, 115, 322.3, 102.4],
  [322.3, 102.4, 322.3, 79, 300.4, 69, 282.7, 79.9],
  [282.7, 79.9, 265, 91, 253.4, 119, 237.2, 135.1],
  [237.2, 135.1, 226.7, 146.1, 214.6, 152.2, 199.6, 152.2],
  [199.6, 152.2, 182.4, 152.2, 167.2, 143.6, 158.1, 130.5],
  [158.1, 130.5, 149, 143.6, 133.8, 152.2, 116.6, 152.2],
  [116.6, 152.2, 103.5, 152.2, 91.4, 147.4, 82.4, 139.5],
  [82.4, 139.5, 75.4, 146.3, 67.7, 149.8, 57.4, 149.8],
  [57.4, 149.8, 31.3, 149.8, 13.9, 130.2, 13.9, 101.4],
  [13.9, 101.4, 13.9, 75.4, 13.9, 49.5, 13.9, 23.5],
];

export const clamp = (x: number): number => Math.max(0, Math.min(1, x));

export function smooth(x: number): number {
  const clamped = clamp(x);
  return clamped * clamped * (3 - 2 * clamped);
}

const mixPoint = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function split(s: Segment): Segment[] {
  const a = mixPoint(s.start, s.c1, 0.5);
  const b = mixPoint(s.c1, s.c2, 0.5);
  const c = mixPoint(s.c2, s.end, 0.5);
  const d = mixPoint(a, b, 0.5);
  const e = mixPoint(b, c, 0.5);
  const f = mixPoint(d, e, 0.5);
  return [
    { start: s.start, c1: a, c2: d, end: f },
    { start: f, c1: e, c2: c, end: s.end },
  ];
}

const segments: Segment[] = rows.flatMap((r, row) => {
  let s: Segment[] = [{ start: [r[0], r[1]], c1: [r[2], r[3]], c2: [r[4], r[5]], end: [r[6], r[7]] }];
  for (let i = 0; i < 2; i++) {
    s = s.flatMap(split);
  }
  return s.map((segment) => ({ ...segment, row }));
});

const fmt = (v: number): string => String(Math.round(v * 1000) / 1000);
const pair = (p: Point): string => p.map(fmt).join(" ");

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  const k = 0.5522847498307936;
  return `M${fmt(cx + rx)} ${fmt(cy)}C${fmt(cx + rx)} ${fmt(cy + ry * k)} ${fmt(cx + rx * k)} ${fmt(cy + ry)} ${fmt(cx)} ${fmt(cy + ry)}C${fmt(cx - rx * k)} ${fmt(cy + ry)} ${fmt(cx - rx)} ${fmt(cy + ry * k)} ${fmt(cx - rx)} ${fmt(cy)}C${fmt(cx - rx)} ${fmt(cy - ry * k)} ${fmt(cx - rx * k)} ${fmt(cy - ry)} ${fmt(cx)} ${fmt(cy - ry)}C${fmt(cx + rx * k)} ${fmt(cy - ry)} ${fmt(cx + rx)} ${fmt(cy - ry * k)} ${fmt(cx + rx)} ${fmt(cy)}Z`;
}

const fallbackStart: Point = [13.9, 23.5];
const firstSegment = segments[0] ?? { start: fallbackStart };

// Static master, identical to the approved H8 optical SVG.
export const staticPath: string =
  `M${pair(firstSegment.start)}${segments.map((s) => `C${pair(s.c1)} ${pair(s.c2)} ${pair(s.end)}`).join("")}Z` +
  ellipse(116.6, 104.6, 31.3, 28.8) +
  ellipse(199.6, 104.6, 31.6, 28.8);

export const loadingDuration = 4.6;

const collapsedEnds: readonly Point[] = [
  [23.3, 95.2],
  [32.7, 95.2],
  [57.4, 95.2],
  [71.6, 95.2],
  [71.6, 95.2],
  [116.6, 95.2],
  [158.1, 95.2],
  [199.6, 95.2],
  [246, 95.2],
  [272.7, 95.2],
  [331.9, 95.2],
  [368.6, 95.2],
  [406.3, 95.2],
  [415.7, 104.6],
  [406.3, 114],
  [396.9, 114],
  [396.9, 114],
  [368.6, 114],
  [341.1, 114],
  [341.1, 114],
  [331.7, 114],
  [322.3, 114],
  [322.3, 114],
  [282.7, 114],
  [237.2, 114],
  [199.6, 114],
  [158.1, 114],
  [116.6, 114],
  [82.4, 114],
  [57.4, 114],
  [23.3, 114],
  [13.9, 104.6],
];

const collapsedCaps: Record<number, [Point, Point]> = {
  0: [
    [13.9, 99.4085],
    [18.1085, 95.2],
  ],
  13: [
    [411.4915, 95.2],
    [415.7, 99.4085],
  ],
  14: [
    [415.7, 109.7915],
    [411.4915, 114],
  ],
  31: [
    [18.1085, 114],
    [13.9, 109.7915],
  ],
};

const collapsedSegments: Segment[] = collapsedEnds.flatMap((end, i) => {
  const start: Point = i > 0 ? (collapsedEnds[i - 1] ?? [13.9, 104.6]) : [13.9, 104.6];
  const cap = collapsedCaps[i];
  const c1 = cap ? cap[0] : mixPoint(start, end, 1 / 3);
  const c2 = cap ? cap[1] : mixPoint(start, end, 2 / 3);
  let parts: Segment[] = [{ start, c1, c2, end }];
  for (let j = 0; j < 2; j++) {
    parts = parts.flatMap(split);
  }
  return parts;
});

const smoother = (x: number): number => {
  const clamped = clamp(x);
  return clamped * clamped * clamped * (clamped * (clamped * 6 - 15) + 10);
};

function spring(t: number, omega: number, damping: number): number {
  if (t <= 0) return 0;
  const w = omega * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-damping * omega * t) * (Math.cos(w * t) + ((damping * omega) / w) * Math.sin(w * t));
}

function glyphDelay(x: number): number {
  const a = smooth((x - 46) / 20);
  const b = smooth((x - 146) / 26);
  const c = smooth((x - 250) / 44);
  const d = smooth((x - 335) / 25);
  const weights = [1 - a, a * (1 - b), b * (1 - c), c * (1 - d), d];
  return weights.reduce((sum, w, i) => sum + w * (0.66 + i * 0.075), 0);
}

export function opening(t: number, x: number, strength = 1): number {
  // The V2 unfold response, including its tiny natural undershoot after release.
  const r = spring(t - glyphDelay(x), 13.5, 0.64 + (1 - strength) * 0.08);
  return r + (1 - r) * smoother((t - 2.0) / 0.42);
}

function drawEase(x: number): number {
  const clamped = clamp(x);
  if (clamped === 0 || clamped === 1) return clamped;
  let lo = 0;
  let hi = 1;
  let u = clamped;
  for (let i = 0; i < 14; i++) {
    const v = 3 * (1 - u) * (1 - u) * u * 0.38 + 3 * (1 - u) * u * u * 0.18 + u * u * u;
    if (v < clamped) lo = u;
    else hi = u;
    u = (lo + hi) * 0.5;
  }
  return 3 * (1 - u) * u * u + u * u * u;
}

export function threadProgress(t: number): number {
  return drawEase((t - 0.12) / 0.54);
}

function bendAt(t: number, x: number): number {
  const local = t - glyphDelay(x);
  return local < 0 || t >= 2.42
    ? 0
    : 0.7 * Math.exp(-6 * local) * Math.sin(13 * local) * (1 - smoother((t - 2) / 0.42));
}

export function loadingAmount(t: number, x: number, strength = 1): number {
  const phase = ((t % loadingDuration) + loadingDuration) % loadingDuration;
  if (phase < 3.12) return opening(phase, x, strength);
  const delay = 0.14 * (1 - smoother((x - 14) / 402));
  return 1 - smoother((phase - 3.12 - delay) / 0.78);
}

function unfoldPath(amount: (x: number) => number, time: number, draw = 1): string {
  const tipRadius = smoother(draw / 0.045);
  const finish = (point: Point, source: Point): Point => {
    let [x, y] = point;
    x += bendAt(time, source[0]) * (source[1] - 104.6) * 0.04;
    // Grow a round-ended vector thread; never crossfade to another asset.
    if (draw < 1) {
      if (x < 23.3) x = 23.3 + (x - 23.3) * tipRadius;
      else if (x > 406.3) x = 23.3 + 383 * draw + (x - 406.3) * tipRadius;
      else x = 23.3 + (x - 23.3) * draw;
      y = 104.6 + (y - 104.6) * tipRadius;
    }
    return [x, y];
  };

  const outer = (i: number, key: "start" | "c1" | "c2" | "end"): Point => {
    const seg = segments[i];
    const collapsed = collapsedSegments[i];
    if (!seg || !collapsed) return [0, 0];
    const target = seg[key];
    const from = collapsed[key];
    const stemWeight = smoother((target[0] - 300) / 22) * smoother((target[1] - 107) / 24);
    const capX = target[0] < 367 ? 331.7 : 406.3;
    let p = amount(target[0] + (capX - target[0]) * stemWeight);
    // L is one coherent stroke in V2. Stagger only its joining bridge to O.
    const row = seg.row ?? 0;
    if (row <= 2 || row >= 30) {
      p = amount(23.3);
    } else if (row === 3 || row === 29) {
      const bridge = smooth((target[0] - 57.4) / (row === 3 ? 14.2 : 25));
      p = amount(23.3) * (1 - bridge) + amount(116.6) * bridge;
    }
    const point = mixPoint(from, target, p);
    // Let the free terminals trail the arches; do not square the progress.
    const tip = smoother((target[0] - 306) / 24) * smoother((target[1] - 110) / 25);
    if (p > 0 && p < 1) {
      point[1] += (target[1] - from[1]) * (p * p - p) * 0.1 * tip;
      const capBottom = target[0] < 367 ? 149.7 : 149.9;
      const curvature = (Math.sqrt(p) - p) * smooth(p / 0.15);
      point[1] -= (capBottom - target[1]) * curvature * stemWeight * smooth((target[1] - 125) / 15);
    }
    return finish(point, target);
  };

  let d = `M${pair(outer(0, "start"))}`;
  for (let i = 0; i < segments.length; i++) {
    d += `C${pair(outer(i, "c1"))} ${pair(outer(i, "c2"))} ${pair(outer(i, "end"))}`;
  }
  d += "Z";

  const k = 0.5522847498307936;
  const counters: readonly [number, number][] = [
    [116.6, 31.3],
    [199.6, 31.6],
  ];
  for (const [cx, rx] of counters) {
    const p = amount(cx);
    const actualRy = Math.max(0, 38.2 * p - 9.4);
    const holeX = rx * smooth(actualRy / 7);
    const ry = 28.8;
    const cp: readonly Point[] = [
      [cx + holeX, 104.6],
      [cx + holeX, 104.6 + ry * k],
      [cx + holeX * k, 104.6 + ry],
      [cx, 104.6 + ry],
      [cx - holeX * k, 104.6 + ry],
      [cx - holeX, 104.6 + ry * k],
      [cx - holeX, 104.6],
      [cx - holeX, 104.6 - ry * k],
      [cx - holeX * k, 104.6 - ry],
      [cx, 104.6 - ry],
      [cx + holeX * k, 104.6 - ry],
      [cx + holeX, 104.6 - ry * k],
      [cx + holeX, 104.6],
    ];
    const map = (q: Point): Point => {
      const local = amount(q[0]);
      const holeRy = Math.max(0, 38.2 * local - 9.4);
      return finish([q[0], 104.6 + ((q[1] - 104.6) * holeRy) / 28.8], q);
    };
    const cp0 = cp[0];
    if (!cp0) continue;
    d += `M${pair(map(cp0))}`;
    for (let i = 1; i + 2 < cp.length; i += 3) {
      const p1 = cp[i];
      const p2 = cp[i + 1];
      const p3 = cp[i + 2];
      if (!p1 || !p2 || !p3) continue;
      d += `C${pair(map(p1))} ${pair(map(p2))} ${pair(map(p3))}`;
    }
    d += "Z";
  }
  return d;
}

export function loadingPath(t: number, strength = 1): string {
  const phase = ((t % loadingDuration) + loadingDuration) % loadingDuration;
  const draw = phase < 3.12 ? threadProgress(phase) : 1 - smoother((phase - 4.04) / 0.46);
  return unfoldPath((x) => loadingAmount(phase, x, strength), phase, draw);
}

// Approved V9 eye expression: deform the same closed outline and real counters.
const targets: Record<number, readonly number[]> = {
  2: [32.7, 101.4, 32.7, 112, 42.6, 114.6, 57.4, 114.6],
  3: [57.4, 114.6, 63, 114.6, 65, 110.5, 66.5, 104.6],
  4: [66.5, 104.6, 66.5, 104.6, 66.5, 104.6, 66.5, 104.6],
  29: [82.4, 111.58, 75.4, 124.9, 67.7, 133.4, 57.4, 133.4],
  30: [57.4, 133.4, 31.3, 133.4, 13.9, 125, 13.9, 101.4],
  9: [246, 101.84, 252.5, 89.4, 260.3, 72.2, 272.7, 64.1],
  10: [272.7, 64.1, 292.8, 52, 317.9, 59.1, 331.9, 76.4],
  24: [282.7, 79.9, 266, 90, 259, 111.4, 237.2, 110.7],
};

// Hold the L bowl while the eyes close, retaining horizontal tangents and weight.
const leftLidOffset = (x: number): number => {
  const weight = smooth((x - 33) / 32) * (1 - smooth((x - 147) / 23));
  const arc = 4 * Math.max(0, 1 - ((x - 116.6) / 50) ** 2) ** 2;
  return (17 + arc) * weight;
};

const leftClosed: Record<number, readonly number[]> = {
  2: rows[2] ?? [],
  3: [57.4, 131, 63, 131, 66.5, 126.8, 66.5, 121.6],
  4: [66.5, 121.6, 66.5, 121.6, 66.5, 121.6, 66.5, 121.6],
  29: [82.4, 111.58 + leftLidOffset(82.4), 75.4, 141.9, 67.7, 149.8, 57.4, 149.8],
  30: rows[30] ?? [],
};

for (const [row, values] of Object.entries(leftClosed)) {
  targets[Number(row)] = values.map((v, i) => (i % 2 ? v - leftLidOffset(values[i - 1] ?? 0) : v));
}

const blinkTargets: Record<number, Segment[]> = Object.fromEntries(
  Object.entries(targets).map(([row, r]) => {
    let s: Segment[] = [
      {
        start: [r[0] ?? 0, r[1] ?? 0],
        c1: [r[2] ?? 0, r[3] ?? 0],
        c2: [r[4] ?? 0, r[5] ?? 0],
        end: [r[6] ?? 0, r[7] ?? 0],
      },
    ];
    for (let i = 0; i < 2; i++) {
      s = s.flatMap(split);
    }
    return [Number(row), s];
  }),
);

export type Pose = {
  left?: number;
  right?: number;
  breath?: number;
  tip?: number;
  gazeX?: number;
  gazeY?: number;
  leftSize?: number;
  rightSize?: number;
};

export function eyesPath({
  left = 0,
  right = 0,
  breath = 0,
  tip = 0,
  gazeX = 0,
  gazeY = 0,
  leftSize = 0,
  rightSize = 0,
}: Pose = {}): string {
  const lidArc = (x: number, cx: number): number => 4 * Math.max(0, 1 - ((x - cx) / 50) ** 2) ** 2;
  const weights = (x: number): [number, number] => {
    const across = smooth((x - 147) / 23);
    const a = smooth((x - 33) / 32) * (1 - across);
    const b = across * (1 - smooth((x - 249) / 48));
    return [a, b];
  };
  const finish = ([x, y]: Point, source: Point): Point => {
    const [a, b] = weights(x);
    const close = left * a + right * b;
    const rise = breath * (a + b) + leftSize * a + rightSize * b;
    const tail = smooth((x - 350) / 40) * smooth((y - 110) / 30) * tip;
    // The upper lid travels farther; the closed lid retains a shallow curve.
    const arc = lidArc(x, 116.6) * left * a + lidArc(x, 199.6) * right * b;
    return [x + gazeX * 0.1 * (a + b), y + (source[1] - 104.6) * rise + 17 * close + arc + tail];
  };
  const warp = (p: Point): Point => {
    const [a, b] = weights(p[0]);
    return finish([p[0], 104.6 + (p[1] - 104.6) * (1 - 0.8 * (left * a + right * b))], p);
  };

  let d = `M${pair(warp(firstSegment.start))}`;
  for (const [index, s] of segments.entries()) {
    const row = s.row ?? -1;
    const target = blinkTargets[row]?.[index % 4];
    const point = (key: "c1" | "c2" | "end"): Point => {
      if (!target) return warp(s[key]);
      const factor = row === 9 || row === 10 || row === 24 ? right : left;
      return finish(mixPoint(s[key], target[key], factor), s[key]);
    };
    d += `C${pair(point("c1"))} ${pair(point("c2"))} ${pair(point("end"))}`;
  }
  d += "Z";

  const counters: readonly [number, number, number][] = [
    [0, 116.6, 31.3],
    [1, 199.6, 31.6],
  ];
  for (const [i, cx, rx] of counters) {
    const close = i === 0 ? left : right;
    const size = i === 0 ? leftSize : rightSize;
    if (!close && !size && !gazeX && !gazeY) {
      d += ellipse(cx, 104.6, rx, 28.8 * (1 + breath));
      continue;
    }
    const k = 0.5522847498307936;
    const ry = 28.8;
    const points: readonly Point[] = [
      [rx, 0],
      [rx, ry * k],
      [rx * k, ry],
      [0, ry],
      [-rx * k, ry],
      [-rx, ry * k],
      [-rx, 0],
      [-rx, -ry * k],
      [-rx * k, -ry],
      [0, -ry],
      [rx * k, -ry],
      [rx, -ry * k],
      [rx, 0],
    ];
    const map = ([x, y]: Point): Point => [
      cx + x * (1 + 0.008 * close + 0.4 * size) + gazeX * (1 - 0.5 * close),
      104.6 +
        y * Math.max(0, 1 - close) ** 1.2 * (1 + size + breath) +
        17 * close +
        lidArc(cx + x, cx) * close +
        gazeY * (1 - close),
    ];
    const p0 = points[0];
    if (!p0) continue;
    d += `M${pair(map(p0))}`;
    for (let j = 1; j + 2 < points.length; j += 3) {
      const p1 = points[j];
      const p2 = points[j + 1];
      const p3 = points[j + 2];
      if (!p1 || !p2 || !p3) continue;
      d += `C${pair(map(p1))} ${pair(map(p2))} ${pair(map(p3))}`;
    }
    d += "Z";
  }
  return d;
}

export function blink(t: number): number {
  if (t < 0 || t > 0.492) return 0;
  if (t < 0.14) return smoother(t / 0.14);
  if (t < 0.152) return 1;
  const u = clamp((t - 0.152) / 0.34);
  return 1 - smoother(1 - (1 - u) ** 1.45);
}

export const expressionDuration = 2.65;

export function expression(t: number): Pose {
  if (t < 0 || t >= expressionDuration) return {};
  const arrive = smoother(t / 0.38);
  const turn = smoother((t - 0.95) / 0.42);
  const settle = 1 - smoother((t - 1.88) / 0.63);
  const look = arrive * settle;
  const leftClose = 0.2 * (1 - turn) * look;
  const rightClose = 0.16 * turn * look;
  return {
    left: leftClose + (1 - leftClose) * blink(t - 2.02),
    right: rightClose + (1 - rightClose) * blink(t - 2.042),
    leftSize: 0.045 * turn * look,
    rightSize: 0.065 * (1 - turn) * look,
    gazeX: (4.8 - 8.6 * turn) * look,
    gazeY: (-2.8 + 1.7 * turn) * look,
  };
}
