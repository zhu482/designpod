/**
 * L4 Unified Streaming Execution & Concurrent Media Orchestrator.
 *
 * Clean, single-responsibility boundary shared identically by Chat (`run-tools-loom-artifact.ts`)
 * and Canvas (`loom-canvas-artifact-jobs.ts`):
 * 1. Tall-screenshot anti-crush slicing (`1440x8000` -> crisp `1024px`-wide Hero + Mid viewports),
 * 2. Tier-1 personal asset mapping (`StagedExistingAsset` -> `PersonalVisualAssetCandidate` for 0ms fill),
 * 3. Unified layout-declared video slot extraction & concurrent hydration + late non-blocking backfill.
 */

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
import { upgradeImageSlotToVideoInHtml } from "../loom-pipeline/html-design-spec.js";
import type { StagedExistingAsset } from "./design-packet.js";

const L4_VIDEO_INITIAL_WAIT_BUDGET_MS = 15_000;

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
    '按当前 `DESIGN.md` 的真实分幕结构、画廊卡片、轨道元素与场景密度，**按需声明全部所需**的 `<img data-loom-image-prompt="..." ... />` 槽位（**严禁人为卡死张数上限**——长页旗舰站、多卡片画廊或 2.5D 轨道幕该配多少张就完整声明多少张；纯软件/极简文字页则克制留白、绝不硬凑废图；画内严禁文字/水印/UI 框）：',
    "- **视觉导演级提示词铁律（`data-loom-image-prompt` 严禁敷衍短词）**：按当前 `DESIGN.md` 真实媒介（实景摄影 / 棚拍静物 / 出版版画插画 / 精工 3D）用简洁精准的英文写清 4 要素——① 主体形态与真实材质微纹理（如拉丝金属/哑光陶瓷/织物或纸面肌理）；② 机位构图与景深/画面比例（摄影写焦段景深，插画/版画写构图与线面层次）；③ **全页统一的主光源方向与色温气质**（所有槽位同源同光向，绝不首屏暖胶片、中屏白棚拍、尾屏赛博霓虹）；④ 氛围克制与文字呼吸留白（严禁塑料感 3D CGI、过度 HDR 或蓝紫霓虹雾）。",
    "- 核心属性：`data-loom-aspect`（按容器选 `16:9` / `21:9` / `4:3` / `3:2` / `1:1` / `4:5` / `3:4` / `2:3`）、`data-loom-bg-hex`（当前区块实际底色 Hex，便于光影自然融合）。",
    "- 文字压图留白属性 `data-loom-safe-zone`：按文字真实落位选取 `center-clear` / `top-40` / `bottom-40` / `left-50` / `right-50` / `edge-frame` / `full-bleed-clean` / `atmosphere-backdrop`。",
    layoutDiscipline,
    "  1. **满屏出血 / 氛围底景**：铺满容器出血，大标题与主操作直接叠在安全区负空间上，零外框。",
    '  2. **前后分层叠压 / 透明前景悬浮**：声明 `data-loom-treatment="layered-depth"`（或 `data-loom-treatment="cutout"`）+ `data-loom-cutout="true"`，用于独立硬件、器物或前景元素与大字形成 Z 轴前后叠压（由生图模型原生输出透明底或同页底纯色棚拍图，配合 `object-fit: contain`、四边羽化融底与底层静态接触影，绝不做易啃边打洞的算法色差硬抠）。',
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
    "先判断**何时用视频、何时用静态图**（按当前 `DESIGN.md` 与整页叙事真实需求按需声明视频槽，不人为写死 1 个的上限——如旗舰硬件页可同时配首屏 `scroll-scrub` 环绕搓帧 + 中段内嵌 `ambient-loop` 视频卡 + 右下角预览短片；纯工具/阅读/极简文字页则不插视频）：",
    '- **全幅氛围循环（`data-loom-video-role="ambient-loop"`）**：适合品牌旗舰首屏或核心故事幕的缓慢自然光影、材质流动或空间氛围动态背景；在 `<video>` 上声明 `data-loom-video-slot="hero-video"`、`data-loom-video-prompt`（连贯克制镜头，零文字水印蓝紫霓虹）、`data-loom-video-role="ambient-loop"`、`data-loom-aspect` 及 `autoplay muted loop playsinline`，外层配优雅底色兜底与轻量暂停/播放控制。',
    '- **滚控拆帧舞台（`data-loom-video-role="scroll-scrub"`）**：适合硬件/工业产品/空间结构随滚动逐步演变的钉屏叙事幕；声明 `data-loom-video-role="scroll-scrub"` 与单镜匀速演变提示词，系统会自动抽取首帧 poster 与轻量 WebP 帧序列（≤45 帧，≤960px）写入 `#loom-video-manifest`（前端 Canvas 搓帧必须仅常驻当前进度前后 `±4` 帧 `ImageBitmap`、出窗调用 `.close()` 控内存 `<25MB`，移动端自动降级静帧 + CSS 2.5D 运镜，未就绪或无帧时自动回退底色/首帧或原片循环，绝不黑屏）。',
    '- **改用静态图而非视频**：人物特写、产品多图展陈、需要透明分层叠压（`layered-depth` / `cutout`）的前景物件、以及追求秒开静态构图张力的区块一律用 `<img data-loom-image-prompt="..." />`；纯工具/阅读/极简文字页不插视频。',
  ].join("\n");
}

/**
 * Deterministically stamps `data-loom-video-slot="video-slot-N"` onto any declared
 * `data-loom-video-prompt` tag missing an explicit slot ID so both immediate hydration and
 * late background video backfill always match the exact DOM element.
 */
export function stampDeclaredVideoSlotIds(html: string, maxSlots?: number): string {
  if (!html?.includes("data-loom-video-prompt")) return html;
  const cap =
    maxSlots !== undefined && Number.isFinite(maxSlots) && maxSlots > 0
      ? Math.round(maxSlots)
      : Number.POSITIVE_INFINITY;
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
  maxSlots?: number,
): readonly LoomVideoSlotSpec[] {
  if (!html?.includes("data-loom-video-prompt")) return [];
  const cap =
    maxSlots !== undefined && Number.isFinite(maxSlots) && maxSlots > 0
      ? Math.round(maxSlots)
      : Number.POSITIVE_INFINITY;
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
    const keyframeSlot = readAttr(attrs, "data-loom-keyframe-slot");
    const endframeSlot = readAttr(attrs, "data-loom-endframe-slot");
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
      ...(keyframeSlot ? { keyframeSlot } : {}),
      ...(endframeSlot ? { endframeSlot } : {}),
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
  /** Generated photo local paths by image slot ID so videos run keyframe-driven i2v/firstlast. */
  readonly resolvedImageFilePaths?: ReadonlyMap<string, string> | undefined;
  /** Generated photo URLs by image slot ID for instant zero-black-frame video poster fallback. */
  readonly resolvedImageUrls?: ReadonlyMap<string, string> | undefined;
  /** Additional video upgrade intents autonomously planned by Stage 3 Media Director. */
  readonly extraVideoSpecs?: readonly LoomVideoSlotSpec[] | undefined;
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
 * - Uses a finite initial wait budget (`15_000ms` by default, never infinite `0`) so fast videos
 *   land in v1 HTML while slow videos never deadlock delivery and instead backfill asynchronously
 *   via `onLateVideoReady` (with a finite 5-minute ceiling).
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

  const stampedHtml = stampDeclaredVideoSlotIds(input.html);
  const declaredSpecs = extractDeclaredVideoSlotsFromHtml(stampedHtml);
  const seenSlots = new Set(declaredSpecs.map((s) => s.slot));
  const videoSpecs: LoomVideoSlotSpec[] = [...declaredSpecs];
  for (const extra of input.extraVideoSpecs ?? []) {
    if (!extra.slot || !extra.prompt || seenSlots.has(extra.slot)) continue;
    seenSlots.add(extra.slot);
    videoSpecs.push(extra);
  }
  if (videoSpecs.length === 0) {
    return { html: stampedHtml, resolvedVideos: [], pendingLateCount: 0 };
  }

  const waitBudgetMs =
    input.initialWaitBudgetMs !== undefined && input.initialWaitBudgetMs > 0
      ? input.initialWaitBudgetMs
      : L4_VIDEO_INITIAL_WAIT_BUDGET_MS;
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
    const fallbackPosterUrl = spec.keyframeSlot
      ? input.resolvedImageUrls?.get(spec.keyframeSlot)
      : undefined;
    return {
      slot: spec.slot,
      url,
      ...(posterUrl || fallbackPosterUrl ? { posterUrl: posterUrl ?? fallbackPosterUrl } : {}),
      ...(frameUrls.length > 0 ? { frameUrls } : {}),
      role,
      prompt: spec.prompt,
    };
  };

  try {
    await input.mediaReady;
    const firstHeroImagePath = input.resolvedImageFilePaths?.values().next().value;
    await Promise.allSettled(
      videoSpecs.map(async (spec) => {
        const keyframePath =
          (spec.keyframeSlot ? input.resolvedImageFilePaths?.get(spec.keyframeSlot) : undefined) ??
          (spec.role !== "scroll-scrub" ? firstHeroImagePath : undefined);
        const endframePath = spec.endframeSlot
          ? input.resolvedImageFilePaths?.get(spec.endframeSlot)
          : undefined;
        const canFirstLast =
          Boolean(keyframePath && endframePath) &&
          Boolean(input.mediaCapabilities?.supportsFirstLastFrameVideo);
        const canI2v =
          Boolean(keyframePath) && Boolean(input.mediaCapabilities?.supportsImageToVideo);
        const videoRefPaths = canFirstLast
          ? [keyframePath!, endframePath!]
          : canI2v
            ? [keyframePath!]
            : [];
        const videoMode = canFirstLast ? "firstlast" : canI2v ? "i2v" : undefined;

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
          ...(videoMode ? { videoMode } : {}),
          ...(videoRefPaths.length > 0 ? { images: videoRefPaths } : {}),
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

  let nextHtml = stampedHtml;
  if (resolvedMap.size > 0) {
    nextHtml = injectResolvedVideoSlotsIntoHtml(nextHtml, resolvedMap, videoSpecs);
    for (const asset of resolvedMap.values()) {
      nextHtml = upgradeImageSlotToVideoInHtml({
        html: nextHtml,
        slot: asset.slot,
        videoUrl: asset.url,
        posterUrl: asset.posterUrl,
        role: asset.role,
        frameUrls: asset.frameUrls,
      });
    }
  }

  return {
    html: nextHtml,
    resolvedVideos: [...resolvedMap.values()],
    pendingLateCount: lateTasks.length,
  };
}
