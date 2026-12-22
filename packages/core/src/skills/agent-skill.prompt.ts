import type { SkillCatalogEntry } from "./agent-skill.js";

export function skillCatalogLine(entry: Pick<SkillCatalogEntry, "name" | "description">): string {
  return `- ${entry.name}: ${entry.description}`;
}

export function formatSkillsCatalogInstruction(entries: SkillCatalogEntry[]): string | undefined {
  if (entries.length === 0) return undefined;
  const lines = entries.map(skillCatalogLine).join("\n");
  return [
    "Available skills (reusable how-to recipes, not account-specific routines):",
    lines,
    "When a skill matches the user's request, call skill_read for that name and follow it immediately. Prefer matching skills over improvising multi-step recipes.",
    "Users can force a skill with /Name in the composer. Routines may mention a skill as @Name — that loads the skill at fire time.",
    "Create a skill with skill_create when a multi-step task is worth repeating (or when asked). After creating one, mention /Name so the user can open it.",
    "Only skill_update / skill_delete user-created skills (not builtin or plugin).",
  ].join("\n");
}

export function formatForcedSkillPrompt(name: string, content: string, rest?: string): string {
  const parts = [`Use skill: ${name}`, "", content.trim()];
  const trailing = rest?.trim();
  if (trailing) parts.push("", trailing);
  return parts.join("\n");
}

export type InlineSkill = { name: string; title: string; content: string };

const INLINE_START = "<designpod-skill>\n";
const INLINE_END = "\n</designpod-skill>";

export function formatInlineSkillPrompt(
  skill: Omit<InlineSkill, "content"> & {
    content?: string;
    prompt?: string;
  },
): string {
  const { name, title, content, prompt } = skill;
  if (!content?.trim()) return prompt ?? "";
  return [
    "Use the attached instructions directly. For a referenced file call skill_read with the attached name and exact relative file path.",
    prompt,
    `${INLINE_START}${JSON.stringify({ name, title })}\n${content}${INLINE_END}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// Only the delimited document belongs to the skill, never the rest of the message.
export function inlineSkillsInText(text: string): InlineSkill[] {
  if (!text.includes(INLINE_START)) return [];
  const skills: InlineSkill[] = [];
  for (const part of text.split(INLINE_START).slice(1)) {
    const end = part.indexOf(INLINE_END);
    const header = part.indexOf("\n");
    if (header < 0 || end <= header + 1) continue;
    try {
      const meta = JSON.parse(part.slice(0, header));
      const content = part.slice(header + 1, end);
      if (
        typeof meta?.name === "string" &&
        meta.name.trim() &&
        typeof meta.title === "string" &&
        content.trim()
      ) {
        skills.push({ name: meta.name, title: meta.title, content });
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return skills;
}
