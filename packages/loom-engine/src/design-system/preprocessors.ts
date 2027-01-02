import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

import type {
  DesignSystemBrowserSnapshotInput,
  DesignSystemCaptureMode,
  DesignSystemCompositionSpec,
  DesignSystemDensity,
  DesignSystemModality,
  DesignSystemSpecIR,
} from "@designpod/canvas-contracts/design-system";
import { resolveAgentBrowserBin } from "../browser/agent-browser-service.js";
import { resolveFfmpegBinary } from "../web-design/video-hydrator.js";
import { contrastHex, hexToRgb, mixHex, rgbToHex } from "./compiler.js";
import {
  analyzeImageFrameMetrics,
  computeFrameDiffRatio,
  computeSmartScrollStops,
  convertFrameToWebp,
  isBlankVoidFrame,
  isDuplicateFrame,
  writeContactSheetJpg,
  writeFullpagePreviewWebp,
} from "./v7-frame-filter.js";
import {
  buildPaletteSummary,
  classifyMotionPrimitives,
  isBotChallengeTitle,
} from "./v7-motion-metrics.js";
import type {
  V7ProbeCanvasEntry,
  V7ProbeHoverInteraction,
  V7ProbeLayeredDepthStage,
  V7ProbeMotionLibsDetail,
  V7ProbeNavAtTop,
  V7ProbePaletteSummary,
  V7ProbeParsedMotionTrack,
  V7ProbeScrollDeltaResult,
  V7ProbeScrollTriggerEntry,
  V7ProbeSpacingBaseUnit,
  V7ProbeVideoEntry,
  V7ProbeVisualModule,
} from "./v7-web-probes.js";
import {
  buildHoverStyleSnapshotScript,
  V7_DEEP_PROBE_SCRIPT,
  V7_SCROLL_DELTA_SCRIPT,
  WEB_CLEAN_OVERLAYS_SCRIPT,
} from "./v7-web-probes.js";

export interface RawColorCluster {
  readonly hex: string;
  readonly ratio: number;
  readonly saturation: number;
  readonly luminance: number;
  readonly roleHint?: string;
}

export interface ExtractedDesignEvidence {
  readonly modality: DesignSystemModality;
  readonly source: string;
  readonly title?: string;
  readonly captureMode: DesignSystemCaptureMode;
  readonly elapsedMs: number;
  readonly polarity: "light" | "dark";
  readonly canvasColor: string;
  readonly surfaceColor: string;
  readonly inkColor: string;
  readonly secondaryInkColor: string;
  readonly primaryColor: string;
  readonly accentColors: readonly string[];
  readonly borderColor: string;
  readonly displayFont: string;
  readonly bodyFont: string;
  readonly monoFont: string;
  readonly measuredTypography?: {
    readonly h1Size?: string;
    readonly h1Weight?: number;
    readonly h1LineHeight?: string;
    readonly h1Tracking?: string;
    readonly h2Size?: string;
    readonly h2Weight?: number;
    readonly bodySize?: string;
    readonly bodyLineHeight?: string;
  };
  readonly radii: {
    readonly card: string;
    readonly button: string;
    readonly input: string;
    readonly image: string;
  };
  readonly shadows: readonly string[];
  readonly heroGradients?: readonly string[];
  readonly hasBackdropBlur: boolean;
  readonly motionMs: number;
  readonly motionCurve: string;
  readonly motionSignals?: {
    readonly keyframesCount: number;
    readonly hasVideo: boolean;
    readonly hasCanvas: boolean;
    readonly hasStickyHeader: boolean;
  };
  readonly heroMediaRole?: "full-bleed" | "behind-text" | "split-right" | "below-hero" | "none";
  readonly hasPresentationMockupFrame?: boolean;
  readonly composition?: DesignSystemCompositionSpec;
  readonly screenshotPath?: string;
  readonly palette: readonly RawColorCluster[];
  readonly provenanceNote: string;
}

/**
 * Browser DOM evaluation script ported from validated v2.4 extractor:
 * - Resolves CSS Color 4 (`lab()`, `oklch()`, `color-mix()`) via 1x1 offscreen canvas
 * - Filters Emoji fonts and boosts h1/h2 display typography 10x
 * - Scores primary accents CTA-first (buttons/links) and ignores decorative badges
 * - Excludes small avatars (<=72px) from image border-radius statistics
 * - Splits comma-separated CSS transition timing functions safely inside parentheses
 */
export const WEB_EXTRACTION_DOM_SCRIPT = `(() => {
  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  const probeCtx = probeCanvas.getContext("2d", { willReadFrequently: true });
  const toHex = (raw, baseRgb) => {
    if (!raw || raw === "transparent" || raw === "none" || raw === "rgba(0, 0, 0, 0)") return null;
    try {
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = "rgba(0,0,0,0)";
      probeCtx.fillStyle = raw;
      probeCtx.fillRect(0, 0, 1, 1);
      const d = probeCtx.getImageData(0, 0, 1, 1).data;
      if (d[3] < 12) return null;
      let r = d[0], g = d[1], b = d[2];
      if (d[3] < 245 && baseRgb) {
        const a = d[3] / 255;
        r = Math.round(r * a + baseRgb[0] * (1 - a));
        g = Math.round(g * a + baseRgb[1] * (1 - a));
        b = Math.round(b * a + baseRgb[2] * (1 - a));
      }
      const h = (v) => v.toString(16).padStart(2, "0").toUpperCase();
      return "#" + h(r) + h(g) + h(b);
    } catch {
      return null;
    }
  };
  const hexToRgbTuple = (hex) => {
    if (!hex || !hex.startsWith("#") || hex.length !== 7) return [255, 255, 255];
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  };
  const splitCssList = (str) => {
    const out = [];
    let cur = "";
    let depth = 0;
    for (const ch of String(str || "")) {
      if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const isEmojiFont = (f) => /emoji|symbol|dingbat|wingding/i.test(f || "");
  const normalizeBuildFont = (raw) => {
    const f = String(raw || "").trim().replace(/^["']|["']$/g, "");
    const nextMatch = /^__([A-Za-z][A-Za-z0-9_]*?)(?:_Fallback)?_[0-9a-f]{4,12}$/i.exec(f);
    if (nextMatch) return nextMatch[1].replace(/_/g, " ").trim();
    return f;
  };
  const cleanFont = (stack) => {
    for (const part of String(stack || "").split(",")) {
      const f = normalizeBuildFont(part);
      if (f && !isEmojiFont(f) && !/^(system-ui|-apple-system|blinkmacsystemfont|sans-serif|serif|monospace)$/i.test(f)) {
        return f;
      }
    }
    return "Inter";
  };

  const bgWeights = new Map();
  const textWeights = new Map();
  const ctaWeights = new Map();
  const borderWeights = new Map();
  const displayFonts = new Map();
  const bodyFonts = new Map();
  const monoFonts = new Map();
  const cardRadii = new Map();
  const btnRadii = new Map();
  const inputRadii = new Map();
  const imgRadii = new Map();
  const shadows = new Map();
  const heroGradients = new Set();
  const durations = new Map();
  const curves = new Map();
  let blurHits = 0;
  let hasVideo = false;
  let hasCanvas = false;
  let hasStickyHeader = false;
  let keyframesCount = 0;
  let measuredH1 = null;
  let measuredH2 = null;
  let measuredBody = null;
  let heroMediaRole = "none";

  const bump = (map, key, w) => {
    if (!key) return;
    map.set(key, (map.get(key) || 0) + w);
  };

  const bodyBg = toHex(getComputedStyle(document.body).backgroundColor) || toHex(getComputedStyle(document.documentElement).backgroundColor) || "#FFFFFF";
  const baseRgb = hexToRgbTuple(bodyBg);
  const all = Array.from(document.querySelectorAll("*")).slice(0, 900);
  for (const el of all) {
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "meta" || tag === "link") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number.parseFloat(cs.opacity) < 0.05) continue;

    const area = Math.min(rect.width * rect.height, 1440 * 900);
    const bg = toHex(cs.backgroundColor, baseRgb);
    const fg = toHex(cs.color, baseRgb);
    const bd = Number.parseFloat(cs.borderTopWidth) > 0 ? toHex(cs.borderTopColor, baseRgb) : null;
    if (bg) bump(bgWeights, bg, Math.sqrt(area));
    if (fg && (el.textContent || "").trim().length > 0) bump(textWeights, fg, Math.min((el.textContent || "").trim().length, 80));
    if (bd) bump(borderWeights, bd, 1);

    const isCta = tag === "button" || (tag === "a" && rect.height >= 28 && rect.height <= 64 && bg && bg !== bodyBg);
    if (isCta && bg) bump(ctaWeights, bg, 12);

    const fam = cleanFont(cs.fontFamily);
    const fs = Number.parseFloat(cs.fontSize) || 14;
    if (tag === "code" || tag === "pre" || /mono/i.test(cs.fontFamily)) {
      bump(monoFonts, fam, 5);
    } else if (tag === "h1" || tag === "h2" || fs >= 26) {
      bump(displayFonts, fam, tag === "h1" || tag === "h2" ? 10 : 3);
    } else if (fs >= 12 && fs <= 18) {
      bump(bodyFonts, fam, 2);
    }

    const rad = Math.round(Number.parseFloat(cs.borderRadius) || 0);
    if (isCta) bump(btnRadii, rad >= 40 ? "9999px" : rad + "px", 3);
    else if (tag === "input" || tag === "textarea") bump(inputRadii, rad >= 40 ? "9999px" : rad + "px", 3);
    else if (tag === "img" && Math.max(rect.width, rect.height) > 72) bump(imgRadii, rad + "px", Math.sqrt(area));
    else if (rad > 0 && rect.width >= 160 && rect.height >= 80) bump(cardRadii, rad + "px", 2);

    if (cs.boxShadow && cs.boxShadow !== "none") bump(shadows, cs.boxShadow, 1);
    if (cs.backdropFilter && cs.backdropFilter.includes("blur")) blurHits++;
    if (cs.backgroundImage && /gradient\\(/i.test(cs.backgroundImage) && rect.top < 1100 && rect.width >= 200 && rect.height >= 120 && heroGradients.size < 4) {
      heroGradients.add(cs.backgroundImage.slice(0, 260));
    }
    if (tag === "video" && rect.width > 120 && rect.height > 80) hasVideo = true;
    if (tag === "canvas" && rect.width > 120 && rect.height > 80) hasCanvas = true;
    if ((tag === "header" || tag === "nav") && (cs.position === "fixed" || cs.position === "sticky")) hasStickyHeader = true;
    if (!measuredH1 && tag === "h1" && rect.top < 1100 && fs >= 28) {
      measuredH1 = { size: Math.round(fs) + "px", weight: Number.parseInt(cs.fontWeight, 10) || 600, lineHeight: cs.lineHeight, tracking: cs.letterSpacing };
    }
    if (!measuredH2 && tag === "h2" && fs >= 22) {
      measuredH2 = { size: Math.round(fs) + "px", weight: Number.parseInt(cs.fontWeight, 10) || 600 };
    }
    if (!measuredBody && tag === "p" && (el.textContent || "").trim().length >= 30 && fs >= 13 && fs <= 22) {
      measuredBody = { size: Math.round(fs) + "px", lineHeight: cs.lineHeight };
    }

    if (cs.transitionDuration && cs.transitionDuration !== "0s") {
      for (const d of splitCssList(cs.transitionDuration)) {
        const ms = d.endsWith("ms") ? Number.parseFloat(d) : Number.parseFloat(d) * 1000;
        if (ms >= 60 && ms <= 600) bump(durations, Math.round(ms), 1);
      }
      for (const c of splitCssList(cs.transitionTimingFunction)) {
        if (c) bump(curves, c, 1);
      }
    }
  }

  const topKeys = (m, n = 8) => Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, w]) => ({ key: k, weight: Math.round(w) }));
  // Measure real above-the-fold layout composition (hero alignment, restraint, grid, nav, whitespace)
  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  let heroAlignment = "left";
  let heroArchetype = "editorial-left";
  let heroRestraint = "balanced";
  let gridSystem = "12-column";
  let navPattern = "standard-links";
  let maxContentWidth = "1200px";
  let whitespaceRatio = "balanced-editorial";
  try {
    const h1 = Array.from(document.querySelectorAll("h1, [role='heading']")).find((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 80 && r.height > 20 && r.top >= 0 && r.top < vh * 0.85;
    });
    if (h1) {
      const hr = h1.getBoundingClientRect();
      const hcs = getComputedStyle(h1);
      const centerOffset = Math.abs((hr.left + hr.width / 2) - vw / 2);
      const isCentered = hcs.textAlign === "center" || (centerOffset < vw * 0.08 && hr.left > vw * 0.16);
      heroAlignment = isCentered ? "center" : "left";
      const heroCtas = Array.from(document.querySelectorAll("a, button")).filter((n) => {
        const r = n.getBoundingClientRect();
        return r.top > hr.bottom - 12 && r.top < Math.min(vh, hr.bottom + 240) && r.height >= 28 && r.height <= 64 && r.width >= 60;
      });
      const heroBadges = Array.from(document.querySelectorAll("a, span, div")).filter((n) => {
        const r = n.getBoundingClientRect();
        return r.bottom <= hr.top + 8 && r.top > 60 && r.height >= 18 && r.height <= 36 && r.width >= 60 && r.width <= 340;
      });
      if (heroCtas.length <= 1 && heroBadges.length === 0) heroRestraint = "minimal-quiet";
      else if (heroCtas.length >= 2 && heroBadges.length >= 1) heroRestraint = "rich-showcase";
      else heroRestraint = "balanced";

      const hasRightMedia = Array.from(document.querySelectorAll("img, svg, video, canvas, section, div")).some((n) => {
        const r = n.getBoundingClientRect();
        return r.left > vw * 0.48 && r.width > vw * 0.3 && r.height > 200 && r.top < hr.bottom + 80 && r.bottom > hr.top;
      });
      const hasBelowShowcase = Array.from(document.querySelectorAll("img, video, section, div")).some((n) => {
        const r = n.getBoundingClientRect();
        return r.top >= hr.bottom + 20 && r.top < vh && r.width > vw * 0.62 && r.height > 220;
      });
      if (hasRightMedia && heroAlignment === "left") { heroArchetype = "split-media"; heroMediaRole = "split-right"; }
      else if (hasBelowShowcase && heroAlignment === "left") { heroArchetype = "workbench-preview"; heroMediaRole = "below-hero"; }
      else if (heroAlignment === "center") { heroArchetype = "centered-focus"; heroMediaRole = hasBelowShowcase ? "below-hero" : (hasVideo || hasCanvas || heroGradients.size > 0 ? "behind-text" : "none"); }
      else { heroArchetype = "editorial-left"; heroMediaRole = hasVideo || hasCanvas ? "full-bleed" : "none"; }
    }
    try {
      for (const sheet of Array.from(document.styleSheets || [])) {
        try {
          for (const rule of Array.from(sheet.cssRules || [])) {
            if (rule.type === 7) keyframesCount++;
          }
        } catch {}
      }
    } catch {}
    const hasSidebar = Array.from(document.querySelectorAll("aside, nav")).some((n) => {
      const r = n.getBoundingClientRect();
      return r.left < 40 && r.width >= 180 && r.width <= 320 && r.height > vh * 0.65;
    });
    const gridEls = Array.from(document.querySelectorAll("section, main, div")).filter((n) => {
      const cs = getComputedStyle(n);
      return cs.display === "grid" && n.children.length >= 3;
    });
    if (hasSidebar) {
      gridSystem = "sidebar-workbench";
      navPattern = "sidebar-rail";
    } else if (gridEls.length >= 2) {
      gridSystem = "bento-modular";
    } else {
      gridSystem = heroAlignment === "left" ? "asymmetric-split" : "12-column";
    }
    const header = document.querySelector("header, nav");
    if (header && navPattern !== "sidebar-rail") {
      const hBtn = header.querySelector("a[class*='btn'], a[class*='cta'], button");
      if (hBtn && Number.parseFloat(getComputedStyle(hBtn).borderRadius) >= 20) {
        navPattern = "minimal-pill-cta";
      }
    }
    const main = document.querySelector("main, section");
    if (main) {
      const mw = Number.parseFloat(getComputedStyle(main).maxWidth);
      if (Number.isFinite(mw) && mw >= 800 && mw <= 1600) maxContentWidth = Math.round(mw) + "px";
    }
    const textChars = (document.body.innerText || "").slice(0, 4000).length;
    if (textChars < 900) whitespaceRatio = "generous-gallery";
    else if (textChars > 2600) whitespaceRatio = "compact-dense";
  } catch {}
  return {
    title: document.title || location.hostname || "Web Design System",
    url: location.href,
    bodyBg,
    backgrounds: topKeys(bgWeights, 12),
    texts: topKeys(textWeights, 10),
    ctas: topKeys(ctaWeights, 8),
    borders: topKeys(borderWeights, 6),
    displayFonts: topKeys(displayFonts, 4),
    bodyFonts: topKeys(bodyFonts, 4),
    monoFonts: topKeys(monoFonts, 3),
    radii: {
      card: topKeys(cardRadii, 1)[0]?.key || "16px",
      button: topKeys(btnRadii, 1)[0]?.key || "10px",
      input: topKeys(inputRadii, 1)[0]?.key || "10px",
      image: topKeys(imgRadii, 1)[0]?.key || "12px",
    },
    shadows: topKeys(shadows, 4).map((x) => x.key),
    heroGradients: Array.from(heroGradients),
    hasBackdropBlur: blurHits > 0,
    motionMs: topKeys(durations, 1)[0]?.key || 150,
    motionCurve: topKeys(curves, 1)[0]?.key || "ease-out",
    motionSignals: { keyframesCount, hasVideo, hasCanvas, hasStickyHeader },
    heroMediaRole,
    measuredTypography: {
      ...(measuredH1 ? { h1Size: measuredH1.size, h1Weight: measuredH1.weight, h1LineHeight: measuredH1.lineHeight, h1Tracking: measuredH1.tracking } : {}),
      ...(measuredH2 ? { h2Size: measuredH2.size, h2Weight: measuredH2.weight } : {}),
      ...(measuredBody ? { bodySize: measuredBody.size, bodyLineHeight: measuredBody.lineHeight } : {}),
    },
    composition: {
      gridSystem,
      heroArchetype,
      heroAlignment,
      heroRestraint,
      whitespaceRatio,
      maxContentWidth,
      navPattern,
    },
  };
})()`;

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h: h * 360, s, l };
}

function colorDist(a: string, b: string): number {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return 999;
  return Math.hypot(ra.r - rb.r, ra.g - rb.g, ra.b - rb.b);
}

function analyzeRawRgbBuffer(
  buf: Buffer,
  width: number,
  height: number,
  region: "all" | "outer" | "inner",
): RawColorCluster[] {
  const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
  let total = 0;
  const xMin = region === "inner" ? Math.floor(width * 0.15) : 0;
  const xMax = region === "inner" ? Math.floor(width * 0.85) : width;
  const yMin = region === "inner" ? Math.floor(height * 0.15) : 0;
  const yMax = region === "inner" ? Math.floor(height * 0.85) : height;
  const marginX = Math.floor(width * 0.08);
  const marginY = Math.floor(height * 0.08);

  for (let y = yMin; y < yMax; y++) {
    for (let x = xMin; x < xMax; x++) {
      if (region === "outer") {
        const isEdge = x < marginX || x >= width - marginX || y < marginY || y >= height - marginY;
        if (!isEdge) continue;
      }
      const idx = (y * width + x) * 3;
      if (idx + 2 >= buf.length) continue;
      const r = buf[idx]!;
      const g = buf[idx + 1]!;
      const b = buf[idx + 2]!;
      const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
      const cur = buckets.get(key);
      if (cur) {
        cur.r += r;
        cur.g += g;
        cur.b += b;
        cur.count++;
      } else {
        buckets.set(key, { r, g, b, count: 1 });
      }
      total++;
    }
  }
  if (total === 0) return [];
  const raw = Array.from(buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
    .map((b) => {
      const r = b.r / b.count;
      const g = b.g / b.count;
      const bl = b.b / b.count;
      const hsl = rgbToHsl(r, g, bl);
      return {
        hex: rgbToHex({ r, g, b: bl }),
        ratio: b.count / total,
        saturation: hsl.s,
        luminance: hsl.l,
      };
    });

  // Merge perceptually close clusters (< 22 RGB distance)
  const merged: RawColorCluster[] = [];
  for (const c of raw) {
    const existing = merged.find((m) => colorDist(m.hex, c.hex) < 22);
    if (!existing) merged.push(c);
  }
  return merged;
}

async function decodeImageRgb(filePath: string, width = 320, height = 240): Promise<Buffer | null> {
  try {
    const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
    const { stdout } = await execFileAsync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-i",
        filePath,
        "-vf",
        `scale=${width}:${height}:flags=area`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
      ],
      { encoding: "buffer", maxBuffer: 4 * 1024 * 1024, timeout: 15_000 },
    );
    if (!stdout || stdout.length < width * height * 3) {
      return null;
    }
    return stdout;
  } catch {
    return null;
  }
}

export async function extractImageEvidence(
  imagePath: string,
  options?: { sourceLabel?: string; captureMode?: DesignSystemCaptureMode },
): Promise<ExtractedDesignEvidence> {
  const start = Date.now();
  const width = 320;
  const height = 240;
  const buf = await decodeImageRgb(imagePath, width, height);
  const source = options?.sourceLabel || basename(imagePath);

  if (!buf) {
    return {
      modality: "image",
      source,
      captureMode: options?.captureMode ?? "quick",
      elapsedMs: Date.now() - start,
      polarity: "light",
      canvasColor: "#F5F5F7",
      surfaceColor: "#FFFFFF",
      inkColor: "#141518",
      secondaryInkColor: "#5B5E66",
      primaryColor: "#141518",
      accentColors: ["#C7BEDB", "#EFB490"],
      borderColor: "#E6E7EB",
      displayFont: "Plus Jakarta Sans",
      bodyFont: "Inter",
      monoFont: "JetBrains Mono",
      radii: { card: "18px", button: "9999px", input: "14px", image: "14px" },
      shadows: ["0 8px 24px rgba(12, 18, 24, 0.06)"],
      hasBackdropBlur: false,
      motionMs: 140,
      motionCurve: "ease-out",
      palette: [],
      provenanceNote: "Image fallback defaults used (ffmpeg pixel decode unavailable).",
    };
  }

  const outer = analyzeRawRgbBuffer(buf, width, height, "outer");
  const inner = analyzeRawRgbBuffer(buf, width, height, "inner");
  const outerDominant = outer[0]?.hex || "#F5F5F7";
  const innerDominant = inner[0]?.hex || "#F5F5F7";
  const hasPresentationMockupFrame = colorDist(outerDominant, innerDominant) > 26;
  const activePalette = hasPresentationMockupFrame
    ? inner
    : analyzeRawRgbBuffer(buf, width, height, "all");

  const canvasCluster = activePalette[0] || {
    hex: "#F5F5F7",
    ratio: 0.5,
    saturation: 0,
    luminance: 0.96,
  };
  const isDark = canvasCluster.luminance < 0.42;
  const canvasColor = canvasCluster.hex;

  const surfaceCandidate = activePalette.find(
    (c) =>
      c.hex !== canvasColor &&
      c.saturation < 0.25 &&
      (isDark
        ? c.luminance > canvasCluster.luminance + 0.03 && c.luminance < 0.35
        : c.luminance >= 0.94),
  );
  const surfaceColor =
    surfaceCandidate?.hex || (isDark ? mixHex(canvasColor, "#FFFFFF", 0.08) : "#FFFFFF");

  const inkCandidate = activePalette.find((c) =>
    isDark ? c.luminance > 0.78 && c.saturation < 0.2 : c.luminance < 0.32 && c.saturation < 0.28,
  );
  const inkColor = inkCandidate?.hex || (isDark ? "#F5F5F7" : "#141518");
  const secondaryInkColor = isDark
    ? mixHex(inkColor, canvasColor, 0.35)
    : mixHex(inkColor, surfaceColor, 0.38);

  const saturatedAccents = activePalette
    .filter((c) => c.saturation >= 0.24 && c.luminance >= 0.18 && c.luminance <= 0.86)
    .map((c) => c.hex)
    .slice(0, 4);

  const highContrastAction = activePalette.find(
    (c) =>
      c.saturation >= 0.35 &&
      contrastHex("#FFFFFF", c.hex) >= 3.2 &&
      c.ratio >= 0.01 &&
      c.ratio <= 0.22,
  );
  const primaryColor = highContrastAction?.hex || (isDark ? "#F5F5F7" : inkColor);
  const borderColor = isDark
    ? mixHex(surfaceColor, "#FFFFFF", 0.12)
    : mixHex(canvasColor, "#000000", 0.08);

  return {
    modality: "image",
    source,
    captureMode: options?.captureMode ?? "quick",
    elapsedMs: Date.now() - start,
    polarity: isDark ? "dark" : "light",
    canvasColor,
    surfaceColor,
    inkColor,
    secondaryInkColor,
    primaryColor,
    accentColors: saturatedAccents,
    borderColor,
    displayFont: "Plus Jakarta Sans",
    bodyFont: "Inter",
    monoFont: "JetBrains Mono",
    radii: { card: "18px", button: "9999px", input: "14px", image: "14px" },
    shadows: [isDark ? "0 16px 40px rgba(0, 0, 0, 0.48)" : "0 8px 24px rgba(12, 18, 24, 0.05)"],
    hasBackdropBlur:
      !isDark &&
      canvasCluster.luminance >= 0.8 &&
      canvasCluster.luminance <= 0.91 &&
      surfaceCandidate !== undefined,
    motionMs: 140,
    motionCurve: "ease-out",
    hasPresentationMockupFrame,
    screenshotPath: imagePath,
    palette: activePalette,
    provenanceNote: `Image pixel-sampled (${width}x${height}, ${hasPresentationMockupFrame ? `auto-stripped outer presentation mockup frame ${outerDominant} -> inner ${canvasColor}` : `direct canvas ${canvasColor}`}).`,
  };
}

export async function extractVideoEvidence(
  videoPath: string,
  options?: { sourceLabel?: string; captureMode?: DesignSystemCaptureMode },
): Promise<ExtractedDesignEvidence> {
  const start = Date.now();
  const workDir = await mkdtemp(join(tmpdir(), "loom-ds-video-"));
  const source = options?.sourceLabel || basename(videoPath);
  try {
    try {
      const ffmpegBin = (await resolveFfmpegBinary()) ?? "ffmpeg";
      await execFileAsync(
        ffmpegBin,
        [
          "-v",
          "error",
          "-i",
          videoPath,
          "-vf",
          "fps=1,scale=640:-1",
          "-frames:v",
          "5",
          join(workDir, "frame-%02d.png"),
        ],
        { timeout: 30_000 },
      );
    } catch {
      // Fall through to frame check below
    }
    const frames = (await readdir(workDir))
      .filter((f) => f.endsWith(".png"))
      .sort()
      .map((f) => join(workDir, f));

    if (frames.length === 0) {
      return {
        ...(await extractImageEvidence(videoPath, options)),
        modality: "video",
        elapsedMs: Date.now() - start,
        provenanceNote: "Video fallback defaults (no keyframes extracted).",
      };
    }

    const midFrame = frames[Math.floor(frames.length / 2)]!;
    const base = await extractImageEvidence(midFrame, {
      sourceLabel: source,
      captureMode: options?.captureMode,
    });
    return {
      ...base,
      modality: "video",
      elapsedMs: Date.now() - start,
      motionMs: 180,
      motionCurve: "cubic-bezier(0.2, 0, 0, 1)",
      provenanceNote: `Video sampled (${frames.length} keyframes via ffmpeg; palette locked from representative UI frame).`,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface WebEvalPayload {
  readonly title?: string;
  readonly url?: string;
  readonly bodyBg?: string;
  readonly backgrounds?: ReadonlyArray<{ key: string; weight: number }>;
  readonly texts?: ReadonlyArray<{ key: string; weight: number }>;
  readonly ctas?: ReadonlyArray<{ key: string; weight: number }>;
  readonly borders?: ReadonlyArray<{ key: string; weight: number }>;
  readonly displayFonts?: ReadonlyArray<{ key: string; weight: number }>;
  readonly bodyFonts?: ReadonlyArray<{ key: string; weight: number }>;
  readonly monoFonts?: ReadonlyArray<{ key: string; weight: number }>;
  readonly radii?: { card?: string; button?: string; input?: string; image?: string };
  readonly shadows?: readonly string[];
  readonly heroGradients?: readonly string[];
  readonly hasBackdropBlur?: boolean;
  readonly motionMs?: number;
  readonly motionCurve?: string;
  readonly motionSignals?: {
    readonly keyframesCount: number;
    readonly hasVideo: boolean;
    readonly hasCanvas: boolean;
    readonly hasStickyHeader: boolean;
  };
  readonly heroMediaRole?: "full-bleed" | "behind-text" | "split-right" | "below-hero" | "none";
  readonly measuredTypography?: {
    readonly h1Size?: string;
    readonly h1Weight?: number;
    readonly h1LineHeight?: string;
    readonly h1Tracking?: string;
    readonly h2Size?: string;
    readonly h2Weight?: number;
    readonly bodySize?: string;
    readonly bodyLineHeight?: string;
  };
  readonly composition?: Partial<DesignSystemCompositionSpec>;
}

const UA_DEFAULT_COLORS = new Set(["#0000EE", "#551A8B", "#0000FF"]);

function isGenericOrNoiseFont(raw: string | undefined): boolean {
  if (!raw) return true;
  const clean = raw.replace(/['"]/g, "").trim();
  if (!clean) return true;
  return /^(system-ui|-apple-system|blinkmacsystemfont|sans-serif|serif|monospace|ui-sans-serif|ui-serif|ui-monospace|title|titles|heading|body|base-variable|inherit|initial)$/i.test(
    clean,
  );
}

function pickCleanFont(
  list: ReadonlyArray<{ key: string; weight: number }> | undefined,
  fallback: string,
): string {
  for (const item of list || []) {
    if (!isGenericOrNoiseFont(item.key)) return item.key;
  }
  return fallback;
}

export function evidenceFromWebPayload(
  payload: WebEvalPayload,
  elapsedMs: number,
  options?: { captureMode?: DesignSystemCaptureMode; screenshotPath?: string },
): ExtractedDesignEvidence {
  const filterNoiseColors = (list: ReadonlyArray<{ key: string; weight: number }> | undefined) =>
    (list || []).filter((item) => !UA_DEFAULT_COLORS.has((item.key || "").toUpperCase()));

  const cleanBgs = filterNoiseColors(payload.backgrounds);
  const cleanTexts = filterNoiseColors(payload.texts);
  const cleanCtas = filterNoiseColors(payload.ctas);
  const cleanBorders = filterNoiseColors(payload.borders);

  const canvasColor =
    payload.bodyBg && !UA_DEFAULT_COLORS.has(payload.bodyBg.toUpperCase())
      ? payload.bodyBg
      : cleanBgs[0]?.key || "#FFFFFF";
  const canvasRgb = hexToRgb(canvasColor) || { r: 255, g: 255, b: 255 };
  const canvasHsl = rgbToHsl(canvasRgb.r, canvasRgb.g, canvasRgb.b);
  const isDark = canvasHsl.l < 0.42;

  const surfaceCandidate = cleanBgs.find((b) => {
    if (b.key === canvasColor) return false;
    const rgb = hexToRgb(b.key);
    if (!rgb) return false;
    const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
    return hsl.s < 0.25 && (isDark ? hsl.l > canvasHsl.l && hsl.l < 0.32 : hsl.l >= 0.92);
  });
  const surfaceColor =
    surfaceCandidate?.key || (isDark ? mixHex(canvasColor, "#FFFFFF", 0.08) : "#FFFFFF");

  const inkCandidate = cleanTexts.find((t) => contrastHex(t.key, canvasColor) >= 4.5);
  const inkColor = inkCandidate?.key || (isDark ? "#F5F5F7" : "#141518");
  const secondaryCandidate = cleanTexts.find(
    (t) => t.key !== inkColor && contrastHex(t.key, surfaceColor) >= 4.5,
  );
  const secondaryInkColor = secondaryCandidate?.key || (isDark ? "#A1A5AE" : "#5B5E66");

  const ctaPrimary = cleanCtas.find((c) => {
    const rgb = hexToRgb(c.key);
    if (!rgb) return false;
    const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
    return hsl.s >= 0.25 || contrastHex(c.key, canvasColor) >= 5;
  });
  const primaryColor = ctaPrimary?.key || (isDark ? "#F5F5F7" : inkColor);

  const accentSet = new Set<string>();
  for (const list of [cleanCtas, cleanBgs, cleanTexts]) {
    for (const item of list) {
      if (item.key === primaryColor || item.key === canvasColor || item.key === surfaceColor)
        continue;
      const rgb = hexToRgb(item.key);
      if (!rgb) continue;
      const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
      if (hsl.s >= 0.25 && hsl.l >= 0.16 && hsl.l <= 0.86) accentSet.add(item.key);
      if (accentSet.size >= 4) break;
    }
  }

  const rawBorder = cleanBorders.find((b) => {
    const rgb = hexToRgb(b.key);
    if (!rgb) return false;
    const { l } = rgbToHsl(rgb.r, rgb.g, rgb.b);
    return isDark ? l <= 0.35 : l >= 0.45;
  })?.key;
  const borderColor =
    rawBorder ||
    (isDark ? mixHex(surfaceColor, "#FFFFFF", 0.12) : mixHex(canvasColor, "#000000", 0.09));

  const palette: RawColorCluster[] = cleanBgs.slice(0, 10).map((b, idx) => {
    const rgb = hexToRgb(b.key) || { r: 245, g: 245, b: 247 };
    const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
    return {
      hex: b.key,
      ratio: Math.max(0.02, 0.45 / (idx + 1)),
      saturation: hsl.s,
      luminance: hsl.l,
    };
  });

  const bodyFont = pickCleanFont(payload.bodyFonts, "Inter");
  const displayFont = pickCleanFont(payload.displayFonts, bodyFont);
  const monoFont = pickCleanFont(payload.monoFonts, "JetBrains Mono");

  const rawComp = payload.composition;
  const composition: DesignSystemCompositionSpec = {
    gridSystem: rawComp?.gridSystem ?? "12-column",
    heroArchetype: rawComp?.heroArchetype ?? "editorial-left",
    heroAlignment: rawComp?.heroAlignment ?? "left",
    heroRestraint: rawComp?.heroRestraint ?? "balanced",
    whitespaceRatio: rawComp?.whitespaceRatio ?? "balanced-editorial",
    sectionRhythm:
      rawComp?.sectionRhythm ??
      (rawComp?.whitespaceRatio === "generous-gallery"
        ? "4x-5x card padding between major bands; alternate open editorial hero with asymmetric feature showcases"
        : rawComp?.whitespaceRatio === "compact-dense"
          ? "2.5x-3x card padding between bands; tight workbench grid with clear hairline dividers"
          : "3x-4x card padding between major bands; alternate focal showcase and asymmetric 2:1 grids instead of repetitive equal cards"),
    maxContentWidth: rawComp?.maxContentWidth ?? "1200px",
    navPattern: rawComp?.navPattern ?? "minimal-pill-cta",
  };

  return {
    modality: "web",
    source: payload.url || "live-webpage",
    title: payload.title,
    captureMode: options?.captureMode ?? "quick",
    elapsedMs,
    polarity: isDark ? "dark" : "light",
    canvasColor,
    surfaceColor,
    composition,
    inkColor,
    secondaryInkColor,
    primaryColor,
    accentColors: Array.from(accentSet),
    borderColor,
    displayFont,
    bodyFont,
    monoFont,
    ...(payload.measuredTypography ? { measuredTypography: payload.measuredTypography } : {}),
    radii: {
      card: payload.radii?.card || "16px",
      button: payload.radii?.button || "10px",
      input: payload.radii?.input || "10px",
      image: payload.radii?.image || "12px",
    },
    shadows: payload.shadows || [],
    ...(payload.heroGradients && payload.heroGradients.length > 0
      ? { heroGradients: payload.heroGradients }
      : {}),
    hasBackdropBlur: Boolean(payload.hasBackdropBlur),
    motionMs: payload.motionMs || 150,
    motionCurve: payload.motionCurve || "ease-out",
    ...(payload.motionSignals ? { motionSignals: payload.motionSignals } : {}),
    ...(payload.heroMediaRole ? { heroMediaRole: payload.heroMediaRole } : {}),
    ...(payload.composition
      ? {
          composition: {
            gridSystem: payload.composition.gridSystem || "12-column",
            heroArchetype: payload.composition.heroArchetype || "editorial-left",
            heroAlignment: payload.composition.heroAlignment || "left",
            heroRestraint: payload.composition.heroRestraint || "balanced",
            whitespaceRatio: payload.composition.whitespaceRatio || "balanced-editorial",
            sectionRhythm:
              payload.composition.sectionRhythm ||
              "3x-4x card padding between major bands; alternate focal showcase and asymmetric grids",
            maxContentWidth: payload.composition.maxContentWidth || "1200px",
            navPattern: payload.composition.navPattern || "standard-links",
          },
        }
      : {}),
    screenshotPath: options?.screenshotPath,
    palette,
    provenanceNote: `Live webpage DOM computed-style capture (${payload.url || "session"}, CSS Color 4 resolved, ${elapsedMs}ms).`,
  };
}

export interface WebDeepStructureSection {
  readonly index: number;
  readonly tag: string;
  readonly idOrClass: string;
  readonly yStart: number;
  readonly yEnd: number;
  readonly heightPx: number;
  readonly bgHex?: string;
  readonly heading?: string;
  readonly layoutHint: string;
  readonly imageCount: number;
  readonly buttonCount: number;
}

export interface WebDeepStructureBundle {
  readonly url: string;
  readonly finalUrl?: string;
  readonly title: string;
  readonly docH?: number;
  readonly scrollHeight: number;
  readonly viewportHeight: number;
  readonly heightVh: number;
  readonly cssRootVars: Readonly<Record<string, string>>;
  readonly bodyBg?: string;
  readonly surfaceBgs?: ReadonlyArray<readonly [string, number]>;
  readonly textInks?: ReadonlyArray<readonly [string, number]>;
  readonly accentCandidates?: ReadonlyArray<readonly [string, number]>;
  readonly borderColors?: ReadonlyArray<readonly [string, number]>;
  readonly topRadii?: ReadonlyArray<readonly [string, number]>;
  readonly containerMaxWidths?: ReadonlyArray<readonly [string, number]>;
  readonly fonts?: readonly string[];
  readonly easings?: readonly string[];
  readonly palette?: V7ProbePaletteSummary;
  readonly motionLibs: readonly string[];
  readonly motionLibsDetail?: V7ProbeMotionLibsDetail;
  readonly scrollTriggers?: readonly V7ProbeScrollTriggerEntry[];
  readonly videos?: readonly V7ProbeVideoEntry[];
  readonly canvases?: readonly V7ProbeCanvasEntry[];
  readonly layeredDepthStages?: readonly V7ProbeLayeredDepthStage[];
  readonly navAtTop?: V7ProbeNavAtTop | null;
  readonly navGeometry?: Readonly<Record<string, unknown>> | null;
  readonly gradients?: ReadonlyArray<{
    readonly yVh: number;
    readonly size: string;
    readonly css: string;
  }>;
  readonly bgTextures?: ReadonlyArray<{
    readonly yVh: number;
    readonly size: string;
    readonly css: string;
  }>;
  readonly shadows?: readonly string[];
  readonly backdropBlurs?: readonly string[];
  readonly typography?: Readonly<Record<string, unknown>>;
  readonly keyframeNames: readonly string[];
  readonly keyframesRules?: ReadonlyArray<{ readonly name: string; readonly css: string }>;
  readonly selectorTransitions?: readonly string[];
  readonly opticalMasks?: readonly string[];
  readonly blurCraftRules?: readonly string[];
  readonly stickyCssRules?: readonly string[];
  readonly stickyTracks?: ReadonlyArray<{
    readonly cls: string;
    readonly parentHeightVh: number;
    readonly yVh: number;
  }>;
  readonly heroTopOffsetPx?: number | null;
  readonly spacingBaseUnit?: V7ProbeSpacingBaseUnit | null;
  readonly visualModules?: readonly V7ProbeVisualModule[];
  readonly componentRecipes?: Readonly<Record<string, unknown>>;
  readonly detectedBlocks?: readonly string[];
  readonly interactionPatterns?: readonly string[];
  readonly motionPrimitives?: readonly string[];
  readonly parsedMotionTracks?: readonly V7ProbeParsedMotionTrack[];
  readonly hoverMicroInteractions?: readonly V7ProbeHoverInteraction[];
  readonly keyframes?: ReadonlyArray<{
    readonly file: string;
    readonly yPx: number;
    readonly yVh: number;
    readonly std?: number;
    readonly dominantSolidRatio?: number;
  }>;
  readonly captureStats?: {
    readonly totalStops: number;
    readonly keptFrames: number;
    readonly skippedBlank: number;
    readonly skippedStickyDup: number;
    readonly elapsedSec: number;
  };
  readonly sections: readonly WebDeepStructureSection[];
  readonly inlineScriptHints: readonly string[];
}

export interface WebDeepFrameRecord {
  readonly path: string;
  readonly yVh: number;
  readonly scrollRatio: number;
  readonly label: string;
}

export interface WebDeepCaptureResult {
  readonly evidence: ExtractedDesignEvidence;
  readonly structure?: WebDeepStructureBundle;
  readonly framePaths: readonly string[];
  readonly frameRecords?: readonly WebDeepFrameRecord[];
}

/**
 * Unified V7.7 browser probe script (single source of truth from `v7-web-probes.ts`):
 * captures visual-first modules, motion engines, GSAP ScrollTriggers, videos/canvases/2.5D stages,
 * untruncated gradients/textures, Portal top-nav geometry, and micro-component CSS recipes.
 */
export const WEB_DEEP_STRUCTURE_SCRIPT = V7_DEEP_PROBE_SCRIPT;

/**
 * Normalizes a lightweight Electron/Browser DOM snapshot into a `WebEvalPayload`
 * so snapshot-based extraction shares the exact same evidence compiler as live DOM extraction.
 */
export function webEvalPayloadFromSnapshot(
  snapshot: DesignSystemBrowserSnapshotInput,
): WebEvalPayload {
  const colors = Array.isArray(snapshot.colors) ? snapshot.colors : [];
  const fonts = Array.isArray(snapshot.fonts) ? snapshot.fonts : [];
  const bgCandidates = colors
    .filter((c) => /背景|bg|surface|canvas/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(10, c.count || 10) }));
  const textCandidates = colors
    .filter((c) => /文字|text|ink|正文|标题/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(10, c.count || 10) }));
  const ctaCandidates = colors
    .filter((c) => /主色|按钮|强调|accent|cta|primary|brand/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(10, c.count || 10) }));
  const borderCandidates = colors
    .filter((c) => /边框|border|line|分割/i.test(c.role))
    .map((c) => ({ key: c.hex, weight: Math.max(5, c.count || 5) }));

  const fallbackAll = colors.map((c, idx) => ({
    key: c.hex,
    weight: Math.max(5, c.count || (colors.length - idx) * 10),
  }));
  const backgrounds = bgCandidates.length > 0 ? bgCandidates : fallbackAll.slice(0, 3);
  const texts = textCandidates.length > 0 ? textCandidates : fallbackAll.slice(0, 2);
  const ctas = ctaCandidates.length > 0 ? ctaCandidates : fallbackAll.slice(0, 3);

  const displayFonts = fonts
    .filter((f) => /display|heading|title|h1|h2/i.test(f.role))
    .map((f) => ({ key: f.family, weight: 20 }));
  const bodyFonts = fonts
    .filter((f) => /body|text|paragraph/i.test(f.role))
    .map((f) => ({ key: f.family, weight: 20 }));
  const monoFonts = fonts
    .filter((f) => /mono|code/i.test(f.role))
    .map((f) => ({ key: f.family, weight: 10 }));

  return {
    title: snapshot.title || snapshot.url,
    url: snapshot.url,
    bodyBg: backgrounds[0]?.key || "#FFFFFF",
    backgrounds,
    texts,
    ctas,
    borders: borderCandidates,
    displayFonts:
      displayFonts.length > 0
        ? displayFonts
        : fonts[0]
          ? [{ key: fonts[0].family, weight: 20 }]
          : [],
    bodyFonts:
      bodyFonts.length > 0 ? bodyFonts : fonts[1] ? [{ key: fonts[1].family, weight: 20 }] : [],
    monoFonts,
    radii: { card: "14px", button: "10px", input: "10px", image: "12px" },
    shadows: [],
    hasBackdropBlur: /玻璃|blur|glass|frosted/i.test(snapshot.layoutSummary || ""),
    motionMs: 180,
    motionCurve: "cubic-bezier(0.22, 1, 0.36, 1)",
  };
}

/**
 * Deterministic, zero-dependency design-system evidence extraction directly from raw HTML
 * (e.g. a newly generated Canvas webpage card or local `.html` file).
 */
export function extractHtmlEvidence(
  html: string,
  options?: {
    readonly sourceLabel?: string;
    readonly name?: string;
    readonly captureMode?: DesignSystemCaptureMode;
  },
): ExtractedDesignEvidence {
  const start = Date.now();
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title =
    options?.name?.trim() ||
    (titleMatch?.[1] ? titleMatch[1].replace(/\s+/g, " ").trim() : undefined) ||
    options?.sourceLabel ||
    "Generated Webpage";

  const styleBlocks = Array.from(html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi))
    .map((m) => m[1] ?? "")
    .join("\n");

  const varMap = new Map<string, string>();
  for (const m of styleBlocks.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;}\n]+)/g)) {
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (!varMap.has(key)) varMap.set(key, val);
  }

  const pickHexVar = (patterns: readonly RegExp[]): string | undefined => {
    for (const pat of patterns) {
      for (const [k, v] of varMap) {
        if (pat.test(k)) {
          const hexM = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/.exec(v);
          if (hexM) {
            const raw = hexM[1]!;
            return raw.length === 3
              ? `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase()
              : `#${raw}`.toUpperCase();
          }
        }
      }
    }
    return undefined;
  };

  const allHexCounts = new Map<string, number>();
  for (const m of styleBlocks.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)) {
    const raw = m[1]!;
    const hex =
      raw.length === 3
        ? `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase()
        : `#${raw}`.toUpperCase();
    if (!UA_DEFAULT_COLORS.has(hex)) {
      allHexCounts.set(hex, (allHexCounts.get(hex) ?? 0) + 1);
    }
  }
  const rankedHexes = Array.from(allHexCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([key, weight]) => ({ key, weight: weight * 20 }));

  const bgHex =
    pickHexVar([/^--(surface-base|bg|background|canvas|ground|page-bg)$/]) ??
    rankedHexes[0]?.key ??
    "#FFFFFF";
  const surfaceHex = pickHexVar([/^--(surface-subtle|surface|card-bg|panel|surface-card)$/]);
  const inkHex = pickHexVar([
    /^--(ink-primary|ink|text|text-primary|foreground|fg|on-background)$/,
  ]);
  const mutedInkHex = pickHexVar([
    /^--(ink-muted|text-muted|muted|secondary-ink|on-surface-variant)$/,
  ]);
  const accentHex = pickHexVar([/^--(surface-accent|accent|primary|brand|cta|accent-1)$/]);
  const borderHex = pickHexVar([/^--(hairline|border|outline|divider|line)$/]);

  const extractFont = (patterns: readonly RegExp[]): string | undefined => {
    for (const pat of patterns) {
      for (const [k, v] of varMap) {
        if (pat.test(k)) {
          const first = v
            .split(",")[0]
            ?.trim()
            .replace(/^["']|["']$/g, "");
          if (first && !/^(system-ui|sans-serif|serif|monospace)$/i.test(first)) return first;
        }
      }
    }
    return undefined;
  };
  const cssFonts: Array<{ key: string; weight: number }> = [];
  for (const m of styleBlocks.matchAll(/font-family\s*:\s*([^;}\n]+)/gi)) {
    const first = m[1]!
      .split(",")[0]
      ?.trim()
      .replace(/^["']|["']$/g, "");
    if (first && !/^var\(|^(system-ui|-apple-system|sans-serif|serif|monospace)$/i.test(first)) {
      cssFonts.push({ key: first, weight: 15 });
    }
  }
  const displayFont = extractFont([/display|serif|heading|title/]) ?? cssFonts[0]?.key;
  const bodyFont = extractFont([/body|sans|text/]) ?? cssFonts[1]?.key ?? cssFonts[0]?.key;
  const monoFont = extractFont([/mono|code/]);

  const radiusVal =
    varMap.get("--radius-base") ??
    /border-radius\s*:\s*([0-9.]+(?:px|rem))/i.exec(styleBlocks)?.[1] ??
    "12px";
  const hasBackdropBlur = /backdrop-filter\s*:\s*[^;]*blur\(/i.test(styleBlocks);
  const keyframesCount = (styleBlocks.match(/@keyframes\s+/gi) ?? []).length;
  const hasVideo = /<video\b/i.test(html);
  const hasCanvas = /<canvas\b/i.test(html);
  const hasStickyHeader = /position\s*:\s*(?:sticky|fixed)/i.test(styleBlocks);

  const payload: WebEvalPayload = {
    title,
    url: options?.sourceLabel || "local-html",
    bodyBg: bgHex,
    backgrounds: [
      { key: bgHex, weight: 1000 },
      ...(surfaceHex ? [{ key: surfaceHex, weight: 400 }] : []),
      ...rankedHexes.slice(0, 6),
    ],
    texts: [
      ...(inkHex ? [{ key: inkHex, weight: 500 }] : []),
      ...(mutedInkHex ? [{ key: mutedInkHex, weight: 200 }] : []),
      ...rankedHexes.filter((h) => h.key !== bgHex).slice(0, 4),
    ],
    ctas: [
      ...(accentHex ? [{ key: accentHex, weight: 400 }] : []),
      ...rankedHexes.filter((h) => h.key !== bgHex && h.key !== surfaceHex).slice(0, 3),
    ],
    borders: borderHex ? [{ key: borderHex, weight: 100 }] : [],
    displayFonts: displayFont ? [{ key: displayFont, weight: 30 }] : [],
    bodyFonts: bodyFont ? [{ key: bodyFont, weight: 30 }] : [],
    monoFonts: monoFont ? [{ key: monoFont, weight: 10 }] : [],
    radii: {
      card: radiusVal,
      button: radiusVal,
      input: radiusVal,
      image: radiusVal,
    },
    shadows: Array.from(styleBlocks.matchAll(/box-shadow\s*:\s*([^;}\n]+)/gi))
      .map((m) => m[1]!.trim())
      .filter((s) => s !== "none")
      .slice(0, 2),
    hasBackdropBlur,
    motionMs: 220,
    motionCurve: varMap.get("--ease-editorial") || "cubic-bezier(0.22, 1, 0.36, 1)",
    motionSignals: {
      keyframesCount,
      hasVideo,
      hasCanvas,
      hasStickyHeader,
    },
  };

  return {
    ...evidenceFromWebPayload(payload, Math.max(5, Date.now() - start), {
      captureMode: options?.captureMode ?? "quick",
    }),
    source: options?.sourceLabel || "local-html",
    provenanceNote: `Direct HTML CSS/DOM capture (${options?.sourceLabel || "inline-html"}, ${Math.max(5, Date.now() - start)}ms).`,
  };
}

export async function extractWebViaAgentBrowser(
  url: string,
  options?: { captureMode?: DesignSystemCaptureMode; screenshotPath?: string },
): Promise<ExtractedDesignEvidence> {
  const res = await extractWebDeepCaptureViaAgentBrowser(url, {
    captureMode: options?.captureMode ?? "quick",
    ...(options?.screenshotPath ? { screenshotPath: options.screenshotPath } : {}),
  });
  return res.evidence;
}

export async function extractWebDeepCaptureViaAgentBrowser(
  url: string,
  options?: {
    captureMode?: DesignSystemCaptureMode;
    screenshotPath?: string;
    deepFramesDir?: string;
    /** When true alongside `deepFramesDir`, persists `v7_probe.json`, `fullpage_clean.webp`, and `keyframes_sheet.jpg`. */
    writeCaptureArtifacts?: boolean;
  },
): Promise<WebDeepCaptureResult> {
  const start = Date.now();
  const isDeep = options?.captureMode === "deep";
  const browserBin = resolveAgentBrowserBin();
  const sessionId = `loom-ds-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const run = async (
    args: string[],
    timeoutMs = 25_000,
  ): Promise<{ ok: boolean; stdout: string; stderr: string }> => {
    try {
      const { stdout, stderr } = await execFileAsync(
        browserBin,
        ["--session", sessionId, ...args],
        { encoding: "utf8", timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024 },
      );
      return { ok: true, stdout: stdout ?? "", stderr: stderr ?? "" };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr ?? e.message ?? "" };
    }
  };
  const parseJsonStdout = <T>(raw: string): T => {
    const trimmed = raw.trim();
    const outer = trimmed.startsWith('"') ? JSON.parse(trimmed) : trimmed;
    return (typeof outer === "string" ? JSON.parse(outer) : outer) as T;
  };

  try {
    await run(["set", "viewport", "1440", "900"]);
    const openRes = await run(["open", url], 35_000);
    if (!openRes.ok) {
      throw new Error(openRes.stderr.trim() || "Failed to open URL in agent-browser");
    }
    await run(["wait", isDeep ? "2400" : "1600"]);
    if (isDeep) {
      try {
        await run(["eval", WEB_CLEAN_OVERLAYS_SCRIPT]);
      } catch {
        // Best-effort initial overlay dismissal
      }
      await run(["wait", "350"]);
    }
    const evalRes = await run(["eval", `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`]);
    const payload = parseJsonStdout<WebEvalPayload>(evalRes.stdout);
    if (isBotChallengeTitle(payload.title)) {
      throw new Error(`Target site returned bot/challenge interstitial (${payload.title})`);
    }
    if (options?.screenshotPath) {
      await run(["screenshot", options.screenshotPath]);
    }
    const framePaths: string[] = [];
    const frameRecords: WebDeepFrameRecord[] = [];
    if (options?.screenshotPath && existsSync(options.screenshotPath) && !options?.deepFramesDir) {
      framePaths.push(options.screenshotPath);
      frameRecords.push({
        path: options.screenshotPath,
        yVh: 0,
        scrollRatio: 0,
        label: "hero",
      });
    }

    let structure: WebDeepStructureBundle | undefined;
    if (isDeep) {
      // Promote lazy media to eager before full-page probing & keyframe sweeps.
      try {
        await run([
          "eval",
          `(() => { for (const img of document.querySelectorAll('img')) { img.setAttribute('loading', 'eager'); const ds = img.getAttribute('data-src') || img.getAttribute('data-lazy-src'); if (ds && (!img.src || img.src.startsWith('data:'))) img.src = ds; } return 'ok'; })()`,
        ]);
      } catch {
        // Best-effort lazy image hydration
      }
      try {
        const structRes = await run(
          ["eval", `JSON.stringify(${WEB_DEEP_STRUCTURE_SCRIPT})`],
          30_000,
        );
        if (structRes.ok && structRes.stdout.trim()) {
          structure = parseJsonStdout<WebDeepStructureBundle>(structRes.stdout);
        }
      } catch {
        // Structure probe is best-effort
      }

      // 24-step scroll-delta motion tracker + live hover micro-interaction probing.
      let scrollDelta: V7ProbeScrollDeltaResult | undefined;
      try {
        const sdRes = await run(["eval", V7_SCROLL_DELTA_SCRIPT], 35_000);
        if (sdRes.ok && sdRes.stdout.trim()) {
          scrollDelta = parseJsonStdout<V7ProbeScrollDeltaResult>(sdRes.stdout);
        }
      } catch {
        // Scroll-delta tracker is best-effort
      }

      const hoverMicroInteractions: V7ProbeHoverInteraction[] = [];
      for (const target of (scrollDelta?.hoverTargets ?? []).slice(0, 6)) {
        try {
          const safeHoverId = target.id.replace(/[^a-zA-Z0-9_-]/g, "");
          await run(
            [
              "eval",
              `(() => { const el = document.querySelector('[data-__v7h="${safeHoverId}"]'); if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return 'ok'; })()`,
            ],
            6_000,
          );
          await run(["wait", "80"], 6_000);
          const beforeRes = await run(["eval", buildHoverStyleSnapshotScript(target.id)], 6_000);
          if (!beforeRes.ok) continue;
          const before = parseJsonStdout<Record<string, string> | null>(beforeRes.stdout);
          if (!before) continue;
          const hovRes = await run(["hover", `[data-__v7h="${safeHoverId}"]`], 6_000);
          if (!hovRes.ok) continue;
          await run(["wait", "240"]);
          const afterRes = await run(["eval", buildHoverStyleSnapshotScript(target.id)], 6_000);
          if (!afterRes.ok) continue;
          const after = parseJsonStdout<Record<string, string> | null>(afterRes.stdout);
          if (!after) continue;
          const changes: Record<string, string> = {};
          for (const prop of Object.keys(before)) {
            if (before[prop] !== after[prop]) {
              changes[prop] =
                `${String(before[prop]).slice(0, 48)} -> ${String(after[prop]).slice(0, 48)}`;
            }
          }
          if (Object.keys(changes).length > 0) {
            hoverMicroInteractions.push({
              tag: target.tag,
              cls: target.cls,
              text: target.text,
              transition: target.transition,
              changes,
            });
          }
        } catch {
          // Single hover target failure never aborts capture
        }
      }
      if ((scrollDelta?.hoverTargets?.length ?? 0) > 0) {
        try {
          await run(["eval", "window.scrollTo({ top: 0, behavior: 'instant' })"], 6_000);
        } catch {
          // Best-effort scroll reset after hover pass
        }
      }

      if (structure) {
        const palette = buildPaletteSummary(structure);
        const classified = classifyMotionPrimitives({
          motionLibsDetail: structure.motionLibsDetail,
          canvases: structure.canvases,
          layeredDepthStages: structure.layeredDepthStages,
          stickyTracks: structure.stickyTracks,
          videos: structure.videos,
          scrollTriggers: structure.scrollTriggers,
          opticalMasks: structure.opticalMasks,
          selectorTransitions: structure.selectorTransitions,
          topAnimated: scrollDelta?.topAnimated,
        });
        const motionPrimitives =
          hoverMicroInteractions.length > 0
            ? Array.from(
                new Set([...classified.motionPrimitives, "hover-micro-interaction"]),
              ).sort()
            : classified.motionPrimitives;
        structure = {
          ...structure,
          palette,
          motionPrimitives,
          parsedMotionTracks: classified.parsedMotionTracks,
          hoverMicroInteractions,
        };
      }

      if (options?.deepFramesDir) {
        mkdirSync(options.deepFramesDir, { recursive: true });
        try {
          await run(["eval", WEB_CLEAN_OVERLAYS_SCRIPT]);
          await run(["eval", "window.scrollTo({ top: 0, behavior: 'instant' })"]);
        } catch {
          // Best-effort pre-sweep overlay cleanup & scroll reset
        }
        await run(["wait", "400"]);

        const vh = Math.max(600, structure?.viewportHeight ?? 900);
        const totalH = Math.max(vh, structure?.scrollHeight ?? 3200);
        const maxScroll = Math.max(0, totalH - vh);
        const { stops } = computeSmartScrollStops(
          {
            scrollHeight: totalH,
            viewportHeight: vh,
            canvases: structure?.canvases,
            scrollTriggers: structure?.scrollTriggers,
            layeredDepthStages: structure?.layeredDepthStages,
            visualModules: structure?.visualModules,
          },
          vh,
        );

        let skippedBlank = 0;
        let skippedStickyDup = 0;
        let prevSmallRgb: Uint8Array | undefined;
        const keptKeyframesMeta: Array<{
          readonly file: string;
          readonly yPx: number;
          readonly yVh: number;
          readonly std?: number;
          readonly dominantSolidRatio?: number;
        }> = [];

        for (let i = 0; i < stops.length; i += 1) {
          const stop = stops[i]!;
          await run(["eval", `window.scrollTo({ top: ${stop.y}, behavior: 'instant' })`]);
          await run(["wait", "520"]);
          if (i === 0 || i === 1 || i === 3 || i === 6) {
            // Catch late-hydrating hero cookie dialogs & scroll-triggered promo/chat popups before capturing
            try {
              await run(["eval", WEB_CLEAN_OVERLAYS_SCRIPT]);
            } catch {
              // Best-effort overlay cleanup
            }
          }
          const rawShotPath = join(
            options.deepFramesDir,
            `__raw_${String(i).padStart(2, "0")}.png`,
          );
          await run(["screenshot", rawShotPath]);
          if (!existsSync(rawShotPath)) continue;

          const metrics = await analyzeImageFrameMetrics(rawShotPath);
          if (metrics) {
            if (isBlankVoidFrame(metrics, i === 0)) {
              skippedBlank += 1;
              rmSync(rawShotPath, { force: true });
              continue;
            }
            if (prevSmallRgb) {
              const diff = computeFrameDiffRatio(prevSmallRgb, metrics.smallRgb);
              if (isDuplicateFrame(diff, stop.inScrub)) {
                skippedStickyDup += 1;
                rmSync(rawShotPath, { force: true });
                continue;
              }
            }
            prevSmallRgb = metrics.smallRgb;
          }

          const kfIdx = String(framePaths.length).padStart(2, "0");
          const webpName = `kf_${kfIdx}.webp`;
          const webpPath = join(options.deepFramesDir, webpName);
          const converted = await convertFrameToWebp(rawShotPath, webpPath, 84);
          let finalPath = webpPath;
          let finalFile = webpName;
          if (converted) {
            rmSync(rawShotPath, { force: true });
          } else {
            // Fallback to PNG if ffmpeg libwebp encoder is unavailable
            finalPath = rawShotPath;
            finalFile = basename(rawShotPath);
          }

          const yVh = +(stop.y / vh).toFixed(2);
          framePaths.push(finalPath);
          frameRecords.push({
            path: finalPath,
            yVh,
            scrollRatio: maxScroll > 0 ? +(stop.y / maxScroll).toFixed(2) : 0,
            label: stop.label,
          });
          keptKeyframesMeta.push({
            file: finalFile,
            yPx: stop.y,
            yVh,
            ...(metrics
              ? { std: metrics.avgStd, dominantSolidRatio: metrics.dominantSolidRatio }
              : {}),
          });
        }

        if (structure) {
          structure = {
            ...structure,
            keyframes: keptKeyframesMeta,
            captureStats: {
              totalStops: stops.length,
              keptFrames: framePaths.length,
              skippedBlank,
              skippedStickyDup,
              elapsedSec: Math.round(((Date.now() - start) / 1000) * 10) / 10,
            },
          };
        }

        if (options.writeCaptureArtifacts && framePaths.length > 0) {
          await writeFullpagePreviewWebp(
            framePaths,
            join(options.deepFramesDir, "fullpage_clean.webp"),
          );
          await writeContactSheetJpg(
            framePaths,
            join(options.deepFramesDir, "keyframes_sheet.jpg"),
          );
          if (structure) {
            writeFileSync(
              join(options.deepFramesDir, "v7_probe.json"),
              JSON.stringify(structure, null, 2),
              "utf8",
            );
          }
        }
      }
    }

    return {
      evidence: evidenceFromWebPayload(payload, Date.now() - start, options),
      ...(structure ? { structure } : {}),
      framePaths,
      ...(frameRecords.length > 0 ? { frameRecords } : {}),
    };
  } finally {
    try {
      await run(["close"]);
    } catch {
      // Session already closed
    }
  }
}

function cleanSystemName(raw: string | undefined, source: string): string {
  if (raw && raw.trim()) return raw.trim();
  try {
    const u = new URL(source);
    const host = u.hostname.replace(/^www\./, "").split(".")[0] || "Web";
    return `${host.charAt(0).toUpperCase()}${host.slice(1)} Design System`;
  } catch {
    const base = source
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .trim();
    return base ? `${base} Design System` : "Extracted Design System";
  }
}

export function buildSpecIrFromEvidence(
  evidence: ExtractedDesignEvidence,
  options?: { name?: string; density?: DesignSystemDensity },
): DesignSystemSpecIR {
  const name = cleanSystemName(options?.name || evidence.title, evidence.source);
  const isDark = evidence.polarity === "dark";
  const density: DesignSystemDensity =
    options?.density ?? (evidence.hasBackdropBlur ? "airy" : "comfortable");

  const accentMap: Record<string, string> = {};
  evidence.accentColors.forEach((hex, idx) => {
    accentMap[`accent-${idx + 1}`] = hex.toUpperCase();
  });

  const primaryHex = evidence.primaryColor.toUpperCase();
  const canvasHex = evidence.canvasColor.toUpperCase();
  const surfaceHex = evidence.surfaceColor.toUpperCase();
  const inkHex = evidence.inkColor.toUpperCase();
  const secondaryHex = evidence.secondaryInkColor.toUpperCase();
  const borderHex = evidence.borderColor.toUpperCase();

  const lightTheme = isDark
    ? {
        primary: primaryHex === "#FFFFFF" || primaryHex === "#F5F5F7" ? "#141518" : primaryHex,
        "on-primary": "#FFFFFF",
        secondary: "#5B5E66",
        "on-secondary": "#FFFFFF",
        background: "#F5F5F7",
        "on-background": "#141518",
        surface: "#FFFFFF",
        "surface-container-lowest": "#FFFFFF",
        "surface-container-low": "#F5F5F7",
        "surface-container": "#EFEFF2",
        "surface-container-high": "#E6E7EB",
        "on-surface": "#141518",
        "on-surface-variant": "#5B5E66",
        outline: "#8E929B",
        "outline-variant": "#E6E7EB",
      }
    : {
        primary: primaryHex,
        secondary: secondaryHex,
        background: canvasHex,
        "on-background": inkHex,
        surface: surfaceHex,
        "surface-container-lowest": "#FFFFFF",
        "surface-container-low": mixHex(canvasHex, surfaceHex, 0.35),
        "surface-container": mixHex(canvasHex, "#000000", 0.03),
        "surface-container-high": mixHex(canvasHex, "#000000", 0.07),
        "on-surface": inkHex,
        "on-surface-variant": secondaryHex,
        outline: mixHex(inkHex, surfaceHex, 0.45),
        "outline-variant": borderHex,
      };

  const darkTheme = isDark
    ? {
        primary: primaryHex,
        secondary: secondaryHex,
        background: canvasHex,
        "on-background": inkHex,
        surface: surfaceHex,
        "surface-container-lowest": canvasHex,
        "surface-container-low": mixHex(canvasHex, surfaceHex, 0.5),
        "surface-container": mixHex(surfaceHex, "#FFFFFF", 0.05),
        "surface-container-high": mixHex(surfaceHex, "#FFFFFF", 0.11),
        "on-surface": inkHex,
        "on-surface-variant": secondaryHex,
        outline: mixHex(inkHex, canvasHex, 0.5),
        "outline-variant": borderHex,
      }
    : {
        primary:
          primaryHex === "#141518" || primaryHex === "#0C1218" || primaryHex === "#0A0A0A"
            ? "#F5F5F7"
            : primaryHex,
        background: "#101216",
        "on-background": "#F5F5F7",
        surface: "#181B21",
        "surface-container-lowest": "#101216",
        "surface-container-low": "#14171D",
        "surface-container": "#1E222A",
        "surface-container-high": "#2B303A",
        "on-surface": "#F5F5F7",
        "on-surface-variant": "#A1A5AE",
        outline: "#6C727B",
        "outline-variant": "#2A2E38",
      };

  const canvasRgbInfo = hexToRgb(canvasHex);
  const isWarmPaper =
    !isDark &&
    canvasRgbInfo !== null &&
    canvasRgbInfo.r - canvasRgbInfo.b >= 6 &&
    canvasRgbInfo.r >= 232;
  const archetype = evidence.hasBackdropBlur
    ? isDark
      ? "matte-dark-glass"
      : "frosted-architectural-glass"
    : isDark
      ? "matte-dark-studio"
      : isWarmPaper
        ? "warm-editorial-paper"
        : "swiss-editorial-hairline";

  const mainShadow =
    evidence.shadows[0] ||
    (isDark ? "0 14px 36px rgba(0, 0, 0, 0.48)" : "0 8px 24px rgba(12, 18, 24, 0.05)");

  return {
    name,
    description: `${isDark ? "Dark-first" : "Light-mode"} ${archetype} design system extracted from ${evidence.source}, pairing ${canvasHex} canvas, ${surfaceHex} surfaces, ${primaryHex} primary actions, and ${evidence.displayFont} / ${evidence.bodyFont} typography.`,
    source: evidence.source,
    modality: evidence.modality,
    captureMode: evidence.captureMode,
    density,
    confidence: evidence.modality === "web" ? 0.94 : 0.9,
    overview: `Extracted ${isDark ? "dark-polarity" : "light-polarity"} design system built over ${canvasHex} ground and ${surfaceHex} surfaces with ${inkHex} primary ink and ${primaryHex} action anchors. Designed to generalize cleanly across web pages, executive consoles, and presentations while preserving original surface craft and restraint.`,
    colorsSummary: `Measured ${isDark ? "dark" : "light"} polarity anchored on ${canvasHex} background, ${surfaceHex} cards, ${inkHex} primary ink, and ${primaryHex} primary actions; opposite polarity derived symmetrically and WCAG AA audited.`,
    colors: {
      accents: accentMap,
      light: lightTheme,
      dark: darkTheme,
    },
    typographySummary: `Display headlines in **${evidence.displayFont}**, UI/body copy in **${evidence.bodyFont}**, and technical metrics in **${evidence.monoFont}** with complete CJK fallback chains.`,
    typography: {
      "display-md": {
        fontFamily: evidence.displayFont,
        substitute: "Plus Jakarta Sans",
        fontSize: evidence.measuredTypography?.h1Size || "48px",
        fontWeight: evidence.measuredTypography?.h1Weight || 600,
        lineHeight: evidence.measuredTypography?.h1LineHeight || "1.1",
        letterSpacing: evidence.measuredTypography?.h1Tracking || "-0.03em",
      },
      "headline-lg": {
        fontFamily: evidence.displayFont,
        substitute: "Plus Jakarta Sans",
        fontSize: evidence.measuredTypography?.h2Size || "32px",
        fontWeight: evidence.measuredTypography?.h2Weight || 600,
        lineHeight: "1.18",
        letterSpacing: "-0.02em",
      },
      "headline-md": {
        fontFamily: evidence.displayFont,
        substitute: "Plus Jakarta Sans",
        fontSize: "20px",
        fontWeight: 600,
        lineHeight: "1.3",
        letterSpacing: "-0.015em",
      },
      "title-md": {
        fontFamily: evidence.bodyFont,
        substitute: "Inter",
        fontSize: "15px",
        fontWeight: 600,
        lineHeight: "1.4",
        letterSpacing: "-0.01em",
      },
      "body-md": {
        fontFamily: evidence.bodyFont,
        substitute: "Inter",
        fontSize: evidence.measuredTypography?.bodySize || "15px",
        fontWeight: 400,
        lineHeight: evidence.measuredTypography?.bodyLineHeight || "1.6",
        letterSpacing: "0px",
      },
      "label-lg": {
        fontFamily: evidence.bodyFont,
        substitute: "Inter",
        fontSize: "13px",
        fontWeight: 500,
        lineHeight: "1.45",
        letterSpacing: "0px",
      },
      "mono-sm": {
        fontFamily: evidence.monoFont,
        substitute: "JetBrains Mono",
        fontSize: "12px",
        fontWeight: 400,
        lineHeight: "1.5",
        letterSpacing: "0px",
      },
    },
    layoutSummary: `4px spatial rhythm tuned for ${density} density (${evidence.composition?.gridSystem ?? "12-column"} grid, ${evidence.composition?.heroArchetype ?? "editorial-left"} hero, ${evidence.composition?.heroRestraint ?? "balanced"} restraint).`,
    spacing: {
      "gutter-xs": "4px",
      "gutter-sm": "8px",
      "gutter-md": "12px",
      "gutter-lg": "16px",
      "gutter-xl": "24px",
      section: "32px",
      "page-margin": "20px",
    },
    composition: evidence.composition ?? {
      gridSystem: density === "compact" ? "sidebar-workbench" : "bento-modular",
      heroArchetype: isDark ? "workbench-preview" : "editorial-left",
      heroAlignment: "left",
      heroRestraint: isDark ? "minimal-quiet" : "balanced",
      whitespaceRatio:
        density === "airy"
          ? "generous-gallery"
          : density === "compact"
            ? "compact-dense"
            : "balanced-editorial",
      sectionRhythm:
        "3x-4x card padding between major bands; alternate focal showcase and asymmetric grids",
      maxContentWidth: "1200px",
      navPattern: "minimal-pill-cta",
    },
    elevationSummary: `Multi-plane elevation pairing ${borderHex} structural hairlines with ${evidence.hasBackdropBlur ? "translucent frosted blur and" : ""} layered diffused ambient shadows.`,
    surfaceLevels: [
      { level: 0, name: "Canvas Ground", value: canvasHex, purpose: "Main viewport background" },
      {
        level: 1,
        name: "Primary Surface",
        value: surfaceHex,
        purpose: "Cards, panels, and structured containers",
      },
      {
        level: 2,
        name: "Elevated / Interactive",
        value: evidence.hasBackdropBlur ? "translucent + blur(20px)" : borderHex,
        purpose: "Floating toolbars, hover surfaces, and modals",
      },
      {
        level: 3,
        name: "Primary Action",
        value: primaryHex,
        purpose: "Primary buttons and active selection anchors",
      },
    ],
    elevation: {
      "flat-border": `0 0 0 1px ${borderHex}`,
      raised: mainShadow,
      floating: isDark
        ? "0 20px 56px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.14)"
        : "0 2px 6px rgba(12, 18, 24, 0.04), 0 18px 44px rgba(12, 18, 24, 0.08)",
      "focus-ring": `0 0 0 2px ${surfaceHex}, 0 0 0 4px ${primaryHex}`,
    },
    materialsSummary: `Surface craft centered on \`${archetype}\` with directional specular edges, tinted multi-layer shadows, and disciplined icon/media finish.`,
    materials: {
      archetype,
      "ground-texture": isDark
        ? `matte ${canvasHex} dark surface with 1.8% fine dark film grain`
        : `matte ${canvasHex} mist ground with gentle top-left studio light wash and 1.2% paper grain`,
      "glass-optics": {
        "surface-alpha": evidence.hasBackdropBlur ? "0.68–0.86" : "0.94–1.0",
        "backdrop-blur": evidence.hasBackdropBlur ? "24px" : "12px on floating overlays",
      },
      "edge-specular": {
        "outer-hairline": `1px solid ${borderHex}`,
        "top-specular-rim": isDark
          ? "inset 0 1px 0 rgba(255, 255, 255, 0.14)"
          : "inset 0 1px 0 rgba(255, 255, 255, 0.92)",
      },
      "shadow-craft": {
        "contact-layer": isDark
          ? "0 2px 6px rgba(0, 0, 0, 0.45)"
          : "0 1px 2px rgba(12, 18, 24, 0.04)",
        "ambient-layer": isDark
          ? "0 18px 48px rgba(0, 0, 0, 0.58)"
          : "0 14px 36px rgba(12, 18, 24, 0.06)",
        "tint-rule":
          "tint shadows subtly with canvas hue; avoid muddy flat single-layer black shadows",
      },
      "asset-icon-finish": {
        "nav-icons": "16px crisp unified vector icon family (zero system color emojis)",
        "media-framing": `borderless ${evidence.radii.image} rounded photography or clean studio visuals`,
      },
    },
    shapesSummary: `Consistent curvature scale anchored by ${evidence.radii.card} cards, ${evidence.radii.button} primary buttons, and ${evidence.radii.input} inputs.`,
    rounded: {
      sm: "6px",
      DEFAULT: "10px",
      md: "12px",
      lg: "16px",
      xl: "24px",
      full: "9999px",
    },
    craftSummary:
      "Numerical craft discipline ensuring single focal display weight per viewport, cohesive proximity clustering, real micro-affordances, and seamless cross-PRD adaptability.",
    craft: {
      "focal-hierarchy": {
        "max-display-anchors-per-viewport": 1,
        "secondary-metric-size": "18px–24px",
      },
      "proximity-rhythm": {
        "intra-group-gap": "8px–12px",
        "card-grid-gap": "12px–16px",
        "paired-cluster-gap": "32px–48px",
        "whitespace-ratio": ">= 42%",
        "single-line-controls": true,
      },
      "element-radii": {
        shell: "24px",
        cards: evidence.radii.card,
        inputs: evidence.radii.input,
        buttons: evidence.radii.button,
        images: evidence.radii.image,
        pills: "9999px",
      },
      "icon-craft": {
        "nav-icon-style": "16px unified monochrome/duotone vector set",
        "required-micro-affordances":
          "high-contrast count badges, fold chevrons, aligned column headers, subtle status dots",
      },
      "asset-generation-boundary": {
        "use-studio-images-for":
          "hero emblems, 3D micro-icons, portraits, and editorial photography",
        "never-fake-with-stick-svg": true,
      },
    },
    signatureComponents: [
      {
        name: "Primary Action CTA",
        role: "Core conversion, submit, or create button across any page",
        recipe: `${primaryHex} solid/sheen button (${evidence.radii.button} radius, 40px height, 16px horizontal padding, crisp single-line label with \`nowrap\`).`,
      },
      {
        name: "Primary Surface Card",
        role: "Modular container for KPIs, pricing tiers, or structured content",
        recipe: `${surfaceHex} surface (${evidence.radii.card} radius, 18px–20px padding, \`raised\` shadow, top specular highlight, generous internal whitespace).`,
      },
      {
        name: "Tonal Input & Filter Well",
        role: "Search bar, composer, or segmented filter control",
        recipe: `Recessed tonal well (${evidence.radii.input} radius, 1px ${borderHex} border) elevating crisp inner action chips with \`nowrap\`.`,
      },
    ],
    motionSummary: `Measured ${evidence.motionMs}ms \`${evidence.motionCurve}\` state feedback; animate only \`transform\`, \`opacity\`, and \`box-shadow\`.`,
    motion: {
      "state-change": {
        duration: `${evidence.motionMs}ms`,
        delay: "0ms",
        timingFunction: evidence.motionCurve,
      },
      "surface-enter": {
        duration: "240ms",
        delay: "0ms",
        timingFunction: "cubic-bezier(0.2, 0, 0, 1)",
      },
      "surface-exit": {
        duration: "150ms",
        delay: "0ms",
        timingFunction: "cubic-bezier(0.3, 0, 1, 1)",
      },
    },
    imagerySummary: `Clean borderless ${evidence.radii.image} rounded visual framing paired with unified vector iconography and zero system emojis.`,
    voiceSummary:
      "Clear, concise UI copy with short 1–3 word action labels and tabular numeric alignment.",
    dos: [
      `Keep ${canvasHex} canvas and ${surfaceHex} cards clearly separated with consistent ${evidence.radii.card} card radii.`,
      "Maintain a single `display-md` focal headline per viewport and keep all pill controls single-line (`nowrap`).",
      `Use ${primaryHex} sparingly for high-intent actions while honoring WCAG AA text contrast across both themes.`,
    ],
    donts: [
      "Do not substitute system color emojis for interface icons or wrap pill labels onto two lines.",
      "Do not overload cards with 5+ competing metrics or muddy single-layer pure-black drop shadows.",
      "Do not hardcode stray colors outside the audited YAML color palette.",
    ],
    provenanceNote: evidence.provenanceNote,
    preprocessMs: evidence.elapsedMs,
    colorFidelityScore: 25,
  };
}

/**
 * Renders a unified Loom DESIGN.md v3.0 specification directly from real extracted DOM/image evidence.
 * Used identically across URL extraction, Image extraction, and curated market rebuilds.
 */
export function renderDesignSystemV3Markdown(
  evidence: ExtractedDesignEvidence,
  options?: {
    readonly name?: string;
    readonly liveUrl?: string;
    readonly tags?: readonly string[];
  },
): string {
  const name = cleanSystemName(options?.name || evidence.title, evidence.source);
  const isDark = evidence.polarity === "dark";
  const polarity: "dark" | "light" = isDark ? "dark" : "light";
  const liveUrl =
    options?.liveUrl || (/^https?:\/\//i.test(evidence.source) ? evidence.source : undefined);
  const canvasHex = evidence.canvasColor.toUpperCase();
  const surfaceHex = evidence.surfaceColor.toUpperCase();
  const surfaceElevated = isDark
    ? mixHex(surfaceHex, "#FFFFFF", 0.08)
    : mixHex(surfaceHex, "#000000", 0.04);
  const inkHex = evidence.inkColor.toUpperCase();
  const inkMuted = evidence.secondaryInkColor.toUpperCase();
  const primaryHex = evidence.primaryColor.toUpperCase();
  const onPrimary =
    contrastHex("#FFFFFF", primaryHex) >= contrastHex("#0A0B0E", primaryHex)
      ? "#FFFFFF"
      : "#0A0B0E";
  const borderHex = evidence.borderColor.toUpperCase();
  const accent1 = (evidence.accentColors[0] || primaryHex).toUpperCase();
  const accent2 = evidence.accentColors[1]?.toUpperCase();
  const heroGradient = evidence.heroGradients?.[0];

  const h1Size = evidence.measuredTypography?.h1Size || "56px";
  const h1Weight = evidence.measuredTypography?.h1Weight || 600;
  const h1LineHeight = evidence.measuredTypography?.h1LineHeight || "1.08";
  const h1Tracking = evidence.measuredTypography?.h1Tracking || "-0.03em";
  const h2Size = evidence.measuredTypography?.h2Size || "36px";
  const h2Weight = evidence.measuredTypography?.h2Weight || 600;
  const bodySize = evidence.measuredTypography?.bodySize || "16px";
  const bodyLineHeight = evidence.measuredTypography?.bodyLineHeight || "1.6";

  const comp = evidence.composition;
  const motionSig = evidence.motionSignals;
  const motionTier: 0 | 1 | 2 | 3 = (
    motionSig?.hasCanvas && motionSig?.hasVideo
      ? 3
      : motionSig?.hasCanvas || motionSig?.hasVideo
        ? 2
        : (motionSig?.keyframesCount ?? 0) >= 6
          ? 2
          : evidence.motionMs <= 220
            ? 1
            : 0
  ) as 0 | 1 | 2 | 3;
  const motionTierLabel =
    motionTier === 3
      ? "Tier 3 — 电影感视差（Cinematic Scroll）"
      : motionTier === 2
        ? "Tier 2 — 流畅滚动叙事（Fluid Narrative）"
        : motionTier === 1
          ? "Tier 1 — 精密微交互（Precision Native）"
          : "Tier 0 — 克制静止（Editorial Calm）";

  const styleTag = evidence.hasBackdropBlur
    ? isDark
      ? "暗黑光影"
      : "液态玻璃"
    : isDark
      ? "暗黑光影"
      : "极简留白";
  const layoutTag =
    comp?.gridSystem === "bento-modular"
      ? "Bento 网格"
      : comp?.heroAlignment === "center"
        ? "居中聚焦"
        : "左右分栏";
  const moodTag = isDark ? "暗黑" : "浅色";
  const mergedTags = Array.from(
    new Set([...(options?.tags ?? []), moodTag, styleTag, layoutTag]),
  ).slice(0, 8);

  const mediaRoleMap: Record<string, string> = {
    "full-bleed": "全屏沉浸式底图/视频铺底，主标题与 CTA 叠于高对比安全区之上",
    "behind-text": "居中标题背后铺设柔和氛围光效/视觉层，主体画面自然融入底色",
    "split-right": "首屏采用左右不对称分栏，左侧精炼排版，右侧承载主视觉画面",
    "below-hero": "首屏上半区极简标题与单主 CTA，下半区居中悬浮 16:10 产品演示视窗",
    none: "以大字排印与留白为主角，少量克制图形作为视觉锚点",
  };
  const heroMediaDesc = mediaRoleMap[evidence.heroMediaRole || "none"] || mediaRoleMap.none;

  const materialMetaphor = evidence.hasBackdropBlur
    ? isDark
      ? "暗黑磨砂玻璃 + 精细 1px 顶边高光"
      : "柔和毛玻璃浮层 + 浅雾画布"
    : isDark
      ? "深邃哑光暗面 + 细线结构边框"
      : "干爽编辑纸面 + 克制微投影";

  const mainShadow =
    evidence.shadows[0] ||
    (isDark ? "0 16px 40px rgba(0, 0, 0, 0.48)" : "0 8px 24px rgba(12, 18, 24, 0.06)");

  const isImageOnly = evidence.modality === "image";
  const fontEvidence = isImageOnly ? "visual-estimate" : "live-surface-use";
  const surfaceLow = isDark
    ? mixHex(canvasHex, surfaceHex, 0.4)
    : mixHex(canvasHex, "#FFFFFF", 0.5);
  const surfaceHigh = surfaceElevated;
  const primaryHover = isDark
    ? mixHex(primaryHex, "#FFFFFF", 0.14)
    : mixHex(primaryHex, "#000000", 0.14);

  const aestheticSummary = isDark
    ? `${styleTag}暗黑视觉体系，以深邃画布搭配高对比主字阶与${materialMetaphor}，展现${layoutTag}空间秩序。Dark ${styleTag} aesthetic anchored on deep low-glare surfaces, crisp primary ink, and restrained accent hierarchy.`
    : `${styleTag}浅色视觉体系，以明净编辑底面搭配${materialMetaphor}与清晰字阶对比，保留从容负空间。Light ${styleTag} aesthetic balancing airy editorial whitespace, clean typography scale, and restrained surface craft.`;

  return [
    "---",
    'version: "alpha"',
    'schema: "loom.design-system/v6"',
    'schema_version: "6.0"',
    'depth: "visual"',
    'granularity: "site"',
    `aesthetic_summary: ${JSON.stringify(aestheticSummary)}`,
    `name: ${JSON.stringify(name)}`,
    `description: ${JSON.stringify(`${isDark ? "Dark" : "Light"} ${styleTag} design system anchored on ${canvasHex} canvas, ${surfaceHex} surfaces, ${inkHex} primary ink, and ${evidence.displayFont} display typography.`)}`,
    `modality: ${JSON.stringify(evidence.modality)}`,
    ...(liveUrl ? [`liveUrl: ${JSON.stringify(liveUrl)}`] : []),
    `polarity: ${JSON.stringify(polarity)}`,
    `motionTier: ${motionTier}`,
    "facets:",
    `  domain: [${JSON.stringify(evidence.modality === "web" ? "品牌官网" : "产品落地页")}]`,
    `  style: [${JSON.stringify(styleTag)}]`,
    `  layout: [${JSON.stringify(layoutTag)}]`,
    `  mood: [${JSON.stringify(moodTag)}, ${JSON.stringify(isDark ? "科技精密" : "克制精密")}]`,
    '  pageType: ["产品落地页"]',
    `tags: [${mergedTags.map((t) => JSON.stringify(t)).join(", ")}]`,
    "",
    "colors:",
    `  background: ${JSON.stringify(canvasHex)}`,
    `  on-background: ${JSON.stringify(inkHex)}`,
    `  surface: ${JSON.stringify(surfaceHex)}`,
    `  surface-container-lowest: ${JSON.stringify(canvasHex)}`,
    `  surface-container-low: ${JSON.stringify(surfaceLow)}`,
    `  surface-container: ${JSON.stringify(surfaceHex)}`,
    `  surface-container-high: ${JSON.stringify(surfaceHigh)}`,
    `  on-surface: ${JSON.stringify(inkHex)}`,
    `  on-surface-variant: ${JSON.stringify(inkMuted)}`,
    `  primary: ${JSON.stringify(primaryHex)}`,
    `  on-primary: ${JSON.stringify(onPrimary)}`,
    `  primary-hover: ${JSON.stringify(primaryHover)}`,
    `  secondary: ${JSON.stringify(inkMuted)}`,
    `  accent-1: ${JSON.stringify(accent1)}`,
    ...(accent2 ? [`  accent-2: ${JSON.stringify(accent2)}`] : []),
    `  outline: ${JSON.stringify(borderHex)}`,
    `  outline-variant: ${JSON.stringify(borderHex)}`,
    `  hairline: ${JSON.stringify(borderHex)}`,
    ...(heroGradient ? [`  hero-gradient: ${JSON.stringify(heroGradient)}`] : []),
    "",
    "typography:",
    "  display-xl:",
    `    fontFamily: ${JSON.stringify(`${evidence.displayFont}, Noto Sans SC, sans-serif`)}`,
    `    fontSize: ${JSON.stringify(h1Size)}`,
    `    fontWeight: ${h1Weight}`,
    `    lineHeight: ${h1LineHeight}`,
    `    letterSpacing: ${JSON.stringify(h1Tracking)}`,
    "  headline-lg:",
    `    fontFamily: ${JSON.stringify(`${evidence.displayFont}, Noto Sans SC, sans-serif`)}`,
    `    fontSize: ${JSON.stringify(h2Size)}`,
    `    fontWeight: ${h2Weight}`,
    "    lineHeight: 1.18",
    '    letterSpacing: "-0.02em"',
    "  body-md:",
    `    fontFamily: ${JSON.stringify(`${evidence.bodyFont}, PingFang SC, sans-serif`)}`,
    `    fontSize: ${JSON.stringify(bodySize)}`,
    "    fontWeight: 400",
    `    lineHeight: ${bodyLineHeight}`,
    '    letterSpacing: "0em"',
    "  label-sm:",
    `    fontFamily: ${JSON.stringify(`${evidence.bodyFont}, Inter, sans-serif`)}`,
    '    fontSize: "13px"',
    "    fontWeight: 500",
    "    lineHeight: 1.40",
    '    letterSpacing: "0.02em"',
    "  mono-xs:",
    `    fontFamily: ${JSON.stringify(`${evidence.monoFont}, JetBrains Mono, monospace`)}`,
    '    fontSize: "12px"',
    "    fontWeight: 400",
    "    lineHeight: 1.50",
    '    letterSpacing: "0.02em"',
    "",
    "fonts:",
    "  roles:",
    `    display: ${JSON.stringify(evidence.displayFont)}`,
    `    body: ${JSON.stringify(evidence.bodyFont)}`,
    `    mono: ${JSON.stringify(evidence.monoFont)}`,
    "  faces:",
    `    ${JSON.stringify(evidence.displayFont)}:`,
    '      scripts: ["latin"]',
    `      evidence: [${JSON.stringify(fontEvidence)}]`,
    '      distribution: "unresolved"',
    '      note: "Primary display typeface captured from source surface."',
    "      substitutes:",
    '        han-hans: { family: "Noto Sans SC", provider: "google", label: "substitute — not the brand face" }',
    "  safeDefaults:",
    '    latin: ["Inter", "Helvetica Neue"]',
    '    han-hans: ["PingFang SC", "Noto Sans SC"]',
    "",
    "typesetting:",
    "  han-hans:",
    '    wordBreak: "normal"',
    '    lineBreak: "strict"',
    '    punctuation: { compression: "none", hanging: "allow-end" }',
    '    interScriptSpacing: "autospace"',
    "    tracking: { display: { emMin: -0.025, emMax: -0.015 }, body: { em: 0.005 } }",
    "    leading: { displayMin: 1.06, displayMax: 1.14, bodyMin: 1.60, bodyMax: 1.72 }",
    '    numerals: "tabular"',
    '    writingMode: "horizontal-tb"',
    "",
    "rounded:",
    '  none: "0px"',
    '  sm: "6px"',
    `  md: ${JSON.stringify(evidence.radii.button)}`,
    `  lg: ${JSON.stringify(evidence.radii.card)}`,
    `  image: ${JSON.stringify(evidence.radii.image)}`,
    '  full: "9999px"',
    "",
    "spacing:",
    '  unit: "8px"',
    `  container-max: ${JSON.stringify(comp?.maxContentWidth || "1200px")}`,
    '  margin-desktop: "32px"',
    '  margin-tablet: "24px"',
    '  margin-mobile: "16px"',
    '  gutter: "20px"',
    '  section-gap: "112px"',
    '  touch-min: "44px"',
    "",
    "motion:",
    `  micro: { duration: ${JSON.stringify(`${evidence.motionMs}ms`)}, delay: "0ms", timingFunction: ${JSON.stringify(evidence.motionCurve)} }`,
    '  reveal: { duration: "480ms", delay: "0ms", timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }',
    "",
    "components:",
    "  button-primary:",
    '    backgroundColor: "{colors.primary}"',
    '    textColor: "{colors.on-primary}"',
    '    typography: "{typography.body-md}"',
    '    rounded: "{rounded.md}"',
    '    height: "42px"',
    '    padding: "0 18px"',
    "  button-primary-hover:",
    '    backgroundColor: "{colors.primary-hover}"',
    "  button-secondary:",
    '    backgroundColor: "{colors.surface-container-high}"',
    '    textColor: "{colors.on-surface}"',
    '    borderColor: "{colors.outline-variant}"',
    '    typography: "{typography.body-md}"',
    '    rounded: "{rounded.md}"',
    '    height: "42px"',
    "  card-surface:",
    '    backgroundColor: "{colors.surface}"',
    '    textColor: "{colors.on-surface}"',
    '    borderColor: "{colors.outline-variant}"',
    '    rounded: "{rounded.lg}"',
    '    padding: "24px"',
    "  input-field:",
    '    backgroundColor: "{colors.surface}"',
    '    textColor: "{colors.on-surface}"',
    '    borderColor: "{colors.outline-variant}"',
    '    typography: "{typography.body-md}"',
    `    rounded: ${JSON.stringify(evidence.radii.input)}`,
    '    height: "42px"',
    "---",
    "",
    "## 1. Brand, Style & Voice",
    "",
    `该体系以 ${canvasHex} 为主画布、${surfaceHex} 为承载表面、${inkHex} 为核心字阶，通过 ${materialMetaphor} 与 ${primaryHex} 高对比主操作锚点建立清晰的视觉秩序。`,
    "",
    `- **Voice & Tone**: ${isDark ? "克制、精密、偏技术与效率导向的现代界面口吻" : "清晰、克制、现代编辑部风格的陈述口吻"}。`,
    "- **Content Rules**: 主标题控制在 1–2 行短句，副标题不超过 2 行，按钮动作词保持 2–4 字单行不折行。",
    "",
    "## 2. Colors & Surfaces",
    "",
    `色彩遵循 “78% ${canvasHex} 主画布 + 14% ${surfaceHex} 承载层 + 5% ${inkHex} 主字阶 + 3% ${accent1} 视觉点缀” 的面积配比。`,
    "",
    `- **Canvas & Surface Ladder**: 底色 ${canvasHex} → 低层表面 ${surfaceLow} → 主卡片 ${surfaceHex} → 高阶容器 ${surfaceHigh}。`,
    `- **Ink & Primary**: 核心文字 ${inkHex}，次级文字 ${inkMuted}，主交互填充 ${primaryHex} 配前景色 ${onPrimary}。`,
    `- **Hairlines**: 统一使用 ${borderHex} 极细结构线界定分区。`,
    "",
    "## 3. Typography & CJK Typesetting",
    "",
    "### Font Family, Substitutes & Safe Defaults",
    "",
    `- **1. Brand Face**: 展示与标题采用 \`${evidence.displayFont}\`，正文采用 \`${evidence.bodyFont}\`，元数据采用 \`${evidence.monoFont}\`（证据级别：\`${fontEvidence}\`）。`,
    "- **2. Substitute (CJK)**: 中文推荐 `Noto Sans SC` 400 / 500 / 600（`substitute — not the brand face`）。",
    "- **3. Safe Default**: 欧文优先回退栈 `Inter, Helvetica Neue, PingFang SC, Noto Sans SC, sans-serif`。",
    "",
    "### Hierarchy",
    "",
    "| Token | Size | Weight | Line Height | Letter Spacing | Use |",
    "| :--- | :---: | :---: | :---: | :---: | :--- |",
    `| \`{typography.display-xl}\` | \`${h1Size}\` | \`${h1Weight}\` | \`${h1LineHeight}\` | \`${h1Tracking}\` | 首屏核心大标题 |`,
    `| \`{typography.headline-lg}\` | \`${h2Size}\` | \`${h2Weight}\` | \`1.18\` | \`-0.02em\` | 中段章节主标 |`,
    `| \`{typography.body-md}\` | \`${bodySize}\` | \`400\` | \`${bodyLineHeight}\` | \`0em\` | 正文与主操作按钮 |`,
    "| `{typography.label-sm}` | `13px` | `500` | `1.40` | `0.02em` | 导航项与元信息标签 |",
    "| `{typography.mono-xs}` | `12px` | `400` | `1.50` | `0.02em` | 技术参数、年份与编号 |",
    "",
    "### CJK Typesetting & OpenType",
    "",
    "- **光学字号与行高补偿**: 中文展示标题按英文标称值的 `0.85×–0.90×` 取值，正文行高保持 `1.60–1.72`；标题启用 `text-wrap: balance` 与 `line-break: strict` 防孤字与标点禁则，数字列开启 `tabular-nums`。",
    "",
    "## 4. Layout & Visual Guidance",
    "",
    `- **留白哲学**: 采用 \`8px\` 间距基准与 \`${comp?.maxContentWidth || "1200px"}\` 版心尺度，保持 ${comp?.whitespaceRatio === "generous-gallery" ? ">= 50% 画廊级负空间" : ">= 40% 呼吸感留白"}与清晰阅读节奏。`,
    `- **空间极性与层次**: 严格锁定 \`${polarity}\` 极性、色阶、字阶与材质边界；用大面积底色面与精准间距分界，避免机械套壳边框。`,
    ...(isImageOnly
      ? [
          "- **布局还原指引（视觉精简版）**: 本规范由静态视觉采样提取（`depth: visual`），聚焦视觉皮肤与材质工艺，不预设固定幕次模板；落地时由 L3 结合清晰参考图与业务内容自由编排首屏 Hero 与多幕节奏，并保持 390px 移动端自然重排。",
        ]
      : [
          `- **布局还原指引（视觉精简版）**: 本规范记录实测视觉皮肤与空间比例（首屏参考：${heroMediaDesc}），不硬锁死固定样板网格；落地时按真实业务内容灵活编排 4–6 幕节奏并保持 390px 移动端自然重排。`,
        ]),
    "",
    "## 5. Elevation, Textures & Micro-Craft",
    "",
    "| Level | Treatment | Use |",
    "| :--- | :--- | :--- |",
    `| \`0 (Base)\` | \`${canvasHex}\`，无投影 | 全站基底画布 |`,
    `| \`1 (Surface)\` | \`${surfaceHex}\` + \`1px solid ${borderHex}\` | 常规内容卡片与输入容器 |`,
    `| \`2 (Elevated)\` | \`${surfaceHigh}\` + \`${mainShadow}\` | 浮层、悬停态与强调模块 |`,
    "",
    "**单站偏细节工艺指纹（Micro-Craft Fingerprints）**:",
    `1. **材质工艺**: ${materialMetaphor}，以精确 \`${borderHex}\` 细边维系清晰边界。`,
    `2. **几何反差**: 卡片圆角 \`${evidence.radii.card}\`、按钮圆角 \`${evidence.radii.button}\`、图片圆角 \`${evidence.radii.image}\` 严格各司其职。`,
    `3. **视觉锚点**: ${heroMediaDesc}，避免单卡堆叠冗余视觉元素。`,
    "",
    "## 6. Shapes & Media Geometry",
    "",
    `- **圆角体系**: 卡片 \`${evidence.radii.card}\`、按钮 \`${evidence.radii.button}\`、输入框 \`${evidence.radii.input}\`、配图 \`${evidence.radii.image}\`、胶囊 \`9999px\`。`,
    "- **图标与图形**: 统一 `1.5px` 细线单色线性矢量图标，视觉高度 `16px–20px`。",
    "",
    "## 7. Components & States",
    "",
    "### Primary & Secondary Buttons (`button-primary` / `button-secondary`)",
    `主按钮采用 \`{colors.primary}\` 实底配 \`{colors.on-primary}\` 前景与 \`{rounded.md}\` 圆角，Hover 在 \`${evidence.motionMs}ms\` 内平滑切换至 \`{colors.primary-hover}\`；次按钮采用 \`{colors.surface-container-high}\` 与 \`1px\` 细边。`,
    "",
    "### Cards & Inputs (`card-surface` / `input-field`)",
    `卡片承载于 \`{colors.surface}\` 并以 \`1px solid {colors.outline-variant}\` 界定轮廓；输入框保持 \`42px\` 高度与清晰的键盘焦点边框反馈。`,
    "",
    "## 8. Imagery, Edge Framing & Prompt DNA",
    "",
    `- **视觉介质**: ${isDark ? "暗调高定产品界面切片或精密光影工业静物" : "明亮干净的编辑静物摄影或工作室质感产品视觉"}。`,
    `- **边界与出血规则（Edge & Bleed）**: 主视觉统一按 \`${evidence.radii.image}\` 圆角或无框融底方式自然融入 \`${canvasHex}\` 画布，边缘平滑无生硬白边。`,
    "- **AI 生图风格锚点（去品牌化 Prompt DNA）**:",
    `  > \`${isDark ? `Refined dark studio editorial visual on seamless matte ${canvasHex} ground, crisp directional rim lighting, subtle ${accent1} optical accent, architectural restraint, ultra-clean composition, no text` : `Clean editorial studio visual on seamless soft ${canvasHex} backdrop, diffused natural daylight, tactile minimal composition with subtle ${accent1} accent, generous negative space, no text`}\``,
    "",
    "## 9. Motion",
    "",
    `- **动效档位**: ${motionTierLabel}`,
    `- **Durations & Easings**: 微交互 \`${evidence.motionMs}ms ${evidence.motionCurve}\`，区块滚入显现 \`480ms cubic-bezier(0.22, 1, 0.36, 1)\`（实测信号：\`keyframes:${motionSig?.keyframesCount ?? 0}, video:${Boolean(motionSig?.hasVideo)}, canvas:${Boolean(motionSig?.hasCanvas)}\`）。`,
    "- **Choreography**: 首屏核心内容首帧直接可见，滚动显现与按钮悬停保持克制顺滑。",
    "",
    "## 10. Responsive & Accessibility",
    "",
    "| Breakpoint | Width | Key Layout & Type Changes |",
    "| :--- | :---: | :--- |",
    `| Desktop | \`>= 1280px\` | 默认 \`${comp?.maxContentWidth || "1200px"}\` 版心与多栏布局 |`,
    "| Tablet | `1024px` | 外边距收至 `24px`，多列网格折为 2 列 |",
    "| Mobile | `<= 768px` | 顶栏折叠为抽屉菜单，所有多栏区收为单列，展示大标平滑缩放，触控按钮保持 `>= 44px` |",
    "",
    "- **Accessibility**: 原生极性主文字与主按钮满足 WCAG AA（`>= 4.5:1`），所有交互控件支持清晰 `:focus-visible` 焦点环并响应 `prefers-reduced-motion: reduce`。",
    "",
    "## 11. Known Gaps",
    "",
    `- **原生单极性**: 本规范仅记录实测的 \`${polarity}\` 模式色板，未虚构对侧主题。`,
    ...(isImageOnly
      ? [
          "- **静态图片提取边界**: 基于静态图片采样，未实测运行时悬停态、真实 CSS 动效曲线与页脚结构。",
        ]
      : [
          "- **未观测扩展态**: 复杂多字段表单错误校验态与数据图表色板若未在采样页面出现，均保持留空不臆造。",
        ]),
    "",
  ].join("\n");
}

export const renderDesignSystemV6VisualMarkdown = renderDesignSystemV3Markdown;
export const renderDesignSystemV4Markdown = renderDesignSystemV3Markdown;

export function writeTempMediaFile(
  base64: string,
  filename: string,
): { dir: string; filePath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "loom-ds-upload-"));
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, "_") || "upload.bin";
  const filePath = join(dir, safeName);
  const cleaned = base64.includes(",") ? base64.slice(base64.indexOf(",") + 1) : base64;
  writeFileSync(filePath, Buffer.from(cleaned, "base64"));
  return {
    dir,
    filePath,
    cleanup: () => {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) mkdirSync(dirPath, { recursive: true });
}
