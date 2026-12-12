import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import type { LoomLocale } from "@designpod/studio-engine";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import { readConfirmedLoomBotHabitsPrompt } from "@designpod/studio-engine/bot-habits";
import {
  DESIGNPOD_PROJECT_STAGE_LABELS,
  normalizeProjectMeta,
  projectMetaFilePath,
} from "@designpod/studio-engine/project-meta";
import type { Actor } from "@designpod/contracts";
import type { Hono } from "hono";

const RESTART_ERROR_ZH = "后台服务已重启，请点击重新生成";
const RESTART_ERROR_EN = "Background service restarted; please click to regenerate";

export type LoomCanvasTextJobStatus = "running" | "succeeded" | "failed";

export interface LoomCanvasTextJobRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: LoomCanvasTextJobStatus;
  readonly locale?: LoomLocale;
  readonly content?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LoomCanvasTextJobPublic {
  readonly id: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: LoomCanvasTextJobStatus;
  readonly locale?: LoomLocale;
  readonly content?: string;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MountLoomCanvasTextJobRoutesDeps {
  readonly dataDir: string;
  readonly sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  readonly runPersonalAssetPrompt?: (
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

function toPublicJob(
  record: LoomCanvasTextJobRecord,
  requestLocale?: LoomLocale,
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
    ...(record.content !== undefined ? { content: record.content } : {}),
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
      jobs.set(entry.id, {
        id: entry.id,
        ownerKey: entry.ownerKey,
        agentId: typeof entry.agentId === "string" ? entry.agentId : "default",
        outputKind: entry.outputKind === "storyboard" ? "storyboard" : "text",
        status: normalizedStatus,
        ...(typeof entry.content === "string" ? { content: entry.content } : {}),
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

export interface CanvasTextGenerationRequest {
  readonly engineDataRoot: string;
  readonly actor: Actor;
  readonly cleanAgent: string;
  readonly prompt: string;
  readonly outputKind: "text" | "storyboard";
  readonly projectId?: string;
  readonly rawImages: readonly unknown[];
  readonly runPersonalAssetPrompt: NonNullable<
    MountLoomCanvasTextJobRoutesDeps["runPersonalAssetPrompt"]
  >;
  readonly tempFolderId?: string;
  readonly timeoutMs?: number;
}

/**
 * Single shared execution path for both async `/canvas/generate-text/jobs`
 * and legacy sync fallback `/canvas/generate-text`, eliminating duplicated
 * image decoding, timeout policy, and temp-file cleanup.
 */
function buildTextJobContextPrefix(req: CanvasTextGenerationRequest): string {
  const sections: string[] = [];
  const dataDir = dirname(resolve(req.engineDataRoot));
  try {
    const habitsPrompt = readConfirmedLoomBotHabitsPrompt(
      dataDir,
      req.actor.spaceId,
      req.cleanAgent,
      { includeVisualBoards: false },
    );
    if (habitsPrompt.trim()) {
      sections.push(habitsPrompt.trim());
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
        sections.push(`【当前项目上下文 (${projectId})】\n${metaLines.join("\n")}`);
      }
    }
  } catch {
    // Non-fatal: continue without project meta if absent or unreadable.
  }

  return sections.join("\n\n");
}

export async function executeCanvasTextGeneration(
  req: CanvasTextGenerationRequest,
): Promise<string> {
  const isBotAgent = req.cleanAgent !== "default" && !req.cleanAgent.startsWith("group-");
  const maxTokens = req.outputKind === "storyboard" ? 6000 : 4096;
  const timeoutMs = req.timeoutMs;
  let tmpDir: string | null = null;
  const imagePaths: string[] = [];
  const contextPrefix = buildTextJobContextPrefix(req);
  const effectivePrompt = contextPrefix ? `${contextPrefix}\n\n${req.prompt}` : req.prompt;
  try {
    if (req.rawImages.length > 0) {
      tmpDir = join(req.engineDataRoot, "tmp-canvas-gen", req.tempFolderId ?? randomUUID());
      mkdirSync(tmpDir, { recursive: true });
      for (let idx = 0; idx < req.rawImages.length; idx += 1) {
        const entry = req.rawImages[idx];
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
        const ext =
          mime.includes("jpeg") || mime.includes("jpg") || nameExt === ".jpg" || nameExt === ".jpeg"
            ? ".jpg"
            : mime.includes("webp") || nameExt === ".webp"
              ? ".webp"
              : mime.includes("gif") || nameExt === ".gif"
                ? ".gif"
                : ".png";
        const imgPath = join(tmpDir, `img-${idx}${ext}`);
        writeFileSync(imgPath, bytes);
        imagePaths.push(imgPath);
      }
    }

    return await req.runPersonalAssetPrompt(
      { userId: req.actor.userId, spaceId: req.actor.spaceId },
      effectivePrompt,
      imagePaths.length > 0 ? imagePaths : undefined,
      {
        agentId: isBotAgent ? req.cleanAgent : undefined,
        executionMode: isBotAgent ? "agent" : "model",
        maxTokens,
        ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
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

export function mountLoomCanvasTextJobRoutes(
  app: Hono,
  deps: MountLoomCanvasTextJobRoutesDeps,
): void {
  const engineDataRoot = resolve(deps.dataDir, "loom-engine");
  mkdirSync(engineDataRoot, { recursive: true });
  const storePath = join(engineDataRoot, "loom-canvas-text-jobs.json");
  const jobs = loadJobsFromDisk(storePath);

  const ownerKeyFor = (actor: Actor, cleanAgent: string): string =>
    `${actor.spaceId}::${actor.userId}::${cleanAgent}`;

  app.post("/api/loom/agents/:agentId/canvas/generate-text/jobs", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const locale = resolveRequestLocale(c.req.raw.headers);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    if (!deps.runPersonalAssetPrompt) {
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
    if (!isPlainObject(body) || typeof body.prompt !== "string" || !body.prompt.trim()) {
      return c.json({ error: "prompt is required" }, 400);
    }

    const prompt = body.prompt.trim();
    const outputKind = body.outputKind === "storyboard" ? "storyboard" : "text";
    const requestedProjectId =
      typeof body.projectId === "string" && body.projectId.trim()
        ? (sanitizeSegment(body.projectId) ?? undefined)
        : undefined;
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
      locale,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    jobs.set(jobId, initial);
    persistJobsToDisk(storePath, jobs);

    const runner = deps.runPersonalAssetPrompt;
    void (async () => {
      try {
        const content = await executeCanvasTextGeneration({
          engineDataRoot,
          actor,
          cleanAgent,
          prompt,
          outputKind,
          ...(requestedProjectId ? { projectId: requestedProjectId } : {}),
          rawImages,
          runPersonalAssetPrompt: runner,
          tempFolderId: jobId,
        });
        const current = jobs.get(jobId);
        if (current) {
          jobs.set(jobId, {
            ...current,
            status: "succeeded",
            content,
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }
      } catch (error) {
        const current = jobs.get(jobId);
        if (current) {
          jobs.set(jobId, {
            ...current,
            status: "failed",
            error:
              error instanceof Error
                ? error.message
                : pickLoomText(locale, "生成失败", "Generation failed"),
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }
      }
    })();

    return c.json({ job: toPublicJob(initial, locale) }, 202);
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
    return c.json({ job: toPublicJob(record, locale) });
  });
}
