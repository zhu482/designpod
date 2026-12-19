import { compareClipPaintOrder } from "@designpod/canvas-contracts";
import { Music, Volume2, VolumeX } from "lucide-react";
import type React from "react";
import { cn } from "../../locales/clip-node";
import { projectFileUrl } from "../../platform/api-base";
import { ClipMediaStrip } from "../ClipMediaStrip";
import type { CanvasClipTimeline } from "../clip-timeline";
import { formatClipTime } from "../clip-timeline";

export interface ClipTrackRowProps {
  clips: CanvasClipTimeline["clips"];
  label: string;
  index?: number;
  visibleTimeline: CanvasClipTimeline;
  scaleDuration: number;
  rulerStep: number;
  gesture?: { snap?: number } | null;
  onPatchTrack: (
    kind: "visual" | "audio",
    index: number,
    values: { locked?: boolean; muted?: boolean; solo?: boolean },
  ) => void;
  onBeginGesture: (
    event: React.PointerEvent<HTMLElement>,
    mode: "scrub" | "move" | "trim-start" | "trim-end",
    clipId?: string,
  ) => void;
  onFocusClip: (clipId: string) => void;
}

export function ClipTrackRow({
  clips,
  label,
  index,
  visibleTimeline,
  scaleDuration,
  rulerStep,
  gesture,
  onPatchTrack,
  onBeginGesture,
  onFocusClip,
}: ClipTrackRowProps) {
  const kind: "visual" | "audio" = label.startsWith(cn().labels.audio) ? "audio" : "visual";
  const trackState =
    index === undefined
      ? undefined
      : visibleTimeline.trackStates?.find((track) => track.kind === kind && track.index === index);
  return (
    <div
      className="clip-track-row"
      data-track-muted={trackState?.muted || undefined}
      data-track-solo={trackState?.solo || undefined}
    >
      <span className="clip-track-label">
        <span className="clip-track-name">{label}</span>
        {index !== undefined ? (
          <button
            type="button"
            className="clip-track-mute-btn nodrag"
            aria-label={`${label} · ${trackState?.muted ? cn().ui.trackUnmute : cn().ui.trackMute}`}
            aria-pressed={Boolean(trackState?.muted)}
            title={trackState?.muted ? cn().ui.trackUnmute : cn().ui.trackMute}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onPatchTrack(kind, index, { muted: !trackState?.muted });
            }}
          >
            {trackState?.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
          </button>
        ) : null}
      </span>
      <div
        className="clip-track"
        data-clip-track
        data-track-index={index}
        data-track-kind={kind}
        data-track-locked={trackState?.locked || undefined}
        style={{ backgroundSize: `${(rulerStep / scaleDuration) * 100}% 100%` }}
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return;
          onBeginGesture(event, "scrub");
        }}
      >
        {clips
          .slice()
          .sort(compareClipPaintOrder)
          .map((clip) => (
            <button
              key={clip.id}
              type="button"
              className={`clip-timeline-item${clip.id === visibleTimeline.selectedClipId ? " is-selected" : ""}`}
              data-media-kind={clip.kind}
              style={{
                left: `${(clip.start / scaleDuration) * 100}%`,
                width: `${(clip.duration / scaleDuration) * 100}%`,
              }}
              onPointerDown={(event) => {
                if (!trackState?.locked) onBeginGesture(event, "move", clip.id);
              }}
              onClick={(event) => event.stopPropagation()}
              onFocus={() => onFocusClip(clip.id)}
              aria-label={cn().ui.clipAria(
                clip.name,
                formatClipTime(clip.start),
                formatClipTime(clip.duration),
              )}
              title={cn().ui.clipTooltip(
                clip.name,
                formatClipTime(clip.start),
                formatClipTime(clip.start + clip.duration),
                formatClipTime(clip.duration),
              )}
            >
              <ClipMediaStrip clip={clip} url={projectFileUrl(clip.path)} enabled />
              <span
                className="clip-trim-handle"
                data-trim="start"
                title={cn().actions.trimStart}
                onPointerDown={(event) => {
                  if (!trackState?.locked) onBeginGesture(event, "trim-start", clip.id);
                }}
              />
              <span className="clip-item-name">
                {clip.kind === "audio" ? (
                  <Music
                    size={12}
                    strokeWidth={1.75}
                    style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }}
                    aria-hidden="true"
                  />
                ) : null}
                {clip.name}
                {clip.muted ? (
                  <VolumeX
                    size={12}
                    strokeWidth={1.75}
                    style={{ display: "inline", verticalAlign: "-1px", marginLeft: 5 }}
                    aria-hidden="true"
                  />
                ) : null}
                {clip.playbackRate && clip.playbackRate !== 1 ? ` · ${clip.playbackRate}×` : ""}
              </span>
              <span
                className="clip-trim-handle is-end"
                data-trim="end"
                title={cn().actions.trimEnd}
                onPointerDown={(event) => {
                  if (!trackState?.locked) onBeginGesture(event, "trim-end", clip.id);
                }}
              />
            </button>
          ))}
        {gesture?.snap !== undefined ? (
          <span
            className="clip-snap-guide"
            style={{ left: `${(gesture.snap / scaleDuration) * 100}%` }}
          />
        ) : null}
        <span
          className="clip-playhead"
          style={{ left: `${(visibleTimeline.playhead / scaleDuration) * 100}%` }}
          onPointerDown={(event) => onBeginGesture(event, "scrub")}
        />
      </div>
    </div>
  );
}
