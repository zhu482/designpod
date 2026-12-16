#!/usr/bin/env node
// Bundle a server entrypoint into plain JavaScript so production boots skip compiling
// TypeScript. Usage: build-server.mjs src/index.ts [src/cli/other.ts ...] -> dist/*.js
//
// Workspace packages ship TypeScript source, so they are bundled in. Everything from
// node_modules stays external, but a bare specifier only resolves from the package that
// declares it (pnpm keeps dependencies strict), not from dist/. Each one is therefore
// rewritten to the relative path of the file it resolves to from its importer.
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { promptSourceVersion } from "../packages/core/src/node/prompt-source-version.ts";
import { buildPageRuntime } from "../packages/page-kit/src/runtime-build.ts";

const builtins = new Set(builtinModules);
const pageRuntime = await buildPageRuntime();

/** esbuild options for bundling `entry` into `outfile`, shared with the lazy-vendor check. */
export function serverBuildOptions(entry, outfile) {
  return {
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    sourcemap: true,
    // Stack traces need only the mappings; embedded sources would sit in every process's heap.
    sourcesContent: false,
    define: {
      __ODB_PROMPT_SOURCE_VERSION__: JSON.stringify(
        promptSourceVersion(fileURLToPath(new URL("../", import.meta.url))),
      ),
      __ODB_PAGE_RUNTIME__: JSON.stringify(pageRuntime),
    },
    // No "module" condition: resolve externals the way Node will.
    conditions: ["node"],
    logLevel: "warning",
    plugins: [
      {
        name: "external-node-modules",
        setup(builder) {
          builder.onResolve({ filter: /^[^./]/ }, async (args) => {
            if (args.pluginData?.inner) return undefined;
            if (args.path.startsWith("node:") || builtins.has(args.path)) {
              return { path: args.path, external: true };
            }
            if (args.path.startsWith("@designpod/")) return undefined;
            const resolved = await builder.resolve(args.path, {
              kind: args.kind,
              resolveDir: args.resolveDir,
              importer: args.importer,
              pluginData: { inner: true },
            });
            if (resolved.errors.length > 0) return { errors: resolved.errors };
            let relative = path.relative(path.dirname(outfile), resolved.path);
            if (!relative.startsWith(".")) relative = `./${relative}`;
            return { path: relative.split(path.sep).join("/"), external: true };
          });
        },
      },
    ],
  };
}

/**
 * Packages that must stay external in the slim desktop server bundle because they ship native
 * binaries (.node/.dylib) or read runtime assets from disk relative to their package directory.
 * Every other pure-JS npm package is tree-shaken and code-split into `chunks/*.js`.
 */
export const SLIM_EXTERNAL_PACKAGES = new Set([
  "sharp",
  "koffi",
  "agent-browser",
  "@prisma/client",
  "@prisma/adapter-pg",
  "pg",
  "graphile-worker",
  "jsdom",
  "mermaid",
]);

/**
 * Optional cloud-only / opt-in telemetry SDKs and peer drivers that are only dynamically imported
 * behind explicit server-only config (`SANDBOX_PROVIDER=kubernetes|wuying`, `SENTRY_DSN`,
 * `OTEL_EXPORTER_OTLP_ENDPOINT`) and never execute on local desktop installs. Marked external
 * without staging their package trees into the desktop bundle.
 */
const OPTIONAL_EXTERNAL_STUBS = new Set([
  "bufferutil",
  "utf-8-validate",
  "kerberos",
  "ffmpeg-static",
  "pnpapi",
  "pg-native",
  "fsevents",
  "prisma",
  "@prisma/engines",
  "@sentry/node",
  "@opentelemetry/sdk-trace",
  "@opentelemetry/instrumentation",
  "import-in-the-middle",
  "require-in-the-middle",
  "@kubernetes/client-node",
  "@alicloud/ecd20200930",
  "@alicloud/openapi-client",
  "@alicloud/tea-util",
  "@alicloud/gateway-pop",
]);

function isOptionalOmittedPackage(pkg) {
  return OPTIONAL_EXTERNAL_STUBS.has(pkg) || pkg.startsWith("@alicloud/darabonba-");
}

function barePackageName(specifier) {
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0];
}

/**
 * Bundles server entrypoints with esbuild ESM code-splitting (`chunks/`), inlining pure-JS npm
 * dependencies while leaving only `SLIM_EXTERNAL_PACKAGES` as bare external imports.
 * Returns `{ metafile, resolvedExternalDirs }` where `resolvedExternalDirs` maps each resolved
 * external package name to its real directory inside `node_modules/.pnpm`.
 */
export async function buildSlimServerEntrypoints({ repo, outDir, entrypoints }) {
  const entryMap = Object.fromEntries(
    Object.values(entrypoints).map(([source, output]) => [
      output.replace(/\.js$/, ""),
      path.join(repo, source),
    ]),
  );
  const resolvedExternals = new Map();

  const result = await build({
    entryPoints: entryMap,
    outdir: outDir,
    bundle: true,
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    platform: "node",
    format: "esm",
    target: "node24",
    minify: true,
    keepNames: true,
    sourcemap: false,
    metafile: true,
    conditions: ["node"],
    banner: {
      js: 'import { createRequire as __dpCreateRequire } from "node:module"; const require = __dpCreateRequire(import.meta.url);',
    },
    define: {
      __ODB_PROMPT_SOURCE_VERSION__: JSON.stringify(promptSourceVersion(repo)),
      __ODB_PAGE_RUNTIME__: JSON.stringify(pageRuntime),
    },
    logLevel: "warning",
    plugins: [
      {
        name: "slim-selective-externals",
        setup(builder) {
          builder.onResolve({ filter: /^[^./]/ }, async (args) => {
            if (args.pluginData?.inner) return undefined;
            if (args.path.startsWith("node:") || builtins.has(args.path)) {
              return { path: args.path, external: true };
            }
            if (args.path.startsWith("@designpod/")) return undefined;
            const pkg = barePackageName(args.path);
            if (isOptionalOmittedPackage(pkg)) {
              return { path: args.path, external: true };
            }
            if (!SLIM_EXTERNAL_PACKAGES.has(pkg)) {
              return undefined;
            }
            const resolved = await builder.resolve(args.path, {
              kind: args.kind,
              resolveDir: args.resolveDir,
              importer: args.importer,
              pluginData: { inner: true },
            });
            if (resolved.errors.length > 0) {
              return { errors: resolved.errors };
            }
            if (!resolvedExternals.has(pkg)) {
              resolvedExternals.set(pkg, resolved.path);
            }
            return { path: args.path, external: true };
          });
        },
      },
    ],
  });

  const requiredPiLazyChunks = [
    "openai-codex",
    "openai-chatgpt",
    "anthropic",
    "github-copilot",
    "openrouter",
    "kimi-coding",
    "meta",
    "xai",
    "radius",
    "bedrock-converse-stream",
  ];
  const emittedChunks = fs.existsSync(path.join(outDir, "chunks"))
    ? fs.readdirSync(path.join(outDir, "chunks"))
    : [];
  const missingPiChunks = requiredPiLazyChunks.filter(
    (prefix) =>
      !emittedChunks.some((file) => file.startsWith(`${prefix}-`) && file.endsWith(".js")),
  );
  if (missingPiChunks.length > 0) {
    throw new Error(
      `Slim server bundle is missing pi-ai lazy chunks (${missingPiChunks.join(", ")}). Ensure registerLazyOAuthFlows() and registerLazyBedrockProvider() are registered before bundling.`,
    );
  }

  return { metafile: result.metafile, resolvedExternals };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const entry of process.argv.slice(2)) {
    const outfile = path.resolve("dist", path.relative("src", entry).replace(/\.ts$/, ".js"));
    await build(serverBuildOptions(entry, outfile));
  }
}
