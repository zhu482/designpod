// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  buildPrintableDeckHtml,
  buildSingleSlideDocument,
  extractSlideFromSingleDocument,
  parsePresentationDeck,
  serializePresentationDeck,
} from "./deck-codec";

const CUSTOM_STAGE_DECK = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>先别拍</title>
<style>
  :root { --paper: #f3eee6; --ink: #1c1915; }
  html, body { margin: 0; height: 100%; background: #e7e1d6; color: var(--ink); }
  .stage { width: 100%; height: 100%; background: var(--paper); position: relative; }
  .loom-slide { display: none; position: absolute; inset: 0; padding: 7% 7.5% 8%; }
  .loom-slide.is-active { display: block; }
  h1 { font-size: 96px; margin: 0; }
</style>
</head>
<body>
<div class="stage" id="deck">
  <section class="loom-slide cover is-active" data-loom-slide="1" data-slide-title="先别拍" data-speaker-notes="开场备注">
    <h1>先别拍</h1>
    <p>副标题内容</p>
  </section>
  <section class="loom-slide" data-loom-slide="2" data-slide-title="第二页">
    <h2>请先排队</h2>
  </section>
</div>
</body>
</html>`;

describe("deck-codec stage & slide style preservation", () => {
  it("captures outer .stage class and preserves .loom-slide.is-active in single-slide documents", () => {
    const deck = parsePresentationDeck(CUSTOM_STAGE_DECK, "先别拍", "zh-CN");
    expect(deck.stageClassAttr).toBe("stage");
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]?.classAttr).toBe("cover");

    const single = buildSingleSlideDocument(deck, deck.slides[0]!);
    const parsedSingle = new DOMParser().parseFromString(single, "text/html");
    const stage = parsedSingle.body.querySelector("[data-loom-slide-stage]");
    const root = parsedSingle.body.querySelector("[data-loom-slide-root]");

    expect(stage?.classList.contains("stage")).toBe(true);
    expect(root?.classList.contains("loom-slide")).toBe(true);
    expect(root?.classList.contains("is-active")).toBe(true);
    expect(root?.classList.contains("cover")).toBe(true);
    expect(root?.getAttribute("data-loom-slide-wrapper")).toBe("1");

    // Fallback background uses zero-specificity :where(...) so .stage / author body CSS wins.
    const canvasStyle =
      parsedSingle.head.querySelector("style[data-loom-slide-canvas]")?.textContent ?? "";
    expect(canvasStyle).toContain(":where(html, body)");
    expect(canvasStyle).not.toMatch(/html,\s*body\s*\{[^}]*background:\s*#ffffff/);
  });

  it("round-trips extract -> serialize -> buildPrintableDeckHtml without nesting stage or double-wrapping slide", () => {
    const deck = parsePresentationDeck(CUSTOM_STAGE_DECK, "先别拍", "zh-CN");
    const single = buildSingleSlideDocument(deck, deck.slides[0]!);
    const editedDoc = single.replace("副标题内容", "修改后的副标题");

    const updatedSlide = extractSlideFromSingleDocument(editedDoc, deck.slides[0]!, 0, "zh-CN");
    expect(updatedSlide.classAttr).toBe("cover");
    expect(updatedSlide.bodyHtml).not.toContain("data-loom-slide-stage");
    expect(updatedSlide.bodyHtml).not.toContain("data-loom-slide-root");
    expect(updatedSlide.bodyHtml).toContain("修改后的副标题");

    const nextDeck = { ...deck, slides: [updatedSlide, deck.slides[1]!] };
    const serialized = serializePresentationDeck(nextDeck, "zh-CN");
    const serializedDoc = new DOMParser().parseFromString(serialized, "text/html");
    const section = serializedDoc.querySelector('section[data-loom-slide="1"]');
    expect(section?.classList.contains("stage")).toBe(true);
    expect(section?.classList.contains("loom-slide")).toBe(true);
    expect(section?.classList.contains("cover")).toBe(true);
    expect(section?.querySelector("[data-loom-slide-stage]")).toBeNull();
    expect(section?.querySelectorAll("[data-loom-slide-root]")).toHaveLength(1);
    expect(section?.querySelector("[data-loom-slide-root]")?.classList.contains("loom-slide")).toBe(
      false,
    );

    const printHtml = buildPrintableDeckHtml(nextDeck, "zh-CN");
    expect(printHtml).toContain('class="loom-print-slide stage cover"');

    // Re-opening a serialized deck must preserve `.stage` and slide classes on [data-loom-slide-root]
    const reopenedDeck = parsePresentationDeck(serialized, "先别拍", "zh-CN");
    const reopenedSingle = buildSingleSlideDocument(reopenedDeck, reopenedDeck.slides[0]!);
    const parsedReopened = new DOMParser().parseFromString(reopenedSingle, "text/html");
    const reopenedRoots = parsedReopened.body.querySelectorAll("[data-loom-slide-root]");
    expect(reopenedRoots).toHaveLength(1);
    const reopenedRoot = reopenedRoots[0]!;
    expect(reopenedRoot.classList.contains("stage")).toBe(true);
    expect(reopenedRoot.classList.contains("loom-slide")).toBe(true);
    expect(reopenedRoot.classList.contains("is-active")).toBe(true);
    expect(reopenedRoot.classList.contains("cover")).toBe(true);
  });

  it("activates compound `.loom-slide.active` rules and forces visibility in single-slide, printable, and serialized outputs when slides hide via opacity/visibility/clip-path", () => {
    const CLIP_PATH_ACTIVE_DECK = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>手作之诚与工业之思</title>
  <style>
    .presentation-stage { background: #FCF9F7; position: relative; }
    .loom-slide {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      clip-path: inset(0 0 0 100%);
      transition: clip-path 970ms ease, opacity 700ms ease;
    }
    .loom-slide.active {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      clip-path: inset(0 0 0 0);
    }
    .loom-slide.previous {
      opacity: 0;
      visibility: hidden;
    }
  </style>
</head>
<body>
  <div class="presentation-stage">
    <section class="loom-slide active" data-loom-slide="1" data-slide-title="封面">
      <h1>手作之诚与工业之思</h1>
    </section>
    <section class="loom-slide previous" data-loom-slide="2" data-slide-title="历史缘起">
      <h2>1851 水晶宫博览会</h2>
    </section>
  </div>
</body>
</html>`;

    const deck = parsePresentationDeck(CLIP_PATH_ACTIVE_DECK, "工艺美术运动", "zh-CN");
    expect(deck.slides).toHaveLength(2);
    // Transient transition classes like `active` / `previous` must be stripped cleanly
    expect(deck.slides[0]?.classAttr).toBe("");
    expect(deck.slides[1]?.classAttr).toBe("");

    // Single-slide document for editor & sidebar thumbnails MUST include `active` + visibility overrides
    const single2 = buildSingleSlideDocument(deck, deck.slides[1]!);
    const parsed2 = new DOMParser().parseFromString(single2, "text/html");
    const root2 = parsed2.body.querySelector("[data-loom-slide-root]");
    expect(root2?.classList.contains("loom-slide")).toBe(true);
    expect(root2?.classList.contains("is-active")).toBe(true);
    expect(root2?.classList.contains("active")).toBe(true);
    const canvasStyle =
      parsed2.head.querySelector("style[data-loom-slide-canvas]")?.textContent ?? "";
    expect(canvasStyle).toContain("opacity: 1 !important;");
    expect(canvasStyle).toContain("visibility: visible !important;");
    expect(canvasStyle).toContain("clip-path: none !important;");

    // Printable deck MUST also guarantee slide visibility
    const printable = buildPrintableDeckHtml(deck, "zh-CN");
    expect(printable).toContain("opacity: 1 !important;");
    expect(printable).toContain("clip-path: none !important;");

    // Serialized deck MUST activate `.active` on slide 1 and toggle it in playback script
    const serialized = serializePresentationDeck(deck, "zh-CN");
    const serializedDoc = new DOMParser().parseFromString(serialized, "text/html");
    const sec1 = serializedDoc.querySelector('section[data-loom-slide="1"]');
    expect(sec1?.classList.contains("is-active")).toBe(true);
    expect(sec1?.classList.contains("active")).toBe(true);
    expect(serialized).toContain('var activeClasses = ["is-active","active"]');
  });

  it("preserves per-slide data-loom-slide='N' wrapper for scoped CSS across single-slide editor, extract, serialize, print, and auto-heals clobbered duplicate-1 decks", () => {
    const SCOPED_CSS_DECK = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>Loom 2.0</title>
  <style data-loom-slide-css="2">
    [data-loom-slide="2"] .s2-kicker { position: absolute; left: 64px; top: 72px; }
  </style>
  <style data-loom-slide-css="3">
    [data-loom-slide="3"] [data-loom-slide-root] { background: #050505; }
  </style>
</head>
<body>
  <main class="loom-deck-stage">
    <section class="loom-slide is-active" data-loom-slide="1" data-slide-title="封面">
      <div class="s1-root" data-loom-slide-root="1"><h1>Loom 2.0</h1></div>
    </section>
    <section class="loom-slide" data-loom-slide="2" data-slide-title="行业痛点">
      <div class="s2-root" data-loom-slide-root="1"><div class="s2-kicker">02</div><h2>痛点</h2></div>
    </section>
    <section class="loom-slide" data-loom-slide="3" data-slide-title="核心架构">
      <div class="s3-root" data-loom-slide-root="1"><h2>架构</h2></div>
    </section>
  </main>
</body>
</html>`;

    const deck = parsePresentationDeck(SCOPED_CSS_DECK, "Loom 2.0", "zh-CN");
    expect(deck.slides.map((s) => s.loomSlideAttr)).toEqual(["1", "2", "3"]);

    // 1. Single-slide document MUST keep an ancestor [data-loom-slide="2"] shell around .s2-root
    const single2 = buildSingleSlideDocument(deck, deck.slides[1]!);
    const doc2 = new DOMParser().parseFromString(single2, "text/html");
    expect(doc2.querySelector('[data-loom-slide="2"] .s2-kicker')).not.toBeNull();
    expect(doc2.querySelector('[data-loom-slide="2"] [data-loom-slide-root]')).not.toBeNull();

    // 2. Round-trip extract -> serialize MUST preserve data-loom-slide="2" and "3" without nesting shells
    const edited2 = extractSlideFromSingleDocument(
      single2.replace("痛点", "更新后的痛点"),
      deck.slides[1]!,
      1,
      "zh-CN",
    );
    expect(edited2.loomSlideAttr).toBe("2");
    expect(edited2.bodyHtml).not.toContain("data-loom-slide-shell");
    expect(edited2.bodyHtml).toContain("更新后的痛点");

    const serialized = serializePresentationDeck(
      { ...deck, slides: [deck.slides[0]!, edited2, deck.slides[2]!] },
      "zh-CN",
    );
    const serDoc = new DOMParser().parseFromString(serialized, "text/html");
    expect(serDoc.querySelector('section[data-loom-slide="1"]')).not.toBeNull();
    expect(serDoc.querySelector('section[data-loom-slide="2"]')).not.toBeNull();
    expect(serDoc.querySelector('section[data-loom-slide="3"]')).not.toBeNull();

    // 3. Printable deck MUST also emit data-loom-slide="2" and "3"
    const printable = buildPrintableDeckHtml(deck, "zh-CN");
    expect(printable).toContain('data-loom-slide="2"');
    expect(printable).toContain('data-loom-slide="3"');

    // 4. Auto-heal previously saved decks where the old serializer clobbered every slide to data-loom-slide="1"
    const clobbered = SCOPED_CSS_DECK.replace('data-loom-slide="2"', 'data-loom-slide="1"').replace(
      'data-loom-slide="3"',
      'data-loom-slide="1"',
    );
    const healed = parsePresentationDeck(clobbered, "Loom 2.0", "zh-CN");
    expect(healed.slides.map((s) => s.loomSlideAttr)).toEqual(["1", "2", "3"]);
  });

  it("preserves authored .loom-deck-stage background when body uses a dark outer letterbox and slide roots are transparent", () => {
    const WARM_STAGE_DECK = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>GOLDEN HOUR · 金毛高端品牌画册</title>
  <style>
    :root { --bg: #F0EDE8; --bg-flip: #171718; --ink: #171718; }
    html, body { background: #111112; color: var(--ink); }
    .loom-deck-stage { width: 1280px; height: 720px; background: var(--bg); box-shadow: 0 24px 80px rgba(0,0,0,0.45); }
    .loom-slide { position: absolute; inset: 0; opacity: 0; }
    .loom-slide.is-active { opacity: 1; }
    [data-loom-slide-root="1"] { background: transparent; }
  </style>
  <style data-loom-slide-css="2">
    [data-loom-slide="2"] .s2-root { background: var(--bg-flip); color: var(--bg); }
  </style>
</head>
<body>
  <div class="loom-deck-viewport">
    <main class="loom-deck-stage" id="loom-deck-stage">
      <section class="loom-slide is-active" data-loom-slide="1" data-slide-title="封面">
        <div data-loom-slide-root="1" style="width:1280px;height:720px;background:transparent;"><h1>GOLDEN HOUR</h1></div>
      </section>
      <section class="loom-slide" data-loom-slide="2" data-slide-title="品牌哲学">
        <div data-loom-slide-root="1" class="s2-root"><h2>克制美学</h2></div>
      </section>
    </main>
  </div>
</body>
</html>`;

    const deck = parsePresentationDeck(WARM_STAGE_DECK, "GOLDEN HOUR", "zh-CN");
    expect(deck.hasDeckStage).toBe(true);
    expect(deck.stageClassAttr).toBeUndefined();

    // 1. Single-slide editor & thumbnail document MUST wrap with .loom-deck-stage so var(--bg) (#F0EDE8) applies instead of leaking body's #111112
    const single1 = buildSingleSlideDocument(deck, deck.slides[0]!);
    const doc1 = new DOMParser().parseFromString(single1, "text/html");
    const stage1 = doc1.body.querySelector("[data-loom-slide-stage]");
    expect(stage1).not.toBeNull();
    expect(stage1?.classList.contains("loom-deck-stage")).toBe(true);
    expect(
      stage1?.querySelector('[data-loom-slide="1"] [data-loom-slide-root="1"]'),
    ).not.toBeNull();

    // 2. Printable HTML MUST include .loom-deck-stage and NOT clobber it with hardcoded background: #ffffff
    const printable = buildPrintableDeckHtml(deck, "zh-CN");
    expect(printable).toContain('class="loom-print-slide loom-deck-stage"');
    const printStyle =
      new DOMParser()
        .parseFromString(printable, "text/html")
        .head.querySelector("style[data-loom-print-runtime]")?.textContent ?? "";
    expect(printStyle).not.toMatch(/\.loom-print-slide\s*\{[^}]*background:\s*#ffffff/);

    // 3. Round-trip extract -> serialize MUST keep <main class="loom-deck-stage"> without duplicating loom-deck-stage on <section> or painting #ffffff over .loom-slide
    const edited1 = extractSlideFromSingleDocument(
      single1.replace("GOLDEN HOUR", "GOLDEN HOUR 2026"),
      deck.slides[0]!,
      0,
      "zh-CN",
    );
    const serialized = serializePresentationDeck(
      { ...deck, slides: [edited1, deck.slides[1]!] },
      "zh-CN",
    );
    const serDoc = new DOMParser().parseFromString(serialized, "text/html");
    const serSection1 = serDoc.querySelector('section[data-loom-slide="1"]');
    expect(serSection1?.classList.contains("loom-deck-stage")).toBe(false);
    const runtimeStyle =
      serDoc.head.querySelector("style[data-loom-deck-runtime]")?.textContent ?? "";
    expect(runtimeStyle).not.toMatch(/\.loom-slide\s*\{[^}]*background:\s*#ffffff/);

    // 4. Re-opening the saved deck MUST still preserve hasDeckStage & .loom-deck-stage in editor
    const reopened = parsePresentationDeck(serialized, "GOLDEN HOUR", "zh-CN");
    expect(reopened.hasDeckStage).toBe(true);
    const reopenedSingle1 = buildSingleSlideDocument(reopened, reopened.slides[0]!);
    const reopenedDoc1 = new DOMParser().parseFromString(reopenedSingle1, "text/html");
    expect(
      reopenedDoc1.body
        .querySelector("[data-loom-slide-stage]")
        ?.classList.contains("loom-deck-stage"),
    ).toBe(true);
  });

  it("preserves authored <body> background/theme classes and non-framing inline styles across single-slide, print, and serialized outputs", () => {
    const BODY_STYLED_DECK = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>暖纸画册</title>
  <style>.loom-slide { display: none; } .loom-slide.is-active { display: block; }</style>
</head>
<body class="bg-[#F6F1EA] text-[#1D1B18] antialiased" style="font-family: Georgia, serif; margin: 24px; overflow: auto;">
  <main class="loom-deck-stage">
    <section class="loom-slide is-active" data-loom-slide="1"><h1>封面</h1></section>
    <section class="loom-slide" data-loom-slide="2"><h2>目录</h2></section>
  </main>
</body>
</html>`;

    const deck = parsePresentationDeck(BODY_STYLED_DECK, "暖纸画册", "zh-CN");
    expect(deck.bodyClassAttr).toBe("bg-[#F6F1EA] text-[#1D1B18] antialiased");
    expect(deck.bodyStyleAttr).toBe("font-family: Georgia, serif");

    const single = buildSingleSlideDocument(deck, deck.slides[0]!);
    const singleDoc = new DOMParser().parseFromString(single, "text/html");
    expect(singleDoc.body.className).toContain("bg-[#F6F1EA]");
    expect(singleDoc.body.getAttribute("style")).toContain("font-family: Georgia, serif");
    expect(singleDoc.body.getAttribute("style")).toContain("width:1280px;height:720px");

    const printable = buildPrintableDeckHtml(deck, "zh-CN");
    const printDoc = new DOMParser().parseFromString(printable, "text/html");
    expect(printDoc.body.className).toContain("bg-[#F6F1EA]");
    expect(printDoc.head.querySelector("style[data-loom-print-runtime]")?.textContent).not.toMatch(
      /\.loom-print-slide\s*\{[^}]*background:\s*#ffffff/,
    );

    const serialized = serializePresentationDeck(deck, "zh-CN");
    const serDoc = new DOMParser().parseFromString(serialized, "text/html");
    expect(serDoc.body.className).toContain("bg-[#F6F1EA]");
    expect(serDoc.body.getAttribute("style")).toContain("font-family: Georgia, serif");
    expect(serDoc.head.querySelector("style[data-loom-deck-runtime]")?.textContent).not.toMatch(
      /\.loom-slide\s*\{[^}]*background:\s*#ffffff/,
    );
  });

  it("preserves <html> theme attributes and direct <body> <style> blocks across detail view, print, and serialization", () => {
    const HTML_THEME_DECK = `<!DOCTYPE html>
<html lang="zh-CN" class="dark" data-theme="obsidian" style="--accent: #E5532F; overflow: hidden;">
<head>
  <meta charset="UTF-8">
  <title>深色主题</title>
</head>
<body class="bg-[#0A0A0B] text-white">
  <style>.loom-slide{display:none}.loom-slide.is-active{display:flex}html.dark h1{color:var(--accent)}</style>
  <main class="loom-deck-stage">
    <section class="loom-slide is-active" data-loom-slide="1"><h1>深色封面</h1></section>
    <section class="loom-slide" data-loom-slide="2"><h2>第二页</h2></section>
  </main>
</body>
</html>`;

    const deck = parsePresentationDeck(HTML_THEME_DECK, "深色主题", "zh-CN");
    expect(deck.htmlClassAttr).toBe("dark");
    expect(deck.htmlThemeAttr).toBe("obsidian");
    expect(deck.htmlStyleAttr).toBe("--accent: #E5532F");
    expect(deck.headMarkup).toContain("html.dark h1{color:var(--accent)}");

    const single = buildSingleSlideDocument(deck, deck.slides[0]!);
    const singleDoc = new DOMParser().parseFromString(single, "text/html");
    expect(singleDoc.documentElement.className).toBe("dark");
    expect(singleDoc.documentElement.getAttribute("data-theme")).toBe("obsidian");
    expect(singleDoc.documentElement.getAttribute("style")).toBe("--accent: #E5532F");
    expect(singleDoc.head.textContent).toContain("html.dark h1{color:var(--accent)}");

    const serialized = serializePresentationDeck(deck, "zh-CN");
    const serDoc = new DOMParser().parseFromString(serialized, "text/html");
    expect(serDoc.documentElement.className).toBe("dark");
    expect(serDoc.documentElement.getAttribute("data-theme")).toBe("obsidian");
    expect(serDoc.documentElement.getAttribute("style")).toBe("--accent: #E5532F");
  });

  it("preserves authored <body> animation scripts across parse/save and enables live CSS/JS motion in present mode without affecting edit mode", () => {
    const ANIMATED_DECK = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>动效演示</title>
  <style>
    .loom-slide { opacity: 0; transform: translateY(16px); transition: opacity 0.5s ease, transform 0.5s ease; }
    .loom-slide.is-active { opacity: 1; transform: translateY(0); }
    .loom-slide.active .metric { animation: pulseIn 0.6s ease both; }
  </style>
</head>
<body>
  <main class="loom-deck-stage">
    <section class="loom-slide is-active" data-loom-slide="1"><h1 class="metric">99.4%</h1></section>
    <section class="loom-slide" data-loom-slide="2"><h2>第二页</h2></section>
  </main>
  <script data-loom-deck-runtime="1">window.addEventListener("keydown", function(e){ if (e.key === "ArrowRight") {} });</script>
  <script>
    window.addEventListener("keydown", function (e) { if (e.key === "ArrowRight") document.querySelector(".loom-slide"); });
  </script>
  <script>
    requestAnimationFrame(function animateMetric() {
      var el = document.querySelector(".metric");
      if (el) el.dataset.animated = "1";
    });
  </script>
</body>
</html>`;

    const deck = parsePresentationDeck(ANIMATED_DECK, "动效演示", "zh-CN");
    // Only the authored animation script is retained (Loom runtime & pure-nav script are dropped)
    expect(deck.bodyScripts).toHaveLength(1);
    expect(deck.bodyScripts?.[0]).toContain("animateMetric");

    // 1. Default edit mode remains static (transition: none !important, immediate active classes, no body scripts)
    const editSingle = buildSingleSlideDocument(deck, deck.slides[0]!);
    expect(editSingle).toContain("transition: none !important;");
    expect(editSingle).not.toContain("animateMetric");
    expect(editSingle).not.toContain("data-loom-present-motion");
    const editDoc = new DOMParser().parseFromString(editSingle, "text/html");
    expect(editDoc.body.querySelector("[data-loom-slide-root]")?.classList.contains("is-active")).toBe(true);

    // 2. Present mode unlocks CSS transitions/keyframes, defers active classes via rAF, and re-injects body scripts
    const presentSingle = buildSingleSlideDocument(deck, deck.slides[0]!, { mode: "present" });
    expect(presentSingle).not.toContain("transition: none !important;");
    expect(presentSingle).not.toContain("transform: none !important;");
    expect(presentSingle).toContain("loomPresentSlideFade");
    expect(presentSingle).toContain("prefers-reduced-motion: reduce");
    expect(presentSingle).toContain('data-loom-present-motion="1"');
    expect(presentSingle).toContain("animateMetric");
    const presentDoc = new DOMParser().parseFromString(presentSingle, "text/html");
    const presentRoot = presentDoc.body.querySelector("[data-loom-slide-root]");
    // Deferred activation: not pre-stamped with is-active before first paint
    expect(presentRoot?.classList.contains("is-active")).toBe(false);

    // 3. Saving the deck back via serializePresentationDeck retains authored animation scripts
    const saved = serializePresentationDeck(deck, "zh-CN");
    expect(saved).toContain("animateMetric");
  });

  it("strips .loom-hud controls and injects <base href> for unified canvas/detail single-slide rendering", () => {
    const HUD_DECK = `<!DOCTYPE html><html><head><title>Linear 拆解</title></head><body>
      <main class="loom-deck-stage">
        <section class="loom-slide is-active" data-loom-slide="1">
          <div data-loom-slide-root="1"><h1>Linear 拆解</h1><nav class="loom-hud">1 / 8</nav></div>
        </section>
      </main>
    </body></html>`;

    const deck = parsePresentationDeck(HUD_DECK, "Linear 拆解", "zh-CN");
    const single = buildSingleSlideDocument(deck, deck.slides[0]!, {
      mode: "edit",
      baseHref: "http://localhost:3000/api/loom/files/agent/bot-1/outputs/presentations/demo.html",
    });
    expect(single).toContain(
      '<base href="http://localhost:3000/api/loom/files/agent/bot-1/outputs/presentations/demo.html" />',
    );
    expect(single).toContain(".loom-hud,");
    expect(single).toContain("[data-loom-anim]");
    const doc = new DOMParser().parseFromString(single, "text/html");
    expect(doc.querySelector(".loom-hud")).toBeNull();
  });
});
