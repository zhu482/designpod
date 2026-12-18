import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import type {
  DesignPreflightAsset,
  DesignPreflightDirection,
  DesignPreflightPayload,
  DesignPreflightSelection,
} from "@designpod/core/openui";
import { buildWebpagePreflightOpenUi } from "@designpod/core/openui";
import type { LoomDesignSystemStore } from "@designpod/studio-engine/design-system";
import { searchDesignSystemCatalog } from "@designpod/studio-engine/design-system";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { ReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import { parseReferenceStrategy } from "@designpod/studio-engine/reference-hub";
import type { L1WebpageRouteDecision } from "@designpod/studio-engine/web-design";
import { resolveWebpageEntryRoute } from "@designpod/studio-engine/web-design";
import { previewFastL1WebsiteDesignSystemMatch } from "./l1-webpage-entry-resolver.js";

export const OPENUI_PREFLIGHT_EXPERIMENT_KEY = "openui-design-preflight";

const SKIP_PREFLIGHT_PROMPT_RE =
  /(?:直接出|直接做|直接生成|不用问|别问了|示范稿|你来定|随便来一版|\bjust\s+build\b|\bskip\s+preflight\b|\bno\s+questions?\b)/i;

const MAX_DIRECTIONS = 3;
const MAX_PERSONAL_ASSETS = 3;

export type WebpagePreflightSkipReason =
  | "edit-existing"
  | "explicit-design-system"
  | "inherited-canvas-design-system"
  | "user-reference-image"
  | "explicit-inspiration"
  | "source-url"
  | "user-requested-skip"
  | "habit-disabled"
  | "no-catalog-candidates";

export interface EvaluateWebpagePreflightInput {
  readonly prompt: string;
  readonly title: string;
  readonly agentId: string;
  readonly projectId?: string | undefined;
  readonly outputPath: string;
  readonly dsStore?: LoomDesignSystemStore | undefined;
  readonly personalAssetStore?: LoomPersonalAssetStore | undefined;
  readonly canvasState?: LoomCanvasRecord | null | undefined;
  readonly hasExistingHtml?: boolean | undefined;
  readonly editMode?: string | undefined;
  readonly hasExplicitDesignSystem?: boolean | undefined;
  readonly hasInheritedCanvasDesignSystem?: boolean | undefined;
  readonly hasExplicitInspirationIds?: boolean | undefined;
  readonly hasUserReferenceImages?: boolean | undefined;
  readonly referenceStrategy?: ReferenceStrategy | undefined;
  readonly skipPreflight?: boolean | undefined;
  readonly habitsDisablePreflight?: boolean | undefined;
}

export type EvaluateWebpagePreflightResult =
  | {
      readonly shouldPreflight: false;
      readonly reason: WebpagePreflightSkipReason;
      readonly route: L1WebpageRouteDecision;
      readonly latencyMs: number;
    }
  | {
      readonly shouldPreflight: true;
      readonly reason: "open-text-new-build" | "multi-canvas-spec-conflict";
      readonly route: L1WebpageRouteDecision;
      readonly payload: DesignPreflightPayload;
      readonly openuiSource: string;
      readonly latencyMs: number;
    };

/**
 * Checks whether the `openui-design-preflight` experiment is enabled in `EXPERIMENTS`.
 * Defaults to false so production behavior stays identical until explicitly opted in.
 */
export function isOpenUiPreflightExperimentActive(
  experimentsEnv: string | undefined = process.env.EXPERIMENTS,
): boolean {
  if (!experimentsEnv) return false;
  return experimentsEnv
    .split(",")
    .map((entry) => entry.trim())
    .includes(OPENUI_PREFLIGHT_EXPERIMENT_KEY);
}

/** Collects distinct Design System IDs currently present on the active canvas. */
export function extractCanvasDesignSystemIds(
  canvasState: LoomCanvasRecord | null | undefined,
): string[] {
  if (!canvasState || typeof canvasState !== "object") return [];
  const rawNodes = (canvasState as { workbenchBasicNodes?: unknown }).workbenchBasicNodes;
  if (!Array.isArray(rawNodes)) return [];
  const ids = new Set<string>();
  for (const node of rawNodes) {
    if (!node || typeof node !== "object") continue;
    const rec = node as Record<string, unknown>;
    if (
      rec.kind === "design-system" &&
      typeof rec.designSystemId === "string" &&
      rec.designSystemId.trim()
    ) {
      ids.add(rec.designSystemId.trim());
    }
  }
  return Array.from(ids);
}

function summaryToDirection(
  summary: DesignSystemAssetSummary,
  source: DesignPreflightDirection["source"],
  recommended: boolean,
): DesignPreflightDirection {
  const isDark =
    summary.previewTheme?.isDark ??
    /dark|obsidian|暗黑/i.test(`${summary.name} ${summary.tags.join(" ")}`);
  const palette =
    summary.previewTheme?.dots && summary.previewTheme.dots.length > 0
      ? summary.previewTheme.dots.slice(0, 4)
      : summary.previewSwatches.map((s) => s.value).slice(0, 4);
  const subtitleParts = [summary.displayFont, isDark ? "Dark" : "Light"].filter(Boolean);
  return {
    id: summary.id,
    name: summary.name,
    source,
    subtitle: subtitleParts.join(" · "),
    ...(summary.coverImageUrl ? { thumbnailUrl: summary.coverImageUrl } : {}),
    palette,
    tone: isDark ? "dark" : "light",
    recommended,
  };
}

function pickRelevantPersonalAssets(
  store: LoomPersonalAssetStore | undefined,
  prompt: string,
): DesignPreflightAsset[] {
  if (!store) return [];
  try {
    const items = store.list().filter((asset) => {
      if (asset.kind !== "image") return false;
      const role = "usageRole" in asset ? (asset as { usageRole?: unknown }).usageRole : undefined;
      return role !== "style-reference-only";
    });
    if (items.length === 0) return [];
    const tokens = prompt
      .toLowerCase()
      .split(/[\s,，。！？、/]+/)
      .filter((t) => t.length >= 2);
    const scored = items
      .map((asset) => {
        const hay =
          `${asset.name} ${asset.description ?? ""} ${(asset.tags ?? []).join(" ")} ${(asset.aiTags ?? []).join(" ")}`.toLowerCase();
        let score = 0;
        if (/logo|商标|品牌|icon|标志/i.test(hay)) score += 3;
        for (const token of tokens) {
          if (hay.includes(token)) score += 2;
        }
        return { asset, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_PERSONAL_ASSETS);

    return scored.map(({ asset }) => ({
      id: asset.id,
      title: asset.name,
      kind: "image",
      selectedByDefault: /logo|商标|品牌|标志/i.test(asset.name),
    }));
  } catch {
    return [];
  }
}

/**
 * Evaluates whether a webpage / App UI request should pause once for a 1-screen
 * OpenUI preflight card, or bypass directly to generation with zero interruption.
 */
export function evaluateWebpagePreflight(
  input: EvaluateWebpagePreflightInput,
): EvaluateWebpagePreflightResult {
  const startedAt = performance.now();
  const elapsed = () => Math.round((performance.now() - startedAt) * 100) / 100;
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

  // Strict anti-nagging boundary gates: never interrupt edits, grounded inputs, or skip intents.
  if (input.habitsDisablePreflight) {
    return { shouldPreflight: false, reason: "habit-disabled", route, latencyMs: elapsed() };
  }
  if (input.skipPreflight || SKIP_PREFLIGHT_PROMPT_RE.test(input.prompt)) {
    return { shouldPreflight: false, reason: "user-requested-skip", route, latencyMs: elapsed() };
  }
  if (
    input.hasExistingHtml ||
    input.editMode === "patch" ||
    input.editMode === "surgical" ||
    route.inputCase === "edit-existing"
  ) {
    return { shouldPreflight: false, reason: "edit-existing", route, latencyMs: elapsed() };
  }
  if (input.hasExplicitDesignSystem) {
    return {
      shouldPreflight: false,
      reason: "explicit-design-system",
      route,
      latencyMs: elapsed(),
    };
  }
  if (input.hasInheritedCanvasDesignSystem) {
    return {
      shouldPreflight: false,
      reason: "inherited-canvas-design-system",
      route,
      latencyMs: elapsed(),
    };
  }
  if (input.hasUserReferenceImages || route.inputCase === "user-reference-image") {
    return { shouldPreflight: false, reason: "user-reference-image", route, latencyMs: elapsed() };
  }
  if (input.hasExplicitInspirationIds) {
    return { shouldPreflight: false, reason: "explicit-inspiration", route, latencyMs: elapsed() };
  }
  if (route.inputCase === "explicit-spec-or-url") {
    return { shouldPreflight: false, reason: "source-url", route, latencyMs: elapsed() };
  }

  const dsStore = input.dsStore;
  if (!dsStore) {
    return { shouldPreflight: false, reason: "no-catalog-candidates", route, latencyMs: elapsed() };
  }

  const allAssets = dsStore.list().assets;
  if (allAssets.length === 0) {
    return { shouldPreflight: false, reason: "no-catalog-candidates", route, latencyMs: elapsed() };
  }

  const assetById = new Map(allAssets.map((asset) => [asset.id, asset]));
  const canvasDsIds = extractCanvasDesignSystemIds(input.canvasState);
  const isMultiCanvasConflict = canvasDsIds.length >= 2;
  const directions: DesignPreflightDirection[] = [];
  const seenIds = new Set<string>();

  // Multi-spec canvas conflict: surface the canvas specs first so the user picks which suite to follow.
  if (isMultiCanvasConflict) {
    for (const dsId of canvasDsIds) {
      if (directions.length >= MAX_DIRECTIONS) break;
      const summary = assetById.get(dsId);
      if (!summary || seenIds.has(summary.id)) continue;
      seenIds.add(summary.id);
      directions.push(summaryToDirection(summary, "canvas", directions.length === 0));
    }
  }

  // Pin the exact baseline auto-match winner as Direction #1 when there is no multi-spec canvas conflict,
  // guaranteeing that confirming the pre-selected default is never worse than baseline auto-match.
  if (!isMultiCanvasConflict) {
    const baseline = previewFastL1WebsiteDesignSystemMatch({
      prompt: input.prompt,
      title: input.title,
      dsStore,
      hasExistingHtml: input.hasExistingHtml,
      editMode: input.editMode,
      hasExplicitDesignSystem: input.hasExplicitDesignSystem,
      hasInheritedCanvasDesignSystem: input.hasInheritedCanvasDesignSystem,
      hasExplicitInspirationIds: input.hasExplicitInspirationIds,
      hasUserReferenceImages: input.hasUserReferenceImages,
      referenceStrategy: strategy,
    });
    if (baseline.matched) {
      const winnerSummary = assetById.get(baseline.matched.id);
      if (winnerSummary && !seenIds.has(winnerSummary.id)) {
        seenIds.add(winnerSummary.id);
        const source: DesignPreflightDirection["source"] = winnerSummary.isPreset
          ? "official"
          : "custom";
        directions.push(summaryToDirection(winnerSummary, source, true));
      }
    }
  }

  // Fill remaining slots from the exact same catalog search used by baseline L1->L2 auto-match.
  if (directions.length < MAX_DIRECTIONS) {
    const scope =
      strategy === "library_only" ? "custom" : strategy === "inspiration_only" ? "official" : "all";
    const fullQuery = `${input.title}\n${input.prompt}`.trim();
    const res = searchDesignSystemCatalog(allAssets, {
      query: fullQuery,
      scope,
      granularity: route.granularity,
      limit: 6,
    });
    for (const item of res.items) {
      if (directions.length >= MAX_DIRECTIONS) break;
      if (seenIds.has(item.id)) continue;
      const summary = assetById.get(item.id);
      if (!summary) continue;
      seenIds.add(summary.id);
      const source: DesignPreflightDirection["source"] = summary.isPreset ? "official" : "custom";
      directions.push(summaryToDirection(summary, source, directions.length === 0));
    }
  }

  // Fallback for niche/App UI prompts whose keywords do not match catalog tags directly:
  // surface the highest-audit-score presets so the user still gets concrete visual anchors.
  if (directions.length < MAX_DIRECTIONS) {
    const fallbackSorted = [...allAssets]
      .filter((item) => !seenIds.has(item.id))
      .sort((a, b) => (b.auditScore ?? 0) - (a.auditScore ?? 0));
    for (const summary of fallbackSorted) {
      if (directions.length >= MAX_DIRECTIONS) break;
      seenIds.add(summary.id);
      const source: DesignPreflightDirection["source"] = summary.isPreset ? "official" : "custom";
      directions.push(summaryToDirection(summary, source, directions.length === 0));
    }
  }

  if (directions.length === 0) {
    return { shouldPreflight: false, reason: "no-catalog-candidates", route, latencyMs: elapsed() };
  }

  const defaultDirection = directions[0]!;
  const assets = pickRelevantPersonalAssets(input.personalAssetStore, input.prompt);
  const payload: DesignPreflightPayload = {
    schema: "designpod.preflight.v1",
    heading: isMultiCanvasConflict
      ? "Choose which canvas design system to follow"
      : "Confirm visual direction before generating",
    channel: route.channel,
    defaultDirectionId: defaultDirection.id,
    defaultViewport: route.appViewport,
    defaultTone: route.isLightHospitalityDomain ? "light" : defaultDirection.tone,
    directions,
    assets,
    execution: {
      agentId: input.agentId,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      outputPath: input.outputPath,
      prompt: input.prompt,
      title: input.title,
      channel: route.channel,
    },
  };

  return {
    shouldPreflight: true,
    reason: isMultiCanvasConflict ? "multi-canvas-spec-conflict" : "open-text-new-build",
    route,
    payload,
    openuiSource: buildWebpagePreflightOpenUi(payload),
    latencyMs: elapsed(),
  };
}

/**
 * Formats the confirmed selection into a locked prompt suffix sent directly
 * to the existing artifact generator (skipping a second LLM round-trip).
 */
export function buildLockedPreflightPrompt(
  basePrompt: string,
  selection: DesignPreflightSelection,
): string {
  const directives: string[] = [];
  directives.push(
    selection.viewport === "mobile"
      ? "Target viewport: mobile portrait (390x844)."
      : "Target viewport: desktop widescreen (1440px).",
  );
  directives.push(
    selection.tone === "dark" ? "Color polarity: dark theme." : "Color polarity: light theme.",
  );
  if (selection.customNote?.trim()) {
    directives.push(`Additional user preference: ${selection.customNote.trim()}`);
  }
  return `${basePrompt.trim()}\n\n[Confirmed Design Direction]\n${directives.join("\n")}`;
}
