import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DESIGNPOD_TOOL_NAMES, loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { BUILTIN_AGENT_SKILLS } from "../../tools/builtin-skills.prompt.js";
import {
  CORE_BUILTIN_TOOL_NAMES,
  findBuiltinTools,
  partitionTools,
} from "../../tools/builtin-tool-bridge.js";
import type { RunContext } from "../assembly/run-context.js";
import {
  DESIGNPOD_STUDIO_SYSTEM_PROMPT,
  userTurnInstructions,
} from "../assembly/run-instructions.prompt.js";
import type { ToolCall } from "./run-tool-gate.js";
import { selectBuiltinToolsForRun } from "./run-tool-selection.js";
import { loomToolHandlers } from "./run-tools-loom.js";

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-m11-eval-"));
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

function fakeContext(dataDir: string): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId: "space-m11", userId: "user-m11" },
    bot: { id: "bot-m11" },
    thread: { groupId: null },
  } as unknown as RunContext;
}

async function runTool(
  name: keyof typeof loomToolHandlers,
  ctx: RunContext,
  args: Record<string, unknown>,
) {
  let output: unknown;
  const call: ToolCall = {
    name,
    args,
    finish(result: unknown) {
      output = result;
      return result as never;
    },
  } as unknown as ToolCall;
  await loomToolHandlers[name]!(ctx, call);
  return output as Record<string, unknown>;
}

const definitionBytes = (
  tools: ReadonlyArray<{ name: string; description: string; inputSchema: unknown }>,
) =>
  Buffer.byteLength(
    JSON.stringify(
      tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    ),
  );

describe("Module 11: DesignPod Guide, MCP & Integrations, and Workspace/Provider Diagnostics", () => {
  it("replaces DesignPod with DesignPod Guide across skills & turn instructions, covering MCP server setup", () => {
    const byName = new Map(BUILTIN_AGENT_SKILLS.map((s) => [s.name, s]));
    expect(byName.has("DesignPod")).toBe(false);

    const guide = byName.get("DesignPod Guide");
    expect(guide).toBeTruthy();
    expect(guide?.content).not.toContain("designpod.cc");
    expect(guide?.content).toContain("设置 → 默认模型配置");
    expect(guide?.content).toContain("设置 → 服务商");
    expect(guide?.content).toContain(
      'loom_media(action: "list_models", include_diagnostics: true)',
    );
    expect(guide?.content).toContain("loom_skills");
    expect(guide?.content).toContain("@designpod/mcp-server");
    expect(guide?.content).toContain("connect_app");

    const blocks = userTurnInstructions({
      botInstructions: "You help users design products.",
      agentSkillsLine: "Available skills: DesignPod Guide",
      hasHistoricalContext: false,
      historyRetrievalEnabled: false,
      computerInstruction: undefined,
      pageBrowserAllowed: false,
      workspaceInstruction: undefined,
      agentEnvironmentInstruction: undefined,
      botDirectory: undefined,
      pluginLine: undefined,
      taughtSkillsLine: undefined,
      groupContext: undefined,
      messagingContext: undefined,
      redactedMemoryContext: undefined,
      redactedScratchpadContext: undefined,
      redactedTicketContext: undefined,
      replyGuidance: "Keep replies crisp.",
    })
      .filter((b): b is string => Boolean(b))
      .join("\n");

    expect(blocks).toContain("DesignPod Guide");
    expect(blocks).not.toContain("DesignPod skill");
  });

  it("exposes non-secret workspaceDiagnostics from loom_media(list_models) matching workspace-settings", async () => {
    const dataDir = makeDataDir();
    const settingsDir = join(dataDir, "loom", "workspace-settings");
    mkdirSync(settingsDir, { recursive: true });
    writeFileSync(
      join(settingsDir, "space-m11.json"),
      JSON.stringify({
        mediaOverrides: {
          enabled: true,
          defaultImageModel: "custom-img-1",
          fallbackImageModels: ["backup-img-2"],
        },
        browserProfiles: {
          defaultBrowser: "user_chrome",
          userChromeCdp: "http://127.0.0.1:9222",
          isolationMode: "shared",
        },
        botDefaults: {
          replyMode: "messages",
          computerMode: "dedicated",
          notifyOnFinish: false,
          dailyCheckIns: true,
        },
      }),
    );

    const ctx = fakeContext(dataDir);
    const res = await runTool("loom_media", ctx, { action: "list_models", surface: "all" });
    expect(res.ok).toBe(true);
    const diag = res.workspaceDiagnostics as {
      surfaceReadiness: {
        image: { ready: boolean };
        video: { ready: boolean };
        music: { ready: boolean };
      };
      cliProviders: { codex: { available: boolean }; grok: { available: boolean } };
      mediaOverrides: { enabled: boolean; defaultImageModel: string | null };
      browserPolicy: { defaultBrowser: string; isolationMode: string; hasUserChromeCdp: boolean };
      botDefaults: {
        replyMode: string;
        computerMode: string;
        notifyOnFinish: boolean;
        dailyCheckIns: boolean;
      };
      counts: {
        notificationChannels: number;
        workflows: number;
        designSystems: number;
        personalAssets: number;
      };
    };
    expect(diag).toBeTruthy();
    expect(typeof diag.surfaceReadiness.image.ready).toBe("boolean");
    expect(typeof diag.cliProviders.codex.available).toBe("boolean");
    expect(diag.mediaOverrides.enabled).toBe(true);
    expect(diag.mediaOverrides.defaultImageModel).toBe("custom-img-1");
    expect(diag.browserPolicy.defaultBrowser).toBe("user_chrome");
    expect(diag.browserPolicy.hasUserChromeCdp).toBe(true);
    expect(diag.botDefaults.replyMode).toBe("messages");
    expect(diag.botDefaults.dailyCheckIns).toBe(true);
    expect(typeof diag.counts.workflows).toBe("number");
  });
});

describe("Module 11 (#64): 50-Case AI Capability Routing & Anti-Regression Evaluation", () => {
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
  const { listed, deferred } = partitionTools(ownerChat);

  it("enforces Tier-1 <= 68KB byte budget, unified browser consolidation, and zero legacy media conflict", () => {
    const bytes = definitionBytes(listed);
    expect(bytes).toBeLessThanOrEqual(68_000);

    const listedNames = new Set(listed.map((t) => t.name));
    expect(listedNames.has("loom_browser")).toBe(true);
    expect(listedNames.has("loom_user_chrome")).toBe(true);
    expect(listedNames.has("loom_inspiration")).toBe(true);
    expect(listedNames.has("loom_library")).toBe(true);
    expect(listedNames.has("loom_canvas_query")).toBe(true);
    expect(listedNames.has("loom_webpage")).toBe(true);
    expect(listedNames.has("loom_slides")).toBe(true);
    expect(listedNames.has("loom_media")).toBe(true);
    expect(listedNames.has("loom_workflow")).toBe(true);
    expect(listedNames.has("loom_canvas")).toBe(true);
    expect(listedNames.has("generate_image")).toBe(false);
    expect(listedNames.has("generate_video")).toBe(false);
    expect(CORE_BUILTIN_TOOL_NAMES.size).toBeGreaterThan(20);
    expect(DESIGNPOD_TOOL_NAMES.length).toBeGreaterThanOrEqual(18);
    expect(loomTools.length).toBe(DESIGNPOD_TOOL_NAMES.length);
  });

  const TOOL_ROUTING_CASES: Array<[label: string, query: string, expectedTool: string]> = [
    [
      "Document & table edit/export",
      "长文档 表格编辑 导出 PDF CSV JSON doc table export",
      "loom_doc",
    ],
    ["Pure ZH document export", "长文档 导出 PDF", "loom_doc"],
    ["Pure ZH table patch", "表格 精准编辑 CSV", "loom_doc"],
    ["Video clip timeline edit", "视频剪辑时间轴裁剪字幕 clip", "loom_clip"],
    ["Pure ZH video clip edit", "视频剪辑 时间轴 成片导出", "loom_clip"],
    ["Storyboard planning & shots", "分镜脚本角色绑定批量出图 storyboard", "loom_storyboard"],
    ["Pure ZH storyboard", "分镜脚本 批量出图", "loom_storyboard"],
    ["Bot skill assignment", "给助手分配开关本地技能 bot skills", "loom_skills"],
    ["Official skill marketplace", "搜索预览并安装官方技能市场 skill marketplace", "loom_skills"],
    ["Pure ZH official skill market", "官方技能市场 搜索 安装", "loom_skills"],
    [
      "External notifications",
      "查看飞书钉钉企微通知渠道并推送消息 notification",
      "loom_notification",
    ],
    ["Pure ZH notification push", "飞书 钉钉 通知渠道 推送", "loom_notification"],
    ["Assistant creative habits", "查看确认助手创作习惯和默认画幅 habits", "loom_habits"],
    ["Pure ZH creative habits", "创作习惯 默认画幅 导出格式", "loom_habits"],
    ["Create custom local skill", "自建保存一条新技能 skill_create", "skill_create"],
    ["Update custom local skill", "修改本地技能内容 skill_update", "skill_update"],
    ["Connect external MCP server", "连接配置外部 MCP 服务 add_mcp_server", "add_mcp_server"],
    ["Create recurring routine", "创建每早定时巡检或更新 schedule_update", "schedule_update"],
    ["Spawn specialist teammate bot", "新建专属团队助手 spawn_bot", "spawn_bot"],
    ["Delegate / handoff to teammate", "工作交接给另一个助手 handoff_to_bot", "handoff_to_bot"],
  ];

  it.each(TOOL_ROUTING_CASES)(
    "routes colloquial query [%s] -> %s",
    (_label, query, expectedTool) => {
      const hits = findBuiltinTools(deferred, { query });
      expect(hits.map((h) => h.name)).toContain(expectedTool);
    },
  );

  const SKILL_TRIGGER_CASES: Array<[skillName: string, expectedCueRegex: RegExp]> = [
    ["DesignPod Guide", /指南|菜单|模型|排错/],
    ["DesignPod Web Design", /网页|落地页|原型/],
    ["DesignPod App Design", /软件|应用|后台|移动端/],
    ["DesignPod UI Craft", /质感|去AI味|微交互/],
    ["DesignPod Motion Craft", /动效|视差|弹簧/],
    ["DesignPod SVG Craft", /SVG|图标|图表|图解/],
    ["DesignPod Slides", /演示文稿|PPT|幻灯片/],
    ["DesignPod Design Review", /评审|走查|诊断/],
    ["DesignPod Browser", /浏览器|采集/],
    ["DesignPod Web QA", /质检|体验测试/],
    ["DesignPod Skill Creator", /本地技能|技能分配|技能市场/],
    ["DesignPod Workflow Creator", /工作流|画布转工作流|重跑/],
    ["DesignPod Whiteboard", /白板|关系图|架构/],
    ["DesignPod Music & Sound", /AI音乐|配乐|音效/],
    ["DesignPod Figma", /Figma|导入|规范/],
  ];

  it.each(SKILL_TRIGGER_CASES)(
    "ensures built-in skill [%s] has crisp bilingual triggers and clean isolation",
    (skillName, expectedCueRegex) => {
      const skill = BUILTIN_AGENT_SKILLS.find((s) => s.name === skillName);
      expect(skill).toBeTruthy();
      expect(expectedCueRegex.test(skill!.description)).toBe(true);
      expect(/[A-Za-z]/.test(skill!.description)).toBe(true);
      expect(skill!.content).not.toContain("designpod.cc");
    },
  );

  it("ensures every built-in skill name is unique and DESIGNPOD_STUDIO_SYSTEM_PROMPT covers core entrypoints", () => {
    const names = BUILTIN_AGENT_SKILLS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_webpage");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_slides");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_library");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_inspiration");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_skills");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_workflow");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_notification");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_habits");
  });
});
