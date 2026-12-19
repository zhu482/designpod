import type { LoomPersonalAsset, LoomPersonalAssetKind } from "../ipc.js";

/**
 * Deliverable kinds eligible for automatic background visual summary and batch indexing.
 * Single source of truth shared by engine, API routes, and web UI so counts and queues never drift.
 */
export const AUTO_SUMMARIZABLE_ASSET_KINDS = new Set<LoomPersonalAssetKind>([
  "image",
  "webpage",
  "slides",
]);

export function isAutoSummarizableAssetKind(kind: LoomPersonalAssetKind): boolean {
  return AUTO_SUMMARIZABLE_ASSET_KINDS.has(kind);
}

/** Whether an asset already holds AI-extracted or authored summary metadata. */
export function hasPersonalAssetSummaryMetadata(
  asset: Pick<LoomPersonalAsset, "description" | "aiTags" | "taxonomy">,
): boolean {
  return Boolean(
    asset.description?.trim() || (asset.aiTags && asset.aiTags.length > 0) || asset.taxonomy,
  );
}

/** Whether a live personal asset is eligible for background auto-summary and still needs one. */
export function isPersonalAssetPendingAutoSummary(
  asset: Pick<LoomPersonalAsset, "deletedAt" | "kind" | "description" | "aiTags" | "taxonomy">,
): boolean {
  if (asset.deletedAt) return false;
  if (!isAutoSummarizableAssetKind(asset.kind)) return false;
  return !hasPersonalAssetSummaryMetadata(asset);
}

function sanitizeThumbnailSegment(raw: string): string | null {
  const clean = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "");
  if (!clean || clean === "." || clean === "..") return null;
  return clean;
}

/**
 * Content-scoped cache key for rendered webpage/slides thumbnails.
 * Binds to the latest file version rather than metadata `revision` so AI summary,
 * palette extraction, tagging, or starring never invalidates a valid visual thumbnail.
 */
export function personalAssetThumbnailCacheKey(asset: {
  readonly versions: ReadonlyArray<{ readonly id: string }>;
  readonly revision: number;
}): string {
  const latest = asset.versions.at(-1);
  if (latest?.id) {
    const safeVer = sanitizeThumbnailSegment(latest.id);
    if (safeVer) return `ver-${safeVer}`;
  }
  const rev = Math.max(0, Math.floor(Number.isFinite(asset.revision) ? asset.revision : 0));
  return `r${rev}`;
}

/** Builds the canonical on-disk filename for a personal asset thumbnail. */
export function personalAssetThumbnailFileName(
  assetId: string,
  cacheKeyOrRevision: string | number,
): string | null {
  const safeId = sanitizeThumbnailSegment(assetId);
  if (!safeId) return null;
  if (typeof cacheKeyOrRevision === "number") {
    const rev = Math.max(
      0,
      Math.floor(Number.isFinite(cacheKeyOrRevision) ? cacheKeyOrRevision : 0),
    );
    return `${safeId}-r${rev}.jpg`;
  }
  const safeKey = sanitizeThumbnailSegment(cacheKeyOrRevision);
  if (!safeKey) return null;
  return `${safeId}-${safeKey}.jpg`;
}

/**
 * Matches a search query against all user-authored and AI-extracted asset metadata fields
 * (`name`, `description`, `tags`, `aiTags`, `style`, `usage`, `ocrText`, plus optional taxonomy terms).
 * Whitespace-separated terms use AND semantics.
 */
export function matchesPersonalAssetSearch(
  input: {
    readonly name: string;
    readonly description?: string | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly aiTags?: readonly string[] | undefined;
    readonly style?: string | undefined;
    readonly usage?: string | undefined;
    readonly ocrText?: string | undefined;
    readonly extraTerms?: readonly string[] | undefined;
  },
  rawQuery: string,
): boolean {
  const terms = rawQuery.normalize("NFKC").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const haystack = [
    input.name,
    input.description ?? "",
    input.style ?? "",
    input.usage ?? "",
    input.ocrText ?? "",
    ...(input.tags ?? []),
    ...(input.aiTags ?? []),
    ...(input.extraTerms ?? []),
  ]
    .join("\n")
    .normalize("NFKC")
    .toLowerCase();

  return terms.every((term) => haystack.includes(term));
}
