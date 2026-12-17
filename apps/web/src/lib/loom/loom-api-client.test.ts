import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeLoomAgentFileUrl, loomCanvasAiApi, loomPersonalAssetsApi } from "./loom-api-client";

describe("loomCanvasAiApi.generateText", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("starts an async job and survives a transient 502 while polling until completion", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      // POST /jobs -> 202 accepted
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "job-1",
              agentId: "agent-1",
              outputKind: "storyboard",
              status: "running",
              createdAt: "2026-12-02T09:00:00Z",
              updatedAt: "2026-12-02T09:00:00Z",
            },
          }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        ),
      )
      // Poll 1 -> transient 502 (auto-retried by loomJsonFetch once, then succeeds with running)
      .mockResolvedValueOnce(
        new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "job-1",
              agentId: "agent-1",
              outputKind: "storyboard",
              status: "running",
              createdAt: "2026-12-02T09:00:00Z",
              updatedAt: "2026-12-02T09:00:01Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      // Poll 2 -> succeeded
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "job-1",
              agentId: "agent-1",
              outputKind: "storyboard",
              status: "succeeded",
              content: "# 分镜脚本\n\n镜头 1",
              createdAt: "2026-12-02T09:00:00Z",
              updatedAt: "2026-12-02T09:00:03Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const pending = loomCanvasAiApi.generateText(
      {
        agentId: "agent-1",
        prompt: "拆解分镜",
        outputKind: "storyboard",
      },
      { pollIntervalMs: 50 },
    );

    await vi.advanceTimersByTimeAsync(5_000);
    const result = await pending;

    expect(result).toEqual({ content: "# 分镜脚本\n\n镜头 1" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("falls back to sync generate-text with 502 retry when /jobs returns 404", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ content: "同步兜底成功" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const pending = loomCanvasAiApi.generateText({
      agentId: "agent-1",
      prompt: "写文案",
      outputKind: "text",
    });

    await vi.advanceTimersByTimeAsync(2_500);
    const result = await pending;
    expect(result).toEqual({ content: "同步兜底成功" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("surfaces a readable connection interruption message when 502 persists", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Response("Bad Gateway", {
          status: 502,
          headers: { "Content-Type": "text/plain" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const assertion = expect(
      loomCanvasAiApi.generateText({
        agentId: "agent-1",
        prompt: "拆解分镜",
        outputKind: "storyboard",
      }),
    ).rejects.toThrow("Service connection temporarily interrupted (502). Please try again.");

    await vi.advanceTimersByTimeAsync(3_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("starts and polls background HTML/PPT artifact jobs with live progress updates", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-job-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/canvas-web-1.html",
              status: "running",
              phase: "planning",
              detail: "正在构思页面结构与视觉样式…",
              createdAt: "2026-12-02T10:00:00.000Z",
              updatedAt: "2026-12-02T10:00:00.000Z",
            },
          }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-job-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/canvas-web-1.html",
              status: "running",
              phase: "generating",
              detail: "正在编写网页布局与交互代码…",
              createdAt: "2026-12-02T10:00:00.000Z",
              updatedAt: "2026-12-02T10:00:04.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-job-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/canvas-web-1.html",
              status: "succeeded",
              phase: "done",
              detail: "已生成并写入画布",
              createdAt: "2026-12-02T10:00:00.000Z",
              updatedAt: "2026-12-02T10:00:10.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { job } = await loomCanvasAiApi.startGenerateArtifactJob({
      agentId: "agent-1",
      prompt: "生成一个简洁主页",
      format: "html",
      outputPath: "outputs/pages/canvas-web-1.html",
    });

    const onProgress = vi.fn();
    const pending = loomCanvasAiApi.pollGenerateArtifactJob("agent-1", job.id, { onProgress });
    await vi.advanceTimersByTimeAsync(2_000);
    const result = await pending;

    expect(result).toMatchObject({ outputPath: "outputs/pages/canvas-web-1.html" });
    expect(result.job.status).toBe("succeeded");
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ detail: "正在编写网页布局与交互代码…" }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("invokes onProgress on every streamRevision change even when detail text is unchanged", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-stream-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/stream-1.html",
              status: "running",
              phase: "generating",
              detail: "正在设计生成…",
              streamRevision: 1,
              streamHtml:
                "<!DOCTYPE html><html><head><style>body{}</style></head><body><h1>Step 1</h1>",
              createdAt: "2026-12-02T10:00:00.000Z",
              updatedAt: "2026-12-02T10:00:01.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-stream-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/stream-1.html",
              status: "running",
              phase: "generating",
              detail: "正在设计生成…",
              streamRevision: 2,
              streamHtml:
                "<!DOCTYPE html><html><head><style>body{}</style></head><body><h1>Step 1</h1><section>Step 2</section>",
              streamImageSlots: { "stream-slot-1": "/api/loom/files/agent/agent-1/img.png" },
              createdAt: "2026-12-02T10:00:00.000Z",
              updatedAt: "2026-12-02T10:00:02.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-stream-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/stream-1.html",
              status: "succeeded",
              phase: "done",
              polishPhase: "working",
              polishDetail: "正在视觉自检…",
              createdAt: "2026-12-02T10:00:00.000Z",
              updatedAt: "2026-12-02T10:00:03.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const progressUpdates: Array<{ streamRevision?: number; streamHtml?: string }> = [];
    const pending = loomCanvasAiApi.pollGenerateArtifactJob("agent-1", "art-stream-1", {
      onProgress: (j) =>
        progressUpdates.push({ streamRevision: j.streamRevision, streamHtml: j.streamHtml }),
    });
    await vi.advanceTimersByTimeAsync(1_500);
    const result = await pending;

    expect(result.outputPath).toBe("outputs/pages/stream-1.html");
    expect(result.job.polishPhase).toBe("working");
    expect(progressUpdates).toHaveLength(2);
    expect(progressUpdates[0]?.streamRevision).toBe(1);
    expect(progressUpdates[1]?.streamRevision).toBe(2);
    expect(progressUpdates[1]?.streamHtml).toContain("Step 2");
  });

  it("invokes onProgress immediately when canvasSyncRevision changes so newly linked Design System cards render live", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-ds-sync-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/ds-1.html",
              status: "running",
              phase: "planning",
              detail: "正在构思页面结构与视觉样式…",
              canvasSyncRevision: 42,
              createdAt: "2026-12-09T10:00:00.000Z",
              updatedAt: "2026-12-09T10:00:01.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-ds-sync-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/ds-1.html",
              status: "running",
              phase: "generating",
              detail: "正在设计生成…",
              canvasSyncRevision: 43,
              createdAt: "2026-12-09T10:00:00.000Z",
              updatedAt: "2026-12-09T10:00:02.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            job: {
              id: "art-ds-sync-1",
              agentId: "agent-1",
              format: "html",
              outputPath: "outputs/pages/ds-1.html",
              status: "succeeded",
              phase: "done",
              canvasSyncRevision: 43,
              createdAt: "2026-12-09T10:00:00.000Z",
              updatedAt: "2026-12-09T10:00:03.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const seenCanvasRevs: Array<number | undefined> = [];
    const pending = loomCanvasAiApi.pollGenerateArtifactJob("agent-1", "art-ds-sync-1", {
      onProgress: (j) => seenCanvasRevs.push(j.canvasSyncRevision),
    });
    await vi.advanceTimersByTimeAsync(1_500);
    const result = await pending;

    expect(result.job.canvasSyncRevision).toBe(43);
    expect(seenCanvasRevs).toEqual([42, 43]);
  });

  it("surfaces backend artifact job errors cleanly", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          job: {
            id: "art-job-fail",
            agentId: "agent-1",
            format: "presentation",
            outputPath: "outputs/presentations/canvas-ppt-1.html",
            status: "failed",
            phase: "failed",
            error: "AI 未返回有效的 HTML 页面内容，请重试",
            createdAt: "2026-12-02T10:00:00.000Z",
            updatedAt: "2026-12-02T10:00:05.000Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      loomCanvasAiApi.pollGenerateArtifactJob("agent-1", "art-job-fail"),
    ).rejects.toThrow("AI 未返回有效的 HTML 页面内容，请重试");
  });

  it("attaches x-odb-locale header on /api/loom/* requests", async () => {
    const sentLocales: Array<string | null> = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentLocales.push(new Headers(init?.headers).get("x-odb-locale"));
      return new Response(
        JSON.stringify({
          job: {
            id: "job-loc",
            agentId: "agent-1",
            outputKind: "text",
            status: "succeeded",
            content: "ok",
            createdAt: "2026-12-02T09:00:00Z",
            updatedAt: "2026-12-02T09:00:00Z",
          },
        }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await loomCanvasAiApi.generateText({
      agentId: "agent-1",
      prompt: "hello",
      outputKind: "text",
    });

    expect(sentLocales[0]).toBeTruthy();
  });
});

describe("space-scoped Loom file URLs", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("prefixes /api/loom/spaces/:spaceId when a Space is selected and stays idempotent", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => (key === "odb:space-id" ? "space-design" : null),
      },
    });
    const agentUrl = encodeLoomAgentFileUrl("bot-a", "assets/show 1.webp");
    expect(agentUrl).toBe("/api/loom/spaces/space-design/files/agent/bot-a/assets/show%201.webp");
    expect(encodeLoomAgentFileUrl("bot-a", agentUrl)).toBe(agentUrl);
    expect(encodeLoomAgentFileUrl("bot-a", "/api/loom/files/agent/bot-a/a.png?v=2")).toBe(
      "/api/loom/spaces/space-design/files/agent/bot-a/a.png?v=2",
    );
    expect(loomPersonalAssetsApi.fileUrl("asset-1", "v2")).toBe(
      "/api/loom/spaces/space-design/files/personal-asset/asset-1/v2",
    );
  });
});
