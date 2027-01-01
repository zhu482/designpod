import { describe, expect, it } from "vitest";
import { colorPickAt } from "./color-bar-model";
import { buildColorIndex, scoreColorIndex } from "./color-match";

const blue = colorPickAt(0.23 + (250 / 360) * 0.77);
const black = colorPickAt(0);

describe("scoreColorIndex", () => {
  const index = buildColorIndex([
    {
      palette: [
        { hex: "#1F4FD6", pct: 40 },
        { hex: "#2C5BE0", pct: 20 },
        { hex: "#F2F2F0", pct: 40 },
      ],
    },
    {
      palette: [
        { hex: "#0B0B0B", pct: 70 },
        { hex: "#1F4FD6", pct: 30 },
      ],
    },
    {
      palette: [
        { hex: "#F2F2F0", pct: 92 },
        { hex: "#1F4FD6", pct: 8 },
      ],
    },
  ]);

  it("adds up every swatch in the picked hue and drops images where it is only an accent", () => {
    expect(Array.from(scoreColorIndex(index, blue))).toEqual([
      expect.closeTo(0.6),
      expect.closeTo(0.3),
      0,
    ]);
  });

  it("keeps near-black swatches out of hue matches and in the black pick", () => {
    expect(scoreColorIndex(index, black)[1]).toBeCloseTo(0.7);
  });
});
