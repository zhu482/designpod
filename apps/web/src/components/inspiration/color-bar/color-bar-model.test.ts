import { describe, expect, it } from "vitest";
import { colorBarRgb, colorPickAt } from "./color-bar-model";

describe("colorPickAt", () => {
  it("maps the left run from black to white", () => {
    expect(colorPickAt(0).name).toBe("black");
    expect(colorPickAt(0.09).name).toBe("gray");
    expect(colorPickAt(0.17).name).toBe("white");
  });

  it("snaps the white-to-hue blend to the nearer end", () => {
    expect(colorPickAt(0.19).name).toBe("white");
    expect(colorPickAt(0.22).hex).toBe(colorPickAt(0.2301).hex);
  });

  it("names hues by where they sit on the bar", () => {
    const hueAt = (deg: number) => colorPickAt(0.23 + (deg / 360) * 0.77);
    expect(hueAt(60).name).toBe("orange");
    expect(hueAt(100).name).toBe("yellow");
    expect(hueAt(250).name).toBe("blue");
  });

  it("searches for exactly the color painted at that position", () => {
    for (const p of [0, 0.1, 0.4, 0.75, 1]) {
      const [r, g, b] = colorBarRgb(p);
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      expect(colorPickAt(p).hex).toBe(hex.toUpperCase());
    }
  });
});
