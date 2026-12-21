import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { HOT_UPDATE_PUBLIC_KEY_PEM } from "./hot-update-public-key.js";
import type { FetchLike } from "./resumable-downloader.js";
import { downloadFileResumable } from "./resumable-downloader.js";

const execFileAsync = promisify(execFile);

export const HOT_UPDATE_FEED_FILENAME = "hot-update-mac.json";
export const SHELL_UPDATE_FEED_FILENAME = "latest-mac.yml";
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const STATE_FILE_NAME = "state.json";

export interface HotUpdateManifest {
  version: string;
  minShellVersion: string;
  depsHash: string;
  url: string;
  sha512: string;
  size: number;
  releaseDate: string;
  signature: string;
}

export interface HotUpdateStateFile {
  activeVersion: string | null;
  previousVersion: string | null;
  pendingBootVerification: boolean;
  failedVersions: string[];
}

export interface HotUpdateRuntime {
  version: string;
  serverDir: string;
  webDir: string;
  isHot: boolean;
}

export type HotUpdateCheckResult =
  | { kind: "hot"; version: string; manifest: HotUpdateManifest }
  | { kind: "shell-required" }
  | null;

export interface HotUpdateBridge {
  effectiveVersion: () => string;
  check: () => Promise<HotUpdateCheckResult>;
  downloadAndStage: (
    manifest: HotUpdateManifest,
    onProgress: (percent: number) => void,
  ) => Promise<void>;
  apply: (version: string) => Promise<HotUpdateRuntime>;
}

export interface HotUpdateManagerOptions {
  hotUpdatesDir: string;
  shellVersion: string;
  bundledDepsHash?: string | null;
  bundledServerDir: string;
  bundledWebDir: string;
  feedUrl: string;
  publicKeyPem?: string;
  fetchFn?: FetchLike;
  extractTarGz?: (archivePath: string, destinationDir: string) => Promise<void>;
  allowLocalhostHttp?: boolean;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  stallTimeoutMs?: number;
}

/** Strictly parses `major.minor.patch` and returns `-1`, `0`, or `1` (or `null` if invalid). */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const ma = SEMVER_RE.exec(a.trim());
  const mb = SEMVER_RE.exec(b.trim());
  if (!ma || !mb) return null;
  for (let i = 1; i <= 3; i++) {
    const na = Number(ma[i]);
    const nb = Number(mb[i]);
    if (na < nb) return -1;
    if (na > nb) return 1;
  }
  return 0;
}

/** Extracts a strict top-level `version:` triple from `latest-mac.yml`, or `null` if absent/invalid. */
export function parseShellFeedVersion(yamlText: string): string | null {
  for (const rawLine of yamlText.split(/\r?\n/)) {
    if (/^\s/.test(rawLine)) continue;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^version:\s*(.+)$/.exec(trimmed);
    if (!match) continue;
    let value = match[1]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    return SEMVER_RE.test(value) ? value : null;
  }
  return null;
}

export function canonicalManifestPayload(manifest: Omit<HotUpdateManifest, "signature">): string {
  return JSON.stringify({
    depsHash: manifest.depsHash,
    minShellVersion: manifest.minShellVersion,
    releaseDate: manifest.releaseDate,
    sha512: manifest.sha512,
    size: manifest.size,
    url: manifest.url,
    version: manifest.version,
  });
}

export function signHotUpdateManifest(
  manifest: Omit<HotUpdateManifest, "signature">,
  privateKeyPem: string,
): HotUpdateManifest {
  const payload = Buffer.from(canonicalManifestPayload(manifest), "utf8");
  const signature = crypto.sign(null, payload, privateKeyPem).toString("base64");
  return { ...manifest, signature };
}

export function verifyHotUpdateManifestSignature(
  manifest: HotUpdateManifest,
  publicKeyPem: string = HOT_UPDATE_PUBLIC_KEY_PEM,
): boolean {
  if (!manifest.signature || typeof manifest.signature !== "string") return false;
  try {
    const payload = Buffer.from(canonicalManifestPayload(manifest), "utf8");
    const sig = Buffer.from(manifest.signature, "base64");
    if (sig.byteLength === 0) return false;
    return crypto.verify(null, payload, publicKeyPem, sig);
  } catch {
    return false;
  }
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

function parseHotUpdateManifest(
  raw: unknown,
  allowLocalhostHttp: boolean,
): HotUpdateManifest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const { version, minShellVersion, depsHash, url, sha512, size, releaseDate, signature } = record;
  if (
    typeof version !== "string" ||
    !SEMVER_RE.test(version) ||
    typeof minShellVersion !== "string" ||
    !SEMVER_RE.test(minShellVersion) ||
    typeof depsHash !== "string" ||
    !SHA256_HEX_RE.test(depsHash) ||
    typeof url !== "string" ||
    !isAllowedFeedUrl(url, allowLocalhostHttp) ||
    typeof sha512 !== "string" ||
    sha512.trim() === "" ||
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    typeof releaseDate !== "string" ||
    releaseDate.trim() === "" ||
    typeof signature !== "string" ||
    signature.trim() === ""
  ) {
    return null;
  }
  return {
    version: version.trim(),
    minShellVersion: minShellVersion.trim(),
    depsHash: depsHash.trim(),
    url: url.trim(),
    sha512: sha512.trim(),
    size,
    releaseDate: releaseDate.trim(),
    signature: signature.trim(),
  };
}

function defaultState(): HotUpdateStateFile {
  return {
    activeVersion: null,
    previousVersion: null,
    pendingBootVerification: false,
    failedVersions: [],
  };
}

async function defaultExtractTarGz(archivePath: string, destinationDir: string): Promise<void> {
  await execFileAsync("/usr/bin/tar", ["-xzf", archivePath, "-C", destinationDir], {
    timeout: 120_000,
  });
}

async function ensureSymlink(linkPath: string, targetPath: string): Promise<void> {
  const existing = await lstat(linkPath).catch(() => null);
  if (existing !== null) {
    if (existing.isSymbolicLink()) {
      const currentTarget = await readlink(linkPath).catch(() => null);
      if (currentTarget === targetPath) return;
    }
    await rm(linkPath, { recursive: true, force: true });
  }
  await symlink(targetPath, linkPath);
}

/**
 * Manages signed, shell-compatible Obsidian-style hot-update bundles under `userData/hot-updates/`:
 * keeps Electron + Postgres + `node_modules` pinned in `.app`, swaps only web + JS server layers
 * with HTTP Range resume, warm-restarts app services without stopping Postgres, and automatically
 * rolls back if a hot-updated boot fails health verification.
 */
export class HotUpdateManager {
  private readonly publicKeyPem: string;
  private readonly fetchFn: FetchLike;
  private readonly extractTarGz: (archivePath: string, destinationDir: string) => Promise<void>;
  private readonly allowLocalhostHttp: boolean;
  private state: HotUpdateStateFile = defaultState();
  private currentRuntime: HotUpdateRuntime;

  constructor(private readonly options: HotUpdateManagerOptions) {
    this.publicKeyPem = options.publicKeyPem ?? HOT_UPDATE_PUBLIC_KEY_PEM;
    this.fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
    this.extractTarGz = options.extractTarGz ?? defaultExtractTarGz;
    this.allowLocalhostHttp = options.allowLocalhostHttp === true;
    this.currentRuntime = this.bundledRuntime();
  }

  private bundledRuntime(): HotUpdateRuntime {
    return {
      version: this.options.shellVersion,
      serverDir: this.options.bundledServerDir,
      webDir: this.options.bundledWebDir,
      isHot: false,
    };
  }

  private stateFilePath(): string {
    return path.join(this.options.hotUpdatesDir, STATE_FILE_NAME);
  }

  private versionDir(version: string): string {
    return path.join(this.options.hotUpdatesDir, version);
  }

  private async readStateFile(): Promise<HotUpdateStateFile> {
    try {
      const raw = JSON.parse(await readFile(this.stateFilePath(), "utf8")) as Record<
        string,
        unknown
      >;
      return {
        activeVersion:
          typeof raw.activeVersion === "string" && SEMVER_RE.test(raw.activeVersion)
            ? raw.activeVersion
            : null,
        previousVersion:
          typeof raw.previousVersion === "string" && SEMVER_RE.test(raw.previousVersion)
            ? raw.previousVersion
            : null,
        pendingBootVerification: raw.pendingBootVerification === true,
        failedVersions: Array.isArray(raw.failedVersions)
          ? raw.failedVersions.filter(
              (v): v is string => typeof v === "string" && SEMVER_RE.test(v),
            )
          : [],
      };
    } catch {
      return defaultState();
    }
  }

  private async writeStateFile(state: HotUpdateStateFile): Promise<void> {
    this.state = state;
    await mkdir(this.options.hotUpdatesDir, { recursive: true });
    await writeFile(this.stateFilePath(), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }

  private async ensureShellSymlinks(dir: string): Promise<void> {
    await ensureSymlink(
      path.join(dir, "node_modules"),
      path.join(this.options.bundledServerDir, "node_modules"),
    );
    const bundledInfra = path.join(this.options.bundledServerDir, "infra");
    if (existsSync(bundledInfra)) {
      await ensureSymlink(path.join(dir, "infra"), bundledInfra);
    }
  }

  private async isValidHotDirectory(dir: string): Promise<boolean> {
    if (!this.options.bundledDepsHash) return false;
    try {
      const rawManifest = JSON.parse(
        await readFile(path.join(dir, "manifest.json"), "utf8"),
      ) as Record<string, unknown>;
      if (rawManifest.depsHash !== this.options.bundledDepsHash) return false;
      const entrypoints = rawManifest.entrypoints as Record<string, unknown> | undefined;
      if (!entrypoints) return false;
      for (const key of ["api", "worker", "web", "migrate"] as const) {
        const rel = entrypoints[key];
        if (typeof rel !== "string" || !rel.trim()) return false;
        const resolved = path.resolve(dir, rel);
        if (!resolved.startsWith(`${dir}${path.sep}`)) return false;
        const entryStat = await stat(resolved).catch(() => null);
        if (!entryStat?.isFile()) return false;
      }
      const webIndex = await stat(path.join(dir, "web", "index.html")).catch(() => null);
      if (!webIndex?.isFile()) return false;
      return true;
    } catch {
      return false;
    }
  }

  private async canActivateVersion(version: string | null): Promise<boolean> {
    if (!version) return false;
    const cmp = compareSemver(version, this.options.shellVersion);
    if (cmp === null || cmp <= 0) return false;
    if (this.state.failedVersions.includes(version)) return false;
    return this.isValidHotDirectory(this.versionDir(version));
  }

  private async pruneOldVersionDirs(): Promise<void> {
    const keep = new Set<string>(["archives"]);
    if (this.state.activeVersion) keep.add(this.state.activeVersion);
    if (this.state.previousVersion) keep.add(this.state.previousVersion);
    const entries = await readdir(this.options.hotUpdatesDir, { withFileTypes: true }).catch(
      () => [],
    );
    await Promise.all(
      entries
        .filter((entry) => entry.name !== STATE_FILE_NAME && !keep.has(entry.name))
        .map((entry) =>
          rm(path.join(this.options.hotUpdatesDir, entry.name), { recursive: true, force: true }),
        ),
    );
  }

  async resolveBootRuntime(): Promise<HotUpdateRuntime> {
    this.state = await this.readStateFile();
    let changed = false;

    // Crash-loop guard: a version still flagged pendingBootVerification crashed before reaching ready.
    if (this.state.pendingBootVerification && this.state.activeVersion) {
      const crashedVersion = this.state.activeVersion;
      if (!this.state.failedVersions.includes(crashedVersion)) {
        this.state.failedVersions.push(crashedVersion);
      }
      this.state.pendingBootVerification = false;
      const fallback = this.state.previousVersion;
      if (fallback && (await this.canActivateVersion(fallback))) {
        this.state.activeVersion = fallback;
        this.state.previousVersion = null;
      } else {
        this.state.activeVersion = null;
        this.state.previousVersion = null;
      }
      changed = true;
    }

    if (this.state.activeVersion) {
      const valid = await this.canActivateVersion(this.state.activeVersion);
      if (valid) {
        const activeDir = this.versionDir(this.state.activeVersion);
        await this.ensureShellSymlinks(activeDir);
        this.currentRuntime = {
          version: this.state.activeVersion,
          serverDir: activeDir,
          webDir: path.join(activeDir, "web"),
          isHot: true,
        };
      } else {
        // Full `.app` shell was upgraded past hot version (or depsHash changed); clear stale hot state.
        this.state.activeVersion = null;
        this.state.previousVersion = null;
        this.state.pendingBootVerification = false;
        changed = true;
        this.currentRuntime = this.bundledRuntime();
      }
    } else {
      this.currentRuntime = this.bundledRuntime();
    }

    if (changed) {
      await this.writeStateFile(this.state);
      await this.pruneOldVersionDirs();
    }
    return this.currentRuntime;
  }

  effectiveVersion(): string {
    return this.currentRuntime.version;
  }

  activeRuntime(): HotUpdateRuntime {
    return this.currentRuntime;
  }

  async markBootHealthy(): Promise<void> {
    if (this.state.pendingBootVerification) {
      await this.writeStateFile({ ...this.state, pendingBootVerification: false });
    }
    await this.pruneOldVersionDirs();
  }

  private async fetchLiveShellFeedVersion(base: string): Promise<string | null> {
    try {
      const response = await this.fetchFn(`${base}${SHELL_UPDATE_FEED_FILENAME}`, {
        headers: { "Cache-Control": "no-cache" },
      });
      if (!response.ok) return null;
      return parseShellFeedVersion(await response.text());
    } catch {
      return null;
    }
  }

  async checkForHotUpdate(): Promise<HotUpdateCheckResult> {
    if (!isAllowedFeedUrl(this.options.feedUrl, this.allowLocalhostHttp)) return null;
    const base = this.options.feedUrl.endsWith("/")
      ? this.options.feedUrl
      : `${this.options.feedUrl}/`;
    const feedUrl = `${base}${HOT_UPDATE_FEED_FILENAME}`;

    let rawJson: unknown;
    try {
      const response = await this.fetchFn(feedUrl, { headers: { "Cache-Control": "no-cache" } });
      if (!response.ok) return null;
      rawJson = await response.json();
    } catch {
      return null;
    }

    const manifest = parseHotUpdateManifest(rawJson, this.allowLocalhostHttp);
    if (!manifest) return null;
    if (!verifyHotUpdateManifestSignature(manifest, this.publicKeyPem)) return null;

    const cmpEffective = compareSemver(manifest.version, this.effectiveVersion());
    if (cmpEffective === null || cmpEffective <= 0) return null;
    if (this.state.failedVersions.includes(manifest.version)) return null;

    const cmpShell = compareSemver(this.options.shellVersion, manifest.minShellVersion);
    if (
      cmpShell === null ||
      cmpShell < 0 ||
      !this.options.bundledDepsHash ||
      manifest.depsHash !== this.options.bundledDepsHash
    ) {
      return { kind: "shell-required" };
    }

    const shellFeedVersion = await this.fetchLiveShellFeedVersion(base);
    if (shellFeedVersion !== null && compareSemver(shellFeedVersion, manifest.version) === 1) {
      return { kind: "shell-required" };
    }

    return { kind: "hot", version: manifest.version, manifest };
  }

  async downloadAndStageHotUpdate(
    manifest: HotUpdateManifest,
    onProgress: (percent: number) => void,
  ): Promise<void> {
    if (!verifyHotUpdateManifestSignature(manifest, this.publicKeyPem)) {
      throw new Error("Hot update manifest signature verification failed");
    }

    const versionDir = this.versionDir(manifest.version);
    if (await this.isValidHotDirectory(versionDir)) {
      await this.ensureShellSymlinks(versionDir);
      onProgress(100);
      return;
    }

    const archivesDir = path.join(this.options.hotUpdatesDir, "archives");
    const archivePath = path.join(archivesDir, `hot-update-${manifest.version}.tar.gz`);
    await downloadFileResumable({
      url: manifest.url,
      destinationPath: archivePath,
      expectedSha512: manifest.sha512,
      expectedSize: manifest.size,
      fetchFn: this.fetchFn,
      onProgress,
      maxRetries: this.options.maxRetries,
      baseRetryDelayMs: this.options.baseRetryDelayMs,
      stallTimeoutMs: this.options.stallTimeoutMs,
    });

    const stagingDir = path.join(this.options.hotUpdatesDir, `.staging-${manifest.version}`);
    await rm(stagingDir, { recursive: true, force: true });
    await mkdir(stagingDir, { recursive: true });
    try {
      await this.extractTarGz(archivePath, stagingDir);
      await this.ensureShellSymlinks(stagingDir);
      if (!(await this.isValidHotDirectory(stagingDir))) {
        throw new Error(`Staged hot update ${manifest.version} failed integrity verification`);
      }
      await rm(versionDir, { recursive: true, force: true });
      await rename(stagingDir, versionDir);
    } finally {
      await rm(stagingDir, { recursive: true, force: true });
      await rm(archivePath, { force: true });
    }
  }

  async activateHotUpdate(version: string): Promise<HotUpdateRuntime> {
    const dir = this.versionDir(version);
    await this.ensureShellSymlinks(dir);
    if (!(await this.isValidHotDirectory(dir))) {
      throw new Error(`Hot update ${version} is missing or incompatible with this shell`);
    }

    const previousVersion =
      this.state.activeVersion && this.state.activeVersion !== version
        ? this.state.activeVersion
        : null;
    await this.writeStateFile({
      activeVersion: version,
      previousVersion,
      pendingBootVerification: true,
      failedVersions: this.state.failedVersions.filter((v) => v !== version),
    });
    this.currentRuntime = {
      version,
      serverDir: dir,
      webDir: path.join(dir, "web"),
      isHot: true,
    };
    return this.currentRuntime;
  }

  async rollbackActiveHotUpdate(failedVersion: string): Promise<HotUpdateRuntime> {
    const failedVersions = this.state.failedVersions.includes(failedVersion)
      ? this.state.failedVersions
      : [...this.state.failedVersions, failedVersion];

    const candidate =
      this.state.previousVersion && this.state.previousVersion !== failedVersion
        ? this.state.previousVersion
        : null;
    let restored: HotUpdateRuntime = this.bundledRuntime();
    let nextActive: string | null = null;

    if (candidate && !failedVersions.includes(candidate)) {
      const candidateDir = this.versionDir(candidate);
      if (await this.isValidHotDirectory(candidateDir)) {
        await this.ensureShellSymlinks(candidateDir);
        nextActive = candidate;
        restored = {
          version: candidate,
          serverDir: candidateDir,
          webDir: path.join(candidateDir, "web"),
          isHot: true,
        };
      }
    }

    await this.writeStateFile({
      activeVersion: nextActive,
      previousVersion: null,
      pendingBootVerification: false,
      failedVersions,
    });
    this.currentRuntime = restored;
    return restored;
  }
}
