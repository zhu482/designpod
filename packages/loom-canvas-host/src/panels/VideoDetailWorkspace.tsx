import type { LoomCanvasFileListResult } from "@loom/contracts/ipc";
import {
  Captions,
  Check,
  Command,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  Images,
  LoaderCircle,
  Plus,
  SlidersHorizontal,
  Type,
} from "lucide-react";
import React from "react";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import {
  dispatchVideoExportedToCanvas,
  isTimelineManifestPath,
  type LoomProjectMediaItem,
  type LoomTimelineManifest,
  type LoomVideoAssetsTab,
  type LoomVideoEditorHandle,
  mountLoomVideoEditor,
  videoDisplayName,
  videoProjectJsonPath,
} from "../video";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import {
  createReactPanelMount,
  type LoomPanelMountHandle,
  type LoomPanelToastAdapter,
} from "./shared";

export function buildIncrementalVideoExportPath(
  sourcePath: string,
  filename: string,
  customStem?: string,
): string {
  const normalized = sourcePath.replace(/\\/g, "/");
  const isManifest = isTimelineManifestPath(normalized);
  const lastSlash = normalized.lastIndexOf("/");
  const dir = isManifest ? "outputs/videos" : lastSlash >= 0 ? normalized.slice(0, lastSlash) : "";
  const extMatch = filename.match(/(\.[a-z0-9]+)$/i);
  const ext = extMatch?.[1]?.toLowerCase() || ".mp4";
  const sourceLeaf =
    customStem ||
    (lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized).replace(
      /(\.timeline\.json|\.[^.]+)$/i,
      "",
    );
  const cleanStem =
    (sourceLeaf || "video")
      .replace(/-edit-\d{6,}$/i, "")
      .replace(/[^A-Za-z0-9._\u4e00-\u9fff-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "video";
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, "")
    .slice(0, 14);
  const outName = `${cleanStem}-edit-${stamp}${ext}`;
  return dir ? `${dir}/${outName}` : `outputs/videos/${outName}`;
}

export interface LoomVideoWorkspacePort extends LoomWorkspaceFileSyncPort {
  listFiles(input: {
    agentId: string;
    serverId?: string | undefined;
  }): Promise<LoomCanvasFileListResult>;
  writeBase64File(input: {
    agentId: string;
    serverId?: string | undefined;
    path: string;
    base64: string;
  }): Promise<unknown>;
}

export interface LoomVideoDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  projectId: string;
  filePath: string;
  fileName: string;
  theme?: "light" | "dark" | undefined;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  videoPort: LoomVideoWorkspacePort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onBackToCanvas: () => void;
  onSaved?: (() => void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomVideoDetailWorkspace(props: LoomVideoDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const [timelineTitle, setTimelineTitle] = React.useState<string | null>(null);
  const [, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [activeAssetsTab, setActiveAssetsTab] = React.useState<LoomVideoAssetsTab>("media");
  const [exportState, setExportState] = React.useState<{
    busy: boolean;
    progress: number;
    done: boolean;
  }>({
    busy: false,
    progress: 0,
    done: false,
  });

  const rawMode = props.rawMode ?? internalRawMode;
  const toggleRawMode = () => {
    const next = !rawMode;
    setInternalRawMode(next);
    props.onRawModeChange?.(next);
  };

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const handleRef = React.useRef<LoomVideoEditorHandle | null>(null);
  const mountedKeyRef = React.useRef("");
  const timelineTitleRef = React.useRef<string | null>(null);
  const sourceNodeIdRef = React.useRef<string | undefined>(undefined);
  const exportDoneTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const manifestCleanupTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  timelineTitleRef.current = timelineTitle;

  const mountEditor = React.useCallback(
    (agentId: string, projectId: string, filePath: string, fileName: string) => {
      const el = mountRef.current;
      if (!el) return;
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = `${agentId}::${projectId}::${filePath}`;
      setSaveState("idle");
      setTimelineTitle(null);
      sourceNodeIdRef.current = undefined;
      setExportState({ busy: false, progress: 0, done: false });
      if (exportDoneTimerRef.current !== null) {
        clearTimeout(exportDoneTimerRef.current);
        exportDoneTimerRef.current = null;
      }
      if (manifestCleanupTimerRef.current !== null) {
        clearTimeout(manifestCleanupTimerRef.current);
        manifestCleanupTimerRef.current = null;
      }

      const projectJsonPath = videoProjectJsonPath(filePath);
      const displayTitle =
        fileName.replace(/(\.timeline\.json|\.[^.]+)$/i, "") ||
        videoDisplayName(filePath, propsRef.current.locale);

      if (isTimelineManifestPath(filePath)) {
        void (async () => {
          try {
            const latest = propsRef.current;
            const stat = await latest.videoPort.statFile({
              agentId,
              path: filePath,
              ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
            });
            if (!stat.exists) return;
            const raw = await latest.videoPort.readTextFile({
              agentId,
              path: filePath,
              ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
            });
            const parsed = JSON.parse(raw.content) as LoomTimelineManifest;
            if (mountedKeyRef.current !== `${agentId}::${projectId}::${filePath}`) return;
            if (parsed.title) setTimelineTitle(parsed.title);
            if (parsed.nodeId) sourceNodeIdRef.current = parsed.nodeId;
            if (parsed.autoAction && !latest.readOnly) {
              manifestCleanupTimerRef.current = setTimeout(() => {
                manifestCleanupTimerRef.current = null;
                const { autoAction: _ignored, ...rest } = parsed;
                void propsRef.current.videoPort.writeFile({
                  agentId,
                  ...(propsRef.current.serverId !== undefined
                    ? { serverId: propsRef.current.serverId }
                    : {}),
                  path: filePath,
                  text: JSON.stringify(rest, null, 2),
                });
              }, 1500);
            }
          } catch {
            // Non-fatal metadata read; OpenCut iframe handles core manifest load.
          }
        })();
      }

      handleRef.current = mountLoomVideoEditor(el, {
        agentId,
        serverId: propsRef.current.serverId,
        filePath,
        title: displayTitle,
        ...(propsRef.current.theme ? { theme: propsRef.current.theme } : {}),
        ...(propsRef.current.locale ? { locale: propsRef.current.locale } : {}),
        onSaveStateChange: (next) => setSaveState(next),
        onExportStateChange: (next) => {
          if (exportDoneTimerRef.current !== null) {
            clearTimeout(exportDoneTimerRef.current);
            exportDoneTimerRef.current = null;
          }
          setExportState({
            busy: next.busy,
            progress: next.progress,
            done: Boolean(next.done),
          });
          if (next.done) {
            exportDoneTimerRef.current = setTimeout(() => {
              exportDoneTimerRef.current = null;
              setExportState((prev) => ({ ...prev, done: false }));
            }, 2500);
          }
          if (next.error && next.error !== "Export cancelled") {
            propsRef.current.toast?.error?.(
              pickLocaleText(propsRef.current.locale, `保存失败：${next.error}`, `Save failed: ${next.error}`),
            );
          }
        },
        onBackToCanvas: () => propsRef.current.onBackToCanvas(),
        onReadProjectJson: async () => {
          const latest = propsRef.current;
          const stat = await latest.videoPort.statFile({
            agentId,
            path: projectJsonPath,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          });
          if (!stat.exists) return null;
          const read = await latest.videoPort.readTextFile({
            agentId,
            path: projectJsonPath,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          });
          return read.content;
        },
        onWriteProjectJson: async (projectJson) => {
          const latest = propsRef.current;
          if (latest.readOnly) return;
          await latest.videoPort.writeFile({
            agentId,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
            path: projectJsonPath,
            text: projectJson,
          });
        },
        onListProjectMedia: async (): Promise<LoomProjectMediaItem[]> => {
          const latest = propsRef.current;
          const res = await latest.videoPort.listFiles({
            agentId,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          });
          const out: LoomProjectMediaItem[] = [];
          for (const file of res.files || []) {
            const normalized = file.path.replace(/\\/g, "/");
            const segments = normalized.split("/").filter(Boolean);
            if (segments.length === 0 || segments.some((seg) => seg.startsWith("."))) continue;
            const lower = normalized.toLowerCase();
            const mime = (file.mimeType || "").toLowerCase();
            // Exclude unsupported image formats (e.g. .webp, .svg, .avif, .heic, .bmp, .tiff, .ico)
            if (
              /\.(webp|svg|avif|heic|heif|bmp|tiff?|ico)$/.test(lower) ||
              /image\/(webp|svg\+xml|avif|heic|heif|bmp|tiff|x-icon|vnd\.microsoft\.icon)/.test(
                mime,
              )
            ) {
              continue;
            }
            let kind: LoomProjectMediaItem["kind"] | null = null;
            if (
              /\.(mp4|webm|mov|m4v)$/.test(lower) ||
              mime === "video/mp4" ||
              mime === "video/webm" ||
              mime === "video/quicktime"
            ) {
              kind = "video";
            } else if (
              /\.(png|jpe?g|gif)$/.test(lower) ||
              mime === "image/png" ||
              mime === "image/jpeg" ||
              mime === "image/jpg" ||
              mime === "image/gif"
            ) {
              kind = "image";
            } else if (
              /\.(mp3|wav|aac|m4a|ogg)$/.test(lower) ||
              mime === "audio/mpeg" ||
              mime === "audio/mp3" ||
              mime === "audio/wav" ||
              mime === "audio/x-wav" ||
              mime === "audio/mp4" ||
              mime === "audio/aac" ||
              mime === "audio/ogg"
            ) {
              kind = "audio";
            }
            if (!kind) continue;
            const name = segments.at(-1) || normalized;
            out.push({
              path: file.path,
              name,
              kind,
              mimeType:
                file.mimeType ||
                (kind === "video" ? "video/mp4" : kind === "audio" ? "audio/mpeg" : "image/png"),
            });
          }
          return out;
        },
        onExportToCanvas: async ({ filename, mimeType, base64, width, height }) => {
          const latest = propsRef.current;
          if (latest.readOnly) {
            latest.toast?.error?.(
              pickLocaleText(latest.locale, "当前为只读权限，无法保存到共享画布", "Read-only permission: cannot save to shared canvas"),
            );
            throw new Error("read-only");
          }
          const currentTitle = timelineTitleRef.current || displayTitle;
          const exportedPath = buildIncrementalVideoExportPath(
            filePath,
            filename,
            timelineTitleRef.current ?? undefined,
          );
          await latest.videoPort.writeBase64File({
            agentId,
            ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
            path: exportedPath,
            base64,
          });
          const leafTitle =
            exportedPath
              .split("/")
              .at(-1)
              ?.replace(/\.[^.]+$/, "") || `${currentTitle} (Edit)`;
          dispatchVideoExportedToCanvas({
            agentId,
            projectId,
            sourceVideoPath: filePath,
            ...(sourceNodeIdRef.current ? { sourceNodeId: sourceNodeIdRef.current } : {}),
            exportedPath,
            title: leafTitle,
            mimeType,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
            createdAt: Date.now(),
          });
          latest.onSaved?.();
          latest.toast?.success?.(isEn ? "Saved edited video to canvas" : "已将剪辑成品存回画布");
          return { exportedPath };
        },
      });
    },
    [isEn],
  );

  React.useEffect(() => {
    mountEditor(
      propsRef.current.agentId,
      propsRef.current.projectId,
      propsRef.current.filePath,
      propsRef.current.fileName,
    );
    return () => {
      if (exportDoneTimerRef.current !== null) clearTimeout(exportDoneTimerRef.current);
      if (manifestCleanupTimerRef.current !== null) clearTimeout(manifestCleanupTimerRef.current);
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = "";
    };
  }, [mountEditor]);

  React.useEffect(() => {
    if (props.theme) handleRef.current?.setTheme(props.theme);
  }, [props.theme]);

  React.useEffect(() => {
    if (props.locale) handleRef.current?.setLocale(props.locale);
  }, [props.locale]);

  React.useEffect(() => {
    const nextKey = `${props.agentId}::${props.projectId}::${props.filePath}`;
    if (!mountRef.current || nextKey === mountedKeyRef.current) return;
    setInternalRawMode(false);
    setActiveAssetsTab("media");
    propsRef.current.onRawModeChange?.(false);
    mountEditor(props.agentId, props.projectId, props.filePath, props.fileName);
  }, [mountEditor, props.agentId, props.fileName, props.filePath, props.projectId]);

  const isTimeline = isTimelineManifestPath(props.filePath);

  const handleSelectAssetsTab = React.useCallback((tab: LoomVideoAssetsTab) => {
    setActiveAssetsTab(tab);
    handleRef.current?.setAssetsTab(tab);
  }, []);

  const assetsTabs = React.useMemo<
    ReadonlyArray<{ key: LoomVideoAssetsTab; label: string; icon: React.ReactNode }>
  >(
    () => [
      {
        key: "media",
        label: isEn ? "Media" : "媒体",
        icon: <Images size={14} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        key: "text",
        label: isEn ? "Text" : "文字",
        icon: <Type size={14} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        key: "captions",
        label: isEn ? "Captions" : "字幕",
        icon: <Captions size={14} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        key: "settings",
        label: isEn ? "Settings" : "设置",
        icon: <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />,
      },
    ],
    [isEn],
  );

  const saveToCanvasLabel = (() => {
    if (exportState.busy) {
      const pct = Math.round(exportState.progress * 100);
      return pct > 0
        ? isEn
          ? `Saving ${pct}%…`
          : `保存中 ${pct}%…`
        : isEn
          ? "Saving…"
          : "保存中…";
    }
    if (exportState.done) return isEn ? "Saved to Canvas" : "已存回画布";
    return isEn ? "Save to Canvas" : "存回画布";
  })();

  return (
    <>
      <header className="loom-detail-header loom-video-header">
        <div className="loom-video-header-spacer" aria-hidden="true" />

        <nav
          className="loom-video-header-center"
          aria-label={isEn ? "Editor panels" : "剪辑工具面板"}
        >
          {assetsTabs.map((tab) => {
            const active = !rawMode && activeAssetsTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                className={`loom-video-header-btn${active ? " is-active" : ""}`}
                aria-pressed={active}
                disabled={rawMode}
                onClick={() => handleSelectAssetsTab(tab.key)}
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
            title={isEn ? "Shortcuts" : "快捷键"}
            aria-label={isEn ? "Shortcuts" : "快捷键"}
            disabled={rawMode}
            onClick={() => handleRef.current?.openShortcutsDialog()}
          >
            <Command size={13} strokeWidth={1.75} aria-hidden="true" />
          </button>

          {!isTimeline ? (
            <button
              type="button"
              className="loom-video-header-weak-icon"
              title={isEn ? "Toggle Raw Player" : "切换原始播放器"}
              aria-label={isEn ? "Toggle Raw Player" : "切换原始播放器"}
              aria-pressed={rawMode}
              onClick={toggleRawMode}
            >
              <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          {props.onReveal ? (
            <button
              type="button"
              className="loom-video-header-weak-icon"
              title={isEn ? "Reveal in Finder" : "在访达中显示"}
              aria-label={isEn ? "Reveal in Finder" : "在访达中显示"}
              onClick={props.onReveal}
            >
              <FolderOpen size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          {props.allowExternalOpen !== false ? (
            <button
              type="button"
              className="loom-video-header-weak-icon"
              title={isEn ? "Open Externally" : "外部打开"}
              aria-label={isEn ? "Open Externally" : "外部打开"}
              onClick={props.onOpenExternally}
            >
              <ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            className="loom-video-header-btn"
            disabled={exportState.busy || rawMode}
            onClick={() => handleRef.current?.triggerSaveToCanvas()}
          >
            {exportState.busy ? (
              <LoaderCircle size={13} className="loom-detail-btn-spin" aria-hidden="true" />
            ) : exportState.done ? (
              <Check size={13} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Plus size={13} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{saveToCanvasLabel}</span>
          </button>

          <button
            type="button"
            className="loom-video-header-primary"
            disabled={rawMode}
            onClick={() => handleRef.current?.openExportDialog()}
          >
            <Download size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>{isEn ? "Export" : "导出视频"}</span>
          </button>
        </div>
      </header>

      <div className="loom-detail-body" hidden={rawMode}>
        <div className="loom-detail-editor-mount" ref={mountRef} />
      </div>
    </>
  );
}

export function mountLoomVideoDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomVideoDetailWorkspaceProps,
): LoomPanelMountHandle<LoomVideoDetailWorkspaceProps> {
  return createReactPanelMount(LoomVideoDetailWorkspace, container, initialProps);
}
