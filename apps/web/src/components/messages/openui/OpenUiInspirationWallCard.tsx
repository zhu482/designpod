import type { OpenUiInspirationWallPayload } from "@designpod/core/openui";
import { bestEffort } from "@designpod/logging/best-effort";
import { Button, cn, InlineFieldError, ToggleGroup, ToggleGroupItem } from "@designpod/ui-web";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Check, Images } from "lucide-react";
import { useState } from "react";
import { loomCanvasAiApi } from "../../../lib/loom/loom-api-client";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { BuiCard } from "../../ai/primitives";
import type { OpenUiBlock } from "../OpenUiBlockCard";

type ToneFilter = "all" | "light" | "dark";

export function OpenUiInspirationWallCard({
  block,
  payload,
  messageId,
  compact = false,
  canInteract,
}: {
  readonly block: OpenUiBlock;
  readonly payload: OpenUiInspirationWallPayload;
  readonly messageId?: string | undefined;
  readonly compact?: boolean | undefined;
  readonly canInteract: boolean;
}) {
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(payload.items.filter((i) => i.selectedByDefault).map((i) => i.id)),
  );
  const [outcome, setOutcome] = useState<{
    readonly status: "submitted";
    readonly summary: string;
  } | null>(null);

  const effectiveStatus = outcome?.status ?? block.status ?? "pending";
  const effectiveSummary = outcome?.summary ?? block.summary;

  const submitSave = useSave<
    { readonly mode: "reference" | "canvas" },
    { readonly summary: string }
  >({
    save: async ({ mode }) => {
      const picked = payload.items.filter((item) => selectedIds.has(item.id));
      const names = picked.map((item) => item.title).join(", ");
      const summary =
        mode === "canvas" ? t`Added to canvas: ${names}` : t`Selected references: ${names}`;
      if (messageId) {
        await bestEffort(
          "openui-inspiration-submit",
          loomCanvasAiApi.recordPreflightState({
            agentId: payload.agentId,
            messageId,
            status: "submitted",
            summary,
          }),
        );
      }
      return { summary };
    },
    onSaved: (res) => {
      setOutcome({ status: "submitted", summary: res.summary });
    },
  });

  if (effectiveStatus === "submitted") {
    return (
      <BuiCard className="p-3.5" data-testid="openui-inspiration-receipt">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
            <Check className="size-3" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <span className="truncate text-body-sm font-medium text-foreground">
            <Trans>References locked</Trans>
          </span>
        </div>
        {effectiveSummary ? (
          <p className="mt-1.5 text-caption text-muted-foreground">{effectiveSummary}</p>
        ) : null}
      </BuiCard>
    );
  }

  const filtered = payload.items.filter((item) => toneFilter === "all" || item.tone === toneFilter);
  const disabled = !canInteract || submitSave.pending;
  const count = selectedIds.size;

  return (
    <BuiCard className="space-y-3.5 p-4" data-testid="openui-inspiration-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Images className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 className="truncate text-body-md font-semibold text-foreground">{payload.heading}</h3>
        </div>
        <span className="text-caption text-muted-foreground tabular-nums">
          <Trans>Selected</Trans> {count}
        </span>
      </div>

      <ToggleGroup
        variant="segmented"
        size="sm"
        value={[toneFilter]}
        onValueChange={(values) => {
          const next = values[0];
          if (next === "all" || next === "light" || next === "dark") setToneFilter(next);
        }}
        aria-label={t`Filter by tone`}
      >
        <ToggleGroupItem value="all" disabled={disabled}>
          <Trans>All</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value="light" disabled={disabled}>
          <Trans>Light</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value="dark" disabled={disabled}>
          <Trans>Dark</Trans>
        </ToggleGroupItem>
      </ToggleGroup>

      <div className={cn("grid gap-2.5", compact ? "grid-cols-1" : "grid-cols-2")}>
        {filtered.map((item) => {
          const selected = selectedIds.has(item.id);
          return (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => {
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(item.id)) next.delete(item.id);
                  else next.add(item.id);
                  return next;
                });
              }}
              className={cn(
                "flex flex-col gap-2 rounded-xl border p-2 text-left transition-colors cursor-pointer disabled:opacity-60",
                selected
                  ? "border-primary bg-card ring-1 ring-primary shadow-xs"
                  : "border-border/80 bg-secondary/40 hover:bg-secondary/70",
              )}
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-border/60 bg-secondary/50">
                {item.thumbnailUrl ? (
                  <img
                    src={item.thumbnailUrl}
                    alt={item.title}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : null}
                {selected ? (
                  <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-card shadow-xs">
                    <Check className="size-3" strokeWidth={2.4} aria-hidden="true" />
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 space-y-0.5 px-0.5">
                <div className="truncate text-body-sm font-medium text-foreground">
                  {item.title}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-caption text-muted-foreground">{item.tag}</span>
                  {item.palette && item.palette.length > 0 ? (
                    <span className="flex shrink-0 items-center -space-x-1" aria-hidden="true">
                      {item.palette.slice(0, 4).map((swatch, idx) => (
                        <span
                          key={`${item.id}-dot-${idx}`}
                          className="size-3 rounded-full border border-border/80 ring-1 ring-card"
                          style={{ backgroundColor: swatch }}
                        />
                      ))}
                    </span>
                  ) : null}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {submitSave.error ? <InlineFieldError message={errorText(submitSave.error)} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-full"
          disabled={disabled || count === 0}
          onClick={() => submitSave.run({ mode: "canvas" })}
        >
          <Trans>Push to canvas</Trans>
        </Button>
        <Button
          type="button"
          size="sm"
          className="rounded-full px-4"
          disabled={disabled || count === 0}
          onClick={() => submitSave.run({ mode: "reference" })}
        >
          <Trans>Use as reference</Trans>
        </Button>
      </div>
    </BuiCard>
  );
}
