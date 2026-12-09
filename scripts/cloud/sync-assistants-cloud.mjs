#!/usr/bin/env node
/**
 * Publishes Loom Curated Assistants (`index.json`) to Cloudflare R2
 * (`odb-r2:odb-assets/assistants`, served at `https://assets.bezier.top/assistants/index.json`).
 *
 * Edit `data/loom-engine/assistants/catalog.json` to add/update assistants, then run:
 *   node scripts/cloud/sync-assistants-cloud.mjs [--dry-run] [--input path] [--target remote:bucket/dir]
 *
 * Clients automatically pick up updates within ~1 minute via ETag conditional revalidation.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultMirrorTarget, syncDirectoryToCloud } from "./r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_INPUT = path.join(REPO_ROOT, "data", "loom-engine", "assistants", "catalog.json");
const DEFAULT_TARGET = defaultMirrorTarget("assistants");
const VALID_ROLES = new Set(["planning", "brand", "ux", "motion", "research"]);
const SAFE_ID = /^[a-zA-Z0-9._-]{1,128}$/;

function parseArgs(argv) {
  let dryRun = false;
  let inputFile = DEFAULT_INPUT;
  let target = DEFAULT_TARGET;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--input" && argv[i + 1]) {
      inputFile = path.resolve(argv[++i]);
    } else if (arg === "--target" && argv[i + 1]) {
      target = argv[++i];
    }
  }
  return { dryRun, inputFile, target };
}

function validateItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Assistants catalog contains 0 items");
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
      throw new Error(`Duplicate assistant id: ${id}`);
    }
    seen.add(id);
    if (typeof item.name !== "string" || !item.name.trim()) {
      throw new Error(`Assistant "${id}" missing name`);
    }
    if (typeof item.summary !== "string" || !item.summary.trim()) {
      throw new Error(`Assistant "${id}" missing summary`);
    }
    if (typeof item.instructions !== "string" || !item.instructions.trim()) {
      throw new Error(`Assistant "${id}" missing instructions`);
    }
    const role =
      typeof item.role === "string" && VALID_ROLES.has(item.role) ? item.role : "planning";
    return { ...item, id, role };
  });
}

async function main() {
  const { dryRun, inputFile, target } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(inputFile)) {
    throw new Error(`Assistants catalog not found: ${inputFile}`);
  }
  const raw = JSON.parse(fs.readFileSync(inputFile, "utf8"));
  const items = validateItems(Array.isArray(raw) ? raw : raw?.items);

  const manifest = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    totalCount: items.length,
    items,
  };
  const payload = `${JSON.stringify(manifest, null, 2)}\n`;

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-assistants-sync-"));
  try {
    fs.chmodSync(stageDir, 0o755);
    fs.writeFileSync(path.join(stageDir, "index.json"), payload, "utf8");
    process.stdout.write(`Prepared ${items.length} curated assistants (${payload.length} bytes)\n`);

    if (dryRun) {
      process.stdout.write(`Dry-run complete. Staged at: ${stageDir}\n`);
      return;
    }

    syncDirectoryToCloud(stageDir, target, {
      deleteExtraneous: false,
      indexMaxAgeSeconds: 60,
    });
    process.stdout.write(`Synced assistants catalog to ${target}\n`);
  } finally {
    if (!dryRun) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  process.stderr.write(
    `sync-assistants-cloud failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
