import { describe, expect, it } from "vitest";
import {
  buildPosterIdeationInstructions,
  buildPosterIdeationUserPrompt,
  parsePosterConceptCard,
  selectPosterPrimingCases,
} from "./poster-ideation.js";
import { loadPosterCaseLibrary, type PosterCase, parsePosterCaseLines } from "./poster-skill-assets.js";

const validCard = {
  brief: { insight: "i", tension: "t", message: "m" },
  ideas: ["热身1", "热身2", "热身3", "想法4"],
  chosen: "冷萃被切开，里面是竹林",
  device: "partial_reveal",
  scene: "铝罐居中被竖直切开，切面里是竹林。",
  objects: ["铝罐", "竹林"],
  titleInterlock: "标题穿过切口",
  headline: "“冷萃不苦”",
  subhead: "「京都抹茶」",
  microText: ["COLD BREW", "19.9元", "买一送一", "限时特惠", "330ML", "EXTRA_DROPPED"],
  graphicDevices: ["价格胶囊标", "角标线框", "斜纹装饰条"],
  selectedRefIndex: 2,
  selectedRefReason: "版式干净，主标居中醒目",
  language: "a",
  palette: "抹茶绿",
  material: "磨砂铝",
  refQuery: ["极简", "巨字"],
};

function kase(over: Partial<PosterCase>): PosterCase {
  return {
    id: "x",
    tier: "A",
    quality: 4,
    posterTransfer: 3,
    device: "juxtaposition",
    stealVisual: "借并置",
    themes: [],
    industry: "",
    ...over,
  };
}

describe("parsePosterConceptCard", () => {
  it("parses original_concept cards and forces selectedRefIndex to 0", () => {
    const card = parsePosterConceptCard(
      "```json\n" + JSON.stringify({ ...validCard, track: "original_concept", selectedRefIndex: 2 }) + "\n```",
    );
    expect(card).toMatchObject({
      track: "original_concept",
      selectedRefIndex: 0,
      idea: "冷萃被切开，里面是竹林",
      device: "partial_reveal",
      headline: "冷萃不苦",
      subhead: "京都抹茶",
      language: "A",
      microText: ["COLD BREW", "19.9元", "买一送一", "限时特惠", "330ML"],
      graphicDevices: ["价格胶囊标", "角标线框", "斜纹装饰条"],
      selectedRefReason: "版式干净，主标居中醒目",
    });
    const odd = parsePosterConceptCard(
      JSON.stringify({ ...validCard, device: "nonsense", language: "Z", selectedRefIndex: -1 }),
    );
    expect(odd?.device).toBe("none");
    expect(odd?.language).toBe("A");
    expect(odd?.selectedRefIndex).toBe(0);
  });

  it("parses adapt_reference cards with 5-point essence without requiring standalone ideas/scene", () => {
    const card = parsePosterConceptCard(
      JSON.stringify({
        track: "adapt_reference",
        selectedRefIndex: 1,
        selectedRefReason: "极简白底与超现实瓷杯",
        referenceEssence: {
          cameraAndScale: "斜俯拍，极简大留白占65%",
          mediumAndTexture: "纯平白底摄影，克制哑光",
          colorDiscipline: "白+深棕双色，禁用渐变和发光",
          typeSystem: "左下小号无衬线左对齐",
          tensionHook: "瓷杯倾倒咖啡液流变成滑雪斜坡",
        },
        subjectTranslation: "把咖啡液流换成琥珀色桂花冰美式，沿白纸滑成桂花小径",
        copyPlacement: "左下两栏对齐放置主标题与价格",
        headline: "桂花冰美式",
        subhead: "新品上市",
        microText: ["上新价19.9元", "限时买一送一"],
      }),
    );
    expect(card).toMatchObject({
      track: "adapt_reference",
      selectedRefIndex: 1,
      ideas: [],
      headline: "桂花冰美式",
      subjectTranslation: "把咖啡液流换成琥珀色桂花冰美式，沿白纸滑成桂花小径",
      copyPlacement: "左下两栏对齐放置主标题与价格",
      referenceEssence: {
        cameraAndScale: "斜俯拍，极简大留白占65%",
        mediumAndTexture: "纯平白底摄影，克制哑光",
      },
    });
    // Missing subjectTranslation & scene for adapt_reference -> rejected
    expect(
      parsePosterConceptCard(
        JSON.stringify({ track: "adapt_reference", selectedRefIndex: 1, headline: "标题" }),
      ),
    ).toBeNull();
  });

  it("rejects cards that cannot be drawn (no scene / headline / idea) so the caller can fall back", () => {
    expect(parsePosterConceptCard("not json")).toBeNull();
    expect(parsePosterConceptCard(JSON.stringify({ ...validCard, scene: "" }))).toBeNull();
    expect(parsePosterConceptCard(JSON.stringify({ ...validCard, headline: "" }))).toBeNull();
    expect(parsePosterConceptCard(JSON.stringify({ ...validCard, chosen: "" }))).toBeNull();
  });
});

describe("selectPosterPrimingCases", () => {
  it("returns one best tier-A case per distinct device, favouring theme relevance", () => {
    const cases = [
      kase({ id: "a1", device: "juxtaposition", themes: ["咖啡"], quality: 5 }),
      kase({ id: "a2", device: "juxtaposition", themes: ["汽车"], quality: 5 }),
      kase({ id: "b1", device: "figure_ground", themes: ["咖啡"] }),
      kase({ id: "c1", device: "scale_distortion", themes: ["汽车"] }),
      kase({ id: "d1", device: "none", themes: ["咖啡"] }),
      kase({ id: "e1", tier: "C", device: "visual_pun", themes: ["咖啡"] }),
    ];
    const picked = selectPosterPrimingCases(cases, "做一张咖啡海报", { limit: 3, rng: () => 0 });
    expect(picked.map((c) => c.id)).toEqual(expect.arrayContaining(["a1", "b1"]));
    expect(new Set(picked.map((c) => c.device)).size).toBe(picked.length);
    expect(picked.some((c) => c.device === "none")).toBe(false);
    expect(picked.some((c) => c.tier === "C")).toBe(false);
  });
});

describe("case library asset", () => {
  it("parses the shipped library and keeps device variety in tier A", () => {
    const lib = loadPosterCaseLibrary();
    expect(lib.length).toBeGreaterThan(400);
    const picked = selectPosterPrimingCases(lib, "咖啡新品海报", { limit: 6 });
    expect(picked).toHaveLength(6);
    expect(new Set(picked.map((c) => c.device)).size).toBe(6);
  });

  it("skips malformed lines without losing the rest", () => {
    const parsed = parsePosterCaseLines(
      ['{"id":"ok","tier":"A","device":"visual_pun","steal_visual_zh":"x"}', "{bad", ""].join("\n"),
    );
    expect(parsed.map((c) => c.id)).toEqual(["ok"]);
  });
});

describe("ideation prompts", () => {
  it("carries the protocol and a case menu but never case brands", () => {
    expect(buildPosterIdeationInstructions()).toContain("ideation-protocol");
    const prompt = buildPosterIdeationUserPrompt({
      userPrompt: "咖啡新品海报",
      aspectRatio: "3:4",
      pureNoText: false,
      userAssetCount: 1,
      cases: [kase({ stealVisual: "借并置" })],
      candidateImages: [
        { name: "candidate-ref-1.jpg", mimeType: "image/jpeg", data: Buffer.from("a") },
        { name: "candidate-ref-2.jpg", mimeType: "image/jpeg", data: Buffer.from("b") },
      ],
    });
    expect(prompt).toContain("<case-menu");
    expect(prompt).toContain("[juxtaposition] 借并置");
    expect(prompt).toContain("1 张真实产品/品牌资产图");
    expect(prompt).toContain("附带 2 张候选参考海报");
  });
});
