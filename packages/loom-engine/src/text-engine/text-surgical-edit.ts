import type { LoomLocale } from "../locale-utils.js";
import type { TextGenerationAttachment } from "./context-assembler.js";

export interface SurgicalTextPatchHunk {
  readonly search: string;
  readonly replace: string;
}

export interface SurgicalTextPatchResult {
  readonly ok: boolean;
  readonly content: string;
  readonly appliedCount: number;
  readonly failedCount: number;
}

export interface SurgicalTextEditPromptInput {
  readonly locale?: LoomLocale | undefined;
  readonly instruction: string;
  readonly currentText: string;
  readonly selectedExcerpt?: string | undefined;
  readonly attachments?: readonly TextGenerationAttachment[] | undefined;
  readonly projectContext?: string | undefined;
  readonly botHabitsPrompt?: string | undefined;
}

export interface SurgicalTextEditPrompt {
  /** Cache-stable system instructions for surgical Markdown editing. */
  readonly instructions: string;
  /** Dynamic user prompt carrying current text, optional focus excerpt, and edit request. */
  readonly prompt: string;
}

const SURGICAL_INSTRUCTIONS_ZH = [
  "你是 DesignPod 文档的局部精修助手。",
  "你必须只修改用户指定的局部片段，严禁改写或删减文档中未要求变动的其他段落。",
  "请仅使用以下精确补丁格式输出需要变更的片段（可包含多个补丁块，不要输出任何额外解释）：",
  "<<<<<<< SEARCH",
  "原文中需要被替换的精确连续片段（必须一字不差地摘自原文）",
  "=======",
  "修改后的新内容",
  ">>>>>>> REPLACE",
  "如果只需删除某段，将 REPLACE 部分留空即可。确保 SEARCH 片段足够唯一，能精确定位到目标位置。",
].join("\n");

const SURGICAL_INSTRUCTIONS_EN = [
  "You are the DesignPod surgical document editor.",
  "Modify ONLY the targeted portion requested by the user. Never rewrite, paraphrase, or alter unrelated paragraphs.",
  "Respond ONLY with one or more exact patch blocks using this format (no extra commentary):",
  "<<<<<<< SEARCH",
  "exact verbatim snippet copied from the original document",
  "=======",
  "replacement text",
  ">>>>>>> REPLACE",
  "To delete a snippet, leave the replacement section empty. Include enough surrounding words in SEARCH so it matches uniquely.",
].join("\n");

export function buildSurgicalTextEditPrompt(
  input: SurgicalTextEditPromptInput,
): SurgicalTextEditPrompt {
  const isZh = input.locale !== "en";
  const sections: string[] = [];

  if (input.botHabitsPrompt?.trim()) {
    sections.push(input.botHabitsPrompt.trim().slice(0, 2_000));
  }
  if (input.projectContext?.trim()) {
    sections.push(input.projectContext.trim().slice(0, 1_400));
  }

  if (input.attachments?.length) {
    let refBudget = 8_000;
    for (const att of input.attachments) {
      if (!att.content.trim() || refBudget < 400) continue;
      const body = att.content.trim().slice(0, Math.min(3_000, refBudget));
      refBudget -= body.length;
      sections.push(
        isZh ? `[参考资料：${att.name}]\n${body}` : `[Reference: ${att.name}]\n${body}`,
      );
    }
  }

  sections.push(
    isZh
      ? `当前完整文档原文：\n\`\`\`markdown\n${input.currentText}\n\`\`\``
      : `Current document verbatim:\n\`\`\`markdown\n${input.currentText}\n\`\`\``,
  );

  if (input.selectedExcerpt?.trim()) {
    sections.push(
      isZh
        ? `用户选中的目标片段（优先仅修改此处）：\n\`\`\`\n${input.selectedExcerpt.trim()}\n\`\`\``
        : `User-selected target excerpt (focus edits here):\n\`\`\`\n${input.selectedExcerpt.trim()}\n\`\`\``,
    );
  }

  sections.push(
    isZh
      ? `局部修改要求：\n${input.instruction.trim()}`
      : `Surgical edit request:\n${input.instruction.trim()}`,
  );

  return {
    instructions: isZh ? SURGICAL_INSTRUCTIONS_ZH : SURGICAL_INSTRUCTIONS_EN,
    prompt: sections.join("\n\n"),
  };
}

const HUNK_RE =
  /<{5,}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,}\r?\n(?:([\s\S]*?)\r?\n)?(?=>{5,}\s*REPLACE)>{5,}\s*REPLACE/g;

/** Parses one or more `<<<<<<< SEARCH / ======= / >>>>>>> REPLACE` patch hunks from model output. */
export function parseSurgicalTextPatches(rawOutput: string): SurgicalTextPatchHunk[] {
  if (!rawOutput.trim()) return [];
  const hunks: SurgicalTextPatchHunk[] = [];
  HUNK_RE.lastIndex = 0;
  let match = HUNK_RE.exec(rawOutput);
  while (match !== null) {
    const search = match[1] ?? "";
    const replace = match[2] ?? "";
    if (search.length > 0) {
      hunks.push({ search, replace });
    }
    match = HUNK_RE.exec(rawOutput);
  }
  return hunks;
}

export function containsSurgicalPatchMarkers(rawOutput: string): boolean {
  return /<{5,}\s*SEARCH|>{5,}\s*REPLACE/.test(rawOutput);
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  const indices: number[] = [];
  if (!needle) return indices;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    indices.push(idx);
    from = idx + Math.max(1, needle.length);
  }
  return indices;
}

/**
 * Matches a search snippet tolerating minor trailing whitespace differences per line,
 * returning the exact `[start, end)` span inside `doc` when uniquely matched.
 */
function findLineTrimmedUniqueSpan(doc: string, search: string): [number, number] | null {
  const docLines = doc.split("\n");
  const searchLines = search.replace(/\r\n/g, "\n").split("\n");
  if (searchLines.length === 0 || searchLines.length > docLines.length) return null;

  const trimmedSearch = searchLines.map((l) => l.trimEnd());
  const matchedStartLines: number[] = [];
  for (let i = 0; i <= docLines.length - searchLines.length; i += 1) {
    let ok = true;
    for (let j = 0; j < searchLines.length; j += 1) {
      if (docLines[i + j]!.trimEnd() !== trimmedSearch[j]) {
        ok = false;
        break;
      }
    }
    if (ok) matchedStartLines.push(i);
  }
  if (matchedStartLines.length !== 1) return null;

  const startLine = matchedStartLines[0]!;
  let startOffset = 0;
  for (let i = 0; i < startLine; i += 1) {
    startOffset += docLines[i]!.length + 1;
  }
  let spanLen = 0;
  for (let j = 0; j < searchLines.length; j += 1) {
    spanLen += docLines[startLine + j]!.length + (j < searchLines.length - 1 ? 1 : 0);
  }
  return [startOffset, startOffset + spanLen];
}

/**
 * Applies parsed surgical patches cleanly onto `originalText` while guaranteeing
 * untouched regions stay byte-for-byte identical.
 */
export function applySurgicalTextPatches(
  originalText: string,
  hunks: readonly SurgicalTextPatchHunk[],
  options?: { readonly selectedExcerpt?: string | undefined },
): SurgicalTextPatchResult {
  if (hunks.length === 0) {
    return { ok: false, content: originalText, appliedCount: 0, failedCount: 0 };
  }

  const normalizedOriginal = originalText.replace(/\r\n/g, "\n");
  const hasCrlf = originalText.includes("\r\n");
  const excerpt = options?.selectedExcerpt?.replace(/\r\n/g, "\n").trim();

  let working = normalizedOriginal;
  let appliedCount = 0;
  let failedCount = 0;

  for (const hunk of hunks) {
    const search = hunk.search.replace(/\r\n/g, "\n");
    const replace = hunk.replace.replace(/\r\n/g, "\n");

    const exactMatches = findAllOccurrences(working, search);
    if (exactMatches.length === 1) {
      const idx = exactMatches[0]!;
      working = `${working.slice(0, idx)}${replace}${working.slice(idx + search.length)}`;
      appliedCount += 1;
      continue;
    }

    if (exactMatches.length > 1 && excerpt) {
      const excerptIdx = working.indexOf(excerpt);
      if (excerptIdx >= 0) {
        const excerptEnd = excerptIdx + excerpt.length;
        const inside = exactMatches.filter(
          (pos) => pos >= excerptIdx && pos + search.length <= excerptEnd,
        );
        if (inside.length === 1) {
          const idx = inside[0]!;
          working = `${working.slice(0, idx)}${replace}${working.slice(idx + search.length)}`;
          appliedCount += 1;
          continue;
        }
      }
    }

    if (exactMatches.length === 0) {
      const fuzzySpan = findLineTrimmedUniqueSpan(working, search);
      if (fuzzySpan) {
        working = `${working.slice(0, fuzzySpan[0])}${replace}${working.slice(fuzzySpan[1])}`;
        appliedCount += 1;
        continue;
      }
    }

    failedCount += 1;
  }

  if (appliedCount === 0) {
    return { ok: false, content: originalText, appliedCount: 0, failedCount };
  }

  const finalContent = hasCrlf ? working.replace(/\n/g, "\r\n") : working;
  return {
    ok: true,
    content: finalContent,
    appliedCount,
    failedCount,
  };
}
