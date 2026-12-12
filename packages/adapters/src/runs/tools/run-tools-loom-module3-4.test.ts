import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promptGalleryDbPath } from "@designpod/studio-engine/inspiration/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_AGENT_SKILLS } from "../../tools/builtin-skills.prompt.js";
import { findTools, partitionTools } from "../../tools/builtin-tool-bridge.js";
import { DESIGNPOD_STUDIO_SYSTEM_PROMPT } from "../assembly/run-instructions.prompt.js";
import type { RunContext } from "../assembly/run-context.js";
import { selectBuiltinToolsForRun } from "./run-tool-selection.js";
import type { ToolCall } from "./run-tool-gate.js";
import { loomToolHandlers } from "./run-tools-loom.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const TINY_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];

function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-module34-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient SQLite handle locks during cleanup.
    }
  }
});

function fakeContext(dataDir: string, spaceId = "space-m34", botId = "bot-m34"): RunContext {
  return {
    deps: { dataDir },
    run: { spaceId },
    bot: { id: botId },
    thread: { groupId: null },
    runModel: { provider: "openai", id: "gpt-4o-mini", apiKey: "test-key" },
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

describe("Module 3: Multimodal Creation Engine (Models, Tasks, Skills & Tool Deduplication)", () => {
  it("hides legacy upstream generate_image/generate_video when Loom workspace handles media, supports loom_media_tasks list/get & discoverability", async () => {
    const offered = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
      mediaImagesEnabled: false,
      mediaVideoEnabled: false,
    });
    const offeredNames = new Set(offered.map((t) => t.name));
    expect(offeredNames.has("generate_image")).toBe(false);
    expect(offeredNames.has("generate_video")).toBe(false);
    expect(offeredNames.has("loom_generate_media")).toBe(true);
    expect(offeredNames.has("loom_media_tasks")).toBe(true);
    expect(offeredNames.has("loom_inspiration")).toBe(true);

    const { deferred } = partitionTools(offered);
    const foundTasks = await findTools({ deferred }, { query: "media task video" });
    expect(JSON.stringify(foundTasks.result)).toContain("loom_media_tasks");
    const foundInsp = await findTools({ deferred }, { query: "inspiration daily report" });
    expect(JSON.stringify(foundInsp.result)).toContain("loom_inspiration");

    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);
    const agentKey = "space-m34::bot-m34";

    // Unconfigured models provide updated setupHint pointing to default model / provider settings
    const modelsRes = await runTool("loom_list_media_models", ctx, { surface: "all" });
    expect(modelsRes.ok).toBe(true);
    if (typeof modelsRes.setupHint === "string") {
      expect(modelsRes.setupHint).toContain("默认模型配置");
    }

    // Mock task list & lookup with agent scoping isolation
    const mockTasks = [
      {
        taskId: "task-img-1",
        agentId: agentKey,
        surface: "image",
        status: "done",
        model: "seedream-4.5",
        provider: "volc",
        prompt: "Architectural sunlight studio",
        file: { name: "outputs/images/studio.png", url: "", size: 1200 },
        createdAt: "2026-12-05T08:00:00.000Z",
        updatedAt: "2026-12-05T08:00:15.000Z",
      },
      {
        taskId: "task-vid-1",
        agentId: agentKey,
        surface: "video",
        status: "running",
        model: "seedance-2.0",
        provider: "volc",
        prompt: "Slow dolly-in neon courtyard",
        progress: ["Rendering frames"],
        createdAt: "2026-12-05T08:05:00.000Z",
        updatedAt: "2026-12-05T08:05:20.000Z",
      },
    ];
    vi.spyOn(services.mediaService, "listTasks").mockImplementation(async (query) => {
      expect(query.agentId).toBe(agentKey);
      const filtered = query.taskIds?.length
        ? mockTasks.filter((t) => query.taskIds!.includes(t.taskId))
        : mockTasks;
      return { tasks: filtered as never };
    });

    const listAll = await runTool("loom_media_tasks", ctx, { action: "list" });
    expect(listAll.ok).toBe(true);
    expect(listAll.runningCount).toBe(1);
    expect((listAll.tasks as Array<{ taskId: string }>)[0]!.taskId).toBe("task-vid-1");

    const listRunningVideo = await runTool("loom_media_tasks", ctx, {
      action: "list",
      surface: "video",
      status: "running",
    });
    expect(listRunningVideo.total).toBe(1);
    expect((listRunningVideo.tasks as Array<{ taskId: string }>)[0]!.taskId).toBe("task-vid-1");

    const getMissing = await runTool("loom_media_tasks", ctx, {
      action: "get",
      task_id: "nonexistent-task",
    });
    expect(String(getMissing.error)).toMatch(/not found/i);

    vi.spyOn(services.mediaService, "listTasks").mockResolvedValueOnce({
      tasks: [
        {
          taskId: "task-img-1",
          agentId: agentKey,
          surface: "image",
          status: "done",
          model: "seedream-4.5",
          provider: "volc",
          file: { name: "outputs/images/studio.png", url: "", size: 1200 },
          createdAt: "2026-12-05T08:00:00.000Z",
          updatedAt: "2026-12-05T08:00:15.000Z",
        } as never,
      ],
    });
    const getOne = await runTool("loom_media_tasks", ctx, {
      action: "get",
      task_id: "task-img-1",
    });
    expect(getOne.ok).toBe(true);
    expect((getOne.task as { taskId: string }).taskId).toBe("task-img-1");
  });
});

describe("Module 4: Inspiration Discovery Center (Gallery, Web/Brand, Canvas Pinning, News & Daily Report)", () => {
  it("supports gallery search/facets/item, web & brand inspiration search, add_to_canvas (image + browser), news/digest, and daily report management", async () => {
    const dataDir = makeDataDir();
    const ctx = fakeContext(dataDir);
    const services = getLoomServices(dataDir);
    const inspirationService = services.getInspirationService();

    // 1. Initialize gallery schema/seed then insert custom SQLite gallery item (keeps FTS triggers in sync)
    inspirationService.ensureSeeded();
    const dbPath = promptGalleryDbPath(inspirationService.inspirationDir);
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, url TEXT NOT NULL, title TEXT, prompt TEXT, model TEXT,
        params TEXT, tags TEXT, thumbnail_url TEXT, image_urls TEXT, author TEXT, description TEXT,
        published_at TEXT, extra TEXT, fetched_at TEXT NOT NULL, purpose TEXT, style TEXT, taxonomy_version INTEGER,
        UNIQUE(source, url)
      );
    `);
    db.prepare(`
      INSERT OR REPLACE INTO items (id, source, url, title, prompt, model, params, tags, thumbnail_url, image_urls, author, description, fetched_at, purpose, style, taxonomy_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      "gal-arch-1",
      "lexica",
      "https://example.com/item/gal-arch-1",
      "极简清水混凝土美术馆",
      "Brutalist concrete gallery bathed in warm afternoon sunlight, 35mm architectural photography",
      "midjourney-v6",
      JSON.stringify({ aspect: "16:9" }),
      JSON.stringify(["建筑空间", "极简主义"]),
      "https://example.com/thumbs/gal-arch-1.jpg",
      JSON.stringify(["https://example.com/full/gal-arch-1.png"]),
      "Studio A",
      "建筑空间参考",
      "2026-12-05T07:00:00.000Z",
      "photography",
      "minimal",
      1,
    );
    db.close();

    const searchGalleryRes = await runTool("loom_inspiration", ctx, {
      action: "search_gallery",
      q: "美术馆",
      limit: 10,
    });
    expect(searchGalleryRes.ok).toBe(true);
    const items = searchGalleryRes.items as Array<{ id: string; prompt?: string }>;
    expect(items.some((it) => it.id === "gal-arch-1")).toBe(true);

    const facetsRes = await runTool("loom_inspiration", ctx, { action: "get_gallery_facets" });
    expect(facetsRes.ok).toBe(true);

    const itemRes = await runTool("loom_inspiration", ctx, {
      action: "get_gallery_item",
      item_id: "gal-arch-1",
    });
    expect(itemRes.ok).toBe(true);
    expect((itemRes.item as { id: string }).id).toBe("gal-arch-1");

    const missingItem = await runTool("loom_inspiration", ctx, {
      action: "get_gallery_item",
      item_id: "missing-gallery-id",
    });
    expect(String(missingItem.error)).toMatch(/not found/i);

    // 2. Test add_to_canvas (image card via mocked getOriginalImageBuffer + live browser card)
    vi.spyOn(inspirationService, "getOriginalImageBuffer").mockResolvedValueOnce({
      contentType: "image/png",
      body: TINY_PNG_BYTES,
    });
    const pinnedImage = await runTool("loom_inspiration", ctx, {
      action: "add_to_canvas",
      card_kind: "image",
      item_id: "gal-arch-1",
    });
    expect(pinnedImage.ok).toBe(true);
    expect(pinnedImage.cardKind).toBe("image");
    expect(String(pinnedImage.filePath)).toMatch(/^assets\/inspiration-.*\.png$/);

    const pinnedBrowser = await runTool("loom_inspiration", ctx, {
      action: "add_to_canvas",
      card_kind: "browser",
      title: "Linear 官网灵感",
      browser_url: "https://linear.app",
      prompt: "参考深色精密光影层次",
    });
    expect(pinnedBrowser.ok).toBe(true);
    expect(pinnedBrowser.cardKind).toBe("browser");

    const canvasAfterPin = await runTool("loom_read_canvas", ctx, {});
    const state = canvasAfterPin.state as {
      workbenchImages: Array<Record<string, unknown>>;
      workbenchBasicNodes: Array<Record<string, unknown>>;
    };
    expect(state.workbenchImages.some((img) => img.id === pinnedImage.cardId)).toBe(true);
    expect(
      state.workbenchBasicNodes.some(
        (n) => n.id === pinnedBrowser.cardId && n.kind === "browser" && n.browserUrl === "https://linear.app",
      ),
    ).toBe(true);

    // 3. Seed web-inspiration.json and brand-inspiration.json -> search_web / search_brand
    const webFile = join(inspirationService.inspirationDir, "web-inspiration", "web-inspiration.json");
    mkdirSync(dirname(webFile), { recursive: true });
    writeFileSync(
      webFile,
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: "2026-12-05T08:00:00.000Z",
        sourceStatus: { godly: { ok: true } },
        items: [
          {
            id: "web-item-1",
            title: "Linear Precision Product Launch",
            description: "Dark monochrome SaaS hero",
            thumbnailUrl: "https://example.com/web-1.png",
            scope: "full-site",
            carrier: "live-page",
            liveUrl: "https://linear.app",
            category: "SaaS 工具",
            styles: ["极简"],
            tags: ["SaaS"],
            sourceId: "godly",
            sourceName: "Godly",
            fetchedAt: Date.now(),
          },
        ],
      }),
      "utf8",
    );

    const brandFile = join(
      inspirationService.inspirationDir,
      "brand-inspiration",
      "brand-inspiration.json",
    );
    mkdirSync(dirname(brandFile), { recursive: true });
    writeFileSync(
      brandFile,
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: "2026-12-05T08:00:00.000Z",
        sourceStatus: { brandnew: { ok: true } },
        items: [
          {
            id: "brand-item-1",
            title: "Aesop Botanical Packaging Identity",
            description: "Warm amber glass & serif editorial grid",
            thumbnailUrl: "https://example.com/brand-1.png",
            scope: "full-site",
            carrier: "screenshot",
            category: "消费零售",
            styles: ["编辑感"],
            tags: ["VI", "Packaging"],
            sourceId: "brandnew",
            sourceName: "Brand New",
            fetchedAt: Date.now(),
          },
        ],
      }),
      "utf8",
    );

    const webRes = await runTool("loom_inspiration", ctx, { action: "search_web", q: "Linear" });
    expect(webRes.ok).toBe(true);
    expect((webRes.items as Array<{ id: string }>).some((i) => i.id === "web-item-1")).toBe(true);

    const brandRes = await runTool("loom_inspiration", ctx, {
      action: "search_brand",
      q: "Aesop",
    });
    expect(brandRes.ok).toBe(true);
    expect((brandRes.items as Array<{ id: string }>).some((i) => i.id === "brand-item-1")).toBe(
      true,
    );

    // 4. News feed, AI digest, Daily Report list/get/generate & manage_sources
    const newsRes = await runTool("loom_inspiration", ctx, { action: "read_news", limit: 5 });
    expect(newsRes.ok).toBe(true);

    const digestRes = await runTool("loom_inspiration", ctx, { action: "read_ai_digest" });
    expect(digestRes.ok).toBe(true);

    const listReports = await runTool("loom_inspiration", ctx, {
      action: "list_daily_reports",
      kind: "design",
    });
    expect(listReports.ok).toBe(true);

    const getReport = await runTool("loom_inspiration", ctx, {
      action: "get_daily_report",
      kind: "design",
    });
    expect(getReport.ok).toBe(true);

    vi.spyOn(inspirationService, "generateDailyReport").mockReturnValueOnce({
      jobId: "job-daily-test-1",
      kind: "design",
      date: "2026-12-05",
      status: "running",
      progress: 0.2,
    } as never);
    const genReport = await runTool("loom_inspiration", ctx, {
      action: "generate_daily_report",
      kind: "design",
      force: true,
    });
    expect(genReport.ok).toBe(true);
    expect((genReport.job as { jobId: string }).jobId).toBe("job-daily-test-1");

    const initialSources = await runTool("loom_inspiration", ctx, {
      action: "manage_sources",
      kind: "design",
    });
    expect(initialSources.ok).toBe(true);
    const available = (
      initialSources.sources as { sources: Array<{ id: string; defaultEnabled?: boolean }> }
    ).sources;
    expect(available.length).toBeGreaterThan(1);
    const targetSrcId = available[0]!.id;

    const updatedSources = await runTool("loom_inspiration", ctx, {
      action: "manage_sources",
      kind: "design",
      enabled: false,
      disabled: [targetSrcId],
    });
    expect(updatedSources.ok).toBe(true);
    expect((updatedSources.sources as { disabled: string[] }).disabled).toContain(targetSrcId);
    expect(
      (updatedSources.settings as { byKind?: { design?: { enabled?: boolean } } })?.byKind?.design
        ?.enabled,
    ).toBe(false);

    // 5. Verify skills and prompt instructions for Modules 3 & 4
    const byName = new Map(BUILTIN_AGENT_SKILLS.map((s) => [s.name, s]));
    expect(byName.get("DesignPod Media")?.content).toContain("loom_media_tasks");
    expect(byName.get("DesignPod Media")?.content).toContain("图像与视频创作");
    expect(byName.get("DesignPod Music & Sound")?.content).toContain("Instrumental BGM");
    expect(byName.get("DesignPod Web Design")?.content).toContain("loom_inspiration");
    expect(byName.get("DesignPod Design System")?.content).toContain("search_brand");
    expect(byName.get("DesignPod Inspiration")?.content).toContain("add_to_canvas");
    expect(byName.get("DesignPod Daily Report")?.content).toContain("manage_sources");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_media_tasks");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_inspiration");
  });
});
