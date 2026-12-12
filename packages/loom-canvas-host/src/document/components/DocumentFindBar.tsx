import { Button, Input } from "@designpod/canvas-components";
import type { Editor } from "@tiptap/core";
import { ChevronDown, ChevronUp, Replace, X } from "lucide-react";
import React from "react";
import { DocTooltip } from "./DocTooltip";

const DOC_FIND_ALL = "loom-doc-find";
const DOC_FIND_CURRENT = "loom-doc-find-current";

export interface DocumentFindMatch {
  from: number;
  to: number;
  range: Range | null;
}

function collectProseMirrorMatches(editor: Editor, query: string): DocumentFindMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle || editor.isDestroyed) return [];

  const matches: DocumentFindMatch[] = [];
  const doc = editor.state.doc;

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const lower = node.text.toLowerCase();
    let idx = lower.indexOf(needle);
    while (idx !== -1) {
      const from = pos + idx;
      const to = from + needle.length;
      let range: Range | null = null;
      try {
        const startDom = editor.view.domAtPos(from);
        const endDom = editor.view.domAtPos(to);
        if (startDom.node && endDom.node) {
          const r = document.createRange();
          r.setStart(startDom.node, startDom.offset);
          r.setEnd(endDom.node, endDom.offset);
          range = r;
        }
      } catch {
        range = null;
      }
      matches.push({ from, to, range });
      idx = lower.indexOf(needle, idx + Math.max(1, needle.length));
    }
  });

  return matches;
}

function paintCustomHighlights(matches: DocumentFindMatch[], activeIdx: number): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
    return;
  }
  const validRanges = matches.map((m) => m.range).filter((r): r is Range => r !== null);
  if (validRanges.length === 0) {
    CSS.highlights.delete(DOC_FIND_ALL);
    CSS.highlights.delete(DOC_FIND_CURRENT);
    return;
  }
  const all = new Highlight();
  for (const r of validRanges) all.add(r);
  CSS.highlights.set(DOC_FIND_ALL, all);

  const cur = matches[activeIdx]?.range;
  if (cur) {
    CSS.highlights.set(DOC_FIND_CURRENT, new Highlight(cur));
  } else {
    CSS.highlights.delete(DOC_FIND_CURRENT);
  }
}

function clearCustomHighlights(): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  CSS.highlights.delete(DOC_FIND_ALL);
  CSS.highlights.delete(DOC_FIND_CURRENT);
}

function scrollMatchIntoView(
  editor: Editor,
  scrollContainer: HTMLElement | null,
  match: DocumentFindMatch | undefined,
): void {
  if (!match || !scrollContainer) return;
  try {
    const coords = editor.view.coordsAtPos(match.from);
    const box = scrollContainer.getBoundingClientRect();
    if (coords.top < box.top + 48 || coords.bottom > box.bottom - 72) {
      scrollContainer.scrollTop += coords.top - box.top - box.height * 0.38;
    }
  } catch {
    // ignore
  }
}

export interface DocumentFindBarProps {
  editor: Editor;
  open: boolean;
  readOnly: boolean;
  isZh: boolean;
  scrollContainer: HTMLElement | null;
  onClose: () => void;
}

export const DocumentFindBar: React.FC<DocumentFindBarProps> = ({
  editor,
  open,
  readOnly,
  isZh,
  scrollContainer,
  onClose,
}) => {
  const [query, setQuery] = React.useState("");
  const [replacement, setReplacement] = React.useState("");
  const [replaceOpen, setReplaceOpen] = React.useState(false);
  const [matches, setMatches] = React.useState<DocumentFindMatch[]>([]);
  const [activeIdx, setActiveIdx] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const recompute = React.useCallback(
    (keepIndex?: number) => {
      if (!open) return;
      const next = collectProseMirrorMatches(editor, query);
      setMatches(next);
      const bounded = next.length === 0 ? 0 : Math.min(keepIndex ?? 0, next.length - 1);
      setActiveIdx(bounded);
      paintCustomHighlights(next, bounded);
      if (next[bounded]) {
        scrollMatchIntoView(editor, scrollContainer, next[bounded]);
      }
    },
    [editor, open, query, scrollContainer],
  );

  React.useEffect(() => {
    if (!open) {
      clearCustomHighlights();
      return;
    }
    recompute(0);
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, query, recompute]);

  React.useEffect(() => {
    if (!open) return;
    const onTx = () => recompute(activeIdx);
    editor.on("update", onTx);
    return () => {
      editor.off("update", onTx);
      clearCustomHighlights();
    };
  }, [activeIdx, editor, open, recompute]);

  if (!open) return null;

  const stepMatch = (delta: 1 | -1) => {
    if (matches.length === 0) return;
    const nextIdx = (activeIdx + delta + matches.length) % matches.length;
    setActiveIdx(nextIdx);
    paintCustomHighlights(matches, nextIdx);
    scrollMatchIntoView(editor, scrollContainer, matches[nextIdx]);
  };

  const replaceCurrent = () => {
    if (readOnly || matches.length === 0) return;
    const target = matches[activeIdx] ?? matches[0];
    if (!target) return;
    const tr = editor.state.tr.insertText(replacement, target.from, target.to);
    editor.view.dispatch(tr);
  };

  const replaceAll = () => {
    if (readOnly || matches.length === 0) return;
    const tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const m = matches[i]!;
      tr.insertText(replacement, m.from, m.to);
    }
    editor.view.dispatch(tr);
  };

  const handleClose = () => {
    clearCustomHighlights();
    onClose();
    editor.commands.focus();
  };

  return (
    <div
      className="loom-doc-find-bar"
      role="search"
      aria-label={isZh ? "查找与替换" : "Find and replace"}
      data-testid="loom-doc-find-bar"
    >
      <div className="loom-doc-find-row">
        <Input
          ref={inputRef}
          type="text"
          value={query}
          placeholder={isZh ? "在文档中查找…" : "Find in document…"}
          aria-label={isZh ? "查找关键词" : "Find query"}
          className="loom-doc-find-input"
          data-testid="loom-doc-find-input"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              stepMatch(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              handleClose();
            }
          }}
        />
        <span className="loom-doc-find-count" data-testid="loom-doc-find-count">
          {query.trim()
            ? matches.length > 0
              ? `${activeIdx + 1} / ${matches.length}`
              : "0 / 0"
            : ""}
        </span>
        <DocTooltip label={isZh ? "上一个" : "Previous"} shortcut="⇧Enter" side="bottom">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={matches.length === 0}
            aria-label={isZh ? "上一个匹配" : "Previous match"}
            onClick={() => stepMatch(-1)}
          >
            <ChevronUp size={14} />
          </Button>
        </DocTooltip>
        <DocTooltip label={isZh ? "下一个" : "Next"} shortcut="Enter" side="bottom">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={matches.length === 0}
            aria-label={isZh ? "下一个匹配" : "Next match"}
            onClick={() => stepMatch(1)}
          >
            <ChevronDown size={14} />
          </Button>
        </DocTooltip>
        {!readOnly ? (
          <DocTooltip label={isZh ? "展开替换" : "Toggle replace"} side="bottom">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={isZh ? "展开替换" : "Toggle replace"}
              aria-pressed={replaceOpen}
              onClick={() => setReplaceOpen((v) => !v)}
            >
              <Replace size={13} />
            </Button>
          </DocTooltip>
        ) : null}
        <DocTooltip label={isZh ? "关闭" : "Close"} shortcut="Esc" side="bottom">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={isZh ? "关闭查找" : "Close find"}
            onClick={handleClose}
          >
            <X size={14} />
          </Button>
        </DocTooltip>
      </div>

      {replaceOpen && !readOnly ? (
        <div className="loom-doc-find-row is-replace">
          <Input
            type="text"
            value={replacement}
            placeholder={isZh ? "替换为…" : "Replace with…"}
            aria-label={isZh ? "替换内容" : "Replace with"}
            className="loom-doc-find-input"
            data-testid="loom-doc-replace-input"
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                replaceCurrent();
              } else if (e.key === "Escape") {
                e.preventDefault();
                handleClose();
              }
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={matches.length === 0}
            data-testid="loom-doc-replace-one"
            onClick={replaceCurrent}
          >
            {isZh ? "替换" : "Replace"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={matches.length === 0}
            data-testid="loom-doc-replace-all"
            onClick={replaceAll}
          >
            {isZh ? "全部替换" : "All"}
          </Button>
        </div>
      ) : null}
    </div>
  );
};
