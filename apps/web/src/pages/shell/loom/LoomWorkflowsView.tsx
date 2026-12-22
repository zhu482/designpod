import { LoomFlowCanvasShell } from "@designpod/canvas-workbench";
import { useLingui } from "@lingui/react/macro";
import { History, Play, Plus, Square, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { MediaLightbox } from "../../../components/MediaLightbox";
import type { WorkflowComposerScope } from "../composer/workflow-focus-context";
import { ShellTopBarSlot } from "../shell-topbar-context";
import type { LoomWorkflowBotOption } from "./LoomWorkflowNodeCard";
import { LoomWorkflowFlowNode } from "./LoomWorkflowNodeCard";
import { useWorkflowEditor } from "./workflows/useWorkflowEditor";
import { WorkflowCanvasHud } from "./workflows/WorkflowCanvasHud";
import { WorkflowRunHistoryDrawer } from "./workflows/WorkflowRunHistoryDrawer";
import { WorkflowSidebar } from "./workflows/WorkflowSidebar";
import { LoomWorkflowBezierEdge } from "./workflows/workflow-constants";

export interface LoomWorkflowsViewProps {
  agentId?: string;
  projectId?: string | null;
  bots?: readonly LoomWorkflowBotOption[];
  activeModelProvider?: string | null;
  activeModelId?: string | null;
  initialWorkflowId?: string | null;
  onConsumeInitialWorkflow?: () => void;
  onOpenCanvasCard?: (target: { projectId: string; cardId: string }) => void;
  onOpenLibrary?: () => void;
  onOpenMessagingSettings?: () => void;
  floatingComposer?: ReactNode;
  onWorkflowScopeChange?: (scope: WorkflowComposerScope | null) => void;
}

const WORKFLOW_NODE_TYPES = {
  workflowNode: LoomWorkflowFlowNode,
};

const WORKFLOW_EDGE_TYPES = {
  workflow: LoomWorkflowBezierEdge,
};

export function LoomWorkflowsView({
  agentId = "default",
  projectId,
  bots = [],
  activeModelProvider,
  activeModelId,
  initialWorkflowId,
  onConsumeInitialWorkflow,
  onOpenCanvasCard,
  onOpenMessagingSettings,
  floatingComposer,
  onWorkflowScopeChange,
}: LoomWorkflowsViewProps) {
  const { t } = useLingui();
  const editor = useWorkflowEditor({
    agentId,
    projectId,
    bots,
    activeModelProvider,
    activeModelId,
    initialWorkflowId,
    onConsumeInitialWorkflow,
    onOpenCanvasCard,
    onOpenMessagingSettings,
    onWorkflowScopeChange,
  });

  const { workflow, activeRun, progress } = editor;

  return (
    <div className="relative z-10 flex h-full w-full min-w-0 overflow-hidden bg-background text-foreground">
      {/* Unified 48px Titlebar Slot for Workflows */}
      <ShellTopBarSlot owner="workflows">
        <div className="app-no-drag flex min-w-0 items-center gap-2.5">
          <span className="shrink-0 text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground whitespace-nowrap">
            {t`Workflows`}
          </span>
          {workflow ? (
            <div className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="text-border">
                /
              </span>
              <input
                type="text"
                value={editor.titleDraft}
                onChange={(e) => editor.setTitleDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = editor.titleDraft.trim();
                  if (trimmed && trimmed !== workflow.name) {
                    editor.scheduleSave({ ...workflow, name: trimmed }, true);
                  } else {
                    editor.setTitleDraft(workflow.name);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                }}
                className="h-8 min-w-[120px] max-w-[280px] truncate rounded-full border border-transparent bg-transparent px-2.5 text-body-sm font-medium text-foreground transition-colors hover:bg-secondary/90 focus:border-border focus:bg-card focus:outline-none"
              />
              {editor.savingStatus === "saving" && (
                <span className="text-caption text-muted-foreground whitespace-nowrap">
                  {t`Saving...`}
                </span>
              )}
              {editor.savingStatus === "saved" && (
                <span className="text-caption text-muted-foreground whitespace-nowrap">
                  {t`Saved`}
                </span>
              )}
            </div>
          ) : (
            <span className="text-label text-muted-foreground whitespace-nowrap">
              {t`Select or create a workflow`}
            </span>
          )}
        </div>

        {workflow ? (
          <div className="app-no-drag flex shrink-0 items-center gap-2">
            <div className="inline-flex h-8 items-center gap-1.5 rounded-full bg-secondary/80 px-3 text-label">
              <span
                className={`size-1.5 rounded-full ${
                  activeRun?.status === "waiting"
                    ? "bg-warning"
                    : activeRun?.status === "running"
                      ? "bg-success animate-pulse"
                      : activeRun?.status === "succeeded"
                        ? "bg-success"
                        : activeRun?.status === "failed"
                          ? "bg-destructive"
                          : "bg-muted-foreground/50"
                }`}
              />
              <span
                className={`font-medium whitespace-nowrap ${
                  activeRun?.status === "succeeded" || activeRun?.status === "running"
                    ? "text-success"
                    : activeRun?.status === "failed"
                      ? "text-destructive"
                      : "text-foreground"
                }`}
              >
                {activeRun
                  ? activeRun.status === "waiting"
                    ? t`Waiting`
                    : activeRun.status === "running"
                      ? t`Running`
                      : activeRun.status === "succeeded"
                        ? t`Completed`
                        : activeRun.status === "failed"
                          ? t`Failed`
                          : t`Stopped`
                  : t`Ready`}
              </span>
              <span className="whitespace-nowrap text-muted-foreground tabular-nums">
                {activeRun
                  ? t`Step ${progress.completed}/${progress.total}`
                  : t`${progress.total} steps`}
              </span>
            </div>

            <button
              type="button"
              onClick={() => editor.setHistoryOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                editor.historyOpen
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <History className="size-3.5" />
              <span>{t`History ${editor.runs.length}`}</span>
            </button>

            {activeRun?.status === "running" ? (
              <button
                type="button"
                disabled={editor.stoppingRun}
                onClick={() => void editor.handleStopRun()}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-60"
              >
                <Square className="size-3 fill-current" />
                <span>{t`Stop run`}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={editor.startingRun}
                onClick={() => void editor.handleRunWorkflow()}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 disabled:opacity-60"
              >
                <Play className="size-3 fill-current" />
                <span>{t`Run workflow`}</span>
              </button>
            )}
          </div>
        ) : (
          <div />
        )}
      </ShellTopBarSlot>

      <WorkflowSidebar
        searchQuery={editor.searchQuery}
        onSearchQueryChange={editor.setSearchQuery}
        filter={editor.filter}
        onFilterChange={editor.setFilter}
        waitingCount={editor.waitingCount}
        loadingList={editor.loadingList}
        filteredSummaries={editor.filteredSummaries}
        selectedId={editor.selectedId}
        creatingWorkflow={editor.creatingWorkflow}
        onSelectWorkflow={editor.setSelectedId}
        onCreateWorkflow={() => void editor.handleCreateWorkflow()}
        onDeleteWorkflow={(id, name) => void editor.handleDeleteWorkflow(id, name)}
      />

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <main
          className={`rk-loom-root rk-loom-stage relative !h-auto flex-1 overflow-hidden transition-colors duration-200 ${
            editor.canvasTone === "warm-gray"
              ? "bg-secondary/60"
              : editor.canvasTone === "cool-gray"
                ? "bg-muted/50"
                : "bg-background"
          }`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
          >
            <div className="absolute -top-24 left-1/3 size-96 rounded-full bg-primary/8 blur-3xl" />
            <div className="absolute bottom-0 right-1/4 size-96 rounded-full bg-warning/10 blur-3xl" />
          </div>

          {!editor.loadingList && !workflow ? (
            <div
              data-testid="workflows-empty-state"
              className="relative z-10 flex h-full w-full items-center justify-center px-6 lg:pr-[220px]"
            >
              <div className="flex max-w-sm flex-col items-center text-center">
                <span className="mb-3 flex size-11 items-center justify-center rounded-2xl border border-border/70 bg-card text-foreground shadow-2xs">
                  <Workflow className="size-5" aria-hidden="true" />
                </span>
                <h2 className="text-body font-semibold text-foreground">
                  {editor.totalWorkflowCount === 0
                    ? t`Build your first workflow`
                    : t`Select or create a workflow`}
                </h2>
                <p className="mt-1.5 text-body-sm text-muted-foreground">
                  {t`Start from a blank canvas, or tell the assistant on the right what steps you want to automate.`}
                </p>
                <button
                  type="button"
                  disabled={editor.creatingWorkflow}
                  onClick={() => void editor.handleCreateWorkflow()}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-label font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>{t`New blank workflow`}</span>
                </button>
              </div>
            </div>
          ) : null}

          {workflow && (
            <div className="relative z-10 h-full w-full">
              <LoomFlowCanvasShell
                nodes={editor.flowNodes}
                edges={editor.flowEdges}
                nodeTypes={WORKFLOW_NODE_TYPES}
                edgeTypes={WORKFLOW_EDGE_TYPES}
                interactionMode={editor.toolMode === "hand" ? "hand" : "pointer"}
                background={editor.canvasBackground}
                showMiniMap={editor.minimapOpen}
                onMiniMapOpenChange={editor.setMinimapOpen}
                className="loom-wf-canvas !bg-transparent"
                apiRef={editor.canvasApiRef}
                onNodesChange={editor.handleNodesChange}
                onEdgesChange={editor.handleEdgesChange}
                onNodeDragStop={editor.handleNodeDragStop}
                onConnect={editor.handleConnect}
                onPaneClick={() => {
                  editor.setSelectedNodeIds([]);
                  editor.setSelectedEdgeIds([]);
                  editor.setOpenHudMenu("none");
                }}
                onNodeClick={(_, n) => {
                  editor.setSelectedNodeIds([n.id]);
                  editor.setSelectedEdgeIds([]);
                }}
                onEdgeClick={(_, e) => {
                  editor.setSelectedEdgeIds([e.id]);
                  editor.setSelectedNodeIds([]);
                }}
                onZoomChange={editor.handleZoomChange}
                onDeleteSelected={editor.handleDeleteSelected}
              />
            </div>
          )}

          {workflow && (
            <WorkflowCanvasHud
              openHudMenu={editor.openHudMenu}
              onOpenHudMenuChange={editor.setOpenHudMenu}
              minimapOpen={editor.minimapOpen}
              onToggleMinimap={() => editor.setMinimapOpen((v) => !v)}
              zoomLabelRef={editor.zoomLabelRef}
              canvasApiRef={editor.canvasApiRef}
              canUndo={editor.wfHistoryState.canUndo}
              canRedo={editor.wfHistoryState.canRedo}
              onUndo={() => editor.stepWorkflowHistory(false)}
              onRedo={() => editor.stepWorkflowHistory(true)}
              onFitView={editor.handleFitView}
              onAutoLayout={editor.handleAutoLayout}
              canvasBackground={editor.canvasBackground}
              onCanvasBackgroundChange={editor.setCanvasBackground}
              canvasTone={editor.canvasTone}
              onCanvasToneChange={editor.setCanvasTone}
              toolMode={editor.toolMode}
              onToolModeChange={editor.setToolMode}
              pickerSearch={editor.pickerSearch}
              onPickerSearchChange={editor.setPickerSearch}
              nodeSearchQuery={editor.nodeSearchQuery}
              onNodeSearchQueryChange={editor.setNodeSearchQuery}
              nodes={workflow.nodes}
              onAddNode={editor.handleAddNode}
              onLocateNode={editor.handleLocateNode}
            />
          )}

          {editor.historyOpen && workflow && (
            <WorkflowRunHistoryDrawer
              workflow={workflow}
              runs={editor.runs}
              activeRunId={activeRun?.id ?? null}
              onSelectRun={editor.setActiveRunId}
              onClose={() => editor.setHistoryOpen(false)}
            />
          )}
          {floatingComposer}
        </main>
      </div>

      <MediaLightbox
        open={Boolean(editor.previewImage)}
        onClose={() => editor.setPreviewImage(null)}
        title={editor.previewImage?.title ?? t`Image preview`}
        downloadHref={editor.previewImage?.url}
        downloadFilename={editor.previewImage?.title}
        closeLabel={t`Close preview`}
      >
        {editor.previewImage ? (
          <img
            src={editor.previewImage.url}
            alt={editor.previewImage.title}
            data-lightbox-keep=""
            className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
          />
        ) : null}
      </MediaLightbox>
      {editor.confirmDialog}
    </div>
  );
}
