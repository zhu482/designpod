import { randomUUID } from "node:crypto";
import type {
  DeckReadingMode,
  LoomImageGeneratorCallback,
  ReferenceFidelityTarget,
  WebpageAuditIssue,
  WebpageTrack,
} from "@designpod/studio-engine/web-design";
import {
  postProcessGeneratedWebpageHtml,
  shouldAttachAppUiCraft,
} from "@designpod/studio-engine/web-design";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { runArtifactAudit } from "./artifact-audit-runner.js";
import type { SlideOutline } from "./slide-outline.js";
import {
  applySurgicalPatches,
  parseSurgicalPatchBlocks,
  SURGICAL_PATCH_INSTRUCTIONS,
} from "./surgical-patch.js";
import type { VisualEvaluationResult } from "./visual-evaluator.js";
import { buildVisualRepairPrompt, evaluateRenderedArtifactVisually } from "./visual-evaluator.js";

export {
  formatProjectConstitutionPromptBlock,
  loadProjectConstitution,
  type ProjectConstitution,
  type ProjectConstitutionAnchorPreview,
  persistProjectAnchorPreview,
  persistProjectDesignSystemIfUnset,
} from "./project-constitution.js";
export {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  parseSurgicalPatchBlocks,
  SURGICAL_PATCH_INSTRUCTIONS,
} from "./surgical-patch.js";
export type { VisualEvaluationResult } from "./visual-evaluator.js";
export { buildVisualRepairPrompt, evaluateRenderedArtifactVisually } from "./visual-evaluator.js";

/** Decks get one extra merged repair round when blocking errors survive the first pass. */
const MAX_DECK_REPAIR_ROUNDS = 2;

const REFERENCE_FIDELITY_REWRITE_INSTRUCTIONS = [
  "You are an Apple Design Award / Figma Principal Visual Designer performing an optical-grade reference-fidelity polish on an HTML5 webpage/App with NO tools.",
  "Compare Image #1 (the Reference UI) against the rendered screenshot(s) and eliminate every 'CSS knockoff / imitation' flaw listed in the prompt:",
  "  - Liquid Glass: REPLACE thick uniform white borders (`border: 1px solid #fff`) with directional gradient-mask rims (`::before` linear-gradient 145deg from rgba(255,255,255,0.6) to 0.03 + mask-composite: exclude), make top preview mini-cards borderless fading into the background, and remove opaque dark gray dock boxes.",
  "  - Soft Aurora & Micro-Charts: Upgrade muddy desaturated washes into clean luminous pastel light (#C7F2D0 mint / #FFD4AE peach / #FAD9E5 blush blending smoothly into #FFFFFF), replace crude 4-arc Wi-Fi or jagged lines with layered translucent SVG curves + soft glow dots + rounded gradient bars, and replace any raw browser `<select>` dropdowns with minimal text/pill triggers.",
  "  - Typography Restraint: Recede micro-meta (axis ticks, units, timestamps, corner labels) to crisp 11-12px muted ink and keep CJK display headings/numbers at light-crisp 400-500 weight.",
  "Output ONLY the complete polished HTML5 document starting with <!DOCTYPE html> and ending with </html> (no markdown commentary).",
  'CRITICAL CONSTRAINTS: Preserve every existing embedded asset URL verbatim (`<img src="...">`), preserve interactive JS behavior cleanly, use `<i data-loom-icon="lucide:...">` for static icons (and static `<template>` for any JS-rendered icons), and keep 0px horizontal overflow.',
].join("\n");

/** High-signal typography & layout warnings that warrant webpage polish when 2+ co-occur. */
const ACTIONABLE_WEBPAGE_CRAFT_WARNINGS: ReadonlySet<WebpageAuditIssue["code"]> = new Set([
  "slop-heavy-weight-overuse",
  "slop-heavy-display-num",
  "slop-boxed-groups",
  "slop-filled-card-wall",
  "slop-deco-icon-circles",
  "wrapped-short-control",
  "body-too-small-or-wide",
  "multiple-primary-ctas",
  "non-tabular-numerals",
]);

function sliceHtmlDocument(text: string): string | null {
  const doctypeIdx = text.search(/<!doctype\s+html/i);
  const htmlStart = doctypeIdx >= 0 ? doctypeIdx : text.search(/<html[\s>]/i);
  if (htmlStart < 0) return null;
  const closeIdx = text.search(/<\/html>/i);
  return closeIdx >= 0 ? text.slice(htmlStart, closeIdx + "</html>".length).trim() : null;
}

function extractFallbackHtml(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenceRegex = /```(?:[a-z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenceRegex)) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    const doc = sliceHtmlDocument(inner);
    if (doc) return doc;
  }
  return sliceHtmlDocument(trimmed);
}

export interface AuditAndPolishArtifactInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly signal?: AbortSignal;
  readonly format: "webpage" | "presentation";
  readonly html: string;
  readonly title: string;
  readonly userPrompt: string;
  readonly cardId: string;
  readonly projectId?: string;
  readonly workspacePath?: string;
  readonly designBrief?: string;
  readonly designSystemName?: string;
  readonly designSystemMarkdown?: string;
  readonly webpageTrack?: WebpageTrack;
  readonly referenceFidelityTarget?: ReferenceFidelityTarget;
  readonly referenceCraftChecklist?: string;
  readonly referenceImages?: readonly AgentInputImage[];
  readonly embeddedAssetUrls?: readonly string[];
  readonly generateImage?: LoomImageGeneratorCallback;
  readonly imageStyleAnchor?: string;
  /** Frozen outline the deck was generated from; used to flag drift in page count, role and archetype. */
  readonly slideOutline?: SlideOutline;
  readonly deckMode?: DeckReadingMode;
  /** Internal: 1-based repair round for decks. */
  readonly repairRound?: number;
  readonly onPhase?: (phase: "auditing" | "polishing") => Promise<void> | void;
}

export interface AuditAndPolishArtifactResult {
  readonly html: string;
  readonly repaired: boolean;
  readonly passedWithoutRepair: boolean;
  readonly defectCount: number;
  readonly blockingErrors: readonly WebpageAuditIssue[];
  readonly visualReview?: VisualEvaluationResult;
  readonly anchorScreenshotPath?: string;
}

/**
 * Shared visual QA & surgical-polish loop used by BOTH main-chat artifact tools and
 * canvas-card direct background generation:
 *   1. Headless-render and audit. Webpages: desktop + mobile. Decks: EVERY slide is measured
 *      (overflow, clipping, overlap, type size, contrast, density) and representative slides are
 *      screenshotted.
 *   2. Run an independent visual evaluator on the real screenshots.
 *   3. When blocking issues or evaluator fixes exist, run one merged surgical repair pass with a
 *      regression guard (no lost embedded assets, no increase in blocking errors). Decks get at
 *      most one further round if blocking errors remain, each round starting from the better version.
 *   4. Report the rendered primary screenshot as the shared visual anchor.
 */
export async function auditAndPolishRenderedArtifact(
  input: AuditAndPolishArtifactInput,
): Promise<AuditAndPolishArtifactResult> {
  const signal = input.signal ?? new AbortController().signal;
  const embeddedAssetUrls = input.embeddedAssetUrls ?? [];
  const referenceCompareImages = input.referenceImages ?? [];
  const round = input.repairRound ?? 1;

  await input.onPhase?.("auditing");

  const isAppUi =
    input.format === "webpage" &&
    ((input.webpageTrack !== undefined && input.webpageTrack !== "c-side-showcase") ||
      shouldAttachAppUiCraft(input.userPrompt, input.title));
  const isMobileApp =
    isAppUi &&
    /(?:移动端|手机端|小程序|ios\b|android\b|mobile\s*(?:ui|app|screen)|390\s*[×x]\s*844|竖屏|伴侣\s*app|手机\s*app)/i.test(
      `${input.title}\n${input.userPrompt}`,
    );

  const auditArgs = {
    format: input.format,
    cardKey: input.cardId,
    workspacePath: input.workspacePath,
    referenceFidelityTarget: input.referenceFidelityTarget,
    deckMode: input.deckMode,
    slideOutline: input.slideOutline,
    ...(isMobileApp ? { isMobileApp: true } : {}),
  } as const;
  const before = await runArtifactAudit({ ...auditArgs, html: input.html });
  const renderedScreenshots = [...before.screenshots];

  let visualReview: VisualEvaluationResult | undefined;
  if (renderedScreenshots.length > 0 && !signal.aborted) {
    visualReview = await evaluateRenderedArtifactVisually({
      runtime: input.runtime,
      runModel: input.runModel,
      botId: input.botId,
      spaceId: input.spaceId,
      userId: input.userId,
      traceId: input.traceId,
      parentSignal: signal,
      format: input.format,
      isAppUi,
      title: input.title,
      userPrompt: input.userPrompt,
      designBrief: input.designBrief,
      designSystemName: input.designSystemName,
      ...(input.referenceCraftChecklist
        ? { referenceCraftChecklist: input.referenceCraftChecklist }
        : {}),
      ...(referenceCompareImages.length > 0 ? { referenceImages: referenceCompareImages } : {}),
      embeddedAssetUrls,
      deterministicIssues: before.issues,
      screenshots: renderedScreenshots,
    });
  }

  const blockingErrors = before.issues.filter((issue) => issue.severity === "error");
  const actionableWarnings =
    input.format === "webpage"
      ? before.issues.filter(
          (issue) =>
            issue.severity === "warning" && ACTIONABLE_WEBPAGE_CRAFT_WARNINGS.has(issue.code),
        )
      : [];
  const warningTriggeredRepair = input.format === "webpage" && actionableWarnings.length >= 2;
  const defectCount =
    blockingErrors.length +
    (visualReview && !visualReview.skipped ? visualReview.topFixes.length : 0) +
    (warningTriggeredRepair ? actionableWarnings.length : 0);
  const needsRepair =
    blockingErrors.length > 0 ||
    warningTriggeredRepair ||
    Boolean(visualReview && !visualReview.skipped && !visualReview.passed);

  let finalHtml = input.html;
  let repaired = false;
  let finalAnchorShot = before.primaryShotPath;
  let finalBlockingErrors: readonly WebpageAuditIssue[] = blockingErrors;

  if (needsRepair && !signal.aborted) {
    await input.onPhase?.("polishing");

    const repairImages: AgentInputImage[] = [
      ...referenceCompareImages.slice(0, 1),
      ...renderedScreenshots,
    ];
    const repairPrompt = buildVisualRepairPrompt({
      html: input.html,
      format: input.format,
      blockingIssues: blockingErrors,
      ...(actionableWarnings.length > 0 ? { warningIssues: actionableWarnings } : {}),
      visualReview,
      ...(input.referenceCraftChecklist
        ? { referenceCraftChecklist: input.referenceCraftChecklist }
        : {}),
      hasReferenceImages: referenceCompareImages.length > 0,
      embeddedAssetUrls,
    });

    const rewriteScoreCeiling = isAppUi ? 8.0 : 7.0;
    const useStructuralReferenceRewrite =
      input.format === "webpage" &&
      referenceCompareImages.length > 0 &&
      Boolean(visualReview && !visualReview.skipped && visualReview.score < rewriteScoreCeiling);

    const repairChunks: string[] = [];
    let repairDone: string | undefined;
    const repairRunId = `loom-artifact-repair-${randomUUID()}`;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: repairRunId,
        runId: repairRunId,
        model: input.runModel,
        instructions: useStructuralReferenceRewrite
          ? REFERENCE_FIDELITY_REWRITE_INSTRUCTIONS
          : SURGICAL_PATCH_INSTRUCTIONS,
        prompt: repairPrompt,
        ...(repairImages.length > 0 ? { currentTurnImages: repairImages } : {}),
        history: [],
        tools: [],
        allowSilentEmpty: true,
        usageOperationKind: "answer",
      },
      {
        operationId: repairRunId,
        traceId: input.traceId ?? repairRunId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId: repairRunId,
        signal,
      },
    )) {
      if (event.type === "text" && event.text) repairChunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        repairDone = event.text;
      }
    }

    const repairedRaw = repairChunks.join("").trim() || repairDone || "";
    const repairBlocks = parseSurgicalPatchBlocks(repairedRaw);
    let repairedHtml: string | null = null;
    if (repairBlocks.length > 0) {
      const patched = applySurgicalPatches(input.html, repairBlocks, input.format);
      if (patched.appliedCount > 0 && patched.changed) {
        repairedHtml = patched.content;
      }
    }
    if (!repairedHtml) {
      repairedHtml = extractFallbackHtml(repairedRaw);
    }

    if (repairedHtml) {
      const polishedBody =
        input.format === "webpage" || input.format === "presentation"
          ? (
              await postProcessGeneratedWebpageHtml(repairedHtml, {
                designSystemText: input.designSystemMarkdown,
                ...(input.format === "webpage" ? { track: input.webpageTrack } : {}),
                ...(input.generateImage ? { generateImage: input.generateImage } : {}),
                ...(input.imageStyleAnchor ? { imageStyleAnchor: input.imageStyleAnchor } : {}),
              }).catch(() => ({ html: repairedHtml }))
            ).html
          : repairedHtml;

      const lostEmbeddedAsset = embeddedAssetUrls.some(
        (url) => input.html.includes(url) && !polishedBody.includes(url),
      );
      let postAuditRegressed = false;
      let postAuditBlockingErrors: readonly WebpageAuditIssue[] | undefined;
      if (polishedBody !== input.html && !lostEmbeddedAsset) {
        const after = await runArtifactAudit({ ...auditArgs, html: polishedBody }).catch(
          () => undefined,
        );
        const afterBlocking = after?.issues.filter((issue) => issue.severity === "error") ?? [];
        if (after && afterBlocking.length > blockingErrors.length) {
          postAuditRegressed = true;
        } else if (after) {
          postAuditBlockingErrors = afterBlocking;
          if (after.primaryShotPath) finalAnchorShot = after.primaryShotPath;
        }
      }

      if (polishedBody !== input.html && !lostEmbeddedAsset && !postAuditRegressed) {
        finalHtml = polishedBody;
        repaired = true;
        if (postAuditBlockingErrors !== undefined) {
          finalBlockingErrors = postAuditBlockingErrors;
        }
      }
    }
  }

  // Decks: if blocking errors survive a successful repair, run one more merged round on the
  // repaired version. The regression guard above keeps each round from making things worse.
  if (
    input.format === "presentation" &&
    repaired &&
    finalBlockingErrors.length > 0 &&
    round < MAX_DECK_REPAIR_ROUNDS &&
    !signal.aborted
  ) {
    const next = await auditAndPolishRenderedArtifact({
      ...input,
      html: finalHtml,
      repairRound: round + 1,
    });
    return {
      html: next.html,
      repaired: true,
      passedWithoutRepair: false,
      defectCount: defectCount + next.defectCount,
      blockingErrors: next.blockingErrors,
      visualReview: next.visualReview ?? visualReview,
      anchorScreenshotPath: next.anchorScreenshotPath ?? finalAnchorShot,
    };
  }

  // Visual style inheritance is strictly explicit (canvas edges / explicit Design System cards),
  // so we never silently lock this card's screenshot as a hidden project-wide anchor.
  return {
    html: finalHtml,
    repaired,
    passedWithoutRepair: !needsRepair,
    defectCount,
    blockingErrors: finalBlockingErrors,
    visualReview,
    anchorScreenshotPath: finalAnchorShot,
  };
}
