const SPACE_STORAGE_KEY = "odb:space-id";
const LOOM_FILE_URL_RE = /^\/api\/loom(?:\/spaces\/[^/?#]+)?\/files\/(?:agent|personal-asset)\//;
const LOOM_AGENT_FILE_URL_RE = /^\/api\/loom(?:\/spaces\/[^/?#]+)?\/files\/agent\//;
const LOOM_AGENT_REL_PATH_RE =
  /(?:\/api\/loom(?:\/spaces\/[^/?#]+)?\/files\/agent\/[^/?#]+\/|loom-file:\/\/(?:remote\/[^/?#]+\/)?agent\/[^/?#]+\/)(.+)$/;

export function extractLoomAgentRelPath(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const cleanUrl = rawUrl.split(/[?#]/, 1)[0] ?? rawUrl;
  const match = LOOM_AGENT_REL_PATH_RE.exec(cleanUrl);
  if (!match?.[1]) return null;
  try {
    return match[1]
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/");
  } catch {
    return null;
  }
}

export function readSelectedSpaceId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage?.getItem(SPACE_STORAGE_KEY)?.trim();
    return value || null;
  } catch {
    return null;
  }
}

export function isLoomFileUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && LOOM_FILE_URL_RE.test(url);
}

export function isLoomAgentFileUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && LOOM_AGENT_FILE_URL_RE.test(url);
}

/**
 * Prefixes browser-loaded Loom asset and thumbnail URLs with `/api/loom/spaces/:spaceId`
 * so native `<img>`, `<iframe>`, `<video>`, and relative HTML subresources stay inside
 * the active Space without requiring custom request headers.
 */
export function scopeLoomHttpUrl(url: string, spaceId?: string | null): string {
  const sid = (spaceId === undefined ? readSelectedSpaceId() : spaceId)?.trim();
  if (!sid) return url;
  if (
    url.startsWith("/api/loom/files/agent/") ||
    url.startsWith("/api/loom/files/personal-asset/") ||
    /^\/api\/loom\/agents\/[^/?#]+\/thumbnails\//.test(url) ||
    /^\/api\/loom\/personal-assets\/[^/?#]+\/thumbnail\//.test(url)
  ) {
    return `/api/loom/spaces/${encodeURIComponent(sid)}${url.slice("/api/loom".length)}`;
  }
  return url;
}

export function sanitizeRelativeTarget(raw: string): string | null {
  const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((segment) => segment === "." || segment === "..")) {
    return null;
  }
  return parts.join("/");
}

function isHttpBrowserRuntime(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.protocol === "http:" || window.location.protocol === "https:";
}

export function buildLoomFileUrl(agentId: string, relativePath: string, serverId?: string): string {
  const clean = sanitizeRelativeTarget(relativePath);
  if (!clean) throw new Error("invalid project file path");
  const encodedPath = clean.split("/").map(encodeURIComponent).join("/");
  if (isHttpBrowserRuntime()) {
    return scopeLoomHttpUrl(`/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`);
  }
  if (serverId && serverId !== "local") {
    return `loom-file://remote/${encodeURIComponent(serverId)}/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
  }
  return `loom-file://agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

export function buildPersonalAssetFileUrl(assetId: string, versionId?: string): string {
  if (isHttpBrowserRuntime()) {
    const base = versionId
      ? `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}/${encodeURIComponent(versionId)}`
      : `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`;
    return scopeLoomHttpUrl(base);
  }
  return versionId
    ? `loom-file://personal-asset/${encodeURIComponent(assetId)}/${encodeURIComponent(versionId)}`
    : `loom-file://personal-asset/${encodeURIComponent(assetId)}`;
}
