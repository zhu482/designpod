import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DESIGNPOD_ICON_STROKE_WIDTH, DESIGNPOD_SEMANTIC_ICONS } from "./loom-icons";

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const DISALLOWED_CONFLICT_ICONS = [
  "MoreHorizontal",
  "AlertTriangle",
  "AlertCircle",
  "CheckCircle2",
  "Loader2",
  "SquarePen",
  "XIcon",
  "CheckIcon",
  "PlusIcon",
  "SearchIcon",
  "ChevronDownIcon",
  "ChevronRightIcon",
  "ChevronLeftIcon",
  "ChevronUpIcon",
  "CircleCheckIcon",
  "InfoIcon",
  "Loader2Icon",
  "OctagonXIcon",
  "TriangleAlertIcon",
] as const;

const UI_PACKAGE_ROOTS = [
  "apps/web/src",
  "packages/loom-canvas-workbench/src",
  "packages/loom-canvas-host/src",
  "packages/loom-workbench-ui/src",
  "packages/chat-ui/src",
  "packages/ui-web/src",
] as const;

describe("Loom product-wide unified Lucide icon system guard", () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../../../..");

  it("locks canonical stroke width to 1.75 and exports valid semantic icons", () => {
    expect(DESIGNPOD_ICON_STROKE_WIDTH).toBe(1.75);
    for (const [key, icon] of Object.entries(DESIGNPOD_SEMANTIC_ICONS)) {
      expect(icon, `semantic icon '${key}' should be defined`).toBeDefined();
    }
  });

  it("enforces single icon library (lucide-react), bans duplicate aliases, and locks strokeWidth to 1.75 across all UI packages", () => {
    const foreignLibViolations: string[] = [];
    const conflictIconViolations: string[] = [];
    const strokeWidthViolations: string[] = [];
    const nonCanonicalStrokeRe = /strokeWidth=\{(?!1\.75\b)(?:1(?:\.\d+)?|2(?:\.\d+)?)\}/g;

    for (const rootRel of UI_PACKAGE_ROOTS) {
      const files = walkSourceFiles(path.join(repoRoot, rootRel));
      for (const file of files) {
        const src = fs.readFileSync(file, "utf8");
        const rel = path.relative(repoRoot, file);

        if (
          /from\s+["'](?:@phosphor-icons|@tabler\/icons|@heroicons|react-icons|@radix-ui\/react-icons)/.test(
            src,
          )
        ) {
          foreignLibViolations.push(rel);
        }

        for (const m of src.matchAll(
          /import\s+(?:type\s+)?\{([^{}]*)\}\s*from\s*["']lucide-react["']/g,
        )) {
          for (const raw of (m[1] ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)) {
            const orig =
              raw
                .replace(/^type\s+/, "")
                .split(/\s+as\s+/)[0]
                ?.trim() ?? "";
            if ((DISALLOWED_CONFLICT_ICONS as readonly string[]).includes(orig)) {
              conflictIconViolations.push(`${rel}: ${orig}`);
            }
          }
        }

        if (file.endsWith(".tsx")) {
          for (const m of src.matchAll(nonCanonicalStrokeRe)) {
            const offset = m.index ?? 0;
            const before = src.slice(Math.max(0, offset - 400), offset);
            const lastOpen = before.lastIndexOf("<");
            const tagSlice = lastOpen >= 0 ? before.slice(lastOpen) : "";
            const tagMatch = /^<([A-Za-z][A-Za-z0-9._-]*)\b/.exec(tagSlice);
            const tag = tagMatch?.[1] ?? "";
            if (/^[A-Z]/.test(tag)) {
              const lineNo = src.slice(0, offset).split("\n").length;
              strokeWidthViolations.push(`${rel}:${lineNo} <${tag} ${m[0]}>`);
            }
          }
        }
      }
    }

    expect(foreignLibViolations).toEqual([]);
    expect(conflictIconViolations).toEqual([]);
    expect(strokeWidthViolations).toEqual([]);
  });
});
