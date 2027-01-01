import type { PromptGalleryFacetsResponse } from "@designpod/canvas-contracts/inspiration";

export interface FacetShardFilter {
  readonly purpose?: string | undefined;
  readonly style?: string | undefined;
  readonly aspect?: string | undefined;
  readonly tone?: "light" | "dark" | undefined;
  readonly hue?: string | undefined;
}

export interface FacetShardCursor {
  readonly key: string;
  readonly filter: FacetShardFilter;
  cursor: string | null;
  started: boolean;
  done: boolean;
}

export interface ActiveVisualFilters {
  readonly purpose?: string | undefined;
  /** A picked color ranks results on the server, so hue and tone shards would fight it. */
  readonly colorActive?: boolean | undefined;
}

/**
 * Builds a round-robin queue of independent facet shards along dimensions the user has not pinned.
 *
 * Why: `search.bezier.top` caps any single `/v1/search` cursor at 300 matched items.
 * Sharding across facets (purposes, styles, hues, tones, aspects) unlocks thousands of unique
 * posters from the full 25,000+ library while honoring every filter the user selected.
 */
export function buildFacetShardQueue(
  active: ActiveVisualFilters,
  facets: PromptGalleryFacetsResponse | null,
): FacetShardCursor[] {
  const shards: FacetShardCursor[] = [];
  const seenKeys = new Set<string>();

  const pushShard = (override: FacetShardFilter) => {
    const merged: FacetShardFilter = { ...override, purpose: active.purpose ?? override.purpose };
    const key = JSON.stringify([
      merged.purpose ?? "",
      merged.style ?? "",
      merged.aspect ?? "",
      merged.tone ?? "",
      merged.hue ?? "",
    ]);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    shards.push({ key, filter: merged, cursor: null, started: false, done: false });
  };

  const purposes = (facets?.purposes ?? []).filter((f) => f.count > 0).map((f) => f.value);
  const styles = (facets?.styles ?? []).filter((f) => f.count > 0).map((f) => f.value);
  const hues = active.colorActive
    ? []
    : (facets?.hues ?? []).filter((f) => f.count > 0).map((f) => f.value);
  const aspects = (facets?.aspects ?? []).filter((f) => f.count > 0).map((f) => f.value);

  // Tier 1: single dimensions (highest diversity, lowest overlap)
  if (!active.purpose) for (const p of purposes) pushShard({ purpose: p });
  for (const s of styles) pushShard({ style: s });
  for (const h of hues) pushShard({ hue: h });
  if (!active.colorActive) {
    pushShard({ tone: "light" });
    pushShard({ tone: "dark" });
  }
  for (const a of aspects) pushShard({ aspect: a });

  // Tier 2: cross shards for deep 50-column exploration
  if (!active.purpose && purposes.length > 0 && styles.length > 0) {
    for (const p of purposes) for (const s of styles) pushShard({ purpose: p, style: s });
  } else if (styles.length > 0 && hues.length > 0) {
    for (const s of styles) for (const h of hues) pushShard({ style: s, hue: h });
  }

  return shards;
}
