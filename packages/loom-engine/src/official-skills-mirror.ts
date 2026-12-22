import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { resolveOfficialSkillsMirrorBase } from "./cloud-mirror.js";
import { isLoomZhLocale } from "./locale-utils.js";
import { officialSkillFilesPath, officialSkillReferences } from "./official-skill-files.js";

export { officialSkillFilesPath, officialSkillReferences };

export interface OfficialSkillPreset {
  readonly label: string;
  readonly prompt: string;
  readonly labelEn?: string;
  readonly promptEn?: string;
}

export interface OfficialSkillCatalogItem {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly titleEn?: string;
  readonly description: string;
  readonly descriptionEn?: string;
  readonly category: string;
  readonly categoryLabel: string;
  readonly categoryLabelEn?: string;
  readonly spec: string;
  readonly compatLabel: string;
  readonly compatLabelEn?: string;
  readonly previewImage?: string;
  readonly previewGallery?: readonly string[];
  readonly previewKind?: "image" | "motion-curve" | "placeholder";
  readonly sourceRepo?: string;
  readonly license?: string;
  readonly contentUrl?: string;
  readonly keywords: readonly string[];
  readonly keywordsEn?: readonly string[];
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
  loadReferences(slug: string, markdown: string): Promise<Record<string, string>>;
  loadMarkdown(slug: string): Promise<{ content: string; source: "cloud" | "cache" } | null>;
}

const CATALOG_CACHE_TTL_MS = 10 * 60_000;
const REMOTE_TIMEOUT_MS = 5_000;
const REMOTE_BACKOFF_MS = 60_000;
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

    const titleEn =
      typeof item.titleEn === "string" && item.titleEn.trim() ? item.titleEn.trim() : undefined;
    const descriptionEn =
      typeof item.descriptionEn === "string" && item.descriptionEn.trim()
        ? item.descriptionEn.trim()
        : undefined;
    const categoryLabelEn =
      typeof item.categoryLabelEn === "string" && item.categoryLabelEn.trim()
        ? item.categoryLabelEn.trim()
        : undefined;
    const compatLabelEn =
      typeof item.compatLabelEn === "string" && item.compatLabelEn.trim()
        ? item.compatLabelEn.trim()
        : undefined;
    const keywordsEn = Array.isArray(item.keywordsEn)
      ? item.keywordsEn.filter((kw): kw is string => typeof kw === "string" && kw.trim().length > 0)
      : undefined;

    const samplePrompts: OfficialSkillPreset[] = Array.isArray(item.samplePrompts)
      ? item.samplePrompts
          .filter(
            (preset): preset is OfficialSkillPreset =>
              Boolean(preset) &&
              typeof preset.label === "string" &&
              typeof preset.prompt === "string",
          )
          .map((preset) => {
            const labelEn =
              typeof preset.labelEn === "string" && preset.labelEn.trim()
                ? preset.labelEn.trim()
                : undefined;
            const promptEn =
              typeof preset.promptEn === "string" && preset.promptEn.trim()
                ? preset.promptEn.trim()
                : undefined;
            return {
              label: preset.label,
              prompt: preset.prompt,
              ...(labelEn ? { labelEn } : {}),
              ...(promptEn ? { promptEn } : {}),
            };
          })
      : [];

    out.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : slug,
      slug,
      title: typeof item.title === "string" ? item.title : slug,
      ...(titleEn ? { titleEn } : {}),
      description: typeof item.description === "string" ? item.description : "",
      ...(descriptionEn ? { descriptionEn } : {}),
      category: typeof item.category === "string" ? item.category : "image",
      categoryLabel: typeof item.categoryLabel === "string" ? item.categoryLabel : "图像生成",
      ...(categoryLabelEn ? { categoryLabelEn } : {}),
      spec: typeof item.spec === "string" ? item.spec : "",
      compatLabel: typeof item.compatLabel === "string" ? item.compatLabel : "",
      ...(compatLabelEn ? { compatLabelEn } : {}),
      ...(previewImage ? { previewImage } : {}),
      ...(previewGallery ? { previewGallery } : {}),
      ...(item.previewKind ? { previewKind: item.previewKind } : {}),
      ...(typeof item.sourceRepo === "string" ? { sourceRepo: item.sourceRepo } : {}),
      ...(typeof item.license === "string" ? { license: item.license } : {}),
      contentUrl: `/api/loom/official-skills/md/${encodeURIComponent(slug)}`,
      keywords: Array.isArray(item.keywords)
        ? item.keywords.filter((kw): kw is string => typeof kw === "string")
        : [],
      ...(keywordsEn && keywordsEn.length > 0 ? { keywordsEn } : {}),
      samplePrompts,
      verified: Boolean(item.verified),
      public: Boolean(item.public),
      content: typeof item.content === "string" ? item.content : "",
    });
  }
  return out;
}

export function localizeOfficialSkillItem(
  item: OfficialSkillCatalogItem,
  locale?: string | null,
): OfficialSkillCatalogItem {
  if (isLoomZhLocale(locale)) return item;
  const titleEn = item.titleEn?.trim();
  const descriptionEn = item.descriptionEn?.trim();
  const categoryLabelEn = item.categoryLabelEn?.trim();
  const compatLabelEn = item.compatLabelEn?.trim();
  const keywordsEn = item.keywordsEn && item.keywordsEn.length > 0 ? item.keywordsEn : undefined;

  return {
    ...item,
    title: titleEn || item.title,
    description: descriptionEn || item.description,
    categoryLabel: categoryLabelEn || item.categoryLabel,
    compatLabel: compatLabelEn || item.compatLabel,
    keywords: keywordsEn ?? item.keywords,
    samplePrompts: item.samplePrompts.map((preset) => {
      const labelEn = preset.labelEn?.trim();
      const promptEn = preset.promptEn?.trim();
      if (!labelEn && !promptEn) return preset;
      return {
        ...preset,
        label: labelEn || preset.label,
        prompt: promptEn || preset.prompt,
      };
    }),
  };
}

export function createOfficialSkillsMirror(
  options: { dataDir?: string; env?: NodeJS.ProcessEnv } = {},
): OfficialSkillsMirror {
  const { dataDir, env = process.env } = options;

  let catalogCache: { expires: number; snapshot: OfficialSkillsCatalogSnapshot } | null = null;
  let inflightCatalog: Promise<OfficialSkillsCatalogSnapshot | null> | null = null;
  let backgroundCatalogRefresh: Promise<void> | null = null;
  let remoteBackoffUntil = 0;

  const isRemoteBackedOff = (): boolean => Date.now() < remoteBackoffUntil;

  const isDisabledInTest = (): boolean =>
    (env.VITEST === "true" || env.NODE_ENV === "test") &&
    !env.DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE?.trim() &&
    !env.DESIGNPOD_GALLERY_MIRROR_URL?.trim();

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
    if (isDisabledInTest() || isRemoteBackedOff()) return null;
    const mirrorBase = resolveOfficialSkillsMirrorBase(env);
    if (!mirrorBase) return null;
    try {
      const res = await fetch(`${mirrorBase}/index.json`, {
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      remoteBackoffUntil = 0;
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
      remoteBackoffUntil = Date.now() + REMOTE_BACKOFF_MS;
      return null;
    }
  }

  function triggerBackgroundRefresh(): void {
    if (backgroundCatalogRefresh || isDisabledInTest()) return;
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
    if (isDisabledInTest() && !dataDir) return null;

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
        const cached = await readCachedCatalog();
        if (cached) {
          catalogCache = { snapshot: cached, expires: Date.now() + CATALOG_CACHE_TTL_MS };
          return cached;
        }
        return catalogCache?.snapshot ?? null;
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

    for (const dir of candidateReadDirs()) {
      const full = join(dir, rel);
      if (!existsSync(full)) continue;
      try {
        const body = await readFile(full);
        if (body.byteLength > 0) return { body, contentType };
      } catch {
        // try next
      }
    }

    if (!isDisabledInTest() && !isRemoteBackedOff()) {
      const mirrorBase = resolveOfficialSkillsMirrorBase(env);
      if (mirrorBase) {
        try {
          const res = await fetch(`${mirrorBase}/${rel}`, {
            signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
          });
          if (res.ok) {
            remoteBackoffUntil = 0;
            const body = Buffer.from(await res.arrayBuffer());
            if (body.byteLength > 0) {
              void writeCacheFile(rel, body);
              return { body, contentType };
            }
          }
        } catch {
          remoteBackoffUntil = Date.now() + REMOTE_BACKOFF_MS;
          // fall through
        }
      }
    }

    return null;
  }

  async function loadMarkdown(
    slug: string,
  ): Promise<{ content: string; source: "cloud" | "cache" } | null> {
    const cleanSlug = slug.replace(/\.md$/i, "").trim();
    if (!SAFE_SLUG.test(cleanSlug)) return null;
    return loadText(`md/${cleanSlug}.md`);
  }

  /**
   * Loads any published companion references for the exact markdown version.
   * Missing or partial bundles degrade cleanly to the available subset so skills
   * without uploaded companion directories stay installable and usable.
   */
  async function loadReferences(slug: string, markdown: string): Promise<Record<string, string>> {
    const cleanSlug = slug.replace(/\.md$/i, "").trim();
    const paths = officialSkillReferences(markdown);
    if (!paths.length || !SAFE_SLUG.test(cleanSlug)) return {};
    const bundle = await loadText(officialSkillFilesPath(cleanSlug, markdown));
    if (!bundle) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(bundle.content);
    } catch {
      return {};
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const record = parsed as Record<string, unknown>;
    const files: Record<string, string> = {};
    for (const rel of paths) {
      if (!Object.hasOwn(record, rel)) continue;
      const text = record[rel];
      if (typeof text === "string" && text.trim()) {
        files[rel] = text;
      }
    }
    return files;
  }

  async function loadText(rel: string): ReturnType<OfficialSkillsMirror["loadMarkdown"]> {
    if (!isDisabledInTest() && !isRemoteBackedOff()) {
      const mirrorBase = resolveOfficialSkillsMirrorBase(env);
      if (mirrorBase) {
        try {
          const res = await fetch(`${mirrorBase}/${rel}`, {
            signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
          });
          if (res.ok) {
            remoteBackoffUntil = 0;
            const content = await res.text();
            if (content.trim().length > 0) {
              void writeCacheFile(rel, content);
              return { content, source: "cloud" };
            }
          }
        } catch {
          remoteBackoffUntil = Date.now() + REMOTE_BACKOFF_MS;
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
    loadReferences,
  };
}
