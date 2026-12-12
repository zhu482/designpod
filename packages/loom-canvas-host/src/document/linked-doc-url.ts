export const DESIGNPOD_DOC_LINK_BASE_URL = "loom-doc://doc";
const DESIGNPOD_DOC_PAGE_ID_PREFIX = "loom-doc-";

export function normalizeDocRelPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(encoded: string): Uint8Array | null {
  try {
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function encodeLinkedDocPageId(filePath: string): string {
  const normalized = normalizeDocRelPath(filePath);
  const bytes = new TextEncoder().encode(normalized);
  return `${DESIGNPOD_DOC_PAGE_ID_PREFIX}${bytesToBase64Url(bytes)}`;
}

export function decodeLinkedDocPageId(pageId: string): string | null {
  if (!pageId.startsWith(DESIGNPOD_DOC_PAGE_ID_PREFIX)) return null;
  const raw = pageId.slice(DESIGNPOD_DOC_PAGE_ID_PREFIX.length);
  if (!raw) return null;
  const bytes = base64UrlToBytes(raw);
  if (!bytes) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function buildLoomDocUrl(
  filePath: string,
  options?: { embed?: boolean; pageId?: string },
): string {
  const pageId =
    options?.pageId && options.pageId.trim()
      ? options.pageId.trim()
      : encodeLinkedDocPageId(filePath);
  const suffix = options?.embed ? "?embed=1" : "";
  return `${DESIGNPOD_DOC_LINK_BASE_URL}/${pageId}${suffix}`;
}

export interface ParsedLoomDocUrl {
  pageId: string;
  filePath: string | null;
  isEmbed: boolean;
  mode?: "page" | "edgeless";
}

export function parseLoomDocUrl(rawUrl: string | undefined | null): ParsedLoomDocUrl | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let pathAndQuery = "";
  if (rawUrl.startsWith(`${DESIGNPOD_DOC_LINK_BASE_URL}/`)) {
    pathAndQuery = rawUrl.slice(`${DESIGNPOD_DOC_LINK_BASE_URL}/`.length);
  } else if (rawUrl.startsWith("loom-doc:///")) {
    pathAndQuery = rawUrl.slice("loom-doc:///".length);
  } else if (rawUrl.startsWith("loom-doc://")) {
    pathAndQuery = rawUrl.slice("loom-doc://".length);
  } else {
    return null;
  }

  const qIndex = pathAndQuery.indexOf("?");
  const rawPageId = qIndex >= 0 ? pathAndQuery.slice(0, qIndex) : pathAndQuery;
  const search = qIndex >= 0 ? pathAndQuery.slice(qIndex) : "";
  const pageId = decodeURIComponent(rawPageId.replace(/^\/+/, ""));
  if (!pageId) return null;
  const params = search ? new URLSearchParams(search) : null;
  const modeParam = params?.get("mode");
  const mode = modeParam === "page" || modeParam === "edgeless" ? modeParam : undefined;
  return {
    pageId,
    filePath: decodeLinkedDocPageId(pageId) ?? (pageId.endsWith(".md") ? normalizeDocRelPath(pageId) : null),
    isEmbed: params?.get("embed") === "1",
    ...(mode ? { mode } : {}),
  };
}

export function extractLinkedDocPathsFromMarkdown(
  markdown: string,
): Array<{ pageId: string; filePath: string; titleHint: string }> {
  const results = new Map<string, { pageId: string; filePath: string; titleHint: string }>();
  const linkRegex = /\[([^\]]*)\]\((loom-doc:\/\/[^)\s]+)\)/g;
  for (let match = linkRegex.exec(markdown); match; match = linkRegex.exec(markdown)) {
    const titleHint = (match[1] ?? "").trim();
    const parsed = parseLoomDocUrl(match[2]);
    if (parsed?.filePath) {
      results.set(parsed.pageId, {
        pageId: parsed.pageId,
        filePath: parsed.filePath,
        titleHint,
      });
    }
  }
  return Array.from(results.values());
}

export function extractAttachmentAssetPathsFromMarkdown(markdown: string): string[] {
  const paths = new Set<string>();
  const linkRegex = /\[[^\]]*\]\((?:<([^>\n]+)>|([^)\s]+))\s+["']loom-attachment["']\)/g;
  for (let match = linkRegex.exec(markdown); match; match = linkRegex.exec(markdown)) {
    const relPath = (match[1] ?? match[2] ?? "").trim();
    if (relPath && !/^(?:https?:|data:|blob:)/i.test(relPath)) {
      paths.add(relPath);
    }
  }
  return Array.from(paths);
}
