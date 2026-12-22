import { describe, expect, it } from "vitest";
import {
  defaultGeneratingStatusText,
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
      isJsonStringPropClosed(
        '{"path":"outputs/pages/\\"quoted\\".html", "card_title":"Pricing"',
        "path",
      ),
    ).toBe(true);
  });
});

describe("extractStreamableLoomCardPreview", () => {
  it("ignores partial unclosed path for loom_canvas(write_file) and triggers once path + card_title/text arrive", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        { action: "write_file", path: "outputs/pages/pri" },
        '{"action":"write_file","path":"outputs/pages/pri',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        {
          action: "write_file",
          path: "outputs/pages/pricing.html",
          card_title: "SaaS 定价页",
          text: "<!doc",
        },
        '{"action":"write_file","path":"outputs/pages/pricing.html","card_title":"SaaS 定价页","text":"<!doc',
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
        "loom_canvas",
        {
          action: "write_file",
          path: "outputs/pages/hidden.html",
          add_to_canvas: false,
          text: "<html/>",
        },
        '{"action":"write_file","path":"outputs/pages/hidden.html","add_to_canvas":false,"text":"<html/>',
      ),
    ).toBeNull();
  });

  it("extracts presentation, document, and reasoning previews from loom_canvas(write_file)", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        {
          action: "write_file",
          path: "outputs/presentations/q4.html",
          card_title: "Q4 汇报",
          text: "<section",
        },
        '{"action":"write_file","path":"outputs/presentations/q4.html","card_title":"Q4 汇报","text":"<section',
      ),
    ).toMatchObject({ kind: "presentation", title: "Q4 汇报", statusText: "正在制作演示文稿…" });

    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        {
          action: "write_file",
          path: "sources/text/prd.md",
          card_title: "产品 PRD",
          text: "# PRD",
        },
        '{"action":"write_file","path":"sources/text/prd.md","card_title":"产品 PRD","text":"# PRD',
      ),
    ).toMatchObject({ kind: "document", title: "产品 PRD", statusText: "正在撰写文档…" });

    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        {
          action: "write_file",
          path: "outputs/sketches/flow.reasoning.json",
          card_title: "架构白板",
          text: "{",
        },
        '{"action":"write_file","path":"outputs/sketches/flow.reasoning.json","card_title":"架构白板","text":"{',
      ),
    ).toMatchObject({ kind: "reasoning", title: "架构白板", statusText: "正在绘制思考白板…" });
  });

  it("skips streaming pre-creation for loom_media(generate) so it spawns one authoritative card on execution", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_media",
        {
          action: "generate",
          kind: "image",
          title: "极简咖啡海报",
          aspect_ratio: "3:4",
          prompt: "minimalist...",
        },
        '{"action":"generate","kind":"image","title":"极简咖啡海报","aspect_ratio":"3:4","prompt":"minimalist...',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "loom_media",
        { action: "generate", kind: "video", title: "产品开场短片", prompt: "smooth camera" },
        '{"action":"generate","kind":"video","title":"产品开场短片","prompt":"smooth camera',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "loom_media",
        { action: "generate", kind: "image", title: "x", place_on_canvas: false, prompt: "test" },
        '{"action":"generate","kind":"image","title":"x","place_on_canvas":false,"prompt":"test"',
      ),
    ).toBeNull();
  });

  it("extracts note/card preview from loom_canvas(upsert_card)", () => {
    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        {
          action: "upsert_card",
          kind: "note",
          title: "核心卖点",
          card_id: "card-9",
          content: "第一...",
        },
        '{"action":"upsert_card","kind":"note","title":"核心卖点","card_id":"card-9","content":"第一...',
      ),
    ).toEqual({
      kind: "note",
      title: "核心卖点",
      cardId: "card-9",
      statusText: "正在撰写文档…",
    });
  });

  it("unwraps deferred Loom calls invoked via use_tool and keeps pre-creation scoped to loom_canvas", () => {
    expect(
      extractStreamableLoomCardPreview(
        "use_tool",
        {
          name: "loom_doc",
          arguments: { action: "generate", title: "产品策划案", prompt: "写一份策划" },
        },
        '{"name":"loom_doc","arguments":{"action":"generate","title":"产品策划案","prompt":"写一份策划',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "use_tool",
        {
          name: "loom_webpage",
          arguments: { action: "generate", title: "官网", prompt: "做一个官网" },
        },
        '{"name":"loom_webpage","arguments":{"action":"generate","title":"官网","prompt":"做一个官网',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "use_tool",
        {
          name: "loom_slides",
          arguments: { action: "generate", title: "汇报 PPT", prompt: "做一份 PPT" },
        },
        '{"name":"loom_slides","arguments":{"action":"generate","title":"汇报 PPT","prompt":"做一份 PPT',
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "use_tool",
        {
          name: "loom_canvas",
          arguments: { action: "upsert_card", kind: "note", title: "核心卖点", content: "第一..." },
        },
        '{"name":"loom_canvas","arguments":{"action":"upsert_card","kind":"note","title":"核心卖点","content":"第一...',
      ),
    ).toEqual({
      kind: "note",
      title: "核心卖点",
      statusText: "正在撰写文档…",
    });
  });

  it("extracts live streaming stage progress and growing content across webpage, slides, doc, and table", () => {
    const htmlDelta = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "outputs/pages/landing.html",
        text: "<!doctype html><html><head><style>body{margin:0}</style></head><body><header>Hero</header><section>Features</section><section>Pricing</section>",
      },
      "",
    );
    expect(htmlDelta?.statusText).toContain("正在搭建第 3 个页面区块");

    const pptDelta = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "outputs/presentations/q4.html",
        text: '<section class="loom-slide" data-loom-slide="1" data-slide-title="封面"><h1>封面</h1></section><section class="loom-slide" data-loom-slide="2" data-slide-title="增长飞轮"><h2>飞轮</h2></section>',
      },
      "",
    );
    expect(pptDelta?.statusText).toBe("正在制作第 2 页：增长飞轮…");

    const docDelta = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "sources/text/prd.md",
        text: "# 产品架构设计\n\n第一部分介绍整体背景与用户核心痛点，帮助团队快速对齐目标。",
      },
      "",
    );
    expect(docDelta?.statusText).toContain("正在撰写文档");
    expect(docDelta?.partialText).toContain("第一部分介绍整体背景");

    const tableDelta = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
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
      "loom_canvas",
      { action: "write_file", text: "# 雨停的那一站\n\n末班车开走的时候，雨还没停。" },
      '{"action":"write_file","text":"# 雨停的那一站\\n\\n末班车开走的时候，雨还没停。',
    );
    expect(earlyStory).toMatchObject({
      kind: "document",
      title: "雨停的那一站",
    });

    const earlyHtml = extractStreamableLoomCardPreview(
      "loom_canvas",
      { action: "write_file", text: "<!doctype html><html><head><title>发布会官网</title>" },
      '{"action":"write_file","text":"<!doctype html><html><head><title>发布会官网</title>',
    );
    expect(earlyHtml).toMatchObject({
      kind: "webpage",
      title: "发布会官网",
    });

    const earlyJson = extractStreamableLoomCardPreview(
      "loom_canvas",
      { action: "write_file", text: '{"shots":[{"title":"镜头一"}]}' },
      '{"action":"write_file","text":"{\\"shots\\":[{\\"title\\":\\"镜头一\\"}]}',
    );
    expect(earlyJson).toBeNull();
  });

  it("returns localized English status texts, fallback titles, and streaming deltas when locale is 'en'", () => {
    expect(defaultGeneratingStatusText("webpage", "en")).toBe("Designing webpage…");
    expect(defaultGeneratingStatusText("presentation", "en")).toBe("Building presentation…");
    expect(defaultGeneratingStatusText("image", "en")).toBe("Generating image…");
    expect(defaultGeneratingStatusText("video", "en")).toBe("Generating video…");
    expect(defaultGeneratingStatusText("storyboard", "en")).toBe("Planning storyboard…");
    expect(defaultGeneratingStatusText("reasoning", "en")).toBe("Drawing whiteboard…");
    expect(defaultGeneratingStatusText("table", "en")).toBe("Organizing table…");
    expect(defaultGeneratingStatusText("audio", "en")).toBe("Preparing audio…");
    expect(defaultGeneratingStatusText("clip", "en")).toBe("Preparing video timeline…");
    expect(defaultGeneratingStatusText("document", "en")).toBe("Writing document…");
    expect(defaultGeneratingStatusText("note", "en")).toBe("Writing document…");
    expect(defaultGeneratingStatusText("webpage")).toBe("正在设计网页…");

    expect(
      extractStreamableLoomCardPreview(
        "loom_canvas",
        {
          action: "write_file",
          path: "outputs/pages/pricing.html",
          card_title: "Pricing",
          text: "<!doc",
        },
        '{"action":"write_file","path":"outputs/pages/pricing.html","card_title":"Pricing","text":"<!doc',
        "en",
      ),
    ).toEqual({
      kind: "webpage",
      title: "Pricing",
      filePath: "outputs/pages/pricing.html",
      statusText: "Designing webpage…",
    });

    expect(
      extractStreamableLoomCardPreview(
        "loom_webpage",
        { action: "generate", prompt: "" },
        '{"action":"generate","prompt":"',
        "en",
      ),
    ).toBeNull();

    expect(
      extractStreamableLoomCardPreview(
        "loom_media",
        { action: "generate", kind: "image", prompt: "" },
        '{"action":"generate","kind":"image","prompt":"',
        "en",
      ),
    ).toBeNull();

    const htmlDeltaEn = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "outputs/pages/landing.html",
        text: "<!doctype html><html><head><style>body{margin:0}</style></head><body><header>Hero</header><section>Features</section><section>Pricing</section>",
      },
      "",
      "en",
    );
    expect(htmlDeltaEn?.statusText).toContain("Building section 3");

    const pptDeltaEn = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "outputs/presentations/q4.html",
        text: '<section class="loom-slide" data-loom-slide="1" data-slide-title="Cover"><h1>Cover</h1></section><section class="loom-slide" data-loom-slide="2" data-slide-title="Growth"><h2>Growth</h2></section>',
      },
      "",
      "en",
    );
    expect(pptDeltaEn?.statusText).toBe("Building slide 2: Growth…");

    const docDeltaEn = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "sources/text/prd.md",
        text: "# Product Architecture\n\nSection one introduces background and user pain points.",
      },
      "",
      "en",
    );
    expect(docDeltaEn?.statusText).toContain("Writing document · ");
    expect(docDeltaEn?.statusText).toContain("chars");

    const tableDeltaEn = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "write_file",
        path: "outputs/tables/metrics.csv",
        text: "Channel,Impressions,\nFeed,120000,4.2%\nSearch,85000,6.1%\nSocial,42",
      },
      "",
      "en",
    );
    expect(tableDeltaEn?.statusText).toBe("Organizing table · 2 rows…");
    expect(tableDeltaEn?.partialTableData?.columns).toEqual(["Channel", "Impressions", "Column 3"]);
  });

  it("extracts live streaming chatDiagramMarkdown from partial loom_whiteboard(draw) tool arguments", () => {
    const partialRaw =
      '{"action":"draw","title":"冰酿荔枝乌龙点单流程","diagram":{"type":"flow","nodes":[{"id":"n1","title":"扫码进入官网"},{"id":"n2","title":"选品定制口味"},{"id":"n3","title":"是否满两';
    const delta = extractStreamingLoomCardDelta(
      "loom_whiteboard",
      { action: "draw", title: "冰酿荔枝乌龙点单流程" },
      partialRaw,
    );
    expect(delta).not.toBeNull();
    expect(delta?.statusText).toBe("正在绘制白板（2 节点）…");
    expect(delta?.chatDiagramMarkdown).toMatch(/^```diagram\n/);
    expect(delta?.chatDiagramMarkdown).toContain("扫码进入官网");
    expect(delta?.chatDiagramMarkdown).toContain("选品定制口味");
    expect(delta?.chatDiagramMarkdown).not.toContain("是否满两");
    expect(delta?.charsGenerated).toBeGreaterThan(2000);
  });

  it("recognizes kind='brief' and brief_data on loom_canvas upsert_card streaming preview and delta", () => {
    expect(defaultGeneratingStatusText("brief", "en")).toBe("Building visual brief…");
    expect(defaultGeneratingStatusText("brief")).toBe("正在生成视觉简报…");

    const previewExplicit = extractStreamableLoomCardPreview(
      "loom_canvas",
      {
        action: "upsert_card",
        kind: "brief",
        title: "视频定调",
      },
      '{"action":"upsert_card","kind":"brief","title":"视频定调",',
    );
    expect(previewExplicit).toEqual({
      kind: "brief",
      title: "视频定调",
      statusText: "正在生成视觉简报…",
    });

    const previewInferred = extractStreamableLoomCardPreview(
      "loom_canvas",
      {
        action: "upsert_card",
        title: "视频定调",
        brief_data: { template: "video-direction" },
      },
      '{"action":"upsert_card","title":"视频定调","brief_data":{"template":"video-direction"',
      "en",
    );
    expect(previewInferred).toEqual({
      kind: "brief",
      title: "视频定调",
      statusText: "Building visual brief…",
    });

    const delta = extractStreamingLoomCardDelta(
      "loom_canvas",
      {
        action: "upsert_card",
        title: "视频定调",
        brief_data: { template: "video-direction", blocks: [] },
      },
      '{"action":"upsert_card","title":"视频定调","brief_data":{"template":"video-direction","blocks":[]}}',
    );
    expect(delta).not.toBeNull();
    expect(delta?.statusText).toBe("正在整理视觉简报…");
    expect(delta?.partialText).toBeUndefined();
  });
});
