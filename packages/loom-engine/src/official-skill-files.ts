import { createHash } from "node:crypto";

// Only literal, skill-local text references. A link to another skill is not a dependency.
export function officialSkillReferences(markdown: string): string[] {
  const paths = markdown.matchAll(
    /(?:^|[^\w./-])(?:\.\/|\{baseDir\}\/)?(references\/(?:[\w-]+\/)*[\w.-]+\.(?:mdx?|txt|json|ya?ml|csv))\b/gi,
  );
  const seen = new Set<string>();
  for (const match of paths) {
    const rel = match[1];
    if (!rel) continue;
    if (rel.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
      continue;
    }
    seen.add(rel);
  }
  return [...seen];
}

export function officialSkillFilesPath(slug: string, markdown: string): string {
  const version = createHash("sha256").update(markdown.trim()).digest("hex");
  return `md/${slug}.${version}.json`;
}
