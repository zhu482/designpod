import { resolveCanvasCardKindLabel } from "@designpod/canvas-contracts";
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
import { msg } from "@lingui/core/macro";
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
  Layers as LayersIcon,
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
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { encodeLoomAgentFileUrl, loomProjectsApi } from "../../lib/loom/loom-api-client";
import {
  useLoomCanvasContext,
  useRestoreCanvasCard,
  useRetryCanvasCard,
} from "../../lib/loom/loom-canvas-navigation";
import { DESIGNPOD_QUERY_KEYS } from "../../lib/loom/loom-query-keys";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { CanvasCardFrame } from "./canvas-card/CanvasCardFrame";
import {
  CanvasCardLightbox,
  MediaAssetLightbox,
  triggerBlobDownload,
  WhiteboardLightbox,
} from "./canvas-card/CanvasCardLightboxes";
import type {
  ResolvedCanvasCardKind,
  ResolvedCanvasCardPreview,
  ResolvedCanvasCardStatus,
} from "./canvas-card/resolve-canvas-card-preview";
import {
  buildStoryboardMarkdown,
  buildTableCsv,
  compactSnippet,
  humanizeCanvasCardError,
  resolveCanvasCardDownloadFilename,
  resolveCanvasCardPreview,
} from "./canvas-card/resolve-canvas-card-preview";

export type { ResolvedCanvasCardKind, ResolvedCanvasCardPreview, ResolvedCanvasCardStatus };
export { humanizeCanvasCardError, resolveCanvasCardPreview };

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
    case "design-system":
      return { label, Icon: LayersIcon };
    default:
      return { label, Icon: LayoutGridIcon };
  }
}

/**
 * Whiteboard inline preview aligned with all visual preview cards (`CanvasCardFrame`).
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
      <CanvasCardFrame
        kind="sketch"
        compact
        title={displayTitle}
        accessibleTitle={accessibleTitle}
        subtitle={subtitle}
        icon={fallbackIcon}
        onOpenPreview={() => onOpenCanvas?.()}
        downloadLabel={t`Download ${accessibleTitle}`}
        onOpenCanvas={onOpenCanvas}
      />
    );
  }

  const downloadFilename = resolveCanvasCardDownloadFilename(accessibleTitle, {
    kind: "image",
    mediaUrl: displaySrc,
  });

  return (
    <>
      <CanvasCardFrame
        kind="sketch"
        title={displayTitle}
        accessibleTitle={accessibleTitle}
        subtitle={subtitle}
        icon={fallbackIcon}
        onOpenPreview={() => setLightboxOpen(true)}
        downloadHref={displaySrc}
        downloadFilename={downloadFilename}
        downloadLabel={t`Download ${accessibleTitle}`}
        onOpenCanvas={onOpenCanvas}
        previewStage={
          <span className="flex max-h-[240px] w-full items-center justify-center bg-muted/25 p-3">
            <img
              src={displaySrc}
              alt={accessibleTitle}
              loading="lazy"
              onError={() => {
                if (pngSrc) setPngFailed(true);
              }}
              className="mx-auto max-h-[216px] w-full rounded-lg object-contain transition-transform duration-200 group-hover:scale-[1.015]"
            />
          </span>
        }
      />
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

function CompactTablePreview({
  columns,
  rows,
}: {
  columns: readonly string[];
  rows: readonly (readonly string[])[];
}) {
  const visibleCols = columns.slice(0, 4);
  const visibleRows = rows.slice(0, 3);
  if (visibleCols.length === 0) return null;
  return (
    <span className="block w-full bg-muted/30 p-2.5">
      <span className="block overflow-hidden rounded-xl border border-border/70 bg-card text-caption tabular-nums">
        <span
          className="grid border-b border-border/70 bg-muted/55 font-semibold text-muted-foreground"
          style={{ gridTemplateColumns: `repeat(${visibleCols.length}, minmax(0, 1fr))` }}
        >
          {visibleCols.map((col, idx) => (
            <span key={`${col}-${idx}`} className="truncate px-2.5 py-1.5">
              {col}
            </span>
          ))}
        </span>
        {visibleRows.map((row, rIdx) => (
          <span
            key={rIdx}
            className="grid border-b border-border/45 text-foreground last:border-b-0"
            style={{ gridTemplateColumns: `repeat(${visibleCols.length}, minmax(0, 1fr))` }}
          >
            {visibleCols.map((_, cIdx) => (
              <span key={cIdx} className="truncate px-2.5 py-1">
                {row[cIdx] ?? ""}
              </span>
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * Inline preview card rendered in chat messages for `[title](canvas:<projectId>/<cardId>)`.
 * Uses phrasing-valid markup (`<span>` / `<button>` / `<a>` / `<img>` / `<video>`) so it safely mounts inside markdown `<p>` blocks.
 */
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
  const boundSpaceId = useBoundSpaceId();
  const activeSpaceId = boundSpaceId === undefined ? selectedSpaceId() : boundSpaceId;
  const canvasStateQueryKey = DESIGNPOD_QUERY_KEYS.canvasState(
    effectiveAgentId ?? "",
    effectiveProjectId ?? "active",
    activeSpaceId,
  );

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [failedMediaUrl, setFailedMediaUrl] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const mountedAtRef = useRef<number>(Date.now());
  const verifiedMissingKeyRef = useRef<string | null>(null);

  const canvasQuery = useQuery({
    queryKey: canvasStateQueryKey,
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
          queryKey: DESIGNPOD_QUERY_KEYS.canvasState(
            effectiveAgentId,
            effectiveProjectId ?? "active",
            activeSpaceId,
          ),
        });
        void queryClient.invalidateQueries({
          queryKey: ["loom-sketch-inline-thumb", effectiveAgentId],
        });
      }
    });
  }, [activeSpaceId, cardRef.cardId, effectiveAgentId, effectiveProjectId, queryClient]);

  const rawState = canvasQuery.data?.state;
  const hasAuthoritativeCanvasState = Boolean(
    rawState && typeof rawState === "object" && !Array.isArray(rawState),
  );
  const resolved =
    effectiveAgentId && hasAuthoritativeCanvasState
      ? resolveCanvasCardPreview(rawState, cardRef.cardId, effectiveAgentId)
      : null;

  const missingCheckKey = `${activeSpaceId ?? ""}:${effectiveAgentId ?? ""}:${effectiveProjectId ?? "active"}:${cardRef.cardId}`;
  const needsStaleCacheVerification = Boolean(
    effectiveAgentId &&
      canvasQuery.isSuccess &&
      hasAuthoritativeCanvasState &&
      !resolved &&
      !canvasQuery.isFetching &&
      canvasQuery.dataUpdatedAt > 0 &&
      canvasQuery.dataUpdatedAt < mountedAtRef.current &&
      verifiedMissingKeyRef.current !== missingCheckKey,
  );

  useEffect(() => {
    if (!needsStaleCacheVerification) return;
    verifiedMissingKeyRef.current = missingCheckKey;
    void canvasQuery.refetch();
  }, [canvasQuery.refetch, missingCheckKey, needsStaleCacheVerification]);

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

  const isMissingFromLoadedCanvas = Boolean(
    effectiveAgentId &&
      canvasQuery.isSuccess &&
      hasAuthoritativeCanvasState &&
      !canvasQuery.isFetching &&
      !needsStaleCacheVerification &&
      !resolved,
  );
  const canRestore = Boolean(restoreCanvasCard && cardRef.cardId.startsWith("chat-"));

  if (!resolved) {
    if (isMissingFromLoadedCanvas) {
      return (
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="deleted"
          data-card-kind="other"
          className="my-2.5 flex w-full max-w-[430px] items-center gap-3 rounded-2xl border border-dashed border-border/75 bg-card/65 p-2.5 opacity-80"
        >
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground/70"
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
                        queryKey: DESIGNPOD_QUERY_KEYS.canvasStateForAgent(effectiveAgentId),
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
  const openCanvas = openCanvasCard ? () => openCanvasCard(cardRef) : undefined;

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
    const canPreviewDraft = Boolean(
      resolved.mediaUrl &&
        resolved.kind !== "sketch" &&
        resolved.kind !== "image" &&
        resolved.kind !== "video",
    );
    return (
      <>
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="generating"
          data-card-kind={resolved.kind}
          className="my-2.5 flex w-full max-w-[430px] items-center gap-3 rounded-2xl border border-border/75 bg-card/90 p-2.5"
        >
          {canPreviewDraft ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              aria-label={t`Preview ${accessibleTitle}`}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left focus-visible:outline-none"
            >
              <span
                aria-hidden="true"
                className="loom-mist-shimmer relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted"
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
            </button>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="loom-mist-shimmer relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted"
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
            </>
          )}
          <button
            type="button"
            onClick={() => openCanvas?.()}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-card px-3 text-label leading-4 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <span>{t`Canvas`}</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        </span>
        {canPreviewDraft && lightboxOpen ? (
          <CanvasCardLightbox
            preview={resolved}
            displayTitle={displayTitle}
            accessibleTitle={accessibleTitle}
            kindLabel={kindLabel}
            onOpenCanvas={
              openCanvas
                ? () => {
                    setLightboxOpen(false);
                    openCanvas();
                  }
                : undefined
            }
            onClose={() => setLightboxOpen(false)}
          />
        ) : null}
      </>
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
        className="my-2.5 flex w-full max-w-[430px] items-center gap-3 rounded-2xl border border-border/75 bg-card/90 p-2.5"
      >
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground/70"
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
                openCanvas?.();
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
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-label leading-4 font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            <RefreshCwIcon className="size-3.5" aria-hidden="true" />
            <span>{retrying ? t`Submitting…` : t`Regenerate`}</span>
          </button>
          {openCanvas ? (
            <button
              type="button"
              onClick={openCanvas}
              aria-label={t`View on canvas`}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-border/60 bg-card px-2.5 text-label leading-4 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <span>{t`Canvas`}</span>
            </button>
          ) : null}
        </span>
      </span>
    );
  }

  const mediaUrl = resolved.mediaUrl;
  const kindIconNode = <KindIcon className="size-4" aria-hidden="true" />;
  const downloadFilename = resolveCanvasCardDownloadFilename(accessibleTitle, resolved);

  // 1. Whiteboard — aligned with all Tier A visual preview cards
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
        fallbackIcon={kindIconNode}
        onOpenCanvas={openCanvas}
      />
    );
  }

  // 2. Image — Tier A visual preview card + MediaAssetLightbox
  if (resolved.kind === "image" && mediaUrl && failedMediaUrl !== mediaUrl) {
    const subtitle = [kindLabel, resolved.aspectRatio, t`Click to enlarge`]
      .filter(Boolean)
      .join(" · ");
    return (
      <>
        <CanvasCardFrame
          kind="image"
          title={displayTitle}
          accessibleTitle={accessibleTitle}
          subtitle={subtitle}
          icon={kindIconNode}
          onOpenPreview={() => setLightboxOpen(true)}
          downloadHref={mediaUrl}
          downloadFilename={downloadFilename}
          downloadLabel={t`Download image`}
          onOpenCanvas={openCanvas}
          previewStage={
            <span className="flex aspect-[16/10] max-h-[240px] w-full items-center justify-center overflow-hidden bg-muted/40">
              <img
                src={mediaUrl}
                alt={accessibleTitle}
                loading="lazy"
                onError={() => setFailedMediaUrl(mediaUrl)}
                className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.018]"
              />
            </span>
          }
        />
        {lightboxOpen ? (
          <MediaAssetLightbox
            kind="image"
            mediaUrl={mediaUrl}
            accessibleTitle={accessibleTitle}
            displayTitle={displayTitle}
            aspectRatio={resolved.aspectRatio}
            onOpenCanvas={
              openCanvas
                ? () => {
                    setLightboxOpen(false);
                    openCanvas();
                  }
                : undefined
            }
            onClose={() => setLightboxOpen(false)}
          />
        ) : null}
      </>
    );
  }

  // 3. Video — Tier A visual preview card + MediaAssetLightbox
  if (resolved.kind === "video" && mediaUrl && failedMediaUrl !== mediaUrl) {
    const subtitle = [kindLabel, resolved.aspectRatio, t`Click to preview`]
      .filter(Boolean)
      .join(" · ");
    return (
      <>
        <CanvasCardFrame
          kind="video"
          title={displayTitle}
          accessibleTitle={accessibleTitle}
          subtitle={subtitle}
          icon={kindIconNode}
          onOpenPreview={() => setLightboxOpen(true)}
          downloadHref={mediaUrl}
          downloadFilename={downloadFilename}
          downloadLabel={t`Download video`}
          onOpenCanvas={openCanvas}
          previewStage={
            <span className="relative flex aspect-[16/10] max-h-[240px] w-full items-center justify-center overflow-hidden bg-muted">
              <video
                src={mediaUrl}
                muted
                playsInline
                preload="metadata"
                onError={() => setFailedMediaUrl(mediaUrl)}
                className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.018]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/30"
              >
                <span className="flex size-11 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm">
                  <PlayIcon className="size-5 fill-white text-white" />
                </span>
              </span>
            </span>
          }
        />
        {lightboxOpen ? (
          <MediaAssetLightbox
            kind="video"
            mediaUrl={mediaUrl}
            accessibleTitle={accessibleTitle}
            displayTitle={displayTitle}
            aspectRatio={resolved.aspectRatio}
            onOpenCanvas={
              openCanvas
                ? () => {
                    setLightboxOpen(false);
                    openCanvas();
                  }
                : undefined
            }
            onClose={() => setLightboxOpen(false)}
          />
        ) : null}
      </>
    );
  }

  // 4. All remaining 12 kinds — Tier A visual preview or Tier B compact preview + CanvasCardLightbox
  const isHtmlCard =
    (resolved.kind === "webpage" || resolved.kind === "presentation") && Boolean(mediaUrl);
  const storyboardThumbs =
    resolved.kind === "storyboard"
      ? (resolved.storyboardShots ?? []).filter((shot) => Boolean(shot.imageUrl)).slice(0, 3)
      : [];
  const chartSvgUrl =
    resolved.kind === "chart" && resolved.chartData?.svgMarkup
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(resolved.chartData.svgMarkup)}`
      : undefined;
  const chartVisualUrl =
    resolved.kind === "chart" ? (chartSvgUrl ?? resolved.thumbnailUrl ?? mediaUrl) : undefined;
  const directThumbUrl =
    (resolved.kind === "text" || resolved.kind === "browser" || resolved.kind === "brief") &&
    resolved.thumbnailUrl &&
    failedMediaUrl !== resolved.thumbnailUrl
      ? resolved.thumbnailUrl
      : undefined;

  let previewStage: ReactNode = null;
  let compact = true;

  if (isHtmlCard && mediaUrl) {
    compact = false;
    previewStage = (
      <StaticHtmlThumb
        cacheKey={`chat:${effectiveAgentId ?? ""}:${cardRef.cardId}:${mediaUrl}@${resolved.cacheVersion ?? "0"}`}
        sourceUrl={mediaUrl}
        cachedThumbnailUrl={resolved.thumbnailUrl}
        isPresentation={resolved.kind === "presentation"}
        className={`block w-full overflow-hidden bg-muted/50 [&_img]:size-full [&_img]:object-cover ${
          resolved.kind === "presentation"
            ? "aspect-[16/9] max-h-[240px] [&_img]:object-center"
            : "aspect-[16/10] max-h-[240px] [&_img]:object-top"
        }`}
        fallback={
          <span className="flex aspect-[16/10] max-h-[200px] w-full flex-col items-center justify-center gap-2 text-muted-foreground">
            <KindIcon className="size-7 opacity-60" aria-hidden="true" />
            <span className="text-caption">{t`Click to preview`}</span>
          </span>
        }
      />
    );
  } else if (storyboardThumbs.length > 0) {
    compact = false;
    previewStage = (
      <span
        className={`grid w-full gap-1.5 bg-muted/35 p-2 ${
          storyboardThumbs.length === 1
            ? "grid-cols-1"
            : storyboardThumbs.length === 2
              ? "grid-cols-2"
              : "grid-cols-3"
        }`}
      >
        {storyboardThumbs.map((shot) => (
          <span
            key={shot.id}
            className="block aspect-video max-h-[160px] overflow-hidden rounded-lg bg-muted ring-1 ring-inset ring-foreground/5"
          >
            <img
              src={shot.imageUrl}
              alt={shot.title ?? accessibleTitle}
              loading="lazy"
              className="size-full object-cover"
            />
          </span>
        ))}
      </span>
    );
  } else if (chartVisualUrl && failedMediaUrl !== chartVisualUrl) {
    compact = false;
    previewStage = (
      <span className="flex aspect-[16/10] max-h-[220px] w-full items-center justify-center bg-white p-4">
        <img
          src={chartVisualUrl}
          alt={accessibleTitle}
          loading="lazy"
          onError={() => setFailedMediaUrl(chartVisualUrl)}
          className="max-h-full max-w-full object-contain"
        />
      </span>
    );
  } else if (directThumbUrl) {
    compact = false;
    previewStage = (
      <span className="flex aspect-[16/10] max-h-[220px] w-full items-center justify-center overflow-hidden bg-muted/40">
        <img
          src={directThumbUrl}
          alt={accessibleTitle}
          loading="lazy"
          onError={() => setFailedMediaUrl(directThumbUrl)}
          className="size-full object-cover object-top"
        />
      </span>
    );
  } else if (
    resolved.kind === "table" &&
    resolved.tableData &&
    resolved.tableData.columns.length > 0
  ) {
    previewStage = (
      <CompactTablePreview columns={resolved.tableData.columns} rows={resolved.tableData.rows} />
    );
  } else if ((resolved.kind === "text" || resolved.kind === "brief") && resolved.rawText) {
    const excerpt = compactSnippet(resolved.rawText, 160);
    if (excerpt) {
      previewStage = (
        <span className="block w-full bg-muted/30 px-3.5 py-3 text-left">
          <span className="line-clamp-3 text-label leading-relaxed text-muted-foreground">
            {excerpt}
          </span>
        </span>
      );
    }
  }

  let cardDownloadHref: string | undefined;
  let cardBlobDownload: (() => void) | undefined;
  if (resolved.kind === "browser") {
    cardDownloadHref = resolved.thumbnailUrl;
  } else if (resolved.kind === "clip") {
    if (mediaUrl && /\.(mp4|webm|mov|m4v)(?:\?|$)/i.test(mediaUrl)) {
      cardDownloadHref = mediaUrl;
    }
  } else if (resolved.kind === "storyboard") {
    if (mediaUrl && /\.(md|markdown|txt)(?:\?|$)/i.test(mediaUrl)) {
      cardDownloadHref = mediaUrl;
    } else if (resolved.storyboardShots?.length) {
      cardBlobDownload = () =>
        triggerBlobDownload(
          downloadFilename,
          buildStoryboardMarkdown(accessibleTitle, resolved.storyboardShots!),
          "text/markdown;charset=utf-8",
        );
    }
  } else if (resolved.kind === "table") {
    if (mediaUrl) {
      cardDownloadHref = mediaUrl;
    } else if (resolved.tableData) {
      const sheet =
        resolved.tableData.sheets?.[resolved.tableData.activeSheetIndex ?? 0] ??
        resolved.tableData.sheets?.[0];
      const cols = sheet?.columns ?? resolved.tableData.columns;
      const rows = sheet?.rows ?? resolved.tableData.rows;
      cardBlobDownload = () =>
        triggerBlobDownload(downloadFilename, buildTableCsv(cols, rows), "text/csv;charset=utf-8");
    }
  } else if (resolved.kind === "chart") {
    if (mediaUrl) {
      cardDownloadHref = mediaUrl;
    } else if (resolved.chartData?.svgMarkup) {
      cardBlobDownload = () =>
        triggerBlobDownload(
          downloadFilename,
          resolved.chartData!.svgMarkup!,
          "image/svg+xml;charset=utf-8",
        );
    }
  } else if (resolved.kind === "design-system") {
    if (mediaUrl) {
      cardDownloadHref = mediaUrl;
    }
  } else if (mediaUrl) {
    cardDownloadHref = mediaUrl;
  } else if ((resolved.kind === "text" || resolved.kind === "brief") && resolved.rawText) {
    cardBlobDownload = () =>
      triggerBlobDownload(downloadFilename, resolved.rawText!, "text/markdown;charset=utf-8");
  }

  const subtitle = resolved.snippet
    ? `${kindLabel} · ${resolved.snippet}`
    : `${kindLabel} · ${t`Click to preview`}`;

  return (
    <>
      <CanvasCardFrame
        kind={resolved.kind}
        compact={compact}
        title={displayTitle}
        accessibleTitle={accessibleTitle}
        subtitle={subtitle}
        icon={kindIconNode}
        previewStage={previewStage}
        onOpenPreview={() => setLightboxOpen(true)}
        downloadHref={cardDownloadHref}
        downloadFilename={downloadFilename}
        onBlobDownload={cardBlobDownload}
        downloadLabel={t`Download ${accessibleTitle}`}
        onOpenCanvas={openCanvas}
      />
      {lightboxOpen ? (
        <CanvasCardLightbox
          preview={resolved}
          displayTitle={displayTitle}
          accessibleTitle={accessibleTitle}
          kindLabel={kindLabel}
          onOpenCanvas={
            openCanvas
              ? () => {
                  setLightboxOpen(false);
                  openCanvas();
                }
              : undefined
          }
          onClose={() => setLightboxOpen(false)}
        />
      ) : null}
    </>
  );
}
