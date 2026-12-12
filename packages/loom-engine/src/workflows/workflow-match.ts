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
 * Matches a natural-language user intent against saved `triggerType === "chat"` workflows
 * using the same CJK bigram + keyword scoring heuristic as `POST /api/loom/workflows/match`.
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
    if (!trigger || trigger.config.triggerType !== "chat") continue;
    const scenario =
      typeof trigger.config.scenario === "string" ? trigger.config.scenario.trim() : "";
    if (!scenario) continue;

    const haystack = `${scenario} ${wf.name} ${wf.description}`.toLowerCase();
    let score = 0;
    if (haystack.includes(message)) score += 10;
    if (message.includes(wf.name.toLowerCase())) score += 8;

    const scenarioTerms = tokenizeMatchTerms(`${scenario} ${wf.name}`);
    let overlapCount = 0;
    for (const term of msgTerms) {
      if (scenarioTerms.has(term) || haystack.includes(term)) {
        overlapCount += 1;
      }
    }
    if (overlapCount >= 2) {
      score += overlapCount;
    }
    if (score > 0) {
      matches.push({
        workflowId: wf.id,
        name: wf.name,
        scenario,
        description: wf.description,
        score,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches;
}
