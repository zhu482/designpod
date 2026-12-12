import { Button } from "@designpod/canvas-components";
import type { Editor } from "@tiptap/core";
import { X } from "lucide-react";
import React from "react";
import { useLoomDocumentEditorContext } from "../editor-context";
import { DocTooltip } from "./DocTooltip";

export interface OutlineHeadingItem {
  id: string;
  level: number;
  text: string;
  pos: number;
}

export interface DocumentOutlineProps {
  editor: Editor;
  scrollContainer: HTMLElement | null;
  pinnedOpen: boolean;
  onTogglePinned?: () => void;
}

function collectHeadings(editor: Editor): OutlineHeadingItem[] {
  if (!editor || editor.isDestroyed) return [];
  const items: OutlineHeadingItem[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      // Skip the leading document H1 title so the outline shows section headings cleanly
      if (pos === 0 && Number(node.attrs?.level ?? 1) === 1) {
        return false;
      }
      const text = node.textContent.trim();
      if (text) {
        const level = Math.max(1, Math.min(4, Number(node.attrs?.level ?? 1)));
        items.push({
          id: `h_${pos}_${items.length}`,
          level,
          text,
          pos,
        });
      }
      return false;
    }
    return true;
  });
  return items;
}

export const DocumentOutline: React.FC<DocumentOutlineProps> = ({
  editor,
  scrollContainer,
  pinnedOpen,
  onTogglePinned,
}) => {
  const { isZh } = useLoomDocumentEditorContext();
  const [headings, setHeadings] = React.useState<OutlineHeadingItem[]>(() => collectHeadings(editor));
  const [hoveredOpen, setHoveredOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const isExpanded = pinnedOpen || hoveredOpen;

  // Re-extract headings smoothly via requestAnimationFrame on doc updates
  React.useEffect(() => {
    let rafId = 0;
    const syncHeadings = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        setHeadings(collectHeadings(editor));
      });
    };
    syncHeadings();
    editor.on("update", syncHeadings);
    return () => {
      cancelAnimationFrame(rafId);
      editor.off("update", syncHeadings);
    };
  }, [editor]);

  // Track currently visible heading while scrolling
  React.useEffect(() => {
    if (!scrollContainer || headings.length === 0) return;
    let rafId = 0;
    const updateActive = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const containerTop = scrollContainer.getBoundingClientRect().top + 88;
        let currentIdx = 0;
        for (let i = 0; i < headings.length; i += 1) {
          const item = headings[i]!;
          try {
            const dom = editor.view.nodeDOM(item.pos);
            const el = dom instanceof HTMLElement ? dom : null;
            if (el && el.getBoundingClientRect().top <= containerTop) {
              currentIdx = i;
            }
          } catch {
            // ignore transient node positions
          }
        }
        setActiveIndex(currentIdx);
      });
    };
    updateActive();
    scrollContainer.addEventListener("scroll", updateActive, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      scrollContainer.removeEventListener("scroll", updateActive);
    };
  }, [editor, headings, scrollContainer]);

  const scrollToHeading = (item: OutlineHeadingItem, idx: number) => {
    setActiveIndex(idx);
    try {
      const dom = editor.view.nodeDOM(item.pos);
      if (dom instanceof HTMLElement) {
        dom.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      editor.chain().focus(Math.min(editor.state.doc.content.size, item.pos + 1)).run();
    } catch {
      // ignore invalid pos
    }
  };

  if (headings.length === 0 && !pinnedOpen) {
    return null;
  }

  return (
    <aside
      className={`loom-doc-outline-wrap ${isExpanded ? "is-expanded" : ""} ${pinnedOpen ? "is-pinned" : hoveredOpen ? "is-flyout" : ""}`}
      data-testid="loom-doc-outline"
      aria-label={isZh ? "文档大纲" : "Document outline"}
      onMouseEnter={() => setHoveredOpen(true)}
      onMouseLeave={() => setHoveredOpen(false)}
    >
      {/* Collapsed minimalist tick rail */}
      {!isExpanded ? (
        <DocTooltip label={isZh ? "悬停查看目录大纲" : "Hover for outline"} side="right">
          <div className="loom-doc-outline-rail">
            {headings.slice(0, 22).map((item, idx) => (
              <span
                key={item.id}
                className={`loom-doc-outline-tick is-level-${item.level} ${activeIndex === idx ? "is-active" : ""}`}
              />
            ))}
          </div>
        </DocTooltip>
      ) : (
        <div
          className={`loom-doc-outline-card ${pinnedOpen ? "is-pinned" : "is-flyout"}`}
          data-testid="loom-doc-outline-card"
        >
          <div className="loom-doc-outline-header">
            <span className="loom-doc-outline-header-title">
              <span>{isZh ? "目录" : "Contents"}</span>
              {headings.length > 0 ? (
                <span className="loom-doc-outline-count">{headings.length}</span>
              ) : null}
            </span>
            {pinnedOpen && onTogglePinned ? (
              <DocTooltip label={isZh ? "收起目录" : "Close outline"} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  shape="pill"
                  className="loom-doc-outline-close"
                  onClick={onTogglePinned}
                  aria-label={isZh ? "收起大纲" : "Close outline"}
                >
                  <X size={13} />
                </Button>
              </DocTooltip>
            ) : null}
          </div>

          {headings.length === 0 ? (
            <div className="loom-doc-outline-empty">
              {isZh ? "添加一～四级标题后，这里会自动生成目录。" : "Add section headings (H1–H4) to populate the outline."}
            </div>
          ) : (
            <nav className="loom-doc-outline-list">
              {headings.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  className={`loom-doc-outline-item is-level-${item.level} ${activeIndex === idx ? "is-active" : ""}`}
                  data-testid="loom-doc-outline-item"
                  onClick={() => scrollToHeading(item, idx)}
                >
                  <span className="loom-doc-outline-text">{item.text}</span>
                </button>
              ))}
            </nav>
          )}
        </div>
      )}
    </aside>
  );
};
