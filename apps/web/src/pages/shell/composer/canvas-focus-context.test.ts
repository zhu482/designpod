// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  encodeHiddenContextPrompt,
  parseUserMessageDisplay,
} from "../../../lib/loom/chat-message-display";
import {
  buildFocusedCanvasCardsContext,
  buildSilentCanvasProjectContext,
  canvasCardKindLabel,
  formatFocusedCardChipLabel,
  parseFocusedCanvasCards,
} from "./canvas-focus-context";

describe("canvas-focus-context", () => {
  it("maps card kinds to concise Chinese labels and chip text", () => {
    expect(canvasCardKindLabel("browser")).toBe("浏览器");
    expect(canvasCardKindLabel("imageAsset")).toBe("图片");
    expect(canvasCardKindLabel("presentation")).toBe("演示文稿");
    expect(canvasCardKindLabel("unknown")).toBe("卡片");

    expect(
      formatFocusedCardChipLabel({
        id: "b1",
        title: "Pinterest",
        kind: "browser",
      }),
    ).toBe("Pinterest · 浏览器");

    expect(
      formatFocusedCardChipLabel({
        id: "img-1",
        title: "图片",
        kind: "image",
      }),
    ).toBe("图片");

    expect(
      formatFocusedCardChipLabel({
        id: "t-1",
        title: "这是一段超过二十二个字的长标题用于验证自动截断省略号效果",
        kind: "text",
      }),
    ).toBe(`${"这是一段超过二十二个字的长标题用于验证自动截断省略号效果".slice(0, 21)}… · 文本`);
  });

  it("parses and deduplicates loom:canvas-selection-changed node summaries", () => {
    const parsed = parseFocusedCanvasCards([
      null,
      { id: "" },
      {
        id: "basic-browser-1",
        title: "Pinterest",
        kind: "browser",
        browserUrl: "https://www.pinterest.com",
      },
      {
        id: "basic-browser-1",
        title: "Duplicate Ignored",
        kind: "browser",
      },
      {
        id: "img-node-2",
        title: "节日参考图",
        kind: "image",
        filePath: "assets/ref.png",
        textExcerpt: "圣诞树红色丝带氛围图",
      },
    ]);

    expect(parsed).toEqual([
      {
        id: "basic-browser-1",
        title: "Pinterest",
        kind: "browser",
        browserUrl: "https://www.pinterest.com",
        browserSessionId: "node-basic-browser-1",
      },
      {
        id: "img-node-2",
        title: "节日参考图",
        kind: "image",
        filePath: "assets/ref.png",
        textExcerpt: "圣诞树红色丝带氛围图",
      },
    ]);
  });

  it("serializes browser card reuse instructions and encodes hidden prompt envelope cleanly", () => {
    const cards = parseFocusedCanvasCards([
      {
        id: "basic-browser-1",
        title: "Pinterest",
        kind: "browser",
        browserUrl: "https://www.pinterest.com",
        browserSessionId: "node-basic-browser-1",
      },
    ]);

    const ctx = buildFocusedCanvasCardsContext(cards);
    expect(ctx.tags).toEqual([{ kind: "focus", label: "Pinterest · 浏览器" }]);
    expect(ctx.hiddenContext).toContain("node_id: basic-browser-1");
    expect(ctx.hiddenContext).toContain("session_id: node-basic-browser-1");
    expect(ctx.hiddenContext).toContain("url: https://www.pinterest.com");
    expect(ctx.hiddenContext).toContain('node_id="basic-browser-1"');
    expect(ctx.hiddenContext).toContain('session_id="node-basic-browser-1"');

    const silentProject = buildSilentCanvasProjectContext({ id: "proj-1", title: "未命名项目 1" });
    expect(silentProject).toBe("[当前画布项目：未命名项目 1 (project_id: proj-1)]");

    const encoded = encodeHiddenContextPrompt({
      visibleText: "帮我搜索圣诞树装饰",
      hiddenContext: [silentProject, ctx.hiddenContext].join("\n\n"),
      tags: ctx.tags,
    });
    const display = parseUserMessageDisplay(encoded);
    expect(display.body).toBe("帮我搜索圣诞树装饰");
    expect(display.hasHiddenContext).toBe(true);
    expect(display.tags).toEqual([{ kind: "focus", label: "Pinterest · 浏览器" }]);
  });

  it("serializes multi-card focus context with count summary and mixed card types", () => {
    const ctx = buildFocusedCanvasCardsContext([
      {
        id: "basic-browser-1",
        title: "Pinterest",
        kind: "browser",
        browserUrl: "https://www.pinterest.com",
      },
      {
        id: "basic-text-2",
        title: "设计规范",
        kind: "text",
        filePath: "docs/spec.md",
        textExcerpt: "配色 #141518 主色",
      },
    ]);

    expect(ctx.tags).toHaveLength(2);
    expect(ctx.hiddenContext).toContain("同时选中了 2 张聚焦卡片");
    expect(ctx.hiddenContext).toContain("file: docs/spec.md");
    expect(ctx.hiddenContext).toContain("摘要：配色 #141518 主色");
  });
});
