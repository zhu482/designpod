import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
} from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord, LoomJsonValue } from "@designpod/canvas-contracts/ipc";
import { isLoomMediaProviderReady } from "@designpod/canvas-contracts/ipc";
import { abortableDelay } from "@designpod/core";
import { getLogger } from "@designpod/logging";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import { applyQueuedOp } from "@designpod/studio-engine/canvas-store";
import { summarizeAsset } from "@designpod/studio-engine/design-system";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import type { ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type {
  DeckReadingMode,
  HydratedInspirationReference,
  LoomImageSafeZone,
  LoomImageTreatment,
  LoomMediaCapabilities,
  LoomMediaTierPreference,
  LoomVideoSlotSpec,
  WebDesignReferenceResolution,
  WebpageTrack,
} from "@designpod/studio-engine/web-design";
import {
  buildAppGeneratorInstructions,
  buildArtDirectedImagePrompt,
  buildEmergencyGoldenSkeletonHtml,
  buildSlidesGeneratorInstructions,
  buildV4DesignSystemShortlist,
  buildWebpageGeneratorInstructions,
  formatHydratedReferencePromptBlock,
  inferDeckReadingMode,
  injectAdaptiveDeckMotionIntoHtml,
  loadOptionalWebCraftAddons,
  loadSlidesSvgCraftDirective,
  postProcessGeneratedWebpageHtml,
  resolveMotionRecipe,
  retrieveWebDesignReference,
  selectDeckMotionProfile,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import sharp from "sharp";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import { createIdleWatchdog } from "../../../models/model-oneshot.js";
import type { DesignSystemMediaDna } from "./brand-media-director.js";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import { buildDeckImageSlotProtocol, buildDeckPromptHeader } from "./deck-prompt.js";
import type { GeneratedImageSurfaceReport } from "./image-surface-probe.js";
import {
  formatImageSurfaceDirective,
  inspectGeneratedImageSurface,
} from "./image-surface-probe.js";
import type { ComplexSlideStructureRef } from "./presentation-pipeline.js";
import type { SlideOutline, SlideOutlineSlide } from "./slide-outline.js";
import { formatSlideOutlineBlock } from "./slide-outline.js";
import {
  composeMediaReferencePaths,
  extractDeclaredImageSlotsFromHtml,
  finalizeDeclaredImageSlotsInHtml,
  stageStyleReferenceImageForMedia,
  stampStreamingImageSlotIds,
} from "./streaming-image-slots.js";

export type LoomArtifactFormat = "webpage" | "presentation" | "document";

export {
  computeMoodboardGroupGeometry,
  computeUpstreamProcessLayout,
  inspectTargetUpstreamProcessState,
  PROCESS_ARTIFACT_SURFACING_CHARTER,
  type ProcessArtifactRole,
  type ProcessMilestonePayload,
  type SyncProcessMilestoneResult,
  sanitizeProcessMilestoneRoles,
  sha256ProcessFingerprint,
  stampTargetLastGeneratedInputsHash,
  stripAppendedCanvasAttachmentBlocks,
  syncProcessMilestoneOnCanvas,
  type TargetUpstreamProcessState,
} from "./canvas-process-artifacts.js";
export {
  buildFallbackDeckDesignMarkdown,
  classifyComplexStructureSlide,
  inferDeckAestheticAndTone,
  type PreparePresentationDeckInput,
  type PresentationPipelineResult,
  preparePresentationDeckContext,
} from "./presentation-pipeline.js";
export {
  formatDeckBlueprintMarkdown,
  formatSlideOutlineBlock,
  parseDeckBlueprintMarkdown,
  planSlideOutline,
  type SlideOutline,
} from "./slide-outline.js";

import type { WebpageHeroImageSlot } from "./webpage-process-planner.js";

export { resolveDesignSystemFromCanvasState } from "../run-tools-loom-canvas-query.js";
export {
  formatWebpageBlueprintMarkdown,
  formatWebpageBlueprintPromptBlock,
  type OrchestrateWebpageProcessInput,
  type OrchestrateWebpageProcessResult,
  orchestrateWebpageProcessMilestones,
  type PlanWebpageProcessInput,
  planWebpageProcessMilestones,
  shouldSkipWebpageProcessPlanner,
  type WebpageHeroImageSlot,
  type WebpageProcessPlanResult,
} from "./webpage-process-planner.js";

export interface ArtifactImageSpec {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly role?: "subject" | "atmosphere";
  readonly treatment?: LoomImageTreatment;
  readonly cutout?: boolean;
  readonly nativeTransparent?: boolean;
  readonly bgHex?: string;
  readonly safeZone?: LoomImageSafeZone;
}

export interface GeneratedArtifactImageRef {
  readonly slot: string;
  readonly prompt: string;
  readonly url: string;
  readonly path: string;
}

export const EXISTING_SOURCE_MAX_CHARS = 60_000;
export const STREAM_PREVIEW_THROTTLE_MS = 320;
const STREAM_PREVIEW_MIN_BODY_CHARS = 80;

export const HTML_GENERATOR_INSTRUCTIONS = [
  "You are a dedicated high-speed, text-only HTML5 visual design & presentation generator for Loom Canvas with NO tools.",
  "Output ONLY one complete, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>.",
  'STREAMING RENDER ORDER (MANDATORY): emit `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>...</title><style>...</style></head><body>` FIRST (putting ALL CSS inside `<head><style>` BEFORE `<body>`), then emit `<header>` and each semantic `<section>` strictly top-to-bottom in visual reading order, and put any inline `<script>` ONLY at the very end right before `</body>`.',
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER include markdown prose or explanations outside the HTML.",
  'STRICT SVG RULE: NEVER hand-draw large decorative/illustration/device/portrait/scene inline `<svg>` (>120px or ≥8 primitives). Use `<i data-loom-icon="lucide:...">` for UI icons (≤48px), keep minimal geometric brand marks to ≤6 primitives, and use real `<img data-loom-image-prompt="..." ... />` slots for hero/feature visuals.',
  "Craft rules: clear typographic hierarchy, crisp contrast, generous spacing, cohesive light or dark surface palette, responsive layout, zero broken external links or fake local file paths, zero placeholder TODO/Lorem ipsum text.",
].join("\n");

export const DOCUMENT_GENERATOR_INSTRUCTIONS = [
  "You are a dedicated high-speed, text-only writer & structured document generator for Loom Canvas with NO tools.",
  "Output ONLY the finished Markdown document/story itself (starting with a concise `# 标题` heading when appropriate).",
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER wrap the whole output in a code fence, NEVER add meta commentary like 'Here is your story:'.",
].join("\n");

export function encodeWorkspaceFileUrl(agentId: string, relPath: string): string {
  const cleanPath = relPath.replace(/^\/+/, "");
  const encodedPath = cleanPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wrapHtmlFragment(fragment: string): string {
  const trimmed = fragment.trim();
  if (/^<body[\s>]/i.test(trimmed)) {
    return [
      "<!DOCTYPE html>",
      '<html lang="zh-CN">',
      "<head>",
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      "</head>",
      trimmed,
      "</html>",
    ].join("\n");
  }
  return [
    "<!DOCTYPE html>",
    '<html lang="zh-CN">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    "</head>",
    "<body>",
    trimmed,
    "</body>",
    "</html>",
  ].join("\n");
}

function sliceFullDocument(text: string): string | null {
  const startMatch = /<!doctype\s+html\b|<html(?:\s[^>]*)?>/i.exec(text);
  if (!startMatch) return null;
  const startIdx = startMatch.index;
  const closeMatch = /<\/html>/i.exec(text.slice(startIdx));
  if (closeMatch) {
    return text.slice(startIdx, startIdx + closeMatch.index + closeMatch[0].length).trim();
  }
  const tail = text.slice(startIdx).trim();
  if (/<(body|head|div|section|main|style)[\s>]/i.test(tail)) {
    return `${tail}\n</html>`;
  }
  return null;
}

/**
 * Extracts a standalone HTML5 document from raw model output (raw HTML, markdown fenced blocks,
 * prose-wrapped HTML, or body-level markup fragments). Returns null when no HTML is present.
 */
export function extractGeneratedArtifactHtml(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fencedBlocks: string[] = [];
  const fenceRegex = /```(?:[a-z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenceRegex)) {
    const inner = match[1]?.trim();
    if (inner) fencedBlocks.push(inner);
  }

  for (const block of fencedBlocks) {
    const doc = sliceFullDocument(block);
    if (doc) return doc;
  }
  for (const block of fencedBlocks) {
    if (/<(body|div|section|main|header|article|style)[\s>]/i.test(block)) {
      return wrapHtmlFragment(block);
    }
  }

  const rawDoc = sliceFullDocument(trimmed);
  if (rawDoc) return rawDoc;

  const hasFragmentStart = /<(body|div|section|main|header|article)[\s>]/i.test(trimmed);
  const hasFragmentEnd = /<\/(body|div|section|main|header|article)>/i.test(trimmed);
  if (hasFragmentStart && hasFragmentEnd) {
    return wrapHtmlFragment(trimmed);
  }

  return null;
}

/**
 * Extracts clean Markdown/prose body for document/story generation (unwrapping outer code fences if any).
 */
export function extractGeneratedDocumentMarkdown(raw: string): string | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;
  const wrappedFence = trimmed.match(
    /^```(?:markdown|md|text|txt)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i,
  );
  if (wrappedFence?.[1]) {
    trimmed = wrappedFence[1].trim();
  }
  return trimmed.length > 0 ? trimmed : null;
}

const DECK_BATCH_SHARED_CSS_MAX_CHARS = 14_000;
const DECK_BATCH_MIN_SLIDES = 6;
const DECK_PARALLEL_MIN_SLIDES = 4;
const DECK_PARALLEL_CONCURRENCY = 4;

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

/**
 * Decides whether a single slide should receive the high-craft inline SVG handbook
 * (`slides-svg-craft.md`) and bespoke `<svg data-loom-chart/diagram>` focus.
 */
export function slideNeedsSvgCraft(
  slide: SlideOutlineSlide,
  structureRefOrFlag: boolean | ComplexSlideStructureRef | undefined = false,
): boolean {
  if (slide.role === "cover" || slide.role === "closing" || slide.role === "image") {
    return false;
  }
  // Image-led slides (editorial photography, artifacts, scenes) belong in the image lane —
  // never force them into hand-drawn SVG just because they have a layout reference image!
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

const STANDALONE_SVG_INSTRUCTIONS = [
  "You are a Principal Editorial Data-Visualization & Vector Architecture Illustrator (Pentagram / The Economist / Apple Keynote / Linear). You have NO tools.",
  "Your ONLY job is to output ONE single, publication-grade, BORDERLESS, self-contained inline `<svg ...>...</svg>` element matching the exact `Deck DESIGN.md` `:root` palette and slide thesis.",
  "HARD RULES:",
  "1. Output ONLY raw `<svg ...>...</svg>` — zero markdown fences, zero `<html>`, zero prose explanation.",
  '2. Include `data-loom-chart="1"` (for numeric data/trend/comparison charts) OR `data-loom-diagram="1"` (for clean 2D architecture/tree/swimlane/timeline/3-layer stack diagrams), plus exact `viewBox="0 0 W H"`.',
  "3. Prefix EVERY `<defs>` ID (`linearGradient`, `radialGradient`, `pattern`, `marker`, `clipPath`, `filter`) with the required `sN-` prefix.",
  "4. BORDERLESS TRANSPARENT CANVAS + HIGH-FIDELITY CHART CRAFT: NEVER draw an outer card border/frame `<rect>` around the whole SVG chart — let the pure data geometry float directly on the slide surface like *The Economist* / Apple Keynote! When a dataviz/diagram reference image is attached, FAITHFULLY REPRODUCE its chart craft details (segmented arc ticks, capsule-rounded bars, soft area `<linearGradient>` fills, subtle tick-mark scales, diagonal-hatch benchmark bands, active focal ring + crisp direct value labels) while stripping any outer dashboard widget border/box and mapping 100% of colors into `Deck DESIGN.md`'s `:root` tokens.",
  "5. NEVER hand-draw geographic maps, territory outlines, building ruins, portraits, or cartoon doodles. Prefer RAZOR-SHARP, SPACIOUS 2D architectural hierarchy / swimlane / bar / dumbbell / proportional-axis diagrams. Reserve 30° isometric ONLY for simple 3-tier vertical stacks with NO branching children.",
  "6. Keep all text `>= 12px`, inside a `24px` safe inset from all 4 viewBox edges, with generous padding inside every box so ZERO text touches borders or overlaps any other text. On-line labels MUST sit over an opaque background `<rect>` matching the slide canvas so lines never strike through text.",
  "7. NEVER draw a slide title, kicker, or subtitle header block inside the `<svg>` — the outer HTML slide already renders the page title & subtitle! Start the diagram visual cleanly at `y = 20..36` and fill 84–92% of the viewBox cleanly.",
  "8. For timelines with unevenly clustered dates (e.g. 230, 228, 227, 225, 222, 221), ALWAYS use evenly spaced horizontal ordinal node slots (>= 140px apart) with alternating ABOVE/BELOW stems so zero labels ever collide or overlap.",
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
  // Strip hardcoded pixel width/height on the root <svg> so it always scales cleanly to fill its container.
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

function buildImageTreatmentCssGuidance(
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
      ? "纯浅底孤品图，外层无边框，给 `<img>` 加 `mix-blend-mode: multiply; mask-image: radial-gradient(ellipse 90% 90% at 50% 50%, #000 72%, transparent 100%);` 让浅底 100% 无缝融进纸面，绝不出现硬切方边"
      : "纯深底孤品图，外层无边框，给 `<img>` 加 `mix-blend-mode: lighten; mask-image: radial-gradient(ellipse 88% 88% at 50% 50%, #000 66%, transparent 100%);` 让深底无缝融进黑曜石画布，绝不出现硬切方边";
  switch (treatment) {
    case "cutout":
      return `形态【去框悬浮孤品 cutout】：**严禁**给外层套 \`border:1px solid\` 矩形框或独立实色底框（\`background:transparent; border:none;\`），图片写 \`width:100%;height:100%;object-fit:contain;\` 并应用：${opaqueBlendCue}。`;
    case "layered-depth":
      return `形态【前后分层叠压 layered-depth】：搭建 3 层杂志景深——①底景层（\`z-index:1\` 微弱光晕或建筑标尺网）；②文字夹层（\`z-index:2\` 超大字号展示标题）；③前景主体（\`z-index:3; pointer-events:none; background:transparent; border:none;\` 配 \`object-fit:contain;\` 与：${opaqueBlendCue}），让主体自然破框又保证文字层 100% 可单击编辑！`;
    case "seamless-bleed":
      return `形态【同底融边出血 seamless-bleed】：**严禁画矩形 \`border\` 外框**！让图像无框铺满半幅或整幅视觉区，并用平滑羽化遮罩（如 \`mask-image: linear-gradient(90deg, transparent 0%, #000 32%, #000 100%); -webkit-mask-image: ...\` 或径向羽化）让边缘无痕融进底色 \`${ground}\`（暗底可酌情配 \`mix-blend-mode: lighten\`，浅底可配 \`mix-blend-mode: multiply\`）。`;
    case "editorial-shape":
      return `形态【建筑感非矩形画幅 editorial-shape】：告别死板 1px 矩形邮票框！使用拱门（\`border-radius: 999px 999px 0 0\`）、45° 建筑切角（\`clip-path: polygon(0 0, 100% 0, 100% calc(100% - 40px), calc(100% - 40px) 100%, 0 100%)\`）、胶囊或贴死右侧/底部的无框纯出血画幅。`;
    case "illustrated-plate":
      return `形态【版画/地图图版 illustrated-plate】：这是一张同底色极简版画/历史地图/建筑遗址图版（画内无文字）。**严禁画矩形边框**，用柔滑边缘羽化（\`mask-image: radial-gradient(ellipse 84% 84% at 50% 50%, #000 58%, transparent 100%)\`）融进 \`${ground}\`，说明文字与地名/部位条目放在图外侧结构化排版（严禁在图上盲贴 \`position: absolute\` 覆盖文字）！`;
    default:
      return `形态【编辑级无框构图】：避免千篇一律的 1px 矩形框，优先用边缘羽化融底、贴边纯出血或建筑感裁切。`;
  }
}

/**
 * Extracts the `<head>` `<style>` blocks from Batch 1 HTML so Batch 2 inherits the exact
 * `:root` tokens, typography scale, spacing variables, and shared layout classes.
 */
export function extractSharedHeadStyleForBatch(batch1Html: string): string {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(batch1Html);
  const scope = headMatch?.[1] ?? batch1Html;
  const styles: string[] = [];
  for (const match of scope.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
    const attrs = match[1] ?? "";
    if (/data-loom-runtime/i.test(attrs)) continue;
    const css = (match[2] ?? "").trim();
    if (css) styles.push(css);
  }
  const joined = styles.join("\n\n").trim();
  if (joined.length <= DECK_BATCH_SHARED_CSS_MAX_CHARS) return joined;
  return `${joined.slice(0, DECK_BATCH_SHARED_CSS_MAX_CHARS)}\n/* ...truncated for batch 2 context... */`;
}

/**
 * Extracts top-level slide `<section>` elements using balanced tag depth tracking so nested
 * `<section>` elements inside a slide never truncate or corrupt extraction.
 */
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

function stripMarkdownFencesForBatchFragment(raw: string): string {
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

function extractSlideNumberFromOpenTag(sectionHtml: string): number | undefined {
  const openTag = /^<section\b[^>]*>/i.exec(sectionHtml)?.[0] ?? "";
  const match = /\bdata-(?:loom-)?slide\s*=\s*["']?(\d+)["']?/i.exec(openTag);
  if (!match?.[1]) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function sanitizeBatch2SlideSection(sectionHtml: string, fallbackSlideNumber: number): string {
  const openTagMatch = /^<section\b([^>]*)>/i.exec(sectionHtml);
  if (!openTagMatch) return sectionHtml;
  const originalOpenTag = openTagMatch[0];
  let attrs = openTagMatch[1] ?? "";

  // Strip `is-active` so only Slide 1 starts active.
  if (/\bclass\s*=\s*["'][^"']*["']/i.test(attrs)) {
    attrs = attrs.replace(
      /\bclass\s*=\s*(["'])([^"']*)\1/i,
      (_full, quote: string, cls: string) => {
        const tokens = cls.split(/\s+/).filter((t) => Boolean(t) && t !== "is-active");
        if (!tokens.includes("loom-slide")) {
          tokens.unshift("loom-slide");
        }
        return `class=${quote}${tokens.join(" ")}${quote}`;
      },
    );
  } else {
    attrs = ` class="loom-slide"${attrs}`;
  }

  if (!/\bdata-loom-slide\s*=/i.test(attrs)) {
    attrs = `${attrs} data-loom-slide="${fallbackSlideNumber}"`;
  }
  if (!/\bdata-slide\s*=/i.test(attrs)) {
    attrs = `${attrs} data-slide="${fallbackSlideNumber}"`;
  }

  const nextOpenTag = `<section${attrs}>`;
  return `${nextOpenTag}${sectionHtml.slice(originalOpenTag.length)}`;
}

/**
 * Deterministically stitches Batch 2's `<section class="loom-slide">` blocks (and optional
 * slide-specific `<style data-loom-batch="2">`) into Batch 1's complete HTML5 shell.
 */
export function mergeDeckBatchHtml(
  batch1Html: string,
  batch2Raw: string,
  expectedStartSlide: number,
): { readonly html: string; readonly addedSlides: number; readonly totalSlides: number } {
  const cleanedBatch2 = stripMarkdownFencesForBatchFragment(batch2Raw);
  const existingSlides = extractTopLevelSlideSections(batch1Html);
  const existingSlideNumbers = new Set<number>();
  for (const sec of existingSlides) {
    const num = extractSlideNumberFromOpenTag(sec);
    if (typeof num === "number") existingSlideNumbers.add(num);
  }

  const rawBatch2Slides = extractTopLevelSlideSections(cleanedBatch2);
  const dedupedBatch2Slides: string[] = [];
  let nextNum = Math.max(expectedStartSlide, existingSlides.length + 1);
  for (const rawSec of rawBatch2Slides) {
    const explicitNum = extractSlideNumberFromOpenTag(rawSec);
    if (typeof explicitNum === "number" && existingSlideNumbers.has(explicitNum)) {
      continue;
    }
    const assignedNum = explicitNum ?? nextNum;
    existingSlideNumbers.add(assignedNum);
    nextNum = Math.max(nextNum + 1, assignedNum + 1);
    dedupedBatch2Slides.push(sanitizeBatch2SlideSection(rawSec, assignedNum));
  }

  if (dedupedBatch2Slides.length === 0) {
    return {
      html: batch1Html,
      addedSlides: 0,
      totalSlides: existingSlides.length,
    };
  }

  // Extract optional Batch 2 CSS. Prefer explicit `data-loom-batch="2"`, and if the model
  // emitted plain `<style>` (even inside an accidental full HTML wrapper), still preserve all
  // non-boilerplate slide styles so Batch 2 classes (e.g. `.b2-*`) are never dropped.
  const batch1SharedNormalized = extractSharedHeadStyleForBatch(batch1Html)
    .replace(/\s+/g, " ")
    .trim();
  const explicitBatch2Styles: string[] = [];
  const fallbackBatch2Styles: string[] = [];
  for (const match of cleanedBatch2.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
    const attrs = match[1] ?? "";
    if (/data-loom-(?:runtime|webfont-bundle)/i.test(attrs)) continue;
    const css = (match[2] ?? "").trim();
    if (!css) continue;
    if (/data-loom-batch\s*=\s*["']?2["']?/i.test(attrs)) {
      explicitBatch2Styles.push(css);
    } else if (css.replace(/\s+/g, " ").trim() !== batch1SharedNormalized) {
      fallbackBatch2Styles.push(css);
    }
  }
  const batch2Styles =
    explicitBatch2Styles.length > 0 ? explicitBatch2Styles : fallbackBatch2Styles;

  let merged = batch1Html;
  if (batch2Styles.length > 0) {
    const injectedStyle = `<style data-loom-batch="2">\n${batch2Styles.join("\n\n")}\n</style>`;
    if (/<\/head>/i.test(merged)) {
      merged = merged.replace(/<\/head>/i, `${injectedStyle}\n</head>`);
    } else {
      merged = `${injectedStyle}\n${merged}`;
    }
  }

  const slidePayload = `\n${dedupedBatch2Slides.join("\n\n")}\n`;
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

  const totalSlides = existingSlides.length + dedupedBatch2Slides.length;
  // Refresh static HUD counter like `1 / 4` -> `1 / 8` if Batch 1 emitted its partial count.
  if (existingSlides.length > 0 && existingSlides.length !== totalSlides) {
    merged = merged.replace(
      new RegExp(`(>\\s*1\\s*/\\s*)${existingSlides.length}(\\s*<)`, "g"),
      `$1${totalSlides}$2`,
    );
  }

  return {
    html: merged,
    addedSlides: dedupedBatch2Slides.length,
    totalSlides,
  };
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
    const cleaned = stripMarkdownFencesForBatchFragment(entry.rawOutput);
    const sections = extractTopLevelSlideSections(cleaned);
    const picked =
      sections.find((s) => extractSlideNumberFromOpenTag(s) === entry.slideNumber) ?? sections[0];
    if (!picked) continue;
    if (existingSlideNumbers.has(entry.slideNumber)) continue;
    existingSlideNumbers.add(entry.slideNumber);
    slidesToAppend.push(sanitizeBatch2SlideSection(picked, entry.slideNumber));

    for (const match of cleaned.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
      const attrs = match[1] ?? "";
      if (/data-loom-(?:runtime|webfont-bundle)/i.test(attrs)) continue;
      const css = (match[2] ?? "").trim();
      if (!css || css.replace(/\s+/g, " ").trim() === sharedNormalized) continue;
      stylesToInject.push(`<style data-loom-slide-css="${entry.slideNumber}">\n${css}\n</style>`);
    }
  }

  if (slidesToAppend.length === 0) {
    return {
      html: slide1ShellHtml,
      addedSlides: 0,
      totalSlides: existingSlides.length,
    };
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

  return {
    html: merged,
    addedSlides: slidesToAppend.length,
    totalSlides,
  };
}

function buildDeckSlide1Prompt(basePrompt: string, totalSlides: number): string {
  return [
    basePrompt,
    "",
    "<deck-per-slide-shell-instruction>",
    `【单页并发精工模式 · 第 1 页封面 + 整套共享外壳（共 ${totalSlides} 页）】`,
    `- 为了让每一页都享有完整注意力并达到杂志画册 / 顶级发布会级精工水准，整套 ${totalSlides} 页采用「第 1 页建外壳 + 第 2–${totalSlides} 页并发单页精雕」模式。`,
    `- 你本次**只生成第 1 页（封面）**与完整 HTML5 外壳（含完整 \`<head><style>\` 共享 \`:root\` 色彩变量、字号阶梯、页脚带与基础网格 + \`<main class="loom-deck-stage">\` 内仅放第 1 页 \`<section class="loom-slide is-active" data-loom-slide="1" data-slide="1" ...>\` + 播放器 HUD 与导航 \`<script>\`）。`,
    `- 播放器 HUD 初始页码请写 \`1 / ${totalSlides}\`（第 2–${totalSlides} 页将立即并发精雕并自动拼入 \`<main>\`，导航脚本必须通过 \`document.querySelectorAll('.loom-slide')\` 动态读取总页数）。`,
    `- **封面防空壳铁律**：如果参考图靠多件小实物填满 6 栏目录，而本页只有 1 张主配图或纯排版，**严禁硬画 6 道空竖栏**；请用高张力不对称排版、大字号衬线/黑体对比、精致 1px 标尺线和真实配图/核心视觉锚点把封面做实，零截断、零空洞。`,
    `- **严禁在本轮输出第 2–${totalSlides} 页**；把 100% 精力聚焦在做出无可挑剔的共享 CSS 与第 1 页封面！`,
    "</deck-per-slide-shell-instruction>",
  ].join("\n");
}

function buildRhythmDensityContract(slide: SlideOutlineSlide): string {
  const universalAntiClutter = [
    "- **全页绝对铁律（重点清晰 + 零多余框线 + 隐形 12 列栅格 + 就近原则）**：",
    "  1. **一页只留 1 个视觉主角（最多 2 个区）**：全页绝不拆成 3 个互相打架的面板！主视觉（60%–68%）+ 极净无框排印区（28%–36%），3 秒内一眼看懂重点。",
    "  2. **彻底戒掉多余外框、分割线与胶囊标签**：**绝不**给图表/SVG 套外边框盒子（图表直接落在画布底面上）；**严禁**框套框（nested boxes = 0）；全页可见全边框矩形盒子严格 **0–2 个（首选 0 个）**；全页装饰分割线严格 **≤ 2 条**（绝不在页眉下、页脚上、每条要点间到处画细线！）；**严禁**在正文里插行内圆角胶囊标签（pill badges = 0）。",
    "  3. **隐形 12 列栅格 + 3:1 亲密性**：不用框线而是用**对齐与留白**建立高级秩序——所有文字与图表左缘/右缘隐形卡准 `64px–1216px` 12 列基线；同一语义组内紧贴（`4–10px`，如大数字紧贴 1 行解释），同级要点间 `24–32px`，标题区与主体间 `40–52px`；并列列/卡片必须**顶底齐平（`align-items: stretch`）**，禁止随机高低错位。",
  ].join("\n");

  if (slide.rhythm === "breathing" || slide.role === "cover" || slide.role === "statement") {
    return [
      '<slide-rhythm-and-grid-contract mode="breathing">',
      "- **本页节奏档位：【简 · 呼吸震撼页】**（留白 50%–65%，总字数 ≤ 55 字，全边框盒子 = 0，分割线 ≤ 1）：只打 1 个绝对视觉主角（巨型数字 / 满幅或悬浮主图 / 一句核心主张），零多余说明与副栏，给观众喘息空间。",
      universalAntiClutter,
      "</slide-rhythm-and-grid-contract>",
    ].join("\n");
  }
  if (slide.rhythm === "anchor" || slide.role === "image" || slide.role === "case") {
    return [
      '<slide-rhythm-and-grid-contract mode="anchor">',
      "- **本页节奏档位：【中 · 视觉锚点页】**（留白 40%–50%，总字数 ≤ 95 字，全边框盒子 = 0）：1 张高质感大片/抠图（占 50%–60%）+ 1 列纯粹无框齐整文字（大标题 + 最多 3 条紧致要点，每条仅 `短词 + 1 句 ≤16 字`，靠留白分组不画框线）。",
      universalAntiClutter,
      "</slide-rhythm-and-grid-contract>",
    ].join("\n");
  }
  return [
    '<slide-rhythm-and-grid-contract mode="dense">',
    "- **本页节奏档位：【繁在图、简在框 · 精工可视化/解析页】**（留白 35%–45%，正文总字数 ≤ 145 字，全边框盒子 0–2 个）：",
    "  - **把「繁与美」全部倾注到唯一主角可视化图表/架构图上**（高精工无框 SVG 直接落底，细节考究、刻度与直接标注清晰），**外层文字极度克制**：仅保留「左对齐主标题 + 1 句核心洞察（不再右上角塞第二套导语/统计口径小字！）+ 2–3 条无框短要点（每条 `核心数字/词 + 1 句 ≤16 字因果`，不加底栏小标签、不套卡片框、不画行间分割线）」。",
    universalAntiClutter,
    "</slide-rhythm-and-grid-contract>",
  ].join("\n");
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
      : "  （本页以强视觉主角与核心结论驱动，无需罗列多余要点）";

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
        `- 本页实际生成的配图已附在输入图里（\`slot="${input.imageSlotSpec.slot}"\`），请**直接看附带的真实生成图**来定排版与呈现方式！`,
        `- ${treatmentGuidance}`,
        `- 请在对应视觉区域写 \`<img data-loom-img-slot="${input.imageSlotSpec.slot}" alt="${input.imageSlotSpec.prompt.slice(0, 60)}" style="width:100%;height:100%;object-fit:${imgObjectFit};display:block;" />\`，不要再重复声明 \`data-loom-image-prompt\`。`,
        "- **三条视觉硬底线**：① 该 `data-loom-img-slot` 本页只能出现 **1 次**，严禁重复贴图；② **严禁**用 `position: absolute` 往照片/版画上面盲贴地名或器物指向标签（说明文字放图外侧结构化排版）；③ 图片容器严禁盖住底栏 28px 页脚与页码（`bottom: 24px` 留净或让页脚 `z-index: 20` 清晰可读）！",
        "</slide-image-slot>",
      ].join("\n")
    : input.slide.image?.trim()
      ? [
          "<slide-image-slot>",
          `- 本页配图需求（形态=${activeTreatment ?? "seamless-bleed"}）：${input.slide.image.trim()}`,
          `- ${treatmentGuidance}`,
          `- 请写为 \`<img data-loom-image-prompt="..." data-loom-treatment="${activeTreatment ?? "seamless-bleed"}"${activeTreatment === "cutout" || activeTreatment === "layered-depth" ? ' data-loom-cutout="true"' : ""} data-loom-aspect="${input.slide.role === "cover" ? "16:9" : "4:3"}" alt="..." style="width:100%;height:100%;object-fit:${imgObjectFit};display:block;" />\`（本页仅声明 1 个槽位，严禁在图上盲贴绝对定位标签，严禁盖住页脚）。`,
          "</slide-image-slot>",
        ].join("\n")
      : "";

  const preAuthoredSvgBlock = input.preAuthoredSvg
    ? [
        "<pre-authored-slide-svg>",
        "以下为独立 SVG 矢量精工通道已为本页专门绘制完成的出版级 `<svg>`，请**原样完整嵌入**本页主视觉区域（可用容器控制尺寸 `width:100%;height:100%`，不要重写或删简其中的 `<defs>` 与图形细节），同时在真实 HTML 文本层保留清晰标题、核心结论与页脚：",
        input.preAuthoredSvg,
        "</pre-authored-slide-svg>",
      ].join("\n")
    : "";

  const refLine = input.structureRef
    ? [
        "<slide-structure-reference>",
        `- 本页专属参考图（${input.structureRef.sourceKind === "dataviz" ? `数据可视化库 · ${input.structureRef.item.category ?? "精选图表"}` : `单页构图库 · ${input.structureRef.item.category ?? "精选"}`}）：「${input.structureRef.item.title}」— ${input.structureRef.item.description ?? ""}`,
        input.structureRef.item.descriptionEn
          ? `- **参考图视觉工艺拆解**：${input.structureRef.item.descriptionEn}`
          : "",
        "- **高保真还原参考图视觉质感 + 100% 映射本套色盘**：参考图已附在输入中，请**切实还原它的构图切割比例、图表视觉丰富度（精细刻度尺、分段圆弧/胶囊柱条、微梯度面积填充、高光焦点圈、数据引线注释、清晰图例节奏）与版面张力**，同时将所有色彩 100% 映射到本套 `Deck DESIGN.md` 的 `:root` 色盘（保留细腻明度层次），严禁抄原图文字/品牌，严禁退化成光秃秃的简陋线条或千篇一律的卡片墙！",
        "</slide-structure-reference>",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const rhythmGridContract = buildRhythmDensityContract(input.slide);

  const attachedImageManifest =
    input.attachedImageLabels && input.attachedImageLabels.length > 0
      ? [
          "<attached-visual-inputs>",
          "本次附带的输入图片顺序与用途（请按顺序对照看图，切勿混淆）：",
          ...input.attachedImageLabels.map((lbl, idx) => `${idx + 1}. ${lbl}`),
          "</attached-visual-inputs>",
        ].join("\n")
      : "";

  return [
    `【单页精工任务 · 第 ${n} 页 / 共 ${input.totalSlides} 页】`,
    `整套主题：${input.title}`,
    `原始需求：${input.prompt.slice(0, 600)}`,
    `故事线脉络：${input.outline.storyline || input.title}`,
    `整套页序参考：${navMap}`,
    "",
    input.designSystemMarkdown?.trim()
      ? ["<deck-design-md>", input.designSystemMarkdown.trim(), "</deck-design-md>", ""].join("\n")
      : "",
    `<target-slide number="${n}" total="${input.totalSlides}">`,
    `- 页码：${n} / ${input.totalSlides}（页脚统一写 \`${String(n).padStart(2, "0")} / ${String(input.totalSlides).padStart(2, "0")}\`）`,
    `- 角色：${input.slide.role} | 版式原型：${input.slide.archetype} | 节奏：${input.slide.rhythm}`,
    `- 冻结标题：${input.slide.title}`,
    `- 核心结论：${input.slide.coreMessage}`,
    input.slide.visualAnchor ? `- 视觉主角构想：${input.slide.visualAnchor}` : "",
    input.structureBlueprint ? `- 版式与结构蓝图：${input.structureBlueprint}` : "",
    "- 本页内容要点：",
    itemLines,
    "</target-slide>",
    "",
    attachedImageManifest,
    rhythmGridContract,
    imageLine,
    preAuthoredSvgBlock,
    refLine,
    input.needsSvgCraft && input.svgCraftDirective
      ? [
          "<slides-svg-craft-directive>",
          input.svgCraftDirective,
          `- **本页强制前缀**：所有 \`<defs>\` 内部 ID（gradient/marker/pattern/clipPath）必须以 \`s${n}-\` 开头（例如 \`id="s${n}-grad"\`、\`id="s${n}-arrow"\`），防止与其它页冲突。`,
          "</slides-svg-craft-directive>",
        ].join("\n")
      : "",
    "<shared-deck-css>",
    "以下为第 1 页已生效的整套共享 CSS（自动继承，请严格复用其中的 :root 颜色变量与字体变量）：",
    input.sharedCss,
    "</shared-deck-css>",
    "",
    "<single-slide-output-contract>",
    `1. **只输出第 ${n} 页**：先输出一个 \`<style data-loom-slide-css="${n}">...</style>\`（所有本页专属类名**必须加 \`.s${n}-\` 前缀**或限定在 \`[data-loom-slide="${n}"]\` 作用域内，绝不覆盖共享变量或其他页样式），紧接着输出唯一的 \`<section class="loom-slide" data-loom-slide="${n}" data-slide="${n}" data-slide-title="..." data-slide-role="${input.slide.role}" data-slide-archetype="${input.slide.archetype}" data-slide-rhythm="${input.slide.rhythm}" data-speaker-notes="...">...</section>\`。`,
    '2. **严禁**输出 `<!DOCTYPE html>`、`<html>`、`<head>`、`<body>`、播放器 HUD、`<script>` 或任何 Markdown 解释文字；`<section>` 不要带 `is-active`，内部唯一根容器 `<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;...">`，禁止页内嵌套 `<section>`。',
    "3. **一页一焦点、无框隐形栅格、繁在图简在字与反 AI 味红线**：严格遵守 `<slide-rhythm-and-grid-contract>`——每页最多 2 个清晰分区、1 个绝对视觉主角，**彻底戒掉多余矩形外框、框套框、满屏分割线与行内胶囊标签**（图表/SVG 直接落底绝不套外框；可见全边框盒子严格 0–2 个首选 0 个；分割线 ≤ 2 条；靠 12 列隐形竖轴齐平与 3:1 亲密间距 `6–10px / 28–44px` 排布）；中文大标题与超大数字用 **`font-weight: 400–500`**（禁 `700` 笨重粗黑体）；**五条绝对禁令**：① 绝对禁用廉价磨砂玻璃与半透脏灰暗卡；② 绝对禁用任何 HTML/SVG 彩色装饰竖条与顶横条；③ 绝对禁用廉价 Tailwind 蓝 / 电光青 / 霓虹红与背景方格网；④ 绝对禁用行内胶囊标签、假状态徽章与中文页里的英文科幻眉标（每页最多 1 处简短中文页眉 + 1 处页码，右下角留净 ≥200px 避让控制胶囊）；⑤ 零重叠、零溢出、零双重标题、零三栏打架。",
    "</single-slide-output-contract>",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function buildDeckBatch1Prompt(basePrompt: string, splitAt: number, totalSlides: number): string {
  return [
    basePrompt,
    "",
    "<deck-batch-instruction>",
    `【两批精工生成 · 第 1 批（第 1–${splitAt} 页，共 ${totalSlides} 页）】`,
    `- 为了保证每一页都达到杂志社论 / 旗舰发布会级精工水准、不赶工降级为套模板卡片墙，整套 ${totalSlides} 页将分 2 批生成。`,
    `- 本批（第 1 批）只输出完整的 HTML5 外壳（含完整 \`<head><style>\` 共享设计令牌、排版层级、网格与母题样式 + \`<main class="loom-deck">\` + 播放器 HUD 与导航 \`<script>\`），并在 \`<main>\` 内精雕细琢地只输出 **第 1 页至第 ${splitAt} 页**（\`data-slide="1"\` 到 \`data-slide="${splitAt}"\`；其中第 1 页带 \`is-active\`）。`,
    `- 播放器 HUD 初始页码请写 \`1 / ${totalSlides}\`（后半程第 ${splitAt + 1}–${totalSlides} 页会在下一批无缝拼接进 \`<main>\`，导航脚本请使用 \`document.querySelectorAll('.loom-slide')\` 动态读取总页数）。`,
    `- 请勿在本批生成第 ${splitAt + 1}–${totalSlides} 页；把全部注意力集中在前 ${splitAt} 页的构图呼吸感、排版张力、高质量 SVG 图表/流程图与锚点视觉一致性上。`,
    "</deck-batch-instruction>",
  ].join("\n");
}

function buildDeckBatch2Prompt(input: {
  readonly title: string;
  readonly prompt: string;
  readonly designSystemMarkdown?: string;
  readonly slideOutlineBlock: string;
  readonly pendingImageSlots?: readonly ArtifactImageSpec[];
  readonly batch1SharedCss: string;
  readonly splitAt: number;
  readonly totalSlides: number;
}): string {
  const startSlide = input.splitAt + 1;
  const slotsBlock =
    input.pendingImageSlots && input.pendingImageSlots.length > 0
      ? [
          "<deck-image-slots>",
          ...input.pendingImageSlots.map(
            (slot) =>
              `- slot="${slot.slot}"（aspect=${slot.aspectRatio ?? "16:9"}）：${slot.prompt} -> 请在对应页面用 <img data-loom-img-slot="${slot.slot}" alt="..." /> 引用。`,
          ),
          "</deck-image-slots>",
        ].join("\n")
      : "";
  return [
    `【两批精工生成 · 第 2 批（续写第 ${startSlide}–${input.totalSlides} 页，共 ${input.totalSlides} 页）】`,
    `主题标题：${input.title}`,
    `原始需求：${input.prompt}`,
    "",
    input.designSystemMarkdown?.trim()
      ? ["<deck-design-md>", input.designSystemMarkdown.trim(), "</deck-design-md>", ""].join("\n")
      : "",
    input.slideOutlineBlock.trim(),
    "",
    slotsBlock,
    slotsBlock ? "" : "",
    "<batch-1-shared-css>",
    "以下为第 1 批已经生效的共享 CSS（含全部 :root 色板、字体与排版类）。第 2 批页面会自动继承这些样式，请严格复用其中的 CSS 变量与视觉母题：",
    input.batch1SharedCss,
    "</batch-1-shared-css>",
    "",
    "<batch-2-output-contract>",
    `1. 本批**只输出第 ${startSlide} 页至第 ${input.totalSlides} 页**的 \`<section class="loom-slide" data-slide="${startSlide}" ...>...</section>\` 至 \`data-slide="${input.totalSlides}"\`；**严禁**输出 \`<!DOCTYPE html>\`、\`<html>\`、\`<head>\`、\`<body>\`、播放器 HUD 或 \`<script>\`。`,
    "2. 第 2 批的每一页都不能加 `is-active`（避免与第 1 页重叠）。",
    `3. 如第 ${startSlide}–${input.totalSlides} 页需要专属局部样式，请在最前面输出唯一一个 \`<style data-loom-batch="2">...</style>\`，只写本批专属类名（严禁重写 \`:root\`、\`body\`、\`.loom-deck\`、\`.loom-slide\`，且严禁写宽泛的 \`.wrapper svg { width: 100% }\` 以免把 Lucide 图标撑大，图表/流程图选择器必须写成 \`svg[data-loom-chart]\` 或 \`svg[data-loom-diagram]\`）。`,
    `4. 严格遵循上方 \`<deck-design-md>\`、附带的风格锚点参考图与 \`<deck-outline>\` 中第 ${startSlide}–${input.totalSlides} 页的角色与结构蓝图：保持与前 ${input.splitAt} 页 100% 一致的视觉语言、留白比例与高端编辑社论/发布会质感，严禁退化为千篇一律的圆角白卡片墙，严禁在 1280×720 舞台内溢出裁切。`,
    '5. 直接输出 HTML 片段（可选 `<style data-loom-batch="2">` + 各 `<section class="loom-slide">`），不要输出任何解释文字或 Markdown 围栏。',
    "</batch-2-output-contract>",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Replaces `[data-loom-img-slot="<slot>"]` placeholders in HTML with real resolved image URLs.
 * Supports both `<img data-loom-img-slot="...">` (updates/injects `src`) and container elements
 * like `<div data-loom-img-slot="...">...</div>` (injects a clean full-bleed `<img>` inside).
 */
export function injectResolvedImageSlotsIntoHtml(
  html: string,
  resolvedImages: ReadonlyMap<string, string>,
  specs: readonly ArtifactImageSpec[],
): string {
  if (resolvedImages.size === 0) return html;
  const altBySlot = new Map(specs.map((s) => [s.slot, s.prompt.slice(0, 80)]));
  let output = html;

  for (const [slot, url] of resolvedImages.entries()) {
    const escapedSlot = escapeRegExp(slot);
    const safeUrl = escapeHtmlAttr(url);
    const safeAlt = escapeHtmlAttr(altBySlot.get(slot) || slot);

    // Case 1: <img ... data-loom-img-slot="slot" ...>
    const imgTagRe = new RegExp(
      `<img\\b([^>]*\\bdata-loom-img-slot=["']${escapedSlot}["'][^>]*)>`,
      "gi",
    );
    output = output.replace(imgTagRe, (_match, attrs: string) => {
      if (/\bsrc\s*=/i.test(attrs)) {
        return `<img${attrs.replace(/\bsrc\s*=\s*["'][^"']*["']/i, `src="${safeUrl}"`)}>`;
      }
      return `<img src="${safeUrl}"${attrs}>`;
    });

    // Case 2: <div|figure|span|section ... data-loom-img-slot="slot" ...>...</tag>
    const boxTagRe = new RegExp(
      `<(div|figure|span|aside|picture)\\b([^>]*\\bdata-loom-img-slot=["']${escapedSlot}["'][^>]*)>([\\s\\S]*?)<\\/\\1>`,
      "gi",
    );
    output = output.replace(boxTagRe, (_match, tag: string, attrs: string, inner: string) => {
      if (/<img\b/i.test(inner)) {
        return `<${tag}${attrs}>${inner}</${tag}>`;
      }
      return `<${tag}${attrs}><img src="${safeUrl}" alt="${safeAlt}" style="width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit;" /></${tag}>`;
    });
  }

  return output;
}

/**
 * Extracts a safe, style-complete progressive HTML preview snapshot from an in-flight token stream.
 * Returns null until `</style>` AND `<body` have streamed in (preventing unstyled FOUC flashes),
 * and strips `<script>` blocks so half-written scripts never throw mid-stream.
 */
export function buildStreamingPreviewHtml(
  rawSoFar: string,
  resolvedImages?: ReadonlyMap<string, string>,
  specs: readonly ArtifactImageSpec[] = [],
): string | null {
  let candidate = rawSoFar.trimStart();
  if (!candidate) return null;
  if (candidate.startsWith("```")) {
    const firstNl = candidate.indexOf("\n");
    if (firstNl === -1) return null;
    candidate = candidate.slice(firstNl + 1).trimStart();
  }
  const docStart = candidate.search(/<!doctype\s+html|<html[\s>]/i);
  if (docStart < 0) return null;
  candidate = candidate.slice(docStart);

  // Strip trailing closing fence if already arrived
  candidate = candidate.replace(/\r?\n?```\s*$/, "");

  // Wait for styles AND body opening tag so the very first progressive frame is fully styled.
  const styleCloseIdx = candidate.search(/<\/style>/i);
  const bodyOpenMatch = candidate.match(/<body\b[^>]*>/i);
  if (styleCloseIdx < 0 || !bodyOpenMatch || bodyOpenMatch.index === undefined) {
    return null;
  }
  const bodyStart = bodyOpenMatch.index + bodyOpenMatch[0].length;
  const bodyFragment = candidate.slice(bodyStart);
  if (bodyFragment.trim().length < STREAM_PREVIEW_MIN_BODY_CHARS) {
    return null;
  }

  // Strip complete or partial <script> blocks during live preview; scripts run cleanly on final save.
  let safeHtml = candidate.replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, "");

  // Trim dangling incomplete open tag at the tail (e.g. "<div class=\"hero") so DOMParser stays crisp.
  safeHtml = safeHtml.replace(/<[^>]*$/, "");

  // Stamp deterministic slot IDs & aspect-ratio shimmer styles onto streaming `data-loom-image-prompt` tags
  // so Idiomorph can fade in each concurrently generated image in-place without flashing.
  safeHtml = stampStreamingImageSlotIds(safeHtml, 4);

  if (resolvedImages && resolvedImages.size > 0) {
    safeHtml = injectResolvedImageSlotsIntoHtml(safeHtml, resolvedImages, specs);
  }

  return safeHtml;
}

const MOBILE_APP_UI_RE =
  /(?:移动端|手机端|竖屏|390[×x]844|ios\b|android\b|mobile[- ]?(?:ui|app|screen|page))/i;

const MODERN_APP_STYLE_RE =
  /(?:soft-aurora|liquid-glass|tactile-skeuo|editorial|playful-pop|neobrutalism|弥散柔光|弥散|柔光|液态玻璃|轻拟物|纸感编辑|波普撞色|新粗野|B端C化|健康|体征|睡眠|冥想|音频|播放器|音乐|AI\s*副驾|空间音频|Neka)/i;

export type AppPromptVariant = "mobile-ui" | "modern-app" | "precision-console";

/**
 * Splits App/Software HTML prompts into three distinct visual fidelity contracts so
 * expressive B-end-to-C workbenches and portrait mobile apps are never flattened into
 * rigid tabular enterprise admin chrome.
 */
export function resolveAppPromptVariant(input: {
  readonly track: WebpageTrack | "mobile-ui";
  readonly prompt: string;
  readonly title: string;
  readonly designSystemMarkdown?: string;
}): AppPromptVariant {
  const combined = `${input.title}\n${input.prompt}\n${input.designSystemMarkdown ?? ""}`;
  if (input.track === "mobile-ui" || MOBILE_APP_UI_RE.test(combined)) {
    return "mobile-ui";
  }
  if (MODERN_APP_STYLE_RE.test(combined) && !/precision-ui/i.test(combined)) {
    return "modern-app";
  }
  return "precision-console";
}

export function buildLoomArtifactPrompt(input: {
  format: LoomArtifactFormat;
  title: string;
  prompt: string;
  slides?: number;
  dataDir?: string;
  spaceId?: string;
  fastMode?: boolean;
  projectConstitutionBlock?: string;
  designPacketBlock?: string;
  habitsPrompt?: string;
  designSystem?: { readonly name: string; readonly markdown: string };
  designSystemHasCoverImage?: boolean;
  designSystemHasFullPageSlices?: boolean;
  designSystemReferenceLabels?: readonly string[];
  designSystemCraftBrief?: string;
  preResolvedRef?: WebDesignReferenceResolution;
  hydratedRefs?: readonly HydratedInspirationReference[];
  existingContent?: string;
  generatedImages?: readonly GeneratedArtifactImageRef[];
  pendingImageSlots?: readonly ArtifactImageSpec[];
  pendingVideoSlots?: readonly LoomVideoSlotSpec[];
  mediaCapabilities?: Partial<LoomMediaCapabilities>;
  preferredTier?: LoomMediaTierPreference;
  /** Frozen titles-first outline block for presentations (see `slide-outline.ts`). */
  slideOutlineBlock?: string;
  /** Presentation density; inferred from the brief when omitted. */
  deckMode?: DeckReadingMode;
}): string {
  const lines: string[] = [`产物标题：${input.title}`];
  const refResolution =
    input.format === "webpage"
      ? (input.preResolvedRef ??
        retrieveWebDesignReference({
          prompt: input.prompt,
          title: input.title,
          dataDir: input.dataDir,
          ...(input.spaceId ? { spaceId: input.spaceId } : {}),
          explicitDesignSystem: input.designSystem,
          fastMode: input.fastMode,
        }))
      : undefined;
  const effectiveDesignSystem =
    input.designSystem ??
    (refResolution?.presetMarkdown && refResolution.presetName
      ? { name: refResolution.presetName, markdown: refResolution.presetMarkdown }
      : undefined);
  const hasExplicitL0DesignSystem = Boolean(input.designSystem?.markdown?.trim());
  const isL1VisualRef = refResolution?.level === "L1-inspiration";

  const isAppUiPrompt =
    input.format === "webpage" && shouldAttachAppUiCraft(input.prompt, input.title);
  const appVariant =
    input.format === "webpage" &&
    (isAppUiPrompt || (refResolution && refResolution.track !== "c-side-showcase"))
      ? resolveAppPromptVariant({
          track: refResolution?.track ?? "b-side-dashboard",
          prompt: input.prompt,
          title: input.title,
          designSystemMarkdown: effectiveDesignSystem?.markdown,
        })
      : undefined;

  if (input.format === "presentation") {
    lines.push(
      ...buildDeckPromptHeader({
        slides: input.slides,
        mode: input.deckMode ?? inferDeckReadingMode(`${input.title}\n${input.prompt}`),
        hasOutline: Boolean(input.slideOutlineBlock?.trim()),
      }),
    );
  } else if (input.format === "document") {
    lines.push(
      "输出形态：结构清晰、文风自然的完整 Markdown 文档/故事，直接输出正文（首行以 `# 标题` 开头），不附带多余解释。",
    );
  } else if (appVariant === "mobile-ui") {
    lines.push(
      "输出形态：高还原度移动端竖屏单列 App 界面（390×844 优先，严禁套用桌面 B 端后台表格或多选批量栏）。",
      [
        "移动端核心工艺底线：",
        "1. 参考图像素级还原优先：直接盯着所附参考图还原其全屏主视觉摄影/氛围光影、液态玻璃/悬浮控制件的明度与高光折射描边、主标题字阶比例与留白节奏；若参考图采用悬浮圆形/胶囊控键直接压在沉浸主视觉上，严禁再额外套一层厚重深灰外框盒遮挡画面。",
        "2. 移动端人体工学：严格单列竖屏、0px 横向溢出、所有主要触控按钮 >= 44×44px、预留顶部状态栏与底部安全区；文字对比度 ≥ `4.5:1`。",
        '3. 真交互与图标规范：静态图标用 `<i data-loom-icon="lucide:..." data-size="18" data-stroke="1.75"></i>`；任何由 JS 动态拼接渲染的图标必须从静态隐藏的 `<template id="ico-...">` 中读取，严禁在 `<script>` 字符串模板里直接写未水合的 `<i data-loom-icon>` 标签，严禁 Unicode/Emoji 图标。',
      ].join("\n"),
    );
  } else if (appVariant === "modern-app") {
    lines.push(
      "输出形态：现代感 / B端C化高质感软件工作台与视觉洞察应用（严禁退化成呆板灰框 CRUD 后台，也严禁套用营销官网落地页）。",
      [
        "现代应用核心工艺底线：",
        "1. 参考图视觉还原第一（零死板套框）：严格吸收参考图的表面材质、无框画布融合与留白张力——人物/产品主视觉直接用径向羽化（`mask-image: radial-gradient`）无框融入浅色/深色底面，悬浮数据标注用 `1px` 细指引线 + 微光点落在负空间，严禁把主视觉硬塞进带实线边框的方盒或用笨重白底胶囊盖住人脸/主体。",
        "2. 卡片材质与排版对齐：若参考图采用通透柔和渐层洗色卡（薄荷绿/暖杏橙/淡粉光晕），严禁退回死白硬边框方盒；KPI 卡片主数字按参考图左对齐大字阶展示（32–44px、清晰半粗体 + `tabular-nums`），仅在真正的数据表格单元格内右对齐；微图表保持纤细克制（`1.25px` 顺滑曲线、细腻脉搏柱、弧形微表盘），严禁笨重实心粗柱条。",
        '3. 真交互与图标规范：筛选、周期切换、标注/卡片点开右侧滑出抽屉（Esc 关闭）与 Toast 反馈必须真实联动；静态图标用 `<i data-loom-icon="lucide:...">`；JS 动态渲染图标必须克隆静态 `<template>` 内水合好的 SVG，严禁在 `<script>` 字符串模板中写 `<i data-loom-icon>`，严禁 Unicode/Emoji 图标。',
      ].join("\n"),
    );
  } else if (appVariant === "precision-console") {
    lines.push(
      "输出形态：高可读、零冗余装饰的企业级精密控制台 / 数据观测单页 HTML 应用（严禁套用 C 端营销海报或 WebGL 背景着色器）。",
      [
        "核心工艺底线：",
        "1. 信息效率与呼吸节奏：导航清晰、筛选明确、顶部主操作按钮唯一（其余降级为次按钮）、详情优先右侧非阻断抽屉、全部数值/单号右对齐等宽（`tabular-nums`）；1440×900 首屏靠明确明度阶差与 1px 细线立层次，严禁将过载多图与冗长表格死塞到毫无留白。",
        "2. 字体与对比度：全页无衬线 + 等宽字体（使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`，禁文艺衬线）；状态标签用 10% 浅微底 + 高对比深字；文字对比度 ≥ `4.5:1`。",
        '3. 真交互与图标规范：筛选、搜索、多选批量栏、抽屉/排序/时间范围切换必须真实联动；静态图标用 `<i data-loom-icon="lucide:search" data-size="16" data-stroke="1.5"></i>`，JS 动态渲染表格行图标必须复用静态隐藏 `<template id="ico-...">` 预水合好的 SVG（严禁在 `<script>` 字符串模板里写 `<i data-loom-icon>`）；390px 移动端表格支持独立横滚、外层 0px 溢出。',
      ].join("\n"),
    );
  } else {
    const hasVisualReferenceAuthority =
      hasExplicitL0DesignSystem ||
      isL1VisualRef ||
      Boolean(
        input.designSystemHasCoverImage ||
          input.designSystemHasFullPageSlices ||
          input.hydratedRefs?.length,
      );
    const hasImageCapability =
      input.preferredTier !== "code-only" &&
      Boolean(
        input.mediaCapabilities?.hasImage ||
          input.generatedImages?.length ||
          input.pendingImageSlots?.length,
      );
    const styleAuthorityNote = hasVisualReferenceAuthority
      ? "1. 风格锚定：严格执行本次绑定的设计系统与参考图极性、字体气质和表面工艺，参考里没有的眉标/卡片框绝不强行补回；所有间距、字重、对比度、对齐轴线与反 AI 味细则直接遵照系统指令中的「HTML 网页写码工艺核心铁律」。"
      : "1. 无参考兜底：先从系统指令中的 8 种首屏骨架择一再排整页，严格落实 8px 间距亲密性、全页主对齐轴、正文 15–16px（单行 ≤40 字、对比度 ≥4.5:1）、两档字重、每屏唯一主按钮与等宽数字。";
    const mediaLaneNote = hasImageCapability
      ? '2. 视觉介质：具备实时并发生图能力，主视觉与章节配图优先用个人库真图或直接声明 `<img data-loom-image-prompt="..." />` 槽位；严禁手绘 >120px 或 ≥8 图元的大尺寸 SVG。'
      : "2. 视觉介质：当前为纯代码无图档，靠巨型排字、真实交互界面或规格档案撑场面，严禁用手绘大尺寸 SVG 或外链占位图。";

    lines.push(
      "输出形态：具备真实审美判断、清晰版式节奏与克制交互的响应式单页 HTML5 网页。",
      [
        "本次生成重点：",
        styleAuthorityNote,
        mediaLaneNote,
        "3. 交付硬门槛：首屏立即可见（禁 opacity: 0 死坑）、文字零重叠碰撞、至少 1 处真实可操作交互、390px 移动端 0px 横向溢出。",
        "4. 语言锁定：页面所有可见标题、导航、按钮、正文与交互文案必须严格跟随用户创作要求的语言（中文需求写自然中文，严禁因参考设计系统或配图提示词为英文而把页面写偏成英文）。",
      ].join("\n"),
    );
  }

  lines.push(`创作与修改要求：\n${input.prompt.trim()}`);
  if (input.format === "presentation" && input.slideOutlineBlock?.trim()) {
    lines.push(input.slideOutlineBlock.trim());
  }

  if (input.projectConstitutionBlock?.trim()) {
    lines.push(input.projectConstitutionBlock.trim());
  }
  if (input.designPacketBlock?.trim()) {
    lines.push(input.designPacketBlock.trim());
  }

  if (refResolution) {
    if (isL1VisualRef && input.hydratedRefs && input.hydratedRefs.length > 0) {
      lines.push(formatHydratedReferencePromptBlock(input.hydratedRefs));
      if (refResolution.compactTokensBlock) {
        lines.push(refResolution.compactTokensBlock);
      }
    } else {
      lines.push(refResolution.promptBlock);
    }
  }

  const isAppReference = isAppUiPrompt || Boolean(appVariant);

  const shouldInjectMotionRecipe =
    input.format === "webpage" &&
    !isAppUiPrompt &&
    (!isL1VisualRef ||
      input.preferredTier === "full-media" ||
      input.preferredTier === "code-only" ||
      Boolean(input.pendingVideoSlots?.length));

  if (shouldInjectMotionRecipe) {
    const routed = resolveMotionRecipe({
      format: input.format === "presentation" ? "presentation" : "webpage",
      prompt: `${input.title}\n${input.prompt}`,
      designSystemText: effectiveDesignSystem?.markdown,
      preferredTier: input.preferredTier,
      capabilities: input.mediaCapabilities ?? {
        hasImage: Boolean(input.generatedImages?.length || input.pendingImageSlots?.length),
        hasVideo: Boolean(input.pendingVideoSlots?.length),
      },
    });
    lines.push(routed.promptBlock);
  }

  if (input.format !== "document" && input.generatedImages?.length) {
    const imageLines = input.generatedImages.map(
      (img, idx) =>
        `${idx + 1}. [${img.slot}] URL: \`${img.url}\`（画面说明：${img.prompt.slice(0, 120)}）`,
    );
    lines.push(
      `[已为你准备好的真实配图资源（请直接以 <img src="..."> 嵌入页面对应位置，勿改写路径）]\n${imageLines.join("\n")}`,
    );
  }
  if (input.format !== "document" && input.pendingImageSlots?.length) {
    const slotLines = input.pendingImageSlots.map(
      (spec, idx) =>
        `${idx + 1}. 槽位 \`${spec.slot}\`（比例 ${spec.aspectRatio ?? "16:9"}，画面：${spec.prompt.slice(0, 120)}）→ 必须写为 \`<div data-loom-img-slot="${spec.slot}" style="aspect-ratio:${(spec.aspectRatio ?? "16:9").replace(":", "/")};width:100%;overflow:hidden;"></div>\``,
    );
    lines.push(
      `[后台正在并发绘制以下真实配图，完成后系统会自动原地无刷新淡入到对应槽位。请直接在网页布局对应位置写入带 \`data-loom-img-slot\` 的占位容器（给容器配好圆角、比例与优雅底色），严禁虚构不存在的本地图片路径]\n${slotLines.join("\n")}`,
    );
  } else if (
    input.format === "webpage" &&
    input.mediaCapabilities?.hasImage &&
    input.preferredTier !== "code-only"
  ) {
    lines.push(
      [
        "[按区块布局实时并发配图协议（流式写完即刻生图，图文严丝合缝）]",
        "你可以在页面真正需要视觉画面的位置直接声明 **1～4 个**原生生图槽位（系统在流式读到该标签闭合时就会立刻携带参考站风格图与 DESIGN.md 视觉介质并发出图，并原地无刷新淡入）：",
        '`<img data-loom-image-prompt="具体主体、材质、光线与景别描述（严格贴合参考站视觉介质，画内零文字/零水印/零 UI 框）" data-loom-aspect="16:9" data-loom-safe-zone="left-50" data-loom-bg-hex="#0B0D12" alt="简短中文说明" style="width:100%;aspect-ratio:16/9;object-fit:cover;display:block;" />`',
        "- `data-loom-aspect`：必须严格匹配当前容器比例（`16:9` / `4:3` / `3:2` / `1:1` / `3:4` / `2:3` / `21:9`）。",
        "- `data-loom-safe-zone`：文字压图时必选，确保文字落在干净负空间而不遮挡主体：`left-50`（左半留白给左文右图）、`right-50`（右半留白）、`center-clear`（中间留白给居中大标题）、`top-40` / `bottom-40`、`edge-frame`（独立居中物件留呼吸边距）、`full-bleed-clean`（纯视觉展示）、`atmosphere-backdrop`（毛玻璃/大字背后柔和氛围光场）。",
        '- `data-loom-bg-hex`：填写该区块实际底色 Hex（便于光影与暗/浅色背景自然融合）；需要悬浮透明抠图物件时加 `data-loom-cutout="true"`。',
        "- 严禁虚构不存在的本地图片路径，也严禁改用手绘大尺寸 `<svg>` 敷衍替代真实配图。",
      ].join("\n"),
    );
  } else if (
    input.format === "presentation" &&
    !input.generatedImages?.length &&
    input.mediaCapabilities?.hasImage &&
    input.preferredTier !== "code-only"
  ) {
    lines.push(buildDeckImageSlotProtocol());
  }

  if (input.format !== "document" && input.pendingVideoSlots?.length) {
    const videoLines = input.pendingVideoSlots.map((spec, idx) => {
      const role = spec.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
      const ratioCss = (spec.aspectRatio ?? "16:9").replace(":", "/");
      if (role === "scroll-scrub") {
        return `${idx + 1}. 槽位 \`${spec.slot}\`（滚控拆帧视频 · ${spec.aspectRatio ?? "16:9"} · ${spec.duration ?? 6}s，画面：${spec.prompt.slice(0, 120)}）→ 必须包含 \`<video data-loom-video-slot="${spec.slot}" autoplay muted loop playsinline style="width:100%;height:100%;object-fit:cover;"></video>\`，并在滚控脚本里读取 \`#loom-video-manifest\`（或模板占位 \`{{DESIGNPOD_VIDEO_FRAMES:${spec.slot}}}\` / \`{{DESIGNPOD_VIDEO_URL:${spec.slot}}}\` / \`{{DESIGNPOD_VIDEO_POSTER:${spec.slot}}}\`）：有帧序列时驱动 60fps Canvas 滚控搓帧并提供「循环播原片」切换，未就绪或无帧序列时优雅展示静谧底色/首帧或原片循环，绝不黑屏或报错。`;
      }
      return `${idx + 1}. 槽位 \`${spec.slot}\`（全幅循环氛围视频 · ${spec.aspectRatio ?? "16:9"} · ${spec.duration ?? 6}s，画面：${spec.prompt.slice(0, 120)}）→ 必须写为 \`<div data-loom-video-slot="${spec.slot}" style="aspect-ratio:${ratioCss};width:100%;overflow:hidden;"></div>\`（或直接写 \`<video data-loom-video-slot="${spec.slot}" autoplay muted loop playsinline style="width:100%;height:100%;object-fit:cover;"></video>\`），并附带极简暂停/播放与慢镜切换按钮。`;
    });
    lines.push(
      `[后台正在并发渲染以下真实 AI 视频（含自动提取首帧 poster 与可选 ffmpeg 滚控拆帧），完成后系统会自动原地回填到对应槽位并刷新卡片。请按以下槽位规范编写容器与零黑屏兜底，严禁虚构不存在的本地视频路径]\n${videoLines.join("\n")}`,
    );
  }

  if (
    input.format !== "document" &&
    input.designSystem &&
    (input.designSystemHasCoverImage ||
      input.designSystemHasFullPageSlices ||
      input.designSystemCraftBrief)
  ) {
    const visualLines: string[] = [];
    if (input.designSystemReferenceLabels && input.designSystemReferenceLabels.length > 0) {
      visualLines.push(
        isAppReference
          ? `本次已同步附上「${input.designSystem.name}」的真实应用界面视觉参考图（请直接盯着附带的参考图逐项还原其画布底色、无框主视觉融合方式、卡片渐层/液态玻璃折射材质、字号对齐比例与微图表精细度；仅替换品牌名称与业务数据，绝不把通透的现代 App 退化成呆板硬边框后台）：`
          : `本次已同步附上「${input.designSystem.name}」的真实整站视觉参考图（请直接看图吸收首屏版式比例、中段区块节奏、卡片材质与页脚收口，仅替换品牌文案与业务数据，严禁照抄原图品牌/文案）：`,
        ...input.designSystemReferenceLabels.map((lbl, idx) => `${idx + 1}. ${lbl}`),
      );
    }
    if (input.designSystemCraftBrief) {
      visualLines.push(input.designSystemCraftBrief);
    }
    if (visualLines.length > 0) {
      lines.push(
        `[${isAppReference ? "应用界面视觉与工艺落地锚点" : "整站视觉与工艺落地锚点"}]\n${visualLines.join("\n")}`,
      );
    }
  }

  if (input.format !== "document" && hasExplicitL0DesignSystem && input.designSystem?.markdown) {
    const clippedSpec = input.designSystem.markdown.trim().slice(0, 14_000);
    lines.push(
      `[必须严格遵循的用户设计系统规范：${input.designSystem.name}]\n严格使用该规范中的主色、背景、卡片表面、字体、圆角与阴影纪律：\n\`\`\`markdown\n${clippedSpec}\n\`\`\``,
    );
  }

  if (input.habitsPrompt?.trim()) {
    lines.push(input.habitsPrompt.trim());
  }

  if (input.format === "webpage") {
    // App craft core is already mounted once in `buildAppGeneratorInstructions(...)` system prefix;
    // avoid injecting the same 91-line handbook a second time into the user prompt.
    const optionalAddons = loadOptionalWebCraftAddons(input.prompt, input.title, undefined, {
      skipAppCraft: Boolean(isAppReference),
    });
    if (optionalAddons) {
      lines.push(optionalAddons);
    }
  }

  if (input.existingContent?.trim()) {
    const clipped =
      input.existingContent.length > EXISTING_SOURCE_MAX_CHARS
        ? `${input.existingContent.slice(0, EXISTING_SOURCE_MAX_CHARS)}\n<!-- truncated -->`
        : input.existingContent;
    const fenceLang = input.format === "document" ? "markdown" : "html";
    lines.push(
      `[当前已有内容，请在其基础上按要求修改并输出完整更新后的成品]\n\`\`\`${fenceLang}\n${clipped}\n\`\`\``,
    );
  }

  return lines.join("\n\n");
}

export interface PrepareEarlyWebpageHeroImageResult {
  readonly generatedImageRef: GeneratedArtifactImageRef;
  readonly visualImage?: AgentInputImage | undefined;
  readonly surfaceReport?: GeneratedImageSurfaceReport | undefined;
  readonly surfaceAuditBlock: string;
}

/**
 * Generates the planner-identified hero photograph/artwork BEFORE streaming HTML,
 * probes its actual pixels (edges, luminance, framing) via Sharp, and returns both
 * the ready `<img src="...">` URL and normalized image bytes so the HTML generator
 * sees the REAL hero image alongside the UI reference (never blind-positioning faces).
 */
export async function prepareEarlyWebpageHeroImage(input: {
  readonly heroImageSlot: WebpageHeroImageSlot | undefined;
  readonly mediaHost?: StreamingHtmlArtifactMediaHost | undefined;
  readonly mediaCapabilities?: Partial<LoomMediaCapabilities> | undefined;
  readonly effectiveMediaTier?: LoomMediaTierPreference | undefined;
  readonly workspacePath?: string | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly resolvedImages: Map<string, string>;
  readonly onActivity?: (() => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PrepareEarlyWebpageHeroImageResult | undefined> {
  const slot = input.heroImageSlot;
  if (
    !slot ||
    !input.mediaHost ||
    !input.mediaCapabilities?.hasImage ||
    input.effectiveMediaTier === "code-only" ||
    input.signal?.aborted ||
    process.env.VITEST
  ) {
    return undefined;
  }

  try {
    await input.mediaHost.mediaReady;
    const task = await input.mediaHost.mediaService.generate({
      agentId: input.mediaHost.scopedKey,
      surface: "image",
      prompt: buildArtDirectedImagePrompt({
        rawPrompt: slot.prompt,
        bgHex: slot.bgHex,
        designSystemText: input.designSystemMarkdown,
        hasStyleReference: false,
      }),
      aspect: slot.aspectRatio,
      ...(input.mediaHost.projectId ? { projectId: input.mediaHost.projectId } : {}),
    });
    const done = await input.mediaHost.mediaService.waitForTask(task.taskId, 0);
    input.onActivity?.();
    if (done.status !== "done" || !done.file?.name) {
      return undefined;
    }

    const url = encodeWorkspaceFileUrl(input.mediaHost.agentId, done.file.name);
    input.resolvedImages.set("hero-1", url);
    const generatedImageRef: GeneratedArtifactImageRef = {
      slot: "hero-1",
      path: done.file.name,
      url,
      prompt: slot.prompt,
    };

    let visualImage: AgentInputImage | undefined;
    let surfaceReport: GeneratedImageSurfaceReport | undefined;
    const diskPath = input.workspacePath ? path.join(input.workspacePath, done.file.name) : "";
    if (diskPath && existsSync(diskPath)) {
      try {
        const bytes = readFileSync(diskPath);
        if (bytes.byteLength > 0) {
          surfaceReport = await inspectGeneratedImageSurface(bytes, slot.bgHex).catch(
            () => undefined,
          );
          const jpegBuf = await sharp(bytes)
            .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 80 })
            .toBuffer()
            .catch(() => null);
          if (jpegBuf && jpegBuf.byteLength > 0) {
            visualImage = {
              name: "early-hero-generated.jpg",
              mimeType: "image/jpeg",
              data: new Uint8Array(jpegBuf),
            };
          }
        }
      } catch {
        // Non-blocking: URL is still ready even if local pixel probe fails
      }
    }

    const treatmentNote =
      slot.treatment === "borderless-feathered"
        ? "融合方式：无框径向羽化直接融入页面底色（使用 `mask-image: radial-gradient(...)`），严禁给人物/主体套实线边框方盒，悬浮标注用 1px 细指引线落在主体周围负空间，绝不遮挡面部。"
        : slot.treatment === "full-bleed-editorial"
          ? "融合方式：全幅边到边沉浸铺底（`object-fit: cover`），悬浮控制件直接压在摄影之上，仅底部用柔和透明暗角衬字，严禁套厚重不透明深灰外框盒。"
          : "融合方式：干净无裁切主体展示，确保文字与标签落在干净负空间。";

    const auditLines = [
      "<generated-hero-image-audit>",
      `【已提前生成的真实主视觉图（第 1 张附带图，URL：\`${url}\`）】`,
      '请直接以 `<img src="' +
        url +
        '">` 嵌入主视觉区域（不要重复声明 `data-loom-image-prompt` 重新生成同一张主图），并亲眼盯着第 1 张附带图的真实主体位置、人物朝向与光影写 CSS `object-position`、蒙版与标注坐标：',
      `- ${treatmentNote}`,
      ...(surfaceReport
        ? [`- 实测像素分析：${formatImageSurfaceDirective(surfaceReport, slot.bgHex)}`]
        : []),
      "</generated-hero-image-audit>",
    ];

    return {
      generatedImageRef,
      ...(visualImage ? { visualImage } : {}),
      ...(surfaceReport ? { surfaceReport } : {}),
      surfaceAuditBlock: auditLines.join("\n"),
    };
  } catch (err) {
    getLogger().warn("loom_webpage.early_hero_image_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

export interface StreamingHtmlArtifactMediaHost {
  readonly mediaService: {
    generate: (input: {
      agentId: string;
      surface: "image" | "video";
      prompt: string;
      aspect?: string;
      images?: readonly string[];
      projectId?: string;
    }) => Promise<{ readonly taskId: string }>;
    waitForTask: (
      taskId: string,
      timeoutMs?: number,
    ) => Promise<{
      readonly status: string;
      readonly file?: { readonly name: string } | null;
    }>;
  };
  readonly mediaReady?: Promise<unknown>;
  readonly scopedKey: string;
  readonly agentId: string;
  readonly projectId?: string;
  readonly writeFile?: (args: {
    readonly agentId: string;
    readonly path: string;
    readonly base64: string;
  }) => Promise<unknown>;
}

export interface LoomMediaCapabilityProbeHost {
  readonly getConfig: () => Promise<{
    readonly defaultImageModel?: string | undefined;
    readonly cliStatus?: {
      readonly codex?: { readonly available?: boolean };
      readonly grok?: { readonly available?: boolean };
      readonly providers?: Readonly<Record<string, { readonly available?: boolean } | undefined>>;
    };
    readonly providers?: Record<string, { readonly configured?: boolean } | undefined>;
  }>;
}

/**
 * Single shared media capability probe used by both chat-triggered and canvas-card-triggered
 * artifact generation so both paths enable stream-driven image slots identically.
 */
export async function detectLoomMediaCapabilities(
  mediaService: LoomMediaCapabilityProbeHost | undefined,
  mediaReady?: Promise<unknown>,
): Promise<LoomMediaCapabilities> {
  if (!mediaService) {
    return { hasImage: false, hasCutout: false, hasNativeTransparent: false, hasVideo: false };
  }
  try {
    await mediaReady;
    const [catalog, mediaCfg] = await Promise.all([
      Promise.resolve(getLoomMediaModelsCatalog()),
      mediaService.getConfig(),
    ]);
    const isReady = (providerId: string): boolean => isLoomMediaProviderReady(mediaCfg, providerId);
    const readyImages = catalog.image.filter((m) => isReady(m.provider));
    const readyVideos = catalog.video.filter((m) => isReady(m.provider));
    const activeDefaultModel =
      readyImages.find((m) => m.id === mediaCfg.defaultImageModel) ?? readyImages[0];
    return {
      hasImage: readyImages.length > 0,
      hasCutout: readyImages.length > 0,
      hasNativeTransparent: Boolean(activeDefaultModel?.imageCapabilities?.transparentBackground),
      supportsReferenceImages: Boolean(activeDefaultModel?.imageCapabilities?.imageEdit),
      hasVideo: readyVideos.length > 0,
    };
  } catch {
    return {
      hasImage: false,
      hasCutout: false,
      hasNativeTransparent: false,
      supportsReferenceImages: false,
      hasVideo: false,
    };
  }
}

export interface RunStreamingHtmlArtifactInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly format: "webpage" | "presentation";
  readonly title: string;
  readonly prompt: string;
  readonly builtPrompt: string;
  readonly designSystemMarkdown?: string;
  readonly designBriefText?: string;
  readonly referenceCraftBrief?: string;
  readonly webpageTrack?: WebpageTrack;
  readonly referenceTurnImages?: readonly AgentInputImage[];
  readonly allowVisionInput?: boolean;
  readonly styleReferenceCandidate?: AgentInputImage;
  readonly brandImageRefs?: readonly string[];
  readonly mediaCapabilities?: Partial<LoomMediaCapabilities>;
  readonly effectiveMediaTier?: LoomMediaTierPreference;
  readonly mediaHost?: StreamingHtmlArtifactMediaHost;
  readonly resolvedImages?: Map<string, string>;
  readonly pendingImageSpecs?: readonly ArtifactImageSpec[];
  readonly slideOutline?: SlideOutline;
  readonly slideOutlineBlock?: string;
  readonly deckStructureBlueprints?: ReadonlyMap<number, string>;
  readonly deckStructureRefImagesBySlide?: ReadonlyMap<number, AgentInputImage>;
  readonly deckStructureRefsBySlide?: ReadonlyMap<number, ComplexSlideStructureRef>;
  readonly deckImageSlotBySlide?: ReadonlyMap<number, string>;
  readonly deckGeneratedImagesBySlide?: ReadonlyMap<number, AgentInputImage>;
  readonly deckImageInspectionsBySlide?: ReadonlyMap<number, GeneratedImageSurfaceReport>;
  readonly maxStreamSlots?: number;
  readonly enableStreamSlotsInTests?: boolean;
  readonly enableBatchedDeckInTests?: boolean;
  readonly enablePerSlideDeckInTests?: boolean;
  readonly enableDedicatedSvgInTests?: boolean;
  readonly signal?: AbortSignal;
  readonly onActivity?: () => void;
  readonly onStreamPreview?: (payload: {
    readonly html: string;
    readonly statusText: string;
  }) => void | Promise<void>;
  readonly onImageSlotReady?: (payload: {
    readonly slot: string;
    readonly url: string;
  }) => void | Promise<void>;
}

export interface RunStreamingHtmlArtifactResult {
  /** Finalized v1 HTML ready for immediate delivery (post-processed & hydrated with resolved images). */
  readonly html: string;
  /** Raw extracted HTML from the model before emergency fallback (null if model returned no HTML). */
  readonly rawExtractedHtml: string | null;
  readonly resolvedImages: Map<string, string>;
  readonly launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }>;
  readonly refinedMediaDna: DesignSystemMediaDna;
  readonly effectiveMediaImageRefs: readonly string[];
}

/**
 * Single unified streaming HTML/presentation generation kernel shared by BOTH chat-triggered
 * (`loom_generate_artifact`) and canvas-card-triggered (`POST .../canvas/generate-artifact/jobs`)
 * generation paths:
 *
 * 1. Streams `runtime.run(...)` with mandatory head-first streaming order & strict SVG rules.
 * 2. Emits throttled Idiomorph-ready HTML snapshots via `onStreamPreview` as sections arrive.
 * 3. Concurrently launches art-directed image generation the instant any `<img data-loom-image-prompt>`
 *    tag closes in the stream, fading resolved images in-place via `onImageSlotReady`.
 * 4. Returns ready-to-deliver v1 HTML immediately without ever blocking on visual QA/polish.
 */
export async function runStreamingHtmlArtifactGeneration(
  input: RunStreamingHtmlArtifactInput,
): Promise<RunStreamingHtmlArtifactResult> {
  const maxStreamSlots = input.maxStreamSlots ?? 4;
  const resolvedImages = input.resolvedImages ?? new Map<string, string>();
  const pendingImageSpecs = input.pendingImageSpecs ?? [];
  const launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> =
    [];

  const refinedMediaDna = extractDesignSystemMediaDna(
    input.designSystemMarkdown,
    input.designBriefText,
    input.referenceCraftBrief,
  );
  const canGenerateStreamImages =
    (input.format === "webpage" || input.format === "presentation") &&
    Boolean(input.mediaHost) &&
    Boolean(input.mediaCapabilities?.hasImage) &&
    input.effectiveMediaTier !== "code-only" &&
    (input.enableStreamSlotsInTests || !process.env.VITEST);

  const stagedStyleRefPath =
    canGenerateStreamImages && input.styleReferenceCandidate && input.mediaHost?.writeFile
      ? await stageStyleReferenceImageForMedia({
          image: input.styleReferenceCandidate,
          scopedKey: input.mediaHost.scopedKey,
          writeFile: input.mediaHost.writeFile,
        })
      : undefined;
  const effectiveMediaImageRefs = composeMediaReferencePaths(
    input.brandImageRefs ?? [],
    stagedStyleRefPath,
  );

  const launchedStreamSlotIds = new Set<string>();
  const streamImagePromises: Promise<void>[] = [];

  const launchDeclaredStreamSlots = (htmlSoFar: string): void => {
    if (!canGenerateStreamImages || !input.mediaHost) return;
    const host = input.mediaHost;
    const declared = extractDeclaredImageSlotsFromHtml(htmlSoFar, maxStreamSlots);
    for (const slotSpec of declared) {
      if (
        launchedStreamSlotIds.has(slotSpec.slot) ||
        launchedStreamSlotIds.size >= maxStreamSlots
      ) {
        continue;
      }
      launchedStreamSlotIds.add(slotSpec.slot);
      const taskPromise = (async () => {
        try {
          await host.mediaReady;
          const task = await host.mediaService.generate({
            agentId: host.scopedKey,
            surface: "image",
            prompt: buildArtDirectedImagePrompt({
              rawPrompt: slotSpec.prompt,
              safeZone: slotSpec.safeZone,
              role: slotSpec.role,
              treatment: slotSpec.treatment,
              cutout: slotSpec.cutout,
              nativeTransparent: Boolean(input.mediaCapabilities?.hasNativeTransparent),
              bgHex: slotSpec.bgHex,
              designSystemText: input.designSystemMarkdown,
              styleAnchor: refinedMediaDna.styleAnchor,
              hasStyleReference: Boolean(stagedStyleRefPath),
            }),
            aspect: slotSpec.aspectRatio,
            ...(effectiveMediaImageRefs.length > 0 ? { images: effectiveMediaImageRefs } : {}),
            ...(host.projectId ? { projectId: host.projectId } : {}),
          });
          launchedImageTasks.push({
            spec: {
              slot: slotSpec.slot,
              prompt: slotSpec.prompt,
              aspectRatio: slotSpec.aspectRatio,
              role: slotSpec.role,
            },
            taskId: task.taskId,
          });
          const done = await host.mediaService.waitForTask(task.taskId, 0);
          input.onActivity?.();
          if (done.status === "done" && done.file?.name) {
            const url = encodeWorkspaceFileUrl(host.agentId, done.file.name);
            resolvedImages.set(slotSpec.slot, url);
            await input.onImageSlotReady?.({ slot: slotSpec.slot, url });
          }
        } catch {
          // Non-blocking: keep HTML intact if a single image slot fails.
        }
      })();
      streamImagePromises.push(taskPromise);
    }
  };

  const genRunId = `loom-artifact-${randomUUID()}`;
  const chunks: string[] = [];
  let accumulated = "";
  let doneText: string | undefined;
  let lastStreamPushAt = 0;
  let lastPushedHtmlLen = 0;
  let pushedScriptStatus = false;

  const maybePushStreamingPreview = async (force = false): Promise<void> => {
    launchDeclaredStreamSlots(accumulated);
    if (!input.onStreamPreview) return;
    const now = Date.now();
    const inScriptTail = /<script\b[^>]*>(?![\s\S]*<\/script>)/i.test(accumulated);
    if (!force && now - lastStreamPushAt < STREAM_PREVIEW_THROTTLE_MS) return;
    const previewHtml = buildStreamingPreviewHtml(accumulated, resolvedImages, pendingImageSpecs);
    if (!previewHtml) return;
    const statusChangedToScript = inScriptTail && !pushedScriptStatus;
    if (!force && !statusChangedToScript && previewHtml.length === lastPushedHtmlLen) return;
    lastStreamPushAt = now;
    lastPushedHtmlLen = previewHtml.length;
    if (inScriptTail) pushedScriptStatus = true;
    await input.onStreamPreview({
      html: previewHtml,
      statusText: inScriptTail ? "正在编写交互逻辑…" : "正在设计生成…",
    });
  };

  const isAppUiStream =
    input.format === "webpage" &&
    ((input.webpageTrack !== undefined && input.webpageTrack !== "c-side-showcase") ||
      shouldAttachAppUiCraft(input.prompt, input.title));
  const instructions =
    input.format === "webpage"
      ? isAppUiStream
        ? buildAppGeneratorInstructions(HTML_GENERATOR_INSTRUCTIONS)
        : buildWebpageGeneratorInstructions(HTML_GENERATOR_INSTRUCTIONS)
      : buildSlidesGeneratorInstructions();
  const allowVision = input.allowVisionInput ?? true;
  const maxRefImages = input.format === "presentation" ? 5 : 4;
  const rawRefImages = (input.referenceTurnImages ?? []).slice(0, maxRefImages);
  const refImages: AgentInputImage[] =
    allowVision && rawRefImages.length > 0
      ? await Promise.all(
          rawRefImages.map(async (img) => {
            const normalized = await normalizeReferenceImageForModel(img.data, img.mimeType, 1024);
            const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
            const safeName = img.name.replace(/\.(webp|gif)$/i, `.${ext}`);
            return {
              name: safeName,
              mimeType: normalized.mimeType,
              data: normalized.data,
            };
          }),
        )
      : [];

  interface GeneratorPassDiag {
    readonly pass: "vision" | "text-fallback";
    readonly imageCount: number;
    readonly durationMs: number;
    readonly eventCounts: Record<string, number>;
    readonly textLen: number;
    readonly doneLen: number;
    readonly aborted: boolean;
    readonly preview: string;
  }

  const runGeneratorPass = async (
    withImages: readonly AgentInputImage[],
    overridePrompt?: string,
    options?: {
      readonly runIdSuffix?: string;
      readonly streamPreview?: boolean;
      readonly overrideInstructions?: string;
    },
  ): Promise<{ readonly rawOutput: string; readonly diag: GeneratorPassDiag }> => {
    chunks.length = 0;
    accumulated = "";
    doneText = undefined;
    const promptToSend = overridePrompt ?? input.builtPrompt;
    const instructionsToSend = options?.overrideInstructions ?? instructions;
    const enablePreview = options?.streamPreview ?? true;
    const passName: "vision" | "text-fallback" = withImages.length > 0 ? "vision" : "text-fallback";
    const suffix = options?.runIdSuffix ? `-${options.runIdSuffix}` : "";
    const passRunId =
      withImages.length > 0 ? `${genRunId}${suffix}` : `${genRunId}${suffix}-textfallback`;
    const startedAt = Date.now();
    const eventCounts: Record<string, number> = {};
    const needsCrispReasoning =
      input.runModel.provider === "grok-cli" ||
      (input.runModel.provider === "openai-codex" && withImages.length >= 2);
    const shouldCapThinkingLow =
      needsCrispReasoning &&
      input.runModel.thinkingLevel !== "off" &&
      input.runModel.thinkingLevel !== "minimal" &&
      input.runModel.thinkingLevel !== "low";
    const effectiveGeneratorModel: AgentRunModel = shouldCapThinkingLow
      ? { ...input.runModel, thinkingLevel: "low" }
      : input.runModel;
    // Bound a single hung attempt to 2 minutes of complete silence (no events at all) so a
    // stalled upstream connection triggers automatic retry instead of blocking for 5+ minutes.
    const passIdleTimeoutMs = process.env.VITEST ? 0 : 120_000;
    const passWatchdog =
      passIdleTimeoutMs > 0
        ? createIdleWatchdog(passIdleTimeoutMs, input.signal ? [input.signal] : [])
        : undefined;
    const passSignal = passWatchdog?.signal ?? input.signal;
    try {
      for await (const event of input.runtime.run(
        {
          botId: input.botId,
          threadId: passRunId,
          runId: passRunId,
          model: effectiveGeneratorModel,
          instructions: instructionsToSend,
          prompt: promptToSend,
          ...(withImages.length > 0 ? { currentTurnImages: [...withImages] } : {}),
          history: [],
          tools: [],
          allowSilentEmpty: false,
          usageOperationKind: "answer",
        },
        {
          operationId: passRunId,
          traceId: input.traceId ?? passRunId,
          spaceId: input.spaceId,
          userId: input.userId,
          botId: input.botId,
          runId: passRunId,
          ...(passSignal ? { signal: passSignal } : {}),
        },
      )) {
        passWatchdog?.touch();
        input.onActivity?.();
        eventCounts[event.type] = (eventCounts[event.type] ?? 0) + 1;
        if (event.type === "text" && event.text) {
          chunks.push(event.text);
          accumulated += event.text;
          if (enablePreview) {
            await maybePushStreamingPreview(false);
          } else {
            launchDeclaredStreamSlots(accumulated);
          }
        } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
          doneText = event.text;
        }
      }
    } finally {
      passWatchdog?.stop();
    }
    if (passWatchdog?.signal.aborted && !input.signal?.aborted) {
      throw new Error("Model stream stalled without output");
    }
    if (enablePreview) {
      await maybePushStreamingPreview(true);
    } else {
      launchDeclaredStreamSlots(accumulated);
    }
    const joined = chunks.join("");
    const rawOutput = joined.trim() ? joined : (doneText ?? "");
    return {
      rawOutput,
      diag: {
        pass: passName,
        imageCount: withImages.length,
        durationMs: Date.now() - startedAt,
        eventCounts,
        textLen: joined.length,
        doneLen: doneText?.length ?? 0,
        aborted: Boolean(input.signal?.aborted),
        preview: rawOutput.replace(/\s+/g, " ").slice(0, 180),
      },
    };
  };

  const totalDeckSlides = input.slideOutline?.slides.length ?? 0;
  const shouldPerSlideDeck =
    input.format === "presentation" &&
    Boolean(input.slideOutline && totalDeckSlides >= DECK_PARALLEL_MIN_SLIDES) &&
    !input.enableBatchedDeckInTests &&
    (!process.env.VITEST || Boolean(input.enablePerSlideDeckInTests));
  const shouldBatchDeck =
    !shouldPerSlideDeck &&
    input.format === "presentation" &&
    Boolean(input.slideOutline && totalDeckSlides >= DECK_BATCH_MIN_SLIDES) &&
    (!process.env.VITEST || Boolean(input.enableBatchedDeckInTests));
  const deckSplitAt = shouldBatchDeck ? Math.ceil(totalDeckSlides / 2) : 0;
  const slide1Inspection = input.deckImageInspectionsBySlide?.get(1);
  const slide1GeneratedImg = input.deckGeneratedImagesBySlide?.get(1);
  const slide1LayoutRefMeta = input.deckStructureRefsBySlide?.get(1);
  const slide1LayoutRefImg = input.deckStructureRefImagesBySlide?.get(1);
  const slide1ImageAuditBlock = [
    slide1Inspection
      ? [
          "",
          "<slide-1-generated-image-audit>",
          "第 1 页封面实际生成的图片已附在输入图第 1 张，**请务必看着真实生成图并严格按以下实测像素策略排版**（严禁强行假装透明、严禁盖住底部页码 01 / N）：",
          `- ${formatImageSurfaceDirective(slide1Inspection, pendingImageSpecs.find((s) => s.slot === input.deckImageSlotBySlide?.get(1))?.bgHex)}`,
          "</slide-1-generated-image-audit>",
        ].join("\n")
      : "",
    slide1LayoutRefMeta
      ? [
          "",
          "<slide-1-layout-reference>",
          `第 1 页封面专属构图参考图（「${slide1LayoutRefMeta.item.title}」）已附在输入图中：请直接吸收它的封面构图张力、标题比例、色块或底缘光晕节奏，颜色 100% 遵循本套 Deck DESIGN.md，打造让人眼前一亮的杂志/发布会级封面！`,
          "</slide-1-layout-reference>",
        ].join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const primaryPrompt = shouldPerSlideDeck
    ? `${buildDeckSlide1Prompt(input.builtPrompt, totalDeckSlides)}${slide1ImageAuditBlock}`
    : shouldBatchDeck
      ? `${buildDeckBatch1Prompt(input.builtPrompt, deckSplitAt, totalDeckSlides)}${slide1ImageAuditBlock}`
      : `${input.builtPrompt}${slide1ImageAuditBlock}`;

  const passDiags: GeneratorPassDiag[] = [];
  const baseSlide1Refs = shouldPerSlideDeck ? refImages.slice(0, 3) : refImages.slice(0, 4);
  const slide1RefImages: AgentInputImage[] = [];
  if (allowVision) {
    if (slide1GeneratedImg) slide1RefImages.push(slide1GeneratedImg);
    if (slide1LayoutRefImg) {
      const normalized = await normalizeReferenceImageForModel(
        slide1LayoutRefImg.data,
        slide1LayoutRefImg.mimeType,
        1024,
      ).catch(() => null);
      if (normalized) {
        const ext = normalized.mimeType === "image/png" ? "png" : "jpg";
        slide1RefImages.push({
          name: slide1LayoutRefImg.name.replace(/\.(webp|gif)$/i, `.${ext}`),
          mimeType: normalized.mimeType,
          data: normalized.data,
        });
      }
    }
    for (const r of baseSlide1Refs) {
      if (slide1RefImages.length >= 4) break;
      slide1RefImages.push(r);
    }
  }
  const firstPassOpts = shouldPerSlideDeck
    ? { runIdSuffix: "slide1", streamPreview: true }
    : shouldBatchDeck
      ? { runIdSuffix: "batch1", streamPreview: true }
      : undefined;
  const isTransientStreamErr = (err: unknown): boolean => {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return /TransientModelError|UND_ERR_SOCKET|other side closed|ECONNRESET|ETIMEDOUT|terminated|fetch failed|socket hang up|Model stream (?:idle timeout|stalled)|timed out|\b(?:502|503|504)\b|overloaded/i.test(
      msg,
    );
  };
  let firstPass: { readonly rawOutput: string; readonly diag: GeneratorPassDiag };
  try {
    firstPass = await runGeneratorPass(slide1RefImages, primaryPrompt, firstPassOpts);
  } catch (err) {
    if (!input.signal?.aborted && isTransientStreamErr(err)) {
      getLogger().warn("loom_artifact.first_pass_transient_retry", {
        format: input.format,
        model: `${input.runModel.provider}/${input.runModel.id}`,
        imageCount: slide1RefImages.length,
        error: err instanceof Error ? err.message : String(err),
      });
      await abortableDelay(1_500, input.signal);
      try {
        firstPass = await runGeneratorPass(slide1RefImages, primaryPrompt, {
          ...firstPassOpts,
          runIdSuffix: `${firstPassOpts?.runIdSuffix ?? "gen"}-retry1`,
        });
      } catch (retryErr) {
        if (!input.signal?.aborted && slide1RefImages.length > 0) {
          getLogger().warn("loom_artifact.vision_pass_failed_falling_back_text", {
            format: input.format,
            model: `${input.runModel.provider}/${input.runModel.id}`,
            imageCount: slide1RefImages.length,
            error: retryErr instanceof Error ? retryErr.message : String(retryErr),
          });
          firstPass = await runGeneratorPass([], primaryPrompt, {
            ...firstPassOpts,
            runIdSuffix: `${firstPassOpts?.runIdSuffix ?? "gen"}-textrecovery`,
          });
        } else {
          throw retryErr;
        }
      }
    } else if (!input.signal?.aborted && slide1RefImages.length > 0) {
      getLogger().warn("loom_artifact.vision_pass_error_falling_back_text", {
        format: input.format,
        model: `${input.runModel.provider}/${input.runModel.id}`,
        imageCount: slide1RefImages.length,
        error: err instanceof Error ? err.message : String(err),
      });
      firstPass = await runGeneratorPass([], primaryPrompt, {
        ...firstPassOpts,
        runIdSuffix: `${firstPassOpts?.runIdSuffix ?? "gen"}-textrecovery`,
      });
    } else {
      throw err;
    }
  }
  passDiags.push(firstPass.diag);
  let rawOutput = firstPass.rawOutput;
  let rawExtractedHtml = extractGeneratedArtifactHtml(rawOutput);

  if (!rawExtractedHtml && slide1RefImages.length > 0 && !input.signal?.aborted) {
    getLogger().warn("loom_artifact.vision_pass_empty_html_retrying_text", {
      format: input.format,
      model: `${input.runModel.provider}/${input.runModel.id}`,
      thinkingLevel: input.runModel.thinkingLevel ?? "default",
      promptLen: primaryPrompt.length,
      instructionsLen: instructions.length,
      diag: firstPass.diag,
    });
    const secondPass = await runGeneratorPass(
      [],
      primaryPrompt,
      shouldPerSlideDeck
        ? { runIdSuffix: "slide1", streamPreview: true }
        : shouldBatchDeck
          ? { runIdSuffix: "batch1", streamPreview: true }
          : undefined,
    );
    passDiags.push(secondPass.diag);
    rawOutput = secondPass.rawOutput;
    rawExtractedHtml = extractGeneratedArtifactHtml(rawOutput);
  }

  // Per-slide parallel authoring (Slide 1 shell + Slides 2..N in parallel with bounded concurrency):
  // every slide gets 100% dedicated attention, tailored SVG craft rules, and its own matched chart/diagram ref.
  if (shouldPerSlideDeck && rawExtractedHtml && input.slideOutline && !input.signal?.aborted) {
    const existingSlideCount = extractTopLevelSlideSections(rawExtractedHtml).length;
    if (existingSlideCount > 0 && existingSlideCount < totalDeckSlides) {
      const sharedCss = extractSharedHeadStyleForBatch(rawExtractedHtml);
      const svgCraftDirective = loadSlidesSvgCraftDirective();
      const pendingSlotById = new Map(pendingImageSpecs.map((s) => [s.slot, s] as const));
      // Keep ALL 3 style anchors available so Slides 2..N rotate through Anchor 1, Anchor 2
      // (bold color-block splits / giant numerals), and Anchor 3 (editorial geometry) instead of
      // only ever seeing the plainest cover anchor!
      const styleAnchorForSlides = refImages.slice(0, 3);

      if (input.onStreamPreview) {
        const previewHtml = buildStreamingPreviewHtml(
          rawExtractedHtml,
          resolvedImages,
          pendingImageSpecs,
        );
        if (previewHtml) {
          await input.onStreamPreview({
            html: previewHtml,
            statusText: `正在并发精雕第 ${existingSlideCount + 1}–${totalDeckSlides} 页…`,
          });
        }
      }

      const targetSlideNumbers: number[] = [];
      for (let num = existingSlideCount + 1; num <= totalDeckSlides; num += 1) {
        targetSlideNumbers.push(num);
      }

      const parallelResults: Array<{ readonly slideNumber: number; readonly rawOutput: string }> =
        [];
      const singleSlideInstructions = [
        "You are a Principal Presentation Designer authoring ONE single 1280×720 HTML5 slide with NO tools.",
        'OUTPUT FORMAT: Output ONLY `<style data-loom-slide-css="N">...</style>` (all slide-local classes prefixed `.sN-` or scoped to `[data-loom-slide="N"]`) followed immediately by ONE `<section class="loom-slide" data-loom-slide="N" data-slide="N" ...>...</section>`. Do NOT emit `<!DOCTYPE html>`, `<html>`, `<head>`, `<body>`, player HUD, `<script>`, or markdown prose.',
        'NEVER call any tools. Match the locked Deck DESIGN.md & shared CSS 100%. FLAGSHIP BORDERLESS EDITORIAL DISCIPLINE (Apple Keynote / Pentagram / Dieter Rams): (1) ONE SLIDE = ONE UNMISTAKABLE FOCAL POINT & AT MOST 2 ZONES — NEVER split a slide into 3 competing panels or stuff extra top-right subtitles & bottom tag rows; (2) ZERO UNNECESSARY BOXES, LINES & PILLS — NEVER wrap an SVG chart inside an outer border box, NEVER nest boxes inside boxes, keep visible 4-sided bordered rectangles to 0–2 MAX (prefer 0!), keep divider hairlines to <=2 MAX, and ZERO inline pill badges; (3) INVISIBLE 12-COLUMN GRID (`64px–1216px`) & 3:1 PROXIMITY LAW (`4–10px` tight inside semantic pairs, `24–32px` sibling gutters, `40–52px` between header & body; align sibling tops/bottoms cleanly without boxes); (4) TRUE "有繁有简": richness lives inside borderless high-craft SVG charts & hero photography, while chrome & typography stay calm, crisp (`400–500` CJK weight, 35–60% breathing space, zero frosted glass, zero colored left/top accent bars, zero ALL-CAPS English HUD eyebrows, >=200px bottom-right footer clearance).',
      ].join("\n");

      let completedCount = 0;
      const runOneSlide = async (slideNumber: number): Promise<void> => {
        if (input.signal?.aborted) return;
        const slide = input.slideOutline!.slides[slideNumber - 1];
        if (!slide) return;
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
        if (allowVision) {
          // 1. THIS slide's actual generated photo (if any) so layout respects real pixels
          if (generatedSlideImg) {
            slideImages.push(generatedSlideImg);
            attachedImageLabels.push(
              "【本页实际生成的配图】请亲眼观察它的边缘、主体重心与明暗，严格按下方像素实测策略排版",
            );
          }
          // 2. THIS slide's OWN category-matched layout/dataviz reference from our 1,079+968 library!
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
                `【本页专属版式构图参考图】（${structureRef?.item.title ?? "单页构图"}）请大胆吸收它的构图分割、色块张力、字号反差与留白节奏，配色 100% 换成 Deck DESIGN.md`,
              );
            }
          }
          // 3. Rotating deck-wide style anchor (cycles through Anchor 2, 3, 1 so bold color-blocks
          //    and monumental editorial typography reach every slide!)
          if (styleAnchorForSlides.length > 0) {
            const anchorIdx = slideNumber % styleAnchorForSlides.length;
            const anchorImg = styleAnchorForSlides[anchorIdx] ?? styleAnchorForSlides[0];
            if (anchorImg) {
              slideImages.push(anchorImg);
              attachedImageLabels.push(
                `【整套风格锚点 #${anchorIdx + 1}】保持全套统一视觉气场，大胆借用其大色块分割、巨型数字与排印张力`,
              );
            }
          }
        }

        // Dedicated Parallel SVG Authoring Lane (Phase 2):
        // Give complex data/architecture/timeline/comparison slides their OWN distraction-free
        // vector-crafting pass BEFORE HTML assembly so the model spends 100% attention on
        // optical geometry, 30° isometric depth, hairline scales, and clean typography.
        let preAuthoredSvg: string | undefined;
        const shouldRunDedicatedSvgPass =
          needsSvg &&
          Boolean(svgCraftDirective) &&
          (!process.env.VITEST || Boolean(input.enableDedicatedSvgInTests)) &&
          !input.signal?.aborted;
        if (shouldRunDedicatedSvgPass) {
          const svgRunId = `${genRunId}-s${slideNumber}-svg`;
          const isChart =
            slide.role === "metrics" ||
            slide.role === "trend" ||
            slide.archetype === "chart-focus" ||
            structureRef?.sourceKind === "dataviz";
          const targetViewBox =
            slide.archetype === "layered-stack" || slide.archetype === "timeline-rail"
              ? "0 0 1120 420"
              : "0 0 760 440";
          const svgPrompt = [
            `【独立 SVG 矢量精工任务 · 第 ${slideNumber} 页】`,
            `目标元素属性：\`${isChart ? 'data-loom-chart="1"' : 'data-loom-diagram="1"'}\` | 推荐 \`viewBox="${targetViewBox}"\` | 强制 \`<defs>\` ID 前缀：\`s${slideNumber}-\``,
            `页面标题：${slide.title}`,
            `核心论点：${slide.coreMessage}`,
            slide.visualAnchor ? `视觉主角构想：${slide.visualAnchor}` : "",
            structureBlueprint ? `结构蓝图：${structureBlueprint}` : "",
            slide.items.length > 0
              ? `要点数据：\n${slide.items.map((it, idx) => `${idx + 1}. ${it.label}：${it.detail}`).join("\n")}`
              : "",
            input.designSystemMarkdown?.trim()
              ? `<deck-design-md>\n${input.designSystemMarkdown.trim().slice(0, 2600)}\n</deck-design-md>`
              : "",
            `<slides-svg-craft-directive>\n${svgCraftDirective}\n</slides-svg-craft-directive>`,
            structureRef
              ? [
                  `附带可视化参考图（${structureRef.item.category ? `${structureRef.item.category} · ` : ""}${structureRef.item.title}）：`,
                  structureRef.item.descriptionEn
                    ? `- 参考工艺细节：${structureRef.item.descriptionEn}`
                    : structureRef.item.description
                      ? `- 参考工艺细节：${structureRef.item.description}`
                      : "",
                  `- **高保真还原要求**：请直接对照附带参考图，高度还原它的图表视觉质感与细节语言（如精细刻度标尺、分段圆弧/胶囊柱条、柔和梯度面积填充、斜纹基准对比带、双层焦点圆点与数值引线标注卡片、清晰的坐标与图例布局），同时把所有色值 100% 重着色为本套 Deck DESIGN.md 的 \`:root\` 色盘（善用主色 + 2–3 档不透明哑光灰阶拉开立体层次）。`,
                ]
                  .filter(Boolean)
                  .join("\n")
              : "",
            `现在请直接输出唯一一段完整的 \`<svg ...>...</svg>\`（不要输出任何 Markdown 围栏或解释文字）。大厂无框出版级工艺硬约束：① **严禁给整幅图表套外边框矩形卡片**——让坐标轴、图形与直接数据标注纯净落在透明画布上；② 图形舒展充盈 viewBox 84%–92%，高保真还原参考图的精细刻度、分段圆弧/胶囊柱条、柔和面积渐变或斜纹基准带；③ 节点面块用 **100% 不透明实色哑光面**（或无框纯排印+极细轴线），**严禁半透明脏灰磨砂框、模糊发光晕与节点左侧/顶部彩色装饰条**；④ 中文节点标题用 \`font-weight="500"\`（禁粗笨 700），85%–90% 保持纯粹中性灰阶，仅 1–2 处用本套强调色点睛；⑤ 任何落在连线/虚线上的标注必须垫与页底同色的实底 \`<rect>\` 防止线条穿字，所有 \`<text>\` 严格留在 \`viewBox\` 内边距 ≥24px、零重叠，中文图内全部用极简中文标签（禁英文科幻眉标）。`,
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
              else if (
                event.type === "done" &&
                typeof event.text === "string" &&
                event.text.trim()
              ) {
                svgDone = event.text;
              }
            }
            const rawSvg = svgChunks.join("").trim() || (svgDone ?? "").trim();
            const validated = extractValidStandaloneSlideSvg(rawSvg, slideNumber, slide.title);
            if (validated) {
              preAuthoredSvg = validated;
            }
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
          outline: input.slideOutline!,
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

        const runSinglePass = async (
          imgs: readonly AgentInputImage[],
          suffix: string,
        ): Promise<string> => {
          const singleRunId = `${genRunId}-s${slideNumber}${suffix}`;
          const effectiveModel: AgentRunModel =
            input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
              ? { ...input.runModel, thinkingLevel: "low" }
              : input.runModel;
          const localChunks: string[] = [];
          let localDone: string | undefined;
          for await (const event of input.runtime.run(
            {
              botId: input.botId,
              threadId: singleRunId,
              runId: singleRunId,
              model: effectiveModel,
              instructions: singleSlideInstructions,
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
            if (event.type === "text" && event.text) localChunks.push(event.text);
            else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
              localDone = event.text;
            }
          }
          return localChunks.join("").trim() || (localDone ?? "").trim();
        };

        try {
          let out = await runSinglePass(slideImages, "");
          let secs = extractTopLevelSlideSections(stripMarkdownFencesForBatchFragment(out));
          if (secs.length === 0 && slideImages.length > 0 && !input.signal?.aborted) {
            out = await runSinglePass([], "-textfallback");
            secs = extractTopLevelSlideSections(stripMarkdownFencesForBatchFragment(out));
          }
          if (secs.length > 0) {
            parallelResults.push({ slideNumber, rawOutput: out });
            launchDeclaredStreamSlots(out);
          }
        } catch (err) {
          getLogger().warn("loom_artifact.deck_single_slide_failed", {
            slideNumber,
            totalDeckSlides,
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          completedCount += 1;
          if (input.onStreamPreview && parallelResults.length > 0) {
            const partial = mergeParallelDeckSlidesHtml(rawExtractedHtml!, parallelResults);
            const previewHtml = buildStreamingPreviewHtml(
              partial.html,
              resolvedImages,
              pendingImageSpecs,
            );
            if (previewHtml) {
              await input.onStreamPreview({
                html: previewHtml,
                statusText: `已完成 ${existingSlideCount + completedCount} / ${totalDeckSlides} 页精雕…`,
              });
            }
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

      if (parallelResults.length > 0) {
        const merged = mergeParallelDeckSlidesHtml(rawExtractedHtml, parallelResults);
        if (merged.addedSlides > 0) {
          rawExtractedHtml = merged.html;
          getLogger().info("loom_artifact.deck_parallel_slides_merged", {
            shellSlides: existingSlideCount,
            addedSlides: merged.addedSlides,
            totalSlides: merged.totalSlides,
          });
        }
      }
    }
  }

  // Batch 2 for >=6-slide decks: inherit Batch 1's exact <style> & style anchors so slides
  // `splitAt+1..totalSlides` get the same high-craft attention budget without rushing.
  if (shouldBatchDeck && rawExtractedHtml && input.slideOutline && !input.signal?.aborted) {
    const batch1Slides = extractTopLevelSlideSections(rawExtractedHtml);
    if (batch1Slides.length > 0 && batch1Slides.length < totalDeckSlides) {
      const nextStartSlide = batch1Slides.length + 1;
      const effectiveSplitAt = Math.min(deckSplitAt, batch1Slides.length);
      if (input.onStreamPreview) {
        const previewHtml = buildStreamingPreviewHtml(
          rawExtractedHtml,
          resolvedImages,
          pendingImageSpecs,
        );
        if (previewHtml) {
          await input.onStreamPreview({
            html: previewHtml,
            statusText: `正在精工生成第 ${nextStartSlide}–${totalDeckSlides} 页…`,
          });
        }
      }
      const batch1SharedCss = extractSharedHeadStyleForBatch(rawExtractedHtml);
      const slideOutlineBlock =
        input.slideOutlineBlock?.trim() || formatSlideOutlineBlock(input.slideOutline);
      const batch2Prompt = buildDeckBatch2Prompt({
        title: input.title,
        prompt: input.prompt,
        designSystemMarkdown: input.designSystemMarkdown,
        slideOutlineBlock,
        pendingImageSlots: pendingImageSpecs,
        batch1SharedCss,
        splitAt: effectiveSplitAt,
        totalSlides: totalDeckSlides,
      });
      // Give Batch 2 the style anchors (up to 3) so visual identity stays locked across both halves.
      const batch2Images = refImages.slice(0, 3);
      const batch2Instructions = [
        "You are continuing Batch 2 of a high-craft 1280×720 HTML5 presentation deck with NO tools.",
        'OUTPUT FORMAT (OVERRIDES FULL-DOCUMENT RULE): Output ONLY a single `<style data-loom-batch="2">...</style>` block (defining every slide-specific class used in Batch 2) followed immediately by the `<section class="loom-slide" ...>...</section>` elements for the assigned slides. Do NOT emit `<!DOCTYPE html>`, `<html>`, `<head>`, `<body>`, player HUD, or `<script>`.',
        "NEVER call any tools, NEVER include markdown prose or code fences outside the HTML fragment.",
        "Every Batch 2 slide MUST match Batch 1's shared CSS tokens and attached style anchors, stay strictly inside 1280×720 with zero overflow, isolate chart/diagram SVG selectors (`svg[data-loom-chart]`, `svg[data-loom-diagram]`) so Lucide icons stay 20–24px, and avoid repetitive rounded white card walls when anchors are borderless editorial/keynote.",
      ].join("\n");
      try {
        const batch2Pass = await runGeneratorPass(batch2Images, batch2Prompt, {
          runIdSuffix: "batch2",
          streamPreview: false,
          overrideInstructions: batch2Instructions,
        });
        passDiags.push(batch2Pass.diag);
        let merged = mergeDeckBatchHtml(rawExtractedHtml, batch2Pass.rawOutput, nextStartSlide);
        if (merged.addedSlides === 0 && batch2Images.length > 0 && !input.signal?.aborted) {
          getLogger().warn("loom_artifact.deck_batch2_vision_empty_retrying_text", {
            model: `${input.runModel.provider}/${input.runModel.id}`,
            batch1Slides: batch1Slides.length,
            totalDeckSlides,
            diag: batch2Pass.diag,
          });
          const batch2Fallback = await runGeneratorPass([], batch2Prompt, {
            runIdSuffix: "batch2",
            streamPreview: false,
            overrideInstructions: batch2Instructions,
          });
          passDiags.push(batch2Fallback.diag);
          merged = mergeDeckBatchHtml(rawExtractedHtml, batch2Fallback.rawOutput, nextStartSlide);
        }
        if (merged.addedSlides > 0) {
          rawExtractedHtml = merged.html;
          getLogger().info("loom_artifact.deck_batched_generation_merged", {
            batch1Slides: batch1Slides.length,
            batch2AddedSlides: merged.addedSlides,
            totalSlides: merged.totalSlides,
          });
        } else {
          getLogger().warn("loom_artifact.deck_batch2_zero_slides", {
            batch1Slides: batch1Slides.length,
            totalDeckSlides,
          });
        }
      } catch (error) {
        getLogger().warn("loom_artifact.deck_batch2_failed_keeping_batch1", {
          batch1Slides: batch1Slides.length,
          totalDeckSlides,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  if (rawExtractedHtml) {
    launchDeclaredStreamSlots(rawExtractedHtml);
  }
  await Promise.allSettled(streamImagePromises);
  input.onActivity?.();

  const safeExtractedHtml =
    rawExtractedHtml ||
    (input.format === "webpage"
      ? buildEmergencyGoldenSkeletonHtml({
          title: input.title,
          prompt: input.prompt,
          track: input.webpageTrack ?? "c-side-showcase",
        })
      : null);

  if (!safeExtractedHtml) {
    getLogger().warn("loom_artifact.empty_html_failure", {
      format: input.format,
      model: `${input.runModel.provider}/${input.runModel.id}`,
      thinkingLevel: input.runModel.thinkingLevel ?? "default",
      promptLen: input.builtPrompt.length,
      instructionsLen: instructions.length,
      aborted: Boolean(input.signal?.aborted),
      passes: passDiags,
    });
    if (input.signal?.aborted) {
      throw new Error("HTML 页面生成已中止或超时，请重试。");
    }
    throw new Error("未能生成有效的 HTML 页面代码，请重试或补充需求描述。");
  }

  const finalizedStreamBody = finalizeDeclaredImageSlotsInHtml(
    safeExtractedHtml,
    resolvedImages,
    maxStreamSlots,
  );
  const withImagesBody =
    resolvedImages.size > 0
      ? injectResolvedImageSlotsIntoHtml(finalizedStreamBody, resolvedImages, pendingImageSpecs)
      : finalizedStreamBody;
  const postProcessedHtml = (
    await postProcessGeneratedWebpageHtml(withImagesBody, {
      designSystemText: input.designSystemMarkdown,
      track: input.format === "webpage" ? input.webpageTrack : undefined,
    }).catch(() => ({ html: withImagesBody }))
  ).html;
  const html =
    input.format === "presentation"
      ? injectAdaptiveDeckMotionIntoHtml(postProcessedHtml, {
          profile: selectDeckMotionProfile({
            prompt: input.prompt,
            deckAesthetic: input.slideOutline?.visualDirection?.deckAesthetic,
            deckMode: input.slideOutline?.mode,
          }),
        }).html
      : postProcessedHtml;

  return {
    html,
    rawExtractedHtml,
    resolvedImages,
    launchedImageTasks,
    refinedMediaDna,
    effectiveMediaImageRefs,
  };
}

const DESIGN_SYSTEM_SELECTOR_TIMEOUT_MS = 6_000;

function formatShortlistCandidateLine(index: number, item: DesignSystemAssetSummary): string {
  const tone = item.previewTheme?.isDark ? "dark" : "light";
  const facets = [
    ...(item.facets?.style ?? []).slice(0, 2),
    ...(item.facets?.domain ?? []).slice(0, 2),
  ]
    .filter(Boolean)
    .join("/");
  const summaryRaw =
    item.taxonomy?.visualSummary?.trim() ||
    item.description?.trim() ||
    item.descriptionEn?.trim() ||
    "";
  const clippedSummary = summaryRaw.replace(/\s+/g, " ").slice(0, 80);
  return `${index + 1}. [${item.id}] ${item.name} | ${tone}${facets ? ` | ${facets}` : ""}${clippedSummary ? ` | ${clippedSummary}` : ""}`;
}

function parseSelectedDesignSystemId(
  rawText: string,
  byId: ReadonlyMap<string, DesignSystemAssetSummary>,
): DesignSystemAssetSummary | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;
  const direct = byId.get(trimmed);
  if (direct) return direct;
  const bracketed = /\[([a-z0-9][a-z0-9._-]{2,80})\]/i.exec(trimmed);
  if (bracketed?.[1] && byId.has(bracketed[1])) {
    return byId.get(bracketed[1]);
  }
  for (const [id, item] of byId) {
    if (trimmed.includes(id)) return item;
  }
  return undefined;
}

/**
 * Selects a well-matched v4 Design System from the active space's library using a diverse shortlist
 * plus a fast semantic LLM choice (capped at 6s), with deterministic high-quality fallback so
 * auto-selection never collapses to `undefined` or picks an off-tone theme on unmapped topics.
 */
export async function selectAutoDesignSystemForArtifact(input: {
  readonly dataDir?: string;
  readonly spaceId?: string;
  readonly prompt: string;
  readonly title?: string;
  readonly track: WebpageTrack;
  readonly format: "webpage" | "presentation";
  readonly preferredMatchedId?: string;
  readonly runtime?: AgentRuntime;
  readonly runModel?: AgentRunModel;
  readonly botId?: string;
  readonly userId?: string;
  readonly signal?: AbortSignal;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly enableLlmInTests?: boolean;
}): Promise<DesignSystemAssetSummary | undefined> {
  const shortlist = buildV4DesignSystemShortlist({
    dataDir: input.dataDir,
    spaceId: input.spaceId,
    prompt: input.prompt,
    title: input.title,
    track: input.track,
    referenceStrategy: input.referenceStrategy,
    limit: 16,
  });
  if (shortlist.length === 0) return undefined;

  const byId = new Map<string, DesignSystemAssetSummary>(shortlist.map((s) => [s.id, s]));
  const fallback =
    (input.preferredMatchedId ? byId.get(input.preferredMatchedId) : undefined) ?? shortlist[0]!;

  const canUseLlm =
    Boolean(input.runtime && input.runModel) && (!process.env.VITEST || input.enableLlmInTests);
  if (!canUseLlm || !input.runtime || !input.runModel) {
    return fallback;
  }

  const candidateLines = shortlist.map((s, idx) => formatShortlistCandidateLine(idx, s)).join("\n");
  const selectorPrompt = [
    `产物类型：${input.format === "presentation" ? "HTML 演示文稿" : "交互网页"}（轨道=${input.track}）`,
    input.title ? `标题：${input.title}` : "",
    `用户需求：${input.prompt}`,
    "",
    "候选设计系统：",
    candidateLines,
    "",
    "请仅从上面候选列表中选出最契合该主题、阅读体验与审美气质的 1 套设计系统。",
    "规则：1) 历史、文化、科普、设计史等阅读叙事页面优先选择浅色/编辑排版风（light），除非用户明确要求深色；2) 仅输出所选候选方括号内的精确 id，不要输出其他解释文字。",
  ]
    .filter(Boolean)
    .join("\n");

  const runId = `loom-ds-pick-${randomUUID()}`;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), DESIGN_SYSTEM_SELECTOR_TIMEOUT_MS);

  try {
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId || "design-system-selector",
        threadId: runId,
        runId,
        model: input.runModel,
        instructions:
          "You are a design director choosing the single best-matching Design System ID from candidates. Reply with ONLY the chosen ID string.",
        prompt: selectorPrompt,
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: runId,
        traceId: runId,
        spaceId: input.spaceId || "default",
        userId: input.userId || "system",
        botId: input.botId || "design-system-selector",
        runId,
        signal: controller.signal,
      },
    )) {
      if (event.type === "text" && event.text) {
        chunks.push(event.text);
      } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    const rawReply = (doneText ?? chunks.join("")).trim();
    const matched = parseSelectedDesignSystemId(rawReply, byId);
    if (matched) {
      return matched;
    }
    if (rawReply) {
      console.warn(
        `[selectAutoDesignSystemForArtifact] unmapped model selection "${rawReply.slice(0, 60)}", using shortlist top candidate "${fallback.id}".`,
      );
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn(
      `[selectAutoDesignSystemForArtifact] selector failed (${msg}), using shortlist top candidate "${fallback.id}".`,
    );
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", onParentAbort);
  }

  return fallback;
}

/**
 * Ensures the applied Design System card exists on the project's canvas (reusing an existing
 * card with the same `designSystemId` if present) and creates a directed edge from that
 * Design System card to `targetCardId` (cleanly replacing any stale edge from another Design System).
 *
 * Shared by BOTH chat-triggered (`loom_generate_artifact`) and canvas-card-triggered
 * (`POST .../canvas/generate-artifact/jobs`) generation paths so every used Design System is
 * transparently materialized on canvas with visible connections.
 */
export async function ensureDesignSystemCardLinkedOnCanvas(input: {
  readonly canvasStore: LoomCanvasStore;
  readonly agentKey: string;
  readonly projectId: string;
  readonly asset: DesignSystemAsset;
  readonly targetCardId: string;
  readonly replaceExistingDesignSystemEdges?: boolean;
  readonly existingSnapshot?: LoomCanvasRecord;
}): Promise<{
  readonly nodeId: string;
  readonly revision: number;
  readonly projectId: string;
} | null> {
  const targetId = input.targetCardId.trim();
  if (!targetId || !input.asset.id.trim()) return null;
  const projectId = input.projectId.trim() || "default";
  const snapshot =
    input.existingSnapshot ?? (summarizeAsset(input.asset) as unknown as LoomJsonValue);
  const op: LoomCanvasRecord = {
    type: "add-design-system",
    designSystemId: input.asset.id,
    title: input.asset.name,
    designSystemSnapshot: snapshot,
    text: input.asset.markdown,
    targetCardIds: [targetId],
    replaceDesignSystemEdges: input.replaceExistingDesignSystemEdges ?? true,
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const snapshot = await input.canvasStore.getCanvasState(input.agentKey, projectId);
      const state = (snapshot.state ?? {}) as LoomCanvasRecord;
      const nextState = applyQueuedOp(state, op);
      if (!nextState) return null;

      const changes: LoomCanvasRecord = {};
      for (const [key, val] of Object.entries(nextState)) {
        if (state[key] !== val) {
          changes[key] = val;
        }
      }
      if (Object.keys(changes).length === 0) {
        const nodes = Array.isArray(nextState.workbenchBasicNodes)
          ? (nextState.workbenchBasicNodes as LoomCanvasRecord[])
          : [];
        const existing = nodes.find(
          (n) => n.kind === "design-system" && n.designSystemId === input.asset.id,
        );
        return {
          nodeId: typeof existing?.id === "string" ? existing.id : `ds-${input.asset.id}`,
          revision: snapshot.revision,
          projectId,
        };
      }

      const patched = await input.canvasStore.patchCanvasState({
        agentId: input.agentKey,
        projectId,
        changes,
        base: state,
        expectedRevision: snapshot.revision,
      });
      const lastAiEdit = nextState.loomLastAiEdit as { nodeIds?: unknown } | undefined;
      const dsNodeId =
        Array.isArray(lastAiEdit?.nodeIds) && typeof lastAiEdit.nodeIds[0] === "string"
          ? lastAiEdit.nodeIds[0]
          : `ds-${input.asset.id}`;
      return {
        nodeId: dsNodeId,
        revision: patched.revision,
        projectId,
      };
    } catch (error) {
      const isConflict =
        error instanceof Error && /conflict|revision|mismatch/i.test(error.message);
      if (!isConflict || attempt === 2) {
        return null;
      }
    }
  }
  return null;
}
