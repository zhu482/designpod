import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX,
  WORKFLOW_COPILOT_SPAWN_KEY,
} from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountLoomRoutes } from "./loom-routes.js";

const mockCreateBot = vi.fn();
const mockGetBotView = vi.fn();

vi.mock("@designpod/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@designpod/db")>();
  return {
    ...actual,
    runAsTenant: (_actor: unknown, fn: () => unknown) => fn(),
    createRepos: () => ({
      createBot: mockCreateBot,
      getBotView: mockGetBotView,
    }),
  };
});

describe("POST /api/loom/workflows/copilot", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.clearAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupApp(prismaOverrides: {
    findFirst: ReturnType<typeof vi.fn>;
    update?: ReturnType<typeof vi.fn>;
  }) {
    const dir = mkdtempSync(join(tmpdir(), "odb-wf-copilot-"));
    tempDirs.push(dir);
    const app = new Hono();
    mountLoomRoutes(app, {
      dataDir: dir,
      encryptionKey: "test-encryption-key-for-workflow-copilot",
      sessionActor: async () => ({
        userId: "user-1",
        spaceId: "space-1",
        role: "owner",
        organizationId: "org-1",
      }),
      prisma: {
        bot: {
          findFirst: prismaOverrides.findFirst,
          update: prismaOverrides.update ?? vi.fn().mockResolvedValue({}),
        },
      } as never,
    });
    return app;
  }

  it("creates a hidden workflow copilot inheriting the active bot model on first open", async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({
        modelProvider: "openai",
        modelId: "gpt-5.4",
        thinkingLevel: "medium",
      })
      .mockResolvedValueOnce(null);
    const createdBot = {
      id: "bot-wf-1",
      spaceId: "space-1",
      name: "工作流助手",
      spawnKey: WORKFLOW_COPILOT_SPAWN_KEY,
      modelProvider: "openai",
      modelId: "gpt-5.4",
      thinkingLevel: "medium",
    };
    mockCreateBot.mockResolvedValueOnce(createdBot);

    const app = setupApp({ findFirst });
    const res = await app.request("/api/loom/workflows/copilot", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept-Language": "zh-CN" },
      body: JSON.stringify({ sourceBotId: "bot-chief" }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; bot: typeof createdBot };
    expect(body.ok).toBe(true);
    expect(body.bot.id).toBe("bot-wf-1");
    expect(body.bot.spawnKey.startsWith(SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX)).toBe(true);
    expect(mockCreateBot).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: "space-1", userId: "user-1" }),
      expect.objectContaining({
        spawnKey: WORKFLOW_COPILOT_SPAWN_KEY,
        notifyOnFinish: false,
        dailyCheckIns: false,
        fleetManagement: false,
        modelProvider: "openai",
        modelId: "gpt-5.4",
        thinkingLevel: "medium",
      }),
    );
  });

  it("reuses the existing hidden workflow copilot without creating a duplicate", async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({
        modelProvider: "openai",
        modelId: "gpt-5.4",
        thinkingLevel: "medium",
      })
      .mockResolvedValueOnce({
        id: "bot-wf-existing",
        modelProvider: "openai",
        modelId: "gpt-5.4",
        thinkingLevel: "medium",
        instructions: "old",
      });
    const update = vi.fn().mockResolvedValue({});
    const existingView = {
      id: "bot-wf-existing",
      spaceId: "space-1",
      name: "工作流助手",
      spawnKey: WORKFLOW_COPILOT_SPAWN_KEY,
    };
    mockGetBotView.mockResolvedValueOnce(existingView);

    const app = setupApp({ findFirst, update });
    const res = await app.request("/api/loom/workflows/copilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; bot: typeof existingView };
    expect(body.ok).toBe(true);
    expect(body.bot.id).toBe("bot-wf-existing");
    expect(mockCreateBot).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
    expect(mockGetBotView).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: "space-1" }),
      "bot-wf-existing",
    );
  });
});
