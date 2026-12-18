import { createHash } from "node:crypto";

// Only literal, skill-local text references. A link to another skill is not a dependency.
export function officialSkillReferences(markdown: string): string[] {
  const paths = markdown.matchAll(
    /(?:^|[^\w./-])(?:\.\/|\{baseDir\}\/)?(references\/(?:[\w-]+\/)*[\w.-]+\.(?:mdx?|txt|json|ya?ml|csv))\b/gi,
  );
  return [...new Set(Array.from(paths, (match) => match[1]!))];
}

export function officialSkillFilesPath(slug: string, markdown: string) {
  const version = createHash("sha256").update(markdown.trim()).digest("hex");
  return `md/${slug}.${version}.json`;
}
