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
import type { StagedExistingAsset } from "./design-packet.js";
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

    const rawSlot = readAttr(attrs, "data-loom-video-slot") || `video-slot-${slots.length + 1}`;
    if (seen.has(rawSlot)) continue;
    seen.add(rawSlot);

    const rawRole = readAttr(attrs, "data-loom-video-role");
    const role: LoomVideoRole = rawRole === "scroll-scrub" ? "scroll-scrub" : "ambient-loop";
    const aspectRatio = readAttr(attrs, "data-loom-aspect") || "16:9";
    const rawDuration = Number.parseInt(readAttr(attrs, "data-loom-duration") ?? "", 10);
    const duration =
      Number.isFinite(rawDuration) && rawDuration >= 3 && rawDuration <= 12
        ? rawDuration
        : undefined;

    slots.push({
      slot: rawSlot,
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
 * - Returns v1 HTML within `initialWaitBudgetMs`, leaving slow videos to backfill via `onLateVideoReady`.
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

  const videoSpecs = extractDeclaredVideoSlotsFromHtml(input.html, 2);
  if (videoSpecs.length === 0) {
    return { html: input.html, resolvedVideos: [], pendingLateCount: 0 };
  }

  const waitBudgetMs = Math.max(0, input.initialWaitBudgetMs ?? 12_000);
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
          ...(spec.duration ? { duration: spec.duration } : {}),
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
          const done = await input.mediaService!.waitForTask(late.taskId, 180_000);
          if (done.status === "done" && done.file?.name) {
            const asset = await materializeVideo(late.spec, done.file.name);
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
      ? injectResolvedVideoSlotsIntoHtml(input.html, resolvedMap, videoSpecs)
      : input.html;

  return {
    html: nextHtml,
    resolvedVideos: [...resolvedMap.values()],
    pendingLateCount: lateTasks.length,
  };
}
