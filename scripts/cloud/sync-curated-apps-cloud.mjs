#!/usr/bin/env node
/**
 * Publishes Loom Curated Apps (`index.json`) to Cloudflare R2
 * (`odb-r2:odb-assets/curated-apps`, served at `https://assets.bezier.top/curated-apps/index.json`).
 *
 * Edit `data/loom-engine/curated-apps/catalog.json` to add/update apps, then run:
 *   node scripts/cloud/sync-curated-apps-cloud.mjs [--dry-run] [--input path] [--target remote:bucket/dir]
 *
 * Clients automatically pick up updates within ~1 minute via ETag conditional revalidation.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultMirrorTarget, syncDirectoryToCloud } from "./r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_INPUT = path.join(REPO_ROOT, "data", "loom-engine", "curated-apps", "catalog.json");
const DEFAULT_ICONS_DIR = path.join(REPO_ROOT, "data", "loom-engine", "curated-apps", "icons");
const DEFAULT_TARGET = defaultMirrorTarget("curated-apps");
// biome-ignore lint/suspicious/noUndeclaredEnvVars: operator CLI override, not a turbo build input
const ENV_CURATED_CDN_BASE = process.env.DESIGNPOD_CURATED_APPS_CDN_BASE?.trim();
// biome-ignore lint/suspicious/noUndeclaredEnvVars: operator CLI override, not a turbo build input
const ENV_ASSETS_MIRROR_URL = process.env.DESIGNPOD_ASSETS_MIRROR_URL?.trim();
const DEFAULT_PUBLIC_BASE = (
  ENV_CURATED_CDN_BASE ||
  `${(ENV_ASSETS_MIRROR_URL || "https://assets.bezier.top").replace(/\/+$/, "")}/curated-apps`
).replace(/\/+$/, "");
const VALID_CATEGORIES = new Set(["design", "office", "docs", "efficiency"]);
const VALID_CONNECT_MODES = new Set([
  "remote_mcp_oauth",
  "remote_mcp_none",
  "remote_mcp_token",
  "local_cli",
]);
const SAFE_ID = /^[a-zA-Z0-9._-]{1,128}$/;

function parseArgs(argv) {
  let dryRun = false;
  let inputFile = DEFAULT_INPUT;
  let iconsDir = DEFAULT_ICONS_DIR;
  let target = DEFAULT_TARGET;
  let publicBase = DEFAULT_PUBLIC_BASE;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--input" && argv[i + 1]) {
      inputFile = path.resolve(argv[++i]);
    } else if (arg === "--icons-dir" && argv[i + 1]) {
      iconsDir = path.resolve(argv[++i]);
    } else if (arg === "--target" && argv[i + 1]) {
      target = argv[++i];
    } else if (arg === "--public-base" && argv[i + 1]) {
      publicBase = argv[++i].replace(/\/+$/, "");
    }
  }
  return { dryRun, inputFile, iconsDir, target, publicBase };
}

function validateItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Curated apps catalog contains 0 items");
  }
  const seen = new Set();
  return rawItems.map((item, idx) => {
    if (!item || typeof item !== "object") {
      throw new Error(`Item #${idx} is not an object`);
    }
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || !SAFE_ID.test(id)) {
      throw new Error(`Item #${idx} has invalid id: ${String(item.id)}`);
    }
    if (seen.has(id)) {
      throw new Error(`Duplicate curated app id: ${id}`);
    }
    seen.add(id);
    if (typeof item.name !== "string" || !item.name.trim()) {
      throw new Error(`Curated app "${id}" missing name`);
    }
    if (typeof item.description !== "string" || !item.description.trim()) {
      throw new Error(`Curated app "${id}" missing description`);
    }
    if (typeof item.homepage !== "string" || !item.homepage.trim()) {
      throw new Error(`Curated app "${id}" missing homepage`);
    }
    if (typeof item.category !== "string" || !VALID_CATEGORIES.has(item.category)) {
      throw new Error(`Curated app "${id}" has invalid category: ${String(item.category)}`);
    }
    if (typeof item.connectMode !== "string" || !VALID_CONNECT_MODES.has(item.connectMode)) {
      throw new Error(`Curated app "${id}" has invalid connectMode: ${String(item.connectMode)}`);
    }
    if (
      item.connectMode !== "local_cli" &&
      (typeof item.endpoint !== "string" || !item.endpoint.trim())
    ) {
      throw new Error(`Curated app "${id}" missing endpoint for connectMode ${item.connectMode}`);
    }
    return {
      ...item,
      id,
      aliases: Array.isArray(item.aliases) ? item.aliases : [],
      domains: Array.isArray(item.domains) ? item.domains : [],
      logo: typeof item.logo === "string" && item.logo.trim() ? item.logo.trim() : null,
    };
  });
}

async function main() {
  const { dryRun, inputFile, iconsDir, target, publicBase } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(inputFile)) {
    throw new Error(`Curated apps catalog not found: ${inputFile}`);
  }
  const raw = JSON.parse(fs.readFileSync(inputFile, "utf8"));
  const parsedItems = validateItems(Array.isArray(raw) ? raw : raw?.items);
  const availableIcons = fs.existsSync(iconsDir) ? new Set(fs.readdirSync(iconsDir)) : new Set();

  const items = parsedItems.map((item) => {
    if (!item.logo) return item;
    const filename = path.basename(item.logo);
    if (item.logo.startsWith("/loom/apps/") && availableIcons.has(filename)) {
      return { ...item, logo: `${publicBase}/icons/${filename}` };
    }
    return item;
  });

  const manifest = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    totalCount: items.length,
    items,
  };
  const payload = `${JSON.stringify(manifest, null, 2)}\n`;

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-curated-apps-sync-"));
  try {
    fs.chmodSync(stageDir, 0o755);
    fs.writeFileSync(path.join(stageDir, "index.json"), payload, "utf8");
    let copiedIcons = 0;
    if (availableIcons.size > 0) {
      const stageIconsDir = path.join(stageDir, "icons");
      fs.mkdirSync(stageIconsDir, { recursive: true });
      fs.chmodSync(stageIconsDir, 0o755);
      for (const file of availableIcons) {
        const src = path.join(iconsDir, file);
        if (!fs.statSync(src).isFile()) continue;
        fs.copyFileSync(src, path.join(stageIconsDir, file));
        copiedIcons += 1;
      }
    }
    process.stdout.write(
      `Prepared ${items.length} curated apps (${payload.length} bytes) + ${copiedIcons} icons\n`,
    );

    if (dryRun) {
      process.stdout.write(`Dry-run complete. Staged at: ${stageDir}\n`);
      return;
    }

    syncDirectoryToCloud(stageDir, target, {
      deleteExtraneous: false,
      indexMaxAgeSeconds: 60,
    });
    process.stdout.write(`Synced curated apps catalog & icons to ${target}\n`);
  } finally {
    if (!dryRun) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  process.stderr.write(
    `sync-curated-apps-cloud failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
