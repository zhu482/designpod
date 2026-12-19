import { Button, Checkbox, cn } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, ListOrdered, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { AskEditableOutlineRow } from "./ask-multimodal";

const LEADING_OUTLINE_INDEX_RE =
  /^\s*(?:(?:p|slide|page)\s*\d{1,2}\s*(?:[.、:：)\]-]\s*|\s+)|\d{1,2}\s*(?:[、:：)\]]\s*|\.(?!\d)\s*|\s+-\s+))/i;

/** Strips redundant AI-generated numbering ("1. ", "P1 ", "Slide 2:") while preserving years/ranges like "2026-Q1" or "3-5年". */
export function stripLeadingOutlineIndex(title: string): string {
  const stripped = title.replace(LEADING_OUTLINE_INDEX_RE, "").trim();
  return stripped || title.trim();
}

function AutoWrapTitleField({
  value,
  disabled,
  ariaLabel,
  placeholder,
  onChange,
}: {
  readonly value: string;
  readonly disabled: boolean;
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly onChange: (next: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const syncHeight = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      syncHeight();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncHeight]);

  return (
    <textarea
      ref={ref}
      rows={1}
      maxLength={160}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      className="block w-full resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-1 py-0.5 text-body-sm leading-snug font-medium text-foreground transition-colors outline-none placeholder:font-normal placeholder:text-muted-foreground/70 hover:bg-secondary/50 focus-visible:border-border focus-visible:bg-background disabled:cursor-not-allowed"
    />
  );
}

export function AskOutlineEditor({
  idPrefix,
  rows,
  enabledCount,
  canAnswer,
  submitting,
  onToggle,
  onMove,
  onTitleChange,
  onAdd,
}: {
  readonly idPrefix: string;
  readonly rows: readonly AskEditableOutlineRow[];
  readonly enabledCount: number;
  readonly canAnswer: boolean;
  readonly submitting: boolean;
  readonly onToggle: (index: number, enabled: boolean) => void;
  readonly onMove: (index: number, delta: -1 | 1) => void;
  readonly onTitleChange: (index: number, title: string) => void;
  readonly onAdd: () => void;
}) {
  const { t } = useLingui();
  const rowDisabled = !canAnswer || submitting;

  return (
    <div data-testid="ask-outline-editor" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
          <ListOrdered className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t`Editable outline`}</span>
          <span className="font-mono tabular-nums">
            ({enabledCount}/{rows.length})
          </span>
        </div>
        {canAnswer && rows.length < 20 ? (
          <Button type="button" variant="ghost" size="xs" disabled={submitting} onClick={onAdd}>
            <Plus className="size-3" aria-hidden="true" />
            <span>{t`Add page`}</span>
          </Button>
        ) : null}
      </div>

      <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80 bg-card">
        {rows.map((row, idx) => {
          const checkId = `${idPrefix}-outline-${row.id}`;
          const inactive = !row.enabled || !row.title.trim();
          return (
            <div
              key={row.id}
              className={cn(
                "group/row space-y-1 px-3 py-2.5 transition-opacity",
                inactive && "bg-secondary/35 opacity-60",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={checkId}
                    checked={row.enabled}
                    disabled={rowDisabled}
                    aria-label={t`Toggle page ${idx + 1}`}
                    onCheckedChange={(next) => onToggle(idx, Boolean(next))}
                  />
                  <label
                    htmlFor={checkId}
                    className="cursor-pointer font-mono text-caption font-medium text-muted-foreground tabular-nums"
                  >
                    P{idx + 1}
                  </label>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-65 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={rowDisabled || idx === 0}
                    aria-label={t`Move page ${idx + 1} up`}
                    onClick={() => onMove(idx, -1)}
                  >
                    <ArrowUp className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={rowDisabled || idx === rows.length - 1}
                    aria-label={t`Move page ${idx + 1} down`}
                    onClick={() => onMove(idx, 1)}
                  >
                    <ArrowDown className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div className="min-w-0 space-y-0.5">
                <AutoWrapTitleField
                  value={row.title}
                  disabled={rowDisabled}
                  ariaLabel={t`Page ${idx + 1} title`}
                  placeholder={t`Empty titles are skipped`}
                  onChange={(val) => onTitleChange(idx, val)}
                />
                {row.note ? (
                  <p className="px-1 text-caption leading-relaxed text-muted-foreground">
                    {row.note}
                  </p>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
