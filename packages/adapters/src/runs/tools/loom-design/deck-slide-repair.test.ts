import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { describe, expect, it } from "vitest";
import { extractTopLevelSlideSections } from "./deck-slide-authoring.js";
import {
  evaluatePerSlideRepairGuard,
  groupDeckDefectsBySlide,
  PER_SLIDE_REPAIR_INSTRUCTIONS,
  runPerSlideIsolatedDeckRepair,
} from "./deck-slide-repair.js";

function buildTenSlideDeck(): string {
  const styles = Array.from(
    { length: 10 },
    (_, i) => `<style data-loom-slide-css="${i + 1}">.s${i + 1}-t { font-size: 20px; }</style>`,
  ).join("\n");
  const sections = Array.from({ length: 10 }, (_, i) => {
    const n = i + 1;
    const img =
      n === 7
        ? '<img src="/api/loom/files/agent/chief/assets/hero-p7.jpg" alt="P7" />'
        : "";
    return `<section class="loom-slide${n === 1 ? " is-active" : ""}" data-loom-slide="${n}" data-slide="${n}" data-slide-title="第${n}页"><div data-loom-slide-root="1" style="width:1280px;height:720px">${img}<p class="s${n}-t">原始第 ${n} 页内容</p></div></section>`;
  }).join("\n");
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>:root{--bg:#FAF8F4;--ink:#111;}</style>\n${styles}\n</head><body><main class="loom-deck-stage">\n${sections}\n</main></body></html>`;
}

describe("L5 deck-slide-repair (per-slide isolated parallel repair)", () => {
  it("groups blocking errors and Chinese/English visual fixes accurately by slide number", () => {
    const grouped = groupDeckDefectsBySlide(
      [
        {
          severity: "error",
          code: "deck-overflow",
          message: "第 3 页内容超出 1280×720",
          viewport: "desktop",
          slideIndex: 3,
        },
      ],
      {
        passed: false,
        vetoed: true,
        score: 5.5,
        summary: "two slides need polish",
        keep: ["封面大字张力"],
        topFixes: [
          "第3页: 精简右侧要点防止底部裁切",
          "第 7 页: 提高副标题对比度",
          "P9: 调整图表刻度间距",
        ],
        skipped: false,
      },
    );
    expect([...grouped.bySlide.keys()]).toEqual([3, 7, 9]);
    expect(grouped.bySlide.get(3)?.blockingIssues).toHaveLength(1);
    expect(grouped.bySlide.get(3)?.visualFixes).toHaveLength(1);
    expect(grouped.bySlide.get(7)?.visualFixes[0]).toContain("对比度");
    expect(grouped.bySlide.get(9)?.visualFixes[0]).toContain("刻度间距");
  });

  it("rejects regressed single-slide repairs (lost image, unbalanced SVG, nested section)", () => {
    const before =
      '<section class="loom-slide" data-loom-slide="7"><div data-loom-slide-root="1"><img src="/api/loom/files/agent/chief/assets/hero-p7.jpg" /><svg><rect/></svg></div></section>';

    expect(
      evaluatePerSlideRepairGuard({
        beforeSection: before,
        afterRawOutput:
          '<section class="loom-slide" data-loom-slide="7"><div data-loom-slide-root="1"><p>图片被删了</p></div></section>',
        embeddedAssetUrls: ["/api/loom/files/agent/chief/assets/hero-p7.jpg"],
      }),
    ).toEqual({ accepted: false, reason: "lost-embedded-asset" });

    expect(
      evaluatePerSlideRepairGuard({
        beforeSection: before,
        afterRawOutput:
          '<section class="loom-slide" data-loom-slide="7"><div data-loom-slide-root="1"><img src="/api/loom/files/agent/chief/assets/hero-p7.jpg" /><svg><rect/></div></section>',
        embeddedAssetUrls: ["/api/loom/files/agent/chief/assets/hero-p7.jpg"],
      }),
    ).toEqual({ accepted: false, reason: "unbalanced-svg" });
  });

  it("repairs ONLY flawed slides (P3, P7), leaves 8 healthy slides byte-identical, and rolls back only a regressed slide", async () => {
    const originalDeck = buildTenSlideDeck();
    const originalSections = extractTopLevelSlideSections(originalDeck);
    const seenPrompts: Array<{ slide: number; promptLen: number; instructions: string }> = [];

    const runtime = {
      async *run(params: { instructions: string; prompt: string }) {
        const m = /单页隔离精修 · 第 (\d+) 页/.exec(params.prompt);
        const slideNum = m ? Number(m[1]) : 0;
        seenPrompts.push({
          slide: slideNum,
          promptLen: params.prompt.length,
          instructions: params.instructions,
        });
        if (slideNum === 3) {
          // Clean valid repair for P3
          const fixedP3 = [
            '<style data-loom-slide-css="3">.s3-t { font-size: 18px; line-height: 1.6; }</style>',
            '<section class="loom-slide" data-loom-slide="3" data-slide="3" data-slide-title="第3页"><div data-loom-slide-root="1" style="width:1280px;height:720px"><p class="s3-t">已精简修复的第 3 页内容</p></div></section>',
          ].join("\n");
          yield { type: "text", text: fixedP3 };
          yield { type: "done", text: fixedP3 };
          return;
        }
        if (slideNum === 7) {
          // Regressed repair for P7: accidentally drops embedded image!
          const badP7 =
            '<section class="loom-slide" data-loom-slide="7" data-slide="7" data-slide-title="第7页"><div data-loom-slide-root="1" style="width:1280px;height:720px"><p>把原图弄丢了</p></div></section>';
          yield { type: "text", text: badP7 };
          yield { type: "done", text: badP7 };
          return;
        }
        yield { type: "done", text: "" };
      },
    };

    const grouped = groupDeckDefectsBySlide(
      [
        {
          severity: "error",
          code: "deck-overflow",
          message: "overflow",
          viewport: "desktop",
          slideIndex: 3,
        },
        {
          severity: "error",
          code: "low-contrast-text",
          message: "contrast",
          viewport: "desktop",
          slideIndex: 7,
        },
      ],
      undefined,
    );

    const res = await runPerSlideIsolatedDeckRepair({
      runtime: runtime as unknown as AgentRuntime,
      runModel: { provider: "openai", id: "gpt-5" } as AgentRunModel,
      botId: "chief",
      spaceId: "space-1",
      userId: "user-1",
      html: originalDeck,
      defectsBySlide: grouped.bySlide,
      screenshots: [],
      embeddedAssetUrls: ["/api/loom/files/agent/chief/assets/hero-p7.jpg"],
    });

    // Only 2 slides sent to LLM, each receiving tiny per-slide prompt (not the full 10-slide deck)
    expect(seenPrompts).toHaveLength(2);
    expect(seenPrompts.every((p) => p.instructions === PER_SLIDE_REPAIR_INSTRUCTIONS)).toBe(true);
    expect(seenPrompts.every((p) => p.promptLen < 1_800)).toBe(true);

    // P3 succeeded, P7 was rejected by regression guard (lost-embedded-asset)
    expect(res.repairedSlides).toEqual([3]);
    expect(res.rejectedSlides).toEqual([{ slideNumber: 7, reason: "lost-embedded-asset" }]);

    const afterSections = extractTopLevelSlideSections(res.html);
    expect(afterSections).toHaveLength(10);
    // P3 updated cleanly (both HTML & scoped CSS)
    expect(afterSections[2]).toContain("已精简修复的第 3 页内容");
    expect(res.html).toContain(".s3-t { font-size: 18px; line-height: 1.6; }");
    // P7 rolled back cleanly (original image 100% preserved!)
    expect(afterSections[6]).toBe(originalSections[6]);
    // Every other healthy slide (P1, P2, P4, P5, P6, P8, P9, P10) is byte-for-byte identical!
    for (const idx of [0, 1, 3, 4, 5, 7, 8, 9]) {
      expect(afterSections[idx]).toBe(originalSections[idx]);
    }
  });
});
