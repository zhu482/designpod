import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  LoomMediaAudioMode,
  LoomMediaAudioRouteReason,
  LoomMediaAudioRouteSource,
  LoomMediaTaskRecord,
} from "@designpod/canvas-contracts/ipc";
import { isProcessAlive, withAdvisoryFileLock } from "../atomic-fs.js";
import { isDynamicRecord, isMissingFileError, writeFileAtomically } from "../fs-utils.js";
import { assertReplay, isActive, needsImageDelivery, transitionTask } from "./media-task-policy.js";

export const STARTUP_INTERRUPTED_ERROR_ZH = "应用重启，生图任务已中断";
const MAX_PERSISTED_TASKS = 200;
const DEFAULT_MAX_PERSISTED_RECEIPTS = 1_000;
const DEFAULT_RECEIPT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
interface PersistedTasksFile {
  version: 1;
  tasks: Array<LoomMediaTaskRecord & { ownerPid?: number }>;
}

function parseTaskStatus(raw: unknown): LoomMediaTaskRecord["status"] | undefined {
  switch (raw) {
    case "queued":
    case "running":
    case "done":
    case "failed":
    case "interrupted":
    case "cancelled":
      return raw;
    default:
      return undefined;
  }
}

function parsePersistedTaskRecord(value: unknown): LoomMediaTaskRecord | null {
  if (!isDynamicRecord(value)) return null;
  if (
    typeof value.taskId !== "string" ||
    typeof value.agentId !== "string" ||
    typeof value.model !== "string"
  ) {
    return null;
  }
  const rawAudioMode: LoomMediaAudioMode | undefined =
    value.audioMode === "music" || value.audioMode === "sfx" || value.audioMode === "speech"
      ? value.audioMode
      : undefined;
  // Receipts survive provider removal and custom catalog changes.
  const provider = typeof value.provider === "string" ? value.provider.trim() : undefined;
  const status = parseTaskStatus(value.status);
  if (!provider || !status) return null;
  if (typeof value.createdAt !== "string" || typeof value.updatedAt !== "string") return null;
  const surface =
    value.surface === "video" || value.surface === "image" || value.surface === "music"
      ? value.surface
      : undefined;
  const routeReason: LoomMediaAudioRouteReason | undefined =
    value.routeReason === "user_specified" ||
    value.routeReason === "dedicated_music" ||
    value.routeReason === "dedicated_voice" ||
    value.routeReason === "llm_fallback" ||
    value.routeReason === "fallback_chain"
      ? value.routeReason
      : undefined;
  const routeSource: LoomMediaAudioRouteSource | undefined =
    value.routeSource === "music" || value.routeSource === "voice" || value.routeSource === "llm"
      ? value.routeSource
      : undefined;
  const progress = Array.isArray(value.progress)
    ? value.progress.filter((item): item is string => typeof item === "string")
    : undefined;
  const file = (() => {
    if (!isDynamicRecord(value.file)) return undefined;
    if (typeof value.file.name !== "string" || typeof value.file.mime !== "string") {
      return undefined;
    }
    return {
      name: value.file.name,
      ...(typeof value.file.path === "string" ? { path: value.file.path } : {}),
      mime: value.file.mime,
      ...(typeof value.file.width === "number" ? { width: value.file.width } : {}),
      ...(typeof value.file.height === "number" ? { height: value.file.height } : {}),
      ...(typeof value.file.bytes === "number" ? { bytes: value.file.bytes } : {}),
    };
  })();
  const canvasDelivery = (() => {
    if (!isDynamicRecord(value.canvasDelivery)) return undefined;
    const rawDeliveryStatus = value.canvasDelivery.status;
    if (
      typeof value.canvasDelivery.nodeId !== "string" ||
      (rawDeliveryStatus !== "pending" &&
        rawDeliveryStatus !== "done" &&
        rawDeliveryStatus !== "failed" &&
        rawDeliveryStatus !== "skipped")
    ) {
      return undefined;
    }
    const deliveryStatus: "pending" | "done" | "failed" | "skipped" = rawDeliveryStatus;
    return {
      nodeId: value.canvasDelivery.nodeId,
      status: deliveryStatus,
      ...(typeof value.canvasDelivery.basePath === "string"
        ? { basePath: value.canvasDelivery.basePath }
        : {}),
      ...(typeof value.canvasDelivery.baseVersion === "string"
        ? { baseVersion: value.canvasDelivery.baseVersion }
        : {}),
      ...(typeof value.canvasDelivery.error === "string"
        ? { error: value.canvasDelivery.error }
        : {}),
    };
  })();
  return {
    taskId: value.taskId,
    ...(typeof value.requestDigest === "string" ? { requestDigest: value.requestDigest } : {}),
    ...(typeof value.providerTaskId === "string" ? { providerTaskId: value.providerTaskId } : {}),
    agentId: value.agentId,
    ...(typeof value.projectId === "string" ? { projectId: value.projectId } : {}),
    ...(typeof value.clientRequestId === "string"
      ? { clientRequestId: value.clientRequestId }
      : {}),
    ...(surface ? { surface } : {}),
    ...(rawAudioMode ? { audioMode: rawAudioMode } : {}),
    ...(typeof value.voiceId === "string" ? { voiceId: value.voiceId } : {}),
    ...(routeReason ? { routeReason } : {}),
    ...(routeSource ? { routeSource } : {}),
    status,
    model: value.model,
    provider,
    ...(typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(typeof value.aspect === "string" ? { aspect: value.aspect } : {}),
    ...(typeof value.resolution === "string" ? { resolution: value.resolution } : {}),
    ...(typeof value.length === "number" ? { length: value.length } : {}),
    ...(value.operation === "generate" || value.operation === "cutout"
      ? { operation: value.operation }
      : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(progress ? { progress } : {}),
    ...(file ? { file } : {}),
    ...(typeof value.providerNote === "string" ? { providerNote: value.providerNote } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
    ...(value.canvasDeliveryOwned === true ? { canvasDeliveryOwned: true } : {}),
    ...(canvasDelivery ? { canvasDelivery } : {}),
  };
}

/** Owns task history and durable request receipts. Changes use both the local
 * queue and the shared file lock. Provider work and canvas I/O run outside it. */
export class MediaTaskLedger {
  readonly #tasksPath: string;
  readonly #maxReceipts: number;
  readonly #receiptMaxAgeMs: number;
  #tasksLockQueue: Promise<void> = Promise.resolve();
  readonly #isInflight: (id: string) => boolean;

  constructor(
    root: string,
    isInflight: (id: string) => boolean,
    options?: {
      readonly maxReceipts?: number | undefined;
      readonly receiptMaxAgeMs?: number | undefined;
    },
  ) {
    this.#tasksPath = join(root, "loom-media-tasks.json");
    this.#isInflight = isInflight;
    this.#maxReceipts = options?.maxReceipts ?? DEFAULT_MAX_PERSISTED_RECEIPTS;
    this.#receiptMaxAgeMs = options?.receiptMaxAgeMs ?? DEFAULT_RECEIPT_MAX_AGE_MS;
  }

  get loaded() {
    return this.#tasksLoaded;
  }
  get(id: string) {
    return this.#tasks.get(id);
  }
  has(id: string) {
    return this.#tasks.has(id);
  }
  values() {
    return this.#tasks.values();
  }
  ownerAlive(id: string) {
    return isProcessAlive(this.#taskOwnerPids.get(id));
  }

  #withTasksLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#tasksLockQueue.then(fn, fn);
    this.#tasksLockQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  #tasks = new Map<string, LoomMediaTaskRecord>();
  #taskOwnerPids = new Map<string, number>();
  #tasksFileVersion: string | null = null;
  #tasksLoaded = false;
  async #mergeTasksFromDiskLocked(recoverOrphans: boolean): Promise<{
    dirty: boolean;
    affectedTargets: Map<string, { agentId: string; projectId?: string }>;
  }> {
    const affectedTargets = new Map<string, { agentId: string; projectId?: string }>();
    let dirty = false;
    try {
      const fileStat = await stat(this.#tasksPath);
      const version = [fileStat.ino, fileStat.mtimeMs, fileStat.size].join(":");
      if (this.#tasksLoaded && !recoverOrphans && version === this.#tasksFileVersion) {
        return { dirty: false, affectedTargets };
      }
      const parsed = JSON.parse(await readFile(this.#tasksPath, "utf8"));
      if (!isDynamicRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.tasks)) {
        throw new Error("Cannot read the media task ledger.");
      }
      // The locked disk snapshot is authoritative, including peer cancellations and pruning.
      this.#tasks.clear();
      this.#taskOwnerPids.clear();
      for (const rawTask of parsed.tasks) {
        const task = parsePersistedTaskRecord(rawTask);
        if (!task) continue;
        const ownerPid =
          isDynamicRecord(rawTask) && typeof rawTask.ownerPid === "number"
            ? rawTask.ownerPid
            : undefined;
        if (ownerPid) this.#taskOwnerPids.set(task.taskId, ownerPid);
        if (recoverOrphans && needsImageDelivery(task)) {
          const normalizedProject = task.projectId ?? "default";
          affectedTargets.set(JSON.stringify([task.agentId, normalizedProject]), {
            agentId: task.agentId,
            ...(task.projectId ? { projectId: task.projectId } : {}),
          });
        }
        if (
          recoverOrphans &&
          (task.status === "queued" || task.status === "running") &&
          (!ownerPid || !isProcessAlive(ownerPid))
        ) {
          dirty = true;
          const interruptedError = task.error ?? STARTUP_INTERRUPTED_ERROR_ZH;
          this.#tasks.set(task.taskId, {
            ...task,
            status: "interrupted",
            updatedAt: new Date().toISOString(),
            error: interruptedError,
            ...(task.canvasDelivery
              ? {
                  canvasDelivery: {
                    ...task.canvasDelivery,
                    status: "failed" as const,
                    error: interruptedError,
                  },
                }
              : {}),
          });
          const normalizedProject = task.projectId ?? "default";
          const targetKey = JSON.stringify([task.agentId, normalizedProject]);
          if (!affectedTargets.has(targetKey)) {
            affectedTargets.set(targetKey, {
              agentId: task.agentId,
              ...(task.projectId ? { projectId: task.projectId } : {}),
            });
          }
        } else {
          this.#tasks.set(task.taskId, task);
        }
      }
      this.#tasksFileVersion = version;
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
      this.#tasksFileVersion = null;
    }
    return { dirty, affectedTargets };
  }

  async load() {
    return this.#withTasksLock(() =>
      withAdvisoryFileLock(`${this.#tasksPath}.lock`, async () => {
        const initialLoad = !this.#tasksLoaded;
        const { dirty, affectedTargets } = await this.#mergeTasksFromDiskLocked(initialLoad);
        if (dirty) await this.#persistTasksUnlocked();
        this.#tasksLoaded = true;
        return { initialLoad, affectedTargets };
      }),
    );
  }

  #receiptDir(): string {
    return join(dirname(this.#tasksPath), "media-receipts");
  }

  #receiptPath(taskId: string): string {
    return join(this.#receiptDir(), `${createHash("sha256").update(taskId).digest("hex")}.json`);
  }

  async #pruneReceiptsDirLocked(): Promise<void> {
    const dir = this.#receiptDir();
    let names: string[];
    try {
      names = (await readdir(dir)).filter((name) => name.endsWith(".json"));
    } catch {
      return;
    }
    if (names.length === 0) return;
    const now = Date.now();
    const entries: Array<{ path: string; mtimeMs: number }> = [];
    for (const name of names) {
      const fullPath = join(dir, name);
      try {
        const info = await stat(fullPath);
        if (now - info.mtimeMs > this.#receiptMaxAgeMs) {
          await unlink(fullPath).catch(() => undefined);
        } else {
          entries.push({ path: fullPath, mtimeMs: info.mtimeMs });
        }
      } catch {
        // Ignore entries removed concurrently.
      }
    }
    if (entries.length <= this.#maxReceipts) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const excess = entries.length - this.#maxReceipts;
    for (let i = 0; i < excess; i += 1) {
      await unlink(entries[i]!.path).catch(() => undefined);
    }
  }

  async readReceipt(taskId: string): Promise<LoomMediaTaskRecord | undefined> {
    try {
      const record = parsePersistedTaskRecord(
        JSON.parse(await readFile(this.#receiptPath(taskId), "utf8")),
      );
      if (!record || record.taskId !== taskId) throw new Error("Invalid media receipt");
      return record;
    } catch (error) {
      if (isMissingFileError(error)) return undefined;
      throw error;
    }
  }

  async #pruneHistoryLocked(): Promise<void> {
    if (this.#tasks.size <= MAX_PERSISTED_TASKS) return;
    let wroteReceipt = false;
    for (const [id, task] of this.#tasks) {
      if (this.#tasks.size <= MAX_PERSISTED_TASKS) break;
      if (isActive(task) || needsImageDelivery(task) || this.#isInflight(id)) continue;
      // Keep an idempotency receipt independent of the visible history window.
      if (task.clientRequestId) {
        await writeFileAtomically(
          this.#receiptPath(id),
          JSON.stringify({
            ...task,
            prompt: undefined,
            progress: undefined,
            providerNote: undefined,
          }),
          { createDirectory: true },
        );
        wroteReceipt = true;
      }
      this.#tasks.delete(id);
      this.#taskOwnerPids.delete(id);
    }
    if (wroteReceipt) {
      await this.#pruneReceiptsDirLocked();
    }
  }

  async #mutateTask(
    task: LoomMediaTaskRecord,
    digest?: string,
  ): Promise<{ task: LoomMediaTaskRecord; claimed: boolean }> {
    return this.#withTasksLock(() =>
      withAdvisoryFileLock(`${this.#tasksPath}.lock`, async () => {
        await this.#mergeTasksFromDiskLocked(false);
        const id = task.taskId;
        const current =
          this.#tasks.get(id) ?? (task.clientRequestId ? await this.readReceipt(id) : undefined);
        if (digest && current) {
          assertReplay(current, task.agentId, digest);
          return { task: current, claimed: false };
        }
        if (!digest && !current) throw new Error("Missing media task record");
        const next = current ? transitionTask(current, task) : { ...task, requestDigest: digest };
        if (next === current) return { task: current, claimed: false };
        this.#tasks.set(id, next);
        if (!current) this.#taskOwnerPids.set(id, process.pid);
        try {
          await this.#pruneHistoryLocked();
          await this.#persistTasksUnlocked();
        } catch (error) {
          this.#tasksFileVersion = null;
          if (current) this.#tasks.set(id, current);
          else this.#tasks.delete(id);
          throw error;
        }
        return { task: next, claimed: !current };
      }),
    );
  }

  async claim(task: LoomMediaTaskRecord, digest: string): Promise<LoomMediaTaskRecord | undefined> {
    const result = await this.#mutateTask(task, digest);
    return result.claimed ? undefined : result.task;
  }

  async commit(task: LoomMediaTaskRecord) {
    return (await this.#mutateTask(task)).task;
  }

  async #persistTasksUnlocked(): Promise<void> {
    await mkdir(dirname(this.#tasksPath), { recursive: true });
    const payload: PersistedTasksFile = {
      version: 1,
      tasks: [...this.#tasks.values()].map((t) => {
        const pid = this.#taskOwnerPids.get(t.taskId);
        return pid ? { ...t, ownerPid: pid } : t;
      }),
    };
    await writeFileAtomically(this.#tasksPath, `${JSON.stringify(payload, null, 2)}\n`, {
      createDirectory: true,
    });
    const st = await stat(this.#tasksPath).catch(() => null);
    this.#tasksFileVersion = st ? [st.ino, st.mtimeMs, st.size].join(":") : null;
  }
}
