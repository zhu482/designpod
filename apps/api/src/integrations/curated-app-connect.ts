import type { CompanionSkillSpec } from "@loom/engine/app-cli-manager";
import { isAppCliId, LoomAppCliManager } from "@loom/engine/app-cli-manager";
import type { JobPublisher } from "@opendesignbot/adapter-kit";
import { wakeRun } from "@opendesignbot/adapters";
import type { Actor } from "@opendesignbot/contracts";
import {
  APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX,
  CURATED_CLI_CONNECTOR_ID,
  CURATED_MCP_CONNECTOR_ID,
  connectedAppBlock,
  findCuratedApp,
  normalizeCuratedEndpoint,
} from "@opendesignbot/core";
import type { PrismaClient, ThreadEvents } from "@opendesignbot/db";
import {
  appendEventInTransaction,
  availableInSpace,
  changeMessageBlocks,
  IsolationError,
  isUniqueViolation,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@opendesignbot/db";
import { bestEffort } from "@opendesignbot/logging";
import { requireBotThread } from "../bots/bot-thread.js";
import { appConnectedPrompt } from "../bots/hidden-turns.prompt.js";
import { resolveThreadTarget } from "../threads/thread-target.js";
import { queueConnectionFollowUp } from "./connection-follow-up.js";

/**
 * Resolves open `app_connect` cards in a bot or group thread, queues a hidden follow-up turn
 * when the card came from a live run, emits realtime updates, and wakes the run.
 */
export async function resolveAndNotifyAppConnectCards(
  deps: {
    prisma: PrismaClient;
    events: ThreadEvents;
    jobs: Pick<JobPublisher, "enqueue">;
    defaultConnectorId: string;
  },
  actor: Actor,
  input: {
    botId: string;
    connectorId: string;
    providerSlug: string;
    displayName: string;
    threadId?: string;
    messageId?: string;
    organizationConnectionId?: string;
  },
): Promise<void> {
  const { bot, thread: ownThread } = await requireBotThread(deps, actor, input.botId);
  let thread = ownThread;
  let chatBotIds = [bot.id];
  if (input.threadId && input.threadId !== ownThread.id) {
    const candidate = await deps.prisma.thread.findFirst({
      where: { id: input.threadId, spaceId: actor.spaceId },
    });
    if (!candidate?.groupId) throw new IsolationError();
    const target = await resolveThreadTarget(deps.prisma, actor, { groupId: candidate.groupId });
    if (target.kind !== "group" || !target.memberBotIds.includes(input.botId)) {
      throw new IsolationError();
    }
    thread = { ...ownThread, id: target.threadId };
    chatBotIds = target.memberBotIds;
  }

  const committed = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    const select = { id: true, seq: true, blocks: true, botId: true, runId: true } as const;
    const first = await tx.message.findMany({
      where: { threadId: thread.id },
      select,
      orderBy: { seq: "asc" },
      take: 100,
    });
    const latest = await tx.message.findMany({
      where: { threadId: thread.id },
      select,
      orderBy: { seq: "desc" },
      take: 200,
    });
    const own = input.messageId
      ? await tx.message.findMany({ where: { id: input.messageId, threadId: thread.id }, select })
      : [];
    const messages = [
      ...new Map([...own, ...latest, ...first].map((m) => [m.id, m])).values(),
    ].sort((a, b) => b.seq - a.seq);

    const chatBots = new Set(chatBotIds);
    const runIds = messages.flatMap((message) =>
      message.botId && chatBots.has(message.botId) && message.runId ? [message.runId] : [],
    );
    const ownedRuns = runIds.length
      ? await tx.run.findMany({
          where: {
            id: { in: runIds },
            spaceId: actor.spaceId,
            userId: actor.userId,
            botId: { in: chatBotIds },
            bot: { archivedAt: null },
            threadId: thread.id,
          },
          select: {
            id: true,
            botId: true,
            status: true,
            trigger: true,
            sourceMessage: { select: { id: true, role: true, authorUserId: true, threadId: true } },
          },
        })
      : [];
    const runs = new Map(ownedRuns.map((run) => [run.id, run]));

    const changes = messages.flatMap((message) => {
      const requestingBotId = message.botId ?? bot.id;
      if (!chatBots.has(requestingBotId)) return [];
      const origin = message.runId ? runs.get(message.runId) : undefined;
      if (message.runId && origin?.botId !== requestingBotId) return [];
      const next = changeMessageBlocks(message, (block) => {
        if (
          block.kind === "app_connect" &&
          block.organizationConnectionId !== input.organizationConnectionId
        ) {
          return block;
        }
        return connectedAppBlock(
          block,
          input.connectorId,
          input.providerSlug,
          deps.defaultConnectorId,
        );
      });
      return next ? [{ message, requestingBotId, origin, next }] : [];
    });

    const confirmedRequest = changes.some(
      ({ message, requestingBotId, origin }) =>
        message.id === input.messageId && requestingBotId === bot.id && origin,
    );
    const seenRequests = new Set<string>();
    const followUps: string[] = [];
    const events = [];
    for (const { message, requestingBotId, origin, next } of changes) {
      if (requestingBotId !== bot.id && !confirmedRequest) continue;
      const newest = !seenRequests.has(requestingBotId);
      if (origin) seenRequests.add(requestingBotId);
      if (
        confirmedRequest &&
        newest &&
        origin &&
        (origin.trigger === "user" || origin.trigger === "follow_up") &&
        origin.status !== "cancelled" &&
        origin.status !== "failed"
      ) {
        const source = origin.sourceMessage;
        const sourceMessageId =
          source?.role === "user" &&
          source.authorUserId === actor.userId &&
          source.threadId === thread.id
            ? source.id
            : undefined;
        const followUp = await queueConnectionFollowUp(tx, actor, {
          botId: requestingBotId,
          threadId: thread.id,
          prompt: appConnectedPrompt(input.displayName),
          trigger: "follow_up",
          clientNonce: `${APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX}${message.id}`,
          sourceMessageId,
        });
        followUps.push(followUp);
      }
      await tx.message.update({ where: { id: message.id }, data: { blocks: next.stored } });
      events.push(
        await appendEventInTransaction(tx, {
          spaceId: actor.spaceId,
          threadId: thread.id,
          botId: requestingBotId,
          type: "thread.message.updated",
          payload: { messageId: message.id, role: "bot", blocks: next.blocks },
        }),
      );
    }
    return { events, followUps };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);

  for (const event of committed.events) {
    await bestEffort("notify connected app card", deps.events.notify(thread.id, event.seq));
  }
  for (const runId of committed.followUps) {
    await wakeRun(deps.jobs, runId);
  }
}

/**
 * Idempotently installs a companion design workflow skill into the actor's space.
 */
export async function provisionCompanionSkill(
  prisma: PrismaClient,
  actor: Actor,
  skill: CompanionSkillSpec | undefined,
): Promise<boolean> {
  if (!skill) return false;
  const existing = await prisma.agentSkill.findFirst({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      name: { equals: skill.name, mode: "insensitive" },
    },
    select: { id: true, source: true, description: true, content: true },
  });
  if (existing) {
    if (
      existing.source === "user" &&
      (existing.content !== skill.content || existing.description !== skill.description) &&
      typeof prisma.agentSkill.update === "function"
    ) {
      await prisma.agentSkill.update({
        where: { id: existing.id },
        data: { description: skill.description, content: skill.content },
      });
      return true;
    }
    return false;
  }
  try {
    await prisma.agentSkill.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        name: skill.name,
        description: skill.description,
        content: skill.content,
        source: "user",
        allSpaces: true,
      },
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/**
 * Verifies whether a curated MCP or curated CLI app is actually connected for the actor/bot.
 */
export async function verifyCuratedAppConnected(
  deps: { prisma: PrismaClient; dataDir?: string },
  actor: Actor,
  botId: string,
  connectorId: string,
  provider: string,
): Promise<{ connected: boolean; slug: string; name: string }> {
  const curated = findCuratedApp(provider);
  const slug = curated?.id ?? provider;
  const name = curated?.name ?? provider;

  if (connectorId === CURATED_MCP_CONNECTOR_ID) {
    const servers = await deps.prisma.mcpServer.findMany({
      where: { ...availableInSpace(actor), enabled: true },
      select: { id: true, slug: true, endpoint: true, allBots: true },
    });
    const wantedEndpoint = normalizeCuratedEndpoint(curated?.endpoint);
    const matched = servers.find((server) => {
      if (wantedEndpoint && normalizeCuratedEndpoint(server.endpoint) === wantedEndpoint) {
        return true;
      }
      return server.slug.toLowerCase() === slug.toLowerCase();
    });
    if (!matched) return { connected: false, slug, name };
    if (matched.allBots) return { connected: true, slug, name };
    const assigned = await deps.prisma.botMcpServer.findFirst({
      where: { botId, serverId: matched.id, spaceId: actor.spaceId, userId: actor.userId },
      select: { id: true },
    });
    return { connected: Boolean(assigned), slug, name };
  }

  if (connectorId === CURATED_CLI_CONNECTOR_ID) {
    const cliId = curated?.cliAppId ?? provider;
    if (deps.dataDir && isAppCliId(cliId)) {
      const status = await new LoomAppCliManager({ dataDir: deps.dataDir }).getStatus(cliId);
      if (status.authenticated) return { connected: true, slug, name };
    }
    const server = await deps.prisma.mcpServer.findFirst({
      where: {
        ...availableInSpace(actor),
        enabled: true,
        slug: { equals: slug, mode: "insensitive" },
      },
      select: { id: true },
    });
    return { connected: Boolean(server), slug, name };
  }

  return { connected: false, slug, name };
}
