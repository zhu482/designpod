import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditDesignSystemMarkdown,
  parseDesignSystemMarkdown,
  resolveDesignSystemDepth,
} from "./compiler.js";
import {
  findSimilarDesignSystems,
  L2_QUERY_MIN_RELEVANCE_SCORE,
  resolveSummaryDepth,
  searchDesignSystemCatalog,
} from "./l2-asset-retrieval.js";
import { renderDesignSystemV4Markdown } from "./preprocessors.js";
import { LoomDesignSystemStore } from "./store.js";

const SAMPLE_V6_FULL_MARKDOWN = `---
version: "6.0"
schema: "loom.design-system/v6"
depth: "full-site"
granularity: "site"
name: "Atelier Monochrome Studio"
description: "Warm stone minimalist architecture & industrial audio monograph."
aesthetic_summary: "Warm architectural stone #E5E4E0 ground with #1D1D1D carbon ink, neo-grotesk display scale, and 8-act sculptural scroll cadence."
modality: "web"
polarity: "light"
motionTier: 2
acts_total: 8
facets:
  domain: ["工业设计", "音响硬件", "品牌官网"]
  style: ["极简主义", "瑞士网格"]
  layout: ["编辑杂志长页"]
  mood: ["克制精密"]
tags: ["极简工业", "音响硬件", "官方新版"]

colors:
  background: "#E5E4E0"
  on-background: "#1D1D1D"
  surface: "#F2F1ED"
  surface-container-lowest: "#E5E4E0"
  surface-container-low: "#ECEBE7"
  surface-container: "#F2F1ED"
  surface-container-high: "#FFFFFF"
  on-surface: "#1D1D1D"
  on-surface-variant: "#5A5A56"
  primary: "#1D1D1D"
  on-primary: "#F2F1ED"
  primary-hover: "#333330"
  secondary: "#5A5A56"
  accent-1: "#C85A32"
  outline: "#C8C6C0"
  outline-variant: "#D5D4CE"
  hairline: "#D5D4CE"

typography:
  display-xl:
    fontFamily: "Archivo, Noto Sans SC, sans-serif"
    fontSize: "72px"
    fontWeight: 400
    lineHeight: 0.98
    letterSpacing: "-0.025em"
  headline-lg:
    fontFamily: "Archivo, Noto Sans SC, sans-serif"
    fontSize: "40px"
    fontWeight: 400
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  body-md:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0em"
  label-sm:
    fontFamily: "Inter, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0.02em"

rounded:
  none: "0px"
  sm: "4px"
  md: "8px"
  lg: "16px"
  full: "9999px"

spacing:
  unit: "8px"
  container-max: "1360px"

motion:
  micro: { duration: "180ms", delay: "0ms", timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }
  reveal: { duration: "520ms", delay: "0ms", timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }
---

## 1. Brand, Style & Voice

Architectural warm stone canvas paired with austere carbon ink.

## 6. Imagery & Prompt DNA

> \`Warm diffused daylight architectural studio photography on #E5E4E0 matte stone, minimal anodized aluminum acoustic speaker, no text\`

## 7. Responsive, Accessibility & Known Gaps

- **原生单极性**: 仅记录浅暖石色实测色板。

## 8. Anti-AI-Slop Guardrails

- **Do**: Preserve >= 45% open #E5E4E0 negative space.
- **Don't**: Never inject generic 3-column SaaS card grids.

## 9. Full-Site Modular Acts (0..N)

### Act 0 · Corner Architectural Chrome
- y_px: 0..90

### Act 1 · Monumental Display Hero
- y_px: 90..980
`;

const SAMPLE_RAW_GOLD_V6 = `---
schema_version: "6.0"
template_id: TPL-OBSIDIAN-CONSTELLATION-114
archetype: obsidian-constellation-monograph
tone: austere-obsidian-monochrome-specimen-gallery
palette_polarity: pure-black-ground-with-luminous-white-ink
typography_pairing: tight-neo-grotesk-display + tabular-grotesk-editorial-index
motion_tier: sculptural-scroll-drift
acts_total: 9
mood_tags:
  - obsidian-minimal
  - monochrome-gallery
---

## 1. GLOBAL WORLD KERNEL

\`\`\`css
:root {
  --bg-canvas: #060607;
  --surface-card: #121215;
  --ink-primary: #F5F5F7;
  --ink-muted: #8E929B;
  --accent-primary: #F5F5F7;
  --border-subtle: #242429;
}
\`\`\`

## 2. MODULAR ACTS

### Act 0 · Corner Chrome
### Act 1 · Obsidian Sculpture Hero
`;

function makeSummary(
  overrides: Partial<DesignSystemAssetSummary> & Pick<DesignSystemAssetSummary, "id" | "name">,
): DesignSystemAssetSummary {
  const isDark = overrides.previewTheme?.isDark ?? false;
  return {
    description: overrides.description ?? "Editorial minimal design system",
    source: overrides.source ?? "test",
    modality: overrides.modality ?? "web",
    density: overrides.density ?? "comfortable",
    confidence: overrides.confidence ?? 0.95,
    tags: overrides.tags ?? ["极简", "品牌官网"],
    isPreset: overrides.isPreset ?? true,
    currentVersionId: "v1",
    versionCount: 1,
    previewSwatches: [
      { key: "primary", label: "Primary", value: isDark ? "#F5F5F7" : "#141518" },
      { key: "background", label: "Background", value: isDark ? "#0A0B0E" : "#F5F5F2" },
    ],
    previewTheme: {
      isDark,
      background: isDark ? "#0A0B0E" : "#F5F5F2",
      surface: isDark ? "#15161B" : "#FFFFFF",
      ink: isDark ? "#F5F5F7" : "#141518",
      mutedInk: isDark ? "#9EA3B0" : "#5B5E66",
      primary: isDark ? "#F5F5F7" : "#141518",
      onPrimary: isDark ? "#0A0B0E" : "#FFFFFF",
      border: isDark ? "#262832" : "#E5E4E0",
      dots: [isDark ? "#0A0B0E" : "#F5F5F2"],
    },
    displayFont: overrides.displayFont ?? "Inter",
    bodyFont: overrides.bodyFont ?? "Inter",
    materialArchetype: overrides.materialArchetype ?? "editorial-paper",
    auditScore: overrides.auditScore ?? 95,
    auditPassed: overrides.auditPassed ?? true,
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
    ...overrides,
  };
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("L2 v6 parser, depth resolution & Canvas card compatibility", () => {
  it("parses and audits Unified DESIGN.md v6 (full-site) while preserving Canvas 6-Tab parsed tokens", () => {
    const parsed = parseDesignSystemMarkdown(SAMPLE_V6_FULL_MARKDOWN);
    expect(parsed.v3?.schema).toBe("loom.design-system/v6");
    expect(parsed.v3?.depth).toBe("full");
    expect(parsed.v3?.granularity).toBe("site");
    expect(parsed.v3?.aestheticSummary).toContain("#E5E4E0");
    expect(parsed.colors.light.background).toBe("#E5E4E0");
    expect(parsed.colors.light["on-background"]).toBe("#1D1D1D");
    expect(Object.keys(parsed.typography).length).toBeGreaterThanOrEqual(4);
    expect(parsed.rounded.md).toBe("8px");

    const { audit } = auditDesignSystemMarkdown(SAMPLE_V6_FULL_MARKDOWN);
    expect(audit.gates.allPassed).toBe(true);
    expect(audit.totalScore).toBeGreaterThanOrEqual(90);

    const tmp = mkdtempSync(join(tmpdir(), "odb-l2-v6-"));
    tempDirs.push(tmp);
    const store = new LoomDesignSystemStore(tmp);
    const imported = store.importMarkdown({ markdown: SAMPLE_V6_FULL_MARKDOWN });
    expect(imported.schemaVersion).toBe("6.0");
    expect(imported.depth).toBe("full");
    expect(imported.granularity).toBe("site");

    const summary = store.list().assets.find((a) => a.id === imported.id);
    expect(summary?.schemaVersion).toBe("6.0");
    expect(summary?.depth).toBe("full");
    expect(summary?.previewTheme?.background).toBe("#E5E4E0");
  });

  it("parses raw gold_md_v6 (schema_version 6.0 + CSS :root fallback) as full-site dark spec", () => {
    const parsed = parseDesignSystemMarkdown(SAMPLE_RAW_GOLD_V6);
    expect(parsed.v3?.schema).toBe("loom.design-system/v6");
    expect(parsed.v3?.depth).toBe("full");
    expect(parsed.v3?.polarity).toBe("dark");
    expect(parsed.colors.dark.background).toBe("#060607");
    expect(parsed.colors.dark["on-background"]).toBe("#F5F5F7");
    expect(parsed.v3?.tags).toContain("obsidian-minimal");
  });

  it("auto-resolves legacy v4/v3 specs to depth='visual' without modifying stored files", () => {
    expect(
      resolveDesignSystemDepth({ schema: "loom.design-system/v4", schemaVersion: "4.0" }),
    ).toBe("visual");
    expect(
      resolveSummaryDepth(
        makeSummary({ id: "legacy-v4", name: "Legacy v4", schemaVersion: "4.0" }),
      ),
    ).toBe("visual");
  });

  it("detoxes image-extracted DESIGN.md Section 4 (no hardcoded Bento boilerplate) and passes audit", () => {
    const md = renderDesignSystemV4Markdown(
      {
        modality: "image",
        source: "warm-ceramic.png",
        captureMode: "quick",
        elapsedMs: 12,
        polarity: "light",
        canvasColor: "#F4F2EC",
        surfaceColor: "#FFFFFF",
        inkColor: "#191918",
        secondaryInkColor: "#6C6A64",
        primaryColor: "#191918",
        accentColors: ["#C85A32"],
        borderColor: "#E2DFD7",
        displayFont: "Playfair Display",
        bodyFont: "Inter",
        monoFont: "JetBrains Mono",
        radii: { button: "8px", card: "12px", input: "8px", image: "12px" },
        shadows: ["0 8px 24px rgba(12, 18, 24, 0.06)"],
        hasBackdropBlur: false,
        motionMs: 220,
        motionCurve: "cubic-bezier(0.22, 1, 0.36, 1)",
        palette: [
          { hex: "#F4F2EC", ratio: 0.72, saturation: 0.1, luminance: 0.94 },
          { hex: "#191918", ratio: 0.18, saturation: 0.02, luminance: 0.09 },
          { hex: "#C85A32", ratio: 0.1, saturation: 0.6, luminance: 0.45 },
        ],
        provenanceNote: "Image capture test",
      },
      { name: "Warm Ceramic Studio" },
    );
    expect(md).not.toContain("Bento");
    expect(md).not.toContain("左对齐非对称分栏");
    const { audit } = auditDesignSystemMarkdown(md);
    expect(audit.gates.allPassed).toBe(true);
  });
});

describe("L2 unified search & priority weighting", () => {
  it("prioritizes advanced depth='full' (v6) specs ahead of legacy v4 specs for both queried and browse search", () => {
    const legacyV4 = makeSummary({
      id: "ds-legacy-audio",
      name: "Audio Hardware Classic",
      description: "Minimal industrial audio hardware landing page",
      schemaVersion: "4.0",
      depth: "visual",
      tags: ["工业设计", "音响硬件", "极简"],
      coverImageUrl: "/api/loom/design-systems/media/legacy.png",
    });
    const fullV6 = makeSummary({
      id: "ds-v6-audio",
      name: "Audio Hardware Flagship",
      description: "Minimal industrial audio hardware landing page",
      schemaVersion: "6.0",
      depth: "full",
      tags: ["工业设计", "音响硬件", "极简"],
      coverImageUrl: "/api/loom/design-systems/media/v6.png",
    });

    const queried = searchDesignSystemCatalog([legacyV4, fullV6], {
      query: "极简 工业设计 音响硬件 官网",
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(queried.items[0]?.id).toBe("ds-v6-audio");

    const browse = searchDesignSystemCatalog([legacyV4, fullV6], {
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(browse.items[0]?.id).toBe("ds-v6-audio");
  });

  it("boosts matching personal specs without letting an unrelated personal spec hijack another industry", () => {
    const personalCafe = makeSummary({
      id: "personal-cafe",
      name: "Koffi Roasters Brand Spec",
      description: "Warm ceramic specialty coffee shop website",
      isPreset: false,
      schemaVersion: "4.0",
      depth: "visual",
      tags: ["咖啡", "烘焙", "手冲"],
    });
    const officialAudio = makeSummary({
      id: "official-audio",
      name: "Kineta Acoustics",
      description: "Industrial headphones hardware flagship",
      isPreset: true,
      schemaVersion: "6.0",
      depth: "full",
      tags: ["耳机", "音响硬件", "工业设计"],
    });

    const audioSearch = searchDesignSystemCatalog([personalCafe, officialAudio], {
      query: "工业设计 耳机 音响硬件",
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(audioSearch.items.map((i) => i.id)).toEqual(["official-audio"]);

    const cafeSearch = searchDesignSystemCatalog([personalCafe, officialAudio], {
      query: "手冲咖啡 烘焙 咖啡馆",
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(cafeSearch.items[0]?.id).toBe("personal-cafe");
  });

  it("applies light-polarity hospitality guard unless dark mode is explicitly requested", () => {
    const darkCafe = makeSummary({
      id: "dark-cafe",
      name: "Noir Coffee Cyber",
      description: "Specialty coffee roastery dark website",
      schemaVersion: "4.0",
      depth: "visual",
      tags: ["咖啡", "烘焙"],
      previewTheme: {
        isDark: true,
        background: "#090A0D",
        surface: "#15161B",
        ink: "#F5F5F7",
        mutedInk: "#8E929B",
        primary: "#FFFFFF",
        onPrimary: "#090A0D",
        border: "#252730",
        dots: ["#090A0D"],
      },
    });
    const lightCafe = makeSummary({
      id: "light-cafe",
      name: "Paper Coffee Roastery",
      description: "Specialty coffee roastery warm paper website",
      schemaVersion: "4.0",
      depth: "visual",
      tags: ["咖啡", "烘焙"],
      previewTheme: {
        isDark: false,
        background: "#F5F3EE",
        surface: "#FFFFFF",
        ink: "#1A1917",
        mutedInk: "#66645E",
        primary: "#1A1917",
        onPrimary: "#FFFFFF",
        border: "#E5E2DB",
        dots: ["#F5F3EE"],
      },
    });

    const defaultRes = searchDesignSystemCatalog([darkCafe, lightCafe], {
      query: "精品咖啡 烘焙 官网",
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(defaultRes.items[0]?.id).toBe("light-cafe");

    const explicitDarkRes = searchDesignSystemCatalog([darkCafe, lightCafe], {
      query: "暗黑 咖啡 烘焙 官网",
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(explicitDarkRes.items[0]?.id).toBe("dark-cafe");
  });

  it("enforces 2x2 granularity isolation (site vs section) and supports the future vectorScores slot", () => {
    const fullSite = makeSummary({
      id: "site-1",
      name: "Editorial Monograph",
      granularity: "site",
      depth: "full",
      schemaVersion: "6.0",
      tags: ["品牌官网", "定价"],
    });
    const fullSection = makeSummary({
      id: "sec-pricing-full",
      name: "Swiss Pricing Ledger Section",
      granularity: "section",
      depth: "full",
      schemaVersion: "6.0",
      parentSpecId: "site-1",
      tags: ["定价表", "pricing"],
    });
    const visualSection = makeSummary({
      id: "sec-pricing-visual",
      name: "Screenshot Pricing Card",
      granularity: "section",
      depth: "visual",
      schemaVersion: "4.0",
      tags: ["定价表", "pricing"],
    });

    const siteOnly = searchDesignSystemCatalog([fullSite, fullSection, visualSection], {
      granularity: "site",
      scope: "all",
      limit: 10,
      seed: 1,
      recordRecent: false,
    });
    expect(siteOnly.items.map((i) => i.id)).toEqual(["site-1"]);

    const sectionOnly = searchDesignSystemCatalog([fullSite, fullSection, visualSection], {
      query: "定价表 pricing",
      granularity: "section",
      scope: "all",
      limit: 10,
      seed: 1,
      recordRecent: false,
    });
    expect(sectionOnly.items.map((i) => i.id)).toEqual(["sec-pricing-full", "sec-pricing-visual"]);

    // Future vector slot recall even when lexical terms differ
    const vectorRecalled = searchDesignSystemCatalog([fullSite], {
      query: "completely unrelated fuzzy poetic mood",
      granularity: "site",
      scope: "all",
      vectorScores: new Map([["site-1", 0.92]]),
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(vectorRecalled.items.map((i) => i.id)).toEqual(["site-1"]);
  });

  it("ranks same-granularity, same-tone, style-aligned design systems first in findSimilarDesignSystems", () => {
    const darkSeed = makeSummary({
      id: "seed-dark",
      name: "Obsidian Spine",
      granularity: "site",
      depth: "full",
      liveUrl: "https://railway.example.com/",
      tags: ["暗黑社论风", "精密仪表质感"],
      previewTheme: {
        isDark: true,
        background: "#13111C",
        surface: "#1B2132",
        ink: "#FFFFFF",
        mutedInk: "#878593",
        primary: "#A667E4",
        onPrimary: "#13111C",
        border: "#3B404F",
        dots: ["#A667E4", "#13111C"],
      },
      taxonomy: {
        taxonomyVersion: 1,
        kind: "design-system",
        tone: "dark",
        colorHue: "purple",
        domain: ["dev-tech"],
        style: ["editorial", "precision"],
        density: "comfortable",
        aestheticScore: 9,
        surfaceScope: "desktop-full",
        pageType: "homepage",
        heroMedium: "product-ui",
        layout: "centered",
        surfaceCraft: "hairline-grid",
        fontStyle: "serif",
        visualSummary: "Dark editorial dev platform",
      },
    });
    const closeMatch = makeSummary({
      id: "match-dark-tech",
      name: "Nocturnal Dev Grid",
      granularity: "site",
      depth: "full",
      liveUrl: "https://linear.example.com/",
      tags: ["暗黑社论风", "精密仪表质感"],
      previewTheme: {
        isDark: true,
        background: "#0B0C10",
        surface: "#14161E",
        ink: "#FFFFFF",
        mutedInk: "#8A8F9E",
        primary: "#7C5CFF",
        onPrimary: "#FFFFFF",
        border: "#2A2D39",
        dots: ["#7C5CFF", "#0B0C10"],
      },
      taxonomy: {
        taxonomyVersion: 1,
        kind: "design-system",
        tone: "dark",
        colorHue: "purple",
        domain: ["dev-tech"],
        style: ["editorial", "precision"],
        density: "comfortable",
        aestheticScore: 9,
        surfaceScope: "desktop-full",
        pageType: "homepage",
        heroMedium: "product-ui",
        layout: "centered",
        surfaceCraft: "hairline-grid",
        fontStyle: "serif",
        visualSummary: "Dark precision dev studio",
      },
    });
    const distantLight = makeSummary({
      id: "distant-light-cafe",
      name: "Warm Bakery",
      granularity: "site",
      depth: "visual",
      liveUrl: "https://bakery.example.com/",
      tags: ["暖白烘焙"],
      taxonomy: {
        taxonomyVersion: 1,
        kind: "design-system",
        tone: "light",
        colorHue: "orange",
        domain: ["consumer"],
        style: ["organic"],
        density: "airy",
        aestheticScore: 8,
        surfaceScope: "desktop-full",
        pageType: "homepage",
        heroMedium: "photography",
        layout: "split",
        surfaceCraft: "paper-grain",
        fontStyle: "serif",
        visualSummary: "Warm cafe showcase",
      },
    });

    const similar = findSimilarDesignSystems([darkSeed, distantLight, closeMatch], {
      seedId: "seed-dark",
      limit: 5,
    });
    expect(similar.map((i) => i.id)).toEqual(["match-dark-tech", "distant-light-cafe"]);
  });

  it("prevents a weak off-topic full spec from outranking a multi-signal on-topic visual spec", () => {
    const offTopicFull = makeSummary({
      id: "full-arch",
      name: "Swiss Concrete Architecture · v6",
      description: "Minimalist architecture studio portfolio",
      tags: ["极简", "建筑"],
      tagsEn: ["minimal", "architecture"],
      schemaVersion: "6.0",
      depth: "full",
      granularity: "site",
      facets: { domain: ["建筑"], style: ["极简"], layout: [], mood: [], pageType: [] },
    });
    const onTopicVisual = makeSummary({
      id: "visual-coffee",
      name: "Artisan Coffee Roasters",
      description: "Warm specialty coffee roastery and cafe storefront",
      tags: ["咖啡", "烘焙", "温暖", "餐饮"],
      tagsEn: ["coffee", "cafe", "roastery", "warm"],
      schemaVersion: "6.0",
      depth: "visual",
      granularity: "site",
      facets: { domain: ["餐饮"], style: ["温暖"], layout: [], mood: [], pageType: [] },
    });

    const res = searchDesignSystemCatalog([offTopicFull, onTopicVisual], {
      query: "极简 温暖 精品咖啡 手冲烘焙独立站",
      scope: "all",
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(res.items[0]?.id).toBe("visual-coffee");
  });

  it("strips generic website carrier words under minRelevanceScore so niche OOD queries return empty", () => {
    const genericFull = makeSummary({
      id: "full-swiss-brand",
      name: "Swiss Sphere · v6",
      description: "Monochrome studio brand website",
      tags: ["品牌官网", "极简"],
      schemaVersion: "6.0",
      depth: "full",
      granularity: "site",
      facets: { domain: ["品牌官网"], style: ["极简"], layout: [], mood: [], pageType: [] },
    });

    const res = searchDesignSystemCatalog([genericFull], {
      query: "做一个母婴月子中心与婴幼儿纸尿裤产后护理品牌官网",
      scope: "all",
      granularity: "site",
      minRelevanceScore: L2_QUERY_MIN_RELEVANCE_SCORE,
      limit: 5,
      seed: 1,
      recordRecent: false,
    });
    expect(res.items).toEqual([]);
  });

  it("parses loom.design-system/v7 multi-dimensional YAML facets and filters by archetype, block, and motion", () => {
    const v7Md = `---
schema: "loom.design-system/v7"
schema_version: "7.0"
depth: "full"
granularity: "site"
name: "Twilight Voice · v7"
page_archetype: "product-flagship"
section_blocks: ["hero-fullbleed-inset", "pricing-3tier-toggle", "faq-accordion"]
motion_primitives: ["scroll-tilt-parallax", "scroll-clip-reveal"]
interaction_patterns: ["billing-cycle-toggle", "faq-accordion"]
search_tags: ["暗黑桌面软件旗舰", "微倾角视差", "三档价格表"]
aesthetic_summary_zh: "暗黑影院感桌面软件旗舰，带微倾角视差与三档价格表。"
---

# WEB TEMPLATE CAPSULE

\`\`\`css
:root {
  --surface-base: #000000;
  --surface-subtle: #111111;
  --surface-accent: #5C1694;
  --ink-primary: #FFFFFF;
  --ink-muted: #9E9EA8;
}
\`\`\`

### Act 0 [CORE | role: hero]
`;
    const parsed = parseDesignSystemMarkdown(v7Md);
    expect(parsed.v3?.schema).toBe("loom.design-system/v7");
    expect(parsed.v3?.depth).toBe("full");
    expect(parsed.v3?.pageArchetype).toBe("product-flagship");
    expect(parsed.v3?.sectionBlocks).toContain("pricing-3tier-toggle");
    expect(parsed.v3?.motionPrimitives).toContain("scroll-tilt-parallax");

    const v7Summary = makeSummary({
      id: "v7-twilight-voice",
      name: "Twilight Voice · v7",
      schemaVersion: "7.0",
      depth: "full",
      granularity: "site",
      pageArchetype: "product-flagship",
      sectionBlocks: ["hero-fullbleed-inset", "pricing-3tier-toggle", "faq-accordion"],
      motionPrimitives: ["scroll-tilt-parallax", "scroll-clip-reveal"],
      interactionPatterns: ["billing-cycle-toggle", "faq-accordion"],
      tags: ["暗黑桌面软件旗舰", "微倾角视差", "三档价格表"],
    });
    const otherSummary = makeSummary({
      id: "v7-editorial-dial",
      name: "Dial Editorial · v7",
      schemaVersion: "7.0",
      depth: "full",
      granularity: "site",
      pageArchetype: "saas-tool",
      sectionBlocks: ["hero", "faq-accordion"],
      motionPrimitives: ["scroll-blur-focus"],
      tags: ["浅色大留白", "景深模糊"],
    });

    const byMotion = searchDesignSystemCatalog([otherSummary, v7Summary], {
      pageArchetype: "product-flagship",
      sectionBlock: "pricing",
      motionPrimitive: "scroll-tilt-parallax",
      limit: 5,
      recordRecent: false,
    });
    expect(byMotion.items.map((x) => x.id)).toEqual(["v7-twilight-voice"]);
  });
});
