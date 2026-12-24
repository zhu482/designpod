import type { Actor, MessageBlock } from "@designpod/contracts";
import { ACTIVE_RUN_STATUSES, BACKGROUND_HELPER_TRIGGER, ClientError } from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import { storedMessageBlocks } from "@designpod/db";
import type { ThreadTarget } from "./thread-target.js";

type SubagentBlock = Extract<MessageBlock, { kind: "subagent" }>;
type StepsBlock = Extract<MessageBlock, { kind: "steps" }>;

const ACTIVE_SET = new Set<string>(ACTIVE_RUN_STATUSES);

function resolveStepStatus(
  step: StepsBlock["steps"][number],
  isLastStepOfActiveRun: boolean,
): "running" | "succeeded" | "failed" | "stopped" {
  if (isLastStepOfActiveRun) return "running";
  const failed = step.outcomes?.failed ?? 0;
  const stopped = step.outcomes?.stopped ?? 0;
  const succeeded = step.outcomes?.succeeded ?? 0;
  if (failed > 0) return "failed";
  if (stopped > 0 && succeeded === 0) return "stopped";
  return "succeeded";
}

export async function loadThreadSubagentDetail(
  prisma: PrismaClient,
  actor: Actor,
  target: ThreadTarget,
  messageId: string,
) {
  const parentMsg = await prisma.message.findFirst({
    where: { id: messageId, threadId: target.threadId },
    select: { id: true, blocks: true, createdAt: true },
  });
  if (!parentMsg) {
    throw new ClientError("NOT_FOUND", "Subagent card not found.");
  }
  const card = storedMessageBlocks(parentMsg).find(
    (block): block is SubagentBlock => block.kind === "subagent",
  );
  if (!card) {
    throw new ClientError("NOT_FOUND", "Message is not a subagent card.");
  }

  const helperRuns = await prisma.run.findMany({
    where: {
      spaceId: actor.spaceId,
      trigger: BACKGROUND_HELPER_TRIGGER,
      sourceMessageId: messageId,
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      threadId: true,
      status: true,
      startedAt: true,
      completedAt: true,
      error: true,
    },
  });

  const helperThreadIds = Array.from(new Set(helperRuns.map((run) => run.threadId)));
  const helperMessages =
    helperThreadIds.length > 0
      ? await prisma.message.findMany({
          where: { threadId: { in: helperThreadIds } },
          orderBy: [{ seq: "asc" }, { createdAt: "asc" }],
          select: { id: true, runId: true, role: true, blocks: true, createdAt: true },
        })
      : [];

  const runs = helperRuns.map((run) => {
    const runMessages = helperMessages.filter((msg) => msg.runId === run.id);
    const isActive = ACTIVE_SET.has(run.status);
    const rawSteps: StepsBlock["steps"][number][] = [];
    const replyParts: string[] = [];
    const steerMessages: { id: string; text: string; createdAt: string }[] = [];

    for (const msg of runMessages) {
      const blocks = storedMessageBlocks(msg);
      if (msg.role === "user") {
        const text = blocks
          .filter((b): b is Extract<MessageBlock, { kind: "text" }> => b.kind === "text")
          .map((b) => b.text.trim())
          .filter(Boolean)
          .join("\n");
        if (text) {
          steerMessages.push({
            id: msg.id,
            text: text.replace(/^Mid-run update from the parent bot[^:\n]*:\s*/i, ""),
            createdAt: msg.createdAt.toISOString(),
          });
        }
        continue;
      }
      for (const block of blocks) {
        if (block.kind === "steps") {
          rawSteps.push(...block.steps);
        } else if (block.kind === "text" && block.text.trim()) {
          replyParts.push(block.text.trim());
        }
      }
    }

    const steps = rawSteps.map((step, index) => ({
      id: `${run.id}:step:${index}`,
      label: step.label,
      ...(step.category ? { category: step.category } : {}),
      ...(step.source ? { source: step.source } : {}),
      ...(step.note ? { note: step.note } : {}),
      status: resolveStepStatus(step, isActive && index === rawSteps.length - 1),
    }));

    return {
      runId: run.id,
      status: run.status,
      startedAt: run.startedAt ? run.startedAt.toISOString() : null,
      completedAt: run.completedAt ? run.completedAt.toISOString() : null,
      steps,
      steerMessages,
      ...(replyParts.length > 0 ? { replyText: replyParts.join("\n\n") } : {}),
      ...(run.error ? { error: run.error } : {}),
    };
  });

  return {
    messageId: parentMsg.id,
    agentId: card.agentId,
    name: card.name,
    task: card.task,
    status: card.status,
    access: card.access ?? "full",
    waitFor: card.waitFor ?? "any",
    ...(card.result ? { result: card.result } : {}),
    createdAt: parentMsg.createdAt.toISOString(),
    runs,
  };
}
