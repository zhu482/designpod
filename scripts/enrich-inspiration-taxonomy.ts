#!/usr/bin/env tsx
/**
 * Unified Asset Taxonomy v1 — Agent-Native Incremental Batch Prep, Apply & Validation Gate
 *
 * Single Source of Truth: `packages/loom-contracts/src/asset-taxonomy.ts`
 * Zero external API keys (no Ark, no local GEMINI_* env vars). Multimodal tagging runs
 * directly via Antigravity's built-in Flash workflow against locally staged batch images.
 *
 * Modes:
 *   1. `--validate-only` [--strict-taxonomy]
 *      Audits coverage & strict enum compliance. Exits non-zero if any tagged item is invalid,
 *      or (with `--strict-taxonomy`) if any item lacks `taxonomyVersion === 1`.
 *
 *   2. `--prepare-batch --out-dir <dir>` [--limit N] [--concurrency N] [--force]
 *      Selects untagged items, downloads images (R2 mirror first, thumbnailUrl fallback),
 *      saves them into `<dir>/images/`, and emits `<dir>/manifest.json` + `<dir>/prompt-spec.txt`
 *      generated directly from `@designpod/canvas-contracts/asset-taxonomy`.
 *
 *   3. `--apply-batch <results.json>` [--dry-run]
 *      Reads `{ items: [{ id, taxonomy }] }` produced by the multimodal workflow, normalizes &
 *      validates every item strictly against v1 enums, upgrades boilerplate descriptions to
 *      `visualSummary`, and atomically saves the updated catalog JSON.
 *
 * Usage:
 *   npx tsx scripts/enrich-inspiration-taxonomy.ts --kind brand --validate-only
 *   npx tsx scripts/enrich-inspiration-taxonomy.ts --kind brand --prepare-batch --out-dir /tmp/batch --limit 50
 *   npx tsx scripts/enrich-inspiration-taxonomy.ts --kind brand --apply-batch /tmp/batch/results.json
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildTaxonomyPromptSpec,
  normalizeAestheticScore,
  normalizeBrandAssetTaxonomy,
  normalizeDatavizAssetTaxonomy,
  normalizeWebAssetTaxonomy,
  UNIFIED_ASSET_TAXONOMY_VERSION,
  validateBrandAssetTaxonomy,
  validateDatavizAssetTaxonomy,
  validateWebAssetTaxonomy,
} from "../packages/loom-contracts/src/asset-taxonomy.js";

type CatalogKind = "web" | "brand" | "dataviz";

interface CatalogItem extends Record<string, unknown> {
  id: string;
  title?: string;
  description?: string;
  descriptionEn?: string;
  category?: string;
  industry?: string;
  scope?: string;
  platform?: string;
  styles?: string[];
  tags?: string[];
  thumbnailUrl?: string;
  imagePath?: string;
  liveUrl?: string;
  taxonomy?: Record<string, unknown>;
}

interface CatalogFile extends Record<string, unknown> {
  items: CatalogItem[];
}

interface PreparedBatchItem {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly industry?: string;
  readonly scope?: string;
  readonly platform?: string;
  readonly liveUrl?: string;
  readonly localImagePath: string;
}

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_INPUTS: Record<CatalogKind, string> = {
  web: path.join(
    REPO_ROOT,
    "data",
    "loom-engine",
    "loom-inspiration",
    "web-inspiration",
    "web-inspiration.json",
  ),
  brand: path.join(
    REPO_ROOT,
    "data",
    "loom-engine",
    "loom-inspiration",
    "brand-inspiration",
    "brand-inspiration.json",
  ),
  dataviz: path.join(
    REPO_ROOT,
    "data",
    "loom-engine",
    "loom-inspiration",
    "dataviz-inspiration",
    "dataviz-inspiration.json",
  ),
};
const DEFAULT_CDN_BASE = "https://assets.bezier.top";

const BOILERPLATE_DESC_RE =
  /(?:精选整站灵感|精选模块灵感|Siteinspire\s+.+整站灵感|screenshot$|^$)/i;

function parseArgs() {
  const args = process.argv.slice(2);
  let kind: CatalogKind = "web";
  let inputPath: string | null = null;
  let limit: number | null = null;
  let concurrency = 8;
  let force = false;
  let dryRun = false;
  let validateOnly = false;
  let strictTaxonomy = false;
  let prepareBatch = false;
  let outDir: string | null = null;
  let applyBatchPath: string | null = null;
  let curationScoresPath: string | null = null;
  let minScore: number | null = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--kind" && args[i + 1]) {
      const val = args[++i]!.trim().toLowerCase();
      if (val !== "web" && val !== "brand" && val !== "dataviz") {
        throw new Error(`Invalid --kind "${val}" (expected "web", "brand", or "dataviz")`);
      }
      kind = val;
    } else if (a === "--input" && args[i + 1]) {
      inputPath = path.resolve(args[++i]!);
    } else if (a === "--limit" && args[i + 1]) {
      limit = Math.max(1, Number(args[++i]!) || 0) || null;
    } else if (a === "--concurrency" && args[i + 1]) {
      concurrency = Math.max(1, Math.min(24, Number(args[++i]!) || 8));
    } else if (a === "--force") {
      force = true;
    } else if (a === "--dry-run") {
      dryRun = true;
    } else if (a === "--validate-only") {
      validateOnly = true;
    } else if (a === "--strict-taxonomy") {
      strictTaxonomy = true;
    } else if (a === "--prepare-batch") {
      prepareBatch = true;
    } else if (a === "--out-dir" && args[i + 1]) {
      outDir = path.resolve(args[++i]!);
    } else if (a === "--apply-batch" && args[i + 1]) {
      applyBatchPath = path.resolve(args[++i]!);
    } else if (a === "--curation-scores" && args[i + 1]) {
      curationScoresPath = path.resolve(args[++i]!);
    } else if (a === "--min-score" && args[i + 1]) {
      minScore = normalizeAestheticScore(args[++i]!) ?? null;
    }
  }

  return {
    kind,
    inputPath: inputPath ?? DEFAULT_INPUTS[kind],
    limit,
    concurrency,
    force,
    dryRun,
    validateOnly,
    strictTaxonomy,
    prepareBatch,
    outDir,
    applyBatchPath,
    curationScoresPath,
    minScore,
  };
}

function validateCatalog(items: readonly CatalogItem[], kind: CatalogKind, strict: boolean) {
  let tagged = 0;
  let valid = 0;
  let invalid = 0;
  let missing = 0;
  const sampleErrors: string[] = [];

  for (const item of items) {
    if (!item.taxonomy) {
      missing++;
      continue;
    }
    tagged++;
    const result =
      kind === "web"
        ? validateWebAssetTaxonomy(item.taxonomy)
        : kind === "brand"
          ? validateBrandAssetTaxonomy(item.taxonomy)
          : validateDatavizAssetTaxonomy(item.taxonomy);
    if (result.ok) {
      valid++;
    } else {
      invalid++;
      if (sampleErrors.length < 10) {
        sampleErrors.push(`${item.id}: ${result.errors.join("; ")}`);
      }
    }
  }

  const pct = items.length > 0 ? ((valid / items.length) * 100).toFixed(1) : "0.0";
  console.log(
    `[taxonomy-audit:${kind}] total=${items.length} valid=${valid} (${pct}%) tagged=${tagged} invalid=${invalid} missing=${missing}`,
  );
  if (sampleErrors.length > 0) {
    console.error(
      `[taxonomy-audit:${kind}] sample invalid items:\n  - ${sampleErrors.join("\n  - ")}`,
    );
  }

  if (invalid > 0) {
    throw new Error(
      `Taxonomy validation failed: ${invalid} item(s) carry non-standard Unified Taxonomy v${UNIFIED_ASSET_TAXONOMY_VERSION} fields.`,
    );
  }
  if (strict && missing > 0) {
    throw new Error(
      `Strict taxonomy gate failed: ${missing}/${items.length} item(s) have not been tagged to v${UNIFIED_ASSET_TAXONOMY_VERSION} yet.`,
    );
  }
}

function resolveCandidateImageUrls(item: CatalogItem, kind: CatalogKind): string[] {
  const urls: string[] = [];
  if (typeof item.imagePath === "string" && item.imagePath.trim()) {
    const clean = item.imagePath.trim().replace(/^\/+/, "");
    const subdir =
      kind === "web"
        ? "web-inspiration"
        : kind === "brand"
          ? "brand-inspiration"
          : "dataviz-inspiration";
    urls.push(`${DEFAULT_CDN_BASE}/${subdir}/${clean}`);
  }
  if (typeof item.thumbnailUrl === "string" && /^https?:\/\//i.test(item.thumbnailUrl.trim())) {
    const thumb = item.thumbnailUrl.trim();
    if (!urls.includes(thumb)) urls.push(thumb);
  }
  return urls;
}

function extFromMime(ct: string): string {
  if (ct === "image/png") return ".png";
  if (ct === "image/webp") return ".webp";
  if (ct === "image/gif") return ".gif";
  return ".jpg";
}

function safeFileSlug(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
}

async function downloadFirstAvailableImage(
  urls: readonly string[],
): Promise<{ readonly buf: Buffer; readonly ext: string }> {
  let lastError: unknown = new Error("no image url");
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15_000),
        headers: {
          Accept: "image/webp,image/jpeg,image/png,image/*;q=0.8",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ct = (res.headers.get("content-type") || "image/jpeg")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      if (!ct.startsWith("image/")) throw new Error(`non-image content-type: ${ct}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 8 * 1024 * 1024) {
        throw new Error(`invalid image size: ${buf.byteLength}`);
      }
      return { buf, ext: extFromMime(ct) };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function saveCatalogAtomic(filePath: string, catalog: CatalogFile) {
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(catalog, null, 2), "utf8");
  renameSync(tmp, filePath);
}

function loadCurationScoreMap(filePath: string | null): Map<string, number> {
  const map = new Map<string, number>();
  if (!filePath || !existsSync(filePath)) return map;
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      for (const entry of obj.items) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const id =
          typeof rec.id === "string" ? rec.id : typeof rec.raw_id === "string" ? rec.raw_id : "";
        const score = normalizeAestheticScore(rec.score ?? rec.aestheticScore);
        if (id && score !== undefined) map.set(id, score);
      }
      return map;
    }
    const sourceObj =
      obj.scores && typeof obj.scores === "object" && !Array.isArray(obj.scores)
        ? (obj.scores as Record<string, unknown>)
        : obj;
    for (const [id, rawScore] of Object.entries(sourceObj)) {
      const score = normalizeAestheticScore(rawScore);
      if (score !== undefined) map.set(id, score);
    }
  }
  return map;
}

async function runPrepareBatch(
  items: readonly CatalogItem[],
  opts: {
    kind: CatalogKind;
    outDir: string;
    limit: number | null;
    concurrency: number;
    force: boolean;
    curationScores: ReadonlyMap<string, number>;
    minScore: number | null;
  },
) {
  const effectiveMinScore = opts.minScore ?? (opts.curationScores.size > 0 ? 7 : null);
  let skippedByCuration = 0;

  const pending = items.filter((item) => {
    if (effectiveMinScore !== null && opts.curationScores.size > 0) {
      const score = opts.curationScores.get(item.id);
      if (score === undefined || score < effectiveMinScore) {
        skippedByCuration++;
        return false;
      }
    }
    if (opts.force) return true;
    const tax = item.taxonomy;
    if (!tax || tax.taxonomyVersion !== UNIFIED_ASSET_TAXONOMY_VERSION) return true;
    const check =
      opts.kind === "web" ? validateWebAssetTaxonomy(tax) : validateBrandAssetTaxonomy(tax);
    return !check.ok;
  });
  if (skippedByCuration > 0) {
    console.log(
      `[curation-filter:${opts.kind}] skipped=${skippedByCuration} items below minScore=${effectiveMinScore} (kept ${pending.length} pending)`,
    );
  }

  const selected = opts.limit ? pending.slice(0, opts.limit) : pending;
  const imagesDir = path.join(opts.outDir, "images");
  mkdirSync(imagesDir, { recursive: true });

  const prepared: PreparedBatchItem[] = [];
  let cursor = 0;
  let failed = 0;

  const workers = Array.from(
    { length: Math.min(opts.concurrency, Math.max(1, selected.length)) },
    async () => {
      while (cursor < selected.length) {
        const idx = cursor++;
        const item = selected[idx]!;
        const urls = resolveCandidateImageUrls(item, opts.kind);
        if (urls.length === 0) {
          failed++;
          continue;
        }
        try {
          const { buf, ext } = await downloadFirstAvailableImage(urls);
          const localImagePath = path.join(imagesDir, `${safeFileSlug(item.id)}${ext}`);
          writeFileSync(localImagePath, buf);
          prepared.push({
            id: item.id,
            title: String(item.title ?? ""),
            category: String(item.category ?? ""),
            ...(typeof item.industry === "string" && item.industry
              ? { industry: item.industry }
              : {}),
            ...(typeof item.scope === "string" && item.scope ? { scope: item.scope } : {}),
            ...(typeof item.platform === "string" && item.platform
              ? { platform: item.platform }
              : {}),
            ...(typeof item.liveUrl === "string" && item.liveUrl ? { liveUrl: item.liveUrl } : {}),
            localImagePath,
          });
        } catch (err) {
          failed++;
          console.error(
            `[prepare-warn] ${item.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    },
  );
  await Promise.all(workers);

  const promptSpec = buildTaxonomyPromptSpec(opts.kind);
  writeFileSync(path.join(opts.outDir, "prompt-spec.txt"), promptSpec, "utf8");
  writeFileSync(
    path.join(opts.outDir, "manifest.json"),
    JSON.stringify(
      {
        kind: opts.kind,
        taxonomyVersion: UNIFIED_ASSET_TAXONOMY_VERSION,
        totalCatalog: items.length,
        pendingBeforeBatch: pending.length,
        preparedCount: prepared.length,
        failedCount: failed,
        items: prepared,
      },
      null,
      2,
    ),
    "utf8",
  );

  console.log(
    `[prepare-batch:${opts.kind}] pending=${pending.length} staged=${prepared.length} failed=${failed} -> ${opts.outDir}`,
  );
}

function runApplyBatch(
  catalog: CatalogFile,
  inputPath: string,
  opts: {
    kind: CatalogKind;
    resultsPath: string;
    dryRun: boolean;
    strictTaxonomy: boolean;
    curationScores: ReadonlyMap<string, number>;
  },
) {
  if (!existsSync(opts.resultsPath)) {
    throw new Error(`Batch results file not found: ${opts.resultsPath}`);
  }
  const raw = JSON.parse(readFileSync(opts.resultsPath, "utf8")) as {
    items?: Array<{ id?: string; taxonomy?: Record<string, unknown> }>;
  };
  const entries = Array.isArray(raw.items) ? raw.items : [];
  const byId = new Map<string, CatalogItem>(catalog.items.map((it) => [it.id, it]));

  let applied = 0;
  let rejected = 0;

  for (const entry of entries) {
    if (!entry?.id || !entry.taxonomy || typeof entry.taxonomy !== "object") {
      rejected++;
      continue;
    }
    const target = byId.get(entry.id);
    if (!target) {
      rejected++;
      continue;
    }
    const curationScore = opts.curationScores.get(entry.id);
    const enrichedInput =
      curationScore !== undefined
        ? { ...entry.taxonomy, aestheticScore: curationScore }
        : entry.taxonomy;
    const normalized =
      opts.kind === "web"
        ? normalizeWebAssetTaxonomy(enrichedInput, "web")
        : opts.kind === "brand"
          ? normalizeBrandAssetTaxonomy(enrichedInput)
          : normalizeDatavizAssetTaxonomy(enrichedInput, {
              width: typeof target.imageWidth === "number" ? target.imageWidth : undefined,
              height: typeof target.imageHeight === "number" ? target.imageHeight : undefined,
            });
    if (!normalized) {
      rejected++;
      console.error(`[apply-warn] ${entry.id}: normalization returned null`);
      continue;
    }
    const validation =
      opts.kind === "web"
        ? validateWebAssetTaxonomy(normalized)
        : opts.kind === "brand"
          ? validateBrandAssetTaxonomy(normalized)
          : validateDatavizAssetTaxonomy(normalized);
    if (!validation.ok) {
      rejected++;
      console.error(`[apply-warn] ${entry.id}: ${validation.errors.join("; ")}`);
      continue;
    }

    if (opts.dryRun) {
      if (applied < 5) {
        console.log(`\n[dry-run validated ${entry.id}]`, JSON.stringify(normalized, null, 2));
      }
    } else {
      target.taxonomy = normalized as unknown as Record<string, unknown>;
      target.tone = normalized.tone;
      if (
        normalized.visualSummary &&
        (!target.description || BOILERPLATE_DESC_RE.test(target.description.trim()))
      ) {
        target.description = normalized.visualSummary;
      }
      if (
        normalized.visualSummaryEn &&
        (!target.descriptionEn || BOILERPLATE_DESC_RE.test(target.descriptionEn.trim()))
      ) {
        target.descriptionEn = normalized.visualSummaryEn;
      }
    }
    applied++;
  }

  console.log(
    `[apply-batch:${opts.kind}] applied=${applied} rejected=${rejected}${opts.dryRun ? " (DRY-RUN)" : ""}`,
  );
  if (!opts.dryRun && applied > 0) {
    saveCatalogAtomic(inputPath, catalog);
    console.log(`[saved] atomically updated ${applied} items -> ${inputPath}`);
  }
  validateCatalog(catalog.items, opts.kind, opts.strictTaxonomy);
}

async function main() {
  const cfg = parseArgs();
  if (!existsSync(cfg.inputPath)) {
    throw new Error(`Catalog file not found: ${cfg.inputPath}`);
  }

  const catalog = JSON.parse(readFileSync(cfg.inputPath, "utf8")) as CatalogFile;
  const items = Array.isArray(catalog.items) ? catalog.items : [];
  if (items.length === 0) {
    throw new Error(`Catalog contains 0 items: ${cfg.inputPath}`);
  }

  if (cfg.validateOnly) {
    validateCatalog(items, cfg.kind, cfg.strictTaxonomy);
    return;
  }

  const curationScores = loadCurationScoreMap(cfg.curationScoresPath);

  if (cfg.prepareBatch) {
    if (!cfg.outDir) {
      throw new Error("--prepare-batch requires --out-dir <path>");
    }
    await runPrepareBatch(items, {
      kind: cfg.kind,
      outDir: cfg.outDir,
      limit: cfg.limit,
      concurrency: cfg.concurrency,
      force: cfg.force,
      curationScores,
      minScore: cfg.minScore,
    });
    return;
  }

  if (cfg.applyBatchPath) {
    runApplyBatch(catalog, cfg.inputPath, {
      kind: cfg.kind,
      resultsPath: cfg.applyBatchPath,
      dryRun: cfg.dryRun,
      strictTaxonomy: cfg.strictTaxonomy,
      curationScores,
    });
    return;
  }

  throw new Error(
    "Specify one mode: --validate-only | --prepare-batch --out-dir <dir> | --apply-batch <file>",
  );
}

main().catch((err) => {
  console.error(
    `enrich-inspiration-taxonomy failed: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
