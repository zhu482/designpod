import type {
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
import { toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { loomWorkflowsApi } from "../../../../lib/loom/loom-api-client";

function sanitizeNodesForHistory(nodes: readonly LoomWorkflowNode[]): LoomWorkflowNode[] {
  return structuredClone(nodes).map((n) => {
    if (n.kind !== "trigger") return n;
    const cfg = { ...n.config };
    delete cfg.webhookSecret;
    delete cfg.clearWebhookSecret;
    return { ...n, config: cfg };
  });
}

export interface UseWorkflowSaveAndHistoryOptions {
  workflow: LoomWorkflowDefinition | null;
  workflowRef: MutableRefObject<LoomWorkflowDefinition | null>;
  setWorkflow: Dispatch<SetStateAction<LoomWorkflowDefinition | null>>;
  setSummaries: Dispatch<SetStateAction<LoomWorkflowSummary[]>>;
  setTitleDraft: Dispatch<SetStateAction<string>>;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeIds: Dispatch<SetStateAction<string[]>>;
  selectedIdRef: MutableRefObject<string | null>;
  mountedRef: MutableRefObject<boolean>;
  notifyWorkflowChanged: (workflowId?: string | null) => void;
  onConflictReload: (wfId: string) => void;
}

export function useWorkflowSaveAndHistory({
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
  onConflictReload,
}: UseWorkflowSaveAndHistoryOptions) {
  const { t } = useLingui();
  const [savingStatus, setSavingStatus] = useState<"idle" | "saving" | "saved">("idle");

  const saveTimerRef = useRef<number | null>(null);
  const pendingWorkflowRef = useRef<LoomWorkflowDefinition | null>(null);
  const saveInFlightRef = useRef<Promise<boolean> | null>(null);
  const queuedSaveByIdRef = useRef<Map<string, LoomWorkflowDefinition>>(new Map());
  const serverRevisionByIdRef = useRef<Map<string, number>>(new Map());
  const onConflictReloadRef = useRef(onConflictReload);
  onConflictReloadRef.current = onConflictReload;

  const clearPendingSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingWorkflowRef.current = null;
  }, []);

  const recordServerRevision = useCallback((wfId: string, revision: number | undefined) => {
    if (typeof revision === "number") {
      serverRevisionByIdRef.current.set(wfId, revision);
    }
  }, []);

  const clearSavedStateForDeleted = useCallback(
    (wfId: string) => {
      if (pendingWorkflowRef.current?.id === wfId) clearPendingSaveTimer();
      queuedSaveByIdRef.current.delete(wfId);
      serverRevisionByIdRef.current.delete(wfId);
    },
    [clearPendingSaveTimer],
  );

  const hasDirtyLocalEdits = useCallback((wfId: string): boolean => {
    return (
      pendingWorkflowRef.current?.id === wfId ||
      queuedSaveByIdRef.current.has(wfId) ||
      Boolean(saveInFlightRef.current)
    );
  }, []);

  const reconcileSavedWorkflow = useCallback(
    (saved: LoomWorkflowDefinition) => {
      recordServerRevision(saved.id, saved.revision);
      setSummaries((prev) =>
        prev.map((s) => (s.workflow.id === saved.id ? { ...s, workflow: saved } : s)),
      );
      const current = workflowRef.current;
      if (!current || current.id !== saved.id) return;
      const hasNewerLocalEdits =
        queuedSaveByIdRef.current.has(saved.id) || pendingWorkflowRef.current?.id === saved.id;
      if (!hasNewerLocalEdits) {
        workflowRef.current = saved;
        setWorkflow(saved);
        return;
      }
      const savedTriggerById = new Map(
        saved.nodes.filter((n) => n.kind === "trigger").map((n) => [n.id, n]),
      );
      const patched: LoomWorkflowDefinition = {
        ...current,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        nodes: current.nodes.map((n) => {
          if (n.kind !== "trigger") return n;
          const savedTrigger = savedTriggerById.get(n.id);
          const nextCfg: Record<string, unknown> = { ...n.config };
          delete nextCfg.webhookSecret;
          delete nextCfg.clearWebhookSecret;
          if (savedTrigger) {
            if (typeof savedTrigger.config.webhookId === "string") {
              nextCfg.webhookId = savedTrigger.config.webhookId;
            } else {
              delete nextCfg.webhookId;
            }
            if (typeof savedTrigger.config.hasWebhookSecret === "boolean") {
              nextCfg.hasWebhookSecret = savedTrigger.config.hasWebhookSecret;
            } else {
              delete nextCfg.hasWebhookSecret;
            }
          }
          return { ...n, config: nextCfg };
        }),
      };
      workflowRef.current = patched;
      setWorkflow(patched);
    },
    [recordServerRevision, setSummaries, setWorkflow, workflowRef],
  );

  const flushSaveWorkflow = useCallback(
    async (nextWf: LoomWorkflowDefinition): Promise<boolean> => {
      if (pendingWorkflowRef.current?.id === nextWf.id) {
        pendingWorkflowRef.current = null;
      }
      queuedSaveByIdRef.current.set(nextWf.id, nextWf);
      if (saveInFlightRef.current) {
        return await saveInFlightRef.current;
      }
      const runSave = async (): Promise<boolean> => {
        let allSucceeded = true;
        while (queuedSaveByIdRef.current.size > 0) {
          const nextEntry = queuedSaveByIdRef.current.entries().next().value;
          if (!nextEntry) break;
          const [wfId, target] = nextEntry;
          queuedSaveByIdRef.current.delete(wfId);
          if (mountedRef.current) setSavingStatus("saving");
          const expectedRevision = serverRevisionByIdRef.current.get(wfId) ?? target.revision;
          try {
            const res = await loomWorkflowsApi.update(wfId, {
              name: target.name,
              description: target.description,
              nodes: target.nodes,
              edges: target.edges,
              ...(typeof expectedRevision === "number" ? { expectedRevision } : {}),
            });
            if (mountedRef.current) {
              setSavingStatus("saved");
              reconcileSavedWorkflow(res.workflow);
            } else {
              recordServerRevision(res.workflow.id, res.workflow.revision);
            }
            notifyWorkflowChanged(res.workflow.id);
          } catch (err) {
            allSucceeded = false;
            if (mountedRef.current) setSavingStatus("idle");
            const status = (err as { status?: number })?.status;
            if (status === 409) {
              queuedSaveByIdRef.current.delete(wfId);
              if (pendingWorkflowRef.current?.id === wfId) clearPendingSaveTimer();
              toast.error(t`Workflow was updated elsewhere. Reloading the latest version.`);
              if (mountedRef.current && selectedIdRef.current === wfId) {
                onConflictReloadRef.current(wfId);
              }
            } else {
              toast.error(err instanceof Error ? err.message : t`Failed to save workflow`);
            }
          }
        }
        return allSucceeded;
      };
      const promise = runSave().finally(() => {
        saveInFlightRef.current = null;
      });
      saveInFlightRef.current = promise;
      return await promise;
    },
    [
      clearPendingSaveTimer,
      mountedRef,
      notifyWorkflowChanged,
      reconcileSavedWorkflow,
      recordServerRevision,
      selectedIdRef,
      t,
    ],
  );

  const flushOtherWorkflowIfPending = useCallback(
    (nextWorkflowId: string) => {
      const pending = pendingWorkflowRef.current;
      if (pending && pending.id !== nextWorkflowId) {
        clearPendingSaveTimer();
        void flushSaveWorkflow(pending);
      }
    },
    [clearPendingSaveTimer, flushSaveWorkflow],
  );

  const flushPendingSaveNow = useCallback(async (): Promise<boolean> => {
    const pending = pendingWorkflowRef.current;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pending) {
      pendingWorkflowRef.current = null;
      return await flushSaveWorkflow(pending);
    }
    if (saveInFlightRef.current) {
      return await saveInFlightRef.current;
    }
    return true;
  }, [flushSaveWorkflow]);

  useEffect(() => {
    return () => {
      const pending = pendingWorkflowRef.current;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pending) {
        pendingWorkflowRef.current = null;
        const waitPrev = saveInFlightRef.current ?? Promise.resolve(true);
        void waitPrev.finally(() => {
          const expectedRevision =
            serverRevisionByIdRef.current.get(pending.id) ?? pending.revision;
          void loomWorkflowsApi
            .update(pending.id, {
              name: pending.name,
              description: pending.description,
              nodes: pending.nodes,
              edges: pending.edges,
              ...(typeof expectedRevision === "number" ? { expectedRevision } : {}),
            })
            .catch(() => {});
        });
      }
    };
  }, []);

  const [wfHistoryState, setWfHistoryState] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });
  const wfHistoryRef = useRef<{
    workflowId: string | null;
    past: Array<{
      snapshot: {
        name: string;
        description: string;
        nodes: readonly LoomWorkflowNode[];
        edges: readonly LoomWorkflowEdge[];
      };
      mergeKey?: string;
      timestamp: number;
    }>;
    future: Array<{
      snapshot: {
        name: string;
        description: string;
        nodes: readonly LoomWorkflowNode[];
        edges: readonly LoomWorkflowEdge[];
      };
      timestamp: number;
    }>;
  }>({ workflowId: null, past: [], future: [] });

  const syncWfHistoryState = useCallback(() => {
    const next = {
      canUndo: wfHistoryRef.current.past.length > 0,
      canRedo: wfHistoryRef.current.future.length > 0,
    };
    setWfHistoryState((prev) =>
      prev.canUndo === next.canUndo && prev.canRedo === next.canRedo ? prev : next,
    );
  }, []);

  useEffect(() => {
    const id = workflow?.id ?? null;
    if (wfHistoryRef.current.workflowId !== id) {
      wfHistoryRef.current = { workflowId: id, past: [], future: [] };
      syncWfHistoryState();
    }
  }, [workflow?.id, syncWfHistoryState]);

  const scheduleSave = useCallback(
    (
      nextWf: LoomWorkflowDefinition,
      immediate = false,
      historyOpts?: { record?: boolean; mergeKey?: string },
    ) => {
      const prevWf = workflowRef.current;
      if (historyOpts?.record !== false && prevWf && prevWf.id === nextWf.id) {
        const changed =
          prevWf.name !== nextWf.name ||
          prevWf.description !== nextWf.description ||
          prevWf.nodes !== nextWf.nodes ||
          prevWf.edges !== nextWf.edges;
        if (changed) {
          const hist = wfHistoryRef.current;
          if (hist.workflowId !== prevWf.id) {
            hist.workflowId = prevWf.id;
            hist.past = [];
            hist.future = [];
          }
          const now = Date.now();
          const mergeKey = historyOpts?.mergeKey ?? (!immediate ? "debounced-edit" : undefined);
          const top = hist.past.at(-1);
          if (mergeKey && top && top.mergeKey === mergeKey && now - top.timestamp <= 2500) {
            top.timestamp = now;
          } else {
            hist.past.push({
              snapshot: {
                name: prevWf.name,
                description: prevWf.description,
                nodes: sanitizeNodesForHistory(prevWf.nodes),
                edges: structuredClone(prevWf.edges),
              },
              ...(mergeKey ? { mergeKey } : {}),
              timestamp: now,
            });
            if (hist.past.length > 50) hist.past.shift();
          }
          hist.future = [];
          syncWfHistoryState();
        }
      }
      workflowRef.current = nextWf;
      setWorkflow(nextWf);
      pendingWorkflowRef.current = nextWf;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (immediate) {
        void flushSaveWorkflow(nextWf);
      } else {
        saveTimerRef.current = window.setTimeout(() => {
          if (pendingWorkflowRef.current) void flushSaveWorkflow(pendingWorkflowRef.current);
        }, 550);
      }
    },
    [flushSaveWorkflow, setWorkflow, syncWfHistoryState, workflowRef],
  );

  const stepWorkflowHistory = useCallback(
    (redo: boolean) => {
      const current = workflowRef.current;
      if (!current) return;
      const hist = wfHistoryRef.current;
      if (hist.workflowId !== current.id) return;
      const from = redo ? hist.future : hist.past;
      const to = redo ? hist.past : hist.future;
      const target = from.pop();
      if (!target) return;
      to.push({
        snapshot: {
          name: current.name,
          description: current.description,
          nodes: sanitizeNodesForHistory(current.nodes),
          edges: structuredClone(current.edges),
        },
        timestamp: Date.now(),
      });
      if (to.length > 50) to.shift();
      const restored: LoomWorkflowDefinition = {
        ...current,
        name: target.snapshot.name,
        description: target.snapshot.description,
        nodes: structuredClone(target.snapshot.nodes),
        edges: structuredClone(target.snapshot.edges),
      };
      setTitleDraft(restored.name);
      const validNodeIds = new Set(restored.nodes.map((n) => n.id));
      const validEdgeIds = new Set(restored.edges.map((e) => e.id));
      setSelectedNodeIds((prev) => prev.filter((id) => validNodeIds.has(id)));
      setSelectedEdgeIds((prev) => prev.filter((id) => validEdgeIds.has(id)));
      scheduleSave(restored, true, { record: false });
      syncWfHistoryState();
      toast.message(redo ? t`Workflow action redone` : t`Workflow action undone`);
    },
    [
      scheduleSave,
      setSelectedEdgeIds,
      setSelectedNodeIds,
      setTitleDraft,
      syncWfHistoryState,
      t,
      workflowRef,
    ],
  );

  useEffect(() => {
    if (!workflow) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const isUndo = key === "z" && !event.shiftKey;
      const isRedo = (key === "z" && event.shiftKey) || (key === "y" && !event.metaKey);
      if (!isUndo && !isRedo) return;
      const target =
        (event.target instanceof HTMLElement ? event.target : null) ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      if (
        target &&
        (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') ||
          target.isContentEditable)
      ) {
        return;
      }
      if (isUndo && wfHistoryRef.current.past.length === 0) return;
      if (isRedo && wfHistoryRef.current.future.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      stepWorkflowHistory(isRedo);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [workflow?.id, stepWorkflowHistory]);

  return {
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
  };
}
