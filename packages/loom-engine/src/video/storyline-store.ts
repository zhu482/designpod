import type {
  LegacyStoryboardPlanLike,
  LoomCanvasJsonValue,
  LoomCanvasRecord,
  StoryboardAsset,
  VideoStorylineProject,
} from "@designpod/canvas-contracts";
import {
  fromLegacyStoryboardPlan,
  parseVideoStorylineProject,
  toClipEditorTimeline,
  toLegacyStoryboardPlan,
} from "@designpod/canvas-contracts";
import { isDynamicRecord } from "../fs-utils.js";
import { pickLoomText } from "../locale-utils.js";
import type { StartVideoExportInput } from "../video-export.js";

function toJsonRecord(value: unknown): LoomCanvasRecord {
  return JSON.parse(JSON.stringify(value)) as LoomCanvasRecord;
}

/**
 * Resolves a unified v2 VideoStorylineProject from any storyboard/director canvas node.
 * Prefers native `node.videoStoryline` when present, and falls back seamlessly to
 * upgrading legacy v1 `node.storyboard` (+ scoped library assets) without mutating disk state.
 */
export function readNodeVideoStoryline(
  node: LoomCanvasRecord,
  globalStoryboardAssets?: readonly LoomCanvasRecord[],
): VideoStorylineProject | null {
  const id = typeof node.id === "string" && node.id.trim() ? node.id.trim() : "storyline-1";
  const title =
    typeof node.title === "string" && node.title.trim() ? node.title.trim() : "未命名视频";

  if (isDynamicRecord(node.videoStoryline)) {
    const parsed = parseVideoStorylineProject(node.videoStoryline, { id, title });
    if (parsed) return parsed;
  }

  if (isDynamicRecord(node.storyboard)) {
    const plan = node.storyboard as unknown as LegacyStoryboardPlanLike;
    const scopedLibrary = (globalStoryboardAssets ?? [])
      .filter((asset) => {
        if (!isDynamicRecord(asset)) return false;
        const owner = typeof asset.ownerStoryboardId === "string" ? asset.ownerStoryboardId : "";
        return !owner || owner === id;
      })
      .map((asset) => asset as unknown as StoryboardAsset);
    return fromLegacyStoryboardPlan(plan, {
      id,
      title,
      libraryAssets: scopedLibrary,
    });
  }

  return null;
}

/**
 * Applies an `upsert-video-storyline` queued canvas op defensively.
 * Keeps `videoStoryline` (v2 canonical SSOT) and `storyboard` (v1 legacy projection)
 * synchronized on the same canvas director node so existing cards and tools never break.
 */
export function buildUpsertedVideoStorylineNodes(input: {
  basicNodes: readonly LoomCanvasRecord[];
  rawOp: LoomCanvasRecord;
  locale?: string | null;
  id: string;
  fallbackPos: { x: number; y: number };
  width: number;
  height: number;
  linkedFile?: string | null;
}): { nextNodes: LoomCanvasRecord[]; project: VideoStorylineProject } | null {
  const rawPayload = isDynamicRecord(input.rawOp.storyline)
    ? input.rawOp.storyline
    : isDynamicRecord(input.rawOp.project)
      ? input.rawOp.project
      : null;
  if (!rawPayload) return null;

  const existing = input.basicNodes.find((n) => n.id === input.id);
  const defaultTitle =
    (typeof input.rawOp.title === "string" && input.rawOp.title.trim()) ||
    (typeof existing?.title === "string" && existing.title.trim()) ||
    pickLoomText(input.locale, "视频项目", "Video Project");

  const parsed = parseVideoStorylineProject(rawPayload, {
    id: input.id,
    title: defaultTitle,
  });
  if (!parsed) return null;

  const serializedStoryline = toJsonRecord(parsed);
  const legacyProjection = toJsonRecord(toLegacyStoryboardPlan(parsed));

  if (existing) {
    const nextNodes = input.basicNodes.map((node) => {
      if (node.id !== input.id) return node;
      return {
        ...node,
        title: parsed.title,
        storyboardEntryMode: "edit",
        videoStoryline: serializedStoryline as unknown as LoomCanvasJsonValue,
        storyboard: legacyProjection as unknown as LoomCanvasJsonValue,
        ...(input.linkedFile
          ? { projectFilePath: input.linkedFile, sourceMime: "application/json" }
          : {}),
      };
    });
    return { nextNodes, project: parsed };
  }

  const x =
    typeof input.rawOp.x === "number" && Number.isFinite(input.rawOp.x)
      ? input.rawOp.x
      : input.fallbackPos.x;
  const y =
    typeof input.rawOp.y === "number" && Number.isFinite(input.rawOp.y)
      ? input.rawOp.y
      : input.fallbackPos.y;

  const createdNode: LoomCanvasRecord = {
    id: input.id,
    kind: "storyboard",
    chatSyncZone: "creation",
    title: parsed.title,
    storyboardEntryMode: "edit",
    videoStoryline: serializedStoryline as unknown as LoomCanvasJsonValue,
    storyboard: legacyProjection as unknown as LoomCanvasJsonValue,
    ...(input.linkedFile
      ? { projectFilePath: input.linkedFile, sourceMime: "application/json" }
      : {}),
    x,
    y,
    width: input.width,
    height: input.height,
  };
  return {
    nextNodes: [...input.basicNodes, createdNode],
    project: parsed,
  };
}

/**
 * Converts a unified v2 VideoStorylineProject into a `StartVideoExportInput`
 * accepted directly by `LoomVideoExportManager.startJob`, reusing `toClipEditorTimeline`
 * as the single projection source of truth.
 */
export function buildVideoExportInputFromStoryline(
  project: VideoStorylineProject,
  options: {
    outputPath: string;
    format?: "mp4" | "webm" | "png";
    quality?: "low" | "medium" | "high" | "ultra";
    fps?: 24 | 30 | 60;
    width?: number;
    height?: number;
    includeAudio?: boolean;
  },
): StartVideoExportInput {
  const timeline = toClipEditorTimeline(project);
  const width = options.width ?? timeline.width ?? project.width;
  const height = options.height ?? timeline.height ?? project.height;
  const fps = options.fps ?? project.fps;
  const hasAudioClip = timeline.clips.some((c) => c.kind === "audio");

  return {
    outputPath: options.outputPath,
    options: {
      format: options.format ?? "mp4",
      quality: options.quality ?? "high",
      fps,
      width,
      height,
      includeAudio: options.includeAudio ?? true,
    },
    project: {
      settings: {
        width,
        height,
        fps,
        backgroundColor: "#000000",
      },
      tracks: [
        { id: "track-video-1", kind: "video" },
        ...(hasAudioClip ? [{ id: "track-audio-1", kind: "audio" as const }] : []),
      ],
      clips: timeline.clips.map((clip) => ({
        id: clip.id,
        trackId: clip.kind === "audio" ? "track-audio-1" : "track-video-1",
        kind: clip.kind,
        path: clip.path,
        start: clip.start,
        sourceIn: clip.sourceIn,
        duration: clip.duration,
        ...(clip.sourceDuration !== undefined ? { sourceDuration: clip.sourceDuration } : {}),
        ...(clip.playbackRate !== undefined ? { playbackRate: clip.playbackRate } : {}),
        ...(clip.loop !== undefined ? { loop: clip.loop } : {}),
        ...(clip.volume !== undefined ? { volume: clip.volume } : {}),
        ...(clip.muted !== undefined ? { muted: clip.muted } : {}),
        ...(clip.fadeIn !== undefined ? { fadeIn: clip.fadeIn } : {}),
        ...(clip.fadeOut !== undefined ? { fadeOut: clip.fadeOut } : {}),
        ...(clip.kind !== "audio"
          ? {
              transform: {
                fit: clip.fit ?? "cover",
              },
            }
          : {}),
      })),
    },
  };
}
