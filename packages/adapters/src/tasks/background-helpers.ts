import type { MessageBlock } from "@designpod/contracts";
import { canonicalPiProviderId } from "@designpod/contracts";
import {
  ACTIVE_RUN_STATUSES,
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
  isApprovalAskBlock,
  isConversationalRun,
  MAX_DELEGATION_CHAIN_HOPS,
  MAX_SUBAGENT_WAVES,
  STOPPED_HELPER_RESULT,
} from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import {
  appendEventInTransaction,
  assertRunCanWriteHistory,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  loadRunSourceAttachmentMessages,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@designpod/db";
import { withoutDeclinedModels } from "../models/model-ai-recipient.js";
import { resolveModelChoice } from "../models/model-choice.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  validateBotModelChange,
} from "../models/model-selection.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { fleetPrepareDeps } from "../runs/turn/run-model.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { listPiCatalog } from "../runtime/pi/models/pi-models.js";
import {
  helperResultText,
  MAX_PARALLEL_SUBAGENTS,
} from "../runtime/pi/tools/pi-runtime-subagent.js";
import {
  backgroundHelperLimitNote,
  batchResultPrompt,
  HELPER_MODEL_DECLINED,
  helperPrompt,
  resultPrompt,
  SUBAGENT_DELEGATION_UNAVAILABLE,
  startedNote,
  subagentWaveLimitNote,
} from "./background-helpers.prompt.js";

const RESULT_LIMIT = 12_000;

export type SubagentAccessMode = "read_only" | "full";
export type SubagentWaitMode = "any" | "all";

// Stop only settles a card, so it brings no job queue.
export type HelperDeps = Pick<ExecutorDeps, "prisma"> & {
  events: Pick<ExecutorDeps["events"], "notify">;
  jobs?: ExecutorDeps["jobs"];
};
export type HelperBlock = Extract<MessageBlock, { kind: "subagent" }>;

/**
 * Counts how many completed/prior subagent waves precede this run inside the current user turn
 * by walking `Run.delegatedFromRunId`. Zero queries for normal user turns.
 */
export async function countDelegationWaves(
  prisma: Pick<PrismaClient, "run"> | undefined,
  run: {
    trigger: string;
    delegatedFromRunId?: string | null;
    botId?: string;
    spaceId?: string;
    userId?: string;
  },
): Promise<number> {
  if (run.trigger !== HELPER_RESULT_TRIGGER && run.trigger !== BACKGROUND_HELPER_TRIGGER) {
    return 0;
  }
  const findFirst = prisma?.run?.findFirst;
  if (!findFirst || !run.delegatedFromRunId) {
    return run.trigger === HELPER_RESULT_TRIGGER ? 1 : 0;
  }
  let waves = 0;
  let cursor: string | null | undefined = run.delegatedFromRunId;
  for (let hop = 0; cursor && hop < MAX_DELEGATION_CHAIN_HOPS; hop++) {
    const ancestor: {
      trigger: string;
      delegatedFromRunId: string | null;
    } | null = await findFirst({
      where: {
        id: cursor,
        ...(run.botId ? { botId: run.botId } : {}),
        ...(run.spaceId ? { spaceId: run.spaceId } : {}),
        ...(run.userId ? { userId: run.userId } : {}),
      },
      select: { trigger: true, delegatedFromRunId: true },
    });
    if (!ancestor) break;
    if (ancestor.trigger === BACKGROUND_HELPER_TRIGGER) {
      waves += 1;
    } else if (ancestor.trigger !== HELPER_RESULT_TRIGGER) {
      break;
    }
    cursor = ancestor.delegatedFromRunId;
  }
  return Math.max(waves, run.trigger === HELPER_RESULT_TRIGGER ? 1 : 0);
}

/**
 * Delegation is allowed in normal conversations and in bounded multi-wave `helper_result`
 * follow-ups (up to `MAX_SUBAGENT_WAVES`), never inside a subagent itself (no nesting).
 */
export function backgroundHelpersAllowed(turn: {
  trigger: string;
  delegationWave?: number;
}): boolean {
  if (turn.trigger === BACKGROUND_HELPER_TRIGGER) return false;
  if (turn.trigger === HELPER_RESULT_TRIGGER) {
    return (turn.delegationWave ?? 1) < MAX_SUBAGENT_WAVES;
  }
  return isConversationalRun(turn.trigger);
}

/** True when a helper run's source card locked it into strict read-only mode. */
export function isReadOnlySubagentBlocks(blocks: readonly MessageBlock[] | undefined): boolean {
  return Boolean(
    blocks?.some((block) => block.kind === "subagent" && block.access === "read_only"),
  );
}

/** A catalog provider id, including the stored Azure alias. Display labels are not ids. */
function isCatalogProviderId(provider: string): boolean {
  const canonical = canonicalPiProviderId(provider);
  return listPiCatalog().some((entry) => entry.provider === canonical);
}

/**
 * Resolve a caller-supplied pair before a helper exists. The model id is the query, and a
 * `provider/id` string matches the catalog. The provider filter is only a catalog id: a display
 * label would match no connection and then be returned unchanged.
 */
async function resolveHelperModelPin(
  ctx: RunContext,
  modelProvider: string,
  modelId: string,
): Promise<{ provider: string; model: string } | { error: string }> {
  const prepared = await fleetPrepareDeps(ctx.deps, {
    userId: ctx.run.userId,
    spaceId: ctx.run.spaceId,
  });
  const deps = { prisma: prepared.prisma, ...prepared.modelChange };
  const scope = { userId: ctx.run.userId, spaceId: ctx.run.spaceId };
  const chosen = await resolveModelChoice(deps, scope, {
    model: modelId,
    ...(isCatalogProviderId(modelProvider) ? { provider: modelProvider } : {}),
  });
  if (!chosen.ok) return { error: chosen.error };
  const validated = await validateBotModelChange(deps, {
    ...scope,
    provider: chosen.provider,
    model: chosen.model,
  });
  if (!validated.ok) return { error: validated.error };
  if (!validated.provider || !validated.model) return { error: PINNED_PROVIDER_NOT_CONNECTED };
  const choice = { provider: validated.provider, modelId: validated.model };
  if (!(await withoutDeclinedModels(ctx.deps, scope, [choice])).length)
    return { error: HELPER_MODEL_DECLINED };
  return { provider: validated.provider, model: validated.model };
}

export async function startBackgroundHelper(
  ctx: RunContext,
  input: {
    name: string;
    task: string;
    instructions: string;
    modelProvider: string;
    modelId: string;
    access?: SubagentAccessMode;
    waitFor?: SubagentWaitMode;
    executionId: string;
    effectKey: string;
  },
) {
  const { deps, run, runId, bot, thread } = ctx;
  const delegationWave = await countDelegationWaves(deps.prisma, {
    trigger: run.trigger,
    delegatedFromRunId: run.delegatedFromRunId,
    botId: bot.id,
    spaceId: run.spaceId,
    userId: run.userId,
  });
  if (!backgroundHelpersAllowed({ trigger: run.trigger, delegationWave })) {
    return {
      error:
        run.trigger === HELPER_RESULT_TRIGGER
          ? subagentWaveLimitNote(MAX_SUBAGENT_WAVES)
          : SUBAGENT_DELEGATION_UNAVAILABLE,
    };
  }
  if (Boolean(input.modelProvider) !== Boolean(input.modelId)) {
    return { error: "model_provider and model_id must both be set" };
  }
  // An inherited parent pin is already stored and is not checked again.
  let modelProvider = input.modelProvider || (run.modelPinned ? run.modelProvider : "");
  let modelId = input.modelId || (run.modelPinned ? run.modelId : "");
  if (input.modelProvider && input.modelId) {
    const resolved = await resolveHelperModelPin(ctx, input.modelProvider, input.modelId);
    if ("error" in resolved) return resolved;
    modelProvider = resolved.provider;
    modelId = resolved.model;
  }
  const access: SubagentAccessMode = input.access === "read_only" ? "read_only" : "full";
  const waitFor: SubagentWaitMode = input.waitFor === "all" ? "all" : "any";
  const clientNonce = `background-helper:${input.effectKey}`;
  const started = {
    ok: true as const,
    subagent_id: input.executionId,
    name: input.name,
    note: startedNote(input.name, waitFor),
  };
  const card: HelperBlock = {
    kind: "subagent",
    agentId: input.executionId,
    name: input.name,
    task: input.task,
    status: "running",
    ...(access === "read_only" ? { access } : {}),
    ...(waitFor === "all" ? { waitFor } : {}),
  };
  const committed = await deps.prisma.$transaction(async (tx) => {
    // Every start goes through this chat, so its lock makes the replay check and the cap exact
    // even when one turn starts several helpers at once.
    if (thread.groupId)
      await tx.$queryRaw`SELECT id FROM chat_groups WHERE id = ${thread.groupId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    // The cap belongs to the bot, including starts in different conversations.
    await tx.$queryRaw`SELECT id FROM bots WHERE id = ${bot.id} FOR UPDATE`;
    if (
      await tx.run.findFirst({ where: { spaceId: run.spaceId, clientNonce }, select: { id: true } })
    )
      return null;
    const running = await tx.run.count({
      where: {
        botId: bot.id,
        trigger: BACKGROUND_HELPER_TRIGGER,
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
    });
    if (running >= MAX_PARALLEL_SUBAGENTS) return "full" as const;
    // Only this turn's live worker may start one, but the card is not part of the turn: a turn
    // ending settles its own helper cards as stopped, while this helper keeps working.
    await assertRunCanWriteHistory(tx, runId, { lease: runLeaseFor(deps, runId) });
    const message = await createThreadMessageInTransaction(tx, {
      threadId: thread.id,
      role: "bot",
      blocks: [card],
      botId: bot.id,
      markUnread: false,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: thread.id,
      botId: bot.id,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [card] },
    });
    // The helper's own thread: no chat list shows it, nothing sent to the bot waits behind the
    // helper, and it goes when the bot is deleted.
    const helperThread = await tx.thread.create({
      data: { spaceId: run.spaceId, userId: run.userId, helperBotId: bot.id },
      select: { id: true },
    });
    const task = await tx.task.create({
      data: {
        spaceId: run.spaceId,
        botId: bot.id,
        threadId: helperThread.id,
        userId: run.userId,
        prompt: helperPrompt({ ...input, access }),
        status: "queued",
      },
    });
    const helperRun = await tx.run.create({
      data: {
        spaceId: run.spaceId,
        botId: bot.id,
        threadId: helperThread.id,
        taskId: task.id,
        userId: run.userId,
        status: "queued",
        trigger: BACKGROUND_HELPER_TRIGGER,
        sourceMessageId: message.id,
        delegatedFromRunId: runId,
        clientNonce,
        ...(modelProvider && modelId ? { modelProvider, modelId, modelPinned: true } : {}),
      },
      select: { id: true },
    });
    // The originating user's files remain available even when the parent never booted
    // its computer. Keep the input on the helper's own history for restart and approval resume.
    const sources = await loadRunSourceAttachmentMessages(tx, {
      threadId: thread.id,
      runId,
      sourceMessageId: run.sourceMessageId,
    });
    const attachments = sources.flatMap((source) =>
      storedMessageBlocks(source).filter(
        (block) => block.kind === "file" || block.kind === "image",
      ),
    );
    if (attachments.length) {
      const inputMsg = await createThreadMessageInTransaction(tx, {
        threadId: helperThread.id,
        role: "user",
        authorUserId: run.userId,
        botId: bot.id,
        runId: helperRun.id,
        blocks: attachments,
        markUnread: false,
      });
      await appendEventInTransaction(tx, {
        spaceId: run.spaceId,
        threadId: helperThread.id,
        botId: bot.id,
        runId: helperRun.id,
        type: "thread.message.created",
        payload: { messageId: inputMsg.id, role: "user", blocks: attachments },
      });
    }
    return { eventSeq: event.seq, helperRunId: helperRun.id };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (committed === "full") {
    return {
      error: backgroundHelperLimitNote(MAX_PARALLEL_SUBAGENTS),
    };
  }
  if (!committed) return started;
  await deps.events.notify(thread.id, committed.eventSeq);
  await wakeRun(deps.jobs, committed.helperRunId);
  return started;
}

/**
 * Settle a finished helper's card and bring its result back to the chat that started it as a
 * new turn. Supports batch fan-in coalescing (`waitFor: "all"`): siblings hold inside the
 * thread-locked transaction until the last active sibling in the wave settles, then wake the
 * parent ONCE with every result combined.
 */
export async function returnHelperOutcome(
  deps: HelperDeps,
  run: {
    id: string;
    spaceId: string;
    botId: string;
    userId: string;
    sourceMessageId?: string | null;
    delegatedFromRunId?: string | null;
  },
  outcome: { status: "completed" | "failed" | "stopped"; text: string },
  options?: { wakeBatchIfLast?: boolean },
) {
  // The card's chat, read first so the lock below can come before any other row.
  const source = run.sourceMessageId
    ? await deps.prisma.message.findUnique({
        where: { id: run.sourceMessageId },
        select: { threadId: true },
      })
    : null;
  const committed = await deps.prisma.$transaction(async (tx) => {
    // Same lock order as clearing chat (and the cloud-agent wake): thread first.
    if (source) await tx.$queryRaw`SELECT id FROM threads WHERE id = ${source.threadId} FOR UPDATE`;
    const claimed = await tx.run.updateMany({
      where: {
        id: run.id,
        trigger: BACKGROUND_HELPER_TRIGGER,
        status: { in: ["completed", "failed", "cancelled"] },
        botOutcomeReturnedAt: null,
      },
      data: { botOutcomeReturnedAt: new Date() },
    });
    if (claimed.count !== 1 || !source || !run.sourceMessageId) return null;
    const card = await tx.message.findFirst({
      where: { id: run.sourceMessageId, threadId: source.threadId },
      select: {
        id: true,
        threadId: true,
        blocks: true,
        thread: {
          select: {
            group: {
              select: {
                archivedAt: true,
                members: { where: { botId: run.botId }, select: { botId: true } },
              },
            },
          },
        },
      },
    });
    const blocks = card ? storedMessageBlocks(card) : [];
    const helper = blocks.find((block): block is HelperBlock => block.kind === "subagent");
    // The chat was cleared since: nothing is left to settle or answer.
    if (!card || !helper) return null;
    if (outcome.status !== "completed") {
      const requests = await tx.message.findMany({
        where: { threadId: card.threadId, runId: run.id, role: "bot" },
        select: { id: true, blocks: true },
      });
      for (const request of requests) {
        const denied = changeMessageBlocks(request, (block) =>
          block.kind === "ask" && isApprovalAskBlock(block) && block.status !== "answered"
            ? { ...block, status: "answered" as const, answer: "deny" }
            : block,
        );
        if (!denied) continue;
        await tx.message.update({
          where: { id: request.id },
          data: { blocks: denied.stored },
        });
        await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: card.threadId,
          botId: run.botId,
          type: "thread.message.updated",
          runId: run.id,
          allowCancelledRun: true,
          payload: { messageId: request.id, role: "bot", blocks: denied.blocks },
        });
      }
    }
    const result =
      outcome.status === "stopped"
        ? STOPPED_HELPER_RESULT
        : helperResultText(outcome.text.trim() || "done.", undefined, RESULT_LIMIT);
    const settled: HelperBlock = {
      ...helper,
      status: outcome.status === "completed" ? "completed" : "failed",
      progress: undefined,
      result,
    };
    const next = changeMessageBlocks(card, (block) => (block === helper ? settled : block));
    if (!next) return null;
    const nextBlocks = next.blocks;
    await tx.message.update({ where: { id: card.id }, data: { blocks: next.stored } });
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: card.threadId,
      botId: run.botId,
      type: "thread.message.updated",
      payload: { messageId: card.id, role: "bot", blocks: nextBlocks },
    });

    if (card.thread?.group && (card.thread.group.archivedAt || !card.thread.group.members.length)) {
      return { threadId: card.threadId, eventSeq: event.seq };
    }

    // Inspect siblings in the same parent wave to support batch fan-in (`waitFor: "all"`)
    // and OpenClaw-style active-sibling awareness in immediate (`waitFor: "any"`) wakes.
    const parentRunId = run.delegatedFromRunId ?? null;
    const waveSiblings =
      parentRunId && typeof tx.run.findMany === "function"
        ? await tx.run.findMany({
            where: {
              botId: run.botId,
              spaceId: run.spaceId,
              delegatedFromRunId: parentRunId,
              trigger: BACKGROUND_HELPER_TRIGGER,
            },
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              status: true,
              sourceMessageId: true,
              sourceMessage: { select: { id: true, blocks: true } },
            },
          })
        : [];

    const activeStatusSet = new Set<string>(ACTIVE_RUN_STATUSES);
    const activeSiblings: { id: string; name: string }[] = [];
    const batchSettledEntries: {
      runId: string;
      id: string;
      name: string;
      status: "completed" | "failed";
      result: string;
    }[] = [];
    let waveHasBatchWait = helper.waitFor === "all";

    for (const sibling of waveSiblings) {
      const siblingBlocks =
        sibling.id === run.id
          ? nextBlocks
          : sibling.sourceMessage
            ? storedMessageBlocks(sibling.sourceMessage)
            : [];
      const siblingCard = siblingBlocks.find(
        (block): block is HelperBlock => block.kind === "subagent",
      );
      if (siblingCard?.waitFor === "all") waveHasBatchWait = true;
      if (sibling.id !== run.id && activeStatusSet.has(sibling.status)) {
        activeSiblings.push({
          id: siblingCard?.agentId ?? sibling.id,
          name: siblingCard?.name ?? "helper",
        });
      } else if (siblingCard) {
        batchSettledEntries.push({
          runId: sibling.id,
          id: siblingCard.agentId,
          name: siblingCard.name,
          status: siblingCard.status === "completed" ? "completed" : "failed",
          result:
            siblingCard.result === STOPPED_HELPER_RESULT
              ? "Cancelled before finishing."
              : siblingCard.result || "done.",
        });
      }
    }

    // Stopped helpers normally only settle their card (e.g. user pressed Stop). When cancelled
    // individually via `manage_subagent(action="cancel")`, wake only if a `waitFor: "all"` batch
    // now has zero active siblings left and at least one non-stopped sibling result waiting.
    if (outcome.status === "stopped") {
      const shouldFlushBatch =
        options?.wakeBatchIfLast === true &&
        waveHasBatchWait &&
        activeSiblings.length === 0 &&
        batchSettledEntries.some((entry) => entry.runId !== run.id);
      if (!shouldFlushBatch) {
        return { threadId: card.threadId, eventSeq: event.seq };
      }
    } else if (helper.waitFor === "all" && activeSiblings.length > 0) {
      // Hold wake until the remaining active siblings in this batch settle.
      return { threadId: card.threadId, eventSeq: event.seq };
    }

    // Like the cloud-agent wake: only for a person still in the space and a bot still active
    // there. In a shared space that bot may be another member's; the turn runs as this person.
    const [member, bot] = await Promise.all([
      tx.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
        select: { id: true },
      }),
      tx.bot.findFirst({
        where: { id: run.botId, spaceId: run.spaceId, archivedAt: null },
        select: { id: true },
      }),
    ]);
    if (!member || !bot) return { threadId: card.threadId, eventSeq: event.seq };

    const useBatchWake =
      waveHasBatchWait &&
      activeSiblings.length === 0 &&
      batchSettledEntries.length > 1 &&
      Boolean(parentRunId);
    const wakeNonce = useBatchWake ? `helper-batch:${parentRunId}` : `helper-result:${run.id}`;
    if (
      useBatchWake &&
      typeof tx.run.findFirst === "function" &&
      (await tx.run.findFirst({
        where: { spaceId: run.spaceId, clientNonce: wakeNonce },
        select: { id: true },
      }))
    ) {
      return { threadId: card.threadId, eventSeq: event.seq };
    }

    const promptText = useBatchWake
      ? batchResultPrompt(batchSettledEntries)
      : resultPrompt(
          helper.name,
          outcome.status === "completed" ? "completed" : "failed",
          result,
          activeSiblings.length > 0 || helper.waitFor === "all"
            ? { subagentId: helper.agentId, activeSiblings }
            : undefined,
        );

    const task = await tx.task.create({
      data: {
        spaceId: run.spaceId,
        botId: run.botId,
        threadId: card.threadId,
        userId: run.userId,
        prompt: promptText,
        status: "queued",
      },
    });
    const wake = await tx.run.create({
      data: {
        spaceId: run.spaceId,
        botId: run.botId,
        threadId: card.threadId,
        taskId: task.id,
        userId: run.userId,
        status: "queued",
        trigger: HELPER_RESULT_TRIGGER,
        delegatedFromRunId: run.id,
        clientNonce: wakeNonce,
      },
      select: { id: true },
    });
    const attachmentRunIds = useBatchWake
      ? batchSettledEntries.map((entry) => entry.runId)
      : [run.id];
    const replies = await tx.message.findMany({
      where: {
        runId: attachmentRunIds.length === 1 ? attachmentRunIds[0] : { in: attachmentRunIds },
        role: "bot",
      },
      orderBy: { seq: "asc" },
      select: { id: true, blocks: true },
    });
    const attachments = replies.flatMap((reply) =>
      storedMessageBlocks(reply).filter((block) => block.kind === "file" || block.kind === "image"),
    );
    let eventSeq = event.seq;
    if (attachments.length) {
      const attached = await createThreadMessageInTransaction(tx, {
        threadId: card.threadId,
        botId: run.botId,
        role: "bot",
        runId: wake.id,
        blocks: attachments,
      });
      eventSeq = (
        await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: card.threadId,
          botId: run.botId,
          runId: wake.id,
          type: "thread.message.created",
          payload: { messageId: attached.id, role: "bot", blocks: attachments },
        })
      ).seq;
    }
    return { threadId: card.threadId, eventSeq, wakeRunId: wake.id };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (!committed) return;
  await deps.events.notify(committed.threadId, committed.eventSeq);
  if (committed.wakeRunId && deps.jobs) await wakeRun(deps.jobs, committed.wakeRunId);
}
