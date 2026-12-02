export type UserMessageContextTagKind =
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

export const LOOM_HIDDEN_CONTEXT_START = "<<<LOOM_HIDDEN_CONTEXT>>>";
export const LOOM_HIDDEN_CONTEXT_END = "<<<END_LOOM_HIDDEN_CONTEXT>>>";

const VALID_TAG_KINDS = new Set<UserMessageContextTagKind>([
  "focus",
  "side",
  "scope",
  "selection",
  "task",
  "canvas",
  "figma",
  "attachment",
]);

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

  const tagLines = cleanTags.map((tag) => `[[LOOM_TAG:${tag.kind}|${tag.label}]]`);
  const inner = [...tagLines, ...(hidden ? [hidden] : [])].join("\n");
  if (!visible) {
    return `${LOOM_HIDDEN_CONTEXT_START}\n${inner}\n${LOOM_HIDDEN_CONTEXT_END}`;
  }
  return `${visible}\n\n${LOOM_HIDDEN_CONTEXT_START}\n${inner}\n${LOOM_HIDDEN_CONTEXT_END}`;
}

/**
 * Extracts visible text and compact context pills from either the hidden-context envelope
 * or legacy inline prompt prefixes/suffixes, leaving plain messages untouched.
 */
export function parseUserMessageDisplay(rawText: string): ParsedUserMessageDisplay {
  const tags: UserMessageContextTag[] = [];
  let text = rawText;
  let hasHiddenContext = false;

  // Pass 1: Extract explicit hidden context envelopes (supports trailing or embedded blocks).
  const startIdx = text.indexOf(LOOM_HIDDEN_CONTEXT_START);
  const endIdx =
    startIdx >= 0
      ? text.indexOf(LOOM_HIDDEN_CONTEXT_END, startIdx + LOOM_HIDDEN_CONTEXT_START.length)
      : -1;
  if (startIdx >= 0 && endIdx > startIdx) {
    const inside = text.slice(startIdx + LOOM_HIDDEN_CONTEXT_START.length, endIdx);
    for (const line of inside.split(/\r?\n/)) {
      const m = /^\[\[LOOM_TAG:([a-z]+)\|(.+)\]\]$/.exec(line.trim());
      if (!m) continue;
      const kind = m[1] as UserMessageContextTagKind;
      const label = m[2]?.trim();
      if (VALID_TAG_KINDS.has(kind) && label) {
        tags.push({ kind, label });
      }
    }
    const before = text.slice(0, startIdx).replace(/\s+$/, "");
    const after = text.slice(endIdx + LOOM_HIDDEN_CONTEXT_END.length).replace(/^\s+/, "");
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
      tags.push({ kind: "side", label: "旁问" });
      text = text.slice(sideMatch[0].length);
      hasHiddenContext = true;
      progressed = true;
    }
  }

  // Legacy Webpage detail editor prompt
  if (text.startsWith("[当前网页编辑指令 · 仅修改当前页面：")) {
    const headerMatch = /^\[当前网页编辑指令 · 仅修改当前页面：(.+?) \(([^)\n]+)\)\]/.exec(text);
    const reqIdx = text.lastIndexOf("修改要求：\n");
    if (headerMatch && reqIdx >= 0) {
      tags.push({ kind: "scope", label: `当前页面 · ${headerMatch[1]!.trim()}` });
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
      tags.push({
        kind: "scope",
        label: `当前演示 · ${headerMatch[2]!.trim()} · ${headerMatch[1]!.trim()}`,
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
      tags.push({ kind: "attachment", label: "含上游素材" });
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
