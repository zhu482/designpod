import { describe, expect, it } from "vitest";
import {
  buildFallbackVisualBrief,
  normalizeCanvasCardKind,
  parseVisualBriefData,
  resolveCanvasCardKindLabel,
  serializeVisualBriefSummary,
} from "./index.js";

describe("visual-brief contract", () => {
  it("normalizes brief aliases and labels in canvas-card-meta", () => {
    expect(normalizeCanvasCardKind("brief")).toBe("brief");
    expect(normalizeCanvasCardKind("visual-brief")).toBe("brief");
    expect(normalizeCanvasCardKind("visual_brief")).toBe("brief");
    expect(resolveCanvasCardKindLabel("brief", "zh-CN")).toBe("视觉简报");
    expect(resolveCanvasCardKindLabel("brief", "en-US")).toBe("Visual Brief");
  });

  it("parses all 7 block types and 5 diagram presets from object or fenced JSON", () => {
    const raw = `\`\`\`json
{
  "template": "video-direction",
  "blocks": [
    { "type": "header", "eyebrow": "视频定调", "headline": "前 3 秒钩子", "subtitle": "反差开场", "chips": ["9:16", "30s"] },
    { "type": "metrics", "items": [{ "label": "总时长", "value": "30s" }] },
    { "type": "diagram", "preset": "curve", "points": [{ "label": "钩子", "time": "0-3s", "level": 80 }, { "label": "高潮", "time": "12s", "level": 0.95 }] },
    { "type": "diagram", "preset": "flow", "steps": [{ "title": "摸底" }, { "title": "分镜", "highlight": true }] },
    { "type": "diagram", "preset": "layers", "layers": [{ "label": "表现层", "items": ["画布卡片"] }] },
    { "type": "diagram", "preset": "timeline", "milestones": [{ "tag": "M1", "title": "定调" }] },
    { "type": "diagram", "preset": "matrix", "quadrants": [{ "title": "优先", "items": ["视觉简报"] }] },
    { "type": "moodboard", "typography": "无衬线大字", "swatches": ["#f5f5f7", { "hex": "#141", "name": "深墨" }], "references": [{ "title": "日光", "tone": "daylight" }] },
    { "type": "beats", "items": [{ "line": "开场对比", "duration": 3, "tag": "网页动效", "flow": "左滑" }] },
    { "type": "compare", "columns": ["项", "值"], "rows": [["载体", "简报卡"]], "highlightCol": 1 },
    { "type": "actions", "options": ["方案 A", { "id": "b", "label": "方案 B" }], "primary": { "label": "确认" } }
  ]
}
\`\`\``;
    const parsed = parseVisualBriefData(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.template).toBe("video-direction");
    expect(parsed?.blocks).toHaveLength(11);
    const curve = parsed?.blocks[2];
    expect(curve?.type === "diagram" && curve.preset === "curve" && curve.points[0]?.level).toBe(
      0.8,
    );
    const summary = serializeVisualBriefSummary(parsed!);
    expect(summary).toContain("# 前 3 秒钩子");
    expect(summary).toContain("总时长: 30s");
    expect(summary).toContain("0-3s 钩子(80%)");
    expect(summary).toContain("摸底 → 分镜");
    expect(summary).toContain("01 [3s · 网页动效] 开场对比 → 左滑");
    expect(summary).toContain("| 载体 | 简报卡 |");
  });

  it("supports compact shorthand payloads and plain text fallback", () => {
    const shorthand = parseVisualBriefData({
      headline: "架构速览",
      curve: [
        { label: "起", level: 0.4 },
        { label: "合", level: 0.9 },
      ],
      shots: ["第一镜", "第二镜"],
    });
    expect(shorthand?.blocks.map((b) => b.type)).toEqual(["header", "diagram", "beats"]);

    const fallback = buildFallbackVisualBrief("标题", "正文说明");
    expect(fallback.blocks[0]).toEqual({
      type: "header",
      headline: "标题",
      subtitle: "正文说明",
    });
  });

  it("enforces video-plan 4-part contract, normalizes choices, parses AV beats, and strips bloat", () => {
    const parsed = parseVisualBriefData({
      template: "video-plan",
      blocks: [
        {
          type: "header",
          headline: "30 秒现萃一杯",
          subtitle: "通勤早高峰按下即萃，单手不烫手。",
          chips: ["9:16", "重复标签"],
        },
        {
          type: "fields",
          items: [
            {
              id: "ratio",
              label: "尺寸比例",
              value: "16:9 横屏（1920×1080 官网首屏）",
              choices: ["9:16 竖屏", "16:9 横屏"],
            },
            { id: "music", label: "音乐风格", value: "轻快 Lo-Fi，保留按键声", editable: true },
          ],
        },
        { type: "diagram", preset: "curve", points: [{ label: "钩子", level: 0.9 }] },
        { type: "metrics", items: [{ label: "完播率", value: "≤2s" }] },
        {
          type: "moodboard",
          typography: "无衬线",
          swatches: [{ hex: "#111111", name: "黑" }],
          references: [{ title: "占位", tone: "dark" }],
        },
        {
          type: "beats",
          items: [
            {
              code: "01",
              time: "0:00–0:03",
              duration: "3s",
              camera: "微距推镜",
              tag: "实景",
              visual: "晨光台面上，拇指按下顶盖金属键，边缘闪过一道冷白高光。",
              caption: "无字开场",
              audio: "清脆机械咔哒声，鼓点起拍",
              transition: "硬切",
            },
          ],
        },
        {
          type: "actions",
          secondary: { label: "修改策划参数" },
          primary: { label: "确认方案，生成分镜" },
        },
      ],
    });
    expect(parsed?.template).toBe("video-plan");
    expect(parsed?.blocks.map((b) => b.type)).toEqual(["header", "fields", "beats", "actions"]);
    const header = parsed?.blocks[0];
    expect(header?.type === "header" && header.chips).toBeUndefined();
    const fields = parsed?.blocks[1];
    expect(fields?.type === "fields" && fields.items[0]?.value).toBe("16:9 横屏");
    const beats = parsed?.blocks[2];
    expect(beats?.type === "beats" && beats.items[0]?.caption).toBeUndefined();
    expect(beats?.type === "beats" && beats.items[0]?.camera).toBe("微距推镜");
    const actions = parsed?.blocks[3];
    expect(actions?.type === "actions" && actions.secondary).toBeUndefined();
    const summary = serializeVisualBriefSummary(parsed!);
    expect(summary).toContain("- 尺寸比例：16:9 横屏");
    expect(summary).toContain("画面：晨光台面上");
    expect(summary).toContain("声音：清脆机械咔哒声，鼓点起拍");
    expect(summary).not.toContain("无字开场");
  });
});
