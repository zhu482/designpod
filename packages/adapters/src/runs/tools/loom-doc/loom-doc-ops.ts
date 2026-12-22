import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { bestEffort } from "@designpod/logging";
import { LoomAppCliManager } from "@designpod/studio-engine/app-cli-manager";
import {
  recordArtifactVersion,
  toCanvasVersionSnapshot,
} from "@designpod/studio-engine/artifact-versions";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomLocale } from "@designpod/studio-engine/locale-utils";
import { pickLoomText } from "@designpod/studio-engine/locale-utils";
import { isPostGenQaEnabled } from "@designpod/studio-engine/post-gen-qa-gates";
import type { SurgicalTextPatchHunk } from "@designpod/studio-engine/text-engine";
import {
  applySurgicalTextPatches,
  assembleLongDocProgressiveMarkdown,
  assembleTextGenerationContext,
  buildLongDocOutlinePrompt,
  buildLongDocSectionPrompt,
  buildTextLightQaRepairPrompt,
  importExternalFeishuDoc,
  inspectTextDocumentQuality,
  isAcceptableQaRepair,
  normalizeDraftedSectionMarkdown,
  parseLongDocOutline,
  prepareMarkdownForFeishuPublish,
  publishExternalFeishuDoc,
  readExternalDocLink,
  routeTextGenerationIntent,
} from "@designpod/studio-engine/text-engine";
import type { RunContext } from "../../assembly/run-context.js";
import type { ToolCall } from "../run-tool-gate.js";
import {
  findExistingCardIdByPath,
  getLoomServices,
  notifyLoomCanvasUpdated,
  resolveRunLocale,
  resolveSmartCardTitle,
  resolveTargetProjectId,
  scopedKeyForRun,
  upsertNodeOnCanvas,
} from "../run-tools-loom-shared.js";

const STREAM_THROTTLE_MS = 120;
const STREAM_MIN_DELTA_CHARS = 48;

function optString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function rawString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function findCardFilePath(state: LoomCanvasRecord, cardId: string): string | undefined {
  const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
  for (const node of basicNodes) {
    if (!node || typeof node !== "object") continue;
    const rec = node as Record<string, unknown>;
    if (
      rec.id === cardId &&
      typeof rec.projectFilePath === "string" &&
      rec.projectFilePath.trim()
    ) {
      return rec.projectFilePath.trim();
    }
  }
  return undefined;
}

function parseDocPatchHunks(args: Record<string, unknown>): SurgicalTextPatchHunk[] {
  const hunks: SurgicalTextPatchHunk[] = [];
  if (Array.isArray(args.patches)) {
    for (const entry of args.patches.slice(0, 20)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const rec = entry as Record<string, unknown>;
      const search = rawString(rec.find) ?? rawString(rec.search);
      if (!search) continue;
      hunks.push({ search, replace: rawString(rec.replace) ?? "" });
    }
  }
  const singleFind = rawString(args.find);
  if (singleFind && hunks.length === 0) {
    hunks.push({ search: singleFind, replace: rawString(args.replace) ?? "" });
  }
  return hunks;
}

/**
 * Native surgical document patch tool (`loom_doc(action="patch")`).
 * Applies targeted SEARCH/REPLACE hunks or appends cleanly onto an existing Markdown document,
 * writes an immutable `surgical-patch` version snapshot, updates the linked canvas text card,
 * and pushes a live canvas update so open Document Detail views highlight minimal AI Diff hunks.
 */
export async function loomPatchDoc(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const requestedProjectId = optString(call.args.project_id);
  const explicitCardId = optString(call.args.card_id);
  const explicitPath = optString(call.args.file_path);
  const selectedExcerpt = rawString(call.args.selected_excerpt)?.trim() || undefined;
  const appendText = rawString(call.args.append_text);
  const hunks = parseDocPatchHunks(call.args);

  if (hunks.length === 0 && !appendText?.trim()) {
    return call.finish({
      error: "Provide find+replace, patches[], or append_text for loom_doc(action='patch').",
    });
  }

  try {
    const projectId = await resolveTargetProjectId(canvasStore, scoped.key, requestedProjectId);
    const snap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
    const state = (snap?.state ?? {}) as LoomCanvasRecord;

    let filePath = explicitPath;
    let cardId = explicitCardId;
    if (!filePath && cardId) {
      filePath = findCardFilePath(state, cardId);
    }
    if (!filePath) {
      return call.finish({
        error: cardId
          ? `Card "${cardId}" has no linked Markdown file and file_path was not provided.`
          : "Either file_path or card_id is required for loom_doc(action='patch').",
      });
    }
    if (!cardId) {
      cardId = findExistingCardIdByPath(state, filePath);
    }

    const file = await canvasStore.readTextFile(scoped.key, filePath);
    const original = file.content;
    let nextContent = original;
    let appliedCount = 0;
    let failedCount = 0;
    let mode: "surgical-patch" | "append" = "surgical-patch";

    if (hunks.length > 0) {
      const applied = applySurgicalTextPatches(original, hunks, { selectedExcerpt });
      if (!applied.ok || applied.appliedCount === 0) {
        return call.finish({
          error:
            "Could not uniquely match the requested snippet in the document. Read the latest file first and pass an exact verbatim `find` snippet.",
          filePath,
          ...(cardId ? { cardId } : {}),
        });
      }
      nextContent = applied.content;
      appliedCount = applied.appliedCount;
      failedCount = applied.failedCount;
    }

    if (appendText?.trim()) {
      const trimmedExisting = nextContent.trimEnd();
      nextContent = trimmedExisting
        ? `${trimmedExisting}\n\n${appendText.trim()}`
        : appendText.trim();
      if (appliedCount === 0) {
        mode = "append";
        appliedCount = 1;
      }
    }

    const saved = await canvasStore.writeFile({
      agentId: scoped.key,
      path: filePath,
      text: nextContent,
    });

    const locale = await resolveRunLocale(ctx);
    let versionId: string | undefined;
    let versionEntry: LoomCanvasRecord | undefined;
    if (cardId) {
      try {
        const record = await recordArtifactVersion(canvasStore, scoped.key, {
          cardId,
          targetPath: saved.path,
          content: nextContent,
          source: "surgical-patch",
          label: pickLoomText(
            locale,
            `局部精修 (${appliedCount} 处)`,
            `Surgical edit (${appliedCount})`,
          ),
        });
        versionId = record.id;
        versionEntry = toCanvasVersionSnapshot(record) as unknown as LoomCanvasRecord;
      } catch {
        // Non-blocking: proceed even if version snapshot write fails.
      }
    }

    const cardTitle = resolveSmartCardTitle({
      explicitTitle: optString(call.args.title),
      filePath: saved.path,
      content: nextContent,
      kind: "document",
      locale,
    });

    const synced = await upsertNodeOnCanvas(canvasStore, scoped.key, {
      projectId,
      ...(cardId ? { cardId } : {}),
      title: cardTitle,
      kind: "document",
      content: nextContent,
      filePath: saved.path,
      status: "done",
      ...(versionEntry ? { versionEntry } : {}),
      ...(versionId ? { activeVersionId: versionId } : {}),
      phase: "updated",
    });

    await notifyLoomCanvasUpdated(ctx, {
      projectId: synced.projectId,
      revision: synced.revision,
      nodeIds: [synced.nodeId],
      phase: "updated",
      kind: "document",
      title: cardTitle,
      ...(synced.delta ? { delta: synced.delta } : {}),
    });

    const qa = isPostGenQaEnabled("textLightQa") ? inspectTextDocumentQuality(nextContent) : null;
    return call.finish({
      ok: true,
      action: "patch",
      mode,
      projectId: synced.projectId,
      cardId: synced.nodeId,
      filePath: saved.path,
      appliedCount,
      ...(failedCount > 0 ? { failedCount } : {}),
      revision: synced.revision,
      ...(versionId ? { versionId } : {}),
      ...(qa && qa.issues.length > 0
        ? {
            qaWarnings: qa.issues.map((issue) => ({
              code: issue.code,
              severity: issue.severity,
              message: issue.message,
            })),
          }
        : {}),
    });
  } catch (error) {
    return call.finish({ error: error instanceof Error ? error.message : String(error) });
  }
}

export interface NativeDocRuntimePassParams {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly ctx: RunContext;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly signal?: AbortSignal;
  readonly touchWatchdog?: () => void;
  readonly referenceTurnImages?: readonly AgentInputImage[];
}

async function runNativeDocModelPass(
  pass: NativeDocRuntimePassParams,
  params: {
    readonly instructions: string;
    readonly prompt: string;
    readonly onPartial?: (accumulated: string) => void;
    readonly passSuffix: string;
  },
): Promise<string> {
  const runId = `loom-doc-${randomUUID().slice(0, 8)}${params.passSuffix}`;
  const chunks: string[] = [];
  let accumulated = "";
  let doneText = "";
  let lastEmitAt = 0;
  let lastEmitLen = 0;

  for await (const event of pass.runtime.run(
    {
      botId: pass.botId,
      threadId: runId,
      runId,
      model: pass.runModel,
      instructions: params.instructions,
      prompt: params.prompt,
      ...(pass.referenceTurnImages && pass.referenceTurnImages.length > 0
        ? { currentTurnImages: [...pass.referenceTurnImages] }
        : {}),
      history: [],
      tools: [],
      allowSilentEmpty: true,
      usageOperationKind: "answer",
    },
    {
      operationId: runId,
      traceId: pass.traceId ?? runId,
      spaceId: pass.spaceId,
      userId: pass.userId,
      botId: pass.botId,
      runId,
      ...(pass.signal ? { signal: pass.signal } : {}),
    },
  )) {
    pass.touchWatchdog?.();
    if (event.type === "text" && event.text) {
      chunks.push(event.text);
      accumulated += event.text;
      const now = Date.now();
      if (
        params.onPartial &&
        (lastEmitLen === 0 ||
          now - lastEmitAt >= STREAM_THROTTLE_MS ||
          accumulated.length - lastEmitLen >= STREAM_MIN_DELTA_CHARS)
      ) {
        lastEmitAt = now;
        lastEmitLen = accumulated.length;
        params.onPartial(accumulated);
      }
    } else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
      doneText = event.text;
    }
  }

  const joined = chunks.join("");
  const finalText = joined.trim() ? joined : doneText;
  if (params.onPartial && finalText && finalText.length !== lastEmitLen) {
    params.onPartial(finalText);
  }
  return finalText;
}

/**
 * Unified 3-layer text engine execution for native `loom_doc(action="generate")`:
 * - Streams live Markdown deltas directly to the canvas card via `notifyLoomCanvasUpdated`
 * - Uses outline-first progressive section drafting on deep long-form deliverables
 * - Shares exact prompt/context assembly rules with canvas text cards.
 */
export async function runNativeLoomDocumentGeneration(
  pass: NativeDocRuntimePassParams & {
    readonly locale?: LoomLocale;
    readonly instruction: string;
    readonly builtPrompt: string;
    readonly existingContent?: string;
    readonly projectId: string;
    readonly cardId: string;
    readonly revision: number;
    readonly title: string;
  },
): Promise<string> {
  const pushStream = (text: string) => {
    if (!text.trim()) return;
    bestEffort(
      "loom-doc-stream-patch",
      notifyLoomCanvasUpdated(pass.ctx, {
        projectId: pass.projectId,
        revision: pass.revision,
        nodeIds: [pass.cardId],
        phase: "streaming",
        kind: "document",
        title: pass.title,
        streamPatch: {
          cardId: pass.cardId,
          text,
        },
      }),
    );
  };

  const route = routeTextGenerationIntent({
    outputKind: "text",
    instruction: pass.instruction,
    prompt: pass.builtPrompt,
    currentText: pass.existingContent,
  });

  if (route.track === "deep") {
    const outlinePrompt = buildLongDocOutlinePrompt({
      locale: pass.locale,
      instruction: pass.instruction,
      currentText: pass.existingContent,
    });
    const rawOutline = await runNativeDocModelPass(pass, {
      instructions: outlinePrompt.instructions,
      prompt: outlinePrompt.prompt,
      passSuffix: "-outline",
    });
    const outline = parseLongDocOutline(rawOutline);
    if (outline) {
      const completedSections: string[] = [];
      let previousTail = "";
      for (let idx = 0; idx < outline.sections.length; idx += 1) {
        const sec = outline.sections[idx]!;
        const sectionPrompt = buildLongDocSectionPrompt({
          locale: pass.locale,
          instruction: pass.instruction,
          outline,
          sectionIndex: idx,
          previousTail,
        });
        const sectionRaw = await runNativeDocModelPass(pass, {
          instructions: sectionPrompt.instructions,
          prompt: sectionPrompt.prompt,
          passSuffix: `-sec-${idx}`,
          onPartial: (sectionPartial) => {
            pushStream(
              assembleLongDocProgressiveMarkdown({
                title: outline.title,
                completedSections,
                activeSectionHeading: sec.heading,
                activeSectionPartial: sectionPartial,
              }),
            );
          },
        });
        const normalized = normalizeDraftedSectionMarkdown(sec.heading, sectionRaw);
        if (normalized) {
          completedSections.push(normalized);
          previousTail = normalized.slice(-450);
          pushStream(
            assembleLongDocProgressiveMarkdown({
              title: outline.title,
              completedSections,
            }),
          );
        }
      }
      if (completedSections.length > 0) {
        return assembleLongDocProgressiveMarkdown({
          title: outline.title,
          completedSections,
        });
      }
    }
  }

  const assembled = assembleTextGenerationContext({
    locale: pass.locale,
    outputKind: "text",
    instruction: pass.instruction,
    prompt: pass.builtPrompt,
    currentText: pass.existingContent,
  });
  return runNativeDocModelPass(pass, {
    instructions: assembled.instructions,
    prompt: assembled.prompt,
    passSuffix: "-fast",
    onPartial: pushStream,
  });
}

/**
 * Post-delivery non-blocking light QA for native `loom_doc(action="generate")`.
 * Clean documents exit in <1ms with zero extra LLM calls; defective drafts are silently repaired
 * in background and published as an `auto-polish` version snapshot.
 */
export function scheduleNativeDocLightQaRepair(
  pass: NativeDocRuntimePassParams & {
    readonly canvasStore: LoomCanvasStore;
    readonly scopedKey: string;
    readonly locale?: LoomLocale;
    readonly instruction: string;
    readonly generatedBody: string;
    readonly outputPath: string;
    readonly projectId: string;
    readonly cardId: string;
    readonly title: string;
  },
): void {
  if (!isPostGenQaEnabled("textLightQa")) return;
  const inspection = inspectTextDocumentQuality(pass.generatedBody);
  if (!inspection.needsRepair) return;

  bestEffort(
    "loom-doc-light-qa",
    (async () => {
      const repairPrompt = buildTextLightQaRepairPrompt({
        locale: pass.locale,
        markdown: pass.generatedBody,
        issues: inspection.issues,
        instruction: pass.instruction,
      });
      const repaired = await runNativeDocModelPass(pass, {
        instructions: repairPrompt.instructions,
        prompt: repairPrompt.prompt,
        passSuffix: "-qa",
      });
      if (!isAcceptableQaRepair(pass.generatedBody, repaired, inspection)) return;
      const clean = repaired.trim();
      const saved = await pass.canvasStore.writeFile({
        agentId: pass.scopedKey,
        path: pass.outputPath,
        text: clean,
      });
      let qaVersionId: string | undefined;
      let qaVersionEntry: LoomCanvasRecord | undefined;
      try {
        const qaRec = await recordArtifactVersion(pass.canvasStore, pass.scopedKey, {
          cardId: pass.cardId,
          targetPath: saved.path,
          content: clean,
          source: "auto-polish",
          label: pickLoomText(pass.locale, "自动质检润色", "Auto QA polish"),
        });
        qaVersionId = qaRec.id;
        qaVersionEntry = toCanvasVersionSnapshot(qaRec) as unknown as LoomCanvasRecord;
      } catch {
        // Non-blocking snapshot failure.
      }
      const updated = await upsertNodeOnCanvas(pass.canvasStore, pass.scopedKey, {
        projectId: pass.projectId,
        cardId: pass.cardId,
        title: pass.title,
        kind: "document",
        content: clean,
        filePath: saved.path,
        status: "done",
        ...(qaVersionEntry ? { versionEntry: qaVersionEntry } : {}),
        ...(qaVersionId ? { activeVersionId: qaVersionId } : {}),
        phase: "updated",
      });
      await notifyLoomCanvasUpdated(pass.ctx, {
        projectId: updated.projectId,
        revision: updated.revision,
        nodeIds: [updated.nodeId],
        phase: "updated",
        kind: "document",
        title: pass.title,
        ...(updated.delta ? { delta: updated.delta } : {}),
      });
    })(),
  );
}

function workspaceRootForScoped(dataDir: string, scopedKey: string): string {
  const [spaceSeg, agentSeg] = scopedKey.split("::");
  return join(resolve(dataDir), "loom-workspaces", spaceSeg || "default", agentSeg || "default");
}

/**
 * Native `loom_doc(action="import_external")`: fetches an external cloud doc (currently Feishu via `lark-cli`),
 * saves it into workspace Markdown with sidecar link metadata, and spawns a canvas text card immediately.
 */
export async function loomImportExternalDoc(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const appId = (optString(call.args.app) ?? "feishu").toLowerCase();
  if (appId !== "feishu") {
    return call.finish({ error: 'Only app="feishu" is currently supported for import_external.' });
  }
  const docUrl = optString(call.args.doc_url);
  if (!docUrl) {
    return call.finish({ error: "doc_url is required for loom_doc(action='import_external')." });
  }

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const appCliManager = new LoomAppCliManager({ dataDir: ctx.deps.dataDir });
  const workspaceRoot = workspaceRootForScoped(ctx.deps.dataDir, scoped.key);

  const imported = await importExternalFeishuDoc({
    appCliManager,
    canvasStore,
    agentKey: scoped.key,
    workspaceRoot,
    docUrl,
    ...(optString(call.args.output_path) ? { targetPath: optString(call.args.output_path) } : {}),
  });
  if (!imported.ok || !imported.filePath || !imported.content) {
    return call.finish({
      ok: false,
      action: "import_external",
      app: "feishu",
      ...(imported.needsConnect ? { needsConnect: true } : {}),
      error: imported.error || "Failed to import Feishu document.",
    });
  }

  const projectId = await resolveTargetProjectId(
    canvasStore,
    scoped.key,
    optString(call.args.project_id),
  );
  const card = await upsertNodeOnCanvas(canvasStore, scoped.key, {
    projectId,
    title: imported.title || "Feishu Document",
    kind: "document",
    content: imported.content,
    filePath: imported.filePath,
    status: "done",
    phase: "creating",
  });
  await notifyLoomCanvasUpdated(ctx, {
    projectId: card.projectId,
    revision: card.revision,
    nodeIds: [card.nodeId],
    phase: "creating",
    kind: "document",
    title: imported.title || "Feishu Document",
    ...(card.delta ? { delta: card.delta } : {}),
  });

  return call.finish({
    ok: true,
    action: "import_external",
    app: "feishu",
    projectId: card.projectId,
    cardId: card.nodeId,
    filePath: imported.filePath,
    title: imported.title,
    link: imported.link,
    revision: card.revision,
  });
}

/**
 * Native `loom_doc(action="publish_external")`: publishes a DesignPod Markdown document to Feishu
 * with automatic local image upload (`@./...`) and optional cover banner upload (`+resource-update --type cover`).
 * Requires `confirm_write: true` after previewing target details with the user.
 */
export async function loomPublishExternalDoc(ctx: RunContext, call: ToolCall) {
  const scoped = scopedKeyForRun(ctx);
  if (!scoped || !ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom workspace for this chat." });
  }
  const appId = (optString(call.args.app) ?? "feishu").toLowerCase();
  if (appId !== "feishu") {
    return call.finish({ error: 'Only app="feishu" is currently supported for publish_external.' });
  }

  const { canvasStore } = getLoomServices(ctx.deps.dataDir);
  const projectId = await resolveTargetProjectId(
    canvasStore,
    scoped.key,
    optString(call.args.project_id),
  );
  const snap = await canvasStore.getCanvasState(scoped.key, projectId).catch(() => null);
  const state = (snap?.state ?? {}) as LoomCanvasRecord;
  let filePath = optString(call.args.file_path);
  const cardId = optString(call.args.card_id);
  if (!filePath && cardId) {
    filePath = findCardFilePath(state, cardId);
  }
  if (!filePath) {
    return call.finish({
      error: "Either file_path or card_id is required for loom_doc(action='publish_external').",
    });
  }

  const workspaceRoot = workspaceRootForScoped(ctx.deps.dataDir, scoped.key);
  const modeArg = optString(call.args.mode);
  const explicitMode = modeArg === "create" || modeArg === "update" ? modeArg : undefined;
  const targetDocUrl = optString(call.args.doc_url);
  const coverImagePath = optString(call.args.cover_image_path);

  if (call.args.confirm_write !== true) {
    const file = await canvasStore.readTextFile(scoped.key, filePath);
    const existingLink = readExternalDocLink(workspaceRoot, filePath);
    const resolvedTarget = targetDocUrl || existingLink?.url || existingLink?.docId;
    const effectiveMode =
      explicitMode === "update" || (explicitMode === undefined && Boolean(resolvedTarget))
        ? resolvedTarget
          ? "update"
          : "create"
        : "create";
    const prepared = prepareMarkdownForFeishuPublish(file.content, {
      workspaceRoot,
      explicitTitle: optString(call.args.title),
      explicitCoverPath: coverImagePath,
    });
    return call.finish({
      ok: false,
      action: "publish_external",
      needsConfirmation: true,
      preview: {
        app: "feishu",
        mode: effectiveMode,
        title: prepared.title,
        ...(resolvedTarget ? { targetDoc: resolvedTarget } : {}),
        embeddedImages: prepared.localImageCount,
        ...(prepared.coverImageRelPath ? { coverImage: prepared.coverImageRelPath } : {}),
      },
      error:
        "Show the user this Feishu publish preview (title, mode, target doc, embedded images/cover) and ask for explicit confirmation before calling loom_doc(action='publish_external') again with confirm_write: true.",
    });
  }

  const appCliManager = new LoomAppCliManager({ dataDir: ctx.deps.dataDir });
  const result = await publishExternalFeishuDoc({
    appCliManager,
    canvasStore,
    agentKey: scoped.key,
    workspaceRoot,
    filePath,
    ...(optString(call.args.title) ? { title: optString(call.args.title) } : {}),
    ...(explicitMode ? { mode: explicitMode } : {}),
    ...(targetDocUrl ? { targetDocUrl } : {}),
    ...(coverImagePath ? { coverImagePath } : {}),
    ...(optString(call.args.parent_token)
      ? { parentToken: optString(call.args.parent_token) }
      : {}),
  });

  return call.finish({
    ...result,
    action: "publish_external",
  });
}
