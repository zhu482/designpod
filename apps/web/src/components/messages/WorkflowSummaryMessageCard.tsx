import type { ThreadMessage } from "@designpod/contracts";
import { Spinner, toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ArrowUpRight, ChevronDown, ChevronUp, GitBranch, Play, Workflow } from "lucide-react";
import { useState } from "react";
import { loomWorkflowsApi } from "../../lib/loom/loom-api-client";
import { useLoomCanvasContext, useOpenWorkflow } from "../../lib/loom/loom-canvas-navigation";
import { emitLoomWorkflowsChanged } from "../../lib/loom/loom-workflow-bridge";
import { BuiCard } from "../ai/primitives";

type WorkflowSummaryBlock = Extract<ThreadMessage["blocks"][number], { kind: "workflow_summary" }>;

export function WorkflowSummaryMessageCard({
  block,
  compact = false,
}: {
  block: WorkflowSummaryBlock;
  compact?: boolean;
}) {
  const { t } = useLingui();
  const { agentId, activeProjectId } = useLoomCanvasContext();
  const onOpenWorkflow = useOpenWorkflow();
  const [starting, setStarting] = useState(false);
  const [expanded, setExpanded] = useState(block.mode !== "updated" || !block.changedSummary);

  const handleRun = async () => {
    if (starting) return;
    setStarting(true);
    try {
      await loomWorkflowsApi.startRun(block.workflowId, {
        ...(agentId ? { agentId } : {}),
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      });
      emitLoomWorkflowsChanged(block.workflowId);
      toast.success(t`Started "${block.workflowName}"`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Failed to start workflow`);
    } finally {
      setStarting(false);
    }
  };

  const modeLabel = block.mode === "updated" ? t`Updated` : t`Saved`;

  if (compact) {
    return (
      <BuiCard data-testid="workflow-summary-card-compact" className="w-full min-w-0 px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground">
              <Workflow className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-body-sm font-semibold text-foreground">
                  {block.workflowName}
                </span>
                <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-caption text-muted-foreground tabular-nums">
                  {t`${block.stepCount} steps`}
                </span>
              </div>
              <p className="truncate text-caption text-muted-foreground">
                {block.changedSummary ||
                  (block.mode === "updated"
                    ? t`Updated on workflow canvas`
                    : t`Ready on workflow canvas`)}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={() => void handleRun()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 text-caption font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {starting ? (
              <Spinner className="size-3" />
            ) : (
              <Play className="size-3 fill-current" aria-hidden="true" />
            )}
            <span>{t`Run`}</span>
          </button>
        </div>
      </BuiCard>
    );
  }

  const hasBranches = Boolean(block.branches && block.branches.length > 0);

  return (
    <BuiCard data-testid="workflow-summary-card" className="w-full min-w-0 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground">
            <Workflow className="size-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-body-sm font-semibold text-foreground">
                {block.workflowName}
              </span>
              <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-caption font-medium text-muted-foreground">
                {modeLabel}
              </span>
            </div>
          </div>
        </div>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {t`${block.stepCount} steps`}
        </span>
      </div>

      {block.mode === "updated" && block.changedSummary ? (
        <div className="mt-2.5 rounded-lg bg-secondary/60 px-2.5 py-2 text-body-sm text-foreground">
          {block.changedSummary}
        </div>
      ) : null}

      {block.mode === "updated" && block.changedSummary && block.steps.length > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-2 inline-flex items-center gap-1 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {expanded ? (
            <>
              <ChevronUp className="size-3.5" aria-hidden="true" />
              <span>{t`Hide steps`}</span>
            </>
          ) : (
            <>
              <ChevronDown className="size-3.5" aria-hidden="true" />
              <span>{t`View all ${block.stepCount} steps`}</span>
            </>
          )}
        </button>
      ) : null}

      {expanded && block.steps.length > 0 ? (
        <div className="mt-2.5 space-y-1.5">
          {block.steps.map((step, index) => (
            <div
              key={`${step.title}-${index}`}
              className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-caption font-medium text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="truncate text-body-sm text-foreground">{step.title}</span>
                {step.change ? (
                  <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-caption font-medium text-foreground">
                    {step.change === "added" ? t`New` : t`Edited`}
                  </span>
                ) : null}
              </div>
              <span className="shrink-0 text-caption text-muted-foreground">{step.role}</span>
            </div>
          ))}

          {hasBranches ? (
            <div className="ml-2.5 mt-1 space-y-1.5 border-l border-border/80 pl-3 pt-1">
              {block.branches!.map((branch, idx) => (
                <div
                  key={`${branch.label}-${idx}`}
                  className="flex flex-wrap items-center gap-1.5 text-caption"
                >
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-secondary px-2 py-0.5 font-medium text-foreground">
                    <GitBranch className="size-3 text-muted-foreground" aria-hidden="true" />
                    <span>{branch.label}</span>
                  </span>
                  <span className="min-w-0 text-muted-foreground">{branch.steps.join(" → ")}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
        <div>
          {onOpenWorkflow ? (
            <button
              type="button"
              onClick={() => onOpenWorkflow(block.workflowId)}
              className="inline-flex items-center gap-1 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>{t`Open in Workflows`}</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          disabled={starting}
          onClick={() => void handleRun()}
          className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {starting ? (
            <Spinner className="size-3" />
          ) : (
            <Play className="size-3 fill-current" aria-hidden="true" />
          )}
          <span>{t`Run now`}</span>
        </button>
      </div>
    </BuiCard>
  );
}
