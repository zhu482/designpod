import type { AppCliId } from "@designpod/studio-engine/app-cli-manager";
import { isAppCliId, LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import type { JobPublisher, SecretStore } from "@designpod/adapter-kit";
import type { McpStdioPolicy } from "@designpod/adapters";
import {
  assertNoMcpEndpointCredential,
  assertSafeRemoteUrl,
  buildMcpCredentialBlob,
  mcpStdioRefusal,
} from "@designpod/adapters";
import type { Actor } from "@designpod/contracts";
import { McpRemoteEndpointSchema } from "@designpod/contracts";
import {
  CURATED_CLI_CONNECTOR_ID,
  CURATED_MCP_CONNECTOR_ID,
  deriveMcpSlug,
  findCuratedApp,
  normalizeCuratedEndpoint,
} from "@designpod/core";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import {
  availableInSpace,
  IsolationError,
  isUniqueViolation,
  runAsTenant,
} from "@designpod/db";
import type { Context, Hono } from "hono";
import {
  provisionCompanionSkill,
  resolveAndNotifyAppConnectCards,
} from "../integrations/curated-app-connect.js";
import type { LoomFigmaTokenStore } from "./loom-figma-routes.js";

export interface MountLoomAppCliRoutesDeps {
  readonly dataDir: string;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly canManageLocalCli: (actor: Actor) => boolean | Promise<boolean>;
  readonly prisma?: PrismaClient;
  readonly secrets?: Pick<SecretStore, "put" | "load">;
  readonly events?: ThreadEvents;
  readonly jobs?: Pick<JobPublisher, "enqueue">;
  readonly mcpStdioPolicy?: McpStdioPolicy;
  readonly mcpAllowPrivateEndpoint?: boolean;
  readonly appCliManager?: LoomAppCliManager;
  /** Figma tokens are verified and stored once here so Settings and the marketplace agree. */
  readonly figmaTokens?: Pick<LoomFigmaTokenStore, "save" | "clear">;
}

const DEFAULT_PIXSO_LOCAL_ENDPOINT = "http://127.0.0.1:3667/mcp";

async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed = (await c.req.json()) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function optionalString(value: unknown, maxLength = 4096): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return undefined;
  return trimmed;
}

export function mountLoomAppCliRoutes(app: Hono, deps: MountLoomAppCliRoutesDeps): void {
  const manager = deps.appCliManager ?? new LoomAppCliManager({ dataDir: deps.dataDir });

  app.get("/api/loom/app-clis/status", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Authentication required" }, 401);
    const refresh = c.req.query("refresh") === "1" || c.req.query("refresh") === "true";
    const items = await manager.listStatuses({ refresh });
    return c.json({ ok: true, items });
  });

  app.post("/api/loom/app-clis/:appId/install", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Authentication required" }, 401);
    if (!(await deps.canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Only local owners can install app CLIs" }, 403);
    }
    const rawId = c.req.param("appId").trim();
    if (!isAppCliId(rawId)) {
      return c.json({ ok: false, error: `Unknown app CLI: ${rawId}` }, 400);
    }
    try {
      const status = await manager.install(rawId);
      if (deps.prisma && status.authenticated) {
        await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
          provisionCompanionSkill(deps.prisma!, actor, manager.companionSkillFor(rawId)),
        );
      }
      return c.json({ ok: true, status });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ ok: false, error: message }, 500);
    }
  });

  app.post("/api/loom/app-clis/:appId/login", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Authentication required" }, 401);
    if (!(await deps.canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Only local owners can sign in local CLIs" }, 403);
    }
    const rawId = c.req.param("appId").trim();
    if (!isAppCliId(rawId)) {
      return c.json({ ok: false, error: `Unknown app CLI: ${rawId}` }, 400);
    }
    try {
      const result = await manager.startLogin(rawId);
      if (deps.prisma && result.status.authenticated) {
        await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
          provisionCompanionSkill(deps.prisma!, actor, manager.companionSkillFor(rawId)),
        );
      }
      return c.json({
        ok: true,
        status: result.status,
        pending: result.pending,
        ...(result.authUrl ? { authUrl: result.authUrl } : {}),
        ...(result.deviceCode ? { deviceCode: result.deviceCode } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ ok: false, error: message }, 400);
    }
  });

  app.post("/api/loom/app-clis/:appId/configure-token", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Authentication required" }, 401);
    const rawId = c.req.param("appId").trim();
    const curated = findCuratedApp(rawId);
    const cliId: AppCliId | undefined = isAppCliId(rawId) ? rawId : undefined;
    const isRemoteToken = curated?.connectMode === "remote_mcp_token";
    const isCliToken = Boolean(cliId);
    if (!isRemoteToken && !isCliToken) {
      return c.json({ ok: false, error: `App does not support token setup: ${rawId}` }, 400);
    }
    const body = await readJsonBody(c);
    const token = optionalString(body.token, 4096);
    if (!token) {
      return c.json({ ok: false, error: "A valid access token is required" }, 400);
    }

    // Figma: verify the token live and store it in the shared Figma token store first, so canvas
    // paste works even where MCP credential storage is unavailable.
    let tokenAccountLabel: string | undefined;
    if (cliId === "figma" && deps.figmaTokens) {
      if (!(await deps.canManageLocalCli(actor)) && (!deps.prisma || !deps.secrets)) {
        return c.json({ ok: false, error: "Only local owners can configure local app CLIs" }, 403);
      }
      const saved = await deps.figmaTokens.save(actor, token);
      if (!saved.ok) {
        return c.json({ ok: false, error: saved.error }, saved.status === 502 ? 502 : 400);
      }
      tokenAccountLabel = saved.status.accountLabel;
      if (!deps.prisma || !deps.secrets) {
        const status = await manager.markTokenConfigured(
          "figma",
          tokenAccountLabel ?? "Token configured",
        );
        return c.json({ ok: true, mcpRegistered: false, status });
      }
    }

    if (!deps.prisma || !deps.secrets) {
      return c.json({ ok: false, error: "Credential storage is unavailable" }, 503);
    }
    const customEndpoint = optionalString(body.endpoint, 2048);
    const botId = optionalString(body.botId, 128);
    const threadId = optionalString(body.threadId, 128);
    const messageId = optionalString(body.messageId, 128);

    const result = await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, async () => {
      if (!deps.prisma || !deps.secrets) {
        return { error: "Credential storage is unavailable", statusCode: 503 as const };
      }

      const appName = curated?.name ?? rawId;
      const slug = deriveMcpSlug(curated?.id ?? rawId);
      let mcpServerId: string | undefined;
      let mcpRegistered = false;

      const remoteEndpoint =
        isRemoteToken && curated?.endpoint
          ? curated.endpoint
          : rawId === "pixso"
            ? (customEndpoint ??
              (deps.mcpAllowPrivateEndpoint ? DEFAULT_PIXSO_LOCAL_ENDPOINT : undefined))
            : customEndpoint;

      if (remoteEndpoint) {
        if (!McpRemoteEndpointSchema.safeParse(remoteEndpoint).success) {
          return { error: "Invalid MCP endpoint URL", statusCode: 400 as const };
        }
        try {
          await assertSafeRemoteUrl(remoteEndpoint, undefined, {
            allowPrivateEndpoint: deps.mcpAllowPrivateEndpoint === true,
          });
          assertNoMcpEndpointCredential(remoteEndpoint);
        } catch (error) {
          return {
            error: error instanceof Error ? error.message : "Invalid MCP endpoint",
            statusCode: 400 as const,
          };
        }

        const headerName = curated?.tokenHeaderName ?? "Authorization";
        const headerValue = `${curated?.tokenPrefix ?? "Bearer "}${token}`;
        const material = buildMcpCredentialBlob({ headers: { [headerName]: headerValue } });
        if (!material) {
          return { error: "Could not prepare encrypted credential", statusCode: 400 as const };
        }

        const stored = await deps.secrets.put(material, {
          operationId: "loom.appCli.configureToken",
          traceId: "loom.appCli.configureToken",
          spaceId: actor.spaceId,
          userId: actor.userId,
          ...(botId ? { botId } : {}),
          signal: AbortSignal.timeout(10_000),
        });

        const existing = await deps.prisma.mcpServer.findFirst({
          where: { ...availableInSpace(actor), slug },
          select: { id: true },
        });
        if (existing) {
          await deps.prisma.$transaction(async (tx) => {
            await tx.secret.create({
              data: {
                id: stored.id,
                userId: actor.userId,
                spaceId: actor.spaceId,
                kind: "mcp",
                ciphertext: stored.ciphertext,
              },
            });
            await tx.mcpServer.update({
              where: { id: existing.id },
              data: {
                endpoint: remoteEndpoint,
                headers: { [headerName]: true },
                secretId: stored.id,
                enabled: true,
                revision: { increment: 1 },
              },
            });
          });
          mcpServerId = existing.id;
        } else {
          const created = await deps.prisma.$transaction(async (tx) => {
            await tx.secret.create({
              data: {
                id: stored.id,
                userId: actor.userId,
                spaceId: actor.spaceId,
                kind: "mcp",
                ciphertext: stored.ciphertext,
              },
            });
            return tx.mcpServer.create({
              data: {
                spaceId: actor.spaceId,
                userId: actor.userId,
                slug,
                name: appName,
                description: curated?.description ?? "",
                transport: "streamable_http",
                endpoint: remoteEndpoint,
                headers: { [headerName]: true },
                secretId: stored.id,
                allBots: !botId,
                enabled: true,
              },
            });
          });
          mcpServerId = created.id;
        }
        if (botId && mcpServerId) {
          await deps.prisma.botMcpServer.createMany({
            data: [{ botId, serverId: mcpServerId, spaceId: actor.spaceId, userId: actor.userId }],
            skipDuplicates: true,
          });
        }
        mcpRegistered = true;
      } else if (cliId) {
        if (!(await deps.canManageLocalCli(actor))) {
          return {
            error: "Only local owners can configure local app CLIs",
            statusCode: 403 as const,
          };
        }
        const { APP_CLI_DESCRIPTORS } = await import("@designpod/studio-engine/app-cli-manager");
        const descriptor = APP_CLI_DESCRIPTORS[cliId];
        const envKey = descriptor.tokenEnvVar ?? "TOKEN";
        const canRegisterStdio =
          Boolean(descriptor.npxPackage) &&
          Boolean(deps.mcpStdioPolicy) &&
          !mcpStdioRefusal("npx", deps.mcpStdioPolicy!);

        const material = buildMcpCredentialBlob({
          env: { [envKey]: token },
          ...(descriptor.npxPackage ? { args: ["-y", descriptor.npxPackage] } : {}),
        });
        if (!material) {
          return { error: "Could not prepare encrypted credential", statusCode: 400 as const };
        }
        const stored = await deps.secrets.put(material, {
          operationId: "loom.appCli.configureToken",
          traceId: "loom.appCli.configureToken",
          spaceId: actor.spaceId,
          userId: actor.userId,
          ...(botId ? { botId } : {}),
          signal: AbortSignal.timeout(10_000),
        });

        await deps.prisma.$transaction(async (tx) => {
          // A secret row is only written when an MCP server links to it; otherwise it would be
          // an orphaned credential nobody can read back.
          if (canRegisterStdio && descriptor.npxPackage) {
            await tx.secret.create({
              data: {
                id: stored.id,
                userId: actor.userId,
                spaceId: actor.spaceId,
                kind: "mcp",
                ciphertext: stored.ciphertext,
              },
            });
            const existing = await tx.mcpServer.findFirst({
              where: { ...availableInSpace(actor), slug },
              select: { id: true },
            });
            if (existing) {
              await tx.mcpServer.update({
                where: { id: existing.id },
                data: {
                  transport: "stdio",
                  command: "npx",
                  hasArgs: true,
                  env: { [envKey]: true },
                  secretId: stored.id,
                  enabled: true,
                  revision: { increment: 1 },
                },
              });
              mcpServerId = existing.id;
            } else {
              try {
                const created = await tx.mcpServer.create({
                  data: {
                    spaceId: actor.spaceId,
                    userId: actor.userId,
                    slug,
                    name: appName,
                    description: curated?.description ?? "",
                    transport: "stdio",
                    command: "npx",
                    hasArgs: true,
                    env: { [envKey]: true },
                    secretId: stored.id,
                    allBots: !botId,
                    enabled: true,
                  },
                });
                mcpServerId = created.id;
              } catch (error) {
                if (!isUniqueViolation(error)) throw error;
              }
            }
          }
        });

        if (botId && mcpServerId) {
          await deps.prisma.botMcpServer.createMany({
            data: [{ botId, serverId: mcpServerId, spaceId: actor.spaceId, userId: actor.userId }],
            skipDuplicates: true,
          });
        }
        mcpRegistered = Boolean(mcpServerId);
      }

      const status = cliId
        ? await manager.markTokenConfigured(cliId, tokenAccountLabel ?? "Token configured")
        : undefined;
      if (cliId) {
        await provisionCompanionSkill(deps.prisma, actor, manager.companionSkillFor(cliId));
      }

      if (botId && threadId && deps.events && deps.jobs) {
        const connectorId = isRemoteToken ? CURATED_MCP_CONNECTOR_ID : CURATED_CLI_CONNECTOR_ID;
        await resolveAndNotifyAppConnectCards(
          {
            prisma: deps.prisma,
            events: deps.events,
            jobs: deps.jobs,
            defaultConnectorId: connectorId,
          },
          actor,
          {
            botId,
            connectorId,
            providerSlug: curated?.id ?? rawId,
            displayName: appName,
            threadId,
            messageId,
          },
        );
      }

      return {
        ok: true as const,
        mcpRegistered,
        mcpServerId,
        status,
      };
    });

    if ("error" in result) {
      return c.json({ ok: false, error: result.error }, result.statusCode);
    }

    return c.json({
      ok: true,
      mcpRegistered: result.mcpRegistered,
      ...(result.mcpServerId ? { mcpServerId: result.mcpServerId } : {}),
      ...(result.status ? { status: result.status } : {}),
      ...(curated?.endpoint
        ? { normalizedEndpoint: normalizeCuratedEndpoint(curated.endpoint) }
        : {}),
    });
  });

  app.post("/api/loom/app-clis/:appId/complete-chat-connect", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Authentication required" }, 401);
    const rawId = c.req.param("appId").trim();
    if (!isAppCliId(rawId)) {
      return c.json({ ok: false, error: `Unknown app CLI: ${rawId}` }, 400);
    }
    if (!deps.prisma || !deps.events || !deps.jobs) {
      return c.json({ ok: false, error: "Chat connection completion is unavailable" }, 503);
    }
    const body = await readJsonBody(c);
    const botId = optionalString(body.botId, 128);
    const threadId = optionalString(body.threadId, 128);
    const messageId = optionalString(body.messageId, 128);
    const providerSlug = optionalString(body.providerSlug, 128);
    if (!botId || !threadId) {
      return c.json({ ok: false, error: "botId and threadId are required" }, 400);
    }
    try {
      const status = await manager.getStatus(rawId, { refresh: true });
      if (!status.authenticated) {
        return c.json({ ok: false, error: `${status.name} is not signed in yet`, status }, 409);
      }
      const resolvedProviderSlug = providerSlug ?? rawId;
      const resolvedDisplayName = findCuratedApp(resolvedProviderSlug)?.name ?? status.name;
      await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, async () => {
        await provisionCompanionSkill(deps.prisma!, actor, manager.companionSkillFor(rawId));
        await resolveAndNotifyAppConnectCards(
          {
            prisma: deps.prisma!,
            events: deps.events!,
            jobs: deps.jobs!,
            defaultConnectorId: CURATED_CLI_CONNECTOR_ID,
          },
          actor,
          {
            botId,
            connectorId: CURATED_CLI_CONNECTOR_ID,
            providerSlug: resolvedProviderSlug,
            displayName: resolvedDisplayName,
            threadId,
            messageId,
          },
        );
      });
      return c.json({ ok: true, status });
    } catch (error) {
      if (error instanceof IsolationError) {
        return c.json({ ok: false, error: "Not authorized for this conversation" }, 403);
      }
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ ok: false, error: message }, 500);
    }
  });

  app.post("/api/loom/app-clis/:appId/disconnect", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Authentication required" }, 401);
    if (!(await deps.canManageLocalCli(actor))) {
      return c.json({ ok: false, error: "Only local owners can disconnect app CLIs" }, 403);
    }
    const rawId = c.req.param("appId").trim();
    if (!isAppCliId(rawId)) {
      return c.json({ ok: false, error: `Unknown app CLI: ${rawId}` }, 400);
    }
    if (rawId === "figma" && deps.figmaTokens) {
      await deps.figmaTokens.clear(actor);
    }
    const status = await manager.disconnect(rawId);
    return c.json({ ok: true, status });
  });
}
