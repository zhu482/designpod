import { Button } from "@designpod/canvas-components";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Code, Download, ExternalLink, FileCode, FileText, FolderOpen, ListTree, Minus, Plus, Printer, Share, Sparkles } from "lucide-react";
import React from "react";
import { LoomDocumentEditor, type LoomDocumentEditorHandle } from "../document";
import { DocTooltip, DocTooltipProvider } from "../document/components/DocTooltip";
import type { LoomDocumentImagePreview, LoomDocumentSelectionExcerpt } from "../document/editor-context";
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
  onAttachSelection?: ((selection: LoomDocumentSelectionExcerpt) => void) | undefined;
  onPreviewImage?: ((image: LoomDocumentImagePreview) => void) | undefined;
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
  const [outlineOpen, setOutlineOpen] = React.useState(false);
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
  const savedScrollTopRef = React.useRef<number>(0);
  const toggleRawMode = () => {
    const next = !rawMode;
    if (next) {
      savedScrollTopRef.current = editorRef.current?.getScrollTop() ?? 0;
      void (editorRef.current?.flushSave() ?? Promise.resolve()).finally(() => {
        setInternalRawMode(true);
        propsRef.current.onRawModeChange?.(true);
      });
      return;
    }
    setInternalRawMode(false);
    props.onRawModeChange?.(false);
    requestAnimationFrame(() => {
      editorRef.current?.setScrollTop(savedScrollTopRef.current);
    });
  };

  const escapeHtmlAttr = (str: string) =>
    str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const handleCopyRichText = async () => {
    const plain = editorRef.current?.getMarkdown() ?? copyValueRef.current;
    const rawHtml = editorRef.current?.getHtml() ?? "";
    const wrappedHtml = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.7;color:#141518;">${rawHtml}</div>`;
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([wrappedHtml], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      propsRef.current.toast?.success?.(isEn ? "Copied formatted content" : "已复制为富文本格式");
    } catch {
      try {
        await navigator.clipboard.writeText(plain);
        propsRef.current.toast?.success?.(isEn ? "Copied Markdown text" : "已复制纯文本");
      } catch {
        propsRef.current.toast?.error?.(isEn ? "Copy failed" : "复制失败");
      }
    }
  };

  const handleDownloadMarkdown = () => {
    const md = editorRef.current?.getMarkdown() ?? copyValueRef.current;
    const baseName = propsRef.current.fileName.replace(/\.[^.]+$/, "") || "document";
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportPdfPrint = () => {
    const bodyHtml = editorRef.current?.getHtml() ?? "";
    const docTitle = escapeHtmlAttr(propsRef.current.fileName.replace(/\.[^.]+$/, "") || "Document");
    const printDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${docTitle}</title><style>
      @page { margin: 22mm 18mm; }
      body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif; color: #141518; font-size: 14px; line-height: 1.72; max-width: 740px; margin: 0 auto; }
      h1 { font-size: 26px; font-weight: 700; margin: 0 0 14px; line-height: 1.25; }
      h2 { font-size: 19px; font-weight: 650; margin: 20px 0 8px; }
      h3 { font-size: 16px; font-weight: 620; margin: 14px 0 6px; }
      p { margin: 6px 0; }
      blockquote { margin: 10px 0; padding: 6px 14px; border-left: 3px solid #d1d5db; color: #4b5563; }
      pre { background: #f5f5f7; border-radius: 8px; padding: 12px 14px; overflow-x: auto; font-size: 12.5px; }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
      table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
      th, td { border: 1px solid #e5e7eb; padding: 6px 10px; text-align: left; }
      th { background: #f9fafb; font-weight: 600; }
      img { max-width: 100%; border-radius: 8px; }
    </style></head><body>${bodyHtml}</body></html>`;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const frameDoc = iframe.contentDocument;
    if (frameDoc) {
      frameDoc.open();
      frameDoc.write(printDoc);
      frameDoc.close();
      const win = iframe.contentWindow;
      const cleanup = () => iframe.remove();
      window.setTimeout(() => {
        try {
          win?.focus();
          win?.print();
        } finally {
          window.setTimeout(cleanup, 1200);
        }
      }, 120);
    } else {
      iframe.remove();
    }
  };

  const editorRef = React.useRef<LoomDocumentEditorHandle | null>(null);
  const mountedKeyRef = React.useRef("");
  const lastAppliedInitialMarkdownRef = React.useRef(props.initialMarkdown);
  const lastSelfWriteAtRef = React.useRef(0);
  const copyValueRef = React.useRef(props.initialMarkdown);
  const saveStateRef = React.useRef(saveState);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  saveStateRef.current = saveState;
  copyValueRef.current = copyValue;

  const resolveAssetUrl = React.useCallback(
    (relPath: string) => buildLoomFileUrl(props.agentId, relPath, props.serverId),
    [props.agentId, props.serverId],
  );

  const handleWriteBase64File = React.useCallback(async (assetPath: string, base64: string) => {
    const latest = propsRef.current;
    if (latest.readOnly || !latest.fileSyncPort.writeBase64File) return;
    await latest.fileSyncPort.writeBase64File({
      agentId: latest.agentId,
      ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
      path: assetPath,
      base64,
    });
  }, []);

  const handleSaveMarkdown = React.useCallback(async (markdown: string) => {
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
      agentId: latest.agentId,
      ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
      path: latest.filePath,
      text: markdown,
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("loom:document-saved", {
          detail: { agentId: latest.agentId, path: latest.filePath, markdown, savedAt: Date.now() },
        }),
      );
    }
    latest.onSaved?.();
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
    mountedKeyRef.current = `${propsRef.current.agentId}::${propsRef.current.filePath}`;
    lastAppliedInitialMarkdownRef.current = propsRef.current.initialMarkdown;
    setSaveState("idle");
    setCopyValue(propsRef.current.initialMarkdown);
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
        editorRef.current?.updateExternalMarkdown(nextMarkdown);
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
      mountedKeyRef.current = "";
    };
  }, [isPdf]);

  React.useEffect(() => {
    if (isPdf) return;
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (nextKey !== mountedKeyRef.current) {
      mountedKeyRef.current = nextKey;
      lastAppliedInitialMarkdownRef.current = props.initialMarkdown;
      setSaveState("idle");
      setCopyValue(props.initialMarkdown);
      setInternalRawMode(false);
      propsRef.current.onRawModeChange?.(false);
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
    editorRef.current?.updateExternalMarkdown(props.initialMarkdown, { silent: rawMode });
  }, [
    isPdf,
    props.agentId,
    props.filePath,
    props.fileSyncPort,
    props.initialMarkdown,
    props.readOnly,
    props.serverId,
    rawMode,
  ]);

  React.useEffect(() => {
    const register = props.onRegisterFlushSave;
    if (!register) return;
    register(async () => {
      await editorRef.current?.flushSave();
    });
    return () => register(null);
  }, [props.onRegisterFlushSave]);

  return (
    <DocTooltipProvider>
      <header className="loom-detail-header loom-doc-unified-header">
        <div className="loom-detail-header-actions">
          {isPdf && pdfInfo && !pdfFallbackIframe ? (
            <div className="mr-1 flex items-center gap-1 rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[11.5px] text-muted-foreground">
              <span className="px-1 tabular-nums text-foreground">
                {activePage} / {pdfInfo.pageCount}
              </span>
              <DocTooltip label={isEn ? "Zoom out" : "缩小"} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={isEn ? "Zoom out" : "缩小"}
                  onClick={() => setPdfZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
                >
                  <Minus size={12} aria-hidden="true" />
                </Button>
              </DocTooltip>
              <DocTooltip label={isEn ? "Reset zoom" : "重置缩放"} side="bottom">
                <button
                  type="button"
                  onClick={() => setPdfZoom(1)}
                  className="min-w-[40px] cursor-pointer text-center tabular-nums text-foreground hover:opacity-75"
                >
                  {Math.round(pdfZoom * 100)}%
                </button>
              </DocTooltip>
              <DocTooltip label={isEn ? "Zoom in" : "放大"} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={isEn ? "Zoom in" : "放大"}
                  onClick={() => setPdfZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
                >
                  <Plus size={12} aria-hidden="true" />
                </Button>
              </DocTooltip>
            </div>
          ) : null}

          {isPdf && pdfSourceUrl ? (
            <DocTooltip label={isEn ? "Download PDF" : "下载 PDF"} side="bottom">
              <a
                href={pdfSourceUrl}
                download={props.fileName}
                aria-label={isEn ? "Download PDF" : "下载 PDF"}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Download size={14} aria-hidden="true" />
              </a>
            </DocTooltip>
          ) : null}

          {!isPdf ? (
            <>
              {!rawMode ? (
                <DocTooltip label={outlineOpen ? (isEn ? "Hide Outline" : "收起目录大纲") : (isEn ? "Document Outline" : "目录大纲")} side="bottom">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={isEn ? "Document Outline" : "目录大纲"}
                    aria-pressed={outlineOpen}
                    data-testid="loom-doc-outline-toggle"
                    onClick={() => setOutlineOpen((v) => !v)}
                  >
                    <ListTree size={14} aria-hidden="true" />
                  </Button>
                </DocTooltip>
              ) : null}

              <DocTooltip label={rawMode ? (isEn ? "Back to Rich Text" : "返回阅读编辑") : (isEn ? "Raw Markdown" : "查看 Markdown 源码")} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={isEn ? "Raw Markdown" : "查看源码"}
                  aria-pressed={rawMode}
                  onClick={toggleRawMode}
                >
                  <Code size={14} aria-hidden="true" />
                </Button>
              </DocTooltip>

              <DocTooltip label={isEn ? "Copy Markdown" : "复制全文"} side="bottom">
                <span className="inline-flex">
                  <CopyIconButton value={copyValue} label={isEn ? "Copy" : "复制"} hideNativeTitle />
                </span>
              </DocTooltip>

              {!rawMode ? (
                <DropdownMenu.Root>
                  <DocTooltip label={isEn ? "Export & Copy Rich Text" : "导出 / 复制富文本"} side="bottom">
                    <DropdownMenu.Trigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={isEn ? "Export document" : "导出文档"}
                        data-testid="loom-doc-export-trigger"
                      >
                        <Share size={14} aria-hidden="true" />
                      </Button>
                    </DropdownMenu.Trigger>
                  </DocTooltip>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      className="loom-doc-export-menu"
                      sideOffset={6}
                      align="end"
                      data-testid="loom-doc-export-menu"
                    >
                      <DropdownMenu.Item
                        className="loom-doc-export-item"
                        data-testid="loom-doc-export-rich"
                        onSelect={() => void handleCopyRichText()}
                      >
                        <Sparkles size={13} aria-hidden="true" />
                        <span>{isEn ? "Copy Rich Text (Word / Lark)" : "复制为富文本（适配飞书 / Word）"}</span>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        className="loom-doc-export-item"
                        data-testid="loom-doc-export-pdf"
                        onSelect={handleExportPdfPrint}
                      >
                        <Printer size={13} aria-hidden="true" />
                        <span>{isEn ? "Export PDF (Print Layout)" : "导出 PDF（打印排版）"}</span>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        className="loom-doc-export-item"
                        data-testid="loom-doc-export-md"
                        onSelect={handleDownloadMarkdown}
                      >
                        <FileCode size={13} aria-hidden="true" />
                        <span>{isEn ? "Download Markdown (.md)" : "下载 Markdown (.md)"}</span>
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              ) : null}
            </>
          ) : null}

          {props.onReveal ? (
            <DocTooltip label={isEn ? "Reveal in Finder" : "在访达中显示"} side="bottom">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={isEn ? "Reveal in Finder" : "在访达中显示"}
                onClick={props.onReveal}
              >
                <FolderOpen size={14} aria-hidden="true" />
              </Button>
            </DocTooltip>
          ) : null}

          {props.allowExternalOpen !== false ? (
            <DocTooltip label={isEn ? "Open Externally" : "外部打开"} side="bottom">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={isEn ? "Open Externally" : "外部打开"}
                onClick={props.onOpenExternally}
              >
                <ExternalLink size={14} aria-hidden="true" />
              </Button>
            </DocTooltip>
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
          <div className="loom-detail-editor-mount">
            <LoomDocumentEditor
              key={`${props.agentId}::${props.filePath}`}
              ref={editorRef}
              filePath={props.filePath}
              fileName={props.fileName}
              initialMarkdown={props.initialMarkdown}
              locale={props.locale}
              readOnly={props.readOnly}
              outlineOpen={outlineOpen}
              onToggleOutline={() => setOutlineOpen((v) => !v)}
              onSaveMarkdown={handleSaveMarkdown}
              onSaveStateChange={setSaveState}
              resolveAssetUrl={resolveAssetUrl}
              onWriteBase64File={handleWriteBase64File}
              listWorkspaceDocs={props.listWorkspaceDocs}
              onCreateLinkedDoc={
                !props.readOnly && props.onCreateLinkedDoc
                  ? props.onCreateLinkedDoc
                  : undefined
              }
              onOpenLinkedDoc={props.onOpenLinkedDoc}
              onStageText={props.onStageText}
              onAttachSelection={props.onAttachSelection}
              onPreviewImage={props.onPreviewImage}
            />
          </div>
        )}
      </div>
    </DocTooltipProvider>
  );
}

export function mountLoomDocumentDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomDocumentDetailWorkspaceProps,
): LoomPanelMountHandle<LoomDocumentDetailWorkspaceProps> {
  return createReactPanelMount(LoomDocumentDetailWorkspace, container, initialProps);
}
