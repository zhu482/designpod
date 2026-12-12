import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { ensureTaxonomyColumns, runSqliteTx } from "./taxonomy-persist.js";

export const SEED_META_KEY = "seed_version";
export const SEED_FILE_NAME = "gallery-seed.json.gz";

export const SEED_ITEM_COLUMNS = [
  "id",
  "source",
  "url",
  "title",
  "prompt",
  "model",
  "params",
  "tags",
  "thumbnail_url",
  "image_urls",
  "author",
  "description",
  "published_at",
  "extra",
  "fetched_at",
  "purpose",
  "style",
  "taxonomy_version",
] as const;

export interface GallerySeedFile {
  version: string;
  exportedAt?: string;
  columns: string[];
  rows: unknown[][];
  concepts?: Array<{
    source: string;
    name: string;
    patterns: string | null;
    count: number | null;
    fetched_at: string | null;
  }>;
}

export interface SeedImportResult {
  status: "imported" | "already" | "no-seed" | "error";
  version?: string;
  inserted: number;
  skipped: number;
  error?: string;
}

const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, url TEXT NOT NULL, title TEXT, prompt TEXT, model TEXT,
  params TEXT, tags TEXT, thumbnail_url TEXT, image_urls TEXT, author TEXT, description TEXT,
  published_at TEXT, extra TEXT, fetched_at TEXT NOT NULL, purpose TEXT, style TEXT, taxonomy_version INTEGER,
  UNIQUE(source, url)
);
CREATE INDEX IF NOT EXISTS items_source ON items(source);
CREATE INDEX IF NOT EXISTS items_fetched_at ON items(fetched_at DESC);
CREATE INDEX IF NOT EXISTS items_source_fetched ON items(source, fetched_at DESC);
CREATE INDEX IF NOT EXISTS items_purpose_fetched ON items(purpose, fetched_at DESC);
CREATE INDEX IF NOT EXISTS items_style_fetched ON items(style, fetched_at DESC);
CREATE INDEX IF NOT EXISTS items_purpose_style_fetched ON items(purpose, style, fetched_at DESC);
CREATE TABLE IF NOT EXISTS concepts (source TEXT NOT NULL, name TEXT NOT NULL, patterns TEXT, count INTEGER, fetched_at TEXT, PRIMARY KEY(source,name));
CREATE TABLE IF NOT EXISTS crawl_log (source TEXT NOT NULL, url TEXT NOT NULL, status TEXT, http INTEGER, note TEXT, at TEXT, PRIMARY KEY(source,url));
CREATE TABLE IF NOT EXISTS runs (run_id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, started_at TEXT, finished_at TEXT, stored INTEGER, errors INTEGER, skipped INTEGER, notes TEXT);
CREATE TABLE IF NOT EXISTS gallery_meta (key TEXT PRIMARY KEY, value TEXT);
`;

const FTS_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS items_ai AFTER INSERT ON items BEGIN
  INSERT INTO items_fts(rowid,title,prompt,tags,description) VALUES (new.rowid,new.title,new.prompt,new.tags,new.description);
END;
CREATE TRIGGER IF NOT EXISTS items_ad AFTER DELETE ON items BEGIN
  INSERT INTO items_fts(items_fts,rowid,title,prompt,tags,description) VALUES('delete',old.rowid,old.title,old.prompt,old.tags,old.description);
END;
CREATE TRIGGER IF NOT EXISTS items_au AFTER UPDATE ON items BEGIN
  INSERT INTO items_fts(items_fts,rowid,title,prompt,tags,description) VALUES('delete',old.rowid,old.title,old.prompt,old.tags,old.description);
  INSERT INTO items_fts(rowid,title,prompt,tags,description) VALUES (new.rowid,new.title,new.prompt,new.tags,new.description);
END;
`;

export function ensureGalleryPerformanceIndexes(dbPath: string): void {
  if (!fs.existsSync(dbPath)) return;
  let ro: DatabaseSync | null = null;
  try {
    ro = new DatabaseSync(dbPath, { readOnly: true });
    const rows = ro
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('items_purpose_fetched','items_style_fetched','items_purpose_style_fetched')",
      )
      .all() as Array<{ name: string }>;
    if (rows.length === 3) return;
  } catch {
    return;
  } finally {
    try {
      ro?.close();
    } catch {
      // ignore
    }
  }
  let rw: DatabaseSync | null = null;
  try {
    rw = new DatabaseSync(dbPath);
    rw.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE INDEX IF NOT EXISTS items_purpose_fetched ON items(purpose, fetched_at DESC);
      CREATE INDEX IF NOT EXISTS items_style_fetched ON items(style, fetched_at DESC);
      CREATE INDEX IF NOT EXISTS items_purpose_style_fetched ON items(purpose, style, fetched_at DESC);
    `);
  } catch {
    // non-fatal if db is read-only or locked
  } finally {
    try {
      rw?.close();
    } catch {
      // ignore
    }
  }
}

export function ensureGallerySchema(db: DatabaseSync): { ftsTokenizer: "trigram" | "unicode61" | "none" } {
  db.exec(BASE_SCHEMA);
  ensureTaxonomyColumns(db);
  const existing = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='items_fts'").get() as
    | { sql?: string | null }
    | undefined;
  if (existing?.sql) {
    const tokenizer = /tokenize\s*=\s*'([^']+)'/i.exec(existing.sql)?.[1];
    return { ftsTokenizer: tokenizer === "trigram" ? "trigram" : "unicode61" };
  }
  for (const tokenizer of ["trigram", "unicode61"] as const) {
    try {
      const tokClause = tokenizer === "trigram" ? ", tokenize='trigram'" : "";
      db.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(title, prompt, tags, description, content='items', content_rowid='rowid'${tokClause});`,
      );
      db.exec(FTS_TRIGGERS);
      return { ftsTokenizer: tokenizer };
    } catch {
      try {
        db.exec("DROP TRIGGER IF EXISTS items_ai; DROP TRIGGER IF EXISTS items_ad; DROP TRIGGER IF EXISTS items_au; DROP TABLE IF EXISTS items_fts;");
      } catch {
        // ignore cleanup
      }
    }
  }
  return { ftsTokenizer: "none" };
}


/** Electron sets this on a packaged app. Other hosts leave it unset. */
function packagedResourcesPath(proc: NodeJS.Process): string | undefined {
  const candidate = (proc as { resourcesPath?: unknown }).resourcesPath;
  return typeof candidate === "string" && candidate.length > 0 ? candidate : undefined;
}

export function resolveInspirationResourceDir(resourcesDir?: string | null): string | null {
  if (resourcesDir) {
    const direct = path.join(resourcesDir, "inspiration");
    if (fs.existsSync(direct)) return direct;
    if (fs.existsSync(path.join(resourcesDir, "seed", SEED_FILE_NAME))) return resourcesDir;
  }
  const envDir = process.env.DESIGNPOD_INSPIRATION_RESOURCES_DIR?.trim();
  if (envDir && fs.existsSync(envDir)) return path.resolve(envDir);

  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const cand = path.join(dir, "resources", "inspiration");
    if (fs.existsSync(cand)) return cand;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const resourcesPath = packagedResourcesPath(process);
  if (resourcesPath) {
    const packaged = path.join(resourcesPath, "inspiration");
    if (fs.existsSync(packaged)) return packaged;
  }
  return null;
}

export function resolveSeedFile(resourcesDir?: string | null): string | null {
  const override = process.env.DESIGNPOD_PROMPT_GALLERY_SEED?.trim();
  if (override === "off") return null;
  if (override) return fs.existsSync(override) ? path.resolve(override) : null;
  const base = resolveInspirationResourceDir(resourcesDir);
  if (!base) return null;
  const cand = path.join(base, "seed", SEED_FILE_NAME);
  return fs.existsSync(cand) ? cand : null;
}

export function readSeedFile(file: string): GallerySeedFile {
  const raw = fs.readFileSync(file);
  const text = (raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString("utf8");
  const seed = JSON.parse(text) as GallerySeedFile;
  if (!seed || typeof seed.version !== "string" || !Array.isArray(seed.columns) || !Array.isArray(seed.rows)) {
    throw new Error("invalid gallery seed file");
  }
  return seed;
}

const toCell = (v: unknown): SQLInputValue =>
  v === null || v === undefined ? null : typeof v === "number" || typeof v === "string" ? v : JSON.stringify(v);

export function importGallerySeed(db: DatabaseSync, seed: GallerySeedFile): SeedImportResult {
  ensureGallerySchema(db);
  const done = db.prepare("SELECT value FROM gallery_meta WHERE key = ?").get(SEED_META_KEY) as
    | { value: string }
    | undefined;
  if (done?.value === seed.version) return { status: "already", version: seed.version, inserted: 0, skipped: 0 };
  const idx = SEED_ITEM_COLUMNS.map((c) => seed.columns.indexOf(c));
  for (const req of ["id", "source", "url", "fetched_at"] as const) {
    if (seed.columns.indexOf(req) < 0) throw new Error(`gallery seed missing column ${req}`);
  }
  const ins = db.prepare(
    `INSERT OR IGNORE INTO items(${SEED_ITEM_COLUMNS.join(",")}) VALUES(${SEED_ITEM_COLUMNS.map(() => "?").join(",")})`,
  );
  const log = db.prepare("INSERT OR IGNORE INTO crawl_log(source,url,status,http,note,at) VALUES(?,?,'ok',200,'seed',?)");
  const concept = db.prepare("INSERT OR IGNORE INTO concepts(source,name,patterns,count,fetched_at) VALUES(?,?,?,?,?)");
  let inserted = 0;
  let skipped = 0;
  runSqliteTx(db, () => {
    for (const row of seed.rows) {
      const vals = idx.map((i) => (i < 0 ? null : toCell(row[i])));
      const result = ins.run(...vals);
      if (result.changes) inserted++;
      else skipped++;
      const [, source, url, , , , , , , , , , , , fetchedAt] = vals;
      if (source !== "sref-archive") log.run(source ?? null, url ?? null, fetchedAt ?? null);
    }
    for (const c of seed.concepts ?? []) {
      concept.run(c.source, c.name, toCell(c.patterns), c.count ?? null, c.fetched_at ?? null);
    }
    db.prepare("INSERT OR REPLACE INTO gallery_meta(key,value) VALUES(?,?)").run(SEED_META_KEY, seed.version);
  });
  return { status: "imported", version: seed.version, inserted, skipped };
}

export function ensureGallerySeedFile(dbPath: string, seedFile: string | null = resolveSeedFile()): SeedImportResult {
  if (!seedFile) return { status: "no-seed", inserted: 0, skipped: 0 };
  let db: DatabaseSync | null = null;
  try {
    const seed = readSeedFile(seedFile);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    return importGallerySeed(db, seed);
  } catch (e) {
    return { status: "error", inserted: 0, skipped: 0, error: e instanceof Error ? e.message : String(e) };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}
