import { describe, expect, it } from "vitest";
import {
  formatMultimodalAskAnswer,
  isInteractiveMultiModeAsk,
  isVisualAskAction,
  parseAnsweredMultimodalSummary,
} from "./ask-multimodal";

describe("ask-multimodal", () => {
  it("detects visual ask actions and multi-mode blocks", () => {
    expect(isVisualAskAction({ id: "c1", label: "Warm" })).toBe(false);
    expect(isVisualAskAction({ id: "c1", label: "Warm", colors: ["#FF6B4A", "#FFE4D6"] })).toBe(
      true,
    );
    expect(
      isVisualAskAction({ id: "c1", label: "Poster", imageUrl: "https://example.test/a.png" }),
    ).toBe(true);
    expect(isInteractiveMultiModeAsk({ kind: "ask", text: "Pick?", status: "pending" })).toBe(
      false,
    );
    expect(
      isInteractiveMultiModeAsk({
        kind: "ask",
        text: "Pick?",
        status: "pending",
        assetPicker: { enabled: true },
      }),
    ).toBe(true);
  });

  it("preserves bare action id for legacy plain single selection", () => {
    const answer = formatMultimodalAskAnswer({
      selectedActions: [{ id: "choice-1", label: "极简风" }],
      assets: [],
      customNote: "   ",
      allowMultiple: false,
    });
    expect(answer).toBe("choice-1");
  });

  it("formats and parses multi-select, asset references, and custom notes", () => {
    const actions = [
      { id: "choice-1", label: "极简白昼" },
      { id: "choice-2", label: "暗黑赛博" },
      { id: "choice-3", label: "胶片复古" },
    ];
    const formatted = formatMultimodalAskAnswer({
      selectedActions: [actions[0]!, actions[2]!],
      assets: [
        {
          source: "canvas",
          title: "主海报图",
          kindLabel: "图片",
          canvasRef: "canvas:proj-1/card-img-1",
          workspacePath: "images/hero.png",
        },
        {
          source: "library",
          title: "品牌图标.svg",
          kindLabel: "SVG",
          workspacePath: "assets/brand.svg",
        },
      ],
      customNote: "保留左上角留白",
      allowMultiple: true,
    });

    expect(formatted).toContain("Selected options: 极简白昼 (choice-1), 胶片复古 (choice-3)");
    expect(formatted).toContain(
      "- [Canvas · 图片] 主海报图 (canvas:proj-1/card-img-1, path: images/hero.png)",
    );
    expect(formatted).toContain("- [Library · SVG] 品牌图标.svg (path: assets/brand.svg)");
    expect(formatted).toContain("Additional notes: 保留左上角留白");

    const parsed = parseAnsweredMultimodalSummary(formatted, actions);
    expect(parsed.selectedActionIds).toEqual(["choice-1", "choice-3"]);
    expect(parsed.assetLines).toEqual([
      "[Canvas · 图片] 主海报图 (canvas:proj-1/card-img-1, path: images/hero.png)",
      "[Library · SVG] 品牌图标.svg (path: assets/brand.svg)",
    ]);
    expect(parsed.customNote).toBe("保留左上角留白");
  });

  it("formats and round-trips editable outline items cleanly", () => {
    const formatted = formatMultimodalAskAnswer({
      selectedActions: [],
      assets: [],
      outline: [
        { id: "s1", title: "封面 | DesignPod", note: "品牌定位", enabled: true },
        { id: "s2", title: "行业痛点", enabled: false },
        { id: "s3", title: "核心能力", enabled: true },
      ],
      customNote: "",
    });
    expect(formatted).toContain("1. 封面 | DesignPod (品牌定位)");
    expect(formatted).not.toContain("行业痛点");
    expect(formatted).toContain("2. 核心能力");

    const parsed = parseAnsweredMultimodalSummary(formatted);
    expect(parsed.outlineLines).toEqual(["1. 封面 | DesignPod (品牌定位)", "2. 核心能力"]);
  });

  it("parses zh-CN localized asset headers (已选素材： and legacy 已选资产：) together with outline and options", () => {
    const actions = [
      { id: "a", label: "冷白极简" },
      { id: "b", label: "深空暗黑" },
    ];
    const zhAnswer = [
      "已选选项：冷白极简 (a)",
      "已确认大纲：",
      "1. 封面 | 2026-Q1 增长复盘",
      "2. 3-5年产品路线图",
      "已选素材：",
      "- [画布 · 图片] 品牌主图 (canvas:proj-1/card-1)",
      "补充说明：保留留白",
    ].join("\n");

    const parsed = parseAnsweredMultimodalSummary(zhAnswer, actions);
    expect(parsed.selectedActionIds).toEqual(["a"]);
    expect(parsed.outlineLines).toEqual(["1. 封面 | 2026-Q1 增长复盘", "2. 3-5年产品路线图"]);
    expect(parsed.assetLines).toEqual(["[画布 · 图片] 品牌主图 (canvas:proj-1/card-1)"]);
    expect(parsed.customNote).toBe("保留留白");

    const legacyZh = ["已选资产：", "- [个人素材库] Logo.svg"].join("\n");
    expect(parseAnsweredMultimodalSummary(legacyZh).assetLines).toEqual(["[个人素材库] Logo.svg"]);
  });

  it("collapses embedded newlines in outline titles and notes when formatting answers", () => {
    const formatted = formatMultimodalAskAnswer({
      selectedActions: [],
      assets: [],
      outline: [{ id: "s1", title: "第一行\n第二行", note: "补充\n说明", enabled: true }],
      customNote: "",
    });
    expect(formatted).toContain("1. 第一行 第二行 (补充 说明)");
  });

  it("parses unmatched plain text answers without false highlights", () => {
    const parsed = parseAnsweredMultimodalSummary("Paris", [
      { id: "berlin", label: "Berlin" },
      { id: "seoul", label: "Seoul" },
    ]);
    expect(parsed).toEqual({ selectedActionIds: [], outlineLines: [], assetLines: [] });
  });
});
