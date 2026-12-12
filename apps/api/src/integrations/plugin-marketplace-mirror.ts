import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { resolvePluginMarketplaceMirrorBase } from "@designpod/studio-engine";
import type { PluginRepoFetcher, PluginRepoFile, PluginSourceRef } from "@designpod/adapters";
import { fetchGitHubRepo } from "@designpod/adapters";
import type { PluginMarketplaceEntry } from "@designpod/contracts";
import { pluginCategory } from "@designpod/core";

interface MirroredCatalogEntry extends PluginMarketplaceEntry {
  logoFile?: string | null;
  packageFile?: string | null;
}

interface MirroredCatalogManifest {
  schemaVersion?: number;
  updatedAt?: string;
  entries?: MirroredCatalogEntry[];
}

interface MirroredPackagePayload {
  installedSource?: string;
  source?: string;
  resolvedSha?: string;
  files?: PluginRepoFile[];
}

const CATALOG_CACHE_TTL_MS = 10 * 60_000;
const REMOTE_TIMEOUT_MS = 3_500;
const SAFE_ICON_FILE = /^[a-f0-9]{20}\.(svg|png|jpe?g|webp)$/i;
const FULL_SHA = /^[a-f0-9]{40}$/;

function sha1Short(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 20);
}

function normalizeInstalledSource(raw: string): string {
  return raw.replace(/@[a-f0-9]{40}(?=#|$)/i, "").replace(/\/+$/, "");
}

function contentTypeForIcon(filename: string): string {
  const ext = extname(filename).toLowerCase();
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

function resolveCandidateLocalDirs(dataDir?: string): string[] {
  const dirs: string[] = [];
  if (dataDir) {
    dirs.push(join(dataDir, "loom-engine", "plugin-marketplace"));
    dirs.push(join(dataDir, "plugin-marketplace"));
  }
  const cwd = process.cwd();
  dirs.push(resolve(cwd, "data/loom-engine/plugin-marketplace"));
  dirs.push(resolve(cwd, "../../data/loom-engine/plugin-marketplace"));
  return [...new Set(dirs)];
}

async function readLocalJson<T>(relativePath: string, dataDir?: string): Promise<T | null> {
  for (const dir of resolveCandidateLocalDirs(dataDir)) {
    const full = join(dir, relativePath);
    if (!existsSync(full)) continue;
    try {
      const raw = await readFile(full, "utf8");
      return JSON.parse(raw) as T;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function writeLocalCache(
  relativePath: string,
  body: Buffer | string,
  dataDir?: string,
): Promise<void> {
  const targetRoot = dataDir
    ? join(dataDir, "loom-engine", "plugin-marketplace")
    : resolve(process.cwd(), "data/loom-engine/plugin-marketplace");
  const full = join(targetRoot, relativePath);
  try {
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, body);
  } catch {
    // best-effort disk cache
  }
}

function normalizeMirroredEntries(rawEntries: MirroredCatalogEntry[]): PluginMarketplaceEntry[] {
  return rawEntries
    .filter((entry) => entry && typeof entry.name === "string" && typeof entry.source === "string")
    .map((entry) => {
      const logo =
        entry.logoFile && SAFE_ICON_FILE.test(entry.logoFile)
          ? `/api/loom/marketplace/icon/${encodeURIComponent(entry.logoFile)}`
          : entry.logo;
      const normalized: PluginMarketplaceEntry = {
        id: entry.id,
        name: entry.name,
        displayName: entry.displayName,
        description: entry.description ?? "",
        keywords: Array.isArray(entry.keywords) ? entry.keywords : [],
        category: entry.category ?? null,
        logo: logo ?? null,
        homepage: entry.homepage ?? null,
        domains: Array.isArray(entry.domains) ? entry.domains : [],
        registry: entry.registry,
        source: entry.source,
        installedSource: entry.installedSource,
        hasConnector: Boolean(entry.hasConnector),
        skillCount: typeof entry.skillCount === "number" ? entry.skillCount : 0,
      };
      return {
        ...normalized,
        category: pluginCategory(normalized),
      };
    });
}

export interface PluginMarketplaceMirror {
  loadCatalog(): Promise<PluginMarketplaceEntry[] | null>;
  loadIcon(filename: string): Promise<{ body: Buffer; contentType: string } | null>;
  createRepoFetcher(fallback?: PluginRepoFetcher): PluginRepoFetcher;
}

export function createPluginMarketplaceMirror(
  options: { dataDir?: string; env?: NodeJS.ProcessEnv } = {},
): PluginMarketplaceMirror {
  const { dataDir, env = process.env } = options;
  let catalogCache: { expires: number; entries: PluginMarketplaceEntry[] } | null = null;
  let inflightCatalog: Promise<PluginMarketplaceEntry[] | null> | null = null;
  let backgroundCatalogRefresh: Promise<void> | null = null;

  const isDisabledInTest = (): boolean =>
    (env.VITEST === "true" || env.NODE_ENV === "test") &&
    !env.DESIGNPOD_PLUGIN_MARKETPLACE_CDN_BASE?.trim() &&
    !env.DESIGNPOD_GALLERY_MIRROR_URL?.trim();

  async function fetchRemoteCatalog(): Promise<PluginMarketplaceEntry[] | null> {
    const mirrorBase = resolvePluginMarketplaceMirrorBase(env);
    if (!mirrorBase) return null;
    try {
      const res = await fetch(`${mirrorBase}/index.json`, {
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
      });
      if (res.ok) {
        const text = await res.text();
        const parsed = JSON.parse(text) as MirroredCatalogManifest;
        if (Array.isArray(parsed.entries) && parsed.entries.length > 0) {
          void writeLocalCache("index.json", text, dataDir);
          return normalizeMirroredEntries(parsed.entries);
        }
      }
    } catch {
      // remote mirror unreachable; keep local snapshot
    }
    return null;
  }

  function triggerBackgroundCatalogRefresh(): void {
    if (backgroundCatalogRefresh) return;
    backgroundCatalogRefresh = (async () => {
      const remote = await fetchRemoteCatalog();
      if (remote && remote.length > 0) {
        catalogCache = { entries: remote, expires: Date.now() + CATALOG_CACHE_TTL_MS };
      }
    })().finally(() => {
      backgroundCatalogRefresh = null;
    });
  }

  async function fetchFreshCatalog(): Promise<PluginMarketplaceEntry[] | null> {
    if (isDisabledInTest()) return null;

    // Local snapshot returns in ~2ms; refresh from the cloud mirror in the background
    // so an unreachable or slow remote endpoint never stalls the Apps page.
    const local = await readLocalJson<MirroredCatalogManifest>("index.json", dataDir);
    if (local && Array.isArray(local.entries) && local.entries.length > 0) {
      triggerBackgroundCatalogRefresh();
      return normalizeMirroredEntries(local.entries);
    }

    return fetchRemoteCatalog();
  }

  async function loadCatalog(): Promise<PluginMarketplaceEntry[] | null> {
    if (catalogCache && catalogCache.expires > Date.now()) {
      return catalogCache.entries;
    }
    if (inflightCatalog) return inflightCatalog;
    inflightCatalog = (async () => {
      const entries = await fetchFreshCatalog();
      if (entries && entries.length > 0) {
        catalogCache = { entries, expires: Date.now() + CATALOG_CACHE_TTL_MS };
        return entries;
      }
      return catalogCache?.entries ?? null;
    })();
    try {
      return await inflightCatalog;
    } finally {
      inflightCatalog = null;
    }
  }

  async function loadPackage(
    ref: PluginSourceRef,
  ): Promise<{ files: PluginRepoFile[]; resolvedSha: string } | null> {
    if (isDisabledInTest()) return null;
    const installedSource = normalizeInstalledSource(
      ref.subdir ? `${ref.gitUrl}#${ref.subdir}` : ref.gitUrl,
    );
    const pkgFile = `packages/${sha1Short(installedSource)}.json`;

    const validatePayload = (
      payload: MirroredPackagePayload | null,
    ): { files: PluginRepoFile[]; resolvedSha: string } | null => {
      if (
        !payload?.resolvedSha ||
        !FULL_SHA.test(payload.resolvedSha) ||
        !Array.isArray(payload.files)
      ) {
        return null;
      }
      if (
        payload.installedSource &&
        normalizeInstalledSource(payload.installedSource).toLowerCase() !==
          installedSource.toLowerCase()
      ) {
        return null;
      }
      if (ref.ref && FULL_SHA.test(ref.ref) && ref.ref !== payload.resolvedSha) {
        return null;
      }
      const prefix = ref.subdir ? `${ref.subdir.replace(/^\/+|\/+$/g, "")}/` : "";
      const files = prefix
        ? payload.files.map((file) => ({
            path: file.path.startsWith(prefix) ? file.path : `${prefix}${file.path}`,
            content: file.content,
          }))
        : payload.files;
      return { files, resolvedSha: payload.resolvedSha };
    };

    const local = validatePayload(await readLocalJson<MirroredPackagePayload>(pkgFile, dataDir));
    if (local) return local;

    const mirrorBase = resolvePluginMarketplaceMirrorBase(env);
    if (mirrorBase) {
      try {
        const res = await fetch(`${mirrorBase}/${pkgFile}`, {
          signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        });
        if (res.ok) {
          const text = await res.text();
          const parsed = validatePayload(JSON.parse(text) as MirroredPackagePayload);
          if (parsed) {
            void writeLocalCache(pkgFile, text, dataDir);
            return parsed;
          }
        }
      } catch {
        // package unavailable from cloud mirror
      }
    }
    return null;
  }

  async function loadIcon(filename: string): Promise<{ body: Buffer; contentType: string } | null> {
    if (!SAFE_ICON_FILE.test(filename)) return null;
    const rel = `icons/${filename}`;
    const contentType = contentTypeForIcon(filename);

    for (const dir of resolveCandidateLocalDirs(dataDir)) {
      const full = join(dir, rel);
      if (!existsSync(full)) continue;
      try {
        const body = await readFile(full);
        if (body.byteLength > 0) return { body, contentType };
      } catch {
        // try next
      }
    }

    const mirrorBase = resolvePluginMarketplaceMirrorBase(env);
    if (mirrorBase) {
      try {
        const res = await fetch(`${mirrorBase}/${rel}`, {
          signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        });
        if (res.ok) {
          const body = Buffer.from(await res.arrayBuffer());
          if (body.byteLength > 0) {
            void writeLocalCache(rel, body, dataDir);
            return { body, contentType };
          }
        }
      } catch {
        // icon unavailable
      }
    }

    return null;
  }

  function createRepoFetcher(fallback: PluginRepoFetcher = fetchGitHubRepo): PluginRepoFetcher {
    return async (ref, signal) => {
      const mirrored = await loadPackage(ref);
      if (mirrored) return mirrored;
      return fallback(ref, signal);
    };
  }

  return {
    loadCatalog,
    loadIcon,
    createRepoFetcher,
  };
}
