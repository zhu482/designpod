#!/usr/bin/env node
/**
 * Validates every item under `resources/inspiration/motion/items/<id>/`
 * against the DesignPod Motion Library contract and writes the lightweight
 * search index `resources/inspiration/motion/index.json`.
 *
 * Usage:
 *   node scripts/motion-library/build-index.mjs          # validate & rebuild index.json
 *   node scripts/motion-library/build-index.mjs --check  # validate only, fail if index.json is stale
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MOTION_ROOT = path.join(REPO_ROOT, "resources/inspiration/motion");
const ITEMS_DIR = path.join(MOTION_ROOT, "items");
const INDEX_PATH = path.join(MOTION_ROOT, "index.json");

const VALID_CATEGORIES = new Set([
  "typography",
  "media-showcase",
  "transitions",
  "surfaces-optics",
  "data-callouts",
  "camera-spatial",
  "interactions",
]);
const VALID_MEDIUMS = new Set(["web", "slides", "video", "app"]);
const VALID_DRIVERS = new Set(["timeline", "scroll", "pointer", "click"]);
const VALID_PLACEMENTS = new Set([
  "hero",
  "section",
  "card",
  "nav",
  "modal",
  "control",
  "inline",
  "full-bleed",
]);
const VALID_INTENTS = new Set([
  "reveal",
  "compare",
  "morph",
  "navigate",
  "feedback",
  "showcase",
  "callout",
  "scroll-story",
  "reorder",
]);
const VALID_ASSETS = new Set([
  "none",
  "single-image",
  "multi-image",
  "cutout-png",
  "dual-aligned-image",
  "data-series",
  "video-frames",
]);
const VALID_FEELS = new Set(["heavy", "crisp", "smooth", "fluid", "light"]);
const VALID_RISK_TIERS = new Set(["safe", "conditional", "gated"]);
const VALID_ENGINES = new Set([
  "css",
  "vanilla-js",
  "vanilla-svg",
  "canvas-2d",
  "gsap",
  "webgl-ogl",
  "threejs",
]);
const ID_RE = /^mb-[a-z0-9-]+$/;

function fail(errors) {
  for (const err of errors) {
    console.error(`[motion-library] ERROR: ${err}`);
  }
  process.exit(1);
}

function validateEnumArray(arr, allowed, label, errors) {
  if (!Array.isArray(arr) || arr.length === 0) {
    errors.push(`${label} must be a non-empty array`);
    return;
  }
  for (const val of arr) {
    if (typeof val !== "string" || !allowed.has(val)) {
      errors.push(`${label} contains invalid value "${String(val)}"`);
    }
  }
}

function validateTemplateSource(itemId, templateHtml, errors) {
  if (!templateHtml.trim()) {
    errors.push(`${itemId}: template.html is empty`);
    return;
  }
  const styleBlocks = templateHtml.match(/<style[\s\S]*?<\/style>/gi) ?? [];
  let hasReducedMotionGuard = false;
  for (const block of styleBlocks) {
    const cleaned = block.replace(/\/\*[\s\S]*?\*\//g, "").replace(/url\([^)]*\)/g, "");
    if (/transition\s*:\s*all\b/i.test(cleaned)) {
      errors.push(`${itemId}: template.html <style> uses forbidden "transition: all"`);
    }
    const hexMatch = cleaned.match(/#[0-9a-fA-F]{3,8}\b/);
    if (hexMatch) {
      errors.push(
        `${itemId}: template.html <style> contains hardcoded hex "${hexMatch[0]}" (must bind DESIGN.md CSS variables)`,
      );
    }
    if (/@media[^{]*prefers-reduced-motion\s*:\s*reduce/i.test(cleaned)) {
      hasReducedMotionGuard = true;
    }
  }
  if (!hasReducedMotionGuard) {
    errors.push(
      `${itemId}: template.html is missing @media (prefers-reduced-motion: reduce) guard`,
    );
  }
}

function main() {
  const checkOnly = process.argv.includes("--check");
  const validateDirIdx = process.argv.indexOf("--validate-dir");
  const customItemsDir =
    validateDirIdx !== -1 && process.argv[validateDirIdx + 1]
      ? path.resolve(process.argv[validateDirIdx + 1])
      : null;
  const targetItemsDir = customItemsDir ?? ITEMS_DIR;
  const errors = [];

  if (!fs.existsSync(targetItemsDir)) {
    fail([`Items directory not found: ${targetItemsDir}`]);
  }

  const dirs = fs
    .readdirSync(targetItemsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const seenIds = new Set();
  const entries = [];

  for (const dirName of dirs) {
    const itemDir = path.join(targetItemsDir, dirName);
    const metaPath = path.join(itemDir, "meta.json");
    if (!fs.existsSync(metaPath)) {
      errors.push(`${dirName}: missing meta.json`);
      continue;
    }

    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch (err) {
      errors.push(`${dirName}: invalid JSON in meta.json (${err.message})`);
      continue;
    }

    if (typeof meta.id !== "string" || !ID_RE.test(meta.id)) {
      errors.push(`${dirName}: id must match ${ID_RE}`);
    } else if (meta.id !== dirName) {
      errors.push(`${dirName}: meta.id "${meta.id}" must match folder name "${dirName}"`);
    } else if (seenIds.has(meta.id)) {
      errors.push(`${dirName}: duplicate id "${meta.id}"`);
    } else {
      seenIds.add(meta.id);
    }

    if (typeof meta.name !== "string" || meta.name.trim().length < 2) {
      errors.push(`${dirName}: name is required`);
    }
    if (!VALID_CATEGORIES.has(meta.category)) {
      errors.push(`${dirName}: invalid category "${String(meta.category)}"`);
    }
    validateEnumArray(meta.mediums, VALID_MEDIUMS, `${dirName}.mediums`, errors);
    validateEnumArray(meta.drivers, VALID_DRIVERS, `${dirName}.drivers`, errors);
    if (meta.placements !== undefined) {
      validateEnumArray(meta.placements, VALID_PLACEMENTS, `${dirName}.placements`, errors);
    }
    if (meta.intents !== undefined) {
      validateEnumArray(meta.intents, VALID_INTENTS, `${dirName}.intents`, errors);
    }
    validateEnumArray(meta.requires_assets, VALID_ASSETS, `${dirName}.requires_assets`, errors);
    if (!VALID_FEELS.has(meta.feel)) {
      errors.push(`${dirName}: invalid feel "${String(meta.feel)}"`);
    }
    if (
      typeof meta.quality_score !== "number" ||
      meta.quality_score < 1 ||
      meta.quality_score > 10
    ) {
      errors.push(`${dirName}: quality_score must be a number between 1 and 10`);
    }
    if (!VALID_RISK_TIERS.has(meta.risk_tier)) {
      errors.push(`${dirName}: invalid risk_tier "${String(meta.risk_tier)}"`);
    }
    if (typeof meta.summary !== "string" || meta.summary.trim().length < 10) {
      errors.push(`${dirName}: summary must be >= 10 chars`);
    }
    if (!meta.runtime || !VALID_ENGINES.has(meta.runtime.engine)) {
      errors.push(`${dirName}: invalid runtime.engine`);
    }
    if (!Array.isArray(meta.tokens_contract) || meta.tokens_contract.length < 2) {
      errors.push(`${dirName}: tokens_contract must list at least 2 CSS variables`);
    }

    const templateRel = meta.files?.template;
    if (typeof templateRel !== "string" || !templateRel) {
      errors.push(`${dirName}: files.template is required`);
    } else {
      const templatePath = path.resolve(itemDir, templateRel);
      if (!templatePath.startsWith(itemDir + path.sep) || !fs.existsSync(templatePath)) {
        errors.push(`${dirName}: template file missing or out of bounds (${templateRel})`);
      } else {
        const html = fs.readFileSync(templatePath, "utf8");
        validateTemplateSource(dirName, html, errors);
        if (meta.runtime?.supports_progress_t && !html.includes("setProgress")) {
          errors.push(
            `${dirName}: runtime.supports_progress_t is true, but template.html does not expose setProgress`,
          );
        }
      }
    }

    entries.push({
      id: meta.id,
      name: meta.name,
      ...(meta.name_en ? { name_en: meta.name_en } : {}),
      category: meta.category,
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      mediums: meta.mediums,
      drivers: meta.drivers,
      placements: Array.isArray(meta.placements) ? meta.placements : [],
      intents: Array.isArray(meta.intents) ? meta.intents : [],
      requires_assets: meta.requires_assets,
      feel: meta.feel,
      quality_score: meta.quality_score,
      risk_tier: meta.risk_tier,
      summary: meta.summary,
      use_when: Array.isArray(meta.use_when) ? meta.use_when : [],
      engine: meta.runtime?.engine ?? "vanilla-js",
      dependencies: Array.isArray(meta.runtime?.dependencies) ? meta.runtime.dependencies : [],
      supports_progress_t: Boolean(meta.runtime?.supports_progress_t),
      slot_keys: Array.isArray(meta.slots) ? meta.slots.map((s) => s.key) : [],
      ...(meta.media?.poster ? { poster: `items/${meta.id}/${meta.media.poster}` } : {}),
      ...(meta.media?.preview ? { preview: `items/${meta.id}/${meta.media.preview}` } : {}),
    });
  }

  if (errors.length > 0) {
    fail(errors);
  }

  if (customItemsDir) {
    console.log(`[motion-library] OK (${entries.length} items validated in ${customItemsDir})`);
    return;
  }

  const payload = {
    version: "1.0.0",
    total: entries.length,
    categories: Array.from(VALID_CATEGORIES),
    items: entries,
  };
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;

  if (checkOnly) {
    const existing = fs.existsSync(INDEX_PATH) ? fs.readFileSync(INDEX_PATH, "utf8") : "";
    if (existing !== serialized) {
      fail([`index.json is out of date. Run: node scripts/motion-library/build-index.mjs`]);
    }
    console.log(`[motion-library] OK (${entries.length} items validated, index.json up to date)`);
    return;
  }

  fs.writeFileSync(INDEX_PATH, serialized, "utf8");
  console.log(
    `[motion-library] Built index.json (${entries.length} items across ${new Set(entries.map((e) => e.category)).size} categories)`,
  );
}

main();
