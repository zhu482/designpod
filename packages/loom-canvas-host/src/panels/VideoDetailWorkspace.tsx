import "../video/video-header.css";
import "../video/video-studio.css";
import "../video/video-inspector.css";
import "../video/video-timeline.css";
import type { LoomCanvasFileListResult } from "@designpod/canvas-contracts/ipc";
import { LoaderCircle, PanelLeft, PanelRight } from "lucide-react";
import React from "react";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { buildLoomFileUrl } from "../loom-file-url";
import type {
  LoomProjectMediaItem,
  LoomTimelineManifest,
  LoomVideoAssetsTab,
  LoomVideoClip,
  LoomVideoExportJobStatus,
  LoomVideoExportOptions,
  LoomVideoProject,
  LoomVideoSettings,
  LoomVideoTextStyle,
  LoomVideoTransform,
  TextStylePresetMeta,
} from "../video";
import {
  AssetsPanel,
  addClipToProject,
  buildIncrementalVideoExportPath,
  clampNumber,
  clearVideoDrag,
  computeTimelineFingerprint,
  createEmptyProject,
  createProjectFromManifest,
  createSingleVideoProject,
  createVideoHistory,
  deleteClips,
  executeVideoExport,
  filterProjectMediaFiles,
  getProjectDuration,
  InspectorPanel,
  importCaptionsToProject,
  inferMimeForPath,
  isTimelineManifestPath,
  PlaybackClock,
  PreviewStage,
  parseSavedVideoProject,
  parseSrtOrVtt,
  probeMediaMetadata,
  pushVideoHistory,
  reconcileProjectWithManifest,
  redoVideoHistory,
  TimelinePanel,
  undoVideoHistory,
  updateClipText,
  updateClipTransform,
  VideoHeaderBar,
  videoDisplayName,
  videoProjectIdForPath,
  videoProjectJsonPath,
} from "../video";
import { useVideoStudioShortcuts } from "../video/use-video-shortcuts";
import { ExportVideoModal, ShortcutsVideoModal } from "../video/VideoModals";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import type { LoomPanelMountHandle, LoomPanelToastAdapter } from "./shared";
import { arrayBufferToBase64Chunked, createReactPanelMount } from "./shared";

export { buildIncrementalVideoExportPath };

export interface LoomVideoWorkspacePort extends LoomWorkspaceFileSyncPort {
  listFiles(input: {
    agentId: string;
    serverId?: string | undefined;
  }): Promise<LoomCanvasFileListResult>;
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
  startVideoExport?(input: {
    agentId: string;
    serverId?: string | undefined;
    project: LoomVideoProject;
    outputPath: string;
    options: LoomVideoExportOptions;
    textOverlays?: Record<string, string> | undefined;
  }): Promise<{ ok: true; jobId: string }>;
  getVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<LoomVideoExportJobStatus>;
  cancelVideoExportJob?(input: {
    agentId: string;
    serverId?: string | undefined;
    jobId: string;
  }): Promise<{ ok: boolean }>;
}

export interface LoomVideoDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  videoPort: LoomVideoWorkspacePort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onBackToCanvas: () => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomVideoDetailWorkspace(props: LoomVideoDetailWorkspaceProps) {
  const isZh = isZhLocale(props.locale);
  const isEn = !isZh;

  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const rawMode = props.rawMode ?? internalRawMode;
  const toggleRawMode = () => {
    const next = !rawMode;
    setInternalRawMode(next);
    props.onRawModeChange?.(next);
  };

  const [activeAssetsTab, setActiveAssetsTab] = React.useState<LoomVideoAssetsTab>("media");
  const [history, setHistory] = React.useState(() =>
    createVideoHistory(
      createEmptyProject(
        videoProjectIdForPath(props.agentId, props.filePath),
        videoDisplayName(props.filePath, props.locale),
      ),
    ),
  );
  const project = history.present;
  const projectRef = React.useRef(project);
  projectRef.current = project;
  const [selectedClipId, setSelectedClipId] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [projectMedia, setProjectMedia] = React.useState<LoomProjectMediaItem[]>([]);
  const [mediaLoading, setMediaLoading] = React.useState(false);

  const [leftWidth, setLeftWidth] = React.useState(248);
  const [rightWidth, setRightWidth] = React.useState(288);
  const [leftOpen, setLeftOpen] = React.useState(true);
  const [rightOpen, setRightOpen] = React.useState(true);
  const [timelineHeight, setTimelineHeight] = React.useState(248);

  const [showExportModal, setShowExportModal] = React.useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = React.useState(false);
  const [exportState, setExportState] = React.useState<{
    busy: boolean;
    progress: number;
    done: boolean;
    error: string | null;
    jobId: string | null;
  }>({ busy: false, progress: 0, done: false, error: null, jobId: null });

  const clockRef = React.useRef<PlaybackClock | null>(null);
  if (!clockRef.current) {
    clockRef.current = new PlaybackClock();
  }
  const clock = clockRef.current;

  const propsRef = React.useRef(props);
  propsRef.current = props;
  const sourceNodeIdRef = React.useRef<string | undefined>(undefined);
  const timelineTitleRef = React.useRef<string | null>(null);
  const lastSavedJsonRef = React.useRef<string>("");
  const saveTimerRef = React.useRef<number | null>(null);
  const pendingSaveProjectRef = React.useRef<LoomVideoProject | null>(null);
  const exportAbortRef = React.useRef<AbortController | null>(null);
  const studioRootRef = React.useRef<HTMLDivElement | null>(null);

  const projectDuration = React.useMemo(() => getProjectDuration(project), [project]);
  React.useEffect(() => {
    clock.setMeta({
      duration: projectDuration,
      fps: project.settings.fps,
    });
  }, [clock, projectDuration, project.settings.fps]);

  React.useEffect(() => {
    return () => {
      clock.dispose();
    };
  }, [clock]);

  const refreshMedia = React.useCallback(async () => {
    const latest = propsRef.current;
    setMediaLoading(true);
    try {
      const res = await latest.videoPort.listFiles({
        agentId: latest.agentId,
        ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
      });
      setProjectMedia(filterProjectMediaFiles(res.files));
    } catch {
      setProjectMedia([]);
    } finally {
      setMediaLoading(false);
    }
  }, []);

  // Load workspace media + project JSON / manifest / single video metadata.
  React.useEffect(() => {
    let cancelled = false;
    setInternalRawMode(false);
    setActiveAssetsTab("media");
    setSelectedClipId(null);
    setLoading(true);
    sourceNodeIdRef.current = undefined;
    timelineTitleRef.current = null;
    lastSavedJsonRef.current = "";

    const loadAll = async () => {
      const latest = propsRef.current;
      const projectId = videoProjectIdForPath(latest.agentId, latest.filePath);
      const displayTitle =
        latest.fileName.replace(/(\.timeline\.json|\.[^.]+)$/i, "") ||
        videoDisplayName(latest.filePath, latest.locale);
      const savedPath = videoProjectJsonPath(latest.filePath);

      void refreshMedia();

      let savedProject: LoomVideoProject | null = null;
      try {
        const stat = await latest.videoPort.statFile({
          agentId: latest.agentId,
          path: savedPath,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
        });
        if (stat.exists) {
          const read = await latest.videoPort.readTextFile({
            agentId: latest.agentId,
            path: savedPath,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          });
          savedProject = parseSavedVideoProject(read.content);
          if (savedProject) lastSavedJsonRef.current = read.content;
        }
      } catch {
        // Start fresh if saved project file is unreadable.
      }

      if (cancelled) return;

      let nextProject: LoomVideoProject;
      if (isTimelineManifestPath(latest.filePath)) {
        let manifest: LoomTimelineManifest | null = null;
        try {
          const read = await latest.videoPort.readTextFile({
            agentId: latest.agentId,
            path: latest.filePath,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          });
          manifest = JSON.parse(read.content) as LoomTimelineManifest;
          if (manifest.title) timelineTitleRef.current = manifest.title;
          if (manifest.nodeId) sourceNodeIdRef.current = manifest.nodeId;
        } catch {
          manifest = null;
        }
        if (manifest) {
          const fp = computeTimelineFingerprint(manifest);
          nextProject = savedProject
            ? reconcileProjectWithManifest(savedProject, manifest, fp)
            : createProjectFromManifest(projectId, manifest, fp);
        } else {
          nextProject = savedProject ?? createEmptyProject(projectId, displayTitle);
        }
      } else if (savedProject) {
        nextProject = savedProject;
      } else {
        const mediaUrl = buildLoomFileUrl(latest.agentId, latest.filePath, latest.serverId);
        const meta = await probeMediaMetadata(mediaUrl, "video");
        if (cancelled) return;
        nextProject = createSingleVideoProject(projectId, displayTitle, latest.filePath, {
          ...meta,
          mimeType: inferMimeForPath(latest.filePath),
        });
      }

      if (cancelled) return;
      setHistory(createVideoHistory(nextProject));
      setSelectedClipId(nextProject.clips[0]?.id ?? null);
      clock.seek(0);
      setLoading(false);
    };

    void loadAll();

    return () => {
      cancelled = true;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingSaveProjectRef.current && !propsRef.current.readOnly) {
        const json = JSON.stringify(pendingSaveProjectRef.current);
        pendingSaveProjectRef.current = null;
        if (json !== lastSavedJsonRef.current) {
          void propsRef.current.videoPort.writeFile({
            agentId: propsRef.current.agentId,
            ...(propsRef.current.serverId !== undefined
              ? { serverId: propsRef.current.serverId }
              : {}),
            path: videoProjectJsonPath(propsRef.current.filePath),
            text: json,
          });
        }
      }
    };
  }, [clock, props.agentId, props.filePath, props.projectId, refreshMedia]);

  // Debounced autosave — defers JSON.stringify off the interactive hot path.
  const persistProject = React.useCallback((nextProject: LoomVideoProject) => {
    if (propsRef.current.readOnly) return;
    pendingSaveProjectRef.current = nextProject;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const latest = propsRef.current;
      const toSave = pendingSaveProjectRef.current;
      if (!toSave || latest.readOnly) return;
      pendingSaveProjectRef.current = null;
      const json = JSON.stringify(toSave);
      if (json === lastSavedJsonRef.current) return;
      lastSavedJsonRef.current = json;
      void latest.videoPort.writeFile({
        agentId: latest.agentId,
        ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
        path: videoProjectJsonPath(latest.filePath),
        text: json,
      });
    }, 500);
  }, []);

  const updateProject = React.useCallback(
    (updater: (prev: LoomVideoProject) => LoomVideoProject, coalesceKey?: string) => {
      setHistory((prev) => {
        const nextPresent = updater(prev.present);
        if (nextPresent === prev.present) return prev;
        persistProject(nextPresent);
        return pushVideoHistory(prev, nextPresent, coalesceKey);
      });
    },
    [persistProject],
  );

  const handleUndo = React.useCallback(() => {
    setHistory((prev) => {
      const next = undoVideoHistory(prev);
      if (next !== prev) persistProject(next.present);
      return next;
    });
  }, [persistProject]);

  const handleRedo = React.useCallback(() => {
    setHistory((prev) => {
      const next = redoVideoHistory(prev);
      if (next !== prev) persistProject(next.present);
      return next;
    });
  }, [persistProject]);

  const selectedClip = React.useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? null,
    [project.clips, selectedClipId],
  );
  const selectedTextClip = selectedClip?.kind === "text" ? selectedClip : null;

  // Referentially stable caption clips list so AssetsPanel ignores non-text edits.
  const captionClipsRef = React.useRef<readonly LoomVideoClip[]>([]);
  const captionClips = React.useMemo(() => {
    const next = project.clips.filter((c) => c.kind === "text").sort((a, b) => a.start - b.start);
    const prev = captionClipsRef.current;
    if (prev.length === next.length && prev.every((c, i) => c === next[i])) {
      return prev;
    }
    captionClipsRef.current = next;
    return next;
  }, [project.clips]);

  const handleToggleLeft = React.useCallback(() => setLeftOpen((v) => !v), []);
  const handleToggleRight = React.useCallback(() => setRightOpen((v) => !v), []);

  useVideoStudioShortcuts({
    disabled: rawMode,
    clock,
    selectedClipId,
    setSelectedClipId,
    updateProject,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onToggleLeft: handleToggleLeft,
    onToggleRight: handleToggleRight,
  });

  React.useEffect(() => {
    window.addEventListener("dragend", clearVideoDrag);
    return () => window.removeEventListener("dragend", clearVideoDrag);
  }, []);

  const insertMediaClip = React.useCallback(
    async (
      item: LoomProjectMediaItem,
      trackId?: string,
      startSec?: number,
      opts?: { overlayIfOccupied?: boolean; overlayPos?: { x: number; y: number } },
    ) => {
      const url = buildLoomFileUrl(propsRef.current.agentId, item.path, propsRef.current.serverId);
      const meta = await probeMediaMetadata(url, item.kind);
      const res = addClipToProject(projectRef.current, {
        trackId,
        kind: item.kind,
        name: item.name,
        path: item.path,
        mimeType: item.mimeType,
        start: startSec ?? 0,
        insertAtEnd: startSec === undefined,
        overlayIfOccupied: opts?.overlayIfOccupied,
        duration: meta.duration,
        sourceDuration: item.kind === "image" ? undefined : meta.duration,
        intrinsicWidth: meta.width,
        intrinsicHeight: meta.height,
      });
      let nextProject = res.project;
      // When stacked as an overlay on the preview canvas, place at drop position & 60% scale so base footage remains visible.
      if (res.isOverlayLayer && item.kind !== "audio" && opts?.overlayPos) {
        nextProject = updateClipTransform(nextProject, res.clip.id, {
          scale: 0.6,
          x: opts.overlayPos.x,
          y: opts.overlayPos.y,
        });
      }
      projectRef.current = nextProject;
      updateProject(() => nextProject);
      setSelectedClipId(res.clip.id);
      const insertedStart = res.clip.start;
      const insertedEnd = res.clip.start + res.clip.duration;
      const now = clock.getTime();
      if (now < insertedStart || now >= insertedEnd) {
        clock.seek(insertedStart);
      }
      return insertedEnd;
    },
    [clock, updateProject],
  );

  const handleUploadMedia = React.useCallback(
    async (
      files: FileList,
      target?: { trackId?: string; startSec?: number; overlayIfOccupied?: boolean },
    ) => {
      const latest = propsRef.current;
      if (latest.readOnly) return;
      let nextStart = target?.startSec;
      let uploadedAnyMedia = false;
      for (const file of Array.from(files)) {
        if (/\.(srt|vtt)$/i.test(file.name)) {
          const text = await file.text();
          const cues = parseSrtOrVtt(text);
          if (cues.length > 0) {
            updateProject((prev) => importCaptionsToProject(prev, cues));
          }
          continue;
        }
        const buffer = await file.arrayBuffer();
        const base64 = arrayBufferToBase64Chunked(buffer);
        const safeName = file.name.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]+/g, "-");
        const targetPath = `assets/video-media/${Date.now()}-${safeName}`;
        await latest.videoPort.writeBase64File({
          agentId: latest.agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path: targetPath,
          base64,
        });
        const mime = file.type || inferMimeForPath(file.name);
        const kind: LoomProjectMediaItem["kind"] = mime.startsWith("audio/")
          ? "audio"
          : mime.startsWith("image/")
            ? "image"
            : "video";
        uploadedAnyMedia = true;
        const endSec = await insertMediaClip(
          { path: targetPath, name: file.name, kind, mimeType: mime },
          target?.trackId,
          nextStart,
          target?.overlayIfOccupied
            ? { overlayIfOccupied: true, overlayPos: { x: 0, y: 0 } }
            : undefined,
        );
        if (nextStart !== undefined && !target?.overlayIfOccupied) {
          nextStart = endSec;
        }
      }
      if (uploadedAnyMedia) {
        await refreshMedia();
      }
    },
    [insertMediaClip, refreshMedia, updateProject],
  );

  const insertTextPreset = React.useCallback(
    (
      preset: TextStylePresetMeta,
      opts?: { trackId?: string; startSec?: number; x?: number; y?: number },
    ) => {
      const start = opts?.startSec ?? clock.getTime();
      const res = addClipToProject(projectRef.current, {
        trackId: opts?.trackId,
        kind: "text",
        name: isZh ? preset.labelZh : preset.labelEn,
        start,
        overlayIfOccupied: true,
        duration: 3,
        textStyle: {
          ...preset.style,
          text: isZh ? preset.previewTextZh : preset.previewTextEn,
        },
      });
      const withPos = updateClipTransform(res.project, res.clip.id, {
        x: opts?.x ?? 0,
        y: opts?.y ?? preset.defaultY,
      });
      projectRef.current = withPos;
      updateProject(() => withPos);
      setSelectedClipId(res.clip.id);
      const now = clock.getTime();
      if (now < start || now >= start + 3) {
        clock.seek(start);
      }
    },
    [clock, isZh, updateProject],
  );

  const addBlankCaption = React.useCallback(() => {
    const start = clock.getTime();
    updateProject((prev) => {
      const res = importCaptionsToProject(prev, [
        {
          start,
          end: start + 2.5,
          text: isZh ? "在这里输入字幕文案" : "Enter caption text",
        },
      ]);
      const created = res.clips.at(-1);
      if (created) setSelectedClipId(created.id);
      return res;
    });
  }, [clock, isZh, updateProject]);

  const runExportPipeline = React.useCallback(
    async (mode: "canvas" | "download", options: LoomVideoExportOptions) => {
      const latest = propsRef.current;
      const controller = new AbortController();
      exportAbortRef.current = controller;
      setExportState({ busy: true, progress: 0.04, done: false, error: null, jobId: null });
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
          timelineTitle: timelineTitleRef.current ?? undefined,
          sourceNodeId: sourceNodeIdRef.current,
          stillTime: clock.getTime(),
          project,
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
          setExportState({ busy: false, progress: 0, done: false, error: null, jobId: null });
          return;
        }
        setExportState({ busy: false, progress: 1, done: true, error: null, jobId: null });
        setShowExportModal(false);
        window.setTimeout(() => setExportState((prev) => ({ ...prev, done: false })), 2500);
      } catch (err) {
        exportAbortRef.current = null;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === "Export cancelled") {
          setExportState({ busy: false, progress: 0, done: false, error: null, jobId: null });
          return;
        }
        setExportState({ busy: false, progress: 0, done: false, error: msg, jobId: null });
        latest.toast?.error?.(
          pickLocaleText(latest.locale, `导出失败：${msg}`, `Export failed: ${msg}`),
        );
      }
    },
    [clock, project],
  );

  const handleCancelExport = React.useCallback(async () => {
    exportAbortRef.current?.abort();
    const jobId = exportState.jobId;
    if (jobId && propsRef.current.videoPort.cancelVideoExportJob) {
      await propsRef.current.videoPort.cancelVideoExportJob({
        agentId: propsRef.current.agentId,
        ...(propsRef.current.serverId !== undefined ? { serverId: propsRef.current.serverId } : {}),
        jobId,
      });
    }
    setExportState({ busy: false, progress: 0, done: false, error: null, jobId: null });
  }, [exportState.jobId]);

  const beginRafResize = (
    ev: React.PointerEvent<HTMLDivElement>,
    onDrag: (moveEv: PointerEvent) => void,
  ) => {
    ev.preventDefault();
    let latestEv: PointerEvent | null = null;
    let rafId: number | null = null;
    const flush = () => {
      rafId = null;
      if (latestEv) onDrag(latestEv);
    };
    const onMove = (m: PointerEvent) => {
      latestEv = m;
      if (rafId === null) rafId = window.requestAnimationFrame(flush);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        flush();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const startResizeLeft = (ev: React.PointerEvent<HTMLDivElement>) => {
    const startX = ev.clientX;
    const base = leftWidth;
    beginRafResize(ev, (m) => setLeftWidth(clampNumber(base + (m.clientX - startX), 200, 380)));
  };

  const startResizeRight = (ev: React.PointerEvent<HTMLDivElement>) => {
    const startX = ev.clientX;
    const base = rightWidth;
    beginRafResize(ev, (m) => setRightWidth(clampNumber(base - (m.clientX - startX), 240, 400)));
  };

  const startResizeTimeline = (ev: React.PointerEvent<HTMLDivElement>) => {
    const startY = ev.clientY;
    const base = timelineHeight;
    const maxH = Math.max(240, (studioRootRef.current?.clientHeight ?? 700) - 220);
    beginRafResize(ev, (m) =>
      setTimelineHeight(clampNumber(base - (m.clientY - startY), 160, maxH)),
    );
  };

  const isTimeline = isTimelineManifestPath(props.filePath);

  const handleSelectAssetsTab = React.useCallback((tab: LoomVideoAssetsTab) => {
    setLeftOpen(true);
    setActiveAssetsTab(tab);
  }, []);
  const handleCloseLeft = React.useCallback(() => setLeftOpen(false), []);
  const handleCloseRight = React.useCallback(() => setRightOpen(false), []);
  const handleOpenShortcuts = React.useCallback(() => setShowShortcutsModal(true), []);
  const handleOpenExportModal = React.useCallback(() => setShowExportModal(true), []);
  const handleRefreshMedia = React.useCallback(() => void refreshMedia(), [refreshMedia]);
  const handleInsertMediaFromAssets = React.useCallback(
    (item: LoomProjectMediaItem) => void insertMediaClip(item),
    [insertMediaClip],
  );
  const handleImportCaptions = React.useCallback(
    (cues: Array<{ start: number; end: number; text: string }>) =>
      updateProject((prev) => importCaptionsToProject(prev, cues)),
    [updateProject],
  );
  const handleSelectAndSeekClip = React.useCallback(
    (clipId: string, seekTime: number) => {
      setSelectedClipId(clipId);
      clock.seek(seekTime);
    },
    [clock],
  );
  const handleUpdateClipText = React.useCallback(
    (clipId: string, patch: Partial<LoomVideoTextStyle>) =>
      updateProject((prev) => updateClipText(prev, clipId, patch), `caption-${clipId}`),
    [updateProject],
  );
  const handleDeleteClip = React.useCallback(
    (clipId: string) => {
      updateProject((prev) => deleteClips(prev, [clipId]));
      setSelectedClipId((cur) => (cur === clipId ? null : cur));
    },
    [updateProject],
  );
  const handleTransformClip = React.useCallback(
    (clipId: string, patch: Partial<LoomVideoTransform>, coalesceKey?: string) =>
      updateProject((prev) => updateClipTransform(prev, clipId, patch), coalesceKey),
    [updateProject],
  );
  const handleUpdateInlineText = React.useCallback(
    (clipId: string, text: string) =>
      updateProject((prev) => updateClipText(prev, clipId, { text }), `inline-text-${clipId}`),
    [updateProject],
  );
  const handleUpdateSettings = React.useCallback(
    (patch: Partial<LoomVideoSettings>) =>
      updateProject((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } })),
    [updateProject],
  );
  const handleDropMediaToCanvas = React.useCallback(
    (item: LoomProjectMediaItem, pos: { x: number; y: number }) =>
      void insertMediaClip(item, undefined, clock.getTime(), {
        overlayIfOccupied: true,
        overlayPos: pos,
      }),
    [clock, insertMediaClip],
  );
  const handleDropFilesToCanvas = React.useCallback(
    (files: FileList) =>
      void handleUploadMedia(files, { startSec: clock.getTime(), overlayIfOccupied: true }),
    [clock, handleUploadMedia],
  );
  const handleDropMediaToTimeline = React.useCallback(
    (item: LoomProjectMediaItem, trackId: string, startSec: number) =>
      void insertMediaClip(item, trackId, startSec, { overlayIfOccupied: true }),
    [insertMediaClip],
  );
  const handleDropTextToTimeline = React.useCallback(
    (preset: TextStylePresetMeta, trackId: string, startSec: number) =>
      insertTextPreset(preset, { trackId, startSec }),
    [insertTextPreset],
  );
  const handleDropFilesToTimeline = React.useCallback(
    (files: FileList, trackId: string, startSec: number) =>
      void handleUploadMedia(files, { trackId, startSec, overlayIfOccupied: true }),
    [handleUploadMedia],
  );
  const handleSnapshotSaved = React.useCallback(
    (msg: string) => propsRef.current.toast?.success?.(msg),
    [],
  );
  const handleSaveToCanvas = React.useCallback(() => {
    const s = projectRef.current.settings;
    void runExportPipeline("canvas", {
      format: "mp4",
      quality: "high",
      fps: s.fps,
      width: s.width,
      height: s.height,
      includeAudio: true,
    });
  }, [runExportPipeline]);

  const saveToCanvasLabel = (() => {
    if (exportState.busy) {
      const pct = Math.round(exportState.progress * 100);
      return pct > 0
        ? isEn
          ? `Saving ${pct}%…`
          : `保存中 ${pct}%…`
        : isEn
          ? "Saving…"
          : "保存中…";
    }
    if (exportState.done) return isEn ? "Saved to Canvas" : "已存回画布";
    return isEn ? "Save to Canvas" : "存回画布";
  })();

  return (
    <>
      <VideoHeaderBar
        isEn={isEn}
        rawMode={rawMode}
        isTimeline={isTimeline}
        activeAssetsTab={activeAssetsTab}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        exportBusy={exportState.busy}
        exportDone={exportState.done}
        saveToCanvasLabel={saveToCanvasLabel}
        allowExternalOpen={props.allowExternalOpen !== false}
        hasReveal={Boolean(props.onReveal)}
        onSelectTab={handleSelectAssetsTab}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenShortcuts={handleOpenShortcuts}
        onToggleRawMode={toggleRawMode}
        onReveal={props.onReveal}
        onOpenExternally={props.onOpenExternally}
        onSaveToCanvas={handleSaveToCanvas}
        onOpenExportModal={handleOpenExportModal}
      />

      <div className="loom-detail-body" hidden={rawMode}>
        <div ref={studioRootRef} className={`loom-vs-root${props.theme === "dark" ? " dark" : ""}`}>
          {loading ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontSize: 12.5,
                color: "var(--vs-ink-soft)",
              }}
            >
              <LoaderCircle size={15} className="loom-detail-btn-spin" />
              <span>{isEn ? "Loading video studio…" : "正在载入剪辑工作台…"}</span>
            </div>
          ) : (
            <>
              <div className="loom-vs-upper">
                {!leftOpen ? (
                  <button
                    type="button"
                    className="loom-vs-float-toggle loom-vs-float-toggle--left"
                    title={isEn ? "Open Assets ([)" : "展开素材栏 ([)"}
                    aria-label={isEn ? "Toggle Assets" : "展开/收起素材栏"}
                    onClick={() => setLeftOpen(true)}
                  >
                    <PanelLeft size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
                {!rightOpen ? (
                  <button
                    type="button"
                    className="loom-vs-float-toggle loom-vs-float-toggle--right"
                    title={isEn ? "Open Inspector (])" : "展开属性栏 (])"}
                    aria-label={isEn ? "Toggle Inspector" : "展开/收起检查器"}
                    onClick={() => setRightOpen(true)}
                  >
                    <PanelRight size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : null}
                {leftOpen ? (
                  <>
                    <div
                      style={{
                        width: leftWidth,
                        minWidth: 0,
                        flexShrink: 0,
                        display: "flex",
                        overflow: "hidden",
                      }}
                    >
                      <AssetsPanel
                        agentId={props.agentId}
                        serverId={props.serverId}
                        locale={props.locale}
                        activeTab={activeAssetsTab}
                        captionClips={captionClips}
                        selectedTextClip={selectedTextClip}
                        projectMedia={projectMedia}
                        mediaLoading={mediaLoading}
                        onRefreshMedia={handleRefreshMedia}
                        onUploadMedia={handleUploadMedia}
                        onInsertMediaClip={handleInsertMediaFromAssets}
                        onInsertTextPreset={insertTextPreset}
                        onAddBlankCaption={addBlankCaption}
                        onImportCaptions={handleImportCaptions}
                        onSelectAndSeekClip={handleSelectAndSeekClip}
                        onUpdateClipText={handleUpdateClipText}
                        onDeleteClip={handleDeleteClip}
                        onUpdateProject={updateProject}
                        onClose={handleCloseLeft}
                      />
                    </div>
                    <div className="loom-vs-divider-v" onPointerDown={startResizeLeft} />
                  </>
                ) : null}

                <PreviewStage
                  agentId={props.agentId}
                  serverId={props.serverId}
                  locale={props.locale}
                  project={project}
                  selectedClipId={selectedClipId}
                  clock={clock}
                  onSelectClip={setSelectedClipId}
                  onTransformClip={handleTransformClip}
                  onUpdateText={handleUpdateInlineText}
                  onDropMedia={handleDropMediaToCanvas}
                  onDropTextPreset={insertTextPreset}
                  onDropFiles={handleDropFilesToCanvas}
                  onSnapshotSaved={handleSnapshotSaved}
                />

                {rightOpen ? (
                  <>
                    <div className="loom-vs-divider-v" onPointerDown={startResizeRight} />
                    <div
                      style={{
                        width: rightWidth,
                        minWidth: 0,
                        flexShrink: 0,
                        display: "flex",
                        overflow: "hidden",
                      }}
                    >
                      <InspectorPanel
                        locale={props.locale}
                        project={project}
                        selectedClip={selectedClip}
                        onUpdateProject={updateProject}
                        onSelectClip={setSelectedClipId}
                        onUpdateSettings={handleUpdateSettings}
                        onClose={handleCloseRight}
                      />
                    </div>
                  </>
                ) : null}
              </div>

              <div className="loom-vs-divider-h" onPointerDown={startResizeTimeline} />

              <TimelinePanel
                agentId={props.agentId}
                serverId={props.serverId}
                locale={props.locale}
                height={timelineHeight}
                project={project}
                selectedClipId={selectedClipId}
                clock={clock}
                onSelectClip={setSelectedClipId}
                onUpdateProject={updateProject}
                onDropMedia={handleDropMediaToTimeline}
                onDropTextPreset={handleDropTextToTimeline}
                onDropFiles={handleDropFilesToTimeline}
              />
            </>
          )}

          {showExportModal ? (
            <ExportVideoModal
              locale={props.locale}
              defaultWidth={project.settings.width}
              defaultHeight={project.settings.height}
              defaultFps={project.settings.fps}
              busy={exportState.busy}
              progress={exportState.progress}
              error={exportState.error}
              onClose={() => setShowExportModal(false)}
              onCancelJob={() => void handleCancelExport()}
              onStartExport={(mode, options) => void runExportPipeline(mode, options)}
            />
          ) : null}

          {showShortcutsModal ? (
            <ShortcutsVideoModal
              locale={props.locale}
              onClose={() => setShowShortcutsModal(false)}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}

export function mountLoomVideoDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomVideoDetailWorkspaceProps,
): LoomPanelMountHandle<LoomVideoDetailWorkspaceProps> {
  return createReactPanelMount(LoomVideoDetailWorkspace, container, initialProps);
}
