import { createHash } from "node:crypto";
import type { DesktopSetup, DesktopStackProbeResponse } from "@designpod/contracts";
import { parseServerHeaders } from "@designpod/contracts";
import { isLoopbackHost, normalizeServerUrl } from "@designpod/contracts/network-host";
import { t } from "../i18n.js";

/** Managed desktop origin; development keeps its usual web/API ports. */
export const DEFAULT_LOCAL_WEB_URL = "http://127.0.0.1:45173";
/** Hosted cloud origin (disabled in local-first DesignPod builds). */
export const DESIGNPOD_CLOUD_URL = "";
/**
 * Local-only mode switch.
 * While false, first launch boots directly into the local studio runtime without
 * showing Cloud or multi-server setup screens. Flip to true when re-enabling Cloud.
 */
export const CLOUD_MODE_ENABLED = false;
export const PROBE_RESPONSE_LIMIT_BYTES = 64 * 1024;

export { normalizeServerUrl } from "@designpod/contracts/network-host";

export const SETUP_FILE_NAME = "setup.json";

export type StartupTarget =
  | { kind: "app"; url: string; source: "env" | "saved" | "cloud" | "local" }
  | { kind: "setup" };

/**
 * Managed ("new") setups may only open the configured local stack origin.
 * A saved or IPC URL that normalizes to a different loopback host/port is rejected.
 */
export function managedLocalOpenUrl(requestedUrl: string, localWebUrl: string): string | null {
  const managed = normalizeServerUrl(localWebUrl);
  const requested = normalizeServerUrl(requestedUrl);
  if (managed === null || requested === null || requested !== managed) return null;
  return managed;
}

/**
 * A loopback spelling of the managed origin: the same scheme and effective port on a loopback
 * host, while the managed origin is loopback too. It is only a candidate. Another server can
 * listen on another loopback address, so the stack itself must confirm that it answers there.
 * The managed origin is not its own alias; `managedLocalOpenUrl` matches that exactly.
 */
export function isLoopbackAliasOfManagedStack(requestedUrl: string, localWebUrl: string): boolean {
  const managed = normalizeServerUrl(localWebUrl);
  const requested = normalizeServerUrl(requestedUrl);
  if (managed === null || requested === null || requested === managed) return false;
  const managedUrl = new URL(managed);
  const targetUrl = new URL(requested);
  return (
    targetUrl.protocol === managedUrl.protocol &&
    effectivePort(targetUrl) === effectivePort(managedUrl) &&
    isLoopbackHost(targetUrl.hostname) &&
    isLoopbackHost(managedUrl.hostname)
  );
}

/** Explicit port, or the scheme's default when the URL omits one. */
function effectivePort(url: URL): string {
  if (url.port !== "") return url.port;
  return url.protocol === "https:" ? "443" : "80";
}

/**
 * The private managed-stack token may travel over HTTPS anywhere, or over HTTP
 * only to loopback. Private-network and .local HTTP stay cleartext on a LAN, so
 * they must not receive the token.
 */
export function maySendDesktopStackToken(serverUrl: string): boolean {
  try {
    const url = new URL(serverUrl);
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:") return isLoopbackHost(url.hostname);
    return false;
  } catch {
    return false;
  }
}

const TEAM_INVITE_PATH_RE = /^\/(?:join|invite)\/[A-Za-z0-9_-]{4,200}$/;

export type ParsedTeamInviteUrl = {
  serverUrl: string;
  path: string;
  inviteUrl: string;
};

/** Parses a teammate-shared invite URL into a validated server origin and in-app invite path. */
export function parseTeamInviteUrl(rawUrl: string): ParsedTeamInviteUrl | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const pathname = parsed.pathname.replace(/\/+$/, "");
  if (!TEAM_INVITE_PATH_RE.test(pathname)) return null;
  const serverUrl = normalizeServerUrl(parsed.origin);
  if (serverUrl === null) return null;
  return { serverUrl, path: pathname, inviteUrl: `${serverUrl}${pathname}` };
}

/** Validates an untrusted value (saved file or IPC payload) into a usable setup. */
export function parseSetupInput(value: unknown): DesktopSetup | null {
  if (typeof value !== "object" || value === null) return null;

  const { mode, serverUrl, headers } = value as Record<string, unknown>;
  if (mode !== "new" && mode !== "existing") return null;
  if (typeof serverUrl !== "string") return null;

  const normalized = normalizeServerUrl(serverUrl);
  if (normalized === null) return null;
  if (mode === "new" && !isLoopbackHost(new URL(normalized).hostname)) return null;
  if (headers === undefined) return { mode, serverUrl: normalized };
  const parsed = parseServerHeaders(headers);
  if (parsed === null || (mode === "new" && Object.keys(parsed).length > 0)) return null;
  return Object.keys(parsed).length > 0
    ? { mode, serverUrl: normalized, headers: parsed }
    : { mode, serverUrl: normalized };
}

/** Configured headers for a request to the saved server, including its websockets; none elsewhere. */
export function serverHeadersFor(url: string, setup: DesktopSetup | null): Record<string, string> {
  if (!setup?.headers) return {};
  try {
    const target = new URL(url);
    if (target.protocol === "ws:") target.protocol = "http:";
    if (target.protocol === "wss:") target.protocol = "https:";
    return target.origin === new URL(setup.serverUrl).origin ? setup.headers : {};
  } catch {
    return {};
  }
}

export function parseStoredSetup(raw: string): DesktopSetup | null {
  try {
    return parseSetupInput(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function serializeSetup(setup: DesktopSetup): string {
  return `${JSON.stringify(setup, null, 2)}\n`;
}

/**
 * Decides between the setup/splash window and the app window.
 * When `CLOUD_MODE_ENABLED` is false (local-only builds), desktop always boots
 * directly into the managed local runtime unless an explicit `DESIGNPOD_WEB_URL`
 * or `forceSetup` overrides it.
 */
export function resolveStartupTarget(input: {
  envUrl?: string;
  saved?: DesktopSetup | null;
  /** A setup file exists, whether or not it could be read into `saved`. */
  hasSetupFile?: boolean;
  forceSetup?: boolean;
  /** Explicit override for tests; defaults to `CLOUD_MODE_ENABLED`. */
  cloudModeEnabled?: boolean;
}): StartupTarget {
  if (input.forceSetup === true) return { kind: "setup" };

  const envUrl = input.envUrl?.trim();
  if (envUrl !== undefined && envUrl !== "") return { kind: "app", url: envUrl, source: "env" };

  const cloudEnabled = input.cloudModeEnabled ?? CLOUD_MODE_ENABLED;

  if (!cloudEnabled) {
    if (input.saved != null) {
      const saved = parseSetupInput(input.saved);
      if (saved !== null && (saved.mode === "new" || saved.serverUrl !== DESIGNPOD_CLOUD_URL)) {
        return { kind: "app", url: saved.serverUrl, source: "saved" };
      }
    }
    return { kind: "app", url: DEFAULT_LOCAL_WEB_URL, source: "local" };
  }

  if (input.saved != null) {
    const saved = parseSetupInput(input.saved);
    if (saved !== null) return { kind: "app", url: saved.serverUrl, source: "saved" };
    return { kind: "setup" };
  }
  // An earlier choice that cannot be read must be made again, never replaced by Cloud.
  if (input.hasSetupFile === true) return { kind: "setup" };
  return { kind: "app", url: DESIGNPOD_CLOUD_URL, source: "cloud" };
}

/** Turns a network failure into something a person can act on. */
export function probeFailureMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return t("Timed out reaching that address.");
  }

  const detail = error instanceof Error ? error.message : String(error);
  if (detail.includes("CONNECTION_REFUSED") || detail.includes("ECONNREFUSED")) {
    return t("Nothing is listening at that address yet.");
  }
  if (detail.includes("NAME_NOT_RESOLVED") || detail.includes("ENOTFOUND")) {
    return t("That host could not be found.");
  }
  if (detail.includes("CERT_") || detail.includes("SSL")) {
    return t("The server's HTTPS certificate was rejected.");
  }
  return t("Could not reach that address.");
}

/** Packaged shell overlays its web bundle only on the managed loopback stack. */
export function servesBundledRenderer(targetUrl: string, managedLocalStack: boolean): boolean {
  try {
    if (!managedLocalStack) return false;
    const url = new URL(targetUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/** Each DesignPod origin gets its own persistent cookie and storage partition. */
export function sessionPartitionForServerUrl(targetUrl: string): string | null {
  try {
    const url = new URL(targetUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const digest = createHash("sha256").update(url.origin).digest("hex").slice(0, 24);
    return `persist:odb-${digest}`;
  } catch {
    return null;
  }
}

/** External pages are opened by the OS, never in a privileged Electron child window. */
export function safeExternalUrl(targetUrl: string): string | null {
  try {
    const url = new URL(targetUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function isOdbHealth(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const json = (value as { json?: unknown }).json;
  return (
    typeof json === "object" &&
    json !== null &&
    (json as { ok?: unknown }).ok === true &&
    typeof (json as { version?: unknown }).version === "string"
  );
}

export function desktopStackImageTag(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { ok, imageTag } = value as Partial<DesktopStackProbeResponse>;
  return ok === true && typeof imageTag === "string" && imageTag !== "" ? imageTag : null;
}

/** Reads a small probe response without letting an untrusted stream stall on cleanup. */
export async function readProbeJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > PROBE_RESPONSE_LIMIT_BYTES) {
    cancelProbeBody(response.body);
    return null;
  }
  if (response.body === null) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PROBE_RESPONSE_LIMIT_BYTES) {
        cancelProbeBody(reader);
        return null;
      }
      chunks.push(value);
    }
  } catch (error) {
    cancelProbeBody(reader);
    throw error;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already cancelled or released
    }
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}

function cancelProbeBody(
  body: ReadableStream<Uint8Array> | ReadableStreamDefaultReader<Uint8Array> | null,
): void {
  try {
    void Promise.resolve(body?.cancel()).catch(() => undefined);
  } catch {
    // Probe cleanup is best-effort.
  }
}
