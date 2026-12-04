import type { CanvasCardRef } from "@rakazo/chat-ui/web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRightIcon,
  BarChart3Icon,
  ClapperboardIcon,
  DownloadIcon,
  FileTextIcon,
  GlobeIcon,
  ImageIcon,
  ImageOffIcon,
  LayoutGridIcon,
  Music2Icon,
  PenToolIcon,
  PlayIcon,
  PresentationIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Table2Icon,
  VideoIcon,
  VideoOffIcon,
  XIcon,
  ZoomInIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { encodeLoomAgentFileUrl, loomProjectsApi } from "../../lib/loom/loom-api-client";
import {
  useLoomCanvasContext,
  useRestoreCanvasCard,
  useRetryCanvasCard,
} from "../../lib/loom/loom-canvas-navigation";

export type ResolvedCanvasCardKind =
  | "image"
  | "video"
  | "webpage"
  | "presentation"
  | "storyboard"
  | "sketch"
  | "text"
  | "table"
  | "chart"
  | "audio"
  | "other";

export type ResolvedCanvasCardStatus = "generating" | "ready" | "failed";

export interface ResolvedCanvasCardPreview {
  readonly cardId: string;
  readonly kind: ResolvedCanvasCardKind;
  readonly status: ResolvedCanvasCardStatus;
  readonly title: string;
  readonly mediaUrl?: string | undefined;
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
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

function mapBasicNodeKind(
  rawKind: string | undefined,
  rawFormat: string | undefined,
): ResolvedCanvasCardKind {
  const kind = rawKind?.toLowerCase() ?? "";
  const format = rawFormat?.toLowerCase() ?? "";
  if (kind === "video") return "video";
  if (kind === "image") return "image";
  if (kind === "presentation" || (kind === "page" && format === "presentation")) {
    return "presentation";
  }
  if (kind === "webpage" || kind === "page") return "webpage";
  if (kind === "storyboard") return "storyboard";
  if (kind === "sketch" || kind === "reasoning") return "sketch";
  if (kind === "table") return "table";
  if (kind === "chart") return "chart";
  if (kind === "audio") return "audio";
  if (kind === "text" || kind === "document" || kind === "note" || kind === "markdown") {
    return "text";
  }
  return "other";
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
  if (!raw) return "本次生成未能完成，可在画布重试";
  if (/超时|timeout|timed out|退出码\s*null|sigterm|killed/i.test(raw)) {
    return "生成超时中断，可在画布重试";
  }
  if (/429|rate\s*limit|限流|quota|额度/i.test(raw)) {
    return "请求受限或额度不足，请稍后重试";
  }
  if (/401|403|unauthorized|unauth|登录|凭证|api\s*key/i.test(raw)) {
    return "模型渠道未登录或凭证失效";
  }
  const stripped = raw
    .replace(/^.*?(?:退出码\s*\S+\s*[:：]\s*|error\s*[:：]\s*)/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return "本次生成未能完成，可在画布重试";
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
      nonEmptyString(matchedBasic.format),
    );
    const videoTask = asRecord(matchedBasic.videoTask);
    const videoTaskStatus = nonEmptyString(videoTask?.status);
    const rawStatus = nonEmptyString(matchedBasic.status);
    const status: ResolvedCanvasCardStatus =
      rawStatus === "generating" || videoTaskStatus === "running"
        ? "generating"
        : rawStatus === "failed" || videoTaskStatus === "failed"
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
          matchedBasic.path);

    const taskProgress = Array.isArray(videoTask?.progress)
      ? nonEmptyString(videoTask.progress[0])
      : undefined;

    let snippet: string | undefined;
    if (kind === "storyboard" && Array.isArray(matchedBasic.storyboardShots)) {
      snippet = `${matchedBasic.storyboardShots.length} 个镜头`;
    } else if (kind === "table") {
      const tableData = asRecord(matchedBasic.tableData);
      const cols = Array.isArray(tableData?.columns) ? tableData.columns.length : 0;
      const rows = Array.isArray(tableData?.rows) ? tableData.rows.length : 0;
      snippet = cols > 0 ? `${rows} 行 · ${cols} 列` : "数据表格";
    } else if (kind === "chart") {
      snippet = "数据图表";
    } else if (kind === "audio") {
      snippet = "音频播放";
    } else if (
      kind === "text" &&
      (nonEmptyString(matchedBasic.sourceMime)?.toLowerCase() === "application/pdf" ||
        /\.pdf$/i.test(nonEmptyString(matchedBasic.projectFilePath) ?? ""))
    ) {
      snippet = "PDF 文档";
    } else if (kind === "text" || kind === "webpage" || kind === "presentation") {
      snippet = compactSnippet(
        nonEmptyString(matchedBasic.text) ?? nonEmptyString(matchedBasic.content),
        48,
      );
    }

    return {
      cardId,
      kind,
      status,
      title: nonEmptyString(matchedBasic.title) ?? nonEmptyString(matchedBasic.name) ?? "",
      mediaUrl: resolveMediaUrl(agentId, rawMediaCandidate),
      aspectRatio:
        nonEmptyString(matchedBasic.videoAspect) ?? nonEmptyString(matchedBasic.aspectRatio),
      statusText: nonEmptyString(matchedBasic.statusText) ?? taskProgress,
      error: nonEmptyString(matchedBasic.error) ?? nonEmptyString(videoTask?.error),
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

function kindMeta(kind: ResolvedCanvasCardKind): {
  label: string;
  Icon: typeof LayoutGridIcon;
} {
  switch (kind) {
    case "image":
      return { label: "图片", Icon: ImageIcon };
    case "video":
      return { label: "视频", Icon: VideoIcon };
    case "webpage":
      return { label: "网页", Icon: GlobeIcon };
    case "presentation":
      return { label: "演示文稿", Icon: PresentationIcon };
    case "storyboard":
      return { label: "分镜脚本", Icon: ClapperboardIcon };
    case "sketch":
      return { label: "思考白板", Icon: PenToolIcon };
    case "text":
      return { label: "文档", Icon: FileTextIcon };
    case "table":
      return { label: "表格", Icon: Table2Icon };
    case "chart":
      return { label: "图表", Icon: BarChart3Icon };
    case "audio":
      return { label: "音频", Icon: Music2Icon };
    default:
      return { label: "画布卡片", Icon: LayoutGridIcon };
  }
}

function resolveDownloadFilename(title: string, mediaUrl: string, kind: "image" | "video"): string {
  const safeBase =
    title.replace(/[\\/:*?"<>|]+/g, "").trim() || (kind === "video" ? "video" : "image");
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
  if (typeof document === "undefined") return null;
  const downloadFilename = resolveDownloadFilename(accessibleTitle, mediaUrl, kind);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={accessibleTitle}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-neutral-950/90 p-6 backdrop-blur-md"
    >
      <button
        type="button"
        aria-label="关闭预览"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div className="pointer-events-none relative z-1 flex w-full items-center justify-between text-neutral-400">
        <span className="text-[12px] font-medium">
          {kind === "video" ? "视频预览" : "大图预览"}
        </span>
        <span className="font-mono text-[12px]">ESC 关闭</span>
      </div>

      <div className="pointer-events-none relative z-1 my-auto flex items-center justify-center">
        {kind === "video" ? (
          <>
            {/* biome-ignore lint/a11y/useMediaCaption: AI-generated video previews do not have subtitle tracks */}
            <video
              src={mediaUrl}
              controls
              autoPlay
              playsInline
              className="pointer-events-auto max-h-[72vh] max-w-[88vw] rounded-2xl object-contain shadow-2xl"
            />
          </>
        ) : (
          <img
            src={mediaUrl}
            alt={accessibleTitle}
            className="pointer-events-auto max-h-[72vh] max-w-[88vw] rounded-2xl object-contain shadow-2xl"
          />
        )}
      </div>

      <div className="relative z-1 inline-flex items-center gap-3 rounded-full border border-white/10 bg-neutral-900/85 px-4 py-2 text-neutral-100 shadow-2xl backdrop-blur-md">
        <div className="flex items-center gap-2 pl-1">
          <span className="max-w-[220px] truncate text-[14px] font-semibold text-neutral-100">
            {displayTitle}
          </span>
          {aspectRatio ? (
            <span className="font-mono text-[12px] text-neutral-400">{aspectRatio}</span>
          ) : null}
        </div>
        <span aria-hidden="true" className="h-4 w-px bg-white/15" />
        {onOpenCanvas ? (
          <button
            type="button"
            onClick={onOpenCanvas}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[12px] font-medium text-neutral-100 transition-colors hover:bg-white/15"
          >
            <span>画布查看</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
        <a
          href={mediaUrl}
          download={downloadFilename}
          aria-label={kind === "video" ? "下载视频" : "下载图片"}
          className="inline-flex size-8 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-white/10 hover:text-neutral-100"
        >
          <DownloadIcon className="size-4" aria-hidden="true" />
        </a>
        <button
          type="button"
          onClick={onClose}
          aria-label={kind === "video" ? "关闭视频预览" : "关闭大图预览"}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-white/10 hover:text-neutral-100"
        >
          <XIcon className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Compact horizontal inline preview card rendered in chat messages for `[title](canvas:<projectId>/<cardId>)`.
 * Uses phrasing-valid markup (`<span>` / `<button>` / `<img>` / `<video>`) so it safely mounts inside markdown `<p>` blocks.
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
    const handleRefreshNow = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string; nodeIds?: string[] }>).detail;
      const matchesProject =
        !detail?.projectId || !effectiveProjectId || detail.projectId === effectiveProjectId;
      const matchesNode =
        !Array.isArray(detail?.nodeIds) || detail.nodeIds.includes(cardRef.cardId);
      if (matchesProject || matchesNode) {
        void queryClient.invalidateQueries({
          queryKey: ["loom-canvas-state", effectiveAgentId],
        });
      }
    };
    window.addEventListener("loom:canvas-refresh-now", handleRefreshNow);
    return () => window.removeEventListener("loom:canvas-refresh-now", handleRefreshNow);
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
          className="flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-dashed border-border/75 bg-card/65 p-2 opacity-80"
        >
          <span
            aria-hidden="true"
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground/70"
          >
            <LayoutGridIcon className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
              {label}
            </span>
            <span className="truncate text-[12px] leading-[18px] text-muted-foreground">
              已从画布删除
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
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-background px-3 py-1.5 text-[12px] leading-4 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <RotateCcwIcon className="size-3.5" aria-hidden="true" />
              <span>{restoring ? "恢复中…" : "恢复到画布"}</span>
            </button>
          ) : null}
        </span>
      );
    }
    return fallbackChip;
  }

  const displayTitle = resolved.title || label;
  const accessibleTitle =
    resolved.title || (typeof label === "string" ? label : kindMeta(resolved.kind).label);
  const { label: kindLabel, Icon: KindIcon } = kindMeta(resolved.kind);

  if (resolved.status === "generating") {
    const subtitle = [kindLabel, resolved.aspectRatio, resolved.statusText || "正在生成…"]
      .filter(Boolean)
      .join(" · ");
    return (
      <span
        data-testid="loom-canvas-inline-card"
        data-card-status="generating"
        data-card-kind={resolved.kind}
        className="flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/75 bg-card/90 p-2"
      >
        <span
          aria-hidden="true"
          className="loom-mist-shimmer relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted"
        >
          <span className="loom-pulse-soft size-6 rounded-full bg-gradient-to-tr from-violet-300/75 to-orange-200/75 blur-[3px]" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
            {displayTitle}
          </span>
          <span className="truncate text-[12px] leading-[18px] text-muted-foreground">
            {subtitle}
          </span>
        </span>
        <button
          type="button"
          onClick={() => openCanvasCard?.(cardRef)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-card px-3 py-1.5 text-[12px] leading-4 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <span>画布</span>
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
        className="flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/75 bg-card/90 p-2"
      >
        <span
          aria-hidden="true"
          className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground/70"
        >
          <FailedIcon className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
            {displayTitle}
          </span>
          <span className="truncate text-[12px] leading-[18px] text-muted-foreground">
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
                  title:
                    resolved.title || (typeof label === "string" ? label : undefined),
                  kind: resolved.kind,
                }),
              ).finally(() => setRetrying(false));
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-[12px] leading-4 font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            <RefreshCwIcon className="size-3.5" aria-hidden="true" />
            <span>{retrying ? "提交中…" : "重新生成"}</span>
          </button>
          {openCanvasCard ? (
            <button
              type="button"
              onClick={() => openCanvasCard(cardRef)}
              aria-label="在画布查看"
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-border/60 bg-card px-2.5 py-1.5 text-[12px] leading-4 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <span>画布</span>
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
    const subtitle = [kindLabel, resolved.aspectRatio, "点击查看大图"].filter(Boolean).join(" · ");
    return (
      <>
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="ready"
          data-card-kind="image"
          className="group flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 shadow-xs transition-all hover:border-border hover:shadow-md"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={`预览 ${accessibleTitle}`}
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
              <span className="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
                {displayTitle}
              </span>
              <span className="truncate text-[12px] leading-[18px] text-muted-foreground">
                {subtitle}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => openCanvasCard?.(cardRef)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-[12px] leading-4 font-medium text-foreground transition-colors hover:bg-muted"
          >
            <span>画布</span>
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
    const subtitle = [kindLabel, resolved.aspectRatio, "点击预览"].filter(Boolean).join(" · ");
    return (
      <>
        <span
          data-testid="loom-canvas-inline-card"
          data-card-status="ready"
          data-card-kind="video"
          className="group flex w-full max-w-[360px] items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 shadow-xs transition-all hover:border-border hover:shadow-md"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={`预览 ${accessibleTitle}`}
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
              <span className="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
                {displayTitle}
              </span>
              <span className="truncate text-[12px] leading-[18px] text-muted-foreground">
                {subtitle}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => openCanvasCard?.(cardRef)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-[12px] leading-4 font-medium text-foreground transition-colors hover:bg-muted"
          >
            <span>画布</span>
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

  return (
    <button
      type="button"
      data-testid="loom-canvas-inline-card"
      data-card-status="ready"
      data-card-kind={resolved.kind}
      onClick={() => openCanvasCard?.(cardRef)}
      className="flex w-full max-w-[360px] cursor-pointer items-center gap-3 rounded-2xl border border-border/80 bg-card p-2 text-left shadow-xs transition-all hover:border-border hover:shadow-md"
    >
      <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-muted/80 text-foreground/80">
        <KindIcon className="size-5" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
          {displayTitle}
        </span>
        <span className="truncate text-[12px] leading-[18px] text-muted-foreground">
          {resolved.snippet ? `${kindLabel} · ${resolved.snippet}` : kindLabel}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/50 bg-muted/65 px-3 py-1.5 text-[12px] leading-4 font-medium text-foreground">
        <span>画布</span>
        <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
      </span>
    </button>
  );
}
