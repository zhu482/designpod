import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface ExploreChannelOption<T extends string = string> {
  readonly id: T;
  readonly label: string | MessageDescriptor;
  /** Optional zh-CN fallback when a newly added Lingui descriptor is not yet compiled in messages.po. */
  readonly zhFallback?: string;
  readonly icon: LucideIcon;
  readonly testId?: string;
  /** Optional total asset count shown as a quiet right-aligned tabular numeral instead of an active dot. */
  readonly count?: number;
}

export interface ExploreSegmentedOption<T extends string = string> {
  readonly id: T;
  readonly label: string | MessageDescriptor;
  readonly zhFallback?: string;
  readonly icon?: ReactNode;
  readonly title?: string;
}

export interface ExploreBrandHueOption<T extends string = string> {
  readonly id: T;
  readonly hex: string;
  readonly label: string | MessageDescriptor;
  readonly zhFallback?: string;
}

export function resolveExploreLabel(
  label: string | MessageDescriptor,
  zhFallback: string | undefined,
  i18n: ReturnType<typeof useLingui>["i18n"],
): string {
  if (typeof label === "string") return label;
  const translated = i18n._(label);
  const isUntranslatedFallback =
    translated === label.id || (typeof label.message === "string" && translated === label.message);
  if (zhFallback && i18n.locale.toLowerCase().startsWith("zh") && isUntranslatedFallback) {
    return zhFallback;
  }
  return translated;
}

/**
 * Shared left filter sidebar shell for Inspiration Explore views (Gallery Visual,
 * Gallery Web, and Daily News). Locks width, surface, border, padding, and
 * vertical rhythm to one unified Studio spec across all explore sub-views.
 */
export function LoomExploreFilterSidebar({
  ariaLabel,
  children,
  footer,
}: {
  ariaLabel: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <aside
      aria-label={ariaLabel}
      className="flex w-64 shrink-0 flex-col justify-between gap-4 border-e border-border/60 bg-card px-4 py-5"
    >
      <div className="loom-no-scrollbar flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto">
        {children}
      </div>
      {footer ? <div className="shrink-0 border-t border-border/50 pt-4">{footer}</div> : null}
    </aside>
  );
}

/**
 * Top primary channel navigation (scalable open studio list with mist active fill
 * and minimal obsidian indicator dot).
 */
export function ExploreChannelGroup<T extends string>({
  title,
  ariaLabel,
  options,
  activeId,
  onSelect,
  hideActiveDot = false,
}: {
  title: string;
  ariaLabel: string;
  options: readonly ExploreChannelOption<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  hideActiveDot?: boolean;
}) {
  const { i18n } = useLingui();
  const hasAnyCount = options.some((opt) => typeof opt.count === "number" && opt.count > 0);
  const suppressDot = hideActiveDot || hasAnyCount;
  return (
    <div className="flex flex-col gap-1.5 border-b border-border/50 pb-4">
      <span className="mb-1 px-2 text-label leading-[16px] font-medium tracking-[0.1px] text-muted-foreground">
        {title}
      </span>
      <div role="tablist" aria-label={ariaLabel} className="flex flex-col gap-0.5">
        {options.map((opt) => {
          const Icon = opt.icon;
          const active = opt.id === activeId;
          const showCount = typeof opt.count === "number" && opt.count > 0;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={opt.testId}
              onClick={() => onSelect(opt.id)}
              className={`group flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? "bg-background text-foreground dark:bg-secondary/80"
                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-secondary/45"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon
                  className={`size-4 shrink-0 ${active ? "text-primary" : ""}`}
                  aria-hidden="true"
                />
                <span
                  className={`truncate text-label leading-[16px] tracking-[0.1px] ${
                    active ? "font-medium text-foreground" : "font-normal"
                  }`}
                >
                  {resolveExploreLabel(opt.label, opt.zhFallback, i18n)}
                </span>
              </span>
              {showCount ? (
                <span
                  data-testid={opt.testId ? `${opt.testId}-count` : undefined}
                  className={`shrink-0 text-[11px] leading-none tabular-nums tracking-[-0.01em] transition-colors duration-120 ${
                    active
                      ? "font-medium text-muted-foreground/85"
                      : "font-normal text-muted-foreground/55 group-hover:text-muted-foreground/80"
                  }`}
                >
                  {opt.count!.toLocaleString()}
                </span>
              ) : !suppressDot ? (
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 rounded-full bg-primary transition-opacity duration-120 ${
                    active ? "opacity-100" : "opacity-0"
                  }`}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Filter group wrapper with crisp foreground label and optional right-aligned action.
 */
export function ExploreFilterSection({
  title,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-label leading-[16px] font-medium tracking-[0.1px] text-foreground">
          {title}
        </span>
        {actionLabel && onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="text-caption font-medium text-muted-foreground transition-colors duration-120 hover:text-foreground"
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/**
 * Uniform 2-column grid for equal-width filter pills so left/right edges align cleanly.
 */
export function ExploreFilterGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-1.5">{children}</div>;
}

/**
 * Equal-width borderless mist pill inside ExploreFilterGrid; switches to solid obsidian when active.
 */
export function ExploreFilterPill({
  active,
  onClick,
  children,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex w-full min-w-0 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-label leading-[16px] font-medium tracking-[0.1px] transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        active
          ? "bg-primary text-primary-foreground shadow-xs"
          : "bg-background text-muted-foreground hover:bg-secondary hover:text-foreground dark:bg-secondary/75 dark:hover:bg-secondary"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Full-width borderless mist row for longer labeled filter items (e.g., news sources with emblems).
 */
export function ExploreFilterRow({
  active,
  onClick,
  children,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-label leading-[16px] font-medium tracking-[0.1px] transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        active
          ? "bg-primary text-primary-foreground shadow-xs"
          : "bg-background text-muted-foreground hover:bg-secondary hover:text-foreground dark:bg-secondary/75 dark:hover:bg-secondary"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Unified 2- or 3-column geometric segmented bar inside a soft mist trough.
 */
export function ExploreSegmentedBar<T extends string>({
  ariaLabel,
  options,
  activeId,
  onSelect,
  columns = 3,
}: {
  ariaLabel: string;
  options: readonly ExploreSegmentedOption<T>[];
  activeId: T | undefined;
  onSelect: (id: T) => void;
  columns?: 2 | 3 | 4;
}) {
  const { i18n } = useLingui();
  const gridColsClass =
    columns === 2 ? "grid-cols-2" : columns === 4 ? "grid-cols-4" : "grid-cols-3";
  return (
    <fieldset
      aria-label={ariaLabel}
      className={`m-0 grid ${gridColsClass} gap-1 rounded-xl border-0 bg-background p-1 dark:bg-secondary/75`}
    >
      {options.map((opt) => {
        const active = opt.id === activeId;
        return (
          <button
            key={opt.id}
            type="button"
            title={opt.title}
            aria-pressed={active}
            onClick={() => onSelect(opt.id)}
            className={`flex items-center justify-center gap-1 rounded-lg ${columns === 4 ? "px-1.5" : "px-2"} py-1.5 text-label leading-[16px] font-medium transition-all duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-card/80 hover:text-foreground"
            }`}
          >
            {opt.icon}
            <span className="truncate whitespace-nowrap">
              {resolveExploreLabel(opt.label, opt.zhFallback, i18n)}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

/**
 * Circular 7-hue brand swatch row shared by App and Website sidebars.
 */
export function ExploreBrandHueRow<T extends string>({
  ariaLabel,
  options,
  activeId,
  counts,
  showCounts = false,
  onSelect,
}: {
  ariaLabel: string;
  options: readonly ExploreBrandHueOption<T>[];
  activeId: T | "";
  counts?: Readonly<Record<string, number>> | undefined;
  showCounts?: boolean;
  onSelect: (hueId: T | "") => void;
}) {
  const { i18n } = useLingui();
  return (
    <fieldset
      aria-label={ariaLabel}
      className="m-0 flex items-center justify-between border-0 px-1 py-0.5"
    >
      {options.map((hue) => {
        const active = activeId === hue.id;
        const hueLabel = resolveExploreLabel(hue.label, hue.zhFallback, i18n);
        const count = counts?.[hue.id] ?? 0;
        const swatchStyle =
          hue.id === "neutral"
            ? { background: "linear-gradient(135deg, var(--primary) 50%, var(--card) 50%)" }
            : { backgroundColor: hue.hex };
        return (
          <button
            key={hue.id}
            type="button"
            title={showCounts ? `${hueLabel} (${count})` : hueLabel}
            aria-label={hueLabel}
            aria-pressed={active}
            onClick={() => onSelect(active ? "" : hue.id)}
            style={swatchStyle}
            className={`size-6 shrink-0 rounded-full transition-transform duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active
                ? "scale-110 ring-2 ring-primary ring-offset-2 ring-offset-card"
                : "ring-1 ring-border/70 hover:scale-105"
            }`}
          />
        );
      })}
    </fieldset>
  );
}
