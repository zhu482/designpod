import { useLingui } from "@lingui/react/macro";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X, ZoomIn, ZoomOut } from "lucide-react";
import type {
  ButtonHTMLAttributes,
  ReactNode,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconTooltip } from "../../../components/IconTooltip";

export type AssetPreviewStageMode = "image" | "framed" | "fullbleed" | "bare";

const MIN_ZOOM = 50;
const MAX_ZOOM = 300;
const ZOOM_STEP = 25;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value)));
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export interface LoomAssetPreviewModalProps {
  readonly open: boolean;
  readonly itemKey?: string | undefined;
  readonly title: string;
  readonly subtitleSpecs?: readonly string[] | undefined;
  readonly categoryBadge?: string | undefined;
  readonly categoryBadgeVariant?: "pill" | "plain" | undefined;
  readonly actionDock?: "top" | "bottom" | undefined;
  readonly stageBadgeLeft?: string | undefined;
  readonly stageBadgeRight?: string | undefined;
  readonly stageHeader?: ReactNode | undefined;
  readonly hideNavArrows?: boolean | undefined;
  readonly stageMode?: AssetPreviewStageMode | undefined;
  readonly allowZoom?: boolean | undefined;
  readonly allowFullscreen?: boolean | undefined;
  readonly stageContent: ReactNode;
  readonly fullscreenContent?: ReactNode | undefined;
  readonly stageExtraControls?: ReactNode | undefined;
  readonly onPrev?: (() => void) | undefined;
  readonly onNext?: (() => void) | undefined;
  readonly prevLabel?: string | undefined;
  readonly nextLabel?: string | undefined;
  readonly topRightActions?: ReactNode | undefined;
  readonly headerExtra?: ReactNode | undefined;
  readonly pinnedBody?: boolean | undefined;
  readonly primaryAction?: ReactNode | undefined;
  readonly secondaryActions?: ReactNode | undefined;
  readonly children?: ReactNode | undefined;
  readonly footerLeft?: ReactNode | undefined;
  readonly footerRight?: ReactNode | undefined;
  readonly onClose: () => void;
}

export function AssetPrimaryButton({
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-4 py-2.5 text-body-sm font-medium text-primary-foreground shadow-[0_6px_18px_rgba(20,21,24,0.16)] transition-colors duration-150 hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

export function AssetSecondaryButton({
  active = false,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly active?: boolean | undefined }) {
  return (
    <button
      type="button"
      aria-pressed={active || undefined}
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-label font-medium text-foreground transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 ${
        active
          ? "bg-muted text-foreground ring-1 ring-[#C7BEDB]/55 dark:bg-secondary dark:ring-border"
          : "bg-muted/80 hover:bg-muted"
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function AssetIconButton({
  label,
  danger = false,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly label: string;
  readonly danger?: boolean | undefined;
}) {
  return (
    <IconTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        {...props}
        className={`flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45 ${
          danger
            ? "hover:bg-destructive/10 hover:text-destructive"
            : "hover:bg-muted hover:text-foreground"
        } ${className}`}
      >
        {children}
      </button>
    </IconTooltip>
  );
}

export function AssetEditorialCard({
  title,
  action,
  children,
  className = "",
}: {
  readonly title: string;
  readonly action?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <section
      className={`flex flex-col gap-2.5 rounded-2xl bg-muted/65 p-4 dark:bg-muted/45 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-body font-semibold tracking-[-0.14px] text-foreground">{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

export function AssetTagPills({
  tags,
  limit = 14,
}: {
  readonly tags: readonly string[];
  readonly limit?: number | undefined;
}) {
  if (tags.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.slice(0, limit).map((tag) => (
        <span
          key={tag}
          className="rounded-full bg-muted/75 px-3 py-1 text-label font-medium text-muted-foreground"
        >
          {tag}
        </span>
      ))}
    </div>
  );
}

export function LoomAssetPreviewModal({
  open,
  itemKey,
  title,
  subtitleSpecs,
  categoryBadge,
  categoryBadgeVariant = "pill",
  actionDock = "top",
  stageBadgeLeft,
  stageBadgeRight,
  stageHeader,
  hideNavArrows = false,
  stageMode = "image",
  allowZoom,
  allowFullscreen = true,
  stageContent,
  fullscreenContent,
  stageExtraControls,
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
  topRightActions,
  headerExtra,
  pinnedBody = false,
  primaryAction,
  secondaryActions,
  children,
  footerLeft,
  footerRight,
  onClose,
}: LoomAssetPreviewModalProps) {
  const { t } = useLingui();
  const resolvedPrevLabel = prevLabel ?? t`Previous (←)`;
  const resolvedNextLabel = nextLabel ?? t`Next (→)`;
  const zoomEnabled = allowZoom ?? stageMode === "image";
  const [zoom, setZoom] = useState(100);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const resetTransform = useCallback(() => {
    setZoom(100);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    resetTransform();
    setFullscreen(false);
  }, [itemKey, open, resetTransform]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (fullscreen) {
          setFullscreen(false);
        } else {
          onClose();
        }
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.key === "ArrowLeft" && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && onNext) {
        e.preventDefault();
        onNext();
      } else if (zoomEnabled && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        setZoom((z) => clampZoom(z + ZOOM_STEP));
      } else if (zoomEnabled && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        setZoom((z) => {
          const next = clampZoom(z - ZOOM_STEP);
          if (next <= 100) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (zoomEnabled && e.key === "0") {
        e.preventDefault();
        resetTransform();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen, onClose, onNext, onPrev, open, resetTransform, zoomEnabled]);

  const handleZoomIn = () => setZoom((z) => clampZoom(z + ZOOM_STEP));
  const handleZoomOut = () =>
    setZoom((z) => {
      const next = clampZoom(z - ZOOM_STEP);
      if (next <= 100) setPan({ x: 0, y: 0 });
      return next;
    });

  const handleStageWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (!zoomEnabled || (!e.ctrlKey && !e.metaKey && !fullscreen)) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
    setZoom((z) => {
      const next = clampZoom(z + delta);
      if (next <= 100) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!zoomEnabled || zoom <= 100) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    setDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.x;
    const dy = e.clientY - dragOriginRef.current.y;
    setPan({ x: dragOriginRef.current.panX + dx, y: dragOriginRef.current.panY + dy });
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
    setDragging(false);
  };

  if (!open) return null;

  const showBottomBar = zoomEnabled || allowFullscreen || Boolean(stageExtraControls);
  const filteredSpecs = (subtitleSpecs ?? []).filter(Boolean);

  const modalTree = (
    <>
      {/* Dimmed Frosted Studio Backdrop */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md transition-opacity duration-200 sm:p-6 lg:p-8 dark:bg-black/75"
      >
        {/* Subtle Ethereal Ambient Glow Behind Modal */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="absolute left-1/4 top-1/4 size-96 rounded-full bg-[#C7BEDB]/25 blur-3xl dark:bg-[#C7BEDB]/10" />
          <div className="absolute bottom-1/4 right-1/4 size-96 rounded-full bg-[#F0B699]/25 blur-3xl dark:bg-[#F0B699]/10" />
        </div>

        {/* Elevated Universal Multi-Modality Preview Shell */}
        <div className="relative z-10 grid h-[min(700px,88vh)] w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[16px] border border-border/80 bg-dialog shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] lg:grid-cols-12 dark:shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
          {/* LEFT: Gallery / Multi-Modality Stage (7 cols) */}
          <div
            className={`group/stage relative flex min-h-0 flex-col items-center justify-between overflow-hidden bg-muted/70 lg:col-span-7 dark:bg-muted/35 ${
              stageMode === "bare"
                ? "p-3 sm:p-4"
                : stageMode === "image" && !stageBadgeLeft && !stageBadgeRight
                  ? "p-3"
                  : "p-4 sm:p-5"
            }`}
          >
            {/* Top Stage Header or Metadata Pill */}
            {stageHeader ? (
              <div className="z-20 flex w-full shrink-0 items-center justify-between gap-2 pb-2.5">
                {stageHeader}
              </div>
            ) : stageBadgeLeft || stageBadgeRight ? (
              <div className="z-10 flex w-full items-center justify-between gap-2">
                <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-border/40 bg-card/90 px-3 py-1 shadow-[0_4px_12px_rgba(20,21,24,0.04)] backdrop-blur-md">
                  {stageBadgeLeft ? (
                    <span className="truncate text-label font-medium text-foreground">
                      {stageBadgeLeft}
                    </span>
                  ) : null}
                  {stageBadgeLeft && stageBadgeRight ? (
                    <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border/70" />
                  ) : null}
                  {stageBadgeRight ? (
                    <span className="shrink-0 font-mono text-label tabular-nums text-muted-foreground">
                      {stageBadgeRight}
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Centered Framed Modality Stage */}
            <div
              onWheel={handleStageWheel}
              className={`relative flex min-h-0 w-full flex-1 items-center justify-center ${
                stageMode === "bare" ||
                (stageMode === "image" && !stageBadgeLeft && !stageBadgeRight)
                  ? ""
                  : "my-3"
              }`}
            >
              {onPrev && !hideNavArrows ? (
                <IconTooltip label={resolvedPrevLabel}>
                  <button
                    type="button"
                    aria-label={resolvedPrevLabel}
                    onClick={onPrev}
                    className={`absolute start-0 z-20 flex size-9 items-center justify-center rounded-full border border-border/50 bg-card/90 text-foreground shadow-[0_4px_14px_rgba(20,21,24,0.08)] backdrop-blur-md transition-all duration-150 hover:bg-card ${
                      stageMode === "bare"
                        ? "start-2 opacity-0 focus-visible:opacity-100 group-hover/stage:opacity-100"
                        : ""
                    }`}
                  >
                    <ChevronLeft className="size-[18px]" />
                  </button>
                </IconTooltip>
              ) : null}

              {stageMode === "bare" ? (
                <div className="flex h-full w-full min-h-0 flex-col">{stageContent}</div>
              ) : stageMode === "image" ? (
                <div
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onDoubleClick={() => {
                    if (!zoomEnabled) return;
                    if (zoom > 100) resetTransform();
                    else setZoom(175);
                  }}
                  className={`flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-2xl bg-card shadow-[0_18px_48px_rgba(20,21,24,0.16)] ring-1 ring-border/40 ${
                    zoom > 100 ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in"
                  }`}
                >
                  <div
                    style={{
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom / 100})`,
                      transition: dragging ? "none" : "transform 160ms cubic-bezier(0.2, 0, 0, 1)",
                    }}
                    className="flex max-h-full max-w-full items-center justify-center select-none"
                  >
                    {stageContent}
                  </div>
                </div>
              ) : stageMode === "fullbleed" ? (
                <div className="flex h-full w-full items-stretch justify-center overflow-hidden rounded-2xl bg-card shadow-[0_14px_40px_rgba(20,21,24,0.10)] ring-1 ring-border/40">
                  {stageContent}
                </div>
              ) : (
                <div className="flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-2xl">
                  {stageContent}
                </div>
              )}

              {onNext && !hideNavArrows ? (
                <IconTooltip label={resolvedNextLabel}>
                  <button
                    type="button"
                    aria-label={resolvedNextLabel}
                    onClick={onNext}
                    className={`absolute end-0 z-20 flex size-9 items-center justify-center rounded-full border border-border/50 bg-card/90 text-foreground shadow-[0_4px_14px_rgba(20,21,24,0.08)] backdrop-blur-md transition-all duration-150 hover:bg-card ${
                      stageMode === "bare"
                        ? "end-2 opacity-0 focus-visible:opacity-100 group-hover/stage:opacity-100"
                        : ""
                    }`}
                  >
                    <ChevronRight className="size-[18px]" />
                  </button>
                </IconTooltip>
              ) : null}
            </div>

            {/* Bottom Stage Quick Bar */}
            {showBottomBar ? (
              <div
                className={`z-20 inline-flex items-center gap-1 rounded-full border border-border/50 bg-card/90 px-2 py-1 shadow-[0_6px_18px_rgba(20,21,24,0.10)] backdrop-blur-md ${
                  stageMode === "image" && !stageBadgeLeft && !stageBadgeRight
                    ? "absolute bottom-4 left-1/2 -translate-x-1/2"
                    : ""
                }`}
              >
                {zoomEnabled ? (
                  <>
                    <button
                      type="button"
                      aria-label={t`Zoom out`}
                      disabled={zoom <= MIN_ZOOM}
                      onClick={handleZoomOut}
                      className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-35"
                    >
                      <ZoomOut className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      title={t`Reset to 100%`}
                      onClick={resetTransform}
                      className="min-w-[46px] rounded-full px-1.5 py-0.5 text-center font-mono text-label tabular-nums text-foreground transition-colors hover:bg-muted"
                    >
                      {zoom}%
                    </button>
                    <button
                      type="button"
                      aria-label={t`Zoom in`}
                      disabled={zoom >= MAX_ZOOM}
                      onClick={handleZoomIn}
                      className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-35"
                    >
                      <ZoomIn className="size-3.5" />
                    </button>
                  </>
                ) : null}

                {zoomEnabled && (allowFullscreen || stageExtraControls) ? (
                  <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-border/70" />
                ) : null}

                {stageExtraControls}

                {allowFullscreen ? (
                  <button
                    type="button"
                    onClick={() => setFullscreen(true)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-label font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    <Maximize2 className="size-3.5" />
                    <span>{t`Fullscreen`}</span>
                  </button>
                ) : null}
              </div>
            ) : stageMode === "bare" ? null : (
              <div className="h-1" />
            )}
          </div>

          {/* RIGHT: Editorial Detail & Actions Panel (5 cols) */}
          <aside className="flex min-h-0 flex-col border-t border-border/40 bg-card lg:col-span-5 lg:border-s lg:border-t-0">
            {pinnedBody ? (
              <>
                {/* Pinned Top Info & Tags */}
                <div className="flex shrink-0 flex-col gap-3.5 px-6 pb-4 pt-5">
                  <div className="flex items-center justify-between gap-2">
                    {categoryBadge ? (
                      categoryBadgeVariant === "plain" ? (
                        <span className="truncate text-label font-medium text-muted-foreground">
                          {categoryBadge}
                        </span>
                      ) : (
                        <span className="truncate rounded-full bg-muted px-3 py-1 text-label font-medium text-foreground dark:bg-muted">
                          {categoryBadge}
                        </span>
                      )
                    ) : (
                      <span />
                    )}
                    <div className="flex shrink-0 items-center gap-1">
                      {topRightActions}
                      <AssetIconButton label={t`Close details (Esc)`} onClick={onClose}>
                        <X className="size-[18px]" />
                      </AssetIconButton>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <h2 className="break-words text-[16px] font-semibold leading-[22px] tracking-[-0.25px] text-foreground text-balance">
                      {title}
                    </h2>
                    {filteredSpecs.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-label tabular-nums text-muted-foreground">
                        {filteredSpecs.map((spec, idx) => (
                          <span key={`${spec}-${idx}`} className="inline-flex items-center gap-2">
                            {idx > 0 ? <span aria-hidden="true">·</span> : null}
                            <span>{spec}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {headerExtra}
                </div>

                {/* Independently Scrollable Middle Body */}
                <div className="flex min-h-0 flex-1 flex-col border-t border-border/50 px-6 pt-3.5">
                  {children}
                </div>
              </>
            ) : (
              /* Scrollable Body */
              <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
                {/* Top Utility Row */}
                <div className="flex items-center justify-between gap-2">
                  {categoryBadge ? (
                    categoryBadgeVariant === "plain" ? (
                      <span className="truncate text-label font-medium text-muted-foreground">
                        {categoryBadge}
                      </span>
                    ) : (
                      <span className="truncate rounded-full bg-muted px-3 py-1 text-label font-medium text-foreground dark:bg-muted">
                        {categoryBadge}
                      </span>
                    )
                  ) : (
                    <span />
                  )}
                  <div className="flex shrink-0 items-center gap-1">
                    {topRightActions}
                    <AssetIconButton label={t`Close details (Esc)`} onClick={onClose}>
                      <X className="size-[18px]" />
                    </AssetIconButton>
                  </div>
                </div>

                {/* Title & Specs */}
                <div className="flex flex-col gap-1.5">
                  <h2 className="break-words text-[21px] font-semibold leading-[28px] tracking-[-0.4px] text-foreground text-balance">
                    {title}
                  </h2>
                  {filteredSpecs.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-label tabular-nums text-muted-foreground">
                      {filteredSpecs.map((spec, idx) => (
                        <span key={`${spec}-${idx}`} className="inline-flex items-center gap-2">
                          {idx > 0 ? <span aria-hidden="true">·</span> : null}
                          <span>{spec}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {headerExtra}

                {/* Action Hierarchy (top mode) */}
                {actionDock === "top" && (primaryAction || secondaryActions) ? (
                  <div className="flex flex-col gap-2">
                    {primaryAction}
                    {secondaryActions ? (
                      <div className="grid grid-cols-2 gap-2">{secondaryActions}</div>
                    ) : null}
                  </div>
                ) : null}

                {/* Editorial Cards, Metadata, Tags */}
                {children}
              </div>
            )}

            {/* Bottom-Anchored Action Dock */}
            {actionDock === "bottom" && (primaryAction || secondaryActions) ? (
              <div className="flex shrink-0 flex-col gap-2.5 border-t border-border/50 px-5 py-4 sm:px-6">
                {secondaryActions ? (
                  <div className="grid grid-cols-2 gap-2.5">{secondaryActions}</div>
                ) : null}
                {primaryAction}
              </div>
            ) : null}

            {/* Quiet Footer */}
            {footerLeft || footerRight ? (
              <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/40 px-5 py-3.5 sm:px-6">
                <div className="min-w-0 truncate text-label font-medium text-muted-foreground">
                  {footerLeft}
                </div>
                <div className="shrink-0">{footerRight}</div>
              </div>
            ) : null}
          </aside>
        </div>
      </div>

      {/* True Fullscreen Overlay */}
      {fullscreen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t`${title} · Fullscreen preview`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setFullscreen(false);
          }}
          className="fixed inset-0 z-[var(--z-popover,70)] flex flex-col items-center justify-center bg-[#121316]/92 p-6 backdrop-blur-lg"
        >
          <div className="absolute end-5 top-5 z-20 flex items-center gap-2">
            {zoomEnabled ? (
              <div className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/50 px-2 py-1 text-white backdrop-blur-md">
                <button
                  type="button"
                  aria-label={t`Zoom out`}
                  onClick={handleZoomOut}
                  className="flex size-7 items-center justify-center rounded-full hover:bg-white/15"
                >
                  <ZoomOut className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={resetTransform}
                  className="min-w-[44px] text-center font-mono text-label tabular-nums"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  aria-label={t`Zoom in`}
                  onClick={handleZoomIn}
                  className="flex size-7 items-center justify-center rounded-full hover:bg-white/15"
                >
                  <ZoomIn className="size-3.5" />
                </button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3.5 py-1.5 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-black/75"
            >
              <Minimize2 className="size-3.5" />
              <span>{t`Exit fullscreen`}</span>
            </button>
          </div>

          {onPrev ? (
            <button
              type="button"
              aria-label={resolvedPrevLabel}
              onClick={onPrev}
              className="absolute start-5 z-20 flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75"
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : null}

          <div
            onWheel={handleStageWheel}
            className={`flex h-full w-full items-center justify-center overflow-hidden ${
              stageMode === "fullbleed" ? "max-w-6xl rounded-2xl bg-card" : ""
            }`}
          >
            <div
              style={
                zoomEnabled
                  ? {
                      transform: `scale(${zoom / 100})`,
                      transition: "transform 160ms cubic-bezier(0.2, 0, 0, 1)",
                    }
                  : undefined
              }
              className={
                stageMode === "fullbleed"
                  ? "flex h-full w-full items-stretch justify-center"
                  : "flex max-h-[88vh] max-w-[90vw] items-center justify-center"
              }
            >
              {fullscreenContent ?? stageContent}
            </div>
          </div>

          {onNext ? (
            <button
              type="button"
              aria-label={resolvedNextLabel}
              onClick={onNext}
              className="absolute end-5 z-20 flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75"
            >
              <ChevronRight className="size-5" />
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  if (typeof document === "undefined") return modalTree;
  return createPortal(modalTree, document.body);
}
