/**
 * Shared visual reference search lane types and subject-mode classifier.
 *
 * Keeps engineering/filtering concerns (`subjectMode`, `inferNeedsHuman`) cleanly separated from
 * creative LLM prompts so the creative director focuses purely on commercial goal, tone, and
 * logical visual proof while backend search quietly filters mismatched human-model clutter.
 */

import type { VisualSubjectMode } from "@designpod/canvas-contracts/inspiration";

export interface ReferenceSearchLaneSpec {
  /** Pure aesthetic feeling/atmosphere query derived from a creative direction. */
  readonly query: string;
  /** Human-readable creative idea behind this direction (passed downstream to selection/authoring). */
  readonly idea?: string | undefined;
  /** Subject-mode bucket enforced silently by the retrieval engine (`no_human` by default). */
  readonly subjectMode: VisualSubjectMode;
  readonly category?: string | undefined;
  readonly tone?: "light" | "dark" | undefined;
  readonly hue?: string | undefined;
  readonly density?: "minimal" | "moderate" | "rich" | undefined;
  readonly negQuery?: string | undefined;
}

const EXPLICIT_HUMAN_BRIEF_RE =
  /(?:人像|模特|真人|代言人|肖像|时尚大片|穿搭|街拍|人物写真|写真|舞者|歌手|演员|主理人|创始人|嘉宾头像|人物海报|出镜|肖像海报|portrait|fashion\s+model)/i;

/** Returns true ONLY when the user brief explicitly asks for human models or portraits. */
export function inferNeedsHuman(userPrompt: string): boolean {
  const clean = userPrompt.trim();
  if (!clean) return false;
  return EXPLICIT_HUMAN_BRIEF_RE.test(clean);
}
