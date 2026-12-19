import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { Actor } from "@designpod/contracts";
import { readConfirmedLoomBotHabitsPrompt } from "@designpod/studio-engine/bot-habits";
import type { LoomLocale } from "@designpod/studio-engine/locale-utils";
import {
  DESIGNPOD_PROJECT_STAGE_LABELS,
  normalizeProjectMeta,
  projectMetaFilePath,
} from "@designpod/studio-engine/project-meta";
import type {
  TextGenerationAttachment,
  TextGenerationLength,
  TextGenerationTrack,
  TextQualityInspection,
} from "@designpod/studio-engine/text-engine";
import {
  applySurgicalTextPatches,
  assembleLongDocProgressiveMarkdown,
  assembleTextGenerationContext,
  buildLongDocOutlinePrompt,
  buildLongDocSectionPrompt,
  buildSurgicalTextEditPrompt,
  buildTextLightQaRepairPrompt,
  containsSurgicalPatchMarkers,
  isAcceptableQaRepair,
  normalizeDraftedSectionMarkdown,
  parseLongDocOutline,
  parseSurgicalTextPatches,
  routeTextGenerationIntent,
} from "@designpod/studio-engine/text-engine";

const STREAM_THROTTLE_MS = 80;
const STREAM_MIN_DELTA_CHARS = 32;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSegment(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) {
    return null;
  }
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || null;
}

function decodeRawImagesToInputImages(rawImages: readonly unknown[]): AgentInputImage[] {
  const images: AgentInputImage[] = [];
  for (let idx = 0; idx < rawImages.length; idx += 1) {
    const entry = rawImages[idx];
    if (!isPlainObject(entry) || typeof entry.base64 !== "string" || !entry.base64.trim()) {
      continue;
    }
    const rawB64 = entry.base64.includes(",")
      ? (entry.base64.split(",").at(-1) ?? "")
      : entry.base64;
    const bytes = Buffer.from(rawB64, "base64");
    if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) continue;
    const mime = typeof entry.mimeType === "string" ? entry.mimeType.toLowerCase() : "";
    const nameExt = typeof entry.name === "string" ? extname(entry.name).toLowerCase() : "";
    const mimeType: AgentInputImage["mimeType"] =
      mime.includes("jpeg") || mime.includes("jpg") || nameExt === ".jpg" || nameExt === ".jpeg"
        ? "image/jpeg"
        : mime.includes("webp") || nameExt === ".webp"
          ? "image/webp"
          : mime.includes("gif") || nameExt === ".gif"
            ? "image/gif"
            : "image/png";
    images.push({
      name:
        typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : `img-${idx}.png`,
      mimeType,
      data: new Uint8Array(bytes),
    });
  }
  return images;
}

export type CanvasTextResolveModel = (scope: {
  userId: string;
  spaceId: string;
  botId?: string;
}) => Promise<AgentRunModel>;

export type CanvasTextFallbackRunner = (
  scope: { userId: string; spaceId: string },
  prompt: string,
  imagePaths?: readonly string[],
  options?: {
    model?: string | undefined;
    agentId?: string | undefined;
    executionMode?: "model" | "agent" | undefined;
    reasoning?: "low" | "medium" | "high" | undefined;
    maxTokens?: number | undefined;
    timeoutMs?: number | undefined;
  },
) => Promise<string>;

export interface CanvasTextGenerationRequest {
  readonly engineDataRoot: string;
  readonly actor: Actor;
  readonly cleanAgent: string;
  readonly locale?: LoomLocale | undefined;
  readonly prompt: string;
  readonly instruction?: string | undefined;
  readonly currentText?: string | undefined;
  readonly selectedExcerpt?: string | undefined;
  readonly forceTrack?: TextGenerationTrack | undefined;
  readonly length?: TextGenerationLength | undefined;
  readonly attachments?: readonly TextGenerationAttachment[] | undefined;
  readonly outputKind: "text" | "storyboard";
  readonly projectId?: string | undefined;
  readonly rawImages: readonly unknown[];
  readonly runtime?: AgentRuntime | undefined;
  readonly resolveModel?: CanvasTextResolveModel | undefined;
  readonly runPersonalAssetPrompt?: CanvasTextFallbackRunner | undefined;
  readonly onPartialText?: ((accumulated: string) => void) | undefined;
  readonly tempFolderId?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface CanvasTextGenerationOutcome {
  readonly content: string;
  readonly track: TextGenerationTrack;
  readonly surgicalApplied: boolean;
  readonly surgicalPatchCount: number;
  readonly outlineSectionCount?: number;
}

function readTextJobContextMetadata(req: CanvasTextGenerationRequest): {
  botHabitsPrompt?: string;
  projectContext?: string;
} {
  let botHabitsPrompt: string | undefined;
  let projectContext: string | undefined;
  const dataDir = dirname(resolve(req.engineDataRoot));

  try {
    const habits = readConfirmedLoomBotHabitsPrompt(dataDir, req.actor.spaceId, req.cleanAgent, {
      includeVisualBoards: false,
    });
    if (habits.trim()) {
      botHabitsPrompt = habits.trim();
    }
  } catch {
    // Non-fatal: continue if habits store is absent.
  }

  try {
    const spaceSeg = sanitizeSegment(req.actor.spaceId) ?? "default";
    const workspaceRoot = join(dataDir, "loom-workspaces", spaceSeg, req.cleanAgent);
    let projectId = req.projectId ? sanitizeSegment(req.projectId) || "default" : "default";
    if (!req.projectId) {
      const projectsIdx = join(workspaceRoot, ".loom", "projects.json");
      if (existsSync(projectsIdx)) {
        const idxParsed = JSON.parse(readFileSync(projectsIdx, "utf8")) as {
          activeProjectId?: unknown;
        };
        if (typeof idxParsed?.activeProjectId === "string" && idxParsed.activeProjectId.trim()) {
          projectId = idxParsed.activeProjectId.trim();
        }
      }
    }
    const metaPath = projectMetaFilePath(workspaceRoot, projectId);
    if (existsSync(metaPath)) {
      const raw = JSON.parse(readFileSync(metaPath, "utf8")) as unknown;
      const meta = normalizeProjectMeta(raw, projectId);
      const stageLabel = DESIGNPOD_PROJECT_STAGE_LABELS[meta.stage] ?? meta.stage;
      const metaLines: string[] = [];
      if (
        meta.stage !== "brief" ||
        meta.brief.goal ||
        meta.brief.audience ||
        meta.brief.styleNotes
      ) {
        metaLines.push(`阶段：${stageLabel}`);
      }
      if (meta.brief.goal) metaLines.push(`目标：${meta.brief.goal}`);
      if (meta.brief.audience) metaLines.push(`受众：${meta.brief.audience}`);
      if (meta.brief.styleNotes) metaLines.push(`风格：${meta.brief.styleNotes}`);
      if (metaLines.length > 0) {
        projectContext = `【当前项目上下文 (${projectId})】\n${metaLines.join("\n")}`;
      }
    }
  } catch {
    // Non-fatal: continue without project meta if absent or unreadable.
  }

  return {
    ...(botHabitsPrompt ? { botHabitsPrompt } : {}),
    ...(projectContext ? { projectContext } : {}),
  };
}

async function runModelTextPass(params: {
  readonly req: CanvasTextGenerationRequest;
  readonly instructions: string;
  readonly prompt: string;
  readonly maxTokens: number;
  readonly streamPartial: boolean;
  readonly onPartialOverride?: ((accumulated: string) => void) | undefined;
  readonly passSuffix?: string;
}): Promise<string> {
  const { req, instructions, prompt, maxTokens, streamPartial, onPartialOverride, passSuffix } =
    params;
  const emitPartial = onPartialOverride ?? req.onPartialText;
  const isBotAgent = req.cleanAgent !== "default" && !req.cleanAgent.startsWith("group-");

  // Preferred path: real-time streaming through provider-neutral AgentRuntime
  if (req.runtime && req.resolveModel) {
    const runModel = await req.resolveModel({
      userId: req.actor.userId,
      spaceId: req.actor.spaceId,
      ...(isBotAgent ? { botId: req.cleanAgent } : {}),
    });
    const runId = `canvas-text-${req.tempFolderId ?? randomUUID()}${passSuffix ?? ""}`;
    const inputImages = decodeRawImagesToInputImages(req.rawImages);
    const chunks: string[] = [];
    let accumulated = "";
    let doneText = "";
    let lastEmitAt = 0;
    let lastEmitLen = 0;

    for await (const event of req.runtime.run(
      {
        botId: isBotAgent ? req.cleanAgent : "default",
        threadId: runId,
        runId,
        model: runModel,
        instructions,
        prompt,
        ...(inputImages.length > 0 ? { currentTurnImages: inputImages } : {}),
        history: [],
        tools: [],
        allowSilentEmpty: false,
        usageOperationKind: "answer",
      },
      {
        operationId: runId,
        traceId: runId,
        spaceId: req.actor.spaceId,
        userId: req.actor.userId,
        botId: isBotAgent ? req.cleanAgent : "default",
        runId,
      },
    )) {
      if (event.type === "text" && event.text) {
        chunks.push(event.text);
        accumulated += event.text;
        const now = Date.now();
        if (
          streamPartial &&
          emitPartial &&
          (lastEmitLen === 0 ||
            now - lastEmitAt >= STREAM_THROTTLE_MS ||
            accumulated.length - lastEmitLen >= STREAM_MIN_DELTA_CHARS)
        ) {
          lastEmitAt = now;
          lastEmitLen = accumulated.length;
          emitPartial(accumulated);
        }
      } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }

    const joined = chunks.join("");
    const finalText = joined.trim() ? joined : doneText;
    if (streamPartial && emitPartial && finalText && finalText.length !== lastEmitLen) {
      emitPartial(finalText);
    }
    return finalText;
  }

  if (!req.runPersonalAssetPrompt) {
    throw new Error("Text generation runner unavailable");
  }

  let tmpDir: string | null = null;
  const imagePaths: string[] = [];
  try {
    if (req.rawImages.length > 0) {
      tmpDir = join(
        req.engineDataRoot,
        "tmp-canvas-gen",
        `${req.tempFolderId ?? randomUUID()}${passSuffix ?? ""}`,
      );
      mkdirSync(tmpDir, { recursive: true });
      const decoded = decodeRawImagesToInputImages(req.rawImages);
      for (let idx = 0; idx < decoded.length; idx += 1) {
        const img = decoded[idx]!;
        const ext =
          img.mimeType === "image/jpeg"
            ? ".jpg"
            : img.mimeType === "image/webp"
              ? ".webp"
              : img.mimeType === "image/gif"
                ? ".gif"
                : ".png";
        const imgPath = join(tmpDir, `img-${idx}${ext}`);
        writeFileSync(imgPath, img.data);
        imagePaths.push(imgPath);
      }
    }

    return await req.runPersonalAssetPrompt(
      { userId: req.actor.userId, spaceId: req.actor.spaceId },
      `${instructions}\n\n${prompt}`,
      imagePaths.length > 0 ? imagePaths : undefined,
      {
        agentId: isBotAgent ? req.cleanAgent : undefined,
        executionMode: isBotAgent ? "agent" : "model",
        maxTokens,
        ...(typeof req.timeoutMs === "number" ? { timeoutMs: req.timeoutMs } : {}),
      },
    );
  } finally {
    if (tmpDir) {
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore temp file cleanup failure.
      }
    }
  }
}

/**
 * Shared execution path with Layer 1 context assembly + Layer 2 intent routing:
 * - `surgical`: emits exact SEARCH/REPLACE patches onto existing Markdown without rewriting untouched prose,
 *   never leaking raw patch markers over SSE and falling back safely on parse/match failure.
 * - `fast` / `deep`: single-pass streaming (extended in Round 3 for deep outline-first pipeline).
 */
export async function executeCanvasTextGenerationDetailed(
  req: CanvasTextGenerationRequest,
): Promise<CanvasTextGenerationOutcome> {
  const { botHabitsPrompt, projectContext } = readTextJobContextMetadata(req);
  const route = routeTextGenerationIntent({
    outputKind: req.outputKind,
    instruction: req.instruction,
    prompt: req.prompt,
    currentText: req.currentText,
    selectedExcerpt: req.selectedExcerpt,
    length: req.length,
    forceTrack: req.forceTrack,
  });

  if (route.track === "surgical" && req.currentText?.trim()) {
    const surgicalPrompt = buildSurgicalTextEditPrompt({
      locale: req.locale,
      instruction: (req.instruction || req.prompt).trim(),
      currentText: req.currentText,
      selectedExcerpt: req.selectedExcerpt,
      attachments: req.attachments,
      projectContext,
      botHabitsPrompt,
    });
    const rawSurgical = await runModelTextPass({
      req,
      instructions: surgicalPrompt.instructions,
      prompt: surgicalPrompt.prompt,
      maxTokens: route.maxTokens,
      streamPartial: false,
      passSuffix: "-surgical",
    });
    const hunks = parseSurgicalTextPatches(rawSurgical);
    const applied = applySurgicalTextPatches(req.currentText, hunks, {
      selectedExcerpt: req.selectedExcerpt,
    });
    if (applied.ok && applied.appliedCount > 0) {
      req.onPartialText?.(applied.content);
      return {
        content: applied.content,
        track: "surgical",
        surgicalApplied: true,
        surgicalPatchCount: applied.appliedCount,
      };
    }
    if (!containsSurgicalPatchMarkers(rawSurgical) && rawSurgical.trim().length > 0) {
      const cleaned = rawSurgical.trim();
      req.onPartialText?.(cleaned);
      return {
        content: cleaned,
        track: "surgical",
        surgicalApplied: false,
        surgicalPatchCount: 0,
      };
    }
    // Patch markers failed to match cleanly -> fall back transparently to standard rewrite.
    const fallbackAssembled = assembleTextGenerationContext({
      locale: req.locale,
      outputKind: req.outputKind,
      instruction: req.instruction,
      prompt: req.prompt,
      currentText: req.currentText,
      length: req.length,
      attachments: req.attachments,
      projectContext,
      botHabitsPrompt,
    });
    const fallbackText = await runModelTextPass({
      req,
      instructions: fallbackAssembled.instructions,
      prompt: fallbackAssembled.prompt,
      maxTokens: route.maxTokens,
      streamPartial: true,
      passSuffix: "-fallback",
    });
    return {
      content: fallbackText,
      track: "fast",
      surgicalApplied: false,
      surgicalPatchCount: 0,
    };
  }

  if (route.track === "deep") {
    const outlinePrompt = buildLongDocOutlinePrompt({
      locale: req.locale,
      instruction: (req.instruction || req.prompt).trim(),
      currentText: req.currentText,
      attachments: req.attachments,
      projectContext,
      botHabitsPrompt,
    });
    const rawOutline = await runModelTextPass({
      req,
      instructions: outlinePrompt.instructions,
      prompt: outlinePrompt.prompt,
      maxTokens: 1_400,
      streamPartial: false,
      passSuffix: "-outline",
    });
    const outline = parseLongDocOutline(rawOutline);
    if (outline) {
      const completedSections: string[] = [];
      let previousTail = "";
      for (let idx = 0; idx < outline.sections.length; idx += 1) {
        const sec = outline.sections[idx]!;
        const sectionPrompt = buildLongDocSectionPrompt({
          locale: req.locale,
          instruction: (req.instruction || req.prompt).trim(),
          outline,
          sectionIndex: idx,
          previousTail,
          attachments: req.attachments,
          projectContext,
          botHabitsPrompt,
        });
        const sectionRaw = await runModelTextPass({
          req,
          instructions: sectionPrompt.instructions,
          prompt: sectionPrompt.prompt,
          maxTokens: 2_800,
          streamPartial: true,
          passSuffix: `-sec-${idx}`,
          onPartialOverride: req.onPartialText
            ? (sectionPartial) => {
                const progressive = assembleLongDocProgressiveMarkdown({
                  title: outline.title,
                  completedSections,
                  activeSectionHeading: sec.heading,
                  activeSectionPartial: sectionPartial,
                });
                req.onPartialText?.(progressive);
              }
            : undefined,
        });
        const normalized = normalizeDraftedSectionMarkdown(sec.heading, sectionRaw);
        if (normalized) {
          completedSections.push(normalized);
          previousTail = normalized.slice(-450);
          req.onPartialText?.(
            assembleLongDocProgressiveMarkdown({
              title: outline.title,
              completedSections,
            }),
          );
        }
      }
      if (completedSections.length > 0) {
        const finalDeepDoc = assembleLongDocProgressiveMarkdown({
          title: outline.title,
          completedSections,
        });
        return {
          content: finalDeepDoc,
          track: "deep",
          surgicalApplied: false,
          surgicalPatchCount: 0,
          outlineSectionCount: outline.sections.length,
        };
      }
    }
    // Outline could not be parsed cleanly -> fall back transparently to single-pass extended deep generation.
  }

  const assembled = assembleTextGenerationContext({
    locale: req.locale,
    outputKind: req.outputKind,
    instruction: req.instruction,
    prompt: req.prompt,
    currentText: req.currentText,
    length: req.length,
    attachments: req.attachments,
    projectContext,
    botHabitsPrompt,
  });
  const content = await runModelTextPass({
    req,
    instructions: assembled.instructions,
    prompt: assembled.prompt,
    maxTokens: route.maxTokens,
    streamPartial: true,
  });
  return {
    content,
    track: route.track,
    surgicalApplied: false,
    surgicalPatchCount: 0,
  };
}

/**
 * Non-blocking post-delivery QA repair pass invoked only when deterministic light QA spots concrete defects.
 * Returns repaired Markdown when quality strictly improves, or `null` to preserve the original draft.
 */
export async function runCanvasTextLightQaRepair(
  req: CanvasTextGenerationRequest,
  markdown: string,
  inspection: TextQualityInspection,
): Promise<string | null> {
  if (!inspection.needsRepair || inspection.issues.length === 0) return null;
  const repairPrompt = buildTextLightQaRepairPrompt({
    locale: req.locale,
    markdown,
    issues: inspection.issues,
    instruction: (req.instruction || req.prompt).trim(),
  });
  const repaired = await runModelTextPass({
    req,
    instructions: repairPrompt.instructions,
    prompt: repairPrompt.prompt,
    maxTokens: Math.max(4_096, Math.min(8_192, Math.ceil(markdown.length * 1.5))),
    streamPartial: false,
    passSuffix: "-qa",
  });
  return isAcceptableQaRepair(markdown, repaired, inspection) ? repaired.trim() : null;
}

/**
 * Shared execution path returning plain generated content (used by legacy sync route).
 */
export async function executeCanvasTextGeneration(
  req: CanvasTextGenerationRequest,
): Promise<string> {
  const outcome = await executeCanvasTextGenerationDetailed(req);
  return outcome.content;
}
