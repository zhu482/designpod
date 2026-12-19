import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { LoomPersonalAssetStore } from "./personal-assets-store.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-pa-store-idx-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("LoomPersonalAssetStore indexed lookups & migration", () => {
  it("backfills legacy unindexed personal_assets rows on startup and serves indexed lookups", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "loom-personal-assets.sqlite");

    // Create a legacy table with only (id, body) and insert a pre-existing asset row.
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE personal_assets (
        id TEXT PRIMARY KEY,
        body TEXT NOT NULL
      );
    `);
    const legacyAsset = {
      id: "pa_legacy_1",
      owner: "local-personal",
      kind: "image",
      name: "legacy.png",
      parentId: null,
      spaceId: "default",
      description: "历史视觉资产",
      tags: ["历史"],
      aiTags: ["静物"],
      favorite: false,
      source: {
        projectId: "space-a::bot-1",
        nodeId: "node-legacy",
        filename: "outputs/legacy.png",
        attachmentId: "att-legacy",
      },
      versions: [
        {
          id: "v_legacy",
          hash: "hash-legacy-abc",
          filename: "legacy.png",
          mime: "image/png",
          size: 128,
          createdAt: 1_700_000_000_000,
        },
      ],
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      deletedAt: null,
      revision: 1,
    };
    legacyDb
      .prepare("INSERT INTO personal_assets (id, body) VALUES (?, ?)")
      .run(legacyAsset.id, JSON.stringify(legacyAsset));
    legacyDb.close();

    // Opening the store must migrate columns, backfill indexes, and answer all indexed queries.
    const store = new LoomPersonalAssetStore(dir);
    cleanups.push(() => store.close());

    expect(store.findByAttachmentId("att-legacy")?.id).toBe("pa_legacy_1");
    expect(store.findByCanvasSource("bot-1", { nodeId: "node-legacy" })?.id).toBe("pa_legacy_1");
    expect(store.findByCanvasSource("bot-1", { filename: "outputs/legacy.png" })?.id).toBe(
      "pa_legacy_1",
    );
    expect(store.findAnalyzedByHash("hash-legacy-abc")?.id).toBe("pa_legacy_1");
    expect(store.findAnalyzedByHash("hash-legacy-abc", "pa_legacy_1")).toBeNull();

    // Verify SQLite query planner uses the new secondary indexes rather than full table scans.
    const inspectDb = new DatabaseSync(dbPath);
    cleanups.push(() => inspectDb.close());
    const hashPlan = inspectDb
      .prepare(
        "EXPLAIN QUERY PLAN SELECT body FROM personal_assets WHERE latest_hash = ? AND deleted_at IS NULL AND has_meta = 1 LIMIT 1",
      )
      .all("hash-legacy-abc") as Array<{ detail: string }>;
    const attachmentPlan = inspectDb
      .prepare(
        "EXPLAIN QUERY PLAN SELECT body FROM personal_assets WHERE attachment_id = ? AND deleted_at IS NULL LIMIT 1",
      )
      .all("att-legacy") as Array<{ detail: string }>;
    const nodePlan = inspectDb
      .prepare(
        "EXPLAIN QUERY PLAN SELECT body FROM personal_assets WHERE node_id = ? AND deleted_at IS NULL",
      )
      .all("node-legacy") as Array<{ detail: string }>;

    expect(hashPlan.some((row) => row.detail.includes("idx_pa_hash_meta"))).toBe(true);
    expect(attachmentPlan.some((row) => row.detail.includes("idx_pa_attachment"))).toBe(true);
    expect(nodePlan.some((row) => row.detail.includes("idx_pa_source_node"))).toBe(true);
  });
});
