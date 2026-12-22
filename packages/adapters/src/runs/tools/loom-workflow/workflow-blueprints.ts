import { EDITORIAL_SOP_BLUEPRINTS } from "./sop-editorial-blueprints.js";
import { PRODUCTION_SOP_BLUEPRINTS } from "./sop-production-blueprints.js";
import type { WorkflowBlueprint } from "./workflow-blueprint-types.js";
import {
  WORKFLOW_COMPOSITION_DECISION_MATRIX,
  WORKFLOW_COMPOSITION_PATTERNS,
} from "./workflow-patterns.js";

export type {
  WorkflowBlueprint,
  WorkflowBlueprintAdaptationGuide,
  WorkflowNodeDataContract,
} from "./workflow-blueprint-types.js";

export const GOLDEN_WORKFLOW_BLUEPRINTS: readonly WorkflowBlueprint[] = [
  ...EDITORIAL_SOP_BLUEPRINTS,
  ...PRODUCTION_SOP_BLUEPRINTS,
];

export function summarizeWorkflowBlueprint(bp: WorkflowBlueprint) {
  return {
    id: bp.id,
    name: bp.name,
    category: bp.category,
    tags: bp.tags,
    whenToUse: bp.whenToUse,
    patternsUsed: bp.patternsUsed,
    dataContractSummary: bp.dataContractSummary,
    nodeFlow: bp.nodes.map((n) => `${n.title}(${n.kind})`).join(" → "),
    nodeCount: bp.nodes.length,
  };
}

export function searchWorkflowBlueprints(intent?: string) {
  const query = (intent ?? "").trim().toLowerCase();
  if (!query) {
    return GOLDEN_WORKFLOW_BLUEPRINTS.map(summarizeWorkflowBlueprint);
  }
  const tokens = query
    .split(/[\s,，、/|+]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const scored = GOLDEN_WORKFLOW_BLUEPRINTS.map((bp) => {
    const haystack = [bp.name, bp.category, bp.whenToUse, ...bp.tags].join(" ").toLowerCase();
    let score = 0;
    for (const tag of bp.tags) {
      const t = tag.toLowerCase();
      if (query.includes(t)) score += 6;
    }
    for (const tok of tokens) {
      if (bp.name.toLowerCase().includes(tok)) score += 4;
      if (bp.tags.some((tag) => tag.toLowerCase().includes(tok))) score += 4;
      if (haystack.includes(tok)) score += 2;
    }
    return { bp, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .map(({ bp, score }) => ({ ...summarizeWorkflowBlueprint(bp), matchScore: score }));
}

export function getWorkflowBlueprintById(id: string): WorkflowBlueprint | undefined {
  const clean = id.trim();
  return GOLDEN_WORKFLOW_BLUEPRINTS.find((bp) => bp.id === clean);
}

export function getWorkflowPatternsCatalog() {
  return {
    patterns: WORKFLOW_COMPOSITION_PATTERNS,
    decisionMatrix: WORKFLOW_COMPOSITION_DECISION_MATRIX,
  };
}
