import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ArrowUpRight, FileText, Trash2 } from "lucide-react";
import React from "react";
import { useLoomDocumentEditorContext } from "../editor-context";
import { decodeLinkedDocPageId } from "../linked-doc-url";

function resolveDocTitle(attrs: Record<string, unknown>, isZh: boolean): { filePath: string; title: string } {
  const pageId = typeof attrs.pageId === "string" ? attrs.pageId : "";
  const rawPath = typeof attrs.filePath === "string" ? attrs.filePath : "";
  const filePath = rawPath || decodeLinkedDocPageId(pageId) || "";
  const rawTitle = typeof attrs.title === "string" ? attrs.title.trim() : "";
  const fallback = filePath.split("/").pop()?.replace(/\.md$/i, "") || (isZh ? "关联文档" : "Linked Document");
  return { filePath, title: rawTitle || fallback };
}

function LoomLinkedDocInlineView({ node, selected }: NodeViewProps) {
  const { isZh, onOpenLinkedDoc } = useLoomDocumentEditorContext();
  const { filePath, title } = resolveDocTitle(node.attrs, isZh);

  return (
    <NodeViewWrapper
      as="span"
      className={`loom-doc-linked-pill ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      role="button"
      tabIndex={0}
      title={filePath || title}
      data-testid="loom-doc-linked-pill"
      onClick={(e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (filePath && onOpenLinkedDoc) {
          void onOpenLinkedDoc(filePath);
        }
      }}
      onKeyDown={(e: React.KeyboardEvent) => {
        if ((e.key === "Enter" || e.key === " ") && filePath && onOpenLinkedDoc) {
          e.preventDefault();
          void onOpenLinkedDoc(filePath);
        }
      }}
    >
      <FileText size={13} className="loom-doc-linked-pill-icon" />
      <span className="loom-doc-linked-pill-label">{title}</span>
    </NodeViewWrapper>
  );
}

function LoomLinkedDocCardView({ node, deleteNode, selected }: NodeViewProps) {
  const { isZh, readOnly, onOpenLinkedDoc } = useLoomDocumentEditorContext();
  const { filePath, title } = resolveDocTitle(node.attrs, isZh);

  return (
    <NodeViewWrapper
      className={`loom-doc-linked-card ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      data-testid="loom-doc-linked-card"
    >
      <button
        type="button"
        className="loom-doc-linked-card-main"
        onClick={() => {
          if (filePath && onOpenLinkedDoc) {
            void onOpenLinkedDoc(filePath);
          }
        }}
      >
        <span className="loom-doc-linked-card-icon">
          <FileText size={17} />
        </span>
        <span className="loom-doc-linked-card-meta">
          <span className="loom-doc-linked-card-title">{title}</span>
          {filePath ? <span className="loom-doc-linked-card-path">{filePath}</span> : null}
        </span>
        <ArrowUpRight size={15} className="loom-doc-linked-card-arrow" />
      </button>
      {!readOnly ? (
        <button
          type="button"
          className="loom-doc-block-delete"
          onMouseDown={(e) => e.preventDefault()}
          onClick={deleteNode}
          aria-label={isZh ? "移除文档卡片" : "Remove linked doc card"}
        >
          <Trash2 size={13} />
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}

export const LoomLinkedDoc = Node.create({
  name: "loomLinkedDoc",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      filePath: { default: "" },
      title: { default: "" },
      pageId: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-loom-linked-doc="1"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", { ...HTMLAttributes, "data-loom-linked-doc": "1" }, HTMLAttributes.title || "Doc"];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomLinkedDocInlineView);
  },
});

export const LoomLinkedDocCard = Node.create({
  name: "loomLinkedDocCard",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      filePath: { default: "" },
      title: { default: "" },
      pageId: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-loom-linked-doc-card="1"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-loom-linked-doc-card": "1" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomLinkedDocCardView);
  },
});
