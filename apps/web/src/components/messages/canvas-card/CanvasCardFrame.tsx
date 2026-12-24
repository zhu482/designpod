import { useLingui } from "@lingui/react/macro";
import {
  ArrowUpRight as ArrowUpRightIcon,
  Download as DownloadIcon,
  ZoomIn as ZoomInIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export interface CanvasCardFooterActionProps {
  readonly downloadHref?: string | undefined;
  readonly downloadFilename?: string | undefined;
  readonly onBlobDownload?: (() => void) | undefined;
  readonly downloadLabel: string;
  readonly onOpenCanvas?: (() => void) | undefined;
}

/**
 * Shared phrasing-valid card frame for Loom inline previews inside chat markdown.
 * Uses only `<span>`, `<button>`, `<a>` so it mounts cleanly even inside markdown `<p>` blocks.
 */
export function CanvasCardFrame({
  kind,
  status = "ready",
  title,
  accessibleTitle,
  subtitle,
  icon,
  previewStage,
  stageAriaLabel,
  stageBadge,
  hoverHint,
  onOpenPreview,
  downloadHref,
  downloadFilename,
  onBlobDownload,
  downloadLabel,
  onOpenCanvas,
  compact = false,
}: {
  readonly kind: string;
  readonly status?: "ready" | "generating" | "failed" | "deleted";
  readonly title: ReactNode;
  readonly accessibleTitle: string;
  readonly subtitle: string;
  readonly icon: ReactNode;
  readonly previewStage?: ReactNode | undefined;
  readonly stageAriaLabel?: string | undefined;
  readonly stageBadge?: string | undefined;
  readonly hoverHint?: string | undefined;
  readonly onOpenPreview: () => void;
  readonly downloadHref?: string | undefined;
  readonly downloadFilename?: string | undefined;
  readonly onBlobDownload?: (() => void) | undefined;
  readonly downloadLabel: string;
  readonly onOpenCanvas?: (() => void) | undefined;
  readonly compact?: boolean | undefined;
}) {
  const { t } = useLingui();
  const previewLabel = stageAriaLabel ?? t`Preview ${accessibleTitle}`;

  return (
    <span
      data-testid="loom-canvas-inline-card"
      data-card-status={status}
      data-card-kind={kind}
      className={`group my-2.5 block w-full overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs transition-all hover:border-border hover:shadow-md ${
        compact ? "max-w-[430px]" : "max-w-[460px]"
      }`}
    >
      {previewStage ? (
        <button
          type="button"
          onClick={onOpenPreview}
          aria-label={previewLabel}
          className="relative block w-full cursor-zoom-in overflow-hidden bg-muted/35 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {previewStage}
          {stageBadge ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-full bg-black/65 px-2 py-0.5 font-mono text-caption text-white/95 tabular-nums backdrop-blur-sm"
            >
              {stageBadge}
            </span>
          ) : null}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 right-2.5 inline-flex h-7 items-center gap-1 rounded-full bg-black/70 px-2.5 text-caption font-medium text-white opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
          >
            <ZoomInIcon className="size-3.5" aria-hidden="true" />
            <span>{hoverHint ?? t`Preview`}</span>
          </span>
        </button>
      ) : null}

      <span
        className={`flex items-center justify-between gap-2.5 px-3 py-2.5 ${
          previewStage ? "border-t border-border/60" : ""
        }`}
      >
        <button
          type="button"
          onClick={onOpenPreview}
          aria-label={previewStage ? undefined : previewLabel}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left focus-visible:outline-none"
        >
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/80 text-foreground/85"
          >
            {icon}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-body leading-5 font-semibold tracking-tight text-foreground">
              {title}
            </span>
            <span className="truncate text-label leading-4 text-muted-foreground">{subtitle}</span>
          </span>
        </button>

        <span className="flex shrink-0 items-center gap-1.5">
          {downloadHref ? (
            <a
              href={downloadHref}
              download={downloadFilename ?? accessibleTitle}
              aria-label={downloadLabel}
              title={downloadLabel}
              onClick={(event) => event.stopPropagation()}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-transparent text-muted-foreground transition-colors hover:border-border/70 hover:bg-muted hover:text-foreground"
            >
              <DownloadIcon className="size-4" aria-hidden="true" />
            </a>
          ) : onBlobDownload ? (
            <button
              type="button"
              aria-label={downloadLabel}
              title={downloadLabel}
              onClick={(event) => {
                event.stopPropagation();
                onBlobDownload();
              }}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-colors hover:border-border/70 hover:bg-muted hover:text-foreground"
            >
              <DownloadIcon className="size-4" aria-hidden="true" />
            </button>
          ) : null}

          {onOpenCanvas ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpenCanvas();
              }}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/60 bg-muted/65 px-3 text-label leading-4 font-medium text-foreground transition-colors hover:bg-muted"
            >
              <span>{t`Canvas`}</span>
              <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </span>
      </span>
    </span>
  );
}
