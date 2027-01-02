import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { open as openAsync, stat as statAsync, unlink as unlinkAsync } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Atomic synchronous write via sibling temp file + `renameSync`.
 * Guarantees concurrent cross-process readers never observe half-written JSON.
 */
export function writeFileAtomicSync(filePath: string, content: string | Uint8Array): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    if (typeof content === "string") {
      writeFileSync(tmpPath, content, "utf8");
    } else {
      writeFileSync(tmpPath, content);
    }
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

/**
 * Checks whether an OS process with the given PID is still alive.
 * Used by cross-process SQLite/JSON stores to avoid killing another live process's active jobs.
 */
export function isProcessAlive(pid: number | null | undefined): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means the process exists under another user/sandbox boundary.
    return code === "EPERM";
  }
}

function isStaleLockSync(lockPath: string, staleMs: number): boolean {
  try {
    const info = statSync(lockPath);
    const raw = readFileSync(lockPath, "utf8").trim();
    const pid = Number(raw.split(":")[0]);
    // Never evict a live writer. Only age out malformed or partially written locks.
    if (Number.isInteger(pid) && pid > 0) return !isProcessAlive(pid);
    return Date.now() - info.mtimeMs > staleMs;
  } catch {
    // A different waiter may have already replaced the lock.
    return false;
  }
}

async function isStaleLockAsync(lockPath: string, staleMs: number): Promise<boolean> {
  try {
    const info = await statAsync(lockPath);
    const raw = readFileSync(lockPath, "utf8").trim();
    const pid = Number(raw.split(":")[0]);
    // Never evict a live writer. Only age out malformed or partially written locks.
    if (Number.isInteger(pid) && pid > 0) return !isProcessAlive(pid);
    return Date.now() - info.mtimeMs > staleMs;
  } catch {
    // A different waiter may have already replaced the lock.
    return false;
  }
}

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  try {
    const sab = new SharedArrayBuffer(4);
    const view = new Int32Array(sab);
    Atomics.wait(view, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback spin if SharedArrayBuffer is unavailable.
    }
  }
}

/**
 * Synchronous cross-process advisory file lock using exclusive `O_CREAT | O_EXCL` lockfile.
 * Automatically reclaims stale locks left by crashed processes.
 */
export function withAdvisoryFileLockSync<T>(
  lockPath: string,
  fn: () => T,
  options?: { timeoutMs?: number; staleMs?: number },
): T {
  const timeoutMs = options?.timeoutMs ?? 4_000;
  const staleMs = options?.staleMs ?? 15_000;
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (Date.now() <= deadline) {
    try {
      const fd = openSync(lockPath, "wx");
      try {
        writeFileSync(fd, `${process.pid}:${Date.now()}`, "utf8");
      } finally {
        closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") throw err;
      if (isStaleLockSync(lockPath, staleMs)) {
        try {
          unlinkSync(lockPath);
        } catch {
          // Another waiter reclaimed it first.
        }
        continue;
      }
      sleepSyncMs(12);
    }
  }

  if (!acquired) {
    throw Object.assign(new Error("Timed out waiting for exclusive file access"), { status: 503 });
  }
  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        unlinkSync(lockPath);
      } catch {
        // Ignore unlock errors.
      }
    }
  }
}

/**
 * Asynchronous cross-process advisory file lock using exclusive `wx` lockfile.
 * Non-blocking backoff while waiting; auto-reclaims stale locks from dead processes.
 */
export async function withAdvisoryFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  options?: { timeoutMs?: number; staleMs?: number },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 8_000;
  const staleMs = options?.staleMs ?? 20_000;
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (Date.now() <= deadline) {
    try {
      const handle = await openAsync(lockPath, "wx");
      try {
        await handle.writeFile(`${process.pid}:${Date.now()}`, "utf8");
      } finally {
        await handle.close();
      }
      acquired = true;
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") throw err;
      if (await isStaleLockAsync(lockPath, staleMs)) {
        await unlinkAsync(lockPath).catch(() => undefined);
        continue;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  if (!acquired)
    throw Object.assign(new Error("Timed out waiting for exclusive file access"), { status: 503 });
  try {
    return await fn();
  } finally {
    if (acquired) {
      await unlinkAsync(lockPath).catch(() => undefined);
    }
  }
}

/**
 * Single canonical filesystem segment sanitizer shared across spaces, bots, and sessions.
 */
export function sanitizeLoomSegment(raw: string, maxLen = 128): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, maxLen) || "default";
}

/**
 * Extracts the bare bot/agent ID from an asset `source.projectId`, which may be persisted either
 * as a composite `"<spaceId>::<agentId>"` key or a bare `"<agentId>"`.
 */
export function extractLoomBotIdFromSourceProjectId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sepIdx = trimmed.lastIndexOf("::");
  if (sepIdx >= 0) {
    const tail = trimmed.slice(sepIdx + 2).trim();
    return tail || null;
  }
  return trimmed;
}

/**
 * Compares a stored asset `source.projectId` (composite or bare) against a target `agentId`
 * (composite or bare), returning true when they refer to the same bot/agent.
 */
export function matchesLoomBotId(
  sourceProjectId: string | null | undefined,
  targetAgentId: string | null | undefined,
): boolean {
  if (!sourceProjectId || !targetAgentId) return false;
  if (sourceProjectId === targetAgentId) return true;
  const a = extractLoomBotIdFromSourceProjectId(sourceProjectId);
  const b = extractLoomBotIdFromSourceProjectId(targetAgentId);
  return Boolean(a && b && a === b);
}
