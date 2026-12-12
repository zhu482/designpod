import type { JSONContent } from "@tiptap/core";
import {
  buildLoomDocUrl,
  encodeLinkedDocPageId,
  normalizeDocRelPath,
  parseLoomDocUrl,
} from "./linked-doc-url";
import {
  DESIGNPOD_TAG_COLORS,
  normalizeIncomingColor,
  resolveTagColorDef,
} from "./palette";
import type {
  LoomCalloutVariant,
  LoomDatabaseAttrs,
  LoomDatabaseColumn,
  LoomDatabaseColumnType,
  LoomDatabaseMetaV1,
  LoomDatabaseRow,
  LoomDatabaseSelectOption,
  MarkdownToTiptapOptions,
  ParsedDocumentState,
  TiptapToMarkdownOptions,
} from "./types";

const DESIGNPOD_BOOKMARK_MARKER = "loom-bookmark";
const DESIGNPOD_ATTACHMENT_MARKER = "loom-attachment";
const DESIGNPOD_DB_META_PREFIX = "<!-- loom-db:";
const DESIGNPOD_DB_META_SUFFIX = "-->";
const DESIGNPOD_IMG_META_PREFIX = "<!-- loom-img:";

function fallbackTitleFromFileName(fileName: string | undefined): string {
  if (!fileName) return "";
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  return base.replace(/\.[^.]+$/, "");
}

function makeUid(prefix: string, idx: number): string {
  return `${prefix}_${idx}`;
}

export function createDefaultDatabaseAttrs(
  mode: "table" | "kanban" = "table",
  isZh = true,
): LoomDatabaseAttrs {
  const statusColId = "col_status";
  const optTodo: LoomDatabaseSelectOption = { id: "opt_todo", value: isZh ? "待办" : "Todo", color: DESIGNPOD_TAG_COLORS[0]!.id };
  const optDoing: LoomDatabaseSelectOption = { id: "opt_doing", value: isZh ? "进行中" : "In Progress", color: DESIGNPOD_TAG_COLORS[5]!.id };
  const optDone: LoomDatabaseSelectOption = { id: "opt_done", value: isZh ? "已完成" : "Done", color: DESIGNPOD_TAG_COLORS[3]!.id };

  const columns: LoomDatabaseColumn[] = [
    { id: "col_title", name: isZh ? "名称" : "Name", type: "text" },
    {
      id: statusColId,
      name: isZh ? "状态" : "Status",
      type: "select",
      options: [optTodo, optDoing, optDone],
    },
    { id: "col_notes", name: isZh ? "备注" : "Notes", type: "text" },
  ];

  const rows: LoomDatabaseRow[] = [
    {
      id: "row_1",
      cells: {
        col_title: isZh ? "梳理核心目标" : "Define core goals",
        [statusColId]: optTodo.value,
        col_notes: isZh ? "待确认范围" : "Scope TBD",
      },
    },
    {
      id: "row_2",
      cells: {
        col_title: isZh ? "视觉与交互方案" : "Design & UX draft",
        [statusColId]: optDoing.value,
        col_notes: isZh ? "本周推进中" : "Active",
      },
    },
    {
      id: "row_3",
      cells: {
        col_title: isZh ? "基础设施就绪" : "Foundation ready",
        [statusColId]: optDone.value,
        col_notes: "",
      },
    },
  ];

  return {
    title: mode === "kanban" ? (isZh ? "任务看板" : "Task Board") : (isZh ? "数据表" : "Table"),
    viewMode: mode,
    columns,
    rows,
    groupByColId: statusColId,
  };
}

// ---------------------------------------------------------------------------
// Inline Parser (lossless GFM + HTML spans/underline/color/bg + loom-doc://)
// ---------------------------------------------------------------------------

type MarkSpec = NonNullable<JSONContent["marks"]>[number];

function cloneMarks(marks: MarkSpec[]): MarkSpec[] {
  return marks.map((m) => (m.attrs ? { type: m.type, attrs: { ...m.attrs } } : { type: m.type }));
}

function mergeTextStyleMark(
  marks: MarkSpec[],
  patch: { color?: string; backgroundColor?: string },
): MarkSpec[] {
  const next = cloneMarks(marks);
  const existingIdx = next.findIndex((m) => m.type === "textStyle");
  const prevAttrs = (existingIdx >= 0 ? next[existingIdx]!.attrs : undefined) ?? {};
  const merged: Record<string, string> = {};
  const color = patch.color || (typeof prevAttrs.color === "string" ? prevAttrs.color : "");
  const backgroundColor =
    patch.backgroundColor || (typeof prevAttrs.backgroundColor === "string" ? prevAttrs.backgroundColor : "");
  if (color) merged.color = color;
  if (backgroundColor) merged.backgroundColor = backgroundColor;
  if (Object.keys(merged).length === 0) return next;
  if (existingIdx >= 0) {
    next[existingIdx] = { type: "textStyle", attrs: merged };
  } else {
    next.push({ type: "textStyle", attrs: merged });
  }
  return next;
}

function pushTextNode(out: JSONContent[], text: string, marks: MarkSpec[]): void {
  if (!text) return;
  const normalizedMarks = cloneMarks(marks);
  const prev = out.at(-1);
  if (
    prev &&
    prev.type === "text" &&
    JSON.stringify(prev.marks ?? []) === JSON.stringify(normalizedMarks)
  ) {
    prev.text = `${prev.text ?? ""}${text}`;
    return;
  }
  out.push({
    type: "text",
    text,
    ...(normalizedMarks.length > 0 ? { marks: normalizedMarks } : {}),
  });
}

function parseStyleDeclarations(styleAttr: string): { color?: string; backgroundColor?: string } {
  const out: { color?: string; backgroundColor?: string } = {};
  for (const decl of styleAttr.split(";")) {
    const colon = decl.indexOf(":");
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!val) continue;
    if (prop === "color") {
      const normalized = normalizeIncomingColor(val, "color");
      if (normalized) out.color = normalized;
    } else if (prop === "background-color" || prop === "background") {
      const normalized = normalizeIncomingColor(val, "background");
      if (normalized) out.backgroundColor = normalized;
    }
  }
  return out;
}

function findClosingTagIndex(input: string, startAfterOpen: number, tagName: string): number {
  const openRe = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "gi");
  const closeRe = new RegExp(`</${tagName}\\s*>`, "gi");
  let depth = 1;
  let cursor = startAfterOpen;
  while (cursor < input.length) {
    openRe.lastIndex = cursor;
    closeRe.lastIndex = cursor;
    const nextOpen = openRe.exec(input);
    const nextClose = closeRe.exec(input);
    if (!nextClose) return -1;
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      cursor = nextOpen.index + nextOpen[0].length;
    } else {
      depth -= 1;
      if (depth === 0) return nextClose.index;
      cursor = nextClose.index + nextClose[0].length;
    }
  }
  return -1;
}

function findMatchingBracket(input: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = openIdx; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingDelim(input: string, startIdx: number, delim: string): number {
  for (let i = startIdx; i <= input.length - delim.length; i += 1) {
    if (input[i] === "\\") {
      i += 1;
      continue;
    }
    if (input.startsWith(delim, i)) {
      if (delim === "*" && (input[i + 1] === "*" || (i > startIdx && input[i - 1] === "*"))) {
        continue;
      }
      if (delim === "_" && (input[i + 1] === "_" || (i > startIdx && input[i - 1] === "_"))) {
        continue;
      }
      return i;
    }
  }
  return -1;
}

function unescapeMarkdownText(text: string): string {
  return text.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1");
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function parseInlineMarkdown(
  raw: string,
  inheritedMarks: MarkSpec[] = [],
): JSONContent[] {
  const out: JSONContent[] = [];
  let i = 0;

  const parseSegment = (segment: string, marks: MarkSpec[]) => {
    const children = parseInlineMarkdown(segment, marks);
    for (const child of children) {
      if (child.type === "text" && child.text) {
        pushTextNode(out, child.text, child.marks ?? []);
      } else {
        out.push(child);
      }
    }
  };

  while (i < raw.length) {
    const ch = raw[i]!;

    // Escaped char
    if (ch === "\\" && i + 1 < raw.length) {
      pushTextNode(out, raw[i + 1]!, inheritedMarks);
      i += 2;
      continue;
    }

    // Inline code (`...`)
    if (ch === "`") {
      let tickCount = 1;
      while (raw[i + tickCount] === "`") tickCount += 1;
      const delim = "`".repeat(tickCount);
      const closeIdx = raw.indexOf(delim, i + tickCount);
      if (closeIdx > i + tickCount) {
        const inner = raw.slice(i + tickCount, closeIdx);
        const trimmed = inner.startsWith(" ") && inner.endsWith(" ") && inner.trim() ? inner.slice(1, -1) : inner;
        pushTextNode(out, trimmed, [...inheritedMarks, { type: "code" }]);
        i = closeIdx + tickCount;
        continue;
      }
    }

    // Inline HTML tags (<br>, <u>, <span style="...">, <font color="...">, <mark>, <strong>, <b>, <em>, <i>, <s>, <del>, <code>)
    if (ch === "<") {
      if (/^<br\s*\/?>/i.test(raw.slice(i))) {
        const m = /^<br\s*\/?>/i.exec(raw.slice(i))!;
        out.push({ type: "hardBreak" });
        i += m[0].length;
        continue;
      }

      const openTagMatch = /^<(u|span|mark|font|strong|b|em|i|s|del|code)(?:\s+([^>]*))?>/i.exec(raw.slice(i));
      if (openTagMatch) {
        const tag = openTagMatch[1]!.toLowerCase();
        const attrText = openTagMatch[2] ?? "";
        const afterOpen = i + openTagMatch[0].length;
        const closeStart = findClosingTagIndex(raw, afterOpen, tag);
        if (closeStart >= 0) {
          const closeEndMatch = new RegExp(`^</${tag}\\s*>`, "i").exec(raw.slice(closeStart));
          const afterClose = closeStart + (closeEndMatch?.[0].length ?? tag.length + 3);
          const inner = raw.slice(afterOpen, closeStart);
          let nextMarks = cloneMarks(inheritedMarks);

          if (tag === "u") {
            nextMarks.push({ type: "underline" });
          } else if (tag === "strong" || tag === "b") {
            nextMarks.push({ type: "bold" });
          } else if (tag === "em" || tag === "i") {
            nextMarks.push({ type: "italic" });
          } else if (tag === "s" || tag === "del") {
            nextMarks.push({ type: "strike" });
          } else if (tag === "code") {
            pushTextNode(out, decodeHtmlEntities(inner), [...nextMarks, { type: "code" }]);
            i = afterClose;
            continue;
          } else if (tag === "mark") {
            const styleMatch = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrText);
            const parsed = styleMatch ? parseStyleDeclarations(styleMatch[1] ?? styleMatch[2] ?? "") : {};
            nextMarks = mergeTextStyleMark(nextMarks, {
              ...(parsed.color ? { color: parsed.color } : {}),
              backgroundColor: parsed.backgroundColor ?? "#fef3c7",
            });
          } else if (tag === "span") {
            const styleMatch = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrText);
            if (styleMatch) {
              const parsed = parseStyleDeclarations(styleMatch[1] ?? styleMatch[2] ?? "");
              nextMarks = mergeTextStyleMark(nextMarks, parsed);
            }
          } else if (tag === "font") {
            const colorMatch = /color\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrText);
            const normalized = normalizeIncomingColor(colorMatch?.[1] ?? colorMatch?.[2], "color");
            if (normalized) nextMarks = mergeTextStyleMark(nextMarks, { color: normalized });
          }

          parseSegment(inner, nextMarks);
          i = afterClose;
          continue;
        }
      }
    }

    // Link [label](url) or loom-doc link
    if (ch === "[") {
      const closeBracket = findMatchingBracket(raw, i, "[", "]");
      if (closeBracket > i && raw[closeBracket + 1] === "(") {
        const openParen = closeBracket + 1;
        const afterParen = raw.slice(openParen + 1);
        const urlMatch = /^(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"([^"]*)"|'([^']*)'))?\)/.exec(afterParen);
        if (urlMatch) {
          const label = raw.slice(i + 1, closeBracket);
          const href = (urlMatch[1] ?? urlMatch[2] ?? "").trim();
          const parsedDoc = parseLoomDocUrl(href);
          if (parsedDoc) {
            out.push({
              type: "loomLinkedDoc",
              attrs: {
                filePath: parsedDoc.filePath ?? "",
                title: unescapeMarkdownText(label) || parsedDoc.filePath?.split("/").pop()?.replace(/\.md$/i, "") || "Document",
                pageId: parsedDoc.pageId,
              },
            });
          } else if (/^(?:https?:\/\/|mailto:|#|\/|\.\/|\.\.\/)/i.test(href)) {
            parseSegment(label, [
              ...inheritedMarks,
              { type: "link", attrs: { href, target: "_blank", rel: "noopener noreferrer" } },
            ]);
          } else {
            parseSegment(label, inheritedMarks);
          }
          i = openParen + 1 + urlMatch[0].length;
          continue;
        }
      }
    }

    // Strikethrough ~~...~~
    if (raw.startsWith("~~", i)) {
      const closeIdx = findMatchingDelim(raw, i + 2, "~~");
      if (closeIdx > i + 2) {
        parseSegment(raw.slice(i + 2, closeIdx), [...inheritedMarks, { type: "strike" }]);
        i = closeIdx + 2;
        continue;
      }
    }

    // Bold **...** or __...__
    if (raw.startsWith("**", i) || raw.startsWith("__", i)) {
      const delim = raw.slice(i, i + 2);
      const closeIdx = findMatchingDelim(raw, i + 2, delim);
      if (closeIdx > i + 2) {
        parseSegment(raw.slice(i + 2, closeIdx), [...inheritedMarks, { type: "bold" }]);
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic *...* or _..._
    if ((ch === "*" && raw[i + 1] !== "*") || (ch === "_" && raw[i + 1] !== "_")) {
      const closeIdx = findMatchingDelim(raw, i + 1, ch);
      if (closeIdx > i + 1) {
        const inner = raw.slice(i + 1, closeIdx);
        if (inner.trim()) {
          parseSegment(inner, [...inheritedMarks, { type: "italic" }]);
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // Plain character accumulation
    let nextSpecial = i + 1;
    while (
      nextSpecial < raw.length &&
      !"\\`*[~_<".includes(raw[nextSpecial]!)
    ) {
      nextSpecial += 1;
    }
    pushTextNode(out, raw.slice(i, nextSpecial), inheritedMarks);
    i = nextSpecial;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Block Parser
// ---------------------------------------------------------------------------

function parseImageMetaComment(line: string): { caption?: string; width?: string } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(DESIGNPOD_IMG_META_PREFIX) || !trimmed.endsWith(DESIGNPOD_DB_META_SUFFIX)) return null;
  const payload = trimmed
    .slice(DESIGNPOD_IMG_META_PREFIX.length, trimmed.length - DESIGNPOD_DB_META_SUFFIX.length)
    .trim();
  try {
    const parsed = JSON.parse(payload) as { caption?: string; width?: string };
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseDbMetaComment(line: string): LoomDatabaseMetaV1 | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(DESIGNPOD_DB_META_PREFIX) || !trimmed.endsWith(DESIGNPOD_DB_META_SUFFIX)) return null;
  const payload = trimmed
    .slice(DESIGNPOD_DB_META_PREFIX.length, trimmed.length - DESIGNPOD_DB_META_SUFFIX.length)
    .trim()
    .replace(/--\\>/g, "-->");
  try {
    const parsed = JSON.parse(payload) as LoomDatabaseMetaV1;
    if (parsed && parsed.v === 1 && Array.isArray(parsed.columns)) return parsed;
  } catch {
    return null;
  }
  return null;
}

function splitMarkdownTableRow(rowLine: string): string[] {
  const trimmed = rowLine.trim();
  const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (ch === "\\" && inner[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/.test(trimmed);
}

function mapLegacyColumnType(rawType: string): LoomDatabaseColumnType {
  const lower = rawType.trim().toLowerCase();
  if (lower === "select" || lower === "multi-select") return "select";
  if (lower === "number" || lower === "progress") return "number";
  if (lower === "checkbox") return "checkbox";
  return "text";
}

function buildDatabaseNodeAttrs(
  headers: string[],
  bodyRows: string[][],
  meta: LoomDatabaseMetaV1 | null,
  isZh: boolean,
): LoomDatabaseAttrs {
  const colCount = Math.max(headers.length, meta?.columns?.length ?? 0, 1);
  const columns: LoomDatabaseColumn[] = [];

  for (let c = 0; c < colCount; c += 1) {
    const colMeta = meta?.columns?.[c];
    const colId = `col_${c + 1}`;
    const name = (colMeta?.name ?? headers[c] ?? (isZh ? `列 ${c + 1}` : `Column ${c + 1}`)).trim();
    const type = colMeta ? mapLegacyColumnType(colMeta.type) : "text";
    let options: LoomDatabaseSelectOption[] | undefined;

    if (type === "select") {
      const metaOpts = Array.isArray(colMeta?.data?.options) ? colMeta.data.options : [];
      options = metaOpts
        .map((opt, idx) => {
          if (!opt || typeof opt !== "object") return null;
          const rec = opt as Record<string, unknown>;
          const val = typeof rec.value === "string" ? rec.value : "";
          if (!val) return null;
          const colorDef = resolveTagColorDef(typeof rec.color === "string" ? rec.color : undefined, idx);
          return {
            id: typeof rec.id === "string" ? rec.id : makeUid("opt", idx + 1),
            value: val,
            color: colorDef.id,
          };
        })
        .filter((x): x is LoomDatabaseSelectOption => x !== null);

      // Ensure any cell values in bodyRows exist in options
      const seen = new Set(options.map((o) => o.value));
      for (const row of bodyRows) {
        const cellVal = (row[c] ?? "").trim();
        if (cellVal && !seen.has(cellVal)) {
          seen.add(cellVal);
          const colorDef = resolveTagColorDef(undefined, options.length);
          options.push({
            id: makeUid("opt", options.length + 1),
            value: cellVal,
            color: colorDef.id,
          });
        }
      }
    }

    columns.push({
      id: colId,
      name,
      type,
      ...(typeof colMeta?.width === "number" ? { width: colMeta.width } : {}),
      ...(colMeta?.hide ? { hide: true } : {}),
      ...(options ? { options } : {}),
    });
  }

  const rows: LoomDatabaseRow[] = bodyRows.map((cells, rIdx) => {
    const rowCells: Record<string, string | boolean> = {};
    columns.forEach((col, cIdx) => {
      const raw = (cells[cIdx] ?? "").trim();
      if (col.type === "checkbox") {
        rowCells[col.id] = raw === "true" || raw === "x" || raw === "☑" || raw === "[x]" || raw === "是";
      } else {
        rowCells[col.id] = raw;
      }
    });
    return {
      id: `row_${rIdx + 1}`,
      cells: rowCells,
    };
  });

  const primaryView = meta?.views?.[0];
  const viewMode = primaryView?.mode === "kanban" ? "kanban" : "table";
  const groupColIdx = typeof primaryView?.groupBy?.colIdx === "number" ? primaryView.groupBy.colIdx : undefined;
  const selectCol =
    (groupColIdx !== undefined ? columns[groupColIdx] : undefined) ??
    columns.find((c) => c.type === "select");

  return {
    title: meta?.title?.trim() || (viewMode === "kanban" ? (isZh ? "看板" : "Board") : (isZh ? "表格" : "Table")),
    viewMode,
    columns,
    rows,
    ...(selectCol ? { groupByColId: selectCol.id } : {}),
  };
}

interface ParsedListResult {
  node: JSONContent;
  nextIndex: number;
}

function measureIndent(line: string): number {
  let spaces = 0;
  for (const ch of line) {
    if (ch === " ") spaces += 1;
    else if (ch === "\t") spaces += 2;
    else break;
  }
  return spaces;
}

function classifyListLine(line: string): { kind: "task" | "bullet" | "ordered"; indent: number; checked?: boolean; body: string } | null {
  const indent = measureIndent(line);
  const taskMatch = /^\s*[-*+]\s+\[( |x|X)\]\s*(.*)$/.exec(line);
  if (taskMatch) {
    return {
      kind: "task",
      indent,
      checked: taskMatch[1]!.toLowerCase() === "x",
      body: taskMatch[2] ?? "",
    };
  }
  const bulletMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
  if (bulletMatch) {
    return {
      kind: "bullet",
      indent,
      body: bulletMatch[1] ?? "",
    };
  }
  const orderedMatch = /^\s*\d+[.)]\s+(.*)$/.exec(line);
  if (orderedMatch) {
    return {
      kind: "ordered",
      indent,
      body: orderedMatch[1] ?? "",
    };
  }
  return null;
}

function parseListBlock(lines: string[], startIdx: number, baseIndent: number, kind: "task" | "bullet" | "ordered"): ParsedListResult {
  const items: JSONContent[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      // Allow blank line between list items if next non-blank line continues same list
      let lookAhead = i + 1;
      while (lookAhead < lines.length && !lines[lookAhead]!.trim()) lookAhead += 1;
      const nextInfo = lookAhead < lines.length ? classifyListLine(lines[lookAhead]!) : null;
      if (nextInfo && nextInfo.indent === baseIndent && nextInfo.kind === kind) {
        i = lookAhead;
        continue;
      }
      break;
    }

    const info = classifyListLine(line);
    if (!info || info.indent < baseIndent || (info.indent === baseIndent && info.kind !== kind)) {
      break;
    }

    if (info.indent > baseIndent) {
      const prevItem = items.at(-1);
      const nested = parseListBlock(lines, i, info.indent, info.kind);
      if (prevItem && Array.isArray(prevItem.content)) {
        prevItem.content.push(nested.node);
      } else {
        items.push(
          kind === "task"
            ? { type: "taskItem", attrs: { checked: false }, content: [nested.node] }
            : { type: "listItem", content: [nested.node] },
        );
      }
      i = nested.nextIndex;
      continue;
    }

    const inlineContent = parseInlineMarkdown(info.body.trimEnd());
    const paragraphNode: JSONContent = {
      type: "paragraph",
      ...(inlineContent.length > 0 ? { content: inlineContent } : {}),
    };

    items.push(
      kind === "task"
        ? { type: "taskItem", attrs: { checked: Boolean(info.checked) }, content: [paragraphNode] }
        : { type: "listItem", content: [paragraphNode] },
    );
    i += 1;
  }

  return {
    node: {
      type: kind === "task" ? "taskList" : kind === "ordered" ? "orderedList" : "bulletList",
      content: items,
    },
    nextIndex: i,
  };
}

function mapCalloutTagToVariant(tag: string): LoomCalloutVariant {
  const upper = tag.toUpperCase();
  if (upper === "TIP") return "tip";
  if (upper === "WARNING" || upper === "CAUTION") return "warning";
  if (upper === "IMPORTANT") return "important";
  return "note";
}

function mapVariantToCalloutTag(variant: string | undefined): string {
  if (variant === "tip") return "TIP";
  if (variant === "warning") return "WARNING";
  if (variant === "important") return "IMPORTANT";
  return "NOTE";
}

function getStandaloneLinkLine(line: string): { label: string; url: string; title: string } | null {
  const trimmed = line.trim();
  const match = /^\[([^\]]*)\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"([^"]*)"|'([^']*)'))?\)$/.exec(trimmed);
  if (!match) return null;
  return {
    label: (match[1] ?? "").trim(),
    url: (match[2] ?? match[3] ?? "").trim(),
    title: (match[4] ?? match[5] ?? "").trim(),
  };
}

export function markdownToTiptapJson(
  markdown: string,
  options: MarkdownToTiptapOptions = {},
): ParsedDocumentState {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const isZh = !options.locale || options.locale.toLowerCase().startsWith("zh");

  let title = "";
  let startLine = 0;

  // Optionally lift first top-level `# Heading` as document page title
  if (options.extractTitle) {
    let firstNonEmpty = 0;
    while (firstNonEmpty < lines.length && !lines[firstNonEmpty]!.trim()) {
      firstNonEmpty += 1;
    }
    if (firstNonEmpty < lines.length) {
      const h1Match = /^#\s+(.+)$/.exec(lines[firstNonEmpty]!);
      if (h1Match) {
        title = unescapeMarkdownText(h1Match[1]!.trim());
        startLine = firstNonEmpty + 1;
      } else {
        title = fallbackTitleFromFileName(options.fallbackTitle);
      }
    } else {
      title = fallbackTitleFromFileName(options.fallbackTitle);
    }
  }

  const blocks: JSONContent[] = [];
  let i = startLine;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Standalone comment lines (e.g. stray loom-db or loom-img metadata)
    if (trimmed.startsWith("<!--") && trimmed.endsWith("-->")) {
      i += 1;
      continue;
    }

    // Fenced code block (```lang or ~~~lang)
    const fenceMatch = /^(```+|~~~+)\s*([a-zA-Z0-9_+#.-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const fenceDelim = fenceMatch[1]!;
      const fenceChar = fenceDelim[0]!;
      const lang = (fenceMatch[2] ?? "").trim().toLowerCase() || null;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closeCandidate = lines[i]!.trim();
        if (
          closeCandidate.startsWith(fenceChar.repeat(fenceDelim.length)) &&
          new RegExp(`^${fenceChar}{${fenceDelim.length},}\\s*$`).test(closeCandidate)
        ) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]!);
        i += 1;
      }
      const codeText = codeLines.join("\n");
      blocks.push({
        type: "codeBlock",
        attrs: { language: lang ?? "" },
        ...(codeText ? { content: [{ type: "text", text: codeText }] } : {}),
      });
      continue;
    }

    // Standalone image block: ![alt](url "caption") + optional <!-- loom-img: {...} -->
    const imgMatch = /^!\[([^\]]*)\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"([^"]*)"|'([^']*)'))?\)$/.exec(trimmed);
    if (imgMatch) {
      const alt = unescapeMarkdownText(imgMatch[1] ?? "");
      const src = (imgMatch[2] ?? imgMatch[3] ?? "").trim();
      let caption = unescapeMarkdownText(imgMatch[4] ?? imgMatch[5] ?? "");
      let width = "normal";
      if (i + 1 < lines.length) {
        const meta = parseImageMetaComment(lines[i + 1]!);
        if (meta) {
          if (typeof meta.caption === "string" && !caption) caption = meta.caption;
          if (meta.width === "wide" || meta.width === "compact" || meta.width === "normal") {
            width = meta.width;
          }
          i += 1;
        }
      }
      blocks.push({
        type: "loomImage",
        attrs: { src, alt, caption, width },
      });
      i += 1;
      continue;
    }

    // Standalone Loom LinkedDoc card / Bookmark / Attachment
    const singleLink = getStandaloneLinkLine(line);
    if (singleLink) {
      const parsedDoc = parseLoomDocUrl(singleLink.url);
      if (parsedDoc?.isEmbed) {
        blocks.push({
          type: "loomLinkedDocCard",
          attrs: {
            filePath: parsedDoc.filePath ?? "",
            title: unescapeMarkdownText(singleLink.label) || parsedDoc.filePath?.split("/").pop()?.replace(/\.md$/i, "") || "Document",
            pageId: parsedDoc.pageId,
          },
        });
        i += 1;
        continue;
      }
      if (singleLink.title === DESIGNPOD_BOOKMARK_MARKER) {
        blocks.push({
          type: "loomBookmark",
          attrs: {
            url: singleLink.url,
            title: unescapeMarkdownText(singleLink.label) || singleLink.url,
          },
        });
        i += 1;
        continue;
      }
      if (singleLink.title === DESIGNPOD_ATTACHMENT_MARKER) {
        blocks.push({
          type: "loomAttachment",
          attrs: {
            src: singleLink.url,
            name: unescapeMarkdownText(singleLink.label) || singleLink.url.split("/").pop() || "file",
          },
        });
        i += 1;
        continue;
      }
    }

    // GFM Pipe Table (+ optional trailing <!-- loom-db: {...} -->)
    if (line.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!)) {
      const headers = splitMarkdownTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i]!;
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        if (rowLine.trim().startsWith("<!--")) break;
        bodyRows.push(splitMarkdownTableRow(rowLine));
        i += 1;
      }
      let dbMeta: LoomDatabaseMetaV1 | null = null;
      let lookIdx = i;
      while (lookIdx < lines.length && !lines[lookIdx]!.trim()) lookIdx += 1;
      if (lookIdx < lines.length) {
        const candidateMeta = parseDbMetaComment(lines[lookIdx]!);
        if (candidateMeta) {
          dbMeta = candidateMeta;
          i = lookIdx + 1;
        }
      }
      blocks.push({
        type: "loomDatabase",
        attrs: buildDatabaseNodeAttrs(headers, bodyRows, dbMeta, isZh) as unknown as Record<string, unknown>,
      });
      continue;
    }

    // HTML aligned block (<p align="center|right">...</p>, <h1..6 align="center|right">...</h1..6>, or style="text-align: ...")
    const alignedMatch = /^<(p|div|h([1-6]))\s+(?:align\s*=\s*(?:"(center|right|left)"|'(center|right|left)')|style\s*=\s*(?:"[^"]*text-align:\s*(center|right|left)[^"]*"|'[^']*text-align:\s*(center|right|left)[^']*'))\s*>([\s\S]*)<\/\1\s*>$/i.exec(
      trimmed,
    );
    if (alignedMatch) {
      const headingLevelRaw = alignedMatch[2];
      const textAlign = (
        alignedMatch[3] ??
        alignedMatch[4] ??
        alignedMatch[5] ??
        alignedMatch[6] ??
        "left"
      ).toLowerCase();
      const innerRaw = alignedMatch[7] ?? "";
      const inlineContent = parseInlineMarkdown(innerRaw);
      if (headingLevelRaw) {
        const level = Math.min(4, Math.max(1, Number(headingLevelRaw))) as 1 | 2 | 3 | 4;
        blocks.push({
          type: "heading",
          attrs: { level, ...(textAlign === "center" || textAlign === "right" ? { textAlign } : {}) },
          ...(inlineContent.length > 0 ? { content: inlineContent } : {}),
        });
      } else {
        blocks.push({
          type: "paragraph",
          ...(textAlign === "center" || textAlign === "right" ? { attrs: { textAlign } } : {}),
          ...(inlineContent.length > 0 ? { content: inlineContent } : {}),
        });
      }
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    // Heading (# .. ####; H5-H6 mapped to H4)
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1]!.length) as 1 | 2 | 3 | 4;
      const inlineContent = parseInlineMarkdown(headingMatch[2]!.trim());
      blocks.push({
        type: "heading",
        attrs: { level },
        ...(inlineContent.length > 0 ? { content: inlineContent } : {}),
      });
      i += 1;
      continue;
    }

    // Blockquote / Callout (`> [!NOTE]` etc.)
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!.trim())) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const calloutHeader = /^\[!(NOTE|TIP|WARNING|CAUTION|IMPORTANT)\]\s*(.*)$/i.exec(quoteLines[0] ?? "");
      if (calloutHeader) {
        const variant = mapCalloutTagToVariant(calloutHeader[1]!);
        const bodyLines = [
          ...(calloutHeader[2]?.trim() ? [calloutHeader[2].trim()] : []),
          ...quoteLines.slice(1),
        ];
        const inner = markdownToTiptapJson(bodyLines.join("\n"), { extractTitle: false, locale: options.locale });
        blocks.push({
          type: "loomCallout",
          attrs: { variant },
          content: inner.doc.content && inner.doc.content.length > 0 ? inner.doc.content : [{ type: "paragraph" }],
        });
      } else {
        const inner = markdownToTiptapJson(quoteLines.join("\n"), { extractTitle: false, locale: options.locale });
        blocks.push({
          type: "blockquote",
          content: inner.doc.content && inner.doc.content.length > 0 ? inner.doc.content : [{ type: "paragraph" }],
        });
      }
      continue;
    }

    // List (task / bullet / ordered)
    const listInfo = classifyListLine(line);
    if (listInfo) {
      const parsedList = parseListBlock(lines, i, listInfo.indent, listInfo.kind);
      blocks.push(parsedList.node);
      i = parsedList.nextIndex;
      continue;
    }

    // Paragraph (join consecutive plain text lines unless a block marker starts)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!;
      const curTrimmed = cur.trim();
      if (!curTrimmed) break;
      if (paraLines.length > 0) {
        if (
          curTrimmed.startsWith("<!--") ||
          /^(?:```|~~~|#{1,6}\s|>\s?|(?:---+|\*\*\*+|___+)$|!\[[^\]]*\]\()/.test(curTrimmed) ||
          classifyListLine(cur) !== null ||
          getStandaloneLinkLine(cur) !== null ||
          (cur.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!))
        ) {
          break;
        }
      }
      paraLines.push(cur);
      i += 1;
    }
    const paraContent: JSONContent[] = [];
    paraLines.forEach((pLine, idx) => {
      if (idx > 0) paraContent.push({ type: "hardBreak" });
      paraContent.push(...parseInlineMarkdown(pLine));
    });
    blocks.push({
      type: "paragraph",
      ...(paraContent.length > 0 ? { content: paraContent } : {}),
    });
  }

  return {
    title,
    doc: {
      type: "doc",
      content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
    },
  };
}

// ---------------------------------------------------------------------------
// Serializer (TipTap JSON -> Clean GFM + Lossless Loom Metadata)
// ---------------------------------------------------------------------------

function serializeInlineNodes(nodes: JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) return "";
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "  \n";
      if (node.type === "loomLinkedDoc") {
        const attrs = node.attrs ?? {};
        const filePath = typeof attrs.filePath === "string" ? attrs.filePath : "";
        const pageId =
          typeof attrs.pageId === "string" && attrs.pageId
            ? attrs.pageId
            : encodeLinkedDocPageId(filePath || "doc");
        const title = typeof attrs.title === "string" && attrs.title ? attrs.title : "Document";
        const url = filePath ? buildLoomDocUrl(filePath, { pageId }) : `loom-doc://doc/${pageId}`;
        return `[${title.replace(/\]/g, "\\]")}](${url})`;
      }
      if (node.type !== "text") return "";

      let out = node.text ?? "";
      const marks = node.marks ?? [];
      const hasCode = marks.some((m) => m.type === "code");
      if (hasCode) {
        const tickLen = out.includes("`") ? 2 : 1;
        const fence = "`".repeat(tickLen);
        out = `${fence}${out}${fence}`;
      }
      if (marks.some((m) => m.type === "bold")) out = `**${out}**`;
      if (marks.some((m) => m.type === "italic")) out = `*${out}*`;
      if (marks.some((m) => m.type === "strike")) out = `~~${out}~~`;
      if (marks.some((m) => m.type === "underline")) out = `<u>${out}</u>`;

      const textStyle = marks.find((m) => m.type === "textStyle");
      if (textStyle?.attrs) {
        const styleParts: string[] = [];
        const color = typeof textStyle.attrs.color === "string" ? textStyle.attrs.color.trim() : "";
        const bg =
          typeof textStyle.attrs.backgroundColor === "string"
            ? textStyle.attrs.backgroundColor.trim()
            : "";
        if (color) styleParts.push(`color: ${color}`);
        if (bg) styleParts.push(`background-color: ${bg}`);
        if (styleParts.length > 0) {
          out = `<span style="${styleParts.join("; ")}">${out}</span>`;
        }
      }

      const link = marks.find((m) => m.type === "link");
      if (link?.attrs && typeof link.attrs.href === "string" && link.attrs.href) {
        const href = link.attrs.href;
        const formattedHref = /\s/.test(href) ? `<${href}>` : href;
        out = `[${out}](${formattedHref})`;
      }

      return out;
    })
    .join("");
}

function escapeTableCell(raw: string): string {
  return raw.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function serializeDatabaseBlock(rawAttrs: Record<string, unknown> | undefined): string {
  const attrs = (rawAttrs ?? {}) as Partial<LoomDatabaseAttrs>;
  const columns = Array.isArray(attrs.columns) ? attrs.columns : [];
  const rows = Array.isArray(attrs.rows) ? attrs.rows : [];
  if (columns.length === 0) return "";

  const headerLine = `| ${columns.map((c) => escapeTableCell(c.name || "")).join(" | ")} |`;
  const sepLine = `| ${columns.map(() => "---").join(" | ")} |`;
  const rowLines = rows.map((row) => {
    const cells = columns.map((col) => {
      const val = row.cells?.[col.id];
      if (typeof val === "boolean") return val ? "true" : "false";
      return escapeTableCell(typeof val === "string" ? val : "");
    });
    return `| ${cells.join(" | ")} |`;
  });

  const viewMode = attrs.viewMode === "kanban" ? "kanban" : "table";
  const hasRichMeta =
    viewMode === "kanban" ||
    Boolean(attrs.title && attrs.title !== "Table" && attrs.title !== "表格" && attrs.title !== "数据表") ||
    columns.some((c) => c.type !== "text" || Boolean(c.width) || Boolean(c.hide));

  if (!hasRichMeta) {
    return [headerLine, sepLine, ...rowLines].join("\n");
  }

  const groupByColIdx = attrs.groupByColId
    ? columns.findIndex((c) => c.id === attrs.groupByColId)
    : columns.findIndex((c) => c.type === "select");

  const meta: LoomDatabaseMetaV1 = {
    v: 1,
    ...(attrs.title ? { title: attrs.title } : {}),
    columns: columns.map((col) => ({
      name: col.name,
      type: col.type === "text" ? "rich-text" : col.type,
      ...(typeof col.width === "number" ? { width: col.width } : {}),
      ...(col.hide ? { hide: true } : {}),
      ...(col.type === "select" && col.options
        ? {
            data: {
              options: col.options.map((opt) => ({
                id: opt.id,
                value: opt.value,
                color: opt.color,
              })),
            },
          }
        : {}),
    })),
    views: [
      {
        mode: viewMode,
        ...(groupByColIdx >= 0 ? { groupBy: { colIdx: groupByColIdx } } : {}),
      },
    ],
  };

  const metaJson = JSON.stringify(meta).replace(/-->/g, "--\\>");
  return [
    headerLine,
    sepLine,
    ...rowLines,
    `${DESIGNPOD_DB_META_PREFIX} ${metaJson} ${DESIGNPOD_DB_META_SUFFIX}`,
  ].join("\n");
}

function serializeBlockNodes(nodes: JSONContent[] | undefined, listIndent = ""): string {
  if (!nodes || nodes.length === 0) return "";
  const chunks: string[] = [];

  for (const node of nodes) {
    switch (node.type) {
      case "heading": {
        const level = Math.max(1, Math.min(4, Number(node.attrs?.level ?? 1)));
        const text = serializeInlineNodes(node.content).trim();
        const align =
          node.attrs?.textAlign === "center" || node.attrs?.textAlign === "right"
            ? node.attrs.textAlign
            : null;
        if (align) {
          chunks.push(`<h${level} align="${align}">${text}</h${level}>`);
        } else {
          chunks.push(`${"#".repeat(level)} ${text}`);
        }
        break;
      }
      case "paragraph": {
        const inline = serializeInlineNodes(node.content);
        const align =
          node.attrs?.textAlign === "center" || node.attrs?.textAlign === "right"
            ? node.attrs.textAlign
            : null;
        if (align && inline.trim()) {
          chunks.push(`<p align="${align}">${inline}</p>`);
        } else {
          chunks.push(inline);
        }
        break;
      }
      case "horizontalRule": {
        chunks.push("---");
        break;
      }
      case "codeBlock": {
        const lang = typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
        const code = (node.content ?? []).map((c) => c.text ?? "").join("");
        const fence = code.includes("```") ? "````" : "```";
        chunks.push(`${fence}${lang}\n${code}\n${fence}`);
        break;
      }
      case "blockquote": {
        const inner = serializeBlockNodes(node.content).trimEnd();
        const quoted = inner
          .split("\n")
          .map((l) => (l ? `> ${l}` : ">"))
          .join("\n");
        chunks.push(quoted);
        break;
      }
      case "loomCallout": {
        const tag = mapVariantToCalloutTag(
          typeof node.attrs?.variant === "string" ? node.attrs.variant : "note",
        );
        const inner = serializeBlockNodes(node.content).trimEnd();
        const lines = inner ? inner.split("\n") : [];
        const quoted = [`> [!${tag}]`, ...lines.map((l) => (l ? `> ${l}` : ">"))].join("\n");
        chunks.push(quoted);
        break;
      }
      case "bulletList":
      case "orderedList":
      case "taskList": {
        const listLines: string[] = [];
        const items = node.content ?? [];
        items.forEach((item, idx) => {
          const itemPrefix =
            node.type === "taskList"
              ? `- [${item.attrs?.checked ? "x" : " "}] `
              : node.type === "orderedList"
                ? `${idx + 1}. `
                : "- ";
          const itemBlocks = item.content ?? [];
          const first = itemBlocks[0];
          const firstLine = first?.type === "paragraph" ? serializeInlineNodes(first.content) : "";
          listLines.push(`${listIndent}${itemPrefix}${firstLine}`);
          for (const extra of itemBlocks.slice(1)) {
            if (extra.type === "bulletList" || extra.type === "orderedList" || extra.type === "taskList") {
              const nested = serializeBlockNodes([extra], `${listIndent}  `);
              if (nested) listLines.push(nested);
            } else {
              const sub = serializeBlockNodes([extra]).trim();
              if (sub) {
                for (const subLine of sub.split("\n")) {
                  listLines.push(`${listIndent}  ${subLine}`);
                }
              }
            }
          }
        });
        chunks.push(listLines.join("\n"));
        break;
      }
      case "loomImage": {
        const src = typeof node.attrs?.src === "string" ? node.attrs.src.trim() : "";
        if (!src) break;
        const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
        const caption = typeof node.attrs?.caption === "string" ? node.attrs.caption.trim() : "";
        const width = typeof node.attrs?.width === "string" ? node.attrs.width : "normal";
        const formattedSrc = /[\s()]/.test(src) ? `<${src}>` : src;
        const capPart = caption ? ` "${caption.replace(/"/g, '\\"')}"` : "";
        const lines = [`![${alt.replace(/\]/g, "\\]")}](${formattedSrc}${capPart})`];
        if (width && width !== "normal") {
          lines.push(`${DESIGNPOD_IMG_META_PREFIX} ${JSON.stringify({ width })} ${DESIGNPOD_DB_META_SUFFIX}`);
        }
        chunks.push(lines.join("\n"));
        break;
      }
      case "loomDatabase": {
        const serialized = serializeDatabaseBlock(node.attrs);
        if (serialized) chunks.push(serialized);
        break;
      }
      case "loomLinkedDocCard": {
        const filePath = typeof node.attrs?.filePath === "string" ? node.attrs.filePath : "";
        const pageId =
          typeof node.attrs?.pageId === "string" && node.attrs.pageId
            ? node.attrs.pageId
            : encodeLinkedDocPageId(normalizeDocRelPath(filePath));
        const title = typeof node.attrs?.title === "string" && node.attrs.title ? node.attrs.title : "Document";
        const url = filePath ? buildLoomDocUrl(filePath, { pageId, embed: true }) : `loom-doc://doc/${pageId}?embed=1`;
        chunks.push(`[${title.replace(/\]/g, "\\]")}](${url})`);
        break;
      }
      case "loomBookmark": {
        const url = typeof node.attrs?.url === "string" ? node.attrs.url.trim() : "";
        if (!url) break;
        const title = typeof node.attrs?.title === "string" && node.attrs.title ? node.attrs.title : url;
        chunks.push(`[${title.replace(/\]/g, "\\]")}](${url} "${DESIGNPOD_BOOKMARK_MARKER}")`);
        break;
      }
      case "loomAttachment": {
        const src = typeof node.attrs?.src === "string" ? node.attrs.src.trim() : "";
        if (!src) break;
        const name = typeof node.attrs?.name === "string" && node.attrs.name ? node.attrs.name : src;
        const formattedSrc = /\s/.test(src) ? `<${src}>` : src;
        chunks.push(`[${name.replace(/\]/g, "\\]")}](${formattedSrc} "${DESIGNPOD_ATTACHMENT_MARKER}")`);
        break;
      }
      default: {
        if (Array.isArray(node.content)) {
          const fallback = serializeBlockNodes(node.content, listIndent);
          if (fallback) chunks.push(fallback);
        }
        break;
      }
    }
  }

  return chunks.join("\n\n");
}

export function tiptapJsonToMarkdown(
  doc: JSONContent,
  options: TiptapToMarkdownOptions = {},
): string {
  const parts: string[] = [];
  const trimmedTitle = options.title?.trim() ?? "";
  if (trimmedTitle) {
    parts.push(`# ${trimmedTitle}`);
  }
  const body = serializeBlockNodes(doc.content);
  if (body.trim()) {
    parts.push(body);
  }
  const joined = parts.join("\n\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  return joined ? `${joined}\n` : "";
}
