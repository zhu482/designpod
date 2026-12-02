import { describe, expect, it } from "vitest";
import { canvasConnectionError } from "./canvas-edge-rules";
import {
  extractReadableCanvasAttachmentText,
  resolveCanvasSourceAttachments,
} from "./canvas-linked-attachments";
import {
  excludedCanvasDownstreamKinds,
  isCanvasNodeConnectionAllowed,
} from "./canvas-node-catalog";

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
  it("allows media sources into clip and rejects non-media sources with a clear reason", () => {
    expect(isCanvasNodeConnectionAllowed("image", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("video", "clip")).toBe(true);
    expect(isCanvasNodeConnectionAllowed("clip", "clip")).toBe(true);

    const err = canvasConnectionError({ source: "t1", target: "c1" }, [], "text", "clip");
    expect(err).toContain("剪辑时间线仅支持连入图片、视频或剪辑成片");
    expect(excludedCanvasDownstreamKinds("text")).toContain("clip");
  });

  it("rejects incoming links into pure source nodes (sketch, browser) and storyboard -> storyboard", () => {
    expect(canvasConnectionError({ source: "t1", target: "s1" }, [], "text", "sketch")).toContain(
      "白板卡片暂不支持连入上游内容",
    );
    expect(canvasConnectionError({ source: "t1", target: "b1" }, [], "text", "browser")).toContain(
      "浏览器卡片暂不支持连入上游内容",
    );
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
