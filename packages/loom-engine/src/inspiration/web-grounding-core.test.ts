import type { WebAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { describe, expect, it } from "vitest";
import {
  applyWebFineFiltersWithSoftFallback,
  buildWebAntiRepeatPoolKey,
  buildWebDiversityStyleKey,
  buildWebReferenceCraftBrief,
  deriveWebAntiPatternRedLines,
  formatCompactWebSearchCandidate,
  isPersonalAssetAutoEmbeddable,
  normalizeWebFineFilters,
} from "./web-grounding-core.js";

function makeWebItem(id: string, overrides: Partial<WebInspirationItem> = {}): WebInspirationItem {
  const defaultTaxonomy: WebAssetTaxonomy = {
    taxonomyVersion: 1,
    kind: "web",
    surfaceScope: "desktop-full",
    tone: "light",
    colorHue: "neutral",
    domain: ["creative"],
    style: ["minimal", "editorial"],
    density: "airy",
    pageType: "homepage",
    heroMedium: "typography-led",
    layout: "centered",
    surfaceCraft: "flat-open",
    fontStyle: "serif",
    uiPatterns: ["oversized-type", "floating-nav"],
    aestheticScore: 8,
    visualSummary: "浅米白大留白编辑部官网，衬线大字开篇",
  };
  return {
    id,
    title: `Site ${id}`,
    description: "Minimal architectural showcase",
    thumbnailUrl: `/api/loom/inspiration/web/image/${id}.webp`,
    scope: "full-site",
    platform: "web",
    webScope: "full-site",
    tone: "light",
    carrier: "screenshot",
    category: "创意机构",
    styles: ["极简克制"],
    tags: ["minimal"],
    sourceId: "siteinspire",
    sourceName: "Siteinspire",
    fetchedAt: 1_700_000_000_000,
    taxonomy: defaultTaxonomy,
    ...overrides,
  };
}

describe("web-grounding-core", () => {
  it("normalizes bilingual aliases and clamps minScore cleanly", () => {
    const normalized = normalizeWebFineFilters({
      pageType: "官网首页",
      heroMedium: "3d",
      surfaceCraft: "毛玻璃",
      layout: "Bento网格",
      fontStyle: "衬线",
      density: "大留白",
      minScore: 12,
    });
    expect(normalized).toEqual({
      pageType: "homepage",
      heroMedium: "3d-abstract",
      surfaceCraft: "frosted-glass",
      layout: "bento",
      fontStyle: "serif",
      density: "airy",
      minScore: 9,
    });
  });

  it("relaxes least-structural fine filters automatically instead of returning empty", () => {
    const items = [
      makeWebItem("a"),
      makeWebItem("b"),
      makeWebItem("c"),
      makeWebItem("d", {
        taxonomy: {
          taxonomyVersion: 1,
          kind: "web",
          surfaceScope: "desktop-full",
          tone: "dark",
          colorHue: "blue",
          domain: ["ai"],
          style: ["minimal"],
          density: "compact",
          pageType: "pricing",
          heroMedium: "product-ui",
          layout: "bento",
          surfaceCraft: "frosted-glass",
          fontStyle: "mono",
          aestheticScore: 9,
        },
      }),
    ];

    // Strict combo (homepage + 3d-abstract + mono) matches 0 -> relaxes least-structural facets first
    const result = applyWebFineFiltersWithSoftFallback(
      items,
      { pageType: "homepage", heroMedium: "3d-abstract", fontStyle: "mono" },
      { minDesired: 3 },
    );

    expect(result.strictCount).toBe(0);
    expect(result.items.map((it) => it.id)).toEqual(["a", "b", "c"]);
    expect(result.relaxedFilters).toContain("fontStyle");
    expect(result.relaxedFilters).toContain("heroMedium");
    expect(result.relaxedFilters).not.toContain("pageType");
    expect(result.note).toContain("自动放宽");
  });

  it("builds structural diversity keys and track-isolated anti-repeat pool keys", () => {
    const item = makeWebItem("editorial-1");
    expect(buildWebDiversityStyleKey(item)).toBe("light:centered:flat-open");
    expect(buildWebAntiRepeatPoolKey("web", { webScope: "full-site" })).toBe(
      "web-insp:web:full-site",
    );
    expect(buildWebAntiRepeatPoolKey("web", { platform: "mobile" })).toBe("web-insp:web:mobile");
    expect(buildWebAntiRepeatPoolKey("web", { webScope: "section" })).toBe("web-insp:web:section");
  });

  it("formats compact search candidates and rich 13-dim craft brief with anti-pattern red lines", () => {
    const item = makeWebItem("arch-1");
    const compact = formatCompactWebSearchCandidate(item);
    expect(compact.itemRef).toBe("inspiration:web:arch-1");
    expect(compact.aestheticScore).toBe(8);
    expect(compact.craft?.surfaceCraft).toBe("flat-open");
    expect(compact.craft?.fontStyle).toBe("serif");

    const redLines = deriveWebAntiPatternRedLines(item.taxonomy as never);
    expect(redLines.length).toBeGreaterThanOrEqual(2);
    expect(redLines.join(" ")).toContain("1px");

    const briefWithoutDs = buildWebReferenceCraftBrief(item, {
      index: 1,
      hasBoundDesignSystem: false,
    });
    expect(briefWithoutDs).toContain("主整站参考");
    expect(briefWithoutDs).toContain("13 维工艺解剖");
    expect(briefWithoutDs).toContain("反面红线");

    const briefWithDs = buildWebReferenceCraftBrief(item, {
      index: 1,
      hasBoundDesignSystem: true,
    });
    expect(briefWithDs).toContain("配色与字体严格听已绑定设计规范");
  });

  it("blocks style-reference-only and not-for-embed personal assets from silent auto-embedding", () => {
    expect(isPersonalAssetAutoEmbeddable({})).toBe(true);
    expect(
      isPersonalAssetAutoEmbeddable({
        taxonomy: {
          taxonomyVersion: 1,
          kind: "personal",
          assetRole: "brand-logo",
          slotFit: "nav-logo",
          cleanliness: "clean-no-text",
        },
      }),
    ).toBe(true);
    expect(
      isPersonalAssetAutoEmbeddable({
        taxonomy: {
          taxonomyVersion: 1,
          kind: "personal",
          assetRole: "style-reference-only",
          slotFit: "not-for-embed",
          cleanliness: "clean-no-text",
        },
      }),
    ).toBe(false);
    expect(
      isPersonalAssetAutoEmbeddable({
        taxonomy: {
          taxonomyVersion: 1,
          kind: "personal",
          assetRole: "scene-atmosphere",
          slotFit: "not-for-embed",
          cleanliness: "heavy-text-or-watermark",
        },
      }),
    ).toBe(false);
  });

  it("supports appStyle/viewType fine filters, compact candidate craft fields, and App craft brief", () => {
    const appItem = makeWebItem("app-glass-1", {
      scope: "module",
      webScope: "b-end",
      taxonomy: {
        taxonomyVersion: 1,
        kind: "web",
        surfaceScope: "section-module",
        tone: "light",
        colorHue: "blue",
        domain: ["saas"],
        style: ["glass-3d"],
        density: "comfortable",
        pageType: "workspace",
        heroMedium: "data-viz",
        layout: "bento",
        surfaceCraft: "frosted-glass",
        fontStyle: "sans",
        appStyle: "liquid-glass",
        viewType: "dashboard-overview",
        components: ["侧边栏导航", "指标卡/KPI", "右侧详情/AI 抽屉"],
        aestheticScore: 9,
        visualSummary: "半透明液态玻璃工作台配柔和顶边折射高光",
      },
    });

    const normalized = normalizeWebFineFilters({
      appStyle: "液态玻璃",
      viewType: "仪表盘总览",
    });
    expect(normalized).toEqual({
      appStyle: "liquid-glass",
      viewType: "dashboard-overview",
    });

    const compact = formatCompactWebSearchCandidate(appItem);
    expect(compact.craft?.appStyle).toBe("liquid-glass");
    expect(compact.craft?.viewType).toBe("dashboard-overview");
    expect(compact.craft?.components).toEqual(["侧边栏导航", "指标卡/KPI", "右侧详情/AI 抽屉"]);
    expect(buildWebDiversityStyleKey(appItem)).toBe("light:liquid-glass:dashboard-overview");

    const brief = buildWebReferenceCraftBrief(appItem, {
      index: 1,
      hasBoundDesignSystem: false,
    });
    expect(brief).toContain("应用界面全屏参考");
    expect(brief).toContain("应用风格=液态玻璃");
    expect(brief).toContain("页面形态=仪表盘总览");
    expect(brief).toContain("右侧详情/AI 抽屉");
    expect(brief).toContain("液态玻璃仅用于核心浮层");
  });
});
