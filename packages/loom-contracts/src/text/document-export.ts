/** Sanitizes a document or artifact title into a safe cross-platform download filename stem. */
export function sanitizeDocumentFileName(raw: string | undefined, fallback = "document"): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/\.[^./\\]+$/, "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.\s]+|[-.\s]+$/g, "")
    .slice(0, 80);
  return cleaned || fallback;
}

export function escapeDocumentHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(line: string): string {
  return escapeDocumentHtml(line)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function isTableSeparatorLine(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(line);
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

/** Converts Markdown into clean semantic HTML for printing/PDF export without pulling a runtime parser. */
export function markdownToPrintableHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let listTag: "ul" | "ol" | null = null;

  const closeList = () => {
    if (listTag) {
      blocks.push(`</${listTag}>`);
      listTag = null;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    if (rawLine.trimStart().startsWith("```")) {
      closeList();
      if (inCode) {
        blocks.push(`<pre><code>${escapeDocumentHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    const nextTrimmed = (lines[i + 1] ?? "").trim();
    if (trimmed.includes("|") && isTableSeparatorLine(nextTrimmed)) {
      closeList();
      const headers = parseTableRow(trimmed);
      const rows: string[][] = [];
      i += 1;
      while (i + 1 < lines.length) {
        const candidate = (lines[i + 1] ?? "").trim();
        if (!candidate?.includes("|")) break;
        rows.push(parseTableRow(candidate));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      const tbody =
        rows.length > 0
          ? `<tbody>${rows
              .map(
                (row) =>
                  `<tr>${row.map((cell) => `<td>${renderInlineMarkdown(cell)}</td>`).join("")}</tr>`,
              )
              .join("")}</tbody>`
          : "";
      blocks.push(`<table>${thead}${tbody}</table>`);
      continue;
    }
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1]!.length;
      blocks.push(`<h${level}>${renderInlineMarkdown(headingMatch[2]!)}</h${level}>`);
      continue;
    }
    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      closeList();
      blocks.push(`<blockquote>${renderInlineMarkdown(quoteMatch[1]!)}</blockquote>`);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      if (listTag !== "ul") {
        closeList();
        listTag = "ul";
        blocks.push("<ul>");
      }
      blocks.push(`<li>${renderInlineMarkdown(ulMatch[1]!)}</li>`);
      continue;
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listTag !== "ol") {
        closeList();
        listTag = "ol";
        blocks.push("<ol>");
      }
      blocks.push(`<li>${renderInlineMarkdown(olMatch[1]!)}</li>`);
      continue;
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
      closeList();
      blocks.push("<hr />");
      continue;
    }
    closeList();
    blocks.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }
  closeList();
  if (inCode && codeLines.length > 0) {
    blocks.push(`<pre><code>${escapeDocumentHtml(codeLines.join("\n"))}</code></pre>`);
  }
  return blocks.join("\n");
}

const PRINT_DOCUMENT_CSS = `
  @page { margin: 22mm 18mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif; color: #141518; font-size: 14px; line-height: 1.72; max-width: 740px; margin: 0 auto; }
  h1 { font-size: 26px; font-weight: 700; margin: 0 0 14px; line-height: 1.25; }
  h2 { font-size: 19px; font-weight: 650; margin: 20px 0 8px; }
  h3 { font-size: 16px; font-weight: 620; margin: 14px 0 6px; }
  h4 { font-size: 14.5px; font-weight: 600; margin: 12px 0 4px; }
  p { margin: 6px 0; }
  ul, ol { margin: 6px 0 10px; padding-left: 22px; }
  li { margin: 3px 0; }
  blockquote { margin: 10px 0; padding: 6px 14px; border-left: 3px solid #d1d5db; color: #4b5563; }
  pre { background: #f5f5f7; border-radius: 8px; padding: 12px 14px; overflow-x: auto; font-size: 12.5px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
  th, td { border: 1px solid #e5e7eb; padding: 6px 10px; text-align: left; }
  th { background: #f9fafb; font-weight: 600; }
  hr { border: 0; border-top: 1px solid #e5e7eb; margin: 16px 0; }
  img { max-width: 100%; border-radius: 8px; }
`;

/** Builds the single shared printable HTML shell used by both canvas card and detail PDF export. */
export function buildPrintableDocumentHtml(input: {
  readonly title: string;
  readonly bodyHtml: string;
}): string {
  const safeTitle = escapeDocumentHtml(sanitizeDocumentFileName(input.title, "document"));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>${PRINT_DOCUMENT_CSS}</style></head><body>${input.bodyHtml}</body></html>`;
}

interface BrowserAnchorLike {
  href: string;
  download: string;
  rel: string;
  click: () => void;
  remove: () => void;
}

interface BrowserIframeLike {
  style: {
    position: string;
    right: string;
    bottom: string;
    width: string;
    height: string;
    border: string;
  };
  contentDocument: { open: () => void; write: (html: string) => void; close: () => void } | null;
  contentWindow: { focus: () => void; print: () => void } | null;
  remove: () => void;
}

interface BrowserDocumentLike {
  createElement: (tag: string) => unknown;
  body: { appendChild: (node: unknown) => void };
}

function getBrowserDocument(): BrowserDocumentLike | null {
  const g = globalThis as { document?: BrowserDocumentLike };
  return g.document ?? null;
}

/** Triggers a client-side Blob download with delayed ObjectURL revocation. */
export function downloadBlobDocument(blob: Blob, fileName: string): void {
  const doc = getBrowserDocument();
  if (!doc || typeof URL === "undefined") return;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = doc.createElement("a") as BrowserAnchorLike;
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noopener";
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

/** Triggers a UTF-8 text or Markdown file download. */
export function downloadTextDocument(
  content: string,
  fileName: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  downloadBlobDocument(new Blob([content], { type: mimeType }), fileName);
}

/** Prints a pre-built HTML document cleanly via a hidden iframe and cleans up afterwards. */
export function printHtmlDocument(printDocHtml: string): void {
  const doc = getBrowserDocument();
  if (!doc) return;
  const iframe = doc.createElement("iframe") as BrowserIframeLike;
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  doc.body.appendChild(iframe);

  const frameDoc = iframe.contentDocument;
  if (!frameDoc) {
    iframe.remove();
    return;
  }
  frameDoc.open();
  frameDoc.write(printDocHtml);
  frameDoc.close();
  const win = iframe.contentWindow;
  globalThis.setTimeout(() => {
    try {
      win?.focus();
      win?.print();
    } finally {
      globalThis.setTimeout(() => iframe.remove(), 1200);
    }
  }, 120);
}

/** Convenience entry point to print raw Markdown to PDF using the shared printable shell. */
export function printMarkdownDocument(markdown: string, title: string): void {
  const html = buildPrintableDocumentHtml({
    title,
    bodyHtml: markdownToPrintableHtml(markdown),
  });
  printHtmlDocument(html);
}
