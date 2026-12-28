import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { describe, expect, it } from "vitest";
import {
  buildDefaultVibeDirections,
  recallDiverseDesignSystemCandidates,
  selectDesignSystemByVibe,
} from "./design-system-vibe-selector.js";

const STUB_MODEL: AgentRunModel = {
  provider: "openai",
  id: "gpt-5",
  api: "openai-responses",
  baseUrl: "https://example.invalid/v1",
  apiKey: "test-key",
} as unknown as AgentRunModel;

function makeDarkTheme(background: string, primary: string) {
  return {
    isDark: true,
    background,
    surface: "#141519",
    ink: "#F2F3F5",
    mutedInk: "#8E94A0",
    primary,
    onPrimary: "#0A0A0C",
    border: "#2A2C34",
    dots: [background, primary],
  };
}

function makeSummary(
  id: string,
  overrides: Partial<DesignSystemAssetSummary> = {},
): DesignSystemAssetSummary {
  return {
    id,
    name: id,
    description: `${id} design system`,
    source: "official",
    modality: "web",
    density: "comfortable",
    confidence: 0.95,
    tags: ["极简", "现代"],
    isPreset: true,
    currentVersionId: "v1",
    versionCount: 1,
    previewSwatches: [],
    displayFont: "Inter",
    bodyFont: "Inter",
    materialArchetype: "flat",
    schemaVersion: "6.0",
    depth: "full",
    granularity: "site",
    coverImageUrl: `/api/loom/design-systems/media/${id}.webp`,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as DesignSystemAssetSummary;
}

const CATALOG_FIXTURE: readonly DesignSystemAssetSummary[] = [
  makeSummary("ds-swiss-1", {
    name: "Swiss Yellow Grid A",
    tags: ["瑞士网格", "黄底", "工业设计"],
    aestheticSummary: "明黄块面与瑞士十字准线",
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "light",
      colorHue: "yellow",
      domain: ["consumer"],
      style: ["precision", "swiss-grid"],
      density: "compact",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "photography",
      layout: "bento",
      surfaceCraft: "hairline-grid",
      fontStyle: "sans",
    },
  }),
  makeSummary("ds-swiss-2", {
    name: "Swiss Crosshair Grid B",
    tags: ["瑞士网格", "包豪斯", "工业设计"],
    aestheticSummary: "瑞士十字准线精密网格",
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "light",
      colorHue: "neutral",
      domain: ["consumer"],
      style: ["precision"],
      density: "compact",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "photography",
      layout: "split",
      surfaceCraft: "flat-open",
      fontStyle: "sans",
    },
  }),
  makeSummary("ds-medical-noise", {
    name: "Nordic Health Scan",
    tags: ["北欧极简", "健康扫描", "医疗体检"],
    aestheticSummary: "体检诊所浅色影棚风格",
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "light",
      colorHue: "neutral",
      domain: ["health"],
      style: ["minimal"],
      density: "airy",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "photography",
      layout: "centered",
      surfaceCraft: "flat-open",
      fontStyle: "serif",
    },
  }),
  makeSummary("ds-visual-only", {
    name: "Legacy Visual Speaker",
    depth: "visual",
    schemaVersion: "4.0",
    tags: ["暗黑极简", "音箱", "硬件"],
    aestheticSummary: "暗黑硬件视觉参考",
    previewTheme: makeDarkTheme("#0A0A0C", "#E8A849"),
  }),
  makeSummary("ds-obsidian-hardware", {
    name: "Obsidian Monolith",
    tags: ["暗黑硬件旗舰", "黑曜石", "雕塑光影"],
    aestheticSummary: "纯黑暗房整铝硬件舞台与朱红点缀",
    previewTheme: makeDarkTheme("#0A0A0C", "#E84A27"),
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "dark",
      colorHue: "neutral",
      domain: ["consumer"],
      style: ["minimal", "precision"],
      density: "airy",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "3d-abstract",
      layout: "fullbleed",
      surfaceCraft: "flat-open",
      fontStyle: "sans",
    },
  }),
  makeSummary("ds-obsidian-cinema", {
    name: "Obsidian Screening",
    tags: ["暗黑极简", "电影感", "黑曜石"],
    aestheticSummary: "深邃暗场影院叙事",
    previewTheme: makeDarkTheme("#0B0C0E", "#F2F3F5"),
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "dark",
      colorHue: "neutral",
      domain: ["creative"],
      style: ["editorial"],
      density: "airy",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "photography",
      layout: "single-col",
      surfaceCraft: "frosted-glass",
      fontStyle: "sans",
    },
  }),
  makeSummary("ds-gallery-monograph", {
    name: "Aperture Monograph",
    tags: ["暖纸白", "美术馆图录", "高奢克制"],
    aestheticSummary: "高留白美术馆建筑画册",
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "light",
      colorHue: "orange",
      domain: ["media"],
      style: ["editorial", "minimal"],
      density: "airy",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "photography",
      layout: "single-col",
      surfaceCraft: "paper-grain",
      fontStyle: "serif",
    },
  }),
  makeSummary("ds-showroom-kinetic", {
    name: "Cyclorama Aperture",
    tags: ["极简影棚", "建筑感", "展陈"],
    aestheticSummary: "冷感影棚白极简非对称展陈",
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "light",
      colorHue: "blue",
      domain: ["creative"],
      style: ["minimal", "glass-3d"],
      density: "comfortable",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "3d-abstract",
      layout: "split",
      surfaceCraft: "soft-shadow",
      fontStyle: "sans",
    },
  }),
  makeSummary("ds-linen-editorial", {
    name: "Warm Linen Editorial",
    tags: ["暖纸白", "陶土", "杂志社论"],
    aestheticSummary: "温润纸张质感与慢生活排版",
    taxonomy: {
      taxonomyVersion: 1,
      kind: "design-system",
      tone: "light",
      colorHue: "orange",
      domain: ["consumer"],
      style: ["editorial", "organic"],
      density: "airy",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "photography",
      layout: "bento",
      surfaceCraft: "soft-shadow",
      fontStyle: "serif",
    },
  }),
];

describe("design-system-vibe-selector", () => {
  it("prioritizes full-depth specs, caps Swiss/yellow-block to <= 1, and filters off-domain medical noise", () => {
    const prompt = "声匣 SONICBOX 桌面蓝牙监听音箱 CNC 整铝旗舰官网";
    const spark = buildDefaultVibeDirections("声匣 SONICBOX", prompt);
    const candidates = recallDiverseDesignSystemCandidates({
      allAssets: CATALOG_FIXTURE,
      spark,
      promptText: prompt,
      limit: 6,
    });

    expect(candidates).toHaveLength(6);
    expect(candidates.every((c) => c.item.depth === "full")).toBe(true);
    expect(candidates.some((c) => c.item.id === "ds-visual-only")).toBe(false);
    expect(candidates.some((c) => c.item.id === "ds-medical-noise")).toBe(false);
    const swissMatches = candidates.filter((c) => c.item.id.startsWith("ds-swiss-"));
    expect(swissMatches.length).toBeLessThanOrEqual(1);
    expect(candidates.some((c) => c.item.id === "ds-obsidian-hardware")).toBe(true);
  });

  it("enforces light-only polarity for hospitality/cafe domains and supports skipVisualJudge for style pickers", async () => {
    const res = await selectDesignSystemByVibe({
      title: "MIST ROAST 精品手冲咖啡",
      prompt: "独立精品手冲咖啡烘焙品牌官网，自然温暖慢生活空间",
      allAssets: CATALOG_FIXTURE,
      skipVisualJudge: true,
      limit: 4,
    });

    expect(res.usedVisualJudge).toBe(false);
    expect(res.spark.directions.every((d) => d.toneHint === "light")).toBe(true);
    expect(res.candidates.length).toBeGreaterThanOrEqual(2);
    expect(res.candidates.every((c) => c.item.taxonomy?.tone !== "dark")).toBe(true);
  });

  it("executes Vibe Spark + Multi-Lane Recall + Judge end-to-end when LLM runtime is provided", async () => {
    const seenRoles: string[] = [];
    const runtime = {
      async *run(req: { readonly runId: string }) {
        seenRoles.push(req.runId);
        if (req.runId.includes("spark")) {
          yield {
            type: "done",
            text: JSON.stringify({
              productEssence: "CNC 航空铝桌面监听音箱",
              domainAnchorQuery: "硬件 旗舰 声学 hardware",
              directions: [
                {
                  label: "暗黑雕塑硬件舞台",
                  feelingQuery: "暗黑硬件旗舰 黑曜石 雕塑光影 obsidian dark",
                  toneHint: "dark",
                  layoutMood: "暗场聚焦",
                },
                {
                  label: "冷感影棚展陈",
                  feelingQuery: "极简影棚 建筑感 展陈 gallery",
                  toneHint: "light",
                  layoutMood: "影棚大留白",
                },
                {
                  label: "美术馆图录画册",
                  feelingQuery: "暖纸白 美术馆图录 高奢克制 editorial",
                  toneHint: "light",
                  layoutMood: "画册分栏",
                },
              ],
            }),
          };
          return;
        }
        yield {
          type: "done",
          text: JSON.stringify({
            selectedIndex: 1,
            selectedReason: "1 号暗黑整铝硬件旗舰与声匣音箱气质高度一致",
            ranked: [
              { index: 1, score: 97, pros: "纯黑暗场整铝工业精工", cons: "" },
              { index: 2, score: 85, pros: "影院级叙事", cons: "偏影展" },
            ],
          }),
        };
      },
    } as unknown as AgentRuntime;

    const result = await selectDesignSystemByVibe({
      title: "声匣 SONICBOX",
      prompt: "CNC 整铝蓝牙监听音箱旗舰官网",
      allAssets: CATALOG_FIXTURE,
      runtime,
      runModel: STUB_MODEL,
      enableLlmInTests: true,
      limit: 4,
    });

    expect(seenRoles.some((r) => r.includes("spark"))).toBe(true);
    expect(seenRoles.some((r) => r.includes("judge"))).toBe(true);
    expect(result.usedVisualJudge).toBe(true);
    expect(result.selected?.item.id).toBe("ds-obsidian-hardware");
    expect(result.selectedReason).toContain("声匣音箱");
  });
});
