import { t } from "@lingui/core/macro";
import type {
  LoomCanvasWorkflowBridge,
  LoomCanvasWorkflowDetail,
  LoomCanvasWorkflowGraph,
  LoomCanvasWorkflowGraphEdge,
  LoomCanvasWorkflowGraphNode,
  LoomCanvasWorkflowRunDetail,
  LoomCanvasWorkflowRunStatus,
  LoomCanvasWorkflowStep,
  LoomCanvasWorkflowStepStatus,
  LoomCanvasWorkflowSummary,
} from "@designpod/canvas-host/canvas";
import type {
  LoomWorkflowCreateInput,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
  LoomWorkflowRunStatus,
  LoomWorkflowStepRun,
  LoomWorkflowStepStatus,
  LoomWorkflowSummary,
} from "@designpod/canvas-contracts/workflow-graph";
import { toast } from "@designpod/ui-web";
import { loomWorkflowsApi } from "./loom-api-client";

export const DESIGNPOD_WORKFLOWS_CHANGED_EVENT = "loom:workflows-changed";

export function emitLoomWorkflowsChanged(workflowId?: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ workflowId: string | null }>(DESIGNPOD_WORKFLOWS_CHANGED_EVENT, {
      detail: { workflowId: workflowId ?? null },
    }),
  );
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function mapRunStatus(status: LoomWorkflowRunStatus): LoomCanvasWorkflowRunStatus {
  if (status === "waiting") return "approval";
  if (status === "succeeded") return "done";
  if (status === "cancelled") return "stopped";
  if (status === "failed") return "failed";
  return "running";
}

function mapStepStatus(status: LoomWorkflowStepStatus): LoomCanvasWorkflowStepStatus | null {
  if (status === "pending") return null;
  if (status === "waiting") return "approval";
  if (status === "succeeded") return "done";
  if (status === "cancelled") return "stopped";
  if (status === "skipped") return "skipped";
  if (status === "failed") return "failed";
  return "running";
}

function mapArtifactKindToCanvas(node: LoomWorkflowNode): string {
  const explicit = asString(node.config.kind).trim();
  const raw =
    explicit ||
    (node.kind === "media"
      ? node.config.surface === "video"
        ? "video"
        : "image"
      : "document");
  if (raw === "image" || raw === "video" || raw === "webpage" || raw === "whiteboard") {
    return raw;
  }
  if (raw === "slides" || raw === "presentation") return "presentation";
  return "doc";
}

function mapCanvasArtifactKindToLoom(raw: string): "image" | "video" | "document" | "whiteboard" | "webpage" | "slides" {
  if (raw === "image" || raw === "video" || raw === "webpage" || raw === "whiteboard") {
    return raw;
  }
  if (raw === "presentation" || raw === "slides") return "slides";
  return "document";
}

function loomNodeToCanvasGraphNode(node: LoomWorkflowNode): LoomCanvasWorkflowGraphNode {
  const cfg = node.config ?? {};
  const at = { x: node.position?.x ?? 0, y: node.position?.y ?? 0 };
  const fields: Record<string, string | number | boolean> = {};

  if (node.kind === "trigger") {
    fields.label = node.title;
    fields.trigger = asString(cfg.triggerType) || "manual";
    fields.defaultPrompt = asString(cfg.defaultInput);
    return { id: node.id, kind: "trigger", at, fields };
  }

  if (node.kind === "asset") {
    fields.label = node.title;
    fields.text = asString(cfg.text);
    return { id: node.id, kind: "asset", at, fields };
  }

  if (node.kind === "llm") {
    fields.label = node.title;
    fields.prompt = asString(cfg.prompt);
    if (asString(cfg.model)) fields.model = asString(cfg.model);
    return { id: node.id, kind: "llm", at, fields };
  }

  if (node.kind === "media" || node.kind === "artifact") {
    const artifactKind = mapArtifactKindToCanvas(node);
    fields.artifactKind = artifactKind;
    fields.media = artifactKind === "video" ? "video" : "image";
    fields.artifactTitle = asString(cfg.title).trim() || node.title;
    fields.prompt = asString(cfg.prompt) || asString(cfg.requirements);
    if (asString(cfg.aspect)) fields.aspect = asString(cfg.aspect);
    if (asString(cfg.model)) fields.model = asString(cfg.model);
    if (asString(cfg.resolution)) fields.resolution = asString(cfg.resolution);
    const dur =
      typeof cfg.length === "number"
        ? cfg.length
        : typeof cfg.duration === "number"
          ? cfg.duration
          : undefined;
    if (dur !== undefined) fields.duration = dur;
    fields.autoToCanvas = cfg.deliverToCanvas !== false;
    return { id: node.id, kind: "image", at, fields };
  }

  if (node.kind === "approval") {
    const confirmType = asString(cfg.confirmType);
    const confirmMode =
      confirmType === "pick" || confirmType === "approve" || confirmType === "select"
        ? "select"
        : "form";
    const formMode = cfg.mode === "custom" ? "manual" : "auto";
    fields.label = node.title;
    fields.confirmMode = confirmMode;
    fields.formMode = formMode;
    fields.question = asString(cfg.questionPrompt) || node.subtitle || "";
    fields.selectTitle = asString(cfg.questionPrompt) || node.title;
    fields.selectMode = confirmType === "approve" ? "none" : "single";
    fields.allowRegenerate = cfg.allowRegenerate === false ? "no" : "yes";
    fields.feedbackRequired = cfg.feedbackRequired === true ? "yes" : "no";
    if (Array.isArray(cfg.questions) && cfg.questions.length > 0) {
      try {
        fields.questionsJson = JSON.stringify(cfg.questions);
      } catch {
        // Ignore unserializable questions
      }
    }
    return { id: node.id, kind: "approval", at, fields };
  }

  if (node.kind === "condition") {
    fields.label = node.title;
    fields.rule = asString(cfg.rule);
    return { id: node.id, kind: "condition", at, fields };
  }

  if (node.kind === "notify") {
    fields.title = node.title;
    fields.target = asString(cfg.target) || "notify";
    return { id: node.id, kind: "output", at, fields };
  }

  // note
  fields.text = asString(cfg.text) || node.title;
  return { id: node.id, kind: "note", at, fields };
}

export function loomWorkflowSummaryToCanvasSummary(
  summary: LoomWorkflowSummary,
): LoomCanvasWorkflowSummary {
  const wf = summary.workflow;
  const stepCount = wf.nodes.filter((n) => n.kind !== "note").length;
  return {
    id: wf.id,
    title: wf.name,
    steps: stepCount,
    updatedAt: new Date(wf.updatedAt).toISOString(),
    lastRun: summary.latestRun
      ? {
          status: mapRunStatus(summary.latestRun.status),
          at: new Date(summary.latestRun.finishedAt ?? summary.latestRun.startedAt).toISOString(),
        }
      : null,
  };
}

export function loomWorkflowToCanvasDetail(
  workflow: LoomWorkflowDefinition,
  latestRun: LoomWorkflowRun | null,
): LoomCanvasWorkflowDetail {
  const graphNodes: LoomCanvasWorkflowGraphNode[] = workflow.nodes.map(loomNodeToCanvasGraphNode);
  const graphEdges: LoomCanvasWorkflowGraphEdge[] = workflow.edges.map((e) => ({
    id: e.id,
    from: e.source,
    to: e.target,
    type: "text",
    ...(e.branch ? { branch: e.branch } : {}),
  }));
  return {
    summary: {
      id: workflow.id,
      title: workflow.name,
      steps: workflow.nodes.filter((n) => n.kind !== "note").length,
      updatedAt: new Date(workflow.updatedAt).toISOString(),
      lastRun: latestRun
        ? {
            status: mapRunStatus(latestRun.status),
            at: new Date(latestRun.finishedAt ?? latestRun.startedAt).toISOString(),
          }
        : null,
    },
    graph: {
      nodes: graphNodes,
      edges: graphEdges,
      strokes: [],
    },
    revision: workflow.updatedAt,
  };
}

export function canvasGraphToLoomWorkflowInput(
  title: string,
  graph: LoomCanvasWorkflowGraph,
): LoomWorkflowCreateInput {
  const nodes: LoomWorkflowNode[] = graph.nodes.map((n) => {
    const f = n.fields ?? {};
    const pos = { x: Math.round(n.at?.x ?? 0), y: Math.round(n.at?.y ?? 0) };

    if (n.kind === "trigger") {
      return {
        id: n.id,
        kind: "trigger" satisfies LoomWorkflowNodeKind,
        title: asString(f.label).trim() || t`Trigger`,
        subtitle: t`Canvas entry`,
        position: pos,
        config: {
          triggerType: asString(f.trigger) || "manual",
          defaultInput: asString(f.defaultPrompt),
          includeCanvasContext: true,
        },
      };
    }

    if (n.kind === "asset" || n.kind === "prompt") {
      return {
        id: n.id,
        kind: "asset" satisfies LoomWorkflowNodeKind,
        title: asString(f.label).trim() || t`Reference asset`,
        subtitle: t`Canvas asset`,
        position: pos,
        config: {
          text: asString(f.text),
          assetIds: [],
        },
      };
    }

    if (n.kind === "approval") {
      let parsedQuestions: unknown[] | undefined;
      const rawJson = asString(f.questionsJson).trim();
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (Array.isArray(parsed)) parsedQuestions = parsed;
        } catch {
          // Ignore invalid JSON
        }
      }
      return {
        id: n.id,
        kind: "approval" satisfies LoomWorkflowNodeKind,
        title: asString(f.label).trim() || t`Human approval`,
        subtitle: t`Decision gate`,
        position: pos,
        config: {
          mode: f.formMode === "manual" ? "custom" : "ai",
          confirmType: f.confirmMode === "select" ? "pick" : "questions",
          questionPrompt: asString(f.question) || asString(f.selectTitle),
          ...(parsedQuestions ? { questions: parsedQuestions } : {}),
          allowRegenerate: f.allowRegenerate !== "no",
        },
      };
    }

    if (n.kind === "condition") {
      return {
        id: n.id,
        kind: "condition" satisfies LoomWorkflowNodeKind,
        title: asString(f.label).trim() || t`Condition`,
        subtitle: t`Smart branch`,
        position: pos,
        config: {
          rule: asString(f.rule),
        },
      };
    }

    if (n.kind === "output") {
      return {
        id: n.id,
        kind: "notify" satisfies LoomWorkflowNodeKind,
        title: asString(f.title).trim() || t`Notification`,
        subtitle: t`Result delivery`,
        position: pos,
        config: {
          target: asString(f.target) || "notify",
          message: asString(f.title) || "",
        },
      };
    }

    if (n.kind === "image") {
      const rawArtifact = asString(f.artifactKind) || asString(f.media) || "image";
      const modality = mapCanvasArtifactKindToLoom(rawArtifact);
      const cardTitle = asString(f.artifactTitle).trim() || asString(f.label).trim() || t`Canvas artifact`;
      return {
        id: n.id,
        kind: "artifact" satisfies LoomWorkflowNodeKind,
        title: cardTitle,
        subtitle: t`Write to canvas`,
        position: pos,
        config: {
          kind: modality,
          title: cardTitle,
          prompt: asString(f.prompt),
          requirements: asString(f.prompt),
          ...(asString(f.aspect) ? { aspect: asString(f.aspect) } : {}),
          ...(asString(f.model) ? { model: asString(f.model) } : {}),
          ...(asString(f.resolution) ? { resolution: asString(f.resolution) } : {}),
          ...(typeof f.duration === "number" ? { length: f.duration } : {}),
          deliverToCanvas: f.autoToCanvas !== false,
        },
      };
    }

    if (n.kind === "note") {
      return {
        id: n.id,
        kind: "note" satisfies LoomWorkflowNodeKind,
        title: asString(f.text).trim().slice(0, 24) || t`Note`,
        position: pos,
        config: { text: asString(f.text) },
      };
    }

    // llm / agent
    const label = asString(f.label).trim() || t`AI step`;
    return {
      id: n.id,
      kind: "llm" satisfies LoomWorkflowNodeKind,
      title: label,
      subtitle: t`AI generation`,
      position: pos,
      config: {
        prompt:
          asString(f.prompt) ||
          asString(f.task) ||
          `${t`Continue creating based on upstream content:`}\n{{input}}`,
        ...(asString(f.model) ? { model: asString(f.model) } : {}),
      },
    };
  });

  const edges: LoomWorkflowEdge[] = graph.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    ...(e.branch ? { branch: e.branch } : {}),
  }));

  return {
    name: title.trim() || t`Workflow from canvas`,
    description: t`Reusable workflow saved from selected canvas cards`,
    nodes,
    edges,
  };
}

function formatStepOutputForCanvas(
  step: LoomWorkflowStepRun,
  node?: LoomWorkflowNode,
): string | null {
  if (step.status === "waiting" && step.approvalQuestions && step.approvalQuestions.length > 0) {
    try {
      return JSON.stringify({ __askMeQuestions: step.approvalQuestions });
    } catch {
      // Fall through to text output
    }
  }
  const isMediaNode =
    node &&
    (node.kind === "media" ||
      (node.kind === "artifact" &&
        (node.config.kind === "image" || node.config.kind === "video")));
  if (isMediaNode) {
    if (step.outputImageUrl) return step.outputImageUrl;
    if (step.outputPath) return step.outputPath;
    return null;
  }
  if (step.outputText?.trim()) return step.outputText;
  if (step.outputPath) return step.outputPath;
  return null;
}

export function loomRunToCanvasRunDetail(
  run: LoomWorkflowRun,
  workflow?: LoomWorkflowDefinition | null,
): LoomCanvasWorkflowRunDetail {
  const nodeById = new Map((workflow?.nodes ?? []).map((n) => [n.id, n]));
  const steps: LoomCanvasWorkflowStep[] = [];

  for (const stepRun of Object.values(run.stepRuns)) {
    const mappedStatus = mapStepStatus(stepRun.status);
    if (!mappedStatus) continue;
    const node = nodeById.get(stepRun.nodeId);
    steps.push({
      id: `${run.id}::${stepRun.nodeId}`,
      workflowId: run.workflowId,
      runId: run.id,
      nodeId: stepRun.nodeId,
      attempt: (stepRun.loopCount ?? 0) + 1,
      status: mappedStatus,
      output: formatStepOutputForCanvas(stepRun, node),
      outputPath: stepRun.outputPath ?? null,
      branch: stepRun.branchTaken ?? null,
      error: stepRun.error ?? null,
      startedAt: stepRun.startedAt ? new Date(stepRun.startedAt).toISOString() : null,
      endedAt: stepRun.finishedAt ? new Date(stepRun.finishedAt).toISOString() : null,
    });
  }

  return {
    run: {
      id: run.id,
      workflowId: run.workflowId,
      number: 1,
      status: mapRunStatus(run.status),
      error: run.error ?? null,
      startedAt: new Date(run.startedAt).toISOString(),
      endedAt: run.finishedAt ? new Date(run.finishedAt).toISOString() : null,
    },
    steps,
  };
}

function parseEncodedStepId(stepId: string): { runId: string; nodeId: string } | null {
  const sep = stepId.indexOf("::");
  if (sep <= 0 || sep >= stepId.length - 2) return null;
  return {
    runId: stepId.slice(0, sep),
    nodeId: stepId.slice(sep + 2),
  };
}

export function createLoomWorkflowBridge(options: {
  agentId: string;
  projectId?: string | null;
  onOpenWorkflows?: (workflowId?: string) => void;
}): LoomCanvasWorkflowBridge {
  const { agentId, projectId, onOpenWorkflows } = options;
  const workflowDefCache = new Map<string, LoomWorkflowDefinition>();

  const resolveWorkflowDef = async (workflowId: string): Promise<LoomWorkflowDefinition | null> => {
    const cached = workflowDefCache.get(workflowId);
    if (cached) return cached;
    try {
      const res = await loomWorkflowsApi.get(workflowId);
      workflowDefCache.set(workflowId, res.workflow);
      return res.workflow;
    } catch {
      return null;
    }
  };

  return {
    async listWorkflows() {
      const { workflows } = await loomWorkflowsApi.list();
      for (const s of workflows) {
        workflowDefCache.set(s.workflow.id, s.workflow);
      }
      return workflows.map(loomWorkflowSummaryToCanvasSummary);
    },

    async getWorkflow(workflowId) {
      try {
        const { workflow, runs } = await loomWorkflowsApi.get(workflowId);
        workflowDefCache.set(workflow.id, workflow);
        return loomWorkflowToCanvasDetail(workflow, runs[0] ?? null);
      } catch {
        return null;
      }
    },

    async createWorkflow({ title, graph }) {
      const input = canvasGraphToLoomWorkflowInput(title, graph);
      const { workflow } = await loomWorkflowsApi.create(input);
      workflowDefCache.set(workflow.id, workflow);
      emitLoomWorkflowsChanged(workflow.id);
      return { id: workflow.id, title: workflow.name };
    },

    async startRun({ workflowId, payload, fromNodeId }) {
      const { run } = await loomWorkflowsApi.startRun(workflowId, {
        ...(payload !== undefined ? { triggerInput: payload } : {}),
        agentId,
        ...(projectId ? { projectId } : {}),
        ...(fromNodeId ? { fromNodeId } : {}),
        skipCanvasDelivery: true,
      });
      const def = await resolveWorkflowDef(workflowId);
      return loomRunToCanvasRunDetail(run, def);
    },

    async getRun(runId) {
      try {
        const { run } = await loomWorkflowsApi.getRun(runId);
        const def = await resolveWorkflowDef(run.workflowId);
        return loomRunToCanvasRunDetail(run, def);
      } catch {
        return null;
      }
    },

    async stopRun(runId) {
      await loomWorkflowsApi.cancelRun(runId);
    },

    async retryStep({ stepId }) {
      const parsed = parseEncodedStepId(stepId);
      if (!parsed) return;
      await loomWorkflowsApi.rerunStep(parsed.runId, parsed.nodeId, true);
    },

    async decideStep({ stepId, approved, response }) {
      const parsed = parseEncodedStepId(stepId);
      if (!parsed) return;
      if (!approved) {
        await loomWorkflowsApi.cancelRun(parsed.runId);
        return;
      }
      await loomWorkflowsApi.submitApproval(parsed.runId, parsed.nodeId, {
        ...(response?.trim() ? { customNote: response.trim() } : { skipped: false }),
      });
    },

    openWorkflowEditor(workflowId) {
      onOpenWorkflows?.(workflowId);
    },

    mediaUrl(rawPath) {
      const clean = rawPath.trim();
      if (
        !clean ||
        clean.startsWith("http://") ||
        clean.startsWith("https://") ||
        clean.startsWith("data:") ||
        clean.startsWith("blob:") ||
        clean.startsWith("/api/")
      ) {
        return clean;
      }
      return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${clean
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;
    },

    subscribeChanged(listener) {
      const handler = (event: Event) => {
        const wfId = (event as CustomEvent<{ workflowId?: string | null }>).detail?.workflowId ?? null;
        if (wfId) workflowDefCache.delete(wfId);
        else workflowDefCache.clear();
        listener(wfId);
      };
      window.addEventListener(DESIGNPOD_WORKFLOWS_CHANGED_EVENT, handler);
      return () => window.removeEventListener(DESIGNPOD_WORKFLOWS_CHANGED_EVENT, handler);
    },

    notifySavedAsWorkflow(workflowId, title) {
      toast.success(t`Saved as workflow "${title}"`, {
        action: onOpenWorkflows
          ? {
              label: t`View in Workflows`,
              onClick: () => onOpenWorkflows(workflowId),
            }
          : undefined,
      });
    },
  };
}
