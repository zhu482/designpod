#!/usr/bin/env node
/**
 * Publishes official V7 Design Systems cleanly across both production tiers:
 *   1. Cloudflare R2 (`odb-r2:odb-assets/design-systems/media/`) — immutable 1-year media (thumbs + keyframes + fullpages)
 *   2. Private authenticated search server (`zz-tencent-lh:/opt/aesthetic-data/design-systems`) — atomic swap + hot reload
 *   3. Edge CDN warm-up across every published cover thumbnail so first-time visitors never hit cold R2 origin latency.
 *
 * Usage:
 *   node scripts/cloud/sync-design-systems-cloud.mjs --dry-run
 *   node scripts/cloud/sync-design-systems-cloud.mjs
 *   node scripts/cloud/sync-design-systems-cloud.mjs --prune-legacy-r2
 *   node scripts/cloud/sync-design-systems-cloud.mjs --warm-only
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { defaultMirrorTarget } from "./r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const DEFAULT_CATALOG_DIR = path.join(REPO_ROOT, "data/loom-engine/design-systems/default");
const SHARED_MEDIA_DIR = path.join(REPO_ROOT, "data/loom-engine/design-systems/shared-media");
const CDN_ORIGIN =
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: operator CLI override, not a turbo build input
  (process.env.DESIGNPOD_ASSETS_MIRROR_URL?.trim() || "https://assets.bezier.top").replace(
    /\/+$/,
    "",
  );
const SEARCH_HOST =
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: operator CLI override, not a turbo build input
  process.env.DESIGNPOD_SEARCH_SSH_HOST?.trim() || "zz-tencent-lh";
const REMOTE_LIVE_DIR = "/opt/aesthetic-data/design-systems";
const REMOTE_STAGE_DIR = "/opt/aesthetic-data/design-systems-v7-staging";

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: "inherit", ...opts });
}

function readCatalogSummary(catalogDir) {
  const indexPath = path.join(catalogDir, "index.json");
  const raw = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const summaries = Array.isArray(raw.summaries) ? raw.summaries : [];
  const covers = [];
  const heroFrames = [];
  for (const s of summaries) {
    if (typeof s.coverImageUrl === "string" && s.coverImageUrl.trim()) {
      const fn = s.coverImageUrl.trim().replace(/^\/api\/loom\/design-systems\/media\//, "");
      if (fn) covers.push(fn);
    }
    const frames = Array.isArray(s.previewFrames) ? s.previewFrames : [];
    const hero = frames.find((f) => f && typeof f.url === "string" && !/fullpage/i.test(f.url));
    if (hero?.url) {
      const fn = hero.url.trim().replace(/^\/api\/loom\/design-systems\/media\//, "");
      if (fn) heroFrames.push(fn);
    }
  }
  return {
    total: summaries.length,
    covers: Array.from(new Set(covers)),
    heroFrames: Array.from(new Set(heroFrames)),
  };
}

async function warmCdnUrls(filenames, concurrency = 8) {
  const urls = filenames.map(
    (fn) => `${CDN_ORIGIN}/design-systems/media/${encodeURIComponent(fn)}`,
  );
  const latencies = [];
  let ok = 0;
  let hits = 0;
  let misses = 0;
  let failed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < urls.length) {
      const idx = cursor++;
      const url = urls[idx];
      let succeeded = false;
      let lastCf = "";
      let lastElapsed = 0;
      for (let attempt = 0; attempt < 3 && !succeeded; attempt++) {
        const t0 = Date.now();
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
          await res.arrayBuffer();
          lastElapsed = Date.now() - t0;
          if (res.ok) {
            succeeded = true;
            lastCf = (res.headers.get("cf-cache-status") || "").toUpperCase();
          }
        } catch {
          // retry transient edge timeout
        }
      }
      if (succeeded) {
        ok += 1;
        latencies.push(lastElapsed);
        if (lastCf === "HIT") hits += 1;
        else misses += 1;
      } else {
        failed += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()));
  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p90 = latencies[Math.floor(latencies.length * 0.9)] ?? 0;
  console.log(
    `[edge-warm] total=${urls.length} ok=${ok} failed=${failed} cfHit=${hits} cfMiss=${misses} p50=${p50}ms p90=${p90}ms`,
  );
  if (failed > 0) {
    throw new Error(`Edge warm-up failed for ${failed}/${urls.length} covers`);
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const pruneLegacyR2 = args.has("--prune-legacy-r2");
  const warmOnly = args.has("--warm-only");
  const skipWarm = args.has("--skip-warm");

  const { total, covers, heroFrames } = readCatalogSummary(DEFAULT_CATALOG_DIR);
  const r2MediaTarget = `${defaultMirrorTarget("design-systems")}/media`;
  console.log(
    `[sync-design-systems] catalog=${total} items, covers=${covers.length}, heroFrames=${heroFrames.length}, r2=${r2MediaTarget}, searchHost=${SEARCH_HOST}`,
  );
  if (dryRun) return;

  if (!warmOnly) {
    console.log("\n[1/3] Uploading V7 media (thumbnails + keyframes + fullpages) to R2...");
    run("rclone", [
      "copy",
      SHARED_MEDIA_DIR,
      r2MediaTarget,
      "--include",
      "v7-*",
      "--header-upload",
      "Cache-Control: public, max-age=31536000, immutable",
      "--s3-no-check-bucket",
      "--transfers",
      "16",
      "--checkers",
      "32",
      "--retries",
      "3",
      "--low-level-retries",
      "6",
    ]);

    console.log("\n[2/3] Staging catalog JSONs on search server and hot-reloading...");
    run(
      "rsync",
      [
        "-az",
        "--delete",
        "--exclude",
        "._*",
        "--exclude",
        ".DS_Store",
        `${DEFAULT_CATALOG_DIR}/`,
        `${SEARCH_HOST}:${REMOTE_STAGE_DIR}/`,
      ],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } },
    );

    const swapAndReload = `
set -euo pipefail
test -f ${REMOTE_STAGE_DIR}/index.json
chmod 700 ${REMOTE_STAGE_DIR}
chmod 755 ${REMOTE_STAGE_DIR}/items
rm -rf ${REMOTE_LIVE_DIR}-old
mv ${REMOTE_LIVE_DIR} ${REMOTE_LIVE_DIR}-old
mv ${REMOTE_STAGE_DIR} ${REMOTE_LIVE_DIR}
python3 - << "PY"
import json, urllib.request
env = {}
with open("/opt/aesthetic-data/.env") as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line: continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip("'\\"")
req = urllib.request.Request(
    "http://127.0.0.1:8791/v1/admin/reload",
    data=b"{}",
    headers={"Authorization": f"Bearer {env['AESTHETIC_ADMIN_KEY']}", "Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req, timeout=20) as resp:
    out = json.loads(resp.read().decode())
print("[search-reload]", out)
assert out.get("channelCounts", {}).get("design_systems") == ${total}, f"Expected ${total}, got {out}"
PY
rm -rf ${REMOTE_LIVE_DIR}-old
`;
    run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", SEARCH_HOST, swapAndReload]);

    if (pruneLegacyR2) {
      console.log("\n[2.5/3] Pruning legacy non-v7 objects from R2...");
      run("rclone", [
        "delete",
        r2MediaTarget,
        "--exclude",
        "v7-*",
        "--s3-no-check-bucket",
        "--transfers",
        "32",
        "--checkers",
        "32",
        "--retries",
        "3",
        "--low-level-retries",
        "6",
      ]);
    }
  }

  if (!skipWarm) {
    console.log(
      "\n[3/3] Warming Cloudflare edge cache for all cover thumbnails + detail hero screens...",
    );
    await warmCdnUrls(covers, 8);
    await warmCdnUrls(heroFrames, 8);
    await warmCdnUrls(heroFrames.slice(0, 24), 8);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
