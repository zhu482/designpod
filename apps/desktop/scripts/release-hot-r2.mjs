#!/usr/bin/env node
// Builds a compact, Ed25519-signed two-layer hot-update archive (`hot-update-<version>.tar.gz`
// + `hot-update-mac.json`) containing only the web bundle, bundled JS server entrypoints,
// Prisma migrations, and runtime resources — keeping the Electron shell, Postgres, and
// node_modules pinned in `.app`.
//
// Usage:
//   pnpm --filter @designpod/desktop release:hot:r2 [--dry-run] [--skip-web-build] [--min-shell=X.Y.Z]
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { buildSlimServerEntrypoints } from "../../../scripts/build-server.mjs";

const desktopRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const outDir = path.join(desktopRoot, "out");
const pkgPath = path.join(desktopRoot, "package.json");
const bundledServerDir = path.join(desktopRoot, "build", "designpod-server");
const serverBundleJsonPath = path.join(desktopRoot, "build", "server-bundle.json");
const publicKeySourcePath = path.join(desktopRoot, "src/main/updates/hot-update-public-key.ts");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const skipWebBuild = args.includes("--skip-web-build");
const minShellArg =
  args.find((a) => a.startsWith("--min-shell="))?.slice("--min-shell=".length) || "";

const feedUrl = (
  process.env.DESIGNPOD_UPDATE_FEED_URL?.trim() || "https://assets.bezier.top/releases/desktop"
).replace(/\/+$/, "");
const r2Dest = (
  process.env.DESIGNPOD_R2_RELEASE_DEST?.trim() || "odb-r2:odb-assets/releases/desktop"
).replace(/\/+$/, "");
const privateKeyPath =
  process.env.DESIGNPOD_HOT_UPDATE_PRIVATE_KEY?.trim() ||
  path.join(process.env.HOME || "", ".config", "designpod", "hot-update-private.pem");

const ENTRYPOINTS = {
  api: ["apps/api/src/index.ts", "apps/api/dist/index.js"],
  worker: ["apps/worker/src/index.ts", "apps/worker/dist/index.js"],
  web: ["apps/web/server/standalone-server.ts", "apps/web/dist-server/index.js"],
  migrate: ["apps/api/src/cli/migrate-database.ts", "apps/api/dist/cli/migrate-database.js"],
};

const SKIP_STATIC_AT_RUNTIME = /\.map$|\.d\.[cm]?ts$/;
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

async function assertHotVersionNotBehindShellFeed(hotVersion) {
  const shellFeedUrl = `${feedUrl}/latest-mac.yml?t=${Date.now()}`;
  let response;
  try {
    response = await fetch(shellFeedUrl);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (!dryRun) {
      throw new Error(
        `Could not check live shell feed (${shellFeedUrl}) before publishing hot update: ${detail}`,
      );
    }
    process.stderr.write(
      `[release-hot-r2] Warning: could not check live shell feed (${shellFeedUrl}) during dry run: ${detail}\n`,
    );
    return;
  }
  if (response.status === 404) return;
  if (!response.ok) {
    if (!dryRun) {
      throw new Error(
        `Could not check live shell feed (${shellFeedUrl}) before publishing hot update: HTTP ${response.status}`,
      );
    }
    process.stderr.write(
      `[release-hot-r2] Warning: live shell feed check returned HTTP ${response.status} during dry run.\n`,
    );
    return;
  }
  const liveShell = parse(await response.text());
  const cmp = compareSemver(hotVersion, liveShell?.version);
  if (cmp !== null && cmp < 0) {
    throw new Error(
      `Refusing to publish hot update v${hotVersion}: it is behind live shell feed v${liveShell.version} (${feedUrl}/latest-mac.yml).`,
    );
  }
}

function extractPublicKeyPem() {
  const source = fs.readFileSync(publicKeySourcePath, "utf8");
  const match = /`([^`]*BEGIN PUBLIC KEY[^`]*END PUBLIC KEY[^`]*)`/.exec(source);
  if (!match) {
    throw new Error(`Could not locate HOT_UPDATE_PUBLIC_KEY_PEM in ${publicKeySourcePath}`);
  }
  return match[1];
}

function canonicalPayload(manifest) {
  return JSON.stringify({
    depsHash: manifest.depsHash,
    minShellVersion: manifest.minShellVersion,
    releaseDate: manifest.releaseDate,
    sha512: manifest.sha512,
    size: manifest.size,
    url: manifest.url,
    version: manifest.version,
  });
}

function copyFiltered(from, to) {
  fs.cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !SKIP_STATIC_AT_RUNTIME.test(source),
  });
}

function copyWorkspaceNodeModules(baseSourceDir, stageDir) {
  for (const group of ["apps", "packages"]) {
    const groupDir = path.join(baseSourceDir, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const srcNm = path.join(groupDir, entry.name, "node_modules");
      if (!fs.existsSync(srcNm)) continue;
      const destNm = path.join(stageDir, group, entry.name, "node_modules");
      fs.mkdirSync(path.dirname(destNm), { recursive: true });
      fs.cpSync(srcNm, destNm, { recursive: true, verbatimSymlinks: true });
    }
  }
}

function verifyHotStage(stageDir, baseServerDir, stagedEntrypoints) {
  const tempLinks = [];
  const tempNm = path.join(stageDir, "node_modules");
  fs.symlinkSync(path.join(baseServerDir, "node_modules"), tempNm);
  tempLinks.push(tempNm);
  const baseInfra = path.join(baseServerDir, "infra");
  if (fs.existsSync(baseInfra)) {
    const tempInfra = path.join(stageDir, "infra");
    fs.symlinkSync(baseInfra, tempInfra);
    tempLinks.push(tempInfra);
  }

  try {
    const cleanEnv = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      NODE_ENV: "production",
      DESIGNPOD_ENV_FILE: "none",
    };
    const fatalImportPattern =
      /ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|Cannot find module|Cannot find package|SyntaxError/i;

    for (const [name, relPath] of Object.entries(stagedEntrypoints)) {
      const entryUrl = pathToFileURL(path.join(stageDir, relPath)).href;
      const result = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `await import(${JSON.stringify(entryUrl)}); process.exit(0);`,
        ],
        { cwd: stageDir, env: cleanEnv, encoding: "utf8", timeout: 15_000 },
      );
      const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
      if (result.error) {
        throw new Error(
          `Hot-update entrypoint "${name}" failed to launch: ${result.error.message}`,
        );
      }
      if (result.signal === "SIGTERM" || fatalImportPattern.test(combined)) {
        throw new Error(
          `Hot-update entrypoint "${name}" failed module resolution:\n${combined.slice(0, 1500)}`,
        );
      }
      if (name === "web" && result.status !== 0) {
        throw new Error(
          `Hot-update entrypoint "web" exited with status ${result.status}:\n${combined.slice(0, 1500)}`,
        );
      }
    }

    const migrationsDir = path.join(stageDir, "packages/db/prisma/migrations");
    if (!fs.existsSync(migrationsDir)) {
      throw new Error(`Bundled SQL migrations directory not found at ${migrationsDir}`);
    }

    const chunksDir = path.join(stageDir, "chunks");
    const codexChunk = fs
      .readdirSync(chunksDir)
      .find((file) => file.startsWith("openai-codex-") && file.endsWith(".js"));
    if (!codexChunk) {
      throw new Error("Hot-update bundle is missing pi-ai openai-codex lazy chunk");
    }
    const codexUrl = pathToFileURL(path.join(chunksDir, codexChunk)).href;
    const codexCheck = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const mod = await import(${JSON.stringify(codexUrl)}); if (!mod.openaiCodexOAuth) throw new Error("missing openaiCodexOAuth"); process.exit(0);`,
      ],
      { cwd: stageDir, env: cleanEnv, encoding: "utf8", timeout: 15_000 },
    );
    if (codexCheck.error || codexCheck.status !== 0) {
      throw new Error(
        `Hot-update openai-codex lazy chunk failed to load:\n${codexCheck.stdout ?? ""}\n${codexCheck.stderr ?? ""}`,
      );
    }

    process.stdout.write(
      `Verified hot-update entrypoints (${Object.keys(stagedEntrypoints).join(", ")}) + pi-ai OAuth chunks + native SQL migrations\n`,
    );
  } finally {
    for (const linkPath of tempLinks) {
      fs.rmSync(linkPath, { force: true });
    }
  }
}

const version = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
const minShellVersion = minShellArg || version;

const versionVsMinShell = compareSemver(version, minShellVersion);
if (versionVsMinShell === null) {
  throw new Error(
    `Invalid semver version or minShellVersion (version=${String(version)}, minShellVersion=${String(minShellVersion)}). Expected X.Y.Z.`,
  );
}
if (versionVsMinShell < 0) {
  throw new Error(`Hot-update version v${version} must be >= minShellVersion v${minShellVersion}.`);
}
await assertHotVersionNotBehindShellFeed(version);

if (!fs.existsSync(privateKeyPath)) {
  throw new Error(
    `Missing Ed25519 private signing key at ${privateKeyPath}. Generate it outside the repository first.`,
  );
}
const storeDir = path.join(bundledServerDir, "node_modules", ".pnpm");
if (!fs.existsSync(storeDir)) {
  throw new Error(
    `Missing staged server dependencies at ${storeDir}. Run prepare-local-bundle.mjs --server-only first.`,
  );
}

const storePackages = fs
  .readdirSync(storeDir)
  .filter((entry) => entry !== "node_modules")
  .sort();
const depsHash = crypto.createHash("sha256").update(storePackages.join("\n")).digest("hex");
if (fs.existsSync(serverBundleJsonPath)) {
  const serverBundleMeta = JSON.parse(fs.readFileSync(serverBundleJsonPath, "utf8"));
  if (serverBundleMeta.depsHash && serverBundleMeta.depsHash !== depsHash) {
    throw new Error(
      `depsHash mismatch between ${serverBundleJsonPath} (${serverBundleMeta.depsHash}) and ${storeDir} (${depsHash}). Re-stage the shell bundle.`,
    );
  }
}

if (!skipWebBuild || !fs.existsSync(path.join(repoRoot, "apps/web/dist/index.html"))) {
  process.stdout.write("==> Building @designpod/web for hot update...\n");
  execFileSync("pnpm", ["--filter", "@designpod/web", "build"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
}

const stageDir = fs.mkdtempSync(path.join(tmpdir(), `designpod-hot-${version}-`));
try {
  process.stdout.write(`==> Bundling server entrypoints for v${version}...\n`);
  await buildSlimServerEntrypoints({
    repo: repoRoot,
    outDir: stageDir,
    entrypoints: ENTRYPOINTS,
  });

  for (const dir of ["apps/api", "apps/worker", "apps/web", "packages/db"]) {
    const pkgFile = path.join(repoRoot, dir, "package.json");
    if (fs.existsSync(pkgFile)) {
      const dest = path.join(stageDir, dir, "package.json");
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(pkgFile, dest);
    }
  }

  // Stage built frontend static files once under `web/` and symlink `apps/web/dist` to it.
  copyFiltered(path.join(repoRoot, "apps/web/dist"), path.join(stageDir, "web"));
  const webDistSymlink = path.join(stageDir, "apps/web/dist");
  fs.mkdirSync(path.dirname(webDistSymlink), { recursive: true });
  fs.symlinkSync("../../web", webDistSymlink);

  // Migrations + schema + prisma.config.ts + workspace dependency symlinks into shell's `node_modules/.pnpm`.
  copyFiltered(
    path.join(repoRoot, "packages/db/prisma"),
    path.join(stageDir, "packages/db/prisma"),
  );
  const prismaConfigSrc = path.join(repoRoot, "packages/db/prisma.config.ts");
  if (fs.existsSync(prismaConfigSrc)) {
    fs.copyFileSync(prismaConfigSrc, path.join(stageDir, "packages/db/prisma.config.ts"));
  }
  copyFiltered(path.join(repoRoot, "resources"), path.join(stageDir, "resources"));
  copyWorkspaceNodeModules(bundledServerDir, stageDir);

  const entrypoints = Object.fromEntries(
    Object.entries(ENTRYPOINTS).map(([key, [, output]]) => [key, output]),
  );
  fs.writeFileSync(
    path.join(stageDir, "manifest.json"),
    `${JSON.stringify({ version, depsHash, entrypoints }, null, 2)}\n`,
  );

  verifyHotStage(stageDir, bundledServerDir, entrypoints);

  fs.mkdirSync(outDir, { recursive: true });
  const archiveName = `hot-update-${version}.tar.gz`;
  const archivePath = path.join(outDir, archiveName);
  fs.rmSync(archivePath, { force: true });
  execFileSync("tar", ["-C", stageDir, "-czf", archivePath, "."], {
    stdio: "inherit",
    env: { ...process.env, GZIP: process.env.GZIP ?? "-9" },
  });

  const archiveBytes = fs.readFileSync(archivePath);
  const sha512 = crypto.createHash("sha512").update(archiveBytes).digest("base64");
  const size = archiveBytes.byteLength;

  const unsignedManifest = {
    version,
    minShellVersion,
    depsHash,
    url: `${feedUrl}/${archiveName}`,
    sha512,
    size,
    releaseDate: new Date().toISOString(),
  };

  const privateKeyPem = fs.readFileSync(privateKeyPath, "utf8");
  const signature = crypto
    .sign(null, Buffer.from(canonicalPayload(unsignedManifest), "utf8"), privateKeyPem)
    .toString("base64");
  const signedManifest = { ...unsignedManifest, signature };

  const publicKeyPem = extractPublicKeyPem();
  const verified = crypto.verify(
    null,
    Buffer.from(canonicalPayload(unsignedManifest), "utf8"),
    publicKeyPem,
    Buffer.from(signature, "base64"),
  );
  if (!verified) {
    throw new Error("Self-verification of hot-update manifest signature failed!");
  }

  const manifestPath = path.join(outDir, "hot-update-mac.json");
  fs.writeFileSync(manifestPath, `${JSON.stringify(signedManifest, null, 2)}\n`);

  process.stdout.write(
    [
      "",
      `Hot update archive : ${archivePath} (${(size / (1024 * 1024)).toFixed(2)} MB)`,
      `Hot update manifest: ${manifestPath}`,
      `depsHash           : ${depsHash}`,
      `minShellVersion    : ${minShellVersion}`,
      `sha512             : ${sha512}`,
      `Ed25519 verify     : PASSED`,
      "",
    ].join("\n"),
  );

  if (!dryRun) {
    process.stdout.write(`==> Uploading hot update to ${r2Dest}...\n`);
    execFileSync("rclone", ["copyto", archivePath, `${r2Dest}/${archiveName}`], {
      stdio: "inherit",
    });
    execFileSync("rclone", ["copyto", manifestPath, `${r2Dest}/hot-update-mac.json`], {
      stdio: "inherit",
    });
    process.stdout.write(`Published hot update v${version} -> ${feedUrl}/hot-update-mac.json\n`);
  } else {
    process.stdout.write("Dry run complete (skipped R2 upload).\n");
  }
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
