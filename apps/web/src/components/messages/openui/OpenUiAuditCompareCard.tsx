import type { OpenUiAuditComparePayload } from "@designpod/core/openui";
import { bestEffort } from "@designpod/logging/best-effort";
import { Badge, Button, Checkbox, cn, InlineFieldError } from "@designpod/ui-web";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Check, ClipboardCheck } from "lucide-react";
import { useState } from "react";
import { loomCanvasAiApi } from "../../../lib/loom/loom-api-client";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { BuiCard } from "../../ai/primitives";
import type { OpenUiBlock } from "../OpenUiBlockCard";

export function OpenUiAuditCompareCard({
  block,
  payload,
  messageId,
  compact = false,
  canInteract,
}: {
  readonly block: OpenUiBlock;
  readonly payload: OpenUiAuditComparePayload;
  readonly messageId?: string | undefined;
  readonly compact?: boolean | undefined;
  readonly canInteract: boolean;
}) {
  const [winnerId, setWinnerId] = useState(payload.defaultWinnerId);
  const [checkedIssues, setCheckedIssues] = useState<ReadonlySet<string>>(
    () => new Set(payload.issues.filter((i) => i.selectedByDefault).map((i) => i.id)),
  );
  const [outcome, setOutcome] = useState<{
    readonly status: "submitted";
    readonly summary: string;
  } | null>(null);

  const effectiveStatus = outcome?.status ?? block.status ?? "pending";
  const effectiveSummary = outcome?.summary ?? block.summary;

  const applySave = useSave<void, { readonly summary: string }>({
    save: async () => {
      const winner = payload.versions.find((v) => v.id === winnerId) ?? payload.versions[0]!;
      const selectedIssues = payload.issues.filter((i) => checkedIssues.has(i.id));
      const fixList = selectedIssues.map((i) => `- ${i.title}`).join("\n");
      const summary = t`${winner.label} · ${selectedIssues.length} fix(es)`;

      if (payload.outputPath) {
        await loomCanvasAiApi.startGenerateArtifactJob({
          agentId: payload.agentId,
          prompt: `Apply surgical visual audit fixes on ${winner.label}:\n${fixList}`,
          format: "html",
          outputPath: payload.outputPath,
          ...(payload.projectId ? { projectId: payload.projectId } : {}),
          ...(payload.cardId ? { cardId: payload.cardId } : {}),
          images: [],
        });
      }

      if (messageId) {
        await bestEffort(
          "openui-audit-submit",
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
      <BuiCard className="p-3.5" data-testid="openui-audit-receipt">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
            <Check className="size-3" strokeWidth={2.2} aria-hidden="true" />
          </span>
          <span className="truncate text-body-sm font-medium text-foreground">
            <Trans>Surgical fixes dispatched</Trans>
          </span>
        </div>
        {effectiveSummary ? (
          <p className="mt-1.5 text-caption text-muted-foreground">{effectiveSummary}</p>
        ) : null}
      </BuiCard>
    );
  }

  const disabled = !canInteract || applySave.pending;
  const selectedCount = checkedIssues.size;

  return (
    <BuiCard className="space-y-3.5 p-4" data-testid="openui-audit-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ClipboardCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 className="truncate text-body-md font-semibold text-foreground">{payload.heading}</h3>
        </div>
        <Badge variant="outline" className="shrink-0">
          <Trans>Visual audit</Trans>
        </Badge>
      </div>

      {/* Side-by-side version comparison */}
      <div className={cn("grid gap-2.5", compact ? "grid-cols-1" : "grid-cols-2")}>
        {payload.versions.map((ver) => {
          const selected = winnerId === ver.id;
          return (
            <button
              key={ver.id}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => setWinnerId(ver.id)}
              className={cn(
                "flex flex-col gap-2 rounded-xl border p-2 text-left transition-colors cursor-pointer disabled:opacity-60",
                selected
                  ? "border-primary bg-card ring-1 ring-primary shadow-xs"
                  : "border-border/80 bg-secondary/40 hover:bg-secondary/70",
              )}
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-border/60 bg-secondary/50">
                {ver.thumbnailUrl ? (
                  <img
                    src={ver.thumbnailUrl}
                    alt={ver.label}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : null}
                {ver.recommended ? (
                  <span className="absolute top-1.5 left-1.5 rounded-full bg-card/90 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-xs backdrop-blur-xs">
                    <Trans>Recommended</Trans>
                  </span>
                ) : null}
                {selected ? (
                  <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-card shadow-xs">
                    <Check className="size-3" strokeWidth={2.4} aria-hidden="true" />
                  </span>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="truncate text-body-sm font-medium text-foreground">
                  {ver.label}
                </span>
                {ver.score !== undefined ? (
                  <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                    {ver.score} <Trans>pts</Trans>
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>

      {/* Checkable visual audit fixes */}
      {payload.issues.length > 0 ? (
        <div className="space-y-1.5">
          <span className="text-caption font-medium text-muted-foreground">
            <Trans>Select issues to fix surgically</Trans>
          </span>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
            {payload.issues.map((issue) => {
              const checked = checkedIssues.has(issue.id);
              const checkboxId = `openui-audit-issue-${issue.id}`;
              return (
                <label
                  key={issue.id}
                  htmlFor={checkboxId}
                  className="flex items-center justify-between gap-3 bg-card px-3 py-2.5 text-caption transition-colors hover:bg-secondary/40 cursor-pointer"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Checkbox
                      id={checkboxId}
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={(next) => {
                        setCheckedIssues((prev) => {
                          const copy = new Set(prev);
                          if (next) copy.add(issue.id);
                          else copy.delete(issue.id);
                          return copy;
                        });
                      }}
                    />
                    <span
                      className={cn(
                        "truncate",
                        checked ? "font-medium text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {issue.title}
                    </span>
                  </span>
                  {issue.category ? (
                    <Badge variant="secondary" className="shrink-0">
                      {issue.category}
                    </Badge>
                  ) : null}
                </label>
              );
            })}
          </div>
        </div>
      ) : null}

      {applySave.error ? <InlineFieldError message={errorText(applySave.error)} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
        <span className="text-caption text-muted-foreground">
          <Trans>Surgical patch only, keeps layout intact</Trans>
        </span>
        <Button
          type="button"
          size="sm"
          className="rounded-full px-4"
          disabled={disabled || selectedCount === 0}
          onClick={() => applySave.run()}
        >
          {applySave.pending ? (
            <Trans>Applying fixes…</Trans>
          ) : (
            <>
              <Trans>Fix selected</Trans> ({selectedCount})
            </>
          )}
        </Button>
      </div>
    </BuiCard>
  );
}
