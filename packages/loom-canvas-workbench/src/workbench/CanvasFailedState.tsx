"use client";

import { RefreshCw, Sparkles, X } from "lucide-react";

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
  if (/model.*not\s*found|unsupported\s*model|模型不可用|未找到模型/i.test(cleaned)) {
    return "当前模型暂不可用，请切换后重试";
  }
  if (
    /codex\s*cli|claude\s*cli|退出码|exit\s*code|reading prompt from|spawn\s+|enoent|sigkill|sigterm|command failed|subprocess|stderr|traceback/i.test(
      cleaned,
    )
  ) {
    return "生成服务执行异常，请重试";
  }

  const firstLine = (cleaned.split(/\r?\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  if (!firstLine) return "本次生成未能完成，请重试";
  return firstLine.length > 44 ? `${firstLine.slice(0, 41)}...` : firstLine;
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
        data-kind={kind}
        role="alert"
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <span className="loom-canvas-failed-compact-icon" aria-hidden="true">
          <X size={11} strokeWidth={1.75} />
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
            <RefreshCw size={12} strokeWidth={1.75} aria-hidden="true" />
            <span>重试</span>
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="loom-canvas-failed-wrap" data-kind={kind} role="alert">
      <div className="loom-canvas-failed-stage">
        <span className="loom-canvas-failed-icon" aria-hidden="true">
          <Sparkles size={22} strokeWidth={1.75} />
          <span className="loom-canvas-failed-badge" aria-hidden="true">
            <X size={12} strokeWidth={1.75} />
          </span>
        </span>
        <div className="loom-canvas-failed-copy">
          <strong className="loom-canvas-failed-title">{title}</strong>
          <span className="loom-canvas-failed-reason" title={rawError || undefined}>
            {reason}
          </span>
        </div>
        {onRetry || secondaryAction ? (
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
                <RefreshCw size={14.5} strokeWidth={1.75} aria-hidden="true" />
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
