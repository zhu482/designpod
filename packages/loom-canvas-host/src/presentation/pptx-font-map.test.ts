import { describe, expect, it } from "vitest";
import { resolvePptxFonts } from "./pptx-font-map";

describe("resolvePptxFonts", () => {
  it("strips Variable suffix for PowerPoint Latin faces and keeps style-matched CJK fallbacks", () => {
    expect(
      resolvePptxFonts('"Playfair Display Variable", "KingHwaOldSong", Georgia, serif'),
    ).toEqual({ latin: "Playfair Display", ea: "Songti SC" });

    expect(resolvePptxFonts('"Fraunces Variable", "LXGW WenKai", "Kaiti SC", serif')).toEqual({
      latin: "Fraunces",
      ea: "Kaiti SC",
    });

    expect(
      resolvePptxFonts('"Geist Variable", "LXGW Neo XiHei", "PingFang SC", sans-serif'),
    ).toEqual({ latin: "Geist", ea: "PingFang SC" });

    expect(resolvePptxFonts("system-ui, -apple-system, sans-serif")).toEqual({
      latin: "PingFang SC",
      ea: "PingFang SC",
    });
  });
});
