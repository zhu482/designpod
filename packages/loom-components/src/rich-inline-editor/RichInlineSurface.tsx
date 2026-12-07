import { X } from "lucide-react";
import type {
  ClipboardEvent,
  CSSProperties,
  DragEventHandler,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
  UIEvent,
} from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./RichInlineSurface.module.css";
import {
  buildRichInlineTokenSegments,
  RICH_INLINE_SENTINEL,
  readRichInlineSnapshot,
  reconcileRichInlineDom,
  setRichInlineSelection,
  syncCustomComposerSelectionHighlight,
  syncRichInlineTokensWithValue,
  type RichInlineToken,
} from "./rich-inline-engine";

/**
 * DOM element contract for `RichInlineSurface`.
 * Exposes `.value`, `.selectionStart`, `.selectionEnd`, and `.setSelectionRange` alongside
 * standard `HTMLDivElement` APIs so callers, triggers, and tests use linear offsets cleanly.
 */
export type RichInlineInputElement = HTMLDivElement & {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
};

export interface RichInlineSurfaceChangeMeta {
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly isComposing: boolean;
  readonly tokens: readonly RichInlineToken[];
  readonly removedTokenIds: readonly string[];
}

export interface RichInlineSurfaceProps {
  editorRef?: RefObject<RichInlineInputElement | null>;
  value: string;
  tokens: readonly RichInlineToken[];
  renderToken: (
    token: RichInlineToken,
    helpers: { focusCaret: (caret: number) => void },
  ) => ReactNode;
  onChange: (nextValue: string, meta: RichInlineSurfaceChangeMeta) => void;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  ariaLabel?: string;
  testId?: string;
  className?: string;
  wrapperClassName?: string;
  style?: CSSProperties;
  /** Stop Backspace/Delete/Arrow key bubbling so canvas node shortcuts never fire while editing. */
  isolateCanvasKeys?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLDivElement>) => void;
  onFocus?: (event: FocusEvent<HTMLDivElement>) => void;
  onBlur?: (event: FocusEvent<HTMLDivElement>) => void;
  onScroll?: (event: UIEvent<HTMLDivElement>) => void;
  onSelectionChange?: (el: RichInlineInputElement) => void;
  /** Optional custom plain-text serializer for Copy/Cut of inline tokens. */
  serializeClipboardToken?: (token: RichInlineToken) => string;
}

export function RichInlineImageChip({
  src,
  alt,
  badge,
  title,
  onRemove,
  removeLabel,
  locale,
  onFocusEdge,
  draggable = false,
  dropTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: {
  src: string;
  alt: string;
  badge?: string;
  title?: string;
  onRemove?: () => void;
  removeLabel?: string;
  locale?: string | null;
  onFocusEdge?: (side: "before" | "after") => void;
  draggable?: boolean;
  dropTarget?: boolean;
  onDragStart?: DragEventHandler<HTMLSpanElement>;
  onDragOver?: DragEventHandler<HTMLSpanElement>;
  onDragLeave?: DragEventHandler<HTMLSpanElement>;
  onDrop?: DragEventHandler<HTMLSpanElement>;
  onDragEnd?: DragEventHandler<HTMLSpanElement>;
}) {
  const chipRef = useRef<HTMLSpanElement>(null);
  const zh = locale == null || locale === "" || locale.toLowerCase().startsWith("zh");

  return (
    <span
      ref={chipRef}
      title={title ?? alt}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        if (!draggable) {
          event.preventDefault();
        }
        const rect = chipRef.current?.getBoundingClientRect();
        if (rect && onFocusEdge) {
          onFocusEdge(event.clientX < rect.left + rect.width / 2 ? "before" : "after");
        }
      }}
      className={`${styles.imageChip}${draggable ? ` ${styles.imageChipDraggable}` : ""}${dropTarget ? ` ${styles.imageChipDropTarget}` : ""}`}
    >
      <img src={src} alt={alt} draggable={false} className={styles.imageChipImg} />
      {badge ? (
        <span className={styles.imageChipBadge} aria-hidden="true">
          {badge}
        </span>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={removeLabel ?? (zh ? `移除 ${alt}` : `Remove ${alt}`)}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRemove();
          }}
          className={styles.closeBtn}
        >
          <X size={10} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}

export function RichInlinePillChip({
  label,
  tag,
  icon,
  thumbSrc,
  title,
  onRemove,
  removeLabel,
  locale,
  onFocusEdge,
  className = "",
}: {
  label?: string;
  tag?: string;
  icon?: ReactNode;
  thumbSrc?: string;
  title?: string;
  onRemove?: () => void;
  removeLabel?: string;
  locale?: string | null;
  onFocusEdge?: (side: "before" | "after") => void;
  className?: string;
}) {
  const chipRef = useRef<HTMLSpanElement>(null);
  const zh = locale == null || locale === "" || locale.toLowerCase().startsWith("zh");

  return (
    <span
      ref={chipRef}
      title={title ?? [tag, label].filter(Boolean).join(" ")}
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        event.preventDefault();
        const rect = chipRef.current?.getBoundingClientRect();
        if (rect && onFocusEdge) {
          onFocusEdge(event.clientX < rect.left + rect.width / 2 ? "before" : "after");
        }
      }}
      className={`${styles.pillChip}${thumbSrc ? ` ${styles.pillChipHasThumb}` : ""}${className ? ` ${className}` : ""}`}
    >
      {thumbSrc ? (
        <img src={thumbSrc} alt="" draggable={false} className={styles.pillThumb} />
      ) : icon ? (
        <span className={styles.pillIcon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {tag ? <span className={styles.pillTag}>{tag}</span> : null}
      {label ? <span className={styles.pillLabel}>{label}</span> : null}
      {onRemove ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={removeLabel ?? (zh ? `移除 ${tag || label || ""}` : `Remove ${tag || label || ""}`)}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRemove();
          }}
          className={styles.closeBtn}
        >
          <X size={10} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}

function defaultHostClassName(token: RichInlineToken): string {
  if (token.hostClassName) return token.hostClassName;
  return token.kind === "image" ? styles.tokenHostImage! : styles.tokenHostPill!;
}

export function RichInlineSurface({
  editorRef: externalRef,
  value,
  tokens,
  renderToken,
  onChange,
  placeholder,
  disabled = false,
  maxLength,
  ariaLabel,
  testId,
  className = "",
  wrapperClassName = "",
  style,
  isolateCanvasKeys = true,
  onKeyDown,
  onPaste,
  onFocus,
  onBlur,
  onScroll,
  onSelectionChange,
  serializeClipboardToken,
}: RichInlineSurfaceProps) {
  const internalRef = useRef<RichInlineInputElement | null>(null);
  const editorRef = externalRef ?? internalRef;

  const hostMapRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  const [portalEntries, setPortalEntries] = useState<Array<[string, HTMLSpanElement]>>([]);
  const [reconcileTick, setReconcileTick] = useState(0);

  const valueRef = useRef(value);
  valueRef.current = value;
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;

  const selectionRef = useRef<{ start: number; end: number }>({
    start: value.length,
    end: value.length,
  });
  const desiredSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const imeComposingRef = useRef(false);
  const programmaticValueRef = useRef<string | null>(null);

  const segments = useMemo(() => buildRichInlineTokenSegments(value, tokens), [value, tokens]);

  // Attach linear `.value`, `.selectionStart`, `.selectionEnd`, `.setSelectionRange` onto the DOM node.
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;

    const readLiveSelection = () => {
      if (programmaticValueRef.current !== null || desiredSelectionRef.current !== null) {
        return desiredSelectionRef.current ?? selectionRef.current;
      }
      if (typeof document !== "undefined" && document.activeElement === el) {
        const sel = window.getSelection();
        if (
          sel &&
          sel.rangeCount > 0 &&
          sel.anchorNode &&
          (el === sel.anchorNode || el.contains(sel.anchorNode))
        ) {
          const snap = readRichInlineSnapshot(el, selectionRef.current);
          selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
          return selectionRef.current;
        }
      }
      const maxLen = valueRef.current.length;
      const start = Math.max(0, Math.min(selectionRef.current.start, maxLen));
      const end = Math.max(start, Math.min(selectionRef.current.end, maxLen));
      return { start, end };
    };

    Object.defineProperties(el, {
      value: {
        configurable: true,
        get() {
          if (programmaticValueRef.current !== null) return programmaticValueRef.current;
          if (imeComposingRef.current) {
            return readRichInlineSnapshot(el, selectionRef.current).text;
          }
          return valueRef.current;
        },
        set(next: string) {
          const str = String(next ?? "");
          programmaticValueRef.current = str;
          selectionRef.current = { start: str.length, end: str.length };
        },
      },
      selectionStart: {
        configurable: true,
        get() {
          return readLiveSelection().start;
        },
        set(pos: number) {
          const maxLen = (programmaticValueRef.current ?? valueRef.current).length;
          const clamped = Math.max(0, Math.min(Number(pos) || 0, maxLen));
          selectionRef.current = {
            start: clamped,
            end: Math.max(clamped, Math.min(selectionRef.current.end, maxLen)),
          };
          if (programmaticValueRef.current === null && document.activeElement === el) {
            setRichInlineSelection(el, selectionRef.current.start, selectionRef.current.end);
          }
        },
      },
      selectionEnd: {
        configurable: true,
        get() {
          return readLiveSelection().end;
        },
        set(pos: number) {
          const maxLen = (programmaticValueRef.current ?? valueRef.current).length;
          const clamped = Math.max(0, Math.min(Number(pos) || 0, maxLen));
          selectionRef.current = {
            start: Math.min(selectionRef.current.start, clamped),
            end: clamped,
          };
          if (programmaticValueRef.current === null && document.activeElement === el) {
            setRichInlineSelection(el, selectionRef.current.start, selectionRef.current.end);
          }
        },
      },
      setSelectionRange: {
        configurable: true,
        value(start: number, end: number) {
          const maxLen = (programmaticValueRef.current ?? valueRef.current).length;
          const s = Math.max(0, Math.min(Number(start) || 0, maxLen));
          const e = Math.max(s, Math.min(Number(end) || 0, maxLen));
          selectionRef.current = { start: s, end: e };
          if (programmaticValueRef.current === null) {
            desiredSelectionRef.current = null;
            setRichInlineSelection(el, s, e);
            syncCustomComposerSelectionHighlight(el);
          } else {
            desiredSelectionRef.current = { start: s, end: e };
          }
        },
      },
    });
  }, [editorRef]);

  // Reconcile contentEditable DOM whenever controlled value or tokens change (skipped during IME).
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el || imeComposingRef.current) return;

    const wasFocused = document.activeElement === el;
    const desired = desiredSelectionRef.current;
    desiredSelectionRef.current = null;
    const prevSel = desired
      ? { selectionStart: desired.start, selectionEnd: desired.end }
      : wasFocused
        ? readRichInlineSnapshot(el, selectionRef.current)
        : { selectionStart: selectionRef.current.start, selectionEnd: selectionRef.current.end };

    const { mutated, hostsChanged } = reconcileRichInlineDom(
      el,
      value,
      segments,
      hostMapRef.current,
      defaultHostClassName,
    );
    if (hostsChanged) {
      setPortalEntries(Array.from(hostMapRef.current.entries()));
    }
    if ((mutated || desired) && wasFocused) {
      const targetStart = Math.max(0, Math.min(prevSel.selectionStart, value.length));
      const targetEnd = Math.max(targetStart, Math.min(prevSel.selectionEnd, value.length));
      selectionRef.current = { start: targetStart, end: targetEnd };
      setRichInlineSelection(el, targetStart, targetEnd);
      syncCustomComposerSelectionHighlight(el);
    }
  }, [editorRef, value, segments, reconcileTick]);

  // Sync live selection and glyph-hugging highlight.
  useEffect(() => {
    const handleDocSelectionChange = () => {
      const el = editorRef.current;
      if (!el || document.activeElement !== el || imeComposingRef.current) {
        return;
      }
      const sel = window.getSelection();
      if (
        !sel ||
        sel.rangeCount === 0 ||
        !sel.anchorNode ||
        !(el === sel.anchorNode || el.contains(sel.anchorNode))
      ) {
        return;
      }
      const snap = readRichInlineSnapshot(el, selectionRef.current);
      selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
      syncCustomComposerSelectionHighlight(el);
      onSelectionChange?.(el);
    };
    document.addEventListener("selectionchange", handleDocSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleDocSelectionChange);
      if (editorRef.current && document.activeElement === editorRef.current) {
        syncCustomComposerSelectionHighlight(null);
      }
    };
  }, [editorRef, onSelectionChange]);

  const tokenById = useMemo(() => new Map(tokens.map((tok) => [tok.id, tok])), [tokens]);
  const tokenByOffset = useMemo(() => new Map(tokens.map((tok) => [tok.start, tok])), [tokens]);

  const emitChange = (
    nextValue: string,
    selStart: number,
    selEnd: number,
    isComposing: boolean,
    liveTokenPositions?: ReadonlyArray<{ readonly id: string; readonly offset: number }>,
  ) => {
    const boundedValue =
      typeof maxLength === "number" && maxLength > 0 && nextValue.length > maxLength
        ? nextValue.slice(0, maxLength)
        : nextValue;
    const clampedStart = Math.max(0, Math.min(selStart, boundedValue.length));
    const clampedEnd = Math.max(clampedStart, Math.min(selEnd, boundedValue.length));
    const { tokens: nextTokens, removedIds } = syncRichInlineTokensWithValue(
      valueRef.current,
      boundedValue,
      tokensRef.current,
      boundedValue === nextValue ? liveTokenPositions : undefined,
    );
    onChange(boundedValue, {
      selectionStart: clampedStart,
      selectionEnd: clampedEnd,
      isComposing,
      tokens: nextTokens,
      removedTokenIds: removedIds,
    });
  };

  const focusCaretAt = (caret: number) => {
    const el = editorRef.current;
    if (!el || disabled) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(caret, caret);
    onSelectionChange?.(el);
  };

  const handleInput = (event: FormEvent<HTMLDivElement>) => {
    const el = editorRef.current;
    if (!el) return;
    const nativeEvent = event.nativeEvent as InputEvent;
    const isComposing = Boolean(nativeEvent?.isComposing) || imeComposingRef.current;

    if (programmaticValueRef.current !== null) {
      const nextVal = programmaticValueRef.current;
      programmaticValueRef.current = null;
      const start = Math.max(0, Math.min(selectionRef.current.start, nextVal.length));
      const end = Math.max(start, Math.min(selectionRef.current.end, nextVal.length));
      selectionRef.current = { start, end };
      desiredSelectionRef.current = { start, end };
      emitChange(nextVal, start, end, isComposing);
      return;
    }

    const snap = readRichInlineSnapshot(el, selectionRef.current);
    desiredSelectionRef.current = null;
    selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
    emitChange(snap.text, snap.selectionStart, snap.selectionEnd, isComposing, snap.tokenPositions);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isolateCanvasKeys) {
      // Prevent ReactFlow / canvas root shortcuts (Backspace delete node, Space pan, Arrow nudge)
      // from stealing key events while typing inside an embedded card composer.
      if (
        event.key === "Backspace" ||
        event.key === "Delete" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === " "
      ) {
        event.stopPropagation();
      }
    }

    const el = editorRef.current;
    onKeyDown?.(event);
    if (event.defaultPrevented || !el || disabled) return;
    if (imeComposingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;

    const cur = valueRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;

    // Normalize Enter (newline when parent did not submit) so browsers never create messy <div>/<p> trees.
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const next = `${cur.slice(0, start)}\n${cur.slice(end)}`;
      const caret = start + 1;
      selectionRef.current = { start: caret, end: caret };
      desiredSelectionRef.current = { start: caret, end: caret };
      emitChange(next, caret, caret, false);
      return;
    }

    // Atomic Backspace directly after an inline token sentinel.
    if (
      event.key === "Backspace" &&
      start === end &&
      start > 0 &&
      cur[start - 1] === RICH_INLINE_SENTINEL &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const targetTok = tokenByOffset.get(start - 1);
      if (targetTok?.locked) {
        el.setSelectionRange(start - 1, start - 1);
        onSelectionChange?.(el);
        return;
      }
      const next = `${cur.slice(0, start - 1)}${cur.slice(start)}`;
      const caret = start - 1;
      selectionRef.current = { start: caret, end: caret };
      desiredSelectionRef.current = { start: caret, end: caret };
      emitChange(next, caret, caret, false);
      return;
    }

    // Atomic Delete directly before an inline token sentinel.
    if (
      event.key === "Delete" &&
      start === end &&
      start < cur.length &&
      cur[start] === RICH_INLINE_SENTINEL &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const targetTok = tokenByOffset.get(start);
      if (targetTok?.locked) {
        el.setSelectionRange(start + 1, start + 1);
        onSelectionChange?.(el);
        return;
      }
      const next = `${cur.slice(0, start)}${cur.slice(start + 1)}`;
      selectionRef.current = { start, end: start };
      desiredSelectionRef.current = { start, end: start };
      emitChange(next, start, start, false);
      return;
    }

    // Smooth ArrowLeft / ArrowRight across contentEditable="false" atomic tokens.
    if (
      event.key === "ArrowLeft" &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      start === end &&
      start > 0 &&
      cur[start - 1] === RICH_INLINE_SENTINEL
    ) {
      event.preventDefault();
      el.setSelectionRange(start - 1, start - 1);
      onSelectionChange?.(el);
      return;
    }

    if (
      event.key === "ArrowRight" &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      start === end &&
      start < cur.length &&
      cur[start] === RICH_INLINE_SENTINEL
    ) {
      event.preventDefault();
      el.setSelectionRange(start + 1, start + 1);
      onSelectionChange?.(el);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    onPaste?.(event);
    if (event.defaultPrevented || disabled) return;
    const el = editorRef.current;
    const clipboardData = event.clipboardData;
    if (!el || !clipboardData) return;
    const text = clipboardData.getData("text/plain");
    event.preventDefault();
    if (!text) return;
    const cur = valueRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = `${cur.slice(0, start)}${text}${cur.slice(end)}`;
    const caret = start + text.length;
    selectionRef.current = { start: caret, end: caret };
    desiredSelectionRef.current = { start: caret, end: caret };
    emitChange(next, caret, caret, false);
  };

  const handleCopyOrCut = (event: ClipboardEvent<HTMLDivElement>, isCut: boolean) => {
    const el = editorRef.current;
    if (!el || !event.clipboardData) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) return;
    const raw = valueRef.current.slice(start, end);
    if (!raw.includes(RICH_INLINE_SENTINEL)) return;
    event.preventDefault();
    let clean = "";
    for (let i = start; i < end; i += 1) {
      const ch = valueRef.current[i]!;
      if (ch === RICH_INLINE_SENTINEL) {
        const tok = tokenByOffset.get(i);
        if (tok && serializeClipboardToken) {
          clean += serializeClipboardToken(tok);
        }
      } else {
        clean += ch;
      }
    }
    event.clipboardData.setData("text/plain", clean);
    if (isCut && !disabled) {
      const next = `${valueRef.current.slice(0, start)}${valueRef.current.slice(end)}`;
      selectionRef.current = { start, end: start };
      desiredSelectionRef.current = { start, end: start };
      emitChange(next, start, start, false);
    }
  };

  return (
    <div className={`${styles.wrapper}${wrapperClassName ? ` ${wrapperClassName}` : ""}`}>
      {placeholder && value.length === 0 ? (
        <span aria-hidden="true" className={styles.placeholder}>
          {placeholder}
        </span>
      ) : null}
      <div
        ref={editorRef}
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-composer-input="true"
        data-testid={testId}
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        dir="auto"
        spellCheck={true}
        style={style}
        onScroll={onScroll}
        onInput={handleInput}
        onCompositionStart={() => {
          imeComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          imeComposingRef.current = false;
          const el = editorRef.current;
          if (!el) return;
          const snap = readRichInlineSnapshot(el, selectionRef.current);
          selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
          desiredSelectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
          emitChange(snap.text, snap.selectionStart, snap.selectionEnd, false, snap.tokenPositions);
          setReconcileTick((n) => n + 1);
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onCopy={(event) => handleCopyOrCut(event, false)}
        onCut={(event) => handleCopyOrCut(event, true)}
        onFocus={(event) => {
          const el = editorRef.current;
          if (el && desiredSelectionRef.current === null) {
            const sel = window.getSelection();
            if (
              sel &&
              sel.rangeCount > 0 &&
              sel.anchorNode &&
              (el === sel.anchorNode || el.contains(sel.anchorNode))
            ) {
              const snap = readRichInlineSnapshot(el, selectionRef.current);
              selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
            }
          }
          syncCustomComposerSelectionHighlight(el);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          imeComposingRef.current = false;
          syncCustomComposerSelectionHighlight(null);
          onBlur?.(event);
        }}
        className={`${styles.editor}${className ? ` ${className}` : ""}`}
      />
      {portalEntries.map(([tokenId, hostEl]) => {
        const tok = tokenById.get(tokenId);
        if (!tok) return null;
        return createPortal(renderToken(tok, { focusCaret: focusCaretAt }), hostEl, tokenId);
      })}
    </div>
  );
}
