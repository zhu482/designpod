import { describe, expect, it } from "vitest";
import {
  buildSelectionUserPrompt,
  parseCreativeSpark,
  parseSelectionResult,
} from "./poster-ideation.js";

describe("parseCreativeSpark", () => {
  it("parses Beat-1 creative spark JSON across all 4 domains with pure-aesthetic query and excludeWords", () => {
    const raw =
      "```json\n" +
      JSON.stringify({
        subjects: ["深黛磨砂陶瓷茶叶罐"],
        creativeIdea: "把茶罐悬置在微缩水墨宣纸山谷上方，用一束斜窗光拉出修长倒影制造失重禅意",
        aestheticQuery:
          "高调暖米白宣纸大留白，严格中轴对称极简构图，单束柔和侧窗光与修长斜影，东方禅意克制静谧",
        domain: "object_space",
        category: "product_still",
        tone: "light",
        excludeWords: ["茶叶", "茶罐"],
        wantsText: false,
        aspectHint: "3:4",
      }) +
      "\n```";

    const spark = parseCreativeSpark(raw);
    expect(spark).toEqual({
      subjects: ["深黛磨砂陶瓷茶叶罐"],
      creativeIdea: "把茶罐悬置在微缩水墨宣纸山谷上方，用一束斜窗光拉出修长倒影制造失重禅意",
      aestheticQuery:
        "高调暖米白宣纸大留白，严格中轴对称极简构图，单束柔和侧窗光与修长斜影，东方禅意克制静谧",
      domain: "object_space",
      category: "product_still",
      tone: "light",
      excludeWords: ["茶叶", "茶罐"],
      wantsText: false,
      aspectHint: "3:4",
    });
  });

  it("normalizes unknown domains/tones safely and rejects non-JSON output", () => {
    const fallback = parseCreativeSpark(
      JSON.stringify({
        creativeIdea: "超现实巨字穿插",
        aestheticQuery: "瑞士网格高反差大留白",
        domain: "unknown_domain",
        tone: "any",
        excludeWords: [],
      }),
    );
    expect(fallback?.domain).toBe("editorial_poster");
    expect(fallback?.tone).toBeUndefined();
    expect(fallback?.wantsText).toBe(true);
    expect(parseCreativeSpark("not json")).toBeNull();
    expect(parseCreativeSpark(JSON.stringify({ creativeIdea: "", aestheticQuery: "" }))).toBeNull();
  });

  it("parses full visual energy coordinates (density/medium/hue/skeleton/negQuery) and normalizes legacy category slugs", () => {
    const spark = parseCreativeSpark(
      JSON.stringify({
        subjects: ["3D立体礼盒"],
        creativeIdea: "红金立体狂欢视觉冲刺",
        aestheticQuery: "高饱和红金撞色，满幅商业大促张力与强立体光影",
        domain: "illus_graphic",
        category: "art_illustration",
        density: "rich",
        medium: "3D渲染",
        tone: "dark",
        hue: "red",
        skeleton: "fullbleed",
        negQuery: "大面积留白 冷淡黑白 细线网格",
        excludeWords: ["礼盒"],
        wantsText: true,
      }),
    );
    expect(spark).toMatchObject({
      domain: "illus_graphic",
      category: "illustration_art",
      density: "rich",
      medium: "3D渲染",
      tone: "dark",
      hue: "red",
      skeleton: "fullbleed",
      negQuery: "大面积留白 冷淡黑白 细线网格",
    });
  });
});

describe("parseSelectionResult", () => {
  it("parses adapt_reference 6-to-1 pick with borrow/ban instructions and clean copy", () => {
    const card = parseSelectionResult(
      JSON.stringify({
        track: "adapt_reference",
        selectedRefIndex: 4,
        selectedRefReason: "编号4的4×6网格切分与高反差暗调最能放大耳机科技张力",
        adaptedIdea: "顺着编号4的非对称网格与暗房银盐质感，让降噪耳机沿斜轴穿透静默空间",
        borrowFromRef: "借鉴编号4的非对称结构网格切割、暗房银盐颗粒质感与左下阶梯巨字字阶反差",
        banFromRef: "严禁带入原图的人物半身与红底色，改用荧光酸绿与石墨黑对撞并微调为3×5斜向网格",
        forbiddenFromRef: ["男性肖像", "原猩红底", "英文专辑名"],
        subjectScene:
          "哑光钛金属降噪头戴耳机沿斜轴贯穿石墨黑与酸绿切割网格，耳罩边缘一束冷白硬轮廓光",
        materialAndLight: "85mm微距硬光勾勒金属拉丝铣纹与微弱银盐颗粒",
        palette: "石墨黑55% 酸柠绿30% 冷纸白15%",
        headline: "“静界”",
        subhead: "「旗舰降噪耳机」",
        microText: ["48小时续航", "新品发布", "¥1999", "ANC PRO", "2026", "EXTRA_DROPPED"],
        copyPlacement: "左上整格退让排主标题，底部双栏排声学参数，网格线不劈字",
      }),
      6,
      "用结构网格切割声学静默空间",
      true,
    );

    expect(card).toMatchObject({
      track: "adapt_reference",
      selectedRefIndex: 4,
      idea: "顺着编号4的非对称网格与暗房银盐质感，让降噪耳机沿斜轴穿透静默空间",
      headline: "静界",
      subhead: "旗舰降噪耳机",
      microText: ["48小时续航", "新品发布", "¥1999", "ANC PRO", "2026"],
      wantsText: true,
      referenceEssence: {
        borrowFromRef: "借鉴编号4的非对称结构网格切割、暗房银盐颗粒质感与左下阶梯巨字字阶反差",
        forbiddenFromRef: ["男性肖像", "原猩红底", "英文专辑名"],
      },
    });
  });

  it("forces original_concept when selectedRefIndex is out of range and strips text when wantsTextDefault=false", () => {
    const card = parseSelectionResult(
      JSON.stringify({
        track: "adapt_reference",
        selectedRefIndex: 9,
        selectedRefReason: "越界编号",
        subjectScene: "一只通透磨砂玻璃耳机3D图标悬浮于柔光浅灰空间中央",
        materialAndLight: "柔和棚拍漫射光与玻璃焦散折射",
        headline: "不该出现的字",
      }),
      6,
      "磨砂玻璃焦散3D图标",
      false,
    );

    expect(card?.track).toBe("original_concept");
    expect(card?.selectedRefIndex).toBe(0);
    expect(card?.wantsText).toBe(false);
    expect(card?.headline).toBe("");
    expect(card?.microText).toEqual([]);
  });
});

describe("buildSelectionUserPrompt", () => {
  it("lists all 6 numbered contact-sheet candidates with personal-library priority markers", () => {
    const prompt = buildSelectionUserPrompt({
      userPrompt: "做一张极简茶罐静物图",
      aspectRatio: "3:4",
      pureNoText: false,
      wantsText: false,
      creativeIdea: "微缩失重宣纸山谷",
      userAssetCount: 1,
      contactSheet: { name: "sheet.jpg", mimeType: "image/jpeg", data: Buffer.from("x") },
      candidateMeta: [
        { title: "个人品牌棚拍", origin: "personal-library", tone: "light", style: "摄影" },
        {
          title: "公共静物参考",
          origin: "public-inspiration",
          tone: "light",
          style: "摄影",
          paletteSummary: "#F5F2EB(65%)",
        },
      ],
      referenceStrategy: "library_only",
    });

    expect(prompt).toContain("第 1 步创意方向：微缩失重宣纸山谷");
    expect(prompt).toContain("编号 1（【个人资产库优先】）：《个人品牌棚拍》");
    expect(prompt).toContain("编号 2（公共灵感库）：《公共静物参考》");
    expect(prompt).toContain("纯画面无字");
    expect(prompt).toContain("只参考个人资产库");
  });

  it("uses neutral origin labels under default auto strategy without biasing toward personal library", () => {
    const prompt = buildSelectionUserPrompt({
      userPrompt: "做一张极简茶罐静物图",
      aspectRatio: "3:4",
      pureNoText: false,
      wantsText: false,
      creativeIdea: "微缩失重宣纸山谷",
      userAssetCount: 0,
      contactSheet: { name: "sheet.jpg", mimeType: "image/jpeg", data: Buffer.from("x") },
      candidateMeta: [
        { title: "个人品牌棚拍", origin: "personal-library", tone: "light", style: "摄影" },
        { title: "公共静物参考", origin: "public-inspiration", tone: "light", style: "摄影" },
      ],
      referenceStrategy: "auto",
    });

    expect(prompt).toContain("编号 1（个人资产库）：《个人品牌棚拍》");
    expect(prompt).not.toContain("【个人资产库优先】");
    expect(prompt).toContain("编号 2（公共灵感库）：《公共静物参考》");
  });
});
