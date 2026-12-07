import { Button } from "@loom/components";
import { Code, Download, ExternalLink, FileText, FolderOpen, Minus, Plus } from "lucide-react";
import React from "react";
import { type BlocksuiteDocHandle, mountBlocksuiteDocEditor, setBlocksuiteLocale } from "../blocksuite";
import { buildLoomFileUrl } from "../ipc-transport";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import {
  type LoomWorkspaceFileSyncPort,
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import {
  CopyIconButton,
  createReactPanelMount,
  type LoomPanelMountHandle,
  type LoomPanelToastAdapter,
  resolveSaveStatusLabel,
} from "./shared";

export interface LoomDocumentDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialMarkdown: string;
  locale?: string | undefined;
  allowExternalOpen?: boolean | undefined;
  rawMode?: boolean | undefined;
  onRawModeChange?: ((rawMode: boolean) => void) | undefined;
  fileSyncPort: LoomWorkspaceFileSyncPort;
  onOpenExternally: () => void;
  onReveal?: (() => void) | undefined;
  onStageText: (text: string) => void;
  onSaved?: (() => void) | undefined;
  onRegisterFlushSave?: ((flush: (() => Promise<void>) | null) => void) | undefined;
  listWorkspaceDocs?: (() => Promise<Array<{ path: string; title: string }>>) | undefined;
  onCreateLinkedDoc?:
    | ((input: { title: string; markdown: string }) => Promise<{ path: string; title: string } | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

interface DetailPdfPageDim {
  page: number;
  width: number;
  height: number;
}

interface DetailPdfInfo {
  pageCount: number;
  pages: DetailPdfPageDim[];
}

const MAX_DETAIL_PDF_CACHE = 12;
const detailPdfBlobCache = new Map<string, string>();
const detailPdfInfoCache = new Map<string, DetailPdfInfo>();

function appendPdfQuery(url: string, query: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

async function fetchCachedDetailPdfInfo(url: string, signal?: AbortSignal): Promise<DetailPdfInfo | null> {
  const existing = detailPdfInfoCache.get(url);
  if (existing) {
    detailPdfInfoCache.delete(url);
    detailPdfInfoCache.set(url, existing);
    return existing;
  }
  const res = await fetch(appendPdfQuery(url, "pdf=info"), { credentials: "include", signal });
  if (!res.ok) return null;
  const payload = (await res.json()) as { pageCount?: number; pages?: DetailPdfPageDim[] };
  if (!payload || !Number.isFinite(payload.pageCount) || !Array.isArray(payload.pages) || payload.pages.length === 0) {
    return null;
  }
  const info: DetailPdfInfo = {
    pageCount: Number(payload.pageCount),
    pages: payload.pages,
  };
  if (detailPdfInfoCache.size >= MAX_DETAIL_PDF_CACHE) {
    const oldest = detailPdfInfoCache.keys().next();
    if (!oldest.done) detailPdfInfoCache.delete(oldest.value);
  }
  detailPdfInfoCache.set(url, info);
  return info;
}

async function fetchCachedDetailPdfBlob(url: string, signal?: AbortSignal): Promise<string> {
  const existing = detailPdfBlobCache.get(url);
  if (existing) {
    detailPdfBlobCache.delete(url);
    detailPdfBlobCache.set(url, existing);
    return existing;
  }
  const res = await fetch(url, { credentials: "include", signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = await res.arrayBuffer();
  const createdUrl = URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }));
  if (detailPdfBlobCache.size >= MAX_DETAIL_PDF_CACHE) {
    const oldest = detailPdfBlobCache.keys().next();
    if (!oldest.done) {
      const evicted = detailPdfBlobCache.get(oldest.value);
      detailPdfBlobCache.delete(oldest.value);
      if (evicted) URL.revokeObjectURL(evicted);
    }
  }
  detailPdfBlobCache.set(url, createdUrl);
  return createdUrl;
}

function PdfDetailPageItem({
  page,
  width,
  height,
  sourceUrl,
  title,
  zoom,
  locale,
  scrollRoot,
  onBecomeVisible,
}: {
  page: number;
  width: number;
  height: number;
  sourceUrl: string;
  title: string;
  zoom: number;
  locale?: string | null | undefined;
  scrollRoot: HTMLDivElement | null;
  onBecomeVisible: (page: number, ratio: number) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [shouldRender, setShouldRender] = React.useState(page <= 3);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setShouldRender(true);
      return undefined;
    }
    const nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setShouldRender(true);
        }
      },
      { root: scrollRoot, rootMargin: "900px 0px", threshold: 0 },
    );
    const activeObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            onBecomeVisible(page, entry.intersectionRatio);
          }
        }
      },
      { root: scrollRoot, threshold: [0.15, 0.5, 0.85] },
    );
    nearObserver.observe(el);
    activeObserver.observe(el);
    return () => {
      nearObserver.disconnect();
      activeObserver.disconnect();
    };
  }, [onBecomeVisible, page, scrollRoot]);

  const targetWidth = Math.round(840 * zoom);

  return (
    <div
      ref={containerRef}
      style={{
        width: `${targetWidth}px`,
        maxWidth: zoom <= 1 ? "100%" : undefined,
        aspectRatio: `${Math.max(1, width)} / ${Math.max(1, height)}`,
        borderRadius: 12,
        overflow: "hidden",
        background: "#ffffff",
        border: "1px solid rgba(20, 21, 24, 0.06)",
        boxShadow: "0 8px 28px rgba(20, 21, 24, 0.07)",
        flexShrink: 0,
      }}
    >
      {shouldRender ? (
        <img
          src={appendPdfQuery(sourceUrl, `pdf=page&page=${page}&width=1600`)}
          alt={isZhLocale(locale) ? `${title} - 第 ${page} 页` : `${title} - Page ${page}`}
          loading={page <= 2 ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          style={{ width: "100%", height: "auto", display: "block", background: "#ffffff" }}
        />
      ) : null}
    </div>
  );
}

export function LoomDocumentDetailWorkspace(props: LoomDocumentDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const isPdf = props.filePath.toLowerCase().endsWith(".pdf");
  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [copyValue, setCopyValue] = React.useState(props.initialMarkdown);
  const [pdfBlobUrl, setPdfBlobUrl] = React.useState<string | null>(null);
  const [pdfInfo, setPdfInfo] = React.useState<DetailPdfInfo | null>(null);
  const [pdfFallbackIframe, setPdfFallbackIframe] = React.useState(false);
  const [pdfZoom, setPdfZoom] = React.useState(1);
  const [activePage, setActivePage] = React.useState(1);
  const [pdfScrollEl, setPdfScrollEl] = React.useState<HTMLDivElement | null>(null);
  const [pdfState, setPdfState] = React.useState<"idle" | "loading" | "ready" | "error">("idle");
  const [pdfRetryNonce, setPdfRetryNonce] = React.useState(0);

  const pdfSourceUrl = React.useMemo(() => {
    if (!isPdf) return "";
    try {
      return buildLoomFileUrl(props.agentId, props.filePath, props.serverId);
    } catch {
      return "";
    }
  }, [isPdf, props.agentId, props.filePath, props.serverId]);

  React.useEffect(() => {
    if (!isPdf) {
      setPdfBlobUrl(null);
      setPdfInfo(null);
      setPdfFallbackIframe(false);
      setPdfState("idle");
      return;
    }
    if (!pdfSourceUrl) {
      setPdfBlobUrl(null);
      setPdfInfo(null);
      setPdfFallbackIframe(false);
      setPdfState("error");
      return;
    }
    setActivePage(1);
    setPdfZoom(1);
    if (pdfRetryNonce > 0) {
      detailPdfInfoCache.delete(pdfSourceUrl);
      const stale = detailPdfBlobCache.get(pdfSourceUrl);
      if (stale) {
        detailPdfBlobCache.delete(pdfSourceUrl);
        URL.revokeObjectURL(stale);
      }
    }
    const cachedInfo = pdfRetryNonce === 0 ? detailPdfInfoCache.get(pdfSourceUrl) : undefined;
    if (cachedInfo) {
      setPdfInfo(cachedInfo);
      setPdfFallbackIframe(false);
      setPdfState("ready");
      return;
    }
    const controller = new AbortController();
    setPdfState("loading");
    setPdfInfo(null);
    setPdfBlobUrl(null);
    setPdfFallbackIframe(false);
    void fetchCachedDetailPdfInfo(pdfSourceUrl, controller.signal)
      .then(async (info) => {
        if (controller.signal.aborted) return;
        if (info) {
          setPdfInfo(info);
          setPdfFallbackIframe(false);
          setPdfState("ready");
          return;
        }
        const blob = await fetchCachedDetailPdfBlob(pdfSourceUrl, controller.signal);
        if (controller.signal.aborted) return;
        setPdfBlobUrl(blob);
        setPdfFallbackIframe(true);
        setPdfState("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setPdfState("error");
      });
    return () => {
      controller.abort();
    };
  }, [isPdf, pdfRetryNonce, pdfSourceUrl]);

  const handlePageVisible = React.useCallback((page: number) => {
    setActivePage(page);
  }, []);

  const rawMode = props.rawMode ?? internalRawMode;
  const toggleRawMode = () => {
    const next = !rawMode;
    if (next) {
      void (handleRef.current?.flushSave() ?? Promise.resolve()).finally(() => {
        setInternalRawMode(true);
        propsRef.current.onRawModeChange?.(true);
      });
      return;
    }
    setInternalRawMode(false);
    props.onRawModeChange?.(false);
  };

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const handleRef = React.useRef<BlocksuiteDocHandle | null>(null);
  const mountedKeyRef = React.useRef("");
  const lastAppliedInitialMarkdownRef = React.useRef(props.initialMarkdown);
  const lastSelfWriteAtRef = React.useRef(0);
  const copyValueRef = React.useRef(props.initialMarkdown);
  const saveStateRef = React.useRef(saveState);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  saveStateRef.current = saveState;
  copyValueRef.current = copyValue;

  React.useEffect(() => {
    setBlocksuiteLocale(props.locale);
  }, [props.locale]);

  const mountEditor = React.useCallback((agentId: string, filePath: string, initialMarkdown: string) => {
    const el = mountRef.current;
    if (!el) return;
    handleRef.current?.unmount();
    handleRef.current = null;
    mountedKeyRef.current = `${agentId}::${filePath}`;
    lastAppliedInitialMarkdownRef.current = initialMarkdown;
    setSaveState("idle");
    setCopyValue(initialMarkdown);

    handleRef.current = mountBlocksuiteDocEditor(el, {
      filePath,
      initialMarkdown,
      locale: propsRef.current.locale,
      resolveAssetUrl: (relPath) => buildLoomFileUrl(agentId, relPath, propsRef.current.serverId),
      listWorkspaceDocs: propsRef.current.listWorkspaceDocs
        ? () => propsRef.current.listWorkspaceDocs?.() ?? Promise.resolve([])
        : undefined,
      onCreateLinkedDoc:
        !propsRef.current.readOnly && propsRef.current.onCreateLinkedDoc
          ? (input) => propsRef.current.onCreateLinkedDoc?.(input) ?? Promise.resolve(null)
          : undefined,
      onOpenLinkedDoc: propsRef.current.onOpenLinkedDoc
        ? (targetPath) => propsRef.current.onOpenLinkedDoc?.(targetPath)
        : undefined,
      onWriteBase64File: async (assetPath, base64) => {
        const latest = propsRef.current;
        if (latest.readOnly || !latest.fileSyncPort.writeBase64File) return;
        await latest.fileSyncPort.writeBase64File({
          agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path: assetPath,
          base64,
        });
      },
      onSaveStateChange: (next) => setSaveState(next),
      onSaveMarkdown: async (markdown) => {
        const latest = propsRef.current;
        if (latest.readOnly) {
          latest.toast?.error?.(
            pickLocaleText(latest.locale, "当前为只读权限，无法修改共享文档", "Read-only permission: cannot modify shared document"),
          );
          throw new Error("read-only");
        }
        setCopyValue(markdown);
        lastAppliedInitialMarkdownRef.current = markdown;
        lastSelfWriteAtRef.current = Date.now();
        await latest.fileSyncPort.writeFile({
          agentId,
          ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
          path: filePath,
          text: markdown,
        });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("loom:document-saved", {
              detail: { agentId, path: filePath, markdown, savedAt: Date.now() },
            }),
          );
        }
        latest.onSaved?.();
      },
    });
  }, []);

  React.useEffect(() => {
    if (isPdf) {
      publishLoomLiveFocusWith(propsRef.current.fileSyncPort, {
        agentId: propsRef.current.agentId,
        serverId: propsRef.current.serverId,
        readOnly: true,
        activeView: "file",
        activeFilePath: propsRef.current.filePath,
        activeFileKind: "document",
      });
      return undefined;
    }
    mountEditor(propsRef.current.agentId, propsRef.current.filePath, propsRef.current.initialMarkdown);
    publishLoomLiveFocusWith(propsRef.current.fileSyncPort, {
      agentId: propsRef.current.agentId,
      serverId: propsRef.current.serverId,
      readOnly: propsRef.current.readOnly,
      activeView: "file",
      activeFilePath: propsRef.current.filePath,
      activeFileKind: "document",
    });

    const stopWatch = startExternalFileWatcherWith(propsRef.current.fileSyncPort, {
      agentId: () => propsRef.current.agentId,
      serverId: () => propsRef.current.serverId,
      filePath: () => propsRef.current.filePath,
      isLocallyBusy: () => saveStateRef.current === "saving",
      getLastSelfWriteAt: () => lastSelfWriteAtRef.current,
      getCurrentContent: () => copyValueRef.current,
      onExternalContent: (nextMarkdown) => {
        lastAppliedInitialMarkdownRef.current = nextMarkdown;
        setCopyValue(nextMarkdown);
        void handleRef.current?.updateExternalMarkdown(nextMarkdown);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("loom:document-saved", {
              detail: {
                agentId: propsRef.current.agentId,
                path: propsRef.current.filePath,
                markdown: nextMarkdown,
                savedAt: Date.now(),
              },
            }),
          );
        }
      },
    });

    return () => {
      stopWatch();
      handleRef.current?.unmount();
      handleRef.current = null;
      mountedKeyRef.current = "";
    };
  }, [isPdf, mountEditor]);

  React.useEffect(() => {
    if (isPdf) return;
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (!mountRef.current) return;
    if (nextKey !== mountedKeyRef.current) {
      setInternalRawMode(false);
      propsRef.current.onRawModeChange?.(false);
      mountEditor(props.agentId, props.filePath, props.initialMarkdown);
      publishLoomLiveFocusWith(props.fileSyncPort, {
        agentId: props.agentId,
        serverId: props.serverId,
        readOnly: props.readOnly,
        activeView: "file",
        activeFilePath: props.filePath,
        activeFileKind: "document",
      });
      return;
    }
    if (props.initialMarkdown === lastAppliedInitialMarkdownRef.current) return;
    lastAppliedInitialMarkdownRef.current = props.initialMarkdown;
    setCopyValue(props.initialMarkdown);
    void handleRef.current?.updateExternalMarkdown(props.initialMarkdown);
  }, [
    mountEditor,
    props.agentId,
    props.filePath,
    props.fileSyncPort,
    props.initialMarkdown,
    props.readOnly,
    props.serverId,
  ]);

  React.useEffect(() => {
    const register = props.onRegisterFlushSave;
    if (!register) return;
    register(async () => {
      await handleRef.current?.flushSave();
    });
    return () => register(null);
  }, [props.onRegisterFlushSave]);

  const statusLabel = resolveSaveStatusLabel(saveState, undefined, isEn);

  return (
    <>
      <header className="loom-detail-header">
        <div className="loom-detail-header-left">
          <span className="loom-detail-kind-icon" aria-hidden="true">
            <FileText size={15} />
          </span>
          <h2 className="loom-detail-title" title={props.filePath}>
            {props.fileName}
          </h2>
          {statusLabel ? (
            <span
              className="loom-detail-status"
              data-state={saveState}
              role={saveState === "error" ? "button" : undefined}
              tabIndex={saveState === "error" ? 0 : undefined}
              title={saveState === "error" ? (isEn ? "Click to retry saving" : "点击重试保存") : undefined}
              onClick={saveState === "error" ? () => void handleRef.current?.flushSave() : undefined}
              style={{
                fontSize: "11.5px",
                cursor: saveState === "error" ? "pointer" : undefined,
                color: saveState === "error" ? "var(--loom-danger, #dc2626)" : "var(--loom-muted, #6b7280)",
              }}
            >
              {statusLabel}
            </span>
          ) : null}
        </div>

        <div className="loom-detail-header-actions">
          {isPdf && pdfInfo && !pdfFallbackIframe ? (
            <div className="mr-1 flex items-center gap-1 rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[11.5px] text-muted-foreground">
              <span className="px-1 tabular-nums text-foreground">
                {activePage} / {pdfInfo.pageCount}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title={isEn ? "Zoom out" : "缩小"}
                aria-label={isEn ? "Zoom out" : "缩小"}
                onClick={() => setPdfZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
              >
                <Minus size={12} aria-hidden="true" />
              </Button>
              <button
                type="button"
                title={isEn ? "Reset zoom" : "重置缩放"}
                onClick={() => setPdfZoom(1)}
                className="min-w-[40px] cursor-pointer text-center tabular-nums text-foreground hover:opacity-75"
              >
                {Math.round(pdfZoom * 100)}%
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title={isEn ? "Zoom in" : "放大"}
                aria-label={isEn ? "Zoom in" : "放大"}
                onClick={() => setPdfZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
              >
                <Plus size={12} aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          {isPdf && pdfSourceUrl ? (
            <a
              href={pdfSourceUrl}
              download={props.fileName}
              title={isEn ? "Download PDF" : "下载 PDF"}
              aria-label={isEn ? "Download PDF" : "下载 PDF"}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Download size={14} aria-hidden="true" />
            </a>
          ) : null}

          {!isPdf ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title={isEn ? "Raw Markdown" : "查看源码"}
                aria-label={isEn ? "Raw Markdown" : "查看源码"}
                aria-pressed={rawMode}
                onClick={toggleRawMode}
              >
                <Code size={14} aria-hidden="true" />
              </Button>

              <CopyIconButton value={copyValue} label={isEn ? "Copy" : "复制"} />
            </>
          ) : null}

          {props.onReveal ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={isEn ? "Reveal in Finder" : "在访达中显示"}
              aria-label={isEn ? "Reveal in Finder" : "在访达中显示"}
              onClick={props.onReveal}
            >
              <FolderOpen size={14} aria-hidden="true" />
            </Button>
          ) : null}

          {props.allowExternalOpen !== false ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={isEn ? "Open Externally" : "外部打开"}
              aria-label={isEn ? "Open Externally" : "外部打开"}
              onClick={props.onOpenExternally}
            >
              <ExternalLink size={14} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      <div className="loom-detail-body" hidden={!isPdf && rawMode}>
        {isPdf ? (
          pdfState === "ready" && pdfInfo && !pdfFallbackIframe ? (
            <div
              ref={setPdfScrollEl}
              className="loom-detail-pdf-scroll"
            >
              <div className="mx-auto flex w-full flex-col items-center gap-5">
                {pdfInfo.pages.map((p) => (
                  <PdfDetailPageItem
                    key={p.page}
                    page={p.page}
                    width={p.width}
                    height={p.height}
                    sourceUrl={pdfSourceUrl}
                    title={props.fileName}
                    zoom={pdfZoom}
                    locale={props.locale}
                    scrollRoot={pdfScrollEl}
                    onBecomeVisible={handlePageVisible}
                  />
                ))}
              </div>
            </div>
          ) : pdfState === "ready" && pdfBlobUrl ? (
            <div
              className="loom-detail-pdf-wrap"
              style={{
                position: "relative",
                flex: "1 1 auto",
                minHeight: 0,
                width: "100%",
                height: "100%",
                overflow: "hidden",
                background: "#ffffff",
              }}
            >
              <iframe
                title={props.fileName}
                src={pdfBlobUrl}
                style={{
                  position: "relative",
                  left: "-12px",
                  width: "calc(100% + 28px)",
                  height: "100%",
                  border: 0,
                  display: "block",
                  background: "#ffffff",
                }}
              />
            </div>
          ) : pdfState === "error" ? (
            <div className="grid h-full w-full place-items-center p-6 text-center text-sm text-muted-foreground">
              <div className="flex flex-col items-center gap-3">
                <FileText size={28} aria-hidden="true" />
                <div>
                  {isEn ? "Failed to load PDF preview. Click to retry." : "PDF 预览加载失败，可点击重试"}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => setPdfRetryNonce((n) => n + 1)}
                >
                  {isEn ? "Reload" : "重新加载"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid h-full w-full place-items-center text-sm text-muted-foreground">
              {isEn ? "Loading PDF preview…" : "正在加载 PDF 预览…"}
            </div>
          )
        ) : (
          <div className="loom-detail-editor-mount" ref={mountRef} />
        )}
      </div>
    </>
  );
}

export function mountLoomDocumentDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomDocumentDetailWorkspaceProps,
): LoomPanelMountHandle<LoomDocumentDetailWorkspaceProps> {
  return createReactPanelMount(LoomDocumentDetailWorkspace, container, initialProps);
}
