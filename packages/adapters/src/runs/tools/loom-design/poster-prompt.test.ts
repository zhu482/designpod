import { describe, expect, it } from "vitest";
import {
  composePosterEditPrompt,
  composePosterImagePrompt,
  composeReferenceAdaptationPrompt,
} from "./poster-prompt.js";
import { parsePosterConceptCard } from "./poster-ideation.js";

const card = parsePosterConceptCard(
  JSON.stringify({
    chosen: "门在月亮里",
    device: "figure_ground",
    scene: "巨大的圆月里开着一扇门，门内是一间亮着灯的屋子。",
    objects: ["月亮", "门", "灯"],
    titleInterlock: "标题从门缝里透出来",
    headline: "归",
    subhead: "中秋",
    microText: ["MID-AUTUMN 2026"],
    graphicDevices: ["印章圆徽", "细线边框"],
    selectedRefIndex: 1,
    selectedRefReason: "对称构图与纸纹印刷感",
    language: "F",
    palette: "靛蓝 + 月白",
    material: "丝网版画，纸纹",
  }),
)!;

describe("composePosterImagePrompt", () => {
  it("orders intent → single reference role → concept → language → graphic devices → palette → exact copy", () => {
    const p = composePosterImagePrompt(card, {
      aspectRatio: "3:4",
      pureNoText: false,
      wantsCutout: false,
      userAssetCount: 0,
      referenceCount: 1,
    });
    const order = [
      "成品海报",
      "参考图分工",
      "立意：",
      "画面：",
      "版面语言：",
      "平面构成细节：",
      "配色：",
      "材质与光线",
      "画面中只允许出现以下文字",
      "不要出现水印",
    ];
    const idx = order.map((k) => p.indexOf(k));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(p).toContain("图1：唯一选定的版式与平面设计参考海报");
    expect(p).toContain("重点借鉴：对称构图与纸纹印刷感");
    expect(p).toContain("平面构成细节：印章圆徽、细线边框");
    expect(p).not.toContain("不要加边框、徽章");
    expect(p).toContain("主标题「归」");
    expect(p).toContain("副标题「中秋」");
    expect(p).toContain("小字「MID-AUTUMN 2026」");
  });

  it("omits the roles block without images and never writes copy in plate mode", () => {
    const p = composePosterImagePrompt(card, {
      aspectRatio: "9:16",
      pureNoText: true,
      wantsCutout: false,
      userAssetCount: 0,
      referenceCount: 0,
    });
    expect(p).not.toContain("参考图分工");
    expect(p).not.toContain("主标题「");
    expect(p).toContain("零文字");
    expect(p).toContain("至少 35%");
  });
  it("composes a tight Figure-N-anchored adaptation prompt without巨字 boilerplate", () => {
    const adaptCard = parsePosterConceptCard(
      JSON.stringify({
        track: "adapt_reference",
        selectedRefIndex: 1,
        selectedRefReason: "红底网格与高密度底部栏",
        referenceEssence: {
          cameraAndScale: "居中人像框占50%，网格裁切",
          mediumAndTexture: "黑白粗网点印刷，颗粒纸纹",
          colorDiscipline: "黑+红双色平涂，禁用立体发光字",
          typeSystem: "粗黑无衬线紧贴网格，底栏极细双列",
          tensionHook: "网格切格错位大字",
        },
        subjectTranslation: "把网格框内换成同款黑白粗网点耳戴式耳机，不加多余背景",
        copyPlacement: "主标题放在底栏上方，其余两句排进底栏双列",
        headline: "48小时",
        subhead: "静音续航",
        microText: ["旗舰降噪头戴式耳机", "新品发布"],
      }),
    )!;
    const p = composeReferenceAdaptationPrompt(adaptCard, {
      aspectRatio: "3:4",
      pureNoText: false,
      wantsCutout: false,
      userAssetCount: 1,
      referenceCount: 1,
    });
    expect(p).toContain("图1：用户真实产品/品牌资产");
    expect(p).toContain("图2：唯一审美与版式母版");
    expect(p).toContain("5 项必须锁死的精髓");
    expect(p).toContain("黑白粗网点印刷");
    expect(p).toContain("把图2的原有主体与场景替换为");
    expect(p).toContain("文字逐字锁定");
    expect(p).toContain("主标题「48小时」");
    expect(p).toContain("严禁保留图2的任何原有文字、人像、Logo 或品牌标识");
    expect(p).not.toContain("字高占画幅四成以上");
  });
});

describe("composePosterEditPrompt", () => {
  it("refine keeps everything but the named change; extend keeps subject and copy", () => {
    expect(composePosterEditPrompt({ mode: "refine", userPrompt: "日期改 05.25", aspectRatio: "3:4" })).toContain(
      "只修改下面点名的内容",
    );
    const ext = composePosterEditPrompt({ mode: "extend", userPrompt: "公众号头图", aspectRatio: "16:9" });
    expect(ext).toContain("横幅 16:9");
    expect(ext).toContain("不增删文字");
  });
});
