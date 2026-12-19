import { join, resolve } from "node:path";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowNodeKind,
  LoomWorkflowRun,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { DESIGNPOD_WORKFLOW_NODE_KINDS } from "@designpod/canvas-contracts/workflow-graph";
import { compileMarkdownToWhiteboardJson } from "@designpod/core/diagram";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { createDefaultPresetWorkflows } from "@designpod/studio-engine/workflows/workflow-presets";
import { findBackEdgeIds } from "@designpod/studio-engine/workflows/workflow-runner";
import type { RunContext } from "../../assembly/run-context.js";
import { createAesSecretCipher, getLoomServices } from "../run-tools-loom-shared.js";

const VALID_NODE_KINDS = new Set<string>(DESIGNPOD_WORKFLOW_NODE_KINDS);

export function formatWorkflowSummaryPayload(wf: LoomWorkflowDefinition) {
  return {
    id: wf.id,
    name: wf.name,
    description: wf.description,
    nodeCount: wf.nodes.length,
    edgeCount: wf.edges.length,
    nodes: wf.nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      position: n.position,
    })),
    edges: wf.edges,
  };
}

export function formatRunSummary(run: LoomWorkflowRun) {
  const steps = Object.values(run.stepRuns).map((step: LoomWorkflowStepRun) => ({
    nodeId: step.nodeId,
    status: step.status,
    ...(typeof step.outputText === "string" && step.outputText
      ? { outputText: step.outputText.slice(0, 600) }
      : {}),
    ...(step.outputPath ? { outputPath: step.outputPath } : {}),
    ...(step.outputImageUrl ? { outputImageUrl: step.outputImageUrl } : {}),
    ...(step.outputAssetIds?.length ? { outputAssetIds: step.outputAssetIds } : {}),
    ...(step.approvalQuestions?.length ? { approvalQuestions: step.approvalQuestions } : {}),
    ...(step.approvalAnswers ? { approvalAnswers: step.approvalAnswers } : {}),
    ...(step.error ? { error: step.error } : {}),
  }));

  return {
    id: run.id,
    workflowId: run.workflowId,
    status: run.status,
    ...(run.projectId ? { projectId: run.projectId } : {}),
    waitingNodeId: run.waitingNodeId ?? null,
    startedAt: run.startedAt,
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
    steps,
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function compileWorkflowWhiteboardJson(title: string, rawContent: string): string {
  return compileMarkdownToWhiteboardJson(title, rawContent);
}

function estimateNodeHeight(node: LoomWorkflowNode): number {
  if (node.kind === "approval") return 460;
  if (node.kind === "artifact" || node.kind === "media") {
    const kind = typeof node.config.kind === "string" ? node.config.kind : "";
    return kind === "image" || kind === "video" ? 500 : 420;
  }
  if (node.kind === "llm") return 380;
  if (node.kind === "condition") return 400;
  if (node.kind === "trigger" || node.kind === "asset") return 340;
  return 280;
}

export function computeCleanWorkflowLayout(
  nodes: readonly LoomWorkflowNode[],
  edges: readonly LoomWorkflowEdge[],
): LoomWorkflowNode[] {
  if (nodes.length === 0) return [];
  const backEdges = findBackEdgeIds(nodes, edges);
  const forwardEdges = edges.filter((e) => !backEdges.has(e.id));

  const depth = new Map<string, number>();
  for (const n of nodes) depth.set(n.id, 0);
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of forwardEdges) {
      const sd = depth.get(edge.source) ?? 0;
      const td = depth.get(edge.target) ?? 0;
      if (sd + 1 > td) {
        depth.set(edge.target, sd + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const columns = new Map<number, LoomWorkflowNode[]>();
  for (const n of nodes) {
    const col = depth.get(n.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(n);
    columns.set(col, list);
  }

  const colWidth = 460;
  const rowGap = 56;
  const startX = 60;
  const centerY = 360;
  const posById = new Map<string, { x: number; y: number }>();

  for (const [colIdx, colNodes] of Array.from(columns.entries()).sort((a, b) => a[0] - b[0])) {
    const heights = colNodes.map(estimateNodeHeight);
    const totalHeight =
      heights.reduce((sum, h) => sum + h, 0) + Math.max(0, colNodes.length - 1) * rowGap;
    let cursorY = Math.round(centerY - totalHeight / 2);
    if (colNodes.length === 1) {
      cursorY = Math.max(80, Math.round(centerY - heights[0]! / 2));
    }
    const x = startX + colIdx * colWidth;
    for (let i = 0; i < colNodes.length; i++) {
      const node = colNodes[i]!;
      posById.set(node.id, { x, y: cursorY });
      cursorY += heights[i]! + rowGap;
    }
  }

  let minY = Infinity;
  for (const pos of posById.values()) {
    if (pos.y < minY) minY = pos.y;
  }
  const shiftY = minY < 40 ? 40 - minY : 0;

  return nodes.map((n) => {
    const pos = posById.get(n.id) ?? { x: 60, y: 120 };
    return {
      ...n,
      position: { x: pos.x, y: pos.y + shiftY },
    };
  });
}

export function normalizeAndValidateGraph(
  rawNodes: unknown,
  rawEdges: unknown,
  autoLayout: boolean,
):
  | { nodes: LoomWorkflowNode[]; edges: LoomWorkflowEdge[]; warnings: string[] }
  | { error: string } {
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    return { error: "nodes must be a non-empty array of workflow nodes." };
  }
  const seenIds = new Set<string>();
  const nodes: LoomWorkflowNode[] = [];
  let missingAnyPosition = false;

  for (let i = 0; i < rawNodes.length; i++) {
    const item = rawNodes[i];
    if (!isRecord(item)) {
      return { error: `nodes[${i}] must be an object.` };
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return { error: `nodes[${i}].id must be a non-empty string.` };
    if (seenIds.has(id)) return { error: `Duplicate node id: "${id}".` };
    seenIds.add(id);

    const kindRaw = typeof item.kind === "string" ? item.kind.trim() : "";
    if (!VALID_NODE_KINDS.has(kindRaw)) {
      return {
        error: `nodes[${i}].kind "${kindRaw}" is invalid. Allowed kinds: ${DESIGNPOD_WORKFLOW_NODE_KINDS.join(", ")}.`,
      };
    }
    const kind = kindRaw as LoomWorkflowNodeKind;

    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title) return { error: `nodes[${i}].title must be a non-empty string.` };

    const subtitle =
      typeof item.subtitle === "string" && item.subtitle.trim() ? item.subtitle.trim() : undefined;
    const rawPos = isRecord(item.position) ? item.position : null;
    const hasValidPos =
      rawPos !== null &&
      typeof rawPos.x === "number" &&
      Number.isFinite(rawPos.x) &&
      typeof rawPos.y === "number" &&
      Number.isFinite(rawPos.y);
    if (!hasValidPos) missingAnyPosition = true;

    const config = isRecord(item.config) ? { ...item.config } : {};

    nodes.push({
      id,
      kind,
      title,
      ...(subtitle ? { subtitle } : {}),
      position: hasValidPos
        ? { x: Math.round(rawPos!.x as number), y: Math.round(rawPos!.y as number) }
        : { x: 60 + i * 420, y: 180 },
      config,
    });
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edges: LoomWorkflowEdge[] = [];
  const seenEdgeKey = new Set<string>();
  const seenEdgeId = new Set<string>();
  const warnings: string[] = [];

  if (rawEdges !== undefined) {
    if (!Array.isArray(rawEdges)) {
      return { error: "edges must be an array." };
    }
    for (let i = 0; i < rawEdges.length; i++) {
      const item = rawEdges[i];
      if (!isRecord(item)) return { error: `edges[${i}] must be an object.` };
      const source = typeof item.source === "string" ? item.source.trim() : "";
      const target = typeof item.target === "string" ? item.target.trim() : "";
      if (!source || !target) {
        return { error: `edges[${i}] requires non-empty source and target node IDs.` };
      }
      if (source === target) {
        return { error: `edges[${i}] cannot connect node "${source}" to itself.` };
      }
      const srcNode = nodeById.get(source);
      const dstNode = nodeById.get(target);
      if (!srcNode) return { error: `edges[${i}].source "${source}" does not exist in nodes.` };
      if (!dstNode) return { error: `edges[${i}].target "${target}" does not exist in nodes.` };
      if (dstNode.kind === "trigger" || dstNode.kind === "note") {
        return {
          error: `edges[${i}].target "${target}" (${dstNode.kind}) cannot receive incoming edges.`,
        };
      }
      if (srcNode.kind === "note") {
        return {
          error: `edges[${i}].source "${source}" (note) cannot emit outgoing edges.`,
        };
      }

      let branch =
        typeof item.branch === "string" && item.branch.trim() ? item.branch.trim() : undefined;
      let label =
        typeof item.label === "string" && item.label.trim() ? item.label.trim() : undefined;

      if (srcNode.kind === "condition") {
        const routes = Array.isArray(srcNode.config.routes)
          ? (srcNode.config.routes as Array<{ id?: unknown; label?: unknown }>).filter(
              (r) => r && typeof r.id === "string" && r.id.trim().length > 0,
            )
          : [];
        if (!branch) {
          branch = routes[0]?.id ? String(routes[0].id).trim() : "yes";
          warnings.push(
            `Edge ${source} -> ${target} from condition node had no branch; defaulted to "${branch}".`,
          );
        }
        if (!label && routes.length > 0) {
          const matchedRoute = routes.find((r) => String(r.id).trim() === branch);
          if (matchedRoute && typeof matchedRoute.label === "string" && matchedRoute.label.trim()) {
            label = matchedRoute.label.trim();
          }
        }
      }

      const dedupeKey = `${source}->${target}:${branch ?? ""}`;
      if (seenEdgeKey.has(dedupeKey)) continue;
      seenEdgeKey.add(dedupeKey);

      let edgeId =
        typeof item.id === "string" && item.id.trim()
          ? item.id.trim()
          : `e-${source}-${target}${branch ? `-${branch}` : ""}`;
      if (seenEdgeId.has(edgeId)) {
        edgeId = `${edgeId}-${i + 1}`;
      }
      seenEdgeId.add(edgeId);

      edges.push({
        id: edgeId,
        source,
        target,
        ...(branch ? { branch } : {}),
        ...(label ? { label } : {}),
      });
    }
  }

  const triggerNode = nodes.find((n) => n.kind === "trigger");
  const hasApproval = nodes.some((n) => n.kind === "approval");
  if (
    triggerNode &&
    (triggerNode.config.triggerType === "schedule" ||
      triggerNode.config.triggerType === "webhook") &&
    hasApproval
  ) {
    warnings.push(
      "This workflow combines an unattended schedule/webhook trigger with an approval node, which will pause runs until a human approves.",
    );
  }
  for (const cond of nodes.filter((n) => n.kind === "condition")) {
    const outBranches = new Set(edges.filter((e) => e.source === cond.id).map((e) => e.branch));
    if (outBranches.size < 2) {
      warnings.push(
        `Condition node "${cond.title}" (${cond.id}) has fewer than 2 wired outgoing branches; consider adding a fallback branch.`,
      );
    }
  }

  const finalNodes =
    autoLayout || missingAnyPosition ? computeCleanWorkflowLayout(nodes, edges) : nodes;

  return { nodes: finalNodes, edges, warnings };
}

export function applyIncrementalWorkflowPatch(
  existing: LoomWorkflowDefinition,
  ops: {
    patchNodes?: readonly unknown[];
    addNodes?: readonly unknown[];
    removeNodeIds?: readonly string[];
    addEdges?: readonly unknown[];
    removeEdgeIds?: readonly string[];
    hasExplicitAutoLayout: boolean;
    autoLayout: boolean;
  },
):
  | {
      nodes: LoomWorkflowNode[];
      edges: LoomWorkflowEdge[];
      warnings: string[];
      patchedNodeIds: string[];
      addedNodeIds: string[];
      removedNodeIds: string[];
    }
  | { error: string } {
  const removeNodeSet = new Set((ops.removeNodeIds ?? []).map((id) => id.trim()));
  const patchedNodeIds: string[] = [];
  const addedNodeIds: string[] = [];
  const removedNodeIds: string[] = [];

  const workingNodes: LoomWorkflowNode[] = [];
  const patchById = new Map<string, Record<string, unknown>>();
  for (const rawPatch of ops.patchNodes ?? []) {
    if (!isRecord(rawPatch) || typeof rawPatch.id !== "string" || !rawPatch.id.trim()) {
      continue;
    }
    patchById.set(rawPatch.id.trim(), rawPatch);
  }

  for (const node of existing.nodes) {
    if (removeNodeSet.has(node.id)) {
      removedNodeIds.push(node.id);
      continue;
    }
    const patch = patchById.get(node.id);
    if (!patch) {
      workingNodes.push(node);
      continue;
    }
    const nextKind =
      typeof patch.kind === "string" &&
      (DESIGNPOD_WORKFLOW_NODE_KINDS as readonly string[]).includes(patch.kind)
        ? (patch.kind as LoomWorkflowNodeKind)
        : node.kind;
    const nextTitle =
      typeof patch.title === "string" && patch.title.trim() ? patch.title.trim() : node.title;
    const nextSubtitle = typeof patch.subtitle === "string" ? patch.subtitle.trim() : node.subtitle;
    const nextPos =
      isRecord(patch.position) &&
      typeof patch.position.x === "number" &&
      typeof patch.position.y === "number"
        ? { x: Math.round(patch.position.x), y: Math.round(patch.position.y) }
        : node.position;
    const patchConfig = isRecord(patch.config) ? patch.config : undefined;
    const nextConfig = patchConfig
      ? patch.replace_config === true
        ? { ...patchConfig }
        : { ...node.config, ...patchConfig }
      : node.config;

    workingNodes.push({
      ...node,
      kind: nextKind,
      title: nextTitle,
      ...(nextSubtitle !== undefined ? { subtitle: nextSubtitle } : {}),
      position: nextPos,
      config: nextConfig,
    });
    patchedNodeIds.push(node.id);
  }

  const existingIds = new Set(workingNodes.map((n) => n.id));
  for (const rawAdd of ops.addNodes ?? []) {
    if (!isRecord(rawAdd)) continue;
    const id = typeof rawAdd.id === "string" && rawAdd.id.trim() ? rawAdd.id.trim() : "";
    if (!id || existingIds.has(id)) continue;
    existingIds.add(id);
    addedNodeIds.push(id);
    workingNodes.push(rawAdd as unknown as LoomWorkflowNode);
  }

  const removeEdgeSet = new Set((ops.removeEdgeIds ?? []).map((id) => id.trim()));
  const workingEdges: LoomWorkflowEdge[] = existing.edges.filter((edge) => {
    if (removeNodeSet.has(edge.source) || removeNodeSet.has(edge.target)) return false;
    if (removeEdgeSet.has(edge.id) || removeEdgeSet.has(`${edge.source}->${edge.target}`)) {
      return false;
    }
    return true;
  });

  const edgeSigSet = new Set(
    workingEdges.map((e) => `${e.source}->${e.target}::${e.branch ?? ""}`),
  );
  for (const rawEdge of ops.addEdges ?? []) {
    if (!isRecord(rawEdge)) continue;
    const source = typeof rawEdge.source === "string" ? rawEdge.source.trim() : "";
    const target = typeof rawEdge.target === "string" ? rawEdge.target.trim() : "";
    const branch =
      typeof rawEdge.branch === "string" && rawEdge.branch.trim()
        ? rawEdge.branch.trim()
        : undefined;
    const sig = `${source}->${target}::${branch ?? ""}`;
    if (!source || !target || edgeSigSet.has(sig)) continue;
    edgeSigSet.add(sig);
    workingEdges.push({
      id:
        typeof rawEdge.id === "string" && rawEdge.id.trim()
          ? rawEdge.id.trim()
          : `e-${source}-${target}-${workingEdges.length + 1}`,
      source,
      target,
      ...(branch ? { branch } : {}),
      ...(typeof rawEdge.label === "string" && rawEdge.label.trim()
        ? { label: rawEdge.label.trim() }
        : {}),
    });
  }

  const shouldRelayout = ops.hasExplicitAutoLayout
    ? ops.autoLayout
    : addedNodeIds.length > 0 &&
      (ops.addNodes ?? []).some((n) => !isRecord(n) || !isRecord(n.position));
  const validated = normalizeAndValidateGraph(workingNodes, workingEdges, shouldRelayout);
  if ("error" in validated) {
    return validated;
  }
  return {
    ...validated,
    patchedNodeIds,
    addedNodeIds,
    removedNodeIds,
  };
}

const WORKFLOW_NODE_CATALOG = [
  {
    kind: "trigger",
    category: "input",
    summary: "Workflow entry point: manual brief, chat intent match, cron schedule, or webhook.",
    keyConfig: {
      triggerType: ["manual", "chat", "schedule", "webhook"],
      defaultInput: "Default brief when started manually",
      includeCanvasContext: "Boolean — read cards from active canvas project",
      scenario: "Natural-language trigger scenario for chat-triggered workflows",
      scheduleFreq: ["daily", "weekly", "monthly", "hourly", "once", "cron"],
      scheduleTime: "Time string e.g. '09:00'",
    },
  },
  {
    kind: "asset",
    category: "input",
    summary:
      "Inject personal library assets (reference images, docs, brand guidelines) or fixed text.",
    keyConfig: {
      assetIds: "Array of personal asset IDs",
      text: "Optional inline reference text or brand/style constraints",
    },
  },
  {
    kind: "llm",
    category: "ai",
    summary: "AI reasoning / copywriting / prompt-engineering step with template variables.",
    keyConfig: {
      executionMode: ["model", "agent"],
      model: "Optional text model override (provider::modelId)",
      agentId: "Optional specialized assistant ID when executionMode='agent'",
      prompt: "Prompt template supporting {{input}} and {{<nodeId>.output}}",
      system: "Optional system role instruction",
      skills: "Optional skill names array",
      assetIds: "Optional personal asset IDs",
    },
  },
  {
    kind: "condition",
    category: "condition",
    summary:
      "AI or rule-based branching node routing downstream edges by branch ID (e.g. yes / no).",
    keyConfig: {
      rule: "Evaluation criterion for routing",
      routes: "Array of { id, label, condition? } matched against outgoing edge.branch",
      maxLoops: "1-5 (default 2) for bounded rewrite loops",
    },
  },
  {
    kind: "approval",
    category: "condition",
    summary:
      "Human-in-the-loop pause node presenting interactive choices or feedback before continuing.",
    keyConfig: {
      mode: ["ai", "custom"],
      questionPrompt: "Instruction for AI to generate structured review questions",
      maxQuestions: "1-5 (default 3)",
      questions: "Static [{ id, title, type, options }] list when mode='custom'",
    },
  },
  {
    kind: "artifact",
    category: "output",
    summary:
      "Generate rich creative outputs (document, webpage, slides, whiteboard, image, video) and deliver to canvas.",
    keyConfig: {
      kind: ["document", "webpage", "slides", "whiteboard", "image", "video"],
      title: "Deliverable title shown on canvas card",
      prompt: "Generation prompt template ({{input}} / {{<nodeId>.output}})",
      model: "Optional configured image/video model ID from mediaModels",
      aspect: "Aspect ratio (e.g. '1:1', '3:4', '16:9', '9:16')",
      resolution: "Image quality ('1K', '2K', '4K')",
      deliverToCanvas: "Boolean (default true) to place output card on canvas",
    },
  },
  {
    kind: "notify",
    category: "output",
    summary:
      "Send completion alerts, save files, post to chat, or push to external IM channels / webhooks.",
    keyConfig: {
      target: ["notify", "file", "channel", "messaging", "webhook"],
      title: "Notification title",
      message: "Notification body supporting {{input}} and {{<nodeId>.output}}",
      channelIds: "Array of configured channel IDs when target='messaging'",
      filePath: "Workspace file path when target='file'",
    },
  },
  {
    kind: "browser",
    category: "advanced",
    summary:
      "Open URL, inspect page DOM/snapshot, extract text, or capture reference screenshot inside workflow.",
    keyConfig: { action: ["open", "snapshot", "extract", "screenshot"], url: "Target URL" },
  },
  {
    kind: "tool",
    category: "advanced",
    summary: "Invoke a Loom MCP tool directly inside a deterministic step.",
    keyConfig: { toolName: "Registered Loom tool name", args: "JSON tool arguments" },
  },
  {
    kind: "canvas_op",
    category: "advanced",
    summary: "Read or mutate cards on a target canvas project.",
    keyConfig: { operation: "Canvas operation type", projectId: "Target project ID" },
  },
  {
    kind: "subworkflow",
    category: "advanced",
    summary: "Invoke another saved workflow as a reusable modular step.",
    keyConfig: { workflowId: "Child workflow ID", inputTemplate: "Prompt forwarded to child" },
  },
  {
    kind: "note",
    category: "annotation",
    summary: "Non-executable sticky note explaining workflow sections or team conventions.",
    keyConfig: { text: "Annotation text" },
  },
] as const;

export async function buildWorkflowCapabilitiesPayload(
  ctx: RunContext,
  spaceKey: string,
  locale: string | null,
) {
  const dataDir = ctx.deps.dataDir!;
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(spaceKey);
  const assetStore = services.getPersonalAssetStore(spaceKey);
  const engineDataRoot = join(resolve(dataDir), "loom-engine");

  let mediaModels: {
    imageModels?: readonly { id: string; label?: string; provider?: string }[];
    videoModels?: readonly { id: string; label?: string; provider?: string }[];
  } = {};
  try {
    await services.mediaReady;
    const raw = services.mediaService.getModels(locale ?? undefined) as {
      imageModels?: { id: string; label?: string; provider?: string }[];
      videoModels?: { id: string; label?: string; provider?: string }[];
    };
    mediaModels = {
      imageModels: (raw.imageModels ?? []).slice(0, 30).map((m) => ({
        id: m.id,
        ...(m.label ? { label: m.label } : {}),
        ...(m.provider ? { provider: m.provider } : {}),
      })),
      videoModels: (raw.videoModels ?? []).slice(0, 30).map((m) => ({
        id: m.id,
        ...(m.label ? { label: m.label } : {}),
        ...(m.provider ? { provider: m.provider } : {}),
      })),
    };
  } catch {
    // Non-fatal if media bridge is unavailable
  }

  let notificationChannels: Array<{
    id: string;
    name: string;
    provider: string;
    enabled: boolean;
  }> = [];
  try {
    const channelStore = new LoomNotificationChannelStore(
      engineDataRoot,
      createAesSecretCipher(resolveEncryptionKey(process.env)),
    );
    notificationChannels = channelStore.list(spaceKey, locale).map((ch) => ({
      id: ch.id,
      name: ch.name,
      provider: ch.provider,
      enabled: ch.enabled,
    }));
  } catch {
    // Non-fatal if channel store cannot be opened
  }

  let recentAssets: Array<{ id: string; name: string; kind: string }> = [];
  let totalAssets = 0;
  try {
    const listed = assetStore.list();
    const items = Array.isArray(listed)
      ? listed
      : Array.isArray((listed as { items?: unknown[] })?.items)
        ? (listed as { items: Array<{ id: string; name: string; kind: string }> }).items
        : [];
    totalAssets = items.length;
    recentAssets = items.slice(0, 15).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
    }));
  } catch {
    // Non-fatal if asset store fails
  }

  return {
    ok: true,
    action: "capabilities",
    nodeCatalog: WORKFLOW_NODE_CATALOG,
    templateVariables: [
      "{{input}} — combined output from upstream connected nodes (or trigger input)",
      "{{<nodeId>.output}} — exact text output from a specific upstream node ID",
    ],
    mediaModels,
    notificationChannels,
    librarySummary: {
      totalAssets,
      recentAssets,
    },
    savedWorkflowCount: store.list().length,
    presetCount: createDefaultPresetWorkflows().length,
  };
}
