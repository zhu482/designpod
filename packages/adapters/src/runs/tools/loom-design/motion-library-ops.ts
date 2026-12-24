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
