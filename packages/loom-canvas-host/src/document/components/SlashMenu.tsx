import type { Editor } from "@tiptap/core";
import {
  BookmarkPlus,
  Calendar,
  CheckSquare,
  Code2,
  FilePlus2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  ImagePlus,
  Kanban,
  Link2,
  List,
  ListOrdered,
  MessageSquareQuote,
  Minus,
  Paperclip,
  Pilcrow,
  Quote,
  Table2,
} from "lucide-react";
import React from "react";
import { useLoomDocumentEditorContext, type LoomWorkspaceDocSummary } from "../editor-context";
import { encodeLinkedDocPageId } from "../linked-doc-url";
import { createDefaultDatabaseAttrs } from "../markdown-codec";
import type { PromptDialogRequest } from "./PromptDialog";

export interface SlashMenuProps {
  editor: Editor;
  /** Non-null when triggered via `/`/`／`/`、` or `@`/`[[`, or manually from the gutter `+` button */
  trigger: {
    kind: "slash" | "mention";
    from: number;
    to: number;
    query: string;
    coords: { top: number; left: number };
    triggerChar?: string | undefined;
  } | null;
  onClose: () => void;
  onRequestImageUpload: (insertAtPos?: number) => void;
  onRequestAttachmentUpload: (insertAtPos?: number) => void;
  onRequestPrompt: (req: PromptDialogRequest) => void;
}

function formatLocalDateOffset(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

interface SlashCommandItem {
  id: string;
  group: "basic" | "list" | "data" | "link";
  shortcut?: string;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  keywords: string;
  icon: React.ReactNode;
  run: (editor: Editor, range: { from: number; to: number }) => Promise<void> | void;
}

export const SlashMenu: React.FC<SlashMenuProps> = ({
  editor,
  trigger,
  onClose,
  onRequestImageUpload,
  onRequestAttachmentUpload,
  onRequestPrompt,
}) => {
  const { isZh, listWorkspaceDocs, onCreateLinkedDoc } = useLoomDocumentEditorContext();
  const [selectedIdx, setSelectedIdx] = React.useState(0);
  const [pickingExistingDoc, setPickingExistingDoc] = React.useState(false);
  const [workspaceDocs, setWorkspaceDocs] = React.useState<LoomWorkspaceDocSummary[]>([]);
  const [loadingDocs, setLoadingDocs] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const loadWorkspaceDocs = React.useCallback(async () => {
    if (!listWorkspaceDocs) return;
    setLoadingDocs(true);
    try {
      const list = await listWorkspaceDocs();
      setWorkspaceDocs(Array.isArray(list) ? list : []);
    } catch {
      setWorkspaceDocs([]);
    } finally {
      setLoadingDocs(false);
    }
  }, [listWorkspaceDocs]);

  React.useEffect(() => {
    setSelectedIdx(0);
    setPickingExistingDoc(trigger?.kind === "mention");
    if (trigger?.kind === "mention") {
      void loadWorkspaceDocs();
    }
  }, [loadWorkspaceDocs, trigger?.kind, trigger?.from]);

  React.useEffect(() => {
    if (!trigger) return;
    const id = requestAnimationFrame(() => {
      const selectedEl = listRef.current?.querySelector(".is-selected") as HTMLElement | null;
      selectedEl?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(id);
  }, [selectedIdx, trigger, pickingExistingDoc]);

  const commands = React.useMemo<SlashCommandItem[]>(() => {
    const base: SlashCommandItem[] = [
      {
        id: "paragraph",
        group: "basic",
        labelZh: "正文",
        labelEn: "Text",
        descZh: "普通段落文本",
        descEn: "Plain body text",
        keywords: "text paragraph p zw 正文 段落",
        icon: <Pilcrow size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).setParagraph().run();
        },
      },
      {
        id: "h1",
        group: "basic",
        shortcut: "#",
        labelZh: "一级标题",
        labelEn: "Heading 1",
        descZh: "大章节标题",
        descEn: "Large section heading",
        keywords: "h1 heading1 title bt 一级标题 大标题",
        icon: <Heading1 size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).setHeading({ level: 1 }).run();
        },
      },
      {
        id: "h2",
        group: "basic",
        shortcut: "##",
        labelZh: "二级标题",
        labelEn: "Heading 2",
        descZh: "中章节标题",
        descEn: "Medium section heading",
        keywords: "h2 heading2 bt 二级标题",
        icon: <Heading2 size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).setHeading({ level: 2 }).run();
        },
      },
      {
        id: "h3",
        group: "basic",
        shortcut: "###",
        labelZh: "三级标题",
        labelEn: "Heading 3",
        descZh: "小节标题",
        descEn: "Small section heading",
        keywords: "h3 heading3 bt 三级标题 小标题",
        icon: <Heading3 size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).setHeading({ level: 3 }).run();
        },
      },
      {
        id: "h4",
        group: "basic",
        shortcut: "####",
        labelZh: "四级标题",
        labelEn: "Heading 4",
        descZh: "子条目小标题",
        descEn: "Compact subsection heading",
        keywords: "h4 heading4 bt 四级标题",
        icon: <Heading4 size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).setHeading({ level: 4 }).run();
        },
      },
      {
        id: "todo",
        group: "list",
        shortcut: "[]",
        labelZh: "待办清单",
        labelEn: "To-do List",
        descZh: "可勾选的任务列表",
        descEn: "Track tasks with checkboxes",
        keywords: "todo task checklist checkbox db 待办 清单 任务",
        icon: <CheckSquare size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).toggleTaskList().run();
        },
      },
      {
        id: "bullet",
        group: "list",
        shortcut: "-",
        labelZh: "无序列表",
        labelEn: "Bulleted List",
        descZh: "项目符号列表",
        descEn: "Simple bullet list",
        keywords: "ul bullet list lb 无序 列表",
        icon: <List size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).toggleBulletList().run();
        },
      },
      {
        id: "ordered",
        group: "list",
        shortcut: "1.",
        labelZh: "有序列表",
        labelEn: "Numbered List",
        descZh: "带数字序号的列表",
        descEn: "Numbered list",
        keywords: "ol ordered number list bh 有序 编号 列表",
        icon: <ListOrdered size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).toggleOrderedList().run();
        },
      },
      {
        id: "quote",
        group: "list",
        shortcut: ">",
        labelZh: "引用块",
        labelEn: "Blockquote",
        descZh: "引用他人段落或摘录",
        descEn: "Capture a quote",
        keywords: "quote blockquote yy 引用",
        icon: <Quote size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).toggleBlockquote().run();
        },
      },
      {
        id: "code",
        group: "list",
        shortcut: "```",
        labelZh: "代码块",
        labelEn: "Code Block",
        descZh: "带语言选择和一键复制",
        descEn: "Code snippet with language selector",
        keywords: "code codeblock dm 代码 代码块",
        icon: <Code2 size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).toggleCodeBlock().run();
        },
      },
      {
        id: "callout",
        group: "list",
        labelZh: "高亮提示框",
        labelEn: "Callout",
        descZh: "突出显示重点、提示或警告",
        descEn: "Highlight important notes or warnings",
        keywords: "callout note tip warning ts 提示 高亮框",
        icon: <MessageSquareQuote size={15} />,
        run: (ed, r) => {
          ed.chain()
            .focus()
            .deleteRange(r)
            .insertContent({
              type: "loomCallout",
              attrs: { variant: "note" },
              content: [{ type: "paragraph" }],
            })
            .run();
        },
      },
      {
        id: "divider",
        group: "list",
        shortcut: "---",
        labelZh: "分割线",
        labelEn: "Divider",
        descZh: "用细线分隔上下内容",
        descEn: "Visual horizontal divider",
        keywords: "divider hr line fgx 分割线",
        icon: <Minus size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).setHorizontalRule().run();
        },
      },
      {
        id: "table",
        group: "data",
        labelZh: "置入表格",
        labelEn: "Table",
        descZh: "可编辑多列表格（支持切看板）",
        descEn: "Interactive table & board database",
        keywords: "table grid database bg 表格 数据表 置入表格",
        icon: <Table2 size={15} />,
        run: (ed, r) => {
          ed.chain()
            .focus()
            .deleteRange(r)
            .insertContent({
              type: "loomDatabase",
              attrs: createDefaultDatabaseAttrs("table", isZh),
            })
            .run();
        },
      },
      {
        id: "kanban",
        group: "data",
        labelZh: "任务看板",
        labelEn: "Kanban Board",
        descZh: "按状态分组拖拽的任务看板",
        descEn: "Drag & drop status board",
        keywords: "kanban board status kb 看板",
        icon: <Kanban size={15} />,
        run: (ed, r) => {
          ed.chain()
            .focus()
            .deleteRange(r)
            .insertContent({
              type: "loomDatabase",
              attrs: createDefaultDatabaseAttrs("kanban", isZh),
            })
            .run();
        },
      },
      {
        id: "image",
        group: "data",
        labelZh: "图片",
        labelEn: "Image",
        descZh: "从本地上传或嵌入图片",
        descEn: "Upload an image",
        keywords: "image img photo pic tp 图片",
        icon: <ImagePlus size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).run();
          onRequestImageUpload(r.from);
        },
      },
      {
        id: "attachment",
        group: "data",
        labelZh: "附件",
        labelEn: "Attachment",
        descZh: "上传本地文件并插入附件卡片",
        descEn: "Attach a local file card",
        keywords: "attachment file upload fj 附件 文件",
        icon: <Paperclip size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).run();
          onRequestAttachmentUpload(r.from);
        },
      },
      {
        id: "bookmark",
        group: "data",
        labelZh: "网页书签",
        labelEn: "Web Bookmark",
        descZh: "插入网页链接预览卡片",
        descEn: "Insert a web bookmark card",
        keywords: "bookmark url web link sq 书签 网页卡片",
        icon: <BookmarkPlus size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).run();
          const insertPos = r.from;
          onRequestPrompt({
            title: isZh ? "插入网页书签" : "Insert Web Bookmark",
            description: isZh ? "输入网页地址与可选显示标题。" : "Enter a URL and optional display title.",
            primaryLabel: isZh ? "网页链接" : "URL",
            primaryValue: "https://",
            primaryPlaceholder: "https://example.com",
            secondaryLabel: isZh ? "显示标题（可选）" : "Title (optional)",
            secondaryValue: "",
            secondaryPlaceholder: isZh ? "留空则使用链接地址" : "Leave blank to use URL",
            confirmText: isZh ? "插入" : "Insert",
            cancelText: isZh ? "取消" : "Cancel",
            onConfirm: (rawUrl, rawTitle) => {
              const trimmed = rawUrl.trim();
              if (!trimmed || trimmed === "https://") return;
              const url = /^[a-z]+:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
              const title = rawTitle.trim() || url;
              ed.chain()
                .focus(insertPos)
                .insertContent([
                  { type: "loomBookmark", attrs: { url, title } },
                  { type: "paragraph" },
                ])
                .run();
              requestAnimationFrame(() => {
                if (!ed.isDestroyed) ed.commands.focus();
              });
            },
          });
        },
      },
      {
        id: "today",
        group: "link",
        labelZh: "今天日期",
        labelEn: "Today",
        descZh: formatLocalDateOffset(0),
        descEn: formatLocalDateOffset(0),
        keywords: "today date rq jt 今天 日期",
        icon: <Calendar size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).insertContent(`${formatLocalDateOffset(0)} `).run();
        },
      },
      {
        id: "tomorrow",
        group: "link",
        labelZh: "明天日期",
        labelEn: "Tomorrow",
        descZh: formatLocalDateOffset(1),
        descEn: formatLocalDateOffset(1),
        keywords: "tomorrow date mt 明天",
        icon: <Calendar size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).insertContent(`${formatLocalDateOffset(1)} `).run();
        },
      },
      {
        id: "yesterday",
        group: "link",
        labelZh: "昨天日期",
        labelEn: "Yesterday",
        descZh: formatLocalDateOffset(-1),
        descEn: formatLocalDateOffset(-1),
        keywords: "yesterday date zt 昨天",
        icon: <Calendar size={15} />,
        run: (ed, r) => {
          ed.chain().focus().deleteRange(r).insertContent(`${formatLocalDateOffset(-1)} `).run();
        },
      },
    ];

    if (listWorkspaceDocs) {
      base.push({
        id: "link-existing-doc",
        group: "link",
        shortcut: "[[",
        labelZh: "关联已有文档",
        labelEn: "Link Existing Doc",
        descZh: "搜索并引用项目里的其他文档",
        descEn: "Reference an existing workspace doc",
        keywords: "link existing doc mention gl 关联 已有文档 引用",
        icon: <Link2 size={15} />,
        run: (_ed, _r) => {
          setPickingExistingDoc(true);
          setSelectedIdx(0);
          void loadWorkspaceDocs();
        },
      });
    }

    return base;
  }, [
    isZh,
    listWorkspaceDocs,
    loadWorkspaceDocs,
    onRequestAttachmentUpload,
    onRequestImageUpload,
    onRequestPrompt,
  ]);

  const query = (trigger?.query ?? "").trim().toLowerCase();

  const filteredCommands = React.useMemo(() => {
    if (!query) return commands;
    return commands.filter(
      (item) =>
        item.labelZh.toLowerCase().includes(query) ||
        item.labelEn.toLowerCase().includes(query) ||
        item.keywords.toLowerCase().includes(query),
    );
  }, [commands, query]);

  const filteredDocs = React.useMemo(() => {
    if (!query) return workspaceDocs;
    return workspaceDocs.filter(
      (d) => d.title.toLowerCase().includes(query) || d.path.toLowerCase().includes(query),
    );
  }, [query, workspaceDocs]);

  const selectExistingDoc = React.useCallback(
    (doc: LoomWorkspaceDocSummary) => {
      if (!trigger) return;
      const nodeType = trigger.kind === "mention" ? "loomLinkedDoc" : "loomLinkedDocCard";
      editor
        .chain()
        .focus()
        .deleteRange({ from: trigger.from, to: trigger.to })
        .insertContent({
          type: nodeType,
          attrs: {
            filePath: doc.path,
            title: doc.title,
            pageId: encodeLinkedDocPageId(doc.path),
          },
        })
        .run();
      onClose();
    },
    [editor, onClose, trigger],
  );

  const createAndLinkQueryDoc = React.useCallback(async () => {
    if (!trigger || !onCreateLinkedDoc) return;
    const title = trigger.query.trim() || (isZh ? "未命名关联文档" : "Linked Document");
    const created = await onCreateLinkedDoc({ title, markdown: `# ${title}\n\n` });
    if (created?.path) {
      editor
        .chain()
        .focus()
        .deleteRange({ from: trigger.from, to: trigger.to })
        .insertContent({
          type: trigger.kind === "mention" ? "loomLinkedDoc" : "loomLinkedDocCard",
          attrs: {
            filePath: created.path,
            title: created.title || title,
            pageId: encodeLinkedDocPageId(created.path),
          },
        })
        .run();
    }
    onClose();
  }, [editor, isZh, onClose, onCreateLinkedDoc, trigger]);

  React.useEffect(() => {
    if (!trigger) return;
    const totalCount = pickingExistingDoc
      ? filteredDocs.length + (onCreateLinkedDoc && query ? 1 : 0)
      : filteredCommands.length;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        if (totalCount > 0) setSelectedIdx((prev) => (prev + 1) % totalCount);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (totalCount > 0) setSelectedIdx((prev) => (prev - 1 + totalCount) % totalCount);
      } else if (e.key === "Enter") {
        if (totalCount === 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (pickingExistingDoc) {
          const hit = filteredDocs[selectedIdx];
          if (hit) {
            selectExistingDoc(hit);
          } else if (onCreateLinkedDoc && query) {
            void createAndLinkQueryDoc();
          }
        } else {
          const cmd = filteredCommands[selectedIdx];
          if (cmd) {
            const stayOpen = cmd.id === "link-existing-doc";
            void cmd.run(editor, { from: trigger.from, to: trigger.to });
            if (!stayOpen) onClose();
          }
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [
    createAndLinkQueryDoc,
    editor,
    filteredCommands,
    filteredDocs,
    onClose,
    onCreateLinkedDoc,
    pickingExistingDoc,
    query,
    selectExistingDoc,
    selectedIdx,
    trigger,
  ]);

  // Dismiss on outside click
  React.useEffect(() => {
    if (!trigger) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [onClose, trigger]);

  if (!trigger) return null;
  if (!pickingExistingDoc && trigger.triggerChar === "、" && filteredCommands.length === 0) {
    return null;
  }

  const rootEl = editor.view.dom.closest(".loom-doc-editor-root") as HTMLElement | null;
  const rootRect = rootEl?.getBoundingClientRect() ?? {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  };
  const localLeft = trigger.coords.left - rootRect.left;
  const localTop = trigger.coords.top - rootRect.top;
  const clampedLeft = Math.max(12, Math.min(Math.max(12, rootRect.width - 308), localLeft));
  const clampedTop =
    localTop + 320 > rootRect.height
      ? Math.max(12, localTop - 300)
      : Math.max(12, localTop + 6);

  return (
    <div
      ref={menuRef}
      className="loom-doc-slash-menu"
      data-testid={pickingExistingDoc ? "loom-doc-mention-menu" : "loom-doc-slash-menu"}
      style={{ top: `${clampedTop}px`, left: `${clampedLeft}px` }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="loom-doc-slash-header">
        {pickingExistingDoc
          ? isZh ? "选择要关联的文档" : "Link a document"
          : isZh ? "插入块 / 格式" : "Insert block"}
      </div>

      <div className="loom-doc-slash-list" ref={listRef}>
        {pickingExistingDoc ? (
          loadingDocs ? (
            <div className="loom-doc-slash-empty">{isZh ? "正在加载文档列表…" : "Loading docs…"}</div>
          ) : filteredDocs.length === 0 && !(onCreateLinkedDoc && query) ? (
            <div className="loom-doc-slash-empty">{isZh ? "没有匹配的文档" : "No matching documents"}</div>
          ) : (
            <>
              {filteredDocs.map((doc, idx) => (
                <button
                  key={doc.path}
                  type="button"
                  className={`loom-doc-slash-item ${selectedIdx === idx ? "is-selected" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => selectExistingDoc(doc)}
                >
                  <span className="loom-doc-slash-icon">
                    <FileText size={15} />
                  </span>
                  <span className="loom-doc-slash-text">
                    <span className="loom-doc-slash-label">{doc.title}</span>
                    <span className="loom-doc-slash-desc">{doc.path}</span>
                  </span>
                </button>
              ))}
              {onCreateLinkedDoc && query ? (
                <button
                  type="button"
                  className={`loom-doc-slash-item ${selectedIdx === filteredDocs.length ? "is-selected" : ""}`}
                  onMouseEnter={() => setSelectedIdx(filteredDocs.length)}
                  onClick={() => void createAndLinkQueryDoc()}
                >
                  <span className="loom-doc-slash-icon">
                    <FilePlus2 size={15} />
                  </span>
                  <span className="loom-doc-slash-text">
                    <span className="loom-doc-slash-label">
                      {isZh ? `新建并关联「${trigger.query.trim()}」` : `Create "${trigger.query.trim()}"`}
                    </span>
                    <span className="loom-doc-slash-desc">
                      {isZh ? "创建新文档并插入链接" : "Create and link new document"}
                    </span>
                  </span>
                </button>
              ) : null}
            </>
          )
        ) : filteredCommands.length === 0 ? (
          <div className="loom-doc-slash-empty">{isZh ? "没有匹配的命令" : "No matching blocks"}</div>
        ) : (
          filteredCommands.map((cmd, idx) => {
            const prevGroup = idx > 0 ? filteredCommands[idx - 1]?.group : null;
            const showGroupHeader = !query && cmd.group !== prevGroup;
            const groupLabel =
              cmd.group === "basic"
                ? isZh
                  ? "基础格式"
                  : "Basic"
                : cmd.group === "list"
                  ? isZh
                    ? "列表与结构"
                    : "Lists & Layout"
                  : cmd.group === "data"
                    ? isZh
                      ? "数据与媒体"
                      : "Data & Media"
                    : isZh
                      ? "关联与快捷"
                      : "Links & Dates";
            return (
              <React.Fragment key={cmd.id}>
                {showGroupHeader ? (
                  <div className="loom-doc-slash-group-label">{groupLabel}</div>
                ) : null}
                <button
                  type="button"
                  className={`loom-doc-slash-item ${selectedIdx === idx ? "is-selected" : ""}`}
                  data-slash-id={cmd.id}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    const stayOpen = cmd.id === "link-existing-doc";
                    void cmd.run(editor, { from: trigger.from, to: trigger.to });
                    if (!stayOpen) onClose();
                  }}
                >
                  <span className="loom-doc-slash-icon">{cmd.icon}</span>
                  <span className="loom-doc-slash-text">
                    <span className="loom-doc-slash-label">{isZh ? cmd.labelZh : cmd.labelEn}</span>
                    <span className="loom-doc-slash-desc">{isZh ? cmd.descZh : cmd.descEn}</span>
                  </span>
                  {cmd.shortcut ? (
                    <span className="loom-doc-slash-shortcut">{cmd.shortcut}</span>
                  ) : null}
                </button>
              </React.Fragment>
            );
          })
        )}
      </div>
    </div>
  );
};
