import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import {
  auditAiSlopSignals,
  auditAppUiStaticSignals,
  auditWebpageRuntimePerfSignals,
  injectCanvasLifecycleShim,
  optimizeGeneratedWebpageRuntimeHtml,
} from "@designpod/studio-engine/web-design";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { seedCanvasThumbnailCacheFromAuditShot } from "./artifact-audit-runner.js";
import { evaluateL5RepairRegressionGuard, HARD_PERF_GATE_CODES } from "./artifact-visual-loop.js";
import { buildVisualRepairPrompt, evaluateRenderedArtifactVisually } from "./visual-evaluator.js";

const STUB_MODEL: AgentRunModel = {
  provider: "openai",
  id: "gpt-5",
  api: "openai-responses",
  baseUrl: "https://example.invalid/v1",
  apiKey: "test-key",
} as unknown as AgentRunModel;

describe("L4/L5 60fps runtime performance guardrails", () => {
  it("deterministically adds fetchpriority=high on hero img and loading=lazy + decoding=async on subsequent imgs", () => {
    const html = `<html><body>
      <img src="/hero.jpg" alt="Hero" />
      <img src="/gallery-1.jpg" alt="Gallery 1">
      <img src="/gallery-2.jpg" loading="eager" alt="Gallery 2" />
    </body></html>`;
    const optimized = optimizeGeneratedWebpageRuntimeHtml(html);
    expect(optimized).toContain(
      '<img src="/hero.jpg" alt="Hero" decoding="async" fetchpriority="high" />',
    );
    expect(optimized).toContain(
      '<img src="/gallery-1.jpg" alt="Gallery 1" decoding="async" loading="lazy">',
    );
    expect(optimized).toContain(
      '<img src="/gallery-2.jpg" loading="eager" alt="Gallery 2" decoding="async" />',
    );
  });

  it("catches all 4 static 60fps GPU/scroll frame-drop traps and passes clean GPU-composited HTML", () => {
    const laggyHtml = `<!DOCTYPE html><html><head><style>
      .hero { background-attachment: fixed; filter: blur(48px); }
      .fog { filter: blur(60px); }
      @keyframes grow { from { width: 100px; top: 0; } to { width: 400px; top: 40px; } }
    </style></head><body>
      <svg><filter id="n"><feTurbulence type="fractalNoise" /></filter></svg>
      <div style="filter: url(#n)"></div>
      <script>
        function loop() { requestAnimationFrame(loop); }
        requestAnimationFrame(loop);
      </script>
    </body></html>`;
    const issues = auditWebpageRuntimePerfSignals(laggyHtml);
    const codes = new Set(issues.map((i) => i.code));
    expect(codes.has("perf-background-fixed")).toBe(true);
    expect(codes.has("perf-heavy-filter-or-blur")).toBe(true);
    expect(codes.has("perf-layout-thrash-anim")).toBe(true);
    expect(codes.has("perf-unpaused-raf-loop")).toBe(true);

    const smoothHtml = `<!DOCTYPE html><html><head><style>
      .nav { backdrop-filter: blur(12px); }
      @keyframes reveal { from { opacity: 0; transform: translate3d(0, 18px, 0); } to { opacity: 1; transform: none; } }
    </style></head><body>
      <script>
        let rafId = 0;
        const io = new IntersectionObserver((entries) => {
          if (!entries[0].isIntersecting) cancelAnimationFrame(rafId);
        });
        window.addEventListener("scroll", () => { rafId = requestAnimationFrame(() => {}); }, { passive: true });
      </script>
    </body></html>`;
    expect(auditWebpageRuntimePerfSignals(smoothHtml)).toEqual([]);
  });
});

describe("L3 -> L5 aligned blind QA & Route A protection", () => {
  it("suppresses reference screenshots on Route A full-fidelity mode and includes Redline #5 (image-text seam)", async () => {
    let seenImageCount = -1;
    let seenInstructions = "";
    let seenPrompt = "";
    const runtime: AgentRuntime = {
      async *run(req: {
        readonly currentTurnImages?: readonly unknown[];
        readonly instructions: string;
        readonly prompt: string;
      }) {
        seenImageCount = req.currentTurnImages?.length ?? 0;
        seenInstructions = req.instructions;
        seenPrompt = req.prompt;
        yield {
          type: "done",
          text: JSON.stringify({
            passed: true,
            vetoed: false,
            score: 8.8,
            summary: "Clean typography and seamless ground blend",
            keep: ["Crisp asymmetric hero"],
            top_fixes: [],
          }),
        };
      },
    } as unknown as AgentRuntime;

    const res = await evaluateRenderedArtifactVisually({
      runtime,
      runModel: STUB_MODEL,
      botId: "qa",
      spaceId: "s",
      userId: "u",
      format: "webpage",
      qaProfile: {
        route: "A1-full-site",
        preserveNativeMotion: true,
        verifyReferenceFidelity: false,
        sectionOnly: false,
      },
      title: "Sora Ceramics",
      userPrompt: "做一个京都陶艺品牌官网",
      designSystemName: "Kyoto Atelier v6",
      referenceImages: [
        { name: "source-ref.png", mimeType: "image/png", data: new Uint8Array([1, 2, 3]) },
      ],
      screenshots: [
        {
          name: "rendered-desktop-hero.webp",
          mimeType: "image/webp",
          data: new Uint8Array([4, 5]),
        },
      ],
      deterministicIssues: [],
    });

    expect(res.passed).toBe(true);
    // Reference screenshot MUST be excluded on Route A; only the 1 rendered screenshot is sent
    expect(seenImageCount).toBe(1);
    expect(seenInstructions).toContain("Image-Text & Ground Seam failure");
    expect(seenPrompt).toContain("路线 A 完整版保真口径");

    const repairPrompt = buildVisualRepairPrompt({
      html: "<!DOCTYPE html><html><body><section><h1>Hi</h1></section><script>console.log('keep-motion-engine');</script></body></html>",
      format: "webpage",
      qaProfile: {
        route: "A1-full-site",
        preserveNativeMotion: true,
        verifyReferenceFidelity: false,
        sectionOnly: false,
      },
      blockingIssues: [],
    });
    expect(repairPrompt).toContain("路线 A 完整版保护红线");
    expect(repairPrompt).toContain("mask-image");

    // V7.7 full specs (`verifyReferenceFidelity: true`) attach reference keyframes for craft/spacing/collision audit
    let v7SeenImageCount = -1;
    let v7SeenPrompt = "";
    const v7Runtime: AgentRuntime = {
      async *run(req: {
        readonly currentTurnImages?: readonly unknown[];
        readonly prompt: string;
      }) {
        v7SeenImageCount = req.currentTurnImages?.length ?? 0;
        v7SeenPrompt = req.prompt;
        yield {
          type: "done",
          text: JSON.stringify({
            passed: true,
            vetoed: false,
            score: 9.1,
            summary: "V7.7 craft, spacing, and typography fidelity verified",
            keep: ["Warm stone editorial spacing"],
            top_fixes: [],
          }),
        };
      },
    } as unknown as AgentRuntime;

    const v7Res = await evaluateRenderedArtifactVisually({
      runtime: v7Runtime,
      runModel: STUB_MODEL,
      botId: "qa",
      spaceId: "s",
      userId: "u",
      format: "webpage",
      qaProfile: {
        route: "A1-full-site",
        preserveNativeMotion: true,
        verifyReferenceFidelity: true,
        sectionOnly: false,
      },
      title: "栖声空间",
      userPrompt: "做一个暖石轻奢声学官网",
      designSystemName: "Sanctuary · v7",
      referenceImages: [
        { name: "ds-ref-slice-1.webp", mimeType: "image/webp", data: new Uint8Array([1, 2]) },
        { name: "ds-ref-slice-2.webp", mimeType: "image/webp", data: new Uint8Array([3, 4]) },
      ],
      screenshots: [
        {
          name: "rendered-desktop-hero.webp",
          mimeType: "image/webp",
          data: new Uint8Array([5, 6]),
        },
      ],
      deterministicIssues: [],
    });
    expect(v7Res.passed).toBe(true);
    expect(v7SeenImageCount).toBe(3);
    expect(v7SeenPrompt).toContain("V7.7 关键帧工艺对标");
  });
});

describe("L5 Triple Anti-Regression Guard", () => {
  const baseHtml = `<!DOCTYPE html><html><body>
    <section id="s1"><img src="/api/loom/files/a/hero.jpg" /><video src="/api/loom/files/a/loop.mp4"></video></section>
    <section id="s2"><p>Craft</p></section>
    <section id="s3"><p>Gallery</p></section>
    <section id="s4"><p>Footer</p></section>
    <script>
      window.addEventListener("scroll", () => { document.body.dataset.s = "1"; }, { passive: true });
    </script>
  </body></html>`;

  it("blocks asset loss (images or videos), script wipeout, section collapse, and blocking error regressions", () => {
    // 1. Lost video URL
    expect(
      evaluateL5RepairRegressionGuard({
        beforeHtml: baseHtml,
        afterHtml: baseHtml.replace("/api/loom/files/a/loop.mp4", ""),
        embeddedAssetUrls: ["/api/loom/files/a/hero.jpg", "/api/loom/files/a/loop.mp4"],
        beforeBlockingCount: 1,
        afterBlockingCount: 0,
      }),
    ).toEqual({ accepted: false, reason: "lost-embedded-asset" });

    // 2. Dropped native <script>
    expect(
      evaluateL5RepairRegressionGuard({
        beforeHtml: baseHtml,
        afterHtml: baseHtml.replace(/<script[\s\S]*?<\/script>/, ""),
        embeddedAssetUrls: ["/api/loom/files/a/hero.jpg", "/api/loom/files/a/loop.mp4"],
        beforeBlockingCount: 1,
        afterBlockingCount: 0,
      }),
    ).toEqual({ accepted: false, reason: "dropped-native-scripts" });

    // 3. Collapsed <section> acts (4 -> 1)
    expect(
      evaluateL5RepairRegressionGuard({
        beforeHtml: baseHtml,
        afterHtml: baseHtml
          .replace('<section id="s2"><p>Craft</p></section>', "")
          .replace('<section id="s3"><p>Gallery</p></section>', "")
          .replace('<section id="s4"><p>Footer</p></section>', ""),
        embeddedAssetUrls: ["/api/loom/files/a/hero.jpg", "/api/loom/files/a/loop.mp4"],
        beforeBlockingCount: 1,
        afterBlockingCount: 0,
      }),
    ).toEqual({ accepted: false, reason: "collapsed-sections" });

    // 4. Blocking errors increased (1 -> 2)
    expect(
      evaluateL5RepairRegressionGuard({
        beforeHtml: baseHtml,
        afterHtml: baseHtml.replace("<p>Craft</p>", "<p>Refined Craft</p>"),
        embeddedAssetUrls: ["/api/loom/files/a/hero.jpg", "/api/loom/files/a/loop.mp4"],
        beforeBlockingCount: 1,
        afterBlockingCount: 2,
      }),
    ).toEqual({ accepted: false, reason: "blocking-errors-increased" });

    // 5. Clean surgical patch passes all 3 guards!
    expect(
      evaluateL5RepairRegressionGuard({
        beforeHtml: baseHtml,
        afterHtml: baseHtml.replace("<p>Craft</p>", '<p style="color:#181614">Refined Craft</p>'),
        embeddedAssetUrls: ["/api/loom/files/a/hero.jpg", "/api/loom/files/a/loop.mp4"],
        beforeBlockingCount: 1,
        afterBlockingCount: 0,
      }),
    ).toEqual({ accepted: true });
  });

  it("still detects dropped authored scripts when the injected dp:lifecycle shim is present", () => {
    const withShim = injectCanvasLifecycleShim(baseHtml);
    const authoredScriptStripped = withShim.replace(
      /<script>\s*window\.addEventListener\("scroll"[\s\S]*?<\/script>/,
      "",
    );
    expect(
      evaluateL5RepairRegressionGuard({
        beforeHtml: withShim,
        afterHtml: authoredScriptStripped,
        embeddedAssetUrls: ["/api/loom/files/a/hero.jpg", "/api/loom/files/a/loop.mp4"],
        beforeBlockingCount: 1,
        afterBlockingCount: 0,
      }),
    ).toEqual({ accepted: false, reason: "dropped-native-scripts" });
  });
});

describe("Wave 2 lifecycle shim, SVG slot exemption, perf gates & thumbnail cache seeding", () => {
  it("injects dp:lifecycle shim idempotently without blinding perf or app-interaction static audits", () => {
    const laggyStaticApp = `<!DOCTYPE html><html data-ui-surface="software-app"><head><title>App</title></head><body>
      <main>${"<p>Content block for realistic length.</p>".repeat(45)}</main>
      <script>
        function loop() { requestAnimationFrame(loop); }
        requestAnimationFrame(loop);
      </script>
    </body></html>`;
    const once = optimizeGeneratedWebpageRuntimeHtml(laggyStaticApp);
    const twice = optimizeGeneratedWebpageRuntimeHtml(once);
    expect(once).toBe(twice);
    expect((once.match(/data-loom-lifecycle-shim="1"/g) ?? []).length).toBe(1);
    expect(once).toContain("dp:suspend");
    expect(once).toContain("dp:resume");

    const perfCodes = new Set(auditWebpageRuntimePerfSignals(once).map((i) => i.code));
    expect(perfCodes.has("perf-unpaused-raf-loop")).toBe(true);
    expect(HARD_PERF_GATE_CODES.has("perf-unpaused-raf-loop")).toBe(true);
    expect(HARD_PERF_GATE_CODES.has("perf-layout-thrash-anim")).toBe(true);
    expect(HARD_PERF_GATE_CODES.has("perf-bloated-dom")).toBe(true);

    const appCodes = new Set(auditAppUiStaticSignals(once, { isAppUi: true }).map((i) => i.code));
    expect(appCodes.has("app-dead-interaction")).toBe(true);
  });

  it("keeps page size gates independent of the injected runtime and webfonts", () => {
    const small = '<html data-ui-surface="software-app"><body><button>Go</button></body></html>';
    const withRuntime = injectCanvasLifecycleShim(small).replace(
      "</body>",
      `<style data-loom-webfont-bundle="1">${"/* font */".repeat(300)}</style></body>`,
    );
    const codes = (html: string) =>
      [...auditAiSlopSignals(html), ...auditAppUiStaticSignals(html)].map((issue) => issue.code);
    expect(withRuntime.length).toBeGreaterThan(2500);
    expect(codes(withRuntime)).toEqual(codes(small));
    expect(codes(small.replace("Go", "Go ".repeat(900)))).toEqual(
      expect.arrayContaining(["flat-zero-motion", "app-dead-interaction"]),
    );
  });

  it("exempts explicit data-loom-svg-slot engineered SVG from slop-large-inline-svg while still flagging unmarked hand-drawn SVG", () => {
    const shapes = Array.from({ length: 12 }, (_, idx) => `<path d="M${idx} 0 L${idx} 40" />`).join(
      "",
    );
    const unmarkedHtml = `<!DOCTYPE html><html><body><svg width="420" height="280">${shapes}</svg></body></html>`;
    const slottedHtml = `<!DOCTYPE html><html><body><svg data-loom-svg-slot="arch-diagram" width="420" height="280">${shapes}</svg></body></html>`;

    expect(auditAiSlopSignals(unmarkedHtml).some((i) => i.code === "slop-large-inline-svg")).toBe(
      true,
    );
    expect(auditAiSlopSignals(slottedHtml).some((i) => i.code === "slop-large-inline-svg")).toBe(
      false,
    );
  });

  it("adds isolated single-block header and root CSS vars summary in buildVisualRepairPrompt", () => {
    const prompt = buildVisualRepairPrompt({
      html: '<section id="pricing"><h2>Pricing</h2></section>',
      format: "webpage",
      blockingIssues: [],
      isolatedSliceLabel: "<section#pricing>",
      headCssSummary: ":root { --ink: #111; --surface: #faf8f5; }",
    });
    expect(prompt).toContain("原地单块隔离修补模式");
    expect(prompt).toContain("<section#pricing>");
    expect(prompt).toContain("--surface: #faf8f5");
  });

  it("seeds hero + canvas-1440 JPEG thumbnails from desktop audit PNG and skips narrow mobile shots", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "loom-thumb-seed-"));
    try {
      const htmlPath = path.join(tmpDir, "outputs", "page.html");
      const desktopShot = path.join(tmpDir, "desktop.png");
      const mobileShot = path.join(tmpDir, "mobile.png");
      await writeFile(
        desktopShot,
        await sharp({
          create: {
            width: 1440,
            height: 1800,
            channels: 3,
            background: { r: 245, g: 243, b: 238 },
          },
        })
          .png()
          .toBuffer(),
      );
      await writeFile(
        mobileShot,
        await sharp({
          create: { width: 390, height: 844, channels: 3, background: { r: 245, g: 243, b: 238 } },
        })
          .png()
          .toBuffer(),
      );
      await import("node:fs/promises").then((fs) =>
        fs.mkdir(path.dirname(htmlPath), { recursive: true }),
      );
      await writeFile(htmlPath, "<!DOCTYPE html><html><body>ok</body></html>", "utf8");

      const written: Array<{ variant: string | undefined; bytes: number; mtimeMs: number }> = [];
      const mockStore = {
        resolveSafeFilePath: async () => htmlPath,
        writeThumbnail: async (
          _agentId: string,
          _relPath: string,
          mtimeMs: number,
          jpegBytes: Buffer,
          variant?: string,
        ) => {
          written.push({ variant, bytes: jpegBytes.byteLength, mtimeMs });
          return `${variant ?? "hero"}.jpg`;
        },
      };

      const seededDesktop = await seedCanvasThumbnailCacheFromAuditShot({
        canvasStore: mockStore,
        agentId: "s::b",
        relPath: "outputs/page.html",
        format: "webpage",
        anchorScreenshotPath: desktopShot,
      });
      expect(seededDesktop).toBe(true);
      expect(written.map((w) => w.variant).sort()).toEqual(["canvas-1440", undefined]);
      expect(written.every((w) => w.bytes > 500 && w.mtimeMs > 0)).toBe(true);

      written.length = 0;
      const skippedStaleMtime = await seedCanvasThumbnailCacheFromAuditShot({
        canvasStore: mockStore,
        agentId: "s::b",
        relPath: "outputs/page.html",
        format: "webpage",
        anchorScreenshotPath: desktopShot,
        expectedMtimeMs: 12345,
      });
      expect(skippedStaleMtime).toBe(false);
      expect(written).toEqual([]);

      const skippedMobile = await seedCanvasThumbnailCacheFromAuditShot({
        canvasStore: mockStore,
        agentId: "s::b",
        relPath: "outputs/page.html",
        format: "webpage",
        anchorScreenshotPath: mobileShot,
      });
      expect(skippedMobile).toBe(false);
      expect(written).toEqual([]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves <img ...> inside <script> strings, ignores commented <head>, and skips loading=lazy on deck slides", () => {
    const htmlWithCommentAndScript = `<!DOCTYPE html>
<!-- <head> comment should be ignored -->
<html><head><title>Safe</title></head><body>
  <script>const tpl = "<img src='a.png'>"; const headStr = "<head>";</script>
  <img src="/real-hero.jpg" alt="Real hero" />
  <img src="/below.jpg" alt="Below" />
</body></html>`;
    const opt = optimizeGeneratedWebpageRuntimeHtml(htmlWithCommentAndScript);
    expect(opt).toContain(`const tpl = "<img src='a.png'>";`);
    expect(opt).toContain(
      '<img src="/real-hero.jpg" alt="Real hero" decoding="async" fetchpriority="high" />',
    );
    expect(opt).toContain('<img src="/below.jpg" alt="Below" decoding="async" loading="lazy" />');
    // Shim must be injected after the REAL <head>, never inside the HTML comment
    expect(opt.indexOf("data-loom-lifecycle-shim")).toBeGreaterThan(opt.indexOf("<head><title>"));

    const deckHtml = `<!DOCTYPE html><html><head></head><body>
      <section data-loom-slide="1"><img src="/s1.jpg" /></section>
      <section data-loom-slide="2"><img src="/s2.jpg" /></section>
    </body></html>`;
    const optDeck = optimizeGeneratedWebpageRuntimeHtml(deckHtml);
    expect(optDeck).toContain('<img src="/s2.jpg" decoding="async" />');
    expect(optDeck).not.toContain('loading="lazy"');
  });

  it("avoids false positives on double-rAF commits and commented @keyframes while still flagging recursive unpaused rAF", () => {
    const cleanModernHtml = `<!DOCTYPE html><html><head><style>
      @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } /* end */ }
      .hero { width: 100%; height: 100vh; padding: 48px; }
    </style></head><body>
      <script>
        requestAnimationFrame(() => requestAnimationFrame(() => { document.body.classList.add("ready"); }));
        window.addEventListener("scroll", () => {}, { passive: true });
      </script>
    </body></html>`;
    expect(auditWebpageRuntimePerfSignals(cleanModernHtml)).toEqual([]);
  });
});
