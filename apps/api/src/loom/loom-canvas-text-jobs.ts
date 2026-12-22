import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AgentRuntime } from "@designpod/adapter-kit";
import type { Actor } from "@designpod/contracts";
import { recordArtifactVersion } from "@designpod/studio-engine/artifact-versions";
import type { LoomCanvasStore } from "@designpod/studio-engine/canvas-store";
import type { LoomLocale } from "@designpod/studio-engine/locale-utils";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine/locale-utils";
import { isPostGenQaEnabled } from "@designpod/studio-engine/post-gen-qa-gates";
import type {
  TextGenerationAttachment,
  TextGenerationLength,
  TextGenerationTrack,
} from "@designpod/studio-engine/text-engine";
import {
  inspectTextDocumentQuality,
  routeTextGenerationIntent,
} from "@designpod/studio-engine/text-engine";
import type { Hono } from "hono";
import type {
  CanvasTextFallbackRunner,
  CanvasTextGenerationOutcome,
  CanvasTextGenerationRequest,
  CanvasTextResolveModel,
} from "./loom-canvas-text-execution.js";
import {
  executeCanvasTextGeneration,
  executeCanvasTextGenerationDetailed,
  runCanvasTextLightQaRepair,
} from "./loom-canvas-text-execution.js";

export type { CanvasTextGenerationOutcome, CanvasTextGenerationRequest };
export { executeCanvasTextGeneration, executeCanvasTextGenerationDetailed };

const RESTART_ERROR_ZH = "后台服务已重启，请点击重新生成";
const RESTART_ERROR_EN = "Background service restarted; please click to regenerate";

export type LoomCanvasTextJobStatus = "running" | "succeeded" | "failed";
export type LoomCanvasTextQaStatus = "passed" | "checking" | "repaired" | "issues";

export interface LoomCanvasTextJobRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: LoomCanvasTextJobStatus;
  readonly track?: TextGenerationTrack;
  readonly surgicalPatchCount?: number;
  readonly outlineSectionCount?: number;
  readonly qaStatus?: LoomCanvasTextQaStatus;
  readonly locale?: LoomLocale;
  readonly content?: string;
  readonly outputPath?: string;
  readonly versionId?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasTextJobPublic {
  readonly id: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: LoomCanvasTextJobStatus;
  readonly track?: TextGenerationTrack;
  readonly surgicalPatchCount?: number;
  readonly outlineSectionCount?: number;
  readonly qaStatus?: LoomCanvasTextQaStatus;
  readonly locale?: LoomLocale;
  readonly content?: string;
  /** Ephemeral live streamed text while the job is running. */
  readonly partialContent?: string;
  /** Monotonic revision counter bumped on each live stream frame. */
  readonly streamRevision?: number;
  readonly outputPath?: string;
  readonly versionId?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface LiveTextStreamState {
  revision: number;
  partialContent: string;
  listeners: Set<(event: TextJobStreamFrame) => void>;
}

type TextJobStreamFrame =
  | { readonly type: "delta"; readonly revision: number; readonly content: string }
  | { readonly type: "done"; readonly job: LoomCanvasTextJobPublic }
  | { readonly type: "qa-done"; readonly job: LoomCanvasTextJobPublic }
  | { readonly type: "error"; readonly error: string; readonly job: LoomCanvasTextJobPublic };

export interface MountLoomCanvasTextJobRoutesDeps {
  readonly dataDir: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  readonly canvasStore?: LoomCanvasStore;
  readonly runtime?: AgentRuntime;
  readonly resolveModel?: CanvasTextResolveModel;
  readonly runPersonalAssetPrompt?: CanvasTextFallbackRunner;
  readonly enableLightQa?: boolean;
}

const MAX_STORED_JOBS = 120;
const JOB_TTL_MS = 24 * 60 * 60 * 1000;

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

function sanitizeRelativeMarkdownPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const normalized = raw.trim().replace(/^\.\//u, "").replace(/^\/+/, "").replace(/\\/gu, "/");
  if (
    !normalized ||
    normalized.includes("..") ||
    normalized.includes("\0") ||
    /^[a-z]:/i.test(normalized) ||
    !/\.(?:md|markdown|txt)$/i.test(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

function parseTextLength(raw: unknown): TextGenerationLength | undefined {
  if (raw === "auto" || raw === "short" || raw === "medium" || raw === "long") {
    return raw;
  }
  return undefined;
}

function parseForceTrack(raw: unknown): TextGenerationTrack | undefined {
  if (raw === "fast" || raw === "surgical" || raw === "deep") {
    return raw;
  }
  return undefined;
}

function parseQaStatus(raw: unknown): LoomCanvasTextQaStatus | undefined {
  if (raw === "passed" || raw === "checking" || raw === "repaired" || raw === "issues") {
    return raw;
  }
  return undefined;
}

function parseAttachments(raw: unknown): TextGenerationAttachment[] {
  if (!Array.isArray(raw)) return [];
  const result: TextGenerationAttachment[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!isPlainObject(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const content = typeof item.content === "string" ? item.content : "";
    if (!content.trim()) continue;
    const role =
      item.role === "design-spec" || item.role === "upstream" || item.role === "reference"
        ? item.role
        : undefined;
    result.push({ name: name || "reference.md", content, ...(role ? { role } : {}) });
  }
  return result;
}

function toPublicJob(
  record: LoomCanvasTextJobRecord,
  requestLocale?: LoomLocale,
  live?: LiveTextStreamState,
): LoomCanvasTextJobPublic {
  const effectiveLocale = requestLocale ?? record.locale;
  const error =
    record.error === RESTART_ERROR_ZH || record.error === RESTART_ERROR_EN
      ? pickLoomText(effectiveLocale, RESTART_ERROR_ZH, RESTART_ERROR_EN)
      : record.error;
  return {
    id: record.id,
    agentId: record.agentId,
    outputKind: record.outputKind,
    status: record.status,
    ...(record.track !== undefined ? { track: record.track } : {}),
    ...(record.surgicalPatchCount !== undefined
      ? { surgicalPatchCount: record.surgicalPatchCount }
      : {}),
    ...(record.outlineSectionCount !== undefined
      ? { outlineSectionCount: record.outlineSectionCount }
      : {}),
    ...(record.qaStatus !== undefined ? { qaStatus: record.qaStatus } : {}),
    ...(record.content !== undefined ? { content: record.content } : {}),
    ...(record.status === "running" && live?.partialContent
      ? { partialContent: live.partialContent, streamRevision: live.revision }
      : {}),
    ...(record.outputPath !== undefined ? { outputPath: record.outputPath } : {}),
    ...(record.versionId !== undefined ? { versionId: record.versionId } : {}),
    ...(error !== undefined ? { error } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function loadJobsFromDisk(filePath: string): Map<string, LoomCanvasTextJobRecord> {
  const jobs = new Map<string, LoomCanvasTextJobRecord>();
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return jobs;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    let recoveredAny = false;
    for (const entry of parsed) {
      if (
        !isPlainObject(entry) ||
        typeof entry.id !== "string" ||
        typeof entry.ownerKey !== "string"
      ) {
        continue;
      }
      const createdMs = Date.parse(String(entry.createdAt ?? ""));
      if (Number.isFinite(createdMs) && now - createdMs > JOB_TTL_MS) continue;
      const status =
        entry.status === "succeeded" || entry.status === "failed" || entry.status === "running"
          ? entry.status
          : "failed";
      // Any job still marked "running" on startup belonged to a terminated process.
      const normalizedStatus: LoomCanvasTextJobStatus = status === "running" ? "failed" : status;
      if (status === "running") recoveredAny = true;
      const track = parseForceTrack(entry.track);
      const rawQa = parseQaStatus(entry.qaStatus);
      const qaStatus: LoomCanvasTextQaStatus | undefined = rawQa === "checking" ? "issues" : rawQa;
      jobs.set(entry.id, {
        id: entry.id,
        ownerKey: entry.ownerKey,
        agentId: typeof entry.agentId === "string" ? entry.agentId : "default",
        outputKind: entry.outputKind === "storyboard" ? "storyboard" : "text",
        status: normalizedStatus,
        ...(track ? { track } : {}),
        ...(typeof entry.surgicalPatchCount === "number"
          ? { surgicalPatchCount: entry.surgicalPatchCount }
          : {}),
        ...(typeof entry.outlineSectionCount === "number"
          ? { outlineSectionCount: entry.outlineSectionCount }
          : {}),
        ...(qaStatus ? { qaStatus } : {}),
        ...(typeof entry.content === "string" ? { content: entry.content } : {}),
        ...(typeof entry.outputPath === "string" ? { outputPath: entry.outputPath } : {}),
        ...(typeof entry.versionId === "string" ? { versionId: entry.versionId } : {}),
        ...(status === "running"
          ? { error: RESTART_ERROR_ZH }
          : typeof entry.error === "string"
            ? { error: entry.error }
            : {}),
        createdAt: typeof entry.createdAt === "string" ? entry.createdAt : nowIso,
        updatedAt:
          status === "running"
            ? nowIso
            : typeof entry.updatedAt === "string"
              ? entry.updatedAt
              : nowIso,
      });
    }
    if (recoveredAny) {
      persistJobsToDisk(filePath, jobs);
    }
  } catch {
    // Missing or unreadable store starts empty.
  }
  return jobs;
}

function persistJobsToDisk(filePath: string, jobs: Map<string, LoomCanvasTextJobRecord>): void {
  const now = Date.now();
  const activeRunning = [...jobs.values()].filter((job) => job.status === "running");
  const inactiveKept = [...jobs.values()]
    .filter((job) => {
      if (job.status === "running") return false;
      const createdMs = Date.parse(job.createdAt);
      return !Number.isFinite(createdMs) || now - createdMs <= JOB_TTL_MS;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, Math.max(0, MAX_STORED_JOBS - activeRunning.length));
  const kept = [...activeRunning, ...inactiveKept].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );

  if (kept.length !== jobs.size) {
    jobs.clear();
    for (const item of kept) {
      jobs.set(item.id, item);
    }
  }

  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(kept, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      /* ignore */
    }
  }
}

export function mountLoomCanvasTextJobRoutes(
  app: Hono,
  deps: MountLoomCanvasTextJobRoutesDeps,
): void {
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(engineDataRoot, { recursive: true });
  const storePath = join(engineDataRoot, "loom-canvas-text-jobs.json");
  const jobs = loadJobsFromDisk(storePath);
  const liveStreams = new Map<string, LiveTextStreamState>();

  const ownerKeyFor = (actor: Actor, cleanAgent: string): string =>
    `${actor.spaceId}::${actor.userId}::${cleanAgent}`;

  const emitLiveFrame = (jobId: string, frame: TextJobStreamFrame) => {
    const live = liveStreams.get(jobId);
    if (!live) return;
    for (const listener of live.listeners) {
      try {
        listener(frame);
      } catch {
        // Ignore disconnected stream listeners.
      }
    }
  };

  app.post("/api/loom/agents/:agentId/canvas/generate-text/jobs", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const canStream = Boolean(deps.runtime && deps.resolveModel);
    if (!canStream && !deps.runPersonalAssetPrompt) {
      return c.json(
        {
          error: pickLoomText(
            locale,
            "AI 后台生成能力暂不可用",
            "Background AI generation is unavailable",
          ),
        },
        503,
      );
    }

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body)) {
      return c.json({ error: "prompt is required" }, 400);
    }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
    if (!prompt && !instruction) {
      return c.json({ error: "prompt is required" }, 400);
    }

    const outputKind = body.outputKind === "storyboard" ? "storyboard" : "text";
    const currentText = typeof body.currentText === "string" ? body.currentText : undefined;
    const selectedExcerpt =
      typeof body.selectedExcerpt === "string" && body.selectedExcerpt.trim()
        ? body.selectedExcerpt.trim()
        : undefined;
    const forceTrack = parseForceTrack(body.forceTrack);
    const length = parseTextLength(body.length);
    const attachments = parseAttachments(body.attachments);
    const initialRoute = routeTextGenerationIntent({
      outputKind,
      instruction,
      prompt,
      currentText,
      selectedExcerpt,
      length,
      forceTrack,
    });
    const requestedProjectId =
      typeof body.projectId === "string" && body.projectId.trim()
        ? (sanitizeSegment(body.projectId) ?? undefined)
        : undefined;
    const requestedCardId =
      typeof body.cardId === "string" && body.cardId.trim()
        ? (sanitizeSegment(body.cardId) ?? undefined)
        : undefined;
    const requestedOutputPath = sanitizeRelativeMarkdownPath(body.outputPath);
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];

    const jobId = randomUUID();
    const nowIso = new Date().toISOString();
    const ownerKey = ownerKeyFor(actor, cleanAgent);
    const initial: LoomCanvasTextJobRecord = {
      id: jobId,
      ownerKey,
      agentId: cleanAgent,
      outputKind,
      status: "running",
      track: initialRoute.track,
      locale,
      ...(requestedOutputPath ? { outputPath: requestedOutputPath } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const liveState: LiveTextStreamState = {
      revision: 0,
      partialContent: "",
      listeners: new Set(),
    };
    jobs.set(jobId, initial);
    liveStreams.set(jobId, liveState);
    persistJobsToDisk(storePath, jobs);

    const cleanSpace = sanitizeSegment(actor.spaceId) ?? "default";
    const compositeKey = `${cleanSpace}::${cleanAgent}`;

    void (async () => {
      let deferLiveStreamCleanup = false;
      const baseExecReq: CanvasTextGenerationRequest = {
        engineDataRoot,
        actor,
        cleanAgent,
        locale,
        prompt,
        ...(instruction ? { instruction } : {}),
        ...(currentText !== undefined ? { currentText } : {}),
        ...(selectedExcerpt ? { selectedExcerpt } : {}),
        ...(forceTrack ? { forceTrack } : {}),
        ...(length ? { length } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        outputKind,
        ...(requestedProjectId ? { projectId: requestedProjectId } : {}),
        rawImages,
        runtime: deps.runtime,
        resolveModel: deps.resolveModel,
        runPersonalAssetPrompt: deps.runPersonalAssetPrompt,
        tempFolderId: jobId,
      };
      try {
        const outcome = await executeCanvasTextGenerationDetailed({
          ...baseExecReq,
          onPartialText: (accumulated) => {
            liveState.revision += 1;
            liveState.partialContent = accumulated;
            emitLiveFrame(jobId, {
              type: "delta",
              revision: liveState.revision,
              content: accumulated,
            });
          },
        });
        const content = outcome.content;
        const textQaEnabled = deps.enableLightQa ?? isPostGenQaEnabled("textLightQa");
        const qaInspection =
          textQaEnabled && outputKind === "text" && content.trim()
            ? inspectTextDocumentQuality(content)
            : null;
        const qaNeedsAsyncRepair = Boolean(qaInspection?.needsRepair);

        let persistedVersionId: string | undefined;
        if (outputKind === "text" && content.trim() && deps.canvasStore && requestedOutputPath) {
          try {
            await deps.canvasStore.writeFile({
              agentId: compositeKey,
              path: requestedOutputPath,
              text: content,
            });
            if (requestedCardId) {
              const versionSource = outcome.surgicalApplied
                ? "surgical-patch"
                : currentText?.trim()
                  ? "rewrite"
                  : "initial";
              const versionLabel = outcome.surgicalApplied
                ? pickLoomText(
                    locale,
                    `局部精修 (${outcome.surgicalPatchCount} 处)`,
                    `Surgical edit (${outcome.surgicalPatchCount})`,
                  )
                : currentText?.trim()
                  ? pickLoomText(locale, "重新生成", "Regenerated")
                  : pickLoomText(locale, "初始生成", "Initial");
              const record = await recordArtifactVersion(deps.canvasStore, compositeKey, {
                cardId: requestedCardId,
                targetPath: requestedOutputPath,
                content,
                source: versionSource,
                label: versionLabel,
              });
              persistedVersionId = record.id;
            }
          } catch {
            // Non-blocking: file/version persistence failure never fails text delivery.
          }
        }

        const current = jobs.get(jobId);
        if (current) {
          const initialQaStatus: LoomCanvasTextQaStatus | undefined =
            textQaEnabled && outputKind === "text"
              ? qaNeedsAsyncRepair
                ? "checking"
                : "passed"
              : undefined;
          const settled: LoomCanvasTextJobRecord = {
            ...current,
            status: "succeeded",
            track: outcome.track,
            ...(outcome.surgicalApplied ? { surgicalPatchCount: outcome.surgicalPatchCount } : {}),
            ...(outcome.outlineSectionCount !== undefined
              ? { outlineSectionCount: outcome.outlineSectionCount }
              : {}),
            ...(initialQaStatus ? { qaStatus: initialQaStatus } : {}),
            content,
            ...(persistedVersionId ? { versionId: persistedVersionId } : {}),
            updatedAt: new Date().toISOString(),
          };
          jobs.set(jobId, settled);
          persistJobsToDisk(storePath, jobs);
          // Deliver immediately so user never waits for background QA.
          emitLiveFrame(jobId, { type: "done", job: toPublicJob(settled, locale) });

          if (qaNeedsAsyncRepair && qaInspection) {
            deferLiveStreamCleanup = true;
            void (async () => {
              try {
                const repaired = await runCanvasTextLightQaRepair(
                  baseExecReq,
                  content,
                  qaInspection,
                );
                const latest = jobs.get(jobId);
                if (!latest) return;
                if (repaired) {
                  let qaVersionId = latest.versionId;
                  if (deps.canvasStore && requestedOutputPath) {
                    try {
                      await deps.canvasStore.writeFile({
                        agentId: compositeKey,
                        path: requestedOutputPath,
                        text: repaired,
                      });
                      if (requestedCardId) {
                        const qaRec = await recordArtifactVersion(deps.canvasStore, compositeKey, {
                          cardId: requestedCardId,
                          targetPath: requestedOutputPath,
                          content: repaired,
                          source: "auto-polish",
                          label: pickLoomText(locale, "自动质检润色", "Auto QA polish"),
                        });
                        qaVersionId = qaRec.id;
                      }
                    } catch {
                      // Non-blocking persistence failure.
                    }
                  }
                  const updated: LoomCanvasTextJobRecord = {
                    ...latest,
                    content: repaired,
                    qaStatus: "repaired",
                    ...(qaVersionId ? { versionId: qaVersionId } : {}),
                    updatedAt: new Date().toISOString(),
                  };
                  jobs.set(jobId, updated);
                  persistJobsToDisk(storePath, jobs);
                  emitLiveFrame(jobId, { type: "qa-done", job: toPublicJob(updated, locale) });
                } else {
                  const unchanged: LoomCanvasTextJobRecord = {
                    ...latest,
                    qaStatus: "issues",
                    updatedAt: new Date().toISOString(),
                  };
                  jobs.set(jobId, unchanged);
                  persistJobsToDisk(storePath, jobs);
                  emitLiveFrame(jobId, { type: "qa-done", job: toPublicJob(unchanged, locale) });
                }
              } catch {
                const latest = jobs.get(jobId);
                if (latest) {
                  const unchanged: LoomCanvasTextJobRecord = {
                    ...latest,
                    qaStatus: "issues",
                    updatedAt: new Date().toISOString(),
                  };
                  jobs.set(jobId, unchanged);
                  persistJobsToDisk(storePath, jobs);
                  emitLiveFrame(jobId, { type: "qa-done", job: toPublicJob(unchanged, locale) });
                }
              } finally {
                liveStreams.delete(jobId);
              }
            })();
          }
        }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : pickLoomText(locale, "生成失败", "Generation failed");
        const current = jobs.get(jobId);
        if (current) {
          const failed: LoomCanvasTextJobRecord = {
            ...current,
            status: "failed",
            error: message,
            updatedAt: new Date().toISOString(),
          };
          jobs.set(jobId, failed);
          persistJobsToDisk(storePath, jobs);
          emitLiveFrame(jobId, {
            type: "error",
            error: message,
            job: toPublicJob(failed, locale),
          });
        }
      } finally {
        if (!deferLiveStreamCleanup) {
          liveStreams.delete(jobId);
        }
      }
    })();

    return c.json({ job: toPublicJob(initial, locale, liveState) }, 202);
  });

  app.get("/api/loom/agents/:agentId/canvas/generate-text/jobs/:jobId", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId");
    const record = jobs.get(jobId);
    if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
      return c.json({ error: pickLoomText(locale, "任务不存在", "Job not found") }, 404);
    }
    return c.json({ job: toPublicJob(record, locale, liveStreams.get(jobId)) });
  });

  app.get("/api/loom/agents/:agentId/canvas/generate-text/jobs/:jobId/stream", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId");
    const record = jobs.get(jobId);
    if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
      return c.json({ error: pickLoomText(locale, "任务不存在", "Job not found") }, 404);
    }

    const encoder = new TextEncoder();
    const formatSse = (frame: TextJobStreamFrame) =>
      encoder.encode(`data: ${JSON.stringify(frame)}\n\n`);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let unsubscribe: (() => void) | null = null;
        const closeSafe = () => {
          if (closed) return;
          closed = true;
          unsubscribe?.();
          unsubscribe = null;
          try {
            controller.close();
          } catch {
            // Already closed.
          }
        };

        const current = jobs.get(jobId);
        if (!current) {
          closeSafe();
          return;
        }
        if (current.status === "succeeded") {
          controller.enqueue(formatSse({ type: "done", job: toPublicJob(current, locale) }));
          const liveQa = current.qaStatus === "checking" ? liveStreams.get(jobId) : undefined;
          if (!liveQa) {
            closeSafe();
            return;
          }
          const qaListener = (frame: TextJobStreamFrame) => {
            if (closed) return;
            try {
              controller.enqueue(formatSse(frame));
            } catch {
              closeSafe();
              return;
            }
            if (frame.type === "qa-done" || frame.type === "error") {
              closeSafe();
            }
          };
          liveQa.listeners.add(qaListener);
          unsubscribe = () => liveQa.listeners.delete(qaListener);
          c.req.raw.signal.addEventListener("abort", closeSafe, { once: true });
          return;
        }
        if (current.status === "failed") {
          const pub = toPublicJob(current, locale);
          controller.enqueue(
            formatSse({ type: "error", error: pub.error || "Generation failed", job: pub }),
          );
          closeSafe();
          return;
        }

        const live = liveStreams.get(jobId);
        if (!live) {
          closeSafe();
          return;
        }
        if (live.partialContent) {
          controller.enqueue(
            formatSse({
              type: "delta",
              revision: live.revision,
              content: live.partialContent,
            }),
          );
        }

        const listener = (frame: TextJobStreamFrame) => {
          if (closed) return;
          try {
            controller.enqueue(formatSse(frame));
          } catch {
            closeSafe();
            return;
          }
          if (
            frame.type === "qa-done" ||
            frame.type === "error" ||
            (frame.type === "done" && frame.job.qaStatus !== "checking")
          ) {
            closeSafe();
          }
        };
        live.listeners.add(listener);
        unsubscribe = () => live.listeners.delete(listener);
        c.req.raw.signal.addEventListener("abort", closeSafe, { once: true });
      },
      cancel() {
        // Listener cleaned up via abort / closeSafe.
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  });
}
