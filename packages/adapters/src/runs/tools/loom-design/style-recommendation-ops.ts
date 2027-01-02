import type {
  LoomDesignSystemStore,
  LoomInspirationService,
  LoomPersonalAssetStore,
} from "@designpod/studio-engine";
import { isLoomVisualGalleryEnabled } from "@designpod/studio-engine";
import { cleanReferenceSearchQuery } from "@designpod/studio-engine/inspiration/unified-reference-search";
import { recallPersonalStyleReferences } from "@designpod/studio-engine/reference-hub";
import type { MultiToolImageInput } from "../../../media/tool-result-image.js";
import type { RunContext } from "../../assembly/run-context.js";
import { selectDesignSystemByVibe } from "../loom-pipeline/design-system-vibe-selector.js";
import { queryScopedDesignSystems } from "./design-system-ops.js";
import {
  loadDesignSystemCoverBytes,
  loadInspirationItemImageBytes,
} from "./visual-tool-results.js";

export type StyleRecommendationChannel = "slides" | "webpage" | "app" | "visual" | "dataviz";

export interface StyleRecommendationBinding {
  readonly tool: "loom_slides" | "loom_webpage" | "loom_media";
  readonly param: "design_system_id" | "reference_images";
  readonly value: string | readonly string[];
}

export interface StyleRecommendationCandidate {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly imageUrl: string;
  readonly source: "personal-library" | "official-design-systems" | "official-inspiration";
  readonly tone?: "light" | "dark" | undefined;
  readonly itemRef?: string | undefined;
  readonly designSystemId?: string | undefined;
  readonly binding: StyleRecommendationBinding;
}

export interface StyleRecommendationAskOption {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly imageUrl: string;
}

export interface RecommendStylesResult {
  readonly channel: StyleRecommendationChannel;
  readonly candidates: readonly StyleRecommendationCandidate[];
  readonly askUserOptions: readonly StyleRecommendationAskOption[];
  readonly previewImages: readonly MultiToolImageInput[];
  readonly usageInstruction: string;
}

export function normalizeStyleRecommendationChannel(
  rawChannel?: string,
  query?: string,
): StyleRecommendationChannel {
  const clean = (rawChannel ?? "").trim().toLowerCase();
  if (clean === "slides" || clean === "ppt" || clean === "presentation" || clean === "deck") {
    return "slides";
  }
  if (clean === "app" || clean === "saas" || clean === "ui" || clean === "b-end") {
    return "app";
  }
  if (clean === "visual" || clean === "poster" || clean === "image" || clean === "gallery") {
    return "visual";
  }
  if (clean === "dataviz" || clean === "chart" || clean === "infographic") {
    return "dataviz";
  }
  if (clean === "webpage" || clean === "web" || clean === "site" || clean === "landing") {
    return "webpage";
  }
  const q = (query ?? "").toLowerCase();
  if (/(?:ppt|slides?|deck|keynote|演示|幻灯片|路演|汇报)/.test(q)) return "slides";
  if (/(?:海报|poster|主视觉|插画|摄影|banner|封面图)/.test(q)) return "visual";
  if (/(?:图表|数据可视化|dataviz|chart|仪表盘图表)/.test(q)) return "dataviz";
  if (/(?:后台|控制台|dashboard|saas|管理端|app\s*ui|移动端界面)/.test(q)) return "app";
  return "webpage";
}

function compactText(raw: string | undefined, maxChars: number): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

interface RankedCandidateEntry {
  readonly candidate: StyleRecommendationCandidate;
  readonly diversityKey: string;
  readonly toneKey: string;
  readonly loadBytes?: (() => Promise<Uint8Array | null | undefined>) | undefined;
}

/**
 * Picks up to `limit` real-library candidates that maximize visual diversity across
 * tone (light/dark) and aesthetic category while preserving personal-library priority.
 */
export function pickDiverseStyleCandidates(
  pool: readonly RankedCandidateEntry[],
  limit: number,
): RankedCandidateEntry[] {
  const valid = pool.filter((entry) => Boolean(entry.candidate.imageUrl.trim()));
  const deduped: RankedCandidateEntry[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  for (const entry of valid) {
    if (seenIds.has(entry.candidate.id) || seenUrls.has(entry.candidate.imageUrl)) continue;
    seenIds.add(entry.candidate.id);
    seenUrls.add(entry.candidate.imageUrl);
    deduped.push(entry);
  }

  const picked: RankedCandidateEntry[] = [];
  const usedIds = new Set<string>();
  const usedKeys = new Set<string>();
  const usedTones = new Set<string>();

  const take = (entry: RankedCandidateEntry) => {
    picked.push(entry);
    usedIds.add(entry.candidate.id);
    if (entry.diversityKey) usedKeys.add(entry.diversityKey);
    if (entry.toneKey) usedTones.add(entry.toneKey);
  };

  // Pass 1: honor highest-priority personal library match first (at most 1 slot so user still sees variety)
  const personalFirst = deduped.find((e) => e.candidate.source === "personal-library");
  if (personalFirst && picked.length < limit) {
    take(personalFirst);
  }

  // Pass 2: pick distinct tone + distinct aesthetic/category
  for (const entry of deduped) {
    if (picked.length >= limit) break;
    if (usedIds.has(entry.candidate.id)) continue;
    const toneFresh = !entry.toneKey || !usedTones.has(entry.toneKey);
    const keyFresh = !entry.diversityKey || !usedKeys.has(entry.diversityKey);
    if (toneFresh && keyFresh) take(entry);
  }

  // Pass 3: pick distinct aesthetic/category regardless of tone
  for (const entry of deduped) {
    if (picked.length >= limit) break;
    if (usedIds.has(entry.candidate.id)) continue;
    const keyFresh = !entry.diversityKey || !usedKeys.has(entry.diversityKey);
    if (keyFresh) take(entry);
  }

  // Pass 4: backfill remaining slots from ranked order
  for (const entry of deduped) {
    if (picked.length >= limit) break;
    if (usedIds.has(entry.candidate.id)) continue;
    take(entry);
  }

  return picked;
}

function personalAssetImageUrl(assetId: string): string {
  return `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`;
}

async function buildWebpageCandidates(input: {
  readonly ctx: RunContext;
  readonly dsStore: LoomDesignSystemStore;
  readonly query: string;
}): Promise<RankedCandidateEntry[]> {
  // Prefer 3-lane Vibe-First diverse full-depth recall so style pickers surface genuinely
  // contrasting directions (dark flagship vs editorial serif vs gallery showcase, max-1 Swiss).
  try {
    const listed = await input.dsStore.listWithMirror();
    let candidatePool = listed.assets;
    if (input.query.trim()) {
      try {
        const marketRes = await input.dsStore.searchMarket({
          q: input.query.slice(0, 120),
          granularity: "site",
          limit: 24,
          includeCounts: false,
        });
        if (marketRes.items.length > 0) {
          const seen = new Set(listed.assets.map((item) => item.id));
          candidatePool = [
            ...listed.assets,
            ...marketRes.items.filter((item) => !seen.has(item.id)),
          ];
        }
      } catch {
        // Fall back cleanly to local catalog when cloud search is offline
      }
    }

    if (candidatePool.length > 0) {
      const vibeRes = await selectDesignSystemByVibe({
        prompt: input.query.trim() || "现代高定品牌官网设计",
        allAssets: candidatePool,
        scope: "all",
        granularity: "site",
        resolveCoverFilePath: (url) => input.dsStore.resolveLocalMediaPath(url),
        runtime: input.ctx.deps?.runtime,
        runModel: input.ctx.runModel,
        botId: input.ctx.bot?.id,
        spaceId: input.ctx.run?.spaceId,
        userId: input.ctx.context?.userId ?? input.ctx.run?.userId,
        traceId: input.ctx.context?.traceId,
        skipVisualJudge: true,
        limit: 6,
      });

      const entries: RankedCandidateEntry[] = [];
      for (const cand of vibeRes.candidates) {
        const asset = cand.item;
        if (!asset.coverImageUrl) continue;
        const tone =
          asset.taxonomy?.tone === "dark" || asset.previewTheme?.isDark
            ? ("dark" as const)
            : ("light" as const);
        const label = compactText(asset.name, 42) || asset.id;
        const summary =
          asset.aestheticSummary ||
          asset.description ||
          [tone === "dark" ? "Dark" : "Light", asset.displayFont, ...asset.tags.slice(0, 2)]
            .filter(Boolean)
            .join(" · ");
        const desc = compactText(cand.laneLabel ? `【${cand.laneLabel}】${summary}` : summary, 110);
        entries.push({
          candidate: {
            id: `design_system:${asset.id}`,
            label,
            description: desc || label,
            imageUrl: asset.coverImageUrl,
            source: asset.isPreset ? "official-design-systems" : "personal-library",
            tone,
            designSystemId: asset.id,
            binding: {
              tool: "loom_webpage",
              param: "design_system_id",
              value: asset.id,
            },
          },
          diversityKey: `${tone}:${cand.laneLabel}:${asset.taxonomy?.layout || asset.tags[0] || asset.id}`,
          toneKey: tone,
          loadBytes: () => loadDesignSystemCoverBytes(input.dsStore, asset.coverImageUrl),
        });
      }
      if (entries.length >= 2) {
        return entries;
      }
    }
  } catch {
    // Fall back cleanly to scoped catalog query below
  }

  const res = await queryScopedDesignSystems({
    ctx: input.ctx,
    store: input.dsStore,
    args: {
      ...(input.query ? { q: input.query } : {}),
      granularity: "site",
      limit: 18,
    },
    scope: "all",
    defaultLimit: 18,
  });

  return res.assets
    .filter((asset) => Boolean(asset.coverImageUrl))
    .map((asset) => {
      const tone = asset.polarity === "dark" ? ("dark" as const) : ("light" as const);
      const label = compactText(asset.name, 42) || asset.id;
      const desc = compactText(
        asset.aestheticSummary ||
          asset.description ||
          [tone === "dark" ? "Dark" : "Light", asset.displayFont, ...asset.tags.slice(0, 2)]
            .filter(Boolean)
            .join(" · "),
        110,
      );
      return {
        candidate: {
          id: `design_system:${asset.id}`,
          label,
          description: desc || label,
          imageUrl: asset.coverImageUrl!,
          source: asset.isPreset ? "official-design-systems" : "personal-library",
          tone,
          designSystemId: asset.id,
          binding: {
            tool: "loom_webpage",
            param: "design_system_id",
            value: asset.id,
          },
        },
        diversityKey: `${tone}:${asset.colorHue || asset.tags[0] || asset.id}`,
        toneKey: tone,
        loadBytes: () => loadDesignSystemCoverBytes(input.dsStore, asset.coverImageUrl),
      };
    });
}

async function buildSlidesCandidates(input: {
  readonly inspirationService: LoomInspirationService;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly query: string;
}): Promise<RankedCandidateEntry[]> {
  const entries: RankedCandidateEntry[] = [];

  if (input.personalAssetStore) {
    try {
      const personalHits = await recallPersonalStyleReferences({
        store: input.personalAssetStore,
        modality: "slides",
        query: input.query,
        maxRefs: 2,
      });
      for (const hit of personalHits) {
        const refId = hit.id;
        entries.push({
          candidate: {
            id: refId,
            label: compactText(hit.title, 42) || "Personal Slide Reference",
            description: compactText(
              [hit.style, hit.usage, "Personal Library"].filter(Boolean).join(" · "),
              110,
            ),
            imageUrl: personalAssetImageUrl(hit.assetId),
            source: "personal-library",
            itemRef: refId,
            binding: {
              tool: "loom_slides",
              param: "reference_images",
              value: [refId],
            },
          },
          diversityKey: `personal:${hit.style || hit.assetId}`,
          toneKey: "",
          loadBytes: async () => hit.readBytes(),
        });
      }
    } catch {
      // Fall back cleanly to official slides catalog
    }
  }

  const [primaryRes, lightRes, darkRes] = await Promise.all([
    input.inspirationService.searchSlidesInspirationAsync(
      { ...(input.query ? { q: input.query } : {}), limit: 10 },
      { diversify: true },
    ),
    input.inspirationService.searchSlidesInspirationAsync(
      { ...(input.query ? { q: input.query } : {}), tone: "light", limit: 6 },
      { diversify: true },
    ),
    input.inspirationService.searchSlidesInspirationAsync(
      { ...(input.query ? { q: input.query } : {}), tone: "dark", limit: 6 },
      { diversify: true },
    ),
  ]);

  const merged = [...primaryRes.items, ...lightRes.items, ...darkRes.items];
  for (const item of merged) {
    if (!item.thumbnailUrl) continue;
    const itemRef = `inspiration:slides:${item.id}`;
    const tone = item.tone === "dark" ? ("dark" as const) : ("light" as const);
    const label = compactText(item.title || item.category, 42) || item.id;
    const desc = compactText(
      [item.category, ...item.styles.slice(0, 2), ...item.tags.slice(0, 2)]
        .filter(Boolean)
        .join(" · "),
      110,
    );
    entries.push({
      candidate: {
        id: itemRef,
        label,
        description: desc || label,
        imageUrl: item.thumbnailUrl,
        source: "official-inspiration",
        tone,
        itemRef,
        binding: {
          tool: "loom_slides",
          param: "reference_images",
          value: [itemRef],
        },
      },
      diversityKey: `${tone}:${item.category || item.styles[0] || item.id}`,
      toneKey: tone,
      loadBytes: () =>
        loadInspirationItemImageBytes(input.inspirationService, {
          kind: "slides",
          id: item.id,
          thumbnailUrl: item.thumbnailUrl,
        }),
    });
  }

  return entries;
}

async function buildAppCandidates(input: {
  readonly inspirationService: LoomInspirationService;
  readonly query: string;
}): Promise<RankedCandidateEntry[]> {
  const res = await input.inspirationService.searchWebInspirationAsync(
    {
      ...(input.query ? { q: input.query } : {}),
      webScope: "b-end",
      limit: 16,
    },
    { diversify: true },
  );

  return res.items
    .filter((item) => Boolean(item.thumbnailUrl))
    .map((item) => {
      const itemRef = `inspiration:web:${item.id}`;
      const tone = item.tone === "dark" ? ("dark" as const) : ("light" as const);
      const label = compactText(item.title || item.category, 42) || item.id;
      const desc = compactText(
        [item.category, ...item.styles.slice(0, 2)].filter(Boolean).join(" · "),
        110,
      );
      return {
        candidate: {
          id: itemRef,
          label,
          description: desc || label,
          imageUrl: item.thumbnailUrl,
          source: "official-inspiration",
          tone,
          itemRef,
          binding: {
            tool: "loom_webpage",
            param: "reference_images",
            value: [itemRef],
          },
        },
        diversityKey: `${tone}:${item.category || item.styles[0] || item.id}`,
        toneKey: tone,
        loadBytes: () =>
          loadInspirationItemImageBytes(input.inspirationService, {
            kind: "web",
            id: item.id,
            thumbnailUrl: item.thumbnailUrl,
          }),
      };
    });
}

async function buildVisualCandidates(input: {
  readonly inspirationService: LoomInspirationService;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly query: string;
}): Promise<RankedCandidateEntry[]> {
  const entries: RankedCandidateEntry[] = [];

  if (input.personalAssetStore) {
    try {
      const personalHits = await recallPersonalStyleReferences({
        store: input.personalAssetStore,
        modality: "poster",
        query: input.query,
        maxRefs: 2,
      });
      for (const hit of personalHits) {
        const refId = hit.id;
        entries.push({
          candidate: {
            id: refId,
            label: compactText(hit.title, 42) || "Personal Visual Reference",
            description: compactText(
              [hit.style, hit.usage, "Personal Library"].filter(Boolean).join(" · "),
              110,
            ),
            imageUrl: personalAssetImageUrl(hit.assetId),
            source: "personal-library",
            itemRef: refId,
            binding: {
              tool: "loom_media",
              param: "reference_images",
              value: [refId],
            },
          },
          diversityKey: `personal:${hit.style || hit.assetId}`,
          toneKey: "",
          loadBytes: async () => hit.readBytes(),
        });
      }
    } catch {
      // Fall back cleanly to public gallery
    }
  }

  if (isLoomVisualGalleryEnabled()) {
    const res = await input.inspirationService.searchGallery({
      ...(input.query ? { q: input.query } : {}),
      limit: 16,
    });
    for (const item of res.items) {
      if (!item.thumbnailUrl) continue;
      const itemRef = `inspiration:gallery:${item.id}`;
      const tone =
        item.tone === "dark"
          ? ("dark" as const)
          : item.tone === "light"
            ? ("light" as const)
            : undefined;
      const label = compactText(item.title ?? item.style ?? item.domain, 42) || item.id;
      const desc = compactText(
        [item.style, item.domain, item.purpose, ...item.tags.slice(0, 2)]
          .filter(Boolean)
          .join(" · "),
        110,
      );
      entries.push({
        candidate: {
          id: itemRef,
          label,
          description: desc || label,
          imageUrl: item.thumbnailUrl,
          source: "official-inspiration",
          tone,
          itemRef,
          binding: {
            tool: "loom_media",
            param: "reference_images",
            value: [itemRef],
          },
        },
        diversityKey: `${tone ?? "any"}:${item.style || item.domain || item.id}`,
        toneKey: tone ?? "",
        loadBytes: () =>
          loadInspirationItemImageBytes(input.inspirationService, {
            kind: "gallery",
            id: item.id,
            thumbnailUrl: item.thumbnailUrl!,
          }),
      });
    }
  } else {
    const webFallback = await input.inspirationService.searchWebInspirationAsync(
      { ...(input.query ? { q: input.query } : {}), limit: 12 },
      { diversify: true },
    );
    for (const item of webFallback.items) {
      if (!item.thumbnailUrl) continue;
      const itemRef = `inspiration:web:${item.id}`;
      const tone = item.tone === "dark" ? ("dark" as const) : ("light" as const);
      entries.push({
        candidate: {
          id: itemRef,
          label: compactText(item.title || item.category, 42) || item.id,
          description: compactText(
            [item.category, ...item.styles.slice(0, 2)].filter(Boolean).join(" · "),
            110,
          ),
          imageUrl: item.thumbnailUrl,
          source: "official-inspiration",
          tone,
          itemRef,
          binding: {
            tool: "loom_media",
            param: "reference_images",
            value: [itemRef],
          },
        },
        diversityKey: `${tone}:${item.category || item.styles[0] || item.id}`,
        toneKey: tone,
        loadBytes: () =>
          loadInspirationItemImageBytes(input.inspirationService, {
            kind: "web",
            id: item.id,
            thumbnailUrl: item.thumbnailUrl,
          }),
      });
    }
  }

  return entries;
}

async function buildDatavizCandidates(input: {
  readonly inspirationService: LoomInspirationService;
  readonly query: string;
}): Promise<RankedCandidateEntry[]> {
  const res = await input.inspirationService.searchDatavizInspirationAsync(
    { ...(input.query ? { q: input.query } : {}), limit: 16 },
    { diversify: true },
  );

  return res.items
    .filter((item) => Boolean(item.thumbnailUrl))
    .map((item) => {
      const itemRef = `inspiration:dataviz:${item.id}`;
      const tone = item.tone === "dark" ? ("dark" as const) : ("light" as const);
      const label = compactText(item.title || item.category, 42) || item.id;
      const desc = compactText(
        [item.category, ...item.styles.slice(0, 2)].filter(Boolean).join(" · "),
        110,
      );
      return {
        candidate: {
          id: itemRef,
          label,
          description: desc || label,
          imageUrl: item.thumbnailUrl,
          source: "official-inspiration",
          tone,
          itemRef,
          binding: {
            tool: "loom_webpage",
            param: "reference_images",
            value: [itemRef],
          },
        },
        diversityKey: `${tone}:${item.category || item.styles[0] || item.id}`,
        toneKey: tone,
        loadBytes: () =>
          loadInspirationItemImageBytes(input.inspirationService, {
            kind: "dataviz",
            id: item.id,
            thumbnailUrl: item.thumbnailUrl,
          }),
      };
    });
}

export async function recommendStyleCandidates(input: {
  readonly ctx: RunContext;
  readonly inspirationService: LoomInspirationService;
  readonly dsStore: LoomDesignSystemStore;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly channel?: string | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
}): Promise<RecommendStylesResult> {
  const cleanedQuery = input.query ? cleanReferenceSearchQuery(input.query) : "";
  const channel = normalizeStyleRecommendationChannel(input.channel, input.query);
  const limit = Math.max(2, Math.min(4, Math.round(input.limit ?? 3)));

  let pool: RankedCandidateEntry[];
  switch (channel) {
    case "slides":
      pool = await buildSlidesCandidates({
        inspirationService: input.inspirationService,
        personalAssetStore: input.personalAssetStore,
        query: cleanedQuery,
      });
      break;
    case "app":
      pool = await buildAppCandidates({
        inspirationService: input.inspirationService,
        query: cleanedQuery,
      });
      break;
    case "visual":
      pool = await buildVisualCandidates({
        inspirationService: input.inspirationService,
        personalAssetStore: input.personalAssetStore,
        query: cleanedQuery,
      });
      break;
    case "dataviz":
      pool = await buildDatavizCandidates({
        inspirationService: input.inspirationService,
        query: cleanedQuery,
      });
      break;
    case "webpage":
      pool = await buildWebpageCandidates({
        ctx: input.ctx,
        dsStore: input.dsStore,
        query: cleanedQuery,
      });
      break;
  }

  const picked = pickDiverseStyleCandidates(pool, limit);
  const candidates = picked.map((entry) => entry.candidate);
  const askUserOptions: StyleRecommendationAskOption[] = candidates.map((c) => ({
    id: c.id,
    label: c.label,
    description: c.description,
    imageUrl: c.imageUrl,
  }));

  const previewImages: MultiToolImageInput[] = [];
  if (input.ctx.computer?.modelSeesImages) {
    const loaded = await Promise.all(
      picked.slice(0, 3).map(async (entry) => {
        if (!entry.loadBytes) return { entry, bytes: null as Uint8Array | null };
        try {
          return { entry, bytes: (await entry.loadBytes()) ?? null };
        } catch {
          return { entry, bytes: null as Uint8Array | null };
        }
      }),
    );
    for (const item of loaded) {
      if (!item.bytes) continue;
      previewImages.push({
        label: `${item.entry.candidate.label} (${item.entry.candidate.id})`,
        bytes: item.bytes,
      });
    }
  }

  const usageInstruction =
    "Pass `askUserOptions` (preserving each option's real `imageUrl` and `id`) directly into `ask_user.options` — never replace real reference images with ad-hoc `colors` swatches. You may append one plain-text skip option (e.g. direct auto-generate). Once the user chooses an option, pass its exact `binding` (`design_system_id` or `reference_images`) straight to the generation tool so output matches what the user picked. For loom_media, pair each picked style with reference_roles entry style. When adding product photos, mark them product in the same order as reference_images.";

  return {
    channel,
    candidates,
    askUserOptions,
    previewImages,
    usageInstruction,
  };
}
