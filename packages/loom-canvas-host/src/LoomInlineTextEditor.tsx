import { EditorContent, useEditor } from "@tiptap/react";
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
} from "lucide-react";
import React from "react";
import { DocTooltipProvider } from "./document/components/DocTooltip";
import { LoomDocumentEditorContext } from "./document/editor-context";
import { createDocumentExtensions } from "./document/extensions/createDocumentExtensions";
import { markdownToTiptapJson, tiptapJsonToMarkdown } from "./document/markdown-codec";
import { isZhLocale } from "./locale-utils";

export interface LoomInlineTextEditorProps {
  markdown: string;
  onChange: (value: string) => void;
  onOpenDetail: () => void;
  renderToolbar: (toolbar: React.ReactNode) => React.ReactNode;
  locale?: string | null | undefined;
  resolveAssetUrl?: ((relPath: string) => string) | undefined;
}

type FormatState = {
  block: "p" | "h1" | "h2" | "h3";
  bold: boolean;
  italic: boolean;
  ul: boolean;
  ol: boolean;
};

const EMPTY_FORMAT_STATE: FormatState = {
  block: "p",
  bold: false,
  italic: false,
  ul: false,
  ol: false,
};

function normalizeInlineMarkdownOutput(raw: string): string {
  return raw.replace(/\n+$/g, "");
}

export function LoomInlineTextEditor({
  markdown,
  onChange,
  onOpenDetail,
  renderToolbar,
  locale,
  resolveAssetUrl,
}: LoomInlineTextEditorProps) {
  const isZh = isZhLocale(locale);
  const isEn = !isZh;

  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;

  const lastSerializedRef = React.useRef<string>(normalizeInlineMarkdownOutput(markdown));
  const pendingMarkdownRef = React.useRef<string | null>(null);
  const emitTimerRef = React.useRef<number | null>(null);
  const applyingExternalRef = React.useRef(false);

  const [format, setFormat] = React.useState<FormatState>(EMPTY_FORMAT_STATE);

  const cancelScheduledEmit = React.useCallback(() => {
    if (emitTimerRef.current !== null) {
      window.clearTimeout(emitTimerRef.current);
      emitTimerRef.current = null;
    }
  }, []);

  const flushEmitChange = React.useCallback(
    (explicitMarkdown?: string) => {
      cancelScheduledEmit();
      const next = explicitMarkdown ?? pendingMarkdownRef.current;
      pendingMarkdownRef.current = null;
      if (next === null || next === undefined) return;
      if (next !== lastSerializedRef.current) {
        lastSerializedRef.current = next;
        onChangeRef.current(next);
      }
    },
    [cancelScheduledEmit],
  );

  const scheduleEmitChange = React.useCallback(
    (nextMarkdown: string) => {
      pendingMarkdownRef.current = nextMarkdown;
      cancelScheduledEmit();
      emitTimerRef.current = window.setTimeout(() => {
        emitTimerRef.current = null;
        flushEmitChange();
      }, 180);
    },
    [cancelScheduledEmit, flushEmitChange],
  );

  const extensions = React.useMemo(
    () => createDocumentExtensions({ mode: "inline", isZh }),
    [isZh],
  );

  const initialDoc = React.useMemo(
    () => markdownToTiptapJson(markdown, { extractTitle: false, locale }).doc,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const editor = useEditor({
    extensions,
    content: initialDoc,
    immediatelyRender: true,
    editorProps: {
      attributes: {
        class: "markdown-rendered markdown-word-editor loom-inline-tiptap-editor",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": isEn ? "Text content" : "文本内容",
        spellcheck: "true",
      },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          flushEmitChange();
          onOpenDetail();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (applyingExternalRef.current) return;
      const next = normalizeInlineMarkdownOutput(tiptapJsonToMarkdown(ed.getJSON()));
      if (next !== lastSerializedRef.current) {
        scheduleEmitChange(next);
      }
      syncFormatFromEditor(ed);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      syncFormatFromEditor(ed);
    },
    onBlur: ({ editor: ed }) => {
      const next = normalizeInlineMarkdownOutput(tiptapJsonToMarkdown(ed.getJSON()));
      flushEmitChange(next);
    },
  });

  const syncFormatFromEditor = React.useCallback(
    (ed: NonNullable<ReturnType<typeof useEditor>> | null | undefined) => {
      if (!ed || ed.isDestroyed) return;
      const nextBlock: FormatState["block"] = ed.isActive("heading", { level: 1 })
        ? "h1"
        : ed.isActive("heading", { level: 2 })
          ? "h2"
          : ed.isActive("heading", { level: 3 })
            ? "h3"
            : "p";
      const next: FormatState = {
        block: nextBlock,
        bold: ed.isActive("bold"),
        italic: ed.isActive("italic"),
        ul: ed.isActive("bulletList"),
        ol: ed.isActive("orderedList"),
      };
      setFormat((prev) =>
        prev.block === next.block &&
        prev.bold === next.bold &&
        prev.italic === next.italic &&
        prev.ul === next.ul &&
        prev.ol === next.ol
          ? prev
          : next,
      );
    },
    [],
  );

  // Sync external markdown updates (e.g. AI stream update or undo/redo from parent)
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const normalized = normalizeInlineMarkdownOutput(markdown);
    if (normalized === lastSerializedRef.current) return;
    if (pendingMarkdownRef.current !== null && normalized === pendingMarkdownRef.current) {
      lastSerializedRef.current = normalized;
      pendingMarkdownRef.current = null;
      return;
    }
    const parsed = markdownToTiptapJson(markdown, { extractTitle: false, locale });
    applyingExternalRef.current = true;
    try {
      editor.commands.setContent(parsed.doc, { emitUpdate: false });
      lastSerializedRef.current = normalized;
      pendingMarkdownRef.current = null;
      syncFormatFromEditor(editor);
    } finally {
      applyingExternalRef.current = false;
    }
  }, [editor, locale, markdown, syncFormatFromEditor]);

  // Flush pending changes on unmount
  React.useEffect(() => {
    return () => {
      cancelScheduledEmit();
      if (pendingMarkdownRef.current !== null && pendingMarkdownRef.current !== lastSerializedRef.current) {
        const latest = pendingMarkdownRef.current;
        pendingMarkdownRef.current = null;
        lastSerializedRef.current = latest;
        onChangeRef.current(latest);
      }
    };
  }, [cancelScheduledEmit]);

  const runToolbarCommand = React.useCallback(
    (exec: (ed: NonNullable<ReturnType<typeof useEditor>>) => void) => {
      if (!editor || editor.isDestroyed) return;
      exec(editor);
      const next = normalizeInlineMarkdownOutput(tiptapJsonToMarkdown(editor.getJSON()));
      flushEmitChange(next);
      syncFormatFromEditor(editor);
    },
    [editor, flushEmitChange, syncFormatFromEditor],
  );

  const labels = isEn
    ? {
        h1: "Heading 1",
        h2: "Heading 2",
        h3: "Heading 3",
        body: "Body text",
        bold: "Bold (⌘B)",
        italic: "Italic (⌘I)",
        bullet: "Bullet list",
        ordered: "Numbered list",
      }
    : {
        h1: "一级标题",
        h2: "二级标题",
        h3: "三级标题",
        body: "正文",
        bold: "粗体 (⌘B)",
        italic: "斜体 (⌘I)",
        bullet: "无序列表",
        ordered: "有序列表",
      };

  const toolbar = (
    <div
      className="markdown-word-floating-toolbar"
      role="toolbar"
      aria-label={isEn ? "Document formatting" : "文档格式工具栏"}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        if (!(event.target instanceof Element && event.target.closest("input, textarea, select"))) {
          event.preventDefault();
        }
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.block === "h1" ? " is-active" : ""}`}
        data-tooltip={labels.h1}
        aria-label={labels.h1}
        aria-pressed={format.block === "h1"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleHeading({ level: 1 }).run())}
      >
        <Heading1 size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.block === "h2" ? " is-active" : ""}`}
        data-tooltip={labels.h2}
        aria-label={labels.h2}
        aria-pressed={format.block === "h2"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleHeading({ level: 2 }).run())}
      >
        <Heading2 size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.block === "h3" ? " is-active" : ""}`}
        data-tooltip={labels.h3}
        aria-label={labels.h3}
        aria-pressed={format.block === "h3"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleHeading({ level: 3 }).run())}
      >
        <Heading3 size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.block === "p" && !format.ul && !format.ol ? " is-active" : ""}`}
        data-tooltip={labels.body}
        aria-label={labels.body}
        aria-pressed={format.block === "p" && !format.ul && !format.ol}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() =>
          runToolbarCommand((ed) => {
            if (ed.isActive("bulletList")) ed.chain().focus().toggleBulletList().run();
            else if (ed.isActive("orderedList")) ed.chain().focus().toggleOrderedList().run();
            else ed.chain().focus().setParagraph().run();
          })
        }
      >
        <Pilcrow size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>

      <span className="markdown-word-toolbar-divider" aria-hidden="true" />

      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.bold ? " is-active" : ""}`}
        data-tooltip={labels.bold}
        aria-label={labels.bold}
        aria-pressed={format.bold}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleBold().run())}
      >
        <Bold size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.italic ? " is-active" : ""}`}
        data-tooltip={labels.italic}
        aria-label={labels.italic}
        aria-pressed={format.italic}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleItalic().run())}
      >
        <Italic size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.ul ? " is-active" : ""}`}
        data-tooltip={labels.bullet}
        aria-label={labels.bullet}
        aria-pressed={format.ul}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleBulletList().run())}
      >
        <List size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`markdown-word-tool loom-tooltip${format.ol ? " is-active" : ""}`}
        data-tooltip={labels.ordered}
        aria-label={labels.ordered}
        aria-pressed={format.ol}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runToolbarCommand((ed) => ed.chain().focus().toggleOrderedList().run())}
      >
        <ListOrdered size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );

  const ctxValue = React.useMemo(
    () => ({
      locale: locale ?? "zh-CN",
      isZh,
      readOnly: false,
      resolveAssetUrl,
    }),
    [isZh, locale, resolveAssetUrl],
  );

  return (
    <DocTooltipProvider>
      <LoomDocumentEditorContext.Provider value={ctxValue}>
        <section className="markdown-word-pane markdown-word-inline" aria-label={isEn ? "Document editor" : "文档编辑器"}>
          {renderToolbar(toolbar)}
          <div
            className="markdown-word-page-frame"
            onClick={(event) => {
              if (event.target === event.currentTarget && editor) {
                editor.chain().focus("end").run();
              }
            }}
          >
            {editor ? <EditorContent editor={editor} /> : null}
          </div>
        </section>
      </LoomDocumentEditorContext.Provider>
    </DocTooltipProvider>
  );
}
