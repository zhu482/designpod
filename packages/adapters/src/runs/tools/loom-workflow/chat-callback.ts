import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
import type {
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
} from "@designpod/canvas-contracts/workflow-graph";
import { normalizeWorkflowApprovalQuestions } from "@designpod/canvas-contracts/workflow-graph";
import type { MessageBlock } from "@designpod/contracts";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  runAsSystem,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  withTransactionRetry,
} from "@designpod/db";
import { getLogger } from "@designpod/logging";
import { pickLoomText } from "@designpod/studio-engine";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomWorkflowRunEvent } from "@designpod/studio-engine/workflows/workflow-runner";
import type { LoomWorkflowStore } from "@designpod/studio-engine/workflows/workflow-store";

const awaitingInlineChatRuns = new Set<string>();

/**
 * Marks a chat turn's `chatRunId` as actively waiting inline for a workflow's initial `wait_ms`
 * window. While marked, terminal `completed` / `failed` callbacks are suppressed so the active
 * assistant turn reports the outcome directly without posting a duplicate bot message.
 */
export function markChatRunAwaitingWorkflow(chatRunId: string): () => void {
  awaitingInlineChatRuns.add(chatRunId);
  return () => {
    awaitingInlineChatRuns.delete(chatRunId);
  };
}

function extFromMime(mimeType: string | undefined): string {
  const normalized = (mimeType ?? "").toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return ".jpg";
  if (normalized.includes("webp")) return ".webp";
  if (normalized.includes("gif")) return ".gif";
  return ".png";
}

/**
 * Persists current-turn uploaded / focused canvas images into the agent workspace so downstream
 * workflow LLM, Media, and Artifact nodes can consume them as real local image files.
 */
export async function persistTurnImagesForWorkflow(params: {
  canvasStore: LoomCanvasStore;
  compositeKey: string;
  images: readonly AgentInputImage[];
}): Promise<string[]> {
  if (params.images.length === 0) return [];
  const savedPaths: string[] = [];
  const batchTag = `${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  for (let i = 0; i < Math.min(params.images.length, 8); i += 1) {
    const img = params.images[i];
    if (!img?.data || img.data.byteLength === 0) continue;
    const relPath = `workflows/inputs/${batchTag}-${i + 1}${extFromMime(img.mimeType)}`;
    try {
      const absPath = await params.canvasStore.resolveSafeFilePath(params.compositeKey, relPath);
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, img.data);
      savedPaths.push(absPath);
    } catch {
      // Skip any unreadable/invalid path gracefully.
    }
  }
  return savedPaths;
}

function cleanStringArrayArg(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim()),
    ),
  );
}

/**
 * Extracts structured multimodal workflow start attachments (`asset_ids`, `image_paths`,
 * `canvas_card_ids`) plus optional current-turn uploaded / focused canvas images.
 */
export async function resolveWorkflowStartAttachments(params: {
  args: Readonly<Record<string, unknown>>;
  turnImages?: readonly AgentInputImage[] | undefined;
  canvasStore: LoomCanvasStore;
  compositeKey: string;
}): Promise<{
  triggerAssetIds?: string[];
  triggerImagePaths?: string[];
  triggerCanvasCardIds?: string[];
}> {
  const triggerAssetIds = cleanStringArrayArg(params.args.asset_ids);
  const triggerCanvasCardIds = cleanStringArrayArg(params.args.canvas_card_ids);
  const explicitPaths = cleanStringArrayArg(params.args.image_paths);
  const resolvedExplicit = (
    await Promise.all(
      explicitPaths.map(async (raw) => {
        if (raw.startsWith("/")) return null;
        try {
          return await params.canvasStore.resolveSafeFilePath(params.compositeKey, raw);
        } catch {
          return null;
        }
      }),
    )
  ).filter((p): p is string => typeof p === "string" && p.length > 0);
  const inheritTurn = params.args.inherit_turn_images !== false;
  const turnSavedPaths =
    inheritTurn && params.turnImages?.length
      ? await persistTurnImagesForWorkflow({
          canvasStore: params.canvasStore,
          compositeKey: params.compositeKey,
          images: params.turnImages,
        })
      : [];
  const triggerImagePaths = Array.from(new Set([...resolvedExplicit, ...turnSavedPaths]));
  return {
    ...(triggerAssetIds.length > 0 ? { triggerAssetIds } : {}),
    ...(triggerImagePaths.length > 0 ? { triggerImagePaths } : {}),
    ...(triggerCanvasCardIds.length > 0 ? { triggerCanvasCardIds } : {}),
  };
}

export interface WorkflowChatCallbackDeps {
  readonly spaceId: string;
  readonly store: LoomWorkflowStore;
  readonly prisma?: PrismaClient | undefined;
  readonly events?: ThreadEvents | undefined;
  readonly locale?: string | null | undefined;
}

function stripMarkdownForSummary(raw: string, maxLen = 220): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\r?\n{2,}/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen).trim();
  const lastStop = Math.max(
    sliced.lastIndexOf("。"),
    sliced.lastIndexOf("."),
    sliced.lastIndexOf("\n"),
  );
  if (lastStop >= Math.floor(maxLen * 0.55)) {
    return sliced.slice(0, lastStop + 1).trim();
  }
  return `${sliced}…`;
}

function nodeBusinessRole(node: LoomWorkflowNode, locale?: string | null): string {
  switch (node.kind) {
    case "trigger":
      return pickLoomText(locale, "入口", "Entry");
    case "asset":
      return pickLoomText(locale, "参考素材", "Assets");
    case "llm":
      return pickLoomText(locale, "AI 创作", "AI Step");
    case "approval":
      return pickLoomText(locale, "需你拍板", "Approval");
    case "condition":
      return pickLoomText(locale, "条件分流", "Branch");
    case "artifact": {
      const artKind = typeof node.config.kind === "string" ? node.config.kind : "document";
      switch (artKind) {
        case "image":
          return pickLoomText(locale, "生成图片", "Image");
        case "video":
          return pickLoomText(locale, "生成视频", "Video");
        case "webpage":
          return pickLoomText(locale, "生成网页", "Webpage");
        case "slides":
          return pickLoomText(locale, "演示文稿", "Slides");
        case "whiteboard":
          return pickLoomText(locale, "生成白板", "Whiteboard");
        default:
          return pickLoomText(locale, "生成文档", "Document");
      }
    }
    case "media":
      return pickLoomText(locale, "媒体生成", "Media");
    case "browser":
      return pickLoomText(locale, "网页采集", "Browser");
    case "tool":
      return pickLoomText(locale, "工具调用", "Tool");
    case "canvas_op":
      return pickLoomText(locale, "画布操作", "Canvas");
    case "subworkflow":
      return pickLoomText(locale, "子流程", "Subflow");
    case "notify": {
      const target = typeof node.config.target === "string" ? node.config.target : "notify";
      if (target === "file") return pickLoomText(locale, "保存文件", "Save File");
      if (target === "messaging") return pickLoomText(locale, "外部通知", "Notify");
      if (target === "webhook") return "Webhook";
      return pickLoomText(locale, "通知提醒", "Notify");
    }
    default:
      return pickLoomText(locale, "步骤", "Step");
  }
}

function humanizeBranchLabel(
  conditionNode: LoomWorkflowNode,
  branchId: string | undefined,
  edgeLabel: string | undefined,
  locale?: string | null,
): string {
  const routes = Array.isArray(conditionNode.config.routes)
    ? (conditionNode.config.routes as Array<{ id?: unknown; label?: unknown }>)
    : [];
  const matched = routes.find(
    (r) => typeof r?.id === "string" && branchId && r.id.trim() === branchId.trim(),
  );
  if (matched && typeof matched.label === "string" && matched.label.trim()) {
    return matched.label.trim().slice(0, 120);
  }
  const cleanEdgeLabel = edgeLabel?.trim();
  if (
    cleanEdgeLabel &&
    cleanEdgeLabel.toLowerCase() !== "yes" &&
    cleanEdgeLabel.toLowerCase() !== "no"
  ) {
    return cleanEdgeLabel.slice(0, 120);
  }
  const normalized = (branchId ?? cleanEdgeLabel ?? "").trim().toLowerCase();
  if (normalized === "yes" || normalized === "pass" || normalized === "true") {
    return pickLoomText(locale, "通过", "Pass");
  }
  if (normalized === "no" || normalized === "fail" || normalized === "false") {
    return pickLoomText(locale, "不通过", "Fallback");
  }
  if (normalized === "retry") {
    return pickLoomText(locale, "打回重写", "Retry");
  }
  return pickLoomText(locale, "分支", "Branch");
}

function orderExecutableNodes(workflow: LoomWorkflowDefinition): LoomWorkflowNode[] {
  const execNodes = workflow.nodes.filter((n) => n.kind !== "note");
  const nodeById = new Map(execNodes.map((n) => [n.id, n]));
  const indexById = new Map(execNodes.map((n, idx) => [n.id, idx]));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of execNodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const edge of workflow.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    if (edge.source === edge.target) continue;
    adj.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }
  const ready = execNodes
    .filter((n) => (inDegree.get(n.id) ?? 0) === 0)
    .sort(
      (a, b) =>
        a.position.x - b.position.x || (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0),
    );
  const ordered: LoomWorkflowNode[] = [];
  const visited = new Set<string>();
  while (ready.length > 0) {
    const current = ready.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    ordered.push(current);
    for (const nextId of adj.get(current.id) ?? []) {
      const deg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, deg);
      if (deg <= 0 && !visited.has(nextId)) {
        const nextNode = nodeById.get(nextId);
        if (nextNode) {
          ready.push(nextNode);
          ready.sort(
            (a, b) =>
              a.position.x - b.position.x ||
              (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0),
          );
        }
      }
    }
  }
  for (const n of execNodes) {
    if (!visited.has(n.id)) ordered.push(n);
  }
  return ordered;
}

export function buildWorkflowSummaryBlock(
  workflow: LoomWorkflowDefinition,
  options: {
    readonly mode: "created" | "updated";
    readonly addedNodeIds?: readonly string[] | undefined;
    readonly patchedNodeIds?: readonly string[] | undefined;
    readonly removedCount?: number | undefined;
    readonly locale?: string | null | undefined;
  },
): Extract<MessageBlock, { kind: "workflow_summary" }> {
  const { mode, locale } = options;
  const addedSet = new Set(options.addedNodeIds ?? []);
  const patchedSet = new Set(options.patchedNodeIds ?? []);
  const ordered = orderExecutableNodes(workflow);
  const nodeById = new Map(ordered.map((n) => [n.id, n]));
  const outgoingByNode = new Map<string, LoomWorkflowEdge[]>();
  for (const edge of workflow.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    const list = outgoingByNode.get(edge.source) ?? [];
    list.push(edge);
    outgoingByNode.set(edge.source, list);
  }

  // Locate the first condition node that actually splits into >=2 branches.
  const firstCondition = ordered.find(
    (n) => n.kind === "condition" && (outgoingByNode.get(n.id)?.length ?? 0) >= 2,
  );
  const branches: Array<{ label: string; steps: string[] }> = [];
  const exclusiveBranchNodeIds = new Set<string>();

  if (firstCondition) {
    const condIndex = ordered.findIndex((n) => n.id === firstCondition.id);
    const upstreamIds = new Set(ordered.slice(0, condIndex + 1).map((n) => n.id));
    const branchEdges = outgoingByNode.get(firstCondition.id) ?? [];
    // Group parallel edges sharing the same condition route/label into one branch entry.
    const groupedBranchEdges = new Map<string, { label: string; edges: LoomWorkflowEdge[] }>();
    for (const edge of branchEdges) {
      const label = humanizeBranchLabel(firstCondition, edge.branch, edge.label, locale);
      const groupKey = `${(edge.branch ?? "").trim().toLowerCase()}::${label}`;
      const existing = groupedBranchEdges.get(groupKey);
      if (existing) {
        existing.edges.push(edge);
      } else if (groupedBranchEdges.size < 6) {
        groupedBranchEdges.set(groupKey, { label, edges: [edge] });
      }
    }
    const branchReachSets: Array<{ label: string; orderedIds: string[] }> = [];

    for (const { label, edges } of groupedBranchEdges.values()) {
      const seen = new Set<string>();
      const queue: string[] = [];
      const collected: string[] = [];
      for (const edge of edges) {
        if (upstreamIds.has(edge.target)) {
          const targetNode = nodeById.get(edge.target);
          if (targetNode) {
            const title = targetNode.title.trim() || nodeBusinessRole(targetNode, locale);
            const loopToken = `__loop__:${pickLoomText(locale, `返回「${title}」`, `Loop to "${title}"`)}`;
            if (!collected.includes(loopToken)) collected.push(loopToken);
          }
          continue;
        }
        queue.push(edge.target);
      }
      while (queue.length > 0 && collected.length < 10) {
        const cur = queue.shift()!;
        if (seen.has(cur) || upstreamIds.has(cur)) continue;
        seen.add(cur);
        collected.push(cur);
        for (const nextEdge of outgoingByNode.get(cur) ?? []) {
          if (!seen.has(nextEdge.target) && !upstreamIds.has(nextEdge.target)) {
            queue.push(nextEdge.target);
          }
        }
      }
      if (collected.length > 0) {
        branchReachSets.push({ label, orderedIds: collected });
      }
    }

    // Count how many branches reach each real node ID so shared merge nodes stay on trunk.
    const reachCount = new Map<string, number>();
    for (const entry of branchReachSets) {
      for (const id of entry.orderedIds) {
        if (id.startsWith("__loop__:")) continue;
        reachCount.set(id, (reachCount.get(id) ?? 0) + 1);
      }
    }

    for (const entry of branchReachSets) {
      const stepTitles: string[] = [];
      for (const id of entry.orderedIds) {
        if (id.startsWith("__loop__:")) {
          stepTitles.push(id.slice("__loop__:".length).slice(0, 160));
          continue;
        }
        if ((reachCount.get(id) ?? 0) === 1) {
          exclusiveBranchNodeIds.add(id);
        }
        const n = nodeById.get(id);
        if (n) {
          stepTitles.push((n.title.trim() || nodeBusinessRole(n, locale)).slice(0, 160));
        }
      }
      if (stepTitles.length > 0) {
        branches.push({ label: entry.label, steps: stepTitles.slice(0, 12) });
      }
    }
  }

  const trunkNodes = ordered.filter((n) => !exclusiveBranchNodeIds.has(n.id));
  const steps = trunkNodes.slice(0, 20).map((node) => {
    const role = nodeBusinessRole(node, locale);
    const change: "added" | "updated" | undefined =
      mode === "updated"
        ? addedSet.has(node.id)
          ? "added"
          : patchedSet.has(node.id)
            ? "updated"
            : undefined
        : undefined;
    return {
      title: (node.title.trim() || role).slice(0, 200),
      role: role.slice(0, 80),
      kind: node.kind.slice(0, 40),
      ...(change ? { change } : {}),
    };
  });

  let changedSummary: string | undefined;
  if (mode === "updated") {
    const parts: string[] = [];
    const addedTitles = ordered
      .filter((n) => addedSet.has(n.id))
      .map((n) => n.title.trim() || nodeBusinessRole(n, locale));
    const patchedTitles = ordered
      .filter((n) => patchedSet.has(n.id) && !addedSet.has(n.id))
      .map((n) => n.title.trim() || nodeBusinessRole(n, locale));
    if (addedTitles.length > 0) {
      parts.push(
        pickLoomText(
          locale,
          `新增 ${addedTitles
            .slice(0, 2)
            .map((t) => `「${t}」`)
            .join("、")}${addedTitles.length > 2 ? ` 等 ${addedTitles.length} 步` : ""}`,
          `Added ${addedTitles.slice(0, 2).join(", ")}${addedTitles.length > 2 ? ` (+${addedTitles.length - 2})` : ""}`,
        ),
      );
    }
    if (patchedTitles.length > 0) {
      parts.push(
        pickLoomText(
          locale,
          `调整 ${patchedTitles
            .slice(0, 2)
            .map((t) => `「${t}」`)
            .join("、")}${patchedTitles.length > 2 ? ` 等 ${patchedTitles.length} 步` : ""}`,
          `Updated ${patchedTitles.slice(0, 2).join(", ")}${patchedTitles.length > 2 ? ` (+${patchedTitles.length - 2})` : ""}`,
        ),
      );
    }
    if ((options.removedCount ?? 0) > 0) {
      parts.push(
        pickLoomText(
          locale,
          `移除 ${options.removedCount} 步`,
          `Removed ${options.removedCount} step(s)`,
        ),
      );
    }
    if (parts.length > 0) {
      changedSummary = parts.join(" · ").slice(0, 300);
    }
  }

  return {
    kind: "workflow_summary",
    workflowId: workflow.id.slice(0, 160),
    workflowName: (
      workflow.name.trim() || pickLoomText(locale, "未命名工作流", "Untitled Workflow")
    ).slice(0, 200),
    mode,
    stepCount: ordered.length,
    steps,
    ...(branches.length > 0 ? { branches: branches.slice(0, 8) } : {}),
    ...(changedSummary ? { changedSummary } : {}),
  };
}

export async function deliverWorkflowSummaryCard(params: {
  prisma?: PrismaClient | undefined;
  events?: ThreadEvents | undefined;
  spaceId: string;
  threadId?: string | undefined;
  botId?: string | undefined;
  workflow: LoomWorkflowDefinition;
  mode: "created" | "updated";
  addedNodeIds?: readonly string[] | undefined;
  patchedNodeIds?: readonly string[] | undefined;
  removedCount?: number | undefined;
  locale?: string | null | undefined;
}): Promise<boolean> {
  if (!params.prisma || !params.events || !params.threadId?.trim() || !params.botId?.trim()) {
    return false;
  }
  const block = buildWorkflowSummaryBlock(params.workflow, {
    mode: params.mode,
    addedNodeIds: params.addedNodeIds,
    patchedNodeIds: params.patchedNodeIds,
    removedCount: params.removedCount,
    locale: params.locale,
  });
  try {
    await postBlocksToOriginThread({
      prisma: params.prisma,
      events: params.events,
      spaceId: params.spaceId,
      threadId: params.threadId.trim(),
      botId: params.botId.trim(),
      blocks: [block],
    });
    return true;
  } catch (error) {
    getLogger().warn("workflow.chat_summary_delivery_failed", {
      workflowId: params.workflow.id,
      mode: params.mode,
      error,
    });
    return false;
  }
}

function isRawHtmlSource(text: string): boolean {
  const trimmed = text.trim();
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

export function buildWorkflowResultBlock(
  event: Extract<LoomWorkflowRunEvent, { type: "completed" | "failed" }>,
  locale?: string | null,
): Extract<MessageBlock, { kind: "workflow_result" }> {
  const { run, workflow } = event;
  const executableNodes = workflow.nodes.filter((n) => n.kind !== "note");
  const nodeById = new Map(executableNodes.map((n) => [n.id, n]));
  const totalSteps = executableNodes.length;
  const completedSteps = executableNodes.filter(
    (n) => run.stepRuns[n.id]?.status === "succeeded",
  ).length;

  const deliverables: Array<{
    title: string;
    kind: string;
    canvasCardId?: string;
    outputPath?: string;
  }> = [];
  let lastSummaryText = "";

  for (const node of executableNodes) {
    const step = run.stepRuns[node.id];
    if (step?.status !== "succeeded") continue;
    const title = (node.title.trim() || nodeBusinessRole(node, locale)).slice(0, 200);
    if (step.outputItems && step.outputItems.length > 0) {
      for (const item of step.outputItems) {
        if (item.outputCanvasCardId || item.outputPath) {
          deliverables.push({
            title: (item.title || title).slice(0, 200),
            kind: (item.kind || node.kind).slice(0, 40),
            ...(item.outputCanvasCardId
              ? { canvasCardId: item.outputCanvasCardId.slice(0, 160) }
              : {}),
            ...(item.outputPath ? { outputPath: item.outputPath.slice(0, 400) } : {}),
          });
        }
      }
    } else if (step.outputCanvasCardId || step.outputPath) {
      const deliverableKind =
        node.kind === "artifact" && typeof node.config.kind === "string"
          ? node.config.kind
          : node.kind;
      deliverables.push({
        title,
        kind: deliverableKind.slice(0, 40),
        ...(step.outputCanvasCardId ? { canvasCardId: step.outputCanvasCardId.slice(0, 160) } : {}),
        ...(step.outputPath ? { outputPath: step.outputPath.slice(0, 400) } : {}),
      });
    }
    if (
      (node.kind === "llm" || node.kind === "artifact" || node.kind === "notify") &&
      step.outputText?.trim() &&
      !isRawHtmlSource(step.outputText)
    ) {
      lastSummaryText = step.outputText.trim();
    }
  }

  const summary = lastSummaryText ? stripMarkdownForSummary(lastSummaryText, 360) : undefined;
  const projectId = run.projectId?.trim() || undefined;

  if (event.type === "failed") {
    const failedStep = Object.values(run.stepRuns).find((s) => s.status === "failed");
    const failedNode = failedStep ? nodeById.get(failedStep.nodeId) : undefined;
    const failedStepTitle = failedNode?.title?.trim() || undefined;
    const rawError = event.error?.trim() || run.error?.trim() || failedStep?.error?.trim() || "";
    return {
      kind: "workflow_result",
      workflowId: workflow.id.slice(0, 160),
      workflowName: workflow.name.slice(0, 200),
      runId: run.id.slice(0, 160),
      status: "failed",
      completedSteps,
      totalSteps,
      ...(projectId ? { projectId: projectId.slice(0, 160) } : {}),
      ...(deliverables.length > 0 ? { deliverables: deliverables.slice(0, 12) } : {}),
      ...(failedStepTitle ? { failedStepTitle: failedStepTitle.slice(0, 200) } : {}),
      ...(rawError ? { error: rawError.slice(0, 600) } : {}),
    };
  }

  return {
    kind: "workflow_result",
    workflowId: workflow.id.slice(0, 160),
    workflowName: workflow.name.slice(0, 200),
    runId: run.id.slice(0, 160),
    status: "succeeded",
    completedSteps,
    totalSteps,
    ...(projectId ? { projectId: projectId.slice(0, 160) } : {}),
    ...(summary ? { summary: summary.slice(0, 800) } : {}),
    ...(deliverables.length > 0 ? { deliverables: deliverables.slice(0, 12) } : {}),
  };
}

export function buildWorkflowCompletionMarkdown(
  event: Extract<LoomWorkflowRunEvent, { type: "completed" }>,
  locale?: string | null,
): string {
  const { run, workflow } = event;
  const projectId = run.projectId?.trim() || "default";
  const nodeById = new Map(workflow.nodes.map((n) => [n.id, n]));
  const cardLinks: string[] = [];
  const textHighlights: string[] = [];

  for (const step of Object.values(run.stepRuns)) {
    if (step.status !== "succeeded") continue;
    const node = nodeById.get(step.nodeId);
    const title = node?.title?.trim() || step.nodeId;
    if (step.outputCanvasCardId) {
      const safeTitle = title.replace(/[[\]]/g, "");
      cardLinks.push(`[${safeTitle}](canvas:${projectId}/${step.outputCanvasCardId})`);
    } else if (
      node &&
      (node.kind === "llm" || node.kind === "notify" || node.kind === "artifact") &&
      step.outputText?.trim() &&
      !isRawHtmlSource(step.outputText)
    ) {
      textHighlights.push(`**${title}**：${stripMarkdownForSummary(step.outputText, 220)}`);
    }
  }

  const header = pickLoomText(
    locale,
    `工作流「${workflow.name}」已执行完成。`,
    `Workflow "${workflow.name}" finished.`,
  );
  const parts: string[] = [header];
  if (cardLinks.length > 0) {
    parts.push(cardLinks.join("\n"));
  } else if (textHighlights.length > 0) {
    parts.push(textHighlights.slice(-2).join("\n\n"));
  }
  return parts.join("\n\n");
}

export async function postBlocksToOriginThread(params: {
  prisma: PrismaClient;
  events: ThreadEvents;
  spaceId: string;
  threadId: string;
  botId: string;
  blocks: MessageBlock[];
}): Promise<void> {
  const { prisma, events, spaceId, threadId, botId, blocks } = params;
  const seq = await runAsSystem("loom-workflow-chat-callback", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const thread = await tx.thread.findFirst({
          where: { id: threadId, spaceId },
          select: { id: true },
        });
        if (!thread) return null;
        const message = await createThreadMessageInTransaction(tx, {
          threadId,
          botId,
          role: "bot",
          blocks,
          markUnread: true,
        });
        const event = await appendEventInTransaction(tx, {
          spaceId,
          threadId,
          botId,
          type: "thread.message.created",
          payload: { messageId: message.id, role: "bot", blocks },
        });
        return event.seq;
      }, THREAD_LOCK_TRANSACTION_OPTIONS),
    ),
  );
  if (seq !== null) {
    await events.notify(threadId, seq);
  }
}

/**
 * Idempotently delivers workflow lifecycle events (`waiting_approval`, async `completed`, async
 * `failed`) back to the originating chat thread. Shared by both Copilot and API runners so runs
 * resumed via HTTP / Canvas / Workflow Page still report cleanly into the originating chat.
 */
export async function deliverWorkflowOriginChatEvent(
  deps: WorkflowChatCallbackDeps,
  event: LoomWorkflowRunEvent,
  options?: { readonly allowRoutineOrigin?: boolean },
): Promise<boolean> {
  const origin = event.run.origin;
  const originAllowed =
    origin?.kind === "chat" || (options?.allowRoutineOrigin === true && origin?.kind === "routine");
  if (!originAllowed || !origin) return false;
  const threadId = origin.threadId?.trim();
  const botId = origin.botId?.trim();
  if (!threadId || !botId || !deps.prisma || !deps.events) return false;

  const locale = event.run.locale ?? deps.locale;

  if (event.type === "waiting_approval") {
    const key = `wf_chat_approval:${event.run.id}:${event.node.id}:${event.stepRun.startedAt ?? 0}`;
    if (!deps.store.claimNotificationKey(key)) return false;
    const rawQuestions = normalizeWorkflowApprovalQuestions(event.stepRun.approvalQuestions, {
      maxQuestions: 12,
      maxOptions: 24,
    });
    const confirmType =
      typeof event.node.config.confirmType === "string" && event.node.config.confirmType.trim()
        ? event.node.config.confirmType.trim()
        : undefined;
    const allowRegenerate = event.node.config.allowRegenerate !== false;
    const block: Extract<MessageBlock, { kind: "workflow_approval" }> = {
      kind: "workflow_approval",
      workflowId: event.workflow.id,
      workflowName: event.workflow.name.slice(0, 200),
      runId: event.run.id,
      nodeId: event.node.id,
      nodeTitle: event.node.title.slice(0, 200),
      ...(confirmType ? { confirmType: confirmType.slice(0, 80) } : {}),
      allowRegenerate,
      questions: rawQuestions.slice(0, 12).map((q, idx) => ({
        id: q.id || `q-${idx + 1}`,
        title: q.title.slice(0, 500),
        ...(q.type ? { type: q.type } : {}),
        options: q.options.slice(0, 24).map((o) => o.slice(0, 300)),
        ...(q.allowOther !== undefined ? { allowOther: q.allowOther } : {}),
      })),
    };
    try {
      await postBlocksToOriginThread({
        prisma: deps.prisma,
        events: deps.events,
        spaceId: deps.spaceId,
        threadId,
        botId,
        blocks: [block],
      });
      return true;
    } catch (error) {
      getLogger().warn("workflow.chat_approval_delivery_failed", {
        runId: event.run.id,
        nodeId: event.node.id,
        error,
      });
      return false;
    }
  }

  if (origin.chatRunId && awaitingInlineChatRuns.has(origin.chatRunId)) {
    return false;
  }

  const terminalKey = `wf_chat_terminal:${event.run.id}:${event.type}:${event.run.finishedAt ?? 0}`;
  if (!deps.store.claimNotificationKey(terminalKey)) return false;

  const resultBlock = buildWorkflowResultBlock(event, locale);
  try {
    await postBlocksToOriginThread({
      prisma: deps.prisma,
      events: deps.events,
      spaceId: deps.spaceId,
      threadId,
      botId,
      blocks: [resultBlock],
    });
    return true;
  } catch (error) {
    getLogger().warn("workflow.chat_terminal_delivery_failed", {
      runId: event.run.id,
      type: event.type,
      error,
    });
    return false;
  }
}
