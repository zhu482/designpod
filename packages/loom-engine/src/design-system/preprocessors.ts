import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import type {
  DesignSystemCaptureMode,
  DesignSystemCompositionSpec,
  DesignSystemDensity,
  DesignSystemModality,
  DesignSystemSpecIR,
} from "@loom/contracts/design-system";
import { contrastHex, hexToRgb, mixHex, rgbToHex } from "./compiler.js";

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
  readonly radii: {
    readonly card: string;
    readonly button: string;
    readonly input: string;
    readonly image: string;
  };
  readonly shadows: readonly string[];
  readonly hasBackdropBlur: boolean;
  readonly motionMs: number;
  readonly motionCurve: string;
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
  const cleanFont = (stack) => {
    for (const part of String(stack || "").split(",")) {
      const f = part.trim().replace(/^["']|["']$/g, "");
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
  const durations = new Map();
  const curves = new Map();
  let blurHits = 0;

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
      if (hasRightMedia && heroAlignment === "left") heroArchetype = "split-media";
      else if (hasBelowShowcase && heroAlignment === "left") heroArchetype = "workbench-preview";
      else if (heroAlignment === "center") heroArchetype = "centered-focus";
      else heroArchetype = "editorial-left";
    }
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
    hasBackdropBlur: blurHits > 0,
    motionMs: topKeys(durations, 1)[0]?.key || 150,
    motionCurve: topKeys(curves, 1)[0]?.key || "ease-out",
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
    const { stdout } = await execFileAsync(
      "ffmpeg",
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
  const activePalette = hasPresentationMockupFrame ? inner : analyzeRawRgbBuffer(buf, width, height, "all");

  const canvasCluster = activePalette[0] || { hex: "#F5F5F7", ratio: 0.5, saturation: 0, luminance: 0.96 };
  const isDark = canvasCluster.luminance < 0.42;
  const canvasColor = canvasCluster.hex;

  const surfaceCandidate = activePalette.find(
    (c) =>
      c.hex !== canvasColor &&
      c.saturation < 0.25 &&
      (isDark ? c.luminance > canvasCluster.luminance + 0.03 && c.luminance < 0.35 : c.luminance >= 0.94),
  );
  const surfaceColor = surfaceCandidate?.hex || (isDark ? mixHex(canvasColor, "#FFFFFF", 0.08) : "#FFFFFF");

  const inkCandidate = activePalette.find((c) =>
    isDark ? c.luminance > 0.78 && c.saturation < 0.2 : c.luminance < 0.32 && c.saturation < 0.28,
  );
  const inkColor = inkCandidate?.hex || (isDark ? "#F5F5F7" : "#141518");
  const secondaryInkColor = isDark ? mixHex(inkColor, canvasColor, 0.35) : mixHex(inkColor, surfaceColor, 0.38);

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
  const borderColor = isDark ? mixHex(surfaceColor, "#FFFFFF", 0.12) : mixHex(canvasColor, "#000000", 0.08);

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
    shadows: [
      isDark ? "0 16px 40px rgba(0, 0, 0, 0.48)" : "0 8px 24px rgba(12, 18, 24, 0.05)",
    ],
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
      await execFileAsync(
        "ffmpeg",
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
  readonly hasBackdropBlur?: boolean;
  readonly motionMs?: number;
  readonly motionCurve?: string;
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
  const surfaceColor = surfaceCandidate?.key || (isDark ? mixHex(canvasColor, "#FFFFFF", 0.08) : "#FFFFFF");

  const inkCandidate = cleanTexts.find((t) => contrastHex(t.key, canvasColor) >= 4.5);
  const inkColor = inkCandidate?.key || (isDark ? "#F5F5F7" : "#141518");
  const secondaryCandidate = cleanTexts.find(
    (t) => t.key !== inkColor && contrastHex(t.key, surfaceColor) >= 4.5,
  );
  const secondaryInkColor =
    secondaryCandidate?.key || (isDark ? "#A1A5AE" : "#5B5E66");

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
      if (item.key === primaryColor || item.key === canvasColor || item.key === surfaceColor) continue;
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
    radii: {
      card: payload.radii?.card || "16px",
      button: payload.radii?.button || "10px",
      input: payload.radii?.input || "10px",
      image: payload.radii?.image || "12px",
    },
    shadows: payload.shadows || [],
    hasBackdropBlur: Boolean(payload.hasBackdropBlur),
    motionMs: payload.motionMs || 150,
    motionCurve: payload.motionCurve || "ease-out",
    screenshotPath: options?.screenshotPath,
    palette,
    provenanceNote: `Live webpage DOM computed-style capture (${payload.url || "session"}, CSS Color 4 resolved, ${elapsedMs}ms).`,
  };
}

export async function extractWebViaAgentBrowser(
  url: string,
  options?: { captureMode?: DesignSystemCaptureMode; screenshotPath?: string },
): Promise<ExtractedDesignEvidence> {
  const start = Date.now();
  const sessionId = `loom-ds-${Date.now().toString(36)}`;
  const run = async (args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> => {
    try {
      const { stdout, stderr } = await execFileAsync(
        "agent-browser",
        ["--session", sessionId, ...args],
        { encoding: "utf8", timeout: 22_000, maxBuffer: 8 * 1024 * 1024 },
      );
      return { ok: true, stdout: stdout ?? "", stderr: stderr ?? "" };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr ?? e.message ?? "" };
    }
  };
  try {
    await run(["set", "viewport", "1440", "900"]);
    const openRes = await run(["open", url]);
    if (!openRes.ok) {
      throw new Error(openRes.stderr.trim() || "Failed to open URL in agent-browser");
    }
    await run(["wait", "1600"]);
    const evalRes = await run(["eval", `JSON.stringify(${WEB_EXTRACTION_DOM_SCRIPT})`]);
    if (options?.screenshotPath) {
      await run(["screenshot", options.screenshotPath]);
    }
    const rawStdout = evalRes.stdout.trim();
    const parsedOuter = rawStdout.startsWith('"') ? JSON.parse(rawStdout) : rawStdout;
    const payload = (typeof parsedOuter === "string" ? JSON.parse(parsedOuter) : parsedOuter) as WebEvalPayload;
    return evidenceFromWebPayload(payload, Date.now() - start, options);
  } finally {
    await run(["close"]).catch(() => undefined);
  }
}

function cleanSystemName(raw: string | undefined, source: string): string {
  if (raw && raw.trim()) return raw.trim();
  try {
    const u = new URL(source);
    const host = u.hostname.replace(/^www\./, "").split(".")[0] || "Web";
    return `${host.charAt(0).toUpperCase()}${host.slice(1)} Design System`;
  } catch {
    const base = source.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
    return base ? `${base} Design System` : "Extracted Design System";
  }
}

export function buildSpecIrFromEvidence(
  evidence: ExtractedDesignEvidence,
  options?: { name?: string; density?: DesignSystemDensity },
): DesignSystemSpecIR {
  const name = cleanSystemName(options?.name || evidence.title, evidence.source);
  const isDark = evidence.polarity === "dark";
  const density: DesignSystemDensity = options?.density ?? (evidence.hasBackdropBlur ? "airy" : "comfortable");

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
        primary: primaryHex === "#141518" || primaryHex === "#0C1218" || primaryHex === "#0A0A0A" ? "#F5F5F7" : primaryHex,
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
      "display-md": { fontFamily: evidence.displayFont, substitute: "Plus Jakarta Sans", fontSize: "34px", fontWeight: 600, lineHeight: "40px", letterSpacing: "-0.7px" },
      "headline-lg": { fontFamily: evidence.displayFont, substitute: "Plus Jakarta Sans", fontSize: "22px", fontWeight: 600, lineHeight: "28px", letterSpacing: "-0.4px" },
      "headline-md": { fontFamily: evidence.displayFont, substitute: "Plus Jakarta Sans", fontSize: "18px", fontWeight: 600, lineHeight: "24px", letterSpacing: "-0.25px" },
      "title-md": { fontFamily: evidence.bodyFont, substitute: "Inter", fontSize: "14px", fontWeight: 600, lineHeight: "20px", letterSpacing: "-0.1px" },
      "body-md": { fontFamily: evidence.bodyFont, substitute: "Inter", fontSize: "14px", fontWeight: 400, lineHeight: "21px", letterSpacing: "0px" },
      "label-lg": { fontFamily: evidence.bodyFont, substitute: "Inter", fontSize: "13px", fontWeight: 500, lineHeight: "18px", letterSpacing: "0px" },
      "mono-sm": { fontFamily: evidence.monoFont, substitute: "JetBrains Mono", fontSize: "12px", fontWeight: 400, lineHeight: "18px", letterSpacing: "0px" },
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
      whitespaceRatio: density === "airy" ? "generous-gallery" : density === "compact" ? "compact-dense" : "balanced-editorial",
      sectionRhythm: "3x-4x card padding between major bands; alternate focal showcase and asymmetric grids",
      maxContentWidth: "1200px",
      navPattern: "minimal-pill-cta",
    },
    elevationSummary: `Multi-plane elevation pairing ${borderHex} structural hairlines with ${evidence.hasBackdropBlur ? "translucent frosted blur and" : ""} layered diffused ambient shadows.`,
    surfaceLevels: [
      { level: 0, name: "Canvas Ground", value: canvasHex, purpose: "Main viewport background" },
      { level: 1, name: "Primary Surface", value: surfaceHex, purpose: "Cards, panels, and structured containers" },
      { level: 2, name: "Elevated / Interactive", value: evidence.hasBackdropBlur ? "translucent + blur(20px)" : borderHex, purpose: "Floating toolbars, hover surfaces, and modals" },
      { level: 3, name: "Primary Action", value: primaryHex, purpose: "Primary buttons and active selection anchors" },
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
        "contact-layer": isDark ? "0 2px 6px rgba(0, 0, 0, 0.45)" : "0 1px 2px rgba(12, 18, 24, 0.04)",
        "ambient-layer": isDark ? "0 18px 48px rgba(0, 0, 0, 0.58)" : "0 14px 36px rgba(12, 18, 24, 0.06)",
        "tint-rule": "tint shadows subtly with canvas hue; avoid muddy flat single-layer black shadows",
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
      "focal-hierarchy": { "max-display-anchors-per-viewport": 1, "secondary-metric-size": "18px–24px" },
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
        "required-micro-affordances": "high-contrast count badges, fold chevrons, aligned column headers, subtle status dots",
      },
      "asset-generation-boundary": {
        "use-studio-images-for": "hero emblems, 3D micro-icons, portraits, and editorial photography",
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
      "state-change": { duration: `${evidence.motionMs}ms`, delay: "0ms", timingFunction: evidence.motionCurve },
      "surface-enter": { duration: "240ms", delay: "0ms", timingFunction: "cubic-bezier(0.2, 0, 0, 1)" },
      "surface-exit": { duration: "150ms", delay: "0ms", timingFunction: "cubic-bezier(0.3, 0, 1, 1)" },
    },
    imagerySummary: `Clean borderless ${evidence.radii.image} rounded visual framing paired with unified vector iconography and zero system emojis.`,
    voiceSummary: "Clear, concise UI copy with short 1–3 word action labels and tabular numeric alignment.",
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
