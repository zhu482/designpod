import { Button } from "@designpod/canvas-components";
import { Gauge, Volume2, VolumeX } from "lucide-react";
import { cn } from "../../locales/clip-node";
import type { CanvasClipTimeline } from "../clip-timeline";
import { clipSpeedPatch, formatClipTime, rippleRemoveClip, splitClip } from "../clip-timeline";
import { ScissorsGlyph, uid } from "./clip-node-helpers";

export interface ClipNodeFooterProps {
  playing: boolean;
  total: number;
  visibleTimeline: CanvasClipTimeline;
  selectedClip: CanvasClipTimeline["clips"][number] | undefined;
  canSplit: boolean;
  gesture?: { mode?: string; clipId?: string; snap?: number } | null;
  message: string;
  onTogglePlayback: () => void;
  onEdit: (next: CanvasClipTimeline) => void;
}

export function ClipNodeFooter({
  playing,
  total,
  visibleTimeline,
  selectedClip,
  canSplit,
  gesture,
  message,
  onTogglePlayback,
  onEdit,
}: ClipNodeFooterProps) {
  return (
    <div className="clip-node-footer">
      <Button
        variant="ghost"
        size="icon"
        aria-label={playing ? cn().ui.pausePreview : cn().ui.playPreview}
        title={cn().ui.playPauseSpace}
        disabled={!total}
        onClick={onTogglePlayback}
      >
        <span aria-hidden>{playing ? "Ⅱ" : "▶"}</span>
      </Button>
      <span>
        {formatClipTime(visibleTimeline.playhead)} / {formatClipTime(total)}
      </span>
      {selectedClip ? (
        <div
          className="clip-footer-quick nodrag"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            disabled={!canSplit}
            aria-label={cn().actions.splitClip}
            title={cn().ui.splitHint}
            onClick={() =>
              onEdit(splitClip(visibleTimeline, selectedClip.id, visibleTimeline.playhead, uid()))
            }
          >
            <ScissorsGlyph size={11} />
            <span>{cn().actions.splitClip}</span>
          </Button>
          {selectedClip.kind !== "image" ? (
            <>
              <Button
                variant="ghost"
                aria-pressed={Boolean(selectedClip.muted)}
                aria-label={selectedClip.muted ? cn().actions.unmuteClip : cn().actions.muteClip}
                title={selectedClip.muted ? cn().actions.unmuteClip : cn().actions.muteClip}
                onClick={() =>
                  onEdit({
                    ...visibleTimeline,
                    clips: visibleTimeline.clips.map((clip) =>
                      clip.id === selectedClip.id ? { ...clip, muted: !clip.muted } : clip,
                    ),
                  })
                }
              >
                {selectedClip.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
              </Button>
              <Button
                variant="ghost"
                aria-label={cn().actions.speed}
                title={cn().actions.speed}
                onClick={() => {
                  const rates = [1, 1.5, 2, 0.5];
                  const currentRate = selectedClip.playbackRate || 1;
                  const nextRate = rates[(rates.indexOf(currentRate) + 1) % rates.length] ?? 1;
                  const speedPatch = clipSpeedPatch(selectedClip, nextRate);
                  if (Object.keys(speedPatch).length === 0) return;
                  onEdit({
                    ...visibleTimeline,
                    clips: visibleTimeline.clips.map((clip) =>
                      clip.id === selectedClip.id ? { ...clip, ...speedPatch } : clip,
                    ),
                  });
                }}
              >
                <Gauge size={11} />
                <span>{selectedClip.playbackRate || 1}×</span>
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            aria-label={cn().actions.rippleDelete}
            title={cn().actions.rippleDelete}
            onClick={() => onEdit(rippleRemoveClip(visibleTimeline, selectedClip.id))}
          >
            <span>{cn().actions.rippleDelete}</span>
          </Button>
        </div>
      ) : null}
      {selectedClip ? (
        <span
          className={`clip-selection-timing${gesture?.clipId ? " is-editing" : ""}`}
          data-clip-timing
          title={cn().ui.sourceInHint(formatClipTime(selectedClip.sourceIn))}
        >
          {gesture?.mode === "move"
            ? cn().labels.move
            : gesture?.clipId
              ? cn().labels.trim
              : cn().labels.clip}{" "}
          {formatClipTime(selectedClip.start)} →{" "}
          {formatClipTime(selectedClip.start + selectedClip.duration)}{" "}
          <b>
            {cn().labels.duration} {formatClipTime(selectedClip.duration)}
          </b>
          {gesture?.snap !== undefined ? cn().labels.snapped : ""}
        </span>
      ) : null}
      {message ? (
        <span className="clip-node-message" role="status" title={message}>
          {message}
        </span>
      ) : null}
    </div>
  );
}
