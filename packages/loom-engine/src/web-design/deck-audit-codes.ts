/** Issue codes emitted by the per-slide deck audit (static + rendered). */
export const DECK_AUDIT_CODES = [
  "deck-overflow",
  "deck-edge-tight",
  "deck-text-clipped",
  "deck-text-overlap",
  "deck-small-text",
  "deck-over-density",
  "deck-weak-hierarchy",
  "deck-hollow-slide",
  "deck-empty-slide",
  "deck-broken-image",
  "deck-placeholder-text",
  "deck-nested-section",
  "deck-missing-attrs",
  "deck-adjacent-archetype",
  "deck-stock-image",
  "deck-pill-badges",
  "deck-type-scale-drift",
  "deck-outline-mismatch",
] as const;

export type DeckAuditIssueCode = (typeof DECK_AUDIT_CODES)[number];
