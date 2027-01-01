// @vitest-environment jsdom

import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
} from "@designpod/canvas-contracts/design-system";
import { i18n } from "@lingui/core";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDesignSystemPreviewFrames } from "../../components/design-system/DesignSystemDetailModal";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";
import { LoomDesignAssetsView } from "./LoomDesignAssetsView";

i18n.load("en", {});
i18n.activate("en");

vi.mock("../../lib/loom/loom-api-client", () => ({
  loomDesignSystemsApi: {
    list: vi.fn(),
    search: vi.fn(),
    get: vi.fn(),
    similar: vi.fn(),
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
  source: "DesignPod Curated Studio Preset",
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
  liveUrl: "https://example.com/",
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
    vi.mocked(loomDesignSystemsApi.search).mockResolvedValue({
      ok: true,
      items: [sampleSummary],
      total: 1,
      browsableTotal: 1,
      catalogTotal: 3064,
      offset: 0,
      limit: 36,
      hasMore: false,
      counts: {
        colorHue: {},
        domain: {},
        websiteCategory: {},
        style: {},
        layout: {},
        fontStyle: {},
      },
    });
    vi.mocked(loomDesignSystemsApi.get).mockResolvedValue({
      ok: true,
      asset: sampleDetail,
    });
    vi.mocked(loomDesignSystemsApi.similar).mockResolvedValue({
      ok: true,
      items: [],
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

  it("opens unified detail modal with top-right Visit site icon, hides delete for presets, and switches Preview/Tokens/DESIGN.md", async () => {
    await act(async () => {
      root.render(<LoomDesignAssetsView />);
    });
    expect(container.textContent).toContain("Ethereal Mist & Sculpted Obsidian Studio");
    expect(container.textContent).toContain("Aa");

    await act(async () => {
      findButtonByText(container, "Ethereal Mist & Sculpted Obsidian Studio").click();
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog).toBeTruthy();
    expect(
      dialog?.querySelector('button[aria-label="Visit live site: https://example.com/"]'),
    ).toBeTruthy();
    expect(dialog?.querySelector('button[aria-label="Copy DESIGN.md"]')).toBeTruthy();
    expect(dialog?.querySelector('button[aria-label="Download DESIGN.md"]')).toBeTruthy();
    expect(dialog?.querySelector('button[aria-label="Delete design system"]')).toBeNull();

    await act(async () => {
      findButtonByText(dialog!, "Tokens").click();
    });
    expect(dialog?.textContent).toContain("Brand");
    expect(dialog?.textContent).toContain("Materials & Surface Craft");
    expect(dialog?.textContent).toContain("Components");
    expect(dialog?.querySelector('button[aria-label="Switch to dark preview"]')).toBeTruthy();

    await act(async () => {
      findButtonByText(dialog!, "DESIGN.md").click();
    });
    expect(dialog?.textContent).toContain("Copy full DESIGN.md");
    const pre = dialog?.querySelector("pre");
    expect(pre).toBeTruthy();
  });

  it("opens + 新建设计规范 modal and imports DESIGN.md", async () => {
    await act(async () => {
      root.render(<LoomDesignAssetsView />);
    });

    await act(async () => {
      findButtonByText(container, "New design system").click();
    });
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();

    await act(async () => {
      findButtonByText(container, "Import MD").click();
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
      findButtonByText(container, "Generate design system").click();
    });

    expect(loomDesignSystemsApi.importMarkdown).toHaveBeenCalledTimes(1);
  });

  it("separates market presets (with one-click adopt) from personal library design assets", async () => {
    const onBrowseMarket = vi.fn();
    const onLibraryCount = vi.fn();

    // Library scope with only a preset in the store shows empty personal state + jump to market CTA
    await act(async () => {
      root.render(
        <LoomDesignAssetsView
          embedded
          scope="library"
          onCountChange={onLibraryCount}
          onBrowseMarket={onBrowseMarket}
        />,
      );
    });
    expect(onLibraryCount).toHaveBeenCalledWith(0);
    expect(container.textContent).toContain("No personal design systems in Library yet");
    expect(container.textContent).not.toContain("Ethereal Mist & Sculpted Obsidian Studio");
    await act(async () => {
      findButtonByText(container, "Browse Inspiration").click();
    });
    expect(onBrowseMarket).toHaveBeenCalledTimes(1);

    // Market scope renders official presets and supports one-click adopt to Library
    await act(async () => {
      root.render(<LoomDesignAssetsView embedded scope="market" hideToolbar />);
    });
    expect(container.textContent).toContain("Ethereal Mist & Sculpted Obsidian Studio");
    const adoptBtn = container.querySelector(
      'button[aria-label*="Save "]',
    ) as HTMLButtonElement | null;
    expect(adoptBtn).toBeTruthy();
    await act(async () => {
      adoptBtn?.click();
    });
    expect(loomDesignSystemsApi.get).toHaveBeenCalledWith(sampleSummary.id);
    expect(loomDesignSystemsApi.importMarkdown).toHaveBeenCalledTimes(1);
  });

  it("keeps gallery scroll position untouched when opening detail modal and closing via button or Escape", async () => {
    const scrollHost = document.createElement("div");
    scrollHost.className = "rk-scroll";
    container.appendChild(scrollHost);
    const localRoot = createRoot(scrollHost);

    try {
      await act(async () => {
        localRoot.render(<LoomDesignAssetsView embedded scope="market" hideToolbar />);
      });

      // Simulate user scrolling deep down the gallery
      scrollHost.scrollTop = 1480;

      // Open detail modal -> gallery stays mounted at the exact scroll position
      await act(async () => {
        findButtonByText(scrollHost, "Ethereal Mist & Sculpted Obsidian Studio").click();
      });
      const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
      expect(dialog).toBeTruthy();
      expect(dialog?.querySelector('button[aria-label="Delete design system"]')).toBeNull();
      expect(scrollHost.scrollTop).toBe(1480);

      // Click close button -> modal closes and scrollTop remains unchanged
      await act(async () => {
        const closeBtn = dialog?.querySelector<HTMLButtonElement>(
          'button[aria-label="Close details (Esc)"]',
        );
        closeBtn?.click();
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(scrollHost.scrollTop).toBe(1480);

      // Reopen modal and close via Escape key
      scrollHost.scrollTop = 2640;
      await act(async () => {
        findButtonByText(scrollHost, "Ethereal Mist & Sculpted Obsidian Studio").click();
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
      expect(scrollHost.scrollTop).toBe(2640);

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(scrollHost.scrollTop).toBe(2640);
    } finally {
      act(() => {
        localRoot.unmount();
      });
      scrollHost.remove();
    }
  });

  it("loads paginated market scope via search API, reports catalog meta, and closes detail modal cleanly on 429 error", async () => {
    const onMarketMetaChange = vi.fn();
    vi.mocked(loomDesignSystemsApi.get).mockRejectedValueOnce(
      new Error("Rate limit exceeded (429)"),
    );

    await act(async () => {
      root.render(
        <LoomDesignAssetsView
          embedded
          scope="market"
          hideToolbar
          onMarketMetaChange={onMarketMetaChange}
        />,
      );
    });

    expect(loomDesignSystemsApi.search).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "market", offset: 0, limit: 36 }),
    );
    expect(onMarketMetaChange).toHaveBeenCalledWith(
      expect.objectContaining({ total: 1, catalogTotal: 3064 }),
    );
    expect(container.textContent).toContain("Ethereal Mist & Sculpted Obsidian Studio");

    await act(async () => {
      findButtonByText(container, "Ethereal Mist & Sculpted Obsidian Studio").click();
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("steps through current site screens first with the single next/prev control, then advances to the next site", async () => {
    const firstSummary: DesignSystemAssetSummary = {
      ...sampleSummary,
      id: "v7-site-web_0047",
      name: "Circadian Flow · v7",
      coverImageUrl: "/api/loom/design-systems/media/v7-web_0047-thumb.webp",
      previewFrames: [
        { url: "/api/loom/design-systems/media/v7-web_0047-kf_00.webp", label: "首屏实景" },
        { url: "/api/loom/design-systems/media/v7-web_0047-kf_03.webp", label: "实景关键帧 2" },
        {
          url: "/api/loom/design-systems/media/v7-web_0047-fullpage.webp",
          label: "全站零空白长图",
        },
      ],
    };
    const secondSummary: DesignSystemAssetSummary = {
      ...sampleSummary,
      id: "v7-site-web_0049",
      name: "Painterly Editorial · v7",
      coverImageUrl: "/api/loom/design-systems/media/v7-web_0049-thumb.webp",
      previewFrames: [
        { url: "/api/loom/design-systems/media/v7-web_0049-kf_00.webp", label: "首屏实景" },
        { url: "/api/loom/design-systems/media/v7-web_0049-kf_03.webp", label: "实景关键帧 2" },
      ],
    };
    expect(resolveDesignSystemPreviewFrames(firstSummary).map((f) => f.url)).toEqual([
      "/api/loom/design-systems/media/v7-web_0047-kf_00.webp",
      "/api/loom/design-systems/media/v7-web_0047-kf_03.webp",
    ]);

    vi.mocked(loomDesignSystemsApi.search).mockResolvedValue({
      ok: true,
      items: [firstSummary, secondSummary],
      total: 2,
      browsableTotal: 2,
      catalogTotal: 2,
      offset: 0,
      limit: 36,
      hasMore: false,
    });
    vi.mocked(loomDesignSystemsApi.get).mockImplementation(async (id) => ({
      ok: true,
      asset:
        id === secondSummary.id
          ? { ...sampleDetail, ...secondSummary }
          : { ...sampleDetail, ...firstSummary },
    }));

    await act(async () => {
      root.render(<LoomDesignAssetsView embedded scope="market" hideToolbar />);
    });
    await act(async () => {
      findButtonByText(container, "Circadian Flow · v7").click();
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('nav[aria-label="Screen pages"]')).toBeNull();
    expect((dialog.querySelector('img[alt="Circadian Flow"]') as HTMLImageElement)?.src).toContain(
      "v7-web_0047-kf_00.webp",
    );
    expect(dialog.textContent).toContain("1 / 2");

    await act(async () => {
      (dialog.querySelector('button[aria-label="Next screen (→)"]') as HTMLButtonElement).click();
    });
    expect((dialog.querySelector('img[alt="Circadian Flow"]') as HTMLImageElement)?.src).toContain(
      "v7-web_0047-kf_03.webp",
    );
    expect(dialog.textContent).toContain("2 / 2");

    await act(async () => {
      (dialog.querySelector('button[aria-label="Next (→)"]') as HTMLButtonElement).click();
    });
    expect(
      (dialog.querySelector('img[alt="Painterly Editorial"]') as HTMLImageElement)?.src,
    ).toContain("v7-web_0049-kf_00.webp");
    expect(dialog.textContent).toContain("1 / 2");

    await act(async () => {
      (dialog.querySelector('button[aria-label="Previous (←)"]') as HTMLButtonElement).click();
    });
    expect((dialog.querySelector('img[alt="Circadian Flow"]') as HTMLImageElement)?.src).toContain(
      "v7-web_0047-kf_03.webp",
    );
    expect(dialog.textContent).toContain("2 / 2");
  });
});
