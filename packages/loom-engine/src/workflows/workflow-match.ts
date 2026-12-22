import type { LoomWorkflowDefinition } from "@designpod/canvas-contracts/workflow-graph";

export interface LoomWorkflowIntentMatch {
  readonly workflowId: string;
  readonly name: string;
  readonly scenario: string;
  readonly description: string;
  readonly score: number;
}

function tokenizeMatchTerms(raw: string): Set<string> {
  const lower = raw.toLowerCase();
  const terms = new Set<string>();
  for (const word of lower.split(/[\s,，。！？、；;:/()（）【】]+/)) {
    const w = word.trim();
    if (w.length < 2) continue;
    terms.add(w);
    for (let i = 0; i <= w.length - 2; i++) {
      terms.add(w.slice(i, i + 2));
    }
  }
  return terms;
}

/**
 * Matches a natural-language user intent against saved workflows (all trigger modes)
 * using name, description, and optional legacy `scenario` keywords so any workflow can be
 * discovered and invoked naturally from chat.
 */
export function matchWorkflowsByIntent(
  workflows: readonly LoomWorkflowDefinition[],
  intent: string,
): LoomWorkflowIntentMatch[] {
  const message = intent.trim().toLowerCase();
  if (!message) return [];

  const msgTerms = tokenizeMatchTerms(message);
  const matches: LoomWorkflowIntentMatch[] = [];

  for (const wf of workflows) {
    const trigger = wf.nodes.find((n) => n.kind === "trigger");
    const scenario =
      typeof trigger?.config.scenario === "string" ? trigger.config.scenario.trim() : "";
    const nameLower = wf.name.trim().toLowerCase();
    const descLower = wf.description.trim().toLowerCase();
    const scenarioLower = scenario.toLowerCase();
    if (!scenarioLower && !nameLower && !descLower) continue;

    const haystack = `${scenarioLower} ${nameLower} ${descLower}`.trim();
    let score = 0;
    if (message.length >= 2 && haystack.includes(message)) score += 10;
    if (nameLower.length >= 2 && message.includes(nameLower)) score += 10;
    if (scenarioLower.length >= 2 && message.includes(scenarioLower)) score += 10;

    // Split comma/space/slash-separated trigger keywords so short 2-char phrases like "周报" or "poster-gen" match reliably.
    if (scenarioLower) {
      const explicitKeywords = scenarioLower
        .split(/[\s,，、；;:/|]+/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 2);
      for (const kw of explicitKeywords) {
        if (message.includes(kw)) {
          score += 8;
        }
      }
    }

    const candidateTerms = tokenizeMatchTerms(`${scenario} ${wf.name} ${wf.description}`);
    let overlapCount = 0;
    for (const term of msgTerms) {
      if (candidateTerms.has(term) || haystack.includes(term)) {
        overlapCount += 1;
      }
    }
    const minOverlap = scenarioLower ? 2 : 3;
    if (overlapCount >= minOverlap) {
      score += overlapCount;
    }
    if (score > 0) {
      matches.push({
        workflowId: wf.id,
        name: wf.name,
        scenario: scenario || wf.description || wf.name,
        description: wf.description,
        score,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches;
}
