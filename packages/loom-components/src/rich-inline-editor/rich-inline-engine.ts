/**
 * Pure DOM & linear-offset engine for controlled `contentEditable` rich inline editors.
 *
 * Keeps a linear string `value` where every atomic inline widget (image thumbnail, file/media pill,
 * mention badge, etc.) occupies exactly one `\uFFFC` sentinel character. React renders each widget
 * through a portal into a stable `contentEditable="false"` host `<span>` managed by `hostMap`, so
 * typing, IME composition, selection, and per-line adaptive line height all work natively without
 * textarea mirror hacks or widget flicker.
 */

export const RICH_INLINE_SENTINEL = "\uFFFC";
export const RICH_TOKEN_HOST_ATTR = "data-inline-token-id";
export const RICH_TOKEN_KIND_ATTR = "data-inline-token-kind";
export const RICH_TRAILING_BR_ATTR = "data-editor-trailing-br";
export const COMPOSER_SELECTION_HIGHLIGHT = "loom-composer-selection";

export interface RichInlineToken {
  readonly id: string;
  readonly kind: "image" | "pill";
  /** Inclusive character index of the `\uFFFC` sentinel in `value`. */
  readonly start: number;
  /** Exclusive character index (`start + 1`). */
  readonly end: number;
  /** If true, keyboard Backspace/Delete skips over this token instead of removing it. */
  readonly locked?: boolean;
  /** Optional custom class on the inline host `<span>`. */
  readonly hostClassName?: string;
}

export type RichInlineEngineSegment =
  | { readonly kind: "text"; readonly text: string; readonly start: number; readonly end: number }
  | {
      readonly kind: "token";
      readonly id: string;
      readonly start: number;
      readonly end: number;
      readonly token: RichInlineToken;
    };

export interface RichInlineSnapshot {
  readonly text: string;
  readonly tokenPositions: ReadonlyArray<{ readonly id: string; readonly offset: number }>;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

const BLOCK_TAGS = new Set([
  "DIV",
  "P",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);

function isTokenHostElement(node: Node): node is HTMLSpanElement {
  return (
    node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).hasAttribute(RICH_TOKEN_HOST_ATTR)
  );
}

function isTrailingBr(node: Node): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as HTMLElement).tagName === "BR" &&
    (node as HTMLElement).hasAttribute(RICH_TRAILING_BR_ATTR)
  );
}

/** Splits `text` into ordered flat text and atomic token segments covering `[0, text.length]`. */
export function buildRichInlineTokenSegments(
  text: string,
  tokens: readonly RichInlineToken[],
): RichInlineEngineSegment[] {
  if (tokens.length === 0) {
    return text.length > 0 ? [{ kind: "text", text, start: 0, end: text.length }] : [];
  }

  const valid = tokens
    .filter(
      (tok) =>
        tok.start >= 0 &&
        tok.end === tok.start + 1 &&
        tok.end <= text.length &&
        text[tok.start] === RICH_INLINE_SENTINEL,
    )
    .sort((a, b) => a.start - b.start);

  const segments: RichInlineEngineSegment[] = [];
  let cursor = 0;
  for (const tok of valid) {
    if (tok.start < cursor) continue;
    if (tok.start > cursor) {
      segments.push({
        kind: "text",
        text: text.slice(cursor, tok.start),
        start: cursor,
        end: tok.start,
      });
    }
    segments.push({
      kind: "token",
      id: tok.id,
      start: tok.start,
      end: tok.end,
      token: tok,
    });
    cursor = tok.end;
  }
  if (cursor < text.length) {
    segments.push({
      kind: "text",
      text: text.slice(cursor),
      start: cursor,
      end: text.length,
    });
  }
  return segments;
}

/**
 * Inserts one or more inline tokens at `[selStart, selEnd]` in `value`, shifting existing tokens
 * cleanly and returning the updated value, tokens, and post-insert caret offset.
 */
export function insertRichInlineTokensAt(
  value: string,
  tokens: readonly RichInlineToken[],
  selStart: number,
  selEnd: number,
  insertions: ReadonlyArray<{ readonly id: string; readonly kind: "image" | "pill"; readonly locked?: boolean }>,
): { value: string; tokens: RichInlineToken[]; caret: number; removedIds: string[] } {
  const safeStart = Math.max(0, Math.min(selStart, value.length));
  const safeEnd = Math.max(safeStart, Math.min(selEnd, value.length));
  if (insertions.length === 0) {
    return { value, tokens: [...tokens], caret: safeEnd, removedIds: [] };
  }

  const removedIds: string[] = [];
  const keptBefore: RichInlineToken[] = [];
  const keptAfter: RichInlineToken[] = [];

  for (const tok of tokens) {
    if (tok.start >= safeStart && tok.start < safeEnd) {
      if (tok.locked) {
        keptBefore.push(tok);
      } else {
        removedIds.push(tok.id);
      }
    } else if (tok.start < safeStart) {
      keptBefore.push(tok);
    } else {
      keptAfter.push(tok);
    }
  }

  const insertedSentinels = RICH_INLINE_SENTINEL.repeat(insertions.length);
  const delta = insertedSentinels.length - (safeEnd - safeStart);
  const nextValue = `${value.slice(0, safeStart)}${insertedSentinels}${value.slice(safeEnd)}`;

  const addedTokens: RichInlineToken[] = insertions.map((item, idx) => ({
    id: item.id,
    kind: item.kind,
    start: safeStart + idx,
    end: safeStart + idx + 1,
    ...(item.locked ? { locked: true } : {}),
  }));

  const shiftedAfter: RichInlineToken[] = keptAfter.map((tok) => ({
    ...tok,
    start: tok.start + delta,
    end: tok.end + delta,
  }));

  const nextTokens = [...keptBefore, ...addedTokens, ...shiftedAfter].sort(
    (a, b) => a.start - b.start,
  );
  return {
    value: nextValue,
    tokens: nextTokens,
    caret: safeStart + insertedSentinels.length,
    removedIds,
  };
}

/** Removes a single inline token by `tokenId`, shifting subsequent token offsets cleanly. */
export function removeRichInlineTokenById(
  value: string,
  tokens: readonly RichInlineToken[],
  tokenId: string,
): { value: string; tokens: RichInlineToken[]; removed: boolean } {
  const target = tokens.find((tok) => tok.id === tokenId);
  if (!target || target.start < 0 || target.end > value.length) {
    return { value, tokens: tokens.filter((tok) => tok.id !== tokenId), removed: Boolean(target) };
  }
  const nextValue = `${value.slice(0, target.start)}${value.slice(target.end)}`;
  const nextTokens: RichInlineToken[] = [];
  for (const tok of tokens) {
    if (tok.id === tokenId) continue;
    if (tok.start > target.start) {
      nextTokens.push({ ...tok, start: tok.start - 1, end: tok.end - 1 });
    } else {
      nextTokens.push(tok);
    }
  }
  return { value: nextValue, tokens: nextTokens, removed: true };
}

/**
 * Reconciles `prevTokens` after `prevValue` changes to `nextValue`.
 * Uses live DOM token positions when available (exact even when moving/editing multiple sentinels),
 * falling back to common-prefix/suffix diffing for programmatic edits and key handlers.
 */
export function syncRichInlineTokensWithValue(
  prevValue: string,
  nextValue: string,
  prevTokens: readonly RichInlineToken[],
  liveTokenPositions?: ReadonlyArray<{ readonly id: string; readonly offset: number }>,
): { tokens: RichInlineToken[]; removedIds: string[] } {
  if (prevTokens.length === 0) {
    return { tokens: [], removedIds: [] };
  }

  if (liveTokenPositions) {
    const byId = new Map(prevTokens.map((tok) => [tok.id, tok]));
    const nextTokens: RichInlineToken[] = [];
    const surviving = new Set<string>();
    let validLive = true;

    for (const pos of liveTokenPositions) {
      const existing = byId.get(pos.id);
      if (
        !existing ||
        pos.offset < 0 ||
        pos.offset >= nextValue.length ||
        nextValue[pos.offset] !== RICH_INLINE_SENTINEL
      ) {
        validLive = false;
        break;
      }
      surviving.add(pos.id);
      nextTokens.push({
        ...existing,
        start: pos.offset,
        end: pos.offset + 1,
      });
    }

    if (validLive) {
      nextTokens.sort((a, b) => a.start - b.start);
      const removedIds = prevTokens
        .filter((tok) => !surviving.has(tok.id))
        .map((tok) => tok.id);
      return { tokens: nextTokens, removedIds };
    }
  }

  // Fallback: single-region common prefix + suffix diff.
  let prefix = 0;
  const minLen = Math.min(prevValue.length, nextValue.length);
  while (prefix < minLen && prevValue[prefix] === nextValue[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prevValue[prevValue.length - 1 - suffix] === nextValue[nextValue.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const editStart = prefix;
  const editOldEnd = prevValue.length - suffix;
  const delta = nextValue.length - prevValue.length;

  const nextTokens: RichInlineToken[] = [];
  const removedIds: string[] = [];

  for (const tok of prevTokens) {
    if (tok.start < editStart) {
      if (nextValue[tok.start] === RICH_INLINE_SENTINEL) {
        nextTokens.push(tok);
      } else {
        removedIds.push(tok.id);
      }
    } else if (tok.start >= editOldEnd) {
      const shifted = tok.start + delta;
      if (shifted >= 0 && shifted < nextValue.length && nextValue[shifted] === RICH_INLINE_SENTINEL) {
        nextTokens.push({ ...tok, start: shifted, end: shifted + 1 });
      } else {
        removedIds.push(tok.id);
      }
    } else {
      removedIds.push(tok.id);
    }
  }

  nextTokens.sort((a, b) => a.start - b.start);
  return { tokens: nextTokens, removedIds };
}

/** Serializes a rich-inline value by replacing each token sentinel via `tokenToText`. */
export function serializeRichInlineValue(
  value: string,
  tokens: readonly RichInlineToken[],
  tokenToText: (token: RichInlineToken, index: number) => string,
): string {
  if (!value.includes(RICH_INLINE_SENTINEL)) return value;
  const byOffset = new Map<number, { token: RichInlineToken; index: number }>();
  const sorted = [...tokens].sort((a, b) => a.start - b.start);
  sorted.forEach((token, index) => {
    byOffset.set(token.start, { token, index });
  });

  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === RICH_INLINE_SENTINEL) {
      const entry = byOffset.get(i);
      if (entry) {
        out += tokenToText(entry.token, entry.index);
      }
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Reads the live `contentEditable` DOM into a linear text string (with `\uFFFC` per atomic token),
 * exact token offsets, and linear selection range `[selectionStart, selectionEnd]`.
 */
export function readRichInlineSnapshot(
  root: HTMLElement,
  fallbackSelection?: { start: number; end: number },
): RichInlineSnapshot {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  const hasSelectionInside = Boolean(
    sel &&
      sel.rangeCount > 0 &&
      sel.anchorNode &&
      sel.focusNode &&
      (root === sel.anchorNode || root.contains(sel.anchorNode)) &&
      (root === sel.focusNode || root.contains(sel.focusNode)),
  );
  const anchorNode = hasSelectionInside ? sel!.anchorNode : null;
  const anchorOffset = hasSelectionInside ? sel!.anchorOffset : 0;
  const focusNode = hasSelectionInside ? sel!.focusNode : null;
  const focusOffset = hasSelectionInside ? sel!.focusOffset : 0;

  let text = "";
  const tokenPositions: Array<{ id: string; offset: number }> = [];
  let resolvedAnchor: number | null = null;
  let resolvedFocus: number | null = null;

  const checkBoundary = (container: Node, childIndex: number) => {
    if (anchorNode === container && anchorOffset === childIndex && resolvedAnchor === null) {
      resolvedAnchor = text.length;
    }
    if (focusNode === container && focusOffset === childIndex && resolvedFocus === null) {
      resolvedFocus = text.length;
    }
  };

  const walkChildren = (parent: Node) => {
    const children = parent.childNodes;
    for (let i = 0; i < children.length; i += 1) {
      checkBoundary(parent, i);
      const child = children[i]!;

      if (child.nodeType === Node.TEXT_NODE) {
        const raw = (child as Text).data;
        const cleanStart = text.length;
        if (raw.includes("\u200B")) {
          let clean = "";
          let anchorMapped: number | null = null;
          let focusMapped: number | null = null;
          for (let k = 0; k < raw.length; k += 1) {
            if (anchorNode === child && anchorOffset === k) anchorMapped = cleanStart + clean.length;
            if (focusNode === child && focusOffset === k) focusMapped = cleanStart + clean.length;
            if (raw[k] !== "\u200B") clean += raw[k];
          }
          if (anchorNode === child && anchorOffset >= raw.length) {
            anchorMapped = cleanStart + clean.length;
          }
          if (focusNode === child && focusOffset >= raw.length) {
            focusMapped = cleanStart + clean.length;
          }
          text += clean;
          if (anchorMapped !== null && resolvedAnchor === null) resolvedAnchor = anchorMapped;
          if (focusMapped !== null && resolvedFocus === null) resolvedFocus = focusMapped;
        } else {
          if (anchorNode === child && resolvedAnchor === null) {
            resolvedAnchor = cleanStart + Math.min(anchorOffset, raw.length);
          }
          if (focusNode === child && resolvedFocus === null) {
            resolvedFocus = cleanStart + Math.min(focusOffset, raw.length);
          }
          text += raw;
        }
        continue;
      }

      if (isTokenHostElement(child)) {
        const tokenOffset = text.length;
        const id = child.getAttribute(RICH_TOKEN_HOST_ATTR) ?? "";
        if (
          anchorNode &&
          (anchorNode === child || child.contains(anchorNode)) &&
          resolvedAnchor === null
        ) {
          resolvedAnchor = anchorOffset > 0 ? tokenOffset + 1 : tokenOffset;
        }
        if (
          focusNode &&
          (focusNode === child || child.contains(focusNode)) &&
          resolvedFocus === null
        ) {
          resolvedFocus = focusOffset > 0 ? tokenOffset + 1 : tokenOffset;
        }
        if (id) tokenPositions.push({ id, offset: tokenOffset });
        text += RICH_INLINE_SENTINEL;
        continue;
      }

      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        if (isTrailingBr(el)) continue;
        if (el.tagName === "BR") {
          text += "\n";
          continue;
        }
        const isBlock = BLOCK_TAGS.has(el.tagName);
        if (isBlock && i > 0 && !text.endsWith("\n")) {
          text += "\n";
        }
        if (
          isBlock &&
          el.childNodes.length === 1 &&
          el.firstChild?.nodeType === Node.ELEMENT_NODE &&
          (el.firstChild as HTMLElement).tagName === "BR"
        ) {
          checkBoundary(el, 0);
          if (i === 0) text += "\n";
          checkBoundary(el, 1);
          continue;
        }
        walkChildren(el);
      }
    }
    checkBoundary(parent, children.length);
  };

  walkChildren(root);

  const clampedFallbackStart = Math.max(
    0,
    Math.min(fallbackSelection?.start ?? text.length, text.length),
  );
  const clampedFallbackEnd = Math.max(
    clampedFallbackStart,
    Math.min(fallbackSelection?.end ?? clampedFallbackStart, text.length),
  );
  const a = resolvedAnchor ?? clampedFallbackStart;
  const f = resolvedFocus ?? (resolvedAnchor !== null ? resolvedAnchor : clampedFallbackEnd);
  return {
    text,
    tokenPositions,
    selectionStart: Math.min(a, f),
    selectionEnd: Math.max(a, f),
  };
}

const ZWS = "\u200B";

function visibleTextLength(data: string): number {
  if (!data.includes(ZWS)) return data.length;
  let count = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (data[i] !== ZWS) count += 1;
  }
  return count;
}

function visibleOffsetToRawOffset(data: string, visibleOffset: number): number {
  if (!data.includes(ZWS)) return Math.max(0, Math.min(visibleOffset, data.length));
  let seen = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (seen === visibleOffset && data[i] !== ZWS) return i;
    if (data[i] !== ZWS) seen += 1;
  }
  return data.length;
}

function resolveDomPosition(
  root: HTMLElement,
  targetOffset: number,
): { node: Node; offset: number } {
  const clamped = Math.max(0, targetOffset);
  let cursor = 0;
  const children = root.childNodes;

  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;

    if (isTrailingBr(child)) {
      return { node: root, offset: i };
    }

    if (child.nodeType === Node.TEXT_NODE) {
      const data = (child as Text).data;
      const len = visibleTextLength(data);
      if (len === 0) {
        // Zero-width caret anchor adjacent to an atomic inline token.
        if (clamped === cursor) {
          const prev = i > 0 ? children[i - 1] : null;
          return { node: child, offset: prev && isTokenHostElement(prev) ? data.length : 0 };
        }
        continue;
      }
      if (clamped <= cursor + len) {
        return { node: child, offset: visibleOffsetToRawOffset(data, clamped - cursor) };
      }
      cursor += len;
      continue;
    }

    if (isTokenHostElement(child)) {
      if (clamped === cursor) {
        const prev = i > 0 ? children[i - 1] : null;
        if (prev?.nodeType === Node.TEXT_NODE) {
          return { node: prev, offset: (prev as Text).data.length };
        }
        return { node: root, offset: i };
      }
      cursor += 1;
      if (clamped === cursor) {
        const next = i + 1 < children.length ? children[i + 1] : null;
        if (next?.nodeType === Node.TEXT_NODE) {
          const nextData = (next as Text).data;
          return { node: next, offset: nextData === ZWS ? nextData.length : 0 };
        }
        return { node: root, offset: i + 1 };
      }
      continue;
    }

    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement;
      if (el.tagName === "BR") {
        if (clamped === cursor) return { node: root, offset: i };
        cursor += 1;
        if (clamped === cursor) return { node: root, offset: i + 1 };
        continue;
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let textNode = walker.nextNode() as Text | null;
      while (textNode) {
        const len = visibleTextLength(textNode.data);
        if (clamped <= cursor + len) {
          return { node: textNode, offset: visibleOffsetToRawOffset(textNode.data, clamped - cursor) };
        }
        cursor += len;
        textNode = walker.nextNode() as Text | null;
      }
    }
  }

  const last = children[children.length - 1];
  if (last && isTrailingBr(last)) {
    return { node: root, offset: children.length - 1 };
  }
  if (last?.nodeType === Node.TEXT_NODE) {
    return { node: last, offset: (last as Text).data.length };
  }
  return { node: root, offset: children.length };
}

/** Applies a linear selection `[start, end]` onto the browser Selection inside `root`. */
export function setRichInlineSelection(root: HTMLElement, start: number, end: number): void {
  if (typeof window === "undefined") return;
  const sel = window.getSelection();
  if (!sel) return;
  const safeStart = Math.max(0, Math.min(start, end));
  const safeEnd = Math.max(safeStart, end);
  const startPos = resolveDomPosition(root, safeStart);
  const endPos = safeEnd === safeStart ? startPos : resolveDomPosition(root, safeEnd);
  try {
    const range = document.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // Ignore transient DOM detachment in tests/unmount.
  }
}

type ExpectedDomSlot =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "token"; readonly id: string; readonly className: string; readonly token: RichInlineToken }
  | { readonly kind: "trailing-br" };

/**
 * Expands logical segments into physical DOM slots, inserting `\u200B` caret anchor Text nodes
 * around atomic `contenteditable="false"` tokens whenever they sit at the start/end of the editor
 * or directly adjacent to another token. This prevents Blink/WebKit from canonicalizing the caret
 * backwards across a trailing token when typing immediately after inserting an image.
 */
function buildExpectedDomSlots(
  segments: readonly RichInlineEngineSegment[],
  needsTrailingBr: boolean,
  getHostClassName: (token: RichInlineToken) => string,
): ExpectedDomSlot[] {
  const slots: ExpectedDomSlot[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.kind === "text") {
      slots.push({ kind: "text", text: seg.text });
      continue;
    }
    if (slots.length === 0 || slots[slots.length - 1]?.kind === "token") {
      slots.push({ kind: "text", text: ZWS });
    }
    slots.push({
      kind: "token",
      id: seg.id,
      className: getHostClassName(seg.token),
      token: seg.token,
    });
    const next = segments[i + 1];
    if (!next || next.kind === "token") {
      slots.push({ kind: "text", text: ZWS });
    }
  }
  if (needsTrailingBr) {
    slots.push({ kind: "trailing-br" });
  }
  return slots;
}

function domMatchesSlots(root: HTMLElement, slots: readonly ExpectedDomSlot[]): boolean {
  if (root.childNodes.length !== slots.length) return false;
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const node = root.childNodes[i]!;
    if (slot.kind === "text") {
      if (node.nodeType !== Node.TEXT_NODE || (node as Text).data !== slot.text) return false;
    } else if (slot.kind === "trailing-br") {
      if (!isTrailingBr(node)) return false;
    } else {
      if (
        !isTokenHostElement(node) ||
        node.getAttribute(RICH_TOKEN_HOST_ATTR) !== slot.id ||
        node.className !== slot.className
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Reconciles `root.childNodes` to match `segments` while preserving existing token host spans
 * in `hostMap` so React portals mounted inside atomic tokens never flicker or unmount.
 */
export function reconcileRichInlineDom(
  root: HTMLElement,
  text: string,
  segments: readonly RichInlineEngineSegment[],
  hostMap: Map<string, HTMLSpanElement>,
  getHostClassName: (token: RichInlineToken) => string,
): { mutated: boolean; hostsChanged: boolean } {
  const needsTrailingBr = text.endsWith("\n");
  const slots = buildExpectedDomSlots(segments, needsTrailingBr, getHostClassName);
  if (domMatchesSlots(root, slots)) {
    const activeIds = new Set(
      segments
        .filter((s): s is Extract<RichInlineEngineSegment, { kind: "token" }> => s.kind === "token")
        .map((s) => s.id),
    );
    let hostsChanged = false;
    for (const id of hostMap.keys()) {
      if (!activeIds.has(id)) {
        hostMap.delete(id);
        hostsChanged = true;
      }
    }
    return { mutated: false, hostsChanged };
  }

  let hostsChanged = false;
  const activeIds = new Set<string>();
  const desiredNodes: Node[] = [];

  for (const slot of slots) {
    if (slot.kind === "text") {
      desiredNodes.push(document.createTextNode(slot.text));
    } else if (slot.kind === "trailing-br") {
      const br = document.createElement("br");
      br.setAttribute(RICH_TRAILING_BR_ATTR, "true");
      desiredNodes.push(br);
    } else {
      activeIds.add(slot.id);
      let host = hostMap.get(slot.id);
      if (!host) {
        host = document.createElement("span");
        host.setAttribute("contenteditable", "false");
        host.setAttribute(RICH_TOKEN_HOST_ATTR, slot.id);
        host.setAttribute(RICH_TOKEN_KIND_ATTR, slot.token.kind);
        host.className = slot.className;
        hostMap.set(slot.id, host);
        hostsChanged = true;
      } else if (host.className !== slot.className) {
        host.className = slot.className;
      }
      desiredNodes.push(host);
    }
  }

  for (const id of hostMap.keys()) {
    if (!activeIds.has(id)) {
      hostMap.delete(id);
      hostsChanged = true;
    }
  }

  root.replaceChildren(...desiredNodes);
  return { mutated: true, hostsChanged };
}

type HighlightRegistry = {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
};

type HighlightCtor = new (...ranges: AbstractRange[]) => unknown;

/**
 * Mirrors the active editor selection into `CSS.highlights` so `::highlight(loom-composer-selection)`
 * keeps selection shading hugging text glyph height (~18px) even on lines containing 42px images.
 */
export function syncCustomComposerSelectionHighlight(el: HTMLElement | null): void {
  const cssObj =
    typeof CSS !== "undefined" ? (CSS as unknown as { highlights?: HighlightRegistry }) : null;
  const HighlightClass = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  if (!cssObj?.highlights || !HighlightClass) return;

  if (!el || document.activeElement !== el) {
    cssObj.highlights.delete(COMPOSER_SELECTION_HIGHLIGHT);
    return;
  }
  const sel = window.getSelection();
  if (
    !sel ||
    sel.rangeCount === 0 ||
    sel.isCollapsed ||
    !sel.anchorNode ||
    !sel.focusNode ||
    !(el === sel.anchorNode || el.contains(sel.anchorNode)) ||
    !(el === sel.focusNode || el.contains(sel.focusNode))
  ) {
    cssObj.highlights.delete(COMPOSER_SELECTION_HIGHLIGHT);
    return;
  }
  try {
    cssObj.highlights.set(
      COMPOSER_SELECTION_HIGHLIGHT,
      new HighlightClass(sel.getRangeAt(0).cloneRange()),
    );
  } catch {
    cssObj.highlights.delete(COMPOSER_SELECTION_HIGHLIGHT);
  }
}
