import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DesignSystemAsset } from "@loom/contracts/design-system";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import {
  listArtifactVersions,
  recordArtifactVersion,
  toCanvasVersionSnapshot,
} from "@loom/engine/artifact-versions";
import {
  buildWebReferenceCraftBrief,
  deriveWebAntiPatternRedLines,
} from "@loom/engine/inspiration/web-grounding-core";
import { getLoomMediaModelsCatalog } from "@loom/engine/media/models";
import type {
  HydratedInspirationReference,
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
  LoomMediaTierPreference,
  LoomVideoSlotSpec,
  ReferenceFidelityTarget,
  ResolvedArtifactVideoAsset,
  WebDesignReferenceResolution,
} from "@loom/engine/web-design";
import {
  auditAiSlopSignals,
  auditReferenceFidelity,
  auditRenderedPresentationHtml,
  auditRenderedWebpageHtml,
  buildArtDirectedImagePrompt,
  buildArtDirectedVideoPrompt,
  buildEmergencyGoldenSkeletonHtml,
  buildWebpageGeneratorInstructions,
  extractVideoPosterAndFrames,
  formatHydratedReferencePromptBlock,
  hydrateInspirationReferences,
  injectResolvedVideoSlotsIntoHtml,
  loadOptionalWebCraftAddons,
  postProcessGeneratedWebpageHtml,
  resolveEffectiveMediaTier,
  resolveMotionRecipe,
  retrieveWebDesignReference,
} from "@loom/engine/web-design";
import type { AgentInputImage } from "@opendesignbot/adapter-kit";
import { createIdleWatchdog } from "../../models/model-oneshot.js";
import type { RunContext } from "../assembly/run-context.js";
import { auditAndPolishRenderedArtifact } from "./loom-design/artifact-visual-loop.js";
import {
  collectBrandImageReferencePaths,
  extractDesignSystemMediaDna,
  planBrandCoherentImageSpecs,
} from "./loom-design/brand-media-director.js";
import { resolveDesignPacketForArtifact } from "./loom-design/design-packet.js";
import {
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
  persistProjectDesignSystemIfUnset,
} from "./loom-design/project-constitution.js";
import {
  composeMediaReferencePaths,
  extractDeclaredImageSlotsFromHtml,
  finalizeDeclaredImageSlotsInHtml,
  stageStyleReferenceImageForMedia,
  stampStreamingImageSlotIds,
} from "./loom-design/streaming-image-slots.js";
import {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  extractPreservedImageUrlsFromHtml,
  parseArtifactEditMode,
  parseSurgicalPatchBlocks,
  SURGICAL_PATCH_INSTRUCTIONS,
  shouldUseSurgicalPatch,
} from "./loom-design/surgical-patch.js";
import type { VisualEvaluationResult } from "./loom-design/visual-evaluator.js";
import {
  loadLocalImageFileBytes,
  prepareDesignSystemReferenceImages,
} from "./loom-design/visual-tool-results.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  claimPrecreatedCanvasCard,
  discardSupersededPrecreatedCard,
  findExistingCardIdByPath,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveLoomWorkspacePathForRun,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const ARTIFACT_IDLE_TIMEOUT_MS = 300_000;
const ARTIFACT_VIDEO_INITIAL_WAIT_MS = 15_000;
const MAX_BACKGROUND_ARTIFACT_IMAGES = 3;
const MAX_BACKGROUND_ARTIFACT_VIDEOS = 2;
const EXISTING_SOURCE_MAX_CHARS = 60_000;

interface ArtifactImageSpec {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly role?: "subject" | "atmosphere";
}

interface GeneratedArtifactImageRef {
  readonly slot: string;
  readonly prompt: string;
  readonly url: string;
  readonly path: string;
}

function parseArtifactImageSpecs(raw: unknown): ArtifactImageSpec[] {
  if (!Array.isArray(raw)) return [];
  const specs: ArtifactImageSpec[] = [];
  for (let i = 0; i < raw.length && specs.length < MAX_BACKGROUND_ARTIFACT_IMAGES; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
    if (!prompt) continue;
    const slot =
      typeof obj.slot === "string" && obj.slot.trim()
        ? obj.slot.trim()
        : `image-${specs.length + 1}`;
    const aspectRatio =
      typeof obj.aspect_ratio === "string" && obj.aspect_ratio.trim()
        ? obj.aspect_ratio.trim()
        : typeof obj.aspectRatio === "string" && obj.aspectRatio.trim()
          ? obj.aspectRatio.trim()
          : undefined;
    const rawRole = typeof obj.role === "string" ? obj.role.trim().toLowerCase() : "";
    const role = rawRole === "atmosphere" || rawRole === "subject" ? rawRole : undefined;
    specs.push({
      slot,
      prompt,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(role ? { role } : {}),
    });
  }
  return specs;
}

export function parseArtifactMediaTier(raw: unknown): LoomMediaTierPreference {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (
    value === "code-only" ||
    value === "image-only" ||
    value === "full-media" ||
    value === "auto"
  ) {
    return value;
  }
  return "auto";
}

export function parseArtifactVideoSpecs(raw: unknown): LoomVideoSlotSpec[] {
  if (!Array.isArray(raw)) return [];
  const specs: LoomVideoSlotSpec[] = [];
  for (let i = 0; i < raw.length && specs.length < MAX_BACKGROUND_ARTIFACT_VIDEOS; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
    if (!prompt) continue;
    const slot =
      typeof obj.slot === "string" && obj.slot.trim()
        ? obj.slot.trim()
        : `video-${specs.length + 1}`;
    const aspectRatio =
      typeof obj.aspect_ratio === "string" && obj.aspect_ratio.trim()
        ? obj.aspect_ratio.trim()
        : typeof obj.aspectRatio === "string" && obj.aspectRatio.trim()
          ? obj.aspectRatio.trim()
          : undefined;
    const rawDuration =
      typeof obj.duration === "number" && Number.isFinite(obj.duration)
        ? Math.max(3, Math.min(15, Math.round(obj.duration)))
        : typeof obj.length === "number" && Number.isFinite(obj.length)
          ? Math.max(3, Math.min(15, Math.round(obj.length)))
          : undefined;
    const rawRole = typeof obj.role === "string" ? obj.role.trim().toLowerCase() : "";
    const role = rawRole === "scroll-scrub" || rawRole === "ambient-loop" ? rawRole : undefined;
    specs.push({
      slot,
      prompt,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(rawDuration ? { duration: rawDuration } : {}),
      ...(role ? { role } : {}),
    });
  }
  return specs;
}

function deriveWorkspaceRootFromSafePath(absPath: string, relPath: string): string | null {
  const cleanRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const relSegments = cleanRel.split("/").filter(Boolean);
  if (relSegments.length === 0) return null;
  let cursor = path.resolve(absPath);
  for (let i = relSegments.length - 1; i >= 0; i--) {
    if (path.basename(cursor) !== relSegments[i]) {
      return null;
    }
    cursor = path.dirname(cursor);
  }
  return cursor;
}

function encodeWorkspaceFileUrl(agentId: string, relPath: string): string {
  const cleanPath = relPath.replace(/^\/+/, "");
  const encodedPath = cleanPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

export type LoomArtifactFormat = "webpage" | "presentation" | "document";

const activeBackgroundArtifactJobs = new Set<Promise<void>>();

/** Wait for all in-flight background artifact generation jobs to settle (used by tests & shutdown). */
export async function waitForBackgroundArtifactJobs(): Promise<void> {
  while (activeBackgroundArtifactJobs.size > 0) {
    await Promise.allSettled([...activeBackgroundArtifactJobs]);
  }
}

export function normalizeLoomArtifactFormat(raw: unknown): LoomArtifactFormat {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "presentation" || value === "ppt" || value === "slides" || value === "deck") {
    return "presentation";
  }
  if (
    value === "document" ||
    value === "doc" ||
    value === "story" ||
    value === "markdown" ||
    value === "md" ||
    value === "text" ||
    value === "note" ||
    value === "article"
  ) {
    return "document";
  }
  return "webpage";
}

function slugifyFilePart(raw: string, fallback: string): string {
  const clean = raw
    .normalize("NFKC")
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || fallback;
}

function normalizeArtifactPath(
  rawPath: string | undefined,
  format: LoomArtifactFormat,
): string | undefined {
  if (!rawPath) return undefined;
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || /[\0\r\n]/.test(normalized)) return undefined;
  const segments = normalized.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) return undefined;
  if (format === "document") {
    return /\.(?:md|markdown|txt)$/i.test(normalized) ? normalized : `${normalized}.md`;
  }
  return /\.html?$/i.test(normalized) ? normalized : `${normalized}.html`;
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

const HTML_GENERATOR_INSTRUCTIONS = [
  "You are a dedicated high-speed, text-only HTML5 visual design & presentation generator for Loom Canvas with NO tools.",
  "Output ONLY one complete, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>.",
  'STREAMING RENDER ORDER (MANDATORY): emit `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>...</title><style>...</style></head><body>` FIRST (putting ALL CSS inside `<head><style>` BEFORE `<body>`), then emit `<header>` and each semantic `<section>` strictly top-to-bottom in visual reading order, and put any inline `<script>` ONLY at the very end right before `</body>`.',
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER include markdown prose or explanations outside the HTML.",
  'STRICT SVG RULE: NEVER hand-draw large decorative/illustration/device/portrait/scene inline `<svg>` (>120px or ≥8 primitives). Use `<i data-loom-icon="lucide:...">` for UI icons (≤48px), keep minimal geometric brand marks to ≤6 primitives, and use real `<img data-loom-image-prompt="..." ... />` slots for hero/feature visuals.',
  "Craft rules: clear typographic hierarchy, crisp contrast, generous spacing, cohesive light or dark surface palette, responsive layout, zero broken external links or fake local file paths, zero placeholder TODO/Lorem ipsum text.",
].join("\n");

const STREAM_PREVIEW_THROTTLE_MS = 320;
const STREAM_PREVIEW_MIN_BODY_CHARS = 80;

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

const DOCUMENT_GENERATOR_INSTRUCTIONS = [
  "You are a dedicated high-speed, text-only writer & structured document generator for Loom Canvas with NO tools.",
  "Output ONLY the finished Markdown document/story itself (starting with a concise `# 标题` heading when appropriate).",
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER wrap the whole output in a code fence, NEVER add meta commentary like 'Here is your story:'.",
].join("\n");

export function buildLoomArtifactPrompt(input: {
  format: LoomArtifactFormat;
  title: string;
  prompt: string;
  slides?: number;
  dataDir?: string;
  fastMode?: boolean;
  projectConstitutionBlock?: string;
  designPacketBlock?: string;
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
}): string {
  const lines: string[] = [`产物标题：${input.title}`];
  const refResolution =
    input.format === "webpage"
      ? (input.preResolvedRef ??
        retrieveWebDesignReference({
          prompt: input.prompt,
          title: input.title,
          dataDir: input.dataDir,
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

  if (input.format === "presentation") {
    const slideHint =
      typeof input.slides === "number" && input.slides >= 2 && input.slides <= 30
        ? `共 ${Math.round(input.slides)} 页`
        : "6～8 页结构完整";
    lines.push(
      `输出形态：16:9 交互式 HTML 演示文稿（${slideHint}）。`,
      '结构硬规范：每一页必须使用 `<section class="loom-slide" data-loom-slide="1" data-slide-title="页面标题" data-speaker-notes="简短演讲备注">` 包裹，支持 ArrowLeft / ArrowRight 键盘翻页与顶部/底部页码指示，确保单页内容克制、不溢出 16:9 画幅。',
    );
  } else if (input.format === "document") {
    lines.push(
      "输出形态：结构清晰、文风自然的完整 Markdown 文档/故事，直接输出正文（首行以 `# 标题` 开头），不附带多余解释。",
    );
  } else if (refResolution && refResolution.track !== "c-side-showcase") {
    lines.push(
      "输出形态：高可读、零冗余装饰的企业级 B 端后台 / 数据观测单页 HTML 应用（严禁套用 C 端营销海报或 WebGL 背景着色器）。",
      [
        "核心工艺底线：",
        "1. 信息效率优先：导航清晰、筛选明确、顶部主操作按钮唯一（其余降级为次按钮）、详情优先右侧非阻断抽屉、全部数值/单号右对齐等宽（`tabular-nums`）。",
        "2. 字体与对比度：全页无衬线 + 等宽字体（使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`，禁文艺衬线）；状态标签用 10% 浅微底 + 高对比深字；文字对比度 ≥ `4.5:1`。",
        '3. 真交互与响应式：筛选、搜索、多选批量栏、抽屉/排序/时间范围切换必须真实联动；图标用 `<i data-loom-icon="lucide:search" data-size="16" data-stroke="1.5"></i>`；390px 移动端表格支持独立横滚、外层 0px 溢出。',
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
    const svgMediaRule = hasImageCapability
      ? '3. 真图优先、硬禁大尺寸手绘 SVG：当前具备实时并发生图能力，主视觉、场景、人物、产品与插画一律使用个人库真图或直接声明 `<img data-loom-image-prompt="..." />` 槽位；普通图标一律用 `<i data-loom-icon>`（≤48px）；内联 `<svg>` 仅限 ≤6 个几何图元的极简品牌标或带坐标数值的数据图，**严禁手写任何 >120px 或 ≥8 个路径/图元的插画、人物、设备、产品或场景 SVG**。'
      : "3. 纯代码无图纪律、硬禁大尺寸手绘 SVG：当前无生图模型，内联 `<svg>` 仅限 ≤48px 小图标或 ≤6 个几何图元的极简品牌标，**严禁用 >120px 或 ≥8 个图元的粗糙手绘 SVG 冒充人物、建筑、产品或风景**——改用强字阶排版海报、真实可交互界面演示或结构化规格档案撑场面。";
    const aestheticRule = hasVisualReferenceAuthority
      ? "1. 审美优先级（用户明确要求 ＞ 绑定设计系统与参考图风格 ＞ 通用兜底）：色彩极性、字重张力、按钮数量、圆角与表面工艺**完全以本次绑定的设计系统与参考图为准**；**参考图里没有的眉标、副文或装饰绝不强行补回**，但参考长图被压缩的纵向间距要在真实网页里主动舒展呼吸感（如区块 `padding-block: clamp(72px, 8vw, 128px)`）。仍须守住去 AI 味底线（禁无理由紫蓝渐变/渐变字/霓虹光晕/彩底圆壳小图标泛滥/装饰脉冲圆点/Emoji 控件/虚构整数 `99.9% · 10,000+` 指标，示范数据用不整齐的真实数值与具体动作按钮）。"
      : "1. 去 AI 模板化与反左右分栏惯性（无参考时兜底审美）：先从「满版图像压字 / 居中单一物件 / 画面即界面 / 满版巨型排字 / 通栏上下堆叠 / 网格拼贴 / 非对称图文」中选定首屏骨架再写文案，避免千篇一律的左右分栏 + 圆角卡片墙 + 彩底图标圆圈；优先「用块不用框」（留白与微明度分层）；中文主标题优先 `400/500` 纯色主字，示范数据采用不整齐真实业务数值与具体动词按钮，禁紫蓝跨色相渐变、渐变字、霓虹阴影、脉冲圆点、Emoji 图标及虚构 `99.9% / 10,000+` 指标。";

    lines.push(
      "输出形态：具备真实审美判断、清晰版式节奏与克制交互的响应式单页 HTML5 网页。",
      [
        "核心工艺与工程底线：",
        aestheticRule,
        "2. 工程与可读性硬门槛：高对比度（严禁浅底白字/深底黑字），首屏立即可见不留透明 `opacity: 0` 坑，至少包含 1 处真实可操作交互，390px 移动端真重排、0px 横向溢出。",
        svgMediaRule,
        '4. 字体与图标规范：使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)` 与 `<i data-loom-icon="lucide:arrow-up-right" data-size="18" data-stroke="1.5"></i>`。',
      ].join("\n"),
    );
  }

  lines.push(`创作与修改要求：\n${input.prompt.trim()}`);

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

  // Only route a fixed motion recipe when NOT overridden by a real L1 visual website reference
  // (or for presentations / explicit full-media video stages / B-side structural archetypes).
  const shouldInjectMotionRecipe =
    input.format === "presentation" ||
    (input.format === "webpage" &&
      (!isL1VisualRef ||
        input.preferredTier === "full-media" ||
        input.preferredTier === "code-only" ||
        Boolean(input.pendingVideoSlots?.length)));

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
      `[已为你准备好的真实配图资源（请直接以 <img src="..."> 嵌入页面对应位置，勿改写路径，也勿虚构其他图片路径）]\n${imageLines.join("\n")}`,
    );
  } else if (input.format !== "document" && input.pendingImageSlots?.length) {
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
  }

  if (input.format !== "document" && input.pendingVideoSlots?.length) {
    const videoLines = input.pendingVideoSlots.map((spec, idx) => {
      const role = spec.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
      const ratioCss = (spec.aspectRatio ?? "16:9").replace(":", "/");
      if (role === "scroll-scrub") {
        return `${idx + 1}. 槽位 \`${spec.slot}\`（滚控拆帧视频 · ${spec.aspectRatio ?? "16:9"} · ${spec.duration ?? 6}s，画面：${spec.prompt.slice(0, 120)}）→ 必须包含 \`<video data-loom-video-slot="${spec.slot}" autoplay muted loop playsinline style="width:100%;height:100%;object-fit:cover;"></video>\`，并在滚控脚本里读取 \`#loom-video-manifest\`（或模板占位 \`{{LOOM_VIDEO_FRAMES:${spec.slot}}}\` / \`{{LOOM_VIDEO_URL:${spec.slot}}}\` / \`{{LOOM_VIDEO_POSTER:${spec.slot}}}\`）：有帧序列时驱动 60fps Canvas 滚控搓帧并提供「循环播原片」切换，未就绪或无帧序列时优雅展示静谧底色/首帧或原片循环，绝不黑屏或报错。`;
      }
      return `${idx + 1}. 槽位 \`${spec.slot}\`（全幅循环氛围视频 · ${spec.aspectRatio ?? "16:9"} · ${spec.duration ?? 6}s，画面：${spec.prompt.slice(0, 120)}）→ 必须写为 \`<div data-loom-video-slot="${spec.slot}" style="aspect-ratio:${ratioCss};width:100%;overflow:hidden;"></div>\`（或直接写 \`<video data-loom-video-slot="${spec.slot}" autoplay muted loop playsinline style="width:100%;height:100%;object-fit:cover;"></video>\`），并附带极简暂停/播放与慢镜切换按钮。`;
    });
    lines.push(
      `[后台正在并发渲染以下真实 AI 视频（含自动提取首帧 poster 与可选 ffmpeg 滚控拆帧），完成后系统会自动原地回填到对应槽位并刷新卡片。请按以下槽位规范编写容器与零黑屏兜底，严禁虚构不存在的本地视频路径]\n${videoLines.join("\n")}`,
    );
  }

  // Visual grounding for ANY bound Design System (both explicit L0 specs and official full-site
  // presets): explicitly declare hero cover + mid-page/footer fullpage slices and 13-dim craft brief.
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
        `本次已同步附上「${input.designSystem.name}」的真实整站视觉参考图（请直接看图吸收首屏版式比例、中段区块节奏、卡片材质与页脚收口，仅替换品牌文案与业务数据，严禁照抄原图品牌/文案）：`,
        ...input.designSystemReferenceLabels.map((lbl, idx) => `${idx + 1}. ${lbl}`),
      );
    }
    if (input.designSystemCraftBrief) {
      visualLines.push(input.designSystemCraftBrief);
    }
    if (visualLines.length > 0) {
      lines.push(`[整站视觉与工艺落地锚点]\n${visualLines.join("\n")}`);
    }
  }

  // Only dump full DESIGN.md markdown when the user explicitly attached their own custom L0 brand spec
  // (auto-selected L2 presets already emit their crisp compact token anchor above without 330 lines of YAML bloat!).
  if (input.format !== "document" && hasExplicitL0DesignSystem && input.designSystem?.markdown) {
    const clippedSpec = input.designSystem.markdown.trim().slice(0, 14_000);
    lines.push(
      `[必须严格遵循的用户设计系统规范：${input.designSystem.name}]\n严格使用该规范中的主色、背景、卡片表面、字体、圆角与阴影纪律：\n\`\`\`markdown\n${clippedSpec}\n\`\`\``,
    );
  }

  if (input.format === "webpage") {
    const optionalAddons = loadOptionalWebCraftAddons(input.prompt, input.title);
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

function findExistingCardLayout(
  state: LoomCanvasRecord,
  cardId: string | undefined,
): {
  readonly path?: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
} {
  if (!cardId) return {};
  const nodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as LoomCanvasRecord[])
    : [];
  const hit = nodes.find((node) => node && typeof node === "object" && node.id === cardId);
  if (!hit) return {};
  const artifactRec =
    hit.artifact && typeof hit.artifact === "object" && !Array.isArray(hit.artifact)
      ? (hit.artifact as LoomCanvasRecord)
      : undefined;
  const resourceRec =
    artifactRec?.resource &&
    typeof artifactRec.resource === "object" &&
    !Array.isArray(artifactRec.resource)
      ? (artifactRec.resource as LoomCanvasRecord)
      : undefined;
  const filePath =
    (typeof hit.projectFilePath === "string" && hit.projectFilePath.trim()) ||
    (typeof resourceRec?.path === "string" && resourceRec.path.trim()) ||
    (typeof hit.file === "string" && hit.file.trim()) ||
    "";
  return {
    ...(filePath ? { path: filePath } : {}),
    ...(typeof hit.x === "number" && Number.isFinite(hit.x) ? { x: hit.x } : {}),
    ...(typeof hit.y === "number" && Number.isFinite(hit.y) ? { y: hit.y } : {}),
    ...(typeof hit.width === "number" && Number.isFinite(hit.width) ? { width: hit.width } : {}),
    ...(typeof hit.height === "number" && Number.isFinite(hit.height)
      ? { height: hit.height }
      : {}),
  };
}

interface CompletedArtifactPayload {
  readonly ok: true;
  readonly nodeId: string;
  readonly projectId: string;
  readonly filePath: string;
  readonly title: string;
  readonly format: LoomArtifactFormat;
  readonly mediaTier?: LoomMediaCapabilityTier;
  readonly existingAssetsCount?: number;
  readonly editModeUsed?: "surgical-patch" | "full";
  readonly activeVersionId?: string;
  readonly visualQaCompleted?: boolean;
  readonly autoPolished?: boolean;
  readonly remainingBlockingErrors?: number;
  readonly nextAction?: string;
  readonly visualReview?: {
    readonly score: number;
    readonly passed: boolean;
    readonly repaired?: boolean;
    readonly summary: string;
  };
  readonly bytes: number;
  readonly elapsedMs: number;
}

/**
 * One-stop fast webpage / 16:9 presentation / document generator for Loom Canvas:
 * 1. Immediately spawns/reuses a pure light-wave generating card on the canvas (<20ms + SSE delta).
 * 2. By default (`wait: false`), runs generation independently in the background and returns
 *    immediately so the main chat AI can stream copy/explanation in parallel while the card loads.
 * 3. When background generation finishes (even after the chat turn completes), writes the file
 *    and upgrades the exact same card in-place with a smart real title and incremental SSE delta.
 */
export async function loomGenerateArtifact(ctx: RunContext, call: ToolCall) {
  const startedAt = Date.now();
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const prompt = typeof call.args.prompt === "string" ? call.args.prompt.trim() : "";
  if (!prompt) {
    return call.finish({ error: "prompt is required." });
  }
  if (!ctx.deps.runtime || !ctx.runModel) {
    return call.finish({
      error: "Dedicated artifact generator runtime is unavailable; use loom_write_file instead.",
    });
  }

  const format = normalizeLoomArtifactFormat(call.args.format);
  const shouldWait = call.args.wait === true;
  const pre = await claimPrecreatedCanvasCard(ctx, call.executionId);
  const requestedProjectId =
    typeof call.args.project_id === "string" && call.args.project_id.trim()
      ? call.args.project_id.trim()
      : pre?.projectId;
  const explicitCardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : undefined;
  const explicitTitle =
    typeof call.args.title === "string" && call.args.title.trim()
      ? call.args.title.trim()
      : undefined;
  const requestedOutputPath = normalizeArtifactPath(
    typeof call.args.output_path === "string" ? call.args.output_path : undefined,
    format,
  );
  const requestedSourcePath = normalizeArtifactPath(
    typeof call.args.source_path === "string" ? call.args.source_path : undefined,
    format,
  );
  const requestedDesignSystemId =
    typeof call.args.design_system_id === "string" && call.args.design_system_id.trim()
      ? call.args.design_system_id.trim()
      : undefined;
  const slides =
    typeof call.args.slides === "number" && Number.isFinite(call.args.slides)
      ? Math.round(call.args.slides)
      : undefined;
  const preferredTier = parseArtifactMediaTier(call.args.media_tier);
  const editMode = parseArtifactEditMode(call.args.edit_mode);
  const targetSelector =
    typeof call.args.target_selector === "string" && call.args.target_selector.trim()
      ? call.args.target_selector.trim()
      : undefined;
  const rawImageSpecs = format === "document" ? [] : parseArtifactImageSpecs(call.args.images);
  const rawVideoSpecs = format === "document" ? [] : parseArtifactVideoSpecs(call.args.videos);
  const imageSpecs = preferredTier === "code-only" ? [] : rawImageSpecs;
  const videoSpecs =
    preferredTier === "code-only" || preferredTier === "image-only" ? [] : rawVideoSpecs;

  const services = getLoomServices(ctx.deps.dataDir);
  const { canvasStore } = services;
  let projectId: string;
  try {
    projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
  } catch (error) {
    if (pre) {
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId: pre.projectId,
        cardId: pre.cardId,
        title: pre.title,
        kind: pre.kind,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        phase: "failed",
      }).catch(() => undefined);
    }
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }

  const initialTitle = resolveSmartCardTitle({
    explicitTitle,
    filePath: requestedOutputPath ?? requestedSourcePath,
    prompt,
    kind: format,
  });

  // Resolve existing card ID (explicit card_id > existing card owning source_path/output_path > pre-created card)
  // and existing file path when revising an existing card.
  let requestedCardId = explicitCardId;
  let sourcePath = requestedSourcePath;
  const canvasSnap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
  if (canvasSnap?.state) {
    const stateRec = canvasSnap.state as LoomCanvasRecord;
    if (!requestedCardId && (requestedSourcePath || requestedOutputPath)) {
      requestedCardId = findExistingCardIdByPath(
        stateRec,
        requestedSourcePath ?? requestedOutputPath,
        pre?.existedBefore ? undefined : pre?.cardId,
      );
    }
    if (!sourcePath && requestedCardId) {
      sourcePath = findExistingCardLayout(stateRec, requestedCardId).path;
    }
  }
  if (!requestedCardId) {
    requestedCardId = pre?.cardId;
  }

  const defaultDir =
    format === "presentation"
      ? "outputs/presentations"
      : format === "document"
        ? "outputs/docs"
        : "outputs/pages";
  const defaultExt = format === "document" ? "md" : "html";
  const outputPath =
    requestedOutputPath ??
    (requestedCardId ? sourcePath : undefined) ??
    pre?.filePath ??
    `${defaultDir}/${slugifyFilePart(initialTitle, format)}-${randomUUID().slice(0, 6)}.${defaultExt}`;

  const placementX =
    typeof call.args._placementX === "number" && Number.isFinite(call.args._placementX)
      ? call.args._placementX
      : undefined;
  const placementY =
    typeof call.args._placementY === "number" && Number.isFinite(call.args._placementY)
      ? call.args._placementY
      : undefined;
  const upstreamCardId =
    typeof call.args._upstreamCardId === "string" && call.args._upstreamCardId.trim()
      ? call.args._upstreamCardId.trim()
      : undefined;

  // Step 1: Immediately spawn or reuse the pure light-wave generating card (<20ms + SSE delta).
  let activeCardId = requestedCardId;
  try {
    const spawned = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      cardId: activeCardId,
      title: initialTitle,
      kind: format,
      filePath: activeCardId ? sourcePath : undefined,
      ...(typeof placementX === "number" ? { x: placementX } : {}),
      ...(typeof placementY === "number" ? { y: placementY } : {}),
      ...(upstreamCardId ? { upstreamNodeId: upstreamCardId } : {}),
      status: "generating",
      statusText: "正在设计生成…",
      phase: pre || activeCardId ? "updated" : "creating",
    });
    activeCardId = spawned.nodeId;
    await notifyLoomCanvasUpdated(ctx, {
      projectId: spawned.projectId,
      revision: spawned.revision,
      nodeIds: [spawned.nodeId],
      phase: pre || requestedCardId ? "updated" : "creating",
      kind: format,
      title: initialTitle,
      ...(spawned.delta ? { delta: spawned.delta } : {}),
    });
    await discardSupersededPrecreatedCard(ctx, canvasStore, scoped.key, pre, spawned.nodeId);
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }

  // Snapshot immutable references so background execution remains completely isolated after turn exit.
  const runtime = ctx.deps.runtime;
  const runModel = ctx.runModel;
  const botId = ctx.bot.id;
  const spaceId = ctx.run.spaceId;
  const userId = ctx.context?.userId ?? ctx.run.userId ?? "system";
  const traceId = ctx.context?.traceId;
  const shutdownSignal = ctx.deps.shutdownSignal;
  const turnSignal = ctx.context?.signal;
  const dataDir = ctx.deps.dataDir;
  const workspacePath = resolveLoomWorkspacePathForRun(
    dataDir,
    spaceId,
    botId,
    ctx.thread?.groupId ?? null,
  );
  const projectConstitution = loadProjectConstitution(workspacePath, projectId);
  const turnReferenceImages = ctx.state?.turnReferenceImages;
  const modelSeesImages = Boolean(ctx.computer?.modelSeesImages);
  const rawCallArgs = { ...call.args };
  const cardIdForJob = activeCardId!;
  const effectiveRequestedDsId = requestedDesignSystemId ?? projectConstitution?.designSystemId;
  const hasExplicitInspirationIds =
    Array.isArray(rawCallArgs.inspiration_ids) &&
    rawCallArgs.inspiration_ids.some((v) => typeof v === "string" && v.trim().length > 0);
  const initialPreResolvedRef =
    format === "webpage" && !effectiveRequestedDsId && !hasExplicitInspirationIds
      ? retrieveWebDesignReference({
          prompt,
          title: initialTitle,
          dataDir,
        })
      : undefined;
  const initialAutoMatchedDs = initialPreResolvedRef?.matchedDesignSystem
    ? {
        id: initialPreResolvedRef.matchedDesignSystem.id,
        name: initialPreResolvedRef.matchedDesignSystem.name,
      }
    : undefined;

  const executeGeneration = async (): Promise<CompletedArtifactPayload> => {
    // Step 2: Resolve Project Constitution, full Design Packet (assets + refs + brief) & DESIGN.md.
    const designPacket = await resolveDesignPacketForArtifact({
      callArgs: rawCallArgs,
      scopedKey: scoped.key,
      agentId: scoped.agentId,
      dataDir,
      canvasStore,
      personalAssetStore: services.getPersonalAssetStore(scoped.spaceKey),
      inspirationService: services.getInspirationService(),
      projectConstitution,
      turnReferenceImages,
      queryText: `${initialTitle} ${prompt}`,
    });
    const effectiveDesignSystemId = designPacket.designSystemId ?? requestedDesignSystemId;
    const explicitlySwitchedDesignSystem = Boolean(
      requestedDesignSystemId &&
        projectConstitution?.designSystemId &&
        requestedDesignSystemId !== projectConstitution.designSystemId,
    );
    const projectConstitutionBlock = explicitlySwitchedDesignSystem
      ? undefined
      : formatProjectConstitutionPromptBlock(projectConstitution);

    let designSystem: { readonly name: string; readonly markdown: string } | undefined;
    let designSystemAsset: DesignSystemAsset | undefined;
    let autoMatchedDesignSystem: { readonly id: string; readonly name: string } | undefined;
    const dsStore =
      format !== "document" ? services.getDesignSystemStore(scoped.spaceKey) : undefined;
    if (dsStore && effectiveDesignSystemId) {
      try {
        const asset = await dsStore.getWithMirror(effectiveDesignSystemId);
        if (asset?.markdown?.trim()) {
          designSystemAsset = asset;
          designSystem = { name: asset.name, markdown: asset.markdown };
        }
      } catch {
        // Non-blocking: continue without design system if missing.
      }
    }

    let existingContent: string | undefined;
    if (sourcePath) {
      try {
        const read = await canvasStore.readTextFile(scoped.key, sourcePath);
        if (read.content.trim()) {
          existingContent = read.content;
        }
      } catch {
        // Non-blocking: generate fresh if source file does not exist yet.
      }
    }

    // Preserve a pre-edit baseline snapshot (v1) on the first revision of an existing card
    // so users can always roll back to the original version.
    if (existingContent && sourcePath) {
      try {
        const existingManifest = await listArtifactVersions(canvasStore, scoped.key, cardIdForJob);
        if (existingManifest.versions.length === 0) {
          const baseline = await recordArtifactVersion(canvasStore, scoped.key, {
            cardId: cardIdForJob,
            targetPath: sourcePath,
            content: existingContent,
            source: "initial",
            label: "修改前快照",
          });
          await upsertNodeOnCanvas(canvasStore, scoped.key, {
            projectId,
            cardId: cardIdForJob,
            title: initialTitle,
            kind: format,
            filePath: sourcePath,
            status: "generating",
            statusText: "正在准备局部精修…",
            versionEntry: toCanvasVersionSnapshot(baseline) as unknown as LoomCanvasRecord,
            activeVersionId: baseline.id,
            phase: "updated",
          }).catch(() => undefined);
        }
      } catch {
        // Non-blocking: version snapshotting never blocks artifact editing.
      }
    }

    // Step 2b: Probe real-time media capabilities & resolve DESIGN.md BEFORE launching
    // parallel brand-coherent image/video generation so auto-planned and explicit images inherit
    // the exact palette, lighting mood, and staged personal brand/product reference photos.
    let mediaCapabilities: LoomMediaCapabilities = {
      hasImage: imageSpecs.length > 0,
      hasVideo: videoSpecs.length > 0,
    };
    if (format !== "document") {
      try {
        await services.mediaReady;
        const [catalog, mediaCfg] = await Promise.all([
          Promise.resolve(getLoomMediaModelsCatalog()),
          services.mediaService.getConfig(),
        ]);
        const isReady = (providerId: string): boolean => {
          if (providerId === "codex" || providerId === "codex-cli") {
            return Boolean(mediaCfg.cliStatus?.codex?.available);
          }
          if (providerId === "grok-cli") {
            return Boolean(mediaCfg.cliStatus?.grok?.available);
          }
          return Boolean(mediaCfg.providers?.[providerId]?.configured);
        };
        const readyImages = catalog.image.filter((m) => isReady(m.provider));
        const readyVideos = catalog.video.filter((m) => isReady(m.provider));
        mediaCapabilities = {
          hasImage: readyImages.length > 0 || imageSpecs.length > 0,
          hasCutout: readyImages.length > 0,
          hasVideo: readyVideos.length > 0 || videoSpecs.length > 0,
        };
      } catch {
        // Non-blocking: fall back cleanly to code-only or image-only tier.
      }
    }
    const effectiveMediaTier =
      format === "document"
        ? undefined
        : resolveEffectiveMediaTier(mediaCapabilities, preferredTier);

    const preResolvedRef =
      format === "webpage"
        ? !designSystem && initialPreResolvedRef
          ? initialPreResolvedRef
          : retrieveWebDesignReference({
              prompt,
              title: initialTitle,
              dataDir,
              explicitDesignSystem: designSystem,
            })
        : undefined;
    // Respect explicit inspiration choices: when the orchestrating AI explicitly chose a web
    // inspiration reference and NO Design System was bound, do NOT silently override its visual
    // direction with an auto-matched Design System behind its back.
    if (
      !designSystemAsset &&
      !hasExplicitInspirationIds &&
      dsStore &&
      preResolvedRef?.matchedDesignSystem?.id
    ) {
      try {
        const autoAsset = await dsStore.getWithMirror(preResolvedRef.matchedDesignSystem.id);
        if (autoAsset?.markdown?.trim()) {
          designSystemAsset = autoAsset;
          designSystem = { name: autoAsset.name, markdown: autoAsset.markdown };
          autoMatchedDesignSystem = { id: autoAsset.id, name: autoAsset.name };
        }
      } catch {
        // Non-blocking: fallback cleanly to compact preset tokens + L1 refs
      }
    }

    const mediaDna = extractDesignSystemMediaDna(
      designSystem?.markdown,
      designPacket.designBriefText,
    );
    const brandImageRefs = collectBrandImageReferencePaths(designPacket.existingAssets);
    const effectiveImageSpecs: readonly ArtifactImageSpec[] = process.env.VITEST
      ? imageSpecs
      : planBrandCoherentImageSpecs({
          format,
          prompt,
          title: initialTitle,
          explicitSpecs: imageSpecs,
          existingAssets: designPacket.existingAssets,
          hasImageProvider: Boolean(mediaCapabilities.hasImage),
          effectiveMediaTier,
          isRevision: Boolean(existingContent) && editMode !== "rewrite",
          preferHtmlDeclaredSlots: format === "webpage",
          dna: mediaDna,
        });

    // Step 2c: Kick off bespoke / auto-planned images IN PARALLEL WITH HTML streaming (zero 40s wait
    // before the webpage starts growing!). Each image inherits DESIGN.md palette & product reference
    // photos, streams live into `[data-loom-img-slot]`, and splices cleanly into final HTML.
    const resolvedImages = new Map<string, string>();
    const launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> =
      [];
    const imageJobsPromise =
      effectiveImageSpecs.length > 0 && format !== "document"
        ? (async () => {
            try {
              await services.mediaReady;
              await Promise.allSettled(
                effectiveImageSpecs.map(async (spec) => {
                  const task = await services.mediaService.generate({
                    agentId: scoped.key,
                    surface: "image",
                    prompt: buildArtDirectedImagePrompt({
                      rawPrompt: spec.prompt,
                      role: spec.role,
                      designSystemText: designSystem?.markdown,
                      styleAnchor: mediaDna.styleAnchor,
                    }),
                    aspect: spec.aspectRatio ?? "16:9",
                    ...(brandImageRefs.length > 0 ? { images: brandImageRefs } : {}),
                    projectId,
                  });
                  launchedImageTasks.push({ spec, taskId: task.taskId });
                  const done = await services.mediaService.waitForTask(task.taskId, 0);
                  if (done.status === "done" && done.file?.name) {
                    const url = encodeWorkspaceFileUrl(scoped.agentId, done.file.name);
                    resolvedImages.set(spec.slot, url);
                    await notifyLoomCanvasUpdated(ctx, {
                      projectId,
                      revision: 0,
                      nodeIds: [cardIdForJob],
                      phase: "streaming",
                      kind: format,
                      title: initialTitle,
                      streamPatch: {
                        cardId: cardIdForJob,
                        imageSlot: { slot: spec.slot, url },
                      },
                    }).catch(() => undefined);
                  }
                }),
              );
            } catch {
              // Non-blocking: if media provider is unconfigured or fails, keep HTML intact.
            }
          })()
        : Promise.resolve();

    const resolvedVideos = new Map<string, ResolvedArtifactVideoAsset>();
    const launchedVideoTasks: Array<{ readonly spec: LoomVideoSlotSpec; readonly taskId: string }> =
      [];

    const materializeResolvedVideo = async (
      spec: LoomVideoSlotSpec,
      relFileName: string,
    ): Promise<ResolvedArtifactVideoAsset> => {
      const role = spec.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
      const videoUrl = encodeWorkspaceFileUrl(scoped.agentId, relFileName);
      let posterUrl: string | undefined;
      let frameUrls: string[] = [];
      try {
        const videoAbsPath = await canvasStore.resolveSafeFilePath(scoped.key, relFileName);
        const workspaceRootAbs = deriveWorkspaceRootFromSafePath(videoAbsPath, relFileName);
        if (workspaceRootAbs) {
          const extracted = await extractVideoPosterAndFrames({
            videoAbsPath,
            workspaceRootAbs,
            videoRelPath: relFileName,
            role,
          });
          if (extracted.posterRelPath) {
            posterUrl = encodeWorkspaceFileUrl(scoped.agentId, extracted.posterRelPath);
          }
          frameUrls = extracted.frameRelPaths.map((rel) =>
            encodeWorkspaceFileUrl(scoped.agentId, rel),
          );
        }
      } catch {
        // Non-blocking: raw MP4 URL remains valid even if ffmpeg poster/frame extraction fails.
      }
      return {
        slot: spec.slot,
        url: videoUrl,
        ...(posterUrl ? { posterUrl } : {}),
        ...(frameUrls.length > 0 ? { frameUrls } : {}),
        role,
        prompt: spec.prompt,
      };
    };

    const videoWaitBudgetMs = shouldWait ? 0 : ARTIFACT_VIDEO_INITIAL_WAIT_MS;
    const videoJobsPromise =
      videoSpecs.length > 0 && format !== "document"
        ? (async () => {
            try {
              await services.mediaReady;
              await Promise.allSettled(
                videoSpecs.map(async (spec) => {
                  const task = await services.mediaService.generate({
                    agentId: scoped.key,
                    surface: "video",
                    prompt: buildArtDirectedVideoPrompt({
                      rawPrompt: spec.prompt,
                      role: spec.role,
                      designSystemText: designSystem?.markdown,
                    }),
                    aspect: spec.aspectRatio ?? "16:9",
                    length: spec.duration ?? 6,
                    projectId,
                  });
                  launchedVideoTasks.push({ spec, taskId: task.taskId });
                  const done = await services.mediaService.waitForTask(
                    task.taskId,
                    videoWaitBudgetMs,
                  );
                  if (done.status === "done" && done.file?.name) {
                    const asset = await materializeResolvedVideo(spec, done.file.name);
                    resolvedVideos.set(spec.slot, asset);
                  }
                }),
              );
            } catch {
              // Non-blocking: if video provider is unconfigured or fails, keep HTML intact.
            }
          })()
        : Promise.resolve();

    // Step 3: Dedicated zero-tool, zero-history streaming single-shot generation.
    // Use an activity-based idle watchdog (no fixed total-duration kill switch):
    // as long as the model or media pipeline is actively streaming progress, the
    // generation stays alive; only complete silence for ARTIFACT_IDLE_TIMEOUT_MS
    // (or explicit user/shutdown cancellation) aborts it.
    const genRunId = `loom-artifact-${randomUUID()}`;
    const externalSignals: AbortSignal[] = [];
    if (shutdownSignal) externalSignals.push(shutdownSignal);
    // CRITICAL: Only bind to the chat turn's signal when synchronously waiting;
    // background parallel jobs MUST survive after the chat AI finishes writing its reply!
    if (shouldWait && turnSignal) externalSignals.push(turnSignal);
    const watchdog = createIdleWatchdog(ARTIFACT_IDLE_TIMEOUT_MS, externalSignals);
    const linkedSignal = watchdog.signal;
    const webpageTrack = preResolvedRef?.track;
    // Only skip auto web-inspiration hydration when the caller explicitly passed layout inspiration refs
    // (attaching a personal logo/product photo must NOT block layout inspiration grounding!).
    const hasExplicitLayoutRefs = designPacket.hydratedInspirationRefs.length > 0;
    const hydratedRefs =
      !hasExplicitLayoutRefs &&
      preResolvedRef &&
      preResolvedRef.inspirationRefs.length > 0 &&
      !process.env.VITEST
        ? await hydrateInspirationReferences(preResolvedRef.inspirationRefs, {
            dataDir,
            maxRefs: 1,
            fetchLiveUrl: false,
          }).catch(() => [])
        : [];
    const referenceTurnImages: AgentInputImage[] = [];
    const appendUniqueTurnImage = (img: AgentInputImage): void => {
      if (img.data.byteLength === 0) return;
      if (
        referenceTurnImages.some(
          (existing) =>
            existing.name === img.name && existing.data.byteLength === img.data.byteLength,
        )
      ) {
        return;
      }
      referenceTurnImages.push(img);
    };

    // Priority 1: Bound Design System intact full-page screenshot (NEVER crowded out by other assets)
    let hasDesignSystemCoverImage = false;
    let hasDesignSystemFullPageSlices = false;
    let designSystemReferenceLabels: readonly string[] = [];
    const dsRefImages: AgentInputImage[] = [];
    if (designSystemAsset && dsStore) {
      const dsVisuals = await prepareDesignSystemReferenceImages(dsStore, designSystemAsset, {
        maxImages: 1,
      });
      hasDesignSystemCoverImage = dsVisuals.hasHeroCover;
      hasDesignSystemFullPageSlices = dsVisuals.hasFullPageSlices;
      designSystemReferenceLabels = dsVisuals.sliceLabels;
      for (const img of dsVisuals.images) {
        appendUniqueTurnImage(img);
        dsRefImages.push(img);
      }
      // Automatic live-site fallback: if BOTH cover and fullpage images failed to load for a
      // bound Design System that has a liveUrl, fall back to live URL hydration automatically
      // (normal runs with healthy cover/fullpage slices never pay live-fetch latency).
      if (!process.env.VITEST && dsVisuals.images.length === 0 && designSystemAsset.liveUrl) {
        const liveFallback = await hydrateInspirationReferences(
          [
            {
              id: designSystemAsset.id,
              title: designSystemAsset.name,
              scope: "full-site",
              category: designSystemAsset.taxonomy?.pageType ?? "官网品牌",
              styles: [...(designSystemAsset.taxonomy?.style ?? [])],
              description: designSystemAsset.description,
              liveUrl: designSystemAsset.liveUrl,
              ...(designSystemAsset.taxonomy ? { taxonomy: designSystemAsset.taxonomy } : {}),
            },
          ],
          { dataDir, maxRefs: 1, fetchLiveUrl: true },
        ).catch(() => []);
        const fallbackShot = liveFallback[0];
        if (fallbackShot?.screenshotPath && fallbackShot.screenshotMimeType) {
          try {
            const bytes = readFileSync(fallbackShot.screenshotPath);
            if (bytes.byteLength > 0) {
              const fallbackImg: AgentInputImage = {
                name: "ds-ref-live-fallback.png",
                mimeType: fallbackShot.screenshotMimeType,
                data: new Uint8Array(bytes),
              };
              appendUniqueTurnImage(fallbackImg);
              dsRefImages.push(fallbackImg);
              hasDesignSystemCoverImage = true;
              designSystemReferenceLabels = [
                "`ds-ref-live-fallback.png`：原站实时兜底截图（缓存图不可用时自动回源抓取）",
              ];
            }
          } catch {
            // Non-blocking fallback
          }
        }
      }
    }

    // Priority 2: Project Flagship Anchor Card screenshot (true Stitch-Loop visual baton across cards)
    // Skip stale anchor from a different Design System when the caller explicitly switched systems.
    if (
      !explicitlySwitchedDesignSystem &&
      projectConstitution?.anchorPreview &&
      projectConstitution.anchorPreview.cardId !== cardIdForJob
    ) {
      const anchorBytes = loadLocalImageFileBytes(projectConstitution.anchorPreview.previewPath);
      if (anchorBytes) {
        appendUniqueTurnImage({
          name: `project-anchor-${projectConstitution.anchorPreview.kind}.png`,
          mimeType: "image/png",
          data: anchorBytes,
        });
      }
    }

    // Priority 3: All user uploads, explicit reference_images, inspiration_ids & staged personal assets
    for (const img of designPacket.referenceImages) {
      appendUniqueTurnImage(img);
    }

    // Priority 4: Auto-hydrated layout inspiration refs (with liveUrl fallback if thumbnail missing)
    if (
      !process.env.VITEST &&
      hydratedRefs.length > 0 &&
      hydratedRefs.every((item) => !item.screenshotPath && Boolean(item.ref.liveUrl))
    ) {
      const liveRefRetry = await hydrateInspirationReferences(
        hydratedRefs.map((h) => h.ref),
        { dataDir, maxRefs: 1, fetchLiveUrl: true },
      ).catch(() => []);
      if (liveRefRetry.length > 0) {
        hydratedRefs.splice(0, hydratedRefs.length, ...liveRefRetry);
      }
    }
    for (const item of hydratedRefs) {
      if (!item.screenshotPath || !item.screenshotMimeType) continue;
      const base = path.basename(item.screenshotPath);
      try {
        const bytes = readFileSync(item.screenshotPath);
        if (bytes.length > 0) {
          appendUniqueTurnImage({
            name: base,
            mimeType: item.screenshotMimeType,
            data: new Uint8Array(bytes),
          });
        }
      } catch {
        // Non-blocking: proceed without image bytes if cache unreadable
      }
    }

    const rawPrimaryTax =
      designSystemAsset?.taxonomy ??
      designPacket.hydratedInspirationRefs[0]?.ref.taxonomy ??
      hydratedRefs[0]?.ref.taxonomy;
    const primaryRefTaxonomy =
      rawPrimaryTax && (rawPrimaryTax.kind === "web" || rawPrimaryTax.kind === "design-system")
        ? rawPrimaryTax
        : undefined;
    const primaryRefTitle =
      designSystemAsset?.name ??
      designPacket.hydratedInspirationRefs[0]?.ref.title ??
      hydratedRefs[0]?.ref.title ??
      initialTitle;
    const referenceCraftBrief = primaryRefTaxonomy
      ? buildWebReferenceCraftBrief(
          {
            title: primaryRefTitle,
            scope: primaryRefTaxonomy.surfaceScope === "section-module" ? "module" : "full-site",
            category: primaryRefTaxonomy.pageType ?? "",
            styles: [...primaryRefTaxonomy.style],
            description: primaryRefTaxonomy.visualSummary ?? designSystemAsset?.description ?? "",
            ...(designSystemAsset?.liveUrl ? { liveUrl: designSystemAsset.liveUrl } : {}),
            taxonomy: primaryRefTaxonomy,
          },
          {
            hasBoundDesignSystem: Boolean(designSystemAsset),
          },
        )
      : undefined;
    const referenceRedLines = primaryRefTaxonomy
      ? deriveWebAntiPatternRedLines(primaryRefTaxonomy)
      : [];
    const referenceCraftChecklist =
      [
        referenceCraftBrief,
        referenceRedLines.length > 0 ? `反模式红线：${referenceRedLines.join("；")}` : undefined,
      ]
        .filter(Boolean)
        .join("\n")
        .trim() || undefined;
    const referenceFidelityTarget: ReferenceFidelityTarget | undefined = (() => {
      const tone =
        primaryRefTaxonomy?.tone === "light" || primaryRefTaxonomy?.tone === "dark"
          ? primaryRefTaxonomy.tone
          : undefined;
      const fontStyle = primaryRefTaxonomy?.fontStyle;
      const surfaceCraft = primaryRefTaxonomy?.surfaceCraft;
      const surfaceScope = primaryRefTaxonomy?.surfaceScope;
      if (!tone && !fontStyle && !surfaceCraft && !surfaceScope) return undefined;
      return {
        referenceName: primaryRefTitle,
        ...(tone ? { tone } : {}),
        ...(fontStyle ? { fontStyle } : {}),
        ...(surfaceCraft ? { surfaceCraft } : {}),
        ...(surfaceScope ? { surfaceScope } : {}),
      };
    })();
    const referenceCompareImages: AgentInputImage[] =
      dsRefImages.length > 0 ? dsRefImages.slice(0, 2) : referenceTurnImages.slice(0, 2);

    // Refine visual DNA with the reference website's craft notes (real visual medium, tone, palette)
    // and stage the reference website cover screenshot so image generation sees the reference style.
    const refinedMediaDna = extractDesignSystemMediaDna(
      designSystem?.markdown,
      designPacket.designBriefText,
      referenceCraftBrief,
    );
    const primaryStyleRefCandidate =
      dsRefImages[0] ?? (hydratedRefs.length > 0 ? referenceCompareImages[0] : undefined);
    const stagedStyleRefPath =
      format !== "document" &&
      mediaCapabilities.hasImage &&
      effectiveMediaTier !== "code-only" &&
      !process.env.VITEST
        ? await stageStyleReferenceImageForMedia({
            image: primaryStyleRefCandidate,
            scopedKey: scoped.key,
            writeFile: (args) => canvasStore.writeFile(args),
          })
        : undefined;
    const effectiveMediaImageRefs = composeMediaReferencePaths(brandImageRefs, stagedStyleRefPath);
    const launchedStreamSlotIds = new Set<string>();
    const streamImagePromises: Promise<void>[] = [];

    const launchDeclaredStreamSlots = (htmlSoFar: string): void => {
      if (
        format !== "webpage" ||
        !mediaCapabilities.hasImage ||
        effectiveMediaTier === "code-only" ||
        process.env.VITEST
      ) {
        return;
      }
      const declared = extractDeclaredImageSlotsFromHtml(htmlSoFar, 4);
      for (const slotSpec of declared) {
        if (launchedStreamSlotIds.has(slotSpec.slot) || launchedStreamSlotIds.size >= 4) continue;
        launchedStreamSlotIds.add(slotSpec.slot);
        const taskPromise = (async () => {
          try {
            await services.mediaReady;
            const task = await services.mediaService.generate({
              agentId: scoped.key,
              surface: "image",
              prompt: buildArtDirectedImagePrompt({
                rawPrompt: slotSpec.prompt,
                safeZone: slotSpec.safeZone,
                role: slotSpec.role,
                cutout: slotSpec.cutout,
                bgHex: slotSpec.bgHex,
                designSystemText: designSystem?.markdown,
                styleAnchor: refinedMediaDna.styleAnchor,
                hasStyleReference: Boolean(stagedStyleRefPath),
              }),
              aspect: slotSpec.aspectRatio,
              ...(effectiveMediaImageRefs.length > 0 ? { images: effectiveMediaImageRefs } : {}),
              projectId,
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
            const done = await services.mediaService.waitForTask(task.taskId, 0);
            if (done.status === "done" && done.file?.name) {
              const url = encodeWorkspaceFileUrl(scoped.agentId, done.file.name);
              resolvedImages.set(slotSpec.slot, url);
              await notifyLoomCanvasUpdated(ctx, {
                projectId,
                revision: 0,
                nodeIds: [cardIdForJob],
                phase: "streaming",
                kind: format,
                title: initialTitle,
                streamPatch: {
                  cardId: cardIdForJob,
                  imageSlot: { slot: slotSpec.slot, url },
                },
              }).catch(() => undefined);
            }
          } catch {
            // Non-blocking: keep HTML intact if a single image slot fails.
          }
        })();
        streamImagePromises.push(taskPromise);
      }
    };

    const builtPrompt = buildLoomArtifactPrompt({
      format,
      title: initialTitle,
      prompt,
      slides,
      dataDir,
      ...(projectConstitutionBlock ? { projectConstitutionBlock } : {}),
      ...(designPacket.promptBlock ? { designPacketBlock: designPacket.promptBlock } : {}),
      designSystem,
      ...(hasDesignSystemCoverImage ? { designSystemHasCoverImage: true } : {}),
      ...(hasDesignSystemFullPageSlices ? { designSystemHasFullPageSlices: true } : {}),
      ...(designSystemReferenceLabels.length > 0 ? { designSystemReferenceLabels } : {}),
      ...(referenceCraftBrief ? { designSystemCraftBrief: referenceCraftBrief } : {}),
      preResolvedRef,
      hydratedRefs,
      existingContent,
      mediaCapabilities,
      preferredTier,
      ...(effectiveImageSpecs.length > 0 ? { pendingImageSlots: effectiveImageSpecs } : {}),
      ...(videoSpecs.length > 0 ? { pendingVideoSlots: videoSpecs } : {}),
    });

    try {
      let extractedBody: string | null = null;
      let usedSurgicalPatch = false;
      let surgicalPatchCount = 0;

      const trySurgicalPatch = shouldUseSurgicalPatch({
        existingContent,
        editMode,
        prompt,
        targetSelector,
        format,
      });

      const preservedExistingImageUrls =
        format !== "document" && existingContent
          ? extractPreservedImageUrlsFromHtml(existingContent)
          : [];
      const shouldPreserveExistingImages =
        preservedExistingImageUrls.length > 0 &&
        designPacket.existingAssets.length === 0 &&
        imageSpecs.length === 0;

      if (trySurgicalPatch && existingContent) {
        await notifyLoomCanvasUpdated(ctx, {
          projectId,
          revision: 0,
          nodeIds: [cardIdForJob],
          phase: "streaming",
          kind: format,
          title: initialTitle,
          streamPatch: {
            cardId: cardIdForJob,
            statusText: "正在局部精修…",
          },
        }).catch(() => undefined);

        // Load or quickly capture the current card's rendered screenshot so surgical edits
        // inspect real visual state instead of editing HTML/CSS blind.
        const patchTurnImages: AgentInputImage[] = [];
        let hasCurrentPreviewImage = false;
        if (format !== "document" && modelSeesImages && workspacePath) {
          const previewDir = path.join(workspacePath, ".loom", "previews");
          const currentShotPath = path.join(
            previewDir,
            format === "presentation"
              ? `${cardIdForJob}-slide1.png`
              : `${cardIdForJob}-desktop.png`,
          );
          let currentBytes = loadLocalImageFileBytes(currentShotPath);
          if (!currentBytes && !process.env.VITEST) {
            try {
              mkdirSync(previewDir, { recursive: true });
              if (format === "presentation") {
                await auditRenderedPresentationHtml(existingContent, {
                  coverScreenshotPath: currentShotPath,
                  baseDir: workspacePath,
                });
              } else {
                await auditRenderedWebpageHtml(existingContent, {
                  desktopScreenshotPath: currentShotPath,
                  checkMobile: false,
                  checkTablet: false,
                  baseDir: workspacePath,
                });
              }
              currentBytes = loadLocalImageFileBytes(currentShotPath);
            } catch {
              // Non-blocking: proceed with source + reference images if headless capture fails.
            }
          }
          if (currentBytes) {
            hasCurrentPreviewImage = true;
            patchTurnImages.push({
              name: "current-card-rendered.png",
              mimeType: "image/png",
              data: currentBytes,
            });
          }
        }
        for (const refImg of referenceTurnImages) {
          patchTurnImages.push(refImg);
        }

        const patchPrompt = buildSurgicalPatchPrompt({
          format,
          existingContent,
          prompt,
          targetSelector,
          designBriefText: designPacket.designBriefText,
          projectConstitutionBlock,
          designSystemMarkdown: designSystem?.markdown,
          referenceCraftChecklist,
          hasCurrentPreviewImage,
          hasReferenceImages: referenceTurnImages.length > 0,
          existingAssets: designPacket.existingAssets,
          ...(preservedExistingImageUrls.length > 0
            ? { preservedImageUrls: preservedExistingImageUrls }
            : {}),
        });
        const patchRunId = `loom-artifact-patch-${randomUUID()}`;
        const patchChunks: string[] = [];
        let patchDone: string | undefined;
        for await (const event of runtime.run(
          {
            botId,
            threadId: patchRunId,
            runId: patchRunId,
            model: runModel,
            instructions: SURGICAL_PATCH_INSTRUCTIONS,
            prompt: patchPrompt,
            ...(modelSeesImages && patchTurnImages.length > 0
              ? { currentTurnImages: patchTurnImages }
              : {}),
            history: [],
            tools: [],
            allowSilentEmpty: true,
            usageOperationKind: "answer",
          },
          {
            operationId: patchRunId,
            traceId: traceId ?? patchRunId,
            spaceId,
            userId,
            botId,
            runId: patchRunId,
            signal: linkedSignal,
          },
        )) {
          watchdog.touch();
          if (event.type === "text" && event.text) {
            patchChunks.push(event.text);
          } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
            patchDone = event.text;
          }
        }

        const patchRaw = patchChunks.join("").trim() ? patchChunks.join("") : (patchDone ?? "");
        const parsedBlocks = parseSurgicalPatchBlocks(patchRaw);
        if (parsedBlocks.length > 0) {
          const applied = applySurgicalPatches(existingContent, parsedBlocks, format);
          const droppedPreservedImage =
            shouldPreserveExistingImages &&
            preservedExistingImageUrls.some(
              (url) => existingContent.includes(url) && !applied.content.includes(url),
            );
          if (applied.appliedCount > 0 && !droppedPreservedImage) {
            extractedBody = applied.content;
            usedSurgicalPatch = true;
            surgicalPatchCount = applied.appliedCount;
          }
        }
        if (!extractedBody && patchRaw) {
          const fallbackFull =
            format === "document"
              ? extractGeneratedDocumentMarkdown(patchRaw)
              : extractGeneratedArtifactHtml(patchRaw);
          const droppedPreservedImage =
            Boolean(fallbackFull) &&
            shouldPreserveExistingImages &&
            preservedExistingImageUrls.some(
              (url) => existingContent.includes(url) && !fallbackFull!.includes(url),
            );
          if (fallbackFull && !droppedPreservedImage) {
            extractedBody = fallbackFull;
          }
        }
      }

      if (!extractedBody) {
        const chunks: string[] = [];
        let accumulated = "";
        let doneText: string | undefined;
        let lastStreamPushAt = 0;
        let lastPushedHtmlLen = 0;
        let pushedScriptStatus = false;

        const maybePushStreamingPreview = async (force = false) => {
          if (format === "document") return;
          // Immediately trigger parallel image generation the instant any `<img data-loom-image-prompt>`
          // tag closes during streaming so images generate concurrently with remaining HTML.
          launchDeclaredStreamSlots(accumulated);
          const now = Date.now();
          const inScriptTail = /<script\b[^>]*>(?![\s\S]*<\/script>)/i.test(accumulated);
          if (!force && now - lastStreamPushAt < STREAM_PREVIEW_THROTTLE_MS) return;
          const previewHtml = buildStreamingPreviewHtml(
            accumulated,
            resolvedImages,
            effectiveImageSpecs,
          );
          if (!previewHtml) return;
          const statusChangedToScript = inScriptTail && !pushedScriptStatus;
          if (!force && !statusChangedToScript && previewHtml.length === lastPushedHtmlLen) return;
          lastStreamPushAt = now;
          lastPushedHtmlLen = previewHtml.length;
          if (inScriptTail) pushedScriptStatus = true;
          await notifyLoomCanvasUpdated(ctx, {
            projectId,
            revision: 0,
            nodeIds: [cardIdForJob],
            phase: "streaming",
            kind: format,
            title: initialTitle,
            streamPatch: {
              cardId: cardIdForJob,
              html: previewHtml,
              statusText: inScriptTail ? "正在编写交互逻辑…" : "正在设计生成…",
            },
          }).catch(() => undefined);
        };

        for await (const event of runtime.run(
          {
            botId,
            threadId: genRunId,
            runId: genRunId,
            model: runModel,
            instructions:
              format === "document"
                ? DOCUMENT_GENERATOR_INSTRUCTIONS
                : format === "webpage"
                  ? buildWebpageGeneratorInstructions(HTML_GENERATOR_INSTRUCTIONS)
                  : HTML_GENERATOR_INSTRUCTIONS,
            prompt: builtPrompt,
            ...(modelSeesImages && referenceTurnImages.length > 0
              ? { currentTurnImages: referenceTurnImages }
              : {}),
            history: [],
            tools: [],
            allowSilentEmpty: true,
            usageOperationKind: "answer",
          },
          {
            operationId: genRunId,
            traceId: traceId ?? genRunId,
            spaceId,
            userId,
            botId,
            runId: genRunId,
            signal: linkedSignal,
          },
        )) {
          watchdog.touch();
          if (event.type === "text" && event.text) {
            chunks.push(event.text);
            accumulated += event.text;
            await maybePushStreamingPreview(false);
          } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
            doneText = event.text;
          }
        }

        // Flush final streamed snapshot immediately while any remaining background media wraps up.
        await maybePushStreamingPreview(true);
        const rawOutput = chunks.join("").trim() ? chunks.join("") : (doneText ?? "");
        extractedBody =
          format === "document"
            ? extractGeneratedDocumentMarkdown(rawOutput)
            : extractGeneratedArtifactHtml(rawOutput);
      }

      watchdog.touch();
      if (extractedBody) {
        launchDeclaredStreamSlots(extractedBody);
      }
      await Promise.allSettled([imageJobsPromise, videoJobsPromise, ...streamImagePromises]);
      watchdog.touch();

      const safeExtractedBody =
        extractedBody ||
        (format === "webpage"
          ? buildEmergencyGoldenSkeletonHtml({
              title: initialTitle,
              prompt,
              track: webpageTrack ?? "c-side-showcase",
            })
          : null);
      if (!safeExtractedBody) {
        throw new Error(
          format === "document"
            ? "未能生成有效的文档内容，请重试或补充需求描述。"
            : "未能生成有效的 HTML 页面代码，请重试或补充需求描述。",
        );
      }
      const finalizedStreamBody =
        format !== "document"
          ? finalizeDeclaredImageSlotsInHtml(safeExtractedBody, resolvedImages, 4)
          : safeExtractedBody;
      const withImagesBody =
        format !== "document" && resolvedImages.size > 0
          ? injectResolvedImageSlotsIntoHtml(
              finalizedStreamBody,
              resolvedImages,
              effectiveImageSpecs,
            )
          : finalizedStreamBody;
      const withMediaBody =
        format !== "document" && resolvedVideos.size > 0
          ? injectResolvedVideoSlotsIntoHtml(withImagesBody, resolvedVideos, videoSpecs)
          : withImagesBody;
      let generatedBody =
        format === "webpage"
          ? (
              await postProcessGeneratedWebpageHtml(withMediaBody, {
                designSystemText: designSystem?.markdown,
                track: webpageTrack,
              }).catch(() => ({ html: withMediaBody }))
            ).html
          : withMediaBody;

      // Persist locked or auto-matched DESIGN.md onto the Project Constitution (Stitch Loop baton).
      // When the caller explicitly bound a new Design System, overwrite the project's old system
      // and clear its stale anchor screenshot so new pages adopt the fresh visual identity.
      if (format !== "document" && workspacePath) {
        const lockedDs = designSystemAsset
          ? { id: designSystemAsset.id, name: designSystemAsset.name }
          : autoMatchedDesignSystem;
        if (lockedDs) {
          persistProjectDesignSystemIfUnset(workspacePath, projectId, lockedDs, {
            overwrite: Boolean(requestedDesignSystemId),
          });
        }
      }

      // Step 4a: Immediately publish interactive draft & record immutable version snapshot
      // so the user can scroll/click/inspect right away while visual QA & polish run non-blockingly.
      const finalTitle = resolveSmartCardTitle({
        explicitTitle,
        filePath: outputPath,
        content: generatedBody,
        prompt,
        kind: format,
      });
      let saved = await canvasStore.writeFile({
        agentId: scoped.key,
        path: outputPath,
        text: generatedBody,
      });
      let activeVersionId: string | undefined;
      let initialVersionEntry: LoomCanvasRecord | undefined;
      try {
        const initialRecord = await recordArtifactVersion(canvasStore, scoped.key, {
          cardId: cardIdForJob,
          targetPath: saved.path,
          content: generatedBody,
          source: usedSurgicalPatch ? "surgical-patch" : existingContent ? "rewrite" : "initial",
          label: usedSurgicalPatch
            ? `局部精修 (${surgicalPatchCount} 处)`
            : existingContent
              ? "重新生成"
              : "初始生成",
        });
        activeVersionId = initialRecord.id;
        initialVersionEntry = toCanvasVersionSnapshot(initialRecord) as unknown as LoomCanvasRecord;
      } catch {
        // Non-blocking: proceed even if version snapshot write fails.
      }
      let finished = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId: cardIdForJob,
        title: finalTitle,
        kind: format,
        ...(format === "document" ? { content: generatedBody } : {}),
        filePath: saved.path,
        status: "done",
        ...(initialVersionEntry ? { versionEntry: initialVersionEntry } : {}),
        ...(activeVersionId ? { activeVersionId } : {}),
        phase: "updated",
      });
      await notifyLoomCanvasUpdated(ctx, {
        projectId: finished.projectId,
        revision: finished.revision,
        nodeIds: [finished.nodeId],
        phase: "updated",
        kind: format,
        title: finalTitle,
        ...(finished.delta ? { delta: finished.delta } : {}),
      });

      // Step 4b: Non-Blocking Progressive Visual QA & 1-Pass Surgical Polish.
      // The card is already unlocked & interactive; a subtle bottom pill shows live polish progress
      // and seamlessly hot-swaps v2 (keeping v1 in version history for 1-click before/after toggle).
      let visualReview: VisualEvaluationResult | undefined;
      let visualQaCompleted = false;
      let visualAutoPolished = false;
      let visualPassedWithoutRepair = false;
      let remainingBlockingErrors = 0;
      const protectedAssetUrls = [
        ...new Set([
          ...designPacket.existingAssets.map((a) => a.url),
          ...preservedExistingImageUrls,
          ...resolvedImages.values(),
        ]),
      ];
      if (
        (format === "webpage" || format === "presentation") &&
        extractedBody &&
        !linkedSignal.aborted &&
        !process.env.VITEST
      ) {
        try {
          const loopResult = await auditAndPolishRenderedArtifact({
            runtime,
            runModel,
            botId,
            spaceId,
            userId,
            traceId,
            signal: linkedSignal,
            format,
            html: generatedBody,
            title: finalTitle,
            userPrompt: prompt,
            cardId: cardIdForJob,
            projectId,
            workspacePath: workspacePath ?? undefined,
            designBrief: designPacket.designBriefText,
            designSystemName: designSystem?.name,
            designSystemMarkdown: designSystem?.markdown,
            webpageTrack,
            ...(referenceFidelityTarget ? { referenceFidelityTarget } : {}),
            ...(referenceCraftChecklist ? { referenceCraftChecklist } : {}),
            ...(referenceCompareImages.length > 0
              ? { referenceImages: referenceCompareImages }
              : {}),
            embeddedAssetUrls: protectedAssetUrls,
            ...(format === "webpage" &&
            mediaCapabilities.hasImage &&
            effectiveMediaTier !== "code-only"
              ? {
                  imageStyleAnchor: refinedMediaDna.styleAnchor,
                  generateImage: async (req) => {
                    try {
                      await services.mediaReady;
                      const task = await services.mediaService.generate({
                        agentId: scoped.key,
                        surface: "image",
                        prompt: req.prompt,
                        aspect: req.aspectRatio,
                        ...(effectiveMediaImageRefs.length > 0
                          ? { images: effectiveMediaImageRefs }
                          : {}),
                        projectId,
                      });
                      const done = await services.mediaService.waitForTask(task.taskId, 0);
                      if (done.status === "done" && done.file?.name) {
                        return { url: encodeWorkspaceFileUrl(scoped.agentId, done.file.name) };
                      }
                    } catch {
                      // Non-blocking: leave original markup intact if repair image gen fails.
                    }
                    return null;
                  },
                }
              : {}),
            onPhase: async (phase) => {
              watchdog.touch();
              await notifyLoomCanvasUpdated(ctx, {
                projectId,
                revision: 0,
                nodeIds: [cardIdForJob],
                phase: "streaming",
                kind: format,
                title: finalTitle,
                streamPatch: {
                  cardId: cardIdForJob,
                  statusText: phase === "polishing" ? "正在自动精修细节…" : "正在视觉体检…",
                  polishPhase: "working",
                },
              }).catch(() => undefined);
            },
          });

          visualReview = loopResult.visualReview;
          visualQaCompleted = true;
          visualAutoPolished = loopResult.repaired;
          visualPassedWithoutRepair = loopResult.passedWithoutRepair;
          remainingBlockingErrors = loopResult.blockingErrors.length;
          if (loopResult.repaired) {
            generatedBody = loopResult.html;
            saved = await canvasStore.writeFile({
              agentId: scoped.key,
              path: outputPath,
              text: generatedBody,
            });
            let polishedVersionEntry: LoomCanvasRecord | undefined;
            let polishedVersionNum: number | undefined;
            try {
              const fixCount = Math.max(1, loopResult.defectCount);
              const polishedRecord = await recordArtifactVersion(canvasStore, scoped.key, {
                cardId: cardIdForJob,
                targetPath: saved.path,
                content: generatedBody,
                source: "auto-polish",
                label: "视觉自动精修",
                summary: `自动优化 ${fixCount} 处视觉细节`,
                ...(visualReview && !visualReview.skipped
                  ? { visualScore: visualReview.score }
                  : {}),
                fixedCount: fixCount,
              });
              activeVersionId = polishedRecord.id;
              polishedVersionNum = polishedRecord.version;
              polishedVersionEntry = toCanvasVersionSnapshot(
                polishedRecord,
              ) as unknown as LoomCanvasRecord;
            } catch {
              // Non-blocking snapshot recording.
            }
            finished = await upsertNodeOnCanvas(canvasStore, scoped.key, {
              projectId,
              cardId: cardIdForJob,
              title: finalTitle,
              kind: format,
              filePath: saved.path,
              status: "done",
              ...(polishedVersionEntry ? { versionEntry: polishedVersionEntry } : {}),
              ...(activeVersionId ? { activeVersionId } : {}),
              phase: "updated",
            });
            await notifyLoomCanvasUpdated(ctx, {
              projectId: finished.projectId,
              revision: finished.revision,
              nodeIds: [finished.nodeId],
              phase: "updated",
              kind: format,
              title: finalTitle,
              ...(finished.delta ? { delta: finished.delta } : {}),
            });
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: {
                cardId: cardIdForJob,
                statusText: polishedVersionNum
                  ? `已自动精修 ${Math.max(1, loopResult.defectCount)} 处细节 · v${polishedVersionNum}`
                  : `已自动精修 ${Math.max(1, loopResult.defectCount)} 处细节`,
                polishPhase: "done",
              },
            }).catch(() => undefined);
          } else if (loopResult.passedWithoutRepair) {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: {
                cardId: cardIdForJob,
                statusText: "视觉自检通过",
                polishPhase: "done",
              },
            }).catch(() => undefined);
          } else {
            await notifyLoomCanvasUpdated(ctx, {
              projectId,
              revision: 0,
              nodeIds: [cardIdForJob],
              phase: "streaming",
              kind: format,
              title: finalTitle,
              streamPatch: { cardId: cardIdForJob, polishPhase: "clear" },
            }).catch(() => undefined);
          }
        } catch {
          // Non-blocking: never break artifact delivery if headless Chromium is unavailable.
          await notifyLoomCanvasUpdated(ctx, {
            projectId,
            revision: 0,
            nodeIds: [cardIdForJob],
            phase: "streaming",
            kind: format,
            title: finalTitle,
            streamPatch: { cardId: cardIdForJob, polishPhase: "clear" },
          }).catch(() => undefined);
        }
      }

      // Step 5: If any slow image or video task still hasn't finished past initial wait budget,
      // attach a non-blocking late-backfill watcher that splices each completed asset (and extracted
      // video poster / scroll-scrub frames) straight into the saved HTML file and refreshes the card.
      const remainingImageTasks =
        format !== "document"
          ? launchedImageTasks.filter((entry) => !resolvedImages.has(entry.spec.slot))
          : [];
      const remainingVideoTasks =
        format !== "document"
          ? launchedVideoTasks.filter((entry) => !resolvedVideos.has(entry.spec.slot))
          : [];
      if (remainingImageTasks.length > 0 || remainingVideoTasks.length > 0) {
        let writeChain: Promise<void> = Promise.resolve();
        const savedFilePath = saved.path;
        for (const entry of remainingImageTasks) {
          void services.mediaService
            .waitForTask(entry.taskId, 0)
            .then((lateDone) => {
              if (lateDone.status !== "done" || !lateDone.file?.name) return;
              const lateUrl = encodeWorkspaceFileUrl(scoped.agentId, lateDone.file.name);
              writeChain = writeChain
                .then(async () => {
                  const current = await canvasStore.readTextFile(scoped.key, savedFilePath);
                  if (!current.content) return;
                  const lateMap = new Map([[entry.spec.slot, lateUrl]]);
                  const patched = injectResolvedImageSlotsIntoHtml(
                    finalizeDeclaredImageSlotsInHtml(current.content, lateMap, 4),
                    lateMap,
                    imageSpecs,
                  );
                  if (patched === current.content) return;
                  await canvasStore.writeFile({
                    agentId: scoped.key,
                    path: savedFilePath,
                    text: patched,
                  });
                  await notifyLoomCanvasUpdated(ctx, {
                    projectId: finished.projectId,
                    revision: finished.revision,
                    nodeIds: [finished.nodeId],
                    phase: "updated",
                    kind: format,
                    title: finalTitle,
                  });
                })
                .catch(() => undefined);
            })
            .catch(() => undefined);
        }
        for (const entry of remainingVideoTasks) {
          void services.mediaService
            .waitForTask(entry.taskId, 0)
            .then(async (lateDone) => {
              if (lateDone.status !== "done" || !lateDone.file?.name) return;
              const lateAsset = await materializeResolvedVideo(entry.spec, lateDone.file.name);
              resolvedVideos.set(entry.spec.slot, lateAsset);
              writeChain = writeChain
                .then(async () => {
                  const current = await canvasStore.readTextFile(scoped.key, savedFilePath);
                  if (!current.content) return;
                  const patched = injectResolvedVideoSlotsIntoHtml(
                    current.content,
                    new Map(resolvedVideos),
                    videoSpecs,
                  );
                  if (patched === current.content) return;
                  await canvasStore.writeFile({
                    agentId: scoped.key,
                    path: savedFilePath,
                    text: patched,
                  });
                  await notifyLoomCanvasUpdated(ctx, {
                    projectId: finished.projectId,
                    revision: finished.revision,
                    nodeIds: [finished.nodeId],
                    phase: "updated",
                    kind: format,
                    title: finalTitle,
                  });
                })
                .catch(() => undefined);
            })
            .catch(() => undefined);
        }
      }

      const staticSlopWarnings =
        format === "webpage"
          ? [
              ...auditAiSlopSignals(generatedBody),
              ...auditReferenceFidelity(generatedBody, referenceFidelityTarget),
            ]
          : [];

      const visualEffectivelyPassed =
        visualQaCompleted &&
        remainingBlockingErrors === 0 &&
        (visualPassedWithoutRepair ||
          visualAutoPolished ||
          Boolean(visualReview && !visualReview.skipped && visualReview.passed));
      const nextAction = visualEffectivelyPassed
        ? "STOP_AND_DELIVER: Built-in rendered DOM audit, visual screenshot review, and auto-polish already completed on this card. Deliver the canvas link directly to the user — do NOT call loom_generate_artifact again or run a duplicate loom_web_design_kit(audit_webpage)."
        : visualQaCompleted
          ? `SURGICAL_FIX_ONLY: Built-in visual QA completed with ${remainingBlockingErrors} remaining blocking error(s). Apply at most ONE targeted loom_edit_canvas(action: "patch_webpage") fix if needed — do NOT call loom_generate_artifact a second time.`
          : undefined;

      return {
        ok: true,
        nodeId: finished.nodeId,
        projectId: finished.projectId,
        filePath: saved.path,
        title: finalTitle,
        format,
        ...(autoMatchedDesignSystem ? { matchedDesignSystem: autoMatchedDesignSystem } : {}),
        ...(effectiveMediaTier ? { mediaTier: effectiveMediaTier } : {}),
        ...(designPacket.existingAssets.length > 0
          ? { existingAssetsCount: designPacket.existingAssets.length }
          : {}),
        editModeUsed: usedSurgicalPatch ? "surgical-patch" : "full",
        ...(activeVersionId ? { activeVersionId } : {}),
        ...(visualQaCompleted
          ? {
              visualQaCompleted: true,
              autoPolished: visualAutoPolished,
              remainingBlockingErrors,
            }
          : {}),
        ...(nextAction ? { nextAction } : {}),
        ...(visualReview && !visualReview.skipped
          ? {
              visualReview: {
                score: visualReview.score,
                passed: visualEffectivelyPassed || visualReview.passed,
                ...(visualAutoPolished ? { repaired: true } : {}),
                summary: visualAutoPolished
                  ? `${visualReview.summary}（已自动完成 1 轮视觉精修并复检通过）`
                  : visualReview.summary,
              },
            }
          : {}),
        ...(staticSlopWarnings.length > 0
          ? {
              auditWarnings: staticSlopWarnings.map((issue) => ({
                code: issue.code,
                severity: issue.severity,
                message: issue.message,
              })),
            }
          : {}),
        bytes: saved.size,
        elapsedMs: Date.now() - startedAt,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId: cardIdForJob,
        title: initialTitle,
        kind: format,
        status: "failed",
        error: message,
        phase: "failed",
      })
        .then((failedCard) =>
          notifyLoomCanvasUpdated(ctx, {
            projectId: failedCard.projectId,
            revision: failedCard.revision,
            nodeIds: [failedCard.nodeId],
            phase: "failed",
            kind: format,
            title: initialTitle,
            ...(failedCard.delta ? { delta: failedCard.delta } : {}),
          }),
        )
        .catch(() => undefined);
      throw error;
    } finally {
      watchdog.stop();
    }
  };

  if (shouldWait) {
    try {
      const completed = await executeGeneration();
      return call.finish(completed);
    } catch (error) {
      return call.finish({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  // Non-blocking parallel path (default): detach generation into an independent tracked job
  // and immediately hand control back to the main chat AI so it can write copy simultaneously!
  const bgPromise = executeGeneration()
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      activeBackgroundArtifactJobs.delete(bgPromise);
    });
  activeBackgroundArtifactJobs.add(bgPromise);

  const autoMatchNote = initialAutoMatchedDs
    ? ` 本次已为你自动匹配 v4.0 设计系统《${initialAutoMatchedDs.name}》（${initialAutoMatchedDs.id}）作为视觉基调与封面参考——请在回复中用一句自然的话告知用户参考了《${initialAutoMatchedDs.name}》风格，不满意可直接指定换风重出。`
    : "";

  return call.finish({
    ok: true,
    pending: true,
    status: "generating",
    nodeId: cardIdForJob,
    projectId,
    filePath: outputPath,
    title: initialTitle,
    format,
    ...(initialAutoMatchedDs ? { matchedDesignSystem: initialAutoMatchedDs } : {}),
    elapsedMs: Date.now() - startedAt,
    note: `状态为 pending（后台生成中）：加载中的卡片已经立刻出现在画布上，后台正在独立完成配图与内容生成，完成后会自动翻面填入这张卡片。${autoMatchNote}重要：严禁在回复中声称「已生成完成 / 已做好」，请如实告诉用户「已在画布上创建加载中的卡片，后台正在生成，稍后会自动翻面显示」，然后立刻同步写出配套文案、结构说明和卡片链接，不要等待也不要重复调用。`,
  });
}

export const loomArtifactToolHandlers: ToolHandlers = {
  loom_generate_artifact: loomGenerateArtifact,
};
