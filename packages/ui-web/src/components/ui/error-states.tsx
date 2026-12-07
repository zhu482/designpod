import {
  TriangleAlert,
  Check,
  CircleAlert,
  Copy,
  RefreshCw,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import * as React from "react";
import { writeClipboard } from "../../copy-text.js";
import { cn } from "../../lib/utils.js";
import { Button } from "./button.js";
import { toast } from "./sonner.js";

function extractRawErrorMessage(raw: unknown): string {
  if (raw instanceof Error) return raw.message;
  if (typeof raw === "string") return raw;
  if (
    raw &&
    typeof raw === "object" &&
    "message" in raw &&
    typeof (raw as { message?: unknown }).message === "string"
  ) {
    return (raw as { message: string }).message;
  }
  return "";
}

function isUiWebZh(): boolean {
  if (typeof document === "undefined") return false;
  return (document.documentElement.lang || "").trim().toLowerCase().startsWith("zh");
}

function uiWebText(zh: string, en: string): string {
  return isUiWebZh() ? zh : en;
}

/**
 * Turns raw technical or gateway errors into calm, human-readable copy
 * so L1-L4 error UIs never expose noisy stack traces or HTTP codes directly.
 */
export function humanizeUiError(raw: unknown, fallback?: string): string {
  const resolvedFallback = fallback ?? uiWebText("操作未能完成，请重试", "Could not complete this action. Please try again.");
  const cleaned = extractRawErrorMessage(raw).trim().replace(/^Error:\s*/i, "");
  if (!cleaned) return resolvedFallback;

  if (
    /502|503|504|bad gateway|econnreset|econnrefused|failed to fetch|networkerror|load failed|服务连接暂时中断/i.test(
      cleaned,
    )
  ) {
    return uiWebText("服务连接暂时中断，请重试", "Connection interrupted. Please try again.");
  }
  if (/timeout|timed out|超时|aborted|abort/i.test(cleaned)) {
    return uiWebText("服务响应超时，请稍后重试", "Request timed out. Please try again shortly.");
  }
  if (/429|rate limit|too many requests|quota|频率|额度/i.test(cleaned)) {
    return uiWebText("请求频率受限或额度不足，请稍后再试", "Rate limit or quota reached. Please try again later.");
  }
  if (/401|403|unauthorized|api key|未登录|未配置|连接可用/i.test(cleaned)) {
    return uiWebText("凭证未就绪或已失效，请检查设置", "Credentials missing or expired. Check Settings.");
  }

  const firstLine = (cleaned.split(/\r?\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  if (!firstLine) return resolvedFallback;
  return firstLine.length > 64 ? `${firstLine.slice(0, 61)}...` : firstLine;
}

/** L1: Global top-center transient error notification. */
export function notifyErrorToast(raw: unknown, fallback?: string): void {
  toast.error(humanizeUiError(raw, fallback));
}

function CopyDetailsButton({ rawError, label }: { rawError: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  const resolvedLabel = label ?? uiWebText("复制诊断信息", "Copy details");

  const handleCopy = () => {
    void writeClipboard(rawError).then((ok) => {
      if (ok) {
        setCopied(true);
        toast.success(uiWebText("已复制诊断信息", "Diagnostic details copied"));
        window.setTimeout(() => setCopied(false), 1800);
      } else {
        toast.error(uiWebText("复制失败，请手动重试", "Copy failed. Please try again."));
      }
    });
  };

  return (
    <button
      type="button"
      data-testid="copy-error-details"
      onClick={handleCopy}
      className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {copied ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
      <span>{copied ? uiWebText("已复制", "Copied") : resolvedLabel}</span>
    </button>
  );
}

/** L2: Calm single-line field/form validation error directly beside a control. Never uses red boxes. */
export function InlineFieldError({
  message,
  action,
  id,
  className,
}: {
  message?: ReactNode;
  action?: ReactNode;
  id?: string;
  className?: string;
}) {
  if (!message) return null;
  return (
    <div
      id={id}
      role="alert"
      data-error-tier="L2"
      className={cn(
        "flex flex-wrap items-start gap-1.5 text-[12.5px] leading-5 text-destructive/90",
        className,
      )}
    >
      <CircleAlert
        className="mt-[3px] size-3.5 shrink-0 text-destructive/80"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{message}</span>
      {action ? <span className="inline-flex items-center gap-2">{action}</span> : null}
    </div>
  );
}

export interface FailureStateAction {
  label: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}

/**
 * L3: Unified calm Ethereal Mist & Obsidian container failure state.
 * Replaces hand-rolled red boxes, raw stack bars, and fragmented list/card/composer errors.
 */
export const FailureStateCard = React.forwardRef<
  HTMLDivElement,
  {
    title?: ReactNode;
    reason?: ReactNode;
    error?: unknown;
    rawError?: string;
    tone?: "error" | "warning";
    variant?: "card" | "bar";
    icon?: ReactNode;
    primaryAction?: FailureStateAction | undefined;
    secondaryAction?: FailureStateAction | undefined;
    onDismiss?: (() => void) | undefined;
    dismissLabel?: string;
    children?: ReactNode;
    className?: string;
    testId?: string;
  }
>(function FailureStateCard(
  {
    title,
    reason,
    error,
    rawError,
    tone = "error",
    variant = "card",
    icon,
    primaryAction,
    secondaryAction,
    onDismiss,
    dismissLabel,
    children,
    className,
    testId,
  },
  ref,
) {
  const resolvedDismissLabel = dismissLabel ?? uiWebText("关闭提示", "Dismiss");
  const resolvedReason =
    reason ?? (error !== undefined && error !== null ? humanizeUiError(error) : undefined);
  const resolvedRaw =
    rawError?.trim() ||
    (error !== undefined && error !== null ? extractRawErrorMessage(error).trim() : "");

  const IconNode =
    icon ??
    (tone === "warning" ? (
      <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" strokeWidth={1.75} />
    ) : (
      <CircleAlert className="size-4 text-muted-foreground" strokeWidth={1.75} />
    ));

  if (variant === "bar") {
    return (
      <div
        ref={ref}
        role="alert"
        data-error-tier="L3"
        data-error-tone={tone}
        data-testid={testId}
        className={cn(
          "flex flex-wrap items-center gap-2.5 rounded-2xl border border-border/80 bg-card/95 px-3.5 py-2.5 text-[13px] text-foreground shadow-[0_6px_20px_rgba(20,21,24,0.06)] backdrop-blur-md",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full",
            tone === "warning" ? "bg-amber-500/12" : "bg-muted",
          )}
        >
          {IconNode}
        </span>

        <div className="min-w-0 flex-1 text-[13px] leading-5 text-foreground">
          {title ? <span className="mr-1.5 font-medium">{title}</span> : null}
          {resolvedReason ? (
            <span className="text-muted-foreground">{resolvedReason}</span>
          ) : null}
          {children}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {primaryAction ? (
            <button
              type="button"
              data-testid={primaryAction.testId}
              disabled={primaryAction.disabled}
              onClick={primaryAction.onClick}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-45"
            >
              {primaryAction.label}
            </button>
          ) : null}
          {secondaryAction ? (
            <button
              type="button"
              data-testid={secondaryAction.testId}
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-border/80 bg-background px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45"
            >
              {secondaryAction.label}
            </button>
          ) : null}
          {resolvedRaw ? <CopyDetailsButton rawError={resolvedRaw} label={uiWebText("复制详情", "Copy details")} /> : null}
          {onDismiss ? (
            <button
              type="button"
              aria-label={resolvedDismissLabel}
              data-testid={testId ? `${testId}-dismiss` : undefined}
              onClick={onDismiss}
              className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      role="alert"
      data-error-tier="L3"
      data-error-tone={tone}
      data-testid={testId}
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-muted/40 px-6 py-7 text-center dark:bg-[#22242a]/80",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-10 place-items-center rounded-full border border-border/70 bg-card text-muted-foreground shadow-xs"
      >
        {IconNode}
      </span>
      <div className="mt-3 max-w-md space-y-1">
        {title ? (
          <div className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
            {title}
          </div>
        ) : null}
        {resolvedReason ? (
          <p className="text-[12.5px] leading-5 text-muted-foreground">{resolvedReason}</p>
        ) : null}
        {children}
      </div>
      {primaryAction || secondaryAction || resolvedRaw ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {primaryAction ? (
            <Button
              type="button"
              size="sm"
              data-testid={primaryAction.testId}
              disabled={primaryAction.disabled}
              onClick={primaryAction.onClick}
              className="h-8 rounded-full px-4 text-[12px]"
            >
              {primaryAction.label}
            </Button>
          ) : null}
          {secondaryAction ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid={secondaryAction.testId}
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
              className="h-8 rounded-full px-4 text-[12px]"
            >
              {secondaryAction.label}
            </Button>
          ) : null}
          {resolvedRaw ? <CopyDetailsButton rawError={resolvedRaw} label={uiWebText("复制详情", "Copy details")} /> : null}
        </div>
      ) : null}
    </div>
  );
});

/** L4: Full-page or module crash recovery surface. */
export function PageCrashFallback({
  title,
  description,
  error,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
  className,
  testId,
}: {
  title?: ReactNode;
  description?: ReactNode;
  error?: unknown;
  primaryLabel?: ReactNode;
  onPrimary?: () => void;
  secondaryLabel?: ReactNode;
  onSecondary?: () => void;
  className?: string;
  testId?: string;
}) {
  const resolvedTitle = title ?? uiWebText("页面遇到了一点小状况", "Something went wrong");
  const resolvedDescription =
    description ?? uiWebText("请重新加载，你的已有内容不会丢失。", "Please reload the page. Your work is safe.");
  const resolvedPrimaryLabel = primaryLabel ?? uiWebText("重新加载", "Reload");
  const rawError = extractRawErrorMessage(error).trim();
  const handlePrimary = onPrimary ?? (() => window.location.reload());

  return (
    <div
      role="alert"
      data-error-tier="L4"
      data-testid={testId}
      className={cn(
        "grid h-full min-h-[240px] w-full flex-1 place-items-center bg-transparent px-6 py-8 text-center",
        className,
      )}
    >
      <div className="flex w-full max-w-sm flex-col items-center rounded-3xl border border-border/80 bg-card/95 p-7 shadow-[0_12px_40px_rgba(20,21,24,0.08)]">
        <span
          aria-hidden="true"
          className="grid size-11 place-items-center rounded-full border border-border/70 bg-muted/60 text-muted-foreground"
        >
          <CircleAlert className="size-5" strokeWidth={1.75} />
        </span>
        <h2 className="mt-3.5 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
          {resolvedTitle}
        </h2>
        <p className="mt-1.5 text-[13px] leading-5 text-muted-foreground">{resolvedDescription}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={handlePrimary}
            className="h-8 gap-1.5 rounded-full px-4 text-[12.5px]"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>{resolvedPrimaryLabel}</span>
          </Button>
          {secondaryLabel && onSecondary ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onSecondary}
              className="h-8 rounded-full px-4 text-[12.5px]"
            >
              {secondaryLabel}
            </Button>
          ) : null}
        </div>
        {rawError ? (
          <div className="mt-3">
            <CopyDetailsButton rawError={rawError} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
