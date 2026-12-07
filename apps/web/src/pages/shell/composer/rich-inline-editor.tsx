import { useLingui } from "@lingui/react/macro";
import type { ComposerMention, ComposerMentionBinding } from "@opendesignbot/core";
import { Layers, Palette, Sparkles, X, Zap } from "lucide-react";
import type {
  ClipboardEvent,
  CSSProperties,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  RefObject,
  UIEvent,
} from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PendingAttachment } from "../chat/chat-shared";
import { InlineAttachmentGlyph, InlineAttachmentHoverCard } from "./composer-mentions";
import type { InlineAttachmentBinding, InlineTokenBinding } from "./inline-attachments";
import { INLINE_TOKEN_SENTINEL } from "./inline-attachments";
import {
  buildRichInlineSegments,
  readRichEditorSnapshot,
  reconcileRichEditorDom,
  setRichEditorSelection,
} from "./rich-inline-dom";

const COMPOSER_SELECTION_HIGHLIGHT = "loom-composer-selection";

type HighlightRegistry = {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
};

type HighlightCtor = new (...ranges: AbstractRange[]) => unknown;

function syncCustomSelectionHighlight(el: HTMLElement | null) {
  const cssObj = typeof CSS !== "undefined" ? (CSS as unknown as { highlights?: HighlightRegistry }) : null;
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

/**
 * DOM element contract for the `contentEditable` rich inline composer input.
 * Exposes linear `.value`, `.selectionStart`, `.selectionEnd`, and `.setSelectionRange`
 * alongside native `HTMLDivElement` APIs so triggers, shortcuts, focus management,
 * and tests operate on exact linear offsets with zero mirror/space hacks.
 */
export type ComposerInputElement = HTMLDivElement & {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
};

function RichInlineAttachmentWidget({
  binding,
  attachment,
  onRemove,
  onFocusCaret,
}: {
  binding: InlineAttachmentBinding;
  attachment: PendingAttachment;
  onRemove?: (attachment: PendingAttachment) => void;
  onFocusCaret?: (caret: number) => void;
}) {
  const { t } = useLingui();
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const chipRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const openPreview = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    const rect = chipRef.current?.getBoundingClientRect();
    if (rect) setAnchorRect(rect);
  };
  const scheduleClose = () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setAnchorRect(null), 90);
  };

  const focusEdgeFromClick = (clientX: number) => {
    const rect = chipRef.current?.getBoundingClientRect();
    if (rect && clientX < rect.left + rect.width / 2) {
      onFocusCaret?.(binding.start);
    } else {
      onFocusCaret?.(binding.end);
    }
  };

  if (binding.isImage && attachment.previewUrl) {
    return (
      <>
        <span
          ref={chipRef}
          data-testid="inline-attachment-chip"
          data-attachment-id={attachment.id}
          onMouseEnter={openPreview}
          onMouseLeave={scheduleClose}
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest("button")) return;
            event.preventDefault();
            focusEdgeFromClick(event.clientX);
          }}
          className="group relative inline-flex size-[42px] shrink-0 cursor-pointer select-none items-center justify-center rounded-[6px] border border-[#E6E7EB]/90 bg-[#F5F5F7] dark:border-border dark:bg-muted"
        >
          <img
            src={attachment.previewUrl}
            alt={attachment.file.name}
            draggable={false}
            className="size-full rounded-[5px] object-cover"
          />
          {onRemove ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={t`Remove ${attachment.file.name}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation();
                setAnchorRect(null);
                onRemove(attachment);
              }}
              className="absolute -end-[5px] -top-[5px] grid size-4 scale-90 place-items-center rounded-full bg-[#141518] text-white opacity-0 shadow-sm transition-[opacity,transform] duration-120 ease-out hover:bg-[#26282E] focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100 dark:bg-foreground dark:text-background"
            >
              <X size={10} strokeWidth={2.2} />
            </button>
          ) : null}
        </span>
        {anchorRect ? (
          <InlineAttachmentHoverCard
            attachment={attachment}
            anchorRect={anchorRect}
            onEnter={openPreview}
            onLeave={scheduleClose}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <span
        ref={chipRef}
        data-testid="inline-attachment-chip"
        data-attachment-id={attachment.id}
        onMouseEnter={openPreview}
        onMouseLeave={scheduleClose}
        onMouseDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          event.preventDefault();
          focusEdgeFromClick(event.clientX);
        }}
        className="group relative inline-flex h-[26px] max-w-[180px] cursor-default select-none items-center gap-1 rounded-[6px] border border-[#E6E7EB]/70 bg-[#EFEFF2] px-2 text-[12px] font-medium leading-4 text-[#141518] transition-colors duration-120 ease-out hover:border-[#8E929B]/55 hover:bg-[#E6E7EB] dark:border-border dark:bg-muted dark:text-foreground dark:hover:bg-accent"
      >
        <InlineAttachmentGlyph file={attachment.file} size={14} />
        <span className="truncate whitespace-nowrap">{binding.label}</span>
        {onRemove ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t`Remove ${attachment.file.name}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              setAnchorRect(null);
              onRemove(attachment);
            }}
            className="absolute end-1 top-1/2 grid size-4 -translate-y-1/2 scale-90 place-items-center rounded-full bg-white text-[#141518] opacity-0 shadow-2xs ring-2 ring-[#E6E7EB] transition-[opacity,transform] duration-120 ease-out hover:bg-white focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100 dark:bg-card dark:text-foreground dark:ring-accent"
          >
            <X size={11} strokeWidth={2} />
          </button>
        ) : null}
      </span>
      {anchorRect ? (
        <InlineAttachmentHoverCard
          attachment={attachment}
          anchorRect={anchorRect}
          onEnter={openPreview}
          onLeave={scheduleClose}
        />
      ) : null}
    </>
  );
}

function RichInlinePillWidget({
  binding,
  onRemove,
  onFocusCaret,
}: {
  binding: Exclude<InlineTokenBinding, InlineAttachmentBinding>;
  onRemove?: (binding: InlineTokenBinding) => void;
  onFocusCaret?: (caret: number) => void;
}) {
  const { t } = useLingui();
  const pillRef = useRef<HTMLSpanElement>(null);
  const testId =
    binding.kind === "skill"
      ? "skill-chip"
      : binding.kind === "command"
        ? "loom-command-chip"
        : (binding.testId ?? "staged-reference-chip");
  const removeLabel =
    binding.kind === "skill"
      ? t`Remove skill ${binding.label}`
      : binding.kind === "command"
        ? t`Remove ${binding.label}`
        : t`Remove reference ${binding.label}`;

  return (
    <span
      ref={pillRef}
      data-testid={testId}
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        event.preventDefault();
        const rect = pillRef.current?.getBoundingClientRect();
        if (rect && event.clientX < rect.left + rect.width / 2) {
          onFocusCaret?.(binding.start);
        } else {
          onFocusCaret?.(binding.end);
        }
      }}
      className="group relative inline-flex h-[26px] cursor-default select-none items-center gap-1 rounded-[6px] border border-[#E6E7EB]/70 bg-[#EFEFF2] px-2 text-[12px] font-medium leading-4 text-[#141518] transition-colors duration-120 ease-out hover:border-[#8E929B]/55 hover:bg-[#E6E7EB] dark:border-border dark:bg-muted dark:text-foreground dark:hover:bg-accent"
    >
      {binding.kind === "skill" ? (
        <Sparkles
          size={14}
          strokeWidth={1.6}
          className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
        />
      ) : binding.kind === "command" ? (
        <Zap
          size={14}
          strokeWidth={1.6}
          className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
        />
      ) : binding.refId.includes("design-system") ||
        binding.label.startsWith("设计规范") ||
        binding.label.startsWith("Design System") ? (
        <Palette
          size={14}
          strokeWidth={1.6}
          className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
        />
      ) : (
        <Layers
          size={14}
          strokeWidth={1.6}
          className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
        />
      )}
      <span className="whitespace-nowrap">{binding.label}</span>
      {onRemove ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={removeLabel}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onRemove(binding);
          }}
          className="absolute end-1 top-1/2 grid size-4 -translate-y-1/2 scale-90 place-items-center rounded-full bg-white text-[#141518] opacity-0 shadow-2xs ring-2 ring-[#E6E7EB] transition-[opacity,transform] duration-120 ease-out hover:bg-white focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100 dark:bg-card dark:text-foreground dark:ring-accent"
        >
          <X size={11} strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
}

/**
 * Controlled node-stream rich inline editor built directly on `contentEditable`:
 * - Per-line adaptive height: lines with 42x42 images expand to ~46px, tag-only lines to ~30px,
 *   and plain-text lines stay compact at 22px (zero giant inter-line gaps).
 * - Atomic `contentEditable="false"` host spans populated via React Portals so React never
 *   collides with browser text nodes or Chinese IME composition.
 * - Native text-hugging browser selection with zero mirror overlays or space-width guessing.
 */
export function RichInlineEditor({
  editorRef,
  value,
  mentionBindings,
  mentionTargets,
  inlineTokens,
  pendingAttachments,
  disabled = false,
  placeholder,
  ariaLabel,
  ariaExpanded,
  ariaControls,
  ariaActiveDescendant,
  style,
  className,
  onChange,
  onSelectionChange,
  onCompositionStart,
  onCompositionEnd,
  onBeforeInput,
  onKeyDown,
  onPaste,
  onFocus,
  onBlur,
  onScroll,
  onRemoveAttachment,
  onRemoveToken,
}: {
  editorRef: RefObject<ComposerInputElement | null>;
  value: string;
  mentionBindings: readonly ComposerMentionBinding[];
  mentionTargets: readonly ComposerMention[];
  inlineTokens: readonly InlineTokenBinding[];
  pendingAttachments: readonly PendingAttachment[];
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  ariaExpanded: boolean;
  ariaControls?: string;
  ariaActiveDescendant?: string;
  style?: CSSProperties;
  className?: string;
  onChange: (
    nextValue: string,
    selectionStart: number,
    selectionEnd: number,
    isComposing: boolean,
  ) => void;
  onSelectionChange?: (field: ComposerInputElement) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: (field: ComposerInputElement) => void;
  onBeforeInput?: (field: ComposerInputElement) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLDivElement>) => void;
  onFocus?: (event: FocusEvent<HTMLDivElement>) => void;
  onBlur?: (event: FocusEvent<HTMLDivElement>) => void;
  onScroll?: (event: UIEvent<HTMLDivElement>) => void;
  onRemoveAttachment?: (attachment: PendingAttachment) => void;
  onRemoveToken?: (binding: InlineTokenBinding) => void;
}) {
  const hostMapRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  const [portalEntries, setPortalEntries] = useState<Array<[string, HTMLSpanElement]>>([]);
  const [reconcileTick, setReconcileTick] = useState(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  const selectionRef = useRef<{ start: number; end: number }>({
    start: value.length,
    end: value.length,
  });
  const desiredSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const imeComposingRef = useRef(false);
  const programmaticValueRef = useRef<string | null>(null);

  const segments = useMemo(
    () => buildRichInlineSegments(value, mentionBindings, inlineTokens, mentionTargets),
    [value, mentionBindings, inlineTokens, mentionTargets],
  );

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
          const snap = readRichEditorSnapshot(el, selectionRef.current);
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
            return readRichEditorSnapshot(el, selectionRef.current).text;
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
            setRichEditorSelection(el, selectionRef.current.start, selectionRef.current.end);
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
            setRichEditorSelection(el, selectionRef.current.start, selectionRef.current.end);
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
            setRichEditorSelection(el, s, e);
            syncCustomSelectionHighlight(el);
          } else {
            desiredSelectionRef.current = { start: s, end: e };
          }
        },
      },
    });
  }, [editorRef]);

  // Reconcile contentEditable DOM whenever controlled segments change (skipped during active IME!).
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el || imeComposingRef.current) return;

    const wasFocused = document.activeElement === el;
    const desired = desiredSelectionRef.current;
    desiredSelectionRef.current = null;
    const prevSel = desired
      ? { selectionStart: desired.start, selectionEnd: desired.end }
      : wasFocused
        ? readRichEditorSnapshot(el, selectionRef.current)
        : { selectionStart: selectionRef.current.start, selectionEnd: selectionRef.current.end };

    const { mutated, hostsChanged } = reconcileRichEditorDom(
      el,
      value,
      segments,
      hostMapRef.current,
    );
    if (hostsChanged) {
      setPortalEntries(Array.from(hostMapRef.current.entries()));
    }
    if ((mutated || desired) && wasFocused) {
      const targetStart = Math.max(0, Math.min(prevSel.selectionStart, value.length));
      const targetEnd = Math.max(targetStart, Math.min(prevSel.selectionEnd, value.length));
      selectionRef.current = { start: targetStart, end: targetEnd };
      setRichEditorSelection(el, targetStart, targetEnd);
      syncCustomSelectionHighlight(el);
    }
  }, [editorRef, value, segments, reconcileTick]);

  // Listen to document selectionchange to keep linear selection & glyph-hugging highlight synced live.
  useEffect(() => {
    const handleDocSelectionChange = () => {
      const el = editorRef.current;
      if (!el || document.activeElement !== el || imeComposingRef.current) {
        syncCustomSelectionHighlight(null);
        return;
      }
      const sel = window.getSelection();
      if (
        !sel ||
        sel.rangeCount === 0 ||
        !sel.anchorNode ||
        !(el === sel.anchorNode || el.contains(sel.anchorNode))
      ) {
        syncCustomSelectionHighlight(null);
        return;
      }
      const snap = readRichEditorSnapshot(el, selectionRef.current);
      selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
      syncCustomSelectionHighlight(el);
      onSelectionChange?.(el);
    };
    document.addEventListener("selectionchange", handleDocSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleDocSelectionChange);
      syncCustomSelectionHighlight(null);
    };
  }, [editorRef, onSelectionChange]);

  const tokenById = useMemo(
    () => new Map(inlineTokens.map((tok) => [tok.id, tok])),
    [inlineTokens],
  );
  const attachmentById = useMemo(
    () => new Map(pendingAttachments.map((att) => [att.id, att])),
    [pendingAttachments],
  );

  const focusCaretAt = (caret: number) => {
    const el = editorRef.current;
    if (!el) return;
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
      onChange(nextVal, start, end, isComposing);
      return;
    }

    const snap = readRichEditorSnapshot(el, selectionRef.current);
    desiredSelectionRef.current = null;
    selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
    onChange(snap.text, snap.selectionStart, snap.selectionEnd, isComposing);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const el = editorRef.current;
    onKeyDown?.(event);
    if (event.defaultPrevented || !el || disabled) return;
    if (imeComposingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;

    const cur = valueRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;

    // Normalize Enter (newline when parent did not send/pick) so browsers never create messy <div>/<p> trees.
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const next = `${cur.slice(0, start)}\n${cur.slice(end)}`;
      const caret = start + 1;
      selectionRef.current = { start: caret, end: caret };
      desiredSelectionRef.current = { start: caret, end: caret };
      onChange(next, caret, caret, false);
      return;
    }

    // Atomic Backspace / Delete directly adjacent to an inline token sentinel.
    if (
      event.key === "Backspace" &&
      start === end &&
      start > 0 &&
      cur[start - 1] === INLINE_TOKEN_SENTINEL &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const next = `${cur.slice(0, start - 1)}${cur.slice(start)}`;
      const caret = start - 1;
      selectionRef.current = { start: caret, end: caret };
      desiredSelectionRef.current = { start: caret, end: caret };
      onChange(next, caret, caret, false);
      return;
    }

    if (
      event.key === "Delete" &&
      start === end &&
      start < cur.length &&
      cur[start] === INLINE_TOKEN_SENTINEL &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const next = `${cur.slice(0, start)}${cur.slice(start + 1)}`;
      selectionRef.current = { start, end: start };
      desiredSelectionRef.current = { start, end: start };
      onChange(next, start, start, false);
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
      cur[start - 1] === INLINE_TOKEN_SENTINEL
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
      cur[start] === INLINE_TOKEN_SENTINEL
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
    // Always intercept text paste so raw HTML styles from webpages never enter the composer.
    event.preventDefault();
    if (!text) return;
    const cur = valueRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = `${cur.slice(0, start)}${text}${cur.slice(end)}`;
    const caret = start + text.length;
    selectionRef.current = { start: caret, end: caret };
    desiredSelectionRef.current = { start: caret, end: caret };
    onChange(next, caret, caret, false);
  };

  const handleCopyOrCut = (event: ClipboardEvent<HTMLDivElement>, isCut: boolean) => {
    const el = editorRef.current;
    if (!el || !event.clipboardData) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) return;
    const raw = valueRef.current.slice(start, end);
    if (!raw.includes(INLINE_TOKEN_SENTINEL)) return;
    event.preventDefault();
    const clean = raw.replaceAll(INLINE_TOKEN_SENTINEL, "");
    event.clipboardData.setData("text/plain", clean);
    if (isCut && !disabled) {
      const next = `${valueRef.current.slice(0, start)}${valueRef.current.slice(end)}`;
      selectionRef.current = { start, end: start };
      desiredSelectionRef.current = { start, end: start };
      onChange(next, start, start, false);
    }
  };

  return (
    <div className="relative min-w-0 flex-1">
      {placeholder && value.length === 0 ? (
        <span
          aria-hidden="true"
          style={style}
          className="pointer-events-none absolute left-[3px] right-[7px] top-[7px] select-none truncate text-[14px] leading-[22px] text-muted-foreground"
        >
          {placeholder}
        </span>
      ) : null}
      <div
        ref={editorRef}
        contentEditable={disabled ? false : true}
        suppressContentEditableWarning
        data-composer-input="true"
        data-testid="composer-input"
        data-name="chat-message"
        role="combobox"
        aria-multiline="true"
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={ariaExpanded}
        aria-controls={ariaControls}
        aria-activedescendant={ariaActiveDescendant}
        tabIndex={disabled ? -1 : 0}
        dir="auto"
        spellCheck={true}
        style={style}
        onScroll={onScroll}
        onBeforeInput={() => {
          const el = editorRef.current;
          if (el) onBeforeInput?.(el);
        }}
        onInput={handleInput}
        onCompositionStart={() => {
          imeComposingRef.current = true;
          onCompositionStart?.();
        }}
        onCompositionEnd={() => {
          imeComposingRef.current = false;
          const el = editorRef.current;
          if (!el) return;
          const snap = readRichEditorSnapshot(el, selectionRef.current);
          selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
          desiredSelectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
          onCompositionEnd?.(el);
          onChange(snap.text, snap.selectionStart, snap.selectionEnd, false);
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
              const snap = readRichEditorSnapshot(el, selectionRef.current);
              selectionRef.current = { start: snap.selectionStart, end: snap.selectionEnd };
            }
          }
          syncCustomSelectionHighlight(el);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          imeComposingRef.current = false;
          syncCustomSelectionHighlight(null);
          onBlur?.(event);
        }}
        className={className}
      />
      {portalEntries.map(([tokenId, hostEl]) => {
        const binding = tokenById.get(tokenId);
        if (!binding) return null;
        if (binding.kind === "attachment") {
          const att = attachmentById.get(binding.attachmentId);
          if (!att) return null;
          return createPortal(
            <RichInlineAttachmentWidget
              binding={binding}
              attachment={att}
              onRemove={onRemoveAttachment}
              onFocusCaret={focusCaretAt}
            />,
            hostEl,
            tokenId,
          );
        }
        return createPortal(
          <RichInlinePillWidget
            binding={binding}
            onRemove={onRemoveToken}
            onFocusCaret={focusCaretAt}
          />,
          hostEl,
          tokenId,
        );
      })}
    </div>
  );
}
