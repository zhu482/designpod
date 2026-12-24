import {
  getWorkflowBlueprintById,
  getWorkflowPatternsCatalog,
  searchWorkflowBlueprints,
} from "@designpod/adapters";
import type { DailyReportKind } from "@designpod/canvas-contracts/inspiration";
import type { LoomLocale } from "@designpod/studio-engine";
import { pickLoomText } from "@designpod/studio-engine";
import {
  readConfirmedLoomBotHabitDefaults,
  readConfirmedLoomBotHabitsPrompt,
  readConfirmedLoomBotTasteProfile,
} from "@designpod/studio-engine/bot-habits";
import {
  buildDesignTokensJson,
  buildTokensCss,
  parseDesignSystemMarkdown,
} from "@designpod/studio-engine/design-system";
import { getLoomMediaModelsCatalog } from "@designpod/studio-engine/media/models";
import { buildAssetLineageIndex } from "@designpod/studio-engine/personal-asset-recall";
import { collectWorkflowLineageFromStore } from "@designpod/studio-engine/workflows/workflow-runner";
import {
  readWorkspaceBotDefaults,
  readWorkspaceBrowserProfiles,
  readWorkspaceMediaOverrides,
} from "@designpod/studio-engine/workspace-settings-reader";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BotAccess, BotCaller } from "../bot-access.js";
import {
  listCraftSkills,
  readAppPrimitivesCss,
  readCraftReferenceMarkdown,
  readCraftSkillMarkdown,
} from "./mcp-craft-catalog.js";
import { resolveMcpScope } from "./mcp-helpers.js";
import { registerDesignPodPrompts } from "./mcp-prompts.js";
import type { DesignPodMcpRuntime } from "./mcp-runtime.js";

const CODING_AGENT_GUIDE = `# DesignPod MCP Collaboration Guide (V6 Specs · 30,000+ Inspiration · 10 Resource Families)

You are connected to **DesignPod**, a visual design workbench, **DESIGN.md V6** repository, 30,000+ inspiration & lossless Motion Library, craft handbook library, multimodal asset studio, and specialist design-assistant platform.

## High-Leverage Resources (Read Before Coding)
1. **Craft & Anti-Slop Handbooks**: Read \`designpod://craft/index\`, then load targeted guides such as \`designpod://craft/dp-web-design/web-engineering-floor.md\`, \`designpod://craft/dp-app-design/app-craft-core.md\`, \`designpod://craft/dp-motion-director/01-physics-and-rhythm.md\`, or \`designpod://craft/dp-web-review/anti-ai-slop.md\`.
2. **DESIGN.md V6 + Ready-to-Use Code Tokens**: Read \`designpod://design-systems/index\`, then pull full V6 Markdown (\`designpod://design-systems/{id}\`), CSS custom properties (\`designpod://design-systems/{id}/tokens.css\`), or JSON tokens (\`designpod://design-systems/{id}/tokens.json\`).
3. **App UI Primitives**: For SaaS consoles, dashboards, or desktop/mobile app UI, read \`designpod://ui-kit/primitives\` (16 unstyled component primitives bridged to V6 tokens).
4. **User Taste, Project Decisions & Lineage**: Read \`designpod://habits\` (confirmed visual rules & defaults), \`designpod://project/meta\` (project goal, audience, decisions, todos, deliverables), and \`designpod://library/lineage\` (reference -> spec -> deliverable graph).
5. **Motion Library, Daily Reports & Workflow Blueprints**: Read \`designpod://motion/facets\`, \`designpod://motion/{id}\`, \`designpod://daily-reports/latest\`, and \`designpod://workflows/blueprints\`.

## Recommended Tool Workflow
1. **Orient**: Call \`designpod_workspace(action="list_spaces" | "diagnostics")\` to choose a Space/Bot and inspect ready models.
2. **Ground Aesthetic**: Search 30,000+ references & lossless motion blocks via \`designpod_inspiration\`; inspect/extract V6 specs via \`designpod_design_system\`; pull brand assets via \`designpod_library(include_preview_image=true)\`.
3. **Generate Real Visuals**: Call \`designpod_media(action="generate_image" | "edit_image", operation="generate" | "cutout")\` using the user's configured BYOK/local models instead of placeholder images.
4. **Sync Live Canvas**: Inspect active cards via \`designpod_canvas_read\` and publish deliverables via \`designpod_canvas_write\` (pushes live to open DesignPod windows).
5. **Run Pipelines or Delegate**: Trigger saved workflows via \`designpod_workflow_run\`, or hand complete multi-section sites / 16:9 editable PPTX decks / video timelines to specialist bots via \`designpod_delegate_task\`.
`;

function jsonResource(uri: URL, payload: unknown) {
  return {
    contents: [
      {
        uri: uri.toString(),
        mimeType: "application/json",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function textResource(uri: URL, mimeType: string, text: string) {
  return {
    contents: [{ uri: uri.toString(), mimeType, text }],
  };
}

function templateVar(vars: Record<string, string | string[]>, key: string): string {
  const raw = vars[key];
  const str = Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
  return decodeURIComponent(str).trim();
}

export function registerDesignPodResourcesAndPrompts(
  server: McpServer,
  deps: {
    readonly access: BotAccess;
    readonly caller: BotCaller;
    readonly runtime: DesignPodMcpRuntime;
    readonly locale: LoomLocale;
  },
): void {
  const { access, caller, runtime, locale } = deps;

  const getScope = async (spaceId?: string, agentId?: string) => {
    const scope = await resolveMcpScope(access, caller, { spaceId, agentId });
    if ("error" in scope) throw new Error(scope.error);
    return scope;
  };

  // =========================================================================
  // Family 10: Guide, Spaces, Active Canvas & Diagnostics
  // =========================================================================
  server.registerResource(
    pickLoomText(locale, "外部编程助手协作总纲", "External coding-agent collaboration guide"),
    "designpod://guide/coding-agent",
    {
      mimeType: "text/markdown",
      description: pickLoomText(
        locale,
        "指导外部 Agent 组合 V6 设计规范、工艺手册、3W+ 灵感动效、生图、画布与助手委派的协作总纲。",
        "Playbook teaching external agents how to combine V6 DESIGN.md, craft handbooks, 30,000+ inspiration & motion blocks, image generation, live canvas, and specialist bots.",
      ),
    },
    async (uri) => textResource(uri, "text/markdown", CODING_AGENT_GUIDE),
  );

  server.registerResource(
    pickLoomText(locale, "可访问空间与助手目录", "Accessible Spaces and assistants"),
    "designpod://spaces",
    { mimeType: "application/json" },
    async (uri) => {
      const scope = await getScope();
      return jsonResource(uri, {
        defaultSpaceId: scope.spaceId,
        spaces: scope.spaces,
        bots: scope.bots.map(({ id, name, space }) => ({ id, name, space })),
      });
    },
  );

  server.registerResource(
    pickLoomText(locale, "当前活跃画布快照", "Active canvas snapshot"),
    "designpod://canvas/active",
    { mimeType: "application/json" },
    async (uri) => {
      const scope = await getScope();
      const listed = await runtime.canvasStore.listProjects(scope.compositeKey, locale);
      const state = await runtime.canvasStore.getCanvasState(
        scope.compositeKey,
        listed.activeProjectId,
        locale,
      );
      return jsonResource(uri, {
        spaceId: scope.spaceId,
        agentId: scope.agentId,
        projectId: listed.activeProjectId,
        projects: listed.projects,
        revision: state.revision,
        state: state.state,
      });
    },
  );

  server.registerResource(
    pickLoomText(locale, "工作区诊断快照", "Workspace diagnostics snapshot"),
    "designpod://diagnostics",
    { mimeType: "application/json" },
    async (uri) => {
      const scope = await getScope();
      await runtime.ensureMediaReady();
      const [catalog, mediaConfig] = await Promise.all([
        Promise.resolve(getLoomMediaModelsCatalog()),
        runtime.mediaService.getConfig(),
      ]);
      return jsonResource(uri, {
        spaceId: scope.spaceId,
        agentId: scope.agentId,
        defaultImageModel: mediaConfig.defaultImageModel ?? null,
        defaultVideoModel: mediaConfig.defaultVideoModel ?? null,
        defaultMusicModel: mediaConfig.defaultMusicModel ?? null,
        mediaCatalogCounts: {
          image: catalog.image.length,
          video: catalog.video.length,
          music: catalog.music?.length ?? 0,
        },
        mediaOverrides: readWorkspaceMediaOverrides(runtime.dataDir, scope.spaceKey),
        botDefaults: readWorkspaceBotDefaults(runtime.dataDir, scope.spaceKey),
        browserDefault: readWorkspaceBrowserProfiles(runtime.dataDir, scope.spaceKey)
          .defaultBrowser,
        counts: {
          designSystems: runtime.getDesignSystemStore(scope.spaceKey).list().assets.length,
          workflows: runtime.getWorkflowStore(scope.spaceKey).list(locale).length,
          craftSkills: listCraftSkills().length,
        },
      });
    },
  );

  // =========================================================================
  // Family 1: DESIGN.md V6 + Ready-to-Use tokens.css & tokens.json
  // =========================================================================
  server.registerResource(
    pickLoomText(locale, "设计规范目录（V6）", "Design systems catalog (V6)"),
    "designpod://design-systems/index",
    { mimeType: "application/json" },
    async (uri) => {
      const scope = await getScope();
      const { assets } = runtime.getDesignSystemStore(scope.spaceKey).list();
      return jsonResource(uri, { spaceId: scope.spaceId, total: assets.length, assets });
    },
  );

  server.registerResource(
    pickLoomText(locale, "设计规范全文（DESIGN.md V6）", "Full DESIGN.md V6 specification"),
    new ResourceTemplate("designpod://design-systems/{id}", { list: undefined }),
    { mimeType: "text/markdown" },
    async (uri, vars) => {
      const scope = await getScope();
      const id = templateVar(vars, "id");
      const asset = await runtime.getDesignSystemStore(scope.spaceKey).getWithMirror(id);
      if (!asset) throw new Error(`Design system not found: ${id}`);
      return textResource(uri, "text/markdown", asset.markdown);
    },
  );

  server.registerResource(
    pickLoomText(locale, "设计规范 CSS 变量表", "Compiled DESIGN.md CSS custom properties"),
    new ResourceTemplate("designpod://design-systems/{id}/tokens.css", { list: undefined }),
    { mimeType: "text/css" },
    async (uri, vars) => {
      const scope = await getScope();
      const id = templateVar(vars, "id");
      const asset = await runtime.getDesignSystemStore(scope.spaceKey).getWithMirror(id);
      if (!asset) throw new Error(`Design system not found: ${id}`);
      const parsed = parseDesignSystemMarkdown(asset.markdown);
      return textResource(uri, "text/css", buildTokensCss(parsed));
    },
  );

  server.registerResource(
    pickLoomText(locale, "设计规范 JSON Token", "Compiled DESIGN.md JSON design tokens"),
    new ResourceTemplate("designpod://design-systems/{id}/tokens.json", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, vars) => {
      const scope = await getScope();
      const id = templateVar(vars, "id");
      const asset = await runtime.getDesignSystemStore(scope.spaceKey).getWithMirror(id);
      if (!asset) throw new Error(`Design system not found: ${id}`);
      const parsed = parseDesignSystemMarkdown(asset.markdown);
      return textResource(uri, "application/json", buildDesignTokensJson(parsed));
    },
  );

  // =========================================================================
  // Family 2 & 3: 8 Built-in Craft Handbooks + 16 App UI Primitives CSS
  // =========================================================================
  server.registerResource(
    pickLoomText(locale, "DesignPod 工艺手册目录", "DesignPod built-in craft handbooks index"),
    "designpod://craft/index",
    {
      mimeType: "application/json",
      description: pickLoomText(
        locale,
        "列出 DesignPod 内置的 8 套设计工艺技能与全部参考手册（5 层网页工艺、反 AI 味红线、4 本动效物理手册、App UI、PPT 与海报评审）。",
        "Lists all 8 DesignPod built-in craft skills and reference handbooks (web craft, anti-AI-slop rules, 4 motion physics handbooks, app UI, slides & poster rubrics).",
      ),
    },
    async (uri) => {
      const skills = listCraftSkills();
      return jsonResource(uri, {
        totalSkills: skills.length,
        totalReferences: skills.reduce((sum, s) => sum + s.references.length, 0),
        skills: skills.map((s) => ({
          ...s,
          skillUri: `designpod://craft/${s.id}`,
          referenceUris: s.references.map((r) => `designpod://craft/${s.id}/${r}`),
        })),
      });
    },
  );

  server.registerResource(
    pickLoomText(locale, "设计工艺技能正文", "DesignPod craft skill handbook"),
    new ResourceTemplate("designpod://craft/{skill}", { list: undefined }),
    { mimeType: "text/markdown" },
    async (uri, vars) => {
      const skill = templateVar(vars, "skill");
      const md = readCraftSkillMarkdown(skill);
      if (!md) {
        throw new Error(
          `Craft skill not found: ${skill}. Read designpod://craft/index for valid skill IDs.`,
        );
      }
      return textResource(uri, "text/markdown", md);
    },
  );

  server.registerResource(
    pickLoomText(locale, "设计工艺参考细则", "DesignPod craft reference guide"),
    new ResourceTemplate("designpod://craft/{skill}/{ref}", { list: undefined }),
    { mimeType: "text/markdown" },
    async (uri, vars) => {
      const skill = templateVar(vars, "skill");
      const ref = templateVar(vars, "ref");
      const md = readCraftReferenceMarkdown(skill, ref);
      if (!md) {
        throw new Error(
          `Craft reference not found: ${skill}/${ref}. Read designpod://craft/index for valid paths.`,
        );
      }
      return textResource(uri, "text/markdown", md);
    },
  );

  server.registerResource(
    pickLoomText(
      locale,
      "App 无样式组件原语库（primitives.css）",
      "App UI headless primitives CSS",
    ),
    "designpod://ui-kit/primitives",
    {
      mimeType: "text/css",
      description: pickLoomText(
        locale,
        "DesignPod 通道 B 的 16 套无样式软件/App 组件原语 CSS，可直接桥接 V6 DESIGN.md Token。",
        "DesignPod's 16 headless software/app UI component primitives CSS designed to bridge directly to V6 DESIGN.md tokens.",
      ),
    },
    async (uri) => {
      const css = readAppPrimitivesCss();
      if (!css) throw new Error("App primitives.css is not available in this environment.");
      return textResource(uri, "text/css", css);
    },
  );

  // =========================================================================
  // Family 4: Confirmed Creative Habits & Taste Profile
  // =========================================================================
  const readHabitsPayload = async (spaceId?: string) => {
    const scope = await getScope(spaceId);
    const spaceBots = scope.bots.filter((b) => b.space?.id === scope.spaceId);
    const targetBots =
      spaceBots.length > 0 ? spaceBots : [{ id: scope.agentId, name: scope.agentId }];
    const bots = targetBots.map((bot) => ({
      botId: bot.id,
      botName: bot.name,
      defaults: readConfirmedLoomBotHabitDefaults(runtime.dataDir, scope.spaceKey, bot.id),
      tasteProfile: readConfirmedLoomBotTasteProfile(runtime.dataDir, scope.spaceKey, bot.id),
      promptSummary: readConfirmedLoomBotHabitsPrompt(runtime.dataDir, scope.spaceKey, bot.id),
    }));
    return { spaceId: scope.spaceId, bots };
  };

  server.registerResource(
    pickLoomText(locale, "当前空间审美与创作习惯", "Confirmed creative habits & taste profile"),
    "designpod://habits",
    { mimeType: "application/json" },
    async (uri) => jsonResource(uri, await readHabitsPayload()),
  );

  server.registerResource(
    pickLoomText(locale, "指定空间审美与创作习惯", "Space-scoped creative habits & taste profile"),
    new ResourceTemplate("designpod://spaces/{spaceId}/habits", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, vars) => jsonResource(uri, await readHabitsPayload(templateVar(vars, "spaceId"))),
  );

  // =========================================================================
  // Family 5: Project Meta, Decisions, Todos & Deliverables Ledger
  // =========================================================================
  server.registerResource(
    pickLoomText(locale, "当前项目决策与交付账本", "Active project meta, decisions & deliverables"),
    "designpod://project/meta",
    { mimeType: "application/json" },
    async (uri) => {
      const scope = await getScope();
      const listed = await runtime.canvasStore.listProjects(scope.compositeKey, locale);
      const meta = await runtime.canvasStore.getProjectMeta(
        scope.compositeKey,
        listed.activeProjectId,
        locale,
      );
      return jsonResource(uri, {
        spaceId: scope.spaceId,
        agentId: scope.agentId,
        projectId: listed.activeProjectId,
        meta,
      });
    },
  );

  server.registerResource(
    pickLoomText(locale, "指定项目决策与交付账本", "Scoped project meta, decisions & deliverables"),
    new ResourceTemplate("designpod://spaces/{spaceId}/projects/{projectId}/meta", {
      list: undefined,
    }),
    { mimeType: "application/json" },
    async (uri, vars) => {
      const scope = await getScope(templateVar(vars, "spaceId"));
      const projectId = templateVar(vars, "projectId");
      const meta = await runtime.canvasStore.getProjectMeta(scope.compositeKey, projectId, locale);
      return jsonResource(uri, {
        spaceId: scope.spaceId,
        agentId: scope.agentId,
        projectId,
        meta,
      });
    },
  );

  // =========================================================================
  // Family 6: Personal Library Asset Lineage Graph
  // =========================================================================
  const readLineagePayload = async (spaceId?: string) => {
    const scope = await getScope(spaceId);
    const assetStore = runtime.getPersonalAssetStore(scope.spaceKey);
    const wfStore = runtime.getWorkflowStore(scope.spaceKey);
    const assets = assetStore.list().filter((item) => !item.deletedAt);
    const workflows = collectWorkflowLineageFromStore(wfStore);
    const graphLinks = assetStore.listGraphLinks();
    const lineage = buildAssetLineageIndex(assets, workflows, graphLinks);
    return {
      spaceId: scope.spaceId,
      totalAssets: assets.length,
      totalGraphLinks: graphLinks.length,
      graphLinks,
      lineage,
    };
  };

  server.registerResource(
    pickLoomText(locale, "资产血缘图谱（参考→规范→产物）", "Personal asset lineage graph"),
    "designpod://library/lineage",
    { mimeType: "application/json" },
    async (uri) => jsonResource(uri, await readLineagePayload()),
  );

  server.registerResource(
    pickLoomText(locale, "指定空间资产血缘图谱", "Space-scoped asset lineage graph"),
    new ResourceTemplate("designpod://spaces/{spaceId}/library/lineage", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, vars) => jsonResource(uri, await readLineagePayload(templateVar(vars, "spaceId"))),
  );

  // =========================================================================
  // Family 7: Lossless Cross-Medium Motion Library
  // =========================================================================
  server.registerResource(
    pickLoomText(locale, "无损动效库维度与统计", "Lossless Motion Library facets"),
    "designpod://motion/facets",
    { mimeType: "application/json" },
    async (uri) => jsonResource(uri, runtime.inspirationService.getMotionFacets()),
  );

  server.registerResource(
    pickLoomText(locale, "无损动效块完整代码模板", "Motion Library block detail & templateHtml"),
    new ResourceTemplate("designpod://motion/{id}", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, vars) => {
      const id = templateVar(vars, "id");
      const item = runtime.inspirationService.getMotionItem(id);
      if (!item) {
        throw new Error(
          `Motion block not found: ${id}. Call designpod_inspiration(action="search_motion") first.`,
        );
      }
      return jsonResource(uri, item);
    },
  );

  // =========================================================================
  // Family 8: Daily Design & AI Reports
  // =========================================================================
  server.registerResource(
    pickLoomText(locale, "最新设计日报与 AI 日报", "Latest Design & AI daily reports"),
    "designpod://daily-reports/latest",
    { mimeType: "application/json" },
    async (uri) => {
      const designList = runtime.inspirationService.listDailyReports(
        { kind: "design", limit: 5 },
        locale,
      );
      const aiList = runtime.inspirationService.listDailyReports({ kind: "ai", limit: 5 }, locale);
      const latestDesign = designList.items[0]
        ? runtime.inspirationService.getDailyReport(
            { kind: "design", date: designList.items[0].date },
            locale,
          )
        : null;
      const latestAi = aiList.items[0]
        ? runtime.inspirationService.getDailyReport(
            { kind: "ai", date: aiList.items[0].date },
            locale,
          )
        : null;
      return jsonResource(uri, {
        design: { availableDates: designList.items.map((r) => r.date), latest: latestDesign },
        ai: { availableDates: aiList.items.map((r) => r.date), latest: latestAi },
      });
    },
  );

  server.registerResource(
    pickLoomText(locale, "指定日期的设计/AI 日报", "Daily Design or AI report by date"),
    new ResourceTemplate("designpod://daily-reports/{kind}/{date}", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, vars) => {
      const rawKind = templateVar(vars, "kind");
      if (rawKind !== "design" && rawKind !== "ai") {
        throw new Error(`Invalid daily report kind "${rawKind}". Use "design" or "ai".`);
      }
      const kind: DailyReportKind = rawKind;
      const date = templateVar(vars, "date");
      return jsonResource(uri, runtime.inspirationService.getDailyReport({ kind, date }, locale));
    },
  );

  // =========================================================================
  // Family 9: Workflow Blueprints (5 Patterns + 7 Master SOPs) & Space Index
  // =========================================================================
  server.registerResource(
    pickLoomText(
      locale,
      "工作流编排范式与 7 大母 SOP 蓝图",
      "Workflow composition patterns & blueprints",
    ),
    "designpod://workflows/blueprints",
    { mimeType: "application/json" },
    async (uri) =>
      jsonResource(uri, {
        ...getWorkflowPatternsCatalog(),
        blueprints: searchWorkflowBlueprints(),
      }),
  );

  server.registerResource(
    pickLoomText(locale, "工作流母 SOP 蓝图详情", "Workflow blueprint full specification"),
    new ResourceTemplate("designpod://workflows/blueprints/{id}", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, vars) => {
      const id = templateVar(vars, "id");
      const blueprint = getWorkflowBlueprintById(id);
      if (!blueprint) {
        throw new Error(
          `Workflow blueprint not found: ${id}. Read designpod://workflows/blueprints for valid IDs.`,
        );
      }
      return jsonResource(uri, blueprint);
    },
  );

  server.registerResource(
    pickLoomText(locale, "当前空间工作流目录", "Space workflows catalog"),
    "designpod://workflows/index",
    { mimeType: "application/json" },
    async (uri) => {
      const scope = await getScope();
      const store = runtime.getWorkflowStore(scope.spaceKey);
      const workflows = store.list(locale).map((wf) => ({
        id: wf.id,
        name: wf.name,
        description: wf.description,
        nodeCount: wf.nodes.length,
        edgeCount: wf.edges.length,
        latestRunStatus: store.listRuns(wf.id, 1)[0]?.status ?? null,
      }));
      return jsonResource(uri, { spaceId: scope.spaceId, total: workflows.length, workflows });
    },
  );

  registerDesignPodPrompts(server, locale);
}
