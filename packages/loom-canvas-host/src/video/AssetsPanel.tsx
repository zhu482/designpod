import {
  Captions,
  FileAudio,
  FileText,
  Film,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import React from "react";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { buildLoomFileUrl } from "../loom-file-url";
import { useMediaPosterThumb } from "./clip-visuals";
import { clearVideoDrag, hasFileDrag, startVideoDrag } from "./drag-state";
import { applyStyleToAllTextClips, parseSrtOrVtt } from "./engine";
import { formatTimecode } from "./playback-clock";
import type { LoomProjectMediaItem } from "./runtime";
import type {
  LoomVideoAssetsTab,
  LoomVideoClip,
  LoomVideoProject,
  LoomVideoTextStyle,
  TextStylePresetMeta,
} from "./types";
import { DEFAULT_TEXT_STYLE, TEXT_STYLE_PRESETS } from "./types";

export interface AssetsPanelProps {
  agentId: string;
  serverId?: string | undefined;
  locale?: string | undefined;
  activeTab: LoomVideoAssetsTab;
  captionClips: readonly LoomVideoClip[];
  selectedTextClip: LoomVideoClip | null;
  projectMedia: readonly LoomProjectMediaItem[];
  mediaLoading: boolean;
  onRefreshMedia: () => void;
  onUploadMedia: (files: FileList) => Promise<void>;
  onInsertMediaClip: (item: LoomProjectMediaItem) => void;
  onInsertTextPreset: (preset: TextStylePresetMeta) => void;
  onAddBlankCaption: () => void;
  onImportCaptions: (cues: Array<{ start: number; end: number; text: string }>) => void;
  onSelectAndSeekClip: (clipId: string, seekTime: number) => void;
  onUpdateClipText: (clipId: string, patch: Partial<LoomVideoTextStyle>) => void;
  onDeleteClip: (clipId: string) => void;
  onUpdateProject: (
    updater: (prev: LoomVideoProject) => LoomVideoProject,
    coalesceKey?: string,
  ) => void;
  onClose?: (() => void) | undefined;
}

const MediaCardThumb = React.memo(function MediaCardThumb({
  url,
  kind,
  name,
}: {
  url: string;
  kind: LoomProjectMediaItem["kind"];
  name: string;
}) {
  const poster = useMediaPosterThumb(kind === "audio" ? null : url, kind);
  if (kind === "audio") {
    return <FileAudio size={24} color="#4ade80" />;
  }
  if (poster) {
    return <img src={poster} alt={name} loading="lazy" decoding="async" draggable={false} />;
  }
  return <Film size={22} color="rgba(255,255,255,0.45)" aria-hidden="true" />;
});

export const AssetsPanel = React.memo(function AssetsPanel(props: AssetsPanelProps) {
  const isZh = isZhLocale(props.locale);
  const [search, setSearch] = React.useState("");
  const [kindFilter, setKindFilter] = React.useState<"all" | "video" | "image" | "audio">("all");
  const [fileDropActive, setFileDropActive] = React.useState(false);
  const fileDragDepthRef = React.useRef(0);
  const uploadInputRef = React.useRef<HTMLInputElement | null>(null);
  const captionInputRef = React.useRef<HTMLInputElement | null>(null);

  const filteredMedia = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return props.projectMedia.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.path.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [kindFilter, props.projectMedia, search]);

  const textClips = props.captionClips;

  const tabTitle =
    props.activeTab === "media"
      ? pickLocaleText(props.locale, "项目媒体", "Project Media")
      : props.activeTab === "text"
        ? pickLocaleText(props.locale, "文字预设", "Text Presets")
        : pickLocaleText(props.locale, "字幕与台词", "Captions");

  return (
    <aside
      className={`loom-vs-pane-left${fileDropActive ? " is-file-drop" : ""}`}
      aria-label={tabTitle}
      onDragEnter={(ev) => {
        if (!hasFileDrag(ev.dataTransfer)) return;
        ev.preventDefault();
        fileDragDepthRef.current += 1;
        setFileDropActive(true);
      }}
      onDragOver={(ev) => {
        if (!hasFileDrag(ev.dataTransfer)) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(ev) => {
        if (!hasFileDrag(ev.dataTransfer)) return;
        fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
        if (fileDragDepthRef.current === 0) setFileDropActive(false);
      }}
      onDrop={(ev) => {
        fileDragDepthRef.current = 0;
        setFileDropActive(false);
        if (!ev.dataTransfer.files || ev.dataTransfer.files.length === 0) return;
        ev.preventDefault();
        void props.onUploadMedia(ev.dataTransfer.files);
      }}
    >
      {fileDropActive ? (
        <div className="loom-vs-pane-drop-overlay" aria-hidden="true">
          <Upload size={18} strokeWidth={1.75} />
          <span>
            {props.activeTab === "captions"
              ? pickLocaleText(props.locale, "松开导入字幕或媒体", "Drop captions or media")
              : pickLocaleText(props.locale, "松开导入素材到项目", "Drop files to import")}
          </span>
        </div>
      ) : null}
      <div className="loom-vs-pane-head">
        <span className="loom-vs-pane-title">{tabTitle}</span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
          {props.activeTab === "media" ? (
            <>
              <button
                type="button"
                className="loom-vs-mini-icon-btn"
                title={pickLocaleText(props.locale, "上传本地素材", "Upload Media")}
                aria-label={pickLocaleText(props.locale, "上传本地素材", "Upload Media")}
                onClick={() => uploadInputRef.current?.click()}
              >
                <Upload size={13.5} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="loom-vs-mini-icon-btn"
                title={pickLocaleText(props.locale, "刷新素材库", "Refresh Media")}
                aria-label={pickLocaleText(props.locale, "刷新素材库", "Refresh Media")}
                onClick={props.onRefreshMedia}
              >
                <RefreshCw
                  size={13.5}
                  strokeWidth={1.75}
                  className={props.mediaLoading ? "loom-detail-btn-spin" : undefined}
                />
              </button>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                accept="video/*,image/*,audio/*"
                hidden
                onChange={(ev) => {
                  if (ev.target.files && ev.target.files.length > 0) {
                    void props.onUploadMedia(ev.target.files);
                  }
                  ev.currentTarget.value = "";
                }}
              />
            </>
          ) : null}
          {props.onClose ? (
            <button
              type="button"
              className="loom-vs-close-btn"
              title={isZh ? "收起面板 ([)" : "Close panel ([)"}
              aria-label={isZh ? "展开/收起素材栏" : "Toggle Assets"}
              onClick={props.onClose}
            >
              <X size={13.5} strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="loom-vs-scroll">
        {props.activeTab === "media" ? (
          <>
            <div className="loom-vs-search-row">
              <div style={{ position: "relative", flex: 1 }}>
                <Search
                  size={13}
                  style={{
                    position: "absolute",
                    left: 9,
                    top: "50%",
                    transform: "translateY(-50%)",
                    opacity: 0.45,
                    pointerEvents: "none",
                  }}
                />
                <input
                  type="text"
                  className="loom-vs-input"
                  style={{ paddingLeft: 28 }}
                  value={search}
                  onChange={(ev) => setSearch(ev.target.value)}
                  placeholder={pickLocaleText(
                    props.locale,
                    "搜索项目素材…",
                    "Search project media…",
                  )}
                />
              </div>
            </div>

            <div className="loom-vs-seg-track" style={{ marginBottom: 10 }}>
              {(
                [
                  ["all", isZh ? "全部" : "All"],
                  ["video", isZh ? "视频" : "Video"],
                  ["image", isZh ? "图片" : "Image"],
                  ["audio", isZh ? "音频" : "Audio"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`loom-vs-seg-btn${kindFilter === key ? " is-active" : ""}`}
                  onClick={() => setKindFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredMedia.length === 0 ? (
              <div className="loom-vs-empty-box">
                <span className="loom-vs-empty-icon" aria-hidden="true">
                  <Upload size={16} strokeWidth={1.75} />
                </span>
                <p style={{ margin: 0 }}>
                  {pickLocaleText(
                    props.locale,
                    "暂无匹配的媒体文件，可上传本地素材加入时间轴。",
                    "No matching media found. Upload files to add them to the timeline.",
                  )}
                </p>
                <button
                  type="button"
                  className="loom-vs-btn-secondary"
                  style={{ height: 30, marginTop: 2 }}
                  onClick={() => uploadInputRef.current?.click()}
                >
                  <Upload size={13} strokeWidth={1.75} />
                  <span>{pickLocaleText(props.locale, "上传素材", "Upload")}</span>
                </button>
              </div>
            ) : (
              <div className="loom-vs-media-grid">
                {filteredMedia.map((item) => {
                  const fileUrl = buildLoomFileUrl(props.agentId, item.path, props.serverId);
                  return (
                    <div key={item.path} className="loom-vs-media-card">
                      <button
                        type="button"
                        draggable
                        onDragStart={(ev) => startVideoDrag(ev, { type: "media", item })}
                        onDragEnd={clearVideoDrag}
                        style={{
                          display: "block",
                          width: "100%",
                          padding: 0,
                          border: 0,
                          background: "transparent",
                          textAlign: "left",
                          cursor: "inherit",
                        }}
                        title={`${item.name} (${pickLocaleText(props.locale, "点击添加，或拖到画布 / 时间轴", "Click or drag to canvas / timeline")})`}
                        onClick={() => props.onInsertMediaClip(item)}
                      >
                        <div className="loom-vs-media-thumb">
                          <MediaCardThumb url={fileUrl} kind={item.kind} name={item.name} />
                        </div>
                        <div className="loom-vs-media-meta">
                          <span
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 4,
                              minWidth: 0,
                            }}
                          >
                            {item.kind === "video" ? (
                              <Film size={11} style={{ flexShrink: 0 }} />
                            ) : item.kind === "image" ? (
                              <ImageIcon size={11} style={{ flexShrink: 0 }} />
                            ) : (
                              <FileAudio size={11} style={{ flexShrink: 0 }} />
                            )}
                            <span
                              style={{
                                minWidth: 0,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {item.name}
                            </span>
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        className="loom-vs-media-add"
                        style={{ bottom: 28 }}
                        aria-label={pickLocaleText(props.locale, "添加到时间轴", "Add to timeline")}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          props.onInsertMediaClip(item);
                        }}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : null}

        {props.activeTab === "text" ? (
          <div className="loom-vs-text-preset-grid">
            {TEXT_STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                draggable
                className="loom-vs-text-preset-card"
                title={pickLocaleText(
                  props.locale,
                  "点击添加，或直接拖到画面 / 时间轴",
                  "Click or drag to canvas / timeline",
                )}
                onDragStart={(ev) => startVideoDrag(ev, { type: "text-preset", preset })}
                onDragEnd={clearVideoDrag}
                onClick={() => props.onInsertTextPreset(preset)}
              >
                <div className="loom-vs-text-preset-stage">
                  <span
                    style={{
                      fontFamily: preset.style.fontFamily,
                      fontSize: 13,
                      fontWeight: preset.style.fontWeight,
                      color: preset.style.color,
                      letterSpacing: preset.style.letterSpacing * 0.4,
                      backgroundColor:
                        preset.style.backgroundOpacity > 0
                          ? preset.style.backgroundColor
                          : "transparent",
                      padding: preset.style.backgroundOpacity > 0 ? "2px 8px" : 0,
                      borderRadius: Math.min(8, preset.style.backgroundRadius),
                      textShadow: preset.style.shadowEnabled
                        ? "0 1px 4px rgba(0,0,0,0.65)"
                        : undefined,
                      WebkitTextStroke:
                        preset.style.strokeWidth > 0
                          ? `0.6px ${preset.style.strokeColor}`
                          : undefined,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      maxWidth: "100%",
                    }}
                  >
                    {isZh ? preset.previewTextZh : preset.previewTextEn}
                  </span>
                </div>
                <span className="loom-vs-text-preset-label">
                  {isZh ? preset.labelZh : preset.labelEn}
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {props.activeTab === "captions" ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
              <button
                type="button"
                className="loom-vs-btn-primary"
                style={{ width: "100%" }}
                onClick={props.onAddBlankCaption}
              >
                <Plus size={13.5} strokeWidth={2} />
                <span>{isZh ? "在播放头添加字幕" : "Add Caption at Playhead"}</span>
              </button>
              <button
                type="button"
                className="loom-vs-btn-secondary"
                style={{ width: "100%" }}
                onClick={() => captionInputRef.current?.click()}
              >
                <FileText size={13.5} strokeWidth={1.75} />
                <span>{isZh ? "导入 SRT/VTT" : "Import SRT/VTT"}</span>
              </button>
              <input
                ref={captionInputRef}
                type="file"
                accept=".srt,.vtt,text/vtt,text/plain"
                hidden
                onChange={async (ev) => {
                  const file = ev.target.files?.[0];
                  ev.currentTarget.value = "";
                  if (!file) return;
                  const text = await file.text();
                  const cues = parseSrtOrVtt(text);
                  if (cues.length > 0) props.onImportCaptions(cues);
                }}
              />
            </div>

            {props.selectedTextClip && textClips.length > 1 ? (
              <button
                type="button"
                className="loom-vs-btn-secondary"
                style={{ width: "100%", height: 28, marginBottom: 12, fontSize: 11.5 }}
                onClick={() => {
                  const template = props.selectedTextClip?.textStyle ?? DEFAULT_TEXT_STYLE;
                  const templateY = props.selectedTextClip?.transform.y ?? 34;
                  props.onUpdateProject((prev) =>
                    applyStyleToAllTextClips(prev, template, templateY),
                  );
                }}
              >
                <Sparkles size={12} strokeWidth={1.75} />
                <span>{isZh ? "将当前字幕样式套用到全部" : "Apply current style to all"}</span>
              </button>
            ) : null}

            {textClips.length === 0 ? (
              <div className="loom-vs-empty-box">
                <span className="loom-vs-empty-icon" aria-hidden="true">
                  <Captions size={16} strokeWidth={1.75} />
                </span>
                <p style={{ margin: 0 }}>
                  {isZh
                    ? "还没有字幕片段。在播放头位置添加，或直接导入 SRT / VTT 字幕文件。"
                    : "No captions yet. Add one at the playhead or import an SRT / VTT file."}
                </p>
              </div>
            ) : (
              textClips.map((clip) => (
                <div
                  key={clip.id}
                  className={`loom-vs-caption-row${props.selectedTextClip?.id === clip.id ? " is-selected" : ""}`}
                >
                  <div className="loom-vs-caption-head">
                    <button
                      type="button"
                      style={{
                        border: 0,
                        background: "transparent",
                        padding: 0,
                        font: "inherit",
                        color: "inherit",
                        cursor: "pointer",
                      }}
                      onClick={() => props.onSelectAndSeekClip(clip.id, clip.start + 0.05)}
                    >
                      {formatTimecode(clip.start)} - {formatTimecode(clip.start + clip.duration)}
                    </button>
                    <button
                      type="button"
                      className="loom-vs-icon-btn"
                      style={{ width: 22, height: 22 }}
                      aria-label={isZh ? "删除字幕" : "Delete caption"}
                      onClick={() => props.onDeleteClip(clip.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <input
                    type="text"
                    className="loom-vs-input"
                    value={clip.textStyle?.text ?? ""}
                    onFocus={() => props.onSelectAndSeekClip(clip.id, clip.start + 0.05)}
                    onChange={(ev) => props.onUpdateClipText(clip.id, { text: ev.target.value })}
                  />
                </div>
              ))
            )}
          </>
        ) : null}
      </div>
    </aside>
  );
});
