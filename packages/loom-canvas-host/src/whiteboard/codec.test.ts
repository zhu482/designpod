import { describe, expect, it } from "vitest";
import {
  computeWhiteboardStats,
  extractWhiteboardAiContext,
  loadWhiteboardScene,
  parseReasoningFileEnvelope,
  renderWhiteboardEnvelopeFallbackDataUrl,
} from "./codec";

describe("whiteboard codec (loom-whiteboard-v3 + migrations)", () => {
  it("parses loom-whiteboard-v3, computes stats, and extracts hierarchical AI markdown", () => {
    const v3Raw = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "Architecture Board",
      updatedAt: "2026-12-08T00:00:00.000Z",
      children: [
        {
          id: "mind_root",
          type: "mind",
          isRoot: true,
          layout: "right",
          rightNodeCount: 1,
          points: [[120, 140]],
          data: { topic: { children: [{ text: "核心架构" }] } },
          children: [
            {
              id: "mind_child_1",
              type: "mind_child",
              data: { topic: { children: [{ text: "前端渲染" }] } },
              children: [
                {
                  id: "mind_leaf_1",
                  type: "mind_child",
                  data: { topic: { children: [{ text: "120FPS 视图" }] } },
                  children: [],
                },
              ],
            },
          ],
        },
        {
          id: "geo_1",
          type: "geometry",
          shape: "roundRectangle",
          angle: 0,
          opacity: 1,
          points: [
            [100, 320],
            [260, 380],
          ],
          fill: "#ffffff",
          strokeColor: "#d8dce4",
          text: { children: [{ text: "用户请求" }] },
        },
        {
          id: "geo_2",
          type: "geometry",
          shape: "diamond",
          angle: 0,
          opacity: 1,
          points: [
            [360, 310],
            [520, 390],
          ],
          fill: "#fff9f0",
          strokeColor: "#df9b55",
          text: { children: [{ text: "是否缓存命中" }] },
        },
        {
          id: "arr_1",
          type: "arrow-line",
          shape: "elbow",
          points: [
            [260, 350],
            [360, 350],
          ],
          source: { boundId: "geo_1", connection: [1, 0.5], marker: "none" },
          target: { boundId: "geo_2", connection: [0, 0.5], marker: "arrow" },
          texts: [{ text: { children: [{ text: "校验" }] }, position: 0.5 }],
          opacity: 1,
        },
        {
          id: "note_1",
          type: "geometry",
          shape: "roundRectangle",
          angle: 0,
          opacity: 1,
          points: [
            [100, 440],
            [280, 540],
          ],
          fill: "#fef9eb",
          strokeColor: "#e5c879",
          text: { children: [{ text: "关键约束：零卡顿" }] },
        },
      ],
      aiContextMarkdown: "# Architecture Board",
    });

    const parsed = parseReasoningFileEnvelope(v3Raw, "boards/arch.reasoning.json", "zh-CN");
    expect(parsed?.format).toBe("loom-whiteboard-v3");

    const loaded = loadWhiteboardScene(v3Raw, "boards/arch.reasoning.json", "zh-CN");
    expect(loaded.migratedFromLegacy).toBe(false);
    expect(loaded.children).toHaveLength(5);

    const stats = computeWhiteboardStats(loaded.children);
    expect(stats.mindmaps).toBe(1);
    expect(stats.shapes).toBe(5);
    expect(stats.connectors).toBe(1);
    expect(stats.notes).toBe(1);

    const ctx = extractWhiteboardAiContext(loaded.children, {
      title: loaded.title,
      locale: "zh-CN",
    });
    expect(ctx.markdown).toContain("## 思维导图");
    expect(ctx.markdown).toContain("- 核心架构");
    expect(ctx.markdown).toContain("  - 前端渲染");
    expect(ctx.markdown).toContain("    - 120FPS 视图");
    expect(ctx.markdown).toContain("- [节点] 用户请求");
    expect(ctx.markdown).toContain("- [判断] 是否缓存命中");
    expect(ctx.markdown).toContain("- 用户请求 --(校验)--> 是否缓存命中");
    expect(ctx.markdown).toContain("关键约束：零卡顿");
  });

  it("migrates legacy loom-whiteboard-v2 Excalidraw mindmaps, shapes, and arrows to Plait", () => {
    const v2Raw = JSON.stringify({
      format: "loom-whiteboard-v2",
      title: "Legacy V2",
      updatedAt: "2026-12-07T00:00:00.000Z",
      elements: [
        {
          id: "mm_root",
          type: "rectangle",
          x: 200,
          y: 200,
          width: 168,
          height: 48,
          customData: {
            loomMindmap: { treeId: "t1", parentId: null, role: "root", layout: "right" },
          },
        },
        { id: "t_root", type: "text", containerId: "mm_root", text: "老导图根" },
        {
          id: "mm_b1",
          type: "rectangle",
          x: 440,
          y: 200,
          width: 142,
          height: 42,
          customData: {
            loomMindmap: { treeId: "t1", parentId: "mm_root", role: "branch", order: 0 },
          },
        },
        { id: "t_b1", type: "text", containerId: "mm_b1", text: "老分支" },
        { id: "s1", type: "rectangle", x: 100, y: 400, width: 160, height: 60 },
        { id: "ts1", type: "text", containerId: "s1", text: "开始步骤" },
        { id: "s2", type: "diamond", x: 340, y: 390, width: 160, height: 80 },
        { id: "ts2", type: "text", containerId: "s2", text: "分流判断" },
        {
          id: "a1",
          type: "arrow",
          x: 260,
          y: 430,
          points: [
            [0, 0],
            [80, 0],
          ],
          elbowed: true,
          startBinding: { elementId: "s1", fixedPoint: [1, 0.5] },
          endBinding: { elementId: "s2", fixedPoint: [0, 0.5] },
        },
      ],
      aiContextMarkdown: "",
      stats: {
        notes: 0,
        mindmaps: 1,
        shapes: 4,
        connectors: 1,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    const loaded = loadWhiteboardScene(v2Raw, "boards/old.reasoning.json", "zh-CN");
    expect(loaded.migratedFromLegacy).toBe(true);
    const stats = computeWhiteboardStats(loaded.children);
    expect(stats.mindmaps).toBe(1);
    expect(stats.connectors).toBe(1);

    const ctx = extractWhiteboardAiContext(loaded.children, { locale: "zh-CN" });
    expect(ctx.markdown).toContain("- 老导图根");
    expect(ctx.markdown).toContain("  - 老分支");
    expect(ctx.markdown).toContain("- 开始步骤 --> 分流判断");
  });

  it("migrates legacy loom-reasoning-v1 BlockSuite snapshots cleanly", () => {
    const v1Raw = JSON.stringify({
      format: "loom-reasoning-v1",
      title: "BlockSuite Old",
      updatedAt: "2026-12-01T00:00:00.000Z",
      snapshot: {
        blocks: {
          children: [
            {
              "sys:flavour": "affine:surface",
              "prop:elements": {
                value: {
                  el1: {
                    id: "el1",
                    type: "shape",
                    shapeType: "rect",
                    xywh: "[50,60,180,70]",
                    text: "旧节点",
                  },
                },
              },
            },
            {
              "sys:flavour": "affine:note",
              "prop:xywh": "[300,60,200,100]",
              children: [{ "prop:text": [{ insert: "旧便签内容" }] }],
            },
          ],
        },
      },
      aiContextMarkdown: "",
      stats: {
        notes: 1,
        mindmaps: 0,
        shapes: 1,
        connectors: 0,
        frames: 0,
        links: 0,
        attachments: 0,
        drawings: 0,
      },
    });

    const loaded = loadWhiteboardScene(v1Raw, "boards/bs.reasoning.json", "zh-CN");
    expect(loaded.migratedFromLegacy).toBe(true);
    const ctx = extractWhiteboardAiContext(loaded.children, { locale: "zh-CN" });
    expect(ctx.markdown).toContain("旧节点");
    expect(ctx.markdown).toContain("旧便签内容");
  });

  it("renders crisp vector SVG previews for v3 diagrams including edge labels and dark theme", () => {
    const raw = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "述职逻辑图",
      updatedAt: "2026-12-18T00:00:00.000Z",
      children: [
        {
          id: "n1",
          type: "geometry",
          shape: "roundRectangle",
          points: [
            [100, 100],
            [280, 170],
          ],
          fill: "#ffffff",
          strokeColor: "#18181b",
          strokeWidth: 2,
          text: {
            type: "paragraph",
            align: "center",
            children: [{ text: "上半年打样\n", bold: true }, { text: "0到1跑通闭环" }],
          },
        },
        {
          id: "n2",
          type: "geometry",
          shape: "diamond",
          points: [
            [360, 100],
            [480, 170],
          ],
          fill: "#ffffff",
          strokeColor: "#e5e5e4",
          text: { children: [{ text: "是否复用？" }] },
        },
        {
          id: "e1",
          type: "arrow-line",
          shape: "curve",
          strokeColor: "#78716c",
          source: { boundId: "n1", connection: [1, 0.5] },
          target: { boundId: "n2", connection: [0, 0.5] },
          points: [
            [280, 135],
            [360, 175],
          ],
          texts: [{ text: { children: [{ text: "验证通过" }] }, position: 0.5 }],
        },
        {
          id: "e2",
          type: "arrow-line",
          shape: "elbow",
          strokeColor: "#18181b",
          points: [
            [280, 150],
            [320, 150],
            [320, 220],
            [360, 220],
          ],
        },
        {
          id: "m1",
          type: "mind",
          isRoot: true,
          points: [[600, 120]],
          data: { topic: { children: [{ text: "导图根" }] } },
          children: [
            {
              id: "m2",
              data: { topic: { children: [{ text: "分支一" }] } },
              children: [],
            },
          ],
        },
      ],
    });

    const envelope = parseReasoningFileEnvelope(raw, "outputs/whiteboards/review.reasoning.json");
    const lightUrl = renderWhiteboardEnvelopeFallbackDataUrl(envelope, false);
    expect(lightUrl).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    const decodedLight = decodeURIComponent(lightUrl!.split(",")[1]!);
    expect(decodedLight).toContain("上半年打样");
    expect(decodedLight).toContain("0到1跑通闭环");
    expect(decodedLight).toContain("是否复用？");
    expect(decodedLight).toContain("验证通过");
    expect(decodedLight).toContain("<polygon");
    // Smooth cubic Bézier curves for curve arrows & mindmap branches, and rounded Q corners for elbows
    expect(decodedLight).toMatch(/<path d="M [^"]+ C /);
    expect(decodedLight).toMatch(/<path d="M [^"]+ Q /);
    expect(decodedLight).not.toContain("<polyline");

    const darkUrl = renderWhiteboardEnvelopeFallbackDataUrl(envelope, true);
    expect(darkUrl).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    const decodedDark = decodeURIComponent(darkUrl!.split(",")[1]!);
    expect(decodedDark).toContain("#18191d");
    expect(decodedDark).toContain("#202228");

    // When studio previewSvg is embedded on v3 envelope, light preview uses it directly
    const withStudioSvg = parseReasoningFileEnvelope(
      JSON.stringify({
        format: "loom-whiteboard-v3",
        title: "Studio Diagram",
        children: [],
        previewSvg: '<svg xmlns="http://www.w3.org/2000/svg" data-diagram="architecture"></svg>',
      }),
      "outputs/whiteboards/studio.reasoning.json",
    );
    const studioUrl = renderWhiteboardEnvelopeFallbackDataUrl(withStudioSvg, false);
    expect(decodeURIComponent(studioUrl!.split(",")[1]!)).toContain('data-diagram="architecture"');
  });

  it("aligns multi-level mindmap branches cleanly to child centers and sizes boxes for long CJK labels", () => {
    const raw = JSON.stringify({
      format: "loom-whiteboard-v3",
      title: "夏日新品全案思维导图",
      children: [
        {
          id: "root",
          type: "mind",
          isRoot: true,
          points: [[100, 100]],
          data: { topic: { children: [{ text: "夏日新品全案思维导图" }] } },
          children: [
            {
              id: "b1",
              data: { topic: { children: [{ text: "产品与风味配方" }] } },
              children: [
                {
                  id: "l1",
                  data: { topic: { children: [{ text: "28% 鲜荔枝原汁 × 72% 乌龙茶底" }] } },
                  children: [],
                },
                {
                  id: "l2",
                  data: { topic: { children: [{ text: "4℃ 冷藏 · 30分钟最佳赏味" }] } },
                  children: [],
                },
              ],
            },
            {
              id: "b2",
              data: { topic: { children: [{ text: "视觉与渠道矩阵" }] } },
              children: [
                {
                  id: "l3",
                  data: { topic: { children: [{ text: "晴空蓝主视觉" }] } },
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });
    const env = parseReasoningFileEnvelope(raw, "outputs/whiteboards/mind.reasoning.json");
    const svgUrl = renderWhiteboardEnvelopeFallbackDataUrl(env, false);
    expect(svgUrl).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    const svg = decodeURIComponent(svgUrl!.split(",")[1]!);

    // Every mindmap connector starts at parent right edge and ends at exact child center Y
    const rects = [
      ...svg.matchAll(/<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/g),
    ].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      w: Number(m[3]),
      h: Number(m[4]),
      cy: Number(m[2]) + Number(m[4]) / 2,
    }));
    // Long CJK label expands box width well beyond old hardcoded 128px limit
    expect(Math.max(...rects.map((r) => r.w))).toBeGreaterThan(200);

    const curves = [
      ...svg.matchAll(/<path d="M ([\d.-]+) ([\d.-]+) C [^,]+, [^,]+, ([\d.-]+) ([\d.-]+)"/g),
    ];
    expect(curves.length).toBe(5);
    for (const c of curves) {
      const endX = Number(c[3]);
      const endY = Number(c[4]);
      const hitsChild = rects.some((r) => Math.abs(r.x - endX) < 1 && Math.abs(r.cy - endY) < 1);
      expect(hitsChild).toBe(true);
    }
  });
});
