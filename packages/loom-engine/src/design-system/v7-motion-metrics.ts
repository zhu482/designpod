/**
 * Pure visual, color, CSS transform decomposition, motion-primitive classification,
 * and bot-challenge detection helpers for DesignPod V7.7 capture.
 */

import type {
  V7ProbeAnimatedCandidate,
  V7ProbeCanvasEntry,
  V7ProbeColorEntry,
  V7ProbeLayeredDepthStage,
  V7ProbeMotionLibsDetail,
  V7ProbePaletteSummary,
  V7ProbeParsedMotionTrack,
  V7ProbeScrollTriggerEntry,
  V7ProbeVideoEntry,
} from "./v7-web-probes.types.js";

export const BOT_CHALLENGE_TITLES: readonly string[] = [
  "just a moment",
  "attention required",
  "access denied",
  "verify you are human",
  "robot check",
  "security check",
  "cloudflare",
];

export function isBotChallengeTitle(title: string | undefined): boolean {
  const lower = (title ?? "").trim().toLowerCase();
  if (!lower) return false;
  return BOT_CHALLENGE_TITLES.some((hint) => lower.includes(hint));
}

export function rgbStrToHex(colorStr: string | null | undefined): string | null {
  if (!colorStr) return null;
  const s = colorStr.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
  const m =
    /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:\s*[,/]\s*([0-9.]+))?\s*\)$/i.exec(s);
  if (!m) return null;
  const r = Math.max(0, Math.min(255, Math.round(Number(m[1]))));
  const g = Math.max(0, Math.min(255, Math.round(Number(m[2]))));
  const b = Math.max(0, Math.min(255, Math.round(Number(m[3]))));
  const a = m[4] !== undefined ? Number(m[4]) : 1;
  if (a < 0.08) return null;
  const hex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function hexLum(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function hexChroma(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

export interface DecomposedCssMatrix {
  readonly tx: number;
  readonly ty: number;
  readonly rotDeg: number;
  readonly sx: number;
  readonly sy: number;
}

export function decomposeCssMatrix(mStr: string | null | undefined): DecomposedCssMatrix {
  const identity: DecomposedCssMatrix = { tx: 0, ty: 0, rotDeg: 0, sx: 1, sy: 1 };
  if (!mStr || mStr === "none") return identity;
  const nums = (mStr.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) ?? []).map(Number);
  if (mStr.startsWith("matrix3d(") && nums.length === 16) {
    const a = nums[0]!;
    const b = nums[1]!;
    const tx = nums[12]!;
    const ty = nums[13]!;
    const sx = Math.hypot(a, b);
    const sy = Math.hypot(nums[4]!, nums[5]!);
    const rotDeg = (Math.atan2(b, a) * 180) / Math.PI;
    return {
      tx: Math.round(tx * 10) / 10,
      ty: Math.round(ty * 10) / 10,
      rotDeg: Math.round(rotDeg * 10) / 10,
      sx: Math.round(sx * 1000) / 1000,
      sy: Math.round(sy * 1000) / 1000,
    };
  }
  if (mStr.startsWith("matrix(") && nums.length === 6) {
    const [a, b, c, d, tx, ty] = nums as [number, number, number, number, number, number];
    const sx = Math.hypot(a, b);
    const sy = Math.hypot(c, d);
    const rotDeg = (Math.atan2(b, a) * 180) / Math.PI;
    return {
      tx: Math.round(tx * 10) / 10,
      ty: Math.round(ty * 10) / 10,
      rotDeg: Math.round(rotDeg * 10) / 10,
      sx: Math.round(sx * 1000) / 1000,
      sy: Math.round(sy * 1000) / 1000,
    };
  }
  return identity;
}

export function parseCssBlur(fltStr: string | null | undefined): number {
  if (!fltStr || fltStr === "none") return 0;
  const m = /blur\(([0-9.]+)px\)/i.exec(fltStr);
  return m?.[1] ? Math.round(Number(m[1]) * 100) / 100 : 0;
}

export function classifyMotionPrimitives(input: {
  readonly motionLibsDetail?: V7ProbeMotionLibsDetail;
  readonly canvases?: readonly V7ProbeCanvasEntry[];
  readonly layeredDepthStages?: readonly V7ProbeLayeredDepthStage[];
  readonly stickyTracks?: ReadonlyArray<{ readonly parentHeightVh: number }>;
  readonly videos?: readonly V7ProbeVideoEntry[];
  readonly scrollTriggers?: readonly V7ProbeScrollTriggerEntry[];
  readonly opticalMasks?: readonly string[];
  readonly selectorTransitions?: readonly string[];
  readonly topAnimated?: readonly V7ProbeAnimatedCandidate[];
}): {
  readonly motionPrimitives: readonly string[];
  readonly parsedMotionTracks: readonly V7ProbeParsedMotionTrack[];
} {
  const prims = new Set<string>();
  const libs = input.motionLibsDetail;
  if (libs?.lenis) prims.add("lenis-smooth-scroll");
  if (libs?.gsap && libs.scrollTrigger) prims.add("gsap-scrolltrigger-choreography");
  if (libs?.drawSvg) prims.add("svg-path-draw-with-tracking-marker");
  if (libs?.draggable) prims.add("draggable-inertia-marquee");
  if (input.canvases?.some((c) => c.role === "scroll-scrub-canvas")) {
    prims.add("scroll-scrub-canvas-sequence");
  }
  if ((input.layeredDepthStages?.length ?? 0) > 0) {
    prims.add("multiplane-cutout-25d-parallax");
  }
  if (input.stickyTracks?.some((s) => s.parentHeightVh >= 1.5)) {
    prims.add("sticky-chapter-stage");
  }
  if ((input.videos?.length ?? 0) > 0) {
    prims.add("video-stage-backdrop");
  }
  for (const st of input.scrollTriggers ?? []) {
    if (st.pin) prims.add("pinned-scroll-hud");
    if (st.trigger?.toLowerCase().includes("footer")) {
      prims.add("footer-curtain-reveal");
    }
  }
  if ((input.opticalMasks?.length ?? 0) > 0) {
    prims.add("optical-mask-depth");
  }
  if (
    input.selectorTransitions?.some(
      (t) => t.includes("cubic-bezier(.34,1.") || t.includes("cubic-bezier(0.34, 1."),
    )
  ) {
    prims.add("spring-overshoot-micro");
  }

  const parsedMotionTracks: V7ProbeParsedMotionTrack[] = [];
  for (const a of input.topAnimated ?? []) {
    const m0 = decomposeCssMatrix(a.first.t);
    const m1 = decomposeCssMatrix(a.last.t);
    const b0 = parseCssBlur(a.first.flt);
    const b1 = parseCssBlur(a.last.flt);
    const op0 = a.first.op;
    const op1 = a.last.op;
    const tr0 = a.first.tr || "none";
    const tr1 = a.last.tr || "none";
    const sc0 = a.first.sc || "none";
    const sc1 = a.last.sc || "none";
    const ro0 = a.first.ro || "none";
    const ro1 = a.last.ro || "none";

    const dtx = Math.round((m1.tx - m0.tx) * 10) / 10;
    const dty = Math.round((m1.ty - m0.ty) * 10) / 10;
    const drot = Math.round((m1.rotDeg - m0.rotDeg) * 10) / 10;
    const dsx = Math.round((m1.sx - m0.sx) * 1000) / 1000;
    const dblur = Math.round((b1 - b0) * 100) / 100;
    const dop = Math.round((op1 - op0) * 1000) / 1000;

    const kind: string[] = [];
    if (Math.abs(drot) >= 1.5) {
      prims.add("scroll-tilt-parallax");
      kind.push(`rotate(${m0.rotDeg}°→${m1.rotDeg}°)`);
    }
    if (ro0 !== ro1 && (ro0 !== "none" || ro1 !== "none")) {
      prims.add("scroll-tilt-parallax");
      kind.push(`css-rotate(${ro0}→${ro1})`);
    }
    if (Math.abs(dty) >= 8) {
      prims.add("scroll-y-parallax");
      kind.push(`translateY(${m0.ty}px→${m1.ty}px)`);
    }
    if (tr0 !== tr1 && (tr0 !== "none" || tr1 !== "none")) {
      prims.add(a.tag === "span" ? "word-by-word-scroll-reveal" : "scroll-y-parallax");
      kind.push(`css-translate(${tr0}→${tr1})`);
    }
    if (Math.abs(dtx) >= 8) {
      if (a.cls.toLowerCase().includes("marquee")) {
        prims.add("infinite-marquee");
        kind.push("marquee-x");
      } else {
        prims.add("scroll-x-drift");
        kind.push(`translateX(${m0.tx}px→${m1.tx}px)`);
      }
    }
    if (Math.abs(dsx) >= 0.03) {
      prims.add("scroll-scale-zoom");
      kind.push(`scale(${m0.sx}→${m1.sx})`);
    }
    if (sc0 !== sc1 && (sc0 !== "none" || sc1 !== "none")) {
      prims.add("scroll-scale-zoom");
      kind.push(`css-scale(${sc0}→${sc1})`);
    }
    if (Math.abs(dblur) >= 0.5) {
      prims.add("scroll-blur-focus");
      kind.push(`blur(${b0}px→${b1}px)`);
    }
    if (Math.abs(dop) >= 0.12) {
      prims.add(a.tag === "span" ? "word-by-word-scroll-reveal" : "scroll-opacity-crossfade");
      kind.push(`opacity(${op0}→${op1})`);
    }
    if (a.clipSteps >= 2) {
      prims.add("scroll-clip-reveal");
      kind.push("clip-path");
    }

    if (kind.length > 0) {
      parsedMotionTracks.push({
        el: `<${a.tag} ${a.size}> .${a.cls.slice(0, 36)}`,
        yVh: a.yVh,
        text: a.text,
        motion: kind.join(" + "),
      });
    }
  }

  return {
    motionPrimitives: Array.from(prims).sort(),
    parsedMotionTracks,
  };
}

export function buildPaletteSummary(input: {
  readonly bodyBg?: string;
  readonly surfaceBgs?: ReadonlyArray<readonly [string, number]>;
  readonly textInks?: ReadonlyArray<readonly [string, number]>;
  readonly accentCandidates?: ReadonlyArray<readonly [string, number]>;
  readonly borderColors?: ReadonlyArray<readonly [string, number]>;
}): V7ProbePaletteSummary {
  const mapColors = (entries?: ReadonlyArray<readonly [string, number]>): V7ProbeColorEntry[] => {
    const out: V7ProbeColorEntry[] = [];
    const seen = new Set<string>();
    for (const [raw, weight] of entries ?? []) {
      const hex = rgbStrToHex(raw);
      if (!hex || seen.has(hex)) continue;
      seen.add(hex);
      const lum = Math.round(hexLum(hex) * 10) / 10;
      const chroma = Math.round(hexChroma(hex) * 10) / 10;
      out.push({
        hex,
        weight,
        lum,
        chroma,
        polarity: lum < 75 ? "dark" : lum > 180 ? "light" : "mid",
      });
    }
    return out;
  };

  const surfaces = mapColors(input.surfaceBgs);
  const inks = mapColors(input.textInks);
  const accents = mapColors(input.accentCandidates)
    .filter((c) => c.chroma >= 30)
    .sort((a, b) => b.chroma - a.chroma || b.weight - a.weight);
  const borders = mapColors(input.borderColors);

  const hasDark = surfaces.slice(0, 6).some((s) => s.polarity === "dark");
  const hasLight = surfaces.slice(0, 6).some((s) => s.polarity === "light");
  const bodyBgHex = rgbStrToHex(input.bodyBg) ?? "#FFFFFF";
  const tone: "light" | "dark" | "mixed" =
    hasDark && hasLight ? "mixed" : hexLum(bodyBgHex) < 85 ? "dark" : "light";

  return {
    bodyBgHex,
    tone,
    surfaces: surfaces.slice(0, 8),
    inks: inks.slice(0, 6),
    accents: accents.slice(0, 5),
    borders: borders.slice(0, 4),
  };
}
