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
  const b = p0Count(before);
  const a = p0Count(after);
  if (a < b) return true;
  return a === b && after.score > before.score;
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

export interface PosterQaReport {
  readonly title: { readonly zh: string; readonly en: string };
  readonly body: { readonly zh: string; readonly en: string };
}

/**
 * A short human-readable report for results that stay imperfect after QA, so the user sees why
 * (the pipeline runs in the background and cannot talk to the chat). `null` when nothing to report.
 */
export function formatPosterQaReport(outcome: PosterQualityOutcome): PosterQaReport | null {
  const unresolved: readonly PosterQualityStatus[] = [
    "repair-not-better",
    "repair-failed",
    "needs-rethink",
    "repaired-partial",
  ];
  if (!unresolved.includes(outcome.status)) return null;
  const qa =
    outcome.status === "repaired-partial" ? (outcome.repaired?.qa ?? outcome.original) : outcome.original;
  if (!qa) return null;
  const issues = qa.issues.filter((i) => i.severity !== "P2").slice(0, 4);
  if (issues.length === 0) return null;

  const hasTextP0 = issues.some((i) => i.severity === "P0" && i.dimension === "text");
  const attempt: Record<PosterQualityStatus, { zh: string; en: string }> = {
    "repair-not-better": {
      zh: "已尝试修正一次，但修正版没有比原图更好，所以只保留原图。",
      en: "One repair was tried but was not better than the original, so only the original is kept.",
    },
    "repair-failed": {
      zh: "修正版生成失败，已保留原图。",
      en: "The repair failed to generate; the original is kept.",
    },
    "needs-rethink": {
      zh: "剩下的是立意层面的问题，改图改不动，所以没有修正，原图保留。",
      en: "What remains is a concept-level problem that editing cannot fix, so no repair was made; the original is kept.",
    },
    "repaired-partial": {
      zh: "旁边的修正版已改善，但仍有下列问题。",
      en: "The revised version next to it is better but still has the issues below.",
    },
    passed: { zh: "", en: "" },
    repaired: { zh: "", en: "" },
    "repaired-unchecked": { zh: "", en: "" },
    unchecked: { zh: "", en: "" },
  };
  const advice = hasTextP0
    ? {
        zh: "建议：重新生成一次（文字错误是随机的），或改用「纯图底版 + 画布叠字」保证文字准确。",
        en: "Suggestion: regenerate once (text errors are random), or use a text-free plate with canvas text to guarantee exact copy.",
      }
    : {
        zh: "建议：换一个创意方向重新生成。",
        en: "Suggestion: regenerate with a different creative direction.",
      };
  const lines = issues.map((i) => `- [${i.severity}] ${i.note}`);
  return {
    title: { zh: "海报质检报告", en: "Poster QA report" },
    body: {
      zh: [`质检未完全通过。${attempt[outcome.status].zh}`, "", ...lines, "", advice.zh].join("\n"),
      en: [`QA did not fully pass. ${attempt[outcome.status].en}`, "", ...lines, "", advice.en].join("\n"),
    },
  };
}
