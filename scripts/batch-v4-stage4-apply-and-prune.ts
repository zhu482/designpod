#!/usr/bin/env tsx
/**
 * Loom Design System v4 Batch Pipeline — Stage 4 (Full Catalog Upgrade & Prune):
 * - Prunes Grade B (59) & Grade C (15) sites cleanly (removes item JSON, cleans stale v4 WebPs,
 *   records into `deleted-market-ids.json`, removes from `index.json`).
 * - Upgrades all Grade A (857) sites to schemaVersion 4.0 (`DESIGN.md` + 16:9 WebP cover +
 *   complete full-page WebP in `shared-media/`), deduplicating version snapshots if unchanged.
 * - Retains the 28 untouched Stage 1/2 entries verbatim (`857 + 28 = 885` total).
 *
 * Usage:
 *   npx tsx scripts/batch-v4-stage4-apply-and-prune.ts --data-root /Users/zhuzhiheng/Desktop/loom-new/data
 */

import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
  DesignSystemVersionSnapshot,
} from "@designpod/canvas-contracts/design-system";
import { writeFileAtomicSync } from "../packages/loom-engine/src/atomic-fs.js";
import {
  auditDesignSystemMarkdown,
  buildTokensCss,
} from "../packages/loom-engine/src/design-system/compiler.js";
import { summarizeAsset } from "../packages/loom-engine/src/design-system/store.js";

const DEFAULT_DATA_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data";
const CANONICAL_DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE2_DIR = join(CANONICAL_DS_ROOT, "batch-v4-stage2");
const STAGE2_MEDIA_DIR = join(STAGE2_DIR, "media");
const STAGE2_CAPTURES_DIR = join(STAGE2_DIR, "captures");
const STAGE3_DIR = join(CANONICAL_DS_ROOT, "batch-v4-stage3");
const STAGE3_ENRICHED_DIR = join(STAGE3_DIR, "enriched-v4");
const TRIAGE_PATH = join(STAGE3_DIR, "quality-triage.json");
const BACKUP_INDEX_PATH = join(STAGE3_DIR, "index.backup-2026-12-06.json");

interface PersistedIndex {
  readonly schemaVersion: 2;
  readonly seededPresets: readonly string[];
  readonly summaries: readonly DesignSystemAssetSummary[];
}

interface TriageRecord {
  readonly id: string;
  readonly name: string;
  readonly liveUrl: string;
  readonly grade: "A" | "B" | "C";
  readonly useCover: boolean;
  readonly useFullpage: boolean;
  readonly discarded: boolean;
  readonly reason: string;
}

interface DeletedMarketEntry {
  id: string;
  name: string;
  source?: string;
  coverImageUrl?: string;
  brandIconUrl?: string;
  deletedAt: string;
}

function getFlagArg(flag: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`Specify ${flag}`);
}

function main() {
  const dataRoot = getFlagArg("--data-root", DEFAULT_DATA_ROOT);
  const DS_ROOT = join(dataRoot, "loom-engine", "design-systems");
  const SHARED_MEDIA_DIR = join(DS_ROOT, "shared-media");
  const LOCAL_STORE_DIR = join(DS_ROOT, "f9fdc5523575b91995814a0e6dff5543");
  const ITEMS_DIR = join(LOCAL_STORE_DIR, "items");
  const INDEX_PATH = join(LOCAL_STORE_DIR, "index.json");
  const DELETED_LEDGER_PATH = join(DS_ROOT, "deleted-market-ids.json");

  mkdirSync(SHARED_MEDIA_DIR, { recursive: true });

  if (!existsSync(INDEX_PATH)) throw new Error(`Missing local store index: ${INDEX_PATH}`);
  if (!existsSync(TRIAGE_PATH)) throw new Error(`Missing triage JSON: ${TRIAGE_PATH}`);

  const triage = JSON.parse(readFileSync(TRIAGE_PATH, "utf8")) as {
    records: TriageRecord[];
  };
  const gradeARecs = triage.records.filter((r) => r.grade === "A");
  const pruneRecs = triage.records.filter((r) => r.grade === "B" || r.grade === "C");
  const gradeASet = new Set(gradeARecs.map((r) => r.id));
  const pruneSet = new Set(pruneRecs.map((r) => r.id));

  console.log(
    `[Stage 4 Apply & Prune] Grade A to upgrade: ${gradeARecs.length} | Grade B+C to prune: ${pruneRecs.length}`,
  );

  // 1. Backup index.json before mutating
  const rawIndexStr = readFileSync(INDEX_PATH, "utf8");
  if (!existsSync(BACKUP_INDEX_PATH)) {
    writeFileAtomicSync(BACKUP_INDEX_PATH, rawIndexStr);
    console.log(`[Backup] Saved original index to ${BACKUP_INDEX_PATH}`);
  }
  const index = JSON.parse(rawIndexStr) as PersistedIndex;
  const existingSummaryById = new Map(index.summaries.map((s) => [s.id, s]));

  // 2. Prune Grade B + C items and append to deleted-market-ids.json
  let deletedEntries: DeletedMarketEntry[] = [];
  if (existsSync(DELETED_LEDGER_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(DELETED_LEDGER_PATH, "utf8"));
      if (Array.isArray(parsed)) deletedEntries = parsed;
    } catch {}
  }
  const deletedIdSet = new Set(deletedEntries.map((e) => e.id));
  const pruneNow = new Date().toISOString();
  let prunedFiles = 0;

  for (const rec of pruneRecs) {
    const itemPath = join(ITEMS_DIR, `${rec.id}.json`);
    const summary = existingSummaryById.get(rec.id);
    if (existsSync(itemPath)) {
      rmSync(itemPath, { force: true });
      prunedFiles++;
    }
    const capPath = join(STAGE2_CAPTURES_DIR, `${rec.id}.json`);
    if (existsSync(capPath)) {
      try {
        const cap = JSON.parse(readFileSync(capPath, "utf8")) as {
          coverFile?: string;
          fullpageFile?: string;
        };
        if (cap.coverFile) rmSync(join(SHARED_MEDIA_DIR, cap.coverFile), { force: true });
        if (cap.fullpageFile) rmSync(join(SHARED_MEDIA_DIR, cap.fullpageFile), { force: true });
      } catch {}
    }
    if (!deletedIdSet.has(rec.id)) {
      deletedIdSet.add(rec.id);
      deletedEntries.push({
        id: rec.id,
        name: summary?.name || rec.name,
        ...(summary?.source ? { source: summary.source } : {}),
        ...(summary?.coverImageUrl ? { coverImageUrl: summary.coverImageUrl } : {}),
        ...(summary?.brandIconUrl ? { brandIconUrl: summary.brandIconUrl } : {}),
        deletedAt: pruneNow,
      });
    }
  }
  writeFileAtomicSync(DELETED_LEDGER_PATH, JSON.stringify(deletedEntries, null, 2));
  console.log(
    `[Prune] Removed ${prunedFiles} item JSON files; deleted-market-ids now holds ${deletedEntries.length} records.`,
  );

  // 3. Upgrade all Grade A items to schemaVersion 4.0
  const upgradedSummaries = new Map<string, DesignSystemAssetSummary>();
  let copiedMedia = 0;
  let reusedSnapshotCount = 0;

  for (let i = 0; i < gradeARecs.length; i++) {
    const rec = gradeARecs[i]!;
    const id = rec.id;
    const capturePath = join(STAGE2_CAPTURES_DIR, `${id}.json`);
    const mdPath = join(STAGE3_ENRICHED_DIR, `${id}.design.md`);
    const itemPath = join(ITEMS_DIR, `${id}.json`);

    if (!existsSync(capturePath)) throw new Error(`Missing Stage 2 capture: ${capturePath}`);
    if (!existsSync(mdPath)) throw new Error(`Missing Stage 3 enriched markdown: ${mdPath}`);
    if (!existsSync(itemPath)) throw new Error(`Missing local store item: ${itemPath}`);

    const capture = JSON.parse(readFileSync(capturePath, "utf8")) as {
      readonly id: string;
      readonly name: string;
      readonly liveUrl: string;
      readonly coverFile: string;
      readonly fullpageFile: string;
    };
    const markdown = readFileSync(mdPath, "utf8").trim() + "\n";
    const existing = JSON.parse(readFileSync(itemPath, "utf8")) as DesignSystemAsset;

    const srcCover = join(STAGE2_MEDIA_DIR, capture.coverFile);
    const srcFullpage = join(STAGE2_MEDIA_DIR, capture.fullpageFile);
    if (!existsSync(srcCover) || !existsSync(srcFullpage)) {
      throw new Error(`Missing WebP files for ${id}: ${srcCover} / ${srcFullpage}`);
    }

    copyFileSync(srcCover, join(SHARED_MEDIA_DIR, capture.coverFile));
    copyFileSync(srcFullpage, join(SHARED_MEDIA_DIR, capture.fullpageFile));
    copiedMedia += 2;

    const coverUrl = `/api/loom/design-systems/media/${capture.coverFile}`;
    const fullpageUrl = `/api/loom/design-systems/media/${capture.fullpageFile}`;

    const { parsed, audit } = auditDesignSystemMarkdown(markdown);
    if (!audit.gates.allPassed || audit.totalScore < 95) {
      throw new Error(`Refusing import for ${id}: audit failed (score=${audit.totalScore})`);
    }
    const tokensCss = buildTokensCss(parsed);
    const now = new Date().toISOString();

    const alreadyIdenticalV4 =
      existing.schemaVersion === "4.0" &&
      existing.markdown.trim() === markdown.trim() &&
      existing.coverImageUrl === coverUrl;

    let currentVersionId = existing.currentVersionId;
    let versions: DesignSystemVersionSnapshot[] = [...existing.versions];
    if (alreadyIdenticalV4) {
      reusedSnapshotCount++;
    } else {
      currentVersionId = `v${existing.versions.length + 1}-${randomUUID().slice(0, 6)}`;
      versions.push({
        versionId: currentVersionId,
        createdAt: now,
        note: "Stage 3 VLM 精炼升级至 DESIGN.md v4.0 + 全站完整长图",
        markdown,
        tokensCss,
        audit,
      });
    }

    const resolvedFacets = parsed.v3?.facets ?? existing.facets;
    const resolvedTags =
      parsed.v3?.tags && parsed.v3.tags.length > 0 ? parsed.v3.tags : existing.tags;
    const resolvedDescription =
      String(parsed.frontmatter.description || "").trim() || existing.description;

    const updated: DesignSystemAsset = {
      ...existing,
      liveUrl: capture.liveUrl || parsed.v3?.liveUrl || existing.liveUrl,
      schemaVersion: "4.0",
      description: resolvedDescription,
      tags: resolvedTags,
      ...(resolvedFacets ? { facets: resolvedFacets } : {}),
      ...(parsed.v3 ? { motionTier: parsed.v3.motionTier } : {}),
      coverImageUrl: coverUrl,
      previewImages: [coverUrl, fullpageUrl],
      previewFrames: [
        { url: coverUrl, label: "首屏封面（16:9）" },
        { url: fullpageUrl, label: "全站完整长图（可滚动）" },
      ],
      currentVersionId,
      versionCount: versions.length,
      versions,
      markdown,
      tokensCss,
      parsed,
      audit,
      updatedAt: now,
    };

    writeFileAtomicSync(itemPath, JSON.stringify(updated));
    upgradedSummaries.set(id, summarizeAsset(updated));

    if ((i + 1) % 100 === 0 || i + 1 === gradeARecs.length) {
      console.log(`[Upgrade] ${i + 1}/${gradeARecs.length} Grade A assets processed...`);
    }
  }

  // 4. Rebuild index.json cleanly (prune B+C, update Grade A, keep untouched 28)
  let upgradedInIndex = 0;
  let prunedInIndex = 0;
  let untouchedInIndex = 0;
  const nextSummaries: DesignSystemAssetSummary[] = [];

  for (const s of index.summaries) {
    if (pruneSet.has(s.id)) {
      prunedInIndex++;
      continue;
    }
    const next = upgradedSummaries.get(s.id);
    if (next) {
      upgradedInIndex++;
      nextSummaries.push(next);
    } else {
      untouchedInIndex++;
      nextSummaries.push(s);
    }
  }

  // Assert strict invariants before writing index.json
  if (upgradedInIndex !== gradeARecs.length) {
    throw new Error(
      `Grade A index mismatch: updated ${upgradedInIndex} of ${gradeARecs.length}`,
    );
  }
  if (nextSummaries.length !== 885) {
    throw new Error(
      `Expected 885 summaries (857 Grade A + 28 untouched), got ${nextSummaries.length}`,
    );
  }
  for (const s of nextSummaries) {
    if (pruneSet.has(s.id)) throw new Error(`Pruned ID leaked into index: ${s.id}`);
    if (!existsSync(join(ITEMS_DIR, `${s.id}.json`))) {
      throw new Error(`Summary ${s.id} missing item file on disk`);
    }
    if (gradeASet.has(s.id) && s.schemaVersion !== "4.0") {
      throw new Error(`Grade A item ${s.id} missing schemaVersion 4.0 in summary`);
    }
  }

  writeFileAtomicSync(
    INDEX_PATH,
    JSON.stringify({
      schemaVersion: 2,
      seededPresets: index.seededPresets,
      summaries: nextSummaries,
    }),
  );

  console.log(
    `\n=== STAGE 4 APPLY & PRUNE COMPLETE ===\n` +
      `  upgradedCount:   ${upgradedInIndex} (v4.0, ${reusedSnapshotCount} snapshot-reused, ${copiedMedia} WebPs copied)\n` +
      `  prunedCount:     ${prunedInIndex} (Grade B+C removed)\n` +
      `  untouchedCount:  ${untouchedInIndex} (Stage 1/2 bot/dead preserved)\n` +
      `  totalInIndex:    ${nextSummaries.length}`,
  );
}

main();
