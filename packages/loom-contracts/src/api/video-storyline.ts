import type {
  StoryboardAspectRatio,
  StoryboardAsset,
  StoryboardAssetRef,
  StoryboardCameraMovement,
  StoryboardShotSize,
} from "./storyboard-assets.js";
import { normalizeStoryboardAspectRatio, storyboardAssetId } from "./storyboard-assets.js";

/**
 * Provider-neutral production engines for individual storyline segments.
 * Each engine outputs a standard playable clip (and optional source metadata)
 * into the same segment slot without coupling the director model to any vendor.
 */
export type VideoShotEngine = "ai_video" | "remotion" | "code" | "blender";

export const VIDEO_SHOT_ENGINES: readonly VideoShotEngine[] = [
  "ai_video",
  "remotion",
  "code",
  "blender",
];

/**
 * Generalized visual and audio project anchor kinds.
 * Strictly supersedes short-drama-only "character" | "scene" while keeping both
 * as first-class built-in kinds so narrative/drama workflows stay 100% compatible.
 */
export type VideoProjectAssetKind =
  | "character"
  | "scene"
  | "subject"
  | "style"
  | "webpage"
  | "model3d"
  | "audio";

export const VIDEO_PROJECT_ASSET_KINDS: readonly VideoProjectAssetKind[] = [
  "character",
  "scene",
  "subject",
  "style",
  "webpage",
  "model3d",
  "audio",
];

export type VideoSegmentState = "still" | "video" | "gap";

export const VIDEO_SEGMENT_STATES: readonly VideoSegmentState[] = ["still", "video", "gap"];

export interface VideoProjectAsset {
  id: string;
  kind: VideoProjectAssetKind;
  name: string;
  description: string;
  revision: number;
  /** Optional canvas card id that wired this asset into the video project. */
  sourceNodeId?: string;
  /** Optional workspace-relative path (image, html, glb, wav/mp3, etc.). */
  sourcePath?: string;
  mimeType?: string;
  visualStyle?: string;
  /** Preserves full legacy StoryboardAsset payload when upgraded from character/scene cards. */
  legacyStoryboardAsset?: StoryboardAsset;
}

export interface VideoSegmentVersion {
  version: number;
  state: "still" | "video";
  engine: VideoShotEngine;
  note: string;
  createdAt: string;
  stillPath?: string;
  videoPath?: string;
  mimeType?: string;
  sourceDuration?: number;
  engineConfig?: Record<string, unknown>;
}

export interface VideoSegmentBridgeContext {
  prevSegmentId?: string;
  nextSegmentId?: string;
  prompt?: string;
}

export interface VideoStorylineSegment {
  id: string;
  /** Short chronological label shown on storyline & timeline, e.g. "01", "02-A", "02-B". */
  code: string;
  beatLabel: string;
  state: VideoSegmentState;
  /** Estimated duration (for still/gap) or visible clip duration (for video), in seconds. */
  durationSec: number;
  /** Core narrative prose: what this segment tells in the continuous storyline. */
  story: string;
  /** Optional narration / on-screen subtitle line. */
  subtitle: string;
  /** Concise description of how this segment flows into the next segment. */
  nextFlow: string;
  engine: VideoShotEngine;
  engineConfig?: Record<string, unknown>;
  /** Unified references to any project asset (character, scene, subject, style, webpage, model3d). */
  assetRefs: StoryboardAssetRef[];
  stillPath?: string;
  videoPath?: string;
  mimeType?: string;
  /** Originating canvas node (or group) id when synced from a canvas wire. */
  sourceNodeId?: string;
  /** Originating member node id when synced from a multi-item canvas group. */
  sourceMemberId?: string;
  /** Originating workspace HTML path when baked from a webpage / motion card. */
  sourceHtmlPath?: string;
  /** Non-destructive source media trim in-point (seconds). */
  sourceIn: number;
  /** Intrinsic source media duration when known (seconds). */
  sourceDuration?: number;
  /** Playback speed multiplier (0.25..4). */
  playbackRate: number;
  /** Audio volume multiplier (0..2). */
  volume: number;
  muted: boolean;
  /** Lineage link when this segment was split from a parent segment. */
  parentSegmentId?: string;
  bridgeContext?: VideoSegmentBridgeContext;
  activeVersion: number;
  versions: VideoSegmentVersion[];
  /** Preserved optional camera/cinematography metadata for legacy storyboard round-trips. */
  shotSize?: StoryboardShotSize;
  cameraMovement?: StoryboardCameraMovement;
  lighting?: string;
  sound?: string;
  finalPrompt?: string;
}

export interface VideoMusicTrack {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  /** Originating canvas audio card id when synced from a canvas wire. */
  sourceNodeId?: string;
  /** Optional tempo in beats per minute used for beat-grid display & resize snapping. */
  bpm?: number;
  offsetSec: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  beatMarkers?: number[];
}

export interface VideoStorylineProject {
  version: 2;
  id: string;
  title: string;
  aspectRatio: StoryboardAspectRatio;
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  visualStyle: string;
  beatSnapEnabled: boolean;
  assets: VideoProjectAsset[];
  segments: VideoStorylineSegment[];
  music?: VideoMusicTrack;
  /** Linked canvas script text card ID synced bidirectionally with segment stories. */
  scriptNodeId?: string;
  exportedVideoPath?: string;
}

export interface LegacyStoryboardShotLike {
  id?: string;
  description?: string;
  shotSize?: string;
  cameraMovement?: string;
  durationSec?: number;
  dialogue?: string;
  lighting?: string;
  sound?: string;
  finalPrompt?: string;
  selectedImagePath?: string;
  imagePath?: string;
  videoPath?: string;
  characters?: Array<StoryboardAssetRef | string>;
  scene?: StoryboardAssetRef | string;
}

export interface LegacyStoryboardPlanLike {
  version?: number;
  aspectRatio?: string;
  visualStyle?: string;
  referenceRoles?: Record<string, string>;
  assets?: StoryboardAsset[];
  shots?: LegacyStoryboardShotLike[];
}

const ASSET_KIND_ALIASES: Readonly<Record<string, VideoProjectAssetKind>> = {
  character: "character",
  人物: "character",
  角色: "character",
  cast: "character",
  scene: "scene",
  场景: "scene",
  location: "scene",
  subject: "subject",
  product: "subject",
  prop: "subject",
  产品: "subject",
  主体: "subject",
  道具: "subject",
  style: "style",
  风格: "style",
  风格参考: "style",
  moodboard: "style",
  webpage: "webpage",
  html: "webpage",
  web: "webpage",
  ui: "webpage",
  网页: "webpage",
  界面: "webpage",
  model3d: "model3d",
  "3d": "model3d",
  glb: "model3d",
  blender: "model3d",
  模型: "model3d",
  三维: "model3d",
  audio: "audio",
  music: "audio",
  bgm: "audio",
  sound: "audio",
  音乐: "audio",
  配乐: "audio",
  音频: "audio",
};

const ENGINE_ALIASES: Readonly<Record<string, VideoShotEngine>> = {
  ai_video: "ai_video",
  "ai-video": "ai_video",
  video: "ai_video",
  generative: "ai_video",
  remotion: "remotion",
  html: "remotion",
  webpage: "remotion",
  code: "code",
  canvas: "code",
  webgl: "code",
  threejs: "code",
  blender: "blender",
  "3d": "blender",
  model3d: "blender",
};

const ASPECT_DIMENSIONS: Readonly<
  Record<StoryboardAspectRatio, { width: number; height: number }>
> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:3": { width: 1440, height: 1080 },
  "3:4": { width: 1080, height: 1440 },
};

export function roundStorylineSec(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function clampStorylineNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function normalizeVideoProjectAssetKind(
  value: unknown,
  fallback: VideoProjectAssetKind = "subject",
): VideoProjectAssetKind {
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (key in ASSET_KIND_ALIASES) return ASSET_KIND_ALIASES[key]!;
  }
  return fallback;
}

export function normalizeVideoShotEngine(
  value: unknown,
  fallback: VideoShotEngine = "ai_video",
): VideoShotEngine {
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (key in ENGINE_ALIASES) return ENGINE_ALIASES[key]!;
  }
  return fallback;
}

/**
 * Canonical asset id matching `storyboardAssetId` for character/scene kinds so
 * upgraded legacy assets preserve exact 1:1 identity.
 */
export function videoProjectAssetId(kind: VideoProjectAssetKind, name: string): string {
  if (kind === "character" || kind === "scene") {
    return storyboardAssetId(kind, name);
  }
  return `${kind}:${encodeURIComponent(name.trim().normalize("NFKC").toLocaleLowerCase())}`;
}

export function dimensionsForAspectRatio(ratio: StoryboardAspectRatio): {
  width: number;
  height: number;
} {
  return ASPECT_DIMENSIONS[ratio];
}

export function fromStoryboardAsset(asset: StoryboardAsset): VideoProjectAsset {
  const variants = Array.isArray(asset.variants) ? asset.variants : [];
  const activeVariant = variants.find((v) => v.id === asset.activeVariantId) ?? variants[0];
  const revision =
    typeof asset.revision === "number" && Number.isFinite(asset.revision) && asset.revision > 0
      ? Math.round(asset.revision)
      : 1;
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    description: typeof asset.description === "string" ? asset.description : "",
    revision,
    ...(activeVariant?.referenceNodeId ? { sourceNodeId: activeVariant.referenceNodeId } : {}),
    ...(activeVariant?.referencePath ? { sourcePath: activeVariant.referencePath } : {}),
    ...(asset.visualStyle ? { visualStyle: asset.visualStyle } : {}),
    ...(variants.length > 0 ? { legacyStoryboardAsset: structuredClone(asset) } : {}),
  };
}

export function toStoryboardAsset(asset: VideoProjectAsset): StoryboardAsset | null {
  if (asset.kind !== "character" && asset.kind !== "scene") return null;
  if (asset.legacyStoryboardAsset) {
    return {
      ...structuredClone(asset.legacyStoryboardAsset),
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      description: asset.description,
      revision: asset.revision,
      ...(asset.visualStyle ? { visualStyle: asset.visualStyle } : {}),
    };
  }
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    description: asset.description,
    revision: Math.max(1, Math.round(asset.revision || 1)),
    ...(asset.visualStyle ? { visualStyle: asset.visualStyle } : {}),
    activeVariantId: "default",
    variants: [
      {
        id: "default",
        name: "默认",
        description: asset.description,
        ...(asset.sourcePath ? { referencePath: asset.sourcePath } : {}),
        ...(asset.sourceNodeId ? { referenceNodeId: asset.sourceNodeId } : {}),
      },
    ],
  };
}

export function createEmptyVideoStorylineProject(input: {
  id: string;
  title: string;
  aspectRatio?: StoryboardAspectRatio;
  fps?: 24 | 30 | 60;
  visualStyle?: string;
}): VideoStorylineProject {
  const aspectRatio = normalizeStoryboardAspectRatio(input.aspectRatio, "16:9");
  const dims = dimensionsForAspectRatio(aspectRatio);
  return {
    version: 2,
    id: input.id,
    title: input.title.trim() || "未命名视频",
    aspectRatio,
    width: dims.width,
    height: dims.height,
    fps: input.fps ?? 30,
    visualStyle: input.visualStyle ?? "",
    beatSnapEnabled: true,
    assets: [],
    segments: [],
  };
}
