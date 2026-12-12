import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/core/macro";

export type UserMessageContextTagKind =
  | "skill"
  | "command"
  | "mcp"
  | "design-system"
  | "workflow"
  | "web"
  | "focus"
  | "side"
  | "scope"
  | "selection"
  | "task"
  | "canvas"
  | "figma"
  | "attachment";

export interface UserMessageContextTag {
  kind: UserMessageContextTagKind;
  label: string;
}

export interface ParsedUserMessageDisplay {
  tags: UserMessageContextTag[];
  body: string;
  hasHiddenContext: boolean;
}

export const DESIGNPOD_HIDDEN_CONTEXT_START = "<<<DESIGNPOD_HIDDEN_CONTEXT>>>";
export const DESIGNPOD_HIDDEN_CONTEXT_END = "<<<END_LOOM_HIDDEN_CONTEXT>>>";

const VALID_TAG_KINDS = new Set<UserMessageContextTagKind>([
  "skill",
  "command",
  "mcp",
  "design-system",
  "workflow",
  "web",
  "focus",
  "side",
  "scope",
  "selection",
  "task",
  "canvas",
  "figma",
  "attachment",
]);

const KNOWN_SLASH_COMMANDS: ReadonlyArray<{ prefix: string; label: MessageDescriptor }> = [
  { prefix: "/演示文稿", label: msg`Generate presentation` },
  { prefix: "/存到资料库", label: msg`Save to library` },
  { prefix: "/生图", label: msg`Canvas image` },
  { prefix: "/视频", label: msg`Canvas video` },
  { prefix: "/网页", label: msg`Generate interactive webpage` },
  { prefix: "/分镜", label: msg`Generate storyboard` },
];

function friendlyBracketCommandLabel(inner: string): string {
  const s = inner.trim();
  if (s.includes("图片卡片")) return t`Canvas image`;
  if (s.includes("视频卡片")) return t`Canvas video`;
  if (s.includes("网页") || s.includes("原型卡片")) return t`Generate interactive webpage`;
  if (s.includes("演示文稿")) return t`Generate presentation`;
  if (s.includes("分镜")) return t`Generate storyboard`;
  if (s.includes("个人资料库")) return t`Save to library`;
  return s.length > 24 ? `${s.slice(0, 24)}…` : s;
}

const UNIX_PATH_ROOTS = new Set([
  "users",
  "home",
  "tmp",
  "var",
  "etc",
  "usr",
  "opt",
  "bin",
  "dev",
  "api",
  "http",
  "https",
  "applications",
]);

function looksLikeSkillName(candidate: string): boolean {
  const clean = candidate.trim();
  if (!clean || clean.length > 80) return false;
  if (clean.includes("/") || clean.includes("\\") || clean.includes("://")) return false;
  if (UNIX_PATH_ROOTS.has(clean.toLowerCase())) return false;
  return true;
}

export interface InlineUserMentionSegment {
  type: "text" | "mention";
  text: string;
}

/**
 * Splits a user message body into plain text and inline `@mention` tokens, ignoring email
 * addresses (`foo@bar.com`) and URLs so only real `@对象` references become subtle glass pills.
 */
export function parseInlineUserMentions(text: string): InlineUserMentionSegment[] {
  if (!text.includes("@")) return [{ type: "text", text }];
  const re = /(^|[\s，。、：；！？(（【「])(@[^\s@，。、：；！？)）】」]{1,48})/g;
  const out: InlineUserMentionSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(re)) {
    const fullIndex = match.index ?? 0;
    const lead = match[1] ?? "";
    const token = match[2] ?? "";
    const mentionStart = fullIndex + lead.length;
    const mentionEnd = mentionStart + token.length;
    // Skip email-like or domain-like tokens (e.g. `@gmail.com`)
    if (/\.[a-z]{2,}$/i.test(token)) continue;
    if (mentionStart > lastIndex) {
      out.push({ type: "text", text: text.slice(lastIndex, mentionStart) });
    }
    out.push({ type: "mention", text: token });
    lastIndex = mentionEnd;
  }
  if (lastIndex === 0) return [{ type: "text", text }];
  if (lastIndex < text.length) {
    out.push({ type: "text", text: text.slice(lastIndex) });
  }
  return out;
}

function sanitizeTagField(value: string): string {
  return value
    .replace(/[\r\n|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function dedupeTags(tags: readonly UserMessageContextTag[]): UserMessageContextTag[] {
  const seen = new Set<string>();
  const out: UserMessageContextTag[] = [];
  for (const tag of tags) {
    const label = sanitizeTagField(tag.label);
    if (!label) continue;
    const key = `${tag.kind}:${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: tag.kind, label });
  }
  return out;
}

/**
 * Attaches machine-only instructions/metadata inside a hidden envelope at the end of a user
 * message so the LLM receives full context while the UI renders only `visibleText` + compact tags.
 */
export function encodeHiddenContextPrompt(input: {
  visibleText: string;
  hiddenContext: string;
  tags?: readonly UserMessageContextTag[];
}): string {
  const visible = input.visibleText.trim();
  const hidden = input.hiddenContext.trim();
  const cleanTags = dedupeTags(input.tags ?? []);

  if (!hidden && cleanTags.length === 0) {
    return visible;
  }

  const tagLines = cleanTags.map((tag) => `[[DESIGNPOD_TAG:${tag.kind}|${tag.label}]]`);
  const inner = [...tagLines, ...(hidden ? [hidden] : [])].join("\n");
  if (!visible) {
    return `${DESIGNPOD_HIDDEN_CONTEXT_START}\n${inner}\n${DESIGNPOD_HIDDEN_CONTEXT_END}`;
  }
  return `${visible}\n\n${DESIGNPOD_HIDDEN_CONTEXT_START}\n${inner}\n${DESIGNPOD_HIDDEN_CONTEXT_END}`;
}

export interface ParseUserMessageOptions {
  knownSkillNames?: readonly string[];
}

/**
 * Extracts visible text and compact context pills from either the hidden-context envelope
 * or legacy inline prompt prefixes/suffixes, leaving plain messages untouched.
 */
export function parseUserMessageDisplay(
  rawText: string,
  options?: ParseUserMessageOptions,
): ParsedUserMessageDisplay {
  const tags: UserMessageContextTag[] = [];
  let text = rawText;
  let hasHiddenContext = false;

  // Pass 1: Extract explicit hidden context envelopes (supports trailing or embedded blocks).
  const startIdx = text.indexOf(DESIGNPOD_HIDDEN_CONTEXT_START);
  const endIdx =
    startIdx >= 0
      ? text.indexOf(DESIGNPOD_HIDDEN_CONTEXT_END, startIdx + DESIGNPOD_HIDDEN_CONTEXT_START.length)
      : -1;
  if (startIdx >= 0 && endIdx > startIdx) {
    const inside = text.slice(startIdx + DESIGNPOD_HIDDEN_CONTEXT_START.length, endIdx);
    for (const line of inside.split(/\r?\n/)) {
      const m = /^\[\[DESIGNPOD_TAG:([a-z]+)\|(.+)\]\]$/.exec(line.trim());
      if (!m) continue;
      const kind = m[1] as UserMessageContextTagKind;
      const label = m[2]?.trim();
      if (VALID_TAG_KINDS.has(kind) && label) {
        tags.push({ kind, label });
      }
    }
    const before = text.slice(0, startIdx).replace(/\s+$/, "");
    const after = text.slice(endIdx + DESIGNPOD_HIDDEN_CONTEXT_END.length).replace(/^\s+/, "");
    text = [before, after].filter(Boolean).join("\n\n");
    hasHiddenContext = true;
  }

  // Pass 2: Normalize legacy or direct-injected context prefixes/suffixes.
  let progressed = true;
  while (progressed) {
    progressed = false;

    const focusMatch = /^\[当前聚焦项目：([^\n]+?) \(project_id:\s*[^)]+\)\]\s*(?:\n|$)/.exec(text);
    if (focusMatch) {
      tags.push({ kind: "focus", label: focusMatch[1]!.trim() });
      text = text.slice(focusMatch[0].length);
      hasHiddenContext = true;
      progressed = true;
      continue;
    }

    const sideMatch = /^\[旁问 · [^\]]+\]\s*(?:\n|$)/.exec(text);
    if (sideMatch) {
      tags.push({ kind: "side", label: t`Side question` });
      text = text.slice(sideMatch[0].length);
      hasHiddenContext = true;
      progressed = true;
      continue;
    }

    const commandBracketMatch = /^\[(?:创作指令|生态指令)：([^\]]+)\]\s*(?:\n|$)/.exec(text);
    if (commandBracketMatch) {
      tags.push({
        kind: "command",
        label: friendlyBracketCommandLabel(commandBracketMatch[1] ?? ""),
      });
      text = text.slice(commandBracketMatch[0].length);
      hasHiddenContext = true;
      progressed = true;
      continue;
    }

    const designSystemMatch = /^\[(?:使用)?设计规范：([^\]]+)\]\s*(?:\n|$)/.exec(text);
    if (designSystemMatch) {
      tags.push({ kind: "design-system", label: designSystemMatch[1]!.trim() });
      text = text.slice(designSystemMatch[0].length);
      hasHiddenContext = true;
      progressed = true;
      continue;
    }

    // Known Loom slash commands (`/生图`, `/网页`, etc.)
    const matchedSlashCommand = KNOWN_SLASH_COMMANDS.find(
      (cmd) =>
        text.startsWith(cmd.prefix) &&
        (text.length === cmd.prefix.length || /\s/.test(text.charAt(cmd.prefix.length))),
    );
    if (matchedSlashCommand) {
      tags.push({ kind: "command", label: i18n._(matchedSlashCommand.label) });
      text = text.slice(matchedSlashCommand.prefix.length).replace(/^[ \t]*\r?\n?/, "");
      hasHiddenContext = true;
      progressed = true;
      continue;
    }

    // Known skill names passed from catalog (longest match first, case-insensitive)
    if (text.startsWith("/") && options?.knownSkillNames?.length) {
      const sortedSkills = [...options.knownSkillNames]
        .map((name) => name.trim())
        .filter(Boolean)
        .sort((a, b) => b.length - a.length);
      const lowerText = text.toLowerCase();
      const matchedSkill = sortedSkills.find((name) => {
        const needle = `/${name.toLowerCase()}`;
        return (
          lowerText.startsWith(needle) &&
          (text.length === needle.length || /\s/.test(text.charAt(needle.length)))
        );
      });
      if (matchedSkill) {
        tags.push({ kind: "skill", label: matchedSkill });
        text = text.slice(matchedSkill.length + 1).replace(/^[ \t]*\r?\n?/, "");
        hasHiddenContext = true;
        progressed = true;
        continue;
      }
    }

    // Serialized forced skill prefix: `/<Skill Name>\n<body>`
    const multilineSkillMatch = /^\/([^\r\n/]{1,80})\r?\n([\s\S]+)$/.exec(text);
    if (
      multilineSkillMatch &&
      looksLikeSkillName(multilineSkillMatch[1]!) &&
      multilineSkillMatch[2]!.trim().length > 0
    ) {
      tags.push({ kind: "skill", label: multilineSkillMatch[1]!.trim() });
      text = multilineSkillMatch[2]!.trimStart();
      hasHiddenContext = true;
      progressed = true;
      continue;
    }

    // Single-line English/kebab skill prefix directly before CJK prompt (e.g. `/Loom Workflow Creator 帮我搭建...`)
    const inlineSkillMatch =
      /^\/([A-Za-z][A-Za-z0-9_-]*(?:[ \t]+[A-Za-z][A-Za-z0-9_-]*){0,5})[ \t]+([\u4e00-\u9fff「《（【][\s\S]*)$/.exec(
        text,
      );
    if (inlineSkillMatch && looksLikeSkillName(inlineSkillMatch[1]!)) {
      tags.push({ kind: "skill", label: inlineSkillMatch[1]!.trim() });
      text = inlineSkillMatch[2]!.trimStart();
      hasHiddenContext = true;
      progressed = true;
    }
  }

  // Legacy Webpage detail editor prompt
  if (text.startsWith("[当前网页编辑指令 · 仅修改当前页面：")) {
    const headerMatch = /^\[当前网页编辑指令 · 仅修改当前页面：(.+?) \(([^)\n]+)\)\]/.exec(text);
    const reqIdx = text.lastIndexOf("修改要求：\n");
    if (headerMatch && reqIdx >= 0) {
      const pageName = headerMatch[1]!.trim();
      tags.push({ kind: "scope", label: t`Current page · ${pageName}` });
      for (const selMatch of text.slice(0, reqIdx).matchAll(/选中区块 \d+：([^（\n]+)/g)) {
        if (selMatch[1]?.trim()) {
          tags.push({ kind: "selection", label: selMatch[1].trim() });
        }
      }
      text = text.slice(reqIdx + "修改要求：\n".length).trim();
      hasHiddenContext = true;
    }
  }

  // Legacy Presentation detail editor prompt
  if (text.startsWith("[当前演示文稿编辑指令 · ")) {
    const headerMatch =
      /^\[当前演示文稿编辑指令 · (第 \d+\/\d+ 页[^·\]]*) · (.+?) \(([^)\n]+)\)\]/.exec(text);
    const reqIdx = text.lastIndexOf("修改要求：\n");
    if (headerMatch && reqIdx >= 0) {
      const deckName = headerMatch[2]!.trim();
      const slideRange = headerMatch[1]!.trim();
      tags.push({
        kind: "scope",
        label: t`Current deck · ${deckName} · ${slideRange}`,
      });
      for (const selMatch of text.slice(0, reqIdx).matchAll(/选中元素 \d+：([^（\n]+)/g)) {
        if (selMatch[1]?.trim()) {
          tags.push({ kind: "selection", label: selMatch[1].trim() });
        }
      }
      text = text.slice(reqIdx + "修改要求：\n".length).trim();
      hasHiddenContext = true;
    }
  }

  // Legacy canvas object prefixes `[画布对象：xxx] (path)`
  const canvasObjectLines: string[] = [];
  let cursorText = text;
  while (true) {
    const objMatch = /^\[画布对象：([^\]]+)\](?: \([^)\n]+\))?\s*(?:\n|$)/.exec(cursorText);
    if (!objMatch) break;
    canvasObjectLines.push(objMatch[1]!.trim());
    cursorText = cursorText.slice(objMatch[0].length);
  }
  if (canvasObjectLines.length > 0 && cursorText.trim().length > 0) {
    for (const label of canvasObjectLines) {
      tags.push({ kind: "canvas", label });
    }
    text = cursorText;
    hasHiddenContext = true;
  }

  // Trailing legacy `[画布落盘要求：...]`
  const diskReqRe = /\n*\[画布落盘要求：[\s\S]*?\]\s*$/;
  if (diskReqRe.test(text)) {
    text = text.replace(diskReqRe, "").trimEnd();
    hasHiddenContext = true;
  }

  // Trailing legacy `【上游附件：...】`
  const upstreamIdx = text.search(/\n*【上游附件：[^】\n]+】\n/);
  if (upstreamIdx >= 0) {
    const beforeUpstream = text.slice(0, upstreamIdx).trimEnd();
    if (beforeUpstream) {
      tags.push({ kind: "attachment", label: t`Includes upstream assets` });
      text = beforeUpstream;
      hasHiddenContext = true;
    }
  }

  const deduped = dedupeTags(tags);
  if (!hasHiddenContext) {
    return { tags: [], body: rawText, hasHiddenContext: false };
  }

  const finalBody = text.trim() || deduped[0]?.label || rawText.trim();
  return {
    tags: deduped,
    body: finalBody,
    hasHiddenContext: true,
  };
}
