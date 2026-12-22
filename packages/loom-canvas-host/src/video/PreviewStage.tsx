import { Plus } from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import { buildLoomFileUrl } from "../loom-file-url";
import {
  clearVideoDrag,
  getActiveVideoDrag,
  hasVideoOrFileDrag,
  readVideoDragPayload,
} from "./drag-state";
import {
  clampNumber,
  computeClipAudioGainAtTime,
  computeClipCssFilter,
  computeClipSourceTime,
  computeClipVisualStateAtTime,
  getActiveClipsAtTime,
  getProjectDuration,
  isTrackAudible,
} from "./engine";
import { PreviewTransportBar } from "./PreviewTransportBar";
import type { PlaybackClock } from "./playback-clock";
import { formatTimecode } from "./playback-clock";
import type { LoomProjectMediaItem } from "./runtime";
import type { MediaDimensions } from "./stage-geometry";
import {
  buildLayerTransformCss,
  buildSelectionTransformCss,
  computeMediaLayerBox,
  hexToRgba,
} from "./stage-geometry";
import { captureCompositeFrameBlob } from "./text-overlay-renderer";
import type {
  LoomVideoClip,
  LoomVideoProject,
  LoomVideoTransform,
  TextStylePresetMeta,
} from "./types";
import { DEFAULT_TEXT_STYLE } from "./types";

export interface PreviewStageProps {
  agentId: string;
  serverId?: string | undefined;
  locale?: string | undefined;
  project: LoomVideoProject;
  selectedClipId: string | null;
  clock: PlaybackClock;
  onSelectClip: (clipId: string | null) => void;
  onTransformClip: (
    clipId: string,
    patch: Partial<LoomVideoTransform>,
    coalesceKey?: string,
  ) => void;
  onUpdateText: (clipId: string, text: string) => void;
  onDropMedia?: (item: LoomProjectMediaItem, pos: { x: number; y: number }) => void;
  onDropTextPreset?: (preset: TextStylePresetMeta, pos: { x: number; y: number }) => void;
  onDropFiles?: (files: FileList) => void;
  onSnapshotSaved?: (message: string) => void;
  /** Light studio mist surface (Ethereal Mist dot-grid + framed card) for storyline mode. */
  studioSurface?: "dark" | "light" | undefined;
  /** Hide free-transform corner handles when clips are locked to full-frame composition. */
  hideTransformHandles?: boolean | undefined;
}

export const PreviewStage = React.memo(function PreviewStage(props: PreviewStageProps) {
  const isZh = isZhLocale(props.locale);
  const wrapRef = React.useRef<HTMLDivElement | null>(null);
  const stageFrameRef = React.useRef<HTMLDivElement | null>(null);
  const timecodeRef = React.useRef<HTMLSpanElement | null>(null);
  const snapXRef = React.useRef<HTMLDivElement | null>(null);
  const snapYRef = React.useRef<HTMLDivElement | null>(null);
  const selOverlayRef = React.useRef<HTMLDivElement | null>(null);
  const selBadgeRef = React.useRef<HTMLSpanElement | null>(null);
  const dragDepthRef = React.useRef(0);
  const [stageDropHint, setStageDropHint] = React.useState<string | null>(null);
  const [naturalDims, setNaturalDims] = React.useState<Record<string, MediaDimensions>>({});
  const [textBoxDims, setTextBoxDims] = React.useState<Record<string, MediaDimensions>>({});
  const mediaRefs = React.useRef<Map<string, HTMLVideoElement | HTMLImageElement>>(new Map());
  const audioRefs = React.useRef<Map<string, HTMLAudioElement>>(new Map());
  const layerRefs = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingVideoSeekRef = React.useRef<Map<string, number>>(new Map());

  const [stageBox, setStageBox] = React.useState({ width: 640, height: 360 });
  const stageBoxRef = React.useRef(stageBox);
  stageBoxRef.current = stageBox;
  const naturalDimsRef = React.useRef(naturalDims);
  naturalDimsRef.current = naturalDims;
  const textBoxDimsRef = React.useRef(textBoxDims);
  textBoxDimsRef.current = textBoxDims;
  const selectedClipIdRef = React.useRef(props.selectedClipId);
  selectedClipIdRef.current = props.selectedClipId;
  const [zoomMode, setZoomMode] = React.useState<"fit" | "0.5" | "1">("fit");
  const [playing, setPlaying] = React.useState(() => props.clock.isPlaying());
  const [muted, setMuted] = React.useState(() => props.clock.isMuted());
  const [renderTime, setRenderTime] = React.useState(() => props.clock.getTime());
  const [editingTextId, setEditingTextId] = React.useState<string | null>(null);

  const totalDuration = React.useMemo(() => getProjectDuration(props.project), [props.project]);

  // Compute fitted display dimensions preserving exact canvas aspect ratio.
  React.useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const padX = props.studioSurface === "light" ? 48 : 0;
      const padY = props.studioSurface === "light" ? 40 : 0;
      const maxW = Math.max(160, rect.width - padX);
      const maxH = Math.max(120, rect.height - padY);
      const aspect = props.project.settings.width / Math.max(1, props.project.settings.height);
      let fitW = maxW;
      let fitH = fitW / aspect;
      if (fitH > maxH) {
        fitH = maxH;
        fitW = fitH * aspect;
      }
      if (zoomMode === "0.5") {
        fitW *= 0.5;
        fitH *= 0.5;
      } else if (zoomMode === "1") {
        fitW = Math.min(maxW, props.project.settings.width);
        fitH = fitW / aspect;
      }
      setStageBox({
        width: Math.max(80, Math.round(fitW)),
        height: Math.max(60, Math.round(fitH)),
      });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [props.project.settings.height, props.project.settings.width, zoomMode]);

  const projectRef = React.useRef(props.project);
  projectRef.current = props.project;
  const durationRef = React.useRef(totalDuration);
  durationRef.current = totalDuration;

  // Imperative 60fps clock subscription: syncs timecode, <video>/<audio> media, and transitions.
  React.useEffect(() => {
    let lastActiveSignature = "";
    let lastPrewarmBucket = -1;
    const unsubState = props.clock.subscribeState((nextPlaying) => {
      setPlaying(nextPlaying);
    });
    const unsubTime = props.clock.subscribeTime((time, isPlayingNow) => {
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(time);
      }
      const proj = projectRef.current;
      const active = getActiveClipsAtTime(proj, time);
      const sig = active.map((c) => c.id).join("|");
      const prewarmBucket = Math.floor(time);
      if (!isPlayingNow || sig !== lastActiveSignature || prewarmBucket !== lastPrewarmBucket) {
        lastActiveSignature = sig;
        lastPrewarmBucket = prewarmBucket;
        setRenderTime(time);
      }

      const globalMuted = props.clock.isMuted();
      const activeIds = new Set(active.map((c) => c.id));

      for (const clip of proj.clips) {
        if (clip.kind === "video") {
          const videoEl = mediaRefs.current.get(clip.id);
          if (!(videoEl instanceof HTMLVideoElement)) continue;
          if (!activeIds.has(clip.id)) {
            if (!videoEl.paused) videoEl.pause();
            continue;
          }
          const targetSource = computeClipSourceTime(clip, time);
          const drift = Math.abs(videoEl.currentTime - targetSource);
          if (!isPlayingNow || drift > 0.18) {
            if (drift > 0.02) {
              if (videoEl.seeking) {
                // Queue latest scrub target instead of cancelling in-flight keyframe decode.
                pendingVideoSeekRef.current.set(clip.id, targetSource);
              } else {
                pendingVideoSeekRef.current.delete(clip.id);
                try {
                  videoEl.currentTime = targetSource;
                } catch {
                  // Ignore seek before metadata ready.
                }
              }
            }
          }
          const trackAudible = isTrackAudible(proj, clip.trackId);
          const gain = trackAudible ? computeClipAudioGainAtTime(clip, time) : 0;
          videoEl.muted = globalMuted || !trackAudible || clip.muted || gain <= 0.001;
          videoEl.volume = clampNumber(gain, 0, 1);
          videoEl.playbackRate = clampNumber(clip.playbackRate || 1, 0.25, 4);
          if (isPlayingNow) {
            if (videoEl.paused && videoEl.readyState >= 2) {
              void videoEl.play().catch((err: unknown) => {
                void err;
              });
            }
          } else if (!videoEl.paused) {
            videoEl.pause();
          }
        } else if (clip.kind === "audio") {
          const audioEl = audioRefs.current.get(clip.id);
          if (!audioEl) continue;
          if (!activeIds.has(clip.id)) {
            if (!audioEl.paused) audioEl.pause();
            continue;
          }
          const targetSource = computeClipSourceTime(clip, time);
          const drift = Math.abs(audioEl.currentTime - targetSource);
          if (!isPlayingNow || drift > 0.18) {
            if (drift > 0.02) {
              try {
                audioEl.currentTime = targetSource;
              } catch {
                // Ignore seek before metadata ready.
              }
            }
          }
          const gain = computeClipAudioGainAtTime(clip, time);
          audioEl.muted = globalMuted || clip.muted || gain <= 0.001;
          audioEl.volume = clampNumber(gain, 0, 1);
          audioEl.playbackRate = clampNumber(clip.playbackRate || 1, 0.25, 4);
          if (isPlayingNow) {
            if (audioEl.paused && audioEl.readyState >= 2) {
              void audioEl.play().catch((err: unknown) => {
                void err;
              });
            }
          } else if (!audioEl.paused) {
            audioEl.pause();
          }
        }
      }

      // Apply smooth transition opacity & offsets directly to DOM layers during playback.
      const box = stageBoxRef.current;
      for (const clip of active) {
        if (clip.kind === "audio") continue;
        const layerEl = layerRefs.current.get(clip.id);
        if (!layerEl) continue;
        const vs = computeClipVisualStateAtTime(clip, time);
        layerEl.style.opacity = String(vs.opacity);
        layerEl.style.transform = buildLayerTransformCss(clip, vs, box);
        if (clip.id === selectedClipIdRef.current && selOverlayRef.current) {
          selOverlayRef.current.style.transform = buildSelectionTransformCss(clip, vs, box);
          const base =
            clip.kind === "text"
              ? {
                  width: textBoxDimsRef.current[clip.id]?.w ?? layerEl.offsetWidth ?? 160,
                  height: textBoxDimsRef.current[clip.id]?.h ?? layerEl.offsetHeight ?? 40,
                }
              : computeMediaLayerBox(
                  clip,
                  box,
                  { width: proj.settings.width, height: proj.settings.height },
                  naturalDimsRef.current[clip.id],
                );
          const s = Math.abs(clip.transform.scale * vs.scaleMult);
          selOverlayRef.current.style.width = `${Math.max(12, base.width * s)}px`;
          selOverlayRef.current.style.height = `${Math.max(12, base.height * s)}px`;
        }
      }
    });
    return () => {
      unsubState();
      unsubTime();
    };
  }, [props.clock]);

  const activeClips = React.useMemo(
    () => getActiveClipsAtTime(props.project, renderTime),
    [props.project, renderTime],
  );
  const activeVisuals = React.useMemo(
    () => activeClips.filter((c) => c.kind !== "audio"),
    [activeClips],
  );
  const activeVisualIds = React.useMemo(
    () => new Set(activeVisuals.map((c) => c.id)),
    [activeVisuals],
  );

  // Pre-mount video/audio elements within [renderTime - 2s, renderTime + 6s] for zero-glitch transitions.
  const prewarmedVideos = React.useMemo(
    () =>
      props.project.clips.filter(
        (c) =>
          c.kind === "video" &&
          c.path &&
          c.start + c.duration >= renderTime - 2 &&
          c.start <= renderTime + 6,
      ),
    [props.project.clips, renderTime],
  );

  const prewarmedAudios = React.useMemo(
    () =>
      props.project.clips.filter(
        (c) =>
          c.kind === "audio" &&
          c.path &&
          c.start + c.duration >= renderTime - 2 &&
          c.start <= renderTime + 6,
      ),
    [props.project.clips, renderTime],
  );

  const recordNaturalDims = React.useCallback((clipId: string, w: number, h: number) => {
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    setNaturalDims((prev) => {
      const cur = prev[clipId];
      if (cur && cur.w === w && cur.h === h) return prev;
      return { ...prev, [clipId]: { w, h } };
    });
  }, []);

  const selectedActiveVisual = React.useMemo(
    () =>
      props.selectedClipId
        ? (activeVisuals.find((c) => c.id === props.selectedClipId) ?? null)
        : null,
    [activeVisuals, props.selectedClipId],
  );

  // Keep unscaled text selection bounds synced to rendered text dimensions.
  React.useLayoutEffect(() => {
    if (selectedActiveVisual?.kind !== "text") return;
    const el = layerRefs.current.get(selectedActiveVisual.id);
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w <= 0 || h <= 0) return;
    setTextBoxDims((prev) => {
      const cur = prev[selectedActiveVisual.id];
      if (cur && Math.abs(cur.w - w) < 1 && Math.abs(cur.h - h) < 1) return prev;
      return { ...prev, [selectedActiveVisual.id]: { w, h } };
    });
  }, [selectedActiveVisual, selectedActiveVisual?.textStyle, stageBox.height, stageBox.width]);

  const stageScaleFactor = stageBox.width / Math.max(1, props.project.settings.width);

  const activeGestureCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(
    () => () => {
      activeGestureCleanupRef.current?.();
      activeGestureCleanupRef.current = null;
    },
    [],
  );

  // 120fps GPU-compositor drag: mutates layer & selection overlay directly via rAF, commits ONCE on pointerup.
  const beginDragMove = (ev: React.PointerEvent<HTMLDivElement>, clip: LoomVideoClip) => {
    if (editingTextId === clip.id) return;
    ev.preventDefault();
    ev.stopPropagation();
    props.onSelectClip(clip.id);
    props.clock.pause();

    const layerEl = layerRefs.current.get(clip.id);
    const startX = ev.clientX;
    const startY = ev.clientY;
    const baseX = clip.transform.x;
    const baseY = clip.transform.y;
    const box = stageBoxRef.current;
    const boxW = Math.max(1, box.width);
    const boxH = Math.max(1, box.height);
    const vs = computeClipVisualStateAtTime(clip, props.clock.getTime());

    let nextX = baseX;
    let nextY = baseY;
    let snapX = false;
    let snapY = false;
    let moved = false;
    let rafId: number | null = null;

    const flushFrame = () => {
      rafId = null;
      const previewClip = { ...clip, transform: { ...clip.transform, x: nextX, y: nextY } };
      if (layerEl) {
        layerEl.style.transform = buildLayerTransformCss(previewClip, vs, box);
      }
      if (selOverlayRef.current && selectedClipIdRef.current === clip.id) {
        selOverlayRef.current.style.transform = buildSelectionTransformCss(previewClip, vs, box);
      }
      if (snapXRef.current) snapXRef.current.style.opacity = snapX ? "1" : "0";
      if (snapYRef.current) snapYRef.current.style.opacity = snapY ? "1" : "0";
    };

    const onMove = (moveEv: PointerEvent) => {
      const dxPct = ((moveEv.clientX - startX) / boxW) * 100;
      const dyPct = ((moveEv.clientY - startY) / boxH) * 100;
      nextX = clampNumber(Math.round((baseX + dxPct) * 10) / 10, -100, 100);
      nextY = clampNumber(Math.round((baseY + dyPct) * 10) / 10, -100, 100);
      snapX = Math.abs(nextX) < 1.8;
      snapY = Math.abs(nextY) < 1.8;
      if (snapX) nextX = 0;
      if (snapY) nextY = 0;
      moved = true;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    };
    const detachDrag = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const onUp = () => {
      activeGestureCleanupRef.current = null;
      detachDrag();
      if (snapXRef.current) snapXRef.current.style.opacity = "0";
      if (snapYRef.current) snapYRef.current.style.opacity = "0";
      if (moved && (nextX !== baseX || nextY !== baseY)) {
        props.onTransformClip(clip.id, { x: nextX, y: nextY });
      }
    };
    activeGestureCleanupRef.current?.();
    activeGestureCleanupRef.current = detachDrag;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // 120fps radial corner scale: outward from layer center ALWAYS enlarges on all 4 corners, even when rotated/flipped.
  const beginCornerScale = (ev: React.PointerEvent<HTMLSpanElement>, clip: LoomVideoClip) => {
    ev.preventDefault();
    ev.stopPropagation();
    props.clock.pause();
    const layerEl = layerRefs.current.get(clip.id);
    const selEl = selOverlayRef.current;
    const anchorRect = (selEl ?? layerEl)?.getBoundingClientRect();
    if (!anchorRect) return;

    const centerX = anchorRect.left + anchorRect.width / 2;
    const centerY = anchorRect.top + anchorRect.height / 2;
    const startDist = Math.max(12, Math.hypot(ev.clientX - centerX, ev.clientY - centerY));
    const baseScale = clip.transform.scale;
    const box = stageBoxRef.current;
    const vs = computeClipVisualStateAtTime(clip, props.clock.getTime());
    const baseLayerBox =
      clip.kind === "text"
        ? {
            width: textBoxDimsRef.current[clip.id]?.w ?? layerEl?.offsetWidth ?? 160,
            height: textBoxDimsRef.current[clip.id]?.h ?? layerEl?.offsetHeight ?? 40,
          }
        : computeMediaLayerBox(
            clip,
            box,
            { width: props.project.settings.width, height: props.project.settings.height },
            naturalDimsRef.current[clip.id],
          );

    let nextScale = baseScale;
    let moved = false;
    let rafId: number | null = null;

    const flushFrame = () => {
      rafId = null;
      const previewClip = { ...clip, transform: { ...clip.transform, scale: nextScale } };
      if (layerEl) {
        layerEl.style.transform = buildLayerTransformCss(previewClip, vs, box);
      }
      if (selEl) {
        const s = Math.abs(nextScale * vs.scaleMult);
        selEl.style.width = `${Math.max(12, baseLayerBox.width * s)}px`;
        selEl.style.height = `${Math.max(12, baseLayerBox.height * s)}px`;
      }
      if (selBadgeRef.current) {
        selBadgeRef.current.textContent = `${Math.round(nextScale * 100)}%`;
        selBadgeRef.current.style.opacity = "1";
      }
    };

    const onMove = (moveEv: PointerEvent) => {
      const curDist = Math.hypot(moveEv.clientX - centerX, moveEv.clientY - centerY);
      nextScale = clampNumber(Math.round(baseScale * (curDist / startDist) * 100) / 100, 0.1, 4);
      moved = true;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    };
    const detachScale = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const onUp = () => {
      activeGestureCleanupRef.current = null;
      detachScale();
      if (selBadgeRef.current) selBadgeRef.current.style.opacity = "0";
      if (moved && nextScale !== baseScale) {
        props.onTransformClip(clip.id, { scale: nextScale });
      }
    };
    activeGestureCleanupRef.current?.();
    activeGestureCleanupRef.current = detachScale;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleSnapshot = async () => {
    const t = props.clock.getTime();
    const blob = await captureCompositeFrameBlob(props.project, t, mediaRefs.current);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${props.project.title || "frame"}-${t.toFixed(2)}s.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    props.onSnapshotSaved?.(isZh ? "已保存当前画面截图" : "Saved frame snapshot");
  };

  const renderVisualClipLayer = (clip: LoomVideoClip, visible: boolean, paintIndex: number) => {
    const isSelected = clip.id === props.selectedClipId;
    const liveTime = props.clock.getTime();
    const vs = computeClipVisualStateAtTime(clip, liveTime);
    const filterCss = computeClipCssFilter(clip);
    const cropCss =
      clip.crop.top > 0 || clip.crop.right > 0 || clip.crop.bottom > 0 || clip.crop.left > 0
        ? `inset(${clip.crop.top}% ${clip.crop.right}% ${clip.crop.bottom}% ${clip.crop.left}%)`
        : undefined;
    const url = clip.path ? buildLoomFileUrl(props.agentId, clip.path, props.serverId) : "";

    if (clip.kind === "text") {
      const ts = clip.textStyle ?? DEFAULT_TEXT_STYLE;
      const isEditing = editingTextId === clip.id;
      return (
        <div
          key={clip.id}
          role="option"
          aria-selected={isSelected}
          tabIndex={0}
          ref={(el) => {
            if (el) layerRefs.current.set(clip.id, el);
            else layerRefs.current.delete(clip.id);
          }}
          className="loom-vs-layer"
          style={{
            display: visible ? "block" : "none",
            width: "auto",
            maxWidth: "92%",
            opacity: vs.opacity,
            transform: buildLayerTransformCss(clip, vs, stageBox),
            mixBlendMode: clip.transform.blendMode,
            zIndex: paintIndex,
          }}
          onPointerDown={(ev) => beginDragMove(ev, clip)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              props.clock.pause();
              setEditingTextId(clip.id);
            }
          }}
          onDoubleClick={(ev) => {
            ev.stopPropagation();
            props.clock.pause();
            setEditingTextId(clip.id);
          }}
        >
          <div
            style={{
              fontFamily: ts.fontFamily,
              fontSize: Math.max(10, ts.fontSize * stageScaleFactor),
              fontWeight: ts.fontWeight,
              fontStyle: ts.italic ? "italic" : "normal",
              textAlign: ts.align,
              color: ts.color,
              letterSpacing: ts.letterSpacing * stageScaleFactor,
              lineHeight: ts.lineHeight,
              padding: `${ts.backgroundPaddingY * stageScaleFactor}px ${ts.backgroundPaddingX * stageScaleFactor}px`,
              borderRadius: ts.backgroundRadius * stageScaleFactor,
              backgroundColor:
                ts.backgroundOpacity > 0.01
                  ? hexToRgba(ts.backgroundColor, ts.backgroundOpacity)
                  : "transparent",
              textShadow: ts.shadowEnabled
                ? `0 ${Math.max(1, 2 * stageScaleFactor)}px ${Math.max(3, 8 * stageScaleFactor)}px rgba(0,0,0,0.58)`
                : undefined,
              WebkitTextStroke:
                ts.strokeWidth > 0
                  ? `${Math.max(0.5, ts.strokeWidth * stageScaleFactor)}px ${ts.strokeColor}`
                  : undefined,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {isEditing ? (
              <textarea
                ref={(el) => el?.focus()}
                className="loom-vs-textarea"
                style={{
                  minWidth: 160,
                  minHeight: 40,
                  background: "rgba(20,21,24,0.75)",
                  color: "#fff",
                  border: "1px solid rgba(255,255,255,0.4)",
                  textAlign: ts.align,
                }}
                value={ts.text}
                onPointerDown={(ev) => ev.stopPropagation()}
                onChange={(ev) => props.onUpdateText(clip.id, ev.target.value)}
                onBlur={() => setEditingTextId(null)}
                onKeyDown={(ev) => {
                  ev.stopPropagation();
                  if (ev.key === "Escape") setEditingTextId(null);
                }}
              />
            ) : (
              ts.text || " "
            )}
          </div>
        </div>
      );
    }

    const layerBox = computeMediaLayerBox(
      clip,
      stageBox,
      { width: props.project.settings.width, height: props.project.settings.height },
      naturalDims[clip.id],
    );

    return (
      <div
        key={clip.id}
        role="option"
        aria-selected={isSelected}
        tabIndex={0}
        ref={(el) => {
          if (el) layerRefs.current.set(clip.id, el);
          else layerRefs.current.delete(clip.id);
        }}
        className="loom-vs-layer"
        style={{
          display: visible ? "block" : "none",
          width: layerBox.width,
          height: layerBox.height,
          opacity: vs.opacity,
          transform: buildLayerTransformCss(clip, vs, stageBox),
          mixBlendMode: clip.transform.blendMode,
          filter: filterCss || undefined,
          borderRadius: clip.transform.borderRadius * stageScaleFactor,
          overflow: clip.transform.borderRadius > 0 ? "hidden" : undefined,
          zIndex: paintIndex,
        }}
        onPointerDown={(ev) => beginDragMove(ev, clip)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            props.onSelectClip(clip.id);
          }
        }}
      >
        <div style={{ width: "100%", height: "100%", clipPath: cropCss }}>
          {clip.kind === "video" ? (
            <video
              ref={(el) => {
                if (el) mediaRefs.current.set(clip.id, el);
                else mediaRefs.current.delete(clip.id);
              }}
              src={url}
              playsInline
              preload="auto"
              crossOrigin="anonymous"
              className="loom-vs-layer-media"
              style={{ objectFit: clip.transform.fit === "cover" ? "cover" : "fill" }}
              onLoadedMetadata={(ev) =>
                recordNaturalDims(
                  clip.id,
                  ev.currentTarget.videoWidth,
                  ev.currentTarget.videoHeight,
                )
              }
              onLoadedData={(ev) => {
                const nowTime = props.clock.getTime();
                if (nowTime >= clip.start && nowTime < clip.start + clip.duration) {
                  const targetSource = computeClipSourceTime(clip, nowTime);
                  if (Math.abs(ev.currentTarget.currentTime - targetSource) > 0.05) {
                    try {
                      ev.currentTarget.currentTime = targetSource;
                    } catch {
                      // Ignore seek errors while media is still buffering.
                    }
                  }
                }
              }}
              onSeeked={(ev) => {
                const queued = pendingVideoSeekRef.current.get(clip.id);
                if (queued === undefined) return;
                pendingVideoSeekRef.current.delete(clip.id);
                if (Math.abs(ev.currentTarget.currentTime - queued) > 0.02) {
                  try {
                    ev.currentTarget.currentTime = queued;
                  } catch {
                    // Ignore seek errors on unloaded media.
                  }
                }
              }}
            >
              <track kind="captions" />
            </video>
          ) : (
            <img
              ref={(el) => {
                if (el) mediaRefs.current.set(clip.id, el);
                else mediaRefs.current.delete(clip.id);
              }}
              src={url}
              alt={clip.name}
              decoding="async"
              draggable={false}
              crossOrigin="anonymous"
              className="loom-vs-layer-media"
              style={{ objectFit: clip.transform.fit === "cover" ? "cover" : "fill" }}
              onLoad={(ev) =>
                recordNaturalDims(
                  clip.id,
                  ev.currentTarget.naturalWidth,
                  ev.currentTarget.naturalHeight,
                )
              }
            />
          )}
        </div>
        {clip.color.vignette > 1 ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              background: `radial-gradient(circle, transparent 42%, rgba(0,0,0,${((clip.color.vignette / 100) * 0.8).toFixed(2)}) 100%)`,
            }}
          />
        ) : null}
      </div>
    );
  };

  // Combine currently visible visuals + offscreen prewarmed videos so <video> elements stay mounted across cuts.
  const mountedVideosSet = new Set(
    activeVisuals.filter((c) => c.kind === "video").map((c) => c.id),
  );
  const hiddenPrewarmedVideos = prewarmedVideos.filter((c) => !mountedVideosSet.has(c.id));

  const resolveDropHint = (): string => {
    const active = getActiveVideoDrag();
    const hasVisualAtPlayhead = activeVisuals.length > 0;
    if (active?.type === "text-preset") {
      return isZh ? "松开向上叠加文字图层" : "Drop to add text layer";
    }
    if (active?.type === "media") {
      if (active.item.kind !== "audio" && hasVisualAtPlayhead) {
        return isZh
          ? `松开向上叠加图层「${active.item.name}」`
          : `Drop to stack overlay layer: ${active.item.name}`;
      }
      return isZh ? `松开添加「${active.item.name}」` : `Drop to add ${active.item.name}`;
    }
    return hasVisualAtPlayhead
      ? isZh
        ? "松开导入并叠加为新图层"
        : "Drop files to stack as overlay layer"
      : isZh
        ? "松开导入素材到画布"
        : "Drop files to add to canvas";
  };

  const resolveCanvasDropCoords = (
    ev: React.DragEvent,
    fallbackY = 0,
    maxOffset = 34,
  ): { x: number; y: number } => {
    const frameEl = stageFrameRef.current;
    if (!frameEl) return { x: 0, y: fallbackY };
    const r = frameEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return { x: 0, y: fallbackY };
    return {
      x: clampNumber(
        Math.round(((ev.clientX - r.left) / r.width - 0.5) * 100),
        -maxOffset,
        maxOffset,
      ),
      y: clampNumber(
        Math.round(((ev.clientY - r.top) / r.height - 0.5) * 100),
        -maxOffset,
        maxOffset,
      ),
    };
  };

  return (
    <section
      className={`loom-vs-pane-center${props.studioSurface === "light" ? " is-studio-light" : ""}`}
      aria-label={isZh ? "视频预览" : "Video Preview"}
      onDragEnter={(ev) => {
        if (!hasVideoOrFileDrag(ev)) return;
        ev.preventDefault();
        dragDepthRef.current += 1;
        setStageDropHint(resolveDropHint());
      }}
      onDragOver={(ev) => {
        if (!hasVideoOrFileDrag(ev)) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "copy";
        if (!stageDropHint) setStageDropHint(resolveDropHint());
      }}
      onDragLeave={(ev) => {
        if (!hasVideoOrFileDrag(ev)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setStageDropHint(null);
      }}
      onDrop={(ev) => {
        dragDepthRef.current = 0;
        setStageDropHint(null);
        if (!hasVideoOrFileDrag(ev)) return;
        ev.preventDefault();
        const payload = readVideoDragPayload(ev);
        clearVideoDrag();
        if (payload?.type === "media") {
          props.onDropMedia?.(payload.item, resolveCanvasDropCoords(ev, 0, 30));
          return;
        }
        if (payload?.type === "text-preset") {
          props.onDropTextPreset?.(
            payload.preset,
            resolveCanvasDropCoords(ev, payload.preset.defaultY, 42),
          );
          return;
        }
        if (ev.dataTransfer.files && ev.dataTransfer.files.length > 0) {
          props.onDropFiles?.(ev.dataTransfer.files);
        }
      }}
    >
      <div
        ref={wrapRef}
        className={`loom-vs-stage-wrap${stageDropHint ? " is-drop-active" : ""}`}
        onPointerDown={(ev) => {
          if (ev.target === ev.currentTarget) {
            props.onSelectClip(null);
            setEditingTextId(null);
          }
        }}
      >
        <div
          className="loom-vs-stage-shell"
          style={{ width: stageBox.width, height: stageBox.height }}
        >
          <div
            ref={stageFrameRef}
            className="loom-vs-stage-frame"
            style={{
              width: stageBox.width,
              height: stageBox.height,
              backgroundColor:
                props.studioSurface === "light" && activeVisuals.length === 0
                  ? "var(--vs-surface)"
                  : props.project.settings.backgroundColor || "#000000",
            }}
            onPointerDown={(ev) => {
              if (ev.target === ev.currentTarget) {
                props.onSelectClip(null);
                setEditingTextId(null);
              }
            }}
          >
            {activeVisuals.length === 0 && !stageDropHint ? (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color:
                    props.studioSurface === "light"
                      ? "var(--vs-ink-faint)"
                      : "rgba(255,255,255,0.45)",
                  fontSize: 12,
                  pointerEvents: "none",
                }}
              >
                {props.project.clips.length === 0
                  ? isZh
                    ? "从左侧点击或拖拽素材到画布 / 时间轴开始剪辑"
                    : "Click or drag media from the left panel to begin"
                  : isZh
                    ? "当前时间点无画面"
                    : "No active frame at playhead"}
              </div>
            ) : null}

            {stageDropHint ? (
              <div className="loom-vs-stage-drop-overlay" aria-hidden="true">
                <div className="loom-vs-stage-drop-pill">
                  <Plus size={14} strokeWidth={2} />
                  <span>{stageDropHint}</span>
                </div>
              </div>
            ) : null}

            {activeVisuals.map((clip, idx) =>
              renderVisualClipLayer(clip, activeVisualIds.has(clip.id), idx + 1),
            )}
            {hiddenPrewarmedVideos.map((clip) => renderVisualClipLayer(clip, false, 0))}

            {prewarmedAudios.map((clip) => (
              <audio
                key={clip.id}
                ref={(el) => {
                  if (el) audioRefs.current.set(clip.id, el);
                  else audioRefs.current.delete(clip.id);
                }}
                src={buildLoomFileUrl(props.agentId, clip.path, props.serverId)}
                preload="auto"
                crossOrigin="anonymous"
              >
                <track kind="captions" />
              </audio>
            ))}

            <div ref={snapXRef} className="loom-vs-snap-x" aria-hidden="true" />
            <div ref={snapYRef} className="loom-vs-snap-y" aria-hidden="true" />
            {props.project.settings.guide === "grid" ? (
              <div className="loom-vs-guide-grid" />
            ) : null}
            {props.project.settings.guide === "safe-9-16" ? (
              <div className="loom-vs-guide-safe" />
            ) : null}
          </div>

          {/* Unscaled sibling selection overlay: always 1.5px crisp, never blurred, never clipped by borderRadius or canvas edges */}
          {!props.hideTransformHandles &&
          selectedActiveVisual &&
          editingTextId !== selectedActiveVisual.id
            ? (() => {
                const liveTime = props.clock.getTime();
                const vs = computeClipVisualStateAtTime(selectedActiveVisual, liveTime);
                const base =
                  selectedActiveVisual.kind === "text"
                    ? {
                        width: textBoxDims[selectedActiveVisual.id]?.w ?? 160,
                        height: textBoxDims[selectedActiveVisual.id]?.h ?? 40,
                      }
                    : computeMediaLayerBox(
                        selectedActiveVisual,
                        stageBox,
                        {
                          width: props.project.settings.width,
                          height: props.project.settings.height,
                        },
                        naturalDims[selectedActiveVisual.id],
                      );
                const s = Math.abs(selectedActiveVisual.transform.scale * vs.scaleMult);
                return (
                  <div
                    ref={selOverlayRef}
                    className="loom-vs-selection-box"
                    style={{
                      width: Math.max(12, base.width * s),
                      height: Math.max(12, base.height * s),
                      transform: buildSelectionTransformCss(selectedActiveVisual, vs, stageBox),
                    }}
                  >
                    <span
                      className="loom-vs-handle tl"
                      onPointerDown={(ev) => beginCornerScale(ev, selectedActiveVisual)}
                    />
                    <span
                      className="loom-vs-handle tr"
                      onPointerDown={(ev) => beginCornerScale(ev, selectedActiveVisual)}
                    />
                    <span
                      className="loom-vs-handle bl"
                      onPointerDown={(ev) => beginCornerScale(ev, selectedActiveVisual)}
                    />
                    <span
                      className="loom-vs-handle br"
                      onPointerDown={(ev) => beginCornerScale(ev, selectedActiveVisual)}
                    />
                    <span ref={selBadgeRef} className="loom-vs-sel-badge" aria-hidden="true" />
                  </div>
                );
              })()
            : null}
        </div>
      </div>

      <PreviewTransportBar
        isZh={isZh}
        timecodeRef={timecodeRef}
        currentTime={props.clock.getTime()}
        totalDuration={totalDuration}
        playing={playing}
        muted={muted}
        zoomMode={zoomMode}
        onJumpStart={() => props.clock.jumpStart()}
        onStepBack={() => props.clock.stepFrame(-1)}
        onTogglePlay={() => props.clock.toggle()}
        onStepForward={() => props.clock.stepFrame(1)}
        onJumpEnd={() => props.clock.jumpEnd()}
        onToggleMute={() => setMuted(props.clock.toggleMute())}
        onCycleZoom={() =>
          setZoomMode((prev) => (prev === "fit" ? "0.5" : prev === "0.5" ? "1" : "fit"))
        }
        onSnapshot={() => void handleSnapshot()}
      />
    </section>
  );
});
