import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { DesignSystemAsset, DesignSystemDepth } from "@designpod/canvas-contracts/design-system";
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
import { extractTopLevelSlideSections, replaceSingleSlideInDeckHtml } from "./deck-slide-authoring.js";
import {
  groupDeckDefectsBySlide,
  runPerSlideIsolatedDeckRepair,
} from "./deck-slide-repair.js";
import type { StagedExistingAsset } from "./design-packet.js";
import { normalizeReferenceImagesForL4Stream } from "./l4-media-orchestrator.js";
import type { SlideOutline } from "./slide-outline.js";
import type { ArtifactEditMode } from "./surgical-patch.js";
import {
  applySurgicalPatches,
  buildSurgicalPatchPrompt,
  extractPreservedImageUrlsFromHtml,
  parseSurgicalPatchBlocks,
  SURGICAL_PATCH_INSTRUCTIONS,
  shouldUseSurgicalPatch,
} from "./surgical-patch.js";
import type { VisualEvaluationResult } from "./visual-evaluator.js";
import { buildVisualRepairPrompt, evaluateRenderedArtifactVisually } from "./visual-evaluator.js";
import { loadLocalImageFileBytes } from "./visual-tool-results.js";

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
  "perf-background-fixed",
  "perf-heavy-filter-or-blur",
  "perf-layout-thrash-anim",
  "perf-unpaused-raf-loop",
  "perf-bloated-dom",
  "app-missing-surface-attr",
  "app-native-select-chrome",
]);

export interface L5RepairRegressionCheckResult {
  readonly accepted: boolean;
  readonly reason?:
    | "unchanged"
    | "lost-embedded-asset"
    | "dropped-native-scripts"
    | "collapsed-sections"
    | "blocking-errors-increased"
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

  // Guard 2a: Zero native script wipeout
  const SUBSTANTIVE_SCRIPT_RE = /<script\b[^>]*>[\s\S]{25,}<\/script>/i;
  if (SUBSTANTIVE_SCRIPT_RE.test(input.beforeHtml) && !SUBSTANTIVE_SCRIPT_RE.test(input.afterHtml)) {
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
  const effectiveQaProfile: L3QaProfile | undefined =
    input.qaProfile ??
    (input.format === "webpage" && input.designSystemDepth === "full"
      ? {
          route: "A1-full-site",
          preserveNativeMotion: true,
          verifyReferenceFidelity: false,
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
        (effectiveQaProfile.preserveNativeMotion && !effectiveQaProfile.verifyReferenceFidelity)),
  );
  // Route A full-spec builds never feed unrelated source screenshots into blind QA or repair.
  // Route B reference images pass through L4's tall-screenshot slicer so 1440x8000 refs stay crisp.
  const rawReferenceImages = isRouteAFull ? [] : (input.referenceImages ?? []);
  const referenceCompareImages =
    rawReferenceImages.length > 0
      ? await normalizeReferenceImagesForL4Stream(rawReferenceImages, 2, { maxEdge: 1024 })
      : [];
  const round = input.repairRound ?? 1;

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
    slideOutline: input.slideOutline,
    ...(isMobileApp ? { isMobileApp: true } : {}),
  } as const;
  const beforeRaw = await runArtifactAudit({ ...auditArgs, html: input.html });
  const extraAppIssues = isAppUi
    ? auditAppUiStaticSignals(input.html, { isAppUi: true, isMobileApp }).filter(
        (iss) => !beforeRaw.issues.some((existing) => existing.code === iss.code),
      )
    : [];
  const before =
    extraAppIssues.length > 0
      ? { ...beforeRaw, issues: [...beforeRaw.issues, ...extraAppIssues] }
      : beforeRaw;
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
      const repairPrompt = buildVisualRepairPrompt({
        html: input.html,
        format: input.format,
        ...(effectiveQaProfile ? { qaProfile: effectiveQaProfile } : {}),
        blockingIssues: blockingErrors,
        ...(actionableWarnings.length > 0 ? { warningIssues: actionableWarnings } : {}),
        visualReview,
        ...(input.referenceCraftChecklist
          ? { referenceCraftChecklist: input.referenceCraftChecklist }
          : {}),
        hasReferenceImages: referenceCompareImages.length > 0,
        embeddedAssetUrls,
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
        const patched = applySurgicalPatches(input.html, repairBlocks, input.format);
        if (patched.appliedCount > 0 && patched.changed) {
          repairedHtml = patched.content;
        }
      }
      if (!repairedHtml) {
        repairedHtml = extractFallbackHtml(repairedRaw);
      }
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
        const after = await runArtifactAudit({ ...auditArgs, html: polishedBody }).catch(
          () => undefined,
        );
        let afterBlocking = after?.issues.filter((issue) => issue.severity === "error") ?? [];

        // Per-slide selective rollback: if one repaired slide introduced more blocking errors
        // while sibling repaired slides improved, roll back ONLY the regressed slide.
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
            const recheck = await runArtifactAudit({ ...auditArgs, html: polishedBody }).catch(
              () => undefined,
            );
            if (recheck) {
              afterBlocking = recheck.issues.filter((issue) => issue.severity === "error");
            }
          }
        }

        finalGuard = evaluateL5RepairRegressionGuard({
          beforeHtml: input.html,
          afterHtml: polishedBody,
          embeddedAssetUrls,
          beforeBlockingCount: blockingErrors.length,
          ...(after ? { afterBlockingCount: afterBlocking.length } : {}),
        });
        if (after && finalGuard.accepted) {
          postAuditBlockingErrors = afterBlocking;
          if (after.primaryShotPath) finalAnchorShot = after.primaryShotPath;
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
}

/**
 * Shared visually-grounded surgical patch pass for existing webpages, decks, and documents.
 * Captures the current rendered screenshot (when available) so local edits never edit blind,
 * applies `<<<SEARCH / === / >>>REPLACE` blocks, and guards against dropping existing image URLs.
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

  const patchTurnImages: AgentInputImage[] = [];
  let hasCurrentPreviewImage = false;
  if (input.format !== "document" && input.modelSeesImages !== false && input.workspacePath) {
    const previewDir = path.join(input.workspacePath, ".loom", "previews");
    const currentShotPath = path.join(
      previewDir,
      input.format === "presentation"
        ? `${input.cardId}-slide1.png`
        : `${input.cardId}-desktop.png`,
    );
    let currentBytes = loadLocalImageFileBytes(currentShotPath);
    if (!currentBytes && !process.env.VITEST) {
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

  const patchPrompt = buildSurgicalPatchPrompt({
    format: input.format,
    existingContent: input.existingContent,
    prompt: input.prompt,
    targetSelector: input.targetSelector,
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
    const applied = applySurgicalPatches(input.existingContent, parsedBlocks, input.format);
    const droppedPreservedImage =
      shouldPreserve &&
      preservedExistingImageUrls.some(
        (url) => input.existingContent.includes(url) && !applied.content.includes(url),
      );
    if (applied.appliedCount > 0 && !droppedPreservedImage) {
      return {
        content: applied.content,
        usedSurgicalPatch: true,
        appliedCount: applied.appliedCount,
        preservedExistingImageUrls,
      };
    }
  }

  if (patchRaw) {
    const fallbackFull =
      input.format === "document"
        ? (() => {
            const trimmed = patchRaw.trim();
            const fenced = trimmed.match(
              /^```(?:markdown|md|text|txt)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i,
            );
            const inner = (fenced?.[1] ?? trimmed).trim();
            return inner.length > 0 ? inner : null;
          })()
        : extractFallbackHtml(patchRaw);
    const droppedPreservedImage =
      Boolean(fallbackFull) &&
      shouldPreserve &&
      preservedExistingImageUrls.some(
        (url) => input.existingContent.includes(url) && !fallbackFull!.includes(url),
      );
    if (fallbackFull && !droppedPreservedImage) {
      return {
        content: fallbackFull,
        usedSurgicalPatch: false,
        appliedCount: 0,
        preservedExistingImageUrls,
      };
    }
  }

  return {
    content: null,
    usedSurgicalPatch: false,
    appliedCount: 0,
    preservedExistingImageUrls,
  };
}
