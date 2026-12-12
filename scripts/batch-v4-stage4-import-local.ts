#!/usr/bin/env tsx
/**
 * Loom Design System v4 Batch Pipeline — Stage 4 (Scoped Local Store Importer):
 * Copies Stage 2 WebP media (`v4-<slug>-cover.webp` + `v4-<slug>-fullpage.webp`)
 * into `shared-media/` and updates ONLY the specified item IDs in the local
 * Loom store (`f9fdc5523575b91995814a0e6dff5543/items/<id>.json` & `index.json`).
 *
 * Non-destructive to all other catalog entries and completely isolated from cloud sync.
 *
 * Usage:
 *   npx tsx scripts/batch-v4-stage4-import-local.ts --ids ref-linear-3affd07f,ref-stripe-13ed6122
 */

import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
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
const STAGE2_DIR = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems/batch-v4-stage2";
const STAGE2_MEDIA_DIR = join(STAGE2_DIR, "media");
const STAGE2_CAPTURES_DIR = join(STAGE2_DIR, "captures");
const STAGE3_ENRICHED_DIR = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems/batch-v4-stage3/enriched-v4";

interface PersistedIndex {
  readonly schemaVersion: 2;
  readonly seededPresets: readonly string[];
  readonly summaries: readonly DesignSystemAssetSummary[];
}

function getFlagArg(flag: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`Specify ${flag}`);
}

function parseIdsArg(): string[] {
  return getFlagArg("--ids")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function main() {
  const targetIds = parseIdsArg();
  const dataRoot = getFlagArg("--data-root", DEFAULT_DATA_ROOT);
  const DS_ROOT = join(dataRoot, "loom-engine", "design-systems");
  const SHARED_MEDIA_DIR = join(DS_ROOT, "shared-media");
  const LOCAL_STORE_DIR = join(DS_ROOT, "f9fdc5523575b91995814a0e6dff5543");
  const ITEMS_DIR = join(LOCAL_STORE_DIR, "items");
  const INDEX_PATH = join(LOCAL_STORE_DIR, "index.json");

  mkdirSync(SHARED_MEDIA_DIR, { recursive: true });

  if (!existsSync(INDEX_PATH)) {
    throw new Error(`Missing local store index: ${INDEX_PATH}`);
  }
  const index = JSON.parse(readFileSync(INDEX_PATH, "utf8")) as PersistedIndex;
  const updatedSummaries = new Map<string, DesignSystemAssetSummary>();

  for (const id of targetIds) {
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
      throw new Error(`Missing WebP files for ${id}`);
    }

    copyFileSync(srcCover, join(SHARED_MEDIA_DIR, capture.coverFile));
    copyFileSync(srcFullpage, join(SHARED_MEDIA_DIR, capture.fullpageFile));

    const coverUrl = `/api/loom/design-systems/media/${capture.coverFile}`;
    const fullpageUrl = `/api/loom/design-systems/media/${capture.fullpageFile}`;

    const { parsed, audit } = auditDesignSystemMarkdown(markdown);
    if (!audit.gates.allPassed || audit.totalScore < 95) {
      throw new Error(`Refusing import for ${id}: audit failed (score=${audit.totalScore})`);
    }
    const tokensCss = buildTokensCss(parsed);
    const now = new Date().toISOString();
    const versionId = `v${existing.versions.length + 1}-${randomUUID().slice(0, 6)}`;
    const snapshot: DesignSystemVersionSnapshot = {
      versionId,
      createdAt: now,
      note: "Stage 3 VLM 精炼升级至 DESIGN.md v4.0 + 全站完整长图",
      markdown,
      tokensCss,
      audit,
    };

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
      currentVersionId: versionId,
      versionCount: existing.versions.length + 1,
      versions: [...existing.versions, snapshot],
      markdown,
      tokensCss,
      parsed,
      audit,
      updatedAt: now,
    };

    writeFileAtomicSync(itemPath, JSON.stringify(updated));
    updatedSummaries.set(id, summarizeAsset(updated));
    console.log(
      `[Import] ${updated.name.padEnd(12)} (${id}) | schema=4.0 | score=${audit.totalScore}/100 | frames=2 | materials=${Object.keys(parsed.materials).length} | craft=${Object.keys(parsed.craft).length}`,
    );
  }

  let matchedCount = 0;
  const nextSummaries = index.summaries.map((s) => {
    const next = updatedSummaries.get(s.id);
    if (next) {
      matchedCount++;
      return next;
    }
    return s;
  });
  if (matchedCount !== updatedSummaries.size) {
    throw new Error(
      `Index summary mismatch: matched ${matchedCount} of ${updatedSummaries.size} items`,
    );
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
    `[Import DONE] Updated ${matchedCount} items in ${LOCAL_STORE_DIR}; total catalog summaries preserved at ${nextSummaries.length}.`,
  );
}

main();
