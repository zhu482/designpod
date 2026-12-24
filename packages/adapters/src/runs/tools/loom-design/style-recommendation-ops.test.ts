import type {
  LoomDesignSystemStore,
  LoomInspirationService,
  LoomPersonalAssetStore,
} from "@designpod/studio-engine";
import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../../assembly/run-context.js";
import {
  normalizeStyleRecommendationChannel,
  pickDiverseStyleCandidates,
  recommendStyleCandidates,
} from "./style-recommendation-ops.js";

describe("style-recommendation-ops", () => {
  it("normalizes explicit channels and infers channel from queries", () => {
    expect(normalizeStyleRecommendationChannel("slides")).toBe("slides");
    expect(normalizeStyleRecommendationChannel("ppt")).toBe("slides");
    expect(normalizeStyleRecommendationChannel("poster")).toBe("visual");
    expect(normalizeStyleRecommendationChannel("b-end")).toBe("app");
    expect(normalizeStyleRecommendationChannel(undefined, "做一个苹果发展史 PPT")).toBe("slides");
    expect(normalizeStyleRecommendationChannel(undefined, "设计一个 SaaS 后台仪表盘")).toBe("app");
    expect(normalizeStyleRecommendationChannel(undefined, "咖啡品牌宣传海报")).toBe("visual");
    expect(normalizeStyleRecommendationChannel(undefined, "极简高定官网落地页")).toBe("webpage");
  });

  it("prioritizes at most one personal candidate and diversifies tone and aesthetic", () => {
    const picked = pickDiverseStyleCandidates(
      [
        {
          candidate: {
            id: "personal:p1",
            label: "Personal Deck",
            description: "Mine",
            imageUrl: "/api/loom/files/personal-asset/p1",
            source: "personal-library",
            binding: { tool: "loom_slides", param: "reference_images", value: ["personal:p1"] },
          },
          diversityKey: "personal:minimal",
          toneKey: "",
        },
        {
          candidate: {
            id: "s-no-img",
            label: "Missing Image",
            description: "Should be skipped",
            imageUrl: "",
            source: "official-inspiration",
            tone: "light",
            binding: { tool: "loom_slides", param: "reference_images", value: ["s-no-img"] },
          },
          diversityKey: "light:clean",
          toneKey: "light",
        },
        {
          candidate: {
            id: "s-light-1",
            label: "Editorial Light",
            description: "Light",
            imageUrl: "/api/loom/inspiration/slides/image/l1.webp",
            source: "official-inspiration",
            tone: "light",
            binding: {
              tool: "loom_slides",
              param: "reference_images",
              value: ["inspiration:slides:l1"],
            },
          },
          diversityKey: "light:editorial",
          toneKey: "light",
        },
        {
          candidate: {
            id: "s-light-2",
            label: "Editorial Light Duplicate",
            description: "Same bucket",
            imageUrl: "/api/loom/inspiration/slides/image/l2.webp",
            source: "official-inspiration",
            tone: "light",
            binding: {
              tool: "loom_slides",
              param: "reference_images",
              value: ["inspiration:slides:l2"],
            },
          },
          diversityKey: "light:editorial",
          toneKey: "light",
        },
        {
          candidate: {
            id: "s-dark-1",
            label: "Keynote Dark",
            description: "Dark",
            imageUrl: "/api/loom/inspiration/slides/image/d1.webp",
            source: "official-inspiration",
            tone: "dark",
            binding: {
              tool: "loom_slides",
              param: "reference_images",
              value: ["inspiration:slides:d1"],
            },
          },
          diversityKey: "dark:keynote",
          toneKey: "dark",
        },
      ],
      3,
    );

    expect(picked.map((entry) => entry.candidate.id)).toEqual([
      "personal:p1",
      "s-light-1",
      "s-dark-1",
    ]);
  });

  it("returns real slide thumbnails and reference_images bindings for slides channel", async () => {
    const searchSlidesInspirationAsync = vi.fn(async (query: { tone?: string }) => {
      if (query.tone === "dark") {
        return {
          items: [
            {
              id: "sl-dark",
              title: "Keynote Dark Stage",
              category: "Keynote",
              tone: "dark",
              styles: ["minimal"],
              tags: ["product"],
              thumbnailUrl: "/api/loom/inspiration/slides/image/sl-dark.webp",
            },
          ],
        };
      }
      return {
        items: [
          {
            id: "sl-light",
            title: "Swiss Clean Deck",
            category: "Editorial",
            tone: "light",
            styles: ["swiss"],
            tags: ["report"],
            thumbnailUrl: "/api/loom/inspiration/slides/image/sl-light.webp",
          },
          {
            id: "sl-warm",
            title: "Warm Studio Deck",
            category: "Brand",
            tone: "light",
            styles: ["warm"],
            tags: ["story"],
            thumbnailUrl: "/api/loom/inspiration/slides/image/sl-warm.webp",
          },
        ],
      };
    });

    const inspirationService = {
      searchSlidesInspirationAsync,
    } as unknown as LoomInspirationService;

    const dsStore = {} as unknown as LoomDesignSystemStore;
    const personalAssetStore = {
      list: () => [],
    } as unknown as LoomPersonalAssetStore;

    const result = await recommendStyleCandidates({
      ctx: { computer: { modelSeesImages: false } } as unknown as RunContext,
      inspirationService,
      dsStore,
      personalAssetStore,
      channel: "slides",
      query: "Apple history keynote",
      limit: 3,
    });

    expect(result.channel).toBe("slides");
    expect(result.askUserOptions).toHaveLength(3);
    expect(result.askUserOptions.every((opt) => opt.imageUrl.startsWith("/api/loom/"))).toBe(true);
    expect(result.candidates[0]?.binding).toMatchObject({
      tool: "loom_slides",
      param: "reference_images",
    });
    expect(result.candidates.some((c) => c.tone === "dark")).toBe(true);
    expect(result.candidates.some((c) => c.tone === "light")).toBe(true);
  });
});
