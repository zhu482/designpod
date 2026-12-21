#!/usr/bin/env node
// One-command local macOS signed + notarized desktop build & Cloudflare R2 CDN publish.
//
// Usage:
//   pnpm --filter @designpod/desktop release:mac:r2 [--skip-upload] [--skip-build] [--arch=arm64|x64|universal]
//
// Environment overrides:
//   DESIGNPOD_UPDATE_FEED_URL     Public CDN feed URL (default: https://assets.bezier.top/releases/desktop)
//   DESIGNPOD_R2_RELEASE_DEST     rclone destination  (default: odb-r2:odb-assets/releases/desktop)
//   DESIGNPOD_HOMEBREW_TAP_REPO   Homebrew tap repo   (default: zhu482/homebrew-designpod, "off" to skip)
//   APPLE_KEYCHAIN_PROFILE        notarytool keychain profile (default: designpod-notarize)
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { parse } from "yaml";

const execFileAsync = promisify(execFile);

const desktopRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const pkgPath = path.join(desktopRoot, "package.json");
const outDir = path.join(desktopRoot, "out");
const releaseFeedScript = path.join(desktopRoot, "scripts/release-feed.mjs");

const args = process.argv.slice(2);
const skipUpload = args.includes("--skip-upload");
const skipBuild = args.includes("--skip-build");
const archArg = args.find((a) => a.startsWith("--arch="))?.slice("--arch=".length) || "arm64";
if (!["arm64", "x64", "universal"].includes(archArg)) {
  throw new Error(`Unsupported --arch=${archArg}. Expected arm64, x64, or universal.`);
}

const feedUrl = (
  process.env.DESIGNPOD_UPDATE_FEED_URL?.trim() || "https://assets.bezier.top/releases/desktop"
).replace(/\/+$/, "");
const r2Dest = (
  process.env.DESIGNPOD_R2_RELEASE_DEST?.trim() || "odb-r2:odb-assets/releases/desktop"
).replace(/\/+$/, "");
const keychainProfile = process.env.APPLE_KEYCHAIN_PROFILE?.trim() || "designpod-notarize";

function run(cmd, cmdArgs, options = {}) {
  const { cwd = repoRoot, env = process.env, capture = false } = options;
  return execFileSync(cmd, cmdArgs, {
    cwd,
    env,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: capture ? "utf8" : undefined,
  });
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function compareSemver(a, b) {
  const ma = typeof a === "string" ? SEMVER_RE.exec(a.trim()) : null;
  const mb = typeof b === "string" ? SEMVER_RE.exec(b.trim()) : null;
  if (!ma || !mb) return null;
  for (let i = 1; i <= 3; i++) {
    const na = Number(ma[i]);
    const nb = Number(mb[i]);
    if (na < nb) return -1;
    if (na > nb) return 1;
  }
  return 0;
}

function log(message) {
  process.stdout.write(`\n==> ${message}\n`);
}

function preflight() {
  if (process.platform !== "darwin") {
    throw new Error("release-mac-r2.mjs must run on macOS.");
  }

  log("Checking Developer ID Application signing identity in Keychain");
  const identities = run("security", ["find-identity", "-v", "-p", "codesigning"], {
    capture: true,
  });
  if (!identities.includes("Developer ID Application:")) {
    throw new Error(
      "No valid 'Developer ID Application' certificate found in Keychain. Install it before releasing.",
    );
  }

  log(`Checking Apple notarization profile (${keychainProfile})`);
  const hasApiKeyEnv =
    process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER;
  const hasAppleIdEnv =
    process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID;
  if (!hasApiKeyEnv && !hasAppleIdEnv) {
    run("xcrun", ["notarytool", "history", "--keychain-profile", keychainProfile], {
      capture: true,
    });
  }

  if (!skipUpload) {
    log(`Checking rclone availability for ${r2Dest}`);
    run("rclone", ["version"], { capture: true });
  }
}

function findBuiltApp() {
  const candidateDirs = [
    path.join(outDir, `mac-${archArg}`),
    path.join(outDir, "mac-universal"),
    path.join(outDir, "mac"),
  ];
  for (const dir of candidateDirs) {
    const app = path.join(dir, "DesignPod.app");
    if (existsSync(app)) return app;
  }
  throw new Error(`Could not locate built DesignPod.app under ${outDir}`);
}

function verifyArtifacts(appPath) {
  log("Verifying packaged web & server entrypoints");
  for (const rel of [
    "Contents/Resources/web/index.html",
    "Contents/Resources/designpod-server/apps/web/dist/index.html",
    "Contents/Resources/designpod-server/manifest.json",
  ]) {
    if (!existsSync(path.join(appPath, rel))) {
      throw new Error(`Packaged app is missing required runtime file: ${rel}`);
    }
  }

  log("Verifying packaged app-update.yml feed");
  const appUpdateYml = path.join(appPath, "Contents/Resources/app-update.yml");
  run(process.execPath, [releaseFeedScript, "--verify", appUpdateYml], {
    env: { ...process.env, DESIGNPOD_UPDATE_FEED_URL: feedUrl },
  });

  log("Verifying code signature & Gatekeeper assessment");
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  run("spctl", ["--assess", "--type", "execute", "--verbose=4", appPath]);

  const latestMacPath = path.join(outDir, "latest-mac.yml");
  if (!existsSync(latestMacPath)) {
    throw new Error(`Missing ${latestMacPath}. electron-builder did not emit an update feed.`);
  }
  const latestMac = parse(readFileSync(latestMacPath, "utf8"));
  const referenced = new Set();
  if (typeof latestMac?.path === "string") referenced.add(latestMac.path);
  for (const entry of Array.isArray(latestMac?.files) ? latestMac.files : []) {
    if (typeof entry?.url === "string") referenced.add(entry.url);
  }
  if (referenced.size === 0) {
    throw new Error("latest-mac.yml does not reference any update archive.");
  }
  for (const name of referenced) {
    const full = path.join(outDir, name);
    if (!existsSync(full)) {
      throw new Error(`latest-mac.yml references missing file: ${name}`);
    }
  }
  return { latestMac, latestMacPath };
}

function collectUploadFiles(version) {
  const entries = readdirSync(outDir);
  const assets = [];
  for (const name of entries) {
    if (!name.includes(version)) continue;
    if (
      name.endsWith(".dmg") ||
      name.endsWith(".dmg.blockmap") ||
      name.endsWith(".zip") ||
      name.endsWith(".zip.blockmap")
    ) {
      assets.push(path.join(outDir, name));
    }
  }
  if (assets.length === 0) {
    throw new Error(`No release artifacts matching version ${version} found in ${outDir}`);
  }
  return assets;
}

function updateHomebrewCask(version) {
  const caskPath = path.join(repoRoot, "Casks", "designpod.rb");
  if (!existsSync(caskPath)) return;
  const dmgName = readdirSync(outDir).find(
    (name) => name.includes(version) && name.endsWith(".dmg"),
  );
  if (!dmgName) return;
  const sha256 = createHash("sha256")
    .update(readFileSync(path.join(outDir, dmgName)))
    .digest("hex");
  let cask = readFileSync(caskPath, "utf8");
  cask = cask.replace(/version "[^"]+"/, `version "${version}"`);
  cask = cask.replace(/sha256 (?::no_check|"[a-f0-9]{64}")/, `sha256 "${sha256}"`);
  writeFileSync(caskPath, cask);
  process.stdout.write(
    `Updated Casks/designpod.rb -> v${version} (sha256 ${sha256.slice(0, 12)}…)\n`,
  );
}

function syncHomebrewTap(version) {
  const tapRepo = process.env.DESIGNPOD_HOMEBREW_TAP_REPO?.trim() || "zhu482/homebrew-designpod";
  if (tapRepo.toLowerCase() === "off" || tapRepo.toLowerCase() === "none") return;
  const caskPath = path.join(repoRoot, "Casks", "designpod.rb");
  if (!existsSync(caskPath)) return;

  try {
    let existingSha = "";
    try {
      existingSha = run(
        "gh",
        ["api", `repos/${tapRepo}/contents/Casks/designpod.rb`, "--jq", ".sha"],
        { capture: true },
      ).trim();
    } catch {
      existingSha = "";
    }
    const contentB64 = readFileSync(caskPath).toString("base64");
    const ghArgs = [
      "api",
      "--method",
      "PUT",
      `repos/${tapRepo}/contents/Casks/designpod.rb`,
      "-f",
      `message=chore: bump designpod cask to v${version}`,
      "-f",
      `content=${contentB64}`,
    ];
    if (existingSha) ghArgs.push("-f", `sha=${existingSha}`);
    run("gh", ghArgs, { capture: true });
    process.stdout.write(`Synced ${tapRepo} Casks/designpod.rb -> v${version}\n`);
  } catch (error) {
    process.stderr.write(
      `[release-mac-r2] Warning: could not sync Homebrew tap ${tapRepo}: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
  }
}

async function pruneStaleHotUpdateManifest(version) {
  const hotManifestUrl = `${feedUrl}/hot-update-mac.json?t=${Date.now()}`;
  const response = await fetch(hotManifestUrl);
  if (response.status === 404) {
    process.stdout.write("No live hot-update-mac.json to prune.\n");
    return;
  }
  if (!response.ok) {
    throw new Error(`Failed to inspect live hot-update-mac.json: HTTP ${response.status}`);
  }
  const liveHot = await response.json();
  const cmp = compareSemver(liveHot?.version, version);
  if (cmp === null || cmp < 0) {
    log(
      `Pruning stale hot-update-mac.json (live: ${String(liveHot?.version ?? "invalid")}, shell: ${version})`,
    );
    run("rclone", ["deletefile", `${r2Dest}/hot-update-mac.json`]);
    const verifyDeleted = await fetch(`${feedUrl}/hot-update-mac.json?t=${Date.now()}`);
    if (verifyDeleted.status !== 404) {
      throw new Error(
        `Expected deleted hot-update-mac.json to return HTTP 404, got ${verifyDeleted.status}`,
      );
    }
    process.stdout.write("Stale hot-update-mac.json deleted and verified HTTP 404.\n");
  }
}

async function uploadToR2(version, latestMacPath) {
  const assets = collectUploadFiles(version);
  log(`Uploading ${assets.length} artifact(s) in parallel to ${r2Dest}`);
  const uploadStarted = Date.now();
  await Promise.all(
    assets.map(async (file) => {
      const name = path.basename(file);
      process.stdout.write(`  -> [start] ${name}\n`);
      const t0 = Date.now();
      await execFileAsync(
        "rclone",
        ["copyto", file, `${r2Dest}/${name}`, "--s3-upload-concurrency=8", "--s3-chunk-size=32M"],
        { cwd: repoRoot, env: process.env, maxBuffer: 10 * 1024 * 1024 },
      );
      process.stdout.write(`  -> [done]  ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);
    }),
  );
  process.stdout.write(
    `Uploaded ${assets.length} artifact(s) in ${((Date.now() - uploadStarted) / 1000).toFixed(1)}s\n`,
  );

  // Publish latest-mac.yml LAST so clients never observe a half-uploaded release.
  log(`Publishing latest-mac.yml to ${r2Dest}/latest-mac.yml`);
  run("rclone", ["copyto", latestMacPath, `${r2Dest}/latest-mac.yml`]);

  log(`Verifying live CDN feed at ${feedUrl}/latest-mac.yml`);
  const response = await fetch(`${feedUrl}/latest-mac.yml?t=${Date.now()}`);
  if (!response.ok) {
    throw new Error(`Live feed check failed: HTTP ${response.status}`);
  }
  const liveYaml = parse(await response.text());
  if (liveYaml?.version !== version) {
    throw new Error(`Live feed version mismatch: expected ${version}, got ${liveYaml?.version}`);
  }
  process.stdout.write(`Live feed verified: v${liveYaml.version} -> ${feedUrl}/latest-mac.yml\n`);
  await pruneStaleHotUpdateManifest(version);
}

async function main() {
  preflight();

  const originalPkg = readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(originalPkg);
  const version = pkg.version;

  if (!skipBuild) {
    try {
      log(`Configuring generic R2 update feed (${feedUrl}) for v${version}`);
      run(process.execPath, [releaseFeedScript, pkgPath], {
        env: { ...process.env, DESIGNPOD_UPDATE_FEED_URL: feedUrl },
      });

      log("Building web frontend, desktop main/preload, and fresh local server bundle");
      run("pnpm", ["--filter", "@designpod/web", "build"]);
      run("pnpm", ["--filter", "@designpod/desktop", "build"]);
      run("pnpm", ["--filter", "@designpod/desktop", "prepare:local", "--", "--postgres-only"]);
      run("pnpm", [
        "--filter",
        "@designpod/desktop",
        "prepare:local",
        "--",
        "--server-only",
        "--force",
      ]);

      log(`Packaging, signing, and notarizing DesignPod v${version} (mac ${archArg})`);
      const builderEnv = {
        ...process.env,
        APPLE_KEYCHAIN_PROFILE: keychainProfile,
      };
      run(
        "pnpm",
        [
          "--filter",
          "@designpod/desktop",
          "exec",
          "electron-builder",
          "--mac",
          `--${archArg}`,
          "--publish",
          "never",
        ],
        { env: builderEnv },
      );
    } finally {
      // Always restore package.json so the working tree never carries release-only publish config.
      writeFileSync(pkgPath, originalPkg);
    }
  }

  const appPath = findBuiltApp();
  const { latestMac, latestMacPath } = verifyArtifacts(appPath);
  process.stdout.write(
    `\nVerified signed & notarized build: DesignPod v${latestMac.version} (${appPath})\n`,
  );

  if (skipUpload) {
    log("Skipping R2 upload (--skip-upload)");
    return;
  }

  await uploadToR2(latestMac.version, latestMacPath);
  updateHomebrewCask(latestMac.version);
  syncHomebrewTap(latestMac.version);
}

main().catch((error) => {
  process.stderr.write(
    `\n[release-mac-r2] ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
