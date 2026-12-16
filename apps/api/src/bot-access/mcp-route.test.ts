import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import type { BotAccess } from "./bot-access.js";
import { mountMcpRoute } from "./mcp-route.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("HTTP /api/mcp Loom bridge", () => {
  it("exposes both DesignPod bot tools and Loom 15 tools + resources + prompts", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-http-mcp-"));
    tempDirs.push(dataDir);

    const dsStore = new LoomDesignSystemStore(
      join(dataDir, "loom-engine", "design-systems", "space-1"),
    );
    const ds = dsStore.importMarkdown({
      name: "Obsidian Mist",
      markdown: "# Obsidian Mist\n\n- Ground: `#F5F6F8`",
    });

    const fakeAccess = {
      authenticate: async () => ({ userId: "u1", email: "u1@test.local", keyId: "k1" }),
      listBots: async () => [
        { id: "bot-main", name: "Loom", space: { id: "space-1", name: "Default Space" } },
      ],
      assertCanFollow: () => undefined,
      createTask: async () => ({ task: { id: "t1", status: "completed", bot_id: "bot-main" } }),
      getTask: async () => ({ task: { id: "t1", status: "completed", bot_id: "bot-main" } }),
      sendToTask: async () => ({ task: { id: "t1", status: "completed", bot_id: "bot-main" } }),
      waitForTask: async (_c: unknown, started: { task: unknown }) => started.task,
    } as unknown as BotAccess;

    const app = new Hono();
    mountMcpRoute(app, fakeAccess, undefined, { dataDir });

    const rpc = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const res = await app.request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer rkz_test_key",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { result: Record<string, unknown> };
    };

    const toolsRes = await rpc(1, "tools/list");
    const toolNames = (toolsRes.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toContain("list_bots");
    expect(toolNames).toContain("loom_library");
    expect(toolNames).toContain("loom_inspiration");
    expect(toolNames).toContain("loom_canvas_query");
    expect(toolNames.length).toBeGreaterThanOrEqual(11);

    const dsCall = await rpc(2, "tools/call", {
      name: "loom_library",
      arguments: { action: "search", kind: "design_system", query: "Obsidian" },
    });
    const text = (dsCall.result.content as Array<{ text: string }>)[0]?.text ?? "";
    expect(text).toContain("Obsidian Mist");

    const resourcesRes = await rpc(3, "resources/list");
    const resUris = (resourcesRes.result.resources as Array<{ uri: string }>).map((r) => r.uri);
    expect(resUris).toContain("loom://canvas/state");
    expect(resUris).toContain("loom://diagnostics");

    const dsRead = await rpc(4, "resources/read", {
      uri: `loom://design-systems/${ds.id}`,
    });
    expect((dsRead.result.contents as Array<{ text: string }>)[0]?.text).toContain("#F5F6F8");

    const promptsRes = await rpc(5, "prompts/list");
    expect((promptsRes.result.prompts as Array<{ name: string }>).map((p) => p.name)).toContain(
      "loom-workspace-audit",
    );
  });
});
