import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  aspectBucketForRatio,
  buildReferenceQueries,
  collectFirstReferences,
  extractBriefReferenceQueries,
  isOffTopicNoiseTitle,
  type PosterReference,
  searchPosterReferences,
} from "./poster-references.js";

const ref = (id: string): PosterReference => ({
  id,
  title: id,
  source: "odb-curated",
  image: { name: `${id}.jpg`, mimeType: "image/jpeg", data: Buffer.from(id) },
});

describe("reference search helpers", () => {
  it("builds a looser-and-looser query ladder and maps aspect ratios to gallery buckets", () => {
    expect(buildReferenceQueries(["极简", "巨字", "宋体"])).toEqual(["极简 巨字 宋体", "极简 巨字", "极简"]);
    expect(buildReferenceQueries(["茶"])).toEqual(["茶"]);
    expect(buildReferenceQueries([])).toEqual([]);
    expect(aspectBucketForRatio("3:4")).toBe("竖图");
    expect(aspectBucketForRatio("16:9")).toBe("横图");
    expect(aspectBucketForRatio("1:1")).toBe("方图");
  });

  it("extracts domain-aware queries for commercial briefs and falls back to generic 海报", () => {
    expect(extractBriefReferenceQueries("新中式桂花冰美式上新价19.9元买一送一")).toEqual(
      expect.arrayContaining(["咖啡 海报", "饮品 海报", "活动 海报"]),
    );
    expect(extractBriefReferenceQueries("旗舰降噪头戴式耳机新品发布")).toEqual(
      expect.arrayContaining(["耳机", "科技 海报"]),
    );
    expect(extractBriefReferenceQueries("一张好看的海报")).toEqual(["海报"]);
  });

  it("filters out off-topic photo-studio, hiring, and fan-support noise unless requested", () => {
    expect(isOffTopicNoiseTitle("100张海量入册乔迁拼团", "夏季夜跑派对招募")).toBe(true);
    expect(isOffTopicNoiseTitle("WE'RE HIRING 招聘海报", "高端玻色因精华海报")).toBe(true);
    expect(isOffTopicNoiseTitle("爱豆应援海报", "耳机新品发布")).toBe(true);
    expect(isOffTopicNoiseTitle("WE'RE HIRING 招聘海报", "设计团队春季招聘海报")).toBe(false);
    expect(isOffTopicNoiseTitle("咖啡冷萃海报", "桂花冰美式")).toBe(false);
  });

  it("passes a randomized seed and brief queries to searchGallery and rejects noisy items", async () => {
    const tiny = await sharp({
      create: { width: 32, height: 48, channels: 3, background: { r: 20, g: 30, b: 40 } },
    })
      .jpeg()
      .toBuffer();
    const seen: Array<Record<string, unknown>> = [];
    const mockService = {
      searchGallery: vi.fn(async (q: Record<string, unknown>) => {
        seen.push(q);
        return {
          items: [
            {
              id: "noise-1",
              source: "odb-curated",
              title: "影楼海量入册活动",
              thumbnailUrl: "https://example.test/n1.jpg",
              url: "https://example.test/n1.jpg",
            },
            {
              id: "keep-1",
              source: "huaban",
              title: "精品咖啡海报",
              thumbnailUrl: "https://example.test/k1.jpg",
              url: "https://example.test/k1.jpg",
            },
          ],
        };
      }),
      getOriginalImageBuffer: vi.fn(async () => ({ contentType: "image/jpeg", body: tiny })),
    } as unknown as LoomInspirationService;

    const results = await searchPosterReferences({
      inspirationService: mockService,
      aspectRatio: "3:4",
      userPrompt: "桂花冰美式新品海报",
      maxRefs: 3,
      rng: () => 0.42,
    });

    expect(results.map((r) => r.id)).toEqual(["keep-1"]);
    expect(seen[0]?.q).toBe("咖啡 海报");
    expect(typeof seen[0]?.seed).toBe("number");
    expect(seen[0]?.seed).toBeGreaterThan(1);
  });

  it("returns as soon as enough references load, without waiting for a hung host", async () => {
    vi.useFakeTimers();
    const hung = new Promise<PosterReference | null>(() => undefined);
    const promise = collectFirstReferences(["a", "b", "dead"], 2, async (c) => (c === "dead" ? hung : ref(c)));
    await vi.advanceTimersByTimeAsync(10);
    const out = await promise;
    expect(out.map((r) => r.id).sort()).toEqual(["a", "b"]);
    vi.useRealTimers();
  });

  it("times out a hung download individually and still returns the rest", async () => {
    vi.useFakeTimers();
    const hung = new Promise<PosterReference | null>(() => undefined);
    const promise = collectFirstReferences(["a", "dead"], 3, async (c) => (c === "dead" ? hung : ref(c)), 1000);
    await vi.advanceTimersByTimeAsync(1100);
    expect((await promise).map((r) => r.id)).toEqual(["a"]);
    vi.useRealTimers();
  });

  it("returns an empty list for no candidates", async () => {
    expect(await collectFirstReferences([], 3, async () => null)).toEqual([]);
  });
});
