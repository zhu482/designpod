import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { InspirationItem } from "@designpod/canvas-contracts/inspiration";
import { isJimengImageUrl } from "./jimeng-parser.js";
import type { JimengService } from "./jimeng.js";
import { fetchPublicResource, type PublicResource } from "./public-fetch.js";
import { ensureGallerySchema } from "./seed-import.js";
import { classifyTaxonomy, TAXONOMY_VERSION } from "./taxonomy.js";
import { runSqliteTx } from "./taxonomy-persist.js";
import { resolvePrivateVisualGalleryMirror } from "../cloud-mirror.js";

export const JIMENG_ID_PREFIX = "jimeng:";
const EXPIRY_SKEW_MS = 10 * 60_000;
const THUMB_MAX_BYTES = 4 * 1024 * 1024;
const MEM_MAX_ENTRIES = 800;
const MEM_MAX_BYTES = 96 * 1024 * 1024;
const MAX_CONCURRENT_FETCH = 6;
const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/avif"];

export function jimengThumbPath(id: string): string {
  return `loom-file://jimeng-thumb/${encodeURIComponent(id)}`;
}

export interface JimengAsset {
  id: string;
  itemType: number;
  coverUrl: string | null;
  imageUrls: string[];
  expiresAt: string | null;
}

function expiryOf(url: string | null | undefined): number | null {
  if (!url) return null;
  try {
    const n = Number(new URL(url).searchParams.get("x-expires"));
    return n > 0 && n < 8_640_000_000_000 ? n * 1000 : null;
  } catch {
    return null;
  }
}

export class JimengGalleryDb {
  private db: DatabaseSync | null = null;
  private openedKey: string | null = null;
  constructor(private readonly dbPath: string) {}

  private conn(): DatabaseSync | null {
    if (this.db) {
      try {
        const st = fs.statSync(this.dbPath);
        if (`${st.dev}:${st.ino}` === this.openedKey) return this.db;
      } catch {
        // reopen
      }
      this.close();
    }
    let db: DatabaseSync | null = null;
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      db = new DatabaseSync(this.dbPath);
      db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
      ensureGallerySchema(db);
      const st = fs.statSync(this.dbPath);
      this.db = db;
      this.openedKey = `${st.dev}:${st.ino}`;
      return db;
    } catch {
      try {
        db?.close();
      } catch {
        /* ignore */
      }
      this.db = null;
      this.openedKey = null;
      return null;
    }
  }

  close(): void {
    try {
      this.db?.close();
    } catch {
      // ignore
    }
    this.db = null;
  }

  upsert(
    items: readonly InspirationItem[],
    jimengCategory: string | null = null,
    at = new Date(),
  ): number {
    const db = this.conn();
    if (!db || !items.length) return 0;
    const stmt =
      db.prepare(`INSERT INTO items(id,source,url,title,prompt,model,params,tags,thumbnail_url,image_urls,author,published_at,extra,fetched_at,purpose,style,taxonomy_version)
      VALUES(?,'jimeng',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET url=excluded.url,title=excluded.title,prompt=excluded.prompt,model=excluded.model,
        params=json_patch(COALESCE(items.params,'{}'),excluded.params),tags=CASE WHEN excluded.tags='[]' THEN items.tags ELSE excluded.tags END,thumbnail_url=excluded.thumbnail_url,image_urls=excluded.image_urls,author=excluded.author,
        published_at=excluded.published_at,extra=excluded.extra,purpose=excluded.purpose,style=excluded.style,taxonomy_version=excluded.taxonomy_version`);
    let n = 0;
    try {
      runSqliteTx(db, () => {
        for (const it of items) {
          const img = it.images[0];
          const urls = it.images.map((x) => x.url);
          const exps = [it.thumbnailUrl, ...urls]
            .map(expiryOf)
            .filter((x): x is number => x !== null);
          const params: Record<string, unknown> = { itemType: it.itemType };
          if (img?.width && img.height) params.aspect = `${img.width}:${img.height}`;
          if (jimengCategory) params.jimengCategory = jimengCategory;
          const sceneTags = jimengCategory ? jimengCategory.split("/").filter(Boolean) : [];
          const tax = classifyTaxonomy({
            title: it.title,
            prompt: it.prompt,
            tags: sceneTags,
            jimengCategory,
          });
          stmt.run(
            `${JIMENG_ID_PREFIX}${it.id}`,
            it.sourceUrl,
            it.title || null,
            it.prompt,
            it.model,
            JSON.stringify(params),
            JSON.stringify(sceneTags),
            jimengThumbPath(it.id),
            JSON.stringify(urls),
            it.author?.name || null,
            it.publishedAt,
            JSON.stringify({
              coverUrl: it.thumbnailUrl,
              expiresAt: exps.length ? new Date(Math.min(...exps)).toISOString() : null,
            }),
            at.toISOString(),
            tax.purpose,
            tax.style,
            TAXONOMY_VERSION,
          );
          n++;
        }
      });
    } catch {
      return 0;
    }
    return n;
  }

  asset(id: string): JimengAsset | null {
    const db = this.conn();
    if (!db) return null;
    try {
      const r = db
        .prepare("SELECT params, image_urls, extra FROM items WHERE id = ?")
        .get(`${JIMENG_ID_PREFIX}${id}`) as
        | { params: string | null; image_urls: string | null; extra: string | null }
        | undefined;
      if (!r) return null;
      const p = JSON.parse(r.params || "{}") as { itemType?: number };
      const e = JSON.parse(r.extra || "{}") as {
        coverUrl?: string | null;
        expiresAt?: string | null;
      };
      const imgs = JSON.parse(r.image_urls || "[]") as unknown[];
      return {
        id,
        itemType: p.itemType === 109 ? 109 : 9,
        coverUrl: e.coverUrl ?? null,
        imageUrls: imgs.filter((u): u is string => typeof u === "string"),
        expiresAt: e.expiresAt ?? null,
      };
    } catch {
      return null;
    }
  }
}

export type JimengThumbResult =
  | { ok: true; contentType: string; body: Buffer; cache: "mem" | "disk" | "miss" }
  | { ok: false; status: number; code: string; message: string };

type ImageFetcher = (url: string) => Promise<PublicResource>;

export class JimengThumbService {
  private mem = new Map<string, { contentType: string; body: Buffer }>();
  private memBytes = 0;
  private inflight = new Map<string, Promise<JimengThumbResult>>();
  private dirReadyPromise: Promise<void> | null = null;
  private active = 0;
  private waiters: (() => void)[] = [];
  private readonly fetchImage: ImageFetcher;

  constructor(
    private readonly deps: {
      db: JimengGalleryDb;
      jimeng?: JimengService | undefined;
      inspirationDir?: string | undefined;
      now?: (() => number) | undefined;
      fetchImage?: ImageFetcher | undefined;
    },
  ) {
    this.fetchImage =
      deps.fetchImage ??
      ((url) =>
        fetchPublicResource(url, {
          maxBytes: THUMB_MAX_BYTES,
          timeoutMs: 15_000,
          allowedMimeTypes: IMAGE_MIMES,
          authorizeUrl: isJimengImageUrl,
        }));
  }

  private diskDir(): string | null {
    return this.deps.inspirationDir
      ? path.join(this.deps.inspirationDir, "thumbs", "jimeng")
      : null;
  }

  private ensureDiskDir(dir: string): Promise<void> {
    if (!this.dirReadyPromise) {
      this.dirReadyPromise = fsPromises.mkdir(dir, { recursive: true }).then(() => undefined);
    }
    return this.dirReadyPromise;
  }

  async getCached(id: string): Promise<{ contentType: string; body: Buffer } | null> {
    if (!/^\d{1,25}$/.test(id)) return null;
    const hit = this.mem.get(id);
    if (hit) {
      this.mem.delete(id);
      this.mem.set(id, hit);
      return hit;
    }
    const disk = await this.readDisk(id);
    if (disk) {
      this.remember(id, disk);
      return disk;
    }
    return null;
  }

  get(id: string): Promise<JimengThumbResult> {
    if (!/^\d{1,25}$/.test(id)) {
      return Promise.resolve({
        ok: false,
        status: 400,
        code: "BAD_REQUEST",
        message: "invalid id",
      });
    }
    const hit = this.mem.get(id);
    if (hit) {
      this.mem.delete(id);
      this.mem.set(id, hit);
      return Promise.resolve({ ok: true, ...hit, cache: "mem" });
    }
    let p = this.inflight.get(id);
    if (!p) {
      p = this.load(id).finally(() => this.inflight.delete(id));
      this.inflight.set(id, p);
    }
    return p;
  }

  private async readMirror(id: string): Promise<{ contentType: string; body: Buffer } | null> {
    const mirror = resolvePrivateVisualGalleryMirror();
    if (!mirror) return null;
    const { baseUrl: base, headers } = mirror;
    const reqInit = (timeoutMs: number): RequestInit => ({
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      const [typeRes, imgRes] = await Promise.all([
        fetch(`${base}/jimeng/${id}.type`, reqInit(4_000)),
        fetch(`${base}/jimeng/${id}.img`, reqInit(8_000)),
      ]);
      if (!imgRes.ok) return null;
      const body = Buffer.from(await imgRes.arrayBuffer());
      if (body.length === 0 || body.length > THUMB_MAX_BYTES) return null;
      const rawType = typeRes.ok ? (await typeRes.text()).trim() : "";
      const contentType = IMAGE_MIMES.includes(rawType) ? rawType : "image/jpeg";
      return { contentType, body };
    } catch {
      return null;
    }
  }

  private async load(id: string): Promise<JimengThumbResult> {
    const disk = await this.readDisk(id);
    if (disk) {
      this.remember(id, disk);
      return { ok: true, ...disk, cache: "disk" };
    }
    const mirror = await this.readMirror(id);
    if (mirror) {
      this.remember(id, mirror);
      void this.writeDisk(id, mirror);
      return { ok: true, ...mirror, cache: "disk" };
    }
    const now = (this.deps.now ?? Date.now)();
    let asset = this.deps.db.asset(id);
    let refreshed = false;
    const stale = (a: JimengAsset | null) =>
      !a || !a.coverUrl || (a.expiresAt !== null && Date.parse(a.expiresAt) - EXPIRY_SKEW_MS < now);
    if (stale(asset)) {
      asset = await this.refresh(id, asset?.itemType ?? 9);
      refreshed = true;
    }
    if (!asset?.coverUrl)
      return { ok: false, status: 404, code: "NOT_FOUND", message: "no jimeng cover" };
    let got = await this.fetchLimited(asset.coverUrl);
    if (!got && !refreshed) {
      asset = await this.refresh(id, asset.itemType);
      if (asset?.coverUrl) got = await this.fetchLimited(asset.coverUrl);
    }
    if (!got)
      return { ok: false, status: 502, code: "UPSTREAM", message: "jimeng cover unavailable" };
    const v = { contentType: got.contentType, body: got.body };
    this.remember(id, v);
    void this.writeDisk(id, v);
    return { ok: true, ...v, cache: "miss" };
  }

  private async refresh(id: string, itemType: number): Promise<JimengAsset | null> {
    if (!this.deps.jimeng) return null;
    try {
      const { item } = await this.deps.jimeng.detail(id, itemType);
      this.deps.db.upsert([item]);
      const now = this.deps.db.asset(id);
      if (now) return now;
      return {
        id,
        itemType: item.itemType,
        coverUrl: item.thumbnailUrl,
        imageUrls: item.images.map((x) => x.url),
        expiresAt: null,
      };
    } catch {
      return null;
    }
  }

  private async fetchLimited(url: string): Promise<PublicResource | null> {
    if (this.active >= MAX_CONCURRENT_FETCH) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      return await this.fetchImage(url);
    } catch {
      return null;
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }

  private remember(id: string, v: { contentType: string; body: Buffer }): void {
    this.mem.set(id, v);
    this.memBytes += v.body.byteLength;
    while (this.mem.size > MEM_MAX_ENTRIES || this.memBytes > MEM_MAX_BYTES) {
      const k = this.mem.keys().next().value as string | undefined;
      if (k === undefined) break;
      this.memBytes -= this.mem.get(k)!.body.byteLength;
      this.mem.delete(k);
    }
  }

  private async readDisk(id: string): Promise<{ contentType: string; body: Buffer } | null> {
    const dir = this.diskDir();
    if (!dir) return null;
    try {
      const [rawType, body] = await Promise.all([
        fsPromises.readFile(path.join(dir, `${id}.type`), "utf8"),
        fsPromises.readFile(path.join(dir, `${id}.img`)),
      ]);
      const contentType = rawType.trim();
      if (!IMAGE_MIMES.includes(contentType)) return null;
      return { contentType, body };
    } catch {
      return null;
    }
  }

  private async writeDisk(id: string, v: { contentType: string; body: Buffer }): Promise<void> {
    const dir = this.diskDir();
    if (!dir) return;
    try {
      await this.ensureDiskDir(dir);
      await Promise.all([
        fsPromises.writeFile(path.join(dir, `${id}.img`), v.body),
        fsPromises.writeFile(path.join(dir, `${id}.type`), v.contentType),
      ]);
    } catch {
      // best effort
    }
  }
}
