import { describe, expect, it } from "vitest";
import {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  extractPreservedImageUrlsFromHtml,
  parseSurgicalPatchBlocks,
  shouldUseSurgicalPatch,
} from "./surgical-patch.js";

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <title>Aurora Coffee</title>
  <style>
    .hero-cta { background: #2563eb; color: #fff; padding: 12px 24px; }
    .footer { opacity: 0.7; }
  </style>
</head>
<body>
  <header><nav>Aurora Coffee</nav></header>
  <main>
    <section class="hero">
      <h1>慢烘手冲咖啡</h1>
      <button class="hero-cta">立即选购</button>
    </section>
    <section class="story">
      <h2>产地溯源</h2>
      <p>云南保山高海拔日晒豆，保留完整果香层次。</p>
    </section>
  </main>
  <footer class="footer">© 2026 Aurora Coffee</footer>
</body>
</html>`;

describe("surgical-patch", () => {
  it("routes targeted revisions to surgical patch and full redesigns to rewrite", () => {
    expect(
      shouldUseSurgicalPatch({
        existingContent: SAMPLE_HTML,
        editMode: "auto",
        prompt: "把首屏按钮改成黑曜石黑色，文案改成预约品鉴",
        format: "webpage",
      }),
    ).toBe(true);

    expect(
      shouldUseSurgicalPatch({
        existingContent: SAMPLE_HTML,
        editMode: "auto",
        prompt: "帮我推倒重做，换一套全新暗黑赛博风格",
        format: "webpage",
      }),
    ).toBe(false);

    expect(
      shouldUseSurgicalPatch({
        existingContent: SAMPLE_HTML,
        editMode: "rewrite",
        prompt: "微调按钮颜色",
        format: "webpage",
      }),
    ).toBe(false);

    expect(
      shouldUseSurgicalPatch({
        existingContent: "",
        editMode: "patch",
        prompt: "微调按钮颜色",
        format: "webpage",
      }),
    ).toBe(false);
  });

  it("parses and applies multi-hunk patches while keeping untouched sections verbatim", () => {
    const modelReply = [
      "```",
      "<<<SEARCH",
      "    .hero-cta { background: #2563eb; color: #fff; padding: 12px 24px; }",
      "===",
      "    .hero-cta { background: #141518; color: #fff; padding: 14px 28px; border-radius: 999px; }",
      ">>>REPLACE",
      "",
      "<<<SEARCH",
      '      <button class="hero-cta">立即选购</button>',
      "===",
      '      <button class="hero-cta">预约品鉴</button>',
      ">>>REPLACE",
      "```",
    ].join("\n");

    const blocks = parseSurgicalPatchBlocks(modelReply);
    expect(blocks).toHaveLength(2);

    const applied = applySurgicalPatches(SAMPLE_HTML, blocks, "webpage");
    expect(applied.appliedCount).toBe(2);
    expect(applied.failedCount).toBe(0);
    expect(applied.changed).toBe(true);
    expect(applied.content).toContain("#141518");
    expect(applied.content).toContain("预约品鉴");
    // Untouched story and footer stay 100% verbatim
    expect(applied.content).toContain("云南保山高海拔日晒豆，保留完整果香层次。");
    expect(applied.content).toContain("© 2026 Aurora Coffee");
  });

  it("supports whitespace-resilient line matching when indentation differs slightly", () => {
    const blocks = parseSurgicalPatchBlocks(
      [
        "<<<SEARCH",
        "<h1>慢烘手冲咖啡</h1>",
        '<button class="hero-cta">立即选购</button>',
        "===",
        "      <h1>单品手冲咖啡馆</h1>",
        '      <button class="hero-cta">预约品鉴</button>',
        ">>>REPLACE",
      ].join("\n"),
    );

    const applied = applySurgicalPatches(SAMPLE_HTML, blocks, "webpage");
    expect(applied.appliedCount).toBe(1);
    expect(applied.content).toContain("单品手冲咖啡馆");
  });

  it("rejects patches that corrupt closing HTML structure", () => {
    const blocks = parseSurgicalPatchBlocks(
      [
        "<<<SEARCH",
        '  <footer class="footer">© 2026 Aurora Coffee</footer>',
        "</body>",
        "</html>",
        "===",
        "  <div>broken</div>",
        ">>>REPLACE",
      ].join("\n"),
    );
    const applied = applySurgicalPatches(SAMPLE_HTML, blocks, "webpage");
    expect(applied.appliedCount).toBe(0);
    expect(applied.content).toBe(SAMPLE_HTML);
    expect(applied.failureReason).toMatch(/closing/i);
  });

  it("includes current rendered preview, reference craft red lines, and DESIGN.md context in surgical patch prompt", () => {
    const prompt = buildSurgicalPatchPrompt({
      format: "webpage",
      existingContent: SAMPLE_HTML,
      prompt: "把首屏按钮调高对比度，间距加宽 12px",
      hasCurrentPreviewImage: true,
      hasReferenceImages: true,
      referenceCraftChecklist: "画布极性：light；字体气质：serif",
      designSystemMarkdown: "# Warm Editorial\nBackground: #F8F6F2\nInk: #1A1917",
    });
    expect(prompt).toContain("[视觉参考上下文]");
    expect(prompt).toContain("第 1 张附图为当前卡片的实机渲染截图");
    expect(prompt).toContain("后续附图为目标设计系统/视觉参考图");
    expect(prompt).toContain("画布极性：light");
    expect(prompt).toContain("# Warm Editorial");
  });

  it("extracts preserved local/workspace image URLs and injects them into surgical patch prompts", () => {
    const htmlWithImages = `<!doctype html><html><head><style>.bg{background-image:url('../images/tea.png')}</style></head><body>
      <img src="/api/loom/files/agent/bot1/outputs/images/cat.png" alt="cat" />
      <img src="https://example.com/external.png" alt="external" />
      <img src="data:image/svg+xml;base64,abc" alt="inline" />
      <script>const imgs = ['../images/dog.webp', '/api/loom/files/agent/bot1/outputs/images/cat.png'];</script>
    </body></html>`;
    const urls = extractPreservedImageUrlsFromHtml(htmlWithImages);
    expect(urls).toEqual([
      "/api/loom/files/agent/bot1/outputs/images/cat.png",
      "../images/tea.png",
      "../images/dog.webp",
    ]);

    const prompt = buildSurgicalPatchPrompt({
      format: "webpage",
      existingContent: htmlWithImages,
      prompt: "把排版改成更克制的摄影集风格",
      preservedImageUrls: urls,
    });
    expect(prompt).toContain("[原页面已有真实图片路径");
    expect(prompt).toContain("/api/loom/files/agent/bot1/outputs/images/cat.png");
    expect(prompt).toContain("../images/dog.webp");
  });

  it("rejects a surgical patch block that chops off opening <svg><defs> while leaving orphaned </defs><g><text>...</svg> outside <svg>", () => {
    const deckHtml = `<!doctype html><html><body>
      <section class="loom-slide" data-loom-slide="4">
        <div class="s4-root">
          <h1>性能对比</h1>
          <svg viewBox="0 0 1152 400"><defs><pattern id="s4-hatch"><line x1="0" y1="0" x2="0" y2="7"/></pattern></defs><g><text x="8" y="28">01 / 速度</text></g></svg>
        </div>
      </section>
    </body></html>`;

    const res = applySurgicalPatches(
      deckHtml,
      [
        {
          // Bad patch: replaces opening <svg><defs> without replacing up to </svg>
          search: '<svg viewBox="0 0 1152 400"><defs>',
          replace: '<div class="s4-chart"><h2>生成耗时</h2></div>',
        },
        {
          // Good sibling patch: must still apply cleanly while the corrupted block is skipped
          search: "<h1>性能对比</h1>",
          replace: "<h1>实测性能对比</h1>",
        },
      ],
      "presentation",
    );

    expect(res.appliedCount).toBe(1);
    expect(res.failedCount).toBe(1);
    expect(res.content).toContain("<h1>实测性能对比</h1>");
    // Original balanced <svg><defs>...</defs>...</svg> stays 100% intact
    expect(res.content).toContain('<svg viewBox="0 0 1152 400"><defs>');
    expect(res.content).not.toContain('</div><pattern id="s4-hatch"');
  });

  it("rejects patches that leak raw === markers or leave orphaned <g>/<text> outside <svg>", () => {
    const deckHtml = `<!doctype html><html><body>
      <section class="loom-slide" data-loom-slide="4">
        <div class="s4-main"><svg viewBox="0 0 800 360"><g id="s4-col-1"><text x="20" y="40">01 清洁配方</text></g></svg></div>
      </section>
    </body></html>`;

    const res = applySurgicalPatches(
      deckHtml,
      [
        {
          search: '<svg viewBox="0 0 800 360">',
          replace: '<div class="s4-broken">',
        },
        {
          search: "</svg>",
          replace: "\n===\n</div>",
        },
      ],
      "presentation",
    );

    expect(res.appliedCount).toBe(0);
    expect(res.failedCount).toBe(2);
    expect(res.content).toBe(deckHtml);
  });
});
