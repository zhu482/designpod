import type { LoomInspirationService } from "@designpod/studio-engine/inspiration/inspiration-service";

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  return out;
}

export function handleSearchMotion(
  inspirationService: LoomInspirationService,
  args: Record<string, unknown>,
) {
  const mergedQ = [optString(args.q) ?? optString(args.query), ...(stringList(args.queries) ?? [])]
    .filter(Boolean)
    .join(" ")
    .trim();

  const availableAssets = Array.isArray(args.available_assets)
    ? stringList(args.available_assets)
    : undefined;

  const res = inspirationService.searchMotion({
    ...(mergedQ ? { q: mergedQ } : {}),
    ...(optString(args.category) ? { category: optString(args.category) } : {}),
    ...(optString(args.content_shape) ? { contentShape: optString(args.content_shape) } : {}),
    ...(optString(args.narrative_job) ? { narrativeJob: optString(args.narrative_job) } : {}),
    ...(optString(args.energy_role) ? { energyRole: optString(args.energy_role) } : {}),
    ...(optString(args.footprint) ? { footprint: optString(args.footprint) } : {}),
    ...(optString(args.medium) ? { medium: optString(args.medium) } : {}),
    ...(optString(args.driver) ? { driver: optString(args.driver) } : {}),
    ...(optString(args.placement) ? { placement: optString(args.placement) } : {}),
    ...(optString(args.intent) ? { intent: optString(args.intent) } : {}),
    ...(optString(args.feel) ? { feel: optString(args.feel) } : {}),
    ...(optString(args.risk_tier) ? { riskTier: optString(args.risk_tier) } : {}),
    ...(availableAssets !== undefined ? { availableAssets } : {}),
    ...(typeof args.supports_progress_t === "boolean"
      ? { supportsProgressT: args.supports_progress_t }
      : {}),
    ...(optNumber(args.min_score) !== undefined ? { minScore: optNumber(args.min_score) } : {}),
    ...(typeof args.diversify === "boolean" ? { diversify: args.diversify } : {}),
    ...(optNumber(args.seed) !== undefined ? { seed: optNumber(args.seed) } : {}),
    limit: Math.max(1, Math.min(30, Math.round(optNumber(args.limit) ?? 8))),
  });

  return {
    ok: true,
    action: "search_motion",
    ...res,
    nextStepHint:
      res.items.length > 0
        ? "Call loom_inspiration(action='get_motion', item_id='<id>') for at most 1 signature block (+ optional 1 micro block) to pull verbatim lossless templateHtml, slots, params, and tokens_contract."
        : "No motion block matched all filters. Try broadening q, removing category/feel, or expanding available_assets.",
  };
}

export function handleGetMotion(
  inspirationService: LoomInspirationService,
  args: Record<string, unknown>,
) {
  const targetId = optString(args.item_id) ?? optString(args.asset_id);
  if (!targetId) {
    return { error: "item_id is required for action='get_motion'." };
  }
  const target = optString(args.target);
  const detail = inspirationService.getMotionItem(targetId, target ? { target } : undefined);
  if (!detail) {
    return { error: `Motion block '${targetId}' not found.` };
  }
  return {
    ok: true,
    action: "get_motion",
    id: detail.meta.id,
    origin: detail.origin,
    hasDemo: detail.hasDemo,
    requestedTarget: detail.requestedTarget,
    ...(detail.adapterHint ? { adapterHint: detail.adapterHint } : {}),
    meta: detail.meta,
    templateHtml: detail.templateHtml,
    integrationContract:
      "Keep the core physics, scroll, SVG, and reduced-motion engine inside templateHtml verbatim. Only populate meta.slots with real project copy/assets, tune meta.params, and bind meta.tokens_contract to the active DESIGN.md semantic CSS variables without hardcoding hex colors.",
  };
}

export function handleGetMotionFacets(inspirationService: LoomInspirationService) {
  return {
    ok: true,
    action: "get_motion_facets",
    ...inspirationService.getMotionFacets(),
  };
}

export function handlePlanMotionCast(
  inspirationService: LoomInspirationService,
  args: Record<string, unknown>,
) {
  const rawSections = Array.isArray(args.sections) ? args.sections : [];
  if (rawSections.length === 0) {
    return { error: "sections (non-empty array) is required for action='plan_motion_cast'." };
  }
  const sections = rawSections
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .map((s, idx) => ({
      name: optString(s.name) ?? `Section ${idx + 1}`,
      ...(optString(s.content_shape) ? { contentShape: optString(s.content_shape) } : {}),
      ...(optString(s.narrative_job) ? { narrativeJob: optString(s.narrative_job) } : {}),
      ...(optString(s.q) ? { q: optString(s.q) } : {}),
      ...(Array.isArray(s.available_assets)
        ? { availableAssets: stringList(s.available_assets) }
        : {}),
      ...(optString(s.preferred_energy) ? { preferredEnergy: optString(s.preferred_energy) } : {}),
      ...(optString(s.footprint) ? { footprint: optString(s.footprint) } : {}),
    }));

  const plan = inspirationService.planMotionCast({
    sections,
    ...(optString(args.preferred_feel) ? { preferredFeel: optString(args.preferred_feel) } : {}),
    ...(optNumber(args.max_signatures) !== undefined
      ? { maxSignatures: optNumber(args.max_signatures) }
      : {}),
    ...(optNumber(args.max_choreographed) !== undefined
      ? { maxChoreographed: optNumber(args.max_choreographed) }
      : {}),
    ...(typeof args.supports_progress_t === "boolean"
      ? { supportsProgressT: args.supports_progress_t }
      : {}),
    ...(typeof args.diversify === "boolean" ? { diversify: args.diversify } : {}),
    ...(optNumber(args.seed) !== undefined ? { seed: optNumber(args.seed) } : {}),
  });

  return {
    ok: true,
    action: "plan_motion_cast",
    ...plan,
    nextStepHint:
      "Call loom_inspiration(action='get_motion', item_id='<id>') for each assigned block you choose to assemble, keeping physics verbatim and binding DESIGN.md CSS variables.",
  };
}
