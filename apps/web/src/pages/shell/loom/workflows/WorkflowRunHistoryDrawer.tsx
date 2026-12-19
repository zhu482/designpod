import type {
  LoomWorkflowDefinition,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { useLingui } from "@lingui/react/macro";
import { CircleCheck as CheckCircle2, Clock as Clock3, History, X } from "lucide-react";
import { memo } from "react";
import { computeRunProgress, formatRelativeTime } from "./workflow-constants";

export interface WorkflowRunHistoryDrawerProps {
  workflow: LoomWorkflowDefinition;
  runs: readonly LoomWorkflowRun[];
  activeRunId: string | null;
  onSelectRun: (runId: string) => void;
  onClose: () => void;
}

export const WorkflowRunHistoryDrawer = memo(function WorkflowRunHistoryDrawer({
  workflow,
  runs,
  activeRunId,
  onSelectRun,
  onClose,
}: WorkflowRunHistoryDrawerProps) {
  const { t } = useLingui();

  return (
    <aside
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute right-0 top-0 z-40 flex h-full w-80 flex-col border-l border-border bg-card/95 p-4 shadow-xl backdrop-blur-xl"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <History className="size-4 text-foreground" />
          <h2 className="text-sm font-semibold text-foreground">{t`Run History`}</h2>
        </div>
        <button
          type="button"
          aria-label={t`Close run history`}
          onClick={onClose}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-2 overflow-y-auto">
        {runs.length === 0 ? (
          <div className="py-12 text-center text-xs text-faint-foreground">
            {t`No run history yet. Click "Run workflow" above to start.`}
          </div>
        ) : (
          runs.map((run, idx) => {
            const isViewing = run.id === activeRunId;
            const prog = computeRunProgress(workflow, run);
            return (
              <button
                key={run.id}
                type="button"
                onClick={() => onSelectRun(run.id)}
                className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-all ${
                  isViewing
                    ? "border-foreground bg-muted/70"
                    : "border-border/70 bg-card hover:bg-muted/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                    {run.status === "succeeded" ? (
                      <CheckCircle2 className="size-3.5 text-success" />
                    ) : (
                      <Clock3 className="size-3.5 text-warning" />
                    )}
                    <span>
                      {run.status === "succeeded"
                        ? t`Completed`
                        : run.status === "waiting"
                          ? t`Awaiting user approval`
                          : run.status === "running"
                            ? t`Running`
                            : run.status === "cancelled"
                              ? t`Stopped`
                              : t`Failed`}
                    </span>
                  </span>
                  <span className="text-caption text-faint-foreground tabular-nums">
                    {formatRelativeTime(run.startedAt)}
                  </span>
                </div>
                {run.triggerInput && (
                  <p className="line-clamp-2 text-caption text-muted-foreground">
                    {run.triggerInput}
                  </p>
                )}
                <div className="flex items-center justify-between text-caption text-faint-foreground tabular-nums">
                  <span>{t`Progress ${prog.completed}/${prog.total} steps`}</span>
                  <span className="font-mono">{`#${run.runNumber ?? runs.length - idx}`}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
});
