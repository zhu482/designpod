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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeSafeUrl(raw: string): string | null {
  const href = raw.trim();
  if (!href) return null;
  if (/^(?:https?:\/\/|mailto:|#|\/|\.\/|\.\.\/)/i.test(href)) return href;
  return null;
}

function resolveImageSrc(raw: string, resolveAssetUrl?: (relPath: string) => string): string | null {
  const cleaned = raw.trim().replace(/^<(.+)>$/, "$1").trim();
  if (!cleaned) return null;
  if (/^(?:https?:\/\/|data:image\/|blob:|\/api\/)/i.test(cleaned)) return cleaned;
  if (resolveAssetUrl && !/^[a-z]+:/i.test(cleaned)) {
    return resolveAssetUrl(cleaned.replace(/^\.\//, ""));
  }
  return normalizeSafeUrl(cleaned);
}

function renderInlineMarkdown(text: string, resolveAssetUrl?: (relPath: string) => string): string {
  // Extract markdown images before HTML escaping so `<path with spaces>` is preserved intact
  const imageTokens: string[] = [];
  const withoutImages = text.replace(
    /!\[([^\]]*)\]\((?:<([^>\n]+)>|([^)\n]+))\)/g,
    (_match, altRaw: string, angleUrl: string | undefined, plainUrl: string | undefined) => {
      const rawSrc = (angleUrl ?? plainUrl ?? "").trim();
      const resolved = resolveImageSrc(rawSrc, resolveAssetUrl);
      if (!resolved) return "";
      const token = `\u0000IMG${imageTokens.length}\u0000`;
      imageTokens.push(
        `<span contenteditable="false" data-md-img="1" style="display:block;margin:8px 0"><img data-md-src="${escapeHtml(rawSrc)}" src="${escapeHtml(resolved)}" alt="${escapeHtml(altRaw)}" style="display:block;max-width:100%;max-height:240px;border-radius:10px;object-fit:contain;border:1px solid rgba(20,21,24,0.06)" /></span>`,
      );
      return token;
    },
  );
  let html = escapeHtml(withoutImages);
  // Inline code first so emphasis inside backticks is untouched
  const codeTokens: string[] = [];
  html = html.replace(/`([^`\n]+)`/g, (_match, inner: string) => {
    const token = `\u0000CODE${codeTokens.length}\u0000`;
    codeTokens.push(`<code>${inner}</code>`);
    return token;
  });
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, url: string) => {
    const safe = normalizeSafeUrl(url);
    return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noreferrer noopener">${label}</a>` : label;
  });
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  html = html.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  html = html.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>");
  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeTokens[Number(idx)] ?? "");
  html = html.replace(/\u0000IMG(\d+)\u0000/g, (_m, idx: string) => imageTokens[Number(idx)] ?? "");
  return html;
}

export function markdownToInlineHtml(markdown: string, resolveAssetUrl?: (relPath: string) => string): string {
  const normalized = markdown.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "<p><br></p>";
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i]!.trim())) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Standalone image block
    const standaloneImg = line.trim().match(/^!\[([^\]]*)\]\((?:<([^>\n]+)>|([^)\n]+))\)$/);
    if (standaloneImg) {
      const altRaw = standaloneImg[1] ?? "";
      const rawSrc = (standaloneImg[2] ?? standaloneImg[3] ?? "").trim();
      const resolved = resolveImageSrc(rawSrc, resolveAssetUrl);
      if (resolved) {
        blocks.push(
          `<figure contenteditable="false" data-md-img="1" style="margin:8px 0;padding:0"><img data-md-src="${escapeHtml(rawSrc)}" src="${escapeHtml(resolved)}" alt="${escapeHtml(altRaw)}" style="display:block;max-width:100%;max-height:260px;border-radius:10px;object-fit:contain;border:1px solid rgba(20,21,24,0.06)" /></figure>`,
        );
      }
      i += 1;
      continue;
    }

    // Markdown pipe table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1]!)
    ) {
      const splitRow = (rawRow: string) =>
        rawRow
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());
      const headers = splitRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") {
        bodyRows.push(splitRow(lines[i]!));
        i += 1;
      }
      const thead = `<thead><tr>${headers
        .map(
          (cell) =>
            `<th style="border:1px solid rgba(20,21,24,0.1);background:rgba(20,21,24,0.03);padding:4px 8px;text-align:left;font-weight:600">${renderInlineMarkdown(cell, resolveAssetUrl)}</th>`,
        )
        .join("")}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_h, idx) =>
                  `<td style="border:1px solid rgba(20,21,24,0.08);padding:4px 8px">${renderInlineMarkdown(row[idx] ?? "", resolveAssetUrl)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("")}</tbody>`;
      blocks.push(
        `<table style="width:100%;border-collapse:collapse;margin:8px 0;font-size:12px">${thead}${tbody}</table>`,
      );
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line.trim())) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    // Heading H1-H3 (collapse H4-H6 into H3 for clean inline card hierarchy)
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1]!.length);
      blocks.push(`<h${level}>${renderInlineMarkdown(headingMatch[2]!.trim(), resolveAssetUrl) || "<br>"}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) {
        quoteLines.push(lines[i]!.replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        `<blockquote><p>${quoteLines.map((l) => renderInlineMarkdown(l, resolveAssetUrl)).join("<br>")}</p></blockquote>`,
      );
      continue;
    }

    // To-do checklist
    if (/^\s*[-*+]\s+\[( |x|X)\]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+\[( |x|X)\]\s+/.test(lines[i]!)) {
        const match = lines[i]!.match(/^\s*[-*+]\s+\[( |x|X)\]\s+(.*)$/);
        const checked = match?.[1]?.toLowerCase() === "x";
        const body = match?.[2] ?? "";
        items.push(
          `<li data-todo="${checked ? "true" : "false"}" style="list-style:none;display:flex;align-items:flex-start;gap:6px"><span contenteditable="false" style="user-select:none;opacity:0.75">${checked ? "☑" : "☐"}</span><span style="${checked ? "text-decoration:line-through;opacity:0.65" : ""}">${renderInlineMarkdown(body, resolveAssetUrl)}</span></li>`,
        );
        i += 1;
      }
      blocks.push(`<ul style="padding-left:0">${items.join("")}</ul>`);
      continue;
    }

    // Bullet list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(`<li>${renderInlineMarkdown(lines[i]!.replace(/^\s*[-*+]\s+/, ""), resolveAssetUrl)}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(`<li>${renderInlineMarkdown(lines[i]!.replace(/^\s*\d+\.\s+/, ""), resolveAssetUrl)}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !/^(?:```|#{1,6}\s|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(?:---+|\*\*\*+|___+)\s*$|!\[[^\]]*\]\()/.test(lines[i]!)
    ) {
      paraLines.push(lines[i]!);
      i += 1;
    }
    blocks.push(`<p>${paraLines.map((l) => renderInlineMarkdown(l, resolveAssetUrl)).join("<br>")}</p>`);
  }

  return blocks.length > 0 ? blocks.join("") : "<p><br></p>";
}

function serializeInlineNode(node: Node, listDepth: number): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replace(/\u00a0/g, " ");
  }
  if (!(node instanceof HTMLElement)) return "";
  const tag = node.tagName.toLowerCase();
  const inline = () =>
    Array.from(node.childNodes)
      .map((child) => serializeInlineNode(child, listDepth))
      .join("");
  const text = () => inline().trim();

  if (/^h[1-6]$/.test(tag)) {
    const content = text();
    return content ? `${"#".repeat(Number(tag[1]))} ${content}` : "";
  }
  if (tag === "p" || tag === "div") return text();
  if (tag === "br") return "\n";
  if (tag === "strong" || tag === "b") {
    const inner = inline();
    return inner.trim() ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    const inner = inline();
    return inner.trim() ? `*${inner}*` : "";
  }
  if (tag === "del" || tag === "s") {
    const inner = inline();
    return inner.trim() ? `~~${inner}~~` : "";
  }
  if (tag === "code" && node.parentElement?.tagName.toLowerCase() !== "pre") {
    const inner = inline();
    return inner ? `\`${inner}\`` : "";
  }
  if (tag === "a") {
    const href = normalizeSafeUrl(node.getAttribute("href") ?? "");
    const label = inline();
    return href ? `[${label || href}](${href})` : label;
  }
  if (tag === "blockquote") {
    const content = text();
    return content
      ? content
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")
      : "";
  }
  if (tag === "pre") {
    const raw = (node.textContent ?? "").replace(/\n$/, "");
    return `\`\`\`\n${raw}\n\`\`\``;
  }
  if (tag === "figure" || node.getAttribute("data-md-img") === "1") {
    const img = node.querySelector("img");
    if (!img) return "";
    const src = img.getAttribute("data-md-src") || img.getAttribute("src") || "";
    const alt = img.getAttribute("alt") || "";
    return src ? `![${alt}](${src})` : "";
  }
  if (tag === "img") {
    const src = node.getAttribute("data-md-src") || node.getAttribute("src") || "";
    const alt = node.getAttribute("alt") || "";
    return src ? `![${alt}](${src})` : "";
  }
  if (tag === "table") {
    const rows = Array.from(node.querySelectorAll("tr")).map((tr) =>
      Array.from(tr.children).map((cell) => (cell.textContent ?? "").trim().replace(/\|/g, "\\|")),
    );
    if (rows.length === 0) return "";
    const header = rows[0]!;
    const sep = header.map(() => "---");
    const lines = [
      `| ${header.join(" | ")} |`,
      `| ${sep.join(" | ")} |`,
      ...rows.slice(1).map((r) => `| ${header.map((_h, idx) => r[idx] ?? "").join(" | ")} |`),
    ];
    return lines.join("\n");
  }
  if (tag === "ul" || tag === "ol") {
    return Array.from(node.children)
      .filter((child) => child.tagName.toLowerCase() === "li")
      .map((child, idx) => {
        const todoAttr = child.getAttribute("data-todo");
        if (todoAttr === "true" || todoAttr === "false") {
          const textSpan = child.children[1] ?? child;
          const body = serializeInlineNode(textSpan, listDepth + 1).trim();
          return `${"  ".repeat(listDepth)}- [${todoAttr === "true" ? "x" : " "}] ${body}`;
        }
        const prefix = tag === "ol" ? `${idx + 1}. ` : "- ";
        const body = serializeInlineNode(child, listDepth + 1).trim();
        return `${"  ".repeat(listDepth)}${prefix}${body}`;
      })
      .filter((line) => line.trim() !== "-" && line.trim() !== "1.")
      .join("\n");
  }
  if (tag === "li") return inline();
  if (tag === "hr") return "---";
  return inline();
}

export function inlineHtmlToMarkdown(root: HTMLElement): string {
  const blocks = Array.from(root.childNodes)
    .map((node) => serializeInlineNode(node, 0))
    .map((block) => block.replace(/\n{3,}/g, "\n\n").trim())
    .filter(Boolean);
  return blocks.join("\n\n");
}

function readFormatState(editor: HTMLElement): FormatState {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !editor.contains(selection.anchorNode)) {
    return EMPTY_FORMAT_STATE;
  }
  let block: FormatState["block"] = "p";
  let ul = false;
  let ol = false;
  let cursor: Node | null = selection.anchorNode;
  while (cursor && cursor !== editor) {
    if (cursor instanceof HTMLElement) {
      const tag = cursor.tagName.toLowerCase();
      if (tag === "h1" || tag === "h2" || tag === "h3") block = tag;
      else if (tag === "ul") ul = true;
      else if (tag === "ol") ol = true;
    }
    cursor = cursor.parentNode;
  }
  let bold = false;
  let italic = false;
  try {
    bold = document.queryCommandState("bold");
    italic = document.queryCommandState("italic");
  } catch {
    // ignore unsupported queryCommandState
  }
  return { block, bold, italic, ul, ol };
}

function placeCaretAtEnd(element: HTMLElement) {
  try {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // ignore selection errors
  }
}

export function LoomInlineTextEditor({
  markdown,
  onChange,
  renderToolbar,
  locale,
  resolveAssetUrl,
}: LoomInlineTextEditorProps) {
  const isEn = !isZhLocale(locale);
  const editorRef = React.useRef<HTMLDivElement>(null);
  const composingRef = React.useRef(false);
  const lastEmittedRef = React.useRef<string>(markdown);
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const resolveAssetUrlRef = React.useRef(resolveAssetUrl);
  resolveAssetUrlRef.current = resolveAssetUrl;

  const [format, setFormat] = React.useState<FormatState>(EMPTY_FORMAT_STATE);
  const [empty, setEmpty] = React.useState(() => !markdown.trim());

  // Hydrate initial content & external updates (never overwrite while user is actively typing)
  React.useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const isFocused = document.activeElement === el || el.contains(document.activeElement);
    if (el.dataset.initialized === "true" && (isFocused || markdown === lastEmittedRef.current)) {
      return;
    }
    el.innerHTML = markdownToInlineHtml(markdown, resolveAssetUrlRef.current);
    el.dataset.initialized = "true";
    lastEmittedRef.current = markdown;
    setEmpty(!markdown.trim());
  }, [markdown]);

  const syncFormat = React.useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setFormat(readFormatState(el));
  }, []);

  React.useEffect(() => {
    const onSelectionChange = () => {
      const el = editorRef.current;
      if (!el) return;
      const sel = window.getSelection();
      if (sel && sel.anchorNode && el.contains(sel.anchorNode)) {
        setFormat(readFormatState(el));
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  const emitChange = React.useCallback(() => {
    const el = editorRef.current;
    if (!el || composingRef.current) return;
    const nextMarkdown = inlineHtmlToMarkdown(el);
    setEmpty(!nextMarkdown.trim());
    if (nextMarkdown !== lastEmittedRef.current) {
      lastEmittedRef.current = nextMarkdown;
      onChangeRef.current(nextMarkdown);
    }
  }, []);

  const ensureFocused = React.useCallback(() => {
    const el = editorRef.current;
    if (!el) return null;
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode || !el.contains(sel.anchorNode)) {
      el.focus({ preventScroll: true });
      placeCaretAtEnd(el);
    }
    return el;
  }, []);

  const toggleHeading = React.useCallback(
    (level: 1 | 2 | 3) => {
      const el = ensureFocused();
      if (!el) return;
      const targetTag = `h${level}` as const;
      const current = readFormatState(el);
      document.execCommand("formatBlock", false, current.block === targetTag ? "p" : targetTag);
      emitChange();
      syncFormat();
    },
    [emitChange, ensureFocused, syncFormat],
  );

  const setParagraph = React.useCallback(() => {
    const el = ensureFocused();
    if (!el) return;
    document.execCommand("formatBlock", false, "p");
    emitChange();
    syncFormat();
  }, [emitChange, ensureFocused, syncFormat]);

  const runCommand = React.useCallback(
    (command: "bold" | "italic" | "insertUnorderedList" | "insertOrderedList") => {
      const el = ensureFocused();
      if (!el) return;
      document.execCommand(command, false);
      emitChange();
      syncFormat();
    },
    [emitChange, ensureFocused, syncFormat],
  );

  // Support natural Notion-like markdown shortcuts on Space (`# `, `## `, `### `, `- `, `1. `)
  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (composingRef.current || event.nativeEvent.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "b") {
          event.preventDefault();
          runCommand("bold");
          return;
        }
        if (key === "i") {
          event.preventDefault();
          runCommand("italic");
          return;
        }
      }
      if (event.key !== " ") return;
      const el = editorRef.current;
      const selection = window.getSelection();
      if (!el || !selection || !selection.isCollapsed || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      const container = range.startContainer;
      if (container.nodeType !== Node.TEXT_NODE) return;
      const prefix = (container.textContent ?? "").slice(0, range.startOffset);
      if (prefix !== "#" && prefix !== "##" && prefix !== "###" && prefix !== "-" && prefix !== "*" && prefix !== "1.") {
        return;
      }
      // Only trigger at the beginning of a paragraph/div block
      let blockEl: HTMLElement | null = container.parentElement;
      while (blockEl && blockEl !== el && !/^(p|div|h[1-3])$/i.test(blockEl.tagName)) {
        blockEl = blockEl.parentElement;
      }
      if (!blockEl || blockEl === el || (blockEl.textContent ?? "").slice(0, prefix.length) !== prefix) return;

      event.preventDefault();
      const deleteRange = document.createRange();
      deleteRange.setStart(container, 0);
      deleteRange.setEnd(container, range.startOffset);
      selection.removeAllRanges();
      selection.addRange(deleteRange);
      document.execCommand("delete", false);

      if (prefix === "#") document.execCommand("formatBlock", false, "h1");
      else if (prefix === "##") document.execCommand("formatBlock", false, "h2");
      else if (prefix === "###") document.execCommand("formatBlock", false, "h3");
      else if (prefix === "-" || prefix === "*") document.execCommand("insertUnorderedList", false);
      else if (prefix === "1.") document.execCommand("insertOrderedList", false);
      emitChange();
      syncFormat();
    },
    [emitChange, runCommand, syncFormat],
  );

  const handlePaste = React.useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      event.preventDefault();
      const plain = event.clipboardData.getData("text/plain");
      if (!plain) return;
      document.execCommand("insertText", false, plain);
      emitChange();
      syncFormat();
    },
    [emitChange, syncFormat],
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
        placeholder: "Type content…",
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
        placeholder: "输入内容…",
      };

  const toolbar = (
    <div
      className="markdown-word-floating-toolbar"
      role="toolbar"
      aria-label={isEn ? "Document formatting" : "文档格式工具栏"}
      onPointerDown={(event) => event.stopPropagation()}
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
        onClick={() => toggleHeading(1)}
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
        onClick={() => toggleHeading(2)}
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
        onClick={() => toggleHeading(3)}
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
        onClick={setParagraph}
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
        onClick={() => runCommand("bold")}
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
        onClick={() => runCommand("italic")}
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
        onClick={() => runCommand("insertUnorderedList")}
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
        onClick={() => runCommand("insertOrderedList")}
      >
        <ListOrdered size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <section className="markdown-word-pane markdown-word-inline" aria-label={isEn ? "Document editor" : "文档编辑器"}>
      {renderToolbar(toolbar)}
      <div
        className="markdown-word-page-frame"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            editorRef.current?.focus({ preventScroll: true });
            if (editorRef.current) placeCaretAtEnd(editorRef.current);
          }
        }}
      >
        <div
          ref={editorRef}
          className="markdown-rendered markdown-word-editor"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={isEn ? "Text content" : "文本内容"}
          spellCheck
          data-placeholder={labels.placeholder}
          data-empty={empty ? "true" : "false"}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
            emitChange();
            syncFormat();
          }}
          onInput={() => {
            emitChange();
            syncFormat();
          }}
          onKeyDown={handleKeyDown}
          onKeyUp={syncFormat}
          onMouseUp={syncFormat}
          onPaste={handlePaste}
        />
      </div>
    </section>
  );
}
