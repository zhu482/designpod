import { describe, expect, it, vi } from "vitest";
import type { SlideOutline } from "./artifact-generation-engine.js";
import {
  extractSharedHeadStyleForBatch,
  extractTopLevelSlideSections,
  extractValidStandaloneSlideSvg,
  mergeDeckBatchHtml,
  runStreamingHtmlArtifactGeneration,
  slideNeedsSvgCraft,
} from "./artifact-generation-engine.js";

const DECK_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>复盘</title><style>.loom-slide{display:none;width:1280px;height:720px}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage">
<section class="loom-slide is-active" data-loom-slide="1" data-slide-title="封面" data-slide-role="cover" data-slide-archetype="poster-bleed" data-slide-rhythm="anchor"><div data-loom-slide-root="1" style="width:1280px;height:720px;position:relative"><img data-loom-image-prompt="晨光里的仓库货架，柔和侧光，无文字" data-loom-aspect="16:9" data-loom-safe-zone="left-50" data-loom-bg-hex="#0B0D12" alt="仓库" style="width:100%;height:100%;object-fit:cover;display:block;" /><h1 style="position:absolute;left:64px;top:240px;font-size:72px">复购贡献了六成增长</h1></div></section>
</main></body></html>`;

function capturingRuntime(html: string) {
  const seen: { instructions: string; prompt: string }[] = [];
  const runtime = {
    async *run(params: { instructions: string; prompt: string }) {
      seen.push({ instructions: params.instructions, prompt: params.prompt });
      yield { type: "text", text: html };
      yield { type: "done", text: html };
    },
  };
  return { runtime, seen };
}

const base = {
  runModel: {} as never,
  botId: "b",
  spaceId: "s",
  userId: "u",
  title: "复购复盘",
  prompt: "做一份复购复盘",
  builtPrompt: "产物标题：复购复盘",
};

describe("runStreamingHtmlArtifactGeneration for presentations", () => {
  it("uses the deck craft core instead of the webpage one", async () => {
    const deck = capturingRuntime(DECK_HTML);
    await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: deck.runtime as never,
      format: "presentation",
    });
    const instructions = deck.seen[0]?.instructions ?? "";
    expect(instructions).toContain("fixed 1280×720 frame");
    expect(instructions).toContain("舞台外壳");
    expect(instructions).not.toContain("HTML 网页写码工艺核心铁律");

    const web = capturingRuntime(DECK_HTML);
    await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: web.runtime as never,
      format: "webpage",
    });
    expect(web.seen[0]?.instructions).toContain("HTML 网页写码工艺核心铁律");
  });

  it("launches declared image slots for decks and post-processes the result", async () => {
    const deck = capturingRuntime(DECK_HTML);
    const generate = vi.fn(async () => ({ taskId: "task-1" }));
    const waitForTask = vi.fn(async () => ({
      status: "done",
      file: { name: "outputs/images/cover.png" },
    }));
    const result = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: deck.runtime as never,
      format: "presentation",
      mediaCapabilities: { hasImage: true },
      enableStreamSlotsInTests: true,
      mediaHost: {
        mediaService: { generate, waitForTask },
        scopedKey: "space-a::chief",
        agentId: "chief",
      },
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.resolvedImages.size).toBe(1);
    expect([...result.resolvedImages.values()][0]).toContain("/api/loom/files/agent/chief/");
    expect(result.html).toContain("/api/loom/files/agent/chief/");
    expect(result.html).toContain('data-loom-webfont-bundle="true"');
  });

  it("does not generate images for decks when the tier is code-only", async () => {
    const deck = capturingRuntime(DECK_HTML);
    const generate = vi.fn(async () => ({ taskId: "task-1" }));
    await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: deck.runtime as never,
      format: "presentation",
      mediaCapabilities: { hasImage: true },
      effectiveMediaTier: "code-only",
      enableStreamSlotsInTests: true,
      mediaHost: {
        mediaService: { generate, waitForTask: vi.fn() },
        scopedKey: "space-a::chief",
        agentId: "chief",
      },
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it("extracts shared head CSS and merges 2-batch deck HTML without duplicating is-active", () => {
    const batch1 = [
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">',
      "<style>:root { --bg: #F6F4EF; --ink: #111; } .loom-slide { display: none; }</style>",
      "<style data-loom-runtime>.runtime { opacity: 1; }</style>",
      '</head><body><main class="loom-deck">',
      '<section class="loom-slide is-active" data-slide="1"><div><section class="nested">inner</section><h1>P1</h1></div></section>',
      '<section class="loom-slide" data-slide="2"><h2>P2</h2></section>',
      '<section class="loom-slide" data-slide="3"><h2>P3</h2></section>',
      '</main><div class="loom-deck-hud"><span>1 / 3</span></div></body></html>',
    ].join("\n");

    const sharedCss = extractSharedHeadStyleForBatch(batch1);
    expect(sharedCss).toContain("--bg: #F6F4EF");
    expect(sharedCss).not.toContain(".runtime");
    expect(extractTopLevelSlideSections(batch1)).toHaveLength(3);

    const batch2 = [
      "```html",
      '<style data-loom-batch="2">.s4-grid { display: grid; }</style>',
      '<section class="loom-slide is-active" data-slide="3"><h2>dup P3</h2></section>',
      '<section class="loom-slide is-active" data-slide="4"><h2>P4</h2></section>',
      '<section class="loom-slide" data-slide="5"><h2>P5</h2></section>',
      '<section class="loom-slide" data-slide="6"><h2>P6</h2></section>',
      "```",
    ].join("\n");

    const merged = mergeDeckBatchHtml(batch1, batch2, 4);
    expect(merged.addedSlides).toBe(3);
    expect(merged.totalSlides).toBe(6);
    expect(extractTopLevelSlideSections(merged.html)).toHaveLength(6);
    expect(merged.html).toContain('<style data-loom-batch="2">');
    expect(merged.html).toContain(".s4-grid { display: grid; }");
    expect(merged.html).toContain("<span>1 / 6</span>");
    expect(merged.html).not.toContain("dup P3");
    const activeMatches = merged.html.match(/\bis-active\b/g) ?? [];
    expect(activeMatches).toHaveLength(1);

    // Regression: even if Batch 2 wraps itself in <!DOCTYPE html> with a plain <style> tag
    // (missing data-loom-batch="2"), slide-specific CSS must still be preserved in <head>.
    const fullDocBatch2 = [
      '<!DOCTYPE html><html lang="zh-CN"><head><style>.b2-matrix { display: grid; gap: 16px; }</style></head><body><main>',
      '<section class="loom-slide" data-slide="4"><div class="b2-matrix">P4</div></section>',
      "</main></body></html>",
    ].join("\n");
    const mergedFullDoc = mergeDeckBatchHtml(batch1, fullDocBatch2, 4);
    expect(mergedFullDoc.addedSlides).toBe(1);
    expect(mergedFullDoc.html).toContain('<style data-loom-batch="2">');
    expect(mergedFullDoc.html).toContain(".b2-matrix { display: grid; gap: 16px; }");
  });

  it("splits >=6-slide presentations into 2 focused batches inheriting Batch 1 shared CSS", async () => {
    const sixSlideOutline: SlideOutline = {
      mode: "balanced",
      storyline: "从手工艺到数字系统",
      titleGrammar: "claim",
      visualDirection: { aesthetic: "当代编辑社论", tone: "light", iconFamily: "lucide" },
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "P1",
          coreMessage: "c1",
          items: [],
          image: "cover photo",
        },
        {
          role: "process",
          archetype: "timeline-rail",
          rhythm: "dense",
          title: "P2",
          coreMessage: "c2",
          items: [],
          image: "",
        },
        {
          role: "comparison",
          archetype: "compare-columns",
          rhythm: "dense",
          title: "P3",
          coreMessage: "c3",
          items: [],
          image: "bauhaus photo",
        },
        {
          role: "metrics",
          archetype: "kpi-band",
          rhythm: "dense",
          title: "P4",
          coreMessage: "c4",
          items: [],
          image: "",
        },
        {
          role: "process",
          archetype: "layered-stack",
          rhythm: "dense",
          title: "P5",
          coreMessage: "c5",
          items: [],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "P6",
          coreMessage: "c6",
          items: [],
          image: "",
        },
      ],
    };

    const batch1Html = [
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>设计史</title>',
      "<style>:root { --paper: #F7F5F0; --accent: #C84B31; } .loom-slide{display:none;width:1280px;height:720px}.loom-slide.is-active{display:block}</style>",
      '</head><body><main class="loom-deck">',
      '<section class="loom-slide is-active" data-slide="1"><h1>P1</h1></section>',
      '<section class="loom-slide" data-slide="2"><h2>P2</h2></section>',
      '<section class="loom-slide" data-slide="3"><h2>P3</h2></section>',
      '</main><div class="loom-deck-hud">1 / 6</div></body></html>',
    ].join("\n");

    const batch2Html = [
      '<style data-loom-batch="2">.p6-finale { letter-spacing: -0.04em; }</style>',
      '<section class="loom-slide" data-slide="4"><h2>P4</h2></section>',
      '<section class="loom-slide" data-slide="5"><h2>P5</h2></section>',
      '<section class="loom-slide" data-slide="6"><h2>P6</h2></section>',
    ].join("\n");

    const prompts: string[] = [];
    const runtime = {
      async *run(params: { prompt: string }) {
        prompts.push(params.prompt);
        const text = prompts.length === 1 ? batch1Html : batch2Html;
        yield { type: "text", text };
        yield { type: "done", text };
      },
    };

    const result = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: runtime as never,
      format: "presentation",
      slideOutline: sixSlideOutline,
      enableBatchedDeckInTests: true,
    });

    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("第 1 批（第 1–3 页，共 6 页）");
    expect(prompts[1]).toContain("第 2 批（续写第 4–6 页，共 6 页）");
    expect(prompts[1]).toContain("--paper: #F7F5F0");
    const slides = extractTopLevelSlideSections(result.html);
    expect(slides).toHaveLength(6);
    expect(result.html).toContain(".p6-finale");
    expect(slides.filter((sec) => /\bis-active\b/.test(sec))).toHaveLength(1);
  });

  it("authors slides 2..N in parallel per slide and injects SVG craft only on diagram/data slides", async () => {
    const fourSlideOutline: SlideOutline = {
      mode: "balanced",
      storyline: "从手作到系统",
      titleGrammar: "topic",
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "现代设计史",
          coreMessage: "百年演进",
          items: [],
          image: "editorial still life",
        },
        {
          role: "comparison",
          archetype: "compare-columns",
          rhythm: "dense",
          title: "工艺与工业对比",
          coreMessage: "对照",
          items: [{ label: "A", detail: "a" }],
          image: "",
        },
        {
          role: "process",
          archetype: "timeline-rail",
          rhythm: "dense",
          title: "百年演进时间轴",
          coreMessage: "三阶段",
          items: [{ label: "B", detail: "b" }],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "结语",
          coreMessage: "收口",
          items: [],
          image: "",
        },
      ],
    };

    const slide1Shell = [
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>现代设计史</title>',
      "<style>:root { --bg: #F2EFE6; --accent: #E5532F; } .loom-slide{display:none;width:1280px;height:720px}.loom-slide.is-active{display:block}</style>",
      '</head><body><main class="loom-deck-stage">',
      '<section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>现代设计史</h1></section>',
      '</main><div class="loom-deck-controls"><span>1 / 4</span></div></body></html>',
    ].join("\n");

    const promptsBySlide = new Map<number, string>();
    const runtime = {
      async *run(params: { prompt: string; runId?: string }) {
        const m = /第 (\d+) 页 \/ 共 4 页/.exec(params.prompt);
        const slideNum = m ? Number(m[1]) : 1;
        promptsBySlide.set(slideNum, params.prompt);
        const text =
          slideNum === 1
            ? slide1Shell
            : `<style data-loom-slide-css="${slideNum}">.s${slideNum}-box{color:var(--accent);}</style>\n<section class="loom-slide" data-loom-slide="${slideNum}" data-slide="${slideNum}"><h2>P${slideNum}</h2></section>`;
        yield { type: "text", text };
        yield { type: "done", text };
      },
    };

    const result = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: runtime as never,
      format: "presentation",
      slideOutline: fourSlideOutline,
      enablePerSlideDeckInTests: true,
    });

    expect(promptsBySlide.size).toBe(4);
    expect(promptsBySlide.get(1)).toContain("单页并发精工模式");
    expect(promptsBySlide.get(2)).toContain("<slides-svg-craft-directive>");
    expect(promptsBySlide.get(2)).toContain("s2-");
    expect(promptsBySlide.get(3)).toContain("<slides-svg-craft-directive>");
    expect(promptsBySlide.get(4)).not.toContain("<slides-svg-craft-directive>");
    const slides = extractTopLevelSlideSections(result.html);
    expect(slides).toHaveLength(4);
    expect(result.html).toContain(".s2-box");
    expect(result.html).toContain(".s3-box");
    expect(result.html).toContain(".s4-box");
    expect(slides.filter((sec) => /\bis-active\b/.test(sec))).toHaveLength(1);
  });

  it("keeps illustrated-plate/cutout slides out of hand-drawn SVG and runs dedicated SVG lane on architecture slides", async () => {
    expect(
      slideNeedsSvgCraft({
        role: "case",
        archetype: "split-asymmetric",
        rhythm: "anchor",
        title: "战国疆域变迁",
        coreMessage: "从诸侯并立到一统",
        items: [],
        image: "Warring states map plate",
        imageTreatment: "illustrated-plate",
      }),
    ).toBe(false);

    expect(extractValidStandaloneSlideSvg("<svg viewBox='0 0 100 100'><rect/></svg>", 2)).toBeNull();
    const richSvg = [
      '<svg data-loom-diagram="1" viewBox="0 0 1120 420">',
      '<defs><linearGradient id="s2-g"><stop offset="0%" stop-color="#B64A3A"/></linearGradient></defs>',
      '<text x="40" y="48" font-size="28">郡县三级治理架构</text>',
      '<polygon points="1,1 2,2 3,3"/><polygon points="4,4 5,5 6,6"/><polygon points="7,7 8,8 9,9"/>',
      '<line x1="0" y1="0" x2="10" y2="10"/><line x1="0" y1="10" x2="10" y2="0"/><circle cx="5" cy="5" r="3"/>',
      "</svg>",
    ].join("");
    const strippedSvg = extractValidStandaloneSlideSvg(richSvg, 2, "郡县三级治理架构");
    expect(strippedSvg).toContain('data-loom-diagram="1"');
    expect(strippedSvg).not.toContain("郡县三级治理架构");

    const outline: SlideOutline = {
      mode: "balanced",
      storyline: "制度演进",
      titleGrammar: "claim",
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "帝国诞生",
          coreMessage: "开场",
          items: [],
          image: "bronze sword",
          imageTreatment: "layered-depth",
        },
        {
          role: "breakdown",
          archetype: "layered-stack",
          rhythm: "dense",
          title: "郡县三级治理架构",
          coreMessage: "中央直达地方",
          items: [{ label: "中央", detail: "委派官吏" }],
          image: "",
        },
        {
          role: "case",
          archetype: "split-asymmetric",
          rhythm: "anchor",
          title: "疆域与版画图版",
          coreMessage: "AI 版画接管地图",
          items: [],
          image: "editorial map lithograph",
          imageTreatment: "illustrated-plate",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "制度遗产",
          coreMessage: "收束",
          items: [],
          image: "",
        },
      ],
    };

    const slide1Shell =
      '<!DOCTYPE html><html><head><style>:root{--bg:#191919;--accent:#B64A3A}.loom-slide{display:none;width:1280px;height:720px}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage"><section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>帝国诞生</h1></section></main></body></html>';
    let dedicatedSvgCalls = 0;
    let slide2HtmlPrompt = "";
    const runtime = {
      async *run(params: { prompt: string }) {
        if (params.prompt.includes("独立 SVG 矢量精工任务")) {
          dedicatedSvgCalls += 1;
          yield { type: "text", text: richSvg };
          yield { type: "done", text: richSvg };
          return;
        }
        const m = /单页精工任务 · 第 (\d+) 页/.exec(params.prompt);
        if (m) {
          const num = Number(m[1]);
          if (num === 2) slide2HtmlPrompt = params.prompt;
          const sHtml = `<style data-loom-slide-css="${num}">.s${num}-wrap{color:var(--accent);}</style><section class="loom-slide" data-loom-slide="${num}" data-slide="${num}">${num === 2 ? richSvg : `<h2>P${num}</h2>`}</section>`;
          yield { type: "text", text: sHtml };
          yield { type: "done", text: sHtml };
          return;
        }
        yield { type: "text", text: slide1Shell };
        yield { type: "done", text: slide1Shell };
      },
    };

    const res = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: runtime as never,
      format: "presentation",
      slideOutline: outline,
      enablePerSlideDeckInTests: true,
      enableDedicatedSvgInTests: true,
    });
    expect(dedicatedSvgCalls).toBe(1);
    expect(slide2HtmlPrompt).toContain("<pre-authored-slide-svg>");
    expect(slide2HtmlPrompt).toContain('id="s2-g"');
    expect(res.html).toContain('id="s2-g"');
  });
});
