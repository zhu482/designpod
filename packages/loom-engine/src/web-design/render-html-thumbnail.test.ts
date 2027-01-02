import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThumbnailBrowserRunner } from "./render-html-thumbnail.js";
import {
  buildFullPageBackdropExpandScript,
  disposeThumbnailWorkers,
  prepareThumbnailHtml,
  renderHtmlThumbnailsToBuffers,
  withWarmBrowserSession,
} from "./render-html-thumbnail.js";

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

  it("injects WebGL premultiplied-alpha guard, reveals scroll-reveal blocks, and converts blocking @import fonts", () => {
    const rawHtml = `<!doctype html>
<html>
  <head>
    <style>
      @import url("https://fonts.googleapis.com/css2?family=Newsreader:wght@400;600&display=swap");
      .reveal { opacity: 0; }
    </style>
  </head>
  <body><canvas id="optics"></canvas><section class="reveal">Shown</section></body>
</html>`;

    const prepared = prepareThumbnailHtml(rawHtml, {
      absPath: "/tmp/ws/outputs/pages/page.html",
      workspaceDir: "/tmp/ws",
    });

    expect(prepared).toContain('data-loom-thumb-webgl-guard="1"');
    expect(prepared).toContain("premultipliedAlpha:false");
    expect(prepared).toContain(
      `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:wght@400;600&amp;display=swap" media="print" onload="this.media='all'" />`,
    );
    expect(prepared).not.toContain("@import url(");
    expect(prepared).toContain(".reveal:not([aria-hidden='true']):not([hidden]):not(.is-hidden)");
    expect(prepared).toContain("backdrop-filter:none!important");
    expect(prepared).toContain("text-wrap:auto!important");
  });

  it("anchors foreground position:fixed bottom and top bars cleanly in full-page capture script", () => {
    const script = buildFullPageBackdropExpandScript();
    expect(script).toContain("fixedTopBars");
    expect(script).toContain("fixedBottomBars");
    expect(script).toContain("anchorFixedToDocY");
  });
});

describe("renderHtmlThumbnailsToBuffers warm pool, priority, abort & dual JPEG", () => {
  function gate() {
    let resolve!: () => void;
    const promise = new Promise<void>((ready) => {
      resolve = ready;
    });
    return { promise, resolve };
  }

  it("isolates browser sessions across independently loaded pools while reusing each slot", async () => {
    const sessionId = (session: { sessionId: string }) => Promise.resolve(session.sessionId);
    const first = await withWarmBrowserSession({}, sessionId);
    expect(first).toBeTruthy();
    expect(await withWarmBrowserSession({}, sessionId)).toBe(first);
    vi.resetModules();
    const other = await import("./render-html-thumbnail.js");
    const second = await other.withWarmBrowserSession({}, sessionId);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it("does not reopen a session while its idle close is in flight", async () => {
    const closed = gate();
    const closing: string[] = [];
    const runner: ThumbnailBrowserRunner = async (id, args) => {
      if (args[0] === "screenshot") await writeFile(args[args.length - 1]!, Buffer.from("jpeg"));
      if (args[0] === "close") {
        closing.push(id);
        await closed.promise;
      }
      return true;
    };
    vi.useFakeTimers();
    try {
      await renderHtmlThumbnailsToBuffers(
        "<html><body>preview</body></html>",
        { absPath: "/tmp/ws/outputs/pages/preview.html", workspaceDir: "/tmp/ws" },
        runner,
      );
      vi.advanceTimersToNextTimer();
      expect(closing).toHaveLength(1);
      const active = await withWarmBrowserSession({}, async (session) => session.sessionId);
      expect(active).toBeTruthy();
      expect(active).not.toBe(closing[0]);
    } finally {
      closed.resolve();
      vi.useRealTimers();
      await disposeThumbnailWorkers(runner);
    }
  });

  it("captures dual JPEG buffers from one page open, reuses fixed pool sessions, prioritizes high over low, and cancels aborted queued work", async () => {
    const calls: Array<{ sessionId: string; args: string[] }> = [];
    const openedOrder: string[] = [];
    const bothBusy = gate();
    const firstGate = gate();
    const secondGate = gate();
    let gatedCount = 0;

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const fakeRunner: ThumbnailBrowserRunner = async (sessionId, args) => {
      calls.push({ sessionId, args });
      if (args[0] === "open" && args[1] !== "about:blank") {
        openedOrder.push(sessionId);
        // Hold the first two concurrent renders until queued tasks pile up.
        if (gatedCount < 2) {
          gatedCount += 1;
          if (gatedCount === 2) bothBusy.resolve();
          await (gatedCount === 1 ? firstGate : secondGate).promise;
        } else {
          // Only one slot becomes free at first, so filesystem timing cannot
          // reorder the two queued opens after the scheduler chose a winner.
          secondGate.resolve();
        }
      }
      if (args[0] === "screenshot") {
        const outPath = args[args.length - 1]!;
        await writeFile(outPath, fakeJpeg);
      }
      return true;
    };

    try {
      // Fill both pool slots with slow low-priority renders.
      const slow1 = renderHtmlThumbnailsToBuffers(
        "<html><body>slow1</body></html>",
        {
          absPath: "/tmp/ws/outputs/pages/slow1.html",
          workspaceDir: "/tmp/ws",
          viewportWidth: 1440,
          alsoFullPage: true,
          priority: "low",
        },
        fakeRunner,
      );
      const slow2 = renderHtmlThumbnailsToBuffers(
        "<html><body>slow2</body></html>",
        {
          absPath: "/tmp/ws/outputs/pages/slow2.html",
          workspaceDir: "/tmp/ws",
          viewportWidth: 1440,
          alsoFullPage: true,
          priority: "low",
        },
        fakeRunner,
      );

      // Let both slots acquire and reach "open".
      await bothBusy.promise;

      const lowQueuedRuns: string[] = [];
      const lowRunner: ThumbnailBrowserRunner = async (sessionId, args) => {
        if (args[0] === "open" && args[1] !== "about:blank") {
          lowQueuedRuns.push("low");
        }
        return fakeRunner(sessionId, args);
      };
      const abortedController = new AbortController();
      const abortedRunner: ThumbnailBrowserRunner = async (sessionId, args) => {
        if (args[0] === "open" && args[1] !== "about:blank") {
          lowQueuedRuns.push("aborted-should-not-run");
        }
        return fakeRunner(sessionId, args);
      };
      const highRunner: ThumbnailBrowserRunner = async (sessionId, args) => {
        if (args[0] === "open" && args[1] !== "about:blank") {
          lowQueuedRuns.push("high");
        }
        return fakeRunner(sessionId, args);
      };

      const queuedLow = renderHtmlThumbnailsToBuffers(
        "<html><body>low</body></html>",
        {
          absPath: "/tmp/ws/outputs/pages/low.html",
          workspaceDir: "/tmp/ws",
          priority: "low",
        },
        lowRunner,
      );
      const queuedAborted = renderHtmlThumbnailsToBuffers(
        "<html><body>aborted</body></html>",
        {
          absPath: "/tmp/ws/outputs/pages/aborted.html",
          workspaceDir: "/tmp/ws",
          priority: "low",
          signal: abortedController.signal,
        },
        abortedRunner,
      );
      const queuedHigh = renderHtmlThumbnailsToBuffers(
        "<html><body>high</body></html>",
        {
          absPath: "/tmp/ws/outputs/pages/high.html",
          workspaceDir: "/tmp/ws",
          priority: "high",
        },
        highRunner,
      );

      // Abort the queued task before any slot frees up.
      abortedController.abort();
      const abortedResult = await queuedAborted;
      expect(abortedResult).toEqual({ hero: null, canvas: null });

      // Release one slot. The high-priority task should get it.
      firstGate.resolve();
      const [r1, r2, rLow, rHigh] = await Promise.all([slow1, slow2, queuedLow, queuedHigh]);

      expect(r1.hero?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(r1.canvas?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(r2.hero?.byteLength).toBeGreaterThan(0);
      expect(rLow.hero?.byteLength).toBeGreaterThan(0);
      expect(rHigh.hero?.byteLength).toBeGreaterThan(0);

      // Priority order: high ran before queued low, aborted never ran.
      expect(lowQueuedRuns).toEqual(["high", "low"]);

      // Fixed warm pool sessions reused across renders; healthy renders reset to about:blank instead of closing.
      expect(openedOrder).toHaveLength(4);
      expect(openedOrder[0]).not.toBe(openedOrder[1]);
      expect(new Set(openedOrder)).toEqual(new Set(openedOrder.slice(0, 2)));
      const closeCallsBeforeDispose = calls.filter((c) => c.args[0] === "close");
      expect(closeCallsBeforeDispose).toHaveLength(0);
      expect(calls.some((c) => c.args[0] === "open" && c.args[1] === "about:blank")).toBe(true);

      // Both hero and full-page screenshots use native JPEG format.
      const shotCalls = calls.filter((c) => c.args[0] === "screenshot");
      expect(shotCalls.length).toBeGreaterThanOrEqual(4);
      for (const shot of shotCalls) {
        expect(shot.args).toContain("--screenshot-format");
        expect(shot.args).toContain("jpeg");
      }

      // Settle scripts use window.scrollTo (never scrollIntoView), and full-page capture expands fixed backdrops.
      const evalCalls = calls.filter((c) => c.args[0] === "eval");
      expect(evalCalls.length).toBeGreaterThanOrEqual(4);
      const settleCalls = evalCalls.filter((ev) => (ev.args[1] ?? "").includes("document.images"));
      expect(settleCalls.length).toBeGreaterThanOrEqual(4);
      for (const ev of settleCalls) {
        const script = ev.args[1] ?? "";
        expect(script).not.toContain("scrollIntoView");
        expect(script).toContain("window.scrollTo");
      }
      const backdropExpandCalls = evalCalls.filter((ev) =>
        (ev.args[1] ?? "").includes('cs.position !== "fixed"'),
      );
      expect(backdropExpandCalls.length).toBeGreaterThanOrEqual(1);

      // Disposing closes both warm sessions cleanly.
      await disposeThumbnailWorkers(fakeRunner);
      const closeCallsAfterDispose = calls.filter((c) => c.args[0] === "close");
      expect(closeCallsAfterDispose.map((call) => call.sessionId).sort()).toEqual(
        openedOrder.slice(0, 2).sort(),
      );
    } finally {
      await disposeThumbnailWorkers(fakeRunner);
    }
  });
});
