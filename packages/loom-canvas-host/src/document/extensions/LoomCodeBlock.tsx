import { Button, Select } from "@designpod/canvas-components";
import { Node, textblockTypeInputRule } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Check, Copy } from "lucide-react";
import React from "react";
import { DocTooltip } from "../components/DocTooltip";
import { useLoomDocumentEditorContext } from "../editor-context";

const CODE_HIGHLIGHT_PLUGIN_KEY = new PluginKey("loomCodeHighlight");

const KEYWORD_SET = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "def", "delete", "do", "elif", "else", "enum", "export",
  "extends", "false", "finally", "fn", "for", "from", "func", "function", "go",
  "if", "impl", "import", "in", "interface", "is", "let", "loop", "match", "mod",
  "mut", "new", "nil", "none", "null", "package", "pass", "private", "pub",
  "public", "raise", "readonly", "return", "self", "select", "static", "struct",
  "super", "switch", "then", "this", "throw", "trait", "true", "try", "type",
  "typeof", "undefined", "use", "var", "void", "where", "while", "with", "yield",
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
  "JOIN", "LEFT", "RIGHT", "INNER", "ON", "GROUP", "BY", "ORDER", "LIMIT", "AS",
  "AND", "OR", "NOT", "NULL", "CREATE", "TABLE",
]);

function buildCodeDecorations(doc: PmNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    const text = node.textContent;
    if (!text) return false;
    const base = pos + 1;
    const tokenRe =
      /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|--[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|<\/?[A-Za-z][A-Za-z0-9-]*\b|[A-Za-z_$][A-Za-z0-9_$]*)/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(text)) !== null) {
      const tok = match[0];
      const from = base + match.index;
      const to = from + tok.length;
      let cls = "";
      if (tok.startsWith("//") || tok.startsWith("/*") || tok.startsWith("#") || tok.startsWith("--")) {
        cls = "loom-tok-comment";
      } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
        cls = "loom-tok-string";
      } else if (/^\d/.test(tok)) {
        cls = "loom-tok-number";
      } else if (tok.startsWith("<")) {
        cls = "loom-tok-keyword";
      } else if (KEYWORD_SET.has(tok)) {
        cls = "loom-tok-keyword";
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
        cls = "loom-tok-type";
      }
      if (cls) {
        decorations.push(Decoration.inline(from, to, { class: cls }));
      }
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    loomCodeBlock: {
      setCodeBlock: (attributes?: { language?: string }) => ReturnType;
      toggleCodeBlock: (attributes?: { language?: string }) => ReturnType;
    };
  }
}

const LANGUAGES: Array<{ value: string; label: string }> = [
  { value: "", label: "Plain Text" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "python", label: "Python" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "json", label: "JSON" },
  { value: "bash", label: "Bash" },
  { value: "sql", label: "SQL" },
  { value: "markdown", label: "Markdown" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust" },
];

function LoomCodeBlockView({ node, updateAttributes, editor }: NodeViewProps) {
  const { isZh, readOnly } = useLoomDocumentEditorContext();
  const [copied, setCopied] = React.useState(false);
  const lang = typeof node.attrs.language === "string" ? node.attrs.language : "";

  const handleCopy = React.useCallback(() => {
    const text = node.textContent;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }, [node]);

  return (
    <NodeViewWrapper className="loom-doc-codeblock" data-testid="loom-doc-codeblock">
      <div className="loom-doc-codeblock-header" contentEditable={false}>
        <Select
          className="loom-doc-codeblock-lang"
          aria-label={isZh ? "编程语言" : "Code language"}
          disabled={readOnly || !editor.isEditable}
          value={lang}
          onChange={(e) => updateAttributes({ language: e.target.value })}
        >
          {LANGUAGES.map((item) => (
            <option key={item.value || "plain"} value={item.value}>
              {item.label}
            </option>
          ))}
        </Select>
        <DocTooltip label={isZh ? "复制代码" : "Copy code"} side="top">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="loom-doc-codeblock-copy"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCopy}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? (isZh ? "已复制" : "Copied") : isZh ? "复制" : "Copy"}</span>
          </Button>
        </DocTooltip>
      </div>
      <pre className="loom-doc-codeblock-pre">
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

export const LoomCodeBlock = Node.create({
  name: "codeBlock",
  content: "text*",
  marks: "",
  group: "block",
  code: true,
  defining: true,

  addAttributes() {
    return {
      language: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-language") ?? "",
        renderHTML: (attrs) => (attrs.language ? { "data-language": attrs.language } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "pre", preserveWhitespace: "full" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["pre", HTMLAttributes, ["code", 0]];
  },

  addCommands() {
    return {
      setCodeBlock:
        (attributes) =>
        ({ commands }) => {
          return commands.setNode(this.name, attributes);
        },
      toggleCodeBlock:
        (attributes) =>
        ({ commands }) => {
          return commands.toggleNode(this.name, "paragraph", attributes);
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (!this.editor.isActive("codeBlock")) return false;
        return this.editor.commands.insertContent("  ");
      },
      "Mod-Enter": () => {
        if (!this.editor.isActive("codeBlock")) return false;
        return this.editor.commands.exitCode();
      },
    };
  },

  addInputRules() {
    return [
      textblockTypeInputRule({
        find: /^```([a-zA-Z0-9_+#.-]*)\s$/,
        type: this.type,
        getAttributes: (match) => ({
          language: (match[1] ?? "").trim().toLowerCase(),
        }),
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LoomCodeBlockView);
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: CODE_HIGHLIGHT_PLUGIN_KEY,
        state: {
          init: (_config, { doc }) => buildCodeDecorations(doc),
          apply: (tr, oldSet) => {
            if (!tr.docChanged) return oldSet;
            return buildCodeDecorations(tr.doc);
          },
        },
        props: {
          decorations(state) {
            return CODE_HIGHLIGHT_PLUGIN_KEY.getState(state);
          },
        },
      }),
    ];
  },
});
