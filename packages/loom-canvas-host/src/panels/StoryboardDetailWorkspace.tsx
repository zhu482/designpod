import "../video/video-header.css";
import "../video/video-studio.css";
import "../video/video-timeline.css";
import "../video/storyline/storyline-workspace.css";
import type { VideoStorylineProject } from "@designpod/canvas-contracts";
import {
  addStorylineSegment,
  createEmptyVideoStorylineProject,
  deleteStorylineSegment,
  projectDurationSec,
  reorderStorylineSegment,
  resizeStorylineSegment,
  resolveSegmentAtTime,
  segmentStartSec,
  serializeStorylineToScriptMarkdown,
  setProjectMusic,
  splitStorylineSegment,
  toClipEditorTimeline,
  updateSegmentStory,
} from "@designpod/canvas-contracts";
import { Download, LoaderCircle, Undo2 } from "lucide-react";
import React from "react";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import type { LoomVideoExportOptions } from "../video";
import {
  clampNumber,
  dispatchTimelineSavedToCanvas,
  executeVideoExport,
  isTimelineManifestPath,
  PlaybackClock,
  PreviewStage,
  videoProjectIdForPath,
} from "../video";
import type { StorylineSidebarTab } from "../video/storyline/StorylineSidebar";
import { StorylineSidebar } from "../video/storyline/StorylineSidebar";
import { StorylineTimelineDock } from "../video/storyline/StorylineTimelineDock";
import {
  createStorylineHistory,
  parseInitialStoryline,
  parseStorylineDocument,
  pushStorylineHistory,
  redoStorylineHistory,
  serializeStorylineDocument,
  storylineToLoomVideoProject,
  undoStorylineHistory,
} from "../video/storyline/storyline-bridge";
import { ExportVideoModal } from "../video/VideoModals";
import { useRafPanelResize } from "../video/video-workspace-helpers";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import {
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import type { LoomPanelMountHandle, LoomPanelToastAdapter } from "./shared";
import { createReactPanelMount } from "./shared";
import type { LoomVideoWorkspacePort } from "./VideoDetailWorkspace";

export interface ParsedStoryboardShotView {
  index: number;
  id: string;
  description: string;
  shotSize: string;
  cameraMovement: string;
  durationSec: number;
  dialogue: string;
  lighting: string;
  sound: string;
}

export interface ParsedStoryboardAssetView {
  id: string;
  kind: "character" | "scene";
  name: string;
  description: string;
}

export interface ParsedStoryboardDetailView {
  aspectRatio: string;
  visualStyle: string;
  assets: ParsedStoryboardAssetView[];
  shots: ParsedStoryboardShotView[];
  totalSeconds: number;
}

export function parseStoryboardDetailView(raw: string): ParsedStoryboardDetailView | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.shots)) {
      const aspectRatio =
        typeof rec.aspectRatio === "string" && rec.aspectRatio ? rec.aspectRatio : "16:9";
      const visualStyle = typeof rec.visualStyle === "string" ? rec.visualStyle.trim() : "";
      const assets: ParsedStoryboardAssetView[] = [];
      if (Array.isArray(rec.assets)) {
        for (const item of rec.assets) {
          if (typeof item !== "object" || item === null) continue;
          const a = item as Record<string, unknown>;
          const name = typeof a.name === "string" ? a.name.trim() : "";
          if (!name) continue;
          assets.push({
            id: typeof a.id === "string" && a.id ? a.id : name,
            kind: a.kind === "scene" ? "scene" : "character",
            name,
            description: typeof a.description === "string" ? a.description.trim() : "",
          });
        }
      }
      const shots: ParsedStoryboardShotView[] = [];
      let totalSeconds = 0;
      for (let i = 0; i < rec.shots.length; i += 1) {
        const sRaw = rec.shots[i];
        if (typeof sRaw !== "object" || sRaw === null) continue;
        const s = sRaw as Record<string, unknown>;
        const durationSec =
          typeof s.durationSec === "number" && s.durationSec > 0 ? s.durationSec : 4;
        totalSeconds += durationSec;
        shots.push({
          index: i + 1,
          id: typeof s.id === "string" && s.id ? s.id : `shot-${i + 1}`,
          description: typeof s.description === "string" ? s.description.trim() : "",
          shotSize: typeof s.shotSize === "string" ? s.shotSize.trim() : "",
          cameraMovement: typeof s.cameraMovement === "string" ? s.cameraMovement.trim() : "",
          durationSec,
          dialogue: typeof s.dialogue === "string" ? s.dialogue.trim() : "",
          lighting: typeof s.lighting === "string" ? s.lighting.trim() : "",
          sound: typeof s.sound === "string" ? s.sound.trim() : "",
        });
      }
      return { aspectRatio, visualStyle, assets, shots, totalSeconds };
    }
    const v2 = parseInitialStoryline(raw, { id: "storyboard", title: "Storyboard" });
    if (!v2) return null;
    const assets: ParsedStoryboardAssetView[] = v2.assets
      .filter((a) => a.kind === "character" || a.kind === "scene")
      .map((a) => ({
        id: a.id,
        kind: a.kind === "scene" ? "scene" : "character",
        name: a.name,
        description: a.description ?? "",
      }));
    const shots: ParsedStoryboardShotView[] = v2.segments.map((seg, i) => ({
      index: i + 1,
      id: seg.id,
      description: seg.story,
      shotSize: "",
      cameraMovement: seg.nextFlow,
      durationSec: seg.durationSec,
      dialogue: seg.subtitle,
      lighting: "",
      sound: "",
    }));
    return {
      aspectRatio: v2.aspectRatio,
      visualStyle: v2.visualStyle ?? "",
      assets,
      shots,
      totalSeconds: projectDurationSec(v2),
    };
  } catch {
    return null;
  }
}

export interface LoomTimelineDetailScope {
  displayTitle: string;
  sourceNodeId?: string | undefined;
  totalSegments: number;
  totalDurationSec: number;
  segmentIndex: number;
  segmentId?: string | undefined;
  segmentCode?: string | undefined;
  segmentLabel?: string | undefined;
  segmentState?: "still" | "video" | "gap" | undefined;
  segmentDurationSec?: number | undefined;
  segmentStory?: string | undefined;
  segmentSubtitle?: string | undefined;
  segmentNextFlow?: string | undefined;
  segmentMediaPath?: string | undefined;
  segmentHtmlPath?: string | undefined;
  musicName?: string | undefined;
  musicBpm?: number | undefined;
}

export function buildTimelineScopedPrompt(input: {
  filePath: string;
  fileName: string;
  userPrompt: string;
  scope?: LoomTimelineDetailScope | undefined;
}): string {
  const s = input.scope;
  const lines: string[] = [
    `[Active Timeline Detail: "${s?.displayTitle || input.fileName}" (path: ${input.filePath}${s?.sourceNodeId ? `, card_id: ${s.sourceNodeId}` : ""})]`,
    `The user is currently editing this video timeline inside the Storyline Timeline Player (${s ? `${s.totalSegments} segments, ${s.totalDurationSec.toFixed(1)}s total` : "active timeline"}).`,
    `Read the latest timeline file with \`loom_canvas_query(action="read_file", path="${input.filePath}")\` first if needed. Preserve untouched segments, story text, subtitles, and music BPM when making targeted edits. Use \`loom_clip\` for timeline clip edits, \`render_code_video\` (via \`loom_clip\`) for HTML/code motion rendering, \`loom_media\` for AI video/image/audio generation, or \`loom_canvas(action="write_file", path="${input.filePath}")\` when updating storyline notes/subtitles/nextFlow directly inside the manifest. The open player hot-reloads automatically after save; reply concisely with what changed.`,
  ];

  if (s?.segmentId) {
    const shotNo = s.segmentIndex >= 0 ? s.segmentIndex + 1 : 1;
    const stateDesc =
      s.segmentState === "video"
        ? "video clip"
        : s.segmentState === "gap"
          ? "empty gap (ready to fill)"
          : "still frame";
    const focusLines = [
      "",
      `Currently focused segment: #${shotNo}/${s.totalSegments} (${s.segmentCode || String(shotNo).padStart(2, "0")} · ${s.segmentLabel || "Untitled"}, id: ${s.segmentId}, state: ${stateDesc}, duration: ${(s.segmentDurationSec ?? 0).toFixed(1)}s)`,
    ];
    if (s.segmentStory?.trim()) focusLines.push(`- Story: ${s.segmentStory.trim()}`);
    if (s.segmentSubtitle?.trim()) focusLines.push(`- Subtitle: ${s.segmentSubtitle.trim()}`);
    if (s.segmentNextFlow?.trim())
      focusLines.push(`- Transition to next: ${s.segmentNextFlow.trim()}`);
    if (s.segmentMediaPath) focusLines.push(`- Media path: ${s.segmentMediaPath}`);
    if (s.segmentHtmlPath) focusLines.push(`- Source HTML card path: ${s.segmentHtmlPath}`);
    lines.push(...focusLines);
  }

  if (s?.musicName) {
    lines.push(`- Music track: ${s.musicName}${s.musicBpm ? ` (${s.musicBpm} BPM)` : ""}`);
  }

  lines.push("", input.userPrompt);
  return lines.join("\n");
}

export interface LoomStoryboardDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  initialRawContent: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: Pick<LoomWorkspaceFileSyncPort, "writeFile"> &
    Partial<Pick<LoomWorkspaceFileSyncPort, "statFile" | "readTextFile">>;
  videoPort?: LoomVideoWorkspacePort | undefined;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onBackToCanvas?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onTimelineScopeChange?: ((scope: LoomTimelineDetailScope | null) => void) | undefined;
  onFlushSaveReady?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

function resolveSegmentIdFromClipId(clipId: string | null): string | null {
  if (!clipId) return null;
  return clipId.startsWith("sub-") ? clipId.slice(4) : clipId;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function LoomStoryboardDetailWorkspace(props: LoomStoryboardDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const rawMode = Boolean(props.rawMode);

  const displayTitle = React.useMemo(
    () => props.fileName.replace(/\.(?:storyboard|timeline|clip)\.json$/i, "") || props.fileName,
    [props.fileName],
  );
  const projectKey = React.useMemo(
    () => videoProjectIdForPath(props.agentId, props.filePath),
    [props.agentId, props.filePath],
  );

  const parsedDoc = React.useMemo(
    () => parseStorylineDocument(props.initialRawContent, { id: projectKey, title: displayTitle }),
    [props.initialRawContent, projectKey, displayTitle],
  );
  const initialParsed = parsedDoc?.project ?? null;
  const sourceMetaRef = React.useRef({
    sourceKind: parsedDoc?.sourceKind,
    sourceNodeId: parsedDoc?.sourceNodeId,
  });
  sourceMetaRef.current = {
    sourceKind: parsedDoc?.sourceKind,
    sourceNodeId: parsedDoc?.sourceNodeId,
  };

  const [history, setHistory] = React.useState(() =>
    createStorylineHistory(
      initialParsed ?? createEmptyVideoStorylineProject({ id: projectKey, title: displayTitle }),
    ),
  );
  const storyline = history.present;
  const storylineRef = React.useRef(storyline);
  storylineRef.current = storyline;

  const [leftTab, setLeftTab] = React.useState<StorylineSidebarTab>("story");
  const [selectedSegmentId, setSelectedSegmentId] = React.useState<string | null>(
    () => storyline.segments[0]?.id ?? null,
  );
  const [leftWidth, setLeftWidth] = React.useState(308);
  const [timelineHeight, setTimelineHeight] = React.useState(184);

  const [showExportModal, setShowExportModal] = React.useState(false);
  const [exportState, setExportState] = React.useState<{
    busy: boolean;
    progress: number;
    error: string | null;
    jobId: string | null;
  }>({ busy: false, progress: 0, error: null, jobId: null });

  const clockRef = React.useRef<PlaybackClock | null>(null);
  if (!clockRef.current) {
    clockRef.current = new PlaybackClock();
  }
  const clock = clockRef.current;

  const propsRef = React.useRef(props);
  propsRef.current = props;
  const lastSavedJsonRef = React.useRef<string>(props.initialRawContent);
  const lastSelfWriteAtRef = React.useRef<number>(0);
  const saveTimerRef = React.useRef<number | null>(null);
  const pendingSaveRef = React.useRef<{
    agentId: string;
    serverId?: string | undefined;
    filePath: string;
    json: string;
    project: VideoStorylineProject;
    sourceNodeId?: string | undefined;
    fileSyncPort: Pick<LoomWorkspaceFileSyncPort, "writeFile"> &
      Partial<Pick<LoomWorkspaceFileSyncPort, "statFile" | "readTextFile">>;
  } | null>(null);
  const exportAbortRef = React.useRef<AbortController | null>(null);
  const onRawModeChangeRef = React.useRef(props.onRawModeChange);
  onRawModeChangeRef.current = props.onRawModeChange;

  // Publish live focus + native detail composer scope so the host AI knows the active shot.
  const selectedSegmentIndex = React.useMemo(
    () =>
      selectedSegmentId ? storyline.segments.findIndex((s) => s.id === selectedSegmentId) : -1,
    [selectedSegmentId, storyline.segments],
  );
  const selectedSegment =
    selectedSegmentIndex >= 0 ? storyline.segments[selectedSegmentIndex] : undefined;

  React.useEffect(() => {
    const activeLabel = selectedSegment
      ? `${selectedSegment.code} · ${selectedSegment.beatLabel}`
      : undefined;
    publishLoomLiveFocusWith(props.fileSyncPort, {
      agentId: props.agentId,
      serverId: props.serverId,
      readOnly: props.readOnly,
      activeView: "file",
      activeFilePath: props.filePath,
      activeFileKind: "video",
      ...(activeLabel ? { activeElementLabel: activeLabel } : {}),
    });
  }, [
    props.agentId,
    props.filePath,
    props.fileSyncPort,
    props.readOnly,
    props.serverId,
    selectedSegment,
  ]);

  const onTimelineScopeChangeRef = React.useRef(props.onTimelineScopeChange);
  onTimelineScopeChangeRef.current = props.onTimelineScopeChange;

  React.useEffect(() => {
    onTimelineScopeChangeRef.current?.({
      displayTitle: storyline.title || displayTitle,
      ...(sourceMetaRef.current.sourceNodeId
        ? { sourceNodeId: sourceMetaRef.current.sourceNodeId }
        : {}),
      totalSegments: storyline.segments.length,
      totalDurationSec: projectDurationSec(storyline),
      segmentIndex: selectedSegmentIndex,
      ...(selectedSegment
        ? {
            segmentId: selectedSegment.id,
            segmentCode: selectedSegment.code,
            segmentLabel: selectedSegment.beatLabel,
            segmentState: selectedSegment.state,
            segmentDurationSec: selectedSegment.durationSec,
            segmentStory: selectedSegment.story,
            segmentSubtitle: selectedSegment.subtitle,
            segmentNextFlow: selectedSegment.nextFlow,
            ...(selectedSegment.videoPath || selectedSegment.stillPath
              ? { segmentMediaPath: selectedSegment.videoPath || selectedSegment.stillPath }
              : {}),
            ...(selectedSegment.sourceHtmlPath
              ? { segmentHtmlPath: selectedSegment.sourceHtmlPath }
              : {}),
          }
        : {}),
      ...(storyline.music
        ? {
            musicName: storyline.music.name,
            ...(storyline.music.bpm !== undefined ? { musicBpm: storyline.music.bpm } : {}),
          }
        : {}),
    });
  }, [displayTitle, selectedSegment, selectedSegmentIndex, storyline]);

  React.useEffect(
    () => () => {
      onTimelineScopeChangeRef.current?.(null);
    },
    [],
  );

  // Fall back to raw JSON view when the file is unparseable.
  React.useEffect(() => {
    if (!initialParsed && !rawMode) {
      onRawModeChangeRef.current?.(true);
    }
  }, [initialParsed, rawMode]);

  // Auto-open export modal when opened via canvas timeline card's quick Export action.
  const autoActionHandledRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const actionKey = `${props.filePath}::${parsedDoc?.autoAction ?? ""}`;
    if (parsedDoc?.autoAction === "export" && autoActionHandledRef.current !== actionKey) {
      autoActionHandledRef.current = actionKey;
      if (propsRef.current.videoPort) {
        setShowExportModal(true);
      }
    }
  }, [parsedDoc?.autoAction, props.filePath]);

  // Sync external updates (e.g. tab switch or AI modifying the storyboard file on disk).
  React.useEffect(() => {
    if (!initialParsed) return;
    if (props.initialRawContent === lastSavedJsonRef.current) return;
    lastSavedJsonRef.current = props.initialRawContent;
    setHistory(createStorylineHistory(initialParsed));
    setSelectedSegmentId((prev) =>
      prev && initialParsed.segments.some((s) => s.id === prev)
        ? prev
        : (initialParsed.segments[0]?.id ?? null),
    );
  }, [initialParsed, props.initialRawContent]);

  // Hot-reload when the Agent or another view updates this .timeline.json / .storyboard.json on disk.
  React.useEffect(() => {
    const port = props.fileSyncPort;
    if (!port.statFile || !port.readTextFile) return;
    const watchPort: Pick<LoomWorkspaceFileSyncPort, "statFile" | "readTextFile"> = {
      statFile: port.statFile,
      readTextFile: port.readTextFile,
    };
    return startExternalFileWatcherWith(watchPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () => pendingSaveRef.current !== null,
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () => lastSavedJsonRef.current,
      onExternalContent: (nextRaw) => {
        const parsed = parseStorylineDocument(nextRaw, { id: projectKey, title: displayTitle });
        if (!parsed) return;
        lastSavedJsonRef.current = nextRaw;
        sourceMetaRef.current = {
          sourceKind: parsed.sourceKind,
          sourceNodeId: parsed.sourceNodeId ?? sourceMetaRef.current.sourceNodeId,
        };
        setHistory(createStorylineHistory(parsed.project));
        setSelectedSegmentId((prev) =>
          prev && parsed.project.segments.some((s) => s.id === prev)
            ? prev
            : (parsed.project.segments[0]?.id ?? null),
        );
        if (
          parsed.sourceKind === "timeline_manifest" ||
          isTimelineManifestPath(propsRef.current.filePath)
        ) {
          const projected = toClipEditorTimeline(parsed.project);
          dispatchTimelineSavedToCanvas({
            agentId: propsRef.current.agentId,
            filePath: propsRef.current.filePath,
            ...(sourceMetaRef.current.sourceNodeId
              ? { nodeId: sourceMetaRef.current.sourceNodeId }
              : {}),
            title: parsed.project.title,
            width: parsed.project.width,
            height: parsed.project.height,
            clips: projected.clips,
            ...(projected.trackStates ? { trackStates: projected.trackStates } : {}),
            savedAt: Date.now(),
          });
        }
      },
    });
  }, [displayTitle, projectKey, props.fileSyncPort]);

  const flushPendingSave = React.useCallback((): Promise<void> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return Promise.resolve();
    pendingSaveRef.current = null;
    lastSavedJsonRef.current = pending.json;
    lastSelfWriteAtRef.current = Date.now();
    return pending.fileSyncPort
      .writeFile({
        agentId: pending.agentId,
        ...(pending.serverId !== undefined ? { serverId: pending.serverId } : {}),
        path: pending.filePath,
        text: pending.json,
      })
      .then(() => {
        if (
          sourceMetaRef.current.sourceKind === "timeline_manifest" ||
          isTimelineManifestPath(pending.filePath)
        ) {
          const projected = toClipEditorTimeline(pending.project);
          const scriptMarkdown = pending.project.scriptNodeId
            ? serializeStorylineToScriptMarkdown(pending.project)
            : undefined;
          dispatchTimelineSavedToCanvas({
            agentId: pending.agentId,
            filePath: pending.filePath,
            ...(pending.sourceNodeId ? { nodeId: pending.sourceNodeId } : {}),
            title: pending.project.title,
            width: pending.project.width,
            height: pending.project.height,
            clips: projected.clips,
            ...(projected.trackStates ? { trackStates: projected.trackStates } : {}),
            ...(pending.project.scriptNodeId ? { scriptNodeId: pending.project.scriptNodeId } : {}),
            ...(scriptMarkdown ? { scriptMarkdown } : {}),
            savedAt: Date.now(),
          });
        }
        propsRef.current.onSaved?.();
      })
      .catch(() => {
        propsRef.current.toast?.error?.(
          pickLocaleText(
            propsRef.current.locale,
            "保存故事线失败，请重试",
            "Failed to save storyline",
          ),
        );
      });
  }, []);

  const onFlushSaveReadyRef = React.useRef(props.onFlushSaveReady);
  onFlushSaveReadyRef.current = props.onFlushSaveReady;
  React.useEffect(() => {
    onFlushSaveReadyRef.current?.(flushPendingSave);
    return () => {
      onFlushSaveReadyRef.current?.(null);
    };
  }, [flushPendingSave]);

  React.useEffect(
    () => () => {
      void flushPendingSave();
      exportAbortRef.current?.abort();
      clock.dispose();
    },
    [clock, flushPendingSave],
  );

  const schedulePersist = React.useCallback(
    (next: VideoStorylineProject) => {
      const latest = propsRef.current;
      if (latest.readOnly) return;
      const json = serializeStorylineDocument(next, {
        filePath: latest.filePath,
        sourceKind: sourceMetaRef.current.sourceKind,
        sourceNodeId: sourceMetaRef.current.sourceNodeId,
      });
      if (json === lastSavedJsonRef.current) return;
      pendingSaveRef.current = {
        agentId: latest.agentId,
        serverId: latest.serverId,
        filePath: latest.filePath,
        json,
        project: next,
        sourceNodeId: sourceMetaRef.current.sourceNodeId,
        fileSyncPort: latest.fileSyncPort,
      };
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        flushPendingSave();
      }, 600);
    },
    [flushPendingSave],
  );

  const commitStoryline = React.useCallback(
    (updater: (prev: VideoStorylineProject) => VideoStorylineProject, coalesceKey?: string) => {
      if (propsRef.current.readOnly) {
        propsRef.current.toast?.error?.(
          pickLocaleText(
            propsRef.current.locale,
            "当前为只读权限，无法修改故事线",
            "Read-only permission: cannot modify storyline",
          ),
        );
        return;
      }
      let nextToSave: VideoStorylineProject | null = null;
      setHistory((prev) => {
        const nextPresent = updater(prev.present);
        if (nextPresent === prev.present) return prev;
        nextToSave = nextPresent;
        return pushStorylineHistory(prev, nextPresent, coalesceKey);
      });
      queueMicrotask(() => {
        if (nextToSave) schedulePersist(nextToSave);
      });
    },
    [schedulePersist],
  );

  const handleUndo = React.useCallback(() => {
    let nextToSave: VideoStorylineProject | null = null;
    setHistory((prev) => {
      const next = undoStorylineHistory(prev);
      if (next !== prev) nextToSave = next.present;
      return next;
    });
    queueMicrotask(() => {
      if (nextToSave) schedulePersist(nextToSave);
    });
  }, [schedulePersist]);

  const handleRedo = React.useCallback(() => {
    let nextToSave: VideoStorylineProject | null = null;
    setHistory((prev) => {
      const next = redoStorylineHistory(prev);
      if (next !== prev) nextToSave = next.present;
      return next;
    });
    queueMicrotask(() => {
      if (nextToSave) schedulePersist(nextToSave);
    });
  }, [schedulePersist]);

  // Project v2 Storyline -> standard LoomVideoProject for PreviewStage & FFmpeg export.
  const projectedVideoProject = React.useMemo(
    () => storylineToLoomVideoProject(storyline),
    [storyline],
  );
  const totalSec = React.useMemo(() => projectDurationSec(storyline), [storyline]);

  React.useEffect(() => {
    clock.setMeta({
      duration: totalSec,
      fps: storyline.fps,
    });
  }, [clock, totalSec, storyline.fps]);

  // Follow playhead across segment boundaries during playback (zero per-frame re-renders).
  React.useEffect(() => {
    return clock.subscribeTime((t) => {
      if (!clock.isPlaying()) return;
      const hit = resolveSegmentAtTime(storylineRef.current, t);
      if (!hit) return;
      setSelectedSegmentId((prev) => (prev === hit.segment.id ? prev : hit.segment.id));
    });
  }, [clock]);

  const handleSelectSegment = React.useCallback(
    (segmentId: string) => {
      setSelectedSegmentId(segmentId);
      const cur = storylineRef.current;
      const start = segmentStartSec(cur, segmentId);
      const seg = cur.segments.find((s) => s.id === segmentId);
      if (!seg) return;
      const now = clock.getTime();
      if (now < start || now >= start + seg.durationSec) {
        clock.seek(start + Math.min(0.05, seg.durationSec * 0.25));
      }
    },
    [clock],
  );

  const handleSeek = React.useCallback(
    (timeSec: number) => {
      clock.seek(timeSec);
      const hit = resolveSegmentAtTime(storylineRef.current, timeSec);
      if (hit) setSelectedSegmentId(hit.segment.id);
    },
    [clock],
  );

  const handleUpdateSegment = React.useCallback(
    (segmentId: string, patch: { story?: string; subtitle?: string; nextFlow?: string }) => {
      commitStoryline((prev) => updateSegmentStory(prev, segmentId, patch), `story-${segmentId}`);
    },
    [commitStoryline],
  );

  const handleReorderSegment = React.useCallback(
    (fromId: string, toId: string) => {
      commitStoryline((prev) => reorderStorylineSegment(prev, fromId, toId));
    },
    [commitStoryline],
  );

  const handleResizeSegment = React.useCallback(
    (segmentId: string, nextDurationSec: number) => {
      commitStoryline(
        (prev) => resizeStorylineSegment(prev, segmentId, nextDurationSec),
        `resize-${segmentId}`,
      );
    },
    [commitStoryline],
  );

  const handleAddSegment = React.useCallback(() => {
    let createdId: string | null = null;
    let seekTo = 0;
    commitStoryline((prev) => {
      const selIdx = selectedSegmentId
        ? prev.segments.findIndex((s) => s.id === selectedSegmentId)
        : -1;
      const insertIndex = selIdx >= 0 ? selIdx + 1 : prev.segments.length;
      const res = addStorylineSegment(prev, { durationSec: 3 }, insertIndex);
      createdId = res.segment.id;
      seekTo = segmentStartSec(res.project, res.segment.id);
      return res.project;
    });
    queueMicrotask(() => {
      if (createdId) {
        setSelectedSegmentId(createdId);
        clock.seek(seekTo);
      }
    });
  }, [clock, commitStoryline, selectedSegmentId]);

  const handleSplitAtPlayhead = React.useCallback(() => {
    const t = clock.getTime();
    let splitRightId: string | null = null;
    let failReason: "empty" | "gap" | "too_short" | null = null;
    commitStoryline((prev) => {
      const res = splitStorylineSegment(prev, t);
      if (!res.ok) {
        failReason = res.reason;
        return prev;
      }
      splitRightId = res.rightSegment.id;
      return res.project;
    });
    queueMicrotask(() => {
      if (splitRightId) {
        setSelectedSegmentId(splitRightId);
      } else if (failReason === "gap") {
        propsRef.current.toast?.error?.(
          pickLocaleText(propsRef.current.locale, "空档位置无法切割", "Cannot split inside a gap"),
        );
      } else if (failReason === "too_short") {
        propsRef.current.toast?.error?.(
          pickLocaleText(
            propsRef.current.locale,
            "请把播放头移到分镜中间再切割",
            "Move the playhead away from the clip edge to split",
          ),
        );
      }
    });
  }, [clock, commitStoryline]);

  const handleDeleteSelected = React.useCallback(
    (mode: "ripple" | "leave_gap") => {
      if (!selectedSegmentId) return;
      let nextSelected: string | null = null;
      commitStoryline((prev) => {
        const idx = prev.segments.findIndex((s) => s.id === selectedSegmentId);
        if (idx === -1) return prev;
        const res = deleteStorylineSegment(prev, selectedSegmentId, mode);
        if (res.gapSegment) {
          nextSelected = res.gapSegment.id;
        } else {
          nextSelected =
            res.project.segments[Math.min(idx, res.project.segments.length - 1)]?.id ?? null;
        }
        return res.project;
      });
      queueMicrotask(() => {
        setSelectedSegmentId(nextSelected);
      });
    },
    [commitStoryline, selectedSegmentId],
  );

  const handleToggleBeatSnap = React.useCallback(() => {
    commitStoryline((prev) => ({
      ...prev,
      beatSnapEnabled: !prev.beatSnapEnabled,
    }));
  }, [commitStoryline]);

  const handleUpdateMusicBpm = React.useCallback(
    (bpm: number | undefined) => {
      commitStoryline((prev) => {
        if (!prev.music) return prev;
        return setProjectMusic(prev, { ...prev.music, bpm });
      }, "music-bpm");
    },
    [commitStoryline],
  );

  const handlePreviewSelectClip = React.useCallback((clipId: string | null) => {
    const segId = resolveSegmentIdFromClipId(clipId);
    if (segId) setSelectedSegmentId(segId);
  }, []);

  const handlePreviewTransformClip = React.useCallback(() => {
    // Storyline shots keep full-frame cover composition.
  }, []);

  const handlePreviewUpdateText = React.useCallback(
    (clipId: string, text: string) => {
      const segId = resolveSegmentIdFromClipId(clipId);
      if (!segId) return;
      handleUpdateSegment(segId, { subtitle: text });
    },
    [handleUpdateSegment],
  );

  // Keyboard shortcuts: Space (play/pause), S (split), Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z (redo).
  React.useEffect(() => {
    if (rawMode || showExportModal) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isEditableElement(ev.target)) return;
      const mod = ev.metaKey || ev.ctrlKey;
      if (mod && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        if (ev.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (mod && ev.key.toLowerCase() === "y") {
        ev.preventDefault();
        handleRedo();
        return;
      }
      if (!mod && !ev.altKey && ev.code === "Space") {
        ev.preventDefault();
        clock.toggle();
        return;
      }
      if (!mod && !ev.altKey && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        handleSplitAtPlayhead();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clock, handleRedo, handleSplitAtPlayhead, handleUndo, rawMode, showExportModal]);

  const runExportPipeline = React.useCallback(
    async (mode: "canvas" | "download", options: LoomVideoExportOptions) => {
      const latest = propsRef.current;
      if (!latest.videoPort) {
        latest.toast?.error?.(
          pickLocaleText(
            latest.locale,
            "当前环境未接入视频导出通道",
            "Video export is unavailable in this host",
          ),
        );
        return;
      }
      const controller = new AbortController();
      exportAbortRef.current = controller;
      setExportState({ busy: true, progress: 0.04, error: null, jobId: null });
      try {
        const outcome = await executeVideoExport({
          mode,
          agentId: latest.agentId,
          serverId: latest.serverId,
          projectId: latest.projectId,
          filePath: latest.filePath,
          fileName: latest.fileName,
          readOnly: latest.readOnly,
          locale: latest.locale,
          timelineTitle: storylineRef.current.title || displayTitle,
          sourceNodeId: sourceMetaRef.current.sourceNodeId,
          stillTime: clock.getTime(),
          project: projectedVideoProject,
          options,
          videoPort: latest.videoPort,
          abortController: controller,
          onJobId: (jobId) => setExportState((prev) => ({ ...prev, jobId })),
          onProgress: (pct) =>
            setExportState((prev) => ({ ...prev, progress: Math.max(prev.progress, pct) })),
          onSaved: latest.onSaved,
          toast: latest.toast,
        });
        exportAbortRef.current = null;
        if (outcome === "cancelled") {
          setExportState({ busy: false, progress: 0, error: null, jobId: null });
          return;
        }
        setExportState({ busy: false, progress: 1, error: null, jobId: null });
        setShowExportModal(false);
      } catch (err) {
        exportAbortRef.current = null;
        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          (err instanceof Error && err.name === "AbortError");
        const msg = err instanceof Error ? err.message : String(err);
        if (isAbort || msg === "Export cancelled") {
          setExportState({ busy: false, progress: 0, error: null, jobId: null });
          return;
        }
        setExportState({ busy: false, progress: 0, error: msg, jobId: null });
        latest.toast?.error?.(
          pickLocaleText(latest.locale, `导出失败：${msg}`, `Export failed: ${msg}`),
        );
      }
    },
    [clock, displayTitle, projectedVideoProject],
  );

  const handleCancelExport = React.useCallback(async () => {
    exportAbortRef.current?.abort();
    const jobId = exportState.jobId;
    if (jobId && propsRef.current.videoPort?.cancelVideoExportJob) {
      await propsRef.current.videoPort.cancelVideoExportJob({
        agentId: propsRef.current.agentId,
        ...(propsRef.current.serverId !== undefined ? { serverId: propsRef.current.serverId } : {}),
        jobId,
      });
    }
    setExportState({ busy: false, progress: 0, error: null, jobId: null });
  }, [exportState.jobId]);

  const handleOpenExport = React.useCallback(() => {
    if (!propsRef.current.videoPort) {
      propsRef.current.toast?.error?.(
        pickLocaleText(
          propsRef.current.locale,
          "当前环境未接入视频导出通道",
          "Video export is unavailable in this host",
        ),
      );
      return;
    }
    setExportState((prev) => ({ ...prev, error: null }));
    setShowExportModal(true);
  }, []);

  const beginRafResize = useRafPanelResize();
  const startResizeLeft = (ev: React.PointerEvent<HTMLDivElement>) => {
    const startX = ev.clientX;
    const base = leftWidth;
    beginRafResize(ev, (m) => setLeftWidth(clampNumber(base + (m.clientX - startX), 220, 400)));
  };
  const startResizeTimeline = (ev: React.PointerEvent<HTMLDivElement>) => {
    const startY = ev.clientY;
    const base = timelineHeight;
    beginRafResize(ev, (m) =>
      setTimelineHeight(clampNumber(base - (m.clientY - startY), 140, 280)),
    );
  };

  const showWorkspaceBody = !rawMode && Boolean(initialParsed);

  return (
    <>
      <header className="loom-detail-header loom-video-header loom-sl-header">
        <div className="loom-video-header-left loom-sl-header-left">
          <div
            className="loom-sl-seg-tabs"
            role="tablist"
            aria-label={isEn ? "Panel view" : "面板切换"}
          >
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === "story"}
              className={`loom-sl-seg-tab${leftTab === "story" ? " is-active" : ""}`}
              onClick={() => setLeftTab("story")}
            >
              {isEn ? "Storyline" : "故事线"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === "assets"}
              className={`loom-sl-seg-tab${leftTab === "assets" ? " is-active" : ""}`}
              onClick={() => setLeftTab("assets")}
            >
              {isEn ? "Assets" : "素材"}
            </button>
          </div>
          <span className="loom-sl-header-spec">
            {`${storyline.aspectRatio} · ${totalSec.toFixed(1)}s`}
          </span>
        </div>

        <div className="loom-video-header-right">
          <button
            type="button"
            className="loom-video-header-weak-icon"
            disabled={history.past.length === 0}
            title={isEn ? "Undo (⌘Z)" : "撤销 (⌘Z)"}
            aria-label={isEn ? "Undo" : "撤销"}
            onClick={handleUndo}
          >
            <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="loom-video-header-primary"
            disabled={exportState.busy || !initialParsed}
            onClick={handleOpenExport}
          >
            {exportState.busy ? (
              <LoaderCircle size={13} className="loom-detail-btn-spin" aria-hidden="true" />
            ) : (
              <Download size={13} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{isEn ? "Export" : "导出"}</span>
          </button>
        </div>
      </header>

      <div className="loom-detail-body" hidden={!showWorkspaceBody}>
        <div className={`loom-vs-root${props.theme === "dark" ? " dark" : ""}`}>
          <div className="loom-vs-upper">
            <div
              style={{
                width: leftWidth,
                minWidth: 0,
                flexShrink: 0,
                display: "flex",
                overflow: "hidden",
              }}
            >
              <StorylineSidebar
                agentId={props.agentId}
                serverId={props.serverId}
                isEn={isEn}
                tab={leftTab}
                project={storyline}
                selectedSegmentId={selectedSegmentId}
                onSelectSegment={handleSelectSegment}
                onUpdateSegment={handleUpdateSegment}
                onResizeSegment={handleResizeSegment}
                onReorderSegment={handleReorderSegment}
                onAddSegment={handleAddSegment}
                onUpdateMusicBpm={handleUpdateMusicBpm}
              />
            </div>

            <div className="loom-vs-divider-v" onPointerDown={startResizeLeft} />

            <PreviewStage
              agentId={props.agentId}
              serverId={props.serverId}
              locale={props.locale}
              project={projectedVideoProject}
              selectedClipId={selectedSegmentId}
              clock={clock}
              studioSurface="light"
              hideTransformHandles
              onSelectClip={handlePreviewSelectClip}
              onTransformClip={handlePreviewTransformClip}
              onUpdateText={handlePreviewUpdateText}
            />
          </div>

          <div className="loom-vs-divider-h" onPointerDown={startResizeTimeline} />

          <StorylineTimelineDock
            agentId={props.agentId}
            serverId={props.serverId}
            isEn={isEn}
            height={timelineHeight}
            project={storyline}
            selectedSegmentId={selectedSegmentId}
            clock={clock}
            onSelectSegment={handleSelectSegment}
            onSeek={handleSeek}
            onSplitAtPlayhead={handleSplitAtPlayhead}
            onDeleteSelected={handleDeleteSelected}
            onAddSegment={handleAddSegment}
            onReorderSegment={handleReorderSegment}
            onResizeSegment={handleResizeSegment}
            onToggleBeatSnap={handleToggleBeatSnap}
          />

          {showExportModal ? (
            <ExportVideoModal
              locale={props.locale}
              defaultWidth={projectedVideoProject.settings.width}
              defaultHeight={projectedVideoProject.settings.height}
              defaultFps={projectedVideoProject.settings.fps}
              busy={exportState.busy}
              progress={exportState.progress}
              error={exportState.error}
              onClose={() => setShowExportModal(false)}
              onCancelJob={() => void handleCancelExport()}
              onStartExport={(mode, options) => void runExportPipeline(mode, options)}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}

export function mountLoomStoryboardDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomStoryboardDetailWorkspaceProps,
): LoomPanelMountHandle<LoomStoryboardDetailWorkspaceProps> {
  return createReactPanelMount(LoomStoryboardDetailWorkspace, container, initialProps);
}
