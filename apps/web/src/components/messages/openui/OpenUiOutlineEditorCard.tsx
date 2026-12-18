import type { OpenUiOutlineEditorPayload, OpenUiOutlineSlideItem } from "@designpod/core/openui";
import { bestEffort } from "@designpod/logging/best-effort";
import { Button, Checkbox, cn, InlineFieldError, Input } from "@designpod/ui-web";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, Check, ListOrdered } from "lucide-react";
import { useState } from "react";
import { loomCanvasAiApi } from "../../../lib/loom/loom-api-client";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { BuiCard } from "../../ai/primitives";
import type { OpenUiBlock } from "../OpenUiBlockCard";

export function OpenUiOutlineEditorCard({
  block,
  payload,
  messageId,
  canInteract,
}: {
  readonly block: OpenUiBlock;
  readonly payload: OpenUiOutlineEditorPayload;
  readonly messageId?: string | undefined;
  readonly canInteract: boolean;
}) {
  const [rows, setRows] = useState<readonly OpenUiOutlineSlideItem[]>(payload.slides);
  const [outcome, setOutcome] = useState<{
    readonly status: "submitted";
    readonly summary: string;
  } | null>(null);

  const effectiveStatus = outcome?.status ?? block.status ?? "pending";
  const effectiveSummary = outcome?.summary ?? block.summary;

  const confirmSave = useSave<void, { readonly summary: string }>({
    save: async () => {
      const enabledRows = rows.filter((r) => r.enabled);
      const outlineText = enabledRows.map((r, idx) => `${idx + 1}. ${r.title.trim()}`).join("\n");
      const summary = t`${enabledRows.length} pages locked`;

      await loomCanvasAiApi.startGenerateArtifactJob({
        agentId: payload.agentId,
        prompt: `${payload.prompt}\n\n[Confirmed Outline]\n${outlineText}`,
        format: payload.format === "presentation" ? "presentation" : "html",
        outputPath: payload.outputPath,
        ...(payload.projectId ? { projectId: payload.projectId } : {}),
        title: payload.title,
        images: [],
      });

      if (messageId) {
        await bestEffort(
          "openui-outline-submit",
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
      <BuiCard className="p-3.5" data-testid="openui-outline-receipt">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
            <Check className="size-3" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <span className="truncate text-body-sm font-medium text-foreground">
            <Trans>Outline locked and generating</Trans>
          </span>
        </div>
        {effectiveSummary ? (
          <p className="mt-1.5 text-caption text-muted-foreground">{effectiveSummary}</p>
        ) : null}
      </BuiCard>
    );
  }

  const disabled = !canInteract || confirmSave.pending;
  const enabledCount = rows.filter((r) => r.enabled).length;

  const moveRow = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const copy = [...prev];
      const current = copy[index]!;
      copy[index] = copy[target]!;
      copy[target] = current;
      return copy;
    });
  };

  return (
    <BuiCard className="space-y-3.5 p-4" data-testid="openui-outline-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ListOrdered className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 className="truncate text-body-md font-semibold text-foreground">{payload.heading}</h3>
        </div>
        <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
          {enabledCount} / {rows.length}
        </span>
      </div>

      <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
        {rows.map((row, idx) => {
          const checkId = `openui-outline-${row.id}`;
          return (
            <div
              key={row.id}
              className={cn(
                "flex items-center gap-2 bg-card px-3 py-1.5 transition-opacity",
                !row.enabled && "bg-secondary/35 opacity-60",
              )}
            >
              <Checkbox
                id={checkId}
                checked={row.enabled}
                disabled={disabled}
                aria-label={t`Toggle page ${idx + 1}`}
                onCheckedChange={(next) => {
                  setRows((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, enabled: Boolean(next) } : item)),
                  );
                }}
              />
              <span className="w-6 shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                P{idx + 1}
              </span>
              <Input
                size="sm"
                value={row.title}
                disabled={disabled}
                aria-label={t`Page ${idx + 1} title`}
                onChange={(event) => {
                  const val = event.target.value;
                  setRows((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, title: val } : item)),
                  );
                }}
                className="min-w-0 flex-1 border-transparent bg-transparent shadow-none focus-visible:border-border"
              />
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={disabled || idx === 0}
                  aria-label={t`Move page ${idx + 1} up`}
                  onClick={() => moveRow(idx, -1)}
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={disabled || idx === rows.length - 1}
                  aria-label={t`Move page ${idx + 1} down`}
                  onClick={() => moveRow(idx, 1)}
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {confirmSave.error ? <InlineFieldError message={errorText(confirmSave.error)} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
        <span className="text-caption text-muted-foreground">
          <Trans>Edit titles or reorder before generating</Trans>
        </span>
        <Button
          type="button"
          size="sm"
          className="rounded-full px-4"
          disabled={disabled || enabledCount === 0}
          onClick={() => confirmSave.run()}
        >
          {confirmSave.pending ? (
            <Trans>Starting generation…</Trans>
          ) : (
            <>
              <Trans>Generate from outline</Trans> ({enabledCount})
            </>
          )}
        </Button>
      </div>
    </BuiCard>
  );
}
