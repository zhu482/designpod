import type {
  FlowConnection,
  FlowEdge,
  FlowEdgeChange,
  FlowEdgeProps,
  FlowNode,
  FlowNodeChange,
  LoomFlowCanvasApi,
} from "@designpod/canvas-workbench";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  LoomFlowCanvasShell,
  onLoomCanvasEvent,
} from "@designpod/canvas-workbench";
import type { LoomMediaModelsResult, LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type {
  LoomNotificationChannel,
  LoomWorkflowApprovalSubmitInput,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
import type { ConnectedModelChoice } from "@designpod/core";
import { ListSearchInput, toast } from "@designpod/ui-web";
import { useQuery } from "@tanstack/react-query";
import { MediaLightbox } from "../../../components/MediaLightbox";
import {
  Bot,
  Check,
  CircleCheck as CheckCircle2,
  Check as ClipboardCheck,
  Clock as Clock3,
  FileText,
  GitBranch,
  Hand,
  History,
  Image as ImageIcon,
  Map as MapIcon,
  Maximize2,
  Minus,
  MousePointer2,
  Play,
  Plus,
  Redo2,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Waypoints,
  X,
  Zap,
} from "lucide-react";
import type { MessageDescriptor } from "@lingui/core";
import { msg, t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../../components/ConfirmDialog";
import {
  DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY,
  loomMediaApi,
  loomNotificationChannelsApi,
  loomPersonalAssetsApi,
  loomWorkflowsApi,
} from "../../../lib/loom/loom-api-client";
import {
  emitLoomWorkflowsChanged,
  DESIGNPOD_WORKFLOWS_CHANGED_EVENT,
} from "../../../lib/loom/loom-workflow-bridge";
import { connectedModelOptions } from "../../../lib/models/model-catalog";
import { useSpaceQueries } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { collectReadyModelsForSurface } from "../../model-settings/LoomMediaConfigSection";
import type { WorkflowComposerScope } from "../composer/workflow-focus-context";
import { ShellTopBarSlot } from "../shell-topbar-context";
import { normalizeConditionRoutes } from "./LoomWorkflowConditionCard";
import type { LoomWorkflowBotOption, LoomWorkflowFlowNodeData } from "./LoomWorkflowNodeCard";
import { getWorkflowNodeWidth, LoomWorkflowFlowNode } from "./LoomWorkflowNodeCard";

interface LoomWorkflowsViewProps {
  agentId?: string;
  projectId?: string | null;
  bots?: readonly LoomWorkflowBotOption[];
  initialWorkflowId?: string | null;
  onConsumeInitialWorkflow?: () => void;
  onOpenCanvasCard?: (target: { projectId: string; cardId: string }) => void;
  onOpenLibrary?: () => void;
  onOpenMessagingSettings?: () => void;
  floatingComposer?: ReactNode;
  onWorkflowScopeChange?: (scope: WorkflowComposerScope | null) => void;
}

type SidebarFilter = "all" | "running" | "waiting";

type PaletteCategory = "input" | "ai" | "condition" | "output";

const PALETTE_CATEGORY_ORDER: readonly PaletteCategory[] = ["input", "ai", "condition", "output"];

const PALETTE_CATEGORY_LABELS: Readonly<Record<PaletteCategory, MessageDescriptor>> = {
  input: msg`Input`,
  ai: msg`AI`,
  condition: msg`Condition`,
  output: msg`Output`,
};

interface NodePaletteEntry {
  kind: LoomWorkflowNodeKind;
  category: PaletteCategory;
  label: MessageDescriptor;
  subtitle: MessageDescriptor;
  icon: typeof Zap;
  iconColor: string;
  buildDefaultConfig: (
    translate: (descriptor: MessageDescriptor) => string,
  ) => Record<string, unknown>;
}

const NODE_PALETTE: readonly NodePaletteEntry[] = [
  {
    kind: "trigger",
    category: "input",
    label: msg`Trigger`,
    subtitle: msg`Form entry`,
    icon: Zap,
    iconColor: "text-warning",
    buildDefaultConfig: () => ({ triggerType: "manual", defaultInput: "" }),
  },
  {
    kind: "asset",
    category: "input",
    label: msg`Assets`,
    subtitle: msg`Library reference`,
    icon: FileText,
    iconColor: "text-muted-foreground",
    buildDefaultConfig: () => ({ assetIds: [], text: "" }),
  },
  {
    kind: "llm",
    category: "ai",
    label: msg`AI Step`,
    subtitle: msg`Deep reasoning`,
    icon: Bot,
    iconColor: "text-success",
    buildDefaultConfig: (translate) => ({
      executionMode: "model",
      prompt: translate(msg`Execute the next creation step based on upstream content:\n{{input}}`),
    }),
  },
  {
    kind: "condition",
    category: "condition",
    label: msg`Condition`,
    subtitle: msg`Branch routing`,
    icon: GitBranch,
    iconColor: "text-warning",
    buildDefaultConfig: (translate) => ({
      rule: translate(
        msg`Evaluate whether upstream output meets the criteria; route to yes if met, otherwise no.`,
      ),
    }),
  },
  {
    kind: "approval",
    category: "condition",
    label: msg`User Approval`,
    subtitle: msg`Human decision node`,
    icon: ClipboardCheck,
    iconColor: "text-warning",
    buildDefaultConfig: (translate) => ({
      mode: "ai",
      questionPrompt: translate(
        msg`Distill 2 key multiple-choice questions for a quick user decision.`,
      ),
    }),
  },
  {
    kind: "artifact",
    category: "output",
    label: msg`Canvas Artifact`,
    subtitle: msg`Image/Video/Doc/Board/Web/Slides`,
    icon: ImageIcon,
    iconColor: "text-[#6E56CF]",
    buildDefaultConfig: () => ({
      kind: "image",
      aspect: "1:1",
      resolution: "1K",
      deliverToCanvas: true,
      prompt: "{{input}}",
    }),
  },
  {
    kind: "notify",
    category: "output",
    label: msg`Notify & Sync`,
    subtitle: msg`Completion alert`,
    icon: Send,
    iconColor: "text-muted-foreground",
    buildDefaultConfig: (translate) => ({
      channel: "workspace",
      message: translate(msg`Workflow step completed.`),
    }),
  },
];

function computeRunProgress(
  workflow: LoomWorkflowDefinition | null | undefined,
  run: LoomWorkflowRun | null | undefined,
): { completed: number; total: number } {
  if (!workflow) return { completed: 0, total: 0 };
  const execNodes = workflow.nodes.filter((n) => n.kind !== "note");
  const total = execNodes.length;
  if (!run) return { completed: 0, total };
  let completed = 0;
  for (const node of execNodes) {
    const st = run.stepRuns[node.id]?.status;
    if (st === "succeeded" || st === "skipped") completed += 1;
  }
  return { completed, total };
}

function formatRelativeTime(ts?: number): string {
  if (!ts) return coreT`Not run`;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return coreT`Just now`;
  if (diffSec < 3600) return coreT`${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return coreT`${Math.floor(diffSec / 3600)}h ago`;
  return coreT`${Math.floor(diffSec / 86400)}d ago`;
}

function estimateWorkflowNodeHeight(kind: LoomWorkflowNodeKind): number {
  if (kind === "approval") return 460;
  if (kind === "llm" || kind === "artifact" || kind === "media") return 390;
  if (kind === "trigger" || kind === "asset") return 340;
  return 310;
}

function hasCrampedNodeOverlap(nodes: readonly LoomWorkflowNode[]): boolean {
  const padX = 28;
  const padY = 24;
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i]!;
    const aw = getWorkflowNodeWidth(a.kind);
    const ah = estimateWorkflowNodeHeight(a.kind) * 0.72;
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j]!;
      const bw = getWorkflowNodeWidth(b.kind);
      const bh = estimateWorkflowNodeHeight(b.kind) * 0.72;
      const overlapX =
        a.position.x < b.position.x + bw + padX && b.position.x < a.position.x + aw + padX;
      const overlapY =
        a.position.y < b.position.y + bh + padY && b.position.y < a.position.y + ah + padY;
      if (overlapX && overlapY) return true;
    }
  }
  return false;
}

function buildAutoLayoutPositions(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): Record<string, { x: number; y: number }> {
  const depthMap = new Map<string, number>();
  for (const n of nodes) depthMap.set(n.id, 0);
  // Longest-path layering bounded by node count to handle arbitrary DAGs safely.
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of edges) {
      const sd = depthMap.get(edge.source) ?? 0;
      const td = depthMap.get(edge.target) ?? 0;
      if (sd + 1 > td) {
        depthMap.set(edge.target, sd + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const columns = new Map<number, LoomWorkflowNode[]>();
  for (const node of nodes) {
    const col = depthMap.get(node.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(node);
    columns.set(col, list);
  }

  const sortedColKeys = Array.from(columns.keys()).sort((a, b) => a - b);
  const nextPositions: Record<string, { x: number; y: number }> = {};
  let cursorX = 80;
  const colGap = 112;
  const rowGap = 56;

  for (const colIdx of sortedColKeys) {
    const colNodes = columns.get(colIdx) ?? [];
    colNodes.sort((a, b) => a.position.y - b.position.y);
    const colWidth = colNodes.reduce((max, n) => Math.max(max, getWorkflowNodeWidth(n.kind)), 320);
    const heights = colNodes.map((n) => estimateWorkflowNodeHeight(n.kind));
    const totalHeight =
      heights.reduce((sum, h) => sum + h, 0) + Math.max(0, colNodes.length - 1) * rowGap;
    let cursorY = Math.max(64, Math.round(320 - totalHeight / 2));

    colNodes.forEach((node, rowIdx) => {
      nextPositions[node.id] = {
        x: cursorX,
        y: cursorY,
      };
      cursorY += (heights[rowIdx] ?? 320) + rowGap;
    });
    cursorX += colWidth + colGap;
  }
  return nextPositions;
}

interface LoomWorkflowEdgeData extends Record<string, unknown> {
  label?: string;
  stroke: string;
  strokeWidth: number;
  strokeOpacity: number;
  strokeDasharray?: string;
  onDeleteEdge?: (edgeId: string) => void;
}

function LoomWorkflowBezierEdge({
  id,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  selected,
  data,
}: FlowEdgeProps) {
  const { t } = useLingui();
  const edgeData = (data ?? {}) as Partial<LoomWorkflowEdgeData>;
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.42,
  });

  const stroke = selected ? "#141518" : (edgeData.stroke ?? "#8E929B");
  const strokeWidth = selected ? 2 : (edgeData.strokeWidth ?? 1.5);
  const strokeOpacity = selected ? 1 : (edgeData.strokeOpacity ?? 0.5);
  const label =
    typeof edgeData.label === "string" && edgeData.label.trim().length > 0
      ? edgeData.label
      : undefined;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={18}
        style={{
          stroke,
          strokeWidth,
          strokeOpacity,
          strokeDasharray: !selected ? edgeData.strokeDasharray : undefined,
        }}
      />
      {(label || selected) && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
            className="nodrag nopan flex flex-col items-center gap-1"
          >
            {selected && (
              <button
                type="button"
                title={t`Delete connection`}
                onClick={(e) => {
                  e.stopPropagation();
                  edgeData.onDeleteEdge?.(id);
                }}
                className="flex size-5 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground shadow-sm transition-transform hover:scale-110"
              >
                ×
              </button>
            )}
            {label && (
              <span className="rounded-full border border-black/[0.12] bg-card px-2 py-0.5 text-caption font-medium text-muted-foreground shadow-xs">
                {label}
              </span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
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
  initialWorkflowId,
  onConsumeInitialWorkflow,
  onOpenCanvasCard,
  onOpenLibrary,
  onOpenMessagingSettings,
  floatingComposer,
  onWorkflowScopeChange,
}: LoomWorkflowsViewProps) {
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
  const [savingStatus, setSavingStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [historyOpen, setHistoryOpen] = useState(false);

  // Canvas interaction state (shared ReactFlow workbench shell)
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

  // HUD popovers & canvas appearance (aligned with Main Canvas LoomCanvasStage)
  const [openHudMenu, setOpenHudMenu] = useState<
    "none" | "add-node" | "node-search" | "canvas-settings"
  >("none");
  const [pickerSearch, setPickerSearch] = useState("");
  const [nodeSearchQuery, setNodeSearchQuery] = useState("");
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [canvasBackground, setCanvasBackground] = useState<"dots" | "grid" | "none">("dots");
  const [canvasTone, setCanvasTone] = useState<"default" | "warm-gray" | "cool-gray">("default");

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
      if (key === "v") {
        setToolMode("select");
      } else if (key === "h") {
        setToolMode("hand");
      } else if (event.key === "Escape") {
        setOpenHudMenu("none");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Asset picker modal & image lightbox preview
  const [personalAssets, setPersonalAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [mediaModels, setMediaModels] = useState<LoomMediaModelsResult | null>(null);
  const [connectedModels, setConnectedModels] = useState<readonly ConnectedModelChoice[]>([]);
  const queries = useSpaceQueries();
  const rpc = useSpaceRpc();
  const agentSkillsQuery = useQuery(queries.agentSkills.list.queryOptions());
  const notificationChannelsQuery = useQuery({
    queryKey: DESIGNPOD_NOTIFICATION_CHANNELS_QUERY_KEY,
    queryFn: () => loomNotificationChannelsApi.list(),
    refetchOnWindowFocus: true,
  });
  const notificationChannels: readonly LoomNotificationChannel[] =
    notificationChannelsQuery.data ?? [];
  const installedSkills = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ name: string; description?: string | null; source?: string | null }> = [];
    for (const s of agentSkillsQuery.data ?? []) {
      const name = s.name?.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      list.push({
        name,
        description: s.description ?? null,
        source: s.source ?? null,
      });
    }
    return list;
  }, [agentSkillsQuery.data]);
  const [assetPickerNodeId, setAssetPickerNodeId] = useState<string | null>(null);
  const [assetPickerFilter, setAssetPickerFilter] = useState<"all" | "images" | "files">("all");
  const [assetPickerSearch, setAssetPickerSearch] = useState("");
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const pendingWorkflowRef = useRef<LoomWorkflowDefinition | null>(null);
  const summariesRef = useRef<LoomWorkflowSummary[]>(summaries);
  summariesRef.current = summaries;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const selfEmitCountRef = useRef(0);

  const notifyWorkflowChanged = useCallback((workflowId?: string | null) => {
    selfEmitCountRef.current += 1;
    try {
      emitLoomWorkflowsChanged(workflowId);
    } finally {
      selfEmitCountRef.current = Math.max(0, selfEmitCountRef.current - 1);
    }
  }, []);

  const activeRun = useMemo(() => {
    if (activeRunId) {
      return runs.find((r) => r.id === activeRunId) ?? runs[0] ?? null;
    }
    return runs[0] ?? null;
  }, [runs, activeRunId]);

  const selectedWorkflowNode = useMemo(() => {
    if (!workflow || selectedNodeIds.length !== 1) return null;
    const targetId = selectedNodeIds[0];
    return workflow.nodes.find((n) => n.id === targetId) ?? null;
  }, [selectedNodeIds, workflow]);

  const clearSelectedWorkflowNode = useCallback(() => {
    setSelectedNodeIds([]);
  }, []);

  useEffect(() => {
    if (!onWorkflowScopeChange) return;
    onWorkflowScopeChange({
      workflow,
      selectedNode: selectedWorkflowNode,
      latestRun: activeRun,
      onClearSelectedNode: clearSelectedWorkflowNode,
    });
  }, [activeRun, clearSelectedWorkflowNode, onWorkflowScopeChange, selectedWorkflowNode, workflow]);

  useEffect(() => {
    return () => {
      onWorkflowScopeChange?.(null);
    };
  }, [onWorkflowScopeChange]);

  const refreshSummaries = useCallback(async (selectFallbackId?: string) => {
    try {
      const res = await loomWorkflowsApi.list();
      setSummaries(res.workflows);
      setSelectedId((prev) => {
        if (selectFallbackId) return selectFallbackId;
        if (prev && res.workflows.some((s) => s.workflow.id === prev)) return prev;
        return res.workflows[0]?.workflow.id ?? null;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to load workflows`);
    } finally {
      setLoadingList(false);
    }
  }, [t]);

  const loadWorkflowDetail = useCallback(
    async (wfId: string, options?: { preserveSelection?: boolean }) => {
      try {
        const res = await loomWorkflowsApi.get(wfId);
        let loadedWorkflow = res.workflow;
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
            })
            .catch(() => {});
        }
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
        toast.error(err instanceof Error ? err.message : t`Failed to load workflow details`);
      }
    },
    [t],
  );

  // Live-sync workflow canvas whenever external AI workflow tools create/patch/delete/run a workflow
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
              : res.workflows[0]?.workflow.id ?? null);

          if (!targetId) {
            setSelectedId(null);
            setWorkflow(null);
            setRuns([]);
            setActiveRunId(null);
            return;
          }

          if (targetId !== currentId) {
            setSelectedId(targetId);
            await loadWorkflowDetail(targetId);
            window.setTimeout(() => canvasApiRef.current?.fitView(0.18), 80);
          } else {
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
  }, [loadWorkflowDetail]);

  const refreshAssets = useCallback(async () => {
    try {
      const res = await loomPersonalAssetsApi.list();
      setPersonalAssets(res.assets);
    } catch {
      // Non-fatal if library hasn't been initialized yet.
    }
  }, []);

  const handleUploadNodeAssets = async (nodeId: string, files: File[]) => {
    if (!workflow || files.length === 0) return;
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
      await refreshAssets();
      const targetNode = workflow.nodes.find((n) => n.id === nodeId);
      if (!targetNode) return;
      const existingIds = Array.isArray(targetNode.config.assetIds)
        ? (targetNode.config.assetIds as unknown[]).filter(
            (x): x is string => typeof x === "string",
          )
        : [];
      const mergedIds = Array.from(new Set([...existingIds, ...uploadedIds]));
      const nextWf: LoomWorkflowDefinition = {
        ...workflow,
        nodes: workflow.nodes.map((n) =>
          n.id === nodeId ? { ...n, config: { ...n.config, assetIds: mergedIds } } : n,
        ),
      };
      scheduleSave(nextWf, true);
      toast.success(t`Uploaded and bound ${uploadedIds.length} asset(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to upload assets`);
    }
  };

  const loadReadyMediaModels = useCallback(async () => {
    try {
      const [modelsRes, configRes] = await Promise.all([
        loomMediaApi.getModels(),
        loomMediaApi.getConfig(false).catch(() => null),
      ]);
      if (!configRes) {
        setMediaModels(modelsRes);
        return;
      }
      const readyImages = collectReadyModelsForSurface("image", modelsRes, configRes).map(
        (entry) => entry.model,
      );
      const readyVideos = collectReadyModelsForSurface("video", modelsRes, configRes).map(
        (entry) => entry.model,
      );
      const readyMusic = collectReadyModelsForSurface("music", modelsRes, configRes).map(
        (entry) => entry.model,
      );
      setMediaModels({
        ...modelsRes,
        image: readyImages,
        video: readyVideos,
        music: readyMusic,
      });
    } catch {
      // Non-fatal if media bridge is unavailable
    }
  }, []);

  useEffect(() => {
    void refreshSummaries();
    void refreshAssets();
    void loadReadyMediaModels();
  }, [refreshSummaries, refreshAssets, loadReadyMediaModels]);

  useEffect(() => {
    return onLoomCanvasEvent("loom:media-config-saved", () => {
      void loadReadyMediaModels();
    });
  }, [loadReadyMediaModels]);

  useEffect(() => {
    const onChanged = () => {
      void refreshSummaries();
    };
    window.addEventListener("loom:workflows-changed", onChanged);
    return () => window.removeEventListener("loom:workflows-changed", onChanged);
  }, [refreshSummaries]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([rpc.models.credentials(), rpc.models.list()])
      .then(([creds, catalog]) => {
        if (cancelled) return;
        setConnectedModels(connectedModelOptions(creds, catalog));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rpc]);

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

  // Poll live running status while activeRun is running
  useEffect(() => {
    if (!activeRun || activeRun.status !== "running") return;
    const runId = activeRun.id;
    const wfId = activeRun.workflowId;
    const timer = window.setInterval(() => {
      void loomWorkflowsApi
        .getRun(runId)
        .then(({ run }) => {
          setRuns((prev) => {
            const exists = prev.some((r) => r.id === run.id);
            return exists ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev];
          });
          if (run.status !== "running") {
            void refreshSummaries();
            void loomWorkflowsApi.listRuns(wfId).then((r) => setRuns(r.runs));
            if (
              Object.values(run.stepRuns).some(
                (step) =>
                  step.status === "succeeded" && (step.outputCanvasCardId || step.outputPath),
              )
            ) {
              window.dispatchEvent(new CustomEvent("loom:canvas-refresh-now"));
            }
          }
        })
        .catch(() => {});
    }, 1400);
    return () => window.clearInterval(timer);
  }, [activeRun?.id, activeRun?.status, activeRun?.workflowId, refreshSummaries]);

  const flushSaveWorkflow = useCallback(async (nextWf: LoomWorkflowDefinition) => {
    setSavingStatus("saving");
    try {
      const res = await loomWorkflowsApi.update(nextWf.id, {
        name: nextWf.name,
        description: nextWf.description,
        nodes: nextWf.nodes,
        edges: nextWf.edges,
      });
      setSavingStatus("saved");
      setSummaries((prev) =>
        prev.map((s) => (s.workflow.id === res.workflow.id ? { ...s, workflow: res.workflow } : s)),
      );
      notifyWorkflowChanged(res.workflow.id);
    } catch (err) {
      setSavingStatus("idle");
      toast.error(err instanceof Error ? err.message : t`Failed to save workflow`);
    }
  }, [t]);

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
          JSON.stringify(prevWf.nodes) !== JSON.stringify(nextWf.nodes) ||
          JSON.stringify(prevWf.edges) !== JSON.stringify(nextWf.edges);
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
              snapshot: structuredClone({
                name: prevWf.name,
                description: prevWf.description,
                nodes: prevWf.nodes,
                edges: prevWf.edges,
              }),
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
          if (pendingWorkflowRef.current) {
            void flushSaveWorkflow(pendingWorkflowRef.current);
          }
        }, 550);
      }
    },
    [flushSaveWorkflow, syncWfHistoryState],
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
        snapshot: structuredClone({
          name: current.name,
          description: current.description,
          nodes: current.nodes,
          edges: current.edges,
        }),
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
      scheduleSave(restored, true, { record: false });
      syncWfHistoryState();
      toast.message(redo ? t`Workflow action redone` : t`Workflow action undone`);
    },
    [scheduleSave, syncWfHistoryState, t],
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

  const handleCreateWorkflow = async () => {
    try {
      const idSuffix = Date.now().toString(36);
      const tId = `n-trig-${idSuffix}`;
      const lId = `n-llm-${idSuffix}`;
      const aId = `n-art-${idSuffix}`;
      const res = await loomWorkflowsApi.create({
        name: t`New Workflow ${summaries.length + 1}`,
        description: t`Custom multi-step automated creative workflow`,
        nodes: [
          {
            id: tId,
            kind: "trigger",
            title: t`Trigger`,
            subtitle: t`Form entry`,
            position: { x: 80, y: 200 },
            config: { triggerType: "manual", defaultInput: "" },
          },
          {
            id: lId,
            kind: "llm",
            title: t`AI Step`,
            subtitle: t`Plan generation`,
            position: { x: 520, y: 200 },
            config: { prompt: t`Generate a complete execution plan based on the following input:\n{{input}}` },
          },
          {
            id: aId,
            kind: "artifact",
            title: t`Canvas Artifact`,
            subtitle: t`Write to canvas`,
            position: { x: 990, y: 200 },
            config: { kind: "document", title: t`Workflow Plan` },
          },
        ],
        edges: [
          { id: `e-${tId}-${lId}`, source: tId, target: lId },
          { id: `e-${lId}-${aId}`, source: lId, target: aId },
        ],
      });
      await refreshSummaries(res.workflow.id);
      notifyWorkflowChanged(res.workflow.id);
      toast.success(t`Workflow created`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to create workflow`);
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
    if (!workflow) return;
    try {
      if (pendingWorkflowRef.current && saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        await flushSaveWorkflow(pendingWorkflowRef.current);
      }
      const triggerNode = workflow.nodes.find((n) => n.kind === "trigger");
      const defaultInput =
        typeof triggerNode?.config.defaultInput === "string"
          ? triggerNode.config.defaultInput
          : undefined;
      const { run } = await loomWorkflowsApi.startRun(workflow.id, {
        triggerInput: overrideTriggerInput ?? defaultInput,
        agentId,
        ...(projectId ? { projectId } : {}),
      });
      setRuns((prev) => [run, ...prev]);
      setActiveRunId(run.id);
      void refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to start workflow`);
    }
  };

  const handleStopRun = async () => {
    if (!activeRun) return;
    try {
      const { run } = await loomWorkflowsApi.cancelRun(activeRun.id);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      toast.success(t`Current run stopped`);
      void refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to stop run`);
    }
  };

  const handleRerunStep = async (nodeId: string) => {
    if (!activeRun) return;
    try {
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
      const { run } = await loomWorkflowsApi.submitApproval(activeRun.id, nodeId, input);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      void refreshSummaries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t`Failed to submit approval`);
    }
  };

  const handleAddNode = (entry: NodePaletteEntry) => {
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
    const nextWf: LoomWorkflowDefinition = {
      ...current,
      nodes: [...current.nodes, newNode],
    };
    scheduleSave(nextWf, true);
    setSelectedNodeIds([newNode.id]);
    setSelectedEdgeIds([]);
    setOpenHudMenu("none");
    setPickerSearch("");
  };

  const handleAutoLayout = () => {
    const current = workflowRef.current;
    if (!current) return;
    const posMap = buildAutoLayoutPositions(current.nodes, current.edges);
    const nextWf: LoomWorkflowDefinition = {
      ...current,
      nodes: current.nodes.map((n) => ({
        ...n,
        position: posMap[n.id] ?? n.position,
      })),
    };
    scheduleSave(nextWf, true);
    window.requestAnimationFrame(() => {
      canvasApiRef.current?.fitView({ padding: 0.14, maxZoom: 1, duration: 220 });
    });
    toast.success(t`Node layout auto-arranged`);
  };

  const handleFitView = () => {
    canvasApiRef.current?.fitView({ padding: 0.14, maxZoom: 1, duration: 220 });
  };

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const current = workflowRef.current;
      if (!current) return;
      scheduleSave(
        {
          ...current,
          edges: current.edges.filter((e) => e.id !== edgeId),
        },
        true,
      );
      setSelectedEdgeIds((prev) => prev.filter((id) => id !== edgeId));
    },
    [scheduleSave],
  );

  const handleNodesChange = useCallback((changes: FlowNodeChange[]) => {
    let hasSelectChange = false;
    const selectMap = new Map<string, boolean>();

    for (const ch of changes) {
      if (ch.type === "select") {
        hasSelectChange = true;
        selectMap.set(ch.id, ch.selected);
      }
    }

    if (hasSelectChange) {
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
    let hasSelectChange = false;
    const selectMap = new Map<string, boolean>();
    for (const ch of changes) {
      if (ch.type === "select") {
        hasSelectChange = true;
        selectMap.set(ch.id, ch.selected);
      }
    }
    if (hasSelectChange) {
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
      const movedList = draggedNodes.length > 0 ? draggedNodes : [draggedNode];
      for (const moved of movedList) {
        updates.set(moved.id, {
          x: Math.round(moved.position.x),
          y: Math.round(moved.position.y),
        });
      }
      const nextWf: LoomWorkflowDefinition = {
        ...current,
        nodes: current.nodes.map((n) => {
          const nextPos = updates.get(n.id);
          return nextPos ? { ...n, position: nextPos } : n;
        }),
      };
      scheduleSave(nextWf, false, { mergeKey: "" });
    },
    [scheduleSave],
  );

  const handleDeleteSelected = useCallback(
    ({ nodeIds, edgeIds }: { nodeIds: string[]; edgeIds: string[] }) => {
      const current = workflowRef.current;
      if (!current) return;
      if (nodeIds.length === 0 && edgeIds.length === 0) return;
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
      const exists = current.edges.some((e) => e.source === sourceId && e.target === targetId);
      if (exists) return;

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
        const matchedByHandle = handleId ? routes.find((r) => r.id === handleId) : undefined;
        const chosen =
          matchedByHandle ??
          routes.find((r) => !existingBranches.some((e) => e.branch === r.id)) ??
          routes[0]!;
        branch = chosen.id;
        label = chosen.label || chosen.id;
      }

      const newEdge: LoomWorkflowEdge = {
        id: `e-${sourceId}-${targetId}-${Date.now().toString(36)}`,
        source: sourceId,
        target: targetId,
        ...(branch ? { branch, ...(label ? { label } : {}) } : {}),
      };
      scheduleSave({ ...current, edges: [...current.edges, newEdge] }, true);
    },
    [scheduleSave],
  );

  const filteredSummaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summaries.filter((item) => {
      const st = item.latestRun?.status;
      if (filter === "running" && st !== "running") return false;
      if (filter === "waiting" && st !== "waiting") return false;
      if (q) {
        const hit =
          item.workflow.name.toLowerCase().includes(q) ||
          item.workflow.description.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [summaries, filter, searchQuery]);

  const waitingCount = useMemo(
    () => summaries.filter((s) => s.latestRun?.status === "waiting").length,
    [summaries],
  );

  const progress = computeRunProgress(workflow, activeRun);
  const filteredPalette = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return NODE_PALETTE;
    return NODE_PALETTE.filter(
      (item) =>
        i18n._(item.label).toLowerCase().includes(q) ||
        i18n._(item.subtitle).toLowerCase().includes(q) ||
        i18n._(PALETTE_CATEGORY_LABELS[item.category]).toLowerCase().includes(q),
    );
  }, [pickerSearch, i18n]);

  const matchedSearchNodes = useMemo(() => {
    if (!workflow) return [];
    const q = nodeSearchQuery.trim().toLowerCase();
    if (!q) return workflow.nodes;
    return workflow.nodes.filter(
      (n) => n.title.toLowerCase().includes(q) || (n.subtitle || "").toLowerCase().includes(q),
    );
  }, [workflow, nodeSearchQuery]);

  const assetPickerNode = workflow?.nodes.find((n) => n.id === assetPickerNodeId) ?? null;
  const assetPickerSelectedIds = new Set(
    Array.isArray(assetPickerNode?.config.assetIds)
      ? (assetPickerNode!.config.assetIds as unknown[]).filter(
          (x): x is string => typeof x === "string",
        )
      : [],
  );

  const selectedNodeSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedEdgeSet = useMemo(() => new Set(selectedEdgeIds), [selectedEdgeIds]);

  const nodeActionsRef = useRef({
    handleRunWorkflow,
    handleRerunStep,
    handleSubmitApproval,
    refreshAssets,
    handleUploadNodeAssets,
  });
  nodeActionsRef.current = {
    handleRunWorkflow,
    handleRerunStep,
    handleSubmitApproval,
    refreshAssets,
    handleUploadNodeAssets,
  };

  const flowNodes = useMemo<FlowNode<LoomWorkflowFlowNodeData>[]>(() => {
    if (!workflow) return [];
    const upstreamTargets = new Set(workflow.edges.map((e) => e.target));
    return workflow.nodes.map((node) => ({
      id: node.id,
      type: "workflowNode",
      position: node.position,
      selected: selectedNodeSet.has(node.id),
      data: {
        nodeProps: {
          workflowId: workflow.id,
          node,
          allNodes: workflow.nodes,
          bots,
          mediaModels,
          connectedModels,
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
            scheduleSave(
              {
                ...current,
                nodes: current.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)),
              },
              false,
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
          onOpenAssetPicker: () => {
            void nodeActionsRef.current.refreshAssets();
            setAssetPickerFilter("all");
            setAssetPickerSearch("");
            setAssetPickerNodeId(node.id);
          },
          onUploadAssets: (files) => nodeActionsRef.current.handleUploadNodeAssets(node.id, files),
          onPreviewImage: (url, title) => setPreviewImage({ url, title }),
          onOpenCanvasCard: onOpenCanvasCard
            ? (cardId) =>
                onOpenCanvasCard({
                  projectId: activeRun?.projectId || projectId || "active",
                  cardId,
                })
            : undefined,
          onOpenMessagingSettings,
        },
      },
    }));
  }, [
    workflow,
    selectedNodeSet,
    bots,
    mediaModels,
    connectedModels,
    installedSkills,
    notificationChannels,
    onOpenCanvasCard,
    onOpenMessagingSettings,
    projectId,
    activeRun,
    personalAssets,
    scheduleSave,
  ]);

  const flowEdges = useMemo<FlowEdge<LoomWorkflowEdgeData>[]>(() => {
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
          } else if (edge.branch === "yes" || edge.branch === "no") {
            sourceHandle = edge.branch;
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
            stroke: isApprovalTargetWire ? "#C7BEDB" : "#8E929B",
            strokeWidth: isApprovalTargetWire ? 2 : 1.5,
            strokeOpacity: isApprovalTargetWire ? 1 : isPendingDownstreamWire ? 0.45 : 0.5,
            strokeDasharray: isPendingDownstreamWire ? "4 4" : undefined,
            onDeleteEdge: handleDeleteEdge,
          },
        };
      });
  }, [workflow, activeRun, selectedEdgeSet, handleDeleteEdge]);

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
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = titleDraft.trim();
                  if (trimmed && trimmed !== workflow.name) {
                    scheduleSave({ ...workflow, name: trimmed }, true);
                  } else {
                    setTitleDraft(workflow.name);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                }}
                className="h-8 min-w-[120px] max-w-[280px] truncate rounded-full border border-transparent bg-transparent px-2.5 text-body-sm font-medium text-foreground transition-colors hover:bg-secondary/90 focus:border-border focus:bg-card focus:outline-none"
              />
              {savingStatus === "saving" && (
                <span className="text-caption text-muted-foreground whitespace-nowrap">
                  {t`Saving...`}
                </span>
              )}
              {savingStatus === "saved" && (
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
            {/* Frosted Status Pill */}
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

            {/* Run History Button */}
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                historyOpen
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <History className="size-3.5" />
              <span>{t`History ${runs.length}`}</span>
            </button>

            {/* Primary Obsidian Run / Stop CTA */}
            {activeRun?.status === "running" ? (
              <button
                type="button"
                onClick={handleStopRun}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
              >
                <Square className="size-3 fill-current" />
                <span>{t`Stop run`}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunWorkflow()}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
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

      {/* 1. Left Workflow List Sidebar (5.html: w-56 bg-card/65 backdrop-blur-md border-e border-border/50 p-3) */}
      <aside className="relative z-20 flex h-full w-56 shrink-0 flex-col border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Frosted Search Pill + Create Button */}
          <div className="mb-3 flex items-center gap-1.5">
            <ListSearchInput
              query={searchQuery}
              setQuery={setSearchQuery}
              label={t`Search workflows`}
              placeholder={t`Search...`}
              shape="pill"
              size="sm"
              surface="card"
              className="min-w-0 flex-1"
            />
            <button
              type="button"
              title={t`New workflow`}
              aria-label={t`New workflow`}
              onClick={handleCreateWorkflow}
              className="flex size-8 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-card/95 text-muted-foreground shadow-[0_1px_3px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-background hover:text-foreground"
            >
              <Plus className="size-3.5" />
            </button>
          </div>

          {/* Filter Pills */}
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
                  onClick={() => setFilter(tab.id)}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full py-1 text-label font-medium transition-all ${
                    tab.id === "all" ? "px-3" : "px-2.5"
                  } ${
                    active
                      ? "bg-primary text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)]"
                      : "bg-card/75 text-muted-foreground hover:bg-card hover:text-foreground"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.id === "waiting" && waitingCount > 0 && (
                    <span
                      className={`inline-flex size-4 items-center justify-center rounded-full font-mono text-caption ${
                        active ? "bg-card/20 text-white" : "bg-warning/25 text-foreground"
                      }`}
                    >
                      {waitingCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Workflow Cards */}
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
                          ? "bg-[#BA1A1A]"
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
                    onClick={() => setSelectedId(item.workflow.id)}
                    className={`group relative flex cursor-pointer items-center gap-2.5 rounded-[20px] p-3 transition-all duration-150 ${
                      isActive
                        ? "bg-card shadow-[0_4px_16px_rgba(20,21,24,0.06)]"
                        : "hover:bg-card/60"
                    }`}
                  >
                    <div className="relative shrink-0">
                      <span
                        className={`flex size-9 items-center justify-center rounded-[12px] ${
                          isActive
                            ? "bg-[#C7BEDB]/35 text-foreground"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        <Waypoints className="size-4" />
                      </span>
                      {statusDotClass && (
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-white ${statusDotClass}`}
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
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteWorkflow(item.workflow.id, item.workflow.name);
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

      {/* 2. Main Workflow Studio Stage */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Shared ReactFlow Workbench Canvas (Unified with Main Canvas HUD & Controls) */}
        <main
          className={`rk-loom-root rk-loom-stage relative !h-auto flex-1 overflow-hidden transition-colors duration-200 ${
            canvasTone === "warm-gray"
              ? "bg-[#F5F3EF]"
              : canvasTone === "cool-gray"
                ? "bg-[#F2F4F8]"
                : "bg-background"
          }`}
        >
          {/* Ambient Mist Accents */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
          >
            <div className="absolute -top-24 left-1/3 size-96 rounded-full bg-[#C7BEDB]/25 blur-3xl" />
            <div className="absolute bottom-0 right-1/4 size-96 rounded-full bg-[#F0B699]/25 blur-3xl" />
          </div>

          {workflow && (
            <div className="relative z-10 h-full w-full">
              <LoomFlowCanvasShell
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={WORKFLOW_NODE_TYPES}
                edgeTypes={WORKFLOW_EDGE_TYPES}
                interactionMode={toolMode === "hand" ? "hand" : "pointer"}
                background={canvasBackground}
                showMiniMap={minimapOpen}
                onMiniMapOpenChange={setMinimapOpen}
                className="loom-wf-canvas !bg-transparent"
                apiRef={canvasApiRef}
                onNodesChange={handleNodesChange}
                onEdgesChange={handleEdgesChange}
                onNodeDragStop={handleNodeDragStop}
                onConnect={handleConnect}
                onPaneClick={() => {
                  setSelectedNodeIds([]);
                  setSelectedEdgeIds([]);
                  setOpenHudMenu("none");
                }}
                onNodeClick={(_, n) => {
                  setSelectedNodeIds([n.id]);
                  setSelectedEdgeIds([]);
                }}
                onEdgeClick={(_, e) => {
                  setSelectedEdgeIds([e.id]);
                  setSelectedNodeIds([]);
                }}
                onZoomChange={handleZoomChange}
                onDeleteSelected={handleDeleteSelected}
              />
            </div>
          )}

          {/* ================= BOTTOM-LEFT QUIET UTILITY PILL (Aligned with Main Canvas) ================= */}
          {workflow && (
            <div
              data-loom-hud-popover
              className={`pointer-events-auto absolute bottom-4 start-4 inline-flex h-8 items-center gap-0.5 rounded-full border border-black/[0.06] bg-card/75 px-1.5 text-muted-foreground shadow-[0_2px_10px_rgba(20,21,24,0.04)] backdrop-blur-md transition-all duration-150 hover:bg-card hover:text-foreground hover:shadow-[0_4px_16px_rgba(20,21,24,0.07)] dark:border-border ${
                openHudMenu === "canvas-settings" ? "z-50 bg-card text-foreground" : "z-30"
              }`}
            >
              <button
                type="button"
                onClick={() => setMinimapOpen((v) => !v)}
                aria-label={t`Minimap`}
                title={minimapOpen ? t`Hide minimap` : t`Show minimap`}
                className={`flex size-6 items-center justify-center rounded-full transition-colors ${
                  minimapOpen
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                }`}
              >
                <MapIcon className="size-3.5" />
              </button>

              <button
                ref={zoomLabelRef}
                type="button"
                onClick={() => canvasApiRef.current?.setZoom(1)}
                title={t`Click to reset to 100%`}
                className="min-w-[38px] rounded-full px-1.5 py-0.5 text-center font-mono text-caption tabular-nums text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
              >
                100%
              </button>

              <button
                type="button"
                onClick={handleFitView}
                aria-label={t`Fit view`}
                title={t`Fit view`}
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
              >
                <Maximize2 className="size-3" />
              </button>

              <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

              <button
                type="button"
                disabled={!wfHistoryState.canUndo}
                onClick={() => stepWorkflowHistory(false)}
                aria-label={t`Undo`}
                title={t`Undo (⌘Z)`}
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                <Undo2 className="size-3.5" />
              </button>

              <button
                type="button"
                disabled={!wfHistoryState.canRedo}
                onClick={() => stepWorkflowHistory(true)}
                aria-label={t`Redo`}
                title={t`Redo (⇧⌘Z)`}
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                <Redo2 className="size-3.5" />
              </button>

              <span className="mx-0.5 h-3.5 w-px bg-border/70" aria-hidden="true" />

              <button
                type="button"
                onClick={() =>
                  setOpenHudMenu((prev) =>
                    prev === "canvas-settings" ? "none" : "canvas-settings",
                  )
                }
                aria-label={t`Canvas layout & appearance`}
                title={t`Canvas layout & appearance`}
                className={`flex size-6 items-center justify-center rounded-full transition-colors ${
                  openHudMenu === "canvas-settings"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                }`}
              >
                <SlidersHorizontal className="size-3" />
              </button>

              {openHudMenu === "canvas-settings" && (
                <div className="absolute bottom-10 start-0 z-50 flex w-[216px] flex-col gap-2 rounded-2xl border border-black/[0.08] bg-card p-2.5 shadow-[0_14px_36px_rgba(20,21,24,0.14),0_2px_6px_rgba(20,21,24,0.05)] dark:border-border dark:bg-card">
                  <div className="flex flex-col gap-1">
                    <span className="px-2 pb-0.5 text-caption font-medium tracking-wide text-muted-foreground/80">
                      {t`Canvas Layout`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        handleAutoLayout();
                        setOpenHudMenu("none");
                      }}
                      className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-body-sm font-normal text-foreground transition-colors hover:bg-muted/70"
                    >
                      <Sparkles className="size-3.5 text-muted-foreground" />
                      <span>{t`Auto-arrange by flow`}</span>
                    </button>
                    <div className="grid grid-cols-3 gap-1 rounded-[10px] bg-muted/70 p-0.5">
                      <button
                        type="button"
                        title={t`Zoom out`}
                        onClick={() => canvasApiRef.current?.zoomOut()}
                        className="flex h-7 items-center justify-center rounded-[8px] text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                      >
                        <Minus className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        title={t`Reset to 100%`}
                        onClick={() => canvasApiRef.current?.setZoom(1)}
                        className="flex h-7 items-center justify-center rounded-[8px] font-mono text-caption font-medium text-foreground tabular-nums transition-colors hover:bg-card"
                      >
                        100%
                      </button>
                      <button
                        type="button"
                        title={t`Zoom in`}
                        onClick={() => canvasApiRef.current?.zoomIn()}
                        className="flex h-7 items-center justify-center rounded-[8px] text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  <span className="h-px w-full bg-border/60" aria-hidden="true" />

                  <div className="flex flex-col gap-1.5 px-1">
                    <span className="text-caption font-medium tracking-wide text-muted-foreground/80">
                      {t`Background Style`}
                    </span>
                    <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
                      {(
                        [
                          { id: "dots", label: t`Dots` },
                          { id: "grid", label: t`Grid` },
                          { id: "none", label: t`Clean` },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCanvasBackground(opt.id)}
                          className={`h-7 rounded-[8px] text-label font-medium transition-all ${
                            canvasBackground === opt.id
                              ? "bg-card text-foreground shadow-[0_1px_3px_rgba(20,21,24,0.08)] dark:bg-background"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 px-1">
                    <span className="text-caption font-medium tracking-wide text-muted-foreground/80">
                      {t`Canvas Tone`}
                    </span>
                    <div className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-muted/70 p-0.5">
                      {(
                        [
                          { id: "default", label: t`Mist` },
                          { id: "warm-gray", label: t`Warm` },
                          { id: "cool-gray", label: t`Cool` },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCanvasTone(opt.id)}
                          className={`h-7 rounded-[8px] text-label font-medium transition-all ${
                            canvasTone === opt.id
                              ? "bg-card text-foreground shadow-[0_1px_3px_rgba(20,21,24,0.08)] dark:bg-background"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= LEFT VERTICAL FLOATING TOOL DOCK (Aligned with Main Canvas) ================= */}
          {workflow && (
            <div
              data-loom-hud-popover
              className={`pointer-events-none absolute start-4 top-1/2 flex -translate-y-1/2 items-center gap-2 ${
                openHudMenu === "add-node" || openHudMenu === "node-search" ? "z-50" : "z-30"
              }`}
            >
              <div className="pointer-events-auto flex flex-col items-center gap-1 rounded-full border border-white/80 bg-card/88 p-1 shadow-[0_4px_14px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
                <button
                  type="button"
                  title={t`Add node`}
                  aria-label={t`Add node`}
                  onClick={() =>
                    setOpenHudMenu((prev) => (prev === "add-node" ? "none" : "add-node"))
                  }
                  className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
                    openHudMenu === "add-node"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted/80 text-foreground hover:bg-primary hover:text-primary-foreground"
                  }`}
                >
                  <Plus className="size-4" />
                </button>

                <span className="my-0.5 h-px w-3.5 bg-border/70" aria-hidden="true" />

                <button
                  type="button"
                  onClick={() => setToolMode("select")}
                  aria-label={t`Select tool`}
                  title={t`Select tool (V)`}
                  className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                    toolMode === "select"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  }`}
                >
                  <MousePointer2 className="size-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setToolMode("hand")}
                  aria-label={t`Hand pan`}
                  title={t`Hand pan (H)`}
                  className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                    toolMode === "hand"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  }`}
                >
                  <Hand className="size-3.5" />
                </button>

                <span className="my-0.5 h-px w-3.5 bg-border/70" aria-hidden="true" />

                <button
                  type="button"
                  onClick={() =>
                    setOpenHudMenu((prev) => (prev === "node-search" ? "none" : "node-search"))
                  }
                  aria-label={t`Locate canvas node`}
                  title={t`Locate canvas node`}
                  className={`flex size-7 items-center justify-center rounded-full transition-colors ${
                    openHudMenu === "node-search"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  }`}
                >
                  <Search className="size-3.5" />
                </button>
              </div>

              {openHudMenu === "add-node" && (
                <div className="pointer-events-auto z-50 flex w-[240px] flex-col gap-2.5 rounded-[24px] border border-black/[0.08] bg-card p-3.5 shadow-[0_16px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card">
                  <ListSearchInput
                    query={pickerSearch}
                    setQuery={setPickerSearch}
                    label={t`Search nodes`}
                    placeholder={t`Search nodes`}
                    shape="pill"
                    size="sm"
                    surface="muted"
                    autoFocus
                  />
                  <div className="flex max-h-72 flex-col gap-2.5 overflow-y-auto">
                    {PALETTE_CATEGORY_ORDER.map((cat) => {
                      const items = filteredPalette.filter((i) => i.category === cat);
                      if (items.length === 0) return null;
                      return (
                        <div key={cat} className="flex flex-col gap-1">
                          <span className="px-1.5 text-caption font-medium text-muted-foreground dark:text-muted-foreground">
                            {i18n._(PALETTE_CATEGORY_LABELS[cat])}
                          </span>
                          <div className="grid grid-cols-2 gap-1">
                            {items.map((item) => {
                              const ItemIcon = item.icon;
                              return (
                                <button
                                  key={item.kind}
                                  type="button"
                                  onClick={() => handleAddNode(item)}
                                  className="group flex h-8 items-center gap-2 rounded-xl px-2 text-left text-body-sm font-medium text-foreground transition-colors hover:bg-background dark:text-foreground dark:hover:bg-muted/75"
                                >
                                  <ItemIcon className={`size-4 shrink-0 ${item.iconColor}`} />
                                  <span className="truncate">{i18n._(item.label)}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {openHudMenu === "node-search" && (
                <div className="pointer-events-auto z-50 flex w-[240px] flex-col gap-2 rounded-[24px] border border-black/[0.08] bg-card p-3.5 shadow-[0_16px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card">
                  <ListSearchInput
                    query={nodeSearchQuery}
                    setQuery={setNodeSearchQuery}
                    label={t`Locate node on canvas`}
                    placeholder={t`Locate node on canvas...`}
                    shape="pill"
                    size="sm"
                    surface="muted"
                    autoFocus
                  />
                  <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
                    {matchedSearchNodes.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          canvasApiRef.current?.focusNode(n.id);
                          setSelectedNodeIds([n.id]);
                          setSelectedEdgeIds([]);
                          setOpenHudMenu("none");
                        }}
                        className="flex h-8 w-full items-center justify-between rounded-xl px-2 text-left text-body-sm transition-colors hover:bg-background dark:hover:bg-muted/75"
                      >
                        <span className="truncate font-medium text-foreground dark:text-foreground">
                          {n.title}
                        </span>
                        <span className="shrink-0 pl-2 text-caption text-faint-foreground">
                          {n.subtitle || n.kind}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Slide-Over Run History Drawer */}
          {historyOpen && workflow && (
            <aside
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute right-0 top-0 z-40 flex h-full w-80 flex-col border-l border-black/[0.07] bg-card/95 p-4 shadow-[-12px_0_32px_rgba(20,21,24,0.08)] backdrop-blur-xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="size-4 text-foreground" />
                  <h2 className="text-sm font-semibold text-foreground">{t`Run History`}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-[#F4F5F7] hover:text-foreground"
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
                  runs.map((run) => {
                    const isViewing = run.id === activeRun?.id;
                    const prog = computeRunProgress(workflow, run);
                    return (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => setActiveRunId(run.id)}
                        className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-all ${
                          isViewing
                            ? "border-foreground bg-[#F4F5F7]/70"
                            : "border-black/[0.06] bg-card hover:bg-[#F4F5F7]/40"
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
                          <span>
                            {t`Progress ${prog.completed}/${prog.total} steps`}
                          </span>
                          <span className="font-mono">{run.id}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>
          )}
          {floatingComposer}
        </main>
      </div>

      {/* Personal Library Asset Picker Modal */}
      {assetPickerNode && workflow && (
        <div
          onClick={() => setAssetPickerNodeId(null)}
          className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[78vh] w-full max-w-lg flex-col rounded-2xl border border-border/80 bg-dialog p-4 shadow-[0_24px_60px_rgba(20,21,24,0.18)]"
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {t`Select Reference Assets from Library`}
                </h3>
                <p className="text-caption text-muted-foreground">
                  {t`Selected images and documents are injected into workflow context and linked in the knowledge graph.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssetPickerNodeId(null)}
                className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-background"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Filter & Search Row */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-full bg-background p-0.5">
                {(
                  [
                    { id: "all", label: t`All` },
                    { id: "images", label: t`Images` },
                    { id: "files", label: t`Docs & Files` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAssetPickerFilter(tab.id)}
                    className={`rounded-full px-2.5 py-1 text-caption font-medium transition-all ${
                      assetPickerFilter === tab.id
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <ListSearchInput
                query={assetPickerSearch}
                setQuery={setAssetPickerSearch}
                label={t`Search asset name`}
                placeholder={t`Search asset name...`}
                shape="pill"
                size="sm"
                surface="muted"
                className="flex-1"
              />
            </div>

            <div className="flex-1 overflow-y-auto">
              {(() => {
                const q = assetPickerSearch.trim().toLowerCase();
                const candidates = personalAssets.filter((a) => {
                  if (a.deletedAt || a.kind === "folder") return false;
                  if (assetPickerFilter === "images" && a.kind !== "image") return false;
                  if (assetPickerFilter === "files" && a.kind === "image") return false;
                  if (
                    q &&
                    !a.name.toLowerCase().includes(q) &&
                    !a.description.toLowerCase().includes(q)
                  ) {
                    return false;
                  }
                  return true;
                });

                if (candidates.length === 0) {
                  return (
                    <div className="flex flex-col items-center gap-2 py-10 text-center text-xs text-muted-foreground">
                      <p>{t`No assets match the current filter.`}</p>
                      {onOpenLibrary && (
                        <button
                          type="button"
                          onClick={() => {
                            setAssetPickerNodeId(null);
                            onOpenLibrary();
                          }}
                          className="rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground"
                        >
                          {t`Upload in Library`}
                        </button>
                      )}
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-1 gap-1.5">
                    {candidates.map((asset) => {
                      const picked = assetPickerSelectedIds.has(asset.id);
                      const isImg = asset.kind === "image";
                      return (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => {
                            const nextSet = new Set(assetPickerSelectedIds);
                            if (picked) nextSet.delete(asset.id);
                            else nextSet.add(asset.id);
                            const nextWf: LoomWorkflowDefinition = {
                              ...workflow,
                              nodes: workflow.nodes.map((n) =>
                                n.id === assetPickerNode.id
                                  ? {
                                      ...n,
                                      config: { ...n.config, assetIds: [...nextSet] },
                                    }
                                  : n,
                              ),
                            };
                            scheduleSave(nextWf, true);
                          }}
                          className={`flex items-center justify-between gap-3 rounded-xl border p-2 text-left transition-colors ${
                            picked
                              ? "border-foreground bg-background"
                              : "border-border hover:bg-background/60"
                          }`}
                        >
                          <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
                            {isImg ? (
                              <img
                                src={loomPersonalAssetsApi.fileUrl(asset.id)}
                                alt={asset.name}
                                className="size-full object-cover"
                              />
                            ) : (
                              <FileText className="size-4 text-muted-foreground" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-foreground">
                              {asset.name}
                            </div>
                            <div className="truncate text-caption text-muted-foreground">
                              {asset.description || asset.style || asset.kind}
                            </div>
                          </div>
                          <span
                            className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${
                              picked
                                ? "border-foreground bg-primary text-primary-foreground"
                                : "border-black/15 text-transparent"
                            }`}
                          >
                            <Check className="size-3" strokeWidth={1.75} aria-hidden="true" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            <div className="mt-3 flex justify-end border-t border-black/[0.06] pt-3">
              <button
                type="button"
                onClick={() => setAssetPickerNodeId(null)}
                className="rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground"
              >
                {t`Done`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox Modal */}
      <MediaLightbox
        open={Boolean(previewImage)}
        onClose={() => setPreviewImage(null)}
        title={previewImage?.title ?? t`Image preview`}
        downloadHref={previewImage?.url}
        downloadFilename={previewImage?.title}
        closeLabel={t`Close preview`}
      >
        {previewImage ? (
          <img
            src={previewImage.url}
            alt={previewImage.title}
            data-lightbox-keep=""
            className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
          />
        ) : null}
      </MediaLightbox>
      {confirmDialog}
    </div>
  );
}
