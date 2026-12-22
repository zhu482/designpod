"use client";

import React from "react";
import { useCanvasLocale } from "../platform/canvas-locale";
import type {
  CanvasWorkflowActiveChatRun,
  CanvasWorkflowBridge,
  CanvasWorkflowDetail,
  CanvasWorkflowRunDetail,
  CanvasWorkflowStep,
} from "../platform/workflow-bridge";
import type { CanvasBasicNode } from "./BasicCanvasNode";
import type {
  CanvasApprovalCandidate,
  CanvasFormCardNode,
  CanvasFormLiveState,
} from "./CanvasFormCard";
import type { CanvasWorkflowFlowInstance } from "./CanvasWorkflowFlowFrame";
import type { CanvasWorkflowStepBadgeInfo } from "./CanvasWorkflowStepBadge";
import type { WorkbenchImage } from "./ImageAssetNode";
import type { CanvasEdge } from "./model/canvas-domain";
import {
  computeCanvasFlowLocalDirty,
  computeCanvasFlowLocalFingerprint,
  extractCanvasFlowPushGraph,
  pullWorkflowUpdatesIntoCanvas,
  selectActiveChatRunsToAttach,
} from "./workflow-canvas-sync";

export type WorkflowFlowLiveSnapshot = {
  detail: CanvasWorkflowDetail | null;
  runDetail: CanvasWorkflowRunDetail | null;
};

function runDetailSignature(runDetail: CanvasWorkflowRunDetail | null): string {
  if (!runDetail) return "";
  const stepsSig = runDetail.steps
    .map(
      (s) =>
        `${s.nodeId}:${s.attempt}:${s.status}:${s.startedAt ?? ""}:${s.endedAt ?? ""}:${s.branch ?? ""}:${s.error ?? ""}:${s.outputPath ?? ""}:${s.output?.length ?? 0}:${s.output?.slice(0, 64) ?? ""}`,
    )
    .join("|");
  return `${runDetail.run.id}:${runDetail.run.status}:${runDetail.run.error ?? ""}:${runDetail.run.endedAt ?? ""}#${stepsSig}`;
}

export function useCanvasWorkflowFlowRuns({
  bridge,
  flows,
  setFlows,
  canvasForms,
  setCanvasForms,
  basicNodes,
  setBasicNodes,
  images,
  setImages,
  edges,
  setEdges,
  runInHistory,
  claimedChatRunIdsRef,
  onAttachActiveChatRun,
}: {
  bridge: CanvasWorkflowBridge | null;
  flows: readonly CanvasWorkflowFlowInstance[];
  setFlows: React.Dispatch<React.SetStateAction<CanvasWorkflowFlowInstance[]>>;
  canvasForms: readonly CanvasFormCardNode[];
  setCanvasForms?: React.Dispatch<React.SetStateAction<CanvasFormCardNode[]>>;
  basicNodes: readonly CanvasBasicNode[];
  setBasicNodes: React.Dispatch<React.SetStateAction<CanvasBasicNode[]>>;
  images: readonly WorkbenchImage[];
  setImages: React.Dispatch<React.SetStateAction<WorkbenchImage[]>>;
  edges: readonly CanvasEdge[];
  setEdges?: React.Dispatch<React.SetStateAction<CanvasEdge[]>>;
  runInHistory?: (fn: () => void) => void;
  claimedChatRunIdsRef?: React.MutableRefObject<Set<string>>;
  onAttachActiveChatRun?: (run: CanvasWorkflowActiveChatRun) => void | Promise<void>;
}) {
  const isZh = useCanvasLocale() === "zh-CN";
  const [snapshots, setSnapshots] = React.useState<Record<string, WorkflowFlowLiveSnapshot>>({});
  const [conflictFlowIds, setConflictFlowIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [syncingFlowIds, setSyncingFlowIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const syncingFlowIdsRef = React.useRef(new Set<string>());
  const [startingRunFlowIds, setStartingRunFlowIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const startingRunFlowIdsRef = React.useRef(new Set<string>());
  const flowsRef = React.useRef(flows);
  flowsRef.current = flows;
  const canvasFormsRef = React.useRef(canvasForms);
  canvasFormsRef.current = canvasForms;
  const basicNodesRef = React.useRef(basicNodes);
  basicNodesRef.current = basicNodes;
  const imagesRef = React.useRef(images);
  imagesRef.current = images;
  const edgesRef = React.useRef(edges);
  edgesRef.current = edges;
  const requestSeqByFlowRef = React.useRef(new Map<string, number>());
  const fallbackClaimedRunIdsRef = React.useRef(new Set<string>());
  const effectiveClaimedRunIdsRef = claimedChatRunIdsRef ?? fallbackClaimedRunIdsRef;
  const mountedAtMsRef = React.useRef(Date.now());
  const onAttachActiveChatRunRef = React.useRef(onAttachActiveChatRun);
  onAttachActiveChatRunRef.current = onAttachActiveChatRun;
  const chatRunCheckSeqRef = React.useRef(0);

  const syncActiveChatRuns = React.useCallback(async () => {
    if (!bridge?.listActiveChatRuns || !onAttachActiveChatRunRef.current) return;
    const seq = ++chatRunCheckSeqRef.current;
    try {
      const activeRuns = await bridge.listActiveChatRuns();
      if (chatRunCheckSeqRef.current !== seq) return;
      const toAttach = selectActiveChatRunsToAttach({
        runs: activeRuns,
        flows: flowsRef.current,
        claimedRunIds: effectiveClaimedRunIdsRef.current,
        mountedAtMs: mountedAtMsRef.current,
      });
      for (const run of toAttach) {
        effectiveClaimedRunIdsRef.current.add(run.runId);
        void onAttachActiveChatRunRef.current?.(run);
      }
    } catch {
      // ignore transient errors
    }
  }, [bridge, effectiveClaimedRunIdsRef]);

  const refreshFlow = React.useCallback(
    async (flow: CanvasWorkflowFlowInstance, options?: { includeDefinition?: boolean }) => {
      if (!bridge) return;
      const includeDefinition = options?.includeDefinition !== false;
      const nextSeq = (requestSeqByFlowRef.current.get(flow.id) ?? 0) + 1;
      requestSeqByFlowRef.current.set(flow.id, nextSeq);
      try {
        const [detail, runDetail] = await Promise.all([
          includeDefinition
            ? bridge.getWorkflow(flow.workflowId).catch(() => null)
            : Promise.resolve(undefined),
          flow.lastRunId ? bridge.getRun(flow.lastRunId).catch(() => null) : Promise.resolve(null),
        ]);
        if (requestSeqByFlowRef.current.get(flow.id) !== nextSeq) return;
        const latestFlow = flowsRef.current.find((f) => f.id === flow.id);
        if (!latestFlow || latestFlow.lastRunId !== flow.lastRunId) return;
        setSnapshots((prev) => {
          const existing = prev[flow.id];
          const nextDetail = detail !== undefined ? detail : (existing?.detail ?? null);
          if (
            existing &&
            existing.detail === nextDetail &&
            runDetailSignature(existing.runDetail) === runDetailSignature(runDetail)
          ) {
            return prev;
          }
          return {
            ...prev,
            [flow.id]: { detail: nextDetail, runDetail },
          };
        });
      } catch {
        // ignore transient errors
      }
    },
    [bridge],
  );

  const flowIdsKey = flows.map((f) => `${f.id}:${f.workflowId}:${f.lastRunId ?? ""}`).join("|");

  React.useEffect(() => {
    if (!bridge || flowsRef.current.length === 0) return;
    for (const flow of flowsRef.current) {
      void refreshFlow(flow, { includeDefinition: true });
    }
  }, [bridge, flowIdsKey, refreshFlow]);

  React.useEffect(() => {
    if (!bridge) return;
    void syncActiveChatRuns();
    if (!bridge.subscribeChanged) return;
    return bridge.subscribeChanged((changedWorkflowId) => {
      for (const flow of flowsRef.current) {
        if (changedWorkflowId === null || changedWorkflowId === flow.workflowId) {
          void refreshFlow(flow, { includeDefinition: true });
        }
      }
      void syncActiveChatRuns();
    });
  }, [bridge, refreshFlow, syncActiveChatRuns]);

  const snapshotsRef = React.useRef(snapshots);
  snapshotsRef.current = snapshots;

  // Event-driven catch-up on window focus (live updates arrive via bridge.subscribeChanged
  // backed by notifications.subscribe "loomWorkflows" — zero polling timers).
  React.useEffect(() => {
    if (!bridge) return;
    const onFocus = () => {
      for (const flow of flowsRef.current) {
        const st = snapshotsRef.current[flow.id]?.runDetail?.run.status;
        if (st === "running" || st === "approval" || st === "stopping") {
          void refreshFlow(flow, { includeDefinition: false });
        }
      }
      void syncActiveChatRuns();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [bridge, refreshFlow, syncActiveChatRuns]);

  // Apply completed step outputs IN-PLACE onto pre-laid-out native canvas cards!
  React.useEffect(() => {
    if (!bridge) return;
    for (const flow of flowsRef.current) {
      const snap = snapshots[flow.id];
      if (!snap?.detail || !snap.runDetail) continue;
      const applied = new Set(flow.appliedOutputs ?? []);
      const wfNodesById = new Map(snap.detail.graph.nodes.map((n) => [n.id, n]));

      const latestByNode = new Map<string, CanvasWorkflowStep>();
      for (const step of snap.runDetail.steps) {
        const prev = latestByNode.get(step.nodeId);
        if (!prev || step.attempt >= prev.attempt) latestByNode.set(step.nodeId, step);
      }

      const newlyApplied: string[] = [];
      const basicUpdates = new Map<string, Partial<CanvasBasicNode>>();
      const imageUpdates = new Map<string, Partial<WorkbenchImage>>();

      for (const [wfNodeId, canvasNodeId] of Object.entries(flow.nodeMap)) {
        const step = latestByNode.get(wfNodeId);
        const wfNode = wfNodesById.get(wfNodeId);
        if (!step || !wfNode) continue;

        const kind = flow.nodeKinds[wfNodeId];
        // Update image generating/failed/stopped visual state live while running
        if (kind === "imageAsset") {
          if (step.status === "running") {
            imageUpdates.set(canvasNodeId, { status: "generating", workflowPending: true });
          } else if (step.status === "failed") {
            imageUpdates.set(canvasNodeId, {
              status: "failed",
              error: step.error || (isZh ? "生成失败" : "Generation failed"),
              workflowPending: false,
            });
          } else if (step.status === "stopped" || step.status === "skipped") {
            imageUpdates.set(canvasNodeId, {
              status: "ready",
              workflowPending: false,
            });
          }
        }

        if (step.status !== "done" || !step.output?.trim()) continue;
        const applyKey = `${snap.runDetail.run.id}:${wfNodeId}:${step.attempt}:${step.endedAt ?? ""}`;
        if (applied.has(applyKey)) continue;
        newlyApplied.push(applyKey);

        const rawOutput = step.output.trim();
        if (kind === "imageAsset") {
          imageUpdates.set(canvasNodeId, {
            src: bridge.mediaUrl(rawOutput, "image"),
            status: "ready",
            error: undefined,
            workflowPending: false,
          });
        } else if (kind === "basicCanvas") {
          const artifactKind =
            wfNode.kind === "image"
              ? typeof wfNode.fields.artifactKind === "string"
                ? wfNode.fields.artifactKind
                : wfNode.fields.media === "video"
                  ? "video"
                  : "image"
              : "doc";

          if (wfNode.kind === "image" && artifactKind === "video") {
            const videoUrl = bridge.mediaUrl(rawOutput, "video");
            const resultId = `vid-${snap.runDetail.run.id}-${wfNodeId}`;
            basicUpdates.set(canvasNodeId, {
              videoTask: { id: resultId, status: "done", path: videoUrl, createdAt: Date.now() },
              videoResults: [
                {
                  id: resultId,
                  path: videoUrl,
                  createdAt: Date.now(),
                  model: typeof wfNode.fields.model === "string" ? wfNode.fields.model : "workflow",
                  aspect: typeof wfNode.fields.aspect === "string" ? wfNode.fields.aspect : "16:9",
                  length: typeof wfNode.fields.duration === "number" ? wfNode.fields.duration : 5,
                  resolution:
                    typeof wfNode.fields.resolution === "string"
                      ? wfNode.fields.resolution
                      : "720p",
                },
              ],
              activeVideoResultId: resultId,
            });
          } else if (
            wfNode.kind === "image" &&
            (artifactKind === "webpage" ||
              artifactKind === "web" ||
              artifactKind === "slides" ||
              artifactKind === "presentation" ||
              artifactKind === "html")
          ) {
            const outputPath =
              typeof step.outputPath === "string" && step.outputPath.trim()
                ? step.outputPath.trim()
                : undefined;
            basicUpdates.set(
              canvasNodeId,
              outputPath ? { projectFilePath: outputPath, text: "" } : { text: rawOutput },
            );
          } else {
            basicUpdates.set(canvasNodeId, { text: rawOutput });
          }
        }
      }

      if (basicUpdates.size > 0) {
        setBasicNodes((current) => {
          let changed = false;
          const next = current.map((item) => {
            const patch = basicUpdates.get(item.id);
            if (!patch) return item;
            const keys = Object.keys(patch) as Array<keyof CanvasBasicNode>;
            const hasDiff = keys.some((k) => item[k] !== patch[k]);
            if (!hasDiff) return item;
            changed = true;
            return { ...item, ...patch };
          });
          return changed ? next : current;
        });
      }
      if (imageUpdates.size > 0) {
        setImages((current) => {
          let changed = false;
          const next = current.map((item) => {
            const patch = imageUpdates.get(item.id);
            if (!patch) return item;
            const keys = Object.keys(patch) as Array<keyof WorkbenchImage>;
            const hasDiff = keys.some((k) => item[k] !== patch[k]);
            if (!hasDiff) return item;
            changed = true;
            return { ...item, ...patch };
          });
          return changed ? next : current;
        });
      }
      if (newlyApplied.length > 0) {
        setFlows((current) =>
          current.map((f) =>
            f.id === flow.id
              ? { ...f, appliedOutputs: [...(f.appliedOutputs ?? []), ...newlyApplied] }
              : f,
          ),
        );
      }
    }
  }, [bridge, isZh, snapshots, setBasicNodes, setImages, setFlows]);

  const buildRunInputsForFlow = React.useCallback(
    (flow: CanvasWorkflowFlowInstance): { payload: string; imagePaths: string[] } => {
      const fields: Record<string, string> = {};
      const briefParts: string[] = [];
      const imagePathSet = new Set<string>();
      const memberSet = new Set(Object.values(flow.nodeMap));

      const collectExternalWired = (canvasNodeId: string): string => {
        const incoming = edgesRef.current.filter(
          (e) => e.target === canvasNodeId && !memberSet.has(e.source),
        );
        const parts: string[] = [];
        for (const edge of incoming) {
          const b = basicNodesRef.current.find((n) => n.id === edge.source);
          if (b) {
            const content = (b.text || b.textInstruction || "").trim();
            const tag = isZh ? `【画布卡片 · ${b.title}】` : `[Canvas Card · ${b.title}]`;
            parts.push(content ? `${tag}\n${content.slice(0, 1500)}` : tag);
            continue;
          }
          const img = imagesRef.current.find((n) => n.id === edge.source);
          if (img) {
            if (img.path?.trim()) imagePathSet.add(img.path.trim());
            const imgTag = isZh ? `【参考图片 · ${img.name}】` : `[Reference Image · ${img.name}]`;
            parts.push(
              `${imgTag}${img.path ? ` (${img.path})` : ""}${img.prompt ? `\n${img.prompt}` : ""}`,
            );
          }
        }
        return parts.join("\n\n");
      };

      for (const [wfNodeId, canvasNodeId] of Object.entries(flow.nodeMap)) {
        const form = canvasFormsRef.current.find((f) => f.id === canvasNodeId);
        if (!form) continue;
        const wired = collectExternalWired(canvasNodeId);
        const entered = (form.textValue ?? "").trim();
        const combined = [wired, entered].filter(Boolean).join("\n\n");
        if (form.role === "trigger") {
          if (combined) briefParts.push(combined);
        } else if (form.role === "asset") {
          if (combined) {
            fields[wfNodeId] = combined;
            briefParts.push(`${form.title}：${combined}`);
          }
        }
      }

      return {
        payload: JSON.stringify({
          __canvasForm: true,
          brief: briefParts.join("\n\n"),
          fields,
        }),
        imagePaths: [...imagePathSet],
      };
    },
    [isZh],
  );

  const runFlow = React.useCallback(
    async (flowId: string, fromNodeId?: string) => {
      if (!bridge || startingRunFlowIdsRef.current.has(flowId)) return;
      const flow = flowsRef.current.find((f) => f.id === flowId);
      if (!flow) return;
      startingRunFlowIdsRef.current.add(flowId);
      setStartingRunFlowIds(new Set(startingRunFlowIdsRef.current));
      try {
        const { payload, imagePaths } = buildRunInputsForFlow(flow);
        const started = await bridge.startRun({
          workflowId: flow.workflowId,
          requestId: `canvas-flow-${flow.id}-${Date.now().toString(36)}`,
          payload,
          ...(imagePaths.length > 0 ? { imagePaths } : {}),
          ...(fromNodeId ? { fromNodeId } : {}),
        });
        requestSeqByFlowRef.current.set(
          flow.id,
          (requestSeqByFlowRef.current.get(flow.id) ?? 0) + 1,
        );
        setFlows((current) =>
          current.map((f) => (f.id === flow.id ? { ...f, lastRunId: started.run.id } : f)),
        );
        setSnapshots((prev) => ({
          ...prev,
          [flow.id]: { detail: prev[flow.id]?.detail ?? null, runDetail: started },
        }));
      } finally {
        startingRunFlowIdsRef.current.delete(flowId);
        setStartingRunFlowIds(new Set(startingRunFlowIdsRef.current));
      }
    },
    [bridge, buildRunInputsForFlow, setFlows],
  );

  const stopFlow = React.useCallback(
    async (flowId: string) => {
      if (!bridge) return;
      const flow = flowsRef.current.find((f) => f.id === flowId);
      const runId = snapshotsRef.current[flowId]?.runDetail?.run.id ?? flow?.lastRunId;
      if (!runId) return;
      await bridge.stopRun(runId);
      if (flow) void refreshFlow(flow);
    },
    [bridge, refreshFlow],
  );

  const retryStep = React.useCallback(
    async (flowId: string, stepId: string) => {
      if (!bridge) return;
      await bridge.retryStep({ stepId, requestId: `retry-${stepId}-${Date.now().toString(36)}` });
      const flow = flowsRef.current.find((f) => f.id === flowId);
      if (flow) void refreshFlow(flow);
    },
    [bridge, refreshFlow],
  );

  const retryUpstream = React.useCallback(
    async (flowId: string, upstreamNodeId: string, feedback?: string) => {
      if (!bridge || !upstreamNodeId) return;
      const flow = flowsRef.current.find((f) => f.id === flowId);
      if (!flow) return;
      const activeRunId = snapshotsRef.current[flowId]?.runDetail?.run.id ?? flow.lastRunId;
      if (activeRunId) {
        try {
          await bridge.stopRun(activeRunId);
        } catch {
          // ignore if already stopped
        }
      }
      const { payload: basePayload, imagePaths } = buildRunInputsForFlow(flow);
      let payload = basePayload;
      if (feedback?.trim()) {
        const feedbackLabel = isZh ? "用户打回重做意见：" : "User redo feedback: ";
        try {
          const parsed = JSON.parse(basePayload) as {
            __canvasForm?: boolean;
            brief?: string;
            fields?: Record<string, string>;
          };
          parsed.brief = [parsed.brief, `${feedbackLabel}${feedback.trim()}`]
            .filter(Boolean)
            .join("\n\n");
          payload = JSON.stringify(parsed);
        } catch {
          payload = `${basePayload}\n\n${feedbackLabel}${feedback.trim()}`;
        }
      }
      const started = await bridge.startRun({
        workflowId: flow.workflowId,
        requestId: `redo-up-${flow.id}-${upstreamNodeId}-${Date.now().toString(36)}`,
        fromNodeId: upstreamNodeId,
        payload,
        ...(imagePaths.length > 0 ? { imagePaths } : {}),
      });
      requestSeqByFlowRef.current.set(flow.id, (requestSeqByFlowRef.current.get(flow.id) ?? 0) + 1);
      setFlows((current) =>
        current.map((f) => (f.id === flow.id ? { ...f, lastRunId: started.run.id } : f)),
      );
      setSnapshots((prev) => ({
        ...prev,
        [flow.id]: { detail: prev[flow.id]?.detail ?? null, runDetail: started },
      }));
    },
    [bridge, buildRunInputsForFlow, isZh, setFlows],
  );

  const syncFromUpstream = React.useCallback(
    async (flowId: string) => {
      if (!bridge || syncingFlowIdsRef.current.has(flowId)) return;
      const initialFlow = flowsRef.current.find((f) => f.id === flowId);
      if (!initialFlow) return;
      syncingFlowIdsRef.current.add(flowId);
      setSyncingFlowIds(new Set(syncingFlowIdsRef.current));
      try {
        const freshDetail =
          (await bridge.getWorkflow(initialFlow.workflowId)) ??
          snapshotsRef.current[flowId]?.detail ??
          null;
        const latestFlow = flowsRef.current.find((f) => f.id === flowId);
        if (!freshDetail || !latestFlow) return;
        const pulled = pullWorkflowUpdatesIntoCanvas({
          flow: latestFlow,
          detail: freshDetail,
          basicNodes: basicNodesRef.current,
          images: imagesRef.current,
          canvasForms: canvasFormsRef.current,
          edges: edgesRef.current,
        });

        const commitPull = () => {
          if (
            setCanvasForms &&
            (pulled.updatedForms.size > 0 || pulled.addedFormCards.length > 0)
          ) {
            setCanvasForms((current) => {
              const next = (Array.isArray(current) ? current : []).map((f) => {
                const patch = pulled.updatedForms.get(f.id);
                return patch ? { ...f, ...patch } : f;
              });
              return [...next, ...pulled.addedFormCards];
            });
          }
          if (pulled.updatedBasics.size > 0 || pulled.addedBasicNodes.length > 0) {
            setBasicNodes((current) => {
              const next = (Array.isArray(current) ? current : []).map((b) => {
                const patch = pulled.updatedBasics.get(b.id);
                return patch ? { ...b, ...patch } : b;
              });
              return [...next, ...pulled.addedBasicNodes];
            });
          }
          if (pulled.updatedImages.size > 0 || pulled.addedImages.length > 0) {
            setImages((current) => {
              const next = (Array.isArray(current) ? current : []).map((img) => {
                const patch = pulled.updatedImages.get(img.id);
                return patch ? { ...img, ...patch } : img;
              });
              return [...next, ...pulled.addedImages];
            });
          }
          if (setEdges && pulled.addedEdges.length > 0) {
            setEdges((current) => [...current, ...pulled.addedEdges]);
          }
          setFlows((current) => current.map((f) => (f.id === flowId ? pulled.flow : f)));
        };

        if (runInHistory) runInHistory(commitPull);
        else commitPull();

        setSnapshots((prev) => ({
          ...prev,
          [flowId]: { detail: freshDetail, runDetail: prev[flowId]?.runDetail ?? null },
        }));
        setConflictFlowIds((prev) => {
          if (!prev.has(flowId)) return prev;
          const next = new Set(prev);
          next.delete(flowId);
          return next;
        });
        bridge.notifyWorkflowSynced?.("pulled", freshDetail.summary.title);
      } finally {
        syncingFlowIdsRef.current.delete(flowId);
        setSyncingFlowIds(new Set(syncingFlowIdsRef.current));
      }
    },
    [bridge, runInHistory, setBasicNodes, setCanvasForms, setEdges, setFlows, setImages],
  );

  const pushToWorkflow = React.useCallback(
    async (flowId: string, options?: { force?: boolean }) => {
      if (!bridge?.updateWorkflow || syncingFlowIdsRef.current.has(flowId)) return;
      const initialFlow = flowsRef.current.find((f) => f.id === flowId);
      if (!initialFlow) return;
      syncingFlowIdsRef.current.add(flowId);
      setSyncingFlowIds(new Set(syncingFlowIdsRef.current));
      try {
        const detail =
          snapshotsRef.current[flowId]?.detail ??
          (await bridge.getWorkflow(initialFlow.workflowId));
        const flow = flowsRef.current.find((f) => f.id === flowId);
        if (!detail || !flow) return;

        const snapBasics = basicNodesRef.current;
        const snapImages = imagesRef.current;
        const snapForms = canvasFormsRef.current;
        const snapEdges = edgesRef.current;
        const pushedFingerprint = computeCanvasFlowLocalFingerprint({
          nodeMap: flow.nodeMap,
          nodeKinds: flow.nodeKinds,
          basicNodes: snapBasics,
          images: snapImages,
          canvasForms: snapForms,
        });
        const nextGraph = extractCanvasFlowPushGraph({
          flow,
          detail,
          basicNodes: snapBasics,
          images: snapImages,
          canvasForms: snapForms,
          edges: snapEdges,
        });
        const res = await bridge.updateWorkflow({
          workflowId: flow.workflowId,
          title: flow.title,
          graph: nextGraph,
          ...(options?.force ? {} : { expectedRevision: flow.syncedRevision }),
        });
        if (!res.ok) {
          if (res.latest) {
            setSnapshots((prev) => ({
              ...prev,
              [flowId]: { detail: res.latest, runDetail: prev[flowId]?.runDetail ?? null },
            }));
          }
          setConflictFlowIds((prev) => new Set(prev).add(flowId));
          bridge.notifyWorkflowSynced?.("conflict", res.latest?.summary.title || flow.title);
          return;
        }
        setFlows((current) =>
          current.map((f) =>
            f.id === flowId
              ? {
                  ...f,
                  title: res.detail.summary.title,
                  syncedRevision: res.detail.revision,
                  syncedFingerprint: pushedFingerprint,
                }
              : f,
          ),
        );
        setSnapshots((prev) => ({
          ...prev,
          [flowId]: { detail: res.detail, runDetail: prev[flowId]?.runDetail ?? null },
        }));
        setConflictFlowIds((prev) => {
          if (!prev.has(flowId)) return prev;
          const next = new Set(prev);
          next.delete(flowId);
          return next;
        });
        bridge.notifyWorkflowSynced?.("pushed", res.detail.summary.title);
      } finally {
        syncingFlowIdsRef.current.delete(flowId);
        setSyncingFlowIds(new Set(syncingFlowIdsRef.current));
      }
    },
    [bridge, setFlows],
  );

  const decideApproval = React.useCallback(
    async (flowId: string, stepId: string, approved: boolean, response?: string) => {
      if (!bridge) return;
      await bridge.decideStep({
        stepId,
        approved,
        ...(response !== undefined ? { response } : {}),
      });
      const flow = flowsRef.current.find((f) => f.id === flowId);
      if (flow) void refreshFlow(flow);
    },
    [bridge, refreshFlow],
  );

  // Build lookup maps for fast rendering of form cards & native card badges.
  const derived = React.useMemo(() => {
    const formLiveByCanvasId = new Map<string, CanvasFormLiveState>();
    const nativeBadgeByCanvasId = new Map<string, CanvasWorkflowStepBadgeInfo>();
    const flowSummaryById = new Map<
      string,
      {
        liveTitle: string;
        runStatus: "idle" | "running" | "approval" | "stopping" | "done" | "failed" | "stopped";
        doneCount: number;
        totalCount: number;
        hasUpstreamUpdate: boolean;
        hasLocalChanges: boolean;
        hasSyncConflict: boolean;
      }
    >();

    const extractCandidates = (
      incomingNodes: Array<{ nodeId: string; label: string; isImage: boolean; output: string }>,
    ): CanvasApprovalCandidate[] => {
      const imageEntries = incomingNodes.filter((item) => item.isImage && item.output.trim());
      if (imageEntries.length > 0 && bridge) {
        return imageEntries.map((item, idx) => ({
          id: `cand-img-${item.nodeId}`,
          tag: isZh
            ? `图片 ${String.fromCharCode(65 + idx)}`
            : `Image ${String.fromCharCode(65 + idx)}`,
          title: item.label || (isZh ? `候选图 ${idx + 1}` : `Option ${idx + 1}`),
          desc: isZh ? "上游生成的候选画面" : "Generated upstream candidate",
          imageSrc: bridge.mediaUrl(item.output.trim(), "image"),
        }));
      }
      const textEntries = incomingNodes.filter((item) => !item.isImage && item.output.trim());
      const combined = textEntries.map((item) => item.output.trim()).join("\n\n");
      if (!combined) return [];
      const sectionPattern =
        /^(?:#{1,3}\s+|(?:\*\*)?(?:方案|方向|版本|选项|Option)\s*[A-Za-z0-9一二三四五]+[:：.\s-]*)/gmu;
      const matches = [...combined.matchAll(sectionPattern)];
      if (matches.length >= 2) {
        const parsed: CanvasApprovalCandidate[] = [];
        for (let i = 0; i < matches.length; i++) {
          const start = matches[i]?.index ?? 0;
          const end = matches[i + 1]?.index ?? combined.length;
          const chunk = combined.slice(start, end).trim();
          if (!chunk) continue;
          const [firstLine = "", ...rest] = chunk.split("\n");
          const title = firstLine
            .replace(/^#{1,3}\s+/, "")
            .replace(/\*\*/g, "")
            .trim();
          const desc = rest.join(" ").replace(/\s+/g, " ").trim().slice(0, 140);
          parsed.push({
            id: `cand-${i + 1}`,
            tag: isZh
              ? `方案 ${String.fromCharCode(65 + i)}`
              : `Option ${String.fromCharCode(65 + i)}`,
            title: title || (isZh ? `候选方案 ${i + 1}` : `Option ${i + 1}`),
            desc,
          });
        }
        if (parsed.length > 0) return parsed;
      }
      return textEntries.map((item, idx) => ({
        id: `cand-node-${item.nodeId}`,
        tag:
          textEntries.length > 1
            ? isZh
              ? `方案 ${String.fromCharCode(65 + idx)}`
              : `Option ${String.fromCharCode(65 + idx)}`
            : isZh
              ? "上游方案"
              : "Upstream",
        title: item.label || (isZh ? `方案 ${idx + 1}` : `Option ${idx + 1}`),
        desc: item.output.replace(/\s+/g, " ").trim().slice(0, 140),
      }));
    };

    for (const flow of flows) {
      const snap = snapshots[flow.id];
      const runDetail = snap?.runDetail ?? null;
      const runStatus = runDetail?.run.status ?? "idle";
      const runActive =
        runStatus === "running" || runStatus === "approval" || runStatus === "stopping";
      const wfNodesById = new Map((snap?.detail?.graph.nodes ?? []).map((n) => [n.id, n]));
      const wfEdges = snap?.detail?.graph.edges ?? [];

      const latestByNode = new Map<string, CanvasWorkflowStep>();
      for (const step of runDetail?.steps ?? []) {
        const prev = latestByNode.get(step.nodeId);
        if (!prev || step.attempt >= prev.attempt) latestByNode.set(step.nodeId, step);
      }

      let doneCount = 0;
      for (const wfNodeId of flow.stepOrder) {
        const step = latestByNode.get(wfNodeId);
        if (step?.status === "done") doneCount += 1;
        const canvasId = flow.nodeMap[wfNodeId];
        if (!canvasId) continue;

        const kind = flow.nodeKinds[wfNodeId];
        const wfNode = wfNodesById.get(wfNodeId);
        if (kind === "canvasForm") {
          let extraApproval: Partial<CanvasFormLiveState> = {};
          if (wfNode?.kind === "approval") {
            const f = wfNode.fields;
            const rawConfirmMode = typeof f.confirmMode === "string" ? f.confirmMode.trim() : "";
            const confirmMode: "form" | "select" =
              rawConfirmMode === "select" || rawConfirmMode === "approve" ? "select" : "form";
            const formMode: "manual" | "auto" = f.formMode === "auto" ? "auto" : "manual";
            const rawSelectMode = typeof f.selectMode === "string" ? f.selectMode.trim() : "";
            const selectMode: "single" | "multiple" | "none" =
              rawSelectMode === "multiple"
                ? "multiple"
                : rawSelectMode === "none" || rawConfirmMode === "approve"
                  ? "none"
                  : "single";
            const incomingIds = [
              ...new Set(wfEdges.filter((e) => e.to === wfNodeId).map((e) => e.from)),
            ];
            const incomingData: Array<{
              nodeId: string;
              label: string;
              isImage: boolean;
              output: string;
            }> = [];
            for (const upId of incomingIds) {
              const upStep = latestByNode.get(upId);
              const upNode = wfNodesById.get(upId);
              if (upStep?.output?.trim()) {
                const artifactKind =
                  typeof upNode?.fields.artifactKind === "string" ? upNode.fields.artifactKind : "";
                const isImage =
                  upNode?.kind === "image" &&
                  artifactKind !== "doc" &&
                  artifactKind !== "whiteboard" &&
                  artifactKind !== "webpage" &&
                  artifactKind !== "presentation" &&
                  upNode.fields.media !== "video";
                const label =
                  (typeof upNode?.fields.artifactTitle === "string" &&
                    upNode.fields.artifactTitle.trim()) ||
                  (typeof upNode?.fields.label === "string" && upNode.fields.label.trim()) ||
                  (typeof upNode?.fields.title === "string" && upNode.fields.title.trim()) ||
                  (isImage
                    ? isZh
                      ? "生成图片"
                      : "Generated image"
                    : isZh
                      ? "上游方案"
                      : "Upstream");
                incomingData.push({ nodeId: upId, label, isImage, output: upStep.output });
              }
            }
            const selectTitle = typeof f.selectTitle === "string" ? f.selectTitle.trim() : "";
            const question = typeof f.question === "string" ? f.question.trim() : "";
            extraApproval = {
              confirmMode,
              formMode,
              autoInstruction:
                typeof f.autoInstruction === "string" ? f.autoInstruction.trim() : "",
              selectMode,
              continueLabel: typeof f.continueLabel === "string" ? f.continueLabel.trim() : "",
              allowRegenerate: f.allowRegenerate !== "no",
              feedbackRequired: f.feedbackRequired === "yes",
              liveDescription: confirmMode === "select" ? selectTitle || question : question,
              liveQuestionsJson: typeof f.questionsJson === "string" ? f.questionsJson : undefined,
              upstreamCandidates: extractCandidates(incomingData),
              upstreamNodeIds: incomingIds,
            };
          }
          formLiveByCanvasId.set(canvasId, {
            status: step?.status ?? "idle",
            stepId: step?.id,
            output: step?.output ?? null,
            branch: step?.branch ?? null,
            error: step?.error ?? null,
            runActive,
            ...extraApproval,
          });
        } else {
          const roleLabel =
            wfNode?.kind === "llm" || wfNode?.kind === "agent"
              ? isZh
                ? "AI 处理"
                : "AI Step"
              : wfNode?.kind === "browser"
                ? isZh
                  ? "浏览器"
                  : "Browser"
                : wfNode?.kind === "tool"
                  ? isZh
                    ? "工具调用"
                    : "Tool"
                  : wfNode?.kind === "canvas_op"
                    ? isZh
                      ? "画布操作"
                      : "Canvas Op"
                    : wfNode?.kind === "subworkflow"
                      ? isZh
                        ? "子工作流"
                        : "Subworkflow"
                      : isZh
                        ? "画布产物"
                        : "Artifact";
          nativeBadgeByCanvasId.set(canvasId, {
            roleLabel,
            status: step?.status ?? "idle",
            stepId: step?.id,
            error: step?.error ?? null,
            onRetryStep: step?.id ? (sid) => void retryStep(flow.id, sid) : undefined,
            onRunFromHere: () => void runFlow(flow.id, wfNodeId),
          });
        }
      }

      const hasUpstreamUpdate = Boolean(
        snap?.detail &&
          flow.syncedRevision !== undefined &&
          snap.detail.revision > flow.syncedRevision,
      );
      const hasLocalChanges = computeCanvasFlowLocalDirty({
        flow,
        detail: snap?.detail ?? null,
        hasUpstreamUpdate,
        basicNodes,
        images,
        canvasForms,
      });
      flowSummaryById.set(flow.id, {
        liveTitle: snap?.detail?.summary.title || flow.title,
        runStatus,
        doneCount,
        totalCount: flow.stepOrder.length,
        hasUpstreamUpdate,
        hasLocalChanges,
        hasSyncConflict: conflictFlowIds.has(flow.id) || (hasUpstreamUpdate && hasLocalChanges),
      });
    }

    return { formLiveByCanvasId, nativeBadgeByCanvasId, flowSummaryById };
  }, [
    basicNodes,
    bridge,
    canvasForms,
    conflictFlowIds,
    flows,
    images,
    isZh,
    snapshots,
    retryStep,
    runFlow,
  ]);

  return React.useMemo(
    () => ({
      ...derived,
      syncingFlowIds,
      startingRunFlowIds,
      runFlow,
      stopFlow,
      retryStep,
      retryUpstream,
      decideApproval,
      syncFromUpstream,
      pushToWorkflow,
    }),
    [
      derived,
      syncingFlowIds,
      startingRunFlowIds,
      runFlow,
      stopFlow,
      retryStep,
      retryUpstream,
      decideApproval,
      syncFromUpstream,
      pushToWorkflow,
    ],
  );
}
