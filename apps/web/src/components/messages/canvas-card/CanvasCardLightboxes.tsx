import type { CanvasTableData } from "@designpod/canvas-contracts";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { CanvasCardRef } from "@designpod/chat-ui/web";
import { ChatMarkdown } from "@designpod/chat-ui/web";
import { Spinner } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check as CheckIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Copy as CopyIcon,
  ExternalLink as ExternalLinkIcon,
  FileText as FileTextIcon,
  Globe as GlobeIcon,
  Music2 as Music2Icon,
  Video as VideoIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { useCopyText } from "../../../lib/copy-text";
import { loomDesignSystemsApi, loomProjectsApi } from "../../../lib/loom/loom-api-client";
import { DESIGNPOD_QUERY_KEYS } from "../../../lib/loom/loom-query-keys";
import { selectedSpaceId } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { useEventListener } from "../../../lib/use-event-listener";
import { MediaLightbox as SharedMediaLightbox } from "../../MediaLightbox";
import { PdfViewer } from "../PdfViewer";
import {
  BlobDownloadPill,
  CanvasActionPill,
  MediaAssetLightbox,
  SketchRefLightbox,
  triggerBlobDownload,
  useIframeKeyForwarder,
  WhiteboardLightbox,
} from "./CanvasMediaLightboxes";
import type {
  ResolvedCanvasCardPreview,
  ResolvedStoryboardShot,
} from "./resolve-canvas-card-preview";
import {
  buildStoryboardMarkdown,
  buildTableCsv,
  isPdfPreview,
  resolveCanvasCardDownloadFilename,
  resolveCanvasCardPreview,
} from "./resolve-canvas-card-preview";

export { MediaAssetLightbox, triggerBlobDownload, WhiteboardLightbox };

function appendCacheVersion(url: string, version?: string): string {
  if (!version || /^data:|^blob:/i.test(url)) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}rev=${encodeURIComponent(version)}`;
}

const SLIDE_ASPECT_DIMENSIONS: Record<string, readonly [number, number]> = {
  "16:9": [1280, 720],
  "4:3": [1024, 768],
  "16:10": [1280, 800],
  "1:1": [960, 960],
  "3:4": [768, 1024],
  "9:16": [720, 1280],
};

function resolveSlideDimensions(doc: Document, slide: Element): readonly [number, number] {
  const ratioMeta = doc
    .querySelector('meta[name="loom-presentation-ratio"]')
    ?.getAttribute("content")
    ?.trim();
  if (ratioMeta && SLIDE_ASPECT_DIMENSIONS[ratioMeta]) {
    return SLIDE_ASPECT_DIMENSIONS[ratioMeta]!;
  }
  const stageEl =
    slide.querySelector<HTMLElement>("[data-loom-slide-root]") ?? (slide as HTMLElement);
  const styleText = stageEl.getAttribute("style") ?? "";
  const wMatch = /\bwidth\s*:\s*(\d{3,4})px/i.exec(styleText);
  const hMatch = /\bheight\s*:\s*(\d{3,4})px/i.exec(styleText);
  if (wMatch?.[1] && hMatch?.[1]) {
    return [Number(wMatch[1]), Number(hMatch[1])];
  }
  return [1280, 720];
}

/**
 * Lightweight client-side slide extractor for presentation HTML decks.
 * Fits each fixed-stage slide proportionally to fill the lightbox viewport with zero scrollbars.
 */
function parseLightweightSlides(html: string, baseHref?: string): string[] | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const rawNodes = Array.from(
    doc.querySelectorAll("[data-loom-slide], .loom-slide, section.slide"),
  );
  const slideNodes = rawNodes.filter(
    (node) => !rawNodes.some((other) => other !== node && other.contains(node)),
  );
  if (slideNodes.length <= 1) return null;

  const headParts: string[] = [];
  if (baseHref) {
    const escapedBase = baseHref.replace(/"/g, "&quot;");
    headParts.push(`<base href="${escapedBase}" />`);
  }
  for (const child of Array.from(doc.head.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === "base") continue;
    if (tag === "meta" || tag === "link" || tag === "style") {
      headParts.push(child.outerHTML);
    }
  }
  for (const child of Array.from(doc.body.children)) {
    const tag = child.tagName.toLowerCase();
    if (
      tag === "style" ||
      (tag === "link" && (child.getAttribute("rel") || "").toLowerCase() === "stylesheet")
    ) {
      headParts.push(child.outerHTML);
    }
  }
  const htmlClass = doc.documentElement.getAttribute("class") ?? "";
  const htmlStyle = doc.documentElement.getAttribute("style") ?? "";
  const bodyClass = doc.body.getAttribute("class") ?? "";
  const bodyStyle = doc.body.getAttribute("style") ?? "";
  const headMarkup = headParts.join("\n");

  return slideNodes.map((slide) => {
    const [stageW, stageH] = resolveSlideDimensions(doc, slide);
    const clone = slide.cloneNode(true) as HTMLElement;
    clone.style.display = "block";
    clone.style.opacity = "1";
    clone.style.visibility = "visible";
    clone.style.position = "relative";
    clone.style.margin = "0";
    clone.style.width = `${stageW}px`;
    clone.style.height = `${stageH}px`;
    clone.classList.add("active");
    const fitScript = `<script>(function(){var w=${stageW},h=${stageH};function fit(){var el=document.getElementById('dp-slide-scaler');if(!el)return;var vw=window.innerWidth||w,vh=window.innerHeight||h;var s=Math.min(vw/w,vh/h);el.style.transform='translate(-50%,-50%) scale('+s+')';}fit();window.addEventListener('resize',fit);})();</script>`;
    return `<!doctype html><html class="${htmlClass.replace(/"/g, "&quot;")}" style="${htmlStyle.replace(/"/g, "&quot;")}"><head><meta charset="utf-8" />${headMarkup}<style>html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow:hidden!important;scrollbar-width:none!important;-ms-overflow-style:none!important;}html::-webkit-scrollbar,body::-webkit-scrollbar,*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}#dp-slide-scaler{position:fixed;left:50%;top:50%;width:${stageW}px;height:${stageH}px;transform-origin:center center;overflow:hidden;}</style></head><body class="${bodyClass.replace(/"/g, "&quot;")}" style="${bodyStyle.replace(/"/g, "&quot;")}"><div id="dp-slide-scaler">${clone.outerHTML}</div>${fitScript}</body></html>`;
  });
}

function TableStage({ tableData }: { tableData: CanvasTableData }) {
  const sheets = tableData.sheets && tableData.sheets.length > 0 ? tableData.sheets : null;
  const [sheetIdx, setSheetIdx] = useState(() => tableData.activeSheetIndex ?? 0);
  const activeSheet = sheets ? (sheets[sheetIdx] ?? sheets[0]) : null;
  const columns = activeSheet?.columns ?? tableData.columns;
  const rows = activeSheet?.rows ?? tableData.rows;

  return (
    <div
      data-lightbox-keep=""
      className="flex size-full flex-col overflow-hidden rounded-2xl border border-border/60 bg-dialog text-foreground shadow-2xl"
    >
      {sheets && sheets.length > 1 ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-muted/40 px-4 py-2">
          {sheets.map((sheet, index) => (
            <button
              key={`${sheet.name}-${index}`}
              type="button"
              onClick={() => setSheetIdx(index)}
              className={`rounded-full px-3 py-1 text-label font-medium transition-colors ${
                index === sheetIdx
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {sheet.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="no-scrollbar min-h-0 flex-1 overflow-auto p-5">
        <table className="w-full border-collapse text-left text-body-sm tabular-nums">
          <thead>
            <tr className="border-b border-border bg-muted/60">
              {columns.map((col, idx) => (
                <th
                  key={`${col}-${idx}`}
                  className="px-3.5 py-2.5 text-label font-semibold text-muted-foreground"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="border-b border-border/60 last:border-b-0">
                {columns.map((_, cIdx) => (
                  <td key={cIdx} className="px-3.5 py-2 text-foreground">
                    {row[cIdx] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StoryboardStage({ shots }: { shots: readonly ResolvedStoryboardShot[] }) {
  const { t } = useLingui();
  return (
    <div
      data-lightbox-keep=""
      className="no-scrollbar size-full overflow-x-hidden overflow-y-auto rounded-2xl border border-border/60 bg-dialog p-6 text-foreground shadow-2xl"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shots.map((shot) => (
          <div
            key={shot.id}
            className="flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card"
          >
            {shot.imageUrl ? (
              <div className="aspect-video w-full overflow-hidden bg-muted">
                <img
                  src={shot.imageUrl}
                  alt={shot.title ?? t`Shot ${shot.index}`}
                  className="size-full object-cover"
                />
              </div>
            ) : (
              <div className="flex aspect-video w-full items-center justify-center bg-muted/65 text-label font-medium text-muted-foreground">
                {t`Shot ${shot.index}`}
              </div>
            )}
            <div className="flex flex-col gap-1.5 p-3.5">
              <div className="flex items-center justify-between gap-2 font-mono text-caption text-muted-foreground">
                <span>
                  {t`Shot ${shot.index}`}
                  {shot.shotType ? ` · ${shot.shotType}` : ""}
                </span>
                {shot.duration ? <span>{shot.duration}</span> : null}
              </div>
              {shot.title ? (
                <div className="text-body-sm font-semibold text-foreground">{shot.title}</div>
              ) : null}
              {shot.description ? (
                <p className="text-body-sm leading-relaxed text-foreground/90">
                  {shot.description}
                </p>
              ) : null}
              {shot.dialogue ? (
                <p className="rounded-lg bg-muted/70 px-2.5 py-1.5 text-label text-muted-foreground">
                  {shot.dialogue}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PresentationStage({
  mediaUrl,
  title,
  cacheVersion,
  onClose,
  onSlidesMeta,
}: {
  mediaUrl: string;
  title: string;
  cacheVersion?: string | undefined;
  onClose: () => void;
  onSlidesMeta?: ((meta: { current: number; total: number } | null) => void) | undefined;
}) {
  const { t } = useLingui();
  const versionedUrl = appendCacheVersion(mediaUrl, cacheVersion);
  const [slideIndex, setSlideIndex] = useState(0);

  const deckQuery = useQuery({
    queryKey: ["loom-lightbox-presentation", versionedUrl],
    queryFn: async () => {
      const res = await fetch(versionedUrl);
      if (!res.ok) throw new Error("Failed to load presentation");
      const html = await res.text();
      return { html, slides: parseLightweightSlides(html, versionedUrl) };
    },
    staleTime: 10_000,
  });

  const slides = deckQuery.data?.slides ?? null;
  const totalSlides = slides?.length ?? 0;

  useEffect(() => {
    setSlideIndex((prev) => (totalSlides > 0 ? Math.min(prev, totalSlides - 1) : 0));
  }, [totalSlides]);

  useEffect(() => {
    if (totalSlides > 1) {
      onSlidesMeta?.({ current: slideIndex + 1, total: totalSlides });
    } else {
      onSlidesMeta?.(null);
    }
  }, [onSlidesMeta, slideIndex, totalSlides]);

  const goPrev = () => setSlideIndex((prev) => Math.max(0, prev - 1));
  const goNext = () => setSlideIndex((prev) => Math.min(totalSlides - 1, prev + 1));

  const handleSlideIframeLoad = useIframeKeyForwarder({
    onEscape: onClose,
    onPrev: totalSlides > 1 ? goPrev : undefined,
    onNext: totalSlides > 1 ? goNext : undefined,
    chromeMode: "slide",
  });

  const keyTarget: Window | null = typeof window !== "undefined" && totalSlides > 1 ? window : null;
  useEventListener(keyTarget, "keydown", (event) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    }
  });

  if (deckQuery.isLoading) {
    return (
      <div
        data-lightbox-keep=""
        className="grid size-full place-items-center rounded-2xl bg-dialog text-muted-foreground shadow-2xl"
      >
        <Spinner aria-label={t`Loading preview…`} />
      </div>
    );
  }

  if (slides && slides.length > 1) {
    const activeDoc = slides[slideIndex] ?? slides[0]!;
    return (
      <div
        data-lightbox-keep=""
        className="flex size-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl"
      >
        <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
          <iframe
            key={`${versionedUrl}:${slideIndex}`}
            title={`${title} (${slideIndex + 1}/${slides.length})`}
            srcDoc={activeDoc}
            onLoad={handleSlideIframeLoad}
            scrolling="no"
            sandbox="allow-scripts allow-same-origin"
            className="size-full overflow-hidden border-0 bg-transparent"
          />
        </div>
        <div className="flex shrink-0 items-center justify-center gap-2 border-t border-white/10 bg-black/85 px-4 py-2 text-white backdrop-blur-md">
          <button
            type="button"
            disabled={slideIndex === 0}
            aria-label={t`Previous slide`}
            onClick={goPrev}
            className="inline-flex size-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:pointer-events-none disabled:opacity-35"
          >
            <ChevronLeftIcon className="size-4" aria-hidden="true" />
          </button>
          <span
            data-testid="loom-presentation-lightbox-counter"
            className="min-w-14 text-center font-mono text-label text-white/85 tabular-nums"
          >
            {slideIndex + 1} / {slides.length}
          </span>
          <button
            type="button"
            disabled={slideIndex >= slides.length - 1}
            aria-label={t`Next slide`}
            onClick={goNext}
            className="inline-flex size-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:pointer-events-none disabled:opacity-35"
          >
            <ChevronRightIcon className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-lightbox-keep=""
      className="size-full overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl"
    >
      <iframe
        key={versionedUrl}
        src={versionedUrl}
        title={title}
        onLoad={handleSlideIframeLoad}
        scrolling="no"
        sandbox="allow-scripts allow-same-origin"
        className="size-full overflow-hidden border-0 bg-transparent"
      />
    </div>
  );
}

export function CanvasCardLightbox({
  preview,
  displayTitle,
  accessibleTitle,
  kindLabel,
  onOpenCanvas,
  onClose,
}: {
  preview: ResolvedCanvasCardPreview;
  displayTitle: ReactNode;
  accessibleTitle: string;
  kindLabel: string;
  onOpenCanvas?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [copied, copy] = useCopyText();
  const [slideMeta, setSlideMeta] = useState<{ current: number; total: number } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const handleWebIframeLoad = useIframeKeyForwarder({ onEscape: onClose, chromeMode: "webpage" });

  useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-refresh-now", (rawDetail) => {
      const detail = rawDetail as { nodeIds?: string[]; phase?: string } | undefined;
      if (detail?.phase === "streaming") return;
      const matchesNode =
        !Array.isArray(detail?.nodeIds) || detail.nodeIds.includes(preview.cardId);
      if (matchesNode) {
        setRefreshNonce((prev) => prev + 1);
      }
    });
  }, [preview.cardId]);

  const isPdf = preview.kind === "text" && isPdfPreview(preview);
  const needsTextFetch = Boolean(
    preview.mediaUrl &&
      !isPdf &&
      (preview.kind === "text" ||
        preview.kind === "brief" ||
        preview.kind === "other" ||
        (preview.kind === "design-system" && !preview.designSystemId)),
  );
  const needsPdfBytes = Boolean(isPdf && preview.mediaUrl);
  const needsDesignSystem = Boolean(preview.kind === "design-system" && preview.designSystemId);

  const effectiveVersion =
    refreshNonce > 0 ? `${preview.cacheVersion ?? "0"}-r${refreshNonce}` : preview.cacheVersion;
  const versionedMediaUrl = preview.mediaUrl
    ? appendCacheVersion(preview.mediaUrl, effectiveVersion)
    : undefined;

  const textQuery = useQuery({
    queryKey: ["loom-lightbox-text", versionedMediaUrl ?? ""],
    enabled: needsTextFetch && Boolean(versionedMediaUrl),
    staleTime: 10_000,
    queryFn: async () => {
      const res = await fetch(versionedMediaUrl!);
      if (!res.ok) throw new Error("Failed to load file");
      return res.text();
    },
  });

  const pdfQuery = useQuery({
    queryKey: ["loom-lightbox-pdf", versionedMediaUrl ?? ""],
    enabled: needsPdfBytes && Boolean(versionedMediaUrl),
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch(versionedMediaUrl!);
      if (!res.ok) throw new Error("Failed to load PDF");
      return new Uint8Array(await res.arrayBuffer());
    },
  });

  const designSystemQuery = useQuery({
    queryKey: ["loom-lightbox-design-system", preview.designSystemId ?? ""],
    enabled: needsDesignSystem,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await loomDesignSystemsApi.get(preview.designSystemId!);
      return res.asset;
    },
  });

  const resolvedTextContent = textQuery.data ?? preview.rawText;
  const resolvedDesignSystemMarkdown =
    designSystemQuery.data?.markdown ?? textQuery.data ?? preview.rawText;

  const downloadFilename = resolveCanvasCardDownloadFilename(accessibleTitle, preview);

  const directDownloadHref = useMemo(() => {
    if (preview.kind === "browser") return preview.thumbnailUrl;
    if (preview.kind === "clip") {
      return preview.mediaUrl && /\.(mp4|webm|mov|m4v)(?:\?|$)/i.test(preview.mediaUrl)
        ? preview.mediaUrl
        : undefined;
    }
    if (preview.kind === "storyboard") {
      return preview.mediaUrl && /\.(md|markdown|txt)(?:\?|$)/i.test(preview.mediaUrl)
        ? preview.mediaUrl
        : undefined;
    }
    if (preview.kind === "design-system") return undefined;
    return preview.mediaUrl;
  }, [preview]);

  const blobDownloadAction = useMemo<(() => void) | undefined>(() => {
    if (directDownloadHref) return undefined;
    if (preview.kind === "table" && preview.tableData) {
      const sheet =
        preview.tableData.sheets?.[preview.tableData.activeSheetIndex ?? 0] ??
        preview.tableData.sheets?.[0];
      const cols = sheet?.columns ?? preview.tableData.columns;
      const rows = sheet?.rows ?? preview.tableData.rows;
      return () =>
        triggerBlobDownload(downloadFilename, buildTableCsv(cols, rows), "text/csv;charset=utf-8");
    }
    if (preview.kind === "storyboard" && preview.storyboardShots?.length) {
      return () =>
        triggerBlobDownload(
          downloadFilename,
          buildStoryboardMarkdown(accessibleTitle, preview.storyboardShots!),
          "text/markdown;charset=utf-8",
        );
    }
    if (preview.kind === "chart" && preview.chartData?.svgMarkup) {
      return () =>
        triggerBlobDownload(
          downloadFilename,
          preview.chartData!.svgMarkup!,
          "image/svg+xml;charset=utf-8",
        );
    }
    if (preview.kind === "design-system" && resolvedDesignSystemMarkdown) {
      return () =>
        triggerBlobDownload(
          downloadFilename,
          resolvedDesignSystemMarkdown,
          "text/markdown;charset=utf-8",
        );
    }
    if ((preview.kind === "text" || preview.kind === "brief") && resolvedTextContent) {
      return () =>
        triggerBlobDownload(downloadFilename, resolvedTextContent, "text/markdown;charset=utf-8");
    }
    return undefined;
  }, [
    accessibleTitle,
    directDownloadHref,
    downloadFilename,
    preview,
    resolvedDesignSystemMarkdown,
    resolvedTextContent,
  ]);

  const copyableText =
    preview.kind === "design-system"
      ? resolvedDesignSystemMarkdown
      : preview.kind === "text" || preview.kind === "brief"
        ? resolvedTextContent
        : undefined;

  const subtitle = slideMeta
    ? `${kindLabel} · ${slideMeta.current}/${slideMeta.total}`
    : [kindLabel, preview.aspectRatio].filter(Boolean).join(" · ");

  const topActions = (
    <>
      {copyableText ? (
        <button
          type="button"
          onClick={() => void copy(copyableText)}
          aria-label={copied ? t`Copied` : t`Copy`}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
        >
          {copied ? (
            <CheckIcon className="size-3.5" aria-hidden="true" />
          ) : (
            <CopyIcon className="size-3.5" aria-hidden="true" />
          )}
          <span>{copied ? t`Copied` : t`Copy`}</span>
        </button>
      ) : null}
      {preview.kind === "browser" && preview.browserUrl ? (
        <a
          href={preview.browserUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
        >
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          <span>{t`Open link`}</span>
        </a>
      ) : null}
      {blobDownloadAction ? (
        <BlobDownloadPill label={t`Download ${accessibleTitle}`} onDownload={blobDownloadAction} />
      ) : null}
      {onOpenCanvas ? <CanvasActionPill onOpenCanvas={onOpenCanvas} /> : null}
    </>
  );

  let stage: ReactNode;
  if (preview.kind === "webpage" && versionedMediaUrl) {
    stage = (
      <div
        data-lightbox-keep=""
        data-testid="loom-webpage-lightbox-stage"
        className="size-full overflow-hidden rounded-2xl border border-border/60 bg-white shadow-2xl"
      >
        <iframe
          key={versionedMediaUrl}
          src={versionedMediaUrl}
          title={accessibleTitle}
          onLoad={handleWebIframeLoad}
          sandbox="allow-scripts allow-same-origin"
          className="size-full border-0 bg-white"
        />
      </div>
    );
  } else if (preview.kind === "presentation" && preview.mediaUrl) {
    stage = (
      <PresentationStage
        mediaUrl={preview.mediaUrl}
        title={accessibleTitle}
        cacheVersion={effectiveVersion}
        onClose={onClose}
        onSlidesMeta={setSlideMeta}
      />
    );
  } else if (isPdf) {
    stage = (
      <div
        data-lightbox-keep=""
        className="flex size-full flex-col overflow-hidden rounded-2xl border border-border/60 bg-dialog shadow-2xl"
      >
        {pdfQuery.isLoading ? (
          <div className="grid flex-1 place-items-center text-muted-foreground">
            <Spinner aria-label={t`Loading preview…`} />
          </div>
        ) : pdfQuery.data ? (
          <div className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            <PdfViewer bytes={pdfQuery.data} title={accessibleTitle} />
          </div>
        ) : versionedMediaUrl ? (
          <iframe src={versionedMediaUrl} title={accessibleTitle} className="size-full border-0" />
        ) : null}
      </div>
    );
  } else if (preview.kind === "table" && preview.tableData) {
    stage = <TableStage tableData={preview.tableData} />;
  } else if (preview.kind === "storyboard" && preview.storyboardShots?.length) {
    stage = <StoryboardStage shots={preview.storyboardShots} />;
  } else if (preview.kind === "audio" && versionedMediaUrl) {
    stage = (
      <div
        data-lightbox-keep=""
        className="flex w-full max-w-lg flex-col items-center gap-5 rounded-2xl border border-border/60 bg-dialog p-8 text-center text-foreground shadow-2xl"
      >
        <div className="flex size-16 items-center justify-center rounded-2xl bg-muted text-foreground">
          <Music2Icon className="size-7" aria-hidden="true" />
        </div>
        <div className="min-w-0 max-w-full">
          <div className="truncate text-heading3 font-semibold text-foreground">
            {accessibleTitle}
          </div>
          <div className="mt-1 text-body-sm text-muted-foreground">{kindLabel}</div>
        </div>
        {/* biome-ignore lint/a11y/useMediaCaption: AI-generated audio assets do not supply caption tracks */}
        <audio src={versionedMediaUrl} controls autoPlay className="w-full" />
      </div>
    );
  } else if (preview.kind === "clip") {
    const hasVideo = Boolean(
      versionedMediaUrl && /\.(mp4|webm|mov|m4v)(?:\?|$)/i.test(versionedMediaUrl),
    );
    stage =
      hasVideo && versionedMediaUrl ? (
        // biome-ignore lint/a11y/useMediaCaption: Video timeline preview has no subtitle track
        <video
          src={versionedMediaUrl}
          controls
          autoPlay
          playsInline
          className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
        />
      ) : (
        <div
          data-lightbox-keep=""
          className="no-scrollbar flex size-full max-w-2xl flex-col gap-3 overflow-x-hidden overflow-y-auto rounded-2xl border border-border/60 bg-dialog p-6 text-foreground shadow-2xl"
        >
          <div className="flex items-center gap-2 text-body font-semibold">
            <VideoIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>{accessibleTitle}</span>
          </div>
          {preview.clipItems?.length ? (
            <div className="flex flex-col gap-2">
              {preview.clipItems.map((clip, idx) => (
                <div
                  key={clip.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-3.5 py-2.5"
                >
                  <span className="truncate text-body-sm font-medium text-foreground">
                    {idx + 1}. {clip.title}
                  </span>
                  {clip.durationSec !== undefined ? (
                    <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                      {clip.durationSec}s
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">
              {t`Open on canvas to arrange clips and export the final video.`}
            </p>
          )}
        </div>
      );
  } else if (preview.kind === "chart") {
    const svgDataUrl = preview.chartData?.svgMarkup
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.chartData.svgMarkup)}`
      : undefined;
    const chartImg = svgDataUrl ?? preview.thumbnailUrl ?? versionedMediaUrl;
    stage = chartImg ? (
      <div
        data-lightbox-keep=""
        className="no-scrollbar flex size-full items-center justify-center overflow-hidden rounded-2xl border border-border/60 bg-white p-8 shadow-2xl"
      >
        <img
          src={chartImg}
          alt={accessibleTitle}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    ) : (
      <div
        data-lightbox-keep=""
        className="grid size-full max-w-lg place-items-center rounded-2xl border border-border/60 bg-dialog p-8 text-body-sm text-muted-foreground shadow-2xl"
      >
        {t`Open on canvas to inspect this chart.`}
      </div>
    );
  } else if (preview.kind === "browser") {
    stage = (
      <div
        data-lightbox-keep=""
        className="flex size-full flex-col overflow-hidden rounded-2xl border border-border/60 bg-dialog text-foreground shadow-2xl"
      >
        {preview.browserUrl ? (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-2.5 text-label text-muted-foreground">
            <span className="flex min-w-0 items-center gap-2 truncate">
              <GlobeIcon className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate font-mono">{preview.browserUrl}</span>
            </span>
          </div>
        ) : null}
        <div className="no-scrollbar flex min-h-0 flex-1 items-center justify-center overflow-x-hidden overflow-y-auto bg-muted/20 p-6">
          {preview.thumbnailUrl ? (
            <img
              src={preview.thumbnailUrl}
              alt={accessibleTitle}
              className="max-h-full max-w-full rounded-xl border border-border/60 object-contain shadow-sm"
            />
          ) : (
            <p className="text-body-sm text-muted-foreground">
              {t`Open the link or view on canvas to browse this page.`}
            </p>
          )}
        </div>
      </div>
    );
  } else if (preview.kind === "design-system") {
    stage = (
      <div
        data-lightbox-keep=""
        className="no-scrollbar size-full overflow-x-hidden overflow-y-auto rounded-2xl border border-border/60 bg-dialog text-foreground shadow-2xl"
      >
        {designSystemQuery.isLoading || textQuery.isLoading ? (
          <div className="grid size-full place-items-center text-muted-foreground">
            <Spinner aria-label={t`Loading preview…`} />
          </div>
        ) : resolvedDesignSystemMarkdown ? (
          <article className="mx-auto w-full max-w-3xl px-8 py-8 text-body leading-7">
            <ChatMarkdown>{resolvedDesignSystemMarkdown}</ChatMarkdown>
          </article>
        ) : (
          <div className="grid size-full place-items-center p-8 text-body-sm text-muted-foreground">
            {t`Open on canvas to inspect this design system.`}
          </div>
        )}
      </div>
    );
  } else {
    stage = (
      <div
        data-lightbox-keep=""
        className="no-scrollbar size-full overflow-x-hidden overflow-y-auto rounded-2xl border border-border/60 bg-dialog text-foreground shadow-2xl"
      >
        {textQuery.isLoading ? (
          <div className="grid size-full place-items-center text-muted-foreground">
            <Spinner aria-label={t`Loading preview…`} />
          </div>
        ) : resolvedTextContent ? (
          <article className="mx-auto w-full max-w-3xl px-8 py-8 text-body-lg leading-7">
            <ChatMarkdown>{resolvedTextContent}</ChatMarkdown>
          </article>
        ) : preview.thumbnailUrl ? (
          <div className="flex size-full items-center justify-center p-6">
            <img
              src={preview.thumbnailUrl}
              alt={accessibleTitle}
              className="max-h-full max-w-full rounded-xl object-contain"
            />
          </div>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
            <FileTextIcon className="size-10 opacity-50" aria-hidden="true" />
            <div className="text-body font-medium text-foreground">{accessibleTitle}</div>
            <p className="text-body-sm">{t`Open on canvas to inspect or edit this item.`}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <SharedMediaLightbox
      open
      wide
      onClose={onClose}
      title={accessibleTitle}
      displayTitle={displayTitle}
      subtitle={subtitle}
      downloadHref={directDownloadHref}
      downloadFilename={downloadFilename}
      downloadLabel={t`Download ${accessibleTitle}`}
      closeLabel={t`Close preview`}
      topActions={topActions}
    >
      {stage}
    </SharedMediaLightbox>
  );
}

/**
 * Standalone lightbox loader for deliverables opened from workflow result chips or other references
 * that only carry `{ projectId, cardId }` and a title.
 */
export function CanvasCardRefLightbox({
  agentId,
  cardRef,
  fallbackTitle,
  kindLabel,
  onOpenCanvas,
  onClose,
}: {
  agentId: string;
  cardRef: CanvasCardRef;
  fallbackTitle: string;
  kindLabel: string;
  onOpenCanvas?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const effectiveProjectId = cardRef.projectId === "active" ? undefined : cardRef.projectId;
  const boundSpaceId = useBoundSpaceId();
  const activeSpaceId = boundSpaceId === undefined ? selectedSpaceId() : boundSpaceId;
  const canvasStateQueryKey = DESIGNPOD_QUERY_KEYS.canvasState(
    agentId,
    effectiveProjectId ?? "active",
    activeSpaceId,
  );

  const canvasQuery = useQuery({
    queryKey: canvasStateQueryKey,
    queryFn: () => loomProjectsApi.getCanvasState(agentId, effectiveProjectId),
    enabled: Boolean(agentId),
    staleTime: 10_000,
  });

  useEffect(() => {
    return onLoomCanvasEvent("loom:canvas-refresh-now", (rawDetail) => {
      const detail = rawDetail as
        | { projectId?: string; nodeIds?: string[]; phase?: string }
        | undefined;
      if (detail?.phase === "streaming") return;
      const matchesNode =
        !Array.isArray(detail?.nodeIds) || detail.nodeIds.includes(cardRef.cardId);
      if (matchesNode) {
        void queryClient.invalidateQueries({
          queryKey: DESIGNPOD_QUERY_KEYS.canvasState(
            agentId,
            effectiveProjectId ?? "active",
            activeSpaceId,
          ),
        });
      }
    });
  }, [activeSpaceId, agentId, cardRef.cardId, effectiveProjectId, queryClient]);

  const preview = resolveCanvasCardPreview(canvasQuery.data?.state, cardRef.cardId, agentId);
  const title = preview?.title || fallbackTitle;

  if (!preview) {
    return (
      <SharedMediaLightbox
        open
        wide
        onClose={onClose}
        title={fallbackTitle}
        subtitle={kindLabel}
        closeLabel={t`Close preview`}
        topActions={onOpenCanvas ? <CanvasActionPill onOpenCanvas={onOpenCanvas} /> : null}
      >
        <div
          data-lightbox-keep=""
          className="grid size-full max-w-lg place-items-center rounded-2xl border border-border/60 bg-dialog p-8 text-body-sm text-muted-foreground shadow-2xl"
        >
          {canvasQuery.isLoading ? (
            <Spinner aria-label={t`Loading preview…`} />
          ) : (
            <span>{t`Open on canvas to view this deliverable.`}</span>
          )}
        </div>
      </SharedMediaLightbox>
    );
  }

  if (preview.kind === "sketch") {
    return (
      <SketchRefLightbox
        agentId={agentId}
        sourceUrl={preview.mediaUrl}
        directThumbnailUrl={preview.thumbnailUrl}
        cacheVersion={preview.cacheVersion}
        accessibleTitle={title}
        kindLabel={kindLabel}
        onOpenCanvas={onOpenCanvas}
        onClose={onClose}
      />
    );
  }

  if ((preview.kind === "image" || preview.kind === "video") && preview.mediaUrl) {
    return (
      <MediaAssetLightbox
        kind={preview.kind}
        mediaUrl={preview.mediaUrl}
        accessibleTitle={title}
        displayTitle={title}
        aspectRatio={preview.aspectRatio}
        onOpenCanvas={onOpenCanvas}
        onClose={onClose}
      />
    );
  }

  return (
    <CanvasCardLightbox
      preview={preview}
      displayTitle={title}
      accessibleTitle={title}
      kindLabel={kindLabel}
      onOpenCanvas={onOpenCanvas}
      onClose={onClose}
    />
  );
}
