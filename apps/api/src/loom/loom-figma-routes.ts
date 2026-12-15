import { lookup as dnsLookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import {
  normalizeFigmaNodeId,
  parseFigmaShareUrl,
} from "@designpod/canvas-contracts/figma-clipboard";
import type { LoomFigmaTokenStatus } from "@designpod/canvas-contracts/ipc";
import type { Actor } from "@designpod/contracts";
import {
  importFigmaFromBytes,
  importFigmaFromUrl,
} from "@designpod/studio-engine/figma/figma-import";
import type { FigmaFetch } from "@designpod/studio-engine/figma/figma-rest-import";
import {
  FigmaRestError,
  maskFigmaToken,
  verifyFigmaPersonalAccessToken,
} from "@designpod/studio-engine/figma/figma-rest-import";
import { writeFileAtomically } from "@designpod/studio-engine/fs-utils";
import type { LoomMediaSecretCipher } from "@designpod/studio-engine/media/config-store";
import type { Context, Hono } from "hono";
import { scheduleFigmaSnapshotThumbnail } from "./loom-figma-context.js";
import { bakeFigmaGlyphOutlines } from "./loom-figma-glyphs.js";

interface StoredFigmaToken {
  ciphertext: string;
  accountLabel?: string;
  maskedToken: string;
  configuredAt: string;
}

interface FigmaTokenFile {
  version: 1;
  users: Record<string, StoredFigmaToken>;
}

export type FigmaTokenSaveResult =
  | { ok: true; status: LoomFigmaTokenStatus }
  | { ok: false; status: number; error: string };

export interface LoomFigmaTokenStoreOptions {
  /** Returns owner userIds for a Space so teammates can inherit the host owner's Figma token. */
  readonly resolveSpaceOwnerUserIds?: (spaceId: string) => Promise<readonly string[]>;
}

/**
 * One encrypted Figma Personal Access Token per user, kept under the engine data root.
 * Settings, onboarding, the marketplace card and canvas paste all read and write this store, so
 * there is a single truth source for "is Figma connected" and no orphaned credentials.
 */
export class LoomFigmaTokenStore {
  private readonly file: string;
  private readonly resolveSpaceOwnerUserIds?: (spaceId: string) => Promise<readonly string[]>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    engineDataRoot: string,
    private readonly cipher: LoomMediaSecretCipher,
    private readonly fetchImpl?: FigmaFetch,
    options?: LoomFigmaTokenStoreOptions,
  ) {
    this.file = join(engineDataRoot, "figma-tokens.json");
    this.resolveSpaceOwnerUserIds = options?.resolveSpaceOwnerUserIds;
  }

  private async read(): Promise<FigmaTokenFile> {
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as FigmaTokenFile;
      if (parsed?.version === 1 && parsed.users && typeof parsed.users === "object") return parsed;
    } catch {
      // Missing or unreadable file means no tokens yet.
    }
    return { version: 1, users: {} };
  }

  private mutate(fn: (state: FigmaTokenFile) => void): Promise<void> {
    const run = this.queue.then(async () => {
      const state = await this.read();
      fn(state);
      await writeFileAtomically(this.file, `${JSON.stringify(state, null, 2)}\n`, {
        createDirectory: true,
      });
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private envToken(): string | undefined {
    const value = process.env.FIGMA_API_KEY?.trim() || process.env.FIGMA_TOKEN?.trim();
    return value || undefined;
  }

  private async findSharedSpaceEntry(
    state: FigmaTokenFile,
    actor: Actor,
  ): Promise<StoredFigmaToken | null> {
    if (!this.resolveSpaceOwnerUserIds || !actor.spaceId) return null;
    try {
      const ownerIds = await this.resolveSpaceOwnerUserIds(actor.spaceId);
      for (const ownerId of ownerIds) {
        if (!ownerId || ownerId === actor.userId) continue;
        const entry = state.users[ownerId];
        if (entry) return entry;
      }
    } catch {
      // Owner lookup failure must never block personal or env token usage.
    }
    return null;
  }

  async status(actor: Actor): Promise<LoomFigmaTokenStatus> {
    const state = await this.read();
    const entry = state.users[actor.userId];
    if (entry) {
      return {
        configured: true,
        origin: "user",
        maskedToken: entry.maskedToken,
        configuredAt: entry.configuredAt,
        ...(entry.accountLabel ? { accountLabel: entry.accountLabel } : {}),
      };
    }
    const shared = await this.findSharedSpaceEntry(state, actor);
    if (shared) {
      return {
        configured: true,
        origin: "space",
        maskedToken: shared.maskedToken,
        configuredAt: shared.configuredAt,
        ...(shared.accountLabel ? { accountLabel: shared.accountLabel } : {}),
      };
    }
    const env = this.envToken();
    return env
      ? { configured: true, origin: "env", maskedToken: maskFigmaToken(env) }
      : { configured: false };
  }

  /**
   * The token to use for this user's requests: their own first, then the Space owner's
   * host-shared token, then the server's env key.
   */
  async resolve(actor: Actor): Promise<string | undefined> {
    const state = await this.read();
    const entry = state.users[actor.userId];
    if (entry) {
      try {
        return this.cipher.decrypt(Buffer.from(entry.ciphertext, "base64"));
      } catch {
        // Fall through to shared or env token if personal ciphertext cannot be opened.
      }
    }
    const shared = await this.findSharedSpaceEntry(state, actor);
    if (shared) {
      try {
        return this.cipher.decrypt(Buffer.from(shared.ciphertext, "base64"));
      } catch {
        // Fall through to env token if shared ciphertext cannot be opened.
      }
    }
    return this.envToken();
  }

  /** Verifies the token live against Figma before storing it; invalid tokens are never saved. */
  async save(actor: Actor, rawToken: string): Promise<FigmaTokenSaveResult> {
    const token = rawToken.trim();
    const verified = await verifyFigmaPersonalAccessToken(token, this.fetchImpl ?? fetch);
    if (!verified.ok) {
      return {
        ok: false,
        status: verified.status === 0 ? 502 : 400,
        error: verified.error,
      };
    }
    const entry: StoredFigmaToken = {
      ciphertext: this.cipher.encrypt(token).toString("base64"),
      accountLabel: verified.accountLabel,
      maskedToken: maskFigmaToken(token),
      configuredAt: new Date().toISOString(),
    };
    await this.mutate((state) => {
      state.users[actor.userId] = entry;
    });
    return { ok: true, status: await this.status(actor) };
  }

  async clear(actor: Actor): Promise<LoomFigmaTokenStatus> {
    await this.mutate((state) => {
      delete state.users[actor.userId];
    });
    return this.status(actor);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const MAX_IMAGE_PROXY_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_PROXY_REDIRECTS = 3;

function stripIpv6ZoneAndBrackets(rawHost: string): string {
  const unbracketed = rawHost.replace(/^\[|\]$/g, "");
  const zoneIdx = unbracketed.indexOf("%");
  return (zoneIdx >= 0 ? unbracketed.slice(0, zoneIdx) : unbracketed).toLowerCase();
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number.parseInt(segment, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Returns true if the supplied IP literal is loopback, link-local, private, CGNAT,
 * multicast, unspecified, or IPv4-mapped to any blocked address.
 */
export function isBlockedProxyIp(rawIp: string): boolean {
  const cleaned = stripIpv6ZoneAndBrackets(rawIp.trim());
  const version = isIP(cleaned);
  if (version === 4) return isBlockedIpv4(cleaned);
  if (version === 6) {
    if (cleaned === "::" || cleaned === "::1") return true;
    const mappedPrefix = "::ffff:";
    if (cleaned.startsWith(mappedPrefix)) {
      const tail = cleaned.slice(mappedPrefix.length);
      if (isIP(tail) === 4) return isBlockedIpv4(tail);
      const hexGroups = tail.split(":");
      if (hexGroups.length === 2) {
        const hi = Number.parseInt(hexGroups[0] ?? "", 16);
        const lo = Number.parseInt(hexGroups[1] ?? "", 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isBlockedIpv4(ipv4);
        }
      }
      return true;
    }
    const firstGroup = Number.parseInt(cleaned.split(":")[0] || "0", 16);
    if (Number.isNaN(firstGroup)) return true;
    // fc00::/7 (unique local) and fe80::/10 (link-local) and ff00::/8 (multicast)
    if ((firstGroup & 0xfe00) === 0xfc00) return true;
    if ((firstGroup & 0xffc0) === 0xfe80) return true;
    if ((firstGroup & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

async function validateProxyTargetUrl(
  rawUrl: string,
  skipDnsLookup: boolean,
): Promise<{ ok: true; url: URL } | { ok: false; status: number; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400, error: "Invalid image URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, status: 400, error: "Only HTTP(S) image URLs are allowed" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, status: 400, error: "Credentials in image URLs are not allowed" };
  }
  const hostname = stripIpv6ZoneAndBrackets(parsed.hostname);
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localhost")
  ) {
    return { ok: false, status: 400, error: "Private or local hosts are not allowed" };
  }
  if (isIP(hostname) !== 0) {
    if (isBlockedProxyIp(hostname)) {
      return { ok: false, status: 400, error: "Blocked private or loopback IP address" };
    }
    return { ok: true, url: parsed };
  }
  if (!skipDnsLookup) {
    let resolved: Array<{ address: string }>;
    try {
      resolved = await dnsLookup(hostname, { all: true, verbatim: true });
    } catch {
      return { ok: false, status: 502, error: "Failed to resolve image host" };
    }
    if (resolved.length === 0 || resolved.some((entry) => isBlockedProxyIp(entry.address))) {
      return { ok: false, status: 400, error: "Resolved image host points to a blocked address" };
    }
  }
  return { ok: true, url: parsed };
}

function sniffImageContentType(bytes: Uint8Array, declaredHeader: string | null): string | null {
  const declared = declaredHeader?.split(";")[0]?.trim().toLowerCase() || "";
  if (declared === "text/html" || declared === "application/xhtml+xml") {
    return null;
  }
  if (bytes.length >= 8) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return "image/png";
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return "image/gif";
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return "image/bmp";
    }
    if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
      return "image/x-icon";
    }
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(
        bytes[8] ?? 0,
        bytes[9] ?? 0,
        bytes[10] ?? 0,
        bytes[11] ?? 0,
      );
      if (brand === "avif" || brand === "avis" || brand === "heic" || brand === "mif1") {
        return "image/avif";
      }
    }
  }
  const headText = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (headText.startsWith("<svg") || (headText.startsWith("<?xml") && headText.includes("<svg"))) {
    return "image/svg+xml";
  }
  if (declared.startsWith("image/")) {
    return declared;
  }
  return null;
}

async function readResponseWithLimit(
  res: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: number; error: string }> {
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const parsedLen = Number.parseInt(lenHeader, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413, error: "Image exceeds maximum allowed size" };
    }
  }
  if (!res.body) {
    const arr = new Uint8Array(await res.arrayBuffer());
    return arr.byteLength > maxBytes
      ? { ok: false, status: 413, error: "Image exceeds maximum allowed size" }
      : { ok: true, bytes: arr };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, error: "Image exceeds maximum allowed size" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

export interface MountLoomFigmaRoutesDeps {
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly tokens: LoomFigmaTokenStore;
  readonly restCacheDir: string;
  readonly resolveWorkspaceRoot: (actor: Actor, agentId: string) => string | null;
  /** Keeps the marketplace "Figma" card in sync with the Settings token. */
  readonly onTokenChanged?: (status: LoomFigmaTokenStatus) => Promise<void>;
  readonly fetchImpl?: FigmaFetch;
}

export function mountLoomFigmaRoutes(app: Hono, deps: MountLoomFigmaRoutesDeps): void {
  app.get("/api/loom/figma/token-status", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json({ ok: true, status: await deps.tokens.status(actor) });
  });

  app.post("/api/loom/figma/token", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as unknown;
    const token = isPlainObject(body) && typeof body.token === "string" ? body.token.trim() : "";
    if (!token) return c.json({ ok: false, error: "A Figma access token is required" }, 400);
    const saved = await deps.tokens.save(actor, token);
    if (!saved.ok) {
      return c.json({ ok: false, error: saved.error }, saved.status === 502 ? 502 : 400);
    }
    await deps.onTokenChanged?.(saved.status).catch(() => undefined);
    return c.json({ ok: true, status: saved.status });
  });

  app.delete("/api/loom/figma/token", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const status = await deps.tokens.clear(actor);
    await deps.onTokenChanged?.(status).catch(() => undefined);
    return c.json({ ok: true, status });
  });

  app.get("/api/loom/figma/image-proxy", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const rawUrl = c.req.query("url")?.trim() ?? "";
    if (!rawUrl) {
      return c.json({ ok: false, error: "Query parameter 'url' is required" }, 400);
    }
    const skipDnsLookup = Boolean(deps.fetchImpl);
    const fetcher = deps.fetchImpl ?? fetch;
    let currentUrl = rawUrl;
    let response: Response | null = null;

    for (let redirectCount = 0; redirectCount <= MAX_IMAGE_PROXY_REDIRECTS; redirectCount += 1) {
      const check = await validateProxyTargetUrl(currentUrl, skipDnsLookup);
      if (!check.ok) {
        return c.json({ ok: false, error: check.error }, check.status as 400 | 502);
      }
      try {
        const res = await fetcher(check.url.toString(), {
          redirect: "manual",
          signal: AbortSignal.timeout(10_000),
          headers: { Accept: "image/*,*/*;q=0.8" },
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location) {
            return c.json({ ok: false, error: "Upstream redirect missing Location header" }, 502);
          }
          currentUrl = new URL(location, check.url).toString();
          continue;
        }
        response = res;
        break;
      } catch (error) {
        return c.json({ ok: false, error: errorMessage(error) }, 502);
      }
    }

    if (!response) {
      return c.json({ ok: false, error: "Too many redirects while fetching image" }, 502);
    }
    if (!response.ok) {
      return c.json({ ok: false, error: `Upstream image returned HTTP ${response.status}` }, 502);
    }
    const bodyResult = await readResponseWithLimit(response, MAX_IMAGE_PROXY_BYTES);
    if (!bodyResult.ok) {
      return c.json({ ok: false, error: bodyResult.error }, 413);
    }
    const contentType = sniffImageContentType(
      bodyResult.bytes,
      response.headers.get("content-type"),
    );
    if (!contentType) {
      return c.json({ ok: false, error: "Response is not a supported image type" }, 415);
    }
    const responseBody = new Uint8Array(bodyResult.bytes).buffer;
    return new Response(responseBody, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  app.post("/api/loom/figma/import-file", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    try {
      const body = (await c.req.json()) as unknown;
      if (
        !isPlainObject(body) ||
        typeof body.agentId !== "string" ||
        typeof body.base64 !== "string"
      ) {
        return c.json({ ok: false, error: "agentId and base64 are required" }, 400);
      }
      const workspaceRoot = deps.resolveWorkspaceRoot(actor, body.agentId);
      if (!workspaceRoot) return c.json({ ok: false, error: "Invalid agentId" }, 400);
      const source =
        body.source === "clipboard" ? ("clipboard" as const) : ("offline-fig" as const);
      const clipboardMeta = isPlainObject(body.clipboardMeta) ? body.clipboardMeta : undefined;
      const fallbackThumbnailBytes =
        typeof body.fallbackThumbnailBase64 === "string" && body.fallbackThumbnailBase64.trim()
          ? Buffer.from(body.fallbackThumbnailBase64.trim(), "base64")
          : undefined;
      // Only clipboard pastes carry a file key + node id that Figma's REST API can render.
      const figmaToken = source === "clipboard" ? await deps.tokens.resolve(actor) : undefined;
      const result = await importFigmaFromBytes(Buffer.from(body.base64, "base64"), {
        workspaceRoot,
        filename: typeof body.filename === "string" ? body.filename : "design.fig",
        source,
        ...(clipboardMeta ? { clipboardMeta } : {}),
        ...(fallbackThumbnailBytes && fallbackThumbnailBytes.byteLength > 0
          ? { fallbackThumbnailBytes }
          : {}),
        ...(typeof body.notes === "string" ? { notes: body.notes } : {}),
        ...(figmaToken ? { figmaToken, restCacheDir: deps.restCacheDir } : {}),
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
      if (result.previewHtmlPath && !result.thumbnailPath) {
        scheduleFigmaSnapshotThumbnail({
          workspaceRoot,
          snapshotDir: result.snapshotDir,
          previewHtmlPath: result.previewHtmlPath,
          viewportWidth: result.frameSize?.width,
        });
      }
      return c.json(result);
    } catch (error) {
      return c.json({ ok: false, error: errorMessage(error) }, 400);
    }
  });

  app.post("/api/loom/figma/bake-glyphs", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as unknown;
    if (!isPlainObject(body)) {
      return c.json({ ok: false, error: "Invalid request body" }, 400);
    }
    const regularChars = Array.isArray(body.regularChars)
      ? body.regularChars.filter((v): v is string => typeof v === "string")
      : [];
    const boldChars = Array.isArray(body.boldChars)
      ? body.boldChars.filter((v): v is string => typeof v === "string")
      : [];
    const result = bakeFigmaGlyphOutlines({ regularChars, boldChars });
    return c.json({ ok: true, ...result });
  });

  app.post("/api/loom/figma/import-url", async (c) => {
    const actor = await deps.requireActor(c);
    if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as unknown;
    if (!isPlainObject(body) || typeof body.agentId !== "string" || typeof body.url !== "string") {
      return c.json({ ok: false, error: "agentId and url are required" }, 400);
    }
    const parsed = parseFigmaShareUrl(body.url);
    if (!parsed) return c.json({ ok: false, error: "Not a Figma link" }, 400);
    if (parsed.kind !== "design" && parsed.kind !== "file" && parsed.kind !== "proto") {
      return c.json(
        {
          ok: false,
          code: "FIGMA_UNSUPPORTED_KIND",
          error: "Only Figma design links can be imported",
        },
        400,
      );
    }
    const workspaceRoot = deps.resolveWorkspaceRoot(actor, body.agentId);
    if (!workspaceRoot) return c.json({ ok: false, error: "Invalid agentId" }, 400);
    const figmaToken = await deps.tokens.resolve(actor);
    if (!figmaToken) {
      return c.json(
        { ok: false, code: "FIGMA_TOKEN_REQUIRED", error: "Connect Figma to import links" },
        409,
      );
    }
    try {
      const result = await importFigmaFromUrl({
        workspaceRoot,
        fileKey: parsed.fileKey,
        nodeId: normalizeFigmaNodeId(parsed.nodeId),
        figmaToken,
        restCacheDir: deps.restCacheDir,
        sourceUrl: parsed.normalizedUrl,
        ...(body.bypassCache === true ? { bypassCache: true } : {}),
        ...(typeof body.notes === "string" ? { notes: body.notes } : {}),
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
      if (result.previewHtmlPath && !result.thumbnailPath) {
        scheduleFigmaSnapshotThumbnail({
          workspaceRoot,
          snapshotDir: result.snapshotDir,
          previewHtmlPath: result.previewHtmlPath,
          viewportWidth: result.frameSize?.width,
        });
      }
      return c.json(result);
    } catch (error) {
      if (error instanceof FigmaRestError) {
        const code =
          error.code === "unauthorized" || error.code === "forbidden"
            ? "FIGMA_TOKEN_REJECTED"
            : error.code === "rate_limited"
              ? "FIGMA_RATE_LIMITED"
              : error.code === "not_found"
                ? "FIGMA_NOT_FOUND"
                : "FIGMA_UNAVAILABLE";
        const status =
          code === "FIGMA_TOKEN_REJECTED"
            ? 409
            : error.code === "rate_limited"
              ? 429
              : error.code === "not_found"
                ? 404
                : 502;
        return c.json({ ok: false, code, error: error.message }, status);
      }
      return c.json({ ok: false, error: errorMessage(error) }, 500);
    }
  });
}
