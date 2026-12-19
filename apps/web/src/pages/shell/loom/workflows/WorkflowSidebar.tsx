import type { LoomWorkflowSummary } from "@designpod/canvas-contracts/workflow-graph";
import { ListSearchInput } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Plus, Trash2, Waypoints } from "lucide-react";
import { memo } from "react";
import type { SidebarFilter } from "./workflow-constants";
import { computeRunProgress, formatRelativeTime } from "./workflow-constants";

export interface WorkflowSidebarProps {
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  filter: SidebarFilter;
  onFilterChange: (f: SidebarFilter) => void;
  waitingCount: number;
  loadingList: boolean;
  filteredSummaries: readonly LoomWorkflowSummary[];
  selectedId: string | null;
  creatingWorkflow: boolean;
  onSelectWorkflow: (id: string) => void;
  onCreateWorkflow: () => void;
  onDeleteWorkflow: (id: string, name: string) => void;
}

export const WorkflowSidebar = memo(function WorkflowSidebar({
  searchQuery,
  onSearchQueryChange,
  filter,
  onFilterChange,
  waitingCount,
  loadingList,
  filteredSummaries,
  selectedId,
  creatingWorkflow,
  onSelectWorkflow,
  onCreateWorkflow,
  onDeleteWorkflow,
}: WorkflowSidebarProps) {
  const { t } = useLingui();

  return (
    <aside className="relative z-20 flex h-full w-56 shrink-0 flex-col border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-3 flex items-center gap-1.5">
          <ListSearchInput
            query={searchQuery}
            setQuery={onSearchQueryChange}
            label={t`Search workflows`}
            placeholder={t`Search...`}
            shape="pill"
            size="sm"
            surface="card"
            className="min-w-0 flex-1"
          />
          <button
            type="button"
            disabled={creatingWorkflow}
            title={t`New workflow`}
            aria-label={t`New workflow`}
            onClick={onCreateWorkflow}
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border/70 bg-card/95 text-muted-foreground shadow-2xs transition-colors duration-120 hover:bg-background hover:text-foreground disabled:opacity-50"
          >
            <Plus className="size-3.5" />
          </button>
        </div>

        <div className="mb-3 flex items-center gap-1">
          {(
            [
              { id: "all", label: t`All` },
              { id: "running", label: t`Running` },
              { id: "waiting", label: t`Waiting` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onFilterChange(tab.id)}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full py-1 text-label font-medium transition-all ${
                  tab.id === "all" ? "px-3" : "px-2.5"
                } ${
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-card/75 text-muted-foreground hover:bg-card hover:text-foreground"
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === "waiting" && waitingCount > 0 && (
                  <span
                    className={`inline-flex size-4 items-center justify-center rounded-full font-mono text-caption ${
                      active
                        ? "bg-card/20 text-primary-foreground"
                        : "bg-warning/25 text-foreground"
                    }`}
                  >
                    {waitingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
          {loadingList ? (
            <div className="py-8 text-center text-xs text-faint-foreground">{t`Loading...`}</div>
          ) : filteredSummaries.length === 0 ? (
            <div className="py-8 text-center text-xs text-faint-foreground">
              {t`No matching workflows`}
            </div>
          ) : (
            filteredSummaries.map((item) => {
              const isActive = item.workflow.id === selectedId;
              const st = item.latestRun?.status;
              const prog = computeRunProgress(item.workflow, item.latestRun);
              const statusDotClass =
                st === "waiting"
                  ? "bg-warning"
                  : st === "running"
                    ? "bg-success animate-pulse"
                    : st === "succeeded"
                      ? "bg-success"
                      : st === "failed"
                        ? "bg-destructive"
                        : null;
              const rightBadge =
                st === "waiting"
                  ? t`Waiting`
                  : st === "running"
                    ? t`Running`
                    : item.latestRun?.finishedAt
                      ? formatRelativeTime(item.latestRun.finishedAt)
                      : "";
              const subText = item.latestRun
                ? st === "waiting"
                  ? t`Step ${prog.completed}/${prog.total} · Approval`
                  : st === "succeeded"
                    ? t`${prog.total} steps · Completed`
                    : st === "failed"
                      ? t`Step ${prog.completed}/${prog.total} · Failed`
                      : t`Step ${prog.completed}/${prog.total}`
                : t`${item.workflow.nodes.filter((n) => n.kind !== "note").length} steps · Ready`;

              return (
                <div
                  key={item.workflow.id}
                  onClick={() => onSelectWorkflow(item.workflow.id)}
                  className={`group relative flex cursor-pointer items-center gap-2.5 rounded-[20px] p-3 transition-all duration-150 ${
                    isActive ? "bg-card shadow-sm" : "hover:bg-card/60"
                  }`}
                >
                  <div className="relative shrink-0">
                    <span
                      className={`flex size-9 items-center justify-center rounded-[12px] ${
                        isActive
                          ? "bg-primary/12 text-foreground"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      <Waypoints className="size-4" />
                    </span>
                    {statusDotClass && (
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-card ${statusDotClass}`}
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-body font-semibold tracking-[-0.14px] text-foreground">
                        {item.workflow.name}
                      </span>
                      {rightBadge && (
                        <span
                          className={`shrink-0 text-caption font-medium ${
                            st === "waiting" ? "text-foreground" : "text-muted-foreground"
                          }`}
                        >
                          {rightBadge}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-label text-muted-foreground tabular-nums">
                      {subText}
                    </p>
                  </div>
                  <button
                    type="button"
                    title={t`Delete workflow`}
                    aria-label={t`Delete workflow`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteWorkflow(item.workflow.id, item.workflow.name);
                    }}
                    className="hidden size-6 shrink-0 items-center justify-center rounded-full text-faint-foreground hover:bg-destructive/15 hover:text-destructive group-hover:flex"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
});
