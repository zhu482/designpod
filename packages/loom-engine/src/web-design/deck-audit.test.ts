import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { auditRenderedDeckHtml } from "./deck-audit.js";
import {
  auditDeckStatic,
  contrastRatio,
  evaluateDeckSlideMetrics,
  pickDeckScreenshotIndices,
} from "./deck-audit-eval.js";
import type { DeckSlideMetrics, DeckTextMetric } from "./deck-audit-script.js";
import {
  buildDeckShellOrchestratedInstructions,
  buildSingleSlideOrchestratedInstructions,
  loadCombinedSlidesSvgCraftDirective,
} from "./deck-director.js";
import { disposeThumbnailWorkers } from "./render-html-thumbnail.js";
import { buildSlidesGeneratorInstructions, loadSlidesCraftCoreDirective } from "./slides-craft.js";

afterAll(() => disposeThumbnailWorkers());

const SHELL_STYLE = `<style data-loom-deck-runtime="1">
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#141414}
.loom-deck-stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}
.loom-slide{display:none;width:1280px;height:720px;flex:none;overflow:hidden;transform-origin:center center}
.loom-slide.is-active{display:block}
</style>`;

function slide(
  n: number,
  attrs: { role: string; archetype: string; rhythm?: string },
  inner: string,
  bg = "#f7f9fc",
): string {
  return `<section class="loom-slide${n === 1 ? " is-active" : ""}" data-loom-slide="${n}" data-slide-title="第${n}页标题" data-slide-role="${attrs.role}" data-slide-archetype="${attrs.archetype}" data-slide-rhythm="${attrs.rhythm ?? "dense"}">
<div data-loom-slide-root="1" style="width:1280px;height:720px;box-sizing:border-box;overflow:hidden;position:relative;padding:56px 64px;background:${bg};color:#111827;font-family:sans-serif;">${inner}</div></section>`;
}

function deck(slides: string[]): string {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>t</title>${SHELL_STYLE}</head><body><main class="loom-deck-stage">${slides.join("\n")}</main></body></html>`;
}

const GOOD_DECK = deck([
  slide(
    1,
    { role: "cover", archetype: "mono-statement", rhythm: "anchor" },
    `<h1 style="margin:120px 0 0;font-size:72px;font-weight:700;line-height:1.15">复购贡献了<br>核心<span style="color:#1d4ed8">六成</span>增长</h1><p style="margin:24px 0 0;font-size:26px;color:#475569">2026 年度经营复盘</p>`,
  ),
  slide(
    2,
    { role: "breakdown", archetype: "ledger" },
    `<h2 style="margin:0 0 32px;font-size:40px;font-weight:600">增长来自三处</h2>
     <div style="font-size:22px;line-height:1.55"><p style="margin:0 0 20px">老客复购率提升到 41%，贡献最大</p><p style="margin:0 0 20px">新客获取成本下降 18%</p><p style="margin:0 0 20px">渠道结构更健康，直营占比过半</p></div>
     <div data-slide-footer="1" style="position:absolute;left:64px;bottom:20px;font-size:14px;color:#64748b">经营分析部 · 第 2 页</div>`,
  ),
  slide(
    3,
    { role: "metrics", archetype: "big-number" },
    `<h2 style="margin:0 0 24px;font-size:40px;font-weight:600">复购率</h2><div style="font-size:140px;font-weight:500;line-height:1">41%</div><p style="font-size:22px;color:#475569;margin:16px 0 0">较上一年提升 6.3 个百分点</p>`,
  ),
]);

const BAD_DECK = deck([
  slide(
    1,
    { role: "breakdown", archetype: "ledger" },
    `<h2 style="margin:0;font-size:22px">标题和正文一样大</h2>
     <p style="margin:0;font-size:22px">${"很长的一段正文内容。".repeat(30)}</p>
     <p style="margin:0;font-size:22px">${"另一段正文内容在这里继续。".repeat(30)}</p>
     <p style="margin:0;font-size:22px">${"第三段正文内容仍然继续。".repeat(30)}</p>
     <p style="margin:0;font-size:22px">${"第四段正文内容还是继续。".repeat(30)}</p>
     <p style="margin:0;font-size:22px;color:#cccccc">浅灰字压在浅底上看不清</p>
     <p style="margin:0;font-size:10px">十像素的小字</p>`,
    "#f2f2f2",
  ),
  slide(
    2,
    { role: "breakdown", archetype: "ledger" },
    `<h2 style="position:absolute;left:64px;top:64px;margin:0;font-size:40px">叠在一起的标题</h2>
     <p style="position:absolute;left:70px;top:70px;margin:0;font-size:30px">被盖住的另一行文字</p>`,
  ),
]);

function agentBrowserAvailable(): boolean {
  const res = spawnSync("agent-browser", ["--version"], {
    env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` },
  });
  return res.status === 0;
}

function textMetric(overrides: Partial<DeckTextMetric>): DeckTextMetric {
  return {
    x: 64,
    y: 100,
    w: 400,
    h: 40,
    fs: 24,
    fw: 400,
    chars: 10,
    color: [17, 24, 39, 1],
    bg: [247, 249, 252],
    footer: false,
    text: "示例文字内容",
    ...overrides,
  };
}

function slideMetric(overrides: Partial<DeckSlideMetrics>): DeckSlideMetrics {
  return {
    index: 1,
    title: "t",
    role: "breakdown",
    archetype: "ledger",
    rhythm: "dense",
    width: 1280,
    height: 720,
    rootScrollWidth: 1280,
    rootScrollHeight: 720,
    texts: [textMetric({})],
    media: [],
    boxes: [],
    clipped: [],
    pills: 0,
    hasBackgroundImage: false,
    ...overrides,
  };
}

describe("deck colour math", () => {
  it("computes WCAG contrast for opaque and translucent text", () => {
    expect(contrastRatio([0, 0, 0, 1], [255, 255, 255])).toBeCloseTo(21, 0);
    expect(contrastRatio([204, 204, 204, 1], [242, 242, 242])).toBeLessThan(2.2);
    expect(contrastRatio([0, 0, 0, 0.5], [255, 255, 255])).toBeLessThan(
      contrastRatio([0, 0, 0, 1], [255, 255, 255]),
    );
  });
});

describe("evaluateDeckSlideMetrics", () => {
  it("passes a healthy slide without issues", () => {
    expect(
      evaluateDeckSlideMetrics([
        slideMetric({
          texts: [
            textMetric({ fs: 40, chars: 8, y: 60, text: "标题文字" }),
            textMetric({ fs: 22, y: 140, text: "正文第一行内容" }),
            textMetric({ fs: 22, y: 190, text: "正文第二行内容" }),
            textMetric({ fs: 22, y: 240, text: "正文第三行内容" }),
          ],
          boxes: [{ x: 64, y: 60, w: 1100, h: 520 }],
        }),
      ]),
    ).toEqual([]);
  });

  it("flags overflow, clipping, overlap, tiny text and low contrast", () => {
    const issues = evaluateDeckSlideMetrics([
      slideMetric({
        rootScrollHeight: 910,
        clipped: [{ tag: "div", text: "被裁掉的文字" }],
        texts: [
          textMetric({ fs: 40, y: 60, text: "标题文字" }),
          textMetric({ fs: 22, y: 64, text: "压在标题上的文字" }),
          textMetric({ fs: 10, y: 300, text: "极小的字" }),
          textMetric({
            fs: 22,
            y: 400,
            color: [204, 204, 204, 1],
            bg: [242, 242, 242],
            text: "浅灰色文字",
          }),
          textMetric({ fs: 22, y: 700, h: 60, text: "掉出画面外" }),
        ],
        boxes: [{ x: 0, y: 0, w: 1280, h: 720 }],
      }),
    ]);
    const codes = issues.map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "deck-overflow",
        "deck-text-clipped",
        "deck-text-overlap",
        "deck-small-text",
        "low-contrast-text",
      ]),
    );
    expect(issues.find((i) => i.code === "low-contrast-text")?.severity).toBe("error");
    expect(issues.every((i) => i.slideIndex === 1)).toBe(true);
  });

  it("only warns about footer-free small text and skips uncertain backgrounds", () => {
    const issues = evaluateDeckSlideMetrics([
      slideMetric({
        texts: [
          textMetric({ fs: 40, text: "标题文字" }),
          textMetric({ fs: 13, y: 300, text: "十三像素小字" }),
          textMetric({ fs: 13, y: 680, footer: true, text: "页脚小字" }),
          textMetric({ fs: 22, y: 360, color: [204, 204, 204, 1], bg: null, text: "压在图上的字" }),
        ],
        boxes: [{ x: 64, y: 60, w: 1100, h: 520 }],
      }),
    ]);
    expect(issues.map((i) => i.code)).toEqual(["deck-small-text"]);
    expect(issues[0]?.severity).toBe("warning");
  });

  it("reports empty, hollow and weak-hierarchy slides but exempts free-layout roles", () => {
    const hollow = evaluateDeckSlideMetrics([
      slideMetric({ texts: [textMetric({ y: 60, h: 40 })], boxes: [] }),
    ]);
    expect(hollow.map((i) => i.code)).toContain("deck-hollow-slide");
    const cover = evaluateDeckSlideMetrics([
      slideMetric({ role: "cover", texts: [textMetric({ y: 300, h: 80, fs: 72 })] }),
    ]);
    expect(cover).toEqual([]);
    const empty = evaluateDeckSlideMetrics([slideMetric({ texts: [] })]);
    expect(empty.map((i) => i.code)).toEqual(["deck-empty-slide"]);
    const flat = evaluateDeckSlideMetrics([
      slideMetric({
        texts: [0, 1, 2, 3].map((k) =>
          textMetric({ fs: 22, y: 100 + k * 120, text: `同样大小${k}` }),
        ),
        boxes: [{ x: 64, y: 60, w: 1100, h: 560 }],
      }),
    ]);
    expect(flat.map((i) => i.code)).toContain("deck-weak-hierarchy");
  });
});

describe("auditDeckStatic", () => {
  it("accepts a well formed deck", () => {
    expect(auditDeckStatic(GOOD_DECK, { mode: "balanced" })).toEqual([]);
  });

  it("flags nested sections, placeholder copy, stock images, density and repeated archetypes", () => {
    const html = deck([
      slide(
        1,
        { role: "breakdown", archetype: "ledger" },
        `<img src="https://images.unsplash.com/photo-1" /><section><p>请输入标题</p></section>`,
      ),
      slide(2, { role: "breakdown", archetype: "ledger" }, `<p>${"很长的内容".repeat(80)}</p>`),
    ]);
    const codes = auditDeckStatic(html, { mode: "speaker" }).map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "deck-nested-section",
        "deck-placeholder-text",
        "deck-stock-image",
        "deck-over-density",
        "deck-adjacent-archetype",
      ]),
    );
  });
});

describe("pickDeckScreenshotIndices", () => {
  it("always includes first and last and prioritises problem slides", () => {
    expect(pickDeckScreenshotIndices(12, 6, [4])).toEqual(expect.arrayContaining([0, 11, 4]));
    expect(pickDeckScreenshotIndices(12, 6)).toHaveLength(6);
    expect(pickDeckScreenshotIndices(3, 6)).toEqual([0, 1, 2]);
    expect(pickDeckScreenshotIndices(0, 6)).toEqual([]);
  });
});

describe("deck craft core & orthogonal director", () => {
  it("mounts the shared single-source craft core, SVG base+delta, and motion director onto BOTH Slide 1 shell and parallel Slides 2..N", () => {
    const core = loadSlidesCraftCoreDirective();
    expect(core).toContain("1280×720");
    expect(buildSlidesGeneratorInstructions()).toContain(core ?? "never");
    const shellWithMotion = buildDeckShellOrchestratedInstructions({ enableMotionCraft: true });
    expect(shellWithMotion).toContain("1280×720");
    expect(shellWithMotion).toContain("演示文稿翻页动效与导出安全红线");
    expect(shellWithMotion).toContain("共享动效导演核心");
    const shellStatic = buildDeckShellOrchestratedInstructions({ enableMotionCraft: false });
    expect(shellStatic).not.toContain("共享动效导演核心");

    const singleSlideInst = buildSingleSlideOrchestratedInstructions({ enableMotionCraft: true });
    expect(singleSlideInst).toContain("AUTHORITY ORDER");
    expect(singleSlideInst).toContain("1280×720");
    expect(singleSlideInst).toContain("共享动效导演核心");
    expect(singleSlideInst).not.toContain("data-loom-deck-runtime");

    const combinedSvg = loadCombinedSlidesSvgCraftDirective();
    expect(combinedSvg).toContain("共享矢量工艺底座");
    expect(combinedSvg).toContain("演示文稿 1280×720 专属 SVG 增量规范");
  });

  it("respects bound DESIGN.md glass/bold/card-grid choices during metric evaluation", () => {
    const glassySlide = slideMetric({
      frostedGlassCount: 3,
      heavyCjkBoldCount: 2,
      borderedBoxCount: 5,
      texts: [
        textMetric({ fs: 44, chars: 8, y: 60, text: "液态玻璃海报" }),
        textMetric({ fs: 20, y: 140, text: "正文一" }),
        textMetric({ fs: 20, y: 190, text: "正文二" }),
        textMetric({ fs: 20, y: 240, text: "正文三" }),
      ],
      boxes: [{ x: 64, y: 60, w: 1100, h: 520 }],
    });
    const withoutSpec = evaluateDeckSlideMetrics([glassySlide]);
    expect(withoutSpec.some((i) => i.severity === "error")).toBe(true);

    const withAuthorizedSpec = evaluateDeckSlideMetrics([glassySlide], {
      designSystemMarkdown:
        "materials: liquid-glass backdrop-filter\nfontWeight: 700\nlayout: bento card-grid",
    });
    expect(withAuthorizedSpec).toEqual([]);
  });
});

describe.skipIf(!agentBrowserAvailable())("auditRenderedDeckHtml (headless)", () => {
  it("passes a good deck and flags every defect in a bad one", async () => {
    const shotDir = mkdtempSync(join(tmpdir(), "deck-audit-shots-"));
    try {
      const good = await auditRenderedDeckHtml(GOOD_DECK, {
        mode: "balanced",
        screenshotDir: shotDir,
      });
      expect(good.skippedReason).toBeUndefined();
      expect(good.slideCount).toBe(3);
      expect(good.issues.filter((i) => i.severity === "error")).toEqual([]);
      const goodCodes = good.issues.map((i) => i.code);
      expect(goodCodes).not.toContain("flat-zero-motion");
      expect(goodCodes).not.toContain("flat-missing-webfont");
      expect(good.screenshots.length).toBe(3);
      for (const shot of good.screenshots) expect(existsSync(shot.path)).toBe(true);

      const bad = await auditRenderedDeckHtml(BAD_DECK, { mode: "balanced" });
      const codes = new Set(bad.issues.map((i) => i.code));
      expect(bad.passed).toBe(false);
      expect(codes.has("deck-text-overlap")).toBe(true);
      expect(codes.has("deck-small-text")).toBe(true);
      expect(codes.has("low-contrast-text")).toBe(true);
      expect(codes.has("deck-overflow")).toBe(true);
    } finally {
      rmSync(shotDir, { recursive: true, force: true });
    }
  }, 60_000);
});
