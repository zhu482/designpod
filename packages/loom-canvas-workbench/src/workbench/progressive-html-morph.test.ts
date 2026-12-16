// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { emitLoomCanvasEvent } from "../platform/canvas-event-bus";
import {
  measureDocumentContentHeight,
  morphProgressiveDocument,
  PROGRESSIVE_IFRAME_SHELL_HTML,
  progressiveHtmlStreamStore,
} from "./progressive-html-morph";

function createLiveIframeDoc(): Document {
  const parser = new DOMParser();
  return parser.parseFromString(PROGRESSIVE_IFRAME_SHELL_HTML, "text/html");
}

describe("Idiomorph Progressive Webpage Preview", () => {
  it("morphs streamed HTML sections incrementally while preserving existing DOM node identity (zero flicker)", () => {
    const doc = createLiveIframeDoc();

    // Chunk 1: <style> + Hero header
    const chunk1 = `<!DOCTYPE html><html lang="zh-CN"><head><style>body{background:#faf8f5;color:#1c1917;}</style></head><body>
      <header id="hero"><h1>威尔士柯基简史</h1><div data-loom-img-slot="hero" style="aspect-ratio:16/9;"></div></header>
    `;
    const r1 = morphProgressiveDocument(doc, chunk1);
    expect(r1.addedElements).toBeGreaterThan(0);

    const heroNode = doc.getElementById("hero");
    expect(heroNode).not.toBeNull();
    expect(heroNode?.getAttribute("data-loom-grow")).toBe("1");
    expect(doc.head.querySelector('style[data-loom-stream-style="1"]')?.textContent).toContain(
      "#faf8f5",
    );

    // Parallel image finishes while HTML is still streaming -> fades into hero slot
    const rImg = morphProgressiveDocument(doc, chunk1, {
      hero: "/api/loom/files/agent/bot-1/outputs/images/corgi-hero.png",
    });
    expect(rImg.appliedImages).toBe(1);
    const slotEl = doc.querySelector('[data-loom-img-slot="hero"]');
    expect(slotEl?.getAttribute("data-loom-img-loaded")).toBe("true");
    const loadedImg = slotEl?.querySelector(
      'img[data-loom-slot-img="1"]',
    ) as HTMLImageElement | null;
    expect(loadedImg?.getAttribute("src")).toBe(
      "/api/loom/files/agent/bot-1/outputs/images/corgi-hero.png",
    );

    // Chunk 2: Timeline section streams in + partial unclosed script at tail
    const chunk2 = `${chunk1}
      <section id="timeline"><h2>历史时间线</h2><p>1107 年弗拉芒织工将矮腿牧牛犬带入威尔士。</p></section>
      <script>console.log("partial unclosed`;
    morphProgressiveDocument(doc, chunk2, {
      hero: "/api/loom/files/agent/bot-1/outputs/images/corgi-hero.png",
    });

    // CRITICAL: Original hero DOM node & loaded <img> are strictly the SAME live objects (zero reload/flicker!)
    expect(doc.getElementById("hero")).toBe(heroNode);
    expect(doc.querySelector('[data-loom-img-slot="hero"] img[data-loom-slot-img="1"]')).toBe(
      loadedImg,
    );
    // New section grew in smoothly and scripts were stripped cleanly
    const timelineNode = doc.getElementById("timeline");
    expect(timelineNode).not.toBeNull();
    expect(timelineNode?.getAttribute("data-loom-grow")).toBe("1");
    expect(doc.querySelectorAll("script")).toHaveLength(0);

    // Chunk 3: Footer arrives -> both hero and timeline keep exact node identity
    const chunk3 = `${chunk1}
      <section id="timeline"><h2>历史时间线</h2><p>1107 年弗拉芒织工将矮腿牧牛犬带入威尔士。</p></section>
      <footer id="foot">Canine Folio · 2026</footer>
    </body></html>`;
    morphProgressiveDocument(doc, chunk3, {
      hero: "/api/loom/files/agent/bot-1/outputs/images/corgi-hero.png",
    });
    expect(doc.getElementById("hero")).toBe(heroNode);
    expect(doc.getElementById("timeline")).toBe(timelineNode);
    expect(doc.getElementById("foot")?.textContent).toContain("Canine Folio");
  });

  it("routes loom:canvas-refresh-now streaming patches per cardId and auto-clears on terminal update", () => {
    const cardA = "basic-page-stream-a";
    const cardB = "basic-page-stream-b";
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = progressiveHtmlStreamStore.subscribe(cardA, listenerA);
    const unsubB = progressiveHtmlStreamStore.subscribe(cardB, listenerB);

    try {
      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "streaming",
        nodeIds: [cardA],
        streamPatch: {
          cardId: cardA,
          html: "<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><h1>Stream A</h1></body></html>",
        },
      });
      expect(listenerA).toHaveBeenCalledTimes(1);
      expect(listenerB).toHaveBeenCalledTimes(0);
      expect(progressiveHtmlStreamStore.get(cardA)?.html).toContain("Stream A");

      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "streaming",
        nodeIds: [cardA],
        streamPatch: {
          cardId: cardA,
          imageSlot: { slot: "hero", url: "/api/loom/files/agent/bot/hero.png" },
        },
      });
      expect(progressiveHtmlStreamStore.get(cardA)?.imageSlots.hero).toBe(
        "/api/loom/files/agent/bot/hero.png",
      );

      // Terminal commit clears ephemeral streaming state automatically
      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "updated",
        nodeIds: [cardA],
      });
      expect(progressiveHtmlStreamStore.get(cardA)).toBeUndefined();
    } finally {
      unsubA();
      unsubB();
    }
  });

  it("tracks non-blocking polish status across updated commits until done or cleared", () => {
    const cardId = "basic-page-polish-1";
    const listener = vi.fn();
    const unsub = progressiveHtmlStreamStore.subscribePolishingStatus(cardId, listener);

    try {
      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "streaming",
        nodeIds: [cardId],
        streamPatch: {
          cardId,
          statusText: "正在视觉体检…",
          polishPhase: "working",
        },
      });
      expect(progressiveHtmlStreamStore.getPolishingStatus(cardId)).toMatchObject({
        text: "正在视觉体检…",
        phase: "working",
      });

      // Card draft commit (`updated`) must NOT prematurely wipe active polishing badge
      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "updated",
        nodeIds: [cardId],
      });
      expect(progressiveHtmlStreamStore.getPolishingStatus(cardId)?.phase).toBe("working");

      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "streaming",
        nodeIds: [cardId],
        streamPatch: {
          cardId,
          statusText: "已自动精修 2 处细节 · v2",
          polishPhase: "done",
        },
      });
      expect(progressiveHtmlStreamStore.getPolishingStatus(cardId)).toMatchObject({
        text: "已自动精修 2 处细节 · v2",
        phase: "done",
      });

      emitLoomCanvasEvent("loom:canvas-refresh-now", {
        phase: "streaming",
        nodeIds: [cardId],
        streamPatch: {
          cardId,
          polishPhase: "clear",
        },
      });
      expect(progressiveHtmlStreamStore.getPolishingStatus(cardId)).toBeUndefined();
      expect(listener).toHaveBeenCalledTimes(3);
    } finally {
      progressiveHtmlStreamStore.clearPolishingStatus(cardId);
      unsub();
    }
  });

  it("forces scroll-reveal sections visible during streaming and preserves hydrated img slots across ticks", () => {
    expect(PROGRESSIVE_IFRAME_SHELL_HTML).toContain("[data-reveal]");
    expect(PROGRESSIVE_IFRAME_SHELL_HTML).toContain(".reveal");
    expect(PROGRESSIVE_IFRAME_SHELL_HTML).toContain("img[data-loom-image-prompt]:not([src])");

    const doc = document.implementation.createHTMLDocument("stream-img-slot");
    doc.documentElement.innerHTML = PROGRESSIVE_IFRAME_SHELL_HTML.replace(/^<!DOCTYPE html>/i, "");

    morphProgressiveDocument(
      doc,
      `<!DOCTYPE html><html><head><style>.reveal{opacity:0;}</style></head><body><section class="reveal"><img data-loom-img-slot="stream-slot-1" data-loom-image-prompt="hero scene" /></section></body></html>`,
      { "stream-slot-1": "/api/files/hero.png" },
    );

    const img = doc.querySelector(
      'img[data-loom-img-slot="stream-slot-1"]',
    ) as HTMLImageElement | null;
    expect(img?.getAttribute("src")).toBe("/api/files/hero.png");
    expect(img?.getAttribute("data-loom-img-loaded")).toBe("true");

    // Subsequent HTML chunk where the same <img> tag still has no `src` must NOT erase the hydrated src
    morphProgressiveDocument(
      doc,
      `<!DOCTYPE html><html><head><style>.reveal{opacity:0;}</style></head><body><section class="reveal"><img data-loom-img-slot="stream-slot-1" data-loom-image-prompt="hero scene" /></section><section class="reveal"><h2>Section 2</h2></section></body></html>`,
      {},
    );

    const imgAfter = doc.querySelector(
      'img[data-loom-img-slot="stream-slot-1"]',
    ) as HTMLImageElement | null;
    expect(imgAfter?.getAttribute("src")).toBe("/api/files/hero.png");
    expect(doc.body.textContent).toContain("Section 2");
  });

  it("pins 100vh stylesheet rules and --loom-fold-height during streaming so hero sections never stretch with iframe height", () => {
    const doc = createLiveIframeDoc();
    morphProgressiveDocument(
      doc,
      `<!DOCTYPE html><html><head><style>.hero{min-height:100vh;padding-top:10dvh;}</style></head><body><section class="hero min-h-screen">Hero</section></body></html>`,
      {},
      { foldHeight: 900 },
    );

    expect(doc.documentElement.style.getPropertyValue("--loom-fold-height")).toBe("900px");
    const streamedCss =
      doc.head.querySelector('style[data-loom-stream-style="1"]')?.textContent ?? "";
    expect(streamedCss).toContain("min-height:900px");
    expect(streamedCss).toContain("padding-top:90px");
    expect(PROGRESSIVE_IFRAME_SHELL_HTML).toContain(
      ".min-h-screen,.min-h-dvh,.min-h-svh,.min-h-lvh",
    );
  });

  it("pins inline vh styles during streaming and measures real content bottom without ratcheting on stretched viewports", () => {
    const doc = createLiveIframeDoc();
    morphProgressiveDocument(
      doc,
      `<!DOCTYPE html><html><head><style>body{margin:0;}</style></head><body><div data-loom-canvas-backdrop="1" style="height:100vh;"></div><main style="min-height:100vh;"><section id="s1">One</section><footer id="f1">End</footer></main></body></html>`,
      {},
      { foldHeight: 900 },
    );

    const main = doc.querySelector("main") as HTMLElement | null;
    expect(main?.getAttribute("style")).toContain("min-height:900px");

    const backdrop = doc.querySelector('[data-loom-canvas-backdrop="1"]') as HTMLElement;
    const s1 = doc.getElementById("s1") as HTMLElement;
    const f1 = doc.getElementById("f1") as HTMLElement;
    // Simulate a previously over-stretched 12344px iframe viewport + stretched wrapper while real content ends at 4619px.
    Object.defineProperty(doc, "defaultView", {
      configurable: true,
      value: {
        scrollY: 0,
        innerHeight: 12344,
        getComputedStyle: (el: Element) => ({
          display: "block",
          position: el === backdrop ? "fixed" : "relative",
          marginBottom: "0px",
          paddingBottom: "0px",
        }),
      },
    });
    backdrop.getBoundingClientRect = () =>
      ({ top: 0, bottom: 12344, height: 12344, width: 1440, left: 0, right: 1440 }) as DOMRect;
    main!.getBoundingClientRect = () =>
      ({ top: 0, bottom: 12344, height: 12344, width: 1440, left: 0, right: 1440 }) as DOMRect;
    s1.getBoundingClientRect = () =>
      ({ top: 0, bottom: 2400, height: 2400, width: 1440, left: 0, right: 1440 }) as DOMRect;
    f1.getBoundingClientRect = () =>
      ({ top: 4100, bottom: 4619, height: 519, width: 1440, left: 0, right: 1440 }) as DOMRect;

    expect(measureDocumentContentHeight(doc, 900)).toBe(4619);
  });
});
