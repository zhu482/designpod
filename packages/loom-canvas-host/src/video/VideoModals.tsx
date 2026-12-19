import { Download, Plus, X } from "lucide-react";
import React from "react";
import { isZhLocale } from "../locale-utils";
import type {
  LoomVideoExportFormat,
  LoomVideoExportOptions,
  LoomVideoExportQuality,
} from "./types";

export interface ExportVideoModalProps {
  locale?: string | undefined;
  defaultWidth: number;
  defaultHeight: number;
  defaultFps: 24 | 30 | 60;
  busy: boolean;
  progress: number;
  error: string | null;
  onClose: () => void;
  onCancelJob: () => void;
  onStartExport: (mode: "canvas" | "download", options: LoomVideoExportOptions) => void;
}

export function ExportVideoModal(props: ExportVideoModalProps) {
  const isZh = isZhLocale(props.locale);
  const [format, setFormat] = React.useState<LoomVideoExportFormat>("mp4");
  const [quality, setQuality] = React.useState<LoomVideoExportQuality>("high");
  const [fps, setFps] = React.useState<24 | 30 | 60>(props.defaultFps);
  const [resScale, setResScale] = React.useState<1 | 0.75 | 1.333>(1);
  const [includeAudio, setIncludeAudio] = React.useState(true);

  const rawScaledW = props.defaultWidth * resScale;
  const rawScaledH = props.defaultHeight * resScale;
  const maxDim = Math.max(rawScaledW, rawScaledH);
  const capRatio = maxDim > 3840 ? 3840 / maxDim : 1;
  const exportWidth = Math.max(2, Math.min(3840, Math.round((rawScaledW * capRatio) / 2) * 2));
  const exportHeight = Math.max(2, Math.min(3840, Math.round((rawScaledH * capRatio) / 2) * 2));

  const buildOptions = (): LoomVideoExportOptions => ({
    format,
    quality,
    fps,
    width: exportWidth,
    height: exportHeight,
    includeAudio,
  });

  return (
    <div
      className="loom-vs-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "导出视频" : "Export Video"}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && !props.busy) props.onClose();
      }}
      onKeyDown={(ev) => {
        if (ev.key === "Escape" && !props.busy) props.onClose();
      }}
    >
      <div className="loom-vs-modal">
        <div className="loom-vs-modal-head">
          <h3 className="loom-vs-modal-title">{isZh ? "导出成片" : "Export Video"}</h3>
          <button
            type="button"
            className="loom-vs-icon-btn"
            aria-label={isZh ? "关闭" : "Close"}
            disabled={props.busy}
            onClick={props.onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="loom-vs-field-row">
          <div className="loom-vs-field-head">
            <span>{isZh ? "输出格式" : "Format"}</span>
          </div>
          <div className="loom-vs-grid-3">
            {(
              [
                ["mp4", "MP4 (H.264)"],
                ["webm", "WebM (VP9)"],
                ["png", isZh ? "当前帧 PNG" : "Frame PNG"],
              ] as const
            ).map(([fmt, label]) => (
              <button
                key={fmt}
                type="button"
                className={`loom-vs-chip${format === fmt ? " is-active" : ""}`}
                disabled={props.busy}
                onClick={() => setFormat(fmt)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {format !== "png" ? (
          <>
            <div className="loom-vs-field-row">
              <div className="loom-vs-field-head">
                <span>{isZh ? "画质" : "Quality"}</span>
              </div>
              <div className="loom-vs-grid-4">
                {(
                  [
                    ["low", isZh ? "轻量" : "Low"],
                    ["medium", isZh ? "均衡" : "Medium"],
                    ["high", isZh ? "高清" : "High"],
                    ["ultra", isZh ? "极高" : "Ultra"],
                  ] as const
                ).map(([q, label]) => (
                  <button
                    key={q}
                    type="button"
                    className={`loom-vs-chip${quality === q ? " is-active" : ""}`}
                    disabled={props.busy}
                    onClick={() => setQuality(q)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="loom-vs-field-row">
              <div className="loom-vs-field-head">
                <span>{isZh ? "帧率" : "Frame Rate"}</span>
              </div>
              <div className="loom-vs-grid-3">
                {([24, 30, 60] as const).map((val) => (
                  <button
                    key={val}
                    type="button"
                    className={`loom-vs-chip${fps === val ? " is-active" : ""}`}
                    disabled={props.busy}
                    onClick={() => setFps(val)}
                  >
                    {val} fps
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : null}

        <div className="loom-vs-field-row">
          <div className="loom-vs-field-head">
            <span>{isZh ? "输出分辨率" : "Resolution"}</span>
            <span className="loom-vs-field-val">
              {exportWidth} × {exportHeight}
            </span>
          </div>
          <div className="loom-vs-grid-3">
            {(
              [
                [0.75, "75%"],
                [1, isZh ? "原尺寸" : "100%"],
                [1.333, "1.33×"],
              ] as const
            ).map(([scaleVal, label]) => (
              <button
                key={scaleVal}
                type="button"
                className={`loom-vs-chip${resScale === scaleVal ? " is-active" : ""}`}
                disabled={props.busy}
                onClick={() => setResScale(scaleVal)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {format !== "png" ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12.5, color: "var(--vs-ink-soft)" }}>
              {isZh ? "导出包含音轨" : "Include Audio"}
            </span>
            <button
              type="button"
              className={`loom-vs-chip${includeAudio ? " is-active" : ""}`}
              disabled={props.busy}
              onClick={() => setIncludeAudio((v) => !v)}
            >
              {includeAudio ? (isZh ? "包含" : "Yes") : isZh ? "静音" : "No"}
            </button>
          </div>
        ) : null}

        {props.busy ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <span>{isZh ? "正在本地合成导出…" : "Rendering video…"}</span>
              <span className="loom-vs-field-val">{Math.round(props.progress * 100)}%</span>
            </div>
            <div
              style={{
                height: 6,
                borderRadius: 9999,
                background: "var(--vs-hairline)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${Math.max(4, Math.round(props.progress * 100))}%`,
                  height: "100%",
                  background: "var(--vs-primary)",
                  transition: "width 180ms ease-out",
                }}
              />
            </div>
          </div>
        ) : null}

        {props.error ? (
          <p style={{ margin: 0, fontSize: 12, color: "#dc2626" }}>{props.error}</p>
        ) : null}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          {props.busy ? (
            <button type="button" className="loom-vs-btn-secondary" onClick={props.onCancelJob}>
              {isZh ? "取消导出" : "Cancel Export"}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="loom-vs-btn-secondary"
                onClick={() => props.onStartExport("download", buildOptions())}
              >
                <Download size={13} />
                <span>{isZh ? "下载到本地" : "Download"}</span>
              </button>
              <button
                type="button"
                className="loom-vs-btn-primary"
                onClick={() => props.onStartExport("canvas", buildOptions())}
              >
                <Plus size={13} />
                <span>{isZh ? "存回画布" : "Save to Canvas"}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function ShortcutsVideoModal({
  locale,
  onClose,
}: {
  locale?: string | undefined;
  onClose: () => void;
}) {
  const isZh = isZhLocale(locale);
  const items: ReadonlyArray<readonly [string, string]> = [
    ["Space", isZh ? "播放 / 暂停" : "Play / Pause"],
    ["S", isZh ? "在播放头处分割选中片段" : "Split clip at playhead"],
    ["Cmd / Ctrl + Z", isZh ? "撤销" : "Undo"],
    ["Cmd / Ctrl + Shift + Z", isZh ? "重做" : "Redo"],
    ["Cmd / Ctrl + D", isZh ? "复制选中片段" : "Duplicate clip"],
    ["Delete / Backspace", isZh ? "删除选中片段" : "Delete clip"],
    ["← / →", isZh ? "逐帧后退 / 前进" : "Step 1 frame"],
    ["Shift + ← / →", isZh ? "快退 / 快进 1 秒" : "Jump 1 second"],
    ["Home / End", isZh ? "跳到开头 / 结尾" : "Jump start / end"],
    ["[ / ]", isZh ? "收起或展开左右面板" : "Toggle side panels"],
    ["Cmd / Ctrl + 滚轮", isZh ? "缩放时间轴" : "Zoom timeline"],
  ];

  return (
    <div
      className="loom-vs-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "快捷键" : "Keyboard Shortcuts"}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
      onKeyDown={(ev) => {
        if (ev.key === "Escape") onClose();
      }}
    >
      <div className="loom-vs-modal">
        <div className="loom-vs-modal-head">
          <h3 className="loom-vs-modal-title">{isZh ? "快捷键" : "Keyboard Shortcuts"}</h3>
          <button
            type="button"
            className="loom-vs-icon-btn"
            aria-label={isZh ? "关闭" : "Close"}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          {items.map(([key, label]) => (
            <div
              key={key}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 12.5,
              }}
            >
              <span style={{ color: "var(--vs-ink-soft)" }}>{label}</span>
              <kbd className="loom-vs-kbd">{key}</kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
