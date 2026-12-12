import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import {
  bundledRendererHeaders,
  contentType,
} from "../apps/desktop/src/main/windows/renderer-assets.js";
import { chromium } from "../apps/web/node_modules/@playwright/test/index.mjs";
import { createWebServer } from "../apps/web/server/standalone-server.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const WEB_ROOT = path.join(REPO_ROOT, "apps/web");
const DIST_DIR = path.join(WEB_ROOT, "dist");

function walkFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

function verifyCssCascadeOrder() {
  const indexHtmlPath = path.join(DIST_DIR, "index.html");
  assert(existsSync(indexHtmlPath), `Missing built index.html at ${indexHtmlPath}`);
  const indexHtml = readFileSync(indexHtmlPath, "utf8");
  const stylesheetMatches = Array.from(
    indexHtml.matchAll(/<link\s+rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/g),
  );
  assert(
    stylesheetMatches.length >= 1 && stylesheetMatches.length <= 2,
    `Expected 1 or 2 deterministic <link rel="stylesheet"> tags in dist/index.html, found ${stylesheetMatches.length}: ${stylesheetMatches.map((m) => m[1]).join(", ")}`,
  );

  const distCssFiles = walkFiles(path.join(DIST_DIR, "assets"))
    .filter((f) => f.endsWith(".css"))
    .map((f) => `/${path.relative(DIST_DIR, f).replace(/\\/g, "/")}`)
    .sort();
  const linkedHrefs = stylesheetMatches.map((m) => m[1]!);
  assert.deepEqual(
    [...linkedHrefs].sort(),
    distCssFiles,
    `All dist/assets/*.css must be linked upfront in dist/index.html (no lazy CSS route chunks). Linked=${JSON.stringify(linkedHrefs)}, Emitted=${JSON.stringify(distCssFiles)}`,
  );

  const css = linkedHrefs
    .map((href) => {
      const cssPath = path.join(DIST_DIR, href.replace(/^\//, ""));
      assert(existsSync(cssPath), `Missing built CSS bundle at ${cssPath}`);
      return readFileSync(cssPath, "utf8");
    })
    .join("\n");

  const anchors: ReadonlyArray<readonly [string, string]> = [
    ["apps/web/src/styles.css", "--chat-top-clearance:1.25rem"],
    ["canvas-workbench: foundation", ".canvas-workbench{"],
    ["canvas-workbench: controls", ".basic-output-stream-pill"],
    ["canvas-workbench: card-states", "--loom-card-surface"],
    ["canvas-workbench: card-composer", ".loom-card-composer.loom-card-composer"],
    ["CropEditor.module.css", "fill:var(--glass-clear-dim)"],
    ["RotateEditor.module.css", "data-corner=nw"],
    ["apps/web/src/pages/shell/loom/loom-host.css", ".rk-loom-detail-pane"],
  ];

  const resolved: Array<{ label: string; offset: number }> = [];
  for (const [label, needle] of anchors) {
    const offset = css.indexOf(needle);
    assert(offset >= 0, `CSS anchor "${needle}" (${label}) not found in ${linkedHrefs.join(", ")}`);
    resolved.push({ label, offset });
  }

  for (let i = 1; i < resolved.length; i += 1) {
    const prev = resolved[i - 1]!;
    const curr = resolved[i]!;
    assert(
      prev.offset < curr.offset,
      `CSS cascade order violation in ${linkedHrefs.join(" + ")}: ${prev.label} (offset ${prev.offset}) must precede ${curr.label} (offset ${curr.offset})`,
    );
  }

  console.log("Gate 1 PASS — Deterministic CSS cascade order:", linkedHrefs.join(" -> "));
  for (const item of resolved) {
    console.log(`  ${String(item.offset).padStart(7)}  ${item.label}`);
  }
}

function verifyDesktopMimeAndCsp() {
  const distFiles = walkFiles(DIST_DIR);
  const unmapped: string[] = [];
  for (const abs of distFiles) {
    const rel = path.relative(DIST_DIR, abs);
    const ext = path.extname(rel).toLowerCase();
    // Skip sourcemaps and intentionally extensionless build markers / license files.
    if (!ext || ext === ".map") continue;
    const mime = contentType(rel);
    if (mime === "application/octet-stream") {
      unmapped.push(rel);
    }
  }
  assert.equal(
    unmapped.length,
    0,
    `Desktop renderer CONTENT_TYPES is missing extensions for built files: ${unmapped.slice(0, 10).join(", ")}`,
  );

  for (const embeddedPath of [
    "/windcraft/editor/embed.html",
    "/windcraft/editor/slide-view.html",
    "/html-viewer.html",
    "/mcp-app-viewer.html",
  ]) {
    const headers = bundledRendererHeaders(
      path.join(DIST_DIR, embeddedPath.slice(1)),
      `https://app.opendesignbot.local${embeddedPath}`,
    );
    assert.equal(
      headers.get("content-security-policy"),
      "frame-ancestors 'self'",
      `Expected frame-ancestors 'self' for ${embeddedPath}`,
    );
    assert.equal(
      headers.get("x-frame-options"),
      "SAMEORIGIN",
      `Expected x-frame-options SAMEORIGIN for ${embeddedPath}`,
    );
  }

  console.log(
    `Gate 2 PASS — Desktop MIME coverage (${distFiles.length} dist files) & embedded CSP headers`,
  );
}

async function verifyHeadlessRuntime() {
  const apiServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  const apiPort = await listen(apiServer);
  const webServer = createWebServer(WEB_ROOT, {
    ...process.env,
    API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
    DESIGNPOD_HOST: "127.0.0.1",
    SCREEN_PROXY_SECRET: "parity-gate-screen-proxy-secret-0123456789abcdef",
  });
  const webPort = await listen(webServer);
  const origin = `http://127.0.0.1:${webPort}`;

  const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const browser = await chromium.launch({
    headless: true,
    ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
  });

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err?.stack || String(err)));

    await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      (window as unknown as { __cspViolations: Array<unknown> }).__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        (window as unknown as { __cspViolations: Array<unknown> }).__cspViolations.push({
          directive: e.violatedDirective,
          blockedURI: e.blockedURI,
          sourceFile: e.sourceFile,
        });
      });
    });

    // 1. Windcraft embed iframe
    const wcResult = (await page.evaluate(`new Promise((resolve) => {
      const container = document.createElement("div");
      container.style.cssText = "width:1000px;height:700px;position:fixed;top:0;left:0;z-index:99999;background:#fff;";
      document.body.appendChild(container);
      const iframe = document.createElement("iframe");
      iframe.src = "/windcraft/editor/embed.html";
      iframe.style.cssText = "width:100%;height:100%;border:0;";
      const timer = setTimeout(() => { iframe.remove(); container.remove(); resolve({ ok: false, reason: "timeout" }); }, 8000);
      const onMsg = (e) => {
        if (e.source !== iframe.contentWindow) return;
        const m = e.data;
        if (!m || m.wc !== "editor") return;
        if (m.t === "ready") {
          iframe.contentWindow.postMessage({
            wc: "host",
            t: "init",
            theme: "light",
            locale: "zh-CN",
            tailwind: false,
            unifiedToolbar: true,
            ui: { panels: true, nav: true },
            hostMethods: [],
            data: { id: "g1", title: "Parity Page", htmlCode: "<!DOCTYPE html><html><body><h1>Parity</h1></body></html>", version: 1, category: "webpage", description: "", tags: [], project: { id: "p1", name: "Default" }, categories: [], plane: [] },
          }, "*");
        } else if (m.t === "mounted" || m.t === "painted") {
          clearTimeout(timer);
          window.removeEventListener("message", onMsg);
          iframe.remove();
          container.remove();
          resolve({ ok: true, event: m.t });
        }
      };
      window.addEventListener("message", onMsg);
      container.appendChild(iframe);
    })`)) as { ok: boolean };
    assert(wcResult.ok, `Windcraft embed failed: ${JSON.stringify(wcResult)}`);

    // 2. Windcraft slide-view iframe
    const slideResult = (await page.evaluate(`new Promise((resolve) => {
      const iframe = document.createElement("iframe");
      iframe.src = "/windcraft/editor/slide-view.html";
      iframe.style.cssText = "width:640px;height:360px;position:fixed;top:0;left:0;z-index:99999;";
      const timer = setTimeout(() => { iframe.remove(); resolve({ ok: false, reason: "timeout" }); }, 5000);
      const onMsg = (e) => {
        if (e.source !== iframe.contentWindow) return;
        if (e.data && e.data.type === "loom-slide-view-ready") {
          iframe.contentWindow.postMessage({ type: "loom-slide-render", html: "<html><body><h1>Slide 1</h1></body></html>" }, "*");
          setTimeout(() => {
            clearTimeout(timer);
            window.removeEventListener("message", onMsg);
            const stageSrcdoc = iframe.contentDocument?.getElementById("stage")?.getAttribute("srcdoc") || "";
            iframe.remove();
            resolve({ ok: Boolean(stageSrcdoc) });
          }, 300);
        }
      };
      window.addEventListener("message", onMsg);
      document.body.appendChild(iframe);
    })`)) as { ok: boolean };
    assert(slideResult.ok, `Windcraft slide-view failed: ${JSON.stringify(slideResult)}`);

    // 3. Native VideoDetailWorkspace chunk verification (zero legacy iframe)
    const assets = readdirSync(path.join(DIST_DIR, "assets"));
    const videoChunk = assets.find((f) => /^VideoDetailWorkspace-.*\.js$/.test(f));
    assert(videoChunk, "Missing VideoDetailWorkspace chunk in dist/assets");

    // 4. Plait whiteboard mount & all lazy DetailWorkspaces import
    const docChunk = assets.find((f) => /^DocumentDetailWorkspace-.*\.js$/.test(f));
    assert(docChunk, "Missing DocumentDetailWorkspace chunk in dist/assets");
    const reasoningChunk = assets.find((f) => /^ReasoningDetailWorkspace-.*\.js$/.test(f));
    assert(reasoningChunk, "Missing ReasoningDetailWorkspace chunk in dist/assets");

    const lazyChunks = [
      /^DocumentDetailWorkspace-.*\.js$/,
      /^ReasoningDetailWorkspace-.*\.js$/,
      /^StoryboardDetailWorkspace-.*\.js$/,
      /^WebDetailWorkspace-.*\.js$/,
      /^VideoDetailWorkspace-.*\.js$/,
      /^LoomBrowserDetailWorkspace-.*\.js$/,
    ].map((re) => {
      const found = assets.find((f) => re.test(f));
      assert(found, `Missing DetailWorkspace chunk matching ${re}`);
      return found;
    });

    const runtimeCheck = (await page.evaluate(`(async () => {
      const stubPort = {
        readTextFile: async () => ({ content: "", mtimeMs: 1, size: 0 }),
        writeFile: async () => ({}),
        writeBase64File: async () => ({}),
        statFile: async () => ({ exists: false, mtimeMs: 0, size: 0 }),
      };

      const docMod = await import("/assets/${docChunk}");
      const docExportOk = typeof docMod.LoomDocumentDetailWorkspace === "function";

      const reasonMod = await import("/assets/${reasoningChunk}");
      const reasonHost = document.createElement("div");
      reasonHost.style.cssText = "width:900px;height:600px;position:fixed;top:0;left:0;z-index:99999;background:#fff;";
      document.body.appendChild(reasonHost);
      const reasonHandle = reasonMod.mountLoomReasoningDetailWorkspace(reasonHost, {
        agentId: "agent-1",
        filePath: "boards/parity.reasoning.json",
        initialRawContent: JSON.stringify({
          format: "loom-whiteboard-v2",
          title: "Parity",
          updatedAt: "2026-12-07T00:00:00.000Z",
          elements: [],
          appState: {},
          files: {},
          aiContextMarkdown: "",
          stats: { notes: 0, mindmaps: 0, shapes: 0, connectors: 0, frames: 0, links: 0, attachments: 0, drawings: 0 },
        }),
        locale: "zh-CN",
        fileSyncPort: stubPort,
        onStageText: () => {},
      });
      await new Promise((r) => setTimeout(r, 1200));
      const plaitCanvasOk = Boolean(
        reasonHost.querySelector(".loom-wb-root .plait-board-container .board-host-svg"),
      );
      reasonHandle?.unmount?.();
      reasonHost.remove();

      const videoMod = await import("/assets/${videoChunk}");
      const videoExportOk = typeof videoMod.LoomVideoDetailWorkspace === "function";

      for (const chunk of ${JSON.stringify(lazyChunks)}) {
        await import("/assets/" + chunk);
      }
      return { docExportOk, plaitCanvasOk, videoExportOk, chunkCount: ${lazyChunks.length} };
    })()`)) as {
      docExportOk: boolean;
      plaitCanvasOk: boolean;
      videoExportOk: boolean;
      chunkCount: number;
    };

    const videoBundleSource = readFileSync(path.join(DIST_DIR, "assets", videoChunk), "utf8");
    const cssAsset = assets.find((f) => /^style-.*\.css$/.test(f));
    const cssBundleSource = cssAsset
      ? readFileSync(path.join(DIST_DIR, "assets", cssAsset), "utf8")
      : "";
    const nativeVideoStudioOk =
      runtimeCheck.videoExportOk &&
      videoBundleSource.includes("loom-vs-root") &&
      cssBundleSource.includes(".loom-vs-root") &&
      !new RegExp(["open", "cut"].join(""), "i").test(videoBundleSource) &&
      !videoBundleSource.includes("<iframe");

    assert(
      runtimeCheck.docExportOk,
      `DocumentDetailWorkspace export missing: ${JSON.stringify(runtimeCheck)}`,
    );
    assert(
      runtimeCheck.plaitCanvasOk,
      `Plait whiteboard mount failed: ${JSON.stringify(runtimeCheck)}`,
    );
    assert(
      nativeVideoStudioOk,
      `Native VideoDetailWorkspace bundle check failed: ${JSON.stringify(runtimeCheck)}`,
    );

    const cspViolations = (await page.evaluate(
      () => (window as unknown as { __cspViolations: unknown[] }).__cspViolations,
    )) as unknown[];
    assert.equal(
      cspViolations.length,
      0,
      `CSP violations detected: ${JSON.stringify(cspViolations)}`,
    );
    assert.equal(
      pageErrors.length,
      0,
      `Uncaught page errors detected: ${JSON.stringify(pageErrors)}`,
    );

    console.log(
      `Gate 3 PASS — Headless Chrome runtime smoke passed (Windcraft embed + slide-view, native Video Studio, Plait whiteboard, ${runtimeCheck.chunkCount} detail chunks, 0 CSP violations, 0 page errors)`,
    );
  } finally {
    await browser.close();
    webServer.close();
    apiServer.close();
  }
}

async function main() {
  verifyCssCascadeOrder();
  verifyDesktopMimeAndCsp();
  await verifyHeadlessRuntime();
}

void main().catch((err) => {
  console.error("PARITY GATE FAILED:", err);
  process.exit(1);
});
