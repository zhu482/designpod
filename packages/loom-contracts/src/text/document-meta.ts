export type TextDocumentSubtype = "markdown" | "pdf" | "docx" | "doc" | "rtf";

export type WordDocumentBadge = "DOCX" | "DOC" | "RTF" | "";

export interface TextDocumentStats {
  readonly words: number;
  readonly chars: number;
  readonly readingMinutes: number;
  readonly headings: number;
}

/** Matches internal generated canvas card stems that should never leak as user-facing titles. */
export const INTERNAL_TEXT_CARD_STEM_RE =
  /^(?:canvas-)?basic-(?:text|sketch|page|storyboard|video)-[a-z0-9-]+$/i;

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g;
const CJK_RUN_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g;

export function isInternalTextCardStem(value: string | undefined): boolean {
  return INTERNAL_TEXT_CARD_STEM_RE.test((value ?? "").trim());
}

export function isPdfDocumentSource(filePath?: string, mimeType?: string): boolean {
  const mime = (mimeType ?? "").trim().toLowerCase();
  return mime === "application/pdf" || /\.pdf$/i.test((filePath ?? "").trim());
}

export function resolveWordDocumentBadge(filePath?: string, mimeType?: string): WordDocumentBadge {
  const path = (filePath ?? "").trim();
  const mime = (mimeType ?? "").trim().toLowerCase();
  if (
    /\.docx$/i.test(path) ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "DOCX";
  }
  if (/\.doc$/i.test(path) || mime === "application/msword") {
    return "DOC";
  }
  if (/\.rtf$/i.test(path) || mime === "application/rtf" || mime === "text/rtf") {
    return "RTF";
  }
  return "";
}

export function resolveTextDocumentSubtype(
  filePath?: string,
  mimeType?: string,
): TextDocumentSubtype {
  if (isPdfDocumentSource(filePath, mimeType)) return "pdf";
  const wordBadge = resolveWordDocumentBadge(filePath, mimeType);
  if (wordBadge === "DOCX") return "docx";
  if (wordBadge === "DOC") return "doc";
  if (wordBadge === "RTF") return "rtf";
  return "markdown";
}

export function stripMarkdownDecorations(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\*+|\*+$/g, "")
    .trim();
}

/** Extracts a user-facing leading Markdown heading (H1, or H1-H2 when maxLevel is 2). */
export function extractLeadingMarkdownHeading(
  markdown: string | undefined,
  maxLevel: 1 | 2 = 1,
): string | undefined {
  const trimmed = (markdown ?? "").trim();
  if (!trimmed) return undefined;
  const pattern = maxLevel === 2 ? /^#{1,2}\s+([^\n]+)/m : /^#\s+([^\n]+)/;
  const raw = pattern.exec(trimmed)?.[1]?.trim();
  if (!raw) return undefined;
  const cleaned = stripMarkdownDecorations(raw);
  if (!cleaned || isInternalTextCardStem(cleaned)) return undefined;
  return cleaned;
}

/** Resolves a readable display title from an explicit title, document content, or fallback. */
export function resolveTextDocumentTitle(input: {
  readonly title?: string | undefined;
  readonly text?: string | undefined;
  readonly fallback: string;
  readonly maxLength?: number | undefined;
}): string {
  const maxLength = input.maxLength ?? 20;
  const cleanedTitle = stripMarkdownDecorations(input.title ?? "");
  if (cleanedTitle && !isInternalTextCardStem(cleanedTitle)) {
    return cleanedTitle;
  }
  const firstLine = (input.text ?? "")
    .split(/\r?\n/)
    .map((line) => stripMarkdownDecorations(line))
    .find((line) => line.length > 0 && !isInternalTextCardStem(line));
  if (firstLine) {
    return firstLine.length > maxLength ? `${firstLine.slice(0, maxLength)}…` : firstLine;
  }
  return input.fallback;
}

/** Counts readable characters in Markdown or plain text (ignoring images, syntax tokens, and spaces). */
export function countTextDocumentChars(text: string | undefined): number {
  if (!text) return 0;
  return text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[#*_`~>\-\s]+/g, "").length;
}

/** Computes unified word, character, and reading-time statistics shared by card and detail views. */
export function computeTextDocumentStats(
  text: string | undefined,
  headings = 0,
): TextDocumentStats {
  const normalized = (text ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
  if (!normalized) {
    return { words: 0, chars: 0, readingMinutes: 0, headings };
  }
  const cjkMatches = normalized.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = normalized
    .replace(CJK_RUN_RE, " ")
    .replace(/[#*_`~>-]+/g, " ")
    .trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  const words = cjkCount + latinWords;
  const chars = countTextDocumentChars(normalized);
  const readingMinutes = words > 0 ? Math.max(1, Math.ceil(words / 320)) : 0;
  return { words, chars, readingMinutes, headings };
}
