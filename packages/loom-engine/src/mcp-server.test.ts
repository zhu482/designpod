import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoomDesignSystemStore } from "./design-system/store.js";
import { createLoomMcpServer } from "./mcp-server.js";
import { LoomWorkflowStore } from "./workflows/workflow-store.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-mcp-srv-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient teardown locks.
    }
  }
});

describe("Loom MCP Server (@designpod/mcp-server core)", () => {
  it("handles MCP JSON-RPC initialize, ping, tools/list, and exposes all 5 capability groups", async () => {
    const dataDir = makeTempDir();
    const server = createLoomMcpServer({ dataDir, spaceId: "space-mcp", agentId: "agent-mcp" });

    const initRes = await server.handleJsonRpc({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(initRes?.id).toBe(1);
    expect(initRes?.result).toMatchObject({
      protocolVersion: "2024-11-05",
      serverInfo: { name: "@designpod/mcp-server" },
    });

    const notifRes = await server.handleJsonRpc({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notifRes).toBeNull();

    const pingRes = await server.handleJsonRpc({ jsonrpc: "2.0", id: 2, method: "ping" });
    expect(pingRes?.result).toEqual({});

    const listRes = await server.handleJsonRpc({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    const tools = ((listRes?.result ?? {}) as { tools: Array<{ name: string }> }).tools;
    expect(tools).toHaveLength(6);
    const names = new Set(tools.map((t) => t.name));
    for (const expected of [
      "loom_canvas_query",
      "loom_canvas",
      "loom_library",
      "loom_media",
      "loom_workflow",
      "loom_inspiration",
    ]) {
      expect(names.has(expected)).toBe(true);
    }

    const badMethod = await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 4,
      method: "unknown/method",
    });
    expect(badMethod?.error?.code).toBe(-32601);
  });

  it("executes tools across Canvas, Library, Media, Workflows, Design Systems, and Inspiration via tools/call", async () => {
    const dataDir = makeTempDir();
    const server = createLoomMcpServer({ dataDir, spaceId: "space-mcp", agentId: "agent-mcp" });

    const callParsed = async (id: number, name: string, args: Record<string, unknown> = {}) => {
      const rpc = await server.handleJsonRpc({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      });
      const res = rpc?.result as { content: Array<{ text: string }>; isError?: boolean };
      return {
        isError: Boolean(res.isError),
        data: JSON.parse(res.content[0]!.text) as Record<string, unknown>,
      };
    };

    // 1. Canvas write, upsert, read
    const writeRes = await callParsed(10, "loom_canvas", {
      action: "write_file",
      path: "sources/text/brief.md",
      text: "# 品牌视觉简报\n主打极简胡桃木风格",
    });
    expect(writeRes.data.ok).toBe(true);

    const readFileRes = await callParsed(11, "loom_canvas_query", {
      action: "read_file",
      path: "sources/text/brief.md",
    });
    expect(readFileRes.data.content).toContain("胡桃木");

    const cardRes = await callParsed(12, "loom_canvas", {
      action: "upsert_card",
      title: "品牌简报卡",
      kind: "document",
      file_path: "sources/text/brief.md",
      content: "极简胡桃木风格",
    });
    expect(cardRes.data.ok).toBe(true);

    const canvasRes = await callParsed(13, "loom_canvas_query", { action: "overview" });
    expect(canvasRes.data.ok).toBe(true);
    const cards = (canvasRes.data.cards ?? []) as Array<{ id: string; title?: string }>;
    expect(cards.length).toBeGreaterThanOrEqual(1);

    const cardDetailRes = await callParsed(14, "loom_canvas_query", {
      action: "get_card",
      card_id: cards[0]!.id,
    });
    expect(cardDetailRes.data.ok).toBe(true);
    expect(
      String((cardDetailRes.data.card as Record<string, unknown> | undefined)?.content ?? ""),
    ).toContain("胡桃木");

    // 2. Personal Library save, overview & search
    const saveLibRes = await callParsed(20, "loom_library", {
      action: "save",
      path: "sources/text/brief.md",
      name: "极简胡桃木简报",
      tags: ["胡桃木", "极简"],
    });
    expect(saveLibRes.data.ok).toBe(true);

    const overviewRes = await callParsed(24, "loom_library", { action: "overview" });
    expect(overviewRes.data.ok).toBe(true);
    expect(overviewRes.data.totalAssets).toBe(1);

    const searchLibRes = await callParsed(21, "loom_library", {
      action: "search",
      query: "胡桃木",
      folder_id: "root",
      limit: 20,
    });
    expect(searchLibRes.data.ok).toBe(true);
    const savedHits = searchLibRes.data.hits as Array<{ assetId: string }>;
    expect(savedHits.length).toBe(1);

    const useLibRes = await callParsed(22, "loom_library", {
      action: "use",
      asset_id: savedHits[0]!.assetId,
      stage_to_workspace: true,
    });
    expect(useLibRes.data.ok).toBe(true);
    expect(typeof useLibRes.data.stagedPath).toBe("string");

    const emptyFolderLib = await callParsed(23, "loom_library", {
      action: "search",
      query: "胡桃木",
      folder_id: "nonexistent-folder",
    });
    expect((emptyFolderLib.data.hits as unknown[]).length).toBe(0);

    // 3. Media Engine
    const modelsRes = await callParsed(30, "loom_media", { action: "list_models", surface: "all" });
    expect(modelsRes.data.ok).toBe(true);
    const tasksRes = await callParsed(31, "loom_media", { action: "list_tasks" });
    expect(tasksRes.data.ok).toBe(true);

    // 4. Workflows list / get / match_intent
    const wfStore = new LoomWorkflowStore(join(dataDir, "loom-engine", "workflows", "space-mcp"));
    const chatWf = wfStore.create({
      name: "每日设计总结流",
      description: "自动输出每日复盘",
      nodes: [
        {
          id: "t1",
          kind: "trigger",
          title: "对话触发",
          position: { x: 60, y: 120 },
          config: { triggerType: "chat", scenario: "生成今日设计复盘简报" },
        },
        {
          id: "d1",
          kind: "artifact",
          title: "复盘文档",
          position: { x: 420, y: 120 },
          config: { kind: "document", title: "今日设计复盘", prompt: "{{input}}" },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "d1" }],
    });

    const wfList = await callParsed(40, "loom_workflow", { action: "list" });
    expect((wfList.data.workflows as unknown[]).length).toBeGreaterThanOrEqual(1);
    const wfGet = await callParsed(41, "loom_workflow", { action: "get", workflow_id: chatWf.id });
    expect((wfGet.data.workflow as { name: string }).name).toBe("每日设计总结流");
    const wfMatch = await callParsed(42, "loom_workflow", {
      action: "match_intent",
      intent: "帮我生成今日设计复盘简报",
    });
    expect((wfMatch.data.matches as Array<{ workflowId: string }>)[0]?.workflowId).toBe(chatWf.id);

    // 5. Design Systems split: custom in loom_library, official presets in loom_inspiration
    const dsStore = new LoomDesignSystemStore(
      join(dataDir, "loom-engine", "design-systems", "space-mcp"),
    );
    const dsCreated = dsStore.importMarkdown({
      name: "Warm Ceramic Studio",
      markdown:
        "# Warm Ceramic Studio\n\n温润陶瓷极简风格\n\n- Ground: `#FAF8F5`\n- Ink: `#1E1B18`",
    });
    const dsList = await callParsed(50, "loom_library", {
      action: "search",
      kind: "design_system",
      query: "Ceramic",
    });
    expect((dsList.data.designSystems as unknown[]).length).toBe(1);
    const dsFiltered = await callParsed(53, "loom_library", {
      action: "search",
      kind: "design_system",
      query: "Ceramic",
      tone: "light",
      color_hue: "neutral",
      font_style: "sans",
    });
    expect((dsFiltered.data.designSystems as unknown[]).length).toBe(1);
    const dsEmpty = await callParsed(54, "loom_library", {
      action: "search",
      kind: "design_system",
      query: "Ceramic",
      tone: "dark",
    });
    expect((dsEmpty.data.designSystems as unknown[]).length).toBe(0);
    const dsGet = await callParsed(51, "loom_library", {
      action: "get_design_system",
      asset_id: dsCreated.id,
    });
    expect((dsGet.data.asset as { name: string }).name).toBe("Warm Ceramic Studio");

    const officialDsRes = await callParsed(58, "loom_inspiration", {
      action: "search_design_systems",
      limit: 5,
    });
    expect(officialDsRes.data.ok).toBe(true);
    const officialDsItems = officialDsRes.data.assets as Array<{ id: string; isPreset: boolean }>;
    expect(officialDsItems.every((item) => item.isPreset)).toBe(true);

    const prevVisualFlag = process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
    delete process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
    const inspDisabledRes = await callParsed(52, "loom_inspiration", {
      action: "search_gallery",
      limit: 5,
    });
    expect(inspDisabledRes.isError).toBe(true);

    process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = "1";
    try {
      const inspRes = await callParsed(57, "loom_inspiration", {
        action: "search_gallery",
        limit: 5,
      });
      expect(inspRes.data.ok).toBe(true);
    } finally {
      if (prevVisualFlag === undefined) delete process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
      else process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = prevVisualFlag;
    }

    const inspWebRes = await callParsed(55, "loom_inspiration", {
      action: "search_web",
      platform: "web",
      tone: "light",
      limit: 5,
    });
    expect(inspWebRes.data.ok).toBe(true);

    // 6. Resources & Prompts
    const initRes = (await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 65,
      method: "initialize",
      params: {},
    })) as { result: { capabilities: Record<string, unknown> } };
    expect(initRes.result.capabilities).toHaveProperty("resources");
    expect(initRes.result.capabilities).toHaveProperty("prompts");

    const resList = (await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 66,
      method: "resources/list",
    })) as { result: { resources: Array<{ uri: string }> } };
    const uris = resList.result.resources.map((r) => r.uri);
    expect(uris).toContain("loom://canvas/state");
    expect(uris).toContain("loom://design-systems/index");
    expect(uris).toContain(`loom://design-systems/${dsCreated.id}`);
    expect(uris).toContain("loom://workflows/index");
    expect(uris).toContain("loom://diagnostics");

    const resRead = (await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 67,
      method: "resources/read",
      params: { uri: `loom://design-systems/${dsCreated.id}` },
    })) as { result: { contents: Array<{ text: string; mimeType: string }> } };
    expect(resRead.result.contents[0]?.mimeType).toBe("text/markdown");
    expect(resRead.result.contents[0]?.text).toContain("#FAF8F5");

    const diagRead = (await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 68,
      method: "resources/read",
      params: { uri: "loom://diagnostics" },
    })) as { result: { contents: Array<{ text: string }> } };
    expect(
      JSON.parse(diagRead.result.contents[0]!.text).counts.designSystems,
    ).toBeGreaterThanOrEqual(1);

    const promptList = (await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 69,
      method: "prompts/list",
    })) as { result: { prompts: Array<{ name: string }> } };
    expect(promptList.result.prompts.map((p) => p.name)).toContain("loom-create-webpage");

    const promptGet = (await server.handleJsonRpc({
      jsonrpc: "2.0",
      id: 70,
      method: "prompts/get",
      params: {
        name: "loom-create-webpage",
        arguments: { topic: "AI 设计工作台", design_system_id: dsCreated.id },
      },
    })) as { result: { messages: Array<{ content: { text: string } }> } };
    expect(promptGet.result.messages[0]?.content.text).toContain("AI 设计工作台");
    expect(promptGet.result.messages[0]?.content.text).toContain(dsCreated.id);

    // Ensure unknown tool errors cleanly
    const unknownTool = await callParsed(60, "loom_nonexistent");
    expect(unknownTool.isError).toBe(true);
  });
});
