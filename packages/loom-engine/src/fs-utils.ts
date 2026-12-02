import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";

export interface DynamicRecord {
  readonly [key: string]: unknown;
}

function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return value instanceof Function;
}

function isObjectValue(value: unknown): value is object | null {
  return value === null || (Object(value) === value && !isFunction(value));
}

/** Plain object record. Arrays, null, and functions are rejected. */
export function isDynamicRecord(value: unknown): value is DynamicRecord {
  return value !== null && isObjectValue(value) && !Array.isArray(value);
}

/** Whether a file system call failed because the path does not exist. */
export function isMissingFileError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * Whether `target` is `root` or a path below it. Only the path text is compared: resolve symbolic
 * links with `realpath` first when the target can contain one.
 */
export function isPathInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

export interface WriteFileAtomicOptions {
  /** Creates the parent directory, readable only by the user, when it is missing. */
  readonly createDirectory?: boolean;
}

/**
 * Replaces `filePath` with `content`, readable only by the user.
 * The bytes go to a temporary sibling and are flushed before the rename, so a crash leaves the
 * previous file or the new one.
 */
export async function writeFileAtomically(
  filePath: string,
  content: string | Uint8Array,
  options: WriteFileAtomicOptions = {},
): Promise<void> {
  if (options.createDirectory) {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  }
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  const handle = await open(temporaryPath, "w", 0o600);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } catch (cause) {
    await handle.close().catch(() => undefined);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw cause;
  }
  await handle.close();
  try {
    await rename(temporaryPath, filePath);
  } catch (cause) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw cause;
  }
}
