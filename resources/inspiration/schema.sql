-- Loom prompt-gallery schema (SQLite >= 3.35 with FTS5)
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS items (
  id            TEXT PRIMARY KEY,          -- sha1(source + '|' + url)[:16]
  source        TEXT NOT NULL,             -- sref-archive | designhint | kajimelo | promptsgalleryai
  url           TEXT NOT NULL,             -- original page / tweet
  title         TEXT,
  prompt        TEXT,
  model         TEXT,                      -- e.g. 'midjourney v7', 'Nano Banana 2.1'
  params        TEXT,                      -- JSON: {"sref":[...],"ar":"3:4","version":"7",...}
  tags          TEXT,                      -- JSON array of strings
  thumbnail_url TEXT,                      -- remote link only (never mirrored)
  image_urls    TEXT,                      -- JSON array of remote links
  author        TEXT,
  description   TEXT,
  published_at  TEXT,
  extra         TEXT,                      -- JSON, source-specific leftovers
  fetched_at    TEXT NOT NULL,             -- ISO8601 UTC
  purpose       TEXT,                      -- derived 用途 (taxonomy); rebuilt offline
  style         TEXT,                      -- derived 风格 (taxonomy); rebuilt offline
  taxonomy_version INTEGER,                -- TAXONOMY_VERSION that produced purpose/style
  UNIQUE(source, url)
);
CREATE INDEX IF NOT EXISTS items_source ON items(source);
CREATE INDEX IF NOT EXISTS items_taxonomy ON items(purpose, style);
CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
  title, prompt, tags, description, content='items', content_rowid='rowid', tokenize='trigram'
);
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
CREATE TABLE IF NOT EXISTS concepts (       -- sref-archive concepts.json (category -> match patterns)
  source TEXT NOT NULL, name TEXT NOT NULL, patterns TEXT, count INTEGER, fetched_at TEXT,
  PRIMARY KEY(source,name)
);
CREATE TABLE IF NOT EXISTS crawl_log (      -- per-URL state for resume + error reporting
  source TEXT NOT NULL, url TEXT NOT NULL, status TEXT, http INTEGER, note TEXT, at TEXT,
  PRIMARY KEY(source,url)
);
CREATE TABLE IF NOT EXISTS runs (
  run_id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, started_at TEXT, finished_at TEXT,
  stored INTEGER, errors INTEGER, skipped INTEGER, notes TEXT
);
