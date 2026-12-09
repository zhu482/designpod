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
});
