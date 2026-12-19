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
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return true;
  const [a = 0, b = 0] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function expandIpv6Hextets(raw: string): number[] | null {
  const lower = raw.toLowerCase();
  const hasDoubleColon = lower.includes("::");
  if (hasDoubleColon && lower.indexOf("::") !== lower.lastIndexOf("::")) return null;

  const parseSegmentList = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i] ?? "";
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = tok.split(".").map((n) => Number(n));
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push(((v4[0] ?? 0) << 8) | (v4[1] ?? 0), ((v4[2] ?? 0) << 8) | (v4[3] ?? 0));
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  if (hasDoubleColon) {
    const [leftRaw = "", rightRaw = ""] = lower.split("::");
    const left = parseSegmentList(leftRaw);
    const right = parseSegmentList(rightRaw);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }
  const full = parseSegmentList(lower);
  return full && full.length === 8 ? full : null;
}

function isNonPublicIpv6(host: string): boolean {
  const hextets = expandIpv6Hextets(host);
  if (!hextets) return true;
  const allZeroPrefix6 = hextets.slice(0, 6).every((h) => h === 0);
  const allZeroPrefix5 = hextets.slice(0, 5).every((h) => h === 0);
  const h0 = hextets[0] ?? 0;
  const h5 = hextets[5] ?? 0;
  const h6 = hextets[6] ?? 0;
  const h7 = hextets[7] ?? 0;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (allZeroPrefix6 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;
  // IPv4-compatible IPv6 ::/96 (deprecated, e.g., ::127.0.0.1 / ::7f00:1)
  if (allZeroPrefix6) {
    const mapped = `${h6 >> 8}.${h6 & 0xff}.${h7 >> 8}.${h7 & 0xff}`;
    return isPrivateIpv4(mapped);
  }
  // IPv4-mapped IPv6 ::ffff:0:0/96 (covers both ::ffff:127.0.0.1 and normalized ::ffff:7f00:1)
  if (allZeroPrefix5 && h5 === 0xffff) {
    const mapped = `${h6 >> 8}.${h6 & 0xff}.${h7 >> 8}.${h7 & 0xff}`;
    return isPrivateIpv4(mapped);
  }
  // NAT64 well-known prefix 64:ff9b::/96 and local-use 64:ff9b:1::/48
  if (h0 === 0x0064 && hextets[1] === 0xff9b) {
    if (hextets[2] === 1) return true;
    if (hextets.slice(2, 6).every((h) => h === 0)) {
      const mapped = `${h6 >> 8}.${h6 & 0xff}.${h7 >> 8}.${h7 & 0xff}`;
      return isPrivateIpv4(mapped);
    }
  }
  // 6to4 2002::/16 (embeds IPv4 in hextets 1-2)
  if (h0 === 0x2002) {
    const h1 = hextets[1] ?? 0;
    const h2 = hextets[2] ?? 0;
    const mapped = `${h1 >> 8}.${h1 & 0xff}.${h2 >> 8}.${h2 & 0xff}`;
    return isPrivateIpv4(mapped);
  }
  // 100::/64 discard-only and 2001::/23 IETF protocol assignments (Teredo, benchmarking)
  if (h0 === 0x0100 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0) return true;
  if (h0 === 0x2001 && (hextets[1] ?? 0) < 0x0200) return true;
  // fe80::/10 link-local, fc00::/7 unique local, ff00::/8 multicast, fec0::/10 deprecated site-local
  if ((h0 & 0xffc0) === 0xfe80) return true;
  if ((h0 & 0xffc0) === 0xfec0) return true;
  if ((h0 & 0xfe00) === 0xfc00) return true;
  if ((h0 & 0xff00) === 0xff00) return true;
  return false;
}

export function isNonPublicHost(rawHost: string): boolean {
  let host = rawHost
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "metadata.goog" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const zoneIdx = host.indexOf("%");
  if (zoneIdx >= 0) host = host.slice(0, zoneIdx);

  const ipVer = isIP(host);
  if (ipVer === 4) return isPrivateIpv4(host);
  if (ipVer === 6) return isNonPublicIpv6(host);
  return false;
}

/**
 * Determines whether user-configured outbound URLs (local browser preview, local webhooks)
 * may target loopback/private hosts. Strictly disabled in cloud/multi-tenant production
 * deployments while remaining permissive in local desktop / localhost dev environments.
 */
export function shouldAllowPrivateOutboundUrls(env: NodeJS.ProcessEnv = process.env): boolean {
  if (
    env.DESIGNPOD_BLOCK_PRIVATE_OUTBOUND === "1" ||
    env.DESIGNPOD_BLOCK_PRIVATE_OUTBOUND === "true"
  ) {
    return false;
  }
  if (
    env.DESIGNPOD_ALLOW_PRIVATE_OUTBOUND === "1" ||
    env.DESIGNPOD_ALLOW_PRIVATE_OUTBOUND === "true"
  ) {
    return true;
  }
  if (env.NODE_ENV !== "production") return true;
  if (env.DESIGNPOD_IS_DESKTOP === "1" || env.DESIGNPOD_LOCAL_MODE === "1") return true;
  const originHint = env.WEB_ORIGIN || env.AUTH_URL || "";
  try {
    if (originHint) {
      const h = new URL(originHint).hostname.toLowerCase();
      if (h === "localhost" || h === "127.0.0.1" || h === "::1") return true;
    }
  } catch {
    /* ignore malformed env */
  }
  return false;
}

export async function assertOutboundHttpUrl(
  rawUrl: string,
  options?: {
    allowPrivate?: boolean | undefined;
    resolveHost?: ((host: string) => Promise<string[]>) | undefined;
  },
): Promise<URL> {
  const allowPrivate = options?.allowPrivate ?? shouldAllowPrivateOutboundUrls();
  if (!allowPrivate) {
    return assertPublicHttpUrl(rawUrl, options?.resolveHost);
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PublicResourceError("Invalid outbound URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new PublicResourceError("Unsupported outbound protocol");
  }
  parsed.hash = "";
  return parsed;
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
  const allowedMimes = new Set(
    (options.allowedMimeTypes ?? DEFAULT_MIME_TYPES).map((m) => m.toLowerCase()),
  );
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

    const contentType =
      (resp.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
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
      if (buf.byteLength > maxBytes)
        throw new PublicResourceError("Public resource exceeds byte budget");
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
