#!/usr/bin/env node
/**
 * DesignPod Dual-Layer (Code + Page) 60fps Website Motion Extraction Engine (v2).
 *
 * Extracts code-level physics (@keyframes, WAAPI timings, easing curves, spring configs,
 * CSS scroll-driven timelines, 3D matrices, visual-craft blueprints) AND page-layer 60Hz
 * trajectories + automated interactive control sweeps + smooth 30fps MP4 clips + 6-frame
 * storyboards, then classifies EVERY worthwhile motion into DesignPod's 7 official categories.
 *
 * Usage:
 *   pnpm exec tsx scripts/motion-library/extractor/extract-site.mjs <url> [outDir]
 *   pnpm exec tsx scripts/motion-library/extractor/extract-site.mjs --site-id web_0001 [outDir]
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  collectGlobalCssAndPageMap,
  dismissConsentOverlays,
  probeViewportCodeLayer,
  runSmooth60HzBandProbe,
  sweepInteractiveControls,
} from "./browser-probes.mjs";
import { attachCodeNetworkCollector } from "./code-analyzer.mjs";
import { classifySiteMotions } from "./motion-classifier.mjs";
import { BandScreencastRecorder } from "./video-recorder.mjs";

const requireFromWeb = createRequire("/Users/zhuzhiheng/Desktop/ODB/apps/web/package.json");
const { chromium } = requireFromWeb("playwright");

const REPO_ROOT = "/Users/zhuzhiheng/Desktop/ODB";
const SITES_CATALOG_DIR = path.join(REPO_ROOT, "data/loom-engine/loom-inspiration/web-training-v1/sites");
const WIDTH = 1440;
const HEIGHT = 900;

function parseArgs(argv) {
  let targetUrl = "";
  let siteId = "";
  let outDir = "";

  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--site-id" && argv[i + 1]) {
      siteId = argv[++i];
    } else if (!targetUrl) {
      targetUrl = argv[i];
    } else if (!outDir) {
      outDir = argv[i];
    }
  }

  if (siteId && !targetUrl) {
    const donePath = path.join(SITES_CATALOG_DIR, siteId, "done.json");
    if (!fs.existsSync(donePath)) {
      throw new Error(`Site ID "${siteId}" not found at ${donePath}`);
    }
    const meta = JSON.parse(fs.readFileSync(donePath, "utf8"));
    targetUrl = meta.url || `https://${meta.domain}`;
  }

  if (!targetUrl) {
    targetUrl = "https://railway.com/";
  }

  if (!outDir) {
    const hostSlug = new URL(targetUrl).hostname.replace(/^www\./, "").replace(/[^a-z0-9]+/gi, "-");
    outDir = `/Users/zhuzhiheng/.gemini/antigravity/brain/99674072-5583-449e-b7ef-229a9a1fe162/scratch/site-extract/${hostSlug}-v2`;
  }

  return { targetUrl, siteId: siteId || null, outDir };
}

function buildMarkdownReport({ targetUrl, siteOverview, codeStats, codeAnalysis, classification }) {
  const lines = [
    `# 双层动效拆解报告 · ${siteOverview.title || targetUrl}`,
    "",
    `- **目标网址**：${targetUrl}`,
    `- **页面尺寸**：${siteOverview.viewportWidth} × ${siteOverview.scrollHeight}px（共识别 ${siteOverview.bands.length} 个区块）`,
    `- **技术栈信号**：${[...new Set([...siteOverview.detectedLibs, ...codeAnalysis.libraries])].join(", ") || "pure-css / vanilla"}`,
    `- **代码层扫描**：${codeStats.cssFiles} 个 CSS（${Math.round(codeStats.cssBytes / 1024)}KB）+ ${codeStats.jsFiles} 个 JS（${Math.round(codeStats.jsBytes / 1024)}KB）| 捕获 \`@keyframes\` ${Object.keys(siteOverview.keyframes || {}).length} 组 | 曲线 ${codeAnalysis.cubicBeziers.length} 条 | 弹簧配置 ${codeAnalysis.springConfigs.length} 组`,
    `- **检出总计**：**${classification.extractableCount}** 个可提炼动效（其中 **${classification.flagshipCount}** 个招牌级 ` + "`extract-flagship`" + `）`,
    "",
    "## 七大官方分类覆盖矩阵",
    "",
    "| 分类 ID | 中文名 | 主归属数 | 招牌级 | 次级涉及 | 检出动效清单 |",
    "| :--- | :--- | :---: | :---: | :---: | :--- |",
  ];

  for (const row of classification.categoryMatrix) {
    lines.push(
      `| \`${row.category}\` | ${row.label} | ${row.primaryCount} | ${row.flagshipCount} | ${row.secondaryCount} | ${row.titles.join("；") || "—"} |`,
    );
  }

  lines.push("", "## 全量检出动效清单（按可提炼分排序）", "");
  for (const u of classification.units) {
    const badge =
      u.extract_verdict === "extract-flagship"
        ? "★ 招牌必提"
        : u.extract_verdict === "extract-solid"
          ? "● 建议提炼"
          : "○ 静态/略过";
    const kfNames = Object.keys(u.evidence?.codeLayer?.keyframes || {});
    const easings = (u.evidence?.codeLayer?.easings || []).slice(0, 3);
    lines.push(`### ${badge} · [${u.category}] ${u.title}（${u.extractability_score} 分）`);
    lines.push(`- **Unit ID**：\`${u.unitId}\` | **区块**：\`${u.bandId}\` | **能量层级**：\`${u.energy_role}\` | **驱动**：${u.drivers.join(", ")} | **建议引擎**：\`${u.recommended_engine}\``);
    lines.push(`- **提炼价值**：${u.whyWorthExtracting}`);
    if (kfNames.length > 0) lines.push(`- **代码层 @keyframes**：\`${kfNames.slice(0, 8).join("`, `")}\``);
    if (easings.length > 0) lines.push(`- **实测曲线**：\`${easings.join("` · `")}\``);
    const sweep = u.evidence?.pageLayer?.interactiveSweep || [];
    if (sweep.length > 0) {
      lines.push(`- **实测交互触发**：${sweep.map((s) => `${s.label}(${s.stateChanged ? "有变化" : "无"})`).join(" / ")}`);
    }
    if (u.clipMp4) lines.push(`- **素材**：\`${u.clipMp4}\` / \`${u.storyboardImg}\``);
    lines.push("");
  }

  return lines.join("\n");
}

async function main() {
  const { targetUrl, siteId, outDir } = parseArgs(process.argv);
  const clipsDir = path.join(outDir, "clips");
  const storyboardsDir = path.join(outDir, "storyboards");
  const screencastTmpRoot = path.join(outDir, "_screencast_tmp");

  fs.mkdirSync(clipsDir, { recursive: true });
  fs.mkdirSync(storyboardsDir, { recursive: true });
  fs.mkdirSync(screencastTmpRoot, { recursive: true });

  const targetOrigin = new URL(targetUrl).origin;
  console.log(`[extractor-v2] Launching Chrome for ${targetUrl} ...`);

  const browser = await chromium.launch({
    headless: true,
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });

  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const codeCollector = attachCodeNetworkCollector(page, targetOrigin);

  const bandAnalyses = [];
  let siteOverview = null;
  let codeAnalysis = null;
  let codeStats = null;

  try {
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 35000 }).catch(async () => {
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
    });
    await page.waitForTimeout(1600);

    // Cleanly remove cookie/consent popups (CN + EN) before recording any band
    await dismissConsentOverlays(page);
    await page.waitForTimeout(500);
    await dismissConsentOverlays(page);

    // Scroll once quickly to bottom and back to trigger lazy chunks / CSS modules, then return to top
    const quickH = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y <= quickH; y += 1200) {
      await page.evaluate((pos) => window.scrollTo(0, pos), y);
      await page.waitForTimeout(140);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
    await dismissConsentOverlays(page);

    siteOverview = await collectGlobalCssAndPageMap(page);
    codeStats = codeCollector.getStats();
    codeAnalysis = codeCollector.analyze();

    console.log(
      `[extractor-v2] "${siteOverview.title}" | height=${siteOverview.scrollHeight}px | bands=${siteOverview.bands.length} | keyframes=${Object.keys(siteOverview.keyframes).length} | springs=${codeAnalysis.springConfigs.length} | css=${codeStats.cssFiles} js=${codeStats.jsFiles}`,
    );

    for (const band of siteOverview.bands) {
      const bandId = `band-${String(band.index).padStart(2, "0")}`;
      const startY = Math.max(0, band.index === 1 ? 0 : band.top - 90);
      const endY = Math.min(
        Math.max(0, siteOverview.scrollHeight - HEIGHT),
        band.index === 1 ? Math.min(260, Math.max(0, band.height - HEIGHT + 140)) : band.top + Math.max(0, band.height - HEIGHT) + 120,
      );

      // Jump cleanly to startY before opening this band's real-time CDP screencast
      await page.evaluate((y) => window.scrollTo(0, y), startY);
      await page.waitForTimeout(350);
      await dismissConsentOverlays(page);
      await page.waitForTimeout(120);

      const recorder = new BandScreencastRecorder(cdp, path.join(screencastTmpRoot, bandId));
      await recorder.start();

      // 1. Smooth 60fps scroll + extended ambient dwell (catches full multi-act loops like 3.6s Theatre.js & 13-step Framer demos)
      const fullLoop = process.argv.includes("--full-loop");
      const motionProbe = await runSmooth60HzBandProbe(page, {
        startY,
        endY,
        scrollDurationMs: band.index === 1 ? 1400 : 1900,
        dwellMs: fullLoop ? 9500 : 3800,
      });

      // 2. Code-layer live viewport inspection (WAAPI, CSS anims, transitions, 3D, canvases, interactive controls, visual craft)
      const codeProbe = await probeViewportCodeLayer(page);

      // 3. Automated interactive control sweep (tabs / segmented pills / Run triggers) — filmed in real time!
      const interactiveSweep =
        (codeProbe.interactiveControls || []).length > 0
          ? await sweepInteractiveControls(page, codeProbe.interactiveControls, 5)
          : [];

      // Wait briefly so final state settles cleanly on video
      await page.waitForTimeout(350);

      const mp4Rel = `clips/${bandId}.mp4`;
      const storyboardRel = `storyboards/${bandId}.jpg`;
      const clipStats = await recorder.stopAndExport({
        mp4OutPath: path.join(outDir, mp4Rel),
        storyboardOutPath: path.join(outDir, storyboardRel),
        page,
      });

      bandAnalyses.push({
        bandId,
        index: band.index,
        top: band.top,
        height: band.height,
        heading: band.heading,
        subtext: band.subtext,
        clipStats,
        mp4: mp4Rel,
        storyboard: storyboardRel,
        motionProbe,
        codeProbe,
        interactiveSweep,
      });

      console.log(
        `  [${bandId}] frames=${clipStats.capturedFrames} (${clipStats.durationSec}s) fps=${motionProbe.measuredFps} traj=${motionProbe.activeTrajectoryCount} waapi=${codeProbe.waapiAnimations.length} cssAnim=${codeProbe.cssAnimatedNodes.length} canvas=${motionProbe.animatedCanvasCount}/${motionProbe.totalVisibleCanvases} clicks=${interactiveSweep.filter((s) => s.stateChanged).length}/${interactiveSweep.length} | "${band.heading.slice(0, 40)}"`,
      );
    }
  } finally {
    await context.close();
    await browser.close();
    fs.rmSync(screencastTmpRoot, { recursive: true, force: true });
  }

  // Classify every detected motion into DesignPod's 7 official categories
  const classification = classifySiteMotions({
    siteOverview,
    codeAnalysis,
    bandAnalyses,
  });

  const catalog = {
    schemaVersion: "2.0",
    extractedAt: new Date().toISOString(),
    targetUrl,
    siteId,
    siteOverview: {
      title: siteOverview.title,
      finalUrl: siteOverview.finalUrl,
      scrollHeight: siteOverview.scrollHeight,
      viewportWidth: siteOverview.viewportWidth,
      viewportHeight: siteOverview.viewportHeight,
      detectedLibs: siteOverview.detectedLibs,
      customEasings: siteOverview.customEasings,
      cssVarTimings: siteOverview.cssVarTimings,
      cssProperties: siteOverview.cssProperties,
      scrollTimelineRules: siteOverview.scrollTimelineRules,
      transform3dRules: siteOverview.transform3dRules,
      globalRails: siteOverview.globalRails,
      keyframeCount: Object.keys(siteOverview.keyframes || {}).length,
      keyframes: siteOverview.keyframes,
    },
    codeStats,
    codeAnalysis,
    classification,
    bandAnalyses,
    bandSummaries: bandAnalyses.map((b) => ({
      bandId: b.bandId,
      index: b.index,
      top: b.top,
      height: b.height,
      heading: b.heading,
      mp4: b.mp4,
      storyboard: b.storyboard,
      measuredFps: b.motionProbe.measuredFps,
      activeTrajectoryCount: b.motionProbe.activeTrajectoryCount,
      animatedCanvasCount: b.motionProbe.animatedCanvasCount,
      waapiCount: b.codeProbe.waapiAnimations.length,
      interactiveClicks: b.interactiveSweep.length,
    })),
  };

  const catalogPath = path.join(outDir, "motion-catalog.json");
  const reportPath = path.join(outDir, "REPORT.md");
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2));
  fs.writeFileSync(
    reportPath,
    buildMarkdownReport({ targetUrl, siteOverview, codeStats, codeAnalysis, classification }),
  );

  console.log(`\n[extractor-v2] DONE -> ${catalogPath}`);
  console.log(`[extractor-v2] REPORT -> ${reportPath}`);
  console.log("[extractor-v2] 7-Category Coverage:");
  for (const row of classification.categoryMatrix) {
    console.log(
      `  - ${row.category.padEnd(16)} (${row.label}): primary=${row.primaryCount}, flagship=${row.flagshipCount}, secondary=${row.secondaryCount}`,
    );
  }
}

main().catch((err) => {
  console.error("[extractor-v2] FAILED:", err);
  process.exit(1);
});
