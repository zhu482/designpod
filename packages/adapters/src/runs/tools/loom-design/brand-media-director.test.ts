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
    expect(dna.styleAnchor).toContain("no generic 3D glass spheres");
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
    expect(planned[0]?.prompt).toContain("natural daylight physical environment");
    expect(planned[1]?.slot).toBe("feature-visual");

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
