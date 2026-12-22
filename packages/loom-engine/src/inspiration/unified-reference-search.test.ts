import type { WebAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearRecentPoolPicks } from "../design-query-engine.js";
import {
  buildSlideSemanticQuery,
  cleanReferenceSearchQuery,
  clearUnifiedReferenceSearchCache,
  searchUnifiedReferences,
} from "./unified-reference-search.js";

function makeTax(overrides: Partial<WebAssetTaxonomy> = {}): WebAssetTaxonomy {
  return {
    taxonomyVersion: 1,
    kind: "web",
    tone: "light",
    colorHue: "neutral",
    domain: ["saas"],
    style: ["minimal"],
    density: "comfortable",
    aestheticScore: 8,
    surfaceScope: "desktop-full",
    pageType: "landing",
    heroMedium: "product-ui",
    layout: "workspace",
    surfaceCraft: "frosted-glass",
    fontStyle: "sans",
    visualKeywords: [],
    visualSummary: "",
    ...overrides,
  };
}

function makeItem(
  overrides: Partial<WebInspirationItem> & { readonly id: string; readonly title: string },
): WebInspirationItem {
  return {
    description: overrides.title,
    thumbnailUrl: "https://example.com/thumb.webp",
    scope: "full-site",
    platform: "web",
    tone: "light",
    carrier: "screenshot",
    category: "架构与流程图",
    styles: ["极简克制"],
    tags: [],
    sourceId: "awwwards",
    sourceName: "Awwwards",
    fetchedAt: Date.now(),
    ...overrides,
  };
}

describe("Unified Reference Search Engine", () => {
  beforeEach(() => {
    clearUnifiedReferenceSearchCache();
    clearRecentPoolPicks();
  });

  it("cleans verbose CN/EN task filler while preserving domain, visual, and morphology cues", () => {
    const zh = cleanReferenceSearchQuery(
      "帮我做一个高级感的精品手冲咖啡官网，要有导航栏和联系表单，好看一点",
    );
    expect(zh).toContain("精品手冲咖啡");
    expect(zh).not.toContain("帮我做一个");
    expect(zh).not.toContain("高级感");
    expect(zh).not.toContain("要有导航栏");
    expect(zh).not.toContain("官网");

    const en = cleanReferenceSearchQuery(
      "Please build me a high-end modern-looking landing page with navbar for quantum robotics studio",
    );
    expect(en.toLowerCase()).toContain("quantum robotics studio");
    expect(en.toLowerCase()).not.toContain("landing page");
    expect(en.toLowerCase()).not.toContain("high-end");

    // Never blanks out pure filler input
    const pureFiller = cleanReferenceSearchQuery("帮我做一个高级网页");
    expect(pureFiller.length).toBeGreaterThan(0);

    // Slide semantic query combines title + coreMessage + archetype hints cleanly
    const slideQ = buildSlideSemanticQuery(
      {
        title: "郡县制让中央权力直达地方",
        coreMessage: "中央委派官僚体系",
        visualAnchor: "三层垂直架构图",
        archetype: "layered-stack",
        items: [{ label: "中央" }, { label: "郡守" }],
      },
      "架构与流程图",
    );
    expect(slideQ).toContain("郡县制让中央权力直达地方");
    expect(slideQ).toContain("分层架构");
    expect(slideQ).toContain("架构与流程图");
  });

  it("enforces hard channel boundaries (website excludes b-end & mobile; mobile app rejects landscape & <8pt)", async () => {
    const webPool: WebInspirationItem[] = [
      makeItem({
        id: "web:b-end-admin",
        title: "SaaS 订单审批财务后台",
        platform: "web",
        webScope: "b-end",
        taxonomy: makeTax({ aestheticScore: 9 }),
      }),
      makeItem({
        id: "web:mobile-app",
        title: "移动端咖啡点单 App",
        platform: "mobile",
        taxonomy: makeTax({ aestheticScore: 9, surfaceScope: "mobile-ui" }),
      }),
      makeItem({
        id: "web:c-side-coffee",
        title: "精品手冲咖啡品牌展示站",
        platform: "web",
        webScope: "full-site",
        taxonomy: makeTax({ aestheticScore: 8 }),
      }),
    ];

    const webRes = await searchUnifiedReferences({
      profile: "website",
      rawQuery: "帮我做一个精品手冲咖啡官网",
      hardFilters: { excludeBEnd: true },
      fetchLocal: () => webPool,
    });
    expect(webRes.items.map((it) => it.id)).toEqual(["web:c-side-coffee"]);

    const appPool: WebInspirationItem[] = [
      makeItem({
        id: "curated-app-5k:wide",
        title: "横屏视频缩略图",
        platform: "mobile",
        imageWidth: 1600,
        imageHeight: 900,
        sourceId: "curated-app-5k-pin",
        taxonomy: makeTax({ aestheticScore: 9 }),
      }),
      makeItem({
        id: "legacy:low",
        title: "冥想音频播放器低分旧图",
        platform: "mobile",
        imageWidth: 390,
        imageHeight: 844,
        sourceId: "legacy-mob",
        taxonomy: makeTax({ aestheticScore: 6 }),
      }),
      makeItem({
        id: "curated-app-5k:portrait-good",
        title: "冥想音频播放器",
        platform: "mobile",
        imageWidth: 390,
        imageHeight: 844,
        sourceId: "curated-app-5k-pin",
        taxonomy: makeTax({ aestheticScore: 9, viewType: "media-stage" }),
      }),
    ];

    const appRes = await searchUnifiedReferences({
      profile: "app-ui",
      rawQuery: "冥想音频播放器",
      hardFilters: { viewport: "mobile" },
      fetchLocal: () => appPool,
    });
    expect(appRes.items.map((it) => it.id)).toEqual(["curated-app-5k:portrait-good"]);
  });

  it("falls back seamlessly from slow/timed-out cloud to local catalog within timeout budget", async () => {
    const localItem = makeItem({
      id: "local:fast-hit",
      title: "本地分布式存储分层架构图",
      taxonomy: makeTax({ aestheticScore: 8 }),
    });

    const slowCloud = vi.fn(
      () =>
        new Promise<readonly WebInspirationItem[]>((resolve) => {
          setTimeout(() => resolve([]), 500);
        }),
    );

    const res = await searchUnifiedReferences({
      profile: "dataviz",
      rawQuery: "分布式存储分层架构",
      timeoutMs: 60,
      fetchCloud: slowCloud,
      fetchLocal: () => [localItem],
    });

    expect(res.source).toBe("local");
    expect(res.items.map((it) => it.id)).toEqual(["local:fast-hit"]);
    expect(res.elapsedMs).toBeLessThan(300);
  });

  it("performs single-fetch in-memory tiered soft-fallback without extra network hops", async () => {
    const fetchCloud = vi.fn(async () => [
      makeItem({
        id: "dv:light-7pt",
        title: "浅色微服务链路架构图",
        category: "架构与流程图",
        tone: "light",
        taxonomy: makeTax({ tone: "light", aestheticScore: 7 }),
      }),
      makeItem({
        id: "dv:dark-9pt",
        title: "暗黑微服务链路架构图",
        category: "架构与流程图",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9 }),
      }),
    ]);

    // Strict wants minScore=8 + category + tone=light -> 0 strict hits -> relaxes minScore FIRST
    // in memory (keeping tone=light + category!) without issuing a second cloud call.
    const res = await searchUnifiedReferences({
      profile: "dataviz",
      rawQuery: "微服务链路架构图",
      softFilters: { category: "架构与流程图", tone: "light", minScore: 8 },
      limit: 1,
      minDesired: 1,
      fetchCloud,
    });

    expect(fetchCloud).toHaveBeenCalledTimes(1);
    expect(res.items[0]?.id).toBe("dv:light-7pt");
    expect(res.relaxedFilters).toEqual(["minScore"]);
  });

  it("ranks semantic relevance above fixed curated/aesthetic bonuses", async () => {
    const pool: WebInspirationItem[] = [
      makeItem({
        id: "curated-app-5k:irrelevant-9pt",
        title: "健身习惯打卡日历追踪",
        platform: "web",
        webScope: "b-end",
        sourceId: "curated-app-5k-pin",
        tone: "light",
        taxonomy: makeTax({
          tone: "light",
          aestheticScore: 9,
          viewType: "table-list",
          appStyle: "minimalism",
          visualSummary: "每日运动卡路里与步数记录",
        }),
      }),
      makeItem({
        id: "verified:relevant-8pt",
        title: "企业财务风控审批发票对账台",
        platform: "web",
        webScope: "b-end",
        sourceId: "saas-verified",
        tone: "light",
        tags: ["财务", "风控", "发票", "审批", "对账"],
        taxonomy: makeTax({
          tone: "light",
          aestheticScore: 8,
          viewType: "table-list",
          appStyle: "minimalism",
          components: ["审批流抽屉", "发票对账表"],
          visualSummary: "企业财务风控审批与发票对账表格工作台",
        }),
      }),
    ];

    const res = await searchUnifiedReferences({
      profile: "app-ui",
      rawQuery: "企业财务风控审批发票对账台",
      hardFilters: { viewport: "desktop" },
      softFilters: { viewType: "table-list", tone: "light", minScore: 8 },
      limit: 1,
      fetchLocal: () => pool,
    });

    expect(res.items[0]?.id).toBe("verified:relevant-8pt");
  });

  it("serves identical queries from 60s short-TTL cache without repeating cloud calls", async () => {
    const fetchCloud = vi.fn(async () => [
      makeItem({
        id: "web:cached-1",
        title: "工业机器人官网",
        platform: "web",
        webScope: "full-site",
        taxonomy: makeTax({ aestheticScore: 9 }),
      }),
    ]);

    const first = await searchUnifiedReferences({
      profile: "website",
      rawQuery: "工业机器人品牌官网",
      limit: 1,
      minDesired: 1,
      cacheNamespace: "test-cache-ns",
      fetchCloud,
    });
    const second = await searchUnifiedReferences({
      profile: "website",
      rawQuery: "帮我做一个高级工业机器人官网",
      limit: 1,
      minDesired: 1,
      cacheNamespace: "test-cache-ns",
      fetchCloud,
    });

    expect(first.cacheHit).toBe(false);
    expect(second.cacheHit).toBe(false); // cleaned query differs slightly ("工业机器人品牌" vs "工业机器人")

    const third = await searchUnifiedReferences({
      profile: "website",
      rawQuery: "工业机器人品牌官网",
      limit: 1,
      minDesired: 1,
      cacheNamespace: "test-cache-ns",
      fetchCloud,
    });
    expect(third.cacheHit).toBe(true);
    expect(third.items[0]?.id).toBe("web:cached-1");
    expect(fetchCloud).toHaveBeenCalledTimes(2);
  });

  it("diversifies top-band equals across runs without ever dropping into low-relevance items", async () => {
    const pool: WebInspirationItem[] = [
      makeItem({
        id: "curated-app-5k:p1",
        title: "冥想音频播放器 A",
        platform: "mobile",
        imageWidth: 390,
        imageHeight: 844,
        sourceId: "curated-app-5k-a",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9, viewType: "media-stage" }),
      }),
      makeItem({
        id: "curated-app-5k:p2",
        title: "冥想音频播放器 B",
        platform: "mobile",
        imageWidth: 390,
        imageHeight: 844,
        sourceId: "curated-app-5k-b",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9, viewType: "media-stage" }),
      }),
      makeItem({
        id: "curated-app-5k:unrelated",
        title: "外卖生鲜购物车结算",
        platform: "mobile",
        imageWidth: 390,
        imageHeight: 844,
        sourceId: "curated-app-5k-c",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9, viewType: "media-stage" }),
      }),
    ];

    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed += 1) {
      const res = await searchUnifiedReferences({
        profile: "app-ui",
        rawQuery: "冥想音频播放器",
        hardFilters: { viewport: "mobile" },
        softFilters: { viewType: "media-stage", tone: "dark", minScore: 8 },
        limit: 1,
        diversify: true,
        seed,
        fetchLocal: () => pool,
      });
      const id = res.items[0]?.id;
      expect(id).toBeDefined();
      expect(id).not.toBe("curated-app-5k:unrelated");
      if (id) seen.add(id);
    }
    expect(seen.size).toBe(2);
  });

  it("caches the pre-diversification candidate pool so repeated diversified searches hit cache yet rotate fresh picks", async () => {
    const fetchCloud = vi.fn(async () => [
      makeItem({
        id: "web:dark-hero-a",
        title: "暗黑 AI SaaS 首屏 A",
        category: "Hero 首屏",
        sourceId: "src-a",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9 }),
      }),
      makeItem({
        id: "web:dark-hero-b",
        title: "暗黑 AI SaaS 首屏 B",
        category: "Hero 首屏",
        sourceId: "src-b",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9 }),
      }),
      makeItem({
        id: "web:dark-hero-c",
        title: "暗黑 AI SaaS 首屏 C",
        category: "Hero 首屏",
        sourceId: "src-c",
        tone: "dark",
        taxonomy: makeTax({ tone: "dark", aestheticScore: 9 }),
      }),
    ]);

    const seen = new Set<string>();
    const cacheHits: boolean[] = [];
    for (let round = 1; round <= 3; round += 1) {
      const res = await searchUnifiedReferences({
        profile: "website",
        rawQuery: "暗黑 AI SaaS 首屏",
        hardFilters: { excludeBEnd: true },
        limit: 1,
        minDesired: 1,
        diversify: true,
        seed: round * 17,
        cacheNamespace: "test-pre-diversify-cache",
        fetchCloud,
      });
      cacheHits.push(res.cacheHit);
      if (res.items[0]?.id) seen.add(res.items[0].id);
    }

    expect(fetchCloud).toHaveBeenCalledTimes(1);
    expect(cacheHits).toEqual([false, true, true]);
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });
});
