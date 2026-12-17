/**
 * L2 App UI Reference Retriever (Pure, Modular, Sub-25ms Warm).
 *
 * Enforces the 5 strict matching principles over the unified `web-inspiration.json` App subset
 * (`platform: "mobile"` + `platform: "web", webScope: "b-end"`):
 * 1. Viewport hard-lock (`mobile` 390×844 portrait-only vs `desktop` 1440×900 B-end only).
 * 2. Quality floor: `aestheticScore >= 8` with strong boost for `curated-app-5k` 8-9pt items.
 * 3. Graceful soft-fallback via `applyWebFineFiltersWithSoftFallback` (preserves `viewType` longest).
 * 4. Automatic tone alignment when a bound `DESIGN.md` specifies explicit dark/light polarity.
 * 5. Returns ONLY the single Top-1 crisp reference + craft brief + components list (zero visual split-brain).
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { WebInspirationItem } from "@designpod/canvas-contracts/inspiration";
import { scoreDesignCandidate, tokenizeAndExpandDesignQuery } from "../design-query-engine.js";
import {
  applyWebFineFiltersWithSoftFallback,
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

interface CachedAppCatalog {
  readonly filePath: string;
  readonly webDir: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly desktopItems: readonly WebInspirationItem[];
  readonly mobileItems: readonly WebInspirationItem[];
}

let cachedAppCatalog: CachedAppCatalog | null = null;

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

function isPortraitOrSquareMobileItem(item: WebInspirationItem): boolean {
  const w = item.imageWidth;
  const h = item.imageHeight;
  if (typeof w === "number" && typeof h === "number" && w > 0 && h > 0) {
    // Reject obvious wide desktop/video thumbnails misfiled into mobile
    return w <= h * 1.1;
  }
  return true;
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
    const isCurated = item.id.startsWith("curated-app-5k:") || item.sourceId.startsWith("curated-app-5k");
    if (!isCurated && score < 8) continue;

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

function buildAppItemSearchText(item: WebInspirationItem): string {
  const tax = item.taxonomy && item.taxonomy.kind !== "brand" ? item.taxonomy : undefined;
  return [
    item.title,
    item.description,
    item.category,
    item.industry,
    ...(item.tags ?? []),
    ...(item.styles ?? []),
    tax?.visualSummary,
    tax?.visualSummaryEn,
    ...(tax?.components ?? []),
    ...(tax?.visualKeywords ?? []),
    ...(tax?.visualKeywordsEn ?? []),
    tax?.appStyle,
    tax?.viewType,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Retrieves the single best 8-9pt App UI reference matching viewport, morphology, style,
 * bound DESIGN.md polarity, and bilingual scenario keywords.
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
    const partitioned = partitionAppCatalog(input.catalogItems);
    pool = viewport === "mobile" ? partitioned.mobileItems : partitioned.desktopItems;
  } else {
    const loaded = loadAppCatalog(input.dataDir);
    if (!loaded) return undefined;
    webDir = loaded.webDir;
    pool = viewport === "mobile" ? loaded.mobileItems : loaded.desktopItems;
  }

  if (pool.length === 0) return undefined;

  // Step 1: Align tone polarity if user bound a DESIGN.md (unless user explicitly requested opposite)
  const desiredTone = hints.tone ?? inferBoundDesignSystemTone(input.designSystemMarkdown);

  // Step 2: Apply fine taxonomy filters (viewType preserved longest via soft fallback)
  const filtered = applyWebFineFiltersWithSoftFallback(
    pool,
    {
      ...(hints.viewType ? { viewType: hints.viewType } : {}),
      ...(hints.appStyle ? { appStyle: hints.appStyle } : {}),
      minScore: 8,
    },
    { minDesired: 3 },
  );
  const candidates = filtered.items.length > 0 ? filtered.items : pool;

  // Step 3: Score every candidate deterministically (curated quality + bilingual relevance + tone alignment)
  const queryText = `${input.title ?? ""} ${input.prompt}`.trim();
  const expanded = tokenizeAndExpandDesignQuery(queryText);

  let bestItem: WebInspirationItem | undefined;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const item of candidates) {
    const tax = item.taxonomy && item.taxonomy.kind !== "brand" ? item.taxonomy : undefined;
    const isCurated =
      item.id.startsWith("curated-app-5k:") || item.sourceId.startsWith("curated-app-5k");
    const aestheticScore = Number(tax?.aestheticScore ?? 8);

    const lexical = queryText
      ? scoreDesignCandidate(expanded, [
          { text: item.title, weight: 3 },
          { text: [...(item.tags ?? []), ...(tax?.components ?? [])].join(" "), weight: 2.5 },
          { text: `${item.category ?? ""} ${(item.styles ?? []).join(" ")} ${item.industry ?? ""}`, weight: 2 },
          { text: buildAppItemSearchText(item), weight: 1.5 },
        ]).score
      : 0;

    let total = lexical;
    if (isCurated) total += 35;
    if (aestheticScore >= 9) total += 12;
    if (hints.viewType && tax?.viewType === hints.viewType) total += 28;
    if (hints.appStyle && tax?.appStyle === hints.appStyle) total += 18;
    if (desiredTone) {
      const itemTone = item.tone ?? tax?.tone;
      if (itemTone === desiredTone) total += 14;
      else if (itemTone && itemTone !== desiredTone) total -= 10;
    }

    if (total > bestScore) {
      bestScore = total;
      bestItem = item;
    }
  }

  if (!bestItem) return undefined;

  const tax = bestItem.taxonomy && bestItem.taxonomy.kind !== "brand" ? bestItem.taxonomy : undefined;
  const isCurated =
    bestItem.id.startsWith("curated-app-5k:") || bestItem.sourceId.startsWith("curated-app-5k");
  const components = [...(tax?.components ?? [])];
  const craftBrief = buildWebReferenceCraftBrief({
    title: bestItem.title,
    scope: bestItem.scope,
    category: bestItem.category,
    styles: bestItem.styles,
    description: bestItem.description,
    taxonomy: bestItem.taxonomy,
  });
  const localImagePath = resolveLocalThumbPath(bestItem, webDir);

  return {
    id: bestItem.id,
    title: bestItem.title,
    viewport,
    score: Math.round(bestScore * 10) / 10,
    aestheticScore: Number(tax?.aestheticScore ?? 8),
    isCurated,
    ...(tax?.appStyle ? { appStyle: tax.appStyle } : {}),
    ...(tax?.viewType ? { viewType: tax.viewType } : {}),
    ...(bestItem.tone === "light" || bestItem.tone === "dark"
      ? { tone: bestItem.tone }
      : tax?.tone === "light" || tax?.tone === "dark"
        ? { tone: tax.tone }
        : {}),
    components,
    craftBrief,
    ...(localImagePath ? { localImagePath } : {}),
    ...(bestItem.thumbnailUrl ? { thumbnailUrl: bestItem.thumbnailUrl } : {}),
    relaxedFilters: filtered.relaxedFilters,
    elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}
