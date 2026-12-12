#!/usr/bin/env node
// Bundles apps/web/server/standalone-server.ts into apps/web/dist-server/index.js
// so container and Node runtimes can serve the built web app without Vite or .git.
import path from "node:path";
import { build } from "esbuild";
import { serverBuildOptions } from "./build-server.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const entry = path.join(repo, "apps/web/server/standalone-server.ts");
const outfile = path.join(repo, "apps/web/dist-server/index.js");

const originalCwd = process.cwd();
process.chdir(path.join(repo, "apps/web"));
try {
  await build(serverBuildOptions(entry, outfile));
} finally {
  process.chdir(originalCwd);
}
process.stdout.write(`Built ${path.relative(repo, outfile)}\n`);
