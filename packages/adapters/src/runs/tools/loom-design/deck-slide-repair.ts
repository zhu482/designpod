/**
 * L5 Per-Slide Isolated Parallel Deck Repair & Atomic Per-Slide Regression Guard.
 *
 * Replaces whole-deck 40KB `SEARCH/REPLACE` repair for multi-slide decks so:
 * 1. Only flawed slides (typically 1–3 slides with P0/P1 defects) are sent to the repair LLM
 *    alongside ONLY that slide's 2–4KB HTML/CSS and its own 1280×720 rendered screenshot.
 * 2. Every passing slide remains byte-for-byte untouched (zero collateral damage, zero sliced `<svg>`).
 * 3. Each repaired slide passes an independent regression guard before atomic splicing; if one slide
 *    regresses (loses an image, breaks `<svg>`, drops `data-slide-*`), ONLY that slide rolls back.
 */

import { randomUUID } from "node:crypto";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { getLogger } from "@designpod/logging";
import type { WebpageAuditIssue } from "@designpod/studio-engine/web-design";
import {
  extractSharedHeadStyleForBatch,
  extractSingleSlideParts,
  extractTopLevelSlideSections,
  replaceSingleSlideInDeckHtml,
  stripMarkdownFencesForSlideFragment,
} from "./deck-slide-authoring.js";
import type { VisualEvaluationResult } from "./visual-evaluator.js";

const MAX_ISOLATED_REPAIR_SLIDES = 4;
const ISOLATED_REPAIR_CONCURRENCY = 3;

export interface SlideDefectBucket {
  readonly slideNumber: number;
  readonly blockingIssues: readonly WebpageAuditIssue[];
  readonly visualFixes: readonly string[];
}

export interface PerSlideGuardResult {
  readonly accepted: boolean;
  readonly reason?:
    | "empty-or-unchanged"
    | "missing-slide-section"
    | "lost-embedded-asset"
    | "unbalanced-svg"
    | "nested-section"
    | "missing-slide-root"
    | "blocking-errors-increased"
    | undefined;
}

const SLIDE_REF_RE = /(?:第\s*(\d+)\s*页|\b(?:P|Slide\s*)(\d+)\b)/i;

/** Groups deterministic blocking errors and multimodal evaluator `topFixes` by 1-based slide number. */
export function groupDeckDefectsBySlide(
  blockingIssues: readonly WebpageAuditIssue[],
  visualReview?: VisualEvaluationResult,
): {
  readonly bySlide: Map<number, SlideDefectBucket>;
  readonly unscopedFixes: readonly string[];
} {
  const issuesMap = new Map<number, WebpageAuditIssue[]>();
  const fixesMap = new Map<number, string[]>();
  const unscopedFixes: string[] = [];

  for (const issue of blockingIssues) {
    if (typeof issue.slideIndex === "number" && issue.slideIndex >= 1) {
      const list = issuesMap.get(issue.slideIndex) ?? [];
      list.push(issue);
      issuesMap.set(issue.slideIndex, list);
    }
  }

  if (visualReview && !visualReview.skipped && !visualReview.passed) {
    for (const fix of visualReview.topFixes) {
      const m = SLIDE_REF_RE.exec(fix);
      const rawNum = m?.[1] ?? m?.[2];
      const slideNum = rawNum ? Number.parseInt(rawNum, 10) : 0;
      if (Number.isFinite(slideNum) && slideNum >= 1) {
        const list = fixesMap.get(slideNum) ?? [];
        list.push(fix);
        fixesMap.set(slideNum, list);
      } else if (fix.trim()) {
        unscopedFixes.push(fix.trim());
      }
    }
  }

  const allSlideNums = new Set<number>([...issuesMap.keys(), ...fixesMap.keys()]);
  const ordered = [...allSlideNums].sort((a, b) => {
    const aErrs = issuesMap.get(a)?.length ?? 0;
    const bErrs = issuesMap.get(b)?.length ?? 0;
    return bErrs - aErrs || a - b;
  });

  const bySlide = new Map<number, SlideDefectBucket>();
  for (const num of ordered.slice(0, MAX_ISOLATED_REPAIR_SLIDES)) {
    bySlide.set(num, {
      slideNumber: num,
      blockingIssues: issuesMap.get(num) ?? [],
      visualFixes: fixesMap.get(num) ?? [],
    });
  }
  return { bySlide, unscopedFixes };
}

/** Validates a single repaired slide fragment before splicing it back into the deck. */
export function evaluatePerSlideRepairGuard(input: {
  readonly beforeSection: string;
  readonly afterRawOutput: string;
  readonly embeddedAssetUrls: readonly string[];
  readonly beforeSlideBlockingCount?: number | undefined;
  readonly afterSlideBlockingCount?: number | undefined;
}): PerSlideGuardResult {
  const cleaned = stripMarkdownFencesForSlideFragment(input.afterRawOutput);
  if (!cleaned) return { accepted: false, reason: "empty-or-unchanged" };

  const sections = extractTopLevelSlideSections(cleaned);
  const afterSection = sections[0];
  if (!afterSection) return { accepted: false, reason: "missing-slide-section" };
  if (afterSection.trim() === input.beforeSection.trim() && !/<style\b/i.test(cleaned)) {
    return { accepted: false, reason: "empty-or-unchanged" };
  }

  // Zero asset loss for any embedded image/asset present in this slide
  for (const url of input.embeddedAssetUrls) {
    if (url && input.beforeSection.includes(url) && !afterSection.includes(url)) {
      return { accepted: false, reason: "lost-embedded-asset" };
    }
  }

  // Balanced <svg> tags (prevents sliced SVG tags leaking raw <g>/<text>)
  const svgOpens = (afterSection.match(/<svg\b/gi) ?? []).length;
  const svgCloses = (afterSection.match(/<\/svg>/gi) ?? []).length;
  if (svgOpens !== svgCloses) {
    return { accepted: false, reason: "unbalanced-svg" };
  }

  // Zero nested <section> tags inside a slide
  const sectionOpens = (afterSection.match(/<section\b/gi) ?? []).length;
  if (sectionOpens !== 1) {
    return { accepted: false, reason: "nested-section" };
  }

  if (
    input.beforeSection.includes("data-loom-slide-root") &&
    !afterSection.includes("data-loom-slide-root")
  ) {
    return { accepted: false, reason: "missing-slide-root" };
  }

  if (
    typeof input.beforeSlideBlockingCount === "number" &&
    typeof input.afterSlideBlockingCount === "number" &&
    input.afterSlideBlockingCount > input.beforeSlideBlockingCount
  ) {
    return { accepted: false, reason: "blocking-errors-increased" };
  }

  return { accepted: true };
}

export const PER_SLIDE_REPAIR_INSTRUCTIONS = [
  "You are a Surgical Single-Slide Presentation Repair Specialist with NO tools.",
  "Fix ONLY the reported defects on the SINGLE 1280×720 slide provided, preserving its `data-slide-*` attributes, existing images, and visual strengths.",
  'Output ONLY `<style data-loom-slide-css="N">...</style>` (if slide CSS changes) followed immediately by the COMPLETE repaired `<section class="loom-slide" ...>...</section>`. No `<!DOCTYPE html>`, no `<html>`, no markdown prose.',
  "Rules: resolve overflow by tightening copy/spacing rather than shrinking body text below 14px; keep `<svg>` tags 100% balanced; isolate chart SVG rules to `svg[data-loom-chart]`/`svg[data-loom-diagram]` so icons stay 20–24px; never drop existing `<img src=...>` assets; keep >=200px bottom-right footer clearance.",
].join("\n");

function matchScreenshotForSlide(
  screenshots: readonly AgentInputImage[],
  slideNumber: number,
): AgentInputImage | undefined {
  const padded = String(slideNumber).padStart(2, "0");
  const exactRe = new RegExp(`slide[-_]?0?${slideNumber}\\b|slide[-_]?${padded}\\b`, "i");
  return screenshots.find((img) => exactRe.test(img.name));
}

export interface RunPerSlideIsolatedDeckRepairInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly signal?: AbortSignal;
  readonly html: string;
  readonly defectsBySlide: ReadonlyMap<number, SlideDefectBucket>;
  readonly screenshots: readonly AgentInputImage[];
  readonly referenceImage?: AgentInputImage | undefined;
  readonly embeddedAssetUrls: readonly string[];
  readonly keepNotes?: readonly string[] | undefined;
}

export interface PerSlideIsolatedDeckRepairResult {
  readonly html: string;
  readonly repairedSlides: readonly number[];
  readonly rejectedSlides: ReadonlyArray<{ readonly slideNumber: number; readonly reason: string }>;
  /** Map of slideNumber -> pre-repair section & css so post-audit rollback can revert a single slide. */
  readonly preRepairHtmlBySlide: ReadonlyMap<number, string>;
}

/**
 * Concurrently repairs ONLY the flagged slides in isolation and atomically splices each verified
 * slide back into the full deck HTML, leaving all healthy slides byte-for-byte untouched.
 */
export async function runPerSlideIsolatedDeckRepair(
  input: RunPerSlideIsolatedDeckRepairInput,
): Promise<PerSlideIsolatedDeckRepairResult> {
  const targets = [...input.defectsBySlide.values()];
  if (targets.length === 0 || input.signal?.aborted) {
    return {
      html: input.html,
      repairedSlides: [],
      rejectedSlides: [],
      preRepairHtmlBySlide: new Map(),
    };
  }

  const sharedCss = extractSharedHeadStyleForBatch(input.html).slice(0, 4_000);
  const repairedOutputs = new Map<number, string>();
  const rejectedSlides: Array<{ readonly slideNumber: number; readonly reason: string }> = [];
  const preRepairHtmlBySlide = new Map<number, string>();

  const repairOne = async (bucket: SlideDefectBucket): Promise<void> => {
    if (input.signal?.aborted) return;
    const parts = extractSingleSlideParts(input.html, bucket.slideNumber);
    if (!parts) {
      rejectedSlides.push({ slideNumber: bucket.slideNumber, reason: "slide-not-found" });
      return;
    }

    const defectLines = [
      ...bucket.blockingIssues.map((i) => `- [P0 ${i.code}] ${i.message}`),
      ...bucket.visualFixes.map((f) => `- [视觉修复] ${f}`),
    ];
    const prompt = [
      `【单页隔离精修 · 第 ${bucket.slideNumber} 页】`,
      "必须修复的问题清单：",
      ...defectLines,
      input.keepNotes && input.keepNotes.length > 0
        ? `请保留的视觉亮点：${input.keepNotes.join("；")}`
        : "",
      sharedCss ? `<shared-deck-css>\n${sharedCss}\n</shared-deck-css>` : "",
      parts.css
        ? `<current-slide-css slide="${bucket.slideNumber}">\n${parts.css}\n</current-slide-css>`
        : "",
      `<current-slide-html slide="${bucket.slideNumber}">\n${parts.section}\n</current-slide-html>`,
      `请直接输出修好后的 \`<style data-loom-slide-css="${bucket.slideNumber}">...</style>\`（如需修改样式）与完整 \`<section ...>...</section>\`。`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const turnImages: AgentInputImage[] = [];
    if (input.referenceImage) turnImages.push(input.referenceImage);
    const slideShot = matchScreenshotForSlide(input.screenshots, bucket.slideNumber);
    if (slideShot) turnImages.push(slideShot);

    const runId = `loom-slide-repair-p${bucket.slideNumber}-${randomUUID()}`;
    try {
      const chunks: string[] = [];
      let doneText: string | undefined;
      for await (const event of input.runtime.run(
        {
          botId: input.botId,
          threadId: runId,
          runId,
          model: input.runModel,
          instructions: PER_SLIDE_REPAIR_INSTRUCTIONS,
          prompt,
          ...(turnImages.length > 0 ? { currentTurnImages: turnImages } : {}),
          history: [],
          tools: [],
          allowSilentEmpty: true,
          usageOperationKind: "answer",
        },
        {
          operationId: runId,
          traceId: input.traceId ?? runId,
          spaceId: input.spaceId,
          userId: input.userId,
          botId: input.botId,
          runId,
          ...(input.signal ? { signal: input.signal } : {}),
        },
      )) {
        if (event.type === "text" && event.text) chunks.push(event.text);
        else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
          doneText = event.text;
        }
      }
      const raw = chunks.join("").trim() || (doneText ?? "").trim();
      const guard = evaluatePerSlideRepairGuard({
        beforeSection: parts.section,
        afterRawOutput: raw,
        embeddedAssetUrls: input.embeddedAssetUrls,
      });
      if (!guard.accepted) {
        rejectedSlides.push({
          slideNumber: bucket.slideNumber,
          reason: guard.reason ?? "rejected",
        });
        return;
      }
      preRepairHtmlBySlide.set(
        bucket.slideNumber,
        `${parts.css ? `<style data-loom-slide-css="${bucket.slideNumber}">\n${parts.css}\n</style>\n` : ""}${parts.section}`,
      );
      repairedOutputs.set(bucket.slideNumber, raw);
    } catch (err) {
      getLogger().warn("loom_deck_repair.per_slide_failed", {
        slideNumber: bucket.slideNumber,
        error: err instanceof Error ? err.message : String(err),
      });
      rejectedSlides.push({ slideNumber: bucket.slideNumber, reason: "runtime-error" });
    }
  };

  let cursor = 0;
  const workerCount = Math.min(ISOLATED_REPAIR_CONCURRENCY, targets.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < targets.length && !input.signal?.aborted) {
        const next = targets[cursor];
        cursor += 1;
        if (next) await repairOne(next);
      }
    }),
  );

  let nextHtml = input.html;
  const repairedSlides: number[] = [];
  for (const [slideNumber, raw] of [...repairedOutputs.entries()].sort((a, b) => a[0] - b[0])) {
    const spliced = replaceSingleSlideInDeckHtml(nextHtml, slideNumber, raw);
    if (spliced.replaced) {
      nextHtml = spliced.html;
      repairedSlides.push(slideNumber);
    } else {
      rejectedSlides.push({ slideNumber, reason: "splice-failed" });
    }
  }

  return {
    html: nextHtml,
    repairedSlides,
    rejectedSlides,
    preRepairHtmlBySlide,
  };
}
