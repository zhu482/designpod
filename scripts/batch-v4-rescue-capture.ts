#!/usr/bin/env tsx
/**
 * Loom Design System v4 — Targeted Scroll-and-Stitch Rescue Capture.
 *
 * Targets ONLY flagged sites (`needsRescueIds` from quality-audit-pre.json, or `--ids`).
 * Uses `reducedMotion: "reduce"`, non-destructive opacity reveal CSS, sticky chrome hiding
 * after fold 0, step-by-step 900px viewport capture + Pillow vertical stitcher (collapsing
 * pure-solid parallax/pin voids), and strict before-vs-after improvement gating so no good
 * capture ever regresses.
 *
 * Usage:
 *   npx tsx scripts/batch-v4-rescue-capture.ts --concurrency 5
 *   npx tsx scripts/batch-v4-rescue-capture.ts --ids ref-daylight-defb0ad4 --aggressive-modal --force
 */

import { execFileSync } from "node:child_process";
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

const require = createRequire("/Users/zhuzhiheng/Desktop/bd/e2e/package.json");
const { chromium } = require("@playwright/test");

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE2_DIR = join(DS_ROOT, "batch-v4-stage2");
const MEDIA_DIR = join(STAGE2_DIR, "media");
const STAGE2_STATE_PATH = join(STAGE2_DIR, "batch-v4-stage2-state.json");
const RESCUE_STATE_PATH = join(STAGE2_DIR, "rescue-state.json");
const AUDIT_PRE_PATH = join(DS_ROOT, "batch-v4-stage3", "quality-audit-pre.json");

mkdirSync(MEDIA_DIR, { recursive: true });

const CHALLENGE_RX = [
  /just a moment\.\.\./i,
  /verify you are human/i,
  /attention required! \| cloudflare/i,
  /vercel security checkpoint/i,
  /enable javascript and cookies to continue/i,
  /access denied.*reference #/i,
];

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

interface AuditSite {
  id: string;
  name: string;
  slug: string;
  liveUrl: string;
  coverFile: string;
  coverBytes: number;
  coverDomRatio: number;
  coverStd: number;
  coverBad: boolean;
  fullpageFile: string;
  fullpageBytes: number;
  fullOrigHeight: number;
  nBands: number;
  blankBands: number;
  maxConsecBlank: number;
  blankRatio: number;
  fullBad: boolean;
  needsRescue: boolean;
}

interface RescueRecord {
  id: string;
  name: string;
  slug: string;
  liveUrl: string;
  status: "done" | "gated_skip" | "failed";
  error?: string;
  aggressiveModal: boolean;
  coverReplaced: boolean;
  fullpageReplaced: boolean;
  beforeCoverBad: boolean;
  afterCoverBad?: boolean;
  beforeCoverStd: number;
  afterCoverStd?: number;
  beforeCoverDomRatio: number;
  afterCoverDomRatio?: number;
  beforeFullBad: boolean;
  afterFullBad?: boolean;
  beforeBlankRatio: number;
  afterBlankRatio?: number;
  beforeMaxConsec: number;
  afterMaxConsec?: number;
  afterFullHeight?: number;
  droppedBlankFolds?: number;
  elapsedMs: number;
  updatedAt: string;
}

const PY_SCORE_COVER_AND_CONVERT = `
import json, os, sys
from PIL import Image, ImageStat

png_path, webp_path, quality = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(png_path).convert("RGB")
w, h = im.size
if h > 810:
    im = im.crop((0, 0, w, 810))
im.save(webp_path, "WEBP", quality=quality, method=4)
try:
    os.unlink(png_path)
except OSError:
    pass

small = im.resize((360, max(1, round(im.size[1] * (360 / max(1, im.size[0]))))), Image.Resampling.BILINEAR)
total = small.size[0] * small.size[1]
cols = small.point(lambda v: v >> 4).getcolors(maxcolors=4096)
dom = round(max(c[0] for c in cols) / max(1, total), 4) if cols else 1.0
std = round(float(ImageStat.Stat(small.convert("L")).stddev[0]), 2)
kb_bytes = os.path.getsize(webp_path)
bad = bool(dom >= 0.94 or std < 8.0 or kb_bytes < 8192)
print(json.dumps({"domRatio": dom, "std": std, "bytes": kb_bytes, "bad": bad}))
`;

const PY_STITCH_AND_SCORE = `
import json, os, sys
from PIL import Image, ImageChops, ImageStat

payload = json.loads(sys.stdin.read())
folds = payload["folds"]
out_webp = payload["outWebp"]
max_height = int(payload.get("maxHeight", 16000))

def analyze(rgb_img):
    w, h = rgb_img.size
    total = w * h
    if total == 0:
        return 1.0, 0.0
    cols = rgb_img.point(lambda v: v >> 4).getcolors(maxcolors=4096)
    dom = round(max(c[0] for c in cols) / total, 4) if cols else 1.0
    std = round(float(ImageStat.Stat(rgb_img.convert("L")).stddev[0]), 2)
    return dom, std

kept = []
prev_thumb = None
dropped_blank = 0
dropped_dup = 0

for idx, item in enumerate(folds):
    p = item["path"]
    crop_top = int(item.get("cropTop", 0))
    if not os.path.exists(p):
        continue
    im = Image.open(p).convert("RGB")
    if crop_top > 0 and crop_top < im.size[1]:
        im = im.crop((0, crop_top, im.size[0], im.size[1]))

    small = im.resize((360, max(1, round(im.size[1] * (360 / max(1, im.size[0]))))), Image.Resampling.BILINEAR)
    dom, std = analyze(small)

    # For k >= 1, drop pure-solid dead parallax / sticky void folds
    if idx >= 1 and dom >= 0.965 and std < 6.5:
        dropped_blank += 1
        continue

    thumb = small.convert("L").resize((180, max(1, round(small.size[1] * 0.5))), Image.Resampling.BILINEAR)
    if prev_thumb is not None and thumb.size == prev_thumb.size:
        diff = ImageChops.difference(thumb, prev_thumb)
        mean_diff = float(ImageStat.Stat(diff).mean[0])
        if mean_diff < 1.8:
            dropped_dup += 1
            continue

    prev_thumb = thumb
    kept.append(im)

# Cleanup all fold PNGs immediately after loading
for item in folds:
    try:
        os.unlink(item["path"])
    except OSError:
        pass

if not kept:
    print(json.dumps({"ok": False, "reason": "no_kept_folds"}))
    sys.exit(0)

width = max(im.size[0] for im in kept)
total_h = min(max_height, sum(im.size[1] for im in kept))
canvas = Image.new("RGB", (width, total_h))
cur_y = 0
for im in kept:
    if cur_y >= max_height:
        break
    rem = max_height - cur_y
    if im.size[1] > rem:
        im = im.crop((0, 0, im.size[0], rem))
    canvas.paste(im, (0, cur_y))
    cur_y += im.size[1]

canvas.save(out_webp, "WEBP", quality=80, method=4)
out_bytes = os.path.getsize(out_webp)

# Analyze final stitched image using identical metrics as batch-v4-quality-scan.py
scale_h = max(1, round(total_h * (360 / max(1, width))))
small_full = canvas.resize((360, scale_h), Image.Resampling.BILINEAR)
band_h = max(1, round(900 * (360 / max(1, width))))
n_bands = 0
blank_bands = 0
max_consec = 0
cur_consec = 0
y = 0
band_idx = 0
while y < scale_h:
    rem = scale_h - y
    if rem < 100 and band_idx > 0:
        break
    band = small_full.crop((0, y, 360, y + min(band_h, rem)))
    dom, std = analyze(band)
    is_blank = bool(dom >= 0.95 or std < 7.0)
    n_bands += 1
    if is_blank:
        blank_bands += 1
        cur_consec += 1
        if cur_consec > max_consec:
            max_consec = cur_consec
    else:
        cur_consec = 0
    y += band_h
    band_idx += 1

blank_ratio = round(blank_bands / max(1, n_bands), 4)
full_bad = bool(n_bands >= 3 and (blank_ratio >= 0.35 or max_consec >= 2))
print(json.dumps({
    "ok": True,
    "width": width,
    "height": total_h,
    "bytes": out_bytes,
    "keptFolds": len(kept),
    "droppedBlank": dropped_blank,
    "droppedDup": dropped_dup,
    "nBands": n_bands,
    "blankBands": blank_bands,
    "maxConsecBlank": max_consec,
    "blankRatio": blank_ratio,
    "fullBad": full_bad,
}))
`;

function scoreAndConvertCover(pngPath: string, webpPath: string, quality = 84) {
  const out = execFileSync("python3", ["-c", PY_SCORE_COVER_AND_CONVERT, pngPath, webpPath, String(quality)], {
    encoding: "utf8",
  });
  return JSON.parse(out.trim()) as { domRatio: number; std: number; bytes: number; bad: boolean };
}

function stitchAndScoreFolds(
  folds: Array<{ path: string; cropTop: number }>,
  outWebp: string,
  maxHeight = 16000,
) {
  const out = execFileSync("python3", ["-c", PY_STITCH_AND_SCORE], {
    input: JSON.stringify({ folds, outWebp, maxHeight }),
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(out.trim()) as {
    ok: boolean;
    width?: number;
    height?: number;
    bytes?: number;
    keptFolds?: number;
    droppedBlank?: number;
    droppedDup?: number;
    nBands?: number;
    blankBands?: number;
    maxConsecBlank?: number;
    blankRatio?: number;
    fullBad?: boolean;
  };
}

function safeUnlink(p: string) {
  try {
    if (existsSync(p)) unlinkSync(p);
  } catch {}
}

async function rescueSite(
  browser: any,
  auditItem: AuditSite,
  aggressiveModal: boolean,
): Promise<{ rescue: RescueRecord; newCoverBytes?: number; newFullBytes?: number; newHeight?: number }> {
  const t0 = Date.now();
  const slug = auditItem.slug;
  const url = auditItem.liveUrl;

  const tmpFilesToClean: string[] = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    locale: "en-US",
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });
  const page = await context.newPage();

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 28000 });
    await Promise.race([page.waitForLoadState("networkidle").catch(() => {}), page.waitForTimeout(5000)]);
    await page.waitForTimeout(1500);

    // Honest anti-bot / CAPTCHA gate check (NEVER bypass!)
    const gateCheck = await page.evaluate(() => ({
      title: document.title || "",
      body: (document.body?.innerText || "").slice(0, 800),
    }));
    const combinedGate = `${gateCheck.title}\n${gateCheck.body}`;
    if (CHALLENGE_RX.some((rx) => rx.test(combinedGate))) {
      return {
        rescue: {
          id: auditItem.id,
          name: auditItem.name,
          slug,
          liveUrl: page.url() || url,
          status: "gated_skip",
          error: `anti_bot_gate:${gateCheck.title.slice(0, 60)}`,
          aggressiveModal,
          coverReplaced: false,
          fullpageReplaced: false,
          beforeCoverBad: auditItem.coverBad,
          beforeCoverStd: auditItem.coverStd,
          beforeCoverDomRatio: auditItem.coverDomRatio,
          beforeFullBad: auditItem.fullBad,
          beforeBlankRatio: auditItem.blankRatio,
          beforeMaxConsec: auditItem.maxConsecBlank,
          elapsedMs: Date.now() - t0,
          updatedAt: new Date().toISOString(),
        },
      };
    }

    // 2-pass polite modal / cookie / region dismisser + optional aggressive overlay cleaner
    for (let pass = 0; pass < 2; pass++) {
      const clicked = await page
        .evaluate(() => {
          const directSelectors = [
            "#onetrust-accept-btn-handler",
            "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
            "[data-testid='cookie-accept-all']",
            "button[id*='accept' i][id*='cookie' i]",
            "button[class*='cookie' i][class*='accept' i]",
            "[role='dialog'] button[aria-label*='close' i]",
            "[role='dialog'] button[aria-label*='dismiss' i]",
            "dialog button[aria-label*='close' i]",
          ];
          for (const sel of directSelectors) {
            const el = document.querySelector(sel) as HTMLElement | null;
            if (el && el.offsetParent !== null) {
              el.click();
              return true;
            }
          }
          const rx =
            /^(accept all|accept cookies|agree and close|agree & close|allow all|accept|i agree|got it|accept all cookies|agree|close|dismiss|stay on .+|continue to .+|continue on .+|enter site|skip)$/i;
          const btns = Array.from(
            document.querySelectorAll("button, a[role='button'], [role='button']"),
          ) as HTMLElement[];
          for (const b of btns) {
            if (b.offsetParent === null) continue;
            const txt = (b.innerText || b.textContent || "").replace(/\s+/g, " ").trim();
            if (txt.length > 0 && txt.length <= 38 && rx.test(txt)) {
              const box = b.getBoundingClientRect();
              if (box.width >= 20 && box.width <= 420 && box.height >= 20 && box.height <= 76) {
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

    if (aggressiveModal) {
      await page
        .evaluate(() => {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const area = vw * vh;
          const all = Array.from(document.querySelectorAll("body *")) as HTMLElement[];
          for (const el of all) {
            const tag = el.tagName.toLowerCase();
            if (tag === "main" || tag === "header" || tag === "nav") continue;
            const st = getComputedStyle(el);
            if (st.position !== "fixed") continue;
            const zi = parseInt(st.zIndex || "0", 10) || 0;
            const isDialog = el.matches(
              "[role='dialog'], dialog, [aria-modal='true'], [class*='cookie' i], [id*='cookie' i], [class*='consent' i], [id*='onetrust' i], [id*='CybotCookiebot' i], [class*='modal' i], [class*='backdrop' i], [class*='overlay' i], [class*='age-gate' i]",
            );
            if (zi < 20 && !isDialog) continue;
            const r = el.getBoundingClientRect();
            const frac =
              (Math.max(0, Math.min(vw, r.right) - Math.max(0, r.left)) *
                Math.max(0, Math.min(vh, r.bottom) - Math.max(0, r.top))) /
              area;
            const isLargeCookiePanel =
              isDialog && r.height >= 160 && r.width >= 260;
            if (frac > 0.25 || isLargeCookiePanel) {
              el.style.setProperty("display", "none", "important");
            }
          }
          document.documentElement.style.setProperty("overflow", "auto", "important");
          document.body.style.setProperty("overflow", "auto", "important");
        })
        .catch(() => {});
      await page.waitForTimeout(300);
    }

    await page.evaluate(() => document.fonts?.ready?.catch?.(() => {}));
    await page.waitForTimeout(700);

    // Inject non-destructive reveal helper on window (never expands closed nav dropdowns/modals/pointer-events-none overlays)
    await page.evaluate(() => {
      (window as any).__loomRevealStuck = () => {
        const vh = window.innerHeight || 900;
        const els = Array.from(document.querySelectorAll("body *")) as HTMLElement[];
        for (const el of els) {
          if (
            el.closest("header, nav, [role='navigation'], [role='dialog'], dialog, [role='menu'], [aria-hidden='true'], [data-state='closed']") ||
            el.matches("[aria-hidden='true'], [role='dialog'], dialog, [role='menu'], [role='tooltip'], [data-state='closed'], [popover], script, style, svg")
          ) {
            continue;
          }
          const st = getComputedStyle(el);
          if (st.display === "none" || st.pointerEvents === "none") continue;
          if (st.visibility === "hidden" && (st.position === "fixed" || st.position === "absolute")) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 80 || r.height < 40) continue;
          if (r.bottom < -300 || r.top > vh + 300) continue;
          if (parseFloat(st.opacity) <= 0.05) {
            el.style.setProperty("opacity", "1", "important");
            el.style.setProperty("visibility", "visible", "important");
            el.style.setProperty("transform", "none", "important");
            el.style.setProperty("transition", "none", "important");
          }
        }
      };
      // Only run reveal before cover capture if we are NOT in aggressiveModal clean-cover pass (cover is already at y=0)
    });

    await page.waitForTimeout(250);

    // Measure initial scrollHeight
    let scrollHeight = await page.evaluate(() =>
      Math.max(900, document.documentElement.scrollHeight, document.body?.scrollHeight || 900),
    );

    // 1. Capture Rescue Cover (1440x810 at y=0)
    const tmpCoverPng = join(MEDIA_DIR, `tmp-rescue-${slug}-cover.png`);
    const tmpCoverWebp = join(MEDIA_DIR, `tmp-rescue-${slug}-cover.webp`);
    tmpFilesToClean.push(tmpCoverPng, tmpCoverWebp);

    await page.screenshot({
      path: tmpCoverPng,
      clip: { x: 0, y: 0, width: 1440, height: 810 },
      animations: "allow",
    });
    let coverMeta = scoreAndConvertCover(tmpCoverPng, tmpCoverWebp, 84);

    if (coverMeta.bad) {
      await page.waitForTimeout(2500);
      await page.evaluate(() => (window as any).__loomRevealStuck?.());
      await page.waitForTimeout(250);
      await page.screenshot({
        path: tmpCoverPng,
        clip: { x: 0, y: 0, width: 1440, height: 810 },
        animations: "allow",
      });
      const retryMeta = scoreAndConvertCover(tmpCoverPng, tmpCoverWebp, 84);
      coverMeta = retryMeta;

      if (coverMeta.bad && scrollHeight > 1400) {
        const tmpAltPng = join(MEDIA_DIR, `tmp-rescue-${slug}-cover-alt.png`);
        const tmpAltWebp = join(MEDIA_DIR, `tmp-rescue-${slug}-cover-alt.webp`);
        tmpFilesToClean.push(tmpAltPng, tmpAltWebp);
        await page.evaluate(() => window.scrollTo({ top: 650, behavior: "instant" }));
        await page.waitForTimeout(500);
        await page.evaluate(() => (window as any).__loomRevealStuck?.());
        await page.waitForTimeout(200);
        await page.screenshot({
          path: tmpAltPng,
          clip: { x: 0, y: 0, width: 1440, height: 810 },
          animations: "allow",
        });
        const altMeta = scoreAndConvertCover(tmpAltPng, tmpAltWebp, 84);
        if (altMeta.std > coverMeta.std || altMeta.domRatio < coverMeta.domRatio - 0.03) {
          renameSync(tmpAltWebp, tmpCoverWebp);
          coverMeta = altMeta;
        } else {
          safeUnlink(tmpAltWebp);
        }
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await page.waitForTimeout(350);
      }
    }

    // 2. Scroll-and-Stitch Full Page Capture
    const maxFullHeight = 16000;
    scrollHeight = await page.evaluate(() =>
      Math.max(900, document.documentElement.scrollHeight, document.body?.scrollHeight || 900),
    );
    const targetMaxY = Math.min(scrollHeight, maxFullHeight);
    const foldItems: Array<{ path: string; cropTop: number }> = [];

    // Helper to hide fixed/sticky navbars & corner widgets before folds >= 1
    let stickyHidden = false;
    let prevActualY = -1;
    let stepIdx = 0;

    while (true) {
      let targetY = stepIdx * 900;
      let cropTop = 0;
      if (targetMaxY <= 900) {
        if (stepIdx > 0) break;
        targetY = 0;
      } else if (targetY >= targetMaxY - 900) {
        if (stepIdx > 0 && stepIdx * 900 >= targetMaxY) break;
        const clamped = targetMaxY - 900;
        const prevBottom = (stepIdx - 1) * 900 + 900;
        cropTop = Math.max(0, prevBottom - clamped);
        targetY = clamped;
      }

      if (stepIdx === 1 && !stickyHidden) {
        stickyHidden = true;
        await page
          .evaluate(() => {
            const vw = window.innerWidth || 1440;
            const vh = window.innerHeight || 900;
            const els = Array.from(document.querySelectorAll("body *")) as HTMLElement[];
            for (const el of els) {
              const st = getComputedStyle(el);
              if (st.position !== "fixed" && st.position !== "sticky") continue;
              const r = el.getBoundingClientRect();
              const isChromeBar = r.height > 0 && r.height < 360 && r.width > 120;
              const isCornerWidget = r.width <= 420 && r.height <= 420 && (r.bottom > vh - 460 || r.right > vw - 460);
              if (isChromeBar || isCornerWidget) {
                el.style.setProperty("visibility", "hidden", "important");
              }
            }
          })
          .catch(() => {});
      }

      await page.evaluate((y: number) => window.scrollTo({ top: y, behavior: "instant" }), targetY);
      await page.waitForTimeout(500);
      await page.evaluate(() => (window as any).__loomRevealStuck?.());

      // Wait briefly for visible images in viewport to decode
      await page
        .evaluate(
          () =>
            Promise.race([
              Promise.all(
                Array.from(document.images)
                  .filter((img) => {
                    const r = img.getBoundingClientRect();
                    return r.bottom >= 0 && r.top <= 900 && !img.complete;
                  })
                  .slice(0, 12)
                  .map(
                    (img) =>
                      new Promise<void>((res) => {
                        img.addEventListener("load", () => res(), { once: true });
                        img.addEventListener("error", () => res(), { once: true });
                      }),
                  ),
              ),
              new Promise<void>((res) => setTimeout(res, 400)),
            ]),
        )
        .catch(() => {});

      const actualY = await page.evaluate(() => window.scrollY || window.pageYOffset || 0);
      if (stepIdx >= 1 && Math.abs(actualY - prevActualY) < 100) {
        break;
      }
      prevActualY = actualY;

      const foldPath = join(MEDIA_DIR, `tmp-rescue-${slug}-fold-${String(stepIdx).padStart(2, "0")}.png`);
      tmpFilesToClean.push(foldPath);
      await page.screenshot({ path: foldPath, fullPage: false, animations: "allow" });
      foldItems.push({ path: foldPath, cropTop });

      if (targetY + 900 >= targetMaxY) break;
      stepIdx++;
      if (stepIdx > 22) break;
    }

    const tmpFullWebp = join(MEDIA_DIR, `tmp-rescue-${slug}-fullpage.webp`);
    tmpFilesToClean.push(tmpFullWebp);
    const fullMeta = stitchAndScoreFolds(foldItems, tmpFullWebp, maxFullHeight);

    // 3. Strict Improvement Gate (no regression!)
    const targetCoverWebp = join(MEDIA_DIR, auditItem.coverFile || `v4-${slug}-cover.webp`);
    const targetFullWebp = join(MEDIA_DIR, auditItem.fullpageFile || `v4-${slug}-fullpage.webp`);

    const coverImproved =
      (!coverMeta.bad && auditItem.coverBad) ||
      (!coverMeta.bad && coverMeta.std > auditItem.coverStd * 1.15) ||
      (auditItem.coverBad && coverMeta.domRatio < auditItem.coverDomRatio - 0.05) ||
      (aggressiveModal && !coverMeta.bad);

    let coverReplaced = false;
    let newCoverBytes: number | undefined;
    if (coverImproved && existsSync(tmpCoverWebp)) {
      renameSync(tmpCoverWebp, targetCoverWebp);
      coverReplaced = true;
      newCoverBytes = statSync(targetCoverWebp).size;
    } else {
      safeUnlink(tmpCoverWebp);
    }

    let fullpageReplaced = false;
    let newFullBytes: number | undefined;
    let newHeight: number | undefined;
    if (fullMeta.ok && existsSync(tmpFullWebp)) {
      const h = fullMeta.height || 0;
      const afterFullBad = Boolean(fullMeta.fullBad);
      const afterBlankRatio = fullMeta.blankRatio ?? 1;
      const afterMaxConsec = fullMeta.maxConsecBlank ?? 99;

      const fullImproved =
        h >= 1350 &&
        ((!afterFullBad && auditItem.fullBad) ||
          afterBlankRatio < auditItem.blankRatio - 0.08 ||
          (auditItem.maxConsecBlank >= 2 &&
            afterMaxConsec < auditItem.maxConsecBlank &&
            afterBlankRatio <= auditItem.blankRatio));

      if (fullImproved) {
        renameSync(tmpFullWebp, targetFullWebp);
        fullpageReplaced = true;
        newFullBytes = statSync(targetFullWebp).size;
        newHeight = h;
      } else {
        safeUnlink(tmpFullWebp);
      }
    } else {
      safeUnlink(tmpFullWebp);
    }

    return {
      rescue: {
        id: auditItem.id,
        name: auditItem.name,
        slug,
        liveUrl: page.url() || url,
        status: "done",
        aggressiveModal,
        coverReplaced,
        fullpageReplaced,
        beforeCoverBad: auditItem.coverBad,
        afterCoverBad: coverMeta.bad,
        beforeCoverStd: auditItem.coverStd,
        afterCoverStd: coverMeta.std,
        beforeCoverDomRatio: auditItem.coverDomRatio,
        afterCoverDomRatio: coverMeta.domRatio,
        beforeFullBad: auditItem.fullBad,
        afterFullBad: fullMeta.ok ? fullMeta.fullBad : auditItem.fullBad,
        beforeBlankRatio: auditItem.blankRatio,
        afterBlankRatio: fullMeta.ok ? fullMeta.blankRatio : auditItem.blankRatio,
        beforeMaxConsec: auditItem.maxConsecBlank,
        afterMaxConsec: fullMeta.ok ? fullMeta.maxConsecBlank : auditItem.maxConsecBlank,
        afterFullHeight: fullMeta.ok ? fullMeta.height : auditItem.fullOrigHeight,
        droppedBlankFolds: fullMeta.droppedBlank ?? 0,
        elapsedMs: Date.now() - t0,
        updatedAt: new Date().toISOString(),
      },
      newCoverBytes,
      newFullBytes,
      newHeight,
    };
  } catch (err: any) {
    for (const p of tmpFilesToClean) safeUnlink(p);
    return {
      rescue: {
        id: auditItem.id,
        name: auditItem.name,
        slug,
        liveUrl: url,
        status: "failed",
        error: String(err?.message || err).slice(0, 160),
        aggressiveModal,
        coverReplaced: false,
        fullpageReplaced: false,
        beforeCoverBad: auditItem.coverBad,
        beforeCoverStd: auditItem.coverStd,
        beforeCoverDomRatio: auditItem.coverDomRatio,
        beforeFullBad: auditItem.fullBad,
        beforeBlankRatio: auditItem.blankRatio,
        beforeMaxConsec: auditItem.maxConsecBlank,
        elapsedMs: Date.now() - t0,
        updatedAt: new Date().toISOString(),
      },
    };
  } finally {
    for (const p of tmpFilesToClean) safeUnlink(p);
    await context.close().catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const aggressiveModal = args.includes("--aggressive-modal");
  const concIdx = args.indexOf("--concurrency");
  const concurrency = concIdx >= 0 ? Math.max(1, Number(args[concIdx + 1]) || 5) : 5;
  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || 0) : null;
  const idsIdx = args.indexOf("--ids");
  const customIds = idsIdx >= 0 ? (args[idsIdx + 1] || "").split(",").filter(Boolean) : null;

  const auditPre = JSON.parse(readFileSync(AUDIT_PRE_PATH, "utf8")) as {
    needsRescueIds: string[];
    sites: Record<string, AuditSite>;
  };

  const s2State = JSON.parse(readFileSync(STAGE2_STATE_PATH, "utf8")) as {
    summary: Record<string, any>;
    records: Stage2Record[];
  };
  const s2ById = new Map(s2State.records.map((r) => [r.id, r]));

  const targetIds = customIds || auditPre.needsRescueIds;
  let queue = targetIds.map((id) => auditPre.sites[id]).filter((s): s is AuditSite => Boolean(s));
  if (limit) queue = queue.slice(0, limit);

  const rescueMap = new Map<string, RescueRecord>();
  if (existsSync(RESCUE_STATE_PATH)) {
    try {
      const prev = JSON.parse(readFileSync(RESCUE_STATE_PATH, "utf8")) as {
        records?: RescueRecord[];
      };
      for (const rec of prev.records || []) {
        if (rec?.id) rescueMap.set(rec.id, rec);
      }
    } catch {}
  }

  const todo = force ? queue : queue.filter((item) => !rescueMap.has(item.id));
  console.log(
    `Rescue capture starting: target=${queue.length}, todo=${todo.length}, concurrency=${concurrency}, aggressiveModal=${aggressiveModal}`,
  );

  function saveStates() {
    const rescueRecs = [...rescueMap.values()];
    const summary = {
      totalRecorded: rescueRecs.length,
      done: rescueRecs.filter((r) => r.status === "done").length,
      gated_skip: rescueRecs.filter((r) => r.status === "gated_skip").length,
      failed: rescueRecs.filter((r) => r.status === "failed").length,
      coverReplaced: rescueRecs.filter((r) => r.coverReplaced).length,
      fullpageReplaced: rescueRecs.filter((r) => r.fullpageReplaced).length,
      updatedAt: new Date().toISOString(),
    };
    const tmpR = `${RESCUE_STATE_PATH}.tmp`;
    writeFileSync(tmpR, JSON.stringify({ summary, records: rescueRecs }, null, 2));
    renameSync(tmpR, RESCUE_STATE_PATH);

    // Update Stage 2 state sizes atomically
    const doneRecs = s2State.records.filter((r) => r.status === "done");
    s2State.summary.avgCoverKB = Math.round(
      doneRecs.reduce((a, r) => a + (r.coverBytes || 0), 0) / Math.max(1, doneRecs.length) / 1024,
    );
    s2State.summary.avgFullKB = Math.round(
      doneRecs.reduce((a, r) => a + (r.fullpageBytes || 0), 0) / Math.max(1, doneRecs.length) / 1024,
    );
    s2State.summary.updatedAt = new Date().toISOString();
    const tmpS2 = `${STAGE2_STATE_PATH}.tmp`;
    writeFileSync(tmpS2, JSON.stringify(s2State, null, 2));
    renameSync(tmpS2, STAGE2_STATE_PATH);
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
        const { rescue, newCoverBytes, newFullBytes, newHeight } = await rescueSite(
          browser,
          item,
          aggressiveModal,
        );
        rescueMap.set(item.id, rescue);

        const s2Rec = s2ById.get(item.id);
        if (s2Rec) {
          if (newCoverBytes !== undefined) {
            s2Rec.coverBytes = newCoverBytes;
            s2Rec.updatedAt = rescue.updatedAt;
          }
          if (newFullBytes !== undefined) {
            s2Rec.fullpageBytes = newFullBytes;
            if (newHeight !== undefined) s2Rec.capturedHeight = newHeight;
            s2Rec.updatedAt = rescue.updatedAt;
          }
        }

        completed++;
        console.log(
          `[${completed}/${todo.length}] ${item.name} -> ${rescue.status} | ` +
            `cov:${rescue.beforeCoverBad}->${rescue.afterCoverBad ?? "-"}(rep=${rescue.coverReplaced}) ` +
            `full:${rescue.beforeBlankRatio}->${rescue.afterBlankRatio ?? "-"}(rep=${rescue.fullpageReplaced}) ` +
            `dropVoid=${rescue.droppedBlankFolds ?? 0}`,
        );
        saveStates();
      }
    });
    await Promise.all(workers);
  } finally {
    await browser.close();
  }

  const finalSummary = saveStates();
  console.log("\n=== RESCUE CAPTURE COMPLETE ===");
  console.log(JSON.stringify(finalSummary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
