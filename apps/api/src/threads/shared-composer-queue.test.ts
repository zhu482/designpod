import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor, SpaceChangeKind } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { currentDbContext } from "@designpod/db";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSharedComposerQueueService } from "./shared-composer-queue.js";
import { mountSharedComposerQueueRoutes } from "./shared-composer-queue-routes.js";

const spaceId = "space-1";
const aliceActor: Actor = {
  userId: "user-alice",
  spaceId,
  email: "alice@example.test",
  isDeploymentOwner: true,
};
const bobActor: Actor = {
  userId: "user-bob",
  spaceId,
  email: "bob@example.test",
  isDeploymentOwner: false,
};

function makeBotRow() {
  return {
    id: "bot-1",
    spaceId,
    name: "Chief",
    computer: null,
    thread: { id: "thread-1", spaceId, botId: "bot-1", groupId: null },
  };
}

describe("SharedComposerQueueService & HTTP routes", () => {
  let tmpDir: string;
  let activeRun: { id: string; userId: string; status: string } | null;
  let newestTerminal: { id: string; status: string; completedAt: Date | null } | null;
  let usersById: Record<string, { id: string; name: string; email: string; image: string | null }>;
  let rolesByUser: Record<string, string>;
  let publishSpaceChange: ReturnType<typeof vi.fn>;
  let emitSpaceChange: (kind: SpaceChangeKind) => void;
  let dispatchMessage: ReturnType<typeof vi.fn>;
  let stopChatRuns: ReturnType<typeof vi.fn>;
  let service: ReturnType<typeof createSharedComposerQueueService>;
  let app: Hono;
  let currentActor: Actor | null;

  const assertScoped = (op: string) => {
    if (!currentDbContext()) {
      throw new Error(`${op} ran outside runAsTenant/runAsSystem`);
    }
  };

  const makePrisma = () =>
    ({
      bot: {
        findFirst: vi.fn(async () => {
          assertScoped("Bot.findFirst");
          return makeBotRow();
        }),
      },
      chatGroup: {
        findFirst: vi.fn(async () => {
          assertScoped("ChatGroup.findFirst");
          return null;
        }),
      },
      spaceMember: {
        findUnique: vi.fn(
          async ({
            where,
          }: {
            where: { spaceId_userId: { spaceId: string; userId: string } };
          }) => {
            assertScoped("SpaceMember.findUnique");
            return {
              role: rolesByUser[where.spaceId_userId.userId] ?? "member",
            };
          },
        ),
      },
      run: {
        findFirst: vi.fn(async ({ where }: { where: { status?: { in?: string[] } } }) => {
          assertScoped("Run.findFirst");
          const statuses = where.status?.in ?? [];
          if (statuses.includes("running")) return activeRun;
          return newestTerminal;
        }),
        findMany: vi.fn(async () => {
          assertScoped("Run.findMany");
          return activeRun ? [activeRun] : [];
        }),
      },
      user: {
        findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
          assertScoped("User.findMany");
          return where.id.in.map((id) => usersById[id]).filter(Boolean);
        }),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          assertScoped("User.findUnique");
          return usersById[where.id] ? { email: usersById[where.id]!.email } : null;
        }),
      },
    }) as unknown as PrismaClient;

  const mountService = () => {
    const followers = new Set<(kind: SpaceChangeKind) => void>();
    emitSpaceChange = (kind) => {
      for (const listener of followers) listener(kind);
    };
    const followSpaceChanges = async function* (
      _spaceId: string,
      signal?: AbortSignal,
    ): AsyncGenerator<SpaceChangeKind> {
      const pending: SpaceChangeKind[] = ["runs"];
      let wake: (() => void) | null = null;
      const listener = (kind: SpaceChangeKind) => {
        pending.push(kind);
        wake?.();
        wake = null;
      };
      followers.add(listener);
      const onAbort = () => {
        wake?.();
        wake = null;
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        while (!signal?.aborted) {
          while (pending.length > 0) {
            yield pending.shift()!;
          }
          await new Promise<void>((resolveWait) => {
            wake = resolveWait;
          });
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
        followers.delete(listener);
      }
    };

    service = createSharedComposerQueueService({
      dataDir: tmpDir,
      prisma: makePrisma(),
      events: {
        publishSpaceChange: publishSpaceChange as never,
        followSpaceChanges,
      },
      dispatchMessage: dispatchMessage as never,
      stopChatRuns: stopChatRuns as never,
      watchPersistedOnStart: true,
    });
    app = new Hono();
    mountSharedComposerQueueRoutes(app, {
      sessionActor: async () => currentActor,
      service,
    });
  };

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "odb-shared-queue-"));
    activeRun = { id: "run-active", userId: aliceActor.userId, status: "running" };
    newestTerminal = null;
    usersById = {
      [aliceActor.userId]: {
        id: aliceActor.userId,
        name: "Alice",
        email: aliceActor.email,
        image: "https://cdn.example/alice.png",
      },
      [bobActor.userId]: {
        id: bobActor.userId,
        name: "Bob",
        email: bobActor.email,
        image: null,
      },
    };
    rolesByUser = {
      [aliceActor.userId]: "owner",
      [bobActor.userId]: "member",
    };
    publishSpaceChange = vi.fn(async () => undefined);
    dispatchMessage = vi.fn(async () => ({ runId: "run-next" }));
    stopChatRuns = vi.fn(async () => undefined);
    currentActor = aliceActor;
    mountService();
  });

  afterEach(() => {
    service.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("shares FIFO queue across space members and drains in order via server runs signal", async () => {
    const aliceRes = await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Alice first",
        payloadText: "Alice first",
        clientNonce: "nonce-a1",
      }),
    });
    expect(aliceRes.status).toBe(201);

    currentActor = bobActor;
    const bobRes = await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Bob second",
        payloadText: "Bob second",
        clientNonce: "nonce-b1",
      }),
    });
    expect(bobRes.status).toBe(201);
    const bobBody = (await bobRes.json()) as {
      canManageAll: boolean;
      activeRunUserId: string | null;
      items: Array<{ id: string; displayText: string; author: { id: string; name: string } }>;
    };
    expect(bobBody.canManageAll).toBe(false);
    expect(bobBody.activeRunUserId).toBe(aliceActor.userId);
    expect(bobBody.items.map((item) => [item.author.name, item.displayText])).toEqual([
      ["Alice", "Alice first"],
      ["Bob", "Bob second"],
    ]);
    expect(publishSpaceChange).toHaveBeenCalledWith(spaceId, "composerQueue");

    // Current run completes -> server auto-drains Alice's head item as Alice.
    activeRun = null;
    newestTerminal = { id: "run-active", status: "completed", completedAt: new Date() };
    dispatchMessage.mockImplementationOnce(async (actor) => {
      activeRun = { id: "run-alice-next", userId: actor.userId, status: "running" };
      return { runId: "run-alice-next" };
    });
    emitSpaceChange("runs");
    await vi.waitFor(() => expect(dispatchMessage).toHaveBeenCalledTimes(1));
    expect(dispatchMessage.mock.calls[0]?.[0]).toMatchObject({ userId: aliceActor.userId });
    expect(dispatchMessage.mock.calls[0]?.[2]).toMatchObject({ displayText: "Alice first" });

    // Alice's run completes -> server auto-drains Bob's item as Bob.
    activeRun = null;
    emitSpaceChange("runs");
    await vi.waitFor(() => expect(dispatchMessage).toHaveBeenCalledTimes(2));
    expect(dispatchMessage.mock.calls[1]?.[0]).toMatchObject({ userId: bobActor.userId });
    expect(dispatchMessage.mock.calls[1]?.[2]).toMatchObject({ displayText: "Bob second" });
  });

  it("enforces member edit/delete/reorder/clear permissions while letting owner manage queue", async () => {
    currentActor = aliceActor;
    await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Owner task",
        payloadText: "Owner task",
        clientNonce: "n-owner",
      }),
    });

    currentActor = bobActor;
    await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Member task",
        payloadText: "Member task",
        clientNonce: "n-member",
      }),
    });

    const listRes = await app.request("/api/loom/composer-queue?botId=bot-1");
    const snap = (await listRes.json()) as {
      items: Array<{ id: string; author: { id: string } }>;
    };
    const [ownerItem, memberItem] = snap.items;

    // Non-owner cannot edit, delete, send-now, or jump ahead of owner's item.
    const editOther = await app.request(`/api/loom/composer-queue/items/${ownerItem!.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1", displayText: "Hijack" }),
    });
    expect(editOther.status).toBe(403);

    const deleteOther = await app.request(
      `/api/loom/composer-queue/items/${ownerItem!.id}?botId=bot-1`,
      { method: "DELETE" },
    );
    expect(deleteOther.status).toBe(403);

    const cutAhead = await app.request("/api/loom/composer-queue/reorder", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1", fromId: memberItem!.id, toId: ownerItem!.id }),
    });
    expect(cutAhead.status).toBe(403);

    const clearAllAsMember = await app.request("/api/loom/composer-queue/clear", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1", scope: "all" }),
    });
    expect(clearAllAsMember.status).toBe(403);

    // Clear "mine" as member removes only Bob's item, preserving Alice's item.
    const clearMine = await app.request("/api/loom/composer-queue/clear", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1", scope: "mine" }),
    });
    expect(clearMine.status).toBe(200);
    const clearMineBody = (await clearMine.json()) as { items: Array<{ id: string }> };
    expect(clearMineBody.items.map((item) => item.id)).toEqual([ownerItem!.id]);
  });

  it("blocks send-now with 409 when a teammate run is active, and stops own run when owner sends now", async () => {
    currentActor = bobActor;
    const bobAdd = await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Bob urgent",
        payloadText: "Bob urgent",
        clientNonce: "n-bob-urgent",
      }),
    });
    const bobItemId = ((await bobAdd.json()) as { items: Array<{ id: string }> }).items[0]!.id;

    // Active run belongs to Alice -> Bob gets 409.
    const blocked = await app.request(`/api/loom/composer-queue/items/${bobItemId}/send-now`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1" }),
    });
    expect(blocked.status).toBe(409);
    expect(stopChatRuns).not.toHaveBeenCalled();

    // Now Alice queues her own item while Alice's run is active -> Alice can send-now (stops active run + dispatches).
    currentActor = aliceActor;
    const aliceAdd = await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Alice urgent",
        payloadText: "Alice urgent",
        clientNonce: "n-alice-urgent",
      }),
    });
    const aliceItems = ((await aliceAdd.json()) as { items: Array<{ id: string }> }).items;
    const aliceItemId = aliceItems[1]!.id;

    const sentNow = await app.request(`/api/loom/composer-queue/items/${aliceItemId}/send-now`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1" }),
    });
    expect(sentNow.status).toBe(200);
    expect(stopChatRuns).toHaveBeenCalledTimes(1);
    expect(dispatchMessage).toHaveBeenCalledTimes(1);
    expect(dispatchMessage.mock.calls[0]?.[2]).toMatchObject({ displayText: "Alice urgent" });
  });

  it("pauses automatically after a failed run and persists queue across restarts", async () => {
    const enqueueRes = await app.request("/api/loom/composer-queue/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        botId: "bot-1",
        displayText: "Wait after failure",
        payloadText: "Wait after failure",
        clientNonce: "n-persist",
      }),
    });
    expect(enqueueRes.status).toBe(201);

    // Reload fresh service instance from disk.
    service.close();
    mountService();

    const listRes = await app.request("/api/loom/composer-queue?botId=bot-1");
    expect(((await listRes.json()) as { items: unknown[] }).items).toHaveLength(1);

    // Simulate failed run completing just after enqueue -> service pauses instead of dispatching.
    activeRun = null;
    newestTerminal = {
      id: "run-active",
      status: "failed",
      completedAt: new Date(Date.now() + 1000),
    };
    emitSpaceChange("runs");
    await vi.waitFor(async () => {
      const snap = (await (await app.request("/api/loom/composer-queue?botId=bot-1")).json()) as {
        paused: boolean;
      };
      expect(snap.paused).toBe(true);
    });
    expect(dispatchMessage).not.toHaveBeenCalled();

    // Unpause -> immediately drains queued message.
    const resumeRes = await app.request("/api/loom/composer-queue/pause", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId: "bot-1", paused: false }),
    });
    expect(resumeRes.status).toBe(200);
    await vi.waitFor(() => expect(dispatchMessage).toHaveBeenCalledTimes(1));
  });

  it("rejects unauthenticated requests with 401", async () => {
    currentActor = null;
    const res = await app.request("/api/loom/composer-queue?botId=bot-1");
    expect(res.status).toBe(401);
  });
});
