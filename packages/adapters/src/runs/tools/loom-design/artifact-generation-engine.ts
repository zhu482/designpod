import { randomUUID } from "node:crypto";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemDepth,
  DesignSystemGranularity,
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
  L1AppViewport,
  LoomImageSafeZone,
  LoomImageShotRole,
  LoomImageTreatment,
  LoomMediaCapabilities,
  LoomMediaTierPreference,
  LoomVideoSlotSpec,
  ResolvedAppReference,
  WebDesignReferenceResolution,
  WebpageTrack,
} from "@designpod/studio-engine/web-design";
import {
  buildAppGeneratorInstructions,
  buildArtDirectedImagePrompt,
  buildDeckShellOrchestratedInstructions,
  buildEmergencyGoldenSkeletonHtml,
  buildV4DesignSystemShortlistAsync,
  buildWebpageGeneratorInstructions,
  detectAppViewport,
  formatHydratedReferencePromptBlock,
  inferDeckReadingMode,
  injectAdaptiveDeckMotionIntoHtml,
  orchestrateWebpageL3,
  postProcessGeneratedWebpageHtml,
  resolveMotionRecipe,
  retrieveWebDesignReference,
  selectDeckMotionProfile,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import { normalizeReferenceImageForModel } from "../../../media/tool-result-image.js";
import type { DesignSystemMediaDna } from "./brand-media-director.js";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import { buildDeckImageSlotProtocol, buildDeckPromptHeader } from "./deck-prompt.js";
import {
  activateSlideInStreamingPreviewHtml,
  awaitSlideImageReady,
  buildDeckSlide1Prompt,
  DECK_PARALLEL_MIN_SLIDES,
  runParallelDeckSlidesAuthoring,
} from "./deck-slide-authoring.js";
import type { GeneratedImageSurfaceReport } from "./image-surface-probe.js";
import { formatImageSurfaceDirective } from "./image-surface-probe.js";
import {
  buildWebpageImageSlotProtocol,
  buildWebpageVideoSlotProtocol,
  normalizeReferenceImagesForL4Stream,
} from "./l4-media-orchestrator.js";
import type { ComplexSlideStructureRef } from "./presentation-pipeline.js";
import type { SlideOutline } from "./slide-outline.js";
import type { PersonalVisualAssetCandidate } from "./streaming-image-slots.js";
import {
  composeMediaReferencePaths,
  DEFAULT_MAX_STREAMING_IMAGE_SLOTS,
  extractDeclaredImageSlotsFromHtml,
  finalizeDeclaredImageSlotsInHtml,
  matchPersonalAssetForImageSlot,
  stageStyleReferenceImageForMedia,
  stampStreamingImageSlotIds,
} from "./streaming-image-slots.js";

export type LoomArtifactFormat = "webpage" | "presentation" | "document";

export { resolveDesignSystemFromCanvasState } from "../run-tools-loom-canvas-query.js";
export { upsertNodeOnCanvas } from "../run-tools-loom-shared.js";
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
  activateSlideInStreamingPreviewHtml,
  composeInFlightSlidePreviewHtml,
  extractSharedHeadStyleForBatch,
  extractTopLevelSlideSections,
  extractValidStandaloneSlideSvg,
  mergeParallelDeckSlidesHtml,
  replaceSingleSlideInDeckHtml,
  selectDedicatedSvgSlideNumbers,
  slideNeedsSvgCraft,
} from "./deck-slide-authoring.js";
export {
  type L1WebpageEntryResolution,
  previewFastL1WebsiteDesignSystemMatch,
  type ResolvedL1DesignSystemPayload,
  type ResolveL1WebpageEntryInput,
  resolveL1WebpageEntry,
} from "./l1-webpage-entry-resolver.js";
export {
  buildWebpageImageSlotProtocol,
  buildWebpageVideoSlotProtocol,
  extractDeclaredVideoSlotsFromHtml,
  type HydrateL4VideoSlotsInput,
  type HydrateL4VideoSlotsResult,
  hydrateDeclaredVideoSlotsForL4,
  normalizeReferenceImagesForL4Stream,
  stampDeclaredVideoSlotIds,
  toPersonalVisualAssetCandidates,
} from "./l4-media-orchestrator.js";
export {
  buildFallbackDeckDesignMarkdown,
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
export {
  finalizeDeclaredImageSlotsInHtml,
  type PersonalVisualAssetCandidate,
} from "./streaming-image-slots.js";
export {
  formatWebpageBlueprintMarkdown,
  formatWebpageBlueprintPromptBlock,
  type OrchestrateWebpageProcessInput,
  type OrchestrateWebpageProcessResult,
  orchestrateWebpageProcessMilestones,
  type PlanWebpageProcessInput,
  planWebpageProcessMilestones,
  shouldSkipWebpageProcessPlanner,
  type WebpageProcessPlanResult,
} from "./webpage-process-planner.js";

export interface ArtifactImageSpec {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly role?: "subject" | "atmosphere";
  readonly shotRole?: LoomImageShotRole;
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
  'STREAMING RENDER ORDER (MANDATORY): emit `<!DOCTYPE html><html lang="zh-CN"><head>` → immediately emit a compact 8-line `<!-- DP_DESIGN_PLAN ... -->` comment (风格基调 / 绝对忌讳 / 节奏分工 / `派出导演: visual=true|false, motion=true|false, svg=true|false`) → `<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>...</title><style>...</style></head><body>` FIRST, then emit semantic `<section id="sec-01" data-loom-motion-tier="subtle|signature|static">` blocks top-to-bottom (marking 1–2 climax sections `data-loom-motion-tier="signature"` for Stage 3 Motion Director unless the bound full DESIGN.md already owns all motion or the page is a simple/App UI), and put inline `<script>` ONLY right before `</body>`.',
  "DESIGN.md ARCHITECTURAL AUTHORITY (UNBREAKABLE): Whenever a bound `DESIGN.md` is provided, its layout skeleton (e.g. 50/50 split checkerboard, asymmetric Swiss grid, editorial monograph, crosshair framing), surface polarity, palette tokens, typography scale, border-radius discipline, and native motion are the SOLE visual & structural authority. Treat chat brief text strictly as product facts, copy, and features — NEVER collapse a distinctive bound `DESIGN.md` into a generic 6-band dark-hero / alternating-section AI template.",
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER include markdown prose or explanations outside the HTML.",
  'STRICT IMAGE & SVG SLOT RULE: NEVER hand-draw large decorative/illustration/device/portrait/scene inline `<svg>` (>120px or ≥8 primitives) — use `<img data-loom-image-prompt="..." data-loom-aspect="..." data-loom-bg-hex="..." data-loom-safe-zone="..." data-loom-placement="..." data-loom-intent="..." />` (omit fake `src="data:image/gif..."` placeholders; style the box with a calm ground-matched background) for photography/scenes, and `<i data-loom-icon="lucide:...">` for UI icons (≤48px). For precision technical blueprints, cutaways, architecture diagrams, or complex data charts on webpages, declare an EMPTY container `<div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="..."></div>` (max 2 per page) so Stage 3 Precision SVG Director authors a 4-layer engineered `<svg>` in-place.',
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

function lastTagIndex(text: string, regex: RegExp): number {
  let last = -1;
  for (const match of text.matchAll(regex)) {
    if (typeof match.index === "number") last = match.index;
  }
  return last;
}

function closeTruncatedHtmlTail(rawTail: string): string {
  // Strip any dangling markdown code fence left at the end of a truncated stream.
  let out = rawTail.replace(/\r?\n?`{1,3}\s*$/u, "").trimEnd();

  const lastStyleOpen = lastTagIndex(out, /<style(?:\s[^>]*)?>/gi);
  const lastStyleClose = lastTagIndex(out, /<\/style\s*>/gi);
  if (lastStyleOpen > lastStyleClose) {
    out += "\n</style>";
  }

  const lastScriptOpen = lastTagIndex(out, /<script(?:\s[^>]*)?>/gi);
  const lastScriptClose = lastTagIndex(out, /<\/script\s*>/gi);
  if (lastScriptOpen > lastScriptClose) {
    out += "\n</script>";
  }

  const hasHeadOpen = /<head(?:\s[^>]*)?>/i.test(out);
  const hasHeadClose = /<\/head\s*>/i.test(out);
  const hasBodyOpen = /<body(?:\s[^>]*)?>/i.test(out);
  if (hasHeadOpen && !hasHeadClose && !hasBodyOpen) {
    out += "\n</head>\n<body>";
  }

  const hasBodyNow = /<body(?:\s[^>]*)?>/i.test(out);
  const hasBodyClose = /<\/body\s*>/i.test(out);
  if (hasBodyNow && !hasBodyClose) {
    out += "\n</body>";
  }

  return `${out}\n</html>`;
}

/**
 * Returns true when an HTML generation stream failure is likely transient (socket drops, gateway
 * 502/503/504, overload, idle timeouts, or short-window HTTP 429 rate limiting) and safe to retry once.
 */
export function isTransientHtmlGenerationError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return /TransientModelError|UND_ERR_SOCKET|other side closed|ECONNRESET|ETIMEDOUT|terminated|fetch failed|socket hang up|Model stream (?:idle timeout|stalled)|timed out|\b(?:429|502|503|504)\b|rate[ _-]?limit|too many requests|resource_exhausted|overloaded/i.test(
    msg,
  );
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
  if (/<(body|head|div|section|main|style|script)[\s>]/i.test(tail)) {
    return closeTruncatedHtmlTail(tail);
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
  options?: { readonly activateLatestSlide?: boolean; readonly totalSlides?: number },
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

  if (options?.activateLatestSlide) {
    safeHtml = activateSlideInStreamingPreviewHtml(safeHtml, "latest", options.totalSlides).html;
  }

  return safeHtml;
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
  designSystem?: {
    readonly name: string;
    readonly markdown: string;
    readonly schemaVersion?: string | undefined;
    readonly depth?: DesignSystemDepth | undefined;
    readonly granularity?: DesignSystemGranularity | undefined;
  };
  requestedGranularity?: DesignSystemGranularity;
  appViewport?: L1AppViewport;
  autoMatchedAppRef?: ResolvedAppReference;
  hasUserReferenceImages?: boolean;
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
  // Prompt Cache-first prefix ordering:
  // 1) Pure static format/protocol prefix
  // 2) Project-stable authority (`DESIGN.md` up to 42K + habits + project constitution) — placed AHEAD
  //    of per-turn L3 skill slices so consecutive generations AND edit turns (`hasExistingContent=true`)
  //    keep the entire 18K–42K DESIGN.md prefix hot in KV Cache!
  // 3) Route/turn-scoped L3 specialist handbooks & deck header
  // 4) Volatile per-turn payload (title, user prompt, slide outline, design packet, slots, existing HTML)
  const staticPrefixLines: string[] = [];
  const projectStableLines: string[] = [];
  const l3TurnSkillLines: string[] = [];
  const dynamicTurnLines: string[] = [];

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

  const isAppReference =
    input.format === "webpage" &&
    (shouldAttachAppUiCraft(input.prompt, input.title) ||
      Boolean(input.autoMatchedAppRef) ||
      Boolean(refResolution && refResolution.track !== "c-side-showcase"));
  const resolvedAppViewport: L1AppViewport =
    input.appViewport ??
    input.autoMatchedAppRef?.viewport ??
    detectAppViewport(input.prompt, input.title);

  const l3 =
    input.format === "webpage"
      ? orchestrateWebpageL3({
          title: input.title,
          prompt: input.prompt,
          isAppUi: isAppReference,
          appViewport: resolvedAppViewport,
          ...(input.autoMatchedAppRef?.viewType
            ? { appViewType: input.autoMatchedAppRef.viewType as never }
            : {}),
          ...(input.autoMatchedAppRef?.components?.length
            ? { appRefComponents: input.autoMatchedAppRef.components }
            : {}),
          ...(input.autoMatchedAppRef?.craftBrief
            ? { appRefCraftBrief: input.autoMatchedAppRef.craftBrief }
            : {}),
          hasExistingContent: Boolean(input.existingContent?.trim()),
          hasUserReferenceImages: Boolean(input.hasUserReferenceImages),
          designSystem: input.designSystem,
          requestedGranularity: input.requestedGranularity,
          mediaCapabilities: input.mediaCapabilities,
          preferredTier: input.preferredTier,
          hasPendingVideoSlots: Boolean(input.pendingVideoSlots?.length),
        })
      : undefined;

  if (input.format === "presentation") {
    l3TurnSkillLines.push(
      ...buildDeckPromptHeader({
        slides: input.slides,
        mode: input.deckMode ?? inferDeckReadingMode(`${input.title}\n${input.prompt}`),
        hasOutline: Boolean(input.slideOutlineBlock?.trim()),
      }),
    );
  } else if (input.format === "document") {
    staticPrefixLines.push(
      "输出形态：结构清晰、文风自然的完整 Markdown 文档/故事，直接输出正文（首行以 `# 标题` 开头），不附带多余解释。",
    );
  } else if (isAppReference) {
    const viewportHeader =
      resolvedAppViewport === "mobile"
        ? "输出形态：移动端竖屏单列可运行 App 界面（390×844 优先，严禁桌面多栏后台表；主要触控目标 ≥ 44×44px，留顶部状态栏与底部安全区，0px 横向溢出）。"
        : "输出形态：桌面端可运行软件 / 工作台 / 仪表盘单页应用（1440×900 优先，信息层次清晰饱满、不套用营销官网落地页，窄屏自然重排 0px 横向溢出）。";
    const mediaNote = l3?.appNeedsGeneratedImages
      ? '3. 按需实图：确需人物、封面、专辑或沉浸氛围摄影时，优先用个人库真图或声明 `<img data-loom-image-prompt="..." data-loom-aspect="..." />`（最多 3 槽，画内零文字）；严禁用粗糙 SVG 或圆球冒充主视觉。'
      : "3. 零冗余生图：当前属于纯数据/效率工作台，无需插入无关摄影配图；靠排版、1px 细线、Lucide 图标与精细 SVG 微图表立质感。";
    staticPrefixLines.push(
      viewportHeader,
      [
        "应用统一工艺底线（皮肤与组件解耦，严格还原参考图，绝不乱发挥）：",
        '1. 标记与换肤：`<html>` 必须声明 `data-ui-surface="software-app"`；已绑统一 `DESIGN.md` 时原样贴入品牌 `:root` 经令牌桥接自动换肤，未绑定时严格按参考图提炼真实底色、字阶、圆角与对比度（≥ 4.5:1）写入 `:root`。',
        '2. 有组件直接拼、没组件照参考图画：命中的标准控件直接复用下文按需切入的无样式组件 CSS 与 `data-component`；未覆盖的特色区标 `data-component="Custom:..."` 并忠实还原参考图样式，绝不擅自加参考图没有的边框、角标或原生丑 `<select>`。',
        mediaNote,
        '4. 真交互与图标预水合：导航切换、实时搜索筛选、右侧滑出详情抽屉（Esc 关闭）与 Toast 全部写通真实 JS 状态；静态图标用 `<i data-loom-icon="lucide:...">`，JS 动态渲染图标必须克隆静态 `<template>` 预水合 SVG，严禁在 `<script>` 字符串里写未水合 `<i data-loom-icon>` 或 Emoji 图标。',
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
      ? "1. 风格锚定：严格执行本次绑定的设计系统与参考图极性、字体气质、字重与表面工艺，参考里没有的眉标/卡片框绝不强行补回；美学创意、中文可读底线与反 AI 味细则直接遵照系统指令中的「网页硬工程与中文排版底线（美学创意 · 反 AI 味 · 唯一常驻总纲）」。"
      : "1. 无参考兜底：结合系统指令总纲（美学创意、中文可读与反 AI 味）与按需骨架手册主动构图（打破默认左右分栏），锁定清晰的单一视觉主角、可读排版阶差与真实业务文案。";
    const mediaLaneNote = hasImageCapability
      ? '2. 视觉介质：具备实时并发生图能力，主视觉与章节配图优先用个人库真图或直接声明 `<img data-loom-image-prompt="..." />` 槽位（由 Stage ③ 视觉导演整组统筹大片回填）；严禁手绘大尺寸装饰插画/人物/场景 SVG；需要精密工程剖面、架构拓扑或复杂数据图表时，请留干净空盒 `<div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="..."></div>` 交由 Stage ③ 精密矢量导演四层精雕原位替换。'
      : '2. 视觉介质：当前为纯代码无图档，靠巨型排字、真实交互界面或规格档案撑场面，严禁用手绘装饰性大尺寸 SVG 或外链占位图；需要精密工程架构/数据图解时留空盒 `<div data-loom-svg-slot="svg-01" data-loom-aspect="16:9" data-loom-svg-brief="..."></div>` 交给 Stage ③ 精密矢量导演精雕。';

    staticPrefixLines.push(
      "输出形态：具备真实审美判断、清晰版式节奏与克制交互的响应式单页 HTML5 网页。",
      [
        "本次生成重点：",
        styleAuthorityNote,
        mediaLaneNote,
        "3. 交付硬门槛：首屏首帧立即可见（禁 opacity: 0 死坑）、文字零重叠碰撞、至少 1 处真实可操作交互、**必须落地流畅可见的动效（首屏入场、滚入 `IntersectionObserver` 逐幕揭示、悬停与状态切换过渡，严禁偷懒做成死静态页）**、390px 移动端 0px 横向溢出。",
        "4. 语言锁定：页面所有可见标题、导航、按钮、正文与交互文案必须严格跟随用户创作要求的语言（中文需求写自然中文，严禁因参考设计系统或配图提示词为英文而把页面写偏成英文）。",
      ].join("\n"),
    );
  }

  // Static media slot protocols belong in the cache-stable prefix.
  if (
    !input.pendingImageSlots?.length &&
    input.format === "webpage" &&
    input.mediaCapabilities?.hasImage &&
    input.preferredTier !== "code-only"
  ) {
    staticPrefixLines.push(
      buildWebpageImageSlotProtocol({
        isRouteAFull: Boolean(l3?.singleAuthorityLocked),
      }),
    );
  } else if (
    !input.pendingImageSlots?.length &&
    input.format === "presentation" &&
    !input.generatedImages?.length &&
    input.mediaCapabilities?.hasImage &&
    input.preferredTier !== "code-only"
  ) {
    staticPrefixLines.push(buildDeckImageSlotProtocol());
  }

  if (
    !input.pendingVideoSlots?.length &&
    input.format === "webpage" &&
    !isAppReference &&
    input.mediaCapabilities?.hasVideo &&
    input.preferredTier !== "code-only" &&
    input.preferredTier !== "image-only"
  ) {
    staticPrefixLines.push(buildWebpageVideoSlotProtocol());
  }

  // Route/turn-scoped L3 specialist handbooks sit AFTER project-stable `DESIGN.md` so edit turns
  // (where L3 clears full-page handbooks) still preserve KV Cache hits on the 18K–42K design spec.
  if (l3 && l3.skillBlocks.length > 0) {
    l3TurnSkillLines.push(...l3.skillBlocks);
  }

  // Project-stable authority (`DESIGN.md` + habits + project constitution).
  if (input.format !== "document" && hasExplicitL0DesignSystem && input.designSystem?.markdown) {
    const maxSpecChars = l3 ? l3.maxDesignSystemChars : 18_000;
    const clippedSpec = input.designSystem.markdown.trim().slice(0, maxSpecChars);
    const authorityNote = l3?.singleAuthorityLocked
      ? "本规范为完整整站/区块规范（`depth: full`，路线 A 唯一权威），请忠实执行其色彩、字阶、多幕骨架与**每一幕的原生动效内核（Motion Kernel / `@keyframes` / `IntersectionObserver` 滚入揭示 / 视差与微交互，严禁为了省字数删掉动效交付死静态页）**，仅按用户需求替换品牌、业务文案与真实配图："
      : "严格使用该规范中的主色、背景、卡片表面、字体、圆角与阴影纪律：";
    projectStableLines.push(
      `[必须严格遵循的用户设计系统规范：${input.designSystem.name}]\n${authorityNote}\n\`\`\`markdown\n${clippedSpec}\n\`\`\``,
    );
  }
  if (input.habitsPrompt?.trim()) {
    projectStableLines.push(input.habitsPrompt.trim());
  }
  if (input.projectConstitutionBlock?.trim()) {
    if (
      input.format === "webpage" &&
      !isAppReference &&
      hasExplicitL0DesignSystem &&
      input.designSystem?.name
    ) {
      projectStableLines.push(
        `[项目背景与品牌事实（仅作业务事实参考；其中任何旧视觉/配色/风格备注一律让位于上方已绑定的《${input.designSystem.name}》设计系统，严禁反向覆盖版式与色板）]\n${input.projectConstitutionBlock.trim()}`,
      );
    } else {
      projectStableLines.push(input.projectConstitutionBlock.trim());
    }
  }

  // Volatile per-turn payload comes LAST so Prompt Cache retains the entire prefix above.
  dynamicTurnLines.push(`产物标题：${input.title}`);
  dynamicTurnLines.push(`创作与修改要求：\n${input.prompt.trim()}`);
  if (input.format === "presentation" && input.slideOutlineBlock?.trim()) {
    dynamicTurnLines.push(input.slideOutlineBlock.trim());
  }
  if (input.designPacketBlock?.trim()) {
    dynamicTurnLines.push(input.designPacketBlock.trim());
  }

  // Recency-anchored visual & architectural authority arbitration: prevents verbose chat-agent
  // layout/color essays from flattening a real bound `DESIGN.md` into a generic 6-band AI template.
  if (
    input.format === "webpage" &&
    !isAppReference &&
    hasExplicitL0DesignSystem &&
    input.designSystem?.name
  ) {
    dynamicTurnLines.push(
      [
        `[架构与视觉权威最终仲裁（高优先级 · 严禁退化成通用六段 AI 模板）]`,
        `- 本页已绑定真实设计系统 **《${input.designSystem.name}》**${l3?.singleAuthorityLocked ? "（完整版 `depth: full` 唯一权威）" : ""}。`,
        `- **版式骨架、分栏几何（如无框悬浮暗室、50/50 棋盘格、瑞士网格、杂志跨页、直角/圆角纪律）、明暗极性、色板变量与字阶体系 100% 以《${input.designSystem.name}》为准**；上方「创作与修改要求」仅作为**产品事实、文案内容、价格参数与功能范围**来读取——如果其中混有泛泛的配色描写或常规模板描述，**一律服从《${input.designSystem.name}》的真实版式基因！**`,
        `- **看图对齐实感（视觉保真铁律）**：若随附了《${input.designSystem.name}》的封面实拍参考图，请目测严格对齐它的**顶栏轻重（原封面顶栏是无框极简就绝不硬加粗框胶囊遮挡首屏）、首屏主体是否无框悬浮在留白中、以及图文留白比例**。`,
        `- **绝不把摄影画框降级成文字指标卡**：凡是原规范里由产品大片、微距摄影画廊或双拼影像承载的区块（例如首屏下方 3 格硬件微距托盘），**一律保留干净的 \`<img data-loom-img-slot="..." data-loom-image-prompt="..." ... />\` 摄影槽位交由 Stage 3 视觉导演填真图**，严禁擅自改成纯文字数字/参数卡片墙！中文主标题务必拉足显示级字号与紧凑行高（字少、字狠、留白大），不要写成冗长解释句。`,
      ].join("\n"),
    );
  }

  if (
    refResolution &&
    (!l3 || l3.allowFallbackTokens || (!l3.singleAuthorityLocked && isL1VisualRef))
  ) {
    if (isL1VisualRef && input.hydratedRefs && input.hydratedRefs.length > 0) {
      dynamicTurnLines.push(formatHydratedReferencePromptBlock(input.hydratedRefs));
      if (refResolution.compactTokensBlock && (!l3 || l3.allowFallbackTokens)) {
        dynamicTurnLines.push(refResolution.compactTokensBlock);
      }
    } else if (!l3 || l3.allowFallbackTokens) {
      dynamicTurnLines.push(refResolution.promptBlock);
    }
  }

  const shouldInjectMotionRecipe = Boolean(l3?.enabledSkills.includes("signature-fx"));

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
    dynamicTurnLines.push(routed.promptBlock);
  }

  if (input.format !== "document" && input.generatedImages?.length) {
    const imageLines = input.generatedImages.map(
      (img, idx) =>
        `${idx + 1}. [${img.slot}] URL: \`${img.url}\`（画面说明：${img.prompt.slice(0, 120)}）`,
    );
    dynamicTurnLines.push(
      `[已为你准备好的真实配图资源（请直接以 <img src="..."> 嵌入页面对应位置，勿改写路径）]\n${imageLines.join("\n")}`,
    );
  }
  if (input.format !== "document" && input.pendingImageSlots?.length) {
    const slotLines = input.pendingImageSlots.map((spec, idx) => {
      if (input.format === "presentation") {
        const fit =
          spec.treatment === "cutout" || spec.treatment === "layered-depth" ? "contain" : "cover";
        return `${idx + 1}. 槽位 \`${spec.slot}\`（比例 ${spec.aspectRatio ?? "16:9"}，画面：${spec.prompt.slice(0, 120)}）→ 必须写为 \`<img data-loom-img-slot="${spec.slot}"${spec.treatment ? ` data-loom-treatment="${spec.treatment}"` : ""} alt="${spec.prompt.slice(0, 60)}" style="width:100%;height:100%;object-fit:${fit};display:block;" />\``;
      }
      return `${idx + 1}. 槽位 \`${spec.slot}\`（比例 ${spec.aspectRatio ?? "16:9"}，画面：${spec.prompt.slice(0, 120)}）→ 必须写为 \`<div data-loom-img-slot="${spec.slot}" style="aspect-ratio:${(spec.aspectRatio ?? "16:9").replace(":", "/")};width:100%;overflow:hidden;"></div>\``;
    });
    dynamicTurnLines.push(
      input.format === "presentation"
        ? `[后台正在并发绘制以下真实配图，完成后系统会自动原地无刷新淡入到对应槽位。请直接在幻灯片布局对应位置写入带 \`data-loom-img-slot\` 的 \`<img>\` 槽位（每页同一槽位仅 1 次），严禁虚构不存在的本地图片路径]\n${slotLines.join("\n")}`
        : `[后台正在并发绘制以下真实配图，完成后系统会自动原地无刷新淡入到对应槽位。请直接在网页布局对应位置写入带 \`data-loom-img-slot\` 的占位容器（给容器配好圆角、比例与优雅底色），严禁虚构不存在的本地图片路径]\n${slotLines.join("\n")}`,
    );
    if (
      input.format === "presentation" &&
      input.mediaCapabilities?.hasImage &&
      input.preferredTier !== "code-only"
    ) {
      dynamicTurnLines.push(buildDeckImageSlotProtocol());
    }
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
    dynamicTurnLines.push(
      `[后台正在并发渲染以下真实 AI 视频（含自动提取首帧 poster 与可选 ffmpeg 滚控拆帧），完成后系统会自动原地回填到对应槽位并刷新卡片。请按以下槽位规范编写容器与零黑屏兜底，严禁虚构不存在的本地视频路径]\n${videoLines.join("\n")}`,
    );
  }

  if (
    input.format !== "document" &&
    input.designSystem &&
    (!l3 || l3.allowReferenceImages) &&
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
      dynamicTurnLines.push(
        `[${isAppReference ? "应用界面视觉与工艺落地锚点" : "整站视觉与工艺落地锚点"}]\n${visualLines.join("\n")}`,
      );
    }
  }

  if (input.existingContent?.trim()) {
    const clipped =
      input.existingContent.length > EXISTING_SOURCE_MAX_CHARS
        ? `${input.existingContent.slice(0, EXISTING_SOURCE_MAX_CHARS)}\n<!-- truncated -->`
        : input.existingContent;
    const fenceLang = input.format === "document" ? "markdown" : "html";
    dynamicTurnLines.push(
      `[当前已有内容，请在其基础上按要求修改并输出完整更新后的成品]\n\`\`\`${fenceLang}\n${clipped}\n\`\`\``,
    );
  }

  return [
    ...staticPrefixLines,
    ...projectStableLines,
    ...l3TurnSkillLines,
    ...dynamicTurnLines,
  ].join("\n\n");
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
  readonly resolveSafeFilePath?: (relPath: string) => Promise<string>;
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
  /** Tier-1 personal library real product photos / brand logos eligible for 0ms direct slot fill. */
  readonly personalVisualAssets?: readonly PersonalVisualAssetCandidate[];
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
  readonly deckImagePromisesBySlide?: ReadonlyMap<number, Promise<void>>;
  readonly deckGeneratedImagesBySlide?: ReadonlyMap<number, AgentInputImage>;
  readonly deckImageInspectionsBySlide?: ReadonlyMap<number, GeneratedImageSurfaceReport>;
  readonly maxStreamSlots?: number;
  /**
   * When true on non-App webpages, personal library assets still hydrate at 0ms during streaming
   * while AI-generated slots defer to Stage 3 Visual Director for cohesive whole-page art direction.
   */
  readonly deferMultiSlotImagesForVisualDirector?: boolean;
  readonly enableStreamSlotsInTests?: boolean;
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
  const isAppUiStream =
    input.format === "webpage" &&
    ((input.webpageTrack !== undefined && input.webpageTrack !== "c-side-showcase") ||
      shouldAttachAppUiCraft(input.prompt, input.title));
  const appMediaL3 = isAppUiStream
    ? orchestrateWebpageL3({
        title: input.title,
        prompt: input.prompt,
        isAppUi: true,
        mediaCapabilities: input.mediaCapabilities,
        preferredTier: input.effectiveMediaTier === "code-only" ? "code-only" : undefined,
      })
    : undefined;
  const maxStreamSlots =
    input.maxStreamSlots ??
    (isAppUiStream
      ? appMediaL3?.appNeedsGeneratedImages
        ? 3
        : 0
      : DEFAULT_MAX_STREAMING_IMAGE_SLOTS);
  const resolvedImages = input.resolvedImages ?? new Map<string, string>();
  const pendingImageSpecs = input.pendingImageSpecs ?? [];
  const personalVisualAssets = input.personalVisualAssets ?? [];
  const usedPersonalAssetUrls = new Set<string>();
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
    (!isAppUiStream || Boolean(appMediaL3?.appNeedsGeneratedImages)) &&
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
    const canFillPersonal = personalVisualAssets.length > 0;
    if (!canFillPersonal && (!canGenerateStreamImages || !input.mediaHost)) return;
    const scanCap = Math.max(maxStreamSlots, canFillPersonal ? personalVisualAssets.length : 0);
    if (scanCap <= 0) return;
    const declared = extractDeclaredImageSlotsFromHtml(htmlSoFar, scanCap);
    for (const slotSpec of declared) {
      if (launchedStreamSlotIds.has(slotSpec.slot)) {
        continue;
      }
      // Tier-1 L4 Priority: 0ms direct-fill from user's real product photos / brand logos before AI image gen.
      const matchedPersonal = canFillPersonal
        ? matchPersonalAssetForImageSlot(slotSpec, personalVisualAssets, usedPersonalAssetUrls)
        : undefined;
      if (matchedPersonal) {
        launchedStreamSlotIds.add(slotSpec.slot);
        usedPersonalAssetUrls.add(matchedPersonal.url);
        resolvedImages.set(slotSpec.slot, matchedPersonal.url);
        void input.onImageSlotReady?.({ slot: slotSpec.slot, url: matchedPersonal.url });
        continue;
      }
      if (
        !canGenerateStreamImages ||
        !input.mediaHost ||
        launchedImageTasks.length >= maxStreamSlots
      ) {
        continue;
      }
      if (
        input.deferMultiSlotImagesForVisualDirector &&
        input.format === "webpage" &&
        !isAppUiStream
      ) {
        continue;
      }
      const host = input.mediaHost;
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
              ...(slotSpec.shotRole ? { shotRole: slotSpec.shotRole } : {}),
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
              ...(slotSpec.shotRole ? { shotRole: slotSpec.shotRole } : {}),
              ...(slotSpec.treatment ? { treatment: slotSpec.treatment } : {}),
              ...(slotSpec.cutout ? { cutout: true } : {}),
              ...(slotSpec.bgHex ? { bgHex: slotSpec.bgHex } : {}),
            },
            taskId: task.taskId,
          });
          const done = await host.mediaService.waitForTask(task.taskId, 45_000);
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
    const isPresentation = input.format === "presentation";
    const plannedTotalSlides = input.slideOutline?.slides.length;
    const previewHtml = buildStreamingPreviewHtml(
      accumulated,
      resolvedImages,
      pendingImageSpecs,
      isPresentation
        ? {
            activateLatestSlide: true,
            ...(plannedTotalSlides ? { totalSlides: plannedTotalSlides } : {}),
          }
        : undefined,
    );
    if (!previewHtml) return;
    const statusChangedToScript = inScriptTail && !pushedScriptStatus;
    if (!force && !statusChangedToScript && previewHtml.length === lastPushedHtmlLen) return;
    lastStreamPushAt = now;
    lastPushedHtmlLen = previewHtml.length;
    if (inScriptTail) pushedScriptStatus = true;
    const activeSlide = isPresentation
      ? activateSlideInStreamingPreviewHtml(previewHtml, "latest", plannedTotalSlides)
          .activeSlideNumber
      : undefined;
    const slideLabel =
      isPresentation && activeSlide
        ? plannedTotalSlides
          ? `正在绘制第 ${activeSlide} / ${plannedTotalSlides} 页…`
          : `正在绘制第 ${activeSlide} 页…`
        : "正在设计生成…";
    await input.onStreamPreview({
      html: previewHtml,
      statusText: inScriptTail ? "正在编写交互逻辑…" : slideLabel,
    });
  };

  const deckMotionEnabled =
    input.format === "presentation"
      ? selectDeckMotionProfile({
          prompt: input.prompt,
          deckAesthetic: input.slideOutline?.visualDirection?.deckAesthetic,
          deckMode: input.slideOutline?.mode,
          designSystemMarkdown: input.designSystemMarkdown,
        }) !== "none"
      : false;
  const instructions =
    input.format === "webpage"
      ? isAppUiStream
        ? buildAppGeneratorInstructions(HTML_GENERATOR_INSTRUCTIONS)
        : buildWebpageGeneratorInstructions(HTML_GENERATOR_INSTRUCTIONS)
      : buildDeckShellOrchestratedInstructions({ enableMotionCraft: deckMotionEnabled });
  const allowVision = input.allowVisionInput ?? true;
  const maxRefImages = input.format === "presentation" ? 5 : 4;
  const rawRefImages = (input.referenceTurnImages ?? []).slice(0, maxRefImages);
  const refImages: AgentInputImage[] =
    allowVision && rawRefImages.length > 0
      ? await normalizeReferenceImagesForL4Stream(rawRefImages, maxRefImages, { maxEdge: 1024 })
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
    const passSignal = input.signal;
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
    (!process.env.VITEST || Boolean(input.enablePerSlideDeckInTests));

  // Wait ONLY for Slide 1 cover image (0ms when Slide 1 has no image or personal photo filled it);
  // Slides 2..N await only their own per-slide promises inside deck-slide-authoring.ts!
  if (input.format === "presentation") {
    await awaitSlideImageReady(input.deckImagePromisesBySlide, 1, input.signal);
  }

  const slide1Inspection = input.deckImageInspectionsBySlide?.get(1);
  const slide1GeneratedImg = input.deckGeneratedImagesBySlide?.get(1);
  const slide1LayoutRefMeta = input.deckStructureRefsBySlide?.get(1);
  const slide1LayoutRefImg = input.deckStructureRefImagesBySlide?.get(1);
  const slide1ImageAuditBlock = [
    slide1Inspection
      ? [
          "",
          "<slide-1-generated-image-audit>",
          "第 1 页封面实际生成的图片已附在输入图第 1 张，请结合真实生成图并严格按下方像素策略排版（禁盖住底部页码 01 / N）：",
          `- ${formatImageSurfaceDirective(slide1Inspection, pendingImageSpecs.find((s) => s.slot === input.deckImageSlotBySlide?.get(1))?.bgHex)}`,
          "</slide-1-generated-image-audit>",
        ].join("\n")
      : "",
    slide1LayoutRefMeta
      ? [
          "",
          "<slide-1-layout-reference>",
          `第 1 页封面专属构图参考图（「${slide1LayoutRefMeta.item.title}」）已附在输入图中：吸收其封面构图张力、标题比例与留白节奏，颜色 100% 遵循本套 Deck DESIGN.md。`,
          "</slide-1-layout-reference>",
        ].join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const primaryPrompt = shouldPerSlideDeck
    ? `${buildDeckSlide1Prompt(input.builtPrompt, totalDeckSlides)}${slide1ImageAuditBlock}`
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
    : undefined;
  let firstPass: { readonly rawOutput: string; readonly diag: GeneratorPassDiag };
  try {
    firstPass = await runGeneratorPass(slide1RefImages, primaryPrompt, firstPassOpts);
  } catch (err) {
    if (!input.signal?.aborted && isTransientHtmlGenerationError(err)) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const isRateLimit = /\b429\b|rate[ _-]?limit|too many requests|resource_exhausted/i.test(
        errMsg,
      );
      getLogger().warn("loom_artifact.first_pass_transient_retry", {
        format: input.format,
        model: `${input.runModel.provider}/${input.runModel.id}`,
        imageCount: slide1RefImages.length,
        isRateLimit,
        error: errMsg,
      });
      await abortableDelay(isRateLimit ? 2_500 : 1_500, input.signal);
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
      shouldPerSlideDeck ? { runIdSuffix: "slide1", streamPreview: true } : undefined,
    );
    passDiags.push(secondPass.diag);
    rawOutput = secondPass.rawOutput;
    rawExtractedHtml = extractGeneratedArtifactHtml(rawOutput);
  }

  // Modular L4 per-slide parallel authoring (Slide 1 shell + Slides 2..N at 6x concurrency,
  // non-image slides start in 0ms, image slides await only their own slot promise).
  if (shouldPerSlideDeck && rawExtractedHtml && input.slideOutline && !input.signal?.aborted) {
    if (input.onStreamPreview) {
      const previewHtml = buildStreamingPreviewHtml(
        rawExtractedHtml,
        resolvedImages,
        pendingImageSpecs,
      );
      if (previewHtml) {
        await input.onStreamPreview({
          html: previewHtml,
          statusText: `正在并发精雕第 2–${totalDeckSlides} 页…`,
        });
      }
    }
    rawExtractedHtml = await runParallelDeckSlidesAuthoring({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      ...(input.traceId ? { traceId: input.traceId } : {}),
      genRunId,
      title: input.title,
      prompt: input.prompt,
      ...(input.designSystemMarkdown ? { designSystemMarkdown: input.designSystemMarkdown } : {}),
      slideOutline: input.slideOutline,
      slide1ShellHtml: rawExtractedHtml,
      refImages,
      allowVision,
      pendingImageSpecs,
      ...(input.deckStructureBlueprints
        ? { deckStructureBlueprints: input.deckStructureBlueprints }
        : {}),
      ...(input.deckStructureRefImagesBySlide
        ? { deckStructureRefImagesBySlide: input.deckStructureRefImagesBySlide }
        : {}),
      ...(input.deckStructureRefsBySlide
        ? { deckStructureRefsBySlide: input.deckStructureRefsBySlide }
        : {}),
      ...(input.deckImageSlotBySlide ? { deckImageSlotBySlide: input.deckImageSlotBySlide } : {}),
      ...(input.deckImagePromisesBySlide
        ? { deckImagePromisesBySlide: input.deckImagePromisesBySlide }
        : {}),
      ...(input.deckGeneratedImagesBySlide
        ? { deckGeneratedImagesBySlide: input.deckGeneratedImagesBySlide }
        : {}),
      ...(input.deckImageInspectionsBySlide
        ? { deckImageInspectionsBySlide: input.deckImageInspectionsBySlide }
        : {}),
      ...(input.enableDedicatedSvgInTests
        ? { enableDedicatedSvgInTests: input.enableDedicatedSvgInTests }
        : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.onActivity ? { onActivity: input.onActivity } : {}),
      onSlideRawOutput: (rawSlideOut) => {
        launchDeclaredStreamSlots(rawSlideOut);
      },
      ...(input.onStreamPreview
        ? {
            onPartialMerged: async (mergedHtml, completedTotal, total, meta) => {
              const previewHtml = buildStreamingPreviewHtml(
                mergedHtml,
                resolvedImages,
                pendingImageSpecs,
              );
              if (previewHtml) {
                const shortTitle = meta?.activeSlideTitle?.trim().slice(0, 14);
                const statusText = meta
                  ? meta.isStreamingSlide
                    ? `正在绘制第 ${meta.activeSlideNumber} / ${total} 页${shortTitle ? ` · ${shortTitle}` : ""}…`
                    : `已完成 ${completedTotal} / ${total} 页 · 第 ${meta.activeSlideNumber} 页${shortTitle ? ` ${shortTitle}` : ""}`
                  : `已完成 ${completedTotal} / ${total} 页精雕…`;
                await input.onStreamPreview!({
                  html: previewHtml,
                  statusText,
                });
              }
            },
          }
        : {}),
    });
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
            designSystemMarkdown: input.designSystemMarkdown,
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
  const shortlist = await buildV4DesignSystemShortlistAsync({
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
      getLogger().warn("loom_artifact.auto_ds_selector_unmapped", {
        rawReply: rawReply.slice(0, 60),
        fallbackId: fallback.id,
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    getLogger().warn("loom_artifact.auto_ds_selector_failed", {
      error: msg,
      fallbackId: fallback.id,
    });
  } finally {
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
