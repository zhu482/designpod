#!/usr/bin/env tsx
/**
 * Deterministic helper for Antigravity-native Stage 3 enrichment (`run_workflow`):
 *   1. `prepare [--limit N]`: finds Stage 2 `done` sites not yet `enriched` in Stage 3,
 *      generates crisp 1080px JPEG slices in `batch-v4-stage3/slices/`, and prints JSON jobs.
 *   2. `validate-and-save --id ID --input FILE --attempts N --elapsed-ms MS [--slices K]`:
 *      validates candidate DESIGN.md against `auditDesignSystemMarkdown` (`>=95/100`),
 *      persists `enriched-v4/<id>.design.md`, atomically updates `batch-v4-stage3-state.json`
 *      under a lock, cleans temporary slices, and prints `{ ok, score, polarity, reasons }`.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  auditDesignSystemMarkdown,
  contrastHex,
} from "../packages/loom-engine/src/design-system/compiler.js";

const DS_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data/loom-engine/design-systems";
const STAGE2_DIR = join(DS_ROOT, "batch-v4-stage2");
const MEDIA_DIR = join(STAGE2_DIR, "media");
const CAPTURES_DIR = join(STAGE2_DIR, "captures");
const STAGE2_STATE_PATH = join(STAGE2_DIR, "batch-v4-stage2-state.json");

const STAGE3_DIR = join(DS_ROOT, "batch-v4-stage3");
const ENRICHED_DIR = join(STAGE3_DIR, "enriched-v4");
const FAILED_RAW_DIR = join(STAGE3_DIR, "failed-raw");
const SLICES_DIR = join(STAGE3_DIR, "slices");
const STATE_PATH = join(STAGE3_DIR, "batch-v4-stage3-state.json");
const LOCK_DIR = join(STAGE3_DIR, ".state.lock");

mkdirSync(ENRICHED_DIR, { recursive: true });
mkdirSync(FAILED_RAW_DIR, { recursive: true });
mkdirSync(SLICES_DIR, { recursive: true });

interface Stage2Capture {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly liveUrl: string;
  readonly coverFile: string;
  readonly fullpageFile: string;
  readonly cadence?: {
    readonly title?: string;
    readonly scrollHeight?: number;
    readonly bodySample?: string;
    readonly loadedFonts?: readonly string[];
    readonly sections?: ReadonlyArray<{
      readonly tag: string;
      readonly top: number;
      readonly height: number;
      readonly bg?: string;
      readonly heading?: string;
    }>;
  };
  readonly domPayload?: Record<string, unknown>;
  readonly evidenceSummary?: Record<string, unknown>;
}

function getFlag(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  return undefined;
}

async function sleepMs(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function withStateLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const deadline = Date.now() + 30_000;
  while (true) {
    try {
      mkdirSync(LOCK_DIR);
      break;
    } catch {
      if (Date.now() > deadline) {
        try {
          rmdirSync(LOCK_DIR);
        } catch {}
      }
      await sleepMs(25 + Math.random() * 35);
    }
  }
  try {
    return await fn();
  } finally {
    try {
      rmdirSync(LOCK_DIR);
    } catch {}
  }
}

function loadState(): Record<string, Record<string, unknown>> {
  if (!existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(STATE_PATH, "utf8")) as Record<string, Record<string, unknown>>;
  } catch {
    return {};
  }
}

function saveState(state: Record<string, Record<string, unknown>>): void {
  const tmp = `${STATE_PATH}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmp, STATE_PATH);
}

async function generateSlicesForBatch(
  specs: Array<{ id: string; coverPath: string; fullPath: string }>,
): Promise<Record<string, Array<{ label: string; path: string }>>> {
  const py = `
import json, os, sys
from PIL import Image
Image.MAX_IMAGE_PIXELS = None

specs = json.loads(sys.stdin.read())
slices_dir = sys.argv[1]
out = {}

def save_jpeg(im, dest, max_w=1080):
    if im.mode != "RGB":
        im = im.convert("RGB")
    w, h = im.size
    if w > max_w:
        nh = max(64, int(round(h * max_w / w)))
        im = im.resize((max_w, nh), Image.Resampling.LANCZOS)
    w, h = im.size
    if w < 16 or h < 16:
        return False
    im.save(dest, format="JPEG", quality=82, optimize=True)
    return True

for sp in specs:
    sid = sp["id"]
    cov_p, full_p = sp["coverPath"], sp["fullPath"]
    res = []
    if not (os.path.exists(cov_p) and os.path.exists(full_p)):
        out[sid] = res
        continue
    p1 = os.path.join(slices_dir, f"{sid}-1.jpg")
    with Image.open(cov_p) as cov:
        if os.path.exists(p1) or save_jpeg(cov, p1, 1080):
            res.append({"label": "16:9 Hero Cover", "path": p1})
    with Image.open(full_p) as fp:
        fw, fh = fp.size
        if fh <= 2400:
            p2 = os.path.join(slices_dir, f"{sid}-2.jpg")
            if os.path.exists(p2) or save_jpeg(fp, p2, 1080):
                res.append({"label": f"Full Page ({fw}x{fh})", "path": p2})
        else:
            band = min(1350, max(900, int(fh * 0.18)))
            y1 = min(max(700, int(fh * 0.22)), max(0, fh - band))
            y2 = min(max(y1 + 400, int(fh * 0.56)), max(0, fh - band))
            y3 = max(0, fh - band)
            bands = [
                (2, f"Upper-Mid Folds (y={y1}..{y1+band} of {fh}px)", y1),
                (3, f"Lower-Mid Folds (y={y2}..{y2+band} of {fh}px)", y2),
                (4, f"Bottom & Footer (y={y3}..{fh}px)", y3),
            ]
            for idx, lbl, top in bands:
                pk = os.path.join(slices_dir, f"{sid}-{idx}.jpg")
                if not os.path.exists(pk):
                    crop = fp.crop((0, top, fw, min(fh, top + band)))
                    ok = save_jpeg(crop, pk, 1080)
                else:
                    ok = True
                if ok:
                    res.append({"label": lbl, "path": pk})
    out[sid] = res

print(json.dumps(out))
`;
  const stdout = execFileSync("python3", ["-c", py, SLICES_DIR], {
    input: JSON.stringify(specs),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(stdout) as Record<string, Array<{ label: string; path: string }>>;
}

function stripOuterMarkdownFence(raw: string): string {
  let s = raw.replace(/^\uFEFF/, "").trim();
  if (/^```(?:markdown|md)?[ \t]*\r?\n/i.test(s)) {
    s = s.replace(/^```(?:markdown|md)?[ \t]*\r?\n/i, "");
    if (/\r?\n```[ \t]*$/.test(s)) {
      s = s.replace(/\r?\n```[ \t]*$/, "");
    }
    s = s.trim();
  }
  s = s.replace(/^[ \t]*---[ \t]*$/gm, "---");
  if (!/^---\r?\n/.test(s)) {
    const yamlFm = /^```yaml[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*\r?\n([\s\S]*)$/i.exec(s);
    if (yamlFm && /schema:\s*["']?loom\.design-system\/v4/i.test(yamlFm[1]!)) {
      s = `---\n${yamlFm[1]!.trim()}\n---\n\n${yamlFm[2]!.trim()}`;
    } else if (/^(?:version|schema):/m.test(s.slice(0, 120))) {
      const bodyMatch = /\r?\n(##\s+1\.\s+[\s\S]*)$/.exec(s);
      if (bodyMatch && bodyMatch.index !== undefined) {
        const head = s.slice(0, bodyMatch.index).trim().replace(/\n---$/, "").trim();
        s = `---\n${head}\n---\n\n${bodyMatch[1]!.trim()}`;
      }
    } else {
      const startMatch = /(?:^|\r?\n)---\r?\n(?=[\s\S]{0,400}(?:version|schema):)/m.exec(s.slice(0, 700));
      if (startMatch) {
        const offset = s[startMatch.index] === "-" ? startMatch.index : startMatch.index + 1;
        s = s.slice(offset).trim();
      }
    }
  }
  return s.trim() + "\n";
}

function validateEnrichedV4(md: string): {
  ok: boolean;
  score: number;
  polarity?: string;
  displayFont?: string;
  reasons: string[];
} {
  const { parsed, audit } = auditDesignSystemMarkdown(md);
  const reasons: string[] = [];

  if (parsed.v3?.schema !== "loom.design-system/v4") {
    reasons.push(`schema is "${parsed.v3?.schema ?? "missing"}" instead of "loom.design-system/v4"`);
  }
  if (!audit.gates.yamlParsedOk) {
    reasons.push(`yamlParsedOk failed (${audit.gates.yamlError || "check colors/typography(>=4)/rounded(>=3)/motion/tokenRefs"})`);
  }
  if ((parsed.v3?.tokenRefErrors?.length ?? 0) > 0) {
    reasons.push(`Unresolved token refs in frontmatter components: ${parsed.v3!.tokenRefErrors!.join(", ")}`);
  }
  if (!audit.gates.frontmatterOk) reasons.push("frontmatterOk failed (missing name or description)");
  if (!audit.gates.contrastOk) {
    const pol = parsed.v3?.polarity === "dark" ? parsed.colors.dark : parsed.colors.light;
    const bgC = contrastHex(pol["on-background"] || "#FFFFFF", pol.background || "#07080A").toFixed(2);
    const priC = contrastHex(pol["on-primary"] || "#FFFFFF", pol.primary || "#141518").toFixed(2);
    reasons.push(`contrastOk failed (on-background/background=${bgC}:1, on-primary/primary=${priC}:1 — both must be >= 4.50:1)`);
  }
  if (!audit.gates.typoCompleteOk) reasons.push("typoCompleteOk failed (need >= 4 typography tiers)");
  if (!audit.gates.motionCleanOk) {
    reasons.push("motionCleanOk failed (need motion YAML + `- **动效档位**: Tier X ...` bullet in ## 9. Motion)");
  }
  if (!audit.gates.sigComponentsOk) {
    reasons.push("sigComponentsOk failed (need rounded >= 3 keys + blockquote ``> `prompt` `` in ## 8. Imagery)");
  }
  if (!audit.gates.dosDontsOk) {
    reasons.push("dosDontsOk failed (need >= 1 bullet in `## 11. Known Gaps`)");
  }
  if (!audit.gates.materialsCraftOk) {
    reasons.push(
      `materialsCraftOk failed (sectionCadence=${parsed.v3?.sectionCadence.length ?? 0} [need >=2 bullets matching '- **Section N ...' in ## 4], microCraft=${parsed.v3?.microCraft?.length ?? 0} [need >=2 numbered '1. **...' items in ## 5])`,
    );
  }
  if (Object.keys(parsed.materials).length < 4) reasons.push("parsed.materials synthesized < 4 entries");
  if (!parsed.composition) reasons.push("parsed.composition missing");
  if (audit.totalScore < 95) reasons.push(`totalScore=${audit.totalScore} < 95 (check >= 3 tags & all gates)`);

  const displayFont =
    parsed.typography["display-xl"]?.fontFamily ||
    parsed.typography["display-md"]?.fontFamily ||
    Object.values(parsed.typography)[0]?.fontFamily;

  return {
    ok: audit.gates.allPassed && audit.totalScore >= 95 && reasons.length === 0,
    score: audit.totalScore,
    polarity: parsed.v3?.polarity,
    displayFont,
    reasons,
  };
}

function buildCompactTelemetry(capture: Stage2Capture): string {
  const dom = capture.domPayload || {};
  return JSON.stringify(
    {
      name: capture.name,
      liveUrl: capture.liveUrl,
      pageTitle: capture.cadence?.title,
      scrollHeight: capture.cadence?.scrollHeight,
      loadedFonts: capture.cadence?.loadedFonts,
      evidenceSummary: capture.evidenceSummary,
      sections: capture.cadence?.sections?.slice(0, 14),
      bodySample: capture.cadence?.bodySample?.slice(0, 450),
      domMeasurements: {
        bodyBg: dom.bodyBg,
        backgrounds: Array.isArray(dom.backgrounds) ? dom.backgrounds.slice(0, 10) : dom.backgrounds,
        texts: Array.isArray(dom.texts) ? dom.texts.slice(0, 10) : dom.texts,
        ctas: dom.ctas,
        borders: Array.isArray(dom.borders) ? dom.borders.slice(0, 8) : dom.borders,
        displayFonts: dom.displayFonts,
        bodyFonts: dom.bodyFonts,
        monoFonts: dom.monoFonts,
        measuredTypography: dom.measuredTypography,
        radii: dom.radii,
        shadows: Array.isArray(dom.shadows) ? dom.shadows.slice(0, 6) : dom.shadows,
        heroGradients: Array.isArray(dom.heroGradients) ? dom.heroGradients.slice(0, 4) : dom.heroGradients,
        hasBackdropBlur: dom.hasBackdropBlur,
        motionMs: dom.motionMs,
        motionCurve: dom.motionCurve,
        motionSignals: dom.motionSignals,
        heroMediaRole: dom.heroMediaRole,
        composition: dom.composition,
      },
    },
    null,
    2,
  );
}

async function cmdPrepare() {
  const limitRaw = Number(getFlag("--limit") || "0");
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 0;

  const s2 = JSON.parse(readFileSync(STAGE2_STATE_PATH, "utf8")) as {
    records: Array<{ id: string; status: string }>;
  };
  const s3 = loadState();
  let pendingIds = s2.records
    .filter((r) => r.status === "done")
    .map((r) => r.id)
    .filter((id) => s3[id]?.status !== "enriched" || !existsSync(join(ENRICHED_DIR, `${id}.design.md`)));

  if (limit > 0) pendingIds = pendingIds.slice(0, limit);

  const captures = new Map<string, Stage2Capture>();
  const sliceSpecs: Array<{ id: string; coverPath: string; fullPath: string }> = [];
  for (const id of pendingIds) {
    const capPath = join(CAPTURES_DIR, `${id}.json`);
    if (!existsSync(capPath)) continue;
    const cap = JSON.parse(readFileSync(capPath, "utf8")) as Stage2Capture;
    captures.set(id, cap);
    sliceSpecs.push({
      id,
      coverPath: join(MEDIA_DIR, cap.coverFile),
      fullPath: join(MEDIA_DIR, cap.fullpageFile),
    });
  }

  const slicesById = sliceSpecs.length > 0 ? await generateSlicesForBatch(sliceSpecs) : {};
  const jobs = [...captures.values()].map((cap) => ({
    id: cap.id,
    name: cap.name,
    slug: cap.slug,
    liveUrl: cap.liveUrl,
    slices: slicesById[cap.id] || [],
    telemetryJson: buildCompactTelemetry(cap),
  }));

  process.stdout.write(JSON.stringify(jobs));
}

async function cmdValidateAndSave() {
  const id = getFlag("--id");
  const inputPath = getFlag("--input");
  const attempts = Number(getFlag("--attempts") || "1");
  const elapsedMs = Number(getFlag("--elapsed-ms") || "0");
  const sliceCount = Number(getFlag("--slices") || "4");
  if (!id || !inputPath) throw new Error("--id and --input are required");

  const capPath = join(CAPTURES_DIR, `${id}.json`);
  const capture = JSON.parse(readFileSync(capPath, "utf8")) as Stage2Capture;
  const raw = readFileSync(inputPath, "utf8");
  const cleaned = stripOuterMarkdownFence(raw);
  const check = validateEnrichedV4(cleaned);

  if (!check.ok) {
    writeFileSync(
      join(FAILED_RAW_DIR, `${id}-attempt${attempts}.txt`),
      `VALIDATION: ${check.reasons.join(" | ")}\n=== RAW RESPONSE ===\n${raw}`,
      "utf8",
    );
    if (attempts >= 3) {
      await withStateLock(() => {
        const s3 = loadState();
        s3[id] = {
          id,
          name: capture.name,
          slug: capture.slug,
          status: "failed",
          provider: "antigravity-flash",
          error: `Validation failed after ${attempts} attempts (score=${check.score}): ${check.reasons.join(" | ")}`,
          updatedAt: new Date().toISOString(),
        };
        saveState(s3);
      });
    }
    process.stdout.write(
      JSON.stringify({ ok: false, score: check.score, reasons: check.reasons }),
    );
    return;
  }

  const outFile = join(ENRICHED_DIR, `${id}.design.md`);
  writeFileSync(outFile, cleaned, "utf8");

  // Remove temporary slices for this ID
  try {
    for (const f of readdirSync(SLICES_DIR)) {
      if (f.startsWith(`${id}-`) && f.endsWith(".jpg")) {
        unlinkSync(join(SLICES_DIR, f));
      }
    }
  } catch {}

  await withStateLock(() => {
    const s3 = loadState();
    s3[id] = {
      id,
      name: capture.name,
      slug: capture.slug,
      status: "enriched",
      provider: "antigravity-flash",
      score: check.score,
      allPassed: true,
      polarity: check.polarity,
      displayFont: check.displayFont,
      sliceCount,
      attempts,
      elapsedMs,
      outFile,
      updatedAt: new Date().toISOString(),
    };
    saveState(s3);
  });

  process.stdout.write(
    JSON.stringify({ ok: true, score: check.score, polarity: check.polarity, displayFont: check.displayFont }),
  );
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === "prepare") {
    await cmdPrepare();
  } else if (cmd === "validate-and-save") {
    await cmdValidateAndSave();
  } else {
    console.error("Usage: batch-v4-stage3-helper.ts <prepare|validate-and-save> ...");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
