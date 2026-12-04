#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

const SCAN_DIRS = [
  "apps/web/src",
  "packages/loom-canvas-workbench/src",
  "packages/loom-canvas-host/src",
  "packages/loom-workbench-ui/src",
];

const EXEMPT_FILES = new Set([
  "packages/ui-web/src/components/ui/error-states.tsx",
  "packages/loom-canvas-workbench/src/workbench/CanvasFailedState.tsx",
  "packages/loom-canvas-workbench/src/workbench/CanvasErrorNotice.tsx",
]);

const CHECKS = [
  {
    id: "no-red-alert-box",
    message:
      'Use <FailureStateCard> or <InlineFieldError> instead of hand-rolled role="alert" red boxes.',
    regex:
      /role=["']alert["'][^>]{0,220}(?:bg-destructive|bg-red-|border-destructive|border-red-)|(?:bg-destructive|bg-red-|border-destructive|border-red-)[^>]{0,220}role=["']alert["']/g,
  },
  {
    id: "no-canvas-error-notice",
    message: "Use <CanvasFailedState> instead of deprecated <CanvasErrorNotice>.",
    regex: /<CanvasErrorNotice\b/g,
  },
  {
    id: "no-web-window-alert",
    message: "Use dispatchLoomToast() / toast.error() instead of blocking window.alert().",
    regex: /\bwindow\.alert\(/g,
  },
];

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__tests__") continue;
      walk(full, out);
    } else if (
      entry.isFile() &&
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
}

const files = [];
for (const dir of SCAN_DIRS) {
  walk(path.join(ROOT, dir), files);
}

const violations = [];
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  if (EXEMPT_FILES.has(rel)) continue;
  const content = fs.readFileSync(file, "utf8");
  for (const check of CHECKS) {
    check.regex.lastIndex = 0;
    const match = check.regex.exec(content);
    if (match) {
      const line = content.slice(0, match.index).split("\n").length;
      violations.push({ rel, line, id: check.id, message: check.message });
    }
  }
}

if (violations.length > 0) {
  console.error(`Error UI guardrail failed with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  - ${v.rel}:${v.line} [${v.id}] ${v.message}`);
  }
  process.exit(1);
}

console.log(`Error UI guardrail passed (${files.length} files scanned, 0 violations).`);
