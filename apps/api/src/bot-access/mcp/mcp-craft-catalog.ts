import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface CraftSkillEntry {
  readonly id: string;
  readonly hasSkillDoc: boolean;
  readonly references: readonly string[];
  readonly hasPrimitivesCss: boolean;
}

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]{1,128}$/;

/** Resolves the repository or packaged `skills/` root holding DesignPod's built-in craft handbooks. */
export function resolveDesignPodSkillsRoot(): string | null {
  const candidates = [
    resolve(import.meta.dirname, "../../../../../skills"),
    resolve(process.cwd(), "skills"),
    resolve(process.cwd(), "../../skills"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "dp-web-design", "SKILL.md"))) {
      return dir;
    }
  }
  return null;
}

export function listCraftSkills(): readonly CraftSkillEntry[] {
  const root = resolveDesignPodSkillsRoot();
  if (!root) return [];
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("dp-"))
    .map((entry) => entry.name)
    .sort();

  return dirs.map((id) => {
    const skillDir = join(root, id);
    const refsDir = join(skillDir, "references");
    const references = existsSync(refsDir)
      ? readdirSync(refsDir, { withFileTypes: true })
          .filter((e) => e.isFile() && e.name.endsWith(".md"))
          .map((e) => e.name)
          .sort()
      : [];
    return {
      id,
      hasSkillDoc: existsSync(join(skillDir, "SKILL.md")),
      references,
      hasPrimitivesCss: existsSync(join(skillDir, "components", "primitives.css")),
    };
  });
}

export function readCraftSkillMarkdown(skillId: string): string | null {
  const cleanId = skillId.trim();
  if (!SAFE_SEGMENT.test(cleanId) || !cleanId.startsWith("dp-")) return null;
  const root = resolveDesignPodSkillsRoot();
  if (!root) return null;
  const target = join(root, cleanId, "SKILL.md");
  if (!existsSync(target)) return null;
  return readFileSync(target, "utf8");
}

export function readCraftReferenceMarkdown(skillId: string, refFile: string): string | null {
  const cleanId = skillId.trim();
  const rawRef = refFile.trim();
  const normalizedRef = rawRef.endsWith(".md") ? rawRef : `${rawRef}.md`;
  if (
    !SAFE_SEGMENT.test(cleanId) ||
    !cleanId.startsWith("dp-") ||
    !SAFE_SEGMENT.test(normalizedRef) ||
    basename(normalizedRef) !== normalizedRef
  ) {
    return null;
  }
  const root = resolveDesignPodSkillsRoot();
  if (!root) return null;
  const target = join(root, cleanId, "references", normalizedRef);
  if (!existsSync(target)) return null;
  return readFileSync(target, "utf8");
}

export function readAppPrimitivesCss(): string | null {
  const root = resolveDesignPodSkillsRoot();
  if (!root) return null;
  const target = join(root, "dp-app-design", "components", "primitives.css");
  if (!existsSync(target)) return null;
  return readFileSync(target, "utf8");
}
