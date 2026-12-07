import { randomUUID } from "node:crypto";

export interface PresentationSlideSpan {
  index: number;
  id: string;
  title: string;
  bodyHtml: string;
  speakerNotes: string;
  start: number;
  end: number;
  attrs: string;
}

export type PresentationAspectRatio = "16:9" | "4:3" | "9:16" | "1:1";

export interface EditPresentationSlideInput {
  action?: "update" | "add" | "delete" | "reorder" | "set_aspect_ratio" | undefined;
  slideIndex?: number | undefined;
  fromIndex?: number | undefined;
  toIndex?: number | undefined;
  order?: number[] | undefined;
  aspectRatio?: PresentationAspectRatio | undefined;
  title?: string | undefined;
  bodyHtml?: string | undefined;
  speakerNotes?: string | undefined;
}

export interface EditPresentationSlideResult {
  html: string;
  slideIndex: number;
  slideCount: number;
  action: "update" | "add" | "delete" | "reorder" | "set_aspect_ratio";
  aspectRatio?: PresentationAspectRatio | undefined;
}

const SLIDE_ASPECT_DIMENSIONS: Readonly<
  Record<PresentationAspectRatio, { width: number; height: number }>
> = {
  "16:9": { width: 1280, height: 720 },
  "4:3": { width: 1024, height: 768 },
  "9:16": { width: 720, height: 1280 },
  "1:1": { width: 960, height: 960 },
};

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function unescapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

export function parsePresentationDeckSlides(html: string): PresentationSlideSpan[] {
  const regex = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  const slides: PresentationSlideSpan[] = [];
  let match = regex.exec(html);
  while (match !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (/data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(attrs)) {
      const idx = slides.length + 1;
      const titleAttr = attrs.match(/data-slide-title=["']([^"']*)["']/i)?.[1]?.trim();
      const notesAttr = attrs.match(/data-speaker-notes=["']([^"']*)["']/i)?.[1] ?? "";
      const slideId = attrs.match(/data-slide-id=["']([^"']+)["']/i)?.[1] ?? `slide-${idx}`;
      slides.push({
        index: idx,
        id: slideId,
        title: titleAttr ? unescapeHtmlAttr(titleAttr) : `第 ${idx} 页`,
        bodyHtml: body.trim(),
        speakerNotes: notesAttr ? unescapeHtmlAttr(notesAttr) : "",
        start: match.index,
        end: match.index + match[0].length,
        attrs,
      });
    }
    match = regex.exec(html);
  }
  return slides;
}

function upsertAttribute(attrs: string, name: string, value: string): string {
  const escaped = escapeHtmlAttr(value);
  const attrPattern = new RegExp(`${name}=["'][^"']*["']`, "i");
  if (attrPattern.test(attrs)) {
    return attrs.replace(attrPattern, `${name}="${escaped}"`);
  }
  return `${attrs} ${name}="${escaped}"`;
}

function upsertCssStyleDims(styleValue: string, width: number, height: number): string {
  const cleaned = styleValue
    .replace(/(?:^|;)\s*(?:width|height)\s*:\s*[^;]+/gi, "")
    .trim()
    .replace(/^;+|;+$/g, "");
  const dims = `width:${width}px;height:${height}px`;
  return cleaned ? `${dims};${cleaned}` : dims;
}

function applyAspectRatioToSlideBody(bodyHtml: string, width: number, height: number): string {
  const rootPattern = /(<div\b[^>]*data-loom-slide-root=["']?1["']?[^>]*>)/i;
  if (rootPattern.test(bodyHtml)) {
    return bodyHtml.replace(rootPattern, (tag) => {
      if (/style=["'][^"']*["']/i.test(tag)) {
        return tag.replace(/style=["']([^"']*)["']/i, (_m, styleContent: string) => {
          return `style="${escapeHtmlAttr(upsertCssStyleDims(styleContent, width, height))}"`;
        });
      }
      return tag.replace(/>$/, ` style="width:${width}px;height:${height}px;">`);
    });
  }
  return `<div data-loom-slide-root="1" style="width:${width}px;height:${height}px;box-sizing:border-box;overflow:hidden;">\n${bodyHtml}\n</div>`;
}

function replaceSlideSlots(
  html: string,
  spans: readonly PresentationSlideSpan[],
  rendered: readonly string[],
): string {
  let nextHtml = html;
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]!;
    nextHtml = `${nextHtml.slice(0, span.start)}${rendered[i]!}${nextHtml.slice(span.end)}`;
  }
  return nextHtml;
}

export function editPresentationSlide(
  html: string,
  input: EditPresentationSlideInput,
): EditPresentationSlideResult {
  const slides = parsePresentationDeckSlides(html);
  if (slides.length === 0) {
    throw new Error("No <section data-loom-slide> slides found in deck.");
  }

  const action = input.action ?? "update";

  if (action === "reorder") {
    let reordered: PresentationSlideSpan[];
    if (Array.isArray(input.order) && input.order.length > 0) {
      if (input.order.length !== slides.length) {
        throw new Error(
          `order length (${input.order.length}) must match slide count (${slides.length}).`,
        );
      }
      const seen = new Set<number>();
      reordered = input.order.map((pos) => {
        const idx = Math.trunc(pos);
        if (!Number.isFinite(idx) || idx < 1 || idx > slides.length || seen.has(idx)) {
          throw new Error(`Invalid slide order permutation: [${input.order!.join(", ")}]`);
        }
        seen.add(idx);
        return slides[idx - 1]!;
      });
    } else {
      const fromIndex = Math.trunc(input.fromIndex ?? input.slideIndex ?? 0);
      const toIndex = Math.trunc(input.toIndex ?? 0);
      if (fromIndex < 1 || fromIndex > slides.length || toIndex < 1 || toIndex > slides.length) {
        throw new Error(
          `Invalid reorder indices (${fromIndex} -> ${toIndex}) for ${slides.length} slides.`,
        );
      }
      reordered = [...slides];
      const [moved] = reordered.splice(fromIndex - 1, 1);
      reordered.splice(toIndex - 1, 0, moved!);
    }

    const rendered = reordered.map((slide, idx) => {
      const nextAttrs = upsertAttribute(slide.attrs, "data-loom-slide", String(idx + 1));
      return `<section${nextAttrs}>\n${slide.bodyHtml}\n</section>`;
    });
    return {
      html: replaceSlideSlots(html, slides, rendered),
      slideIndex: Math.trunc(input.toIndex ?? 1),
      slideCount: slides.length,
      action: "reorder",
    };
  }

  if (action === "set_aspect_ratio") {
    const ratio = input.aspectRatio;
    if (!ratio || !(ratio in SLIDE_ASPECT_DIMENSIONS)) {
      throw new Error("aspectRatio must be one of '16:9', '4:3', '9:16', '1:1'.");
    }
    const dims = SLIDE_ASPECT_DIMENSIONS[ratio];
    const rendered = slides.map((slide) => {
      const nextAttrs = upsertAttribute(slide.attrs, "data-aspect-ratio", ratio);
      const nextBody = applyAspectRatioToSlideBody(slide.bodyHtml, dims.width, dims.height);
      return `<section${nextAttrs}>\n${nextBody}\n</section>`;
    });
    return {
      html: replaceSlideSlots(html, slides, rendered),
      slideIndex: 1,
      slideCount: slides.length,
      action: "set_aspect_ratio",
      aspectRatio: ratio,
    };
  }

  const requestedIndex =
    typeof input.slideIndex === "number" && Number.isFinite(input.slideIndex)
      ? Math.trunc(input.slideIndex)
      : slides.length;

  if (action === "add") {
    const body = input.bodyHtml?.trim() ?? "";
    if (!body) {
      throw new Error("body_html is required when slide_action is 'add'.");
    }
    const newNumber = slides.length + 1;
    const newTitle = input.title?.trim() || `第 ${newNumber} 页`;
    const notesAttr =
      input.speakerNotes !== undefined && input.speakerNotes !== ""
        ? ` data-speaker-notes="${escapeHtmlAttr(input.speakerNotes)}"`
        : "";
    const slideTag = `<section class="loom-slide" data-loom-slide="1" data-slide-id="slide-${randomUUID().slice(0, 8)}" data-slide-title="${escapeHtmlAttr(newTitle)}"${notesAttr}>\n${body}\n</section>`;
    const clampedIndex = Math.min(Math.max(requestedIndex, 1), slides.length);
    const anchor = slides[clampedIndex - 1]!;
    const nextHtml = `${html.slice(0, anchor.end)}\n${slideTag}${html.slice(anchor.end)}`;
    return {
      html: nextHtml,
      slideIndex: clampedIndex + 1,
      slideCount: slides.length + 1,
      action: "add",
    };
  }

  if (action === "delete") {
    if (slides.length <= 1) {
      throw new Error("Cannot delete the last remaining slide.");
    }
    if (requestedIndex < 1 || requestedIndex > slides.length) {
      throw new Error(`Invalid slide_index: ${requestedIndex} (deck has ${slides.length} slides).`);
    }
    const target = slides[requestedIndex - 1]!;
    const nextHtml = `${html.slice(0, target.start)}${html.slice(target.end)}`;
    return {
      html: nextHtml,
      slideIndex: requestedIndex,
      slideCount: slides.length - 1,
      action: "delete",
    };
  }

  if (requestedIndex < 1 || requestedIndex > slides.length) {
    throw new Error(`Invalid slide_index: ${requestedIndex} (deck has ${slides.length} slides).`);
  }
  const target = slides[requestedIndex - 1]!;
  const nextBody = input.bodyHtml !== undefined ? input.bodyHtml.trim() : target.bodyHtml;
  let nextAttrs = target.attrs;
  if (input.title !== undefined) {
    nextAttrs = upsertAttribute(nextAttrs, "data-slide-title", input.title);
  }
  if (input.speakerNotes !== undefined) {
    nextAttrs = upsertAttribute(nextAttrs, "data-speaker-notes", input.speakerNotes);
  }
  const replacement = `<section${nextAttrs}>\n${nextBody}\n</section>`;
  const nextHtml = `${html.slice(0, target.start)}${replacement}${html.slice(target.end)}`;
  return {
    html: nextHtml,
    slideIndex: requestedIndex,
    slideCount: slides.length,
    action: "update",
  };
}

export interface PatchWebpageHtmlInput {
  find?: string | undefined;
  replace?: string | undefined;
  appendBody?: string | undefined;
}

export interface PatchWebpageHtmlResult {
  html: string;
  mode: "replace" | "append_body";
}

export function patchWebpageHtml(
  html: string,
  input: PatchWebpageHtmlInput,
): PatchWebpageHtmlResult {
  if (typeof input.find === "string" && input.find.length > 0) {
    if (!html.includes(input.find)) {
      throw new Error("Target snippet not found in webpage HTML.");
    }
    const replacement = input.replace ?? "";
    return {
      html: html.replace(input.find, () => replacement),
      mode: "replace",
    };
  }
  if (typeof input.appendBody === "string" && input.appendBody.trim().length > 0) {
    const snippet = input.appendBody;
    const nextHtml = html.includes("</body>")
      ? html.replace("</body>", () => `${snippet}\n</body>`)
      : `${html}\n${snippet}`;
    return {
      html: nextHtml,
      mode: "append_body",
    };
  }
  throw new Error("Provide either 'find' (+ optional 'replace') or 'append_body'.");
}

export interface ReasoningWhiteboardNodeInput {
  id?: string | undefined;
  label: string;
  kind?: string | undefined;
  x?: number | undefined;
  y?: number | undefined;
  note?: string | undefined;
}

export interface ReasoningWhiteboardEdgeInput {
  from: string;
  to: string;
  label?: string | undefined;
}

export interface UpdateReasoningWhiteboardInput {
  addNote?: string | undefined;
  markdown?: string | undefined;
  title?: string | undefined;
  nodes?: readonly ReasoningWhiteboardNodeInput[] | undefined;
  edges?: readonly ReasoningWhiteboardEdgeInput[] | undefined;
}

export interface UpdateReasoningWhiteboardResult {
  json: string;
  notesCount: number;
  nodeCount: number;
  edgeCount: number;
}

export function updateReasoningWhiteboard(
  rawJson: string,
  input: UpdateReasoningWhiteboardInput,
): UpdateReasoningWhiteboardResult {
  let doc: Record<string, unknown> = {};
  if (rawJson.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        doc = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      doc = {};
    }
  }

  const existingNotes = Array.isArray(doc.aiAddedNotes) ? [...doc.aiAddedNotes] : [];
  const existingMd = typeof doc.aiContextMarkdown === "string" ? doc.aiContextMarkdown : "";
  const noteText = input.addNote?.trim() ?? "";

  if (noteText) {
    existingNotes.push({
      id: `note-${randomUUID().slice(0, 8)}`,
      text: noteText,
      createdAt: new Date().toISOString(),
    });
    doc.aiAddedNotes = existingNotes;
    const heading = input.title?.trim() || "思考白板";
    doc.aiContextMarkdown = existingMd
      ? `${existingMd}\n- ${noteText}`
      : `# ${heading}\n\n- ${noteText}`;
  }

  let normalizedNodes: Array<{
    id: string;
    label: string;
    kind: string;
    x: number;
    y: number;
    note?: string;
  }> = [];
  let normalizedEdges: Array<{ from: string; to: string; label?: string }> = [];

  if (doc.aiGraph && typeof doc.aiGraph === "object" && !Array.isArray(doc.aiGraph)) {
    const graphObj = doc.aiGraph as { nodes?: unknown; edges?: unknown };
    if (Array.isArray(graphObj.nodes)) {
      normalizedNodes = graphObj.nodes
        .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object"))
        .map((n, idx) => ({
          id: typeof n.id === "string" && n.id.trim() ? n.id.trim() : `node-${idx + 1}`,
          label: typeof n.label === "string" ? n.label : `节点 ${idx + 1}`,
          kind: typeof n.kind === "string" && n.kind.trim() ? n.kind.trim() : "concept",
          x: typeof n.x === "number" && Number.isFinite(n.x) ? n.x : (idx % 4) * 260,
          y: typeof n.y === "number" && Number.isFinite(n.y) ? n.y : Math.floor(idx / 4) * 160,
          ...(typeof n.note === "string" && n.note.trim() ? { note: n.note.trim() } : {}),
        }));
    }
    if (Array.isArray(graphObj.edges)) {
      normalizedEdges = graphObj.edges
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
        .map((e) => ({
          from: String(e.from ?? "").trim(),
          to: String(e.to ?? "").trim(),
          ...(typeof e.label === "string" && e.label.trim() ? { label: e.label.trim() } : {}),
        }))
        .filter((e) => e.from.length > 0 && e.to.length > 0);
    }
  }

  if (Array.isArray(input.nodes)) {
    normalizedNodes = input.nodes.map((node, idx) => ({
      id: node.id?.trim() || `node-${idx + 1}`,
      label: node.label.trim() || `节点 ${idx + 1}`,
      kind: node.kind?.trim() || "concept",
      x: typeof node.x === "number" && Number.isFinite(node.x) ? node.x : (idx % 4) * 260,
      y: typeof node.y === "number" && Number.isFinite(node.y) ? node.y : Math.floor(idx / 4) * 160,
      ...(node.note?.trim() ? { note: node.note.trim() } : {}),
    }));
  }

  if (Array.isArray(input.edges)) {
    normalizedEdges = input.edges
      .map((edge) => ({
        from: edge.from.trim(),
        to: edge.to.trim(),
        ...(edge.label?.trim() ? { label: edge.label.trim() } : {}),
      }))
      .filter((edge) => edge.from.length > 0 && edge.to.length > 0);
  }

  if (Array.isArray(input.nodes) || Array.isArray(input.edges)) {
    doc.aiGraph = {
      nodes: normalizedNodes,
      edges: normalizedEdges,
    };
    if (input.markdown === undefined) {
      const heading = input.title?.trim() || "思维白板";
      const lines: string[] = [`# ${heading}`];
      if (normalizedNodes.length > 0) {
        lines.push("", "## 核心节点");
        for (const node of normalizedNodes) {
          lines.push(
            `- **${node.label}** (\`${node.id}\` · ${node.kind})${node.note ? `：${node.note}` : ""}`,
          );
        }
      }
      if (normalizedEdges.length > 0) {
        lines.push("", "## 逻辑关系");
        const byId = new Map(normalizedNodes.map((n) => [n.id, n.label]));
        for (const edge of normalizedEdges) {
          const fromLabel = byId.get(edge.from) ?? edge.from;
          const toLabel = byId.get(edge.to) ?? edge.to;
          lines.push(`- ${fromLabel} → ${toLabel}${edge.label ? `（${edge.label}）` : ""}`);
        }
      }
      doc.aiContextMarkdown = lines.join("\n");
    }
  }

  if (input.markdown !== undefined) {
    doc.aiContextMarkdown = input.markdown;
  }

  doc.updatedAt = new Date().toISOString();
  return {
    json: `${JSON.stringify(doc, null, 2)}\n`,
    notesCount: existingNotes.length,
    nodeCount: normalizedNodes.length,
    edgeCount: normalizedEdges.length,
  };
}

export interface ParsedCsvTable {
  columns: string[];
  rows: string[][];
}

export function parseCsvTable(csv: string): ParsedCsvTable {
  const input = csv
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n");
  const allRows: string[][] = [];
  let currentRow: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(field);
      field = "";
    } else if (ch === "\n") {
      currentRow.push(field);
      allRows.push(currentRow);
      currentRow = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    allRows.push(currentRow);
  }

  const nonEmptyRows = allRows.filter(
    (row, idx) => idx === 0 || row.some((cell) => cell.length > 0),
  );
  if (nonEmptyRows.length === 0) {
    return { columns: [], rows: [] };
  }
  const columns = nonEmptyRows[0]!.map((col) => col.trim());
  const colCount = Math.max(columns.length, 1);
  const rows = nonEmptyRows.slice(1).map((row) => {
    const padded = row.slice(0, colCount);
    while (padded.length < colCount) padded.push("");
    return padded;
  });
  return { columns, rows };
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function serializeCsvTable(table: ParsedCsvTable): string {
  const colCount = table.columns.length;
  const headerLine = table.columns.map(escapeCsvCell).join(",");
  const rowLines = table.rows.map((row) => {
    const cells = row.slice(0, colCount);
    while (cells.length < colCount) cells.push("");
    return cells.map((cell) => escapeCsvCell(String(cell ?? ""))).join(",");
  });
  return `${[headerLine, ...rowLines].join("\n")}\n`;
}

export type EditCsvTableAction =
  | "add_row"
  | "update_cell"
  | "update_row"
  | "delete_row"
  | "add_column"
  | "delete_column"
  | "sort";

export interface EditCsvTableInput {
  action: EditCsvTableAction;
  /** 1-based data row index (excluding header). */
  rowIndex?: number | undefined;
  /** Column name or 1-based column index. */
  column?: string | number | undefined;
  value?: string | undefined;
  values?: readonly string[] | Readonly<Record<string, unknown>> | undefined;
  columnName?: string | undefined;
  defaultValue?: string | undefined;
  direction?: "asc" | "desc" | undefined;
}

export interface EditCsvTableResult {
  csv: string;
  columns: string[];
  rows: string[][];
  rowCount: number;
  action: EditCsvTableAction;
}

function resolveColumnIndex(
  columns: readonly string[],
  column: string | number | undefined,
): number {
  if (typeof column === "number" && Number.isFinite(column)) {
    const idx = Math.trunc(column) - 1;
    if (idx < 0 || idx >= columns.length) {
      throw new Error(`Invalid column index ${column} (table has ${columns.length} columns).`);
    }
    return idx;
  }
  const name = typeof column === "string" ? column.trim() : "";
  if (!name) {
    throw new Error("column name or 1-based column index is required.");
  }
  const exact = columns.findIndex((c) => c === name);
  if (exact >= 0) return exact;
  const caseInsensitive = columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
  if (caseInsensitive >= 0) return caseInsensitive;
  throw new Error(`Column "${name}" not found in table ([${columns.join(", ")}]).`);
}

function coerceRowValues(
  columns: readonly string[],
  values: readonly string[] | Readonly<Record<string, unknown>> | undefined,
  existing?: readonly string[],
): string[] {
  const base = existing ? [...existing] : columns.map(() => "");
  while (base.length < columns.length) base.push("");
  if (!values) return base;
  if (Array.isArray(values)) {
    for (let i = 0; i < columns.length && i < values.length; i += 1) {
      base[i] = String(values[i] ?? "");
    }
    return base;
  }
  const rec = values as Readonly<Record<string, unknown>>;
  for (let i = 0; i < columns.length; i += 1) {
    const colName = columns[i]!;
    if (Object.hasOwn(rec, colName)) {
      base[i] = String(rec[colName] ?? "");
    }
  }
  return base;
}

export function editCsvTable(csv: string, input: EditCsvTableInput): EditCsvTableResult {
  const parsed = parseCsvTable(csv);
  let columns = [...parsed.columns];
  let rows = parsed.rows.map((r) => [...r]);

  if (columns.length === 0 && input.action !== "add_column") {
    if (input.values && !Array.isArray(input.values)) {
      columns = Object.keys(input.values);
    } else {
      throw new Error("Table has no header columns.");
    }
  }

  switch (input.action) {
    case "add_row": {
      const nextRow = coerceRowValues(columns, input.values);
      if (
        typeof input.rowIndex === "number" &&
        Number.isFinite(input.rowIndex) &&
        input.rowIndex >= 1 &&
        input.rowIndex <= rows.length
      ) {
        rows.splice(Math.trunc(input.rowIndex) - 1, 0, nextRow);
      } else {
        rows.push(nextRow);
      }
      break;
    }

    case "update_cell": {
      const rowIdx = Math.trunc(input.rowIndex ?? 0) - 1;
      if (rowIdx < 0 || rowIdx >= rows.length) {
        throw new Error(`Invalid row_index ${input.rowIndex} (table has ${rows.length} rows).`);
      }
      const colIdx = resolveColumnIndex(columns, input.column);
      rows[rowIdx]![colIdx] = String(input.value ?? "");
      break;
    }

    case "update_row": {
      const rowIdx = Math.trunc(input.rowIndex ?? 0) - 1;
      if (rowIdx < 0 || rowIdx >= rows.length) {
        throw new Error(`Invalid row_index ${input.rowIndex} (table has ${rows.length} rows).`);
      }
      rows[rowIdx] = coerceRowValues(columns, input.values, rows[rowIdx]);
      break;
    }

    case "delete_row": {
      const rowIdx = Math.trunc(input.rowIndex ?? 0) - 1;
      if (rowIdx < 0 || rowIdx >= rows.length) {
        throw new Error(`Invalid row_index ${input.rowIndex} (table has ${rows.length} rows).`);
      }
      rows.splice(rowIdx, 1);
      break;
    }

    case "add_column": {
      const colName = input.columnName?.trim() || `列 ${columns.length + 1}`;
      if (columns.includes(colName)) {
        throw new Error(`Column "${colName}" already exists.`);
      }
      const fallback = input.defaultValue ?? "";
      const colValues = Array.isArray(input.values) ? input.values : undefined;
      columns.push(colName);
      rows = rows.map((row, idx) => [
        ...row,
        colValues && idx < colValues.length ? String(colValues[idx] ?? fallback) : fallback,
      ]);
      break;
    }

    case "delete_column": {
      if (columns.length <= 1) {
        throw new Error("Cannot delete the last remaining column.");
      }
      const colIdx = resolveColumnIndex(columns, input.column);
      columns.splice(colIdx, 1);
      rows = rows.map((row) => row.filter((_, idx) => idx !== colIdx));
      break;
    }

    case "sort": {
      const colIdx = resolveColumnIndex(columns, input.column);
      const factor = input.direction === "desc" ? -1 : 1;
      rows.sort((a, b) => {
        const av = (a[colIdx] ?? "").trim();
        const bv = (b[colIdx] ?? "").trim();
        const an = Number(av.replace(/[%$,]/g, ""));
        const bn = Number(bv.replace(/[%$,]/g, ""));
        if (av !== "" && bv !== "" && Number.isFinite(an) && Number.isFinite(bn)) {
          return (an - bn) * factor;
        }
        return av.localeCompare(bv, "zh-CN") * factor;
      });
      break;
    }
  }

  const nextCsv = serializeCsvTable({ columns, rows });
  return {
    csv: nextCsv,
    columns,
    rows,
    rowCount: rows.length,
    action: input.action,
  };
}

export interface ClipTimelineItem {
  id: string;
  kind: "video" | "image" | "audio";
  name: string;
  path: string;
  mimeType: string;
  start: number;
  sourceIn: number;
  duration: number;
  sourceDuration?: number;
  volume?: number;
  muted?: boolean;
  fit?: "contain" | "cover";
  track?: number;
  fadeIn?: number;
  fadeOut?: number;
  playbackRate?: number;
  loop?: boolean;
}

export interface ClipTimelineMarker {
  id: string;
  time: number;
  label: string;
}

export interface ClipTimelineDoc {
  version: 1;
  clips: ClipTimelineItem[];
  selectedClipId?: string;
  playhead: number;
  width?: number;
  height?: number;
  exportFormat?: "mp4" | "webm" | "mov";
  markers?: ClipTimelineMarker[];
}

export type EditClipTimelineAction =
  | "add_clip"
  | "update_clip"
  | "remove_clip"
  | "reorder_clips"
  | "add_marker"
  | "remove_marker"
  | "set_settings";

export interface EditClipTimelineInput {
  action: EditClipTimelineAction;
  clipId?: string | undefined;
  kind?: "video" | "image" | "audio" | undefined;
  name?: string | undefined;
  path?: string | undefined;
  mimeType?: string | undefined;
  start?: number | undefined;
  sourceIn?: number | undefined;
  duration?: number | undefined;
  track?: number | undefined;
  volume?: number | undefined;
  muted?: boolean | undefined;
  fit?: "contain" | "cover" | undefined;
  fadeIn?: number | undefined;
  fadeOut?: number | undefined;
  playbackRate?: number | undefined;
  loop?: boolean | undefined;
  clipIds?: readonly string[] | undefined;
  markerId?: string | undefined;
  time?: number | undefined;
  label?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  exportFormat?: "mp4" | "webm" | "mov" | undefined;
  playhead?: number | undefined;
}

export interface EditClipTimelineResult {
  timeline: ClipTimelineDoc;
  clipCount: number;
  totalDurationSec: number;
  action: EditClipTimelineAction;
}

function normalizeTimelineDoc(raw: unknown): ClipTimelineDoc {
  const rec =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const clips = Array.isArray(rec.clips)
    ? rec.clips
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object"),
        )
        .map((c, idx) => ({
          id: typeof c.id === "string" && c.id ? c.id : `clip-${idx + 1}`,
          kind: (c.kind === "audio" || c.kind === "image" ? c.kind : "video") as
            | "video"
            | "image"
            | "audio",
          name: typeof c.name === "string" ? c.name : `片段 ${idx + 1}`,
          path: typeof c.path === "string" ? c.path : "",
          mimeType: typeof c.mimeType === "string" ? c.mimeType : "video/mp4",
          start: typeof c.start === "number" && Number.isFinite(c.start) ? Math.max(0, c.start) : 0,
          sourceIn:
            typeof c.sourceIn === "number" && Number.isFinite(c.sourceIn)
              ? Math.max(0, c.sourceIn)
              : 0,
          duration:
            typeof c.duration === "number" && Number.isFinite(c.duration) && c.duration > 0
              ? Math.max(0.25, c.duration)
              : 5,
          ...(typeof c.track === "number" ? { track: Math.max(0, Math.trunc(c.track)) } : {}),
          ...(typeof c.volume === "number" ? { volume: c.volume } : {}),
          ...(typeof c.muted === "boolean" ? { muted: c.muted } : {}),
          ...(c.fit === "contain" || c.fit === "cover"
            ? { fit: c.fit as "contain" | "cover" }
            : {}),
          ...(typeof c.fadeIn === "number" ? { fadeIn: c.fadeIn } : {}),
          ...(typeof c.fadeOut === "number" ? { fadeOut: c.fadeOut } : {}),
          ...(typeof c.playbackRate === "number" ? { playbackRate: c.playbackRate } : {}),
          ...(typeof c.loop === "boolean" ? { loop: c.loop } : {}),
        }))
    : [];
  const markers = Array.isArray(rec.markers)
    ? rec.markers
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
        .map((m, idx) => ({
          id: typeof m.id === "string" && m.id ? m.id : `marker-${idx + 1}`,
          time: typeof m.time === "number" && Number.isFinite(m.time) ? Math.max(0, m.time) : 0,
          label: typeof m.label === "string" ? m.label : "标记",
        }))
    : undefined;
  return {
    version: 1,
    clips,
    playhead:
      typeof rec.playhead === "number" && Number.isFinite(rec.playhead)
        ? Math.max(0, rec.playhead)
        : 0,
    ...(typeof rec.selectedClipId === "string" ? { selectedClipId: rec.selectedClipId } : {}),
    ...(typeof rec.width === "number" ? { width: rec.width } : {}),
    ...(typeof rec.height === "number" ? { height: rec.height } : {}),
    ...(rec.exportFormat === "mp4" || rec.exportFormat === "webm" || rec.exportFormat === "mov"
      ? { exportFormat: rec.exportFormat }
      : {}),
    ...(markers && markers.length > 0 ? { markers } : {}),
  };
}

function inferMimeForClip(kind: "video" | "image" | "audio", path: string): string {
  const lower = path.toLowerCase();
  if (kind === "audio") {
    if (lower.endsWith(".wav")) return "audio/wav";
    if (lower.endsWith(".m4a")) return "audio/mp4";
    return "audio/mpeg";
  }
  if (kind === "image") {
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".webp")) return "image/webp";
    return "image/png";
  }
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  return "video/mp4";
}

function recomputeSequentialStarts(clips: readonly ClipTimelineItem[]): ClipTimelineItem[] {
  const trackCursor = new Map<string, number>();
  return clips.map((clip) => {
    const lane = clip.kind === "audio" ? "audio" : "visual";
    const trackKey = `${lane}:${clip.track ?? 0}`;
    const start = trackCursor.get(trackKey) ?? 0;
    trackCursor.set(trackKey, start + clip.duration);
    return { ...clip, start };
  });
}

export function editClipTimeline(
  rawTimeline: unknown,
  input: EditClipTimelineInput,
): EditClipTimelineResult {
  const doc = normalizeTimelineDoc(rawTimeline);

  switch (input.action) {
    case "add_clip": {
      const path = input.path?.trim() ?? "";
      if (!path) throw new Error("path is required for action='add_clip'.");
      const kind = input.kind ?? "video";
      const track = typeof input.track === "number" ? Math.max(0, Math.trunc(input.track)) : 0;
      const lane = kind === "audio" ? "audio" : "visual";
      const laneEnd = doc.clips
        .filter(
          (c) => (c.kind === "audio" ? "audio" : "visual") === lane && (c.track ?? 0) === track,
        )
        .reduce((maxEnd, c) => Math.max(maxEnd, c.start + c.duration), 0);
      const start =
        typeof input.start === "number" && Number.isFinite(input.start)
          ? Math.max(0, input.start)
          : laneEnd;
      const duration =
        typeof input.duration === "number" && Number.isFinite(input.duration) && input.duration > 0
          ? Math.max(0.25, input.duration)
          : kind === "image"
            ? 3
            : 5;
      const item: ClipTimelineItem = {
        id: input.clipId?.trim() || `clip-${randomUUID().slice(0, 8)}`,
        kind,
        name: input.name?.trim() || path.split("/").pop() || "媒体片段",
        path,
        mimeType: input.mimeType?.trim() || inferMimeForClip(kind, path),
        start,
        sourceIn:
          typeof input.sourceIn === "number" && Number.isFinite(input.sourceIn)
            ? Math.max(0, input.sourceIn)
            : 0,
        duration,
        track,
        ...(typeof input.volume === "number" ? { volume: input.volume } : {}),
        ...(typeof input.muted === "boolean" ? { muted: input.muted } : {}),
        ...(input.fit ? { fit: input.fit } : {}),
        ...(typeof input.fadeIn === "number" ? { fadeIn: input.fadeIn } : {}),
        ...(typeof input.fadeOut === "number" ? { fadeOut: input.fadeOut } : {}),
        ...(typeof input.playbackRate === "number" ? { playbackRate: input.playbackRate } : {}),
        ...(typeof input.loop === "boolean" ? { loop: input.loop } : {}),
      };
      doc.clips = [...doc.clips, item];
      doc.selectedClipId = item.id;
      break;
    }

    case "update_clip": {
      const targetId = input.clipId?.trim() ?? "";
      if (!targetId) throw new Error("clip_id is required for action='update_clip'.");
      let found = false;
      doc.clips = doc.clips.map((c) => {
        if (c.id !== targetId) return c;
        found = true;
        return {
          ...c,
          ...(input.name?.trim() ? { name: input.name.trim() } : {}),
          ...(input.path?.trim() ? { path: input.path.trim() } : {}),
          ...(typeof input.start === "number" && Number.isFinite(input.start)
            ? { start: Math.max(0, input.start) }
            : {}),
          ...(typeof input.sourceIn === "number" && Number.isFinite(input.sourceIn)
            ? { sourceIn: Math.max(0, input.sourceIn) }
            : {}),
          ...(typeof input.duration === "number" &&
          Number.isFinite(input.duration) &&
          input.duration > 0
            ? { duration: Math.max(0.25, input.duration) }
            : {}),
          ...(typeof input.track === "number"
            ? { track: Math.max(0, Math.trunc(input.track)) }
            : {}),
          ...(typeof input.volume === "number" ? { volume: input.volume } : {}),
          ...(typeof input.muted === "boolean" ? { muted: input.muted } : {}),
          ...(input.fit ? { fit: input.fit } : {}),
          ...(typeof input.fadeIn === "number" ? { fadeIn: input.fadeIn } : {}),
          ...(typeof input.fadeOut === "number" ? { fadeOut: input.fadeOut } : {}),
          ...(typeof input.playbackRate === "number" ? { playbackRate: input.playbackRate } : {}),
          ...(typeof input.loop === "boolean" ? { loop: input.loop } : {}),
        };
      });
      if (!found) throw new Error(`Clip '${targetId}' not found on timeline.`);
      break;
    }

    case "remove_clip": {
      const targetId = input.clipId?.trim() ?? "";
      if (!targetId) throw new Error("clip_id is required for action='remove_clip'.");
      const before = doc.clips.length;
      doc.clips = doc.clips.filter((c) => c.id !== targetId);
      if (doc.clips.length === before) {
        throw new Error(`Clip '${targetId}' not found on timeline.`);
      }
      if (doc.selectedClipId === targetId) doc.selectedClipId = doc.clips[0]?.id;
      break;
    }

    case "reorder_clips": {
      const ids = input.clipIds?.filter((id) => Boolean(id.trim())) ?? [];
      if (ids.length === 0) throw new Error("clip_ids is required for action='reorder_clips'.");
      const byId = new Map(doc.clips.map((c) => [c.id, c]));
      const ordered: ClipTimelineItem[] = [];
      const seen = new Set<string>();
      for (const id of ids) {
        const clip = byId.get(id);
        if (!clip) throw new Error(`Clip '${id}' not found on timeline.`);
        ordered.push(clip);
        seen.add(id);
      }
      for (const clip of doc.clips) {
        if (!seen.has(clip.id)) ordered.push(clip);
      }
      doc.clips = recomputeSequentialStarts(ordered);
      break;
    }

    case "add_marker": {
      const label = input.label?.trim() || "节点标记";
      const time =
        typeof input.time === "number" && Number.isFinite(input.time)
          ? Math.max(0, input.time)
          : doc.playhead;
      const marker: ClipTimelineMarker = {
        id: input.markerId?.trim() || `marker-${randomUUID().slice(0, 8)}`,
        time,
        label,
      };
      doc.markers = [...(doc.markers ?? []), marker];
      break;
    }

    case "remove_marker": {
      const targetId = input.markerId?.trim() ?? "";
      if (!targetId) throw new Error("marker_id is required for action='remove_marker'.");
      doc.markers = (doc.markers ?? []).filter((m) => m.id !== targetId);
      break;
    }

    case "set_settings": {
      if (typeof input.width === "number" && Number.isFinite(input.width) && input.width > 0) {
        doc.width = Math.round(input.width);
      }
      if (typeof input.height === "number" && Number.isFinite(input.height) && input.height > 0) {
        doc.height = Math.round(input.height);
      }
      if (input.exportFormat) {
        doc.exportFormat = input.exportFormat;
      }
      if (typeof input.playhead === "number" && Number.isFinite(input.playhead)) {
        doc.playhead = Math.max(0, input.playhead);
      }
      break;
    }
  }

  const totalDurationSec = Number(
    doc.clips.reduce((maxEnd, c) => Math.max(maxEnd, c.start + c.duration), 0).toFixed(2),
  );
  return {
    timeline: doc,
    clipCount: doc.clips.length,
    totalDurationSec,
    action: input.action,
  };
}
