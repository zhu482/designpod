import type { CSSProperties, MouseEvent, ReactElement, ReactNode, RefObject } from "react";
import {
  Children,
  Component,
  createContext,
  Fragment,
  isValidElement,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import type { PluggableList } from "unified";
import { unified } from "unified";
import { buildPreviewSrcDoc, isHtmlPreviewFence, isPreviewableHtmlDocument } from "./html-preview";
import {
  buildSvgImageDataUrl,
  isDiagramSvgDocument,
  isPreviewableSvgDocument,
  isSvgPreviewFence,
  svgToPngBlob,
} from "./svg-preview";
import type { HastNode } from "./table-utils";
import "./markdown.web.css";
import "./markdown-table.css";
import { droppedTableHtmlText, linkLabel } from "@opendesignbot/contracts";
import { cssVariableName, pageIconBars } from "@opendesignbot/ui-tokens";
import { LayoutGrid, LOOM_ICON_STROKE_WIDTH } from "@opendesignbot/ui-web/icons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  CopyTextFallback,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  useCopyText,
} from "@opendesignbot/ui-web";
import { isDiagramFence, renderStructuredDiagram } from "./diagram";
import { CheckIcon, CopyIcon, GlobeIcon, ImageIcon } from "./icons";
import type { CanvasCardRef, ChatMarkdownProps, MarkdownCanvasPayload } from "./markdown";
import {
  closeUnterminatedFence,
  inlineMarkdownImageSrc,
  isProseFence,
  LinkFaviconsPausedContext,
  linkFaviconOrigin,
  markdownCanvasCardRef,
  markdownLinkDisplayParts,
  markdownLinkNeedsPrompt,
  markdownLinkSite,
  markdownMentionAdded,
  markdownMentionId,
  markdownPageId,
  MarkdownSendToCanvasContext,
  markRemoteImageLoaded,
  normalizeCanvasCardSyntax,
  plainTextLinkParts,
  RemoteImagesContext,
  remoteImageRenders,
  remoteMarkdownImage,
  withBlockMentions as rewriteBlockMentions,
  sanitizeMarkdownUrl,
  useLinkFavicon,
  useMarkdownSendToCanvas,
} from "./markdown";
import { useMarkdownCopy } from "./markdown-copy";
import { useMarkdownLinkCopy, useMarkdownLinkTrust } from "./markdown-link-prompt";
import { chatMathSyntax, rehypeDisplayMath } from "./markdown-math";
import { MarkdownMath } from "./markdown-math.web";
import { MarkdownTable, MarkdownTableSourceContext } from "./markdown-table";
import { isMermaidFence, mermaidSvgImage } from "./mermaid";
import { useMermaidSvg } from "./mermaid.web";
import { PAGE_ICON } from "./page-icon";

function preserveSkippedTableText() {
  return (tree: HastNode) => {
    const walk = (node: HastNode, inTableCell = false) => {
      const insideCell = inTableCell || node.tagName === "th" || node.tagName === "td";
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        if (insideCell && child.type === "raw") {
          const value = droppedTableHtmlText(child.value ?? "");
          return value === null ? child : { type: "text", value };
        }
        walk(child, insideCell);
        return child;
      });
    };
    walk(tree);
  };
}

function CopyButton({ read, label }: { read: () => string; label: string }) {
  const copy = useMarkdownCopy();
  const [copied, copyText, copyFailed, resetCopy, failedText] = useCopyText();

  return (
    <>
      <button
        type="button"
        className="rk-chat-markdown-copy"
        onClick={() => copyText(read())}
        aria-label={copied ? copy.copied : label}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
      <CopyTextFallback
        open={copyFailed}
        onOpenChange={resetCopy}
        text={failedText}
        label={label}
      />
    </>
  );
}

function CodeBlock({
  copyable,
  prose,
  ...props
}: React.ComponentPropsWithoutRef<"pre"> & { copyable: boolean; prose: boolean }) {
  const copy = useMarkdownCopy();
  const preRef = useRef<HTMLPreElement>(null);
  // The parser ends a fence's code with a newline the author didn't write.
  const readCode = useCallback(() => (preRef.current?.textContent ?? "").replace(/\n$/, ""), []);

  return (
    <div className="rk-chat-markdown-pre-wrap">
      <pre {...props} className={prose ? "rk-chat-markdown-pre-prose" : undefined} ref={preRef} />
      {copyable ? <CopyButton read={readCode} label={copy.copyCode} /> : null}
    </div>
  );
}

/** Original markdown while streaming, before any display-only closing fence is appended. */
const StreamingSourceContext = createContext<string | undefined>(undefined);

function codeElement(node: MarkdownHast | undefined) {
  return node?.children?.find((child) => child.tagName === "code");
}

function codeText(code: MarkdownHast | undefined) {
  return (code?.children ?? []).map((child) => child.value ?? "").join("");
}

/** The language a fence names, or "" when it names none. */
function fenceLanguage(node: MarkdownHast | undefined): string {
  const classNames = codeElement(node)?.properties?.className;
  const language = Array.isArray(classNames)
    ? classNames.find((name) => typeof name === "string" && name.startsWith("language-"))
    : undefined;
  return typeof language === "string" ? language.slice("language-".length) : "";
}

/** The source of a ```mermaid fence, or undefined for any other block. */
function mermaidFenceSource(node: MarkdownHast | undefined): string | undefined {
  const code = codeElement(node);
  if (!isMermaidFence(fenceLanguage(node))) {
    return undefined;
  }
  const source = codeText(code);
  return source.trim() ? source.trimEnd() : undefined;
}

/** The source of a previewable ```html fence, or undefined for tiny/non-HTML blocks. */
function htmlPreviewFenceSource(node: MarkdownHast | undefined): string | undefined {
  if (!isHtmlPreviewFence(fenceLanguage(node))) {
    return undefined;
  }
  const source = codeText(codeElement(node)).trimEnd();
  return isPreviewableHtmlDocument(source) ? source : undefined;
}

/** The source of a structured ```diagram JSON block, or undefined for raw SVG / other blocks. */
function structuredDiagramFenceSource(node: MarkdownHast | undefined): string | undefined {
  const language = fenceLanguage(node);
  if (!isDiagramFence(language)) return undefined;
  const source = codeText(codeElement(node)).trim();
  if (!source.startsWith("{")) return undefined;
  return source;
}

/** The source + diagram flag of a previewable ```svg / ```diagram fence. */
function svgFenceSource(
  node: MarkdownHast | undefined,
): { source: string; isDiagram: boolean } | undefined {
  const language = fenceLanguage(node);
  if (!isSvgPreviewFence(language)) {
    return undefined;
  }
  const source = codeText(codeElement(node)).trimEnd();
  if (!isPreviewableSvgDocument(source)) return undefined;
  return { source, isDiagram: isDiagramSvgDocument(source, language) };
}

/** True when a fenced block is closed in the original streaming source (never triggered on display-only closing fences). */
function isCompleteStreamingFence(
  node: MarkdownHast | undefined,
  streamingSource: string | undefined,
): boolean {
  if (streamingSource === undefined) return true;
  const start = node?.position?.start?.offset;
  const end = node?.position?.end?.offset;
  const fence = start === undefined ? "" : streamingSource.slice(start, end);
  const opening = fence.match(/^(`{3,}|~{3,})/);
  const lastLine = fence.slice(fence.lastIndexOf("\n") + 1);
  const closing = lastLine.match(/^(?:[ \t]*>)*[ \t]*(`{3,}|~{3,})[ \t]*$/);
  return !(
    !fence.includes("\n") ||
    !opening?.[1] ||
    !closing?.[1] ||
    opening[1][0] !== closing[1][0] ||
    closing[1].length < opening[1].length
  );
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

type SvgStageBackdrop = "checker" | "light" | "dark";

function SendToCanvasButton({
  payload,
  getPayload,
  label: customLabel,
  isZh,
}: {
  payload?: MarkdownCanvasPayload;
  getPayload?: () => MarkdownCanvasPayload;
  label?: string;
  isZh: boolean;
}) {
  const onSendToCanvas = useMarkdownSendToCanvas();
  const [sending, setSending] = useState(false);
  if (!onSendToCanvas) return null;
  const idleLabel = customLabel ?? (isZh ? "送上画布" : "Send to Canvas");
  const label = sending ? (isZh ? "发送中…" : "Sending...") : idleLabel;
  const handleClick = async () => {
    if (sending) return;
    const resolved = getPayload ? getPayload() : payload;
    if (!resolved) return;
    setSending(true);
    try {
      await onSendToCanvas(resolved);
    } finally {
      setSending(false);
    }
  };
  return (
    <button
      type="button"
      data-testid="chat-send-to-canvas-btn"
      className="rk-chat-markdown-svg-action"
      disabled={sending}
      onClick={() => void handleClick()}
    >
      {label}
    </button>
  );
}

function DiagramLightbox({
  open,
  onOpenChange,
  title,
  subtitle,
  dataUrl,
  isZh,
  onSendToWhiteboard,
  onDownloadSvg,
  onDownloadPng,
  exportingPng,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string | undefined;
  dataUrl: string;
  isZh: boolean;
  onSendToWhiteboard?: (() => void) | undefined;
  onDownloadSvg: () => void;
  onDownloadPng: () => void;
  exportingPng: boolean;
}) {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const resetView = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (open) resetView();
  }, [open, resetView]);

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = Math.round(Math.min(3.5, Math.max(0.4, prev + delta)) * 100) / 100;
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const handleWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const factor = event.deltaY < 0 ? 0.16 : -0.16;
    setScale((prev) => {
      const next = Math.round(Math.min(3.5, Math.max(0.4, prev + factor)) * 100) / 100;
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || scale <= 1) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      dragOriginRef.current = {
        x: event.clientX,
        y: event.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    },
    [pan.x, pan.y, scale],
  );

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    setPan({
      x: origin.panX + (event.clientX - origin.x),
      y: origin.panY + (event.clientY - origin.y),
    });
  }, []);

  const handlePointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      dragOriginRef.current = null;
      setDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  }, []);

  const handleDoubleClick = useCallback(() => {
    if (scale > 1.05) {
      resetView();
    } else {
      setScale(1.8);
      setPan({ x: 0, y: 0 });
    }
  }, [resetView, scale]);

  const pct = Math.round(scale * 100);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="chat-diagram-lightbox"
        aria-label={title}
        showCloseButton={false}
        overlayClassName="bg-black/80 backdrop-blur-md"
        onClick={(event) => {
          if (!(event.target as Element).closest("button, a, [data-lightbox-keep]")) {
            onOpenChange(false);
          }
        }}
        className="flex h-[min(92vh,58rem)] w-[min(95vw,76rem)] max-w-none flex-col gap-3 border-0 bg-transparent p-0 text-white shadow-none ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>

        {/* Unified Top Floating Glass Bar (1:1 parity with MediaLightbox) */}
        <div
          data-lightbox-keep=""
          className="rk-chat-diagram-lb-topbar"
        >
          <div className="rk-chat-diagram-lb-title-wrap">
            <span className="rk-chat-diagram-lb-title">{title}</span>
            {subtitle ? <span className="rk-chat-diagram-lb-subtitle">{subtitle}</span> : null}
          </div>

          <div className="rk-chat-diagram-lb-actions">
            {onSendToWhiteboard ? (
              <button
                type="button"
                className="rk-chat-diagram-lb-pill rk-chat-diagram-lb-pill-primary"
                onClick={() => {
                  onOpenChange(false);
                  onSendToWhiteboard();
                }}
              >
                {isZh ? "送进白板编辑" : "Edit on Whiteboard"}
              </button>
            ) : null}
            <button
              type="button"
              className="rk-chat-diagram-lb-pill"
              onClick={onDownloadSvg}
            >
              {isZh ? "下载 SVG" : "SVG"}
            </button>
            <button
              type="button"
              className="rk-chat-diagram-lb-pill"
              disabled={exportingPng}
              onClick={onDownloadPng}
            >
              {isZh ? "导出 PNG" : "PNG"}
            </button>
            <DialogClose
              aria-label={isZh ? "关闭预览" : "Close preview"}
              onClick={() => onOpenChange(false)}
              className="rk-chat-diagram-lb-close"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </DialogClose>
          </div>
        </div>

        {/* Center Interactive Zoom & Pan Stage */}
        <div
          ref={stageRef}
          data-lightbox-keep=""
          data-zoomed={scale > 1 ? "true" : "false"}
          data-dragging={dragging ? "true" : "false"}
          className="rk-chat-diagram-lb-stage"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
        >
          <div
            className="rk-chat-diagram-lb-paper"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            }}
          >
            <img
              src={dataUrl}
              alt={title}
              draggable={false}
              className="rk-chat-diagram-lb-img"
            />
          </div>
        </div>

        {/* Bottom Floating Glass Zoom Controls */}
        <div data-lightbox-keep="" className="rk-chat-diagram-lb-footer">
          <div className="rk-chat-diagram-lb-zoom-bar">
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-btn"
              aria-label={isZh ? "缩小" : "Zoom out"}
              onClick={() => zoomBy(-0.25)}
            >
              −
            </button>
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-readout"
              title={isZh ? "点击重置缩放" : "Reset zoom"}
              onClick={resetView}
            >
              {pct}%
            </button>
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-btn"
              aria-label={isZh ? "放大" : "Zoom in"}
              onClick={() => zoomBy(0.25)}
            >
              +
            </button>
            <span className="rk-chat-diagram-lb-zoom-sep" aria-hidden="true" />
            <button
              type="button"
              className="rk-chat-diagram-lb-zoom-fit"
              onClick={resetView}
            >
              {isZh ? "自适应" : "Fit"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StructuredDiagramBlock({
  source,
  fallback,
}: {
  source: string;
  fallback: ReactNode;
}) {
  const copy = useMarkdownCopy();
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [zoomed, setZoomed] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const isZh = /[\u4e00-\u9fff]/.test(copy.copyCode);
  const readSource = useCallback(() => source, [source]);
  const bundle = useMemo(() => renderStructuredDiagram(source), [source]);
  const dataUrl = useMemo(() => (bundle ? buildSvgImageDataUrl(bundle.svg) : undefined), [bundle]);
  const onSendToCanvas = useMarkdownSendToCanvas();

  if (!bundle || !dataUrl) return fallback;

  const diagramTitle =
    bundle.title ??
    (bundle.spec.type === "tree"
      ? isZh
        ? "结构导图"
        : "Mind Map"
      : bundle.spec.type === "architecture"
        ? isZh
          ? "系统架构图"
          : "Architecture Diagram"
        : isZh
          ? "逻辑流程图"
          : "Flow Diagram");

  const getWhiteboardPayload = (): MarkdownCanvasPayload => ({
    kind: "whiteboard",
    title: diagramTitle,
    whiteboardJson: bundle.buildWhiteboardJson(),
    svg: bundle.svg,
    source,
  });

  const downloadSvg = () => {
    triggerBlobDownload(
      new Blob([bundle.svg], { type: "image/svg+xml;charset=utf-8" }),
      `${bundle.spec.type}-diagram.svg`,
    );
  };

  const downloadPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      const png = await svgToPngBlob(bundle.svg, 2, "#ffffff");
      if (png) triggerBlobDownload(png, `${bundle.spec.type}-diagram.png`);
    } finally {
      setExportingPng(false);
    }
  };

  return (
    <div
      className="rk-chat-markdown-diagram-wrap"
      data-testid="chat-structured-diagram-preview"
      data-diagram-type={bundle.spec.type}
    >
      {mode === "preview" ? (
        <div className="rk-chat-markdown-diagram-stage">
          <div className="rk-chat-markdown-diagram-hover-bar">
            <SendToCanvasButton
              getPayload={getWhiteboardPayload}
              label={isZh ? "白板编辑" : "Edit on Whiteboard"}
              isZh={isZh}
            />
            <button
              type="button"
              className="rk-chat-markdown-svg-action"
              disabled={exportingPng}
              onClick={() => void downloadPng()}
            >
              {isZh ? "导出 PNG" : "PNG"}
            </button>
            <button
              type="button"
              className="rk-chat-markdown-svg-action"
              onClick={() => setMode("code")}
            >
              {isZh ? "源码" : "Code"}
            </button>
            <CopyButton read={readSource} label={copy.copyCode} />
          </div>
          <button
            type="button"
            className="rk-chat-markdown-diagram-zoom-btn"
            aria-label={isZh ? `放大查看${diagramTitle}` : `Zoom ${diagramTitle}`}
            onClick={() => setZoomed(true)}
          >
            <img
              src={dataUrl}
              alt={diagramTitle}
              className="rk-chat-markdown-diagram-img"
            />
          </button>
          <DiagramLightbox
            open={zoomed}
            onOpenChange={setZoomed}
            title={diagramTitle}
            subtitle={`${bundle.layout.width} × ${bundle.layout.height}`}
            dataUrl={dataUrl}
            isZh={isZh}
            onSendToWhiteboard={
              onSendToCanvas
                ? () => {
                    void onSendToCanvas(getWhiteboardPayload());
                  }
                : undefined
            }
            onDownloadSvg={downloadSvg}
            onDownloadPng={() => void downloadPng()}
            exportingPng={exportingPng}
          />
        </div>
      ) : (
        <div className="rk-chat-markdown-diagram-code-wrap">
          <div className="rk-chat-markdown-diagram-code-bar">
            <button
              type="button"
              className="rk-chat-markdown-svg-action"
              onClick={() => setMode("preview")}
            >
              {isZh ? "返回图示" : "Back to Diagram"}
            </button>
          </div>
          <div className="rk-chat-markdown-svg-code">{fallback}</div>
        </div>
      )}
    </div>
  );
}

function SvgPreviewBlock({
  source,
  isDiagram = false,
  fallback,
}: {
  source: string;
  isDiagram?: boolean;
  fallback: ReactNode;
}) {
  const copy = useMarkdownCopy();
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [backdrop, setBackdrop] = useState<SvgStageBackdrop>(isDiagram ? "light" : "checker");
  const [zoomed, setZoomed] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const isZh = /[\u4e00-\u9fff]/.test(copy.copyCode);
  const readSource = useCallback(() => source, [source]);
  const dataUrl = useMemo(() => buildSvgImageDataUrl(source), [source]);

  if (!dataUrl) return fallback;

  const downloadSvg = () => {
    triggerBlobDownload(
      new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
      isDiagram ? "architecture-diagram.svg" : "graphic.svg",
    );
  };

  const downloadPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      const png = await svgToPngBlob(source, 2);
      if (png) triggerBlobDownload(png, isDiagram ? "architecture-diagram.png" : "graphic.png");
    } finally {
      setExportingPng(false);
    }
  };

  if (isDiagram) {
    return (
      <div
        className="rk-chat-markdown-diagram-wrap"
        data-testid="chat-svg-diagram-preview"
      >
        {mode === "preview" ? (
          <div className="rk-chat-markdown-diagram-stage">
            <div className="rk-chat-markdown-diagram-hover-bar">
              <SendToCanvasButton payload={{ kind: "svg", source }} isZh={isZh} />
              <button
                type="button"
                className="rk-chat-markdown-svg-action"
                disabled={exportingPng}
                onClick={() => void downloadPng()}
              >
                {isZh ? "导出 PNG" : "PNG"}
              </button>
              <button
                type="button"
                className="rk-chat-markdown-svg-action"
                onClick={() => setMode("code")}
              >
                {isZh ? "源码" : "Code"}
              </button>
              <CopyButton read={readSource} label={copy.copyCode} />
            </div>
            <button
              type="button"
              className="rk-chat-markdown-diagram-zoom-btn"
              aria-label={isZh ? "放大查看架构图" : "Zoom architecture diagram"}
              onClick={() => setZoomed(true)}
            >
              <img
                src={dataUrl}
                alt={isZh ? "架构流程图" : "Architecture diagram"}
                className="rk-chat-markdown-diagram-img"
              />
            </button>
            <DiagramLightbox
              open={zoomed}
              onOpenChange={setZoomed}
              title={isZh ? "架构图预览" : "Architecture Diagram"}
              dataUrl={dataUrl}
              isZh={isZh}
              onDownloadSvg={downloadSvg}
              onDownloadPng={() => void downloadPng()}
              exportingPng={exportingPng}
            />
          </div>
        ) : (
          <div className="rk-chat-markdown-html-preview rk-chat-markdown-svg-preview">
            <div className="rk-chat-markdown-html-toolbar">
              <button
                type="button"
                className="rk-chat-markdown-svg-action"
                onClick={() => setMode("preview")}
              >
                {isZh ? "返回图示" : "Back to diagram"}
              </button>
              <div className="rk-chat-markdown-svg-actions">
                <button
                  type="button"
                  className="rk-chat-markdown-svg-action"
                  onClick={downloadSvg}
                >
                  {isZh ? "下载 SVG" : "SVG"}
                </button>
                <CopyButton read={readSource} label={copy.copyCode} />
              </div>
            </div>
            <div className="rk-chat-markdown-html-code">{fallback}</div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rk-chat-markdown-html-preview rk-chat-markdown-svg-preview" data-testid="chat-svg-preview">
      <div className="rk-chat-markdown-html-toolbar">
        <div className="rk-chat-markdown-svg-toolbar-left">
          <fieldset
            className="rk-chat-markdown-html-tabs"
            aria-label={isZh ? "SVG 视图切换" : "SVG view mode"}
          >
            <button
              type="button"
              className="rk-chat-markdown-html-tab"
              aria-pressed={mode === "preview"}
              onClick={() => setMode("preview")}
            >
              {isZh ? "预览" : "Preview"}
            </button>
            <button
              type="button"
              className="rk-chat-markdown-html-tab"
              aria-pressed={mode === "code"}
              onClick={() => setMode("code")}
            >
              {isZh ? "代码" : "Code"}
            </button>
          </fieldset>
          {mode === "preview" ? (
            <fieldset
              className="rk-chat-markdown-svg-backdrops"
              aria-label={isZh ? "SVG 背景底色" : "SVG backdrop"}
            >
              {(
                [
                  { id: "checker", label: isZh ? "透明" : "Grid" },
                  { id: "light", label: isZh ? "浅底" : "Light" },
                  { id: "dark", label: isZh ? "深底" : "Dark" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="rk-chat-markdown-svg-backdrop-btn"
                  aria-pressed={backdrop === item.id}
                  onClick={() => setBackdrop(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </fieldset>
          ) : null}
        </div>
        <div className="rk-chat-markdown-svg-actions">
          <SendToCanvasButton payload={{ kind: "svg", source }} isZh={isZh} />
          <button
            type="button"
            className="rk-chat-markdown-svg-action"
            onClick={downloadSvg}
          >
            {isZh ? "下载 SVG" : "SVG"}
          </button>
          <button
            type="button"
            className="rk-chat-markdown-svg-action"
            disabled={exportingPng}
            onClick={() => void downloadPng()}
          >
            {isZh ? "导出 PNG" : "PNG"}
          </button>
          <CopyButton read={readSource} label={copy.copyCode} />
        </div>
      </div>
      {mode === "preview" ? (
        <>
          <div className="rk-chat-markdown-svg-stage" data-bg={backdrop}>
            <button
              type="button"
              className="rk-chat-markdown-svg-zoom-btn"
              aria-label={isZh ? "放大查看 SVG" : "Zoom SVG preview"}
              onClick={() => setZoomed(true)}
            >
              <img
                src={dataUrl}
                alt={isZh ? "SVG 矢量图预览" : "SVG preview"}
                className="rk-chat-markdown-svg-img"
              />
            </button>
          </div>
          <AlertDialog open={zoomed} onOpenChange={setZoomed}>
            <AlertDialogContent className="max-w-[min(920px,92vw)]">
              <AlertDialogHeader>
                <AlertDialogTitle>{isZh ? "SVG 预览" : "SVG Preview"}</AlertDialogTitle>
              </AlertDialogHeader>
              <div className="rk-chat-markdown-svg-stage rk-chat-markdown-svg-stage-lg" data-bg={backdrop}>
                <img
                  src={dataUrl}
                  alt={isZh ? "SVG 大图预览" : "Expanded SVG preview"}
                  className="rk-chat-markdown-svg-img rk-chat-markdown-svg-img-lg"
                />
              </div>
              <AlertDialogFooter>
                <AlertDialogAction variant="outline" onClick={downloadSvg}>
                  {isZh ? "下载 SVG" : "Download SVG"}
                </AlertDialogAction>
                <AlertDialogAction variant="outline" onClick={() => void downloadPng()}>
                  {isZh ? "导出 PNG" : "Export PNG"}
                </AlertDialogAction>
                <AlertDialogCancel>{isZh ? "关闭" : "Close"}</AlertDialogCancel>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : (
        <div className="rk-chat-markdown-html-code">{fallback}</div>
      )}
    </div>
  );
}

function HtmlPreviewBlock({ source, fallback }: { source: string; fallback: ReactNode }) {
  const copy = useMarkdownCopy();
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const isZh = /[\u4e00-\u9fff]/.test(copy.copyCode);
  const readSource = useCallback(() => source, [source]);
  const srcDoc = useMemo(() => buildPreviewSrcDoc(source), [source]);

  return (
    <div className="rk-chat-markdown-html-preview">
      <div className="rk-chat-markdown-html-toolbar">
        <fieldset
          className="rk-chat-markdown-html-tabs"
          aria-label={isZh ? "HTML 视图切换" : "HTML view mode"}
        >
          <button
            type="button"
            className="rk-chat-markdown-html-tab"
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
          >
            {isZh ? "预览" : "Preview"}
          </button>
          <button
            type="button"
            className="rk-chat-markdown-html-tab"
            aria-pressed={mode === "code"}
            onClick={() => setMode("code")}
          >
            {isZh ? "代码" : "Code"}
          </button>
        </fieldset>
        <div className="rk-chat-markdown-svg-actions">
          <SendToCanvasButton payload={{ kind: "html", source }} isZh={isZh} />
          <CopyButton read={readSource} label={copy.copyCode} />
        </div>
      </div>
      {mode === "preview" ? (
        <iframe
          className="rk-chat-markdown-html-iframe"
          data-testid="chat-html-preview"
          title={isZh ? "HTML 实时预览" : "HTML live preview"}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
        />
      ) : (
        <div className="rk-chat-markdown-html-code">{fallback}</div>
      )}
    </div>
  );
}

function MermaidDiagram({ source, fallback }: { source: string; fallback: ReactNode }) {
  const copy = useMarkdownCopy();
  const hasSendToCanvas = Boolean(useMarkdownSendToCanvas());
  const isZh = /[\u4e00-\u9fff]/.test(copy.copyCode);
  const svg = useMermaidSvg(source);
  const readSource = useCallback(() => source, [source]);
  const image = svg ? mermaidSvgImage(svg) : undefined;
  // Rendering, or source Mermaid cannot draw: the code block keeps the content readable.
  if (!image) return fallback;
  return (
    <div className="rk-chat-markdown-pre-wrap">
      {hasSendToCanvas && svg ? (
        <div className="rk-chat-markdown-html-toolbar">
          <span className="rk-chat-markdown-svg-action">{isZh ? "流程图" : "Diagram"}</span>
          <div className="rk-chat-markdown-svg-actions">
            <SendToCanvasButton payload={{ kind: "mermaid", source, svg }} isZh={isZh} />
            <CopyButton read={readSource} label={copy.copyDiagramSource} />
          </div>
        </div>
      ) : (
        <CopyButton read={readSource} label={copy.copyDiagramSource} />
      )}
      <figure className="rk-chat-markdown-diagram" data-testid="chat-diagram">
        {/* An image, not inline SVG: nothing in a diagram can script or style the page. */}
        <img
          src={image.src}
          width={image.width}
          height={image.height}
          alt={image.alt}
          style={{ "--rk-diagram-width": `${image.width}px` } as CSSProperties}
        />
      </figure>
    </div>
  );
}

function MarkdownPre({
  node,
  ...props
}: React.ComponentPropsWithoutRef<"pre"> & { node?: MarkdownHast }) {
  const streamingSource = useContext(StreamingSourceContext);
  const structuredDiagram = structuredDiagramFenceSource(node);
  const diagram = structuredDiagram === undefined ? mermaidFenceSource(node) : undefined;
  const htmlPreview =
    structuredDiagram === undefined && diagram === undefined
      ? htmlPreviewFenceSource(node)
      : undefined;
  const svgPreview =
    structuredDiagram === undefined && diagram === undefined && htmlPreview === undefined
      ? svgFenceSource(node)
      : undefined;
  const prose =
    structuredDiagram === undefined &&
    diagram === undefined &&
    htmlPreview === undefined &&
    svgPreview === undefined &&
    isProseFence(fenceLanguage(node));
  const codeBlock = (
    <CodeBlock {...props} copyable={/\S/.test(codeText(codeElement(node)))} prose={prose} />
  );
  if (
    structuredDiagram === undefined &&
    diagram === undefined &&
    htmlPreview === undefined &&
    svgPreview === undefined
  ) {
    return codeBlock;
  }
  // Parser offsets identify the fence inside quotes and lists too. Inspect the original source,
  // since a display-only closing fence must never trigger a diagram, SVG, or HTML preview render.
  if (!isCompleteStreamingFence(node, streamingSource)) {
    return codeBlock;
  }
  if (structuredDiagram !== undefined) {
    return <StructuredDiagramBlock source={structuredDiagram} fallback={codeBlock} />;
  }
  if (diagram !== undefined) {
    return <MermaidDiagram source={diagram} fallback={codeBlock} />;
  }
  if (htmlPreview !== undefined) {
    return <HtmlPreviewBlock source={htmlPreview} fallback={codeBlock} />;
  }
  if (svgPreview !== undefined) {
    return (
      <SvgPreviewBlock
        source={svgPreview.source}
        isDiagram={svgPreview.isDiagram}
        fallback={codeBlock}
      />
    );
  }
  return codeBlock;
}

type EnclosingLink = false | "open" | "rejected";

const InsideLinkContext = createContext<EnclosingLink>(false);

const ConfirmLinkContext = createContext<(url: string) => void>(() => undefined);

function pageOrigin() {
  if (typeof window === "undefined") return null;
  const origin = window.location.origin;
  return origin && origin !== "null" ? origin : null;
}

function holdExternalLink(
  event: MouseEvent<HTMLAnchorElement>,
  request: (url: string) => void,
  trustedSites: readonly string[],
) {
  if (event.button !== 0 && event.button !== 1) return;
  const destination = event.currentTarget.href;
  if (!destination || !markdownLinkNeedsPrompt(destination, pageOrigin(), trustedSites)) return;
  event.preventDefault();
  request(destination);
}

function ExternalLinkUrl({ url }: { url: string }) {
  const parts = markdownLinkDisplayParts(url);
  if (!parts) return url;
  return (
    <>
      {parts.before}
      <strong className="font-semibold">{parts.host}</strong>
      {parts.after}
    </>
  );
}

function openExternalLink(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function ExternalLinkAlert({ url, onDismiss }: { url: string; onDismiss: () => void }) {
  const copy = useMarkdownLinkCopy();
  const { trust } = useMarkdownLinkTrust();
  const site = trust ? markdownLinkSite(url) : undefined;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>{copy.title}</AlertDialogTitle>
          <AlertDialogDescription className="break-all text-left text-foreground">
            <ExternalLinkUrl url={url} />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
          {trust && site ? (
            <AlertDialogAction
              variant="outline"
              className="h-auto min-h-8 shrink whitespace-normal break-all"
              onClick={() => {
                openExternalLink(url);
                trust(url);
                onDismiss();
              }}
            >
              {copy.alwaysOpen(site)}
            </AlertDialogAction>
          ) : null}
          <AlertDialogAction
            onClick={() => {
              openExternalLink(url);
              onDismiss();
            }}
          >
            {copy.open}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function useExternalLinkConfirm() {
  const [url, setUrl] = useState<string | null>(null);
  const request = useCallback((destination: string) => {
    setUrl(destination);
  }, []);
  const dialog = url ? <ExternalLinkAlert url={url} onDismiss={() => setUrl(null)} /> : null;
  return { request, dialog };
}

/** Opens a link the way a chat link opens: through the prompt unless it is in-app or trusted. */
export function useExternalLinkOpener(): { open: (url: string) => void; dialog: ReactNode } {
  const { request, dialog } = useExternalLinkConfirm();
  const { sites } = useMarkdownLinkTrust();
  const open = useCallback(
    (url: string) => {
      if (markdownLinkNeedsPrompt(url, pageOrigin(), sites)) request(url);
      else openExternalLink(url);
    },
    [request, sites],
  );
  return { open, dialog };
}

/** Sends clicks on links drawn inside an element, such as a chart's SVG, through the prompt. */
export function useLinkPrompt(container: RefObject<HTMLElement | null>): ReactNode {
  const { open, dialog } = useExternalLinkOpener();
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const hold = (event: globalThis.MouseEvent) => {
      if (event.button !== 0 && event.button !== 1) return;
      const anchor = event.target instanceof Element ? event.target.closest("a") : null;
      const href = anchor && element.contains(anchor) ? anchor.getAttribute("href") : null;
      if (!href) return;
      event.preventDefault();
      open(new URL(href, document.baseURI).href);
    };
    element.addEventListener("click", hold);
    element.addEventListener("auxclick", hold);
    return () => {
      element.removeEventListener("click", hold);
      element.removeEventListener("auxclick", hold);
    };
  }, [container, open]);
  return dialog;
}

function ConfirmableAnchor({ href, ...props }: React.ComponentPropsWithoutRef<"a">) {
  const request = useContext(ConfirmLinkContext);
  const { sites } = useMarkdownLinkTrust();
  return (
    <a
      {...props}
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(event) => holdExternalLink(event, request, sites)}
      onAuxClick={(event) => holdExternalLink(event, request, sites)}
    />
  );
}

type MarkdownHast = {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownHast[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
};

function hastString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function linkHost(href: string): string {
  try {
    return new URL(href).host || href;
  } catch {
    return href;
  }
}

function soleRemoteImage(node: MarkdownHast | undefined):
  | {
      href: string;
      host: string;
      alt?: string;
      title?: string;
    }
  | undefined {
  const parts = (node?.children ?? []).filter((child) => {
    if (child.type === "text") return Boolean(child.value?.trim());
    return child.type === "element";
  });
  const only = parts.length === 1 ? parts[0] : undefined;
  if (only?.tagName !== "img") return undefined;
  const remote = remoteMarkdownImage(hastString(only.properties?.src) ?? "");
  if (!remote) return undefined;
  return {
    ...remote,
    alt: hastString(only.properties?.alt),
    title: hastString(only.properties?.title),
  };
}

function RemoteImageButton({
  image,
  alt,
  title,
  onLoad,
}: {
  image: { href: string; host: string };
  alt?: string;
  title?: string;
  onLoad: () => void;
}) {
  return (
    <button
      type="button"
      className="rk-chat-markdown-image"
      title={title}
      onClick={() => {
        markRemoteImageLoaded(image.href);
        onLoad();
      }}
    >
      <ImageIcon />
      {alt ? <span>{alt}</span> : null}
      <span className="rk-chat-markdown-image-host">{image.host}</span>
    </button>
  );
}

function MarkdownImage({ src = "", alt, title }: { src?: string; alt?: string; title?: string }) {
  const enclosingLink = useContext(InsideLinkContext);
  const loadRemote = useContext(RemoteImagesContext);
  const remote = remoteMarkdownImage(src);
  // Bumping this redraws after a tap. Whether the image shows is read from the current URL.
  const [, setRevision] = useState(0);
  const rejectedLink = enclosingLink === "rejected";
  if (inlineMarkdownImageSrc(src)) {
    return <img src={src} alt={alt ?? ""} title={title} loading="lazy" />;
  }
  if (remote && remoteImageRenders(remote.href, loadRemote, rejectedLink)) {
    return (
      <img
        src={remote.href}
        alt={alt ?? ""}
        title={title}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
    );
  }
  if (!remote || enclosingLink !== false) return alt || remote?.host || src;
  return (
    <RemoteImageButton
      image={remote}
      alt={alt}
      title={title}
      onLoad={() => setRevision((revision) => revision + 1)}
    />
  );
}

function LinkedRemoteImage({
  href,
  image,
  alt,
  title,
}: {
  href: string;
  image: { href: string; host: string };
  alt?: string;
  title?: string;
}) {
  const loadRemote = useContext(RemoteImagesContext);
  const [, setRevision] = useState(0);
  if (remoteImageRenders(image.href, loadRemote, false)) {
    return (
      <ConfirmableAnchor href={href}>
        <img
          src={image.href}
          alt={alt ?? ""}
          title={title}
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      </ConfirmableAnchor>
    );
  }
  return (
    <span className="rk-chat-markdown-linked-image">
      <RemoteImageButton
        image={image}
        alt={alt}
        title={title}
        onLoad={() => setRevision((revision) => revision + 1)}
      />
      <ConfirmableAnchor href={href}>{linkHost(href)}</ConfirmableAnchor>
    </span>
  );
}

/** The label when it is plain text, the only kind that can be a bare URL. */
function hastText(node: MarkdownHast | undefined): string | undefined {
  const children = node?.children ?? [];
  if (!children.every((child) => child.type === "text")) return undefined;
  return children.map((child) => child.value ?? "").join("");
}

function hastHasImage(node: MarkdownHast | undefined): boolean {
  return (node?.children ?? []).some((child) => child.tagName === "img" || hastHasImage(child));
}

function LinkFavicon({ href }: { href: string }) {
  const { icon, unusable } = useLinkFavicon(href);
  return (
    <span
      aria-hidden="true"
      className={icon ? "rk-chat-link-tile rk-chat-link-tile-icon" : "rk-chat-link-tile"}
    >
      {icon ? (
        <img
          src={icon}
          alt=""
          draggable={false}
          onLoad={(event) => {
            // A 1×1 image is a tracking pixel, not an icon.
            const image = event.currentTarget;
            if (image.naturalWidth <= 1 || image.naturalHeight <= 1) unusable();
          }}
          onError={unusable}
        />
      ) : (
        <GlobeIcon />
      )}
    </span>
  );
}

/** A link to a website, drawn with its site icon before the label. */
function WebsiteLink({
  href,
  children,
  className,
  ...props
}: React.ComponentPropsWithoutRef<"a"> & { href: string; children: ReactNode }) {
  return (
    <ConfirmableAnchor
      {...props}
      href={href}
      className={className ? `rk-chat-link ${className}` : "rk-chat-link"}
    >
      <LinkFavicon href={href} />
      {/* bdi: direction characters in a label cannot reorder the text around the link. */}
      <bdi className="rk-chat-link-label">{children}</bdi>
    </ConfirmableAnchor>
  );
}

function MarkdownAnchor({
  node,
  ...props
}: React.ComponentPropsWithoutRef<"a"> & { node?: MarkdownHast }) {
  const loadRemote = useContext(RemoteImagesContext);
  const {
    renderMention,
    onOpenPage: openPage,
    onOpenCanvasCard: openCanvasCard,
    renderCanvasCard,
  } = useContext(InlineChipsContext);
  const href = typeof props.href === "string" ? props.href : "";
  const pageId = markdownPageId(href);
  if (pageId) {
    return (
      <PageChip pageId={pageId} openPage={openPage}>
        {props.children}
      </PageChip>
    );
  }
  const canvasCard = markdownCanvasCardRef(href);
  if (canvasCard) {
    if (renderCanvasCard) {
      return <>{renderCanvasCard(canvasCard, props.children)}</>;
    }
    return (
      <CanvasCardChip cardRef={canvasCard} openCanvasCard={openCanvasCard}>
        {props.children}
      </CanvasCardChip>
    );
  }
  const mentionId = markdownMentionId(href);
  if (mentionId) {
    const name = hastText(node) ?? "";
    const chip = renderMention?.(mentionId, name);
    // An added name isn't in the message text, so a selection must not carry it into a quote.
    if (chip && markdownMentionAdded(href)) return <span className="select-none">{chip}</span>;
    return chip ?? <span>{props.children}</span>;
  }
  const image = href ? soleRemoteImage(node) : undefined;
  if (image && !remoteImageRenders(image.href, loadRemote, false)) {
    return <LinkedRemoteImage href={href} image={image} alt={image.alt} title={image.title} />;
  }
  // urlTransform blanks unsafe URLs. Keep their text without a link that opens the app again.
  const opens = Boolean(props.href);
  const text = hastText(node);
  const link =
    opens && linkFaviconOrigin(href) && !hastHasImage(node) ? (
      <WebsiteLink {...props} href={href}>
        {text === undefined ? props.children : linkLabel(text, href)}
      </WebsiteLink>
    ) : opens ? (
      <ConfirmableAnchor {...props} />
    ) : (
      <span>{props.children}</span>
    );
  return (
    <InsideLinkContext.Provider value={opens ? "open" : "rejected"}>
      {link}
    </InsideLinkContext.Provider>
  );
}

function PageChip({
  pageId,
  openPage,
  children,
}: {
  pageId: string;
  openPage: ((pageId: string) => void) | undefined;
  children: ReactNode;
}) {
  return openPage ? (
    <button type="button" className="rk-chat-page-chip" onClick={() => openPage(pageId)}>
      <PageIcon className="rk-chat-page-chip-icon" />
      <span className="rk-chat-page-chip-title">{children}</span>
    </button>
  ) : (
    <span>{children}</span>
  );
}

function CanvasGridIcon({ className }: { className?: string }) {
  return (
    <LayoutGrid
      aria-hidden="true"
      strokeWidth={LOOM_ICON_STROKE_WIDTH}
      className={className}
      style={{ width: "0.95em", height: "0.95em" }}
    />
  );
}

function CanvasCardChip({
  cardRef,
  openCanvasCard,
  children,
}: {
  cardRef: CanvasCardRef;
  openCanvasCard: ((ref: CanvasCardRef) => void) | undefined;
  children: ReactNode;
}) {
  return openCanvasCard ? (
    <button
      type="button"
      className="rk-chat-page-chip rk-chat-canvas-chip"
      onClick={() => openCanvasCard(cardRef)}
    >
      <CanvasGridIcon className="rk-chat-page-chip-icon" />
      <span className="rk-chat-page-chip-title">{children}</span>
    </button>
  ) : (
    <span>{children}</span>
  );
}

/** What a chip in the text does: a mention's rendering, and opening a linked page or canvas card. */
const InlineChipsContext = createContext<
  Pick<ChatMarkdownProps, "renderMention" | "onOpenPage" | "onOpenCanvasCard" | "renderCanvasCard">
>({});

/** The page icon (see `PAGE_ICON`), sized by its container. */
export function PageIcon({ className }: { className?: string }) {
  const { width: w, height: h, radius: r, foldX, foldY } = PAGE_ICON;
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} className={className}>
      <path
        d={`M${r} 0.25H${foldX}L${w - 0.25} ${foldY}V${h - r}A${r - 0.25} ${r - 0.25} 0 0 1 ${w - r} ${h - 0.25}H${r}A${r - 0.25} ${r - 0.25} 0 0 1 0.25 ${h - r}V${r}A${r - 0.25} ${r - 0.25} 0 0 1 ${r} 0.25Z`}
        fill="var(--page-icon-sheet)"
        stroke="var(--page-icon-edge)"
        strokeWidth="0.5"
      />
      <path
        d={`M${foldX} 0.25L${w - 0.25} ${foldY}H${foldX + 2}A2 2 0 0 1 ${foldX} ${foldY - 2}Z`}
        fill="var(--page-icon-fold)"
      />
      {PAGE_ICON.lines.map((line) => (
        <rect
          key={line.y}
          x={line.x}
          y={line.y}
          width={line.width}
          height={line.height}
          rx={line.height / 2}
          fill={`var(${cssVariableName(line.token)})`}
        />
      ))}
      {PAGE_ICON.bars.map((bar, index) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={bar.y}
          width={PAGE_ICON.barWidth}
          height={bar.height}
          rx={PAGE_ICON.barWidth / 2}
          fill={pageIconBars[index]}
        />
      ))}
    </svg>
  );
}

function isCanvasCardElement(node: ReactNode): boolean {
  if (!isValidElement(node) || node.type !== MarkdownAnchor) return false;
  const href = (node.props as { href?: unknown }).href;
  return typeof href === "string" && Boolean(markdownCanvasCardRef(href));
}

function isLineBreakElement(node: ReactNode): boolean {
  return isValidElement(node) && node.type === "br";
}

function trimTrailingBreaksAndSpaces(nodes: ReactNode[]): ReactNode[] {
  const next = [...nodes];
  while (next.length > 0) {
    const tail = next[next.length - 1];
    if (isLineBreakElement(tail) || (typeof tail === "string" && tail.trim() === "")) {
      next.pop();
      continue;
    }
    if (typeof tail === "string") {
      const trimmed = tail.replace(/\s+$/, "");
      if (!trimmed) {
        next.pop();
        continue;
      }
      next[next.length - 1] = trimmed;
    }
    break;
  }
  return next;
}

const TRAILING_CARD_PUNCTUATION_RE = /^[\s。！？.!?,，、;；]+$/;
const LEADING_CARD_SEPARATOR_RE = /^[\s：:—–\-·|]+/;
const LIST_BLOCK_CHILD_TAGS = new Set([
  "ul",
  "ol",
  "p",
  "div",
  "blockquote",
  "pre",
  "table",
  "hr",
]);

function isListBlockChild(node: ReactNode): boolean {
  if (!isValidElement(node)) return false;
  if (typeof node.type === "string") {
    return LIST_BLOCK_CHILD_TAGS.has(node.type);
  }
  return node.type === MarkdownParagraph || node.type === MarkdownPre;
}

function splitCanvasCardSegments(
  childNodes: ReactNode[],
  options: {
    paragraphProps?: React.ComponentPropsWithoutRef<"p">;
    preserveBlockChildren?: boolean;
    captionAfterCardClass?: string;
  } = {},
): ReactNode[] {
  const { paragraphProps, preserveBlockChildren = false, captionAfterCardClass } = options;
  const segments: ReactNode[] = [];
  let inlineBuffer: ReactNode[] = [];
  let afterCard = false;
  let sawCard = false;

  const flushBuffer = () => {
    const cleaned = trimTrailingBreaksAndSpaces(inlineBuffer);
    inlineBuffer = [];
    if (cleaned.length > 0) {
      const pClassName =
        sawCard && captionAfterCardClass
          ? [paragraphProps?.className, captionAfterCardClass].filter(Boolean).join(" ")
          : paragraphProps?.className;
      segments.push(
        <p key={`p-${segments.length}`} {...paragraphProps} className={pClassName}>
          {cleaned}
        </p>,
      );
    }
  };

  for (const item of childNodes) {
    if (isCanvasCardElement(item)) {
      flushBuffer();
      segments.push(
        <div key={`card-${segments.length}`} className="rk-chat-canvas-card-block">
          {item}
        </div>,
      );
      afterCard = true;
      sawCard = true;
      continue;
    }

    if (preserveBlockChildren && isListBlockChild(item)) {
      flushBuffer();
      afterCard = false;
      segments.push(item);
      continue;
    }

    if (afterCard) {
      if (isLineBreakElement(item)) continue;
      if (typeof item === "string") {
        if (TRAILING_CARD_PUNCTUATION_RE.test(item)) continue;
        const stripped = item.replace(LEADING_CARD_SEPARATOR_RE, "");
        if (!stripped) continue;
        afterCard = false;
        inlineBuffer.push(stripped);
        continue;
      }
      afterCard = false;
    }

    inlineBuffer.push(item);
  }

  flushBuffer();
  return segments;
}

function MarkdownParagraph({
  node: _node,
  children,
  ...props
}: React.ComponentPropsWithoutRef<"p"> & { node?: MarkdownHast }) {
  const { renderCanvasCard } = useContext(InlineChipsContext);
  if (!renderCanvasCard) {
    return <p {...props}>{children}</p>;
  }

  const childNodes = Children.toArray(children);
  if (!childNodes.some(isCanvasCardElement)) {
    return <p {...props}>{children}</p>;
  }

  return <>{splitCanvasCardSegments(childNodes, { paragraphProps: props })}</>;
}

function MarkdownListItem({
  node: _node,
  children,
  className,
  ...props
}: React.ComponentPropsWithoutRef<"li"> & { node?: MarkdownHast }) {
  const { renderCanvasCard } = useContext(InlineChipsContext);
  if (!renderCanvasCard) {
    return (
      <li className={className} {...props}>
        {children}
      </li>
    );
  }

  const childNodes = Children.toArray(children);
  if (!childNodes.some(isCanvasCardElement)) {
    return (
      <li className={className} {...props}>
        {children}
      </li>
    );
  }

  const segments = splitCanvasCardSegments(childNodes, {
    preserveBlockChildren: true,
    captionAfterCardClass: "rk-chat-canvas-card-caption",
  });
  const mergedClassName = className
    ? `${className} rk-chat-canvas-card-item`
    : "rk-chat-canvas-card-item";

  return (
    <li className={mergedClassName} {...props}>
      {segments}
    </li>
  );
}

const components: Components = {
  p: MarkdownParagraph,
  li: MarkdownListItem,
  a: MarkdownAnchor,
  img({ node: _node, src, alt, title }) {
    return (
      <MarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} title={title} />
    );
  },
  pre: MarkdownPre,
  span({ node, children, ...props }) {
    const display = node?.properties["data-math"];
    const source = node?.properties["data-math-source"];
    if ((display === "inline" || display === "block") && typeof source === "string") {
      return <MarkdownMath tex={codeText(node)} source={source} display={display === "block"} />;
    }
    return <span {...props}>{children}</span>;
  },
  table({ node, children, ...props }) {
    return (
      <MarkdownTable node={node} tableProps={props}>
        {children}
      </MarkdownTable>
    );
  },
};

type PlainTextState = { text: string; failed: boolean };

/** The parser recurses, so a pathological message can exhaust the stack; show it as plain text. */
class PlainTextOnFailure extends Component<{ text: string; children: ReactNode }, PlainTextState> {
  override state = { text: this.props.text, failed: false };

  static getDerivedStateFromProps(props: { text: string }, state: PlainTextState) {
    return props.text === state.text ? null : { text: props.text, failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <p className="whitespace-pre-wrap">{this.props.text}</p>
    ) : (
      this.props.children
    );
  }
}

export function LinkifiedText({
  children,
  onOpenPage,
}: {
  children: string;
  onOpenPage?: (pageId: string) => void;
}) {
  const { request, dialog } = useExternalLinkConfirm();
  return (
    <ConfirmLinkContext.Provider value={request}>
      {plainTextLinkParts(children).map((part, index) =>
        part.type === "text" ? (
          part.value
        ) : part.type === "page" ? (
          <PageChip key={index} pageId={part.pageId} openPage={onOpenPage}>
            {part.value}
          </PageChip>
        ) : linkFaviconOrigin(part.href) ? (
          <WebsiteLink key={index} href={part.href} className="rk-chat-link-in-bubble">
            {linkLabel(part.value, part.href)}
          </WebsiteLink>
        ) : (
          <ConfirmableAnchor key={index} href={part.href} className="underline">
            {part.value}
          </ConfirmableAnchor>
        ),
      )}
      {dialog}
    </ConfirmLinkContext.Provider>
  );
}

const remarkPlugins: PluggableList = [remarkGfm, ...chatMathSyntax, remarkBreaks];
const blockParser = unified().use(remarkParse).use(remarkPlugins);

export function withBlockMentions(
  blocks: Parameters<typeof rewriteBlockMentions>[0],
  mentions: Parameters<typeof rewriteBlockMentions>[1],
) {
  return rewriteBlockMentions(blocks, mentions, blockParser);
}

const rehypePlugins = [preserveSkippedTableText, rehypeDisplayMath];

// MarkdownImage decides what an image source may do, so it receives the source as written.
function urlTransform(url: string, key: string) {
  return key === "src" ||
    markdownMentionId(url) ||
    markdownPageId(url) ||
    markdownCanvasCardRef(url)
    ? url
    : (sanitizeMarkdownUrl(url, true) ?? "");
}

function renderMarkdown(source: string) {
  return ReactMarkdown({
    children: source,
    components,
    remarkPlugins,
    rehypePlugins,
    skipHtml: true,
    urlTransform,
  });
}

// Parsing is most of the cost of drawing a message, and opening a chat again draws every message
// again. The output depends only on the source, so finished text is parsed once. The cache is
// bounded by total text, and long documents are not kept.
const renderedSources = new Map<string, ReactElement>();
const RENDERED_TEXT_LIMIT = 2_000_000;
const CACHED_SOURCE_LIMIT = 50_000;
let renderedTextLength = 0;

function renderFinishedMarkdown(source: string) {
  if (source.length > CACHED_SOURCE_LIMIT) return renderMarkdown(source);
  let rendered = renderedSources.get(source);
  if (rendered) {
    renderedSources.delete(source);
  } else {
    rendered = renderMarkdown(source);
    renderedTextLength += source.length;
  }
  renderedSources.set(source, rendered);
  for (const oldest of renderedSources.keys()) {
    if (renderedTextLength <= RENDERED_TEXT_LIMIT) break;
    renderedSources.delete(oldest);
    renderedTextLength -= oldest.length;
  }
  return rendered;
}

const MarkdownBlock = memo(function MarkdownBlock({
  source,
  streaming,
}: {
  source: string;
  streaming: boolean;
}) {
  const parsed = streaming ? closeUnterminatedFence(source) : source;
  return (
    <StreamingSourceContext.Provider value={streaming ? source : undefined}>
      <MarkdownTableSourceContext.Provider value={parsed}>
        {streaming ? renderMarkdown(parsed) : renderFinishedMarkdown(parsed)}
      </MarkdownTableSourceContext.Provider>
    </StreamingSourceContext.Provider>
  );
});

// A block is keyed by its kind and how many of that kind precede it, as react-markdown keys
// elements, so a table keeps its sort, page and dialog when text before it changes.
type SourceBlock = { start: number; source: string; type: string; key: string };
type SplitSource = { text: string; blocks: SourceBlock[] };

// Link and footnote definitions apply to the whole document, so such text is never split.
const definition = /\]:/;

/**
 * Top-level blocks of streamed text. Appended text can still change the last block, or join the
 * one before it (a list continued after a blank line), so only those two are parsed again.
 */
function splitSource(text: string, previous: SplitSource | undefined): SplitSource {
  const whole = { text, blocks: [{ start: 0, source: text, type: "root", key: "root-0" }] };
  if (definition.test(text)) return whole;
  const kept = previous && text.startsWith(previous.text) ? previous.blocks.slice(0, -2) : [];
  const from = previous?.blocks[kept.length]?.start ?? 0;
  const tail = text.slice(from);
  let parsed: { start: number; type: string }[];
  try {
    parsed = blockParser.parse(tail).children.map((child, index) => ({
      start: index === 0 ? 0 : tail.lastIndexOf("\n", (child.position?.start.offset ?? 1) - 1) + 1,
      type: child.type,
    }));
  } catch {
    return whole;
  }
  if (parsed.length === 0) parsed = [{ start: 0, type: "root" }];
  const counts = new Map<string, number>();
  for (const block of kept) counts.set(block.type, (counts.get(block.type) ?? 0) + 1);
  return {
    text,
    blocks: [
      ...kept,
      ...parsed.map(({ start, type }, index) => {
        const count = counts.get(type) ?? 0;
        counts.set(type, count + 1);
        return {
          start: from + start,
          source: tail.slice(start, parsed[index + 1]?.start ?? tail.length),
          type,
          key: `${type}-${count}`,
        };
      }),
    ],
  };
}

export const ChatMarkdown = memo(function ChatMarkdown({
  children,
  streaming = false,
  renderMention,
  onOpenPage,
  onOpenCanvasCard,
  renderCanvasCard,
  onSendToCanvas,
}: ChatMarkdownProps) {
  const { request, dialog } = useExternalLinkConfirm();
  const normalized = useMemo(() => normalizeCanvasCardSyntax(children), [children]);
  // A streamed reply stays split once it finishes, so its blocks are not drawn again.
  const [split, setSplit] = useState(streaming);
  if (streaming && !split) setSplit(true);
  const previousSplit = useRef<SplitSource | undefined>(undefined);
  const blocks = useMemo(() => {
    if (!split) return undefined;
    previousSplit.current = splitSource(normalized, previousSplit.current);
    return previousSplit.current.blocks;
  }, [normalized, split]);

  const inlineChips = useMemo(
    () => ({ renderMention, onOpenPage, onOpenCanvasCard, renderCanvasCard }),
    [renderMention, onOpenPage, onOpenCanvasCard, renderCanvasCard],
  );
  return (
    <MarkdownSendToCanvasContext.Provider value={onSendToCanvas}>
      <ConfirmLinkContext.Provider value={request}>
        <InlineChipsContext.Provider value={inlineChips}>
          <div
            className={streaming ? "rk-chat-markdown rk-chat-markdown-streaming" : "rk-chat-markdown"}
          >
            <LinkFaviconsPausedContext.Provider value={streaming}>
              <PlainTextOnFailure text={normalized}>
                {blocks ? (
                  blocks.map((block, index) => (
                    <Fragment key={block.key}>
                      {/* The line break react-markdown puts between blocks, so the DOM matches. */}
                      {index > 0 ? "\n" : null}
                      <MarkdownBlock
                        source={block.source}
                        streaming={streaming && index === blocks.length - 1}
                      />
                    </Fragment>
                  ))
                ) : (
                  <MarkdownBlock source={normalized} streaming={streaming} />
                )}
              </PlainTextOnFailure>
            </LinkFaviconsPausedContext.Provider>
            {streaming ? <span aria-hidden="true" className="rk-chat-markdown-cursor" /> : null}
          </div>
        </InlineChipsContext.Provider>
        {dialog}
      </ConfirmLinkContext.Provider>
    </MarkdownSendToCanvasContext.Provider>
  );
});

export type { CanvasCardRef, ChatMarkdownProps, LinkFavicons, MarkdownCanvasPayload } from "./markdown";
export {
  LinkFaviconsContext,
  RemoteImagesContext,
  useLinkFavicon,
  useMarkdownSendToCanvas,
} from "./markdown";
export type { MarkdownCopy } from "./markdown-copy";
export { defaultMarkdownCopy, MarkdownCopyProvider } from "./markdown-copy";
export { MarkdownLinkPromptProvider } from "./markdown-link-prompt";
export {
  buildSvgImageDataUrl,
  isPreviewableSvgDocument,
  isSvgPreviewFence,
  normalizeAndSanitizeSvg,
  svgToPngBlob,
} from "./svg-preview";
