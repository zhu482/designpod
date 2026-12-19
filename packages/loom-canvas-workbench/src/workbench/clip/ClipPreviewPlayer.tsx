import { Play, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "../../locales/clip-node";
import { ClipPreview } from "../ClipPreview";
import type { CanvasClipTimeline } from "../clip-timeline";
import { formatClipTime } from "../clip-timeline";

export interface ClipPreviewPlayerProps {
  selected: boolean;
  playing: boolean;
  playhead: number;
  total: number;
  previewMuted: boolean;
  previewTimeline: CanvasClipTimeline;
  onTogglePlayback: () => void;
  onToggleMute: () => void;
  onHidePreview: () => void;
  onError: (message: string) => void;
}

export function ClipPreviewPlayer({
  selected,
  playing,
  playhead,
  total,
  previewMuted,
  previewTimeline,
  onTogglePlayback,
  onToggleMute,
  onHidePreview,
  onError,
}: ClipPreviewPlayerProps) {
  return (
    <div
      className={`clip-node-preview nodrag nopan${selected ? " nowheel" : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        onTogglePlayback();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title={cn().ui.clickToPlay}
    >
      <span className="clip-node-preview-label">
        {playing ? "" : `${cn().ui.previewDot} `}
        {formatClipTime(playhead)} / {formatClipTime(total)}
      </span>
      <div className="clip-node-preview-controls" onClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="clip-node-preview-btn"
          aria-label={previewMuted ? cn().actions.unmuteClip : cn().actions.muteClip}
          aria-pressed={previewMuted}
          title={previewMuted ? cn().actions.unmuteClip : cn().actions.muteClip}
          onClick={onToggleMute}
        >
          {previewMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </button>
        <button
          type="button"
          className="clip-node-preview-btn"
          aria-label={cn().actions.hidePreview}
          title={cn().actions.hidePreview}
          onClick={onHidePreview}
        >
          <X size={12} />
        </button>
      </div>
      {!playing ? (
        <span className="clip-node-preview-play-badge" aria-hidden="true">
          <Play size={14} fill="currentColor" />
        </span>
      ) : null}
      <ClipPreview
        timeline={previewTimeline}
        playing={playing}
        onError={onError}
        interactive={false}
      />
    </div>
  );
}
