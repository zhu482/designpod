import type { Editor } from "@tiptap/core";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  ClipboardCopy,
  Copy,
  GripVertical,
  Plus,
  Repeat2,
  Sparkles,
  Trash2,
} from "lucide-react";
import React from "react";
import { useLoomDocumentEditorContext } from "../editor-context";
import { DocTooltip } from "./DocTooltip";

export interface BlockGutterHandleProps {
  editor: Editor;
  scrollContainer: HTMLElement | null;
  onOpenSlashAfterBlock: (pos: number, coords: { top: number; left: number }) => void;
}

interface HoveredBlockInfo {
  index: number;
  pos: number;
  nodeSize: number;
  top: number;
  left: number;
  height: number;
}

export const BlockGutterHandle: React.FC<BlockGutterHandleProps> = ({
  editor,
  scrollContainer,
  onOpenSlashAfterBlock,
}) => {
  const { isZh, readOnly, onStageText, onAttachSelection } = useLoomDocumentEditorContext();
  const [hovered, setHovered] = React.useState<HoveredBlockInfo | null>(null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [turnIntoOpen, setTurnIntoOpen] = React.useState(false);
  const [copiedBlock, setCopiedBlock] = React.useState(false);
  const [draggingIdx, setDraggingIdx] = React.useState<number | null>(null);
  const [dropLineTop, setDropLineTop] = React.useState<number | null>(null);
  const dropTargetIdxRef = React.useRef<number | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const isHoveringHandleRef = React.useRef(false);
  const hideTimerRef = React.useRef<number | null>(null);

  const clearHideTimer = React.useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = React.useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      if (!isHoveringHandleRef.current) {
        setHovered(null);
      }
    }, 220);
  }, [clearHideTimer]);

  const resolveBlockAtY = React.useCallback(
    (clientY: number, clientX: number): HoveredBlockInfo | null => {
      if (!editor || editor.isDestroyed || !scrollContainer) return null;
      const pmEl = editor.view.dom;
      const pmRect = pmEl.getBoundingClientRect();
      if (clientX < pmRect.left - 76 || clientX > pmRect.right + 28) {
        return null;
      }

      const children = Array.from(pmEl.children) as HTMLElement[];
      if (children.length === 0) return null;

      let hitIdx = -1;
      let hitEl: HTMLElement | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < children.length; i += 1) {
        const rect = children[i]!.getBoundingClientRect();
        if (clientY >= rect.top - 10 && clientY <= rect.bottom + 10) {
          const centerY = (rect.top + rect.bottom) / 2;
          const dist = Math.abs(clientY - centerY);
          if (dist < bestDist) {
            bestDist = dist;
            hitIdx = i;
            hitEl = children[i]!;
          }
        }
      }
      if (!hitEl || hitIdx < 0) return null;

      const { doc } = editor.state;
      if (hitIdx >= doc.childCount) return null;
      let pos = 0;
      for (let i = 0; i < hitIdx; i += 1) {
        pos += doc.child(i).nodeSize;
      }
      const rect = hitEl.getBoundingClientRect();
      return {
        index: hitIdx,
        pos,
        nodeSize: doc.child(hitIdx).nodeSize,
        top: rect.top,
        left: rect.left,
        height: rect.height,
      };
    },
    [editor, scrollContainer],
  );

  React.useEffect(() => {
    if (readOnly || !scrollContainer) return;
    let rafId = 0;
    let lastClientY = 0;
    let lastClientX = 0;

    const handleMouseMove = (e: MouseEvent) => {
      if (menuOpen || draggingIdx !== null || isHoveringHandleRef.current) return;
      if (!editor.state.selection.empty) {
        setHovered(null);
        return;
      }
      lastClientY = e.clientY;
      lastClientX = e.clientX;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (menuOpen || draggingIdx !== null || isHoveringHandleRef.current) return;
        if (!editor.state.selection.empty) {
          setHovered(null);
          return;
        }
        const info = resolveBlockAtY(lastClientY, lastClientX);
        if (info) {
          clearHideTimer();
          setHovered(info);
        } else {
          scheduleHide();
        }
      });
    };

    const handleMouseLeave = () => {
      if (!menuOpen && draggingIdx === null) {
        scheduleHide();
      }
    };

    const handleScroll = () => {
      clearHideTimer();
      isHoveringHandleRef.current = false;
      setMenuOpen(false);
      setHovered(null);
    };

    scrollContainer.addEventListener("mousemove", handleMouseMove, { passive: true });
    scrollContainer.addEventListener("mouseleave", handleMouseLeave, { passive: true });
    scrollContainer.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      clearHideTimer();
      scrollContainer.removeEventListener("mousemove", handleMouseMove);
      scrollContainer.removeEventListener("mouseleave", handleMouseLeave);
      scrollContainer.removeEventListener("scroll", handleScroll);
    };
  }, [clearHideTimer, draggingIdx, menuOpen, readOnly, resolveBlockAtY, scheduleHide, scrollContainer]);

  // Dismiss block action menu on outside click
  React.useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  // Drag reorder across top-level blocks
  React.useEffect(() => {
    if (draggingIdx === null || !scrollContainer) return;

    const handleMouseMove = (e: MouseEvent) => {
      const pmEl = editor.view.dom;
      const children = Array.from(pmEl.children) as HTMLElement[];
      if (children.length === 0) return;
      let targetIdx = children.length;
      let lineY = children[children.length - 1]!.getBoundingClientRect().bottom;
      for (let i = 0; i < children.length; i += 1) {
        const rect = children[i]!.getBoundingClientRect();
        const midY = (rect.top + rect.bottom) / 2;
        if (e.clientY < midY) {
          targetIdx = i;
          lineY = rect.top;
          break;
        }
      }
      dropTargetIdxRef.current = targetIdx;
      setDropLineTop(lineY);
    };

    const handleMouseUp = () => {
      const fromIdx = draggingIdx;
      const toIdx = dropTargetIdxRef.current;
      setDraggingIdx(null);
      setDropLineTop(null);
      dropTargetIdxRef.current = null;
      if (toIdx === null || toIdx === fromIdx || toIdx === fromIdx + 1) return;

      const { doc, tr } = editor.state;
      if (fromIdx < 0 || fromIdx >= doc.childCount) return;

      let fromPos = 0;
      for (let i = 0; i < fromIdx; i += 1) fromPos += doc.child(i).nodeSize;
      const movedNode = doc.child(fromIdx);

      let targetPos = 0;
      const clampedTo = Math.max(0, Math.min(doc.childCount, toIdx));
      for (let i = 0; i < clampedTo; i += 1) targetPos += doc.child(i).nodeSize;

      const mappedTarget = targetPos > fromPos ? targetPos - movedNode.nodeSize : targetPos;
      tr.delete(fromPos, fromPos + movedNode.nodeSize);
      tr.insert(mappedTarget, movedNode);
      editor.view.dispatch(tr.scrollIntoView());
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [draggingIdx, editor, scrollContainer]);

  if (readOnly) return null;

  const moveBlock = (delta: -1 | 1) => {
    if (!hovered) return;
    const { doc, tr } = editor.state;
    const targetIdx = hovered.index + delta;
    if (targetIdx < 0 || targetIdx >= doc.childCount) return;

    const movedNode = doc.child(hovered.index);
    const otherNode = doc.child(targetIdx);

    if (delta === -1) {
      const prevPos = hovered.pos - otherNode.nodeSize;
      tr.delete(hovered.pos, hovered.pos + movedNode.nodeSize);
      tr.insert(prevPos, movedNode);
    } else {
      const nextEnd = hovered.pos + movedNode.nodeSize + otherNode.nodeSize;
      tr.delete(hovered.pos, hovered.pos + movedNode.nodeSize);
      tr.insert(nextEnd - movedNode.nodeSize, movedNode);
    }
    editor.view.dispatch(tr);
    setMenuOpen(false);
  };

  const duplicateBlock = () => {
    if (!hovered) return;
    const { doc, tr } = editor.state;
    if (hovered.index >= doc.childCount) return;
    const node = doc.child(hovered.index);
    const copy = node.type.create({ ...node.attrs }, node.content, node.marks);
    tr.insert(hovered.pos + node.nodeSize, copy);
    editor.view.dispatch(tr);
    setMenuOpen(false);
    setTurnIntoOpen(false);
  };

  const copyBlockText = () => {
    if (!hovered) return;
    const { doc } = editor.state;
    if (hovered.index >= doc.childCount) return;
    const text = doc.child(hovered.index).textContent;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedBlock(true);
    window.setTimeout(() => {
      setCopiedBlock(false);
      setMenuOpen(false);
      setTurnIntoOpen(false);
    }, 320);
  };

  const turnHoveredBlockInto = (action: () => void) => {
    if (!hovered) return;
    const focusPos = Math.min(editor.state.doc.content.size, hovered.pos + 1);
    editor.chain().focus(focusPos).run();
    action();
    setMenuOpen(false);
    setTurnIntoOpen(false);
  };

  const deleteBlock = () => {
    if (!hovered) return;
    const { doc, tr } = editor.state;
    if (hovered.index >= doc.childCount) return;
    const node = doc.child(hovered.index);
    if (doc.childCount === 1) {
      editor.chain().focus().clearContent().run();
    } else {
      tr.delete(hovered.pos, hovered.pos + node.nodeSize);
      editor.view.dispatch(tr);
    }
    setMenuOpen(false);
    setHovered(null);
  };

  const handleInsertBelow = () => {
    if (!hovered) return;
    const { doc, tr, schema } = editor.state;
    if (hovered.index >= doc.childCount) return;
    const insertPos = hovered.pos + hovered.nodeSize;
    const para = schema.nodes.paragraph?.create();
    if (!para) return;
    tr.insert(insertPos, para);
    editor.view.dispatch(tr);
    const innerPos = insertPos + 1;
    editor.chain().focus(innerPos).run();
    try {
      const c = editor.view.coordsAtPos(innerPos);
      onOpenSlashAfterBlock(innerPos, { top: c.bottom, left: c.left });
    } catch {
      onOpenSlashAfterBlock(innerPos, {
        top: hovered.top + hovered.height,
        left: hovered.left,
      });
    }
  };

  const sendBlockToAi = () => {
    if (!hovered) return;
    const { doc } = editor.state;
    if (hovered.index >= doc.childCount) return;
    const node = doc.child(hovered.index);
    const text = node.textContent.trim();
    if (text) {
      if (onAttachSelection) {
        const compact = text.replace(/\s+/g, " ").trim();
        const preview = compact.length > 16 ? `${compact.slice(0, 16)}…` : compact;
        onAttachSelection({
          tag: node.type.name || "block",
          path: `doc-excerpt:${hovered.pos}-${hovered.pos + hovered.nodeSize}`,
          label: isZh ? `片段 · 「${preview}」` : `Excerpt · "${preview}"`,
          text,
          html: "",
        });
      } else if (onStageText) {
        onStageText(text);
      }
    }
    setMenuOpen(false);
  };

  const rootEl =
    (scrollContainer?.closest(".loom-doc-editor-root") as HTMLElement | null) ?? scrollContainer;
  const rootRect = rootEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const pmRect = editor.view.dom.getBoundingClientRect();
  const blockLeft = hovered ? hovered.left : pmRect.left;
  const blockLocalLeft = blockLeft - rootRect.left;
  const handleLeft = Math.max(8, blockLocalLeft - 58);
  const handleTop = hovered
    ? hovered.top -
      rootRect.top +
      (hovered.height <= 36 ? Math.max(0, Math.round((hovered.height - 24) / 2)) : 3)
    : 0;

  return (
    <>
      {hovered ? (
        <div
          className="loom-doc-gutter-handle"
          data-testid="loom-doc-gutter-handle"
          style={{
            top: `${handleTop}px`,
            left: `${handleLeft}px`,
          }}
          contentEditable={false}
          onMouseEnter={() => {
            isHoveringHandleRef.current = true;
            clearHideTimer();
          }}
          onMouseLeave={() => {
            isHoveringHandleRef.current = false;
            if (!menuOpen && draggingIdx === null) {
              scheduleHide();
            }
          }}
        >
          <DocTooltip label={isZh ? "在下方插入新块" : "Add block below"} side="top">
            <button
              type="button"
              className="loom-doc-gutter-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertBelow}
              aria-label={isZh ? "在下方插入块" : "Add block below"}
            >
              <Plus size={14} />
            </button>
          </DocTooltip>

          <DocTooltip label={isZh ? "拖动调序 / 点击操作块" : "Drag to reorder / click for menu"} side="top" disabled={menuOpen}>
            <button
              type="button"
              className="loom-doc-gutter-btn"
              onMouseDown={(e) => {
                e.preventDefault();
                const startX = e.clientX;
                const startY = e.clientY;
                let startedDrag = false;
                const onMove = (moveEvt: MouseEvent) => {
                  if (
                    !startedDrag &&
                    Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY) > 5
                  ) {
                    startedDrag = true;
                    setMenuOpen(false);
                    setDraggingIdx(hovered.index);
                  }
                };
                const onUp = () => {
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                  if (!startedDrag) {
                    setMenuOpen((prev) => !prev);
                  }
                };
                window.addEventListener("mousemove", onMove);
                window.addEventListener("mouseup", onUp);
              }}
              aria-label={isZh ? "块操作" : "Block actions"}
              data-testid="loom-doc-block-grip"
            >
              <GripVertical size={14} />
            </button>
          </DocTooltip>

          {menuOpen ? (
            <div ref={menuRef} className="loom-doc-block-action-menu" data-testid="loom-doc-block-menu">
              <div
                className="loom-doc-block-action-submenu"
                onMouseEnter={() => setTurnIntoOpen(true)}
                onMouseLeave={() => setTurnIntoOpen(false)}
              >
                <button
                  type="button"
                  className="loom-doc-block-action-submenu-trigger"
                  data-testid="loom-doc-block-turn-into"
                  onClick={() => setTurnIntoOpen((v) => !v)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                    <Repeat2 size={13} />
                    <span>{isZh ? "转换为" : "Turn into"}</span>
                  </span>
                  <ChevronRight size={12} />
                </button>
                {turnIntoOpen ? (
                  <div className="loom-doc-block-action-sublist" data-testid="loom-doc-block-turn-into-list">
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().setParagraph().run())}>
                      {isZh ? "正文" : "Text"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().setHeading({ level: 1 }).run())}>
                      {isZh ? "标题 1" : "Heading 1"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().setHeading({ level: 2 }).run())}>
                      {isZh ? "标题 2" : "Heading 2"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().setHeading({ level: 3 }).run())}>
                      {isZh ? "标题 3" : "Heading 3"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().setHeading({ level: 4 }).run())}>
                      {isZh ? "标题 4" : "Heading 4"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().toggleTaskList().run())}>
                      {isZh ? "待办清单" : "To-do"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().toggleBulletList().run())}>
                      {isZh ? "无序列表" : "Bullet List"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().toggleOrderedList().run())}>
                      {isZh ? "有序列表" : "Numbered List"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().toggleBlockquote().run())}>
                      {isZh ? "引用块" : "Quote"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        turnHoveredBlockInto(() => {
                          if (!hovered) return;
                          const { doc } = editor.state;
                          const target = doc.child(hovered.index);
                          editor
                            .chain()
                            .focus()
                            .deleteRange({ from: hovered.pos, to: hovered.pos + target.nodeSize })
                            .insertContentAt(hovered.pos, {
                              type: "loomCallout",
                              attrs: { variant: "note" },
                              content: [{ type: "paragraph", ...(target.textContent ? { content: [{ type: "text", text: target.textContent }] } : {}) }],
                            })
                            .run();
                        })
                      }
                    >
                      {isZh ? "提示框" : "Callout"}
                    </button>
                    <button type="button" onClick={() => turnHoveredBlockInto(() => editor.chain().focus().toggleCodeBlock().run())}>
                      {isZh ? "代码块" : "Code Block"}
                    </button>
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                disabled={hovered.index <= 0}
                onClick={() => moveBlock(-1)}
              >
                <ArrowUp size={13} />
                <span>{isZh ? "上移一层" : "Move up"}</span>
              </button>
              <button
                type="button"
                disabled={hovered.index >= editor.state.doc.childCount - 1}
                onClick={() => moveBlock(1)}
              >
                <ArrowDown size={13} />
                <span>{isZh ? "下移一层" : "Move down"}</span>
              </button>
              <button type="button" onClick={copyBlockText} data-testid="loom-doc-block-copy">
                {copiedBlock ? <Check size={13} /> : <ClipboardCopy size={13} />}
                <span>{copiedBlock ? (isZh ? "已复制" : "Copied") : isZh ? "复制文本" : "Copy"}</span>
              </button>
              <button type="button" onClick={duplicateBlock}>
                <Copy size={13} />
                <span>{isZh ? "创建副本" : "Duplicate"}</span>
              </button>
              {onAttachSelection || onStageText ? (
                <button type="button" onClick={sendBlockToAi}>
                  <Sparkles size={13} />
                  <span>{isZh ? "发给 AI" : "Ask AI"}</span>
                </button>
              ) : null}
              <button type="button" className="is-danger" onClick={deleteBlock}>
                <Trash2 size={13} />
                <span>{isZh ? "删除" : "Delete"}</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {dropLineTop !== null ? (
        <div
          className="loom-doc-drop-indicator"
          style={{
            top: `${dropLineTop - rootRect.top}px`,
            left: `${blockLocalLeft}px`,
            width: `${Math.max(160, pmRect.width - Math.max(0, blockLeft - pmRect.left) * 2)}px`,
          }}
        />
      ) : null}
    </>
  );
};
