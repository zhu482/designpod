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
    return `/api/loom/files/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
  }
  if (serverId && serverId !== "local") {
    return `loom-file://remote/${encodeURIComponent(serverId)}/agent/${encodeURIComponent(agentId)}/${encodedPath}`;
  }
  return `loom-file://agent/${encodeURIComponent(agentId)}/${encodedPath}`;
}

export function buildPersonalAssetFileUrl(assetId: string, versionId?: string): string {
  if (isHttpBrowserRuntime()) {
    return versionId
      ? `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}/${encodeURIComponent(versionId)}`
      : `/api/loom/files/personal-asset/${encodeURIComponent(assetId)}`;
  }
  return versionId
    ? `loom-file://personal-asset/${encodeURIComponent(assetId)}/${encodeURIComponent(versionId)}`
    : `loom-file://personal-asset/${encodeURIComponent(assetId)}`;
}
