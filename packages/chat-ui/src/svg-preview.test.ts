import { describe, expect, it } from "vitest";
import {
  buildSvgImageDataUrl,
  isDiagramSvgDocument,
  isPreviewableSvgDocument,
  isSvgDiagramFence,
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

  it("distinguishes architecture diagram SVGs from standalone icons", () => {
    expect(isSvgPreviewFence("diagram")).toBe(true);
    expect(isSvgDiagramFence("diagram")).toBe(true);
    expect(isSvgDiagramFence("svg")).toBe(false);

    const explicitDiagram =
      '<svg data-diagram="architecture" viewBox="0 0 800 320"><rect width="120" height="48"/><text>开始</text></svg>';
    expect(isDiagramSvgDocument(explicitDiagram, "svg")).toBe(true);

    const heuristicDiagram =
      '<svg viewBox="0 0 920 380"><defs><marker id="arr"></marker></defs><rect x="20" y="20" width="120" height="50"/><text>输入</text><text>处理</text><text>输出</text><path d="M140 45 C180 45 200 45 240 45" marker-end="url(#arr)"/></svg>';
    expect(isDiagramSvgDocument(heuristicDiagram, "svg")).toBe(true);

    const smallIcon =
      '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M8 12l3 3 5-5"/></svg>';
    expect(isDiagramSvgDocument(smallIcon, "svg")).toBe(false);
  });
});
