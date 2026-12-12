import type { AdapterContext, ManagedConnectorProvider } from "@opendesignbot/adapter-kit";
import type { MessageBlock } from "@opendesignbot/contracts";
import {
  appConnectCard,
  CURATED_CLI_CONNECTOR_ID,
  CURATED_MCP_CONNECTOR_ID,
  findCuratedApp,
  matchAppCatalog,
  matchesAppConnection,
} from "@opendesignbot/core";
import type { PrismaClient, ThreadEvents } from "@opendesignbot/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@opendesignbot/db";
import { bestEffort } from "@opendesignbot/logging";
import { loadConnectedCuratedApps } from "../runs/assembly/unconnected-app-hint.js";
import { isCuratedAppConnected } from "../tools/tool-search/curated-app-source.js";
import { loadOrganizationReconnectCheck } from "./connection-context.js";
import { DEFAULT_CONNECTOR_ID } from "./connector-registry.js";

const RECENT_MESSAGES = 50;

/** Catalog data is the only source of card content; serialize dedupe with the message write. */
export async function connectApp(
  deps: { prisma: PrismaClient; events: ThreadEvents; dataDir?: string },
  providers: ManagedConnectorProvider[],
  context: AdapterContext,
  target: { id: string; spaceId: string; threadId: string; botId: string },
  app: unknown,
  effectId: string,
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
  const committed = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
    const nonce = `connect-app:${effectId}`;
    const replayed = await tx.message.findFirst({
      where: { threadId: target.threadId, clientNonce: nonce },
      select: { id: true },
    });
    if (replayed) return null;
    // A later request needs a card tied to its own run, even when the app is the same.
    const recent = await tx.message.findMany({
      where: { threadId: target.threadId, runId: target.id },
      select: { id: true, blocks: true },
      orderBy: { createdAt: "desc" },
      take: RECENT_MESSAGES,
    });
    if (
      recent.some((message) =>
        storedMessageBlocks(message).some(
          (candidate) =>
            matchesAppConnection(
              candidate,
              matchConnectorId,
              matchProviderSlug,
              DEFAULT_CONNECTOR_ID,
            ) &&
            candidate.status === "pending" &&
            candidate.organizationConnectionId === block.organizationConnectionId,
        ),
      )
    )
      return null;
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
    status: "pending",
    message: reconnect
      ? `${shown} The saved connection gives this app no tools, so the user must reconnect it. Wait for them to do so.`
      : `${shown} Wait for the user to connect the app.`,
  };
}
