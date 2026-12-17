import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const INLINEABLE_IMAGE_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
};

const DESIGNPOD_AGENT_FILE_PATH_RE =
  /^\/api\/loom(?:\/spaces\/[^/]+)?\/files\/agent\/([^/]+)\/(.+)$/;

const HTML_ASSET_ATTR_RE = /(\b(?:src|poster|href)\s*=\s*)(["'])([^"']+)\2/gi;

const CSS_URL_RE = /(url\(\s*)(["']?)([^"')]+)\2(\s*\))/gi;

const DEFAULT_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const DEFAULT_MAX_UNIQUE_ASSETS = 48;

export interface InlineLocalHtmlAssetsOptions {
  /** Relative path of the HTML file within the workspace (e.g. "outputs/pages/demo.html"). */
  readonly htmlRelPath?: string | undefined;
  /** Default agentId for relative references inside the workspace. */
  readonly defaultAgentId?: string | undefined;
  /** Resolve an agentId + workspace-relative path to a verified absolute file path on disk. */
  readonly resolveFile: (input: {
    readonly agentId: string;
    readonly relPath: string;
  }) => Promise<string | null>;
  /** Maximum cumulative raw bytes of inlined images (defaults to 24 MiB). */
  readonly maxTotalBytes?: number | undefined;
  /** Maximum unique image files to inline per document (defaults to 48). */
  readonly maxUniqueAssets?: number | undefined;
}

export interface InlineLocalHtmlAssetsResult {
  readonly html: string;
  readonly inlinedCount: number;
  readonly uniqueAssets: number;
  readonly totalInlinedBytes: number;
}

function stripQueryAndHash(rawRef: string): string {
  const hashIdx = rawRef.indexOf("#");
  const withoutHash = hashIdx >= 0 ? rawRef.slice(0, hashIdx) : rawRef;
  const queryIdx = withoutHash.indexOf("?");
  return queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
}

function safeDecodePath(encodedPath: string): string | null {
  try {
    return encodedPath
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/");
  } catch {
    return null;
  }
}

function inferInlineImageMime(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  return INLINEABLE_IMAGE_MIMES[ext] ?? null;
}

function parseLocalImageRef(
  rawRef: string,
  options: Pick<InlineLocalHtmlAssetsOptions, "defaultAgentId" | "htmlRelPath">,
): { agentId: string; relPath: string; mime: string } | null {
  const trimmed = rawRef.trim();
  if (!trimmed) return null;
  // Skip remote URLs, data/blob URIs, fragment anchors, and protocol-relative links.
  if (/^(?:https?:|data:|blob:|mailto:|tel:|javascript:|#|\/\/)/i.test(trimmed)) {
    return null;
  }

  const clean = stripQueryAndHash(trimmed);
  if (!clean) return null;

  const loomMatch = DESIGNPOD_AGENT_FILE_PATH_RE.exec(clean);
  if (loomMatch) {
    const rawAgentId = loomMatch[1];
    const rawRel = loomMatch[2];
    if (!rawAgentId || !rawRel) return null;
    const decodedAgent = safeDecodePath(rawAgentId);
    const decodedRel = safeDecodePath(rawRel);
    if (!decodedAgent || !decodedRel) return null;
    const mime = inferInlineImageMime(decodedRel);
    if (!mime) return null;
    return { agentId: decodedAgent, relPath: decodedRel, mime };
  }

  if (clean.startsWith("/")) {
    return null;
  }

  if (!options.defaultAgentId) return null;
  const decodedRel = safeDecodePath(clean);
  if (!decodedRel) return null;
  const mime = inferInlineImageMime(decodedRel);
  if (!mime) return null;

  const baseDir = options.htmlRelPath
    ? path.posix.dirname(options.htmlRelPath.replace(/\\/g, "/"))
    : "";
  const joined =
    baseDir && baseDir !== "."
      ? path.posix.normalize(path.posix.join(baseDir, decodedRel))
      : path.posix.normalize(decodedRel);
  if (!joined || joined === "." || joined.startsWith("../") || joined === "..") {
    return null;
  }
  return { agentId: options.defaultAgentId, relPath: joined, mime };
}

async function replaceAsync(
  input: string,
  regex: RegExp,
  replacer: (...args: string[]) => Promise<string>,
): Promise<string> {
  const matches: Array<{ index: number; length: number; args: string[] }> = [];
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  const cloned = new RegExp(regex.source, flags);
  let m = cloned.exec(input);
  while (m !== null) {
    matches.push({ index: m.index, length: m[0].length, args: [...m] });
    if (m[0].length === 0) cloned.lastIndex += 1;
    m = cloned.exec(input);
  }
  if (matches.length === 0) return input;

  const parts: string[] = [];
  let cursor = 0;
  for (const item of matches) {
    parts.push(input.slice(cursor, item.index));
    parts.push(await replacer(...item.args));
    cursor = item.index + item.length;
  }
  parts.push(input.slice(cursor));
  return parts.join("");
}

/**
 * Rewrites local workspace image references (`/api/loom/files/agent/...` and relative image paths)
 * inside an HTML document to inline `data:<mime>;base64,...` URIs so exported or sandboxed HTML
 * renders cleanly with zero broken images.
 */
export async function inlineLocalHtmlAssets(
  html: string,
  options: InlineLocalHtmlAssetsOptions,
): Promise<InlineLocalHtmlAssetsResult> {
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxUniqueAssets = options.maxUniqueAssets ?? DEFAULT_MAX_UNIQUE_ASSETS;
  const cache = new Map<string, string | null>();
  let totalInlinedBytes = 0;
  let uniqueAssets = 0;
  let inlinedCount = 0;

  const resolveDataUri = async (rawRef: string): Promise<string | null> => {
    const parsed = parseLocalImageRef(rawRef, options);
    if (!parsed) return null;

    const cacheKey = `${parsed.agentId}::${parsed.relPath}`;
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey) ?? null;
    }

    if (uniqueAssets >= maxUniqueAssets) {
      cache.set(cacheKey, null);
      return null;
    }

    let absPath: string | null = null;
    try {
      absPath = await options.resolveFile({
        agentId: parsed.agentId,
        relPath: parsed.relPath,
      });
    } catch {
      cache.set(cacheKey, null);
      return null;
    }
    if (!absPath) {
      cache.set(cacheKey, null);
      return null;
    }

    try {
      const info = await stat(absPath);
      if (!info.isFile() || info.size <= 0) {
        cache.set(cacheKey, null);
        return null;
      }
      if (totalInlinedBytes + info.size > maxTotalBytes) {
        cache.set(cacheKey, null);
        return null;
      }
      const bytes = await readFile(absPath);
      const dataUri = `data:${parsed.mime};base64,${bytes.toString("base64")}`;
      totalInlinedBytes += bytes.byteLength;
      uniqueAssets += 1;
      cache.set(cacheKey, dataUri);
      return dataUri;
    } catch {
      cache.set(cacheKey, null);
      return null;
    }
  };

  let nextHtml = await replaceAsync(
    html,
    HTML_ASSET_ATTR_RE,
    async (full, prefix, quote, rawRef) => {
      const dataUri = await resolveDataUri(rawRef ?? "");
      if (!dataUri) return full ?? "";
      inlinedCount += 1;
      return `${prefix}${quote}${dataUri}${quote}`;
    },
  );

  nextHtml = await replaceAsync(nextHtml, CSS_URL_RE, async (full, open, quote, rawRef, close) => {
    const dataUri = await resolveDataUri(rawRef ?? "");
    if (!dataUri) return full ?? "";
    inlinedCount += 1;
    const q = quote || '"';
    return `${open}${q}${dataUri}${q}${close}`;
  });

  return {
    html: nextHtml,
    inlinedCount,
    uniqueAssets,
    totalInlinedBytes,
  };
}
