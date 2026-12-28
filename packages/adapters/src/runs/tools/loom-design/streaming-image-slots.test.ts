import { describe, expect, it, vi } from "vitest";
import {
  composeMediaReferencePaths,
  extractDeclaredImageSlotsFromHtml,
  finalizeDeclaredImageSlotsInHtml,
  matchPersonalAssetForImageSlot,
  normalizeImageAspectRatio,
  stageStyleReferenceImageForMedia,
  stampStreamingImageSlotIds,
} from "./streaming-image-slots.js";

describe("streaming-image-slots", () => {
  it("extracts completed data-loom-image-prompt slots incrementally while ignoring partial open tags", () => {
    const partialStream = `<!DOCTYPE html><html><body>
      <section class="hero">
        <img data-loom-image-prompt="Minimal obsidian 3D hardware object on dark stone" data-loom-aspect="16:9" data-loom-safe-zone="left-50" data-loom-bg-hex="#0B0D12" alt="Hero" />
      </section>
      <section class="feature">
        <img data-loom-image-prompt="Cutout ceramic pour-over dripper" data-loom-aspect="4/3" data-loom-cutout="true" />
        <img data-loom-image-prompt="Still streaming half tag`;

    const slots = extractDeclaredImageSlotsFromHtml(partialStream, 4);
    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({
      slot: "stream-slot-1",
      aspectRatio: "16:9",
      safeZone: "left-50",
      bgHex: "#0B0D12",
      cutout: false,
    });
    expect(slots[1]).toMatchObject({
      slot: "stream-slot-2",
      aspectRatio: "4:3",
      cutout: true,
    });
  });

  it("stamps deterministic slot ids & aspect-ratio styles and finalizes resolved slots cleanly", () => {
    const html = `<section>
      <img data-loom-image-prompt="Hero visual" data-loom-aspect="16:9" data-loom-safe-zone="center-clear" alt="Hero" />
      <img data-loom-image-prompt="Detail shot" data-loom-aspect="3:4" alt="Detail" />
    </section>`;

    const stamped = stampStreamingImageSlotIds(html, 4);
    expect(stamped).toContain('data-loom-img-slot="stream-slot-1"');
    expect(stamped).toContain("aspect-ratio:16/9;");
    expect(stamped).toContain('data-loom-img-slot="stream-slot-2"');
    expect(stamped).toContain("aspect-ratio:3/4;");

    // Resolve slot 1 now, leave slot 2 in-flight for late backfill
    const finalized = finalizeDeclaredImageSlotsInHtml(
      html,
      new Map([["stream-slot-1", "/api/files/hero.png"]]),
      4,
    );
    expect(finalized).toContain('<img src="/api/files/hero.png" data-loom-image-hydrated="true"');
    expect(finalized).not.toContain('data-loom-image-prompt="Hero visual"');
    // Unresolved slot keeps data-loom-img-slot so late backfill can splice it in
    expect(finalized).toContain('data-loom-img-slot="stream-slot-2"');
    expect(finalized).toContain('data-loom-image-prompt="Detail shot"');
  });

  it("normalizes non-standard aspect ratios to valid media ratios", () => {
    expect(normalizeImageAspectRatio("16/9")).toBe("16:9");
    expect(normalizeImageAspectRatio("2.35:1")).toBe("21:9");
    expect(normalizeImageAspectRatio("1:1")).toBe("1:1");
    expect(normalizeImageAspectRatio("bad")).toBe("16:9");
  });

  it("composes brand product photo + reference site style cover (capped at 2) and stages style ref", async () => {
    expect(
      composeMediaReferencePaths(
        ["inputs/product.jpg", "inputs/logo.png"],
        "inputs/references/style-ref-abc.png",
      ),
    ).toEqual(["inputs/product.jpg", "inputs/references/style-ref-abc.png"]);

    expect(composeMediaReferencePaths([], "inputs/references/style-ref-abc.png")).toEqual([
      "inputs/references/style-ref-abc.png",
    ]);

    const writeFile = vi.fn().mockResolvedValue(undefined);
    const staged = await stageStyleReferenceImageForMedia({
      image: {
        name: "ds-cover.png",
        mimeType: "image/png",
        data: new Uint8Array([137, 80, 78, 71]),
      },
      scopedKey: "agent-1",
      writeFile,
    });
    expect(staged).toMatch(/^inputs\/references\/style-ref-[0-9a-f]{12}\.png$/);
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  it("does not cross-match unrelated posters on generic words like 视觉/海报 while still matching true product assets", () => {
    const candidates = [
      {
        url: "/api/loom/files/agent/a/inputs/assets/MIST_ROAST_主视觉海报.jpg",
        name: "MIST_ROAST_主视觉海报.jpg",
        role: "product" as const,
      },
      {
        url: "/api/loom/files/agent/a/outputs/images/lychee-oolong-poster.png",
        name: "冰酿荔枝乌龙｜夏日新品海报.png",
        role: "product" as const,
      },
    ];

    const unrelated = matchPersonalAssetForImageSlot(
      {
        slot: "deck-slide-7",
        prompt: "视觉系统与全渠道物料 海报样机展示",
        aspectRatio: "4:3",
        role: "subject",
        cutout: false,
        index: 6,
      },
      [candidates[0]!],
      new Set(),
    );
    expect(unrelated).toBeUndefined();

    const matched = matchPersonalAssetForImageSlot(
      {
        slot: "deck-slide-7",
        prompt: "冰酿荔枝乌龙 夏日新品全渠道海报物料展示",
        aspectRatio: "4:3",
        role: "subject",
        cutout: false,
        index: 6,
      },
      candidates,
      new Set(),
    );
    expect(matched?.url).toBe(candidates[1]!.url);
  });

  it("extracts and hydrates 1x1 transparent data:image/gif placeholder img slots instead of skipping them", () => {
    const html = `
      <section>
        <img
          src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="
          data-loom-image-prompt="Matte anodized aluminum studio monitor speaker, 85mm prime"
          data-loom-aspect="16:9"
        />
      </section>
    `;
    const slots = extractDeclaredImageSlotsFromHtml(html, 6);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.slot).toBe("stream-slot-1");

    const finalized = finalizeDeclaredImageSlotsInHtml(
      html,
      new Map([["stream-slot-1", "/api/files/sonicbox-hero.png"]]),
      6,
    );
    expect(finalized).toContain('<img src="/api/files/sonicbox-hero.png"');
    expect(finalized).not.toContain("R0lGODlhAQAB");
  });
});
