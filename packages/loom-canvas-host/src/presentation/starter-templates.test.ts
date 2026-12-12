// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { parsePresentationDeck } from "./deck-codec";
import { buildLayoutSlideBody, PRESENTATION_LAYOUTS } from "./layouts";
import {
  DEFAULT_BLANK_SLIDE_BODY,
  DEFAULT_BLANK_SLIDE_BODY_EN,
  DEFAULT_NEW_PRESENTATION_HTML,
  DEFAULT_NEW_PRESENTATION_HTML_EN,
} from "./runtime";

const STOCK_HOST_RE = /https?:\/\/(?:images\.)?(?:unsplash|pexels|pixabay)\.com\b/i;
const PILL_BADGE_RE = /border-radius\s*:\s*999(?:9)?px/i;

function stripStyleBlocks(html: string): string {
  return html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
}

describe("presentation starter templates and layout presets", () => {
  it.each([
    ["zh-CN", DEFAULT_NEW_PRESENTATION_HTML],
    ["en-US", DEFAULT_NEW_PRESENTATION_HTML_EN],
  ])(
    "starter deck (%s) uses canonical slide metadata, no pill badges, and no stock URLs",
    (locale, html) => {
      const deck = parsePresentationDeck(html, undefined, locale);
      expect(deck.slides).toHaveLength(3);
      for (const slide of deck.slides) {
        expect(slide.notes.trim().length).toBeGreaterThan(0);
        expect(STOCK_HOST_RE.test(slide.bodyHtml)).toBe(false);
        expect(PILL_BADGE_RE.test(slide.bodyHtml)).toBe(false);
        expect(slide.bodyHtml).toContain('data-slide-footer="1"');
      }
      const bodyOnly = stripStyleBlocks(html);
      expect(bodyOnly).toContain('data-slide-role="cover"');
      expect(bodyOnly).toContain('data-slide-archetype="mono-statement"');
      expect(bodyOnly).toContain('data-slide-role="argument"');
      expect(bodyOnly).toContain('data-slide-archetype="compare-columns"');
      expect(bodyOnly).toContain('data-slide-role="closing"');
      expect(bodyOnly).toContain('data-slide-archetype="closing-action"');
    },
  );

  it("all layout presets and blank bodies avoid stock URLs, pill badges, and sub-14px text", () => {
    const samples: Array<{ label: string; html: string }> = [
      { label: "blank-zh", html: DEFAULT_BLANK_SLIDE_BODY },
      { label: "blank-en", html: DEFAULT_BLANK_SLIDE_BODY_EN },
    ];
    for (const layout of PRESENTATION_LAYOUTS) {
      samples.push({
        label: `${layout.id}:zh`,
        html: buildLayoutSlideBody(layout.id, "16:9", "zh-CN"),
      });
      samples.push({
        label: `${layout.id}:en`,
        html: buildLayoutSlideBody(layout.id, "16:9", "en-US"),
      });
    }

    for (const sample of samples) {
      expect(STOCK_HOST_RE.test(sample.html), sample.label).toBe(false);
      expect(PILL_BADGE_RE.test(sample.html), sample.label).toBe(false);
      expect(sample.html, sample.label).toContain('data-slide-footer="1"');
      for (const match of sample.html.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)) {
        const px = Number(match[1]);
        expect(px, `${sample.label} font-size ${px}px`).toBeGreaterThanOrEqual(14);
      }
    }

    const splitZh = buildLayoutSlideBody("split-media", "16:9", "zh-CN");
    expect(splitZh).toContain("<img ");
    expect(splitZh).toContain('src="data:image/svg+xml');
  });
});
