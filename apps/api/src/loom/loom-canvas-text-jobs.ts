import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { Actor } from "@opendesignbot/contracts";
import type { Hono } from "hono";

export type LoomCanvasTextJobStatus = "running" | "succeeded" | "failed";

export interface LoomCanvasTextJobRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly agentId: string;
  readonly outputKind: "text" | "storyboard";
  readonly status: LoomCanvasTextJobStatus;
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

function toPublicJob(record: LoomCanvasTextJobRecord): LoomCanvasTextJobPublic {
  return {
    id: record.id,
    agentId: record.agentId,
    outputKind: record.outputKind,
    status: record.status,
    ...(record.content !== undefined ? { content: record.content } : {}),
    ...(record.error !== undefined ? { error: record.error } : {}),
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
          ? { error: "后台服务已重启，请点击重新生成" }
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
  const kept = [...jobs.values()]
    .filter((job) => {
      const createdMs = Date.parse(job.createdAt);
      return !Number.isFinite(createdMs) || now - createdMs <= JOB_TTL_MS;
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_STORED_JOBS);

  if (kept.length !== jobs.size) {
    jobs.clear();
    for (const item of kept) {
      jobs.set(item.id, item);
    }
  }

  try {
    const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(kept, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    // Best-effort persistence; in-memory job state remains authoritative for active requests.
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
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    if (!deps.runPersonalAssetPrompt) {
      return c.json({ error: "AI 后台生成能力暂不可用" }, 503);
    }

    const body = await c.req.json().catch(() => null);
    if (!isPlainObject(body) || typeof body.prompt !== "string" || !body.prompt.trim()) {
      return c.json({ error: "prompt is required" }, 400);
    }

    const prompt = body.prompt.trim();
    const outputKind = body.outputKind === "storyboard" ? "storyboard" : "text";
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const isBotAgent = cleanAgent !== "default" && !cleanAgent.startsWith("group-");
    const maxTokens = outputKind === "storyboard" ? 6000 : 4096;
    const timeoutMs = outputKind === "storyboard" ? 180_000 : 120_000;

    const jobId = randomUUID();
    const nowIso = new Date().toISOString();
    const ownerKey = ownerKeyFor(actor, cleanAgent);
    const initial: LoomCanvasTextJobRecord = {
      id: jobId,
      ownerKey,
      agentId: cleanAgent,
      outputKind,
      status: "running",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    jobs.set(jobId, initial);
    persistJobsToDisk(storePath, jobs);

    let tmpDir: string | null = null;
    const imagePaths: string[] = [];
    if (rawImages.length > 0) {
      tmpDir = join(engineDataRoot, "tmp-canvas-gen", jobId);
      mkdirSync(tmpDir, { recursive: true });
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

    const runner = deps.runPersonalAssetPrompt;
    void (async () => {
      try {
        const content = await runner(
          { userId: actor.userId, spaceId: actor.spaceId },
          prompt,
          imagePaths.length > 0 ? imagePaths : undefined,
          {
            agentId: isBotAgent ? cleanAgent : undefined,
            executionMode: isBotAgent ? "agent" : "model",
            maxTokens,
            timeoutMs,
          },
        );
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
            error: error instanceof Error ? error.message : "生成失败",
            updatedAt: new Date().toISOString(),
          });
          persistJobsToDisk(storePath, jobs);
        }
      } finally {
        if (tmpDir) {
          try {
            rmSync(tmpDir, { recursive: true, force: true });
          } catch {
            // Ignore temp file cleanup failure.
          }
        }
      }
    })();

    return c.json({ job: toPublicJob(initial) }, 202);
  });

  app.get("/api/loom/agents/:agentId/canvas/generate-text/jobs/:jobId", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const cleanAgent = sanitizeSegment(c.req.param("agentId"));
    if (!cleanAgent) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const jobId = c.req.param("jobId");
    const record = jobs.get(jobId);
    if (!record || record.ownerKey !== ownerKeyFor(actor, cleanAgent)) {
      return c.json({ error: "任务不存在" }, 404);
    }
    return c.json({ job: toPublicJob(record) });
  });
}
