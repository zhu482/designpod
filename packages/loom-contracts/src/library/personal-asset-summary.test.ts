import { describe, expect, it } from "vitest";
import {
  isAutoSummarizableAssetKind,
  isPersonalAssetPendingAutoSummary,
  matchesPersonalAssetSearch,
  personalAssetThumbnailCacheKey,
  personalAssetThumbnailFileName,
} from "./personal-asset-summary.js";

describe("personal-asset-summary shared rules", () => {
  it("flags only live visual assets without summary metadata as pending auto-summary", () => {
    expect(isAutoSummarizableAssetKind("image")).toBe(true);
    expect(isAutoSummarizableAssetKind("webpage")).toBe(true);
    expect(isAutoSummarizableAssetKind("slides")).toBe(true);
    expect(isAutoSummarizableAssetKind("video")).toBe(false);
    expect(isAutoSummarizableAssetKind("text")).toBe(false);
    expect(isAutoSummarizableAssetKind("file")).toBe(false);

    expect(
      isPersonalAssetPendingAutoSummary({
        deletedAt: null,
        kind: "image",
        description: "",
        aiTags: undefined,
        taxonomy: undefined,
      }),
    ).toBe(true);

    expect(
      isPersonalAssetPendingAutoSummary({
        deletedAt: null,
        kind: "video",
        description: "",
        aiTags: undefined,
        taxonomy: undefined,
      }),
    ).toBe(false);

    expect(
      isPersonalAssetPendingAutoSummary({
        deletedAt: null,
        kind: "image",
        description: "",
        aiTags: ["极简"],
        taxonomy: undefined,
      }),
    ).toBe(false);

    expect(
      isPersonalAssetPendingAutoSummary({
        deletedAt: Date.now(),
        kind: "image",
        description: "",
        aiTags: undefined,
        taxonomy: undefined,
      }),
    ).toBe(false);
  });

  it("derives thumbnail cache keys from content version so metadata revisions do not bust thumbnails", () => {
    const firstKey = personalAssetThumbnailCacheKey({
      versions: [
        {
          id: "v_abc123",
          hash: "h1",
          filename: "a.html",
          mime: "text/html",
          size: 10,
          createdAt: 1,
        },
      ],
      revision: 1,
    });
    const afterSummaryKey = personalAssetThumbnailCacheKey({
      versions: [
        {
          id: "v_abc123",
          hash: "h1",
          filename: "a.html",
          mime: "text/html",
          size: 10,
          createdAt: 1,
        },
      ],
      revision: 4,
    });
    const afterReplaceKey = personalAssetThumbnailCacheKey({
      versions: [
        {
          id: "v_abc123",
          hash: "h1",
          filename: "a.html",
          mime: "text/html",
          size: 10,
          createdAt: 1,
        },
        {
          id: "v_def456",
          hash: "h2",
          filename: "a.html",
          mime: "text/html",
          size: 20,
          createdAt: 2,
        },
      ],
      revision: 5,
    });

    expect(firstKey).toBe("ver-v_abc123");
    expect(afterSummaryKey).toBe(firstKey);
    expect(afterReplaceKey).toBe("ver-v_def456");
    expect(personalAssetThumbnailFileName("pa_1", firstKey)).toBe("pa_1-ver-v_abc123.jpg");
    expect(personalAssetThumbnailFileName("pa_1", 2)).toBe("pa_1-r2.jpg");
  });

  it("matches style, usage, ocrText, aiTags, and extra taxonomy terms with AND semantics", () => {
    const asset = {
      name: "hero-shot.png",
      description: "哑光陶瓷杯静物",
      tags: ["品牌"],
      aiTags: ["胡桃木盖"],
      style: "自然光极简棚拍",
      usage: "电商首图参考",
      ocrText: "NORDIC ROAST",
      extraTerms: ["light", "浅色", "minimal"],
    };

    expect(matchesPersonalAssetSearch(asset, "nordic 极简")).toBe(true);
    expect(matchesPersonalAssetSearch(asset, "电商首图 浅色")).toBe(true);
    expect(matchesPersonalAssetSearch(asset, "胡桃木盖 深色")).toBe(false);
    expect(matchesPersonalAssetSearch(asset, "   ")).toBe(true);
  });
});
