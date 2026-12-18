/**
 * L2 App UI Reference Retriever (Unified Engine Powered: Cloud-First + Local Fallback).
 *
 * Enforces the 5 strict matching principles over the unified `web` App subset
 * (`platform: "mobile"` + `platform: "web", webScope: "b-end"`):
 * 1. Viewport hard-lock (`mobile` portrait-only vs `desktop` B-end only).
 * 2. Quality floor: `curated-app-5k` or `aestheticScore >= 8`.
 * 3. Single-fetch in-memory soft-fallback (preserves `viewType` longest).
 * 4. Automatic tone alignment when a bound `DESIGN.md` specifies explicit dark/light polarity.
 * 5. Semantic-first ranking + top-band diversification returning ONLY the single Top-1 crisp reference.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { CloudAestheticSearchClient } from "../inspiration/cloud-search-client.js";
import {
  applyHardReferenceBoundaries,
  applyInMemorySoftFallback,
  cleanReferenceSearchQuery,
  isCuratedAppItem,
  isPortraitOrSquareMobileItem,
  rankReferenceCandidates,
  REFERENCE_CHANNEL_PROFILES,
  searchUnifiedReferences,
} from "../inspiration/unified-reference-search.js";
import {
  asWebAssetTaxonomy,
  buildWebReferenceCraftBrief,
} from "../inspiration/web-grounding-core.js";
import { extractDesignSystemGroundHint } from "./image-hydrator.js";
import type { L1AppSearchHints, L1AppViewport } from "./l1-entry-router.js";
import { inferAppSearchHints } from "./l1-entry-router.js";

export interface ResolvedAppReference {
  readonly id: string;
  readonly title: string;
  readonly viewport: L1AppViewport;
  readonly score: number;
  readonly aestheticScore: number;
  readonly isCurated: boolean;
  readonly appStyle?: string | undefined;
  readonly viewType?: string | undefined;
  readonly tone?: "light" | "dark" | undefined;
  readonly components: readonly string[];
  readonly craftBrief: string;
  readonly localImagePath?: string | undefined;
  readonly thumbnailUrl?: string | undefined;
  readonly relaxedFilters: readonly string[];
  readonly elapsedMs: number;
  readonly source?: "cloud" | "local" | undefined;
  readonly cleanedQuery?: string | undefined;
}

export interface RetrieveTopAppReferenceInput {
  readonly prompt: string;
  readonly title?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly hints?: L1AppSearchHints | undefined;
  /** Bound DESIGN.md markdown (if present, aligns reference tone polarity to prevent clashes). */
  readonly designSystemMarkdown?: string | undefined;
  /** Optional injected items for deterministic unit tests (skips disk read). */
  readonly catalogItems?: readonly WebInspirationItem[] | undefined;
}

export interface RetrieveTopAppReferenceAsyncInput extends RetrieveTopAppReferenceInput {
  /** Optional cloud client injection for deterministic unit tests. */
  readonly cloudClient?: Pick<CloudAestheticSearchClient, "isConfigured" | "searchChannel"> | undefined;
  /** Cloud timeout guard in ms (default: 1500ms). */
  readonly timeoutMs?: number | undefined;
  /** Enable mild top-band rotation to avoid locking onto the same #1 screenshot every run. */
  readonly diversify?: boolean | undefined;
  readonly seed?: number | undefined;
  readonly bypassCache?: boolean | undefined;
}

interface CachedAppCatalog {
  readonly filePath: string;
  readonly webDir: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly desktopItems: readonly WebInspirationItem[];
  readonly mobileItems: readonly WebInspirationItem[];
}

let cachedAppCatalog: CachedAppCatalog | null = null;
const defaultCloudAppClient = new CloudAestheticSearchClient();

function resolveLocalWebInspirationFile(dataDir?: string): { filePath: string; webDir: string } | null {
  const candidates: string[] = [];
  if (dataDir) {
    candidates.push(
      path.join(dataDir, "loom-engine", "loom-inspiration", "web-inspiration", "web-inspiration.json"),
      path.join(dataDir, "loom-inspiration", "web-inspiration", "web-inspiration.json"),
    );
  }
  candidates.push(
    path.resolve(process.cwd(), "data/loom-engine/loom-inspiration/web-inspiration/web-inspiration.json"),
  );
  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      return { filePath, webDir: path.dirname(filePath) };
    }
  }
  return null;
}

function partitionAppCatalog(items: readonly WebInspirationItem[]): {
  readonly desktopItems: readonly WebInspirationItem[];
  readonly mobileItems: readonly WebInspirationItem[];
} {
  const desktopItems: WebInspirationItem[] = [];
  const mobileItems: WebInspirationItem[] = [];
  for (const item of items) {
    if (item.sourceId === "unsection") continue;
    const score = Number(item.taxonomy?.aestheticScore ?? 0);
    if (!isCuratedAppItem(item) && score < 8) continue;

    if (item.platform === "mobile") {
      if (isPortraitOrSquareMobileItem(item)) {
        mobileItems.push(item);
      }
    } else if (item.platform === "web" && item.webScope === "b-end") {
      desktopItems.push(item);
    }
  }
  return { desktopItems, mobileItems };
}

function loadAppCatalog(dataDir?: string): CachedAppCatalog | null {
  const found = resolveLocalWebInspirationFile(dataDir);
  if (!found) return null;
  try {
    const stat = statSync(found.filePath);
    if (
      cachedAppCatalog &&
      cachedAppCatalog.filePath === found.filePath &&
      cachedAppCatalog.mtimeMs === stat.mtimeMs &&
      cachedAppCatalog.size === stat.size
    ) {
      return cachedAppCatalog;
    }
    const raw = JSON.parse(readFileSync(found.filePath, "utf8")) as {
      items?: WebInspirationItem[];
    };
    const items = Array.isArray(raw.items) ? raw.items : [];
    const { desktopItems, mobileItems } = partitionAppCatalog(items);
    cachedAppCatalog = {
      filePath: found.filePath,
      webDir: found.webDir,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      desktopItems,
      mobileItems,
    };
    return cachedAppCatalog;
  } catch {
    return null;
  }
}

function resolveLocalThumbPath(
  item: WebInspirationItem,
  webDir?: string,
): string | undefined {
  if (!webDir || !item.imagePath) return undefined;
  const filename = path.basename(item.imagePath);
  const candidates = [
    path.join(webDir, "thumbs", filename),
    path.join(webDir, item.imagePath),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return undefined;
}

function inferBoundDesignSystemTone(markdown?: string): "light" | "dark" | undefined {
  if (!markdown?.trim()) return undefined;
  const ground = extractDesignSystemGroundHint(markdown);
  if (typeof ground.isDark === "boolean") return ground.isDark ? "dark" : "light";
  if (/(?:palette_polarity|tone)\s*:\s*["']?(?:dark|obsidian|night|midnight)/i.test(markdown)) {
    return "dark";
  }
  if (/(?:palette_polarity|tone)\s*:\s*["']?(?:light|warm|paper|alabaster|white)/i.test(markdown)) {
    return "light";
  }
  return undefined;
}

function formatResolvedAppReference(params: {
  readonly item: WebInspirationItem;
  readonly viewport: L1AppViewport;
  readonly score: number;
  readonly relaxedFilters: readonly string[];
  readonly elapsedMs: number;
  readonly webDir?: string | undefined;
  readonly source: "cloud" | "local";
  readonly cleanedQuery: string;
}): ResolvedAppReference {
  const { item, viewport, score, relaxedFilters, elapsedMs, webDir, source, cleanedQuery } = params;
  const tax = asWebAssetTaxonomy(item.taxonomy);
  const isCurated = isCuratedAppItem(item);
  const components = [...(tax?.components ?? [])];
  const craftBrief = buildWebReferenceCraftBrief({
    title: item.title,
    scope: item.scope,
    category: item.category,
    styles: item.styles,
    description: item.description,
    taxonomy: item.taxonomy,
  });
  const localImagePath = resolveLocalThumbPath(item, webDir);

  return {
    id: item.id,
    title: item.title,
    viewport,
    score: Math.round(score * 10) / 10,
    aestheticScore: Number(tax?.aestheticScore ?? 8),
    isCurated,
    ...(tax?.appStyle ? { appStyle: tax.appStyle } : {}),
    ...(tax?.viewType ? { viewType: tax.viewType } : {}),
    ...(item.tone === "light" || item.tone === "dark"
      ? { tone: item.tone }
      : tax?.tone === "light" || tax?.tone === "dark"
        ? { tone: tax.tone }
        : {}),
    components,
    craftBrief,
    ...(localImagePath ? { localImagePath } : {}),
    ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
    relaxedFilters,
    elapsedMs,
    source,
    cleanedQuery,
  };
}

/**
 * Sync local-only variant of the App UI reference retriever.
 * Shares the exact same query cleaning, hard boundaries, soft-fallback order,
 * and semantic-first ranking as `retrieveTopAppReferenceAsync`.
 */
export function retrieveTopAppReference(
  input: RetrieveTopAppReferenceInput,
): ResolvedAppReference | undefined {
  const startedAt = performance.now();
  const hints = input.hints ?? inferAppSearchHints(input.prompt, input.title);
  const viewport = hints.viewport;

  let pool: readonly WebInspirationItem[];
  let webDir: string | undefined;
  if (input.catalogItems) {
    pool = applyHardReferenceBoundaries(input.catalogItems, "app-ui", { viewport });
  } else {
    const loaded = loadAppCatalog(input.dataDir);
    if (!loaded) return undefined;
    webDir = loaded.webDir;
    pool = viewport === "mobile" ? loaded.mobileItems : loaded.desktopItems;
  }

  if (pool.length === 0) return undefined;

  const desiredTone = hints.tone ?? inferBoundDesignSystemTone(input.designSystemMarkdown);
  const cleanedQuery = cleanReferenceSearchQuery([input.title, input.prompt]);
  const softFilters = {
    ...(hints.viewType ? { viewType: hints.viewType } : {}),
    ...(hints.appStyle ? { appStyle: hints.appStyle } : {}),
    ...(desiredTone ? { tone: desiredTone } : {}),
    minScore: 8,
  };

  const softRes = applyInMemorySoftFallback(
    pool,
    softFilters,
    REFERENCE_CHANNEL_PROFILES["app-ui"].relaxationOrder,
    3,
  );
  const ranked = rankReferenceCandidates({
    items: softRes.items,
    cleanedQuery,
    source: "local",
    profile: "app-ui",
    softFilters,
  });

  const winner = ranked[0];
  if (!winner) return undefined;

  return formatResolvedAppReference({
    item: winner.item,
    viewport,
    score: winner.score,
    relaxedFilters: softRes.relaxedFilters,
    elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
    webDir,
    source: "local",
    cleanedQuery,
  });
}

/**
 * Cloud-first async App UI reference retriever powered by the Unified Reference Search Engine:
 * 1. Cleans query `q` and calls cloud vector search (`channel: "web"`, viewport-locked) with a strict 1.5s timeout.
 * 2. Falls back seamlessly to local `web-inspiration.json` (or injected `catalogItems`) when offline/timed out.
 * 3. Ranks semantic relevance first (bounded tie-breakers) with top-band diversification so repeated runs stay fresh.
 */
export async function retrieveTopAppReferenceAsync(
  input: RetrieveTopAppReferenceAsyncInput,
): Promise<ResolvedAppReference | undefined> {
  const startedAt = performance.now();
  const hints = input.hints ?? inferAppSearchHints(input.prompt, input.title);
  const viewport = hints.viewport;
  const desiredTone = hints.tone ?? inferBoundDesignSystemTone(input.designSystemMarkdown);
  const cloudClient = input.cloudClient ?? defaultCloudAppClient;

  let resolvedWebDir: string | undefined;
  const loadLocalPool = (): readonly WebInspirationItem[] => {
    if (input.catalogItems) return input.catalogItems;
    const loaded = loadAppCatalog(input.dataDir);
    if (!loaded) return [];
    resolvedWebDir = loaded.webDir;
    return viewport === "mobile" ? loaded.mobileItems : loaded.desktopItems;
  };

  const canUseCloud = cloudClient.isConfigured() && (!input.catalogItems || Boolean(input.cloudClient));

  const res = await searchUnifiedReferences({
    profile: "app-ui",
    rawQuery: [input.title, input.prompt],
    hardFilters: { viewport },
    softFilters: {
      ...(hints.viewType ? { viewType: hints.viewType } : {}),
      ...(hints.appStyle ? { appStyle: hints.appStyle } : {}),
      ...(desiredTone ? { tone: desiredTone } : {}),
      minScore: 8,
    },
    limit: 1,
    minDesired: 1,
    timeoutMs: input.timeoutMs,
    diversify: input.diversify ?? true,
    seed: input.seed,
    cacheNamespace: input.catalogItems || input.cloudClient ? undefined : "l2-app-ui",
    bypassCache: input.bypassCache,
    fetchCloud: canUseCloud
      ? async ({ q, timeoutMs, broad }) => {
          const response = await cloudClient.searchChannel(
            "web",
            {
              ...(q ? { q } : {}),
              platform: viewport === "mobile" ? "mobile" : "web",
              ...(viewport === "desktop" ? { webScope: "b-end" as const } : {}),
              ...(!broad ? { minScore: 8 } : {}),
              ...(!broad && hints.viewType ? { viewType: hints.viewType } : {}),
              ...(!broad && hints.appStyle ? { appStyle: hints.appStyle } : {}),
              ...(!broad && desiredTone ? { tone: desiredTone } : {}),
              limit: 24,
            },
            { timeoutMs },
          );
          return response.items ?? [];
        }
      : undefined,
    fetchLocal: () => loadLocalPool(),
  });

  const winner = res.scoredItems[0];
  if (!winner) return undefined;

  return formatResolvedAppReference({
    item: winner.item,
    viewport,
    score: winner.score,
    relaxedFilters: res.relaxedFilters,
    elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
    webDir: resolvedWebDir,
    source: res.source,
    cleanedQuery: res.cleanedQuery,
  });
}
