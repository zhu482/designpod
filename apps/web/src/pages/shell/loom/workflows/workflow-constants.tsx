import type {
  LoomWorkflowCreateInput,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import type { FlowEdgeProps } from "@designpod/canvas-workbench";
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from "@designpod/canvas-workbench";
import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  Bot,
  Check as ClipboardCheck,
  FileText,
  GitBranch,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Send,
  StickyNote,
  Workflow,
  Wrench,
  Zap,
} from "lucide-react";
import { memo } from "react";
import { getWorkflowNodeWidth } from "../LoomWorkflowNodeCard";

export type SidebarFilter = "all" | "running" | "waiting";
export type PaletteCategory = "input" | "ai" | "condition" | "output" | "advanced";

export const PALETTE_CATEGORY_ORDER: readonly PaletteCategory[] = [
  "input",
  "ai",
  "condition",
  "output",
  "advanced",
];

export const PALETTE_CATEGORY_LABELS: Readonly<Record<PaletteCategory, MessageDescriptor>> = {
  input: msg`Input`,
  ai: msg`AI`,
  condition: msg`Condition`,
  output: msg`Output`,
  advanced: msg`Advanced`,
};

export interface NodePaletteEntry {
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

export const NODE_PALETTE: readonly NodePaletteEntry[] = [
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
      prompt: `${translate(msg`Execute the next creation step based on upstream content:`)}\n{{input}}`,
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
    iconColor: "text-primary",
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
      target: "workspace",
      message: translate(msg`Workflow step completed.`),
    }),
  },
  {
    kind: "browser",
    category: "advanced",
    label: msg`Browser`,
    subtitle: msg`Capture web page content`,
    icon: Globe,
    iconColor: "text-primary",
    buildDefaultConfig: () => ({
      url: "",
      action: "extract",
      instruction: "",
    }),
  },
  {
    kind: "tool",
    category: "advanced",
    label: msg`Tool Call`,
    subtitle: msg`Invoke MCP tool`,
    icon: Wrench,
    iconColor: "text-warning",
    buildDefaultConfig: () => ({
      toolName: "",
      args: {},
    }),
  },
  {
    kind: "canvas_op",
    category: "advanced",
    label: msg`Canvas Action`,
    subtitle: msg`Create or update canvas card`,
    icon: LayoutGrid,
    iconColor: "text-success",
    buildDefaultConfig: () => ({
      operation: "upsert_card",
      kind: "document",
      title: "",
      content: "{{input}}",
    }),
  },
  {
    kind: "subworkflow",
    category: "advanced",
    label: msg`Subworkflow`,
    subtitle: msg`Reuse another workflow`,
    icon: Workflow,
    iconColor: "text-primary",
    buildDefaultConfig: () => ({
      workflowId: "",
      inputTemplate: "{{input}}",
    }),
  },
  {
    kind: "note",
    category: "advanced",
    label: msg`Note`,
    subtitle: msg`Workflow annotation`,
    icon: StickyNote,
    iconColor: "text-warning",
    buildDefaultConfig: () => ({
      text: "",
    }),
  },
];

export function buildStarterWorkflowCreateInput(
  indexNumber: number,
  translate: (descriptor: MessageDescriptor) => string,
): LoomWorkflowCreateInput {
  const idSuffix = Date.now().toString(36);
  const tId = `n-trig-${idSuffix}`;
  const lId = `n-llm-${idSuffix}`;
  const aId = `n-art-${idSuffix}`;
  return {
    name: `${translate(msg`New Workflow`)} ${indexNumber}`,
    description: translate(msg`Custom multi-step automated creative workflow`),
    nodes: [
      {
        id: tId,
        kind: "trigger",
        title: translate(msg`Trigger`),
        subtitle: translate(msg`Form entry`),
        position: { x: 80, y: 200 },
        config: { triggerType: "manual", defaultInput: "" },
      },
      {
        id: lId,
        kind: "llm",
        title: translate(msg`AI Step`),
        subtitle: translate(msg`Plan generation`),
        position: { x: 520, y: 200 },
        config: {
          prompt: `${translate(
            msg`Generate a complete execution plan based on the following input:`,
          )}\n{{input}}`,
        },
      },
      {
        id: aId,
        kind: "artifact",
        title: translate(msg`Canvas Artifact`),
        subtitle: translate(msg`Write to canvas`),
        position: { x: 990, y: 200 },
        config: { kind: "document", title: translate(msg`Workflow Plan`) },
      },
    ],
    edges: [
      { id: `e-${tId}-${lId}`, source: tId, target: lId },
      { id: `e-${lId}-${aId}`, source: lId, target: aId },
    ],
  };
}

export function computeRunProgress(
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

export function formatRelativeTime(ts?: number): string {
  if (!ts) return coreT`Not run`;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return coreT`Just now`;
  if (diffSec < 3600) return coreT`${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return coreT`${Math.floor(diffSec / 3600)}h ago`;
  return coreT`${Math.floor(diffSec / 86400)}d ago`;
}

export function estimateWorkflowNodeHeight(kind: LoomWorkflowNodeKind): number {
  if (kind === "approval") return 460;
  if (kind === "llm" || kind === "artifact" || kind === "media") return 390;
  if (kind === "trigger" || kind === "asset") return 340;
  return 310;
}

export function hasCrampedNodeOverlap(nodes: readonly LoomWorkflowNode[]): boolean {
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

export function buildAutoLayoutPositions(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): Record<string, { x: number; y: number }> {
  const depthMap = new Map<string, number>();
  for (const n of nodes) depthMap.set(n.id, 0);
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
      nextPositions[node.id] = { x: cursorX, y: cursorY };
      cursorY += (heights[rowIdx] ?? 320) + rowGap;
    });
    cursorX += colWidth + colGap;
  }
  return nextPositions;
}

export interface LoomWorkflowEdgeData extends Record<string, unknown> {
  label?: string;
  stroke: string;
  strokeWidth: number;
  strokeOpacity: number;
  strokeDasharray?: string;
  onDeleteEdge?: (edgeId: string) => void;
}

export const LoomWorkflowBezierEdge = memo(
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

    const stroke = selected ? "var(--foreground)" : (edgeData.stroke ?? "var(--muted-foreground)");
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
                <span className="rounded-full border border-border bg-card px-2 py-0.5 text-caption font-medium text-muted-foreground shadow-xs">
                  {label}
                </span>
              )}
            </div>
          </EdgeLabelRenderer>
        )}
      </>
    );
  },
  (prev, next) => {
    if (
      prev.id !== next.id ||
      prev.sourceX !== next.sourceX ||
      prev.sourceY !== next.sourceY ||
      prev.sourcePosition !== next.sourcePosition ||
      prev.targetX !== next.targetX ||
      prev.targetY !== next.targetY ||
      prev.targetPosition !== next.targetPosition ||
      Boolean(prev.selected) !== Boolean(next.selected)
    ) {
      return false;
    }
    const pData = (prev.data ?? {}) as Partial<LoomWorkflowEdgeData>;
    const nData = (next.data ?? {}) as Partial<LoomWorkflowEdgeData>;
    return (
      pData.label === nData.label &&
      pData.stroke === nData.stroke &&
      pData.strokeWidth === nData.strokeWidth &&
      pData.strokeOpacity === nData.strokeOpacity &&
      pData.strokeDasharray === nData.strokeDasharray
    );
  },
);
