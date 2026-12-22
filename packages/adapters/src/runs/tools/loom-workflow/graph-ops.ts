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
import { buildWorkflowNodeCatalogForAi } from "@designpod/canvas-contracts/workflow-node-specs";
import { SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX } from "@designpod/contracts";
import { compileMarkdownToWhiteboardJson } from "@designpod/core/diagram";
import { resolveEncryptionKey } from "@designpod/core/node/secrets-guard";
import { LoomNotificationChannelStore } from "@designpod/studio-engine/notification-channels";
import { createDefaultPresetWorkflows } from "@designpod/studio-engine/workflows/workflow-presets";
import { findBackEdgeIds } from "@designpod/studio-engine/workflows/workflow-runner";
import { listModelCredentials } from "../../../models/model-credential-list.js";
import { listAgentSkillRecords } from "../../../tools/skill-tools.js";
import type { RunContext } from "../../assembly/run-context.js";
import { createAesSecretCipher, getLoomServices } from "../run-tools-loom-shared.js";
import type { WorkflowLintEnvironment } from "./graph-linter.js";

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

function isRawHtmlPreview(text: string): boolean {
  const trimmed = text.trim();
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

function summarizeDiagnosticText(text: string | undefined, maxLen = 500): string | undefined {
  if (typeof text !== "string") return undefined;
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (isRawHtmlPreview(trimmed)) return "[HTML deliverable omitted]";
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen)}…` : trimmed;
}

function renderDiagnosticTemplate(
  template: string,
  workflow: LoomWorkflowDefinition,
  run: LoomWorkflowRun,
  upstreamCombined: string,
): string {
  const fallback = upstreamCombined || run.triggerInput || "";
  let rendered = template.replace(/\{\{\s*(?:input|prev)\s*\}\}/g, fallback);
  rendered = rendered.replace(/\{\{\s*([a-zA-Z0-9_-]+)\.output\s*\}\}/g, (_full, refId: string) => {
    const refStep = run.stepRuns[refId];
    if (!refStep) return `{{${refId}.output}}`;
    return summarizeDiagnosticText(refStep.outputText, 400) ?? "";
  });
  for (const n of workflow.nodes) {
    if (!n.title) continue;
    const token = `@${n.title}`;
    if (rendered.includes(token)) {
      const refStep = run.stepRuns[n.id];
      const replacement = summarizeDiagnosticText(refStep?.outputText, 400) ?? "";
      if (replacement) rendered = rendered.split(token).join(replacement);
    }
  }
  return rendered;
}

function sanitizeNodeConfigForDiagnostics(
  config: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(config)) {
    if (/secret|token|password|apikey|api_key/i.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (typeof val === "string" && val.length > 600) {
      out[key] = `${val.slice(0, 600)}…`;
      continue;
    }
    out[key] = val;
  }
  return out;
}

export interface WorkflowStepDiagnostic {
  readonly nodeId: string;
  readonly kind: string;
  readonly title: string;
  readonly status: string;
  readonly error?: string | undefined;
  readonly durationMs?: number | undefined;
  readonly nodeConfig: Record<string, unknown>;
  readonly upstreamInputs: ReadonlyArray<{
    readonly nodeId: string;
    readonly title: string;
    readonly kind: string;
    readonly status: string;
    readonly outputPreview?: string | undefined;
    readonly outputImageCount?: number | undefined;
    readonly outputPath?: string | undefined;
  }>;
  readonly renderedInputPreview?: string | undefined;
  readonly unresolvedPlaceholders?: readonly string[] | undefined;
  readonly repairHint?: string | undefined;
}

/**
 * Builds rich, secret-free diagnostic snapshots for failed (or all requested) steps
 * directly from the persisted workflow definition + run record so the Copilot can
 * inspect actual upstream inputs and rendered prompts and patch surgically.
 */
export function buildWorkflowRunDiagnostics(
  run: LoomWorkflowRun,
  workflow: LoomWorkflowDefinition | null | undefined,
  includeAllSteps = false,
): WorkflowStepDiagnostic[] {
  if (!workflow) return [];
  const nodeById = new Map(workflow.nodes.map((n) => [n.id, n]));
  const targetSteps = Object.values(run.stepRuns).filter(
    (step) => includeAllSteps || step.status === "failed",
  );
  if (targetSteps.length === 0) return [];

  return targetSteps.map((step) => {
    const node = nodeById.get(step.nodeId);
    const parentEdges = workflow.edges.filter((e) => e.target === step.nodeId);
    const upstreamInputs = parentEdges.map((edge) => {
      const parentNode = nodeById.get(edge.source);
      const parentStep = run.stepRuns[edge.source];
      const imgCount =
        parentStep?.outputImageUrls?.length ??
        parentStep?.outputImagePaths?.length ??
        (parentStep?.outputImageUrl ? 1 : 0);
      const preview = summarizeDiagnosticText(parentStep?.outputText, 400);
      return {
        nodeId: edge.source,
        title: parentNode?.title ?? edge.source,
        kind: parentNode?.kind ?? "unknown",
        status: parentStep?.status ?? "pending",
        ...(preview ? { outputPreview: preview } : {}),
        ...(imgCount > 0 ? { outputImageCount: imgCount } : {}),
        ...(parentStep?.outputPath ? { outputPath: parentStep.outputPath } : {}),
      };
    });

    const upstreamCombined = upstreamInputs
      .map((u) => (u.outputPreview ? `[${u.title}]\n${u.outputPreview}` : ""))
      .filter(Boolean)
      .join("\n\n");

    const cfg = node?.config ?? {};
    const templateField =
      typeof cfg.prompt === "string" && cfg.prompt.trim()
        ? cfg.prompt
        : typeof cfg.url === "string" && cfg.url.trim()
          ? cfg.url
          : typeof cfg.rule === "string" && cfg.rule.trim()
            ? cfg.rule
            : typeof cfg.message === "string" && cfg.message.trim()
              ? cfg.message
              : undefined;

    const rendered = templateField
      ? renderDiagnosticTemplate(templateField, workflow, run, upstreamCombined)
      : undefined;
    const unresolvedMatches = rendered
      ? Array.from(new Set(rendered.match(/\{\{[^}]+\}\}/g) ?? []))
      : [];

    const durationMs =
      typeof step.startedAt === "number" && typeof step.finishedAt === "number"
        ? Math.max(0, step.finishedAt - step.startedAt)
        : undefined;

    return {
      nodeId: step.nodeId,
      kind: node?.kind ?? "unknown",
      title: node?.title ?? step.nodeId,
      status: step.status,
      ...(step.error ? { error: step.error } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      nodeConfig: sanitizeNodeConfigForDiagnostics(cfg),
      upstreamInputs,
      ...(rendered
        ? {
            renderedInputPreview: rendered.length > 1200 ? `${rendered.slice(0, 1200)}…` : rendered,
          }
        : {}),
      ...(unresolvedMatches.length > 0 ? { unresolvedPlaceholders: unresolvedMatches } : {}),
      ...(step.status === "failed"
        ? {
            repairHint: `Patch node "${step.nodeId}" with loom_workflow(action="patch", workflow_id="${workflow.id}", patch_nodes=[{ id: "${step.nodeId}", config: ... }]) and resume via loom_workflow(action="rerun_step", run_id="${run.id}", node_id="${step.nodeId}", cascade=true).`,
          }
        : {}),
    };
  });
}

export function formatRunSummary(
  run: LoomWorkflowRun,
  options?: {
    workflow?: LoomWorkflowDefinition | null | undefined;
    includeDiagnostics?: boolean | undefined;
  },
) {
  const steps = Object.values(run.stepRuns).map((step: LoomWorkflowStepRun) => ({
    nodeId: step.nodeId,
    status: step.status,
    ...(typeof step.outputText === "string" && step.outputText && !isRawHtmlPreview(step.outputText)
      ? { outputText: step.outputText.slice(0, 600) }
      : {}),
    ...(step.outputPath ? { outputPath: step.outputPath } : {}),
    ...(step.outputImageUrl ? { outputImageUrl: step.outputImageUrl } : {}),
    ...(step.outputImageUrls?.length ? { outputImageUrls: step.outputImageUrls } : {}),
    ...(step.outputItems?.length
      ? {
          outputItems: step.outputItems.map((item) => ({
            title: item.title,
            kind: item.kind,
            ...(item.placement ? { placement: item.placement } : {}),
            ...(item.outputPath ? { outputPath: item.outputPath } : {}),
            ...(item.outputCanvasCardId ? { outputCanvasCardId: item.outputCanvasCardId } : {}),
          })),
        }
      : {}),
    ...(step.outputAssetIds?.length ? { outputAssetIds: step.outputAssetIds } : {}),
    ...(step.approvalQuestions?.length ? { approvalQuestions: step.approvalQuestions } : {}),
    ...(step.approvalAnswers ? { approvalAnswers: step.approvalAnswers } : {}),
    ...(step.error ? { error: step.error } : {}),
  }));

  const shouldIncludeDiagnostics =
    Boolean(options?.workflow) && (options?.includeDiagnostics === true || run.status === "failed");
  const diagnostics = shouldIncludeDiagnostics
    ? buildWorkflowRunDiagnostics(run, options?.workflow, options?.includeDiagnostics === true)
    : [];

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
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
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

  let textModels: Array<{
    id: string;
    provider: string;
    modelId: string;
    label?: string;
    isDefault?: boolean;
  }> = [];
  try {
    if (ctx.deps.prisma && ctx.deps.secretStore) {
      const creds = await listModelCredentials(
        { prisma: ctx.deps.prisma, secretStore: ctx.deps.secretStore },
        { userId: ctx.run.userId, spaceId: ctx.run.spaceId },
        { showMainModel: true, runnable: true },
      );
      const seen = new Set<string>();
      for (const cred of creds) {
        const provider = cred.provider?.trim();
        if (!provider) continue;
        const ids = Array.from(
          new Set(
            [cred.modelId, ...(cred.enabledModelIds ?? [])].filter(
              (m): m is string => typeof m === "string" && m.trim().length > 0,
            ),
          ),
        );
        for (const modelId of ids) {
          const composite = `${provider}::${modelId}`;
          if (seen.has(composite)) continue;
          seen.add(composite);
          textModels.push({
            id: composite,
            provider,
            modelId,
            ...(cred.label ? { label: cred.label } : {}),
            ...(cred.isDefault && cred.modelId === modelId ? { isDefault: true } : {}),
          });
          if (textModels.length >= 40) break;
        }
        if (textModels.length >= 40) break;
      }
    }
  } catch {
    textModels = [];
  }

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

  let installedSkills: Array<{ name: string; description?: string }> = [];
  try {
    if (ctx.deps.prisma) {
      const records = await listAgentSkillRecords(ctx.deps.prisma, {
        spaceId: ctx.run.spaceId,
        userId: ctx.run.userId,
      });
      installedSkills = records.slice(0, 40).map((skill) => ({
        name: skill.name,
        ...(skill.description ? { description: skill.description.slice(0, 120) } : {}),
      }));
    }
  } catch {
    installedSkills = [];
  }

  let availableAgents: Array<{ id: string; name: string; description?: string }> = [];
  try {
    const botModel = (
      ctx.deps.prisma as unknown as {
        bot?: {
          findMany?: (
            args: unknown,
          ) => Promise<Array<{ id: string; name: string; description?: string | null }>>;
        };
      }
    )?.bot;
    if (botModel?.findMany) {
      const bots = await botModel.findMany({
        where: {
          spaceId: ctx.run.spaceId,
          archivedAt: null,
          OR: [
            { spawnKey: null },
            { NOT: { spawnKey: { startsWith: SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX } } },
          ],
        },
        orderBy: [{ pinned: "desc" }, { position: "asc" }, { createdAt: "asc" }],
        take: 25,
        select: { id: true, name: true, description: true },
      });
      availableAgents = bots.map((bot) => ({
        id: bot.id,
        name: bot.name,
        ...(bot.description ? { description: bot.description.slice(0, 120) } : {}),
      }));
    }
  } catch {
    availableAgents = [];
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
  let designSystems: Array<{ id: string; name: string; style?: string }> = [];
  let totalAssets = 0;
  try {
    const listed = assetStore.list();
    const items = Array.isArray(listed)
      ? (listed as Array<{ id: string; name: string; kind: string; style?: string }>)
      : Array.isArray((listed as { items?: unknown[] })?.items)
        ? (listed as { items: Array<{ id: string; name: string; kind: string; style?: string }> })
            .items
        : [];
    totalAssets = items.length;
    designSystems = items
      .filter(
        (item) =>
          item.kind === "design-system" ||
          item.kind === "design_system" ||
          /design\.md/i.test(item.name),
      )
      .slice(0, 20)
      .map((item) => ({
        id: item.id,
        name: item.name,
        ...(item.style ? { style: item.style } : {}),
      }));
    recentAssets = items.slice(0, 15).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
    }));
  } catch {
    // Non-fatal if asset store fails
  }

  const savedWorkflows = store.list();
  const reusableSubworkflows = savedWorkflows.slice(0, 25).map((wf) => ({
    id: wf.id,
    name: wf.name,
    ...(wf.description ? { description: wf.description.slice(0, 120) } : {}),
    nodeCount: wf.nodes.length,
  }));

  return {
    ok: true,
    action: "capabilities",
    nodeCatalog: buildWorkflowNodeCatalogForAi(),
    templateVariables: [
      "{{input}} — combined output from upstream connected nodes (or trigger input)",
      "{{<nodeId>.output}} — exact text output from a specific upstream node ID",
      "@<nodeTitle> — alias referencing a specific upstream node by title",
    ],
    textModels,
    mediaModels,
    installedSkills,
    availableAgents,
    designSystems,
    notificationChannels,
    reusableSubworkflows,
    librarySummary: {
      totalAssets,
      recentAssets,
    },
    savedWorkflowCount: savedWorkflows.length,
    presetCount: createDefaultPresetWorkflows().length,
  };
}

/**
 * Collects live workspace resource IDs for the pre-save workflow static compiler.
 * Reuses the exact same stores as `buildWorkflowCapabilitiesPayload` so validation
 * and AI discovery never drift apart.
 */
export async function collectWorkflowLintEnvironment(
  ctx: RunContext,
  spaceKey: string,
  locale: string | null,
  currentWorkflowId?: string,
): Promise<WorkflowLintEnvironment> {
  const dataDir = ctx.deps.dataDir!;
  const services = getLoomServices(dataDir);
  const store = services.getWorkflowStore(spaceKey);
  const assetStore = services.getPersonalAssetStore(spaceKey);
  const engineDataRoot = join(resolve(dataDir), "loom-engine");

  const savedWorkflowIds = new Set(store.list().map((wf) => wf.id));

  let assetIds: Set<string> | undefined;
  try {
    const listed = assetStore.list();
    const items = Array.isArray(listed)
      ? (listed as Array<{ id: string }>)
      : Array.isArray((listed as { items?: unknown[] })?.items)
        ? (listed as { items: Array<{ id: string }> }).items
        : [];
    assetIds = new Set(items.map((item) => item.id));
  } catch {
    assetIds = undefined;
  }

  let channelIds: Set<string> | undefined;
  try {
    const channelStore = new LoomNotificationChannelStore(
      engineDataRoot,
      createAesSecretCipher(resolveEncryptionKey(process.env)),
    );
    channelIds = new Set(channelStore.list(spaceKey, locale).map((ch) => ch.id));
  } catch {
    channelIds = undefined;
  }

  let imageModelIds: Set<string> | undefined;
  let videoModelIds: Set<string> | undefined;
  try {
    await services.mediaReady;
    const raw = services.mediaService.getModels(locale ?? undefined) as {
      imageModels?: { id: string }[];
      videoModels?: { id: string }[];
    };
    if (raw.imageModels?.length) imageModelIds = new Set(raw.imageModels.map((m) => m.id));
    if (raw.videoModels?.length) videoModelIds = new Set(raw.videoModels.map((m) => m.id));
  } catch {
    // Non-fatal
  }

  let agentIds: Set<string> | undefined;
  try {
    const botModel = (
      ctx.deps.prisma as unknown as {
        bot?: { findMany?: (args: unknown) => Promise<Array<{ id: string }>> };
      }
    )?.bot;
    if (botModel?.findMany) {
      const bots = await botModel.findMany({
        where: { spaceId: ctx.run.spaceId, archivedAt: null },
        select: { id: true },
      });
      agentIds = new Set(bots.map((b) => b.id));
    }
  } catch {
    agentIds = undefined;
  }

  let installedSkills: Set<string> | undefined;
  try {
    if (ctx.deps.prisma) {
      const skills = await listAgentSkillRecords(ctx.deps.prisma, {
        spaceId: ctx.run.spaceId,
        userId: ctx.run.userId,
      });
      installedSkills = new Set(skills.map((s) => s.name.trim().toLowerCase()));
    }
  } catch {
    installedSkills = undefined;
  }

  return {
    ...(currentWorkflowId ? { currentWorkflowId } : {}),
    savedWorkflowIds,
    ...(assetIds ? { assetIds } : {}),
    ...(channelIds ? { channelIds } : {}),
    ...(agentIds ? { agentIds } : {}),
    ...(imageModelIds ? { imageModelIds } : {}),
    ...(videoModelIds ? { videoModelIds } : {}),
    ...(installedSkills ? { installedSkills } : {}),
  };
}
