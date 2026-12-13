import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Locates and caches files owned by the `dp-poster-design` skill (craft rules, ideation protocol,
 * case library) so the skill folder stays the single source of truth for the poster pipeline.
 * Every loader degrades to `undefined` / `[]` when the skill folder is not shipped alongside the code.
 */

const DESIGN_SKILL = "dp-poster-design";
const REVIEW_SKILL = "dp-poster-review";

export const POSTER_SKILL_FILES = {
  craftCore: join("references", "poster-craft-core.md"),
  ideation: join("references", "ideation.md"),
  caseLibrary: join("references", "case-library", "cases.jsonl"),
  reviewRubric: join("references", "poster-review-rubric.md"),
} as const;

const skillRootCache = new Map<string, string | null>();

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

const textCache = new Map<string, { readonly mtimeMs: number; readonly content: string }>();

function readSkillText(skill: string, relPath: string, startDir?: string): string | undefined {
  const root = findSkillRoot(skill, startDir);
  if (!root) return undefined;
  const abs = join(root, relPath);
  try {
    const stat = statSync(abs);
    const key = abs;
    const hit = textCache.get(key);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.content;
    const content = readFileSync(abs, "utf8").trim();
    if (!content) return undefined;
    textCache.set(key, { mtimeMs: stat.mtimeMs, content });
    return content;
  } catch {
    return undefined;
  }
}

export function readPosterSkillText(relPath: string, startDir?: string): string | undefined {
  return readSkillText(DESIGN_SKILL, relPath, startDir);
}

export function readPosterReviewText(relPath: string, startDir?: string): string | undefined {
  return readSkillText(REVIEW_SKILL, relPath, startDir);
}

/** Visual-mechanism taxonomy used by the case library (see `case-library/README.md`). */
export type PosterCaseDevice =
  | "replacement"
  | "figure_ground"
  | "visual_pun"
  | "scale_distortion"
  | "literalization"
  | "partial_reveal"
  | "extreme_situation"
  | "consequence"
  | "juxtaposition"
  | "subtraction"
  | "medium_interaction"
  | "material_swap"
  | "none";

export interface PosterCase {
  readonly id: string;
  readonly tier: "A" | "B" | "C";
  readonly quality: number;
  readonly posterTransfer: number;
  readonly device: PosterCaseDevice;
  readonly stealVisual: string;
  readonly themes: readonly string[];
  readonly industry: string;
}

let caseCache: { readonly mtimeMs: number; readonly cases: readonly PosterCase[] } | undefined;

export function parsePosterCaseLines(raw: string): PosterCase[] {
  const out: PosterCase[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as Record<string, unknown>;
      const tier = row.tier;
      if (typeof row.id !== "string" || (tier !== "A" && tier !== "B" && tier !== "C")) continue;
      const stealVisual = typeof row.steal_visual_zh === "string" ? row.steal_visual_zh.trim() : "";
      if (!stealVisual) continue;
      out.push({
        id: row.id,
        tier,
        quality: typeof row.quality === "number" ? row.quality : 0,
        posterTransfer: typeof row.poster_transfer === "number" ? row.poster_transfer : 0,
        device: (typeof row.device === "string" ? row.device : "none") as PosterCaseDevice,
        stealVisual,
        themes: Array.isArray(row.themes_zh)
          ? row.themes_zh.filter((t): t is string => typeof t === "string")
          : [],
        industry: typeof row.industry === "string" ? row.industry : "",
      });
    } catch {
      // Skip malformed line, keep the rest of the library usable.
    }
  }
  return out;
}

export function loadPosterCaseLibrary(startDir?: string): readonly PosterCase[] {
  const root = findSkillRoot(DESIGN_SKILL, startDir);
  if (!root) return [];
  const abs = join(root, POSTER_SKILL_FILES.caseLibrary);
  try {
    const stat = statSync(abs);
    if (!startDir && caseCache && caseCache.mtimeMs === stat.mtimeMs) return caseCache.cases;
    const cases = parsePosterCaseLines(readFileSync(abs, "utf8"));
    if (!startDir) caseCache = { mtimeMs: stat.mtimeMs, cases };
    return cases;
  } catch {
    return [];
  }
}
