import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentInputImage } from "@designpod/adapter-kit";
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
      step.outputText?.trim()
    ) {
      textHighlights.push(`**${title}**：${step.outputText.trim().slice(0, 220)}`);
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

function buildFailureMarkdown(
  event: Extract<LoomWorkflowRunEvent, { type: "failed" }>,
  locale?: string | null,
): string {
  const err = event.error?.trim() || event.run.error?.trim() || "";
  return pickLoomText(
    locale,
    `工作流「${event.workflow.name}」执行失败${err ? `：${err}` : "。"}`,
    `Workflow "${event.workflow.name}" failed${err ? `: ${err}` : "."}`,
  );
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

  const text =
    event.type === "completed"
      ? buildWorkflowCompletionMarkdown(event, locale)
      : buildFailureMarkdown(event, locale);
  try {
    await postBlocksToOriginThread({
      prisma: deps.prisma,
      events: deps.events,
      spaceId: deps.spaceId,
      threadId,
      botId,
      blocks: [{ kind: "text", text }],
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
