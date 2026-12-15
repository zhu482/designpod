import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  buildPosterQaPrompt,
  buildPosterRepairPrompt,
  compareCopy,
  computePosterVisualDiffMad,
  extractQuotedCopy,
  interpretPosterQa,
  isRepairVisuallyIdentical,
  type PosterQaContext,
} from "./poster-qa.js";
import { isRepairBetter, runPosterQualityLoop } from "./poster-quality-loop.js";

const fullCtx: PosterQaContext = {
  mode: "full",
  userPrompt: "建筑展海报",
  expectedCopy: ["留白", "WHITE SPACE"],
  concept: { idea: "门在月亮里", subjectScene: "巨大圆月里开着一扇门，标题穿过门框" },
};

const cleanPass = {
  text_found: ["留白", "WHITE SPACE"],
  issues: [],
  keep: ["门与月亮的比例"],
  summary: "ok",
};

describe("copy checks", () => {
  it("extracts plausible on-poster copy from quotes and filters sentences + negative prompt instructions", () => {
    expect(
      extractQuotedCopy(
        '标题“岚山茶事”，副标「春季限定」，严禁退化成「单色渐变底 + 角落静物 + 一根短横线」，风格"做得高级，有质感，别太满"',
      ),
    ).toEqual(["岚山茶事", "春季限定"]);
    expect(extractQuotedCopy('不要出现「廉价光晕」，主题为「月满中秋」')).toEqual(["月满中秋"]);
  });

  it("compares copy ignoring case/spacing, supports flanking delimited badges like 赏 / 味, and checks allowedCopy", () => {
    expect(compareCopy(["WHITE SPACE"], ["white  space"]).missing).toEqual([]);
    expect(compareCopy(["留白"], ["留自"]).missing).toEqual(["留白"]);
    expect(compareCopy(["留白"], ["留白", "РОССИЯ"]).extra).toEqual(["РОССИЯ"]);
    // single stray characters are noise, not leakage
    expect(compareCopy(["留白"], ["留白", "x"]).extra).toEqual([]);

    // Flanking stamps ("赏 / 味") separated by the main headline ("月满中秋") must NOT false-fail
    const mooncakeCheck = compareCopy(
      ["月满中秋", "赏 / 味", "礼赠佳品 · 团圆共赏"],
      ["赏", "月满中秋", "味", "传统手作广式月饼礼盒", "礼赠佳品", "团圆共赏"],
      ["传统手作广式月饼礼盒"],
    );
    expect(mooncakeCheck.missing).toEqual([]);
    expect(mooncakeCheck.extra).toEqual([]);
  });
});

describe("interpretPosterQa (P0 hard-defect sentinel)", () => {
  it("passes cleanly when there are zero P0 hard defects, ignoring subjective P1/P2 nitpicks", () => {
    const qa = interpretPosterQa(
      JSON.stringify({
        ...cleanPass,
        issues: [
          { severity: "P1", dimension: "concept", note: "立意可以更巧妙", fix: "重想创意" },
          { severity: "P1", dimension: "poster_feel", note: "留白可以再多一点", fix: "增加留白" },
          { severity: "P2", dimension: "layout", note: "副标微调", fix: "放大副标" },
        ],
      }),
      fullCtx,
    );
    expect(qa?.passed).toBe(true);
    expect(qa?.score).toBe(100);
    expect(qa?.issues).toEqual([]);
  });

  it("catches 白→自 in code even when the reviewer claimed no issues", () => {
    const qa = interpretPosterQa(
      JSON.stringify({ ...cleanPass, text_found: ["留自", "WHITE SPACE"] }),
      fullCtx,
    );
    expect(qa?.passed).toBe(false);
    expect(qa?.issues[0]).toMatchObject({ severity: "P0", dimension: "text" });
    expect(qa?.issues[0]?.fix).toContain("留白");
    expect(qa!.score).toBeLessThan(100);
  });

  it("treats leaked reference text as P0 in full mode, while allowing planned allowedCopy", () => {
    const leaked = { ...cleanPass, text_found: ["留白", "WHITE SPACE", "Тихая энергия"] };
    expect(interpretPosterQa(JSON.stringify(leaked), fullCtx)?.passed).toBe(false);
    const textOnly = interpretPosterQa(JSON.stringify(leaked), { ...fullCtx, mode: "text-only" });
    expect(textOnly?.passed).toBe(true);

    const plannedSecondary = {
      ...cleanPass,
      text_found: ["留白", "WHITE SPACE", "2026 建筑年展"],
    };
    const withAllowed = interpretPosterQa(JSON.stringify(plannedSecondary), {
      ...fullCtx,
      allowedCopy: ["2026 建筑年展"],
    });
    expect(withAllowed?.passed).toBe(true);
  });

  it("catches P0 reference logo/artifact leakage and text appearing in plate mode", () => {
    const logoLeak = interpretPosterQa(
      JSON.stringify({
        ...cleanPass,
        issues: [
          {
            severity: "P0",
            dimension: "artifacts",
            note: "画面左下角残留了参考图的 Nike 商标",
            fix: "移除左下角 Nike 商标并用背景无缝修补",
          },
        ],
      }),
      fullCtx,
    );
    expect(logoLeak?.passed).toBe(false);
    expect(logoLeak?.issues[0]).toMatchObject({ severity: "P0", dimension: "artifacts" });

    const plate = interpretPosterQa(JSON.stringify({ ...cleanPass, text_found: ["SALE"] }), {
      mode: "plate",
      userPrompt: "x",
      expectedCopy: [],
    });
    expect(plate?.passed).toBe(false);
    expect(plate?.issues[0]?.note).toContain("纯图底版里出现了文字");
  });

  it("flags a corrupted glyph from glyph_check even when the transcription looks right", () => {
    const qa = interpretPosterQa(
      JSON.stringify({
        ...cleanPass,
        glyph_check: [
          { char: "留", ok: false, seen_as: "窗" },
          { char: "白", ok: true },
        ],
      }),
      fullCtx,
    );
    expect(qa?.passed).toBe(false);
    expect(qa?.issues[0]).toMatchObject({ severity: "P0", dimension: "text" });
    expect(qa?.issues[0]?.note).toContain("「留」（窗）");
    expect(qa?.issues[0]?.fix).toContain("重绘");
  });

  it("returns null for non-JSON so the caller reports 'not checked'", () => {
    expect(interpretPosterQa("sorry", fullCtx)).toBeNull();
  });

  it("builds a focused P0 sentinel prompt mentioning reference leakage checks when referenceEssence is set", () => {
    const prompt = buildPosterQaPrompt({
      ...fullCtx,
      referenceEssence: {
        borrowFromRef: "双色硬切分色块、高饱和双色碰撞与底部重磅口号",
        banFromRef: "水平切分改为25度斜切，严禁带入原网球拍与品牌勾标",
        forbiddenFromRef: ["网球拍", "Nike勾标"],
      },
    });
    expect(prompt).toContain("图1 = 风格参考图（仅用于排查泄漏");
    expect(prompt).toContain("原商标/Logo/原文字/原人物脸");
    expect(prompt).toContain("Nike勾标");
    expect(prompt).not.toContain("千篇一律的单色静物产品照");
  });
});

describe("repair prompt, pixel-diff guard, and loop policy", () => {
  const failing = interpretPosterQa(
    JSON.stringify({
      ...cleanPass,
      text_found: ["留自", "WHITE SPACE"],
      issues: [
        { severity: "P0", dimension: "artifacts", note: "右下角残留水印", fix: "擦除右下角水印" },
        { severity: "P1", dimension: "layout", note: "副标太小", fix: "不应被选中：P1不触发重绘" },
        { severity: "P1", dimension: "concept", note: "立意不清", fix: "不应被选中：概念问题" },
      ],
    }),
    fullCtx,
  )!;

  it("includes ONLY P0 hard defects in repair prompt and preserves keep items", () => {
    const prompt = buildPosterRepairPrompt(failing, fullCtx.expectedCopy);
    expect(prompt).toContain("留白");
    expect(prompt).toContain("擦除右下角水印");
    expect(prompt).not.toContain("不应被选中");
    expect(prompt).toContain("务必保留：门与月亮的比例");
    expect(prompt).not.toMatch(/[。；]{2,}|。；/);
  });

  it("detects visually identical images vs genuinely edited images via MAD", async () => {
    const imgA = await sharp({
      create: { width: 128, height: 128, channels: 3, background: { r: 240, g: 230, b: 210 } },
    })
      .png()
      .toBuffer();
    const imgASameReencoded = await sharp(imgA).jpeg({ quality: 92 }).toBuffer();
    const imgDifferent = await sharp({
      create: { width: 128, height: 128, channels: 3, background: { r: 20, g: 40, b: 90 } },
    })
      .png()
      .toBuffer();

    const sameMad = await computePosterVisualDiffMad(imgA, imgASameReencoded);
    const diffMad = await computePosterVisualDiffMad(imgA, imgDifferent);
    expect(sameMad).not.toBeNull();
    expect(sameMad!).toBeLessThan(2.5);
    expect(diffMad!).toBeGreaterThan(50);
    expect(await isRepairVisuallyIdentical(imgA, imgASameReencoded)).toBe(true);
    expect(await isRepairVisuallyIdentical(imgA, imgDifferent)).toBe(false);
  });

  it("discards no-op visually identical repairs immediately without placing a duplicate or running 2nd QA", async () => {
    const calls: string[] = [];
    const out = await runPosterQualityLoop("orig.png", fullCtx, {
      evaluate: async ({ path }) => {
        calls.push(`eval:${path}`);
        return failing;
      },
      repair: async () => {
        calls.push("repair");
        return { path: "duplicate.png", taskId: "t-dup" };
      },
      isVisuallyUnchanged: async () => true,
    });
    expect(out.status).toBe("repair-not-better");
    expect(out.keepRepaired).toBe(false);
    expect(calls).toEqual(["eval:orig.png", "repair"]);
  });

  it("repairs once, keeps original, and only keeps repair when P0 defects decrease or clear", async () => {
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
      isVisuallyUnchanged: async () => false,
    });

    const fixed = await runPosterQualityLoop("orig.png", fullCtx, deps(cleanPass));
    expect(fixed.status).toBe("repaired");
    expect(fixed.keepRepaired).toBe(true);
    expect(calls).toEqual(["eval:orig.png", "repair:orig.png", "eval:fixed.png"]);

    // Same P0 count (2 P0s before, 2 P0s after) -> NOT better, discard!
    const notBetter = await runPosterQualityLoop(
      "orig.png",
      fullCtx,
      deps({
        ...cleanPass,
        text_found: ["留自", "WHITE SPACE"],
        issues: [{ severity: "P0", dimension: "artifacts", note: "水印仍在", fix: "擦除" }],
      }),
    );
    expect(notBetter.status).toBe("repair-not-better");
    expect(notBetter.keepRepaired).toBe(false);

    // Fewer P0s (2 -> 1) -> partial improvement, keep
    const partial = await runPosterQualityLoop(
      "orig.png",
      fullCtx,
      deps({ ...cleanPass, text_found: ["留自", "WHITE SPACE"], issues: [] }),
    );
    expect(partial.status).toBe("repaired-partial");
    expect(partial.keepRepaired).toBe(true);
  });

  it("does nothing when original passes or QA is unavailable", async () => {
    let repairs = 0;
    const repair = async () => {
      repairs += 1;
      return null;
    };
    const passed = await runPosterQualityLoop("o.png", fullCtx, {
      evaluate: async () => interpretPosterQa(JSON.stringify(cleanPass), fullCtx),
      repair,
    });
    expect(passed.status).toBe("passed");
    const unchecked = await runPosterQualityLoop("o.png", fullCtx, { evaluate: async () => null, repair });
    expect(unchecked.status).toBe("unchecked");
    expect(repairs).toBe(0);
  });

  it("isRepairBetter strictly compares P0 pass / count", () => {
    const one = interpretPosterQa(
      JSON.stringify({ ...cleanPass, text_found: ["留自", "WHITE SPACE"] }),
      fullCtx,
    )!;
    const clean = interpretPosterQa(JSON.stringify(cleanPass), fullCtx)!;
    expect(isRepairBetter(one, clean)).toBe(true);
    expect(isRepairBetter(clean, one)).toBe(false);
    expect(isRepairBetter(one, one)).toBe(false);
  });
});
