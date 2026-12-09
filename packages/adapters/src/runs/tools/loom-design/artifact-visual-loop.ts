import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type {
  LoomImageGeneratorCallback,
  ReferenceFidelityTarget,
  WebpageAuditIssue,
  WebpageTrack,
} from "@loom/engine/web-design";
import {
  auditRenderedPresentationHtml,
  auditRenderedWebpageHtml,
  postProcessGeneratedWebpageHtml,
} from "@loom/engine/web-design";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@opendesignbot/adapter-kit";
import { persistProjectAnchorPreview } from "./project-constitution.js";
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

function loadImageBytes(filePath: string | undefined): Uint8Array | undefined {
  if (!filePath || !existsSync(filePath)) return undefined;
  try {
    const buf = readFileSync(filePath);
    return buf.length > 0 && buf.length <= 8 * 1024 * 1024 ? new Uint8Array(buf) : undefined;
  } catch {
    return undefined;
  }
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
  readonly webpageTrack?: WebpageTrack;
  readonly referenceFidelityTarget?: ReferenceFidelityTarget;
  readonly referenceCraftChecklist?: string;
  readonly referenceImages?: readonly AgentInputImage[];
  readonly embeddedAssetUrls?: readonly string[];
  readonly generateImage?: LoomImageGeneratorCallback;
  readonly imageStyleAnchor?: string;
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
 *   1. Headless-render desktop+mobile (or cover+slide2) screenshots + deterministic DOM audit.
 *   2. Run independent visual evaluator on the real screenshots (no artificial short timeout).
 *   3. When blocking DOM issues or visual-evaluator fixes exist, run one surgical repair pass
 *      with regression guard (no lost embedded assets, no increase in blocking errors).
 *   4. Persist the final rendered primary screenshot onto Project Constitution as the shared
 *      Stitch-Loop visual anchor for subsequent cards and main chat.
 */
export async function auditAndPolishRenderedArtifact(
  input: AuditAndPolishArtifactInput,
): Promise<AuditAndPolishArtifactResult> {
  const signal = input.signal ?? new AbortController().signal;
  const embeddedAssetUrls = input.embeddedAssetUrls ?? [];
  const referenceCompareImages = input.referenceImages ?? [];

  await input.onPhase?.("auditing");

  const previewDir = input.workspacePath
    ? path.join(input.workspacePath, ".loom", "artifact-previews")
    : undefined;
  if (previewDir) {
    mkdirSync(previewDir, { recursive: true });
  }
  const safeCardKey = input.cardId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "card";
  const primaryShotPath = previewDir
    ? path.join(
        previewDir,
        input.format === "presentation" ? `${safeCardKey}-cover.png` : `${safeCardKey}-desktop.png`,
      )
    : undefined;
  const secondaryShotPath = previewDir
    ? path.join(
        previewDir,
        input.format === "presentation" ? `${safeCardKey}-slide2.png` : `${safeCardKey}-mobile.png`,
      )
    : undefined;

  const audit =
    input.format === "presentation"
      ? await auditRenderedPresentationHtml(input.html, {
          coverScreenshotPath: primaryShotPath,
          secondSlideScreenshotPath: secondaryShotPath,
          ...(input.workspacePath ? { baseDir: input.workspacePath } : {}),
          ...(input.referenceFidelityTarget
            ? { referenceTarget: input.referenceFidelityTarget }
            : {}),
        })
      : await auditRenderedWebpageHtml(input.html, {
          desktopScreenshotPath: primaryShotPath,
          mobileScreenshotPath: secondaryShotPath,
          checkMobile: true,
          ...(input.workspacePath ? { baseDir: input.workspacePath } : {}),
          ...(input.referenceFidelityTarget
            ? { referenceTarget: input.referenceFidelityTarget }
            : {}),
        });

  const renderedScreenshots: AgentInputImage[] = [];
  for (const shot of [
    { path: audit.desktopScreenshotPath ?? primaryShotPath, name: "rendered-primary.png" },
    {
      path: audit.mobileScreenshotPath ?? audit.tabletScreenshotPath ?? secondaryShotPath,
      name: "rendered-secondary.png",
    },
  ]) {
    const bytes = loadImageBytes(shot.path);
    if (bytes) {
      renderedScreenshots.push({ name: shot.name, mimeType: "image/png", data: bytes });
    }
  }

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
      title: input.title,
      userPrompt: input.userPrompt,
      designBrief: input.designBrief,
      designSystemName: input.designSystemName,
      ...(input.referenceCraftChecklist
        ? { referenceCraftChecklist: input.referenceCraftChecklist }
        : {}),
      ...(referenceCompareImages.length > 0 ? { referenceImages: referenceCompareImages } : {}),
      embeddedAssetUrls,
      deterministicIssues: audit.issues,
      screenshots: renderedScreenshots,
    });
  }

  const blockingErrors = audit.issues.filter((issue) => issue.severity === "error");
  const defectCount =
    blockingErrors.length +
    (visualReview && !visualReview.skipped ? visualReview.topFixes.length : 0);
  const needsRepair =
    blockingErrors.length > 0 ||
    Boolean(visualReview && !visualReview.skipped && !visualReview.passed);

  let finalHtml = input.html;
  let repaired = false;
  let finalAnchorShot = audit.desktopScreenshotPath ?? primaryShotPath;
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
        input.format === "webpage"
          ? (
              await postProcessGeneratedWebpageHtml(repairedHtml, {
                designSystemText: input.designSystemMarkdown,
                track: input.webpageTrack,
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
        const postAudit =
          input.format === "presentation"
            ? await auditRenderedPresentationHtml(polishedBody, {
                coverScreenshotPath: primaryShotPath,
                secondSlideScreenshotPath: secondaryShotPath,
                ...(input.workspacePath ? { baseDir: input.workspacePath } : {}),
                ...(input.referenceFidelityTarget
                  ? { referenceTarget: input.referenceFidelityTarget }
                  : {}),
              }).catch(() => undefined)
            : await auditRenderedWebpageHtml(polishedBody, {
                desktopScreenshotPath: primaryShotPath,
                mobileScreenshotPath: secondaryShotPath,
                checkMobile: true,
                ...(input.workspacePath ? { baseDir: input.workspacePath } : {}),
                ...(input.referenceFidelityTarget
                  ? { referenceTarget: input.referenceFidelityTarget }
                  : {}),
              }).catch(() => undefined);
        const afterBlocking = postAudit?.issues.filter((issue) => issue.severity === "error") ?? [];
        const afterBlockingCount = afterBlocking.length;
        if (postAudit && afterBlockingCount > blockingErrors.length) {
          postAuditRegressed = true;
        } else {
          if (postAudit) {
            postAuditBlockingErrors = afterBlocking;
          }
          if (postAudit?.desktopScreenshotPath) {
            finalAnchorShot = postAudit.desktopScreenshotPath;
          }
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

  if (input.workspacePath && input.projectId && finalAnchorShot) {
    persistProjectAnchorPreview(input.workspacePath, input.projectId, {
      cardId: input.cardId,
      title: input.title,
      kind: input.format,
      previewPath: finalAnchorShot,
    });
  }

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
