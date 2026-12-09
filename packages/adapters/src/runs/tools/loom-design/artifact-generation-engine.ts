import { randomUUID } from "node:crypto";
import type { DesignSystemAsset, DesignSystemAssetSummary } from "@loom/contracts/design-system";
import type { LoomCanvasRecord, LoomJsonValue } from "@loom/contracts/ipc";
import type { LoomCanvasStore } from "@loom/engine/canvas-store";
import { applyQueuedOp } from "@loom/engine/canvas-store";
import { summarizeAsset } from "@loom/engine/design-system";
import { getLoomMediaModelsCatalog } from "@loom/engine/media/models";
import type {
  HydratedInspirationReference,
  LoomMediaCapabilities,
  LoomMediaTierPreference,
  LoomVideoSlotSpec,
  WebDesignReferenceResolution,
  WebpageTrack,
} from "@loom/engine/web-design";
import {
  buildArtDirectedImagePrompt,
  buildEmergencyGoldenSkeletonHtml,
  buildV4DesignSystemShortlist,
  buildWebpageGeneratorInstructions,
  formatHydratedReferencePromptBlock,
  loadOptionalWebCraftAddons,
  postProcessGeneratedWebpageHtml,
  resolveMotionRecipe,
  retrieveWebDesignReference,
} from "@loom/engine/web-design";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@opendesignbot/adapter-kit";
import type { DesignSystemMediaDna } from "./brand-media-director.js";
import { extractDesignSystemMediaDna } from "./brand-media-director.js";
import {
  composeMediaReferencePaths,
  extractDeclaredImageSlotsFromHtml,
  finalizeDeclaredImageSlotsInHtml,
  stageStyleReferenceImageForMedia,
  stampStreamingImageSlotIds,
} from "./streaming-image-slots.js";

export type LoomArtifactFormat = "webpage" | "presentation" | "document";

export interface ArtifactImageSpec {
  readonly slot: string;
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly role?: "subject" | "atmosphere";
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
    readonly cliStatus?: {
      readonly codex?: { readonly available?: boolean };
      readonly grok?: { readonly available?: boolean };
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
    return { hasImage: false, hasCutout: false, hasVideo: false };
  }
  try {
    await mediaReady;
    const [catalog, mediaCfg] = await Promise.all([
      Promise.resolve(getLoomMediaModelsCatalog()),
      mediaService.getConfig(),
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
    return {
      hasImage: readyImages.length > 0,
      hasCutout: readyImages.length > 0,
      hasVideo: readyVideos.length > 0,
    };
  } catch {
    return { hasImage: false, hasCutout: false, hasVideo: false };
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
  readonly maxStreamSlots?: number;
  readonly enableStreamSlotsInTests?: boolean;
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
    input.format === "webpage" &&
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
              cutout: slotSpec.cutout,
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

  const instructions =
    input.format === "webpage"
      ? buildWebpageGeneratorInstructions(HTML_GENERATOR_INSTRUCTIONS)
      : HTML_GENERATOR_INSTRUCTIONS;
  const allowVision = input.allowVisionInput ?? true;
  const refImages = input.referenceTurnImages ?? [];

  for await (const event of input.runtime.run(
    {
      botId: input.botId,
      threadId: genRunId,
      runId: genRunId,
      model: input.runModel,
      instructions,
      prompt: input.builtPrompt,
      ...(allowVision && refImages.length > 0 ? { currentTurnImages: [...refImages] } : {}),
      history: [],
      tools: [],
      allowSilentEmpty: true,
      usageOperationKind: "answer",
    },
    {
      operationId: genRunId,
      traceId: input.traceId ?? genRunId,
      spaceId: input.spaceId,
      userId: input.userId,
      botId: input.botId,
      runId: genRunId,
      ...(input.signal ? { signal: input.signal } : {}),
    },
  )) {
    input.onActivity?.();
    if (event.type === "text" && event.text) {
      chunks.push(event.text);
      accumulated += event.text;
      await maybePushStreamingPreview(false);
    } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
      doneText = event.text;
    }
  }

  await maybePushStreamingPreview(true);
  const rawOutput = chunks.join("").trim() ? chunks.join("") : (doneText ?? "");
  const rawExtractedHtml = extractGeneratedArtifactHtml(rawOutput);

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
  const html =
    input.format === "webpage"
      ? (
          await postProcessGeneratedWebpageHtml(withImagesBody, {
            designSystemText: input.designSystemMarkdown,
            track: input.webpageTrack,
          }).catch(() => ({ html: withImagesBody }))
        ).html
      : withImagesBody;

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
  readonly enableLlmInTests?: boolean;
}): Promise<DesignSystemAssetSummary | undefined> {
  const shortlist = buildV4DesignSystemShortlist({
    dataDir: input.dataDir,
    spaceId: input.spaceId,
    prompt: input.prompt,
    title: input.title,
    track: input.track,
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
}): Promise<{
  readonly nodeId: string;
  readonly revision: number;
  readonly projectId: string;
} | null> {
  const targetId = input.targetCardId.trim();
  if (!targetId || !input.asset.id.trim()) return null;
  const projectId = input.projectId.trim() || "default";
  const summary = summarizeAsset(input.asset);
  const op: LoomCanvasRecord = {
    type: "add-design-system",
    designSystemId: input.asset.id,
    title: input.asset.name,
    designSystemSnapshot: summary as unknown as LoomJsonValue,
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
