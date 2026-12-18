import { Dialog, DialogClose, DialogContent, DialogTitle } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Download, X } from "lucide-react";
import type { ReactNode, Ref } from "react";

export interface MediaLightboxProps {
  open: boolean;
  onClose: () => void;
  /** Accessible title used for DialogTitle and aria-label. */
  title: string;
  /** Optional rich title node rendered in the top bar (defaults to `title`). */
  displayTitle?: ReactNode;
  /** Optional compact metadata shown beside the title (e.g. aspect ratio or index). */
  subtitle?: ReactNode;
  /** When provided, renders the unified glass Download pill in the top bar. */
  downloadHref?: string | undefined;
  downloadFilename?: string | undefined;
  downloadLabel?: string;
  closeLabel?: string;
  closeButtonRef?: Ref<HTMLButtonElement>;
  /** Extra top-right action pills (e.g. "View on canvas" / "Locate on canvas"). */
  topActions?: ReactNode;
  /** Optional stage-level overlays (e.g. Previous / Next arrows). */
  stageOverlay?: ReactNode;
  /** Optional bottom strip (e.g. multi-image thumbnail carousel). */
  footer?: ReactNode;
  /** Optional data-testid placed on the DialogContent popup. */
  testId?: string;
  /** Use a wider viewport stage suited for diagrams and whiteboards. */
  wide?: boolean;
  /** The media node (<img>, <video>, or custom picture loader). */
  children: ReactNode;
}

/**
 * Single unified fullscreen media lightbox used across Chat images, inline canvas cards,
 * and the floating Agent Dock. Shares one backdrop, top glass action bar, ESC/outside close,
 * and z-modal layer so every fullscreen image/video preview looks and behaves identically.
 */
export function MediaLightbox({
  open,
  onClose,
  title,
  displayTitle,
  subtitle,
  downloadHref,
  downloadFilename,
  downloadLabel,
  closeLabel,
  closeButtonRef,
  topActions,
  stageOverlay,
  footer,
  testId,
  wide = false,
  children,
}: MediaLightboxProps) {
  const { t } = useLingui();
  const resolvedDownloadLabel = downloadLabel ?? t`Download`;
  const resolvedCloseLabel = closeLabel ?? t`Close preview`;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        data-testid={testId}
        aria-label={title}
        showCloseButton={false}
        overlayClassName="bg-black/80 backdrop-blur-md"
        onClick={(event) => {
          if (!(event.target as Element).closest("button, a, video, [data-lightbox-keep]")) {
            onClose();
          }
        }}
        className={
          wide
            ? "flex h-[min(92vh,58rem)] w-[min(95vw,76rem)] max-w-none flex-col gap-3 border-0 bg-transparent p-0 text-white shadow-none ring-0 sm:max-w-none"
            : "flex h-[min(90vh,56rem)] w-[min(94vw,68rem)] max-w-none flex-col gap-3 border-0 bg-transparent p-0 text-white shadow-none ring-0 sm:max-w-none"
        }
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>

        {/* Unified Top Floating Glass Bar */}
        <div
          data-lightbox-keep=""
          className="flex shrink-0 items-center justify-between gap-3 px-1"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate text-body-sm font-medium text-white/95">
              {displayTitle ?? title}
            </span>
            {subtitle ? (
              <span className="shrink-0 font-mono text-caption text-white/60">{subtitle}</span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {topActions}
            {downloadHref ? (
              <a
                href={downloadHref}
                download={downloadFilename ?? title}
                aria-label={resolvedDownloadLabel}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/12 px-3 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
              >
                <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{t`Download`}</span>
              </a>
            ) : null}
            <DialogClose
              ref={closeButtonRef}
              aria-label={resolvedCloseLabel}
              onClick={onClose}
              className="inline-flex size-8 items-center justify-center rounded-full border border-white/15 bg-white/12 text-white backdrop-blur-md transition-colors hover:bg-white/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </DialogClose>
          </div>
        </div>

        {/* Center Media Stage */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center">
          {children}
          {stageOverlay}
        </div>

        {/* Optional Bottom Strip (e.g. Multi-image thumbnails & counter) */}
        {footer ? (
          <div data-lightbox-keep="" className="shrink-0">
            {footer}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
