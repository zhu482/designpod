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
  it("replaces DesignPod with DesignPod Guide across skills & turn instructions, and provides DesignPod MCP & Integrations", () => {
    const byName = new Map(BUILTIN_AGENT_SKILLS.map((s) => [s.name, s]));
    expect(byName.has("DesignPod")).toBe(false);

    const guide = byName.get("DesignPod Guide");
    expect(guide).toBeTruthy();
    expect(guide?.content).not.toContain("opendesignbot.dev");
    expect(guide?.content).toContain("设置 → 默认模型配置");
    expect(guide?.content).toContain("设置 → 服务商");
    expect(guide?.content).toContain("loom_list_media_models(include_diagnostics: true)");
    expect(guide?.content).toContain("loom_skill_marketplace");
    expect(guide?.content).toContain("@designpod/mcp-server");

    const mcpSkill = byName.get("DesignPod MCP & Integrations");
    expect(mcpSkill).toBeTruthy();
    expect(mcpSkill?.content).toContain("add_mcp_server");
    expect(mcpSkill?.content).toContain("@designpod/mcp-server");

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

  it("exposes non-secret workspaceDiagnostics from loom_list_media_models matching workspace-settings", async () => {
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
    const res = await runTool("loom_list_media_models", ctx, { surface: "all" });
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
    expect(listedNames.has("loom_use_library_asset")).toBe(true);
    expect(listedNames.has("loom_web_design_kit")).toBe(true);
    expect(listedNames.has("loom_browser_open")).toBe(false);
    expect(listedNames.has("generate_image")).toBe(false);
    expect(listedNames.has("generate_video")).toBe(false);
    expect(CORE_BUILTIN_TOOL_NAMES.size).toBeGreaterThan(20);
    expect(DESIGNPOD_TOOL_NAMES.length).toBeGreaterThanOrEqual(30);
    expect(loomTools.length).toBe(DESIGNPOD_TOOL_NAMES.length);
  });

  const TOOL_ROUTING_CASES: Array<[label: string, query: string, expectedTool: string]> = [
    ["Project list", "列出画布项目 list projects", "loom_list_projects"],
    ["Project brief & meta", "项目简报待办和交付物 manage project", "loom_manage_project"],
    [
      "Table patch & card tools",
      "修改表格单元格版本历史 bind storyboard loom_card_tools",
      "loom_card_tools",
    ],
    ["Export artifact PPTX/PDF", "导出 PPTX PDF 演示文稿 export", "loom_export_artifact"],
    ["Video clip timeline edit", "视频剪辑时间轴裁剪字幕 edit clip", "loom_edit_clip"],
    [
      "List media models & diagnostics",
      "诊断生图模型和CLI就绪状态 media models",
      "loom_list_media_models",
    ],
    ["Media task queue tracking", "查询生图视频音乐任务进度 media tasks", "loom_media_tasks"],
    [
      "Save deliverable to library",
      "把成品保存到个人创作资料库 save library asset",
      "loom_save_library_asset",
    ],
    [
      "Library folders/lineage/AI analyze",
      "资料库文件夹血缘AI打标分析 manage library",
      "loom_manage_library",
    ],
    [
      "List/match workflows & presets",
      "列出工作流意图匹配与官方预设 list workflows",
      "loom_list_workflows",
    ],
    [
      "Run/approve/rerun/cancel workflow",
      "启动工作流审批通过单步重跑取消 run workflow",
      "loom_run_workflow",
    ],
    ["Bot skill assignment", "给助手分配开关本地技能 bot skills", "loom_bot_skills"],
    [
      "Official skill marketplace",
      "搜索预览并安装官方技能市场 skill marketplace",
      "loom_skill_marketplace",
    ],
    [
      "Offline Figma .fig import",
      "导入 Figma .fig 文件解析图层 Token import figma",
      "loom_import_figma",
    ],
    [
      "External notifications",
      "查看飞书钉钉企微通知渠道并推送消息 notification",
      "loom_notification",
    ],
    ["Assistant creative habits", "查看确认助手创作习惯和默认画幅 habits", "loom_habits"],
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
    ["DesignPod Canvas", /画布|卡片|连线/],
    ["DesignPod Media", /生图|视频|音乐/],
    ["DesignPod Visual Direction", /海报|Banner|3D图标|字效|IP/],
    ["DesignPod Library", /资料库|血缘|打标/],
    ["DesignPod Web Design", /网页|落地页|原型/],
    ["DesignPod UI Craft", /质感|去AI味|微交互/],
    ["DesignPod Motion Craft", /动效|视差|弹簧/],
    ["DesignPod SVG Craft", /SVG|图标|插画/],
    ["DesignPod Slides", /演示文稿|PPT|幻灯片/],
    ["DesignPod Design Review", /评审|走查|诊断/],
    ["DesignPod Storyboard", /分镜|角色绑定|出图/],
    ["DesignPod Brief & Compare", /需求拆解|对比|决策/],
    ["DesignPod Browser", /浏览器|采集/],
    ["DesignPod Web QA", /质检|体验测试/],
    ["DesignPod Skill Creator", /本地技能|技能分配/],
    ["DesignPod Skill Market", /技能市场|安装/],
    ["DesignPod Workflow Creator", /工作流|画布转工作流|重跑/],
    ["DesignPod Document", /长文档|PRD|研报/],
    ["DesignPod Whiteboard", /白板|关系图|架构/],
    ["DesignPod Table", /表格|CSV/],
    ["DesignPod Video Edit", /视频剪辑|时间轴/],
    ["DesignPod Music & Sound", /AI音乐|配乐|音效/],
    ["DesignPod Design System", /设计系统|审计|导出/],
    ["DesignPod Inspiration", /灵感广场|品牌灵感/],
    ["DesignPod Daily Report", /每日设计日报|AI日报/],
    ["DesignPod Figma", /Figma|导入|规范/],
    ["DesignPod Team & Delegation", /多助手|子代理|群聊/],
    ["DesignPod Automation & Routines", /定时任务|通知渠道|创作习惯/],
    ["DesignPod MCP & Integrations", /MCP|接入/],
  ];

  it.each(SKILL_TRIGGER_CASES)(
    "ensures built-in skill [%s] has crisp bilingual triggers and clean isolation",
    (skillName, expectedCueRegex) => {
      const skill = BUILTIN_AGENT_SKILLS.find((s) => s.name === skillName);
      expect(skill).toBeTruthy();
      expect(expectedCueRegex.test(skill!.description)).toBe(true);
      expect(/[A-Za-z]/.test(skill!.description)).toBe(true);
      expect(skill!.content).not.toContain("opendesignbot.dev");
    },
  );

  it("ensures every built-in skill name is unique and DESIGNPOD_STUDIO_SYSTEM_PROMPT covers core entrypoints", () => {
    const names = BUILTIN_AGENT_SKILLS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_generate_artifact");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_design_system");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_skill_marketplace");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_notification");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_habits");
  });
});
