#!/usr/bin/env node
/**
 * Real-Website Motion Telemetry & Section Clip Extractor.
 * Visits a live flagship URL in headless Chrome, probes real CSS/WAAPI/scroll/canvas/hover
 * motion telemetry across every viewport band, records crisp looping MP4 clips + 3-frame
 * keyframe strips for active bands, and writes `extraction-report.json`.
 *
 * Usage:
 *   pnpm exec tsx scripts/motion-library/site-motion-extractor.mjs <url> <outDir>
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const requireFromWeb = createRequire("/Users/zhuzhiheng/Desktop/ODB/apps/web/package.json");
const { chromium } = requireFromWeb("playwright");

const TARGET_URL = process.argv[2] || "https://railway.com/";
const OUT_DIR =
  process.argv[3] ||
  "/Users/zhuzhiheng/.gemini/antigravity/brain/99674072-5583-449e-b7ef-229a9a1fe162/scratch/site-extract/pilot";
const WIDTH = 1440;
const HEIGHT = 900;

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const framesRoot = path.join(OUT_DIR, "_frames");
  fs.mkdirSync(framesRoot, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });

  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  try {
    console.log(`[site-extractor] Opening ${TARGET_URL} ...`);
    await page.goto(TARGET_URL, { waitUntil: "networkidle", timeout: 30000 }).catch(async () => {
      await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 25000 });
    });
    await page.waitForTimeout(1400);

    // Dismiss any obvious cookie banner quietly without breaking layout
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll("button, a")];
      for (const b of btns) {
        const t = (b.textContent || "").trim().toLowerCase();
        if (t === "accept" || t === "accept all" || t === "got it" || t === "dismiss") {
          const r = b.getBoundingClientRect();
          if (r.top > window.innerHeight * 0.65 && r.height > 20 && r.height < 64) {
            b.click();
            break;
          }
        }
      }
    });
    await page.waitForTimeout(400);

    // 1. Collect global CSS keyframes, curves, motion libs, and section map
    const siteOverview = await page.evaluate(() => {
      const keyframes = [];
      const beziers = new Set();
      for (const sheet of [...document.styleSheets]) {
        try {
          for (const rule of [...sheet.cssRules]) {
            if (rule.type === CSSRule.KEYFRAMES_RULE) {
              const kf = rule;
              if (kf.name && !kf.name.startsWith("tw-")) keyframes.push(kf.name);
            } else if (rule.type === CSSRule.STYLE_RULE) {
              const st = rule.style;
              const ttf = st.transitionTimingFunction || st.animationTimingFunction || "";
              for (const m of ttf.matchAll(/cubic-bezier\([^)]+\)/g)) beziers.add(m[0]);
            }
          }
        } catch {
          // Cross-origin stylesheet — skip safely
        }
      }

      const scrollH = document.documentElement.scrollHeight;
      const win = window;
      const detectedLibs = [
        win.gsap ? "gsap" : null,
        win.ScrollTrigger ? "ScrollTrigger" : null,
        win.Lenis ? "lenis" : null,
        win.THREE ? "threejs" : null,
        document.querySelector("[data-framer-appear-id], [style*='transform']") ? "transform-driven" : null,
        document.querySelectorAll("canvas").length > 0 ? `canvas(${document.querySelectorAll("canvas").length})` : null,
      ].filter(Boolean);

      // Partition page into clean logical bands (from top-level <section> or 900px stride fallback)
      const rawSections = [...document.querySelectorAll("main > section, body > section, main > div > section, [data-section]")]
        .map((el) => {
          const r = el.getBoundingClientRect();
          const top = Math.round(r.top + window.scrollY);
          const h = Math.round(r.height);
          const heading = (el.querySelector("h1, h2, h3")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70);
          return { top, h, heading, tag: el.tagName.toLowerCase(), canvases: el.querySelectorAll("canvas").length, svgs: el.querySelectorAll("svg").length };
        })
        .filter((s) => s.h >= 240 && s.h <= 4500 && s.top < scrollH - 120);

      // Merge overlapping / nested sections and ensure coverage of full page
      rawSections.sort((a, b) => a.top - b.top);
      const bands = [];
      for (const s of rawSections) {
        const prev = bands[bands.length - 1];
        if (prev && s.top < prev.top + prev.height - 160) continue;
        bands.push({ index: bands.length + 1, top: s.top, height: s.h, heading: s.heading, canvases: s.canvases, svgs: s.svgs });
      }

      // If section detection missed too much of the page, fall back to clean 850px bands (capped at 10)
      if (bands.length < 3) {
        bands.length = 0;
        const maxBands = Math.min(10, Math.max(1, Math.ceil(scrollH / 880)));
        for (let i = 0; i < maxBands; i++) {
          const top = Math.min(scrollH - 900, i * 880);
          bands.push({ index: i + 1, top: Math.max(0, top), height: 900, heading: `Viewport Band ${i + 1}`, canvases: 0, svgs: 0 });
        }
      }

      return {
        title: document.title,
        finalUrl: location.href,
        scrollHeight: scrollH,
        detectedLibs,
        keyframes: [...new Set(keyframes)].slice(0, 40),
        beziers: [...beziers].slice(0, 25),
        bands: bands.slice(0, 10),
      };
    });

    console.log(
      `[site-extractor] Loaded "${siteOverview.title}" | height=${siteOverview.scrollHeight}px | bands=${siteOverview.bands.length} | libs=${siteOverview.detectedLibs.join(",")}`,
    );

    const bandReports = [];

    for (const band of siteOverview.bands) {
      const bandId = `band-${String(band.index).padStart(2, "0")}`;
      const bandFramesDir = path.join(framesRoot, bandId);
      fs.mkdirSync(bandFramesDir, { recursive: true });

      const startY = Math.max(0, band.top - 140);
      const endY = Math.min(
        Math.max(0, siteOverview.scrollHeight - HEIGHT),
        band.top + Math.max(0, band.height - HEIGHT) + 220,
      );
      const STEPS = 18;

      // Jump just above band first so scroll-triggered entrances fire cleanly as we scrub through
      await page.evaluate((y) => window.scrollTo(0, y), startY);
      await page.waitForTimeout(260);

      // Snapshot element transforms/opacity at start
      const snapStyles = async () =>
        page.evaluate(() => {
          const out = {};
          const els = [...document.querySelectorAll("*")];
          let idx = 0;
          for (const el of els) {
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.height < 24 || r.bottom < -100 || r.top > window.innerHeight + 100) continue;
            const cs = getComputedStyle(el);
            const hasMotionProp =
              cs.transform !== "none" ||
              cs.opacity !== "1" ||
              cs.clipPath !== "none" ||
              cs.filter !== "none" ||
              cs.position === "sticky" ||
              el.tagName === "CANVAS" ||
              el.tagName === "VIDEO";
            if (!hasMotionProp) continue;
            let key = el.dataset && el.dataset.__mprobe;
            if (!key) {
              key = `e${++idx}_${el.tagName.toLowerCase()}_${Math.round(r.left)}_${Math.round(r.top + window.scrollY)}`;
              if (el.dataset) el.dataset.__mprobe = key;
            }
            out[key] = {
              t: cs.transform,
              o: cs.opacity,
              c: cs.clipPath,
              f: cs.filter,
              p: cs.position,
              r: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
              tag: el.tagName.toLowerCase(),
              txt: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40),
            };
          }
          const activeAnims = document.getAnimations ? document.getAnimations().length : 0;
          const visibleCanvases = [...document.querySelectorAll("canvas")].filter((c) => {
            const r = c.getBoundingClientRect();
            return r.width > 60 && r.height > 60 && r.bottom > 0 && r.top < window.innerHeight;
          }).length;
          return { map: out, activeAnims, visibleCanvases };
        });

      const snapStart = await snapStyles();
      let snapMid = snapStart;
      let maxActiveAnims = snapStart.activeAnims;
      let maxVisibleCanvases = snapStart.visibleCanvases;

      // Scrub smoothly through the band & capture 18 frames (plus 4 settle/ambient frames)
      for (let i = 0; i < STEPS + 4; i++) {
        const frac = Math.min(1, i / Math.max(1, STEPS - 1));
        const targetY = Math.round(startY + (endY - startY) * frac);
        await page.evaluate((y) => window.scrollTo(0, y), targetY);
        await page.waitForTimeout(90);
        const frameFile = path.join(bandFramesDir, `f-${String(i).padStart(3, "0")}.jpg`);
        await page.screenshot({ path: frameFile, type: "jpeg", quality: 82 });
        if (i === Math.floor(STEPS / 2)) {
          snapMid = await snapStyles();
          maxActiveAnims = Math.max(maxActiveAnims, snapMid.activeAnims);
          maxVisibleCanvases = Math.max(maxVisibleCanvases, snapMid.visibleCanvases);
        }
      }
      const snapEnd = await snapStyles();
      maxActiveAnims = Math.max(maxActiveAnims, snapEnd.activeAnims);
      maxVisibleCanvases = Math.max(maxVisibleCanvases, snapEnd.visibleCanvases);

      // Compute real diffs across start -> mid -> end
      const diffs = [];
      let stickyCount = 0;
      const allKeys = new Set([...Object.keys(snapStart.map), ...Object.keys(snapMid.map), ...Object.keys(snapEnd.map)]);
      for (const k of allKeys) {
        const a = snapStart.map[k];
        const b = snapMid.map[k];
        const c = snapEnd.map[k];
        const sample = b || c || a;
        if (sample?.p === "sticky") stickyCount++;
        const transformChanged = (a?.t && c?.t && a.t !== c.t) || (a?.t && b?.t && a.t !== b.t);
        const opacityChanged = (a?.o && c?.o && a.o !== c.o) || (a?.o && b?.o && a.o !== b.o);
        const clipChanged = (a?.c && c?.c && a.c !== c.c) || (a?.c && b?.c && a.c !== b.c);
        const filterChanged = (a?.f && c?.f && a.f !== c.f) || (a?.f && b?.f && a.f !== b.f);
        if (transformChanged || opacityChanged || clipChanged || filterChanged) {
          diffs.push({
            tag: sample.tag,
            txt: sample.txt,
            sticky: sample.p === "sticky",
            transform: transformChanged ? [a?.t, b?.t, c?.t] : undefined,
            opacity: opacityChanged ? [a?.o, b?.o, c?.o] : undefined,
            clipPath: clipChanged ? [a?.c, b?.c, c?.c] : undefined,
            filter: filterChanged ? [a?.f, b?.f, c?.f] : undefined,
          });
        }
      }

      // Stitch frames into crisp 960px-wide looping MP4 + 3-frame horizontal strip JPG for instant visual review
      const mp4Path = path.join(OUT_DIR, `${bandId}.mp4`);
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-loglevel",
          "error",
          "-framerate",
          "8",
          "-i",
          path.join(bandFramesDir, "f-%03d.jpg"),
          "-vf",
          "scale=960:600:force_original_aspect_ratio=decrease,pad=960:600:(ow-iw)/2:(oh-ih)/2",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-crf",
          "23",
          "-movflags",
          "+faststart",
          mp4Path,
        ],
        { stdio: "inherit" },
      );

      // 3-frame triptych strip (start / mid / end) so vision models can see the motion arc at a glance
      const stripPath = path.join(OUT_DIR, `${bandId}-strip.jpg`);
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-loglevel",
          "error",
          "-i",
          path.join(bandFramesDir, "f-001.jpg"),
          "-i",
          path.join(bandFramesDir, `f-${String(Math.floor(STEPS / 2)).padStart(3, "0")}.jpg`),
          "-i",
          path.join(bandFramesDir, `f-${String(STEPS + 2).padStart(3, "0")}.jpg`),
          "-filter_complex",
          "[0:v]scale=480:300[a];[1:v]scale=480:300[b];[2:v]scale=480:300[c];[a][b][c]hstack=inputs=3",
          "-q:v",
          "4",
          stripPath,
        ],
        { stdio: "inherit" },
      );

      const motionScore =
        diffs.length * 2 + stickyCount * 6 + maxVisibleCanvases * 10 + Math.min(12, maxActiveAnims);

      bandReports.push({
        bandId,
        index: band.index,
        top: band.top,
        height: band.height,
        heading: band.heading,
        motionScore,
        changedElementsCount: diffs.length,
        stickyCount,
        visibleCanvases: maxVisibleCanvases,
        activeWaapiAnimations: maxActiveAnims,
        sampleDiffs: diffs.slice(0, 12),
        mp4: `${bandId}.mp4`,
        strip: `${bandId}-strip.jpg`,
      });
      console.log(
        `  [${bandId}] score=${motionScore} diffs=${diffs.length} sticky=${stickyCount} canvas=${maxVisibleCanvases} anims=${maxActiveAnims} | "${band.heading.slice(0, 45)}"`,
      );
    }

    const report = {
      extractedAt: new Date().toISOString(),
      targetUrl: TARGET_URL,
      ...siteOverview,
      bands: bandReports.sort((a, b) => b.motionScore - a.motionScore),
    };
    fs.writeFileSync(path.join(OUT_DIR, "extraction-report.json"), JSON.stringify(report, null, 2));
    fs.rmSync(framesRoot, { recursive: true, force: true });
    console.log(`[site-extractor] DONE -> ${path.join(OUT_DIR, "extraction-report.json")}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[site-extractor] FAILED:", err);
  process.exit(1);
});
