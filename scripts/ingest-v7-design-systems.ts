#!/usr/bin/env npx tsx
/**
 * Deterministic V7 Gold Catalog Validator & Ingester.
 *
 * Reads all distilled `v7_design.md` + zero-blank `kf_XX.webp` + `fullpage_clean.webp`
 * from `data/loom-engine/loom-inspiration/web-v7-captures/approved_103_manifest.json`:
 *   1. Audits every V7 MD through DesignPod's canonical `auditDesignSystemMarkdown` & `buildTokensCss`.
 *   2. Copies clean zero-blank viewport keyframes + stitched `fullpage_clean.webp` into `shared-media/`.
 *   3. Emits `v7-site-<slug>.json` (`schemaVersion: "7.0"`, `depth: "full"`, `granularity: "site"`,
 *      carrying `pageArchetype`, `sectionBlocks`, `motionPrimitives`, `interactionPatterns`) and
 *      slices every substantive Act into `v7-sec-<slug>-act<N>.json` (`granularity: "section"`).
 *   4. With `--replace-presets`, replaces old preset items cleanly with the 103 curated V7 Gold Catalog
 *      while strictly preserving all user-created custom specs (`isPreset: false`).
 *
 * Usage:
 *   npx tsx scripts/ingest-v7-design-systems.ts --dry-run
 *   npx tsx scripts/ingest-v7-design-systems.ts --replace-presets --target-dir <SPACE_DIR>
 */

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type {
  DesignSystemAsset,
  DesignSystemDensity,
  DesignSystemPageArchetype,
} from "../packages/loom-contracts/src/design-system.js";
import {
  auditDesignSystemMarkdown,
  buildTokensCss,
} from "../packages/loom-engine/src/design-system/compiler.js";
import { summarizeAsset } from "../packages/loom-engine/src/design-system/store.js";

const CAP_ROOT = resolve("data/loom-engine/loom-inspiration/web-v7-captures");
const MANIFEST_PATH = join(CAP_ROOT, "approved_103_manifest.json");
const DEFAULT_TARGET_DIR = resolve("data/loom-engine/design-systems/default");
const SHARED_MEDIA_DIR = resolve("data/loom-engine/design-systems/shared-media");

interface ManifestEntry {
  readonly id: string;
  readonly label: string;
  readonly sourceBatch: string;
  readonly status: "keep" | "portfolio";
  readonly archetype: DesignSystemPageArchetype;
  readonly url: string;
  readonly out: string;
}

interface ParsedAct {
  readonly index: number;
  readonly headerLine: string;
  readonly role: string;
  readonly previewKf: string | null;
  readonly body: string;
}

const TINY_NAV_ROLE_RE =
  /(?:^|-)(?:nav|navbar|header|topbar|ribbon|menu|announcement|utility-bar)(?:$|-)/i;

function slugifyId(raw: string): string {
  return raw
    .replace(/^v6-site-/, "")
    .replace(/^ref-/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function parseActs(md: string): { section1: string; acts: ParsedAct[] } {
  const sec1Idx = md.search(/^##\s+1\./m);
  const sec2Idx = md.search(/^##\s+2\./m);
  const sec3Idx = md.search(/^##\s+3\./m);
  const section1 = sec1Idx >= 0 && sec2Idx > sec1Idx ? md.slice(sec1Idx, sec2Idx).trim() : "";
  const sec2Body = sec2Idx >= 0 ? md.slice(sec2Idx, sec3Idx > sec2Idx ? sec3Idx : md.length) : "";
  const matches = Array.from(sec2Body.matchAll(/^###\s+Act\s+(\d+)([^\r\n]*)$/gm));
  const acts: ParsedAct[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    const start = m.index ?? 0;
    const end =
      i + 1 < matches.length ? (matches[i + 1]!.index ?? sec2Body.length) : sec2Body.length;
    const headerLine = m[0]!;
    const roleM = /role:\s*([a-zA-Z0-9_-]+)/i.exec(headerLine);
    const kfM = /preview_kf:\s*(kf_\d+\.webp)/i.exec(headerLine);
    acts.push({
      index: Number(m[1]),
      headerLine,
      role: roleM?.[1] ?? `act-${m[1]}`,
      previewKf: kfM?.[1] ?? null,
      body: sec2Body.slice(start, end).trim(),
    });
  }
  return { section1, acts };
}

function normalizeDensity(raw: unknown): DesignSystemDensity {
  const s = String(raw ?? "").toLowerCase();
  if (s.includes("compact") || s.includes("dense")) return "compact";
  if (s.includes("airy") || s.includes("high") || s.includes("spacious")) return "airy";
  return "comfortable";
}

const THUMB_MAX_WIDTH = 640;
const THUMB_WEBP_QUALITY = 82;

function generateCardThumbnails(
  jobs: ReadonlyArray<{ readonly src: string; readonly dest: string }>,
): Set<string> {
  const ready = new Set<string>();
  const pending: Array<{ src: string; dest: string }> = [];
  for (const job of jobs) {
    if (existsSync(job.dest)) {
      try {
        if (
          statSync(job.dest).mtimeMs >= statSync(job.src).mtimeMs &&
          statSync(job.dest).size > 0
        ) {
          ready.add(job.dest);
          continue;
        }
      } catch {
        // re-generate cleanly
      }
    }
    pending.push({ src: job.src, dest: job.dest });
  }
  if (pending.length === 0) return ready;

  const pyScript = `
import json, sys
from PIL import Image
jobs = json.load(sys.stdin)
max_w = ${THUMB_MAX_WIDTH}
quality = ${THUMB_WEBP_QUALITY}
ok = []
for j in jobs:
    try:
        with Image.open(j["src"]) as im:
            im = im.convert("RGB")
            w, h = im.size
            if w > max_w:
                nh = max(1, round(h * max_w / w))
                im = im.resize((max_w, nh), Image.Resampling.LANCZOS)
            im.save(j["dest"], format="WEBP", quality=quality, method=6)
            ok.append(j["dest"])
    except Exception as exc:
        sys.stderr.write(f"[thumb-warn] {j['src']}: {exc}\\n")
print(json.dumps(ok))
`;
  try {
    const out = execFileSync("python3", ["-c", pyScript], {
      input: JSON.stringify(pending),
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    const produced = JSON.parse(out.trim()) as string[];
    for (const p of produced) ready.add(p);
  } catch (err) {
    console.warn(
      `[thumb-warn] Pillow batch resize unavailable, falling back to full cover: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return ready;
}

function main(): void {
  const dryRun = process.argv.includes("--dry-run");
  const replacePresets = process.argv.includes("--replace-presets");
  const appendMode = process.argv.includes("--append");
  const sitesOnly = process.argv.includes("--sites-only");
  const manifestFlagIdx = process.argv.indexOf("--manifest");
  const manifestPath =
    manifestFlagIdx >= 0 && process.argv[manifestFlagIdx + 1]
      ? resolve(process.argv[manifestFlagIdx + 1]!)
      : MANIFEST_PATH;
  const targetDirFlagIdx = process.argv.indexOf("--target-dir");
  const targetDir =
    targetDirFlagIdx >= 0 && process.argv[targetDirFlagIdx + 1]
      ? resolve(process.argv[targetDirFlagIdx + 1]!)
      : DEFAULT_TARGET_DIR;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ManifestEntry[];
  const itemsDir = join(targetDir, "items");
  const indexPath = join(targetDir, "index.json");

  if (!dryRun) {
    mkdirSync(itemsDir, { recursive: true });
    mkdirSync(SHARED_MEDIA_DIR, { recursive: true });
  }

  const now = new Date().toISOString();
  const builtAssets: DesignSystemAsset[] = [];
  const thumbJobs: Array<{ readonly src: string; readonly dest: string }> = [];
  let readySites = 0;
  let missingMd = 0;
  let auditPassed = 0;
  let sectionsBuilt = 0;
  const failures: string[] = [];

  if (!dryRun) {
    for (const entry of manifest) {
      if (!existsSync(join(entry.out, "v7_design.md"))) continue;
      const slug = slugifyId(entry.id);
      const kfFiles = readdirSync(entry.out)
        .filter((f) => /^kf_\d+\.webp$/.test(f))
        .sort();
      if (kfFiles[0]) {
        thumbJobs.push({
          src: join(entry.out, kfFiles[0]),
          dest: join(SHARED_MEDIA_DIR, `v7-${slug}-thumb.webp`),
        });
      }
    }
  }
  const readyThumbs = dryRun ? new Set<string>() : generateCardThumbnails(thumbJobs);

  for (const entry of manifest) {
    const mdPath = join(entry.out, "v7_design.md");
    if (!existsSync(mdPath)) {
      missingMd += 1;
      failures.push(`MISSING: ${entry.id} (${entry.label})`);
      continue;
    }
    const md = readFileSync(mdPath, "utf8").trim();
    const { parsed, audit } = auditDesignSystemMarkdown(md);
    if (parsed.v3?.schema !== "loom.design-system/v7") {
      failures.push(`BAD_SCHEMA: ${entry.id} (${parsed.v3?.schema ?? "none"})`);
      continue;
    }
    if (audit.gates.allPassed) auditPassed += 1;
    const tokensCss = buildTokensCss(parsed);
    const slug = slugifyId(entry.id);
    const siteId = `v7-site-${slug}`;

    // Copy all clean zero-blank kf_XX.webp + fullpage_clean.webp into shared-media/
    const kfFiles = readdirSync(entry.out)
      .filter((f) => /^kf_\d+\.webp$/.test(f))
      .sort();
    const kfUrls: Array<{ file: string; url: string }> = [];
    for (const kf of kfFiles) {
      const destName = `v7-${slug}-${kf}`;
      if (!dryRun) copyFileSync(join(entry.out, kf), join(SHARED_MEDIA_DIR, destName));
      kfUrls.push({ file: kf, url: `/api/loom/design-systems/media/${destName}` });
    }
    let fullpageUrl: string | undefined;
    const fullSrc = join(entry.out, "fullpage_clean.webp");
    if (existsSync(fullSrc)) {
      const destFull = `v7-${slug}-fullpage.webp`;
      if (!dryRun) copyFileSync(fullSrc, join(SHARED_MEDIA_DIR, destFull));
      fullpageUrl = `/api/loom/design-systems/media/${destFull}`;
    }

    // Pick up to 6 evenly spaced clean viewport frames first (visual-tool-results Priority 1!),
    // followed by fullpage_clean.webp for human inspection
    const pickIdx =
      kfUrls.length <= 6
        ? kfUrls.map((_, i) => i)
        : Array.from(
            new Set(Array.from({ length: 6 }, (_, i) => Math.round((i * (kfUrls.length - 1)) / 5))),
          );
    const pickedKfs = pickIdx.map((i) => kfUrls[i]!);
    const previewFrames = [
      ...pickedKfs.map((k, idx) => ({
        url: k.url,
        label: idx === 0 ? "首屏实景" : `实景关键帧 ${idx + 1}`,
      })),
      ...(fullpageUrl ? [{ url: fullpageUrl, label: "全站零空白长图" }] : []),
    ];

    const fm = parsed.frontmatter;
    const v3 = parsed.v3;
    const summaryZh =
      (typeof fm.aesthetic_summary_zh === "string" && fm.aesthetic_summary_zh.trim()) ||
      v3.aestheticSummary ||
      entry.label;
    const summaryEn =
      (typeof fm.aesthetic_summary === "string" && fm.aesthetic_summary.trim()) || summaryZh;
    const siteName = (typeof fm.name === "string" && fm.name.trim()) || `${entry.label} · v7`;
    const resolvedArchetype =
      entry.status === "portfolio" ? "studio-portfolio" : v3.pageArchetype || entry.archetype;

    const thumbDest = join(SHARED_MEDIA_DIR, `v7-${slug}-thumb.webp`);
    const coverThumbUrl = readyThumbs.has(thumbDest)
      ? `/api/loom/design-systems/media/v7-${slug}-thumb.webp`
      : pickedKfs[0]?.url;

    const siteAsset: DesignSystemAsset = {
      id: siteId,
      name: siteName,
      description: summaryZh,
      descriptionEn: summaryEn,
      source: "curated-v7-full",
      liveUrl: entry.url,
      schemaVersion: "7.0",
      depth: "full",
      granularity: "site",
      pageArchetype: resolvedArchetype,
      ...(v3.sectionBlocks?.length ? { sectionBlocks: v3.sectionBlocks } : {}),
      ...(v3.motionPrimitives?.length ? { motionPrimitives: v3.motionPrimitives } : {}),
      ...(v3.interactionPatterns?.length ? { interactionPatterns: v3.interactionPatterns } : {}),
      aestheticSummary: v3.aestheticSummary || summaryZh,
      modality: "web",
      density: normalizeDensity(fm.density),
      confidence: 0.96,
      tags: Array.from(new Set(v3.tags)).slice(0, 18),
      motionTier: v3.motionTier,
      isPreset: true,
      currentVersionId: "v7-1",
      versionCount: 1,
      versions: [
        {
          versionId: "v7-1",
          createdAt: now,
          note: "v7.0 全量实景关键帧 + 滚动动效探针蒸馏",
          markdown: md,
          tokensCss,
          parsed,
          audit,
        },
      ],
      ...(coverThumbUrl ? { coverImageUrl: coverThumbUrl } : {}),
      ...(pickedKfs.length > 0 ? { previewImages: pickedKfs.map((k) => k.url) } : {}),
      ...(previewFrames.length > 0 ? { previewFrames } : {}),
      markdown: md,
      tokensCss,
      parsed,
      audit,
      createdAt: now,
      updatedAt: now,
    };
    builtAssets.push(siteAsset);
    readySites += 1;

    if (sitesOnly) continue;

    // Slice substantive Acts into reusable section capsules
    const { section1, acts } = parseActs(md);
    for (const act of acts) {
      if (TINY_NAV_ROLE_RE.test(act.role) || act.body.length < 320) continue;
      const kfMatch = act.previewKf ? kfUrls.find((k) => k.file === act.previewKf) : undefined;
      const secCover = kfMatch?.url || pickedKfs[0]?.url;
      const secMd = `---\nschema: "loom.design-system/v7"\nschema_version: "7.0"\ndepth: "full"\ngranularity: "section"\nname: "${siteName.replace(/"/g, '\\"')} · Act ${act.index} (${act.role})"\npage_archetype: "${resolvedArchetype}"\nliveUrl: "${entry.url}"\n---\n\n${section1}\n\n## 2. MODULAR SELF-CONTAINED ACTS\n\n${act.body}\n`;
      const { parsed: secParsed, audit: secAudit } = auditDesignSystemMarkdown(secMd);
      const secAsset: DesignSystemAsset = {
        id: `v7-sec-${slug}-act${act.index}`,
        name: `${siteName} · ${act.role}`,
        description: `${siteName} 单幕区块：${act.role}`,
        source: "curated-v7-section",
        liveUrl: entry.url,
        schemaVersion: "7.0",
        depth: "full",
        granularity: "section",
        parentSpecId: siteId,
        pageArchetype: resolvedArchetype,
        sectionBlocks: [act.role],
        ...(v3.motionPrimitives?.length ? { motionPrimitives: v3.motionPrimitives } : {}),
        aestheticSummary: `${siteName} · ${act.role}`,
        modality: "web",
        density: siteAsset.density,
        confidence: 0.94,
        tags: Array.from(new Set([act.role, ...siteAsset.tags.slice(0, 8)])),
        motionTier: v3.motionTier,
        isPreset: true,
        currentVersionId: "v7-1",
        versionCount: 1,
        versions: [
          {
            versionId: "v7-1",
            createdAt: now,
            note: `v7.0 单幕切片 Act ${act.index}`,
            markdown: secMd,
            tokensCss,
            parsed: secParsed,
            audit: secAudit,
          },
        ],
        ...(secCover ? { coverImageUrl: secCover, previewImages: [secCover] } : {}),
        markdown: secMd,
        tokensCss,
        parsed: secParsed,
        audit: secAudit,
        createdAt: now,
        updatedAt: now,
      };
      builtAssets.push(secAsset);
      sectionsBuilt += 1;
    }
  }

  console.log(
    `V7_INGEST_SUMMARY readySites=${readySites}/${manifest.length} missingMd=${missingMd} auditPassed=${auditPassed}/${readySites} sectionsBuilt=${sectionsBuilt} dryRun=${dryRun} replacePresets=${replacePresets}`,
  );
  if (failures.length > 0) {
    console.log(`FAILURES:\n${failures.slice(0, 20).join("\n")}`);
  }

  if (dryRun) return;

  // Preserve all user-created custom assets (isPreset === false), and in --append mode also preserve existing v7-* not being overwritten
  const incomingIds = new Set(builtAssets.map((a) => a.id));
  const keptAssets: DesignSystemAsset[] = [];
  for (const fn of readdirSync(itemsDir)) {
    if (!fn.endsWith(".json")) continue;
    const abs = join(itemsDir, fn);
    const existing = JSON.parse(readFileSync(abs, "utf8")) as DesignSystemAsset;
    if (!existing.isPreset) {
      keptAssets.push(existing);
    } else if (appendMode) {
      if (!incomingIds.has(existing.id)) {
        keptAssets.push(existing);
      }
    } else if (replacePresets) {
      unlinkSync(abs);
    } else if (!existing.id.startsWith("v7-")) {
      keptAssets.push(existing);
    }
  }

  const finalAssets = [...keptAssets, ...builtAssets];
  for (const asset of builtAssets) {
    writeFileSync(join(itemsDir, `${asset.id}.json`), JSON.stringify(asset, null, 2), "utf8");
  }
  const indexData = {
    schemaVersion: 2 as const,
    seededPresets: finalAssets.filter((a) => a.isPreset).map((a) => a.id),
    summaries: finalAssets.map((a) => summarizeAsset(a)),
  };
  writeFileSync(indexPath, JSON.stringify(indexData, null, 2), "utf8");
  console.log(
    `WROTE_CATALOG totalAssets=${finalAssets.length} customKept=${keptAssets.length} v7Written=${builtAssets.length}`,
  );
}

main();
