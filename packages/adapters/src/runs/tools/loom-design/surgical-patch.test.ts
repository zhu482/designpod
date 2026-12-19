import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { describe, expect, it } from "vitest";
import { runSurgicalArtifactPatch } from "./artifact-visual-loop.js";
import { replaceSingleSlideInDeckHtml } from "./deck-slide-authoring.js";
import {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  extractPreservedImageUrlsFromHtml,
  extractWebpageTargetSlice,
  parseSurgicalPatchBlocks,
  resolveTargetPresentationSlideNumber,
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

  it("strips conflicting stale .s1-* rules from shared <style> when replaceSingleSlideInDeckHtml replaces slide 1", () => {
    const deckHtml = `<!doctype html><html><head><style>
      :root { --accent: #5E6AD2; }
      .s1-center-stage { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); }
      .s2-card { padding: 24px; }
    </style></head><body>
      <section class="loom-slide is-active" data-loom-slide="1"><div class="s1-center-stage">Old Cover</div></section>
      <section class="loom-slide" data-loom-slide="2"><div class="s2-card">Slide 2</div></section>
    </body></html>`;

    const replaced = replaceSingleSlideInDeckHtml(
      deckHtml,
      1,
      `<style data-loom-slide-css="1">.s1-center-stage { position: relative; display: flex; justify-content: center; }</style>
       <section class="loom-slide is-active" data-loom-slide="1"><div class="s1-center-stage">New Cover</div></section>`,
    );

    expect(replaced.replaced).toBe(true);
    expect(replaced.html).not.toContain("top: 50%; left: 50%; transform: translate(-50%, -50%);");
    expect(replaced.html).toContain(".s1-center-stage { position: relative; display: flex; justify-content: center; }");
    // Shared tokens and sibling slide rules stay untouched
    expect(replaced.html).toContain("--accent: #5E6AD2;");
    expect(replaced.html).toContain(".s2-card { padding: 24px; }");
    expect(replaced.html).toContain("Slide 2");
  });

  it("resolves target presentation slide numbers and webpage semantic slices accurately", () => {
    const deckHtml = `<!doctype html><html><head><style>:root{--accent:#5E6AD2;}</style></head><body>
      <section class="loom-slide is-active" data-loom-slide="1"><h1>Linear 官网拆解</h1></section>
      <section class="loom-slide" data-loom-slide="2"><h2>整站骨架</h2></section>
      <section class="loom-slide" data-loom-slide="3"><h2>微明度阶梯</h2></section>
    </body></html>`;

    expect(resolveTargetPresentationSlideNumber(deckHtml, "把第 2 页的标题字号加大")).toBe(2);
    expect(
      resolveTargetPresentationSlideNumber(
        deckHtml,
        "[当前演示文稿局部编辑指令 · 第 3/8 页（微明度阶梯） · demo.html]\n修改要求：把标题改成蓝色",
      ),
    ).toBe(3);
    expect(
      resolveTargetPresentationSlideNumber(
        deckHtml,
        "[Presentation Targeted Edit · Slide 2/8 · demo.html]\nRequested changes: tighten spacing",
      ),
    ).toBe(2);
    expect(resolveTargetPresentationSlideNumber(deckHtml, "改一下封面标题颜色")).toBe(1);
    expect(resolveTargetPresentationSlideNumber(deckHtml, "把最后一页文案精简")).toBe(3);
    expect(resolveTargetPresentationSlideNumber(deckHtml, "修改「微明度阶梯」这一块")).toBe(3);
    expect(resolveTargetPresentationSlideNumber(deckHtml, "把所有页的配色改成浅色")).toBeNull();

    const longWebHtml = `<!doctype html><html><head><style>:root{--bg:#fff;--ink:#111;}</style></head><body>
      <header class="site-nav"><a href="/">Brand</a></header>
      <section id="hero" class="hero-block"><h1>${"精准设计系统 ".repeat(40)}</h1><button data-loom-id="btn-cta">立即体验</button></section>
      <section id="pricing" class="pricing-block"><h2>定价方案</h2><p>${"企业级私有化部署说明 ".repeat(60)}</p></section>
      <footer><p>${"版权声明与条款 ".repeat(40)}</p></footer>
    </body></html>`;

    const slice = extractWebpageTargetSlice(
      longWebHtml,
      "把选中按钮改成预约演示",
      'button[data-loom-id="btn-cta"]',
    );
    expect(slice).not.toBeNull();
    expect(slice?.label).toBe("<section>");
    expect(slice?.slice).toContain('data-loom-id="btn-cta"');
    expect(slice?.slice).not.toContain("定价方案");
    expect(slice?.headCssSummary).toContain("--bg:#fff");

    // Verify BasicCanvasNode inline element anchor format (`[元素 1] <button> (selector)` + unfenced `HTML:\n`)
    const canvasAnchoredSlice = extractWebpageTargetSlice(
      longWebHtml,
      [
        "[元素 1] <button> (section#hero > button)",
        "文本：立即体验",
        'HTML：\n<button data-loom-id="btn-cta">立即体验</button>',
        "用户修改要求：改成预约演示",
      ].join("\n"),
    );
    expect(canvasAnchoredSlice).not.toBeNull();
    expect(canvasAnchoredSlice?.slice).toContain('id="hero"');
    expect(canvasAnchoredSlice?.slice).not.toContain("定价方案");

    expect(extractWebpageTargetSlice(longWebHtml, "把整页配色改成暗黑模式")).toBeNull();
  });

  it("isolates PPT edits to a single slide on 100KB+ decks, retries once on miss, and refuses full-doc overwrites", async () => {
    const filler = "<!-- padding -->".repeat(1200);
    const slides = Array.from({ length: 8 }, (_, idx) => {
      const n = idx + 1;
      return `<section class="loom-slide${n === 1 ? " is-active" : ""}" data-loom-slide="${n}"><div class="s${n}-root"><h2>第 ${n} 页标题</h2><p>内容 ${n}</p>${filler}</div></section>`;
    }).join("\n");
    const bigDeck = `<!doctype html><html><head><style>:root{--accent:#5E6AD2;}</style></head><body><main class="loom-deck-stage">${slides}</main></body></html>`;
    expect(bigDeck.length).toBeGreaterThan(100_000);

    const seenPrompts: string[] = [];
    const runtime: AgentRuntime = {
      async *run(req: { readonly prompt: string }) {
        seenPrompts.push(req.prompt);
        const text =
          seenPrompts.length === 1
            ? "<<<SEARCH\nnon-existent-line\n===\nnoop\n>>>REPLACE"
            : "<<<SEARCH\n<h2>第 6 页标题</h2>\n===\n<h2>第 6 页精准更新</h2>\n>>>REPLACE";
        yield { type: "done", text };
      },
    } as unknown as AgentRuntime;

    const res = await runSurgicalArtifactPatch({
      runtime,
      runModel: { provider: "openai", id: "stub" } as unknown as AgentRunModel,
      botId: "b",
      spaceId: "s",
      userId: "u",
      format: "presentation",
      cardId: "card-ppt",
      existingContent: bigDeck,
      prompt: "把第 6 页标题改成「第 6 页精准更新」",
      modelSeesImages: false,
    });

    expect(res.usedSurgicalPatch).toBe(true);
    expect(res.targetSlideNumber).toBe(6);
    expect(seenPrompts).toHaveLength(2);
    // Prompt sent to LLM is strictly scoped to Slide 6 (~20KB, NOT the 150KB whole deck!)
    expect(seenPrompts[0]!.length).toBeLessThan(30_000);
    expect(seenPrompts[0]).not.toContain("第 2 页标题");
    expect(seenPrompts[1]).toContain("上一次补丁未命中原因");
    expect(res.content).toContain("<h2>第 6 页精准更新</h2>");
    // Every other slide stays verbatim
    expect(res.content).toContain("<h2>第 1 页标题</h2>");
    expect(res.content).toContain("<h2>第 8 页标题</h2>");

    // Failed patch returning full HTML dump must be REJECTED (never overwrite whole deck!)
    const badRuntime: AgentRuntime = {
      async *run() {
        yield {
          type: "done",
          text: "```html\n<!doctype html><html><body><div>degraded full rewrite</div></body></html>\n```",
        };
      },
    } as unknown as AgentRuntime;

    const failed = await runSurgicalArtifactPatch({
      runtime: badRuntime,
      runModel: { provider: "openai", id: "stub" } as unknown as AgentRunModel,
      botId: "b",
      spaceId: "s",
      userId: "u",
      format: "webpage",
      cardId: "card-web",
      existingContent: SAMPLE_HTML,
      prompt: "微调首屏按钮间距",
      modelSeesImages: false,
    });
    expect(failed.content).toBeNull();
    expect(failed.usedSurgicalPatch).toBe(false);
    expect(failed.failureReason).toBeTruthy();
  });
});
