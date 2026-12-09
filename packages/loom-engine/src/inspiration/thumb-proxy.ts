import { createHash } from "node:crypto";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { resolvePrivateVisualGalleryMirror } from "../cloud-mirror.js";

export const PROMPT_GALLERY_THUMB_HOSTS: ReadonlySet<string> = new Set([
  "assets.bezier.top",
  "pbs.twimg.com",
  "img.designhint.com",
  "img.promptbox.art",
  "www.kajimelo.com",
  "kajimelo.com",
  "promptsgalleryai.com",
  "www.promptsgalleryai.com",
  "eastasiangraphicsarchive.com",
  "www.eastasiangraphicsarchive.com",
]);

export const THUMB_MAX_BYTES = 5 * 1024 * 1024;
export const THUMB_TIMEOUT_MS = 6_000;
const MAX_REDIRECTS = 3;
const CACHE_MAX_ENTRIES = 800;
const CACHE_MAX_BYTES = 128 * 1024 * 1024;
const MAX_CONCURRENT_FETCH = 10;
const NEGATIVE_CACHE_TTL_MS = 60_000;
const NEGATIVE_CACHE_MAX = 200;

export type ThumbResult =
  | { ok: true; status: 200; contentType: string; body: Buffer; cached: boolean }
  | { ok: false; status: number; code: string; message: string };

export function checkThumbUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  if (!PROMPT_GALLERY_THUMB_HOSTS.has(u.hostname.toLowerCase())) return null;
  return u;
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class ThumbProxy {
  private cache = new Map<string, { contentType: string; body: Buffer }>();
  private cacheBytes = 0;
  private inflight = new Map<string, Promise<ThumbResult>>();
  private failedAt = new Map<string, { at: number; result: ThumbResult }>();
  private dirReadyPromise: Promise<void> | null = null;
  private active = 0;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly options: {
      fetchImpl?: FetchLike | undefined;
      timeoutMs?: number | undefined;
      diskCacheDir?: string | undefined;
    } = {},
  ) {}

  private diskKey(url: string): string {
    return createHash("sha1").update(url).digest("hex");
  }

  private ensureDiskDir(dir: string): Promise<void> {
    if (!this.dirReadyPromise) {
      this.dirReadyPromise = fsPromises.mkdir(dir, { recursive: true }).then(() => undefined);
    }
    return this.dirReadyPromise;
  }

  private async readDisk(url: string): Promise<{ contentType: string; body: Buffer } | null> {
    const dir = this.options.diskCacheDir;
    if (!dir) return null;
    try {
      const k = this.diskKey(url);
      const [rawType, body] = await Promise.all([
        fsPromises.readFile(path.join(dir, `${k}.type`), "utf8"),
        fsPromises.readFile(path.join(dir, `${k}.img`)),
      ]);
      const contentType = rawType.trim();
      if (!contentType.startsWith("image/") || contentType === "image/svg+xml") return null;
      return { contentType, body };
    } catch {
      return null;
    }
  }

  private async writeDisk(url: string, val: { contentType: string; body: Buffer }): Promise<void> {
    const dir = this.options.diskCacheDir;
    if (!dir) return;
    try {
      const k = this.diskKey(url);
      await this.ensureDiskDir(dir);
      await Promise.all([
        fsPromises.writeFile(path.join(dir, `${k}.img`), val.body),
        fsPromises.writeFile(path.join(dir, `${k}.type`), val.contentType),
      ]);
    } catch {
      // best effort
    }
  }

  async getCached(raw: unknown): Promise<{ contentType: string; body: Buffer } | null> {
    const start = checkThumbUrl(raw);
    if (!start) return null;
    const key = start.toString();
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const disk = await this.readDisk(key);
    if (disk) {
      this.remember(key, disk);
      return disk;
    }
    return null;
  }

  async get(raw: unknown): Promise<ThumbResult> {
    const start = checkThumbUrl(raw);
    if (!start) {
      return { ok: false, status: 400, code: "THUMB_BLOCKED", message: "url must be https on an allowlisted host" };
    }
    const key = start.toString();
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return { ok: true, status: 200, ...hit, cached: true };
    }
    const neg = this.failedAt.get(key);
    if (neg) {
      if (Date.now() - neg.at < NEGATIVE_CACHE_TTL_MS) {
        return neg.result;
      }
      this.failedAt.delete(key);
    }
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const task = this.loadWithCache(key, start).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, task);
    return task;
  }

  private async readMirror(url: string): Promise<{ contentType: string; body: Buffer } | null> {
    const mirror = resolvePrivateVisualGalleryMirror();
    if (!mirror) return null;
    const { baseUrl: base, headers } = mirror;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const k = this.diskKey(url);
    const reqInit = (timeoutMs: number): RequestInit => ({
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      const [typeRes, imgRes] = await Promise.all([
        fetchImpl(`${base}/external/${k}.type`, reqInit(4_000)),
        fetchImpl(`${base}/external/${k}.img`, reqInit(8_000)),
      ]);
      if (!imgRes.ok) return null;
      const body = Buffer.from(await imgRes.arrayBuffer());
      if (body.length === 0 || body.length > THUMB_MAX_BYTES) return null;
      const rawType = typeRes.ok ? (await typeRes.text()).trim() : "";
      const contentType = rawType.startsWith("image/") ? rawType : "image/jpeg";
      return { contentType, body };
    } catch {
      return null;
    }
  }

  private async loadWithCache(key: string, start: URL): Promise<ThumbResult> {
    const disk = await this.readDisk(key);
    if (disk) {
      this.remember(key, disk);
      return { ok: true, status: 200, ...disk, cached: true };
    }
    const mirror = await this.readMirror(key);
    if (mirror) {
      this.remember(key, mirror);
      void this.writeDisk(key, mirror);
      return { ok: true, status: 200, ...mirror, cached: true };
    }
    if (this.active >= MAX_CONCURRENT_FETCH) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active++;
    try {
      const result = await this.fetchRemote(key, start);
      if (!result.ok) {
        this.rememberFailure(key, result);
      }
      return result;
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }

  private rememberFailure(key: string, result: ThumbResult): void {
    this.failedAt.set(key, { at: Date.now(), result });
    if (this.failedAt.size > NEGATIVE_CACHE_MAX) {
      const oldest = this.failedAt.keys().next().value as string | undefined;
      if (oldest !== undefined) this.failedAt.delete(oldest);
    }
  }

  private async fetchRemote(key: string, start: URL): Promise<ThumbResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? THUMB_TIMEOUT_MS);
    const fetchImpl = this.options.fetchImpl ?? fetch;
    try {
      let url = start;
      for (let hop = 0; ; hop++) {
        const res = await fetchImpl(url.toString(), {
          redirect: "manual",
          signal: controller.signal,
          referrerPolicy: "no-referrer",
          headers: {
            Accept: "image/avif,image/webp,image/*;q=0.8",
            "User-Agent": "LoomInspiration/1.0 (thumbnail proxy)",
          },
        });
        if (res.status >= 300 && res.status < 400) {
          await res.body?.cancel().catch(() => {});
          const loc = res.headers.get("location");
          const next = loc ? checkThumbUrl(new URL(loc, url).toString()) : null;
          if (!next) {
            return {
              ok: false,
              status: 502,
              code: "THUMB_REDIRECT_BLOCKED",
              message: "redirect to non-allowlisted target",
            };
          }
          if (hop >= MAX_REDIRECTS) {
            return { ok: false, status: 502, code: "THUMB_UPSTREAM", message: "too many redirects" };
          }
          url = next;
          continue;
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          return {
            ok: false,
            status: res.status === 404 ? 404 : 502,
            code: "THUMB_UPSTREAM",
            message: `upstream ${res.status}`,
          };
        }
        const contentType = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
        if (!contentType.startsWith("image/") || contentType === "image/svg+xml") {
          await res.body?.cancel().catch(() => {});
          return {
            ok: false,
            status: 415,
            code: "THUMB_NOT_IMAGE",
            message: `unsupported content-type ${contentType || "(none)"}`,
          };
        }
        const declared = Number(res.headers.get("content-length"));
        if (Number.isFinite(declared) && declared > THUMB_MAX_BYTES) {
          await res.body?.cancel().catch(() => {});
          return { ok: false, status: 413, code: "THUMB_TOO_LARGE", message: "image exceeds size cap" };
        }
        const chunks: Buffer[] = [];
        let total = 0;
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > THUMB_MAX_BYTES) {
              await reader.cancel().catch(() => {});
              return { ok: false, status: 413, code: "THUMB_TOO_LARGE", message: "image exceeds size cap" };
            }
            chunks.push(Buffer.from(value));
          }
        }
        const body = Buffer.concat(chunks);
        this.remember(key, { contentType, body });
        void this.writeDisk(key, { contentType, body });
        return { ok: true, status: 200, contentType, body, cached: false };
      }
    } catch (e) {
      const aborted = controller.signal.aborted;
      return {
        ok: false,
        status: aborted ? 504 : 502,
        code: "THUMB_UPSTREAM",
        message: aborted ? "upstream timeout" : String((e as Error)?.message ?? e),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private remember(key: string, v: { contentType: string; body: Buffer }): void {
    this.cache.set(key, v);
    this.cacheBytes += v.body.byteLength;
    while (this.cache.size > CACHE_MAX_ENTRIES || this.cacheBytes > CACHE_MAX_BYTES) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cacheBytes -= this.cache.get(oldest)!.body.byteLength;
      this.cache.delete(oldest);
    }
  }
}
