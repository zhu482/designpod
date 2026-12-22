#!/usr/bin/env node
// One-command end-to-end macOS release pipeline for DesignPod:
//   1. Build web, desktop main/preload, and fresh local server bundle
//   2. Package, Developer ID sign, and Apple notarize DMG + ZIP + blockmaps
//   3. Upload artifacts + latest-mac.yml to Cloudflare R2 CDN & prune stale hot-update manifest
//   4. Update Casks/designpod.rb (version + DMG sha256) and sync zhu482/homebrew-designpod tap
//   5. Commit release metadata, tag v<version>, and push main + tag to GitHub
//   6. Create/update GitHub Release v<version> marked as Latest
//   7. Verify every live distribution channel (R2 feed, DMG HEAD, designpod.cc /api/release &
//      /download/mac redirect, Homebrew tap, and GitHub Latest Release)
//
// Usage:
//   pnpm --filter @designpod/desktop release:mac:r2 [options]
//
// Options:
//   --verify-only            Skip build/upload/git/release writes and audit all live channels
//   --skip-build             Reuse existing artifacts in apps/desktop/out
//   --skip-upload            Build & verify locally without publishing to R2/GitHub/Homebrew
//   --skip-git-release       Do not commit/tag/push release metadata to git
//   --skip-github-release    Do not create/update the GitHub Release
//   --arch=arm64|x64|universal  Target architecture (default: arm64)
//   --summary="..."          Optional short summary appended to `release: vX.Y.Z — <summary>`
//   --notes-file=<path>      Optional Markdown file for GitHub Release notes
//
// Environment overrides:
//   DESIGNPOD_UPDATE_FEED_URL     Public CDN feed URL (default: https://assets.bezier.top/releases/desktop)
//   DESIGNPOD_R2_RELEASE_DEST     rclone destination  (default: odb-r2:odb-assets/releases/desktop)
//   DESIGNPOD_HOMEBREW_TAP_REPO   Homebrew tap repo   (default: zhu482/homebrew-designpod, "off" to skip)
//   DESIGNPOD_GITHUB_REPO         Main GitHub repo    (default: zhu482/designpod, "off" to skip)
//   DESIGNPOD_SITE_URL            Official website    (default: https://designpod.cc, "off" to skip)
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
const verifyOnly = args.includes("--verify-only");
const skipUpload = args.includes("--skip-upload");
const skipBuild = args.includes("--skip-build");
const skipGitRelease = args.includes("--skip-git-release");
const skipGithubRelease = args.includes("--skip-github-release");
const archArg = args.find((a) => a.startsWith("--arch="))?.slice("--arch=".length) || "arm64";
const summaryArg = args
  .find((a) => a.startsWith("--summary="))
  ?.slice("--summary=".length)
  ?.trim();
const notesFileArg = args
  .find((a) => a.startsWith("--notes-file="))
  ?.slice("--notes-file=".length)
  ?.trim();

if (!["arm64", "x64", "universal"].includes(archArg)) {
  throw new Error(`Unsupported --arch=${archArg}. Expected arm64, x64, or universal.`);
}

const feedUrl = (
  process.env.DESIGNPOD_UPDATE_FEED_URL?.trim() || "https://assets.bezier.top/releases/desktop"
).replace(/\/+$/, "");
const r2Dest = (
  process.env.DESIGNPOD_R2_RELEASE_DEST?.trim() || "odb-r2:odb-assets/releases/desktop"
).replace(/\/+$/, "");
const tapRepo = process.env.DESIGNPOD_HOMEBREW_TAP_REPO?.trim() || "zhu482/homebrew-designpod";
const githubRepo = process.env.DESIGNPOD_GITHUB_REPO?.trim() || "zhu482/designpod";
const siteUrl = (process.env.DESIGNPOD_SITE_URL?.trim() || "https://designpod.cc").replace(
  /\/+$/,
  "",
);
const keychainProfile = process.env.APPLE_KEYCHAIN_PROFILE?.trim() || "designpod-notarize";

function isEnabled(value) {
  const lower = String(value ?? "")
    .trim()
    .toLowerCase();
  return Boolean(lower) && lower !== "off" && lower !== "none";
}

function run(cmd, cmdArgs, options = {}) {
  const { cwd = repoRoot, env = process.env, capture = false } = options;
  return execFileSync(cmd, cmdArgs, {
    cwd,
    env,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: capture ? "utf8" : undefined,
  });
}

async function runWithRetry(cmd, cmdArgs, options = {}, attempts = 3, delayMs = 3000) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return run(cmd, cmdArgs, options);
    } catch (error) {
      lastError = error;
      if (i < attempts - 1) {
        process.stderr.write(
          `[release-mac-r2] ${cmd} failed (attempt ${i + 1}/${attempts}), retrying in ${delayMs / 1000}s...\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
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

    if (isEnabled(tapRepo) || (!skipGithubRelease && isEnabled(githubRepo))) {
      log("Checking GitHub CLI authentication");
      run("gh", ["auth", "status"], { capture: true });
    }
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
  if (!dmgName) {
    throw new Error(
      `Could not locate DMG for v${version} under ${outDir} to update Casks/designpod.rb`,
    );
  }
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

async function syncHomebrewTap(version) {
  if (!isEnabled(tapRepo)) return;
  const caskPath = path.join(repoRoot, "Casks", "designpod.rb");
  if (!existsSync(caskPath)) return;

  let existingSha = "";
  try {
    existingSha = (
      await runWithRetry(
        "gh",
        ["api", `repos/${tapRepo}/contents/Casks/designpod.rb`, "--jq", ".sha"],
        { capture: true },
      )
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
  await runWithRetry("gh", ghArgs, { capture: true });
  process.stdout.write(`Synced ${tapRepo} Casks/designpod.rb -> v${version}\n`);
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

async function commitAndPushReleaseTag(version) {
  if (skipGitRelease) {
    log("Skipping git release commit & tag (--skip-git-release)");
    return;
  }

  const tag = `v${version}`;
  const allowedPaths = new Set(["apps/desktop/package.json", "Casks/designpod.rb"]);
  const statusLines = run("git", ["status", "--porcelain"], { capture: true })
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);

  const unexpected = statusLines
    .map((line) => line.slice(3))
    .filter((file) => !allowedPaths.has(file));
  if (unexpected.length > 0) {
    throw new Error(
      `Refusing to auto-commit release ${tag}: working tree has unrelated changes (${unexpected.slice(0, 5).join(", ")}). Commit feature changes first or pass --skip-git-release.`,
    );
  }

  if (statusLines.length > 0) {
    const fallbackSummary = run("git", ["log", "-1", "--pretty=%s"], { capture: true }).trim();
    const subject = summaryArg
      ? `release: ${tag} — ${summaryArg}`
      : `release: ${tag} — ${fallbackSummary.slice(0, 90)}`;
    log(`Committing release metadata (${subject})`);
    run("git", ["add", "apps/desktop/package.json", "Casks/designpod.rb"]);
    run("git", ["commit", "-m", subject]);
  }

  const existingTag = run("git", ["tag", "--list", tag], { capture: true }).trim();
  if (!existingTag) {
    log(`Tagging ${tag}`);
    run("git", ["tag", tag]);
  }

  log(`Pushing main and ${tag} to origin`);
  await runWithRetry("git", ["push", "origin", "main", tag]);
}

function buildDefaultReleaseNotes(version) {
  const tag = `v${version}`;
  let prevTag = "";
  try {
    prevTag = run(
      "gh",
      ["release", "view", "--repo", githubRepo, "--json", "tagName", "-q", ".tagName"],
      {
        capture: true,
      },
    ).trim();
  } catch {
    prevTag = "";
  }

  const range = prevTag && prevTag !== tag ? `${prevTag}..${tag}` : `${tag}~5..${tag}`;
  let commits = [];
  try {
    commits = run("git", ["log", "--no-merges", "--pretty=%s", range], { capture: true })
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("release:"));
  } catch {
    commits = [];
  }

  const dmgUrl = `${feedUrl}/DesignPod-${version}-${archArg}.dmg`;
  const bullets =
    commits.length > 0
      ? commits.map((line) => `- ${line}`).join("\n")
      : `- DesignPod ${tag} signed & notarized macOS desktop release.`;

  const heading =
    prevTag && prevTag !== tag ? `## What's Changed (${prevTag} → ${tag})` : "## What's Changed";
  const downloadLines = [
    `- **Apple Silicon DMG**: ${dmgUrl}`,
    ...(isEnabled(siteUrl) ? [`- **Always-latest redirect**: ${siteUrl}/download/mac`] : []),
    "- **Homebrew**: `brew upgrade --cask designpod`",
  ];

  return `${heading}\n\n${bullets}\n\n### macOS Direct Download (Signed & Notarized)\n${downloadLines.join("\n")}\n`;
}

async function publishGitHubRelease(version) {
  if (skipGithubRelease || !isEnabled(githubRepo)) {
    log("Skipping GitHub Release creation");
    return;
  }

  const tag = `v${version}`;
  const title = `DesignPod ${tag}`;
  const notes = notesFileArg
    ? readFileSync(path.resolve(repoRoot, notesFileArg), "utf8")
    : buildDefaultReleaseNotes(version);

  let exists = false;
  try {
    await runWithRetry("gh", ["release", "view", tag, "--repo", githubRepo], { capture: true });
    exists = true;
  } catch {
    exists = false;
  }

  if (exists) {
    log(`Updating GitHub Release ${tag} (Latest) on ${githubRepo}`);
    await runWithRetry("gh", [
      "release",
      "edit",
      tag,
      "--repo",
      githubRepo,
      "--title",
      title,
      "--notes",
      notes,
      "--latest",
    ]);
  } else {
    log(`Creating GitHub Release ${tag} (Latest) on ${githubRepo}`);
    await runWithRetry("gh", [
      "release",
      "create",
      tag,
      "--repo",
      githubRepo,
      "--title",
      title,
      "--notes",
      notes,
      "--latest",
    ]);
  }
}

async function fetchJsonWithRetry(url, expectVersion, attempts = 6, delayMs = 12_000) {
  let lastData = null;
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`${url} returned HTTP ${res.status}`);
    }
    lastData = await res.json();
    if (lastData?.version === expectVersion) return lastData;
    if (i < attempts - 1) {
      process.stdout.write(
        `  waiting for edge cache on ${url} (saw v${lastData?.version ?? "?"}, want v${expectVersion})…\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return lastData;
}

async function verifyLiveChannels(version) {
  log(`Verifying all live distribution channels for v${version}`);
  const checks = [];
  const expectedDmg = `DesignPod-${version}-${archArg}.dmg`;

  // 1. Local Cask matches package.json version
  const caskPath = path.join(repoRoot, "Casks", "designpod.rb");
  const caskText = existsSync(caskPath) ? readFileSync(caskPath, "utf8") : "";
  const localCaskVersion = /version "([^"]+)"/.exec(caskText)?.[1] ?? null;
  checks.push({
    name: "Local Casks/designpod.rb",
    ok: localCaskVersion === version,
    detail: `v${localCaskVersion ?? "missing"}`,
  });

  // 2. R2 latest-mac.yml feed
  const feedRes = await fetch(`${feedUrl}/latest-mac.yml?t=${Date.now()}`);
  const feedYaml = feedRes.ok ? parse(await feedRes.text()) : null;
  checks.push({
    name: "R2 CDN latest-mac.yml",
    ok: feedRes.ok && feedYaml?.version === version,
    detail: feedRes.ok ? `v${feedYaml?.version ?? "?"}` : `HTTP ${feedRes.status}`,
  });

  // 3. R2 DMG direct download reachable
  const dmgHead = await fetch(`${feedUrl}/${expectedDmg}`, { method: "HEAD" });
  checks.push({
    name: `R2 DMG (${expectedDmg})`,
    ok: dmgHead.ok,
    detail: `HTTP ${dmgHead.status}`,
  });

  // 4. Official website /api/release & /download/mac redirect
  if (isEnabled(siteUrl)) {
    const apiRelease = await fetchJsonWithRetry(
      `${siteUrl}/api/release`,
      version,
      verifyOnly ? 1 : 6,
    );
    checks.push({
      name: `${siteUrl}/api/release`,
      ok: apiRelease?.version === version && String(apiRelease?.dmgUrl ?? "").includes(expectedDmg),
      detail: `v${apiRelease?.version ?? "?"} -> ${apiRelease?.dmgFile ?? "?"}`,
    });

    const dlRes = await fetch(`${siteUrl}/download/mac`, {
      method: "HEAD",
      redirect: "manual",
    });
    const location = dlRes.headers.get("location") ?? "";
    checks.push({
      name: `${siteUrl}/download/mac`,
      ok: dlRes.status === 302 && location.includes(expectedDmg),
      detail: `HTTP ${dlRes.status} -> ${location || "missing"}`,
    });
  }

  // 5. Homebrew tap remote Cask
  if (isEnabled(tapRepo)) {
    let tapVersion = null;
    try {
      const b64 = run(
        "gh",
        ["api", `repos/${tapRepo}/contents/Casks/designpod.rb`, "--jq", ".content"],
        { capture: true },
      ).trim();
      const decoded = Buffer.from(b64, "base64").toString("utf8");
      tapVersion = /version "([^"]+)"/.exec(decoded)?.[1] ?? null;
    } catch {
      tapVersion = null;
    }
    checks.push({
      name: `Homebrew Tap (${tapRepo})`,
      ok: tapVersion === version,
      detail: `v${tapVersion ?? "error"}`,
    });
  }

  // 6. GitHub Latest Release
  if (isEnabled(githubRepo)) {
    let latestTag = null;
    try {
      latestTag = run(
        "gh",
        ["release", "view", "--repo", githubRepo, "--json", "tagName", "-q", ".tagName"],
        { capture: true },
      ).trim();
    } catch {
      latestTag = null;
    }
    checks.push({
      name: `GitHub Latest Release (${githubRepo})`,
      ok: latestTag === `v${version}`,
      detail: latestTag ?? "missing",
    });
  }

  for (const item of checks) {
    process.stdout.write(`  [${item.ok ? "OK" : "FAIL"}] ${item.name}: ${item.detail}\n`);
  }

  const failed = checks.filter((item) => !item.ok);
  if (failed.length > 0) {
    throw new Error(
      `Channel verification failed (${failed.length}/${checks.length}): ${failed.map((f) => `${f.name}=${f.detail}`).join(", ")}`,
    );
  }
  process.stdout.write(
    `\nAll ${checks.length} live release channels verified in sync at v${version}.\n`,
  );
}

async function main() {
  const originalPkg = readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(originalPkg);
  const version = pkg.version;

  if (verifyOnly) {
    await verifyLiveChannels(version);
    return;
  }

  preflight();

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
    log("Skipping R2 upload, Git release, and GitHub Release (--skip-upload)");
    return;
  }

  await uploadToR2(latestMac.version, latestMacPath);
  updateHomebrewCask(latestMac.version);
  await syncHomebrewTap(latestMac.version);
  await commitAndPushReleaseTag(latestMac.version);
  await publishGitHubRelease(latestMac.version);
  await verifyLiveChannels(latestMac.version);
}

main().catch((error) => {
  process.stderr.write(
    `\n[release-mac-r2] ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
