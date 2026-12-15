import { describe, expect, it } from "vitest";
import { parseSelectionResult } from "./poster-ideation.js";
import {
  buildMergedBanList,
  composePosterEditPrompt,
  composePosterImagePrompt,
  composeReferenceAdaptationPrompt,
} from "./poster-prompt.js";
import type { PosterReference } from "./poster-references.js";

const adaptCard = parseSelectionResult(
  JSON.stringify({
    track: "adapt_reference",
    selectedRefIndex: 2,
    selectedRefReason: "高调留白与戏剧光影",
    borrowFromRef: "借鉴图2的严格中轴对称构图、65%暖白宣纸负空间与单束柔和侧窗光",
    banFromRef: "严禁带入原图瓷瓶与书法印章，配色沿用暖白加单点朱红但改为阶梯台座微调",
    forbiddenFromRef: ["青瓷瓶", "朱红印章"],
    subjectScene: "哑光黑金月饼礼盒悬浮于粗粝宣纸阶梯之上，侧逆光拉出修长光影",
    materialAndLight: "85mm中长焦商业棚拍，暖白柔光箱与细腻和纸纤维",
    palette: "暖纸白65% 炭墨黑25% 哑光金10%",
    headline: "月满归途",
    subhead: "中秋私享礼盒",
    microText: ["MID-AUTUMN 2026", "限量发售"],
    copyPlacement: "顶部留白居中竖排主标题，底栏克制排布英文年份与副标",
  }),
  6,
  "用悬置失重光影表现东方仪式感",
  true,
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

  it("composes a targeted Figure-N reference adaptation prompt with cloud DNA & clean object-only ban list", () => {
    const p = composeReferenceAdaptationPrompt(adaptCard, {
      aspectRatio: "3:4",
      pureNoText: false,
      wantsCutout: false,
      userAssetCount: 1,
      referenceCount: 1,
      chosenRef: hydratedRef,
    });

    expect(p).toContain("图1：用户提供的真实产品/品牌资产");
    expect(p).toContain("图2：选定的视觉与构图母本（忠实保骨、彻底换血）");
    expect(p).toContain("参考图2的这些精髓");
    expect(p).toContain("母本构图与光影骨架");
    expect(p).toContain("绝不参考图2的原主体");
    expect(p).toContain("青瓷瓶、朱红印章");
    expect(p).not.toContain("古典书法字");
    expect(p).toContain("创意核心：用悬置失重光影表现东方仪式感。");
    expect(p).toContain("文字逐字锁定");
    expect(p).toContain("主标题「月满归途」");
    expect(p).toContain("小字「MID-AUTUMN 2026」");
  });

  it("omits all typography sections when wantsText=false (pure product/icon/IP visual)", () => {
    const pureVisualCard = parseSelectionResult(
      JSON.stringify({
        track: "adapt_reference",
        selectedRefIndex: 1,
        selectedRefReason: "棚拍玻璃折射质感极佳",
        borrowFromRef: "借鉴图1的柔和棚拍光影与玻璃半透折射层次",
        banFromRef: "彻底替换原主体为无线耳机图标",
        forbiddenFromRef: ["透明香水瓶"],
        subjectScene: "一枚极简半透磨砂玻璃耳机立体图标悬浮于纯净浅灰柔光空间中",
        materialAndLight: "100mm微距棚拍，双侧柔光箱勾出通透玻璃边缘",
        palette: "浅灰白75% 冰川蓝20% 银白5%",
      }),
      6,
      "半透磨砂玻璃声波折射图标",
      false,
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
    expect(p).not.toContain("文字逐字锁定");
    expect(p).not.toContain("主标题「");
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
    expect(composePosterEditPrompt({ mode: "refine", userPrompt: "日期改 05.25", aspectRatio: "3:4" })).toContain(
      "只修改下面点名的内容",
    );
    expect(composePosterEditPrompt({ mode: "extend", userPrompt: "扩成横版", aspectRatio: "16:9" })).toContain(
      "延展为横幅 16:9",
    );
  });
});
