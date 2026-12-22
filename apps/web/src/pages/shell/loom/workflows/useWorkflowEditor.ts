import type {
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowRun,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
import type {
  FlowConnection,
  FlowEdgeChange,
  FlowNode,
  FlowNodeChange,
  LoomFlowCanvasApi,
} from "@designpod/canvas-workbench";
import { toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../../../components/ConfirmDialog";
import { loomPersonalAssetsApi, loomWorkflowsApi } from "../../../../lib/loom/loom-api-client";
import {
  DESIGNPOD_WORKFLOWS_CHANGED_EVENT,
  emitLoomWorkflowsChanged,
} from "../../../../lib/loom/loom-workflow-bridge";
import { subscribeLoomWorkflowsChanged } from "../../../../lib/query/space-changes";
import type { WorkflowComposerScope } from "../../composer/workflow-focus-context";
import { normalizeConditionRoutes } from "../LoomWorkflowConditionCard";
import type { LoomWorkflowBotOption } from "../LoomWorkflowNodeCard";
import { useWorkflowResources } from "./useWorkflowResources";
import { useWorkflowSaveAndHistory } from "./useWorkflowSaveAndHistory";
import type { WorkflowHudMenu } from "./WorkflowCanvasHud";
import type { NodePaletteEntry, SidebarFilter } from "./workflow-constants";
import {
  buildAutoLayoutPositions,
  buildStarterWorkflowCreateInput,
  computeRunProgress,
  hasCrampedNodeOverlap,
} from "./workflow-constants";
import { buildWorkflowFlowEdges, buildWorkflowFlowNodes } from "./workflow-flow-elements";

export interface UseWorkflowEditorOptions {
  agentId: string;
  projectId?: string | null;
  bots: readonly LoomWorkflowBotOption[];
  activeModelProvider?: string | null;
  activeModelId?: string | null;
  initialWorkflowId?: string | null;
  onConsumeInitialWorkflow?: () => void;
  onOpenCanvasCard?: (target: { projectId: string; cardId: string }) => void;
  onOpenMessagingSettings?: () => void;
  onWorkflowScopeChange?: (scope: WorkflowComposerScope | null) => void;
}

export function useWorkflowEditor({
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
}: UseWorkflowEditorOptions) {
  const { t, i18n } = useLingui();
  const [summaries, setSummaries] = useState<LoomWorkflowSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<LoomWorkflowDefinition | null>(null);
  const [runs, setRuns] = useState<LoomWorkflowRun[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<SidebarFilter>("all");
  const [titleDraft, setTitleDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [creatingWorkflow, setCreatingWorkflow] = useState(false);
  const [startingRun, setStartingRun] = useState(false);
  const [stoppingRun, setStoppingRun] = useState(false);

  const canvasApiRef = useRef<LoomFlowCanvasApi | null>(null);
  const workflowRef = useRef<LoomWorkflowDefinition | null>(null);
  workflowRef.current = workflow;
  const zoomLabelRef = useRef<HTMLButtonElement | null>(null);
  const handleZoomChange = useCallback((nextZoom: number) => {
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(nextZoom * 100)}%`;
    }
  }, []);

  const [toolMode, setToolMode] = useState<"select" | "hand">("select");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [openHudMenu, setOpenHudMenu] = useState<WorkflowHudMenu>("none");
  const [pickerSearch, setPickerSearch] = useState("");
  const [nodeSearchQuery, setNodeSearchQuery] = useState("");
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [canvasBackground, setCanvasBackground] = useState<"dots" | "grid" | "none">("dots");
  const [canvasTone, setCanvasTone] = useState<"default" | "warm-gray" | "cool-gray">("default");
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  const resources = useWorkflowResources({
    activeModelProvider,
    activeModelId,
  });

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-loom-hud-popover]")) return;
      setOpenHudMenu("none");
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "v") setToolMode("select");
      else if (key === "h") setToolMode("hand");
      else if (event.key === "Escape") setOpenHudMenu("none");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const detailRequestSeqRef = useRef(0);
  const summariesHydratedRef = useRef(false);
  const summariesRef = useRef<LoomWorkflowSummary[]>(summaries);
  summariesRef.current = summaries;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const selfEmitCountRef = useRef(0);
  const loadWorkflowDetailRef = useRef<
    ((wfId: string, options?: { preserveSelection?: boolean }) => Promise<void>) | null
  >(null);

  const notifyWorkflowChanged = useCallback((workflowId?: string | null) => {
    selfEmitCountRef.current += 1;
    try {
      emitLoomWorkflowsChanged(workflowId);
    } finally {
      selfEmitCountRef.current = Math.max(0, selfEmitCountRef.current - 1);
    }
  }, []);

  const persistence = useWorkflowSaveAndHistory({
    workflow,
    workflowRef,
    setWorkflow,
    setSummaries,
    setTitleDraft,
    setSelectedNodeIds,
    setSelectedEdgeIds,
    selectedIdRef,
    mountedRef,
    notifyWorkflowChanged,
    onConflictReload: (wfId) => {
      void loadWorkflowDetailRef.current?.(wfId, { preserveSelection: true });
    },
  });
  const {
    savingStatus,
    wfHistoryState,
    pendingWorkflowRef,
    clearPendingSaveTimer,
    recordServerRevision,
    clearSavedStateForDeleted,
    hasDirtyLocalEdits,
    flushOtherWorkflowIfPending,
    flushPendingSaveNow,
    scheduleSave,
    stepWorkflowHistory,
  } = persistence;

  const activeRun = useMemo(() => {
    if (activeRunId) return runs.find((r) => r.id === activeRunId) ?? runs[0] ?? null;
    return runs[0] ?? null;
  }, [runs, activeRunId]);

  const selectedWorkflowNode = useMemo(() => {
    if (!workflow || selectedNodeIds.length !== 1) return null;
    return workflow.nodes.find((n) => n.id === selectedNodeIds[0]) ?? null;
  }, [selectedNodeIds, workflow]);

  const clearSelectedWorkflowNode = useCallback(() => setSelectedNodeIds([]), []);

  const workflowScopeKey = workflow
    ? `${workflow.id}:${workflow.revision ?? 0}:${workflow.updatedAt ?? 0}:${workflow.name}:${workflow.nodes.length}:${workflow.edges.length}:${selectedWorkflowNode?.id ?? ""}:${selectedWorkflowNode?.title ?? ""}:${activeRun?.id ?? ""}:${activeRun?.status ?? ""}`
    : "";

  useEffect(() => {
    if (!onWorkflowScopeChange) return;
    onWorkflowScopeChange({
      workflow: workflowRef.current,
      selectedNode:
        workflowRef.current && selectedNodeIds.length === 1
          ? (workflowRef.current.nodes.find((n) => n.id === selectedNodeIds[0]) ?? null)
          : null,
      latestRun: activeRun,
      onClearSelectedNode: clearSelectedWorkflowNode,
    });
  }, [
    activeRun,
    clearSelectedWorkflowNode,
    onWorkflowScopeChange,
    selectedNodeIds,
    workflowScopeKey,
  ]);

  useEffect(() => {
    return () => {
      onWorkflowScopeChange?.(null);
    };
  }, [onWorkflowScopeChange]);

  const refreshSummaries = useCallback(
    async (
      selectFallbackId?: string,
      options?: { autoSelectNew?: boolean },
    ): Promise<{ newlyCreatedId: string | null }> => {
      try {
        const prevIds = new Set(summariesRef.current.map((s) => s.workflow.id));
        const wasHydrated = summariesHydratedRef.current;
        const res = await loomWorkflowsApi.list();
        summariesHydratedRef.current = true;
        setSummaries(res.workflows);
        const newlyCreatedId =
          wasHydrated && options?.autoSelectNew && !selectFallbackId
            ? (res.workflows.find((s) => !prevIds.has(s.workflow.id))?.workflow.id ?? null)
            : null;
        setSelectedId((prev) => {
          if (selectFallbackId) return selectFallbackId;
          if (newlyCreatedId) return newlyCreatedId;
          if (prev && res.workflows.some((s) => s.workflow.id === prev)) return prev;
          return res.workflows[0]?.workflow.id ?? null;
        });
        return { newlyCreatedId };
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t`Failed to load workflows`);
        return { newlyCreatedId: null };
      } finally {
        setLoadingList(false);
      }
    },
    [t],
  );

  const loadWorkflowDetail = useCallback(
    async (wfId: string, options?: { preserveSelection?: boolean }) => {
      flushOtherWorkflowIfPending(wfId);
      const seq = ++detailRequestSeqRef.current;
      try {
        const res = await loomWorkflowsApi.get(wfId);
        if (detailRequestSeqRef.current !== seq) return;
        let loadedWorkflow = res.workflow;
        recordServerRevision(loadedWorkflow.id, loadedWorkflow.revision);
        if (loadedWorkflow.nodes.length >= 2 && hasCrampedNodeOverlap(loadedWorkflow.nodes)) {
          const posMap = buildAutoLayoutPositions(loadedWorkflow.nodes, loadedWorkflow.edges);
          loadedWorkflow = {
            ...loadedWorkflow,
            nodes: loadedWorkflow.nodes.map((n) => ({
              ...n,
              position: posMap[n.id] ?? n.position,
            })),
          };
          void loomWorkflowsApi
            .update(loadedWorkflow.id, {
              name: loadedWorkflow.name,
              description: loadedWorkflow.description,
              nodes: loadedWorkflow.nodes,
              edges: loadedWorkflow.edges,
              expectedRevision: loadedWorkflow.revision,
            })
            .then((saved) => {
              recordServerRevision(saved.workflow.id, saved.workflow.revision);
              if (workflowRef.current?.id === saved.workflow.id) {
                workflowRef.current = saved.workflow;
                setWorkflow(saved.workflow);
              }
            })
            .catch(() => {});
        }
        if (pendingWorkflowRef.current?.id === wfId) clearPendingSaveTimer();
        workflowRef.current = loadedWorkflow;
        setWorkflow(loadedWorkflow);
        setTitleDraft(loadedWorkflow.name);
        setRuns(res.runs);
        setActiveRunId(res.runs[0]?.id ?? null);
        if (options?.preserveSelection) {
          const validIds = new Set(loadedWorkflow.nodes.map((n) => n.id));
          setSelectedNodeIds((prev) => prev.filter((id) => validIds.has(id)));
        } else {
          setSelectedNodeIds([]);
          setSelectedEdgeIds([]);
        }
      } catch (err) {
        if (detailRequestSeqRef.current !== seq) return;
        toast.error(err instanceof Error ? err.message : t`Failed to load workflow details`);
      }
    },
    [
      clearPendingSaveTimer,
      flushOtherWorkflowIfPending,
      pendingWorkflowRef,
      recordServerRevision,
      t,
    ],
  );
  loadWorkflowDetailRef.current = loadWorkflowDetail;

  useEffect(() => {
    void refreshSummaries();
  }, [refreshSummaries]);

  useEffect(() => {
    const onExternalWorkflowsChanged = (event: Event) => {
      if (selfEmitCountRef.current > 0) return;
      const explicitId = (event as CustomEvent<{ workflowId?: string | null }>).detail?.workflowId;
      void (async () => {
        try {
          const prevIds = new Set(summariesRef.current.map((s) => s.workflow.id));
          const res = await loomWorkflowsApi.list();
          setSummaries(res.workflows);
          const currentId = selectedIdRef.current;

          const newlyCreated = res.workflows.find((s) => !prevIds.has(s.workflow.id))?.workflow.id;
          const targetId =
            (explicitId && res.workflows.some((s) => s.workflow.id === explicitId)
              ? explicitId
              : null) ??
            newlyCreated ??
            (currentId && res.workflows.some((s) => s.workflow.id === currentId)
              ? currentId
              : (res.workflows[0]?.workflow.id ?? null));

          if (!targetId) {
            clearPendingSaveTimer();
            setSelectedId(null);
            setWorkflow(null);
            setRuns([]);
            setActiveRunId(null);
            return;
          }

          if (targetId !== currentId) {
            flushOtherWorkflowIfPending(targetId);
            setSelectedId(targetId);
            window.setTimeout(() => canvasApiRef.current?.fitView({ padding: 0.18 }), 120);
          } else if (!hasDirtyLocalEdits(targetId)) {
            await loadWorkflowDetail(targetId, { preserveSelection: true });
          }
        } catch {
          // Non-fatal background refresh
        }
      })();
    };
    window.addEventListener(DESIGNPOD_WORKFLOWS_CHANGED_EVENT, onExternalWorkflowsChanged);
    return () => {
      window.removeEventListener(DESIGNPOD_WORKFLOWS_CHANGED_EVENT, onExternalWorkflowsChanged);
    };
  }, [clearPendingSaveTimer, flushOtherWorkflowIfPending, hasDirtyLocalEdits, loadWorkflowDetail]);

  useEffect(() => {
    if (!initialWorkflowId) return;
    setSelectedId(initialWorkflowId);
    onConsumeInitialWorkflow?.();
  }, [initialWorkflowId, onConsumeInitialWorkflow]);

  useEffect(() => {
    if (selectedId) {
      void loadWorkflowDetail(selectedId);
    } else {
      setWorkflow(null);
      setRuns([]);
      setActiveRunId(null);
    }
  }, [selectedId, loadWorkflowDetail]);

  const fittedWorkflowIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!workflow || fittedWorkflowIdRef.current === workflow.id) return;
    fittedWorkflowIdRef.current = workflow.id;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        canvasApiRef.current?.fitView({
          padding: 0.12,
          minZoom: 0.72,
          maxZoom: 0.96,
          duration: 180,
        });
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [workflow?.id]);

  // Live push sync via SpaceChangeKind("loomWorkflows") over notifications.subscribe + window focus catch-up (zero polling).
  const activeRunRef = useRef<LoomWorkflowRun | null>(activeRun);
  activeRunRef.current = activeRun;

  useEffect(() => {
    let inFlight = false;
    let pendingAgain = false;

    const syncFromServer = () => {
      if (inFlight) {
        pendingAgain = true;
        return;
      }
      inFlight = true;
      void (async () => {
        try {
          const currentRun = activeRunRef.current;
          const currentWfId = selectedIdRef.current;
          const isLiveRun =
            Boolean(currentRun && currentWfId && currentRun.workflowId === currentWfId) &&
            (currentRun?.status === "running" || currentRun?.status === "waiting");
          if (isLiveRun && currentRun && currentWfId) {
            const wasRunning = currentRun.status === "running";
            const { run } = await loomWorkflowsApi.getRun(currentRun.id);
            if (mountedRef.current && selectedIdRef.current === currentWfId) {
              setRuns((prev) => {
                const exists = prev.some((r) => r.id === run.id);
                return exists ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev];
              });
              if (wasRunning && run.status !== "running") {
                void refreshSummaries();
                void loomWorkflowsApi.listRuns(currentWfId).then((r) => {
                  if (mountedRef.current && selectedIdRef.current === currentWfId) setRuns(r.runs);
                });
                if (
                  Object.values(run.stepRuns).some(
                    (step) =>
                      step.status === "succeeded" && (step.outputCanvasCardId || step.outputPath),
                  )
                ) {
                  window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
                }
              }
            }
          } else {
            const { newlyCreatedId } = await refreshSummaries(undefined, { autoSelectNew: true });
            if (!newlyCreatedId && currentWfId && !hasDirtyLocalEdits(currentWfId)) {
              await loadWorkflowDetail(currentWfId, { preserveSelection: true });
            }
          }
        } catch {
          // Non-fatal push sync error
        } finally {
          inFlight = false;
          if (pendingAgain && mountedRef.current) {
            pendingAgain = false;
            syncFromServer();
          }
        }
      })();
    };

    const unsubscribeSpace = subscribeLoomWorkflowsChanged(syncFromServer);
    const onFocus = () => {
      if (
        activeRunRef.current?.status === "running" ||
        activeRunRef.current?.status === "waiting"
      ) {
        syncFromServer();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubscribeSpace();
      window.removeEventListener("focus", onFocus);
    };
  }, [hasDirtyLocalEdits, loadWorkflowDetail, refreshSummaries]);

  const handleUploadNodeAssets = async (nodeId: string, files: File[]) => {
    if (!workflowRef.current || files.length === 0) return;
    try {
      const uploadedIds: string[] = [];
      for (const file of files) {
        const buf = await file.arrayBuffer();
        const created = await loomPersonalAssetsApi.createFromBytes({
          name: file.name,
          mime: file.type || "application/octet-stream",
          bytes: new Uint8Array(buf),
        });
        uploadedIds.push(created.id);
      }
      await resources.refreshAssets();
      const latestWorkflow = workflowRef.current;
      if (!latestWorkflow) return;
      const targetNode = latestWorkflow.nodes.find((n) => n.id === nodeId);
      if (!targetNode) return;
      const existingIds = Array.isArray(targetNode.config.assetIds)
        ? (targetNode.config.assetIds as unknown[]).filter(
            (x): x is string => typeof x === "string",
          )
        : [];
      const mergedIds = Array.from(new Set([...existingIds, ...uploadedIds]));
      scheduleSave(
        {
          ...latestWorkflow,
          nodes: latestWorkflow.nodes.map((n) =>
            n.id === nodeId ? { ...n, config: { ...n.config, assetIds: mergedIds } } : n,
          ),
        },
        true,
      );
      toast.success(t`Uploaded and bound ${uploadedIds.length} asset(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to upload assets`);
    }
  };

  const handleCreateWorkflow = async () => {
    if (creatingWorkflow) return;
    setCreatingWorkflow(true);
    try {
      const res = await loomWorkflowsApi.create(
        buildStarterWorkflowCreateInput(summaries.length + 1, (d) => i18n._(d)),
      );
      await refreshSummaries(res.workflow.id);
      notifyWorkflowChanged(res.workflow.id);
      toast.success(t`Workflow created`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to create workflow`);
    } finally {
      if (mountedRef.current) setCreatingWorkflow(false);
    }
  };

  const { confirm, dialog: confirmDialog } = useConfirm();

  const handleDeleteWorkflow = async (id: string, name: string) => {
    const ok = await confirm({
      title: t`Delete workflow "${name}"?`,
      description: t`This workflow and its run history will be permanently removed and cannot be recovered.`,
      confirmLabel: t`Delete`,
    });
    if (!ok) return;
    clearSavedStateForDeleted(id);
    try {
      await loomWorkflowsApi.remove(id);
      notifyWorkflowChanged(id);
      toast.success(t`Workflow deleted`);
      await refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to delete workflow`);
    }
  };

  const handleRunWorkflow = async (overrideTriggerInput?: string) => {
    const currentWf = workflowRef.current;
    if (!currentWf || startingRun) return;
    setStartingRun(true);
    try {
      const savedOk = await flushPendingSaveNow();
      if (!savedOk) return;
      const latestWf = workflowRef.current ?? currentWf;
      const triggerNode = latestWf.nodes.find((n) => n.kind === "trigger");
      const defaultInput =
        typeof triggerNode?.config.defaultInput === "string"
          ? triggerNode.config.defaultInput
          : undefined;
      const { run } = await loomWorkflowsApi.startRun(latestWf.id, {
        triggerInput: overrideTriggerInput ?? defaultInput,
        agentId,
        ...(projectId ? { projectId } : {}),
      });
      setRuns((prev) => [run, ...prev]);
      setActiveRunId(run.id);
      void refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to start workflow`);
    } finally {
      if (mountedRef.current) setStartingRun(false);
    }
  };

  const handleStopRun = async () => {
    if (!activeRun || stoppingRun) return;
    setStoppingRun(true);
    try {
      const { run } = await loomWorkflowsApi.cancelRun(activeRun.id);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      toast.success(t`Current run stopped`);
      void refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to stop run`);
    } finally {
      if (mountedRef.current) setStoppingRun(false);
    }
  };

  const handleRerunStep = async (nodeId: string) => {
    if (!activeRun) return;
    try {
      const savedOk = await flushPendingSaveNow();
      if (!savedOk) return;
      const { run } = await loomWorkflowsApi.rerunStep(activeRun.id, nodeId, true);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      toast.success(t`Rerunning from this step`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to rerun step`);
    }
  };

  const handleSubmitApproval = async (nodeId: string, input: LoomWorkflowApprovalSubmitInput) => {
    if (!activeRun) return;
    try {
      const savedOk = await flushPendingSaveNow();
      if (!savedOk) return;
      const { run } = await loomWorkflowsApi.submitApproval(activeRun.id, nodeId, input);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      void refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to submit approval`);
    }
  };

  const handleAddNode = useCallback(
    (entry: NodePaletteEntry) => {
      const current = workflowRef.current;
      if (!current) return;
      const center = canvasApiRef.current?.getViewportCenterFlowPosition() ?? { x: 440, y: 280 };
      const offset = (current.nodes.length % 5) * 26;
      const newNode: LoomWorkflowNode = {
        id: `n-${entry.kind}-${Date.now().toString(36)}`,
        kind: entry.kind,
        title: i18n._(entry.label),
        subtitle: i18n._(entry.subtitle),
        position: { x: Math.round(center.x - 130 + offset), y: Math.round(center.y - 80 + offset) },
        config: structuredClone(entry.buildDefaultConfig((d) => i18n._(d))),
      };
      scheduleSave({ ...current, nodes: [...current.nodes, newNode] }, true);
      setSelectedNodeIds([newNode.id]);
      setSelectedEdgeIds([]);
      setOpenHudMenu("none");
      setPickerSearch("");
    },
    [i18n, scheduleSave],
  );

  const handleAutoLayout = useCallback(() => {
    const current = workflowRef.current;
    if (!current) return;
    const posMap = buildAutoLayoutPositions(current.nodes, current.edges);
    scheduleSave(
      {
        ...current,
        nodes: current.nodes.map((n) => ({ ...n, position: posMap[n.id] ?? n.position })),
      },
      true,
    );
    window.requestAnimationFrame(() => {
      canvasApiRef.current?.fitView({ padding: 0.14, maxZoom: 1, duration: 220 });
    });
    toast.success(t`Node layout auto-arranged`);
  }, [scheduleSave, t]);

  const handleFitView = useCallback(() => {
    canvasApiRef.current?.fitView({ padding: 0.14, maxZoom: 1, duration: 220 });
  }, []);

  const handleLocateNode = useCallback((nodeId: string) => {
    canvasApiRef.current?.focusNode(nodeId);
    setSelectedNodeIds([nodeId]);
    setSelectedEdgeIds([]);
    setOpenHudMenu("none");
  }, []);

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const current = workflowRef.current;
      if (!current) return;
      scheduleSave({ ...current, edges: current.edges.filter((e) => e.id !== edgeId) }, true);
      setSelectedEdgeIds((prev) => prev.filter((id) => id !== edgeId));
    },
    [scheduleSave],
  );

  const handleNodesChange = useCallback((changes: FlowNodeChange[]) => {
    const selectMap = new Map<string, boolean>();
    for (const ch of changes) {
      if (ch.type === "select") selectMap.set(ch.id, ch.selected);
    }
    if (selectMap.size > 0) {
      setSelectedNodeIds((prev) => {
        const next = new Set(prev);
        for (const [id, selected] of selectMap.entries()) {
          if (selected) next.add(id);
          else next.delete(id);
        }
        return Array.from(next);
      });
    }
  }, []);

  const handleEdgesChange = useCallback((changes: FlowEdgeChange[]) => {
    const selectMap = new Map<string, boolean>();
    for (const ch of changes) {
      if (ch.type === "select") selectMap.set(ch.id, ch.selected);
    }
    if (selectMap.size > 0) {
      setSelectedEdgeIds((prev) => {
        const next = new Set(prev);
        for (const [id, selected] of selectMap.entries()) {
          if (selected) next.add(id);
          else next.delete(id);
        }
        return Array.from(next);
      });
    }
  }, []);

  const handleNodeDragStop = useCallback(
    (_event: React.MouseEvent, draggedNode: FlowNode, draggedNodes: FlowNode[]) => {
      const current = workflowRef.current;
      if (!current) return;
      const updates = new Map<string, { x: number; y: number }>();
      for (const moved of draggedNodes.length > 0 ? draggedNodes : [draggedNode]) {
        updates.set(moved.id, { x: Math.round(moved.position.x), y: Math.round(moved.position.y) });
      }
      scheduleSave(
        {
          ...current,
          nodes: current.nodes.map((n) => {
            const nextPos = updates.get(n.id);
            return nextPos ? { ...n, position: nextPos } : n;
          }),
        },
        false,
        { mergeKey: "" },
      );
    },
    [scheduleSave],
  );

  const handleDeleteSelected = useCallback(
    ({ nodeIds, edgeIds }: { nodeIds: string[]; edgeIds: string[] }) => {
      const current = workflowRef.current;
      if (!current || (nodeIds.length === 0 && edgeIds.length === 0)) return;
      const removeNodes = new Set(nodeIds);
      const removeEdges = new Set(edgeIds);
      scheduleSave(
        {
          ...current,
          nodes: current.nodes.filter((n) => !removeNodes.has(n.id)),
          edges: current.edges.filter(
            (e) =>
              !removeEdges.has(e.id) && !removeNodes.has(e.source) && !removeNodes.has(e.target),
          ),
        },
        true,
      );
      setSelectedNodeIds([]);
      setSelectedEdgeIds([]);
    },
    [scheduleSave],
  );

  const handleConnect = useCallback(
    (connection: FlowConnection) => {
      const current = workflowRef.current;
      const sourceId = connection.source;
      const targetId = connection.target;
      if (!current || !sourceId || !targetId || sourceId === targetId) return;
      const dstNode = current.nodes.find((n) => n.id === targetId);
      if (!dstNode || dstNode.kind === "trigger" || dstNode.kind === "note") return;

      const srcNode = current.nodes.find((n) => n.id === sourceId);
      const isCondition = srcNode?.kind === "condition";
      const existingBranches = current.edges.filter((e) => e.source === sourceId);
      let branch: string | undefined;
      let label: string | undefined;
      if (isCondition && srcNode) {
        const routes = normalizeConditionRoutes(srcNode.config.routes);
        const handleId =
          typeof connection.sourceHandle === "string" && connection.sourceHandle.trim().length > 0
            ? connection.sourceHandle.trim()
            : undefined;
        if (handleId === "default") {
          branch = "default";
          label = t`Default`;
        } else {
          const matchedByHandle = handleId ? routes.find((r) => r.id === handleId) : undefined;
          const chosen =
            matchedByHandle ??
            routes.find((r) => !existingBranches.some((e) => e.branch === r.id)) ??
            routes[0]!;
          branch = chosen.id;
          label = chosen.label || chosen.id;
        }
      }

      const exists = current.edges.some(
        (e) =>
          e.source === sourceId && e.target === targetId && (!isCondition || e.branch === branch),
      );
      if (exists) return;

      const newEdge: LoomWorkflowEdge = {
        id: `e-${sourceId}-${targetId}-${Date.now().toString(36)}`,
        source: sourceId,
        target: targetId,
        ...(branch ? { branch, ...(label ? { label } : {}) } : {}),
      };
      scheduleSave({ ...current, edges: [...current.edges, newEdge] }, true);
    },
    [scheduleSave, t],
  );

  const filteredSummaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summaries.filter((item) => {
      const st = item.latestRun?.status;
      if (filter === "running" && st !== "running") return false;
      if (filter === "waiting" && st !== "waiting") return false;
      if (q) {
        return (
          item.workflow.name.toLowerCase().includes(q) ||
          item.workflow.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [summaries, filter, searchQuery]);

  const waitingCount = useMemo(
    () => summaries.filter((s) => s.latestRun?.status === "waiting").length,
    [summaries],
  );
  const progress = computeRunProgress(workflow, activeRun);
  const selectedNodeSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedEdgeSet = useMemo(() => new Set(selectedEdgeIds), [selectedEdgeIds]);

  const nodeActionsRef = useRef({
    handleRunWorkflow,
    handleRerunStep,
    handleSubmitApproval,
    handleUploadNodeAssets,
    onOpenCanvasCard,
    onOpenMessagingSettings,
    projectId,
    activeRunProjectId: activeRun?.projectId,
  });
  nodeActionsRef.current = {
    handleRunWorkflow,
    handleRerunStep,
    handleSubmitApproval,
    handleUploadNodeAssets,
    onOpenCanvasCard,
    onOpenMessagingSettings,
    projectId,
    activeRunProjectId: activeRun?.projectId,
  };

  const mentionableNodesKey = useMemo(
    () =>
      (workflow?.nodes ?? [])
        .filter((n) => n.kind !== "note")
        .map((n) => `${n.id}\u0000${n.kind}\u0000${n.title}`)
        .join("\u0001"),
    [workflow?.nodes],
  );
  const mentionableNodes = useMemo(() => {
    if (!mentionableNodesKey) return [];
    return mentionableNodesKey.split("\u0001").map((entry) => {
      const [id = "", kind = "llm", ...titleParts] = entry.split("\u0000");
      return { id, kind: kind as LoomWorkflowNode["kind"], title: titleParts.join("\u0000") };
    });
  }, [mentionableNodesKey]);

  const availableWorkflowsKey = useMemo(
    () => summaries.map((s) => `${s.workflow.id}\u0000${s.workflow.name}`).join("\u0001"),
    [summaries],
  );
  const availableWorkflows = useMemo(() => {
    if (!availableWorkflowsKey) return [];
    return availableWorkflowsKey.split("\u0001").map((entry) => {
      const [id = "", ...nameParts] = entry.split("\u0000");
      return { id, name: nameParts.join("\u0000") };
    });
  }, [availableWorkflowsKey]);

  const flowNodes = useMemo(
    () =>
      buildWorkflowFlowNodes({
        workflow,
        workflowRef,
        mentionableNodes,
        availableWorkflows,
        selectedNodeSet,
        bots,
        mediaModels: resources.mediaModels,
        connectedModels: resources.connectedModels,
        defaultModelKey: resources.defaultModelKey,
        modelsLoaded: resources.modelsLoaded,
        installedSkills: resources.installedSkills,
        notificationChannels: resources.notificationChannels,
        personalAssets: resources.personalAssets,
        activeRun,
        nodeActionsRef,
        scheduleSave,
        setSelectedNodeIds,
        setPreviewImage,
      }),
    [
      workflow,
      mentionableNodes,
      availableWorkflows,
      selectedNodeSet,
      bots,
      resources.mediaModels,
      resources.connectedModels,
      resources.defaultModelKey,
      resources.modelsLoaded,
      resources.installedSkills,
      resources.notificationChannels,
      resources.personalAssets,
      activeRun,
      scheduleSave,
    ],
  );

  const flowEdges = useMemo(
    () =>
      buildWorkflowFlowEdges({
        workflow,
        activeRun,
        selectedEdgeSet,
        onDeleteEdge: handleDeleteEdge,
      }),
    [workflow, activeRun, selectedEdgeSet, handleDeleteEdge],
  );

  return {
    loadingList,
    selectedId,
    setSelectedId,
    workflow,
    runs,
    activeRun,
    setActiveRunId,
    searchQuery,
    setSearchQuery,
    filter,
    setFilter,
    filteredSummaries,
    totalWorkflowCount: summaries.length,
    waitingCount,
    titleDraft,
    setTitleDraft,
    savingStatus,
    historyOpen,
    setHistoryOpen,
    creatingWorkflow,
    startingRun,
    stoppingRun,
    progress,
    canvasApiRef,
    zoomLabelRef,
    handleZoomChange,
    toolMode,
    setToolMode,
    setSelectedNodeIds,
    setSelectedEdgeIds,
    openHudMenu,
    setOpenHudMenu,
    pickerSearch,
    setPickerSearch,
    nodeSearchQuery,
    setNodeSearchQuery,
    minimapOpen,
    setMinimapOpen,
    canvasBackground,
    setCanvasBackground,
    canvasTone,
    setCanvasTone,
    previewImage,
    setPreviewImage,
    wfHistoryState,
    stepWorkflowHistory,
    scheduleSave,
    handleCreateWorkflow,
    handleDeleteWorkflow,
    handleRunWorkflow,
    handleStopRun,
    handleAddNode,
    handleAutoLayout,
    handleFitView,
    handleLocateNode,
    handleNodesChange,
    handleEdgesChange,
    handleNodeDragStop,
    handleDeleteSelected,
    handleConnect,
    flowNodes,
    flowEdges,
    confirmDialog,
  };
}
