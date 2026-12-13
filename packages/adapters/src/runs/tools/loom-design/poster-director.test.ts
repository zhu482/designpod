import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  classifyPosterFastLane,
  directPosterPrompt,
  inferPosterArchetypeAndPlan,
} from "./poster-director.js";

async function makeTinyJpeg(): Promise<Buffer> {
  return await sharp({
    create: { width: 64, height: 80, channels: 3, background: { r: 28, g: 46, b: 38 } },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
}

describe("poster-director", () => {
  it("routes detailed prompts to 0ms bypass, short poster briefs to fast-director, and pure-plate requests to layered-pure", () => {
    // Detailed prompt with lighting + materiality + quoted text + composition -> bypass
    expect(
      classifyPosterFastLane(
        '3:4 竖版商业棚拍海报，85mm微距，阳极氧化黑铝蓝牙音箱置于哑光黑曜石桌面，45度暖铜硬侧逆光与锐利接触影，上方负空间居中排版纤细无衬线巨字 "MONO-01"，极简高级克制',
      ),
    ).toBe("bypass");

    // Explicit verbatim bypass
    expect(classifyPosterFastLane("按我写的直接生：极简抹茶海报")).toBe("bypass");

    // Short poster request -> fast-director
    expect(classifyPosterFastLane("帮我做一张京都抹茶新品海报，高级一点")).toBe("fast-director");
    expect(classifyPosterFastLane("设计一张秋季建筑展览海报")).toBe("fast-director");

    // Layered / text-free / cutout request -> layered-pure
    expect(classifyPosterFastLane("做一张咖啡新品纯图无字底图，上面留白我自己加字")).toBe(
      "layered-pure",
    );
    expect(classifyPosterFastLane("生一张耳机海报", { posterMode: "layered" })).toBe(
      "layered-pure",
    );

    // Refine / extend edit modes -> fast-director
    expect(
      classifyPosterFastLane("把日期改成 05.25", { editMode: "refine", hasAnchorImage: true }),
    ).toBe("fast-director");

    // Ordinary non-poster image -> none
    expect(classifyPosterFastLane("一只在窗台打盹的橘猫")).toBe("none");
    expect(classifyPosterFastLane("做一张新品海报", { forWebpage: true })).toBe("none");
  });

  it("infers aspect ratio and the coarse archetype used for the fallback look", () => {
    expect(inferPosterArchetypeAndPlan("做一张磨砂铝罐气泡水新品海报")).toEqual({
      archetype: "object-hero",
      aspectRatio: "3:4",
    });
    expect(inferPosterArchetypeAndPlan("设计一张当代建筑展览横版公众号封面")).toEqual({
      archetype: "typography-editorial",
      aspectRatio: "16:9",
    });
    expect(inferPosterArchetypeAndPlan("京都岚山竹林精品民宿朋友圈海报")).toEqual({
      archetype: "cinematic-scene",
      aspectRatio: "9:16",
    });
    expect(inferPosterArchetypeAndPlan("中秋节国风岩彩丝网版画专辑封面方图")).toEqual({
      archetype: "concept-art",
      aspectRatio: "1:1",
    });
    // Explicit aspect wins over inference.
    expect(inferPosterArchetypeAndPlan("新品海报", "9:16").aspectRatio).toBe("9:16");
  });

  it("passes a detailed prompt verbatim with 0 LLM calls and 0 reference searches", async () => {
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
    expect(res.usedIdeation).toBe(false);
    expect(res.references).toEqual([]);
    // Quoted copy is still worth a text-only check.
    expect(res.qaPlan).toEqual({ mode: "text-only", expectedCopy: ["岚山茶事"] });
    expect(mockRuntime.run).not.toHaveBeenCalled();
    expect(mockInsp.searchGallery).not.toHaveBeenCalled();
  });

  it("bypass without quoted copy needs no QA", async () => {
    const res = await directPosterPrompt({ prompt: "按我写的直接生：极简抹茶海报" });
    expect(res.lane).toBe("bypass");
    expect(res.qaPlan).toBeNull();
  });

  it("adapt_reference: searches 3 candidates → picks 1 + extracts 5 essences → forwards ONLY that 1 ref & essence QA", async () => {
    const tinyJpeg = await makeTinyJpeg();
    const capturedPrompts: string[] = [];
    const capturedImages: number[] = [];
    const searches: Array<Record<string, unknown>> = [];

    const mockInsp = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        searches.push(q);
        return {
          items: [
            {
              id: "gal:1",
              source: "odb-curated",
              title: "棚拍饮品参考",
              prompt: "MOCK_DIRTY_SPAM_XYZ 白色水印LUOBOS",
              thumbnailUrl: "https://example.test/thumb1.jpg",
              url: "https://example.test/orig1.jpg",
            },
            {
              id: "gal:2",
              source: "sref-archive",
              title: "AI 风格卡",
              prompt: null,
              thumbnailUrl: "https://example.test/thumb2.jpg",
              url: "https://example.test/orig2.jpg",
            },
            {
              id: "gal:3",
              source: "huaban",
              title: "极简咖啡海报",
              prompt: null,
              thumbnailUrl: "https://example.test/thumb3.jpg",
              url: "https://example.test/orig3.jpg",
            },
            {
              id: "gal:4",
              source: "pinterest",
              title: "商业海报排版参考",
              prompt: null,
              thumbnailUrl: "https://example.test/thumb4.jpg",
              url: "https://example.test/orig4.jpg",
            },
          ],
        };
      }),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tinyJpeg })),
    } as unknown as LoomInspirationService;

    const concept = {
      track: "adapt_reference",
      selectedRefIndex: 2,
      selectedRefReason: "构图克制，文字层级清晰",
      referenceEssence: {
        cameraAndScale: "斜俯拍，留白65%",
        mediumAndTexture: "纯平白底摄影，纸纹",
        colorDiscipline: "双色克制，禁发光字",
        typeSystem: "左下小号无衬线左对齐",
        tensionHook: "液流化成路径",
      },
      subjectTranslation: "把参考图主体换成一杯桂花冰美式，保留同款极简留白",
      copyPlacement: "左下角按参考图两级排版",
      headline: "桂花冷萃",
      subhead: "京都风味",
      microText: ["上新价19.9元"],
      ideas: [],
    };
    const mockRuntime: AgentRuntime = {
      async *run(req: { prompt: string; currentTurnImages?: readonly unknown[] }) {
        capturedPrompts.push(req.prompt);
        capturedImages.push(req.currentTurnImages?.length ?? 0);
        yield { type: "done", text: JSON.stringify(concept) };
      },
    } as unknown as AgentRuntime;

    const res = await directPosterPrompt({
      prompt: "帮我做一张桂花冷萃新品海报，19.9元",
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      userAssetCount: 1,
      enableInTests: true,
    });

    expect(res.lane).toBe("fast-director");
    expect(res.track).toBe("adapt_reference");
    expect(res.usedIdeation).toBe(true);
    expect(res.aspectRatio).toBe("3:4");
    expect(res.concept?.headline).toBe("桂花冷萃");

    // 3 human-curated candidates screened by ideation; ONLY 1 selected reference returned!
    expect(res.candidateRefCount).toBe(3);
    expect(capturedImages[0]).toBe(3);
    expect(res.references).toHaveLength(1);
    expect(["gal:1", "gal:3", "gal:4"]).toContain(res.references[0]?.id);
    expect(searches[0]).toMatchObject({ purpose: "海报·品牌", aspect: "竖图" });

    // Prompt uses tight Figure-2 adaptation rather than standalone 巨字 boilerplate.
    expect(res.prompt).toContain("图1：用户真实产品/品牌资产");
    expect(res.prompt).toContain("图2：唯一审美与版式母版");
    expect(res.prompt).toContain("5 项必须锁死的精髓");
    expect(res.prompt).toContain("主标题「桂花冷萃」");
    expect(res.prompt).toContain("小字「上新价19.9元」");
    expect(res.prompt).not.toContain("字高占画幅四成以上");
    expect(res.prompt).not.toContain("MOCK_DIRTY_SPAM_XYZ");
    expect(capturedPrompts[0]).not.toContain("MOCK_DIRTY_SPAM_XYZ");
    expect(capturedPrompts[0]).toContain("附带 3 张候选参考海报");

    expect(res.qaPlan).toMatchObject({
      mode: "full",
      track: "adapt_reference",
      expectedCopy: ["桂花冷萃", "京都风味", "上新价19.9元"],
      referenceEssence: { cameraAndScale: "斜俯拍，留白65%" },
    });
    expect(res.qaPlan?.referenceImage?.data).toBeInstanceOf(Buffer);
  });

  it("original_concept: LLM drops candidates (track=original_concept) → 0 refs & standalone prompt; concept hint skips search", async () => {
    const tinyJpeg = await makeTinyJpeg();
    const mockInsp = {
      searchGallery: vi.fn(async () => ({
        items: [
          {
            id: "gal:1",
            source: "odb-curated",
            title: "参考海报",
            thumbnailUrl: "https://example.test/1.jpg",
            url: "https://example.test/1.jpg",
          },
        ],
      })),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tinyJpeg })),
    } as unknown as LoomInspirationService;

    const mockRuntime: AgentRuntime = {
      async *run() {
        yield {
          type: "done",
          text: JSON.stringify({
            track: "original_concept",
            selectedRefIndex: 1, // must be ignored & cleared to 0
            selectedRefReason: "需求需要情感故事，不靠参考图",
            chosen: "空站台上的半张车票倒影出家里亮着灯的窗",
            scene: "夜晚返乡站台地面的雨水中倒影出暖黄窗格。",
            objects: ["车票", "站台水洼", "暖灯窗"],
            titleInterlock: "标题顺着水洼倒影展开",
            headline: "到家了",
            language: "D",
          }),
        };
      },
    } as unknown as AgentRuntime;

    const autoRes = await directPosterPrompt({
      prompt: "做一张国庆返乡高铁海报，想让人看完鼻子一酸",
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });
    expect(autoRes.track).toBe("original_concept");
    expect(autoRes.candidateRefCount).toBe(1);
    expect(autoRes.references).toEqual([]);
    expect(autoRes.prompt).not.toContain("参考图分工");
    expect(autoRes.qaPlan?.referenceImage).toBeUndefined();

    // Explicit concept track skips gallery search altogether.
    const mockInsp2 = { searchGallery: vi.fn() } as unknown as LoomInspirationService;
    const conceptRes = await directPosterPrompt({
      prompt: "做一张中秋岩彩海报",
      posterTrack: "concept",
      inspirationService: mockInsp2,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });
    expect(mockInsp2.searchGallery).not.toHaveBeenCalled();
    expect(conceptRes.track).toBe("original_concept");
    expect(conceptRes.references).toEqual([]);
  });

  it("layered-pure plans a text-free plate and a plate QA", async () => {
    const mockRuntime: AgentRuntime = {
      async *run() {
        yield {
          type: "done",
          text: JSON.stringify({
            chosen: "一只悬浮的咖啡杯",
            scene: "白色瓷杯悬浮在暖灰背景里，上方大片留白。",
            headline: "醒",
            language: "D",
          }),
        };
      },
    } as unknown as AgentRuntime;
    const res = await directPosterPrompt({
      prompt: "做一张咖啡新品纯图无字底图",
      runtime: mockRuntime,
      runModel: { provider: "google", model: "gemini-4-hydrogen" } as unknown as AgentRunModel,
      enableInTests: true,
    });
    expect(res.lane).toBe("layered-pure");
    expect(res.pureNoText).toBe(true);
    expect(res.prompt).toContain("零文字");
    expect(res.prompt).not.toContain("主标题「");
    expect(res.qaPlan).toMatchObject({ mode: "plate", track: "original_concept", expectedCopy: [] });
  });

  it("falls back to a clean label-free prompt when ideation is unavailable", async () => {
    const res = await directPosterPrompt({ prompt: "中秋节国风岩彩风格的海报，要有记忆点" });
    expect(res.lane).toBe("fast-director");
    expect(res.usedIdeation).toBe(false);
    expect(res.prompt).toContain("中秋节国风岩彩风格的海报");
    expect(res.prompt).not.toMatch(/原型 \d|Mondo|poster-craft|【/);
    expect(res.qaPlan).toEqual({ mode: "full", expectedCopy: [] });
  });

  it("refine and extend build deterministic anchored edit prompts with no LLM and no reference search", async () => {
    const mockRuntime = { run: vi.fn() } as unknown as AgentRuntime;
    const mockInsp = { searchGallery: vi.fn() } as unknown as LoomInspirationService;

    const extend = await directPosterPrompt({
      prompt: "延展成 16:9 公众号横版头图",
      explicitAspectRatio: "16:9",
      editMode: "extend",
      inspirationService: mockInsp,
      runtime: mockRuntime,
      runModel: { provider: "google", model: "x" } as unknown as AgentRunModel,
      enableInTests: true,
    });
    expect(extend.aspectRatio).toBe("16:9");
    expect(extend.prompt).toContain("横幅 16:9");
    expect(extend.prompt).toContain("100% 保持同一主体");

    const refine = await directPosterPrompt({
      prompt: '把日期改成 "05.25"',
      editMode: "refine",
      runtime: mockRuntime,
      runModel: { provider: "google", model: "x" } as unknown as AgentRunModel,
      enableInTests: true,
    });
    expect(refine.prompt).toContain("严格保持原有的构图");
    expect(refine.qaPlan).toEqual({ mode: "text-only", expectedCopy: ["05.25"] });

    expect(mockRuntime.run).not.toHaveBeenCalled();
    expect(mockInsp.searchGallery).not.toHaveBeenCalled();
  });
});
