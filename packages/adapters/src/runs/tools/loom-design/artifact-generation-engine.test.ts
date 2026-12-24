import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildLoomArtifactPrompt,
  extractGeneratedArtifactHtml,
  isTransientHtmlGenerationError,
  runStreamingHtmlArtifactGeneration,
  selectAutoDesignSystemForArtifact,
} from "./artifact-generation-engine.js";

function makeV4Summary(
  overrides: Partial<DesignSystemAssetSummary> & { id: string; name: string },
): DesignSystemAssetSummary {
  return {
    description: overrides.description ?? overrides.name,
    descriptionEn: overrides.descriptionEn ?? overrides.name,
    source: "https://example.com",
    liveUrl: "https://example.com",
    schemaVersion: "4.0",
    modality: "preset",
    density: "comfortable",
    confidence: 0.94,
    tags: overrides.tags ?? ["编辑", "排版"],
    tagsEn: overrides.tagsEn ?? ["Editorial", "Typography"],
    facets: overrides.facets ?? { domain: ["设计"], style: ["编辑排版"] },
    isPreset: true,
    currentVersionId: "v1",
    versionCount: 1,
    coverImageUrl: "/api/loom/design-systems/media/cover.webp",
    previewSwatches: [],
    previewTheme: overrides.previewTheme ?? {
      isDark: false,
      background: "#FBF9F5",
      surface: "#FFFFFF",
      ink: "#141518",
      mutedInk: "#666A73",
      primary: "#141518",
      onPrimary: "#FFFFFF",
      border: "#E6E4DF",
      dots: ["#141518"],
    },
    displayFont: "Instrument Serif",
    bodyFont: "Inter",
    materialArchetype: "warm-paper",
    auditScore: 100,
    auditPassed: true,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const STUB_MODEL = {
  id: "test-model",
  provider: "test",
} as unknown as AgentRunModel;

describe("selectAutoDesignSystemForArtifact", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function setupSpaceIndex(spaceId: string, summaries: DesignSystemAssetSummary[]) {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "odb-select-ds-"));
    tempDirs.push(tmpRoot);
    const dir = path.join(tmpRoot, "loom-engine", "design-systems", spaceId);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "index.json"),
      JSON.stringify({ schemaVersion: 2, seededPresets: [], summaries }),
      "utf8",
    );
    return tmpRoot;
  }

  it("picks the exact valid ID chosen semantically by the LLM", async () => {
    const dataDir = await setupSpaceIndex("space-a", [
      makeV4Summary({
        id: "ref-neon-arcade",
        name: "Neon Arcade",
        previewTheme: {
          isDark: true,
          background: "#0A0C0E",
          surface: "#12151B",
          ink: "#FFFFFF",
          mutedInk: "#8F96A3",
          primary: "#38BDF8",
          onPrimary: "#0A0C0E",
          border: "#222732",
          dots: ["#38BDF8"],
        },
      }),
      makeV4Summary({
        id: "ref-editorial-museum",
        name: "Archival Monograph",
        tags: ["工艺美术", "博物馆", "编年史"],
        tagsEn: ["Arts and Crafts", "Museum", "Chronicle"],
      }),
    ]);

    const mockRuntime = {
      async *run() {
        yield { type: "text", text: "[ref-editorial-museum]" };
        yield { type: "done", text: "[ref-editorial-museum]" };
      },
    } as unknown as AgentRuntime;

    const picked = await selectAutoDesignSystemForArtifact({
      dataDir,
      spaceId: "space-a",
      prompt: "生成一个讲工艺美术史与现代设计的网页",
      track: "c-side-showcase",
      format: "webpage",
      runtime: mockRuntime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
    });

    expect(picked?.id).toBe("ref-editorial-museum");
  });

  it("falls back to shortlist top candidate when LLM throws or outputs an unknown ID", async () => {
    const dataDir = await setupSpaceIndex("space-b", [
      makeV4Summary({ id: "ref-daylight-journal", name: "Daylight Journal" }),
      makeV4Summary({
        id: "ref-dark-console",
        name: "Dark Console",
        previewTheme: {
          isDark: true,
          background: "#0B0D10",
          surface: "#14181F",
          ink: "#F4F4F6",
          mutedInk: "#8A92A0",
          primary: "#60A5FA",
          onPrimary: "#0B0D10",
          border: "#202632",
          dots: ["#60A5FA"],
        },
      }),
    ]);

    const badOutputRuntime = {
      async *run() {
        yield { type: "text", text: "nonexistent-ds-id" };
      },
    } as unknown as AgentRuntime;

    const pickedOnInvalid = await selectAutoDesignSystemForArtifact({
      dataDir,
      spaceId: "space-b",
      prompt: "做一个极简设计史网页",
      track: "c-side-showcase",
      format: "webpage",
      runtime: badOutputRuntime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
    });
    expect(pickedOnInvalid?.id).toBe("ref-daylight-journal");

    const throwingRuntime = {
      async *run() {
        if (Date.now() < 0) yield { type: "text", text: "" };
        throw new Error("network hiccup");
      },
    } as unknown as AgentRuntime;

    const pickedOnError = await selectAutoDesignSystemForArtifact({
      dataDir,
      spaceId: "space-b",
      prompt: "做一个极简设计史网页",
      track: "c-side-showcase",
      format: "webpage",
      runtime: throwingRuntime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
    });
    expect(pickedOnError?.id).toBe("ref-daylight-journal");
  });

  it("returns undefined cleanly when no v4 design systems exist", async () => {
    const emptyRoot = await mkdtemp(path.join(os.tmpdir(), "odb-select-empty-"));
    tempDirs.push(emptyRoot);

    const picked = await selectAutoDesignSystemForArtifact({
      dataDir: emptyRoot,
      spaceId: "space-empty",
      prompt: "生成一个网页",
      track: "c-side-showcase",
      format: "webpage",
    });
    expect(picked).toBeUndefined();
  });
});

describe("buildLoomArtifactPrompt unified linear App UI orchestration", () => {
  it("routes desktop and mobile App UIs cleanly through unified L3 without legacy 3-way splits or presets.css", () => {
    const auroraPrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "Neka 健康洞察工作台",
      prompt: "B端C化弥散柔光（soft-aurora）健康仪表盘",
      designSystem: { name: "Neka Soft Aurora", markdown: "# Neka Soft Aurora\n" },
      designSystemHasCoverImage: true,
      designSystemReferenceLabels: ["Neka Health Dashboard"],
      mediaCapabilities: { hasImage: true, hasVideo: false, hasNativeTransparent: false },
      preResolvedRef: {
        track: "b-side-dashboard",
        level: "L0-explicit",
        inspirationRefs: [],
        promptBlock: "[ref]",
        retrievalMs: 1,
      },
    });
    expect(auroraPrompt).toContain("应用统一工艺底线");
    expect(auroraPrompt).toContain("应用界面视觉与工艺落地锚点");
    expect(auroraPrompt).toContain("L3 应用组件按需装配包");
    expect(auroraPrompt).toContain("[应用光学材质]");
    expect(auroraPrompt).toContain("协同工艺 · 矢量微图表与精细图标");
    expect(auroraPrompt).not.toContain("data-preset=");

    const mobilePrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "CalmWave 移动端音频播放器",
      prompt: "液态玻璃移动端竖屏播放页",
      designSystem: { name: "CalmWave Glass", markdown: "# CalmWave\n" },
      designSystemReferenceLabels: ["CalmWave Reference"],
      mediaCapabilities: { hasImage: true, hasVideo: false, hasNativeTransparent: false },
      preResolvedRef: {
        track: "c-side-showcase",
        level: "L0-explicit",
        inspirationRefs: [],
        promptBlock: "[ref]",
        retrievalMs: 1,
      },
    });
    expect(mobilePrompt).toContain("390×844");
    expect(mobilePrompt).toContain("按需实图");
    expect(mobilePrompt).toContain("<template>");
    expect(mobilePrompt).not.toContain("DataTable");

    const consolePrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "FluxGate 财务风控对账后台",
      prompt: "精密数据表格、批量审批流与右侧详情抽屉控制台",
      mediaCapabilities: { hasImage: true, hasVideo: false, hasNativeTransparent: false },
    });
    expect(consolePrompt).toContain("零冗余生图");
    expect(consolePrompt).toContain("DataTable");
    expect(consolePrompt).toContain("SlideOverDrawer");
  });
});

describe("runStreamingHtmlArtifactGeneration fault recovery", () => {
  it("recovers via text-only fallback when the vision pass throws an error", async () => {
    let calls = 0;
    const seenImageCounts: number[] = [];
    const runtime: AgentRuntime = {
      async *run(req) {
        calls += 1;
        seenImageCounts.push(req.currentTurnImages?.length ?? 0);
        if (calls === 1) {
          throw new Error("Image payload rejected by provider");
        }
        yield {
          type: "text",
          text: "<!DOCTYPE html><html><head><title>Golden Hour</title></head><body><main><h1>GOLDEN HOUR</h1></main></body></html>",
        };
      },
      async cancel() {},
    };

    const result = await runStreamingHtmlArtifactGeneration({
      runtime,
      runModel: STUB_MODEL,
      botId: "bot-1",
      spaceId: "space-1",
      userId: "user-1",
      format: "webpage",
      title: "GOLDEN HOUR · 品牌官网",
      prompt: "做一个品牌官网",
      builtPrompt: "做一个品牌官网",
      referenceTurnImages: [
        {
          name: "ref.png",
          mimeType: "image/png",
          data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]),
        },
      ],
      allowVisionInput: true,
    });

    expect(calls).toBe(2);
    expect(seenImageCounts).toEqual([1, 0]);
    expect(result.rawExtractedHtml).toContain("GOLDEN HOUR");
  });

  it("keeps streaming image-slot protocol active alongside pre-generated images and avoids duplicate app craft injection", () => {
    const webPrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "山野器物官网",
      prompt: "做一个陶艺器物品牌官网",
      mediaCapabilities: { hasImage: true },
      generatedImages: [
        {
          slot: "hero-1",
          prompt: "ceramic bowl hero",
          url: "/api/loom/files/agent/a/hero.png",
          path: "hero.png",
        },
      ],
    });
    expect(webPrompt).toContain("/api/loom/files/agent/a/hero.png");
    expect(webPrompt).toContain("data-loom-image-prompt");

    const appPrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "团队任务看板",
      prompt: "做一个 SaaS 工作台与数据看板",
    });
    expect(appPrompt).not.toContain(
      "自动按需挂载自 skills/dp-app-design/references/app-craft-core.md",
    );
  });

  it("enforces L3 Route A single-authority lock (36K budget, no fallback tokens, no forced motion-recipes, no source screenshot labels)", () => {
    const tailMarker = "ACT_9_FINAL_MOTION_KERNEL_SURVIVED_BEYOND_14K";
    const paddedLongV6Md = [
      "---",
      'schema: "loom.design-system/v6"',
      'depth: "full-site"',
      'granularity: "site"',
      'name: "Atelier Full v6"',
      'polarity: "light"',
      "---",
      "## 1. World Kernel",
      "A".repeat(16_500),
      "## 9. Full-Site Modular Acts",
      `### Act 9 · ${tailMarker}`,
    ].join("\n");

    const routeAPrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "工业设计耳机官网",
      prompt: "做一个极简工业风耳机官网",
      mediaCapabilities: { hasImage: true, hasVideo: false },
      designSystem: {
        name: "Atelier Full v6",
        markdown: paddedLongV6Md,
        schemaVersion: "6.0",
        depth: "full",
        granularity: "site",
      },
      designSystemHasCoverImage: true,
      designSystemReferenceLabels: ["ds-ref.png：原站整站参考图"],
    });

    expect(routeAPrompt).toContain(tailMarker);
    expect(routeAPrompt).toContain("路线 A 唯一权威");
    expect(routeAPrompt).toContain("协同工艺 · 动效导演");
    expect(routeAPrompt).toContain("协同工艺 · 精细矢量图标、出版级图表与技术图解");
    expect(routeAPrompt).not.toContain("真实整站视觉参考图");
    expect(routeAPrompt).not.toContain("按需特技机制");
    expect(routeAPrompt).not.toContain("破格多幕骨架与五维调性");

    const routeBPrompt = buildLoomArtifactPrompt({
      format: "webpage",
      title: "精品咖啡馆官网",
      prompt: "根据我上传的参考图做一个浅暖色精品咖啡馆官网",
      mediaCapabilities: { hasImage: true, hasVideo: false },
      hasUserReferenceImages: true,
    });
    expect(routeBPrompt).toContain("协同工艺 · 破格多幕骨架与五维调性");
    expect(routeBPrompt).toContain("协同工艺 · 动效导演");
    expect(routeBPrompt).not.toContain("按需特技机制");
  });
});

describe("extractGeneratedArtifactHtml truncated tail recovery", () => {
  it("leaves already-closed valid HTML documents untouched", () => {
    const complete =
      "<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><main>OK</main><script>console.log(1)</script></body></html>";
    expect(extractGeneratedArtifactHtml(complete)).toBe(complete);
  });

  it("closes open <script> and <body> tags when stream truncates mid-script inside an unclosed markdown fence", () => {
    const truncated = [
      "```html",
      "<!DOCTYPE html>",
      '<html lang="zh-CN">',
      "<head><title>Demo</title></head>",
      "<body>",
      "<main><h1>Hello</h1></main>",
      "<script>",
      "const items = [1, 2, 3",
      "``",
    ].join("\n");
    const recovered = extractGeneratedArtifactHtml(truncated);
    expect(recovered).not.toBeNull();
    expect(recovered).toContain("<main><h1>Hello</h1></main>");
    expect(recovered).not.toContain("``");
    expect(recovered?.endsWith("</script>\n</body>\n</html>")).toBe(true);
  });

  it("closes open <style> and <head> when stream truncates mid-stylesheet", () => {
    const truncated = "<!DOCTYPE html><html><head><style>.hero { color: #111;";
    const recovered = extractGeneratedArtifactHtml(truncated);
    expect(recovered).toBe(
      "<!DOCTYPE html><html><head><style>.hero { color: #111;\n</style>\n</head>\n<body>\n</body>\n</html>",
    );
  });

  it("does not emit duplicate </script> when earlier scripts were already closed", () => {
    const truncated =
      '<!DOCTYPE html><html><head><script src="a.js"></script></head><body><section>Hero</section>';
    const recovered = extractGeneratedArtifactHtml(truncated);
    expect(recovered).toBe(
      '<!DOCTYPE html><html><head><script src="a.js"></script></head><body><section>Hero</section>\n</body>\n</html>',
    );
  });

  it("classifies HTTP 429 and rate-limit bursts as transient retryable stream errors without misclassifying auth failures", () => {
    expect(isTransientHtmlGenerationError(new Error("HTTP 429 Too Many Requests"))).toBe(true);
    expect(isTransientHtmlGenerationError(new Error("rate_limit_exceeded"))).toBe(true);
    expect(isTransientHtmlGenerationError(new Error("RESOURCE_EXHAUSTED: try again"))).toBe(true);
    expect(isTransientHtmlGenerationError(new Error("fetch failed: ECONNRESET"))).toBe(true);
    expect(isTransientHtmlGenerationError(new Error("HTTP 401 API_KEY_INVALID"))).toBe(false);
    expect(isTransientHtmlGenerationError(new Error("Model not found"))).toBe(false);
  });
});
