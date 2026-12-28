import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  formatImageSurfaceDirective,
  inspectGeneratedImageSurface,
} from "./image-surface-probe.js";

describe("image-surface-probe", () => {
  it("classifies real RGBA transparent PNG as floating-cutout", async () => {
    const alphaBuf = Buffer.alloc(64 * 64 * 4, 0);
    for (let y = 20; y < 44; y += 1) {
      for (let x = 20; x < 44; x += 1) {
        const o = (y * 64 + x) * 4;
        alphaBuf[o] = 140;
        alphaBuf[o + 1] = 90;
        alphaBuf[o + 2] = 50;
        alphaBuf[o + 3] = 255;
      }
    }
    const alphaPng = await sharp(alphaBuf, { raw: { width: 64, height: 64, channels: 4 } })
      .png()
      .toBuffer();
    const rep = await inspectGeneratedImageSurface(alphaPng, "#FAF8F4");
    expect(rep.hasRealAlpha).toBe(true);
    expect(rep.recommendedComposition).toBe("floating-cutout");
    expect(formatImageSurfaceDirective(rep, "#FAF8F4")).toContain("真透明悬浮");
  });

  it("classifies opaque matching solid ground as seamless-melt and pure white on light as multiply-blend", async () => {
    const warmJpg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 250, g: 248, b: 244 } },
    })
      .jpeg()
      .toBuffer();
    const warmRep = await inspectGeneratedImageSurface(warmJpg, "#FAF8F4");
    expect(warmRep.hasRealAlpha).toBe(false);
    expect(warmRep.recommendedComposition).toBe("seamless-melt");
    expect(formatImageSurfaceDirective(warmRep, "#FAF8F4")).toContain("四边全向融底");

    const whiteJpg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .jpeg()
      .toBuffer();
    const whiteRep = await inspectGeneratedImageSurface(whiteJpg, "#EFE7DA");
    expect(whiteRep.recommendedComposition).toBe("multiply-blend");
    expect(formatImageSurfaceDirective(whiteRep, "#EFE7DA")).toContain("正片叠底");
  });

  it("detects fake Photoshop checkerboard artifacts and refuses floating-cutout", async () => {
    const checkerBuf = Buffer.alloc(64 * 64 * 3);
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const isGrey = ((Math.floor(x / 4) + Math.floor(y / 4)) & 1) === 1;
        const v = isGrey ? 204 : 255;
        const o = (y * 64 + x) * 3;
        checkerBuf[o] = v;
        checkerBuf[o + 1] = v;
        checkerBuf[o + 2] = v;
      }
    }
    const checkerJpg = await sharp(checkerBuf, { raw: { width: 64, height: 64, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer();
    const rep = await inspectGeneratedImageSurface(checkerJpg, "#090D16");
    expect(rep.hasRealAlpha).toBe(false);
    expect(rep.hasCheckerboardArtifact).toBe(true);
    expect(rep.recommendedComposition).toBe("full-bleed-edge");
  });
});
