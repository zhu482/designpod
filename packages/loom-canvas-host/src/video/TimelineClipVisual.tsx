import {
  ArrowLeftToLine,
  AudioLines,
  ChevronsLeftRight,
  Copy,
  Magnet,
  Minus,
  Plus,
  Scissors,
  Trash2,
} from "lucide-react";
import React from "react";
import { buildLoomFileUrl } from "../loom-file-url";
import { buildWaveformBars, useClipFilmstrip } from "./clip-visuals";
import { clampNumber } from "./engine";
import type { LoomVideoClip, LoomVideoProject } from "./types";

/**
 * Compares only the project fields rendered by TimelinePanel so Inspector edits to
 * color grading, transform, opacity, crop, or font styling trigger 0 timeline re-renders.
 */
export function areTimelineProjectsVisuallyEqual(
  prev: LoomVideoProject,
  next: LoomVideoProject,
): boolean {
  if (prev === next) return true;
  if (prev.tracks !== next.tracks) {
    if (prev.tracks.length !== next.tracks.length) return false;
    for (let i = 0; i < prev.tracks.length; i += 1) {
      if (prev.tracks[i] !== next.tracks[i]) return false;
    }
  }
  if (prev.clips.length !== next.clips.length) return false;
  for (let i = 0; i < prev.clips.length; i += 1) {
    const a = prev.clips[i];
    const b = next.clips[i];
    if (a === b) continue;
    if (!a || !b) return false;
    if (
      a.id !== b.id ||
      a.trackId !== b.trackId ||
      a.kind !== b.kind ||
      a.name !== b.name ||
      a.path !== b.path ||
      a.start !== b.start ||
      a.duration !== b.duration ||
      a.sourceIn !== b.sourceIn ||
      a.sourceDuration !== b.sourceDuration ||
      a.loop !== b.loop ||
      a.playbackRate !== b.playbackRate ||
      a.muted !== b.muted ||
      a.transitionIn !== b.transitionIn ||
      a.transitionInDuration !== b.transitionInDuration ||
      a.transitionOut !== b.transitionOut ||
      a.transitionOutDuration !== b.transitionOutDuration ||
      a.textStyle?.text !== b.textStyle?.text
    ) {
      return false;
    }
  }
  return true;
}

export function formatRulerTime(sec: number): string {
  const whole = Math.floor(sec + 0.0001);
  const frac = sec - whole;
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  const base = `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return frac >= 0.25 ? `${base}.5` : base;
}

export const TimelineRuler = React.memo(function TimelineRuler({
  isZh,
  rulerDuration,
  pxPerSec,
  leftPad,
  ticks,
  onPointerDown,
  onStepFrame,
}: {
  isZh: boolean;
  rulerDuration: number;
  pxPerSec: number;
  leftPad: number;
  ticks: ReadonlyArray<{ time: number; major: boolean }>;
  onPointerDown: (ev: React.PointerEvent<HTMLDivElement>) => void;
  onStepFrame: (delta: -1 | 1) => void;
}) {
  return (
    <div
      className="loom-vs-tl-ruler"
      role="slider"
      tabIndex={0}
      aria-label={isZh ? "时间轴标尺" : "Timeline ruler"}
      aria-valuemin={0}
      aria-valuemax={rulerDuration}
      aria-valuenow={0}
      onPointerDown={onPointerDown}
      onKeyDown={(ev) => {
        if (ev.key === "ArrowLeft") onStepFrame(-1);
        else if (ev.key === "ArrowRight") onStepFrame(1);
      }}
    >
      {ticks.map((tick) => (
        <React.Fragment key={tick.time}>
          <div
            className={`loom-vs-tl-tick${tick.major ? " is-major" : ""}`}
            style={{
              left: leftPad + tick.time * pxPerSec,
              height: tick.major ? 9 : 4,
            }}
          />
          {tick.major ? (
            <span
              className="loom-vs-tl-tick-label"
              style={{ left: leftPad + tick.time * pxPerSec }}
            >
              {formatRulerTime(tick.time)}
            </span>
          ) : null}
        </React.Fragment>
      ))}
    </div>
  );
});

export const TimelineClipVisual = React.memo(function TimelineClipVisual({
  agentId,
  serverId,
  clip,
  width,
}: {
  agentId: string;
  serverId?: string | undefined;
  clip: LoomVideoClip;
  width: number;
}) {
  const isVisual = clip.kind === "video" || clip.kind === "image";
  const url = isVisual && clip.path ? buildLoomFileUrl(agentId, clip.path, serverId) : null;
  const frames = useClipFilmstrip(url, clip.kind, isVisual && width >= 54);
  const waveBars = React.useMemo(
    () => (clip.kind === "audio" ? buildWaveformBars(clip.id, Math.round(width / 5)) : []),
    [clip.id, clip.kind, width],
  );
  const displayTitle = clip.kind === "text" ? clip.textStyle?.text || clip.name : clip.name;

  return (
    <>
      {frames.length > 0 ? (
        <div className="loom-vs-clip-filmstrip" aria-hidden="true">
          {frames.map((src, idx) => (
            <img
              key={`${clip.id}-f-${idx}`}
              src={src}
              alt=""
              decoding="async"
              draggable={false}
              className="loom-vs-clip-filmstrip-frame"
            />
          ))}
        </div>
      ) : null}

      {waveBars.length > 0 ? (
        <div className="loom-vs-clip-wave" aria-hidden="true">
          {waveBars.map((amp, idx) => (
            <span
              key={`${clip.id}-w-${idx}`}
              className="loom-vs-clip-wave-bar"
              style={{ height: `${Math.round(amp * 100)}%` }}
            />
          ))}
        </div>
      ) : null}

      <span className={frames.length > 0 ? "loom-vs-clip-pill-label" : "loom-vs-clip-label"}>
        {displayTitle}
      </span>
    </>
  );
});

export const TimelineToolbar = React.memo(function TimelineToolbar({
  isZh,
  hasSelectedClip,
  canDetachAudio,
  snapEnabled,
  rippleDelete,
  pxPerSec,
  onSplit,
  onDuplicate,
  onDelete,
  onDetachAudio,
  onToggleSnap,
  onToggleRipple,
  onChangePxPerSec,
  onFitZoom,
}: {
  isZh: boolean;
  hasSelectedClip: boolean;
  canDetachAudio: boolean;
  snapEnabled: boolean;
  rippleDelete: boolean;
  pxPerSec: number;
  onSplit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDetachAudio: () => void;
  onToggleSnap: () => void;
  onToggleRipple: () => void;
  onChangePxPerSec: (next: number) => void;
  onFitZoom: () => void;
}) {
  const zoomPct = Math.round(((pxPerSec - 20) / (240 - 20)) * 100);
  return (
    <div className="loom-vs-tl-toolbar">
      <div className="loom-vs-tl-toolbar-group">
        <button
          type="button"
          className="loom-vs-tl-tool-btn"
          disabled={!hasSelectedClip}
          title={isZh ? "在播放头处分割 (S)" : "Split at playhead (S)"}
          aria-label={isZh ? "分割" : "Split"}
          onClick={onSplit}
        >
          <Scissors size={13} strokeWidth={1.75} />
          <span>{isZh ? "分割" : "Split"}</span>
        </button>
        <button
          type="button"
          className="loom-vs-tl-tool-btn"
          disabled={!hasSelectedClip}
          title={isZh ? "复制片段 (Cmd+D)" : "Duplicate clip"}
          aria-label={isZh ? "复制片段" : "Duplicate"}
          onClick={onDuplicate}
        >
          <Copy size={13} strokeWidth={1.75} />
          <span>{isZh ? "复制" : "Duplicate"}</span>
        </button>
        <button
          type="button"
          className="loom-vs-tl-tool-btn is-danger"
          disabled={!hasSelectedClip}
          title={isZh ? "删除片段 (Delete)" : "Delete clip"}
          aria-label={isZh ? "删除片段" : "Delete"}
          onClick={onDelete}
        >
          <Trash2 size={13} strokeWidth={1.75} />
          <span>{isZh ? "删除" : "Delete"}</span>
        </button>
        {canDetachAudio ? (
          <>
            <span className="loom-vs-tl-sep" aria-hidden="true" />
            <button type="button" className="loom-vs-tl-tool-btn" onClick={onDetachAudio}>
              <AudioLines size={13} strokeWidth={1.75} />
              <span>{isZh ? "分离音频" : "Detach Audio"}</span>
            </button>
          </>
        ) : null}
      </div>

      <div className="loom-vs-tl-toolbar-group">
        <div className="loom-vs-tl-toggle-group">
          <button
            type="button"
            className={`loom-vs-tl-toggle-btn${snapEnabled ? " is-active" : ""}`}
            aria-pressed={snapEnabled}
            onClick={onToggleSnap}
            title={isZh ? "自动吸附边界与播放头" : "Auto Snap"}
          >
            <Magnet size={12.5} strokeWidth={1.75} />
            <span>{isZh ? "吸附" : "Snap"}</span>
          </button>
          <button
            type="button"
            className={`loom-vs-tl-toggle-btn${rippleDelete ? " is-active" : ""}`}
            aria-pressed={rippleDelete}
            onClick={onToggleRipple}
            title={isZh ? "删除后自动前移补空" : "Ripple Delete"}
          >
            <ArrowLeftToLine size={12.5} strokeWidth={1.75} />
            <span>{isZh ? "波纹" : "Ripple"}</span>
          </button>
        </div>
        <span className="loom-vs-tl-sep" aria-hidden="true" />
        <button
          type="button"
          className="loom-vs-icon-btn"
          style={{ width: 24, height: 24 }}
          title={isZh ? "缩小时间轴" : "Zoom out"}
          aria-label={isZh ? "缩小时间轴" : "Zoom out"}
          onClick={() => onChangePxPerSec(clampNumber(pxPerSec - 16, 20, 240))}
        >
          <Minus size={13} strokeWidth={1.85} />
        </button>
        <input
          type="range"
          className="loom-vs-range"
          style={
            {
              width: 88,
              "--vs-range-pct": `${zoomPct}%`,
            } as React.CSSProperties
          }
          aria-label={isZh ? "时间轴缩放" : "Timeline zoom"}
          min={20}
          max={240}
          value={pxPerSec}
          onChange={(ev) => onChangePxPerSec(Number(ev.target.value))}
        />
        <button
          type="button"
          className="loom-vs-icon-btn"
          style={{ width: 24, height: 24 }}
          title={isZh ? "放大时间轴" : "Zoom in"}
          aria-label={isZh ? "放大时间轴" : "Zoom in"}
          onClick={() => onChangePxPerSec(clampNumber(pxPerSec + 16, 20, 240))}
        >
          <Plus size={13} strokeWidth={1.85} />
        </button>
        <button
          type="button"
          className="loom-vs-icon-btn"
          style={{ width: 24, height: 24 }}
          title={isZh ? "时间轴自适应窗口" : "Fit timeline"}
          aria-label={isZh ? "时间轴自适应窗口" : "Fit timeline"}
          onClick={onFitZoom}
        >
          <ChevronsLeftRight size={13.5} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
});
