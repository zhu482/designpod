import { promises as dns } from "node:dns";
import { isIP } from "node:net";
import { isNonPublicHost } from "../inspiration/public-fetch.js";

/** Upper bound for downloaded remote media payloads (256 MiB) to prevent OOM. */
const MAX_REMOTE_MEDIA_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const MAX_MEDIA_REDIRECTS = 5;
const REAL_NETWORK_FETCH = Symbol("designpod.realNetworkFetch");

type TaggedFetch = typeof fetch & { [REAL_NETWORK_FETCH]?: true };

export function isRealNetworkFetch(fetchImpl: typeof fetch): boolean {
  return fetchImpl === fetch || Boolean((fetchImpl as TaggedFetch)[REAL_NETWORK_FETCH]);
}

/**
 * Wraps a fetch implementation to attach a caller AbortSignal while preserving
 * whether the underlying transport hits the real network (and therefore must
 * still enforce DNS SSRF validation in `safeFetchMedia`).
 */
export function bindFetchSignal(baseFetch: typeof fetch, signal?: AbortSignal): typeof fetch {
  if (!signal) return baseFetch;
  const wrapped: TaggedFetch = (input, init) => {
    signal.throwIfAborted();
    return baseFetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
  };
  if (isRealNetworkFetch(baseFetch)) {
    wrapped[REAL_NETWORK_FETCH] = true;
  }
  return wrapped;
}

const SENSITIVE_CREDENTIAL_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-goog-api-key",
  "x-api-key",
  "api-key",
  "x-key",
  "xi-api-key",
]);

/**
 * Guards server-side downloads and polls of provider-returned media URLs
 * against SSRF into loopback, link-local, private LAN, or cloud metadata endpoints.
 */
export function assertSafeMediaDownloadUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Media download URL is invalid.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked media download protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Blocked media download URL containing embedded credentials.");
  }
  if (isNonPublicHost(parsed.hostname)) {
    throw new Error(`Blocked media download to non-public host: ${parsed.hostname}`);
  }
  return parsed;
}

function isSameOriginMediaUrl(candidateUrl: string, trustedBaseUrl: string): boolean {
  try {
    const candidate = new URL(candidateUrl);
    const trusted = new URL(trustedBaseUrl);
    return candidate.origin === trusted.origin;
  } catch {
    return false;
  }
}

/**
 * Strips credential headers unless `candidateUrl` matches `trustedBaseUrl`'s exact origin.
 * Fails closed when `trustedBaseUrl` is omitted so credentials never leak to unverified hosts.
 */
export function headersForSameOrigin(
  candidateUrl: string,
  trustedBaseUrl: string | undefined,
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  if (trustedBaseUrl && isSameOriginMediaUrl(candidateUrl, trustedBaseUrl)) {
    return headers;
  }
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_CREDENTIAL_HEADERS.has(key.toLowerCase())) {
      continue;
    }
    filtered[key] = value;
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

async function assertResolvedPublicHost(
  parsed: URL,
  resolveHost?: (host: string) => Promise<string[]>,
): Promise<void> {
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return;
  const addrs = resolveHost
    ? await resolveHost(host)
    : (await dns.lookup(host, { all: true })).map((item) => item.address);
  if (addrs.length === 0) {
    throw new Error(`Media download host resolved to no addresses: ${host}`);
  }
  for (const addr of addrs) {
    if (isNonPublicHost(addr)) {
      throw new Error(`Blocked media download to non-public resolved address: ${host}`);
    }
  }
}

export interface SafeFetchMediaOptions {
  readonly method?: string | undefined;
  readonly headers?: Record<string, string> | undefined;
  readonly trustedCredentialOrigin?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly resolveHost?: ((host: string) => Promise<string[]>) | undefined;
}

/**
 * Performs an SSRF-guarded fetch that re-validates every redirect hop,
 * strips credentials whenever the origin diverges from `trustedCredentialOrigin`,
 * and verifies DNS resolution when hitting the real network.
 */
export async function safeFetchMedia(
  fetchImpl: typeof fetch,
  rawUrl: string,
  options: SafeFetchMediaOptions = {},
): Promise<Response> {
  const checkDns = Boolean(options.resolveHost) || isRealNetworkFetch(fetchImpl);
  let current = assertSafeMediaDownloadUrl(rawUrl);

  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop += 1) {
    options.signal?.throwIfAborted();
    if (checkDns) {
      await assertResolvedPublicHost(current, options.resolveHost);
    }
    const safeHeaders = headersForSameOrigin(
      current.toString(),
      options.trustedCredentialOrigin,
      options.headers,
    );
    const resp = await fetchImpl(current.toString(), {
      method: options.method ?? "GET",
      ...(safeHeaders ? { headers: safeHeaders } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      redirect: "manual",
    });
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers?.get?.("location");
      try {
        await resp.body?.cancel?.();
      } catch {
        // Ignore stream cancellation error while following redirect.
      }
      if (!location) {
        throw new Error("Media download redirect is missing Location header.");
      }
      if (hop >= MAX_MEDIA_REDIRECTS) {
        throw new Error("Media download exceeded maximum redirects.");
      }
      current = assertSafeMediaDownloadUrl(new URL(location, current).toString());
      continue;
    }
    return resp;
  }
  throw new Error("Media download exceeded maximum redirects.");
}

/**
 * Reads a fetch Response into a Buffer while enforcing a strict byte ceiling
 * to protect the process from unbounded remote media responses.
 */
export async function readBoundedResponseBytes(
  resp: Response,
  tag: string,
  maxBytes = MAX_REMOTE_MEDIA_DOWNLOAD_BYTES,
): Promise<Buffer> {
  const declaredLength = resp.headers?.get?.("content-length");
  if (declaredLength) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new Error(`${tag} download exceeds maximum size limit (${maxBytes} bytes).`);
    }
  }
  const reader = resp.body?.getReader?.();
  if (!reader) {
    const bytes = Buffer.from(await resp.arrayBuffer());
    if (bytes.length > maxBytes) {
      throw new Error(`${tag} download exceeds maximum size limit (${maxBytes} bytes).`);
    }
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Stream cancellation errors are non-fatal when aborting oversized downloads.
        }
        throw new Error(`${tag} download exceeds maximum size limit (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}
