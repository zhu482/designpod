export type ImportableCanvasModality =
  | "image"
  | "video"
  | "page"
  | "text"
  | "pdf"
  | "audio"
  | "table"
  | "figma";

export interface CanvasTableSheet {
  name: string;
  columns: string[];
  rows: string[][];
  totalRows?: number;
  truncated?: boolean;
}

export interface CanvasTableData {
  columns: string[];
  rows: string[][];
  totalRows?: number;
  truncated?: boolean;
  sheets?: CanvasTableSheet[];
  activeSheetIndex?: number;
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "aac", "flac"]);
const PAGE_EXTS = new Set(["html", "htm"]);
const DELIMITED_EXTS = new Set(["csv", "tsv"]);
const BINARY_SPREADSHEET_EXTS = new Set(["xlsx", "xlsm", "xls"]);
const WORD_EXTS = new Set(["docx", "doc", "rtf"]);
const FIGMA_EXTS = new Set(["fig", "jam", "deck"]);
const PLAIN_TEXT_EXTS = new Set(["md", "markdown", "txt", "log"]);
const CODE_EXT_TO_LANG: Record<string, string> = {
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  py: "python",
  css: "css",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  xml: "xml",
};

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XLSM_MIME = "application/vnd.ms-excel.sheet.macroenabled.12";
const XLS_MIME = "application/vnd.ms-excel";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DOC_MIME = "application/msword";
const RTF_MIMES = new Set(["application/rtf", "text/rtf"]);

const MAX_TABLE_ROWS = 2000;
const MAX_TABLE_COLS = 100;

function fileExt(fileName: string): string {
  const clean = fileName.split("?")[0]?.split("#")[0] ?? "";
  const dot = clean.lastIndexOf(".");
  return dot > 0 && dot < clean.length - 1 ? clean.slice(dot + 1).toLowerCase() : "";
}

function normalizeMime(mimeType: string): string {
  return (mimeType || "").toLowerCase().split(";")[0]?.trim() ?? "";
}

export function isBinarySpreadsheetFile(mimeType: string, fileName: string): boolean {
  const mime = normalizeMime(mimeType);
  const ext = fileExt(fileName);
  if (DELIMITED_EXTS.has(ext) || mime === "text/csv" || mime === "text/tab-separated-values") {
    return false;
  }
  return (
    BINARY_SPREADSHEET_EXTS.has(ext) ||
    mime === XLSX_MIME ||
    mime === XLSM_MIME ||
    mime === XLS_MIME
  );
}

export function isSpreadsheetFile(mimeType: string, fileName: string): boolean {
  const mime = normalizeMime(mimeType);
  const ext = fileExt(fileName);
  return (
    DELIMITED_EXTS.has(ext) ||
    mime === "text/csv" ||
    mime === "text/tab-separated-values" ||
    isBinarySpreadsheetFile(mimeType, fileName)
  );
}

export function isWordDocumentFile(mimeType: string, fileName: string): boolean {
  const mime = normalizeMime(mimeType);
  const ext = fileExt(fileName);
  return (
    WORD_EXTS.has(ext) ||
    mime === DOCX_MIME ||
    mime === DOC_MIME ||
    RTF_MIMES.has(mime)
  );
}

export function classifyImportableCanvasFile(
  mimeType: string,
  fileName: string,
): ImportableCanvasModality | null {
  const mime = normalizeMime(mimeType);
  const ext = fileExt(fileName);

  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) return "image";
  if (mime.startsWith("video/") || VIDEO_EXTS.has(ext)) return "video";
  if (mime.startsWith("audio/") || AUDIO_EXTS.has(ext)) return "audio";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime === "text/html" || PAGE_EXTS.has(ext)) return "page";
  if (FIGMA_EXTS.has(ext)) return "figma";
  if (isSpreadsheetFile(mimeType, fileName)) return "table";
  if (
    isWordDocumentFile(mimeType, fileName) ||
    mime === "text/markdown" ||
    mime === "text/plain" ||
    mime === "application/json" ||
    ext === "json" ||
    PLAIN_TEXT_EXTS.has(ext) ||
    Boolean(CODE_EXT_TO_LANG[ext])
  ) {
    return "text";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Binary primitives & decoders
// ---------------------------------------------------------------------------

function readUint16LE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readInt32LE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)
  );
}

function readFloat64LE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 8 > bytes.length) return Number.NaN;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return view.getFloat64(0, true);
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function isOle2Magic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 512 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function decodeTextAuto(bytes: Uint8Array, preferredCharset?: string): string {
  if (preferredCharset) {
    try {
      return new TextDecoder(preferredCharset, { fatal: false }).decode(bytes);
    } catch {
      // Fallback below
    }
  }
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Check HTML meta charset or heavy replacement char concentration
  const head = utf8.slice(0, 1024);
  const metaMatch = /charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  const metaCharset = metaMatch?.[1]?.toLowerCase() ?? "";
  const isGbMeta = metaCharset === "gbk" || metaCharset === "gb2312" || metaCharset === "gb18030";
  let replacementCount = 0;
  for (let i = 0; i < utf8.length; i += 1) {
    if (utf8.charCodeAt(i) === 0xfffd) {
      replacementCount += 1;
      if (replacementCount >= 3) break;
    }
  }
  if (isGbMeta || replacementCount >= 3) {
    try {
      const gb = new TextDecoder("gb18030", { fatal: false }).decode(bytes);
      let gbBad = 0;
      for (let i = 0; i < gb.length; i += 1) {
        if (gb.charCodeAt(i) === 0xfffd) {
          gbBad += 1;
          if (gbBad >= replacementCount && replacementCount > 0) break;
        }
      }
      if (isGbMeta || gbBad < replacementCount) {
        return gb;
      }
    } catch {
      // Ignore if environment lacks gb18030
    }
  }
  return utf8;
}

function decodeUtf16Le(bytes: Uint8Array, offset: number, charCount: number): string {
  const safeBytes = Math.min(charCount * 2, Math.max(0, bytes.length - offset));
  const aligned = safeBytes - (safeBytes % 2);
  if (aligned <= 0) return "";
  return new TextDecoder("utf-16le", { fatal: false }).decode(
    bytes.subarray(offset, offset + aligned),
  );
}

function decodeCp1252(bytes: Uint8Array, offset: number, charCount: number): string {
  const end = Math.min(bytes.length, offset + charCount);
  if (end <= offset) return "";
  try {
    return new TextDecoder("windows-1252", { fatal: false }).decode(bytes.subarray(offset, end));
  } catch {
    return new TextDecoder("latin1", { fatal: false }).decode(bytes.subarray(offset, end));
  }
}

// ---------------------------------------------------------------------------
// ZIP reader (stored & deflate-raw)
// ---------------------------------------------------------------------------

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const stream = new Blob([new Uint8Array(compressed)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function normalizeZipPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
}

async function listAndReadZip(
  zipBytes: Uint8Array,
): Promise<{
  entries: string[];
  readEntry: (targetPath: string) => Promise<Uint8Array | null>;
}> {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  type ZipRecord = { name: string; method: number; compSize: number; localOffset: number; dataStart?: number };
  const records = new Map<string, ZipRecord>();

  let eocdOffset = -1;
  const minSearch = Math.max(0, zipBytes.length - 65557);
  for (let i = zipBytes.length - 22; i >= minSearch; i -= 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x05 &&
      zipBytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset !== -1) {
    const cdSize = readUint32LE(zipBytes, eocdOffset + 12);
    const cdOffset = readUint32LE(zipBytes, eocdOffset + 16);
    const cdEnd = Math.min(zipBytes.length, cdOffset + cdSize);
    let cursor = cdOffset;
    while (cursor + 46 <= cdEnd) {
      if (readUint32LE(zipBytes, cursor) !== 0x02014b50) break;
      const method = readUint16LE(zipBytes, cursor + 10);
      const compSize = readUint32LE(zipBytes, cursor + 20);
      const nameLen = readUint16LE(zipBytes, cursor + 28);
      const extraLen = readUint16LE(zipBytes, cursor + 30);
      const commentLen = readUint16LE(zipBytes, cursor + 32);
      const localOffset = readUint32LE(zipBytes, cursor + 42);
      const entryName = decoder.decode(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen));
      records.set(normalizeZipPath(entryName), {
        name: entryName,
        method,
        compSize,
        localOffset,
      });
      cursor += 46 + nameLen + extraLen + commentLen;
    }
  }

  if (records.size === 0) {
    let offset = 0;
    while (offset + 30 <= zipBytes.length) {
      if (readUint32LE(zipBytes, offset) !== 0x04034b50) break;
      const method = readUint16LE(zipBytes, offset + 8);
      const compSize = readUint32LE(zipBytes, offset + 18);
      const nameLen = readUint16LE(zipBytes, offset + 26);
      const extraLen = readUint16LE(zipBytes, offset + 28);
      const dataStart = offset + 30 + nameLen + extraLen;
      const entryName = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
      records.set(normalizeZipPath(entryName), {
        name: entryName,
        method,
        compSize,
        localOffset: offset,
        dataStart,
      });
      if (compSize === 0) break;
      offset = dataStart + compSize;
    }
  }

  const readEntry = async (targetPath: string): Promise<Uint8Array | null> => {
    const rec = records.get(normalizeZipPath(targetPath));
    if (!rec) return null;
    let dataStart = rec.dataStart;
    if (dataStart === undefined) {
      if (rec.localOffset + 30 > zipBytes.length) return null;
      if (readUint32LE(zipBytes, rec.localOffset) !== 0x04034b50) return null;
      const lNameLen = readUint16LE(zipBytes, rec.localOffset + 26);
      const lExtraLen = readUint16LE(zipBytes, rec.localOffset + 28);
      dataStart = rec.localOffset + 30 + lNameLen + lExtraLen;
    }
    const slice = zipBytes.subarray(dataStart, Math.min(zipBytes.length, dataStart + rec.compSize));
    if (rec.method === 0) return slice;
    if (rec.method === 8) return inflateRawBytes(slice);
    return null;
  };

  return {
    entries: Array.from(records.values()).map((r) => r.name),
    readEntry,
  };
}

// ---------------------------------------------------------------------------
// OLE2 Compound File Binary (CFBF) reader
// ---------------------------------------------------------------------------

const OLE_FREESECT = 0xffffffff;
const OLE_ENDOFCHAIN = 0xfffffffe;
const OLE_FATSECT = 0xfffffffd;
const OLE_DIFSECT = 0xfffffffc;

function readOle2Streams(bytes: Uint8Array): Map<string, Uint8Array> {
  const streams = new Map<string, Uint8Array>();
  if (!isOle2Magic(bytes)) return streams;

  const sectorShift = readUint16LE(bytes, 30);
  const miniSectorShift = readUint16LE(bytes, 32);
  if (sectorShift < 7 || sectorShift > 16 || miniSectorShift < 3 || miniSectorShift > sectorShift) {
    return streams;
  }
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const totalSectors = Math.floor((bytes.length - 512) / sectorSize);
  if (totalSectors <= 0) return streams;

  const fatSectorCount = readUint32LE(bytes, 44);
  const firstDirSector = readUint32LE(bytes, 48);
  const miniStreamCutoff = readUint32LE(bytes, 56) || 4096;
  const firstMiniFatSector = readUint32LE(bytes, 60);
  const miniFatSectorCount = readUint32LE(bytes, 64);
  const firstDifatSector = readUint32LE(bytes, 68);
  const difatSectorCount = readUint32LE(bytes, 72);

  const sectorOffset = (secId: number): number => 512 + secId * sectorSize;

  // Collect FAT sector IDs from header DIFAT (109 entries) + DIFAT chain
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109 && fatSectorIds.length < fatSectorCount; i += 1) {
    const secId = readUint32LE(bytes, 76 + i * 4);
    if (secId === OLE_FREESECT || secId >= OLE_DIFSECT) break;
    fatSectorIds.push(secId);
  }

  let difatSec = firstDifatSector;
  let difatSteps = 0;
  const maxDifatSteps = Math.min(difatSectorCount + 2, totalSectors + 2);
  while (
    fatSectorIds.length < fatSectorCount &&
    difatSec < OLE_DIFSECT &&
    difatSec < totalSectors &&
    difatSteps < maxDifatSteps
  ) {
    difatSteps += 1;
    const off = sectorOffset(difatSec);
    if (off + sectorSize > bytes.length) break;
    const entriesInSector = Math.floor(sectorSize / 4) - 1;
    for (let i = 0; i < entriesInSector && fatSectorIds.length < fatSectorCount; i += 1) {
      const secId = readUint32LE(bytes, off + i * 4);
      if (secId !== OLE_FREESECT && secId < OLE_DIFSECT) {
        fatSectorIds.push(secId);
      }
    }
    difatSec = readUint32LE(bytes, off + entriesInSector * 4);
  }

  // Reconstruct FAT table
  const fat: number[] = [];
  for (const fatSecId of fatSectorIds) {
    if (fatSecId >= totalSectors) continue;
    const off = sectorOffset(fatSecId);
    if (off + sectorSize > bytes.length) break;
    const count = Math.floor(sectorSize / 4);
    for (let i = 0; i < count; i += 1) {
      fat.push(readUint32LE(bytes, off + i * 4));
    }
  }

  const readChain = (startSector: number, maxBytes?: number): Uint8Array => {
    if (startSector >= OLE_DIFSECT || startSector >= fat.length) return new Uint8Array(0);
    const chunks: Uint8Array[] = [];
    const visited = new Set<number>();
    let cur = startSector;
    let total = 0;
    const limit = maxBytes ?? totalSectors * sectorSize;
    while (cur < OLE_DIFSECT && cur < totalSectors && !visited.has(cur) && total < limit) {
      visited.add(cur);
      const off = sectorOffset(cur);
      if (off + sectorSize > bytes.length) break;
      const take = Math.min(sectorSize, limit - total);
      chunks.push(bytes.subarray(off, off + take));
      total += take;
      const next = fat[cur];
      if (next === undefined || next === OLE_ENDOFCHAIN || next === OLE_FREESECT || next === OLE_FATSECT || next === OLE_DIFSECT) {
        break;
      }
      cur = next;
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  };

  // Directory stream & MiniFAT
  const dirBytes = readChain(firstDirSector);
  if (dirBytes.length < 128) return streams;

  const miniFat: number[] = [];
  if (firstMiniFatSector < OLE_DIFSECT && miniFatSectorCount > 0) {
    const mfBytes = readChain(firstMiniFatSector, miniFatSectorCount * sectorSize);
    const count = Math.floor(mfBytes.length / 4);
    for (let i = 0; i < count; i += 1) {
      miniFat.push(readUint32LE(mfBytes, i * 4));
    }
  }

  // Root entry (index 0) owns the MiniStream container
  const rootStart = readUint32LE(dirBytes, 116);
  const rootSizeLow = readUint32LE(dirBytes, 120);
  const miniStreamBytes = rootSizeLow > 0 ? readChain(rootStart, rootSizeLow) : new Uint8Array(0);

  const readMiniChain = (startMiniSector: number, size: number): Uint8Array => {
    if (startMiniSector >= OLE_DIFSECT || miniStreamBytes.length === 0 || size <= 0) {
      return new Uint8Array(0);
    }
    const out = new Uint8Array(size);
    const visited = new Set<number>();
    let cur = startMiniSector;
    let pos = 0;
    while (cur < OLE_DIFSECT && !visited.has(cur) && pos < size) {
      visited.add(cur);
      const off = cur * miniSectorSize;
      if (off >= miniStreamBytes.length) break;
      const take = Math.min(miniSectorSize, size - pos, miniStreamBytes.length - off);
      out.set(miniStreamBytes.subarray(off, off + take), pos);
      pos += take;
      const next = miniFat[cur];
      if (next === undefined || next >= OLE_DIFSECT) break;
      cur = next;
    }
    return pos === size ? out : out.subarray(0, pos);
  };

  const entryCount = Math.floor(dirBytes.length / 128);
  for (let i = 0; i < entryCount; i += 1) {
    const base = i * 128;
    const objType = dirBytes[base + 66] ?? 0;
    if (objType !== 2) continue; // 2 = Stream object
    const nameByteLen = readUint16LE(dirBytes, base + 64);
    const charLen = Math.max(0, Math.min(31, Math.floor((nameByteLen - 2) / 2)));
    const name = decodeUtf16Le(dirBytes, base, charLen).replace(/\0+$/, "");
    if (!name) continue;
    const startSec = readUint32LE(dirBytes, base + 116);
    const size = readUint32LE(dirBytes, base + 120);
    if (size === 0) {
      streams.set(name.toLowerCase(), new Uint8Array(0));
      continue;
    }
    const data =
      size < miniStreamCutoff && miniStreamBytes.length > 0 && miniFat.length > 0
        ? readMiniChain(startSec, size)
        : readChain(startSec, size);
    streams.set(name.toLowerCase(), data);
  }

  return streams;
}

// ---------------------------------------------------------------------------
// Shared table normalization + XML/HTML utilities
// ---------------------------------------------------------------------------

function normalizeSheetGrid(grid: string[][], name: string): CanvasTableSheet | null {
  // Trim trailing all-empty rows
  let lastNonEmptyRow = grid.length - 1;
  while (lastNonEmptyRow >= 0) {
    const row = grid[lastNonEmptyRow];
    if (row && row.some((cell) => cell.trim().length > 0)) break;
    lastNonEmptyRow -= 1;
  }
  if (lastNonEmptyRow < 0) return null;

  // Trim leading all-empty rows
  let firstNonEmptyRow = 0;
  while (firstNonEmptyRow <= lastNonEmptyRow) {
    const row = grid[firstNonEmptyRow];
    if (row && row.some((cell) => cell.trim().length > 0)) break;
    firstNonEmptyRow += 1;
  }
  if (firstNonEmptyRow > lastNonEmptyRow) return null;

  const trimmedRows = grid.slice(firstNonEmptyRow, lastNonEmptyRow + 1);
  let maxCol = 0;
  for (const row of trimmedRows) {
    for (let c = row.length - 1; c >= 0; c -= 1) {
      if ((row[c] ?? "").trim().length > 0) {
        if (c + 1 > maxCol) maxCol = c + 1;
        break;
      }
    }
  }
  if (maxCol === 0) return null;
  const colCount = Math.min(maxCol, MAX_TABLE_COLS);

  const rawHeader = trimmedRows[0] ?? [];
  const columns = Array.from({ length: colCount }, (_, idx) => {
    const v = (rawHeader[idx] ?? "").trim();
    return v || `列 ${idx + 1}`;
  });

  const bodyRows = trimmedRows.slice(1);
  const totalRows = bodyRows.length;
  const truncated = totalRows > MAX_TABLE_ROWS;
  const rows = bodyRows.slice(0, MAX_TABLE_ROWS).map((row) =>
    Array.from({ length: colCount }, (_, idx) => (row[idx] ?? "").trim()),
  );

  return {
    name,
    columns,
    rows,
    ...(truncated ? { totalRows, truncated: true } : {}),
  };
}

function decodeXmlAndHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#([0-9]+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function getXmlAttr(attrs: string, attrName: string): string {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = re.exec(attrs);
  return decodeXmlAndHtmlEntities(match?.[1] ?? match?.[2] ?? "");
}

function formatExcelSerialDate(serial: number, date1904: boolean): string {
  if (!Number.isFinite(serial)) return String(serial);
  // Excel 1900 system has the famous 1900-02-29 leap year bug (serial 60)
  const adjustedSerial = !date1904 && serial < 60 ? serial + 1 : serial;
  const epochMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const wholeDays = Math.floor(adjustedSerial);
  const frac = adjustedSerial - wholeDays;
  const ms = epochMs + wholeDays * 86_400_000 + Math.round(frac * 86_400_000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  if (frac > 0.0001) {
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

function isExcelDateNumFmt(fmtCode: string): boolean {
  const stripped = fmtCode
    .replace(/"[^"]*"/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\./g, "")
    .toLowerCase();
  return /[ymdhs]/.test(stripped);
}

function cleanNumericString(value: number | string): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return trimmed;
    // Preserve exact display for integer / short strings, avoid float jitter on long decimals
    if (/^-?\d+(\.\d{1,6})?$/.test(trimmed)) return trimmed;
    return String(Number(num.toPrecision(12)));
  }
  if (!Number.isFinite(value)) return "";
  return String(Number(value.toPrecision(12)));
}

// ---------------------------------------------------------------------------
// CSV / TSV parser
// ---------------------------------------------------------------------------

function parseSeparatedRows(text: string, delimiter: "," | "\t"): string[][] {
  const cleanText = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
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
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleanText[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function escapeMdCell(cell: string): string {
  return cell.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function csvToMarkdownTable(text: string, delimiter: "," | "\t", title: string): string {
  const allRows = parseSeparatedRows(text, delimiter);
  if (allRows.length === 0) return "";
  const maxRows = 201;
  const sliced = allRows.slice(0, maxRows);
  const colCount = Math.max(...sliced.map((r) => r.length));
  const normalize = (r: string[]) =>
    Array.from({ length: colCount }, (_, idx) => escapeMdCell(r[idx] ?? ""));

  const header = normalize(sliced[0]!);
  const separator = Array.from({ length: colCount }, () => "---");
  const lines = [
    `# ${title}`,
    "",
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...sliced.slice(1).map((r) => `| ${normalize(r).join(" | ")} |`),
  ];
  if (allRows.length > maxRows) {
    lines.push("", `> 仅展示前 200 行（共 ${allRows.length - 1} 行数据）`);
  }
  return lines.join("\n");
}

export function parseDelimitedTableData(
  text: string,
  delimiter?: "," | "\t",
): CanvasTableData | null {
  const clean = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const chosen: "," | "\t" =
    delimiter ?? (firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",");
  const parsed = parseSeparatedRows(clean, chosen);
  if (parsed.length === 0) return null;
  const colCount = Math.min(
    MAX_TABLE_COLS,
    Math.max(...parsed.map((r) => r.length)),
  );
  if (colCount < 1) return null;
  const padRow = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] ?? "");
  const body = parsed.slice(1);
  const totalRows = body.length;
  const truncated = totalRows > MAX_TABLE_ROWS;
  return {
    columns: padRow(parsed[0]!),
    rows: body.slice(0, MAX_TABLE_ROWS).map(padRow),
    ...(truncated ? { totalRows, truncated: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// XLSX / XLSM (OOXML) parser
// ---------------------------------------------------------------------------

function columnLettersToIndex(ref: string): number {
  const match = /^([A-Za-z]+)/.exec(ref.trim());
  if (!match?.[1]) return -1;
  const letters = match[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function extractTagTextRuns(fragmentXml: string): string {
  const parts: string[] = [];
  const tRe = /<(?:[a-z0-9_]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-z0-9_]+:)?t>/gi;
  let match: RegExpExecArray | null;
  while ((match = tRe.exec(fragmentXml)) !== null) {
    parts.push(decodeXmlAndHtmlEntities(match[1] ?? ""));
  }
  return parts.join("");
}

function parseXlsxSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<(?:[a-z0-9_]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-z0-9_]+:)?si>/gi;
  let match: RegExpExecArray | null;
  while ((match = siRe.exec(xml)) !== null) {
    const inner = match[1] ?? "";
    // Prefer concatenating <r><t> or direct <t>; ignore phonetic <rPh> runs
    const withoutPhonetic = inner.replace(/<(?:[a-z0-9_]+:)?rPh\b[\s\S]*?<\/(?:[a-z0-9_]+:)?rPh>/gi, "");
    strings.push(extractTagTextRuns(withoutPhonetic));
  }
  return strings;
}

function parseXlsxDateStyles(stylesXml: string): Set<number> {
  const customDateFmtIds = new Set<number>();
  const builtInDateIds = new Set<number>([
    14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 36, 45, 46, 47, 50, 51, 52, 53, 54,
    55, 56, 57, 58,
  ]);
  const numFmtRe = /<(?:[a-z0-9_]+:)?numFmt\b([^>]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = numFmtRe.exec(stylesXml)) !== null) {
    const attrs = m[1] ?? "";
    const id = Number.parseInt(getXmlAttr(attrs, "numFmtId"), 10);
    const code = getXmlAttr(attrs, "formatCode");
    if (Number.isFinite(id) && code && isExcelDateNumFmt(code)) {
      customDateFmtIds.add(id);
    }
  }

  const dateStyleIndices = new Set<number>();
  const cellXfsMatch = /<(?:[a-z0-9_]+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?cellXfs>/i.exec(
    stylesXml,
  );
  if (cellXfsMatch?.[1]) {
    const xfRe = /<(?:[a-z0-9_]+:)?xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[a-z0-9_]+:)?xf>)/gi;
    let idx = 0;
    let xfMatch: RegExpExecArray | null;
    while ((xfMatch = xfRe.exec(cellXfsMatch[1])) !== null) {
      const attrs = xfMatch[1] ?? "";
      const numFmtId = Number.parseInt(getXmlAttr(attrs, "numFmtId"), 10);
      if (builtInDateIds.has(numFmtId) || customDateFmtIds.has(numFmtId)) {
        dateStyleIndices.add(idx);
      }
      idx += 1;
    }
  }
  return dateStyleIndices;
}

function resolveXlsxTargetPath(rawTarget: string): string {
  const cleaned = rawTarget.replace(/\\/g, "/").replace(/^\/+/, "");
  if (cleaned.startsWith("xl/")) return cleaned;
  if (cleaned.startsWith("../")) return cleaned.replace(/^(\.\.\/)+/, "");
  return `xl/${cleaned}`;
}

function parseXlsxWorksheetGrid(
  sheetXml: string,
  sharedStrings: readonly string[],
  dateStyleIndices: ReadonlySet<number>,
  date1904: boolean,
): string[][] {
  const grid: string[][] = [];
  const sheetDataMatch = /<(?:[a-z0-9_]+:)?sheetData\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?sheetData>/i.exec(
    sheetXml,
  );
  const body = sheetDataMatch?.[1] ?? sheetXml;
  const rowRe = /<(?:[a-z0-9_]+:)?row\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_]+:)?row>/gi;
  let rowMatch: RegExpExecArray | null;
  let fallbackRowIdx = 0;

  while ((rowMatch = rowRe.exec(body)) !== null) {
    const rowAttrs = rowMatch[1] ?? "";
    const rowInner = rowMatch[2] ?? "";
    const explicitRowNum = Number.parseInt(getXmlAttr(rowAttrs, "r"), 10);
    const rowIdx = Number.isFinite(explicitRowNum) && explicitRowNum > 0 ? explicitRowNum - 1 : fallbackRowIdx;
    fallbackRowIdx = rowIdx + 1;
    if (rowIdx > MAX_TABLE_ROWS + 200) continue;

    while (grid.length <= rowIdx) grid.push([]);
    const rowArr = grid[rowIdx]!;

    const cellRe =
      /<(?:[a-z0-9_]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[a-z0-9_]+:)?c>)/gi;
    let cellMatch: RegExpExecArray | null;
    let seqColIdx = 0;

    while ((cellMatch = cellRe.exec(rowInner)) !== null) {
      const cellAttrs = cellMatch[1] ?? "";
      const cellInner = cellMatch[2] ?? "";
      const refAttr = getXmlAttr(cellAttrs, "r");
      const parsedCol = refAttr ? columnLettersToIndex(refAttr) : -1;
      const colIdx = parsedCol >= 0 ? parsedCol : seqColIdx;
      seqColIdx = colIdx + 1;
      if (colIdx >= MAX_TABLE_COLS) continue;

      const cellType = getXmlAttr(cellAttrs, "t") || "n";
      const styleIdx = Number.parseInt(getXmlAttr(cellAttrs, "s"), 10);

      let valueText = "";
      if (cellType === "inlineStr") {
        const isMatch = /<(?:[a-z0-9_]+:)?is\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?is>/i.exec(cellInner);
        valueText = isMatch?.[1] ? extractTagTextRuns(isMatch[1]) : extractTagTextRuns(cellInner);
      } else {
        const vMatch = /<(?:[a-z0-9_]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?v>/i.exec(cellInner);
        const rawVal = vMatch?.[1] !== undefined ? decodeXmlAndHtmlEntities(vMatch[1]).trim() : "";

        if (cellType === "s") {
          const ssIdx = Number.parseInt(rawVal, 10);
          valueText = Number.isFinite(ssIdx) ? (sharedStrings[ssIdx] ?? "") : "";
        } else if (cellType === "b") {
          valueText = rawVal === "1" || rawVal.toLowerCase() === "true" ? "TRUE" : rawVal ? "FALSE" : "";
        } else if (cellType === "str" || cellType === "e") {
          valueText = rawVal;
        } else if (rawVal) {
          const num = Number(rawVal);
          if (
            Number.isFinite(num) &&
            Number.isFinite(styleIdx) &&
            dateStyleIndices.has(styleIdx)
          ) {
            valueText = formatExcelSerialDate(num, date1904);
          } else {
            valueText = cleanNumericString(rawVal);
          }
        }
      }

      while (rowArr.length <= colIdx) rowArr.push("");
      rowArr[colIdx] = valueText;
    }
  }

  return grid;
}

async function parseXlsxBytes(bytes: Uint8Array): Promise<CanvasTableData | null> {
  const zip = await listAndReadZip(bytes);
  const decoder = new TextDecoder("utf-8", { fatal: false });

  const workbookBytes = await zip.readEntry("xl/workbook.xml");
  const relsBytes = await zip.readEntry("xl/_rels/workbook.xml.rels");
  const sharedStringsBytes = await zip.readEntry("xl/sharedStrings.xml");
  const stylesBytes = await zip.readEntry("xl/styles.xml");

  const sharedStrings = sharedStringsBytes
    ? parseXlsxSharedStrings(decoder.decode(sharedStringsBytes))
    : [];
  const dateStyleIndices = stylesBytes
    ? parseXlsxDateStyles(decoder.decode(stylesBytes))
    : new Set<number>();

  let date1904 = false;
  const sheetSpecs: Array<{ name: string; path: string }> = [];

  if (workbookBytes) {
    const wbXml = decoder.decode(workbookBytes);
    date1904 = /\bdate1904\s*=\s*(?:"1"|"true"|'1'|'true')/i.test(wbXml);

    const relMap = new Map<string, string>();
    if (relsBytes) {
      const relsXml = decoder.decode(relsBytes);
      const relRe = /<Relationship\b([^>]*?)\/?>/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(relsXml)) !== null) {
        const attrs = rm[1] ?? "";
        const id = getXmlAttr(attrs, "Id");
        const target = getXmlAttr(attrs, "Target");
        if (id && target) {
          relMap.set(id, resolveXlsxTargetPath(target));
        }
      }
    }

    const sheetRe = /<(?:[a-z0-9_]+:)?sheet\b([^>]*?)\/?>/gi;
    let sm: RegExpExecArray | null;
    let fallbackIndex = 1;
    while ((sm = sheetRe.exec(wbXml)) !== null) {
      const attrs = sm[1] ?? "";
      const name = getXmlAttr(attrs, "name") || `Sheet${fallbackIndex}`;
      const rId = getXmlAttr(attrs, "r:id") || getXmlAttr(attrs, "id");
      const resolvedPath = (rId && relMap.get(rId)) || `xl/worksheets/sheet${fallbackIndex}.xml`;
      sheetSpecs.push({ name, path: resolvedPath });
      fallbackIndex += 1;
    }
  }

  if (sheetSpecs.length === 0) {
    const discovered = zip.entries
      .filter((entry) => /^xl\/worksheets\/[^/]+\.xml$/i.test(entry))
      .sort();
    discovered.forEach((entry, idx) => {
      sheetSpecs.push({ name: `Sheet${idx + 1}`, path: entry });
    });
  }

  const sheets: CanvasTableSheet[] = [];
  for (const spec of sheetSpecs) {
    const xmlBytes = await zip.readEntry(spec.path);
    if (!xmlBytes) continue;
    const grid = parseXlsxWorksheetGrid(
      decoder.decode(xmlBytes),
      sharedStrings,
      dateStyleIndices,
      date1904,
    );
    const normalized = normalizeSheetGrid(grid, spec.name);
    if (normalized) sheets.push(normalized);
  }

  if (sheets.length === 0) return null;
  const first = sheets[0]!;
  return {
    columns: first.columns,
    rows: first.rows,
    ...(first.truncated ? { totalRows: first.totalRows, truncated: true } : {}),
    ...(sheets.length > 1 ? { sheets, activeSheetIndex: 0 } : {}),
  };
}

// ---------------------------------------------------------------------------
// Legacy .xls (BIFF8 OLE2, SpreadsheetML XML, or HTML table) parser
// ---------------------------------------------------------------------------

function decodeRkValue(rk: number): number {
  const div100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let val: number;
  if (isInt) {
    val = rk >> 2;
  } else {
    const buf = new ArrayBuffer(8);
    const view = new DataView(buf);
    view.setUint32(4, rk & 0xfffffffc, true);
    view.setUint32(0, 0, true);
    val = view.getFloat64(0, true);
  }
  return div100 ? val / 100 : val;
}

function readBiff8ShortString(bytes: Uint8Array, offset: number, lengthByteSize: 1 | 2): { text: string; nextOffset: number } {
  if (offset + lengthByteSize >= bytes.length) return { text: "", nextOffset: bytes.length };
  const charCount =
    lengthByteSize === 1 ? (bytes[offset] ?? 0) : readUint16LE(bytes, offset);
  let pos = offset + lengthByteSize;
  const flags = bytes[pos] ?? 0;
  pos += 1;
  const isUtf16 = (flags & 0x01) !== 0;
  const byteLen = isUtf16 ? charCount * 2 : charCount;
  const text = isUtf16
    ? decodeUtf16Le(bytes, pos, charCount)
    : decodeCp1252(bytes, pos, charCount);
  return { text, nextOffset: pos + byteLen };
}

function parseBiff8Sst(
  stream: Uint8Array,
  sstOffset: number,
  sstLength: number,
): string[] {
  const chunks: Array<{ start: number; end: number }> = [
    { start: sstOffset + 8, end: Math.min(stream.length, sstOffset + sstLength) },
  ];
  let cursor = sstOffset + sstLength;
  while (cursor + 4 <= stream.length) {
    const recType = readUint16LE(stream, cursor);
    const recLen = readUint16LE(stream, cursor + 2);
    if (recType !== 0x003c) break; // CONTINUE
    const dataStart = cursor + 4;
    const dataEnd = Math.min(stream.length, dataStart + recLen);
    chunks.push({ start: dataStart, end: dataEnd });
    cursor = dataEnd;
  }

  let chunkIdx = 0;
  let pos = chunks[0]?.start ?? 0;
  const hasBytes = (n: number): boolean => {
    while (chunkIdx < chunks.length && pos >= chunks[chunkIdx]!.end) {
      chunkIdx += 1;
      if (chunkIdx < chunks.length) pos = chunks[chunkIdx]!.start;
    }
    if (chunkIdx >= chunks.length) return false;
    return chunks[chunkIdx]!.end - pos >= n;
  };
  const readU8 = (): number => {
    if (!hasBytes(1)) return 0;
    const v = stream[pos] ?? 0;
    pos += 1;
    return v;
  };
  const readU16 = (): number => {
    if (hasBytes(2)) {
      const v = readUint16LE(stream, pos);
      pos += 2;
      return v;
    }
    const lo = readU8();
    const hi = readU8();
    return lo | (hi << 8);
  };
  const readU32 = (): number => {
    const lo = readU16();
    const hi = readU16();
    return (lo | (hi << 16)) >>> 0;
  };

  const readCharsAcrossContinue = (charCount: number, initialUtf16: boolean): string => {
    let remaining = charCount;
    let utf16 = initialUtf16;
    const parts: string[] = [];
    while (remaining > 0) {
      if (chunkIdx >= chunks.length) break;
      const curChunk = chunks[chunkIdx]!;
      if (pos >= curChunk.end) {
        chunkIdx += 1;
        if (chunkIdx >= chunks.length) break;
        pos = chunks[chunkIdx]!.start;
        // Every CONTINUE splitting string characters starts with 1-byte option flag!
        const contFlags = stream[pos] ?? 0;
        pos += 1;
        utf16 = (contFlags & 0x01) !== 0;
      }
      const availBytes = chunks[chunkIdx]!.end - pos;
      const bytesPerChar = utf16 ? 2 : 1;
      const takeChars = Math.min(remaining, Math.floor(availBytes / bytesPerChar));
      if (takeChars <= 0) break;
      parts.push(
        utf16
          ? decodeUtf16Le(stream, pos, takeChars)
          : decodeCp1252(stream, pos, takeChars),
      );
      pos += takeChars * bytesPerChar;
      remaining -= takeChars;
    }
    return parts.join("");
  };

  const skipExtraBytes = (byteCount: number) => {
    let left = byteCount;
    while (left > 0 && chunkIdx < chunks.length) {
      const curChunk = chunks[chunkIdx]!;
      if (pos >= curChunk.end) {
        chunkIdx += 1;
        if (chunkIdx >= chunks.length) break;
        pos = chunks[chunkIdx]!.start;
      }
      const take = Math.min(left, chunks[chunkIdx]!.end - pos);
      pos += take;
      left -= take;
    }
  };

  const uniqueCount = sstLength >= 8 ? readUint32LE(stream, sstOffset + 4) : 0;
  const result: string[] = [];
  const maxStrings = Math.min(uniqueCount, 200_000);

  for (let i = 0; i < maxStrings; i += 1) {
    if (!hasBytes(3)) break;
    const charCount = readU16();
    const flags = readU8();
    const isUtf16 = (flags & 0x01) !== 0;
    const hasExt = (flags & 0x04) !== 0;
    const hasRich = (flags & 0x08) !== 0;
    const richRunCount = hasRich ? readU16() : 0;
    const extByteSize = hasExt ? readU32() : 0;
    const text = readCharsAcrossContinue(charCount, isUtf16);
    if (richRunCount > 0) skipExtraBytes(richRunCount * 4);
    if (extByteSize > 0) skipExtraBytes(extByteSize);
    result.push(text);
  }
  return result;
}

function parseBiff8XlsBytes(bytes: Uint8Array): CanvasTableData | null {
  const oleStreams = readOle2Streams(bytes);
  const workbook = oleStreams.get("workbook") ?? oleStreams.get("book");
  if (!workbook || workbook.length < 16) return null;

  const boundSheets: Array<{ name: string; offset: number }> = [];
  let sst: string[] = [];
  let date1904 = false;

  // Globals pass
  let pos = 0;
  let globalsSubstreamStarted = false;
  while (pos + 4 <= workbook.length) {
    const opcode = readUint16LE(workbook, pos);
    const len = readUint16LE(workbook, pos + 2);
    const dataStart = pos + 4;
    if (dataStart + len > workbook.length) break;

    if (opcode === 0x0809) {
      if (globalsSubstreamStarted) break;
      globalsSubstreamStarted = true;
    } else if (opcode === 0x0022 && len >= 2) {
      date1904 = readUint16LE(workbook, dataStart) === 1;
    } else if (opcode === 0x0085 && len >= 8) {
      const sheetOffset = readUint32LE(workbook, dataStart);
      const visibility = workbook[dataStart + 4] ?? 0;
      const sheetType = workbook[dataStart + 5] ?? 0;
      const { text } = readBiff8ShortString(workbook, dataStart + 6, 1);
      if (sheetType === 0 && visibility === 0) {
        boundSheets.push({ name: text || `Sheet${boundSheets.length + 1}`, offset: sheetOffset });
      }
    } else if (opcode === 0x00fc && len >= 8) {
      sst = parseBiff8Sst(workbook, dataStart, len);
    } else if (opcode === 0x000a) {
      break;
    }
    pos = dataStart + len;
  }

  // Date formats XF map is optional; simple heuristics work if workbook lacks XF,
  // and we still record date1904 if numeric formats appear.
  void date1904;

  const sheets: CanvasTableSheet[] = [];
  for (const sheetSpec of boundSheets) {
    const grid: string[][] = [];
    let sp = sheetSpec.offset;
    let pendingFormulaCell: { row: number; col: number } | null = null;

    const setCell = (r: number, c: number, val: string) => {
      if (r < 0 || c < 0 || r > MAX_TABLE_ROWS + 200 || c >= MAX_TABLE_COLS) return;
      while (grid.length <= r) grid.push([]);
      const rowArr = grid[r]!;
      while (rowArr.length <= c) rowArr.push("");
      rowArr[c] = val;
    };

    while (sp + 4 <= workbook.length) {
      const opcode = readUint16LE(workbook, sp);
      const len = readUint16LE(workbook, sp + 2);
      const dataStart = sp + 4;
      if (dataStart + len > workbook.length) break;

      if (opcode === 0x000a) break; // EOF

      if (opcode === 0x0207 && pendingFormulaCell) {
        // STRING cached formula value
        const { text } = readBiff8ShortString(workbook, dataStart, 2);
        setCell(pendingFormulaCell.row, pendingFormulaCell.col, text);
        pendingFormulaCell = null;
      } else {
        pendingFormulaCell = null;
        if (opcode === 0x00fd && len >= 10) {
          // LABELSST
          const r = readUint16LE(workbook, dataStart);
          const c = readUint16LE(workbook, dataStart + 2);
          const sstIdx = readUint32LE(workbook, dataStart + 6);
          setCell(r, c, sst[sstIdx] ?? "");
        } else if ((opcode === 0x0204 || opcode === 0x00d6) && len >= 9) {
          // LABEL / RSTRING
          const r = readUint16LE(workbook, dataStart);
          const c = readUint16LE(workbook, dataStart + 2);
          const { text } = readBiff8ShortString(workbook, dataStart + 6, 2);
          setCell(r, c, text);
        } else if (opcode === 0x0203 && len >= 14) {
          // NUMBER
          const r = readUint16LE(workbook, dataStart);
          const c = readUint16LE(workbook, dataStart + 2);
          const num = readFloat64LE(workbook, dataStart + 6);
          setCell(r, c, cleanNumericString(num));
        } else if (opcode === 0x027e && len >= 10) {
          // RK
          const r = readUint16LE(workbook, dataStart);
          const c = readUint16LE(workbook, dataStart + 2);
          const rk = readInt32LE(workbook, dataStart + 6);
          setCell(r, c, cleanNumericString(decodeRkValue(rk)));
        } else if (opcode === 0x00bd && len >= 6) {
          // MULRK
          const r = readUint16LE(workbook, dataStart);
          const colFirst = readUint16LE(workbook, dataStart + 2);
          const colLast = readUint16LE(workbook, dataStart + len - 2);
          let off = dataStart + 4;
          for (let c = colFirst; c <= colLast && off + 6 <= dataStart + len - 2; c += 1) {
            const rk = readInt32LE(workbook, off + 2);
            setCell(r, c, cleanNumericString(decodeRkValue(rk)));
            off += 6;
          }
        } else if (opcode === 0x0205 && len >= 8) {
          // BOOLERR
          const r = readUint16LE(workbook, dataStart);
          const c = readUint16LE(workbook, dataStart + 2);
          const val = workbook[dataStart + 6] ?? 0;
          const isErr = (workbook[dataStart + 7] ?? 0) !== 0;
          if (!isErr) setCell(r, c, val ? "TRUE" : "FALSE");
        } else if (opcode === 0x0006 && len >= 20) {
          // FORMULA
          const r = readUint16LE(workbook, dataStart);
          const c = readUint16LE(workbook, dataStart + 2);
          const marker = readUint16LE(workbook, dataStart + 12);
          if (marker === 0xffff) {
            const kind = workbook[dataStart + 6] ?? 0;
            if (kind === 0) {
              pendingFormulaCell = { row: r, col: c };
            } else if (kind === 1) {
              setCell(r, c, (workbook[dataStart + 8] ?? 0) !== 0 ? "TRUE" : "FALSE");
            }
          } else {
            const num = readFloat64LE(workbook, dataStart + 6);
            setCell(r, c, cleanNumericString(num));
          }
        }
      }

      sp = dataStart + len;
    }

    const normalized = normalizeSheetGrid(grid, sheetSpec.name);
    if (normalized) sheets.push(normalized);
  }

  if (sheets.length === 0) return null;
  const first = sheets[0]!;
  return {
    columns: first.columns,
    rows: first.rows,
    ...(first.truncated ? { totalRows: first.totalRows, truncated: true } : {}),
    ...(sheets.length > 1 ? { sheets, activeSheetIndex: 0 } : {}),
  };
}

function stripHtmlCellText(html: string): string {
  return decodeXmlAndHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function parseSpreadsheetMlText(xmlText: string): CanvasTableData | null {
  const sheets: CanvasTableSheet[] = [];
  const wsRe = /<(?:[a-z0-9_]+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_]+:)?Worksheet>/gi;
  let wsMatch: RegExpExecArray | null;
  let sheetIdx = 1;

  while ((wsMatch = wsRe.exec(xmlText)) !== null) {
    const wsAttrs = wsMatch[1] ?? "";
    const wsBody = wsMatch[2] ?? "";
    const name = getXmlAttr(wsAttrs, "ss:Name") || getXmlAttr(wsAttrs, "Name") || `Sheet${sheetIdx}`;
    sheetIdx += 1;

    const grid: string[][] = [];
    const rowRe = /<(?:[a-z0-9_]+:)?Row\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?Row>/gi;
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRe.exec(wsBody)) !== null) {
      const rowBody = rowMatch[1] ?? "";
      const rowArr: string[] = [];
      let colCursor = 0;
      const cellRe = /<(?:[a-z0-9_]+:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[a-z0-9_]+:)?Cell>)/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRe.exec(rowBody)) !== null) {
        const cAttrs = cellMatch[1] ?? "";
        const cBody = cellMatch[2] ?? "";
        const ssIndex = Number.parseInt(getXmlAttr(cAttrs, "ss:Index") || getXmlAttr(cAttrs, "Index"), 10);
        if (Number.isFinite(ssIndex) && ssIndex > 0) colCursor = ssIndex - 1;
        const dataMatch = /<(?:[a-z0-9_]+:)?Data\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?Data>/i.exec(cBody);
        const val = dataMatch?.[1] !== undefined ? decodeXmlAndHtmlEntities(dataMatch[1]).trim() : "";
        while (rowArr.length <= colCursor) rowArr.push("");
        rowArr[colCursor] = val;
        colCursor += 1;
      }
      grid.push(rowArr);
    }

    const normalized = normalizeSheetGrid(grid, name);
    if (normalized) sheets.push(normalized);
  }

  if (sheets.length === 0) return null;
  const first = sheets[0]!;
  return {
    columns: first.columns,
    rows: first.rows,
    ...(first.truncated ? { totalRows: first.totalRows, truncated: true } : {}),
    ...(sheets.length > 1 ? { sheets, activeSheetIndex: 0 } : {}),
  };
}

function parseHtmlTableGrid(html: string): string[][] {
  const tableMatch = /<table\b[^>]*>([\s\S]*?)<\/table>/i.exec(html);
  const target = tableMatch?.[1] ?? html;
  const grid: string[][] = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRe.exec(target)) !== null) {
    const trInner = trMatch[1] ?? "";
    const row: string[] = [];
    const cellRe = /<(?:th|td)\b([^>]*)>([\s\S]*?)<\/(?:th|td)>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(trInner)) !== null) {
      const attrs = cellMatch[1] ?? "";
      const span = Math.max(1, Math.min(20, Number.parseInt(getXmlAttr(attrs, "colspan"), 10) || 1));
      const text = stripHtmlCellText(cellMatch[2] ?? "");
      row.push(text);
      for (let s = 1; s < span; s += 1) row.push("");
    }
    if (row.length > 0) grid.push(row);
  }
  return grid;
}

export async function parseSpreadsheetBytes(
  bytes: Uint8Array,
  fileName: string,
  mimeType = "",
): Promise<CanvasTableData | null> {
  if (bytes.length === 0) return null;
  const ext = fileExt(fileName);
  const mime = normalizeMime(mimeType);

  if (isZipMagic(bytes)) {
    return parseXlsxBytes(bytes);
  }

  if (isOle2Magic(bytes)) {
    return parseBiff8XlsBytes(bytes);
  }

  // Delimited CSV/TSV or text-based fallback (.xls exported by web apps as HTML/SpreadsheetML/TSV)
  if (DELIMITED_EXTS.has(ext) || mime === "text/csv" || mime === "text/tab-separated-values") {
    const text = decodeTextAuto(bytes);
    const delimiter: "," | "\t" | undefined =
      ext === "tsv" || mime === "text/tab-separated-values"
        ? "\t"
        : ext === "csv" || mime === "text/csv"
          ? ","
          : undefined;
    return parseDelimitedTableData(text, delimiter);
  }

  const decoded = decodeTextAuto(bytes);
  if (/<Worksheet\b/i.test(decoded) && /<Row\b/i.test(decoded)) {
    const sml = parseSpreadsheetMlText(decoded);
    if (sml) return sml;
  }
  if (/<table\b/i.test(decoded) && /<tr\b/i.test(decoded)) {
    const htmlSheet = normalizeSheetGrid(parseHtmlTableGrid(decoded), fileName.replace(/\.[^/.]+$/, "") || "Sheet1");
    if (htmlSheet) {
      return {
        columns: htmlSheet.columns,
        rows: htmlSheet.rows,
        ...(htmlSheet.truncated ? { totalRows: htmlSheet.totalRows, truncated: true } : {}),
      };
    }
  }
  return parseDelimitedTableData(decoded);
}

// ---------------------------------------------------------------------------
// DOCX / DOC / RTF Markdown extractors
// ---------------------------------------------------------------------------

function extractTopLevelBlocks(xml: string, tagNames: ReadonlySet<string>): Array<{ tag: string; xml: string }> {
  const blocks: Array<{ tag: string; xml: string }> = [];
  let cursor = 0;

  while (cursor < xml.length) {
    const openIdx = xml.indexOf("<", cursor);
    if (openIdx === -1) break;
    if (xml.startsWith("<?", openIdx) || xml.startsWith("<!--", openIdx)) {
      const closeMeta = xml.startsWith("<!--", openIdx)
        ? xml.indexOf("-->", openIdx + 4)
        : xml.indexOf("?>", openIdx + 2);
      cursor = closeMeta === -1 ? xml.length : closeMeta + (xml.startsWith("<!--", openIdx) ? 3 : 2);
      continue;
    }
    const gt = xml.indexOf(">", openIdx + 1);
    if (gt === -1) break;
    const tagHeader = xml.slice(openIdx + 1, gt);
    const selfClosing = tagHeader.endsWith("/");
    const nameMatch = /^([^\s/>]+)/.exec(tagHeader);
    const fullName = nameMatch?.[1] ?? "";
    if (!fullName || fullName.startsWith("/")) {
      cursor = gt + 1;
      continue;
    }
    if (!tagNames.has(fullName)) {
      cursor = gt + 1;
      continue;
    }
    if (selfClosing) {
      blocks.push({ tag: fullName, xml: xml.slice(openIdx, gt + 1) });
      cursor = gt + 1;
      continue;
    }

    // Match balanced nested tags of the same fullName (crucial for nested tables or paragraphs inside sdt)
    let depth = 1;
    let searchFrom = gt + 1;
    const tokenRe = new RegExp(`<(\\/?)${fullName.replace(":", "\\:")}(?:\\s[^>]*)?(\\/?)>`, "g");
    tokenRe.lastIndex = searchFrom;
    let endIdx = xml.length;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(xml)) !== null) {
      const isClose = tok[1] === "/";
      const isSelf = tok[2] === "/";
      if (isClose) {
        depth -= 1;
        if (depth === 0) {
          endIdx = tok.index + tok[0].length;
          break;
        }
      } else if (!isSelf) {
        depth += 1;
      }
    }
    blocks.push({ tag: fullName, xml: xml.slice(openIdx, endIdx) });
    cursor = endIdx;
  }

  return blocks;
}

function parseDocxNumberingFormats(numberingXml: string): Map<string, boolean> {
  // Returns numId -> isOrdered
  const abstractOrdered = new Map<string, boolean>();
  const absRe = /<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/gi;
  let am: RegExpExecArray | null;
  while ((am = absRe.exec(numberingXml)) !== null) {
    const absId = getXmlAttr(am[1] ?? "", "w:abstractNumId");
    const lvl0 = /<w:lvl\b[^>]*w:ilvl="0"[^>]*>([\s\S]*?)<\/w:lvl>/i.exec(am[2] ?? "");
    const fmt = /<w:numFmt\b[^>]*w:val="([^"]+)"/i.exec(lvl0?.[1] ?? am[2] ?? "");
    const fmtVal = (fmt?.[1] ?? "").toLowerCase();
    const isOrdered =
      fmtVal === "decimal" ||
      fmtVal === "lowerroman" ||
      fmtVal === "upperroman" ||
      fmtVal === "lowerletter" ||
      fmtVal === "upperletter";
    if (absId) abstractOrdered.set(absId, isOrdered);
  }

  const numMap = new Map<string, boolean>();
  const numRe = /<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/gi;
  let nm: RegExpExecArray | null;
  while ((nm = numRe.exec(numberingXml)) !== null) {
    const numId = getXmlAttr(nm[1] ?? "", "w:numId");
    const absRef = /<w:abstractNumId\b[^>]*w:val="([^"]+)"/i.exec(nm[2] ?? "");
    if (numId && absRef?.[1]) {
      numMap.set(numId, abstractOrdered.get(absRef[1]) ?? false);
    }
  }
  return numMap;
}

export interface ExtractedDocumentImage {
  readonly zipPath: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly alt: string;
  readonly bytes: Uint8Array;
}

export interface ExtractMarkdownOptions {
  /**
   * Optional callback to persist extracted DOCX embedded images and return a
   * renderable URL (e.g. `/api/...`). When omitted or returning null/empty,
   * images fall back to italic text placeholders `*[图片: ...]*`.
   */
  readonly resolveImageUrl?: (
    image: ExtractedDocumentImage,
  ) => Promise<string | null | undefined> | string | null | undefined;
  /** Maximum number of unique embedded images to extract (default 50). */
  readonly maxImages?: number;
}

const DOCX_WEB_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif",
};

interface DocxImageRef {
  readonly token: string;
  readonly zipPath: string;
  readonly alt: string;
}

interface DocxStylesInfo {
  readonly headingLevelByStyleId: ReadonlyMap<string, number>;
  readonly quoteStyleIds: ReadonlySet<string>;
}

interface DocxParseContext {
  readonly linkRelsMap: ReadonlyMap<string, string>;
  readonly imageRelsMap: ReadonlyMap<string, string>;
  readonly numOrderedMap: ReadonlyMap<string, boolean>;
  readonly styles: DocxStylesInfo;
  readonly imageRefs: DocxImageRef[];
}

function normalizeDocxRelTarget(target: string): string {
  const cleaned = target.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("word/")) return cleaned;
  if (cleaned.startsWith("../")) {
    return cleaned.replace(/^(?:\.\.\/)+/, "");
  }
  return `word/${cleaned.replace(/^\.\//, "")}`;
}

function headingLevelFromStyleName(raw: string): number | null {
  const val = raw.trim();
  if (!val) return null;
  if (/^(?:Heading\s*1|Title|1|标题\s*1|一级标题)$/i.test(val)) return 1;
  if (/^(?:Heading\s*2|Subtitle|2|标题\s*2|二级标题)$/i.test(val)) return 2;
  const m = /^(?:Heading\s*|标题\s*|TOC\s*Heading\s*)([1-6])$/i.exec(val);
  if (m?.[1]) return Number(m[1]);
  if (/^[1-6]$/.test(val)) return Number(val);
  if (/^三级标题$/.test(val)) return 3;
  if (/^四级标题$/.test(val)) return 4;
  return null;
}

function parseDocxStyles(stylesXml: string): DocxStylesInfo {
  const rawHeading = new Map<string, number>();
  const basedOn = new Map<string, string>();
  const quoteStyleIds = new Set<string>();

  const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = styleRe.exec(stylesXml)) !== null) {
    const attrs = sm[1] ?? "";
    const body = sm[2] ?? "";
    const styleId = getXmlAttr(attrs, "w:styleId").trim();
    if (!styleId) continue;

    const nameVal = /<w:name\b[^>]*w:val="([^"]+)"/i.exec(body)?.[1] ?? "";
    const basedVal = /<w:basedOn\b[^>]*w:val="([^"]+)"/i.exec(body)?.[1] ?? "";
    if (basedVal) basedOn.set(styleId, basedVal);

    if (/(?:quote|引用|blockquote)/i.test(styleId) || /(?:quote|引用|blockquote)/i.test(nameVal)) {
      quoteStyleIds.add(styleId);
    }

    const outlineMatch = /<w:outlineLvl\b[^>]*w:val="(\d+)"/i.exec(body);
    if (outlineMatch?.[1]) {
      const lvl = Number.parseInt(outlineMatch[1], 10);
      if (Number.isFinite(lvl) && lvl >= 0 && lvl <= 5) {
        rawHeading.set(styleId, lvl + 1);
        continue;
      }
    }

    const fromName = headingLevelFromStyleName(nameVal) ?? headingLevelFromStyleName(styleId);
    if (fromName !== null) {
      rawHeading.set(styleId, fromName);
    }
  }

  // Resolve basedOn inheritance (bounded depth to avoid cycles)
  const headingLevelByStyleId = new Map<string, number>(rawHeading);
  for (const styleId of basedOn.keys()) {
    if (headingLevelByStyleId.has(styleId)) continue;
    let cur = basedOn.get(styleId);
    let hops = 0;
    while (cur && hops < 8) {
      const inherited = headingLevelByStyleId.get(cur);
      if (inherited !== undefined) {
        headingLevelByStyleId.set(styleId, inherited);
        break;
      }
      if (quoteStyleIds.has(cur)) {
        quoteStyleIds.add(styleId);
        break;
      }
      cur = basedOn.get(cur);
      hops += 1;
    }
  }

  return { headingLevelByStyleId, quoteStyleIds };
}

function extractDocxRunInfo(
  runXml: string,
  ctx: DocxParseContext,
): { text: string; images: string[]; fontSizeHalfPt: number; isBold: boolean } {
  const images: string[] = [];
  const registerImage = (rId: string, alt: string) => {
    const zipPath = ctx.imageRelsMap.get(rId);
    if (!zipPath) return;
    const token = `LOOMDOCXIMG${ctx.imageRefs.length}TOKEN`;
    ctx.imageRefs.push({ token, zipPath, alt });
    images.push(token);
  };

  // Detect modern DrawingML images (<w:drawing> ... <a:blip r:embed="rIdX"/>)
  const drawingBlocks = extractTopLevelBlocks(runXml, new Set(["w:drawing"]));
  for (const drawing of drawingBlocks) {
    const docPrMatch = /<wp:docPr\b([^>]*)\/?>/i.exec(drawing.xml);
    const alt = docPrMatch?.[1]
      ? getXmlAttr(docPrMatch[1], "descr").trim() ||
        getXmlAttr(docPrMatch[1], "title").trim() ||
        getXmlAttr(docPrMatch[1], "name").trim()
      : "";
    const blipRe = /<a:blip\b([^>]*?)\/?>/gi;
    let bm: RegExpExecArray | null;
    while ((bm = blipRe.exec(drawing.xml)) !== null) {
      const attrs = bm[1] ?? "";
      const rId = getXmlAttr(attrs, "r:embed") || getXmlAttr(attrs, "r:link");
      if (rId) registerImage(rId, alt);
    }
  }

  // Detect legacy VML images (<w:pict> ... <v:imagedata r:id="rIdX"/>)
  const pictBlocks = extractTopLevelBlocks(runXml, new Set(["w:pict"]));
  for (const pict of pictBlocks) {
    const shapeAltMatch = /<v:shape\b([^>]*)>/i.exec(pict.xml);
    const alt = shapeAltMatch?.[1] ? getXmlAttr(shapeAltMatch[1], "alt").trim() : "";
    const imgDataRe = /<v:imagedata\b([^>]*?)\/?>/gi;
    let vm: RegExpExecArray | null;
    while ((vm = imgDataRe.exec(pict.xml)) !== null) {
      const attrs = vm[1] ?? "";
      const rId = getXmlAttr(attrs, "r:id") || getXmlAttr(attrs, "o:relid");
      if (rId) registerImage(rId, alt);
    }
  }

  const parts: string[] = [];
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br\b[^>]*\/?>|<w:tab\b[^>]*\/?>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(runXml)) !== null) {
    if (tm[1] !== undefined) {
      parts.push(decodeXmlAndHtmlEntities(tm[1]));
    } else if (/^<w:tab\b/i.test(tm[0])) {
      parts.push("  ");
    } else {
      parts.push("\n");
    }
  }
  const rawText = parts.join("");
  if (!rawText) return { text: "", images, fontSizeHalfPt: 0, isBold: false };

  const rPrMatch = /<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/i.exec(runXml);
  if (!rPrMatch?.[1] || !rawText.trim()) {
    return { text: rawText, images, fontSizeHalfPt: 0, isBold: false };
  }
  const rPr = rPrMatch[1];
  const hasBold = /<w:b(?:\s+w:val="([^"]*)")?\s*\/?>/i.exec(rPr);
  const hasItalic = /<w:i(?:\s+w:val="([^"]*)")?\s*\/?>/i.exec(rPr);
  const hasStrike = /<w:strike(?:\s+w:val="([^"]*)")?\s*\/?>/i.exec(rPr);
  const hasHighlight = /<w:highlight\b[^>]*w:val="([^"]+)"/i.exec(rPr);
  const szMatch = /<w:sz\b[^>]*w:val="(\d+)"/i.exec(rPr);
  const fontSizeHalfPt = szMatch?.[1] ? Number.parseInt(szMatch[1], 10) : 0;

  const boldOn = Boolean(hasBold && hasBold[1] !== "0" && hasBold[1] !== "false");
  const italicOn = Boolean(hasItalic && hasItalic[1] !== "0" && hasItalic[1] !== "false");
  const strikeOn = Boolean(hasStrike && hasStrike[1] !== "0" && hasStrike[1] !== "false");
  const highlightOn = Boolean(hasHighlight && hasHighlight[1] && hasHighlight[1] !== "none");

  const lead = /^\s*/.exec(rawText)?.[0] ?? "";
  const trail = /\s*$/.exec(rawText)?.[0] ?? "";
  let core = rawText.trim();
  if (!core) return { text: rawText, images, fontSizeHalfPt, isBold: boldOn };
  if (strikeOn) core = `~~${core}~~`;
  if (boldOn && italicOn) core = `***${core}***`;
  else if (boldOn) core = `**${core}**`;
  else if (italicOn) core = `*${core}*`;
  if (highlightOn) core = `<mark>${core}</mark>`;
  return { text: `${lead}${core}${trail}`, images, fontSizeHalfPt, isBold: boldOn };
}

function mergeAdjacentMarkdownRuns(text: string): string {
  // Word frequently splits a single bold phrase into adjacent <w:r> elements due to rsid/spellcheck
  return text
    .replace(/\*\*\*\*\*\*/g, "")
    .replace(/\*\*\*\*/g, "")
    .replace(/~~~~/g, "")
    .replace(/<\/mark><mark>/g, "");
}

function stripOuterBoldWrapper(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("**") && trimmed.endsWith("**") && trimmed.length > 4) {
    const inner = trimmed.slice(2, -2);
    if (!inner.includes("**")) return inner.trim();
  }
  return trimmed;
}

function inferVisualHeadingLevel(
  text: string,
  allRunsBold: boolean,
  maxFontSizeHalfPt: number,
): number | null {
  const plain = stripOuterBoldWrapper(text).replace(/[*_~`]/g, "").trim();
  if (!plain || plain.length < 2 || plain.length > 64 || plain.includes("\n")) return null;
  if (/[。！？；.!;]$/.test(plain) && plain.length > 24) return null;

  // Large font size: >= 18pt (36 half-pt) -> H1, >= 14pt (28 half-pt) -> H2
  if (maxFontSizeHalfPt >= 36) return 1;
  if (maxFontSizeHalfPt >= 28 && allRunsBold) return 2;

  // Entirely bold standalone line matching common section heading patterns
  if (allRunsBold) {
    if (/^(?:[一二三四五六七八九十百]+[、.．\s]|第[一二三四五六七八九十0-9]+[章节部分篇])/u.test(plain)) {
      return 2;
    }
    if (/^[0-9]+\.[0-9]+(?:\.[0-9]+)*[\s、.．]+\S/.test(plain)) {
      return 3;
    }
    if (/^[0-9]{1,2}[、.．]\s*\S/.test(plain) && plain.length <= 42) {
      return 2;
    }
  }
  return null;
}

function formatDocxParagraph(
  pXml: string,
  ctx: DocxParseContext,
  inTableCell: boolean,
): string {
  const inlineParts: string[] = [];
  const paragraphImages: string[] = [];
  let maxFontSizeHalfPt = 0;
  let nonEmptyTextRuns = 0;
  let boldTextRuns = 0;

  const children = extractTopLevelBlocks(pXml, new Set(["w:r", "w:hyperlink"]));
  for (const child of children) {
    if (child.tag === "w:r") {
      const info = extractDocxRunInfo(child.xml, ctx);
      if (info.images.length > 0) paragraphImages.push(...info.images);
      if (info.text) {
        inlineParts.push(info.text);
        if (info.text.trim()) {
          nonEmptyTextRuns += 1;
          if (info.isBold) boldTextRuns += 1;
          if (info.fontSizeHalfPt > maxFontSizeHalfPt) maxFontSizeHalfPt = info.fontSizeHalfPt;
        }
      }
    } else if (child.tag === "w:hyperlink") {
      const openTagEnd = child.xml.indexOf(">");
      const openAttrs = openTagEnd > 0 ? child.xml.slice(0, openTagEnd) : "";
      const rId = getXmlAttr(openAttrs, "r:id");
      const target = rId ? ctx.linkRelsMap.get(rId) : undefined;
      const runs = extractTopLevelBlocks(child.xml, new Set(["w:r"]));
      const labelParts: string[] = [];
      for (const r of runs) {
        const info = extractDocxRunInfo(r.xml, ctx);
        if (info.images.length > 0) paragraphImages.push(...info.images);
        if (info.text) labelParts.push(info.text);
      }
      const label = mergeAdjacentMarkdownRuns(labelParts.join("")).trim();
      if (label && target) inlineParts.push(`[${label}](${target})`);
      else if (label) inlineParts.push(label);
    }
  }

  let text = mergeAdjacentMarkdownRuns(inlineParts.join("")).trim();
  if (!text && paragraphImages.length === 0) {
    // Fallback when a drawing has no resolved blip rId (e.g. shape/chart)
    const drawingMatch = /<wp:docPr\b([^>]*)\/?>/i.exec(pXml);
    if (drawingMatch?.[1]) {
      const desc =
        getXmlAttr(drawingMatch[1], "descr").trim() ||
        getXmlAttr(drawingMatch[1], "title").trim() ||
        getXmlAttr(drawingMatch[1], "name").trim();
      text = desc ? `*[图片: ${desc}]*` : "*[图片]*";
    }
  }
  if (!text && paragraphImages.length === 0) return "";
  if (inTableCell) {
    const combined = [text, ...paragraphImages].filter(Boolean).join("<br>");
    return combined.replace(/\s*\n\s*/g, "<br>");
  }

  let formattedText = text;
  if (formattedText) {
    const pPr = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/i.exec(pXml)?.[1] ?? "";
    const styleVal = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pPr)?.[1] ?? "";
    const directOutlineMatch = /<w:outlineLvl\b[^>]*w:val="(\d+)"/i.exec(pPr);
    const directOutlineLevel =
      directOutlineMatch?.[1] !== undefined
        ? Number.parseInt(directOutlineMatch[1], 10) + 1
        : null;
    const numPrMatch = /<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/i.exec(pPr);

    const explicitHeadingLevel =
      ctx.styles.headingLevelByStyleId.get(styleVal) ??
      headingLevelFromStyleName(styleVal) ??
      (directOutlineLevel !== null && directOutlineLevel >= 1 && directOutlineLevel <= 6
        ? directOutlineLevel
        : null);

    if (explicitHeadingLevel !== null) {
      const hashes = "#".repeat(Math.max(1, Math.min(6, explicitHeadingLevel)));
      formattedText = `${hashes} ${stripOuterBoldWrapper(formattedText)}`;
    } else if (numPrMatch?.[1]) {
      const ilvl = Number.parseInt(
        /<w:ilvl\b[^>]*w:val="(\d+)"/i.exec(numPrMatch[1])?.[1] ?? "0",
        10,
      );
      const numId = /<w:numId\b[^>]*w:val="(\d+)"/i.exec(numPrMatch[1])?.[1] ?? "";
      const indent = "  ".repeat(Math.max(0, Math.min(4, Number.isFinite(ilvl) ? ilvl : 0)));
      const ordered = ctx.numOrderedMap.get(numId) ?? false;
      formattedText = `${indent}${ordered ? "1." : "-"} ${formattedText}`;
    } else if (ctx.styles.quoteStyleIds.has(styleVal)) {
      formattedText = formattedText
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    } else {
      const allRunsBold = nonEmptyTextRuns > 0 && boldTextRuns === nonEmptyTextRuns;
      const visualHeading = inferVisualHeadingLevel(formattedText, allRunsBold, maxFontSizeHalfPt);
      if (visualHeading !== null) {
        formattedText = `${"#".repeat(visualHeading)} ${stripOuterBoldWrapper(formattedText)}`;
      }
    }
  }

  if (paragraphImages.length === 0) return formattedText;
  if (!formattedText) return paragraphImages.join("\n\n");
  return `${formattedText}\n\n${paragraphImages.join("\n\n")}`;
}

function formatDocxTable(tblXml: string, ctx: DocxParseContext): string {
  const trBlocks = extractTopLevelBlocks(tblXml, new Set(["w:tr"]));
  const rows: string[][] = [];
  for (const tr of trBlocks) {
    const tcBlocks = extractTopLevelBlocks(tr.xml, new Set(["w:tc"]));
    const rowCells: string[] = [];
    for (const tc of tcBlocks) {
      const pBlocks = extractTopLevelBlocks(tc.xml, new Set(["w:p"]));
      const cellText = pBlocks
        .map((p) => formatDocxParagraph(p.xml, ctx, true))
        .filter(Boolean)
        .join("<br>");
      rowCells.push(escapeMdCell(cellText));
    }
    if (rowCells.length > 0) rows.push(rowCells);
  }
  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount === 0) return "";
  const normalize = (r: string[]) =>
    Array.from({ length: colCount }, (_, i) => r[i] ?? "");
  const header = normalize(rows[0]!);
  const sep = Array.from({ length: colCount }, () => "---");
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...rows.slice(1).map((r) => `| ${normalize(r).join(" | ")} |`),
  ];
  return lines.join("\n");
}

function docxDocumentToMarkdown(docXml: string, ctx: DocxParseContext): string {
  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(docXml);
  const bodyXml = bodyMatch?.[1] ?? docXml;
  const blocks = extractTopLevelBlocks(bodyXml, new Set(["w:p", "w:tbl"]));
  const out: string[] = [];

  for (const block of blocks) {
    if (block.tag === "w:tbl") {
      const tblMd = formatDocxTable(block.xml, ctx);
      if (tblMd) out.push(tblMd);
    } else if (block.tag === "w:p") {
      const pMd = formatDocxParagraph(block.xml, ctx, false);
      if (pMd) out.push(pMd);
    }
  }
  return out.join("\n\n");
}

function extractRtfToMarkdown(rtfText: string): string {
  const skipDestinations = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "headerl",
    "headerr",
    "headerf",
    "footerl",
    "footerr",
    "footerf",
    "listtable",
    "listoverridetable",
    "rsidtbl",
    "mmathPr",
    "xmlnstbl",
  ]);
  type Frame = { uc: number; skip: boolean };
  const stack: Frame[] = [{ uc: 1, skip: false }];
  const out: string[] = [];
  let skipChars = 0;

  let i = 0;
  while (i < rtfText.length) {
    const ch = rtfText[i]!;
    if (ch === "{") {
      const top = stack[stack.length - 1]!;
      const rest = rtfText.slice(i + 1, i + 40);
      const isStar = rest.startsWith("\\*");
      const destMatch = /^\\([a-z]+)/i.exec(rest);
      const dest = destMatch?.[1] ?? "";
      stack.push({
        uc: top.uc,
        skip: top.skip || isStar || skipDestinations.has(dest),
      });
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (stack.length > 1) stack.pop();
      skipChars = 0;
      i += 1;
      continue;
    }

    const cur = stack[stack.length - 1]!;
    if (ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }

    if (ch === "\\") {
      const next = rtfText[i + 1] ?? "";
      if (next === "\\" || next === "{" || next === "}") {
        if (!cur.skip) {
          if (skipChars > 0) skipChars -= 1;
          else out.push(next);
        }
        i += 2;
        continue;
      }
      if (next === "~") {
        if (!cur.skip && skipChars === 0) out.push(" ");
        i += 2;
        continue;
      }
      if (next === "'" && i + 3 < rtfText.length) {
        const byteVal = Number.parseInt(rtfText.slice(i + 2, i + 4), 16);
        if (!cur.skip) {
          if (skipChars > 0) skipChars -= 1;
          else if (Number.isFinite(byteVal)) out.push(String.fromCharCode(byteVal));
        }
        i += 4;
        continue;
      }
      const ctrlMatch = /^\\([a-z]+)(-?\d+)?[ ]?/i.exec(rtfText.slice(i));
      if (ctrlMatch) {
        const word = ctrlMatch[1]!;
        const param = ctrlMatch[2] !== undefined ? Number.parseInt(ctrlMatch[2], 10) : undefined;
        i += ctrlMatch[0].length;
        if (word === "uc" && param !== undefined) {
          cur.uc = Math.max(0, param);
        } else if (word === "u" && param !== undefined) {
          const code = param < 0 ? param + 65536 : param;
          if (!cur.skip) out.push(String.fromCharCode(code));
          skipChars = cur.uc;
        } else if (!cur.skip) {
          if (word === "par" || word === "line") out.push("\n\n");
          else if (word === "tab") out.push("\t");
        }
        continue;
      }
      i += 2;
      continue;
    }

    if (!cur.skip) {
      if (skipChars > 0) skipChars -= 1;
      else out.push(ch);
    }
    i += 1;
  }

  return out
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlDocumentToMarkdown(html: string): string {
  // Replace tables first so headings/paragraphs inside don't collide
  let md = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "");

  md = md.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, tableInner: string) => {
    const grid = parseHtmlTableGrid(`<table>${tableInner}</table>`);
    if (grid.length === 0) return "";
    const cols = Math.max(...grid.map((r) => r.length));
    if (cols === 0) return "";
    const norm = (r: string[]) => Array.from({ length: cols }, (_, i) => escapeMdCell(r[i] ?? ""));
    const header = norm(grid[0]!);
    const sep = Array.from({ length: cols }, () => "---");
    return [
      "",
      `| ${header.join(" | ")} |`,
      `| ${sep.join(" | ")} |`,
      ...grid.slice(1).map((r) => `| ${norm(r).join(" | ")} |`),
      "",
    ].join("\n");
  });

  md = md
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_, c: string) => `\n\n# ${stripHtmlCellText(c)}\n\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_, c: string) => `\n\n## ${stripHtmlCellText(c)}\n\n`)
    .replace(/<h[3-6]\b[^>]*>([\s\S]*?)<\/h[3-6]>/gi, (_, c: string) => `\n\n### ${stripHtmlCellText(c)}\n\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, c: string) => `\n- ${stripHtmlCellText(c)}`)
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, c: string) => `**${stripHtmlCellText(c)}**`)
    .replace(/<(?:p|div|section)\b[^>]*>([\s\S]*?)<\/(?:p|div|section)>/gi, (_, c: string) => `\n\n${stripHtmlCellText(c)}\n\n`)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  return decodeXmlAndHtmlEntities(md)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanWordDocTextToMarkdown(raw: string): string {
  // Strip Word field codes: \x13 instruction \x14 display \x15  -> keep display
  let cleaned = "";
  let depth = 0;
  let inDisplay = false;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x13) {
      depth += 1;
      inDisplay = false;
    } else if (code === 0x14 && depth > 0) {
      inDisplay = true;
    } else if (code === 0x15 && depth > 0) {
      depth -= 1;
      inDisplay = depth > 0;
    } else if (depth === 0 || inDisplay) {
      cleaned += raw[i]!;
    }
  }

  // Split by paragraph marks (\r) and handle table cell/row delimiters (\x07)
  const paragraphs = cleaned.split(/\r\n?|\n/);
  const blocks: string[] = [];
  let tableRows: string[][] = [];
  let currentRowCells: string[] = [];
  let pendingCellText: string[] = [];

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const cols = Math.max(...tableRows.map((r) => r.length));
    if (cols > 0) {
      const norm = (r: string[]) => Array.from({ length: cols }, (_, i) => escapeMdCell(r[i] ?? ""));
      const header = norm(tableRows[0]!);
      const sep = Array.from({ length: cols }, () => "---");
      blocks.push(
        [
          `| ${header.join(" | ")} |`,
          `| ${sep.join(" | ")} |`,
          ...tableRows.slice(1).map((r) => `| ${norm(r).join(" | ")} |`),
        ].join("\n"),
      );
    }
    tableRows = [];
  };

  for (const seg of paragraphs) {
    if (seg.includes("\x07")) {
      const parts = seg.split("\x07");
      for (let idx = 0; idx < parts.length; idx += 1) {
        const piece = parts[idx]!.replace(/[\x00-\x06\x08\x0b-\x1f]/g, "").trim();
        if (idx < parts.length - 1) {
          if (piece) pendingCellText.push(piece);
          const cellVal = pendingCellText.join(" ").trim();
          pendingCellText = [];
          // Word tables emit cell text + \x07 per cell, plus an empty \x07 row-end marker.
          const firstRowCols = tableRows[0]?.length ?? 0;
          const isRowEndMarker =
            cellVal === "" &&
            currentRowCells.length > 0 &&
            (firstRowCols === 0 || currentRowCells.length >= firstRowCols || idx === parts.length - 2);
          if (isRowEndMarker) {
            tableRows.push(currentRowCells);
            currentRowCells = [];
          } else {
            currentRowCells.push(cellVal);
          }
        } else if (piece) {
          pendingCellText.push(piece);
        }
      }
      continue;
    }

    if (currentRowCells.length > 0) {
      tableRows.push(currentRowCells);
      currentRowCells = [];
    }
    flushTable();

    const text = seg.replace(/[\x00-\x06\x08\x0b-\x1f]/g, "").trim();
    if (text) blocks.push(text);
  }

  if (currentRowCells.length > 0) {
    tableRows.push(currentRowCells);
    currentRowCells = [];
  }
  flushTable();

  return blocks.join("\n\n").trim();
}

function extractOle2WordDocToMarkdown(bytes: Uint8Array, fileName: string): string {
  const streams = readOle2Streams(bytes);
  const wordDoc = streams.get("worddocument");
  if (!wordDoc || wordDoc.length < 0x1b0) {
    return `# ${fileName}\n\n（该 .doc 文件结构不完整，无法提取正文内容；原文件已保存至工作区，建议另存为 .docx 后重新导入）`;
  }

  const fibFlags = readUint16LE(wordDoc, 0x000a);
  if ((fibFlags & 0x0100) !== 0) {
    return `# ${fileName}\n\n> 该 Word (.doc) 文档已加密保护，无法直接解析预览；原文件已保存至工作区，建议解除密码或另存为 .docx 后再导入。`;
  }

  const tableName = (fibFlags & 0x0200) !== 0 ? "1table" : "0table";
  const tableStream = streams.get(tableName) ?? streams.get("1table") ?? streams.get("0table");
  const ccpText = readUint32LE(wordDoc, 0x004c);
  const fcClx = readUint32LE(wordDoc, 0x01a2);
  const lcbClx = readUint32LE(wordDoc, 0x01a6);

  if (!tableStream || fcClx + lcbClx > tableStream.length || lcbClx === 0 || ccpText === 0) {
    return `# ${fileName}\n\n（未能从该 .doc 二进制结构中读取正文分段；原文件已保存至工作区，建议另存为 .docx 后再导入）`;
  }

  // Walk CLX: skip Prc (0x01) records until Pcdt (0x02)
  let clxCursor = fcClx;
  const clxEnd = fcClx + lcbClx;
  while (clxCursor < clxEnd && tableStream[clxCursor] === 0x01) {
    const cbGrpprl = readUint16LE(tableStream, clxCursor + 1);
    clxCursor += 3 + cbGrpprl;
  }
  if (clxCursor + 5 > clxEnd || tableStream[clxCursor] !== 0x02) {
    return `# ${fileName}\n\n（未能定位 .doc 文本分片表；原文件已保存至工作区，建议另存为 .docx 后再导入）`;
  }
  const pcdtLen = readUint32LE(tableStream, clxCursor + 1);
  const plcStart = clxCursor + 5;
  const plcEnd = Math.min(tableStream.length, plcStart + pcdtLen);
  const pieceCount = Math.floor((plcEnd - plcStart - 4) / 12);
  if (pieceCount <= 0) {
    return `# ${fileName}\n\n（该 .doc 文档正文为空）`;
  }

  const pieces: string[] = [];
  let collectedChars = 0;
  for (let i = 0; i < pieceCount && collectedChars < ccpText; i += 1) {
    const cpStart = readUint32LE(tableStream, plcStart + i * 4);
    const cpEnd = readUint32LE(tableStream, plcStart + (i + 1) * 4);
    if (cpEnd <= cpStart) continue;
    const pcdBase = plcStart + (pieceCount + 1) * 4 + i * 8;
    if (pcdBase + 8 > plcEnd) break;
    const fcRaw = readUint32LE(tableStream, pcdBase + 2);
    const charNeed = Math.min(cpEnd - cpStart, ccpText - collectedChars);
    const isCompressed = (fcRaw & 0x40000000) !== 0;
    const byteOffset = isCompressed ? (fcRaw & 0x3fffffff) >>> 1 : fcRaw & 0x3fffffff;
    if (byteOffset < wordDoc.length) {
      pieces.push(
        isCompressed
          ? decodeCp1252(wordDoc, byteOffset, charNeed)
          : decodeUtf16Le(wordDoc, byteOffset, charNeed),
      );
    }
    collectedChars += charNeed;
  }

  const md = cleanWordDocTextToMarkdown(pieces.join(""));
  return md || `# ${fileName}\n\n（该 .doc 文档未包含可提取的文本段落，原文件已保存至工作区）`;
}

export async function extractMarkdownFromBytes(
  bytes: Uint8Array,
  fileName: string,
  mimeType?: string,
  options?: ExtractMarkdownOptions,
): Promise<string> {
  const ext = fileExt(fileName);
  const mime = normalizeMime(mimeType ?? "");

  if (ext === "docx" || mime === DOCX_MIME || ((ext === "doc" || mime === DOC_MIME) && isZipMagic(bytes))) {
    const zip = await listAndReadZip(bytes);
    const docBytes = await zip.readEntry("word/document.xml");
    if (docBytes) {
      const decoder = new TextDecoder("utf-8", { fatal: false });
      const [relsBytes, numBytes, stylesBytes] = await Promise.all([
        zip.readEntry("word/_rels/document.xml.rels"),
        zip.readEntry("word/numbering.xml"),
        zip.readEntry("word/styles.xml"),
      ]);
      const linkRelsMap = new Map<string, string>();
      const imageRelsMap = new Map<string, string>();
      if (relsBytes) {
        const relsXml = decoder.decode(relsBytes);
        const relRe = /<Relationship\b([^>]*?)\/?>/gi;
        let rm: RegExpExecArray | null;
        while ((rm = relRe.exec(relsXml)) !== null) {
          const attrs = rm[1] ?? "";
          const id = getXmlAttr(attrs, "Id");
          const target = getXmlAttr(attrs, "Target");
          const type = getXmlAttr(attrs, "Type");
          if (!id || !target) continue;
          if (/^https?:|^mailto:/i.test(target)) {
            if (/\/image$/i.test(type)) {
              imageRelsMap.set(id, target);
            } else {
              linkRelsMap.set(id, target);
            }
          } else if (
            /\/image$/i.test(type) ||
            /(?:^|\/)media\/[^/]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(target)
          ) {
            const normalized = normalizeDocxRelTarget(target);
            if (normalized) imageRelsMap.set(id, normalized);
          }
        }
      }
      const numOrderedMap = numBytes
        ? parseDocxNumberingFormats(decoder.decode(numBytes))
        : new Map<string, boolean>();
      const styles: DocxStylesInfo = stylesBytes
        ? parseDocxStyles(decoder.decode(stylesBytes))
        : { headingLevelByStyleId: new Map(), quoteStyleIds: new Set() };

      const ctx: DocxParseContext = {
        linkRelsMap,
        imageRelsMap,
        numOrderedMap,
        styles,
        imageRefs: [],
      };
      let md = docxDocumentToMarkdown(decoder.decode(docBytes), ctx).trim();

      if (ctx.imageRefs.length > 0) {
        const resolvedUrlByZipPath = new Map<string, string>();
        const resolveImageUrl = options?.resolveImageUrl;
        const maxImages = Math.max(0, options?.maxImages ?? 50);

        if (resolveImageUrl && maxImages > 0) {
          const uniqueRefs: DocxImageRef[] = [];
          const seenPaths = new Set<string>();
          for (const ref of ctx.imageRefs) {
            if (seenPaths.has(ref.zipPath)) continue;
            seenPaths.add(ref.zipPath);
            uniqueRefs.push(ref);
            if (uniqueRefs.length >= maxImages) break;
          }

          const MAX_SINGLE_IMAGE_BYTES = 12 * 1024 * 1024;
          const CONCURRENCY = 4;
          let cursor = 0;
          const worker = async () => {
            while (cursor < uniqueRefs.length) {
              const ref = uniqueRefs[cursor++];
              if (!ref) break;
              if (/^https?:\/\//i.test(ref.zipPath)) {
                resolvedUrlByZipPath.set(ref.zipPath, ref.zipPath);
                continue;
              }
              const imgExt = fileExt(ref.zipPath);
              const imgMime = DOCX_WEB_IMAGE_MIME_BY_EXT[imgExt];
              if (!imgMime) continue; // Skip non-web formats (e.g. wmf/emf)
              try {
                const imgBytes = await zip.readEntry(ref.zipPath);
                if (!imgBytes || imgBytes.byteLength === 0 || imgBytes.byteLength > MAX_SINGLE_IMAGE_BYTES) {
                  continue;
                }
                const leafName = ref.zipPath.split("/").pop() || `image.${imgExt}`;
                const resolved = await resolveImageUrl({
                  zipPath: ref.zipPath,
                  fileName: leafName,
                  mimeType: imgMime,
                  alt: ref.alt,
                  bytes: imgBytes,
                });
                if (typeof resolved === "string" && resolved.trim()) {
                  resolvedUrlByZipPath.set(ref.zipPath, resolved.trim());
                }
              } catch {
                // Keep graceful placeholder fallback for individual image failure
              }
            }
          };
          await Promise.all(
            Array.from({ length: Math.min(CONCURRENCY, uniqueRefs.length) }, () => worker()),
          );
        }

        for (const ref of ctx.imageRefs) {
          const url = resolvedUrlByZipPath.get(ref.zipPath);
          const safeAlt = ref.alt.replace(/[\r\n]+/g, " ").replace(/[[\]]/g, "").trim();
          const replacement = url
            ? `![${safeAlt || "图片"}](${url})`
            : safeAlt
              ? `*[图片: ${safeAlt}]*`
              : "*[图片]*";
          md = md.replace(ref.token, replacement);
        }
      }

      if (md) return md;
    }
    return `# ${fileName}\n\n（DOCX 文档已上传，未能从压缩结构中提取正文文本）`;
  }

  if (ext === "doc" || ext === "rtf" || mime === DOC_MIME || RTF_MIMES.has(mime)) {
    if (isOle2Magic(bytes)) {
      return extractOle2WordDocToMarkdown(bytes, fileName);
    }
    const text = decodeTextAuto(bytes);
    if (text.trimStart().startsWith("{\\rtf")) {
      return extractRtfToMarkdown(text) || `# ${fileName}\n\n（RTF 文档正文为空）`;
    }
    if (/<(?:html|body|table|p|h1|h2)\b/i.test(text)) {
      return htmlDocumentToMarkdown(text) || text;
    }
    return text.trim() ? text : `# ${fileName}\n\n（文档正文为空）`;
  }

  const rawText = decodeTextAuto(bytes);
  if (ext === "csv" || ext === "tsv" || mime === "text/csv" || mime === "text/tab-separated-values") {
    const delimiter: "," | "\t" = ext === "tsv" || mime === "text/tab-separated-values" ? "\t" : ",";
    return csvToMarkdownTable(rawText, delimiter, fileName) || rawText;
  }

  if (ext === "json" || mime === "application/json") {
    try {
      const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
      return `# ${fileName}\n\n\`\`\`json\n${pretty}\n\`\`\``;
    } catch {
      return `\`\`\`json\n${rawText}\n\`\`\``;
    }
  }

  const lang = CODE_EXT_TO_LANG[ext];
  if (lang) {
    return `# ${fileName}\n\n\`\`\`${lang}\n${rawText}\n\`\`\``;
  }

  return rawText;
}
