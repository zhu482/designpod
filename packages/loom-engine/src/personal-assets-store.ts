/**
 * Local device-owned Personal Asset Library store for Loom.
 * Persists cross-project assets, deduplicated binary blobs, spaces, and project usage records
 * inside `<userData>/loom-personal-assets.sqlite` using Node's built-in `node:sqlite`.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PersonalAssetTaxonomy } from "@designpod/canvas-contracts/asset-taxonomy";
import type {
  LoomCanvasFileEntry,
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisJobStatus,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
  LoomPersonalAssetCreateInput,
  LoomPersonalAssetGraphLink,
  LoomPersonalAssetGraphLinkKind,
  LoomPersonalAssetKind,
  LoomPersonalAssetPatchInput,
  LoomPersonalAssetSettings,
  LoomPersonalAssetSource,
  LoomPersonalAssetSpace,
  LoomPersonalAssetVersion,
} from "@designpod/canvas-contracts/ipc";
import {
  hasPersonalAssetSummaryMetadata,
  inferPersonalAssetKind,
} from "@designpod/canvas-contracts/library";
import { matchesLoomBotId } from "./atomic-fs.js";
import type { LoomCanvasStore } from "./canvas-store.js";
import { pickLoomText } from "./locale-utils.js";
import { inlineLocalHtmlAssets } from "./web-design/inline-html-assets.js";
import { cleanDisplayFileName, extractFileTitleAndExcerpt } from "./workspace-file-meta.js";

export const DEFAULT_PERSONAL_ASSET_SPACE_ID = "default";
export const DEFAULT_PERSONAL_ASSET_SPACE_NAME = "默认空间";

/** Return the localized display name for the built-in default Personal Library space. */
export function getDefaultSpaceDisplayName(locale?: string | null): string {
  return pickLoomText(locale, DEFAULT_PERSONAL_ASSET_SPACE_NAME, "Default Space");
}

const VALID_KINDS = new Set<LoomPersonalAssetKind>([
  "folder",
  "text",
  "script",
  "image",
  "video",
  "audio",
  "slides",
  "webpage",
  "motion",
  "file",
]);

export interface PersonalAssetFilePayload {
  bytes: Buffer;
  filename: string;
  mime: string;
}

function normalizeName(raw: string, locale?: string | null): string {
  const trimmed = raw.trim().replace(/[\x00-\x1f/\\]/g, "_");
  if (!trimmed) {
    throw new Error(pickLoomText(locale, "资料名称不能为空", "Asset name is required"));
  }
  return trimmed.slice(0, 200);
}

function normalizeTags(tags?: readonly string[]): string[] {
  if (!tags) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = raw.trim().slice(0, 80);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

function sanitizeFileSegment(name: string): string {
  const leaf = name.split(/[/\\]/).pop() ?? "asset";
  const cleaned = leaf.replace(/[^A-Za-z0-9._\u4e00-\u9fff-]/g, "_").replace(/^\.+/, "");
  return cleaned || "asset";
}

function extForMime(mime: string): string {
  const lower = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (lower === "image/png") return ".png";
  if (lower === "image/jpeg" || lower === "image/jpg") return ".jpg";
  if (lower === "image/webp") return ".webp";
  if (lower === "image/gif") return ".gif";
  if (lower === "image/avif") return ".avif";
  if (lower === "image/svg+xml") return ".svg";
  if (lower === "video/mp4") return ".mp4";
  if (lower === "video/webm") return ".webm";
  if (lower === "audio/mpeg") return ".mp3";
  if (lower === "audio/wav") return ".wav";
  if (lower === "text/html") return ".html";
  if (lower === "text/markdown") return ".md";
  if (lower === "text/plain") return ".txt";
  if (lower === "application/pdf") return ".pdf";
  return "";
}

export { inferPersonalAssetKind };

function extractImageDimensions(
  bytes: Buffer,
  mime: string,
): { width?: number; height?: number; format?: string } {
  try {
    // PNG: 16..24 IHDR width/height big-endian
    if (
      bytes.length >= 24 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), format: "png" };
    }
    // GIF: 6..10 width/height little-endian
    if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8), format: "gif" };
    }
    // WebP VP8 / VP8L / VP8X
    if (
      bytes.length >= 30 &&
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
    ) {
      const chunk = bytes.toString("ascii", 12, 16);
      if (chunk === "VP8X") {
        const w = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
        const h = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
        return { width: w, height: h, format: "webp" };
      }
      if (chunk === "VP8 " && bytes.length >= 30) {
        return {
          width: bytes.readUInt16LE(26) & 0x3fff,
          height: bytes.readUInt16LE(28) & 0x3fff,
          format: "webp",
        };
      }
      if (chunk === "VP8L" && bytes.length >= 25) {
        const bits = bytes.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: "webp" };
      }
    }
    // JPEG SOF0/SOF2
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 8 < bytes.length) {
        if (bytes[offset] !== 0xff) break;
        const marker = bytes[offset + 1]!;
        if (marker === 0xd9 || marker === 0xda) break;
        const length = bytes.readUInt16BE(offset + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          return {
            height: bytes.readUInt16BE(offset + 5),
            width: bytes.readUInt16BE(offset + 7),
            format: "jpeg",
          };
        }
        if (length < 2) break;
        offset += 2 + length;
      }
    }
  } catch {
    // ignore malformed image header
  }
  const format = mime.split("/")[1]?.split(";")[0];
  return format ? { format } : {};
}

export class LoomPersonalAssetStore {
  readonly #db: DatabaseSync;
  readonly #listeners = new Set<() => void>();

  constructor(userDataDir: string) {
    const dbPath = join(userDataDir, "loom-personal-assets.sqlite");
    mkdirSync(dirname(dbPath), { recursive: true });
    this.#db = new DatabaseSync(dbPath);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS personal_assets (
        id TEXT PRIMARY KEY,
        body TEXT NOT NULL,
        deleted_at INTEGER,
        created_at INTEGER,
        updated_at INTEGER,
        latest_hash TEXT,
        attachment_id TEXT,
        project_id TEXT,
        node_id TEXT,
        source_filename TEXT,
        has_meta INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS personal_asset_spaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_asset_blobs (
        hash TEXT PRIMARY KEY,
        bytes BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_asset_uses (
        asset_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        version_id TEXT NOT NULL,
        used_at INTEGER NOT NULL,
        PRIMARY KEY(asset_id, project_id, filename, version_id)
      );
      CREATE TABLE IF NOT EXISTS personal_asset_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_asset_analysis_jobs (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        overwrite INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pa_analysis_jobs_asset_kind
        ON personal_asset_analysis_jobs(asset_id, kind, created_at);
      CREATE INDEX IF NOT EXISTS idx_pa_analysis_jobs_status
        ON personal_asset_analysis_jobs(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_pa_analysis_jobs_created
        ON personal_asset_analysis_jobs(created_at DESC);
      CREATE TABLE IF NOT EXISTS personal_asset_links (
        id TEXT PRIMARY KEY,
        source_asset_id TEXT NOT NULL,
        target_asset_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        strength REAL NOT NULL DEFAULT 0.95,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pa_links_source
        ON personal_asset_links(source_asset_id);
      CREATE INDEX IF NOT EXISTS idx_pa_links_target
        ON personal_asset_links(target_asset_id);
    `);
    this.#ensureAssetIndexColumns();
    this.#ensureAnalysisJobColumns();
    this.#ensureDefaultSpace();
  }

  #assetIndexParams(asset: LoomPersonalAsset): {
    body: string;
    deletedAt: number | null;
    createdAt: number;
    updatedAt: number;
    latestHash: string | null;
    attachmentId: string | null;
    projectId: string | null;
    nodeId: string | null;
    sourceFilename: string | null;
    hasMeta: number;
  } {
    const latestHash = asset.versions.at(-1)?.hash?.trim() || null;
    const attachmentId = asset.source?.attachmentId?.trim() || null;
    const projectId = asset.source?.projectId?.trim() || null;
    const nodeId = asset.source?.nodeId?.trim() || null;
    const sourceFilename = asset.source?.filename?.trim() || null;
    const hasMeta = hasPersonalAssetSummaryMetadata(asset) ? 1 : 0;
    return {
      body: JSON.stringify(asset),
      deletedAt: asset.deletedAt ?? null,
      createdAt: asset.createdAt || 0,
      updatedAt: asset.updatedAt || asset.createdAt || 0,
      latestHash,
      attachmentId,
      projectId,
      nodeId,
      sourceFilename,
      hasMeta,
    };
  }

  #writeAssetRow(asset: LoomPersonalAsset, mode: "insert" | "update"): void {
    const p = this.#assetIndexParams(asset);
    if (mode === "insert") {
      this.#db
        .prepare(
          `INSERT INTO personal_assets (
            id, body, deleted_at, created_at, updated_at,
            latest_hash, attachment_id, project_id, node_id, source_filename, has_meta
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          asset.id,
          p.body,
          p.deletedAt,
          p.createdAt,
          p.updatedAt,
          p.latestHash,
          p.attachmentId,
          p.projectId,
          p.nodeId,
          p.sourceFilename,
          p.hasMeta,
        );
      return;
    }
    this.#db
      .prepare(
        `UPDATE personal_assets
         SET body = ?, deleted_at = ?, created_at = ?, updated_at = ?,
             latest_hash = ?, attachment_id = ?, project_id = ?, node_id = ?,
             source_filename = ?, has_meta = ?
         WHERE id = ?`,
      )
      .run(
        p.body,
        p.deletedAt,
        p.createdAt,
        p.updatedAt,
        p.latestHash,
        p.attachmentId,
        p.projectId,
        p.nodeId,
        p.sourceFilename,
        p.hasMeta,
        asset.id,
      );
  }

  #ensureAssetIndexColumns(): void {
    const cols = new Set(
      (this.#db.prepare("PRAGMA table_info(personal_assets)").all() as Array<{ name: string }>).map(
        (c) => c.name,
      ),
    );
    const additions: Array<[string, string]> = [
      ["deleted_at", "INTEGER"],
      ["created_at", "INTEGER"],
      ["updated_at", "INTEGER"],
      ["latest_hash", "TEXT"],
      ["attachment_id", "TEXT"],
      ["project_id", "TEXT"],
      ["node_id", "TEXT"],
      ["source_filename", "TEXT"],
      ["has_meta", "INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [col, def] of additions) {
      if (!cols.has(col)) {
        this.#db.exec(`ALTER TABLE personal_assets ADD COLUMN ${col} ${def}`);
      }
    }
    this.#db.exec(`
      CREATE INDEX IF NOT EXISTS idx_pa_live_updated
        ON personal_assets(deleted_at, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_pa_hash_meta
        ON personal_assets(latest_hash, deleted_at, has_meta);
      CREATE INDEX IF NOT EXISTS idx_pa_attachment
        ON personal_assets(attachment_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_pa_source_node
        ON personal_assets(node_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_pa_source_file
        ON personal_assets(source_filename, deleted_at);
    `);

    const unindexed = this.#db
      .prepare("SELECT id, body FROM personal_assets WHERE updated_at IS NULL")
      .all() as Array<{ id: string; body: string }>;
    if (unindexed.length > 0) {
      for (const row of unindexed) {
        try {
          const parsed = JSON.parse(row.body) as LoomPersonalAsset;
          this.#writeAssetRow(parsed, "update");
        } catch {
          // Skip corrupted legacy row.
        }
      }
    }
  }

  #ensureAnalysisJobColumns(): void {
    const cols = this.#db
      .prepare("PRAGMA table_info(personal_asset_analysis_jobs)")
      .all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "overwrite")) {
      this.#db.exec(
        "ALTER TABLE personal_asset_analysis_jobs ADD COLUMN overwrite INTEGER NOT NULL DEFAULT 0",
      );
    }
  }

  #ensureDefaultSpace(): void {
    const existing = this.#db
      .prepare("SELECT id, name FROM personal_asset_spaces WHERE id = ?")
      .get(DEFAULT_PERSONAL_ASSET_SPACE_ID) as { id: string; name: string } | undefined;
    if (!existing) {
      this.#db
        .prepare("INSERT INTO personal_asset_spaces (id, name, created_at) VALUES (?, ?, ?)")
        .run(DEFAULT_PERSONAL_ASSET_SPACE_ID, DEFAULT_PERSONAL_ASSET_SPACE_NAME, Date.now());
    } else if (existing.name === "个人空间") {
      this.#db
        .prepare("UPDATE personal_asset_spaces SET name = ? WHERE id = ?")
        .run(DEFAULT_PERSONAL_ASSET_SPACE_NAME, DEFAULT_PERSONAL_ASSET_SPACE_ID);
    }
  }

  onChanged(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #emitChanged(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch {
        // ignore listener failure
      }
    }
  }

  close(): void {
    try {
      this.#db.close();
    } catch {
      // ignore close errors
    }
  }

  listSpaces(locale?: string | null): LoomPersonalAssetSpace[] {
    this.#ensureDefaultSpace();
    const rows = this.#db
      .prepare("SELECT id, name, created_at FROM personal_asset_spaces ORDER BY created_at ASC")
      .all() as Array<{ id: string; name: string; created_at: number }>;
    return rows.map((row) => ({
      id: row.id,
      name:
        row.id === DEFAULT_PERSONAL_ASSET_SPACE_ID &&
        (row.name === DEFAULT_PERSONAL_ASSET_SPACE_NAME || row.name === "个人空间")
          ? getDefaultSpaceDisplayName(locale)
          : row.name,
      createdAt: row.created_at,
    }));
  }

  saveSpace(
    input: { id?: string | undefined; name: string },
    locale?: string | null,
  ): LoomPersonalAssetSpace[] {
    const name = normalizeName(input.name, locale);
    const id = input.id?.trim() || `space_${randomUUID().slice(0, 8)}`;
    const existing = this.#db
      .prepare("SELECT created_at FROM personal_asset_spaces WHERE id = ?")
      .get(id) as { created_at: number } | undefined;
    if (existing) {
      this.#db.prepare("UPDATE personal_asset_spaces SET name = ? WHERE id = ?").run(name, id);
    } else {
      this.#db
        .prepare("INSERT INTO personal_asset_spaces (id, name, created_at) VALUES (?, ?, ?)")
        .run(id, name, Date.now());
    }
    this.#emitChanged();
    return this.listSpaces(locale);
  }

  deleteSpace(id: string, locale?: string | null): LoomPersonalAssetSpace[] {
    if (id === DEFAULT_PERSONAL_ASSET_SPACE_ID) {
      throw new Error(
        pickLoomText(locale, "默认空间不能删除", "The default space cannot be deleted"),
      );
    }
    // Reassign assets in deleted space back to default space so nothing is lost
    const all = this.list();
    for (const asset of all) {
      if (asset.spaceId === id) {
        const updated: LoomPersonalAsset = {
          ...asset,
          spaceId: DEFAULT_PERSONAL_ASSET_SPACE_ID,
          updatedAt: Date.now(),
          revision: asset.revision + 1,
        };
        this.#writeAssetRow(updated, "update");
      }
    }
    this.#db.prepare("DELETE FROM personal_asset_spaces WHERE id = ?").run(id);
    this.#emitChanged();
    return this.listSpaces(locale);
  }

  listTags(preloaded?: readonly LoomPersonalAsset[]): string[] {
    const set = new Set<string>();
    for (const asset of preloaded ?? this.list()) {
      for (const tag of asset.tags) set.add(tag);
      for (const tag of asset.aiTags ?? []) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  list(): LoomPersonalAsset[] {
    const rows = this.#db
      .prepare("SELECT body FROM personal_assets WHERE deleted_at IS NULL ORDER BY updated_at DESC")
      .all() as Array<{
      body: string;
    }>;
    const assets: LoomPersonalAsset[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.body) as LoomPersonalAsset;
        if (!parsed.deletedAt) assets.push(parsed);
      } catch {
        // skip corrupted row
      }
    }
    return assets;
  }

  read(id: string, locale?: string | null): LoomPersonalAsset {
    const row = this.#db.prepare("SELECT body FROM personal_assets WHERE id = ?").get(id) as
      | { body: string }
      | undefined;
    if (!row) {
      throw new Error(pickLoomText(locale, "资料不存在", "Asset not found"));
    }
    return JSON.parse(row.body) as LoomPersonalAsset;
  }

  findByAttachmentId(attachmentId: string): LoomPersonalAsset | null {
    const clean = attachmentId.trim();
    if (!clean) return null;
    const row = this.#db
      .prepare(
        "SELECT body FROM personal_assets WHERE attachment_id = ? AND deleted_at IS NULL LIMIT 1",
      )
      .get(clean) as { body: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.body) as LoomPersonalAsset;
      return parsed.deletedAt ? null : parsed;
    } catch {
      return null;
    }
  }

  findByCanvasSource(
    projectId: string,
    opts: { nodeId?: string | undefined; filename?: string | undefined },
  ): LoomPersonalAsset | null {
    const cleanProjectId = projectId.trim();
    if (!cleanProjectId) return null;
    const cleanNodeId = opts.nodeId?.trim();
    const cleanFilename = opts.filename?.trim();
    if (cleanNodeId) {
      const rows = this.#db
        .prepare("SELECT body FROM personal_assets WHERE node_id = ? AND deleted_at IS NULL")
        .all(cleanNodeId) as Array<{ body: string }>;
      for (const row of rows) {
        try {
          const asset = JSON.parse(row.body) as LoomPersonalAsset;
          if (
            !asset.deletedAt &&
            matchesLoomBotId(asset.source.projectId, cleanProjectId) &&
            asset.source.nodeId === cleanNodeId
          ) {
            return asset;
          }
        } catch {
          // skip corrupted row
        }
      }
    }
    if (cleanFilename) {
      const rows = this.#db
        .prepare(
          "SELECT body FROM personal_assets WHERE source_filename = ? AND deleted_at IS NULL",
        )
        .all(cleanFilename) as Array<{ body: string }>;
      for (const row of rows) {
        try {
          const asset = JSON.parse(row.body) as LoomPersonalAsset;
          if (
            !asset.deletedAt &&
            matchesLoomBotId(asset.source.projectId, cleanProjectId) &&
            asset.source.filename === cleanFilename
          ) {
            return asset;
          }
        } catch {
          // skip corrupted row
        }
      }
    }
    return null;
  }

  upsertFromCanvas(
    input: LoomPersonalAssetCreateInput,
    locale?: string | null,
  ): {
    asset: LoomPersonalAsset;
    contentChanged: boolean;
  } {
    const projectId = input.source?.projectId?.trim();
    const nodeId = input.source?.nodeId?.trim();
    const filenameHint = input.source?.filename?.trim();
    const existing = projectId
      ? this.findByCanvasSource(projectId, { nodeId, filename: filenameHint })
      : null;
    if (!existing) {
      return { asset: this.create(input, undefined, locale), contentChanged: true };
    }

    let bytes: Buffer | undefined;
    let mime = input.mime || "application/octet-stream";
    const filename =
      input.filename || filenameHint || existing.versions.at(-1)?.filename || "asset";
    if (input.base64) {
      bytes = Buffer.from(input.base64, "base64");
    } else if (typeof input.content === "string") {
      bytes = Buffer.from(input.content, "utf8");
      if (!input.mime) mime = input.kind === "script" ? "application/json" : "text/markdown";
    }

    if (!bytes) {
      return { asset: existing, contentChanged: false };
    }

    const incomingHash = createHash("sha256").update(bytes).digest("hex");
    const latestHash = existing.versions.at(-1)?.hash;
    if (latestHash === incomingHash) {
      if (nodeId && !existing.source.nodeId) {
        const patched: LoomPersonalAsset = {
          ...existing,
          source: { ...existing.source, nodeId },
          updatedAt: Date.now(),
          revision: existing.revision + 1,
        };
        this.#writeAssetRow(patched, "update");
        this.#emitChanged();
        return { asset: patched, contentChanged: false };
      }
      return { asset: existing, contentChanged: false };
    }

    const updated = this.replaceVersion(
      existing.id,
      {
        filename,
        mimeType: mime,
        bytes,
      },
      locale,
    );
    return { asset: updated, contentChanged: true };
  }

  create(
    input: LoomPersonalAssetCreateInput,
    file?: PersonalAssetFilePayload,
    locale?: string | null,
  ): LoomPersonalAsset {
    const kind = VALID_KINDS.has(input.kind) ? input.kind : "file";
    const name = normalizeName(input.name, locale);
    const now = Date.now();
    const id = `pa_${randomUUID().slice(0, 12)}`;
    const spaceId = input.spaceId?.trim() || DEFAULT_PERSONAL_ASSET_SPACE_ID;

    let effectiveFile = file;
    if (!effectiveFile && input.base64) {
      const bytes = Buffer.from(input.base64, "base64");
      const mime = input.mime || "application/octet-stream";
      const ext = extname(input.filename || name) || extForMime(mime);
      const filename = input.filename || `${sanitizeFileSegment(name)}${ext}`;
      effectiveFile = { bytes, filename, mime };
    } else if (!effectiveFile && typeof input.content === "string") {
      const bytes = Buffer.from(input.content, "utf8");
      const ext = extname(name) ? "" : ".md";
      effectiveFile = {
        bytes,
        filename: `${sanitizeFileSegment(name)}${ext}`,
        mime:
          kind === "webpage" || kind === "slides"
            ? "text/html; charset=utf-8"
            : "text/markdown; charset=utf-8",
      };
    }

    const versions: LoomPersonalAssetVersion[] = [];
    if (effectiveFile) {
      const hash = createHash("sha256").update(effectiveFile.bytes).digest("hex");
      this.#db
        .prepare("INSERT OR IGNORE INTO personal_asset_blobs (hash, bytes) VALUES (?, ?)")
        .run(hash, effectiveFile.bytes);
      const dims =
        kind === "image"
          ? extractImageDimensions(effectiveFile.bytes, effectiveFile.mime)
          : undefined;
      versions.push({
        id: `v_${randomUUID().slice(0, 8)}`,
        hash,
        filename: sanitizeFileSegment(effectiveFile.filename),
        mime: effectiveFile.mime,
        size: effectiveFile.bytes.byteLength,
        createdAt: now,
        ...(dims && (dims.width || dims.height || dims.format)
          ? { imageMetadata: { ...dims, colors: [], status: "ready" as const } }
          : {}),
      });
    }

    const rating =
      typeof input.rating === "number" &&
      Number.isInteger(input.rating) &&
      input.rating >= 0 &&
      input.rating <= 5
        ? input.rating
        : undefined;

    const asset: LoomPersonalAsset = {
      id,
      owner: "local-personal",
      kind,
      name,
      parentId: input.parentId ?? null,
      spaceId,
      description: (input.description ?? "").slice(0, 4000),
      ...(input.style ? { style: input.style.slice(0, 4000) } : {}),
      ...(input.usage ? { usage: input.usage.slice(0, 4000) } : {}),
      tags: normalizeTags(input.tags),
      ...(input.taxonomy ? { taxonomy: input.taxonomy } : {}),
      favorite: false,
      ...(rating !== undefined ? { rating } : {}),
      source: input.source ? { ...input.source } : {},
      versions,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
    };

    this.#writeAssetRow(asset, "insert");
    this.#emitChanged();
    return asset;
  }

  patch(id: string, patch: LoomPersonalAssetPatchInput, locale?: string | null): LoomPersonalAsset {
    const current = this.read(id, locale);
    if (patch.revision !== undefined && patch.revision !== current.revision) {
      throw new Error(
        pickLoomText(
          locale,
          "该资料已被其他地方修改，请刷新后再保存",
          "This asset was modified elsewhere. Please refresh and save again.",
        ),
      );
    }
    let nextSource = current.source;
    if (patch.agentId !== undefined) {
      const cleanAgentId = typeof patch.agentId === "string" ? patch.agentId.trim() : "";
      if (cleanAgentId) {
        nextSource = { ...current.source, projectId: cleanAgentId };
      } else {
        const { projectId: _removed, ...restSource } = current.source;
        nextSource = restSource;
      }
    }
    const updated: LoomPersonalAsset = {
      ...current,
      ...(patch.name !== undefined ? { name: normalizeName(patch.name, locale) } : {}),
      ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
      ...(patch.spaceId !== undefined
        ? { spaceId: patch.spaceId || DEFAULT_PERSONAL_ASSET_SPACE_ID }
        : {}),
      ...(patch.description !== undefined ? { description: patch.description.slice(0, 4000) } : {}),
      ...(patch.style !== undefined ? { style: patch.style.slice(0, 4000) } : {}),
      ...(patch.usage !== undefined ? { usage: patch.usage.slice(0, 4000) } : {}),
      ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
      ...(patch.aiTags !== undefined ? { aiTags: normalizeTags(patch.aiTags) } : {}),
      ...(patch.ocrText !== undefined ? { ocrText: patch.ocrText.slice(0, 8000) } : {}),
      ...(patch.favorite !== undefined ? { favorite: Boolean(patch.favorite) } : {}),
      ...(patch.rating !== undefined
        ? { rating: Math.max(0, Math.min(5, Math.round(patch.rating))) }
        : {}),
      ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
      ...(patch.agentId !== undefined ? { source: nextSource } : {}),
      updatedAt: Date.now(),
      revision: current.revision + 1,
    };
    this.#writeAssetRow(updated, "update");
    this.#emitChanged();
    return updated;
  }

  getSettings(): LoomPersonalAssetSettings {
    const row = this.#db
      .prepare("SELECT value_json FROM personal_asset_settings WHERE key = ?")
      .get("preferences") as { value_json: string } | undefined;
    if (!row) {
      return { autoAnalyzeOnSave: true };
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<LoomPersonalAssetSettings>;
      return {
        autoAnalyzeOnSave: parsed.autoAnalyzeOnSave !== false,
      };
    } catch {
      return { autoAnalyzeOnSave: true };
    }
  }

  updateSettings(patch: Partial<LoomPersonalAssetSettings>): LoomPersonalAssetSettings {
    const current = this.getSettings();
    const next: LoomPersonalAssetSettings = {
      autoAnalyzeOnSave: patch.autoAnalyzeOnSave ?? current.autoAnalyzeOnSave,
    };
    this.#db
      .prepare(
        "INSERT OR REPLACE INTO personal_asset_settings (key, value_json, updated_at) VALUES (?, ?, ?)",
      )
      .run("preferences", JSON.stringify(next), Date.now());
    this.#emitChanged();
    return next;
  }

  replaceVersion(
    id: string,
    input: { filename?: string | undefined; mimeType: string; bytes: Uint8Array | Buffer },
    locale?: string | null,
  ): LoomPersonalAsset {
    const current = this.read(id, locale);
    const bytes = Buffer.isBuffer(input.bytes) ? input.bytes : Buffer.from(input.bytes);
    const mime =
      input.mimeType.trim() || current.versions.at(-1)?.mime || "application/octet-stream";
    const fallbackName =
      current.versions.at(-1)?.filename ||
      `${sanitizeFileSegment(current.name)}${extForMime(mime)}`;
    const filename = sanitizeFileSegment(input.filename?.trim() || fallbackName);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const now = Date.now();
    this.#db
      .prepare("INSERT OR IGNORE INTO personal_asset_blobs (hash, bytes) VALUES (?, ?)")
      .run(hash, bytes);
    const inferredKind = inferPersonalAssetKind(filename, mime);
    const nextKind = current.kind === "file" ? inferredKind : current.kind;
    const dims = nextKind === "image" ? extractImageDimensions(bytes, mime) : undefined;
    const version: LoomPersonalAssetVersion = {
      id: `v_${randomUUID().slice(0, 8)}`,
      hash,
      filename,
      mime,
      size: bytes.byteLength,
      createdAt: now,
      ...(dims && (dims.width || dims.height || dims.format)
        ? { imageMetadata: { ...dims, colors: [], status: "ready" as const } }
        : {}),
    };
    const updated: LoomPersonalAsset = {
      ...current,
      kind: nextKind,
      versions: [...current.versions, version],
      updatedAt: now,
      revision: current.revision + 1,
    };
    this.#writeAssetRow(updated, "update");
    this.#purgeOrphanBlobs();
    this.#emitChanged();
    return updated;
  }

  async saveFromFilePath(
    input: {
      filePath: string;
      filename?: string | undefined;
      mimeType?: string | undefined;
      name?: string | undefined;
      spaceId?: string | undefined;
      tags?: readonly string[] | undefined;
      source?: LoomPersonalAssetSource | undefined;
    },
    locale?: string | null,
  ): Promise<LoomPersonalAsset> {
    const bytes = await readFile(input.filePath);
    const baseName =
      input.filename?.trim() ||
      input.filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ||
      "asset";
    const mime = input.mimeType?.trim() || "application/octet-stream";
    let kind = inferPersonalAssetKind(baseName, mime);
    const head =
      kind === "webpage" ||
      kind === "slides" ||
      kind === "text" ||
      /\.(?:html?|md|markdown|txt|(?:reasoning|sketch|storyboard)\.json)$/i.test(baseName)
        ? bytes.subarray(0, 8192).toString("utf8")
        : "";
    if (kind === "webpage" && /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(head)) {
      kind = "slides";
    }
    const extracted = head ? extractFileTitleAndExcerpt(baseName, head, mime) : {};
    const displayName =
      input.name?.trim() ||
      extracted.title?.trim() ||
      cleanDisplayFileName(baseName, {
        isPresentation: kind === "slides" || extracted.isPresentation,
      }) ||
      baseName;
    return this.create(
      {
        name: displayName,
        kind,
        spaceId: input.spaceId ?? DEFAULT_PERSONAL_ASSET_SPACE_ID,
        ...(input.tags ? { tags: input.tags } : {}),
        source: input.source ?? { filename: baseName },
      },
      { bytes, filename: baseName, mime },
      locale,
    );
  }

  /** Finds an already-analyzed asset with identical content hash for zero-token metadata reuse. */
  findAnalyzedByHash(hash: string, excludeAssetId?: string): LoomPersonalAsset | null {
    const cleanHash = hash.trim();
    if (!cleanHash) return null;
    const row = (
      excludeAssetId
        ? this.#db
            .prepare(
              `SELECT body FROM personal_assets
               WHERE latest_hash = ? AND deleted_at IS NULL AND has_meta = 1 AND id != ?
               ORDER BY updated_at DESC LIMIT 1`,
            )
            .get(cleanHash, excludeAssetId)
        : this.#db
            .prepare(
              `SELECT body FROM personal_assets
               WHERE latest_hash = ? AND deleted_at IS NULL AND has_meta = 1
               ORDER BY updated_at DESC LIMIT 1`,
            )
            .get(cleanHash)
    ) as { body: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.body) as LoomPersonalAsset;
      return parsed.deletedAt ? null : parsed;
    } catch {
      return null;
    }
  }

  /** Persists locally extracted dominant palette colors onto the active image version (0 token). */
  updateImageColors(
    assetId: string,
    versionId: string,
    colors: ReadonlyArray<{ readonly hex: string; readonly weight: number }>,
  ): LoomPersonalAsset | null {
    if (colors.length === 0) return null;
    let current: LoomPersonalAsset;
    try {
      current = this.read(assetId);
    } catch {
      return null;
    }
    if (current.deletedAt) return null;
    const idx = current.versions.findIndex((v) => v.id === versionId);
    if (idx < 0) return null;
    const nextVersions = current.versions.map((ver, i) =>
      i === idx
        ? {
            ...ver,
            imageMetadata: {
              ...(ver.imageMetadata ?? { status: "ready" as const }),
              colors: colors.slice(0, 6).map((c) => ({ hex: c.hex, weight: c.weight })),
              status: "ready" as const,
            },
          }
        : ver,
    );
    const updated: LoomPersonalAsset = {
      ...current,
      versions: nextVersions,
      updatedAt: Date.now(),
      revision: current.revision + 1,
    };
    this.#writeAssetRow(updated, "update");
    this.#emitChanged();
    return updated;
  }

  applyAnalysisMetadata(
    assetId: string,
    versionId: string,
    result: {
      description?: string | undefined;
      style?: string | undefined;
      usage?: string | undefined;
      aiTags?: readonly string[] | undefined;
      ocrText?: string | undefined;
      taxonomy?: PersonalAssetTaxonomy | undefined;
    },
    options?: { readonly overwriteExisting?: boolean | undefined },
  ): LoomPersonalAsset | null {
    let current: LoomPersonalAsset;
    try {
      current = this.read(assetId);
    } catch {
      return null;
    }
    if (current.deletedAt) return null;
    const activeVersionId = current.versions.at(-1)?.id ?? "no-version";
    if (activeVersionId !== versionId) return null;

    const overwrite = options?.overwriteExisting === true;
    const existingTagSet = new Set(current.tags.map((item) => item.toLowerCase()));
    const incomingAiTags = normalizeTags(
      overwrite
        ? [...(result.aiTags ?? [])]
        : [...(current.aiTags ?? []), ...(result.aiTags ?? [])],
    ).filter((tag) => !existingTagSet.has(tag.toLowerCase()));

    const nextDescription =
      result.description?.trim() && (overwrite || !current.description.trim())
        ? result.description.trim().slice(0, 4000)
        : current.description;
    const nextStyle =
      result.style?.trim() && (overwrite || !current.style?.trim())
        ? result.style.trim().slice(0, 4000)
        : current.style;
    const nextUsage =
      result.usage?.trim() && (overwrite || !current.usage?.trim())
        ? result.usage.trim().slice(0, 4000)
        : current.usage;
    const nextOcrText =
      result.ocrText?.trim() && (overwrite || !current.ocrText?.trim())
        ? result.ocrText.trim().slice(0, 8000)
        : current.ocrText;
    const nextTaxonomy = result.taxonomy ?? current.taxonomy;

    const updated: LoomPersonalAsset = {
      ...current,
      description: nextDescription,
      ...(nextStyle !== undefined ? { style: nextStyle } : {}),
      ...(nextUsage !== undefined ? { usage: nextUsage } : {}),
      ...(incomingAiTags.length > 0 ? { aiTags: incomingAiTags } : {}),
      ...(nextOcrText !== undefined ? { ocrText: nextOcrText } : {}),
      ...(nextTaxonomy !== undefined ? { taxonomy: nextTaxonomy } : {}),
      updatedAt: Date.now(),
      revision: current.revision + 1,
    };
    this.#writeAssetRow(updated, "update");
    this.#emitChanged();
    return updated;
  }

  applyAnalysisPrompt(
    assetId: string,
    versionId: string,
    promptText: string,
  ): LoomPersonalAsset | null {
    const clean = promptText.trim().slice(0, 12000);
    if (!clean) return null;
    let current: LoomPersonalAsset;
    try {
      current = this.read(assetId);
    } catch {
      return null;
    }
    if (current.deletedAt) return null;
    const activeVersionId = current.versions.at(-1)?.id ?? "no-version";
    if (activeVersionId !== versionId) return null;

    const now = Date.now();
    const updated: LoomPersonalAsset = {
      ...current,
      prompt: {
        text: clean,
        versionId,
        generatedAt: now,
      },
      updatedAt: now,
      revision: current.revision + 1,
    };
    this.#writeAssetRow(updated, "update");
    this.#emitChanged();
    return updated;
  }

  enqueueAnalysisJob(
    assetId: string,
    versionId: string,
    kind: LoomPersonalAssetAnalysisKind,
    options?: { readonly overwriteExisting?: boolean | undefined },
  ): { id: string; status: LoomPersonalAssetAnalysisJobStatus } {
    const overwriteFlag = options?.overwriteExisting ? 1 : 0;
    const active = this.#db
      .prepare(
        "SELECT id, status, overwrite FROM personal_asset_analysis_jobs WHERE asset_id = ? AND version_id = ? AND kind = ? AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1",
      )
      .get(assetId, versionId, kind) as
      | { id: string; status: LoomPersonalAssetAnalysisJobStatus; overwrite?: number }
      | undefined;
    if (active) {
      if (overwriteFlag === 1 && active.overwrite !== 1) {
        this.#db
          .prepare(
            "UPDATE personal_asset_analysis_jobs SET overwrite = 1, updated_at = ? WHERE id = ?",
          )
          .run(Date.now(), active.id);
      }
      return { id: active.id, status: active.status };
    }
    const id = `job_${randomUUID().slice(0, 12)}`;
    const now = Date.now();
    this.#db
      .prepare(
        "INSERT INTO personal_asset_analysis_jobs (id, asset_id, version_id, kind, status, attempts, error, overwrite, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', 0, NULL, ?, ?, ?)",
      )
      .run(id, assetId, versionId, kind, overwriteFlag, now, now);
    this.#emitChanged();
    return { id, status: "queued" };
  }

  requeueStaleRunningJobs(): number {
    const res = this.#db
      .prepare(
        "UPDATE personal_asset_analysis_jobs SET status = 'queued', updated_at = ? WHERE status = 'running'",
      )
      .run(Date.now());
    return Number(res.changes);
  }

  countQueuedAnalysisJobs(kind?: LoomPersonalAssetAnalysisKind): number {
    const row = kind
      ? (this.#db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM personal_asset_analysis_jobs WHERE status = 'queued' AND kind = ?",
          )
          .get(kind) as { cnt: number } | undefined)
      : (this.#db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM personal_asset_analysis_jobs WHERE status = 'queued'",
          )
          .get() as { cnt: number } | undefined);
    return Number(row?.cnt) || 0;
  }

  hasUnfinishedAnalysisJobs(): boolean {
    const row = this.#db
      .prepare(
        "SELECT 1 AS hit FROM personal_asset_analysis_jobs WHERE status IN ('queued', 'running') LIMIT 1",
      )
      .get() as { hit: number } | undefined;
    return Boolean(row?.hit);
  }

  claimNextAnalysisJob(): {
    id: string;
    assetId: string;
    versionId: string;
    kind: LoomPersonalAssetAnalysisKind;
    overwriteExisting: boolean;
  } | null {
    const claimed = this.claimAnalysisJobs(1);
    return claimed[0] ?? null;
  }

  /** Claims up to `limit` queued jobs of the same kind (preserving FIFO order) for 2x2 micro-batching. */
  claimAnalysisJobs(limit: number): Array<{
    id: string;
    assetId: string;
    versionId: string;
    kind: LoomPersonalAssetAnalysisKind;
    overwriteExisting: boolean;
  }> {
    const maxCount = Math.max(1, Math.min(8, Math.trunc(limit)));
    const first = this.#db
      .prepare(
        "SELECT id, asset_id, version_id, kind, overwrite FROM personal_asset_analysis_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1",
      )
      .get() as
      | {
          id: string;
          asset_id: string;
          version_id: string;
          kind: LoomPersonalAssetAnalysisKind;
          overwrite: number;
        }
      | undefined;
    if (!first) return [];

    const rows =
      first.kind === "metadata" && maxCount > 1
        ? (this.#db
            .prepare(
              "SELECT id, asset_id, version_id, kind, overwrite FROM personal_asset_analysis_jobs WHERE status = 'queued' AND kind = 'metadata' ORDER BY created_at ASC LIMIT ?",
            )
            .all(maxCount) as Array<{
            id: string;
            asset_id: string;
            version_id: string;
            kind: LoomPersonalAssetAnalysisKind;
            overwrite: number;
          }>)
        : [first];

    const now = Date.now();
    const stmt = this.#db.prepare(
      "UPDATE personal_asset_analysis_jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?",
    );
    for (const row of rows) {
      stmt.run(now, row.id);
    }
    this.#emitChanged();
    return rows.map((row) => ({
      id: row.id,
      assetId: row.asset_id,
      versionId: row.version_id,
      kind: row.kind,
      overwriteExisting: row.overwrite === 1,
    }));
  }

  completeAnalysisJob(jobId: string): void {
    this.#db
      .prepare(
        "UPDATE personal_asset_analysis_jobs SET status = 'ready', error = NULL, updated_at = ? WHERE id = ?",
      )
      .run(Date.now(), jobId);
    this.#emitChanged();
  }

  failAnalysisJob(jobId: string, error: string): void {
    this.#db
      .prepare(
        "UPDATE personal_asset_analysis_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?",
      )
      .run(error.slice(0, 600), Date.now(), jobId);
    this.#emitChanged();
  }

  getAnalysisState(assetId: string): LoomPersonalAssetAnalysisState {
    const rows = this.#db
      .prepare(
        "SELECT kind, status, error, updated_at FROM personal_asset_analysis_jobs WHERE asset_id = ? ORDER BY created_at DESC LIMIT 12",
      )
      .all(assetId) as Array<{
      kind: LoomPersonalAssetAnalysisKind;
      status: LoomPersonalAssetAnalysisJobStatus;
      error: string | null;
      updated_at: number;
    }>;
    let metadataStatus: LoomPersonalAssetAnalysisJobStatus = "idle";
    let metadataError: string | undefined;
    let promptStatus: LoomPersonalAssetAnalysisJobStatus = "idle";
    let promptError: string | undefined;
    let updatedAt = 0;

    for (const row of rows) {
      updatedAt = Math.max(updatedAt, row.updated_at);
      if (row.kind === "metadata" && metadataStatus === "idle") {
        metadataStatus = row.status;
        if (row.error) metadataError = row.error;
      }
      if (row.kind === "prompt" && promptStatus === "idle") {
        promptStatus = row.status;
        if (row.error) promptError = row.error;
      }
    }

    return {
      assetId,
      metadataStatus,
      ...(metadataError ? { metadataError } : {}),
      promptStatus,
      ...(promptError ? { promptError } : {}),
      ...(updatedAt > 0 ? { updatedAt } : {}),
    };
  }

  listAnalysisStates(): Record<string, LoomPersonalAssetAnalysisState> {
    const rows = this.#db
      .prepare(
        `SELECT asset_id, kind, status, error, updated_at FROM (
           SELECT asset_id, kind, status, error, updated_at,
                  ROW_NUMBER() OVER (PARTITION BY asset_id, kind ORDER BY created_at DESC) AS rn
           FROM personal_asset_analysis_jobs
         ) WHERE rn = 1`,
      )
      .all() as Array<{
      asset_id: string;
      kind: LoomPersonalAssetAnalysisKind;
      status: LoomPersonalAssetAnalysisJobStatus;
      error: string | null;
      updated_at: number;
    }>;
    const out: Record<
      string,
      {
        assetId: string;
        metadataStatus: LoomPersonalAssetAnalysisJobStatus;
        metadataError?: string;
        promptStatus: LoomPersonalAssetAnalysisJobStatus;
        promptError?: string;
        updatedAt?: number;
      }
    > = {};
    for (const row of rows) {
      let state = out[row.asset_id];
      if (!state) {
        state = {
          assetId: row.asset_id,
          metadataStatus: "idle",
          promptStatus: "idle",
          updatedAt: row.updated_at,
        };
        out[row.asset_id] = state;
      }
      if (row.kind === "metadata" && state.metadataStatus === "idle") {
        state.metadataStatus = row.status;
        if (row.error) state.metadataError = row.error;
      }
      if (row.kind === "prompt" && state.promptStatus === "idle") {
        state.promptStatus = row.status;
        if (row.error) state.promptError = row.error;
      }
      state.updatedAt = Math.max(state.updatedAt ?? 0, row.updated_at);
    }
    return out;
  }

  remove(ids: readonly string[], _locale?: string | null): string[] {
    const removed: string[] = [];
    for (const id of ids) {
      const res = this.#db.prepare("DELETE FROM personal_assets WHERE id = ?").run(id);
      if (Number(res.changes) > 0) {
        this.#db.prepare("DELETE FROM personal_asset_uses WHERE asset_id = ?").run(id);
        this.#db.prepare("DELETE FROM personal_asset_analysis_jobs WHERE asset_id = ?").run(id);
        removed.push(id);
      }
    }
    if (removed.length > 0) {
      this.#purgeOrphanBlobs();
      this.#emitChanged();
    }
    return removed;
  }

  #purgeOrphanBlobs(): void {
    const referenced = new Set<string>();
    for (const asset of this.list()) {
      for (const version of asset.versions) referenced.add(version.hash);
    }
    const blobRows = this.#db.prepare("SELECT hash FROM personal_asset_blobs").all() as Array<{
      hash: string;
    }>;
    for (const row of blobRows) {
      if (!referenced.has(row.hash)) {
        this.#db.prepare("DELETE FROM personal_asset_blobs WHERE hash = ?").run(row.hash);
      }
    }
  }

  content(
    id: string,
    versionId?: string,
    locale?: string | null,
  ): { asset: LoomPersonalAsset; version: LoomPersonalAssetVersion; bytes: Buffer } {
    const asset = this.read(id, locale);
    const version = versionId
      ? asset.versions.find((v) => v.id === versionId)
      : asset.versions.at(-1);
    if (!version) {
      throw new Error(
        pickLoomText(
          locale,
          "该资料没有可用的文件内容",
          "This asset has no available file content",
        ),
      );
    }
    const row = this.#db
      .prepare("SELECT bytes FROM personal_asset_blobs WHERE hash = ?")
      .get(version.hash) as { bytes: Uint8Array } | undefined;
    if (!row) {
      throw new Error(pickLoomText(locale, "资料文件内容缺失", "Asset file content is missing"));
    }
    return { asset, version, bytes: Buffer.from(row.bytes) };
  }

  async saveFromWorkspaceFileWithStatus(
    loomCanvas: LoomCanvasStore,
    input: {
      agentId: string;
      path: string;
      name?: string | undefined;
      spaceId?: string | undefined;
      nodeId?: string | undefined;
    },
    locale?: string | null,
  ): Promise<{ asset: LoomPersonalAsset; contentChanged: boolean }> {
    const absPath = await loomCanvas.resolveSafeFilePath(input.agentId, input.path);
    const rawBytes = await readFile(absPath);
    const files = await loomCanvas.listFiles(input.agentId);
    const matched = files.find((item) => item.path === input.path);
    const mime = matched?.mimeType || "application/octet-stream";
    const baseName = input.path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || "asset";
    const isHtmlFile = mime.startsWith("text/html") || /\.html?$/i.test(baseName);
    let bytes = rawBytes;
    if (isHtmlFile) {
      const sepIdx = input.agentId.indexOf("::");
      const spacePrefix = sepIdx >= 0 ? input.agentId.slice(0, sepIdx) : null;
      const defaultRawAgent = sepIdx >= 0 ? input.agentId.slice(sepIdx + 2) : input.agentId;
      const inlined = await inlineLocalHtmlAssets(rawBytes.toString("utf8"), {
        htmlRelPath: input.path,
        defaultAgentId: defaultRawAgent,
        resolveFile: async ({ agentId: refAgentId, relPath }) => {
          const targetKey = spacePrefix !== null ? `${spacePrefix}::${refAgentId}` : refAgentId;
          return loomCanvas.resolveSafeFilePath(targetKey, relPath);
        },
      });
      if (inlined.inlinedCount > 0) {
        bytes = Buffer.from(inlined.html, "utf8");
      }
    }
    const existing = this.findByCanvasSource(input.agentId, {
      nodeId: input.nodeId,
      filename: input.path,
    });
    if (existing) {
      const incomingHash = createHash("sha256").update(bytes).digest("hex");
      if (existing.versions.at(-1)?.hash === incomingHash) {
        const cleanNodeId = input.nodeId?.trim();
        if (cleanNodeId && !existing.source.nodeId) {
          const patched: LoomPersonalAsset = {
            ...existing,
            source: { ...existing.source, nodeId: cleanNodeId },
            updatedAt: Date.now(),
            revision: existing.revision + 1,
          };
          this.#writeAssetRow(patched, "update");
          this.#emitChanged();
          return { asset: patched, contentChanged: false };
        }
        return { asset: existing, contentChanged: false };
      }
      const updated = this.replaceVersion(
        existing.id,
        {
          filename: baseName,
          mimeType: mime,
          bytes,
        },
        locale,
      );
      return { asset: updated, contentChanged: true };
    }

    let kind = inferPersonalAssetKind(baseName, mime);
    const head =
      kind === "webpage" ||
      kind === "slides" ||
      kind === "text" ||
      /\.(?:html?|md|markdown|txt|(?:reasoning|sketch|storyboard)\.json)$/i.test(baseName)
        ? bytes.subarray(0, 8192).toString("utf8")
        : "";
    if (kind === "webpage" && /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(head)) {
      kind = "slides";
    }
    const extracted = head ? extractFileTitleAndExcerpt(baseName, head, mime) : {};
    const displayName =
      input.name?.trim() ||
      matched?.title?.trim() ||
      extracted.title?.trim() ||
      cleanDisplayFileName(baseName, {
        isPresentation: kind === "slides" || extracted.isPresentation,
      }) ||
      baseName;
    const cleanNodeId = input.nodeId?.trim();
    const created = this.create(
      {
        name: displayName,
        kind,
        spaceId: input.spaceId ?? DEFAULT_PERSONAL_ASSET_SPACE_ID,
        source: {
          projectId: input.agentId,
          filename: input.path,
          origin: "canvas-output",
          ...(cleanNodeId ? { nodeId: cleanNodeId } : {}),
        },
      },
      { bytes, filename: baseName, mime },
      locale,
    );
    return { asset: created, contentChanged: true };
  }

  async saveFromWorkspaceFile(
    loomCanvas: LoomCanvasStore,
    input: {
      agentId: string;
      path: string;
      name?: string | undefined;
      spaceId?: string | undefined;
      nodeId?: string | undefined;
    },
    locale?: string | null,
  ): Promise<LoomPersonalAsset> {
    const { asset } = await this.saveFromWorkspaceFileWithStatus(loomCanvas, input, locale);
    return asset;
  }

  async useInWorkspace(
    loomCanvas: LoomCanvasStore,
    input: { assetId: string; agentId: string; versionId?: string | undefined },
    locale?: string | null,
  ): Promise<{ asset: LoomPersonalAsset; file: LoomCanvasFileEntry }> {
    const { asset, version, bytes } = this.content(input.assetId, input.versionId, locale);
    const ext = extname(version.filename) || extForMime(version.mime);
    const stem = sanitizeFileSegment(asset.name).replace(/\.[^.]+$/, "");
    const safeFilename = `${Date.now()}-${stem || "asset"}${ext}`;
    const targetPath = `inputs/assets/${safeFilename}`;
    const saved = await loomCanvas.writeFile({
      agentId: input.agentId,
      path: targetPath,
      base64: bytes.toString("base64"),
    });
    this.#db
      .prepare(
        "INSERT OR REPLACE INTO personal_asset_uses (asset_id, project_id, filename, version_id, used_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(asset.id, input.agentId, saved.path, version.id, Date.now());
    return { asset, file: saved };
  }

  listUseCountsForAgent(
    agentId?: string,
  ): Map<string, { count: number; lastUsedAt: number | null }> {
    const out = new Map<string, { count: number; lastUsedAt: number | null }>();
    try {
      const clean = agentId?.trim();
      const bareBotId = clean?.includes("::") ? clean.slice(clean.lastIndexOf("::") + 2) : clean;
      const rows = (
        clean
          ? this.#db
              .prepare(
                "SELECT asset_id, COUNT(*) AS cnt, MAX(used_at) AS last_used FROM personal_asset_uses WHERE project_id = ? OR project_id = ? OR project_id LIKE ? GROUP BY asset_id",
              )
              .all(clean, bareBotId ?? clean, `%::${bareBotId ?? clean}`)
          : this.#db
              .prepare(
                "SELECT asset_id, COUNT(*) AS cnt, MAX(used_at) AS last_used FROM personal_asset_uses GROUP BY asset_id",
              )
              .all()
      ) as Array<{ asset_id: string; cnt: number; last_used: number | null }>;
      for (const row of rows) {
        out.set(String(row.asset_id), {
          count: Number(row.cnt) || 0,
          lastUsedAt: row.last_used != null ? Number(row.last_used) : null,
        });
      }
    } catch {
      // Non-fatal if uses table has no rows yet
    }
    return out;
  }

  /** Lists all persisted factual/manual graph links between personal assets. */
  listGraphLinks(kind?: LoomPersonalAssetGraphLinkKind): LoomPersonalAssetGraphLink[] {
    try {
      const rows = (
        kind
          ? this.#db
              .prepare(
                "SELECT id, source_asset_id, target_asset_id, kind, label, strength, created_at FROM personal_asset_links WHERE kind = ? ORDER BY created_at DESC",
              )
              .all(kind)
          : this.#db
              .prepare(
                "SELECT id, source_asset_id, target_asset_id, kind, label, strength, created_at FROM personal_asset_links ORDER BY created_at DESC",
              )
              .all()
      ) as Array<{
        id: string;
        source_asset_id: string;
        target_asset_id: string;
        kind: LoomPersonalAssetGraphLinkKind;
        label: string;
        strength: number;
        created_at: number;
      }>;
      return rows.map((row) => ({
        id: row.id,
        sourceAssetId: row.source_asset_id,
        targetAssetId: row.target_asset_id,
        kind: row.kind,
        label: row.label,
        strength: Number(row.strength) || 0.95,
        createdAt: Number(row.created_at) || 0,
      }));
    } catch {
      return [];
    }
  }

  /** Persists a directed or manual factual relationship edge in the unified local graph store. */
  upsertGraphLink(input: {
    id?: string | undefined;
    sourceAssetId: string;
    targetAssetId: string;
    kind: LoomPersonalAssetGraphLinkKind;
    label?: string | undefined;
    strength?: number | undefined;
    createdAt?: number | undefined;
  }): LoomPersonalAssetGraphLink {
    const normalizeAssetRef = (raw: string): string => raw.trim().replace(/^asset:/, "");
    const sourceAssetId = normalizeAssetRef(input.sourceAssetId);
    const targetAssetId = normalizeAssetRef(input.targetAssetId);
    if (!sourceAssetId || !targetAssetId || sourceAssetId === targetAssetId) {
      throw new Error("sourceAssetId and targetAssetId must be distinct non-empty asset ids");
    }
    const label = (input.label ?? "").trim().slice(0, 80);
    const defaultStrength =
      input.kind === "manual"
        ? 1.0
        : input.kind === "canvas"
          ? 0.95
          : input.kind === "workflow"
            ? 0.9
            : 0.65;
    const strength =
      typeof input.strength === "number" && Number.isFinite(input.strength)
        ? Math.max(0.1, Math.min(2.0, input.strength))
        : defaultStrength;
    const createdAt =
      typeof input.createdAt === "number" && Number.isFinite(input.createdAt)
        ? Math.trunc(input.createdAt)
        : Date.now();
    const id =
      input.id?.trim() ||
      `pal_${createHash("sha1")
        .update(`${input.kind}:${sourceAssetId}->${targetAssetId}:${label}`)
        .digest("hex")
        .slice(0, 14)}`;

    this.#db
      .prepare(
        `INSERT INTO personal_asset_links (
           id, source_asset_id, target_asset_id, kind, label, strength, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           strength = excluded.strength`,
      )
      .run(id, sourceAssetId, targetAssetId, input.kind, label, strength, createdAt);
    this.#emitChanged();
    return {
      id,
      sourceAssetId,
      targetAssetId,
      kind: input.kind,
      label,
      strength,
      createdAt,
    };
  }

  /** Removes a persisted graph link by id. */
  removeGraphLink(linkId: string): boolean {
    const clean = linkId.trim();
    if (!clean) return false;
    const res = this.#db.prepare("DELETE FROM personal_asset_links WHERE id = ?").run(clean);
    if (res.changes > 0) {
      this.#emitChanged();
      return true;
    }
    return false;
  }
}
