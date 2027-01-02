import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { PosterReference } from "./poster-references.js";
import {
  aspectBucketForRatio,
  buildReferenceContactSheet,
  collectFirstReferences,
  extractAntiCopyExcludeWords,
  hydrateChosenReference,
  searchPosterReferences,
} from "./poster-references.js";

const makeRef = (id: string, buf?: Buffer): PosterReference => ({
  id,
  title: `标题-${id}`,
  source: "pinterest",
  origin: "public-inspiration",
  image: { name: `${id}.jpg`, mimeType: "image/jpeg", data: buf ?? Buffer.from(id) },
});

async function makeColoredJpeg(r: number, g: number, b: number, w = 240, h = 320): Promise<Buffer> {
  return await sharp({
    create: { width: w, height: h, channels: 3, background: { r, g, b } },
  })
    .jpeg({ quality: 82 })
    .toBuffer();
}

describe("poster-references (Phase B 6-candidate + 2x3 contact sheet + payload hydration)", () => {
  it("maps aspect ratios and extracts fallback anti-copy exclude words", () => {
    expect(aspectBucketForRatio("3:4")).toBe("竖图");
    expect(aspectBucketForRatio("16:9")).toBe("横图");
    expect(aspectBucketForRatio("1:1")).toBe("方图");
    expect(extractAntiCopyExcludeWords("高端中秋月饼礼盒与茶罐海报")).toEqual(["月饼", "茶罐"]);
  });

  it("collectFirstReferences preserves rank order and never blocks on a hung host", async () => {
    vi.useFakeTimers();
    const hung = new Promise<PosterReference | null>(() => undefined);
    const promise = collectFirstReferences(["a", "dead", "b"], 2, async (c) =>
      c === "dead" ? hung : makeRef(c),
    );
    await vi.advanceTimersByTimeAsync(10);
    const out = await promise;
    expect(out.map((r) => r.id)).toEqual(["a", "b"]);
    vi.useRealTimers();
  });

  it("searches 6 pure-aesthetic candidates using Creative Spark query, domain lock, tone, and excludeWords", async () => {
    const tiny = await makeColoredJpeg(30, 60, 90, 120, 160);
    const seenQueries: Array<Record<string, unknown>> = [];
    const mockService = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        seenQueries.push(q);
        return {
          searchId: "srch_test_001",
          items: Array.from({ length: 8 }, (_, idx) => ({
            id: `cloud_${idx + 1}`,
            source: "pinterest",
            title: `纯美学参考 ${idx + 1}`,
            thumbnailUrl: `https://assets.bezier.top/visual-gallery/images/cloud_${idx + 1}.webp`,
            url: `https://assets.bezier.top/visual-gallery/images/cloud_${idx + 1}.webp`,
            domain: "object_space",
            tone: "light",
            style: "摄影",
            palette: [{ hex: "#F5F2EB", pct: 62 }],
          })),
        };
      }),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tiny })),
    } as unknown as LoomInspirationService;

    const refs = await searchPosterReferences({
      inspirationService: mockService,
      aspectRatio: "3:4",
      userPrompt: "极简茶叶罐静物产品图",
      aestheticQuery: "高调暖白宣纸大留白，中轴对称静物摄影，柔和侧窗光与细长斜影",
      domain: "object_space",
      tone: "light",
      excludeWords: ["茶叶", "茶罐"],
      maxRefs: 6,
      rng: () => 0.25,
    });

    expect(refs).toHaveLength(6);
    expect(seenQueries[0]).toMatchObject({
      mode: "ai_reference",
      domain: "object_space",
      purpose: "product_still",
      tone: "light",
      aspect: "竖图",
      excludeWords: ["茶叶", "茶罐"],
    });
    // Strictly preserve pure-aesthetic Top-6 order (no shuffling of ranks 3..10!)
    expect(refs.map((r) => r.id)).toEqual([
      "cloud_1",
      "cloud_2",
      "cloud_3",
      "cloud_4",
      "cloud_5",
      "cloud_6",
    ]);
    expect(refs[0]?.searchId).toBe("srch_test_001");
    expect(refs[0]?.rankPos).toBe(1);
    expect(refs[0]?.paletteSummary).toBe("#F5F2EB(62%)");
  });

  it("targets character_ip for toy/IP requests so human portraits do not drown out toys", async () => {
    const tiny = await makeColoredJpeg(20, 30, 40, 120, 160);
    const seenQueries: Array<Record<string, unknown>> = [];
    const mockService = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        seenQueries.push(q);
        return {
          searchId: "srch_ip_001",
          items: Array.from({ length: 6 }, (_, idx) => ({
            id: `ip_${idx + 1}`,
            source: "pinterest",
            title: `潮玩参考 ${idx + 1}`,
            thumbnailUrl: `https://assets.bezier.top/visual-gallery/images/ip_${idx + 1}.webp`,
            url: `https://assets.bezier.top/visual-gallery/images/ip_${idx + 1}.webp`,
            domain: "portrait_char",
            tone: "dark",
            style: "3D渲染",
          })),
        };
      }),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tiny })),
    } as unknown as LoomInspirationService;

    const refs = await searchPosterReferences({
      inspirationService: mockService,
      aspectRatio: "2:3",
      userPrompt: "穿机能风冲锋衣的柴犬潮玩手办",
      domain: "portrait_char",
      tone: "dark",
      maxRefs: 6,
    });

    expect(refs).toHaveLength(6);
    expect(seenQueries[0]).toMatchObject({
      domain: "portrait_char",
      purpose: "character_ip",
      tone: "dark",
    });
  });

  it("composites 6 candidates into ONE crisp numbered 2x3 JPEG contact sheet", async () => {
    const colors: Array<[number, number, number]> = [
      [210, 50, 45],
      [45, 110, 200],
      [50, 150, 90],
      [230, 180, 40],
      [130, 70, 170],
      [35, 35, 40],
    ];
    const refs = await Promise.all(
      colors.map(async ([r, g, b], i) => makeRef(`c${i + 1}`, await makeColoredJpeg(r, g, b))),
    );

    const sheet = await buildReferenceContactSheet(refs);
    expect(sheet).not.toBeNull();
    expect(sheet?.mimeType).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(sheet!.data)).metadata();
    // 3 cols x 2 rows contact sheet
    expect(meta.width).toBe(1144);
    expect(meta.height).toBe(808);
  });

  it("hydrates ONLY the single chosen winner via Step-2 getGalleryItemAsync and upgrades to hi-res", async () => {
    const hiRes = await makeColoredJpeg(10, 20, 30, 900, 1200);
    const getGalleryItemAsync = vi.fn(async () => ({
      id: "cloud_3",
      source: "pinterest",
      url: "https://assets.bezier.top/visual-gallery/images/cloud_3.webp",
      title: "精选参考",
      prompt: "极简中轴构图",
      dnaZh: "高留白暖白纸底占65%，严格中轴对称，单束侧窗柔光。",
      params: { rawObject: "青瓷花瓶, 枯枝, 书法题字", skeleton: "严格中轴对称" },
      palette: [{ hex: "#F8F6F0", pct: 65 }],
      imageUrls: ["https://assets.bezier.top/visual-gallery/images/cloud_3.webp"],
      model: null,
      tags: [],
      thumbnailUrl: null,
      author: null,
      aspect: "3:4",
      description: null,
      publishedAt: null,
      fetchedAt: null,
    }));
    const mockService = {
      getGalleryItemAsync,
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: hiRes })),
    } as unknown as LoomInspirationService;

    const hydrated = await hydrateChosenReference(mockService, {
      ...makeRef("cloud_3"),
      imageUrl: "https://example.invalid/thumb.webp",
      searchId: "srch_abc",
      rankPos: 3,
    });

    expect(getGalleryItemAsync).toHaveBeenCalledTimes(1);
    expect(getGalleryItemAsync).toHaveBeenCalledWith("cloud_3", "srch_abc", 3);
    expect(mockService.getOriginalImageBuffer).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://assets.bezier.top/visual-gallery/images/cloud_3.webp",
      }),
    );
    expect(hydrated.dnaZh).toContain("高留白暖白纸底占65%");
    expect(hydrated.rawObject).toBe("青瓷花瓶, 枯枝, 书法题字");
    const meta = await sharp(Buffer.from(hydrated.image.data)).metadata();
    expect(meta.height).toBe(1024);
  });

  it("respects library_only strategy and never calls cloud public search", async () => {
    const dir = mkdtempSync(join(tmpdir(), "poster-ref-lib-"));
    try {
      const store = new LoomPersonalAssetStore(dir);
      const tiny = await makeColoredJpeg(90, 90, 90);
      store.create(
        {
          name: "品牌参考海报",
          kind: "image",
          tags: ["海报", "风格参考"],
        },
        { bytes: tiny, filename: "brand-ref.jpg", mime: "image/jpeg" },
      );
      const searchGallery = vi.fn();
      const mockService = { searchGallery } as unknown as LoomInspirationService;

      const refs = await searchPosterReferences({
        inspirationService: mockService,
        personalAssetStore: store,
        referenceStrategy: "library_only",
        aspectRatio: "3:4",
        userPrompt: "品牌新品海报",
        maxRefs: 6,
      });

      expect(refs).toHaveLength(1);
      expect(refs[0]?.origin).toBe("personal-library");
      expect(searchGallery).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("maps commercial promo briefs to commercial_poster, forwards full coordinates, and triggers the 10ms data gate retry when minimal items flood a rich request", async () => {
    const tiny = await makeColoredJpeg(200, 30, 30, 120, 160);
    const seenQueries: Array<Record<string, unknown>> = [];
    let callNum = 0;
    const mockService = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        seenQueries.push(q);
        callNum += 1;
        // Call 1 returns flooded minimal items; Call 2 (data gate retry) returns rich items.
        const density = callNum === 1 ? "minimal" : "rich";
        return {
          searchId: `srch_promo_${callNum}`,
          items: Array.from({ length: 6 }, (_, idx) => ({
            id: `${density}_${idx + 1}`,
            source: "pinterest",
            title: `${density} 参考 ${idx + 1}`,
            thumbnailUrl: `https://assets.bezier.top/visual-gallery/images/${density}_${idx + 1}.webp`,
            url: `https://assets.bezier.top/visual-gallery/images/${density}_${idx + 1}.webp`,
            domain: "editorial_poster",
            tone: "dark",
            style: "3D渲染",
            density,
            vecScore: callNum === 1 ? 0.42 : 0.56,
          })),
        };
      }),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tiny })),
    } as unknown as LoomInspirationService;

    const refs = await searchPosterReferences({
      inspirationService: mockService,
      aspectRatio: "3:4",
      userPrompt: "做一张双11电商大促活动海报",
      aestheticQuery: "高饱和红金撞色，满幅立体商业狂欢张力，大字冲击层级",
      domain: "editorial_poster",
      density: "rich",
      hue: "red",
      negQuery: "冷淡极简",
      hasText: "yes",
      maxRefs: 6,
    });

    expect(seenQueries).toHaveLength(2);
    expect(seenQueries[0]).toMatchObject({
      mode: "ai_reference",
      domain: "editorial_poster",
      purpose: "commercial_poster",
      density: "rich",
      hue: "red",
      hasText: "yes",
      negQuery: "冷淡极简",
    });
    expect(String(seenQueries[1]?.negQuery ?? "")).toContain("大面积留白");
    expect(refs[0]?.id).toBe("rich_1");
    expect(refs[0]?.density).toBe("rich");
  });

  it("runs 3 parallel feeling lanes (3x2 = 6) with silent subjectMode filtering and global cross-lane deduplication", async () => {
    const tiny = await makeColoredJpeg(40, 80, 120, 120, 160);
    const seenQueries: Array<Record<string, unknown>> = [];
    const mockService = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        seenQueries.push(q);
        const tone = String(q.tone ?? "all");
        const items =
          tone === "light"
            ? ["dir1_1", "shared_dup", "dir1_2"]
            : tone === "dark"
              ? ["dir3_1", "dir3_2", "dir3_3"]
              : ["shared_dup", "dir2_1", "dir2_2"];
        return {
          searchId: `srch_${tone}`,
          items: items.map((id) => ({
            id,
            source: "pinterest",
            title: id,
            thumbnailUrl: `https://assets.bezier.top/visual-gallery/images/${id}.webp`,
            url: `https://assets.bezier.top/visual-gallery/images/${id}.webp`,
            domain: "editorial_poster",
            style: "摄影",
          })),
        };
      }),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tiny })),
    } as unknown as LoomInspirationService;

    const refs = await searchPosterReferences({
      inspirationService: mockService,
      aspectRatio: "3:4",
      userPrompt: "青柠冷萃乌龙夏日限定新品海报",
      domain: "editorial_poster",
      category: "commercial_poster",
      referenceLanes: [
        {
          idea: "街角光斑",
          query: "午后阳光洒下明快光斑的街头愉悦",
          subjectMode: "no_human",
          tone: "light",
        },
        { idea: "碰撞", query: "成双鲜活形体与飞溅水珠碰撞的促销热力", subjectMode: "no_human" },
        { query: "夏夜霓虹边缘清冽水雾的冷暖反差", subjectMode: "no_human", tone: "dark" },
      ],
      maxRefs: 6,
    });

    expect(refs[0]?.directionIdea).toBe("街角光斑");
    expect(refs[2]?.directionIdea).toBe("碰撞");
    expect(seenQueries).toHaveLength(3);
    expect(seenQueries.map((q) => q.subjectMode)).toEqual(["no_human", "no_human", "no_human"]);
    expect(seenQueries.map((q) => q.tone)).toEqual(["light", undefined, "dark"]);
    // Commercial poster category stays locked across lanes so cultural/book posters do not pollute commercial promos
    expect(seenQueries.every((q) => q.purpose === "commercial_poster")).toBe(true);
    expect(refs.map((r) => r.id)).toEqual([
      "dir1_1",
      "shared_dup",
      "dir2_1",
      "dir2_2",
      "dir3_1",
      "dir3_2",
    ]);
  });
});
