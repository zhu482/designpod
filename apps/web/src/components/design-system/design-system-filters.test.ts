import { existsSync, readFileSync } from "node:fs";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { describe, expect, it } from "vitest";
import {
  classifyDesignSystemFont,
  classifyDesignSystemHue,
  computeDesignSystemFilterCounts,
  countActiveDesignSystemFilters,
  DESIGN_SYSTEM_DOMAIN_OPTIONS,
  DESIGN_SYSTEM_HUE_OPTIONS,
  DESIGN_SYSTEM_LAYOUT_OPTIONS,
  DESIGN_SYSTEM_STYLE_OPTIONS,
  EMPTY_DESIGN_SYSTEM_FILTERS,
  matchesDesignSystemFilters,
} from "./design-system-filters";

function makeSummary(
  overrides: Partial<DesignSystemAssetSummary> & { id: string; name: string },
): DesignSystemAssetSummary {
  return {
    description: "",
    source: "https://example.com",
    modality: "preset",
    density: "comfortable",
    confidence: 0.98,
    tags: [],
    isPreset: true,
    currentVersionId: "v4-0001",
    versionCount: 1,
    previewSwatches: [],
    previewTheme: {
      isDark: false,
      background: "#FFFFFF",
      surface: "#F5F5F7",
      ink: "#141518",
      mutedInk: "#6C727B",
      primary: "#141518",
      onPrimary: "#FFFFFF",
      border: "#E6E7EB",
      dots: ["#141518"],
    },
    displayFont: "Inter",
    bodyFont: "Inter",
    materialArchetype: "minimal-sheet",
    auditScore: 100,
    auditPassed: true,
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

describe("design-system-filters", () => {
  it("classifies brand hue accurately across monochrome and chromatic primaries/accents", () => {
    expect(
      classifyDesignSystemHue(
        makeSummary({
          id: "mono",
          name: "Mono",
          previewTheme: {
            isDark: false,
            background: "#FFFFFF",
            surface: "#F5F5F7",
            ink: "#141518",
            mutedInk: "#6C727B",
            primary: "#141518",
            onPrimary: "#FFFFFF",
            border: "#E6E7EB",
            dots: [],
          },
        }),
      ),
    ).toBe("neutral");

    const cases: Array<[string, string]> = [
      ["#2563EB", "blue"],
      ["#8B5CF6", "purple"],
      ["#10B981", "green"],
      ["#EF4444", "red"],
      ["#F97316", "orange"],
      ["#EAB308", "yellow"],
    ];
    for (const [hex, expected] of cases) {
      expect(
        classifyDesignSystemHue(
          makeSummary({
            id: `hue-${expected}`,
            name: expected,
            previewSwatches: [{ key: "accent-brand", label: "Brand", value: hex }],
          }),
        ),
      ).toBe(expected);
    }
  });

  it("classifies typography temperament into sans, geometric display, and serif", () => {
    expect(classifyDesignSystemFont("Inter")).toBe("sans");
    expect(classifyDesignSystemFont("PP Neue Montreal")).toBe("sans");
    expect(classifyDesignSystemFont("Cabinet Grotesk")).toBe("geometric");
    expect(classifyDesignSystemFont("Wix Madefor Display")).toBe("geometric");
    expect(classifyDesignSystemFont("Instrument Serif")).toBe("serif");
    expect(classifyDesignSystemFont("Reckless")).toBe("serif");
  });

  it("filters strictly by multi-axis AND criteria and computes cross-filtered counts", () => {
    const linear = makeSummary({
      id: "linear",
      name: "Linear",
      previewTheme: {
        isDark: true,
        background: "#08090A",
        surface: "#121316",
        ink: "#F7F8F8",
        mutedInk: "#8A8F98",
        primary: "#5E6AD2",
        onPrimary: "#FFFFFF",
        border: "#22242A",
        dots: ["#5E6AD2"],
      },
      displayFont: "Inter Display",
      motionTier: 2,
      facets: {
        domain: ["开发者工具", "效率工具"],
        style: ["精密工程", "暗黑光影"],
        layout: ["居中聚焦", "Bento 网格"],
        mood: ["科技精密"],
        pageType: ["产品官网"],
      },
    });

    const stripe = makeSummary({
      id: "stripe",
      name: "Stripe",
      previewSwatches: [{ key: "accent", label: "Accent", value: "#635BFF" }],
      displayFont: "Sohne",
      motionTier: 3,
      facets: {
        domain: ["金融科技", "开发者工具"],
        style: ["精密工程", "极简留白"],
        layout: ["分栏布局", "Bento 网格"],
        mood: ["专业可信"],
        pageType: ["品牌官网"],
      },
    });

    const kinfolk = makeSummary({
      id: "kinfolk",
      name: "Kinfolk",
      displayFont: "Instrument Serif",
      motionTier: 1,
      facets: {
        domain: ["媒体", "创意机构"],
        style: ["编辑杂志", "纸感有机"],
        layout: ["编辑单栏"],
        mood: ["暖调松弛"],
        pageType: ["品牌官网"],
      },
    });

    const items = [linear, stripe, kinfolk];
    const filters = {
      ...EMPTY_DESIGN_SYSTEM_FILTERS,
      tone: "dark" as const,
      colorHue: "blue" as const,
      domain: "dev-tech",
      style: "precision",
      layout: "bento",
      fontStyle: "geometric" as const,
    };

    expect(countActiveDesignSystemFilters(filters)).toBe(6);
    expect(matchesDesignSystemFilters(linear, filters)).toBe(true);
    expect(matchesDesignSystemFilters(stripe, filters)).toBe(false);
    expect(matchesDesignSystemFilters(kinfolk, filters)).toBe(false);

    // Supports direct Chinese/English free-form keywords for AI agent tool queries
    expect(
      matchesDesignSystemFilters(stripe, { ...EMPTY_DESIGN_SYSTEM_FILTERS, domain: "金融科技" }),
    ).toBe(true);

    const counts = computeDesignSystemFilterCounts(items, {
      ...EMPTY_DESIGN_SYSTEM_FILTERS,
      domain: "dev-tech",
    });
    expect(counts.style.precision).toBe(2);
    expect(counts.style.editorial).toBe(0);
  });

  it("produces non-empty hits across every filter pill on the live official catalog", () => {
    const indexPath =
      "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems/f9fdc5523575b91995814a0e6dff5543/index.json";
    if (!existsSync(indexPath)) return;
    const raw = JSON.parse(readFileSync(indexPath, "utf8")) as {
      summaries: DesignSystemAssetSummary[];
    };
    const counts = computeDesignSystemFilterCounts(
      raw.summaries,
      EMPTY_DESIGN_SYSTEM_FILTERS,
    );
    for (const h of DESIGN_SYSTEM_HUE_OPTIONS) {
      expect(counts.colorHue[h.id], `hue ${h.id}`).toBeGreaterThan(20);
    }
    for (const d of DESIGN_SYSTEM_DOMAIN_OPTIONS) {
      expect(counts.domain[d.id], `domain ${d.id}`).toBeGreaterThan(20);
    }
    for (const s of DESIGN_SYSTEM_STYLE_OPTIONS) {
      expect(counts.style[s.id], `style ${s.id}`).toBeGreaterThan(20);
    }
    for (const l of DESIGN_SYSTEM_LAYOUT_OPTIONS) {
      expect(counts.layout[l.id], `layout ${l.id}`).toBeGreaterThan(10);
    }
    expect(counts.fontStyle.sans).toBeGreaterThan(100);
    expect(counts.fontStyle.geometric).toBeGreaterThan(50);
    expect(counts.fontStyle.serif).toBeGreaterThan(40);
  });
});
