import { Button } from "@designpod/canvas-components";
import { Eye, Maximize2, Play } from "lucide-react";
import type React from "react";
import { vn } from "../../locales/video-node";
import { Icon } from "../../ui/Icon";
import type { BasicCanvasNodeData, CanvasVideoResult } from "../BasicCanvasNode";
import { CanvasSendToChatButton } from "../BasicCanvasNode";
import { CanvasCardMoreMenu } from "../CanvasCardMoreMenu";
import { CanvasExportButton } from "../CanvasExportButton";
import { CanvasFailedState } from "../CanvasFailedState";
import { CanvasEmptyCardSurface } from "../CanvasNodeStarter";
import { CanvasOutputFrame, CanvasOutputStatus } from "../CanvasOutputNode";
import { CanvasSaveAssetButton } from "../CanvasSaveAssetButton";

export interface VideoOutputPreviewProps {
  item: BasicCanvasNodeData["node"];
  selected?: boolean;
  busy: boolean;
  submitting: boolean;
  isZh: boolean;
  activeResult: CanvasVideoResult | undefined;
  videoFailed: boolean;
  videoError: string;
  taskError?: string;
  videoCanRun: boolean;
  showPlayer: boolean;
  mediaSrc: string;
  poster?: { src: string; image: string };
  videoRef: React.RefObject<HTMLVideoElement | null>;
  suppressMediaClickRef: React.MutableRefObject<boolean>;
  onOpenDetail: () => void;
  onDownload: () => void;
  onOpenPreview: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onRetry: () => void;
  onPlaybackChange: (playing: boolean) => void;
  onVideoClick: (event: React.MouseEvent<HTMLDivElement>) => void;
  onVideoPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onVideoPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onFinishVideoPointer: (event: React.PointerEvent<HTMLDivElement>) => void;
}

export function VideoOutputPreview({
  item,
  selected,
  busy,
  submitting,
  isZh,
  activeResult,
  videoFailed,
  videoError,
  taskError,
  videoCanRun,
  showPlayer,
  mediaSrc,
  poster,
  videoRef,
  suppressMediaClickRef,
  onOpenDetail,
  onDownload,
  onOpenPreview,
  onDuplicate,
  onRemove,
  onRetry,
  onPlaybackChange,
  onVideoClick,
  onVideoPointerDown,
  onVideoPointerMove,
  onFinishVideoPointer,
}: VideoOutputPreviewProps) {
  return (
    <>
      {selected && activeResult && !busy && !submitting && (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label={vn().ui.openDetail}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={vn().ui.openDetail}
            aria-label={vn().ui.openDetail}
            onClick={(event) => {
              event.stopPropagation();
              onOpenDetail();
            }}
          >
            <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{vn().ui.openDetail}</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={item} />
          <CanvasSaveAssetButton nodeId={item.id} />
          <CanvasExportButton
            testId="video-card-export-btn"
            tooltip={vn().ui.downloadVideo}
            ariaLabel={vn().ui.downloadVideo}
            onDownload={onDownload}
          />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            extraItems={[
              {
                id: "preview-video",
                label: vn().labels.enlargePreview,
                icon: <Eye size={14} strokeWidth={1.75} aria-hidden="true" />,
                onSelect: onOpenPreview,
              },
            ]}
            onDuplicate={onDuplicate}
            onRemove={onRemove}
          />
        </div>
      )}
      <CanvasOutputFrame
        state={
          busy || submitting
            ? "generating"
            : videoFailed
              ? "failed"
              : activeResult
                ? "preview"
                : "empty"
        }
        hasContent={Boolean(activeResult)}
      >
        {(busy || submitting) && !activeResult ? (
          <CanvasOutputStatus />
        ) : activeResult ? (
          <>
            {showPlayer ? (
              <video
                ref={videoRef}
                className="video-node-media nopan"
                controls
                controlsList="nodownload"
                playsInline
                preload="metadata"
                poster={poster?.src === mediaSrc ? poster.image : undefined}
                src={mediaSrc}
                onPlay={() => onPlaybackChange(true)}
                onPause={() => onPlaybackChange(false)}
                onEnded={() => onPlaybackChange(false)}
                aria-label={vn().labels.generatedVideo}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
              />
            ) : poster?.src === mediaSrc ? (
              <>
                <img
                  className="video-node-media"
                  src={poster.image}
                  alt={vn().labels.videoPreview}
                  decoding="async"
                  draggable={false}
                />
                <span className="video-node-poster-play" aria-hidden="true">
                  <Play size={16} fill="currentColor" strokeWidth={1.75} />
                </span>
              </>
            ) : (
              <div className="canvas-static-preview">
                <Icon name="video" size={48} />
              </div>
            )}
            <div
              className="video-node-interaction-layer node-drag-surface nopan"
              role="button"
              tabIndex={0}
              aria-label={vn().ui.playOrScrub}
              onClick={onVideoClick}
              onClickCapture={(event) => {
                if (!suppressMediaClickRef.current) return;
                event.preventDefault();
                event.stopPropagation();
              }}
              onPointerDown={onVideoPointerDown}
              onPointerMove={onVideoPointerMove}
              onPointerUp={onFinishVideoPointer}
              onPointerCancel={onFinishVideoPointer}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                const video = videoRef.current;
                if (!video) return;
                if (video.paused) {
                  void (async () => {
                    try {
                      await video.play();
                    } catch {
                      // Browser autoplay/gesture policy rejected playback.
                    }
                  })();
                } else {
                  video.pause();
                }
              }}
              onWheel={(event) => event.stopPropagation()}
            />
          </>
        ) : videoFailed ? (
          <CanvasFailedState
            kind="video"
            error={videoError || taskError}
            onRetry={videoCanRun ? onRetry : undefined}
          />
        ) : (
          <CanvasEmptyCardSurface
            icon={<Icon name="video" size={22} strokeWidth={1.75} />}
            hint={isZh ? "拖入视频，或点击输入提示词生成" : "Drop a video or enter a prompt below"}
            ariaLabel={vn().ui.previewArea}
          />
        )}

        {activeResult && videoFailed ? (
          <CanvasFailedState
            compact
            kind="video"
            error={videoError || taskError}
            onRetry={videoCanRun ? onRetry : undefined}
          />
        ) : null}
      </CanvasOutputFrame>
    </>
  );
}
