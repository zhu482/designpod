import { describe, expect, it } from "vitest";
import { parseHiResAdaptationResult } from "./poster-ideation.js";
import {
  buildMergedBanList,
  composePosterEditPrompt,
  composePosterImagePrompt,
  composeReferenceAdaptationPrompt,
} from "./poster-prompt.js";
import type { PosterReference } from "./poster-references.js";

const adaptCard = parseHiResAdaptationResult(
  JSON.stringify({
    designNote: "东方仪式感纯中文语境，继承古典竖排衬线韵味",
    toneAdjust: "",
    typographyLayout: "沿用原图竖排修长高对比古典宋体韵味，主副字号拉开强烈留白反差",
    changes: [
      "将原石木台面上的原有器皿整体替换为哑光黑金中秋月饼礼盒与切面月饼，保持同等受光与柔和长影",
      "将右上角原有小标替换为极简月相线条徽标",
    ],
    textSlots: [
      { slot: "顶部居中主竖排大字位", text: "月满归途" },
      { slot: "主标题旁侧小字位", text: "中秋私享礼盒" },
      { slot: "底栏横排小字位", text: "限量发售" },
    ],
    qaBanWords: ["青瓷瓶", "朱红印章"],
  }),
  {
    selectedRefIndex: 2,
    selectedRefReason: "高调留白与戏剧光影",
    defaultIdea: "用悬置失重光影表现东方仪式感",
    wantsTextDefault: true,
    subjects: ["黑金中秋月饼礼盒"],
    visualProof: ["细腻特种纸压纹与柔和侧窗长影"],
  },
)!;

const hydratedRef: PosterReference = {
  id: "ref-02",
  title: "东方留白海报",
  source: "pinterest",
  origin: "public-inspiration",
  image: { name: "ref-02.jpg", mimeType: "image/jpeg", data: Buffer.from("img") },
  dnaZh: "严格中轴对称，高留白暖白宣纸占65%，柔和侧窗光与细长冷影。",
  rawObject: "青瓷瓶, 枯枝, 红色印章, 古典书法字",
};

describe("poster-prompt", () => {
  it("keeps concise concrete-object bans from forbiddenFromRef and NEVER leaks rawObject lighting/layout sentences", () => {
    const noisyCard = {
      ...adaptCard,
      referenceEssence: {
        ...adaptCard.referenceEssence!,
        forbiddenFromRef: ["青瓷瓶", "朱红印章", "两侧上方射下两道冷青白聚光灯束", "俯拍大阴影"],
      },
    };
    const merged = buildMergedBanList(noisyCard, {
      ...hydratedRef,
      rawObject: "一位模特走来，两侧上方射下两道冷青白聚光灯束，在空气中形成可见光锥与地面斜向投影",
    });
    expect(merged).toEqual(["青瓷瓶", "朱红印章"]);
  });

  it("composes a universal zero-patch Figure-N adaptation prompt with pixel-tone lock, 1-to-1 textSlots, and ZERO pink-elephant ban leakage", () => {
    const p = composeReferenceAdaptationPrompt(adaptCard, {
      aspectRatio: "3:4",
      pureNoText: false,
      wantsCutout: false,
      userAssetCount: 1,
      referenceCount: 1,
      replicate: true,
      chosenRef: hydratedRef,
    });

    expect(p).toContain("基于图2进行创作");
    expect(p).toContain("图1：用户真实产品/品牌素材");
    expect(p).toContain("全局继承（严格对齐图2像素本身）");
    expect(p).toContain("不要自动提亮底色、拉高对比度或改变整体色偏");
    expect(p).toContain("画面实体替换");
    expect(p).toContain("将原石木台面上的原有器皿整体替换为哑光黑金中秋月饼礼盒");
    expect(p).toContain("文字原位替换与排版设计");
    expect(p).toContain("整体字形与排版设计：沿用原图竖排修长高对比古典宋体韵味");
    expect(p).toContain("- 顶部居中主竖排大字位 → 「月满归途」");
    expect(p).toContain("- 底栏横排小字位 → 「限量发售」");
    // Pink-elephant protection: qaBanWords & old raw dnaZh must NOT leak into the image prompt!
    expect(p).not.toContain("青瓷瓶");
    expect(p).not.toContain("朱红印章");
    expect(p).not.toContain("古典书法字");
  });

  it("omits all typography sections when wantsText=false (pure product/icon/IP visual)", () => {
    const pureVisualCard = parseHiResAdaptationResult(
      JSON.stringify({
        toneAdjust: "",
        changes: ["将原图主体整体替换为一枚悬浮在原柔光空间中的半透磨砂玻璃耳机立体图标"],
        textSlots: [],
        qaBanWords: ["透明香水瓶"],
      }),
      {
        selectedRefIndex: 1,
        selectedRefReason: "棚拍玻璃折射质感极佳",
        defaultIdea: "半透磨砂玻璃声波折射图标",
        wantsTextDefault: false,
        subjects: ["磨砂玻璃耳机图标"],
      },
    )!;

    const p = composeReferenceAdaptationPrompt(pureVisualCard, {
      aspectRatio: "1:1",
      pureNoText: false,
      wantsCutout: false,
      userAssetCount: 0,
      referenceCount: 1,
      chosenRef: hydratedRef,
    });

    expect(p).toContain("纯视觉作品（无任何文字）");
    expect(p).toContain("画面内严禁出现任何文字、字母、数字或水印");
    expect(p).not.toContain("文字原位替换");
    expect(p).not.toContain("透明香水瓶");
  });

  it("composes standalone creative prompt when 0 external references are used", () => {
    const p = composePosterImagePrompt(adaptCard, {
      aspectRatio: "9:16",
      pureNoText: true,
      wantsCutout: false,
      userAssetCount: 0,
      referenceCount: 0,
    });

    expect(p).not.toContain("附图分工");
    expect(p).toContain("至少 35%");
    expect(p).toContain("严格零文字");
  });

  it("composePosterEditPrompt handles refine and extend cleanly", () => {
    expect(
      composePosterEditPrompt({ mode: "refine", userPrompt: "日期改 05.25", aspectRatio: "3:4" }),
    ).toContain("只修改下面点名的内容");
    expect(
      composePosterEditPrompt({ mode: "extend", userPrompt: "扩成横版", aspectRatio: "16:9" }),
    ).toContain("延展为横幅 16:9");
  });
});
