"use client";

import { formatCleanModelLabel } from "@designpod/canvas-components";
import { ChevronLeft, ChevronRight, Music2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import React from "react";
import type { BasicCanvasNodeData, CanvasAudioResult } from "../BasicCanvasNode";
import { CanvasSendToChatButton } from "../BasicCanvasNode";
import { CanvasCardMoreMenu } from "../CanvasCardMoreMenu";
import { CanvasExportButton } from "../CanvasExportButton";
import { CanvasFailedState } from "../CanvasFailedState";
import { CanvasEmptyCardSurface } from "../CanvasNodeStarter";
import { CanvasOutputFrame, CanvasOutputStatus } from "../CanvasOutputNode";
import { CanvasSaveAssetButton } from "../CanvasSaveAssetButton";
import styles from "./AudioCanvasNode.module.css";
import { computeWaveformBars, formatClockTime } from "./audio-node-helpers";

export interface AudioOutputPreviewProps {
  item: BasicCanvasNodeData["node"];
  selected?: boolean;
  busy: boolean;
  submitting: boolean;
  isZh: boolean;
  statusText: string;
  results: readonly CanvasAudioResult[];
  activeResultIndex: number;
  activeResult: CanvasAudioResult | undefined;
  audioFailed: boolean;
  errorText: string;
  canRun: boolean;
  mediaSrc: string;
  onStepVersion: (delta: -1 | 1) => void;
  onDownload: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onRetry: () => void;
}

export function AudioOutputPreview({
  item,
  selected,
  busy,
  submitting,
  isZh,
  statusText,
  results,
  activeResultIndex,
  activeResult,
  audioFailed,
  errorText,
  canRun,
  mediaSrc,
  onStepVersion,
  onDownload,
  onDuplicate,
  onRemove,
  onRetry,
}: AudioOutputPreviewProps) {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [muted, setMuted] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);

  React.useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [mediaSrc]);

  const bars = React.useMemo(
    () => computeWaveformBars(activeResult?.id ?? activeResult?.path ?? item.id, 28),
    [activeResult?.id, activeResult?.path, item.id],
  );

  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
  const extLabel =
    activeResult?.path.split(".").pop()?.toUpperCase() ||
    activeResult?.mime?.split("/").pop()?.toUpperCase() ||
    item.sourceMime?.split("/").pop()?.toUpperCase() ||
    "MP3";
  const modelLabel = activeResult?.model ? formatCleanModelLabel(activeResult.model) : "";
  const effectiveDuration =
    duration > 0 ? duration : typeof activeResult?.length === "number" ? activeResult.length : 0;
  const subtitleText = [modelLabel, effectiveDuration > 0 ? formatClockTime(effectiveDuration) : ""]
    .filter(Boolean)
    .join(" · ");
  const trackTitle = item.title?.trim() || (isZh ? "音频" : "Audio");
  const captionText =
    activeResult?.prompt?.trim() ||
    item.text?.trim() ||
    (isZh ? "点击卡片继续调整或重新生成" : "Select card to refine or regenerate");

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !mediaSrc) return;
    if (el.paused) {
      void el.play().catch(() => {
        setPlaying(false);
      });
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = !muted;
    setMuted(!muted);
  };

  const seekByClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    const el = audioRef.current;
    if (!el || !mediaSrc || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    el.currentTime = ratio * el.duration;
    setCurrentTime(el.currentTime);
  };

  return (
    <>
      {selected && activeResult && !busy && !submitting && (
        <fieldset
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan border-0 m-0"
          aria-label={isZh ? "音频操作" : "Audio actions"}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <CanvasSendToChatButton node={item} />
          <CanvasSaveAssetButton nodeId={item.id} />
          <CanvasExportButton
            testId="audio-card-export-btn"
            tooltip={isZh ? "下载音频" : "Download audio"}
            ariaLabel={isZh ? "下载音频" : "Download audio"}
            onDownload={onDownload}
          />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu onDuplicate={onDuplicate} onRemove={onRemove} />
        </fieldset>
      )}

      <CanvasOutputFrame
        state={
          busy || submitting
            ? "generating"
            : audioFailed
              ? "failed"
              : activeResult
                ? "preview"
                : "empty"
        }
        hasContent={Boolean(activeResult)}
        generatingLabel={statusText}
      >
        {(busy || submitting) && !activeResult ? (
          <CanvasOutputStatus detail={statusText} />
        ) : activeResult ? (
          <div className={styles.playerRoot}>
            <audio
              ref={audioRef}
              className={styles.hiddenAudio}
              src={mediaSrc}
              preload="metadata"
              muted={muted}
              onLoadedMetadata={(event) => {
                const nextDur = event.currentTarget.duration;
                if (Number.isFinite(nextDur) && nextDur > 0) setDuration(nextDur);
              }}
              onTimeUpdate={(event) => {
                setCurrentTime(event.currentTarget.currentTime);
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false);
                setCurrentTime(0);
              }}
            />

            <header className={styles.playerHeader}>
              <div className={styles.headerMain}>
                <div className={styles.trackBadge} aria-hidden="true">
                  <Music2 size={16} strokeWidth={1.75} />
                </div>
                <div className={styles.trackMeta}>
                  <h3 className={styles.trackTitle} title={trackTitle}>
                    {trackTitle}
                  </h3>
                  {subtitleText ? (
                    <span className={styles.trackSub} title={activeResult.model || subtitleText}>
                      {subtitleText}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className={styles.headerRight}>
                {results.length > 1 ? (
                  <div
                    className={`${styles.versionNav} nodrag nopan`}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className={styles.versionBtn}
                      aria-label={isZh ? "上一版本" : "Previous version"}
                      onClick={(event) => {
                        event.stopPropagation();
                        onStepVersion(-1);
                      }}
                    >
                      <ChevronLeft size={12} aria-hidden="true" />
                    </button>
                    <span className={styles.versionLabel} data-testid="audio-version-indicator">
                      {activeResultIndex + 1}/{results.length}
                    </span>
                    <button
                      type="button"
                      className={styles.versionBtn}
                      aria-label={isZh ? "下一版本" : "Next version"}
                      onClick={(event) => {
                        event.stopPropagation();
                        onStepVersion(1);
                      }}
                    >
                      <ChevronRight size={12} aria-hidden="true" />
                    </button>
                  </div>
                ) : null}
                <span className={styles.formatPill} data-testid="audio-format-pill">
                  {extLabel}
                </span>
              </div>
            </header>

            <div
              className={`${styles.playerWell} nodrag nopan`}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className={styles.wellControls}>
                <button
                  type="button"
                  className={styles.playBtn}
                  disabled={!mediaSrc}
                  data-testid="audio-play-btn"
                  aria-label={playing ? (isZh ? "暂停" : "Pause") : isZh ? "播放" : "Play"}
                  onClick={(event) => {
                    event.stopPropagation();
                    togglePlay();
                  }}
                >
                  {playing ? (
                    <Pause size={16} fill="currentColor" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Play
                      size={16}
                      fill="currentColor"
                      strokeWidth={1.75}
                      className={styles.playIconShift}
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  className={styles.waveBars}
                  data-testid="audio-waveform-scrubber"
                  aria-label={isZh ? "跳转播放进度" : "Seek playback position"}
                  onClick={(event) => {
                    event.stopPropagation();
                    seekByClick(event);
                  }}
                >
                  {bars.map((height, index) => {
                    const threshold = index / Math.max(1, bars.length - 1);
                    const isActive = progress > 0 && threshold <= progress;
                    return (
                      <span
                        key={index}
                        className={`${styles.waveBar} ${isActive ? styles.waveBarActive : styles.waveBarIdle}`}
                        style={{ height: `${Math.round(height * 100)}%` }}
                      />
                    );
                  })}
                </button>

                <button
                  type="button"
                  className={styles.muteBtn}
                  data-testid="audio-mute-btn"
                  aria-label={muted ? (isZh ? "取消静音" : "Unmute") : isZh ? "静音" : "Mute"}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleMute();
                  }}
                >
                  {muted ? (
                    <VolumeX size={16} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Volume2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              </div>

              <div className={styles.timeRow}>
                <span>{formatClockTime(currentTime)}</span>
                <span>{effectiveDuration > 0 ? formatClockTime(effectiveDuration) : "--:--"}</span>
              </div>
            </div>

            <footer className={styles.footerCaption}>
              <span className={styles.promptSnippet}>{captionText}</span>
            </footer>
          </div>
        ) : audioFailed ? (
          <CanvasFailedState
            kind="generic"
            error={errorText}
            onRetry={canRun ? onRetry : undefined}
          />
        ) : (
          <CanvasEmptyCardSurface
            icon={<Music2 size={22} strokeWidth={1.75} />}
            hint={isZh ? "点击输入描述，生成音频" : "Enter a prompt below to generate audio"}
            ariaLabel={isZh ? "音频预览区" : "Audio preview area"}
          />
        )}

        {activeResult && audioFailed ? (
          <CanvasFailedState
            compact
            kind="generic"
            error={errorText}
            onRetry={canRun ? onRetry : undefined}
          />
        ) : null}
      </CanvasOutputFrame>
    </>
  );
}
