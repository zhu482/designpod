import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSkillMd } from "@designpod/core";
import {
  readLoomBotDisabledSkillsSync,
  writeLoomBotDisabledSkillsSync,
} from "@designpod/studio-engine/lifecycle-cleanup";
import { officialSkillFilesPath } from "@designpod/studio-engine/official-skills-mirror";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runOneShotModelPrompt } from "../../models/model-oneshot.js";
import { DESIGNPOD_TOOL_NAMES, loomTools } from "../../tools/builtin-loom.tool-definition.js";
import { BUILTIN_AGENT_SKILLS } from "../../tools/builtin-skills.prompt.js";
import {
  CORE_BUILTIN_TOOL_NAMES,
  findBuiltinTools,
  partitionTools,
} from "../../tools/builtin-tool-bridge.js";
import type { RunContext } from "../assembly/run-context.js";
import { DESIGNPOD_STUDIO_SYSTEM_PROMPT } from "../assembly/run-instructions.prompt.js";
import type { ToolCall } from "./run-tool-gate.js";
import { selectBuiltinToolsForRun } from "./run-tool-selection.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";
import { taskTools } from "./run-tools-tasks.js";

vi.mock("../../models/model-oneshot.js", () => ({
  runOneShotModelPrompt: vi.fn(async (inputOrModel: unknown, maybeInput?: { prompt?: string }) => {
    const prompt =
      typeof maybeInput?.prompt === "string"
        ? maybeInput.prompt
        : typeof (inputOrModel as { prompt?: string })?.prompt === "string"
          ? (inputOrModel as { prompt?: string }).prompt!
          : "";
    if (prompt.includes("aiTags") || prompt.includes("JSON")) {
      return JSON.stringify({
        description: "极简咖啡品牌主视觉方案文档",
        style: "极简暖白编辑风",
        usage: "品牌官网与发布会主视觉",
        aiTags: ["咖啡", "极简", "主视觉"],
      });
    }
    return "Minimalist sunlit ceramic coffee cup on warm stone table, soft morning shadows, 35mm editorial photography";
  }),
}));

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-m57-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows/macOS SQLite file lock teardown errors.
    }
  }
});

type SkillRow = {
  id: string;
  spaceId: string;
  userId: string;
  name: string;
  description: string;
  content: string;
  source: string;
  organizationId: string | null;
  allSpaces: boolean;
  availableIn: unknown[];
  files?: unknown;
  createdAt: Date;
  updatedAt: Date;
};

function makeMockPrisma(
  initialSkills: SkillRow[] = [],
  botIdsInSpace: string[] = ["bot-m57", "bot-other"],
) {
  const rows = [...initialSkills];
  const matchesWhere = (row: SkillRow, where: Record<string, unknown> | undefined): boolean => {
    if (!where) return true;
    if ("organizationId" in where && where.organizationId === null && row.organizationId)
      return false;
    if ("spaceId" in where && typeof where.spaceId === "string" && row.spaceId !== where.spaceId)
      return false;
    if ("userId" in where && typeof where.userId === "string" && row.userId !== where.userId)
      return false;
    if ("allSpaces" in where && where.allSpaces === true && !row.allSpaces) return false;
    if ("availableIn" in where) return false;
    if ("organization" in where) return false;
    if (Array.isArray(where.OR)) {
      return where.OR.some((branch) => matchesWhere(row, branch as Record<string, unknown>));
    }
    return true;
  };

  return {
    rows,
    client: {
      agentSkill: {
        findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) =>
          rows.filter((r) => matchesWhere(r, where)).map((r) => ({ ...r })),
        ),
        findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
          const hit = rows.find((r) => (!where?.id || r.id === where.id) && matchesWhere(r, where));
          return hit ? { ...hit } : null;
        }),
        create: vi.fn(async ({ data }: { data: Partial<SkillRow> }) => {
          const row: SkillRow = {
            id: `user-skill-${rows.length + 1}`,
            spaceId: String(data.spaceId ?? "space-m57"),
            userId: String(data.userId ?? "user-m57"),
            name: String(data.name ?? ""),
            description: String(data.description ?? ""),
            content: String(data.content ?? ""),
            files: data.files,
            source: String(data.source ?? "user"),
            organizationId: null,
            allSpaces: false,
            availableIn: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          rows.push(row);
          return { ...row };
        }),
      },
      bot: {
        findFirst: vi.fn(async ({ where }: { where: { id: string; spaceId: string } }) =>
          where.spaceId === "space-m57" && botIdsInSpace.includes(where.id)
            ? { id: where.id }
            : null,
        ),
      },
    },
  };
}

function fakeContext(
  dataDir: string,
  options: { withModel?: boolean; prisma?: unknown } = {},
): RunContext {
  const { withModel = true, prisma } = options;
  return {
    deps: {
      dataDir,
      prisma: prisma ?? makeMockPrisma().client,
    },
    run: { spaceId: "space-m57", userId: "user-m57" },
    bot: { id: "bot-m57" },
    thread: { groupId: null },
    ...(withModel
      ? { runModel: { provider: "openai", id: "gpt-4o-mini", apiKey: "test-key" } }
      : {}),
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

describe("Module 5: skills isolation, unified loom_skills & bilingual triggers", () => {
  it("rejects a temporary skill by its canonical disabled name even when read by title", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const skill = {
      name: "studio",
      title: "Photo studio",
      content: buildSkillMd({ name: "vendor", description: "Photos", body: "Light" }),
    };
    ctx.source = { ...ctx.source, inlineSkills: [skill] };
    writeLoomBotDisabledSkillsSync(dataDir, ctx.run.spaceId, ctx.bot.id, [skill.name]);
    const call = { name: "skill_read", args: { name: skill.title } } as unknown as ToolCall;
    const result = await taskTools.skill_read!(ctx, call);
    expect(result).toMatchObject({
      ok: false,
      error: 'Skill "studio" is disabled for this assistant.',
    });
  });

  it("installs gracefully when companion references are unpublished, and reads them when present", async () => {
    const dataDir = makeDataDir();
    const db = makeMockPrisma();
    const ctx = fakeContext(dataDir, { prisma: db.client });
    const dir = join(dataDir, "loom-engine", "official-skills-cache");
    mkdirSync(join(dir, "md"), { recursive: true });
    const skill = {
      name: "poster",
      title: "海报",
      content: buildSkillMd({
        name: "vendor",
        description: "Poster",
        body: "Load references/layout.md and see other/references/external.md.",
      }),
    };
    writeFileSync(
      join(dir, "index.json"),
      JSON.stringify({ items: [{ slug: skill.name, title: skill.title, public: true }] }),
    );
    writeFileSync(join(dir, "md", "poster.md"), skill.content);

    // Without a published companion bundle, install still succeeds cleanly (graceful fallback)
    const fallbackDb = makeMockPrisma();
    const fallbackCtx = fakeContext(dataDir, { prisma: fallbackDb.client });
    expect(
      await runTool("loom_skills", fallbackCtx, {
        action: "install",
        slug: skill.name,
        confirm: true,
      }),
    ).toMatchObject({ ok: true, name: skill.name, installed: true });
    expect(fallbackDb.rows[0]?.files).toBeUndefined();

    // Once the companion bundle is published, both inline and installed reads return the reference
    const file = "references/layout.md";
    const files = { [file]: "Use a grid." };
    writeFileSync(
      join(dir, officialSkillFilesPath(skill.name, skill.content)),
      JSON.stringify({ ...files, "unexpected.md": "ignored" }),
    );
    ctx.source = { ...ctx.source, inlineSkills: [skill] };
    ctx.state = { ...ctx.state, reply: {} as RunContext["state"]["reply"] };
    const read = (name: string) =>
      taskTools.skill_read!(ctx, { args: { name, file } } as unknown as ToolCall);
    expect(await read(skill.title)).toMatchObject({ content: files[file], source: "inline" });
    expect(db.rows).toHaveLength(0);
    expect(
      await runTool("loom_skills", ctx, { action: "install", slug: skill.name, confirm: true }),
    ).toMatchObject({ name: skill.name, installed: true });
    expect(db.rows[0]?.files).toEqual(files);
    ctx.source = { ...ctx.source, inlineSkills: [] };
    expect(await read(skill.name)).toMatchObject({ content: files[file] });
    expect(
      await runTool("loom_skills", ctx, { action: "install", slug: skill.name, confirm: true }),
    ).toMatchObject({ alreadyInstalled: true });
    expect(db.rows).toHaveLength(1);
  });

  it("installs oversized (>40 reference) skills without failing and reads references on demand", async () => {
    const dataDir = makeDataDir();
    const db = makeMockPrisma();
    const ctx = fakeContext(dataDir, { prisma: db.client });
    const dir = join(dataDir, "loom-engine", "official-skills-cache");
    mkdirSync(join(dir, "md"), { recursive: true });
    const refNames = Array.from({ length: 45 }, (_, i) => `references/ref-${i + 1}.md`);
    const markdown = buildSkillMd({
      name: "vendor-diagram",
      description: "Large diagram kit",
      body: refNames.map((r) => `See ${r}`).join("\n"),
    });
    const bundle = Object.fromEntries(refNames.map((r) => [r, `Content for ${r}`]));
    writeFileSync(
      join(dir, "index.json"),
      JSON.stringify({ items: [{ slug: "big-diagram", title: "Big Diagram", public: true }] }),
    );
    writeFileSync(join(dir, "md", "big-diagram.md"), markdown);
    writeFileSync(
      join(dir, officialSkillFilesPath("big-diagram", markdown)),
      JSON.stringify(bundle),
    );
    ctx.source = { ...ctx.source, inlineSkills: [] };
    ctx.state = { ...ctx.state, reply: {} as RunContext["state"]["reply"] };

    expect(
      await runTool("loom_skills", ctx, { action: "install", slug: "big-diagram", confirm: true }),
    ).toMatchObject({ ok: true, name: "big-diagram", installed: true });
    // Oversized bundle skips DB `files` storage instead of blocking installation
    expect(db.rows[0]?.files).toBeUndefined();
    // On-demand read still resolves the 45th reference from the mirror bundle
    const read45 = await taskTools.skill_read!(ctx, {
      args: { name: "big-diagram", file: "references/ref-45.md" },
    } as unknown as ToolCall);
    expect(read45).toMatchObject({
      name: "big-diagram",
      file: "references/ref-45.md",
      content: "Content for references/ref-45.md",
    });
  });

  it("registers loom_skills as Tier-2 deferred tool discoverable via find_tool", async () => {
    expect(DESIGNPOD_TOOL_NAMES).toContain("loom_skills");
    expect(CORE_BUILTIN_TOOL_NAMES.has("loom_skills")).toBe(false);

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
    const { deferred } = partitionTools(ownerChat);
    const deferredNames = new Set(deferred.map((t) => t.name));
    expect(deferredNames.has("loom_skills")).toBe(true);

    const foundMarket = findBuiltinTools(deferred, { query: "技能市场 marketplace skill" });
    expect(JSON.stringify(foundMarket)).toContain("loom_skills");
    const foundBotSkills = findBuiltinTools(deferred, { query: "助手技能 assign bot skills" });
    expect(JSON.stringify(foundBotSkills)).toContain("loom_skills");
    expect(loomTools.some((t) => t.name === "loom_skills")).toBe(true);
  });

  it("enforces strict 3-layer skill isolation, bot skill assignment persistence, and marketplace confirm-gated install", async () => {
    const dataDir = makeDataDir();
    const mockPrisma = makeMockPrisma([
      {
        id: "user-skill-0",
        spaceId: "space-m57",
        userId: "user-m57",
        name: "品牌日常润色",
        description: "按团队语调润色对外文案",
        content: "---\nname: 品牌日常润色\ndescription: 按团队语调润色对外文案\n---\n步骤 1",
        source: "user",
        organizationId: null,
        allSpaces: false,
        availableIn: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const ctx = fakeContext(dataDir, { prisma: mockPrisma.client });

    // Seed offline marketplace cache in temp dataDir
    const cacheDir = join(dataDir, "loom-engine", "official-skills-cache");
    mkdirSync(join(cacheDir, "md"), { recursive: true });
    writeFileSync(
      join(cacheDir, "index.json"),
      JSON.stringify({
        schemaVersion: 1,
        items: [
          {
            id: "editorial-poster",
            slug: "editorial-poster",
            title: "杂志级主视觉海报引擎",
            description: "生成具有杂志排版张力与影棚光影的主视觉海报",
            category: "image",
            categoryLabel: "图像生成",
            compatLabel: "Loom Canvas",
            keywords: ["海报", "杂志", "视觉"],
            samplePrompts: [{ label: "新品海报", prompt: "为手冲咖啡新品出主视觉" }],
            verified: true,
            public: true,
            content: "",
          },
        ],
      }),
    );
    writeFileSync(
      join(cacheDir, "md", "editorial-poster.md"),
      `---\nname: 杂志级主视觉海报引擎\ndescription: 生成具有杂志排版张力与影棚光影的主视觉海报\n---\n\n1. 先确定主体光源与留白安全区。\n2. 用胶片质感完成主视觉输出。\n`,
    );

    // 1. loom_skills list only includes built-in + local user skills, NEVER uninstalled marketplace skills
    const listedInitial = await runTool("loom_skills", ctx, { action: "list" });
    expect(listedInitial.ok).toBe(true);
    const listedNames = (listedInitial.skills as Array<{ name: string }>).map((s) => s.name);
    expect(listedNames).toContain("品牌日常润色");
    expect(listedNames).toContain("DesignPod Guide");
    expect(listedNames).not.toContain("杂志级主视觉海报引擎");

    // 2. Trying to assign an uninstalled marketplace skill MUST fail with isolation guidance
    const rejectUninstalled = await runTool("loom_skills", ctx, {
      action: "assign",
      skill_name: "杂志级主视觉海报引擎",
    });
    expect(String(rejectUninstalled.error)).toContain("loom_skills(action='install')");

    // 3. Unassign & assign existing local skill persists to loom/bot-skills.json
    const unassigned = await runTool("loom_skills", ctx, {
      action: "unassign",
      skill_names: ["品牌日常润色", "DesignPod Whiteboard"],
    });
    expect(unassigned.ok).toBe(true);
    expect(unassigned.disabledSkillNames).toEqual(["DesignPod Whiteboard", "品牌日常润色"]);
    expect(readLoomBotDisabledSkillsSync(dataDir, "space-m57", "bot-m57").has("品牌日常润色")).toBe(
      true,
    );

    const persistedRaw = JSON.parse(readFileSync(join(dataDir, "loom", "bot-skills.json"), "utf8"));
    expect(persistedRaw.spaces["space-m57"]["bot-m57"]).toEqual([
      "DesignPod Whiteboard",
      "品牌日常润色",
    ]);

    const reassigned = await runTool("loom_skills", ctx, {
      action: "assign",
      skill_name: "品牌日常润色",
    });
    expect(reassigned.ok).toBe(true);
    expect(reassigned.disabledSkillNames).toEqual(["DesignPod Whiteboard"]);

    // 4. Reject unknown bot_id from another space
    const wrongBot = await runTool("loom_skills", ctx, { action: "list", bot_id: "foreign-bot" });
    expect(String(wrongBot.error)).toContain("Bot not found");

    // 5. Marketplace search & preview without leaking into local skills
    const marketSearch = await runTool("loom_skills", ctx, {
      action: "search",
      query: "海报",
    });
    expect(marketSearch.ok).toBe(true);
    expect(marketSearch.totalMatches).toBe(1);
    const hit = (marketSearch.items as Array<{ slug: string; installed: boolean }>)[0]!;
    expect(hit.slug).toBe("editorial-poster");
    expect(hit.installed).toBe(false);

    const preview = await runTool("loom_skills", ctx, {
      action: "preview",
      slug: "editorial-poster",
    });
    expect(preview.ok).toBe(true);
    expect((preview.skill as { content: string }).content).toContain("留白安全区");

    // 6. Install WITHOUT confirm: true must block and request confirmation
    const unconfirmedInstall = await runTool("loom_skills", ctx, {
      action: "install",
      slug: "editorial-poster",
    });
    expect(unconfirmedInstall.ok).toBe(false);
    expect(unconfirmedInstall.requiresConfirmation).toBe(true);
    expect(mockPrisma.rows).toHaveLength(1);

    // 7. Confirmed install persists to Prisma + becomes visible in bot_skills & marketplace installed: true
    const confirmedInstall = await runTool("loom_skills", ctx, {
      action: "install",
      slug: "editorial-poster",
      confirm: true,
    });
    expect(confirmedInstall.ok).toBe(true);
    expect(confirmedInstall.installed).toBe(true);
    expect(confirmedInstall.name).toBe("editorial-poster");
    expect(mockPrisma.rows).toHaveLength(2);

    const postSearch = await runTool("loom_skills", ctx, { action: "search", query: "海报" });
    expect((postSearch.items as Array<{ installed: boolean }>)[0]?.installed).toBe(true);

    const postBotList = await runTool("loom_skills", ctx, { action: "list" });
    expect((postBotList.skills as Array<{ name: string }>).map((s) => s.name)).toContain(
      "editorial-poster",
    );
  });

  it("includes bilingual trigger descriptions on DesignPod built-in skills and covers marketplace install in Skill Creator", () => {
    const byName = new Map(BUILTIN_AGENT_SKILLS.map((s) => [s.name, s]));
    expect(byName.has("DesignPod")).toBe(false);
    expect(byName.has("DesignPod Guide")).toBe(true);
    expect(byName.has("DesignPod Skill Creator")).toBe(true);
    expect(byName.get("DesignPod Skill Creator")?.content).toContain("loom_skills");
    expect(byName.get("DesignPod Skill Creator")?.content).toContain('action: "install"');

    const odbSkills = BUILTIN_AGENT_SKILLS.filter((s) => s.name.startsWith("DesignPod "));
    expect(odbSkills.map((skill) => skill.name).sort()).toEqual([
      "DesignPod App Design",
      "DesignPod Browser",
      "DesignPod Design Review",
      "DesignPod Figma",
      "DesignPod Guide",
      "DesignPod Motion Craft",
      "DesignPod Music & Sound",
      "DesignPod SVG Craft",
      "DesignPod Skill Creator",
      "DesignPod Slides",
      "DesignPod UI Craft",
      "DesignPod Video Production",
      "DesignPod Visual Director",
      "DesignPod Web Design",
      "DesignPod Web QA",
      "DesignPod Whiteboard",
      "DesignPod Workflow Creator",
    ]);
    for (const skill of odbSkills) {
      expect(/[\u4e00-\u9fff]/.test(skill.description)).toBe(true);
      expect(/[A-Za-z]/.test(skill.description)).toBe(true);
    }
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_skills");
  });
});

describe("Module 6: Personal Library spaces, cross-surface lineage & AI analyze_asset", () => {
  it("supports space CRUD (with confirmation guard), asset lineage across canvas & workflows, and analyze_asset", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const noModelCtx = fakeContext(dataDir, { withModel: false });
    const services = getLoomServices(dataDir);

    // Prepare workspace file and save into Personal Library
    const proj = await services.canvasStore.createProject("space-m57::bot-m57", "联名视觉项目");
    await services.canvasStore.writeFile({
      agentId: "space-m57::bot-m57",
      path: "sources/text/brand-brief.md",
      text: "# 品牌视觉指南\n主打月岩白与胡桃木材质对比，面向都市咖啡爱好者。",
    });
    const saved = await runTool("loom_library", ctx, {
      action: "save",
      path: "sources/text/brand-brief.md",
      name: "极简咖啡品牌简报",
      tags: ["品牌", "咖啡"],
    });
    expect(saved.ok).toBe(true);
    const assetId = String((saved.asset as { id: string }).id);

    // 1. Space management (overview, create, delete guard, confirmed delete)
    const createdSpace = await runTool("loom_library", ctx, {
      action: "create_space",
      name: "2026 春季新品资料库",
    });
    expect(createdSpace.ok).toBe(true);
    const spacesAfterCreate = createdSpace.spaces as Array<{ id: string; name: string }>;
    const springSpace = spacesAfterCreate.find((s) => s.name === "2026 春季新品资料库");
    expect(springSpace).toBeTruthy();

    const overviewRes = await runTool("loom_library", ctx, { action: "overview" });
    expect(overviewRes.ok).toBe(true);
    expect(
      (overviewRes.spaces as Array<{ name: string }>).some((s) => s.name === "2026 春季新品资料库"),
    ).toBe(true);

    const guardedDelete = await runTool("loom_library", ctx, {
      action: "delete_space",
      space_id: springSpace!.id,
    });
    expect(guardedDelete.ok).toBe(false);
    expect(guardedDelete.requiresConfirmation).toBe(true);

    const confirmedDelete = await runTool("loom_library", ctx, {
      action: "delete_space",
      space_id: springSpace!.id,
      confirm: true,
    });
    expect(confirmedDelete.ok).toBe(true);
    expect(
      (confirmedDelete.spaces as Array<{ id: string }>).some((s) => s.id === springSpace!.id),
    ).toBe(false);

    // 2. Lineage: place linked card on canvas + create workflow referencing assetIds
    await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      kind: "document",
      title: "极简咖啡品牌简报",
      file_path: "sources/text/brand-brief.md",
      project_id: proj.id,
      content: "引用品牌简报",
    });
    await runTool("loom_workflow", ctx, {
      action: "save",
      name: "引用资料工作流",
      nodes: [
        {
          id: "n-asset",
          kind: "asset",
          title: "品牌简报输入",
          config: { assetIds: [assetId], text: "品牌规范" },
        },
        {
          id: "n-llm",
          kind: "llm",
          title: "扩展提案",
          config: { prompt: "{{input}}" },
        },
      ],
      edges: [{ source: "n-asset", target: "n-llm" }],
    });

    const assetLineage = await runTool("loom_library", ctx, {
      action: "get_lineage",
      asset_id: assetId,
    });
    expect(assetLineage.ok).toBe(true);
    expect((assetLineage.canvasUsages as unknown[]).length).toBe(1);
    expect((assetLineage.workflowUsages as unknown[]).length).toBe(1);
    expect(assetLineage.totalUsages).toBe(2);

    const globalLineage = await runTool("loom_library", ctx, {
      action: "get_lineage",
    });
    expect(globalLineage.ok).toBe(true);
    expect(Number(globalLineage.referencedAssetCount)).toBeGreaterThanOrEqual(1);

    // 3. AI analyze_asset: fail cleanly without runModel, then run metadata & prompt analysis
    const noModelAnalyze = await runTool("loom_library", noModelCtx, {
      action: "analyze_asset",
      asset_id: assetId,
    });
    expect(String(noModelAnalyze.error)).toContain("未配置可用模型");

    const metaRes = await runTool("loom_library", ctx, {
      action: "analyze_asset",
      asset_id: assetId,
      analysis_kind: "metadata",
    });
    expect(metaRes.ok).toBe(true);
    const metaAsset = metaRes.asset as { tags: string[]; aiTags: string[]; style: string };
    expect(metaAsset.aiTags).toContain("主视觉");
    expect([...metaAsset.tags, ...metaAsset.aiTags]).toContain("咖啡");
    expect(metaAsset.style).toBe("极简暖白编辑风");

    const promptRes = await runTool("loom_library", ctx, {
      action: "analyze_asset",
      asset_id: assetId,
      analysis_kind: "prompt",
    });
    expect(promptRes.ok).toBe(true);
    expect((promptRes.asset as { promptText: string }).promptText).toContain("Minimalist sunlit");
    expect(vi.mocked(runOneShotModelPrompt)).toHaveBeenCalledTimes(2);
  });
});

describe("Module 7: Workflow intent matching, presets, canvas-to-workflow, and runtime step control", () => {
  it("lists presets, matches chat intents, and converts a multi-card canvas project into a runnable workflow", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);

    // 1. list_presets
    const presetsRes = await runTool("loom_workflow", ctx, { action: "list_presets" });
    expect(presetsRes.ok).toBe(true);
    expect(presetsRes.action).toBe("list_presets");
    expect((presetsRes.presets as unknown[]).length).toBeGreaterThanOrEqual(2);

    // 2. Save a chat-triggered workflow & match intent
    const savedChatWf = await runTool("loom_workflow", ctx, {
      action: "save",
      name: "周度产品复盘纪要",
      description: "自动把会议记录整理为周报并生成复盘演示",
      nodes: [
        {
          id: "trig",
          kind: "trigger",
          title: "对话触发",
          config: { triggerType: "chat", scenario: "整理本周产品复盘并生成汇报总结" },
        },
        {
          id: "doc",
          kind: "artifact",
          title: "复盘总结文档",
          config: { kind: "document", title: "本周产品复盘", prompt: "{{input}}" },
        },
      ],
      edges: [{ source: "trig", target: "doc" }],
    });
    expect(savedChatWf.ok).toBe(true);

    const matched = await runTool("loom_workflow", ctx, {
      action: "match_intent",
      intent: "帮我整理本周产品复盘并出汇报",
    });
    expect(matched.ok).toBe(true);
    expect((matched.matches as Array<{ name: string }>)[0]?.name).toBe("周度产品复盘纪要");

    // 3. Create connected cards on canvas and convert canvas -> workflow
    const proj = await services.canvasStore.createProject("space-m57::bot-m57", "海报链路画布");
    const c1 = await runTool("loom_canvas", ctx, {
      action: "upsert_card",
      project_id: proj.id,
      kind: "note",
      title: "产品卖点便签",
      content: "双重保温随行杯，304不锈钢内胆",
    });
    expect(c1.ok).toBe(true);
    const c2 = await runTool("loom_canvas", ctx, {
      action: "write_file",
      project_id: proj.id,
      path: "outputs/pages/landing.html",
      card_title: "新品发布官网",
      text: "<!doctype html><html><body><h1>新品发布官网</h1></body></html>",
    });
    expect(c2.ok).toBe(true);
    const card1Id = String(c1.nodeId);
    const card2Id = String((c2.canvasCard as { nodeId: string }).nodeId);
    expect(card1Id).not.toBe("undefined");
    expect(card2Id).not.toBe("undefined");

    const edgeRes = await runTool("loom_canvas", ctx, {
      action: "connect",
      project_id: proj.id,
      from_card_id: card1Id,
      to_card_id: card2Id,
    });
    expect(edgeRes.ok).toBe(true);

    const converted = await runTool("loom_workflow", ctx, {
      action: "save",
      from_canvas_project: proj.id,
      node_ids: [card1Id, card2Id],
      name: "画布转化的官网工作流",
    });
    expect(converted.ok).toBe(true);
    expect(converted.action).toBe("created");
    expect(converted.convertedFromCanvasProject).toBe(proj.id);
    expect(converted.mappedCardCount).toBe(2);
    const convertedWorkflow = converted.workflow as {
      nodes: Array<{ id: string; kind: string; title: string }>;
      edges: Array<{ source: string; target: string }>;
    };
    const wfNodes = convertedWorkflow.nodes;
    const assetNode = wfNodes.find((n) => n.kind === "asset" && n.title === "产品卖点便签");
    const pageNode = wfNodes.find((n) => n.kind === "artifact" && n.title === "新品发布官网");
    expect(wfNodes.some((n) => n.kind === "trigger")).toBe(true);
    expect(assetNode).toBeTruthy();
    expect(pageNode).toBeTruthy();
    expect(
      convertedWorkflow.edges.some((e) => e.source === assetNode!.id && e.target === pageNode!.id),
    ).toBe(true);
  });

  it("controls workflow runtime end-to-end: start -> waiting -> get_status -> approve_step -> rerun_step -> cancel", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);

    const created = await runTool("loom_workflow", ctx, {
      action: "save",
      name: "人工拍板审批与重跑验证流",
      nodes: [
        {
          id: "t-1",
          kind: "trigger",
          title: "启动",
          config: { triggerType: "manual", defaultInput: "品牌季报" },
        },
        {
          id: "a-1",
          kind: "approval",
          title: "人工拍板色调",
          config: {
            mode: "custom",
            questions: [
              { id: "q1", title: "请选择主色调", type: "single", options: ["月岩白", "曜石黑"] },
            ],
          },
        },
        {
          id: "n-1",
          kind: "notify",
          title: "落盘纪要文件",
          config: {
            target: "file",
            title: "确认结论",
            filePath: "outputs/approval-decision.md",
          },
        },
      ],
      edges: [
        { source: "t-1", target: "a-1" },
        { source: "a-1", target: "n-1" },
      ],
    });
    expect(created.ok).toBe(true);
    const workflowId = String((created.workflow as { id: string }).id);

    // 1. Start run -> pauses at approval node
    const started = await runTool("loom_workflow", ctx, {
      action: "start",
      workflow_id: workflowId,
      wait_ms: 2000,
    });
    expect(started.ok).toBe(true);
    const startedRun = started.run as {
      id: string;
      status: string;
      waitingNodeId: string | null;
      steps: Array<{ nodeId: string; status: string; approvalQuestions?: Array<{ id: string }> }>;
    };
    expect(startedRun.status).toBe("waiting");
    expect(startedRun.waitingNodeId).toBe("a-1");
    const waitingStep = startedRun.steps.find((s) => s.nodeId === "a-1");
    expect(waitingStep?.approvalQuestions?.[0]?.id).toBe("q1");

    // 2. get_status returns live waiting run
    const polled = await runTool("loom_workflow", ctx, {
      action: "get_status",
      run_id: startedRun.id,
    });
    expect(polled.ok).toBe(true);
    expect((polled.run as { status: string }).status).toBe("waiting");

    // 3. approve_step finishes the run & executes downstream notify(file)
    const approved = await runTool("loom_workflow", ctx, {
      action: "approve_step",
      run_id: startedRun.id,
      answers: { q1: "月岩白" },
      wait_ms: 2000,
    });
    expect(approved.ok).toBe(true);
    expect(approved.action).toBe("approve_step");
    expect(approved.completed).toBe(true);
    expect((approved.run as { status: string }).status).toBe("succeeded");

    const fileRead = await runTool("loom_canvas_query", ctx, {
      action: "read_file",
      path: "outputs/approval-decision.md",
    });
    expect(String(fileRead.content)).toContain("月岩白");
    expect(
      existsSync(
        join(dataDir, "loom-workspaces", "space-m57", "bot-m57", "outputs", "approval-decision.md"),
      ),
    ).toBe(true);

    // 4. rerun_step on approval step moves run cleanly back to waiting (or downstream rerun completes)
    const rerunNotify = await runTool("loom_workflow", ctx, {
      action: "rerun_step",
      run_id: startedRun.id,
      node_id: "n-1",
      cascade: false,
      wait_ms: 2000,
    });
    expect(rerunNotify.ok).toBe(true);
    expect(rerunNotify.action).toBe("rerun_step");
    expect((rerunNotify.run as { status: string }).status).toBe("succeeded");

    // 5. Start a fresh run and test cancel while waiting
    const secondRun = await runTool("loom_workflow", ctx, {
      action: "start",
      workflow_id: workflowId,
      wait_ms: 2000,
    });
    const secondRunId = String((secondRun.run as { id: string }).id);
    const cancelled = await runTool("loom_workflow", ctx, {
      action: "cancel",
      run_id: secondRunId,
    });
    expect(cancelled.ok).toBe(true);
    expect(cancelled.action).toBe("cancel");
    expect(cancelled.cancelled).toBe(true);
    expect((cancelled.run as { status: string }).status).toBe("cancelled");

    // 6. Skills reference new Module 7 capabilities
    const wfSkill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "DesignPod Workflow Creator");
    expect(wfSkill?.content).toContain("from_canvas_project");
    expect(wfSkill?.content).toContain("approve_step");
    expect(wfSkill?.content).toContain("match_intent");
  });
});
