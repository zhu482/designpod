/**
 * L4 Unified Streaming Execution & Concurrent Media Orchestrator.
 *
 * Clean, single-responsibility boundary shared identically by Chat (`run-tools-loom-artifact.ts`)
 * and Canvas (`loom-canvas-artifact-jobs.ts`):
 * 1. Tall-screenshot anti-crush slicing (`1440x8000` -> crisp `1024px`-wide Hero + Mid viewports),
 * 2. Tier-1 personal asset mapping (`StagedExistingAsset` -> `PersonalVisualAssetCandidate` for 0ms fill),
 * 3. Unified layout-declared video slot extraction & concurrent hydration + late non-blocking backfill.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import type {
  LoomMediaCapabilities,
  LoomMediaCapabilityTier,
  LoomVideoRole,
  LoomVideoSlotSpec,
  ResolvedArtifactVideoAsset,
} from "@designpod/studio-engine/web-design";
import {
  buildArtDirectedVideoPrompt,
  extractVideoPosterAndFrames,
  injectResolvedVideoSlotsIntoHtml,
} from "@designpod/studio-engine/web-design";
import { normalizeReferenceImageSlicesForModel } from "../../../media/tool-result-image.js";
import type { StagedExistingAsset } from "./design-packet.js";
import { extractVerifiedCutoutPng, inspectGeneratedImageSurface } from "./image-surface-probe.js";
import type { PersonalVisualAssetCandidate } from "./streaming-image-slots.js";

const IMAGE_ASSET_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i;
const LOGO_HINT_RE = /(?:logo|标志|徽标|品牌标|wordmark|emblem)/i;
const DECLARED_VIDEO_SLOT_TAG_RE =
  /<(video|div|section|figure)\b([^>]*?\bdata-loom-video-prompt\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)>/gi;

function readAttr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  const val = m ? (m[1] ?? m[2]) : undefined;
  return val?.trim() || undefined;
}

/**
 * Normalizes reference images for L4 streaming vision passes, automatically slicing tall
 * vertical webpage screenshots (`height / width > 2.2`) into crisp `1024px`-wide Hero + Mid
 * viewports so models never receive unreadable `184x1024` noodles.
 */
export async function normalizeReferenceImagesForL4Stream(
  rawImages: readonly AgentInputImage[],
  maxImages: number,
  options?: {
    readonly maxEdge?: number | undefined;
    readonly allowInTests?: boolean | undefined;
  },
): Promise<AgentInputImage[]> {
  if (rawImages.length === 0 || maxImages <= 0) return [];
  const cap = Math.max(1, Math.round(maxImages));
  const maxEdge = options?.maxEdge ?? 1024;
  const out: AgentInputImage[] = [];

  for (const img of rawImages) {
    if (out.length >= cap) break;
    const remaining = cap - out.length;
    const slices = await normalizeReferenceImageSlicesForModel(img.data, img.mimeType, {
      maxEdge,
      maxSlices: Math.min(2, remaining),
      allowInTests: options?.allowInTests,
    });
    for (const slice of slices) {
      if (out.length >= cap) break;
      const ext = slice.mimeType === "image/png" ? "png" : "jpg";
      const baseName = img.name.replace(/\.(webp|gif|png|jpe?g)$/i, "");
      const suffix =
        slice.sliceRole === "hero-top" ? "-hero" : slice.sliceRole === "mid-section" ? "-mid" : "";
      out.push({
        name: `${baseName}${suffix}.${ext}`,
        mimeType: slice.mimeType,
        data: slice.data,
      });
    }
  }

  return out;
}

/**
 * Converts staged personal library assets from a Design Packet into Tier-1 direct-fill candidates.
 * Excludes text excerpts and `style-reference-only` images so reference boards are never embedded as `<img>`.
 */
export function toPersonalVisualAssetCandidates(
  existingAssets: readonly StagedExistingAsset[],
): PersonalVisualAssetCandidate[] {
  const out: PersonalVisualAssetCandidate[] = [];
  for (const asset of existingAssets) {
    if (asset.textExcerpt) continue;
    if (asset.usage === "style-reference-only") continue;
    const urlOrPath = asset.relPath || asset.url;
    if (!urlOrPath || !IMAGE_ASSET_EXT_RE.test(urlOrPath)) continue;
    const combinedLabel = `${asset.slot} ${asset.label}`.trim();
    out.push({
      id: asset.assetRef,
      name: combinedLabel || asset.label,
      url: asset.url,
      role: LOGO_HINT_RE.test(combinedLabel) ? "logo" : "product",
      styleReferenceOnly: false,
    });
  }
  return out;
}

/**
 * Builds the pure attribute-based webpage image-slot authoring protocol for L4 streaming.
 * Intentionally carries ZERO hardcoded CSS dimensions, shadows, or hex examples so styling
 * stays 100% owned by the active `DESIGN.md` while encouraging bold, non-boxy media integration.
 */
export function buildWebpageImageSlotProtocol(options?: {
  readonly isRouteAFull?: boolean | undefined;
}): string {
  const layoutDiscipline = options?.isRouteAFull
    ? "- 画面尺度与版位严格服从当前完整 `DESIGN.md`；按每个媒体位的主角选择最贴切的融合方式，避免生硬套矩形相框。"
    : "- 打破千篇一律的 16:9 矩形相框与左右分栏惯性，按内容主角灵活混用以下 4 种构图融合方式（样式尺寸完全遵循当前 `DESIGN.md` 或页面整体比例）：";

  return [
    "[按区块布局实时并发配图协议（流式闭合即并发出图，优先 0ms 直填个人库真图）]",
    '在需要视觉画面的位置声明 **1～6 个** `<img data-loom-image-prompt="..." ... />` 槽位（仅使用以下声明属性，画内严禁文字/水印/UI 框）：',
    "- 核心属性：`data-loom-image-prompt`（主体/材质/光影/景别描述）、`data-loom-aspect`（按容器选 `16:9` / `21:9` / `4:3` / `3:2` / `1:1` / `4:5` / `3:4` / `2:3`）、`data-loom-bg-hex`（当前区块实际底色 Hex，便于光影自然融合）。",
    "- 文字压图留白属性 `data-loom-safe-zone`：按文字真实落位选取 `center-clear` / `top-40` / `bottom-40` / `left-50` / `right-50` / `edge-frame` / `full-bleed-clean` / `atmosphere-backdrop`。",
    layoutDiscipline,
    "  1. **满屏出血 / 氛围底景**：铺满容器出血，大标题与主操作直接叠在安全区负空间上，零外框。",
    '  2. **前后分层叠压 / 透明抠图悬浮**：声明 `data-loom-treatment="layered-depth"`（或 `data-loom-treatment="cutout"`）+ `data-loom-cutout="true"`，用于独立硬件、器物或前景元素与大字形成 Z 轴前后叠压（系统自动将任意生图模型产物后处理为真 RGBA 透明 PNG，配合 `object-fit: contain`）。',
    '  3. **同底无框融边**：声明 `data-loom-treatment="seamless-bleed"` + `data-loom-bg-hex`，配合 CSS 羽化 `mask-image` 让主体从底色自然长出。',
    "  4. **错落比例与动效裁切**：混用竖幅/宽幅比例与滚入 `clip-path` 揭开；**实景摄影/人物/建筑空间保留真实环境光影与景深，严禁误加 `data-loom-cutout` 把实景毁成纯色抠图**。",
    "- 严禁虚构本地图片路径，也严禁手绘大尺寸 `<svg>` 替代真实配图。",
  ].join("\n");
}

/**
 * Builds the pure attribute-based webpage video-vs-image routing & `data-loom-video-prompt`
 * protocol injected when `full-media` (real video generation) is active.
 */
export function buildWebpageVideoSlotProtocol(): string {
  return [
    "[实时 AI 视频路由与并发槽位协议（当前已具备真实视频生成能力）]",
    "先判断**何时用视频、何时用静态图**（克制精准，整页最多声明 **1 个**视频槽，尺寸与视觉样式完全遵循当前 `DESIGN.md`）：",
    '- **全幅氛围循环（`data-loom-video-role="ambient-loop"`）**：适合品牌旗舰首屏或核心故事幕的缓慢自然光影、材质流动或空间氛围动态背景；在 `<video>` 上声明 `data-loom-video-slot="hero-video"`、`data-loom-video-prompt`（连贯克制镜头，零文字水印蓝紫霓虹）、`data-loom-video-role="ambient-loop"`、`data-loom-aspect` 及 `autoplay muted loop playsinline`，外层配优雅底色兜底与轻量暂停/播放控制。',
    '- **滚控拆帧舞台（`data-loom-video-role="scroll-scrub"`）**：适合硬件/工业产品/空间结构随滚动逐步演变的钉屏叙事幕；声明 `data-loom-video-role="scroll-scrub"` 与单镜匀速演变提示词，系统会自动抽取首帧 poster 与帧序列写入 `#loom-video-manifest`（有帧序列驱动 60fps Canvas 搓帧，未就绪或无帧时自动回退底色/首帧或原片循环，绝不黑屏）。',
    '- **改用静态图而非视频**：人物特写、产品多图展陈、需要透明分层叠压（`layered-depth` / `cutout`）的前景物件、以及追求秒开静态构图张力的区块一律用 `<img data-loom-image-prompt="..." />`；纯工具/阅读/极简文字页不插视频。',
  ].join("\n");
}

/**
 * Converts an opaque studio-background cutout/layered-depth image into a verified RGBA PNG
 * when the active image model did not emit native alpha transparency (reusing the same
 * pixel-verified pipeline proven in slides). Fails open cleanly to the original image on error.
 */
export async function materializeVerifiedCutoutForL4Slot(input: {
  readonly relFileName: string;
  readonly bgHex?: string | undefined;
  readonly scopedKey: string;
  readonly resolveSafeFilePath: (relPath: string) => Promise<string>;
  readonly writeFile: (args: {
    readonly agentId: string;
    readonly path: string;
    readonly base64: string;
  }) => Promise<unknown>;
}): Promise<string> {
  try {
    const absPath = await input.resolveSafeFilePath(input.relFileName);
    const bytes = await readFile(absPath);
    const report = await inspectGeneratedImageSurface(bytes, input.bgHex);
    if (report.hasRealAlpha || report.hasCheckerboardArtifact) {
      return input.relFileName;
    }
    const mattedPng = await extractVerifiedCutoutPng(bytes, report);
    if (!mattedPng) {
      return input.relFileName;
    }
    const ext = path.posix.extname(input.relFileName);
    const stem = ext
      ? input.relFileName.slice(0, input.relFileName.length - ext.length)
      : input.relFileName;
    const cutoutRelPath = `${stem}-cutout.png`;
    await input.writeFile({
      agentId: input.scopedKey,
      path: cutoutRelPath,
      base64: mattedPng.toString("base64"),
    });
    return cutoutRelPath;
  } catch {
    return input.relFileName;
  }
}

/**
 * Deterministically stamps `data-loom-video-slot="video-slot-N"` onto any declared
 * `data-loom-video-prompt` tag missing an explicit slot ID so both immediate hydration and
 * late background video backfill always match the exact DOM element.
 */
export function stampDeclaredVideoSlotIds(html: string, maxSlots = 2): string {
  if (!html?.includes("data-loom-video-prompt")) return html;
  const cap = Math.max(1, Math.min(3, Math.round(maxSlots)));
  let count = 0;
  const seen = new Set<string>();

  return html.replace(
    DECLARED_VIDEO_SLOT_TAG_RE,
    (full, tag: string, attrs: string, dqPrompt?: string, sqPrompt?: string) => {
      const prompt = (dqPrompt ?? sqPrompt ?? "").trim();
      if (!prompt || count >= cap) return full;
      const existingSrc = readAttr(attrs, "src");
      if (existingSrc && /^(?:https?:|\/api\/|data:video\/)/i.test(existingSrc)) return full;

      const existingSlot = readAttr(attrs, "data-loom-video-slot");
      let slotId = existingSlot || `video-slot-${count + 1}`;
      while (seen.has(slotId)) {
        slotId = `video-slot-${count + 1}-${seen.size + 1}`;
      }
      seen.add(slotId);
      count += 1;

      if (existingSlot) return full;
      const safeSlot = slotId
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      const cleanedAttrs = attrs.replace(/\s*\bdata-loom-video-slot(?=\s|$)(?!\s*=)/gi, "");
      return `<${tag}${cleanedAttrs} data-loom-video-slot="${safeSlot}">`;
    },
  );
}

/**
 * Deterministically extracts up to `maxSlots` layout-authored video slots
 * (`data-loom-video-prompt="..."`) from generated HTML so both Chat and Canvas hydrate videos uniformly.
 */
export function extractDeclaredVideoSlotsFromHtml(
  html: string,
  maxSlots = 2,
): readonly LoomVideoSlotSpec[] {
  if (!html?.includes("data-loom-video-prompt")) return [];
  const cap = Math.max(1, Math.min(3, Math.round(maxSlots)));
  const slots: LoomVideoSlotSpec[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(DECLARED_VIDEO_SLOT_TAG_RE)) {
    if (slots.length >= cap) break;
    const attrs = match[2] ?? "";
    const prompt = (match[3] ?? match[4] ?? "").trim();
    if (!prompt) continue;

    const existingSrc = readAttr(attrs, "src");
    if (existingSrc && /^(?:https?:|\/api\/|data:video\/)/i.test(existingSrc)) continue;

    const rawSlot = readAttr(attrs, "data-loom-video-slot");
    let slotId = rawSlot || `video-slot-${slots.length + 1}`;
    while (seen.has(slotId)) {
      slotId = `video-slot-${slots.length + 1}-${seen.size + 1}`;
    }
    seen.add(slotId);

    const rawRole = readAttr(attrs, "data-loom-video-role");
    const role: LoomVideoRole = rawRole === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
    const aspectRatio = readAttr(attrs, "data-loom-aspect") || "16:9";
    const rawDuration = Number.parseInt(readAttr(attrs, "data-loom-duration") ?? "", 10);
    const duration =
      Number.isFinite(rawDuration) && rawDuration >= 3 && rawDuration <= 12
        ? rawDuration
        : undefined;

    slots.push({
      slot: slotId,
      prompt,
      aspectRatio,
      role,
      ...(duration ? { duration } : {}),
    });
  }

  return slots;
}

function deriveWorkspaceRoot(absPath: string, relPath: string): string | undefined {
  const normAbs = path.resolve(absPath);
  const normRel = relPath.replace(/^\/+/, "");
  if (!normRel) return undefined;
  const suffix = path.sep + normRel.split("/").join(path.sep);
  if (normAbs.endsWith(suffix)) {
    return normAbs.slice(0, normAbs.length - suffix.length);
  }
  return path.dirname(normAbs);
}

export interface HydrateL4VideoSlotsInput {
  readonly html: string;
  readonly mediaService?: Pick<LoomMediaService, "generate" | "waitForTask"> | undefined;
  readonly mediaReady?: Promise<unknown> | undefined;
  readonly mediaCapabilities?: LoomMediaCapabilities | undefined;
  readonly effectiveMediaTier?: LoomMediaCapabilityTier | undefined;
  readonly scopedKey: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly designSystemMarkdown?: string | undefined;
  readonly styleAnchor?: string | undefined;
  readonly encodeFileUrl: (agentId: string, fileName: string) => string;
  readonly resolveSafeFilePath?: ((relPath: string) => Promise<string>) | undefined;
  /** Short wait budget for fast videos to land in v1 HTML; slow videos backfill asynchronously. */
  readonly initialWaitBudgetMs?: number | undefined;
  /** Optional barrier resolved once v1 HTML is persisted to disk so late backfill never races initial save. */
  readonly readyToBackfill?: Promise<unknown> | undefined;
  readonly onLateVideoReady?:
    | ((asset: ResolvedArtifactVideoAsset) => Promise<void> | void)
    | undefined;
}

export interface HydrateL4VideoSlotsResult {
  readonly html: string;
  readonly resolvedVideos: readonly ResolvedArtifactVideoAsset[];
  readonly pendingLateCount: number;
}

/**
 * Unified L4 video-slot hydration shared by Canvas & Chat:
 * - Launches concurrent video generation for declared `data-loom-video-prompt` slots under `full-media`,
 * - Extracts crisp first-frame posters + scroll-scrub frames when `ffmpeg` is available,
 * - Waits until video generation finishes by default (`initialWaitBudgetMs = 0`, no artificial time cap);
 *   only falls back to `onLateVideoReady` if a caller explicitly sets a finite positive initial budget.
 */
export async function hydrateDeclaredVideoSlotsForL4(
  input: HydrateL4VideoSlotsInput,
): Promise<HydrateL4VideoSlotsResult> {
  if (
    !input.mediaService ||
    !input.mediaCapabilities?.hasVideo ||
    input.effectiveMediaTier !== "full-media"
  ) {
    return { html: input.html, resolvedVideos: [], pendingLateCount: 0 };
  }

  const stampedHtml = stampDeclaredVideoSlotIds(input.html, 2);
  const videoSpecs = extractDeclaredVideoSlotsFromHtml(stampedHtml, 2);
  if (videoSpecs.length === 0) {
    return { html: stampedHtml, resolvedVideos: [], pendingLateCount: 0 };
  }

  const waitBudgetMs =
    input.initialWaitBudgetMs !== undefined ? Math.max(0, input.initialWaitBudgetMs) : 0;
  const resolvedMap = new Map<string, ResolvedArtifactVideoAsset>();
  const pendingTasks: Array<{ readonly spec: LoomVideoSlotSpec; readonly taskId: string }> = [];

  const materializeVideo = async (
    spec: LoomVideoSlotSpec,
    relFileName: string,
  ): Promise<ResolvedArtifactVideoAsset> => {
    const role: LoomVideoRole = spec.role === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
    const url = input.encodeFileUrl(input.agentId, relFileName);
    let posterUrl: string | undefined;
    let frameUrls: string[] = [];
    if (input.resolveSafeFilePath) {
      try {
        const absPath = await input.resolveSafeFilePath(relFileName);
        const rootAbs = deriveWorkspaceRoot(absPath, relFileName);
        if (rootAbs) {
          const extracted = await extractVideoPosterAndFrames({
            videoAbsPath: absPath,
            workspaceRootAbs: rootAbs,
            videoRelPath: relFileName,
            role,
          });
          if (extracted.posterRelPath) {
            posterUrl = input.encodeFileUrl(input.agentId, extracted.posterRelPath);
          }
          frameUrls = extracted.frameRelPaths.map((rel) => input.encodeFileUrl(input.agentId, rel));
        }
      } catch {
        // Non-blocking: raw MP4 remains playable even without ffmpeg frames.
      }
    }
    return {
      slot: spec.slot,
      url,
      ...(posterUrl ? { posterUrl } : {}),
      ...(frameUrls.length > 0 ? { frameUrls } : {}),
      role,
      prompt: spec.prompt,
    };
  };

  try {
    await input.mediaReady;
    await Promise.allSettled(
      videoSpecs.map(async (spec) => {
        const task = await input.mediaService!.generate({
          agentId: input.scopedKey,
          surface: "video",
          prompt: buildArtDirectedVideoPrompt({
            rawPrompt: spec.prompt,
            role: spec.role,
            designSystemText: input.designSystemMarkdown,
            styleAnchor: input.styleAnchor,
          }),
          aspect: spec.aspectRatio ?? "16:9",
          ...(spec.duration ? { length: spec.duration } : {}),
          ...(input.projectId ? { projectId: input.projectId } : {}),
        });
        pendingTasks.push({ spec, taskId: task.taskId });
        const done = await input.mediaService!.waitForTask(task.taskId, waitBudgetMs);
        if (done.status === "done" && done.file?.name) {
          resolvedMap.set(spec.slot, await materializeVideo(spec, done.file.name));
        }
      }),
    );
  } catch {
    // Non-blocking: return v1 HTML cleanly if media service errors.
  }

  const lateTasks = pendingTasks.filter((t) => !resolvedMap.has(t.spec.slot));
  if (lateTasks.length > 0 && input.onLateVideoReady) {
    for (const late of lateTasks) {
      void (async () => {
        try {
          const done = await input.mediaService!.waitForTask(late.taskId, 0);
          if (done.status === "done" && done.file?.name) {
            const asset = await materializeVideo(late.spec, done.file.name);
            if (input.readyToBackfill) {
              await input.readyToBackfill;
            }
            await input.onLateVideoReady?.(asset);
          }
        } catch {
          // Non-blocking background backfill
        }
      })();
    }
  }

  const nextHtml =
    resolvedMap.size > 0
      ? injectResolvedVideoSlotsIntoHtml(stampedHtml, resolvedMap, videoSpecs)
      : stampedHtml;

  return {
    html: nextHtml,
    resolvedVideos: [...resolvedMap.values()],
    pendingLateCount: lateTasks.length,
  };
}
