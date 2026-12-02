import type { ReactNode } from "react";

export const SETTINGS_CONTENT_WIDTH = "mx-auto w-full max-w-3xl";

export const SETTINGS_PILL_BUTTON =
  "rounded-full border border-border/70 bg-muted/60 px-3.5 text-foreground hover:bg-muted";

export const SETTINGS_SELECT_PILL =
  "rounded-full border-border/70 bg-secondary/80 px-3.5 text-[12px] font-medium text-foreground shadow-none hover:bg-muted dark:bg-muted/60";

/** A titled list of settings rows sharing one frosted Mist & Obsidian surface. */
export function SettingsGroup({
  title,
  meta,
  action,
  children,
  "data-testid": testId,
}: {
  title?: ReactNode;
  /** Optional subtle summary/count shown on the trailing side of the card header. */
  meta?: ReactNode;
  /** One control for the whole group, at the end of its title row (shown even without a title). */
  action?: ReactNode;
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <section
      data-testid={testId}
      className="overflow-hidden rounded-3xl border border-border/60 bg-card shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
    >
      {title || meta || action ? (
        <div className="flex items-center justify-between gap-3 border-b border-border/50 px-6 py-3">
          {title ? (
            <h3 className="min-w-0 text-[14px] font-semibold tracking-[-0.01em] text-foreground">
              {title}
            </h3>
          ) : (
            <span />
          )}
          <div className="flex shrink-0 items-center gap-2.5">
            {meta ? (
              <span className="font-mono text-[12px] font-normal text-muted-foreground tabular-nums">
                {meta}
              </span>
            ) : null}
            {action}
          </div>
        </div>
      ) : null}
      <div className="divide-y divide-border/45">{children}</div>
    </section>
  );
}

/** One setting: label then control, side by side when they fit, optional detail below. */
export function SettingsRow({
  label,
  control,
  children,
}: {
  label: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="px-6 py-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 text-body text-foreground">{label}</div>
        {control ? (
          <div className="flex max-w-full min-w-0 items-center gap-2">{control}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** Dashed empty-state container used consistently across Settings tabs when no items exist. */
export function SettingsEmptyState({
  title,
  description,
  action,
  "data-testid": testId,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col items-center justify-center gap-1.5 rounded-3xl border border-dashed border-border/70 bg-card/60 px-4 py-8 text-center"
    >
      <span className="text-[13px] font-medium text-muted-foreground">{title}</span>
      {description ? (
        <span className="max-w-md text-body-sm text-muted-foreground/85">{description}</span>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
