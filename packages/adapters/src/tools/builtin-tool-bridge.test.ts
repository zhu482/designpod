import type { ConnectorTool } from "@opendesignbot/adapter-kit";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_AGENT_TOOL_NAMES,
  selectBuiltinToolsForRun,
} from "../runs/tools/run-tool-selection.js";
import { describeToolActivity } from "../runtime/pi/tools/pi-runtime-tools.js";
import { FIND_TOOL, USE_TOOL } from "./builtin.tool-definition.js";
import { CORE_BUILTIN_TOOL_NAMES, findTools, partitionTools } from "./builtin-tool-bridge.js";

const find = async (
  deferred: ConnectorTool[],
  args: Record<string, unknown>,
  reasons?: Record<string, string>,
) => (await findTools({ deferred }, args, reasons)).result;

const ownerChat = selectBuiltinToolsForRun({
  graphicalToolsAllowed: false,
  groupId: null,
  trigger: "user",
  semanticMemoryEnabled: false,
  historyRetrievalEnabled: true,
  messagingChannelRun: false,
  fleetManagement: true,
  followUpFromUser: true,
});

const definitionBytes = (tools: typeof ownerChat) =>
  Buffer.byteLength(
    JSON.stringify(
      tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    ),
  );

describe("built-in tool bridge", () => {
  it("lists a pinned tool set within a byte budget on an owner chat run", () => {
    const { listed, deferred } = partitionTools(ownerChat);
    expect(listed.map((tool) => tool.name).sort()).toEqual([
      "ask_user",
      "attach_file",
      "connect_app",
      "find_tool",
      "list_files",
      "loom_browser",
      "loom_design_system",
      "loom_edit_canvas",
      "loom_generate_artifact",
      "loom_generate_media",
      "loom_inspiration",
      "loom_read_canvas",
      "loom_read_file",
      "loom_save_workflow",
      "loom_search_library_assets",
      "loom_upsert_canvas_card",
      "loom_use_library_asset",
      "loom_user_chrome",
      "loom_write_file",
      "message_bot",
      "message_user",
      "read_file",
      "read_history",
      "remember",
      "request_secret",
      "request_takeover",
      "run_subagent",
      "schedule_create",
      "schedule_list",
      "search_history",
      "shell",
      "skill_read",
      "update_bot",
      "use_tool",
      "web_fetch",
      "web_search",
      "write_file",
    ]);
    // Core Loom canvas/creation/library/design-system/browser tools + high-frequency daily tools stay eager;
    // low-frequency specialty tools (asset staging/management, preferences, email) defer to find_tool.
    expect(definitionBytes(listed)).toBeLessThanOrEqual(68_000);
    expect(deferred.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "render_plot",
        "create_space",
        "generate_secret",
        "scratchpad_add",
        "loom_browser_open",
        "loom_browser_snapshot",
        "loom_browser_act",
        "loom_browser_collect",
        "update_preferences",
      ]),
    );
  });

  it("names only real built-ins as core", () => {
    for (const name of CORE_BUILTIN_TOOL_NAMES) expect(BUILTIN_AGENT_TOOL_NAMES).toContain(name);
  });

  it("hides sandbox-only tools when sandboxAvailable is false while keeping Loom and web tools", () => {
    const noSandbox = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      pageBrowserAllowed: false,
      sandboxAvailable: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
      historyRetrievalEnabled: true,
    });
    const names = new Set(noSandbox.map((tool) => tool.name));
    for (const removed of [
      "shell",
      "read_file",
      "write_file",
      "render_plot",
      "list_files",
      "attach_file",
      "open_path",
      "launch_app",
      "request_takeover",
      "computer_observe",
      "computer_act",
      "browser_navigate",
      "browser_snapshot",
      "browser_act",
    ]) {
      expect(names.has(removed)).toBe(false);
    }
    for (const kept of [
      "loom_read_canvas",
      "loom_write_file",
      "loom_browser",
      "loom_user_chrome",
      "web_search",
      "web_fetch",
    ]) {
      expect(names.has(kept)).toBe(true);
    }
    const partitioned = partitionTools(noSandbox);
    const listedNames = new Set(partitioned.listed.map((t) => t.name));
    expect(listedNames.has("loom_browser")).toBe(true);
    expect(listedNames.has("loom_browser_open")).toBe(false);
  });

  it("exposes user computer screen tools directly when a desktop with screen control is paired", () => {
    const paired = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
      userComputer: true,
      userComputerScreen: true,
    });
    const { listed, deferred } = partitionTools(paired);
    expect(listed.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "user_computer_list",
        "user_computer_shell",
        "user_computer_observe",
        "user_computer_act",
      ]),
    );
    expect(deferred.map((tool) => tool.name)).not.toEqual(
      expect.arrayContaining(["user_computer_observe", "user_computer_act"]),
    );
  });

  it("lists every tool when none is deferred", () => {
    const core = ownerChat.filter((tool) => CORE_BUILTIN_TOOL_NAMES.has(tool.name));
    expect(partitionTools(core)).toEqual({ listed: core, deferred: [] });
  });

  it("offers search when paid services are enabled and there are no deferred tools", () => {
    const paidTool = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
      paidServicesEnabled: true,
    }).filter((tool) => tool.name === "service_call");
    expect(partitionTools(paidTool).listed.map((tool) => tool.name)).toEqual([
      "service_call",
      FIND_TOOL,
    ]);
  });

  it("names deferred tools by area in find_tool, without schemas", () => {
    const { listed, deferred } = partitionTools(ownerChat);
    const description = listed.find((tool) => tool.name === FIND_TOOL)!.description;
    for (const tool of deferred) expect(description).toContain(tool.name);
    expect(description).toContain("secrets:\n");
    expect(description).not.toContain("inputSchema");
    expect(listed.some((tool) => tool.name === USE_TOOL)).toBe(true);
  });

  it("finds exact names and ranks a query over names, descriptions and parameters", async () => {
    const { deferred } = partitionTools(ownerChat);
    const plot = await find(deferred, { names: ["render_plot", "shell", "nope"] });
    expect(plot.tools.map((tool) => tool.name)).toEqual(["render_plot"]);
    expect(plot.tools[0]!.inputSchema).toEqual(
      deferred.find((tool) => tool.name === "render_plot")!.inputSchema,
    );
    expect(plot.unknown).toEqual(["shell", "nope"]);

    const names = async (query: string) =>
      (await find(deferred, { query })).tools.map((tool) => tool.name);
    expect(await names("chart")).toContain("render_plot");
    expect((await names("new space"))[0]).toBe("create_space");
    expect((await names("generate password"))[0]).toBe("generate_secret");
    expect((await names("scratchpad add"))[0]).toBe("scratchpad_add");
    expect((await names("scratchpad")).length).toBe(3);
    expect(await find(deferred, { query: "zzzz" })).toMatchObject({
      tools: [],
      hint: expect.any(String),
    });
  });

  it("never finds a tool the bot turned off", async () => {
    const { listed, deferred } = partitionTools(
      selectBuiltinToolsForRun({
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: "user",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
        disabledBuiltinTools: ["render_plot"],
      }),
    );
    expect(await find(deferred, { names: ["render_plot"] })).toMatchObject({
      tools: [],
      unknown: ["render_plot"],
    });
    expect(listed.find((tool) => tool.name === FIND_TOOL)!.description).not.toContain(
      "render_plot",
    );
  });

  it("reports unavailable built-in reasons in find_tool without leaking prototype keys", async () => {
    const { deferred } = partitionTools(
      selectBuiltinToolsForRun({
        graphicalToolsAllowed: false,
        groupId: null,
        trigger: "routine",
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
      }),
    );
    const reason = "schedule_update is not available in routine runs.";
    const reasons = { schedule_update: reason, render_plot: "stale reason" };

    const onlyUnavailable = await find(deferred, { names: ["schedule_update"] }, reasons);
    expect(onlyUnavailable).toEqual({
      tools: [],
      unavailable: { schedule_update: reason },
    });

    const mixed = await find(
      deferred,
      { names: ["render_plot", "schedule_update", "nope", "toString"] },
      reasons,
    );
    expect(mixed.tools.map((tool) => tool.name)).toEqual(["render_plot"]);
    expect(mixed.unavailable).toEqual({ schedule_update: reason });
    expect(mixed.unknown).toEqual(["nope", "toString"]);
    expect(mixed).not.toHaveProperty("hint");

    const byQuery = await find(deferred, { query: "SCHEDULE_UPDATE" }, reasons);
    expect(byQuery.unavailable).toEqual({ schedule_update: reason });
  });

  it("shows the real tool as activity", () => {
    expect(
      describeToolActivity(USE_TOOL, { name: "create_space", arguments: { name: "Finance" } }),
    ).toBe("Creating space: Finance");
  });
});

describe("bridge tool definitions", () => {
  it("renders find_tool with the deferred names by area, and use_tool", () => {
    const tool = (name: string) => ({ name, description: name, inputSchema: { type: "object" } });
    const { listed } = partitionTools([tool("shell"), tool("list_secrets"), tool("render_plot")]);
    expect(listed.slice(1)).toEqual([
      {
        name: "find_tool",
        description:
          "Find tools, apps and paid services by name or query. Each result's next is the tool to call.\nmedia:\n  render_plot\nsecrets:\n  list_secrets",
        inputSchema: {
          type: "object",
          properties: {
            names: { type: "array", items: { type: "string" }, maxItems: 5 },
            query: { type: "string", maxLength: 200, description: "Words describing the task" },
          },
        },
        readOnly: true,
      },
      {
        name: "use_tool",
        description: "Run a tool returned by find_tool this turn.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string" },
            arguments: { type: "object", description: "Arguments matching its parameters" },
          },
          required: ["name", "arguments"],
        },
      },
    ]);
  });
});
