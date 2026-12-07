import { t } from "@lingui/core/macro";
import type { AgentSkillCatalogEntry } from "@opendesignbot/contracts";
import type {
  ComposerMention,
  ComposerMentionBinding,
  ComposerMentionQuery,
  ComposerMentionRange,
} from "@opendesignbot/core";
import { composerMentionQuery, composerSlashQuery } from "@opendesignbot/core";
import type { PendingAttachment } from "../chat/chat-shared";
import type { ComposerLoomCommand } from "./loom-composer-ecosystem";

/**
 * Single-character Unicode Object Replacement sentinel (`\uFFFC`) representing one atomic
 * inline rich-editor node (42x42 image, 26px skill/command/design-system/file pill) in the
 * linear draft offset model. Zero width-guessing, zero caret-trapping, exact 1:1 offset math.
 */
export const INLINE_TOKEN_SENTINEL = "\uFFFC";

/**
 * Replaces `\uFFFC` sentinels with equal-length ASCII spaces so `@` and `/` trigger parsers
 * treat inline images and tags as clean word boundaries while preserving exact character offsets.
 */
export function normalizeDraftForTriggerMatch(text: string): string {
  return text.includes(INLINE_TOKEN_SENTINEL)
    ? text.replaceAll(INLINE_TOKEN_SENTINEL, " ")
    : text;
}

export interface InlineAttachmentBinding {
  readonly kind: "attachment";
  readonly id: string;
  readonly attachmentId: string;
  readonly start: number;
  readonly end: number;
  readonly token: string;
  readonly label: string;
  readonly isImage: boolean;
}

export interface InlineSkillBinding {
  readonly kind: "skill";
  readonly id: string;
  readonly skill: AgentSkillCatalogEntry;
  readonly start: number;
  readonly end: number;
  readonly token: string;
  readonly label: string;
}

export interface InlineCommandBinding {
  readonly kind: "command";
  readonly id: string;
  readonly command: ComposerLoomCommand;
  readonly start: number;
  readonly end: number;
  readonly token: string;
  readonly label: string;
}

export interface InlineReferenceBinding {
  readonly kind: "reference";
  readonly id: string;
  readonly refId: string;
  readonly start: number;
  readonly end: number;
  readonly token: string;
  readonly label: string;
  readonly testId?: string;
}

export type InlineTokenBinding =
  | InlineAttachmentBinding
  | InlineSkillBinding
  | InlineCommandBinding
  | InlineReferenceBinding;

export function buildInlineAttachmentToken(_label: string, _isImage = false): string {
  return INLINE_TOKEN_SENTINEL;
}

/** Single-character atomic sentinel representing any inline 26px tag in the linear draft model. */
export function buildInlinePillToken(_label: string): string {
  return INLINE_TOKEN_SENTINEL;
}

/** Formats one or more incrementally selected skills as leading `/SkillName` lines. */
export function serializeComposerSkillsPrompt(
  text: string,
  skills: readonly Pick<AgentSkillCatalogEntry, "name">[],
): string {
  const seen = new Set<string>();
  const prefixes: string[] = [];
  for (const skill of skills) {
    const name = skill.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    prefixes.push(`/${name}`);
  }
  if (prefixes.length === 0) return text;
  const trimmed = text.trim();
  return trimmed ? `${prefixes.join("\n")}\n${trimmed}` : prefixes.join("\n");
}

export function formatInlineAttachmentLabel(
  attachment: PendingAttachment,
  usedLabels: ReadonlySet<string>,
): { label: string; isImage: boolean } {
  const isImage = Boolean(attachment.previewUrl) || attachment.file.type.startsWith("image/");
  if (isImage) {
    let index = 1;
    while (usedLabels.has(t`Image ${index}`)) index += 1;
    return { label: t`Image ${index}`, isImage: true };
  }
  const raw = attachment.file.name.trim() || t`File`;
  const short = raw.length > 12 ? `${raw.slice(0, 10)}…` : raw;
  return { label: short, isImage: false };
}

function shiftMentionsForReplace(
  mentions: readonly ComposerMentionBinding[],
  from: number,
  to: number,
  insertedLength: number,
): ComposerMentionBinding[] {
  const delta = insertedLength - (to - from);
  const next: ComposerMentionBinding[] = [];
  for (const m of mentions) {
    if (m.end <= from) {
      next.push(m);
    } else if (m.start >= to) {
      next.push({ ...m, start: m.start + delta, end: m.end + delta });
    }
  }
  return next;
}

function shiftTokensForReplace<T extends InlineTokenBinding>(
  bindings: readonly T[],
  from: number,
  to: number,
  insertedLength: number,
): { kept: T[]; removed: T[] } {
  const delta = insertedLength - (to - from);
  const kept: T[] = [];
  const removed: T[] = [];
  for (const b of bindings) {
    if (b.end <= from) {
      kept.push(b);
    } else if (b.start >= to) {
      kept.push({ ...b, start: b.start + delta, end: b.end + delta });
    } else {
      removed.push(b);
    }
  }
  return { kept, removed };
}

/** Inserts one or more inline tokens at [caretStart, caretEnd] inside `text`. */
export function insertInlineTokens(
  text: string,
  caretStart: number,
  caretEnd: number,
  mentions: readonly ComposerMentionBinding[],
  existing: readonly InlineTokenBinding[],
  toInsert: ReadonlyArray<
    | Omit<InlineAttachmentBinding, "start" | "end">
    | Omit<InlineSkillBinding, "start" | "end">
    | Omit<InlineCommandBinding, "start" | "end">
    | Omit<InlineReferenceBinding, "start" | "end">
  >,
): {
  text: string;
  mentions: ComposerMentionBinding[];
  tokens: InlineTokenBinding[];
  removed: InlineTokenBinding[];
  caret: number;
} {
  const safeStart = Math.max(0, Math.min(caretStart, text.length));
  const safeEnd = Math.max(safeStart, Math.min(caretEnd, text.length));
  const added: InlineTokenBinding[] = [];
  let inserted = "";
  for (const item of toInsert) {
    const start = safeStart + inserted.length;
    const end = start + item.token.length;
    added.push({ ...item, start, end } as InlineTokenBinding);
    inserted += item.token;
  }

  const nextText = `${text.slice(0, safeStart)}${inserted}${text.slice(safeEnd)}`;
  const nextMentions = shiftMentionsForReplace(mentions, safeStart, safeEnd, inserted.length);
  const { kept, removed } = shiftTokensForReplace(existing, safeStart, safeEnd, inserted.length);
  const combined = [...kept, ...added].sort((a, b) => a.start - b.start);
  return {
    text: nextText,
    mentions: nextMentions,
    tokens: combined,
    removed,
    caret: safeStart + inserted.length,
  };
}

/** Convenience helper for inserting PendingAttachments at [caretStart, caretEnd]. */
export function insertInlineAttachmentTokens(
  text: string,
  caretStart: number,
  caretEnd: number,
  mentions: readonly ComposerMentionBinding[],
  existing: readonly InlineTokenBinding[],
  newAttachments: readonly PendingAttachment[],
): {
  text: string;
  mentions: ComposerMentionBinding[];
  attachments: InlineTokenBinding[];
  removedIds: string[];
  caret: number;
} {
  const usedLabels = new Set(
    existing.filter((b): b is InlineAttachmentBinding => b.kind === "attachment").map((b) => b.label),
  );
  const items: Array<Omit<InlineAttachmentBinding, "start" | "end">> = [];
  for (const att of newAttachments) {
    const { label, isImage } = formatInlineAttachmentLabel(att, usedLabels);
    usedLabels.add(label);
    const token = buildInlineAttachmentToken(label, isImage);
    items.push({
      kind: "attachment",
      id: `att:${att.id}`,
      attachmentId: att.id,
      token,
      label,
      isImage,
    });
  }
  const result = insertInlineTokens(text, caretStart, caretEnd, mentions, existing, items);
  return {
    text: result.text,
    mentions: result.mentions,
    attachments: result.tokens,
    removedIds: result.removed
      .filter((b): b is InlineAttachmentBinding => b.kind === "attachment")
      .map((b) => b.attachmentId),
    caret: result.caret,
  };
}

/** Removes a single inline token by predicate and shifts subsequent bindings. */
export function removeInlineToken(
  text: string,
  mentions: readonly ComposerMentionBinding[],
  bindings: readonly InlineTokenBinding[],
  predicate: (binding: InlineTokenBinding) => boolean,
): {
  text: string;
  mentions: ComposerMentionBinding[];
  tokens: InlineTokenBinding[];
  removed: InlineTokenBinding | null;
  caret: number | null;
} {
  const target = bindings.find(predicate);
  if (!target) {
    return { text, mentions: [...mentions], tokens: [...bindings], removed: null, caret: null };
  }
  const nextText = `${text.slice(0, target.start)}${text.slice(target.end)}`;
  const nextMentions = shiftMentionsForReplace(mentions, target.start, target.end, 0);
  const { kept } = shiftTokensForReplace(bindings, target.start, target.end, 0);
  return {
    text: nextText,
    mentions: nextMentions,
    tokens: kept,
    removed: target,
    caret: target.start,
  };
}

/** Back-compat helper removing an attachment token by `attachmentId`. */
export function removeInlineAttachmentById(
  text: string,
  mentions: readonly ComposerMentionBinding[],
  bindings: readonly InlineTokenBinding[],
  attachmentId: string,
): {
  text: string;
  mentions: ComposerMentionBinding[];
  attachments: InlineTokenBinding[];
  caret: number | null;
} {
  const res = removeInlineToken(
    text,
    mentions,
    bindings,
    (b) => b.kind === "attachment" && b.attachmentId === attachmentId,
  );
  return {
    text: res.text,
    mentions: res.mentions,
    attachments: res.tokens,
    caret: res.caret,
  };
}

/**
 * Computes the minimal changed range `[prevStart, prevEnd)` -> `[prevStart, nextEnd)`
 * between `prevText` and `nextText`, disambiguating repeated characters in BOTH directions
 * using `preferredPrevEnd` (the caret position before the edit).
 */
function computeEditSpan(
  prevText: string,
  nextText: string,
  preferredPrevEnd?: number,
): { prevChangeStart: number; prevChangeEnd: number; nextChangeEnd: number } {
  let prefixLen = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefixLen < minLen && prevText[prefixLen] === nextText[prefixLen]) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prevText[prevText.length - 1 - suffixLen] === nextText[nextText.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  let prevChangeStart = prefixLen;
  let prevChangeEnd = prevText.length - suffixLen;
  let nextChangeEnd = nextText.length - suffixLen;

  if (preferredPrevEnd !== undefined && preferredPrevEnd >= 0 && preferredPrevEnd <= prevText.length) {
    // Disambiguate deletions of repeated characters (e.g. Backspace between two adjacent images).
    if (prevChangeEnd > prevChangeStart && nextChangeEnd === prevChangeStart) {
      const delLen = prevChangeEnd - prevChangeStart;
      if (preferredPrevEnd > prevChangeEnd) {
        const shift = preferredPrevEnd - prevChangeEnd;
        if (
          prevChangeStart + shift >= 0 &&
          prevChangeEnd + shift <= prevText.length &&
          prevText.slice(prevChangeStart, prevChangeEnd) ===
            prevText.slice(prevChangeStart + shift, prevChangeEnd + shift)
        ) {
          prevChangeStart += shift;
          prevChangeEnd += shift;
          nextChangeEnd += shift;
        }
      } else if (preferredPrevEnd < prevChangeEnd && preferredPrevEnd >= delLen) {
        const shift = prevChangeEnd - preferredPrevEnd;
        if (
          prevChangeStart - shift >= 0 &&
          prevText.slice(prevChangeStart, prevChangeEnd) ===
            prevText.slice(prevChangeStart - shift, prevChangeEnd - shift)
        ) {
          prevChangeStart -= shift;
          prevChangeEnd -= shift;
          nextChangeEnd -= shift;
        }
      }
    } else if (prevChangeStart === prevChangeEnd && preferredPrevEnd !== prevChangeStart) {
      // Disambiguate pure insertions of repeated characters (e.g. typing a space next to a token edge).
      const insLen = nextChangeEnd - prevChangeStart;
      const inserted = nextText.slice(prevChangeStart, nextChangeEnd);
      if (
        preferredPrevEnd >= 0 &&
        preferredPrevEnd <= prevText.length &&
        `${prevText.slice(0, preferredPrevEnd)}${inserted}${prevText.slice(preferredPrevEnd)}` ===
          nextText
      ) {
        prevChangeStart = preferredPrevEnd;
        prevChangeEnd = preferredPrevEnd;
        nextChangeEnd = preferredPrevEnd + insLen;
      }
    }
  }

  return { prevChangeStart, prevChangeEnd, nextChangeEnd };
}

/**
 * Non-destructively shifts inline tokens during active IME composition (`composing === true`)
 * so Chinese pinyin input BEFORE an inline image/chip NEVER desyncs offsets or hides the chip.
 */
export function shiftInlineTokensDuringComposition(
  prevText: string,
  nextText: string,
  bindings: readonly InlineTokenBinding[],
  preferredPrevEnd?: number,
): InlineTokenBinding[] {
  if (bindings.length === 0) return [];
  const { prevChangeStart, prevChangeEnd } = computeEditSpan(prevText, nextText, preferredPrevEnd);
  const delta = nextText.length - prevText.length;

  const shifted: InlineTokenBinding[] = [];
  let searchFrom = 0;
  for (const b of bindings) {
    let candidateStart = b.start;
    if (b.start >= prevChangeEnd) {
      candidateStart = b.start + delta;
    } else if (b.start >= prevChangeStart && prevChangeStart === prevChangeEnd) {
      candidateStart = b.start + delta;
    }
    const candidateEnd = candidateStart + b.token.length;
    if (
      candidateStart >= searchFrom &&
      candidateEnd <= nextText.length &&
      nextText.slice(candidateStart, candidateEnd) === b.token
    ) {
      shifted.push({ ...b, start: candidateStart, end: candidateEnd });
      searchFrom = candidateEnd;
      continue;
    }
    // Fallback: relocate exact token cleanly forward from `searchFrom`.
    const found = nextText.indexOf(b.token, searchFrom);
    if (found !== -1) {
      shifted.push({ ...b, start: found, end: found + b.token.length });
      searchFrom = found + b.token.length;
    } else {
      // Keep original binding temporarily during mid-IME transient state; compositionend reconciles.
      shifted.push(b);
    }
  }
  return shifted;
}

/**
 * Reconciles inline token offsets against the current `text` (e.g. on `compositionend`).
 * Drops only tokens whose literal token string is genuinely gone from `text`.
 */
export function reconcileInlineTokens(
  text: string,
  bindings: readonly InlineTokenBinding[],
): { tokens: InlineTokenBinding[]; removed: InlineTokenBinding[] } {
  if (bindings.length === 0) return { tokens: [], removed: [] };
  const tokens: InlineTokenBinding[] = [];
  const removed: InlineTokenBinding[] = [];
  let searchFrom = 0;
  for (const b of bindings) {
    if (
      b.start >= searchFrom &&
      b.end <= text.length &&
      text.slice(b.start, b.end) === b.token
    ) {
      tokens.push(b);
      searchFrom = b.end;
      continue;
    }
    const found = text.indexOf(b.token, searchFrom);
    if (found !== -1) {
      tokens.push({ ...b, start: found, end: found + b.token.length });
      searchFrom = found + b.token.length;
    } else {
      removed.push(b);
    }
  }
  return { tokens, removed };
}

/**
 * Resolves a plain-text edit on `prevText -> nextText` while keeping every
 * `InlineTokenBinding` atomic: any deletion/replacement touching a token removes
 * the entire token and reports it in `removed`.
 */
export function resolveInlineTokenEdit(
  prevText: string,
  nextText: string,
  bindings: readonly InlineTokenBinding[],
  preferredPrevEnd?: number,
): {
  text: string;
  tokens: InlineTokenBinding[];
  removed: InlineTokenBinding[];
  caret: number | null;
} {
  if (bindings.length === 0) {
    return { text: nextText, tokens: [], removed: [], caret: null };
  }

  const { prevChangeStart, prevChangeEnd, nextChangeEnd } = computeEditSpan(
    prevText,
    nextText,
    preferredPrevEnd,
  );
  const delta = nextText.length - prevText.length;

  const touched: InlineTokenBinding[] = [];
  for (const b of bindings) {
    const isInsertion = prevChangeStart === prevChangeEnd;
    const touches = isInsertion
      ? prevChangeStart > b.start && prevChangeStart < b.end
      : prevChangeStart < b.end && prevChangeEnd > b.start;
    if (touches) touched.push(b);
  }

  if (touched.length === 0) {
    const shifted = bindings.map((b) =>
      b.start >= prevChangeEnd ? { ...b, start: b.start + delta, end: b.end + delta } : b,
    );
    // Double-check every shifted binding matches its literal slice in `nextText`.
    const allIntact = shifted.every(
      (b) => b.start >= 0 && b.end <= nextText.length && nextText.slice(b.start, b.end) === b.token,
    );
    if (allIntact) {
      return { text: nextText, tokens: shifted, removed: [], caret: null };
    }
    const reconciled = reconcileInlineTokens(nextText, shifted);
    return { text: nextText, tokens: reconciled.tokens, removed: reconciled.removed, caret: null };
  }

  const firstTouched = touched[0]!;
  const lastTouched = touched[touched.length - 1]!;
  const expandPrevStart = Math.min(prevChangeStart, firstTouched.start);
  const expandPrevEnd = Math.max(prevChangeEnd, lastTouched.end);
  const insertedText = nextText.slice(prevChangeStart, nextChangeEnd);
  const finalText = `${prevText.slice(0, expandPrevStart)}${insertedText}${prevText.slice(expandPrevEnd)}`;
  const finalDelta = finalText.length - prevText.length;
  const touchedIds = new Set(touched.map((b) => b.id));
  const kept: InlineTokenBinding[] = [];
  for (const b of bindings) {
    if (touchedIds.has(b.id)) continue;
    if (b.start >= expandPrevEnd) {
      kept.push({ ...b, start: b.start + finalDelta, end: b.end + finalDelta });
    } else {
      kept.push(b);
    }
  }
  return {
    text: finalText,
    tokens: kept,
    removed: touched,
    caret: expandPrevStart + insertedText.length,
  };
}

/** Back-compat wrapper for `resolveInlineTokenEdit`. */
export function resolveInlineAttachmentEdit(
  prevText: string,
  nextText: string,
  bindings: readonly InlineTokenBinding[],
  preferredPrevEnd?: number,
): {
  text: string;
  attachments: InlineTokenBinding[];
  removedIds: string[];
  caret: number | null;
} {
  const res = resolveInlineTokenEdit(prevText, nextText, bindings, preferredPrevEnd);
  return {
    text: res.text,
    attachments: res.tokens,
    removedIds: res.removed
      .filter((b): b is InlineAttachmentBinding => b.kind === "attachment")
      .map((b) => b.attachmentId),
    caret: res.caret,
  };
}

/**
 * Snaps a collapsed caret that landed strictly inside any inline token
 * to its nearest boundary (matching directional arrow movement when known).
 */
export function snapCaretAroundInlineAttachments(
  start: number,
  end: number,
  prevStart: number | undefined,
  bindings: readonly InlineTokenBinding[],
): { start: number; end: number } | null {
  if (start !== end || bindings.length === 0) return null;
  for (const b of bindings) {
    if (start > b.start && start < b.end) {
      const target = prevStart !== undefined && prevStart >= b.end ? b.start : b.end;
      return { start: target, end: target };
    }
  }
  return null;
}

/**
 * Finds an `@` mention query while treating inline `\uFFFC` tokens as clean word boundaries.
 */
export function findSafeComposerMentionQuery(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  targets: readonly ComposerMention[] | undefined,
  mentionBindings: readonly ComposerMentionBinding[],
  inlineTokens: readonly InlineTokenBinding[],
) {
  const normalized = normalizeDraftForTriggerMatch(text);
  const query = composerMentionQuery(
    normalized,
    selectionStart,
    selectionEnd,
    targets,
    mentionBindings,
  );
  if (!query) return null;
  if (inlineTokens.some((t) => t.start < query.end && t.end > query.start)) return null;
  return query;
}

/**
 * Finds a slash query without ever letting `query.start` swallow an inline token,
 * treating inline `\uFFFC` sentinels as clean word boundaries so `[img]/` works immediately.
 */
export function findSafeComposerSlashQuery(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  mentionBindings: readonly ComposerMentionRange[],
  inlineTokens: readonly InlineTokenBinding[],
  allowBareMidMessage = false,
): ComposerMentionQuery | null {
  if (selectionStart !== selectionEnd) return null;
  const allBindings: ComposerMentionRange[] = [
    ...mentionBindings,
    ...inlineTokens.map((t) => ({ start: t.start, end: t.end })),
  ];
  // Never trigger inside an inline token.
  if (inlineTokens.some((t) => selectionStart > t.start && selectionStart < t.end)) return null;

  const normalized = normalizeDraftForTriggerMatch(text);
  const base = composerSlashQuery(normalized, selectionStart, selectionEnd, allBindings);
  if (base) {
    // Clamp `start` so it never reaches back across any inline token before the `/`.
    const slashPos = normalized.lastIndexOf("/", base.end - 1);
    const prevTokenEnd = inlineTokens
      .filter((t) => t.end <= slashPos)
      .reduce((max, t) => Math.max(max, t.end), 0);
    if (prevTokenEnd > base.start) {
      return { start: slashPos, end: base.end, query: base.query };
    }
    return base;
  }

  if (!allowBareMidMessage) return null;
  // Support bare `/` (or `/query`) opened explicitly from `+ → 使用技能` at any cursor position.
  for (let slash = selectionStart - 1; slash >= 0 && normalized[slash] !== "\n"; slash--) {
    if (normalized[slash] !== "/") continue;
    if (slash > 0 && !/\s/.test(normalized[slash - 1]!)) return null;
    if (allBindings.some((b) => slash >= b.start && slash < b.end)) return null;
    const query = normalized.slice(slash + 1, selectionStart);
    if (/[\s/]/.test(query)) return null;
    return { start: slash, end: selectionStart, query };
  }
  return null;
}

/**
 * Removes transient inline tokens before persisting a draft to localStorage,
 * keeping mention binding offsets accurate.
 */
export function stripInlineAttachmentsForStorage(
  text: string,
  mentions: readonly ComposerMentionBinding[],
  bindings: readonly InlineTokenBinding[],
): { text: string; bindings: ComposerMentionBinding[] } {
  if (bindings.length === 0) return { text, bindings: [...mentions] };
  let outText = text;
  let outMentions = [...mentions];
  const sortedDesc = [...bindings].sort((a, b) => b.start - a.start);
  for (const b of sortedDesc) {
    if (b.start < 0 || b.end > outText.length || outText.slice(b.start, b.end) !== b.token) {
      continue;
    }
    outText = `${outText.slice(0, b.start)}${outText.slice(b.end)}`;
    outMentions = shiftMentionsForReplace(outMentions, b.start, b.end, 0);
  }
  return { text: outText, bindings: outMentions };
}

/**
 * Serializes draft text for sending:
 * - Strips inline `skill`, `command`, and `reference` tokens from visible text
 *   (skill/command are applied via `serializeComposerPrompt` / `buildPrompt`; references
 *   carry their hidden context through `stagedContexts`)
 * - For inline `attachment` tokens:
 *   - No other non-whitespace words -> `""`
 *   - Multiple inline attachments, OR an attachment placed mid-sentence (words on both sides)
 *     -> replaces each attachment token with `[图1]` / `[file]`
 *   - Single attachment sitting at the very start or very end of text
 *     -> strips cleanly so plain captions stay crisp
 */
export function serializeDraftWithInlineAttachments(
  text: string,
  mentions: readonly ComposerMentionBinding[],
  bindings: readonly InlineTokenBinding[],
): { text: string; bindings: ComposerMentionBinding[] } {
  if (bindings.length === 0) return { text, bindings: [...mentions] };

  // 1. Strip non-attachment tokens first (skill / command / reference).
  let workingText = text;
  let workingMentions = [...mentions];
  let workingAttachments: InlineAttachmentBinding[] = [];
  const sortedAsc = [...bindings].sort((a, b) => a.start - b.start);

  // Build updated positions as we remove non-attachment tokens left-to-right.
  let offsetShift = 0;
  for (const b of sortedAsc) {
    const curStart = b.start - offsetShift;
    const curEnd = b.end - offsetShift;
    if (curStart < 0 || curEnd > workingText.length || workingText.slice(curStart, curEnd) !== b.token) {
      continue;
    }
    if (b.kind === "attachment") {
      workingAttachments.push({ ...b, start: curStart, end: curEnd });
    } else {
      workingText = `${workingText.slice(0, curStart)}${workingText.slice(curEnd)}`;
      workingMentions = shiftMentionsForReplace(workingMentions, curStart, curEnd, 0);
      offsetShift += curEnd - curStart;
    }
  }

  if (workingAttachments.length === 0) {
    const leadTrim = workingText.length - workingText.trimStart().length;
    const trimmed = workingText.trim();
    if (leadTrim > 0) {
      workingMentions = workingMentions.map((m) => ({
        ...m,
        start: Math.max(0, m.start - leadTrim),
        end: Math.max(0, m.end - leadTrim),
      }));
    }
    return { text: trimmed, bindings: workingMentions };
  }

  const stripped = stripInlineAttachmentsForStorage(workingText, workingMentions, workingAttachments);
  if (stripped.text.trim().length === 0) {
    return { text: "", bindings: [] };
  }

  const keepLabels =
    workingAttachments.length > 1 ||
    workingAttachments.some(
      (b) =>
        workingText.slice(0, b.start).trim().length > 0 &&
        workingText.slice(b.end).trim().length > 0,
    );

  let outText = workingText;
  let outMentions = [...workingMentions];
  const sortedDesc = [...workingAttachments].reverse();
  for (const b of sortedDesc) {
    const replacement = keepLabels ? `[${b.label}]` : "";
    outText = `${outText.slice(0, b.start)}${replacement}${outText.slice(b.end)}`;
    outMentions = shiftMentionsForReplace(outMentions, b.start, b.end, replacement.length);
  }
  if (!keepLabels) {
    const leadTrim = outText.length - outText.trimStart().length;
    outText = outText.trim();
    if (leadTrim > 0) {
      outMentions = outMentions.map((m) => ({
        ...m,
        start: Math.max(0, m.start - leadTrim),
        end: Math.max(0, m.end - leadTrim),
      }));
    }
  }
  return { text: outText, bindings: outMentions };
}
