import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { listArtifactVersions } from "@designpod/studio-engine/artifact-versions";
import { resolveFfmpegBinary } from "@designpod/studio-engine/web-design";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall } from "./run-tool-gate.js";
import {
  buildLoomArtifactPrompt,
  loomGenerateArtifact,
  parseArtifactMediaTier,
  parseArtifactVideoSpecs,
  shouldBranchDerivedArtifactCard,
  waitForBackgroundArtifactJobs,
} from "./run-tools-loom-artifact.js";
import { getLoomServices } from "./run-tools-loom-shared.js";

const execFileAsync = promisify(execFile);

function makeToolCall(args: Record<string, unknown>): {
  call: ToolCall;
  getResult: () => unknown;
} {
  let result: unknown;
  const call: ToolCall = {
    executionId: `exec-${Math.random().toString(36).slice(2, 8)}`,
    name: "loom_webpage",
    args,
    finish(payload: unknown) {
      result = payload;
      return payload as never;
    },
  } as unknown as ToolCall;
  return { call, getResult: () => result };
}

function makeStubRunContext(dataDir: string, generatedHtml: string): RunContext {
  return {
    bot: { id: "bot-video-test" },
    thread: { id: "thread-test", groupId: null },
    run: { spaceId: "space-test", userId: "user-test", traceId: "trace-test" },
    runModel: { provider: "stub", id: "stub-model" },
    context: { userId: "user-test" },
    deps: {
      dataDir,
      runtime: {
        async *run() {
          yield { type: "text", text: generatedHtml };
          yield { type: "done", text: generatedHtml };
        },
      },
    },
  } as unknown as RunContext;
}

describe("loom_webpage three-tier routing & video hydration closure", () => {
  const tmpDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await waitForBackgroundArtifactJobs();
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("parses media_tier and videos[] specs with strict bounds", () => {
    expect(parseArtifactMediaTier("code-only")).toBe("code-only");
    expect(parseArtifactMediaTier("image-only")).toBe("image-only");
    expect(parseArtifactMediaTier("full-media")).toBe("full-media");
    expect(parseArtifactMediaTier("invalid")).toBe("auto");

    const parsed = parseArtifactVideoSpecs([
      {
        slot: "hero",
        prompt: "Watch macro dolly",
        aspect_ratio: "16:9",
        duration: 99,
        role: "scroll-scrub",
      },
      { prompt: "Concrete pavilion water caustics", duration: 1, role: "ambient-loop" },
      { prompt: "Third item should be dropped by max=2 cap" },
    ]);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      slot: "hero",
      prompt: "Watch macro dolly",
      aspectRatio: "16:9",
      duration: 15,
      role: "scroll-scrub",
    });
    expect(parsed[1]).toEqual({
      slot: "video-2",
      prompt: "Concrete pavilion water caustics",
      duration: 3,
      role: "ambient-loop",
    });
  });

  it("embeds video slot contracts and honors preferredTier in buildLoomArtifactPrompt", () => {
    const codePrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "默衡计时器",
      prompt: "工业桌面计时器官网",
      preferredTier: "code-only",
      mediaCapabilities: { hasImage: true, hasVideo: true },
    });
    expect(codePrompt).toContain("纯代码档");

    const videoPrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "时序陀飞轮",
      prompt: "瑞士独立制表机芯展页",
      preferredTier: "full-media",
      mediaCapabilities: { hasImage: true, hasVideo: true },
      pendingVideoSlots: [
        {
          slot: "hero",
          prompt: "Tourbillon macro",
          aspectRatio: "16:9",
          duration: 6,
          role: "scroll-scrub",
        },
      ],
    });
    expect(videoPrompt).toContain("满配多媒体档");
    expect(videoPrompt).toContain('data-loom-video-slot="hero"');
    expect(videoPrompt).toContain("{{DESIGNPOD_VIDEO_FRAMES:hero}}");
  });

  it("executes code-only, image-only, and full-media (with real ffmpeg poster + scroll-scrub frames) end-to-end", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-artifact-tiers-"));
    tmpDirs.push(tmpDir);

    const services = getLoomServices(tmpDir);
    await services.mediaReady;

    // 1) media_tier: "code-only" skips BOTH image & video generation even if passed
    const genSpy = vi.spyOn(services.mediaService, "generate");
    const htmlCode = `<!DOCTYPE html><html><head><style>body{background:#F4F2ED;color:#141413;}</style></head><body><h1>纯代码档验证</h1></body></html>`;
    const ctxCode = makeStubRunContext(tmpDir, htmlCode);
    const tcCode = makeToolCall({
      format: "webpage",
      title: "纯代码验证页",
      prompt: "做一个工业硬件页面",
      media_tier: "code-only",
      images: [{ slot: "hero", prompt: "Should be skipped" }],
      videos: [{ slot: "hero", prompt: "Should be skipped" }],
      wait: true,
    });
    await loomGenerateArtifact(ctxCode, tcCode.call);
    const resCode = tcCode.getResult() as { ok: boolean; mediaTier?: string };
    expect(resCode.ok).toBe(true);
    expect(resCode.mediaTier).toBe("code-only");
    expect(genSpy).not.toHaveBeenCalled();

    // 2) media_tier: "image-only" runs image job ONLY and skips video job even when videos[] passed
    genSpy.mockImplementation(async (input) => ({
      taskId: `task-${input.surface}`,
      agentId: input.agentId,
      surface: input.surface ?? "image",
      status: "done",
      model: input.surface === "video" ? "grok-cli-video" : "grok-cli-imagine",
      provider: "grok-cli",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      file: {
        name: input.surface === "video" ? "outputs/videos/skip.mp4" : "outputs/images/roastery.jpg",
        mime: input.surface === "video" ? "video/mp4" : "image/jpeg",
        bytes: 4096,
      },
    }));
    const waitSpy = vi
      .spyOn(services.mediaService, "waitForTask")
      .mockImplementation(async (id) => ({
        taskId: id,
        agentId: "space-test::bot-video-test",
        surface: id.includes("video") ? "video" : "image",
        status: "done",
        model: id.includes("video") ? "grok-cli-video" : "grok-cli-imagine",
        provider: "grok-cli",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        file: {
          name: id.includes("video") ? "outputs/videos/skip.mp4" : "outputs/images/roastery.jpg",
          mime: id.includes("video") ? "video/mp4" : "image/jpeg",
          bytes: 4096,
        },
      }));

    const htmlImg = `<!DOCTYPE html><html><head><style>body{background:#F3EFE7;color:#1C1917;}</style></head><body><div data-loom-img-slot="hero"></div></body></html>`;
    const ctxImg = makeStubRunContext(tmpDir, htmlImg);
    const tcImg = makeToolCall({
      format: "webpage",
      title: "生图档验证页",
      prompt: "精品手冲咖啡官网",
      media_tier: "image-only",
      images: [{ slot: "hero", prompt: "Minimal ceramic pour-over coffee" }],
      videos: [{ slot: "hero", prompt: "Should be skipped under image-only" }],
      wait: true,
    });
    await loomGenerateArtifact(ctxImg, tcImg.call);
    const resImg = tcImg.getResult() as { ok: boolean; filePath: string; mediaTier?: string };
    expect(resImg.ok).toBe(true);
    expect(resImg.mediaTier).toBe("image-only");
    expect(genSpy).toHaveBeenCalledTimes(1);
    expect(genSpy.mock.calls[0]?.[0]?.surface).toBe("image");
    const savedImg = await services.canvasStore.readTextFile(
      "space-test::bot-video-test",
      resImg.filePath,
    );
    expect(savedImg.content).toContain("roastery.jpg");
    genSpy.mockClear();

    // 3) media_tier: "full-media" with videos[] runs video generation, extracts real ffmpeg poster & scrub frames, and injects into HTML
    const ffmpeg = await resolveFfmpegBinary();
    const agentKey = "space-test::bot-video-test";
    const sampleVideoRel = "outputs/videos/chronos-e2e.mp4";
    const sampleVideoAbs = await services.canvasStore.resolveSafeFilePath(agentKey, sampleVideoRel);
    await mkdir(path.dirname(sampleVideoAbs), { recursive: true });
    if (ffmpeg) {
      await execFileAsync(ffmpeg, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x111113:s=320x180:d=1.2:r=12",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        sampleVideoAbs,
      ]);
    } else {
      await services.canvasStore.writeFile({
        agentId: agentKey,
        path: sampleVideoRel,
        text: "stub-mp4",
      });
    }

    genSpy.mockImplementation(async (input) => ({
      taskId: "video-task-1",
      agentId: input.agentId,
      surface: "video",
      status: "done",
      model: "grok-cli-video",
      provider: "grok-cli",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      file: { name: sampleVideoRel, mime: "video/mp4", bytes: 12345 },
    }));
    waitSpy.mockResolvedValue({
      taskId: "video-task-1",
      agentId: agentKey,
      surface: "video",
      status: "done",
      model: "grok-cli-video",
      provider: "grok-cli",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      file: { name: sampleVideoRel, mime: "video/mp4", bytes: 12345 },
    });

    const htmlVideo = `<!DOCTYPE html><html><head><style>body{background:#0A0A0B;color:#F4F1EA;}</style></head><body>
      <video data-loom-video-slot="hero" autoplay muted loop playsinline></video>
      <script>const FRAMES = {{DESIGNPOD_VIDEO_FRAMES:hero}};</script>
    </body></html>`;
    const ctxVideo = makeStubRunContext(tmpDir, htmlVideo);
    const tcVideo = makeToolCall({
      format: "webpage",
      title: "时序视频验证页",
      prompt: "瑞士陀飞轮机芯滚控拆帧页",
      media_tier: "full-media",
      videos: [
        {
          slot: "hero",
          prompt: "Brushed titanium tourbillon macro push-in",
          aspect_ratio: "16:9",
          duration: 6,
          role: "scroll-scrub",
        },
      ],
      wait: true,
    });
    await loomGenerateArtifact(ctxVideo, tcVideo.call);
    const resVideo = tcVideo.getResult() as { ok: boolean; filePath: string; mediaTier?: string };
    expect(resVideo.ok).toBe(true);
    expect(resVideo.mediaTier).toBe("full-media");
    expect(genSpy).toHaveBeenCalledTimes(1);
    expect(genSpy.mock.calls[0]?.[0]?.surface).toBe("video");

    const saved = await services.canvasStore.readTextFile(agentKey, resVideo.filePath);
    expect(saved.content).toContain("chronos-e2e.mp4");
    expect(saved.content).toContain('data-loom-video-hydrated="true"');
    expect(saved.content).toContain('id="loom-video-manifest"');
    if (ffmpeg) {
      expect(saved.content).toContain("chronos-e2e-frames/poster.jpg");
      expect(saved.content).toMatch(/chronos-e2e-frames\/f001\.(?:webp|jpg)/);
    }
  });

  it("late-backfills slow background video + poster into saved HTML without blocking initial card render", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-artifact-late-video-"));
    tmpDirs.push(tmpDir);

    const services = getLoomServices(tmpDir);
    await services.mediaReady;

    const agentKey = "space-test::bot-video-test";
    const sampleVideoRel = "outputs/videos/late-pavilion.mp4";
    const sampleVideoAbs = await services.canvasStore.resolveSafeFilePath(agentKey, sampleVideoRel);
    await mkdir(path.dirname(sampleVideoAbs), { recursive: true });
    const ffmpeg = await resolveFfmpegBinary();
    if (ffmpeg) {
      await execFileAsync(ffmpeg, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0xebe4d8:s=320x180:d=1.0:r=10",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        sampleVideoAbs,
      ]);
    } else {
      await services.canvasStore.writeFile({
        agentId: agentKey,
        path: sampleVideoRel,
        text: "stub-mp4",
      });
    }

    vi.spyOn(services.mediaService, "generate").mockResolvedValue({
      taskId: "late-video-1",
      agentId: agentKey,
      surface: "video",
      status: "running",
      model: "grok-cli-video",
      provider: "grok-cli",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    let waitCalls = 0;
    let releaseLateVideo!: () => void;
    const lateVideoGate = new Promise<void>((resolve) => {
      releaseLateVideo = resolve;
    });

    vi.spyOn(services.mediaService, "waitForTask").mockImplementation(async () => {
      waitCalls++;
      if (waitCalls === 1) {
        // First wait hits initial budget while video is still rendering in background
        return {
          taskId: "late-video-1",
          agentId: agentKey,
          surface: "video",
          status: "running",
          model: "grok-cli-video",
          provider: "grok-cli",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
      await lateVideoGate;
      return {
        taskId: "late-video-1",
        agentId: agentKey,
        surface: "video",
        status: "done",
        model: "grok-cli-video",
        provider: "grok-cli",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        file: { name: sampleVideoRel, mime: "video/mp4", bytes: 8192 },
      };
    });

    const html = `<!DOCTYPE html><html><head><style>body{background:#F4F0E8;color:#191815;}</style></head><body>
      <div data-loom-video-slot="hero" style="aspect-ratio:16/9;"></div>
    </body></html>`;
    const ctx = makeStubRunContext(tmpDir, html);
    const tc = makeToolCall({
      format: "webpage",
      title: "浮光迟到回填测试",
      prompt: "极简建筑水院氛围视频首页",
      media_tier: "full-media",
      videos: [
        {
          slot: "hero",
          prompt: "Sunlit concrete pavilion water reflections",
          role: "ambient-loop",
        },
      ],
      wait: false,
    });
    await loomGenerateArtifact(ctx, tc.call);
    const pendingRes = tc.getResult() as { ok: boolean; pending: boolean; filePath: string };
    expect(pendingRes.ok).toBe(true);
    expect(pendingRes.pending).toBe(true);

    // Wait for initial HTML job to finish while video is still "running"
    await waitForBackgroundArtifactJobs();
    const initialSaved = await services.canvasStore.readTextFile(agentKey, pendingRes.filePath);
    expect(initialSaved.content).toContain('data-loom-video-slot="hero"');
    expect(initialSaved.content).not.toContain("late-pavilion.mp4");

    // Now simulate video completing asynchronously and verify late backfill updates HTML in place
    releaseLateVideo();
    let backfilled = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const updated = await services.canvasStore.readTextFile(agentKey, pendingRes.filePath);
      if (updated.content.includes("late-pavilion.mp4")) {
        expect(updated.content).toContain('data-loom-video-hydrated="true"');
        expect(updated.content).toContain('id="loom-video-manifest"');
        if (ffmpeg) {
          expect(updated.content).toContain("late-pavilion-frames/poster.jpg");
        }
        backfilled = true;
        break;
      }
    }
    expect(backfilled).toBe(true);
  });

  it("branches a new derived card on style pivots / design-system switches / source_path references instead of overwriting the original card", async () => {
    expect(
      shouldBranchDerivedArtifactCard({
        format: "webpage",
        existingPath: "outputs/pages/original.html",
        requestedDesignSystemId: "awesomic",
        existingDesignSystemId: "shelby-kay",
        editMode: "auto",
        prompt: "换成这个风格",
      }),
    ).toBe(true);
    expect(
      shouldBranchDerivedArtifactCard({
        format: "webpage",
        existingPath: "outputs/pages/original.html",
        editMode: "auto",
        prompt: "换个高级一点的风格",
      }),
    ).toBe(true);
    expect(
      shouldBranchDerivedArtifactCard({
        format: "presentation",
        existingPath: "outputs/presentations/deck.html",
        editMode: "auto",
        prompt: "把封面改成终稿并精简文案",
      }),
    ).toBe(false);

    const dataDir = await mkdtemp(path.join(os.tmpdir(), "loom-branch-test-"));
    tmpDirs.push(dataDir);

    const v1Html =
      "<!DOCTYPE html><html><head><title>GOLDEN HOUR · 原版</title></head><body><main><h1>原版内容</h1></main></body></html>";
    const v2Html =
      "<!DOCTYPE html><html><head><title>GOLDEN HOUR · 新风</title></head><body><main><h1>Awesomic 新风格</h1></main></body></html>";

    const ctx1 = makeStubRunContext(dataDir, v1Html);
    const tc1 = makeToolCall({
      action: "generate",
      format: "webpage",
      title: "GOLDEN HOUR · 品牌官网",
      prompt: "做一个极简宠物官网",
      media_tier: "code-only",
      wait: true,
    });
    await loomGenerateArtifact(ctx1, tc1.call);
    const res1 = tc1.getResult() as { ok: boolean; nodeId: string; filePath: string };
    expect(res1.ok).toBe(true);
    expect(res1.filePath).toBeTruthy();

    // 1. Style pivot targeting card_id MUST spawn a brand-new card & file while preserving original card intact
    const ctx2 = makeStubRunContext(dataDir, v2Html);
    const tc2 = makeToolCall({
      action: "generate",
      format: "webpage",
      card_id: res1.nodeId,
      title: "GOLDEN HOUR · Awesomic",
      prompt: "换个高级一点的风格",
      media_tier: "code-only",
      wait: true,
    });
    await loomGenerateArtifact(ctx2, tc2.call);
    const res2 = tc2.getResult() as { ok: boolean; nodeId: string; filePath: string };
    expect(res2.ok).toBe(true);
    expect(res2.nodeId).not.toBe(res1.nodeId);
    expect(res2.filePath).toBeTruthy();
    expect(res2.filePath).not.toBe(res1.filePath);

    // 2. Passing read-only source_path without card_id MUST also create a brand-new card instead of hijacking card 1
    const ctx3 = makeStubRunContext(dataDir, v2Html);
    const tc3 = makeToolCall({
      action: "generate",
      format: "webpage",
      source_path: res1.filePath,
      title: "GOLDEN HOUR · 参考派生",
      prompt: "基于原网页再出一版",
      media_tier: "code-only",
      wait: true,
    });
    await loomGenerateArtifact(ctx3, tc3.call);
    const res3 = tc3.getResult() as { ok: boolean; nodeId: string; filePath: string };
    expect(res3.ok).toBe(true);
    expect(res3.nodeId).not.toBe(res1.nodeId);
    expect(res3.nodeId).not.toBe(res2.nodeId);
    expect(res3.filePath).not.toBe(res1.filePath);

    // Choosing a destination does not make the reference an editable baseline.
    const tc4 = makeToolCall({
      ...tc3.call.args,
      output_path: "outputs/pages/derived.html",
    });
    await loomGenerateArtifact(ctx3, tc4.call);
    const res4 = tc4.getResult() as typeof res3;
    expect(res4).toMatchObject({ ok: true, filePath: "outputs/pages/derived.html" });
    expect(res4.nodeId).not.toBe(res1.nodeId);

    const conflict = makeToolCall({ ...tc3.call.args, output_path: res1.filePath });
    await loomGenerateArtifact(ctx3, conflict.call);
    expect(conflict.getResult()).toMatchObject({ error: expect.stringContaining("source_path") });

    const services = getLoomServices(dataDir);
    const agentKey = "space-test::bot-video-test";
    for (const result of [res2, res3, res4]) {
      const history = await listArtifactVersions(services.canvasStore, agentKey, result.nodeId);
      expect(history.versions.map((version) => version.source)).toEqual(["initial"]);
      const derived = await services.canvasStore.readTextFile(agentKey, result.filePath);
      expect(derived.content).toContain("Awesomic 新风格");
    }
    const originalFile = await services.canvasStore.readTextFile(agentKey, res1.filePath);
    expect(originalFile.content).toContain("原版内容");
  });
});
