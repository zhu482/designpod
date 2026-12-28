/**
 * Shared L1 -> L2 Webpage Entry & Asset Resolver.
 *
 * Eliminates the 150-line duplicated design-system matching & track-classification fork
 * between Chat (`run-tools-loom-artifact.ts`) and Canvas (`loom-canvas-artifact-jobs.ts`),
 * guarantees identical `depth`/`granularity`/`schemaVersion` propagation, enforces the
 * Case-3 user-reference-image anti-hijack guard, and eliminates unnecessary 2-6s extra LLM
 * & 2.2s cloud screenshot calls on the critical path.
 */

import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type {
  DesignSystemAsset,
  DesignSystemDepth,
  DesignSystemGranularity,
} from "@designpod/canvas-contracts/design-system";
import type { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import {
  L2_QUERY_MIN_RELEVANCE_SCORE,
  resolveDesignSystemDepth,
  resolveSummaryDepth,
  searchDesignSystemCatalog,
} from "@designpod/studio-engine/design-system";
import type { ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type {
  L1WebpageRouteDecision,
  ResolvedAppReference,
  WebDesignReferenceResolution,
} from "@designpod/studio-engine/web-design";
import {
  resolveWebpageEntryRoute,
  retrieveTopAppReferenceAsync,
  retrieveWebDesignReferenceAsync,
} from "@designpod/studio-engine/web-design";
import { selectDesignSystemByVibe } from "../loom-pipeline/design-system-vibe-selector.js";

export interface ResolvedL1DesignSystemPayload {
  readonly id?: string | undefined;
  readonly name: string;
  readonly markdown: string;
  readonly tokensCss?: string | undefined;
  readonly hasCoverReference?: boolean | undefined;
  readonly schemaVersion?: string | undefined;
  readonly depth?: DesignSystemDepth | undefined;
  readonly granularity?: DesignSystemGranularity | undefined;
}

export interface ResolveL1WebpageEntryInput {
  readonly prompt: string;
  readonly title?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly spaceId?: string | undefined;
  readonly dsStore?: LoomDesignSystemStore | undefined;
  readonly existingHtml?: string | undefined;
  readonly editMode?: string | undefined;
  readonly explicitDesignSystem?: ResolvedL1DesignSystemPayload | undefined;
  readonly explicitDesignSystemAsset?: DesignSystemAsset | undefined;
  readonly hasInheritedCanvasDesignSystem?: boolean | undefined;
  readonly hasUserLockedUpstreamDesignSpec?: boolean | undefined;
  readonly hasExplicitInspirationIds?: boolean | undefined;
  readonly hasUserReferenceImages?: boolean | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  /** Optional ID already announced to user during sync pre-check so background honors it. */
  readonly preferredAutoMatchedId?: string | undefined;
  readonly runtime?: AgentRuntime | undefined;
  readonly runModel?: AgentRunModel | undefined;
  readonly botId?: string | undefined;
  readonly userId?: string | undefined;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly requirePlanForPause?: boolean | undefined;
  readonly hasUserModifiedUpstreamProcess?: boolean | undefined;
  readonly hasActiveUpstreamProcessNodes?: boolean | undefined;
}

export interface L1WebpageEntryResolution {
  readonly route: L1WebpageRouteDecision;
  readonly designSystem?: ResolvedL1DesignSystemPayload | undefined;
  readonly designSystemAsset?: DesignSystemAsset | undefined;
  readonly autoMatchedDesignSystem?: { readonly id: string; readonly name: string } | undefined;
  /** Top-1 curated 8-9pt App UI reference auto-matched by L2 when `route.shouldAutoMatchAppRef` is true. */
  readonly autoMatchedAppRef?: ResolvedAppReference | undefined;
  readonly preResolvedRef?: WebDesignReferenceResolution | undefined;
  /** Always false now: even `depth: "full"` specs attach their 1 local hero cover (`f_00`) for visual fidelity. */
  readonly skipCoverReference: boolean;
  readonly elapsedMs: number;
}

function buildDesignSystemPayloadFromAsset(
  asset: DesignSystemAsset,
  hasCoverReference?: boolean,
): ResolvedL1DesignSystemPayload {
  const depth = resolveDesignSystemDepth({
    schemaVersion: asset.schemaVersion,
    explicitDepth: asset.depth ?? asset.parsed?.v3?.depth,
    markdown: asset.markdown,
  });
  const granularity: DesignSystemGranularity =
    asset.granularity ?? asset.parsed?.v3?.granularity ?? "site";
  return {
    id: asset.id,
    name: asset.name,
    markdown: asset.markdown,
    ...(asset.tokensCss ? { tokensCss: asset.tokensCss } : {}),
    ...(hasCoverReference !== undefined ? { hasCoverReference } : {}),
    ...(asset.schemaVersion ? { schemaVersion: asset.schemaVersion } : {}),
    depth,
    granularity,
  };
}

/**
 * Fast synchronous preview of the top L2 match for open-text website builds (`<5ms` warm),
 * used by Chat's immediate `pending: true` response so the UI can announce the matched spec
 * without launching a 2s cloud search or 6s LLM selector.
 */
export function previewFastL1WebsiteDesignSystemMatch(input: {
  readonly prompt: string;
  readonly title?: string | undefined;
  readonly dsStore?: LoomDesignSystemStore | undefined;
  readonly hasExistingHtml?: boolean | undefined;
  readonly editMode?: string | undefined;
  readonly hasExplicitDesignSystem?: boolean | undefined;
  readonly hasInheritedCanvasDesignSystem?: boolean | undefined;
  readonly hasExplicitInspirationIds?: boolean | undefined;
  readonly hasUserReferenceImages?: boolean | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
}): {
  readonly route: L1WebpageRouteDecision;
  readonly matched?: {
    readonly id: string;
    readonly name: string;
    readonly depth: DesignSystemDepth;
  };
} {
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");
  const route = resolveWebpageEntryRoute({
    prompt: input.prompt,
    title: input.title,
    hasExistingHtml: input.hasExistingHtml,
    editMode: input.editMode,
    hasExplicitDesignSystem: input.hasExplicitDesignSystem,
    hasInheritedCanvasDesignSystem: input.hasInheritedCanvasDesignSystem,
    hasExplicitInspirationIds: input.hasExplicitInspirationIds,
    hasUserReferenceImages: input.hasUserReferenceImages,
    referenceStrategy: strategy,
  });

  if (!route.shouldAutoMatchWebsiteSpec || !input.dsStore) {
    return { route };
  }

  const scope =
    strategy === "library_only" ? "custom" : strategy === "inspiration_only" ? "official" : "all";
  const allAssets = input.dsStore.list().assets;
  if (allAssets.length === 0) return { route };

  const fullQuery = `${input.title ?? ""}\n${input.prompt}`.trim();
  const res = searchDesignSystemCatalog(allAssets, {
    query: fullQuery,
    scope,
    granularity: route.granularity,
    minRelevanceScore: L2_QUERY_MIN_RELEVANCE_SCORE,
    limit: 6,
  });
  const winner = res.items[0];
  if (!winner) return { route };

  return {
    route,
    matched: {
      id: winner.id,
      name: winner.name,
      depth: resolveSummaryDepth(winner),
    },
  };
}

/**
 * Full L1 -> L2 entry resolution shared identically by Chat and Canvas entrypoints.
 */
export async function resolveL1WebpageEntry(
  input: ResolveL1WebpageEntryInput,
): Promise<L1WebpageEntryResolution> {
  const startedAt = Date.now();
  const strategy = parseReferenceStrategy(input.referenceStrategy, "auto");

  let designSystem = input.explicitDesignSystem;
  let designSystemAsset = input.explicitDesignSystemAsset;
  let autoMatchedDesignSystem: { readonly id: string; readonly name: string } | undefined;

  // Normalize depth/granularity on any explicitly provided asset while preserving its cover reference flag.
  if (designSystemAsset && designSystem) {
    const normalized = buildDesignSystemPayloadFromAsset(
      designSystemAsset,
      designSystem.hasCoverReference,
    );
    designSystem = {
      ...normalized,
      ...(designSystem.hasCoverReference !== undefined
        ? { hasCoverReference: designSystem.hasCoverReference }
        : {}),
    };
  }

  const initialRoute = resolveWebpageEntryRoute({
    prompt: input.prompt,
    title: input.title,
    designSystemMarkdown: designSystem?.markdown,
    hasExistingHtml: Boolean(input.existingHtml?.trim()),
    editMode: input.editMode,
    hasExplicitDesignSystem: Boolean(designSystem || designSystemAsset),
    hasInheritedCanvasDesignSystem: input.hasInheritedCanvasDesignSystem,
    hasUserLockedUpstreamDesignSpec: input.hasUserLockedUpstreamDesignSpec,
    hasExplicitInspirationIds: input.hasExplicitInspirationIds,
    hasUserReferenceImages: input.hasUserReferenceImages,
    referenceStrategy: strategy,
    requirePlanForPause: input.requirePlanForPause,
    hasUserModifiedUpstreamProcess: input.hasUserModifiedUpstreamProcess,
    hasActiveUpstreamProcessNodes: input.hasActiveUpstreamProcessNodes,
    resolvedDesignSystemDepth: designSystem?.depth,
  });

  // Case 4 (Open-text Website): 3-step Vibe-First selector (Vibe Spark -> 3-lane full-depth diverse
  // recall -> 2x3 visual contact-sheet judge) with zero hijacking of App UI / edits / explicit specs.
  if (initialRoute.shouldAutoMatchWebsiteSpec && !designSystem && input.dsStore) {
    try {
      let pickedId = input.preferredAutoMatchedId;
      if (!pickedId) {
        const listed = await input.dsStore.listWithMirror();
        const scope =
          strategy === "library_only"
            ? "custom"
            : strategy === "inspiration_only"
              ? "official"
              : "all";
        const fullQuery = `${input.title ?? ""}\n${input.prompt}`.trim();
        let candidatePool = listed.assets;
        if (scope !== "custom") {
          try {
            const marketRes = await input.dsStore.searchMarket({
              q: fullQuery.slice(0, 120),
              granularity: initialRoute.granularity,
              limit: 24,
              includeCounts: false,
            });
            if (marketRes.items.length > 0) {
              // Merge market hits WITH the full local/mirror pool instead of replacing it,
              // so all 270+ full-depth v6 diverse styles stay reachable across the 3 vibe lanes.
              const seen = new Set(listed.assets.map((item) => item.id));
              candidatePool = [
                ...listed.assets,
                ...marketRes.items.filter((item) => !seen.has(item.id)),
              ];
            }
          } catch {
            // Fall back cleanly to local pool when cloud is offline
          }
        }
        const dsStoreRef = input.dsStore;
        const vibeSelection = await selectDesignSystemByVibe({
          title: input.title,
          prompt: input.prompt,
          allAssets: candidatePool,
          scope,
          granularity: initialRoute.granularity,
          resolveCoverFilePath: (url) => dsStoreRef.resolveLocalMediaPath(url),
          runtime: input.runtime,
          runModel: input.runModel,
          botId: input.botId,
          spaceId: input.spaceId,
          userId: input.userId,
          traceId: input.traceId,
          signal: input.signal,
          limit: 6,
        });
        pickedId = vibeSelection.selected?.item.id;
      }
      if (pickedId) {
        const autoAsset = await input.dsStore.getWithMirror(pickedId);
        if (autoAsset?.markdown?.trim()) {
          designSystemAsset = autoAsset;
          designSystem = buildDesignSystemPayloadFromAsset(autoAsset);
          autoMatchedDesignSystem = { id: autoAsset.id, name: autoAsset.name };
        }
      }
    } catch {
      // Non-fatal: continue cleanly with preset tokens / fallback reference
    }
  }

  const resolvedDepth: DesignSystemDepth | undefined =
    designSystem?.depth ??
    (designSystem?.markdown
      ? resolveDesignSystemDepth({
          schemaVersion: designSystem.schemaVersion,
          markdown: designSystem.markdown,
        })
      : undefined);

  const finalRoute = resolveWebpageEntryRoute({
    prompt: input.prompt,
    title: input.title,
    designSystemMarkdown: designSystem?.markdown,
    hasExistingHtml: Boolean(input.existingHtml?.trim()),
    editMode: input.editMode,
    hasExplicitDesignSystem: Boolean(input.explicitDesignSystem || input.explicitDesignSystemAsset),
    hasInheritedCanvasDesignSystem: input.hasInheritedCanvasDesignSystem,
    hasUserLockedUpstreamDesignSpec: input.hasUserLockedUpstreamDesignSpec,
    hasExplicitInspirationIds: input.hasExplicitInspirationIds,
    hasUserReferenceImages: input.hasUserReferenceImages,
    referenceStrategy: strategy,
    requirePlanForPause: input.requirePlanForPause,
    hasUserModifiedUpstreamProcess: input.hasUserModifiedUpstreamProcess,
    hasActiveUpstreamProcessNodes: input.hasActiveUpstreamProcessNodes,
    resolvedDesignSystemDepth: resolvedDepth,
  });

  // Channel B (App UI): unified cloud-first (1.5s timeout -> local fallback) Top-1 App reference retrieval.
  const autoMatchedAppRef =
    finalRoute.shouldAutoMatchAppRef && !process.env.VITEST
      ? await retrieveTopAppReferenceAsync({
          prompt: input.prompt,
          title: input.title,
          dataDir: input.dataDir,
          hints: finalRoute.appSearchHints,
          designSystemMarkdown: designSystem?.markdown,
        })
      : undefined;

  // Always compute compact preset/track metadata in <1ms; skip the 2.2s cloud screenshot search,
  // 20MB web-inspiration JSON scan, and redundant local v4 rescan whenever L1 already resolved
  // (or intentionally skipped) Design System auto-matching.
  const preResolvedRef = await retrieveWebDesignReferenceAsync({
    prompt: input.prompt,
    title: input.title,
    dataDir: input.dataDir,
    spaceId: input.spaceId,
    explicitDesignSystem: designSystem
      ? { name: designSystem.name, markdown: designSystem.markdown }
      : undefined,
    referenceStrategy: strategy,
    fastMode: !finalRoute.shouldAutoMatchWebsiteSpec && !designSystem,
    skipLegacyWebRefs: !finalRoute.shouldFetchLegacyWebRefs,
  });

  return {
    route: finalRoute,
    ...(designSystem ? { designSystem } : {}),
    ...(designSystemAsset ? { designSystemAsset } : {}),
    ...(autoMatchedDesignSystem ? { autoMatchedDesignSystem } : {}),
    ...(autoMatchedAppRef ? { autoMatchedAppRef } : {}),
    preResolvedRef,
    skipCoverReference: false,
    elapsedMs: Date.now() - startedAt,
  };
}
