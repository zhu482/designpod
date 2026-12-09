import "./video-header.css";
import {
  Captions,
  Check,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  Images,
  Keyboard,
  LoaderCircle,
  Plus,
  Redo2,
  Type,
  Undo2,
} from "lucide-react";
import React from "react";
import type { LoomVideoAssetsTab } from "./types";

export interface VideoHeaderBarProps {
  isEn: boolean;
  rawMode: boolean;
  isTimeline: boolean;
  activeAssetsTab: LoomVideoAssetsTab;
  canUndo: boolean;
  canRedo: boolean;
  exportBusy: boolean;
  exportDone: boolean;
  saveToCanvasLabel: string;
  allowExternalOpen: boolean;
  hasReveal: boolean;
  onSelectTab: (tab: LoomVideoAssetsTab) => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenShortcuts: () => void;
  onToggleRawMode: () => void;
  onReveal?: (() => void) | undefined;
  onOpenExternally?: (() => void) | undefined;
  onSaveToCanvas: () => void;
  onOpenExportModal: () => void;
}

export const VideoHeaderBar = React.memo(function VideoHeaderBar(props: VideoHeaderBarProps) {
  const { isEn, rawMode } = props;

  const assetsTabs = React.useMemo<
    ReadonlyArray<{ key: LoomVideoAssetsTab; label: string; icon: React.ReactNode }>
  >(
    () => [
      {
        key: "media",
        label: isEn ? "Media" : "媒体",
        icon: <Images size={13.5} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        key: "text",
        label: isEn ? "Text" : "文字",
        icon: <Type size={13.5} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        key: "captions",
        label: isEn ? "Captions" : "字幕",
        icon: <Captions size={13.5} strokeWidth={1.75} aria-hidden="true" />,
      },
    ],
    [isEn],
  );

  return (
    <header className="loom-detail-header loom-video-header">
      <div className="loom-video-header-left" />

      <nav
        className="loom-video-header-center"
        aria-label={isEn ? "Editor panels" : "剪辑工具面板"}
      >
        {assetsTabs.map((tab) => {
          const active = !rawMode && props.activeAssetsTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              className={`loom-video-header-btn${active ? " is-active" : ""}`}
              aria-pressed={active}
              disabled={rawMode}
              onClick={() => props.onSelectTab(tab.key)}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="loom-video-header-right">
        <button
          type="button"
          className="loom-video-header-weak-icon"
          title={isEn ? "Undo (Cmd+Z)" : "撤销 (Cmd+Z)"}
          aria-label={isEn ? "Undo" : "撤销"}
          disabled={rawMode || !props.canUndo}
          onClick={props.onUndo}
        >
          <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          className="loom-video-header-weak-icon"
          title={isEn ? "Redo (Cmd+Shift+Z)" : "重做 (Cmd+Shift+Z)"}
          aria-label={isEn ? "Redo" : "重做"}
          disabled={rawMode || !props.canRedo}
          onClick={props.onRedo}
        >
          <Redo2 size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          className="loom-video-header-weak-icon"
          title={isEn ? "Shortcuts" : "快捷键"}
          aria-label={isEn ? "Shortcuts" : "快捷键"}
          disabled={rawMode}
          onClick={props.onOpenShortcuts}
        >
          <Keyboard size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>

        {!props.isTimeline ? (
          <button
            type="button"
            className="loom-video-header-weak-icon"
            title={isEn ? "Toggle Raw Player" : "切换原始播放器"}
            aria-label={isEn ? "Toggle Raw Player" : "切换原始播放器"}
            aria-pressed={rawMode}
            onClick={props.onToggleRawMode}
          >
            <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}

        {props.hasReveal ? (
          <button
            type="button"
            className="loom-video-header-weak-icon"
            title={isEn ? "Reveal in Finder" : "在访达中显示"}
            aria-label={isEn ? "Reveal in Finder" : "在访达中显示"}
            onClick={props.onReveal}
          >
            <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}

        {props.allowExternalOpen ? (
          <button
            type="button"
            className="loom-video-header-weak-icon"
            title={isEn ? "Open Externally" : "外部打开"}
            aria-label={isEn ? "Open Externally" : "外部打开"}
            onClick={props.onOpenExternally}
          >
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}

        <span className="loom-video-header-sep" aria-hidden="true" />

        <button
          type="button"
          className="loom-video-header-btn loom-video-header-secondary"
          disabled={props.exportBusy || rawMode}
          onClick={props.onSaveToCanvas}
        >
          {props.exportBusy ? (
            <LoaderCircle size={13} className="loom-detail-btn-spin" aria-hidden="true" />
          ) : props.exportDone ? (
            <Check size={13} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Plus size={13} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>{props.saveToCanvasLabel}</span>
        </button>

        <button
          type="button"
          className="loom-video-header-primary"
          disabled={rawMode}
          onClick={props.onOpenExportModal}
        >
          <Download size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{isEn ? "Export" : "导出视频"}</span>
        </button>
      </div>
    </header>
  );
});
