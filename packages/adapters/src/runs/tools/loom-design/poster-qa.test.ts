import { describe, expect, it } from "vitest";
import {
  buildPosterQaPrompt,
  buildPosterRepairPrompt,
  compareCopy,
  extractQuotedCopy,
  interpretPosterQa,
  type PosterQaContext,
} from "./poster-qa.js";
import { formatPosterQaReport, isRepairBetter, runPosterQualityLoop } from "./poster-quality-loop.js";

const fullCtx: PosterQaContext = {
  mode: "full",
  userPrompt: "建筑展海报",
  expectedCopy: ["留白", "WHITE SPACE"],
  concept: { idea: "门在月亮里", objects: ["门", "月亮"], titleInterlock: "标题穿过门框" },
};

const good = {
  text_found: ["留白", "WHITE SPACE"],
  scores: { text: 25, concept: 18, poster_feel: 17, layout: 13, quality: 9, artifacts: 9 },
  issues: [],
  keep: ["门与月亮的比例"],
  summary: "ok",
};

describe("copy checks", () => {
  it("extracts plausible on-poster copy from quotes and ignores sentences", () => {
    expect(extractQuotedCopy('标题“岚山茶事”，副标「春季限定」，风格"做得高级，有质感，别太满"')).toEqual([
      "岚山茶事",
      "春季限定",
    ]);
  });

  it("compares copy ignoring case, spacing and punctuation; flags wrong glyphs and extras", () => {
    expect(compareCopy(["WHITE SPACE"], ["white  space"]).missing).toEqual([]);
    expect(compareCopy(["留白"], ["留自"]).missing).toEqual(["留白"]);
    expect(compareCopy(["留白"], ["留白", "РОССИЯ"]).extra).toEqual(["РОССИЯ"]);
    // single stray characters are noise, not leakage
    expect(compareCopy(["留白"], ["留白", "x"]).extra).toEqual([]);
  });
});

describe("interpretPosterQa", () => {
  it("passes a clean poster (score ≥ 80, no P0)", () => {
    const qa = interpretPosterQa(JSON.stringify(good), fullCtx);
    expect(qa?.passed).toBe(true);
    expect(qa?.score).toBe(91);
  });

  it("catches 白→自 in code even when the reviewer claimed no issues", () => {
    const qa = interpretPosterQa(JSON.stringify({ ...good, text_found: ["留自", "WHITE SPACE"] }), fullCtx);
    expect(qa?.passed).toBe(false);
    expect(qa?.issues[0]).toMatchObject({ severity: "P0", dimension: "text" });
    expect(qa?.issues[0]?.fix).toContain("留白");
    // text score is capped so the total reflects the failure
    expect(qa!.score).toBeLessThan(91);
  });

  it("treats leaked reference text as P0 in full mode only", () => {
    const leaked = { ...good, text_found: ["留白", "WHITE SPACE", "Тихая энергия"] };
    expect(interpretPosterQa(JSON.stringify(leaked), fullCtx)?.passed).toBe(false);
    const textOnly = interpretPosterQa(JSON.stringify(leaked), { ...fullCtx, mode: "text-only" });
    expect(textOnly?.passed).toBe(true);
  });

  it("fails on low score without P0, and plate mode fails on any visible text", () => {
    const weak = { ...good, scores: { text: 25, concept: 8, poster_feel: 8, layout: 8, quality: 5, artifacts: 8 } };
    expect(interpretPosterQa(JSON.stringify(weak), fullCtx)?.passed).toBe(false);

    const plate = interpretPosterQa(JSON.stringify({ ...good, text_found: ["SALE"] }), {
      mode: "plate",
      userPrompt: "x",
      expectedCopy: [],
    });
    expect(plate?.passed).toBe(false);
    expect(plate?.issues[0]?.note).toContain("纯图底版里出现了文字");
  });

  it("flags a corrupted glyph from glyph_check even when the transcription looks right", () => {
    const qa = interpretPosterQa(
      JSON.stringify({ ...good, glyph_check: [{ char: "留", ok: false, seen_as: "窗" }, { char: "白", ok: true }] }),
      fullCtx,
    );
    expect(qa?.passed).toBe(false);
    expect(qa?.issues[0]).toMatchObject({ severity: "P0", dimension: "text" });
    expect(qa?.issues[0]?.note).toContain("「留」（窗）");
    expect(qa?.issues[0]?.fix).toContain("重绘");
  });

  it("does not award free points for dimensions the reviewer skipped", () => {
    const qa = interpretPosterQa(JSON.stringify({ text_found: ["留白", "WHITE SPACE"], scores: { text: 25 } }), fullCtx);
    expect(qa!.score).toBeLessThan(80);
  });

  it("returns null for non-JSON so the caller reports 'not checked'", () => {
    expect(interpretPosterQa("sorry", fullCtx)).toBeNull();
  });

  it("includes reference comparison and 5-essence checks when referenceEssence is set", () => {
    const prompt = buildPosterQaPrompt({
      ...fullCtx,
      referenceEssence: {
        cameraAndScale: "俯拍平视，人物占30%",
        mediumAndTexture: "纯平蓝红摄影",
        colorDiscipline: "高饱和双色，禁立体字",
        typeSystem: "沿边竖排微字",
        tensionHook: "跨框一步",
      },
    });
    expect(prompt).toContain("图1 = 审美与版式母版参考图");
    expect(prompt).toContain("有没有退化成廉价淘宝/传单风");
    expect(prompt).toContain("俯拍平视，人物占30%");
  });
});

describe("repair prompt and loop policy", () => {
  const failing = interpretPosterQa(
    JSON.stringify({
      ...good,
      text_found: ["留自", "WHITE SPACE"],
      issues: [
        { severity: "P1", dimension: "layout", note: "副标太小", fix: "放大副标" },
        { severity: "P1", dimension: "quality", note: "磨砂感廉价", fix: "去掉磨砂" },
        { severity: "P1", dimension: "concept", note: "立意不清", fix: "不应被选中：概念问题不靠修图解决" },
        { severity: "P1", dimension: "artifacts", note: "第三条", fix: "不应被选中：超过两条上限" },
      ],
    }),
    fullCtx,
  )!;

  it("merges all P0 plus at most two P1, locks the copy and preserves keep items", () => {
    const prompt = buildPosterRepairPrompt(failing, fullCtx.expectedCopy);
    expect(prompt).toContain("留白");
    expect(prompt).toContain("放大副标");
    expect(prompt).toContain("去掉磨砂");
    expect(prompt).not.toContain("不应被选中");
    expect(prompt).toContain("务必保留：门与月亮的比例");
    expect(prompt).not.toMatch(/[。；]{2,}|。；/);
  });

  it("repairs once, keeps the original, and only offers the repair when it is better", async () => {
    const calls: string[] = [];
    const deps = (secondQa: object | null) => ({
      evaluate: async ({ path }: { path: string }) => {
        calls.push(`eval:${path}`);
        if (path === "orig.png") return failing;
        return secondQa ? interpretPosterQa(JSON.stringify(secondQa), fullCtx) : null;
      },
      repair: async ({ originalPath }: { originalPath: string }) => {
        calls.push(`repair:${originalPath}`);
        return { path: "fixed.png", taskId: "t2" };
      },
    });

    const fixed = await runPosterQualityLoop("orig.png", fullCtx, deps(good));
    expect(fixed.status).toBe("repaired");
    expect(fixed.keepRepaired).toBe(true);
    expect(calls).toEqual(["eval:orig.png", "repair:orig.png", "eval:fixed.png"]);

    const worse = await runPosterQualityLoop(
      "orig.png",
      fullCtx,
      deps({ ...good, text_found: ["留自", "WHITE SPACE"], scores: { ...good.scores, concept: 2, poster_feel: 2 } }),
    );
    expect(worse.status).toBe("repair-not-better");
    expect(worse.keepRepaired).toBe(false);

    const unchecked = await runPosterQualityLoop("orig.png", fullCtx, deps(null));
    expect(unchecked.status).toBe("repaired-unchecked");
    expect(unchecked.keepRepaired).toBe(true);
  });

  it("does not attempt an edit when only concept / poster-feel problems remain", async () => {
    const conceptOnly = interpretPosterQa(
      JSON.stringify({
        ...good,
        scores: { text: 25, concept: 6, poster_feel: 8, layout: 13, quality: 9, artifacts: 9 },
        issues: [{ severity: "P1", dimension: "concept", note: "瓦檐没成为茶面", fix: "重画" }],
      }),
      fullCtx,
    )!;
    expect(conceptOnly.passed).toBe(false);
    let repairs = 0;
    const out = await runPosterQualityLoop("o.png", fullCtx, {
      evaluate: async () => conceptOnly,
      repair: async () => {
        repairs += 1;
        return { path: "x.png" };
      },
    });
    expect(out.status).toBe("needs-rethink");
    expect(out.keepRepaired).toBe(false);
    expect(repairs).toBe(0);
  });

  it("does nothing when the original passes, and never repairs when QA is unavailable", async () => {
    let repairs = 0;
    const repair = async () => {
      repairs += 1;
      return null;
    };
    const passed = await runPosterQualityLoop("o.png", fullCtx, {
      evaluate: async () => interpretPosterQa(JSON.stringify(good), fullCtx),
      repair,
    });
    expect(passed.status).toBe("passed");
    const unchecked = await runPosterQualityLoop("o.png", fullCtx, { evaluate: async () => null, repair });
    expect(unchecked.status).toBe("unchecked");
    expect(repairs).toBe(0);
  });

  it("reports repair-failed when generation of the repair fails", async () => {
    const out = await runPosterQualityLoop("o.png", fullCtx, {
      evaluate: async () => failing,
      repair: async () => null,
    });
    expect(out.status).toBe("repair-failed");
    expect(out.keepRepaired).toBe(false);
  });

  it("isRepairBetter prefers fewer P0 then higher score", () => {
    const one = interpretPosterQa(JSON.stringify({ ...good, text_found: ["留自", "WHITE SPACE"] }), fullCtx)!;
    const clean = interpretPosterQa(JSON.stringify(good), fullCtx)!;
    expect(isRepairBetter(one, clean)).toBe(true);
    expect(isRepairBetter(clean, one)).toBe(false);
  });
});

describe("formatPosterQaReport", () => {
  const failing = interpretPosterQa(JSON.stringify({ ...good, text_found: ["留自", "WHITE SPACE"] }), fullCtx)!;

  it("reports unresolved outcomes with the issues and a text-specific suggestion", () => {
    const report = formatPosterQaReport({ status: "repair-not-better", original: failing, keepRepaired: false });
    expect(report?.body.zh).toContain("没有比原图更好");
    expect(report?.body.zh).toContain("[P0]");
    expect(report?.body.zh).toContain("纯图底版");
    expect(report?.body.en).toContain("not better than the original");
  });

  it("stays silent for passed, repaired and unchecked results", () => {
    for (const status of ["passed", "repaired", "unchecked", "repaired-unchecked"] as const) {
      expect(formatPosterQaReport({ status, original: failing, keepRepaired: false })).toBeNull();
    }
  });
});
