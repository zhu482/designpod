import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRuntime, AgentRuntimeEvent } from "@opendesignbot/adapter-kit";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sliceRenderedWebpageScreenshotsForVision } from "./artifact-audit-runner.js";
import {
  buildVisualRepairPrompt,
  evaluateRenderedArtifactVisually,
  parseVisualEvaluationJson,
} from "./visual-evaluator.js";
import {
  prepareDesignSystemReferenceImages,
  sliceFullPageScreenshotForVision,
} from "./visual-tool-results.js";

describe("Option A independent visual evaluator", () => {
  it("parses raw and fenced JSON verdicts and enforces score threshold", () => {
    const pass = parseVisualEvaluationJson(
      '```json\n{"passed": true, "score": 8.5, "summary": "Hierarchy is crisp.", "keep": ["Large Instrument Serif display title"], "top_fixes": []}\n```',
    );
    expect(pass).toEqual({
      passed: true,
      score: 8.5,
      summary: "Hierarchy is crisp.",
      topFixes: [],
      keep: ["Large Instrument Serif display title"],
    });

    const vetoed = parseVisualEvaluationJson(
      '{"passed": true, "vetoed": true, "score": 8.0, "summary": "Hero is a crude hand-drawn SVG.", "keep": ["Clean warm paper ground"], "top_fixes": ["Replace SVG with real hero photo"]}',
    );
    expect(vetoed.passed).toBe(false);
    expect(vetoed.vetoed).toBe(true);
    expect(vetoed.score).toBe(6.5);
    expect(vetoed.keep).toEqual(["Clean warm paper ground"]);

    const fail = parseVisualEvaluationJson(
      '{"passed": true, "score": 5.5, "summary": "Hero text clips over image.", "top_fixes": ["Add dark scrim", "Reduce card borders"]}',
    );
    expect(fail.passed).toBe(false);
    expect(fail.topFixes).toEqual(["Add dark scrim", "Reduce card borders"]);

    const degraded = parseVisualEvaluationJson("not valid json at all");
    expect(degraded.passed).toBe(true);
    expect(degraded.skipped).toBe(true);
  });

  it("evaluates rendered screenshots through an isolated zero-tool stateless runtime call", async () => {
    const capturedPrompts: string[] = [];
    let capturedImageCount = 0;
    const mockRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-vision" }) as never,
      abort: async () => {},
      async *run(req): AsyncIterable<AgentRuntimeEvent> {
        capturedPrompts.push(req.prompt);
        capturedImageCount = req.currentTurnImages?.length ?? 0;
        expect(req.tools).toEqual([]);
        expect(req.history).toEqual([]);
        yield {
          type: "text",
          text: '{"passed": false, "score": 5, "summary": "Mobile button wraps.", "top_fixes": ["Set white-space: nowrap on hero CTA"]}',
        };
      },
    };

    const result = await evaluateRenderedArtifactVisually({
      runtime: mockRuntime,
      runModel: { provider: "mock", id: "vision-test" } as never,
      botId: "bot-1",
      spaceId: "space-1",
      userId: "user-1",
      format: "webpage",
      title: "咖啡品牌官网",
      userPrompt: "做一个极简咖啡官网",
      designSystemName: "Alabaster Atelier",
      embeddedAssetUrls: ["/api/loom/files/agent/bot-1/inputs/assets/logo.png"],
      deterministicIssues: [
        {
          severity: "error",
          code: "slop-purple-blue-gradient",
          message: "检测到紫蓝渐变",
          viewport: "desktop",
        },
      ],
      screenshots: [
        { name: "desktop.png", mimeType: "image/png", data: new Uint8Array([137, 80, 78, 71]) },
      ],
    });

    expect(capturedImageCount).toBe(1);
    expect(capturedPrompts[0]).toContain("Alabaster Atelier");
    expect(capturedPrompts[0]).toContain("slop-purple-blue-gradient");
    expect(result.passed).toBe(false);
    expect(result.topFixes).toEqual(["Set white-space: nowrap on hero CTA"]);

    const repairPrompt = buildVisualRepairPrompt({
      html: "<!DOCTYPE html><html><body><button>Buy</button></body></html>",
      format: "webpage",
      blockingIssues: [
        {
          severity: "error",
          code: "slop-purple-blue-gradient",
          message: "检测到紫蓝渐变",
          viewport: "desktop",
        },
      ],
      visualReview: result,
      embeddedAssetUrls: ["/api/loom/files/agent/bot-1/inputs/assets/logo.png"],
    });
    expect(repairPrompt).toContain("slop-purple-blue-gradient");
    expect(repairPrompt).toContain("Set white-space: nowrap on hero CTA");
    expect(repairPrompt).toContain("/api/loom/files/agent/bot-1/inputs/assets/logo.png");
  });

  it("places reference images ahead of rendered screenshots for side-by-side comparison and includes craft red lines", async () => {
    const capturedPrompts: string[] = [];
    let capturedImageNames: string[] = [];
    const mockRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-vision" }) as never,
      abort: async () => {},
      async *run(req): AsyncIterable<AgentRuntimeEvent> {
        capturedPrompts.push(req.prompt);
        capturedImageNames = (req.currentTurnImages ?? []).map((img) => img.name);
        yield {
          type: "text",
          text: '{"passed": false, "score": 6, "summary": "Drifted from hairline craft.", "keep": ["Asymmetric stone-toned hero photography"], "top_fixes": ["Replace shadow-xl with 1px hairline border"]}',
        };
      },
    };

    const review = await evaluateRenderedArtifactVisually({
      runtime: mockRuntime,
      runModel: { provider: "mock", id: "vision-test" } as never,
      botId: "bot-1",
      spaceId: "space-1",
      userId: "user-1",
      format: "webpage",
      title: "极简建筑事务所",
      userPrompt: "做一版极简建筑官网",
      designSystemName: "Swiss Stone",
      referenceCraftChecklist: "反模式红线：严禁重阴影卡片墙；必须保留衬线大标题",
      referenceImages: [
        {
          name: "ds-ref-hero.webp",
          mimeType: "image/webp",
          data: new Uint8Array([82, 73, 70, 70]),
        },
        {
          name: "ds-ref-midpage.webp",
          mimeType: "image/webp",
          data: new Uint8Array([82, 73, 70, 70]),
        },
      ],
      deterministicIssues: [],
      screenshots: [
        {
          name: "rendered-primary.png",
          mimeType: "image/png",
          data: new Uint8Array([137, 80, 78, 71]),
        },
      ],
    });

    expect(capturedImageNames).toEqual([
      "ds-ref-hero.webp",
      "ds-ref-midpage.webp",
      "rendered-primary.png",
    ]);
    expect(capturedPrompts[0]).toContain("附图顺序说明");
    expect(capturedPrompts[0]).toContain("ds-ref-hero.webp");
    expect(capturedPrompts[0]).toContain("严禁重阴影卡片墙");
    expect(review.passed).toBe(false);

    const repairPrompt = buildVisualRepairPrompt({
      html: "<!DOCTYPE html><html><body><div>Hi</div></body></html>",
      format: "webpage",
      blockingIssues: [],
      visualReview: review,
      referenceCraftChecklist: "反模式红线：严禁重阴影卡片墙",
      hasReferenceImages: true,
    });
    expect(repairPrompt).toContain("目标视觉参考图（靠前）");
    expect(repairPrompt).toContain("绝对保留亮点");
    expect(repairPrompt).toContain("Asymmetric stone-toned hero photography");
    expect(repairPrompt).toContain("必须对齐的参考工艺与红线");
    expect(repairPrompt).toContain("严禁重阴影卡片墙");
  });

  it("slices tall full-page screenshots into readable 1024px mid-page and footer WebP frames", async () => {
    const tallPng = await sharp({
      create: { width: 1440, height: 5200, channels: 3, background: { r: 245, g: 244, b: 240 } },
    })
      .png()
      .toBuffer();

    const tallSlices = await sliceFullPageScreenshotForVision(new Uint8Array(tallPng));
    expect(tallSlices.map((s) => s.name)).toEqual(["ds-ref-midpage.webp", "ds-ref-footer.webp"]);
    for (const slice of tallSlices) {
      const meta = await sharp(slice.data).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(1024);
      expect((meta.height ?? 0) > 600 && (meta.height ?? 0) < 1600).toBe(true);
    }

    const shortPng = await sharp({
      create: { width: 1440, height: 1800, channels: 3, background: { r: 20, g: 20, b: 22 } },
    })
      .png()
      .toBuffer();
    const shortSlices = await sliceFullPageScreenshotForVision(new Uint8Array(shortPng));
    expect(shortSlices.map((s) => s.name)).toEqual(["ds-ref-fullpage.webp"]);
    const shortMeta = await sharp(shortSlices[0]!.data).metadata();
    expect(shortMeta.width).toBe(1024);
  });

  it("prepareDesignSystemReferenceImages sends ONLY the single intact full-page screenshot when available (no cover, no slicing)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "odb-ds-ref-test-"));
    try {
      const coverPath = join(tmpDir, "cover.webp");
      const fullPath = join(tmpDir, "fullpage.webp");
      const coverBuf = await sharp({
        create: { width: 1200, height: 800, channels: 3, background: { r: 240, g: 238, b: 232 } },
      })
        .webp()
        .toBuffer();
      const fullBuf = await sharp({
        create: { width: 1440, height: 4800, channels: 3, background: { r: 24, g: 24, b: 24 } },
      })
        .webp()
        .toBuffer();
      writeFileSync(coverPath, coverBuf);
      writeFileSync(fullPath, fullBuf);

      const mockStore = {
        resolveLocalMediaPath: (url: string) =>
          url.includes("fullpage") ? fullPath : url.includes("cover") ? coverPath : undefined,
      } as never;

      // Full-page present → sends ONLY the intact full-page image, NO cover, NO slicing
      const fullOnly = await prepareDesignSystemReferenceImages(mockStore, {
        coverImageUrl: "/api/loom/design-systems/media/sample-cover.webp",
        previewFrames: [
          {
            url: "/api/loom/design-systems/media/sample-fullpage.webp",
            label: "全站完整长图",
          },
        ],
      });
      expect(fullOnly.images).toHaveLength(1);
      expect(fullOnly.images[0]?.name).toBe("ds-ref-fullpage.webp");
      expect(fullOnly.images[0]?.data.byteLength).toBe(fullBuf.byteLength);
      expect(fullOnly.hasHeroCover).toBe(false);
      expect(fullOnly.hasFullPageSlices).toBe(true);

      // No full-page frame → gracefully falls back to coverImageUrl
      const coverFallback = await prepareDesignSystemReferenceImages(mockStore, {
        coverImageUrl: "/api/loom/design-systems/media/sample-cover.webp",
        previewFrames: [],
      });
      expect(coverFallback.images).toHaveLength(1);
      expect(coverFallback.images[0]?.name).toBe("ds-ref-cover.webp");
      expect(coverFallback.hasHeroCover).toBe(true);
      expect(coverFallback.hasFullPageSlices).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces 7.5 pass bar for webpages, slices tall desktop/mobile captures, and forwards craft warnings to repair", async () => {
    const tallDesktop = await sharp({
      create: { width: 1440, height: 5200, channels: 3, background: { r: 248, g: 247, b: 244 } },
    })
      .png()
      .toBuffer();
    const tallMobile = await sharp({
      create: { width: 390, height: 2400, channels: 3, background: { r: 248, g: 247, b: 244 } },
    })
      .png()
      .toBuffer();

    const bands = await sliceRenderedWebpageScreenshotsForVision({
      desktopBytes: new Uint8Array(tallDesktop),
      mobileBytes: new Uint8Array(tallMobile),
    });
    expect(bands.map((b) => b.name)).toEqual([
      "rendered-desktop-hero.webp",
      "rendered-desktop-mid.webp",
      "rendered-desktop-lower.webp",
      "rendered-mobile-top.webp",
    ]);

    const capturedPrompts: string[] = [];
    const mockRuntime: AgentRuntime = {
      describe: () => ({ id: "mock-vision" }) as never,
      abort: async () => {},
      async *run(req): AsyncIterable<AgentRuntimeEvent> {
        capturedPrompts.push(req.prompt);
        yield {
          type: "text",
          text: '{"passed": true, "score": 6.8, "summary": "Section 2 has minor overlap.", "keep": ["Clean editorial palette"], "top_fixes": ["Separate colliding caption in section 2"]}',
        };
      },
    };

    const review = await evaluateRenderedArtifactVisually({
      runtime: mockRuntime,
      runModel: { provider: "mock", id: "vision-test" } as never,
      botId: "bot-1",
      spaceId: "space-1",
      userId: "user-1",
      format: "webpage",
      title: "历史专题",
      userPrompt: "做一个历史人物专题页",
      deterministicIssues: [],
      screenshots: bands,
    });

    expect(review.passed).toBe(false);
    expect(review.score).toBe(6.8);
    expect(review.topFixes).toEqual(["Separate colliding caption in section 2"]);
    expect(capturedPrompts[0]).toContain("桌面分段高清渲染图");

    const repairPrompt = buildVisualRepairPrompt({
      html: "<!DOCTYPE html><html><body><p>Test</p></body></html>",
      format: "webpage",
      blockingIssues: [],
      warningIssues: [
        {
          severity: "warning",
          code: "body-too-small-or-wide",
          message: "正文阅读尺失衡",
          viewport: "desktop",
        },
        {
          severity: "warning",
          code: "non-tabular-numerals",
          message: "表格数字未开启等宽数字",
          viewport: "desktop",
        },
      ],
      visualReview: review,
    });
    expect(repairPrompt).toContain("body-too-small-or-wide");
    expect(repairPrompt).toContain("non-tabular-numerals");
    expect(repairPrompt).toContain("1~6 处最小改动");
  });
});
