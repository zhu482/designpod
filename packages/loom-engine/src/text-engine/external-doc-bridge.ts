import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { extractLeadingMarkdownHeading } from "@designpod/canvas-contracts/text";

export type ExternalDocAppId = "feishu";

export interface ExternalDocLinkRecord {
  readonly app: ExternalDocAppId;
  readonly docId?: string;
  readonly url?: string;
  readonly title?: string;
  readonly syncedAt: string;
}

export interface PreparedFeishuPublishDoc {
  readonly title: string;
  readonly markdown: string;
  readonly localImageCount: number;
  readonly coverImageRelPath?: string;
}

export interface ParsedFeishuDocResult {
  readonly docId?: string;
  readonly url?: string;
  readonly title?: string;
  readonly markdown?: string;
}

const LINKS_REL_PATH = ".loom/external-doc-links.json";

export function normalizeWorkspaceDocKey(filePath: string): string {
  return filePath.trim().replace(/^\.\//u, "").replace(/^\/+/, "").replace(/\\/gu, "/");
}

function resolveInsideWorkspace(workspaceRoot: string, rawTarget: string): string | null {
  const root = resolve(workspaceRoot);
  let candidate = rawTarget.trim();
  if (!candidate || /^https?:\/\//i.test(candidate) || /^data:/i.test(candidate)) {
    return null;
  }

  // Strip Loom file URL prefix: /api/loom/.../files/<relPath>
  const loomFileMatch = candidate.match(
    /\/api\/loom\/(?:spaces\/[^/]+\/)?agents\/[^/]+\/files\/(.+)$/i,
  );
  if (loomFileMatch?.[1]) {
    try {
      candidate = decodeURIComponent(loomFileMatch[1].split(/[?#]/)[0] ?? "");
    } catch {
      candidate = loomFileMatch[1].split(/[?#]/)[0] ?? "";
    }
  } else if (/^file:\/\//i.test(candidate)) {
    try {
      candidate = decodeURIComponent(candidate.replace(/^file:\/\//i, ""));
    } catch {
      candidate = candidate.replace(/^file:\/\//i, "");
    }
  } else {
    candidate = candidate.split(/[?#]/)[0] ?? "";
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      // Keep raw candidate if not URI-encoded.
    }
  }

  if (!candidate || candidate.includes("\0")) return null;
  const abs = candidate.startsWith("/") ? resolve(candidate) : resolve(root, candidate);
  const rel = relative(root, abs).replace(/\\/gu, "/");
  if (!rel || rel.startsWith("..") || rel.startsWith("/")) return null;
  if (!existsSync(abs)) return null;
  return rel;
}

function formatLarkLocalImageRef(relPath: string): string {
  const clean = relPath.replace(/^\.\//u, "");
  return /\s/.test(clean) ? `<@./${clean}>` : `@./${clean}`;
}

/**
 * Prepares DesignPod Markdown for native `lark-cli docs +create / +update --doc-format markdown`:
 * - Resolves a clean document title (explicit title > leading `# H1` > fallback)
 * - Rewrites every existing workspace-local image (including `/api/loom/.../files/...`) into `lark-cli`'s
 *   `@./<relPath>` upload syntax so images upload & embed natively in exact paragraph positions
 * - Optionally promotes an explicit cover image (or leading hero image) to `coverImageRelPath` for
 *   `lark-cli docs +resource-update --type cover`.
 */
export function prepareMarkdownForFeishuPublish(
  rawMarkdown: string,
  options: {
    readonly workspaceRoot: string;
    readonly fallbackTitle?: string;
    readonly explicitTitle?: string;
    readonly explicitCoverPath?: string;
    readonly promoteLeadingImageToCover?: boolean;
  },
): PreparedFeishuPublishDoc {
  const normalized = rawMarkdown.replace(/\r\n/g, "\n").trim();
  const leadingH1 = extractLeadingMarkdownHeading(normalized);
  const title = (
    options.explicitTitle?.trim() ||
    leadingH1 ||
    options.fallbackTitle?.trim() ||
    "Untitled Document"
  )
    .replace(/^#+\s*/, "")
    .trim();

  // Strip the top `# H1` line when it duplicates `--title` so Feishu doesn't render the title twice.
  let body = normalized;
  if (leadingH1) {
    body = body.replace(/^\s*#\s+[^\n]+\n*/, "").trim();
  }

  let coverImageRelPath = options.explicitCoverPath
    ? (resolveInsideWorkspace(options.workspaceRoot, options.explicitCoverPath) ?? undefined)
    : undefined;

  // If requested and no explicit cover was supplied, promote a standalone leading hero image to cover.
  if (!coverImageRelPath && options.promoteLeadingImageToCover !== false) {
    const leadingImg = body.match(/^!\[([^\]]*)\]\(([^)\n]+)\)\s*(?:\n|$)/);
    if (leadingImg?.[2]) {
      const resolved = resolveInsideWorkspace(options.workspaceRoot, leadingImg[2]);
      if (resolved) {
        coverImageRelPath = resolved;
      }
    }
  }

  let localImageCount = 0;
  const rewritten = body.replace(
    /!\[([^\]]*)\]\(([^)\n]+)\)/g,
    (fullMatch, alt: string, rawUrl: string) => {
      const trimmedUrl = rawUrl.trim().replace(/^<|>$/g, "");
      if (/^https?:\/\//i.test(trimmedUrl)) {
        return fullMatch;
      }
      const rel = resolveInsideWorkspace(options.workspaceRoot, trimmedUrl);
      if (rel) {
        localImageCount += 1;
        return `![${alt}](${formatLarkLocalImageRef(rel)})`;
      }
      // Never leak broken local /api/loom/... links into Feishu.
      if (trimmedUrl.includes("/api/loom/") || /^file:\/\//i.test(trimmedUrl)) {
        return alt.trim() ? `[${alt.trim()}]` : "";
      }
      return fullMatch;
    },
  );

  return {
    title,
    markdown: rewritten.trim(),
    localImageCount,
    ...(coverImageRelPath ? { coverImageRelPath } : {}),
  };
}

function deepFindString(obj: unknown, keys: readonly string[], depth = 0): string | undefined {
  if (depth > 5 || !obj || typeof obj !== "object") return undefined;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = deepFindString(item, keys, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  for (const value of Object.values(rec)) {
    const found = deepFindString(value, keys, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Extracts docId, URL, title, and Markdown body from `lark-cli docs +fetch / +create / +update` output. */
export function parseFeishuDocOutput(stdout: string): ParsedFeishuDocResult {
  const trimmed = stdout.trim();
  if (!trimmed) return {};

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as unknown;
      const docId = deepFindString(parsed, [
        "doc_id",
        "document_id",
        "docId",
        "token",
        "obj_token",
      ]);
      const url = deepFindString(parsed, ["url", "doc_url", "document_url", "link"]);
      const markdown = deepFindString(parsed, ["markdown", "content", "body", "text"]);
      const explicitTitle = deepFindString(parsed, ["title", "doc_title", "name"]);
      const title =
        explicitTitle ??
        (markdown ? (extractLeadingMarkdownHeading(markdown) ?? undefined) : undefined);
      return {
        ...(docId ? { docId } : {}),
        ...(url ? { url } : {}),
        ...(title ? { title } : {}),
        ...(markdown ? { markdown } : {}),
      };
    } catch {
      // Fall through to plain text/URL extraction.
    }
  }

  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+(?:feishu\.cn|larksuite\.com)\/[^\s"'<>]+/i);
  const url = urlMatch?.[0];
  const tokenFromUrl = url?.match(/\/(?:docx|docs|wiki)\/([a-zA-Z0-9_-]+)/i)?.[1];
  return {
    ...(tokenFromUrl ? { docId: tokenFromUrl } : {}),
    ...(url ? { url } : {}),
    markdown: trimmed,
  };
}

function readExternalLinksMap(workspaceRoot: string): Record<string, ExternalDocLinkRecord> {
  const fullPath = join(resolve(workspaceRoot), LINKS_REL_PATH);
  if (!existsSync(fullPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(fullPath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, ExternalDocLinkRecord>;
  } catch {
    return {};
  }
}

export function readExternalDocLink(
  workspaceRoot: string,
  filePath: string,
): ExternalDocLinkRecord | null {
  const key = normalizeWorkspaceDocKey(filePath);
  if (!key) return null;
  const map = readExternalLinksMap(workspaceRoot);
  return map[key] ?? null;
}

export function writeExternalDocLink(
  workspaceRoot: string,
  filePath: string,
  record: ExternalDocLinkRecord,
): void {
  const key = normalizeWorkspaceDocKey(filePath);
  if (!key) return;
  const fullPath = join(resolve(workspaceRoot), LINKS_REL_PATH);
  mkdirSync(dirname(fullPath), { recursive: true });
  const map = readExternalLinksMap(workspaceRoot);
  map[key] = record;
  writeFileSync(fullPath, JSON.stringify(map, null, 2), "utf8");
}
