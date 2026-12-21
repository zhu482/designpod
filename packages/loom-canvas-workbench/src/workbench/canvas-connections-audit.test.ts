import { describe, expect, it } from "vitest";
import {
  canvasConnectionError,
  isDataFlowCanvasEdge,
  isProvenanceCanvasEdge,
  isStructuralCanvasEdge,
  resolveCanvasEdgeKind,
} from "./canvas-edge-rules";
import {
  classifyCanvasAttachmentMedia,
  extractReadableCanvasAttachmentText,
  linkedAttachmentsByTarget,
  mergeCanvasAttachments,
  resolveCanvasSourceAttachments,
} from "./canvas-linked-attachments";
import {
  excludedCanvasDownstreamKinds,
  isCanvasNodeConnectionAllowed,
} from "./canvas-node-catalog";
import { deriveImageLineage } from "./image-generation-lineage";

describe("extractReadableCanvasAttachmentText", () => {
  it("strips scripts/styles/tags from large HTML webpages and preserves readable copy", () => {
    const bigCss = `.hero { color: #141518; }\n`.repeat(2_000);
    const html = `<!doctype html><html><head><title>产品发布页</title><style>${bigCss}</style><script>console.log('noise')</script></head><body><h1>Loom 视觉工作台</h1><p>把灵感变成作品。</p></body></html>`;
    expect(html.length).toBeGreaterThan(24_000);

    const extracted = extractReadableCanvasAttachmentText(
      html,
      "text/html",
      "pages/launch.html",
      4_000,
    );
    expect(extracted).toContain("产品发布页");
    expect(extracted).toContain("Loom 视觉工作台");
    expect(extracted).toContain("把灵感变成作品。");
    expect(extracted).not.toContain("console.log");
    expect(extracted).not.toContain(".hero");
  });

  it("extracts human-readable notes from whiteboard .reasoning.json without raw coordinates", () => {
    const whiteboard = JSON.stringify({
      version: 2,
      elements: [
        { id: "el-1", x: 120, y: 240, strokeColor: "#141518", text: "第一幕：雨夜站台" },
        { id: "el-2", x: 300, y: 240, label: "第二幕：旧相机线索" },
      ],
    });
    const extracted = extractReadableCanvasAttachmentText(
      whiteboard,
      "application/json",
      "canvas-sketch-1.reasoning.json",
    );
    expect(extracted).toContain("第一幕：雨夜站台");
    expect(extracted).toContain("第二幕：旧相机线索");
    expect(extracted).not.toContain('"x"');
    expect(extracted).not.toContain("#141518");
  });
});

describe("canvas connection rules", () => {
  it("allows text, webpages, sketches, images, videos, audio, and clips into the unified timeline card", () => {
    expect(isCanvasNodeConnectionAllowed("image", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("video", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("audio", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("clip", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("text", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("page", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("sketch", "clip")).toBe(true);
    expect(excludedCanvasDownstreamKinds("text")).not.toContain("clip");
  });

  it("rejects incoming links into pure source nodes (sketch, browser, design-system) and storyboard -> storyboard", () => {
    expect(canvasConnectionError({ source: "t1", target: "s1" }, [], "text", "sketch")).toContain(
      "白板卡片暂不支持连入上游内容",
    );
    expect(canvasConnectionError({ source: "t1", target: "b1" }, [], "text", "browser")).toContain(
      "浏览器卡片暂不支持连入上游内容",
    );
    expect(
      canvasConnectionError({ source: "t1", target: "ds1" }, [], "text", "design-system"),
    ).toContain("设计规范卡暂不支持连入上游内容");
    expect(
      canvasConnectionError({ source: "sb1", target: "sb2" }, [], "storyboard", "storyboard"),
    ).toContain("镜头脚本暂不支持连入另一张镜头脚本");
  });

  it("allows connecting images and text into storyboard, image, video, and webpage cards", () => {
    expect(isCanvasNodeConnectionAllowed("image", "storyboard")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("text", "image")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("text", "video")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("sketch", "text")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("browser", "page")).toBe(true);
  });

  it("surfaces a clear validation error when a clip node changed after its last export", () => {
    const attachments = resolveCanvasSourceAttachments({
      sourceNodeId: "clip-1",
      basicNodes: [
        {
          id: "clip-1",
          kind: "clip",
          title: "成片剪辑",
          projectFilePath: "exports/clip-1.mp4",
          clipExportKey: "old-key",
          clipTimeline: {
            version: 1,
            clips: [],
            playhead: 0,
          },
        },
      ],
      images: [],
    });
    expect(attachments).toHaveLength(1);
    expect(attachments[0]?.validationError).toContain("请先重新导出视频");
  });
});

describe("unified 3-kind edge taxonomy & media classification", () => {
  it("classifies data, provenance, and structural edges consistently including legacy flags", () => {
    const dataEdge = { id: "e-a-b" };
    const provEdge = {
      id: "edge-browser-img",
      data: { edgeKind: "provenance", skipSourceContext: true },
    };
    const legacyProvEdge = { id: "e-legacy-skip", data: { skipSourceContext: true } };
    const legacyBrowserEdge = { id: "edge-basic-browser-abc-img-1" };
    const structEdge = { id: "chain-storyboard-1" };

    expect(resolveCanvasEdgeKind(dataEdge)).toBe("data");
    expect(isDataFlowCanvasEdge(dataEdge)).toBe(true);
    expect(resolveCanvasEdgeKind(provEdge)).toBe("provenance");
    expect(isProvenanceCanvasEdge(provEdge)).toBe(true);
    expect(resolveCanvasEdgeKind(legacyProvEdge)).toBe("provenance");
    expect(resolveCanvasEdgeKind(legacyBrowserEdge)).toBe("provenance");
    expect(resolveCanvasEdgeKind(structEdge)).toBe("structural");
    expect(isStructuralCanvasEdge(structEdge)).toBe(true);
  });

  it("never passes upstream attachments over provenance, structural, or paused edges", () => {
    const result = linkedAttachmentsByTarget({
      edges: [
        { id: "e-data", source: "t1", target: "target-data" },
        {
          id: "e-prov",
          source: "t1",
          target: "target-prov",
          data: { edgeKind: "provenance", skipSourceContext: true },
        },
        { id: "chain-1", source: "t1", target: "target-struct" },
        { id: "e-paused", source: "t1", target: "target-paused", data: { paused: true } },
      ],
      basicNodes: [{ id: "t1", kind: "text", title: "文案", text: "测试内容" }],
      images: [],
    });

    expect(result.get("target-data")).toHaveLength(1);
    expect(result.get("target-prov")).toBeUndefined();
    expect(result.get("target-struct")).toBeUndefined();
    expect(result.get("target-paused")).toBeUndefined();
  });

  it("classifies binary video/audio separately from text so they are never read as plain text", () => {
    expect(classifyCanvasAttachmentMedia({ mimeType: "video/mp4", path: "videos/demo.mp4" })).toBe(
      "video",
    );
    expect(classifyCanvasAttachmentMedia({ mimeType: "", path: "clips/cut.mov" })).toBe("video");
    expect(classifyCanvasAttachmentMedia({ mimeType: "audio/mpeg", path: "audio/bgm.mp3" })).toBe(
      "audio",
    );
    expect(classifyCanvasAttachmentMedia({ mimeType: "image/png", path: "images/hero.png" })).toBe(
      "image",
    );
    expect(
      classifyCanvasAttachmentMedia({ mimeType: "text/markdown", path: "docs/brief.md" }),
    ).toBe("text");
  });

  it("derives provenance edges for all image derivatives (cutout, annotated, and generated follow-ups)", () => {
    const lineage = deriveImageLineage({
      images: [
        { id: "img-1" },
        { id: "cutout-1", parentImageId: "img-1", assetKind: "cutout" },
        { id: "img-annotated-1", parentImageId: "img-1" },
        { id: "img-child-1", parentImageId: "img-1", assetKind: "generated" },
      ],
    });
    const byTarget = new Map(lineage.edges.map((e) => [e.target, e]));
    expect(byTarget.get("cutout-1")?.data).toEqual({
      edgeKind: "provenance",
      skipSourceContext: true,
    });
    expect(byTarget.get("img-annotated-1")?.data).toEqual({
      edgeKind: "provenance",
      skipSourceContext: true,
    });
    expect(byTarget.get("img-child-1")?.data).toEqual({
      edgeKind: "provenance",
      skipSourceContext: true,
    });
  });

  it("merges linked and local attachments cleanly with linked precedence", () => {
    const merged = mergeCanvasAttachments(
      [
        {
          sourceNodeId: "src-1",
          name: "shared.png",
          path: "inputs/shared.png",
          mimeType: "image/png",
          size: 100,
        },
      ],
      [
        {
          sourceNodeId: "",
          name: "shared.png",
          path: "inputs/shared.png",
          mimeType: "image/png",
          size: 100,
        },
        {
          sourceNodeId: "",
          name: "extra.md",
          path: "inputs/extra.md",
          mimeType: "text/markdown",
          size: 50,
        },
      ],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]?.sourceNodeId).toBe("src-1");
    expect(merged[1]?.sourceNodeId).toBe("");
    expect(merged[1]?.path).toBe("inputs/extra.md");
  });
});
