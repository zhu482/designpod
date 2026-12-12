import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import type { Actor } from "@designpod/contracts";
import { CURATED_CLI_CONNECTOR_ID } from "@designpod/core";
import { currentDbContext } from "@designpod/db";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MountLoomAppCliRoutesDeps } from "./loom-app-cli-routes.js";
import { mountLoomAppCliRoutes } from "./loom-app-cli-routes.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "odb-app-cli-routes-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const ACTOR: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@example.com",
  isDeploymentOwner: true,
};

function setupApp(
  options: {
    authenticated?: boolean;
    isOwner?: boolean;
    feishuAuthenticated?: boolean;
    existingSkill?: { id: string; source: string; description: string; content: string } | null;
  } = {},
) {
  const dataDir = makeTempDir();
  const homeDir = makeTempDir();
  const app = new Hono();
  const secretCreates: unknown[] = [];
  const mcpCreates: unknown[] = [];
  const skillCreates: unknown[] = [];
  const skillUpdates: unknown[] = [];
  const dbContexts: Array<ReturnType<typeof currentDbContext>> = [];
  const notified: Array<{ threadId: string; seq: number }> = [];
  const enqueued: unknown[] = [];
  const updatedMessages: Array<{ where: { id: string }; data: { blocks: unknown } }> = [];
  const manager = new LoomAppCliManager({
    dataDir,
    homeDir,
    execFile: async (file, args) => {
      if (options.feishuAuthenticated) {
        if (file === "which" && args[0] === "lark-cli") {
          return { stdout: "/usr/local/bin/lark-cli\n", stderr: "" };
        }
        if (args[0] === "--version") {
          return { stdout: "lark-cli version 1.0.92\n", stderr: "" };
        }
        if (args[0] === "auth" && args[1] === "status") {
          return {
            stdout: JSON.stringify({
              brand: "feishu",
              identities: {
                bot: { status: "ready", available: true },
                user: {
                  status: "ready",
                  available: true,
                  userName: "朱志恒",
                  tokenStatus: "valid",
                },
              },
            }),
            stderr: "",
          };
        }
      }
      throw new Error("not installed");
    },
  });

  const storedBlocks = [
    {
      kind: "app_connect",
      connectorId: CURATED_CLI_CONNECTOR_ID,
      provider: "feishu",
      name: "Feishu",
      description: "Read Feishu docs and messages",
      status: "pending",
      connectMode: "local_cli",
      cliAppId: "feishu",
    },
  ];

  const prisma = {
    $executeRaw: vi.fn(async () => 1),
    bot: {
      findFirst: vi.fn(async () => {
        dbContexts.push(currentDbContext());
        return { id: "bot-1", thread: { id: "thread-1", spaceId: ACTOR.spaceId } };
      }),
    },
    message: {
      findMany: vi.fn(async () => [
        { id: "msg-1", seq: 5, blocks: storedBlocks, botId: "bot-1", runId: "run-1" },
      ]),
      update: vi.fn(async (args: { where: { id: string }; data: { blocks: unknown } }) => {
        updatedMessages.push(args);
        return { id: args.where.id };
      }),
    },
    run: {
      findMany: vi.fn(async () => [
        {
          id: "run-1",
          botId: "bot-1",
          status: "completed",
          trigger: "user",
          sourceMessage: {
            id: "msg-0",
            role: "user",
            authorUserId: ACTOR.userId,
            threadId: "thread-1",
          },
        },
      ]),
      create: vi.fn(async () => ({ id: "followup-run-1" })),
    },
    task: {
      create: vi.fn(async () => ({ id: "task-1" })),
    },
    event: {
      create: vi.fn(async ({ data }: { data: { seq: number } }) => ({
        id: "evt-1",
        seq: data.seq,
        createdAt: new Date(),
      })),
    },
    thread: {
      update: vi.fn(async () => ({ nextEventSeq: 12 })),
      findFirst: vi.fn(async () => null),
    },
    secret: {
      create: vi.fn(async ({ data }: { data: unknown }) => {
        dbContexts.push(currentDbContext());
        secretCreates.push(data);
        return data;
      }),
    },
    mcpServer: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: unknown }) => {
        mcpCreates.push(data);
        return { id: "mcp-1", ...((data as Record<string, unknown>) ?? {}) };
      }),
      update: vi.fn(async () => ({ id: "mcp-1" })),
    },
    botMcpServer: {
      createMany: vi.fn(async () => ({ count: 1 })),
    },
    agentSkill: {
      findFirst: vi.fn(async () => options.existingSkill ?? null),
      create: vi.fn(async ({ data }: { data: unknown }) => {
        dbContexts.push(currentDbContext());
        skillCreates.push(data);
        return { id: "skill-1" };
      }),
      update: vi.fn(async (args: { where: { id: string }; data: unknown }) => {
        dbContexts.push(currentDbContext());
        skillUpdates.push(args);
        return { id: args.where.id };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };

  const secrets = {
    load: vi.fn(async () => "{}"),
    put: vi.fn(async (plaintext: string) => ({
      id: "sec-1",
      ciphertext: `enc:${plaintext.length}`,
    })),
  };

  const events = {
    notify: vi.fn(async (threadId: string, seq: number) => {
      notified.push({ threadId, seq });
    }),
  };

  const jobs = {
    enqueue: vi.fn(async (job: unknown) => {
      enqueued.push(job);
      return "job-1";
    }),
  };

  mountLoomAppCliRoutes(app, {
    dataDir,
    requireActor: async () => (options.authenticated === false ? null : ACTOR),
    canManageLocalCli: () => options.isOwner ?? true,
    prisma: prisma as never,
    secrets: secrets as unknown as MountLoomAppCliRoutesDeps["secrets"],
    events: events as unknown as MountLoomAppCliRoutesDeps["events"],
    jobs: jobs as unknown as MountLoomAppCliRoutesDeps["jobs"],
    appCliManager: manager,
  });

  return {
    app,
    secretCreates,
    mcpCreates,
    skillCreates,
    skillUpdates,
    secrets,
    dbContexts,
    notified,
    enqueued,
    updatedMessages,
  };
}

describe("loom-app-cli-routes", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const { app } = setupApp({ authenticated: false });
    const res = await app.request("/api/loom/app-clis/status");
    expect(res.status).toBe(401);
  });

  it("lists all supported local app CLI statuses", async () => {
    const { app } = setupApp();
    const res = await app.request("/api/loom/app-clis/status");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; items: Array<{ id: string }> };
    expect(json.ok).toBe(true);
    expect(json.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        "feishu",
        "dingtalk",
        "google-workspace",
        "figma",
        "mastergo",
        "pixso",
        "lanhu",
        "yuque",
        "playwright",
      ]),
    );
  });

  it("encrypts token via SecretStore inside tenant context, skips plaintext disk storage, and provisions companion skill", async () => {
    const { app, secretCreates, skillCreates, secrets, dbContexts } = setupApp();
    const res = await app.request("/api/loom/app-clis/mastergo/configure-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "mg-secret-token-123" }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; status: { authenticated: boolean } };
    expect(json.ok).toBe(true);
    expect(json.status.authenticated).toBe(true);
    expect(secrets.put).toHaveBeenCalledTimes(1);
    // Without a stdio MCP policy nothing links to the credential, so no orphaned secret row.
    expect(secretCreates).toHaveLength(0);
    expect(skillCreates).toHaveLength(1);
    expect((skillCreates[0] as { name: string }).name).toBe("mastergo-design-sync");
    expect(dbContexts).toContainEqual({
      kind: "tenant",
      spaceId: ACTOR.spaceId,
      userId: ACTOR.userId,
    });
  });

  it("completes chat connect inside tenant RLS context, marks card connected, and queues follow-up", async () => {
    const { app, skillCreates, dbContexts, notified, enqueued, updatedMessages } = setupApp({
      feishuAuthenticated: true,
    });
    const res = await app.request("/api/loom/app-clis/feishu/complete-chat-connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        threadId: "thread-1",
        messageId: "msg-1",
        providerSlug: "feishu",
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      status: { authenticated: boolean; accountLabel: string | null };
    };
    expect(json.ok).toBe(true);
    expect(json.status.authenticated).toBe(true);
    expect(dbContexts.length).toBeGreaterThanOrEqual(2);
    for (const ctx of dbContexts) {
      expect(ctx).toEqual({
        kind: "tenant",
        spaceId: ACTOR.spaceId,
        userId: ACTOR.userId,
      });
    }
    expect(
      skillCreates.some((s) => (s as { name: string }).name === "feishu-design-workflow"),
    ).toBe(true);
    expect(updatedMessages).toHaveLength(1);
    expect(notified).toEqual([{ threadId: "thread-1", seq: 11 }]);
    expect(enqueued).toHaveLength(1);
  });

  it("registers remote streamable_http MCP server with encrypted Bearer header for tencent-docs", async () => {
    const { app, mcpCreates, secrets } = setupApp();
    const res = await app.request("/api/loom/app-clis/tencent-docs/configure-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "qq-docs-token-xyz", botId: "bot-1" }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; mcpRegistered: boolean };
    expect(json.ok).toBe(true);
    expect(json.mcpRegistered).toBe(true);
    expect(secrets.put).toHaveBeenCalledWith(
      expect.stringContaining("Bearer qq-docs-token-xyz"),
      expect.any(Object),
    );
    expect(mcpCreates).toHaveLength(1);
    expect((mcpCreates[0] as { endpoint: string }).endpoint).toBe(
      "https://docs.qq.com/openapi/mcp",
    );
  });

  it("registers google-stitch remote MCP with raw X-Goog-Api-Key and figma PAT with companion skill", async () => {
    const { app, mcpCreates, skillCreates, secrets } = setupApp();

    const stitchRes = await app.request("/api/loom/app-clis/google-stitch/configure-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "stitch-key-abc" }),
    });
    expect(stitchRes.status).toBe(200);
    expect(secrets.put).toHaveBeenCalledWith(
      expect.stringContaining('"X-Goog-Api-Key":"stitch-key-abc"'),
      expect.any(Object),
    );
    expect(mcpCreates).toHaveLength(1);
    expect((mcpCreates[0] as { endpoint: string }).endpoint).toBe(
      "https://stitch.googleapis.com/mcp",
    );

    const figmaRes = await app.request("/api/loom/app-clis/figma/configure-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "figd_pat_123" }),
    });
    expect(figmaRes.status).toBe(200);
    expect(secrets.put).toHaveBeenCalledWith(
      expect.stringContaining('"FIGMA_API_KEY":"figd_pat_123"'),
      expect.any(Object),
    );
    expect(skillCreates.some((s) => (s as { name: string }).name === "figma-design-handoff")).toBe(
      true,
    );
  });

  it("refreshes stale user companion skill content on complete-chat-connect", async () => {
    const { app, skillUpdates, skillCreates } = setupApp({
      feishuAuthenticated: true,
      existingSkill: {
        id: "existing-skill-1",
        source: "user",
        description: "Old description",
        content: "Old feishu instructions without loom_app_cli",
      },
    });
    const res = await app.request("/api/loom/app-clis/feishu/complete-chat-connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        threadId: "thread-1",
        messageId: "msg-1",
        providerSlug: "feishu",
      }),
    });
    expect(res.status).toBe(200);
    expect(skillCreates).toHaveLength(0);
    expect(skillUpdates).toHaveLength(1);
    const updated = skillUpdates[0] as { where: { id: string }; data: { content: string } };
    expect(updated.where.id).toBe("existing-skill-1");
    expect(updated.data.content).toContain("loom_app_cli");
  });
});
