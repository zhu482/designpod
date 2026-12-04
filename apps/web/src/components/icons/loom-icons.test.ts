import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LOOM_ICON_STROKE_WIDTH, LOOM_SEMANTIC_ICONS } from "./loom-icons";

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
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
  "LoaderCircle",
  "SquarePen",
  "XIcon",
  "CheckIcon",
  "PlusIcon",
  "SearchIcon",
  "ChevronDownIcon",
  "ChevronRightIcon",
  "ChevronLeftIcon",
  "ChevronUpIcon",
] as const;

describe("Loom Web unified Lucide icon system guard", () => {
  const webSrcRoot = path.resolve(import.meta.dirname, "../..");

  it("locks canonical stroke width to 1.75 and exports valid semantic icons", () => {
    expect(LOOM_ICON_STROKE_WIDTH).toBe(1.75);
    for (const [key, icon] of Object.entries(LOOM_SEMANTIC_ICONS)) {
      expect(icon, `semantic icon '${key}' should be defined`).toBeDefined();
    }
  });

  it("enforces single icon library (lucide-react) and bans duplicate-concept Lucide aliases in apps/web/src", () => {
    const files = walkSourceFiles(webSrcRoot);
    const foreignLibViolations: string[] = [];
    const conflictIconViolations: string[] = [];

    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const rel = path.relative(webSrcRoot, file);
      if (/from\s+["'](?:@phosphor-icons|@tabler\/icons|@heroicons|react-icons)/.test(src)) {
        foreignLibViolations.push(rel);
      }
      for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^{}]*)\}\s*from\s*["']lucide-react["']/g)) {
        for (const raw of m[1].split(",").map((s) => s.trim()).filter(Boolean)) {
          const orig = raw.replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim() ?? "";
          if ((DISALLOWED_CONFLICT_ICONS as readonly string[]).includes(orig)) {
            conflictIconViolations.push(`${rel}: ${orig}`);
          }
        }
      }
    }

    expect(foreignLibViolations).toEqual([]);
    expect(conflictIconViolations).toEqual([]);
  });
});
