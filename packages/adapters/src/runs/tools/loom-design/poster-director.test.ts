import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  classifyPosterFastLane,
  directPosterPrompt,
  inferPosterArchetypeAndPlan,
  resolvePosterDirectorBrief,
  stripLoomTurnPrefixes,
} from "./poster-director.js";

async function makeTinyJpeg(r = 28, g = 46, b = 38): Promise<Buffer> {
  return await sharp({
    create: { width: 120, height: 160, channels: 3, background: { r, g, b } },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
}

describe("poster-director (4-Node Creative Visual Closed Loop)", () => {
  it("routes all 4 visual domains to fast-director, detailed prompts to 0ms bypass, and webpage images to none", () => {
    // Detailed prompt -> bypass
    expect(
      classifyPosterFastLane(
        '3:4 竖版商业棚拍海报，85mm微距，阳极氧化黑铝蓝牙音箱置于哑光黑曜石桌面，45度暖铜硬侧逆光与锐利接触影，上方负空间居中排版纤细无衬线巨字 "MONO-01"，极简高级克制',
      ),
    ).toBe("bypass");
    expect(classifyPosterFastLane("按我写的直接生：极简抹茶海报")).toBe("bypass");

    // All 4 visual domains -> fast-director!
    expect(classifyPosterFastLane("帮我做一张京都抹茶新品海报，高级一点")).toBe("fast-director");
    expect(classifyPosterFastLane("拍一张极简高端茶叶罐产品静物图")).toBe("fast-director");
    expect(classifyPosterFastLane("设计一个半透磨砂玻璃 3D 图标")).toBe("fast-director");
    expect(classifyPosterFastLane("画一个国风赛博盲盒 IP 角色")).toBe("fast-director");
    expect(classifyPosterFastLane("画一张治愈系水粉插画")).toBe("fast-director");

    // Layered / text-free / cutout -> layered-pure
    expect(classifyPosterFastLane("做一张咖啡新品纯图无字底图，上面留白我自己加字")).toBe(
      "layered-pure",
    );
    expect(classifyPosterFastLane("生一张耳机海报", { posterMode: "layered" })).toBe(
      "layered-pure",
    );

    // Refine / extend -> fast-director
    expect(
      classifyPosterFastLane("把日期改成 05.25", { editMode: "refine", hasAnchorImage: true }),
    ).toBe("fast-director");

    // Casual non-creative or webpage media -> none
    expect(classifyPosterFastLane("一只在窗台打盹的橘猫")).toBe("none");
    expect(classifyPosterFastLane("做一张新品海报", { forWebpage: true })).toBe("none");
  });

  it("strips Loom context prefixes cleanly and infers default ratios (including 1:1 for 3D icons)", () => {
    expect(stripLoomTurnPrefixes("[当前聚焦项目：品牌升级] 做张中秋礼盒海报")).toBe(
      "做张中秋礼盒海报",
    );
    expect(inferPosterArchetypeAndPlan("设计一个3D玻璃图标").aspectRatio).toBe("1:1");
    expect(inferPosterArchetypeAndPlan("公众号横版封面").aspectRatio).toBe("16:9");
  });

  it("passes detailed prompt verbatim with 0 LLM calls and 0 reference searches", async () => {
    const mockRuntime = { run: vi.fn() } as unknown as AgentRuntime;
    const mockInsp = { searchGallery: vi.fn() } as unknown as LoomInspirationService;

    const detailed =
      '3:4 竖版摄影海报，50mm镜头，深绿哑光陶瓷茶杯置于粗纹和纸桌面，晨雾侧逆光打亮杯沿，右侧留白排布纤细宋体 "岚山茶事"，低饱和松墨绿与暖米白双色盘';
    const res = await directPosterPrompt({
      prompt: detailed,
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });

    expect(res.lane).toBe("bypass");
    expect(res.prompt).toBe(detailed);
    expect(res.qaPlan).toEqual({ mode: "text-only", expectedCopy: ["岚山茶事"] });
    expect(mockRuntime.run).not.toHaveBeenCalled();
    expect(mockInsp.searchGallery).not.toHaveBeenCalled();
  });

  it("runs full 4-node closed loop: Creative Spark -> Search 6 -> 1 Contact Sheet -> Pick 1 -> Hydrate rawObject & DPO", async () => {
    const tinyJpeg = await makeTinyJpeg();
    const searches: Array<Record<string, unknown>> = [];
    const llmCalls: Array<{ label: string; imageCount: number; prompt: string }> = [];

    const getGalleryItemAsync = vi.fn(async (id: string) => ({
      id,
      source: "pinterest",
      url: `https://assets.bezier.top/visual-gallery/images/${id}.webp`,
      title: "东方宣纸留白标杆",
      prompt: "极简构图",
      dnaZh: "高留白暖白宣纸底占65%，严格中轴对称，单束柔和侧窗光。",
      params: { rawObject: "青瓷花瓶, 干枯芦苇, 红色旧印章", skeleton: "严格中轴对称" },
      palette: [{ hex: "#F5F2EB", pct: 65 }],
      imageUrls: [`https://assets.bezier.top/visual-gallery/images/${id}.webp`],
      model: null,
      tags: [],
      thumbnailUrl: null,
      author: null,
      aspect: "3:4",
      description: null,
      publishedAt: null,
      fetchedAt: null,
    }));

    const mockInsp = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        searches.push(q);
        return {
          searchId: "srch_live_999",
          items: Array.from({ length: 6 }, (_, idx) => ({
            id: `vis_${idx + 1}`,
            source: "pinterest",
            title: `精选视觉标杆 ${idx + 1}`,
            thumbnailUrl: `https://assets.bezier.top/visual-gallery/images/vis_${idx + 1}.webp`,
            url: `https://assets.bezier.top/visual-gallery/images/vis_${idx + 1}.webp`,
            domain: "editorial_poster",
            tone: "light",
            style: "平面排版",
            palette: [{ hex: "#F5F2EB", pct: 60 }],
          })),
        };
      }),
      getGalleryItemAsync,
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tinyJpeg })),
    } as unknown as LoomInspirationService;

    const mockRuntime = {
      run: vi.fn((req: { runId: string; prompt: string; currentTurnImages?: unknown[] }) => {
        const label = req.runId.startsWith("visual-creative-spark")
          ? "spark"
          : req.runId.startsWith("visual-ref-judge")
            ? "judge"
            : "adapt";
        llmCalls.push({
          label,
          imageCount: req.currentTurnImages?.length ?? 0,
          prompt: req.prompt,
        });
        const text =
          label === "spark"
            ? JSON.stringify({
                creativeIdea: "礼盒投下一弯月影",
                goal: "激发中秋礼赠客群的审美共鸣与早鸟下单",
                tone: "克制温润的东方轻奢礼赠格调",
                subjects: ["黑金中秋月饼礼盒", "切面月饼"],
                visualProof: ["手工宣纸纤维与柔和侧窗长影", "哑光黑金礼盒触感"],
                clicheToAvoid: "大红背景飘桂花配金色爆炸贴",
                aestheticQuery:
                  "严格中轴对称构图，高留白暖白宣纸占65%，极简克制单束柔和侧窗光，古典细衬线竖排",
                domain: "editorial_poster",
                toneHint: "light",
                excludeWords: ["月饼", "礼盒"],
                wantsText: true,
                aspectHint: "3:4",
              })
            : label === "judge"
              ? JSON.stringify({
                  items: [
                    {
                      index: 2,
                      score: 91,
                      pros: "暖白宣纸中轴构图与单束斜影契合东方仪式感",
                      cons: "需清空青瓷花瓶与旧印章",
                      howToUse: "保留暖白宣纸大留白与中轴阶梯，换黑金月饼礼盒与切面月饼",
                    },
                    {
                      index: 1,
                      score: 74,
                      pros: "留白规整易排版",
                      cons: "氛围偏喧闹",
                      howToUse: "收紧色调改为克制暖白",
                    },
                  ],
                  summary: "首选2号宣纸中轴构图，次选1号备选",
                })
              : JSON.stringify({
                  toneAdjust: "",
                  changes: [
                    "将原台面上的旧器物与印章整体替换为黑金中秋月饼礼盒与切面月饼，保持原图受光方向与柔和影调",
                  ],
                  textSlots: [
                    { slot: "顶部居中主竖排大字位", text: "月相归圆" },
                    { slot: "主标题旁侧副标题位", text: "中秋限定礼盒" },
                    { slot: "底部留白横排小字位", text: "早鸟价198元" },
                  ],
                  qaBanWords: ["青瓷花瓶"],
                });
        return (async function* () {
          yield { type: "text", text };
          yield { type: "done", text };
        })();
      }),
    } as unknown as AgentRuntime;

    const res = await directPosterPrompt({
      prompt: "做一张高端中秋月饼礼盒海报，早鸟价198元",
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });

    // 1. Clean 3-Block LLM chain: Block 1 (0 images) -> Block 2 Judge (1 contact sheet) -> Block 3 Hi-Res Adapt (1 hi-res winner!)
    expect(llmCalls.map((c) => [c.label, c.imageCount])).toEqual([
      ["spark", 0],
      ["judge", 1],
      ["adapt", 1],
    ]);

    // 2. Search used Beat 1's pure-aesthetic query + domain + silent no_human + excludeWords
    expect(searches[0]).toMatchObject({
      mode: "ai_reference",
      domain: "editorial_poster",
      subjectMode: "no_human",
      excludeWords: ["月饼", "礼盒"],
    });

    // 3. Hydrated ONLY the single chosen winner (#2) BEFORE Block 3 and relayed Block 2 pros/cons!
    expect(getGalleryItemAsync).toHaveBeenCalledTimes(1);
    expect(getGalleryItemAsync).toHaveBeenCalledWith("vis_2", "srch_live_999", 2);
    expect(llmCalls[2]?.prompt).toContain("可借特征：暖白宣纸中轴构图与单束斜影契合东方仪式感");
    expect(llmCalls[2]?.prompt).toContain("规避风险：需清空青瓷花瓶与旧印章");

    // 4. Final prompt follows the creative direction + textSlots with ZERO pink-elephant ban leakage, while QA keeps forbiddenFromRef!
    expect(res.track).toBe("adapt_reference");
    expect(res.candidateRefCount).toBe(6);
    expect(res.rankedReferences?.map((r) => [r.index, r.score])).toEqual([
      [2, 91],
      [1, 74],
    ]);
    expect(res.references).toHaveLength(1);
    expect(res.references[0]?.id).toBe("vis_2");
    for (const text of [llmCalls[1]?.prompt, llmCalls[2]?.prompt, res.prompt]) {
      expect(text).toContain("礼盒投下一弯月影");
      expect(text).toContain("大红背景飘桂花配金色爆炸贴");
    }
    expect(res.prompt).not.toContain("全局继承");
    expect(res.prompt).toContain("图1");
    expect(res.prompt).toContain("- 顶部居中主竖排大字位 → 「月相归圆」");
    expect(res.prompt).not.toContain("青瓷花瓶");
    expect(res.qaPlan?.expectedCopy).toEqual(
      expect.arrayContaining(["月相归圆", "中秋限定礼盒", "早鸟价198元"]),
    );
    expect(res.qaPlan?.referenceEssence?.forbiddenFromRef).toEqual(["青瓷花瓶"]);
  });

  it("falls back cleanly to standalone original authoring (skipping hydration) when Block 2 judge returns 0", async () => {
    const tinyJpeg = await makeTinyJpeg(180, 210, 220);
    const getGalleryItemAsync = vi.fn();
    const mockInsp = {
      searchGallery: vi.fn(async () => ({
        searchId: "srch_reject_all",
        items: Array.from({ length: 3 }, (_, idx) => ({
          id: `bad_${idx + 1}`,
          source: "pinterest",
          title: `不搭的图 ${idx + 1}`,
          thumbnailUrl: `https://example.test/bad_${idx + 1}.webp`,
          url: `https://example.test/bad_${idx + 1}.webp`,
          domain: "editorial_poster",
          style: "摄影",
        })),
      })),
      getGalleryItemAsync,
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tinyJpeg })),
    } as unknown as LoomInspirationService;

    const llmLabels: string[] = [];
    const mockRuntime = {
      run: vi.fn((req: { runId: string }) => {
        let text: string;
        if (req.runId.startsWith("visual-creative-spark")) {
          llmLabels.push("spark");
          text = JSON.stringify({
            goal: "激发夏日清爽下单",
            tone: "明快亲切的新茶饮氛围",
            subjects: ["青柠冷萃乌龙冰杯"],
            visualProof: ["杯壁细密冷凝水珠"],
            aestheticQuery: "夏日明快日光清爽商业感",
            domain: "editorial_poster",
            excludeWords: ["青柠", "乌龙"],
            wantsText: true,
          });
        } else if (req.runId.startsWith("visual-ref-judge")) {
          llmLabels.push("judge");
          text = JSON.stringify({
            items: [
              {
                index: 1,
                score: 54,
                pros: "构图规整",
                cons: "暗黑工业风格调割裂",
                howToUse: "改造成本太高不建议用",
              },
              {
                index: 2,
                score: 41,
                pros: "色调明快",
                cons: "画面过满放不下字",
                howToUse: "不建议用",
              },
            ],
            summary: "候选全部低于及格线，弃选转原创",
          });
        } else {
          llmLabels.push("original");
          text = JSON.stringify({
            idea: "午后日光穿透挂满水珠的青柠冷萃冰杯",
            scene: "明亮户外木桌上两杯挂满细密水珠的青柠冷萃乌龙，阳光打透冰块与茶汤",
            light: "明快夏日侧逆自然日光",
            palette: "晴空蓝40% 明黄30% 琥珀茶色30%",
            headline: "青柠冷萃乌龙",
            subhead: "第二杯半价",
            microText: ["清爽解腻"],
            copyPlacement: "顶部留白排主标题，底部居中醒目排第二杯半价",
          });
        }
        return (async function* () {
          yield { type: "text", text };
          yield { type: "done", text };
        })();
      }),
    } as unknown as AgentRuntime;

    const res = await directPosterPrompt({
      prompt: "做一张青柠冷萃乌龙海报，第二杯半价",
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });

    expect(llmLabels).toEqual(["spark", "judge", "original"]);
    expect(getGalleryItemAsync).not.toHaveBeenCalled();
    expect(res.track).toBe("original_concept");
    expect(res.references).toEqual([]);
    expect(res.prompt).toContain("主标题「青柠冷萃乌龙」");
  });

  it("handles non-poster pure visual (3D icon) cleanly with wantsText=false and zero forced headlines", async () => {
    const tinyJpeg = await makeTinyJpeg(220, 228, 240);
    const mockInsp = {
      searchGallery: vi.fn(async () => ({
        searchId: "srch_icon_1",
        items: [
          {
            id: "ico_1",
            source: "pinterest",
            title: "玻璃立体图标",
            thumbnailUrl: "https://example.test/ico_1.webp",
            url: "https://example.test/ico_1.webp",
            domain: "illus_graphic",
            tone: "light",
            style: "3D渲染",
          },
        ],
      })),
      getGalleryItemAsync: vi.fn(async () => null),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tinyJpeg })),
    } as unknown as LoomInspirationService;

    const mockRuntime = {
      run: vi.fn((req: { runId: string }) => {
        const text = req.runId.startsWith("visual-creative-spark")
          ? JSON.stringify({
              subjects: ["磨砂玻璃耳机3D图标"],
              creativeIdea: "将降噪耳机抽象为悬浮半透光学棱镜环，折射一缕冷青焦散光",
              aestheticQuery:
                "极简纯白浅灰居中孤立3D玻璃折射物体，柔和棚拍漫射光，无文字干净负空间",
              domain: "illus_graphic",
              tone: "light",
              excludeWords: ["耳机"],
              wantsText: false,
              aspectHint: "1:1",
            })
          : req.runId.startsWith("visual-ref-judge")
            ? JSON.stringify({
                items: [
                  {
                    index: 1,
                    score: 89,
                    pros: "玻璃折射焦散与浅灰留白质感极佳",
                    cons: "需清空原几何体轮廓",
                    howToUse: "保留半透玻璃光学折射与浅灰负空间，替换为降噪耳机立体图标",
                  },
                ],
                summary: "首选1号玻璃折射留白",
              })
            : JSON.stringify({
                toneAdjust: "",
                changes: [
                  "将原图中央几何体替换为一枚半透磨砂玻璃与阳极氧化银融合的耳机立体图标，保持同等受光与柔和阴影",
                ],
                textSlots: [],
                qaBanWords: ["原透明立方体"],
              });
        return (async function* () {
          yield { type: "text", text };
          yield { type: "done", text };
        })();
      }),
    } as unknown as AgentRuntime;

    const res = await directPosterPrompt({
      prompt: "设计一个极简 3D 磨砂玻璃耳机图标",
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });

    expect(res.lane).toBe("fast-director");
    expect(res.aspectRatio).toBe("1:1");
    expect(res.pureNoText).toBe(true);
    expect(res.prompt).toContain("纯视觉作品（无任何文字）");
    expect(res.prompt).not.toContain("主标题「");
    expect(res.qaPlan?.mode).toBe("plate");
  });

  it("grounds each step in the product and combines only compatible features of one direction", async () => {
    const image = {
      name: "product.jpg",
      mimeType: "image/jpeg" as const,
      data: await makeTinyJpeg(),
    };
    const refs = ["日晷", "日晷", "纸雕", "日晷", "日晷"].map((directionIdea, i) => ({
      id: String(i + 1),
      title: "ref",
      source: "personal",
      origin: "personal-library" as const,
      directionIdea,
      image: { ...image, name: `ref${i + 1}.jpg` },
    }));
    const seen: string[][] = [];
    const runtime = {
      async *run(req: { runId: string; currentTurnImages?: { name: string }[] }) {
        seen.push((req.currentTurnImages ?? []).map((img) => img.name));
        const result = req.runId.startsWith("visual-ref-judge")
          ? {
              items: [
                { index: 1, score: 95, feature: "lighting" },
                { index: 2, score: 82, feature: "layout" },
                { index: 3, score: 91, feature: "palette" },
                { index: 4, score: 90, feature: "lighting" },
                { index: 5, score: 69.9, feature: "typography" },
              ],
            }
          : req.runId.startsWith("visual-creative-spark")
            ? {
                creativeIdea: "冰雕",
                goal: "春茶上新",
                subjects: ["冷萃茶"],
                clicheToAvoid: "堆砌冰块",
                aestheticQuery: "逆光",
              }
            : { changes: ["瓶身的影子指向正午"], textSlots: [{ slot: "顶部", text: "春茶" }] };
        yield { type: "done", text: JSON.stringify(result) };
      },
    } as unknown as AgentRuntime;
    const stageReference = vi.fn(async (ref: { id: string }) => `inputs/${ref.id}.jpg`);
    const input = {
      prompt: "冷萃茶新品海报",
      products: [{ position: 1, image }],
      preloadedCandidates: refs,
      runtime,
      runModel: {} as AgentRunModel,
      enableInTests: true,
      stageReference,
    };
    const result = await directPosterPrompt(input);
    expect(seen).toEqual([
      ["product.jpg"],
      ["reference-candidates-contact-sheet.jpg", "product.jpg"],
      ["product.jpg", "ref1.jpg", "ref2.jpg"],
    ]);
    expect(stageReference).toHaveBeenCalledTimes(2);
    expect(result.references.map((r) => [r.id, r.role, r.position, r.path])).toEqual([
      ["1", "lighting", 2, "inputs/1.jpg"],
      ["2", "layout", 3, "inputs/2.jpg"],
    ]);
    expect(result.prompt).toContain("日晷");
    expect(result.prompt).toContain("图2：只借光向");
    expect(result.prompt).toContain("图3：只借构图");
    expect(result.prompt).not.toContain("全局继承");
    expect(result.prompt).not.toContain("纸雕");

    const failed = await directPosterPrompt({
      ...input,
      stageReference: async () => {
        throw new Error("write failed");
      },
    });
    expect(failed.references).toEqual([]);
    expect(failed.track).toBe("original_concept");
    expect(failed.prompt).not.toContain("图2");
    expect(failed.qaPlan?.referenceImage).toBeUndefined();

    seen.length = 0;
    const pinned = await directPosterPrompt({
      ...input,
      products: [{ position: 2, image }],
      selectedStyles: [{ ...refs[0]!, role: "replicate", position: 1, path: "pinned.jpg" }],
    });
    expect(seen).toEqual([["product.jpg"], ["ref1.jpg", "product.jpg"]]);
    expect(pinned.prompt).toContain("全局继承");
    expect(pinned.prompt).toContain("图2：用户真实产品");
  });

  it("never prepends Selected choice or workflow acks into detailed tool prompts", () => {
    const detailed =
      "Minimalist obsidian studio product hero shot of a sleek infinite-canvas UI workstation, soft rim lighting, 85mm prime lens, crisp dark charcoal palette, 16:9 composition, ample negative space for clean editorial typography.";
    const resolved = resolvePosterDirectorBrief(
      detailed,
      "Selected choice choice-1: 新建独立项目并启动 Stage 1（推荐）",
      "03 · 主视觉静帧",
    );
    expect(resolved).toBe(detailed);
    expect(resolved).not.toContain("Selected choice");
  });
});
