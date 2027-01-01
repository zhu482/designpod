import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type {
  DesignSystemAsset,
  DesignSystemDepth,
} from "@designpod/canvas-contracts/design-system";
import {
  buildWebReferenceCraftBrief,
  deriveWebAntiPatternRedLines,
} from "@designpod/studio-engine/inspiration/web-grounding-core";
import type {
  DeckReadingMode,
  HydratedInspirationReference,
  L3QaProfile,
  LoomImageGeneratorCallback,
  ReferenceFidelityTarget,
  WebpageAuditIssue,
  WebpageTrack,
} from "@designpod/studio-engine/web-design";
import {
  auditAppUiStaticSignals,
  auditRenderedPresentationHtml,
  auditRenderedWebpageHtml,
  classifyWebEntryChannel,
  detectAppViewport,
  postProcessGeneratedWebpageHtml,
} from "@designpod/studio-engine/web-design";
import { runArtifactAudit } from "./artifact-audit-runner.js";
import {
  extractSingleSlideParts,
  extractTopLevelSlideSections,
  replaceSingleSlideInDeckHtml,
} from "./deck-slide-authoring.js";
import { groupDeckDefectsBySlide, runPerSlideIsolatedDeckRepair } from "./deck-slide-repair.js";
import type { StagedExistingAsset } from "./design-packet.js";
import { normalizeReferenceImagesForL4Stream } from "./l4-media-orchestrator.js";
import type { SlideOutline } from "./slide-outline.js";
import type { ArtifactEditMode } from "./surgical-patch.js";
import {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  extractPreservedImageUrlsFromHtml,
  extractRootCssVarsSummary,
  extractWebpageTargetSlice,
  parseSurgicalPatchBlocks,
  resolveTargetPresentationSlideNumber,
  SURGICAL_PATCH_INSTRUCTIONS,
  shouldUseSurgicalPatch,
} from "./surgical-patch.js";
import type { VisualEvaluationResult } from "./visual-evaluator.js";
import { buildVisualRepairPrompt, evaluateRenderedArtifactVisually } from "./visual-evaluator.js";
import { loadLocalImageFileBytes } from "./visual-tool-results.js";

export {
  type CanvasThumbnailSeedStore,
  seedCanvasThumbnailCacheFromAuditShot,
} from "./artifact-audit-runner.js";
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
  extractWebpageTargetSlice,
  parseSurgicalPatchBlocks,
  resolveTargetPresentationSlideNumber,
  SURGICAL_PATCH_INSTRUCTIONS,
  shouldUseSurgicalPatch,
} from "./surgical-patch.js";
export type { VisualEvaluationResult } from "./visual-evaluator.js";
export { buildVisualRepairPrompt, evaluateRenderedArtifactVisually } from "./visual-evaluator.js";

/**
 * Hard 60fps runtime performance redlines decoupled from subjective visual review:
 * even when `enableSubjectiveVisualReview` is false, hitting one of these deterministic traps
 * triggers a targeted surgical repair pass so runtime jank never slips through silently.
 */
export const HARD_PERF_GATE_CODES: ReadonlySet<WebpageAuditIssue["code"]> = new Set([
  "perf-unpaused-raf-loop",
  "perf-layout-thrash-anim",
  "perf-bloated-dom",
]);

/**
 * Strict allowlist of purely markup-localizable webpage defects safe for single-block slice isolation.
 * CSS/script/layout/global issues (e.g. `slop-gradient-text`, `low-contrast-text`, `text-overlap`,
 * `runtime-js-error`, `perf-*`) stay on full-document surgical patch so `<style>` / `<script>` and
 * sibling sections remain reachable.
 */
const LOCALIZABLE_MARKUP_DEFECT_CODES: ReadonlySet<WebpageAuditIssue["code"]> = new Set([
  "broken-image",
  "placeholder-text",
  "slop-emoji-chrome",
  "slop-fake-pulse-dot",
  "slop-invented-metrics",
  "slop-bilingual-leakage",
  "slop-large-inline-svg",
  "unhydrated-icon",
]);

/** High-signal typography & layout warnings that warrant webpage polish when subjective review is enabled. */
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
  "perf-background-fixed",
  "perf-heavy-filter-or-blur",
  "perf-layout-thrash-anim",
  "perf-unpaused-raf-loop",
  "perf-bloated-dom",
  "app-missing-surface-attr",
  "app-native-select-chrome",
]);

/** Route A (full DESIGN.md) honors authored weights & card grids; only engineering/perf/legibility warnings trigger repair. */
const ROUTE_A_STYLE_OPINION_WARNINGS: ReadonlySet<WebpageAuditIssue["code"]> = new Set([
  "slop-heavy-weight-overuse",
  "slop-heavy-display-num",
  "slop-boxed-groups",
  "slop-filled-card-wall",
]);

export interface L5RepairRegressionCheckResult {
  readonly accepted: boolean;
  readonly reason?:
    | "unchanged"
    | "lost-embedded-asset"
    | "dropped-native-scripts"
    | "collapsed-sections"
    | "blocking-errors-increased"
    | "post-audit-failed"
    | undefined;
}

/**
 * Triple Anti-Regression Guard for L5 surgical repairs:
 * 1. Zero asset loss (images, videos, personal library assets all preserved),
 * 2. Zero structural destruction (never wipes native `<script>` motion blocks or collapses `<section>` acts),
 * 3. Blocking DOM errors must not increase after repair.
 */
export function evaluateL5RepairRegressionGuard(input: {
  readonly beforeHtml: string;
  readonly afterHtml: string;
  readonly embeddedAssetUrls: readonly string[];
  readonly beforeBlockingCount: number;
  readonly afterBlockingCount?: number | undefined;
}): L5RepairRegressionCheckResult {
  if (!input.afterHtml || input.afterHtml === input.beforeHtml) {
    return { accepted: false, reason: "unchanged" };
  }

  // Guard 1: Zero asset loss (images + videos + personal library assets)
  const lostAsset = input.embeddedAssetUrls.some(
    (url) => Boolean(url) && input.beforeHtml.includes(url) && !input.afterHtml.includes(url),
  );
  if (lostAsset) {
    return { accepted: false, reason: "lost-embedded-asset" };
  }

  // Guard 2a: Zero native script wipeout (ignore injected dp:lifecycle shim so authored scripts stay protected)
  const LIFECYCLE_SHIM_RE =
    /<script\b[^>]*\bdata-loom-lifecycle-shim\s*=[^>]*>[\s\S]*?<\/script>/gi;
  const SUBSTANTIVE_SCRIPT_RE = /<script\b[^>]*>[\s\S]{25,}<\/script>/i;
  const beforeAuthoredHtml = input.beforeHtml.replace(LIFECYCLE_SHIM_RE, "");
  const afterAuthoredHtml = input.afterHtml.replace(LIFECYCLE_SHIM_RE, "");
  if (
    SUBSTANTIVE_SCRIPT_RE.test(beforeAuthoredHtml) &&
    !SUBSTANTIVE_SCRIPT_RE.test(afterAuthoredHtml)
  ) {
    return { accepted: false, reason: "dropped-native-scripts" };
  }

  // Guard 2b: Zero section act collapse (when page has >=3 sections, keep at least 65%)
  const beforeSections = (input.beforeHtml.match(/<section\b/gi) ?? []).length;
  if (beforeSections >= 3) {
    const afterSections = (input.afterHtml.match(/<section\b/gi) ?? []).length;
    if (afterSections < Math.ceil(beforeSections * 0.65)) {
      return { accepted: false, reason: "collapsed-sections" };
    }
  }

  // Guard 3: Blocking errors never increase
  if (
    typeof input.afterBlockingCount === "number" &&
    input.afterBlockingCount > input.beforeBlockingCount
  ) {
    return { accepted: false, reason: "blocking-errors-increased" };
  }

  return { accepted: true };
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
  readonly designSystemDepth?: DesignSystemDepth | undefined;
  readonly qaProfile?: L3QaProfile | undefined;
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
  /**
   * Opt-in subjective LLM visual critique (default `false`).
   * By default L5 runs strictly as a fast deterministic P0 blocking-error gate (broken images,
   * severe overflow/overlap, unreadable contrast) with 0 LLM calls when clean.
   */
  readonly enableSubjectiveVisualReview?: boolean | undefined;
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
 * Converged L5 Post-Render Quality Gate shared by main-chat and canvas-card generation:
 *   1. Deterministic headless render audit (Playwright DOM/layout measurement): detects objective
 *      P0 blocking defects (broken images, overflow/clipping, text overlap, unreadable contrast).
 *   2. When 0 P0 defects exist (and subjective review is not explicitly requested), exits
 *      immediately with 0 LLM calls — preserving the initial high-craft output untouched.
 *   3. When objective P0 defects exist, runs at most ONE targeted surgical repair pass (per-slide
 *      isolated for PPT decks; minimal <<<SEARCH/===>>>REPLACE patch for webpages) and accepts it
 *      ONLY if blocking defects strictly decrease with zero asset/script/section regression.
 */
export async function auditAndPolishRenderedArtifact(
  input: AuditAndPolishArtifactInput,
): Promise<AuditAndPolishArtifactResult> {
  const signal = input.signal ?? new AbortController().signal;
  const embeddedAssetUrls = input.embeddedAssetUrls ?? [];
  const isV7FullSpec = Boolean(
    input.designSystemMarkdown &&
      /^schema:\s*["']?loom\.design-system\/v7["']?/im.test(input.designSystemMarkdown),
  );
  const effectiveQaProfile: L3QaProfile | undefined =
    input.qaProfile ??
    (input.format === "webpage" && input.designSystemDepth === "full"
      ? {
          route: "A1-full-site",
          preserveNativeMotion: true,
          verifyReferenceFidelity: isV7FullSpec,
          sectionOnly: false,
        }
      : input.format === "webpage"
        ? {
            route: "B1-visual-site",
            preserveNativeMotion: false,
            verifyReferenceFidelity: true,
            sectionOnly: false,
          }
        : undefined);
  const isRouteAFull = Boolean(
    effectiveQaProfile &&
      (effectiveQaProfile.route === "A1-full-site" ||
        effectiveQaProfile.route === "A2-full-section" ||
        effectiveQaProfile.preserveNativeMotion),
  );
  // Honor explicit `verifyReferenceFidelity === false` (legacy V6 text-only specs);
  // V7.7 full specs & Route B pass crisp captured keyframes into Visual QA for craft/spacing/collision audit.
  const suppressReferenceImages = Boolean(
    effectiveQaProfile && effectiveQaProfile.verifyReferenceFidelity === false,
  );
  const rawReferenceImages = suppressReferenceImages ? [] : (input.referenceImages ?? []);
  const referenceCompareImages =
    rawReferenceImages.length > 0
      ? await normalizeReferenceImagesForL4Stream(rawReferenceImages, isV7FullSpec ? 4 : 2, {
          maxEdge: 1024,
        })
      : [];

  await input.onPhase?.("auditing");

  const isAppUi =
    input.format === "webpage" &&
    (Boolean(effectiveQaProfile?.isAppUi) ||
      (input.webpageTrack !== undefined && input.webpageTrack !== "c-side-showcase") ||
      classifyWebEntryChannel(input.userPrompt, input.title).isAppUi);
  const isMobileApp =
    isAppUi &&
    (effectiveQaProfile?.appViewport === "mobile" ||
      detectAppViewport(input.userPrompt, input.title) === "mobile");

  const auditArgs = {
    format: input.format,
    cardKey: input.cardId,
    workspacePath: input.workspacePath,
    referenceFidelityTarget: input.referenceFidelityTarget,
    deckMode: input.deckMode,
    ...(input.designSystemMarkdown ? { designSystemMarkdown: input.designSystemMarkdown } : {}),
    slideOutline: input.slideOutline,
    ...(isMobileApp ? { isMobileApp: true } : {}),
  } as const;
  const runFullAudit = async (htmlToAudit: string, cardKey: string) => {
    const raw = await runArtifactAudit({ ...auditArgs, cardKey, html: htmlToAudit });
    if (!isAppUi) return raw;
    const extraAppIssues = auditAppUiStaticSignals(htmlToAudit, {
      isAppUi: true,
      isMobileApp,
    }).filter((iss) => !raw.issues.some((existing) => existing.code === iss.code));
    return extraAppIssues.length > 0 ? { ...raw, issues: [...raw.issues, ...extraAppIssues] } : raw;
  };
  const before = await runFullAudit(input.html, input.cardId);
  const renderedScreenshots = [...before.screenshots];

  const enableSubjectiveReview = Boolean(input.enableSubjectiveVisualReview);
  let visualReview: VisualEvaluationResult | undefined;
  if (enableSubjectiveReview && renderedScreenshots.length > 0 && !signal.aborted) {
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
      ...(effectiveQaProfile ? { qaProfile: effectiveQaProfile } : {}),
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
  const hardPerfIssues =
    input.format === "webpage"
      ? before.issues.filter((issue) => HARD_PERF_GATE_CODES.has(issue.code))
      : [];
  const actionableWarnings =
    enableSubjectiveReview && input.format === "webpage"
      ? before.issues.filter(
          (issue) =>
            issue.severity === "warning" &&
            !HARD_PERF_GATE_CODES.has(issue.code) &&
            ACTIONABLE_WEBPAGE_CRAFT_WARNINGS.has(issue.code) &&
            !(isRouteAFull && ROUTE_A_STYLE_OPINION_WARNINGS.has(issue.code)),
        )
      : [];
  const warningTriggeredRepair =
    enableSubjectiveReview && input.format === "webpage" && actionableWarnings.length >= 2;
  const repairWarningIssues = [
    ...hardPerfIssues,
    ...(warningTriggeredRepair || enableSubjectiveReview ? actionableWarnings : []),
  ];
  const defectCount =
    blockingErrors.length +
    hardPerfIssues.length +
    (visualReview && !visualReview.skipped ? visualReview.topFixes.length : 0) +
    (warningTriggeredRepair ? actionableWarnings.length : 0);
  const needsRepair =
    blockingErrors.length > 0 ||
    hardPerfIssues.length > 0 ||
    warningTriggeredRepair ||
    Boolean(visualReview && !visualReview.skipped && !visualReview.passed);

  let finalHtml = input.html;
  let repaired = false;
  let finalAnchorShot = before.primaryShotPath;
  let finalBlockingErrors: readonly WebpageAuditIssue[] = blockingErrors;

  if (needsRepair && !signal.aborted) {
    await input.onPhase?.("polishing");

    const deckSlideCount =
      input.format === "presentation" ? extractTopLevelSlideSections(input.html).length : 0;
    const groupedDeckDefects =
      input.format === "presentation" && deckSlideCount >= 2
        ? groupDeckDefectsBySlide(blockingErrors, visualReview)
        : undefined;

    let repairedHtml: string | null = null;
    let isolatedPreRepairBySlide: ReadonlyMap<number, string> | undefined;
    let isolatedRepairedSlides: readonly number[] = [];

    if (groupedDeckDefects && groupedDeckDefects.bySlide.size > 0) {
      // L5 Per-Slide Isolated Parallel Repair: touch ONLY flawed slides; passing slides stay byte-for-byte intact.
      const isolated = await runPerSlideIsolatedDeckRepair({
        runtime: input.runtime,
        runModel: input.runModel,
        botId: input.botId,
        spaceId: input.spaceId,
        userId: input.userId,
        ...(input.traceId ? { traceId: input.traceId } : {}),
        signal,
        html: input.html,
        defectsBySlide: groupedDeckDefects.bySlide,
        screenshots: renderedScreenshots,
        ...(referenceCompareImages[0] ? { referenceImage: referenceCompareImages[0] } : {}),
        embeddedAssetUrls,
        ...(visualReview?.keep ? { keepNotes: visualReview.keep } : {}),
      });
      if (isolated.repairedSlides.length > 0 && isolated.html !== input.html) {
        repairedHtml = isolated.html;
        isolatedPreRepairBySlide = isolated.preRepairHtmlBySlide;
        isolatedRepairedSlides = isolated.repairedSlides;
      }
    }

    if (!repairedHtml) {
      const repairImages: AgentInputImage[] = [
        ...referenceCompareImages.slice(0, 1),
        ...renderedScreenshots,
      ];
      // Isolate webpage repair strictly to one semantic block ONLY when:
      // 1. Every active deterministic defect code is in the strict markup-only allowlist, AND
      // 2. Every active defect/topFix message resolves to the EXACT SAME single semantic block.
      // Otherwise fall back to full-document surgical patch so `<style>`, `<script>`, and sibling
      // broken sections remain cleanly patchable.
      const activeDefectCodes = [
        ...blockingErrors.map((i) => i.code),
        ...repairWarningIssues.map((i) => i.code),
      ];
      const allCodesLocalizable =
        activeDefectCodes.length > 0 &&
        activeDefectCodes.every((code) => LOCALIZABLE_MARKUP_DEFECT_CODES.has(code));
      const activeDefectMessages = [
        ...blockingErrors.map((i) => i.message),
        ...repairWarningIssues.map((i) => i.message),
        ...(visualReview && !visualReview.passed ? visualReview.topFixes : []),
      ].filter((m) => m.trim().length > 0);
      let isolatedWebpageSlice: ReturnType<typeof extractWebpageTargetSlice> = null;
      if (input.format === "webpage" && allCodesLocalizable && activeDefectMessages.length > 0) {
        const slices = activeDefectMessages.map((msg) =>
          extractWebpageTargetSlice(input.html, msg),
        );
        const first = slices[0] ?? null;
        if (
          first &&
          slices.every(
            (s) => s !== null && s.sliceStart === first.sliceStart && s.sliceEnd === first.sliceEnd,
          )
        ) {
          isolatedWebpageSlice = first;
        }
      }

      const repairPrompt = buildVisualRepairPrompt({
        html: isolatedWebpageSlice ? isolatedWebpageSlice.slice : input.html,
        format: input.format,
        ...(effectiveQaProfile ? { qaProfile: effectiveQaProfile } : {}),
        blockingIssues: blockingErrors,
        ...(repairWarningIssues.length > 0 ? { warningIssues: repairWarningIssues } : {}),
        visualReview,
        ...(input.referenceCraftChecklist
          ? { referenceCraftChecklist: input.referenceCraftChecklist }
          : {}),
        hasReferenceImages: referenceCompareImages.length > 0,
        embeddedAssetUrls,
        ...(isolatedWebpageSlice
          ? {
              isolatedSliceLabel: isolatedWebpageSlice.label,
              headCssSummary: isolatedWebpageSlice.headCssSummary,
            }
          : {}),
      });

      const repairChunks: string[] = [];
      let repairDone: string | undefined;
      const repairRunId = `loom-artifact-repair-${randomUUID()}`;
      for await (const event of input.runtime.run(
        {
          botId: input.botId,
          threadId: repairRunId,
          runId: repairRunId,
          model: input.runModel,
          instructions: SURGICAL_PATCH_INSTRUCTIONS,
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
      if (repairBlocks.length > 0) {
        if (isolatedWebpageSlice) {
          const patchedSlice = applySurgicalPatches(
            isolatedWebpageSlice.slice,
            repairBlocks,
            "webpage",
          );
          if (patchedSlice.appliedCount > 0 && patchedSlice.changed) {
            repairedHtml =
              input.html.slice(0, isolatedWebpageSlice.sliceStart) +
              patchedSlice.content +
              input.html.slice(isolatedWebpageSlice.sliceEnd);
          }
        } else {
          const patched = applySurgicalPatches(input.html, repairBlocks, input.format);
          if (patched.appliedCount > 0 && patched.changed) {
            repairedHtml = patched.content;
          }
        }
      }
      // Never accept an ungrounded full-document rewrite dump inside L5 repair.
    }

    if (repairedHtml) {
      let polishedBody =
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

      const preAuditGuard = evaluateL5RepairRegressionGuard({
        beforeHtml: input.html,
        afterHtml: polishedBody,
        embeddedAssetUrls,
        beforeBlockingCount: blockingErrors.length,
      });
      let postAuditBlockingErrors: readonly WebpageAuditIssue[] | undefined;
      let finalGuard = preAuditGuard;
      if (preAuditGuard.accepted) {
        // Use a distinct screenshot key so a rejected post-repair audit never overwrites v1's anchor PNG.
        let after = await runFullAudit(polishedBody, `${input.cardId}-after`).catch(
          () => undefined,
        );
        let afterBlocking = after?.issues.filter((issue) => issue.severity === "error") ?? [];

        // Per-slide selective rollback: if one repaired slide introduced more blocking errors
        // while sibling repaired slides improved, roll back ONLY the regressed slide.
        let rollbackRecheckFailed = false;
        if (after && isolatedPreRepairBySlide && isolatedRepairedSlides.length > 0) {
          let rolledBackAny = false;
          for (const slideNum of isolatedRepairedSlides) {
            const beforeCount = blockingErrors.filter((i) => i.slideIndex === slideNum).length;
            const afterCount = afterBlocking.filter((i) => i.slideIndex === slideNum).length;
            if (afterCount > beforeCount) {
              const prevSlide = isolatedPreRepairBySlide.get(slideNum);
              if (prevSlide) {
                const reverted = replaceSingleSlideInDeckHtml(polishedBody, slideNum, prevSlide);
                if (reverted.replaced) {
                  polishedBody = reverted.html;
                  rolledBackAny = true;
                }
              }
            }
          }
          if (rolledBackAny) {
            const recheck = await runFullAudit(polishedBody, `${input.cardId}-recheck`).catch(
              () => undefined,
            );
            if (recheck) {
              after = recheck;
              afterBlocking = recheck.issues.filter((issue) => issue.severity === "error");
            } else {
              rollbackRecheckFailed = true;
            }
          }
        }

        if (!after || rollbackRecheckFailed) {
          // Never blindly commit unverified HTML or stamp v1's screenshot onto v2 when re-audit fails.
          finalGuard = { accepted: false, reason: "post-audit-failed" };
        } else {
          finalGuard = evaluateL5RepairRegressionGuard({
            beforeHtml: input.html,
            afterHtml: polishedBody,
            embeddedAssetUrls,
            beforeBlockingCount: blockingErrors.length,
            afterBlockingCount: afterBlocking.length,
          });
          // In deterministic P0 + hard-perf gate mode, only accept a repair that strictly reduced
          // blocking P0 + hard perf gate defects without increasing blocking errors.
          // Even in subjective review mode, never allow hard 60fps perf violations to regress.
          const beforeDeterministicCount = blockingErrors.length + hardPerfIssues.length;
          const afterHardPerf =
            input.format === "webpage"
              ? after.issues.filter((issue) => HARD_PERF_GATE_CODES.has(issue.code))
              : [];
          const afterDeterministicCount = afterBlocking.length + afterHardPerf.length;
          const perfNonRegressing = afterHardPerf.length <= hardPerfIssues.length;
          const strictlyImprovedP0 =
            perfNonRegressing &&
            (enableSubjectiveReview ||
              beforeDeterministicCount === 0 ||
              (afterBlocking.length <= blockingErrors.length &&
                afterDeterministicCount < beforeDeterministicCount));
          if (finalGuard.accepted && strictlyImprovedP0) {
            postAuditBlockingErrors = afterBlocking;
            finalAnchorShot = after.primaryShotPath;
          } else if (!strictlyImprovedP0) {
            finalGuard = { accepted: false, reason: "blocking-errors-increased" };
          }
        }
      }

      if (finalGuard.accepted) {
        finalHtml = polishedBody;
        repaired = true;
        if (postAuditBlockingErrors !== undefined) {
          finalBlockingErrors = postAuditBlockingErrors;
        }
      }
    }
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

export interface ReferenceFidelityContext {
  readonly referenceCraftBrief?: string;
  readonly referenceCraftChecklist?: string;
  readonly referenceFidelityTarget?: ReferenceFidelityTarget;
}

/**
 * Shared reference craft brief & fidelity target builder used by BOTH Main Chat and Canvas Card
 * artifact generators so both entrypoints honor identical visual craft rules and anti-patterns.
 */
export function buildReferenceFidelityContext(input: {
  readonly designSystemAsset?: DesignSystemAsset;
  readonly explicitInspirationRefs?: readonly HydratedInspirationReference[];
  readonly hydratedRefs?: readonly HydratedInspirationReference[];
  readonly fallbackTitle: string;
}): ReferenceFidelityContext {
  const rawPrimaryTax =
    input.designSystemAsset?.taxonomy ??
    input.explicitInspirationRefs?.[0]?.ref.taxonomy ??
    input.hydratedRefs?.[0]?.ref.taxonomy;
  const primaryRefTaxonomy =
    rawPrimaryTax && (rawPrimaryTax.kind === "web" || rawPrimaryTax.kind === "design-system")
      ? rawPrimaryTax
      : undefined;
  if (!primaryRefTaxonomy) return {};

  const primaryRefTitle =
    input.designSystemAsset?.name ??
    input.explicitInspirationRefs?.[0]?.ref.title ??
    input.hydratedRefs?.[0]?.ref.title ??
    input.fallbackTitle;
  const referenceCraftBrief = buildWebReferenceCraftBrief(
    {
      title: primaryRefTitle,
      scope: primaryRefTaxonomy.surfaceScope === "section-module" ? "module" : "full-site",
      category: primaryRefTaxonomy.pageType ?? "",
      styles: [...primaryRefTaxonomy.style],
      description: primaryRefTaxonomy.visualSummary ?? input.designSystemAsset?.description ?? "",
      ...(input.designSystemAsset?.liveUrl ? { liveUrl: input.designSystemAsset.liveUrl } : {}),
      taxonomy: primaryRefTaxonomy,
    },
    { hasBoundDesignSystem: Boolean(input.designSystemAsset) },
  );
  const referenceRedLines = deriveWebAntiPatternRedLines(primaryRefTaxonomy);
  const referenceCraftChecklist =
    [
      referenceCraftBrief,
      referenceRedLines.length > 0 ? `反模式红线：${referenceRedLines.join("；")}` : undefined,
    ]
      .filter(Boolean)
      .join("\n")
      .trim() || undefined;
  const tone =
    primaryRefTaxonomy.tone === "light" || primaryRefTaxonomy.tone === "dark"
      ? primaryRefTaxonomy.tone
      : undefined;
  const fontStyle = primaryRefTaxonomy.fontStyle;
  const surfaceCraft = primaryRefTaxonomy.surfaceCraft;
  const surfaceScope = primaryRefTaxonomy.surfaceScope;
  const referenceFidelityTarget: ReferenceFidelityTarget | undefined =
    tone || fontStyle || surfaceCraft || surfaceScope
      ? {
          referenceName: primaryRefTitle,
          ...(tone ? { tone } : {}),
          ...(fontStyle ? { fontStyle } : {}),
          ...(surfaceCraft ? { surfaceCraft } : {}),
          ...(surfaceScope ? { surfaceScope } : {}),
        }
      : undefined;
  return {
    ...(referenceCraftBrief ? { referenceCraftBrief } : {}),
    ...(referenceCraftChecklist ? { referenceCraftChecklist } : {}),
    ...(referenceFidelityTarget ? { referenceFidelityTarget } : {}),
  };
}

export interface RunSurgicalArtifactPatchInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly signal?: AbortSignal;
  readonly format: "webpage" | "presentation" | "document";
  readonly cardId: string;
  readonly existingContent: string;
  readonly prompt: string;
  readonly editMode?: ArtifactEditMode;
  readonly targetSelector?: string;
  readonly designBriefText?: string;
  readonly projectConstitutionBlock?: string;
  readonly designSystemMarkdown?: string;
  readonly referenceCraftChecklist?: string;
  readonly workspacePath?: string;
  readonly modelSeesImages?: boolean;
  readonly referenceImages?: readonly AgentInputImage[];
  readonly existingAssets?: readonly StagedExistingAsset[];
  readonly preserveExistingImages?: boolean;
  readonly onActivity?: () => void;
}

export interface RunSurgicalArtifactPatchResult {
  readonly content: string | null;
  readonly usedSurgicalPatch: boolean;
  readonly appliedCount: number;
  readonly preservedExistingImageUrls: readonly string[];
  readonly targetSlideNumber?: number | undefined;
  readonly failureReason?: string | undefined;
}

/**
 * Shared visually-grounded surgical patch pass for existing webpages, decks, and documents.
 * Isolates edits to the exact target PPT slide or webpage semantic section whenever possible,
 * retries once with concrete mismatch feedback, guards against dropping existing image URLs,
 * and NEVER silently replaces the full document with a degraded rewrite.
 */
export async function runSurgicalArtifactPatch(
  input: RunSurgicalArtifactPatchInput,
): Promise<RunSurgicalArtifactPatchResult> {
  const preservedExistingImageUrls =
    input.format !== "document" ? extractPreservedImageUrlsFromHtml(input.existingContent) : [];
  const shouldPreserve =
    (input.preserveExistingImages ?? true) && preservedExistingImageUrls.length > 0;

  if (
    !shouldUseSurgicalPatch({
      existingContent: input.existingContent,
      editMode: input.editMode,
      prompt: input.prompt,
      targetSelector: input.targetSelector,
      format: input.format,
    })
  ) {
    return {
      content: null,
      usedSurgicalPatch: false,
      appliedCount: 0,
      preservedExistingImageUrls,
    };
  }

  // 1. Target isolation: slice ONLY the target slide (PPT) or target semantic block (webpage)
  // so untouched slides/sections stay physically locked and large 100KB+ decks never truncate.
  let targetSlideNumber: number | undefined;
  let scopedSource = input.existingContent;
  let scopedSliceNote: string | undefined;
  let headCssSummary: string | undefined;
  let webSliceBounds: { readonly start: number; readonly end: number } | undefined;

  if (input.format === "presentation") {
    const resolvedSlide = resolveTargetPresentationSlideNumber(
      input.existingContent,
      input.prompt,
      input.targetSelector,
    );
    if (resolvedSlide !== null) {
      const parts = extractSingleSlideParts(input.existingContent, resolvedSlide);
      if (parts) {
        targetSlideNumber = resolvedSlide;
        scopedSource = [
          parts.css ? `<style data-loom-slide-css="${resolvedSlide}">\n${parts.css}\n</style>` : "",
          parts.section,
        ]
          .filter(Boolean)
          .join("\n\n");
        headCssSummary = extractRootCssVarsSummary(input.existingContent) || undefined;
        scopedSliceNote = `当前已锁定只修改第 ${resolvedSlide} 页（其余页面已物理隔离，严禁改动）。请仅针对下方第 ${resolvedSlide} 页的源码输出最小 <<<SEARCH / === / >>>REPLACE 补丁。`;
      }
    }
  } else if (input.format === "webpage") {
    const webSlice = extractWebpageTargetSlice(
      input.existingContent,
      input.prompt,
      input.targetSelector,
    );
    if (webSlice) {
      scopedSource = webSlice.slice;
      webSliceBounds = { start: webSlice.sliceStart, end: webSlice.sliceEnd };
      headCssSummary = webSlice.headCssSummary || undefined;
      scopedSliceNote = `当前已锁定只修改目标 ${webSlice.label} 区块（其余页面区块已物理隔离，严禁改动）。请仅针对下方区块源码输出最小 <<<SEARCH / === / >>>REPLACE 补丁。`;
    }
  }

  const patchTurnImages: AgentInputImage[] = [];
  let hasCurrentPreviewImage = false;
  if (input.format !== "document" && input.modelSeesImages !== false && input.workspacePath) {
    const previewDir = path.join(input.workspacePath, ".loom", "previews");
    const slideShotName =
      targetSlideNumber && targetSlideNumber > 1
        ? `${input.cardId}-slide${targetSlideNumber}.png`
        : `${input.cardId}-slide1.png`;
    const currentShotPath = path.join(
      previewDir,
      input.format === "presentation" ? slideShotName : `${input.cardId}-desktop.png`,
    );
    let currentBytes = loadLocalImageFileBytes(currentShotPath);
    if (!currentBytes && !process.env.VITEST && (!targetSlideNumber || targetSlideNumber === 1)) {
      try {
        mkdirSync(previewDir, { recursive: true });
        if (input.format === "presentation") {
          await auditRenderedPresentationHtml(input.existingContent, {
            coverScreenshotPath: currentShotPath,
            baseDir: input.workspacePath,
          });
        } else {
          await auditRenderedWebpageHtml(input.existingContent, {
            desktopScreenshotPath: currentShotPath,
            checkMobile: false,
            checkTablet: false,
            baseDir: input.workspacePath,
          });
        }
        currentBytes = loadLocalImageFileBytes(currentShotPath);
      } catch {
        // Non-blocking: proceed with source + reference images if headless capture fails.
      }
    }
    if (currentBytes) {
      hasCurrentPreviewImage = true;
      patchTurnImages.push({
        name: "current-card-rendered.png",
        mimeType: "image/png",
        data: currentBytes,
      });
    }
  }
  for (const refImg of input.referenceImages ?? []) {
    patchTurnImages.push(refImg);
  }

  const splicePatchedScope = (patchedScope: string): string | null => {
    if (targetSlideNumber !== undefined) {
      const spliced = replaceSingleSlideInDeckHtml(
        input.existingContent,
        targetSlideNumber,
        patchedScope,
      );
      return spliced.replaced ? spliced.html : null;
    }
    if (webSliceBounds) {
      return `${input.existingContent.slice(0, webSliceBounds.start)}${patchedScope}${input.existingContent.slice(webSliceBounds.end)}`;
    }
    return patchedScope;
  };

  const hasLostPreservedImages = (candidateFull: string): boolean =>
    shouldPreserve &&
    preservedExistingImageUrls.some(
      (url) => input.existingContent.includes(url) && !candidateFull.includes(url),
    );

  let lastFailureReason = "No surgical patch blocks matched the target source.";
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (input.signal?.aborted) break;
    const patchPrompt = buildSurgicalPatchPrompt({
      format: input.format,
      existingContent: scopedSource,
      prompt: input.prompt,
      targetSelector: input.targetSelector,
      ...(scopedSliceNote ? { scopedSliceNote } : {}),
      ...(headCssSummary ? { headCssSummary } : {}),
      ...(attempt > 1 ? { retryFailureReason: lastFailureReason } : {}),
      designBriefText: input.designBriefText,
      projectConstitutionBlock: input.projectConstitutionBlock,
      designSystemMarkdown: input.designSystemMarkdown,
      referenceCraftChecklist: input.referenceCraftChecklist,
      hasCurrentPreviewImage,
      hasReferenceImages: (input.referenceImages?.length ?? 0) > 0,
      existingAssets: input.existingAssets,
      ...(preservedExistingImageUrls.length > 0
        ? { preservedImageUrls: preservedExistingImageUrls }
        : {}),
    });

    const patchRunId = `loom-artifact-patch-${randomUUID()}`;
    const patchChunks: string[] = [];
    let patchDone: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: patchRunId,
        runId: patchRunId,
        model: input.runModel,
        instructions: SURGICAL_PATCH_INSTRUCTIONS,
        prompt: patchPrompt,
        ...(input.modelSeesImages !== false && patchTurnImages.length > 0
          ? { currentTurnImages: patchTurnImages }
          : {}),
        history: [],
        tools: [],
        allowSilentEmpty: true,
        usageOperationKind: "answer",
      },
      {
        operationId: patchRunId,
        traceId: input.traceId ?? patchRunId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId: patchRunId,
        ...(input.signal ? { signal: input.signal } : {}),
      },
    )) {
      input.onActivity?.();
      if (event.type === "text" && event.text) {
        patchChunks.push(event.text);
      } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        patchDone = event.text;
      }
    }

    const patchRaw = patchChunks.join("").trim() ? patchChunks.join("") : (patchDone ?? "");
    const parsedBlocks = parseSurgicalPatchBlocks(patchRaw);
    if (parsedBlocks.length > 0) {
      const applied = applySurgicalPatches(scopedSource, parsedBlocks, input.format);
      if (applied.appliedCount > 0 && applied.changed) {
        const assembled = splicePatchedScope(applied.content);
        if (assembled && !hasLostPreservedImages(assembled)) {
          return {
            content: assembled,
            usedSurgicalPatch: true,
            appliedCount: applied.appliedCount,
            preservedExistingImageUrls,
            ...(targetSlideNumber !== undefined ? { targetSlideNumber } : {}),
          };
        }
        lastFailureReason = assembled
          ? "Patch accidentally removed an existing image URL; preserve every existing image src."
          : "Failed to splice patched slice back into the target document.";
      } else {
        lastFailureReason = applied.failureReason ?? "SEARCH block did not match target source.";
      }
      continue;
    }

    // For single-slide PPT isolation, if the model returned a clean replacement `<section>` for ONLY
    // that target slide, accept it atomically without touching any other slide.
    if (targetSlideNumber !== undefined && patchRaw && /<section\b/i.test(patchRaw)) {
      const spliced = replaceSingleSlideInDeckHtml(
        input.existingContent,
        targetSlideNumber,
        patchRaw,
      );
      if (
        spliced.replaced &&
        spliced.html !== input.existingContent &&
        !hasLostPreservedImages(spliced.html)
      ) {
        return {
          content: spliced.html,
          usedSurgicalPatch: true,
          appliedCount: 1,
          preservedExistingImageUrls,
          targetSlideNumber,
        };
      }
    }

    // For markdown documents only, allow a clean fenced markdown fallback.
    // For HTML webpages & PPT decks, NEVER silently overwrite the entire document on a failed patch.
    if (input.format === "document" && patchRaw) {
      const trimmed = patchRaw.trim();
      const fenced = trimmed.match(/^```(?:markdown|md|text|txt)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i);
      const inner = (fenced?.[1] ?? trimmed).trim();
      if (inner.length > 0) {
        return {
          content: inner,
          usedSurgicalPatch: false,
          appliedCount: 0,
          preservedExistingImageUrls,
        };
      }
    }

    lastFailureReason = "Output did not contain valid <<<SEARCH / === / >>>REPLACE blocks.";
  }

  return {
    content: null,
    usedSurgicalPatch: false,
    appliedCount: 0,
    preservedExistingImageUrls,
    ...(targetSlideNumber !== undefined ? { targetSlideNumber } : {}),
    failureReason: lastFailureReason,
  };
}
