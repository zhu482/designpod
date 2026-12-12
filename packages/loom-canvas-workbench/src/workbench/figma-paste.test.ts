import {
  decodeLoomFigmaImportResult,
  extractFigmaClipboardPayload,
  parseFigmaShareUrl,
} from "@designpod/canvas-contracts";
import { describe, expect, it } from "vitest";
import { classifyImportableFile } from "./canvas-file-import";
import { resolveCanvasSourceAttachments } from "./canvas-linked-attachments";
import {
  buildFigmaSyncUrl,
  computeFigmaCardSize,
  resolveNodeFigmaSource,
} from "./figma-canvas-card";

describe("Figma forward-paste contracts & file drop classification", () => {
  it("classifies .fig, .jam, and .deck archives under the figma modality for direct canvas drop", () => {
    expect(classifyImportableFile("", "design-system.fig")).toBe("figma");
    expect(classifyImportableFile("application/octet-stream", "brainstorm.JAM")).toBe("figma");
    expect(classifyImportableFile("", "quarterly-review.deck")).toBe("figma");
    expect(classifyImportableFile("text/html", "landing.html")).toBe("page");
  });

  it("extracts Figma clipboard HTML payloads and decodes upgraded LoomFigmaImportResult fields", () => {
    const rawMeta = btoa(JSON.stringify({ fileKey: "fk-design-1", pasteID: 7, dataType: "scene" }));
    const rawKiwi = btoa("fig-kiwi-binary-payload");
    const html = `<!--(figmeta)${rawMeta}--><!--(figma)${rawKiwi}-->`;

    const extracted = extractFigmaClipboardPayload(html);
    expect(extracted).toMatchObject({
      fileKey: "fk-design-1",
      pasteID: 7,
      dataType: "scene",
      bufferBase64: rawKiwi,
    });

    const escapedHtml = `<meta charset="utf-8"><div><span data-metadata="&lt;!--(figmeta)${rawMeta}(/figmeta)--&gt;"></span><span data-buffer="&lt;!--(figma)${rawKiwi}(/figma)--&gt;"></span></div>`;
    const extractedEscaped = extractFigmaClipboardPayload(escapedHtml);
    expect(extractedEscaped).toMatchObject({
      fileKey: "fk-design-1",
      pasteID: 7,
      dataType: "scene",
      bufferBase64: rawKiwi,
    });

    const decoded = decodeLoomFigmaImportResult({
      snapshotDir: "figma/Hero",
      contextPath: "figma/Hero/DESIGN-context.md",
      previewHtmlPath: "figma/Hero/preview.html",
      frameSize: { width: 1280, height: 720 },
      designSystemMarkdown: "# Hero Design System",
      source: "clipboard",
      label: "Hero",
      files: ["figma/Hero/preview.html", "figma/Hero/DESIGN.md"],
      inventory: {
        decoded: true,
        format: "fig",
        nodeCount: 12,
        pageCount: 1,
        frameCount: 2,
        componentCount: 1,
        colors: ["#0F172A"],
        fonts: [],
        assetCount: 0,
        hasThumbnail: false,
        warnings: [],
      },
      suggestedPrompt: "Implement Hero",
    });

    expect(decoded.previewHtmlPath).toBe("figma/Hero/preview.html");
    expect(decoded.frameSize).toEqual({ width: 1280, height: 720 });
    expect(decoded.designSystemMarkdown).toBe("# Hero Design System");
    expect(decoded.source).toBe("clipboard");
  });

  it("parses Figma share URLs with node-id normalization cleanly", () => {
    const url = parseFigmaShareUrl("https://www.figma.com/design/Key123/App?node-id=42-108");
    expect(url).toEqual({
      valid: true,
      kind: "design",
      fileKey: "Key123",
      nodeId: "42:108",
      normalizedUrl: "https://www.figma.com/design/Key123/App?node-id=42-108",
    });
  });

  it("delivers DESIGN.md and context attachments instead of raw SVG preview when wiring a Figma card downstream", () => {
    const attachments = resolveCanvasSourceAttachments({
      sourceNodeId: "figma-card-1",
      basicNodes: [
        {
          id: "figma-card-1",
          kind: "page",
          title: "Duet IDE",
          projectFilePath: "figma/Duet-IDE/preview.html",
          figmaSource: {
            snapshotDir: "figma/Duet-IDE",
            contextPath: "figma/Duet-IDE/DESIGN-context.md",
            designSystemPath: "figma/Duet-IDE/DESIGN.md",
            thumbnailPath: "figma/Duet-IDE/thumbnail.png",
            fileKey: "Key123",
            nodeId: "42:108",
          },
        },
      ],
      images: [],
    });

    expect(attachments.map((a) => a.path)).toEqual([
      "figma/Duet-IDE/DESIGN.md",
      "figma/Duet-IDE/DESIGN-context.md",
      "figma/Duet-IDE/thumbnail.png",
    ]);
    expect(attachments.some((a) => a.path.endsWith("preview.html"))).toBe(false);

    const inferred = resolveNodeFigmaSource({ projectFilePath: "figma/Legacy-Card/preview.html" });
    expect(inferred).toEqual({
      snapshotDir: "figma/Legacy-Card",
      contextPath: "figma/Legacy-Card/DESIGN-context.md",
      designSystemPath: "figma/Legacy-Card/DESIGN.md",
    });
    expect(
      buildFigmaSyncUrl({
        snapshotDir: "figma/A",
        contextPath: "figma/A/DESIGN-context.md",
        fileKey: "Key123",
        nodeId: "42:108",
      }),
    ).toBe("https://www.figma.com/design/Key123/design?node-id=42-108");
    expect(computeFigmaCardSize({ width: 1440, height: 900 })).toEqual({ width: 640, height: 400 });
  });
});
