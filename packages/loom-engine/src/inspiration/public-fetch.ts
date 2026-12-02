/**
 * SSRF-guarded public HTTP resource fetcher for Inspiration gallery & daily-report assets.
 */

import { promises as dns } from "node:dns";
import { isIP } from "node:net";

export interface PublicResourceFetchOptions {
  readonly signal?: AbortSignal | undefined;
  readonly maxBytes?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly allowedMimeTypes?: readonly string[] | undefined;
  readonly authorizeUrl?: ((url: string) => boolean | Promise<boolean>) | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

export interface PublicResource {
  readonly body: Buffer;
  readonly contentType: string;
  readonly finalUrl: string;
  readonly headers?: Record<string, string> | undefined;
}

export class PublicResourceError extends Error {}

const DEFAULT_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/x-icon",
  "image/bmp",
];

const RESOURCE_POLICY_HEADERS = [
  "access-control-allow-origin",
  "cross-origin-resource-policy",
  "x-content-type-options",
] as const;

const MAX_REDIRECTS = 5;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a = 0, b = 0] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isNonPublicHost(rawHost: string): boolean {
  let host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  const zoneIdx = host.indexOf("%");
  if (zoneIdx >= 0) host = host.slice(0, zoneIdx);

  const ipVer = isIP(host);
  if (ipVer === 4) return isPrivateIpv4(host);
  if (ipVer === 6) {
    if (host === "::" || host === "::1") return true;
    if (host.startsWith("::ffff:")) {
      const mapped = host.slice("::ffff:".length);
      if (isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    if (/^(fe80:|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|ff[0-9a-f]{2}:)/i.test(host)) return true;
    return false;
  }
  return false;
}

export async function assertPublicHttpUrl(
  rawUrl: string,
  resolveHost?: (host: string) => Promise<string[]>,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PublicResourceError("Invalid public resource URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new PublicResourceError("Unsupported public resource protocol");
  }
  if (parsed.username || parsed.password) {
    throw new PublicResourceError("Credentialed public resource URLs are forbidden");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isNonPublicHost(host)) {
    throw new PublicResourceError("Non-public resource host is forbidden");
  }
  if (!isIP(host)) {
    const addrs = resolveHost
      ? await resolveHost(host)
      : (await dns.lookup(host, { all: true })).map((item) => item.address);
    for (const addr of addrs) {
      if (isNonPublicHost(addr)) {
        throw new PublicResourceError(`Host ${host} resolves to non-public address ${addr}`);
      }
    }
  }
  parsed.hash = "";
  return parsed;
}

export async function fetchPublicResource(
  inputUrl: string,
  options: PublicResourceFetchOptions = {},
  fetchImpl: typeof fetch = fetch,
): Promise<PublicResource> {
  const maxBytes = Math.min(32 * 1024 * 1024, Math.max(1024, options.maxBytes ?? 8 * 1024 * 1024));
  const timeoutMs = Math.min(30_000, Math.max(1000, options.timeoutMs ?? 15_000));
  const allowedMimes = new Set((options.allowedMimeTypes ?? DEFAULT_MIME_TYPES).map((m) => m.toLowerCase()));
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);

  let currentUrl = (await assertPublicHttpUrl(inputUrl)).toString();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (options.authorizeUrl) {
      const ok = await options.authorizeUrl(currentUrl);
      if (!ok) throw new PublicResourceError("URL rejected by authorization policy");
    }
    const resp = await fetchImpl(currentUrl, {
      method: "GET",
      credentials: "omit",
      redirect: "manual",
      signal,
      headers: {
        "user-agent": "LoomInspiration/1.0",
        accept: "image/avif,image/webp,image/*;q=0.8",
        ...(options.headers ?? {}),
      },
    });

    if (resp.status >= 300 && resp.status < 400) {
      await resp.body?.cancel().catch(() => {});
      const loc = resp.headers.get("location");
      if (!loc) throw new PublicResourceError("Redirect missing Location header");
      if (hop >= MAX_REDIRECTS) throw new PublicResourceError("Too many redirects");
      currentUrl = (await assertPublicHttpUrl(new URL(loc, currentUrl).toString())).toString();
      continue;
    }

    if (!resp.ok) {
      await resp.body?.cancel().catch(() => {});
      throw new PublicResourceError(`Upstream HTTP ${resp.status}`);
    }

    const contentType = (resp.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!allowedMimes.has(contentType)) {
      await resp.body?.cancel().catch(() => {});
      throw new PublicResourceError(`Unsupported content-type: ${contentType || "(none)"}`);
    }

    const declared = Number(resp.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await resp.body?.cancel().catch(() => {});
      throw new PublicResourceError("Public resource exceeds byte budget");
    }

    const chunks: Buffer[] = [];
    let total = 0;
    if (resp.body) {
      const reader = resp.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new PublicResourceError("Public resource exceeds byte budget");
          }
          chunks.push(Buffer.from(value));
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.byteLength > maxBytes) throw new PublicResourceError("Public resource exceeds byte budget");
      chunks.push(buf);
    }

    const headers: Record<string, string> = {};
    for (const key of RESOURCE_POLICY_HEADERS) {
      const val = resp.headers.get(key);
      if (val) headers[key] = val;
    }

    return {
      body: Buffer.concat(chunks),
      contentType,
      finalUrl: currentUrl,
      headers,
    };
  }
  throw new PublicResourceError("Too many redirects");
}
