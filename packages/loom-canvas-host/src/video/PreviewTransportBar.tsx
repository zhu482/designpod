import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Scan,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import React from "react";
import { formatTimecode } from "./playback-clock";

export const PreviewTransportBar = React.memo(function PreviewTransportBar({
  isZh,
  timecodeRef,
  currentTime,
  totalDuration,
  playing,
  muted,
  zoomMode,
  onJumpStart,
  onStepBack,
  onTogglePlay,
  onStepForward,
  onJumpEnd,
  onToggleMute,
  onCycleZoom,
  onSnapshot,
}: {
  isZh: boolean;
  timecodeRef: React.RefObject<HTMLSpanElement | null>;
  currentTime: number;
  totalDuration: number;
  playing: boolean;
  muted: boolean;
  zoomMode: "fit" | "0.5" | "1";
  onJumpStart: () => void;
  onStepBack: () => void;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onJumpEnd: () => void;
  onToggleMute: () => void;
  onCycleZoom: () => void;
  onSnapshot: () => void;
}) {
  return (
    <div className="loom-vs-transport-bar-wrap">
      <div className="loom-vs-transport-pill">
        <div className="loom-vs-timecode">
          <span ref={timecodeRef} className="loom-vs-timecode-cur">
            {formatTimecode(currentTime)}
          </span>
          <span className="loom-vs-timecode-sep">/</span>
          <span className="loom-vs-timecode-total">{formatTimecode(totalDuration)}</span>
        </div>

        <div className="loom-vs-transport-group loom-vs-transport-center">
          <button
            type="button"
            className="loom-vs-icon-btn"
            title={isZh ? "跳到开头 (Home)" : "Go to start"}
            aria-label={isZh ? "跳到开头" : "Go to start"}
            onClick={onJumpStart}
          >
            <SkipBack size={13.5} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="loom-vs-icon-btn"
            title={isZh ? "后退 1 帧 (←)" : "Step backward"}
            aria-label={isZh ? "后退 1 帧" : "Step backward"}
            onClick={onStepBack}
          >
            <ChevronLeft size={15} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className="loom-vs-play-btn"
            title={playing ? (isZh ? "暂停 (Space)" : "Pause") : isZh ? "播放 (Space)" : "Play"}
            aria-label={playing ? (isZh ? "暂停" : "Pause") : isZh ? "播放" : "Play"}
            onClick={onTogglePlay}
          >
            {playing ? (
              <Pause size={12.5} fill="currentColor" strokeWidth={1.75} />
            ) : (
              <Play size={12.5} fill="currentColor" strokeWidth={1.75} style={{ marginLeft: 1 }} />
            )}
          </button>
          <button
            type="button"
            className="loom-vs-icon-btn"
            title={isZh ? "前进 1 帧 (→)" : "Step forward"}
            aria-label={isZh ? "前进 1 帧" : "Step forward"}
            onClick={onStepForward}
          >
            <ChevronRight size={15} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className="loom-vs-icon-btn"
            title={isZh ? "跳到结尾 (End)" : "Go to end"}
            aria-label={isZh ? "跳到结尾" : "Go to end"}
            onClick={onJumpEnd}
          >
            <SkipForward size={13.5} strokeWidth={1.75} />
          </button>
        </div>

        <div className="loom-vs-transport-group loom-vs-transport-right">
          <button
            type="button"
            className="loom-vs-icon-btn"
            title={muted ? (isZh ? "取消静音" : "Unmute") : isZh ? "静音预览" : "Mute"}
            aria-label={muted ? (isZh ? "取消静音" : "Unmute") : isZh ? "静音预览" : "Mute"}
            onClick={onToggleMute}
          >
            {muted ? (
              <VolumeX size={14} strokeWidth={1.75} />
            ) : (
              <Volume2 size={14} strokeWidth={1.75} />
            )}
          </button>
          <button
            type="button"
            className="loom-vs-transport-zoom-btn"
            title={isZh ? "切换预览缩放" : "Cycle preview zoom"}
            onClick={onCycleZoom}
          >
            <Scan size={12} strokeWidth={1.75} />
            <span>
              {zoomMode === "fit" ? (isZh ? "适应" : "Fit") : zoomMode === "0.5" ? "50%" : "100%"}
            </span>
          </button>
          <button
            type="button"
            className="loom-vs-icon-btn"
            title={isZh ? "截取当前帧 PNG" : "Snapshot current frame"}
            aria-label={isZh ? "截取当前帧 PNG" : "Snapshot current frame"}
            onClick={onSnapshot}
          >
            <Camera size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );
});
