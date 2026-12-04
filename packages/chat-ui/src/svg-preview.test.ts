import { describe, expect, it } from "vitest";
import {
  buildSvgImageDataUrl,
  isPreviewableSvgDocument,
  isSvgPreviewFence,
  normalizeAndSanitizeSvg,
  parseSvgDimensions,
} from "./svg-preview";

describe("svg-preview", () => {
  it("detects svg fenced code block languages", () => {
    expect(isSvgPreviewFence("svg")).toBe(true);
    expect(isSvgPreviewFence("SVG")).toBe(true);
    expect(isSvgPreviewFence("xml+svg")).toBe(true);
    expect(isSvgPreviewFence("image/svg+xml")).toBe(true);
    expect(isSvgPreviewFence("html")).toBe(false);
    expect(isSvgPreviewFence("tsx")).toBe(false);
  });

  it("checks minimum complete svg structure before previewing", () => {
    expect(isPreviewableSvgDocument("<svg></svg>")).toBe(false);
    expect(
      isPreviewableSvgDocument('<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>'),
    ).toBe(true);
    expect(isPreviewableSvgDocument('<svg viewBox="0 0 24 24"><circle cx="12"')).toBe(false);
  });

  it("injects xmlns and strips active XSS payloads", () => {
    const dirty =
      '<?xml version="1.0"?><svg viewBox="0 0 32 32" onload="alert(1)"><script>alert(2)</script><foreignObject><div>x</div></foreignObject><a href="javascript:alert(3)"><circle cx="16" cy="16" r="10" onclick="hack()"/></a></svg>';
    const clean = normalizeAndSanitizeSvg(dirty)!;
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("<foreignObject");
    expect(clean).not.toContain("onload=");
    expect(clean).not.toContain("onclick=");
    expect(clean).not.toContain("javascript:");

    const dataUrl = buildSvgImageDataUrl(dirty)!;
    expect(dataUrl.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(dataUrl)).not.toContain("<script");
  });

  it("parses dimensions from width/height, viewBox, or default fallback", () => {
    expect(parseSvgDimensions('<svg width="120" height="80"></svg>')).toEqual({
      width: 120,
      height: 80,
    });
    expect(parseSvgDimensions('<svg viewBox="0 0 200 100"></svg>')).toEqual({
      width: 200,
      height: 100,
    });
    expect(parseSvgDimensions("<svg></svg>")).toEqual({ width: 512, height: 512 });
  });
});
