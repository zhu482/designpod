#!/usr/bin/env node
/**
 * Syncs Loom PPT Single-Slide Inspiration catalog (`index.json`) and curated
 * 16:9 WebP images to Cloudflare R2 (`odb-r2:odb-assets/slides-inspiration`,
 * served at `https://assets.bezier.top/slides-inspiration/`).
 *
 * Usage:
 *   node scripts/sync-slides-inspiration-cloud.mjs --dry-run
 *   node scripts/sync-slides-inspiration-cloud.mjs
 *   node scripts/sync-slides-inspiration-cloud.mjs --manifest-only
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultMirrorTarget, syncDirectoryToCloud } from "./cloud/r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CATALOG_DIR = path.join(
  REPO_ROOT,
  "data",
  "loom-engine",
  "loom-inspiration",
  "slides-inspiration",
);
const DEFAULT_INPUT = path.join(CATALOG_DIR, "slides-inspiration.json");
const DEFAULT_IMAGES_DIR = path.join(CATALOG_DIR, "images");
const DEFAULT_TARGET = defaultMirrorTarget("slides-inspiration");

const SLIDE_ROLES = new Set([
  "cover-section",
  "metrics-kpi",
  "data-chart",
  "compare-matrix",
  "feature-bento",
  "product-case",
  "arch-process",
  "roadmap-timeline",
  "statement-closing",
]);

const DECK_AESTHETICS = new Set([
  "swiss-international",
  "contemporary-editorial",
  "keynote-minimal",
  "technical-schematic",
  "bold-brand",
  "quiet-luxury",
]);

const SLIDE_CATEGORIES_ZH = [
  "封面 / 章节过渡",
  "核心指标 / KPI",
  "数据图表",
  "对比 / 矩阵",
  "要点 / Bento 卡片",
  "产品 / 案例展示",
  "架构 / 流程拆解",
  "路线图 / 时间轴",
  "观点宣言 / 结尾",
];

const SLIDE_STYLES_ZH = [
  "国际瑞士网格",
  "当代编辑社论",
  "科技发布会",
  "工程蓝图",
  "先锋品牌视觉",
  "静奢画册",
];

function parseArgs() {
  const args = process.argv.slice(2);
  let input = DEFAULT_INPUT;
  let imagesDir = DEFAULT_IMAGES_DIR;
  let target = DEFAULT_TARGET;
  let manifestOnly = false;
  let dryRun = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--input" && args[i + 1]) input = path.resolve(args[++i]);
    else if (a === "--images-dir" && args[i + 1]) imagesDir = path.resolve(args[++i]);
    else if (a === "--target" && args[i + 1]) target = args[++i];
    else if (a === "--manifest-only") manifestOnly = true;
    else if (a === "--dry-run") dryRun = true;
  }
  return { input, imagesDir, target, manifestOnly, dryRun };
}

function validateSlidesTaxonomy(items) {
  const errors = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const tax = it?.taxonomy;
    if (!it?.id || !tax || tax.kind !== "slides") {
      errors.push(`item[${i}] (${it?.id ?? "?"}): missing slides taxonomy`);
      continue;
    }
    if (!SLIDE_ROLES.has(tax.slideRole)) {
      errors.push(`item[${i}] (${it.id}): invalid slideRole "${tax.slideRole}"`);
    }
    if (!DECK_AESTHETICS.has(tax.deckAesthetic)) {
      errors.push(`item[${i}] (${it.id}): invalid deckAesthetic "${tax.deckAesthetic}"`);
    }
    if (tax.tone !== "light" && tax.tone !== "dark") {
      errors.push(`item[${i}] (${it.id}): invalid tone "${tax.tone}"`);
    }
    if (
      typeof tax.aestheticScore !== "number" ||
      tax.aestheticScore < 7 ||
      tax.aestheticScore > 9
    ) {
      errors.push(
        `item[${i}] (${it.id}): aestheticScore out of curated range 7..9 (${tax.aestheticScore})`,
      );
    }
  }
  if (errors.length > 0) {
    throw new Error(
      `Slides taxonomy validation failed (${errors.length} error(s)):\n` +
        errors.slice(0, 10).join("\n"),
    );
  }
}

function main() {
  const cfg = parseArgs();
  if (!fs.existsSync(cfg.input)) {
    throw new Error(`Slides catalog not found: ${cfg.input}`);
  }
  const raw = JSON.parse(fs.readFileSync(cfg.input, "utf8"));
  const items = Array.isArray(raw.items) ? raw.items : [];
  if (items.length === 0) {
    throw new Error(`Slides catalog has 0 items: ${cfg.input}`);
  }

  validateSlidesTaxonomy(items);

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-slides-insp-sync-"));
  fs.chmodSync(stageDir, 0o755);
  try {
    const manifest = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      facets: {
        fullSiteCategories: [],
        moduleCategories: SLIDE_CATEGORIES_ZH,
        styles: SLIDE_STYLES_ZH,
      },
      items,
      sourceStatus: raw.sourceStatus ?? {
        "pinterest-curated-slides": { ok: true },
      },
    };

    const stagedManifestPath = path.join(stageDir, "index.json");
    fs.writeFileSync(stagedManifestPath, JSON.stringify(manifest, null, 2), "utf8");

    if (!cfg.manifestOnly) {
      if (!fs.existsSync(cfg.imagesDir)) {
        throw new Error(`Images directory not found: ${cfg.imagesDir}`);
      }
      const stagedImagesDir = path.join(stageDir, "images");
      fs.mkdirSync(stagedImagesDir, { recursive: true });
      let linked = 0;
      let missing = 0;
      for (const item of items) {
        const rel = typeof item.imagePath === "string" ? item.imagePath.replace(/^\/+/, "") : "";
        const filename = rel.startsWith("images/") ? rel.slice("images/".length) : rel;
        if (!filename) {
          missing++;
          continue;
        }
        const src = path.join(cfg.imagesDir, filename);
        if (!fs.existsSync(src)) {
          missing++;
          continue;
        }
        const dest = path.join(stagedImagesDir, filename);
        try {
          fs.linkSync(src, dest);
        } catch {
          fs.copyFileSync(src, dest);
        }
        linked++;
      }
      if (missing > 0) {
        throw new Error(`Missing ${missing} local image file(s) in ${cfg.imagesDir}`);
      }
      console.log(`Staged ${linked} slide images + index.json (${items.length} items)`);
    } else {
      console.log(`Staged slides index.json only (${items.length} items)`);
    }

    if (cfg.dryRun) {
      console.log(`Dry-run passed for ${items.length} slide items -> target ${cfg.target}`);
      return;
    }

    syncDirectoryToCloud(stageDir, cfg.target, { deleteExtraneous: false });
    console.log(`Synced slides-inspiration (${items.length} items) to ${cfg.target}`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error("sync-slides-inspiration-cloud failed:", err);
  process.exit(1);
}
