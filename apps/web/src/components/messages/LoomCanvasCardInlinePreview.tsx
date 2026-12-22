import type { CanonicalCanvasCardKind } from "@designpod/canvas-contracts";
import { normalizeCanvasCardKind, resolveCanvasCardKindLabel } from "@designpod/canvas-contracts";
import type { LoomReasoningSavedDetail } from "@designpod/canvas-host/html-thumbnail";
import {
  DESIGNPOD_REASONING_SAVED_EVENT,
  formatReasoningStatsBadge,
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
  StaticHtmlThumb,
} from "@designpod/canvas-host/html-thumbnail";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { CanvasCardRef } from "@designpod/chat-ui/web";
import type { MessageDescriptor } from "@lingui/core";
import { i18n } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight as ArrowUpRightIcon,
  BarChart3 as BarChart3Icon,
  Film as ClapperboardIcon,
  FilePenLine as FilePenLineIcon,
  FileText as FileTextIcon,
  Globe as GlobeIcon,
  Image as ImageIcon,
  ImageOff as ImageOffIcon,
  LayoutGrid as LayoutGridIcon,
  LayoutPanelTop as LayoutPanelTopIcon,
  Music2 as Music2Icon,
  Play as PlayIcon,
  Presentation as PresentationIcon,
  RefreshCw as RefreshCwIcon,
  RotateCcw as RotateCcwIcon,
  Table2 as Table2Icon,
  Video as VideoIcon,
  VideoOff as VideoOffIcon,
  ZoomIn as ZoomInIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { encodeLoomAgentFileUrl, loomProjectsApi } from "../../lib/loom/loom-api-client";
import {
  useLoomCanvasContext,
  useRestoreCanvasCard,
  useRetryCanvasCard,
} from "../../lib/loom/loom-canvas-navigation";
import { useEventListener } from "../../lib/use-event-listener";
import { MediaLightbox as SharedMediaLightbox } from "../MediaLightbox";

export type ResolvedCanvasCardKind = CanonicalCanvasCardKind;

export type ResolvedCanvasCardStatus = "generating" | "ready" | "failed";

export interface ResolvedCanvasCardPreview {
  readonly cardId: string;
  readonly kind: ResolvedCanvasCardKind;
  readonly status: ResolvedCanvasCardStatus;
  readonly title: string;
  readonly mediaUrl?: string | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly cacheVersion?: string | undefined;
  readonly aspectRatio?: string | undefined;
  readonly statusText?: string | undefined;
  readonly error?: string | undefined;
  readonly snippet?: string | undefined;
}

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RawRecord) : null;
}

function asArray(value: unknown): RawRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is RawRecord => item !== null);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function compactSnippet(text: string | undefined, maxChars = 64): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(^|\n)\s*#{1,6}\s+/g, " ")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

function extractFirstEmbeddedImage(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const mdMatch = text.match(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/);
  if (mdMatch?.[1]) return mdMatch[1].trim();
  const htmlMatch = text.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  if (htmlMatch?.[1]) return htmlMatch[1].trim();
  return undefined;
}

function mapBasicNodeKind(
  rawKind: string | undefined,
  rawFormat: string | undefined,
): ResolvedCanvasCardKind {
  return normalizeCanvasCardKind(rawKind, rawFormat);
}

function resolveMediaUrl(agentId: string, candidate: unknown): string | undefined {
  const raw = nonEmptyString(candidate);
  if (!raw || !agentId) return undefined;
  return encodeLoomAgentFileUrl(agentId, raw);
}

/**
 * Turn verbose CLI / provider failure strings into calm, concise user-facing explanations.
 */
export function humanizeCanvasCardError(rawError?: string): string {
  const raw = rawError?.trim();
  if (!raw) return coreT`Generation didn't finish. Retry on canvas.`;
  if (/超时|timeout|timed out|退出码\s*null|sigterm|killed/i.test(raw)) {
    return coreT`Generation timed out. Retry on canvas.`;
  }
  if (/429|rate\s*limit|限流|quota|额度/i.test(raw)) {
    return coreT`Rate limit or quota exceeded. Try again later.`;
  }
  if (/401|403|unauthorized|unauth|登录|凭证|api\s*key/i.test(raw)) {
    return coreT`Provider not signed in or invalid credentials`;
  }
  const stripped = raw
    .replace(/^.*?(?:退出码\s*\S+\s*[:：]\s*|error\s*[:：]\s*)/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return coreT`Generation didn't finish. Retry on canvas.`;
  return stripped.length > 40 ? `${stripped.slice(0, 39)}…` : stripped;
}

/**
 * Resolve a canvas card snapshot entry into a displayable inline preview descriptor.
 */
export function resolveCanvasCardPreview(
  state: Record<string, unknown> | null | undefined,
  cardId: string,
  agentId: string,
): ResolvedCanvasCardPreview | null {
  const root = asRecord(state);
  if (!root || !cardId) return null;

  const images = asArray(root.workbenchImages);
  const matchedImage = images.find((item) => nonEmptyString(item.id) === cardId);
  if (matchedImage) {
    const rawStatus = nonEmptyString(matchedImage.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" ? "generating" : rawStatus === "failed" ? "failed" : "ready";
    const mediaUrl =
      nonEmptyString(matchedImage.dataUrl) ??
      nonEmptyString(matchedImage.url) ??
      resolveMediaUrl(agentId, matchedImage.path);
    return {
      cardId,
      kind: "image",
      status,
      title: nonEmptyString(matchedImage.title) ?? nonEmptyString(matchedImage.name) ?? "",
      mediaUrl,
      aspectRatio: nonEmptyString(matchedImage.ratio) ?? nonEmptyString(matchedImage.aspectRatio),
      statusText: nonEmptyString(matchedImage.statusText),
      error: nonEmptyString(matchedImage.error),
      snippet: compactSnippet(nonEmptyString(matchedImage.prompt), 48),
    };
  }

  const basicNodes = asArray(root.workbenchBasicNodes);
  const matchedBasic = basicNodes.find((item) => nonEmptyString(item.id) === cardId);
  if (matchedBasic) {
    const kind = mapBasicNodeKind(
      nonEmptyString(matchedBasic.kind),
      nonEmptyString(matchedBasic.artifactFormat) ?? nonEmptyString(matchedBasic.format),
    );
    const videoTask = asRecord(matchedBasic.videoTask);
    const videoTaskStatus = nonEmptyString(videoTask?.status);
    const gen = asRecord(matchedBasic.generation);
    const genStatus = nonEmptyString(gen?.status);
    const rawStatus = nonEmptyString(matchedBasic.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" ||
      videoTaskStatus === "running" ||
      genStatus === "running" ||
      genStatus === "generating"
        ? "generating"
        : rawStatus === "failed" || videoTaskStatus === "failed" || genStatus === "failed"
          ? "failed"
          : "ready";

    const videoResults = asArray(matchedBasic.videoResults);
    const rawMediaCandidate =
      kind === "video"
        ? (videoResults[0]?.path ?? matchedBasic.projectFilePath ?? matchedBasic.filePath)
        : (matchedBasic.dataUrl ??
          matchedBasic.url ??
          matchedBasic.projectFilePath ??
          matchedBasic.filePath ??
          gen?.previewPath ??
          matchedBasic.path);

    const taskProgress = Array.isArray(videoTask?.progress)
      ? nonEmptyString(videoTask.progress[0])
      : undefined;
    const rawVersion = matchedBasic.updatedAt ?? gen?.updatedAt;
    const cacheVersion =
      typeof rawVersion === "number" || typeof rawVersion === "string"
        ? String(rawVersion)
        : undefined;

    const storyboardRec = asRecord(matchedBasic.storyboard);
    const resolvedStoryboardShots = Array.isArray(storyboardRec?.shots)
      ? storyboardRec.shots
      : Array.isArray(matchedBasic.storyboardShots)
        ? matchedBasic.storyboardShots
        : null;

    let snippet: string | undefined;
    if (kind === "storyboard" && resolvedStoryboardShots) {
      const shotCount = resolvedStoryboardShots.length;
      snippet = coreT`${shotCount} shots`;
    } else if (kind === "clip") {
      const clipTimeline = asRecord(matchedBasic.clipTimeline);
      const clipCount = Array.isArray(clipTimeline?.clips) ? clipTimeline.clips.length : 0;
      snippet = clipCount > 0 ? coreT`${clipCount} clips` : coreT`Timeline`;
    } else if (kind === "table") {
      const tableData = asRecord(matchedBasic.tableData);
      const cols = Array.isArray(tableData?.columns) ? tableData.columns.length : 0;
      const rows = Array.isArray(tableData?.rows) ? tableData.rows.length : 0;
      snippet = cols > 0 ? coreT`${rows} rows · ${cols} cols` : coreT`Data table`;
    } else if (kind === "chart") {
      snippet = coreT`Chart`;
    } else if (kind === "audio") {
      snippet = coreT`Audio`;
    } else if (
      kind === "text" &&
      (nonEmptyString(matchedBasic.sourceMime)?.toLowerCase() === "application/pdf" ||
        /\.pdf$/i.test(nonEmptyString(matchedBasic.projectFilePath) ?? ""))
    ) {
      snippet = coreT`PDF document`;
    } else if (kind === "text" || kind === "webpage" || kind === "presentation") {
      snippet = compactSnippet(
        nonEmptyString(matchedBasic.text) ?? nonEmptyString(matchedBasic.content),
        48,
      );
    }

    const rawTextBody = nonEmptyString(matchedBasic.text) ?? nonEmptyString(matchedBasic.content);
    const extractedTextImage = kind === "text" ? extractFirstEmbeddedImage(rawTextBody) : undefined;
    let storyboardFirstShotImage: string | undefined;
    if (kind === "storyboard" && resolvedStoryboardShots) {
      for (const rawShot of resolvedStoryboardShots) {
        const shot = asRecord(rawShot);
        if (!shot) continue;
        const direct =
          nonEmptyString(shot.selectedImagePath) ??
          nonEmptyString(shot.imagePath) ??
          nonEmptyString(shot.imageUrl) ??
          nonEmptyString(shot.previewUrl) ??
          nonEmptyString(shot.resultPath) ??
          nonEmptyString(shot.path);
        if (direct) {
          storyboardFirstShotImage = direct;
          break;
        }
        const candidateIds = [
          ...(nonEmptyString(shot.imageNodeId) ? [nonEmptyString(shot.imageNodeId)!] : []),
          ...(Array.isArray(shot.imageNodeHistoryIds)
            ? [...shot.imageNodeHistoryIds]
                .reverse()
                .map((id) => nonEmptyString(id))
                .filter((id): id is string => Boolean(id))
            : []),
        ];
        for (const candidateId of candidateIds) {
          const linked = images.find(
            (img) =>
              img.status !== "generating" &&
              img.status !== "failed" &&
              (nonEmptyString(img.sourceInstanceId) === candidateId ||
                nonEmptyString(img.id) === candidateId),
          );
          const linkedPath =
            nonEmptyString(linked?.dataUrl) ??
            nonEmptyString(linked?.url) ??
            nonEmptyString(linked?.path);
          if (linkedPath) {
            storyboardFirstShotImage = linkedPath;
            break;
          }
        }
        if (storyboardFirstShotImage) break;
      }
    }
    const thumbnailCandidate =
      matchedBasic.previewPngPath ?? extractedTextImage ?? storyboardFirstShotImage;

    return {
      cardId,
      kind,
      status,
      title: nonEmptyString(matchedBasic.title) ?? nonEmptyString(matchedBasic.name) ?? "",
      mediaUrl: resolveMediaUrl(agentId, rawMediaCandidate),
      thumbnailUrl: resolveMediaUrl(agentId, thumbnailCandidate),
      cacheVersion,
      aspectRatio:
        nonEmptyString(matchedBasic.videoAspect) ??
        nonEmptyString(storyboardRec?.aspectRatio) ??
        nonEmptyString(matchedBasic.aspectRatio),
      statusText:
        nonEmptyString(matchedBasic.statusText) ?? taskProgress ?? nonEmptyString(gen?.detail),
      error:
        nonEmptyString(matchedBasic.error) ??
        nonEmptyString(videoTask?.error) ??
        nonEmptyString(gen?.error),
      snippet,
    };
  }

  const instances = asArray(root.workbenchInstances);
  const matchedInstance = instances.find((item) => nonEmptyString(item.id) === cardId);
  if (matchedInstance) {
    const rawStatus = nonEmptyString(matchedInstance.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" ? "generating" : rawStatus === "failed" ? "failed" : "ready";
    return {
      cardId,
      kind: mapBasicNodeKind(
        nonEmptyString(matchedInstance.kind),
        nonEmptyString(matchedInstance.format),
      ),
      status,
      title: nonEmptyString(matchedInstance.title) ?? nonEmptyString(matchedInstance.label) ?? "",
      mediaUrl: resolveMediaUrl(
        agentId,
        matchedInstance.filePath ?? matchedInstance.projectFilePath ?? matchedInstance.path,
      ),
      statusText: nonEmptyString(matchedInstance.statusText),
      error: nonEmptyString(matchedInstance.error),
    };
  }

  return null;
}

const DEFAULT_STATUS_TEXT_LABELS: Record<string, MessageDescriptor> = {
  "正在设计网页…": msg`Designing webpage…`,
  "正在制作演示文稿…": msg`Creating presentation…`,
  "正在生成图片…": msg`Generating image…`,
  "正在生成视频…": msg`Generating video…`,
  "正在规划分镜脚本…": msg`Planning storyboard…`,
  "正在绘制思考白板…": msg`Drawing whiteboard…`,
  "正在整理数据表格…": msg`Organizing data table…`,
  "正在准备音频素材…": msg`Preparing audio…`,
  "正在整理剪辑工程…": msg`Preparing clip project…`,
  "正在撰写文档…": msg`Writing document…`,
};

const WHITEBOARD_PROGRESS_PREFIX = "正在绘制思考白板 · ";

function resolveStatusDescriptor(
  activeI18n: { locale: string; _(descriptor: MessageDescriptor): string },
  descriptor: MessageDescriptor,
): string {
  return activeI18n.locale
    ? activeI18n._(descriptor)
    : (descriptor.message ?? String(descriptor.id ?? ""));
}

function kindMeta(
  kind: ResolvedCanvasCardKind,
  locale?: string,
): {
  label: string;
  Icon: typeof LayoutGridIcon;
} {
  const label = resolveCanvasCardKindLabel(kind, locale ?? i18n.locale);
  switch (kind) {
    case "image":
      return { label, Icon: ImageIcon };
    case "video":
    case "clip":
      return { label, Icon: VideoIcon };
    case "webpage":
    case "browser":
      return { label, Icon: GlobeIcon };
    case "presentation":
      return { label, Icon: PresentationIcon };
    case "storyboard":
      return { label, Icon: ClapperboardIcon };
    case "sketch":
      return { label, Icon: FilePenLineIcon };
    case "text":
      return { label, Icon: FileTextIcon };
    case "brief":
      return { label, Icon: LayoutPanelTopIcon };
    case "table":
      return { label, Icon: Table2Icon };
    case "chart":
      return { label, Icon: BarChart3Icon };
    case "audio":
      return { label, Icon: Music2Icon };
    default:
      return { label, Icon: LayoutGridIcon };
  }
}

function resolveDownloadFilename(title: string, mediaUrl: string, kind: "image" | "video"): string {
  const safeBase =
    title.replace(/[\\/:*?"<>|]+/g, "").trim() || (kind === "video" ? "video" : "image");
  if (/^data:image\/svg\+xml/i.test(mediaUrl)) {
    return safeBase.toLowerCase().endsWith(".svg") ? safeBase : `${safeBase}.svg`;
  }
  const urlWithoutQuery = mediaUrl.split("?")[0] ?? "";
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(urlWithoutQuery);
  const ext = extMatch?.[1]?.toLowerCase() ?? (kind === "video" ? "mp4" : "png");
  return safeBase.toLowerCase().endsWith(`.${ext}`) ? safeBase : `${safeBase}.${ext}`;
}

function MediaLightbox({
  kind,
  mediaUrl,
  accessibleTitle,
  displayTitle,
  aspectRatio,
  onOpenCanvas,
  onClose,
}: {
  kind: "image" | "video";
  mediaUrl: string;
  accessibleTitle: string;
  displayTitle: ReactNode;
  aspectRatio?: string | undefined;
  onOpenCanvas?: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const downloadFilename = resolveDownloadFilename(accessibleTitle, mediaUrl, kind);

  return (
    <SharedMediaLightbox
      open
      onClose={onClose}
      title={accessibleTitle}
      displayTitle={displayTitle}
      subtitle={aspectRatio}
      downloadHref={mediaUrl}
      downloadFilename={downloadFilename}
      downloadLabel={kind === "video" ? t`Download video` : t`Download image`}
      closeLabel={kind === "video" ? t`Close video preview` : t`Close image preview`}
      topActions={
        onOpenCanvas ? (
          <button
            type="button"
            onClick={onOpenCanvas}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
          >
            <span>{t`View on canvas`}</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        ) : null
      }
    >
      {kind === "video" ? (
        <>
          {/* biome-ignore lint/a11y/useMediaCaption: AI-generated video previews do not have subtitle tracks */}
          <video
            src={mediaUrl}
            controls
            autoPlay
            playsInline
            className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
          />
        </>
      ) : (
        <img
          src={mediaUrl}
          alt={accessibleTitle}
          className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
        />
      )}
    </SharedMediaLightbox>
  );
}

const WHITEBOARD_MIN_ZOOM = 0.4;
const WHITEBOARD_MAX_ZOOM = 4;

function clampWhiteboardZoom(next: number): number {
  return Math.round(Math.min(WHITEBOARD_MAX_ZOOM, Math.max(WHITEBOARD_MIN_ZOOM, next)) * 100) / 100;
}

function WhiteboardLightbox({
  mediaUrl,
  accessibleTitle,
  displayTitle,
  subtitle,
  onOpenCanvas,
  onClose,
}: {
  mediaUrl: string;
  accessibleTitle: string;
  displayTitle: ReactNode;
  subtitle?: string | undefined;
  onOpenCanvas?: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const downloadFilename = resolveDownloadFilename(accessibleTitle, mediaUrl, "image");
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const resetView = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = clampWhiteboardZoom(prev + delta);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  useEventListener(
    stageEl,
    "wheel",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY < 0 ? 0.16 : -0.16;
      zoomBy(delta);
    },
    { passive: false },
  );

  const keyTarget: Window | null = typeof window !== "undefined" ? window : null;
  useEventListener(keyTarget, "keydown", (event) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomBy(0.25);
    } else if (event.key === "-") {
      event.preventDefault();
      zoomBy(-0.25);
    } else if (event.key === "0") {
      event.preventDefault();
      resetView();
    }
  });

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || scale <= 1) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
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
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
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
  const stageCursor = dragging ? "cursor-grabbing" : scale > 1 ? "cursor-grab" : "cursor-zoom-in";

  return (
    <SharedMediaLightbox
      open
      wide
      onClose={onClose}
      title={accessibleTitle}
      displayTitle={displayTitle}
      subtitle={subtitle}
      downloadHref={mediaUrl}
      downloadFilename={downloadFilename}
      downloadLabel={t`Download image`}
      closeLabel={t`Close image preview`}
      topActions={
        onOpenCanvas ? (
          <button
            type="button"
            onClick={onOpenCanvas}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
          >
            <span>{t`View on canvas`}</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        ) : null
      }
      footer={
        <div className="flex justify-center">
          <div className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/65 px-1.5 py-1 backdrop-blur-md">
            <button
              type="button"
              aria-label={t`Zoom out`}
              onClick={() => zoomBy(-0.25)}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-body-sm font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              −
            </button>
            <button
              type="button"
              data-testid="loom-whiteboard-lightbox-zoom-readout"
              aria-label={t`Fit to view`}
              onClick={resetView}
              className="inline-flex h-7 min-w-12 cursor-pointer items-center justify-center rounded-full px-1.5 font-mono text-caption font-medium text-white/90 tabular-nums transition-colors hover:bg-white/15 hover:text-white"
            >
              {pct}%
            </button>
            <button
              type="button"
              aria-label={t`Zoom in`}
              onClick={() => zoomBy(0.25)}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-body-sm font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              +
            </button>
            <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/15" />
            <button
              type="button"
              onClick={resetView}
              className="inline-flex h-7 cursor-pointer items-center justify-center rounded-full px-2.5 text-caption font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              {t`Fit to view`}
            </button>
          </div>
        </div>
      }
    >
      <div
        ref={setStageEl}
        role="application"
        aria-label={accessibleTitle}
        data-testid="loom-whiteboard-lightbox-stage"
        data-lightbox-keep=""
        data-zoomed={scale > 1 ? "true" : "false"}
        data-dragging={dragging ? "true" : "false"}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className={`relative flex size-full items-center justify-center overflow-hidden rounded-2xl bg-white shadow-2xl select-none touch-none ${stageCursor}`}
      >
        <div
          className={`flex max-h-full max-w-full items-center justify-center p-6 ${
            dragging ? "" : "transition-transform duration-75 ease-out"
          }`}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            transformOrigin: "center center",
            willChange: "transform",
          }}
        >
          <img
            src={mediaUrl}
            alt={accessibleTitle}
            draggable={false}
            className="pointer-events-none block max-h-[min(74vh,46rem)] max-w-[min(90vw,72rem)] object-contain"
          />
        </div>
      </div>
    </SharedMediaLightbox>
  );
}

/**
 * Compact horizontal inline preview card rendered in chat messages for `[title](canvas:<projectId>/<cardId>)`.
 * Uses phrasing-valid markup (`<span>` / `<button>` / `<img>` / `<video>`) so it safely mounts inside markdown `<p>` blocks.
 */
function SketchInlineCard({
  agentId,
  sourceUrl,
  directThumbnailUrl,
  cacheVersion,
  displayTitle,
  accessibleTitle,
  kindLabel,
  locale,
  fallbackIcon,
  onOpenCanvas,
}: {
  agentId: string | undefined;
  sourceUrl: string | undefined;
  directThumbnailUrl: string | undefined;
  cacheVersion: string | undefined;
  displayTitle: ReactNode;
  accessibleTitle: string;
  kindLabel: string;
  locale: string;
  fallbackIcon: ReactNode;
  onOpenCanvas?: () => void;
}) {
  const { t } = useLingui();
  const [pngFailed, setPngFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [savedRevision, setSavedRevision] = useState(0);

  const savedEventTarget: EventTarget | null =
    agentId && sourceUrl && typeof window !== "undefined" ? window : null;

  useEventListener(savedEventTarget, DESIGNPOD_REASONING_SAVED_EVENT, (event) => {
    const detail = (event as CustomEvent<LoomReasoningSavedDetail>).detail;
    if (!detail || !agentId || detail.agentId !== agentId) return;
    const normalizedPath = detail.path.replace(/\\/g, "/").replace(/^\/+/, "");
    const savedUrl = encodeLoomAgentFileUrl(agentId, normalizedPath);
    if (sourceUrl && savedUrl !== sourceUrl) return;
    setPngFailed(false);
    setSavedRevision((prev) => prev + 1);
  });

  const sketchThumbQuery = useQuery({
    queryKey: [
      "loom-sketch-inline-thumb",
      agentId ?? "",
      sourceUrl ?? "",
      cacheVersion ?? "0",
      savedRevision,
    ],
    enabled: Boolean(sourceUrl),
    staleTime: 30_000,
    queryFn: async () => {
      if (!sourceUrl) return null;
      const res = await fetch(sourceUrl);
      if (!res.ok) return null;
      const raw = await res.text();
      const envelope = parseReasoningFileEnvelope(raw, "board.reasoning.json", locale);
      if (!envelope) return null;
      const revToken = encodeURIComponent(`${envelope.updatedAt || ""}-${savedRevision}`);
      const pngUrl =
        agentId && envelope.previewPngPath
          ? `${encodeLoomAgentFileUrl(agentId, envelope.previewPngPath)}?rev=${revToken}`
          : undefined;
      const svgDataUrl = renderWhiteboardEnvelopeFallbackDataUrl(envelope, false);
      const statsBadge = formatReasoningStatsBadge(envelope.stats, locale);
      return { pngUrl, svgDataUrl, statsBadge };
    },
  });

  useEffect(() => {
    setPngFailed(false);
  }, [directThumbnailUrl, sourceUrl, cacheVersion, savedRevision]);

  const hasAuthoritativeEnvelope = sketchThumbQuery.isSuccess && sketchThumbQuery.data !== null;
  const resolvedPngUrl = hasAuthoritativeEnvelope
    ? sketchThumbQuery.data?.pngUrl
    : (directThumbnailUrl ?? sketchThumbQuery.data?.pngUrl);
  const pngSrc = !pngFailed ? resolvedPngUrl : undefined;
  const displaySrc = pngSrc ?? sketchThumbQuery.data?.svgDataUrl ?? undefined;
  const statsBadge = sketchThumbQuery.data?.statsBadge;
  const subtitle = [kindLabel, statsBadge].filter(Boolean).join(" · ");

  if (!displaySrc) {
    return (
      <button
        type="button"
        data-testid="loom-canvas-inline-card"
        data-card-status="ready"
        data-card-kind="sketch"
        onClick={() => onOpenCanvas?.()}
        className="my-2.5 flex w-full max-w-[360px] cursor-pointer items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 text-left shadow-xs transition-all hover:border-border hover:shadow-md"
      >
        <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted/80 text-foreground/80">
          {fallbackIcon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
            {displayTitle}
          </span>
          <span className="truncate text-label leading-[18px] text-muted-foreground">
            {subtitle}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-label leading-4 font-medium text-foreground">
          <span>{t`Canvas`}</span>
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </span>
      </button>
    );
  }

  return (
    <>
      <span
        data-testid="loom-canvas-inline-card"
        data-card-status="ready"
        data-card-kind="sketch"
        className="group my-3 block w-full max-w-[560px] overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs transition-all hover:border-border hover:shadow-md"
      >
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label={t`Preview ${accessibleTitle}`}
          className="relative block w-full cursor-zoom-in bg-muted/25 p-3 text-left focus-visible:outline-none"
        >
          <img
            src={displaySrc}
            alt={accessibleTitle}
            loading="lazy"
            onError={() => {
              if (pngSrc) setPngFailed(true);
            }}
            className="mx-auto max-h-[280px] w-full rounded-lg object-contain"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 right-2.5 inline-flex size-7 items-center justify-center rounded-full border border-border/60 bg-background/85 text-foreground/75 opacity-0 shadow-xs backdrop-blur-sm transition-opacity group-hover:opacity-100"
          >
            <ZoomInIcon className="size-3.5" />
          </span>
        </button>
        <span className="flex items-center justify-between gap-3 border-t border-border/60 px-3.5 py-2.5">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
              {displayTitle}
            </span>
            <span className="truncate text-label leading-[18px] text-muted-foreground">
              {subtitle}
            </span>
          </span>
          {onOpenCanvas ? (
            <button
              type="button"
              onClick={onOpenCanvas}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-label leading-4 font-medium text-foreground transition-colors hover:bg-muted"
            >
              <span>{t`Canvas`}</span>
              <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </span>
      </span>
      {lightboxOpen ? (
        <WhiteboardLightbox
          mediaUrl={displaySrc}
          accessibleTitle={accessibleTitle}
          displayTitle={displayTitle}
          subtitle={statsBadge || undefined}
          onOpenCanvas={
            onOpenCanvas
              ? () => {
                  setLightboxOpen(false);
                  onOpenCanvas();
                }
              : undefined
          }
          onClose={() => setLightboxOpen(false)}
        />
      ) : null}
    </>
  );
}

function TextPaperThumb({ title, snippet }: { title: string; snippet?: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-14 shrink-0 flex-col justify-start gap-1 overflow-hidden rounded-xl bg-background p-2 text-left ring-1 ring-inset ring-border/75"
    >
      <span className="line-clamp-2 text-[7.5px] leading-[9.5px] font-semibold text-foreground/85">
        {title}
      </span>
      {snippet ? (
        <span className="line-clamp-3 text-[6.5px] leading-[8.5px] text-muted-foreground/85">
          {snippet}
        </span>
      ) : (
        <span className="mt-0.5 flex flex-col gap-1">
          <span className="h-[2px] w-full rounded-full bg-muted-foreground/25" />
          <span className="h-[2px] w-4/5 rounded-full bg-muted-foreground/20" />
          <span className="h-[2px] w-3/5 rounded-full bg-muted-foreground/20" />
        </span>
      )}
    </span>
  );
}

export function LoomCanvasCardInlinePreview({
  cardRef,
  label,
  agentIdOverride,
}: {
  cardRef: CanvasCardRef;
  label: ReactNode;
  agentIdOverride?: string | undefined;
}) {
  const { t, i18n: activeI18n } = useLingui();
  const queryClient = useQueryClient();
  const canvasCtx = useLoomCanvasContext();
  const retryCanvasCard = useRetryCanvasCard();
  const restoreCanvasCard = useRestoreCanvasCard();
  const effectiveAgentId = agentIdOverride ?? canvasCtx.agentId;
  const openCanvasCard = canvasCtx.onOpenCanvasCard;
  const effectiveProjectId =
    cardRef.projectId === "active" ? (canvasCtx.activeProjectId ?? undefined) : cardRef.projectId;

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [failedMediaUrl, setFailedMediaUrl] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const canvasQuery = useQuery({
    queryKey: ["loom-canvas-state", effectiveAgentId ?? "", effectiveProjectId ?? "active"],
    queryFn: () => loomProjectsApi.getCanvasState(effectiveAgentId!, effectiveProjectId),
    enabled: Boolean(effectiveAgentId),
    staleTime: 10_000,
    refetchInterval: (query) => {
      if (!effectiveAgentId) return false;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
      if (
        effectiveProjectId &&
        canvasCtx.activeProjectId &&
        effectiveProjectId !== canvasCtx.activeProjectId
      ) {
        return false;
      }
      const preview = resolveCanvasCardPreview(
        query.state.data?.state,
        cardRef.cardId,
        effectiveAgentId,
      );
      return preview?.status === "generating" ? 2_500 : false;
    },
  });

  useEffect(() => {
    if (!effectiveAgentId) return;
    return onLoomCanvasEvent("loom:canvas-refresh-now", (rawDetail) => {
      const detail = rawDetail as
        | { projectId?: string; nodeIds?: string[]; phase?: string }
        | undefined;
      if (detail?.phase === "streaming") return;
      const matchesProject =
        !detail?.projectId || !effectiveProjectId || detail.projectId === effectiveProjectId;
      const matchesNode =
        !Array.isArray(detail?.nodeIds) || detail.nodeIds.includes(cardRef.cardId);
      if (matchesProject && matchesNode) {
        void queryClient.invalidateQueries({
          queryKey: ["loom-canvas-state", effectiveAgentId, effectiveProjectId ?? "active"],
        });
        void queryClient.invalidateQueries({
          queryKey: ["loom-sketch-inline-thumb", effectiveAgentId],
        });
      }
    });
  }, [cardRef.cardId, effectiveAgentId, effectiveProjectId, queryClient]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  const resolved = effectiveAgentId
    ? resolveCanvasCardPreview(canvasQuery.data?.state, cardRef.cardId, effectiveAgentId)
    : null;

  const fallbackChip = openCanvasCard ? (
    <button
      type="button"
      className="rk-chat-page-chip rk-chat-canvas-chip"
      onClick={() => openCanvasCard(cardRef)}
    >
      <LayoutGridIcon className="rk-chat-page-chip-icon" aria-hidden="true" />
      <span className="rk-chat-page-chip-title">{label}</span>
    </button>
  ) : (
    <span>{label}</span>
  );

  const isMissingFromLoadedCanvas = Boolean(effectiveAgentId && canvasQuery.isSuccess && !resolved);
  const canRestore = Boolean(restoreCanvasCard && cardRef.cardId.startsWith("chat-"));

  if (!resolved) {
    if (isMissingFromLoadedCanvas) {
      return (
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="deleted"
          data-card-kind="other"
          className="my-2.5 flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-dashed border-border/75 bg-card/65 p-2 opacity-80"
        >
          <span
            aria-hidden="true"
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground/70"
          >
            <LayoutGridIcon className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
              {label}
            </span>
            <span className="truncate text-label leading-[18px] text-muted-foreground">
              {t`Removed from canvas`}
            </span>
          </span>
          {canRestore && restoreCanvasCard ? (
            <button
              type="button"
              disabled={restoring}
              onClick={() => {
                if (restoring) return;
                setRestoring(true);
                void Promise.resolve(restoreCanvasCard(cardRef))
                  .then((ok) => {
                    if (ok && effectiveAgentId) {
                      void queryClient.invalidateQueries({
                        queryKey: ["loom-canvas-state", effectiveAgentId],
                      });
                    }
                  })
                  .finally(() => setRestoring(false));
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-background px-3 py-1.5 text-label leading-4 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <RotateCcwIcon className="size-3.5" aria-hidden="true" />
              <span>{restoring ? t`Restoring…` : t`Restore to canvas`}</span>
            </button>
          ) : null}
        </span>
      );
    }
    return fallbackChip;
  }

  const displayTitle = resolved.title || label;
  const { label: kindLabel, Icon: KindIcon } = kindMeta(resolved.kind, activeI18n.locale);
  const accessibleTitle = resolved.title || (typeof label === "string" ? label : kindLabel);

  if (resolved.status === "generating") {
    const rawStatusText = resolved.statusText;
    const statusDescriptor = rawStatusText ? DEFAULT_STATUS_TEXT_LABELS[rawStatusText] : undefined;
    let statusLabel: string;
    if (statusDescriptor) {
      statusLabel = resolveStatusDescriptor(activeI18n, statusDescriptor);
    } else if (rawStatusText?.startsWith(WHITEBOARD_PROGRESS_PREFIX)) {
      const sizeSuffix = rawStatusText.slice(WHITEBOARD_PROGRESS_PREFIX.length);
      statusLabel = t`Drawing whiteboard · ${sizeSuffix}`;
    } else {
      statusLabel = rawStatusText || t`Generating…`;
    }
    const subtitle = [kindLabel, resolved.aspectRatio, statusLabel].filter(Boolean).join(" · ");
    return (
      <span
        data-testid="loom-canvas-inline-card"
        data-card-status="generating"
        data-card-kind={resolved.kind}
        className="my-2.5 flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/75 bg-card/90 p-2"
      >
        <span
          aria-hidden="true"
          className="loom-mist-shimmer relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted"
        >
          <span className="loom-pulse-soft size-6 rounded-full bg-gradient-to-tr from-violet-300/75 to-orange-200/75 blur-[3px]" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
            {displayTitle}
          </span>
          <span className="truncate text-label leading-[18px] text-muted-foreground">
            {subtitle}
          </span>
        </span>
        <button
          type="button"
          onClick={() => openCanvasCard?.(cardRef)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-card px-3 py-1.5 text-label leading-4 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <span>{t`Canvas`}</span>
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </button>
      </span>
    );
  }

  if (resolved.status === "failed") {
    const friendlyError = humanizeCanvasCardError(resolved.error);
    const FailedIcon =
      resolved.kind === "image"
        ? ImageOffIcon
        : resolved.kind === "video"
          ? VideoOffIcon
          : KindIcon;
    return (
      <span
        data-testid="loom-canvas-inline-card"
        data-card-status="failed"
        data-card-kind={resolved.kind}
        title={resolved.error || friendlyError}
        className="my-2.5 flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/75 bg-card/90 p-2"
      >
        <span
          aria-hidden="true"
          className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground/70"
        >
          <FailedIcon className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
            {displayTitle}
          </span>
          <span className="truncate text-label leading-[18px] text-muted-foreground">
            {friendlyError}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={retrying}
            onClick={() => {
              if (!retryCanvasCard) {
                openCanvasCard?.(cardRef);
                return;
              }
              if (retrying) return;
              setRetrying(true);
              void Promise.resolve(
                retryCanvasCard({
                  ...cardRef,
                  title: resolved.title || (typeof label === "string" ? label : undefined),
                  kind: resolved.kind,
                }),
              ).finally(() => setRetrying(false));
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-label leading-4 font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            <RefreshCwIcon className="size-3.5" aria-hidden="true" />
            <span>{retrying ? t`Submitting…` : t`Regenerate`}</span>
          </button>
          {openCanvasCard ? (
            <button
              type="button"
              onClick={() => openCanvasCard(cardRef)}
              aria-label={t`View on canvas`}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-border/60 bg-card px-2.5 py-1.5 text-label leading-4 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <span>{t`Canvas`}</span>
            </button>
          ) : null}
        </span>
      </span>
    );
  }

  const mediaUrl = resolved.mediaUrl;
  const showMediaImage =
    resolved.kind === "image" && Boolean(mediaUrl) && failedMediaUrl !== mediaUrl;
  const showMediaVideo =
    resolved.kind === "video" && Boolean(mediaUrl) && failedMediaUrl !== mediaUrl;

  if (showMediaImage && mediaUrl) {
    const subtitle = [kindLabel, resolved.aspectRatio, t`Click to enlarge`]
      .filter(Boolean)
      .join(" · ");
    return (
      <>
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="ready"
          data-card-kind="image"
          className="group my-2.5 flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 shadow-xs transition-all hover:border-border hover:shadow-md"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={t`Preview ${accessibleTitle}`}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left focus-visible:outline-none"
          >
            <span className="relative block size-14 shrink-0 overflow-hidden rounded-xl bg-muted ring-1 ring-inset ring-foreground/5">
              <img
                src={mediaUrl}
                alt={accessibleTitle}
                loading="lazy"
                onError={() => setFailedMediaUrl(mediaUrl)}
                className="size-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all group-hover:bg-black/20 group-hover:opacity-100"
              >
                <ZoomInIcon className="size-4 text-white" />
              </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
                {displayTitle}
              </span>
              <span className="truncate text-label leading-[18px] text-muted-foreground">
                {subtitle}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => openCanvasCard?.(cardRef)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-label leading-4 font-medium text-foreground transition-colors hover:bg-muted"
          >
            <span>{t`Canvas`}</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        </span>
        {lightboxOpen ? (
          <MediaLightbox
            kind="image"
            mediaUrl={mediaUrl}
            accessibleTitle={accessibleTitle}
            displayTitle={displayTitle}
            aspectRatio={resolved.aspectRatio}
            onOpenCanvas={
              openCanvasCard
                ? () => {
                    setLightboxOpen(false);
                    openCanvasCard(cardRef);
                  }
                : undefined
            }
            onClose={() => setLightboxOpen(false)}
          />
        ) : null}
      </>
    );
  }

  if (showMediaVideo && mediaUrl) {
    const subtitle = [kindLabel, resolved.aspectRatio, t`Click to preview`]
      .filter(Boolean)
      .join(" · ");
    return (
      <>
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="ready"
          data-card-kind="video"
          className="group my-2.5 flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 shadow-xs transition-all hover:border-border hover:shadow-md"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={t`Preview ${accessibleTitle}`}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left focus-visible:outline-none"
          >
            <span className="relative block size-14 shrink-0 overflow-hidden rounded-xl bg-muted ring-1 ring-inset ring-foreground/5">
              <video
                src={mediaUrl}
                muted
                playsInline
                preload="metadata"
                onError={() => setFailedMediaUrl(mediaUrl)}
                className="size-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 transition-colors group-hover:bg-black/35"
              >
                <PlayIcon className="size-4 fill-white text-white" />
              </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
                {displayTitle}
              </span>
              <span className="truncate text-label leading-[18px] text-muted-foreground">
                {subtitle}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => openCanvasCard?.(cardRef)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-label leading-4 font-medium text-foreground transition-colors hover:bg-muted"
          >
            <span>{t`Canvas`}</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        </span>
        {lightboxOpen ? (
          <MediaLightbox
            kind="video"
            mediaUrl={mediaUrl}
            accessibleTitle={accessibleTitle}
            displayTitle={displayTitle}
            aspectRatio={resolved.aspectRatio}
            onOpenCanvas={
              openCanvasCard
                ? () => {
                    setLightboxOpen(false);
                    openCanvasCard(cardRef);
                  }
                : undefined
            }
            onClose={() => setLightboxOpen(false)}
          />
        ) : null}
      </>
    );
  }

  if (resolved.kind === "sketch") {
    return (
      <SketchInlineCard
        agentId={effectiveAgentId}
        sourceUrl={mediaUrl}
        directThumbnailUrl={resolved.thumbnailUrl}
        cacheVersion={resolved.cacheVersion}
        displayTitle={displayTitle}
        accessibleTitle={accessibleTitle}
        kindLabel={kindLabel}
        locale={activeI18n.locale}
        fallbackIcon={<KindIcon className="size-5" aria-hidden="true" />}
        onOpenCanvas={openCanvasCard ? () => openCanvasCard(cardRef) : undefined}
      />
    );
  }

  const showStaticHtmlThumb =
    (resolved.kind === "webpage" || resolved.kind === "presentation") && Boolean(mediaUrl);
  const showDirectImageThumb =
    (resolved.kind === "text" || resolved.kind === "storyboard") &&
    Boolean(resolved.thumbnailUrl) &&
    failedMediaUrl !== resolved.thumbnailUrl;
  const showTextPaperThumb = resolved.kind === "text" && !showDirectImageThumb;

  return (
    <button
      type="button"
      data-testid="loom-canvas-inline-card"
      data-card-status="ready"
      data-card-kind={resolved.kind}
      onClick={() => openCanvasCard?.(cardRef)}
      className="my-2.5 flex w-full max-w-[360px] cursor-pointer items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 text-left shadow-xs transition-all hover:border-border hover:shadow-md"
    >
      {showStaticHtmlThumb && mediaUrl ? (
        <StaticHtmlThumb
          cacheKey={`chat:${effectiveAgentId ?? ""}:${cardRef.cardId}:${mediaUrl}@${resolved.cacheVersion ?? "0"}`}
          sourceUrl={mediaUrl}
          cachedThumbnailUrl={resolved.thumbnailUrl}
          isPresentation={resolved.kind === "presentation"}
          className={`block size-14 shrink-0 overflow-hidden rounded-xl bg-muted/80 ring-1 ring-inset ring-foreground/5 [&_img]:size-full [&_img]:object-cover ${
            resolved.kind === "presentation" ? "[&_img]:object-center" : "[&_img]:object-top"
          }`}
          fallback={
            <span className="flex size-full items-center justify-center text-foreground/80">
              <KindIcon className="size-5" aria-hidden="true" />
            </span>
          }
        />
      ) : showDirectImageThumb && resolved.thumbnailUrl ? (
        <span className="block size-14 shrink-0 overflow-hidden rounded-xl bg-muted/80 ring-1 ring-inset ring-foreground/5">
          <img
            src={resolved.thumbnailUrl}
            alt={accessibleTitle}
            loading="lazy"
            onError={() => setFailedMediaUrl(resolved.thumbnailUrl!)}
            className="size-full object-cover"
          />
        </span>
      ) : showTextPaperThumb ? (
        <TextPaperThumb title={accessibleTitle} snippet={resolved.snippet} />
      ) : (
        <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted/80 text-foreground/80">
          <KindIcon className="size-5" aria-hidden="true" />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
          {displayTitle}
        </span>
        <span className="truncate text-label leading-[18px] text-muted-foreground">
          {resolved.snippet ? `${kindLabel} · ${resolved.snippet}` : kindLabel}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-label leading-4 font-medium text-foreground">
        <span>{t`Canvas`}</span>
        <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
      </span>
    </button>
  );
}
