import { describe, expect, it } from "vitest";
import {
  collectBrandImageReferencePaths,
  extractDesignSystemMediaDna,
  planBrandCoherentImageSpecs,
} from "./brand-media-director.js";

describe("brand-media-director", () => {
  it("extracts surface polarity, ground/accent hexes, and mood styleAnchor from DESIGN.md", () => {
    const dna = extractDesignSystemMediaDna(`
# Midnight Obsidian Studio
- Background: #0B0D12
- Primary Accent: #D4AF37
- Aesthetic: Luxury flagship studio dark mode with architectural glass.
    `);

    expect(dna.surfaceMode).toBe("dark");
    expect(dna.groundHex).toBe("#0B0D12");
    expect(dna.accentHexes).toContain("#D4AF37");
    expect(dna.styleAnchor).toContain("#D4AF37");
    expect(dna.styleAnchor).toContain("never fake flat cutout");
    expect(dna.styleAnchor).toContain("no cliché glowing neon brains");
  });

  it("respects DESIGN.md visual medium (3D / illustration / product-studio) without forcing film photography", () => {
    const renderDna = extractDesignSystemMediaDna(`
# Raycast 3D Dark
- Background: #090A0F
- hero_medium: Sculptural 3D render with brushed metal & smoked glass
    `);
    expect(renderDna.visualMedium).toBe("3d-render");
    expect(renderDna.styleAnchor).toContain("studio 3D art direction");
    expect(renderDna.styleAnchor).not.toContain("zero CGI/3D render");
    expect(renderDna.styleAnchor).not.toContain("medium-format editorial camera");

    const illustDna = extractDesignSystemMediaDna(`
# Paper Studio
- Background: #FBF8F3
- 视觉介质: 现代出版物插画与版画质感 (risograph editorial illustration)
    `);
    expect(illustDna.visualMedium).toBe("illustration");
    expect(illustDna.styleAnchor).toContain("editorial illustration");
    expect(illustDna.styleAnchor).not.toContain("medium-format editorial camera");
  });

  it("prioritizes non-logo product photos over logos when collecting reference paths", () => {
    const refs = collectBrandImageReferencePaths([
      {
        slot: "brand-logo",
        assetRef: "personal-asset:1",
        url: "/api/files/logo.png",
        relPath: "inputs/logo.png",
        label: "Brand Logo",
      },
      {
        slot: "hero-product",
        assetRef: "personal-asset:2",
        url: "/api/files/bottle.jpg",
        relPath: "inputs/bottle.jpg",
        label: "Ceramic Pour-Over Bottle",
      },
      {
        slot: "copy-brief",
        assetRef: "personal-asset:3",
        url: "/api/files/brief.md",
        relPath: "inputs/brief.md",
        label: "Copy Brief",
      },
    ]);

    expect(refs).toEqual(["inputs/bottle.jpg", "inputs/logo.png"]);
  });

  it("auto-plans brand-coherent hero/feature slots only when no real visual assets or explicit specs exist", () => {
    const dna = extractDesignSystemMediaDna("Background: #F8F6F2\nAccent: #B85D3B\nWarm editorial");

    const planned = planBrandCoherentImageSpecs({
      format: "webpage",
      prompt: "做一个精品手冲咖啡品牌官网首页",
      title: "慢屿咖啡",
      explicitSpecs: [],
      existingAssets: [],
      hasImageProvider: true,
      effectiveMediaTier: "image-only",
      isRevision: false,
      dna,
    });
    expect(planned).toHaveLength(2);
    expect(planned[0]?.slot).toBe("hero-visual");
    expect(planned[0]?.prompt).toContain("#B85D3B");
    expect(planned[0]?.prompt).toContain("harmonized light-surface visual environment");
    expect(planned[1]?.slot).toBe("feature-visual");

    // Skips blind pre-planning when streaming HTML-declared slots are enabled for webpages
    const skippedForHtmlDeclared = planBrandCoherentImageSpecs({
      format: "webpage",
      prompt: "做一个精品手冲咖啡品牌官网首页",
      title: "慢屿咖啡",
      explicitSpecs: [],
      existingAssets: [],
      hasImageProvider: true,
      effectiveMediaTier: "image-only",
      isRevision: false,
      preferHtmlDeclaredSlots: true,
      dna,
    });
    expect(skippedForHtmlDeclared).toHaveLength(0);

    // Skips auto-planning when real product photo is already attached
    const skippedWithAsset = planBrandCoherentImageSpecs({
      format: "webpage",
      prompt: "做一个精品手冲咖啡品牌官网首页",
      title: "慢屿咖啡",
      explicitSpecs: [],
      existingAssets: [
        {
          slot: "hero-product",
          assetRef: "personal-asset:2",
          url: "/api/files/coffee.jpg",
          relPath: "inputs/coffee.jpg",
          label: "手冲实拍",
        },
      ],
      hasImageProvider: true,
      effectiveMediaTier: "image-only",
      isRevision: false,
      dna,
    });
    expect(skippedWithAsset).toHaveLength(0);

    // Skips auto-planning on surgical revisions or code-only tier
    const skippedOnRevision = planBrandCoherentImageSpecs({
      format: "webpage",
      prompt: "把首屏按钮改成黑色",
      title: "慢屿咖啡",
      explicitSpecs: [],
      existingAssets: [],
      hasImageProvider: true,
      effectiveMediaTier: "image-only",
      isRevision: true,
      dna,
    });
    expect(skippedOnRevision).toHaveLength(0);
  });
});
