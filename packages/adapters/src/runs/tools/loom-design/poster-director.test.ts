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
        const label = req.runId.startsWith("visual-creative-spark") ? "spark" : "select";
        llmCalls.push({
          label,
          imageCount: req.currentTurnImages?.length ?? 0,
          prompt: req.prompt,
        });
        const text =
          label === "spark"
            ? JSON.stringify({
                subjects: ["黑金中秋月饼礼盒", "切面月饼"],
                creativeIdea: "将月饼切面化作悬置在暖白宣纸上的微缩月相日晷，侧光拉出修长月影",
                aestheticQuery:
                  "严格中轴对称构图，高留白暖白宣纸占65%，极简克制单束柔和侧窗光，古典细衬线竖排",
                domain: "editorial_poster",
                tone: "light",
                excludeWords: ["月饼", "礼盒"],
                wantsText: true,
                aspectHint: "3:4",
              })
            : JSON.stringify({
                track: "adapt_reference",
                selectedRefIndex: 2,
                selectedRefReason: "编号2的暖白宣纸中轴构图与单束斜影最能放大月相日晷的东方仪式感",
                borrowFromRef: "借鉴编号2的65%暖白宣纸负空间、中轴对称秩序与纤细竖排衬线字阶",
                banFromRef: "彻底清除原图器物与红印，保持高调暖白但将台座改为阶梯薄石",
                forbiddenFromRef: ["青瓷花瓶"],
                subjectScene:
                  "一枚月饼切面化作悬置月相日晷置于暖白宣纸阶梯中央，侧窗光投下修长月影",
                materialAndLight: "85mm中长焦棚拍，柔和侧窗光与手工宣纸细腻纤维",
                palette: "暖白65% 墨炭25% 哑金10%",
                headline: "月相归圆",
                subhead: "中秋限定礼盒",
                microText: ["2026 MID-AUTUMN", "早鸟价198元"],
                copyPlacement: "顶部居中竖排纤细宋体主标题，底部留白克制排布价格与年份",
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

    // 1. Exactly 2 LLM calls: Beat 1 (pure text, 0 images) + Beat 3 (ONE 2×3 contact sheet!)
    expect(llmCalls.map((c) => [c.label, c.imageCount])).toEqual([
      ["spark", 0],
      ["select", 1],
    ]);

    // 2. Search used Beat 1's pure-aesthetic query + domain + excludeWords
    expect(searches[0]).toMatchObject({
      mode: "ai_reference",
      domain: "editorial_poster",
      tone: "light",
      excludeWords: ["月饼", "礼盒"],
    });

    // 3. Hydrated ONLY the single chosen winner (#2) with exact searchId & rankPos (clean DPO!)
    expect(getGalleryItemAsync).toHaveBeenCalledTimes(1);
    expect(getGalleryItemAsync).toHaveBeenCalledWith("vis_2", "srch_live_999", 2);

    // 4. Final prompt + QA use Beat 3's concise object-only ban list without rawObject sentence leakage
    expect(res.track).toBe("adapt_reference");
    expect(res.candidateRefCount).toBe(6);
    expect(res.references).toHaveLength(1);
    expect(res.references[0]?.id).toBe("vis_2");
    expect(res.prompt).toContain(
      "画面核心主角（必须以真实、清晰、一眼可辨的形态呈现在画面中）：黑金中秋月饼礼盒、切面月饼",
    );
    expect(res.prompt).toContain("仅清除以下原图物体/原文：青瓷花瓶");
    expect(res.prompt).toContain("母本构图与光影骨架");
    expect(res.prompt).toContain("主标题「月相归圆」");
    expect(res.qaPlan?.expectedCopy).toEqual(
      expect.arrayContaining(["月相归圆", "中秋限定礼盒", "早鸟价198元"]),
    );
    expect(res.qaPlan?.referenceEssence?.forbiddenFromRef).toEqual(["青瓷花瓶"]);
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
              creativeIdea: "将降噪耳机抽象为悬浮半透光学棱镜环，折射一缕冷青焦散光",
              aestheticQuery:
                "极简纯白浅灰居中孤立3D玻璃折射物体，柔和棚拍漫射光，无文字干净负空间",
              domain: "illus_graphic",
              tone: "light",
              excludeWords: ["耳机"],
              wantsText: false,
              aspectHint: "1:1",
            })
          : JSON.stringify({
              track: "adapt_reference",
              selectedRefIndex: 1,
              selectedRefReason: "玻璃折射焦散与浅灰留白质感极佳",
              borrowFromRef: "借鉴图1的半透磨砂玻璃折射光学与纯净浅灰负空间",
              banFromRef: "彻底替换原几何体，严禁保留任何原图标轮廓",
              forbiddenFromRef: ["原透明立方体"],
              subjectScene: "一枚半透磨砂玻璃与阳极氧化银融合的耳机立体图标悬浮于浅灰柔光空间正中",
              materialAndLight: "100mm微距棚拍漫射柔光与微妙冷青焦散光斑",
              palette: "浅灰白80% 冰川银15% 淡青5%",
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
