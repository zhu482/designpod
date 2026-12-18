import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { auditDesignSystemMarkdown } from "@designpod/studio-engine/design-system";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildFallbackDeckDesignMarkdown,
  classifySlideLayoutReference,
  inferDeckAestheticAndTone,
  preparePresentationDeckContext,
} from "./presentation-pipeline.js";
import { formatSlideOutlineBlock } from "./slide-outline.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function makeItem(id: string, category: string, title: string, style: string): WebInspirationItem {
  return {
    id,
    title,
    description: `${title} · ${category} · ${style}`,
    thumbnailUrl: "",
    imagePath: `images/${id}.png`,
    scope: "module",
    carrier: "screenshot",
    detailUrl: "",
    category,
    styles: [style],
    tags: [category, style],
    sourceId: "pinterest",
    sourceName: "Pinterest",
    fetchedAt: Date.now(),
    tone: "light",
  };
}

function makeMockInspirationService(): LoomInspirationService {
  const anchors = [
    makeItem("slides:pin:a1", "封面 / 章节过渡", "社论大标题封面", "当代编辑社论"),
    makeItem("slides:pin:a2", "核心指标 / KPI", "双栏数字指标页", "当代编辑社论"),
    makeItem("slides:pin:a3", "架构 / 流程拆解", "三段式流程页", "当代编辑社论"),
  ];
  const datavizItem = makeItem("dataviz:pin:d1", "趋势折线图", "极简周期折线对比图", "极简数据");
  const archItem = makeItem("slides:pin:s1", "架构 / 流程拆解", "三层系统架构图", "瑞士国际网格");
  return {
    pickSlidesAnchorSet: vi.fn(({ style, tone }) => ({
      aesthetic: style || "当代编辑社论",
      tone: tone || "light",
      items: anchors,
    })),
    searchDatavizInspiration: vi.fn(() => ({
      items: [datavizItem],
      total: 1,
      facets: { categories: [], styles: [], tones: [] },
    })),
    searchSlidesInspiration: vi.fn(() => ({
      items: [archItem],
      total: 1,
      facets: { categories: [], styles: [], tones: [] },
    })),
    getSlidesInspirationImage: vi.fn(async () => ({
      contentType: "image/png",
      body: TINY_PNG,
    })),
    getDatavizInspirationImage: vi.fn(async () => ({
      contentType: "image/png",
      body: TINY_PNG,
    })),
    getSlidesInspirationItem: vi.fn((id: string) =>
      [...anchors, archItem].find((item) => item.id === id),
    ),
    getDatavizInspirationItem: vi.fn((id: string) =>
      id === datavizItem.id ? datavizItem : undefined,
    ),
  } as unknown as LoomInspirationService;
}

describe("presentation-pipeline", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("maps domain prompts and outline hints to canonical 6 aesthetics and polarity", () => {
    expect(
      inferDeckAestheticAndTone({ title: "现代设计史", prompt: "博物馆画册风格的百年设计史" }),
    ).toEqual({ aesthetic: "当代编辑社论", tone: "light" });

    expect(
      inferDeckAestheticAndTone({ title: "年度发布会", prompt: "暗黑科技发布会新品 deck" }),
    ).toEqual({ aesthetic: "科技发布会", tone: "dark" });

    expect(
      inferDeckAestheticAndTone({ title: "分布式存储架构", prompt: "工程技术方案拆解" }),
    ).toEqual({ aesthetic: "工程蓝图", tone: "dark" });
  });

  it("routes every slide to its matching slides or dataviz library category directly", () => {
    // Full per-slide layout reference mapping across real catalog categories (timeline before process, exact Bento name!)
    expect(
      classifySlideLayoutReference({
        role: "process",
        archetype: "timeline-rail",
        rhythm: "dense",
        title: "前230—前221，秦十年灭六国",
        coreMessage: "连续征服",
        items: [],
        image: "",
      }).category,
    ).toBe("路线图 / 时间轴");
    expect(
      classifySlideLayoutReference({
        role: "breakdown",
        archetype: "layered-stack",
        rhythm: "dense",
        title: "郡县制让中央权力直达地方",
        coreMessage: "中央到郡县",
        items: [{ label: "中央", detail: "委派" }],
        image: "",
      }),
    ).toMatchObject({ sourceKind: "dataviz", category: "架构与流程图" });
    expect(
      classifySlideLayoutReference({
        role: "metrics",
        archetype: "chart-focus",
        rhythm: "dense",
        title: "实测吞吐与延迟对比",
        coreMessage: "42ms vs 680ms",
        items: [],
        image: "",
      }),
    ).toMatchObject({ sourceKind: "dataviz", category: "柱状 / 条形图" });
    expect(
      classifySlideLayoutReference({
        role: "metrics",
        archetype: "chart-focus",
        rhythm: "dense",
        title: "投放预算结构与 ROI 目标",
        coreMessage: "小红书 45% / 线下 35% / 联名 20%",
        items: [],
        image: "",
      }),
    ).toMatchObject({ sourceKind: "dataviz", category: "环形 / 饼图" });
    expect(
      classifySlideLayoutReference({
        role: "breakdown",
        archetype: "split-asymmetric",
        rhythm: "dense",
        title: "共同标准三大支柱",
        coreMessage: "统一尺度",
        items: [{ label: "书同文", detail: "书写" }],
        image: "",
      }).category,
    ).toBe("要点 / Bento 卡片");
    expect(
      classifySlideLayoutReference({
        role: "closing",
        archetype: "closing-action",
        rhythm: "anchor",
        title: "统一秩序与统治代价并存",
        coreMessage: "历史追问",
        items: [],
        image: "",
      }).category,
    ).toBe("观点宣言 / 结尾");
  });

  it("runs all 4 stages in order: outline -> 3 style anchors & Deck DESIGN.md -> parallel structure blueprints & early images", async () => {
    const workspacePath = mkdtempSync(path.join(tmpdir(), "loom-ppt-pipe-"));
    tempDirs.push(workspacePath);
    const inspSvc = makeMockInspirationService();
    const callLog: string[] = [];

    const outlineJson = JSON.stringify({
      mode: "balanced",
      storyline: "设计如何为人类建立秩序",
      titleGrammar: "claim",
      visualDirection: {
        deckAesthetic: "当代编辑社论",
        tone: "light",
        aesthetic: "博物馆画册编辑风",
        iconFamily: "lucide",
        lightBg: "#FAF8F4",
        darkBg: "#121110",
        accent: "#C83E2B",
      },
      slides: [
        {
          role: "cover",
          archetype: "mono-statement",
          rhythm: "anchor",
          title: "从手工温度到生成式系统",
          coreMessage: "现代设计史百年脉络",
          visualAnchor: "深色封面+右侧静物图版",
          items: [],
          image: "Museum catalog still life on warm limestone plinth",
        },
        {
          role: "trend",
          archetype: "chart-focus",
          rhythm: "dense",
          title: "工具换代，周期一层层缩短",
          coreMessage: "从周缩短到分钟",
          visualAnchor: "SVG 横向周期演化图",
          items: [
            { label: "铅字制图", detail: "周级" },
            { label: "生成式画布", detail: "分钟级" },
          ],
          image: "",
        },
        {
          role: "process",
          archetype: "layered-stack",
          rhythm: "dense",
          title: "包豪斯三层教学架构",
          coreMessage: "基础课到工坊再到建筑",
          visualAnchor: "三层递进架构流图",
          items: [
            { label: "基础课", detail: "材料与构成" },
            { label: "工坊", detail: "工艺实践" },
            { label: "建筑", detail: "综合创造" },
          ],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "从绘图者到系统建筑师",
          coreMessage: "判断力决定审美上限",
          visualAnchor: "三栏角色迁徙卡片",
          items: [{ label: "审美策展", detail: "把关最终质感" }],
          image: "",
        },
      ],
    });

    const synthesizedDesignMd = [
      "# Deck DESIGN.md · 现代设计史",
      "## 1. 流派与明暗节奏",
      "当代编辑社论，封面深墨黑翻转，内页暖纸白。",
      "## 2. 色彩系统（:root Tokens）",
      "```css",
      ":root { --bg: #FAF8F4; --surface: #FFFFFF; --ink: #171614; --accent: #C83E2B; }",
      "```",
    ].join("\n");

    const blueprintsJson = JSON.stringify({
      blueprints: [
        { slide: 1, structure: "左 46% 巨型标题与年份 / 右 48% 16:9 石膏静物摄影图版" },
        {
          slide: 2,
          structure: "全幅 4 行 SVG 横向周期刻度对比图，左侧配 lucide 图标，最新行用强调色标出",
        },
        { slide: 3, structure: "三栏横向递进架构卡片，中间以 1px 箭头连线串起三阶段" },
        { slide: 4, structure: "上三栏角色迁移 + 下三行经典书目索引" },
      ],
    });

    const runtime = {
      describe: () => ({ id: "mock", label: "mock" }),
      abort: async () => undefined,
      async *run(req: { instructions: string; currentTurnImages?: readonly unknown[] }) {
        if (req.instructions.includes("presentation strategist")) {
          callLog.push("stage1:outline");
          yield { type: "text", text: outlineJson };
          yield { type: "done", text: outlineJson };
          return;
        }
        if (req.instructions.includes("Principal Presentation Art Director")) {
          callLog.push(`stage2:deck-design(imgs=${req.currentTurnImages?.length ?? 0})`);
          yield { type: "text", text: synthesizedDesignMd };
          yield { type: "done", text: synthesizedDesignMd };
          return;
        }
        if (req.instructions.includes("Presentation Layout Architect")) {
          callLog.push(`stage3a:structure(imgs=${req.currentTurnImages?.length ?? 0})`);
          yield { type: "text", text: blueprintsJson };
          yield { type: "done", text: blueprintsJson };
          return;
        }
        yield { type: "done", text: "" };
      },
    };

    const resolvedImages = new Map<string, string>();
    const generateImageSpy = vi.fn(async () => ({ taskId: "img-task-1" }));
    const waitForTaskSpy = vi.fn(async () => ({
      status: "done",
      file: { name: "outputs/images/cover-still-life.jpg" },
    }));

    const result = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "现代设计史",
      prompt: "做一个 4 页现代设计史 PPT",
      allowVisionInput: true,
      inspirationService: inspSvc,
      workspacePath,
      outputPath: "outputs/presentations/design-history.html",
      mediaCapabilities: { hasImage: true },
      resolvedImages,
      mediaHost: {
        mediaService: { generate: generateImageSpy, waitForTask: waitForTaskSpy } as never,
        mediaReady: Promise.resolve(),
        scopedKey: "space-1::chief",
        agentId: "chief",
        projectId: "proj-1",
        writeFile: vi.fn(async () => ({ path: "ok" })),
      },
      enableOutlineInTests: true,
      enablePipelineLlmInTests: true,
    });

    await result.earlyImagePromise;

    expect(callLog).toHaveLength(2);
    expect(callLog).toContain("stage1:outline");
    expect(callLog).toContain("stage2:deck-design(imgs=3)");
    expect(callLog.some((c) => c.startsWith("stage3a:"))).toBe(false);
    expect(result.deckAesthetic).toBe("当代编辑社论");
    expect(result.deckTone).toBe("light");
    expect(result.styleAnchorCount).toBe(3);
    expect(result.structureRefCount).toBe(4);
    expect(result.imagePromiseBySlide?.has(1)).toBe(true);
    expect(result.deckDesignSystem?.markdown).toContain("--accent: #C83E2B");
    expect(result.deckDesignSystem?.persistedPath).toBeDefined();
    expect(existsSync(result.deckDesignSystem!.persistedPath!)).toBe(true);
    expect(readFileSync(result.deckDesignSystem!.persistedPath!, "utf8")).toContain(
      "# Deck DESIGN.md",
    );
    expect(result.slideOutlineBlock).toContain("具体结构蓝图（仅结构，颜色服从 Deck DESIGN.md）");
    expect(result.slideOutlineBlock).toContain('data-loom-img-slot="deck-slide-1"');
    expect(generateImageSpy).toHaveBeenCalledTimes(1);
    expect(resolvedImages.get("deck-slide-1")).toContain("cover-still-life.jpg");
    expect(result.referenceTurnImages.length).toBeGreaterThanOrEqual(5);

    // Revision mode should silently reload the persisted Deck DESIGN.md without calling outline/design again.
    callLog.length = 0;
    const revResult = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "现代设计史",
      prompt: "把第 2 页图表的标注调大一点",
      existingContent:
        "<!DOCTYPE html><html><body><section class='loom-slide'></section></body></html>",
      workspacePath,
      outputPath: "outputs/presentations/design-history.html",
    });
    expect(callLog).toEqual([]);
    expect(revResult.deckDesignSystem?.markdown).toContain("--accent: #C83E2B");
  });

  it("respects an explicitly bound user DESIGN.md without overriding it", async () => {
    const inspSvc = makeMockInspirationService();
    const res = await preparePresentationDeckContext({
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "自定义品牌汇报",
      prompt: "按我绑定的品牌规范做 PPT",
      explicitDesignSystem: {
        name: "My Custom Brand",
        markdown: "# Custom Brand\n:root { --accent: #123456; }",
      },
      inspirationService: inspSvc,
    });
    expect(res.deckDesignSystem?.name).toBe("My Custom Brand");
    expect(res.deckDesignSystem?.markdown).toContain("#123456");
    expect(inspSvc.pickSlidesAnchorSet).not.toHaveBeenCalled();
  });

  it("causally preserves unchanged blueprint when user edits only design-spec and injects upstream insight into context", async () => {
    const inspSvc = makeMockInspirationService();
    const outlineSpy = vi.fn();
    const runtime = {
      describe: () => ({ id: "mock", label: "mock" }),
      abort: async () => undefined,
      async *run(req: { instructions: string }) {
        if (req.instructions.includes("presentation strategist")) {
          outlineSpy();
        }
        yield { type: "done", text: "" };
      },
    };

    const preservedBlueprintMd = [
      "# 演示架构蓝图 · 现代设计史",
      "- **叙事主线**：保留原始叙事",
      "- **视觉基调**：当代编辑社论（浅色 · speaker）",
      "",
      "## 第 1 页｜保留的封面标题",
      "- **页型**：`cover` · `poster-bleed`",
      "- **核心论点**：不该被覆盖",
      "",
      "## 第 2 页｜包豪斯三层教学",
      "- **页型**：`process` · `layered-stack`",
      "- **核心论点**：工坊到建筑",
      "- **具体结构**：三栏横向递进",
      "",
      "## 第 3 页｜结语与行动",
      "- **页型**：`closing` · `closing-action`",
      "- **核心论点**：判断力决定上限",
    ].join("\n");

    const res = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "现代设计史",
      prompt: "改用蓝调重生成",
      inspirationService: inspSvc,
      skipEarlyImages: true,
      upstreamProcessState: {
        targetCardId: "ppt-1",
        hasBoundLibraryDesignSystem: false,
        dismissedRoles: ["moodboard"],
        hasAnyProcessNodes: true,
        hasAnyUserModification: true,
        insight: {
          nodeId: "ins-1",
          role: "insight",
          title: "核心洞察",
          markdown: "# 核心洞察\n- 强调工业标准与人的尺度",
          lockedByUser: false,
          currentHash: "h-ins",
          aiSyncedHash: "h-ins",
        },
        designSpec: {
          nodeId: "ds-1",
          role: "design-spec",
          title: "视觉规范",
          markdown: "# Deck DESIGN.md\n:root { --accent: #1D4ED8; }",
          lockedByUser: true,
          currentHash: "h-ds-edited",
          aiSyncedHash: "h-ds-old",
        },
        blueprint: {
          nodeId: "bp-1",
          role: "blueprint",
          title: "演示架构蓝图",
          markdown: preservedBlueprintMd,
          lockedByUser: false,
          currentHash: "h-bp",
          aiSyncedHash: "h-bp",
        },
      },
      enableOutlineInTests: true,
    });

    expect(outlineSpy).not.toHaveBeenCalled();
    expect(res.slideOutline?.slides.map((s) => s.title)).toEqual([
      "保留的封面标题",
      "包豪斯三层教学",
      "结语与行动",
    ]);
    expect(res.deckDesignSystem?.markdown).toContain("--accent: #1D4ED8");
    expect(res.promptContextBlock).toContain("强调工业标准与人的尺度");
    expect(res.earlyImageSpecs).toEqual([]);
  });

  it("builds ODB-standard Deck DESIGN.md that parses into real colors, typography, and spacing tokens", () => {
    const md = buildFallbackDeckDesignMarkdown({
      title: "自我介绍｜认识我",
      aesthetic: "当代编辑社论",
      tone: "light",
      anchorItems: [makeItem("slides:pin:a1", "封面", "社论封面", "当代编辑社论")],
    });
    expect(md).toContain(":root {");
    expect(md).toContain("--accent: #C83E2B;");
    const { parsed } = auditDesignSystemMarkdown(md);
    expect(parsed.colors.light.background).toBe("#FAF8F4");
    expect(parsed.colors.light.primary).toBe("#C83E2B");
    expect(parsed.colors.dark.background).toBe("#121110");
    expect(parsed.typography["display-xl"]?.fontFamily).toBe("Playfair Display");
    expect(parsed.typography["body-md"]?.fontSize).toBe("18px");
    expect(parsed.spacing["stage-margin-x"]).toBe("64px");
    expect(parsed.materials.archetype).toBe("editorial-magazine");
  });

  it("forces moodboard emission when design-spec is planned without bound DS even if outline omits moodboard", async () => {
    const inspSvc = makeMockInspirationService();
    const emittedRoles: string[] = [];
    const outlineJson = JSON.stringify({
      mode: "balanced",
      storyline: "认识我：十年产品与工程实践",
      titleGrammar: "claim",
      canvasMilestones: ["design-spec", "blueprint"],
      visualDirection: {
        deckAesthetic: "当代编辑社论",
        tone: "light",
        aesthetic: "当代编辑社论",
        iconFamily: "lucide",
      },
      slides: [
        {
          role: "cover",
          archetype: "mono-statement",
          rhythm: "anchor",
          title: "你好，我是林舟",
          coreMessage: "十年产品设计",
          visualAnchor: "大图封面",
          items: [],
          image: "warm studio desk",
        },
        {
          role: "problem",
          archetype: "split-editorial",
          rhythm: "dense",
          title: "核心经历",
          coreMessage: "三段关键跃迁",
          visualAnchor: "时间线",
          items: [{ label: "2024", detail: "负责核心产品" }],
          image: "",
        },
        {
          role: "metrics",
          archetype: "kpi-hero-trio",
          rhythm: "dense",
          title: "代表成果",
          coreMessage: "三项交付里程碑",
          visualAnchor: "指标卡",
          items: [{ label: "转化", detail: "提升" }],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "期待合作",
          coreMessage: "欢迎交流",
          visualAnchor: "结语",
          items: [],
          image: "",
        },
      ],
    });
    const runtime = {
      async *run() {
        yield { type: "text", text: outlineJson };
        yield { type: "done", text: outlineJson };
      },
    };
    const res = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "自我介绍",
      prompt: "生成一个自我介绍 PPT",
      inspirationService: inspSvc,
      skipEarlyImages: true,
      enableOutlineInTests: true,
      onProcessMilestone: async (m) => {
        emittedRoles.push(m.role);
        return { nodeId: `node-${m.role}` };
      },
    });
    expect(emittedRoles).toContain("moodboard");
    expect(emittedRoles).toContain("design-spec");
    expect(res.slideOutlineBlock).not.toContain("配图：warm studio desk");
  });

  it("omits raw image hints in formatSlideOutlineBlock when allowImageGeneration is false", () => {
    const block = formatSlideOutlineBlock(
      {
        mode: "balanced",
        storyline: "story",
        titleGrammar: "topic",
        slides: [
          {
            role: "cover",
            archetype: "mono-statement",
            rhythm: "anchor",
            title: "Cover",
            coreMessage: "Hook",
            items: [],
            image: "editorial studio desk",
          },
        ],
        repairs: [],
      },
      { allowImageGeneration: false },
    );
    expect(block).not.toContain("配图：editorial studio desk");
    expect(block).toContain("严禁插入任何外部 URL");
  });

  it("chains Slide 1 hero image as I2I reference into followsHeroSubject slides when model supports reference images", async () => {
    const workspacePath = mkdtempSync(path.join(tmpdir(), "loom-hero-series-"));
    const inspSvc = makeMockInspirationService();
    const outlineJson = JSON.stringify({
      mode: "speaker",
      storyline: "Hardware launch",
      titleGrammar: "topic",
      visualDirection: {
        deckAesthetic: "科技发布会",
        tone: "dark",
        aesthetic: "Obsidian Keynote",
        iconFamily: "lucide",
        darkBg: "#0A0A0B",
        accent: "#D4845A",
      },
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "MONOLITH",
          coreMessage: "Desktop AI workstation",
          visualAnchor: "Hero studio shot",
          items: [],
          image: "Matte black CNC anodized aluminum desktop cube with subtle warm copper seam",
          imageTreatment: "seamless-bleed",
        },
        {
          role: "case",
          archetype: "split-editorial",
          rhythm: "dense",
          title: "无孔风道",
          coreMessage: "Macro thermal design",
          visualAnchor: "Macro chamfer detail",
          items: [{ label: "静音", detail: "18 dB" }],
          image: "Macro close-up of top edge thermal seam and anodized aluminum chamfer",
          imageTreatment: "editorial-shape",
          followsHeroSubject: true,
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "今日预订",
          coreMessage: "¥19,999 起",
          visualAnchor: "Closing silhouette",
          items: [],
          image: "",
        },
      ],
    });
    const runtime = {
      async *run(req: { instructions: string }) {
        if (req.instructions.includes("presentation strategist")) {
          yield { type: "text", text: outlineJson };
          yield { type: "done", text: outlineJson };
          return;
        }
        yield { type: "done", text: "" };
      },
    };
    const generateCalls: Array<{ prompt?: string; image?: string }> = [];
    const generateSpy = vi.fn(async (req: { prompt?: string; image?: string }) => {
      generateCalls.push(req);
      return { taskId: `task-${generateCalls.length}` };
    });
    const waitSpy = vi.fn(async (taskId: string) => ({
      status: "done",
      file: {
        name:
          taskId === "task-1"
            ? "outputs/images/hero-monolith.jpg"
            : "outputs/images/macro-detail.jpg",
      },
    }));

    const res = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "MONOLITH",
      prompt: "暗黑极简科技发布会",
      workspacePath,
      inspirationService: inspSvc,
      mediaCapabilities: { hasImage: true, supportsReferenceImages: true, hasVideo: false },
      mediaHost: {
        mediaService: { generate: generateSpy, waitForTask: waitSpy } as never,
        mediaReady: Promise.resolve(),
        scopedKey: "space-1::chief",
        agentId: "chief",
        projectId: "proj-1",
        writeFile: vi.fn(async () => ({ path: "ok" })),
      },
      enableOutlineInTests: true,
      enablePipelineLlmInTests: true,
    });
    await res.earlyImagePromise;

    expect(generateCalls).toHaveLength(2);
    expect(generateCalls[0]?.image).toBeUndefined();
    expect(generateCalls[1]?.image).toBe("outputs/images/hero-monolith.jpg");
    expect(generateCalls[1]?.prompt).toContain("Same exact physical product/architecture");
  });

  it("honors unified Reference Hub strategies in PPT Stage 2 & Stage 3A (library_first personal anchors + library_only/off isolation)", async () => {
    const workspacePath = mkdtempSync(path.join(tmpdir(), "ppt-ref-hub-ws-"));
    const assetDir = mkdtempSync(path.join(tmpdir(), "ppt-ref-hub-assets-"));
    tempDirs.push(workspacePath, assetDir);
    const personalStore = new LoomPersonalAssetStore(assetDir);
    try {
      personalStore.create(
        {
          name: "科技发布会暗黑 PPT 封面样页参考",
          kind: "image",
          tags: ["PPT", "发布会", "科技", "暗黑"],
          usage: "演示风格参考",
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            orientation: "landscape",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "keynote-slide-ref.png", mime: "image/png" },
      );

      const inspSvc = makeMockInspirationService();
      const libOnlyRes = await preparePresentationDeckContext({
        botId: "chief",
        spaceId: "space-1",
        userId: "user-1",
        title: "科技发布会",
        prompt: "暗黑科技新品发布会 PPT",
        workspacePath,
        inspirationService: inspSvc,
        personalAssetStore: personalStore,
        referenceStrategy: "library_only",
      });
      expect(libOnlyRes.styleAnchorOrigins).toEqual(["personal-library"]);
      expect(libOnlyRes.styleAnchorImages.length).toBe(1);
      expect(inspSvc.pickSlidesAnchorSet).not.toHaveBeenCalled();
      expect(inspSvc.searchSlidesInspiration).not.toHaveBeenCalled();
      expect(inspSvc.searchDatavizInspiration).not.toHaveBeenCalled();

      const offRes = await preparePresentationDeckContext({
        botId: "chief",
        spaceId: "space-1",
        userId: "user-1",
        title: "科技发布会",
        prompt: "暗黑科技新品发布会 PPT",
        workspacePath,
        inspirationService: inspSvc,
        personalAssetStore: personalStore,
        referenceStrategy: "off",
      });
      expect(offRes.styleAnchorImages).toEqual([]);
      expect(inspSvc.pickSlidesAnchorSet).not.toHaveBeenCalled();
    } finally {
      personalStore.close();
    }
  });

  it("direct-fills matching personal real product photos in 0ms and skips AI image generation for those slots", async () => {
    const inspSvc = makeMockInspirationService();
    const outlineJson = JSON.stringify({
      mode: "speaker",
      storyline: "手冲陶瓷滤杯新品发布",
      titleGrammar: "topic",
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "手冲陶瓷滤杯新品",
          coreMessage: "匠心手作",
          visualAnchor: "主产品实拍",
          items: [],
          image: "手冲陶瓷滤杯特写实拍图",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "立即预订",
          coreMessage: "限量发售",
          visualAnchor: "行动号召",
          items: [],
          image: "",
        },
      ],
    });
    const runtime = {
      async *run(req: { instructions: string }) {
        if (req.instructions.includes("presentation strategist")) {
          yield { type: "text", text: outlineJson };
          yield { type: "done", text: outlineJson };
          return;
        }
        yield { type: "done", text: "" };
      },
    };
    const generateSpy = vi.fn(async () => ({ taskId: "ai-img-1" }));
    const resolvedImages = new Map<string, string>();
    const res = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "手冲陶瓷滤杯发布会",
      prompt: "暖纸白画册风发布会 PPT",
      inspirationService: inspSvc,
      personalVisualAssets: [
        {
          url: "/api/loom/files/agent/chief/assets/ceramic-dripper.jpg",
          name: "手冲陶瓷滤杯产品实拍图",
          tags: ["陶瓷", "滤杯", "实拍"],
        },
      ],
      mediaCapabilities: { hasImage: true },
      resolvedImages,
      mediaHost: {
        mediaService: { generate: generateSpy, waitForTask: vi.fn() } as never,
        mediaReady: Promise.resolve(),
        scopedKey: "space-1::chief",
        agentId: "chief",
        projectId: "proj-1",
      },
      enableOutlineInTests: true,
      enablePipelineLlmInTests: true,
    });
    await res.earlyImagePromise;
    expect(res.personalDirectFilledCount).toBe(1);
    expect(resolvedImages.get("deck-slide-1")).toBe(
      "/api/loom/files/agent/chief/assets/ceramic-dripper.jpg",
    );
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it("preserves light deck tone before dropping tone on dataviz fallback and never duplicates ## Typography in Deck DESIGN.md", async () => {
    const searchDataviz = vi.fn(
      (q: { category?: string; tone?: string; minScore?: number; limit?: number }) => {
        if (q.tone === "light" && q.minScore === 8) {
          return { items: [], total: 0 };
        }
        if (q.tone === "light" && q.category === "架构与流程图") {
          return {
            items: [
              {
                id: "dataviz:light-flow",
                sourceId: "dataviz",
                sourceName: "dataviz",
                title: "浅色夏日链路架构图",
                category: "架构与流程图",
                scope: "module",
                carrier: "screenshot",
                styles: [],
                tags: [],
                description: "Light clean flow chart",
                thumbnailUrl: "",
                fetchedAt: Date.now(),
              },
            ],
            total: 1,
          };
        }
        return {
          items: [
            {
              id: "dataviz:dark-ai",
              sourceId: "dataviz",
              sourceName: "dataviz",
              title: "暗黑AI模型环形连接架构图",
              category: "架构与流程图",
              scope: "module",
              carrier: "screenshot",
              styles: [],
              tags: [],
              description: "Dark AI diagram",
              thumbnailUrl: "",
              fetchedAt: Date.now(),
            },
          ],
          total: 1,
        };
      },
    );
    const inspSvc = {
      ...makeMockInspirationService(),
      searchDatavizInspiration: searchDataviz,
      searchDatavizInspirationAsync: vi.fn(async (q) => searchDataviz(q)),
    } as unknown as LoomInspirationService;

    const outlineJson = JSON.stringify({
      mode: "speaker",
      storyline: "夏日饮品上市方案",
      titleGrammar: "topic",
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "冰酿荔枝乌龙",
          coreMessage: "夏日爆品",
          visualAnchor: "晴空蓝海报",
          items: [],
          image: "",
        },
        {
          role: "breakdown",
          archetype: "hub-spoke",
          rhythm: "dense",
          title: "线上线下联动架构",
          coreMessage: "闭环转化",
          visualAnchor: "环形链路图",
          items: [{ label: "海报触达", detail: "扫码直达" }],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "立即执行",
          coreMessage: "全渠道引爆",
          visualAnchor: "里程碑收束",
          items: [],
          image: "",
        },
      ],
    });
    const visionDesignMd = [
      "---",
      'name: "sky-summer"',
      'modality: "presentation"',
      'polarity: "light"',
      "---",
      "",
      "# Deck DESIGN.md · 冰酿荔枝乌龙",
      "",
      "## Colors",
      "```yaml",
      "colors:",
      '  accent: "#0284C7"',
      "  light:",
      '    bg: "#F6FBFF"',
      "```",
      "```css",
      ":root { --bg: #F6FBFF; --accent: #0284C7; }",
      "```",
      "",
      "## Typography",
      "```yaml",
      "typography:",
      '  display_font: "Plus Jakarta Sans, Noto Sans SC, sans-serif"',
      '  body_font: "Inter, Noto Sans SC, sans-serif"',
      "```",
      "",
      "## Materials & Surface Craft",
      "```yaml",
      "materials:",
      '  card_style: "matte"',
      "```",
      "",
      "## Shapes",
      "```yaml",
      "rounded:",
      '  card: "12px"',
      "```",
    ].join("\n");

    const runtime = {
      async *run(req: { instructions: string }) {
        if (req.instructions.includes("presentation strategist")) {
          yield { type: "text", text: outlineJson };
          yield { type: "done", text: outlineJson };
          return;
        }
        if (req.instructions.includes("Principal Presentation Art Director")) {
          yield { type: "text", text: visionDesignMd };
          yield { type: "done", text: visionDesignMd };
          return;
        }
        yield { type: "done", text: "" };
      },
    };

    const res = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "冰酿荔枝乌龙",
      prompt: "浅色高调晴空蓝夏日新品 PPT",
      inspirationService: inspSvc,
      enableOutlineInTests: true,
      enablePipelineLlmInTests: true,
    });

    expect(res.structureRefMetaBySlide?.get(2)?.item.id).toBe("dataviz:light-flow");
    const typoHeadings = res.deckDesignSystem?.markdown.match(/^##\s+Typography\b/gm) ?? [];
    expect(typoHeadings).toHaveLength(1);
    expect(res.deckDesignSystem?.markdown).not.toContain("Playfair Display");
  });

  it("passes non-empty cleaned semantic q for EVERY slide (dataviz + slides) and executes slide searches in parallel", async () => {
    const datavizQueries: Array<string | undefined> = [];
    const slideQueries: Array<string | undefined> = [];
    let inFlight = 0;
    let maxConcurrent = 0;

    const trackedDelay = async () => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((r) => setTimeout(r, 25));
      inFlight -= 1;
    };

    const inspSvc = {
      ...makeMockInspirationService(),
      searchDatavizInspirationAsync: vi.fn(async (input: { q?: string; category?: string }) => {
        datavizQueries.push(input.q);
        await trackedDelay();
        return {
          items: [
            makeItem(
              `dataviz:${datavizQueries.length}`,
              input.category ?? "架构与流程图",
              `图表 ${input.q ?? ""}`,
              "极简数据",
            ),
            makeItem(
              `dataviz:${datavizQueries.length}:b`,
              input.category ?? "架构与流程图",
              `备用图表 ${input.q ?? ""}`,
              "极简数据",
            ),
          ],
          total: 2,
          facets: { categories: [], styles: [], tones: [] },
        };
      }),
      searchSlidesInspirationAsync: vi.fn(async (input: { q?: string; category?: string }) => {
        slideQueries.push(input.q);
        await trackedDelay();
        return {
          items: [
            makeItem(
              `slides:${slideQueries.length}`,
              input.category ?? "要点 / Bento 卡片",
              `版式 ${input.q ?? ""}`,
              "当代编辑社论",
            ),
            makeItem(
              `slides:${slideQueries.length}:b`,
              input.category ?? "要点 / Bento 卡片",
              `备用版式 ${input.q ?? ""}`,
              "当代编辑社论",
            ),
          ],
          total: 2,
          facets: { categories: [], styles: [], tones: [] },
        };
      }),
    } as unknown as LoomInspirationService;

    const outlineJson = JSON.stringify({
      mode: "balanced",
      storyline: "AI 算力架构演进",
      titleGrammar: "claim",
      slides: [
        {
          role: "cover",
          archetype: "mono-statement",
          rhythm: "anchor",
          title: "新一代光子计算架构",
          coreMessage: "突破铜互连能耗墙",
          visualAnchor: "极简激光折射主视觉",
          items: [],
          image: "",
        },
        {
          role: "trend",
          archetype: "chart-focus",
          rhythm: "dense",
          title: "推理延迟同比下降 84%",
          coreMessage: "每瓦特吞吐跃升 6 倍",
          visualAnchor: "折线与柱状双轴趋势图",
          items: [{ label: "P99 延迟", detail: "12ms" }],
          image: "",
        },
        {
          role: "breakdown",
          archetype: "split-asymmetric",
          rhythm: "dense",
          title: "三大硬件解耦支柱",
          coreMessage: "光互联 + 存算一体 + 液冷机柜",
          visualAnchor: "三张 Bento 卡片拆解",
          items: [{ label: "光互联", detail: "1.6Tbps" }],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "Q4 启动集群试点",
          coreMessage: "联合三大数据中心落地",
          visualAnchor: "三步行动卡",
          items: [],
          image: "",
        },
      ],
    });

    const runtime = {
      async *run(req: { instructions: string }) {
        if (req.instructions.includes("presentation strategist")) {
          yield { type: "text", text: outlineJson };
          yield { type: "done", text: outlineJson };
          return;
        }
        yield {
          type: "done",
          text: "# Deck DESIGN.md\n```css\n:root { --bg: #FAF8F4; --ink: #141414; --accent: #C83E2B; }\n```",
        };
      },
    };

    const res = await preparePresentationDeckContext({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5", apiKey: "test" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      title: "新一代光子计算架构",
      prompt: "做一份光子计算技术白皮书 PPT",
      inspirationService: inspSvc,
      enableOutlineInTests: true,
      enablePipelineLlmInTests: true,
    });

    expect(datavizQueries.length).toBeGreaterThanOrEqual(1);
    expect(slideQueries.length).toBeGreaterThanOrEqual(2);
    for (const q of [...datavizQueries, ...slideQueries]) {
      expect(typeof q).toBe("string");
      expect((q ?? "").trim().length).toBeGreaterThan(2);
    }
    // Concurrent parallel execution across slides (at least 2 searches overlap in flight)
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);
    expect(res.structureRefCount).toBe(4);
  });
});
