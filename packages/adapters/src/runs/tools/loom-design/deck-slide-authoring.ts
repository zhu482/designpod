/**
 * L4 Modular Per-Slide Parallel Authoring Engine for Presentations (1280×720).
 *
 * Extracted cleanly from `artifact-generation-engine.ts` with 3 major upgrades:
 * 1. Per-slide non-blocking image readiness (`deckImagePromisesBySlide`): Slide 1 awaits ONLY
 *    Slide 1's cover image, non-image slides start in 0ms, and image slides await only their own
 *    slot (eliminating the legacy 45s global barrier).
 * 2. Selective dedicated SVG lane: caps standalone SVG pre-authoring to <=2 ultra-complex
 *    architecture/composite-infographic slides per deck; ordinary KPI/bar/line/comparison slides
 *    render in 1 single pass directly with their matched reference + `slides-svg-craft.md`.
 * 3. Shared balanced-tag slide extractor & atomic per-slide replacer reused by L5 isolated repair.
 */

import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { getLogger } from "@designpod/logging";
import type { LoomImageTreatment } from "@designpod/studio-engine/web-design";
import { loadSlidesSvgCraftDirective } from "@designpod/studio-engine/web-design";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import type { ArtifactImageSpec } from "./artifact-generation-engine.js";
import type { GeneratedImageSurfaceReport } from "./image-surface-probe.js";
import { formatImageSurfaceDirective } from "./image-surface-probe.js";
import type { ComplexSlideStructureRef } from "./presentation-pipeline.js";
import type { SlideOutline, SlideOutlineSlide } from "./slide-outline.js";

export const DECK_SHARED_CSS_MAX_CHARS = 14_000;
export const DECK_PARALLEL_MIN_SLIDES = 4;
export const DECK_PARALLEL_CONCURRENCY = 6;
export const MAX_DEDICATED_SVG_SLIDES_PER_DECK = 2;
export const PER_SLIDE_IMAGE_WAIT_MS = 25_000;
const PARALLEL_SLIDE_STREAM_THROTTLE_MS = 320;
const PARALLEL_SLIDE_SPOTLIGHT_DWELL_MS = 900;
const PARALLEL_SLIDE_MIN_LIVE_BODY_CHARS = 60;

const SVG_CRAFT_ROLES = new Set<SlideOutlineSlide["role"]>([
  "metrics",
  "comparison",
  "process",
  "trend",
  "breakdown",
]);

const SVG_CRAFT_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "chart-focus",
  "timeline-rail",
  "hub-spoke",
  "matrix-2x2",
  "layered-stack",
  "compare-columns",
  "kpi-band",
  "big-number",
]);

const SVG_CRAFT_CUE_RE =
  /图表|折线|柱状|面积|桑基|漏斗|雷达|热力|散点|时间轴|路线图|架构|流程|拓扑|等距|剖面|对比|矩阵|层级|机制|演变|演进|chart|diagram|timeline|workflow|architecture|isometric|matrix|sankey|funnel|stack/i;

const SVG_CRAFT_REF_CATEGORIES = new Set<string>([
  "架构 / 流程拆解",
  "路线图 / 时间轴",
  "数据图表",
  "对比 / 矩阵",
]);

const ULTRA_COMPLEX_ARCH_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "layered-stack",
  "hub-spoke",
]);

const ULTRA_COMPLEX_SVG_CATEGORIES = new Set<string>([
  "架构与流程图",
  "组合信息图",
  "架构 / 流程拆解",
]);

const ULTRA_COMPLEX_SVG_CUE_RE =
  /架构|拓扑|分层|系统链路|泳道|桑基|等距|剖面|治理架构|核心引擎|流水线|architecture|topology|sankey|isometric|pipeline/i;

/**
 * Decides whether a single slide should receive the inline SVG handbook (`slides-svg-craft.md`).
 */
export function slideNeedsSvgCraft(
  slide: SlideOutlineSlide,
  structureRefOrFlag: boolean | ComplexSlideStructureRef | undefined = false,
): boolean {
  if (slide.role === "cover" || slide.role === "closing" || slide.role === "image") {
    return false;
  }
  if (slide.image?.trim() && slide.role !== "metrics" && slide.role !== "trend") {
    return false;
  }
  if (typeof structureRefOrFlag === "boolean") {
    if (structureRefOrFlag) return true;
  } else if (structureRefOrFlag) {
    if (
      structureRefOrFlag.sourceKind === "dataviz" ||
      SVG_CRAFT_REF_CATEGORIES.has(structureRefOrFlag.item.category ?? "")
    ) {
      return true;
    }
  }
  if (SVG_CRAFT_ROLES.has(slide.role)) return true;
  if (SVG_CRAFT_ARCHETYPES.has(slide.archetype)) return true;
  const text = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
  return SVG_CRAFT_CUE_RE.test(text);
}

/**
 * Caps standalone pre-authored SVG passes to at most `maxCount` (default 2) ultra-complex
 * architecture/composite-infographic slides per deck. Ordinary KPI/bar/line/comparison/timeline
 * slides author cleanly in 1 single pass with their matched reference + `slides-svg-craft.md`.
 */
export function selectDedicatedSvgSlideNumbers(
  outline: SlideOutline,
  structureRefsBySlide?: ReadonlyMap<number, ComplexSlideStructureRef>,
  maxCount = MAX_DEDICATED_SVG_SLIDES_PER_DECK,
): Set<number> {
  const candidates: Array<{ readonly slideNumber: number; readonly priority: number }> = [];
  for (let i = 1; i < outline.slides.length; i += 1) {
    const slideNumber = i + 1;
    const slide = outline.slides[i];
    if (!slide) continue;
    const structureRef = structureRefsBySlide?.get(slideNumber);
    if (!slideNeedsSvgCraft(slide, structureRef)) continue;

    let priority = 0;
    if (ULTRA_COMPLEX_ARCH_ARCHETYPES.has(slide.archetype)) priority += 3;
    if (structureRef && ULTRA_COMPLEX_SVG_CATEGORIES.has(structureRef.item.category ?? "")) {
      priority += 2;
    }
    const text = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
    if (ULTRA_COMPLEX_SVG_CUE_RE.test(text)) priority += 2;
    if (priority >= 2) {
      candidates.push({ slideNumber, priority });
    }
  }
  candidates.sort((a, b) => b.priority - a.priority || a.slideNumber - b.slideNumber);
  return new Set(candidates.slice(0, maxCount).map((c) => c.slideNumber));
}

const STANDALONE_SVG_INSTRUCTIONS = [
  "You are a Principal Editorial Data-Visualization & Vector Architecture Illustrator (Pentagram / The Economist / Apple Keynote). You have NO tools.",
  "Output ONLY one raw, borderless, self-contained inline `<svg ...>...</svg>` element matching the locked `Deck DESIGN.md` `:root` palette — zero markdown fences, zero prose.",
  'Include `data-loom-chart="1"` or `data-loom-diagram="1"` plus exact `viewBox="0 0 W H"`. Prefix EVERY `<defs>` ID with the required `sN-` prefix.',
  "No outer card border `<rect>` around the SVG; fill 84–92% of the viewBox cleanly; all text >=12px with >=24px inset and zero overlap; on-line labels sit over opaque canvas-matched `<rect>`; never duplicate the slide title inside the `<svg>`; never hand-draw maps, ruins, portraits, or cartoon doodles.",
].join("\n");

function stripDuplicateTitleTextsFromSvg(svg: string, slideTitle?: string): string {
  if (!slideTitle || slideTitle.trim().length < 3) return svg;
  const normTitle = slideTitle.replace(/[\s，。！？：；、|｜·\-—/]+/g, "").toLowerCase();
  if (normTitle.length < 3) return svg;
  return svg.replace(
    /<text\b([^>]*)>([\s\S]*?)<\/text>/gi,
    (full, attrs: string, inner: string) => {
      const plain = inner
        .replace(/<[^>]+>/g, "")
        .replace(/[\s，。！？：；、|｜·\-—/]+/g, "")
        .toLowerCase();
      if (plain.length < 3) return full;
      const yMatch = /\by\s*=\s*["'](\d+(?:\.\d+)?)["']/i.exec(attrs);
      const fsMatch = /\bfont-size\s*=\s*["'](\d+(?:\.\d+)?)["']/i.exec(attrs);
      const yVal = yMatch ? Number.parseFloat(yMatch[1]!) : 999;
      const fsVal = fsMatch ? Number.parseFloat(fsMatch[1]!) : 14;
      const overlapsTitle =
        plain === normTitle ||
        (plain.length >= 4 &&
          normTitle.includes(plain) &&
          plain.length / normTitle.length >= 0.45) ||
        (normTitle.length >= 4 && plain.includes(normTitle));
      if (overlapsTitle && (yVal <= 145 || fsVal >= 22)) {
        return "";
      }
      return full;
    },
  );
}

/** Extracts and validates a balanced, high-craft standalone `<svg>` block from a dedicated SVG pass. */
export function extractValidStandaloneSlideSvg(
  rawText: string,
  slideNumber: number,
  slideTitle?: string,
): string | null {
  const cleaned = rawText
    .replace(/^```(?:svg|xml|html)?\s*\r?\n/i, "")
    .replace(/\r?\n```$/i, "")
    .trim();
  const match = /<svg\b[^>]*>[\s\S]*?<\/svg>/i.exec(cleaned);
  if (!match) return null;
  let svg = match[0].trim();
  const opens = (svg.match(/<svg\b/gi) ?? []).length;
  const closes = (svg.match(/<\/svg>/gi) ?? []).length;
  if (opens !== 1 || closes !== 1) return null;
  if (!/\bviewBox\s*=\s*["'][^"']+["']/i.test(svg)) return null;
  const hasDefs = /<defs\b[\s\S]*?<\/defs>/i.test(svg);
  const primitiveCount = (
    svg.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line)\b/gi) ?? []
  ).length;
  if (!hasDefs || primitiveCount < 6) return null;
  if (!/\bdata-loom-(?:chart|diagram)\s*=/i.test(svg)) {
    svg = svg.replace(/^<svg\b/i, `<svg data-loom-diagram="1"`);
  }
  svg = svg.replace(/^<svg\b([^>]*)>/i, (_m, rawAttrs: string) => {
    const cleanedAttrs = rawAttrs
      .replace(/\s+\b(?:width|height)\s*=\s*["'][^"']*["']/gi, "")
      .replace(/\s+\bpreserveAspectRatio\s*=\s*["'][^"']*["']/gi, "");
    return `<svg${cleanedAttrs} width="100%" height="100%" preserveAspectRatio="xMidYMid meet">`;
  });
  svg = stripDuplicateTitleTextsFromSvg(svg, slideTitle);
  void slideNumber;
  return svg;
}

export function buildImageTreatmentCssGuidance(
  treatment: LoomImageTreatment | undefined,
  bgHex?: string,
  nativeTransparent?: boolean,
): string {
  const ground = bgHex || "var(--bg)";
  const isLightHex =
    bgHex && /^#[0-9A-Fa-f]{6}$/.test(bgHex)
      ? 0.2126 * (Number.parseInt(bgHex.slice(1, 3), 16) / 255) +
          0.7152 * (Number.parseInt(bgHex.slice(3, 5), 16) / 255) +
          0.0722 * (Number.parseInt(bgHex.slice(5, 7), 16) / 255) >=
        0.45
      : false;
  const opaqueBlendCue = nativeTransparent
    ? "原生透明 PNG，配 `filter: drop-shadow(0 24px 36px rgba(0,0,0,0.34));`"
    : isLightHex
      ? "纯浅底孤品图，无边框，加 `mix-blend-mode: multiply; mask-image: radial-gradient(ellipse 90% 90% at 50% 50%, #000 72%, transparent 100%);` 融进纸面"
      : "纯深底孤品图，无边框，加 `mix-blend-mode: lighten; mask-image: radial-gradient(ellipse 88% 88% at 50% 50%, #000 66%, transparent 100%);` 融进深底";
  switch (treatment) {
    case "cutout":
      return `形态【去框悬浮孤品 cutout】：零边框透明底，\`object-fit:contain\`，${opaqueBlendCue}。`;
    case "layered-depth":
      return `形态【前后分层叠压 layered-depth】：底景 z:1 → 巨型标题 z:2 → 前景主体 z:3 (\`pointer-events:none; object-fit:contain\`)，${opaqueBlendCue}。`;
    case "seamless-bleed":
      return `形态【同底融边出血 seamless-bleed】：零边框铺满主视觉区，加平滑 \`mask-image\` 羽化融进底色 \`${ground}\`。`;
    case "editorial-shape":
      return `形态【建筑感画幅 editorial-shape】：无边框纯出血或建筑切角/拱门裁切，避免死板 1px 邮票框。`;
    case "illustrated-plate":
      return `形态【版画/地图图版 illustrated-plate】：零边框径向羽化融进 \`${ground}\`，说明文字放图外侧排版（禁在图上盲贴绝对定位文字）。`;
    default:
      return "形态【编辑级无框构图】：优先边缘羽化融底或贴边纯出血，避免 1px 矩形框。";
  }
}

/** Extracts `<head><style>` CSS from Slide 1 shell so Slides 2..N inherit exact `:root` tokens. */
export function extractSharedHeadStyleForBatch(shellHtml: string): string {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(shellHtml);
  const scope = headMatch?.[1] ?? shellHtml;
  const styles: string[] = [];
  for (const match of scope.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
    const attrs = match[1] ?? "";
    if (/data-loom-(?:runtime|slide-css|webfont-bundle)/i.test(attrs)) continue;
    const css = (match[2] ?? "").trim();
    if (css) styles.push(css);
  }
  const joined = styles.join("\n\n").trim();
  if (joined.length <= DECK_SHARED_CSS_MAX_CHARS) return joined;
  return `${joined.slice(0, DECK_SHARED_CSS_MAX_CHARS)}\n/* ...truncated... */`;
}

/** Balanced-tag extraction of top-level `<section>` slide blocks (safe with nested sections). */
export function extractTopLevelSlideSections(rawHtml: string): string[] {
  const sections: string[] = [];
  const tagRegex = /<\/?section\b[^>]*>/gi;
  let depth = 0;
  let captureStart = -1;
  let capturingSlide = false;

  for (const match of rawHtml.matchAll(tagRegex)) {
    const token = match[0];
    const index = match.index ?? 0;
    const isClose = token.startsWith("</");
    if (!isClose) {
      if (depth === 0) {
        const isSlideTag = /\b(?:loom-slide|data-slide(?:-[a-z-]+)?)\b/i.test(token);
        if (isSlideTag) {
          captureStart = index;
          capturingSlide = true;
        }
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && capturingSlide && captureStart >= 0) {
        sections.push(rawHtml.slice(captureStart, index + token.length).trim());
        captureStart = -1;
        capturingSlide = false;
      }
    }
  }
  return sections;
}

export function stripMarkdownFencesForSlideFragment(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatches = [...trimmed.matchAll(/```(?:[a-z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/gi)];
  if (fencedMatches.length > 0) {
    return fencedMatches
      .map((m) => (m[1] ?? "").trim())
      .filter(Boolean)
      .join("\n\n");
  }
  return trimmed;
}

export function extractSlideNumberFromOpenTag(sectionHtml: string): number | undefined {
  const openTag = /^<section\b[^>]*>/i.exec(sectionHtml)?.[0] ?? "";
  const match = /\bdata-(?:loom-)?slide\s*=\s*["']?(\d+)["']?/i.exec(openTag);
  if (!match?.[1]) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function sanitizeSlideSectionTag(
  sectionHtml: string,
  slideNumber: number,
  keepActive: boolean,
): string {
  const openTagMatch = /^<section\b([^>]*)>/i.exec(sectionHtml);
  if (!openTagMatch) return sectionHtml;
  const originalOpenTag = openTagMatch[0];
  let attrs = openTagMatch[1] ?? "";

  if (/\bclass\s*=\s*["'][^"']*["']/i.test(attrs)) {
    attrs = attrs.replace(
      /\bclass\s*=\s*(["'])([^"']*)\1/i,
      (_full, quote: string, cls: string) => {
        const tokens = cls.split(/\s+/).filter((t) => Boolean(t) && (keepActive || t !== "is-active"));
        if (!tokens.includes("loom-slide")) tokens.unshift("loom-slide");
        if (keepActive && !tokens.includes("is-active")) tokens.push("is-active");
        return `class=${quote}${tokens.join(" ")}${quote}`;
      },
    );
  } else {
    attrs = ` class="${keepActive ? "loom-slide is-active" : "loom-slide"}"${attrs}`;
  }

  if (!/\bdata-loom-slide\s*=/i.test(attrs)) {
    attrs = `${attrs} data-loom-slide="${slideNumber}"`;
  }
  if (!/\bdata-slide\s*=/i.test(attrs)) {
    attrs = `${attrs} data-slide="${slideNumber}"`;
  }

  return `<section${attrs}>${sectionHtml.slice(originalOpenTag.length)}`;
}

/**
 * Extracts a single slide's `<section>` and scoped `<style data-loom-slide-css="N">` from full deck HTML.
 * Reused by L5 per-slide isolated repair so untouched slides are never sent to the repair LLM.
 */
export function extractSingleSlideParts(
  fullHtml: string,
  slideNumber: number,
): { readonly section: string; readonly css: string } | null {
  const sections = extractTopLevelSlideSections(fullHtml);
  const picked =
    sections.find((s) => extractSlideNumberFromOpenTag(s) === slideNumber) ??
    sections[slideNumber - 1];
  if (!picked) return null;
  const cssRe = new RegExp(
    `<style\\b[^>]*data-loom-slide-css\\s*=\\s*["']?${slideNumber}["']?[^>]*>([\\s\\S]*?)<\\/style>`,
    "gi",
  );
  const cssBlocks: string[] = [];
  for (const m of fullHtml.matchAll(cssRe)) {
    const body = (m[1] ?? "").trim();
    if (body) cssBlocks.push(body);
  }
  return { section: picked, css: cssBlocks.join("\n\n") };
}

/**
 * Atomically replaces ONE slide's `<section>` and scoped `<style data-loom-slide-css="N">` inside
 * a full deck HTML document, leaving every other slide byte-for-byte untouched.
 */
export function replaceSingleSlideInDeckHtml(
  fullHtml: string,
  slideNumber: number,
  replacementRawOutput: string,
): { readonly html: string; readonly replaced: boolean } {
  const existing = extractSingleSlideParts(fullHtml, slideNumber);
  if (!existing) return { html: fullHtml, replaced: false };

  const cleaned = stripMarkdownFencesForSlideFragment(replacementRawOutput);
  const candidateSections = extractTopLevelSlideSections(cleaned);
  const newSectionRaw =
    candidateSections.find((s) => extractSlideNumberFromOpenTag(s) === slideNumber) ??
    candidateSections[0];
  if (!newSectionRaw) return { html: fullHtml, replaced: false };

  const wasActive = /\bis-active\b/.test(/^<section\b[^>]*>/i.exec(existing.section)?.[0] ?? "");
  const newSection = sanitizeSlideSectionTag(newSectionRaw, slideNumber, wasActive);

  const secIdx = fullHtml.indexOf(existing.section);
  if (secIdx < 0) return { html: fullHtml, replaced: false };
  let nextHtml = `${fullHtml.slice(0, secIdx)}${newSection}${fullHtml.slice(secIdx + existing.section.length)}`;

  const newCssBlocks: string[] = [];
  for (const match of cleaned.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
    const attrs = match[1] ?? "";
    if (/data-loom-(?:runtime|webfont-bundle)/i.test(attrs)) continue;
    const css = (match[2] ?? "").trim();
    if (css) newCssBlocks.push(css);
  }
  if (newCssBlocks.length > 0) {
    const styleTag = `<style data-loom-slide-css="${slideNumber}">\n${newCssBlocks.join("\n\n")}\n</style>`;
    const existingCssRe = new RegExp(
      `<style\\b[^>]*data-loom-slide-css\\s*=\\s*["']?${slideNumber}["']?[^>]*>[\\s\\S]*?<\\/style>`,
      "i",
    );
    if (existingCssRe.test(nextHtml)) {
      nextHtml = nextHtml.replace(existingCssRe, styleTag);
    } else if (/<\/head>/i.test(nextHtml)) {
      nextHtml = nextHtml.replace(/<\/head>/i, `${styleTag}\n</head>`);
    }
  }

  return { html: nextHtml, replaced: true };
}

/**
 * Deterministically merges individually generated parallel slides (`2..N`) into Slide 1's HTML5
 * shell in exact ascending slide order, preserving each slide's scoped `<style>` block and
 * refreshing the HUD slide counter.
 */
export function mergeParallelDeckSlidesHtml(
  slide1ShellHtml: string,
  slideFragments: ReadonlyArray<{ readonly slideNumber: number; readonly rawOutput: string }>,
): { readonly html: string; readonly addedSlides: number; readonly totalSlides: number } {
  const existingSlides = extractTopLevelSlideSections(slide1ShellHtml);
  const existingSlideNumbers = new Set<number>();
  for (const sec of existingSlides) {
    const num = extractSlideNumberFromOpenTag(sec);
    if (typeof num === "number") existingSlideNumbers.add(num);
  }

  const sharedNormalized = extractSharedHeadStyleForBatch(slide1ShellHtml)
    .replace(/\s+/g, " ")
    .trim();
  const ordered = [...slideFragments].sort((a, b) => a.slideNumber - b.slideNumber);
  const stylesToInject: string[] = [];
  const slidesToAppend: string[] = [];

  for (const entry of ordered) {
    const cleaned = stripMarkdownFencesForSlideFragment(entry.rawOutput);
    const sections = extractTopLevelSlideSections(cleaned);
    const picked =
      sections.find((s) => extractSlideNumberFromOpenTag(s) === entry.slideNumber) ?? sections[0];
    if (!picked) continue;
    if (existingSlideNumbers.has(entry.slideNumber)) continue;
    existingSlideNumbers.add(entry.slideNumber);
    slidesToAppend.push(sanitizeSlideSectionTag(picked, entry.slideNumber, false));

    for (const match of cleaned.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
      const attrs = match[1] ?? "";
      if (/data-loom-(?:runtime|webfont-bundle)/i.test(attrs)) continue;
      const css = (match[2] ?? "").trim();
      if (!css || css.replace(/\s+/g, " ").trim() === sharedNormalized) continue;
      stylesToInject.push(`<style data-loom-slide-css="${entry.slideNumber}">\n${css}\n</style>`);
    }
  }

  if (slidesToAppend.length === 0) {
    return { html: slide1ShellHtml, addedSlides: 0, totalSlides: existingSlides.length };
  }

  let merged = slide1ShellHtml;
  if (stylesToInject.length > 0) {
    const styleBlock = stylesToInject.join("\n");
    if (/<\/head>/i.test(merged)) {
      merged = merged.replace(/<\/head>/i, `${styleBlock}\n</head>`);
    } else {
      merged = `${styleBlock}\n${merged}`;
    }
  }

  const slidePayload = `\n${slidesToAppend.join("\n\n")}\n`;
  const lastSlide = existingSlides[existingSlides.length - 1];
  const lastSlideIdx = lastSlide ? merged.lastIndexOf(lastSlide) : -1;
  if (lastSlide && lastSlideIdx >= 0) {
    const insertAt = lastSlideIdx + lastSlide.length;
    merged = `${merged.slice(0, insertAt)}${slidePayload}${merged.slice(insertAt)}`;
  } else if (/<\/main>/i.test(merged)) {
    merged = merged.replace(/<\/main>/i, `${slidePayload}</main>`);
  } else if (/<\/body>/i.test(merged)) {
    merged = merged.replace(/<\/body>/i, `${slidePayload}</body>`);
  } else {
    merged = `${merged}${slidePayload}`;
  }

  const totalSlides = existingSlides.length + slidesToAppend.length;
  if (existingSlides.length > 0 && existingSlides.length !== totalSlides) {
    merged = merged.replace(
      new RegExp(`(>\\s*1\\s*/\\s*)${existingSlides.length}(\\s*<)`, "g"),
      `$1${totalSlides}$2`,
    );
  }

  return { html: merged, addedSlides: slidesToAppend.length, totalSlides };
}

const SLIDE_SECTION_OPEN_TAG_RE = /<section\b[^>]*>/gi;
const SLIDE_MARKER_ATTR_RE = /\b(?:loom-slide|data-loom-slide|data-slide(?:-[a-z-]+)?)\b/i;

function rewriteSlideOpenTagActiveState(openTag: string, isActive: boolean): string {
  const m = /^<section\b([^>]*)>$/i.exec(openTag);
  if (!m) return openTag;
  let attrs = m[1] ?? "";
  if (/\bclass\s*=\s*(["'])[^"']*\1/i.test(attrs)) {
    attrs = attrs.replace(
      /\bclass\s*=\s*(["'])([^"']*)\1/i,
      (_full, quote: string, cls: string) => {
        const tokens = cls.split(/\s+/).filter((t) => Boolean(t) && t !== "is-active");
        if (isActive) tokens.push("is-active");
        return `class=${quote}${tokens.join(" ")}${quote}`;
      },
    );
  } else if (isActive) {
    attrs = ` class="loom-slide is-active"${attrs}`;
  }
  if (isActive) {
    attrs = attrs.replace(/\s+\bhidden(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "");
    attrs = attrs.replace(/\s+\baria-hidden\s*=\s*(["'])true\1/gi, ' aria-hidden="false"');
  }
  return `<section${attrs}>`;
}

/**
 * Switches `is-active` inside an **ephemeral streaming preview HTML** snapshot so the live
 * canvas card displays whichever slide is currently being authored / just finished instead of
 * staying frozen on Slide 1.
 *
 * NEVER call this on the final persisted deck HTML — saved decks must always open on Slide 1.
 */
export function activateSlideInStreamingPreviewHtml(
  html: string,
  targetSlide: number | "latest",
  totalSlides?: number,
): { readonly html: string; readonly activeSlideNumber?: number } {
  const matches: Array<{
    readonly index: number;
    readonly tag: string;
    readonly slideNumber?: number;
  }> = [];
  for (const match of html.matchAll(SLIDE_SECTION_OPEN_TAG_RE)) {
    const tag = match[0];
    if (!SLIDE_MARKER_ATTR_RE.test(tag)) continue;
    matches.push({
      index: match.index ?? 0,
      tag,
      slideNumber: extractSlideNumberFromOpenTag(tag),
    });
  }
  if (matches.length === 0) return { html };

  let targetIdx = matches.length - 1;
  if (targetSlide !== "latest") {
    const byAttr = matches.findIndex((entry) => entry.slideNumber === targetSlide);
    if (byAttr >= 0) {
      targetIdx = byAttr;
    } else if (targetSlide >= 1 && targetSlide <= matches.length) {
      targetIdx = targetSlide - 1;
    }
  }

  const resolvedActiveNumber = matches[targetIdx]?.slideNumber ?? targetIdx + 1;
  let out = "";
  let cursor = 0;
  for (let i = 0; i < matches.length; i += 1) {
    const entry = matches[i]!;
    out += html.slice(cursor, entry.index);
    out += rewriteSlideOpenTagActiveState(entry.tag, i === targetIdx);
    cursor = entry.index + entry.tag.length;
  }
  out += html.slice(cursor);

  const resolvedTotal = Math.max(totalSlides ?? 0, matches.length);
  if (resolvedTotal > 0) {
    out = out.replace(
      /(>\s*)(?:0?\d+)(\s*\/\s*)(?:0?\d+)(\s*<)/g,
      (_full, pre: string, sep: string, post: string) =>
        `${pre}${resolvedActiveNumber}${sep}${resolvedTotal}${post}`,
    );
  }

  return { html: out, activeSlideNumber: resolvedActiveNumber };
}

/**
 * Composes an ephemeral streaming preview snapshot that splices an in-flight (partially streamed)
 * slide into the Slide 1 shell and activates it so the user watches the slide build live.
 * Returns `null` while the in-flight slide's `<style>` is still unclosed or before meaningful
 * slide markup has arrived (preventing blank/FOUC flashes).
 */
export function composeInFlightSlidePreviewHtml(
  slide1ShellHtml: string,
  completedResults: ReadonlyArray<{ readonly slideNumber: number; readonly rawOutput: string }>,
  inFlight: { readonly slideNumber: number; readonly rawSoFar: string },
  totalSlides: number,
): string | null {
  const cleaned = inFlight.rawSoFar
    .replace(/^```(?:[a-z0-9_-]+)?[ \t]*\r?\n/i, "")
    .replace(/\r?\n?```\s*$/, "")
    .trimStart();
  if (!cleaned) return null;

  const styleOpens = (cleaned.match(/<style\b/gi) ?? []).length;
  const styleCloses = (cleaned.match(/<\/style>/gi) ?? []).length;
  if (styleOpens > styleCloses) return null;

  const sectionStart = cleaned.search(/<section\b[^>]*>/i);
  if (sectionStart < 0) return null;

  const headPortion = cleaned.slice(0, sectionStart);
  let sectionPortion = cleaned.slice(sectionStart).replace(/<[^>]*$/, "");
  const openTagMatch = /^<section\b[^>]*>/i.exec(sectionPortion);
  if (!openTagMatch) return null;
  const innerLen = sectionPortion.slice(openTagMatch[0].length).trim().length;
  if (innerLen < PARALLEL_SLIDE_MIN_LIVE_BODY_CHARS) return null;

  const openSections = (sectionPortion.match(/<section\b/gi) ?? []).length;
  const closeSections = (sectionPortion.match(/<\/section>/gi) ?? []).length;
  if (openSections > closeSections) {
    sectionPortion += "</section>".repeat(openSections - closeSections);
  }

  const syntheticRaw = `${headPortion}\n${sectionPortion}`;
  const filteredCompleted = completedResults.filter(
    (entry) => entry.slideNumber !== inFlight.slideNumber,
  );
  const merged = mergeParallelDeckSlidesHtml(slide1ShellHtml, [
    ...filteredCompleted,
    { slideNumber: inFlight.slideNumber, rawOutput: syntheticRaw },
  ]);
  return activateSlideInStreamingPreviewHtml(merged.html, inFlight.slideNumber, totalSlides).html;
}

export function buildDeckSlide1Prompt(basePrompt: string, totalSlides: number): string {
  return [
    basePrompt,
    "",
    "<deck-per-slide-shell-instruction>",
    `【单页并发精工模式 · 第 1 页封面 + 整套共享外壳（共 ${totalSlides} 页）】`,
    `- 整套 ${totalSlides} 页采用「第 1 页建共享外壳 + 第 2–${totalSlides} 页并发单页精雕」模式。`,
    `- 你本次**只生成第 1 页（封面）**与完整 HTML5 外壳（含完整 \`<head><style>\` 共享 \`:root\` 色彩变量、字号阶梯、页脚带与基础网格 + \`<main class="loom-deck-stage">\` 内仅放第 1 页 \`<section class="loom-slide is-active" data-loom-slide="1" data-slide="1" ...>\` + 播放器 HUD 与导航 \`<script>\`）。`,
    `- 播放器 HUD 初始页码写 \`1 / ${totalSlides}\`（导航脚本通过 \`document.querySelectorAll('.loom-slide')\` 动态读页数）。`,
    `- **严禁在本轮输出第 2–${totalSlides} 页**；专注做好共享 CSS 与第 1 页封面！`,
    "</deck-per-slide-shell-instruction>",
  ].join("\n");
}

function buildCompactRhythmHint(slide: SlideOutlineSlide): string {
  if (slide.rhythm === "breathing" || slide.role === "cover" || slide.role === "statement") {
    return '<slide-rhythm mode="breathing">简 · 呼吸震撼页：留白 50%–65%，总字数 ≤55 字，0 边框盒，1 个绝对视觉主角。</slide-rhythm>';
  }
  if (slide.rhythm === "anchor" || slide.role === "image" || slide.role === "case") {
    return '<slide-rhythm mode="anchor">中 · 视觉锚点页：留白 40%–50%，总字数 ≤95 字，0 边框盒，1 张主图/主视觉 + ≤3 条无框短要点。</slide-rhythm>';
  }
  return '<slide-rhythm mode="dense">繁在图、简在框 · 可视化/解析页：留白 35%–45%，正文 ≤145 字，图表直接落底不套外框，外层仅主标题 + 1 句核心洞察 + 2–3 条无框短要点。</slide-rhythm>';
}

function buildSingleDeckSlidePrompt(input: {
  readonly slideNumber: number;
  readonly totalSlides: number;
  readonly title: string;
  readonly prompt: string;
  readonly designSystemMarkdown?: string;
  readonly outline: SlideOutline;
  readonly slide: SlideOutlineSlide;
  readonly structureBlueprint?: string;
  readonly structureRef?: ComplexSlideStructureRef;
  readonly imageSlotSpec?: ArtifactImageSpec;
  readonly sharedCss: string;
  readonly needsSvgCraft: boolean;
  readonly svgCraftDirective?: string;
  readonly preAuthoredSvg?: string;
  readonly imageSurfaceReport?: GeneratedImageSurfaceReport;
  readonly attachedImageLabels?: readonly string[];
}): string {
  const n = input.slideNumber;
  const navMap = input.outline.slides
    .map(
      (s, idx) =>
        `P${idx + 1}${idx + 1 === n ? "（本页）" : ""}: [${s.role}/${s.archetype}] ${s.title}`,
    )
    .join(" | ");
  const itemLines =
    input.slide.items.length > 0
      ? input.slide.items.map((it, idx) => `  ${idx + 1}. **${it.label}**：${it.detail}`).join("\n")
      : "  （强视觉主角与核心结论驱动，无需多余要点）";

  const activeTreatment = input.imageSlotSpec?.treatment ?? input.slide.imageTreatment;
  const treatmentGuidance = input.imageSurfaceReport
    ? formatImageSurfaceDirective(input.imageSurfaceReport, input.imageSlotSpec?.bgHex)
    : buildImageTreatmentCssGuidance(
        activeTreatment,
        input.imageSlotSpec?.bgHex,
        input.imageSlotSpec?.nativeTransparent,
      );
  const imgObjectFit = input.imageSurfaceReport
    ? input.imageSurfaceReport.recommendedComposition === "floating-cutout" ||
      input.imageSurfaceReport.recommendedComposition === "multiply-blend" ||
      input.imageSurfaceReport.recommendedComposition === "lighten-blend"
      ? "contain"
      : "cover"
    : activeTreatment === "cutout" || activeTreatment === "layered-depth"
      ? "contain"
      : "cover";

  const imageLine = input.imageSlotSpec
    ? [
        "<slide-image-slot>",
        `- 本页配图已就绪（\`slot="${input.imageSlotSpec.slot}"\`），请结合附带真实生成图与下方策略排版：${treatmentGuidance}`,
        `- 写为 \`<img data-loom-img-slot="${input.imageSlotSpec.slot}" alt="${input.imageSlotSpec.prompt.slice(0, 60)}" style="width:100%;height:100%;object-fit:${imgObjectFit};display:block;" />\`（本页仅出现 1 次，禁在图上盲贴绝对定位文字，禁盖住底部 28px 页脚）。`,
        "</slide-image-slot>",
      ].join("\n")
    : input.slide.image?.trim()
      ? [
          "<slide-image-slot>",
          `- 配图需求（形态=${activeTreatment ?? "seamless-bleed"}）：${input.slide.image.trim()}；${treatmentGuidance}`,
          `- 写为 \`<img data-loom-image-prompt="..." data-loom-treatment="${activeTreatment ?? "seamless-bleed"}"${activeTreatment === "cutout" || activeTreatment === "layered-depth" ? ' data-loom-cutout="true"' : ""} data-loom-aspect="${input.slide.role === "cover" ? "16:9" : "4:3"}" alt="..." style="width:100%;height:100%;object-fit:${imgObjectFit};display:block;" />\`。`,
          "</slide-image-slot>",
        ].join("\n")
      : "";

  const preAuthoredSvgBlock = input.preAuthoredSvg
    ? [
        "<pre-authored-slide-svg>",
        "以下为独立 SVG 精绘通道生成的出版级 `<svg>`，请原样完整嵌入主视觉区（不要删简 `<defs>`），同时在真实 HTML 层保留清晰标题与结论：",
        input.preAuthoredSvg,
        "</pre-authored-slide-svg>",
      ].join("\n")
    : "";

  const refDescriptionEn = (input.structureRef?.item as { descriptionEn?: string } | undefined)
    ?.descriptionEn;
  const refLine = input.structureRef
    ? [
        "<slide-structure-reference>",
        `- 本页直配参考图（${input.structureRef.sourceKind === "dataviz" ? `图表库 · ${input.structureRef.item.category ?? "图表"}` : `单页构图库 · ${input.structureRef.item.category ?? "构图"}`}）：「${input.structureRef.item.title}」— ${input.structureRef.item.description ?? ""}`,
        refDescriptionEn ? `- 工艺拆解：${refDescriptionEn}` : "",
        "- 吸收参考图的构图切割、图表细节与留白张力，色彩 100% 映射为本套 Deck DESIGN.md `:root` 色盘，严禁抄原图文字/品牌。",
        "</slide-structure-reference>",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const attachedImageManifest =
    input.attachedImageLabels && input.attachedImageLabels.length > 0
      ? `<attached-visual-inputs>\n${input.attachedImageLabels.map((lbl, idx) => `${idx + 1}. ${lbl}`).join("\n")}\n</attached-visual-inputs>`
      : "";

  return [
    `【单页精工任务 · 第 ${n} 页 / 共 ${input.totalSlides} 页】`,
    `整套主题：${input.title} | 故事线：${input.outline.storyline || input.title}`,
    `原始需求：${input.prompt.slice(0, 600)}`,
    `整套页序：${navMap}`,
    input.designSystemMarkdown?.trim()
      ? `<deck-design-md>\n${input.designSystemMarkdown.trim()}\n</deck-design-md>`
      : "",
    `<target-slide number="${n}" total="${input.totalSlides}">`,
    `- 页码：${String(n).padStart(2, "0")} / ${String(input.totalSlides).padStart(2, "0")} | 角色：${input.slide.role} | 原型：${input.slide.archetype} | 节奏：${input.slide.rhythm}`,
    `- 冻结标题：${input.slide.title}`,
    `- 核心结论：${input.slide.coreMessage}`,
    input.slide.visualAnchor ? `- 视觉主角：${input.slide.visualAnchor}` : "",
    input.structureBlueprint ? `- 结构指引：${input.structureBlueprint}` : "",
    "- 内容要点：",
    itemLines,
    "</target-slide>",
    attachedImageManifest,
    buildCompactRhythmHint(input.slide),
    imageLine,
    preAuthoredSvgBlock,
    refLine,
    input.needsSvgCraft && input.svgCraftDirective
      ? `<slides-svg-craft-directive>\n${input.svgCraftDirective}\n- 本页所有 \`<defs>\` ID 必须以 \`s${n}-\` 开头。\n</slides-svg-craft-directive>`
      : "",
    `<shared-deck-css>\n${input.sharedCss}\n</shared-deck-css>`,
    `<single-slide-output-contract>\n1. 只输出 \`<style data-loom-slide-css="${n}">...</style>\`（类名加 \`.s${n}-\` 前缀）和唯一 \`<section class="loom-slide" data-loom-slide="${n}" data-slide="${n}" data-slide-title="..." data-slide-role="${input.slide.role}" data-slide-archetype="${input.slide.archetype}" data-slide-rhythm="${input.slide.rhythm}" data-speaker-notes="...">...</section>\`（不要 \`is-active\`，唯一根容器 \`<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;...">\`，禁嵌套 \`<section>\`）。\n2. 严禁输出 \`<!DOCTYPE html>\` / \`<html>\` / \`<head>\` / \`<body>\` / HUD / \`<script>\` 或解释文字。\n</single-slide-output-contract>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Bounded per-slide image readiness wait (0ms when slide has no pending image). */
export async function awaitSlideImageReady(
  imagePromisesBySlide: ReadonlyMap<number, Promise<void>> | undefined,
  slideNumber: number,
  signal?: AbortSignal,
  timeoutMs = PER_SLIDE_IMAGE_WAIT_MS,
): Promise<void> {
  const p = imagePromisesBySlide?.get(slideNumber);
  if (!p || signal?.aborted) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      p,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ParallelSlidePreviewMeta {
  readonly activeSlideNumber: number;
  readonly activeSlideTitle?: string;
  readonly isStreamingSlide: boolean;
}

export interface RunParallelDeckSlidesInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly genRunId: string;
  readonly title: string;
  readonly prompt: string;
  readonly designSystemMarkdown?: string;
  readonly slideOutline: SlideOutline;
  readonly slide1ShellHtml: string;
  readonly refImages: readonly AgentInputImage[];
  readonly allowVision: boolean;
  readonly pendingImageSpecs: readonly ArtifactImageSpec[];
  readonly deckStructureBlueprints?: ReadonlyMap<number, string>;
  readonly deckStructureRefImagesBySlide?: ReadonlyMap<number, AgentInputImage>;
  readonly deckStructureRefsBySlide?: ReadonlyMap<number, ComplexSlideStructureRef>;
  readonly deckImageSlotBySlide?: ReadonlyMap<number, string>;
  readonly deckImagePromisesBySlide?: ReadonlyMap<number, Promise<void>>;
  readonly deckGeneratedImagesBySlide?: ReadonlyMap<number, AgentInputImage>;
  readonly deckImageInspectionsBySlide?: ReadonlyMap<number, GeneratedImageSurfaceReport>;
  readonly enableDedicatedSvgInTests?: boolean;
  readonly signal?: AbortSignal;
  readonly onActivity?: () => void;
  readonly onSlideRawOutput?: (rawSlideOutput: string) => void;
  readonly onPartialMerged?: (
    mergedHtml: string,
    completedTotal: number,
    totalSlides: number,
    meta?: ParallelSlidePreviewMeta,
  ) => Promise<void>;
}

const SINGLE_SLIDE_SYSTEM_INSTRUCTIONS = [
  "You are a Principal Presentation Designer authoring ONE single 1280×720 HTML5 slide with NO tools.",
  'Output ONLY `<style data-loom-slide-css="N">...</style>` (all classes prefixed `.sN-` or scoped to `[data-loom-slide="N"]`) followed immediately by ONE `<section class="loom-slide" data-loom-slide="N" data-slide="N" ...>...</section>`. No document wrapper, HUD, `<script>`, or prose.',
  "Follow the locked Deck DESIGN.md & shared CSS 100%: 1 focal point & <=2 zones, borderless charts & <=2 bordered boxes (prefer 0), <=2 hairlines, 0 inline pills, 12-col invisible grid (`64px–1216px`), 400–500 CJK display weight, >=35% whitespace, zero frosted glass/colored accent bars/ALL-CAPS English HUD eyebrows, >=200px bottom-right footer clearance.",
].join("\n");

/**
 * Runs Slides `2..N` in parallel (`CONCURRENCY = 6`) with per-slide non-blocking image awaiting
 * and selective standalone SVG pre-authoring (capped at <=2 ultra-complex slides per deck).
 */
export async function runParallelDeckSlidesAuthoring(
  input: RunParallelDeckSlidesInput,
): Promise<string> {
  const totalDeckSlides = input.slideOutline.slides.length;
  const existingSlideCount = extractTopLevelSlideSections(input.slide1ShellHtml).length;
  if (existingSlideCount <= 0 || existingSlideCount >= totalDeckSlides || input.signal?.aborted) {
    return input.slide1ShellHtml;
  }

  const sharedCss = extractSharedHeadStyleForBatch(input.slide1ShellHtml);
  const svgCraftDirective = loadSlidesSvgCraftDirective();
  const pendingSlotById = new Map(input.pendingImageSpecs.map((s) => [s.slot, s] as const));
  const styleAnchorForSlides = input.refImages.slice(0, 3);
  const dedicatedSvgSlides = selectDedicatedSvgSlideNumbers(
    input.slideOutline,
    input.deckStructureRefsBySlide,
  );

  // Schedule non-image slides FIRST so they start in 0ms while image slides settle concurrently!
  const nonImageSlides: number[] = [];
  const imageSlides: number[] = [];
  for (let num = existingSlideCount + 1; num <= totalDeckSlides; num += 1) {
    if (input.deckImagePromisesBySlide?.has(num)) {
      imageSlides.push(num);
    } else {
      nonImageSlides.push(num);
    }
  }
  const targetSlideNumbers = [...nonImageSlides, ...imageSlides];

  const parallelResults: Array<{ readonly slideNumber: number; readonly rawOutput: string }> = [];
  let completedCount = 0;
  // Anti-strobe single-spotlight preview scheduler: while up to 6 slides author concurrently,
  // stream live token growth for ONE focused slide at a time and flip cleanly to every newly
  // completed slide so the card shows real-time per-slide progress without flickering.
  let spotlightSlideNumber: number | null = null;
  let lastSpotlightSwitchAt = 0;
  let lastLivePushAt = 0;
  const activeStreamingSlides = new Set<number>();

  const runOneSlide = async (slideNumber: number): Promise<void> => {
    if (input.signal?.aborted) return;
    const slide = input.slideOutline.slides[slideNumber - 1];
    if (!slide) return;

    // Wait ONLY for THIS slide's own image (0ms for non-image slides or already-filled personal photos!)
    await awaitSlideImageReady(input.deckImagePromisesBySlide, slideNumber, input.signal);
    if (input.signal?.aborted) return;

    const structureRef = input.deckStructureRefsBySlide?.get(slideNumber);
    const structureRefImg = input.deckStructureRefImagesBySlide?.get(slideNumber);
    const structureBlueprint = input.deckStructureBlueprints?.get(slideNumber);
    const slotId = input.deckImageSlotBySlide?.get(slideNumber);
    const imageSlotSpec = slotId ? pendingSlotById.get(slotId) : undefined;
    const generatedSlideImg = input.deckGeneratedImagesBySlide?.get(slideNumber);
    const imageSurfaceReport = input.deckImageInspectionsBySlide?.get(slideNumber);
    const needsSvg = slideNeedsSvgCraft(slide, structureRef);

    const slideImages: AgentInputImage[] = [];
    const attachedImageLabels: string[] = [];
    let normalizedStructRefImg: AgentInputImage | undefined;
    if (input.allowVision) {
      if (generatedSlideImg) {
        slideImages.push(generatedSlideImg);
        attachedImageLabels.push("【本页实际生成的配图】观察其边缘、主体重心与明暗，按像素策略排版");
      }
      if (structureRefImg) {
        const normalized = await normalizeReferenceImageForModel(
          structureRefImg.data,
          structureRefImg.mimeType,
          1024,
        ).catch(() => null);
        if (normalized) {
          const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
          normalizedStructRefImg = {
            name: structureRefImg.name.replace(/\.(webp|gif)$/i, `.${ext}`),
            mimeType: normalized.mimeType,
            data: normalized.data,
          };
          slideImages.push(normalizedStructRefImg);
          attachedImageLabels.push(
            `【本页专属参考图】（${structureRef?.item.title ?? "单页构图"}）吸收其构图分割与图表细节，配色 100% 映射 Deck DESIGN.md`,
          );
        }
      }
      if (styleAnchorForSlides.length > 0) {
        const anchorIdx = slideNumber % styleAnchorForSlides.length;
        const anchorImg = styleAnchorForSlides[anchorIdx] ?? styleAnchorForSlides[0];
        if (anchorImg) {
          slideImages.push(anchorImg);
          attachedImageLabels.push(
            `【整套风格锚点 #${anchorIdx + 1}】保持全套统一视觉气场、色块张力与排印节奏`,
          );
        }
      }
    }

    // Selective standalone SVG pre-authoring ONLY for <=2 ultra-complex architecture/composite slides.
    let preAuthoredSvg: string | undefined;
    const shouldRunDedicatedSvgPass =
      dedicatedSvgSlides.has(slideNumber) &&
      Boolean(svgCraftDirective) &&
      (!process.env.VITEST || Boolean(input.enableDedicatedSvgInTests)) &&
      !input.signal?.aborted;
    if (shouldRunDedicatedSvgPass) {
      const svgRunId = `${input.genRunId}-s${slideNumber}-svg`;
      const isChart =
        slide.role === "metrics" ||
        slide.role === "trend" ||
        slide.archetype === "chart-focus" ||
        structureRef?.sourceKind === "dataviz";
      const targetViewBox =
        slide.archetype === "layered-stack" || slide.archetype === "timeline-rail"
          ? "0 0 1120 420"
          : "0 0 760 440";
      const refDescEn = (structureRef?.item as { descriptionEn?: string } | undefined)?.descriptionEn;
      const svgPrompt = [
        `【独立 SVG 矢量精工任务 · 第 ${slideNumber} 页】`,
        `目标属性：\`${isChart ? 'data-loom-chart="1"' : 'data-loom-diagram="1"'}\` | \`viewBox="${targetViewBox}"\` | \`<defs>\` ID 前缀：\`s${slideNumber}-\``,
        `标题：${slide.title} | 核心论点：${slide.coreMessage}`,
        slide.visualAnchor ? `视觉构想：${slide.visualAnchor}` : "",
        structureBlueprint ? `结构指引：${structureBlueprint}` : "",
        slide.items.length > 0
          ? `要点：\n${slide.items.map((it, idx) => `${idx + 1}. ${it.label}：${it.detail}`).join("\n")}`
          : "",
        input.designSystemMarkdown?.trim()
          ? `<deck-design-md>\n${input.designSystemMarkdown.trim().slice(0, 2600)}\n</deck-design-md>`
          : "",
        `<slides-svg-craft-directive>\n${svgCraftDirective}\n</slides-svg-craft-directive>`,
        structureRef
          ? `附带可视化参考（${structureRef.item.title}）：${refDescEn ?? structureRef.item.description ?? ""} — 还原细节几何，配色 100% 映射为 Deck DESIGN.md \`:root\`。`
          : "",
        "请直接输出唯一一段完整的 `<svg ...>...</svg>`（无围栏、无外边框矩形、无重复页标题、文字 ≥12px 且零重叠）。",
      ]
        .filter(Boolean)
        .join("\n\n");
      try {
        const effectiveSvgModel: AgentRunModel =
          input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
            ? { ...input.runModel, thinkingLevel: "low" }
            : input.runModel;
        const svgChunks: string[] = [];
        let svgDone: string | undefined;
        for await (const event of input.runtime.run(
          {
            botId: input.botId,
            threadId: svgRunId,
            runId: svgRunId,
            model: effectiveSvgModel,
            instructions: STANDALONE_SVG_INSTRUCTIONS,
            prompt: svgPrompt,
            ...(normalizedStructRefImg ? { currentTurnImages: [normalizedStructRefImg] } : {}),
            history: [],
            tools: [],
            allowSilentEmpty: false,
            usageOperationKind: "answer",
          },
          {
            operationId: svgRunId,
            traceId: input.traceId ?? svgRunId,
            spaceId: input.spaceId,
            userId: input.userId,
            botId: input.botId,
            runId: svgRunId,
            ...(input.signal ? { signal: input.signal } : {}),
          },
        )) {
          input.onActivity?.();
          if (event.type === "text" && event.text) svgChunks.push(event.text);
          else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
            svgDone = event.text;
          }
        }
        const rawSvg = svgChunks.join("").trim() || (svgDone ?? "").trim();
        const validated = extractValidStandaloneSlideSvg(rawSvg, slideNumber, slide.title);
        if (validated) preAuthoredSvg = validated;
      } catch (err) {
        getLogger().warn("loom_artifact.deck_dedicated_svg_fallback", {
          slideNumber,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const slidePrompt = buildSingleDeckSlidePrompt({
      slideNumber,
      totalSlides: totalDeckSlides,
      title: input.title,
      prompt: input.prompt,
      designSystemMarkdown: input.designSystemMarkdown,
      outline: input.slideOutline,
      slide,
      ...(structureBlueprint ? { structureBlueprint } : {}),
      ...(structureRef ? { structureRef } : {}),
      ...(imageSlotSpec ? { imageSlotSpec } : {}),
      ...(imageSurfaceReport ? { imageSurfaceReport } : {}),
      ...(attachedImageLabels.length > 0 ? { attachedImageLabels } : {}),
      sharedCss,
      needsSvgCraft: needsSvg,
      ...(needsSvg && svgCraftDirective ? { svgCraftDirective } : {}),
      ...(preAuthoredSvg ? { preAuthoredSvg } : {}),
    });

    const runSinglePass = async (imgs: readonly AgentInputImage[], suffix: string): Promise<string> => {
      const singleRunId = `${input.genRunId}-s${slideNumber}${suffix}`;
      const effectiveModel: AgentRunModel =
        input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
          ? { ...input.runModel, thinkingLevel: "low" }
          : input.runModel;
      const localChunks: string[] = [];
      let localAccumulated = "";
      let localDone: string | undefined;
      activeStreamingSlides.add(slideNumber);
      try {
        for await (const event of input.runtime.run(
          {
            botId: input.botId,
            threadId: singleRunId,
            runId: singleRunId,
            model: effectiveModel,
            instructions: SINGLE_SLIDE_SYSTEM_INSTRUCTIONS,
            prompt: slidePrompt,
            ...(imgs.length > 0 ? { currentTurnImages: [...imgs] } : {}),
            history: [],
            tools: [],
            allowSilentEmpty: false,
            usageOperationKind: "answer",
          },
          {
            operationId: singleRunId,
            traceId: input.traceId ?? singleRunId,
            spaceId: input.spaceId,
            userId: input.userId,
            botId: input.botId,
            runId: singleRunId,
            ...(input.signal ? { signal: input.signal } : {}),
          },
        )) {
          input.onActivity?.();
          if (event.type === "text" && event.text) {
            localChunks.push(event.text);
            localAccumulated += event.text;
            if (input.onPartialMerged && !input.signal?.aborted) {
              const now = Date.now();
              const canClaimSpotlight =
                spotlightSlideNumber === slideNumber ||
                spotlightSlideNumber === null ||
                (!activeStreamingSlides.has(spotlightSlideNumber) &&
                  now - lastSpotlightSwitchAt >= PARALLEL_SLIDE_SPOTLIGHT_DWELL_MS);
              if (canClaimSpotlight && now - lastLivePushAt >= PARALLEL_SLIDE_STREAM_THROTTLE_MS) {
                const liveHtml = composeInFlightSlidePreviewHtml(
                  input.slide1ShellHtml,
                  parallelResults,
                  { slideNumber, rawSoFar: localAccumulated },
                  totalDeckSlides,
                );
                if (liveHtml) {
                  if (spotlightSlideNumber !== slideNumber) {
                    spotlightSlideNumber = slideNumber;
                    lastSpotlightSwitchAt = now;
                  }
                  lastLivePushAt = now;
                  await input
                    .onPartialMerged(liveHtml, existingSlideCount + completedCount, totalDeckSlides, {
                      activeSlideNumber: slideNumber,
                      activeSlideTitle: slide.title,
                      isStreamingSlide: true,
                    })
                    .catch(() => undefined);
                }
              }
            }
          } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
            localDone = event.text;
          }
        }
      } finally {
        activeStreamingSlides.delete(slideNumber);
      }
      return localChunks.join("").trim() || (localDone ?? "").trim();
    };

    let succeededThisSlide = false;
    try {
      let out = await runSinglePass(slideImages, "");
      let secs = extractTopLevelSlideSections(stripMarkdownFencesForSlideFragment(out));
      if (secs.length === 0 && slideImages.length > 0 && !input.signal?.aborted) {
        out = await runSinglePass([], "-textfallback");
        secs = extractTopLevelSlideSections(stripMarkdownFencesForSlideFragment(out));
      }
      if (secs.length > 0) {
        parallelResults.push({ slideNumber, rawOutput: out });
        succeededThisSlide = true;
        input.onSlideRawOutput?.(out);
      }
    } catch (err) {
      getLogger().warn("loom_artifact.deck_single_slide_failed", {
        slideNumber,
        totalDeckSlides,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      completedCount += 1;
      if (input.onPartialMerged && parallelResults.length > 0) {
        const partial = mergeParallelDeckSlidesHtml(input.slide1ShellHtml, parallelResults);
        const targetSlide = succeededThisSlide
          ? slideNumber
          : parallelResults[parallelResults.length - 1]!.slideNumber;
        const now = Date.now();
        spotlightSlideNumber = targetSlide;
        lastSpotlightSwitchAt = now;
        lastLivePushAt = now;
        const previewWithActiveSlide = activateSlideInStreamingPreviewHtml(
          partial.html,
          targetSlide,
          totalDeckSlides,
        ).html;
        await input.onPartialMerged(
          previewWithActiveSlide,
          existingSlideCount + completedCount,
          totalDeckSlides,
          {
            activeSlideNumber: targetSlide,
            activeSlideTitle: input.slideOutline.slides[targetSlide - 1]?.title,
            isStreamingSlide: false,
          },
        );
      }
    }
  };

  let cursor = 0;
  const workerCount = Math.min(DECK_PARALLEL_CONCURRENCY, targetSlideNumbers.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < targetSlideNumbers.length && !input.signal?.aborted) {
        const nextSlide = targetSlideNumbers[cursor];
        cursor += 1;
        if (nextSlide !== undefined) {
          await runOneSlide(nextSlide);
        }
      }
    }),
  );

  if (parallelResults.length === 0) return input.slide1ShellHtml;
  const merged = mergeParallelDeckSlidesHtml(input.slide1ShellHtml, parallelResults);
  if (merged.addedSlides > 0) {
    getLogger().info("loom_artifact.deck_parallel_slides_merged", {
      shellSlides: existingSlideCount,
      addedSlides: merged.addedSlides,
      totalSlides: merged.totalSlides,
    });
    return merged.html;
  }
  return input.slide1ShellHtml;
}
