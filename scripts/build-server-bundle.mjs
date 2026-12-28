#!/usr/bin/env node
// Packs the API, worker, web server and migrations into one archive that runs on plain Node, or
// on Electron's binary with ELECTRON_RUN_AS_NODE=1, for hosts that run DesignPod without containers.
// Usage: build-server-bundle.mjs <out-dir> [download-base-url] [--unpacked]
// Needs `pnpm db:generate` and `pnpm --filter @designpod/web build` first. Writes
// designpod-server-<platform>-<arch>-<version>.tar.gz and server-bundle.json { url, sha256, size,
// version } to <out-dir>; the url is the base joined with the archive's name.
//
// The archive holds one folder, designpod-server/, laid out like the repository so the paths
// build-server.mjs writes into node_modules/.pnpm resolve unchanged: built entrypoints, the web
// app, the database package's schema and migrations, and production dependencies for this
// platform only. manifest.json names each entrypoint relative to that folder. Run each with that
// folder as the working directory, the same environment as the Compose service of the same name:
//   migrate  DATABASE_URL, DATABASE_MIGRATION_URL, DESIGNPOD_DB_PACKAGE_DIR=packages/db
//   api      DATABASE_URL, API_HOST, API_PORT, BETTER_AUTH_SECRET, BETTER_AUTH_URL, WEB_ORIGIN,
//            SCREEN_PROXY_SECRET, DATA_DIR, SANDBOX_PROVIDER (and that provider's settings,
//            such as LOCAL_VM_CLI), DESIGNPOD_DESKTOP_STACK_TOKEN
//   worker   DATABASE_URL, DATA_DIR, SANDBOX_PROVIDER (and that provider's settings)
//   web      API_PROXY_TARGET, SCREEN_PROXY_SECRET, WEB_HOST (127.0.0.1), WEB_PORT (5173),
//            DESIGNPOD_HOST, DESIGNPOD_DESKTOP_STACK_TOKEN, DESIGNPOD_IMAGE_TAG
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildSlimServerEntrypoints } from "./build-server.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const store = path.join(repo, "node_modules", ".pnpm");
const rawArgs = process.argv.slice(2);
const unpacked = rawArgs.includes("--unpacked");
const noWebDist = rawArgs.includes("--no-web-dist");
const [outArg, downloadBase] = rawArgs.filter(
  (arg) => arg !== "--unpacked" && arg !== "--no-web-dist",
);
if (!outArg) {
  throw new Error(
    "Usage: build-server-bundle.mjs <out-dir> [download-base-url] [--unpacked] [--no-web-dist]",
  );
}
const outDir = path.resolve(outArg);

const ENTRYPOINTS = {
  api: ["apps/api/src/index.ts", "apps/api/dist/index.js"],
  worker: ["apps/worker/src/index.ts", "apps/worker/dist/index.js"],
  web: ["apps/web/server/standalone-server.ts", "apps/web/dist-server/index.js"],
  migrate: ["apps/api/src/cli/migrate-database.ts", "apps/api/dist/cli/migrate-database.js"],
};
// Read from disk at runtime, outside any package: computer scripts, inspiration resources, and layered skills.
const EXTRA_PATHS = ["infra/sandboxes/computer", "resources", "skills"];

for (const required of ["apps/web/dist/index.html", "packages/db/src/generated"]) {
  if (!fs.existsSync(path.join(repo, required))) {
    throw new Error(`${required} is missing; generate the database client and build the web app.`);
  }
}

const version = JSON.parse(
  fs.readFileSync(path.join(repo, "apps/desktop/package.json"), "utf8"),
).version;
const name = `designpod-server-${process.platform}-${process.arch}-${version}`;
if (unpacked) fs.mkdirSync(outDir, { recursive: true });
const work = unpacked
  ? fs.mkdtempSync(path.join(outDir, ".designpod-server-stage-"))
  : fs.mkdtempSync(path.join(tmpdir(), "designpod-server-bundle-"));
const stage = path.join(work, "designpod-server");
const staged = (file) => path.join(stage, path.relative(repo, file));

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// Source maps, type declarations, Python caches, and unused database query engines.
const UNUSED_AT_RUNTIME =
  /\.map$|\.d\.[cm]?ts$|[\\/]__pycache__(?:[\\/]|$)|\.pyc$|[\\/](?:@prisma[\\/]client[\\/]runtime|prisma[\\/]build)[\\/]query_compiler_.*\.(?:cockroachdb|mysql|sqlite|sqlserver)\./;

// Packages pulled as dev/CLI-adjacent or build-time dependencies that the local desktop runtime
// never invokes at runtime (`prisma` CLI eagerly requires `@prisma/studio-core/data/*` and
// `@prisma/dev/internal/state` at startup, so those two packages stay and are asset-pruned below).
const SKIP_PACKAGES = new Set([
  "@electric-sql/pglite",
  "@electric-sql/pglite-socket",
  "@electric-sql/pglite-tools",
  "@typescript/typescript-darwin-arm64",
  "@typescript/typescript-darwin-x64",
  "typescript",
  "@kubernetes/client-node",
  "sentry",
  "@sentry/bundler-plugins",
  "esbuild",
  "@esbuild/darwin-arm64",
  "@esbuild/darwin-x64",
  "@esbuild/linux-x64",
  "@esbuild/linux-arm64",
  "@esbuild/win32-x64",
  "prettier",
  // Pulled transitively by Prisma CLI for Studio UI and MySQL — never used at desktop runtime.
  "mysql2",
]);

function isSkippedPackage(name) {
  return SKIP_PACKAGES.has(name) || name.startsWith("@visx/");
}

const SKIP_PACKAGE_SUBPATHS = {
  "@prisma/studio-core": [/^dist\/ui(?:\/|$)/, /^dist\/metafile-.*\.json$/],
  "@prisma/dev": [/^dist\/runtime-assets(?:\/|$)/],
  // The ESM generated Prisma client exclusively loads `query_compiler_fast_bg.postgresql{.wasm-base64,}.mjs`.
  // Strip CJS duplicate, `small` variant, and edge compiler (~9.2 MB unused at desktop runtime).
  "@prisma/client": [
    /^runtime\/query_compiler_fast_bg\.postgresql\.wasm-base64\.js$/,
    /^runtime\/query_compiler_small_bg\./,
    /^runtime\/wasm-compiler-edge\./,
  ],
  // The platform package `@agent-browser/cli-<platform>-<arch>` already provides the native binary;
  // strip the duplicate 20 MB binary shipped inside the wrapper `agent-browser` package.
  "agent-browser": [/^bin\/agent-browser-(?:darwin|linux|win32)/],
};

// Only strip top-level human-readable prose files (never directories or JS/JSON code,
// because packages like `yaml` keep runtime modules under `dist/doc/`).
const NODE_MODULE_TEST_DOC_CRUFT =
  /^(?:README|CHANGELOG|CHANGES|HISTORY|CONTRIBUTING|AUTHORS)(?:\.(?:md|txt|rst|markdown))?$/i;

function insidePackageSubpath(packageRoot, source) {
  const rel = path.relative(packageRoot, source).split(path.sep).join("/");
  if (!rel) return "";
  if (rel.startsWith("node_modules/")) {
    const match = /^node_modules\/(?:@[^/]+\/[^/]+|[^/]+)\/(.+)$/.exec(rel);
    return match ? match[1] : "";
  }
  return rel;
}

function copy(from, to = staged(from)) {
  fs.cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !UNUSED_AT_RUNTIME.test(source),
  });
}

function copyNodeModule(packageRoot, packageName) {
  const packageSkipPatterns = SKIP_PACKAGE_SUBPATHS[packageName] ?? [];
  fs.cpSync(packageRoot, staged(packageRoot), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => {
      if (UNUSED_AT_RUNTIME.test(source)) return false;
      const relFromRoot = path.relative(packageRoot, source).split(path.sep).join("/");
      if (relFromRoot === "node_modules/.bin" || relFromRoot.startsWith("node_modules/.bin/")) {
        return false;
      }
      const subpath = insidePackageSubpath(packageRoot, source);
      if (subpath) {
        if (NODE_MODULE_TEST_DOC_CRUFT.test(subpath)) return false;
        if (packageSkipPatterns.some((pattern) => pattern.test(subpath))) return false;
      }
      return true;
    },
  });
}

function link(at) {
  const target = fs.readlinkSync(at);
  fs.mkdirSync(path.dirname(staged(at)), { recursive: true });
  if (!fs.existsSync(staged(at))) fs.symlinkSync(target, staged(at));
}

/** Whether an installed package targets this machine; pnpm installs both macOS architectures. */
function runsHere(manifest) {
  const allowed = (list, value) => {
    if (!list?.length || list.includes(`!${value}`)) return !list?.length;
    const only = list.filter((entry) => !entry.startsWith("!"));
    return only.length === 0 || only.includes(value);
  };
  return allowed(manifest.os, process.platform) && allowed(manifest.cpu, process.arch);
}

// Optional peers stay out: packages list test runners and bundlers there that a server never loads.
const productionDependencies = (manifest) => [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.optionalDependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}).filter(
    (name) => !manifest.peerDependenciesMeta?.[name]?.optional,
  ),
];

// Third-party packages: each one's folder in the store, the links to its dependencies beside it,
// and its entry in the store's hoisted folder, which pnpm resolves undeclared imports through.
const packages = new Set();
function addPackage(packageDir) {
  const real = fs.realpathSync(packageDir);
  if (!real.startsWith(store + path.sep)) throw new Error(`${packageDir} is outside the store`);
  if (packages.has(real)) return;
  const manifest = readJson(path.join(real, "package.json"));
  if (isSkippedPackage(manifest.name)) return;
  if (!runsHere(manifest)) return;
  packages.add(real);
  copyNodeModule(real, manifest.name);
  const hoisted = path.join(store, "node_modules", manifest.name);
  if (fs.existsSync(hoisted) && fs.realpathSync(hoisted) === real) link(hoisted);
  const siblings = path.join(real, ...manifest.name.split("/").map(() => ".."));
  for (const dependency of productionDependencies(manifest)) {
    if (isSkippedPackage(dependency)) continue;
    const at = path.join(siblings, dependency);
    if (!fs.existsSync(at) || !fs.lstatSync(at).isSymbolicLink()) continue;
    const depManifest = readJson(path.join(at, "package.json"));
    if (isSkippedPackage(depManifest.name) || !runsHere(depManifest)) continue;
    link(at);
    addPackage(at);
  }
}

function packageOf(file) {
  const parts = path.relative(store, file).split(path.sep);
  const nameLength = parts[2]?.startsWith("@") ? 2 : 1;
  return path.join(store, ...parts.slice(0, 2 + nameLength));
}

function linkTopLevel(pkgName, realDirInRepo) {
  const dest = path.join(stage, "node_modules", pkgName);
  const target = path.relative(path.dirname(dest), staged(realDirInRepo));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (!fs.existsSync(dest)) fs.symlinkSync(target, dest);
}

/**
 * Copies ONLY `package.json` and `dist/mermaid.min.js` from `mermaid` so the server can serve
 * `/api/v1/assets/mermaid.js` without dragging 40+ MB of cytoscape/elkjs/katex transitive deps.
 */
function addMinimalMermaid() {
  const mermaidLink = path.join(repo, "apps/api/node_modules/mermaid");
  if (!fs.existsSync(mermaidLink)) return;
  const real = fs.realpathSync(mermaidLink);
  const destDir = staged(real);
  fs.mkdirSync(path.join(destDir, "dist"), { recursive: true });
  for (const rel of ["package.json", "dist/mermaid.min.js"]) {
    const src = path.join(real, rel);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(destDir, rel));
    }
  }
  packages.add(real);
  linkTopLevel("mermaid", real);
}

const started = Date.now();
fs.mkdirSync(stage, { recursive: true });

// 1. Bundle entrypoints with pure-JS npm deps inlined + code-split into `chunks/`.
const { metafile, resolvedExternals } = await buildSlimServerEntrypoints({
  repo,
  outDir: stage,
  entrypoints: ENTRYPOINTS,
});

// 2. Stage only the resolved external packages (native binaries / disk-asset packages) and link
//    them into `stage/node_modules/<pkg>` so both entrypoints and `chunks/*.js` resolve them.
for (const [pkgName, resolvedPath] of resolvedExternals) {
  const realFile = fs.realpathSync(resolvedPath);
  if (!realFile.startsWith(store + path.sep)) continue;
  const pkgDir = packageOf(realFile);
  addPackage(pkgDir);
  linkTopLevel(pkgName, pkgDir);
}

// 3. Stage dynamically-resolved runtime assets:
//    - `agent-browser` + platform binary (`@agent-browser/cli-<platform>-<arch>`)
//    - Minimal `mermaid` (`package.json` + `dist/mermaid.min.js` only)
//    Note: Heavy Prisma CLI (~85 MB / ~3,500 files) is intentionally omitted; `migrate-database.js`
//    automatically uses the built-in `_prisma_migrations`-compatible `pg` SQL migrator.
const agentBrowserLink = path.join(repo, "packages/loom-engine/node_modules/agent-browser");
if (fs.existsSync(agentBrowserLink)) {
  const abReal = fs.realpathSync(agentBrowserLink);
  addPackage(abReal);
  linkTopLevel("agent-browser", abReal);
  const platformPkg =
    process.platform === "linux"
      ? `@agent-browser/cli-linux-${process.arch}-gnu`
      : `@agent-browser/cli-${process.platform}-${process.arch}`;
  const abSiblings = path.join(abReal, "..");
  const platformLink = path.join(abSiblings, platformPkg);
  if (fs.existsSync(platformLink)) {
    const platReal = fs.realpathSync(platformLink);
    addPackage(platReal);
    linkTopLevel(platformPkg, platReal);
  }
}
addMinimalMermaid();

// 4. Minimal workspace manifests & disk assets needed at runtime (no loose TS sources).
for (const rel of [
  "apps/api/package.json",
  "apps/worker/package.json",
  "apps/web/package.json",
  "packages/db/package.json",
  "packages/db/prisma",
  "packages/db/prisma.config.ts",
  "packages/adapters/src/providers/computer/wuying/wuying-screen",
]) {
  const full = path.join(repo, rel);
  if (fs.existsSync(full)) copy(full);
}
if (!noWebDist) {
  copy(path.join(repo, "apps/web/dist"));
}
for (const extra of EXTRA_PATHS) copy(path.join(repo, extra));

const stagedStoreDir = path.join(stage, "node_modules", ".pnpm");
const stagedPackageDirs = fs.existsSync(stagedStoreDir)
  ? fs
      .readdirSync(stagedStoreDir)
      .filter((entry) => entry !== "node_modules")
      .sort()
  : [];
const depsHash = createHash("sha256").update(stagedPackageDirs.join("\n")).digest("hex");

const entrypoints = Object.fromEntries(
  Object.entries(ENTRYPOINTS).map(([key, [, output]]) => [key, output]),
);
fs.writeFileSync(
  path.join(stage, "manifest.json"),
  `${JSON.stringify({ version, depsHash, entrypoints }, null, 2)}\n`,
);

function verifyStagedBundle(stageDir, stagedEntrypoints, bundleMetafile) {
  const cleanEnv = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    NODE_ENV: "production",
    DESIGNPOD_ENV_FILE: "none",
    ...(noWebDist ? { DESIGNPOD_WEB_DIST_DIR: path.join(repo, "apps/web/dist") } : {}),
  };
  const fatalImportPattern =
    /ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|Cannot find module|Cannot find package|SyntaxError/i;

  for (const [name, relPath] of Object.entries(stagedEntrypoints)) {
    const entryUrl = pathToFileURL(path.join(stageDir, relPath)).href;
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(entryUrl)}); process.exit(0);`],
      { cwd: stageDir, env: cleanEnv, encoding: "utf8", timeout: 15_000 },
    );
    const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    if (result.error) {
      throw new Error(`Staged entrypoint "${name}" failed to launch: ${result.error.message}`);
    }
    if (result.signal === "SIGTERM" || fatalImportPattern.test(combined)) {
      throw new Error(
        `Staged entrypoint "${name}" failed module resolution:\n${combined.slice(0, 1500)}`,
      );
    }
    if (name === "web" && result.status !== 0) {
      throw new Error(
        `Staged entrypoint "web" exited with status ${result.status}:\n${combined.slice(0, 1500)}`,
      );
    }
  }

  // Structural AST guard (via esbuild metafile): ensure NO generated entrypoint or lazy chunk
  // has a static top-level `import ... from "<pkg>"` pointing to a package absent from `stage/node_modules`.
  const nodeBuiltins = new Set(builtinModules);
  const staticImportFailures = [];
  const barePkg = (spec) =>
    spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
  for (const [outFile, info] of Object.entries(bundleMetafile.outputs ?? {})) {
    for (const imp of info.imports ?? []) {
      if (!imp.external || imp.kind !== "import-statement") continue;
      const spec = imp.path;
      if (!spec || spec.startsWith(".") || spec.startsWith("node:") || nodeBuiltins.has(spec)) {
        continue;
      }
      const pkg = barePkg(spec);
      if (nodeBuiltins.has(pkg)) continue;
      if (!fs.existsSync(path.join(stageDir, "node_modules", pkg))) {
        staticImportFailures.push(
          `${path.relative(stageDir, path.resolve(repo, outFile))} -> ${spec}`,
        );
      }
    }
  }
  if (staticImportFailures.length > 0) {
    throw new Error(
      `Staged bundle contains static imports to unbundled packages:\n${staticImportFailures.slice(0, 20).join("\n")}`,
    );
  }

  const migrationsDir = path.join(stageDir, "packages/db/prisma/migrations");
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Bundled SQL migrations directory not found at ${migrationsDir}`);
  }

  // Verify dynamic runtime assets resolve cleanly from inside the staged bundle.
  const runtimeChecks = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { createRequire } from "node:module";
       import fs from "node:fs";
       const req = createRequire(import.meta.url);
       const mermaidPath = req.resolve("mermaid/dist/mermaid.min.js");
       if (!fs.existsSync(mermaidPath)) throw new Error("missing mermaid.min.js");
       const sharp = await import("sharp");
       if (typeof sharp.default !== "function") throw new Error("sharp failed");
       const koffi = await import("koffi");
       if (!koffi.default) throw new Error("koffi failed");
       const abPkg = req.resolve("@agent-browser/cli-${process.platform}-${process.arch}/package.json");
       if (!fs.existsSync(abPkg)) throw new Error("missing agent-browser platform pkg");
       const chunksDir = new URL("./chunks/", import.meta.url);
       const codexChunk = fs.readdirSync(chunksDir).find((f) => f.startsWith("openai-codex-") && f.endsWith(".js"));
       if (!codexChunk) throw new Error("missing openai-codex lazy chunk");
       const codexMod = await import(new URL(codexChunk, chunksDir).href);
       if (!codexMod.openaiCodexOAuth) throw new Error("openai-codex chunk missing openaiCodexOAuth export");
       process.stdout.write("RUNTIME_EXTERNALS_OK\\n");`,
    ],
    { cwd: stageDir, env: cleanEnv, encoding: "utf8", timeout: 15_000 },
  );
  if (
    runtimeChecks.error ||
    runtimeChecks.status !== 0 ||
    !runtimeChecks.stdout.includes("RUNTIME_EXTERNALS_OK")
  ) {
    throw new Error(
      `Bundled runtime externals check failed:\n${runtimeChecks.stdout}\n${runtimeChecks.stderr}`,
    );
  }

  for (const requiredSkill of [
    "skills/dp-web-design/SKILL.md",
    "skills/dp-visual-director/SKILL.md",
    "skills/dp-svg-craft/SKILL.md",
    "skills/dp-motion-director/SKILL.md",
  ]) {
    if (!fs.existsSync(path.join(stageDir, requiredSkill))) {
      throw new Error(`Bundled skill missing from staged server: ${requiredSkill}`);
    }
  }

  process.stdout.write(
    `Verified staged entrypoints (${Object.keys(stagedEntrypoints).join(", ")}) + skills + native SQL migrations + sharp/koffi/mermaid/agent-browser\n`,
  );
}

verifyStagedBundle(stage, entrypoints, metafile);

fs.mkdirSync(outDir, { recursive: true });
if (unpacked) {
  const destDir = path.join(outDir, "designpod-server");
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.renameSync(stage, destDir);
  fs.rmSync(work, { recursive: true, force: true });
  const descriptor = {
    url: null,
    version,
    depsHash,
    bundledDir: "designpod-server",
  };
  fs.writeFileSync(
    path.join(outDir, "server-bundle.json"),
    `${JSON.stringify(descriptor, null, 2)}\n`,
  );
  process.stdout.write(
    `designpod-server/ (unpacked): ${packages.size} packages, deps=${depsHash.slice(0, 12)}, ${((Date.now() - started) / 1000).toFixed(0)}s\n`,
  );
} else {
  const archive = path.join(outDir, `${name}.tar.gz`);
  fs.rmSync(archive, { force: true });
  execFileSync("tar", ["-C", work, "-czf", archive, "designpod-server"], {
    stdio: "inherit",
    env: { ...process.env, GZIP: process.env.GZIP ?? "-6" },
  });
  fs.rmSync(work, { recursive: true, force: true });

  const sha256 = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  const size = fs.statSync(archive).size;
  const descriptor = {
    url: downloadBase ? `${downloadBase.replace(/\/$/, "")}/${path.basename(archive)}` : null,
    sha256,
    size,
    version,
    depsHash,
  };
  fs.writeFileSync(
    path.join(outDir, "server-bundle.json"),
    `${JSON.stringify(descriptor, null, 2)}\n`,
  );
  process.stdout.write(
    `${path.basename(archive)}: ${(size / 1e6).toFixed(1)} MB, ${packages.size} packages, ${((Date.now() - started) / 1000).toFixed(0)}s\n`,
  );
}
