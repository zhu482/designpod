import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { resolveCuratedAppsMirrorBase } from "../cloud-mirror.js";
import { isLoomZhLocale } from "../locale-utils.js";

export type CuratedAppCategory = "design" | "office" | "docs" | "efficiency";
export type CuratedAppConnectMode =
  | "remote_mcp_oauth"
  | "remote_mcp_none"
  | "remote_mcp_token"
  | "local_cli";

export interface CuratedAppCatalogMirrorItem {
  readonly id: string;
  readonly name: string;
  readonly nameZh?: string;
  readonly aliases: readonly string[];
  readonly domains: readonly string[];
  readonly category: CuratedAppCategory;
  readonly connectMode: CuratedAppConnectMode;
  readonly endpoint?: string;
  readonly tokenHeaderName?: string;
  readonly tokenPrefix?: string;
  readonly tokenHelpUrl?: string;
  readonly cliAppId?: string;
  readonly homepage: string;
  readonly logo: string | null;
  readonly description: string;
  readonly descriptionZh?: string;
}

interface RawCuratedAppsManifest {
  readonly schemaVersion?: number;
  readonly updatedAt?: string;
  readonly totalCount?: number;
  readonly items?: readonly Record<string, unknown>[];
}

export interface CuratedAppsCatalogSnapshot {
  readonly items: CuratedAppCatalogMirrorItem[];
  readonly updatedAt: string | null;
  readonly source: "cloud" | "cache";
}

export interface CuratedAppsMirror {
  loadCatalog(options?: { forceRefresh?: boolean }): Promise<CuratedAppsCatalogSnapshot | null>;
}

const CATALOG_CACHE_TTL_MS = 60_000;
const REMOTE_TIMEOUT_MS = 4_000;
const REMOTE_BACKOFF_MS = 30_000;
const SAFE_ID = /^[a-zA-Z0-9._-]{1,128}$/;

const VALID_CATEGORIES = new Set<CuratedAppCategory>(["design", "office", "docs", "efficiency"]);
const VALID_CONNECT_MODES = new Set<CuratedAppConnectMode>([
  "remote_mcp_oauth",
  "remote_mcp_none",
  "remote_mcp_token",
  "local_cli",
]);

function readNonEmptyString(val: unknown): string | undefined {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

function readOptionalString(val: unknown): string | undefined {
  return typeof val === "string" ? val : undefined;
}

function readStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
}

function normalizeManifestItems(
  rawItems: readonly Record<string, unknown>[],
): CuratedAppCatalogMirrorItem[] {
  const seen = new Set<string>();
  const out: CuratedAppCatalogMirrorItem[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const id = readNonEmptyString(item.id);
    if (!id || !SAFE_ID.test(id) || seen.has(id)) continue;

    const name = readNonEmptyString(item.name);
    const description = readNonEmptyString(item.description);
    const homepage = readNonEmptyString(item.homepage);
    const rawCategory = readNonEmptyString(item.category) as CuratedAppCategory | undefined;
    const rawConnectMode = readNonEmptyString(item.connectMode) as
      | CuratedAppConnectMode
      | undefined;
    if (
      !name ||
      !description ||
      !homepage ||
      !rawCategory ||
      !VALID_CATEGORIES.has(rawCategory) ||
      !rawConnectMode ||
      !VALID_CONNECT_MODES.has(rawConnectMode)
    ) {
      continue;
    }

    const endpoint = readNonEmptyString(item.endpoint);
    if (rawConnectMode !== "local_cli" && !endpoint) {
      continue;
    }

    const nameZh = readNonEmptyString(item.nameZh);
    const descriptionZh = readNonEmptyString(item.descriptionZh);
    const tokenHeaderName = readNonEmptyString(item.tokenHeaderName);
    const tokenPrefix = readOptionalString(item.tokenPrefix);
    const tokenHelpUrl = readNonEmptyString(item.tokenHelpUrl);
    const cliAppId = readNonEmptyString(item.cliAppId);
    const logo = readNonEmptyString(item.logo) ?? null;
    const aliases = readStringArray(item.aliases);
    const domains = readStringArray(item.domains);

    seen.add(id);
    out.push({
      id,
      name,
      ...(nameZh ? { nameZh } : {}),
      aliases,
      domains,
      category: rawCategory,
      connectMode: rawConnectMode,
      ...(endpoint ? { endpoint } : {}),
      ...(tokenHeaderName ? { tokenHeaderName } : {}),
      ...(tokenPrefix !== undefined ? { tokenPrefix } : {}),
      ...(tokenHelpUrl ? { tokenHelpUrl } : {}),
      ...(cliAppId ? { cliAppId } : {}),
      homepage,
      logo,
      description,
      ...(descriptionZh ? { descriptionZh } : {}),
    });
  }
  return out;
}

export function localizeCuratedAppItem(
  item: CuratedAppCatalogMirrorItem,
  locale?: string | null,
): CuratedAppCatalogMirrorItem {
  if (!isLoomZhLocale(locale)) return item;
  return {
    ...item,
    name: item.nameZh ?? item.name,
    description: item.descriptionZh ?? item.description,
  };
}

interface MirrorMeta {
  readonly etag?: string;
}

export function createCuratedAppsMirror(
  options: { dataDir?: string; env?: NodeJS.ProcessEnv; ttlMs?: number } = {},
): CuratedAppsMirror {
  const { dataDir, env = process.env, ttlMs = CATALOG_CACHE_TTL_MS } = options;

  let catalogCache: { expires: number; snapshot: CuratedAppsCatalogSnapshot } | null = null;
  let inflightCatalog: Promise<CuratedAppsCatalogSnapshot | null> | null = null;
  let cachedEtag: string | null = null;
  let remoteBackoffUntil = 0;

  const isDisabledInTest = (): boolean =>
    (env.VITEST === "true" || env.NODE_ENV === "test") &&
    !env.DESIGNPOD_CURATED_APPS_CDN_BASE?.trim() &&
    !env.DESIGNPOD_ASSETS_MIRROR_URL?.trim() &&
    !env.DESIGNPOD_GALLERY_MIRROR_URL?.trim();

  function cacheRoot(): string {
    return dataDir
      ? join(dataDir, "loom-engine", "curated-apps-cache")
      : resolve(process.cwd(), "data/loom-engine/curated-apps-cache");
  }

  function candidateReadDirs(): string[] {
    if (dataDir) {
      return [
        ...new Set([
          cacheRoot(),
          join(dataDir, "loom-engine", "curated-apps"),
          join(dataDir, "curated-apps-cache"),
          join(dataDir, "curated-apps"),
        ]),
      ];
    }
    const cwd = process.cwd();
    return [
      ...new Set([
        cacheRoot(),
        resolve(cwd, "data/loom-engine/curated-apps-cache"),
        resolve(cwd, "data/loom-engine/curated-apps"),
        resolve(cwd, "../../data/loom-engine/curated-apps-cache"),
        resolve(cwd, "../../data/loom-engine/curated-apps"),
      ]),
    ];
  }

  async function writeCacheAtomic(relativePath: string, body: string): Promise<void> {
    const full = join(cacheRoot(), relativePath);
    const tmp = `${full}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    try {
      await mkdir(dirname(full), { recursive: true });
      await writeFile(tmp, body, "utf8");
      await rename(tmp, full);
    } catch {
      // best-effort disk write-through
    }
  }

  async function readPersistedEtag(): Promise<string | null> {
    if (cachedEtag) return cachedEtag;
    const metaPath = join(cacheRoot(), "meta.json");
    if (!existsSync(metaPath)) return null;
    try {
      const parsed = JSON.parse(await readFile(metaPath, "utf8")) as MirrorMeta;
      if (typeof parsed.etag === "string" && parsed.etag.trim()) {
        cachedEtag = parsed.etag.trim();
        return cachedEtag;
      }
    } catch {
      // ignore corrupt meta
    }
    return null;
  }

  async function readCachedCatalog(): Promise<CuratedAppsCatalogSnapshot | null> {
    for (const dir of candidateReadDirs()) {
      for (const name of ["index.json", "catalog.json"]) {
        const full = join(dir, name);
        if (!existsSync(full)) continue;
        try {
          const raw = JSON.parse(await readFile(full, "utf8")) as unknown;
          const manifest =
            raw && typeof raw === "object" && !Array.isArray(raw)
              ? (raw as RawCuratedAppsManifest)
              : null;
          const rawItems = Array.isArray(raw)
            ? (raw as readonly Record<string, unknown>[])
            : manifest?.items;
          if (Array.isArray(rawItems)) {
            const items = normalizeManifestItems(rawItems);
            if (items.length > 0) {
              return {
                items,
                updatedAt: typeof manifest?.updatedAt === "string" ? manifest.updatedAt : null,
                source: "cache",
              };
            }
          }
        } catch {
          // try next candidate
        }
      }
    }
    return null;
  }

  async function fetchRemoteCatalog(
    existingSnapshot: CuratedAppsCatalogSnapshot | null,
    forceRefresh: boolean,
  ): Promise<CuratedAppsCatalogSnapshot | null> {
    if (isDisabledInTest()) return null;
    if (!forceRefresh && Date.now() < remoteBackoffUntil) return null;

    const mirrorBase = resolveCuratedAppsMirrorBase(env);
    if (!mirrorBase) return null;

    const etag = !forceRefresh && existingSnapshot ? await readPersistedEtag() : null;
    try {
      const res = await fetch(`${mirrorBase}/index.json`, {
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
        headers: {
          accept: "application/json",
          ...(etag ? { "If-None-Match": etag } : {}),
        },
      });
      if (res.status === 304 && existingSnapshot) {
        remoteBackoffUntil = 0;
        return existingSnapshot;
      }
      if (!res.ok) return null;
      remoteBackoffUntil = 0;
      const text = await res.text();
      const parsed = JSON.parse(text) as RawCuratedAppsManifest;
      if (!Array.isArray(parsed.items)) return null;
      const items = normalizeManifestItems(parsed.items);
      if (items.length === 0) return null;

      const nextEtag = res.headers.get("etag")?.trim() || null;
      cachedEtag = nextEtag;
      await Promise.all([
        writeCacheAtomic("index.json", text),
        ...(nextEtag ? [writeCacheAtomic("meta.json", JSON.stringify({ etag: nextEtag }))] : []),
      ]);

      return {
        items,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
        source: "cloud",
      };
    } catch {
      remoteBackoffUntil = Date.now() + REMOTE_BACKOFF_MS;
      return null;
    }
  }

  async function loadCatalog(
    opts: { forceRefresh?: boolean } = {},
  ): Promise<CuratedAppsCatalogSnapshot | null> {
    const forceRefresh = opts.forceRefresh === true;
    if (isDisabledInTest() && !dataDir) return null;

    if (!forceRefresh && catalogCache && catalogCache.expires > Date.now()) {
      return catalogCache.snapshot;
    }
    if (!forceRefresh && inflightCatalog) {
      return inflightCatalog;
    }

    const work = (async (): Promise<CuratedAppsCatalogSnapshot | null> => {
      const existing = catalogCache?.snapshot ?? (await readCachedCatalog());
      const remote = await fetchRemoteCatalog(existing, forceRefresh);
      if (remote && remote.items.length > 0) {
        catalogCache = { snapshot: remote, expires: Date.now() + ttlMs };
        return remote;
      }
      if (existing && existing.items.length > 0) {
        catalogCache = { snapshot: existing, expires: Date.now() + ttlMs };
        return existing;
      }
      return null;
    })();

    if (!forceRefresh) {
      inflightCatalog = work;
    }
    try {
      return await work;
    } finally {
      if (inflightCatalog === work) {
        inflightCatalog = null;
      }
    }
  }

  return { loadCatalog };
}
