import type { LoomMediaModelsResult, LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type {
  LoomNotificationChannel,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowDefinition,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import type { FlowEdge, FlowNode } from "@designpod/canvas-workbench";
import type { ConnectedModelChoice } from "@designpod/core";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { normalizeConditionRoutes } from "../LoomWorkflowConditionCard";
import type { LoomWorkflowBotOption, LoomWorkflowFlowNodeData } from "../LoomWorkflowNodeCard";
import type { WorkflowOptionItem } from "./WorkflowAdvancedNodeCard";
import type { LoomWorkflowEdgeData } from "./workflow-constants";

export interface WorkflowNodeActionsBag {
  handleRunWorkflow: (overrideTriggerInput?: string) => Promise<void>;
  handleRerunStep: (nodeId: string) => Promise<void>;
  handleSubmitApproval: (nodeId: string, input: LoomWorkflowApprovalSubmitInput) => Promise<void>;
  handleUploadNodeAssets: (nodeId: string, files: File[]) => Promise<void>;
  onOpenCanvasCard?: (target: { projectId: string; cardId: string }) => void;
  onOpenMessagingSettings?: () => void;
  projectId?: string | null;
  activeRunProjectId?: string;
}

export function buildWorkflowFlowNodes(params: {
  workflow: LoomWorkflowDefinition | null;
  workflowRef: MutableRefObject<LoomWorkflowDefinition | null>;
  mentionableNodes: readonly { id: string; kind: LoomWorkflowNodeKind; title: string }[];
  availableWorkflows: readonly WorkflowOptionItem[];
  selectedNodeSet: ReadonlySet<string>;
  bots: readonly LoomWorkflowBotOption[];
  mediaModels: LoomMediaModelsResult | null;
  connectedModels: readonly ConnectedModelChoice[];
  defaultModelKey: string;
  modelsLoaded: boolean;
  installedSkills: readonly {
    name: string;
    description?: string | null;
    source?: string | null;
  }[];
  notificationChannels: readonly LoomNotificationChannel[];
  personalAssets: readonly LoomPersonalAsset[];
  activeRun: LoomWorkflowRun | null;
  nodeActionsRef: MutableRefObject<WorkflowNodeActionsBag>;
  scheduleSave: (
    nextWf: LoomWorkflowDefinition,
    immediate?: boolean,
    historyOpts?: { record?: boolean; mergeKey?: string },
  ) => void;
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setPreviewImage: Dispatch<SetStateAction<{ url: string; title: string } | null>>;
}): FlowNode<LoomWorkflowFlowNodeData>[] {
  const {
    workflow,
    workflowRef,
    mentionableNodes,
    availableWorkflows,
    selectedNodeSet,
    bots,
    mediaModels,
    connectedModels,
    defaultModelKey,
    modelsLoaded,
    installedSkills,
    notificationChannels,
    personalAssets,
    activeRun,
    nodeActionsRef,
    scheduleSave,
    setSelectedNodeIds,
    setPreviewImage,
  } = params;
  if (!workflow) return [];
  const upstreamTargets = new Set(workflow.edges.map((e) => e.target));
  return workflow.nodes.map((node: LoomWorkflowNode) => ({
    id: node.id,
    type: "workflowNode",
    position: node.position,
    selected: selectedNodeSet.has(node.id),
    data: {
      nodeProps: {
        workflowId: workflow.id,
        runId: activeRun?.id,
        node,
        allNodes: mentionableNodes,
        availableWorkflows,
        bots,
        mediaModels,
        connectedModels,
        defaultModelKey,
        modelsLoaded,
        installedSkills,
        notificationChannels,
        stepRun: activeRun?.stepRuns[node.id],
        selected: selectedNodeSet.has(node.id),
        hasUpstreamInput: upstreamTargets.has(node.id),
        personalAssets,
        isRunningWorkflow: activeRun?.status === "running",
        onUpdateNode: (patch) => {
          const current = workflowRef.current;
          if (!current) return;
          const prevNode = current.nodes.find((n) => n.id === node.id);
          let nextEdges = current.edges;
          if (prevNode?.kind === "condition" && patch.config && "routes" in patch.config) {
            const nextRoutes = normalizeConditionRoutes(patch.config.routes);
            const routeLabelById = new Map(nextRoutes.map((r) => [r.id, r.label]));
            nextEdges = current.edges
              .filter(
                (e) =>
                  e.source !== node.id ||
                  !e.branch ||
                  e.branch === "default" ||
                  routeLabelById.has(e.branch),
              )
              .map((e) => {
                if (e.source === node.id && e.branch && routeLabelById.has(e.branch)) {
                  const nextLabel = routeLabelById.get(e.branch);
                  if (e.label !== nextLabel) return { ...e, label: nextLabel };
                }
                return e;
              });
          }
          scheduleSave(
            {
              ...current,
              nodes: current.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)),
              edges: nextEdges,
            },
            false,
            { mergeKey: `node:${node.id}` },
          );
        },
        onDeleteNode: () => {
          const current = workflowRef.current;
          if (!current) return;
          scheduleSave(
            {
              ...current,
              nodes: current.nodes.filter((n) => n.id !== node.id),
              edges: current.edges.filter((e) => e.source !== node.id && e.target !== node.id),
            },
            true,
          );
          setSelectedNodeIds((prev) => prev.filter((id) => id !== node.id));
        },
        onRunWorkflow: (input) => void nodeActionsRef.current.handleRunWorkflow(input),
        onRerunStep: () => void nodeActionsRef.current.handleRerunStep(node.id),
        onSubmitApproval: (input) => nodeActionsRef.current.handleSubmitApproval(node.id, input),
        onUploadAssets: (files) => nodeActionsRef.current.handleUploadNodeAssets(node.id, files),
        onPreviewImage: (url, title) => setPreviewImage({ url, title }),
        onOpenCanvasCard: nodeActionsRef.current.onOpenCanvasCard
          ? (cardId) =>
              nodeActionsRef.current.onOpenCanvasCard?.({
                projectId:
                  nodeActionsRef.current.activeRunProjectId ||
                  nodeActionsRef.current.projectId ||
                  "active",
                cardId,
              })
          : undefined,
        onOpenMessagingSettings: () => nodeActionsRef.current.onOpenMessagingSettings?.(),
      },
    },
  }));
}

export function buildWorkflowFlowEdges(params: {
  workflow: LoomWorkflowDefinition | null;
  activeRun: LoomWorkflowRun | null;
  selectedEdgeSet: ReadonlySet<string>;
  onDeleteEdge: (edgeId: string) => void;
}): FlowEdge<LoomWorkflowEdgeData>[] {
  const { workflow, activeRun, selectedEdgeSet, onDeleteEdge } = params;
  if (!workflow) return [];
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  return workflow.edges
    .filter((edge) => nodeMap.has(edge.source) && nodeMap.has(edge.target))
    .map((edge) => {
      const src = nodeMap.get(edge.source)!;
      const dst = nodeMap.get(edge.target)!;
      const srcStatus = activeRun?.stepRuns[src.id]?.status;
      const dstStatus = activeRun?.stepRuns[dst.id]?.status;
      const isApprovalTargetWire =
        dst.kind === "approval" && (dstStatus === "waiting" || !activeRun);
      const isPendingDownstreamWire =
        (src.kind === "approval" && dstStatus !== "succeeded") ||
        (Boolean(activeRun) && srcStatus === "succeeded" && dstStatus !== "succeeded");
      let sourceHandle: string | undefined;
      if (src.kind === "condition") {
        const routes = normalizeConditionRoutes(src.config.routes);
        if (edge.branch && routes.some((r) => r.id === edge.branch)) {
          sourceHandle = edge.branch;
        } else if (edge.branch === "default") {
          sourceHandle = "default";
        } else {
          sourceHandle = routes[0]?.id;
        }
      }
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...(sourceHandle ? { sourceHandle } : {}),
        type: "workflow",
        selected: selectedEdgeSet.has(edge.id),
        data: {
          label: edge.label,
          stroke: isApprovalTargetWire ? "var(--primary)" : "var(--muted-foreground)",
          strokeWidth: isApprovalTargetWire ? 2 : 1.5,
          strokeOpacity: isApprovalTargetWire ? 0.75 : isPendingDownstreamWire ? 0.45 : 0.5,
          strokeDasharray: isPendingDownstreamWire ? "4 4" : undefined,
          onDeleteEdge,
        },
      };
    });
}
