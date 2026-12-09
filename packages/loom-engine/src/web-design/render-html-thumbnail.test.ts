import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { prepareThumbnailHtml } from "./render-html-thumbnail.js";

describe("prepareThumbnailHtml", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("rewrites loading=lazy to eager, decoding=async to sync, and resolves /api/loom/files URLs", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "odb-prep-thumb-"));
    tempDirs.push(root);
    const imgPath = path.join(root, "outputs", "images", "pic.png");
    const htmlPath = path.join(root, "outputs", "pages", "index.html");
    await mkdir(path.dirname(imgPath), { recursive: true });
    await mkdir(path.dirname(htmlPath), { recursive: true });
    await writeFile(imgPath, Buffer.from([137, 80, 78, 71]));

    const rawHtml = `<!doctype html>
<html>
  <head><title>Test</title></head>
  <body>
    <img src="/api/loom/files/agent/agent-1/outputs/images/pic.png?t=123" loading="lazy" decoding="async" alt="pic" />
    <img src="../images/pic.png" loading='lazy' decoding='async' alt="rel" />
    <p data-note='loading="lazy" decoding="async"'>text</p>
  </body>
</html>`;

    const prepared = prepareThumbnailHtml(rawHtml, {
      absPath: htmlPath,
      workspaceDir: root,
    });

    expect(prepared).toContain(pathToFileURL(imgPath).href);
    expect(prepared).not.toContain("/api/loom/files/agent/agent-1/outputs/images/pic.png");
    expect(prepared).toContain('loading="eager" decoding="sync"');
    expect(prepared).toContain("loading='eager' decoding='sync'");
    // Non-img content stays untouched
    expect(prepared).toContain(`data-note='loading="lazy" decoding="async"'`);
    expect(prepared).toContain("<base href=");
  });

  it("makes external http(s) font stylesheets non-render-blocking while preserving local stylesheets", () => {
    const rawHtml = `<!doctype html>
<html>
  <head>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/inter@5/index.min.css" crossorigin="anonymous">
    <link rel="stylesheet" href="./local.css">
    <link rel="stylesheet" href="https://example.com/print.css" media="print">
  </head>
  <body><main>hi</main></body>
</html>`;

    const prepared = prepareThumbnailHtml(rawHtml, {
      absPath: "/tmp/ws/outputs/pages/page.html",
      workspaceDir: "/tmp/ws",
    });

    expect(prepared).toContain(
      `<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap" rel="stylesheet" media="print" onload="this.media='all'">`,
    );
    expect(prepared).toContain(
      `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/inter@5/index.min.css" crossorigin="anonymous" media="print" onload="this.media='all'">`,
    );
    // Local stylesheets and links that already set media stay untouched
    expect(prepared).toContain(`<link rel="stylesheet" href="./local.css">`);
    expect(prepared).toContain(
      `<link rel="stylesheet" href="https://example.com/print.css" media="print">`,
    );
  });
});
