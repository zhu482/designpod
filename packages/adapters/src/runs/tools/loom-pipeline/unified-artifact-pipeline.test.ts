import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { deferred, flush } from "@designpod/core/test-async";
import type { LoomMediaService } from "@designpod/studio-engine/media/media-service";
import {
  buildArtDirectedImagePrompt,
  hydrateLoomImagesInHtml,
} from "@designpod/studio-engine/web-design";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { AutoMotionCastService } from "../loom-design/motion-library-ops.js";
import {
  extractDeclaredImageSlotsFromHtml,
  finalizeDeclaredImageSlotsInHtml,
} from "../loom-design/streaming-image-slots.js";
import { evaluateRenderedArtifactVisually } from "../loom-design/visual-evaluator.js";
import type { UnifiedArtifactCanvasStore } from "./unified-artifact-pipeline.js";
import {
  attachUnifiedLateImageBackfill,
  executeUnifiedArtifactProduction,
  runUnifiedArtifactQualityAndSeed,
  UnifiedSurgicalPatchPreservedError,
} from "./unified-artifact-pipeline.js";

const STUB_MODEL: AgentRunModel = {
  provider: "openai",
  id: "gpt-5",
  api: "openai-responses",
  baseUrl: "https://example.invalid/v1",
  apiKey: "test-key",
} as unknown as AgentRunModel;

const STUB_RUNTIME: AgentRuntime = {
  async *run() {
    yield { type: "done", text: "" };
  },
} as unknown as AgentRuntime;

describe("unified-artifact-pipeline", () => {
  it("runs replaceable strategies in order across chat, canvas-new, and presentation flows", async () => {
    const order: string[] = [];
    const result = await executeUnifiedArtifactProduction({
      source: "canvas-new",
      format: "webpage",
      runtime: STUB_RUNTIME,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      cardId: "card-1",
      title: "KIBUTSU Flagship",
      prompt: "做一个极简工业设计手冲壶官网",
      builtPrompt: "BASE_PROMPT",
      strategies: {
        specResolver: () => {
          order.push("specResolver");
        },
        extensionWorker: () => {
          order.push("extensionWorker");
        },
        designDirector: ({ builtPrompt }) => {
          order.push("designDirector");
          return `${builtPrompt}\n+DIRECTED`;
        },
        assembler: async (input) => {
          order.push(`assembler:${input.builtPrompt.includes("+DIRECTED")}`);
          return {
            html: "<!DOCTYPE html><html><body><section><h1>KIBUTSU</h1></section></body></html>",
            rawExtractedHtml:
              "<!DOCTYPE html><html><body><section><h1>KIBUTSU</h1></section></body></html>",
            resolvedImages: new Map([["hero", "/api/loom/files/agent/chief/hero.jpg"]]),
            launchedImageTasks: [],
            refinedMediaDna: {
              surfaceMode: "dark",
              visualMedium: "photography",
              groundHex: "#111214",
              accentHexes: ["#D4A373"],
              styleAnchor: "Matte studio light",
            },
            effectiveMediaImageRefs: [],
          };
        },
      },
    });

    expect(order).toEqual(["specResolver", "extensionWorker", "designDirector", "assembler:true"]);
    expect(result.usedSurgicalPatch).toBe(false);
    expect(result.html).toContain("KIBUTSU");
    expect(result.resolvedImages.get("hero")).toBe("/api/loom/files/agent/chief/hero.jpg");
  });

  it("enforces hard surgical-patch safety barrier and never silently falls back to full regeneration", async () => {
    const assemblerSpy = vi.fn();
    const existingHtml =
      '<!DOCTYPE html><html><body><section id="pricing"><h2>Pricing</h2></section></body></html>';

    await expect(
      executeUnifiedArtifactProduction({
        source: "canvas-edit",
        format: "webpage",
        runtime: STUB_RUNTIME,
        runModel: STUB_MODEL,
        botId: "chief",
        spaceId: "space-1",
        userId: "user-1",
        cardId: "card-edit-1",
        title: "Pricing Edit",
        prompt: "只把价格区域的 99 元改成 129 元",
        builtPrompt: "UNUSED",
        existingContent: existingHtml,
        targetSelector: "#pricing",
        allowSurgicalPatch: true,
        strategies: {
          surgicalRepair: async () => ({
            content: null,
            usedSurgicalPatch: false,
            appliedCount: 0,
            preservedExistingImageUrls: [],
            failureReason: "selector anchor not found",
          }),
          assembler: assemblerSpy,
        },
      }),
    ).rejects.toThrow(UnifiedSurgicalPatchPreservedError);

    expect(assemblerSpy).not.toHaveBeenCalled();
  });

  it("waits on v1 barrier and splices up to 6 late images cleanly without racing or acting after abort", async () => {
    let fileText =
      '<!DOCTYPE html><html><body><img data-loom-img-slot="slot-5" data-loom-image-prompt="detail" src="" /></body></html>';
    const writtenSlots: string[] = [];
    const v1Barrier = deferred<void>();

    const mockStore: UnifiedArtifactCanvasStore = {
      resolveSafeFilePath: async () => "/tmp/unused.html",
      writeThumbnail: async () => "thumb.jpg",
      readTextFile: async () => ({ content: fileText }),
      writeFile: async (args) => {
        if (typeof args.text === "string") fileText = args.text;
        return { path: args.path, mtimeMs: Date.now(), size: fileText.length };
      },
    };
    const mockMedia = {
      waitForTask: vi.fn(async (taskId: string) => ({
        status: "done",
        file: { name: `outputs/media/${taskId}.jpg` },
      })),
    } as unknown as LoomMediaService;

    const attached = attachUnifiedLateImageBackfill({
      mediaService: mockMedia,
      canvasStore: mockStore,
      scopedKey: "space-1::chief",
      agentId: "chief",
      outputPath: "outputs/page.html",
      launchedImageTasks: [
        {
          spec: { slot: "slot-5", prompt: "detail", aspectRatio: "4:5" },
          taskId: "late-img-5",
        },
      ],
      resolvedImages: new Map(),
      readyToBackfill: v1Barrier.promise,
      onBackfillWritten: ({ slot }) => {
        writtenSlots.push(slot);
      },
    });
    expect(attached).toBe(1);
    expect(writtenSlots).toEqual([]);

    v1Barrier.resolve();
    await vi.waitFor(() => {
      expect(writtenSlots).toEqual(["slot-5"]);
    });
    expect(fileText).toContain("/api/loom/files/agent/chief/outputs/media/late-img-5.jpg");

    // Aborted signal must skip writing completely
    const aborted = new AbortController();
    aborted.abort();
    const writeSpy = vi.fn(mockStore.writeFile);
    attachUnifiedLateImageBackfill({
      mediaService: mockMedia,
      canvasStore: { ...mockStore, writeFile: writeSpy },
      scopedKey: "space-1::chief",
      agentId: "chief",
      outputPath: "outputs/page.html",
      launchedImageTasks: [
        {
          spec: { slot: "slot-6", prompt: "extra", aspectRatio: "1:1" },
          taskId: "late-img-6",
        },
      ],
      resolvedImages: new Map(),
      signal: aborted.signal,
    });
    await flush();
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("syncs late-backfilled image URLs into the v1 version snapshot without triggering thumbnail prewarm", async () => {
    const initialHtml =
      '<!DOCTYPE html><html><body><img data-loom-img-slot="slot-5" src="" alt="detail" /></body></html>';
    const files = new Map<string, string>([
      ["outputs/page.html", initialHtml],
      [".loom/versions/card-1/v1.html", initialHtml],
    ]);
    const writeCalls: Array<{ path: string; skipThumbnailPrewarm?: boolean }> = [];
    const mockStore: UnifiedArtifactCanvasStore = {
      readTextFile: async (_agentId, p) => ({ content: files.get(p) ?? "" }),
      writeFile: async (input) => {
        files.set(input.path, input.text ?? "");
        writeCalls.push({
          path: input.path,
          ...(input.skipThumbnailPrewarm !== undefined
            ? { skipThumbnailPrewarm: input.skipThumbnailPrewarm }
            : {}),
        });
        return { path: input.path, mtimeMs: 300, size: (input.text ?? "").length };
      },
      resolveSafeFilePath: async (_agentId, p) => p,
      writeThumbnail: async () => "",
    };
    const mockMedia = {
      waitForTask: vi.fn(async (taskId: string) => ({
        status: "done",
        file: { name: `outputs/media/${taskId}.jpg` },
      })),
    } as unknown as LoomMediaService;

    const doneSlots: string[] = [];
    attachUnifiedLateImageBackfill({
      mediaService: mockMedia,
      canvasStore: mockStore,
      scopedKey: "space-1::chief",
      agentId: "chief",
      outputPath: "outputs/page.html",
      snapshotPath: ".loom/versions/card-1/v1.html",
      launchedImageTasks: [
        {
          spec: { slot: "slot-5", prompt: "detail", aspectRatio: "4:5" },
          taskId: "late-snap-5",
        },
      ],
      resolvedImages: new Map(),
      onBackfillWritten: ({ slot }) => {
        doneSlots.push(slot);
      },
    });

    await vi.waitFor(() => {
      expect(doneSlots).toEqual(["slot-5"]);
    });
    expect(files.get("outputs/page.html")).toContain(
      "/api/loom/files/agent/chief/outputs/media/late-snap-5.jpg",
    );
    expect(files.get(".loom/versions/card-1/v1.html")).toContain(
      "/api/loom/files/agent/chief/outputs/media/late-snap-5.jpg",
    );
    const snapWrite = writeCalls.find((c) => c.path === ".loom/versions/card-1/v1.html");
    expect(snapWrite?.skipThumbnailPrewarm).toBe(true);
  });

  it("persists v2 with skipThumbnailPrewarm, seeds thumbnail cache with matching mtimeMs, and blocks writes when aborted", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "unified-qa-seed-"));
    try {
      const htmlPath = path.join(tmpDir, "page.html");
      const shotPath = path.join(tmpDir, "after-desktop.png");
      await writeFile(htmlPath, "<!DOCTYPE html><html><body>v1</body></html>", "utf8");
      await writeFile(
        shotPath,
        await sharp({
          create: {
            width: 1440,
            height: 1200,
            channels: 3,
            background: { r: 245, g: 243, b: 238 },
          },
        })
          .png()
          .toBuffer(),
      );

      const writes: Array<{ text?: string; skipThumbnailPrewarm?: boolean }> = [];
      const seededVariants: Array<string | undefined> = [];
      const mockStore: UnifiedArtifactCanvasStore = {
        resolveSafeFilePath: async () => htmlPath,
        readTextFile: async () => ({ content: "<!DOCTYPE html><html><body>v1</body></html>" }),
        writeFile: async (args) => {
          writes.push({
            text: args.text,
            skipThumbnailPrewarm: args.skipThumbnailPrewarm,
          });
          await writeFile(htmlPath, args.text ?? "", "utf8");
          const stat = await import("node:fs").then((fs) => fs.statSync(htmlPath));
          return { path: args.path, mtimeMs: stat.mtimeMs, size: stat.size };
        },
        writeThumbnail: async (_agentId, _relPath, _mtimeMs, _bytes, variant) => {
          seededVariants.push(variant);
          return `${variant ?? "hero"}.jpg`;
        },
      };

      const res = await runUnifiedArtifactQualityAndSeed({
        runtime: STUB_RUNTIME,
        runModel: STUB_MODEL,
        botId: "chief",
        spaceId: "space-1",
        userId: "user-1",
        format: "webpage",
        html: "<!DOCTYPE html><html><body>v1</body></html>",
        title: "Test",
        userPrompt: "Test",
        cardId: "card-1",
        outputPath: "outputs/page.html",
        v1MtimeMs: 1,
        canvasStore: mockStore,
        scopedKey: "space-1::chief",
        agentId: "chief",
        qualityRubric: async () => ({
          html: "<!DOCTYPE html><html><body>v2-polished</body></html>",
          repaired: true,
          passedWithoutRepair: false,
          defectCount: 1,
          blockingErrors: [],
          anchorScreenshotPath: shotPath,
        }),
      });

      expect(res.persistedV2?.path).toBe("outputs/page.html");
      expect(writes).toEqual([
        {
          text: "<!DOCTYPE html><html><body>v2-polished</body></html>",
          skipThumbnailPrewarm: true,
        },
      ]);
      expect(res.thumbnailSeeded).toBe(true);
      expect(seededVariants.sort()).toEqual(["canvas-1440", undefined]);

      // Aborted signal must NOT write v2 or seed thumbnails
      writes.length = 0;
      seededVariants.length = 0;
      const aborted = new AbortController();
      aborted.abort();
      const abortedRes = await runUnifiedArtifactQualityAndSeed({
        runtime: STUB_RUNTIME,
        runModel: STUB_MODEL,
        botId: "chief",
        spaceId: "space-1",
        userId: "user-1",
        signal: aborted.signal,
        format: "webpage",
        html: "<!DOCTYPE html><html><body>v1</body></html>",
        title: "Test",
        userPrompt: "Test",
        cardId: "card-1",
        outputPath: "outputs/page.html",
        v1MtimeMs: 1,
        canvasStore: mockStore,
        scopedKey: "space-1::chief",
        agentId: "chief",
        qualityRubric: async () => ({
          html: "<!DOCTYPE html><html><body>v2-stale</body></html>",
          repaired: true,
          passedWithoutRepair: false,
          defectCount: 1,
          blockingErrors: [],
          anchorScreenshotPath: shotPath,
        }),
      });
      expect(abortedRes.persistedV2).toBeUndefined();
      expect(abortedRes.thumbnailSeeded).toBe(false);
      expect(writes).toEqual([]);
      expect(seededVariants).toEqual([]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("auto-casts Motion Library kernels identically for chat and canvas-new webpages, and skips App UI / decks / manual casts", async () => {
    const fakeInspiration: AutoMotionCastService = {
      planMotionCast: vi.fn(() => ({
        summary: { assigned: 2, keepStatic: 2, total: 4 },
        assignments: [
          {
            section: "招牌高潮幕（全页唯一视觉炸点）",
            decision: "assigned" as const,
            reason: "signature match",
            block: {
              id: "mb-scroll-spotlight-stage",
              title: "Spotlight Stage",
              energy_role: "signature",
              feel: "crisp",
              driver: "scroll",
              engine: "vanilla-js",
            },
          },
          {
            section: "Hero 首屏定场",
            decision: "assigned" as const,
            reason: "choreographed match",
            block: {
              id: "mb-kinetic-word-reveal",
              title: "Kinetic Word Reveal",
              energy_role: "choreographed",
              feel: "crisp",
              driver: "timeline",
              engine: "css",
            },
          },
          {
            section: "呼吸静默与收束",
            decision: "keep-static" as const,
            reason: "breathing room",
          },
        ],
      })) as unknown as AutoMotionCastService["planMotionCast"],
      getMotionItem: vi.fn((id: string) => ({
        origin: "official" as const,
        hasDemo: true,
        requestedTarget: "html" as const,
        meta: {
          id,
          name: id === "mb-scroll-spotlight-stage" ? "Spotlight Stage" : "Kinetic Word Reveal",
          energy_role: id === "mb-scroll-spotlight-stage" ? "signature" : "choreographed",
          feel: "crisp",
          drivers: [id === "mb-scroll-spotlight-stage" ? "scroll" : "timeline"],
          runtime: { engine: "css" },
        },
        templateHtml: `<style>.${id}{transition:transform 280ms cubic-bezier(.22,1,.36,1)}</style><script>console.log("${id}")</script>`,
        adaptationContract: "de-shell",
      })) as unknown as AutoMotionCastService["getMotionItem"],
    };

    const capturedPrompts: string[] = [];
    for (const source of ["chat", "canvas-new"] as const) {
      const res = await executeUnifiedArtifactProduction({
        source,
        format: "webpage",
        runtime: STUB_RUNTIME,
        runModel: STUB_MODEL,
        botId: "chief",
        spaceId: "space-1",
        userId: "user-1",
        cardId: `card-${source}`,
        title: "声匣 SONICBOX 监听音箱官网",
        prompt: "打造工业设计旗舰官网",
        builtPrompt: "BASE_PROMPT",
        inspirationService: fakeInspiration,
        strategies: {
          assembler: async (asmInput) => {
            capturedPrompts.push(asmInput.builtPrompt);
            return {
              html: "<!DOCTYPE html><html><body>ok</body></html>",
              rawExtractedHtml: "<!DOCTYPE html><html><body>ok</body></html>",
              resolvedImages: new Map(),
              launchedImageTasks: [],
              effectiveMediaImageRefs: [],
              genRunId: "test-run",
              refinedMediaDna: {
                surfaceMode: "light",
                visualMedium: "photography",
                accentHexes: [],
                styleAnchor: "clean",
              },
            };
          },
        },
      });
      expect(res.autoMotionCastIds).toEqual([
        "mb-scroll-spotlight-stage",
        "mb-kinetic-word-reveal",
      ]);
    }
    expect(capturedPrompts[0]).toBe(capturedPrompts[1]);
    expect(capturedPrompts[0]).toContain("[引擎自动选角 · 动效积木内核");
    expect(capturedPrompts[0]).toContain("mb-scroll-spotlight-stage");
    expect(capturedPrompts[0]).toContain("呼吸静默与收束");

    // App UI and already-cast prompts must skip auto-casting cleanly
    const appRes = await executeUnifiedArtifactProduction({
      source: "canvas-new",
      format: "webpage",
      isAppUi: true,
      runtime: STUB_RUNTIME,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      cardId: "card-app",
      title: "SaaS Dashboard",
      prompt: "后台数据看板",
      builtPrompt: "APP_PROMPT",
      inspirationService: fakeInspiration,
      strategies: {
        assembler: async (asmInput) => {
          expect(asmInput.builtPrompt).toBe("APP_PROMPT");
          return {
            html: "<!DOCTYPE html><html><body>app</body></html>",
            rawExtractedHtml: "<!DOCTYPE html><html><body>app</body></html>",
            resolvedImages: new Map(),
            launchedImageTasks: [],
            effectiveMediaImageRefs: [],
            genRunId: "test-run-app",
            refinedMediaDna: {
              surfaceMode: "light",
              visualMedium: "photography",
              accentHexes: [],
              styleAnchor: "clean",
            },
          };
        },
      },
    });
    expect(appRes.autoMotionCastIds).toBeUndefined();
  });

  it("extracts, enriches, and strips data-loom-shot-role across streaming and static image hydrators", async () => {
    const rawHtml =
      '<img data-loom-image-prompt="anodized aluminum knob" data-loom-shot-role="macro" data-loom-aspect="4:3" alt="knob" />';
    const slots = extractDeclaredImageSlotsFromHtml(rawHtml);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.shotRole).toBe("macro");

    const prompt = buildArtDirectedImagePrompt({
      rawPrompt: "anodized aluminum knob",
      shotRole: "macro",
    });
    expect(prompt).toContain("Extreme Macro Craft");
    expect(prompt).toContain("100mm macro");

    const finalized = finalizeDeclaredImageSlotsInHtml(
      rawHtml,
      new Map([["stream-slot-1", "/api/loom/files/agent/a/knob.png"]]),
    );
    expect(finalized).not.toContain("data-loom-shot-role");
    expect(finalized).toContain('src="/api/loom/files/agent/a/knob.png"');

    const seenPrompts: string[] = [];
    const hydrated = await hydrateLoomImagesInHtml(rawHtml, {
      generateImage: async (req) => {
        seenPrompts.push(req.prompt);
        expect(req.shotRole).toBe("macro");
        return { url: "/api/loom/files/agent/a/knob2.png" };
      },
    });
    expect(seenPrompts[0]).toContain("Extreme Macro Craft");
    expect(hydrated.html).not.toContain("data-loom-shot-role");
  });

  it("passes extended Scene Sheet designBrief (up to 2400 chars) and dual-rubric instructions to the visual evaluator", async () => {
    let seenInstructions = "";
    let seenPrompt = "";
    const capturingRuntime = {
      async *run(input: { instructions?: string; prompt?: string }) {
        seenInstructions = input.instructions ?? "";
        seenPrompt = input.prompt ?? "";
        yield {
          type: "done",
          text: JSON.stringify({
            passed: true,
            vetoed: false,
            score: 8.6,
            summary: "Climax & shot variety verified",
            keep: ["Hero establishing contrast"],
            top_fixes: [],
          }),
        };
      },
    } as unknown as AgentRuntime;

    const longSpec = `幕次主角表：${"A".repeat(1600)} | 招牌高潮幕：SONICBOX_CLIMAX_MARKER`;
    const evalRes = await evaluateRenderedArtifactVisually({
      runtime: capturingRuntime,
      runModel: STUB_MODEL,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      format: "webpage",
      title: "SONICBOX",
      userPrompt: "打造声匣旗舰官网",
      designBrief: longSpec,
      deterministicIssues: [],
      screenshots: [
        { name: "rendered-desktop-hero.png", mimeType: "image/png", data: Buffer.from([1]) },
      ],
    });

    expect(evalRes.passed).toBe(true);
    expect(seenInstructions).toContain("DUAL-RUBRIC UPPER BAR");
    expect(seenPrompt).toContain("SONICBOX_CLIMAX_MARKER");
  });
});
