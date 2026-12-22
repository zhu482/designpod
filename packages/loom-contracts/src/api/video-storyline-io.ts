import type {
  ClipEditorTimeline,
  ClipEditorTimelineClip,
  ClipEditorTrackState,
} from "./clip-editor.js";
import type {
  StoryboardAspectRatio,
  StoryboardAsset,
  StoryboardAssetRef,
  StoryboardCameraMovement,
  StoryboardShotSize,
} from "./storyboard-assets.js";
import {
  normalizeStoryboardAspectRatio,
  normalizeStoryboardCameraMovement,
  normalizeStoryboardShotSize,
} from "./storyboard-assets.js";
import type {
  LegacyStoryboardPlanLike,
  VideoMusicTrack,
  VideoProjectAsset,
  VideoProjectAssetKind,
  VideoSegmentBridgeContext,
  VideoSegmentState,
  VideoSegmentVersion,
  VideoStorylineProject,
  VideoStorylineSegment,
} from "./video-storyline.js";
import {
  clampStorylineNumber,
  dimensionsForAspectRatio,
  fromStoryboardAsset,
  normalizeVideoProjectAssetKind,
  normalizeVideoShotEngine,
  roundStorylineSec,
  toStoryboardAsset,
  videoProjectAssetId,
} from "./video-storyline.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeFps(value: unknown): 24 | 30 | 60 {
  if (value === 24 || value === 30 || value === 60) return value;
  return 30;
}

function normalizeDimension(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 64) return fallback;
  return Math.max(64, Math.min(7680, Math.round(value / 2) * 2));
}

function inferMimeTypeFromPath(path: string, fallback: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a")) return "audio/mp4";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
  return fallback;
}

function dedupeAssetRefs(refs: readonly StoryboardAssetRef[]): StoryboardAssetRef[] {
  const seen = new Set<string>();
  const out: StoryboardAssetRef[] = [];
  for (const ref of refs) {
    const assetId = ref.assetId.trim();
    if (!assetId) continue;
    const variantId = ref.variantId?.trim();
    const key = `${assetId}::${variantId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(variantId ? { assetId, variantId } : { assetId });
  }
  return out;
}

function parseAssetRef(
  raw: unknown,
  fallbackKind?: VideoProjectAssetKind,
): StoryboardAssetRef | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.includes(":") || !fallbackKind) return { assetId: trimmed };
    return { assetId: videoProjectAssetId(fallbackKind, trimmed) };
  }
  if (!isRecord(raw)) return null;
  const rawId =
    (typeof raw.assetId === "string" && raw.assetId.trim()) ||
    (typeof raw.id === "string" && raw.id.trim()) ||
    (typeof raw.name === "string" && raw.name.trim()) ||
    "";
  if (!rawId) return null;
  const assetId =
    rawId.includes(":") || !fallbackKind ? rawId : videoProjectAssetId(fallbackKind, rawId);
  const variantId =
    typeof raw.variantId === "string" && raw.variantId.trim() ? raw.variantId.trim() : undefined;
  return variantId ? { assetId, variantId } : { assetId };
}

function parseProjectAsset(raw: unknown): VideoProjectAsset | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return null;
  const kind = normalizeVideoProjectAssetKind(raw.kind, "subject");
  const id =
    typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : videoProjectAssetId(kind, name);
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const revision =
    typeof raw.revision === "number" && Number.isFinite(raw.revision) && raw.revision > 0
      ? Math.round(raw.revision)
      : 1;
  const sourceNodeId =
    typeof raw.sourceNodeId === "string" && raw.sourceNodeId.trim()
      ? raw.sourceNodeId.trim()
      : undefined;
  const sourcePath =
    typeof raw.sourcePath === "string" && raw.sourcePath.trim()
      ? raw.sourcePath.trim()
      : typeof raw.referencePath === "string" && raw.referencePath.trim()
        ? raw.referencePath.trim()
        : undefined;
  const mimeType =
    typeof raw.mimeType === "string" && raw.mimeType.trim()
      ? raw.mimeType.trim()
      : sourcePath
        ? inferMimeTypeFromPath(sourcePath, "application/octet-stream")
        : undefined;
  const visualStyle =
    typeof raw.visualStyle === "string" && raw.visualStyle.trim()
      ? raw.visualStyle.trim()
      : undefined;
  return {
    id,
    kind,
    name,
    description,
    revision,
    ...(sourceNodeId ? { sourceNodeId } : {}),
    ...(sourcePath ? { sourcePath } : {}),
    ...(mimeType ? { mimeType } : {}),
    ...(visualStyle ? { visualStyle } : {}),
    ...(isRecord(raw.legacyStoryboardAsset)
      ? { legacyStoryboardAsset: raw.legacyStoryboardAsset as unknown as StoryboardAsset }
      : {}),
  };
}

function parseMusicTrack(raw: unknown): VideoMusicTrack | undefined {
  if (!isRecord(raw)) return undefined;
  const path = typeof raw.path === "string" ? raw.path.trim() : "";
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "BGM";
  if (!path && !name) return undefined;
  const bpm =
    typeof raw.bpm === "number" && Number.isFinite(raw.bpm) && raw.bpm >= 30 && raw.bpm <= 260
      ? Math.round(raw.bpm * 10) / 10
      : undefined;
  const beatMarkers = Array.isArray(raw.beatMarkers)
    ? raw.beatMarkers
        .filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0)
        .map(roundStorylineSec)
        .sort((a, b) => a - b)
    : undefined;
  const sourceNodeId =
    typeof raw.sourceNodeId === "string" && raw.sourceNodeId.trim()
      ? raw.sourceNodeId.trim()
      : undefined;
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "music-main",
    name,
    path,
    mimeType:
      typeof raw.mimeType === "string" && raw.mimeType.trim()
        ? raw.mimeType.trim()
        : inferMimeTypeFromPath(path, "audio/mpeg"),
    ...(sourceNodeId ? { sourceNodeId } : {}),
    ...(bpm !== undefined ? { bpm } : {}),
    offsetSec: Math.max(
      0,
      roundStorylineSec(typeof raw.offsetSec === "number" ? raw.offsetSec : 0),
    ),
    volume: clampStorylineNumber(typeof raw.volume === "number" ? raw.volume : 1, 0, 2),
    muted: Boolean(raw.muted),
    fadeIn: Math.max(0, roundStorylineSec(typeof raw.fadeIn === "number" ? raw.fadeIn : 0)),
    fadeOut: Math.max(0, roundStorylineSec(typeof raw.fadeOut === "number" ? raw.fadeOut : 0)),
    ...(beatMarkers && beatMarkers.length > 0 ? { beatMarkers } : {}),
  };
}

function parseSegmentVersion(raw: unknown, fallbackIndex: number): VideoSegmentVersion | null {
  if (!isRecord(raw)) return null;
  const state = raw.state === "video" ? "video" : "still";
  const version =
    typeof raw.version === "number" && Number.isFinite(raw.version) && raw.version > 0
      ? Math.round(raw.version)
      : fallbackIndex + 1;
  const engine = normalizeVideoShotEngine(raw.engine, "ai_video");
  const note = typeof raw.note === "string" ? raw.note.trim() : `v${version}`;
  const createdAt =
    typeof raw.createdAt === "string" && raw.createdAt.trim()
      ? raw.createdAt.trim()
      : new Date(0).toISOString();
  const stillPath =
    typeof raw.stillPath === "string" && raw.stillPath.trim() ? raw.stillPath.trim() : undefined;
  const videoPath =
    typeof raw.videoPath === "string" && raw.videoPath.trim() ? raw.videoPath.trim() : undefined;
  const mimeType =
    typeof raw.mimeType === "string" && raw.mimeType.trim() ? raw.mimeType.trim() : undefined;
  const sourceDuration =
    typeof raw.sourceDuration === "number" &&
    Number.isFinite(raw.sourceDuration) &&
    raw.sourceDuration > 0
      ? roundStorylineSec(raw.sourceDuration)
      : undefined;
  return {
    version,
    state,
    engine,
    note,
    createdAt,
    ...(stillPath ? { stillPath } : {}),
    ...(videoPath ? { videoPath } : {}),
    ...(mimeType ? { mimeType } : {}),
    ...(sourceDuration !== undefined ? { sourceDuration } : {}),
    ...(isRecord(raw.engineConfig) ? { engineConfig: { ...raw.engineConfig } } : {}),
  };
}

function parseSegment(raw: unknown, index: number): VideoStorylineSegment | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `seg-${index + 1}`;
  const code =
    typeof raw.code === "string" && raw.code.trim()
      ? raw.code.trim()
      : String(index + 1).padStart(2, "0");
  const state: VideoSegmentState =
    raw.state === "video" || raw.state === "gap" || raw.state === "still"
      ? raw.state
      : typeof raw.videoPath === "string" && raw.videoPath.trim()
        ? "video"
        : "still";
  const durationSec = roundStorylineSec(
    clampStorylineNumber(typeof raw.durationSec === "number" ? raw.durationSec : 3, 0.4, 60),
  );
  const engine = normalizeVideoShotEngine(raw.engine, "ai_video");
  const rawRefs = Array.isArray(raw.assetRefs)
    ? raw.assetRefs
        .map((entry) => parseAssetRef(entry))
        .filter((entry): entry is StoryboardAssetRef => entry !== null)
    : [];
  const stillPath =
    typeof raw.stillPath === "string" && raw.stillPath.trim() ? raw.stillPath.trim() : undefined;
  const videoPath =
    typeof raw.videoPath === "string" && raw.videoPath.trim() ? raw.videoPath.trim() : undefined;
  const mimeType =
    typeof raw.mimeType === "string" && raw.mimeType.trim()
      ? raw.mimeType.trim()
      : videoPath
        ? inferMimeTypeFromPath(videoPath, "video/mp4")
        : stillPath
          ? inferMimeTypeFromPath(stillPath, "image/png")
          : undefined;
  const sourceIn = Math.max(
    0,
    roundStorylineSec(typeof raw.sourceIn === "number" ? raw.sourceIn : 0),
  );
  const sourceDuration =
    typeof raw.sourceDuration === "number" &&
    Number.isFinite(raw.sourceDuration) &&
    raw.sourceDuration > 0
      ? roundStorylineSec(raw.sourceDuration)
      : undefined;
  const versions = Array.isArray(raw.versions)
    ? raw.versions
        .map((v, idx) => parseSegmentVersion(v, idx))
        .filter((v): v is VideoSegmentVersion => v !== null)
    : [];
  const activeVersion =
    typeof raw.activeVersion === "number" &&
    Number.isFinite(raw.activeVersion) &&
    raw.activeVersion > 0
      ? Math.round(raw.activeVersion)
      : (versions[versions.length - 1]?.version ?? 1);
  const bridgeContext: VideoSegmentBridgeContext | undefined = isRecord(raw.bridgeContext)
    ? {
        ...(typeof raw.bridgeContext.prevSegmentId === "string" &&
        raw.bridgeContext.prevSegmentId.trim()
          ? { prevSegmentId: raw.bridgeContext.prevSegmentId.trim() }
          : {}),
        ...(typeof raw.bridgeContext.nextSegmentId === "string" &&
        raw.bridgeContext.nextSegmentId.trim()
          ? { nextSegmentId: raw.bridgeContext.nextSegmentId.trim() }
          : {}),
        ...(typeof raw.bridgeContext.prompt === "string" && raw.bridgeContext.prompt.trim()
          ? { prompt: raw.bridgeContext.prompt.trim() }
          : {}),
      }
    : undefined;

  const sourceNodeId =
    typeof raw.sourceNodeId === "string" && raw.sourceNodeId.trim()
      ? raw.sourceNodeId.trim()
      : undefined;
  const sourceMemberId =
    typeof raw.sourceMemberId === "string" && raw.sourceMemberId.trim()
      ? raw.sourceMemberId.trim()
      : undefined;
  const sourceHtmlPath =
    typeof raw.sourceHtmlPath === "string" && raw.sourceHtmlPath.trim()
      ? raw.sourceHtmlPath.trim()
      : undefined;

  return {
    id,
    code,
    beatLabel:
      typeof raw.beatLabel === "string" && raw.beatLabel.trim()
        ? raw.beatLabel.trim()
        : state === "gap"
          ? "待补齐"
          : `第 ${index + 1} 幕`,
    state,
    durationSec,
    story: typeof raw.story === "string" ? raw.story : "",
    subtitle: typeof raw.subtitle === "string" ? raw.subtitle : "",
    nextFlow: typeof raw.nextFlow === "string" ? raw.nextFlow : "",
    engine,
    ...(isRecord(raw.engineConfig) ? { engineConfig: { ...raw.engineConfig } } : {}),
    assetRefs: dedupeAssetRefs(rawRefs),
    ...(stillPath ? { stillPath } : {}),
    ...(videoPath ? { videoPath } : {}),
    ...(mimeType ? { mimeType } : {}),
    ...(sourceNodeId ? { sourceNodeId } : {}),
    ...(sourceMemberId ? { sourceMemberId } : {}),
    ...(sourceHtmlPath ? { sourceHtmlPath } : {}),
    sourceIn,
    ...(sourceDuration !== undefined ? { sourceDuration } : {}),
    playbackRate: clampStorylineNumber(
      typeof raw.playbackRate === "number" ? raw.playbackRate : 1,
      0.25,
      4,
    ),
    volume: clampStorylineNumber(typeof raw.volume === "number" ? raw.volume : 1, 0, 2),
    muted: Boolean(raw.muted),
    ...(typeof raw.parentSegmentId === "string" && raw.parentSegmentId.trim()
      ? { parentSegmentId: raw.parentSegmentId.trim() }
      : {}),
    ...(bridgeContext ? { bridgeContext } : {}),
    activeVersion,
    versions,
    ...(typeof raw.shotSize === "string"
      ? { shotSize: normalizeStoryboardShotSize(raw.shotSize) }
      : {}),
    ...(typeof raw.cameraMovement === "string"
      ? { cameraMovement: normalizeStoryboardCameraMovement(raw.cameraMovement) }
      : {}),
    ...(typeof raw.lighting === "string" ? { lighting: raw.lighting } : {}),
    ...(typeof raw.sound === "string" ? { sound: raw.sound } : {}),
    ...(typeof raw.finalPrompt === "string" ? { finalPrompt: raw.finalPrompt } : {}),
  };
}

/**
 * Lossless upgrade from legacy v1 StoryboardPlan (character/scene/shots) to unified v2 VideoStorylineProject.
 */
export function fromLegacyStoryboardPlan(
  plan: LegacyStoryboardPlanLike,
  options?: {
    id?: string;
    title?: string;
    libraryAssets?: readonly StoryboardAsset[];
    shotVideoPaths?: Readonly<Record<string, string>>;
  },
): VideoStorylineProject {
  const aspectRatio = normalizeStoryboardAspectRatio(plan.aspectRatio, "16:9");
  const dims = dimensionsForAspectRatio(aspectRatio);
  const assetsById = new Map<string, VideoProjectAsset>();
  for (const a of plan.assets ?? []) {
    const converted = fromStoryboardAsset(a);
    assetsById.set(converted.id, converted);
  }
  for (const a of options?.libraryAssets ?? []) {
    if (!assetsById.has(a.id)) {
      assetsById.set(a.id, fromStoryboardAsset(a));
    }
  }

  const rawShots = Array.isArray(plan.shots) ? plan.shots : [];
  const segments: VideoStorylineSegment[] = rawShots.map((shot, idx) => {
    const id = typeof shot.id === "string" && shot.id.trim() ? shot.id.trim() : `shot-${idx + 1}`;
    const code = String(idx + 1).padStart(2, "0");
    const stillPath =
      (typeof shot.selectedImagePath === "string" && shot.selectedImagePath.trim()) ||
      (typeof shot.imagePath === "string" && shot.imagePath.trim()) ||
      undefined;
    const videoPath =
      options?.shotVideoPaths?.[id]?.trim() ||
      (typeof shot.videoPath === "string" && shot.videoPath.trim()) ||
      undefined;
    const state: VideoSegmentState = videoPath ? "video" : "still";
    const durationSec = roundStorylineSec(
      clampStorylineNumber(typeof shot.durationSec === "number" ? shot.durationSec : 4, 0.4, 60),
    );
    const refs: StoryboardAssetRef[] = [];
    for (const c of shot.characters ?? []) {
      const parsed = parseAssetRef(c, "character");
      if (parsed) refs.push(parsed);
    }
    if (shot.scene) {
      const parsedScene = parseAssetRef(shot.scene, "scene");
      if (parsedScene) refs.push(parsedScene);
    }
    const mimeType = videoPath
      ? inferMimeTypeFromPath(videoPath, "video/mp4")
      : stillPath
        ? inferMimeTypeFromPath(stillPath, "image/png")
        : undefined;
    const initialVersion: VideoSegmentVersion = {
      version: 1,
      state: state === "video" ? "video" : "still",
      engine: "ai_video",
      note: state === "video" ? "v1 · 导入视频" : "v1 · 分镜静帧",
      createdAt: new Date(0).toISOString(),
      ...(stillPath ? { stillPath } : {}),
      ...(videoPath ? { videoPath } : {}),
      ...(mimeType ? { mimeType } : {}),
    };
    return {
      id,
      code,
      beatLabel: `镜头 ${code}`,
      state,
      durationSec,
      story: typeof shot.description === "string" ? shot.description.trim() : "",
      subtitle: typeof shot.dialogue === "string" ? shot.dialogue.trim() : "",
      nextFlow: "",
      engine: "ai_video",
      assetRefs: dedupeAssetRefs(refs),
      ...(stillPath ? { stillPath } : {}),
      ...(videoPath ? { videoPath } : {}),
      ...(mimeType ? { mimeType } : {}),
      sourceIn: 0,
      playbackRate: 1,
      volume: 1,
      muted: false,
      activeVersion: 1,
      versions: [initialVersion],
      ...(typeof shot.shotSize === "string"
        ? { shotSize: normalizeStoryboardShotSize(shot.shotSize) }
        : {}),
      ...(typeof shot.cameraMovement === "string"
        ? { cameraMovement: normalizeStoryboardCameraMovement(shot.cameraMovement) }
        : {}),
      ...(typeof shot.lighting === "string" ? { lighting: shot.lighting } : {}),
      ...(typeof shot.sound === "string" ? { sound: shot.sound } : {}),
      ...(typeof shot.finalPrompt === "string" ? { finalPrompt: shot.finalPrompt } : {}),
    };
  });

  return {
    version: 2,
    id: options?.id?.trim() || "storyline-1",
    title: options?.title?.trim() || "未命名视频",
    aspectRatio,
    width: dims.width,
    height: dims.height,
    fps: 30,
    visualStyle: typeof plan.visualStyle === "string" ? plan.visualStyle.trim() : "",
    beatSnapEnabled: true,
    assets: [...assetsById.values()],
    segments,
  };
}

/**
 * Projects a unified v2 VideoStorylineProject back to a legacy v1 StoryboardPlan
 * for backward compatibility with existing canvas cards and tools.
 */
export function toLegacyStoryboardPlan(project: VideoStorylineProject): {
  version: 1;
  aspectRatio: StoryboardAspectRatio;
  visualStyle: string;
  referenceRoles: Record<string, "character" | "scene" | "style" | "prop">;
  assets: StoryboardAsset[];
  shots: Array<{
    id: string;
    description: string;
    shotSize: StoryboardShotSize;
    cameraMovement: StoryboardCameraMovement;
    durationSec: number;
    dialogue: string;
    lighting: string;
    sound: string;
    finalPrompt: string;
    characters: StoryboardAssetRef[];
    scene?: StoryboardAssetRef;
    selectedImagePath?: string;
  }>;
} {
  const assetKindById = new Map<string, VideoProjectAssetKind>(
    project.assets.map((a) => [a.id, a.kind]),
  );
  const legacyAssets = project.assets
    .map(toStoryboardAsset)
    .filter((a): a is StoryboardAsset => a !== null);
  const shots = project.segments
    .filter((seg) => seg.state !== "gap")
    .map((seg) => {
      const characters: StoryboardAssetRef[] = [];
      let scene: StoryboardAssetRef | undefined;
      for (const ref of seg.assetRefs) {
        const kind = assetKindById.get(ref.assetId);
        if (kind === "scene" || (!kind && ref.assetId.startsWith("scene:"))) {
          if (!scene) scene = ref;
        } else if (kind === "character" || (!kind && ref.assetId.startsWith("character:"))) {
          characters.push(ref);
        }
      }
      return {
        id: seg.id,
        description: seg.story,
        shotSize: seg.shotSize ?? "中景",
        cameraMovement: seg.cameraMovement ?? "固定",
        durationSec: seg.durationSec,
        dialogue: seg.subtitle,
        lighting: seg.lighting ?? "",
        sound: seg.sound ?? "",
        finalPrompt: seg.finalPrompt ?? "",
        characters,
        ...(scene ? { scene } : {}),
        ...(seg.stillPath ? { selectedImagePath: seg.stillPath } : {}),
      };
    });
  return {
    version: 1,
    aspectRatio: project.aspectRatio,
    visualStyle: project.visualStyle,
    referenceRoles: {},
    assets: legacyAssets,
    shots,
  };
}

/**
 * Defensive parser that accepts either a native v2 VideoStorylineProject
 * or a legacy v1 StoryboardPlan and normalizes it into a clean v2 project.
 */
export function parseVideoStorylineProject(
  raw: unknown,
  defaults?: { id?: string; title?: string },
): VideoStorylineProject | null {
  if (!isRecord(raw)) return null;

  if (!Array.isArray(raw.segments) && Array.isArray(raw.shots)) {
    return fromLegacyStoryboardPlan(raw as unknown as LegacyStoryboardPlanLike, {
      ...(defaults?.id ? { id: defaults.id } : {}),
      ...(defaults?.title ? { title: defaults.title } : {}),
    });
  }

  if (!Array.isArray(raw.segments)) return null;

  const aspectRatio = normalizeStoryboardAspectRatio(raw.aspectRatio, "16:9");
  const defaultDims = dimensionsForAspectRatio(aspectRatio);
  const assets: VideoProjectAsset[] = [];
  const seenAssetIds = new Set<string>();
  if (Array.isArray(raw.assets)) {
    for (const item of raw.assets) {
      const parsed = parseProjectAsset(item);
      if (parsed && !seenAssetIds.has(parsed.id)) {
        seenAssetIds.add(parsed.id);
        assets.push(parsed);
      }
    }
  }

  const segments: VideoStorylineSegment[] = [];
  const seenSegIds = new Set<string>();
  for (let i = 0; i < raw.segments.length; i += 1) {
    const parsed = parseSegment(raw.segments[i], i);
    if (!parsed) continue;
    const uniqueId = seenSegIds.has(parsed.id) ? `${parsed.id}-${i + 1}` : parsed.id;
    seenSegIds.add(uniqueId);
    segments.push(uniqueId === parsed.id ? parsed : { ...parsed, id: uniqueId });
  }

  const music = parseMusicTrack(raw.music);
  const scriptNodeId =
    typeof raw.scriptNodeId === "string" && raw.scriptNodeId.trim()
      ? raw.scriptNodeId.trim()
      : undefined;
  const exportedVideoPath =
    typeof raw.exportedVideoPath === "string" && raw.exportedVideoPath.trim()
      ? raw.exportedVideoPath.trim()
      : undefined;

  return {
    version: 2,
    id: (typeof raw.id === "string" && raw.id.trim()) || defaults?.id?.trim() || "storyline-1",
    title:
      (typeof raw.title === "string" && raw.title.trim()) ||
      defaults?.title?.trim() ||
      "未命名视频",
    aspectRatio,
    width: normalizeDimension(raw.width, defaultDims.width),
    height: normalizeDimension(raw.height, defaultDims.height),
    fps: normalizeFps(raw.fps),
    visualStyle: typeof raw.visualStyle === "string" ? raw.visualStyle.trim() : "",
    beatSnapEnabled: raw.beatSnapEnabled !== false,
    assets,
    segments,
    ...(music ? { music } : {}),
    ...(scriptNodeId ? { scriptNodeId } : {}),
    ...(exportedVideoPath ? { exportedVideoPath } : {}),
  };
}

/**
 * Direct bridge to `ClipEditorTimeline` so the existing local FFmpeg export pipeline
 * (`packages/loom-engine/src/video-export.ts`) can render any VideoStorylineProject.
 */
export function toClipEditorTimeline(
  project: VideoStorylineProject,
  options?: { playhead?: number; selectedSegmentId?: string },
): ClipEditorTimeline {
  const clips: ClipEditorTimelineClip[] = [];
  let cursor = 0;

  for (const seg of project.segments) {
    const start = roundStorylineSec(cursor);
    const duration = roundStorylineSec(Math.max(0.1, seg.durationSec));
    cursor = roundStorylineSec(cursor + duration);

    if (seg.state === "gap") continue;

    if (seg.state === "video" && seg.videoPath) {
      clips.push({
        id: seg.id,
        kind: "video",
        name: `${seg.code} ${seg.beatLabel}`.trim(),
        path: seg.videoPath,
        mimeType: seg.mimeType || inferMimeTypeFromPath(seg.videoPath, "video/mp4"),
        ...(seg.sourceNodeId ? { sourceNodeId: seg.sourceNodeId } : {}),
        ...(seg.sourceMemberId ? { sourceMemberId: seg.sourceMemberId } : {}),
        ...(seg.sourceHtmlPath ? { sourceHtmlPath: seg.sourceHtmlPath } : {}),
        ...(seg.story?.trim() ? { story: seg.story } : {}),
        ...(seg.subtitle?.trim() ? { subtitle: seg.subtitle } : {}),
        ...(seg.nextFlow?.trim() ? { nextFlow: seg.nextFlow } : {}),
        start,
        sourceIn: seg.sourceIn,
        duration,
        ...(seg.sourceDuration !== undefined ? { sourceDuration: seg.sourceDuration } : {}),
        volume: seg.volume,
        muted: seg.muted,
        fit: "cover",
        track: 0,
        playbackRate: seg.playbackRate,
      });
    } else if (seg.stillPath) {
      clips.push({
        id: seg.id,
        kind: "image",
        name: `${seg.code} ${seg.beatLabel}`.trim(),
        path: seg.stillPath,
        mimeType: seg.mimeType || inferMimeTypeFromPath(seg.stillPath, "image/png"),
        ...(seg.sourceNodeId ? { sourceNodeId: seg.sourceNodeId } : {}),
        ...(seg.sourceMemberId ? { sourceMemberId: seg.sourceMemberId } : {}),
        ...(seg.sourceHtmlPath ? { sourceHtmlPath: seg.sourceHtmlPath } : {}),
        ...(seg.story?.trim() ? { story: seg.story } : {}),
        ...(seg.subtitle?.trim() ? { subtitle: seg.subtitle } : {}),
        ...(seg.nextFlow?.trim() ? { nextFlow: seg.nextFlow } : {}),
        start,
        sourceIn: 0,
        duration,
        fit: "cover",
        track: 0,
      });
    }
  }

  const totalDur = roundStorylineSec(cursor);
  const trackStates: ClipEditorTrackState[] = [{ kind: "visual", index: 0 }];

  if (project.music?.path && totalDur > 0) {
    clips.push({
      id: project.music.id,
      kind: "audio",
      name: project.music.name,
      path: project.music.path,
      mimeType: project.music.mimeType || inferMimeTypeFromPath(project.music.path, "audio/mpeg"),
      ...(project.music.sourceNodeId ? { sourceNodeId: project.music.sourceNodeId } : {}),
      start: 0,
      sourceIn: project.music.offsetSec,
      duration: totalDur,
      volume: project.music.volume,
      muted: project.music.muted,
      fadeIn: project.music.fadeIn,
      fadeOut: project.music.fadeOut,
      track: 0,
      loop: true,
    });
    trackStates.push({
      kind: "audio",
      index: 0,
      muted: project.music.muted,
    });
  }

  const playhead = clampStorylineNumber(options?.playhead ?? 0, 0, totalDur);
  return {
    version: 1,
    clips,
    playhead,
    ...(options?.selectedSegmentId ? { selectedClipId: options.selectedSegmentId } : {}),
    width: project.width,
    height: project.height,
    trackStates,
    ...(project.scriptNodeId ? { scriptNodeId: project.scriptNodeId } : {}),
  };
}
