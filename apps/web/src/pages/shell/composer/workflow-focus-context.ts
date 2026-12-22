import type {
  LoomWorkflowDefinition,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
} from "@designpod/canvas-contracts/workflow-graph";
import type { MessageDescriptor } from "@lingui/core";
import { i18n as coreI18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { ComposerLoomCommand } from "./loom-composer-ecosystem";

export interface WorkflowComposerScope {
  readonly workflow: LoomWorkflowDefinition | null;
  readonly selectedNode: LoomWorkflowNode | null;
  readonly latestRun: LoomWorkflowRun | null;
  readonly onClearSelectedNode: () => void;
}

const NODE_KIND_LABELS: Readonly<Record<LoomWorkflowNodeKind, MessageDescriptor>> = {
  trigger: msg`Trigger`,
  asset: msg`Assets`,
  llm: msg`AI Step`,
  media: msg`Media`,
  condition: msg`Condition`,
  approval: msg`Approval`,
  artifact: msg`Artifact`,
  notify: msg`Notify`,
  browser: msg`Browser`,
  tool: msg`Tool`,
  canvas_op: msg`Canvas Op`,
  subworkflow: msg`Subworkflow`,
  note: msg`Note`,
};

export function formatWorkflowNodeKindLabel(
  kind: LoomWorkflowNodeKind,
  translate: (descriptor: MessageDescriptor) => string = (descriptor) => coreI18n._(descriptor),
): string {
  return translate(NODE_KIND_LABELS[kind] ?? msg`Step`);
}

export function formatWorkflowNodeChipLabel(
  node: LoomWorkflowNode,
  translate: (descriptor: MessageDescriptor) => string = (descriptor) => coreI18n._(descriptor),
): string {
  const kindLabel = formatWorkflowNodeKindLabel(node.kind, translate);
  const title = node.title.trim();
  if (!title) return kindLabel;
  return `${title} · ${kindLabel}`;
}

function summarizeNodeConfig(node: LoomWorkflowNode): string {
  const cfg = node.config ?? {};
  const parts: string[] = [];
  if (typeof cfg.triggerType === "string") parts.push(`trigger=${cfg.triggerType}`);
  if (typeof cfg.executionMode === "string") parts.push(`mode=${cfg.executionMode}`);
  if (typeof cfg.kind === "string") parts.push(`output=${cfg.kind}`);
  if (typeof cfg.model === "string" && cfg.model) parts.push(`model=${cfg.model}`);
  if (typeof cfg.aspect === "string" && cfg.aspect) parts.push(`aspect=${cfg.aspect}`);
  if (typeof cfg.target === "string" && cfg.target) parts.push(`target=${cfg.target}`);
  if (typeof cfg.mode === "string" && cfg.mode) parts.push(`approvalMode=${cfg.mode}`);
  if (typeof cfg.prompt === "string" && cfg.prompt.trim()) {
    const clean = cfg.prompt.trim().replace(/\s+/g, " ");
    parts.push(`prompt="${clean.slice(0, 120)}${clean.length > 120 ? "..." : ""}"`);
  }
  if (typeof cfg.rule === "string" && cfg.rule.trim()) {
    const clean = cfg.rule.trim().replace(/\s+/g, " ");
    parts.push(`rule="${clean.slice(0, 100)}${clean.length > 100 ? "..." : ""}"`);
  }
  return parts.join(", ");
}

/**
 * Builds a hidden system-context block scoped strictly to the active Workflow Editor Canvas.
 * Guides the assistant to focus exclusively on workflow tools (create, inspect capabilities,
 * patch individual nodes/edges, optimize, and run) rather than creating loose creative-canvas cards.
 */
export function buildWorkflowScopeContext(scope: WorkflowComposerScope): string {
  const lines: string[] = [
    "[Workflow Editor Canvas Context]",
    "The user is currently working inside the dedicated Workflow Editor page.",
    "Scope rules:",
    "- Focus exclusively on this workflow canvas: designing new workflows, explaining full workflow capabilities, optimizing/refining nodes & prompts, patching steps, and running/debugging workflows.",
    '- Prefer native workflow tool `loom_workflow`: query (`action: "list" | "get" | "capabilities" | "list_presets"`), author (prefer `action: "patch"` with `patch_nodes`/`add_nodes`/`remove_node_ids`/`add_edges`/`remove_edge_ids` when editing an existing workflow so untouched nodes stay intact; use `action: "save"` omitting `workflow_id` to create a new workflow; use `action: "duplicate"` or `"delete"` for lifecycle actions), and execute (`action: "start" | "status" | "approve_step" | "rerun_step" | "cancel"`).',
    "- Do NOT create unrelated loose cards on the regular creative canvas unless the user explicitly asks to switch to the regular canvas.",
    "- NEVER mention internal tool names, workflow_id, node IDs (n-trigger, n-llm, etc.), or raw branch keys (yes/no) to the user. Native workflow summary/approval/result cards appear automatically in chat, so keep your text reply to 1-2 short plain sentences.",
  ];

  if (!scope.workflow) {
    lines.push(
      "Active workflow: none selected yet (user can ask to create a new workflow or explore capabilities).",
    );
    return lines.join("\n");
  }

  const wf = scope.workflow;
  lines.push(`Active workflow: "${wf.name}" (workflow_id: ${wf.id})`);
  if (wf.description?.trim()) {
    lines.push(`Description: ${wf.description.trim()}`);
  }
  lines.push(`Graph size: ${wf.nodes.length} nodes, ${wf.edges.length} edges`);

  if (wf.nodes.length > 0) {
    lines.push("Nodes:");
    for (const node of wf.nodes) {
      const selectedMark = scope.selectedNode?.id === node.id ? " [SELECTED]" : "";
      const summary = summarizeNodeConfig(node);
      lines.push(
        `  - ${node.id} (${node.kind}) "${node.title}"${selectedMark}${summary ? ` — ${summary}` : ""}`,
      );
    }
  }

  if (wf.edges.length > 0) {
    lines.push(
      `Edges: ${wf.edges
        .map((e) => `${e.source} -> ${e.target}${e.branch ? ` [${e.branch}]` : ""}`)
        .join("; ")}`,
    );
  }

  if (scope.selectedNode) {
    const sel = scope.selectedNode;
    let configJson = "{}";
    try {
      configJson = JSON.stringify(sel.config ?? {});
      if (configJson.length > 1400) {
        configJson = `${configJson.slice(0, 1400)}...`;
      }
    } catch {
      configJson = "{}";
    }
    lines.push(
      `Focused node on canvas: id=${sel.id}, kind=${sel.kind}, title="${sel.title}", config=${configJson}`,
    );
    lines.push(
      `When the user says "this node / this step", operate on node_id="${sel.id}" in workflow_id="${wf.id}" using loom_workflow(action: "patch").`,
    );
  }

  if (scope.latestRun) {
    const run = scope.latestRun;
    lines.push(
      `Latest run: run_id=${run.id}, status=${run.status}${run.waitingNodeId ? `, waitingNodeId=${run.waitingNodeId}` : ""}${run.error ? `, error="${run.error.slice(0, 240)}"` : ""}`,
    );
    const failedSteps = Object.values(run.stepRuns)
      .filter((step) => step.status === "failed" && step.error)
      .slice(0, 5);
    if (failedSteps.length > 0) {
      lines.push(
        `Failed steps: ${failedSteps
          .map((s) => `${s.nodeId}: ${s.error?.slice(0, 180) ?? "failed"}`)
          .join(" | ")}`,
      );
    }
  }

  return lines.join("\n");
}

function wrapWorkflowCommand(header: string, draft: string, fallbackTask?: string): string {
  const body = draft.trim();
  if (body) return `${header}\n${body}`;
  return fallbackTask ? `${header}\n${fallbackTask}` : header;
}

interface WorkflowSlashCommandDef {
  readonly id: string;
  readonly command: string;
  readonly labelMsg: MessageDescriptor;
  readonly descriptionMsg: MessageDescriptor;
  readonly icon: ComposerLoomCommand["icon"];
  readonly aliases: readonly string[];
  readonly placeholderMsg?: MessageDescriptor;
  readonly allowEmptySubmit?: boolean;
  readonly buildPrompt: (draft: string) => string;
}

const WORKFLOW_SLASH_COMMAND_DEFS: readonly WorkflowSlashCommandDef[] = [
  {
    id: "workflow-create",
    command: "/create",
    labelMsg: msg`Create workflow`,
    descriptionMsg: msg`Design and save a new runnable workflow from your goal`,
    icon: "workflow",
    aliases: ["create", "new", "build", "wf"],
    placeholderMsg: msg`Describe the workflow goal, trigger, and desired outputs…`,
    buildPrompt: (draft) =>
      wrapWorkflowCommand(
        "[Workflow Command: Design and create a new runnable workflow via loom_workflow(action='save'). Check loom_workflow(action='capabilities') first if media models or notification channels are needed.]",
        draft,
      ),
  },
  {
    id: "workflow-optimize",
    command: "/optimize",
    labelMsg: msg`Optimize workflow`,
    descriptionMsg: msg`Audit prompts, branching, approvals, and bottlenecks on the active workflow`,
    icon: "workflow",
    aliases: ["optimize", "audit", "refine", "improve"],
    allowEmptySubmit: true,
    placeholderMsg: msg`Optional: specify what you want to improve or speed up…`,
    buildPrompt: (draft) =>
      wrapWorkflowCommand(
        "[Workflow Command: Audit the active workflow graph (prompts, node order, approval/condition gates, model/output settings), explain concrete improvements, and offer or apply incremental patches via loom_workflow(action='patch').]",
        draft,
        "Please review the current workflow and suggest concrete structural and prompt optimizations.",
      ),
  },
  {
    id: "workflow-add-step",
    command: "/add-step",
    labelMsg: msg`Add step`,
    descriptionMsg: msg`Insert a new node (AI, approval, condition, artifact, notify) into this workflow`,
    icon: "workflow",
    aliases: ["add", "step", "node", "insert"],
    placeholderMsg: msg`Describe the step to add and where it should connect…`,
    buildPrompt: (draft) =>
      wrapWorkflowCommand(
        "[Workflow Command: Add and wire the requested step(s) into the active workflow using loom_workflow(action='patch', add_nodes, add_edges) without disturbing untouched nodes.]",
        draft,
      ),
  },
  {
    id: "workflow-capabilities",
    command: "/capabilities",
    labelMsg: msg`Workflow capabilities`,
    descriptionMsg: msg`Explore all supported node types, triggers, configured models, and channels`,
    icon: "workflow",
    aliases: ["capabilities", "help", "nodes", "tools"],
    allowEmptySubmit: true,
    placeholderMsg: msg`Optional: ask about a specific node type or integration…`,
    buildPrompt: (draft) =>
      wrapWorkflowCommand(
        "[Workflow Command: Call loom_workflow(action='capabilities') and present a clear, plain-language overview of everything workflows can do in this workspace (triggers, node types, live configured image/video models, notification channels, and typical use cases).]",
        draft,
        "Show me the complete capabilities of workflows in this workspace and what we can build.",
      ),
  },
  {
    id: "workflow-run",
    command: "/run",
    labelMsg: msg`Run / debug workflow`,
    descriptionMsg: msg`Start the active workflow, inspect status, or diagnose and rerun failed steps`,
    icon: "workflow",
    aliases: ["run", "test", "debug", "rerun"],
    allowEmptySubmit: true,
    placeholderMsg: msg`Optional: enter test input brief or describe a step failure…`,
    buildPrompt: (draft) =>
      wrapWorkflowCommand(
        "[Workflow Command: Run or debug the active workflow using loom_workflow (action='start' with trigger_input, action='status', or diagnose/rerun failed steps via action='rerun_step').]",
        draft,
        "Run the active workflow (or diagnose the latest run if it failed or is waiting for approval).",
      ),
  },
];

export function getWorkflowSlashCommands(
  translate: (descriptor: MessageDescriptor) => string = (descriptor) => coreI18n._(descriptor),
): ComposerLoomCommand[] {
  return WORKFLOW_SLASH_COMMAND_DEFS.map((def) => ({
    id: def.id,
    group: "create",
    command: def.command,
    label: translate(def.labelMsg),
    description: translate(def.descriptionMsg),
    icon: def.icon,
    aliases: def.aliases,
    mode: "prompt",
    placeholder: def.placeholderMsg ? translate(def.placeholderMsg) : undefined,
    allowEmptySubmit: def.allowEmptySubmit,
    buildPrompt: def.buildPrompt,
  }));
}
