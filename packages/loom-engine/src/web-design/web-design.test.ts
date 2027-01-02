import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  auditAiSlopSignals,
  auditReferenceFidelity,
  buildAppGeneratorInstructions,
  buildArtDirectedImagePrompt,
  buildArtDirectedVideoPrompt,
  buildCompactFontMenuPrompt,
  buildEmergencyGoldenSkeletonHtml,
  buildSlidesGeneratorInstructions,
  buildV4DesignSystemShortlist,
  buildWebpageGeneratorInstructions,
  classifyWebpageTrack,
  DESIGNPOD_FONT_CATALOG,
  DESIGNPOD_ICON_FAMILIES,
  DESIGNPOD_MOTION_RECIPES,
  detectMediaCapabilityTier,
  detectReferencedCatalogFonts,
  extractVideoPosterAndFrames,
  hydrateLoomIconsInHtml,
  injectResolvedVideoSlotsIntoHtml,
  injectWebFontsIntoHtml,
  pickFontPairing,
  pickMatchingV4DesignSystem,
  postProcessGeneratedWebpageHtml,
  resolveEffectiveMediaTier,
  resolveFfmpegBinary,
  resolveMotionRecipe,
  retrieveWebDesignReference,
  retrieveWebDesignReferenceAsync,
  searchFontCatalog,
} from "./index.js";

const execFileAsync = promisify(execFile);

describe("web-design asset foundation (fonts & 6-family icons)", () => {
  it("exposes curated Chinese/Latin/Mono fonts and 6 distinct icon families", () => {
    expect(DESIGNPOD_FONT_CATALOG.length).toBeGreaterThanOrEqual(8);
    expect(DESIGNPOD_ICON_FAMILIES.map((f) => f.id)).toEqual([
      "lucide",
      "phosphor",
      "tabler",
      "remix",
      "heroicons",
      "solar",
    ]);
    const editorialFonts = searchFontCatalog({ mood: "editorial-serif" });
    expect(editorialFonts.some((f) => f.language === "zh-CN")).toBe(true);
    expect(pickFontPairing({ designSystemText: "Instrument Serif architectural studio" }).id).toBe(
      "editorial-magazine",
    );
    // Regression: "sans-serif" in YAML fontFamily must NEVER falsely match the serif rule!
    expect(
      pickFontPairing({
        designSystemText:
          'typography:\n  display-xl:\n    fontFamily: "Inter, -apple-system, sans-serif"',
      }).id,
    ).toBe("tech-precision");
    // Space Grotesk keynotes get clean Noto Sans SC body (never slanted Smiley Sans)
    const keynotePairing = pickFontPairing({
      designSystemText: 'typography:\n  display-xl:\n    fontFamily: "Space Grotesk"',
    });
    expect(keynotePairing.id).toBe("tech-keynote");
    expect(keynotePairing.body.id).toBe("noto-sans-sc");
    // Quiet luxury Cormorant Garamond routes to quiet-luxury serif pairing
    expect(
      pickFontPairing({
        designSystemText: 'typography:\n  display-xl:\n    fontFamily: "Cormorant Garamond"',
      }).id,
    ).toBe("quiet-luxury");
  });

  it("injects online webfont stylesheets & typography craft CSS idempotently", () => {
    const raw =
      "<!doctype html><html><head><title>Demo</title></head><body><h1>Title</h1></body></html>";
    const res1 = injectWebFontsIntoHtml(raw, { fontFamilyHint: "Inter" });
    expect(res1.injectedLinks).toBeGreaterThanOrEqual(2);
    expect(res1.html).toContain('data-loom-webfont-bundle="true"');
    expect(res1.html).toContain("text-wrap: balance");
    expect(res1.html).toContain("tabular-nums");

    const res2 = injectWebFontsIntoHtml(res1.html, { fontFamilyHint: "Inter" });
    expect(res2.injectedLinks).toBe(0);
    expect(res2.html).toBe(res1.html);
  });

  it("preserves author-defined --loom-font-* tokens and auto-matches serif webfonts without clobbering cascade", () => {
    const raw = `<!doctype html><html><head><title>柯基简史</title><style>:root { --loom-font-display: "Fraunces", "Noto Serif SC", Georgia, serif; --loom-font-body: "Source Serif 4", "Noto Serif SC", Georgia, serif; } body { font-family: var(--loom-font-body); }</style></head><body><h1>威尔士柯基简史</h1></body></html>`;
    const res = injectWebFontsIntoHtml(raw);
    expect(res.pairingId).toBe("editorial-magazine");
    expect(res.injectedLinks).toBeGreaterThanOrEqual(2);
    // Bundle is inserted BEFORE the author's <style>
    expect(res.html.indexOf('data-loom-webfont-bundle="true"')).toBeLessThan(
      res.html.indexOf('--loom-font-display: "Fraunces"'),
    );
    // Author-defined --loom-font-display & --loom-font-body are NOT duplicated/clobbered inside the bundle
    const bundleMatch = res.html.match(
      /<style data-loom-webfont-bundle="true">([\s\S]*?)<\/style>/,
    );
    expect(bundleMatch?.[1]).not.toContain("--loom-font-display:");
    expect(bundleMatch?.[1]).not.toContain("--loom-font-body:");
    // Missing --loom-font-mono still receives a clean fallback
    expect(bundleMatch?.[1]).toContain("--loom-font-mono:");
    // Alias splicing guarantees loaded `@font-face` families actually render
    expect(res.html).toContain('"Fraunces", "Fraunces Variable"');
    expect(res.html).toContain('"Noto Serif SC", "Noto Serif CJK"');
    expect(res.html).toContain("@fontsource-variable/fraunces@5/index.min.css");
    expect(res.html).toContain("fontsapi.zeoseven.com/285/main/result.css");
  });

  it("auto-detects and injects any curated Chinese/Latin font on demand without prose false positives", () => {
    const raw = `<!doctype html><html><head><style>
      :root {
        --loom-font-display: "Syne", "KingHwaOldSong", serif;
        --loom-font-body: "LXGW Neo XiHei", sans-serif;
        --loom-font-mono: "Maple Mono CN", monospace;
      }
    </style></head><body><h1>Interface Synergy Sora</h1><p>朱雀仿宋仅出现在正文里不应误触发</p></body></html>`;
    const detected = detectReferencedCatalogFonts({ html: raw }).map((f) => f.id);
    expect(detected).toEqual(["syne", "kinghwa-oldsong", "lxgw-neo-xihei", "maple-mono"]);

    const res = injectWebFontsIntoHtml(raw);
    expect(res.html).toContain("@fontsource-variable/syne@5/index.min.css");
    expect(res.html).toContain("fontsapi.zeoseven.com/309/main/result.css");
    expect(res.html).toContain("cn-fontsource-lxgw-neo-xi-hei-regular/font.css");
    expect(res.html).toContain("fontsapi.zeoseven.com/442/main/result.css");
    // Prose-only mentions must never inject unused fonts
    expect(res.html).not.toContain("@fontsource-variable/sora");
    expect(res.html).not.toContain("zhuque-fangsong");
  });

  it("embeds the curated commercial-free font menu into webpage, app UI, and slides prompts", () => {
    const menu = buildCompactFontMenuPrompt("all");
    expect(menu).toContain("KingHwaOldSong");
    expect(menu).toContain("Zhuque Fangsong");
    expect(menu).toContain("Geist");
    expect(buildWebpageGeneratorInstructions("BASE")).toContain("DesignPod 内置免费商用字体库");
    expect(buildAppGeneratorInstructions("BASE")).toContain("DesignPod 内置免费商用字体库");
    expect(buildSlidesGeneratorInstructions()).toContain("DesignPod 内置免费商用字体库");
  });

  it("hydrates semantic data-loom-icon placeholders offline into crisp inline SVGs", async () => {
    const raw = `<!doctype html><html><head></head><body>
      <button><i data-loom-icon="lucide:cpu" data-size="18" data-stroke="1.5"></i> Compute</button>
      <span><span data-icon="phosphor:sparkle-duotone" class="ico"></span> AI</span>
    </body></html>`;
    const res = await hydrateLoomIconsInHtml(raw, { allowNetwork: false });
    expect(res.replacedCount).toBe(2);
    expect(res.familiesUsed).toEqual(["lucide", "ph"]);
    expect(res.html).not.toContain("data-loom-icon=");
    expect(res.html).toContain('data-loom-icon-resolved="lucide:cpu"');
    expect(res.html).toContain('data-loom-icon-resolved="ph:sparkle-duotone"');
    expect(res.html).toContain("<svg ");
  });

  it("post-processes complete HTML combining icon hydration and webfont injection", async () => {
    const raw = `<!doctype html><html><head><title>Test</title></head><body><i data-loom-icon="tabler:shield-check"></i></body></html>`;
    const out = await postProcessGeneratedWebpageHtml(raw, {
      allowOnlineIcons: false,
      designSystemText: "Linear dark developer console",
    });
    expect(out.icons.replacedCount).toBe(1);
    expect(out.injectedFontLinks).toBeGreaterThanOrEqual(2);
    expect(out.html).toContain('data-loom-icon-resolved="tabler:shield-check"');
    expect(out.html).toContain("--loom-font-display");
  });

  it("hydrates art-directed image slots with safe-zone & ground color harmonization", async () => {
    const raw = `<!doctype html><html><head></head><body><img data-loom-image-prompt="Warm minimalist ceramics studio" data-loom-aspect="16:9" data-loom-safe-zone="left-50" class="hero-img" /></body></html>`;
    const capturedPrompts: string[] = [];
    const out = await postProcessGeneratedWebpageHtml(raw, {
      allowOnlineIcons: false,
      allowOnlineFonts: false,
      designSystemText: 'light:\n  background: "#F7F5F0"',
      generateImage: async (req) => {
        capturedPrompts.push(req.prompt);
        return { url: "outputs/images/hero-01.png" };
      },
    });
    expect(out.images.hydratedCount).toBe(1);
    expect(out.html).toContain('src="outputs/images/hero-01.png"');
    expect(out.html).not.toContain("data-loom-image-prompt");
    expect(capturedPrompts[0]).toContain("left 50% clean, quiet");
    expect(capturedPrompts[0]).toContain("#F7F5F0");
    expect(capturedPrompts[0]).toContain("strictly NO text");
  });

  it("supports pure atmospheric light backdrop role for Z-axis layered UI stages", async () => {
    const raw = `<!doctype html><html><head></head><body><img data-loom-image-prompt="Diagonal volumetric crimson studio light beams" data-loom-aspect="16:9" data-loom-image-role="atmosphere" class="hero-bg" /></body></html>`;
    const capturedPrompts: string[] = [];
    const out = await postProcessGeneratedWebpageHtml(raw, {
      allowOnlineIcons: false,
      allowOnlineFonts: false,
      designSystemText: 'dark:\n  background: "#060709"',
      generateImage: async (req) => {
        capturedPrompts.push(req.prompt);
        return { url: "outputs/images/atmo-01.jpg" };
      },
    });
    expect(out.images.hydratedCount).toBe(1);
    expect(capturedPrompts[0]).toContain("atmospheric backdrop");
    expect(capturedPrompts[0]).toContain("#060709");
    expect(capturedPrompts[0]).toContain("strictly NO text");
  });

  it("strips hallucinated external stock image URLs (unsplash/placehold/picsum) during post-processing", async () => {
    const raw = `<!doctype html><html><head><style>.hero{background-image:url('https://images.unsplash.com/photo-123');}</style></head><body><img src="https://images.unsplash.com/photo-456" alt="fake" /><img src="/api/files/real.png" alt="real" /></body></html>`;
    const out = await postProcessGeneratedWebpageHtml(raw, {
      allowOnlineIcons: false,
      allowOnlineFonts: false,
    });
    expect(out.html).not.toContain("images.unsplash.com");
    expect(out.html).toContain('src="/api/files/real.png"');
    expect(out.html).toContain("background-image:none");
  });

  it("art-directs native transparent PNG cutout vs solid-ground opaque cutout, seamless-bleed, and illustrated-plate treatments", async () => {
    const captured: string[] = [];
    const raw = `<!doctype html><html><head></head><body>
      <img data-loom-image-prompt="Bronze Qin sword relic" data-loom-treatment="cutout" data-loom-bg-hex="#FAF8F4" data-loom-aspect="1:1" />
      <img data-loom-image-prompt="Misty dark mountain ridge" data-loom-treatment="seamless-bleed" data-loom-bg-hex="#191919" data-loom-aspect="16:9" />
      <img data-loom-image-prompt="Warring States geographic relief" data-loom-treatment="illustrated-plate" data-loom-bg-hex="#191919" data-loom-aspect="4:3" />
    </body></html>`;
    const out = await postProcessGeneratedWebpageHtml(raw, {
      allowOnlineIcons: false,
      allowOnlineFonts: false,
      generateImage: async (req) => {
        captured.push(req.prompt);
        return { url: `outputs/images/slot-${req.index}.png` };
      },
    });
    expect(out.images.hydratedCount).toBe(3);
    // Default (opaque model): must lock solid slide ground hex & NEVER ask for "Transparent background PNG"
    expect(captured[0]).toContain("#FAF8F4");
    expect(captured[0]).toContain("NO checkerboard pattern");
    expect(captured[0]).not.toContain("Transparent background PNG");
    expect(captured[1]).toContain("Seamless background-melted framing");
    expect(captured[1]).toContain("#191919");
    expect(captured[2]).toContain("Editorial lithograph");
    expect(captured[2]).toContain("zero embedded labels");

    // Native transparent model (e.g. gpt-image-2 / OpenAI): explicitly requests RGBA alpha=0 PNG
    const nativePrompt = buildArtDirectedImagePrompt({
      rawPrompt: "Titanium smart glasses",
      treatment: "layered-depth",
      cutout: true,
      nativeTransparent: true,
      bgHex: "#090D16",
    });
    expect(nativePrompt).toContain("Transparent background PNG (true RGBA alpha=0");
  });

  it("routes signature motion recipes across capability tiers and webpage/presentation surfaces", () => {
    expect(DESIGNPOD_MOTION_RECIPES.length).toBeGreaterThanOrEqual(5);
    expect(detectMediaCapabilityTier({ hasImage: false, hasVideo: false })).toBe("code-only");
    expect(detectMediaCapabilityTier({ hasImage: true, hasVideo: false })).toBe("image-only");
    expect(detectMediaCapabilityTier({ hasImage: true, hasVideo: true })).toBe("full-media");

    // Pure code-only webpage defaults to WebGL2 real-time shader (never dull static boxes)
    const codeOnlyWeb = resolveMotionRecipe({
      format: "webpage",
      prompt: "做一个现代 AI 工具官网",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(codeOnlyWeb.tier).toBe("code-only");
    expect(codeOnlyWeb.recipe.id).toBe("webgl-fluid-shader");
    expect(codeOnlyWeb.promptBlock).toContain("纯代码档");

    // Creative studio / tear prompt routes to cursor-paper-tear
    const tearWeb = resolveMotionRecipe({
      format: "webpage",
      prompt: "做一个独立设计实验室官网，带光标撕纸和弹簧卡片交互",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(tearWeb.recipe.id).toBe("cursor-paper-tear");

    // Hardware colorway showcase routes to 5-layer curtain parallax
    const hardwareWeb = resolveMotionRecipe({
      format: "webpage",
      prompt: "做一个旗舰级声学耳机多配色产品展台",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(hardwareWeb.recipe.id).toBe("layered-curtain-parallax");

    // Presentation surface receives 16:9 discrete-slide adaptation (Magic Move / shared canvas)
    const ppt = resolveMotionRecipe({
      format: "presentation",
      prompt: "做一个产品年度发布会演示文稿",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(ppt.surface).toBe("presentation");
    expect(ppt.promptBlock).toContain("16:9");

    // Industry gating: non-tech cafe/bookstore must NOT get dark WebGL shaders
    const cafeWeb = resolveMotionRecipe({
      format: "webpage",
      prompt: "做一个社区精品手冲咖啡馆与烘焙坊官网",
      designSystemText: 'light:\n  background: "#F5F2EB"\n  accent: "#C85A32"',
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(cafeWeb.recipe.id).not.toBe("webgl-fluid-shader");
    expect(cafeWeb.promptBlock).toContain("#F5F2EB");
    expect(cafeWeb.promptBlock).toContain("#C85A32");
  });

  it("detects AI-slop visual & copy anti-patterns deterministically and passes clean HTML", () => {
    const sloppyHtml = `<!doctype html><html><head><style>
      .hero { background: linear-gradient(135deg, #8b5cf6, #3b82f6); }
      h1 { background-clip: text; -webkit-text-fill-color: transparent; }
      .card { box-shadow: 0 0 28px rgba(139, 92, 246, 0.55); }
    </style></head><body>
      <span class="animate-pulse">01 / SPATIAL ENGINE</span>
      <span>02 / SYSTEM ACTIVE</span>
      <h1>🚀 Supercharge 10x faster for 10,000+ teams</h1>
    </body></html>`;
    const hits = auditAiSlopSignals(sloppyHtml).map((i) => i.code);
    expect(hits).toContain("slop-purple-blue-gradient");
    expect(hits).toContain("slop-gradient-text");
    expect(hits).toContain("slop-colored-neon-glow");
    expect(hits).toContain("slop-uppercase-eyebrow-spam");
    expect(hits).toContain("slop-fake-pulse-dot");
    expect(hits).toContain("slop-invented-metrics");
    expect(hits).toContain("slop-emoji-chrome");

    const cleanHtml = `<!doctype html><html><head><style>
      body { background: #F4F2ED; color: #141413; }
      h1 { font-weight: 400; color: #141413; }
      .panel { background: #FFFFFF; border: 1px solid rgba(20,20,19,0.08); }
    </style></head><body><h1>默衡桌案机械计时器</h1></body></html>`;
    expect(auditAiSlopSignals(cleanHtml)).toEqual([]);
  });

  it("audits reference fidelity deterministically (polarity, serif font, hairline craft, mobile shell)", () => {
    const invertedDarkOnLightRef = `<!doctype html><html><head><style>
      body { background-color: #0b0c10; color: #f5f5f5; font-family: Inter, sans-serif; }
      .c1 { box-shadow: 0 24px 48px rgba(0,0,0,0.4); }
      .c2 { box-shadow: 0 20px 36px rgba(0,0,0,0.35); }
      .c3 { box-shadow: 0 22px 40px rgba(0,0,0,0.35); }
      .c4 { box-shadow: 0 26px 44px rgba(0,0,0,0.35); }
    </style></head><body><h1>Studio</h1></body></html>`;
    const driftCodes = auditReferenceFidelity(invertedDarkOnLightRef, {
      referenceName: "Editorial Stone",
      tone: "light",
      fontStyle: "serif",
      surfaceCraft: "hairline-grid",
    }).map((i) => i.code);
    expect(driftCodes).toContain("ref-polarity-mismatch");
    expect(driftCodes).toContain("ref-font-family-mismatch");
    expect(driftCodes).toContain("ref-craft-violation");

    const faithfulEditorial = `<!doctype html><html><head><style>
      :root { --bg: #F6F4EF; }
      body { background: var(--bg); color: #151412; font-family: Inter, sans-serif; }
      h1 { font-family: "Instrument Serif", Georgia, serif; }
      .cell { border-top: 1px solid rgba(21,20,18,0.12); }
    </style></head><body><h1>Atelier</h1></body></html>`;
    expect(
      auditReferenceFidelity(faithfulEditorial, {
        referenceName: "Editorial Stone",
        tone: "light",
        fontStyle: "serif",
        surfaceCraft: "hairline-grid",
      }),
    ).toEqual([]);

    const mobileUnconstrained = `<!doctype html><html><body class="bg-white"><main class="max-w-7xl">Hi</main></body></html>`;
    expect(
      auditReferenceFidelity(mobileUnconstrained, {
        referenceName: "iOS Finance",
        tone: "light",
        surfaceScope: "mobile-screen",
      }).map((i) => i.code),
    ).toContain("ref-mobile-shell-missing");

    const mobileConstrained = `<!doctype html><html><body class="bg-white"><main class="mx-auto max-w-[390px]">Hi</main></body></html>`;
    expect(
      auditReferenceFidelity(mobileConstrained, {
        referenceName: "iOS Finance",
        tone: "light",
        surfaceScope: "mobile-screen",
      }),
    ).toEqual([]);
  });

  it("honors explicit preferredTier overrides (code-only / image-only / full-media) against probed capabilities", () => {
    const allReady = { hasImage: true, hasCutout: true, hasVideo: true };
    expect(resolveEffectiveMediaTier(allReady, "auto")).toBe("full-media");
    expect(resolveEffectiveMediaTier(allReady, "code-only")).toBe("code-only");
    expect(resolveEffectiveMediaTier(allReady, "image-only")).toBe("image-only");
    expect(resolveEffectiveMediaTier({ hasImage: true, hasVideo: false }, "full-media")).toBe(
      "image-only",
    );
    expect(resolveEffectiveMediaTier({ hasImage: false, hasVideo: false }, "image-only")).toBe(
      "code-only",
    );

    const forcedCode = resolveMotionRecipe({
      format: "webpage",
      prompt: "做一个旗舰产品发布会官网",
      capabilities: allReady,
      preferredTier: "code-only",
    });
    expect(forcedCode.tier).toBe("code-only");
    expect(forcedCode.promptBlock).toContain("纯代码档");
  });

  it("art-directs video prompts and splices video URLs, posters, scroll-scrub frames, and manifest cleanly", () => {
    const scrubPrompt = buildArtDirectedVideoPrompt({
      rawPrompt: "Macro dolly of brushed titanium mechanical watch tourbillon",
      role: "scroll-scrub",
      designSystemText: 'dark:\n  background: "#0B0B0C"\n  accent: "#C89B54"',
    });
    expect(scrubPrompt).toContain("scroll-scrubbed stage");
    expect(scrubPrompt).toContain("#0B0B0C");
    expect(scrubPrompt).toContain("NO purple/blue/cyan neon glow");

    const rawHtml = `<!doctype html><html><body>
      <video data-loom-video-slot="hero" autoplay muted loop playsinline></video>
      <div data-loom-video-slot="ambient" style="aspect-ratio:16/9;"></div>
      <script>
        const HERO_URL = "{{DESIGNPOD_VIDEO_URL:hero}}";
        const HERO_POSTER = "{{DESIGNPOD_VIDEO_POSTER:hero}}";
        const HERO_FRAMES = {{DESIGNPOD_VIDEO_FRAMES:hero}};
      </script>
    </body></html>`;

    const resolved = new Map([
      [
        "hero",
        {
          slot: "hero",
          url: "/api/loom/files/agent/a/outputs/videos/watch.mp4",
          posterUrl: "/api/loom/files/agent/a/outputs/videos/watch-frames/poster.jpg",
          frameUrls: [
            "/api/loom/files/agent/a/outputs/videos/watch-frames/f001.jpg",
            "/api/loom/files/agent/a/outputs/videos/watch-frames/f002.jpg",
          ],
          role: "scroll-scrub" as const,
          prompt: "Tourbillon macro",
        },
      ],
      [
        "ambient",
        {
          slot: "ambient",
          url: "/api/loom/files/agent/a/outputs/videos/pavilion.mp4",
          posterUrl: "/api/loom/files/agent/a/outputs/videos/pavilion-frames/poster.jpg",
          role: "ambient-loop" as const,
          prompt: "Sunlit concrete pavilion",
        },
      ],
    ]);

    const injected = injectResolvedVideoSlotsIntoHtml(rawHtml, resolved);
    expect(injected).toContain('src="/api/loom/files/agent/a/outputs/videos/watch.mp4"');
    expect(injected).toContain(
      'poster="/api/loom/files/agent/a/outputs/videos/watch-frames/poster.jpg"',
    );
    expect(injected).toContain('data-loom-video-hydrated="true"');
    expect(injected).toContain('src="/api/loom/files/agent/a/outputs/videos/pavilion.mp4"');
    expect(injected).toContain(
      'const HERO_URL = "/api/loom/files/agent/a/outputs/videos/watch.mp4"',
    );
    expect(injected).toContain('id="loom-video-manifest"');
    expect(injected).toContain("f002.jpg");

    // Idempotent second call updates manifest without duplicating it
    const reInjected = injectResolvedVideoSlotsIntoHtml(injected, resolved);
    expect(reInjected.match(/id="loom-video-manifest"/g)?.length).toBe(1);
  });

  it("extracts real poster JPEG and scroll-scrub frames via ffmpeg when installed", async () => {
    const ffmpeg = await resolveFfmpegBinary();
    if (!ffmpeg) return;

    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "loom-video-hydrator-"));
    try {
      const videoRel = "outputs/videos/sample-demo.mp4";
      const videoAbs = path.join(tmpRoot, videoRel);
      await mkdir(path.dirname(videoAbs), { recursive: true });
      await execFileAsync(ffmpeg, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x1c1c1e:s=320x180:d=1.2:r=12",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        videoAbs,
      ]);

      const ambientRes = await extractVideoPosterAndFrames({
        videoAbsPath: videoAbs,
        workspaceRootAbs: tmpRoot,
        videoRelPath: videoRel,
        role: "ambient-loop",
        ffmpegBin: ffmpeg,
      });
      expect(ambientRes.ffmpegAvailable).toBe(true);
      expect(ambientRes.posterRelPath).toBe("outputs/videos/sample-demo-frames/poster.jpg");
      expect(ambientRes.frameRelPaths).toEqual([]);
      await expect(access(path.join(tmpRoot, ambientRes.posterRelPath!))).resolves.toBeUndefined();

      const scrubRes = await extractVideoPosterAndFrames({
        videoAbsPath: videoAbs,
        workspaceRootAbs: tmpRoot,
        videoRelPath: videoRel,
        role: "scroll-scrub",
        maxFrames: 12,
        ffmpegBin: ffmpeg,
      });
      expect(scrubRes.ffmpegAvailable).toBe(true);
      expect(scrubRes.posterRelPath).toBe("outputs/videos/sample-demo-frames/poster.jpg");
      expect(scrubRes.frameRelPaths.length).toBeGreaterThanOrEqual(8);
      expect(scrubRes.frameRelPaths.length).toBeLessThanOrEqual(12);
      await expect(access(path.join(tmpRoot, scrubRes.frameRelPaths[0]!))).resolves.toBeUndefined();
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("splits C-side showcase vs B-side admin & dashboard tracks and routes recipes & fonts cleanly", () => {
    expect(classifyWebpageTrack("设计一个多仓订单履约与库存调度 B 端后台管理系统")).toBe(
      "b-side-admin",
    );
    expect(classifyWebpageTrack("做一个分布式 AI 推理集群实时监控仪表盘")).toBe("b-side-dashboard");
    expect(classifyWebpageTrack("为建筑事务所素筑营造设计品牌官网")).toBe("c-side-showcase");

    const adminRecipe = resolveMotionRecipe({
      format: "webpage",
      prompt: "仓脉 WMS 多仓订单履约与库存调度后台管理页面",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(adminRecipe.recipe.id).toBe("b2b-precision-admin");

    const dashRecipe = resolveMotionRecipe({
      format: "webpage",
      prompt: "星图观测 CloudPulse 分布式推理集群实时监控仪表盘",
      capabilities: { hasImage: false, hasVideo: false },
    });
    expect(dashRecipe.recipe.id).toBe("b2b-telemetry-dashboard");

    // B-side tracks must lock sans-serif + tabular mono (never editorial serif)
    expect(
      pickFontPairing({
        designSystemText:
          '```css\n:root {\n  --font-display: "Inter", sans-serif;\n  --font-body: "Inter", sans-serif;\n  --font-serif: "Georgia", serif;\n}\n```',
      }).id,
    ).toBe("tech-precision");
    expect(pickFontPairing({ track: "b-side-admin", fontFamily: "Instrument Serif" }).id).toBe(
      "swiss-finance",
    );
    expect(pickFontPairing({ track: "b-side-dashboard", fontFamily: "Noto Serif SC" }).id).toBe(
      "tech-precision",
    );
  });

  it("resolves L0/L1/L2/L3 reference chain cleanly and fast", () => {
    const l0 = retrieveWebDesignReference({
      prompt: "品牌官网",
      explicitDesignSystem: { name: "MyBrand", markdown: "# MyBrand" },
    });
    expect(l0.level).toBe("L0-explicit");

    const l2Admin = retrieveWebDesignReference({
      prompt: "仓脉 WMS 多仓订单履约与库存调度后台管理页面",
    });
    expect(l2Admin.track).toBe("b-side-admin");
    expect(l2Admin.level).toBe("L2-preset");
    expect(l2Admin.presetId).toBe("preset-b2b-precision-light");

    const l1OrL2C = retrieveWebDesignReference({
      prompt: "为独立建筑与室内空间事务所素筑营造设计品牌官网",
      dataDir: path.resolve(process.cwd(), "data"),
    });
    expect(l1OrL2C.track).toBe("c-side-showcase");
    expect(["L1-inspiration", "L2-preset"]).toContain(l1OrL2C.level);
    if (l1OrL2C.level === "L1-inspiration") {
      expect(l1OrL2C.inspirationRefs.length).toBeGreaterThanOrEqual(1);
    }

    const emergency = buildEmergencyGoldenSkeletonHtml({
      title: "仓脉 WMS",
      prompt: "多仓订单履约",
      track: "b-side-admin",
    });
    expect(emergency).toContain("<!DOCTYPE html>");
    expect(emergency).toContain("仓脉 WMS");
  });

  it("keeps light presets strictly light in motion-recipe palette extraction and builds compact token cards", () => {
    const lightAdmin = retrieveWebDesignReference({
      prompt: "仓脉 WMS 多仓订单履约与库存调度后台管理页面",
    });
    expect(lightAdmin.compactTokensBlock).toContain("#F7F8FA");
    expect((lightAdmin.compactTokensBlock ?? "").split("\n").length).toBeLessThanOrEqual(8);

    const routed = resolveMotionRecipe({
      format: "webpage",
      prompt: "仓脉 WMS 多仓订单履约与库存调度后台管理页面",
      designSystemText: lightAdmin.presetMarkdown,
    });
    expect(routed.promptBlock).toContain("#F7F8FA");
    expect(routed.promptBlock).not.toContain("#0E1014");
  });

  it("auto-matches official v4.0 design systems by domain, polarity & B-side track from local index", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "loom-v4-ds-retriever-"));
    try {
      const dsDir = path.join(tmpRoot, "loom-engine", "design-systems", "default");
      await mkdir(dsDir, { recursive: true });
      const summaries = [
        {
          id: "ref-nordic-architect",
          name: "Nordic Timber Atelier",
          description:
            "Light daylight architectural portfolio with crisp editorial serif typography.",
          descriptionEn: "Light daylight architectural portfolio.",
          source: "https://nordic.example",
          liveUrl: "https://nordic.example",
          schemaVersion: "4.0",
          modality: "web",
          density: "airy",
          confidence: 0.94,
          tags: ["建筑", "浅色风格"],
          facets: { domain: ["architecture", "spatial"], style: ["minimalist", "editorial"] },
          isPreset: true,
          currentVersionId: "v1",
          versionCount: 1,
          coverImageUrl: "/api/loom/design-systems/media/ref-nordic-cover.webp",
          previewSwatches: [],
          previewTheme: {
            isDark: false,
            background: "#F7F5F0",
            surface: "#FFFFFF",
            ink: "#141518",
            mutedInk: "#6C727B",
            primary: "#141518",
            onPrimary: "#FFFFFF",
            border: "#E7E8EC",
            dots: ["#141518"],
          },
          displayFont: "Instrument Serif",
          bodyFont: "Inter",
          materialArchetype: "warm-paper",
          auditScore: 100,
          auditPassed: true,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
        {
          id: "ref-obsidian-telemetry",
          name: "CloudPulse Telemetry Console",
          description: "Dark obsidian developer analytics and telemetry dashboard console.",
          descriptionEn: "Dark observability telemetry dashboard.",
          source: "https://pulse.example",
          liveUrl: "https://pulse.example",
          schemaVersion: "4.0",
          modality: "web",
          density: "compact",
          confidence: 0.95,
          tags: ["SaaS", "暗黑风格", "看板"],
          facets: { domain: ["saas", "analytics"], style: ["dark", "bento"] },
          isPreset: true,
          currentVersionId: "v1",
          versionCount: 1,
          coverImageUrl: "/api/loom/design-systems/media/ref-obsidian-cover.webp",
          previewSwatches: [],
          previewTheme: {
            isDark: true,
            background: "#0A0B0E",
            surface: "#12141A",
            ink: "#F5F5F7",
            mutedInk: "#9EA3B0",
            primary: "#38BDF8",
            onPrimary: "#0A0B0E",
            border: "#232632",
            dots: ["#38BDF8"],
          },
          displayFont: "Inter",
          bodyFont: "Inter",
          materialArchetype: "obsidian-beam",
          auditScore: 100,
          auditPassed: true,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
      ];
      await writeFile(
        path.join(dsDir, "index.json"),
        JSON.stringify({ schemaVersion: 2, seededPresets: [], summaries }),
        "utf8",
      );

      const archMatch = retrieveWebDesignReference({
        prompt: "为北欧浅色木作建筑事务所设计品牌官网",
        dataDir: tmpRoot,
      });
      expect(archMatch.matchedDesignSystem?.id).toBe("ref-nordic-architect");
      expect(archMatch.matchedDesignSystem?.coverImageUrl).toBe(
        "/api/loom/design-systems/media/ref-nordic-cover.webp",
      );
      expect(archMatch.promptBlock).toContain("ref-nordic-architect");

      const dashMatch = retrieveWebDesignReference({
        prompt: "做一个深色风格分布式推理集群实时监控仪表盘",
        dataDir: tmpRoot,
      });
      expect(dashMatch.track).toBe("b-side-dashboard");
      expect(dashMatch.matchedDesignSystem?.id).toBe("ref-obsidian-telemetry");

      // Unrelated nonsense prompt should NOT force a false positive match
      expect(
        pickMatchingV4DesignSystem(summaries as never, "今天天气不错", "c-side-showcase"),
      ).toBeUndefined();

      // Skipping alphabetically earlier empty/v0 directories + honoring spaceId + diverse shortlist
      const emptySpaceDir = path.join(tmpRoot, "loom-engine", "design-systems", "000-empty-legacy");
      await mkdir(emptySpaceDir, { recursive: true });
      await writeFile(
        path.join(emptySpaceDir, "index.json"),
        JSON.stringify({
          schemaVersion: 2,
          seededPresets: [],
          summaries: [{ ...summaries[0], id: "legacy-v2", schemaVersion: "2.0" }],
        }),
        "utf8",
      );
      const targetSpaceDir = path.join(tmpRoot, "loom-engine", "design-systems", "space-target");
      await mkdir(targetSpaceDir, { recursive: true });
      await writeFile(
        path.join(targetSpaceDir, "index.json"),
        JSON.stringify({ schemaVersion: 2, seededPresets: [], summaries }),
        "utf8",
      );
      const skippedEmpty = retrieveWebDesignReference({
        prompt: "为北欧浅色木作建筑事务所设计品牌官网",
        dataDir: tmpRoot,
        spaceId: "000-empty-legacy",
      });
      expect(skippedEmpty.matchedDesignSystem?.id).toBe("ref-nordic-architect");

      // Zero-keyword novel Chinese prompt still yields a diverse non-empty shortlist biased light-first
      const shortlist = buildV4DesignSystemShortlist({
        dataDir: tmpRoot,
        spaceId: "space-target",
        prompt: "生成一个讲工艺美术史与编年叙事的网页",
        track: "c-side-showcase",
        limit: 8,
      });
      expect(shortlist.length).toBe(2);
      expect(shortlist[0]?.id).toBe("ref-nordic-architect");

      // User custom Design System in active space outranks official presets under library_first,
      // is strictly isolated under library_only, excluded under inspiration_only, and skipped under off.
      const withCustom = [
        ...summaries,
        {
          id: "custom-nordic-studio",
          name: "我的北欧木作建筑自建规范",
          description: "北欧浅色木作建筑事务所品牌自建规范",
          isPreset: false,
          schemaVersion: "4.0",
          tags: ["architecture", "nordic", "建筑", "北欧", "木作"],
          auditPassed: true,
          previewTheme: {
            isDark: false,
            primary: "#2F3E34",
            background: "#F8F6F2",
            text: "#181816",
          },
        },
      ];
      await writeFile(
        path.join(targetSpaceDir, "index.json"),
        JSON.stringify({ schemaVersion: 2, seededPresets: [], summaries: withCustom }),
        "utf8",
      );

      const customFirst = retrieveWebDesignReference({
        prompt: "为北欧浅色木作建筑事务所设计品牌官网",
        dataDir: tmpRoot,
        spaceId: "space-target",
        referenceStrategy: "library_first",
      });
      expect(customFirst.matchedDesignSystem?.id).toBe("custom-nordic-studio");
      expect(customFirst.matchedDesignSystem?.isCustom).toBe(true);
      expect(customFirst.matchedDesignSystem?.origin).toBe("personal-library");

      const libOnlyList = buildV4DesignSystemShortlist({
        dataDir: tmpRoot,
        spaceId: "space-target",
        prompt: "为北欧浅色木作建筑事务所设计品牌官网",
        track: "c-side-showcase",
        referenceStrategy: "library_only",
      });
      expect(libOnlyList.map((s) => s.id)).toEqual(["custom-nordic-studio"]);

      const inspOnly = retrieveWebDesignReference({
        prompt: "为北欧浅色木作建筑事务所设计品牌官网",
        dataDir: tmpRoot,
        spaceId: "space-target",
        referenceStrategy: "inspiration_only",
      });
      expect(inspOnly.matchedDesignSystem?.id).toBe("ref-nordic-architect");

      const offRes = retrieveWebDesignReference({
        prompt: "为北欧浅色木作建筑事务所设计品牌官网",
        dataDir: tmpRoot,
        spaceId: "space-target",
        referenceStrategy: "off",
      });
      expect(offRes.matchedDesignSystem).toBeUndefined();
      expect(offRes.inspirationRefs).toEqual([]);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("flags oversized hand-drawn inline SVGs while exempting lucide icons, small marks, and labeled charts", () => {
    const complexSlopSvg = `
      <section>
        <svg viewBox="0 0 600 400" width="600" height="400">
          <rect x="0" y="0" width="600" height="400" />
          <path d="M10 10 L100 100" /><path d="M20 20 L120 120" /><path d="M30 30 L140 140" />
          <circle cx="100" cy="100" r="40" /><circle cx="200" cy="150" r="30" />
          <ellipse cx="300" cy="200" rx="50" ry="20" /><polygon points="0,0 50,50 100,0" />
          <line x1="0" y1="0" x2="200" y2="200" />
        </svg>
      </section>
    `;
    const slopIssues = auditAiSlopSignals(complexSlopSvg);
    expect(slopIssues.some((issue) => issue.code === "slop-large-inline-svg")).toBe(true);

    // Exempt: small <=48px icon, minimal <=6-primitive brand logo, hydrated lucide icon, and labeled data chart
    const cleanSvgs = `
      <header>
        <svg viewBox="0 0 24 24" width="24" height="24" data-loom-icon-hydrated="true">
          <path d="M1 1"/><path d="M2 2"/><path d="M3 3"/><path d="M4 4"/>
          <path d="M5 5"/><path d="M6 6"/><path d="M7 7"/><path d="M8 8"/>
        </svg>
        <svg viewBox="0 0 180 48" width="180" height="48">
          <rect x="0" y="0" width="20" height="20"/><circle cx="30" cy="10" r="8"/><path d="M40 0 L60 20"/>
        </svg>
        <svg class="revenue-chart" viewBox="0 0 500 240" width="500" height="240">
          <line x1="0" y1="200" x2="500" y2="200"/><rect x="10" y="100" width="30" height="100"/>
          <rect x="60" y="80" width="30" height="120"/><rect x="110" y="60" width="30" height="140"/>
          <rect x="160" y="90" width="30" height="110"/><rect x="210" y="40" width="30" height="160"/>
          <rect x="260" y="70" width="30" height="130"/><rect x="310" y="50" width="30" height="150"/>
          <text x="10" y="220">Q1 120</text><text x="60" y="220">Q2 180</text>
          <text x="110" y="220">Q3 240</text><text x="160" y="220">Q4 310</text>
        </svg>
      </header>
    `;
    const cleanIssues = auditAiSlopSignals(cleanSvgs);
    expect(cleanIssues.some((issue) => issue.code === "slop-large-inline-svg")).toBe(false);
  });

  it("injects per-section bgHex and style-reference alignment into art-directed image prompts", () => {
    const prompt = buildArtDirectedImagePrompt({
      rawPrompt: "Sculpted matte titanium speaker on obsidian plinth",
      safeZone: "left-50",
      bgHex: "#0B0D12",
      hasStyleReference: true,
      styleAnchor: "high-craft studio 3D art direction",
    });
    expect(prompt).toContain("#0B0D12");
    expect(prompt).toContain("Style reference alignment");
    expect(prompt).toContain("left 50% clean");
    expect(prompt).toContain("high-craft studio 3D art direction");
  });

  it("still injects missing webfont <link> stylesheets when <style data-loom-webfont-bundle> already exists without links", () => {
    const htmlWithCraftOnly = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <style data-loom-webfont-bundle="true">
    html { -webkit-font-smoothing: antialiased; }
  </style>
  <style>
    :root {
      --loom-font-display: 'Plus Jakarta Sans', 'Noto Sans SC', sans-serif;
      --loom-font-body: 'Inter', 'Noto Sans SC', sans-serif;
      --loom-font-mono: 'JetBrains Mono', monospace;
    }
  </style>
</head>
<body><h1>冰酿荔枝乌龙</h1></body>
</html>`;

    const res = injectWebFontsIntoHtml(htmlWithCraftOnly);
    expect(res.injectedLinks).toBeGreaterThanOrEqual(3);
    expect(res.html).toContain("@fontsource-variable/plus-jakarta-sans");
    expect(res.html).toContain("fontsapi.zeoseven.com/69/main/result.css");
    expect(res.html).toContain("@fontsource-variable/jetbrains-mono");
    // Must not duplicate the craft <style> block
    expect((res.html.match(/data-loom-webfont-bundle="true"/g) ?? []).length).toBe(1);
    // Calling a second time is now a clean no-op
    const second = injectWebFontsIntoHtml(res.html);
    expect(second.injectedLinks).toBe(0);
  });

  it("retrieveWebDesignReferenceAsync cleans filler from cloud query and strictly excludes b-end items for C-side showcase", async () => {
    const searchChannel = vi.fn(async (_channel, input) => {
      expect(input.q).toContain("精品手冲咖啡");
      expect(input.q).not.toContain("帮我做一个");
      expect(input.q).not.toContain("要有导航栏");
      return {
        items: [
          {
            id: "web:b-end-leak",
            title: "咖啡门店库存管理后台",
            description: "B-end ERP table",
            thumbnailUrl: "https://example.com/b-end.webp",
            scope: "full-site" as const,
            platform: "web" as const,
            webScope: "b-end" as const,
            carrier: "screenshot" as const,
            category: "SaaS",
            styles: ["极简"],
            tags: ["咖啡", "后台"],
            sourceId: "curated",
            sourceName: "Curated",
            fetchedAt: Date.now(),
          },
          {
            id: "web:c-end-coffee",
            title: "精品手冲咖啡品牌官网",
            description: "Specialty pour-over coffee brand showcase",
            thumbnailUrl: "https://example.com/coffee.webp",
            scope: "full-site" as const,
            platform: "web" as const,
            webScope: "full-site" as const,
            carrier: "screenshot" as const,
            category: "餐饮美食",
            styles: ["暖白社论"],
            tags: ["咖啡", "手冲"],
            sourceId: "awwwards",
            sourceName: "Awwwards",
            fetchedAt: Date.now(),
          },
        ],
        total: 2,
        facets: { categories: [], styles: [], tones: [] },
      };
    });

    // An installed matching full design system intentionally bypasses cloud search.
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "loom-cloud-only-"));
    const res = await retrieveWebDesignReferenceAsync({
      dataDir,
      title: "RoastLab",
      prompt: "帮我做一个高级感的精品手冲咖啡官网，要有导航栏和联系表单",
      cloudClient: {
        isConfigured: () => true,
        searchChannel: searchChannel as never,
      },
    }).finally(() => rm(dataDir, { recursive: true, force: true }));

    expect(searchChannel).toHaveBeenCalled();
    expect(res.level).toBe("L1-inspiration");
    expect(res.inspirationRefs.map((r) => r.id)).toEqual(["web:c-end-coffee"]);
  });

  it("prevents austere minimalist DESIGN.md specs from hijacking high-energy promo pages while forwarding industry/tone", async () => {
    const minimalSpec = {
      id: "ds-minimal-shop",
      name: "Swiss Minimal Retail",
      description:
        "Minimalist monochrome Swiss editorial ecommerce storefront with generous whitespace",
      tags: ["ecommerce", "shop", "minimal", "editorial", "whitespace"],
      previewTheme: { isDark: false, background: "#ffffff", accent: "#111111" },
      previewSwatches: [],
      depth: "full",
    } as never;
    const promoSpec = {
      id: "ds-vibrant-promo",
      name: "Festive Promo Campaign",
      description:
        "Bold vibrant colorful ecommerce promo campaign landing page with energetic deals",
      tags: ["ecommerce", "shop", "promo", "campaign", "vibrant", "bold"],
      previewTheme: { isDark: false, background: "#fff5f2", accent: "#ff2d55" },
      previewSwatches: [],
      depth: "full",
    } as never;

    const promoPick = pickMatchingV4DesignSystem(
      [minimalSpec, promoSpec],
      "做一个双11电商大促活动落地页，满减狂欢爆款热卖",
      "c-side-showcase",
    );
    expect(promoPick?.id).toBe("ds-vibrant-promo");

    const minimalPromoPick = pickMatchingV4DesignSystem(
      [minimalSpec, promoSpec],
      "做一个极简留白高级克制的双11护肤电商活动页",
      "c-side-showcase",
    );
    expect(minimalPromoPick?.id).toBe("ds-minimal-shop");

    const searchChannel = vi.fn(async () => ({
      items: [
        {
          id: "web:promo-landing",
          title: "Vibrant Holiday Campaign Storefront",
          description: "High-energy promo landing page",
          thumbnailUrl: "https://example.com/promo.webp",
          scope: "full-site" as const,
          platform: "web" as const,
          webScope: "full-site" as const,
          carrier: "screenshot" as const,
          category: "Hero 首屏",
          styles: ["撞色"],
          tags: ["promo", "ecommerce"],
          sourceId: "curated",
          sourceName: "Curated",
          fetchedAt: Date.now(),
        },
      ],
      total: 1,
      facets: { categories: [], styles: [], tones: [] },
    }));

    const res = await retrieveWebDesignReferenceAsync({
      title: "双11美妆大促",
      prompt: "做一个暗黑炫酷的双11电商大促活动页，满减狂欢",
      cloudClient: {
        isConfigured: () => true,
        searchChannel: searchChannel as never,
      },
    });
    expect(searchChannel).toHaveBeenCalled();
    const callArgs = searchChannel.mock.calls[0] as unknown[];
    expect(callArgs[0]).toBe("web");
    expect(callArgs[1]).toMatchObject({ platform: "web", tone: "dark", industry: "电商" });
    expect(res.inspirationRefs[0]?.id).toBe("web:promo-landing");
  });

  it("loads schemaVersion 7.0 official presets alongside 6.0 and 4.0 from local index.json", async () => {
    const { loadLocalV4DesignSystems } = await import("./inspiration-retriever.js");
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "loom-v7-idx-"));
    try {
      const idxDir = path.join(tmpRoot, "loom-engine", "design-systems", "default");
      await mkdir(idxDir, { recursive: true });
      await writeFile(
        path.join(idxDir, "index.json"),
        JSON.stringify({
          summaries: [
            {
              id: "preset-v7-voice",
              name: "Obsidian Voice Studio",
              description: "Dark voice dictation flagship",
              isPreset: true,
              schemaVersion: "7.0",
              depth: "full",
              granularity: "site",
              tags: ["voice", "ai"],
              previewSwatches: ["#0A0B0E"],
            },
          ],
        }),
        "utf8",
      );
      const loaded = loadLocalV4DesignSystems(tmpRoot, "default");
      expect(loaded.map((s) => s.id)).toEqual(["preset-v7-voice"]);
      expect(loaded[0]?.schemaVersion).toBe("7.0");
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("hydrates all declared image slots without arbitrary 6/8 caps and strips only dead unhydrated <video> shells", async () => {
    const { hydrateLoomImagesInHtml, stripEmptyUnhydratedVideoSlots } = await import("./index.js");
    const twelveImgs = Array.from(
      { length: 12 },
      (_, idx) => `<img data-loom-image-prompt="Editorial frame ${idx + 1}" />`,
    ).join("\n");
    const hydrated = await hydrateLoomImagesInHtml(twelveImgs, {
      generateImage: async (req) => ({ url: `/img-${req.index + 1}.png` }),
    });
    expect(hydrated.totalSlots).toBe(12);
    expect(hydrated.hydratedCount).toBe(12);
    expect(hydrated.html).toContain('src="/img-12.png"');

    const videoSample = [
      '<video data-loom-video-slot="dead-shell" autoplay muted loop></video>',
      '<video data-loom-video-slot="pending" data-loom-video-prompt="slow macro pan"></video>',
      '<video src="/real.mp4" autoplay muted loop></video>',
    ].join("\n");
    const planned = '<video data-loom-video-slot="hero"></video>';
    const cleaned = stripEmptyUnhydratedVideoSlots(videoSample + planned, new Set(["hero"]));
    expect(cleaned).toContain(planned);
    expect(cleaned).not.toContain("dead-shell");
    expect(cleaned).toContain("data-loom-video-prompt=");
    expect(cleaned).toContain('src="/real.mp4"');
  });
});
