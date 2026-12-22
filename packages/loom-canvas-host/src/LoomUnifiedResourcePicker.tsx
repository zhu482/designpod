import type {
  ProjectFileCanvasAddOptions,
  ProjectFileDragPayload,
} from "@designpod/canvas-contracts";
import { PROJECT_FILE_ADD_TO_CANVAS_EVENT } from "@designpod/canvas-contracts";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import {
  matchesPersonalAssetBotId,
  personalAssetThumbnailCacheKey,
} from "@designpod/canvas-contracts/library";
import type {
  CanvasAssetPickerProps,
  CanvasDesignSystemReference,
  CanvasDialogRenderProps,
  CanvasTabsRenderProps,
  PresentationTemplateReference,
  ReferenceImageAsset,
} from "@designpod/canvas-workbench";
import {
  Check,
  FileCode2,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  Music,
  Presentation,
  Search,
  Upload,
  X,
} from "lucide-react";
import React from "react";
import {
  formatMiniDocBadge,
  formatWorkspaceFileTitle,
  isMonospaceDocFile,
  isPdfFile,
  MiniDocumentThumb,
  PdfPageThumb,
  StaticHtmlThumb,
} from "./html-thumbnail";
import { buildLoomFileUrl } from "./ipc-transport";
import { pickLocaleText } from "./locale-utils";
import {
  isWhiteboardPersonalAsset,
  materializeWhiteboardAssetFile,
  personalAssetFileUrl,
} from "./PersonalAssetsTab";
import { dedupeProjectFiles } from "./project-file-dedup";
import {
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./whiteboard/codec";

function matchesPickerAgentFilter(
  sourceProjectId: string | null | undefined,
  filter: string,
): boolean {
  if (filter === "all") return true;
  return matchesPersonalAssetBotId(sourceProjectId, filter);
}

import type {
  LoomCanvasBackend,
  LoomCanvasFileInfo,
  LoomLibraryFileItem,
  LoomPersonalAssetItem,
} from "./types";
import type { UnifiedResourceKind } from "./unified-resource-picker-helpers";
import {
  classifyLibraryFileKind,
  classifyPersonalAssetKind,
  classifyWorkspaceFileKind,
  matchesAcceptedKinds,
  matchesTemplateMode,
  toProjectFileKindForCanvas,
  toSafeWorkspaceImportPath,
  unifiedResourceKindLabel,
} from "./unified-resource-picker-helpers";

export interface LoomAssetPickerContext {
  readonly agentId: string;
  readonly serverId?: string | undefined;
  readonly locale?: string | null;
  readonly backend: LoomCanvasBackend;
  readonly renderDialog: (props: CanvasDialogRenderProps) => React.ReactNode;
  readonly renderTabs: (props: CanvasTabsRenderProps) => React.ReactNode;
  readonly onFilesMutated?: () => void;
}

type SourceTab = "canvas" | "library" | "upload";

function buildUnlinkedLibraryFiles(
  personalAssets: readonly LoomPersonalAssetItem[],
  libraryFiles: readonly LoomLibraryFileItem[],
): readonly LoomLibraryFileItem[] {
  const linked = new Set<string>();
  for (const asset of personalAssets) {
    if (asset.source?.attachmentId) linked.add(asset.source.attachmentId);
  }
  return libraryFiles.filter((file) => !linked.has(file.id));
}

interface UnifiedGridCardItem {
  readonly id: string;
  readonly name: string;
  readonly meta: string;
  readonly kind: UnifiedResourceKind;
  readonly searchHint?: string;
  readonly previewUrl?: string | null;
  readonly whiteboardUrl?: string | null;
  readonly whiteboardFilename?: string;
  readonly htmlSourceUrl?: string | null;
  readonly htmlCacheKey?: string | null;
  readonly cachedThumbnailUrl?: string | null;
  readonly pdfUrl?: string | null;
  readonly excerpt?: string | null;
  readonly docBadge?: string | null;
  readonly docMonospace?: boolean;
  readonly onPersistThumb?: (dataUrl: string) => Promise<{ thumbnailUrl: string } | null>;
}

const whiteboardThumbCache = new Map<string, string | null>();
const whiteboardThumbInFlight = new Map<string, Promise<string | null>>();

function loadWhiteboardThumb(url: string, filename: string): Promise<string | null> {
  if (whiteboardThumbCache.has(url)) return Promise.resolve(whiteboardThumbCache.get(url) ?? null);
  const existing = whiteboardThumbInFlight.get(url);
  if (existing) return existing;
  const task = fetch(url)
    .then((response) => (response.ok ? response.text() : ""))
    .then((content) => {
      if (!content) return null;
      const envelope = parseReasoningFileEnvelope(content, filename || "board.reasoning.json");
      const dataUrl = envelope ? renderWhiteboardEnvelopeFallbackDataUrl(envelope, false) : null;
      whiteboardThumbCache.set(url, dataUrl);
      while (whiteboardThumbCache.size > 48) {
        const firstKey = whiteboardThumbCache.keys().next().value;
        if (firstKey !== undefined) whiteboardThumbCache.delete(firstKey);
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

function WhiteboardPickerThumb({ url, filename }: { url: string; filename: string }) {
  const [dataUrl, setDataUrl] = React.useState<string | null>(
    () => whiteboardThumbCache.get(url) ?? null,
  );
  React.useEffect(() => {
    let active = true;
    void loadWhiteboardThumb(url, filename).then((next) => {
      if (active) setDataUrl(next);
    });
    return () => {
      active = false;
    };
  }, [filename, url]);

  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt=""
        draggable={false}
        decoding="async"
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          background: "var(--openbot-bg-grouped, var(--muted, #f5f5f7))",
        }}
      />
    );
  }
  return <KindCoverThumb kind="whiteboard" isChinese />;
}

function KindCoverThumb({ kind, isChinese }: { kind: UnifiedResourceKind; isChinese: boolean }) {
  const label = unifiedResourceKindLabel(kind, isChinese);
  const icon = (() => {
    switch (kind) {
      case "image":
        return <ImageIcon size={26} strokeWidth={1.75} />;
      case "video":
        return <Film size={26} strokeWidth={1.75} />;
      case "audio":
        return <Music size={26} strokeWidth={1.75} />;
      case "webpage":
        return <Globe size={26} strokeWidth={1.75} />;
      case "slides":
        return <Presentation size={26} strokeWidth={1.75} />;
      case "whiteboard":
        return <Layers size={26} strokeWidth={1.75} />;
      case "text":
        return <FileText size={26} strokeWidth={1.75} />;
      default:
        return <FileCode2 size={26} strokeWidth={1.75} />;
    }
  })();
  return (
    <span className="loom-picker-kind-cover" data-kind={kind}>
      {icon}
      <span className="loom-picker-kind-badge">{label}</span>
    </span>
  );
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function extensionForMime(mime: string, fallbackName: string): string {
  const lowerName = fallbackName.toLowerCase();
  if (/\.[a-z0-9]{2,5}$/i.test(lowerName)) return "";
  if (mime.includes("jpeg")) return ".jpg";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("gif")) return ".gif";
  if (mime.includes("png")) return ".png";
  if (mime.includes("mp4")) return ".mp4";
  if (mime.includes("webm")) return ".webm";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("html")) return ".html";
  if (mime.includes("markdown")) return ".md";
  if (mime.includes("text/")) return ".txt";
  return "";
}

async function fetchUrlAsFile(
  url: string,
  name: string,
  fallbackMime = "application/octet-stream",
  locale?: string | null,
): Promise<File> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(
      pickLocaleText(
        locale,
        `读取资源失败：${name} (${response.status})`,
        `Failed to load resource: ${name} (${response.status})`,
      ),
    );
  }
  const blob = await response.blob();
  const mime = blob.type || fallbackMime;
  const ext = extensionForMime(mime, name);
  const safeName = `${name.trim() || "resource"}${ext}`;
  return new File([blob], safeName, { type: mime, lastModified: Date.now() });
}

function isVisibleWorkspaceFile(filePath: string): boolean {
  const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((segment) => segment.startsWith("."))) return false;
  if (/\.reasoning\.preview(?:\.v\d+)?\.png$/i.test(filePath)) return false;
  if (/\.timeline\.json$/i.test(filePath)) return false;
  if (/\.source\.json$/i.test(filePath)) return false;
  return true;
}

function buildAgentFilterItems(
  agents: readonly { readonly id: string; readonly name: string }[],
  currentAgentId: string,
  isChinese: boolean,
): readonly { value: string; label: string }[] {
  const ordered = [
    ...agents.filter((agent) => agent.id === currentAgentId),
    ...agents.filter((agent) => agent.id !== currentAgentId),
  ];
  const entries =
    ordered.length > 0
      ? ordered
      : [{ id: currentAgentId, name: isChinese ? "当前智能体" : "Current bot" }];
  return [
    { value: "all", label: isChinese ? "全部智能体" : "All bots" },
    ...entries.map((agent) => ({
      value: agent.id,
      label:
        agent.id === currentAgentId && ordered.length > 0
          ? `${agent.name}${isChinese ? "（当前）" : " (Current)"}`
          : agent.name,
    })),
  ];
}

function useCatalogData(
  open: boolean,
  backend: LoomCanvasBackend,
  options: { loadWorkspace?: boolean; agentId?: string },
) {
  const [personalAssets, setPersonalAssets] = React.useState<readonly LoomPersonalAssetItem[]>([]);
  const [agents, setAgents] = React.useState<
    readonly { readonly id: string; readonly name: string }[]
  >([]);
  const [libraryFiles, setLibraryFiles] = React.useState<readonly LoomLibraryFileItem[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = React.useState<readonly LoomCanvasFileInfo[]>([]);
  const [loadingPersonal, setLoadingPersonal] = React.useState(false);
  const [loadingLibrary, setLoadingLibrary] = React.useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let active = true;

    if (backend.listAgents) {
      void backend
        .listAgents()
        .then((list) => {
          if (active) setAgents(list ?? []);
        })
        .catch(() => {
          if (active) setAgents([]);
        });
    } else {
      setAgents([]);
    }

    if (backend.listPersonalAssets) {
      setLoadingPersonal(true);
      void backend
        .listPersonalAssets()
        .then((res) => {
          if (!active) return;
          setPersonalAssets(
            (res.assets ?? []).filter((item) => item.kind !== "folder" && !item.deletedAt),
          );
        })
        .catch(() => {
          if (active) {
            setPersonalAssets([]);
          }
        })
        .finally(() => {
          if (active) setLoadingPersonal(false);
        });
    } else {
      setPersonalAssets([]);
    }

    if (backend.listLibraryFiles) {
      setLoadingLibrary(true);
      void backend
        .listLibraryFiles()
        .then((rows) => {
          if (!active) return;
          setLibraryFiles(rows ?? []);
        })
        .catch(() => {
          if (active) setLibraryFiles([]);
        })
        .finally(() => {
          if (active) setLoadingLibrary(false);
        });
    } else {
      setLibraryFiles([]);
    }

    if (options.loadWorkspace && options.agentId) {
      setLoadingWorkspace(true);
      void backend
        .listFiles(options.agentId)
        .then((rows) => {
          if (!active) return;
          setWorkspaceFiles(
            dedupeProjectFiles(
              [...(rows ?? [])].filter((file) => isVisibleWorkspaceFile(file.path)),
            )
              .map((entry) => entry.file)
              .sort((left, right) => right.mtimeMs - left.mtimeMs),
          );
        })
        .catch(() => {
          if (active) setWorkspaceFiles([]);
        })
        .finally(() => {
          if (active) setLoadingWorkspace(false);
        });
    } else {
      setWorkspaceFiles([]);
    }

    return () => {
      active = false;
    };
  }, [backend, open, options.agentId, options.loadWorkspace]);

  return {
    personalAssets,
    agents,
    libraryFiles,
    workspaceFiles,
    loadingPersonal,
    loadingLibrary,
    loadingWorkspace,
  };
}

function UnifiedGrid({
  items,
  selectedIds,
  onToggle,
  emptyText,
  isChinese,
  aspect = "square",
}: {
  items: readonly UnifiedGridCardItem[];
  selectedIds: readonly string[];
  onToggle: (id: string) => void;
  emptyText: string;
  isChinese: boolean;
  aspect?: "square" | "wide";
}) {
  if (!items.length) {
    return (
      <div className="minimax-resource-results is-grid">
        <div className="minimax-resource-empty">{emptyText}</div>
      </div>
    );
  }
  return (
    <div className={`minimax-resource-results is-grid${aspect === "wide" ? " is-library" : ""}`}>
      {items.map((item) => {
        const checked = selectedIds.includes(item.id);
        return (
          <button
            key={item.id}
            type="button"
            className={checked ? "is-selected" : undefined}
            aria-pressed={checked}
            onClick={() => onToggle(item.id)}
          >
            <span
              className={`minimax-resource-thumb${aspect === "wide" ? " is-artifact-template" : ""}`}
            >
              {item.kind === "image" && item.previewUrl ? (
                <img
                  src={item.previewUrl}
                  alt=""
                  draggable={false}
                  loading="lazy"
                  decoding="async"
                />
              ) : item.kind === "video" && item.previewUrl ? (
                <video src={item.previewUrl} muted preload="metadata" playsInline />
              ) : item.kind === "whiteboard" && item.whiteboardUrl ? (
                <WhiteboardPickerThumb
                  url={item.whiteboardUrl}
                  filename={item.whiteboardFilename || item.name}
                />
              ) : (item.kind === "webpage" || item.kind === "slides") &&
                (item.htmlSourceUrl || item.cachedThumbnailUrl) ? (
                <StaticHtmlThumb
                  cacheKey={item.htmlCacheKey || item.htmlSourceUrl || item.id}
                  sourceUrl={item.htmlSourceUrl ?? null}
                  cachedThumbnailUrl={item.cachedThumbnailUrl ?? null}
                  isPresentation={item.kind === "slides"}
                  onPersist={item.onPersistThumb}
                  fallback={
                    <MiniDocumentThumb
                      title={item.name}
                      excerpt={item.excerpt}
                      badge={item.kind === "slides" ? "PPT" : "HTML"}
                    />
                  }
                />
              ) : item.pdfUrl ? (
                <PdfPageThumb fileUrl={item.pdfUrl} title={item.name} />
              ) : item.docBadge ? (
                <MiniDocumentThumb
                  title={item.name}
                  excerpt={item.excerpt}
                  badge={item.docBadge}
                  monospace={item.docMonospace}
                />
              ) : (
                <KindCoverThumb kind={item.kind} isChinese={isChinese} />
              )}
              {checked ? (
                <i aria-hidden="true">
                  <Check size={12} strokeWidth={1.75} />
                </i>
              ) : null}
            </span>
            <span className="minimax-resource-label" title={item.name}>
              <b>{item.name}</b>
              {item.meta ? <small>{item.meta}</small> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function UploadDropPanel({
  accept,
  multiple,
  applying,
  title,
  hint,
  error,
  onFiles,
}: {
  accept?: string;
  multiple: boolean;
  applying: boolean;
  title: string;
  hint: string;
  error: string;
  onFiles: (files: File[]) => void;
}) {
  const [dragOver, setDragOver] = React.useState(false);
  return (
    <>
      <label
        className={`minimax-resource-upload${dragOver ? " is-drag-over" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!applying) setDragOver(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDragOver(false);
          const dropped = Array.from(event.dataTransfer.files ?? []);
          if (dropped.length > 0 && !applying) {
            onFiles(multiple ? dropped : dropped.slice(0, 1));
          }
        }}
      >
        <Upload size={28} strokeWidth={1.75} aria-hidden="true" />
        <strong>{title}</strong>
        <span>{hint}</span>
        <input
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={applying}
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (picked.length > 0) onFiles(picked);
          }}
        />
      </label>
      {error ? (
        <div className="minimax-resource-upload-message" role="alert">
          {error}
        </div>
      ) : null}
    </>
  );
}

function FilterChipBar({
  ariaLabel,
  value,
  onChange,
  items,
}: {
  ariaLabel: string;
  value: string;
  onChange: (next: string) => void;
  items: readonly { value: string; label: string }[];
}) {
  if (items.length <= 1) return null;
  return (
    <div className="loom-picker-subfilters" role="tablist" aria-label={ariaLabel}>
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`loom-picker-chip${active ? " is-active" : ""}`}
            onClick={() => onChange(item.value)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function LoomUnifiedMediaPickerModal({
  props,
  ctx,
}: {
  props: Extract<CanvasAssetPickerProps, { kind: "media" }>;
  ctx: LoomAssetPickerContext;
}) {
  const isChinese = (ctx.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const acceptedKinds: readonly UnifiedResourceKind[] = props.acceptedKinds?.length
    ? props.acceptedKinds
    : ["image"];
  const mediaMode = acceptedKinds.some((kind) => kind !== "image");
  const libraryOnly = Boolean(props.libraryOnly);
  const hasPersonal = Boolean(ctx.backend.listPersonalAssets);
  const hasLibrary = Boolean(ctx.backend.listLibraryFiles);
  const hasLibraryTab = hasPersonal || hasLibrary;

  const resolveInitialTab = (): SourceTab => {
    if (libraryOnly) {
      return "library";
    }
    if (props.initialSource === "upload") return "upload";
    if (props.initialSource === "library") {
      return hasLibraryTab ? "library" : "canvas";
    }
    return "canvas";
  };

  const [tab, setTab] = React.useState<SourceTab>(resolveInitialTab);
  const [query, setQuery] = React.useState("");
  const [agentFilter, setAgentFilter] = React.useState("all");
  const [kindFilter, setKindFilter] = React.useState("all");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState("");

  const { personalAssets, agents, libraryFiles, loadingPersonal, loadingLibrary } = useCatalogData(
    props.open,
    ctx.backend,
    { loadWorkspace: false },
  );

  React.useEffect(() => {
    if (!props.open) return;
    setTab(resolveInitialTab());
    setQuery("");
    setAgentFilter("all");
    setKindFilter("all");
    setSelectedIds([]);
    setApplying(false);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, libraryOnly, props.initialSource]);

  const canvasItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return props.resources
      .filter((resource) => matchesAcceptedKinds(resource.kind ?? "image", acceptedKinds))
      .map((resource) => ({
        id: resource.id,
        name: resource.name,
        meta: mediaMode ? unifiedResourceKindLabel(resource.kind ?? "image", isChinese) : "",
        kind: resource.kind ?? "image",
        previewUrl: resource.src ?? null,
      }));
  }, [acceptedKinds, isChinese, mediaMode, props.resources]);

  const unlinkedLibraryFiles = React.useMemo(
    () => buildUnlinkedLibraryFiles(personalAssets, libraryFiles),
    [libraryFiles, personalAssets],
  );

  const personalItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return personalAssets
      .filter((asset) => {
        const kind = classifyPersonalAssetKind(asset);
        if (!matchesAcceptedKinds(kind, acceptedKinds)) return false;
        if (!matchesPickerAgentFilter(asset.source.projectId, agentFilter)) return false;
        return true;
      })
      .map((asset) => {
        const kind = classifyPersonalAssetKind(asset);
        const version = asset.versions.at(-1);
        const url = version ? personalAssetFileUrl(asset.id, version.id, asset.revision) : null;
        const isHtmlLike = kind === "webpage" || kind === "slides";
        const filename = version?.filename || asset.source?.filename || asset.name;
        const isDocLike = kind === "text" || kind === "file";
        return {
          id: asset.id,
          name: asset.name,
          meta: [unifiedResourceKindLabel(kind, isChinese), ...asset.tags.slice(0, 2)]
            .filter(Boolean)
            .join(" · "),
          kind,
          previewUrl: kind === "image" || kind === "video" ? url : null,
          whiteboardUrl: kind === "whiteboard" ? url : null,
          whiteboardFilename: version?.filename,
          htmlSourceUrl: isHtmlLike ? url : null,
          htmlCacheKey: isHtmlLike
            ? `pa:${asset.id}@${personalAssetThumbnailCacheKey(asset)}`
            : null,
          cachedThumbnailUrl: isHtmlLike ? (asset.thumbnailUrl ?? null) : null,
          excerpt: asset.description || null,
          docBadge: isDocLike ? formatMiniDocBadge(filename, version?.mime) : null,
          docMonospace: isDocLike ? isMonospaceDocFile(filename, version?.mime) : false,
          onPersistThumb:
            isHtmlLike && ctx.backend.savePersonalAssetThumbnail
              ? (dataUrl) =>
                  ctx.backend.savePersonalAssetThumbnail!({
                    assetId: asset.id,
                    cacheKey: personalAssetThumbnailCacheKey(asset),
                    dataUrl,
                  })
              : undefined,
        };
      });
  }, [acceptedKinds, agentFilter, ctx.backend, isChinese, personalAssets]);

  const personalTotalCount = React.useMemo(
    () =>
      personalAssets.filter((asset) =>
        matchesAcceptedKinds(classifyPersonalAssetKind(asset), acceptedKinds),
      ).length,
    [acceptedKinds, personalAssets],
  );

  const unlinkedLibraryTotalCount = React.useMemo(
    () =>
      unlinkedLibraryFiles.filter((file) =>
        matchesAcceptedKinds(classifyLibraryFileKind(file), acceptedKinds),
      ).length,
    [acceptedKinds, unlinkedLibraryFiles],
  );

  const libraryItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return unlinkedLibraryFiles
      .filter((file) => {
        if (!matchesAcceptedKinds(classifyLibraryFileKind(file), acceptedKinds)) return false;
        if (agentFilter !== "all" && (file.agentId || "") !== agentFilter) return false;
        return true;
      })
      .map((file) => {
        const kind = classifyLibraryFileKind(file);
        return {
          id: file.id,
          name: file.name,
          meta: [unifiedResourceKindLabel(kind, isChinese), file.conversationTitle ?? ""]
            .filter(Boolean)
            .join(" · "),
          kind,
          previewUrl: kind === "image" || kind === "video" ? file.previewUrl : null,
        };
      });
  }, [acceptedKinds, agentFilter, isChinese, unlinkedLibraryFiles]);

  const mergedLibraryItems = React.useMemo<UnifiedGridCardItem[]>(
    () => [...personalItems, ...libraryItems],
    [libraryItems, personalItems],
  );
  const mergedLibraryTotalCount = personalTotalCount + unlinkedLibraryTotalCount;

  const activeRawItems = tab === "canvas" ? canvasItems : mergedLibraryItems;

  const availableKindsInTab = React.useMemo(() => {
    const present = new Set(activeRawItems.map((item) => item.kind));
    return acceptedKinds.filter((kind) => present.has(kind));
  }, [acceptedKinds, activeRawItems]);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleItems = React.useMemo(() => {
    return activeRawItems.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (!normalizedQuery) return true;
      return `${item.name} ${item.meta} ${item.searchHint ?? ""}`
        .toLocaleLowerCase()
        .includes(normalizedQuery);
    });
  }, [activeRawItems, kindFilter, normalizedQuery]);

  const switchTab = (next: SourceTab) => {
    setTab(next);
    setSelectedIds([]);
    setKindFilter("all");
    setError("");
  };

  const toggle = (id: string) => {
    setError("");
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : props.singleSelection
          ? [id]
          : [...current, id],
    );
  };

  const applySelection = async () => {
    if (applying || selectedIds.length === 0) return;
    if (tab === "canvas") {
      props.onUseCanvas(selectedIds);
      props.onClose();
      return;
    }
    setApplying(true);
    setError("");
    try {
      if (tab === "library") {
        const chosenPersonal = personalAssets.filter((asset) => selectedIds.includes(asset.id));
        const chosenPersonalIds = new Set(chosenPersonal.map((asset) => asset.id));
        const chosenLibrary = unlinkedLibraryFiles.filter(
          (file) =>
            !chosenPersonalIds.has(file.id) &&
            selectedIds.includes(file.id) &&
            Boolean(file.previewUrl),
        );
        const personalFiles = await Promise.all(
          chosenPersonal.map((asset) => {
            const version = asset.versions.at(-1);
            const url = personalAssetFileUrl(asset.id, version?.id, asset.revision);
            return fetchUrlAsFile(
              url,
              version?.filename || asset.name,
              version?.mime || "image/png",
              ctx.locale,
            );
          }),
        );
        const personalMeta: ReferenceImageAsset[] = chosenPersonal.map((asset) => {
          const version = asset.versions.at(-1);
          const url = personalAssetFileUrl(asset.id, version?.id, asset.revision);
          return {
            id: asset.id,
            title: asset.name,
            business: "",
            businessLabel: "",
            styleId: "",
            styleName: "",
            prompt: asset.prompt?.text,
            posterUrl: url,
            originalUrl: url,
          };
        });
        const libraryConvertedFiles = await Promise.all(
          chosenLibrary.map((file) =>
            fetchUrlAsFile(file.previewUrl!, file.name, file.mimeType || "image/png", ctx.locale),
          ),
        );
        const libraryMeta: ReferenceImageAsset[] = chosenLibrary.map((file) => ({
          id: file.id,
          title: file.name,
          business: "",
          businessLabel: "",
          styleId: "",
          styleName: "",
          posterUrl: file.previewUrl || "",
          originalUrl: file.previewUrl || "",
        }));
        const accepted = await props.onUseLibrary(
          [...personalFiles, ...libraryConvertedFiles],
          [...personalMeta, ...libraryMeta],
        );
        if (accepted === false) {
          setApplying(false);
          return;
        }
        props.onClose();
        return;
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : isChinese
            ? "添加资源失败，请重试"
            : "Failed to add resource",
      );
      setApplying(false);
    }
  };

  const handleUpload = (files: File[]) => {
    if (!files.length || applying) return;
    setApplying(true);
    setError("");
    void Promise.resolve(props.onUpload(files))
      .then((accepted) => {
        if (accepted === false) {
          setError(isChinese ? "上传失败，请重试" : "Upload failed");
          return;
        }
        props.onClose();
      })
      .catch((reason) => {
        setError(
          reason instanceof Error
            ? reason.message
            : isChinese
              ? "上传失败，请重试"
              : "Upload failed",
        );
      })
      .finally(() => setApplying(false));
  };

  const title = libraryOnly
    ? isChinese
      ? "选择图片模板"
      : "Choose image template"
    : mediaMode
      ? isChinese
        ? "选择素材"
        : "Choose media"
      : isChinese
        ? "选择资源"
        : "Choose resource";

  const tabItems = [
    ...(!libraryOnly
      ? [
          {
            value: "canvas",
            label: (
              <>
                {isChinese ? "画布上的资源" : "On canvas"} <span>({canvasItems.length})</span>
              </>
            ),
          },
        ]
      : []),
    ...(hasLibraryTab
      ? [
          {
            value: "library",
            label: (
              <>
                {isChinese ? "资料库" : "Library"} <span>({mergedLibraryTotalCount})</span>
              </>
            ),
          },
        ]
      : []),
    ...(!libraryOnly
      ? [
          {
            value: "upload",
            label: isChinese ? "本地上传" : "Upload",
          },
        ]
      : []),
  ];

  const loadingAnyLibrary = (hasPersonal && loadingPersonal) || (hasLibrary && loadingLibrary);
  const emptyText =
    tab === "library"
      ? loadingAnyLibrary
        ? isChinese
          ? "正在读取资料库…"
          : "Loading library…"
        : normalizedQuery
          ? isChinese
            ? "资料库中没有匹配的资源"
            : "No matching resources in library"
          : isChinese
            ? "资料库里还没有匹配的资源，可先上传或保存卡片"
            : "No matching resources in library"
      : normalizedQuery
        ? isChinese
          ? "没有匹配的画布资源"
          : "No matching canvas resources"
        : isChinese
          ? "当前画布还没有可用的参考资源"
          : "No canvas resources yet";

  const dialogRenderer = props.renderDialog ?? ctx.renderDialog;
  const tabsRenderer = props.renderTabs ?? ctx.renderTabs;

  return (
    <>
      {dialogRenderer({
        open: props.open,
        onOpenChange: (next) => {
          if (!next) props.onClose();
        },
        className: "canvas-workbench minimax-resource-dialog",
        ariaLabelledBy: "loom-unified-resource-title",
        children: (
          <>
            <header className="minimax-resource-head">
              <h2 id="loom-unified-resource-title">{title}</h2>
              <button
                type="button"
                onClick={props.onClose}
                aria-label={isChinese ? "关闭选择资源" : "Close picker"}
              >
                <X size={18} />
              </button>
            </header>

            <div className="minimax-resource-sourcebar">
              {tabsRenderer({
                value: tab,
                onValueChange: (value) => switchTab(value as SourceTab),
                ariaLabel: isChinese ? "资源来源" : "Resource source",
                className: "minimax-resource-tabs",
                items: tabItems,
              })}
              {tab !== "upload" ? (
                <label className="minimax-resource-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder={isChinese ? "搜索资源..." : "Search resources..."}
                  />
                </label>
              ) : null}
            </div>

            {tab === "library" ? (
              <FilterChipBar
                ariaLabel={isChinese ? "按智能体筛选" : "Filter by bot"}
                value={agentFilter}
                onChange={(next) => {
                  setAgentFilter(next);
                  setSelectedIds([]);
                }}
                items={buildAgentFilterItems(agents, ctx.agentId, isChinese)}
              />
            ) : null}

            {tab !== "upload" && mediaMode && availableKindsInTab.length > 1 ? (
              <FilterChipBar
                ariaLabel={isChinese ? "资源类型" : "Resource type"}
                value={kindFilter}
                onChange={setKindFilter}
                items={[
                  { value: "all", label: isChinese ? "全部类型" : "All types" },
                  ...availableKindsInTab.map((kind) => ({
                    value: kind,
                    label: unifiedResourceKindLabel(kind, isChinese),
                  })),
                ]}
              />
            ) : null}

            {tab !== "upload" ? (
              <UnifiedGrid
                items={visibleItems}
                selectedIds={selectedIds}
                onToggle={toggle}
                emptyText={emptyText}
                isChinese={isChinese}
              />
            ) : (
              <UploadDropPanel
                accept={acceptedKinds.map((kind) => `${kind}/*`).join(",")}
                multiple={!props.singleSelection}
                applying={applying}
                title={
                  applying
                    ? isChinese
                      ? "正在添加…"
                      : "Adding…"
                    : isChinese
                      ? "点击或拖拽上传本地文件"
                      : "Click or drop local files"
                }
                hint={
                  mediaMode
                    ? isChinese
                      ? "支持图片、视频、音频，可一次选择多个文件"
                      : "Supports images, video, and audio"
                    : isChinese
                      ? "支持 PNG、JPG、WebP 等图片格式"
                      : "Supports PNG, JPG, WebP images"
                }
                error={error}
                onFiles={handleUpload}
              />
            )}

            {tab !== "upload" && error ? (
              <div className="minimax-resource-library-message" role="alert">
                {error}
              </div>
            ) : null}

            <footer className="minimax-resource-actions">
              <button type="button" onClick={props.onClose}>
                {isChinese ? "取消" : "Cancel"}
              </button>
              {tab !== "upload" ? (
                <button
                  type="button"
                  className="is-primary"
                  disabled={selectedIds.length === 0 || applying}
                  onClick={() => void applySelection()}
                >
                  {applying
                    ? isChinese
                      ? "处理中…"
                      : "Applying…"
                    : isChinese
                      ? `使用 ${selectedIds.length} 项`
                      : `Use ${selectedIds.length}`}
                </button>
              ) : null}
            </footer>
          </>
        ),
      })}
    </>
  );
}

function LoomArtifactTemplateModal({
  props,
  ctx,
}: {
  props: Extract<CanvasAssetPickerProps, { kind: "artifact" }>;
  ctx: LoomAssetPickerContext;
}) {
  const isChinese = (ctx.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const hasPersonal = Boolean(ctx.backend.listPersonalAssets);
  const hasLibrary = Boolean(ctx.backend.listLibraryFiles);

  const [tab, setTab] = React.useState<"library">("library");
  const [query, setQuery] = React.useState("");
  const [agentFilter, setAgentFilter] = React.useState("all");
  const [selectedId, setSelectedId] = React.useState<string>(props.selectedId ?? "");
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState("");

  const { personalAssets, agents, libraryFiles, loadingPersonal, loadingLibrary } = useCatalogData(
    props.open,
    ctx.backend,
    { loadWorkspace: false },
  );

  React.useEffect(() => {
    if (!props.open) return;
    setTab("library");
    setQuery("");
    setAgentFilter("all");
    setSelectedId(props.selectedId ?? "");
    setApplying(false);
    setError("");
  }, [props.open, props.selectedId]);

  const unlinkedLibraryFiles = React.useMemo(
    () => buildUnlinkedLibraryFiles(personalAssets, libraryFiles),
    [libraryFiles, personalAssets],
  );

  const personalItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return personalAssets
      .filter((asset) => {
        const kind = classifyPersonalAssetKind(asset);
        if (!matchesTemplateMode(kind, props.mode)) return false;
        if (!matchesPickerAgentFilter(asset.source.projectId, agentFilter)) return false;
        return true;
      })
      .map((asset) => {
        const kind = classifyPersonalAssetKind(asset);
        const version = asset.versions.at(-1);
        const url = version ? personalAssetFileUrl(asset.id, version.id, asset.revision) : null;
        const isHtmlLike = kind === "webpage" || kind === "slides";
        const filename = version?.filename || asset.source?.filename || asset.name;
        return {
          id: asset.id,
          name: asset.name,
          meta: [unifiedResourceKindLabel(kind, isChinese), ...asset.tags.slice(0, 2)]
            .filter(Boolean)
            .join(" · "),
          kind,
          htmlSourceUrl: isHtmlLike ? url : null,
          htmlCacheKey: isHtmlLike
            ? `pa:${asset.id}@${personalAssetThumbnailCacheKey(asset)}`
            : null,
          cachedThumbnailUrl: isHtmlLike ? (asset.thumbnailUrl ?? null) : null,
          excerpt: asset.description || null,
          docBadge: kind === "text" ? formatMiniDocBadge(filename, version?.mime) : null,
          docMonospace: kind === "text" ? isMonospaceDocFile(filename, version?.mime) : false,
          onPersistThumb:
            isHtmlLike && ctx.backend.savePersonalAssetThumbnail
              ? (dataUrl) =>
                  ctx.backend.savePersonalAssetThumbnail!({
                    assetId: asset.id,
                    cacheKey: personalAssetThumbnailCacheKey(asset),
                    dataUrl,
                  })
              : undefined,
        };
      });
  }, [agentFilter, ctx.backend, isChinese, personalAssets, props.mode]);

  const personalCount = React.useMemo(
    () =>
      personalAssets.filter((asset) =>
        matchesTemplateMode(classifyPersonalAssetKind(asset), props.mode),
      ).length,
    [personalAssets, props.mode],
  );

  const unlinkedTemplateCount = React.useMemo(
    () =>
      unlinkedLibraryFiles.filter((file) =>
        matchesTemplateMode(classifyLibraryFileKind(file), props.mode),
      ).length,
    [props.mode, unlinkedLibraryFiles],
  );

  const libraryItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return unlinkedLibraryFiles
      .filter((file) => {
        if (!matchesTemplateMode(classifyLibraryFileKind(file), props.mode)) return false;
        if (agentFilter !== "all" && (file.agentId || "") !== agentFilter) return false;
        return true;
      })
      .map((file) => {
        const kind = classifyLibraryFileKind(file);
        return {
          id: file.id,
          name: file.name,
          meta: [unifiedResourceKindLabel(kind, isChinese), file.conversationTitle ?? ""]
            .filter(Boolean)
            .join(" · "),
          kind,
        };
      });
  }, [agentFilter, isChinese, props.mode, unlinkedLibraryFiles]);

  const mergedTemplateItems = React.useMemo<UnifiedGridCardItem[]>(
    () => [...personalItems, ...libraryItems],
    [libraryItems, personalItems],
  );
  const totalTemplateCount = personalCount + unlinkedTemplateCount;

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleItems = React.useMemo(() => {
    if (!normalizedQuery) return mergedTemplateItems;
    return mergedTemplateItems.filter((item) =>
      `${item.name} ${item.meta}`.toLocaleLowerCase().includes(normalizedQuery),
    );
  }, [mergedTemplateItems, normalizedQuery]);

  const applyTemplate = async () => {
    if (!selectedId || applying) return;
    setApplying(true);
    setError("");
    try {
      let template: PresentationTemplateReference | null = null;
      const asset = personalAssets.find((item) => item.id === selectedId);
      if (asset) {
        const version = asset.versions.at(-1);
        const url = personalAssetFileUrl(asset.id, version?.id, asset.revision);
        let prompt = asset.prompt?.text || asset.description || "";
        let referencePath = "";
        if (ctx.backend.usePersonalAssetInWorkspace) {
          const used = await ctx.backend.usePersonalAssetInWorkspace({
            assetId: asset.id,
            agentId: ctx.agentId,
          });
          referencePath = used.file.path;
          ctx.onFilesMutated?.();
        }
        if (!prompt && version && version.size <= 512 * 1024) {
          const response = await fetch(url, { cache: "no-store" });
          if (response.ok) {
            const rawText = await response.text();
            prompt = rawText.slice(0, 6000);
          }
        }
        template = {
          id: asset.id,
          title: asset.name,
          description:
            asset.description ||
            unifiedResourceKindLabel(classifyPersonalAssetKind(asset), isChinese),
          category: asset.tags[0] || (isChinese ? "资料库" : "Library"),
          posterUrl: "",
          referencePath,
          prompt,
        };
      } else {
        const file = unlinkedLibraryFiles.find((item) => item.id === selectedId);
        if (!file?.previewUrl)
          throw new Error(isChinese ? "无法读取该资料库文件" : "Cannot read library file");
        const response = await fetch(file.previewUrl, { cache: "no-store" });
        if (!response.ok) {
          throw new Error(
            isChinese
              ? `读取模板失败 (${response.status})`
              : `Failed to load template (${response.status})`,
          );
        }
        const content = await response.text();
        const targetPath = toSafeWorkspaceImportPath("inputs/templates", file.name);
        const written = await ctx.backend.writeFile({
          agentId: ctx.agentId,
          path: targetPath,
          text: content,
        });
        ctx.onFilesMutated?.();
        template = {
          id: file.id,
          title: file.name,
          description: file.conversationTitle || (isChinese ? "来自资料库" : "From library"),
          category: isChinese ? "资料库" : "Library",
          posterUrl: "",
          referencePath: written.path,
          prompt: content.slice(0, 6000),
        };
      }
      if (template) {
        props.onSelect(template);
        props.onClose();
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : isChinese
            ? "应用模板失败"
            : "Failed to apply template",
      );
      setApplying(false);
    }
  };

  const dialogRenderer = props.renderDialog ?? ctx.renderDialog;
  const tabsRenderer = props.renderTabs ?? ctx.renderTabs;

  return (
    <>
      {dialogRenderer({
        open: props.open,
        onOpenChange: (next) => {
          if (!next) props.onClose();
        },
        className: "canvas-workbench minimax-resource-dialog",
        ariaLabelledBy: "loom-artifact-template-title",
        children: (
          <>
            <header className="minimax-resource-head">
              <h2 id="loom-artifact-template-title">
                {isChinese
                  ? `选择${props.artifactLabel}模板`
                  : `Choose ${props.artifactLabel} template`}
              </h2>
              <button
                type="button"
                onClick={props.onClose}
                aria-label={isChinese ? "关闭模板选择" : "Close"}
              >
                <X size={18} />
              </button>
            </header>

            <div className="minimax-resource-sourcebar">
              {tabsRenderer({
                value: tab,
                onValueChange: () => {
                  setTab("library");
                  setSelectedId("");
                  setError("");
                },
                ariaLabel: isChinese ? "模板来源" : "Template source",
                className: "minimax-resource-tabs",
                items: [
                  ...(hasPersonal || hasLibrary
                    ? [
                        {
                          value: "library",
                          label: (
                            <>
                              {isChinese ? "资料库" : "Library"} <span>({totalTemplateCount})</span>
                            </>
                          ),
                        },
                      ]
                    : []),
                ],
              })}
              <label className="minimax-resource-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  placeholder={
                    isChinese ? `搜索${props.artifactLabel}模板...` : "Search templates..."
                  }
                />
              </label>
            </div>

            <FilterChipBar
              ariaLabel={isChinese ? "按智能体筛选" : "Filter by bot"}
              value={agentFilter}
              onChange={(next) => {
                setAgentFilter(next);
                setSelectedId("");
              }}
              items={buildAgentFilterItems(agents, ctx.agentId, isChinese)}
            />

            <UnifiedGrid
              items={visibleItems}
              selectedIds={selectedId ? [selectedId] : []}
              onToggle={(id) => setSelectedId((current) => (current === id ? "" : id))}
              aspect="wide"
              isChinese={isChinese}
              emptyText={
                loadingPersonal || loadingLibrary
                  ? isChinese
                    ? "正在读取资料库…"
                    : "Loading…"
                  : isChinese
                    ? `资料库里还没有可复用的${props.artifactLabel}文件`
                    : "No matching templates in library"
              }
            />

            {error ? (
              <div className="minimax-resource-library-message" role="alert">
                {error}
              </div>
            ) : null}

            <footer className="minimax-resource-actions">
              <button type="button" onClick={props.onClose}>
                {isChinese ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!selectedId || applying}
                onClick={() => void applyTemplate()}
              >
                {applying
                  ? isChinese
                    ? "加载中…"
                    : "Loading…"
                  : isChinese
                    ? "使用模板"
                    : "Use template"}
              </button>
            </footer>
          </>
        ),
      })}
    </>
  );
}

function LoomDesignSystemPickerModal({
  props,
  ctx,
}: {
  props: Extract<CanvasAssetPickerProps, { kind: "design-system" }>;
  ctx: LoomAssetPickerContext;
}) {
  const isChinese = (ctx.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const [query, setQuery] = React.useState("");
  const deferredQuery = React.useDeferredValue(query.trim());
  const [sourceTab, setSourceTab] = React.useState<"all" | "custom" | "preset">("all");
  const [toneFilter, setToneFilter] = React.useState<"all" | "light" | "dark">("all");
  const [pendingId, setPendingId] = React.useState(props.selectedId ?? "");
  const [assets, setAssets] = React.useState<readonly DesignSystemAssetSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(false);
  const [tabCounts, setTabCounts] = React.useState<{ all: number; custom: number; preset: number }>(
    {
      all: 0,
      custom: 0,
      preset: 0,
    },
  );
  const [errorMessage, setErrorMessage] = React.useState("");
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);
  const reqSeqRef = React.useRef(0);
  const loadingMoreRef = React.useRef(false);
  const assetsLenRef = React.useRef(0);
  assetsLenRef.current = assets.length;

  React.useEffect(() => {
    if (!props.open) {
      setQuery("");
      setSourceTab("all");
      setToneFilter("all");
      setPendingId(props.selectedId ?? "");
      return;
    }
    setPendingId(props.selectedId ?? "");
    let active = true;
    void fetch("/api/loom/design-systems?scope=library", {
      cache: "no-store",
      credentials: "include",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { assets?: DesignSystemAssetSummary[] } | null) => {
        if (!active || !payload) return;
        const custom = Array.isArray(payload.assets)
          ? payload.assets.filter((item) => !item.isPreset).length
          : 0;
        setTabCounts((prev) => ({ ...prev, custom, all: custom + prev.preset }));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [props.open, props.selectedId]);

  const buildSearchUrl = React.useCallback(
    (offset: number) => {
      const qs = new URLSearchParams();
      const apiScope =
        sourceTab === "custom" ? "library" : sourceTab === "preset" ? "market" : "all";
      qs.set("scope", apiScope);
      if (deferredQuery) qs.set("q", deferredQuery);
      if (toneFilter !== "all") qs.set("tone", toneFilter);
      qs.set("offset", String(offset));
      qs.set("limit", "36");
      qs.set("includeCounts", "0");
      return `/api/loom/design-systems/search?${qs.toString()}`;
    },
    [deferredQuery, sourceTab, toneFilter],
  );

  React.useEffect(() => {
    if (!props.open) return;
    const seq = ++reqSeqRef.current;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setLoading(true);
    setErrorMessage("");
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    const apiScope = sourceTab === "custom" ? "library" : sourceTab === "preset" ? "market" : "all";
    void fetch(buildSearchUrl(0), { cache: "no-store", credentials: "include" })
      .then(async (res) => {
        if (!res.ok)
          throw new Error(isChinese ? "设计资产库加载失败" : "Could not load design assets");
        const payload = (await res.json()) as {
          items?: DesignSystemAssetSummary[];
          catalogTotal?: number;
          hasMore?: boolean;
        };
        if (reqSeqRef.current !== seq) return;
        const items = Array.isArray(payload.items) ? payload.items : [];
        setAssets(items);
        setHasMore(Boolean(payload.hasMore));
        if (!deferredQuery && toneFilter === "all" && typeof payload.catalogTotal === "number") {
          const catTotal = payload.catalogTotal;
          setTabCounts((prev) => {
            if (apiScope === "library") {
              return { ...prev, custom: catTotal, all: catTotal + prev.preset };
            }
            if (apiScope === "market") {
              return { ...prev, preset: catTotal, all: prev.custom + catTotal };
            }
            const preset = Math.max(0, catTotal - prev.custom);
            return { all: catTotal, custom: prev.custom, preset };
          });
        }
      })
      .catch((err) => {
        if (reqSeqRef.current === seq) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : isChinese
                ? "设计资产库加载失败"
                : "Could not load design assets",
          );
        }
      })
      .finally(() => {
        if (reqSeqRef.current === seq) setLoading(false);
      });
  }, [buildSearchUrl, deferredQuery, isChinese, props.open, sourceTab, toneFilter]);

  const loadMore = React.useCallback(() => {
    if (!props.open || !hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const seq = reqSeqRef.current;
    void fetch(buildSearchUrl(assetsLenRef.current), { cache: "no-store", credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { items?: DesignSystemAssetSummary[]; hasMore?: boolean } | null) => {
        if (!payload || reqSeqRef.current !== seq) return;
        const incoming = Array.isArray(payload.items) ? payload.items : [];
        setAssets((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const fresh = incoming.filter((x) => !seen.has(x.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
        setHasMore(Boolean(payload.hasMore) && incoming.length > 0);
      })
      .catch(() => undefined)
      .finally(() => {
        if (reqSeqRef.current === seq) {
          setLoadingMore(false);
          loadingMoreRef.current = false;
        }
      });
  }, [buildSearchUrl, hasMore, props.open]);

  const counts = tabCounts;
  const visibleAssets = assets;

  React.useEffect(() => {
    if (!props.open || !hasMore || loading || loadingMore) return;
    const root = scrollContainerRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      { root, rootMargin: "320px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [assets.length, hasMore, loadMore, loading, loadingMore, props.open]);

  const selectedAsset = React.useMemo(
    () => assets.find((item) => item.id === pendingId) ?? null,
    [assets, pendingId],
  );

  const swatchesOf = (item: DesignSystemAssetSummary): string[] => {
    const raw =
      item.previewTheme?.dots && item.previewTheme.dots.length > 0
        ? item.previewTheme.dots
        : item.previewSwatches.map((s) => s.value);
    const clean = raw.filter((v) => /^#[0-9a-f]{3,8}$/i.test(v));
    return clean.length > 0 ? clean.slice(0, 4) : ["#141518", "#6C727B", "#F5F5F7", "#FFFFFF"];
  };

  const commitSelection = (asset: DesignSystemAssetSummary | null) => {
    if (!asset) {
      props.onSelect(null);
      props.onClose();
      return;
    }
    const chosen: CanvasDesignSystemReference = {
      id: asset.id,
      title: asset.name,
      category: asset.isPreset
        ? isChinese
          ? "官方精选"
          : "Curated"
        : isChinese
          ? "我的提取"
          : "My Extracted",
      summary: asset.description,
      swatches: swatchesOf(asset),
    };
    props.onSelect(chosen);
    props.onClose();
  };

  const dialogRenderer = props.renderDialog ?? ctx.renderDialog;
  const tabsRenderer = ctx.renderTabs;
  const hadSelection = Boolean(props.selectedId);

  return (
    <>
      {dialogRenderer({
        open: props.open,
        onOpenChange: (next) => {
          if (!next) props.onClose();
        },
        className: "canvas-workbench minimax-resource-dialog",
        ariaLabelledBy: "loom-design-system-title",
        children: (
          <>
            <header className="minimax-resource-head">
              <h2 id="loom-design-system-title">
                {isChinese ? "选择设计规范" : "Choose design system"}
              </h2>
              <button
                type="button"
                onClick={props.onClose}
                aria-label={isChinese ? "关闭设计规范" : "Close"}
              >
                <X size={18} />
              </button>
            </header>

            <div className="minimax-resource-sourcebar">
              {tabsRenderer({
                value: sourceTab,
                onValueChange: (next) => {
                  setSourceTab((next as "all" | "custom" | "preset") || "all");
                },
                ariaLabel: isChinese ? "设计规范来源" : "Design system source",
                className: "minimax-resource-tabs",
                items: [
                  {
                    value: "all",
                    label: (
                      <>
                        {isChinese ? "全部" : "All"} <span>({counts.all})</span>
                      </>
                    ),
                  },
                  {
                    value: "custom",
                    label: (
                      <>
                        {isChinese ? "我的提取" : "My Extracted"} <span>({counts.custom})</span>
                      </>
                    ),
                  },
                  {
                    value: "preset",
                    label: (
                      <>
                        {isChinese ? "官方精选" : "Curated"} <span>({counts.preset})</span>
                      </>
                    ),
                  },
                ],
              })}
              <label className="minimax-resource-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  placeholder={isChinese ? "搜索设计规范…" : "Search design systems…"}
                />
              </label>
            </div>

            <FilterChipBar
              ariaLabel={isChinese ? "按明暗筛选" : "Filter by tone"}
              value={toneFilter}
              onChange={(next) => setToneFilter((next as "all" | "light" | "dark") || "all")}
              items={[
                { value: "all", label: isChinese ? "全部" : "All" },
                { value: "light", label: isChinese ? "浅色" : "Light" },
                { value: "dark", label: isChinese ? "暗黑" : "Dark" },
              ]}
            />

            {visibleAssets.length === 0 ? (
              <div className="minimax-resource-results is-grid is-library">
                <div className="minimax-resource-empty">
                  {loading
                    ? isChinese
                      ? "正在读取设计资产库…"
                      : "Loading design assets…"
                    : errorMessage ||
                      (isChinese ? "没有匹配的设计规范" : "No matching design systems")}
                </div>
              </div>
            ) : (
              <div
                ref={scrollContainerRef}
                onScroll={(event) => {
                  if (!hasMore || loadingMore) return;
                  const el = event.currentTarget;
                  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 360) {
                    loadMore();
                  }
                }}
                className="minimax-resource-results is-grid is-library"
                role="listbox"
                aria-label={isChinese ? "设计规范列表" : "Design systems"}
              >
                {visibleAssets.map((item) => {
                  const checked = pendingId === item.id;
                  const dots = swatchesOf(item);
                  const bg = item.previewTheme?.background || "#F5F5F7";
                  const ink = item.previewTheme?.ink || "#141518";
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={checked}
                      className={checked ? "is-selected" : undefined}
                      onClick={() => setPendingId((cur) => (cur === item.id ? "" : item.id))}
                      onDoubleClick={() => commitSelection(item)}
                    >
                      <span
                        className="minimax-resource-thumb is-artifact-template"
                        style={{ backgroundColor: bg }}
                      >
                        {item.coverImageUrl ? (
                          <img
                            src={item.coverImageUrl}
                            alt=""
                            draggable={false}
                            loading="lazy"
                            decoding="async"
                            style={{ objectPosition: "top" }}
                          />
                        ) : (
                          <span
                            className="loom-ds-picker-aa"
                            style={{
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: 30,
                              fontWeight: 600,
                              letterSpacing: "-0.04em",
                              color: ink,
                              fontFamily: `"${item.displayFont}", sans-serif`,
                            }}
                          >
                            Aa
                          </span>
                        )}
                        {checked ? (
                          <i aria-hidden="true">
                            <Check size={12} strokeWidth={1.75} />
                          </i>
                        ) : null}
                      </span>
                      <span className="minimax-resource-label" title={item.name}>
                        <b>{item.name}</b>
                        <span className="loom-ds-picker-meta-row">
                          <small>{item.displayFont}</small>
                          <span className="loom-ds-picker-dots" aria-hidden="true">
                            {dots.map((hex, idx) => (
                              <span key={`${item.id}:dot:${idx}`} style={{ background: hex }} />
                            ))}
                          </span>
                        </span>
                      </span>
                    </button>
                  );
                })}
                {hasMore ? (
                  <div ref={sentinelRef} className="loom-picker-sentinel" aria-hidden="true" />
                ) : null}
              </div>
            )}

            <footer className="minimax-resource-actions">
              {hadSelection ? (
                <button
                  type="button"
                  onClick={() => commitSelection(null)}
                  style={{ marginRight: "auto" }}
                >
                  {isChinese ? "清除规范" : "Clear"}
                </button>
              ) : null}
              <button type="button" onClick={props.onClose}>
                {isChinese ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="is-primary"
                disabled={!selectedAsset}
                onClick={() => commitSelection(selectedAsset)}
              >
                {isChinese ? "使用规范" : "Use system"}
              </button>
            </footer>
          </>
        ),
      })}
    </>
  );
}

export function renderLoomAssetPicker(
  props: CanvasAssetPickerProps,
  ctx: LoomAssetPickerContext,
): React.ReactNode {
  if (!props.open) return null;
  if (props.kind === "design-system") {
    return <LoomDesignSystemPickerModal props={props} ctx={ctx} />;
  }
  if (props.kind === "artifact") {
    return <LoomArtifactTemplateModal props={props} ctx={ctx} />;
  }
  return <LoomUnifiedMediaPickerModal props={props} ctx={ctx} />;
}

export function LoomTextReferenceModal({
  open,
  targetNodeId,
  shouldApply,
  onClose,
  ctx,
}: {
  open: boolean;
  targetNodeId: string | null;
  shouldApply: () => boolean;
  onClose: () => void;
  ctx: LoomAssetPickerContext;
}) {
  const isChinese = (ctx.locale ?? "zh-CN").toLowerCase().startsWith("zh");
  const hasPersonal = Boolean(ctx.backend.listPersonalAssets);
  const hasLibrary = Boolean(ctx.backend.listLibraryFiles);
  const hasLibraryTab = hasPersonal || hasLibrary;

  const [tab, setTab] = React.useState<SourceTab>("canvas");
  const [query, setQuery] = React.useState("");
  const [agentFilter, setAgentFilter] = React.useState("all");
  const [kindFilter, setKindFilter] = React.useState("all");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState("");

  const {
    personalAssets,
    agents,
    libraryFiles,
    workspaceFiles,
    loadingPersonal,
    loadingLibrary,
    loadingWorkspace,
  } = useCatalogData(open, ctx.backend, { loadWorkspace: true, agentId: ctx.agentId });

  React.useEffect(() => {
    if (!open) return;
    setTab("canvas");
    setQuery("");
    setAgentFilter("all");
    setKindFilter("all");
    setSelectedIds([]);
    setApplying(false);
    setError("");
  }, [open, targetNodeId]);

  const canvasItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return workspaceFiles.map((file) => {
      const kind = classifyWorkspaceFileKind(
        file.path,
        file.mimeType,
        Boolean(file.isPresentation),
      );
      const name = formatWorkspaceFileTitle(file);
      const url = `${buildLoomFileUrl(ctx.agentId, file.path, ctx.serverId)}?v=${Math.floor(file.mtimeMs)}`;
      const isHtmlLike = kind === "webpage" || kind === "slides";
      const pdf = isPdfFile(file.path, file.mimeType);
      const isDocLike = !pdf && (kind === "text" || kind === "file");
      return {
        id: file.path,
        name,
        searchHint: file.path,
        meta: unifiedResourceKindLabel(kind, isChinese),
        kind,
        previewUrl: kind === "image" || kind === "video" ? url : null,
        whiteboardUrl: kind === "whiteboard" ? url : null,
        whiteboardFilename: name,
        htmlSourceUrl: isHtmlLike ? url : null,
        htmlCacheKey: isHtmlLike
          ? `ws:${ctx.agentId}:${file.path}@${Math.floor(file.mtimeMs)}`
          : null,
        cachedThumbnailUrl: isHtmlLike ? (file.thumbnailUrl ?? null) : null,
        pdfUrl: pdf ? url : null,
        excerpt: file.excerpt ?? null,
        docBadge: isDocLike ? formatMiniDocBadge(file.path, file.mimeType) : null,
        docMonospace: isDocLike ? isMonospaceDocFile(file.path, file.mimeType) : false,
        onPersistThumb:
          isHtmlLike && ctx.backend.saveWorkspaceThumbnail
            ? (dataUrl) =>
                ctx.backend.saveWorkspaceThumbnail!({
                  agentId: ctx.agentId,
                  path: file.path,
                  mtimeMs: file.mtimeMs,
                  dataUrl,
                })
            : undefined,
      };
    });
  }, [ctx.agentId, ctx.backend, ctx.serverId, isChinese, workspaceFiles]);

  const unlinkedLibraryFiles = React.useMemo(
    () => buildUnlinkedLibraryFiles(personalAssets, libraryFiles),
    [libraryFiles, personalAssets],
  );

  const personalItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return personalAssets
      .filter((asset) => matchesPickerAgentFilter(asset.source.projectId, agentFilter))
      .map((asset) => {
        const kind = classifyPersonalAssetKind(asset);
        const version = asset.versions.at(-1);
        const url = version ? personalAssetFileUrl(asset.id, version.id, asset.revision) : null;
        const isHtmlLike = kind === "webpage" || kind === "slides";
        const filename = version?.filename || asset.source?.filename || asset.name;
        const isDocLike = kind === "text" || kind === "file";
        return {
          id: asset.id,
          name: asset.name,
          meta: [unifiedResourceKindLabel(kind, isChinese), ...asset.tags.slice(0, 2)]
            .filter(Boolean)
            .join(" · "),
          kind,
          previewUrl: kind === "image" || kind === "video" ? url : null,
          whiteboardUrl: kind === "whiteboard" ? url : null,
          whiteboardFilename: version?.filename,
          htmlSourceUrl: isHtmlLike ? url : null,
          htmlCacheKey: isHtmlLike
            ? `pa:${asset.id}@${personalAssetThumbnailCacheKey(asset)}`
            : null,
          cachedThumbnailUrl: isHtmlLike ? (asset.thumbnailUrl ?? null) : null,
          excerpt: asset.description || null,
          docBadge: isDocLike ? formatMiniDocBadge(filename, version?.mime) : null,
          docMonospace: isDocLike ? isMonospaceDocFile(filename, version?.mime) : false,
          onPersistThumb:
            isHtmlLike && ctx.backend.savePersonalAssetThumbnail
              ? (dataUrl) =>
                  ctx.backend.savePersonalAssetThumbnail!({
                    assetId: asset.id,
                    cacheKey: personalAssetThumbnailCacheKey(asset),
                    dataUrl,
                  })
              : undefined,
        };
      });
  }, [agentFilter, ctx.backend, isChinese, personalAssets]);

  const libraryItems = React.useMemo<UnifiedGridCardItem[]>(() => {
    return unlinkedLibraryFiles
      .filter((file) => agentFilter === "all" || (file.agentId || "") === agentFilter)
      .map((file) => {
        const kind = classifyLibraryFileKind(file);
        return {
          id: file.id,
          name: file.name,
          meta: [unifiedResourceKindLabel(kind, isChinese), file.conversationTitle ?? ""]
            .filter(Boolean)
            .join(" · "),
          kind,
          previewUrl: kind === "image" || kind === "video" ? file.previewUrl : null,
          whiteboardUrl: kind === "whiteboard" ? file.previewUrl : null,
          whiteboardFilename: file.name,
        };
      });
  }, [agentFilter, isChinese, unlinkedLibraryFiles]);

  const mergedLibraryItems = React.useMemo<UnifiedGridCardItem[]>(
    () => [...personalItems, ...libraryItems],
    [libraryItems, personalItems],
  );
  const mergedLibraryTotalCount = personalAssets.length + unlinkedLibraryFiles.length;

  const activeRawItems = tab === "canvas" ? canvasItems : mergedLibraryItems;

  const availableKinds = React.useMemo(() => {
    const order: readonly UnifiedResourceKind[] = [
      "image",
      "text",
      "whiteboard",
      "webpage",
      "slides",
      "video",
      "audio",
      "file",
    ];
    const present = new Set(activeRawItems.map((item) => item.kind));
    return order.filter((kind) => present.has(kind));
  }, [activeRawItems]);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleItems = React.useMemo(() => {
    return activeRawItems.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (!normalizedQuery) return true;
      return `${item.name} ${item.meta} ${item.searchHint ?? ""}`
        .toLocaleLowerCase()
        .includes(normalizedQuery);
    });
  }, [activeRawItems, kindFilter, normalizedQuery]);

  const dispatchReferenceLink = (payload: ProjectFileDragPayload): Promise<boolean> => {
    return new Promise((resolve) => {
      const detail: ProjectFileDragPayload &
        ProjectFileCanvasAddOptions & {
          onComplete: (success: boolean) => void;
        } = {
        ...payload,
        ...(targetNodeId ? { referenceTargetId: targetNodeId, shouldApply } : {}),
        onComplete: (success) => resolve(success),
      };
      window.dispatchEvent(new CustomEvent(PROJECT_FILE_ADD_TO_CANVAS_EVENT, { detail }));
    });
  };

  const applySelection = async () => {
    if (!targetNodeId || applying || selectedIds.length === 0) return;
    setApplying(true);
    setError("");
    try {
      let mutated = false;
      if (tab === "canvas") {
        const chosen = workspaceFiles.filter((file) => selectedIds.includes(file.path));
        for (const file of chosen) {
          const kind = classifyWorkspaceFileKind(
            file.path,
            file.mimeType,
            Boolean(file.isPresentation),
          );
          await dispatchReferenceLink({
            projectId: ctx.agentId,
            name: file.path,
            title: formatWorkspaceFileTitle(file),
            size: file.size,
            mtime: file.mtimeMs,
            kind: toProjectFileKindForCanvas(kind),
            mime: file.mimeType,
          });
        }
      } else if (tab === "library") {
        const chosenPersonal = personalAssets.filter((asset) => selectedIds.includes(asset.id));
        const chosenPersonalIds = new Set(chosenPersonal.map((asset) => asset.id));
        if (chosenPersonal.length > 0 && !ctx.backend.usePersonalAssetInWorkspace) {
          throw new Error(
            isChinese ? "当前环境不支持引用资料库文件" : "Cannot use library assets here",
          );
        }
        for (const asset of chosenPersonal) {
          const { file: rawFile } = await ctx.backend.usePersonalAssetInWorkspace!({
            assetId: asset.id,
            agentId: ctx.agentId,
          });
          const whiteboard = isWhiteboardPersonalAsset(asset);
          const file = whiteboard
            ? await materializeWhiteboardAssetFile(ctx.backend, ctx.agentId, asset, rawFile)
            : rawFile;
          mutated = true;
          const kind = classifyPersonalAssetKind(asset);
          await dispatchReferenceLink({
            projectId: ctx.agentId,
            name: file.path,
            size: file.size,
            mtime: file.mtimeMs,
            kind: toProjectFileKindForCanvas(kind),
            mime: file.mimeType,
            sourceAsset: {
              name: asset.name,
              kind: asset.kind,
              description: asset.description,
            },
          });
        }
        const chosenLibrary = unlinkedLibraryFiles.filter(
          (file) =>
            !chosenPersonalIds.has(file.id) &&
            selectedIds.includes(file.id) &&
            Boolean(file.previewUrl),
        );
        for (const item of chosenLibrary) {
          const response = await fetch(item.previewUrl!, { cache: "no-store" });
          if (!response.ok) {
            throw new Error(
              isChinese
                ? `读取资料库文件失败：${item.name}`
                : `Failed to load library file: ${item.name}`,
            );
          }
          const buffer = await response.arrayBuffer();
          const targetPath = toSafeWorkspaceImportPath("inputs/library", item.name);
          const written = await ctx.backend.writeFile({
            agentId: ctx.agentId,
            path: targetPath,
            base64: arrayBufferToBase64(buffer),
          });
          mutated = true;
          const kind = classifyLibraryFileKind(item);
          await dispatchReferenceLink({
            projectId: ctx.agentId,
            name: written.path,
            size: written.size,
            mtime: written.mtimeMs,
            kind: toProjectFileKindForCanvas(kind),
            mime: item.mimeType || written.mimeType,
          });
        }
      }
      if (mutated) ctx.onFilesMutated?.();
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : isChinese
            ? "引用资源失败，请重试"
            : "Failed to link resource",
      );
      setApplying(false);
    }
  };

  const handleUpload = async (files: File[]) => {
    if (!targetNodeId || !files.length || applying) return;
    setApplying(true);
    setError("");
    try {
      for (const file of files) {
        const buffer = await file.arrayBuffer();
        const targetPath = toSafeWorkspaceImportPath("inputs/uploads", file.name);
        const written = await ctx.backend.writeFile({
          agentId: ctx.agentId,
          path: targetPath,
          base64: arrayBufferToBase64(buffer),
        });
        const kind = classifyWorkspaceFileKind(file.name, file.type);
        await dispatchReferenceLink({
          projectId: ctx.agentId,
          name: written.path,
          size: written.size,
          mtime: written.mtimeMs,
          kind: toProjectFileKindForCanvas(kind),
          mime: file.type || written.mimeType,
        });
      }
      ctx.onFilesMutated?.();
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : isChinese ? "上传失败，请重试" : "Upload failed",
      );
      setApplying(false);
    }
  };

  if (!open || !targetNodeId) return null;

  const loadingAnyLibrary = (hasPersonal && loadingPersonal) || (hasLibrary && loadingLibrary);
  const emptyText =
    tab === "library"
      ? loadingAnyLibrary
        ? isChinese
          ? "正在读取资料库…"
          : "Loading library…"
        : isChinese
          ? "资料库里还没有匹配的文件"
          : "No matching library files"
      : loadingWorkspace
        ? isChinese
          ? "正在读取画布资源…"
          : "Loading canvas resources…"
        : isChinese
          ? "当前画布还没有可引用的资源"
          : "No canvas resources yet";

  return (
    <>
      {ctx.renderDialog({
        open,
        onOpenChange: (next) => {
          if (!next) onClose();
        },
        className: "canvas-workbench minimax-resource-dialog",
        ariaLabelledBy: "loom-text-reference-title",
        children: (
          <>
            <header className="minimax-resource-head">
              <h2 id="loom-text-reference-title">{isChinese ? "选择资源" : "Choose resource"}</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={isChinese ? "关闭选择资源" : "Close picker"}
              >
                <X size={18} />
              </button>
            </header>

            <div className="minimax-resource-sourcebar">
              {ctx.renderTabs({
                value: tab,
                onValueChange: (value) => {
                  setTab(value as SourceTab);
                  setSelectedIds([]);
                  setKindFilter("all");
                  setError("");
                },
                ariaLabel: isChinese ? "资源来源" : "Resource source",
                className: "minimax-resource-tabs",
                items: [
                  {
                    value: "canvas",
                    label: (
                      <>
                        {isChinese ? "画布上的资源" : "On canvas"}{" "}
                        <span>({canvasItems.length})</span>
                      </>
                    ),
                  },
                  ...(hasLibraryTab
                    ? [
                        {
                          value: "library",
                          label: (
                            <>
                              {isChinese ? "资料库" : "Library"}{" "}
                              <span>({mergedLibraryTotalCount})</span>
                            </>
                          ),
                        },
                      ]
                    : []),
                  { value: "upload", label: isChinese ? "本地上传" : "Upload" },
                ],
              })}

              {tab !== "upload" ? (
                <label className="minimax-resource-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder={isChinese ? "搜索资源..." : "Search resources..."}
                  />
                </label>
              ) : null}
            </div>

            {tab === "library" ? (
              <FilterChipBar
                ariaLabel={isChinese ? "按智能体筛选" : "Filter by bot"}
                value={agentFilter}
                onChange={(next) => {
                  setAgentFilter(next);
                  setSelectedIds([]);
                }}
                items={buildAgentFilterItems(agents, ctx.agentId, isChinese)}
              />
            ) : null}

            {tab !== "upload" && availableKinds.length > 1 ? (
              <FilterChipBar
                ariaLabel={isChinese ? "资源类型" : "Resource type"}
                value={kindFilter}
                onChange={setKindFilter}
                items={[
                  { value: "all", label: isChinese ? "全部" : "All" },
                  ...availableKinds.map((kind) => ({
                    value: kind,
                    label: unifiedResourceKindLabel(kind, isChinese),
                  })),
                ]}
              />
            ) : null}

            {tab !== "upload" ? (
              <UnifiedGrid
                items={visibleItems}
                selectedIds={selectedIds}
                onToggle={(id) =>
                  setSelectedIds((current) =>
                    current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
                  )
                }
                emptyText={emptyText}
                isChinese={isChinese}
              />
            ) : (
              <UploadDropPanel
                multiple
                applying={applying}
                title={
                  applying
                    ? isChinese
                      ? "正在上传并引用…"
                      : "Uploading…"
                    : isChinese
                      ? "点击或拖拽上传本地文件"
                      : "Click or drop local files"
                }
                hint={
                  isChinese
                    ? "支持图片、文档、网页、PPT、音视频等常见格式"
                    : "Supports images, documents, web pages, slides, video, and audio"
                }
                error={error}
                onFiles={(files) => void handleUpload(files)}
              />
            )}

            {tab !== "upload" && error ? (
              <div className="minimax-resource-library-message" role="alert">
                {error}
              </div>
            ) : null}

            <footer className="minimax-resource-actions">
              <button type="button" onClick={onClose}>
                {isChinese ? "取消" : "Cancel"}
              </button>
              {tab !== "upload" ? (
                <button
                  type="button"
                  className="is-primary"
                  disabled={selectedIds.length === 0 || applying}
                  onClick={() => void applySelection()}
                >
                  {applying
                    ? isChinese
                      ? "处理中…"
                      : "Applying…"
                    : isChinese
                      ? `使用 ${selectedIds.length} 项`
                      : `Use ${selectedIds.length}`}
                </button>
              ) : null}
            </footer>
          </>
        ),
      })}
    </>
  );
}
