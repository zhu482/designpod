#!/usr/bin/env node
/**
 * Wave 2 rebrand readiness audit for DesignPod.
 *
 * Scans git-tracked text files across four buckets without modifying the workspace
 * and cross-checks against currently dirty/untracked files so Wave 2 only runs
 * once parallel branches are cleanly merged.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const jsonOutput = args.has("--json");

const SKIP_FILES = new Set([
  "LICENSE",
  "NOTICE",
  "pnpm-lock.yaml",
  "scripts/rebrand-to-designpod.mjs",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".icns",
  ".svg",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp4",
  ".webm",
  ".mp3",
  ".wav",
  ".wasm",
  ".pdf",
  ".zip",
  ".gz",
  ".fig",
  ".pem",
  ".p12",
  ".sqlite",
  ".db",
]);

const BUCKETS = [
  {
    id: "A",
    title: "User-facing strings (Open DesignBot / residual Rakazo)",
    rules: [
      { name: "Open DesignBot", pattern: /\bOpen DesignBot\b/g },
      { name: "Rakazo (non-attribution)", pattern: /\bRakazo\b/gi },
    ],
  },
  {
    id: "B",
    title: "Workspace package scopes (@opendesignbot/*, @loom/*)",
    rules: [
      { name: "@opendesignbot/", pattern: /@opendesignbot\//g },
      { name: "@loom/", pattern: /@loom\//g },
    ],
  },
  {
    id: "C",
    title: "Technical IDs, protocols & env vars (opendesignbot://, ODB_*, LOOM_*)",
    rules: [
      { name: "opendesignbot://", pattern: /opendesignbot:\/\//g },
      { name: "dev.opendesignbot / dev.odb", pattern: /\bdev\.(?:opendesignbot|odb)\.desktop\b/g },
      { name: "ODB_* env", pattern: /\bODB_[A-Z0-9_]+\b/g },
      { name: "LOOM_* env", pattern: /\bLOOM_[A-Z0-9_]+\b/g },
    ],
  },
  {
    id: "D",
    title: "Internal Loom identifiers (packages/loom-*, /api/loom/*, Loom*)",
    rules: [
      { name: "packages/loom-*", pattern: /packages\/loom-[a-z0-9-]+/g },
      { name: "/api/loom/", pattern: /\/api\/loom\//g },
      { name: "Loom* symbol", pattern: /\bLoom[A-Z][A-Za-z0-9_]*\b/g },
    ],
  },
];

function gitLines(gitArgs) {
  const raw = execFileSync("git", gitArgs, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return raw.split("\n").filter(Boolean);
}

function topPrefix(filePath) {
  const parts = filePath.split("/");
  return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : filePath;
}

const trackedFiles = gitLines(["ls-files"]);
const dirtySet = new Set(
  gitLines(["status", "--porcelain"]).map((line) => line.slice(3).split(" -> ").at(-1) ?? ""),
);

const report = BUCKETS.map((bucket) => ({
  id: bucket.id,
  title: bucket.title,
  files: new Set(),
  dirtyOverlap: new Set(),
  matches: 0,
  byArea: new Map(),
  byRule: Object.fromEntries(bucket.rules.map((r) => [r.name, 0])),
}));

for (const relPath of trackedFiles) {
  if (SKIP_FILES.has(relPath)) continue;
  const ext = path.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) continue;

  let text;
  try {
    text = readFileSync(path.join(root, relPath), "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;

  for (let i = 0; i < BUCKETS.length; i += 1) {
    const bucket = BUCKETS[i];
    const entry = report[i];
    let fileHit = false;
    for (const rule of bucket.rules) {
      // Allow legal Apache-2.0 Rakazo attribution inside root README.md.
      if (relPath === "README.md" && rule.name === "Rakazo (non-attribution)") continue;
      const found = text.match(rule.pattern);
      if (found && found.length > 0) {
        fileHit = true;
        entry.matches += found.length;
        entry.byRule[rule.name] += found.length;
      }
    }
    if (fileHit) {
      entry.files.add(relPath);
      if (dirtySet.has(relPath)) entry.dirtyOverlap.add(relPath);
      const area = topPrefix(relPath);
      entry.byArea.set(area, (entry.byArea.get(area) ?? 0) + 1);
    }
  }
}

const summary = {
  dirtyWorkspaceFiles: dirtySet.size,
  wave2SafeToRun: report.every((b) => b.dirtyOverlap.size === 0),
  buckets: report.map((b) => ({
    id: b.id,
    title: b.title,
    fileCount: b.files.size,
    matchCount: b.matches,
    dirtyOverlapCount: b.dirtyOverlap.size,
    rules: b.byRule,
    topAreas: [...b.byArea.entries()]
      .sort((a, c) => c[1] - a[1])
      .slice(0, 6)
      .map(([area, count]) => ({ area, files: count })),
  })),
};

if (jsonOutput) {
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} else {
  console.log(`DesignPod Wave 2 Readiness Audit (${trackedFiles.length} tracked files)`);
  console.log(
    `Dirty workspace files: ${summary.dirtyWorkspaceFiles} | Wave 2 atomic cutover safe: ${summary.wave2SafeToRun ? "YES" : "NO (wait for parallel work to commit)"}`,
  );
  console.log("");
  for (const b of summary.buckets) {
    console.log(`[Bucket ${b.id}] ${b.title}`);
    console.log(
      `  files: ${b.fileCount} | matches: ${b.matchCount} | dirty overlap: ${b.dirtyOverlapCount}`,
    );
    console.log(
      `  rules: ${Object.entries(b.rules)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")}`,
    );
    console.log(
      `  top areas: ${b.topAreas.map((a) => `${a.area}(${a.files})`).join(", ") || "none"}`,
    );
  }
}
