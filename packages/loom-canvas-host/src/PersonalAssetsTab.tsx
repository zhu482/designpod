import {
  PERSONAL_ASSET_DRAG_MIME,
  PROJECT_FILE_ADD_TO_CANVAS_EVENT,
  type ProjectFileCanvasAddOptions,
  type ProjectFileDragPayload,
  type ProjectFileKind,
} from "@loom/contracts";
import {
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Ellipsis,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import {
  isReasoningFilePath,
  parseReasoningFileEnvelope,
  renderReasoningSnapshotFallbackDataUrl,
} from "./blocksuite";
import { buildPersonalAssetFileUrl } from "./loom-file-url";
import { FilterDropdown } from "./FilterDropdown";
import {
  formatMiniDocBadge,
  isMonospaceDocFile,
  MiniDocumentThumb,
  StaticHtmlThumb,
} from "./html-thumbnail";
import type {
  LoomBrowserCaptureBridgeStatus,
  LoomCanvasBackend,
  LoomPersonalAssetItem,
  LoomPersonalAssetKind,
} from "./types";

type ViewMode = "list" | "grid";
type KindTab = "all" | "image" | "text" | "whiteboard" | "webpage" | "slides" | "video" | "audio" | "file";

const KIND_OPTIONS: readonly { id: KindTab; label: string }[] = [
  { id: "all", label: "全部类型" },
  { id: "image", label: "图片" },
  { id: "text", label: "文本" },
  { id: "whiteboard", label: "推演" },
  { id: "webpage", label: "网页" },
  { id: "slides", label: "PPT" },
  { id: "video", label: "视频" },
  { id: "audio", label: "音频" },
  { id: "file", label: "文件" },
];

export function isWhiteboardPersonalAsset(asset: Pick<LoomPersonalAssetItem, "versions" | "source">): boolean {
  const latestName = asset.versions.at(-1)?.filename ?? "";
  const sourceName = asset.source?.filename ?? "";
  return (
    isReasoningFilePath(latestName) ||
    isReasoningFilePath(sourceName) ||
    /\.(?:reasoning|sketch)\.json$/i.test(latestName) ||
    /\.(?:reasoning|sketch)\.json$/i.test(sourceName)
  );
}

export async function materializeWhiteboardAssetFile(
  backend: LoomCanvasBackend,
  agentId: string,
  asset: LoomPersonalAssetItem,
  writtenFile: { path: string; size: number; mtimeMs: number; mimeType: string },
): Promise<{ path: string; size: number; mtimeMs: number; mimeType: string }> {
  if (isReasoningFilePath(writtenFile.path)) return writtenFile;
  const raw = await backend.readTextFile(agentId, writtenFile.path);
  const safeStem = (asset.name || "推演")
    .trim()
    .replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, "_")
    .replace(/\.(?:reasoning|sketch)(?:\.json)?$/i, "")
    .slice(0, 60) || "whiteboard";
  const targetPath = `inputs/assets/${safeStem}-${Date.now().toString(36)}.reasoning.json`;
  const created = await backend.writeFile({
    agentId,
    path: targetPath,
    text: raw.content,
  });
  void backend.deleteFile(agentId, writtenFile.path).catch(() => undefined);
  return created;
}

const whiteboardThumbCache = new Map<string, string | null>();
const whiteboardThumbInFlight = new Map<string, Promise<string | null>>();

function loadWhiteboardAssetThumb(url: string, filename: string): Promise<string | null> {
  if (whiteboardThumbCache.has(url)) return Promise.resolve(whiteboardThumbCache.get(url) ?? null);
  const pending = whiteboardThumbInFlight.get(url);
  if (pending) return pending;
  const task = fetch(url)
    .then((res) => (res.ok ? res.text() : ""))
    .then((content) => {
      if (!content) return null;
      const envelope = parseReasoningFileEnvelope(content, filename || "board.reasoning.json");
      const dataUrl = envelope?.snapshot ? renderReasoningSnapshotFallbackDataUrl(envelope.snapshot, false) : null;
      whiteboardThumbCache.set(url, dataUrl);
      while (whiteboardThumbCache.size > 48) {
        whiteboardThumbCache.delete(whiteboardThumbCache.keys().next().value!);
      }
      return dataUrl;
    })
    .catch(() => null)
    .finally(() => {
      whiteboardThumbInFlight.delete(url);
    });
  whiteboardThumbInFlight.set(url, task);
  return task;
}

function WhiteboardAssetThumb({ url, filename, size = 16 }: { url: string | null; filename: string; size?: number }) {
  const [dataUrl, setDataUrl] = React.useState<string | null>(() => (url ? whiteboardThumbCache.get(url) ?? null : null));
  React.useEffect(() => {
    if (!url) return;
    let alive = true;
    void loadWhiteboardAssetThumb(url, filename).then((next) => {
      if (alive) setDataUrl(next);
    });
    return () => {
      alive = false;
    };
  }, [filename, url]);
  if (dataUrl) {
    return <img src={dataUrl} alt="" draggable={false} decoding="async" style={{ width: "100%", height: "100%", objectFit: "contain", background: "#fff" }} />;
  }
  return <Layers size={size} />;
}

export function personalAssetFileUrl(assetId: string, versionId?: string, revision?: number): string {
  const base = buildPersonalAssetFileUrl(assetId, versionId);
  return revision ? `${base}?r=${revision}` : base;
}

function kindLabel(kind: LoomPersonalAssetKind, isWhiteboard = false): string {
  if (isWhiteboard) return "推演";
  switch (kind) {
    case "image":
      return "图片";
    case "video":
      return "视频";
    case "audio":
      return "音频";
    case "slides":
      return "PPT";
    case "webpage":
      return "网页";
    case "text":
      return "文本";
    case "script":
      return "脚本";
    case "motion":
      return "动效";
    default:
      return "文件";
  }
}

function toProjectFileKind(kind: LoomPersonalAssetKind): ProjectFileKind {
  if (kind === "image" || kind === "video" || kind === "audio" || kind === "text") return kind;
  if (kind === "webpage") return "html";
  if (kind === "slides") return "presentation";
  return "document";
}

function inferKindFromFile(file: File): LoomPersonalAssetKind {
  const lower = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower)) return "image";
  if (mime.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(lower)) return "video";
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower)) return "audio";
  if (/\.(pptx?|odp)$/i.test(lower) || (/\.html?$/i.test(lower) && /(ppt|deck|slide)/i.test(lower))) return "slides";
  if (/\.html?$/i.test(lower)) return "webpage";
  if (/\.(md|markdown|txt)$/i.test(lower) || mime.startsWith("text/")) return "text";
  return "file";
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function hostFromUrl(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

async function bytesToBase64(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(""));
}

function AssetGlyph({ kind, size = 15 }: { kind: LoomPersonalAssetKind; size?: number }) {
  if (kind === "image") return <ImageIcon size={size} />;
  if (kind === "video") return <Film size={size} />;
  if (kind === "audio") return <Music size={size} />;
  if (kind === "webpage" || kind === "slides") return <FileCode2 size={size} />;
  return <FileText size={size} />;
}

export interface PersonalAssetsTabProps {
  agentId: string;
  backend: LoomCanvasBackend;
  onNotice: (message: string | null) => void;
  onCountChange?: (count: number) => void;
  onFilesMutated?: () => void;
  bridgeModalOpen: boolean;
  onCloseBridgeModal: () => void;
  onBridgeStatusChange?: (status: LoomBrowserCaptureBridgeStatus | null) => void;
  onSwitchToCollector?: () => void;
}

export function PersonalAssetsTab({
  agentId,
  backend,
  onNotice,
  onCountChange,
  onFilesMutated,
  bridgeModalOpen,
  onCloseBridgeModal,
  onBridgeStatusChange,
  onSwitchToCollector,
}: PersonalAssetsTabProps) {
  const [assets, setAssets] = React.useState<readonly LoomPersonalAssetItem[]>([]);
  const [agents, setAgents] = React.useState<readonly { readonly id: string; readonly name: string }[]>([]);
  const [activeAgentId, setActiveAgentId] = React.useState<string>("all");
  const [kindTab, setKindTab] = React.useState<KindTab>("all");
  const [query, setQuery] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>("grid");
  const [loading, setLoading] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [addingId, setAddingId] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const [bridgeStatus, setBridgeStatus] = React.useState<LoomBrowserCaptureBridgeStatus | null>(null);
  const [showNewTextModal, setShowNewTextModal] = React.useState(false);
  const [newTextName, setNewTextName] = React.useState("");
  const [newTextBody, setNewTextBody] = React.useState("");
  const [newTextTags, setNewTextTags] = React.useState("");

  const [menu, setMenu] = React.useState<{ asset: LoomPersonalAssetItem; left: number; top: number } | null>(null);
  const [preview, setPreview] = React.useState<{ asset: LoomPersonalAssetItem; left: number; top: number } | null>(
    null,
  );
  const [previewText, setPreviewText] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<LoomPersonalAssetItem | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const previewShowTimer = React.useRef<number | null>(null);
  const previewHideTimer = React.useRef<number | null>(null);

  const clearPreviewTimers = React.useCallback(() => {
    if (previewShowTimer.current != null) window.clearTimeout(previewShowTimer.current);
    if (previewHideTimer.current != null) window.clearTimeout(previewHideTimer.current);
    previewShowTimer.current = null;
    previewHideTimer.current = null;
  }, []);

  const loadAll = React.useCallback(async () => {
    if (!backend.listPersonalAssets) return;
    setLoading(true);
    try {
      const [res, status, agentList] = await Promise.all([
        backend.listPersonalAssets(),
        backend.getBrowserCaptureStatus?.().catch(() => null),
        backend.listAgents?.().catch(() => []) ?? Promise.resolve([]),
      ]);
      setAssets(res.assets);
      setAgents(agentList.length > 0 ? agentList : [{ id: agentId, name: "当前智能体" }]);
      onCountChange?.(res.assets.length);
      if (status) {
        setBridgeStatus(status);
        onBridgeStatusChange?.(status);
      }
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "加载资料库失败");
    } finally {
      setLoading(false);
    }
  }, [agentId, backend, onBridgeStatusChange, onCountChange, onNotice]);

  React.useEffect(() => {
    void loadAll();
    const unsub = backend.subscribePersonalAssetsChanged?.(() => {
      void loadAll();
    });
    const statusTimer = window.setInterval(() => {
      void backend
        .getBrowserCaptureStatus?.()
        .then((s) => {
          setBridgeStatus(s);
          onBridgeStatusChange?.(s);
        })
        .catch(() => undefined);
    }, 10_000);
    return () => {
      unsub?.();
      window.clearInterval(statusTimer);
      clearPreviewTimers();
    };
  }, [backend, clearPreviewTimers, loadAll, onBridgeStatusChange]);

  React.useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  // Fetch text preview for hovered text/script assets
  React.useEffect(() => {
    const asset = preview?.asset;
    if (!asset || (asset.kind !== "text" && asset.kind !== "script")) {
      setPreviewText(null);
      return;
    }
    const latest = asset.versions.at(-1);
    if (!latest) {
      setPreviewText(asset.description || "暂无内容");
      return;
    }
    let active = true;
    setPreviewText(null);
    void fetch(personalAssetFileUrl(asset.id, latest.id, asset.revision))
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => {
        if (active) setPreviewText(text.slice(0, 2400) || asset.description || "暂无内容");
      })
      .catch(() => {
        if (active) setPreviewText(asset.description || "无法读取内容");
      });
    return () => {
      active = false;
    };
  }, [preview?.asset]);

  const visibleAssets = React.useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return assets.filter((asset) => {
      if (asset.kind === "folder") return false;
      if (activeAgentId !== "all" && (asset.source.projectId || "") !== activeAgentId) return false;
      const whiteboard = isWhiteboardPersonalAsset(asset);
      if (kindTab === "whiteboard") {
        if (!whiteboard) return false;
      } else if (kindTab === "file") {
        if (whiteboard || asset.kind !== "file") return false;
      } else if (kindTab !== "all" && asset.kind !== kindTab) {
        return false;
      }
      if (!needle) return true;
      const haystack = [
        asset.name,
        asset.description,
        asset.style ?? "",
        asset.usage ?? "",
        ...asset.tags,
        ...(asset.aiTags ?? []),
        asset.source.url ?? "",
      ]
        .join(" ")
        .toLocaleLowerCase();
      return haystack.includes(needle);
    });
  }, [activeAgentId, assets, kindTab, query]);

  const showPreview = React.useCallback(
    (asset: LoomPersonalAssetItem, anchor: HTMLElement) => {
      if (menu) return;
      clearPreviewTimers();
      const rect = anchor.getBoundingClientRect();
      const sidebarRect = anchor.closest<HTMLElement>(".loom-assets-sidebar")?.getBoundingClientRect();
      const anchorRight = sidebarRect ? sidebarRect.right : rect.right;
      const anchorLeft = sidebarRect ? sidebarRect.left : rect.left;
      previewShowTimer.current = window.setTimeout(() => {
        const previewWidth = 304;
        const previewHeight = 440;
        const left =
          anchorRight + 10 + previewWidth <= window.innerWidth
            ? anchorRight + 10
            : Math.max(12, anchorLeft - previewWidth - 10);
        const top = Math.min(Math.max(12, rect.top - 40), Math.max(12, window.innerHeight - previewHeight - 12));
        setPreview({ asset, left, top });
      }, 180);
    },
    [clearPreviewTimers, menu],
  );

  const hidePreview = React.useCallback(() => {
    if (previewShowTimer.current != null) window.clearTimeout(previewShowTimer.current);
    previewShowTimer.current = null;
    if (previewHideTimer.current != null) window.clearTimeout(previewHideTimer.current);
    previewHideTimer.current = window.setTimeout(() => setPreview(null), 90);
  }, []);

  const keepPreview = React.useCallback(() => {
    if (previewHideTimer.current != null) window.clearTimeout(previewHideTimer.current);
    previewHideTimer.current = null;
  }, []);

  const handleUseOnCanvas = React.useCallback(
    async (asset: LoomPersonalAssetItem) => {
      if (!backend.usePersonalAssetInWorkspace) return;
      setAddingId(asset.id);
      try {
        const { file: rawFile } = await backend.usePersonalAssetInWorkspace({ assetId: asset.id, agentId });
        const whiteboard = isWhiteboardPersonalAsset(asset);
        const file = whiteboard
          ? await materializeWhiteboardAssetFile(backend, agentId, asset, rawFile)
          : rawFile;
        onFilesMutated?.();
        const payload: ProjectFileDragPayload = {
          projectId: agentId,
          name: file.path,
          size: file.size,
          mtime: file.mtimeMs,
          kind: whiteboard ? "sketch" : toProjectFileKind(asset.kind),
          mime: file.mimeType,
        };
        const detail: ProjectFileDragPayload &
          ProjectFileCanvasAddOptions & { onComplete: (success: boolean) => void } = {
          ...payload,
          onComplete: (success) => {
            setAddingId((cur) => (cur === asset.id ? null : cur));
            if (success) {
              onNotice(`已将「${asset.name}」添加到画布`);
            }
          },
        };
        window.dispatchEvent(new CustomEvent(PROJECT_FILE_ADD_TO_CANVAS_EVENT, { detail }));
      } catch (error) {
        setAddingId(null);
        onNotice(error instanceof Error ? error.message : "添加到画布失败");
      }
    },
    [agentId, backend, onFilesMutated, onNotice],
  );

  const handleUpload = React.useCallback(
    async (list: FileList | null) => {
      if (!list || list.length === 0 || !backend.createPersonalAsset) return;
      setUploading(true);
      try {
        let count = 0;
        const targetAgentId = activeAgentId === "all" ? agentId : activeAgentId;
        for (const file of Array.from(list)) {
          const base64 = await bytesToBase64(await file.arrayBuffer());
          const kind = inferKindFromFile(file);
          const stem = file.name.replace(/\.[^.]+$/, "") || file.name;
          await backend.createPersonalAsset({
            name: stem,
            kind,
            base64,
            filename: file.name,
            mime: file.type || "application/octet-stream",
            source: { projectId: targetAgentId },
          });
          count += 1;
        }
        await loadAll();
        onNotice(`已存入 ${count} 份资料`);
      } catch (error) {
        onNotice(error instanceof Error ? error.message : "上传失败");
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [activeAgentId, agentId, backend, loadAll, onNotice],
  );

  const openEditor = (asset: LoomPersonalAssetItem) => {
    window.dispatchEvent(
      new CustomEvent("loom:open-library-inspector", {
        detail: { assetId: asset.id, agentId },
      }),
    );
  };

  const handleToggleFavorite = async (asset: LoomPersonalAssetItem) => {
    if (!backend.updatePersonalAsset) return;
    try {
      await backend.updatePersonalAsset({
        id: asset.id,
        patch: { favorite: !asset.favorite, revision: asset.revision },
      });
      await loadAll();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "更新收藏状态失败");
    }
  };

  const handleCreateTextAsset = async () => {
    const name = newTextName.trim();
    const content = newTextBody.trim();
    if (!name || !content || !backend.createPersonalAsset) return;
    try {
      const targetAgentId = activeAgentId === "all" ? agentId : activeAgentId;
      await backend.createPersonalAsset({
        name,
        kind: "text",
        content,
        tags: newTextTags
          .split(/[,，\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
        source: { projectId: targetAgentId },
      });
      setNewTextName("");
      setNewTextBody("");
      setNewTextTags("");
      setShowNewTextModal(false);
      await loadAll();
      onNotice(`已保存文本资料「${name}」`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "创建失败");
    }
  };

  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, asset: LoomPersonalAssetItem) => {
    event.stopPropagation();
    clearPreviewTimers();
    setPreview(null);
    if (menu?.asset.id === asset.id) {
      setMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 148;
    const menuHeight = 144;
    const left = Math.min(Math.max(8, rect.right - menuWidth), window.innerWidth - menuWidth - 8);
    const top =
      rect.bottom + 4 + menuHeight <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4);
    setMenu({ asset, left, top });
  };

  const agentNameOf = (ownerId?: string) => {
    if (!ownerId) return "未指定";
    return agents.find((a) => a.id === ownerId)?.name ?? (ownerId === agentId ? "当前智能体" : "已删除智能体");
  };

  return (
    <div className="loom-personal-tab">
      <div className="loom-assets-toolbar">
        <label className="loom-assets-search-box">
          <Search size={14} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索名称或标签…"
            aria-label="搜索资料"
          />
          {query ? (
            <button type="button" className="loom-assets-search-clear" onClick={() => setQuery("")}>
              <X size={12} />
            </button>
          ) : null}
        </label>

        <div className="loom-assets-view-toggle" role="group" aria-label="切换视图">
          <button
            type="button"
            className={viewMode === "list" ? "is-active" : undefined}
            title="列表视图"
            onClick={() => setViewMode("list")}
          >
            <List size={15} />
          </button>
          <button
            type="button"
            className={viewMode === "grid" ? "is-active" : undefined}
            title="网格视图"
            onClick={() => setViewMode("grid")}
          >
            <LayoutGrid size={14} />
          </button>
        </div>

        <button
          type="button"
          className="loom-assets-refresh-btn"
          title="刷新资料库"
          disabled={loading}
          onClick={() => void loadAll()}
        >
          <RefreshCw size={14} className={loading ? "loom-assets-spin" : undefined} />
        </button>
      </div>

      <div className="loom-assets-filters">
        <FilterDropdown
          value={activeAgentId}
          ariaLabel="按智能体筛选"
          active={activeAgentId !== "all"}
          options={[
            { value: "all", label: "全部智能体" },
            ...agents.map((agent) => ({
              value: agent.id,
              label: agent.id === agentId && agents.length > 1 ? `${agent.name}（当前）` : agent.name,
            })),
          ]}
          onChange={setActiveAgentId}
        />

        <FilterDropdown
          value={kindTab}
          ariaLabel="按类型筛选"
          active={kindTab !== "all"}
          options={KIND_OPTIONS.map((option) => ({ value: option.id, label: option.label }))}
          onChange={(next) => setKindTab(next as KindTab)}
        />

        {visibleAssets.length > 0 ? (
          <span className="loom-assets-filter-count">{visibleAssets.length} 项</span>
        ) : null}
      </div>

      <div className="loom-assets-content" data-view={viewMode}>
        {visibleAssets.map((asset) => {
          const latest = asset.versions.at(-1);
          const url = latest ? personalAssetFileUrl(asset.id, latest.id, asset.revision) : null;
          const domain = hostFromUrl(asset.source.url);
          const busy = addingId === asset.id;

          return (
            <article
              key={asset.id}
              className={`loom-assets-item${selectedId === asset.id ? " is-selected" : ""}${menu?.asset.id === asset.id ? " is-menu-open" : ""}`}
              data-testid={`personal-asset-item-${asset.id}`}
              draggable
              onDragStart={(event) => {
                clearPreviewTimers();
                setPreview(null);
                setMenu(null);
                setSelectedId(asset.id);
                event.dataTransfer.effectAllowed = "copy";
                event.dataTransfer.setData(
                  PERSONAL_ASSET_DRAG_MIME,
                  JSON.stringify({ id: asset.id, projectId: agentId }),
                );
                event.dataTransfer.setData("text/plain", asset.name);
              }}
              onMouseEnter={(event) => showPreview(asset, event.currentTarget)}
              onMouseLeave={hidePreview}
              onDoubleClick={() => openEditor(asset)}
            >
              <button
                type="button"
                className="loom-assets-item-main"
                title={asset.name}
                onClick={() => setSelectedId(asset.id)}
              >
                <span className="loom-assets-thumb" data-kind={isWhiteboardPersonalAsset(asset) ? "whiteboard" : asset.kind}>
                  {asset.kind === "image" && url ? (
                    <img src={url} alt="" draggable={false} loading="lazy" decoding="async" />
                  ) : asset.kind === "video" && url ? (
                    <video src={url} muted preload="metadata" />
                  ) : isWhiteboardPersonalAsset(asset) ? (
                    <WhiteboardAssetThumb url={url} filename={latest?.filename || asset.name} />
                  ) : (asset.kind === "webpage" || asset.kind === "slides") && (url || asset.thumbnailUrl) ? (
                    <StaticHtmlThumb
                      cacheKey={`pa:${asset.id}@r${asset.revision}`}
                      sourceUrl={url}
                      cachedThumbnailUrl={asset.thumbnailUrl ?? null}
                      isPresentation={asset.kind === "slides"}
                      onPersist={
                        backend.savePersonalAssetThumbnail
                          ? (dataUrl) =>
                              backend.savePersonalAssetThumbnail!({
                                assetId: asset.id,
                                revision: asset.revision,
                                dataUrl,
                              })
                          : undefined
                      }
                      fallback={
                        viewMode === "list" ? (
                          <AssetGlyph kind={asset.kind} />
                        ) : (
                          <MiniDocumentThumb
                            title={asset.name}
                            excerpt={asset.description}
                            badge={asset.kind === "slides" ? "PPT" : "HTML"}
                          />
                        )
                      }
                    />
                  ) : viewMode === "grid" && (asset.kind === "text" || asset.kind === "script" || asset.kind === "file") ? (
                    <MiniDocumentThumb
                      title={asset.name}
                      excerpt={asset.description}
                      badge={formatMiniDocBadge(latest?.filename || asset.name, latest?.mime)}
                      monospace={isMonospaceDocFile(latest?.filename || asset.name, latest?.mime)}
                    />
                  ) : (
                    <AssetGlyph kind={asset.kind} />
                  )}
                </span>

                <span className="loom-assets-item-text">
                  <span className="loom-assets-item-name">{asset.name}</span>
                  <span className="loom-assets-item-sub">
                    {kindLabel(asset.kind, isWhiteboardPersonalAsset(asset))}
                    {domain ? ` · ${domain}` : asset.tags[0] ? ` · #${asset.tags[0]}` : ""}
                  </span>
                </span>
              </button>

              <div className="loom-assets-item-actions" onPointerDown={(event) => event.stopPropagation()}>
                <button
                  type="button"
                  className="loom-assets-action-btn"
                  title="添加到画布"
                  disabled={busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    void handleUseOnCanvas(asset);
                  }}
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  className="loom-assets-action-btn"
                  title={asset.favorite ? "取消收藏" : "收藏"}
                  onClick={(event) => {
                    event.stopPropagation();
                    void handleToggleFavorite(asset);
                  }}
                >
                  <Star
                    size={13}
                    fill={asset.favorite ? "#f59e0b" : "none"}
                    color={asset.favorite ? "#f59e0b" : "currentColor"}
                  />
                </button>
                <button
                  type="button"
                  className="loom-assets-action-btn"
                  title="更多操作"
                  onClick={(event) => openMenu(event, asset)}
                >
                  <Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </article>
          );
        })}

        {!loading && visibleAssets.length === 0 ? (
          <div className="loom-assets-empty">
            <Layers size={20} className="loom-assets-empty-glyph" />
            <strong>{query || kindTab !== "all" || activeAgentId !== "all" ? "没有匹配的资料" : "暂无资料"}</strong>
            <div className="loom-assets-empty-actions">
              {query || kindTab !== "all" || activeAgentId !== "all" ? (
                <button
                  type="button"
                  className="loom-assets-empty-link"
                  onClick={() => {
                    setQuery("");
                    setKindTab("all");
                    setActiveAgentId("all");
                  }}
                >
                  重置筛选
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="loom-assets-empty-link"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    上传素材
                  </button>
                  {onSwitchToCollector ? (
                    <>
                      <span className="loom-assets-empty-dot">·</span>
                      <button
                        type="button"
                        className="loom-assets-empty-link"
                        onClick={onSwitchToCollector}
                      >
                        去采集看看
                      </button>
                    </>
                  ) : null}
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <footer className="loom-assets-footer loom-personal-footer">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => void handleUpload(event.target.files)}
        />
        <button
          type="button"
          className="loom-assets-upload-btn"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} />
          <span>{uploading ? "上传中…" : "上传素材"}</span>
        </button>
        <button
          type="button"
          className="loom-assets-secondary-icon-btn"
          title="新建文本资料"
          aria-label="新建文本资料"
          onClick={() => setShowNewTextModal(true)}
        >
          <FilePlus2 size={15} />
        </button>
      </footer>

      {menu && typeof document !== "undefined"
        ? createPortal(
            <div
              className="loom-assets-item-menu"
              role="menu"
              style={{ left: menu.left, top: menu.top }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menu.asset;
                  setMenu(null);
                  void handleUseOnCanvas(target);
                }}
              >
                <Plus size={13} />
                添加到画布
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = menu.asset;
                  setMenu(null);
                  openEditor(target);
                }}
              >
                <Pencil size={13} />
                编辑详情 / YAML
              </button>
              {menu.asset.source.url ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const url = menu.asset.source.url!;
                    setMenu(null);
                    void backend.openExternalUrl(url);
                  }}
                >
                  <ExternalLink size={13} />
                  打开来源网页
                </button>
              ) : null}
              <div className="loom-assets-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                onClick={() => {
                  const target = menu.asset;
                  setMenu(null);
                  setConfirmDelete(target);
                }}
              >
                <Trash2 size={13} />
                永久删除
              </button>
            </div>,
            document.body,
          )
        : null}

      {preview && typeof document !== "undefined"
        ? createPortal(
            (() => {
              const asset = preview.asset;
              const latest = asset.versions.at(-1);
              const url = latest ? personalAssetFileUrl(asset.id, latest.id, asset.revision) : null;
              const dims = latest?.imageMetadata;
              return (
                <aside
                  className="loom-assets-preview-card"
                  style={{ left: preview.left, top: preview.top }}
                  onMouseEnter={keepPreview}
                  onMouseLeave={hidePreview}
                >
                  <div className="loom-assets-preview-header">
                    <strong title={asset.name}>{asset.name}</strong>
                    <div className="loom-assets-preview-header-actions">
                      <button type="button" title="编辑详情" onClick={() => { setPreview(null); openEditor(asset); }}>
                        <Pencil size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="loom-assets-preview-media" data-kind={isWhiteboardPersonalAsset(asset) ? "whiteboard" : asset.kind}>
                    {asset.kind === "image" && url ? (
                      <img src={url} alt="" decoding="async" />
                    ) : asset.kind === "video" && url ? (
                      <video src={url} muted autoPlay loop playsInline preload="metadata" />
                    ) : isWhiteboardPersonalAsset(asset) ? (
                      <WhiteboardAssetThumb url={url} filename={latest?.filename || asset.name} size={24} />
                    ) : (asset.kind === "webpage" || asset.kind === "slides") && (url || asset.thumbnailUrl) ? (
                      <StaticHtmlThumb
                        cacheKey={`pa:${asset.id}@r${asset.revision}`}
                        sourceUrl={url}
                        cachedThumbnailUrl={asset.thumbnailUrl ?? null}
                        isPresentation={asset.kind === "slides"}
                        onPersist={
                          backend.savePersonalAssetThumbnail
                            ? (dataUrl) =>
                                backend.savePersonalAssetThumbnail!({
                                  assetId: asset.id,
                                  revision: asset.revision,
                                  dataUrl,
                                })
                            : undefined
                        }
                        fallback={
                          <MiniDocumentThumb
                            title={asset.name}
                            excerpt={asset.description}
                            badge={asset.kind === "slides" ? "PPT" : "HTML"}
                          />
                        }
                      />
                    ) : asset.kind === "text" || asset.kind === "script" ? (
                      <pre>{previewText ?? "正在读取内容…"}</pre>
                    ) : (
                      <span className="loom-assets-preview-glyph">
                        <AssetGlyph kind={asset.kind} size={24} />
                      </span>
                    )}
                  </div>
                  <dl className="loom-assets-preview-meta">
                    <dt>智能体</dt>
                    <dd>{agentNameOf(asset.source.projectId)}</dd>
                    <dt>类型</dt>
                    <dd>
                      {kindLabel(asset.kind, isWhiteboardPersonalAsset(asset))}
                      {dims?.width && dims?.height ? ` · ${dims.width}×${dims.height}` : ""}
                      {latest ? ` · ${formatBytes(latest.size)}` : ""}
                    </dd>
                    {asset.tags.length > 0 ? (
                      <>
                        <dt>标签</dt>
                        <dd>{asset.tags.join("、")}</dd>
                      </>
                    ) : null}
                    {asset.source.url ? (
                      <>
                        <dt>来源</dt>
                        <dd title={asset.source.url}>{hostFromUrl(asset.source.url) || asset.source.url}</dd>
                      </>
                    ) : null}
                    <dt>更新</dt>
                    <dd>{formatDate(asset.updatedAt)}</dd>
                  </dl>
                  <div className="loom-assets-preview-footer">
                    {asset.source.url ? (
                      <button
                        type="button"
                        className="loom-assets-preview-link"
                        onClick={() => void backend.openExternalUrl(asset.source.url!)}
                      >
                        <Globe size={13} />
                        打开来源
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="loom-assets-preview-link"
                        onClick={() => {
                          setPreview(null);
                          openEditor(asset);
                        }}
                      >
                        <Pencil size={13} />
                        编辑详情
                      </button>
                    )}
                    <button
                      type="button"
                      className="loom-assets-preview-link"
                      onClick={() => void handleUseOnCanvas(asset)}
                    >
                      <Plus size={13} />
                      添加到画布
                    </button>
                  </div>
                </aside>
              );
            })(),
            document.body,
          )
        : null}

      {bridgeModalOpen && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={onCloseBridgeModal}>
              <div className="loom-assets-modal loom-bridge-modal" onClick={(e) => e.stopPropagation()}>
                <h3>浏览器采集插件</h3>
                <p>
                  {bridgeStatus?.running
                    ? bridgeStatus.extensionConnected
                      ? "插件已连接，在 Chrome 或 Edge 中选中文字或悬停图片即可直接存到这里。"
                      : "本机接收服务已就绪。如果你已在 Chrome / Edge 装过插件，刷新网页即可自动连上。"
                    : "本机采集服务暂未启动。"}
                </p>
                <ol className="loom-bridge-steps">
                  <li>打开 Chrome / Edge 扩展管理页，开启右上角「开发者模式」</li>
                  <li>点击「加载已解压的扩展程序」，选择下方打开的插件目录</li>
                  <li>回到任意网站选中文字或悬停图片，点「保存到 Open DesignBot」即可自动同步到这里</li>
                </ol>
                <div className="loom-assets-modal-actions">
                  <button
                    type="button"
                    onClick={() => {
                      void backend.openBrowserExtensionFolder?.().then((ok) => {
                        if (ok) onNotice("已在 Finder 中打开插件目录");
                      });
                    }}
                  >
                    <FolderOpen size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
                    打开插件目录
                  </button>
                  <button type="button" className="is-primary" onClick={onCloseBridgeModal}>
                    知道了
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {showNewTextModal && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={() => setShowNewTextModal(false)}>
              <div className="loom-assets-modal loom-personal-edit-modal" onClick={(e) => e.stopPropagation()}>
                <h3>新建文本资料</h3>
                <div className="loom-personal-form">
                  <label>
                    <span>名称</span>
                    <input
                      value={newTextName}
                      autoFocus
                      placeholder="例如：首页 Hero 文案参考"
                      onChange={(e) => setNewTextName(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>正文内容</span>
                    <textarea
                      rows={5}
                      value={newTextBody}
                      placeholder="粘贴或输入要收藏的参考文案、提示词或笔记…"
                      onChange={(e) => setNewTextBody(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>标签（可选，逗号分隔）</span>
                    <input
                      value={newTextTags}
                      placeholder="文案, 营销"
                      onChange={(e) => setNewTextTags(e.target.value)}
                    />
                  </label>
                </div>
                <div className="loom-assets-modal-actions">
                  <button type="button" onClick={() => setShowNewTextModal(false)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="is-primary"
                    disabled={!newTextName.trim() || !newTextBody.trim()}
                    onClick={() => void handleCreateTextAsset()}
                  >
                    保存到资料库
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {confirmDelete && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-assets-modal-backdrop" onClick={() => setConfirmDelete(null)}>
              <div className="loom-assets-modal" onClick={(e) => e.stopPropagation()}>
                <h3>删除「{confirmDelete.name}」？</h3>
                <p>该资料将从资料库永久移除，不影响已经复制到画布里的副本。</p>
                <div className="loom-assets-modal-actions">
                  <button type="button" onClick={() => setConfirmDelete(null)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="is-danger"
                    onClick={() => {
                      const target = confirmDelete;
                      setConfirmDelete(null);
                      void backend.deletePersonalAssets?.([target.id]).then(async () => {
                        await loadAll();
                        onNotice(`已删除「${target.name}」`);
                      });
                    }}
                  >
                    确认删除
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
