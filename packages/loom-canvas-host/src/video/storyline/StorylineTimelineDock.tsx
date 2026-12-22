import type { VideoStorylineProject, VideoStorylineSegment } from "@designpod/canvas-contracts";
import { generateBeatGridMarkers, projectDurationSec } from "@designpod/canvas-contracts";
import { Music, Plus, Scissors, Trash2 } from "lucide-react";
import React from "react";
import { buildLoomFileUrl } from "../../loom-file-url";
import type { PlaybackClock } from "../playback-clock";

const PX_PER_SEC = 68;
const CLIP_GAP = 3;
const MIN_CLIP_PX = 84;

function clipPixelWidth(seg: VideoStorylineSegment): number {
  return Math.max(MIN_CLIP_PX, Math.round(seg.durationSec * PX_PER_SEC));
}

function timeToTrackPx(segments: readonly VideoStorylineSegment[], timeSec: number): number {
  if (segments.length === 0) return Math.max(0, Math.round(timeSec * PX_PER_SEC));
  let accT = 0;
  let accX = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const w = clipPixelWidth(seg);
    if (timeSec <= accT + seg.durationSec) {
      const frac =
        seg.durationSec > 0 ? Math.max(0, Math.min(1, (timeSec - accT) / seg.durationSec)) : 0;
      return Math.round(accX + frac * w);
    }
    accT += seg.durationSec;
    accX += w + (i < segments.length - 1 ? CLIP_GAP : 0);
  }
  // Continue linearly past total duration so ruler ticks never collide at the tail.
  return Math.round(accX + Math.max(0, timeSec - accT) * PX_PER_SEC);
}

function trackPxToTime(segments: readonly VideoStorylineSegment[], px: number): number {
  let accT = 0;
  let accX = 0;
  const total = segments.reduce((s, x) => s + x.durationSec, 0);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const w = clipPixelWidth(seg);
    if (px <= accX + w + CLIP_GAP / 2 || i === segments.length - 1) {
      const frac = Math.max(0, Math.min(1, (px - accX) / w));
      return Math.max(0, Math.min(total, accT + frac * seg.durationSec));
    }
    accT += seg.durationSec;
    accX += w + CLIP_GAP;
  }
  return total;
}

export interface StorylineTimelineDockProps {
  agentId: string;
  serverId?: string | undefined;
  isEn: boolean;
  height: number;
  project: VideoStorylineProject;
  selectedSegmentId: string | null;
  clock: PlaybackClock;
  onSelectSegment: (segmentId: string) => void;
  onSeek: (timeSec: number) => void;
  onSplitAtPlayhead: () => void;
  onDeleteSelected: (mode: "ripple" | "leave_gap") => void;
  onAddSegment: () => void;
  onReorderSegment: (fromId: string, toId: string) => void;
  onResizeSegment: (segmentId: string, nextDurationSec: number) => void;
  onToggleBeatSnap: () => void;
}

export const StorylineTimelineDock = React.memo(function StorylineTimelineDock(
  props: StorylineTimelineDockProps,
) {
  const { isEn, project, selectedSegmentId, clock } = props;
  const playheadRef = React.useRef<HTMLDivElement | null>(null);
  const innerRef = React.useRef<HTMLDivElement | null>(null);
  const dragIdRef = React.useRef<string | null>(null);
  const segmentsRef = React.useRef(project.segments);
  segmentsRef.current = project.segments;
  const [dragOverId, setDragOverId] = React.useState<string | null>(null);

  const totalSec = React.useMemo(() => projectDurationSec(project), [project]);
  const trackWidth = React.useMemo(
    () =>
      project.segments.reduce(
        (acc, seg, idx) =>
          acc + clipPixelWidth(seg) + (idx < project.segments.length - 1 ? CLIP_GAP : 0),
        0,
      ),
    [project.segments],
  );
  const beatMarkers = React.useMemo(
    () =>
      generateBeatGridMarkers(
        totalSec,
        project.music?.bpm ?? (project.beatSnapEnabled ? 120 : undefined),
      ),
    [project.beatSnapEnabled, project.music?.bpm, totalSec],
  );

  // Imperative 60fps playhead positioning — zero React re-renders during playback.
  React.useEffect(() => {
    const sync = (t: number) => {
      if (!playheadRef.current) return;
      const x = timeToTrackPx(segmentsRef.current, t);
      playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
    };
    sync(clock.getTime());
    return clock.subscribeTime(sync);
  }, [clock]);

  React.useLayoutEffect(() => {
    if (!playheadRef.current) return;
    const x = timeToTrackPx(project.segments, clock.getTime());
    playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
  }, [clock, project.segments]);

  const handleRulerPointerDown = React.useCallback(
    (ev: React.PointerEvent<HTMLDivElement>) => {
      if (ev.button !== 0 || !innerRef.current) return;
      ev.preventDefault();
      clock.pause();
      const updateFromClientX = (clientX: number) => {
        if (!innerRef.current) return;
        const rect = innerRef.current.getBoundingClientRect();
        const t = trackPxToTime(segmentsRef.current, clientX - rect.left);
        props.onSeek(t);
      };
      updateFromClientX(ev.clientX);
      const onMove = (moveEv: PointerEvent) => updateFromClientX(moveEv.clientX);
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [clock, props],
  );

  const handleResizePointerDown = React.useCallback(
    (ev: React.PointerEvent<HTMLDivElement>, seg: VideoStorylineSegment) => {
      ev.stopPropagation();
      ev.preventDefault();
      const startX = ev.clientX;
      const origDur = seg.durationSec;
      const onMove = (moveEv: PointerEvent) => {
        const deltaSec = (moveEv.clientX - startX) / PX_PER_SEC;
        props.onResizeSegment(seg.id, origDur + deltaSec);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [props],
  );

  const rulerSecs = React.useMemo(() => {
    const count = Math.max(8, Math.ceil(totalSec) + 2);
    return Array.from({ length: count + 1 }, (_, i) => i);
  }, [totalSec]);

  const innerWidth = React.useMemo(() => {
    const lastTick = rulerSecs[rulerSecs.length - 1] ?? 8;
    return Math.max(trackWidth + 96, timeToTrackPx(project.segments, lastTick) + 40, 620);
  }, [project.segments, rulerSecs, trackWidth]);

  const waveBars = React.useMemo(() => {
    const count = Math.max(28, Math.floor(trackWidth / 10));
    return Array.from({ length: count }, (_, i) => ({
      key: i,
      heightPct: 24 + Math.round(Math.abs(Math.sin(i * 0.72) * Math.cos(i * 0.31)) * 72),
    }));
  }, [trackWidth]);

  return (
    <section className="loom-vs-timeline" style={{ height: props.height }}>
      <div className="loom-vs-tl-toolbar" style={{ height: 34, flex: "0 0 34px" }}>
        <div className="loom-vs-tl-toolbar-group">
          <button
            type="button"
            className="loom-vs-tl-tool-btn"
            onClick={props.onSplitAtPlayhead}
            title={isEn ? "Split at playhead (S)" : "在播放头切割 (S)"}
          >
            <Scissors size={12.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{isEn ? "Split" : "切割"}</span>
          </button>
          <button
            type="button"
            className="loom-vs-tl-tool-btn"
            disabled={!selectedSegmentId}
            onClick={() => props.onDeleteSelected("leave_gap")}
          >
            <span>{isEn ? "Leave Gap" : "删并留空"}</span>
          </button>
          <button
            type="button"
            className="loom-vs-tl-tool-btn is-danger"
            disabled={!selectedSegmentId}
            onClick={() => props.onDeleteSelected("ripple")}
          >
            <Trash2 size={12.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{isEn ? "Delete" : "删除"}</span>
          </button>
        </div>

        <div className="loom-vs-tl-toolbar-group">
          <button
            type="button"
            className={`loom-sl-bpm-pill${project.beatSnapEnabled ? "" : " is-off"}`}
            onClick={props.onToggleBeatSnap}
            title={isEn ? "Toggle beat snap" : "开关鼓点磁吸"}
          >
            <span className="loom-sl-bpm-dot" aria-hidden="true" />
            <span>
              {project.music?.bpm
                ? isEn
                  ? `${project.music.bpm} BPM · Snap`
                  : `${project.music.bpm} BPM · 磁吸`
                : isEn
                  ? "Beat Snap"
                  : "鼓点磁吸"}
            </span>
          </button>
        </div>
      </div>

      <div className="loom-sl-tl-bed">
        <div ref={innerRef} className="loom-sl-tl-inner" style={{ width: innerWidth }}>
          <div className="loom-sl-ruler" onPointerDown={handleRulerPointerDown}>
            {rulerSecs.map((sec) => (
              <span
                key={sec}
                className="loom-sl-ruler-tick"
                style={{ left: timeToTrackPx(project.segments, sec) }}
              >
                {`${sec}s`}
              </span>
            ))}
          </div>

          <div ref={playheadRef} className="loom-sl-playhead" />

          <div
            className="loom-sl-clips-row"
            role="listbox"
            aria-orientation="horizontal"
            aria-label={isEn ? "Timeline clips" : "分镜时间轴"}
          >
            {project.segments.map((seg) => {
              const width = clipPixelWidth(seg);
              const selected = seg.id === selectedSegmentId;
              const isGap = seg.state === "gap";
              const isVideo = seg.state === "video";
              const thumbPath = seg.stillPath;
              const thumbUrl = thumbPath
                ? buildLoomFileUrl(props.agentId, thumbPath, props.serverId)
                : null;

              if (isGap) {
                return (
                  <div
                    key={seg.id}
                    role="option"
                    aria-selected={selected}
                    tabIndex={0}
                    className={`loom-sl-clip is-gap${selected ? " is-selected" : ""}`}
                    style={{ width }}
                    onClick={() => props.onSelectSegment(seg.id)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter" || ev.key === " ") {
                        ev.preventDefault();
                        props.onSelectSegment(seg.id);
                      }
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>
                      {isEn
                        ? `Gap ${seg.durationSec.toFixed(1)}s`
                        : `空档 ${seg.durationSec.toFixed(1)}s`}
                    </span>
                    <div
                      className="loom-sl-resize-grip"
                      onPointerDown={(ev) => handleResizePointerDown(ev, seg)}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={seg.id}
                  role="option"
                  aria-selected={selected}
                  tabIndex={0}
                  draggable
                  onDragStart={(ev) => {
                    dragIdRef.current = seg.id;
                    ev.dataTransfer.effectAllowed = "move";
                    ev.dataTransfer.setData("text/plain", seg.id);
                  }}
                  onDragOver={(ev) => {
                    if (!dragIdRef.current || dragIdRef.current === seg.id) return;
                    ev.preventDefault();
                    setDragOverId(seg.id);
                  }}
                  onDragLeave={() => {
                    setDragOverId((prev) => (prev === seg.id ? null : prev));
                  }}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    setDragOverId(null);
                    const fromId = dragIdRef.current;
                    dragIdRef.current = null;
                    if (fromId && fromId !== seg.id) {
                      props.onReorderSegment(fromId, seg.id);
                    }
                  }}
                  onClick={() => props.onSelectSegment(seg.id)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      props.onSelectSegment(seg.id);
                    }
                  }}
                  className={`loom-sl-clip ${isVideo ? "is-video" : "is-still"}${selected ? " is-selected" : ""}${dragOverId === seg.id ? " is-drag-over" : ""}`}
                  style={{ width }}
                >
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={seg.code}
                      className="loom-sl-clip-thumb"
                      draggable={false}
                    />
                  ) : (
                    <div className="loom-sl-clip-empty">
                      <span>{seg.story || seg.beatLabel}</span>
                    </div>
                  )}
                  <span className="loom-sl-clip-code">{seg.code}</span>
                  <span className="loom-sl-clip-dur">{`${seg.durationSec.toFixed(1)}s`}</span>
                  <div
                    className="loom-sl-resize-grip"
                    onPointerDown={(ev) => handleResizePointerDown(ev, seg)}
                    title={isEn ? "Drag to resize duration" : "拖动调整时长"}
                  />
                </div>
              );
            })}
            <button
              type="button"
              className="loom-sl-clip-add"
              onClick={props.onAddSegment}
              title={isEn ? "Add shot" : "添加一幕"}
              aria-label={isEn ? "Add shot" : "添加一幕"}
            >
              <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>

          <div
            className={`loom-sl-music-bar${project.music ? "" : " is-empty"}`}
            style={{ width: Math.max(trackWidth, 260) }}
            onPointerDown={handleRulerPointerDown}
          >
            {project.music && project.beatSnapEnabled
              ? beatMarkers.map((m) => (
                  <span
                    key={m.beatIndex}
                    className="loom-sl-beat-dot"
                    style={{
                      left: timeToTrackPx(project.segments, m.timeSec),
                      width: m.strong ? 3.5 : 2,
                      height: m.strong ? 3.5 : 2,
                      opacity: m.strong ? 0.55 : 0.22,
                    }}
                  />
                ))
              : null}
            <Music size={12} strokeWidth={1.75} className="loom-sl-music-icon" aria-hidden="true" />
            {project.music ? (
              <>
                <span className="loom-sl-music-name">{project.music.name}</span>
                <div className="loom-sl-music-wave">
                  {waveBars.map((bar) => (
                    <span
                      key={bar.key}
                      className="loom-sl-music-wave-bar"
                      style={{ height: `${bar.heightPct}%` }}
                    />
                  ))}
                </div>
                <span className="loom-sl-music-dur">{`${totalSec.toFixed(1)}s`}</span>
              </>
            ) : (
              <span className="loom-sl-music-empty-hint">
                {isEn ? "Wire an audio card to sync beats" : "连入音频卡自动贴合节拍"}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});
