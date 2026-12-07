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
});
