import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { LoomCanvasFileEntry } from "@designpod/canvas-contracts/ipc";

const MAX_HEAD_BYTES = 12 * 1024;
const MAX_META_CACHE_ENTRIES = 2000;
const MAX_STATE_CACHE_ENTRIES = 200;
const EMPTY_FILE_HASH = "e3b0c44298fc1c149afbf4c8996fb924";

const INTERNAL_SLUG_RE =
  /^(?:canvas-)?(?:basic-(?:text|sketch|page|storyboard|video|audio|table)|ppt|webpage|page|doc|clip|sketch)-[a-z0-9_-]+$/i;

const GENERIC_TITLES = new Set([
  "未命名",
  "未命名文档",
  "未命名网页",
  "未命名演示",
  "未命名演示文稿",
  "未命名白板",
  "未命名推演",
  "未命名文件",
  "未命名表格",
  "未命名视频",
  "未命名分镜",
  "文档",
  "文本",
  "网页",
  "演示文稿",
  "ppt",
  "白板",
  "推演",
  "思考白板",
  "document",
  "untitled",
  "untitled document",
  "index",
  "page",
  "presentation",
  "slide",
  "slides",
  "html",
]);

const LEADING_TIMESTAMP_RE = /^\d{10,14}[-_]+/;
const IMPORT_SUFFIX_RE = /-[a-z0-9]{7,9}-[a-z0-9]{4}(?=\.[^.]+$)/i;
const HASH_FILENAME_RE = /^[0-9a-f]{12,}(?:\.[a-z0-9]{1,8})?$/i;

const STRIP_DISPLAY_EXT_RE =
  /\.(?:reasoning\.json|sketch\.json|storyboard\.json|timeline\.json|video-edit\.json|deck\.html?|slides\.html?|ppt\.html?|html?|markdown|md|txt)$/i;

interface CachedFileHeadMeta {
  mtimeMs: number;
  size: number;
  title?: string;
  excerpt?: string;
  isPresentation?: boolean;
  dedupKey?: string;
}

interface CachedFileHash {
  mtimeMs: number;
  size: number;
  contentHash: string;
}

interface CachedCanvasStateTitles {
  mtimeMs: number;
  titles: Map<string, string>;
}

const fileHeadCache = new Map<string, CachedFileHeadMeta>();
const fileHashCache = new Map<string, CachedFileHash>();
const stateTitlesCache = new Map<string, CachedCanvasStateTitles>();

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function normalizeRelPath(raw: string): string {
  return raw.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

export function isGenericOrInternalTitle(raw: string | undefined | null): boolean {
  const value = (raw ?? "").trim();
  if (!value) return true;
  if (GENERIC_TITLES.has(value.toLowerCase())) return true;
  const stem = value.replace(STRIP_DISPLAY_EXT_RE, "").trim();
  if (!stem || GENERIC_TITLES.has(stem.toLowerCase())) return true;
  if (INTERNAL_SLUG_RE.test(stem) || INTERNAL_SLUG_RE.test(value)) return true;
  return false;
}

export function isPresentationRelPath(filePath: string): boolean {
  const normalized = normalizeRelPath(filePath).toLowerCase();
  if (/\.(pptx?|key|odp)$/i.test(normalized)) return true;
  if (!/\.html?$/i.test(normalized)) return false;
  if (normalized.startsWith("outputs/presentations/")) return true;
  const leaf = normalized.split("/").at(-1) ?? "";
  return (
    leaf.startsWith("canvas-ppt-") ||
    leaf.endsWith(".deck.html") ||
    leaf.endsWith(".slides.html") ||
    leaf.endsWith(".ppt.html") ||
    /(?:^|[/_-])(?:ppt|deck|slide|slides|presentation)(?:[/_.-]|$)/i.test(leaf)
  );
}

function fallbackTitleForInternalSlug(filePath: string, isPresentation?: boolean): string {
  const lower = filePath.toLowerCase();
  if (isPresentation || isPresentationRelPath(lower)) return "未命名演示文稿";
  if (/\.html?$/i.test(lower)) return "未命名网页";
  if (/\.(?:reasoning|sketch)\.json$/i.test(lower)) return "思考白板";
  if (/\.storyboard\.json$/i.test(lower)) return "分镜脚本";
  if (/\.(?:timeline|video-edit)\.json$/i.test(lower)) return "剪辑工程";
  if (/\.(?:md|markdown|txt)$/i.test(lower)) return "未命名文档";
  return "未命名文件";
}

export function cleanDisplayFileName(
  filePath: string,
  options?: { isPresentation?: boolean },
): string {
  const leaf = normalizeRelPath(filePath).split("/").filter(Boolean).at(-1) || filePath;
  let cleaned = leaf;
  // Strip up to two leading epoch timestamps (e.g. `1796308743553-品牌_AI.pdf`).
  for (let i = 0; i < 2; i += 1) {
    const next = cleaned.replace(LEADING_TIMESTAMP_RE, "");
    if (next && next !== cleaned) {
      cleaned = next;
    } else {
      break;
    }
  }
  const rawStemBeforeSuffix = cleaned.replace(STRIP_DISPLAY_EXT_RE, "").trim();
  if (!rawStemBeforeSuffix || INTERNAL_SLUG_RE.test(rawStemBeforeSuffix)) {
    return fallbackTitleForInternalSlug(filePath, options?.isPresentation);
  }
  cleaned = cleaned.replace(IMPORT_SUFFIX_RE, "");
  const stem = cleaned.replace(STRIP_DISPLAY_EXT_RE, "").trim();
  if (!stem || INTERNAL_SLUG_RE.test(stem)) {
    return fallbackTitleForInternalSlug(filePath, options?.isPresentation);
  }
  if (STRIP_DISPLAY_EXT_RE.test(cleaned)) {
    return stem;
  }
  return cleaned;
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^#+\s*/, "")
    .replace(/^>\s*/, "")
    .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/^\d+\.\s+/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function stripMarkdownFrontmatter(raw: string): string {
  if (!raw.startsWith("---")) return raw;
  const endMatch = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(raw);
  return endMatch ? raw.slice(endMatch[0].length) : raw;
}

function detectStarterHtmlDedupKey(plainBody: string, isPresentation: boolean): string | undefined {
  const compact = plainBody.replace(/\s+/g, "");
  if (!compact) return undefined;
  if (isPresentation) {
    if (
      compact.includes("让想法从画布生长为专业演示文稿") &&
      (compact.includes("所见即所得，同时保留AI原生上限") ||
        compact.includes("点击左侧页面切换并排序") ||
        compact.includes("PRESENTATION01/03"))
    ) {
      return "starter:presentation";
    }
    return undefined;
  }
  if (
    compact.includes("让想法从画布直接生长为真实网页") &&
    (compact.includes("LoomStudio") ||
      compact.includes("双击任意文本可直接修改文案") ||
      compact.includes("点击任意文字可直接改字或调样式"))
  ) {
    return "starter:webpage";
  }
  return undefined;
}

function extractHtmlMeta(
  relPath: string,
  headText: string,
): { title?: string; excerpt?: string; isPresentation: boolean; dedupKey?: string } {
  const isPresentation =
    isPresentationRelPath(relPath) ||
    /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(headText);

  let title: string | undefined;
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(headText);
  if (titleMatch?.[1]) {
    const candidate = decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim();
    if (!isGenericOrInternalTitle(candidate)) {
      title = candidate.slice(0, 64);
    }
  }

  if (!title && isPresentation) {
    const slideTitleMatch = /data-slide-title=["']([^"']+)["']/i.exec(headText);
    if (slideTitleMatch?.[1]) {
      const candidate = decodeHtmlEntities(slideTitleMatch[1]).replace(/\s+/g, " ").trim();
      if (!isGenericOrInternalTitle(candidate)) {
        title = candidate.slice(0, 64);
      }
    }
  }

  const bodyStart = headText.search(/<body\b/i);
  const bodySlice = bodyStart >= 0 ? headText.slice(bodyStart) : headText;
  const cleanBody = bodySlice
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

  if (!title) {
    const headingMatch = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i.exec(cleanBody);
    if (headingMatch?.[1]) {
      const candidate = decodeHtmlEntities(headingMatch[1].replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      if (!isGenericOrInternalTitle(candidate)) {
        title = candidate.slice(0, 64);
      }
    }
  }

  const plainBody = decodeHtmlEntities(cleanBody.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  const excerpt = plainBody ? plainBody.slice(0, 200) : undefined;
  const dedupKey = detectStarterHtmlDedupKey(plainBody, isPresentation);

  return {
    ...(title ? { title } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(dedupKey ? { dedupKey } : {}),
    isPresentation,
  };
}

function extractMarkdownOrTextMeta(headText: string): { title?: string; excerpt?: string } {
  const stripped = stripMarkdownFrontmatter(headText).replace(/\r\n/g, "\n");
  const rawLines = stripped.split("\n");

  let title: string | undefined;
  let titleLineIndex = -1;

  // Prefer explicit H1/H2/H3 heading.
  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i]?.trim() ?? "";
    if (!rawLine) continue;
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(rawLine);
    if (headingMatch?.[1]) {
      const candidate = stripInlineMarkdown(headingMatch[1]);
      if (!isGenericOrInternalTitle(candidate)) {
        title = candidate.slice(0, 56);
        titleLineIndex = i;
        break;
      }
    }
    if (i > 12) break;
  }

  // Fallback to first meaningful prose line.
  if (!title) {
    for (let i = 0; i < rawLines.length; i += 1) {
      const rawLine = rawLines[i]?.trim() ?? "";
      if (
        !rawLine ||
        rawLine.startsWith("```") ||
        rawLine.startsWith("![") ||
        rawLine.startsWith("<!--") ||
        /^[-*_]{3,}$/.test(rawLine)
      ) {
        continue;
      }
      const candidate = stripInlineMarkdown(rawLine);
      if (candidate && !isGenericOrInternalTitle(candidate)) {
        title = candidate.length > 44 ? `${candidate.slice(0, 43)}…` : candidate;
        titleLineIndex = i;
        break;
      }
    }
  }

  // Build crisp multi-line excerpt for mini document preview cards.
  const excerptLines: string[] = [];
  let charBudget = 240;
  let inCodeFence = false;
  for (let i = 0; i < rawLines.length && excerptLines.length < 6 && charBudget > 0; i += 1) {
    if (i === titleLineIndex) continue;
    const rawLine = rawLines[i]?.trim() ?? "";
    if (rawLine.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (
      !rawLine ||
      rawLine.startsWith("![") ||
      rawLine.startsWith("<!--") ||
      /^[-*_]{3,}$/.test(rawLine)
    ) {
      continue;
    }
    const clean = inCodeFence ? rawLine : stripInlineMarkdown(rawLine);
    if (!clean) continue;
    const clipped =
      clean.length > charBudget ? `${clean.slice(0, Math.max(12, charBudget - 1))}…` : clean;
    excerptLines.push(clipped);
    charBudget -= clipped.length + 1;
  }

  const excerpt = excerptLines.length > 0 ? excerptLines.join("\n") : undefined;
  return {
    ...(title ? { title } : {}),
    ...(excerpt ? { excerpt } : {}),
  };
}

function extractStructuredJsonMeta(headText: string): {
  title?: string;
  excerpt?: string;
  dedupKey?: string;
} {
  let title: string | undefined;
  let excerpt: string | undefined;
  let dedupKey: string | undefined;
  try {
    const parsed = JSON.parse(headText) as Record<string, unknown>;
    if (typeof parsed.title === "string" && !isGenericOrInternalTitle(parsed.title)) {
      title = parsed.title.trim().slice(0, 64);
    } else if (typeof parsed.name === "string" && !isGenericOrInternalTitle(parsed.name)) {
      title = parsed.name.trim().slice(0, 64);
    }
    if (typeof parsed.aiContextMarkdown === "string" && parsed.aiContextMarkdown.trim()) {
      excerpt = parsed.aiContextMarkdown.trim().slice(0, 220);
    } else if (typeof parsed.summary === "string" && parsed.summary.trim()) {
      excerpt = parsed.summary.trim().slice(0, 220);
    }
    const storylineSegments =
      parsed.storyline &&
      typeof parsed.storyline === "object" &&
      Array.isArray((parsed.storyline as { segments?: unknown }).segments)
        ? (parsed.storyline as { segments: unknown[] }).segments
        : [];
    if (
      parsed.kind === "loom-timeline-manifest" &&
      Array.isArray(parsed.clips) &&
      parsed.clips.length === 0 &&
      storylineSegments.length === 0
    ) {
      dedupKey = "starter:timeline";
    }
  } catch {
    // Head slice truncated a larger JSON file — safely regex extract top-level title/name.
    const match = /"(?:title|name)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(headText);
    if (match?.[1]) {
      try {
        const decoded = JSON.parse(`"${match[1]}"`) as string;
        if (!isGenericOrInternalTitle(decoded)) {
          title = decoded.trim().slice(0, 64);
        }
      } catch {
        // Ignore malformed escape
      }
    }
  }
  return {
    ...(title ? { title } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(dedupKey ? { dedupKey } : {}),
  };
}

function extractCodeOrTableExcerpt(headText: string): string | undefined {
  const lines = headText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .slice(0, 6)
    .map((line) => (line.length > 72 ? `${line.slice(0, 71)}…` : line));
  if (lines.length === 0) return undefined;
  return lines.join("\n").slice(0, 260);
}

export function extractFileTitleAndExcerpt(
  relPath: string,
  headText: string,
  mimeType = "",
): { title?: string; excerpt?: string; isPresentation?: boolean; dedupKey?: string } {
  const lower = relPath.toLowerCase();
  const mime = mimeType.toLowerCase();

  if (/\.html?$/i.test(lower) || mime === "text/html") {
    return extractHtmlMeta(relPath, headText);
  }
  if (
    /\.(?:md|markdown|txt)$/i.test(lower) ||
    mime.startsWith("text/markdown") ||
    mime === "text/plain"
  ) {
    return extractMarkdownOrTextMeta(headText);
  }
  if (/\.(?:reasoning|sketch|storyboard|timeline|video-edit)\.json$/i.test(lower)) {
    return extractStructuredJsonMeta(headText);
  }
  if (
    /\.(?:csv|tsv|json|ts|tsx|js|jsx|mjs|cjs|css|scss|py|go|rs|java|kt|swift|sql|sh|yml|yaml|xml|toml)$/i.test(
      lower,
    ) ||
    mime.startsWith("text/") ||
    mime.includes("json")
  ) {
    const excerpt = extractCodeOrTableExcerpt(headText);
    return excerpt ? { excerpt } : {};
  }
  return {};
}

function shouldPeekFileContent(relPath: string, mimeType: string): boolean {
  const lower = relPath.toLowerCase();
  const mime = mimeType.toLowerCase();
  if (
    /\.(?:html?|md|markdown|txt|csv|tsv|json|ts|tsx|js|jsx|mjs|cjs|css|scss|py|go|rs|java|kt|swift|sql|sh|yml|yaml|xml|toml)$/i.test(
      lower,
    )
  ) {
    return true;
  }
  if (mime.startsWith("text/") || mime.includes("json")) return true;
  return false;
}

async function readHeadUtf8(fullPath: string): Promise<string> {
  const handle = await open(fullPath, "r");
  try {
    const buf = Buffer.allocUnsafe(MAX_HEAD_BYTES);
    const { bytesRead } = await handle.read(buf, 0, MAX_HEAD_BYTES, 0);
    if (bytesRead <= 0) return "";
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

async function readStateFileTitles(statePath: string): Promise<Map<string, string>> {
  let mtimeMs = 0;
  try {
    const info = await stat(statePath);
    mtimeMs = info.mtimeMs;
  } catch {
    return new Map();
  }
  const cached = stateTitlesCache.get(statePath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return cached.titles;
  }

  const titles = new Map<string, string>();
  try {
    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw) as { state?: Record<string, unknown> };
    const state = parsed?.state && typeof parsed.state === "object" ? parsed.state : null;
    if (state) {
      const basicNodes = Array.isArray(state.workbenchBasicNodes) ? state.workbenchBasicNodes : [];
      for (const rawNode of basicNodes) {
        if (!rawNode || typeof rawNode !== "object") continue;
        const node = rawNode as Record<string, unknown>;
        const rawPath =
          (typeof node.projectFilePath === "string" && node.projectFilePath) ||
          (typeof node.filePath === "string" && node.filePath) ||
          (typeof node.path === "string" && node.path) ||
          "";
        const rel = normalizeRelPath(rawPath);
        if (!rel) continue;
        const candidateTitle = typeof node.title === "string" ? node.title.trim() : "";
        if (candidateTitle && !isGenericOrInternalTitle(candidateTitle)) {
          titles.set(rel, candidateTitle.slice(0, 64));
        }
      }

      const images = Array.isArray(state.workbenchImages) ? state.workbenchImages : [];
      for (const rawImg of images) {
        if (!rawImg || typeof rawImg !== "object") continue;
        const img = rawImg as Record<string, unknown>;
        const rel = typeof img.path === "string" ? normalizeRelPath(img.path) : "";
        if (!rel || titles.has(rel)) continue;
        const candidateName = typeof img.name === "string" ? img.name.trim() : "";
        if (
          candidateName &&
          !isGenericOrInternalTitle(candidateName) &&
          !HASH_FILENAME_RE.test(candidateName) &&
          !LEADING_TIMESTAMP_RE.test(candidateName)
        ) {
          titles.set(rel, candidateName.slice(0, 64));
        }
      }
    }
  } catch {
    // Ignore malformed or concurrent canvas-state.json writes.
  }

  stateTitlesCache.set(statePath, { mtimeMs, titles });
  while (stateTitlesCache.size > MAX_STATE_CACHE_ENTRIES) {
    const oldest = stateTitlesCache.keys().next().value;
    if (oldest !== undefined) stateTitlesCache.delete(oldest);
  }
  return titles;
}

async function loadWorkspaceNodeTitles(realRoot: string): Promise<Map<string, string>> {
  const merged = new Map<string, string>();
  const statePaths: string[] = [join(realRoot, ".loom", "canvas-state.json")];
  const projectsDir = join(realRoot, ".loom", "projects");
  try {
    const entries = await readdir(projectsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        statePaths.push(join(projectsDir, entry.name, "canvas-state.json"));
      }
    }
  } catch {
    // No sub-projects dir yet.
  }

  const maps = await Promise.all(statePaths.map((p) => readStateFileTitles(p)));
  for (const map of maps) {
    for (const [rel, title] of map) {
      if (!merged.has(rel)) {
        merged.set(rel, title);
      }
    }
  }
  return merged;
}

async function peekCachedFileHead(
  fullPath: string,
  entry: LoomCanvasFileEntry,
): Promise<{ title?: string; excerpt?: string; isPresentation?: boolean; dedupKey?: string }> {
  if (!shouldPeekFileContent(entry.path, entry.mimeType)) {
    return isPresentationRelPath(entry.path) ? { isPresentation: true } : {};
  }
  const cached = fileHeadCache.get(fullPath);
  if (cached && cached.mtimeMs === entry.mtimeMs && cached.size === entry.size) {
    return {
      ...(cached.title ? { title: cached.title } : {}),
      ...(cached.excerpt ? { excerpt: cached.excerpt } : {}),
      ...(cached.isPresentation ? { isPresentation: true } : {}),
      ...(cached.dedupKey ? { dedupKey: cached.dedupKey } : {}),
    };
  }
  try {
    const head = await readHeadUtf8(fullPath);
    const meta = extractFileTitleAndExcerpt(entry.path, head, entry.mimeType);
    fileHeadCache.set(fullPath, {
      mtimeMs: entry.mtimeMs,
      size: entry.size,
      ...meta,
    });
    while (fileHeadCache.size > MAX_META_CACHE_ENTRIES) {
      const oldest = fileHeadCache.keys().next().value;
      if (oldest !== undefined) fileHeadCache.delete(oldest);
    }
    return meta;
  } catch {
    return isPresentationRelPath(entry.path) ? { isPresentation: true } : {};
  }
}

async function computeFileSha256Prefix(fullPath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(fullPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex").slice(0, 32)));
    stream.on("error", reject);
  });
}

async function computeCachedContentHash(
  fullPath: string,
  entry: LoomCanvasFileEntry,
): Promise<string | undefined> {
  if (entry.size === 0) return EMPTY_FILE_HASH;
  const cached = fileHashCache.get(fullPath);
  if (cached && cached.mtimeMs === entry.mtimeMs && cached.size === entry.size) {
    return cached.contentHash;
  }
  try {
    const contentHash = await computeFileSha256Prefix(fullPath);
    fileHashCache.set(fullPath, {
      mtimeMs: entry.mtimeMs,
      size: entry.size,
      contentHash,
    });
    while (fileHashCache.size > MAX_META_CACHE_ENTRIES) {
      const oldest = fileHashCache.keys().next().value;
      if (oldest !== undefined) fileHashCache.delete(oldest);
    }
    return contentHash;
  } catch {
    return undefined;
  }
}

export async function enrichWorkspaceFiles(
  realRoot: string,
  entries: readonly LoomCanvasFileEntry[],
): Promise<LoomCanvasFileEntry[]> {
  if (entries.length === 0) return [];
  const nodeTitles = await loadWorkspaceNodeTitles(realRoot);

  // Only hash files that share a byte size with another entry (plus empty files)
  // so unique-size media files incur zero extra disk I/O while exact duplicates
  // are always identified with 128-bit SHA-256 precision.
  const sizeCounts = new Map<number, number>();
  for (const entry of entries) {
    sizeCounts.set(entry.size, (sizeCounts.get(entry.size) ?? 0) + 1);
  }

  return Promise.all(
    entries.map(async (entry) => {
      const normalizedPath = normalizeRelPath(entry.path);
      const fullPath = join(realRoot, normalizedPath);
      const shouldHash = entry.size === 0 || (sizeCounts.get(entry.size) ?? 0) >= 2;
      const [headMeta, contentHash] = await Promise.all([
        peekCachedFileHead(fullPath, entry),
        shouldHash ? computeCachedContentHash(fullPath, entry) : Promise.resolve(undefined),
      ]);
      const nodeTitle = nodeTitles.get(normalizedPath);
      const resolvedTitle =
        nodeTitle ||
        headMeta.title ||
        cleanDisplayFileName(normalizedPath, { isPresentation: headMeta.isPresentation });

      return {
        ...entry,
        ...(resolvedTitle ? { title: resolvedTitle } : {}),
        ...(headMeta.excerpt ? { excerpt: headMeta.excerpt } : {}),
        ...(headMeta.isPresentation ? { isPresentation: true } : {}),
        ...(contentHash ? { contentHash } : {}),
        ...(headMeta.dedupKey ? { dedupKey: headMeta.dedupKey } : {}),
      };
    }),
  );
}
