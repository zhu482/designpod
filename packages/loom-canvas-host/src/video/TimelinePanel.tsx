import {
  AudioLines,
  Clapperboard,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import {
  clearVideoDrag,
  getActiveVideoDrag,
  hasVideoOrFileDrag,
  readVideoDragPayload,
} from "./drag-state";
import {
  addTrack,
  clampNumber,
  clearCrossfadeWithPrevious,
  crossfadeWithPrevious,
  deleteClips,
  deleteTrackIfAllowed,
  detachAudioFromClip,
  duplicateClip,
  getProjectDuration,
  hasTrackClipOverlap,
  moveClip,
  splitClipAtTime,
  toggleTrackFlag,
  trimClipEdge,
} from "./engine";
import type { PlaybackClock } from "./playback-clock";
import { formatTimecode } from "./playback-clock";
import type { LoomProjectMediaItem } from "./runtime";
import {
  areTimelineProjectsVisuallyEqual,
  TimelineClipVisual,
  TimelineRuler,
  TimelineToolbar,
} from "./TimelineClipVisual";
import type {
  LoomVideoClip,
  LoomVideoProject,
  LoomVideoTrackKind,
  TextStylePresetMeta,
} from "./types";

const TIMELINE_LEFT_PAD = 14;
const TRACK_ROW_HEIGHT = 48;

export interface TimelinePanelProps {
  agentId: string;
  serverId?: string | undefined;
  locale?: string | undefined;
  height: number;
  project: LoomVideoProject;
  selectedClipId: string | null;
  clock: PlaybackClock;
  onSelectClip: (clipId: string | null) => void;
  onUpdateProject: (
    updater: (prev: LoomVideoProject) => LoomVideoProject,
    coalesceKey?: string,
  ) => void;
  onDropMedia: (item: LoomProjectMediaItem, trackId: string, startSec: number) => void;
  onDropTextPreset?: (preset: TextStylePresetMeta, trackId: string, startSec: number) => void;
  onDropFiles?: (files: FileList, trackId: string, startSec: number) => void;
}

interface TimelineDropPreview {
  trackId: string;
  startSec: number;
  duration: number;
  label: string;
  kind: LoomVideoTrackKind;
}

export const TimelinePanel = React.memo(
  function TimelinePanel(props: TimelinePanelProps) {
    const isZh = isZhLocale(props.locale);
    const [pxPerSec, setPxPerSec] = React.useState(64);
    const [snapEnabled, setSnapEnabled] = React.useState(true);
    const [rippleDelete, setRippleDelete] = React.useState(false);
    const [dropPreview, setDropPreview] = React.useState<TimelineDropPreview | null>(null);

    const scrollRef = React.useRef<HTMLElement | null>(null);
    const headersListRef = React.useRef<HTMLDivElement | null>(null);
    const playheadRef = React.useRef<HTMLDivElement | null>(null);
    const snapLineRef = React.useRef<HTMLDivElement | null>(null);
    const dropGhostRef = React.useRef<HTMLDivElement | null>(null);
    const dropGhostTimeRef = React.useRef<HTMLSpanElement | null>(null);
    const clipElsRef = React.useRef<Map<string, HTMLDivElement>>(new Map());
    const dropTargetRef = React.useRef<TimelineDropPreview | null>(null);
    const dragOverRafRef = React.useRef<number | null>(null);
    const tlDragDepthRef = React.useRef(0);
    const pxPerSecRef = React.useRef(pxPerSec);
    pxPerSecRef.current = pxPerSec;

    const setSnapLineVisible = React.useCallback((sec: number | null) => {
      const el = snapLineRef.current;
      if (!el) return;
      if (sec === null) {
        el.style.opacity = "0";
      } else {
        el.style.transform = `translate3d(${TIMELINE_LEFT_PAD + sec * pxPerSecRef.current}px, 0, 0)`;
        el.style.opacity = "1";
      }
    }, []);

    const totalDuration = React.useMemo(() => getProjectDuration(props.project), [props.project]);
    const rulerDuration = Math.max(12, Math.ceil(totalDuration + 6));
    const canvasWidth = Math.max(
      600,
      Math.round(rulerDuration * pxPerSec) + TIMELINE_LEFT_PAD + 48,
    );

    // Imperative 60fps playhead positioning — zero React re-renders during playback!
    React.useEffect(() => {
      return props.clock.subscribeTime((time) => {
        if (playheadRef.current) {
          playheadRef.current.style.transform = `translate3d(${TIMELINE_LEFT_PAD + time * pxPerSecRef.current}px, 0, 0)`;
        }
      });
    }, [props.clock]);

    // Also keep playhead synced when zoom changes.
    React.useLayoutEffect(() => {
      if (playheadRef.current) {
        playheadRef.current.style.transform = `translate3d(${TIMELINE_LEFT_PAD + props.clock.getTime() * pxPerSec}px, 0, 0)`;
      }
    }, [props.clock, pxPerSec]);

    const tickStepSec = React.useMemo(() => {
      if (pxPerSec >= 130) return 0.5;
      if (pxPerSec >= 65) return 1;
      if (pxPerSec >= 35) return 2;
      return 5;
    }, [pxPerSec]);

    const ticks = React.useMemo(() => {
      const out: Array<{ time: number; major: boolean }> = [];
      const minorStep = tickStepSec / 2;
      for (let t = 0; t <= rulerDuration + 0.001; t += minorStep) {
        const cleanT = Math.round(t * 100) / 100;
        const major = Math.abs(cleanT % tickStepSec) < 0.001;
        out.push({ time: cleanT, major });
      }
      return out;
    }, [rulerDuration, tickStepSec]);

    const activeDragCleanupRef = React.useRef<(() => void) | null>(null);
    React.useEffect(() => {
      return () => {
        activeDragCleanupRef.current?.();
        activeDragCleanupRef.current = null;
      };
    }, []);

    const handleStepFrame = React.useCallback(
      (delta: -1 | 1) => props.clock.stepFrame(delta),
      [props.clock],
    );

    const handleRulerPointerDown = React.useCallback(
      (ev: React.PointerEvent<HTMLDivElement>) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const scrollEl = scrollRef.current;
        if (!scrollEl) return;
        props.clock.pause();

        let pendingClientX = ev.clientX;
        let rafId: number | null = null;
        const seekNow = () => {
          rafId = null;
          const rect = scrollEl.getBoundingClientRect();
          const x = pendingClientX - rect.left + scrollEl.scrollLeft - TIMELINE_LEFT_PAD;
          props.clock.seek(Math.max(0, x / pxPerSecRef.current));
        };
        seekNow();

        const onMove = (moveEv: PointerEvent) => {
          pendingClientX = moveEv.clientX;
          if (rafId === null) rafId = window.requestAnimationFrame(seekNow);
        };
        const onUp = () => {
          activeDragCleanupRef.current = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            seekNow();
          }
        };
        activeDragCleanupRef.current?.();
        activeDragCleanupRef.current = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (rafId !== null) window.cancelAnimationFrame(rafId);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      },
      [props.clock],
    );

    // 120fps GPU-compositor clip drag: moves DOM directly via rAF, commits ONCE on pointerup.
    const beginMoveClip = (ev: React.PointerEvent<HTMLDivElement>, clip: LoomVideoClip) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      props.onSelectClip(clip.id);
      const clipEl = clipElsRef.current.get(clip.id);
      const tracks = props.project.tracks;
      const laneIdx = tracks.findIndex((t) => t.id === clip.trackId);
      const sourceTrack = tracks[laneIdx];
      if (sourceTrack?.locked) return;

      const startX = ev.clientX;
      const startY = ev.clientY;
      const baseStart = clip.start;
      const px = pxPerSecRef.current;
      const snapCandidates: number[] = [0, props.clock.getTime()];
      for (const c of props.project.clips) {
        if (c.id === clip.id) continue;
        snapCandidates.push(c.start, c.start + c.duration);
      }

      let nextStart = baseStart;
      let targetLaneIdx = laneIdx;
      let snapped: number | null = null;
      let moved = false;
      let rafId: number | null = null;

      const flushFrame = () => {
        rafId = null;
        if (clipEl) {
          const dxPx = (nextStart - baseStart) * px;
          const dyPx = (targetLaneIdx - laneIdx) * TRACK_ROW_HEIGHT;
          clipEl.classList.add("is-dragging");
          clipEl.style.transform = `translate3d(${dxPx}px, ${dyPx}px, 0)`;
        }
        setSnapLineVisible(snapped);
      };

      const onMove = (moveEv: PointerEvent) => {
        const dxSec = (moveEv.clientX - startX) / px;
        const dyLanes = Math.round((moveEv.clientY - startY) / TRACK_ROW_HEIGHT);
        const rawStart = Math.max(0, baseStart + dxSec);
        nextStart = Math.round(rawStart * 100) / 100;
        snapped = null;
        if (snapEnabled) {
          const threshold = 10 / px;
          let bestDist = threshold;
          for (const cand of snapCandidates) {
            const dStart = Math.abs(rawStart - cand);
            if (dStart <= bestDist) {
              bestDist = dStart;
              nextStart = Math.round(cand * 100) / 100;
              snapped = nextStart;
            }
            const dEnd = Math.abs(rawStart + clip.duration - cand);
            if (dEnd <= bestDist) {
              bestDist = dEnd;
              nextStart = Math.max(0, Math.round((cand - clip.duration) * 100) / 100);
              snapped = Math.round(cand * 100) / 100;
            }
          }
        }
        const candIdx = clampNumber(laneIdx + dyLanes, 0, Math.max(0, tracks.length - 1));
        const candTrack = tracks[candIdx];
        const compatibleKind =
          clip.kind === "audio" ? "audio" : clip.kind === "text" ? "text" : "video";
        targetLaneIdx =
          candTrack && candTrack.kind === compatibleKind && !candTrack.locked ? candIdx : laneIdx;
        moved = true;
        if (rafId === null) rafId = window.requestAnimationFrame(flushFrame);
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (clipEl) {
          clipEl.classList.remove("is-dragging");
          clipEl.style.transform = "";
        }
        activeDragCleanupRef.current = null;
        setSnapLineVisible(null);
        const targetTrackId = tracks[targetLaneIdx]?.id ?? clip.trackId;
        if (moved && (nextStart !== baseStart || targetTrackId !== clip.trackId)) {
          props.onUpdateProject((prev) => {
            const res = moveClip(prev, clip.id, targetTrackId, nextStart, {
              snap: false,
              playhead: props.clock.getTime(),
            });
            return res.project;
          });
        }
      };
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        if (clipEl) {
          clipEl.classList.remove("is-dragging");
          clipEl.style.transform = "";
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

    // 120fps direct-DOM edge trim: updates left/width via rAF, commits ONCE on pointerup.
    const beginTrimClip = (
      ev: React.PointerEvent<HTMLDivElement>,
      clip: LoomVideoClip,
      edge: "start" | "end",
    ) => {
      ev.stopPropagation();
      ev.preventDefault();
      props.onSelectClip(clip.id);
      const sourceTrack = props.project.tracks.find((t) => t.id === clip.trackId);
      if (sourceTrack?.locked) return;
      const clipEl = clipElsRef.current.get(clip.id);
      const startX = ev.clientX;
      const px = pxPerSecRef.current;
      const initialEdgeTime = edge === "start" ? clip.start : clip.start + clip.duration;
      const rate = clampNumber(clip.playbackRate || 1, 0.25, 4);
      const minDur = 0.15;
      const clipEnd = clip.start + clip.duration;
      let finalEdgeTime = initialEdgeTime;
      let moved = false;
      let rafId: number | null = null;

      const flushFrame = () => {
        rafId = null;
        if (!clipEl) return;
        if (edge === "start") {
          const minAllowed =
            (clip.kind === "video" || clip.kind === "audio") && !clip.loop
              ? Math.max(0, clip.start - clip.sourceIn / rate)
              : 0;
          const clampedStart = clampNumber(finalEdgeTime, minAllowed, clipEnd - minDur);
          const nextDur = clipEnd - clampedStart;
          clipEl.style.left = `${TIMELINE_LEFT_PAD + clampedStart * px}px`;
          clipEl.style.width = `${Math.max(18, nextDur * px)}px`;
        } else {
          const maxDur =
            (clip.kind === "video" || clip.kind === "audio") && clip.sourceDuration && !clip.loop
              ? (clip.sourceDuration - clip.sourceIn) / rate
              : Number.POSITIVE_INFINITY;
          const nextDur = clampNumber(finalEdgeTime - clip.start, minDur, maxDur);
          clipEl.style.width = `${Math.max(18, nextDur * px)}px`;
        }
      };

      const onMove = (moveEv: PointerEvent) => {
        finalEdgeTime = initialEdgeTime + (moveEv.clientX - startX) / px;
        moved = true;
        if (rafId === null) rafId = window.requestAnimationFrame(flushFrame);
      };
      const onUp = () => {
        activeDragCleanupRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (clipEl) {
          clipEl.style.left = `${TIMELINE_LEFT_PAD + clip.start * px}px`;
          clipEl.style.width = `${Math.max(18, clip.duration * px)}px`;
        }
        if (moved && Math.abs(finalEdgeTime - initialEdgeTime) > 0.005) {
          props.onUpdateProject((prev) => trimClipEdge(prev, clip.id, edge, finalEdgeTime));
        }
      };
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

    const selectedClip = props.project.clips.find((c) => c.id === props.selectedClipId) ?? null;

    const computeDropTarget = (ev: React.DragEvent): TimelineDropPreview | null => {
      const scrollEl = scrollRef.current;
      if (!scrollEl) return null;
      const rect = scrollEl.getBoundingClientRect();
      const rawSec = Math.max(
        0,
        (ev.clientX - rect.left + scrollEl.scrollLeft - TIMELINE_LEFT_PAD) / pxPerSecRef.current,
      );
      let snappedSec = Math.round(rawSec * 100) / 100;
      let matchedSnap: number | null = null;
      if (snapEnabled) {
        const threshold = 10 / pxPerSecRef.current;
        const candidates = [0, props.clock.getTime()];
        for (const c of props.project.clips) {
          candidates.push(c.start, c.start + c.duration);
        }
        let bestDist = threshold;
        for (const cand of candidates) {
          const d = Math.abs(rawSec - cand);
          if (d <= bestDist) {
            bestDist = d;
            snappedSec = Math.round(cand * 100) / 100;
            matchedSnap = snappedSec;
          }
        }
      }
      setSnapLineVisible(matchedSnap);

      const active = getActiveVideoDrag();
      let desiredKind: LoomVideoTrackKind = "video";
      let duration = 5;
      let label = isZh ? "新素材" : "Media";
      if (active?.type === "text-preset") {
        desiredKind = "text";
        duration = 3;
        label = isZh ? active.preset.labelZh : active.preset.labelEn;
      } else if (active?.type === "media") {
        desiredKind = active.item.kind === "audio" ? "audio" : "video";
        duration = active.item.kind === "image" ? 5 : 4;
        label = active.item.name;
      } else if (ev.dataTransfer.items && ev.dataTransfer.items.length > 0) {
        const firstType = ev.dataTransfer.items[0]?.type ?? "";
        if (firstType.startsWith("audio/")) desiredKind = "audio";
        label = isZh ? "导入本地素材" : "Import media";
      }

      const rowIdx = Math.floor(
        (ev.clientY - rect.top + scrollEl.scrollTop - 28) / TRACK_ROW_HEIGHT,
      );
      const hoveredTrack =
        rowIdx >= 0 && rowIdx < props.project.tracks.length ? props.project.tracks[rowIdx] : null;
      const sameKindUnlocked = props.project.tracks.filter(
        (t) => t.kind === desiredKind && !t.locked,
      );
      const baseTrack = desiredKind === "video" ? sameKindUnlocked.at(-1) : sameKindUnlocked[0];
      let targetTrack =
        hoveredTrack && hoveredTrack.kind === desiredKind && !hoveredTrack.locked
          ? hoveredTrack
          : (baseTrack ?? props.project.tracks.find((t) => !t.locked) ?? props.project.tracks[0]);
      if (!targetTrack) return null;

      // If hovered lane is occupied at snappedSec, preview on an existing free upper lane or show "+ 叠加新轨".
      let willStackNewTrack = false;
      const initialTrackId = targetTrack.id;
      if (hasTrackClipOverlap(props.project, initialTrackId, snappedSec, duration)) {
        const targetIdx = sameKindUnlocked.findIndex((t) => t.id === initialTrackId);
        const upperPool =
          desiredKind === "audio"
            ? sameKindUnlocked.slice(Math.max(0, targetIdx + 1))
            : sameKindUnlocked.slice(0, Math.max(0, targetIdx)).reverse();
        const freeUpper = upperPool.find(
          (t) => !hasTrackClipOverlap(props.project, t.id, snappedSec, duration),
        );
        if (freeUpper) {
          targetTrack = freeUpper;
        } else {
          willStackNewTrack = true;
        }
      }

      return {
        trackId: targetTrack.id,
        startSec: snappedSec,
        duration,
        label: willStackNewTrack
          ? isZh
            ? `+ 叠加新轨 · ${label}`
            : `+ New layer · ${label}`
          : label,
        kind: desiredKind,
      };
    };

    const applyDropPreview = (target: TimelineDropPreview | null) => {
      dropTargetRef.current = target;
      if (!target) {
        setDropPreview(null);
        return;
      }
      setDropPreview((prev) => {
        if (
          prev &&
          prev.trackId === target.trackId &&
          prev.label === target.label &&
          prev.kind === target.kind &&
          prev.duration === target.duration
        ) {
          return prev;
        }
        return target;
      });
      if (dropGhostRef.current) {
        dropGhostRef.current.style.transform = `translate3d(${TIMELINE_LEFT_PAD + target.startSec * pxPerSecRef.current}px, 0, 0)`;
      }
      if (dropGhostTimeRef.current) {
        dropGhostTimeRef.current.textContent = formatTimecode(target.startSec);
      }
    };

    const handleTimelineDragEnter = (ev: React.DragEvent) => {
      if (!hasVideoOrFileDrag(ev)) return;
      ev.preventDefault();
      tlDragDepthRef.current += 1;
      applyDropPreview(computeDropTarget(ev));
    };

    const handleTimelineDragOver = (ev: React.DragEvent) => {
      if (!hasVideoOrFileDrag(ev)) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "copy";
      const hadTarget = dropTargetRef.current !== null;
      const target = computeDropTarget(ev);
      dropTargetRef.current = target;
      if (!hadTarget) {
        applyDropPreview(target);
        return;
      }
      if (dragOverRafRef.current === null) {
        dragOverRafRef.current = window.requestAnimationFrame(() => {
          dragOverRafRef.current = null;
          applyDropPreview(dropTargetRef.current);
        });
      }
    };

    const handleTimelineDragLeave = (ev: React.DragEvent) => {
      if (!hasVideoOrFileDrag(ev)) return;
      tlDragDepthRef.current = Math.max(0, tlDragDepthRef.current - 1);
      if (tlDragDepthRef.current === 0) {
        if (dragOverRafRef.current !== null) {
          window.cancelAnimationFrame(dragOverRafRef.current);
          dragOverRafRef.current = null;
        }
        dropTargetRef.current = null;
        setDropPreview(null);
        setSnapLineVisible(null);
      }
    };

    const handleTimelineDrop = (ev: React.DragEvent) => {
      tlDragDepthRef.current = 0;
      if (dragOverRafRef.current !== null) {
        window.cancelAnimationFrame(dragOverRafRef.current);
        dragOverRafRef.current = null;
      }
      const target = computeDropTarget(ev);
      dropTargetRef.current = null;
      setDropPreview(null);
      setSnapLineVisible(null);
      if (!hasVideoOrFileDrag(ev) || !target) return;
      ev.preventDefault();
      const payload = readVideoDragPayload(ev);
      clearVideoDrag();
      if (payload?.type === "media") {
        props.onDropMedia(payload.item, target.trackId, target.startSec);
        return;
      }
      if (payload?.type === "text-preset") {
        props.onDropTextPreset?.(payload.preset, target.trackId, target.startSec);
        return;
      }
      if (ev.dataTransfer.files && ev.dataTransfer.files.length > 0) {
        props.onDropFiles?.(ev.dataTransfer.files, target.trackId, target.startSec);
      }
    };

    const handleSplitSelected = () => {
      if (!selectedClip) return;
      const t = props.clock.getTime();
      props.onUpdateProject((prev) => {
        const res = splitClipAtTime(prev, selectedClip.id, t);
        if (res.rightClipId) props.onSelectClip(res.rightClipId);
        return res.project;
      });
    };

    const handleFitZoom = () => {
      const el = scrollRef.current;
      if (!el || totalDuration <= 0.2) {
        setPxPerSec(64);
        return;
      }
      const target = clampNumber((el.clientWidth - 48) / totalDuration, 20, 200);
      setPxPerSec(Math.round(target));
    };

    const trackBadgeIcon = (kind: LoomVideoTrackKind) => {
      if (kind === "text") return <Type size={11.5} strokeWidth={1.85} />;
      if (kind === "audio") return <AudioLines size={11.5} strokeWidth={1.85} />;
      return <Clapperboard size={11.5} strokeWidth={1.85} />;
    };

    return (
      <section
        className="loom-vs-timeline"
        style={{ height: props.height }}
        aria-label={isZh ? "时间轴" : "Timeline"}
      >
        <TimelineToolbar
          isZh={isZh}
          hasSelectedClip={Boolean(selectedClip)}
          canDetachAudio={selectedClip?.kind === "video"}
          snapEnabled={snapEnabled}
          rippleDelete={rippleDelete}
          pxPerSec={pxPerSec}
          onSplit={handleSplitSelected}
          onDuplicate={() => {
            if (!selectedClip) return;
            props.onUpdateProject((prev) => {
              const res = duplicateClip(prev, selectedClip.id);
              if (res.duplicateId) props.onSelectClip(res.duplicateId);
              return res.project;
            });
          }}
          onDelete={() => {
            if (!selectedClip) return;
            props.onUpdateProject((prev) => deleteClips(prev, [selectedClip.id], rippleDelete));
            props.onSelectClip(null);
          }}
          onDetachAudio={() => {
            if (!selectedClip) return;
            props.onUpdateProject((prev) => {
              const res = detachAudioFromClip(prev, selectedClip.id);
              if (res.audioClipId) props.onSelectClip(res.audioClipId);
              return res.project;
            });
          }}
          onToggleSnap={() => setSnapEnabled((v) => !v)}
          onToggleRipple={() => setRippleDelete((v) => !v)}
          onChangePxPerSec={setPxPerSec}
          onFitZoom={handleFitZoom}
        />

        <div className="loom-vs-tl-body">
          <div className="loom-vs-tl-headers">
            <div className="loom-vs-tl-corner">
              <span className="loom-vs-tl-corner-title">{isZh ? "轨道" : "Tracks"}</span>
              <button
                type="button"
                className="loom-vs-tl-add-btn"
                title={isZh ? "新增视频轨" : "Add video track"}
                aria-label={isZh ? "新增视频轨" : "Add video track"}
                onClick={() => props.onUpdateProject((prev) => addTrack(prev, "video"))}
              >
                <Plus size={12} strokeWidth={2} />
              </button>
            </div>
            <div ref={headersListRef} className="loom-vs-tl-header-list">
              {props.project.tracks.map((track) => {
                const canDelete =
                  props.project.tracks.filter((t) => t.kind === track.kind).length > 1;
                return (
                  <div key={track.id} className="loom-vs-tl-track-header">
                    <span className="loom-vs-tl-track-name">
                      <span
                        className={`loom-vs-tl-track-badge kind-${track.kind}`}
                        aria-hidden="true"
                      >
                        {trackBadgeIcon(track.kind)}
                      </span>
                      <span className="loom-vs-tl-track-title">{track.name}</span>
                    </span>
                    <div className={`loom-vs-tl-track-actions${canDelete ? " has-delete" : ""}`}>
                      {track.kind !== "audio" ? (
                        <button
                          type="button"
                          className={`loom-vs-tl-action-btn${track.hidden ? " is-flagged" : ""}`}
                          title={
                            track.hidden ? (isZh ? "显示轨道" : "Show") : isZh ? "隐藏轨道" : "Hide"
                          }
                          aria-label={
                            track.hidden ? (isZh ? "显示轨道" : "Show") : isZh ? "隐藏轨道" : "Hide"
                          }
                          onClick={() =>
                            props.onUpdateProject((prev) =>
                              toggleTrackFlag(prev, track.id, "hidden"),
                            )
                          }
                        >
                          {track.hidden ? (
                            <EyeOff size={12} strokeWidth={1.75} />
                          ) : (
                            <Eye size={12} strokeWidth={1.75} />
                          )}
                        </button>
                      ) : (
                        <span className="loom-vs-tl-action-spacer" aria-hidden="true" />
                      )}
                      {track.kind !== "text" ? (
                        <button
                          type="button"
                          className={`loom-vs-tl-action-btn${track.muted ? " is-flagged" : ""}`}
                          title={
                            track.muted
                              ? isZh
                                ? "取消静音"
                                : "Unmute"
                              : isZh
                                ? "静音轨道"
                                : "Mute"
                          }
                          aria-label={
                            track.muted
                              ? isZh
                                ? "取消静音"
                                : "Unmute"
                              : isZh
                                ? "静音轨道"
                                : "Mute"
                          }
                          onClick={() =>
                            props.onUpdateProject((prev) =>
                              toggleTrackFlag(prev, track.id, "muted"),
                            )
                          }
                        >
                          {track.muted ? (
                            <VolumeX size={12} strokeWidth={1.75} />
                          ) : (
                            <Volume2 size={12} strokeWidth={1.75} />
                          )}
                        </button>
                      ) : (
                        <span className="loom-vs-tl-action-spacer" aria-hidden="true" />
                      )}
                      <button
                        type="button"
                        className={`loom-vs-tl-action-btn${track.locked ? " is-flagged" : ""}`}
                        title={
                          track.locked ? (isZh ? "解锁轨道" : "Unlock") : isZh ? "锁定轨道" : "Lock"
                        }
                        aria-label={
                          track.locked ? (isZh ? "解锁轨道" : "Unlock") : isZh ? "锁定轨道" : "Lock"
                        }
                        onClick={() =>
                          props.onUpdateProject((prev) => toggleTrackFlag(prev, track.id, "locked"))
                        }
                      >
                        {track.locked ? (
                          <Lock size={12} strokeWidth={1.75} />
                        ) : (
                          <Unlock size={12} strokeWidth={1.75} />
                        )}
                      </button>
                      {canDelete ? (
                        <button
                          type="button"
                          className="loom-vs-tl-action-btn"
                          title={isZh ? "删除轨道" : "Delete track"}
                          aria-label={isZh ? "删除轨道" : "Delete track"}
                          onClick={() =>
                            props.onUpdateProject((prev) => deleteTrackIfAllowed(prev, track.id))
                          }
                        >
                          <Trash2 size={11.5} strokeWidth={1.75} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <section
            ref={scrollRef}
            aria-label={isZh ? "时间轴轨道区" : "Timeline tracks"}
            className="loom-vs-tl-scroll"
            onWheel={(ev) => {
              if (!ev.ctrlKey && !ev.metaKey) return;
              ev.preventDefault();
              setPxPerSec((prev) =>
                clampNumber(Math.round(prev * (ev.deltaY < 0 ? 1.12 : 0.89)), 16, 240),
              );
            }}
            onScroll={(ev) => {
              if (headersListRef.current) {
                headersListRef.current.scrollTop = ev.currentTarget.scrollTop;
              }
            }}
            onPointerDown={(ev) => {
              if (ev.target === ev.currentTarget) props.onSelectClip(null);
            }}
            onDragEnter={handleTimelineDragEnter}
            onDragOver={handleTimelineDragOver}
            onDragLeave={handleTimelineDragLeave}
            onDrop={handleTimelineDrop}
          >
            <div className="loom-vs-tl-canvas" style={{ width: canvasWidth }}>
              <TimelineRuler
                isZh={isZh}
                rulerDuration={rulerDuration}
                pxPerSec={pxPerSec}
                leftPad={TIMELINE_LEFT_PAD}
                ticks={ticks}
                onPointerDown={handleRulerPointerDown}
                onStepFrame={handleStepFrame}
              />

              {props.project.tracks.map((track) => {
                const laneClips = props.project.clips
                  .filter((c) => c.trackId === track.id)
                  .slice()
                  .sort((a, b) => a.start - b.start);
                const isDropLane = dropPreview?.trackId === track.id;
                return (
                  <section
                    key={track.id}
                    aria-label={track.name}
                    className={`loom-vs-tl-lane${track.locked ? " is-locked" : ""}${isDropLane ? " is-drop-target" : ""}`}
                    onPointerDown={(ev) => {
                      if (ev.target === ev.currentTarget) props.onSelectClip(null);
                    }}
                  >
                    {isDropLane && dropPreview ? (
                      <div
                        ref={dropGhostRef}
                        className={`loom-vs-tl-drop-ghost kind-${dropPreview.kind}`}
                        style={{
                          transform: `translate3d(${TIMELINE_LEFT_PAD + dropPreview.startSec * pxPerSec}px, 0, 0)`,
                          width: Math.max(54, dropPreview.duration * pxPerSec),
                        }}
                      >
                        <span className="loom-vs-tl-drop-ghost-name">{dropPreview.label}</span>
                        <span ref={dropGhostTimeRef} className="loom-vs-tl-drop-ghost-time">
                          {formatTimecode(dropPreview.startSec)}
                        </span>
                      </div>
                    ) : null}
                    {laneClips.map((clip) => {
                      const left = TIMELINE_LEFT_PAD + clip.start * pxPerSec;
                      const width = Math.max(18, clip.duration * pxPerSec);
                      const selected = clip.id === props.selectedClipId;
                      const kindClass =
                        clip.kind === "text"
                          ? "kind-text"
                          : clip.kind === "audio"
                            ? "kind-audio"
                            : "kind-video";
                      return (
                        <div
                          key={clip.id}
                          ref={(el) => {
                            if (el) clipElsRef.current.set(clip.id, el);
                            else clipElsRef.current.delete(clip.id);
                          }}
                          role="option"
                          aria-selected={selected}
                          tabIndex={0}
                          className={`loom-vs-clip ${kindClass}${selected ? " is-selected" : ""}`}
                          style={{ left, width }}
                          onPointerDown={(ev) => beginMoveClip(ev, clip)}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            props.onSelectClip(clip.id);
                          }}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter" || ev.key === " ") {
                              ev.preventDefault();
                              props.onSelectClip(clip.id);
                            }
                          }}
                        >
                          <div
                            className="loom-vs-clip-trim left"
                            onPointerDown={(ev) => beginTrimClip(ev, clip, "start")}
                          />
                          <TimelineClipVisual
                            agentId={props.agentId}
                            serverId={props.serverId}
                            clip={clip}
                            width={width}
                          />
                          {Math.abs(clip.playbackRate - 1) > 0.02 ? (
                            <span className="loom-vs-clip-badge">{clip.playbackRate}×</span>
                          ) : null}
                          {clip.muted ? (
                            <VolumeX size={11} style={{ flexShrink: 0, opacity: 0.7, zIndex: 2 }} />
                          ) : null}
                          <div
                            className="loom-vs-clip-trim right"
                            onPointerDown={(ev) => beginTrimClip(ev, clip, "end")}
                          />
                        </div>
                      );
                    })}

                    {track.kind === "video"
                      ? laneClips.slice(1).map((nextClip, idx) => {
                          const prevClip = laneClips[idx];
                          if (!prevClip) return null;
                          const prevEnd = prevClip.start + prevClip.duration;
                          const gap = nextClip.start - prevEnd;
                          const hasTransition =
                            nextClip.transitionIn === "dissolve" &&
                            prevClip.transitionOut === "dissolve";
                          const isAbutting = Math.abs(gap) <= 0.15;
                          const isCrossfadeOverlap =
                            hasTransition && gap < 0 && nextClip.start >= prevClip.start;
                          if (!isAbutting && !isCrossfadeOverlap) {
                            return null;
                          }
                          const seamTime = isCrossfadeOverlap
                            ? (nextClip.start + prevEnd) / 2
                            : nextClip.start;
                          return (
                            <button
                              key={`seam-${prevClip.id}-${nextClip.id}`}
                              type="button"
                              className={`loom-vs-tl-seam-btn${hasTransition ? " is-active" : ""}`}
                              style={{ left: TIMELINE_LEFT_PAD + seamTime * pxPerSec }}
                              title={
                                hasTransition
                                  ? isZh
                                    ? `叠化转场 ${nextClip.transitionInDuration}s（点击取消）`
                                    : `Crossfade ${nextClip.transitionInDuration}s (click to clear)`
                                  : isZh
                                    ? "添加叠化转场 (0.5s)"
                                    : "Add crossfade (0.5s)"
                              }
                              aria-label={isZh ? "转场" : "Transition"}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                props.onUpdateProject((prev) =>
                                  hasTransition
                                    ? clearCrossfadeWithPrevious(prev, nextClip.id)
                                    : crossfadeWithPrevious(prev, nextClip.id),
                                );
                                props.onSelectClip(nextClip.id);
                              }}
                            >
                              {hasTransition ? <Sparkles size={10} /> : <Plus size={10} />}
                            </button>
                          );
                        })
                      : null}
                  </section>
                );
              })}

              <div ref={snapLineRef} className="loom-vs-tl-snap-line" aria-hidden="true" />

              <div ref={playheadRef} className="loom-vs-playhead" />
            </div>
          </section>
        </div>
      </section>
    );
  },
  (prev, next) => {
    return (
      prev.agentId === next.agentId &&
      prev.serverId === next.serverId &&
      prev.locale === next.locale &&
      prev.height === next.height &&
      prev.selectedClipId === next.selectedClipId &&
      prev.clock === next.clock &&
      prev.onSelectClip === next.onSelectClip &&
      prev.onUpdateProject === next.onUpdateProject &&
      prev.onDropMedia === next.onDropMedia &&
      prev.onDropTextPreset === next.onDropTextPreset &&
      prev.onDropFiles === next.onDropFiles &&
      areTimelineProjectsVisuallyEqual(prev.project, next.project)
    );
  },
);
