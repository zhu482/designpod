#!/usr/bin/env node
// Launches the desktop Electron shell in one of two clear modes:
//   - Default (`pnpm --filter @designpod/desktop dev`):
//       Uses DESIGNPOD_WEB_URL if set; otherwise probes the local Vite dev server (http://127.0.0.1:5173)
//       and connects directly when running so you get instant startup + live code changes.
//       Falls back to the local offline native bundle if no dev server is listening.
//   - Standalone (`pnpm --filter @designpod/desktop dev:standalone`):
//       Ensures the local offline native bundle (embedded Postgres + odb-server) is staged and
//       boots the self-contained local stack without connecting to :5173.
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";

const desktopRoot = path.resolve(import.meta.dirname, "..");
const args = new Set(process.argv.slice(2));
const standalone = args.has("--standalone");
const defaultDevWebUrl = "http://127.0.0.1:5173";

async function isReachable(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    const res = await fetch(url, { method: "HEAD", signal: controller.signal });
    return res.ok || res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

execFileSync("pnpm", ["build"], { cwd: desktopRoot, stdio: "inherit" });

const env = { ...process.env };
if (standalone) {
  delete env.DESIGNPOD_WEB_URL;
  execFileSync("pnpm", ["prepare:local"], { cwd: desktopRoot, stdio: "inherit" });
} else if (!env.DESIGNPOD_WEB_URL?.trim()) {
  if (await isReachable(defaultDevWebUrl)) {
    env.DESIGNPOD_WEB_URL = defaultDevWebUrl;
    process.stdout.write(`[desktop dev] Connecting to running local dev server: ${defaultDevWebUrl}\n`);
  } else {
    execFileSync("pnpm", ["prepare:local"], { cwd: desktopRoot, stdio: "inherit" });
  }
}

const electronBin = path.join(
  desktopRoot,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "electron.cmd" : "electron",
);

const child = spawn(electronBin, ["."], {
  cwd: desktopRoot,
  env,
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
