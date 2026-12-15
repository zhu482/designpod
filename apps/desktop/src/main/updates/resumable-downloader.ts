import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export const DEFAULT_MAX_RETRIES = 5;
export const DEFAULT_BASE_RETRY_DELAY_MS = 1_500;
export const DEFAULT_STALL_TIMEOUT_MS = 30_000;

export class ChecksumMismatchError extends Error {
  readonly code = "ERR_CHECKSUM_MISMATCH";

  constructor(message: string) {
    super(message);
    this.name = "ChecksumMismatchError";
  }
}

export class UpdateHttpError extends Error {
  constructor(
    readonly statusCode: number,
    message = `HTTP ${statusCode}`,
  ) {
    super(message);
    this.name = "UpdateHttpError";
  }
}

export type FetchLike = (
  url: string,
  init?: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
) => Promise<Response>;

export interface ResumableDownloadOptions {
  url: string;
  destinationPath: string;
  expectedSha512: string;
  expectedSize?: number;
  fetchFn?: FetchLike;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  stallTimeoutMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface ResumableDownloadResult {
  filePath: string;
  bytesDownloaded: number;
  resumedFromBytes: number;
}

interface PartMetadata {
  url: string;
  expectedSha512: string;
  expectedSize?: number;
  etag?: string;
}

export interface GenericFeedConfig {
  provider: "generic";
  url: string;
  updaterCacheDirName: string;
}

export interface ResumableUpdateTarget {
  url: string;
  fileName: string;
  sha512: string;
  size?: number;
}

export async function sha512FileBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha512");
    hash.on("error", reject);
    const stream = createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("base64")));
  });
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new Error("Aborted"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseContentRange(header: string | null): { start: number; total?: number } | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const totalRaw = match[3];
  const total = totalRaw === "*" ? undefined : Number(totalRaw);
  if (!Number.isSafeInteger(start) || start < 0) return null;
  if (total !== undefined && (!Number.isSafeInteger(total) || total <= 0)) return null;
  return { start, total };
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

async function readPartMeta(metaPath: string): Promise<PartMetadata | null> {
  try {
    const raw = JSON.parse(await readFile(metaPath, "utf8")) as Record<string, unknown>;
    if (typeof raw.url !== "string" || typeof raw.expectedSha512 !== "string") return null;
    return {
      url: raw.url,
      expectedSha512: raw.expectedSha512,
      ...(typeof raw.expectedSize === "number" ? { expectedSize: raw.expectedSize } : {}),
      ...(typeof raw.etag === "string" && raw.etag !== "" ? { etag: raw.etag } : {}),
    };
  } catch {
    return null;
  }
}

async function cleanPartFiles(partPath: string, metaPath: string): Promise<void> {
  await Promise.all([rm(partPath, { force: true }), rm(metaPath, { force: true })]);
}

async function closeStream(stream: ReturnType<typeof createWriteStream>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    stream.once("error", reject);
    stream.end(() => resolve());
  });
}

async function writeChunk(
  stream: ReturnType<typeof createWriteStream>,
  chunk: Uint8Array,
): Promise<void> {
  if (!stream.write(chunk)) {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        stream.off("drain", onDrain);
        reject(err);
      };
      const onDrain = () => {
        stream.off("error", onError);
        resolve();
      };
      stream.once("error", onError);
      stream.once("drain", onDrain);
    });
  }
}

/**
 * Downloads a file using HTTP Range resume (`206 Partial Content`), persists `.part` +
 * `.part.json` across disconnects/restarts, retries transient drops with backoff, and verifies
 * `sha512` before atomically promoting the completed file to `destinationPath`.
 */
export async function downloadFileResumable(
  options: ResumableDownloadOptions,
): Promise<ResumableDownloadResult> {
  const {
    url,
    destinationPath,
    expectedSha512,
    expectedSize,
    fetchFn = (targetUrl, init) => fetch(targetUrl, init),
    onProgress,
    signal,
    maxRetries = DEFAULT_MAX_RETRIES,
    baseRetryDelayMs = DEFAULT_BASE_RETRY_DELAY_MS,
    stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS,
    sleep = defaultSleep,
  } = options;

  if (signal?.aborted) {
    throw signal.reason ?? new Error("Download aborted");
  }

  await mkdir(path.dirname(destinationPath), { recursive: true });

  const existingStat = await stat(destinationPath).catch(() => null);
  if (existingStat?.isFile()) {
    const existingSha = await sha512FileBase64(destinationPath).catch(() => null);
    if (existingSha === expectedSha512) {
      onProgress?.(100);
      return {
        filePath: destinationPath,
        bytesDownloaded: 0,
        resumedFromBytes: existingStat.size,
      };
    }
    await rm(destinationPath, { force: true });
  }

  const partPath = `${destinationPath}.part`;
  const metaPath = `${destinationPath}.part.json`;

  let offset = 0;
  let etag: string | undefined;
  const partStat = await stat(partPath).catch(() => null);
  const meta = partStat?.isFile() ? await readPartMeta(metaPath) : null;
  if (
    partStat?.isFile() &&
    meta !== null &&
    meta.expectedSha512 === expectedSha512 &&
    (expectedSize === undefined || partStat.size <= expectedSize)
  ) {
    offset = partStat.size;
    etag = meta.etag;
  } else if (partStat !== null || meta !== null) {
    await cleanPartFiles(partPath, metaPath);
  }

  const resumedFromBytes = offset;
  let totalSize = expectedSize;
  let lastReportedPercent = -1;
  const emitProgress = (bytesWritten: number) => {
    if (!totalSize || totalSize <= 0) return;
    const rawPercent = Math.floor((bytesWritten / totalSize) * 100);
    const bounded = Math.max(0, Math.min(99, rawPercent));
    if (bounded > lastReportedPercent) {
      lastReportedPercent = bounded;
      onProgress?.(bounded);
    }
  };

  if (offset > 0) emitProgress(offset);

  // If the entire payload was already written to `.part` in an interrupted previous run,
  // verify and promote it without issuing any network requests.
  if (expectedSize !== undefined && offset === expectedSize && offset > 0) {
    const digest = await sha512FileBase64(partPath);
    if (digest === expectedSha512) {
      await rename(partPath, destinationPath);
      await rm(metaPath, { force: true });
      onProgress?.(100);
      return { filePath: destinationPath, bytesDownloaded: 0, resumedFromBytes };
    }
    await cleanPartFiles(partPath, metaPath);
    offset = 0;
    etag = undefined;
  }

  let bytesDownloaded = 0;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Download aborted");
    }

    const attemptController = new AbortController();
    const abortAttempt = () => attemptController.abort(signal?.reason);
    signal?.addEventListener("abort", abortAttempt, { once: true });

    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const resetStallTimer = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        attemptController.abort(new Error(`Download stalled after ${stallTimeoutMs}ms`));
      }, stallTimeoutMs);
      stallTimer.unref?.();
    };

    try {
      const headers: Record<string, string> = {};
      if (offset > 0) {
        headers.Range = `bytes=${offset}-`;
        if (etag) headers["If-Range"] = etag;
      }

      resetStallTimer();
      const response = await fetchFn(url, { headers, signal: attemptController.signal });

      if (response.status === 416) {
        await response.body?.cancel().catch(() => undefined);
        if (expectedSize !== undefined && offset === expectedSize) {
          break;
        }
        await cleanPartFiles(partPath, metaPath);
        offset = 0;
        etag = undefined;
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const httpError = new UpdateHttpError(
          response.status,
          `Update download returned HTTP ${response.status}`,
        );
        if (!isRetryableHttpStatus(response.status)) {
          throw httpError;
        }
        throw httpError;
      }

      const responseEtag = response.headers.get("etag") ?? undefined;
      if (responseEtag) etag = responseEtag;

      let append = false;
      if (response.status === 206) {
        const rangeInfo = parseContentRange(response.headers.get("content-range"));
        if (rangeInfo && rangeInfo.start === offset) {
          append = true;
          if (rangeInfo.total !== undefined) totalSize = rangeInfo.total;
        } else {
          offset = 0;
        }
      } else {
        offset = 0;
        const lengthHeader = response.headers.get("content-length");
        const contentLength = lengthHeader ? Number(lengthHeader) : Number.NaN;
        if (Number.isSafeInteger(contentLength) && contentLength > 0) {
          totalSize = contentLength;
        }
      }

      await writeFile(
        metaPath,
        JSON.stringify({
          url,
          expectedSha512,
          ...(totalSize !== undefined ? { expectedSize: totalSize } : {}),
          ...(etag ? { etag } : {}),
        } satisfies PartMetadata),
        "utf8",
      );

      if (!response.body) {
        throw new Error("Update response contained an empty body");
      }

      const stream = createWriteStream(partPath, { flags: append ? "a" : "w" });
      const reader = response.body.getReader();
      let written = offset;
      try {
        while (true) {
          resetStallTimer();
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            await writeChunk(stream, value);
            written += value.byteLength;
            bytesDownloaded += value.byteLength;
            emitProgress(written);
          }
        }
      } finally {
        clearTimeout(stallTimer);
        await closeStream(stream).catch(() => undefined);
        reader.releaseLock();
      }

      offset = written;
      if (totalSize !== undefined && written < totalSize) {
        throw new Error(`Incomplete download: received ${written} of ${totalSize} bytes`);
      }

      lastError = undefined;
      break;
    } catch (error) {
      clearTimeout(stallTimer);
      signal?.removeEventListener("abort", abortAttempt);

      // Keep `.part` and `.part.json` intact on cancellation so the next launch can resume.
      if (signal?.aborted) {
        throw error;
      }

      // Refresh exact on-disk size in case chunks were flushed right before the socket failed.
      const diskStat = await stat(partPath).catch(() => null);
      if (diskStat?.isFile()) {
        offset = diskStat.size;
      }

      if (error instanceof UpdateHttpError && !isRetryableHttpStatus(error.statusCode)) {
        throw error;
      }

      lastError = error;
      if (attempt >= maxRetries) {
        break;
      }
      await sleep(baseRetryDelayMs * 2 ** attempt, signal);
    } finally {
      clearTimeout(stallTimer);
      signal?.removeEventListener("abort", abortAttempt);
    }
  }

  if (lastError !== undefined) {
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  const actualSha512 = await sha512FileBase64(partPath);
  if (actualSha512 !== expectedSha512) {
    await cleanPartFiles(partPath, metaPath);
    throw new ChecksumMismatchError(
      `Downloaded file sha512 mismatch: expected ${expectedSha512}, got ${actualSha512}`,
    );
  }

  await rename(partPath, destinationPath);
  await rm(metaPath, { force: true });
  onProgress?.(100);

  return {
    filePath: destinationPath,
    bytesDownloaded,
    resumedFromBytes,
  };
}

function stripYamlValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseAppUpdateConfig(yamlText: string): GenericFeedConfig | null {
  let provider = "";
  let url = "";
  let updaterCacheDirName = "";

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = stripYamlValue(line.slice(colon + 1));
    if (key === "provider") provider = val;
    else if (key === "url") url = val;
    else if (key === "updaterCacheDirName") updaterCacheDirName = val;
  }

  if (provider !== "generic" || !url || !updaterCacheDirName) return null;
  if (path.basename(updaterCacheDirName) !== updaterCacheDirName) return null;
  return { provider: "generic", url, updaterCacheDirName };
}

/** Exact match of `electron-updater`'s `AppAdapter.getAppCacheDir()` + `updaterCacheDirName`. */
export function resolveUpdaterCacheDir(
  updaterCacheDirName: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  let base: string;
  if (platform === "win32") {
    base = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  } else if (platform === "darwin") {
    base = path.join(home, "Library", "Caches");
  } else {
    base = env.XDG_CACHE_HOME || path.join(home, ".cache");
  }
  return path.join(base, updaterCacheDirName);
}

interface CandidateFile {
  url: string;
  sha512: string;
  size?: number;
}

function isAllowedFeedUrl(rawUrl: string, allowLocalhostHttp: boolean): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    if (
      allowLocalhostHttp &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function resolveResumableUpdateTarget(
  feedConfig: GenericFeedConfig,
  payload: unknown,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  options?: { allowLocalhostHttp?: boolean },
): ResumableUpdateTarget | null {
  const allowLocalhostHttp = options?.allowLocalhostHttp === true;
  if (!isAllowedFeedUrl(feedConfig.url, allowLocalhostHttp)) return null;
  if (typeof payload !== "object" || payload === null) return null;

  const record = payload as Record<string, unknown>;
  const candidates: CandidateFile[] = [];

  if (Array.isArray(record.files)) {
    for (const entry of record.files) {
      if (typeof entry !== "object" || entry === null) continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.url === "string" && typeof item.sha512 === "string" && item.sha512.trim()) {
        candidates.push({
          url: item.url.trim(),
          sha512: item.sha512.trim(),
          ...(typeof item.size === "number" && Number.isSafeInteger(item.size) && item.size > 0
            ? { size: item.size }
            : {}),
        });
      }
    }
  }

  if (
    candidates.length === 0 &&
    typeof record.path === "string" &&
    typeof record.sha512 === "string" &&
    record.sha512.trim()
  ) {
    candidates.push({
      url: record.path.trim(),
      sha512: record.sha512.trim(),
    });
  }

  let chosen: CandidateFile | undefined;
  if (platform === "darwin") {
    const zipCandidates = candidates.filter((file) =>
      file.url.split("?")[0]!.toLowerCase().endsWith(".zip"),
    );
    const isArm64Mac = arch === "arm64";
    const archFiltered = zipCandidates.some((file) => file.url.includes("arm64"))
      ? zipCandidates.filter((file) => isArm64Mac === file.url.includes("arm64"))
      : zipCandidates.filter((file) => !file.url.includes("arm64"));
    chosen = archFiltered[0] ?? zipCandidates[0];
  } else {
    chosen = candidates[0];
  }

  if (!chosen) return null;

  const baseWithSlash = feedConfig.url.endsWith("/") ? feedConfig.url : `${feedConfig.url}/`;
  let resolvedUrl: string;
  try {
    resolvedUrl = /^https?:\/\//i.test(chosen.url)
      ? chosen.url
      : new URL(chosen.url.replace(/^\/+/, ""), baseWithSlash).toString();
  } catch {
    return null;
  }

  if (!isAllowedFeedUrl(resolvedUrl, allowLocalhostHttp)) return null;

  const pathname = decodeURIComponent(new URL(resolvedUrl).pathname);
  const fileName = path.basename(pathname);
  if (!fileName || fileName === "." || fileName === ".." || fileName.includes("..")) {
    return null;
  }

  return {
    url: resolvedUrl,
    fileName,
    sha512: chosen.sha512,
    ...(chosen.size !== undefined ? { size: chosen.size } : {}),
  };
}

async function cleanupOtherPartialFiles(pendingDir: string, keepFileName: string): Promise<void> {
  const entries = await readdir(pendingDir).catch(() => []);
  await Promise.all(
    entries
      .filter(
        (name) =>
          (name.endsWith(".part") || name.endsWith(".part.json")) &&
          name !== `${keepFileName}.part` &&
          name !== `${keepFileName}.part.json`,
      )
      .map((name) => rm(path.join(pendingDir, name), { force: true })),
  );
}

export interface GenericDownloadStagerOptions {
  appUpdateConfigPath: string;
  fetchFn?: FetchLike;
  platform?: NodeJS.Platform;
  arch?: string;
  cacheDirOverride?: string;
  allowLocalhostHttp?: boolean;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  stallTimeoutMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Stages generic-provider updates directly into `electron-updater`'s `pending/` cache using
 * resumable Range downloads. On macOS, when a cached `update.zip` differential baseline exists and
 * no interrupted `.part` file is present, it lets `electron-updater` try blockmap diff first and
 * serves as the automatic resumable fallback if that fails.
 */
export function createGenericDownloadStager(options: GenericDownloadStagerOptions) {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;

  return async (
    payload: unknown,
    onProgress: (percent: number) => void,
    stageOptions?: { forceResumable?: boolean },
  ): Promise<"staged" | "use-updater"> => {
    const rawConfig = await readFile(options.appUpdateConfigPath, "utf8").catch(() => null);
    if (rawConfig === null) return "use-updater";

    const feedConfig = parseAppUpdateConfig(rawConfig);
    if (!feedConfig) return "use-updater";

    const target = resolveResumableUpdateTarget(feedConfig, payload, platform, arch, {
      allowLocalhostHttp: options.allowLocalhostHttp,
    });
    if (!target) return "use-updater";

    const cacheDir =
      options.cacheDirOverride ?? resolveUpdaterCacheDir(feedConfig.updaterCacheDirName, platform);
    const pendingDir = path.join(cacheDir, "pending");
    const destinationPath = path.join(pendingDir, target.fileName);
    const partPath = `${destinationPath}.part`;

    await mkdir(pendingDir, { recursive: true });
    await cleanupOtherPartialFiles(pendingDir, target.fileName);

    const existingDestStat = await stat(destinationPath).catch(() => null);
    if (existingDestStat?.isFile()) {
      const digest = await sha512FileBase64(destinationPath).catch(() => null);
      if (digest === target.sha512) {
        await writeFile(
          path.join(pendingDir, "update-info.json"),
          JSON.stringify({
            fileName: target.fileName,
            sha512: target.sha512,
            isAdminRightsRequired: false,
          }),
          "utf8",
        );
        onProgress(100);
        return "staged";
      }
      await rm(destinationPath, { force: true });
    }

    if (
      stageOptions?.forceResumable !== true &&
      platform === "darwin" &&
      existsSync(path.join(cacheDir, "update.zip")) &&
      !existsSync(partPath)
    ) {
      return "use-updater";
    }

    await downloadFileResumable({
      url: target.url,
      destinationPath,
      expectedSha512: target.sha512,
      expectedSize: target.size,
      fetchFn: options.fetchFn,
      onProgress,
      maxRetries: options.maxRetries,
      baseRetryDelayMs: options.baseRetryDelayMs,
      stallTimeoutMs: options.stallTimeoutMs,
      sleep: options.sleep,
    });

    // Matches electron-updater's DownloadedUpdateHelper schema so `updater.downloadUpdate()` sees a
    // verified cache hit and skips re-downloading over the network.
    await writeFile(
      path.join(pendingDir, "update-info.json"),
      JSON.stringify({
        fileName: target.fileName,
        sha512: target.sha512,
        isAdminRightsRequired: false,
      }),
      "utf8",
    );

    return "staged";
  };
}
