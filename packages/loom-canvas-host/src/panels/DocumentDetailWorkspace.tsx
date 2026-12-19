import { Button } from "@designpod/canvas-components";
import {
  buildPrintableDocumentHtml,
  downloadTextDocument,
  isPdfDocumentSource,
  printHtmlDocument,
  sanitizeDocumentFileName,
} from "@designpod/canvas-contracts";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Code,
  Download,
  ExternalLink,
  FileCode,
  FolderOpen,
  ListTree,
  Minus,
  Plus,
  Printer,
  Share,
  Sparkles,
} from "lucide-react";
import React from "react";
import type { LoomDocumentEditorHandle } from "../document";
import { LoomDocumentEditor } from "../document";
import { DocTooltip, DocTooltipProvider } from "../document/components/DocTooltip";
import type {
  LoomDocumentImagePreview,
  LoomDocumentSelectionExcerpt,
} from "../document/editor-context";
import { buildLoomFileUrl } from "../ipc-transport";
import { isZhLocale, pickLocaleText } from "../locale-utils";
import { PdfDetailSurface, usePdfDetailSource } from "../pdf";
import type { DocumentSyncOrigin } from "../workspace/document-sync";
import {
  emitDocumentSavedEvent,
  getDocumentLastSelfWriteAt,
  markDocumentSelfWritten,
} from "../workspace/document-sync";
import type { LoomWorkspaceFileSyncPort } from "../workspace/live-focus-sync";
import {
  publishLoomLiveFocusWith,
  startExternalFileWatcherWith,
} from "../workspace/live-focus-sync";
import type { LoomPanelMountHandle, LoomPanelToastAdapter } from "./shared";
import { CopyIconButton, createReactPanelMount } from "./shared";

export interface LoomDocumentDetailWorkspaceProps {
  agentId: string;
  serverId?: string | undefined;
  readOnly?: boolean | undefined;
  filePath: string;
  fileName: string;
  initialMarkdown: string;
  isActive?: boolean | undefined;
  syncOrigin?: "self" | "external" | undefined;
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
    | ((input: {
        title: string;
        markdown: string;
      }) => Promise<{ path: string; title: string } | null>)
    | undefined;
  onOpenLinkedDoc?: ((filePath: string) => Promise<void> | void) | undefined;
  onPublishToExternal?:
    | ((input: { app: "feishu"; filePath: string; title?: string }) => Promise<{
        ok: boolean;
        url?: string;
        mode?: "create" | "update";
        embeddedImages?: number;
        coverUpdated?: boolean;
        needsConnect?: boolean;
        error?: string;
      }>)
    | undefined;
  toast?: LoomPanelToastAdapter | undefined;
}

export function LoomDocumentDetailWorkspace(props: LoomDocumentDetailWorkspaceProps) {
  const isEn = !isZhLocale(props.locale);
  const isPdf = isPdfDocumentSource(props.filePath);
  const [internalRawMode, setInternalRawMode] = React.useState(false);
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [outlineOpen, setOutlineOpen] = React.useState(false);
  const [publishingExternal, setPublishingExternal] = React.useState(false);
  const [copyValue, setCopyValue] = React.useState(props.initialMarkdown);
  const [rawDraft, setRawDraft] = React.useState(props.initialMarkdown);
  const [pdfZoom, setPdfZoom] = React.useState(1);
  const [activePage, setActivePage] = React.useState(1);

  const pdfSourceUrl = React.useMemo(() => {
    if (!isPdf) return "";
    try {
      return buildLoomFileUrl(props.agentId, props.filePath, props.serverId);
    } catch {
      return "";
    }
  }, [isPdf, props.agentId, props.filePath, props.serverId]);

  const pdfViewer = usePdfDetailSource(isPdf, pdfSourceUrl);

  React.useEffect(() => {
    if (isPdf && pdfSourceUrl) {
      setActivePage(1);
      setPdfZoom(1);
    }
  }, [isPdf, pdfSourceUrl]);

  const handlePageVisible = React.useCallback((page: number) => {
    setActivePage(page);
  }, []);

  const rawMode = props.rawMode ?? internalRawMode;
  const rawModeRef = React.useRef(rawMode);
  rawModeRef.current = rawMode;

  const editorRef = React.useRef<LoomDocumentEditorHandle | null>(null);
  const savedScrollTopRef = React.useRef<number>(0);
  const mountedKeyRef = React.useRef("");
  const lastSeenPropMarkdownRef = React.useRef(props.initialMarkdown);
  const lastSelfWriteAtRef = React.useRef(0);
  const copyValueRef = React.useRef(props.initialMarkdown);
  const rawDraftRef = React.useRef(props.initialMarkdown);
  const rawDirtyRef = React.useRef(false);
  const rawSaveTimerRef = React.useRef<number | null>(null);
  const saveStateRef = React.useRef(saveState);
  const propsRef = React.useRef(props);
  propsRef.current = props;
  saveStateRef.current = saveState;
  copyValueRef.current = copyValue;
  rawDraftRef.current = rawDraft;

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

  const persistMarkdown = React.useCallback(
    async (markdown: string, origin: Extract<DocumentSyncOrigin, "detail" | "raw">) => {
      const latest = propsRef.current;
      if (latest.readOnly) {
        latest.toast?.error?.(
          pickLocaleText(
            latest.locale,
            "当前为只读权限，无法修改共享文档",
            "Read-only permission: cannot modify shared document",
          ),
        );
        throw new Error("read-only");
      }
      setCopyValue(markdown);
      copyValueRef.current = markdown;
      const savedAt = Date.now();
      lastSelfWriteAtRef.current = savedAt;
      markDocumentSelfWritten(latest.agentId, latest.filePath, savedAt);
      await latest.fileSyncPort.writeFile({
        agentId: latest.agentId,
        ...(latest.serverId !== undefined ? { serverId: latest.serverId } : {}),
        path: latest.filePath,
        text: markdown,
      });
      emitDocumentSavedEvent({
        agentId: latest.agentId,
        path: latest.filePath,
        markdown,
        savedAt,
        origin,
      });
      latest.onSaved?.();
    },
    [],
  );

  const handleSaveMarkdown = React.useCallback(
    async (markdown: string) => {
      await persistMarkdown(markdown, "detail");
    },
    [persistMarkdown],
  );

  const cancelRawSaveTimer = React.useCallback(() => {
    if (rawSaveTimerRef.current !== null) {
      window.clearTimeout(rawSaveTimerRef.current);
      rawSaveTimerRef.current = null;
    }
  }, []);

  const flushRawSave = React.useCallback(async () => {
    cancelRawSaveTimer();
    if (!rawDirtyRef.current || propsRef.current.readOnly) return;
    const nextMarkdown = rawDraftRef.current;
    rawDirtyRef.current = false;
    setSaveState("saving");
    try {
      await persistMarkdown(nextMarkdown, "raw");
      setSaveState("saved");
    } catch {
      rawDirtyRef.current = true;
      setSaveState("error");
    }
  }, [cancelRawSaveTimer, persistMarkdown]);

  const handleRawDraftChange = React.useCallback(
    (nextContent: string) => {
      if (propsRef.current.readOnly) return;
      setRawDraft(nextContent);
      rawDraftRef.current = nextContent;
      setCopyValue(nextContent);
      rawDirtyRef.current = true;
      cancelRawSaveTimer();
      rawSaveTimerRef.current = window.setTimeout(() => {
        rawSaveTimerRef.current = null;
        void flushRawSave();
      }, 280);
    },
    [cancelRawSaveTimer, flushRawSave],
  );

  const toggleRawMode = () => {
    const next = !rawMode;
    if (next) {
      savedScrollTopRef.current = editorRef.current?.getScrollTop() ?? 0;
      void (editorRef.current?.flushSave() ?? Promise.resolve()).finally(() => {
        const latestMarkdown = editorRef.current?.getMarkdown() ?? copyValueRef.current;
        setRawDraft(latestMarkdown);
        rawDraftRef.current = latestMarkdown;
        rawDirtyRef.current = false;
        setInternalRawMode(true);
        propsRef.current.onRawModeChange?.(true);
      });
      return;
    }
    const finalRaw = rawDraftRef.current;
    void flushRawSave().finally(() => {
      editorRef.current?.updateExternalMarkdown(finalRaw, { silent: true });
      setInternalRawMode(false);
      propsRef.current.onRawModeChange?.(false);
      requestAnimationFrame(() => {
        editorRef.current?.setScrollTop(savedScrollTopRef.current);
      });
    });
  };

  const handleCopyRichText = async () => {
    const plain = rawMode
      ? rawDraftRef.current
      : (editorRef.current?.getMarkdown() ?? copyValueRef.current);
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
    const md = rawMode
      ? rawDraftRef.current
      : (editorRef.current?.getMarkdown() ?? copyValueRef.current);
    const baseName = sanitizeDocumentFileName(propsRef.current.fileName, "document");
    downloadTextDocument(md, `${baseName}.md`, "text/markdown;charset=utf-8");
  };

  const handleExportPdfPrint = () => {
    const bodyHtml = editorRef.current?.getHtml() ?? "";
    const printDoc = buildPrintableDocumentHtml({
      title: propsRef.current.fileName || "Document",
      bodyHtml,
    });
    printHtmlDocument(printDoc);
  };

  const handlePublishToFeishu = async () => {
    const publish = propsRef.current.onPublishToExternal;
    if (!publish || publishingExternal) return;
    setPublishingExternal(true);
    try {
      await (rawMode ? flushRawSave() : (editorRef.current?.flushSave() ?? Promise.resolve()));
      const res = await publish({
        app: "feishu",
        filePath: propsRef.current.filePath,
        title: propsRef.current.fileName || undefined,
      });
      if (!res.ok) {
        if (res.needsConnect) {
          propsRef.current.toast?.error?.(
            isEn
              ? "Feishu is not connected yet. Sign in under Settings → App & MCP Connections first."
              : "飞书尚未登录，请先在「设置 → 应用与 MCP 连接」完成飞书授权。",
          );
          return;
        }
        propsRef.current.toast?.error?.(
          res.error || (isEn ? "Failed to publish to Feishu" : "发布到飞书文档失败"),
        );
        return;
      }
      const extras: string[] = [];
      if (res.coverUpdated) extras.push(isEn ? "cover set" : "已配封面");
      if (res.embeddedImages && res.embeddedImages > 0) {
        extras.push(isEn ? `${res.embeddedImages} image(s)` : `已嵌 ${res.embeddedImages} 张图`);
      }
      const suffix = extras.length > 0 ? `（${extras.join(" · ")}）` : "";
      propsRef.current.toast?.success?.(
        res.mode === "update"
          ? isEn
            ? `Synced to Feishu Doc${suffix}`
            : `已同步更新到飞书文档${suffix}`
          : isEn
            ? `Published to Feishu Doc${suffix}`
            : `已发布到飞书文档${suffix}`,
      );
      if (res.url) {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      propsRef.current.toast?.error?.(
        error instanceof Error
          ? error.message
          : isEn
            ? "Failed to publish to Feishu"
            : "发布到飞书文档失败",
      );
    } finally {
      setPublishingExternal(false);
    }
  };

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
    lastSeenPropMarkdownRef.current = propsRef.current.initialMarkdown;
    setSaveState("idle");
    setCopyValue(propsRef.current.initialMarkdown);
    copyValueRef.current = propsRef.current.initialMarkdown;
    setRawDraft(propsRef.current.initialMarkdown);
    rawDraftRef.current = propsRef.current.initialMarkdown;
    rawDirtyRef.current = false;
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
      isLocallyBusy: () => saveStateRef.current === "saving" || rawDirtyRef.current,
      isPaused: () => propsRef.current.isActive === false,
      getLastSelfWriteAt: () =>
        Math.max(
          lastSelfWriteAtRef.current,
          getDocumentLastSelfWriteAt(propsRef.current.agentId, propsRef.current.filePath),
        ),
      getCurrentContent: () => copyValueRef.current,
      onExternalContent: (nextMarkdown) => {
        setCopyValue(nextMarkdown);
        copyValueRef.current = nextMarkdown;
        setRawDraft(nextMarkdown);
        rawDraftRef.current = nextMarkdown;
        if (!rawModeRef.current) {
          editorRef.current?.updateExternalMarkdown(nextMarkdown);
        }
        emitDocumentSavedEvent({
          agentId: propsRef.current.agentId,
          path: propsRef.current.filePath,
          markdown: nextMarkdown,
          origin: "external",
        });
      },
    });

    return () => {
      stopWatch();
      cancelRawSaveTimer();
      if (rawDirtyRef.current && !propsRef.current.readOnly) {
        void persistMarkdown(rawDraftRef.current, "raw").catch(() => {});
        rawDirtyRef.current = false;
      }
      mountedKeyRef.current = "";
    };
  }, [cancelRawSaveTimer, isPdf, persistMarkdown]);

  React.useEffect(() => {
    if (isPdf) return;
    const nextKey = `${props.agentId}::${props.filePath}`;
    if (nextKey !== mountedKeyRef.current) {
      cancelRawSaveTimer();
      rawDirtyRef.current = false;
      mountedKeyRef.current = nextKey;
      lastSeenPropMarkdownRef.current = props.initialMarkdown;
      setSaveState("idle");
      setCopyValue(props.initialMarkdown);
      copyValueRef.current = props.initialMarkdown;
      setRawDraft(props.initialMarkdown);
      rawDraftRef.current = props.initialMarkdown;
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
    if (props.initialMarkdown === lastSeenPropMarkdownRef.current) return;
    lastSeenPropMarkdownRef.current = props.initialMarkdown;
    if (props.initialMarkdown === copyValueRef.current) return;
    setCopyValue(props.initialMarkdown);
    copyValueRef.current = props.initialMarkdown;
    if (!rawDirtyRef.current) {
      setRawDraft(props.initialMarkdown);
      rawDraftRef.current = props.initialMarkdown;
    }
    if (!rawModeRef.current) {
      editorRef.current?.updateExternalMarkdown(props.initialMarkdown, {
        silent: props.syncOrigin === "self",
      });
    }
  }, [
    cancelRawSaveTimer,
    isPdf,
    props.agentId,
    props.filePath,
    props.fileSyncPort,
    props.initialMarkdown,
    props.readOnly,
    props.serverId,
    props.syncOrigin,
  ]);

  React.useEffect(() => {
    const register = props.onRegisterFlushSave;
    if (!register) return;
    register(async () => {
      if (rawModeRef.current) {
        await flushRawSave();
      } else {
        await editorRef.current?.flushSave();
      }
    });
    return () => register(null);
  }, [flushRawSave, props.onRegisterFlushSave]);

  const rawLineCount = rawDraft ? rawDraft.split(/\r?\n/).length : 0;

  return (
    <DocTooltipProvider>
      <header className="loom-detail-header loom-doc-unified-header">
        <div className="loom-detail-header-actions">
          {isPdf && pdfViewer.info && !pdfViewer.fallbackIframe ? (
            <div className="mr-1 flex items-center gap-1 rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[11.5px] text-muted-foreground">
              <span className="px-1 tabular-nums text-foreground">
                {activePage} / {pdfViewer.info.pageCount}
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
                <DocTooltip
                  label={
                    outlineOpen
                      ? isEn
                        ? "Hide Outline"
                        : "收起目录大纲"
                      : isEn
                        ? "Document Outline"
                        : "目录大纲"
                  }
                  side="bottom"
                >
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

              <DocTooltip
                label={
                  rawMode
                    ? isEn
                      ? "Back to Rich Text"
                      : "返回阅读编辑"
                    : isEn
                      ? "Raw Markdown"
                      : "查看 Markdown 源码"
                }
                side="bottom"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={isEn ? "Raw Markdown" : "查看源码"}
                  aria-pressed={rawMode}
                  data-testid="loom-doc-raw-toggle"
                  onClick={toggleRawMode}
                >
                  <Code size={14} aria-hidden="true" />
                </Button>
              </DocTooltip>

              <DocTooltip label={isEn ? "Copy Markdown" : "复制全文"} side="bottom">
                <span className="inline-flex">
                  <CopyIconButton
                    value={copyValue}
                    label={isEn ? "Copy" : "复制"}
                    hideNativeTitle
                  />
                </span>
              </DocTooltip>

              {!rawMode ? (
                <DropdownMenu.Root>
                  <DocTooltip
                    label={isEn ? "Export & Copy Rich Text" : "导出 / 复制富文本"}
                    side="bottom"
                  >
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
                      {props.onPublishToExternal ? (
                        <DropdownMenu.Item
                          className="loom-doc-export-item"
                          data-testid="loom-doc-export-feishu"
                          disabled={publishingExternal}
                          onSelect={() => void handlePublishToFeishu()}
                        >
                          <ExternalLink size={13} aria-hidden="true" />
                          <span>
                            {publishingExternal
                              ? isEn
                                ? "Publishing to Feishu…"
                                : "正在同步到飞书文档…"
                              : isEn
                                ? "Publish to Feishu Doc"
                                : "发布 / 同步到飞书文档"}
                          </span>
                        </DropdownMenu.Item>
                      ) : null}
                      <DropdownMenu.Item
                        className="loom-doc-export-item"
                        data-testid="loom-doc-export-rich"
                        onSelect={() => void handleCopyRichText()}
                      >
                        <Sparkles size={13} aria-hidden="true" />
                        <span>
                          {isEn
                            ? "Copy Rich Text (Word / Lark)"
                            : "复制为富文本（适配飞书 / Word）"}
                        </span>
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
          <PdfDetailSurface
            fileName={props.fileName}
            sourceUrl={pdfSourceUrl}
            zoom={pdfZoom}
            locale={props.locale}
            viewer={pdfViewer}
            onActivePageChange={handlePageVisible}
          />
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
                !props.readOnly && props.onCreateLinkedDoc ? props.onCreateLinkedDoc : undefined
              }
              onOpenLinkedDoc={props.onOpenLinkedDoc}
              onStageText={props.onStageText}
              onAttachSelection={props.onAttachSelection}
              onPreviewImage={props.onPreviewImage}
            />
          </div>
        )}
      </div>

      {!isPdf && rawMode ? (
        <div className="rk-scroll flex flex-1 flex-col overflow-hidden bg-card px-8 pt-8 pb-44">
          <div className="mx-auto flex min-h-0 w-full max-w-[780px] flex-1 flex-col">
            <div className="mb-3 flex shrink-0 items-center justify-between border-b border-border pb-2.5 text-label font-medium text-muted-foreground">
              <span>
                {props.readOnly
                  ? isEn
                    ? "Markdown source (read-only)"
                    : "Markdown 源码（只读）"
                  : isEn
                    ? "Markdown source (editable)"
                    : "Markdown 源码（可编辑）"}
              </span>
              <span className="tabular-nums">
                {isEn
                  ? `${rawLineCount} lines · ${rawDraft.length} chars`
                  : `${rawLineCount} 行 · ${rawDraft.length} 字符`}
              </span>
            </div>
            <textarea
              data-testid="loom-doc-raw-markdown"
              aria-label={isEn ? "Markdown source" : "Markdown 源码"}
              readOnly={props.readOnly}
              value={rawDraft}
              onChange={(e) => handleRawDraftChange(e.target.value)}
              className="rk-scroll min-h-[420px] w-full flex-1 resize-none border-0 bg-transparent p-0 font-mono text-body-sm leading-[1.7] text-foreground outline-none"
            />
          </div>
        </div>
      ) : null}
    </DocTooltipProvider>
  );
}

export function mountLoomDocumentDetailWorkspace(
  container: HTMLElement,
  initialProps: LoomDocumentDetailWorkspaceProps,
): LoomPanelMountHandle<LoomDocumentDetailWorkspaceProps> {
  return createReactPanelMount(LoomDocumentDetailWorkspace, container, initialProps);
}
