import { describe, expect, it } from "vitest";
import {
  extractStreamableLoomCardPreview,
  extractStreamingLoomCardDelta,
  isJsonStringPropClosed,
} from "./loom-card-stream-preview.js";

describe("isJsonStringPropClosed", () => {
  it("detects when a JSON string property has lexically closed", () => {
    expect(isJsonStringPropClosed('{"path":"outputs/pages/pri', "path")).toBe(false);
    expect(isJsonStringPropClosed('{"path":"outputs/pages/pricing.html"', "path")).toBe(false);
    expect(isJsonStringPropClosed('{"path":"outputs/pages/pricing.html",', "path")).toBe(true);
    expect(
      isJsonStringPropClosed('{"path":"outputs/pages/\\"quoted\\".html", "card_title":"Pricing"', "path"),
    ).toBe(true);
  });
});

describe("extractStreamableLoomCardPreview", () => {
  it("ignores partial unclosed path for loom_write_file and triggers once path + card_title/text arrive", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_write_file",
        { path: "outputs/pages/pri" },
        '{"path":"outputs/pages/pri',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "loom_write_file",
        { path: "outputs/pages/pricing.html", card_title: "SaaS 定价页", text: "<!doc" },
        '{"path":"outputs/pages/pricing.html","card_title":"SaaS 定价页","text":"<!doc',
      ),
    ).toEqual({
      kind: "webpage",
      title: "SaaS 定价页",
      filePath: "outputs/pages/pricing.html",
      statusText: "正在设计网页…",
    });
  });

  it("skips pre-creation when add_to_canvas is false", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_write_file",
        { path: "outputs/pages/hidden.html", add_to_canvas: false, text: "<html/>" },
        '{"path":"outputs/pages/hidden.html","add_to_canvas":false,"text":"<html/>',
      ),
    ).toBeNull();
  });

  it("extracts presentation, document, and reasoning previews from loom_write_file", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_write_file",
        { path: "outputs/presentations/q4.html", card_title: "Q4 汇报", text: "<section" },
        '{"path":"outputs/presentations/q4.html","card_title":"Q4 汇报","text":"<section',
      ),
    ).toMatchObject({ kind: "presentation", title: "Q4 汇报", statusText: "正在制作演示文稿…" });

    expect(
      extractStreamableLoomCardPreview(
        "loom_write_file",
        { path: "sources/text/prd.md", card_title: "产品 PRD", text: "# PRD" },
        '{"path":"sources/text/prd.md","card_title":"产品 PRD","text":"# PRD',
      ),
    ).toMatchObject({ kind: "document", title: "产品 PRD", statusText: "正在撰写文档…" });

    expect(
      extractStreamableLoomCardPreview(
        "loom_write_file",
        { path: "outputs/sketches/flow.reasoning.json", card_title: "架构白板", text: "{" },
        '{"path":"outputs/sketches/flow.reasoning.json","card_title":"架构白板","text":"{',
      ),
    ).toMatchObject({ kind: "reasoning", title: "架构白板", statusText: "正在绘制思考白板…" });
  });

  it("extracts image and video previews from loom_generate_media and respects place_on_canvas", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_generate_media",
        { kind: "image", title: "极简咖啡海报", aspect_ratio: "3:4", prompt: "minimalist..." },
        '{"kind":"image","title":"极简咖啡海报","aspect_ratio":"3:4","prompt":"minimalist...',
      ),
    ).toEqual({
      kind: "image",
      title: "极简咖啡海报",
      aspectRatio: "3:4",
      prompt: "minimalist...",
      statusText: "正在生成图片…",
    });

    expect(
      extractStreamableLoomCardPreview(
        "loom_generate_media",
        { kind: "video", title: "产品开场短片", prompt: "smooth camera" },
        '{"kind":"video","title":"产品开场短片","prompt":"smooth camera',
      ),
    ).toMatchObject({ kind: "video", title: "产品开场短片", statusText: "正在生成视频…" });

    expect(
      extractStreamableLoomCardPreview(
        "loom_generate_media",
        { kind: "image", title: "x", place_on_canvas: false, prompt: "test" },
        '{"kind":"image","title":"x","place_on_canvas":false,"prompt":"test"',
      ),
    ).toBeNull();
  });

  it("extracts storyboard preview from loom_edit_canvas and note/card from loom_upsert_canvas_card", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_edit_canvas",
        { action: "add_storyboard", title: "品牌宣传片分镜", shots: [] },
        '{"action":"add_storyboard","title":"品牌宣传片分镜","shots":[',
      ),
    ).toEqual({
      kind: "storyboard",
      title: "品牌宣传片分镜",
      statusText: "正在规划分镜脚本…",
    });

    expect(
      extractStreamableLoomCardPreview(
        "loom_upsert_canvas_card",
        { kind: "note", title: "核心卖点", card_id: "card-9", content: "第一..." },
        '{"kind":"note","title":"核心卖点","card_id":"card-9","content":"第一...',
      ),
    ).toEqual({
      kind: "note",
      title: "核心卖点",
      cardId: "card-9",
      statusText: "正在撰写文档…",
    });
  });

  it("unwraps deferred Loom calls invoked via use_tool", () => {
    expect(
      extractStreamableLoomCardPreview(
        "use_tool",
        {
          name: "loom_edit_canvas",
          arguments: { action: "add_storyboard", title: "30秒广告分镜", shots: [] },
        },
        '{"name":"loom_edit_canvas","arguments":{"action":"add_storyboard","title":"30秒广告分镜","shots":[',
      ),
    ).toEqual({
      kind: "storyboard",
      title: "30秒广告分镜",
      statusText: "正在规划分镜脚本…",
    });
  });

  it("extracts live streaming stage progress and growing content across webpage, slides, doc, and table", () => {
    const htmlDelta = extractStreamingLoomCardDelta(
      "loom_write_file",
      {
        path: "outputs/pages/landing.html",
        text: "<!doctype html><html><head><style>body{margin:0}</style></head><body><header>Hero</header><section>Features</section><section>Pricing</section>",
      },
      "",
    );
    expect(htmlDelta?.statusText).toContain("正在搭建第 3 个页面区块");

    const pptDelta = extractStreamingLoomCardDelta(
      "loom_write_file",
      {
        path: "outputs/presentations/q4.html",
        text: '<section class="loom-slide" data-loom-slide="1" data-slide-title="封面"><h1>封面</h1></section><section class="loom-slide" data-loom-slide="2" data-slide-title="增长飞轮"><h2>飞轮</h2></section>',
      },
      "",
    );
    expect(pptDelta?.statusText).toBe("正在制作第 2 页：增长飞轮…");

    const docDelta = extractStreamingLoomCardDelta(
      "loom_write_file",
      {
        path: "sources/text/prd.md",
        text: "# 产品架构设计\n\n第一部分介绍整体背景与用户核心痛点，帮助团队快速对齐目标。",
      },
      "",
    );
    expect(docDelta?.statusText).toContain("正在撰写文档");
    expect(docDelta?.partialText).toContain("第一部分介绍整体背景");

    const tableDelta = extractStreamingLoomCardDelta(
      "loom_write_file",
      {
        path: "outputs/tables/metrics.csv",
        text: "渠道,曝光,转化\n信息流,120000,4.2%\n搜索,85000,6.1%\n社交,42",
      },
      "",
    );
    expect(tableDelta?.statusText).toBe("正在整理数据表格 · 已写入 2 行…");
    expect(tableDelta?.partialTableData).toEqual({
      columns: ["渠道", "曝光", "转化"],
      rows: [
        ["信息流", "120000", "4.2%"],
        ["搜索", "85000", "6.1%"],
      ],
    });
  });

  it("pre-creates early even when text streams before path, while waiting for path on JSON payloads", () => {
    const earlyStory = extractStreamableLoomCardPreview(
      "loom_write_file",
      { text: "# 雨停的那一站\n\n末班车开走的时候，雨还没停。" },
      '{"text":"# 雨停的那一站\\n\\n末班车开走的时候，雨还没停。',
    );
    expect(earlyStory).toMatchObject({
      kind: "document",
      title: "雨停的那一站",
    });

    const earlyHtml = extractStreamableLoomCardPreview(
      "loom_write_file",
      { text: "<!doctype html><html><head><title>发布会官网</title>" },
      '{"text":"<!doctype html><html><head><title>发布会官网</title>',
    );
    expect(earlyHtml).toMatchObject({
      kind: "webpage",
      title: "发布会官网",
    });

    const earlyJson = extractStreamableLoomCardPreview(
      "loom_write_file",
      { text: '{"shots":[{"title":"镜头一"}]}' },
      '{"text":"{\\"shots\\":[{\\"title\\":\\"镜头一\\"}]}',
    );
    expect(earlyJson).toBeNull();
  });
});
