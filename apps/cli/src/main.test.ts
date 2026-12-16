import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "./client.js";
import { loadConfig } from "./config.js";
import { main } from "./main.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("loom CLI", () => {
  it("loads DESIGNPOD_URL and DESIGNPOD_API_KEY from environment", async () => {
    const cfg = await loadConfig({
      DESIGNPOD_URL: "https://designpod.example.test/",
      DESIGNPOD_API_KEY: "dp_env_key",
    });
    expect(cfg).toEqual({ url: "https://designpod.example.test", key: "dp_env_key" });
  });

  it("supports --prompt-file and MCP/Loom capability subcommands", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-cli-test-"));
    tempDirs.push(dir);
    const promptFile = join(dir, "prompt.txt");
    writeFileSync(promptFile, "从文件读取的多行创作需求");

    const mcpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const createdTasks: Array<{ bot: string; input: string }> = [];

    const fakeClient = {
      bots: async () => [{ id: "bot-1", name: "Loom", owned_by: "space-1" }],
      createTask: async (input: { bot: string; input: string }) => {
        createdTasks.push(input);
        return { id: "t1", status: "completed", bot_id: "bot-1", output: "done" };
      },
      task: async () => ({ id: "t1", status: "completed", bot_id: "bot-1" }),
      sendToTask: async () => ({ id: "t1", status: "completed", bot_id: "bot-1" }),
      followTask: async function* () {},
      chat: async function* () {},
      mcpRequest: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        mcpCalls.push({ method, params });
        if (method === "tools/list") {
          return { tools: [{ name: "loom_canvas_query", description: "Query active canvas" }] };
        }
        if (method === "resources/list") {
          return { resources: [{ uri: "loom://canvas/state", name: "当前画布状态" }] };
        }
        if (method === "resources/read") {
          return { contents: [{ uri: String(params?.uri), text: '{"projectId":"default"}' }] };
        }
        return {
          structuredContent: { ok: true, tool: params?.name, args: params?.arguments },
        };
      }),
    } as unknown as Client;

    const outputs: string[] = [];
    const deps = {
      loadConfig: async () => ({ url: "https://loom.example.test", key: "k1" }),
      createClient: () => fakeClient,
      out: { write: (s: string) => outputs.push(s) },
    };

    expect(
      await main(["task", "create", "Loom", "--prompt-file", promptFile, "--json"], deps),
    ).toBe(0);
    expect(createdTasks[0]).toEqual({
      bot: "Loom",
      input: "从文件读取的多行创作需求",
      callback_url: undefined,
    });

    expect(await main(["mcp", "tools", "--json"], deps)).toBe(0);
    expect(await main(["canvas", "read", "--project", "proj-2", "--json"], deps)).toBe(0);
    expect(await main(["workflow", "match", "生成竞品日报", "--json"], deps)).toBe(0);
    expect(await main(["ds", "list", "--query", "Ceramic", "--json"], deps)).toBe(0);
    expect(await main(["mcp", "read", "loom://canvas/state"], deps)).toBe(0);

    expect(mcpCalls.map((c) => c.method)).toEqual([
      "tools/list",
      "tools/call",
      "tools/call",
      "tools/call",
      "resources/read",
    ]);
    expect(mcpCalls[1]?.params).toEqual({
      name: "loom_canvas_query",
      arguments: { action: "overview", include_raw_state: true },
    });
    expect(mcpCalls[2]?.params).toEqual({
      name: "loom_workflow",
      arguments: { action: "match_intent", intent: "生成竞品日报" },
    });
    expect(outputs.join("\n")).toContain("loom_canvas_query");
  });
});
