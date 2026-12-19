import { AGENT_IMPORT_ASK_ACTION_ID, FIRST_BOT_SPAWN_KEY } from "@designpod/contracts";
import { displayName, redactSecrets, TAKEOVER_COMPUTER_PENDING_STATE } from "@designpod/core";
import { storedMessageBlocks } from "@designpod/db";
import { MAX_APPROVAL_DETAIL_LENGTH, truncate } from "../../approvals/approval-ask.js";
import { scheduleComputerSleep } from "../../computers/computer-idle.js";
import { holdComputerExecutionLeaseForTakeover } from "../../computers/computer-lifecycle.js";
import { reportBotMessageWait } from "../../messaging/bot-messages.js";
import { scheduleRunSecretsExpiry } from "../../secrets/run-secrets-expiry.js";
import type { RunContext } from "../assembly/run-context.js";
import { persistTurnCheckpoint } from "../assembly/run-context.js";
import { publishMessage } from "../assembly/run-messages.js";
import { enqueueSteeringContinuation, renewRunLease } from "../lifecycle/run-lifecycle.js";
import { notifyRun } from "../lifecycle/run-notifications.js";
import {
  canPublishDurableNarration,
  publishInterimMessage,
  publishMidTurnNarration,
  publishNarrationBeforeAsk,
} from "../lifecycle/run-progress.js";
import { clampUserProgressMessage } from "../lifecycle/user-progress.js";
import { wakeRun } from "../wakeups/wake-run.js";
import type { RuntimeEvent } from "./run-turn.js";

export async function pauseForAnswer(ctx: RunContext, event: RuntimeEvent<"ask">) {
  const { deps, run, runId, bot, thread, workerId, fence } = ctx;
  if (!(await renewRunLease(deps, runId, workerId, fence))) return;
  await publishNarrationBeforeAsk(ctx);
  const safeText = redactSecrets(event.text, ctx.secrets);
  // The bot's own words under its question, capped like an approval card's detail.
  const safeDetail = event.detail
    ? truncate(redactSecrets(event.detail, ctx.secrets), MAX_APPROVAL_DETAIL_LENGTH)
    : event.detail;
  const safeActions = event.actions?.map((action) => ({
    id: action.id,
    label: truncate(redactSecrets(action.label, ctx.secrets), 80),
    ...(action.description
      ? { description: truncate(redactSecrets(action.description, ctx.secrets), 200) }
      : {}),
    ...(action.imageUrl ? { imageUrl: action.imageUrl } : {}),
    ...(action.canvasCardId ? { canvasCardId: action.canvasCardId } : {}),
    ...(action.colors?.length ? { colors: action.colors } : {}),
  }));
  const safeAssetPicker = event.assetPicker?.enabled
    ? {
        ...event.assetPicker,
        ...(event.assetPicker.label
          ? { label: truncate(redactSecrets(event.assetPicker.label, ctx.secrets), 120) }
          : {}),
      }
    : undefined;
  const safeOutline = event.outline?.length
    ? event.outline.map((item) => ({
        id: item.id,
        title: truncate(redactSecrets(item.title, ctx.secrets), 160),
        ...(item.note ? { note: truncate(redactSecrets(item.note, ctx.secrets), 240) } : {}),
        ...(item.enabled === false ? { enabled: false } : {}),
      }))
    : undefined;
  await ctx.computer.checkpoint.flush();
  await persistTurnCheckpoint(ctx, event.executionId);
  await ctx.settleRunningHelpers();
  const paused = await deps.events.pauseRunForInput({
    spaceId: run.spaceId,
    threadId: run.threadId,
    botId: run.botId,
    runId,
    attemptId: ctx.attempt.id,
    leaseOwner: workerId,
    leaseFence: fence,
    onPaused: scheduleRunSecretsExpiry(deps.jobs, runId),
    blocks: [
      {
        kind: "ask",
        text: safeText,
        detail: safeDetail,
        // A runtime ask's detail is prose the bot wrote, never tool arguments.
        ...(safeDetail ? { detailFormat: "text" as const } : {}),
        status: "pending",
        actions: (await isFirstBotOpening(ctx))
          ? [...(safeActions ?? []), IMPORT_ACTION]
          : safeActions,
        ...(event.allowMultiple ? { allowMultiple: true } : {}),
        ...(event.allowCustomInput ? { allowCustomInput: true } : {}),
        ...(safeAssetPicker ? { assetPicker: safeAssetPicker } : {}),
        ...(safeOutline ? { outline: safeOutline } : {}),
      },
    ],
    // Keep unredacted labels on the run for resume; message blocks stay redacted.
    offeredActions: event.actions?.map(({ id, label }) => ({ id, label })),
  });
  if (!paused) return;
  await enqueueSteeringContinuation(deps, paused.continuationRunId);
  await reportBotMessageWait(deps, run, bot, safeText, ctx.attempt.id);
  await notifyRun(deps, run, {
    kind: "help",
    title: `${displayName(bot.name, "Bot")} needs an answer`,
    body: safeText,
    botId: bot.id,
    threadId: thread.id,
  });
}

const IMPORT_ACTION = { id: AGENT_IMPORT_ASK_ACTION_ID, label: "Move from another assistant" };

/** The first question the bot a new account starts with asks, as it introduces itself. */
async function isFirstBotOpening({ deps, run, bot }: RunContext): Promise<boolean> {
  if (run.trigger !== "created" || bot.spawnKey !== FIRST_BOT_SPAWN_KEY) return false;
  // A new bot's chat holds only its introduction so far, so the whole thread is a short read.
  const messages = await deps.prisma.message.findMany({
    where: { threadId: run.threadId },
    select: { id: true, role: true, blocks: true },
  });
  return !messages.some(
    (message) =>
      message.role === "user" || storedMessageBlocks(message).some((block) => block.kind === "ask"),
  );
}

export async function pauseForTakeover(ctx: RunContext, event: RuntimeEvent<"takeover">) {
  const { deps, run, runId, bot, thread, workerId, fence } = ctx;
  const { reply } = ctx.state;
  if (!(await renewRunLease(deps, runId, workerId, fence))) return;
  // The user takes over the computer's screen, so it must be up before the run waits.
  await ctx.computer.get("takeover");
  const safeReason = redactSecrets(event.reason, ctx.secrets);
  // Publish pending narration as tagged mid-turn progress so reconciliation
  // does not treat pre-takeover text as the delegated final result.
  await publishMidTurnNarration(ctx);
  if (reply.assembled.trim()) {
    const narration = clampUserProgressMessage(redactSecrets(reply.assembled, ctx.secrets));
    if (narration && canPublishDurableNarration(ctx)) {
      await publishInterimMessage(ctx, narration);
    } else if (narration) {
      reply.discardedMidTurnNarration = true;
      reply.lastDiscardedMidTurnNarration = narration;
    }
    reply.assembled = "";
    reply.hasStreamedText = false;
    reply.pendingProgress = "";
  }
  // Give the user a full idle period to answer before the computer may suspend.
  scheduleComputerSleep(deps.jobs, ctx.computer.stored.id);
  await publishMessage(
    deps,
    run,
    "bot",
    [{ kind: "computer", state: TAKEOVER_COMPUTER_PENDING_STATE, text: safeReason }],
    true,
  );
  await ctx.computer.checkpoint.flush();
  if (!(await holdComputerExecutionLeaseForTakeover(deps.prisma, ctx.computer.lease))) {
    throw new Error("Computer lease expired before takeover");
  }
  await persistTurnCheckpoint(ctx, event.executionId);
  await ctx.settleRunningHelpers();
  const paused = await deps.events.pauseRunForTakeover({
    spaceId: run.spaceId,
    threadId: run.threadId,
    botId: run.botId,
    runId,
    attemptId: ctx.attempt.id,
    leaseOwner: workerId,
    leaseFence: fence,
    reason: safeReason,
  });
  if (!paused) return;
  if (typeof paused === "object") {
    await wakeRun(deps.jobs, paused.continuationRunId);
    return;
  }
  ctx.state.lease.retainComputer = true;
  await notifyRun(deps, run, {
    kind: "takeover",
    title: `${displayName(bot.name, "Bot")} needs you on the screen`,
    body: safeReason,
    botId: bot.id,
    threadId: thread.id,
  });
}
