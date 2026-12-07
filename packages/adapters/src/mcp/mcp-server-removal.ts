import type { MessageBlock } from "@opendesignbot/contracts";
import type { Prisma } from "@opendesignbot/db";
import {
  appendEventInTransaction,
  changeMessageBlocks,
  organizationItemIn,
  runAsSystemInTransaction,
} from "@opendesignbot/db";

type OwnerScope = { spaceId: string; userId: string };
type ApprovalBlock = Extract<MessageBlock, { kind: "mcp_approval" }>;

function isApproval(block: MessageBlock, serverId: string): block is ApprovalBlock {
  return block.kind === "mcp_approval" && block.serverId === serverId;
}

/** Closes every approval card for the server, including cards that were never assigned. */
export async function dismissMcpServerApprovals(
  tx: Prisma.TransactionClient,
  scope: OwnerScope,
  serverId: string,
  organizationId?: string,
): Promise<Array<{ threadId: string; seq: number }>> {
  const messages = await tx.message.findMany({
    where: {
      thread: organizationId ? { space: { organizationId } } : { spaceId: scope.spaceId },
      blocks: { array_contains: [{ kind: "mcp_approval", serverId }] },
    },
    select: {
      id: true,
      botId: true,
      blocks: true,
      threadId: true,
      thread: { select: { botId: true, spaceId: true } },
    },
  });
  const seqs: Array<{ threadId: string; seq: number }> = [];
  for (const message of messages) {
    const next = changeMessageBlocks(message, (block) =>
      isApproval(block, serverId) && block.status !== "dismissed"
        ? { ...block, status: "dismissed" as const }
        : block,
    );
    if (!next) continue;
    await tx.message.update({ where: { id: message.id }, data: { blocks: next.stored } });
    const eventBotId = message.botId ?? message.thread?.botId;
    if (!eventBotId) continue;
    const event = await appendEventInTransaction(tx, {
      spaceId: message.thread?.spaceId ?? scope.spaceId,
      threadId: message.threadId,
      botId: eventBotId,
      type: "thread.message.updated",
      payload: { messageId: message.id, role: "bot", blocks: next.blocks },
    });
    seqs.push({ threadId: message.threadId, seq: event.seq });
  }
  return seqs;
}

/** Deletes a server with its credential and closes its cards. Assignments cascade.
 * Returns the thread events to notify once the transaction commits. */
export async function removeMcpServerInTransaction(
  tx: Prisma.TransactionClient,
  scope: OwnerScope,
  server: { id: string; secretId: string | null; organizationId?: string | null },
  removedSecrets?: Array<{ id: string; ciphertext: string }>,
): Promise<Array<{ threadId: string; seq: number }>> {
  const organizationId = server.organizationId;
  const seqs = organizationId
    ? await runAsSystemInTransaction(tx, "dismiss cards for a removed organization connector", () =>
        dismissMcpServerApprovals(tx, scope, server.id, organizationId),
      )
    : await dismissMcpServerApprovals(tx, scope, server.id);
  await tx.mcpServer.delete({ where: { id: server.id } });
  // The credential may sit in the server's home space, not the one removing it.
  if (server.secretId) {
    const secretWhere = {
      id: server.secretId,
      OR: [{ userId: scope.userId }, organizationItemIn(scope)],
    };
    if (removedSecrets) {
      const secretRow = await tx.secret.findFirst({
        where: secretWhere,
        select: { id: true, ciphertext: true },
      });
      if (secretRow) removedSecrets.push(secretRow);
    }
    await tx.secret.deleteMany({ where: secretWhere });
  }
  return seqs;
}
