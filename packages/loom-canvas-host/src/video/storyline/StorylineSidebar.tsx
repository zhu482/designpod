import type {
  VideoProjectAsset,
  VideoProjectAssetKind,
  VideoStorylineProject,
} from "@designpod/canvas-contracts";
import {
  ArrowLeftRight,
  Box,
  Captions,
  ChevronRight,
  Film,
  Globe,
  Image,
  ImagePlus,
  Music,
  PenLine,
  Plus,
  Sparkles,
  User,
} from "lucide-react";
import React from "react";
import { buildLoomFileUrl } from "../../loom-file-url";

export type StorylineSidebarTab = "story" | "assets";

export interface StorylineSidebarProps {
  agentId: string;
  serverId?: string | undefined;
  isEn: boolean;
  tab: StorylineSidebarTab;
  project: VideoStorylineProject;
  selectedSegmentId: string | null;
  onSelectSegment: (segmentId: string) => void;
  onUpdateSegment: (
    segmentId: string,
    patch: { story?: string; subtitle?: string; nextFlow?: string },
  ) => void;
  onResizeSegment?: (segmentId: string, nextDurationSec: number) => void;
  onReorderSegment: (fromId: string, toId: string) => void;
  onAddSegment: () => void;
  onUpdateMusicBpm?: (bpm: number | undefined) => void;
}

function renderAssetIcon(kind: VideoProjectAssetKind): React.ReactNode {
  switch (kind) {
    case "character":
      return <User size={14} strokeWidth={1.75} aria-hidden="true" />;
    case "webpage":
      return <Globe size={14} strokeWidth={1.75} aria-hidden="true" />;
    case "model3d":
      return <Box size={14} strokeWidth={1.75} aria-hidden="true" />;
    case "audio":
      return <Music size={14} strokeWidth={1.75} aria-hidden="true" />;
    case "style":
      return <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />;
    default:
      return <Image size={14} strokeWidth={1.75} aria-hidden="true" />;
  }
}

function assetKindLabel(kind: VideoProjectAssetKind, isEn: boolean): string {
  switch (kind) {
    case "character":
      return isEn ? "Character" : "人物";
    case "scene":
      return isEn ? "Scene" : "场景";
    case "subject":
      return isEn ? "Subject" : "主体";
    case "style":
      return isEn ? "Style" : "风格";
    case "webpage":
      return isEn ? "Webpage" : "网页";
    case "model3d":
      return isEn ? "3D Model" : "三维";
    case "audio":
      return isEn ? "Audio" : "音乐";
  }
}

export const StorylineSidebar = React.memo(function StorylineSidebar(props: StorylineSidebarProps) {
  const { isEn, tab, project, selectedSegmentId } = props;
  const dragIdRef = React.useRef<string | null>(null);
  const [dragOverId, setDragOverId] = React.useState<string | null>(null);
  const [editingDurId, setEditingDurId] = React.useState<string | null>(null);
  const [durDraft, setDurDraft] = React.useState("");

  const commitDuration = React.useCallback(
    (segmentId: string) => {
      const parsed = Number.parseFloat(durDraft);
      setEditingDurId(null);
      if (Number.isFinite(parsed) && parsed >= 0.4 && parsed <= 60) {
        props.onResizeSegment?.(segmentId, Math.round(parsed * 10) / 10);
      }
    },
    [durDraft, props],
  );

  if (tab === "assets") {
    const assets: VideoProjectAsset[] = project.assets;
    return (
      <div className="loom-sl-sidebar">
        <div className="loom-sl-scroll">
          {project.music ? (
            <div className="loom-sl-asset-card">
              <span className="loom-sl-asset-icon">{renderAssetIcon("audio")}</span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="loom-sl-asset-name">{project.music.name}</div>
                <div className="loom-sl-asset-meta">
                  {project.music.bpm
                    ? `${project.music.bpm} BPM`
                    : isEn
                      ? "Music track"
                      : "配乐主轴"}
                </div>
              </div>
              {props.onUpdateMusicBpm ? (
                <input
                  type="number"
                  min={40}
                  max={240}
                  step={1}
                  aria-label="BPM"
                  value={project.music.bpm ?? ""}
                  placeholder="BPM"
                  onChange={(ev) => {
                    const n = Number(ev.target.value);
                    props.onUpdateMusicBpm?.(
                      Number.isFinite(n) && n >= 40 && n <= 240 ? Math.round(n) : undefined,
                    );
                  }}
                  style={{
                    width: 54,
                    height: 24,
                    borderRadius: 6,
                    border: "1px solid var(--vs-line)",
                    background: "var(--vs-surface)",
                    color: "var(--vs-ink)",
                    fontSize: 11,
                    textAlign: "center",
                  }}
                />
              ) : null}
            </div>
          ) : null}

          {assets.map((asset) => (
            <div
              key={asset.id}
              className="loom-sl-asset-card"
              title={asset.description || undefined}
            >
              <span className="loom-sl-asset-icon">{renderAssetIcon(asset.kind)}</span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="loom-sl-asset-name">{asset.name}</div>
                <div className="loom-sl-asset-meta">{assetKindLabel(asset.kind, isEn)}</div>
              </div>
            </div>
          ))}

          {assets.length === 0 && !project.music ? (
            <div
              style={{
                padding: "28px 12px",
                textAlign: "center",
                fontSize: 12,
                color: "var(--vs-ink-faint)",
              }}
            >
              {isEn ? "No linked assets yet" : "暂未连入画布素材"}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="loom-sl-sidebar">
      <div
        className="loom-sl-scroll"
        role="listbox"
        aria-label={isEn ? "Storyline beats" : "故事线列表"}
      >
        {project.segments.map((seg, idx) => {
          const active = seg.id === selectedSegmentId;
          const isGap = seg.state === "gap";
          const isVideo = seg.state === "video";
          const hasNext = idx + 1 < project.segments.length;
          const thumbUrl = seg.stillPath
            ? buildLoomFileUrl(props.agentId, seg.stillPath, props.serverId)
            : null;
          return (
            <div
              key={seg.id}
              role="option"
              aria-selected={active}
              tabIndex={0}
              draggable={!isGap}
              onDragStart={(ev) => {
                const target = ev.target as HTMLElement | null;
                if (target?.closest("textarea, input, button")) {
                  ev.preventDefault();
                  return;
                }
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
                if (ev.target !== ev.currentTarget) return;
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  props.onSelectSegment(seg.id);
                }
              }}
              className={`loom-sl-row${active ? " is-active" : ""}${isGap ? " is-gap" : ""}${dragOverId === seg.id ? " is-drag-over" : ""}`}
            >
              <div className="loom-sl-row-head">
                <span className="loom-sl-row-head-left">
                  <span
                    className={`loom-sl-thumb${!thumbUrl ? " is-empty" : ""}${isGap ? " is-gap" : ""}`}
                    aria-hidden="true"
                  >
                    {thumbUrl ? (
                      <img src={thumbUrl} alt="" draggable={false} />
                    ) : isVideo ? (
                      <Film size={13} strokeWidth={1.75} />
                    ) : isGap ? null : (
                      <ImagePlus size={13} strokeWidth={1.7} />
                    )}
                  </span>
                  <span className={`loom-sl-code${active ? " is-active" : ""}`}>{seg.code}</span>
                  <span className={`loom-sl-kind-pill${active ? " is-active" : ""}`}>
                    {isGap
                      ? isEn
                        ? "Gap"
                        : "空档"
                      : isVideo
                        ? isEn
                          ? "Video"
                          : "视频"
                        : isEn
                          ? "Still"
                          : "静帧"}
                  </span>
                </span>

                {active && !isGap && props.onResizeSegment ? (
                  editingDurId === seg.id ? (
                    <input
                      type="number"
                      min={0.4}
                      max={60}
                      step={0.1}
                      aria-label={isEn ? "Duration seconds" : "镜头时长（秒）"}
                      className="loom-sl-dur-input"
                      value={durDraft}
                      ref={(el) => {
                        if (el) el.focus();
                      }}
                      onClick={(ev) => ev.stopPropagation()}
                      onChange={(ev) => setDurDraft(ev.target.value)}
                      onBlur={() => commitDuration(seg.id)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") {
                          ev.preventDefault();
                          commitDuration(seg.id);
                        } else if (ev.key === "Escape") {
                          ev.preventDefault();
                          setEditingDurId(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="loom-sl-dur-pill"
                      title={isEn ? "Click to edit duration" : "点击修改时长"}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setDurDraft(seg.durationSec.toFixed(1));
                        setEditingDurId(seg.id);
                      }}
                    >
                      {`${seg.durationSec.toFixed(1)}s`}
                    </button>
                  )
                ) : (
                  <span className="loom-sl-dur-right">
                    <span className="loom-sl-dur">{`${seg.durationSec.toFixed(1)}s`}</span>
                    {!active ? (
                      <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" />
                    ) : null}
                  </span>
                )}
              </div>

              {active && !isGap ? (
                <div className="loom-sl-editor-body">
                  <div className="loom-sl-field-section">
                    <div className="loom-sl-field-label">
                      <PenLine size={12} strokeWidth={1.8} aria-hidden="true" />
                      <span>{isEn ? "Scene Story" : "画面故事"}</span>
                    </div>
                    <textarea
                      rows={3}
                      className="loom-sl-textarea-box"
                      aria-label={isEn ? "Segment story" : "画面故事"}
                      placeholder={
                        isEn
                          ? "Click to describe what happens in this shot…"
                          : "点击输入这一镜想讲的故事…"
                      }
                      value={seg.story}
                      onClick={(ev) => ev.stopPropagation()}
                      onChange={(ev) => props.onUpdateSegment(seg.id, { story: ev.target.value })}
                    />
                  </div>

                  <div className="loom-sl-input-pill">
                    <Captions size={13.5} strokeWidth={1.75} aria-hidden="true" />
                    <input
                      type="text"
                      className="loom-sl-inline-input"
                      aria-label={isEn ? "Subtitle" : "旁白字幕"}
                      placeholder={isEn ? "Add voiceover or subtitle…" : "添加旁白或字幕…"}
                      value={seg.subtitle}
                      onClick={(ev) => ev.stopPropagation()}
                      onChange={(ev) =>
                        props.onUpdateSegment(seg.id, { subtitle: ev.target.value })
                      }
                    />
                  </div>

                  {hasNext ? (
                    <div className="loom-sl-input-pill">
                      <ArrowLeftRight size={13} strokeWidth={1.75} aria-hidden="true" />
                      <input
                        type="text"
                        className="loom-sl-inline-input"
                        aria-label={isEn ? "Transition to next" : "到下一镜的过渡"}
                        placeholder={isEn ? "Set transition to next shot…" : "设置到下一镜的过渡…"}
                        value={seg.nextFlow}
                        onClick={(ev) => ev.stopPropagation()}
                        onChange={(ev) =>
                          props.onUpdateSegment(seg.id, { nextFlow: ev.target.value })
                        }
                      />
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="loom-sl-summary-foot">
                  <div className="loom-sl-summary-copy">
                    <p className="loom-sl-prose">
                      {seg.story ||
                        (isGap
                          ? isEn
                            ? "Deleted gap. Ready to fill"
                            : "已删空档，待补齐"
                          : isEn
                            ? "Click to edit this shot & story"
                            : "点击编辑本镜画面与故事")}
                    </p>
                    {!isGap && seg.subtitle.trim() ? (
                      <div className="loom-sl-prose-sub">{`“${seg.subtitle.trim()}”`}</div>
                    ) : null}
                  </div>
                  {!isGap ? (
                    <button
                      type="button"
                      className="loom-sl-edit-chip"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        props.onSelectSegment(seg.id);
                      }}
                    >
                      {isEn ? "Edit" : "编辑"}
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}

        <button type="button" className="loom-sl-add-btn" onClick={props.onAddSegment}>
          <Plus size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{isEn ? "Add beat" : "加一幕"}</span>
        </button>
      </div>
    </div>
  );
});
