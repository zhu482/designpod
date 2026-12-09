import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ExternalLink, Globe, Paperclip, Trash2 } from "lucide-react";
import { useLoomDocumentEditorContext } from "../editor-context";

function LoomBookmarkView({ node, deleteNode, selected }: NodeViewProps) {
  const { isZh, readOnly } = useLoomDocumentEditorContext();
  const url = typeof node.attrs.url === "string" ? node.attrs.url : "";
  const title = typeof node.attrs.title === "string" && node.attrs.title ? node.attrs.title : url;

  let host = url;
  try {
    host = new URL(url).hostname;
  } catch {
    // keep raw
  }

  return (
    <NodeViewWrapper
      className={`loom-doc-linked-card ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      data-testid="loom-doc-bookmark"
    >
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="loom-doc-linked-card-main"
      >
        <span className="loom-doc-linked-card-icon">
          <Globe size={17} />
        </span>
        <span className="loom-doc-linked-card-meta">
          <span className="loom-doc-linked-card-title">{title}</span>
          <span className="loom-doc-linked-card-path">{host}</span>
        </span>
        <ExternalLink size={14} className="loom-doc-linked-card-arrow" />
      </a>
      {!readOnly ? (
        <button
          type="button"
          className="loom-doc-block-delete"
          onMouseDown={(e) => e.preventDefault()}
          onClick={deleteNode}
          aria-label={isZh ? "删除书签" : "Delete bookmark"}
        >
          <Trash2 size={13} />
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}

function LoomAttachmentView({ node, deleteNode, selected }: NodeViewProps) {
  const { isZh, readOnly, resolveAssetUrl } = useLoomDocumentEditorContext();
  const src = typeof node.attrs.src === "string" ? node.attrs.src : "";
  const name = typeof node.attrs.name === "string" && node.attrs.name ? node.attrs.name : src;
  const href =
    resolveAssetUrl && src && !/^(?:https?:|data:|blob:|\/api\/)/i.test(src)
      ? resolveAssetUrl(src.replace(/^\.\//, ""))
      : src;

  return (
    <NodeViewWrapper
      className={`loom-doc-linked-card ${selected ? "is-selected" : ""}`}
      contentEditable={false}
      data-testid="loom-doc-attachment"
    >
      <a
        href={href}
        download={name}
        target="_blank"
        rel="noopener noreferrer"
        className="loom-doc-linked-card-main"
      >
        <span className="loom-doc-linked-card-icon">
          <Paperclip size={17} />
        </span>
        <span className="loom-doc-linked-card-meta">
          <span className="loom-doc-linked-card-title">{name}</span>
          {src ? <span className="loom-doc-linked-card-path">{src}</span> : null}
        </span>
        <ExternalLink size={14} className="loom-doc-linked-card-arrow" />
      </a>
      {!readOnly ? (
        <button
          type="button"
          className="loom-doc-block-delete"
          onMouseDown={(e) => e.preventDefault()}
          onClick={deleteNode}
          aria-label={isZh ? "删除附件" : "Delete attachment"}
        >
          <Trash2 size={13} />
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}

export const LoomBookmark = Node.create({
  name: "loomBookmark",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      url: { default: "" },
      title: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-loom-bookmark="1"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-loom-bookmark": "1" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomBookmarkView);
  },
});

export const LoomAttachment = Node.create({
  name: "loomAttachment",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: "" },
      name: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-loom-attachment="1"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-loom-attachment": "1" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomAttachmentView);
  },
});
