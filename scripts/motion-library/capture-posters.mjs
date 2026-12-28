#!/usr/bin/env node
/**
 * Captures deterministic golden-frame Mist (paper) & Obsidian (dark) 960x600 WebP posters
 * for every motion block in `resources/inspiration/motion/items/` so gallery grids render
 * at 60fps with zero idle iframes.
 *
 * Usage:
 *   pnpm --filter @designpod/web exec tsx ../../scripts/motion-library/capture-posters.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MotionLibraryService } from "../../packages/loom-engine/src/inspiration/motion-library-service.ts";
import { readMotionPreviewAsset } from "../../packages/loom-engine/src/inspiration/motion-preview-html.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const requireFromWeb = createRequire(path.join(REPO_ROOT, "apps/web/package.json"));
const { chromium } = requireFromWeb("playwright");
const POSTERS_DIR = path.join(REPO_ROOT, "resources/inspiration/motion/preview-assets/posters");
const WIDTH = 960;
const HEIGHT = 600;

/** Curated golden-frame progress `t` per motion block so every static poster captures its signature visual moment. */
const GOLDEN_PROGRESS = {
  "mb-card-flip-3d-reveal": 0.48,
  "mb-dual-liquid-xray": 0.5,
  "mb-spring-before-after-compare": 0.5,
  "mb-scroll-stacking-cards": 0.34,
  "mb-portal-clip-expand": 0.26,
  "mb-media-between-text-scroll": 0.82,
  "mb-progressive-blur-card": 0.88,
  "mb-staggered-metric-bars": 0.96,
  "mb-kinetic-line-mask": 0.86,
  "mb-velocity-horizontal-reel": 0.32,
  "mb-sliding-mechanical-number": 0.15,
  "mb-scroll-3d-perspective-grid": 0.3,
  "mb-text-clip-scroll-reveal": 0.56,
  "mb-sliced-kinetic-headline": 0.14,
  "mb-brace-expand-headline": 0.72,
  "mb-circle-iris-transition": 0.68,
  "mb-timeline-milestone-travel": 0.82,
  "mb-disclosure-curtain-card": 0.78,
  "mb-spring-card-carousel": 0.35,
  "mb-cube-3d-carousel": 0.18,
  "mb-parallax-floating-gallery": 0.35,
  "mb-custom-label-cursor": 0.45,
  "mb-edge-aware-slider": 0.62,
  "mb-worm-pagination-dots": 0.4,
  "mb-hover-image-grid-reveal": 0.32,
  "mb-seam-panel-transition": 0.55,
  "mb-scroll-text-highlight": 0.78,
  "mb-grid-zoom-detail-preview": 0.88,
  "mb-branch-env-clone-stack": 0.5,
  "mb-query-to-telemetry-dashboard": 0.30,
  "mb-elastic-replica-scale": 0.72,
  "mb-station-metric-board": 0.62,
  "mb-device-narrative-callout-stage": 0.38,
  "mb-sticky-grid-alternating-parallax": 0.48,
  "mb-portal-frame-editorial-quote": 0.58,
  "mb-staggered-diagonal-type-sweep": 0.46,
  "mb-pinned-horizontal-editorial-deck": 0.48,
};

const DEFAULT_GOLDEN_PROGRESS = 0.62;
const CONCURRENCY = 6;

async function main() {
  fs.mkdirSync(POSTERS_DIR, { recursive: true });
  const onlyMissing = process.argv.includes("--only-missing");
  const service = new MotionLibraryService();
  const { items } = service.search({ minScore: 0, limit: 500 });

  // Serve previews & static assets over ephemeral localhost so images load cleanly with zero base64 bloat
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname.startsWith("/assets/")) {
      const file = path.basename(url.pathname.slice("/assets/".length));
      const asset = readMotionPreviewAsset(file);
      if (!asset) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": asset.contentType });
      res.end(asset.body);
      return;
    }
    if (url.pathname.startsWith("/preview/")) {
      const id = decodeURIComponent(url.pathname.slice("/preview/".length));
      const theme = url.searchParams.get("theme") === "obsidian" ? "obsidian" : "paper";
      const t = Object.hasOwn(GOLDEN_PROGRESS, id) ? GOLDEN_PROGRESS[id] : DEFAULT_GOLDEN_PROGRESS;
      const html = service.getPreviewHtml(id, {
        theme,
        mode: "card",
        autoplay: false,
        assetBaseUrl: "/assets",
        ...(typeof t === "number" ? { initialProgress: t } : {}),
      });
      if (!html) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-motion-posters-"));
  const chromeCandidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    const tasks = [];
    for (const item of items) {
      for (const theme of ["paper", "obsidian"]) {
        const webpPath = path.join(POSTERS_DIR, `${item.id}.${theme}.webp`);
        if (onlyMissing && fs.existsSync(webpPath)) continue;
        tasks.push({ id: item.id, theme, webpPath });
      }
    }

    let cursor = 0;
    let count = 0;
    let errors = 0;

    async function worker() {
      const context = await browser.newContext({
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: 1.5,
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (err) => pageErrors.push(err.message));

      try {
        while (cursor < tasks.length) {
          const task = tasks[cursor++];
          if (!task) break;
          pageErrors.length = 0;
          const targetUrl = `http://127.0.0.1:${port}/preview/${encodeURIComponent(task.id)}?theme=${task.theme}`;
          await page.goto(targetUrl, { waitUntil: "networkidle" });
          await page.evaluate(async () => {
            const imgs = Array.from(document.querySelectorAll("img"));
            await Promise.all(
              imgs.map((img) =>
                img.complete
                  ? Promise.resolve()
                  : new Promise((r) => {
                      img.addEventListener("load", r, { once: true });
                      img.addEventListener("error", r, { once: true });
                    }),
              ),
            );
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          });
          await page.waitForTimeout(140);

          if (pageErrors.length > 0) {
            errors++;
            console.error(
              `[motion-posters] PAGEERROR ${task.id} (${task.theme}): ${pageErrors.join(" | ")}`,
            );
          }

          const pngPath = path.join(tmpDir, `${task.id}.${task.theme}.png`);
          await page.screenshot({ path: pngPath, type: "png" });
          execFileSync(
            "ffmpeg",
            [
              "-y",
              "-loglevel",
              "error",
              "-i",
              pngPath,
              "-vf",
              `scale=${WIDTH}:${HEIGHT}:flags=lanczos`,
              "-c:v",
              "libwebp",
              "-q:v",
              "82",
              task.webpPath,
            ],
            { stdio: "inherit" },
          );
          count++;
        }
      } finally {
        await context.close();
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, Math.max(1, tasks.length)) }, () => worker()),
    );
    const allPosters = fs.readdirSync(POSTERS_DIR).filter((f) => f.endsWith(".webp"));
    const allBytes = allPosters.reduce(
      (sum, f) => sum + fs.statSync(path.join(POSTERS_DIR, f)).size,
      0,
    );
    console.log(
      `[motion-posters] Captured ${count} posters (${errors} page errors). Total on disk: ${allPosters.length} posters (${items.length} items x 2 themes), ${(allBytes / 1024).toFixed(1)} KB (avg ${(allBytes / Math.max(1, allPosters.length) / 1024).toFixed(1)} KB/poster)`,
    );
    if (errors > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[motion-posters] FAILED:", err);
  process.exit(1);
});
