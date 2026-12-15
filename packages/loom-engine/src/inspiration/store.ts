import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type {
  PromptGalleryFacetsResponse,
  PromptGalleryFacetValue,
  PromptGalleryItem,
  PromptGalleryListItem,
  PromptGallerySearchResponse,
} from "@designpod/canvas-contracts/inspiration";
import { isNsfwText, NSFW_SCORE_THRESHOLD } from "./safety.js";
import {
  classifyTaxonomy,
  PURPOSE_BUCKETS,
  PURPOSE_IDS,
  type PurposeBucket,
  STYLE_BUCKETS,
  STYLE_IDS,
  type StyleBucket,
  taxonomyInputFromRow,
} from "./taxonomy.js";
import { hasTaxonomyColumns } from "./taxonomy-persist.js";

export const PROMPT_GALLERY_DEFAULT_LIMIT = 40;
export const PROMPT_GALLERY_MAX_LIMIT = 100;

export const ASPECT_BUCKETS = ["竖图", "横图", "方图"] as const;
export type AspectBucket = (typeof ASPECT_BUCKETS)[number];
export type GallerySort = "score" | "latest" | "random";

export interface PromptGallerySearchParams {
  q?: string;
  source?: string;
  model?: string;
  tag?: string;
  cursor?: string;
  limit?: number;
  excludeSources?: string[];
  purpose?: PurposeBucket;
  style?: StyleBucket;
  styles?: StyleBucket[];
  aspect?: AspectBucket;
  tone?: string;
  hue?: string;
  sort?: GallerySort;
  seed?: number;
  safety?: { showSensitive: boolean; hidden: readonly string[] };
}

function safetyClause(
  safety: PromptGallerySearchParams["safety"],
  hasScore: boolean,
): { sql: string; args: SQLInputValue[] } {
  if (!safety) return { sql: "", args: [] };
  const parts: string[] = [];
  const args: SQLInputValue[] = [];
  if (safety.hidden.length) {
    parts.push(`i.id NOT IN (${safety.hidden.map(() => "?").join(",")})`);
    args.push(...safety.hidden);
  }
  if (!safety.showSensitive) {
    parts.push("pg_nsfw_text(i.title, i.prompt, i.tags) = 0");
    if (hasScore) parts.push(`(i.nsfw_score IS NULL OR i.nsfw_score < ${NSFW_SCORE_THRESHOLD})`);
  }
  return { sql: parts.join(" AND "), args };
}

function excludeClause(
  col: string,
  ex: string[] | undefined,
): { sql: string; args: SQLInputValue[] } {
  if (!ex?.length) return { sql: "", args: [] };
  return { sql: `${col} NOT IN (${ex.map(() => "?").join(",")})`, args: ex };
}

export function promptGalleryDbPath(inspirationDir: string): string {
  return path.join(inspirationDir, "gallery.sqlite");
}

const CJK_RE = /\p{Script=Han}/u;
export function hasCjk(s: string): boolean {
  return CJK_RE.test(s);
}
export function cpLen(s: string): number {
  return [...s].length;
}
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export type GalleryQueryPlan =
  | { kind: "fts"; expr: string }
  | { kind: "like"; needles: string[] }
  | { kind: "hybrid"; fts: string; needles: string[] };

export function planGalleryQuery(raw: string): GalleryQueryPlan | null {
  const tokens = raw
    .normalize("NFKC")
    .split(/[\s\p{P}\p{S}]+/u)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 16);
  if (tokens.length === 0) return null;
  const ftsParts: string[] = [];
  const likes: string[] = [];
  for (const t of tokens) {
    if (hasCjk(t) && cpLen(t) < 3) {
      likes.push(t);
    } else if (hasCjk(t)) {
      ftsParts.push(`"${t.replace(/"/g, '""')}"`);
    } else {
      ftsParts.push(`"${t.replace(/"/g, '""')}"*`);
    }
  }
  if (ftsParts.length && likes.length)
    return { kind: "hybrid", fts: ftsParts.join(" "), needles: likes };
  if (likes.length) return { kind: "like", needles: likes };
  return { kind: "fts", expr: ftsParts.join(" ") };
}

export function classifyAspect(aspect: string | null | undefined): AspectBucket | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect ?? "");
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const r = w / h;
  if (r >= 0.95 && r <= 1.05) return "方图";
  return r < 1 ? "竖图" : "横图";
}

function stylesOf(p: { style?: StyleBucket; styles?: StyleBucket[] }): StyleBucket[] {
  if (p.styles?.length) return [...new Set(p.styles)];
  if (p.style) return [p.style];
  return [];
}

function likeClause(needles: string[]): { sql: string; args: SQLInputValue[] } {
  const parts: string[] = [];
  const args: SQLInputValue[] = [];
  for (const n of needles) {
    const pat = `%${escapeLike(n)}%`;
    parts.push(
      `(i.title LIKE ? ESCAPE '\\' OR i.prompt LIKE ? ESCAPE '\\' OR i.tags LIKE ? ESCAPE '\\' OR IFNULL(i.description,'') LIKE ? ESCAPE '\\')`,
    );
    args.push(pat, pat, pat, pat);
  }
  return { sql: parts.join(" AND "), args };
}

export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string | undefined): number | null {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { o?: unknown };
    const o = parsed?.o;
    if (typeof o === "number" && Number.isInteger(o) && o >= 0 && o <= 1_000_000) return o;
  } catch {
    // fallthrough
  }
  return null;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    const v = JSON.parse(raw) as unknown;
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

interface Row {
  id: string;
  source: string;
  url: string;
  title: string | null;
  prompt: string | null;
  model: string | null;
  tags: string | null;
  thumbnail_url: string | null;
  author: string | null;
  params: string | null;
  description?: string | null;
  image_urls?: string | null;
  published_at?: string | null;
  fetched_at?: string | null;
  purpose?: string | null;
  style?: string | null;
  taxonomy_version?: number | null;
  extra?: string | null;
  attribution_url?: string | null;
  attribution_label?: string | null;
}

function resolveTax(r: Row): { purpose: PurposeBucket; style: StyleBucket } {
  const params = parseJson<Record<string, unknown>>(r.params, {});
  const tags = parseJson<unknown[]>(r.tags, []);
  const tagList = Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [];
  if (
    typeof r.purpose === "string" &&
    PURPOSE_BUCKETS.includes(r.purpose as PurposeBucket) &&
    typeof r.style === "string" &&
    STYLE_BUCKETS.includes(r.style as StyleBucket)
  ) {
    return { purpose: r.purpose as PurposeBucket, style: r.style as StyleBucket };
  }
  return classifyTaxonomy(
    taxonomyInputFromRow({
      source: r.source,
      title: r.title,
      prompt: r.prompt,
      tags: tagList,
      params,
    }),
  );
}

function toListItem(r: Row): PromptGalleryListItem {
  const params = parseJson<Record<string, unknown>>(r.params, {});
  const tags = parseJson<unknown[]>(r.tags, []);
  const tagList = Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [];
  const aspect = typeof params.aspect === "string" && params.aspect ? params.aspect : null;
  const jimeng = r.source === "jimeng";
  const tax = resolveTax(r);
  const rawThumb = r.thumbnail_url ?? null;
  const normalizedThumb = jimeng
    ? `loom-file://jimeng-thumb/${encodeURIComponent(r.id.replace(/^jimeng:/, ""))}`
    : rawThumb;
  return {
    id: r.id,
    source: r.source,
    url: r.url,
    title: r.title ?? null,
    prompt: r.prompt ?? null,
    model: r.model ?? null,
    tags: tagList,
    thumbnailUrl: normalizedThumb,
    author: r.author ?? null,
    aspect,
    purpose: tax.purpose,
    style: tax.style,
    origin: jimeng ? "jimeng" : "local",
    ...(jimeng ? { itemType: params.itemType === 109 ? 109 : 9 } : {}),
  };
}

const LIST_COLS_BASE =
  "i.id, i.source, i.url, i.title, i.prompt, i.model, i.tags, i.thumbnail_url, i.author, i.params";
const LIST_COLS_TAX = ", i.purpose, i.style, i.taxonomy_version";

const FACETS_CACHE_MAX = 32;
const SEARCH_CACHE_MAX = 64;

export class PromptGalleryStore {
  private db: DatabaseSync | null = null;
  private openedKey = "";
  private cachedHasFts: boolean | null = null;
  private cachedHasScore: boolean | null = null;
  private cachedHasStatus: boolean | null = null;
  private cachedHasToneHue: boolean | null = null;
  private cachedHasAestheticScore: boolean | null = null;
  private cachedHasPersistedTax: boolean | null = null;
  private cachedTotalCount: number | null = null;
  private lastDataVersion = -1;
  private facetsCache = new Map<string, PromptGalleryFacetsResponse>();
  private searchCache = new Map<string, PromptGallerySearchResponse>();

  constructor(private readonly dbPath: string) {}

  private syncDataVersion(db: DatabaseSync): void {
    try {
      const row = db.prepare("PRAGMA data_version").get() as { data_version?: number } | undefined;
      const dv = typeof row?.data_version === "number" ? row.data_version : -1;
      if (dv !== this.lastDataVersion) {
        this.lastDataVersion = dv;
        this.facetsCache.clear();
        this.searchCache.clear();
        this.cachedTotalCount = null;
        this.cachedHasFts = null;
        this.cachedHasScore = null;
        this.cachedHasStatus = null;
        this.cachedHasToneHue = null;
        this.cachedHasAestheticScore = null;
        this.cachedHasPersistedTax = null;
      }
    } catch {
      this.facetsCache.clear();
      this.searchCache.clear();
      this.cachedTotalCount = null;
    }
  }

  totalCount(): number {
    const db = this.conn();
    if (!db) return 0;
    this.syncDataVersion(db);
    if (this.cachedTotalCount !== null) return this.cachedTotalCount;
    try {
      const statusCond = this.hasStatus(db) ? " WHERE status IS NULL OR status = 'active'" : "";
      const row = db.prepare(`SELECT count(*) AS n FROM items${statusCond}`).get() as { n?: number } | undefined;
      this.cachedTotalCount = typeof row?.n === "number" ? row.n : 0;
    } catch {
      this.cachedTotalCount = 0;
    }
    return this.cachedTotalCount;
  }

  private conn(): DatabaseSync | null {
    let st: fs.Stats;
    try {
      st = fs.statSync(this.dbPath);
    } catch {
      this.close();
      return null;
    }
    const key = `${st.dev}:${st.ino}`;
    if (this.db && key === this.openedKey) return this.db;
    this.close();
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(this.dbPath, { readOnly: true });
      db.exec("PRAGMA busy_timeout = 5000;");
      db.function(
        "pg_nsfw_text",
        { deterministic: true },
        (t: unknown, p: unknown, tags: unknown) =>
          isNsfwText(
            typeof t === "string" ? t : null,
            typeof p === "string" ? p : null,
            typeof tags === "string" ? tags : null,
          )
            ? 1
            : 0,
      );
      db.function("pg_aspect", { deterministic: true }, (params: unknown) => {
        if (typeof params !== "string" || !params) return "";
        try {
          const o = JSON.parse(params) as { aspect?: unknown };
          return classifyAspect(typeof o.aspect === "string" ? o.aspect : null) ?? "";
        } catch {
          return "";
        }
      });
      this.db = db;
      this.openedKey = key;
      return this.db;
    } catch {
      try {
        db?.close();
      } catch {
        /* ignore */
      }
      this.db = null;
      return null;
    }
  }

  private hasFts(db: DatabaseSync): boolean {
    if (this.cachedHasFts !== null) return this.cachedHasFts;
    try {
      this.cachedHasFts = Boolean(
        db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='items_fts'").get(),
      );
    } catch {
      this.cachedHasFts = false;
    }
    return this.cachedHasFts;
  }

  private hasScore(db: DatabaseSync): boolean {
    if (this.cachedHasScore !== null) return this.cachedHasScore;
    try {
      this.cachedHasScore = (
        db.prepare("PRAGMA table_info(items)").all() as { name: string }[]
      ).some((c) => c.name === "nsfw_score");
    } catch {
      this.cachedHasScore = false;
    }
    return this.cachedHasScore;
  }

  private hasStatus(db: DatabaseSync): boolean {
    if (this.cachedHasStatus !== null) return this.cachedHasStatus;
    try {
      this.cachedHasStatus = (
        db.prepare("PRAGMA table_info(items)").all() as { name: string }[]
      ).some((c) => c.name === "status");
    } catch {
      this.cachedHasStatus = false;
    }
    return this.cachedHasStatus;
  }

  private hasToneHue(db: DatabaseSync): boolean {
    if (this.cachedHasToneHue !== null) return this.cachedHasToneHue;
    try {
      const names = new Set(
        (db.prepare("PRAGMA table_info(items)").all() as { name: string }[]).map((c) => c.name),
      );
      this.cachedHasToneHue = names.has("tone") && names.has("hue");
    } catch {
      this.cachedHasToneHue = false;
    }
    return this.cachedHasToneHue;
  }

  private hasAestheticScore(db: DatabaseSync): boolean {
    if (this.cachedHasAestheticScore !== null) return this.cachedHasAestheticScore;
    try {
      this.cachedHasAestheticScore = (
        db.prepare("PRAGMA table_info(items)").all() as { name: string }[]
      ).some((c) => c.name === "aesthetic_score");
    } catch {
      this.cachedHasAestheticScore = false;
    }
    return this.cachedHasAestheticScore;
  }

  private hasPersistedTax(db: DatabaseSync): boolean {
    if (this.cachedHasPersistedTax !== null) return this.cachedHasPersistedTax;
    this.cachedHasPersistedTax = hasTaxonomyColumns(db);
    return this.cachedHasPersistedTax;
  }

  private listCols(db: DatabaseSync): string {
    return this.hasPersistedTax(db) ? LIST_COLS_BASE + LIST_COLS_TAX : LIST_COLS_BASE;
  }

  close(): void {
    try {
      this.db?.close();
    } catch {
      // ignore
    }
    this.db = null;
    this.openedKey = "";
    this.cachedHasFts = null;
    this.cachedHasScore = null;
    this.cachedHasStatus = null;
    this.cachedHasToneHue = null;
    this.cachedHasAestheticScore = null;
    this.cachedHasPersistedTax = null;
    this.cachedTotalCount = null;
    this.lastDataVersion = -1;
    this.facetsCache.clear();
    this.searchCache.clear();
  }

  search(p: PromptGallerySearchParams): PromptGallerySearchResponse | { error: "bad_cursor" } {
    const offset = decodeCursor(p.cursor);
    if (offset === null) return { error: "bad_cursor" };
    const limit = Math.max(
      1,
      Math.min(PROMPT_GALLERY_MAX_LIMIT, Math.floor(p.limit ?? PROMPT_GALLERY_DEFAULT_LIMIT)),
    );
    const db = this.conn();
    if (!db) return { items: [], nextCursor: null };
    this.syncDataVersion(db);

    const searchCacheKey = JSON.stringify({
      q: p.q ?? "",
      s: p.source ?? "",
      m: p.model ?? "",
      t: p.tag ?? "",
      p: p.purpose ?? "",
      st: stylesOf(p),
      a: p.aspect ?? "",
      tn: p.tone ?? "",
      hu: p.hue ?? "",
      so: p.sort ?? "latest",
      sd: p.seed ?? 0,
      o: offset,
      l: limit,
      ex: p.excludeSources ?? [],
      sf: p.safety ?? null,
    });
    const cachedSearch = this.searchCache.get(searchCacheKey);
    if (cachedSearch) {
      this.searchCache.delete(searchCacheKey);
      this.searchCache.set(searchCacheKey, cachedSearch);
      return cachedSearch;
    }

    const rememberSearch = (res: PromptGallerySearchResponse): PromptGallerySearchResponse => {
      this.searchCache.set(searchCacheKey, res);
      if (this.searchCache.size > SEARCH_CACHE_MAX) {
        const oldest = this.searchCache.keys().next().value as string | undefined;
        if (oldest !== undefined) this.searchCache.delete(oldest);
      }
      return res;
    };

    const where: string[] = [];
    const args: SQLInputValue[] = [];
    if (this.hasStatus(db)) {
      where.push("(i.status IS NULL OR i.status = 'active')");
    }
    const plan = p.q ? planGalleryQuery(p.q) : null;
    if (p.q && !plan) return { items: [], nextCursor: null };

    const canFts = this.hasFts(db);
    let ftsExpr: string | null = null;
    if (canFts && plan?.kind === "fts") ftsExpr = plan.expr;
    else if (canFts && plan?.kind === "hybrid") ftsExpr = plan.fts;

    if (!canFts && p.q) {
      const tokens = p.q.trim().split(/\s+/).filter(Boolean).slice(0, 16);
      const lc = likeClause(tokens);
      if (lc.sql) {
        where.push(lc.sql);
        args.push(...lc.args);
      }
    } else if (plan?.kind === "like" || plan?.kind === "hybrid") {
      const lc = likeClause(plan.needles);
      where.push(lc.sql);
      args.push(...lc.args);
    }

    if (p.source) {
      where.push("i.source = ?");
      args.push(p.source);
    }
    if (p.model) {
      where.push("i.model = ?");
      args.push(p.model);
    }
    const ex = excludeClause("i.source", p.excludeSources);
    if (ex.sql) {
      where.push(ex.sql);
      args.push(...ex.args);
    }
    if (p.tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(i.tags) t WHERE t.value = ?)");
      args.push(p.tag);
    }
    const sc = safetyClause(p.safety, this.hasScore(db));
    if (sc.sql) {
      where.push(sc.sql);
      args.push(...sc.args);
    }

    const cols = this.listCols(db);
    const persisted = this.hasPersistedTax(db);
    const styles = stylesOf(p);
    if (p.purpose && persisted) {
      where.push("i.purpose = ?");
      args.push(p.purpose);
    }
    if (styles.length && persisted) {
      where.push(`i.style IN (${styles.map(() => "?").join(",")})`);
      args.push(...styles);
    }
    if (p.aspect) {
      where.push("pg_aspect(i.params) = ?");
      args.push(p.aspect);
    }
    const canToneHue = this.hasToneHue(db);
    if (canToneHue && p.tone && (p.tone === "light" || p.tone === "dark")) {
      where.push("i.tone = ?");
      args.push(p.tone);
    }
    if (canToneHue && p.hue) {
      where.push("i.hue = ?");
      args.push(p.hue);
    }

    const sort: GallerySort =
      p.sort === "random" ? "random" : p.sort === "latest" ? "latest" : "score";
    const seed = Number.isFinite(p.seed) ? Math.floor(p.seed as number) || 1 : 1;

    // Fast path for random browsing without FTS/LIKE/aspect:
    // Sort rowids via covering index in C (avoiding 58k JS UDF calls for pg_nsfw_text),
    // then fetch full columns & filter safety only on the small candidate window.
    if (sort === "random" && !ftsExpr && !p.q && !p.aspect && !p.tag && persisted) {
      const idxWhere: string[] = [];
      const idxArgs: SQLInputValue[] = [];
      if (this.hasStatus(db)) {
        idxWhere.push("(i.status IS NULL OR i.status = 'active')");
      }
      if (canToneHue && p.tone && (p.tone === "light" || p.tone === "dark")) {
        idxWhere.push("i.tone = ?");
        idxArgs.push(p.tone);
      }
      if (canToneHue && p.hue) {
        idxWhere.push("i.hue = ?");
        idxArgs.push(p.hue);
      }
      if (p.source) {
        idxWhere.push("i.source = ?");
        idxArgs.push(p.source);
      }
      if (p.model) {
        idxWhere.push("i.model = ?");
        idxArgs.push(p.model);
      }
      if (ex.sql) {
        idxWhere.push(ex.sql);
        idxArgs.push(...ex.args);
      }
      if (p.purpose) {
        idxWhere.push("i.purpose = ?");
        idxArgs.push(p.purpose);
      }
      if (styles.length) {
        idxWhere.push(`i.style IN (${styles.map(() => "?").join(",")})`);
        idxArgs.push(...styles);
      }
      const hiddenSet = new Set(p.safety?.hidden ?? []);
      const checkSensitive = Boolean(p.safety && !p.safety.showSensitive);
      const hasScoreCol = this.hasScore(db);
      const batchSize = Math.min(400, limit * 2 + 24);
      const randExpr = `((i.rowid * ${seed > 0 ? seed : 1}) % 2147483647), i.rowid`;
      const idSql = `SELECT i.rowid AS rid FROM items i${idxWhere.length ? ` WHERE ${idxWhere.join(" AND ")}` : ""} ORDER BY ${randExpr} LIMIT ? OFFSET ?`;
      const candIds = (
        db.prepare(idSql).all(...idxArgs, batchSize, offset) as Array<{ rid: number }>
      ).map((r) => r.rid);
      if (candIds.length === 0) {
        return rememberSearch({ items: [], nextCursor: null });
      }
      const placeholders = candIds.map(() => "?").join(",");
      const extraScore = hasScoreCol ? ", i.nsfw_score" : "";
      const rowList = db
        .prepare(
          `SELECT i.rowid AS rid, ${cols}${extraScore} FROM items i WHERE i.rowid IN (${placeholders})`,
        )
        .all(...candIds) as unknown as Array<Row & { rid: number; nsfw_score?: number | null }>;
      const byRid = new Map(rowList.map((r) => [r.rid, r]));
      const filtered: PromptGalleryListItem[] = [];
      for (const rid of candIds) {
        const row = byRid.get(rid);
        if (!row) continue;
        if (hiddenSet.has(row.id)) continue;
        if (checkSensitive) {
          if (
            hasScoreCol &&
            typeof row.nsfw_score === "number" &&
            row.nsfw_score >= NSFW_SCORE_THRESHOLD
          )
            continue;
          if (isNsfwText(row.title, row.prompt, row.tags)) continue;
        }
        filtered.push(toListItem(row));
        if (filtered.length > limit) break;
      }
      const more = filtered.length > limit || candIds.length === batchSize;
      return rememberSearch({
        items: filtered.slice(0, limit),
        nextCursor: more ? encodeCursor(offset + limit) : null,
      });
    }

    const orderSql =
      sort === "random"
        ? `((i.rowid * ${seed > 0 ? seed : 1}) % 2147483647), i.rowid`
        : ftsExpr
          ? "bm25(items_fts, 4.0, 2.0, 3.0, 1.0), i.id"
          : sort === "score" && this.hasAestheticScore(db)
            ? "i.aesthetic_score DESC, i.rowid DESC"
            : "i.fetched_at DESC, i.rowid DESC";

    let sql: string;
    if (ftsExpr) {
      where.unshift("items_fts MATCH ?");
      args.unshift(ftsExpr);
      sql = `SELECT ${cols} FROM items_fts f JOIN items i ON i.rowid = f.rowid
             WHERE ${where.join(" AND ")}
             ORDER BY ${orderSql} LIMIT ? OFFSET ?`;
    } else {
      sql = `SELECT ${cols} FROM items i${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
             ORDER BY ${orderSql} LIMIT ? OFFSET ?`;
    }
    const needTaxPost = !!(p.purpose || styles.length) && !persisted;
    const fetchN = needTaxPost
      ? Math.min(PROMPT_GALLERY_MAX_LIMIT * 20, Math.max(limit * 12, 240))
      : limit + 1;
    const rows = db.prepare(sql).all(...args, fetchN, needTaxPost ? 0 : offset) as unknown as Row[];
    let items = rows.map(toListItem);
    if (needTaxPost) {
      if (p.purpose) items = items.filter((i) => i.purpose === p.purpose);
      if (styles.length) {
        const allow = new Set(styles);
        items = items.filter((i) => i.style && allow.has(i.style as StyleBucket));
      }
      const slice = items.slice(offset, offset + limit + 1);
      const more = slice.length > limit;
      return rememberSearch({
        items: slice.slice(0, limit),
        nextCursor: more ? encodeCursor(offset + limit) : null,
      });
    }
    const more = items.length > limit;
    return rememberSearch({
      items: items.slice(0, limit),
      nextCursor: more ? encodeCursor(offset + limit) : null,
    });
  }

  item(id: string): PromptGalleryItem | null {
    const db = this.conn();
    if (!db) return null;
    const hasSt = this.hasStatus(db);
    const extraCols = hasSt
      ? ", i.extra, i.attribution_url, i.attribution_label"
      : ", i.extra";
    const r = db
      .prepare(
        `SELECT ${this.listCols(db)}, i.description, i.image_urls, i.published_at, i.fetched_at${extraCols} FROM items i WHERE i.id = ?`,
      )
      .get(id) as unknown as Row | undefined;
    if (!r) return null;
    const imageUrls = parseJson<unknown[]>(r.image_urls, []);
    const paramsRaw = parseJson<unknown>(r.params, {});
    const extraRaw = parseJson<unknown>(r.extra, {});
    const mergedParams: Record<string, unknown> = {
      ...(paramsRaw && typeof paramsRaw === "object" && !Array.isArray(paramsRaw)
        ? (paramsRaw as Record<string, unknown>)
        : {}),
      ...(extraRaw && typeof extraRaw === "object" && !Array.isArray(extraRaw)
        ? (extraRaw as Record<string, unknown>)
        : {}),
      ...(typeof r.attribution_url === "string" && r.attribution_url
        ? { attributionUrl: r.attribution_url }
        : {}),
      ...(typeof r.attribution_label === "string" && r.attribution_label
        ? { attributionLabel: r.attribution_label }
        : {}),
    };
    return {
      ...toListItem(r),
      description: r.description ?? null,
      params: mergedParams,
      imageUrls: Array.isArray(imageUrls)
        ? imageUrls.filter((u): u is string => typeof u === "string")
        : [],
      publishedAt: r.published_at ?? null,
      fetchedAt: r.fetched_at ?? null,
    };
  }

  facets(
    opts: {
      source?: string;
      model?: string;
      tag?: string;
      q?: string;
      purpose?: PurposeBucket;
      style?: StyleBucket;
      styles?: StyleBucket[];
      aspect?: AspectBucket;
      excludeSources?: string[];
      safety?: PromptGallerySearchParams["safety"];
    } = {},
  ): PromptGalleryFacetsResponse {
    const db = this.conn();
    if (!db) return { sources: [], models: [], tags: [], purposes: [], styles: [], aspects: [] };
    this.syncDataVersion(db);

    const cacheKey = JSON.stringify({
      s: opts.source ?? "",
      m: opts.model ?? "",
      t: opts.tag ?? "",
      q: opts.q ?? "",
      p: opts.purpose ?? "",
      st: stylesOf(opts),
      a: opts.aspect ?? "",
      ex: opts.excludeSources ?? [],
      sf: opts.safety ?? null,
    });
    const cached = this.facetsCache.get(cacheKey);
    if (cached) {
      this.facetsCache.delete(cacheKey);
      this.facetsCache.set(cacheKey, cached);
      return cached;
    }

    const ex = excludeClause("i.source", opts.excludeSources);
    const sf = safetyClause(opts.safety, this.hasScore(db));
    const statusSql = this.hasStatus(db) ? "(i.status IS NULL OR i.status = 'active')" : "";
    const sw = [statusSql, ex.sql, sf.sql].filter(Boolean);
    const sources = db
      .prepare(
        `SELECT i.source AS value, count(*) AS count FROM items i ${sw.length ? `WHERE ${sw.join(" AND ")}` : ""} GROUP BY i.source ORDER BY count DESC, value`,
      )
      .all(...ex.args, ...sf.args) as unknown as PromptGalleryFacetValue[];

    const stylesFilter = stylesOf(opts);
    const conds: string[] = [];
    const fargs: SQLInputValue[] = [];
    if (statusSql) {
      conds.push(statusSql);
    }
    if (opts.source) {
      conds.push("i.source = ?");
      fargs.push(opts.source);
    }
    if (opts.model) {
      conds.push("i.model = ?");
      fargs.push(opts.model);
    }
    if (opts.tag) {
      conds.push("EXISTS (SELECT 1 FROM json_each(i.tags) t WHERE t.value = ?)");
      fargs.push(opts.tag);
    }
    const iex = excludeClause("i.source", opts.excludeSources);
    if (iex.sql) {
      conds.push(iex.sql);
      fargs.push(...iex.args);
    }
    if (sf.sql) {
      conds.push(sf.sql);
      fargs.push(...sf.args);
    }

    const canFts = this.hasFts(db);
    const plan = opts.q ? planGalleryQuery(opts.q) : null;
    let join = "";
    if (canFts && (plan?.kind === "fts" || plan?.kind === "hybrid")) {
      join = "JOIN items_fts f ON i.rowid = f.rowid";
      conds.unshift("items_fts MATCH ?");
      fargs.unshift(plan.kind === "fts" ? plan.expr : plan.fts);
    }
    if (!canFts && opts.q) {
      const lc = likeClause(opts.q.trim().split(/\s+/).filter(Boolean).slice(0, 16));
      if (lc.sql) {
        conds.push(lc.sql);
        fargs.push(...lc.args);
      }
    } else if (plan?.kind === "like" || plan?.kind === "hybrid") {
      const lc = likeClause(plan.needles);
      conds.push(lc.sql);
      fargs.push(...lc.args);
    }
    if (opts.aspect) {
      conds.push("pg_aspect(i.params) = ?");
      fargs.push(opts.aspect);
    }
    const baseFilter = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const cols = this.listCols(db);
    const persisted = this.hasPersistedTax(db);

    const modelConds = [...conds];
    const modelArgs = [...fargs];
    if (persisted && opts.purpose) {
      modelConds.push("i.purpose = ?");
      modelArgs.push(opts.purpose);
    }
    if (persisted && stylesFilter.length) {
      modelConds.push(`i.style IN (${stylesFilter.map(() => "?").join(",")})`);
      modelArgs.push(...stylesFilter);
    }
    const modelFilter = modelConds.length ? `WHERE ${modelConds.join(" AND ")}` : "";
    let models = db
      .prepare(
        `SELECT i.model AS value, count(*) AS count FROM items i ${join} ${modelFilter}${modelFilter ? " AND" : "WHERE"} i.model IS NOT NULL AND i.model <> ''
       GROUP BY i.model ORDER BY count DESC, value`,
      )
      .all(...modelArgs) as unknown as PromptGalleryFacetValue[];
    let tags = db
      .prepare(
        `SELECT t.value AS value, count(*) AS count FROM items i ${join}, json_each(CASE WHEN json_valid(i.tags) THEN i.tags ELSE '[]' END) t
       ${modelFilter} GROUP BY t.value ORDER BY count DESC, value LIMIT 50`,
      )
      .all(...modelArgs) as unknown as PromptGalleryFacetValue[];

    const purposeCounts = new Map<string, number>();
    const styleCounts = new Map<string, number>();
    const aspectCounts = new Map<string, number>();
    const styleSet = new Set(stylesFilter);
    const scanCols = persisted ? "i.purpose, i.style, i.params" : cols;
    const allRows = db
      .prepare(`SELECT ${scanCols} FROM items i ${join} ${baseFilter}`)
      .all(...fargs) as unknown as Row[];
    const matched: Row[] = [];
    for (const row of allRows) {
      const tax = resolveTax(row);
      row.purpose = tax.purpose;
      row.style = tax.style;
      const asp = classifyAspect(
        parseJson<Record<string, unknown>>(row.params, {}).aspect as string | undefined,
      );
      if (!stylesFilter.length || styleSet.has(tax.style)) {
        purposeCounts.set(tax.purpose, (purposeCounts.get(tax.purpose) ?? 0) + 1);
      }
      if (!opts.purpose || tax.purpose === opts.purpose) {
        styleCounts.set(tax.style, (styleCounts.get(tax.style) ?? 0) + 1);
      }
      const inTax =
        (!opts.purpose || tax.purpose === opts.purpose) &&
        (!stylesFilter.length || styleSet.has(tax.style));
      if (inTax) {
        matched.push(row);
        if (asp) aspectCounts.set(asp, (aspectCounts.get(asp) ?? 0) + 1);
      }
    }
    if (!persisted && (opts.purpose || stylesFilter.length)) {
      const mc = new Map<string, number>();
      const tc = new Map<string, number>();
      for (const row of matched) {
        if (row.model) mc.set(row.model, (mc.get(row.model) ?? 0) + 1);
        for (const t of parseJson<unknown[]>(row.tags, []).filter(
          (x): x is string => typeof x === "string",
        )) {
          tc.set(t, (tc.get(t) ?? 0) + 1);
        }
      }
      models = [...mc.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      tags = [...tc.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
        .slice(0, 50);
    }
    const purposes = PURPOSE_BUCKETS.map((value) => ({
      value,
      count: purposeCounts.get(value) ?? 0,
      id: PURPOSE_IDS[value],
    })).filter((x) => x.count > 0);
    const styles = STYLE_BUCKETS.map((value) => ({
      value,
      count: styleCounts.get(value) ?? 0,
      id: STYLE_IDS[value],
    })).filter((x) => x.count > 0);
    const aspects = ASPECT_BUCKETS.map((value) => ({
      value,
      count: aspectCounts.get(value) ?? 0,
      id: `aspect.${value}`,
    })).filter((x) => x.count > 0);
    const result = { sources, models, tags, purposes, styles, aspects };
    this.facetsCache.set(cacheKey, result);
    if (this.facetsCache.size > FACETS_CACHE_MAX) {
      const oldest = this.facetsCache.keys().next().value as string | undefined;
      if (oldest !== undefined) this.facetsCache.delete(oldest);
    }
    return result;
  }

  sourceStats(): Record<string, { count: number; lastCollectedAt: string | null }> {
    const db = this.conn();
    const out: Record<string, { count: number; lastCollectedAt: string | null }> = {};
    if (!db) return out;
    for (const r of db
      .prepare("SELECT source, count(*) AS n FROM items GROUP BY source")
      .all() as Array<{
      source: string;
      n: number;
    }>) {
      out[r.source] = { count: r.n, lastCollectedAt: null };
    }
    try {
      for (const r of db
        .prepare("SELECT source, max(finished_at) AS t FROM runs GROUP BY source")
        .all() as Array<{
        source: string;
        t: string | null;
      }>) {
        out[r.source] = { count: out[r.source]?.count ?? 0, lastCollectedAt: r.t ?? null };
      }
    } catch {
      // no runs table
    }
    return out;
  }
}

export interface CopyrightReportInput {
  readonly itemId: string;
  readonly reportType: "claim" | "takedown";
  readonly contact: string;
  readonly proofUrl?: string | undefined;
  readonly note?: string | undefined;
}

export function submitCopyrightReport(
  dbPath: string,
  input: CopyrightReportInput,
): { readonly id: number; readonly status: "pending" } {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec(`
      CREATE TABLE IF NOT EXISTS copyright_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL,
        report_type TEXT NOT NULL CHECK(report_type IN ('claim', 'takedown')),
        contact TEXT NOT NULL,
        proof_url TEXT,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
        created_at TEXT NOT NULL
      )
    `);
    const res = db
      .prepare(
        "INSERT INTO copyright_reports (item_id, report_type, contact, proof_url, note, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
      )
      .run(
        input.itemId,
        input.reportType,
        input.contact,
        input.proofUrl ?? null,
        input.note ?? null,
        new Date().toISOString(),
      );
    return { id: Number(res.lastInsertRowid), status: "pending" };
  } finally {
    db.close();
  }
}
