// @vitest-environment jsdom

import type { DesignSystemAsset, DesignSystemAssetSummary } from "@loom/contracts/design-system";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";
import { LoomDesignAssetsView } from "./LoomDesignAssetsView";

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomDesignSystemsApi: {
    list: vi.fn(),
    get: vi.fn(),
    extract: vi.fn(),
    importMarkdown: vi.fn(),
    patch: vi.fn(),
    rollback: vi.fn(),
    exportBundle: vi.fn(),
    remove: vi.fn(),
  },
}));

const sampleSummary: DesignSystemAssetSummary = {
  id: "preset-ethereal-mist-obsidian",
  name: "Ethereal Mist & Sculpted Obsidian Studio",
  description: "Alabaster mist and sculpted obsidian studio design system.",
  source: "Loom Curated Studio Preset",
  modality: "preset",
  density: "airy",
  confidence: 0.98,
  tags: ["官方精选"],
  isPreset: true,
  currentVersionId: "v1-obsid",
  versionCount: 1,
  previewSwatches: [
    { key: "primary", label: "Primary", value: "#0C1218" },
    { key: "secondary", label: "Secondary", value: "#6C727B" },
    { key: "accent-apricot", label: "Accent Apricot", value: "#EFB490" },
    { key: "surface", label: "Surface", value: "#FFFFFF" },
  ],
  displayFont: "Plus Jakarta Sans",
  bodyFont: "Inter",
  materialArchetype: "ethereal-mist-and-obsidian",
  auditScore: 100,
  auditPassed: true,
  createdAt: "2026-12-03T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z",
};

const sampleDetail: DesignSystemAsset = {
  id: sampleSummary.id,
  name: sampleSummary.name,
  description: sampleSummary.description,
  source: sampleSummary.source,
  modality: "preset",
  density: "airy",
  confidence: 0.98,
  tags: ["官方精选"],
  isPreset: true,
  currentVersionId: "v1-obsid",
  versionCount: 1,
  versions: [],
  markdown: '---\nname: "Ethereal Mist"\n---\n## Overview\nSerene studio.\n',
  tokensCss: ":root { --ds-primary: #0C1218; }",
  parsed: {
    frontmatter: { name: sampleSummary.name },
    overview: "Serene studio.",
    colors: {
      topLevel: { "accent-apricot": "#EFB490", "accent-lavender": "#C7BEDB" },
      light: {
        primary: "#0C1218",
        "on-primary": "#FFFFFF",
        secondary: "#6C727B",
        "on-secondary": "#FFFFFF",
        background: "#F5F5F5",
        "on-background": "#0C1218",
        surface: "#FFFFFF",
        "surface-container": "#EFEFF1",
        "on-surface": "#0C1218",
        "on-surface-variant": "#6C727B",
        outline: "#9AA0A8",
        "outline-variant": "#E7E8EC",
      },
      dark: {
        primary: "#F5F5F5",
        "on-primary": "#0C1218",
        secondary: "#A1A5AE",
        "on-secondary": "#111318",
        background: "#101318",
        "on-background": "#F5F5F5",
        surface: "#181C23",
        "surface-container": "#1A1E26",
        "on-surface": "#F5F5F5",
        "on-surface-variant": "#9EA4B0",
        outline: "#6C727B",
        "outline-variant": "#282D37",
      },
    },
    typography: {
      "display-md": {
        fontFamily: "Plus Jakarta Sans",
        substitute: "Inter",
        fallback: "PingFang SC, sans-serif",
        fontSize: "34px",
        fontWeight: 600,
        lineHeight: "40px",
        letterSpacing: "-0.7px",
      },
      "body-md": {
        fontFamily: "Inter",
        substitute: "Inter",
        fallback: "PingFang SC, sans-serif",
        fontSize: "13px",
        fontWeight: 400,
        lineHeight: "19px",
        letterSpacing: "0px",
      },
      "mono-sm": {
        fontFamily: "JetBrains Mono",
        substitute: "JetBrains Mono",
        fallback: "monospace",
        fontSize: "12px",
        fontWeight: 400,
        lineHeight: "18px",
        letterSpacing: "0px",
      },
    },
    spacing: { "gutter-md": "12px", section: "32px" },
    elevation: { raised: "0 8px 24px rgba(12,18,24,0.05)" },
    materials: {
      archetype: "ethereal-mist-and-obsidian",
      "ground-texture": "matte #F5F5F5 + 1% grain",
    },
    rounded: { lg: "16px", full: "9999px" },
    craft: { "focal-hierarchy": { "max-display-anchors-per-viewport": 1 } },
    motion: { "state-change": { duration: "140ms", timingFunction: "ease-out" } },
    components: [],
  },
  audit: {
    gates: {
      yamlParsedOk: true,
      yamlError: null,
      frontmatterOk: true,
      symmetryOk: true,
      contrastOk: true,
      typoCompleteOk: true,
      motionCleanOk: true,
      sigComponentsOk: true,
      dosDontsOk: true,
      elementRadiiOk: true,
      proseYamlConsistentOk: true,
      materialsCraftOk: true,
      visualizerFlatCoreOk: true,
      strayProseHexes: [],
      allPassed: true,
    },
    lightAudit: { total: 13, beforePass: 13, afterPass: 13, fixes: [] },
    darkAudit: { total: 13, beforePass: 13, afterPass: 13, fixes: [] },
    scoreBreakdown: {
      schemaAndYaml: 20,
      contrastAndSymmetry: 15,
      typographyAndFallback: 15,
      componentsAndMotion: 15,
      guardrailsAndProvenance: 10,
      colorFidelity: 25,
    },
    totalScore: 100,
  },
  createdAt: sampleSummary.createdAt,
  updatedAt: sampleSummary.updatedAt,
};

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes(text),
  );
  if (!match) throw new Error(`Button containing "${text}" not found`);
  return match;
}

describe("LoomDesignAssetsView", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(loomDesignSystemsApi.list).mockResolvedValue({
      ok: true,
      assets: [sampleSummary],
    });
    vi.mocked(loomDesignSystemsApi.get).mockResolvedValue({
      ok: true,
      asset: sampleDetail,
    });
    vi.mocked(loomDesignSystemsApi.importMarkdown).mockResolvedValue({
      ok: true,
      asset: { ...sampleDetail, id: "ds-imported-1", name: "Imported Studio", isPreset: false },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders Refero-style specimen cards, opens editorial detail view, and switches Preview/DESIGN.md", async () => {
    await act(async () => {
      root.render(<LoomDesignAssetsView />);
    });
    expect(container.textContent).toContain("Ethereal Mist & Sculpted Obsidian Studio");
    expect(container.textContent).toContain("Aa");
    expect(container.textContent).not.toContain("设为默认");

    await act(async () => {
      findButtonByText(container, "Ethereal Mist & Sculpted Obsidian Studio").click();
    });
    expect(container.textContent).toContain("Brand");
    expect(container.textContent).toContain("Materials & Surface Craft");
    expect(container.textContent).toContain("Components");
    expect(container.textContent).not.toContain("设为项目默认");
    expect(container.textContent).not.toContain("调色微调");
    expect(container.querySelector('button[aria-label="切换暗色预览"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="复制 DESIGN.md"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="下载 DESIGN.md"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="删除设计资产"]')).toBeTruthy();

    await act(async () => {
      findButtonByText(container, "DESIGN.md").click();
    });
    expect(container.textContent).toContain("复制完整 DESIGN.md");
    const pre = container.querySelector("pre");
    expect(pre).toBeTruthy();
    expect(pre?.className).not.toContain("max-h-");
    expect(pre?.className).not.toContain("h-[420px]");
  });

  it("opens + 新建设计资产 modal and imports DESIGN.md", async () => {
    await act(async () => {
      root.render(<LoomDesignAssetsView />);
    });

    await act(async () => {
      findButtonByText(container, "新建设计资产").click();
    });
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();

    await act(async () => {
      findButtonByText(container, "导入 MD").click();
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      nativeSetter?.call(textarea, sampleDetail.markdown);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await act(async () => {
      findButtonByText(container, "立即生成设计资产").click();
    });

    expect(loomDesignSystemsApi.importMarkdown).toHaveBeenCalledTimes(1);
  });
});
