import { describe, expect, it, vi } from "vitest";
import type { SlideOutline } from "./artifact-generation-engine.js";
import {
  activateSlideInStreamingPreviewHtml,
  buildStreamingPreviewHtml,
  composeInFlightSlidePreviewHtml,
  extractSharedHeadStyleForBatch,
  extractTopLevelSlideSections,
  extractValidStandaloneSlideSvg,
  mergeParallelDeckSlidesHtml,
  runStreamingHtmlArtifactGeneration,
  selectDedicatedSvgSlideNumbers,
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
    expect(instructions).not.toContain("网页硬工程与中文排版底线");

    const web = capturingRuntime(DECK_HTML);
    await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: web.runtime as never,
      format: "webpage",
    });
    expect(web.seen[0]?.instructions).toContain("网页硬工程与中文排版底线");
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

  it("extracts shared head CSS and merges parallel slides cleanly without duplicating is-active", () => {
    const shell = [
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">',
      "<style>:root { --bg: #F6F4EF; --ink: #111; } .loom-slide { display: none; }</style>",
      "<style data-loom-runtime>.runtime { opacity: 1; }</style>",
      '</head><body><main class="loom-deck">',
      '<section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><div><section class="nested">inner</section><h1>P1</h1></div></section>',
      '</main><div class="loom-deck-hud"><span>1 / 1</span></div></body></html>',
    ].join("\n");

    const sharedCss = extractSharedHeadStyleForBatch(shell);
    expect(sharedCss).toContain("--bg: #F6F4EF");
    expect(sharedCss).not.toContain(".runtime");
    expect(extractTopLevelSlideSections(shell)).toHaveLength(1);

    const merged = mergeParallelDeckSlidesHtml(shell, [
      {
        slideNumber: 3,
        rawOutput:
          '<style data-loom-slide-css="3">.s3-grid{display:grid;}</style><section class="loom-slide is-active" data-loom-slide="3" data-slide="3"><h2>P3</h2></section>',
      },
      {
        slideNumber: 2,
        rawOutput:
          '<style data-loom-slide-css="2">.s2-box{gap:16px;}</style><section class="loom-slide is-active" data-loom-slide="2" data-slide="2"><h2>P2</h2></section>',
      },
    ]);
    expect(merged.addedSlides).toBe(2);
    expect(merged.totalSlides).toBe(3);
    expect(extractTopLevelSlideSections(merged.html)).toHaveLength(3);
    expect(merged.html).toContain('<style data-loom-slide-css="2">');
    expect(merged.html).toContain('<style data-loom-slide-css="3">');
    expect(merged.html).toContain("<span>1 / 3</span>");
    expect(merged.html.indexOf("<h2>P2</h2>")).toBeLessThan(merged.html.indexOf("<h2>P3</h2>"));
    const activeMatches = merged.html.match(/\bis-active\b/g) ?? [];
    expect(activeMatches).toHaveLength(1);
  });

  it("caps dedicated standalone SVG passes at <=2 ultra-complex slides and decouples per-slide image waits", async () => {
    const sixSlideOutline: SlideOutline = {
      mode: "balanced",
      storyline: "架构演进与增长",
      titleGrammar: "claim",
      visualDirection: { aesthetic: "工程蓝图", tone: "dark", iconFamily: "lucide" },
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "mono-statement",
          rhythm: "anchor",
          title: "P1 封面",
          coreMessage: "开场",
          items: [],
          image: "",
        },
        {
          role: "metrics",
          archetype: "kpi-band",
          rhythm: "dense",
          title: "P2 核心指标",
          coreMessage: "简单 KPI",
          items: [{ label: "Q4", detail: "+40%" }],
          image: "",
        },
        {
          role: "process",
          archetype: "layered-stack",
          rhythm: "dense",
          title: "P3 三层零拷贝存储架构",
          coreMessage: "架构分层",
          items: [{ label: "内核", detail: "直通" }],
          image: "",
        },
        {
          role: "breakdown",
          archetype: "hub-spoke",
          rhythm: "dense",
          title: "P4 分布式调度拓扑",
          coreMessage: "拓扑互联",
          items: [{ label: "节点", detail: "自治" }],
          image: "",
        },
        {
          role: "process",
          archetype: "layered-stack",
          rhythm: "dense",
          title: "P5 数据流水线架构",
          coreMessage: "第三张架构页应受上限约束",
          items: [{ label: "管道", detail: "异步" }],
          image: "",
        },
        {
          role: "case",
          archetype: "split-asymmetric",
          rhythm: "anchor",
          title: "P6 实拍产品展示",
          coreMessage: "慢图页",
          items: [],
          image: "studio hardware photo",
        },
      ],
    };

    const dedicated = selectDedicatedSvgSlideNumbers(sixSlideOutline);
    expect(dedicated.size).toBe(3); // layered-stack (3, 5) + hub-spoke (4); typographic kpi-band (2) stays single-pass
    expect(dedicated.has(1)).toBe(false); // cover never uses dedicated SVG
    expect(dedicated.has(2)).toBe(false); // typographic kpi-band stays single-pass
    expect(dedicated.has(6)).toBe(false); // photo slide stays on image track
    expect(dedicated.has(3)).toBe(true);
    expect(dedicated.has(4)).toBe(true);
    expect(dedicated.has(5)).toBe(true);
    // Explicit maxCount=2 still prioritizes the highest-complexity architecture slides
    const top2 = selectDedicatedSvgSlideNumbers(sixSlideOutline, undefined, 2);
    expect(top2.size).toBe(2);
    expect(top2.has(3)).toBe(true);
    expect(top2.has(4)).toBe(true);

    // Delayed Slide 6 image must NOT block Slide 1 or non-image Slides 2..5 from finishing!
    let resolveSlide6Image!: () => void;
    const slide6ImagePromise = new Promise<void>((res) => {
      resolveSlide6Image = res;
    });
    const startedOrder: number[] = [];
    const slide1Shell =
      '<!DOCTYPE html><html lang="zh-CN"><head><style>:root{--bg:#0A0A0B;--accent:#6B92B9}.loom-slide{display:none;width:1280px;height:720px}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage"><section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>P1</h1></section></main></body></html>';

    const runtime = {
      async *run(params: { prompt: string }) {
        const m = /单页精工任务 · 第 (\d+) 页/.exec(params.prompt);
        const num = m ? Number(m[1]) : 1;
        startedOrder.push(num);
        if (num === 5) {
          // By the time non-image Slide 5 starts, Slide 6 has NOT started yet because its image is pending!
          expect(startedOrder).not.toContain(6);
          resolveSlide6Image();
        }
        const text =
          num === 1
            ? slide1Shell
            : `<style data-loom-slide-css="${num}">.s${num}-ok{color:var(--accent);}</style><section class="loom-slide" data-loom-slide="${num}" data-slide="${num}"><h2>P${num}</h2></section>`;
        yield { type: "text", text };
        yield { type: "done", text };
      },
    };

    const result = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: runtime as never,
      format: "presentation",
      slideOutline: sixSlideOutline,
      deckImagePromisesBySlide: new Map([[6, slide6ImagePromise]]),
      enablePerSlideDeckInTests: true,
    });
    expect(extractTopLevelSlideSections(result.html)).toHaveLength(6);
    expect(startedOrder[0]).toBe(1);
    expect(startedOrder[startedOrder.length - 1]).toBe(6);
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

    expect(
      extractValidStandaloneSlideSvg("<svg viewBox='0 0 100 100'><rect/></svg>", 2),
    ).toBeNull();
    const richSvg = [
      '<svg data-loom-diagram="1" viewBox="0 0 1120 430">',
      '<defs><linearGradient id="s2-g"><stop offset="0%" stop-color="#B64A3A"/></linearGradient></defs>',
      '<text x="40" y="48" font-size="28">郡县三级治理架构</text>',
      '<g data-layer="grid"><line x1="40" y1="100" x2="1080" y2="100"/><line x1="40" y1="220" x2="1080" y2="220"/><line x1="40" y1="340" x2="1080" y2="340"/></g>',
      '<g data-layer="geometry"><rect x="100" y="80" width="200" height="60"/><rect x="460" y="80" width="200" height="60"/><rect x="820" y="80" width="200" height="60"/><polygon points="1,1 2,2 3,3"/><polygon points="4,4 5,5 6,6"/><polygon points="7,7 8,8 9,9"/></g>',
      '<g data-layer="accents"><circle cx="200" cy="220" r="10"/><circle cx="200" cy="220" r="4"/><path d="M 200 140 C 200 180 560 180 560 220"/></g>',
      '<g data-layer="annotations"><line x1="200" y1="220" x2="260" y2="260"/><text x="270" y="264" font-size="14">中央直管</text></g>',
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
        if (params.prompt.includes("独立高精 SVG 精绘任务")) {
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

  it("activates the currently authored/completed slide in ephemeral streaming previews while keeping final saved HTML anchored on Slide 1", async () => {
    const multiDeck = [
      '<!DOCTYPE html><html lang="zh-CN"><head><style>.loom-slide{display:none}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage">',
      '<section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>封面</h1></section>',
      '<section class="loom-slide" data-loom-slide="2" data-slide="2"><h2>市场规模</h2></section>',
      '<section class="loom-slide" data-loom-slide="3" data-slide="3"><h2>核心方案</h2></section>',
      '</main><div class="hud"><span>1 / 3</span></div></body></html>',
    ].join("");

    // 1. Explicit target slide activation + static HUD counter sync
    const activated3 = activateSlideInStreamingPreviewHtml(multiDeck, 3, 5);
    expect(activated3.activeSlideNumber).toBe(3);
    expect(activated3.html).toContain('class="loom-slide" data-loom-slide="1"');
    expect(activated3.html).toContain('class="loom-slide is-active" data-loom-slide="3"');
    expect(activated3.html).toContain("<span>3 / 5</span>");
    expect(
      extractTopLevelSlideSections(activated3.html).filter((s) => /\bis-active\b/.test(s)),
    ).toHaveLength(1);

    // 2. Single-pass `buildStreamingPreviewHtml(..., { activateLatestSlide: true })` flips to latest slide
    const singlePassPreview = buildStreamingPreviewHtml(multiDeck, undefined, [], {
      activateLatestSlide: true,
      totalSlides: 3,
    });
    expect(singlePassPreview).not.toBeNull();
    expect(singlePassPreview).toContain('class="loom-slide is-active" data-loom-slide="3"');
    expect(singlePassPreview).not.toContain('class="loom-slide is-active" data-loom-slide="1"');

    // 3. In-flight partial slide composer suppresses unclosed <style> FOUC and activates valid mid-stream slide
    const shell =
      '<!DOCTYPE html><html><head><style>:root{--bg:#FAF8F4}.loom-slide{display:none}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage"><section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>封面标题内容充足</h1></section></main><span>1 / 4</span></body></html>';
    expect(
      composeInFlightSlidePreviewHtml(
        shell,
        [],
        { slideNumber: 2, rawSoFar: "<style>.s2-a{color:red;" },
        4,
      ),
    ).toBeNull();
    const inFlight = composeInFlightSlidePreviewHtml(
      shell,
      [],
      {
        slideNumber: 2,
        rawSoFar:
          '<style data-loom-slide-css="2">.s2-box{padding:48px}</style><section class="loom-slide" data-loom-slide="2" data-slide="2"><div data-loom-slide-root="1"><h2>第二页实时正在流式绘制中，展示核心增长指标与结构化要点</h2><p>正',
      },
      4,
    );
    expect(inFlight).not.toBeNull();
    expect(inFlight).toContain('class="loom-slide is-active" data-loom-slide="2"');
    expect(inFlight).toContain('data-loom-slide-css="2"');
    expect(inFlight).toContain("<span>2 / 4</span>");

    // 4. End-to-end parallel authoring: onStreamPreview shows Slides 2, 3, 4 activating live,
    //    while final persisted `res.html` still has ONLY Slide 1 marked `is-active`.
    const outline: SlideOutline = {
      mode: "balanced",
      storyline: "实时流式翻页验证",
      titleGrammar: "claim",
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "mono-statement",
          rhythm: "anchor",
          title: "年度复盘",
          coreMessage: "开场",
          items: [],
          image: "",
        },
        {
          role: "metrics",
          archetype: "kpi-band",
          rhythm: "dense",
          title: "收入增长",
          coreMessage: "增长",
          items: [],
          image: "",
        },
        {
          role: "process",
          archetype: "timeline-rail",
          rhythm: "dense",
          title: "落地节奏",
          coreMessage: "节奏",
          items: [],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "明年目标",
          coreMessage: "收束",
          items: [],
          image: "",
        },
      ],
    };
    const runtime = {
      async *run(params: { prompt: string }) {
        const m = /单页精工任务 · 第 (\d+) 页/.exec(params.prompt);
        if (m) {
          const num = Number(m[1]);
          const body = `<style data-loom-slide-css="${num}">.s${num}-v{color:#111;}</style><section class="loom-slide" data-loom-slide="${num}" data-slide="${num}"><div data-loom-slide-root="1"><h2>第 ${num} 页完整内容输出，确保达到预览最小字符阈值与稳定结构</h2></div></section>`;
          yield { type: "text", text: body };
          yield { type: "done", text: body };
          return;
        }
        yield { type: "text", text: shell };
        yield { type: "done", text: shell };
      },
    };

    const previewFrames: Array<{ html: string; statusText?: string }> = [];
    const res = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: runtime as never,
      format: "presentation",
      slideOutline: outline,
      enablePerSlideDeckInTests: true,
      onStreamPreview: (frame) => {
        previewFrames.push(frame);
      },
    });

    const activatedSlideNums = new Set<number>();
    for (const frame of previewFrames) {
      const m = /<section\b[^>]*\bis-active\b[^>]*\bdata-loom-slide="(\d+)"/i.exec(frame.html);
      if (m?.[1]) activatedSlideNums.add(Number(m[1]));
    }
    expect(activatedSlideNums.has(2)).toBe(true);
    expect(activatedSlideNums.has(3)).toBe(true);
    expect(activatedSlideNums.has(4)).toBe(true);
    expect(previewFrames.some((f) => /第 [234] 页/.test(f.statusText ?? ""))).toBe(true);

    // Final saved HTML MUST remain anchored on Slide 1 ONLY!
    const finalSections = extractTopLevelSlideSections(res.html);
    expect(finalSections).toHaveLength(4);
    expect(finalSections[0]).toContain("is-active");
    expect(finalSections.slice(1).every((s) => !/\bis-active\b/.test(s))).toBe(true);
  });

  it("recovers transiently failing parallel slides through retries and sequential missing-slide recovery without dropping slides", async () => {
    const fiveSlideOutline: SlideOutline = {
      mode: "balanced",
      storyline: "微软 50 年完整演进",
      titleGrammar: "topic",
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "封面",
          coreMessage: "1975-2026",
          items: [],
          image: "",
        },
        {
          role: "process",
          archetype: "timeline-rail",
          rhythm: "dense",
          title: "全景时间轴",
          coreMessage: "三次跃迁",
          items: [],
          image: "",
        },
        {
          role: "case",
          archetype: "split-asymmetric",
          rhythm: "dense",
          title: "DOS 时代",
          coreMessage: "起步",
          items: [],
          image: "",
        },
        {
          role: "comparison",
          archetype: "compare-columns",
          rhythm: "dense",
          title: "云为先重生",
          coreMessage: "转折",
          items: [],
          image: "",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "结语",
          coreMessage: "自我更新",
          items: [],
          image: "",
        },
      ],
    };

    const slide1Shell =
      '<!DOCTYPE html><html><head><style>:root{--bg:#0A0A0B;--accent:#6096BA}.loom-slide{display:none}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage"><section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>封面</h1></section></main><span>1 / 1</span></body></html>';

    const attemptsBySlide = new Map<number, number>();
    const runtime = {
      async *run(params: { prompt: string; runId?: string }) {
        const m = /单页精工任务 · 第 (\d+) 页/.exec(params.prompt);
        if (!m) {
          yield { type: "text", text: slide1Shell };
          yield { type: "done", text: slide1Shell };
          return;
        }
        const num = Number(m[1]);
        const count = (attemptsBySlide.get(num) ?? 0) + 1;
        attemptsBySlide.set(num, count);
        // Slide 2 hits rate-limit twice during parallel wave, succeeds on 3rd attempt (text fallback).
        if (num === 2 && count <= 2) {
          throw Object.assign(new Error("429 Too Many Requests"), { status: 429 });
        }
        // Slide 4 fails all 3 parallel attempts and only succeeds on sequential recovery sweep (4th attempt).
        if (num === 4 && count <= 3) {
          throw Object.assign(new Error("503 Service Unavailable"), { status: 503 });
        }
        const html = `<section class="loom-slide" data-loom-slide="${num}" data-slide="${num}"><h2>P${num}</h2></section>`;
        yield { type: "text", text: html };
        yield { type: "done", text: html };
      },
    };

    const res = await runStreamingHtmlArtifactGeneration({
      ...base,
      runtime: runtime as never,
      format: "presentation",
      slideOutline: fiveSlideOutline,
      enablePerSlideDeckInTests: true,
    });

    const sections = extractTopLevelSlideSections(res.html);
    expect(sections).toHaveLength(5);
    expect(sections.map((s) => /data-loom-slide="(\d+)"/.exec(s)?.[1])).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(attemptsBySlide.get(2)).toBe(3);
    expect(attemptsBySlide.get(4)).toBe(4);
  });

  it("throws an explicit incomplete-deck error instead of silently shipping a truncated presentation when a slide fails permanently", async () => {
    const fourSlideOutline: SlideOutline = {
      mode: "balanced",
      storyline: "完整性校验",
      titleGrammar: "topic",
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "封面",
          coreMessage: "开场",
          items: [],
          image: "",
        },
        {
          role: "process",
          archetype: "timeline-rail",
          rhythm: "dense",
          title: "失联页",
          coreMessage: "模拟永久失败",
          items: [],
          image: "",
        },
        {
          role: "case",
          archetype: "split-asymmetric",
          rhythm: "dense",
          title: "第三页",
          coreMessage: "正常",
          items: [],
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

    const slide1Shell =
      '<!DOCTYPE html><html><head><style>.loom-slide{display:none}.loom-slide.is-active{display:block}</style></head><body><main class="loom-deck-stage"><section class="loom-slide is-active" data-loom-slide="1" data-slide="1"><h1>封面</h1></section></main></body></html>';

    const runtime = {
      async *run(params: { prompt: string }) {
        const m = /单页精工任务 · 第 (\d+) 页/.exec(params.prompt);
        if (!m) {
          yield { type: "text", text: slide1Shell };
          yield { type: "done", text: slide1Shell };
          return;
        }
        const num = Number(m[1]);
        if (num === 2) {
          throw new Error("persistent upstream failure");
        }
        const html = `<section class="loom-slide" data-loom-slide="${num}" data-slide="${num}"><h2>P${num}</h2></section>`;
        yield { type: "text", text: html };
        yield { type: "done", text: html };
      },
    };

    await expect(
      runStreamingHtmlArtifactGeneration({
        ...base,
        runtime: runtime as never,
        format: "presentation",
        slideOutline: fourSlideOutline,
        enablePerSlideDeckInTests: true,
      }),
    ).rejects.toThrow(/缺少第 2 页/);
  });
});
