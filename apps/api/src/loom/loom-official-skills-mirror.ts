import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { resolveOfficialSkillsMirrorBase } from "@loom/engine";

export interface OfficialSkillPreset {
  readonly label: string;
  readonly prompt: string;
}

export interface OfficialSkillCatalogItem {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly categoryLabel: string;
  readonly spec: string;
  readonly compatLabel: string;
  readonly previewImage?: string;
  readonly previewGallery?: readonly string[];
  readonly previewKind?: "image" | "motion-curve" | "placeholder";
  readonly sourceRepo?: string;
  readonly license?: string;
  readonly contentUrl?: string;
  readonly keywords: readonly string[];
  readonly samplePrompts: readonly OfficialSkillPreset[];
  readonly verified: boolean;
  readonly public: boolean;
  readonly content: string;
}

interface RawOfficialSkillManifestItem extends Omit<OfficialSkillCatalogItem, "contentUrl"> {
  readonly contentPath?: string;
  readonly contentUrl?: string;
}

interface RawOfficialSkillsManifest {
  readonly schemaVersion?: number;
  readonly updatedAt?: string;
  readonly totalCount?: number;
  readonly items?: readonly RawOfficialSkillManifestItem[];
}

export interface OfficialSkillsCatalogSnapshot {
  readonly items: OfficialSkillCatalogItem[];
  readonly updatedAt: string | null;
  readonly source: "cloud" | "cache";
}

export interface OfficialSkillsMirror {
  loadCatalog(options?: { forceRefresh?: boolean }): Promise<OfficialSkillsCatalogSnapshot | null>;
  loadPreview(filename: string): Promise<{ body: Buffer; contentType: string } | null>;
  loadMarkdown(slug: string): Promise<{ content: string; source: "cloud" | "cache" } | null>;
}

const CATALOG_CACHE_TTL_MS = 10 * 60_000;
const REMOTE_TIMEOUT_MS = 5_000;
const SAFE_PREVIEW_FILE = /^[a-zA-Z0-9._-]{1,160}\.(jpe?g|png|webp|gif|avif|svg)$/i;
const SAFE_SLUG = /^[a-zA-Z0-9._-]{1,128}$/;

function contentTypeForPreview(filename: string): string {
  const ext = extname(filename).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".avif") return "image/avif";
  if (ext === ".svg") return "image/svg+xml";
  return "image/jpeg";
}

function extractPreviewFilename(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const cleaned = raw.trim().split("?")[0]!.split("#")[0]!;
  const base = basename(cleaned);
  return SAFE_PREVIEW_FILE.test(base) ? base : null;
}

function normalizeManifestItems(
  rawItems: readonly RawOfficialSkillManifestItem[],
): OfficialSkillCatalogItem[] {
  const out: OfficialSkillCatalogItem[] = [];
  for (const item of rawItems) {
    if (!item || typeof item.slug !== "string" || !SAFE_SLUG.test(item.slug.trim())) {
      continue;
    }
    const slug = item.slug.trim();
    const galleryFiles: string[] = [];
    if (Array.isArray(item.previewGallery)) {
      for (const entry of item.previewGallery) {
        const fname = extractPreviewFilename(entry);
        if (fname && !galleryFiles.includes(fname)) {
          galleryFiles.push(fname);
        }
      }
    }
    const primaryFile = extractPreviewFilename(item.previewImage) ?? galleryFiles[0] ?? null;
    if (primaryFile && !galleryFiles.includes(primaryFile)) {
      galleryFiles.unshift(primaryFile);
    }

    const previewImage = primaryFile
      ? `/api/loom/official-skills/preview/${encodeURIComponent(primaryFile)}`
      : undefined;
    const previewGallery =
      galleryFiles.length > 0
        ? galleryFiles.map((f) => `/api/loom/official-skills/preview/${encodeURIComponent(f)}`)
        : undefined;

    out.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : slug,
      slug,
      title: typeof item.title === "string" ? item.title : slug,
      description: typeof item.description === "string" ? item.description : "",
      category: typeof item.category === "string" ? item.category : "image",
      categoryLabel: typeof item.categoryLabel === "string" ? item.categoryLabel : "图像生成",
      spec: typeof item.spec === "string" ? item.spec : "",
      compatLabel: typeof item.compatLabel === "string" ? item.compatLabel : "",
      ...(previewImage ? { previewImage } : {}),
      ...(previewGallery ? { previewGallery } : {}),
      ...(item.previewKind ? { previewKind: item.previewKind } : {}),
      ...(typeof item.sourceRepo === "string" ? { sourceRepo: item.sourceRepo } : {}),
      ...(typeof item.license === "string" ? { license: item.license } : {}),
      contentUrl: `/api/loom/official-skills/md/${encodeURIComponent(slug)}`,
      keywords: Array.isArray(item.keywords)
        ? item.keywords.filter((kw): kw is string => typeof kw === "string")
        : [],
      samplePrompts: Array.isArray(item.samplePrompts) ? item.samplePrompts : [],
      verified: Boolean(item.verified),
      public: Boolean(item.public),
      content: typeof item.content === "string" ? item.content : "",
    });
  }
  return out;
}

export function createOfficialSkillsMirror(
  options: { dataDir?: string; env?: NodeJS.ProcessEnv } = {},
): OfficialSkillsMirror {
  const { dataDir, env = process.env } = options;

  let catalogCache: { expires: number; snapshot: OfficialSkillsCatalogSnapshot } | null = null;
  let inflightCatalog: Promise<OfficialSkillsCatalogSnapshot | null> | null = null;
  let backgroundCatalogRefresh: Promise<void> | null = null;

  const isDisabledInTest = (): boolean =>
    (env.VITEST === "true" || env.NODE_ENV === "test") &&
    !env.LOOM_OFFICIAL_SKILLS_CDN_BASE?.trim() &&
    !env.LOOM_GALLERY_MIRROR_URL?.trim();

  function cacheRoot(): string {
    return dataDir
      ? join(dataDir, "loom-engine", "official-skills-cache")
      : resolve(process.cwd(), "data/loom-engine/official-skills-cache");
  }

  function candidateReadDirs(): string[] {
    if (dataDir) {
      return [
        ...new Set([
          cacheRoot(),
          join(dataDir, "loom-engine", "official-skills"),
          join(dataDir, "official-skills-cache"),
          join(dataDir, "official-skills"),
        ]),
      ];
    }
    const cwd = process.cwd();
    return [
      ...new Set([
        cacheRoot(),
        resolve(cwd, "data/loom-engine/official-skills-cache"),
        resolve(cwd, "data/loom-engine/official-skills"),
        resolve(cwd, "../../data/loom-engine/official-skills-cache"),
        resolve(cwd, "../../data/loom-engine/official-skills"),
      ]),
    ];
  }

  async function writeCacheFile(relativePath: string, body: Buffer | string): Promise<void> {
    const full = join(cacheRoot(), relativePath);
    try {
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, body);
    } catch {
      // best-effort read-through disk cache
    }
  }

  async function readCachedCatalog(): Promise<OfficialSkillsCatalogSnapshot | null> {
    for (const dir of candidateReadDirs()) {
      for (const candidateName of ["index.json", "catalog.json"]) {
        const full = join(dir, candidateName);
        if (!existsSync(full)) continue;
        try {
          const parsed = JSON.parse(await readFile(full, "utf8")) as RawOfficialSkillsManifest;
          if (Array.isArray(parsed.items) && parsed.items.length > 0) {
            return {
              items: normalizeManifestItems(parsed.items),
              updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
              source: "cache",
            };
          }
        } catch {
          // try next candidate
        }
      }
    }
    return null;
  }

  async function fetchRemoteCatalog(): Promise<OfficialSkillsCatalogSnapshot | null> {
    const mirrorBase = resolveOfficialSkillsMirrorBase(env);
    if (!mirrorBase) return null;
    try {
      const res = await fetch(`${mirrorBase}/index.json`, {
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const text = await res.text();
      const parsed = JSON.parse(text) as RawOfficialSkillsManifest;
      if (!Array.isArray(parsed.items) || parsed.items.length === 0) return null;
      void writeCacheFile("index.json", text);
      return {
        items: normalizeManifestItems(parsed.items),
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
        source: "cloud",
      };
    } catch {
      return null;
    }
  }

  function triggerBackgroundRefresh(): void {
    if (backgroundCatalogRefresh) return;
    backgroundCatalogRefresh = (async () => {
      const remote = await fetchRemoteCatalog();
      if (remote && remote.items.length > 0) {
        catalogCache = { snapshot: remote, expires: Date.now() + CATALOG_CACHE_TTL_MS };
      }
    })().finally(() => {
      backgroundCatalogRefresh = null;
    });
  }

  async function loadCatalog(
    opts: { forceRefresh?: boolean } = {},
  ): Promise<OfficialSkillsCatalogSnapshot | null> {
    if (isDisabledInTest()) return null;

    if (!opts.forceRefresh && catalogCache && catalogCache.expires > Date.now()) {
      return catalogCache.snapshot;
    }
    if (!opts.forceRefresh && inflightCatalog) {
      return inflightCatalog;
    }

    const work = (async (): Promise<OfficialSkillsCatalogSnapshot | null> => {
      if (opts.forceRefresh) {
        const remote = await fetchRemoteCatalog();
        if (remote) {
          catalogCache = { snapshot: remote, expires: Date.now() + CATALOG_CACHE_TTL_MS };
          return remote;
        }
        return (await readCachedCatalog()) ?? catalogCache?.snapshot ?? null;
      }

      const cached = await readCachedCatalog();
      if (cached && cached.items.length > 0) {
        catalogCache = { snapshot: cached, expires: Date.now() + CATALOG_CACHE_TTL_MS };
        triggerBackgroundRefresh();
        return cached;
      }

      const remote = await fetchRemoteCatalog();
      if (remote && remote.items.length > 0) {
        catalogCache = { snapshot: remote, expires: Date.now() + CATALOG_CACHE_TTL_MS };
        return remote;
      }
      return catalogCache?.snapshot ?? null;
    })();

    if (!opts.forceRefresh) {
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

  async function loadPreview(
    filename: string,
  ): Promise<{ body: Buffer; contentType: string } | null> {
    if (!SAFE_PREVIEW_FILE.test(filename)) return null;
    const rel = `previews/${filename}`;
    const contentType = contentTypeForPreview(filename);

    // 1. Check read-through disk cache first for instant image rendering.
    const cacheFile = join(cacheRoot(), rel);
    if (existsSync(cacheFile)) {
      try {
        const body = await readFile(cacheFile);
        if (body.byteLength > 0) return { body, contentType };
      } catch {
        // fall through
      }
    }

    // 2. Fetch lazily from Tencent Cloud mirror and persist into local cache.
    if (!isDisabledInTest()) {
      const mirrorBase = resolveOfficialSkillsMirrorBase(env);
      if (mirrorBase) {
        try {
          const res = await fetch(`${mirrorBase}/${rel}`, {
            signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
          });
          if (res.ok) {
            const body = Buffer.from(await res.arrayBuffer());
            if (body.byteLength > 0) {
              void writeCacheFile(rel, body);
              return { body, contentType };
            }
          }
        } catch {
          // fall through to local fallback dirs
        }
      }
    }

    // 3. Fallback to any local snapshot directory if offline.
    for (const dir of candidateReadDirs()) {
      const full = join(dir, rel);
      if (full === cacheFile || !existsSync(full)) continue;
      try {
        const body = await readFile(full);
        if (body.byteLength > 0) return { body, contentType };
      } catch {
        // try next
      }
    }
    return null;
  }

  async function loadMarkdown(
    slug: string,
  ): Promise<{ content: string; source: "cloud" | "cache" } | null> {
    const cleanSlug = slug.replace(/\.md$/i, "").trim();
    if (!SAFE_SLUG.test(cleanSlug)) return null;
    const rel = `md/${cleanSlug}.md`;

    // Cloud-first on demand: installing or using a skill always fetches the latest
    // cloud SKILL.md when online, and caches it to disk for offline resilience.
    if (!isDisabledInTest()) {
      const mirrorBase = resolveOfficialSkillsMirrorBase(env);
      if (mirrorBase) {
        try {
          const res = await fetch(`${mirrorBase}/${rel}`, {
            signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
          });
          if (res.ok) {
            const content = await res.text();
            if (content.trim().length > 0) {
              void writeCacheFile(rel, content);
              return { content, source: "cloud" };
            }
          }
        } catch {
          // offline fallback below
        }
      }
    }

    for (const dir of candidateReadDirs()) {
      const full = join(dir, rel);
      if (!existsSync(full)) continue;
      try {
        const content = await readFile(full, "utf8");
        if (content.trim().length > 0) {
          return { content, source: "cache" };
        }
      } catch {
        // try next
      }
    }
    return null;
  }

  return {
    loadCatalog,
    loadPreview,
    loadMarkdown,
  };
}
