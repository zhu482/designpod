import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Locates and caches the P0 review rubric owned by `dp-poster-review` so the skill folder
 * stays the single source of truth for objective post-generation defect screening.
 * Degrades cleanly to `undefined` when the skill folder is not shipped alongside the code.
 */

const REVIEW_SKILL = "dp-poster-review";

export const POSTER_SKILL_FILES = {
  reviewRubric: join("references", "poster-review-rubric.md"),
} as const;

const skillRootCache = new Map<string, string | null>();
const textCache = new Map<string, { readonly mtimeMs: number; readonly content: string }>();

function findSkillRoot(skill: string, startDir?: string): string | undefined {
  if (!startDir && skillRootCache.has(skill)) return skillRootCache.get(skill) ?? undefined;
  const starts = startDir ? [startDir] : [dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of starts) {
    let cur = resolve(start);
    for (let i = 0; i < 9; i += 1) {
      const candidate = join(cur, "skills", skill);
      if (existsSync(candidate)) {
        if (!startDir) skillRootCache.set(skill, candidate);
        return candidate;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  if (!startDir) skillRootCache.set(skill, null);
  return undefined;
}

export function readPosterReviewText(relPath: string, startDir?: string): string | undefined {
  const root = findSkillRoot(REVIEW_SKILL, startDir);
  if (!root) return undefined;
  const abs = join(root, relPath);
  try {
    const stat = statSync(abs);
    const hit = textCache.get(abs);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.content;
    const content = readFileSync(abs, "utf8").trim();
    if (!content) return undefined;
    textCache.set(abs, { mtimeMs: stat.mtimeMs, content });
    return content;
  } catch {
    return undefined;
  }
}
