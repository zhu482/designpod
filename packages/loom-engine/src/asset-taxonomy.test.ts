import {
  buildTaxonomyPromptSpec,
  computeAestheticScoreBoost,
  computeOrientationFromDimensions,
  countMatchedTaxonomyAxes,
  normalizeAestheticScore,
  normalizeBrandAssetTaxonomy,
  normalizePersonalAssetTaxonomy,
  normalizeWebAssetTaxonomy,
  projectDesignSystemToWebTaxonomy,
  taxonomyToSearchTerms,
  UNIFIED_ASSET_TAXONOMY_VERSION,
  validateBrandAssetTaxonomy,
  validateWebAssetTaxonomy,
} from "@designpod/canvas-contracts/asset-taxonomy";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { describe, expect, it } from "vitest";
import { parseAnalysisMetadataJson } from "./personal-asset-analysis.js";
import { searchPersonalAssetsWithGraph } from "./personal-asset-recall.js";

describe("Unified Asset Taxonomy v1", () => {
  it("normalizes and validates fine-grained Web Inspiration taxonomy from bilingual inputs", () => {
    const normalized = normalizeWebAssetTaxonomy({
      tone: "浅色",
      colorHue: "中性灰黑",
      domain: ["SaaS", "AI"],
      style: ["极简克制", "编辑杂志"],
      density: "高留白",
      surfaceScope: "桌面整站",
      pageType: "定价转化",
      heroMedium: "纯排版大字",
      layout: "居中聚焦",
      surfaceCraft: "极细线网格",
      fontStyle: "衬线编辑体",
      uiPatterns: ["巨型标题", "对比价目表"],
      mood: ["克制", "高级"],
      visualSummary: "浅色暖纸底配极细1px网格线，居中超大衬线标题搭配三栏对比价目表。",
    });

    expect(normalized).not.toBeNull();
    expect(normalized?.taxonomyVersion).toBe(UNIFIED_ASSET_TAXONOMY_VERSION);
    expect(normalized?.tone).toBe("light");
    expect(normalized?.density).toBe("airy");
    expect(normalized?.pageType).toBe("pricing");
    expect(normalized?.heroMedium).toBe("typography-led");
    expect(normalized?.surfaceCraft).toBe("hairline-grid");
    expect(normalized?.fontStyle).toBe("serif");
    expect(normalized?.uiPatterns).toEqual(["oversized-type", "pricing-table"]);

    const check = validateWebAssetTaxonomy(normalized);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
  });

  it("rejects non-standard enum values during CDN validation gate", () => {
    const check = validateWebAssetTaxonomy({
      taxonomyVersion: 1,
      kind: "web",
      tone: "neon-rainbow",
      colorHue: "neutral",
      domain: ["unknown-industry"],
      style: ["minimal"],
      density: "airy",
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "typography-led",
      layout: "centered",
      surfaceCraft: "hairline-grid",
      fontStyle: "sans",
    });
    expect(check.ok).toBe(false);
    expect(check.errors).toContain("invalid tone");
    expect(check.errors).toContain("invalid domain[]");
  });

  it("normalizes and validates Brand VI taxonomy", () => {
    const brand = normalizeBrandAssetTaxonomy({
      tone: "dark",
      colorHue: "orange",
      domain: ["consumer"],
      style: ["organic", "editorial"],
      density: "airy",
      carrier: "产品包装",
      visualCraft: "纯字标排版",
      campaignRole: "新品发布",
      brandTier: "轻奢高端",
      brandTexture: "哑光纸感",
      visualSummary: "深炭黑哑光棉纸礼盒配古铜烫印纯字标，整体呈现轻奢克制气质。",
    });

    expect(brand).not.toBeNull();
    expect(brand?.carrier).toBe("packaging");
    expect(brand?.visualCraft).toBe("wordmark-only");
    expect(brand?.brandTier).toBe("luxury-editorial");
    expect(validateBrandAssetTaxonomy(brand).ok).toBe(true);
  });

  it("deterministically projects existing DesignSystemAssetSummary into WebAssetTaxonomy (zero LLM)", () => {
    const ds: DesignSystemAssetSummary = {
      id: "ds-linear",
      name: "Linear Precision",
      description: "暗黑精密工程工作台与极细线界面系统",
      source: "preset",
      modality: "web",
      density: "compact",
      confidence: 0.98,
      tags: ["SaaS", "极细线", "工作台", "终端"],
      facets: {
        domain: ["开发者工具", "SaaS"],
        style: ["精密工程", "暗黑"],
        layout: ["工作台"],
        mood: ["冷静", "精密"],
        pageType: ["仪表盘"],
      },
      motionTier: 2,
      isPreset: true,
      currentVersionId: "v1",
      versionCount: 1,
      previewSwatches: [{ key: "primary", label: "Primary", value: "#5E6AD2" }],
      previewTheme: {
        isDark: true,
        background: "#0B0C0E",
        surface: "#121316",
        ink: "#F7F8F8",
        mutedInk: "#8A8F98",
        primary: "#5E6AD2",
        onPrimary: "#FFFFFF",
        border: "#22242A",
        dots: ["#0B0C0E", "#5E6AD2"],
      },
      displayFont: "Inter",
      bodyFont: "Inter",
      materialArchetype: "精密工业极细线",
      auditScore: 98,
      auditPassed: true,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };

    const projected = projectDesignSystemToWebTaxonomy(ds);
    expect(validateWebAssetTaxonomy(projected).ok).toBe(true);
    expect(projected.tone).toBe("dark");
    expect(projected.density).toBe("compact");
    expect(projected.surfaceCraft).toBe("hairline-grid");
    expect(projected.layout).toBe("workspace");
    expect(projected.pageType).toBe("workspace");

    const axisHits = countMatchedTaxonomyAxes("深色 精密工程 极细线 工作台 紧凑", projected);
    expect(axisHits).toBeGreaterThanOrEqual(4);
  });

  it("parses personal asset analysis taxonomy with pixel-derived orientation and boosts recall", async () => {
    expect(computeOrientationFromDimensions(1920, 1080)).toBe("landscape");
    expect(computeOrientationFromDimensions(1080, 1920)).toBe("portrait");
    expect(computeOrientationFromDimensions(1024, 1024)).toBe("square");

    const parsed = parseAnalysisMetadataJson(
      JSON.stringify({
        description: "磨砂黑陶瓷手冲咖啡壶侧面棚拍实拍图，背景纯净无字。",
        style: "极简棚拍静物",
        usage: "适合放在品牌官网 Hero 主视觉或产品特性区。",
        aiTags: ["手冲咖啡壶", "陶瓷", "棚拍"],
        ocrText: "",
        taxonomy: {
          assetRole: "真实产品图",
          slotFit: "Hero主视觉",
          composition: "带文字留白",
          cleanliness: "纯净无字(可直用)",
          subjectEntity: "磨砂黑陶瓷手冲壶",
          tone: "dark",
          colorHue: "neutral",
          domain: ["consumer"],
          style: ["minimal", "organic"],
          density: "airy",
        },
      }),
      "zh-CN",
      { width: 1600, height: 900 },
    );

    expect(parsed.taxonomy?.assetRole).toBe("real-product");
    expect(parsed.taxonomy?.slotFit).toBe("hero-visual");
    expect(parsed.taxonomy?.orientation).toBe("landscape");
    expect(parsed.taxonomy?.cleanliness).toBe("clean-no-text");
    expect(taxonomyToSearchTerms(parsed.taxonomy)).toContain("真实产品图");

    const recall = await searchPersonalAssetsWithGraph(
      [
        {
          id: "asset-product-1",
          owner: "local-personal",
          kind: "image",
          name: "kettle-shot.jpg",
          parentId: null,
          description: parsed.description ?? "",
          style: parsed.style,
          usage: parsed.usage,
          tags: [],
          aiTags: parsed.aiTags,
          taxonomy: parsed.taxonomy,
          favorite: false,
          source: {},
          versions: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          deletedAt: null,
          revision: 1,
        },
      ],
      { query: "横版 真实产品图 Hero主视觉 纯净无字", limit: 5 },
    );

    expect(recall.hits).toHaveLength(1);
    expect(recall.hits[0]?.matchedBy).toContain("taxonomy");
    expect(recall.yaml).toContain('role: "real-product"');
    expect(recall.yaml).toContain('slot: "hero-visual"');
    expect(recall.yaml).toContain('orientation: "landscape"');
  });

  it("generates dynamic VLM prompt specs directly from live contract enums", () => {
    const webPrompt = buildTaxonomyPromptSpec("web");
    const brandPrompt = buildTaxonomyPromptSpec("brand");
    const personalPrompt = buildTaxonomyPromptSpec("personal");

    expect(webPrompt).toContain("heroMedium");
    expect(webPrompt).toContain("hairline-grid");
    expect(brandPrompt).toContain("brandTier");
    expect(brandPrompt).toContain("packaging");
    expect(personalPrompt).toContain("style-reference-only");
    expect(normalizePersonalAssetTaxonomy({ assetRole: "style-reference-only" })?.slotFit).toBe(
      "not-for-embed",
    );
  });

  it("validates and scores 1-9 aestheticScore curation grades seamlessly", () => {
    expect(normalizeAestheticScore(9)).toBe(9);
    expect(normalizeAestheticScore("8")).toBe(8);
    expect(normalizeAestheticScore(12)).toBeUndefined();

    const featured = normalizeWebAssetTaxonomy({
      tone: "light",
      colorHue: "neutral",
      domain: ["saas"],
      style: ["minimal"],
      density: "airy",
      aestheticScore: 9,
      surfaceScope: "desktop-full",
      pageType: "homepage",
      heroMedium: "typography-led",
      layout: "centered",
      surfaceCraft: "hairline-grid",
      fontStyle: "serif",
      visualSummary: "浅色高留白极简官网，居中衬线大标题配极细网格线。",
    });
    expect(featured?.aestheticScore).toBe(9);
    expect(validateWebAssetTaxonomy(featured).ok).toBe(true);
    expect(computeAestheticScoreBoost(featured)).toBe(8);
    expect(computeAestheticScoreBoost({ ...featured!, aestheticScore: 4 })).toBe(-12);
    expect(validateWebAssetTaxonomy({ ...featured!, aestheticScore: 99 }).ok).toBe(false);
  });
});
