import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import {
  buildArtDirectedImagePrompt,
  buildArtDirectedVideoPrompt,
  extractDesignSystemGroundHint,
} from "@designpod/studio-engine/web-design";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  buildLoomArtifactPrompt,
  runStreamingHtmlArtifactGeneration,
} from "./artifact-generation-engine.js";
import { inspectGeneratedImageSurface } from "./image-surface-probe.js";
import {
  extractDeclaredVideoSlotsFromHtml,
  hydrateDeclaredVideoSlotsForL4,
  materializeVerifiedCutoutForL4Slot,
  stampDeclaredVideoSlotIds,
  toPersonalVisualAssetCandidates,
} from "./l4-media-orchestrator.js";
import {
  extractDeclaredImageSlotsFromHtml,
  matchPersonalAssetForImageSlot,
  stampStreamingImageSlotIds,
} from "./streaming-image-slots.js";

const STUB_MODEL: AgentRunModel = {
  provider: "openai",
  id: "gpt-5",
  api: "openai-responses",
  baseUrl: "https://example.invalid/v1",
  apiKey: "test-key",
} as unknown as AgentRunModel;

describe("L4 v6 ground-hex art direction (fixes rectangular seam bug)", () => {
  it("extracts exact v6 :root --surface-base hex and physical luminance polarity for image & video prompts", () => {
    const v6DarkMd = `---
schema_version: "6.0"
palette_polarity: pure-black-ground-with-luminous-white-ink
---
\`\`\`css
:root {
  --surface-base: #07080A;
  --ink-primary: #F5F5F7;
}
\`\`\``;
    const darkHint = extractDesignSystemGroundHint(v6DarkMd);
    expect(darkHint).toEqual({ hex: "#07080A", isDark: true });

    const imgPrompt = buildArtDirectedImagePrompt({
      rawPrompt: "Matte black acoustic headphone floating in studio light",
      treatment: "seamless-bleed",
      designSystemText: v6DarkMd,
    });
    expect(imgPrompt).toContain("#07080A");

    const vidPrompt = buildArtDirectedVideoPrompt({
      rawPrompt: "Slow atmospheric studio light sweep across ceramic rim",
      role: "ambient-loop",
      designSystemText: v6DarkMd,
    });
    expect(vidPrompt).toContain("#07080A");
    expect(vidPrompt).toContain("refined dark studio key light");

    const v6LightMd = `\`\`\`css
:root {
  --surface-base: #F6F2EA;
  --ink-primary: #181614;
}
\`\`\``;
    expect(extractDesignSystemGroundHint(v6LightMd)).toEqual({ hex: "#F6F2EA", isDark: false });
  });
});

describe("L4 Tier-1 personal asset direct fill & 6-slot streaming concurrency", () => {
  it("filters out docs and style-reference-only items and matches real logo/product photos in 0ms", () => {
    const candidates = toPersonalVisualAssetCandidates([
      {
        slot: "brand-logo",
        assetRef: "personal-asset:logo-1",
        url: "/api/loom/files/default/brand-logo.png",
        relPath: "brand-logo.png",
        label: "Kama Kyoto 品牌 Logo",
      },
      {
        slot: "product-dripper",
        assetRef: "personal-asset:prod-1",
        url: "/api/loom/files/default/ceramic-dripper.jpg",
        relPath: "ceramic-dripper.jpg",
        label: "手冲陶瓷滤杯实拍图",
      },
      {
        slot: "mood-ref",
        assetRef: "personal-asset:ref-1",
        url: "/api/loom/files/default/style-board.jpg",
        relPath: "style-board.jpg",
        label: "风格参考图",
        usage: "style-reference-only",
      },
      {
        slot: "copy-doc",
        assetRef: "personal-asset:doc-1",
        url: "/api/loom/files/default/brief.md",
        relPath: "brief.md",
        label: "品牌文案",
        textExcerpt: "手冲咖啡故事",
      },
    ]);

    expect(candidates).toHaveLength(2);
    expect(candidates.map((c) => c.role)).toEqual(["logo", "product"]);

    const html = `
      <img data-loom-image-prompt="Kama Kyoto brand logo mark" data-loom-aspect="1:1" />
      <img data-loom-image-prompt="手冲陶瓷滤杯特写产品图" data-loom-aspect="4:3" />
      <img data-loom-image-prompt="Kyoto morning garden sunlight corridor" data-loom-aspect="16:9" />
      <img data-loom-image-prompt="Roastery pour-over steam close up" data-loom-aspect="3:4" />
      <img data-loom-image-prompt="Architectural plaster wall texture" data-loom-aspect="16:9" />
      <img data-loom-image-prompt="Matcha ceramic whisk editorial still life" data-loom-aspect="4:5" />
    `;
    const slots = extractDeclaredImageSlotsFromHtml(html);
    expect(slots).toHaveLength(6);

    const used = new Set<string>();
    const m0 = matchPersonalAssetForImageSlot(slots[0]!, candidates, used);
    expect(m0?.url).toBe("/api/loom/files/default/brand-logo.png");
    used.add(m0!.url);

    const m1 = matchPersonalAssetForImageSlot(slots[1]!, candidates, used);
    expect(m1?.url).toBe("/api/loom/files/default/ceramic-dripper.jpg");
    used.add(m1!.url);

    const m2 = matchPersonalAssetForImageSlot(slots[2]!, candidates, used);
    expect(m2).toBeUndefined();
  });

  it("fills matched personal product photo directly in stream without calling AI image generator for that slot", async () => {
    const generateCalls: string[] = [];
    const runtime: AgentRuntime = {
      async *run() {
        yield {
          type: "text",
          text: [
            "<!DOCTYPE html><html><head><style>:root{--surface-base:#F6F2EA;}</style></head><body>",
            '<img data-loom-image-prompt="手冲陶瓷滤杯特写产品图" data-loom-aspect="4:3" />',
            '<img data-loom-image-prompt="Kyoto bamboo courtyard morning mist" data-loom-aspect="16:9" />',
            "</body></html>",
          ].join(""),
        };
      },
    } as unknown as AgentRuntime;

    const fakeMediaService = {
      generate: vi.fn(async (req: { prompt: string }) => {
        generateCalls.push(req.prompt);
        return { taskId: `task-${generateCalls.length}` };
      }),
      waitForTask: vi.fn(async () => ({
        status: "done",
        file: { name: "ai-courtyard.jpg" },
      })),
    };

    const result = await runStreamingHtmlArtifactGeneration({
      runtime,
      runModel: STUB_MODEL,
      botId: "bot-1",
      spaceId: "space-1",
      userId: "user-1",
      format: "webpage",
      title: "Kama Kyoto",
      prompt: "做一个京都咖啡品牌官网",
      builtPrompt: "做一个京都咖啡品牌官网",
      designSystemMarkdown: ":root { --surface-base: #F6F2EA; }",
      allowVisionInput: false,
      personalVisualAssets: [
        {
          id: "personal-asset:dripper",
          name: "手冲陶瓷滤杯产品实拍",
          url: "/api/loom/files/default/real-dripper.jpg",
          role: "product",
        },
      ],
      mediaCapabilities: { hasImage: true },
      effectiveMediaTier: "image-only",
      enableStreamSlotsInTests: true,
      mediaHost: {
        mediaService: fakeMediaService as never,
        scopedKey: "space-1::default",
        agentId: "default",
      },
    });

    // Only the unmatched AI slot called mediaService.generate (1 call instead of 2!)
    expect(generateCalls).toHaveLength(1);
    expect(generateCalls[0]).toContain("Kyoto bamboo courtyard");
    expect(generateCalls[0]).toContain("#F6F2EA");
    expect(result.html).toContain("/api/loom/files/default/real-dripper.jpg");
    expect(result.html).toContain("ai-courtyard.jpg");
  });
});

describe("L4 unified video slot extraction & non-blocking late backfill", () => {
  it("extracts layout-declared video slots and hydrates fast videos while backfilling slow ones", async () => {
    const html = `<!DOCTYPE html><html><body>
      <video data-loom-video-slot="hero-bg" data-loom-video-prompt="Slow sunlight across warm travertine stone" data-loom-video-role="ambient-loop"></video>
      <video data-loom-video-slot="craft-reel" data-loom-video-prompt="Continuous macro dolly across ceramic glaze" data-loom-video-role="scroll-scrub"></video>
    </body></html>`;

    const extracted = extractDeclaredVideoSlotsFromHtml(html);
    expect(extracted).toHaveLength(2);
    expect(extracted[0]?.role).toBe("ambient-loop");
    expect(extracted[1]?.role).toBe("scroll-scrub");

    // Under image-only tier -> zero video calls, returns HTML untouched
    const skipped = await hydrateDeclaredVideoSlotsForL4({
      html,
      mediaCapabilities: { hasImage: true, hasVideo: true },
      effectiveMediaTier: "image-only",
      scopedKey: "s::default",
      agentId: "default",
      encodeFileUrl: (a, f) => `/api/loom/files/${a}/${f}`,
    });
    expect(skipped.resolvedVideos).toHaveLength(0);

    // Under full-media -> fast video lands in v1, slow video triggers onLateVideoReady
    let callIdx = 0;
    const lateArrived: string[] = [];
    const fakeMediaService = {
      generate: vi.fn(async () => {
        callIdx += 1;
        return { taskId: `vid-${callIdx}` };
      }),
      waitForTask: vi.fn(async (taskId: string, timeoutMs: number) => {
        if (taskId === "vid-1") {
          return { status: "done", file: { name: "hero-loop.mp4" } };
        }
        // vid-2 times out during an explicit short initial budget, finishes when waiting without limit (0)
        if (timeoutMs > 0 && timeoutMs <= 12_000) {
          return { status: "running" };
        }
        return { status: "done", file: { name: "craft-scrub.mp4" } };
      }),
    };

    const hydrated = await hydrateDeclaredVideoSlotsForL4({
      html,
      mediaService: fakeMediaService as never,
      mediaCapabilities: { hasImage: true, hasVideo: true },
      effectiveMediaTier: "full-media",
      scopedKey: "s::default",
      agentId: "default",
      designSystemMarkdown: ":root { --surface-base: #F6F2EA; }",
      encodeFileUrl: (a, f) => `/api/loom/files/${a}/${f}`,
      initialWaitBudgetMs: 5_000,
      onLateVideoReady: (asset) => {
        lateArrived.push(`${asset.slot}:${asset.url}`);
      },
    });

    expect(hydrated.resolvedVideos).toHaveLength(1);
    expect(hydrated.pendingLateCount).toBe(1);
    expect(hydrated.html).toContain("/api/loom/files/default/hero-loop.mp4");

    // Wait a microtask tick for the background late backfill promise to settle
    await new Promise((r) => setTimeout(r, 20));
    expect(lateArrived).toEqual(["craft-reel:/api/loom/files/default/craft-scrub.mp4"]);
  });

  it("stamps deterministic data-loom-video-slot IDs and hydrates videos even when slot attribute is omitted", async () => {
    const htmlWithoutSlot = `<!DOCTYPE html><html><body>
      <video data-loom-video-prompt="Slow ambient morning light over brushed aluminum" data-loom-video-role="ambient-loop" autoplay muted loop playsinline></video>
    </body></html>`;

    const stamped = stampDeclaredVideoSlotIds(htmlWithoutSlot);
    expect(stamped).toContain('data-loom-video-slot="video-slot-1"');

    const htmlWithBareBooleanSlot = `<video data-loom-video-slot data-loom-video-prompt="Slow light"></video>`;
    const deduped = stampDeclaredVideoSlotIds(htmlWithBareBooleanSlot);
    expect(deduped.match(/data-loom-video-slot/g)).toHaveLength(1);
    expect(deduped).toContain('data-loom-video-slot="video-slot-1"');

    const fakeMediaService = {
      generate: vi.fn(async () => ({ taskId: "vid-auto-1" })),
      waitForTask: vi.fn(async () => ({
        status: "done",
        file: { name: "ambient-auto.mp4" },
      })),
    };

    const hydrated = await hydrateDeclaredVideoSlotsForL4({
      html: htmlWithoutSlot,
      mediaService: fakeMediaService as never,
      mediaCapabilities: { hasImage: true, hasVideo: true },
      effectiveMediaTier: "full-media",
      scopedKey: "s::default",
      agentId: "default",
      encodeFileUrl: (a, f) => `/api/loom/files/${a}/${f}`,
      initialWaitBudgetMs: 0,
    });

    expect(hydrated.resolvedVideos).toHaveLength(1);
    expect(fakeMediaService.waitForTask).toHaveBeenCalledWith("vid-auto-1", 0);
    expect(hydrated.html).toContain('data-loom-video-slot="video-slot-1"');
    expect(hydrated.html).toContain('src="/api/loom/files/default/ambient-auto.mp4"');
  });

  it("waits for readyToBackfill barrier before invoking onLateVideoReady so v1 persistence never races", async () => {
    const html = `<!DOCTYPE html><html><body>
      <video data-loom-video-prompt="Slow ambient mist" data-loom-video-role="ambient-loop"></video>
    </body></html>`;
    let releaseV1: (() => void) | undefined;
    const v1Ready = new Promise<void>((resolve) => {
      releaseV1 = resolve;
    });
    const order: string[] = [];
    const fakeMediaService = {
      generate: vi.fn(async () => ({ taskId: "vid-barrier" })),
      waitForTask: vi.fn(async (_id: string, timeoutMs: number) =>
        timeoutMs > 0 && timeoutMs <= 5_000
          ? { status: "running" }
          : { status: "done", file: { name: "mist.mp4" } },
      ),
    };

    const hydrated = await hydrateDeclaredVideoSlotsForL4({
      html,
      mediaService: fakeMediaService as never,
      mediaCapabilities: { hasImage: true, hasVideo: true },
      effectiveMediaTier: "full-media",
      scopedKey: "s::default",
      agentId: "default",
      encodeFileUrl: (a, f) => `/api/loom/files/${a}/${f}`,
      initialWaitBudgetMs: 1_000,
      readyToBackfill: v1Ready,
      onLateVideoReady: (asset) => {
        order.push(`backfill:${asset.slot}`);
      },
    });
    expect(hydrated.pendingLateCount).toBe(1);
    await new Promise((r) => setTimeout(r, 15));
    expect(order).toEqual([]);

    order.push("v1-saved");
    releaseV1?.();
    await vi.waitFor(() => {
      expect(order).toEqual(["v1-saved", "backfill:video-slot-1"]);
    });
  });
});

describe("L4 webpage video-vs-image protocol, layered cutout PNG post-processing & non-boxy stamping", () => {
  it("teaches webpage LLM when to use video vs image only when full-media video capability is active", () => {
    const withVideo = buildLoomArtifactPrompt({
      format: "webpage",
      title: "旗舰音响发布页",
      prompt: "做一个旗舰工业音响品牌发布官网",
      mediaCapabilities: { hasImage: true, hasVideo: true },
      preferredTier: "auto",
    });
    expect(withVideo).toContain("data-loom-video-prompt");
    expect(withVideo).toContain("ambient-loop");
    expect(withVideo).toContain("scroll-scrub");
    expect(withVideo).toContain('data-loom-treatment="layered-depth"');
    expect(withVideo).toContain('data-loom-treatment="seamless-bleed"');
    expect(withVideo).not.toContain('style="width:100%;aspect-ratio:16/9');
    expect(withVideo).not.toContain("drop-shadow(");

    const imageOnly = buildLoomArtifactPrompt({
      format: "webpage",
      title: "旗舰音响发布页",
      prompt: "做一个旗舰工业音响品牌发布官网",
      mediaCapabilities: { hasImage: true, hasVideo: true },
      preferredTier: "image-only",
    });
    expect(imageOnly).not.toContain("data-loom-video-prompt");
    expect(imageOnly).toContain('data-loom-treatment="layered-depth"');

    const appConsole = buildLoomArtifactPrompt({
      format: "webpage",
      title: "库存调度后台",
      prompt: "做一个仓储库存调度后台管理系统工作台",
      mediaCapabilities: { hasImage: true, hasVideo: true },
      preferredTier: "auto",
    });
    expect(appConsole).not.toContain("data-loom-video-prompt");
  });

  it("converts opaque studio cutout images into verified RGBA transparent PNGs for webpage slots", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "l4-cutout-test-"));
    try {
      // Build a real 128x128 opaque studio PNG: pure #FAF8F4 background with a crisp dark #18181B center square
      const width = 128;
      const height = 128;
      const raw = Buffer.alloc(width * height * 3);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const idx = (y * width + x) * 3;
          const isSubject = x >= 36 && x < 92 && y >= 36 && y < 92;
          raw[idx] = isSubject ? 0x18 : 0xfa;
          raw[idx + 1] = isSubject ? 0x18 : 0xf8;
          raw[idx + 2] = isSubject ? 0x1b : 0xf4;
        }
      }
      const studioPng = await sharp(raw, { raw: { width, height, channels: 3 } })
        .png()
        .toBuffer();
      const origPath = path.join(tmpDir, "speaker.png");
      writeFileSync(origPath, studioPng);

      let writtenCutoutBytes: Buffer | undefined;
      let writtenRelPath: string | undefined;

      const resultRel = await materializeVerifiedCutoutForL4Slot({
        relFileName: "outputs/media/speaker.png",
        bgHex: "#FAF8F4",
        scopedKey: "space-1::default",
        resolveSafeFilePath: async () => origPath,
        writeFile: async (args) => {
          writtenRelPath = args.path;
          writtenCutoutBytes = Buffer.from(args.base64, "base64");
        },
      });

      expect(resultRel).toBe("outputs/media/speaker-cutout.png");
      expect(writtenRelPath).toBe("outputs/media/speaker-cutout.png");
      expect(writtenCutoutBytes).toBeDefined();
      const afterReport = await inspectGeneratedImageSurface(writtenCutoutBytes!, "#FAF8F4");
      expect(afterReport.hasRealAlpha).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves full-bleed hero sizing and uses object-fit:contain for unstyled layered cutout slots", () => {
    const html = `
      <img data-loom-image-prompt="Full bleed hero" data-loom-aspect="16:9" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;" />
      <img data-loom-image-prompt="Floating ceramic vase" data-loom-treatment="layered-depth" data-loom-cutout="true" data-loom-aspect="1:1" />
    `;
    const stamped = stampStreamingImageSlotIds(html);
    expect(stamped).toContain(
      'style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"',
    );
    expect(stamped).not.toContain("height:100%;object-fit:cover;aspect-ratio");
    expect(stamped).toContain("object-fit:contain");
  });
});
