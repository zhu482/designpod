import { describe, expect, it } from "vitest";
import { injectAdaptiveDeckMotionIntoHtml, selectDeckMotionProfile } from "./deck-motion.js";

describe("deck-motion", () => {
  it("selects adaptive motion profiles by aesthetic, mode, and explicit prompt override", () => {
    expect(selectDeckMotionProfile({ deckAesthetic: "科技发布会" })).toBe("keynote");
    expect(selectDeckMotionProfile({ deckAesthetic: "先锋品牌视觉" })).toBe("keynote");
    expect(selectDeckMotionProfile({ deckAesthetic: "静奢画册" })).toBe("editorial");
    expect(selectDeckMotionProfile({ deckAesthetic: "当代编辑社论" })).toBe("editorial");
    expect(selectDeckMotionProfile({ deckAesthetic: "国际瑞士网格" })).toBe("precision");
    expect(selectDeckMotionProfile({ deckAesthetic: "工程蓝图" })).toBe("precision");
    expect(
      selectDeckMotionProfile({
        deckAesthetic: "科技发布会",
        prompt: "做一个极简纯静态 PPT，不要动效",
      }),
    ).toBe("none");
    expect(
      selectDeckMotionProfile({
        deckAesthetic: "静奢画册",
        prompt: "加上发布会动效",
      }),
    ).toBe("keynote");
    // Adapts directly to bespoke DESIGN.md when no hardcoded aesthetic string is supplied
    expect(
      selectDeckMotionProfile({
        designSystemMarkdown: "polarity: dark\nmaterials: obsidian-keynote",
      }),
    ).toBe("keynote");
    expect(
      selectDeckMotionProfile({
        designSystemMarkdown: "typography:\n  display: Playfair Display\n画册静奢纸面",
      }),
    ).toBe("editorial");
    expect(
      selectDeckMotionProfile({
        designSystemMarkdown: "typography:\n  body: IBM Plex Sans\n瑞士网格精密数据看板",
      }),
    ).toBe("precision");
  });

  it("injects adaptive motion idempotently with print, reduced-motion, and audit guards", () => {
    const sample = `<!doctype html><html><head><title>Deck</title></head><body><section class="loom-slide is-active"><div data-loom-slide-root="1"><h1>Title</h1></div></section></body></html>`;
    const first = injectAdaptiveDeckMotionIntoHtml(sample, { profile: "keynote" });
    expect(first.injected).toBe(true);
    expect(first.html).toContain('data-loom-deck-motion="keynote"');
    expect(first.html).toContain("prefers-reduced-motion:reduce");
    expect(first.html).toContain("data-loom-audit");
    expect(first.html).toContain("isAuditMode");
    expect(first.html).toContain("snapToFinalState");
    expect(first.html).toContain("animateSvgStrokes");
    expect(first.html).toContain("animateBigNumbers");
    expect(first.html).toContain("/[:/]/");

    // Idempotent second call
    const second = injectAdaptiveDeckMotionIntoHtml(first.html, { profile: "keynote" });
    expect(second.injected).toBe(false);
    expect(second.html).toBe(first.html);

    // None profile does nothing
    const noneRes = injectAdaptiveDeckMotionIntoHtml(sample, { profile: "none" });
    expect(noneRes.injected).toBe(false);
    expect(noneRes.html).toBe(sample);

    // Bespoke author-written slide motion is preserved intact (only lightweight export/audit guard injected)
    const authored = `<!doctype html><html><head><style>@keyframes heroCut{from{clip-path:inset(0 0 100% 0)}to{clip-path:inset(0 0 0 0)}}.loom-slide.is-active h1{animation:heroCut 520ms cubic-bezier(0.16,1,0.3,1) both}</style></head><body><section class="loom-slide is-active"><div data-loom-slide-root="1"><h1>Title</h1></div></section></body></html>`;
    const guarded = injectAdaptiveDeckMotionIntoHtml(authored, { profile: "keynote" });
    expect(guarded.injected).toBe(true);
    expect(guarded.html).toContain('data-loom-deck-motion="authored-guard"');
    expect(guarded.html).not.toContain("loomSlideEnter");
  });
});
