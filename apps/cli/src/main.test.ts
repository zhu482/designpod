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

describe("designpod CLI", () => {
  it("loads DESIGNPOD_URL and DESIGNPOD_API_KEY from environment", async () => {
    const cfg = await loadConfig({
      DESIGNPOD_URL: "https://designpod.example.test/",
      DESIGNPOD_API_KEY: "dp_env_key",
    });
    expect(cfg).toEqual({ url: "https://designpod.example.test", key: "dp_env_key" });
  });

  it("supports --prompt-file and DesignPod MCP v2 subcommands", async () => {
    const dir = mkdtempSync(join(tmpdir(), "designpod-cli-test-"));
    tempDirs.push(dir);
    const promptFile = join(dir, "prompt.txt");
    writeFileSync(promptFile, "从文件读取的多行创作需求");

    const mcpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const createdTasks: Array<{ bot: string; input: string }> = [];

    const fakeClient = {
      bots: async () => [{ id: "bot-1", name: "DesignPod", owned_by: "space-1" }],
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
          return { tools: [{ name: "designpod_canvas_read", description: "Read active canvas" }] };
        }
        if (method === "resources/list") {
          return { resources: [{ uri: "designpod://canvas/active", name: "Active canvas" }] };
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
      loadConfig: async () => ({ url: "https://designpod.example.test", key: "k1" }),
      createClient: () => fakeClient,
      out: { write: (s: string) => outputs.push(s) },
    };

    expect(
      await main(["task", "create", "DesignPod", "--prompt-file", promptFile, "--json"], deps),
    ).toBe(0);
    expect(createdTasks[0]).toEqual({
      bot: "DesignPod",
      input: "从文件读取的多行创作需求",
      callback_url: undefined,
    });

    expect(await main(["mcp", "tools", "--json"], deps)).toBe(0);
    expect(await main(["canvas", "read", "--project", "proj-2", "--json"], deps)).toBe(0);
    expect(await main(["workflow", "match", "生成竞品日报", "--json"], deps)).toBe(0);
    expect(await main(["workflow", "run", "wf-1", "本周设计复盘", "--json"], deps)).toBe(0);
    expect(await main(["ds", "list", "--query", "Ceramic", "--json"], deps)).toBe(0);
    expect(await main(["inspiration", "motion", "scroll", "--json"], deps)).toBe(0);
    expect(await main(["mcp", "read", "designpod://canvas/active"], deps)).toBe(0);

    expect(mcpCalls.map((c) => c.method)).toEqual([
      "tools/list",
      "tools/call",
      "tools/call",
      "tools/call",
      "tools/call",
      "tools/call",
      "resources/read",
    ]);
    expect(mcpCalls[1]?.params).toEqual({
      name: "designpod_canvas_read",
      arguments: { action: "overview", project_id: "proj-2", include_raw_state: true },
    });
    expect(mcpCalls[2]?.params).toEqual({
      name: "designpod_workflow_read",
      arguments: { action: "match_intent", intent: "生成竞品日报" },
    });
    expect(mcpCalls[3]?.params).toEqual({
      name: "designpod_workflow_run",
      arguments: { action: "run", workflow_id: "wf-1", trigger_input: "本周设计复盘" },
    });
    expect(mcpCalls[4]?.params).toEqual({
      name: "designpod_design_system",
      arguments: { action: "list", query: "Ceramic" },
    });
    expect(mcpCalls[5]?.params).toEqual({
      name: "designpod_inspiration",
      arguments: { action: "search_motion", q: "scroll" },
    });
    expect(outputs.join("\n")).toContain("designpod_canvas_read");
  });
});
