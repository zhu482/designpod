"use client";

import {
  Clapperboard,
  FilePenLine,
  FileText,
  Globe,
  ImageOff,
  Presentation,
  RefreshCw,
  VideoOff,
} from "lucide-react";

export type CanvasFailedKind =
  | "image"
  | "video"
  | "storyboard"
  | "text"
  | "page"
  | "presentation"
  | "sketch"
  | "generic";

/**
 * Turns raw technical or gateway errors into calm, human-readable Chinese guidance
 * suitable for canvas cards without noisy error chrome.
 */
export function humanizeCanvasFailureReason(raw?: string | null): string {
  const cleaned = (raw ?? "").trim().replace(/^Error:\s*/i, "");
  if (!cleaned) return "本次生成未能完成，请重试";

  if (
    /502|503|504|bad gateway|econnreset|econnrefused|failed to fetch|networkerror|load failed|服务连接暂时中断/i.test(
      cleaned,
    )
  ) {
    return "服务连接暂时中断，请重试";
  }
  if (/timeout|timed out|超时|aborted|abort/i.test(cleaned)) {
    return "服务响应超时，本次未扣除额度";
  }
  if (/429|rate limit|too many requests|quota|频率|额度/i.test(cleaned)) {
    return "请求频率受限，请稍后再试";
  }
  if (/401|403|unauthorized|api key|未登录|未配置|连接可用/i.test(cleaned)) {
    return "模型通道未就绪，请检查设置";
  }

  const firstLine = (cleaned.split(/\r?\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  if (!firstLine) return "本次生成未能完成，请重试";
  return firstLine.length > 44 ? `${firstLine.slice(0, 41)}...` : firstLine;
}

function renderFailedKindIcon(kind: CanvasFailedKind, size: number) {
  const props = { size, strokeWidth: 1.75, "aria-hidden": true as const };
  switch (kind) {
    case "image":
      return <ImageOff {...props} />;
    case "video":
      return <VideoOff {...props} />;
    case "storyboard":
      return <Clapperboard {...props} />;
    case "page":
      return <Globe {...props} />;
    case "presentation":
      return <Presentation {...props} />;
    case "sketch":
      return <FilePenLine {...props} />;
    default:
      return <FileText {...props} />;
  }
}

export function CanvasFailedState({
  kind,
  title = "生成未能完成",
  error,
  onRetry,
  retryLabel = "重新生成",
  retryDisabled = false,
  secondaryAction,
  compact = false,
}: {
  kind: CanvasFailedKind;
  title?: string;
  error?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  retryDisabled?: boolean;
  secondaryAction?: { label: string; onClick: () => void };
  compact?: boolean;
}) {
  const rawError = error?.trim() || "";
  const reason = humanizeCanvasFailureReason(rawError);

  if (compact) {
    return (
      <div
        className="loom-canvas-failed-compact nodrag nopan"
        role="alert"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <span className="loom-canvas-failed-compact-icon" aria-hidden="true">
          {renderFailedKindIcon(kind, 14)}
        </span>
        <span className="loom-canvas-failed-compact-text" title={rawError || undefined}>
          {reason}
        </span>
        {secondaryAction ? (
          <button
            type="button"
            className="loom-canvas-failed-compact-retry"
            onClick={(event) => {
              event.stopPropagation();
              secondaryAction.onClick();
            }}
          >
            <span>{secondaryAction.label}</span>
          </button>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            className="loom-canvas-failed-compact-retry"
            disabled={retryDisabled}
            onClick={(event) => {
              event.stopPropagation();
              onRetry();
            }}
          >
            <RefreshCw size={12} strokeWidth={2} aria-hidden="true" />
            <span>重试</span>
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="loom-canvas-failed-wrap" role="alert">
      <div className="loom-canvas-failed-stage">
        <div className="loom-canvas-failed-glow-lavender" aria-hidden="true" />
        <div className="loom-canvas-failed-glow-apricot" aria-hidden="true" />
        <span className="loom-canvas-failed-icon" aria-hidden="true">
          {renderFailedKindIcon(kind, 18)}
        </span>
        <div className="loom-canvas-failed-copy">
          <strong className="loom-canvas-failed-title">{title}</strong>
          <span className="loom-canvas-failed-reason" title={rawError || undefined}>
            {reason}
          </span>
        </div>
        {(onRetry || secondaryAction) ? (
          <div className="nodrag nopan flex flex-wrap items-center justify-center gap-2">
            {onRetry ? (
              <button
                type="button"
                className="loom-canvas-failed-retry nodrag nopan"
                disabled={retryDisabled}
                onPointerDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onRetry();
                }}
              >
                <RefreshCw size={13.5} strokeWidth={2} aria-hidden="true" />
                <span>{retryLabel}</span>
              </button>
            ) : null}
            {secondaryAction ? (
              <button
                type="button"
                className="loom-canvas-failed-retry nodrag nopan"
                onPointerDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  secondaryAction.onClick();
                }}
              >
                <span>{secondaryAction.label}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
