/**
 * Subagent Lifecycle Control (inspired by OpenClaw `subagents-tool` + Codex `multi_agents_v2`).
 *
 * Gives the parent agent four clean post-spawn controls over subagents in the active thread:
 * - `list`: inspect active and recent subagents (`subagent_id`, status, access mode, task, preview)
 * - `steer`: inject a live mid-run directive into an active subagent via DesignPod's steering queue
 * - `followup`: wake a finished/failed/cancelled subagent on its EXISTING helper thread, preserving
 *   100% of its prior conversation and tool context (Codex `followup_task` pattern)
 * - `cancel`: terminate one specific active subagent cleanly and settle its card/batch
 */

import {
  ACTIVE_RUN_STATUSES,
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
  MAX_SUBAGENT_WAVES,
  STOPPED_HELPER_RESULT,
} from "@designpod/core";
import {
  appendEventInTransaction,
  assertRunCanWriteHistory,
  cancelRunsInTransaction,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@designpod/db";
import type { RunContext } from "../runs/assembly/run-context.js";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { MAX_PARALLEL_SUBAGENTS } from "../runtime/pi/tools/pi-runtime-subagent.js";
import type { HelperBlock, SubagentWaitMode } from "./background-helpers.js";
import {
  backgroundHelpersAllowed,
  countDelegationWaves,
  returnHelperOutcome,
} from "./background-helpers.js";
import {
  backgroundHelperLimitNote,
  followupPrompt,
  SUBAGENT_DELEGATION_UNAVAILABLE,
  startedNote,
  steerPrompt,
  subagentWaveLimitNote,
} from "./background-helpers.prompt.js";

export type ManageSubagentAction = "list" | "steer" | "followup" | "cancel";

export interface ManageSubagentInput {
  action: ManageSubagentAction;
  target?: string;
  message?: string;
  waitFor?: SubagentWaitMode;
  effectKey: string;
}

interface SubagentRecord {
  runId: string;
  taskId: string;
  helperThreadId: string;
  spaceId: string;
  botId: string;
  userId: string;
  status: string;
  sourceMessageId: string;
  delegatedFromRunId: string | null;
  modelProvider: string | null;
  modelId: string | null;
  modelPinned: boolean;
  card: HelperBlock;
}

const ACTIVE_STATUS_SET = new Set<string>(ACTIVE_RUN_STATUSES);
const MAX_LIST_ENTRIES = 16;
const RESULT_PREVIEW_LIMIT = 240;

async function loadThreadSubagents(ctx: RunContext): Promise<SubagentRecord[]> {
  const rows = await ctx.deps.prisma.run.findMany({
    where: {
      spaceId: ctx.run.spaceId,
      botId: ctx.bot.id,
      trigger: BACKGROUND_HELPER_TRIGGER,
      sourceMessage: { threadId: ctx.thread.id },
    },
    orderBy: { createdAt: "desc" },
    take: 40,
    select: {
      id: true,
      taskId: true,
      threadId: true,
      spaceId: true,
      botId: true,
      userId: true,
      status: true,
      sourceMessageId: true,
      delegatedFromRunId: true,
      modelProvider: true,
      modelId: true,
      modelPinned: true,
      sourceMessage: { select: { id: true, blocks: true } },
    },
  });
  // Group by sourceMessageId so followed-up subagents appear once with their latest run state.
  const seen = new Set<string>();
  const records: SubagentRecord[] = [];
  for (const row of rows) {
    if (!row.sourceMessageId || seen.has(row.sourceMessageId) || !row.sourceMessage) continue;
    const card = storedMessageBlocks(row.sourceMessage).find(
      (block): block is HelperBlock => block.kind === "subagent",
    );
    if (!card) continue;
    seen.add(row.sourceMessageId);
    records.push({
      runId: row.id,
      taskId: row.taskId,
      helperThreadId: row.threadId,
      spaceId: row.spaceId,
      botId: row.botId,
      userId: row.userId,
      status: row.status,
      sourceMessageId: row.sourceMessageId,
      delegatedFromRunId: row.delegatedFromRunId,
      modelProvider: row.modelProvider,
      modelId: row.modelId,
      modelPinned: row.modelPinned,
      card,
    });
    if (records.length >= MAX_LIST_ENTRIES) break;
  }
  return records;
}

function resolveTarget(records: readonly SubagentRecord[], target: string): SubagentRecord | null {
  const needle = target.trim();
  if (!needle) return null;
  const byId = records.find((rec) => rec.card.agentId === needle || rec.runId === needle);
  if (byId) return byId;
  const lower = needle.toLowerCase();
  // Prefer an active run when multiple cards share the same display name.
  return (
    records.find(
      (rec) => rec.card.name.toLowerCase() === lower && ACTIVE_STATUS_SET.has(rec.status),
    ) ??
    records.find((rec) => rec.card.name.toLowerCase() === lower) ??
    null
  );
}

function previewResult(card: HelperBlock): string | undefined {
  if (!card.result) return undefined;
  if (card.result === STOPPED_HELPER_RESULT) return "cancelled";
  const compact = card.result.replace(/\s+/g, " ").trim();
  return compact.length > RESULT_PREVIEW_LIMIT
    ? `${compact.slice(0, RESULT_PREVIEW_LIMIT - 1)}…`
    : compact;
}

export async function manageSubagent(ctx: RunContext, input: ManageSubagentInput) {
  if (ctx.run.trigger === BACKGROUND_HELPER_TRIGGER) {
    return { error: SUBAGENT_DELEGATION_UNAVAILABLE };
  }

  const records = await loadThreadSubagents(ctx);

  if (input.action === "list") {
    const activeCount = records.filter((rec) => ACTIVE_STATUS_SET.has(rec.status)).length;
    return {
      ok: true as const,
      action: "list" as const,
      max_parallel: MAX_PARALLEL_SUBAGENTS,
      active_count: activeCount,
      subagents: records.map((rec) => ({
        subagent_id: rec.card.agentId,
        name: rec.card.name,
        status: rec.status,
        access: rec.card.access ?? "full",
        wait_for: rec.card.waitFor ?? "any",
        task: rec.card.task,
        ...(previewResult(rec.card) ? { result_preview: previewResult(rec.card) } : {}),
      })),
    };
  }

  const targetName = (input.target ?? "").trim();
  if (!targetName) {
    return { error: `target (subagent_id or name) is required for action="${input.action}"` };
  }
  const matched = resolveTarget(records, targetName);
  if (!matched) {
    return {
      error: `No subagent matching "${targetName}" was found in this conversation. Call manage_subagent(action="list") to see valid targets.`,
    };
  }

  if (input.action === "steer") {
    const directive = (input.message ?? "").trim();
    if (!directive) {
      return { error: 'message is required for action="steer"' };
    }
    if (!ACTIVE_STATUS_SET.has(matched.status)) {
      return {
        error: `Subagent "${matched.card.name}" (${matched.card.agentId}) is already ${matched.status}. Use action="followup" to continue it with its existing context.`,
      };
    }
    const steered = await ctx.deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${matched.helperThreadId} FOR UPDATE`;
      const current = await tx.run.findFirst({
        where: { id: matched.runId, botId: ctx.bot.id, spaceId: ctx.run.spaceId },
        select: { id: true, status: true },
      });
      if (!current || !ACTIVE_STATUS_SET.has(current.status)) {
        return { settled: current?.status ?? "finished" } as const;
      }
      const blocks = [{ kind: "text" as const, text: steerPrompt(directive) }];
      const msg = await createThreadMessageInTransaction(tx, {
        threadId: matched.helperThreadId,
        role: "user",
        authorUserId: ctx.run.userId,
        botId: ctx.bot.id,
        runId: matched.runId,
        blocks,
        markUnread: false,
      });
      await tx.steeringMessage.create({
        data: {
          messageId: msg.id,
          botId: ctx.bot.id,
          userId: ctx.run.userId,
          runId: matched.runId,
          claimedAt: null,
        },
      });
      const event = await appendEventInTransaction(tx, {
        spaceId: ctx.run.spaceId,
        threadId: matched.helperThreadId,
        botId: ctx.bot.id,
        runId: matched.runId,
        type: "thread.message.created",
        payload: { messageId: msg.id, role: "user", blocks },
      });
      return { eventSeq: event.seq } as const;
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
    if ("settled" in steered) {
      return {
        error: `Subagent "${matched.card.name}" (${matched.card.agentId}) finished (${steered.settled}) before the steer arrived. Use action="followup" to continue it.`,
      };
    }
    await ctx.deps.events.notify(matched.helperThreadId, steered.eventSeq);
    return {
      ok: true as const,
      action: "steer" as const,
      subagent_id: matched.card.agentId,
      name: matched.card.name,
      note: `Queued mid-run update for "${matched.card.name}". It will read this before its next step.`,
    };
  }

  if (input.action === "followup") {
    const message = (input.message ?? "").trim();
    if (!message) {
      return { error: 'message is required for action="followup"' };
    }
    if (ACTIVE_STATUS_SET.has(matched.status)) {
      return {
        error: `Subagent "${matched.card.name}" (${matched.card.agentId}) is still running. Use action="steer" to send a mid-run update, or wait for it to finish.`,
      };
    }
    const delegationWave = await countDelegationWaves(ctx.deps.prisma, {
      trigger: ctx.run.trigger,
      delegatedFromRunId: ctx.run.delegatedFromRunId,
      botId: ctx.bot.id,
      spaceId: ctx.run.spaceId,
      userId: ctx.run.userId,
    });
    if (!backgroundHelpersAllowed({ trigger: ctx.run.trigger, delegationWave })) {
      return {
        error:
          ctx.run.trigger === HELPER_RESULT_TRIGGER
            ? subagentWaveLimitNote(MAX_SUBAGENT_WAVES)
            : SUBAGENT_DELEGATION_UNAVAILABLE,
      };
    }
    const nextWaitFor: SubagentWaitMode = input.waitFor ?? matched.card.waitFor ?? "any";
    const clientNonce = `background-helper-followup:${input.effectKey}`;
    const started = {
      ok: true as const,
      action: "followup" as const,
      subagent_id: matched.card.agentId,
      name: matched.card.name,
      note: startedNote(matched.card.name, nextWaitFor),
    };
    const committed = await ctx.deps.prisma.$transaction(async (tx) => {
      if (ctx.thread.groupId) {
        await tx.$queryRaw`SELECT id FROM chat_groups WHERE id = ${ctx.thread.groupId} FOR NO KEY UPDATE`;
      }
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${ctx.thread.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${ctx.bot.id} FOR UPDATE`;
      if (
        await tx.run.findFirst({
          where: { spaceId: ctx.run.spaceId, clientNonce },
          select: { id: true },
        })
      ) {
        return null;
      }
      const running = await tx.run.count({
        where: {
          botId: ctx.bot.id,
          trigger: BACKGROUND_HELPER_TRIGGER,
          status: { in: [...ACTIVE_RUN_STATUSES] },
        },
      });
      if (running >= MAX_PARALLEL_SUBAGENTS) return "full" as const;
      await assertRunCanWriteHistory(tx, ctx.runId, { lease: runLeaseFor(ctx.deps, ctx.runId) });

      // Update the existing card in the parent thread back to running so the UI tracks the resume.
      const cardRow = await tx.message.findFirst({
        where: { id: matched.sourceMessageId, threadId: ctx.thread.id },
        select: { id: true, blocks: true },
      });
      if (!cardRow) return "missing_card" as const;
      const updated = changeMessageBlocks(cardRow, (block) =>
        block.kind === "subagent" && block.agentId === matched.card.agentId
          ? {
              ...block,
              status: "running" as const,
              progress: undefined,
              ...(nextWaitFor === "all" ? { waitFor: "all" as const } : { waitFor: undefined }),
            }
          : block,
      );
      if (!updated) return "missing_card" as const;
      await tx.message.update({ where: { id: cardRow.id }, data: { blocks: updated.stored } });
      const cardEvent = await appendEventInTransaction(tx, {
        spaceId: ctx.run.spaceId,
        threadId: ctx.thread.id,
        botId: ctx.bot.id,
        type: "thread.message.updated",
        payload: { messageId: cardRow.id, role: "bot", blocks: updated.blocks },
      });

      const prompt = followupPrompt(message);
      const task = await tx.task.create({
        data: {
          spaceId: ctx.run.spaceId,
          botId: ctx.bot.id,
          threadId: matched.helperThreadId,
          userId: ctx.run.userId,
          prompt,
          status: "queued",
        },
      });
      const helperRun = await tx.run.create({
        data: {
          spaceId: ctx.run.spaceId,
          botId: ctx.bot.id,
          threadId: matched.helperThreadId,
          taskId: task.id,
          userId: ctx.run.userId,
          status: "queued",
          trigger: BACKGROUND_HELPER_TRIGGER,
          sourceMessageId: cardRow.id,
          delegatedFromRunId: ctx.runId,
          clientNonce,
          ...(matched.modelPinned && matched.modelProvider && matched.modelId
            ? {
                modelProvider: matched.modelProvider,
                modelId: matched.modelId,
                modelPinned: true,
              }
            : {}),
        },
        select: { id: true },
      });
      return { eventSeq: cardEvent.seq, helperRunId: helperRun.id };
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
    if (committed === "full") {
      return { error: backgroundHelperLimitNote(MAX_PARALLEL_SUBAGENTS) };
    }
    if (committed === "missing_card") {
      return { error: `Subagent "${matched.card.name}" card is no longer present in this chat.` };
    }
    if (!committed) return started;
    await ctx.deps.events.notify(ctx.thread.id, committed.eventSeq);
    await wakeRun(ctx.deps.jobs, committed.helperRunId);
    return started;
  }

  // action === "cancel"
  if (!ACTIVE_STATUS_SET.has(matched.status)) {
    return {
      ok: true as const,
      action: "cancel" as const,
      subagent_id: matched.card.agentId,
      name: matched.card.name,
      already_finished: true,
      status: matched.status,
    };
  }
  const cancelledRuns = await ctx.deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${ctx.thread.id} FOR UPDATE`;
    return cancelRunsInTransaction(
      tx,
      [
        {
          id: matched.runId,
          taskId: matched.taskId,
          userId: matched.userId,
          spaceId: matched.spaceId,
        },
      ],
      new Date(),
    );
  }, THREAD_LOCK_TRANSACTION_OPTIONS);

  if (cancelledRuns.length === 0) {
    return {
      ok: true as const,
      action: "cancel" as const,
      subagent_id: matched.card.agentId,
      name: matched.card.name,
      already_finished: true,
    };
  }

  await returnHelperOutcome(
    ctx.deps,
    {
      id: matched.runId,
      spaceId: matched.spaceId,
      botId: matched.botId,
      userId: matched.userId,
      sourceMessageId: matched.sourceMessageId,
      delegatedFromRunId: matched.delegatedFromRunId,
    },
    { status: "stopped", text: "" },
    { wakeBatchIfLast: true },
  );

  return {
    ok: true as const,
    action: "cancel" as const,
    subagent_id: matched.card.agentId,
    name: matched.card.name,
    status: "cancelled" as const,
  };
}
