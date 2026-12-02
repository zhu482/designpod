import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { classifyTaxonomy, TAXONOMY_VERSION, taxonomyInputFromRow } from "./taxonomy.js";

export const TAXONOMY_COLUMNS = ["purpose", "style", "taxonomy_version"] as const;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function runSqliteTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

export function hasTaxonomyColumns(db: DatabaseSync): boolean {
  try {
    const cols = new Set((db.prepare("PRAGMA table_info(items)").all() as { name: string }[]).map((c) => c.name));
    return TAXONOMY_COLUMNS.every((c) => cols.has(c));
  } catch {
    return false;
  }
}

export function ensureTaxonomyColumns(db: DatabaseSync): boolean {
  const cols = new Set((db.prepare("PRAGMA table_info(items)").all() as { name: string }[]).map((c) => c.name));
  if (!cols.size) return false;
  if (!cols.has("purpose")) db.exec("ALTER TABLE items ADD COLUMN purpose TEXT");
  if (!cols.has("style")) db.exec("ALTER TABLE items ADD COLUMN style TEXT");
  if (!cols.has("taxonomy_version")) db.exec("ALTER TABLE items ADD COLUMN taxonomy_version INTEGER");
  db.exec("CREATE INDEX IF NOT EXISTS items_taxonomy ON items(purpose, style)");
  return true;
}

export interface RebuildResult {
  updated: number;
  total: number;
}

export function rebuildTaxonomy(db: DatabaseSync, opts: { all?: boolean; ids?: string[] } = {}): RebuildResult {
  if (!ensureTaxonomyColumns(db)) return { updated: 0, total: 0 };
  const where: string[] = [];
  const args: SQLInputValue[] = [];
  if (!opts.all) {
    where.push("(taxonomy_version IS NULL OR taxonomy_version <> ?)");
    args.push(TAXONOMY_VERSION);
  }
  if (opts.ids?.length) {
    where.push(`id IN (${opts.ids.map(() => "?").join(",")})`);
    args.push(...opts.ids);
  }
  const rows = db
    .prepare(
      `SELECT id, source, title, prompt, tags, params FROM items${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`,
    )
    .all(...args) as Array<{
    id: string;
    source: string;
    title: string | null;
    prompt: string | null;
    tags: string | null;
    params: string | null;
  }>;
  const upd = db.prepare("UPDATE items SET purpose = ?, style = ?, taxonomy_version = ? WHERE id = ?");
  runSqliteTx(db, () => {
    for (const r of rows) {
      const tags = parseJson<unknown[]>(r.tags, []);
      const tax = classifyTaxonomy(
        taxonomyInputFromRow({
          source: r.source,
          title: r.title,
          prompt: r.prompt,
          tags: Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [],
          params: parseJson<Record<string, unknown>>(r.params, {}),
        }),
      );
      upd.run(tax.purpose, tax.style, TAXONOMY_VERSION, r.id);
    }
  });
  const total = (db.prepare("SELECT count(*) AS n FROM items").get() as { n: number }).n;
  return { updated: rows.length, total };
}

export function rebuildTaxonomyFile(dbPath: string, opts: { all?: boolean } = {}): RebuildResult {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA busy_timeout = 5000");
    return rebuildTaxonomy(db, opts);
  } catch {
    return { updated: 0, total: 0 };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}
