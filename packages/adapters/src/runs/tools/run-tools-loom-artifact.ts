import { randomUUID } from "node:crypto";
import path from "node:path";
import type { LoomCanvasRecord } from "@loom/contracts/ipc";
import { getLoomMediaModelsCatalog } from "@loom/engine/media/models";
import {
  buildArtDirectedImagePrompt,
  buildArtDirectedVideoPrompt,
  extractVideoPosterAndFrames,
  injectResolvedVideoSlotsIntoHtml,
  postProcessGeneratedWebpageHtml,
  resolveEffectiveMediaTier,
  resolveMotionRecipe,
  type LoomMediaCapabilities,
  type LoomMediaCapabilityTier,
  type LoomMediaTierPreference,
  type LoomVideoSlotSpec,
  type ResolvedArtifactVideoAsset,
} from "@loom/engine/web-design";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import {
  claimPrecreatedCanvasCard,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "./run-tools-loom-shared.js";

const ARTIFACT_GEN_TIMEOUT_MS = 300_000;
const ARTIFACT_IMAGE_WAIT_TIMEOUT_MS = 180_000;
const ARTIFACT_LATE_IMAGE_BACKFILL_MS = 180_000;
const ARTIFACT_VIDEO_INITIAL_WAIT_MS = 15_000;
const ARTIFACT_VIDEO_SYNC_WAIT_MS = 360_000;
const ARTIFACT_LATE_VIDEO_BACKFILL_MS = 420_000;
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
  if (
    value === "presentation" ||
    value === "ppt" ||
    value === "slides" ||
    value === "deck"
  ) {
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
  const wrappedFence = trimmed.match(/^```(?:markdown|md|text|txt)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i);
  if (wrappedFence?.[1]) {
    trimmed = wrappedFence[1].trim();
  }
  return trimmed.length > 0 ? trimmed : null;
}

const HTML_GENERATOR_INSTRUCTIONS = [
  "You are a dedicated high-speed, text-only HTML5 visual design & presentation generator for Loom Canvas with NO tools.",
  "Output ONLY one complete, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>.",
  "STREAMING RENDER ORDER (MANDATORY): emit `<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\"><title>...</title><style>...</style></head><body>` FIRST (putting ALL CSS inside `<head><style>` BEFORE `<body>`), then emit `<header>` and each semantic `<section>` strictly top-to-bottom in visual reading order, and put any inline `<script>` ONLY at the very end right before `</body>`.",
  "NEVER call any tools, NEVER read local files or skills, NEVER ask clarifying questions, NEVER include markdown prose or explanations outside the HTML.",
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
    output = output.replace(
      boxTagRe,
      (_match, tag: string, attrs: string, inner: string) => {
        if (/<img\b/i.test(inner)) {
          return `<${tag}${attrs}>${inner}</${tag}>`;
        }
        return `<${tag}${attrs}><img src="${safeUrl}" alt="${safeAlt}" style="width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit;" /></${tag}>`;
      },
    );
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
  designSystem?: { readonly name: string; readonly markdown: string };
  existingContent?: string;
  generatedImages?: readonly GeneratedArtifactImageRef[];
  pendingImageSlots?: readonly ArtifactImageSpec[];
  pendingVideoSlots?: readonly LoomVideoSlotSpec[];
  mediaCapabilities?: Partial<LoomMediaCapabilities>;
  preferredTier?: LoomMediaTierPreference;
}): string {
  const lines: string[] = [`产物标题：${input.title}`];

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
  } else {
    lines.push(
      "输出形态：灵动、有呼吸感、具 Z 轴空间深度与真实交互的高级响应式单页 HTML 网页（绝不输出死板工程师排版或 AI 模板页）。",
      [
        "v4 灵动呼吸感与反 AI 味精工铁律：",
        "1. **三层空间叠层与真实产品舞台**：弃用呆板矩形线框牢笼，优先构建「底层呼吸感氛围光影场 + 中层超大品牌字标/雕塑标题 + 前景透光毛玻璃或深空微高光活产品交互窗口（可点击切空间、可打字过滤 ⌘K、可拖拽/切换的真实微交互）」，区块间用柔和弧线或暗角融边过渡；严禁套用「顶部带点小胶囊 + 双按钮 + 3 个 KPI 数字条 + 右侧方卡片」僵尸首屏。",
        "2. **中文轻盈纯色排版与反 AI 蓝紫铁律**：中文主标题严禁使用 700/800 粗重方块黑体，也**严禁渐变文字**！统一采用 `400/500` **纯色主文字**（短标题与按钮末尾不加句号）；严禁紫蓝/粉紫跨色相渐变、严禁彩色发光光晕与发光雷达图、严禁全大写科幻眉标与中间点假遥测串、严禁装饰性脉冲圆点或 Emoji 图标、严禁凭空编造 `99.9% / 10,000+` 虚假数据；导航与边框保持静默，把丰富度集中到 1 个核心主角上。",
        "3. **真物理动效与 60fps 微光手感**：允许轻量引入 `Lenis` 平滑惯性滚动与 `GSAP 3 + ScrollTrigger`（CDN 加载并做离线与 `prefers-reduced-motion` 无损降级）驱动连续跟手视差，并给交互玻璃面板配 `inset 0 1px 0` 顶边高光与 60fps 鼠标追踪径向微光描边；首屏入场严禁永久 `opacity: 0` 白坑（延迟 < 0.15s，采用 `backwards`）。",
        "4. **字体、单家族图标与真图融合**：字体使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`；图标锁定 1 套开源家族写 `<i data-loom-icon=\"lucide:sparkles\" data-size=\"18\" data-stroke=\"1.5\"></i>`（支持 lucide/phosphor/tabler/remix/heroicons/solar）。若已提供真实配图/氛围光影底图，务必配合径向羽化遮罩或透光毛玻璃自然融为一体；严禁虚构不存在的图片路径。",
      ].join("\n"),
    );
  }

  lines.push(`创作与修改要求：\n${input.prompt.trim()}`);

  if (input.format !== "document") {
    const routed = resolveMotionRecipe({
      format: input.format === "presentation" ? "presentation" : "webpage",
      prompt: `${input.title}\n${input.prompt}`,
      designSystemText: input.designSystem?.markdown,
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

  if (input.format !== "document" && input.designSystem?.markdown?.trim()) {
    const clippedSpec = input.designSystem.markdown.trim().slice(0, 20_000);
    lines.push(
      `[必须严格遵循的设计系统规范：${input.designSystem.name}]\n严格使用该规范中的主色、背景、卡片表面、字体、圆角与阴影纪律：\n\`\`\`markdown\n${clippedSpec}\n\`\`\``,
    );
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

function findExistingCardPath(
  state: LoomCanvasRecord,
  cardId: string | undefined,
): string | undefined {
  if (!cardId) return undefined;
  const nodes = Array.isArray(state.workbenchBasicNodes)
    ? (state.workbenchBasicNodes as LoomCanvasRecord[])
    : [];
  const hit = nodes.find((node) => node && typeof node === "object" && node.id === cardId);
  const path = hit && typeof hit.projectFilePath === "string" ? hit.projectFilePath.trim() : "";
  return path || undefined;
}

interface CompletedArtifactPayload {
  readonly ok: true;
  readonly nodeId: string;
  readonly projectId: string;
  readonly filePath: string;
  readonly title: string;
  readonly format: LoomArtifactFormat;
  readonly mediaTier?: LoomMediaCapabilityTier;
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
  const requestedCardId =
    typeof call.args.card_id === "string" && call.args.card_id.trim()
      ? call.args.card_id.trim()
      : pre?.cardId;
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
  const rawImageSpecs = format === "document" ? [] : parseArtifactImageSpecs(call.args.images);
  const rawVideoSpecs = format === "document" ? [] : parseArtifactVideoSpecs(call.args.videos);
  const imageSpecs = preferredTier === "code-only" ? [] : rawImageSpecs;
  const videoSpecs =
    preferredTier === "code-only" || preferredTier === "image-only" ? [] : rawVideoSpecs;

  const services = getLoomServices(ctx.deps.dataDir);
  const { canvasStore } = services;
  const projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);

  const initialTitle = resolveSmartCardTitle({
    explicitTitle,
    filePath: requestedOutputPath ?? requestedSourcePath,
    prompt,
    kind: format,
  });

  // Resolve existing file path if revising an existing card.
  let sourcePath = requestedSourcePath;
  if (!sourcePath && requestedCardId) {
    const snap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
    if (snap?.state) {
      sourcePath = findExistingCardPath(snap.state as LoomCanvasRecord, requestedCardId);
    }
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
    sourcePath ??
    pre?.filePath ??
    `${defaultDir}/${slugifyFilePart(initialTitle, format)}-${randomUUID().slice(0, 6)}.${defaultExt}`;

  // Step 1: Immediately spawn or reuse the pure light-wave generating card (<20ms + SSE delta).
  let activeCardId = requestedCardId;
  try {
    const spawned = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      cardId: activeCardId,
      title: initialTitle,
      kind: format,
      filePath: activeCardId ? sourcePath : undefined,
      status: "generating",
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
  const cardIdForJob = activeCardId!;

  const executeGeneration = async (): Promise<CompletedArtifactPayload> => {
    // Step 2: Hydrate optional DESIGN.md + optional existing file content.
    let designSystem: { readonly name: string; readonly markdown: string } | undefined;
    if (format !== "document" && requestedDesignSystemId) {
      try {
        const dsStore = services.getDesignSystemStore(scoped.spaceKey);
        const asset = await dsStore.getWithMirror(requestedDesignSystemId);
        if (asset?.markdown?.trim()) {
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

    // Step 2b: Kick off optional bespoke images IN PARALLEL WITH HTML streaming (zero 40s wait
    // before the webpage starts growing!). As each image finishes, it streams straight into its
    // `[data-loom-img-slot]` placeholder live on the canvas AND gets spliced into the final HTML.
    const resolvedImages = new Map<string, string>();
    const launchedImageTasks: Array<{ readonly spec: ArtifactImageSpec; readonly taskId: string }> =
      [];
    const imageJobsPromise =
      imageSpecs.length > 0 && format !== "document"
        ? (async () => {
            try {
              await services.mediaReady;
              await Promise.allSettled(
                imageSpecs.map(async (spec) => {
                  const task = await services.mediaService.generate({
                    agentId: scoped.key,
                    surface: "image",
                    prompt: buildArtDirectedImagePrompt({
                      rawPrompt: spec.prompt,
                      role: spec.role,
                      designSystemText: designSystem?.markdown,
                    }),
                    aspect: spec.aspectRatio ?? "16:9",
                    projectId,
                  });
                  launchedImageTasks.push({ spec, taskId: task.taskId });
                  const done = await services.mediaService.waitForTask(
                    task.taskId,
                    ARTIFACT_IMAGE_WAIT_TIMEOUT_MS,
                  );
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

    const videoWaitBudgetMs = shouldWait
      ? ARTIFACT_VIDEO_SYNC_WAIT_MS
      : ARTIFACT_VIDEO_INITIAL_WAIT_MS;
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
    const genRunId = `loom-artifact-${randomUUID()}`;
    const timeoutController = new AbortController();
    const timeoutHandle = setTimeout(() => timeoutController.abort(), ARTIFACT_GEN_TIMEOUT_MS);
    const signalSources: AbortSignal[] = [timeoutController.signal];
    if (shutdownSignal) signalSources.push(shutdownSignal);
    // CRITICAL: Only bind to the chat turn's signal when synchronously waiting;
    // background parallel jobs MUST survive after the chat AI finishes writing its reply!
    if (shouldWait && turnSignal) signalSources.push(turnSignal);
    const linkedSignal =
      signalSources.length === 1 ? signalSources[0]! : AbortSignal.any(signalSources);

    // Probe real-time media capability tier so the motion router picks the strongest
    // zero-degradation signature engine for full-media, image-only, or pure code-only setups.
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

    const builtPrompt = buildLoomArtifactPrompt({
      format,
      title: initialTitle,
      prompt,
      slides,
      designSystem,
      existingContent,
      mediaCapabilities,
      preferredTier,
      ...(imageSpecs.length > 0 ? { pendingImageSlots: imageSpecs } : {}),
      ...(videoSpecs.length > 0 ? { pendingVideoSlots: videoSpecs } : {}),
    });

    try {
      const chunks: string[] = [];
      let accumulated = "";
      let doneText: string | undefined;
      let lastStreamPushAt = 0;
      let lastPushedHtmlLen = 0;

      const maybePushStreamingPreview = async (force = false) => {
        if (format === "document") return;
        const now = Date.now();
        if (!force && now - lastStreamPushAt < STREAM_PREVIEW_THROTTLE_MS) return;
        const previewHtml = buildStreamingPreviewHtml(accumulated, resolvedImages, imageSpecs);
        if (!previewHtml || (!force && previewHtml.length === lastPushedHtmlLen)) return;
        lastStreamPushAt = now;
        lastPushedHtmlLen = previewHtml.length;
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
            format === "document" ? DOCUMENT_GENERATOR_INSTRUCTIONS : HTML_GENERATOR_INSTRUCTIONS,
          prompt: builtPrompt,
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
      await Promise.allSettled([imageJobsPromise, videoJobsPromise]);

      const rawOutput = chunks.join("").trim() ? chunks.join("") : (doneText ?? "");
      const extractedBody =
        format === "document"
          ? extractGeneratedDocumentMarkdown(rawOutput)
          : extractGeneratedArtifactHtml(rawOutput);
      if (!extractedBody) {
        throw new Error(
          format === "document"
            ? "未能生成有效的文档内容，请重试或补充需求描述。"
            : "未能生成有效的 HTML 页面代码，请重试或补充需求描述。",
        );
      }
      const withImagesBody =
        format !== "document" && resolvedImages.size > 0
          ? injectResolvedImageSlotsIntoHtml(extractedBody, resolvedImages, imageSpecs)
          : extractedBody;
      const withMediaBody =
        format !== "document" && resolvedVideos.size > 0
          ? injectResolvedVideoSlotsIntoHtml(withImagesBody, resolvedVideos, videoSpecs)
          : withImagesBody;
      const generatedBody =
        format === "webpage"
          ? (
              await postProcessGeneratedWebpageHtml(withMediaBody, {
                designSystemText: designSystem?.markdown,
              }).catch(() => ({ html: withMediaBody }))
            ).html
          : withMediaBody;

      // Step 4: Save file + resolve final smart title + upgrade exact card in-place with SSE delta.
      const finalTitle = resolveSmartCardTitle({
        explicitTitle,
        filePath: outputPath,
        content: generatedBody,
        prompt,
        kind: format,
      });
      const saved = await canvasStore.writeFile({
        agentId: scoped.key,
        path: outputPath,
        text: generatedBody,
      });
      const finished = await upsertNodeOnCanvas(canvasStore, scoped.key, {
        projectId,
        cardId: cardIdForJob,
        title: finalTitle,
        kind: format,
        ...(format === "document" ? { content: generatedBody } : {}),
        filePath: saved.path,
        status: "done",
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
            .waitForTask(entry.taskId, ARTIFACT_LATE_IMAGE_BACKFILL_MS)
            .then((lateDone) => {
              if (lateDone.status !== "done" || !lateDone.file?.name) return;
              const lateUrl = encodeWorkspaceFileUrl(scoped.agentId, lateDone.file.name);
              writeChain = writeChain
                .then(async () => {
                  const current = await canvasStore.readTextFile(scoped.key, savedFilePath);
                  if (!current.content) return;
                  const patched = injectResolvedImageSlotsIntoHtml(
                    current.content,
                    new Map([[entry.spec.slot, lateUrl]]),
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
            .waitForTask(entry.taskId, ARTIFACT_LATE_VIDEO_BACKFILL_MS)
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

      return {
        ok: true,
        nodeId: finished.nodeId,
        projectId: finished.projectId,
        filePath: saved.path,
        title: finalTitle,
        format,
        ...(effectiveMediaTier ? { mediaTier: effectiveMediaTier } : {}),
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
      clearTimeout(timeoutHandle);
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

  return call.finish({
    ok: true,
    pending: true,
    status: "generating",
    nodeId: cardIdForJob,
    projectId,
    filePath: outputPath,
    title: initialTitle,
    format,
    elapsedMs: Date.now() - startedAt,
    note: "状态为 pending（后台生成中）：加载中的卡片已经立刻出现在画布上，后台正在独立完成配图与内容生成，完成后会自动翻面填入这张卡片。重要：严禁在回复中声称「已生成完成 / 已做好」，请如实告诉用户「已在画布上创建加载中的卡片，后台正在生成，稍后会自动翻面显示」，然后立刻同步写出配套文案、结构说明和卡片链接，不要等待也不要重复调用。",
  });
}

export const loomArtifactToolHandlers: ToolHandlers = {
  loom_generate_artifact: loomGenerateArtifact,
};
