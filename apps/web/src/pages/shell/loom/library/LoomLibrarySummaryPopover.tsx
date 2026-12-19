import { humanizeUiError, Popover, PopoverContent, PopoverTrigger } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { useState } from "react";

export interface LoomLibrarySummaryPopoverProps {
  readonly autoAnalyzeOnSave: boolean;
  readonly activeCount: number;
  readonly pendingCount: number;
  readonly failedCount: number;
  readonly latestError?: string | undefined;
  readonly onToggleAutoAnalyze: () => Promise<void> | void;
  readonly onAnalyzePending: () => Promise<void> | void;
  readonly onRetryFailed: () => Promise<void> | void;
}

export function LoomLibrarySummaryPopover({
  autoAnalyzeOnSave,
  activeCount,
  pendingCount,
  failedCount,
  latestError,
  onToggleAutoAnalyze,
  onAnalyzePending,
  onRetryFailed,
}: LoomLibrarySummaryPopoverProps) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState<"pending" | "failed" | null>(null);
  const activeAnalysisCount = activeCount;

  const dotClass =
    failedCount > 0
      ? "bg-destructive"
      : autoAnalyzeOnSave
        ? "bg-success"
        : "bg-muted-foreground/35";

  const triggerLabel =
    activeAnalysisCount > 0
      ? t`AI Summarizing (${activeAnalysisCount})`
      : failedCount > 0
        ? t`AI Auto-Summary (${failedCount} failed)`
        : t`AI Auto-Summary`;

  const runAction = async (kind: "pending" | "failed", fn: () => Promise<void> | void) => {
    setSubmitting(kind);
    try {
      await fn();
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        aria-label={triggerLabel}
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-secondary/80 px-3 text-label font-medium text-foreground transition-colors duration-120 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {activeCount > 0 ? (
          <LoaderCircle className="size-3.5 animate-spin text-primary" />
        ) : failedCount > 0 ? (
          <AlertCircle className="size-3.5 text-destructive" />
        ) : (
          <Sparkles className="size-3.5 text-foreground/80" />
        )}
        <span>
          {activeAnalysisCount > 0
            ? t`AI Summarizing (${activeAnalysisCount})`
            : t`AI Auto-Summary`}
        </span>
        <span
          aria-hidden="true"
          className={`size-1.5 rounded-full transition-colors ${dotClass}`}
        />
      </PopoverTrigger>

      <PopoverContent align="end" className="w-72 space-y-3 rounded-2xl p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-body-sm font-medium text-foreground">
              {t`Auto-summarize on upload`}
            </div>
            <p className="mt-0.5 text-caption text-muted-foreground">
              {t`Images, webpages, and slides`}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoAnalyzeOnSave}
            aria-label={t`Auto-summarize on upload`}
            onClick={() => void onToggleAutoAnalyze()}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              autoAnalyzeOnSave ? "bg-primary" : "bg-muted-foreground/30"
            }`}
          >
            <span
              className={`block size-3.5 rounded-full bg-card shadow-xs transition-transform ${
                autoAnalyzeOnSave ? "translate-x-[18px]" : "translate-x-[3px]"
              }`}
            />
          </button>
        </div>

        {activeCount > 0 ? (
          <div className="flex items-center gap-2 rounded-xl bg-muted/60 px-2.5 py-2 text-caption text-foreground">
            <LoaderCircle className="size-3.5 shrink-0 animate-spin text-primary" />
            <span>{t`Summarizing ${activeCount} asset(s)…`}</span>
          </div>
        ) : null}

        {failedCount > 0 ? (
          <div className="space-y-2 rounded-xl border border-destructive/20 bg-destructive/5 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-medium text-destructive">
                {t`${failedCount} summary failed`}
              </span>
              <button
                type="button"
                disabled={submitting !== null || activeCount > 0}
                onClick={() => void runAction("failed", onRetryFailed)}
                className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-caption font-medium text-foreground shadow-2xs ring-1 ring-border/60 transition-colors hover:bg-muted disabled:opacity-50"
              >
                {submitting === "failed" ? (
                  <LoaderCircle className="size-3 animate-spin" />
                ) : (
                  <RotateCcw className="size-3" />
                )}
                <span>{t`Retry failed`}</span>
              </button>
            </div>
            {latestError ? (
              <p className="line-clamp-3 text-caption leading-relaxed text-muted-foreground">
                {humanizeUiError(latestError)}
              </p>
            ) : null}
          </div>
        ) : null}

        {pendingCount > 0 ? (
          <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
            <span className="text-caption text-muted-foreground">
              {t`${pendingCount} visual asset(s) pending`}
            </span>
            <button
              type="button"
              disabled={submitting !== null || activeCount > 0}
              onClick={() => void runAction("pending", onAnalyzePending)}
              className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {submitting === "pending" ? (
                <LoaderCircle className="size-3 animate-spin" />
              ) : (
                <Sparkles className="size-3" />
              )}
              <span>{t`Summarize now`}</span>
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
