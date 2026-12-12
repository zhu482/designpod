import * as React from "react";
import {
  insertRichInlineTokensAt,
  removeRichInlineTokenById,
  RICH_INLINE_SENTINEL,
  serializeRichInlineValue,
  type RichInlineInputElement,
  type RichInlineSurfaceChangeMeta,
  type RichInlineToken,
} from "@designpod/canvas-components";
import { getCanvasActiveLocale } from "../platform/canvas-locale";

export interface InlineCanvasAttachmentItem {
  readonly id: string;
  readonly kind: "image" | "pill";
  readonly locked?: boolean;
  /** Pin newly added item to the start of the inline surface instead of inserting at the caret. */
  readonly pinToStart?: boolean;
  /** Optional explicit text marker emitted during serialization & matched on hydration (e.g. `@视频1`). */
  readonly serializeTag?: string;
}

/**
 * Serializes a rich-inline prompt into clean plain text for generation & persistence:
 * - Image tokens (`kind === "image"`) receive sequential `<indexPrefix><N>` labels (`图1`, `图2`).
 * - Pill tokens with `serializeTag` (e.g. video/audio reference URLs) emit their tag; other
 *   non-image pills (linked documents/webpages) stay out of prompt text because they are already
 *   forwarded in `references` / `attachments`.
 * - When a single image token sits at the very start before prompt text (and no tagged pills
 *   exist), strips the leading sentinel so single-image prompts stay natural while the reference
 *   remains attached.
 */
export function serializeInlineAttachmentsPrompt(
  richValue: string,
  tokens: readonly RichInlineToken[],
  indexPrefix = "图",
  tagById?: ReadonlyMap<string, string>,
): string {
  if (!richValue.includes(RICH_INLINE_SENTINEL)) return richValue;
  const sorted = [...tokens].sort((a, b) => a.start - b.start);
  const imageTokens = sorted.filter((tok) => tok.kind === "image");
  const hasTaggedPill = Boolean(
    tagById && sorted.some((tok) => tok.kind === "pill" && Boolean(tagById.get(tok.id))),
  );

  if (imageTokens.length === 0 && !hasTaggedPill) {
    return serializeRichInlineValue(richValue, sorted, () => "").replace(/^\s+/, "");
  }

  if (imageTokens.length === 1 && !hasTaggedPill) {
    const firstImage = imageTokens[0]!;
    const beforeFirstImage = richValue.slice(0, firstImage.start).replaceAll(RICH_INLINE_SENTINEL, "");
    if (beforeFirstImage.trim().length === 0) {
      const stripped = serializeRichInlineValue(richValue, sorted, () => "");
      return stripped.replace(/^\s+/, "");
    }
  }

  let imageOrder = 0;
  return serializeRichInlineValue(richValue, sorted, (tok) => {
    if (tok.kind === "image") {
      imageOrder += 1;
      return `${indexPrefix}${imageOrder}`;
    }
    return tagById?.get(tok.id) ?? "";
  }).replace(/^\s+/, "");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Hydrates a controlled rich-inline editor state from persisted `(externalText, items)`:
 * - Matches serialized inline image references (`图1`, `图2`, ...) back into atomic `\uFFFC`
 *   tokens in-place so deselecting/re-selecting a card or reloading preserves exact inline
 *   positions without duplicating `图1图2` as visible plain text.
 * - Prepends any unreferenced items (e.g. non-image pills, or a single leading image whose
 *   `图1` marker was stripped by `serializeInlineAttachmentsPrompt`) at the start.
 */
export function hydrateInlineAttachmentsState(
  externalText: string,
  items: readonly InlineCanvasAttachmentItem[],
  indexPrefix = "图",
): { value: string; tokens: RichInlineToken[] } {
  if (items.length === 0) return { value: externalText, tokens: [] };

  const imageItems = items.filter((item) => item.kind === "image");
  const taggedPills = items.filter((item) => item.kind === "pill" && Boolean(item.serializeTag));
  const placedIds = new Set<string>();
  const inlineTokens: RichInlineToken[] = [];
  let bodyValue = "";

  if (externalText && (imageItems.length > 0 || taggedPills.length > 0)) {
    const tagLookup = new Map<string, InlineCanvasAttachmentItem>();
    imageItems.forEach((item, idx) => {
      const label = `${indexPrefix}${idx + 1}`;
      tagLookup.set(label, item);
      tagLookup.set(`@${label}`, item);
    });
    for (const pill of taggedPills) {
      if (pill.serializeTag) {
        tagLookup.set(pill.serializeTag, pill);
        if (pill.serializeTag.startsWith("@")) {
          tagLookup.set(pill.serializeTag.slice(1), pill);
        }
      }
    }

    const parts: string[] = [];
    if (imageItems.length > 0 && indexPrefix) {
      parts.push(`@?${escapeRegExp(indexPrefix)}\\d+(?!\\d)`);
    }
    for (const pill of taggedPills) {
      if (!pill.serializeTag) continue;
      const bare = pill.serializeTag.startsWith("@") ? pill.serializeTag.slice(1) : pill.serializeTag;
      parts.push(`@?${escapeRegExp(bare)}(?!\\d)`);
    }

    if (parts.length > 0) {
      const pattern = new RegExp(parts.join("|"), "gu");
      let cursor = 0;
      for (const match of externalText.matchAll(pattern)) {
        const full = match[0];
        const start = match.index ?? 0;
        const target = tagLookup.get(full);
        if (!target || placedIds.has(target.id)) continue;

        if (start > cursor) {
          bodyValue += externalText.slice(cursor, start);
        }
        const tokenStart = bodyValue.length;
        bodyValue += RICH_INLINE_SENTINEL;
        inlineTokens.push({
          id: target.id,
          kind: target.kind,
          start: tokenStart,
          end: tokenStart + 1,
          ...(target.locked ? { locked: true } : {}),
        });
        placedIds.add(target.id);
        cursor = start + full.length;
      }
      if (cursor < externalText.length) {
        bodyValue += externalText.slice(cursor);
      }
    } else {
      bodyValue = externalText;
    }
  } else {
    bodyValue = externalText;
  }

  const unplaced = items.filter((item) => !placedIds.has(item.id));
  if (unplaced.length === 0) {
    return { value: bodyValue, tokens: inlineTokens };
  }

  const prefixSentinels = RICH_INLINE_SENTINEL.repeat(unplaced.length);
  const sep =
    bodyValue.length > 0 &&
    !bodyValue.startsWith(RICH_INLINE_SENTINEL) &&
    !/^\s/.test(bodyValue)
      ? " "
      : "";
  const offset = prefixSentinels.length + sep.length;

  const leadingTokens: RichInlineToken[] = unplaced.map((item, idx) => ({
    id: item.id,
    kind: item.kind,
    start: idx,
    end: idx + 1,
    ...(item.locked ? { locked: true } : {}),
  }));
  const shiftedInlineTokens: RichInlineToken[] = inlineTokens.map((tok) => ({
    ...tok,
    start: tok.start + offset,
    end: tok.end + offset,
  }));

  return {
    value: `${prefixSentinels}${sep}${bodyValue}`,
    tokens: [...leadingTokens, ...shiftedInlineTokens],
  };
}

/**
 * Manages bidirectional synchronization between a card's external `(text, attachments)` state
 * and a `RichInlineSurface` controlled `contentEditable` stream so users can freely insert
 * images/pills at the exact caret position, type around them, and delete them via Backspace or `×`.
 */
export function useInlineAttachmentEditor({
  ownerKey,
  externalText,
  items,
  onTextChange,
  onRemoveItem,
  indexPrefix = getCanvasActiveLocale() === "en" ? "Image" : "图",
  commitDebounceMs = 0,
}: {
  ownerKey: string;
  externalText: string;
  items: readonly InlineCanvasAttachmentItem[];
  onTextChange: (plainText: string) => void;
  onRemoveItem?: (id: string) => void;
  indexPrefix?: string;
  commitDebounceMs?: number;
}) {
  const editorRef = React.useRef<RichInlineInputElement | null>(null);
  const savedSelectionRef = React.useRef<{ start: number; end: number } | null>(null);
  const pendingCaretRef = React.useRef<number | null>(null);
  const lastEmittedTextRef = React.useRef<string>(externalText);
  const lastCommittedTextRef = React.useRef<string>(externalText);
  const pendingCommitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCommitTextRef = React.useRef<string | null>(null);
  const commitDebounceMsRef = React.useRef(commitDebounceMs);
  commitDebounceMsRef.current = commitDebounceMs;
  const prevOwnerKeyRef = React.useRef<string>(ownerKey);
  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const tagById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.serializeTag) map.set(item.id, item.serializeTag);
    }
    return map;
  }, [items]);
  const tagByIdRef = React.useRef(tagById);
  tagByIdRef.current = tagById;
  const onTextChangeRef = React.useRef(onTextChange);
  onTextChangeRef.current = onTextChange;

  const [state, setState] = React.useState<{ value: string; tokens: RichInlineToken[] }>(() =>
    hydrateInlineAttachmentsState(externalText, items, indexPrefix),
  );

  const stateRef = React.useRef(state);
  stateRef.current = state;

  // Sync genuine external text changes ONLY (owner switch, post-submit clear, external undo).
  // Deliberately omits `items` from deps so picking a new attachment never triggers a text reset!
  React.useEffect(() => {
    const ownerChanged = prevOwnerKeyRef.current !== ownerKey;
    prevOwnerKeyRef.current = ownerKey;

    if (ownerChanged) {
      if (pendingCommitTimerRef.current !== null) {
        window.clearTimeout(pendingCommitTimerRef.current);
        pendingCommitTimerRef.current = null;
      }
      pendingCommitTextRef.current = null;
      lastCommittedTextRef.current = externalText;
    } else {
      // Do not overwrite in-flight local typing with stale echoed props while debounce timer is pending.
      if (pendingCommitTimerRef.current !== null && externalText === lastCommittedTextRef.current) {
        return;
      }
      if (externalText === lastEmittedTextRef.current) {
        lastCommittedTextRef.current = externalText;
        return;
      }
      if (pendingCommitTimerRef.current !== null) {
        window.clearTimeout(pendingCommitTimerRef.current);
        pendingCommitTimerRef.current = null;
      }
      pendingCommitTextRef.current = null;
      lastCommittedTextRef.current = externalText;
    }
    lastEmittedTextRef.current = externalText;

    const latestItems = itemsRef.current;
    let nextState: { value: string; tokens: RichInlineToken[] };
    if (ownerChanged) {
      nextState = hydrateInlineAttachmentsState(externalText, latestItems, indexPrefix);
    } else {
      const latestById = new Map(latestItems.map((item) => [item.id, item]));
      const survivingItems = stateRef.current.tokens
        .map((tok) => latestById.get(tok.id))
        .filter((item): item is InlineCanvasAttachmentItem => Boolean(item));
      nextState = hydrateInlineAttachmentsState(externalText, survivingItems, indexPrefix);
    }
    stateRef.current = nextState;
    setState(nextState);
  }, [ownerKey, externalText, indexPrefix]);

  React.useEffect(() => {
    return () => {
      if (pendingCommitTimerRef.current !== null) {
        window.clearTimeout(pendingCommitTimerRef.current);
        pendingCommitTimerRef.current = null;
        const pending = pendingCommitTextRef.current;
        pendingCommitTextRef.current = null;
        if (pending !== null && pending !== lastCommittedTextRef.current) {
          lastCommittedTextRef.current = pending;
          onTextChangeRef.current(pending);
        }
      }
    };
  }, []);

  // Sync external attachment additions/removals (from '+' picker, uploads, or canvas edges).
  React.useEffect(() => {
    const current = stateRef.current;
    const itemById = new Map(items.map((item) => [item.id, item]));
    let nextValue = current.value;
    let nextTokens = current.tokens;
    let changed = false;

    // 1. Prune tokens whose attachment no longer exists externally.
    for (const tok of [...nextTokens]) {
      if (!itemById.has(tok.id)) {
        const res = removeRichInlineTokenById(nextValue, nextTokens, tok.id);
        nextValue = res.value;
        nextTokens = res.tokens;
        changed = true;
      }
    }

    // 2. Refresh `kind` / `locked` metadata on existing tokens.
    nextTokens = nextTokens.map((tok) => {
      const meta = itemById.get(tok.id);
      if (!meta) return tok;
      if (tok.kind === meta.kind && Boolean(tok.locked) === Boolean(meta.locked)) return tok;
      changed = true;
      return {
        ...tok,
        kind: meta.kind,
        ...(meta.locked ? { locked: true } : { locked: undefined }),
      };
    });

    // 3. Insert newly added attachments (pinned items at the start; others at the saved caret).
    const presentIds = new Set(nextTokens.map((tok) => tok.id));
    const added = items.filter((item) => !presentIds.has(item.id));
    let focusCaret: number | null = null;
    if (added.length > 0) {
      const addedPinned = added.filter((item) => item.pinToStart);
      const addedAtCaret = added.filter((item) => !item.pinToStart);
      const saved = savedSelectionRef.current;
      savedSelectionRef.current = null;
      let caretStart = saved ? Math.min(saved.start, nextValue.length) : nextValue.length;
      let caretEnd = saved ? Math.min(saved.end, nextValue.length) : nextValue.length;

      if (addedPinned.length > 0) {
        const prevLen = nextValue.length;
        const insertedPinned = insertRichInlineTokensAt(
          nextValue,
          nextTokens,
          0,
          0,
          addedPinned,
        );
        nextValue = insertedPinned.value;
        nextTokens = insertedPinned.tokens;
        const delta = nextValue.length - prevLen;
        caretStart += delta;
        caretEnd += delta;
        focusCaret = insertedPinned.caret;
        changed = true;
      }

      if (addedAtCaret.length > 0) {
        const inserted = insertRichInlineTokensAt(
          nextValue,
          nextTokens,
          caretStart,
          caretEnd,
          addedAtCaret,
        );
        nextValue = inserted.value;
        nextTokens = inserted.tokens;
        focusCaret = inserted.caret;
        changed = true;
      }
    }

    if (!changed) return;

    const nextState = { value: nextValue, tokens: nextTokens };
    stateRef.current = nextState;
    setState(nextState);

    const serialized = serializeInlineAttachmentsPrompt(
      nextValue,
      nextTokens,
      indexPrefix,
      tagByIdRef.current,
    );
    if (serialized !== lastEmittedTextRef.current) {
      if (pendingCommitTimerRef.current !== null) {
        window.clearTimeout(pendingCommitTimerRef.current);
        pendingCommitTimerRef.current = null;
      }
      pendingCommitTextRef.current = null;
      lastEmittedTextRef.current = serialized;
      lastCommittedTextRef.current = serialized;
      onTextChangeRef.current(serialized);
    }

    if (focusCaret !== null) {
      pendingCaretRef.current = focusCaret;
    }
  }, [items, indexPrefix]);

  // Apply post-insert caret strictly after RichInlineSurface commits and reconciles `state.value`.
  React.useEffect(() => {
    const targetCaret = pendingCaretRef.current;
    if (targetCaret === null) return;
    pendingCaretRef.current = null;
    const el = editorRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(targetCaret, targetCaret);
  }, [state.value]);

  const captureSelection = React.useCallback(() => {
    const el = editorRef.current;
    if (!el) {
      const len = stateRef.current.value.length;
      savedSelectionRef.current = { start: len, end: len };
      return;
    }
    savedSelectionRef.current = { start: el.selectionStart, end: el.selectionEnd };
  }, []);

  const commitSerialized = React.useCallback((serialized: string) => {
    if (pendingCommitTimerRef.current !== null) {
      window.clearTimeout(pendingCommitTimerRef.current);
      pendingCommitTimerRef.current = null;
    }
    pendingCommitTextRef.current = null;
    lastEmittedTextRef.current = serialized;
    if (serialized !== lastCommittedTextRef.current) {
      lastCommittedTextRef.current = serialized;
      onTextChangeRef.current(serialized);
    }
  }, []);

  const flushPendingTextChange = React.useCallback((): string => {
    const current = stateRef.current;
    const serialized =
      pendingCommitTextRef.current ??
      serializeInlineAttachmentsPrompt(
        current.value,
        current.tokens,
        indexPrefix,
        tagByIdRef.current,
      );
    if (pendingCommitTimerRef.current !== null) {
      window.clearTimeout(pendingCommitTimerRef.current);
      pendingCommitTimerRef.current = null;
    }
    pendingCommitTextRef.current = null;
    lastEmittedTextRef.current = serialized;
    if (serialized !== lastCommittedTextRef.current) {
      lastCommittedTextRef.current = serialized;
      onTextChangeRef.current(serialized);
    }
    return serialized;
  }, [indexPrefix]);

  const handleEditorChange = React.useCallback(
    (nextValue: string, meta: RichInlineSurfaceChangeMeta) => {
      const nextTokens = [...meta.tokens];
      const nextState = { value: nextValue, tokens: nextTokens };
      stateRef.current = nextState;
      setState(nextState);
      const serialized = serializeInlineAttachmentsPrompt(
        nextValue,
        nextTokens,
        indexPrefix,
        tagByIdRef.current,
      );
      lastEmittedTextRef.current = serialized;
      const delay = commitDebounceMsRef.current;
      const emptyStateFlipped =
        Boolean(lastCommittedTextRef.current.trim()) !== Boolean(serialized.trim());
      if (delay <= 0 || emptyStateFlipped || meta.removedTokenIds.length > 0) {
        commitSerialized(serialized);
      } else {
        pendingCommitTextRef.current = serialized;
        if (pendingCommitTimerRef.current !== null) {
          window.clearTimeout(pendingCommitTimerRef.current);
        }
        pendingCommitTimerRef.current = window.setTimeout(() => {
          pendingCommitTimerRef.current = null;
          const pending = pendingCommitTextRef.current;
          pendingCommitTextRef.current = null;
          if (pending !== null && pending !== lastCommittedTextRef.current) {
            lastCommittedTextRef.current = pending;
            onTextChangeRef.current(pending);
          }
        }, delay);
      }

      if (meta.removedTokenIds.length > 0 && onRemoveItem) {
        for (const removedId of meta.removedTokenIds) {
          onRemoveItem(removedId);
        }
      }
    },
    [commitSerialized, indexPrefix, onRemoveItem],
  );

  const removeItemById = React.useCallback(
    (id: string) => {
      const current = stateRef.current;
      const res = removeRichInlineTokenById(current.value, current.tokens, id);
      if (res.removed) {
        const nextState = { value: res.value, tokens: res.tokens };
        stateRef.current = nextState;
        setState(nextState);
        const serialized = serializeInlineAttachmentsPrompt(
          res.value,
          res.tokens,
          indexPrefix,
          tagByIdRef.current,
        );
        commitSerialized(serialized);
      }
      onRemoveItem?.(id);
    },
    [commitSerialized, indexPrefix, onRemoveItem],
  );

  const swapTokenIds = React.useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) return;
      const current = stateRef.current;
      const fromIdx = current.tokens.findIndex((tok) => tok.id === fromId);
      const toIdx = current.tokens.findIndex((tok) => tok.id === toId);
      if (fromIdx < 0 || toIdx < 0) return;

      const fromTok = current.tokens[fromIdx]!;
      const toTok = current.tokens[toIdx]!;
      const nextTokens = current.tokens.map((tok, index) => {
        if (index === fromIdx) {
          return {
            ...tok,
            id: toTok.id,
            kind: toTok.kind,
            ...(toTok.locked ? { locked: true } : { locked: undefined }),
          };
        }
        if (index === toIdx) {
          return {
            ...tok,
            id: fromTok.id,
            kind: fromTok.kind,
            ...(fromTok.locked ? { locked: true } : { locked: undefined }),
          };
        }
        return tok;
      });
      const nextState = { value: current.value, tokens: nextTokens };
      stateRef.current = nextState;
      setState(nextState);
      const serialized = serializeInlineAttachmentsPrompt(
        nextState.value,
        nextTokens,
        indexPrefix,
        tagByIdRef.current,
      );
      commitSerialized(serialized);
    },
    [commitSerialized, indexPrefix],
  );

  const visibleCharCount = React.useMemo(
    () => state.value.replaceAll(RICH_INLINE_SENTINEL, "").length,
    [state.value],
  );

  return {
    editorRef,
    richValue: state.value,
    tokens: state.tokens,
    visibleCharCount,
    captureSelection,
    flushPendingTextChange,
    handleEditorChange,
    removeItemById,
    swapTokenIds,
  };
}

export interface VideoOmniTokenDescriptor {
  readonly id: string;
  readonly tag: string;
  readonly kind: "image" | "video" | "audio";
}

const VIDEO_OMNI_TAG_PATTERN = /@(?:图|视频|音频|文件|Image|Video|Audio|File)\d+/gu;

/**
 * Parses a video omni prompt containing `@图1` / `@视频1` / `@音频1` tags into a rich-inline
 * stream where every valid tag becomes a single `\uFFFC` atomic widget token.
 */
export function parseVideoOmniRichValue(
  plainText: string,
  itemsByTag: ReadonlyMap<string, VideoOmniTokenDescriptor>,
): {
  richValue: string;
  tokens: RichInlineToken[];
  tokenTagById: Map<string, string>;
} {
  if (!plainText || itemsByTag.size === 0) {
    return { richValue: plainText, tokens: [], tokenTagById: new Map() };
  }

  let richValue = "";
  const tokens: RichInlineToken[] = [];
  const tokenTagById = new Map<string, string>();
  const occurrenceByTag = new Map<string, number>();
  let cursor = 0;

  for (const match of plainText.matchAll(VIDEO_OMNI_TAG_PATTERN)) {
    const full = match[0];
    const start = match.index ?? 0;
    const tagName = full.slice(1);
    const descriptor = itemsByTag.get(tagName);
    if (!descriptor) continue;

    if (start > cursor) {
      richValue += plainText.slice(cursor, start);
    }
    const occ = (occurrenceByTag.get(tagName) ?? 0) + 1;
    occurrenceByTag.set(tagName, occ);
    const tokenId = `omni:${tagName}:${occ}`;
    const tokenStart = richValue.length;
    richValue += RICH_INLINE_SENTINEL;
    tokens.push({
      id: tokenId,
      kind: descriptor.kind === "image" ? "image" : "pill",
      start: tokenStart,
      end: tokenStart + 1,
    });
    tokenTagById.set(tokenId, tagName);
    cursor = start + full.length;
  }

  if (cursor < plainText.length) {
    richValue += plainText.slice(cursor);
  }
  return { richValue, tokens, tokenTagById };
}

/** Serializes a rich-inline video omni stream back into plain text with `@图1` / `@视频1` tags. */
export function serializeVideoOmniRichValue(
  richValue: string,
  tokens: readonly RichInlineToken[],
  tokenTagById: ReadonlyMap<string, string>,
): string {
  return serializeRichInlineValue(richValue, tokens, (tok) => {
    const tag = tokenTagById.get(tok.id);
    return tag ? `@${tag}` : "";
  });
}
