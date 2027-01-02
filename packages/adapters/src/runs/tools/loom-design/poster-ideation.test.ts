import { describe, expect, it } from "vitest";
import {
  buildReferenceJudgeUserPrompt,
  parseCreativeSpark,
  parseHiResAdaptationResult,
  parseOriginalConceptResult,
  parseReferenceJudgeResult,
} from "./poster-ideation.js";

describe("parseCreativeSpark (Block 1 logical reasoning & 3 feeling directions)", () => {
  it("parses goal, aligned tone, visualProof, clicheToAvoid, and builds 3 silent search lanes", () => {
    const raw =
      "```json\n" +
      JSON.stringify({
        goal: "让夏日午后消费者看一眼就觉得清凉好喝并顺手拼单两杯",
        tone: "轻快鲜活、汁水丰盈的街头亲切商业促销氛围",
        subjects: ["两杯青柠冷萃乌龙", "冰块", "鲜切青柠片"],
        visualProof: [
          "清爽解腻：透明杯壁细密冷凝水珠、阳光穿透冰块与琥珀茶汤折射",
          "第二杯半价：成双轻碰的两杯主角呼应分享快乐",
        ],
        clicheToAvoid: "假草坪上干巴巴摆两杯饮料配大红爆炸贴",
        excludeWords: ["青柠", "乌龙", "茶"],
        domain: "editorial_poster",
        category: "commercial_poster",
        wantsText: true,
        aspectHint: "3:4",
        directions: [
          {
            idea: "烈日树荫下双手举杯轻碰，用透光水珠与微雾演活清凉拼单",
            feelingQuery: "午后阳光穿透树叶洒下明快光斑，空气飘着微凉水汽，轻盈鲜活的街头愉悦",
            toneHint: "light",
          },
          {
            idea: "鲜果对半切开对称节奏配双倍水花，传递酸爽解腻的痛快感",
            feelingQuery: "节奏明快如夏日鼓点，成双鲜活形体与飞溅水珠碰撞出脆爽活力",
            toneHint: "all",
          },
          {
            idea: "夏夜大排档霓虹边缘的一抹清冽水雾，打透重油宵夜后的解腻感",
            feelingQuery: "燥热夏夜里骤然降临的一抹清冽微光，冷暖反差爽利消暑",
            toneHint: "dark",
          },
        ],
      }) +
      "\n```";

    const spark = parseCreativeSpark(raw, "做一张青柠冷萃乌龙夏日限定海报，第二杯半价");
    expect(spark?.goal).toContain("清凉好喝");
    expect(spark?.toneAlignment).toContain("轻快鲜活");
    expect(spark?.visualProof).toHaveLength(2);
    expect(spark?.clicheToAvoid).toContain("假草坪");
    expect(spark?.directions).toHaveLength(3);
    expect(spark?.referenceLanes?.map((l) => [l.subjectMode, l.tone, l.category])).toEqual([
      ["no_human", "light", "commercial_poster"],
      ["no_human", undefined, "commercial_poster"],
      ["no_human", "dark", "commercial_poster"],
    ]);
    expect(spark?.aestheticQuery).toContain("午后阳光");
  });

  it("switches lane subjectMode to human when brief explicitly asks for models, and skips multi-lane on non-poster domains", () => {
    const humanSpark = parseCreativeSpark(
      JSON.stringify({
        goal: "展示春季女装穿搭气质",
        tone: "明朗时髦",
        subjects: ["春季风衣模特"],
        directions: [
          { idea: "街角自然抓拍", feelingQuery: "明媚春日街头抓拍松弛感", toneHint: "light" },
          { idea: "建筑光影线条", feelingQuery: "清爽明快日光斜影都市节奏", toneHint: "light" },
        ],
        domain: "editorial_poster",
        excludeWords: ["风衣"],
        wantsText: true,
      }),
      "春季女装模特穿搭时尚大片海报",
    );
    expect(humanSpark?.referenceLanes?.map((l) => l.subjectMode)).toEqual(["human", "human"]);

    const iconSpark = parseCreativeSpark(
      JSON.stringify({
        subjects: ["半透玻璃耳机图标"],
        creativeIdea: "半透磨砂玻璃声波折射",
        aestheticQuery: "极简纯白浅灰居中3D玻璃折射物体",
        domain: "illus_graphic",
        category: "art_illustration",
        wantsText: false,
        excludeWords: ["耳机"],
      }),
      "设计一个3D玻璃耳机图标",
    );
    expect(iconSpark?.category).toBe("illustration_art");
    expect(iconSpark?.referenceLanes).toBeUndefined();
    expect(parseCreativeSpark("not json")).toBeNull();
  });
});

describe("Block 2 scored ranking & Block 3 hi-res authoring parsers", () => {
  it("parses Block 2 scored items sorted high-to-low, picks top >= 70, and returns 0 when all fail threshold", () => {
    const judged = parseReferenceJudgeResult(
      JSON.stringify({
        items: [
          {
            index: 3,
            score: 48,
            pros: "暗调有质感",
            cons: "与茶饮促销格调割裂",
            howToUse: "不建议用",
          },
          {
            index: 4,
            score: 91,
            pros: "蓝天明黄遮阳篷撞色与双手托举极对味",
            cons: "需放大半价字号",
            howToUse: "双物换两杯挂水珠青柠冷萃，上放主标下黄篷放半价",
          },
          {
            index: 2,
            score: 82,
            pros: "夏日阳光草坪野餐很治愈",
            cons: "放字区稍窄",
            howToUse: "饮料换冷萃杯加青柠，顶部阴影排主标",
          },
          { index: 9, score: 99, pros: "越界应忽略", cons: "", howToUse: "" },
        ],
        summary: "首选4号碰杯撞色，次选2号草坪近景",
      }),
      6,
    );
    expect(judged?.ranked.map((r) => [r.index, r.score])).toEqual([
      [4, 91],
      [2, 82],
      [3, 48],
    ]);
    expect(judged?.selectedIndex).toBe(4);
    for (const score of [64, 65, 69, 70]) {
      const threshold = parseReferenceJudgeResult(
        JSON.stringify({ items: [{ index: 1, score }] }),
        1,
      );
      expect(threshold?.selectedIndex).toBe(score === 70 ? 1 : 0);
    }
    expect(judged?.selectedScore).toBe(91);
    expect(judged?.howToUse).toContain("双物换两杯挂水珠青柠冷萃");

    const allLow = parseReferenceJudgeResult(
      JSON.stringify({
        items: [
          {
            index: 1,
            score: 58,
            pros: "留白干净",
            cons: "冷淡家具风太违和",
            howToUse: "改造成本高",
          },
          { index: 2, score: 42, pros: "色彩明快", cons: "画面过碎", howToUse: "不建议用" },
        ],
        summary: "全低于门槛，建议直接原创",
      }),
      6,
    );
    expect(allLow?.selectedIndex).toBe(0);
    expect(allLow?.selectedScore).toBe(58);
    expect(allLow?.howToUse).toBe("");
  });

  it("builds Block 2 judge prompt with copy density, real-asset note, flexible prop framing, and title-free meta", () => {
    const prompt = buildReferenceJudgeUserPrompt({
      userPrompt: "做一张青柠冷萃乌龙海报，第二杯半价",
      goal: "激发夏日下单与拼单欲望",
      toneAlignment: "明快亲切的新茶饮促销氛围",
      subjects: ["两杯青柠冷萃乌龙"],
      visualProof: ["透明杯壁细密冷凝水珠"],
      aspectRatio: "3:4",
      wantsText: true,
      userAssetCount: 1,
      contactSheet: { name: "sheet.jpg", mimeType: "image/jpeg", data: Buffer.from("x") },
      candidateMeta: [
        { title: "不该泄露的原图标题", origin: "personal-library", tone: "light", style: "摄影" },
        {
          title: "蓝天遮阳篷碰杯",
          origin: "public-inspiration",
          tone: "light",
          style: "摄影",
        },
      ],
      referenceStrategy: "library_first",
    });

    expect(prompt).toContain("目标：激发夏日下单与拼单欲望");
    expect(prompt).toContain("格调定位：明快亲切的新茶饮促销氛围");
    expect(prompt).toContain("参考主角（按构图取舍，不要求全塞）：两杯青柠冷萃乌龙");
    expect(prompt).toContain("信息较密");
    expect(prompt).toContain("用户已上传 1 张真实产品/品牌素材图");
    expect(prompt).toContain("编号 1（【个人资产库优先】 · 摄影 · 浅底）");
    expect(prompt).not.toContain("不该泄露的原图标题");
  });

  it("parses Block 3 universal zero-patch adaptation JSON, deduplicates textSlots, and enforces wantsTextDefault=false", () => {
    const card = parseHiResAdaptationResult(
      JSON.stringify({
        designNote: "保留原图落日遮罩大字骨架，用纯中文醒目主标配合极简日期价格小字",
        toneAdjust: "",
        typographyLayout:
          "主标题沿用原图横跨照片上沿的剪影遮罩厚重字形，左上小字保持三栏精细克制呼吸",
        changes: [
          "将画面下半部分海面替换为连绵起伏的山野草坪与远景露营帐篷轮廓",
          "将右上角小标志替换为极简山峰落日线条徽标",
        ],
        textSlots: [
          { slot: "画面中上方横跨照片上边缘的巨型主标题位", text: "“山野落日音乐节”" },
          { slot: "左上角第一列下方单行小字位", text: "7月18日" },
          { slot: "重复项应被去重", text: "7 月 18 日" },
          { slot: "左上角第三列下方两行小字位", text: "价格\n168元" },
        ],
        qaBanWords: ["Polaroid", "FUJIFILM", "海面海浪"],
      }),
      {
        selectedRefIndex: 1,
        selectedRefReason: "落日宽边画报构图与氛围高度契合",
        defaultIdea: "山野落日露营音乐节",
        wantsTextDefault: true,
        subjects: ["山野草坪", "露营帐篷"],
        visualProof: ["落日暮色草坡剪影"],
        toneAlignment: "温暖松弛、微醺浪漫",
      },
    );

    expect(card).toMatchObject({
      track: "adapt_reference",
      selectedRefIndex: 1,
      headline: "山野落日音乐节",
      subhead: "7月18日",
      microText: ["价格 / 168元"],
      typographyLayout:
        "主标题沿用原图横跨照片上沿的剪影遮罩厚重字形，左上小字保持三栏精细克制呼吸",
      visualChanges: [
        "将画面下半部分海面替换为连绵起伏的山野草坪与远景露营帐篷轮廓",
        "将右上角小标志替换为极简山峰落日线条徽标",
      ],
      textSlots: [
        { slot: "画面中上方横跨照片上边缘的巨型主标题位", text: "山野落日音乐节" },
        { slot: "左上角第一列下方单行小字位", text: "7月18日" },
        { slot: "左上角第三列下方两行小字位", text: "价格 / 168元" },
      ],
      referenceEssence: {
        forbiddenFromRef: ["Polaroid", "FUJIFILM", "海面海浪"],
      },
    });

    const noTextOriginal = parseOriginalConceptResult(
      JSON.stringify({
        idea: "无字纯图玻璃图标",
        scene: "一只半透磨砂玻璃耳机图标悬浮于浅灰柔光空间正中",
        light: "柔和双侧棚拍漫射光",
        palette: "浅灰80% 冰川银20%",
        headline: "不该出现的字",
      }),
      {
        defaultIdea: "玻璃耳机图标",
        wantsTextDefault: false,
        subjects: ["耳机图标"],
      },
    );
    expect(noTextOriginal?.track).toBe("original_concept");
    expect(noTextOriginal?.wantsText).toBe(false);
    expect(noTextOriginal?.headline).toBe("");
  });
});
