#!/usr/bin/env node
/**
 * Syncs Loom Dataviz & Diagram Inspiration catalog (`index.json`) and curated
 * WebP images to Cloudflare R2 (`odb-r2:odb-assets/dataviz-inspiration`, served
 * at `https://assets.bezier.top/dataviz-inspiration/`).
 *
 * Usage:
 *   node scripts/sync-dataviz-inspiration-cloud.mjs --strict-taxonomy --dry-run
 *   node scripts/sync-dataviz-inspiration-cloud.mjs --strict-taxonomy
 *   node scripts/sync-dataviz-inspiration-cloud.mjs --manifest-only --strict-taxonomy
 */
import { spawnSync } from "node:child_process";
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
  "dataviz-inspiration",
);
const DEFAULT_INPUT = path.join(CATALOG_DIR, "dataviz-inspiration.json");
const DEFAULT_IMAGES_DIR = path.join(CATALOG_DIR, "images");
const DEFAULT_TARGET = defaultMirrorTarget("dataviz-inspiration");

const DATAVIZ_CATEGORIES = [
  "折线 / 面积图",
  "柱状 / 条形图",
  "环形 / 饼图",
  "KPI 指标卡",
  "进度条 / 仪表盘",
  "桑基 / 漏斗图",
  "热力 / 矩阵图",
  "散点 / 气泡图",
  "雷达 / 极坐标",
  "数据明细表",
  "地理 / 地图可视化",
  "组合信息图",
  "架构与流程图",
];

const STYLE_BUCKETS = [
  "极简克制",
  "编辑杂志",
  "科技未来",
  "3D 立体",
  "毛玻璃",
  "插画趣味",
  "复古印刷",
];

function parseArgs() {
  const args = process.argv.slice(2);
  let input = DEFAULT_INPUT;
  let imagesDir = DEFAULT_IMAGES_DIR;
  let target = DEFAULT_TARGET;
  let manifestOnly = false;
  let strictTaxonomy = false;
  let dryRun = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--input" && args[i + 1]) input = path.resolve(args[++i]);
    else if (a === "--images-dir" && args[i + 1]) imagesDir = path.resolve(args[++i]);
    else if (a === "--target" && args[i + 1]) target = args[++i];
    else if (a === "--manifest-only") manifestOnly = true;
    else if (a === "--strict-taxonomy") strictTaxonomy = true;
    else if (a === "--dry-run") dryRun = true;
  }
  return { input, imagesDir, target, manifestOnly, strictTaxonomy, dryRun };
}

function main() {
  const cfg = parseArgs();
  if (!fs.existsSync(cfg.input)) {
    throw new Error(`Dataviz catalog not found: ${cfg.input}`);
  }
  const raw = JSON.parse(fs.readFileSync(cfg.input, "utf8"));
  const items = Array.isArray(raw.items) ? raw.items : [];
  if (items.length === 0) {
    throw new Error(`Dataviz catalog has 0 items: ${cfg.input}`);
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-dataviz-insp-sync-"));
  fs.chmodSync(stageDir, 0o755);
  try {
    const manifest = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      facets: {
        fullSiteCategories: [],
        moduleCategories: DATAVIZ_CATEGORIES,
        styles: STYLE_BUCKETS,
      },
      items,
      sourceStatus: raw.sourceStatus ?? {
        "pinterest-curated-dataviz": { ok: true },
      },
    };

    const stagedManifestPath = path.join(stageDir, "index.json");
    fs.writeFileSync(stagedManifestPath, JSON.stringify(manifest, null, 2), "utf8");

    const gateArgs = [
      "tsx",
      path.join(REPO_ROOT, "scripts", "enrich-inspiration-taxonomy.ts"),
      "--kind",
      "dataviz",
      "--input",
      stagedManifestPath,
      "--validate-only",
      ...(cfg.strictTaxonomy ? ["--strict-taxonomy"] : []),
    ];
    const gate = spawnSync("npx", gateArgs, { cwd: REPO_ROOT, stdio: "inherit" });
    if (gate.status !== 0) {
      throw new Error(`Unified taxonomy validation gate failed (exit ${gate.status ?? 1})`);
    }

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
      console.log(`Staged ${linked} dataviz images + index.json (${items.length} items)`);
    } else {
      console.log(`Staged dataviz index.json only (${items.length} items)`);
    }

    if (cfg.dryRun) {
      console.log(`Dry-run passed for ${items.length} dataviz items -> target ${cfg.target}`);
      return;
    }

    syncDirectoryToCloud(stageDir, cfg.target, { deleteExtraneous: false });
    console.log(`Synced dataviz-inspiration (${items.length} items) to ${cfg.target}`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error("sync-dataviz-inspiration-cloud failed:", err);
  process.exit(1);
}
