import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@opendesignbot/contracts";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildBackgroundArtifactPrompt,
  extractGeneratedHtml,
  mountLoomCanvasArtifactJobRoutes,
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
      "[必须严格遵循的设计规范：Ethereal Mist & Sculpted Obsidian Studio]",
    );
    expect(passedPrompt).toContain("## Materials & Surface Craft");
  });

  it("includes concise anti-slop craft rules, compact visual tokens, contrast floor, and 390px reflow in webpage prompts", () => {
    const prompt = buildBackgroundArtifactPrompt({
      prompt: "做一个极简智能硬件官网首页",
      format: "html",
      outputPath: "outputs/pages/hardware.html",
    });

    expect(prompt).toContain("去 AI 模板化");
    expect(prompt).toContain("4.5:1");
    expect(prompt).toContain("var(--loom-font-display)");
    expect(prompt).toContain("data-loom-icon");
    expect(prompt).toContain("390px");
    // Compact token anchor replaces the bloated 330-line YAML dump
    expect(prompt).toContain("基础视觉令牌锚点");
    expect(prompt).not.toContain("surface-container-highest");
  });

  it("inherits Project Constitution DESIGN.md and anchor screenshot on canvas card jobs and persists bound DESIGN.md back", async () => {
    const dataDir = makeDataDir();
    const workspaceRoot = join(dataDir, "loom-workspaces", ACTOR_A.spaceId, "chief");
    const anchorDir = join(workspaceRoot, ".loom", "artifact-previews");
    mkdirSync(anchorDir, { recursive: true });
    const anchorPath = join(anchorDir, "hero-desktop.png");
    writeFileSync(anchorPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const { loadProjectConstitution, persistProjectAnchorPreview } = await import(
      "@opendesignbot/adapters/loom-design-loop"
    );
    persistProjectAnchorPreview(workspaceRoot, "proj-brand", {
      cardId: "card-hero",
      title: "旗舰官网首屏",
      kind: "webpage",
      previewPath: anchorPath,
    });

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

    // Card 1: explicitly binds DESIGN.md on proj-brand and receives the hero anchor screenshot
    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "帮我生成一个述职汇报的 PPT",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-series.html",
        projectId: "proj-brand",
        cardId: "card-ppt-1",
        title: "述职汇报 PPT",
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

    const firstPrompt = String(runPersonalAssetPrompt.mock.calls[0]?.[1] ?? "");
    const firstImages = (runPersonalAssetPrompt.mock.calls[0]?.[2] ?? []) as readonly string[];
    expect(firstPrompt).toContain("[项目视觉宪法 · Project Constitution (proj-brand)]");
    expect(firstPrompt).toContain("旗舰官网首屏");
    expect(firstImages).toContain(anchorPath);

    // Persisted DESIGN.md is now saved on proj-brand for main chat & subsequent cards
    const savedConstitution = loadProjectConstitution(workspaceRoot, "proj-brand");
    expect(savedConstitution?.designSystemId).toBe("preset-ethereal-mist-obsidian");

    // Card 2: omits designSystemId -> automatically inherits proj-brand's locked DESIGN.md
    const secondRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "再做一张配套产品介绍页",
        format: "html",
        outputPath: "outputs/pages/canvas-web-series.html",
        projectId: "proj-brand",
        cardId: "card-web-2",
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
    expect(secondPrompt).toContain(
      "[必须严格遵循的设计规范：Ethereal Mist & Sculpted Obsidian Studio]",
    );
    expect(secondPrompt).toContain("锁定设计系统");
  });
});
