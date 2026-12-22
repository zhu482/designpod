import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomStoredFileRow } from "@designpod/canvas-contracts/library";
import { buildLibraryKnowledgeGraph } from "@designpod/canvas-contracts/library";
import { afterEach, describe, expect, it } from "vitest";
import { isPersonalAssetAutoEmbeddable } from "./inspiration/web-grounding-core.js";
import { searchPersonalAssetsWithGraph } from "./personal-asset-recall.js";
import { LoomPersonalAssetStore } from "./personal-assets-store.js";
import { classifyPersonalAssetUsageRole, recallPersonalStyleReferences } from "./reference-hub.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function createTempStore() {
  const dir = mkdtempSync(join(tmpdir(), "loom-personal-closure-"));
  tempDirs.push(dir);
  return { dir, store: new LoomPersonalAssetStore(dir) };
}

describe("personal asset library closed-loop recall & knowledge graph (8-scenario stress suite)", () => {
  it("1 & 2: distinguishes saved style benchmarks from real embeddable brand/product assets without contradiction", async () => {
    const { store } = createTempStore();
    try {
      const savedCanvasPoster = store.create(
        {
          name: "红金节日美妆主视觉",
          kind: "image",
          tags: ["双11", "美妆", "大促"],
          source: { origin: "canvas-output", projectId: "agent-1", filename: "outputs/poster.png" },
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "scene-atmosphere",
            slotFit: "hero-visual",
            cleanliness: "minimal-brand-text",
            tone: "light",
            density: "compact",
            orientation: "portrait",
          },
        },
        { bytes: TINY_PNG, filename: "poster.png", mime: "image/png" },
      );

      const brandLogo = store.create(
        {
          name: "Acme Brand Logo",
          kind: "image",
          tags: ["双11", "美妆", "Logo"],
          source: { origin: "upload", filename: "logo.png" },
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "brand-logo",
            slotFit: "nav-logo",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "logo.png", mime: "image/png" },
      );

      const realProduct = store.create(
        {
          name: "白底精华液实拍产品图",
          kind: "image",
          tags: ["双11", "美妆", "精华液"],
          source: { origin: "upload", filename: "serum-product.png" },
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "real-product",
            slotFit: "feature-card",
            cleanliness: "clean-no-text",
          },
        },
        { bytes: TINY_PNG, filename: "serum-product.png", mime: "image/png" },
      );

      // Saved canvas poster is style-reference, NEVER auto-embedded as a real product photo.
      expect(classifyPersonalAssetUsageRole(savedCanvasPoster)).toBe("style-reference");
      expect(isPersonalAssetAutoEmbeddable(savedCanvasPoster)).toBe(false);

      // Uploaded logo & real product photo ARE auto-embeddable, NEVER leaked into poster style refs.
      expect(isPersonalAssetAutoEmbeddable(brandLogo)).toBe(true);
      expect(isPersonalAssetAutoEmbeddable(realProduct)).toBe(true);

      const styleHits = await recallPersonalStyleReferences({
        store,
        modality: "poster",
        query: "做一张双11美妆大促主视觉海报",
        aspectRatio: "3:4",
        maxRefs: 3,
        strategy: "auto",
      });
      expect(styleHits.map((h) => h.assetId)).toEqual([savedCanvasPoster.id]);
    } finally {
      store.close();
    }
  });

  it("3: persists manual graph links in SQLite and recalls unlabelled linked neighbors via true 1-hop diffusion", async () => {
    const { dir, store } = createTempStore();
    try {
      const seedAsset = store.create(
        {
          name: "星芒咖啡品牌视觉规范参考",
          kind: "image",
          tags: ["星芒咖啡", "品牌规范", "主视觉"],
          source: { origin: "inspiration" },
        },
        { bytes: TINY_PNG, filename: "brand-ref.png", mime: "image/png" },
      );
      const linkedFinal = store.create(
        {
          name: "final-v2.png",
          kind: "image",
          tags: [],
          source: { origin: "canvas-output" },
        },
        { bytes: TINY_PNG, filename: "final-v2.png", mime: "image/png" },
      );

      const link = store.upsertGraphLink({
        sourceAssetId: seedAsset.id,
        targetAssetId: linkedFinal.id,
        kind: "manual",
        label: "同系列终稿",
      });
      expect(link.kind).toBe("manual");

      // Re-open store to verify real SQLite persistence (not browser localStorage).
      store.close();
      const reopened = new LoomPersonalAssetStore(dir);
      try {
        expect(reopened.listGraphLinks("manual")).toHaveLength(1);
        const recall = await searchPersonalAssetsWithGraph(
          reopened.list(),
          { query: "星芒咖啡", limit: 5, includeLineage: true },
          { graphLinks: reopened.listGraphLinks() },
        );
        expect(recall.hits.map((h) => h.assetId)).toEqual([seedAsset.id, linkedFinal.id]);
        expect(recall.hits[1]?.matchedBy).toContain("graph-1hop");
        expect(recall.hits[1]?.matchedBy).toContain("manual-link");

        // Also works inside automatic reference-hub recall!
        const refHits = await recallPersonalStyleReferences({
          store: reopened,
          modality: "poster",
          query: "帮我做一张星芒咖啡海报",
          maxRefs: 3,
          strategy: "library_first",
        });
        expect(refHits.map((h) => h.assetId)).toEqual([seedAsset.id, linkedFinal.id]);
      } finally {
        reopened.close();
      }
    } catch (err) {
      store.close();
      throw err;
    }
  });

  it("4, 5 & 6: applies bilingual synonym bridge, tone/density polarity scoring, and adoption use-count boost", async () => {
    const { store } = createTempStore();
    try {
      const englishPromoDarkRich = store.create(
        {
          name: "Holiday Promo Campaign Key Visual",
          kind: "image",
          tags: ["promo", "ecommerce", "skincare"],
          source: { origin: "inspiration" },
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            cleanliness: "minimal-brand-text",
            tone: "dark",
            density: "compact",
            colorHue: "red",
          },
        },
        { bytes: TINY_PNG, filename: "en-promo-dark.png", mime: "image/png" },
      );

      const englishPromoLightMinimal = store.create(
        {
          name: "Minimal Skincare Sale Editorial",
          kind: "image",
          tags: ["sale", "ecommerce", "skincare"],
          source: { origin: "inspiration" },
          taxonomy: {
            taxonomyVersion: 1,
            kind: "personal",
            assetRole: "style-reference-only",
            slotFit: "not-for-embed",
            cleanliness: "minimal-brand-text",
            tone: "light",
            density: "airy",
          },
        },
        { bytes: TINY_PNG, filename: "en-promo-light.png", mime: "image/png" },
      );

      // Bilingual Chinese query hits English-tagged assets and honors dark+rich polarity.
      const darkPromoRes = await searchPersonalAssetsWithGraph(store.list(), {
        query: "暗黑高密度双11美妆大促",
        limit: 5,
      });
      expect(darkPromoRes.hits[0]?.assetId).toBe(englishPromoDarkRich.id);
      expect(darkPromoRes.hits[0]?.matchedBy).toContain("bilingual-synonym");

      // Opposite query flips cleanly to light+minimal.
      const minimalPromoRes = await searchPersonalAssetsWithGraph(store.list(), {
        query: "极简浅色留白双11护肤大促",
        limit: 5,
      });
      expect(minimalPromoRes.hits[0]?.assetId).toBe(englishPromoLightMinimal.id);

      // Adoption useCount boost breaks ties in favor of frequently reused asset.
      const useCounts = new Map([
        [englishPromoLightMinimal.id, { count: 6, lastUsedAt: Date.now() }],
      ]);
      const tiedRes = await searchPersonalAssetsWithGraph(
        store.list(),
        { query: "ecommerce skincare", limit: 5 },
        { useCounts },
      );
      expect(tiedRes.hits[0]?.assetId).toBe(englishPromoLightMinimal.id);
      expect(tiedRes.hits[0]?.matchedBy).toContain("reused");
    } finally {
      store.close();
    }
  });

  it("7: 200-asset graph & recall stress test prevents generic style hairballs and stays under 25ms", async () => {
    const { store } = createTempStore();
    try {
      const files: LoomStoredFileRow[] = [];
      const personalByRowId = new Map<string, ReturnType<typeof store.create>>();

      for (let i = 0; i < 200; i += 1) {
        const isSpecial = i < 3;
        const asset = store.create(
          {
            name: isSpecial ? `星芒手冲壶系列_${i + 1}` : `常规商业视觉_${i + 1}`,
            kind: "image",
            // 197 assets share generic tags ["极简", "商业", "红色"] -> must NOT turn into a hairball!
            tags: isSpecial ? ["星芒手冲壶", "新品首发", "极简"] : ["极简", "商业", "红色"],
            style: "极简主义",
            source: { origin: "inspiration" },
            taxonomy: {
              taxonomyVersion: 1,
              kind: "personal",
              assetRole: "style-reference-only",
              slotFit: "not-for-embed",
              cleanliness: "clean-no-text",
              ...(isSpecial ? { subjectEntity: "磨砂黑手冲壶" } : {}),
            },
          },
          { bytes: TINY_PNG, filename: `asset_${i}.png`, mime: "image/png" },
        );
        files.push({
          id: asset.id,
          name: asset.name,
          mimeType: "image/png",
          size: TINY_PNG.byteLength,
          createdAt: new Date(asset.createdAt).toISOString(),
          source: "personal",
          agentId: null,
          conversation: null,
          messageId: null,
          url: `/api/loom/personal-assets/${asset.id}/content`,
          folderId: null,
          isPreviewable: true,
          previewUrl: `/api/loom/personal-assets/${asset.id}/content`,
        } as unknown as LoomStoredFileRow);
        personalByRowId.set(asset.id, asset);
      }

      const graph = buildLibraryKnowledgeGraph({
        files,
        personalByRowId,
        agents: [],
        folders: [],
        folderOfFile: () => undefined,
        manualLinks: [],
        showConcepts: true,
        showLineage: true,
        showAgents: false,
        showFolders: false,
        isZh: true,
      });

      // Subject entity hub is created from taxonomy.subjectEntity!
      const subjectHub = graph.nodes.find(
        (n) => n.kind === "concept" && n.label === "磨砂黑手冲壶",
      );
      expect(subjectHub).toBeDefined();
      expect(subjectHub?.degree).toBe(3);

      // Cooccur edges stay strictly scoped to the 3 specific-entity assets (NOT 197 generic hairballs!).
      const cooccurEdges = graph.edges.filter((e) => e.kind === "cooccur");
      expect(cooccurEdges.length).toBeLessThanOrEqual(4);

      const allAssets = store.list();
      const t0 = performance.now();
      const recall = await searchPersonalAssetsWithGraph(allAssets, {
        query: "星芒手冲壶新品首发",
        limit: 5,
      });
      const elapsedMs = performance.now() - t0;

      expect(recall.hits).toHaveLength(3);
      expect(elapsedMs).toBeLessThan(25);
    } finally {
      store.close();
    }
  });

  it("8: returns empty hits for emoji or punctuation-only queries instead of falling back to browse mode", async () => {
    const { store } = createTempStore();
    try {
      store.create(
        {
          name: "极光咖啡主视觉",
          kind: "image",
          tags: ["极光咖啡", "海报"],
          source: { origin: "upload" },
        },
        { bytes: TINY_PNG, filename: "coffee.png", mime: "image/png" },
      );

      const assets = store.list();
      const emojiRes = await searchPersonalAssetsWithGraph(assets, {
        query: "🔥🚀✨",
        limit: 5,
      });
      const punctRes = await searchPersonalAssetsWithGraph(assets, {
        query: "???...",
        limit: 5,
      });
      const blankRes = await searchPersonalAssetsWithGraph(assets, {
        query: "   ",
        limit: 5,
      });

      expect(emojiRes.hits).toHaveLength(0);
      expect(punctRes.hits).toHaveLength(0);
      expect(blankRes.hits).toHaveLength(1);
    } finally {
      store.close();
    }
  });
});
