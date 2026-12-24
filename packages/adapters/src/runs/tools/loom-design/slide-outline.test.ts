import { describe, expect, it } from "vitest";
import { buildLoomArtifactPrompt } from "./artifact-generation-engine.js";
import { buildDeckImageSlotProtocol, buildDeckPromptHeader } from "./deck-prompt.js";
import {
  checkDeckAgainstOutline,
  chooseSlideArchetype,
  formatDeckBlueprintMarkdown,
  formatSlideOutlineBlock,
  normalizeSlideOutline,
  parseDeckBlueprintMarkdown,
  parseSlideOutlineJson,
  planSlideOutline,
} from "./slide-outline.js";

const HINTS = { mode: "balanced" as const };

const goodOutline = {
  mode: "reading",
  storyline: "复购是增长主引擎",
  titleGrammar: "claim",
  slides: [
    {
      role: "cover",
      archetype: "mono-statement",
      title: "复购贡献了六成增长",
      coreMessage: "年度复盘",
      items: [],
      image: "晨光里的仓库货架",
    },
    {
      role: "breakdown",
      archetype: "ledger",
      title: "增长来自三处",
      coreMessage: "老客是大头",
      items: [
        { label: "复购", detail: "复购率 41%" },
        { label: "拉新", detail: "成本降 18%" },
        { label: "渠道", detail: "直营过半" },
      ],
    },
    {
      role: "metrics",
      archetype: "big-number",
      title: "复购率",
      coreMessage: "提升 6.3 个点",
      items: [{ label: "复购率", detail: "41%" }],
    },
    {
      role: "closing",
      archetype: "closing-action",
      title: "下一步",
      coreMessage: "把复购做成体系",
      items: [{ label: "会员", detail: "Q1 上线" }],
    },
  ],
};

describe("slide outline normalisation", () => {
  it("keeps a valid outline and fills defaults deterministically", () => {
    const outline = normalizeSlideOutline(goodOutline, HINTS);
    expect(outline?.mode).toBe("reading");
    expect(outline?.slides.map((s) => s.role)).toEqual([
      "cover",
      "breakdown",
      "metrics",
      "closing",
    ]);
    expect(outline?.slides.map((s) => s.rhythm)).toEqual(["anchor", "dense", "dense", "anchor"]);
    expect(outline?.repairs).toEqual([]);
  });

  it("repairs roles, mismatched archetypes and adjacent repeats", () => {
    const outline = normalizeSlideOutline(
      {
        slides: [
          {
            role: "breakdown",
            archetype: "ledger",
            title: "A",
            items: [{ label: "a" }, { label: "b" }, { label: "c" }, { label: "d" }],
          },
          {
            role: "breakdown",
            archetype: "ledger",
            title: "B",
            items: [{ label: "a" }, { label: "b" }, { label: "c" }],
          },
          {
            role: "metrics",
            archetype: "timeline-rail",
            title: "C",
            items: [{ label: "x" }, { label: "y" }],
          },
          {
            role: "process",
            archetype: "timeline-rail",
            title: "D",
            items: [{ label: "1" }, { label: "2" }, { label: "3" }],
          },
        ],
      },
      HINTS,
    );
    expect(outline?.slides[0]?.role).toBe("cover");
    expect(outline?.slides.filter((s) => s.role === "cover")).toHaveLength(1);
    expect(outline?.slides[0]?.items.length).toBeLessThanOrEqual(2);
    expect(outline?.slides.at(-1)?.role).toBe("closing");
    for (let i = 1; i < (outline?.slides.length ?? 0); i += 1) {
      expect(outline?.slides[i]?.archetype).not.toBe(outline?.slides[i - 1]?.archetype);
    }
    expect(outline?.slides[2]?.archetype).toBe("kpi-band");
    expect(outline?.repairs.length).toBeGreaterThan(0);
  });

  it("splits a slide whose items exceed every archetype of its role and respects the requested count", () => {
    const items = Array.from({ length: 11 }, (_, i) => ({ label: `要点${i}`, detail: "说明" }));
    const outline = normalizeSlideOutline(
      {
        slides: [
          { role: "cover", title: "封面" },
          { role: "agenda", title: "太多要点", items },
          { role: "closing", title: "结尾" },
        ],
      },
      HINTS,
    );
    expect(outline?.slides.length ?? 0).toBeGreaterThan(3);
    expect(outline?.slides.some((s) => s.title.endsWith("（续）"))).toBe(true);

    const trimmed = normalizeSlideOutline(
      {
        slides: Array.from({ length: 9 }, (_, i) => ({
          role: i === 0 ? "cover" : i === 8 ? "closing" : "statement",
          title: `第${i}页`,
        })),
      },
      { mode: "speaker", slides: 6 },
    );
    expect(trimmed?.slides).toHaveLength(6);
    expect(trimmed?.slides.at(-1)?.role).toBe("closing");
  });

  it("limits image slides to four and strips images from data roles", () => {
    const outline = normalizeSlideOutline(
      {
        slides: [
          { role: "cover", title: "封面", image: "图1" },
          ...Array.from({ length: 5 }, (_, i) => ({
            role: "image",
            title: `图${i}`,
            image: "画面",
          })),
          {
            role: "metrics",
            title: "数据",
            image: "不该有图",
            items: [{ label: "a", detail: "1" }],
          },
          { role: "closing", title: "结尾" },
        ],
      },
      HINTS,
    );
    expect(outline?.slides.filter((s) => s.image).length).toBeLessThanOrEqual(5);
    expect(outline?.slides.find((s) => s.role === "metrics")?.image).toBe("");
  });

  it("enforces strict SVG vs raster image boundary and scales image cap dynamically on long decks", () => {
    const boundaryDeck = normalizeSlideOutline(
      {
        slides: [
          { role: "cover", title: "封面", image: "产品工作室主视觉" },
          {
            role: "comparison",
            archetype: "matrix-2x2",
            title: "竞品四象限",
            items: [
              { label: "A", detail: "高" },
              { label: "B", detail: "中" },
              { label: "C", detail: "低" },
              { label: "D", detail: "潜" },
            ],
            image: "极简抽象科技感背景",
          },
          {
            role: "breakdown",
            archetype: "split-asymmetric",
            title: "增长结构拆解",
            items: [{ label: "A", detail: "说明" }],
            image: "一张精致的桑基图展示收入流向",
          },
          {
            role: "case",
            archetype: "split-asymmetric",
            title: "线下门店实拍",
            items: [{ label: "体验", detail: "落地" }],
            image: "阳光穿透落地窗的极简旗舰店实拍",
          },
          { role: "closing", title: "结尾" },
        ],
      },
      HINTS,
    );
    expect(boundaryDeck?.slides[1]?.image).toBe("");
    expect(boundaryDeck?.slides[2]?.image).toBe("");
    expect(boundaryDeck?.slides[3]?.image).toBe("阳光穿透落地窗的极简旗舰店实拍");

    const longDeck = normalizeSlideOutline(
      {
        slides: [
          { role: "cover", title: "封面", image: "主视觉" },
          ...Array.from({ length: 16 }, (_, i) => ({
            role: "case",
            title: `案例${i + 1}`,
            image: `实景摄影${i + 1}`,
          })),
          { role: "closing", title: "结尾" },
        ],
      },
      { mode: "balanced", slides: 18 },
    );
    // 18 slides -> Math.min(10, Math.ceil(18 * 0.45)) = 9 raster images allowed
    expect(longDeck?.slides.filter((s) => s.image).length).toBe(9);
  });

  it("rejects unusable input and parses fenced JSON", () => {
    expect(normalizeSlideOutline(null, HINTS)).toBeUndefined();
    expect(
      normalizeSlideOutline({ slides: [{ role: "cover", title: "只有一页" }] }, HINTS),
    ).toBeUndefined();
    const parsed = parseSlideOutlineJson(
      `好的\n\`\`\`json\n${JSON.stringify(goodOutline)}\n\`\`\``,
      HINTS,
    );
    expect(parsed?.slides).toHaveLength(4);
    expect(parseSlideOutlineJson("not json", HINTS)).toBeUndefined();
  });

  it("chooses archetypes by item count, avoiding the previous one", () => {
    expect(chooseSlideArchetype("metrics", 1)).toBe("big-number");
    expect(chooseSlideArchetype("metrics", 3)).toBe("kpi-band");
    expect(chooseSlideArchetype("comparison", 4, { prev: "compare-columns" })).not.toBe(
      "compare-columns",
    );
    expect(chooseSlideArchetype("process", 4)).toBe("timeline-rail");
  });
});

describe("outline block and deck checks", () => {
  const outline = normalizeSlideOutline(goodOutline, HINTS)!;

  it("formats a frozen outline block carrying every slide", () => {
    const block = formatSlideOutlineBlock(outline);
    expect(block).toContain('<deck-outline mode="reading" slides="4"');
    expect(block).toContain("P01 role=cover archetype=mono-statement rhythm=anchor");
    expect(block).toContain("标题：增长来自三处");
    expect(block).toContain("复购：复购率 41%");
    expect(block).toContain("冻结规则");
  });

  it("flags page count, role and archetype drift in the generated deck", () => {
    const deck = (roles: string[]) =>
      roles
        .map(
          (r, i) =>
            `<section class="loom-slide" data-loom-slide="${i + 1}" data-slide-role="${r}" data-slide-archetype="ledger"><div>x</div></section>`,
        )
        .join("");
    const issues = checkDeckAgainstOutline(deck(["cover", "breakdown", "metrics"]), outline);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(["deck-outline-mismatch"]));
    expect(issues.some((i) => /页数为 3/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.slideIndex === 1)).toBe(true);
  });
});

describe("planSlideOutline", () => {
  const runtime = (text: string) => ({
    async *run() {
      yield { type: "text", text };
      yield { type: "done", text };
    },
  });
  const base = {
    runModel: {} as never,
    botId: "b",
    spaceId: "s",
    userId: "u",
    title: "复盘",
    prompt: "做一份复购复盘",
    mode: "balanced" as const,
    enableInTests: true,
  };

  it("returns a normalised outline from a model reply", async () => {
    const out = await planSlideOutline({
      ...base,
      runtime: runtime(JSON.stringify(goodOutline)) as never,
    });
    expect(out?.slides).toHaveLength(4);
  });

  it("returns undefined on garbage, on failure, and when disabled under tests", async () => {
    expect(await planSlideOutline({ ...base, runtime: runtime("抱歉") as never })).toBeUndefined();
    const failing = {
      // biome-ignore lint/correctness/useYield: failing test double
      async *run() {
        throw new Error("boom");
      },
    };
    expect(await planSlideOutline({ ...base, runtime: failing as never })).toBeUndefined();
    expect(
      await planSlideOutline({
        ...base,
        enableInTests: false,
        runtime: runtime(JSON.stringify(goodOutline)) as never,
      }),
    ).toBeUndefined();
  });
});

describe("deck prompt wiring", () => {
  it("header carries the stage contract, density label and type anchors", () => {
    const header = buildDeckPromptHeader({ mode: "speaker", hasOutline: false }).join("\n");
    expect(header).toContain("1280×720");
    expect(header).toContain("演讲型");
    expect(header).toContain("data-slide-archetype");
    expect(header).toContain('<deck-spec mode="speaker"');
    expect(
      buildDeckPromptHeader({ mode: "balanced", hasOutline: true, slides: 12 }).join("\n"),
    ).toContain("页数以 <deck-outline> 为准");
    const imgProto = buildDeckImageSlotProtocol();
    expect(imgProto).toContain("slides-media-motion-export.md");
    expect(imgProto).toContain("上限 **10 张**");
  });

  it("presentation prompts include outline and image protocol; webpages are unchanged", () => {
    const outline = normalizeSlideOutline(goodOutline, HINTS)!;
    const deckPrompt = buildLoomArtifactPrompt({
      format: "presentation",
      title: "复购复盘",
      prompt: "做一份工作汇报",
      slideOutlineBlock: formatSlideOutlineBlock(outline),
      mediaCapabilities: { hasImage: true },
    });
    expect(deckPrompt).toContain("场合密度：传阅型");
    expect(deckPrompt).toContain("<deck-outline");
    expect(deckPrompt).toContain("演示文稿配图协议");
    expect(deckPrompt).not.toContain("6～8 页结构完整");

    const deckPromptWithPending = buildLoomArtifactPrompt({
      format: "presentation",
      title: "复购复盘",
      prompt: "做一份工作汇报",
      slideOutlineBlock: formatSlideOutlineBlock(outline),
      pendingImageSlots: [{ slot: "deck-slide-1", prompt: "封面静物图", aspectRatio: "16:9" }],
      mediaCapabilities: { hasImage: true },
    });
    expect(deckPromptWithPending).toContain("演示文稿配图协议");

    const noImage = buildLoomArtifactPrompt({
      format: "presentation",
      title: "t",
      prompt: "发布会演讲",
      mediaCapabilities: { hasImage: false },
    });
    expect(noImage).toContain("演讲型");
    expect(noImage).not.toContain("演示文稿配图协议");

    const web = buildLoomArtifactPrompt({ format: "webpage", title: "官网", prompt: "做官网" });
    expect(web).not.toContain("deck-spec");
  });

  it("round-trips editable Deck Blueprint Markdown back into SlideOutline with user edits", () => {
    const outline = normalizeSlideOutline(goodOutline, HINTS)!;
    const md = formatDeckBlueprintMarkdown({
      title: "复购复盘",
      aesthetic: "当代编辑社论",
      tone: "light",
      outline,
    });
    expect(md).toContain("# 演示架构蓝图 · 复购复盘");
    expect(md).toContain("## 第 1 页｜复购贡献了六成增长");

    const editedMd = md
      .replace("## 第 1 页｜复购贡献了六成增长", "## 第 1 页｜用户改写的封面主标题")
      .concat(
        "\n\n## 第 5 页｜新增预算拆分\n- **页型**：`metrics` · `kpi-band`\n- **核心论点**：Q2 增量预算聚焦会员复购\n",
      );

    const parsed = parseDeckBlueprintMarkdown(editedMd, HINTS);
    expect(parsed).toBeDefined();
    expect(parsed!.outline.slides).toHaveLength(5);
    expect(parsed!.outline.slides[0]?.title).toBe("用户改写的封面主标题");
    expect(parsed!.outline.slides[3]?.title).toBe("下一步");
    expect(parsed!.outline.slides[4]?.title).toBe("新增预算拆分");
    expect(parsed!.outline.slides[4]?.role).toBe("closing");
  });
});
