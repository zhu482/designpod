import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { resolveAssistantsMirrorBase } from "../cloud-mirror.js";
import { isLoomZhLocale } from "../locale-utils.js";

export type CuratedAssistantRole = "planning" | "brand" | "ux" | "motion" | "research";
export type CuratedAssistantTint = "lavender" | "apricot" | "neutral";
export type CuratedAssistantIconKey =
  | "chief"
  | "research"
  | "builder"
  | "brand"
  | "launch"
  | "product";

export interface CuratedAssistantCatalogItem {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
  readonly nameEn?: string;
  readonly summary: string;
  readonly summaryEn?: string;
  readonly instructions: string;
  readonly instructionsEn?: string;
  readonly role: CuratedAssistantRole;
  readonly tags: readonly string[];
  readonly tagsEn?: readonly string[];
  readonly skillsCount: number;
  readonly verified: boolean;
  readonly public: boolean;
  readonly tint: CuratedAssistantTint;
  readonly iconKey: CuratedAssistantIconKey;
}

interface RawAssistantsManifest {
  readonly schemaVersion?: number;
  readonly updatedAt?: string;
  readonly totalCount?: number;
  readonly items?: readonly Record<string, unknown>[];
}

export interface AssistantsCatalogSnapshot {
  readonly items: CuratedAssistantCatalogItem[];
  readonly updatedAt: string | null;
  readonly source: "cloud" | "cache";
}

export interface AssistantsMirror {
  loadCatalog(options?: { forceRefresh?: boolean }): Promise<AssistantsCatalogSnapshot | null>;
}

const CATALOG_CACHE_TTL_MS = 60_000;
const REMOTE_TIMEOUT_MS = 4_000;
const REMOTE_BACKOFF_MS = 30_000;
const SAFE_ID = /^[a-zA-Z0-9._-]{1,128}$/;

const VALID_ROLES = new Set<CuratedAssistantRole>([
  "planning",
  "brand",
  "ux",
  "motion",
  "research",
]);
const VALID_TINTS = new Set<CuratedAssistantTint>(["lavender", "apricot", "neutral"]);
const VALID_ICONS = new Set<CuratedAssistantIconKey>([
  "chief",
  "research",
  "builder",
  "brand",
  "launch",
  "product",
]);

function readNonEmptyString(val: unknown): string | undefined {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

function readStringArray(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const out = val
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  return out.length > 0 ? out : undefined;
}

function normalizeManifestItems(
  rawItems: readonly Record<string, unknown>[],
): CuratedAssistantCatalogItem[] {
  const seen = new Set<string>();
  const out: CuratedAssistantCatalogItem[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const id = readNonEmptyString(item.id);
    if (!id || !SAFE_ID.test(id) || seen.has(id)) continue;

    const name = readNonEmptyString(item.name) ?? readNonEmptyString(item.nameEn);
    const summary = readNonEmptyString(item.summary) ?? readNonEmptyString(item.summaryEn);
    const instructions =
      readNonEmptyString(item.instructions) ?? readNonEmptyString(item.instructionsEn);
    if (!name || !summary || !instructions) continue;

    const handle = readNonEmptyString(item.handle) ?? `@studio/${id}`;
    const rawRole = readNonEmptyString(item.role) as CuratedAssistantRole | undefined;
    const role: CuratedAssistantRole = rawRole && VALID_ROLES.has(rawRole) ? rawRole : "planning";
    const rawTint = readNonEmptyString(item.tint) as CuratedAssistantTint | undefined;
    const tint: CuratedAssistantTint = rawTint && VALID_TINTS.has(rawTint) ? rawTint : "neutral";
    const rawIcon = readNonEmptyString(item.iconKey) as CuratedAssistantIconKey | undefined;
    const iconKey: CuratedAssistantIconKey =
      rawIcon && VALID_ICONS.has(rawIcon) ? rawIcon : "product";

    const nameEn = readNonEmptyString(item.nameEn);
    const summaryEn = readNonEmptyString(item.summaryEn);
    const instructionsEn = readNonEmptyString(item.instructionsEn);
    const tags = readStringArray(item.tags) ?? readStringArray(item.tagsEn) ?? [];
    const tagsEn = readStringArray(item.tagsEn);
    const skillsCount =
      typeof item.skillsCount === "number" && Number.isFinite(item.skillsCount)
        ? Math.max(0, Math.floor(item.skillsCount))
        : 0;

    seen.add(id);
    out.push({
      id,
      handle,
      name,
      ...(nameEn ? { nameEn } : {}),
      summary,
      ...(summaryEn ? { summaryEn } : {}),
      instructions,
      ...(instructionsEn ? { instructionsEn } : {}),
      role,
      tags,
      ...(tagsEn ? { tagsEn } : {}),
      skillsCount,
      verified: item.verified !== false,
      public: item.public !== false,
      tint,
      iconKey,
    });
  }
  return out;
}

export function localizeAssistantItem(
  item: CuratedAssistantCatalogItem,
  locale?: string | null,
): CuratedAssistantCatalogItem {
  if (isLoomZhLocale(locale)) return item;
  return {
    ...item,
    name: item.nameEn ?? item.name,
    summary: item.summaryEn ?? item.summary,
    instructions: item.instructionsEn ?? item.instructions,
    tags: item.tagsEn && item.tagsEn.length > 0 ? item.tagsEn : item.tags,
  };
}

interface MirrorMeta {
  readonly etag?: string;
}

export function createAssistantsMirror(
  options: { dataDir?: string; env?: NodeJS.ProcessEnv; ttlMs?: number } = {},
): AssistantsMirror {
  const { dataDir, env = process.env, ttlMs = CATALOG_CACHE_TTL_MS } = options;

  let catalogCache: { expires: number; snapshot: AssistantsCatalogSnapshot } | null = null;
  let inflightCatalog: Promise<AssistantsCatalogSnapshot | null> | null = null;
  let cachedEtag: string | null = null;
  let remoteBackoffUntil = 0;

  const isDisabledInTest = (): boolean =>
    (env.VITEST === "true" || env.NODE_ENV === "test") &&
    !env.DESIGNPOD_ASSISTANTS_CDN_BASE?.trim() &&
    !env.DESIGNPOD_ASSETS_MIRROR_URL?.trim() &&
    !env.DESIGNPOD_GALLERY_MIRROR_URL?.trim();

  function cacheRoot(): string {
    return dataDir
      ? join(dataDir, "loom-engine", "assistants-cache")
      : resolve(process.cwd(), "data/loom-engine/assistants-cache");
  }

  function candidateReadDirs(): string[] {
    if (dataDir) {
      return [
        ...new Set([
          cacheRoot(),
          join(dataDir, "loom-engine", "assistants"),
          join(dataDir, "assistants-cache"),
          join(dataDir, "assistants"),
        ]),
      ];
    }
    const cwd = process.cwd();
    return [
      ...new Set([
        cacheRoot(),
        resolve(cwd, "data/loom-engine/assistants-cache"),
        resolve(cwd, "data/loom-engine/assistants"),
        resolve(cwd, "../../data/loom-engine/assistants-cache"),
        resolve(cwd, "../../data/loom-engine/assistants"),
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

  async function readCachedCatalog(): Promise<AssistantsCatalogSnapshot | null> {
    for (const dir of candidateReadDirs()) {
      for (const name of ["index.json", "catalog.json"]) {
        const full = join(dir, name);
        if (!existsSync(full)) continue;
        try {
          const parsed = JSON.parse(await readFile(full, "utf8")) as RawAssistantsManifest;
          if (Array.isArray(parsed.items)) {
            const items = normalizeManifestItems(parsed.items);
            if (items.length > 0) {
              return {
                items,
                updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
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
    existingSnapshot: AssistantsCatalogSnapshot | null,
    forceRefresh: boolean,
  ): Promise<AssistantsCatalogSnapshot | null> {
    if (isDisabledInTest()) return null;
    if (!forceRefresh && Date.now() < remoteBackoffUntil) return null;

    const mirrorBase = resolveAssistantsMirrorBase(env);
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
      const parsed = JSON.parse(text) as RawAssistantsManifest;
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
  ): Promise<AssistantsCatalogSnapshot | null> {
    const forceRefresh = opts.forceRefresh === true;
    if (isDisabledInTest() && !dataDir) return null;

    if (!forceRefresh && catalogCache && catalogCache.expires > Date.now()) {
      return catalogCache.snapshot;
    }
    if (!forceRefresh && inflightCatalog) {
      return inflightCatalog;
    }

    const work = (async (): Promise<AssistantsCatalogSnapshot | null> => {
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
