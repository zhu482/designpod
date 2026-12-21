import type {
  VideoProjectAsset,
  VideoProjectAssetKind,
  VideoStorylineProject,
} from "@designpod/canvas-contracts";
import { Box, Globe, Image, Music, Plus, Sparkles, User } from "lucide-react";
import React from "react";

export type StorylineSidebarTab = "story" | "assets";

export interface StorylineSidebarProps {
  isEn: boolean;
  tab: StorylineSidebarTab;
  project: VideoStorylineProject;
  selectedSegmentId: string | null;
  onSelectSegment: (segmentId: string) => void;
  onUpdateSegment: (
    segmentId: string,
    patch: { story?: string; subtitle?: string; nextFlow?: string },
  ) => void;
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
                  <span className="loom-sl-code">{seg.code}</span>
                  <span className={`loom-sl-pill${isVideo ? " is-video" : ""}`}>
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
                <span className="loom-sl-dur">{`${seg.durationSec.toFixed(1)}s`}</span>
              </div>

              {active && !isGap ? (
                <>
                  <textarea
                    rows={3}
                    className="loom-sl-textarea"
                    aria-label={isEn ? "Segment story" : "本镜故事"}
                    placeholder={
                      isEn ? "Describe what happens in this shot…" : "写下这一镜想讲的故事…"
                    }
                    value={seg.story}
                    onClick={(ev) => ev.stopPropagation()}
                    onChange={(ev) => props.onUpdateSegment(seg.id, { story: ev.target.value })}
                  />
                  <div className="loom-sl-inline-field">
                    <span>“</span>
                    <input
                      type="text"
                      className="loom-sl-inline-input"
                      aria-label={isEn ? "Subtitle" : "旁白字幕"}
                      placeholder={isEn ? "Subtitle or voiceover…" : "旁白或字幕…"}
                      value={seg.subtitle}
                      onClick={(ev) => ev.stopPropagation()}
                      onChange={(ev) =>
                        props.onUpdateSegment(seg.id, { subtitle: ev.target.value })
                      }
                    />
                    <span>”</span>
                  </div>
                  {hasNext ? (
                    <div className="loom-sl-inline-field">
                      <span>↳</span>
                      <input
                        type="text"
                        className="loom-sl-inline-input"
                        aria-label={isEn ? "Transition to next" : "到下一镜的转变"}
                        placeholder={isEn ? "How it flows into next shot…" : "到下一镜怎么过渡…"}
                        value={seg.nextFlow}
                        onClick={(ev) => ev.stopPropagation()}
                        onChange={(ev) =>
                          props.onUpdateSegment(seg.id, { nextFlow: ev.target.value })
                        }
                      />
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="loom-sl-prose">
                  {seg.story ||
                    (isGap
                      ? isEn
                        ? "Deleted gap. Ready to fill"
                        : "已删空档，待补齐"
                      : isEn
                        ? "Click to write this shot's story…"
                        : "点击编辑本镜故事…")}
                </p>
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
