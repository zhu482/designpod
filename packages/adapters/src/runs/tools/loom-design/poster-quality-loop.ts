import {
  buildPosterRepairPrompt,
  type PosterQaContext,
  type PosterQaResult,
  selectRepairIssues,
} from "./poster-qa.js";

/**
 * Orchestrates: QA the original → (if FIX) one repair pass anchored on the original → QA the repair.
 * IO is injected so the policy is unit-testable. The original file is never touched or replaced.
 */

export interface PosterQualityLoopDeps {
  readonly evaluate: (args: {
    readonly path: string;
    readonly ctx: PosterQaContext;
  }) => Promise<PosterQaResult | null>;
  readonly repair: (args: {
    readonly originalPath: string;
    readonly prompt: string;
  }) => Promise<{ readonly path: string; readonly taskId?: string | undefined } | null>;
  /** Optional pixel-diff guard: returns true when repaired image is visually indistinguishable from original. */
  readonly isVisuallyUnchanged?: (args: {
    readonly originalPath: string;
    readonly repairedPath: string;
  }) => Promise<boolean>;
}

export type PosterQualityStatus =
  /** Original passed QA. */
  | "passed"
  /** Repaired version passed QA. */
  | "repaired"
  /** Repaired version improved but still has issues. */
  | "repaired-partial"
  /** Repaired version could not be re-checked; kept because the original had blocking issues. */
  | "repaired-unchecked"
  /** Repair ran but was not better than the original; not kept. */
  | "repair-not-better"
  /** Repair generation failed; original has blocking issues. */
  | "repair-failed"
  /** Failed QA, but only on concept / poster-feel problems that an edit cannot fix; original kept as is. */
  | "needs-rethink"
  /** Reviewer unavailable. */
  | "unchecked";

export interface PosterQualityOutcome {
  readonly status: PosterQualityStatus;
  readonly original: PosterQaResult | null;
  readonly repaired?:
    | {
        readonly path: string;
        readonly taskId?: string | undefined;
        readonly qa: PosterQaResult | null;
      }
    | undefined;
  /** True when the repaired image should be offered next to the original. */
  readonly keepRepaired: boolean;
}

function p0Count(qa: PosterQaResult): number {
  return qa.issues.filter((i) => i.severity === "P0").length;
}

export function isRepairBetter(before: PosterQaResult, after: PosterQaResult): boolean {
  if (after.passed) return true;
  return p0Count(after) < p0Count(before);
}

export async function runPosterQualityLoop(
  originalPath: string,
  ctx: PosterQaContext,
  deps: PosterQualityLoopDeps,
): Promise<PosterQualityOutcome> {
  const original = await deps.evaluate({ path: originalPath, ctx });
  if (!original) return { status: "unchecked", original: null, keepRepaired: false };
  if (original.passed) return { status: "passed", original, keepRepaired: false };
  if (selectRepairIssues(original).length === 0) {
    return { status: "needs-rethink", original, keepRepaired: false };
  }

  const repair = await deps.repair({
    originalPath,
    prompt: buildPosterRepairPrompt(original, ctx.expectedCopy),
  });
  if (!repair) return { status: "repair-failed", original, keepRepaired: false };

  // No-op edit guard: never keep or place a visually identical duplicate copy on the canvas.
  if (deps.isVisuallyUnchanged) {
    const unchanged = await deps
      .isVisuallyUnchanged({ originalPath, repairedPath: repair.path })
      .catch(() => false);
    if (unchanged) {
      return {
        status: "repair-not-better",
        original,
        repaired: { path: repair.path, taskId: repair.taskId, qa: null },
        keepRepaired: false,
      };
    }
  }

  const qa = await deps.evaluate({ path: repair.path, ctx });
  const repaired = { path: repair.path, taskId: repair.taskId, qa };
  if (!qa) return { status: "repaired-unchecked", original, repaired, keepRepaired: true };
  if (!isRepairBetter(original, qa)) {
    return { status: "repair-not-better", original, repaired, keepRepaired: false };
  }
  return {
    status: qa.passed ? "repaired" : "repaired-partial",
    original,
    repaired,
    keepRepaired: true,
  };
}

/** Compact, agent-facing report (kept small; the agent relays it to the user in plain words). */
export function summarizePosterQuality(outcome: PosterQualityOutcome): Record<string, unknown> {
  const issueLine = (qa: PosterQaResult | null | undefined) =>
    qa
      ? qa.issues
          .filter((i) => i.severity !== "P2")
          .slice(0, 4)
          .map((i) => `[${i.severity}] ${i.note}`)
      : [];
  return {
    status: outcome.status,
    originalScore: outcome.original?.score,
    originalIssues: issueLine(outcome.original),
    ...(outcome.repaired
      ? {
          repairedPath: outcome.repaired.path,
          repairedScore: outcome.repaired.qa?.score,
          repairedIssues: issueLine(outcome.repaired.qa),
          repairedKept: outcome.keepRepaired,
        }
      : {}),
  };
}
