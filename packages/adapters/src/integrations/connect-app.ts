import type { AdapterContext, ManagedConnectorProvider } from "@designpod/adapter-kit";
import type { MessageBlock } from "@designpod/contracts";
import {
  appConnectCard,
  CURATED_CLI_CONNECTOR_ID,
  CURATED_MCP_CONNECTOR_ID,
  findCuratedApp,
  matchAppCatalog,
  matchesAppConnection,
} from "@designpod/core";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@designpod/db";
import { bestEffort } from "@designpod/logging";
import { loadConnectedCuratedApps } from "../runs/assembly/unconnected-app-hint.js";
import { isCuratedAppConnected } from "../tools/tool-search/curated-app-source.js";
import { loadOrganizationReconnectCheck } from "./connection-context.js";
import { DEFAULT_CONNECTOR_ID } from "./connector-registry.js";

const THREAD_PENDING_DEDUPE_WINDOW = 12;

export interface ConnectAppOptions {
  /**
   * When true, returns the validated `app_connect` block without publishing a standalone
   * mid-turn message so the run can commit it atomically at the footer of its final reply.
   */
  readonly deferCommit?: boolean;
  /** `app_connect` blocks already queued for the current run (checked for dedupe). */
  readonly pendingBlocks?: readonly Extract<MessageBlock, { kind: "app_connect" }>[];
}

/** Catalog data is the only source of card content; serialize dedupe with the message write. */
export async function connectApp(
  deps: { prisma: PrismaClient; events: ThreadEvents; dataDir?: string },
  providers: ManagedConnectorProvider[],
  context: AdapterContext,
  target: { id: string; spaceId: string; threadId: string; botId: string },
  app: unknown,
  effectId: string,
  options?: ConnectAppOptions,
) {
  if (typeof app !== "string" || !app.trim() || app.length > 100) {
    return { error: "Provide an app name or slug of at most 100 characters." };
  }
  const catalog = (
    await Promise.all(
      providers.map(async (provider) => {
        try {
          const query = await provider.catalog(context, app.trim());
          // A provider's text search may not recognize a featured alias such as gcal.
          const entries = matchAppCatalog(query, app) ? query : await provider.catalog(context);
          return entries
            .filter((entry) => entry.connectorId === provider.describe().id)
            .map((entry) => {
              const shared = context.connectedConnections?.some(
                (connection) =>
                  connection.organizationId &&
                  connection.connectorId === entry.connectorId &&
                  connection.externalId.toLowerCase() === entry.slug.toLowerCase(),
              );
              return shared ? { ...entry, connected: true } : entry;
            });
        } catch {
          return [];
        }
      }),
    )
  ).flat();
  // An app connected through any provider counts, even if another provider lists it first.
  const entry =
    matchAppCatalog(
      catalog.filter((item) => item.connected),
      app,
    ) ?? matchAppCatalog(catalog, app);

  let reconnect = false;
  let block: Extract<MessageBlock, { kind: "app_connect" }>;
  let matchConnectorId: string;
  let matchProviderSlug: string;

  if (entry) {
    const provider = providers.find((provider) => provider.describe().id === entry.connectorId);
    const matching = context.connectedConnections?.filter(
      (row) =>
        row.connectorId === entry.connectorId &&
        row.externalId.toLowerCase() === entry.slug.toLowerCase(),
    );
    const sharedAccounts = matching?.filter((row) => row.organizationId) ?? [];
    const shared = sharedAccounts[0];
    const orgOnly = shared && !matching?.some((row) => !row.organizationId);
    const checkShared =
      orgOnly && provider
        ? await bestEffort(
            "check organization app sign-in",
            loadOrganizationReconnectCheck(provider, {
              ...context,
              organizationId: shared.organizationId,
            }),
          )
        : undefined;
    reconnect = Boolean(
      orgOnly
        ? checkShared &&
            sharedAccounts.every((row) =>
              checkShared({ provider: entry.slug, providerRef: row.providerRef ?? null }),
            )
        : entry.connected && ((await provider?.needsReconnect?.(context, entry.slug)) ?? false),
    );
    if (entry.connected && !reconnect) {
      return {
        status: "connected",
        message: "This app is already connected and its tools are available.",
      };
    }
    block = {
      ...appConnectCard({ ...entry, connected: false }),
      ...(orgOnly ? { organizationConnectionId: shared.id } : {}),
    };
    matchConnectorId = entry.connectorId;
    matchProviderSlug = entry.slug;
  } else {
    const curated = findCuratedApp(app);
    if (!curated) return { error: "No such app is available in the connector catalog." };
    const connected = await loadConnectedCuratedApps(
      deps.prisma,
      { spaceId: target.spaceId, userId: context.userId, botId: target.botId },
      deps.dataDir,
    );
    if (isCuratedAppConnected(curated, connected)) {
      return {
        status: "connected",
        message: "This app is already connected and its tools are available.",
      };
    }
    const connectorId =
      curated.connectMode === "local_cli" ? CURATED_CLI_CONNECTOR_ID : CURATED_MCP_CONNECTOR_ID;
    block = {
      kind: "app_connect",
      connectorId,
      provider: curated.id,
      name: curated.name,
      description: curated.description,
      logo: curated.logo,
      status: "pending",
      connectMode: curated.connectMode,
      endpoint: curated.endpoint ?? null,
      tokenHelpUrl: curated.tokenHelpUrl ?? null,
      cliAppId: curated.cliAppId ?? null,
    };
    matchConnectorId = connectorId;
    matchProviderSlug = curated.id;
  }
  const matchesPendingBlock = (candidate: MessageBlock): boolean =>
    matchesAppConnection(candidate, matchConnectorId, matchProviderSlug, DEFAULT_CONNECTOR_ID) &&
    candidate.status === "pending" &&
    candidate.organizationConnectionId === block.organizationConnectionId;

  if (options?.deferCommit) {
    if (options.pendingBlocks?.some(matchesPendingBlock)) {
      return {
        status: "pending" as const,
        message: reconnect
          ? "Connection card already queued for this reply. The saved connection gives this app no tools, so wait for the user to reconnect it."
          : "Connection card already queued for this reply. Wait for the user to connect the app.",
      };
    }
    const recentBotMessages = await deps.prisma.message.findMany({
      where: { threadId: target.threadId, role: "bot" },
      select: { id: true, blocks: true },
      orderBy: { createdAt: "desc" },
      take: THREAD_PENDING_DEDUPE_WINDOW,
    });
    const alreadyPendingInThread = recentBotMessages.some((message) =>
      storedMessageBlocks(message).some(matchesPendingBlock),
    );
    if (alreadyPendingInThread) {
      return {
        status: "pending" as const,
        message: reconnect
          ? "Connection card already shown above in this conversation. The saved connection gives this app no tools, so wait for the user to reconnect it."
          : "Connection card already shown above in this conversation. Do not repeat it; wait for the user to connect the app.",
      };
    }
    return {
      status: "pending" as const,
      block,
      message: reconnect
        ? "Connection card will appear below your reply. The saved connection gives this app no tools, so the user must reconnect it. Wait for them to do so."
        : "Connection card will appear below your reply. Wait for the user to connect the app.",
    };
  }

  const committed = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
    const nonce = `connect-app:${effectId}`;
    const replayed = await tx.message.findFirst({
      where: { threadId: target.threadId, clientNonce: nonce },
      select: { id: true },
    });
    if (replayed) return null;
    // Thread-level single active pending card: reuse an unconnected card already visible in recent
    // conversation instead of spamming duplicate cards across consecutive turns.
    const recent = await tx.message.findMany({
      where: { threadId: target.threadId, role: "bot" },
      select: { id: true, blocks: true },
      orderBy: { createdAt: "desc" },
      take: THREAD_PENDING_DEDUPE_WINDOW,
    });
    if (recent.some((message) => storedMessageBlocks(message).some(matchesPendingBlock))) {
      return null;
    }
    const message = await createThreadMessageInTransaction(tx, {
      threadId: target.threadId,
      botId: target.botId,
      runId: target.id,
      role: "bot",
      blocks: [block],
      clientNonce: nonce,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: target.spaceId,
      threadId: target.threadId,
      botId: target.botId,
      runId: target.id,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [block] },
    });
    return event;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (committed)
    await deps.events.notify(
      target.threadId,
      committed.seq,
      committed.firstResponse ? target.id : undefined,
    );
  const shown = committed ? "Connection card shown." : "Connection card already shown.";
  return {
    status: "pending" as const,
    message: reconnect
      ? `${shown} The saved connection gives this app no tools, so the user must reconnect it. Wait for them to do so.`
      : `${shown} Wait for the user to connect the app.`,
  };
}
