import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { Actor } from "@designpod/contracts";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountLoomCanvasArtifactJobRoutes } from "./loom-canvas-artifact-jobs.js";

const ACTOR: Actor = {
  userId: "user-a",
  spaceId: "space-a",
  email: "a@example.com",
  isDeploymentOwner: true,
};

const OUTLINE = {
  mode: "reading",
  storyline: "复购是增长主引擎",
  titleGrammar: "claim",
  slides: [
    {
      role: "cover",
      archetype: "mono-statement",
      title: "复购贡献了六成增长",
      coreMessage: "年度复盘",
      items: [],
    },
    {
      role: "breakdown",
      archetype: "ledger",
      title: "增长来自三处",
      coreMessage: "老客是大头",
      items: [
        { label: "复购", detail: "复购率 41%" },
        { label: "拉新", detail: "成本降 18%" },
        { label: "渠道", detail: "直营过半" },
      ],
    },
    {
      role: "closing",
      archetype: "closing-action",
      title: "下一步",
      coreMessage: "把复购做成体系",
      items: [{ label: "会员", detail: "Q1 上线" }],
    },
  ],
};

const DECK = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>复盘</title><style>.loom-slide{display:none;width:1280px;height:720px}.loom-slide.is-active{display:block}</style></head><body><main>
<section class="loom-slide is-active" data-loom-slide="1" data-slide-title="复购贡献了六成增长" data-slide-role="cover" data-slide-archetype="mono-statement" data-slide-rhythm="anchor"><div data-loom-slide-root="1" style="width:1280px;height:720px"><h1>复购贡献了六成增长</h1></div></section>
</main></body></html>`;

describe("canvas card presentation generation", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function run(enableOutline: boolean) {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-deck-job-"));
    dirs.push(dataDir);
    const calls: { instructions: string; prompt: string }[] = [];
    const runtimeRun = vi.fn(async function* (params: { instructions: string; prompt: string }) {
      calls.push({ instructions: params.instructions, prompt: params.prompt });
      const text = /presentation strategist/.test(params.instructions)
        ? JSON.stringify(OUTLINE)
        : DECK;
      yield { type: "text" as const, text };
      yield { type: "done" as const, text };
    });
    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR,
      runtime: { run: runtimeRun } as never,
      resolveModel: async () => ({ provider: "openai", modelId: "m", apiKey: "k" }) as never,
      enableSlideOutlineInTests: enableOutline,
      runAsyncPolishOverride: async () => ({ repaired: false, html: DECK, defectCount: 0 }),
    });
    const res = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "做一份复购复盘的工作汇报",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-deck.html",
        title: "复购复盘",
      }),
    });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      expect(((await poll.json()) as { job: { status: string } }).job.status).toBe("succeeded");
    });
    const file = join(
      dataDir,
      "loom-workspaces",
      "space-a",
      "chief",
      "outputs/presentations/canvas-ppt-deck.html",
    );
    expect(existsSync(file)).toBe(true);
    return { calls, html: readFileSync(file, "utf8") };
  }

  it("plans an outline first, freezes it into the generator prompt, then writes the deck", async () => {
    const { calls, html } = await run(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.instructions).toContain("presentation strategist");
    expect(calls[1]?.instructions).toContain("fixed 1280×720 frame");
    expect(calls[1]?.prompt).toContain('<deck-outline mode="reading" slides="3"');
    expect(calls[1]?.prompt).toContain("场合密度：传阅型");
    expect(html).toContain("复购贡献了六成增长");
    expect(html).toContain('data-loom-webfont-bundle="true"');
  });

  it("falls back to a single generation call when the planner is disabled", async () => {
    const { calls } = await run(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.prompt).not.toContain("<deck-outline");
    expect(calls[0]?.prompt).toContain("<deck-spec");
  });

  it("cuts presentations off from webpage DESIGN.md auto-matching and uses slides inspiration anchors + Deck DESIGN.md", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-deck-slides-"));
    dirs.push(dataDir);
    const pickSlidesAnchorSet = vi.fn(() => ({
      aesthetic: "当代编辑社论",
      tone: "light" as const,
      items: [
        {
          id: "slides:pin:e1",
          title: "博物馆画册封面",
          description: "暖纸白底大标题配静物图版",
          thumbnailUrl: "",
          imagePath: "images/e1.webp",
          scope: "module" as const,
          carrier: "screenshot" as const,
          detailUrl: "",
          category: "封面 / 章节过渡",
          styles: ["当代编辑社论"],
          tags: ["当代编辑社论"],
          sourceId: "pinterest",
          sourceName: "Pinterest",
          fetchedAt: Date.now(),
          tone: "light" as const,
        },
      ],
    }));
    const mockInspirationService = {
      pickSlidesAnchorSet,
      searchDatavizInspiration: vi.fn(() => ({
        items: [],
        total: 0,
        facets: { categories: [], styles: [], tones: [] },
      })),
      searchSlidesInspiration: vi.fn(() => ({
        items: [],
        total: 0,
        facets: { categories: [], styles: [], tones: [] },
      })),
      getSlidesInspirationImage: vi.fn(async () => null),
      getDatavizInspirationImage: vi.fn(async () => null),
    };
    const capturedPrompts: string[] = [];
    const runtimeRun = vi.fn(async function* (params: { instructions: string; prompt: string }) {
      capturedPrompts.push(params.prompt);
      const text = /presentation strategist/.test(params.instructions)
        ? JSON.stringify(OUTLINE)
        : DECK;
      yield { type: "text" as const, text };
      yield { type: "done" as const, text };
    });
    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR,
      runtime: { run: runtimeRun } as never,
      resolveModel: async () => ({ provider: "openai", id: "m", apiKey: "k" }) as never,
      inspirationService: mockInspirationService as never,
      enableSlideOutlineInTests: true,
      runAsyncPolishOverride: async () => ({ repaired: false, html: DECK, defectCount: 0 }),
    });
    const res = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个现代设计史的 PPT，高级优雅",
        format: "presentation",
        outputPath: "outputs/presentations/canvas-ppt-history.html",
        title: "现代设计史",
      }),
    });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };
    let canvasSyncRevision: number | undefined;
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      const body = (await poll.json()) as {
        job: { status: string; canvasSyncRevision?: number };
      };
      expect(body.job.status).toBe("succeeded");
      canvasSyncRevision = body.job.canvasSyncRevision;
    });
    expect(pickSlidesAnchorSet).toHaveBeenCalledTimes(1);
    expect(canvasSyncRevision).toBeUndefined();
    const generatorPrompt = capturedPrompts.at(-1) ?? "";
    expect(generatorPrompt).toContain("# Deck DESIGN.md");
    expect(generatorPrompt).toContain("博物馆画册封面");
  });

  it("materializes dynamic process artifacts on canvas and honors user blueprint edits on regenerate", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "loom-deck-proc-"));
    dirs.push(dataDir);
    const engineSlidesImgDir = join(
      dataDir,
      "loom-engine",
      "loom-inspiration",
      "slides-inspiration",
      "images",
    );
    mkdirSync(engineSlidesImgDir, { recursive: true });
    const fakeWebp = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6x0AAAAASUVORK5CYII=",
      "base64",
    );
    writeFileSync(join(engineSlidesImgDir, "e1.png"), fakeWebp);

    const mockInspirationService = {
      pickSlidesAnchorSet: vi.fn(() => ({
        aesthetic: "当代编辑社论",
        tone: "light" as const,
        items: [
          {
            id: "slides:pin:e1",
            title: "画册封面锚点",
            description: "暖纸白底大标题配静物图版",
            thumbnailUrl: "",
            imagePath: "images/e1.png",
            scope: "module" as const,
            carrier: "screenshot" as const,
            detailUrl: "",
            category: "封面 / 章节过渡",
            styles: ["当代编辑社论"],
            tags: ["当代编辑社论"],
            sourceId: "pinterest",
            sourceName: "Pinterest",
            fetchedAt: Date.now(),
            tone: "light" as const,
          },
        ],
      })),
      searchDatavizInspiration: vi.fn(() => ({
        items: [],
        total: 0,
        facets: { categories: [], styles: [], tones: [] },
      })),
      searchSlidesInspiration: vi.fn(() => ({
        items: [],
        total: 0,
        facets: { categories: [], styles: [], tones: [] },
      })),
      getSlidesInspirationImage: vi.fn(async () => ({
        body: fakeWebp,
        contentType: "image/png",
      })),
      getDatavizInspirationImage: vi.fn(async () => null),
    };

    const fourSlideOutline = {
      mode: "balanced",
      storyline: "从手工艺到系统",
      titleGrammar: "claim",
      canvasMilestones: ["moodboard", "design-spec", "blueprint"],
      slides: [
        ...OUTLINE.slides.slice(0, 2),
        {
          role: "metrics",
          archetype: "big-number",
          title: "效率提升",
          coreMessage: "3 倍交付速度",
          items: [{ label: "提速", detail: "3x" }],
        },
        OUTLINE.slides[2]!,
      ],
    };

    const capturedPrompts: string[] = [];
    const runtimeRun = vi.fn(async function* (params: { instructions: string; prompt: string }) {
      capturedPrompts.push(params.prompt);
      const text = /presentation strategist/.test(params.instructions)
        ? JSON.stringify(fourSlideOutline)
        : DECK;
      yield { type: "text" as const, text };
      yield { type: "done" as const, text };
    });

    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR,
      runtime: { run: runtimeRun } as never,
      resolveModel: async () => ({ provider: "openai", modelId: "m", apiKey: "k" }) as never,
      inspirationService: mockInspirationService as never,
      enableSlideOutlineInTests: true,
      enableProcessMilestonesInTests: true,
      runAsyncPolishOverride: async () => ({ repaired: false, html: DECK, defectCount: 0 }),
    });

    const canvasStore = new LoomCanvasStore(() =>
      join(dataDir, "loom-workspaces", "space-a", "chief"),
    );
    await canvasStore.patchCanvasState({
      agentId: "space-a::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          {
            id: "card-proc-ppt",
            kind: "presentation",
            title: "过程测试 PPT",
            x: 1200,
            y: 160,
            width: 534,
            height: 300,
          },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    const startRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "做一份 4 页的设计演进 PPT",
        format: "presentation",
        outputPath: "outputs/presentations/proc-ppt.html",
        projectId: "default",
        cardId: "card-proc-ppt",
        title: "过程测试 PPT",
      }),
    });
    expect(startRes.status).toBe(202);
    const { job } = (await startRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job.id}`,
      );
      expect(((await poll.json()) as { job: { status: string } }).job.status).toBe("succeeded");
    });

    const snap1 = await canvasStore.getCanvasState("space-a::chief", "default");
    const nodes1 = snap1.state.workbenchBasicNodes as Array<Record<string, unknown>>;
    const groups1 = snap1.state.workbenchOrganizationGroups as Array<Record<string, unknown>>;
    const edges1 = snap1.state.workbenchEdges as Array<Record<string, unknown>>;

    const bpNode = nodes1.find((n) => n.processRole === "blueprint");
    const dsNode = nodes1.find((n) => n.processRole === "design-spec");
    const mbGroup = groups1.find((g) => g.processRole === "moodboard");
    expect(bpNode).toBeDefined();
    expect(dsNode).toBeDefined();
    expect(mbGroup).toBeDefined();
    expect(edges1).toContainEqual(
      expect.objectContaining({
        source: mbGroup!.id,
        target: dsNode!.id,
      }),
    );
    expect(edges1).toContainEqual(
      expect.objectContaining({
        source: bpNode!.id,
        target: "card-proc-ppt",
      }),
    );

    // User manually edits the blueprint node title on canvas, then clicks Regenerate
    const editedNodes = nodes1.map((n) =>
      n.id === bpNode!.id
        ? {
            ...n,
            text: String(n.text ?? "").replace(
              "## 第 1 页｜复购贡献了六成增长",
              "## 第 1 页｜用户手工改过的封面",
            ),
          }
        : n,
    );
    await canvasStore.patchCanvasState({
      agentId: "space-a::chief",
      projectId: "default",
      changes: { workbenchBasicNodes: editedNodes as LoomCanvasRecord["workbenchBasicNodes"] },
      base: snap1.state,
      expectedRevision: snap1.revision,
    });

    const callsBeforeRegen = capturedPrompts.length;
    const regenRes = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "重新生成\n\n[Upstream attachment: proc-ppt-blueprint.md]\n...",
        format: "presentation",
        outputPath: "outputs/presentations/proc-ppt.html",
        sourcePath: "outputs/presentations/proc-ppt.html",
        projectId: "default",
        cardId: "card-proc-ppt",
        title: "过程测试 PPT",
      }),
    });
    expect(regenRes.status).toBe(202);
    const { job: job2 } = (await regenRes.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job2.id}`,
      );
      expect(((await poll.json()) as { job: { status: string } }).job.status).toBe("succeeded");
    });

    const latestPrompt = capturedPrompts.slice(callsBeforeRegen).at(-1) ?? "";
    expect(latestPrompt).toContain("用户手工改过的封面");
    const snap2 = await canvasStore.getCanvasState("space-a::chief", "default");
    const bpNode2 = (snap2.state.workbenchBasicNodes as Array<Record<string, unknown>>).find(
      (n) => n.id === bpNode!.id,
    );
    expect(String(bpNode2?.text ?? "")).toContain("用户手工改过的封面");
  });

  it("supports stopAfterPlan blueprint checkpoint, /pause-after-plan during planning, causal resume, and surgical webpage fast-path", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "odb-jobs-checkpoint-"));
    dirs.push(dataDir);

    const runtimeRun = vi.fn(async function* (params: { instructions: string; prompt: string }) {
      if (/Principal Product & (?:Web|Visual Systems) Architect/.test(params.instructions)) {
        const plan = JSON.stringify({
          canvasMilestones: ["design-spec", "blueprint"],
          positioning: "建筑展官网",
          designSpecMarkdown: "# Webpage DESIGN.md\n:root { --accent: #C83E2B; }",
          sections: [
            { title: "首屏展名", role: "hero", layout: "双栏", copyHook: "百年设计" },
            { title: "核心展厅", role: "gallery", layout: "纵向时间轴", copyHook: "魏玛德绍" },
            { title: "尺度对比", role: "comparison", layout: "同比例尺", copyHook: "椅与建筑" },
            { title: "预约入口", role: "footer", layout: "信息条", copyHook: "在线预约" },
          ],
        });
        yield { type: "text" as const, text: plan };
        yield { type: "done" as const, text: plan };
        return;
      }
      const html = "<!DOCTYPE html><html><body><h1>Bauhaus Final</h1></body></html>";
      yield { type: "text" as const, text: html };
      yield { type: "done" as const, text: html };
    });

    const app = new Hono();
    mountLoomCanvasArtifactJobRoutes(app, {
      dataDir,
      sessionActor: async () => ACTOR,
      runtime: { run: runtimeRun } as never,
      resolveModel: async () => ({ provider: "openai", modelId: "m", apiKey: "k" }) as never,
      enableProcessMilestonesInTests: true,
      runAsyncPolishOverride: async (input) => ({
        repaired: false,
        html: input.html,
        defectCount: 0,
      }),
    });

    const canvasStore = new LoomCanvasStore(() =>
      join(dataDir, "loom-workspaces", "space-a", "chief"),
    );
    await canvasStore.patchCanvasState({
      agentId: "space-a::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: [
          {
            id: "card-web-ckpt",
            kind: "page",
            title: "Bauhaus Archive",
            x: 1200,
            y: 200,
            width: 640,
            height: 460,
          },
        ],
      },
      base: {},
      expectedRevision: 0,
    });

    // 1. Trigger with slow planner gate -> call POST /pause-after-plan mid-planning -> awaits confirmation without writing HTML
    let releaseGate!: () => void;
    const gatePromise = new Promise<void>((res) => {
      releaseGate = res;
    });
    const prevRun = runtimeRun.getMockImplementation()!;
    runtimeRun.mockImplementationOnce(async function* (params) {
      await gatePromise;
      yield* prevRun(params);
    });

    const res1 = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个包豪斯百年展官网首页，包含展厅、尺度对照和预约",
        format: "html",
        outputPath: "outputs/pages/ckpt-web.html",
        projectId: "default",
        cardId: "card-web-ckpt",
        title: "Bauhaus Archive",
      }),
    });
    expect(res1.status).toBe(202);
    const { job: job1 } = (await res1.json()) as { job: { id: string } };

    // Wait briefly until planning is active, then click "pause-after-plan"
    await vi.waitFor(async () => {
      const pauseRes = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job1.id}/pause-after-plan`,
        { method: "POST" },
      );
      expect(pauseRes.status).toBe(200);
    });
    releaseGate();

    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job1.id}`,
      );
      const data = (await poll.json()) as { job: { status: string; phase: string } };
      expect(data.job.status).toBe("succeeded");
      expect(data.job.phase).toBe("awaiting_confirmation");
    });

    const outHtmlAbs = join(
      dataDir,
      "loom-workspaces",
      "space-a",
      "chief",
      "outputs/pages/ckpt-web.html",
    );
    expect(existsSync(outHtmlAbs)).toBe(false);

    // Inspect canvas: blueprint & design-spec emitted, target card generation.status === "awaiting_confirmation"
    const snapCkpt = await canvasStore.getCanvasState("space-a::chief", "default");
    const ckptNodes = snapCkpt.state.workbenchBasicNodes as Array<Record<string, unknown>>;
    const bpNode = ckptNodes.find((n) => n.processRole === "blueprint");
    const dsNode = ckptNodes.find((n) => n.processRole === "design-spec");
    const targetNode = ckptNodes.find((n) => n.id === "card-web-ckpt");
    expect(bpNode).toBeDefined();
    expect(dsNode).toBeDefined();
    expect((targetNode?.generation as Record<string, unknown>)?.status).toBe(
      "awaiting_confirmation",
    );

    // 2. Edit ONLY design-spec (blueprint stays untouched), resume -> causal preservation skips planner LLM & writes HTML!
    const callsBeforeResume = runtimeRun.mock.calls.length;
    await canvasStore.patchCanvasState({
      agentId: "space-a::chief",
      projectId: "default",
      changes: {
        workbenchBasicNodes: ckptNodes.map((n) =>
          n.id === dsNode!.id
            ? { ...n, text: "# Webpage DESIGN.md\n:root { --accent: #0055FF; }" }
            : n,
        ) as LoomCanvasRecord["workbenchBasicNodes"],
      },
      base: snapCkpt.state,
      expectedRevision: snapCkpt.revision,
    });

    const res2 = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "做一个包豪斯百年展官网首页，包含展厅、尺度对照和预约",
        format: "html",
        outputPath: "outputs/pages/ckpt-web.html",
        projectId: "default",
        cardId: "card-web-ckpt",
        title: "Bauhaus Archive",
      }),
    });
    expect(res2.status).toBe(202);
    const { job: job2 } = (await res2.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job2.id}`,
      );
      const data = (await poll.json()) as { job: { status: string; phase: string } };
      expect(data.job.status).toBe("succeeded");
      expect(data.job.phase).toBe("done");
    });

    expect(existsSync(outHtmlAbs)).toBe(true);
    const resumeCalls = runtimeRun.mock.calls.slice(callsBeforeResume);
    // Planner was NOT re-invoked (only 1 HTML generation call)!
    expect(resumeCalls).toHaveLength(1);
    const genCall = resumeCalls[0]?.[0] as { prompt: string; instructions: string };
    expect(genCall.prompt).toContain("首屏展名");
    expect(genCall.prompt).toContain("#0055FF");

    // 3. Surgical edit on existing webpage without upstream process cards -> zero-latency fast-path skips planner LLM!
    const callsBeforeSurgical = runtimeRun.mock.calls.length;
    const res3 = await app.request("/api/loom/agents/chief/canvas/generate-artifact/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "把预约按钮颜色改成深蓝",
        format: "html",
        sourcePath: "outputs/pages/ckpt-web.html",
        outputPath: "outputs/pages/ckpt-web-surgical.html",
        projectId: "default",
        cardId: "card-web-surgical",
        title: "微调测试",
      }),
    });
    expect(res3.status).toBe(202);
    const { job: job3 } = (await res3.json()) as { job: { id: string } };
    await vi.waitFor(async () => {
      const poll = await app.request(
        `/api/loom/agents/chief/canvas/generate-artifact/jobs/${job3.id}`,
      );
      const data = (await poll.json()) as { job: { status: string; phase: string } };
      expect(data.job.status).toBe("succeeded");
      expect(data.job.phase).toBe("done");
    });
    const surgicalCalls = runtimeRun.mock.calls.slice(callsBeforeSurgical);
    expect(surgicalCalls).toHaveLength(1);
    const snap3 = await canvasStore.getCanvasState("space-a::chief", "default");
    const surgicalProcessNodes = (
      snap3.state.workbenchBasicNodes as Array<Record<string, unknown>>
    ).filter((n) => n.processForCardId === "card-web-surgical");
    expect(surgicalProcessNodes).toHaveLength(0);
  });
});
