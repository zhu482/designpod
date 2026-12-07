#!/usr/bin/env tsx
/**
 * Loom Design System v4 Batch Pipeline — Stage 2:
 * Full-page WebP screenshot (`v4-<slug>-fullpage.webp`) + 16:9 cover WebP (`v4-<slug>-cover.webp`)
 * + 6-point scroll hydration & full DOM measurement (`WEB_EXTRACTION_DOM_SCRIPT`)
 * + Deterministic v4 DESIGN.md draft + `auditDesignSystemMarkdown` gate score.
 *
 * Non-destructive & 100% resumable: writes only to `batch-v4-stage2/`.
 *
 * Usage:
 *   npx tsx scripts/batch-v4-stage2-capture.ts --pilot
 *   npx tsx scripts/batch-v4-stage2-capture.ts --all --concurrency 4
 *   npx tsx scripts/batch-v4-stage2-capture.ts --ids ref-linear-3affd07f,ref-stripe-13ed6122
 */

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  auditDesignSystemMarkdown,
  parseDesignSystemMarkdown,
} from "../packages/loom-engine/src/design-system/compiler.js";
import {
  evidenceFromWebPayload,
  renderDesignSystemV4Markdown,
  WEB_EXTRACTION_DOM_SCRIPT,
  type WebEvalPayload,
} from "../packages/loom-engine/src/design-system/preprocessors.js";

const execFileAsync = promisify(execFile);
const require = createRequire("/Users/zhuzhiheng/Desktop/bd/e2e/package.json");
const { chromium } = require("@playwright/test");

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE1_MANIFEST = join(DS_ROOT, "batch-v4-stage1-manifest.json");
const STAGE2_DIR = join(DS_ROOT, "batch-v4-stage2");
const MEDIA_DIR = join(STAGE2_DIR, "media");
const CAPTURES_DIR = join(STAGE2_DIR, "captures");
const DRAFTS_DIR = join(STAGE2_DIR, "drafts-v4");
const STATE_PATH = join(STAGE2_DIR, "batch-v4-stage2-state.json");

mkdirSync(MEDIA_DIR, { recursive: true });
mkdirSync(CAPTURES_DIR, { recursive: true });
mkdirSync(DRAFTS_DIR, { recursive: true });

const PILOT_IDS = [
  "ref-linear-3affd07f",
  "ref-stripe-13ed6122",
  "ref-apple-c4475712",
  "ref-framer-26fc6fe7",
  "ref-nothing-ef592ebd",
  "ref-polestar-9a2e9add",
  "ref-daylight-defb0ad4",
  "ref-family-597514d4",
  "ref-craft-fe6a44db",
  "ref-cursor-18224e8d",
  "ref-vercel-15e8dcf5",
  "ref-clerk-b4b03cb2",
  "ref-koto-2877d3c7",
  "ref-pentagram-d1ace194",
  "ref-locomotive-006979f7",
  "ref-airbnb-2b556363",
  "ref-notion-9ebdf4f5",
  "ref-chronicle-7d81f47c",
  "ref-resend-886404bc",
  "ref-supabase-6a4c6f6c",
];

const CHALLENGE_RX = [
  /just a moment\.\.\./i,
  /verify you are human/i,
  /attention required! \| cloudflare/i,
  /vercel security checkpoint/i,
  /enable javascript and cookies to continue/i,
  /access denied.*reference #/i,
];

interface Stage1Item {
  id: string;
  file: string;
  name: string;
  domain: string | null;
  liveUrl: string | null;
  status: string;
}

interface Stage2Record {
  id: string;
  name: string;
  slug: string;
  liveUrl: string;
  status: "done" | "gated_skip" | "dead_browser" | "failed";
  error?: string;
  elapsedMs: number;
  scrollHeight?: number;
  capturedHeight?: number;
  truncatedAtMaxHeight?: boolean;
  coverFile?: string;
  coverBytes?: number;
  fullpageFile?: string;
  fullpageBytes?: number;
  polarity?: string;
  loadedFonts?: string[];
  v4DraftScore?: number;
  v4DraftPassed?: boolean;
  v4FailedGates?: string[];
  updatedAt: string;
}

function slugifyId(id: string): string {
  return id.replace(/^ref-/, "").replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
}

async function pngToWebp(pngPath: string, webpPath: string, quality: number, maxHeight = 16000): Promise<number> {
  const py = `
from PIL import Image
import sys
im = Image.open(sys.argv[1]).convert("RGB")
w, h = im.size
max_h = int(sys.argv[4])
if h > max_h:
    im = im.crop((0, 0, w, max_h))
im.save(sys.argv[2], "WEBP", quality=int(sys.argv[3]), method=4)
`;
  await execFileAsync("python3", ["-c", py, pngPath, webpPath, String(quality), String(maxHeight)]);
  try {
    unlinkSync(pngPath);
  } catch {}
  return statSync(webpPath).size;
}

const SCROLL_CADENCE_SCRIPT = `(() => {
  const h = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0);
  const loadedFonts = [...new Set(
    Array.from(document.fonts || [])
      .filter((f) => f.status === "loaded")
      .map((f) => f.family.replace(/^['"]|['"]$/g, "").trim())
      .filter(Boolean)
  )].slice(0, 12);
  const sections = Array.from(document.querySelectorAll("section, main > div, footer")).map((el) => {
    const r = el.getBoundingClientRect();
    const heading = el.querySelector("h1, h2, h3");
    return {
      tag: el.tagName.toLowerCase(),
      top: Math.round(r.top + window.scrollY),
      height: Math.round(r.height),
      bg: getComputedStyle(el).backgroundColor,
      heading: (heading?.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 80),
    };
  }).filter((s) => s.height >= 160).slice(0, 18);
  const imgStats = Array.from(document.querySelectorAll("img")).reduce((acc, img) => {
    acc.total++;
    if (img.complete && img.naturalWidth > 0) acc.loaded++;
    return acc;
  }, { total: 0, loaded: 0 });
  return {
    title: document.title || "",
    finalUrl: location.href,
    scrollHeight: h,
    bodyTextLen: (document.body?.innerText || "").trim().length,
    bodySample: (document.body?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 400),
    loadedFonts,
    sections,
    imgStats,
  };
})()`;

async function captureSite(browser: any, item: Stage1Item): Promise<Stage2Record> {
  const t0 = Date.now();
  const slug = slugifyId(item.id);
  const url = item.liveUrl || (item.domain ? `https://${item.domain}/` : "");
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "en-US",
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });

  const page = await context.newPage();
  try {
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    const httpStatus = resp?.status?.() ?? 0;

    // Let initial render & network settle calmly (without hanging forever on streaming analytics)
    await Promise.race([
      page.waitForLoadState("networkidle").catch(() => {}),
      page.waitForTimeout(4500),
    ]);
    await page.waitForTimeout(1200);

    // Check anti-bot / CAPTCHA gate honestly (NEVER bypass!)
    const gateCheck = await page.evaluate(() => ({
      title: document.title || "",
      body: (document.body?.innerText || "").slice(0, 800),
    }));
    const combinedGate = `${gateCheck.title}\n${gateCheck.body}`;
    if (CHALLENGE_RX.some((rx) => rx.test(combinedGate))) {
      return {
        id: item.id,
        name: item.name,
        slug,
        liveUrl: page.url() || url,
        status: "gated_skip",
        error: `anti_bot_gate:${gateCheck.title.slice(0, 60)}`,
        elapsedMs: Date.now() - t0,
        updatedAt: new Date().toISOString(),
      };
    }

    if (httpStatus >= 400 && gateCheck.body.trim().length < 300) {
      return {
        id: item.id,
        name: item.name,
        slug,
        liveUrl: page.url() || url,
        status: "dead_browser",
        error: `http_${httpStatus}`,
        elapsedMs: Date.now() - t0,
        updatedAt: new Date().toISOString(),
      };
    }

    // Politely dismiss standard cookie-consent / region dialogs in 2 passes
    // (handles double modals like cookie banner followed by "STAY ON UNITED KINGDOM").
    for (let pass = 0; pass < 2; pass++) {
      const clicked = await page
        .evaluate(() => {
          const directSelectors = [
            "#onetrust-accept-btn-handler",
            "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
            "[data-testid='cookie-accept-all']",
            "button[id*='accept' i][id*='cookie' i]",
            "button[class*='cookie' i][class*='accept' i]",
          ];
          for (const sel of directSelectors) {
            const el = document.querySelector(sel) as HTMLElement | null;
            if (el && el.offsetParent !== null) {
              el.click();
              return true;
            }
          }
          const rx =
            /^(accept all|accept cookies|agree and close|agree & close|allow all|accept|i agree|got it|accept all cookies|agree|stay on .+|continue to .+|continue on .+)$/i;
          const btns = Array.from(
            document.querySelectorAll("button, a[role='button'], [role='button']"),
          ) as HTMLElement[];
          for (const b of btns) {
            if (b.offsetParent === null) continue;
            const txt = (b.innerText || b.textContent || "").replace(/\s+/g, " ").trim();
            if (txt.length > 0 && txt.length <= 38 && rx.test(txt)) {
              const box = b.getBoundingClientRect();
              if (box.width >= 40 && box.width <= 420 && box.height >= 20 && box.height <= 76) {
                b.click();
                return true;
              }
            }
          }
          return false;
        })
        .catch(() => false);
      if (!clicked && pass === 0) break;
      await page.waitForTimeout(650);
    }

    // Progressive 6-stop scroll to hydrate lazy images, reveal animations & fonts
    const initialHeight = await page.evaluate(() =>
      Math.min(Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 900), 16000),
    );
    const stops = [0.18, 0.36, 0.55, 0.75, 0.92, 1.0];
    for (const frac of stops) {
      const y = Math.round(Math.max(0, initialHeight - 900) * frac);
      await page.evaluate((scrollY: number) => window.scrollTo({ top: scrollY, behavior: "instant" }), y);
      await page.waitForTimeout(420);
    }

    // Return smoothly to top for crisp cover + full-page capture
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.evaluate(() => document.fonts?.ready?.catch?.(() => {}));
    await page.waitForTimeout(700);

    // Measure full DOM payload (canonical Loom WEB_EXTRACTION_DOM_SCRIPT) + scroll cadence
    const [domPayload, cadence] = await Promise.all([
      page.evaluate(WEB_EXTRACTION_DOM_SCRIPT) as Promise<WebEvalPayload>,
      page.evaluate(SCROLL_CADENCE_SCRIPT) as Promise<any>,
    ]);

    const scrollHeight = Math.max(900, Number(cadence?.scrollHeight || 900));
    const maxFullHeight = 16000;
    const capturedHeight = Math.min(scrollHeight, maxFullHeight);

    // 1. Capture 16:9 above-the-fold cover (1440x810), guarding against blank/preloader initial frames
    const coverPng = join(MEDIA_DIR, `tmp-${slug}-cover.png`);
    const coverFile = `v4-${slug}-cover.webp`;
    const coverWebp = join(MEDIA_DIR, coverFile);
    await page.screenshot({
      path: coverPng,
      clip: { x: 0, y: 0, width: 1440, height: 810 },
      animations: "allow",
    });
    let coverBytes = await pngToWebp(coverPng, coverWebp, 84, 810);
    if (coverBytes < 6144) {
      await page.waitForTimeout(1800);
      await page.screenshot({
        path: coverPng,
        clip: { x: 0, y: 0, width: 1440, height: 810 },
        animations: "allow",
      });
      const retryBytes = await pngToWebp(coverPng, coverWebp, 84, 810);
      coverBytes = retryBytes;
      if (coverBytes < 6144 && scrollHeight > 1600) {
        const altY = Math.min(900, Math.round(scrollHeight * 0.12));
        await page.evaluate((sy: number) => window.scrollTo({ top: sy, behavior: "instant" }), altY);
        await page.waitForTimeout(450);
        const altPng = join(MEDIA_DIR, `tmp-${slug}-cover-alt.png`);
        const altWebp = join(MEDIA_DIR, `tmp-${slug}-cover-alt.webp`);
        await page.screenshot({
          path: altPng,
          clip: { x: 0, y: 0, width: 1440, height: 810 },
          animations: "allow",
        });
        const altBytes = await pngToWebp(altPng, altWebp, 84, 810);
        if (altBytes > coverBytes * 1.5) {
          renameSync(altWebp, coverWebp);
          coverBytes = altBytes;
        } else {
          try {
            unlinkSync(altWebp);
          } catch {}
        }
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await page.waitForTimeout(300);
      }
    }

    // 2. Capture complete full-page long screenshot (1440 x min(scrollHeight, 16000))
    const fullPng = join(MEDIA_DIR, `tmp-${slug}-fullpage.png`);
    const fullFile = `v4-${slug}-fullpage.webp`;
    const fullWebp = join(MEDIA_DIR, fullFile);
    await page.screenshot({
      path: fullPng,
      fullPage: true,
      clip: scrollHeight > maxFullHeight ? { x: 0, y: 0, width: 1440, height: maxFullHeight } : undefined,
      animations: "allow",
    });
    const fullpageBytes = await pngToWebp(fullPng, fullWebp, 80, maxFullHeight);

    // 3. Build deterministic v4 DESIGN.md draft + run official compiler gate
    const elapsedMs = Date.now() - t0;
    const evidence = evidenceFromWebPayload(
      { ...domPayload, url: cadence?.finalUrl || url },
      elapsedMs,
      { captureMode: "deep", screenshotPath: fullWebp },
    );
    const v4Md = renderDesignSystemV4Markdown(evidence, {
      name: item.name,
      liveUrl: cadence?.finalUrl || url,
    });
    const { audit } = auditDesignSystemMarkdown(v4Md);
    const failedGates = Object.entries(audit.gates || {})
      .filter(([k, ok]) => k !== "yamlError" && k !== "strayProseHexes" && ok === false)
      .map(([k]) => k);
    const v4Score = audit.totalScore ?? 0;
    const v4Passed = Boolean(audit.gates?.allPassed);

    writeFileSync(
      join(CAPTURES_DIR, `${item.id}.json`),
      JSON.stringify(
        {
          id: item.id,
          name: item.name,
          slug,
          liveUrl: cadence?.finalUrl || url,
          coverFile,
          fullpageFile: fullFile,
          coverBytes,
          fullpageBytes,
          cadence,
          domPayload,
          evidenceSummary: {
            polarity: evidence.polarity,
            canvasColor: evidence.canvasColor,
            surfaceColor: evidence.surfaceColor,
            primaryColor: evidence.primaryColor,
            displayFont: evidence.displayFont,
            bodyFont: evidence.bodyFont,
            monoFont: evidence.monoFont,
          },
          v4DraftScore: v4Score,
          v4DraftPassed: v4Passed,
          v4FailedGates: failedGates,
          capturedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    writeFileSync(join(DRAFTS_DIR, `${item.id}.design.md`), v4Md);

    return {
      id: item.id,
      name: item.name,
      slug,
      liveUrl: cadence?.finalUrl || url,
      status: "done",
      elapsedMs,
      scrollHeight,
      capturedHeight,
      truncatedAtMaxHeight: scrollHeight > maxFullHeight,
      coverFile,
      coverBytes,
      fullpageFile: fullFile,
      fullpageBytes,
      polarity: evidence.polarity,
      loadedFonts: cadence?.loadedFonts || [],
      v4DraftScore: v4Score,
      v4DraftPassed: v4Passed,
      v4FailedGates: failedGates,
      updatedAt: new Date().toISOString(),
    };
  } catch (err: any) {
    return {
      id: item.id,
      name: item.name,
      slug,
      liveUrl: url,
      status: "failed",
      error: String(err?.message || err).slice(0, 160),
      elapsedMs: Date.now() - t0,
      updatedAt: new Date().toISOString(),
    };
  } finally {
    await context.close().catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isPilot = args.includes("--pilot");
  const isAll = args.includes("--all");
  const force = args.includes("--force");
  const concIdx = args.indexOf("--concurrency");
  const concurrency = concIdx >= 0 ? Math.max(1, Number(args[concIdx + 1]) || 4) : 4;
  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || 0) : null;
  const idsIdx = args.indexOf("--ids");
  const customIds = idsIdx >= 0 ? (args[idsIdx + 1] || "").split(",").filter(Boolean) : null;

  const manifest = JSON.parse(readFileSync(STAGE1_MANIFEST, "utf8"));
  const allItems: Stage1Item[] = manifest.items || [];
  const itemById = new Map(allItems.map((x) => [x.id, x]));

  let queue: Stage1Item[] = [];
  if (customIds) {
    queue = customIds.map((id) => itemById.get(id)).filter((x): x is Stage1Item => !!x);
  } else if (isPilot) {
    queue = PILOT_IDS.map((id) => itemById.get(id)).filter((x): x is Stage1Item => !!x);
  } else if (isAll) {
    const pilotSet = new Set(PILOT_IDS);
    const pilots = PILOT_IDS.map((id) => itemById.get(id)).filter((x): x is Stage1Item => !!x);
    const rest = allItems.filter(
      (x) => !pilotSet.has(x.id) && (x.status === "alive" || x.status === "dead"),
    );
    queue = [...pilots, ...rest];
    if (limit) queue = queue.slice(0, limit);
  } else {
    queue = PILOT_IDS.map((id) => itemById.get(id)).filter((x): x is Stage1Item => !!x);
  }

  // Load resumable state
  const stateMap = new Map<string, Stage2Record>();
  if (existsSync(STATE_PATH)) {
    try {
      const prev = JSON.parse(readFileSync(STATE_PATH, "utf8"));
      for (const rec of prev.records || []) {
        if (rec?.id) stateMap.set(rec.id, rec);
      }
    } catch {}
  }

  const todo = force ? queue : queue.filter((item) => stateMap.get(item.id)?.status !== "done");
  console.log(
    `Stage 2 starting: mode=${isAll ? "all" : isPilot ? "pilot" : "custom"}, target=${queue.length}, todo=${todo.length}, concurrency=${concurrency}`,
  );

  function saveState() {
    const records = [...stateMap.values()];
    const doneRecs = records.filter((r) => r.status === "done");
    const avgFullKB =
      doneRecs.length > 0
        ? Math.round(doneRecs.reduce((a, r) => a + (r.fullpageBytes || 0), 0) / doneRecs.length / 1024)
        : 0;
    const avgCoverKB =
      doneRecs.length > 0
        ? Math.round(doneRecs.reduce((a, r) => a + (r.coverBytes || 0), 0) / doneRecs.length / 1024)
        : 0;
    const summary = {
      totalRecorded: records.length,
      done: doneRecs.length,
      gated_skip: records.filter((r) => r.status === "gated_skip").length,
      dead_browser: records.filter((r) => r.status === "dead_browser").length,
      failed: records.filter((r) => r.status === "failed").length,
      avgCoverKB,
      avgFullKB,
      v4PassedCount: doneRecs.filter((r) => r.v4DraftPassed).length,
      updatedAt: new Date().toISOString(),
    };
    const tmpPath = `${STATE_PATH}.tmp`;
    writeFileSync(tmpPath, JSON.stringify({ summary, records }, null, 2));
    renameSync(tmpPath, STATE_PATH);
    return summary;
  }

  const browser = await chromium.launch({ headless: true });
  let cursor = 0;
  let completed = 0;

  try {
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < todo.length) {
        const idx = cursor++;
        const item = todo[idx];
        const res = await captureSite(browser, item);
        stateMap.set(item.id, res);
        completed++;
        const kb = res.fullpageBytes ? `${Math.round(res.fullpageBytes / 1024)}KB` : "-";
        const covKb = res.coverBytes ? `${Math.round(res.coverBytes / 1024)}KB` : "-";
        console.log(
          `[${completed}/${todo.length}] ${item.name} -> ${res.status} | h=${res.scrollHeight || 0}px | cover=${covKb} full=${kb} | score=${res.v4DraftScore ?? "-"} (${res.v4DraftPassed ? "PASS" : res.error || res.v4FailedGates?.join(",")})`,
        );
        saveState();
      }
    });
    await Promise.all(workers);
  } finally {
    await browser.close();
  }

  const finalSummary = saveState();
  console.log("\n=== STAGE 2 COMPLETE ===");
  console.log(JSON.stringify(finalSummary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
