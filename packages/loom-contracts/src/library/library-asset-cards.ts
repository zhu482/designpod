import type {
  LoomAttachmentSummaryLike,
  LoomCodeLine,
  LoomParsedWorkbook,
  LoomStoredFileRow,
} from "./types.js";

export type LibraryAssetCategory =
  | "images"
  | "videos"
  | "audio"
  | "documents"
  | "presentations"
  | "web"
  | "spreadsheets"
  | "code"
  | "other";

export type LibraryAssetFilter = "all" | LibraryAssetCategory;

export const LIBRARY_ASSET_FILTERS: readonly LibraryAssetFilter[] = [
  "all",
  "images",
  "videos",
  "audio",
  "documents",
  "presentations",
  "web",
  "spreadsheets",
  "code",
  "other",
];

export type LibraryFilterTranslationKey =
  | "files.type.all"
  | "files.type.images"
  | "files.type.documents"
  | "files.type.spreadsheets"
  | "files.type.code"
  | "files.type.other";

const IMAGE_EXTENSIONS = new Set(["avif", "gif", "heic", "jpeg", "jpg", "png", "svg", "webp"]);
const VIDEO_EXTENSIONS = new Set(["avi", "mkv", "mov", "mp4", "webm"]);
const AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "wav"]);
const PRESENTATION_EXTENSIONS = new Set(["key", "odp", "ppt", "pptx"]);
const WEB_EXTENSIONS = new Set(["htm", "html"]);
const SPREADSHEET_EXTENSIONS = new Set(["csv", "numbers", "ods", "tsv", "xls", "xlsx"]);
const CODE_EXTENSIONS = new Set([
  "bash",
  "c",
  "cc",
  "cjs",
  "conf",
  "cpp",
  "cs",
  "css",
  "env",
  "go",
  "ini",
  "java",
  "js",
  "json",
  "jsx",
  "kt",
  "log",
  "mjs",
  "php",
  "py",
  "rb",
  "rs",
  "scss",
  "sh",
  "sql",
  "swift",
  "toml",
  "ts",
  "tsx",
  "vue",
  "xml",
  "yaml",
  "yml",
  "zsh",
]);
const DOCUMENT_EXTENSIONS = new Set(["doc", "docx", "markdown", "md", "odt", "pdf", "rtf", "txt"]);
const DECK_NAME_RE = /(?:^|[-_\s.])(deck|slide|slides|ppt|presentation)(?:[-_\s.]|$)/i;

const SPREADSHEET_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function fileExtension(name: string): string {
  const clean = name.trim();
  const dot = clean.lastIndexOf(".");
  return dot > 0 ? clean.slice(dot + 1).toLocaleLowerCase() : "";
}

export function classifyLibraryAsset(
  file: Pick<LoomAttachmentSummaryLike, "name" | "kind" | "mimeType" | "previewKind">,
): LibraryAssetCategory {
  const ext = fileExtension(file.name);
  const mime = file.mimeType.toLocaleLowerCase();

  if (
    file.kind === "image" ||
    file.previewKind === "image" ||
    mime.startsWith("image/") ||
    IMAGE_EXTENSIONS.has(ext)
  ) {
    return "images";
  }
  if (
    mime.startsWith("video/") ||
    VIDEO_EXTENSIONS.has(ext) ||
    /\.(?:timeline|video-edit|storyboard)\.json$/i.test(file.name)
  ) {
    return "videos";
  }
  if (mime.startsWith("audio/") || AUDIO_EXTENSIONS.has(ext)) return "audio";
  if (PRESENTATION_EXTENSIONS.has(ext) || /\.ppt\.html$/i.test(file.name)) return "presentations";
  if (WEB_EXTENSIONS.has(ext) || mime === "text/html") {
    return DECK_NAME_RE.test(file.name) ? "presentations" : "web";
  }
  if (SPREADSHEET_EXTENSIONS.has(ext) || mime === SPREADSHEET_MIME) return "spreadsheets";
  if (/\.(?:reasoning|sketch)\.json$/i.test(file.name)) return "documents";
  if (CODE_EXTENSIONS.has(ext) || mime === "application/json") return "code";
  if (DOCUMENT_EXTENSIONS.has(ext) || file.previewKind === "pdf") return "documents";
  if (mime.startsWith("text/")) return "documents";
  return "other";
}

export function libraryAssetCounts(
  files: readonly Pick<LoomAttachmentSummaryLike, "name" | "kind" | "mimeType" | "previewKind">[],
): Record<LibraryAssetFilter, number> {
  const counts: Record<LibraryAssetFilter, number> = {
    all: files.length,
    images: 0,
    videos: 0,
    audio: 0,
    documents: 0,
    presentations: 0,
    web: 0,
    spreadsheets: 0,
    code: 0,
    other: 0,
  };
  for (const file of files) counts[classifyLibraryAsset(file)] += 1;
  return counts;
}

export function libraryAssetFilterLabel(
  filter: LibraryAssetFilter,
  locale: string,
  translate?: (key: LibraryFilterTranslationKey) => string,
): string {
  const isZh = locale.toLocaleLowerCase().startsWith("zh");
  switch (filter) {
    case "all":
      return translate ? translate("files.type.all") : isZh ? "全部" : "All";
    case "images":
      return translate ? translate("files.type.images") : isZh ? "图片" : "Images";
    case "videos":
      return isZh ? "视频" : "Videos";
    case "audio":
      return isZh ? "音频" : "Audio";
    case "documents":
      return translate ? translate("files.type.documents") : isZh ? "文档" : "Documents";
    case "presentations":
      return isZh ? "演示" : "Slides";
    case "web":
      return isZh ? "网页" : "Web";
    case "spreadsheets":
      return translate ? translate("files.type.spreadsheets") : isZh ? "表格" : "Spreadsheets";
    case "code":
      return translate ? translate("files.type.code") : isZh ? "代码" : "Code";
    case "other":
      return translate ? translate("files.type.other") : isZh ? "其他" : "Other";
  }
}

export function isPdfAsset(
  file: Pick<LoomStoredFileRow, "name" | "mimeType" | "previewKind">,
): boolean {
  return (
    file.previewKind === "pdf" ||
    file.mimeType.toLocaleLowerCase() === "application/pdf" ||
    fileExtension(file.name) === "pdf"
  );
}

/** Places items one by one into the shortest column, preserving newest-first top-row order. */
export function distributeMasonryColumns<T>(
  items: readonly T[],
  columnCount: number,
  estimateHeight: (item: T) => number,
): T[][] {
  const count = Math.max(1, Math.floor(columnCount));
  const columns: T[][] = Array.from({ length: count }, () => []);
  const heights = new Array<number>(count).fill(0);
  const CARD_GAP = 10;

  for (const item of items) {
    let shortestIndex = 0;
    let shortestHeight = heights[0] ?? 0;
    for (let i = 1; i < count; i += 1) {
      const h = heights[i] ?? 0;
      if (h < shortestHeight) {
        shortestHeight = h;
        shortestIndex = i;
      }
    }
    columns[shortestIndex]?.push(item);
    heights[shortestIndex] = shortestHeight + Math.max(80, estimateHeight(item)) + CARD_GAP;
  }

  return columns;
}

export function estimateLibraryCardHeight(
  file: Pick<LoomStoredFileRow, "name" | "mimeType" | "previewKind">,
  category: LibraryAssetCategory,
): number {
  switch (category) {
    case "images":
      return 280;
    case "videos":
      return 214;
    case "audio":
      return 152;
    case "documents":
      return isPdfAsset(file) ? 206 : 196;
    case "presentations":
      return 196;
    case "web":
      return 208;
    case "spreadsheets":
      return 198;
    case "code":
      return 202;
    case "other":
      return 120;
  }
}

export type LoomLibraryCardPreview<TCodeTokenType extends string = string> =
  | {
      readonly kind: "prose";
      readonly title?: string | undefined;
      readonly lines: readonly string[];
      readonly isScript: boolean;
    }
  | {
      readonly kind: "code";
      readonly language: string | null;
      readonly lines: readonly LoomCodeLine<TCodeTokenType>[];
      readonly rawLines: readonly string[];
      readonly totalLines: number;
    }
  | {
      readonly kind: "table";
      readonly sheetName?: string | undefined;
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
      readonly totalRows: number;
      readonly totalCols: number;
    }
  | {
      readonly kind: "pdf";
      readonly pageCount?: number | undefined;
      readonly title?: string | undefined;
    }
  | {
      readonly kind: "web";
      readonly html: string;
      readonly title?: string | undefined;
    }
  | {
      readonly kind: "presentation";
      readonly title?: string | undefined;
      readonly html?: string | undefined;
    };

const MAX_TEXT_PREVIEW_BYTES = 128 * 1024;
const MAX_TABLE_HTML_BYTES = 256 * 1024;
const MAX_SPREADSHEET_BYTES = 2 * 1024 * 1024;
const MAX_PDF_BYTES = 4 * 1024 * 1024;

const MAX_PROSE_LINES = 5;
const MAX_CODE_LINES = 7;
const MAX_TABLE_COLS = 4;
const MAX_TABLE_ROWS = 5;
const MAX_CELL_CHARS = 24;
const MAX_LINE_CHARS = 96;

const SCRIPT_RE =
  /(?:^|\n)\s*(?:#{1,4}\s*(?:分镜|镜头|场次|脚本|剧本|口播|台词|旁白|SCENE|SHOT)|(?:INT\.|EXT\.|SHOT\s*\d+|镜头\s*\d+)|【(?:画面|旁白|音效|字幕|镜头)】)/im;

export function isScriptDocument(name: string, text: string): boolean {
  if (/(?:script|storyboard|screenplay|分镜|脚本|剧本|口播)/i.test(name)) return true;
  return SCRIPT_RE.test(text.slice(0, 4096));
}

function truncateText(value: string, maxChars: number): string {
  const compact = value.trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 1)}…`;
}

function normalizeProseLine(raw: string): string {
  return raw
    .trim()
    .replace(/^[-*+]\s+/, "· ")
    .replace(/^>\s+/, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .trim();
}

export function parseProsePreview(
  name: string,
  text: string,
): Extract<LoomLibraryCardPreview, { kind: "prose" }> | null {
  const stripped = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  const rawLines = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (rawLines.length === 0) return null;

  let title: string | undefined;
  let bodyStart = 0;
  const first = rawLines[0] ?? "";
  if (/^#{1,6}\s+/.test(first)) {
    const heading = normalizeProseLine(first.replace(/^#{1,6}\s+/, ""));
    if (heading) title = truncateText(heading, MAX_LINE_CHARS);
    bodyStart = 1;
  }

  const lines = rawLines
    .slice(bodyStart)
    .map(normalizeProseLine)
    .filter((line) => line.length > 0)
    .map((line) => truncateText(line, MAX_LINE_CHARS))
    .slice(0, MAX_PROSE_LINES);

  if (!title && lines.length === 0) return null;
  return {
    kind: "prose",
    title,
    lines,
    isScript: isScriptDocument(name, text),
  };
}

function defaultCodeLanguageFromName(name: string): string {
  const ext = fileExtension(name);
  return ext || "plain";
}

export interface ParseCodePreviewOptions<
  TCodeTokenType extends string = string,
  TLanguage extends string = string,
> {
  resolveLanguage?: (name: string) => TLanguage;
  highlightLines?: (
    code: string,
    language: TLanguage,
  ) => Promise<readonly LoomCodeLine<TCodeTokenType>[] | undefined>;
}

export async function parseCodePreviewWith<
  TCodeTokenType extends string = string,
  TLanguage extends string = string,
>(
  name: string,
  text: string,
  options?: ParseCodePreviewOptions<TCodeTokenType, TLanguage>,
): Promise<Extract<LoomLibraryCardPreview<TCodeTokenType>, { kind: "code" }> | null> {
  const allLines = text.split(/\r?\n/);
  const trimmedLines = allLines
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  if (trimmedLines.length === 0) return null;

  const snippetLines = trimmedLines
    .slice(0, MAX_CODE_LINES)
    .map((line) => truncateText(line, MAX_LINE_CHARS));
  const snippet = snippetLines.join("\n");
  const lang = options?.resolveLanguage
    ? options.resolveLanguage(name)
    : (defaultCodeLanguageFromName(name) as TLanguage);
  const highlighted = options?.highlightLines
    ? await options.highlightLines(snippet, lang).catch(() => undefined)
    : undefined;
  const lines: LoomCodeLine<TCodeTokenType>[] =
    highlighted && highlighted.length > 0
      ? highlighted.slice(0, MAX_CODE_LINES)
      : snippetLines.map((line) => [{ text: line }]);

  return {
    kind: "code",
    language: lang === "plain" ? fileExtension(name).toUpperCase() || null : lang.toUpperCase(),
    lines,
    rawLines: snippetLines,
    totalLines: allLines.length,
  };
}

function splitDelimitedRow(line: string, delimiter: string): string[] {
  if (delimiter === "\t") return line.split("\t").map((cell) => cell.trim());
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

export function buildTablePreview(
  rawRows: readonly (readonly string[])[],
  sheetName?: string,
  totalRowsHint?: number,
  totalColsHint?: number,
): Extract<LoomLibraryCardPreview, { kind: "table" }> | null {
  const nonEmpty = rawRows.filter((row) => row.some((cell) => cell.trim().length > 0));
  if (nonEmpty.length === 0) return null;

  const sliced = nonEmpty.slice(0, MAX_TABLE_ROWS);
  const maxRowCols = Math.max(...sliced.map((row) => row.length));
  const activeCols: number[] = [];
  for (let col = 0; col < maxRowCols && activeCols.length < MAX_TABLE_COLS; col += 1) {
    if (sliced.some((row) => (row[col] ?? "").trim().length > 0)) activeCols.push(col);
  }
  if (activeCols.length === 0) return null;

  const formatted = sliced.map((row) =>
    activeCols.map((col) => truncateText(row[col] ?? "", MAX_CELL_CHARS) || "—"),
  );
  const totalRows = totalRowsHint ?? nonEmpty.length;
  const totalCols = totalColsHint ?? maxRowCols;

  if (formatted.length === 1) {
    return {
      kind: "table",
      sheetName,
      headers: [],
      rows: formatted,
      totalRows,
      totalCols,
    };
  }

  return {
    kind: "table",
    sheetName,
    headers: formatted[0] ?? [],
    rows: formatted.slice(1),
    totalRows,
    totalCols,
  };
}

export function parseDelimitedPreview(
  text: string,
  delimiter: string,
): Extract<LoomLibraryCardPreview, { kind: "table" }> | null {
  const allLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (allLines.length === 0) return null;
  const parsed = allLines
    .slice(0, MAX_TABLE_ROWS)
    .map((line) => splitDelimitedRow(line, delimiter));
  const totalCols = Math.max(...parsed.map((r) => r.length));
  return buildTablePreview(parsed, undefined, allLines.length, totalCols);
}

export function extractPdfPreview(
  bytes: Uint8Array,
): Extract<LoomLibraryCardPreview, { kind: "pdf" }> {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  const tailStart = Math.max(0, bytes.length - 65536);
  const tail = tailStart > 0 ? new TextDecoder("latin1").decode(bytes.subarray(tailStart)) : head;
  const combined = `${head}\n${tail}`;

  let pageCount: number | undefined;
  const counts = [...combined.matchAll(/\/Type\s*\/Pages\b[^]*?\/Count\s+(\d+)/g)]
    .map((match) => Number(match[1]))
    .filter((count) => Number.isFinite(count) && count > 0);
  if (counts.length > 0) {
    pageCount = Math.max(...counts);
  } else {
    const fallbackPages = combined.match(/\/Type\s*\/Page\b(?!s)/g);
    if (fallbackPages && fallbackPages.length > 0) pageCount = fallbackPages.length;
  }

  let title: string | undefined;
  const titleMatch = /\/Title\s*\(([^()\\]{1,120})\)/.exec(combined);
  if (titleMatch?.[1]) {
    const clean = titleMatch[1].trim();
    if (clean && !/^Untitled$/i.test(clean)) title = clean;
  }

  return { kind: "pdf", pageCount, title };
}

export function parseWebPreview(html: string): Extract<LoomLibraryCardPreview, { kind: "web" }> {
  const titleMatch = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(html);
  const title = titleMatch?.[1]?.trim() || undefined;
  return { kind: "web", html, title };
}

/** Deterministic 28-bar waveform heights in [22, 92] percent based on file ID. */
export function audioWaveformBars(fileId: string, barCount = 28): number[] {
  let seed = 2166136261;
  for (let i = 0; i < fileId.length; i += 1) {
    seed ^= fileId.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const raw = (seed >>> 0) % 1000;
    const envelope = Math.sin(((i + 0.5) / barCount) * Math.PI);
    const height = Math.round(22 + (raw / 999) * 52 * (0.45 + 0.55 * envelope));
    bars.push(Math.min(94, Math.max(20, height)));
  }
  return bars;
}

export function formatMediaDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function fileStemName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function parseReasoningCardProsePreview(
  name: string,
  raw: string,
): Extract<LoomLibraryCardPreview, { kind: "prose" }> | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const title =
      typeof parsed.title === "string" && parsed.title.trim()
        ? parsed.title.trim()
        : fileStemName(name);
    const md = typeof parsed.aiContextMarkdown === "string" ? parsed.aiContextMarkdown : "";
    const lines = md
      .split(/\r?\n/)
      .map(normalizeProseLine)
      .filter((line) => line.length > 0)
      .map((line) => truncateText(line, MAX_LINE_CHARS))
      .slice(0, MAX_PROSE_LINES);
    if (lines.length === 0) {
      lines.push("推演白板（暂无文字摘要）");
    }
    return { kind: "prose", title, lines, isScript: false };
  } catch {
    return null;
  }
}

function parseStoryboardCardProsePreview(
  name: string,
  raw: string,
): Extract<LoomLibraryCardPreview, { kind: "prose" }> | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!Array.isArray(parsed.shots)) return null;
    const shots = parsed.shots.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
    );
    const lines = shots.slice(0, MAX_PROSE_LINES).map((shot, idx) => {
      const desc = typeof shot.description === "string" ? shot.description.trim() : "";
      return truncateText(`${idx + 1}. ${desc || "镜头描述待补充"}`, MAX_LINE_CHARS);
    });
    if (lines.length === 0) {
      lines.push("分镜脚本（暂无镜头）");
    }
    return {
      kind: "prose",
      title: `${fileStemName(name)} (${shots.length} 镜)`,
      lines,
      isScript: true,
    };
  } catch {
    return null;
  }
}

export interface LoadLibraryCardPreviewAdapters<
  TCodeTokenType extends string = string,
  TLanguage extends string = string,
> extends ParseCodePreviewOptions<TCodeTokenType, TLanguage> {
  parseWorkbook?: (bytes: Uint8Array) => LoomParsedWorkbook;
  fetchFn?: typeof fetch;
}

export async function loadLibraryCardPreviewWith<
  TCodeTokenType extends string = string,
  TLanguage extends string = string,
>(
  file: LoomStoredFileRow,
  adapters?: LoadLibraryCardPreviewAdapters<TCodeTokenType, TLanguage>,
): Promise<LoomLibraryCardPreview<TCodeTokenType> | null> {
  if (file.status !== "available" || !file.previewUrl) return null;
  const category = classifyLibraryAsset(file);
  if (
    category === "images" ||
    category === "videos" ||
    category === "audio" ||
    category === "other"
  ) {
    return null;
  }

  const ext = fileExtension(file.name);
  const fetchImpl = adapters?.fetchFn ?? fetch;

  try {
    if (category === "documents" && /\.(?:reasoning|sketch)\.json$/i.test(file.name)) {
      if (file.size > MAX_TEXT_PREVIEW_BYTES) return null;
      const res = await fetchImpl(file.previewUrl);
      if (!res.ok) return null;
      return parseReasoningCardProsePreview(file.name, await res.text());
    }

    if (category === "documents" && /\.storyboard\.json$/i.test(file.name)) {
      if (file.size > MAX_TEXT_PREVIEW_BYTES) return null;
      const res = await fetchImpl(file.previewUrl);
      if (!res.ok) return null;
      return parseStoryboardCardProsePreview(file.name, await res.text());
    }

    if (category === "documents" && isPdfAsset(file)) {
      if (file.size > MAX_PDF_BYTES) return null;
      const res = await fetchImpl(file.previewUrl);
      if (!res.ok) return null;
      return extractPdfPreview(new Uint8Array(await res.arrayBuffer()));
    }

    if (category === "spreadsheets") {
      if (
        (ext === "xlsx" || file.mimeType.toLocaleLowerCase() === SPREADSHEET_MIME) &&
        adapters?.parseWorkbook
      ) {
        if (file.size > MAX_SPREADSHEET_BYTES) return null;
        const res = await fetchImpl(file.previewUrl);
        if (!res.ok) return null;
        const workbook = adapters.parseWorkbook(new Uint8Array(await res.arrayBuffer()));
        const sheet = workbook.sheets.find((candidate) => candidate.rows.length > 0);
        if (!sheet) return null;
        const maxCols = Math.max(...sheet.rows.map((r) => r.length));
        return buildTablePreview(sheet.rows, sheet.name, sheet.rows.length, maxCols);
      }
      if (ext === "csv" || ext === "tsv") {
        if (file.size > MAX_TABLE_HTML_BYTES) return null;
        const res = await fetchImpl(file.previewUrl);
        if (!res.ok) return null;
        return parseDelimitedPreview(await res.text(), ext === "tsv" ? "\t" : ",");
      }
      return null;
    }

    if (category === "web") {
      if (file.size > MAX_TABLE_HTML_BYTES) return null;
      const res = await fetchImpl(file.previewUrl);
      if (!res.ok) return null;
      return parseWebPreview(await res.text());
    }

    if (category === "presentations") {
      if (WEB_EXTENSIONS.has(ext) && file.size <= MAX_TABLE_HTML_BYTES) {
        const res = await fetchImpl(file.previewUrl);
        if (!res.ok) return null;
        const web = parseWebPreview(await res.text());
        return { kind: "presentation", title: web.title, html: web.html };
      }
      return { kind: "presentation" };
    }

    if (category === "documents") {
      if (!["md", "markdown", "txt", "rtf"].includes(ext) && !file.mimeType.startsWith("text/"))
        return null;
      if (file.size > MAX_TEXT_PREVIEW_BYTES) return null;
      const res = await fetchImpl(file.previewUrl);
      if (!res.ok) return null;
      return parseProsePreview(file.name, await res.text());
    }

    if (category === "code") {
      if (file.size > MAX_TEXT_PREVIEW_BYTES) return null;
      const res = await fetchImpl(file.previewUrl);
      if (!res.ok) return null;
      return parseCodePreviewWith(file.name, await res.text(), adapters);
    }

    return null;
  } catch {
    return null;
  }
}
