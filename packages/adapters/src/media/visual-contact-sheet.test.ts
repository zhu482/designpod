import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  composeSlideDualPreview,
  composeVisualContactSheet,
  extractDominantColors,
} from "./visual-contact-sheet.js";

async function makeSolidPng(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: color },
  })
    .png()
    .toBuffer();
}

describe("visual-contact-sheet", () => {
  it("extracts dominant palette and light/dark tone with zero LLM tokens", async () => {
    const darkPng = await makeSolidPng(120, 120, { r: 20, g: 30, b: 48 });
    const lightPng = await makeSolidPng(120, 120, { r: 245, g: 240, b: 230 });

    const darkRes = await extractDominantColors(darkPng);
    const lightRes = await extractDominantColors(lightPng);

    expect(darkRes?.tone).toBe("dark");
    expect(darkRes?.colors[0]?.hex).toMatch(/^#[0-9A-F]{6}$/);
    expect(lightRes?.tone).toBe("light");
    expect(lightRes?.colors[0]?.hex).toMatch(/^#[0-9A-F]{6}$/);
  });

  it("downscales a single large image to <= 768px JPEG", async () => {
    const big = await makeSolidPng(1600, 1200, { r: 180, g: 120, b: 90 });
    const sheet = await composeVisualContactSheet([{ slot: 1, label: "图片", bytes: big }]);

    expect(sheet).not.toBeNull();
    expect(sheet?.mime).toBe("image/jpeg");
    expect(sheet?.slots).toEqual([1]);
    expect(Math.max(sheet!.width, sheet!.height)).toBeLessThanOrEqual(768);
  });

  it("stitches 4 mixed assets into one labeled 2x2 contact sheet JPEG", async () => {
    const tiles = await Promise.all([
      makeSolidPng(900, 600, { r: 220, g: 80, b: 80 }),
      makeSolidPng(1280, 800, { r: 60, g: 130, b: 220 }),
      makeSolidPng(1280, 720, { r: 70, g: 170, b: 110 }),
      makeSolidPng(800, 800, { r: 230, g: 190, b: 70 }),
    ]);

    const sheet = await composeVisualContactSheet([
      { slot: 1, label: "图片", bytes: tiles[0]! },
      { slot: 2, label: "网页", bytes: tiles[1]! },
      { slot: 3, label: "幻灯片", bytes: tiles[2]! },
      { slot: 4, label: "图片", bytes: tiles[3]! },
    ]);

    expect(sheet).not.toBeNull();
    expect(sheet?.slots).toEqual([1, 2, 3, 4]);
    expect(sheet?.width).toBe(24 * 2 + 640 * 2 + 24);
    expect(sheet?.height).toBe(24 * 2 + 480 * 2 + 24);
    const meta = await sharp(sheet!.bytes).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(sheet?.width);
  });

  it("stitches slide cover and content slide side-by-side into one dual preview tile", async () => {
    const cover = await makeSolidPng(1280, 720, { r: 30, g: 30, b: 36 });
    const content = await makeSolidPng(1280, 720, { r: 248, g: 246, b: 242 });
    const dual = await composeSlideDualPreview(cover, content);

    expect(dual).not.toBeNull();
    const meta = await sharp(dual!).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(12 * 2 + 640 * 2 + 16);
    expect(meta.height).toBe(12 * 2 + 360);
  });
});
