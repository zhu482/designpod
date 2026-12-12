import { Button, Input } from "@designpod/canvas-components";
import type { Editor } from "@tiptap/core";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Code,
  Italic,
  Link2,
  Palette,
  Sparkles,
  Strikethrough,
  Table2,
  Trash2,
  Underline,
} from "lucide-react";
import React from "react";
import { useLoomDocumentEditorContext } from "../editor-context";
import { createDefaultDatabaseAttrs } from "../markdown-codec";
import { DESIGNPOD_BG_COLORS, DESIGNPOD_TEXT_COLORS } from "../palette";
import { DocTooltip } from "./DocTooltip";
import type { PromptDialogRequest } from "./PromptDialog";

export interface BubbleToolbarProps {
  editor: Editor;
  scrollContainer: HTMLElement | null;
  onRequestPrompt?: (req: PromptDialogRequest) => void;
}

type ActivePopover = "none" | "block" | "align" | "color" | "link";

function resolveCurrentBlockLabel(editor: Editor, isZh: boolean): string {
  if (editor.isActive("heading", { level: 1 })) return isZh ? "标题 1" : "Heading 1";
  if (editor.isActive("heading", { level: 2 })) return isZh ? "标题 2" : "Heading 2";
  if (editor.isActive("heading", { level: 3 })) return isZh ? "标题 3" : "Heading 3";
  if (editor.isActive("heading", { level: 4 })) return isZh ? "标题 4" : "Heading 4";
  if (editor.isActive("taskList")) return isZh ? "待办清单" : "To-do";
  if (editor.isActive("bulletList")) return isZh ? "无序列表" : "Bulleted";
  if (editor.isActive("orderedList")) return isZh ? "有序列表" : "Numbered";
  if (editor.isActive("blockquote")) return isZh ? "引用" : "Quote";
  if (editor.isActive("loomCallout")) return isZh ? "提示框" : "Callout";
  return isZh ? "正文" : "Text";
}

export const BubbleToolbar: React.FC<BubbleToolbarProps> = ({
  editor,
  scrollContainer,
}) => {
  const { isZh, readOnly, onStageText, onAttachSelection } = useLoomDocumentEditorContext();
  const [coords, setCoords] = React.useState<{ top: number; left: number } | null>(null);
  const [popover, setPopover] = React.useState<ActivePopover>("none");
  const [linkInput, setLinkInput] = React.useState("");
  const [, forceTick] = React.useReducer((x: number) => x + 1, 0);
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  const updatePosition = React.useCallback(() => {
    if (readOnly || !editor || editor.isDestroyed) {
      setCoords(null);
      return;
    }
    const { selection } = editor.state;
    const hasNonEmptyTextSelection =
      !selection.empty &&
      !editor.isActive("codeBlock") &&
      editor.state.doc.textBetween(selection.from, selection.to, "").trim().length > 0;

    if (!hasNonEmptyTextSelection && popover !== "link") {
      setCoords(null);
      setPopover("none");
      return;
    }
    if (selection.empty && popover !== "link") {
      setCoords(null);
      return;
    }

    try {
      const rootEl =
        (scrollContainer?.closest(".loom-doc-editor-root") as HTMLElement | null) ??
        scrollContainer;
      const rootRect = rootEl?.getBoundingClientRect() ?? {
        left: 0,
        top: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
        width: window.innerWidth,
        height: window.innerHeight,
      };

      const startCoords = editor.view.coordsAtPos(selection.from);
      const endCoords = editor.view.coordsAtPos(selection.to);
      let selTopVp = Math.min(startCoords.top, endCoords.top);
      let selBottomVp = Math.max(startCoords.bottom, endCoords.bottom);
      let selLeftVp = Math.min(startCoords.left, endCoords.left);
      let selRightVp = Math.max(startCoords.right, endCoords.right);

      const domSel = window.getSelection();
      if (domSel && domSel.rangeCount > 0) {
        const range = domSel.getRangeAt(0);
        if (editor.view.dom.contains(range.commonAncestorContainer)) {
          const rRect = range.getBoundingClientRect();
          if (rRect.width > 0 || rRect.height > 0) {
            selTopVp = rRect.top;
            selBottomVp = rRect.bottom;
            selLeftVp = rRect.left;
            selRightVp = rRect.right;
          }
        }
      }

      const selTop = selTopVp - rootRect.top;
      const selBottom = selBottomVp - rootRect.top;
      const midX = (selLeftVp + selRightVp) / 2 - rootRect.left;

      const toolbarHalfWidth = rootRef.current?.offsetWidth ? rootRef.current.offsetWidth / 2 : 240;
      const toolbarHeight = rootRef.current?.offsetHeight || 38;
      const clampedLeft = Math.max(
        toolbarHalfWidth + 12,
        Math.min(Math.max(toolbarHalfWidth + 12, rootRect.width - toolbarHalfWidth - 12), midX),
      );

      const aboveTop = selTop - toolbarHeight - 12;
      const belowTop = selBottom + 12;
      const rawTop = aboveTop >= 8 ? aboveTop : belowTop;

      // Keep floating bubble toolbar clear of the bottom floating AI composer / scope chip
      const bottomSafeMax =
        rootRect.height > 280 ? rootRect.height - 160 : rootRect.height - toolbarHeight - 8;
      let top = rawTop;
      if (rawTop > bottomSafeMax) {
        // Avoid pushing belowTop onto the selection itself when near the bottom composer
        top = aboveTop >= 8 ? aboveTop : Math.max(8, bottomSafeMax);
      }
      setCoords({ top: Math.max(8, top), left: clampedLeft });
    } catch {
      setCoords(null);
    }
  }, [editor, popover, readOnly, scrollContainer]);

  React.useEffect(() => {
    let rafId = 0;
    const scheduleUpdate = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        forceTick();
        updatePosition();
      });
    };

    editor.on("selectionUpdate", scheduleUpdate);
    editor.on("transaction", scheduleUpdate);
    scrollContainer?.addEventListener("scroll", scheduleUpdate, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      editor.off("selectionUpdate", scheduleUpdate);
      editor.off("transaction", scheduleUpdate);
      scrollContainer?.removeEventListener("scroll", scheduleUpdate);
    };
  }, [editor, scrollContainer, updatePosition]);

  // Dismiss popovers when clicking outside
  React.useEffect(() => {
    if (popover === "none") return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPopover("none");
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [popover]);

  if (!coords || readOnly) return null;

  const textStyleAttrs = editor.getAttributes("textStyle") as {
    color?: string;
    backgroundColor?: string;
  };
  const currentColor = typeof textStyleAttrs.color === "string" ? textStyleAttrs.color : "";
  const currentBg =
    typeof textStyleAttrs.backgroundColor === "string" ? textStyleAttrs.backgroundColor : "";
  const activeLinkHref = (editor.getAttributes("link").href as string | undefined) ?? "";

  const currentAlign = (() => {
    const pAttr = editor.getAttributes("paragraph")?.textAlign as string | undefined;
    const hAttr = editor.getAttributes("heading")?.textAlign as string | undefined;
    const raw = hAttr || pAttr || "left";
    return raw === "center" || raw === "right" ? raw : "left";
  })();

  const handleConvertSelectionToTable = () => {
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, "\n", "\n").trim();
    if (!selectedText) return;
    const lines = selectedText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const baseDb = createDefaultDatabaseAttrs("table", isZh);
    const titleColId = baseDb.columns[0]!.id;
    const statusCol = baseDb.columns[1]!;
    const defaultStatus = statusCol.options?.[0]?.value ?? "";
    const notesColId = baseDb.columns[2]?.id ?? "col_notes";

    const rows = lines.map((lineText, idx) => ({
      id: `row_${Date.now()}_${idx + 1}`,
      cells: {
        [titleColId]: lineText,
        [statusCol.id]: defaultStatus,
        [notesColId]: "",
      },
    }));

    editor
      .chain()
      .focus()
      .deleteRange({ from, to })
      .insertContent({
        type: "loomDatabase",
        attrs: {
          ...baseDb,
          rows,
        },
      })
      .run();
    setPopover("none");
    setCoords(null);
  };

  const handleSendToAi = () => {
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, "\n").trim();
    if (!selectedText) return;
    if (onAttachSelection) {
      const compact = selectedText.replace(/\s+/g, " ").trim();
      const preview = compact.length > 16 ? `${compact.slice(0, 16)}…` : compact;
      const parentName = editor.state.selection.$from.parent.type.name || "p";
      onAttachSelection({
        tag: parentName,
        path: `doc-excerpt:${from}-${to}`,
        label: isZh ? `片段 · 「${preview}」` : `Excerpt · "${preview}"`,
        text: selectedText,
        html: "",
      });
      return;
    }
    if (onStageText) {
      onStageText(selectedText);
    }
  };

  const openLinkPopover = () => {
    setLinkInput(activeLinkHref);
    setPopover((p) => (p === "link" ? "none" : "link"));
  };

  const applyLink = () => {
    const trimmed = linkInput.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      const href = /^[a-z]+:/i.test(trimmed) || trimmed.startsWith("/") ? trimmed : `https://${trimmed}`;
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setPopover("none");
  };

  const keepFocus = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={rootRef}
      className="loom-doc-bubble-toolbar"
      role="toolbar"
      aria-label={isZh ? "文本格式工具栏" : "Formatting toolbar"}
      data-testid="loom-doc-bubble-toolbar"
      style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
    >
      {/* Block type dropdown trigger */}
      <div className="loom-doc-bubble-group">
        <DocTooltip label={isZh ? "转换段落格式" : "Turn into"} disabled={popover === "block"}>
          <button
            type="button"
            className="loom-doc-bubble-btn is-dropdown"
            onMouseDown={keepFocus}
            onClick={() => setPopover((p) => (p === "block" ? "none" : "block"))}
            aria-label={isZh ? "转换段落类型" : "Turn into"}
          >
            <span>{resolveCurrentBlockLabel(editor, isZh)}</span>
            <ChevronDown size={12} />
          </button>
        </DocTooltip>

        {popover === "block" ? (
          <div className="loom-doc-bubble-popover loom-doc-block-menu">
            {[
              {
                label: isZh ? "正文" : "Paragraph",
                active: editor.isActive("paragraph") && !editor.isActive("taskList"),
                run: () => editor.chain().focus().setParagraph().run(),
              },
              {
                label: isZh ? "标题 1" : "Heading 1",
                active: editor.isActive("heading", { level: 1 }),
                run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
              },
              {
                label: isZh ? "标题 2" : "Heading 2",
                active: editor.isActive("heading", { level: 2 }),
                run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
              },
              {
                label: isZh ? "标题 3" : "Heading 3",
                active: editor.isActive("heading", { level: 3 }),
                run: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
              },
              {
                label: isZh ? "标题 4" : "Heading 4",
                active: editor.isActive("heading", { level: 4 }),
                run: () => editor.chain().focus().toggleHeading({ level: 4 }).run(),
              },
              {
                label: isZh ? "无序列表" : "Bullet List",
                active: editor.isActive("bulletList"),
                run: () => editor.chain().focus().toggleBulletList().run(),
              },
              {
                label: isZh ? "有序列表" : "Ordered List",
                active: editor.isActive("orderedList"),
                run: () => editor.chain().focus().toggleOrderedList().run(),
              },
              {
                label: isZh ? "待办清单" : "To-do List",
                active: editor.isActive("taskList"),
                run: () => editor.chain().focus().toggleTaskList().run(),
              },
              {
                label: isZh ? "引用" : "Blockquote",
                active: editor.isActive("blockquote"),
                run: () => editor.chain().focus().toggleBlockquote().run(),
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                className={item.active ? "is-active" : ""}
                onMouseDown={keepFocus}
                onClick={() => {
                  item.run();
                  setPopover("none");
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <span className="loom-doc-bubble-sep" />

      {/* Inline Marks */}
      <DocTooltip label={isZh ? "加粗" : "Bold"} shortcut="⌘B">
        <button
          type="button"
          className={`loom-doc-bubble-btn ${editor.isActive("bold") ? "is-active" : ""}`}
          onMouseDown={keepFocus}
          onClick={() => editor.chain().focus().toggleBold().run()}
          aria-label={isZh ? "加粗" : "Bold"}
        >
          <Bold size={14} />
        </button>
      </DocTooltip>
      <DocTooltip label={isZh ? "斜体" : "Italic"} shortcut="⌘I">
        <button
          type="button"
          className={`loom-doc-bubble-btn ${editor.isActive("italic") ? "is-active" : ""}`}
          onMouseDown={keepFocus}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          aria-label={isZh ? "斜体" : "Italic"}
        >
          <Italic size={14} />
        </button>
      </DocTooltip>
      <DocTooltip label={isZh ? "下划线" : "Underline"} shortcut="⌘U">
        <button
          type="button"
          className={`loom-doc-bubble-btn ${editor.isActive("underline") ? "is-active" : ""}`}
          onMouseDown={keepFocus}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          aria-label={isZh ? "下划线" : "Underline"}
        >
          <Underline size={14} />
        </button>
      </DocTooltip>
      <DocTooltip label={isZh ? "删除线" : "Strikethrough"}>
        <button
          type="button"
          className={`loom-doc-bubble-btn ${editor.isActive("strike") ? "is-active" : ""}`}
          onMouseDown={keepFocus}
          onClick={() => editor.chain().focus().toggleStrike().run()}
          aria-label={isZh ? "删除线" : "Strikethrough"}
        >
          <Strikethrough size={14} />
        </button>
      </DocTooltip>
      <DocTooltip label={isZh ? "行内代码" : "Inline Code"} shortcut="⌘E">
        <button
          type="button"
          className={`loom-doc-bubble-btn ${editor.isActive("code") ? "is-active" : ""}`}
          onMouseDown={keepFocus}
          onClick={() => editor.chain().focus().toggleCode().run()}
          aria-label={isZh ? "行内代码" : "Inline Code"}
        >
          <Code size={14} />
        </button>
      </DocTooltip>

      {/* Text Alignment Popover */}
      <div className="loom-doc-bubble-group">
        <DocTooltip label={isZh ? "对齐方式" : "Text alignment"} disabled={popover === "align"}>
          <button
            type="button"
            className={`loom-doc-bubble-btn ${currentAlign !== "left" || popover === "align" ? "is-active" : ""}`}
            onMouseDown={keepFocus}
            onClick={() => setPopover((p) => (p === "align" ? "none" : "align"))}
            aria-label={isZh ? "对齐方式" : "Text alignment"}
            data-testid="loom-doc-align-trigger"
          >
            {currentAlign === "center" ? (
              <AlignCenter size={14} />
            ) : currentAlign === "right" ? (
              <AlignRight size={14} />
            ) : (
              <AlignLeft size={14} />
            )}
          </button>
        </DocTooltip>

        {popover === "align" ? (
          <div className="loom-doc-bubble-popover loom-doc-block-menu" data-testid="loom-doc-align-popover">
            {[
              { value: "left" as const, label: isZh ? "左对齐" : "Align Left", Icon: AlignLeft },
              { value: "center" as const, label: isZh ? "居中对齐" : "Align Center", Icon: AlignCenter },
              { value: "right" as const, label: isZh ? "右对齐" : "Align Right", Icon: AlignRight },
            ].map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                className={currentAlign === value ? "is-active" : ""}
                data-align-value={value}
                onMouseDown={keepFocus}
                onClick={() => {
                  editor.chain().focus().setTextAlign(value).run();
                  setPopover("none");
                }}
              >
                <Icon size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Color & Background Highlight Picker */}
      <div className="loom-doc-bubble-group">
        <DocTooltip label={isZh ? "文字颜色与高亮" : "Color & Highlight"} disabled={popover === "color"}>
          <button
            type="button"
            className={`loom-doc-bubble-btn ${currentColor || currentBg || popover === "color" ? "is-active" : ""}`}
            onMouseDown={keepFocus}
            onClick={() => setPopover((p) => (p === "color" ? "none" : "color"))}
            aria-label={isZh ? "文字颜色与高亮" : "Color & Highlight"}
            data-testid="loom-doc-color-trigger"
          >
            <Palette size={14} style={currentColor ? { color: currentColor } : undefined} />
          </button>
        </DocTooltip>

        {popover === "color" ? (
          <div className="loom-doc-bubble-popover loom-doc-color-popover" data-testid="loom-doc-color-popover">
            <div className="loom-doc-color-section-title">
              {isZh ? "文字颜色" : "Text color"}
            </div>
            <div className="loom-doc-color-grid">
              {DESIGNPOD_TEXT_COLORS.map((swatch) => {
                const selected = (swatch.value === "" && !currentColor) || (swatch.value !== "" && currentColor === swatch.value);
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    className={`loom-doc-color-swatch ${selected ? "is-selected" : ""}`}
                    onMouseDown={keepFocus}
                    onClick={() => {
                      if (swatch.value) {
                        editor.chain().focus().setColor(swatch.value).run();
                      } else {
                        editor.chain().focus().unsetColor().run();
                      }
                    }}
                    title={isZh ? swatch.labelZh : swatch.labelEn}
                    aria-label={`${isZh ? "文字颜色" : "Text"} ${isZh ? swatch.labelZh : swatch.labelEn}`}
                    data-color-value={swatch.value || "default"}
                  >
                    <span
                      className="loom-doc-color-letter"
                      style={{ color: swatch.value || "inherit" }}
                    >
                      A
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="loom-doc-color-section-title" style={{ marginTop: 8 }}>
              {isZh ? "背景高亮" : "Background"}
            </div>
            <div className="loom-doc-color-grid">
              {DESIGNPOD_BG_COLORS.map((swatch) => {
                const selected = (swatch.value === "" && !currentBg) || (swatch.value !== "" && currentBg === swatch.value);
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    className={`loom-doc-color-swatch ${selected ? "is-selected" : ""}`}
                    onMouseDown={keepFocus}
                    onClick={() => {
                      if (swatch.value) {
                        editor.chain().focus().setBackgroundColor(swatch.value).run();
                      } else {
                        editor.chain().focus().unsetBackgroundColor().run();
                      }
                    }}
                    title={isZh ? swatch.labelZh : swatch.labelEn}
                    aria-label={`${isZh ? "背景高亮" : "Highlight"} ${isZh ? swatch.labelZh : swatch.labelEn}`}
                    data-bg-value={swatch.value || "default"}
                  >
                    <span
                      className="loom-doc-bg-chip"
                      style={{
                        background: swatch.value || "transparent",
                        border: swatch.value ? "1px solid rgba(15,23,42,0.12)" : "1px dashed rgba(15,23,42,0.28)",
                      }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {/* Link Popover */}
      <div className="loom-doc-bubble-group">
        <DocTooltip label={isZh ? "添加或编辑链接" : "Link"} disabled={popover === "link"}>
          <button
            type="button"
            className={`loom-doc-bubble-btn ${editor.isActive("link") || popover === "link" ? "is-active" : ""}`}
            onMouseDown={keepFocus}
            onClick={openLinkPopover}
            aria-label={isZh ? "添加或编辑链接" : "Link"}
          >
            <Link2 size={14} />
          </button>
        </DocTooltip>

        {popover === "link" ? (
          <div className="loom-doc-bubble-popover loom-doc-link-popover">
            <Input
              type="url"
              className="loom-doc-link-input"
              value={linkInput}
              autoFocus
              placeholder="https://..."
              onChange={(e) => setLinkInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setPopover("none");
                  editor.commands.focus();
                }
              }}
            />
            <Button type="button" variant="primary" size="xs" shape="pill" onMouseDown={keepFocus} onClick={applyLink}>
              {isZh ? "确定" : "Apply"}
            </Button>
            {activeLinkHref ? (
              <DocTooltip label={isZh ? "移除链接" : "Unlink"}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="loom-doc-link-remove"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    editor.chain().focus().extendMarkRange("link").unsetLink().run();
                    setPopover("none");
                  }}
                  aria-label={isZh ? "移除链接" : "Unlink"}
                >
                  <Trash2 size={13} />
                </Button>
              </DocTooltip>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Convert Selection to Table & Send to AI */}
      <span className="loom-doc-bubble-sep" />

      <DocTooltip label={isZh ? "把选中行转为表格" : "Turn selection into table"}>
        <button
          type="button"
          className="loom-doc-bubble-btn"
          onMouseDown={keepFocus}
          onClick={handleConvertSelectionToTable}
          aria-label={isZh ? "把选中行转为表格" : "Turn selection into table"}
          data-testid="loom-doc-turn-into-table"
        >
          <Table2 size={14} />
        </button>
      </DocTooltip>

      {onAttachSelection || onStageText ? (
        <DocTooltip label={isZh ? "引用选中内容到下方 AI 输入框" : "Quote selection for AI"}>
          <button
            type="button"
            className="loom-doc-bubble-btn is-labeled"
            onMouseDown={keepFocus}
            onClick={handleSendToAi}
            aria-label={isZh ? "发给 AI" : "Ask AI"}
            data-testid="loom-doc-send-to-ai"
          >
            <Sparkles size={13} />
            <span>{isZh ? "发给 AI" : "Ask AI"}</span>
          </button>
        </DocTooltip>
      ) : null}
    </div>
  );
};
