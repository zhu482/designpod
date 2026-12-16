"use client";

import { RefreshCw, Sparkles, X } from "lucide-react";
import { resolveCanvasLocale } from "../locales/node-catalog";
import { getCanvasActiveLocale, useCanvasLocale } from "../platform/canvas-locale";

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
export function humanizeCanvasFailureReason(raw?: string | null, locale?: string | null): string {
  const isZh = resolveCanvasLocale(locale ?? getCanvasActiveLocale()) === "zh-CN";
  const cleaned = (raw ?? "").trim().replace(/^Error:\s*/i, "");
  if (!cleaned)
    return isZh ? "本次生成未能完成，请重试" : "Generation could not complete. Please try again.";

  if (
    /502|503|504|bad gateway|econnreset|econnrefused|failed to fetch|networkerror|load failed|服务连接暂时中断/i.test(
      cleaned,
    )
  ) {
    return isZh ? "服务连接暂时中断，请重试" : "Service connection interrupted. Please try again.";
  }
  if (/后台生成已中断|background generation interrupted/i.test(cleaned)) {
    return isZh
      ? "后台生成意外中断，请重试"
      : "Background generation was interrupted. Please try again.";
  }
  if (/timeout|timed out|超时|aborted|abort/i.test(cleaned)) {
    return isZh ? "服务响应超时，本次未扣除额度" : "Request timed out. No credits were deducted.";
  }
  if (/429|rate limit|too many requests|quota|频率|额度/i.test(cleaned)) {
    return isZh ? "请求频率受限，请稍后再试" : "Rate limit reached. Please try again later.";
  }
  if (/401|403|unauthorized|api key|未登录|未配置|连接可用/i.test(cleaned)) {
    return isZh ? "模型通道未就绪，请检查设置" : "Model provider is not ready. Check Settings.";
  }
  if (/model.*not\s*found|unsupported\s*model|模型不可用|未找到模型/i.test(cleaned)) {
    return isZh
      ? "当前模型暂不可用，请切换后重试"
      : "Selected model is unavailable. Switch models and retry.";
  }
  if (
    /codex\s*cli|claude\s*cli|退出码|exit\s*code|reading prompt from|spawn\s+|enoent|sigkill|sigterm|command failed|subprocess|stderr|traceback/i.test(
      cleaned,
    )
  ) {
    return isZh
      ? "生成服务执行异常，请重试"
      : "Generation service failed unexpectedly. Please try again.";
  }

  const firstLine = (cleaned.split(/\r?\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  if (!firstLine)
    return isZh ? "本次生成未能完成，请重试" : "Generation could not complete. Please try again.";
  return firstLine.length > 44 ? `${firstLine.slice(0, 41)}...` : firstLine;
}

export function CanvasFailedState({
  kind,
  title,
  error,
  onRetry,
  retryLabel,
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
  const isZh = resolveCanvasLocale(useCanvasLocale()) === "zh-CN";
  const resolvedTitle = title ?? (isZh ? "生成未能完成" : "Generation failed");
  const resolvedRetryLabel = retryLabel ?? (isZh ? "重新生成" : "Regenerate");
  const rawError = error?.trim() || "";
  const reason = humanizeCanvasFailureReason(rawError, isZh ? "zh-CN" : "en");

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
            <span>{isZh ? "重试" : "Retry"}</span>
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
          <strong className="loom-canvas-failed-title">{resolvedTitle}</strong>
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
                <span>{resolvedRetryLabel}</span>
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
