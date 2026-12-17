import type { AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import {
  auditWebpageRuntimePerfSignals,
  optimizeGeneratedWebpageRuntimeHtml,
} from "@designpod/studio-engine/web-design";
import { describe, expect, it } from "vitest";
import { evaluateL5RepairRegressionGuard } from "./artifact-visual-loop.js";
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
});
