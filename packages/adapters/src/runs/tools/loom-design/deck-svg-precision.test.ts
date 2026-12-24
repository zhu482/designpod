import { describe, expect, it } from "vitest";
import {
  buildPrecisionSvgPrompt,
  buildSlideDatavizSearchQuery,
  evaluateStandaloneSvgQuality,
  extractDesignTokensForSvg,
  resolveSlideSvgSlotSpec,
  runDedicatedPrecisionSvgPass,
  selectDedicatedSvgSlideNumbers,
} from "./deck-svg-precision.js";
import type { SlideOutline, SlideOutlineSlide } from "./slide-outline.js";

const RICH_FOUR_LAYER_SVG = [
  '<svg data-loom-chart="1" viewBox="0 0 1080 440">',
  '<defs><linearGradient id="s3-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#C84B31" stop-opacity="0.22"/><stop offset="100%" stop-color="#C84B31" stop-opacity="0"/></linearGradient></defs>',
  '<g data-layer="grid"><line x1="80" y1="80" x2="1000" y2="80" stroke="#DDD"/><line x1="80" y1="180" x2="1000" y2="180" stroke="#DDD"/><line x1="80" y1="280" x2="1000" y2="280" stroke="#DDD"/><line x1="80" y1="380" x2="1000" y2="380" stroke="#999"/></g>',
  '<g data-layer="geometry"><path d="M 80 340 L 380 260 L 680 170 L 980 96 L 980 380 L 80 380 Z" fill="url(#s3-area)"/><path d="M 80 340 L 380 260 L 680 170 L 980 96" fill="none" stroke="#C84B31" stroke-width="2.5"/><rect x="200" y="300" width="24" height="80"/><rect x="500" y="220" width="24" height="160"/><rect x="800" y="140" width="24" height="240"/></g>',
  '<g data-layer="accents"><circle cx="980" cy="96" r="10" fill="#C84B31" fill-opacity="0.16"/><circle cx="980" cy="96" r="4.5" fill="#C84B31"/><circle cx="680" cy="170" r="4" fill="#18181B"/></g>',
  '<g data-layer="annotations"><line x1="980" y1="96" x2="920" y2="54" stroke="#18181B"/><rect x="850" y="34" width="84" height="24" fill="#FAF8F4"/><text x="892" y="51" font-size="14" text-anchor="middle">+142%</text></g>',
  "</svg>",
].join("");

const BARE_THREE_BOX_SLOP_SVG = [
  '<svg data-loom-chart="1" viewBox="0 0 1080 440">',
  '<defs><linearGradient id="s3-g"><stop offset="0%" stop-color="#111"/></linearGradient></defs>',
  '<rect x="10" y="10" width="1060" height="420" stroke="#333" fill="none"/>',
  '<rect x="60" y="120" width="120" height="60"/>',
  '<line x1="180" y1="150" x2="300" y2="150"/>',
  "</svg>",
].join("");

const trendSlide: SlideOutlineSlide = {
  role: "trend",
  archetype: "chart-focus",
  rhythm: "dense",
  title: "Q1–Q4 复购营收折线趋势",
  coreMessage: "复购贡献逐季拉升至 62%",
  visualAnchor: "四季度平滑折线面积趋势图，突出 Q4 峰值差值",
  items: [
    { label: "Q1", detail: "31%" },
    { label: "Q4", detail: "62%（同比 +142%）" },
  ],
  image: "",
};

describe("deck-svg-precision", () => {
  it("builds morphology-specific semantic search queries and locks 1:1 archetype viewBox specs", () => {
    expect(buildSlideDatavizSearchQuery(trendSlide)).toContain("折线趋势");
    expect(
      buildSlideDatavizSearchQuery({
        ...trendSlide,
        visualAnchor: "双曲线折线面积图，含关键版本里程碑直接标注",
      }),
    ).toContain("折线趋势");
    const chartSpec = resolveSlideSvgSlotSpec(trendSlide);
    expect(chartSpec).toMatchObject({
      kind: "chart",
      viewBox: "0 0 1080 440",
      aspectCss: "1080 / 440",
    });

    const stackSlide: SlideOutlineSlide = {
      role: "process",
      archetype: "layered-stack",
      rhythm: "dense",
      title: "三层引擎系统架构",
      coreMessage: "控制面与执行面彻底解耦",
      items: [],
      image: "",
    };
    expect(buildSlideDatavizSearchQuery(stackSlide)).toContain("分层架构");
    expect(resolveSlideSvgSlotSpec(stackSlide)).toMatchObject({
      kind: "diagram",
      viewBox: "0 0 1120 430",
      aspectCss: "1120 / 430",
    });
  });

  it("extracts full :root variables and late palette tokens without blind truncation", () => {
    const longMd = [
      "# Deck DESIGN.md",
      "## 叙事说明",
      "A".repeat(3200),
      "## 色彩与材质系统",
      "- 背景：`#FAF8F4` 暖纸白",
      "- 唯一强调色：`#C84B31` 砖红",
    ].join("\n");
    const tokens = extractDesignTokensForSvg(
      longMd,
      ":root { --bg: #FAF8F4; --ink: #1C1917; --accent: #C84B31; }",
    );
    expect(tokens).toContain("--bg: #FAF8F4");
    expect(tokens).toContain("#C84B31");
  });

  it("enforces the 0ms static quality gate (rejecting bare/framed drafts, passing 4-layer SVGs)", () => {
    const bad = evaluateStandaloneSvgQuality(BARE_THREE_BOX_SLOP_SVG, 3, trendSlide.title);
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((i) => i.includes("图元过少"))).toBe(true);
    expect(bad.issues.some((i) => i.includes("外边框"))).toBe(true);

    const good = evaluateStandaloneSvgQuality(RICH_FOUR_LAYER_SVG, 3, trendSlide.title);
    expect(good.ok).toBe(true);
    expect(good.primitiveCount).toBeGreaterThanOrEqual(12);
    expect(good.layerCount).toBe(4);
    expect(good.svg).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  it("runs single-pass without retry when first SVG passes gate, and runs exactly 1 targeted retry on bare drafts", async () => {
    const calls: string[] = [];
    const retryRuntime = {
      async *run(params: { prompt: string }) {
        calls.push(params.prompt);
        const out = calls.length === 1 ? BARE_THREE_BOX_SLOP_SVG : RICH_FOUR_LAYER_SVG;
        yield { type: "text", text: out };
        yield { type: "done", text: out };
      },
    };

    const result = await runDedicatedPrecisionSvgPass({
      runtime: retryRuntime as never,
      runModel: { provider: "openai", id: "gpt-5" } as never,
      botId: "b1",
      spaceId: "s1",
      userId: "u1",
      genRunId: "gen-1",
      slideNumber: 3,
      slide: trendSlide,
      slotSpec: resolveSlideSvgSlotSpec(trendSlide),
      designSystemMarkdown: "## 配色\n- `--accent: #C84B31`",
      sharedCss: ":root{--bg:#FAF8F4;--accent:#C84B31}",
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("<precision-gate-retry>");
    expect(result.retried).toBe(true);
    expect(result.svg).toContain('data-layer="annotations"');
    expect(result.primitiveCount).toBeGreaterThanOrEqual(12);
  });

  it("covers complex visual-first chart/diagram slides up to default cap (6) while keeping typographic KPI bands single-pass and excluding cover, closing, and raster-image slides", () => {
    const outline: SlideOutline = {
      mode: "balanced",
      storyline: "全年业务复盘",
      titleGrammar: "claim",
      repairs: [],
      slides: [
        {
          role: "cover",
          archetype: "poster-bleed",
          rhythm: "anchor",
          title: "封面",
          coreMessage: "开场",
          items: [],
          image: "hero",
        },
        trendSlide,
        {
          role: "process",
          archetype: "timeline-rail",
          rhythm: "dense",
          title: "四个季度里程碑路线图",
          coreMessage: "演进",
          items: [],
          image: "",
        },
        {
          role: "breakdown",
          archetype: "layered-stack",
          rhythm: "dense",
          title: "三层系统架构",
          coreMessage: "架构",
          items: [],
          image: "",
        },
        {
          role: "comparison",
          archetype: "matrix-2x2",
          rhythm: "dense",
          title: "竞品四象限矩阵对比",
          coreMessage: "定位",
          items: [],
          image: "",
        },
        {
          role: "metrics",
          archetype: "kpi-band",
          rhythm: "dense",
          title: "核心业务指标条",
          coreMessage: "纯数字排印单遍直出",
          items: [],
          image: "",
        },
        {
          role: "case",
          archetype: "split-asymmetric",
          rhythm: "anchor",
          title: "客户实拍案例",
          coreMessage: "配图页",
          items: [],
          image: "office photo",
        },
        {
          role: "metrics",
          archetype: "chart-focus",
          rhythm: "dense",
          title: "强指定实拍配图页",
          coreMessage: "与生图严格互斥",
          items: [],
          image: "custom studio hardware photo",
        },
        {
          role: "closing",
          archetype: "closing-action",
          rhythm: "anchor",
          title: "总结",
          coreMessage: "收束",
          items: [],
          image: "",
        },
      ],
    };
    const picked = selectDedicatedSvgSlideNumbers(outline);
    expect(picked.size).toBe(4);
    expect(picked.has(1)).toBe(false);
    expect(picked.has(6)).toBe(false); // typographic kpi-band stays single-pass
    expect(picked.has(7)).toBe(false);
    expect(picked.has(8)).toBe(false);
    expect(picked.has(9)).toBe(false);
    expect(picked.has(2)).toBe(true);
    expect(picked.has(3)).toBe(true);
    expect(picked.has(4)).toBe(true);
    expect(picked.has(5)).toBe(true);

    // Explicit maxCount override still works deterministically
    expect(selectDedicatedSvgSlideNumbers(outline, undefined, 3).size).toBe(3);
  });

  it("embeds explicit Keep-Structure/Re-Skin transfer rules when a reference image is attached", () => {
    const prompt = buildPrecisionSvgPrompt({
      slideNumber: 3,
      slide: trendSlide,
      slotSpec: resolveSlideSvgSlotSpec(trendSlide),
      designTokens: ":root{--bg:#FAF8F4;--accent:#C84B31}",
      structureRef: {
        slideNumber: 3,
        role: "trend",
        title: trendSlide.title,
        sourceKind: "dataviz",
        item: {
          id: "dv-1",
          sourceId: "curated",
          sourceName: "curated",
          title: "The Economist Smooth Area Trend",
          category: "数据图表",
          scope: "module",
          carrier: "screenshot",
          styles: ["editorial"],
          tags: [],
          description: "Minimal hairline horizontal ticks with peak callout",
          thumbnailUrl: "",
          fetchedAt: 0,
        },
      },
      hasReferenceImage: true,
    });
    expect(prompt).toContain("视觉语法忠实还原 + DESIGN.md 换肤规则");
    expect(prompt).toContain("数量跟本页内容走");
    expect(prompt).toContain("杜绝满屏方框海");
    expect(prompt).toContain("<deck-design-tokens>");
    expect(prompt).toContain('viewBox="0 0 1080 440"');
  });
});
