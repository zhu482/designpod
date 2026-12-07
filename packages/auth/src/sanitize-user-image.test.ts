import { describe, expect, it } from "vitest";
import { sanitizeUserImage } from "./index.js";

describe("sanitizeUserImage", () => {
  it("normalizes null and blank strings to null", () => {
    expect(sanitizeUserImage(null)).toBeNull();
    expect(sanitizeUserImage("")).toBeNull();
    expect(sanitizeUserImage("   ")).toBeNull();
  });

  it("accepts https URLs and compact raster data URLs", () => {
    expect(sanitizeUserImage("https://cdn.example.com/u/1.png")).toBe(
      "https://cdn.example.com/u/1.png",
    );
    const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    expect(sanitizeUserImage(pngDataUrl)).toBe(pngDataUrl);
  });

  it("rejects svg data URLs, non-https protocols, and oversized payloads", () => {
    expect(() =>
      sanitizeUserImage("data:image/svg+xml;base64,PHN2Zy8+"),
    ).toThrow("Invalid avatar image");
    expect(() => sanitizeUserImage("javascript:alert(1)")).toThrow("Invalid avatar image");
    expect(() => sanitizeUserImage("http://example.com/a.png")).toThrow("Invalid avatar image");
    expect(() =>
      sanitizeUserImage(`data:image/png;base64,${"A".repeat(65_000)}`),
    ).toThrow("Invalid avatar image");
  });
});
