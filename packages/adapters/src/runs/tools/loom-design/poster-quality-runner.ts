import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { PosterQaPlan } from "./poster-director.js";
import {
  evaluatePoster,
  normalizePosterForQa,
  type PosterQaContext,
} from "./poster-qa.js";
import {
  runPosterQualityLoop,
  type PosterQualityOutcome,
} from "./poster-quality-loop.js";

export interface PosterQualityRunnerDeps {
  readonly plan: PosterQaPlan;
  readonly userPrompt: string;
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Reads a workspace file as bytes; `null` when unreadable. */
  readonly readFile: (path: string) => Promise<Buffer | null>;
  /** Generates the repaired image anchored on the original; `null` on failure. */
  readonly generateRepair: (args: {
    readonly prompt: string;
    readonly anchorPath: string;
  }) => Promise<{ readonly path: string; readonly taskId?: string | undefined } | null>;
}

/** Binds a QA plan and runtime into a single `originalPath -> outcome` function. Never throws. */
export function createPosterQualityRunner(
  deps: PosterQualityRunnerDeps,
): (originalPath: string) => Promise<PosterQualityOutcome> {
  return async (originalPath) => {
    try {
      return await runPosterQualityLoop(
        originalPath,
        {
          mode: deps.plan.mode,
          userPrompt: deps.userPrompt,
          expectedCopy: deps.plan.expectedCopy,
          concept: deps.plan.concept
            ? {
                idea: deps.plan.concept.idea,
                objects: deps.plan.concept.objects,
                titleInterlock: deps.plan.concept.titleInterlock,
              }
            : undefined,
          referenceImage: deps.plan.referenceImage,
          referenceEssence: deps.plan.referenceEssence,
        } satisfies PosterQaContext,
        {
          evaluate: async ({ path, ctx }) => {
            const bytes = await deps.readFile(path);
            if (!bytes) return null;
            const image = await normalizePosterForQa(bytes, "poster-under-review.jpg");
            if (!image) return null;
            return evaluatePoster({
              ...ctx,
              runtime: deps.runtime,
              runModel: deps.runModel,
              image,
              botId: deps.botId,
              spaceId: deps.spaceId,
              userId: deps.userId,
              traceId: deps.traceId,
              signal: deps.signal,
            });
          },
          repair: ({ originalPath: anchorPath, prompt }) =>
            deps.generateRepair({ anchorPath, prompt }),
        },
      );
    } catch {
      return { status: "unchecked", original: null, keepRepaired: false };
    }
  };
}
