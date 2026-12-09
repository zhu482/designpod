import { useLingui } from "@lingui/react/macro";
import {
  AudioLines,
  BarChart3,
  Film as Clapperboard,
  Compass,
  FilePenLine,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Palette,
  Presentation,
  Scissors,
  Table2,
  Video,
  Workflow,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ComposerChip } from "./composer-mentions";

export interface ContextStripItem {
  readonly id: string;
  readonly label: string;
  readonly testId?: string;
  readonly prefix?: string;
  readonly icon?: ReactNode;
  readonly previewUrl?: string;
  readonly removeLabel?: string;
  readonly onRemove?: () => void;
}

/** Matches each canvas card kind to the exact icon rendered on its canvas card header. */
export function CanvasCardKindIcon({ kind, size = 14 }: { kind?: string; size?: number }) {
  const cls = "shrink-0 text-muted-foreground";
  switch (kind) {
    case "image":
    case "imageAsset":
    case "imageGroup":
      return <ImageIcon size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "text":
    case "document":
    case "doc":
    case "markdown":
    case "pdf":
    case "canvasForm":
      return <FileText size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "sketch":
    case "reasoning":
      return <FilePenLine size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "browser":
      return <Compass size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "page":
    case "webpage":
      return <Globe size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "presentation":
      return <Presentation size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "storyboard":
      return <Clapperboard size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "video":
      return <Video size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "clip":
      return <Scissors size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "audio":
      return <AudioLines size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "table":
      return <Table2 size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "chart":
      return <BarChart3 size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "design-system":
      return <Palette size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "workflowRunGroup":
    case "workflowFlowFrame":
      return <Workflow size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    case "organizationGroup":
    case "group":
      return <Layers size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
    default:
      return <LayoutGrid size={size} strokeWidth={1.75} className={cls} aria-hidden="true" />;
  }
}

function FocusChipThumb({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (failed) {
    return (
      <ImageIcon
        size={14}
        strokeWidth={1.75}
        className="shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className="size-4 shrink-0 rounded-[4px] object-cover ring-1 ring-border"
    />
  );
}

const CHIP_GAP_PX = 6;
const OVERFLOW_PILL_RESERVE_PX = 46;
const DEFAULT_STRIP_WIDTH_PX = 580;

function estimateTextWidthPx(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0xff ? 12.2 : 6.8;
  }
  return width;
}

function estimateChipWidthPx(item: ContextStripItem, maxChipWidthPx: number): number {
  const chrome = item.onRemove ? 58 : 44;
  const prefixExtra = item.prefix ? estimateTextWidthPx(item.prefix) + 14 : 0;
  const labelWidth = estimateTextWidthPx(item.label);
  return Math.min(maxChipWidthPx, Math.ceil(chrome + prefixExtra + labelWidth));
}

/**
 * Splits items into a guaranteed single-row visible prefix and an overflow tail
 * so the strip never wraps onto a second line at any composer width.
 */
export function partitionSingleRowChips(
  items: readonly ContextStripItem[],
  containerWidthPx: number,
): {
  visible: ContextStripItem[];
  overflow: ContextStripItem[];
  maxChipWidthPx: number;
} {
  const effectiveWidth = containerWidthPx > 120 ? containerWidthPx : DEFAULT_STRIP_WIDTH_PX;
  const maxChipWidthPx = effectiveWidth < 440 ? 144 : 172;
  if (items.length <= 1) {
    return { visible: [...items], overflow: [], maxChipWidthPx };
  }

  const widths = items.map((item) => estimateChipWidthPx(item, maxChipWidthPx));
  const totalWidth =
    widths.reduce((sum, w) => sum + w, 0) + CHIP_GAP_PX * Math.max(0, items.length - 1);
  if (totalWidth <= effectiveWidth) {
    return { visible: [...items], overflow: [], maxChipWidthPx };
  }

  const budget = Math.max(maxChipWidthPx, effectiveWidth - OVERFLOW_PILL_RESERVE_PX - CHIP_GAP_PX);
  const visible: ContextStripItem[] = [];
  let used = 0;

  for (let i = 0; i < items.length; i += 1) {
    const w = widths[i] ?? maxChipWidthPx;
    const nextUsed = visible.length === 0 ? w : used + CHIP_GAP_PX + w;
    if (visible.length === 0 || nextUsed <= budget) {
      visible.push(items[i]!);
      used = nextUsed;
    } else {
      break;
    }
  }

  return {
    visible,
    overflow: items.slice(visible.length),
    maxChipWidthPx,
  };
}

function renderItemIcon(item: ContextStripItem): ReactNode {
  if (item.previewUrl) {
    return <FocusChipThumb src={item.previewUrl} alt={item.label} />;
  }
  if (item.icon) {
    return item.icon;
  }
  return (
    <Layers
      size={14}
      strokeWidth={1.6}
      className="shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );
}

export function ComposerContextStrip({ items }: { items: readonly ContextStripItem[] }) {
  const { t } = useLingui();
  const stripRef = useRef<HTMLDivElement | null>(null);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [stripWidth, setStripWidth] = useState(0);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ bottom: number; right: number } | null>(null);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      const inner = Math.max(0, el.clientWidth - padX);
      setStripWidth((prev) => (Math.abs(prev - inner) < 2 ? prev : inner));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { visible, overflow, maxChipWidthPx } = useMemo(
    () => partitionSingleRowChips(items, stripWidth),
    [items, stripWidth],
  );

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const btn = overflowBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const bottom = Math.max(12, window.innerHeight - rect.top + 8);
    const maxRight = Math.max(12, window.innerWidth - 272);
    const right = Math.min(maxRight, Math.max(12, window.innerWidth - rect.right));
    setPopoverPos({ bottom, right });
  }, []);

  const openPopover = useCallback(() => {
    clearCloseTimer();
    updatePopoverPosition();
    setPopoverOpen(true);
  }, [clearCloseTimer, updatePopoverPosition]);

  const scheduleClosePopover = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setPopoverOpen(false);
    }, 130);
  }, [clearCloseTimer]);

  useEffect(() => {
    if (overflow.length === 0 && popoverOpen) {
      setPopoverOpen(false);
    }
  }, [overflow.length, popoverOpen]);

  useEffect(() => {
    if (!popoverOpen) return;
    const reposition = () => updatePopoverPosition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [popoverOpen, updatePopoverPosition]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  if (items.length === 0) return null;

  return (
    <div
      ref={stripRef}
      data-testid="composer-top-strip"
      className="mb-2 flex min-w-0 flex-nowrap items-center gap-1.5 px-1"
    >
      {visible.map((item) => (
        <ComposerChip
          key={item.id}
          variant="focus"
          data-testid={item.testId}
          prefix={item.prefix}
          icon={renderItemIcon(item)}
          label={item.label}
          title={item.label}
          removeLabel={item.removeLabel}
          onRemove={item.onRemove}
          style={{ maxWidth: `${maxChipWidthPx}px` }}
          className="min-w-0 shrink"
        />
      ))}

      {overflow.length > 0 ? (
        <button
          ref={overflowBtnRef}
          type="button"
          data-testid="focused-card-chip-overflow"
          aria-label={t`Show ${overflow.length} more context items`}
          aria-expanded={popoverOpen}
          onMouseEnter={openPopover}
          onMouseLeave={scheduleClosePopover}
          onFocus={openPopover}
          onBlur={scheduleClosePopover}
          onClick={() => {
            if (popoverOpen) setPopoverOpen(false);
            else openPopover();
          }}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card/95 px-2.5 text-[12px] font-medium tabular-nums leading-4 text-muted-foreground shadow-sm backdrop-blur-md transition-colors duration-120 ease-out hover:bg-card hover:text-foreground"
        >
          +{overflow.length}
        </button>
      ) : null}

      {popoverOpen && overflow.length > 0 && popoverPos && typeof document !== "undefined"
        ? createPortal(
            <div
              data-slot="popover-content"
              data-testid="composer-overflow-popover"
              role="tooltip"
              onMouseEnter={clearCloseTimer}
              onMouseLeave={scheduleClosePopover}
              style={{
                position: "fixed",
                bottom: `${popoverPos.bottom}px`,
                right: `${popoverPos.right}px`,
                zIndex: 120,
              }}
              className="max-h-60 w-[260px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[16px] border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
            >
              <div className="flex flex-col gap-0.5">
                {overflow.map((item) => (
                  <div
                    key={item.id}
                    data-testid="composer-overflow-item"
                    className="group/ov flex min-w-0 items-center gap-2 rounded-[10px] px-2 py-1.5 text-[12px] text-popover-foreground transition-colors hover:bg-muted/70"
                  >
                    {renderItemIcon(item)}
                    <span
                      dir="auto"
                      title={item.label}
                      className="min-w-0 flex-1 truncate font-medium"
                    >
                      {item.label}
                    </span>
                    {item.onRemove ? (
                      <button
                        type="button"
                        aria-label={item.removeLabel ?? item.label}
                        onClick={(event) => {
                          event.stopPropagation();
                          item.onRemove?.();
                        }}
                        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-70 transition-colors hover:bg-muted hover:text-foreground hover:opacity-100"
                      >
                        <X size={12} strokeWidth={1.8} />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
