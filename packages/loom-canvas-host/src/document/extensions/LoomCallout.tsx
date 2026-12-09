import { Node, wrappingInputRule } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { AlertTriangle, Info, Lightbulb, Sparkles, Trash2 } from "lucide-react";
import React from "react";
import { useLoomDocumentEditorContext } from "../editor-context";
import type { LoomCalloutVariant } from "../types";

const CALLOUT_META: Record<
  LoomCalloutVariant,
  { labelZh: string; labelEn: string; Icon: React.FC<{ size?: number }> }
> = {
  note: { labelZh: "提示", labelEn: "Note", Icon: Info },
  tip: { labelZh: "建议", labelEn: "Tip", Icon: Lightbulb },
  warning: { labelZh: "注意", labelEn: "Warning", Icon: AlertTriangle },
  important: { labelZh: "重点", labelEn: "Important", Icon: Sparkles },
};

const VARIANT_ORDER: LoomCalloutVariant[] = ["note", "tip", "warning", "important"];

function LoomCalloutView({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const { isZh, readOnly } = useLoomDocumentEditorContext();
  const variant: LoomCalloutVariant = VARIANT_ORDER.includes(node.attrs.variant as LoomCalloutVariant)
    ? (node.attrs.variant as LoomCalloutVariant)
    : "note";
  const meta = CALLOUT_META[variant];
  const Icon = meta.Icon;

  const cycleVariant = React.useCallback(() => {
    if (readOnly) return;
    const idx = VARIANT_ORDER.indexOf(variant);
    const next = VARIANT_ORDER[(idx + 1) % VARIANT_ORDER.length] ?? "note";
    updateAttributes({ variant: next });
  }, [readOnly, updateAttributes, variant]);

  return (
    <NodeViewWrapper className={`loom-doc-callout loom-doc-callout--${variant}`} data-testid="loom-doc-callout">
      <div className="loom-doc-callout-gutter" contentEditable={false}>
        <button
          type="button"
          className="loom-doc-callout-badge"
          onMouseDown={(e) => e.preventDefault()}
          onClick={cycleVariant}
          title={isZh ? `切换类型（当前：${meta.labelZh}）` : `Switch callout (${meta.labelEn})`}
          disabled={readOnly}
        >
          <Icon size={15} />
        </button>
      </div>
      <div className="loom-doc-callout-body">
        <NodeViewContent />
      </div>
      {!readOnly ? (
        <button
          type="button"
          className="loom-doc-block-delete"
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={deleteNode}
          aria-label={isZh ? "删除提示框" : "Delete callout"}
          title={isZh ? "删除" : "Delete"}
        >
          <Trash2 size={13} />
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}

export const LoomCallout = Node.create({
  name: "loomCallout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "note",
        parseHTML: (el) => el.getAttribute("data-variant") ?? "note",
        renderHTML: (attrs) => ({ "data-variant": attrs.variant }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-loom-callout="1"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-loom-callout": "1" }, 0];
  },

  addInputRules() {
    return [
      wrappingInputRule({
        find: /^:::\s$/,
        type: this.type,
        getAttributes: () => ({ variant: "note" }),
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomCalloutView);
  },
});
