#!/usr/bin/env node
// Stages the local offline runtime assets into apps/desktop/build/ so the packaged desktop app
// boots with zero post-install downloads:
//   1. build/postgres/       — stripped, relocatable native PostgreSQL 16 binaries (no container VM)
//   2. build/server-bundle/  — locally built designpod-server archive + build/server-bundle.json
//
// Usage:
//   node scripts/prepare-local-bundle.mjs [--postgres-only | --server-only] [--force]
import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const desktopRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const buildRoot = path.join(desktopRoot, "build");
const postgresDir = path.join(buildRoot, "postgres");
const serverBundleDir = path.join(buildRoot, "server-bundle");

const args = new Set(process.argv.slice(2));
const force = args.has("--force");
const postgresOnly = args.has("--postgres-only");
const serverOnly = args.has("--server-only");

const POSTGRES_VERSION = "16.14.0-beta.17";
const PLATFORM_PACKAGES = {
  "darwin-arm64": {
    scope: "@embedded-postgres",
    pkg: "darwin-arm64",
    version: POSTGRES_VERSION,
  },
  "darwin-x64": {
    scope: "@embedded-postgres",
    pkg: "darwin-x64",
    version: POSTGRES_VERSION,
  },
};

const KEEP_BINS = new Set([
  "postgres",
  "postmaster",
  "initdb",
  "pg_ctl",
  "psql",
  "pg_isready",
  "pg_dump",
  "pg_restore",
]);

const KEEP_LOCALES = new Set(["zh_CN", "zh_TW", "en", "en_US"]);

function registries() {
  const custom = process.env.DESIGNPOD_EMBEDDED_PG_REGISTRY?.trim();
  return [
    ...(custom ? [custom.replace(/\/$/, "")] : []),
    "https://registry.npmmirror.com",
    "https://registry.npmjs.org",
  ];
}

async function downloadTarball(spec, destFile) {
  const errors = [];
  for (const base of registries()) {
    const url = `${base}/${spec.scope}/${spec.pkg}/-/${spec.pkg}-${spec.version}.tgz`;
    try {
      process.stdout.write(
        `Downloading embedded PostgreSQL (${spec.pkg}@${spec.version}) from ${base}...\n`,
      );
      const response = await fetch(url, { redirect: "follow" });
      if (!response.ok || !response.body) {
        errors.push(`${url}: HTTP ${response.status}`);
        continue;
      }
      await pipeline(Readable.fromWeb(response.body), createWriteStream(destFile));
      return;
    } catch (error) {
      errors.push(`${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`Failed to download embedded PostgreSQL:\n${errors.join("\n")}`);
}

async function dirSizeBytes(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await dirSizeBytes(full);
    } else if (entry.isFile()) {
      total += (await stat(full)).size;
    }
  }
  return total;
}

async function materializeSymlinks(rootDir) {
  const symlinksFile = path.join(rootDir, "pg-symlinks.json");
  if (!existsSync(symlinksFile)) return;
  const entries = JSON.parse(await readFile(symlinksFile, "utf8"));
  for (const entry of entries) {
    if (!entry?.source || !entry?.target) continue;
    const relSource = entry.source.replace(/^native\//, "");
    const relTarget = entry.target.replace(/^native\//, "");
    const absSource = path.join(rootDir, relSource);
    const absTarget = path.join(rootDir, relTarget);
    if (!existsSync(absSource)) continue;
    await rm(absTarget, { force: true });
    const linkTarget = path.relative(path.dirname(absTarget), absSource);
    await symlink(linkTarget, absTarget);
  }
  await rm(symlinksFile, { force: true });
}

async function thinUniversalMachO(rootDir, arch) {
  if (process.platform !== "darwin") return;
  const targetArch = arch === "arm64" ? "arm64" : arch === "x64" ? "x86_64" : null;
  if (!targetArch) return;

  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      const info = await lstat(full);
      if (info.isSymbolicLink() || !info.isFile()) continue;
      try {
        const archInfo = execFileSync("lipo", ["-archs", full], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        const archs = archInfo.split(/\s+/).filter(Boolean);
        if (archs.length > 1 && archs.includes(targetArch)) {
          const tmp = `${full}.thin`;
          execFileSync("lipo", ["-thin", targetArch, full, "-output", tmp], {
            stdio: ["ignore", "ignore", "ignore"],
          });
          execFileSync("mv", [tmp, full]);
        }
      } catch {
        // Non-Mach-O file (e.g. text/sql/manifest); skip quietly.
      }
    }
  }

  for (const sub of ["bin", "lib"]) {
    const dir = path.join(rootDir, sub);
    if (existsSync(dir)) await walk(dir);
  }
}

async function stripPostgresTree(rootDir) {
  await materializeSymlinks(rootDir);

  // Remove headers, docs, manuals, static archives, and build metadata never used at runtime.
  for (const rel of ["include", "share/doc", "share/man", "lib/pkgconfig", "lib/pgxs"]) {
    await rm(path.join(rootDir, rel), { recursive: true, force: true });
  }

  // Keep only runtime binaries needed to initialize, run, inspect, and migrate Postgres.
  const binDir = path.join(rootDir, "bin");
  if (existsSync(binDir)) {
    for (const name of await readdir(binDir)) {
      if (!KEEP_BINS.has(name)) {
        await rm(path.join(binDir, name), { force: true });
      }
    }
  }

  // Drop static libraries (*.a) while keeping shared libraries (*.dylib, *.so).
  const libDir = path.join(rootDir, "lib");
  if (existsSync(libDir)) {
    for (const name of await readdir(libDir)) {
      if (name.endsWith(".a")) {
        await rm(path.join(libDir, name), { force: true });
      }
    }
  }

  // Trim unused translation catalogs under share/locale.
  const localeDir = path.join(rootDir, "share", "locale");
  if (existsSync(localeDir)) {
    for (const name of await readdir(localeDir)) {
      if (!KEEP_LOCALES.has(name)) {
        await rm(path.join(localeDir, name), { recursive: true, force: true });
      }
    }
  }

  await thinUniversalMachO(rootDir, process.arch);
}

async function prepareEmbeddedPostgres() {
  const key = `${process.platform}-${process.arch}`;
  const spec = PLATFORM_PACKAGES[key];
  if (!spec) {
    process.stdout.write(`Skipping embedded PostgreSQL staging: unsupported platform ${key}\n`);
    return;
  }

  const manifestPath = path.join(postgresDir, "manifest.json");
  if (!force && existsSync(manifestPath) && existsSync(path.join(postgresDir, "bin", "postgres"))) {
    try {
      const existing = JSON.parse(await readFile(manifestPath, "utf8"));
      if (
        existing.version === spec.version &&
        existing.platform === process.platform &&
        existing.arch === process.arch
      ) {
        const mb = ((await dirSizeBytes(postgresDir)) / 1e6).toFixed(1);
        process.stdout.write(`Embedded PostgreSQL ${spec.version} already staged (${mb} MB).\n`);
        return;
      }
    } catch {
      // Re-stage if manifest is unreadable.
    }
  }

  const workDir = path.join(tmpdir(), `loom-pg-stage-${Date.now()}`);
  const tgzPath = path.join(workDir, "pg.tgz");
  const extractDir = path.join(workDir, "extracted");
  await mkdir(extractDir, { recursive: true });

  try {
    await downloadTarball(spec, tgzPath);
    execFileSync("tar", ["-xzf", tgzPath, "-C", extractDir], { stdio: "inherit" });

    // @embedded-postgres/* tarballs unpack to package/native/{bin,lib,share,...}
    const candidateNative = path.join(extractDir, "package", "native");
    const sourceRoot = existsSync(path.join(candidateNative, "bin", "postgres"))
      ? candidateNative
      : path.join(extractDir, "package");
    if (!existsSync(path.join(sourceRoot, "bin", "postgres"))) {
      throw new Error(`Could not locate bin/postgres inside ${spec.scope}/${spec.pkg}`);
    }

    await stripPostgresTree(sourceRoot);
    await rm(postgresDir, { recursive: true, force: true });
    await mkdir(buildRoot, { recursive: true });
    execFileSync("cp", ["-a", sourceRoot, postgresDir], { stdio: "inherit" });

    for (const binName of ["postgres", "initdb", "pg_ctl", "psql"]) {
      const binPath = path.join(postgresDir, "bin", binName);
      if (existsSync(binPath)) {
        await chmod(binPath, 0o755);
      }
    }

    const bytes = await dirSizeBytes(postgresDir);
    await writeFile(
      manifestPath,
      `${JSON.stringify(
        {
          version: spec.version,
          platform: process.platform,
          arch: process.arch,
          sizeBytes: bytes,
        },
        null,
        2,
      )}\n`,
    );
    process.stdout.write(
      `Staged embedded PostgreSQL ${spec.version} -> ${postgresDir} (${(bytes / 1e6).toFixed(1)} MB unpacked)\n`,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function prepareServerBundle() {
  const version = JSON.parse(
    await readFile(path.join(desktopRoot, "package.json"), "utf8"),
  ).version;
  const unpackedDir = path.join(buildRoot, "designpod-server");
  const topDescriptorPath = path.join(buildRoot, "server-bundle.json");
  await rm(path.join(buildRoot, "odb-server"), { recursive: true, force: true });

  if (
    !force &&
    existsSync(path.join(unpackedDir, "manifest.json")) &&
    existsSync(topDescriptorPath)
  ) {
    try {
      const existing = JSON.parse(await readFile(topDescriptorPath, "utf8"));
      if (existing.version === version && existing.bundledDir === "designpod-server") {
        process.stdout.write(`Server bundle ${version} already staged (designpod-server/).\n`);
        return;
      }
    } catch {
      // Rebuild if unreadable.
    }
  }

  // Ensure web build exists before bundling the server directory.
  if (!existsSync(path.join(repoRoot, "apps", "web", "dist", "index.html"))) {
    process.stdout.write("Building @designpod/web before server bundle...\n");
    execFileSync("pnpm", ["--filter", "@designpod/web", "build"], {
      cwd: repoRoot,
      stdio: "inherit",
    });
  }

  // Remove any legacy archived bundles so packaged builds do not carry duplicate 200+ MB files.
  await rm(serverBundleDir, { recursive: true, force: true });
  await mkdir(buildRoot, { recursive: true });
  execFileSync(
    process.execPath,
    [
      path.join(repoRoot, "scripts", "build-server-bundle.mjs"),
      buildRoot,
      "--unpacked",
      "--no-web-dist",
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );

  if (!existsSync(path.join(unpackedDir, "manifest.json")) || !existsSync(topDescriptorPath)) {
    throw new Error("Expected unpacked designpod-server/ and server-bundle.json were not produced.");
  }
  process.stdout.write(`Staged pre-unpacked server bundle -> ${unpackedDir}\n`);
}

const MIRROR_ENV_KEYS = [
  "DESIGNPOD_ASSETS_MIRROR_URL",
  "DESIGNPOD_GALLERY_MIRROR_URL",
  "DESIGNPOD_VISUAL_GALLERY_ENABLED",
  "DESIGNPOD_PRIVATE_GALLERY_URL",
  "DESIGNPOD_PRIVATE_GALLERY_TOKEN",
  "DESIGNPOD_DESIGN_SYSTEMS_CDN_BASE",
  "DESIGNPOD_WEB_INSPIRATION_CDN_BASE",
  "DESIGNPOD_BRAND_INSPIRATION_CDN_BASE",
  "DESIGNPOD_DATAVIZ_INSPIRATION_CDN_BASE",
  "DESIGNPOD_SLIDES_INSPIRATION_CDN_BASE",
  "DESIGNPOD_OFFICIAL_SKILLS_CDN_BASE",
  "DESIGNPOD_ASSISTANTS_CDN_BASE",
  "DESIGNPOD_CURATED_APPS_CDN_BASE",
  "DESIGNPOD_PLUGIN_MARKETPLACE_CDN_BASE",
];

async function prepareStackEnvTemplate() {
  const rootEnv = await readFile(path.join(repoRoot, ".env"), "utf8").catch(() => "");
  const dotEnvMap = new Map();
  for (const rawLine of rootEnv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    dotEnvMap.set(key, val);
  }

  const lines = [
    "POSTGRES_USER=odb",
    "POSTGRES_PASSWORD=",
    "POSTGRES_DB=odb",
    "POSTGRES_APP_PASSWORD=",
    "BETTER_AUTH_SECRET=",
    "ENCRYPTION_KEY=",
    "MASTER_KEY_PROVIDER=local",
    "CONTENT_ENCRYPTION=off",
    "SECRET_STORE=encrypted",
    "SCREEN_PROXY_SECRET=",
    "SANDBOX_SUPERVISOR_TOKEN=",
    "SIGNUPS_ENABLED=true",
    "MAX_UPLOAD_SIZE_MB=10",
    "DESIGNPOD_HOST=localhost",
  ];
  const added = [];
  for (const key of MIRROR_ENV_KEYS) {
    const val = process.env[key]?.trim() || dotEnvMap.get(key)?.trim() || "";
    if (val) {
      lines.push(`${key}=${val}`);
      added.push(key);
    }
  }
  const stackBuildDir = path.join(buildRoot, "stack");
  await mkdir(stackBuildDir, { recursive: true });
  await writeFile(path.join(stackBuildDir, ".env.images.example"), `${lines.join("\n")}\n`, {
    mode: 0o600,
  });
  process.stdout.write(
    `Staged desktop stack env template -> ${path.join(stackBuildDir, ".env.images.example")} (${added.length} mirror vars)\n`,
  );
}

if (!postgresOnly) {
  await prepareStackEnvTemplate();
}
if (!serverOnly) {
  await prepareEmbeddedPostgres();
}
if (!postgresOnly) {
  await prepareServerBundle();
}
