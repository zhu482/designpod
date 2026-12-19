#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
/**
 * Syncs Loom Official Visual Skills (`index.json`, compressed preview images,
 * and on-demand `SKILL.md` files) to the shared Cloudflare R2 mirror
 * (`odb-r2:odb-assets/official-skills`, served at
 * `https://assets.bezier.top/official-skills/`).
 *
 * Also maintains the gitignored local authoring copy under
 * `data/loom-engine/official-skills/` so skills can be updated and re-synced
 * anytime without bloating the git repository or desktop bundle.
 *
 * Keep each referenced text file at md/<slug>/references/<path>, next to md/<slug>.md.
 * The published companion JSON is keyed by the main document's hash. Missing references
 * stop staging before the remote sync, so a partial release cannot replace the good copy.
 *
 * Usage:
 *   node scripts/sync-official-skills-cloud.mjs [--dry-run] [--target remote:bucket/dir|host:/dir] [--source-dir path]
 */
import {
  officialSkillFilesPath,
  officialSkillReferences,
} from "../packages/loom-engine/src/official-skill-files.ts";
import { defaultMirrorTarget, syncDirectoryToCloud } from "./cloud/r2-mirror-sync.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_TARGET = defaultMirrorTarget("official-skills");
const DEFAULT_SOURCE_DIR = path.join(REPO_ROOT, "data", "loom-engine", "official-skills");
const LEGACY_PREVIEWS_DIR = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "loom",
  "skills",
  "official",
);
const LEGACY_MD_DIR = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "loom",
  "skills",
  "official-md",
);
const TS_CATALOG_PATH = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "src",
  "lib",
  "loom",
  "loom-official-visual-skills.ts",
);

function parseArgs(argv) {
  let dryRun = false;
  let target = DEFAULT_TARGET;
  let sourceDir = DEFAULT_SOURCE_DIR;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--target" && argv[i + 1]) {
      target = argv[++i];
    } else if (arg === "--source-dir" && argv[i + 1]) {
      sourceDir = path.resolve(argv[++i]);
    }
  }
  return { dryRun, target, sourceDir };
}

function loadSkillsFromTsCatalog(tsPath) {
  const raw = fs.readFileSync(tsPath, "utf8");
  const start = raw.indexOf("= [");
  const end = raw.lastIndexOf("];");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`Could not locate JSON array inside ${tsPath}`);
  }
  return JSON.parse(raw.slice(start + 2, end + 1));
}

function loadCatalogItems(sourceDir) {
  const catalogJsonPath = path.join(sourceDir, "catalog.json");
  if (fs.existsSync(catalogJsonPath)) {
    const parsed = JSON.parse(fs.readFileSync(catalogJsonPath, "utf8"));
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.items)) return parsed.items;
  }
  if (!fs.existsSync(TS_CATALOG_PATH)) {
    throw new Error(`No catalog found at ${catalogJsonPath} or ${TS_CATALOG_PATH}`);
  }
  return loadSkillsFromTsCatalog(TS_CATALOG_PATH);
}

function extractFilename(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  const cleaned = rawPath.split("?")[0].split("#")[0];
  const base = path.basename(cleaned);
  return base && base !== "." && base !== ".." ? base : null;
}

function resolveExistingFile(filename, candidateDirs) {
  for (const dir of candidateDirs) {
    const full = path.join(dir, filename);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return full;
    }
  }
  return null;
}

function copyIfDifferent(src, dest) {
  if (path.resolve(src) === path.resolve(dest)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

async function main() {
  const { dryRun, target, sourceDir } = parseArgs(process.argv.slice(2));
  const rawItems = loadCatalogItems(sourceDir);
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error("Official skills catalog is empty.");
  }

  const authorPreviewsDir = path.join(sourceDir, "previews");
  const authorMdDir = path.join(sourceDir, "md");
  fs.mkdirSync(authorPreviewsDir, { recursive: true });
  fs.mkdirSync(authorMdDir, { recursive: true });

  const previewSearchDirs = [authorPreviewsDir, LEGACY_PREVIEWS_DIR];
  const mdSearchDirs = [authorMdDir, LEGACY_MD_DIR];

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-official-skills-sync-"));
  const stagePreviewsDir = path.join(stageDir, "previews");
  const stageMdDir = path.join(stageDir, "md");
  fs.mkdirSync(stagePreviewsDir, { recursive: true });
  fs.mkdirSync(stageMdDir, { recursive: true });

  try {
    const copiedPreviews = new Set();
    const copiedMds = new Set();
    let previewBytes = 0;
    let mdBytes = 0;
    const missing = [];

    const normalizedItems = rawItems.map((item) => {
      const slug = String(item.slug || item.id || "").trim();
      if (!/^[a-zA-Z0-9._-]{1,128}$/.test(slug)) {
        throw new Error(`Skill entry missing slug/id: ${JSON.stringify(item).slice(0, 120)}`);
      }

      const rawGallery = Array.isArray(item.previewGallery)
        ? item.previewGallery
        : item.previewImage
          ? [item.previewImage]
          : [];
      const galleryFilenames = [];
      for (const entry of rawGallery) {
        const fname = extractFilename(entry);
        if (fname && !galleryFilenames.includes(fname)) {
          galleryFilenames.push(fname);
        }
      }
      const primaryFilename = extractFilename(item.previewImage) ?? galleryFilenames[0] ?? null;
      if (primaryFilename && !galleryFilenames.includes(primaryFilename)) {
        galleryFilenames.unshift(primaryFilename);
      }

      for (const fname of galleryFilenames) {
        if (!copiedPreviews.has(fname)) {
          const found = resolveExistingFile(fname, previewSearchDirs);
          if (!found) {
            missing.push(`preview:${fname}`);
            continue;
          }
          const authorDest = path.join(authorPreviewsDir, fname);
          copyIfDifferent(found, authorDest);
          const stageDest = path.join(stagePreviewsDir, fname);
          fs.copyFileSync(authorDest, stageDest);
          previewBytes += fs.statSync(stageDest).size;
          copiedPreviews.add(fname);
        }
      }

      const mdFilename = `${slug}.md`;
      if (!copiedMds.has(mdFilename)) {
        const foundMd = resolveExistingFile(mdFilename, mdSearchDirs);
        if (!foundMd) {
          missing.push(`md:${mdFilename}`);
        } else {
          const authorMdDest = path.join(authorMdDir, mdFilename);
          copyIfDifferent(foundMd, authorMdDest);
          const stageMdDest = path.join(stageMdDir, mdFilename);
          fs.copyFileSync(authorMdDest, stageMdDest);
          mdBytes += fs.statSync(stageMdDest).size;
          const markdown = fs.readFileSync(authorMdDest, "utf8");
          const paths = officialSkillReferences(markdown);
          if (paths.length) {
            const files = {};
            for (const relative of paths) {
              const file = path.join(authorMdDir, slug, relative);
              if (
                !fs.existsSync(file) ||
                fs.realpathSync(file) !== path.join(fs.realpathSync(authorMdDir), slug, relative) ||
                !fs.statSync(file).isFile()
              ) {
                missing.push(`${slug}/${relative}`);
                continue;
              }
              files[relative] = fs.readFileSync(file, "utf8");
              if (!files[relative].trim()) missing.push(`${slug}/${relative}`);
            }
            fs.writeFileSync(
              path.join(stageDir, officialSkillFilesPath(slug, markdown)),
              JSON.stringify(files),
            );
          }
          copiedMds.add(mdFilename);
        }
      }

      const { contentUrl: _dropContentUrl, ...rest } = item;
      return {
        ...rest,
        ...(primaryFilename ? { previewImage: `previews/${primaryFilename}` } : {}),
        ...(galleryFilenames.length > 0
          ? { previewGallery: galleryFilenames.map((f) => `previews/${f}`) }
          : {}),
        contentPath: `md/${mdFilename}`,
      };
    });

    if (missing.length > 0) {
      throw new Error(
        `Missing ${missing.length} referenced asset(s): ${missing.slice(0, 10).join(", ")}`,
      );
    }

    const manifest = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      totalCount: normalizedItems.length,
      items: normalizedItems,
    };
    const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
    fs.writeFileSync(path.join(stageDir, "index.json"), manifestText, "utf8");
    fs.writeFileSync(path.join(sourceDir, "catalog.json"), manifestText, "utf8");

    const previewMb = (previewBytes / (1024 * 1024)).toFixed(2);
    const mdMb = (mdBytes / (1024 * 1024)).toFixed(2);
    process.stdout.write(
      `Prepared ${normalizedItems.length} official skills (${copiedPreviews.size} previews = ${previewMb} MB, ${copiedMds.size} SKILL.md = ${mdMb} MB)\n`,
    );
    process.stdout.write(`Saved authoring copy at ${sourceDir}\n`);

    if (dryRun) {
      process.stdout.write(`Dry-run complete. Staged at: ${stageDir}\n`);
      return;
    }

    fs.chmodSync(stageDir, 0o755);
    syncDirectoryToCloud(stageDir, target, { deleteExtraneous: true });
    process.stdout.write(`Synced official skills mirror to ${target}\n`);
  } finally {
    if (!dryRun) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  process.stderr.write(
    `sync-official-skills-cloud failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
