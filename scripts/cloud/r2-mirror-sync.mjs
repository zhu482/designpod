import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Shared cloud-mirror publisher for ODB public asset packs.
 *
 * Defaults to Cloudflare R2 via local rclone remote (`odb-r2:odb-assets/<subdir>`),
 * setting long-lived immutable cache headers on versioned/hashed assets and a short
 * 5-minute cache header on mutable `index.json` manifests.
 *
 * Still supports legacy SSH/rsync targets (`host:/abs/path`) when passed explicitly
 * via `--target` or `DESIGNPOD_ASSETS_R2_TARGET`.
 */
export const DEFAULT_R2_BUCKET_TARGET =
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: operator CLI override, not a turbo build input
  process.env.DESIGNPOD_ASSETS_R2_TARGET?.trim() || "odb-r2:odb-assets";

export function defaultMirrorTarget(subdir) {
  const base = DEFAULT_R2_BUCKET_TARGET.replace(/\/+$/, "");
  const cleanSubdir = String(subdir || "").replace(/^\/+|\/+$/g, "");
  return cleanSubdir ? `${base}/${cleanSubdir}` : base;
}

export function isSshMirrorTarget(target) {
  return /^[^:]+:\//.test(String(target || "").trim());
}

function runWithRetry(cmd, cmdArgs, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      execFileSync(cmd, cmdArgs, { stdio: "inherit" });
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      process.stderr.write(`[retry ${attempt}/${retries - 1}] ${cmd} failed, retrying...\n`);
    }
  }
}

function syncViaSshRsync(localDir, target, { deleteExtraneous = false } = {}) {
  const sshOpts = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=15",
    "-o",
    "ServerAliveInterval=15",
  ];
  const colonIdx = target.indexOf(":");
  if (colonIdx > 0) {
    const host = target.slice(0, colonIdx);
    const remoteDir = target.slice(colonIdx + 1);
    runWithRetry("ssh", [...sshOpts, host, `mkdir -p ${remoteDir} && chmod 755 ${remoteDir}`]);
  }
  const rsyncArgs = [
    "-az",
    ...(deleteExtraneous ? ["--delete"] : []),
    "--chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r",
    "-e",
    `ssh ${sshOpts.join(" ")}`,
    `${localDir.replace(/\/+$/, "")}/`,
    target,
  ];
  runWithRetry("rsync", rsyncArgs);
  if (colonIdx > 0) {
    const host = target.slice(0, colonIdx);
    const remoteDir = target.slice(colonIdx + 1);
    runWithRetry("ssh", [...sshOpts, host, `chmod 755 ${remoteDir}`]);
  }
}

const PROTECTED_PRIVATE_CATALOG_PREFIXES = new Set([
  "design-systems",
  "web-inspiration",
  "slides-inspiration",
  "dataviz-inspiration",
  "visual-gallery",
  "mcp",
]);

function isProtectedCatalogR2Target(cleanTarget) {
  const subdir =
    cleanTarget
      .replace(/^[^:]+:[^/]+\/?/, "")
      .split("/")[0]
      ?.trim()
      .toLowerCase() ?? "";
  return PROTECTED_PRIVATE_CATALOG_PREFIXES.has(subdir);
}

function syncViaRcloneR2(
  localDir,
  target,
  { deleteExtraneous = false, transfers = 8, checkers = 16, indexMaxAgeSeconds = 300 } = {},
) {
  const cleanTarget = target.replace(/\/+$/, "");
  const protectManifests = isProtectedCatalogR2Target(cleanTarget);
  const commonFlags = [
    "--s3-no-check-bucket",
    "--transfers",
    String(transfers),
    "--checkers",
    String(checkers),
    "--retries",
    "3",
    "--low-level-retries",
    "6",
  ];

  const entries = fs.readdirSync(localDir);
  const hasIndexJson = entries.includes("index.json");
  const hasOtherEntries = entries.some(
    (name) => name !== "index.json" && !(protectManifests && name === "items"),
  );

  if (hasOtherEntries) {
    const subcmd = deleteExtraneous ? "sync" : "copy";
    runWithRetry("rclone", [
      subcmd,
      localDir,
      cleanTarget,
      ...(hasIndexJson ? ["--exclude", "/index.json"] : []),
      ...(protectManifests ? ["--exclude", "/*.json", "--exclude", "/items/**"] : []),
      "--header-upload",
      "Cache-Control: public, max-age=31536000, immutable",
      ...commonFlags,
    ]);
  }

  if (hasIndexJson) {
    if (protectManifests) {
      process.stdout.write(
        `[r2-mirror-sync] Skipped uploading index.json/items to protected public R2 target (${cleanTarget}). Sync private catalog JSONs to the authenticated search server instead.\n`,
      );
      return;
    }
    runWithRetry("rclone", [
      "copyto",
      path.join(localDir, "index.json"),
      `${cleanTarget}/index.json`,
      "--header-upload",
      `Cache-Control: public, max-age=${indexMaxAgeSeconds}`,
      ...commonFlags,
    ]);
  }
}

/**
 * Publishes `localDir` to either Cloudflare R2 (`odb-r2:odb-assets/<subdir>`)
 * or a legacy SSH target (`host:/abs/path`).
 */
export function syncDirectoryToCloud(localDir, target, options = {}) {
  const cleanTarget = String(target || "").trim();
  if (!cleanTarget) {
    throw new Error("syncDirectoryToCloud requires a non-empty target");
  }
  if (isSshMirrorTarget(cleanTarget)) {
    syncViaSshRsync(localDir, cleanTarget, options);
    return;
  }
  syncViaRcloneR2(localDir, cleanTarget, options);
}
