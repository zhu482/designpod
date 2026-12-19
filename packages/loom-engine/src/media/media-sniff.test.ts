import { describe, expect, it } from "vitest";
import { isPngBytes, sniffImageExt, sniffVideoExt } from "./media-sniff";

describe("media-sniff", () => {
  it("detects PNG, JPEG, and WebP headers accurately", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const webp = Buffer.from("RIFF1234WEBP", "ascii");

    expect(isPngBytes(png)).toBe(true);
    expect(isPngBytes(jpg)).toBe(false);
    expect(sniffImageExt(png)).toBe(".png");
    expect(sniffImageExt(jpg)).toBe(".jpg");
    expect(sniffImageExt(webp)).toBe(".webp");
  });

  it("detects MP4, QuickTime MOV, and WebM video headers", () => {
    const mp4 = Buffer.from("\x00\x00\x00\x20ftypisom", "binary");
    const mov = Buffer.from("\x00\x00\x00\x20ftypqt  ", "binary");
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f]);

    expect(sniffVideoExt(mp4)).toBe(".mp4");
    expect(sniffVideoExt(mov)).toBe(".mov");
    expect(sniffVideoExt(webm)).toBe(".webm");
  });
});
