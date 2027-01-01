import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildBackgroundArtifactPrompt,
  extractGeneratedHtml,
  mountLoomCanvasArtifactJobRoutes,
  reconcileStaleCanvasArtifactNodes,
} from "./loom-canvas-artifact-jobs.js";

const ACTOR_A: Actor = {
  userId: "user-a",
  spaceId: "space-a",
  email: "a@example.com",
  isDeploymentOwner: true,
};

const ACTOR_B: Actor = {
  userId: "user-b",
  spaceId: "space-a",
  email: "b@example.com",
  isDeploymentOwner: false,
};

describe("extractGeneratedHtml", () => {
  it("extracts raw HTML5 documents cleanly", () => {
    const html = extractGeneratedHtml("<!DOCTYPE html><html><body><h1>Hi</h1></body></html>");
    expect(html).toBe("<!DOCTYPE html><html><body><h1>Hi</h1></body></html>");
  });

  it("extracts HTML inside markdown fenced blocks", () => {
    const raw = [
      "下面是生成好的页面：",
      "```html",
      "<!DOCTYPE html><html><head><title>Test</title></head><body><main>OK</main></body></html>",
      "```",
      "已完成。",
    ].join("\n");
    expect(extractGeneratedHtml(raw)).toBe(
      "<!DOCTYPE html><html><head><title>Test</title></head><body><main>OK</main></body></html>",
    );
  });

  it("strips surrounding prose from un-fenced HTML documents", () => {
    const raw = "好的，页面如下：\n<!doctype html><html><body><p>Hello</p></body></html>\n完毕";
    expect(extractGeneratedHtml(raw)).toBe("<!doctype html><html><body><p>Hello</p></body></html>");
  });

  it("wraps valid HTML body fragments into a complete document", () => {
    const fragment = extractGeneratedHtml("<main><h1>Card</h1></main>");
    expect(fragment).toContain("<!DOCTYPE html>");
    expect(fragment).toContain("<main><h1>Card</h1></main>");
    expect(fragment).toContain("</html>");
  });

  it("returns null for non-HTML explanatory text", () => {
    expect(extractGeneratedHtml("请告诉我更多信息后我再帮您生成网页。")).toBeNull();
    expect(extractGeneratedHtml("   ")).toBeNull();
  });
});

describe("mountLoomCanvasArtifactJobRoutes", () => {
  const tmpDirs: string[] = [];

  function makeDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "loom-artifact-jobs-"));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns 202, tracks running state, writes extracted HTML to workspace, and transitions to succeeded", async () => {
    let resolveRun!: (value: string) => void;
    const runPromise = new Promise<string>((resolve) => {
      resolveRun = resolve;
    });

    const dataDir = makeDataDir();
    const app = new Hono();
    const runPersonalAssetPrompt = vi.fn().mockReturnValue(runPromise);
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个极简个人作品集网页",
        format: "html",
        outputPath: "outputs/pages/canvas-web-test.html",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as {
      job: { id: string; status: string; phase: string; detail?: string; outputPath: string };
    };
    expect(job.status).toBe("running");
    expect(job.phase).toBe("planning");
    expect(job.outputPath).toBe("outputs/pages/canvas-web-test.html");

    const runningRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
    );
    expect(runningRes.status).toBe(200);
    expect(((await runningRes.json()) as { job: { status: string } }).job.status).toBe("running");

    resolveRun("```html\n<!DOCTYPE html><html><body><h1>Portfolio</h1></body></html>\n```");
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as { job: { status: string; phase: string } };
      expect(body.job.status).toBe("succeeded");
      expect(body.job.phase).toBe("done");
    });

    const writtenFile = join(
      dataDir,
      "loom-workspaces",
      "space-a",
      "chief",
      "outputs/pages/canvas-web-test.html",
    );
    expect(existsSync(writtenFile)).toBe(true);
    const writtenContent = readFileSync(writtenFile, "utf8");
    expect(writtenContent.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(writtenContent).toContain("<body><h1>Portfolio</h1></body></html>");
    expect(writtenContent).toContain('data-loom-webfont-bundle="true"');
  });

  it("includes existing workspace HTML when updating an existing outputPath", async () => {
    const dataDir = makeDataDir();
    const pagePath = join(dataDir, "loom-workspaces", "space-a", "chief", "outputs/pages");
    mkdirSync(pagePath, { recursive: true });
    writeFileSync(
      join(pagePath, "canvas-web-existing.html"),
      "<!DOCTYPE html><html><body><header>Old Hero</header></body></html>",
      "utf8",
    );

    const app = new Hono();
    const runPersonalAssetPrompt = vi
      .fn()
      .mockResolvedValue("<!DOCTYPE html><html><body><header>New Hero</header></body></html>");
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "把标题改成 New Hero",
        format: "html",
        outputPath: "outputs/pages/canvas-web-existing.html",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };

    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });

    const passedPrompt = String(runPersonalAssetPrompt.mock.calls[0]?.[1] ?? "");
    expect(passedPrompt).toContain("<header>Old Hero</header>");
    expect(readFileSync(join(pagePath, "canvas-web-existing.html"), "utf8")).toContain("New Hero");
  });

  it("rejects path traversal and isolates jobs by actor", async () => {
    const app = new Hono();
    let currentActor: Actor = ACTOR_A;
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir: makeDataDir(),
      sessionActor: async () => currentActor,
      runPersonalAssetPrompt: async () => "<!DOCTYPE html><html><body>OK</body></html>",
    });

    const badPathRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "生成网页",
        format: "html",
        outputPath: "../evil.html",
      }),
    });
    expect(badPathRes.status).toBe(400);

    const badSourceRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "生成网页",
        format: "html",
        outputPath: "outputs/pages/canvas-web-1.html",
        sourcePath: "../secret.html",
      }),
    });
    expect(badSourceRes.status).toBe(400);

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "生成演示",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-1.html",
      }),
    });
    const { job } = (await startRes.json()) as { job: { id: string } };

    currentActor = ACTOR_B;
    const otherRes = await app.request(
      `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
    );
    expect(otherRes.status).toBe(404);
  });

  it("loads existing HTML from sourcePath when generating a new version at outputPath", async () => {
    const dataDir = makeDataDir();
    const pagesDir = join(dataDir, "loom-workspaces", "space-a", "chief", "outputs/pages");
    mkdirSync(pagesDir, { recursive: true });
    writeFileSync(
      join(pagesDir, "canvas-web-v1.html"),
      "<!DOCTYPE html><html><body><section>Version One</section></body></html>",
      "utf8",
    );

    const app = new Hono();
    const runPersonalAssetPrompt = vi
      .fn()
      .mockResolvedValue("<!DOCTYPE html><html><body><section>Version Two</section></body></html>");
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "保留排版，把文案改成 Version Two",
        format: "html",
        sourcePath: "outputs/pages/canvas-web-v1.html",
        outputPath: "outputs/pages/canvas-web-v2.html",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };

    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });

    const passedPrompt = String(runPersonalAssetPrompt.mock.calls[0]?.[1] ?? "");
    expect(passedPrompt).toContain("<section>Version One</section>");
    expect(readFileSync(join(pagesDir, "canvas-web-v1.html"), "utf8")).toContain("Version One");
    expect(readFileSync(join(pagesDir, "canvas-web-v2.html"), "utf8")).toContain("Version Two");
  });

  it("recovers stale running artifact jobs as failed on server restart", async () => {
    const dataDir = makeDataDir();
    const engineDir = join(dataDir, "loom-engine");
    mkdirSync(engineDir, { recursive: true });
    writeFileSync(
      join(engineDir, "loom-canvas-artifact-jobs.json"),
      JSON.stringify([
        {
          id: "job-crashed-artifact",
          ownerKey: "space-a::user-a::chief",
          agentId: "chief",
          format: "html",
          outputPath: "outputs/pages/crashed.html",
          status: "running",
          phase: "generating",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ]),
      "utf8",
    );

    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt: async () => "",
    });

    const res = await app.request(
      "/api/loom/agents/chief/canvas/generate-artifact/jobs/job-crashed-artifact",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { job: { status: string; phase: string; error?: string } };
    expect(body.job.status).toBe("failed");
    expect(body.job.phase).toBe("failed");
    expect(body.job.error).toContain("重启");
  });

  it("injects bound DESIGN.md when designSystemId is passed for webpage or presentation generation", async () => {
    const dataDir = makeDataDir();
    const runPersonalAssetPrompt = vi.fn(
      async (_scope: { userId: string; spaceId: string }, _prompt: string) =>
        '<!DOCTYPE html><html><body><section class="slide">Bound Deck</section></body></html>',
    );
    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个产品发布会 PPT",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-ds.html",
        designSystemId: "preset-ethereal-mist-obsidian",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };

    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });

    const passedPrompt = String(runPersonalAssetPrompt.mock.calls[0]?.[1] ?? "");
    expect(passedPrompt).toContain(
      "[必须严格遵循的用户设计系统规范：Ethereal Mist & Sculpted Obsidian Studio]",
    );
    expect(passedPrompt).toContain("## Materials & Surface Craft");
  });

  it("includes concise anti-slop craft rules, compact visual tokens, contrast floor, and 390px reflow in webpage prompts", () => {
    const prompt = buildBackgroundArtifactPrompt({
      prompt: "做一个极简智能硬件官网首页",
      format: "html",
      outputPath: "outputs/pages/hardware.html",
    });

    expect(prompt).toMatch(/反 AI 味|HTML 网页写码工艺核心铁律/);
    expect(prompt).toContain("var(--loom-font-display)");
    expect(prompt).toContain("390px");
    // Compact token anchor replaces the bloated 330-line YAML dump
    expect(prompt).toContain("基础视觉令牌锚点");
    expect(prompt).not.toContain("surface-container-highest");
  });

  it("places applied Design System cards on canvas with explicit edges, never dark-binds unrelated cards, and supports multiple Design Systems on one canvas", async () => {
    const dataDir = makeDataDir();
    const workspaceRoot = join(dataDir, "loom-workspaces", ACTOR_A.spaceId, "chief");
    const anchorDir = join(workspaceRoot, ".loom", "artifact-previews");
    mkdirSync(anchorDir, { recursive: true });
    const anchorPath = join(anchorDir, "hero-desktop.png");
    writeFileSync(anchorPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Seed canvas state with two target cards in a real project
    const { LoomCanvasStore } = await import("@designpod/studio-engine/canvas-store");
    const canvasStore = new LoomCanvasStore(() => workspaceRoot);
    const createdProj = await canvasStore.createProject(`${ACTOR_A.spaceId}::chief`, "品牌项目");
    const projectId = createdProj.id;

    // Seed a legacy stale anchorPreview in project-meta.json to verify it is NEVER silently injected!
    const { loadProjectConstitution, persistProjectAnchorPreview } = await import(
      "@designpod/adapters/loom-design-loop"
    );
    persistProjectAnchorPreview(workspaceRoot, projectId, {
      cardId: "card-hero",
      title: "旗舰官网首屏",
      kind: "webpage",
      previewPath: anchorPath,
    });

    await canvasStore.patchCanvasState({
      agentId: `${ACTOR_A.spaceId}::chief`,
      projectId,
      changes: {
        workbenchBasicNodes: [
          { id: "card-ppt-1", kind: "artifact", x: 1400, y: 120, width: 640, height: 360 },
          { id: "card-web-2", kind: "page", x: 2400, y: 120, width: 640, height: 800 },
        ],
        workbenchEdges: [],
      },
      base: {},
      expectedRevision: 0,
    });

    // Pick a second built-in Design System from the seeded store so we test 2 real Design Systems on one canvas
    const { LoomDesignSystemStore } = await import("@designpod/studio-engine/design-system");
    const dsStore = new LoomDesignSystemStore(
      join(dataDir, "loom-engine", "design-systems", ACTOR_A.spaceId),
    );
    const secondDs = dsStore
      .list()
      .assets.find((item) => item.id !== "preset-ethereal-mist-obsidian")!;
    expect(secondDs).toBeDefined();

    const runPersonalAssetPrompt = vi.fn(
      async (
        _scope: { userId: string; spaceId: string },
        _prompt: string,
        _imagePaths?: readonly string[],
      ) => '<!DOCTYPE html><html><body><section class="slide">Series Deck</section></body></html>',
    );
    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt,
    });

    // Card 1: explicitly uses preset-ethereal-mist-obsidian -> MUST materialize DS card + edge on canvas,
    // MUST NOT inherit stale anchorPreview screenshot, and MUST NOT lock the project!
    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "帮我生成一个述职汇报的 PPT",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-series.html",
        projectId,
        cardId: "card-ppt-1",
        title: "述职汇报 PPT",
        designSystemId: "preset-ethereal-mist-obsidian",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };

    let job1CanvasRev: number | undefined;
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as {
        job: { status: string; canvasSyncRevision?: number };
      };
      expect(body.job.status).toBe("succeeded");
      job1CanvasRev = body.job.canvasSyncRevision;
    });
    expect(job1CanvasRev).toBeGreaterThan(0);

    const firstPrompt = String(runPersonalAssetPrompt.mock.calls[0]?.[1] ?? "");
    const firstImages = (runPersonalAssetPrompt.mock.calls[0]?.[2] ?? []) as readonly string[];
    expect(firstPrompt).not.toContain("旗舰视觉锚点卡片");
    expect(firstImages).not.toContain(anchorPath);
    // Project constitution MUST NOT have been secretly locked to preset-ethereal-mist-obsidian!
    const savedConstitution = loadProjectConstitution(workspaceRoot, projectId);
    expect(savedConstitution?.designSystemId).toBeUndefined();

    // Card 2 on the SAME project omits designSystemId -> MUST NOT silently inherit Card 1's DESIGN.md!
    const secondRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个极简黑白摄影展介绍页",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-free.html",
        projectId,
        cardId: "card-free-2",
      }),
    });
    expect(secondRes.status).toBe(202);
    const { job: job2 } = (await secondRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job2.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });
    const secondPrompt = String(runPersonalAssetPrompt.mock.calls[1]?.[1] ?? "");
    expect(secondPrompt).not.toContain("Ethereal Mist & Sculpted Obsidian Studio");

    // Card 3 on the SAME project explicitly binds the SECOND Design System -> both DS cards coexist!
    const thirdRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个硬件暗房产品页",
        format: "html",
        outputPath: "outputs/pages/canvas-web-dark.html",
        projectId,
        cardId: "card-web-2",
        designSystemId: secondDs.id,
      }),
    });
    expect(thirdRes.status).toBe(202);
    const { job: job3 } = (await thirdRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job3.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });

    const snapAfterTwo = await canvasStore.getCanvasState(`${ACTOR_A.spaceId}::chief`, projectId);
    const basicNodes = (snapAfterTwo.state.workbenchBasicNodes ?? []) as Array<{
      id: string;
      kind: string;
      designSystemId?: string;
    }>;
    const edges = (snapAfterTwo.state.workbenchEdges ?? []) as Array<{
      source: string;
      target: string;
    }>;
    const ds1Node = basicNodes.find(
      (n) => n.kind === "design-system" && n.designSystemId === "preset-ethereal-mist-obsidian",
    );
    const ds2Node = basicNodes.find(
      (n) => n.kind === "design-system" && n.designSystemId === secondDs.id,
    );
    expect(ds1Node).toBeDefined();
    expect(ds2Node).toBeDefined();
    expect(edges).toContainEqual(
      expect.objectContaining({ source: ds1Node!.id, target: "card-ppt-1" }),
    );
    expect(edges).toContainEqual(
      expect.objectContaining({ source: ds2Node!.id, target: "card-web-2" }),
    );

    // Switching card-ppt-1 from DS1 to DS2 MUST re-wire its edge cleanly (no stale DS1 -> card-ppt-1 edge)
    const switchRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "把述职汇报 PPT 换成暗房硬件风",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-series.html",
        projectId,
        cardId: "card-ppt-1",
        designSystemId: secondDs.id,
      }),
    });
    expect(switchRes.status).toBe(202);
    const { job: jobSwitch } = (await switchRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${jobSwitch.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });

    const snapAfterSwitch = await canvasStore.getCanvasState(
      `${ACTOR_A.spaceId}::chief`,
      projectId,
    );
    const switchedDsNodes = (
      (snapAfterSwitch.state.workbenchBasicNodes ?? []) as Array<{
        id: string;
        kind: string;
        designSystemId?: string;
      }>
    ).filter((n) => n.kind === "design-system");
    const switchedEdges = (snapAfterSwitch.state.workbenchEdges ?? []) as Array<{
      source: string;
      target: string;
    }>;
    // Still exactly 2 Design System cards (no duplicates!)
    expect(switchedDsNodes).toHaveLength(2);
    // card-ppt-1 is now wired ONLY to ds2Node, NOT ds1Node
    expect(switchedEdges).toContainEqual(
      expect.objectContaining({ source: ds2Node!.id, target: "card-ppt-1" }),
    );
    expect(switchedEdges).not.toContainEqual(
      expect.objectContaining({ source: ds1Node!.id, target: "card-ppt-1" }),
    );

    // 2-hop transitive inheritance: deriving a detail page wired from `card-web-2` (which uses DS2)
    // WITHOUT explicitly passing `designSystemId` MUST inherit DS2 and link `ds2Node -> card-detail-2`.
    const snapBeforeDetail = await canvasStore.getCanvasState(
      `${ACTOR_A.spaceId}::chief`,
      projectId,
    );
    const prevEdges = (snapBeforeDetail.state.workbenchEdges ?? []) as Array<{
      id: string;
      source: string;
      target: string;
    }>;
    const prevNodes = Array.isArray(snapBeforeDetail.state.workbenchBasicNodes)
      ? snapBeforeDetail.state.workbenchBasicNodes
      : [];
    await canvasStore.patchCanvasState({
      agentId: `${ACTOR_A.spaceId}::chief`,
      projectId,
      changes: {
        workbenchBasicNodes: [
          ...prevNodes,
          { id: "card-detail-2", kind: "page", title: "硬件参数详情页", x: 1200, y: 120 },
        ],
        workbenchEdges: [
          ...prevEdges,
          { id: "edge-home-to-detail", source: "card-web-2", target: "card-detail-2" },
        ],
      },
      base: snapBeforeDetail.state,
      expectedRevision: snapBeforeDetail.revision,
    });

    const detailRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "生成该产品的参数详情页",
        format: "html",
        outputPath: "outputs/pages/canvas-web-detail-2.html",
        projectId,
        cardId: "card-detail-2",
      }),
    });
    expect(detailRes.status).toBe(202);
    const { job: jobDetail } = (await detailRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${jobDetail.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });

    const snapAfterDetail = await canvasStore.getCanvasState(
      `${ACTOR_A.spaceId}::chief`,
      projectId,
    );
    const detailEdges = (snapAfterDetail.state.workbenchEdges ?? []) as Array<{
      source: string;
      target: string;
    }>;
    expect(detailEdges).toContainEqual(
      expect.objectContaining({ source: ds2Node!.id, target: "card-detail-2" }),
    );
    // Prompt sent to generator MUST include DS2's name/tokens via 2-hop inheritance
    const detailPromptText = runPersonalAssetPrompt.mock.calls.at(-1)?.[1] ?? "";
    expect(detailPromptText).toContain(secondDs.name);

    // 0ms-debounce path: brand-new card NOT yet persisted in canvas-state.json passes upstreamCardIds: ["card-web-2"]
    // and MUST still inherit DS2 and link `ds2Node -> card-pricing-unsaved`.
    const pricingRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "生成配套定价页",
        format: "html",
        outputPath: "outputs/pages/canvas-web-pricing-2.html",
        projectId,
        cardId: "card-pricing-unsaved",
        upstreamCardIds: ["card-web-2"],
      }),
    });
    expect(pricingRes.status).toBe(202);
    const { job: jobPricing } = (await pricingRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${jobPricing.id}`,
      );
      const body = (await poll.json()) as { job: { status: string } };
      expect(body.job.status).toBe("succeeded");
    });
    const snapAfterPricing = await canvasStore.getCanvasState(
      `${ACTOR_A.spaceId}::chief`,
      projectId,
    );
    const pricingEdges = (snapAfterPricing.state.workbenchEdges ?? []) as Array<{
      source: string;
      target: string;
    }>;
    expect(pricingEdges).toContainEqual(
      expect.objectContaining({ source: ds2Node!.id, target: "card-pricing-unsaved" }),
    );
    const pricingPromptText = runPersonalAssetPrompt.mock.calls.at(-1)?.[1] ?? "";
    expect(pricingPromptText).toContain(secondDs.name);
  });

  it("runs through the shared streaming kernel with live streamHtml, concurrent image slots, immediate v1 completion, and non-blocking async polish", async () => {
    const dataDir = makeDataDir();
    let releaseTail!: () => void;
    const tailGate = new Promise<void>((resolve) => {
      releaseTail = resolve;
    });
    let releasePolish!: (val: { repaired: boolean; html: string; defectCount: number }) => void;
    const polishGate = new Promise<{ repaired: boolean; html: string; defectCount: number }>(
      (resolve) => {
        releasePolish = resolve;
      },
    );

    const runtimeRunMock = vi.fn(async function* () {
      yield {
        type: "text" as const,
        text: [
          "<!DOCTYPE html><html lang='zh-CN'><head><style>body{margin:0;background:#fff;color:#111;}</style></head><body>",
          "<header><h1>Streamed Obsidian Hardware</h1></header>",
          '<section><img data-loom-image-prompt="minimal studio product photo of matte black headphones" data-loom-aspect="16:9" alt="Hero" /><p>Crafted acoustic design with precision anodized aluminum chassis.</p></section>',
        ].join(""),
      };
      await tailGate;
      yield {
        type: "text" as const,
        text: "<footer><p>Footer v1</p></footer></body></html>",
      };
      yield { type: "done" as const, text: "" };
    });

    const generateMock = vi.fn(async () => ({ taskId: "img-task-1" }));
    const waitForTaskMock = vi.fn(async () => ({
      status: "done",
      file: { name: "outputs/images/slot-hero.png" },
    }));

    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR_A,
      runtime: { run: runtimeRunMock } as never,
      resolveModel: async () =>
        ({
          provider: "openai",
          modelId: "gpt-5.4",
          apiKey: "test-key",
        }) as never,
      mediaService: {
        generate: generateMock,
        waitForTask: waitForTaskMock,
        getConfig: async () => ({
          providers: {
            openai: { enabled: true, configured: true },
          },
        }),
      } as never,
      mediaReady: Promise.resolve(),
      enableStreamSlotsInTests: true,
      runAsyncPolishOverride: async ({ onPhase }) => {
        onPhase("polishing");
        return await polishGate;
      },
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "生成一个高端声学耳机官网首页",
        format: "html",
        outputPath: "outputs/pages/stream-unified.html",
        cardId: "card-stream-1",
        title: "声学耳机官网",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };

    // Mid-stream: streamHtml & concurrent image slot URL MUST be exposed while still running!
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as {
        job: {
          status: string;
          streamRevision?: number;
          streamHtml?: string;
          streamImageSlots?: Record<string, string>;
        };
      };
      expect(body.job.status).toBe("running");
      expect(body.job.streamRevision).toBeGreaterThanOrEqual(1);
      expect(body.job.streamHtml).toContain("Streamed Obsidian Hardware");
      expect(body.job.streamImageSlots?.["stream-slot-1"]).toBe(
        "/api/loom/files/agent/chief/outputs/images/slot-hero.png",
      );
    });

    // Release HTML stream tail while polishGate is STILL unresolved:
    // Job MUST succeed immediately with v1 on disk + polishPhase === "working"!
    releaseTail();
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as {
        job: { status: string; phase: string; polishPhase?: string };
      };
      expect(body.job.status).toBe("succeeded");
      expect(body.job.phase).toBe("done");
      expect(body.job.polishPhase).toBe("working");
    });

    const writtenFile = join(
      dataDir,
      "loom-workspaces",
      "space-a",
      "chief",
      "outputs/pages/stream-unified.html",
    );
    const v1Content = readFileSync(writtenFile, "utf8");
    expect(v1Content).toContain("Streamed Obsidian Hardware");
    expect(v1Content).toContain("/api/loom/files/agent/chief/outputs/images/slot-hero.png");
    expect(v1Content).toContain("Footer v1");

    // Now resolve non-blocking async polish: v2 overwrites outputPath & flags polishRevised!
    releasePolish({
      repaired: true,
      html: "<!DOCTYPE html><html><body><h1>Polished v2</h1></body></html>",
      defectCount: 2,
    });
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as {
        job: { polishPhase?: string; polishRevised?: boolean; polishDetail?: string };
      };
      expect(body.job.polishPhase).toBe("done");
      expect(body.job.polishRevised).toBe(true);
      expect(body.job.polishDetail).toContain("2");
    });
    expect(readFileSync(writtenFile, "utf8")).toContain("Polished v2");
  });

  it("reconciles stale running webpage and presentation cards from the job ledger while preserving active or newer runs", async () => {
    const dataDir = makeDataDir();
    const engineDataRoot = join(dataDir, "loom-engine");
    mkdirSync(engineDataRoot, { recursive: true });
    const compositeKey = `${ACTOR_A.spaceId}::chief`;
    const workspaceDir = join(dataDir, "loom-workspaces", ACTOR_A.spaceId, "chief");
    mkdirSync(workspaceDir, { recursive: true });

    const { LoomCanvasStore } = await import("@designpod/studio-engine/canvas-store");
    const canvasStore = new LoomCanvasStore((key) => (key === compositeKey ? workspaceDir : null));

    const now = Date.now();
    await canvasStore.patchCanvasState({
      agentId: compositeKey,
      projectId: "default",
      base: {},
      expectedRevision: 0,
      changes: {
        workbenchBasicNodes: [
          {
            id: "ppt-stuck-succeeded",
            kind: "page",
            artifactFormat: "presentation",
            generation: {
              requestId: "req-1",
              status: "running",
              previewPath: "outputs/presentations/canvas-ppt-aaa11111.html",
              startedAt: now - 60_000,
            },
          },
          {
            id: "web-stuck-failed",
            kind: "page",
            artifactFormat: "html",
            generation: {
              requestId: "req-2",
              status: "running",
              previewPath: "outputs/pages/canvas-web-bbb22222.html",
              startedAt: now - 50_000,
            },
          },
          {
            id: "ppt-live-running",
            kind: "page",
            artifactFormat: "presentation",
            generation: {
              requestId: "req-3",
              status: "running",
              previewPath: "outputs/presentations/canvas-ppt-ccc33333.html",
              startedAt: now - 5_000,
            },
          },
          {
            id: "ppt-regenerating-new",
            kind: "page",
            artifactFormat: "presentation",
            projectFilePath: "outputs/presentations/canvas-ppt-old.html",
            generation: {
              requestId: "req-4-new",
              status: "running",
              previewPath: "outputs/presentations/canvas-ppt-new.html",
              startedAt: now,
            },
          },
        ],
      },
    });

    writeFileSync(
      join(engineDataRoot, "loom-canvas-artifact-jobs.json"),
      JSON.stringify([
        {
          id: "job-1",
          ownerKey: `${ACTOR_A.spaceId}::${ACTOR_A.userId}::chief`,
          agentId: "chief",
          projectId: "default",
          cardId: "ppt-stuck-succeeded",
          format: "presentation",
          outputPath: "outputs/presentations/canvas-ppt-aaa11111.html",
          status: "succeeded",
          phase: "done",
          createdAt: new Date(now - 60_000).toISOString(),
          updatedAt: new Date(now - 20_000).toISOString(),
        },
        {
          id: "job-2",
          ownerKey: `${ACTOR_A.spaceId}::${ACTOR_A.userId}::chief`,
          agentId: "chief",
          projectId: "default",
          cardId: "web-stuck-failed",
          format: "html",
          outputPath: "outputs/pages/canvas-web-bbb22222.html",
          status: "failed",
          phase: "failed",
          error: "后台服务已重启，请点击重新生成",
          createdAt: new Date(now - 50_000).toISOString(),
          updatedAt: new Date(now - 10_000).toISOString(),
        },
        {
          id: "job-3",
          ownerKey: `${ACTOR_A.spaceId}::${ACTOR_A.userId}::chief`,
          agentId: "chief",
          projectId: "default",
          cardId: "ppt-live-running",
          format: "presentation",
          outputPath: "outputs/presentations/canvas-ppt-ccc33333.html",
          status: "running",
          phase: "generating",
          createdAt: new Date(now - 5_000).toISOString(),
          updatedAt: new Date(now - 1_000).toISOString(),
        },
        {
          id: "job-4-old",
          ownerKey: `${ACTOR_A.spaceId}::${ACTOR_A.userId}::chief`,
          agentId: "chief",
          projectId: "default",
          cardId: "ppt-regenerating-new",
          format: "presentation",
          outputPath: "outputs/presentations/canvas-ppt-old.html",
          status: "succeeded",
          phase: "done",
          createdAt: new Date(now - 120_000).toISOString(),
          updatedAt: new Date(now - 90_000).toISOString(),
        },
      ]),
      "utf8",
    );

    const rawSnap = await canvasStore.getCanvasState(compositeKey, "default");
    const reconciled = await reconcileStaleCanvasArtifactNodes({
      engineDataRoot,
      canvasStore,
      compositeKey,
      spaceId: ACTOR_A.spaceId,
      agentId: "chief",
      projectId: "default",
      snapshot: rawSnap,
    });

    const nodes = (reconciled.state.workbenchBasicNodes ?? []) as Array<Record<string, any>>;
    const byId = new Map(nodes.map((n) => [n.id, n]));

    // 1. Stuck presentation card recovered to succeeded + ready + projectFilePath
    expect(byId.get("ppt-stuck-succeeded")?.projectFilePath).toBe(
      "outputs/presentations/canvas-ppt-aaa11111.html",
    );
    expect(byId.get("ppt-stuck-succeeded")?.artifact?.status).toBe("ready");
    expect(byId.get("ppt-stuck-succeeded")?.generation?.status).toBe("succeeded");

    // 2. Stuck webpage card recovered to failed with persisted error
    expect(byId.get("web-stuck-failed")?.generation?.status).toBe("failed");
    expect(byId.get("web-stuck-failed")?.generation?.error).toContain("重启");

    // 3. Genuinely active in-flight job stays running
    expect(byId.get("ppt-live-running")?.generation?.status).toBe("running");

    // 4. Fresh regeneration on same card is NOT overwritten by an older settled job
    expect(byId.get("ppt-regenerating-new")?.generation?.status).toBe("running");

    // Verify reconciliation persisted to canvasStore
    const persisted = await canvasStore.getCanvasState(compositeKey, "default");
    const persistedNodes = (persisted.state.workbenchBasicNodes ?? []) as Array<
      Record<string, any>
    >;
    expect(persistedNodes.find((n) => n.id === "ppt-stuck-succeeded")?.generation?.status).toBe(
      "succeeded",
    );
  });

  it("patches the canvas card to failed immediately when a background job throws", async () => {
    const dataDir = makeDataDir();
    const compositeKey = `${ACTOR_A.spaceId}::chief`;
    const workspaceDir = join(dataDir, "loom-workspaces", ACTOR_A.spaceId, "chief");
    mkdirSync(workspaceDir, { recursive: true });
    const { LoomCanvasStore } = await import("@designpod/studio-engine/canvas-store");
    const canvasStore = new LoomCanvasStore((key) => (key === compositeKey ? workspaceDir : null));

    await canvasStore.patchCanvasState({
      agentId: compositeKey,
      projectId: "default",
      base: {},
      expectedRevision: 0,
      changes: {
        workbenchBasicNodes: [
          {
            id: "card-will-fail",
            kind: "page",
            artifactFormat: "html",
            generation: {
              requestId: "req-fail",
              status: "running",
              previewPath: "outputs/pages/will-fail.html",
            },
          },
        ],
      },
    });

    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      canvasStore,
      sessionActor: async () => ACTOR_A,
      runPersonalAssetPrompt: async () => {
        throw new Error("Upstream model quota exceeded");
      },
    });

    const res = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "生成一个品牌官网",
        format: "html",
        outputPath: "outputs/pages/will-fail.html",
        projectId: "default",
        cardId: "card-will-fail",
      }),
    });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };

    await vi.waitFor(async () => {
      const snap = await canvasStore.getCanvasState(compositeKey, "default");
      const nodes = (snap.state.workbenchBasicNodes ?? []) as Array<Record<string, any>>;
      const card = nodes.find((n) => n.id === "card-will-fail");
      expect(card?.generation?.status).toBe("failed");
      expect(card?.generation?.error).toContain("Upstream model quota exceeded");
    });

    const poll = await app.request(
      `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
    );
    const body = (await poll.json()) as { job: { status: string } };
    expect(body.job.status).toBe("failed");
  });

  it("forwards multi-screen V7 designSystemHasFullPageSlices and slice labels in buildBackgroundArtifactPrompt", () => {
    const prompt = buildBackgroundArtifactPrompt({
      prompt: "做一个空间设计事务所中文官网",
      format: "html",
      outputPath: "outputs/pages/studio.html",
      title: "素境事务所",
      designSystem: {
        name: "Atmospheric Horizon Studio · v7",
        markdown:
          '---\nschema: "loom.design-system/v7"\nschema_version: "7.0"\ndepth: "full"\n---\n# Tokens',
        hasCoverReference: true,
        schemaVersion: "7.0",
        depth: "full",
        granularity: "site",
      },
      designSystemHasFullPageSlices: true,
      designSystemReferenceLabels: [
        "`ds-ref-slice-1.webp`：首屏实景",
        "`ds-ref-slice-6.webp`：页脚实景",
      ],
    });
    expect(prompt).toContain("ds-ref-slice-1.webp");
    expect(prompt).toContain("ds-ref-slice-6.webp");
  });
});
