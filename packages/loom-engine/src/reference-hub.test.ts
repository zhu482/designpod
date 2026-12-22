import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoomPersonalAssetStore } from "./personal-assets-store.js";
import {
  classifyPersonalAssetUsageRole,
  parseReferenceStrategy,
  planLayeredReferenceCounts,
  recallPersonalStyleReferences,
} from "./reference-hub.js";

const tempDirs: string[] = [];

function makeTempStore(): LoomPersonalAssetStore {
  const dir = mkdtempSync(join(tmpdir(), "loom-ref-hub-"));
  tempDirs.push(dir);
  return new LoomPersonalAssetStore(dir);
}

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("reference-hub unified reference orchestration", () => {
  it("parses reference strategies safely and computes exact layered quotas", () => {
    expect(parseReferenceStrategy("auto")).toBe("auto");
    expect(parseReferenceStrategy("library_first")).toBe("library_first");
    expect(parseReferenceStrategy("LIBRARY_ONLY")).toBe("library_only");
    expect(parseReferenceStrategy("inspiration_only")).toBe("inspiration_only");
    expect(parseReferenceStrategy("off")).toBe("off");
    expect(parseReferenceStrategy("invalid")).toBe("auto");
    expect(parseReferenceStrategy(undefined, "library_only")).toBe("library_only");

    expect(planLayeredReferenceCounts("auto", 3, 0)).toEqual({
      allowPersonal: true,
      allowPublic: true,
      personalCap: 1,
      publicNeeded: 3,
    });
    expect(planLayeredReferenceCounts("auto", 3, 3)).toEqual({
      allowPersonal: true,
      allowPublic: true,
      personalCap: 1,
      publicNeeded: 2,
    });
    expect(planLayeredReferenceCounts("auto", 6, 6)).toEqual({
      allowPersonal: true,
      allowPublic: true,
      personalCap: 3,
      publicNeeded: 3,
    });

    expect(planLayeredReferenceCounts("library_first", 3, 0)).toEqual({
      allowPersonal: true,
      allowPublic: true,
      personalCap: 3,
      publicNeeded: 3,
    });
    expect(planLayeredReferenceCounts("library_first", 3, 1)).toEqual({
      allowPersonal: true,
      allowPublic: true,
      personalCap: 3,
      publicNeeded: 2,
    });
    expect(planLayeredReferenceCounts("library_first", 3, 3)).toEqual({
      allowPersonal: true,
      allowPublic: true,
      personalCap: 3,
      publicNeeded: 0,
    });
    expect(planLayeredReferenceCounts("library_only", 3, 0)).toEqual({
      allowPersonal: true,
      allowPublic: false,
      personalCap: 3,
      publicNeeded: 0,
    });
    expect(planLayeredReferenceCounts("inspiration_only", 3, 2)).toEqual({
      allowPersonal: false,
      allowPublic: true,
      personalCap: 0,
      publicNeeded: 3,
    });
    expect(planLayeredReferenceCounts("off", 3, 0)).toEqual({
      allowPersonal: false,
      allowPublic: false,
      personalCap: 0,
      publicNeeded: 0,
    });
  });

  it("recalls modality-matched personal style references, excludes logos/docs, and honors strategies & semantic scorer", async () => {
    const store = makeTempStore();
    try {
      const mooncakeRef = store.create(
        {
          name: "中秋月饼红金海报参考",
          kind: "image",
          tags: ["月饼", "中秋", "海报", "新中式"],
          usage: "海报风格标杆参考",
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            orientation: "portrait",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "mooncake-ref.png", mime: "image/png" },
      );

      const brandLogo = store.create(
        {
          name: "月饼品牌 Logo",
          kind: "image",
          tags: ["月饼", "中秋", "logo"],
          usage: "品牌标志",
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "brand-logo",
            slotFit: "nav-logo",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "brand-logo.png", mime: "image/png" },
      );

      const slideRef = store.create(
        {
          name: "Q4 复盘 PPT 科技暗黑样页参考",
          kind: "image",
          tags: ["PPT", "演示", "Q4", "暗黑"],
          usage: "演示文稿封面样页参考",
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            orientation: "landscape",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "q4-slide-ref.png", mime: "image/png" },
      );

      const chartRef = store.create(
        {
          name: "营收趋势折线图表可视化参考",
          kind: "image",
          tags: ["图表", "可视化", "营收", "趋势"],
          usage: "PPT 数据图表参考",
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "revenue-chart-ref.png", mime: "image/png" },
      );

      const webRef = store.create(
        {
          name: "极简 SaaS 官网落地页视觉参考",
          kind: "image",
          tags: ["SaaS", "官网", "落地页", "网页", "Q4"],
          usage: "网页风格参考",
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            orientation: "landscape",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "saas-web-ref.png", mime: "image/png" },
      );

      expect(classifyPersonalAssetUsageRole(mooncakeRef)).toBe("style-reference");
      expect(classifyPersonalAssetUsageRole(brandLogo)).toBe("subject-embed");

      // Poster query recalls mooncake poster reference and strictly excludes brand-logo.
      const posterHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "生成一个 月饼的海报",
        aspectRatio: "2:3",
        maxRefs: 3,
        strategy: "library_first",
      });
      expect(posterHits.map((h) => h.assetId)).toEqual([mooncakeRef.id]);
      expect(posterHits[0]?.origin).toBe("personal-library");
      expect(posterHits[0]?.readBytes()?.byteLength).toBe(TINY_PNG.byteLength);

      // Unrelated query does not force unrelated personal assets under library_first.
      const unrelatedHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "生成一个 滑雪极限运动海报",
        aspectRatio: "2:3",
        maxRefs: 3,
        strategy: "library_first",
      });
      expect(unrelatedHits).toEqual([]);

      // Slide & dataviz modalities recall their own matching benchmarks.
      const slideHits = await recallPersonalStyleReferences({
        store,
        modality: "slides",
        query: "做一份 Q4 复盘暗黑科技营收趋势 PPT",
        maxRefs: 3,
        strategy: "library_first",
      });
      // Must NOT pull chartRef (dataviz) or webRef (webpage) into slides anchors even when keywords overlap.
      expect(slideHits.map((h) => h.assetId)).toEqual([slideRef.id]);

      const webHits = await recallPersonalStyleReferences({
        store,
        modality: "webpage",
        query: "做一个 Q4 SaaS 官网落地页",
        maxRefs: 3,
        strategy: "library_first",
      });
      expect(webHits.map((h) => h.assetId)).toEqual([webRef.id]);

      const chartHits = await recallPersonalStyleReferences({
        store,
        modality: "dataviz",
        query: "营收趋势折线图分析",
        maxRefs: 2,
        strategy: "library_first",
      });
      expect(chartHits.map((h) => h.assetId)).toEqual([chartRef.id]);

      // inspiration_only and off never touch personal library.
      expect(
        await recallPersonalStyleReferences({
          store,
          modality: "poster",
          query: "生成一个 月饼的海报",
          strategy: "inspiration_only",
        }),
      ).toEqual([]);
      expect(
        await recallPersonalStyleReferences({
          store,
          modality: "poster",
          query: "生成一个 月饼的海报",
          strategy: "off",
        }),
      ).toEqual([]);

      // Pluggable semantic scorer hook promotes a matching asset cleanly.
      const semanticHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "极简东方礼盒",
        strategy: "library_first",
        semanticScorer: () => new Map([[mooncakeRef.id, 18]]),
      });
      expect(semanticHits[0]?.assetId).toBe(mooncakeRef.id);
    } finally {
      store.close();
    }
  });

  it("recalls freshly uploaded untagged images under library_first / library_only without leaking into auto", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-ref-hub-untagged-"));
    tempDirs.push(dir);
    const store = new LoomPersonalAssetStore(dir);
    try {
      const landscapeShot = store.create(
        {
          name: "IMG_2026_1221.png",
          kind: "image",
          tags: [],
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "scene-atmosphere",
            slotFit: "not-for-embed",
            cleanliness: "clean-no-text",
            orientation: "landscape",
          },
        },
        { bytes: TINY_PNG, filename: "IMG_2026_1221.png", mime: "image/png" },
      );
      const portraitShot = store.create(
        {
          name: "IMG_2026_1222.png",
          kind: "image",
          tags: [],
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "scene-atmosphere",
            slotFit: "not-for-embed",
            cleanliness: "clean-no-text",
            orientation: "portrait",
          },
        },
        { bytes: TINY_PNG, filename: "IMG_2026_1222.png", mime: "image/png" },
      );

      // `auto` never pulls untagged random uploads.
      const autoHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "双11大促横幅海报",
        aspectRatio: "16:9",
        maxRefs: 2,
        strategy: "auto",
      });
      expect(autoHits).toEqual([]);

      // `library_first` / `library_only` safely surfaces untagged uploads, preferring matching orientation.
      const libFirstHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "双11大促横幅海报",
        aspectRatio: "16:9",
        maxRefs: 2,
        strategy: "library_first",
      });
      expect(libFirstHits.map((h) => h.assetId)).toEqual([landscapeShot.id, portraitShot.id]);
      expect(libFirstHits[0]?.matchedBy).toEqual(["untagged-recent-fallback"]);

      const libOnlyHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "竖版海报",
        aspectRatio: "3:4",
        maxRefs: 1,
        strategy: "library_only",
      });
      expect(libOnlyHits.map((h) => h.assetId)).toEqual([portraitShot.id]);
    } finally {
      store.close();
    }
  });
});
