import { existsSync, readFileSync } from "node:fs";

export interface BakedFigmaGlyph {
  /** Base64-encoded Figma `commandsBlob` (normalized em-space Y-up: 0=Z, 1=M, 2=L, 3=Q). */
  readonly b64: string;
  /** Advance width in em units (`advanceWidth / unitsPerEm`). */
  readonly adv: number;
}

export interface BakeGlyphsResult {
  readonly regular: Record<string, BakedFigmaGlyph>;
  readonly bold: Record<string, BakedFigmaGlyph>;
  readonly ascent: number;
}

interface TableEntry {
  readonly offset: number;
  readonly length: number;
}

interface ParsedTtfFont {
  readonly buf: Uint8Array;
  readonly view: DataView;
  readonly unitsPerEm: number;
  readonly ascender: number;
  readonly indexToLocFormat: number;
  readonly numGlyphs: number;
  readonly numberOfHMetrics: number;
  readonly locaOffset: number;
  readonly glyfOffset: number;
  readonly glyfLength: number;
  readonly hmtxOffset: number;
  readonly cmap: Map<number, number>;
  readonly glyphCache: Map<number, BakedFigmaGlyph | null>;
}

const CJK_REGULAR_CANDIDATES = [
  "/System/Library/Fonts/STHeiti Light.ttc",
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/Library/Fonts/Arial Unicode.ttf",
  "C:/Windows/Fonts/msyh.ttc",
  "C:/Windows/Fonts/simhei.ttf",
  "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
];

const CJK_BOLD_CANDIDATES = [
  "/System/Library/Fonts/STHeiti Medium.ttc",
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/Library/Fonts/Arial Unicode.ttf",
  "C:/Windows/Fonts/msyhbd.ttc",
  "C:/Windows/Fonts/simhei.ttf",
];

const LATIN_REGULAR_CANDIDATES = [
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/Library/Fonts/Arial.ttf",
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "C:/Windows/Fonts/arial.ttf",
  "C:/Windows/Fonts/segoeui.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
];

const LATIN_BOLD_CANDIDATES = [
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  "/Library/Fonts/Arial Bold.ttf",
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "C:/Windows/Fonts/arialbd.ttf",
  "C:/Windows/Fonts/segoeuib.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
];

function readTag(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(
    buf[offset] ?? 0,
    buf[offset + 1] ?? 0,
    buf[offset + 2] ?? 0,
    buf[offset + 3] ?? 0,
  );
}

function parseSfntAtOffset(buf: Uint8Array, sfntOffset: number): ParsedTtfFont | null {
  if (sfntOffset + 12 > buf.length) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numTables = view.getUint16(sfntOffset + 4, false);
  if (numTables === 0 || sfntOffset + 12 + numTables * 16 > buf.length) return null;

  const tables = new Map<string, TableEntry>();
  for (let i = 0; i < numTables; i += 1) {
    const rec = sfntOffset + 12 + i * 16;
    const tag = readTag(buf, rec);
    const offset = view.getUint32(rec + 8, false);
    const length = view.getUint32(rec + 12, false);
    if (offset + length <= buf.length) {
      tables.set(tag, { offset, length });
    }
  }

  const head = tables.get("head");
  const maxp = tables.get("maxp");
  const loca = tables.get("loca");
  const glyf = tables.get("glyf");
  const cmapTable = tables.get("cmap");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  if (!head || !maxp || !loca || !glyf || !cmapTable || !hhea || !hmtx) {
    return null;
  }

  const unitsPerEm = view.getUint16(head.offset + 18, false);
  const indexToLocFormat = view.getInt16(head.offset + 50, false);
  const numGlyphs = view.getUint16(maxp.offset + 4, false);
  const ascender = view.getInt16(hhea.offset + 4, false);
  const numberOfHMetrics = view.getUint16(hhea.offset + 34, false);
  if (unitsPerEm <= 0 || numGlyphs <= 0) return null;

  const cmap = parseCmap(view, cmapTable.offset, cmapTable.length);
  if (cmap.size === 0) return null;

  return {
    buf,
    view,
    unitsPerEm,
    ascender,
    indexToLocFormat,
    numGlyphs,
    numberOfHMetrics,
    locaOffset: loca.offset,
    glyfOffset: glyf.offset,
    glyfLength: glyf.length,
    hmtxOffset: hmtx.offset,
    cmap,
    glyphCache: new Map(),
  };
}

function parseCmap(view: DataView, tableOffset: number, tableLength: number): Map<number, number> {
  const map = new Map<number, number>();
  if (tableLength < 4) return map;
  const numSubtables = view.getUint16(tableOffset + 2, false);

  let format12Offset = -1;
  let format4Offset = -1;
  for (let i = 0; i < numSubtables; i += 1) {
    const rec = tableOffset + 4 + i * 8;
    if (rec + 8 > tableOffset + tableLength) break;
    const platformId = view.getUint16(rec, false);
    const encodingId = view.getUint16(rec + 2, false);
    const subOff = tableOffset + view.getUint32(rec + 4, false);
    if (subOff + 4 > view.byteLength) continue;
    const fmt = view.getUint16(subOff, false);
    const isUnicode =
      platformId === 0 || (platformId === 3 && (encodingId === 1 || encodingId === 10));
    if (!isUnicode) continue;
    if (fmt === 12 && format12Offset < 0) format12Offset = subOff;
    if (fmt === 4 && format4Offset < 0) format4Offset = subOff;
  }

  if (format12Offset >= 0 && format12Offset + 16 <= view.byteLength) {
    const nGroups = view.getUint32(format12Offset + 12, false);
    for (let i = 0; i < nGroups; i += 1) {
      const g = format12Offset + 16 + i * 12;
      if (g + 12 > view.byteLength) break;
      const startChar = view.getUint32(g, false);
      const endChar = view.getUint32(g + 4, false);
      const startGlyph = view.getUint32(g + 8, false);
      const span = Math.min(endChar - startChar + 1, 65536);
      for (let k = 0; k < span; k += 1) {
        map.set(startChar + k, startGlyph + k);
      }
    }
    if (map.size > 0) return map;
  }

  if (format4Offset >= 0 && format4Offset + 14 <= view.byteLength) {
    const segCountX2 = view.getUint16(format4Offset + 6, false);
    const segCount = segCountX2 >>> 1;
    const endCodesStart = format4Offset + 14;
    const startCodesStart = endCodesStart + segCountX2 + 2;
    const idDeltaStart = startCodesStart + segCountX2;
    const idRangeOffStart = idDeltaStart + segCountX2;

    for (let s = 0; s < segCount; s += 1) {
      const endCode = view.getUint16(endCodesStart + s * 2, false);
      const startCode = view.getUint16(startCodesStart + s * 2, false);
      const idDelta = view.getInt16(idDeltaStart + s * 2, false);
      const rangeOffPos = idRangeOffStart + s * 2;
      const idRangeOffset = view.getUint16(rangeOffPos, false);
      if (startCode === 0xffff) break;
      for (let code = startCode; code <= endCode; code += 1) {
        let gid = 0;
        if (idRangeOffset === 0) {
          gid = (code + idDelta) & 0xffff;
        } else {
          const glyphPos = rangeOffPos + idRangeOffset + (code - startCode) * 2;
          if (glyphPos + 2 <= view.byteLength) {
            const rawGid = view.getUint16(glyphPos, false);
            if (rawGid !== 0) gid = (rawGid + idDelta) & 0xffff;
          }
        }
        if (gid !== 0) map.set(code, gid);
      }
    }
  }
  return map;
}

function loadTrueTypeFontFile(filePath: string): ParsedTtfFont | null {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath);
    const buf = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    if (buf.length < 16) return null;
    const magic = readTag(buf, 0);
    if (magic === "ttcf") {
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const count = view.getUint32(8, false);
      for (let i = 0; i < Math.min(count, 8); i += 1) {
        const subOff = view.getUint32(12 + i * 4, false);
        const parsed = parseSfntAtOffset(buf, subOff);
        if (parsed) return parsed;
      }
      return null;
    }
    return parseSfntAtOffset(buf, 0);
  } catch {
    return null;
  }
}

interface GlyphContourPoint {
  x: number;
  y: number;
  onCurve: boolean;
}

function readGlyphAdvance(font: ParsedTtfFont, gid: number): number {
  const idx = Math.min(gid, Math.max(0, font.numberOfHMetrics - 1));
  const off = font.hmtxOffset + idx * 4;
  if (off + 2 > font.view.byteLength) return 0.5;
  return font.view.getUint16(off, false) / font.unitsPerEm;
}

function readGlyphByteRange(
  font: ParsedTtfFont,
  gid: number,
): { start: number; end: number } | null {
  if (gid < 0 || gid >= font.numGlyphs) return null;
  if (font.indexToLocFormat === 0) {
    const start = font.view.getUint16(font.locaOffset + gid * 2, false) * 2;
    const end = font.view.getUint16(font.locaOffset + (gid + 1) * 2, false) * 2;
    return end > start && end <= font.glyfLength ? { start, end } : null;
  }
  const start = font.view.getUint32(font.locaOffset + gid * 4, false);
  const end = font.view.getUint32(font.locaOffset + (gid + 1) * 4, false);
  return end > start && end <= font.glyfLength ? { start, end } : null;
}

function extractGlyphContours(font: ParsedTtfFont, gid: number, depth = 0): GlyphContourPoint[][] {
  if (depth > 4) return [];
  const range = readGlyphByteRange(font, gid);
  if (!range) return [];
  const base = font.glyfOffset + range.start;
  const endLimit = font.glyfOffset + range.end;
  if (base + 10 > endLimit) return [];

  const view = font.view;
  const numContours = view.getInt16(base, false);

  if (numContours > 0) {
    let off = base + 10;
    const endPts: number[] = [];
    for (let i = 0; i < numContours; i += 1) {
      if (off + 2 > endLimit) return [];
      endPts.push(view.getUint16(off, false));
      off += 2;
    }
    const totalPts = (endPts[endPts.length - 1] ?? -1) + 1;
    if (totalPts <= 0 || totalPts > 8192 || off + 2 > endLimit) return [];
    const instrLen = view.getUint16(off, false);
    off += 2 + instrLen;
    if (off > endLimit) return [];

    const flags: number[] = [];
    while (flags.length < totalPts && off < endLimit) {
      const f = font.buf[off++]!;
      flags.push(f);
      if ((f & 8) !== 0 && off < endLimit) {
        const repeat = font.buf[off++]!;
        for (let r = 0; r < repeat && flags.length < totalPts; r += 1) {
          flags.push(f);
        }
      }
    }
    if (flags.length < totalPts) return [];

    const xs: number[] = new Array(totalPts);
    let x = 0;
    for (let i = 0; i < totalPts; i += 1) {
      const f = flags[i]!;
      if ((f & 2) !== 0) {
        const dx = font.buf[off++] ?? 0;
        x += (f & 16) !== 0 ? dx : -dx;
      } else if ((f & 16) === 0) {
        x += off + 2 <= endLimit ? view.getInt16(off, false) : 0;
        off += 2;
      }
      xs[i] = x;
    }

    const ys: number[] = new Array(totalPts);
    let y = 0;
    for (let i = 0; i < totalPts; i += 1) {
      const f = flags[i]!;
      if ((f & 4) !== 0) {
        const dy = font.buf[off++] ?? 0;
        y += (f & 32) !== 0 ? dy : -dy;
      } else if ((f & 32) === 0) {
        y += off + 2 <= endLimit ? view.getInt16(off, false) : 0;
        off += 2;
      }
      ys[i] = y;
    }

    const contours: GlyphContourPoint[][] = [];
    let startIdx = 0;
    for (const endIdx of endPts) {
      const contour: GlyphContourPoint[] = [];
      for (let i = startIdx; i <= endIdx && i < totalPts; i += 1) {
        contour.push({
          x: xs[i]! / font.unitsPerEm,
          y: ys[i]! / font.unitsPerEm,
          onCurve: (flags[i]! & 1) !== 0,
        });
      }
      if (contour.length >= 2) contours.push(contour);
      startIdx = endIdx + 1;
    }
    return contours;
  }

  if (numContours < 0) {
    // Composite glyph
    let off = base + 10;
    const allContours: GlyphContourPoint[][] = [];
    let hasMore = true;
    while (hasMore && off + 4 <= endLimit) {
      const flags = view.getUint16(off, false);
      const subGid = view.getUint16(off + 2, false);
      off += 4;
      let arg1 = 0;
      let arg2 = 0;
      if ((flags & 1) !== 0) {
        if (off + 4 > endLimit) break;
        arg1 = (flags & 2) !== 0 ? view.getInt16(off, false) : view.getUint16(off, false);
        arg2 = (flags & 2) !== 0 ? view.getInt16(off + 2, false) : view.getUint16(off + 2, false);
        off += 4;
      } else {
        if (off + 2 > endLimit) break;
        arg1 = (flags & 2) !== 0 ? view.getInt8(off) : view.getUint8(off);
        arg2 = (flags & 2) !== 0 ? view.getInt8(off + 1) : view.getUint8(off + 1);
        off += 2;
      }
      let a = 1;
      let b = 0;
      let c = 0;
      let d = 1;
      if ((flags & 8) !== 0) {
        a = d = view.getInt16(off, false) / 16384;
        off += 2;
      } else if ((flags & 64) !== 0) {
        a = view.getInt16(off, false) / 16384;
        d = view.getInt16(off + 2, false) / 16384;
        off += 4;
      } else if ((flags & 128) !== 0) {
        a = view.getInt16(off, false) / 16384;
        b = view.getInt16(off + 2, false) / 16384;
        c = view.getInt16(off + 4, false) / 16384;
        d = view.getInt16(off + 6, false) / 16384;
        off += 8;
      }
      const dx = (flags & 2) !== 0 ? arg1 / font.unitsPerEm : 0;
      const dy = (flags & 2) !== 0 ? arg2 / font.unitsPerEm : 0;
      const subContours = extractGlyphContours(font, subGid, depth + 1);
      for (const sc of subContours) {
        allContours.push(
          sc.map((p) => ({
            x: a * p.x + c * p.y + dx,
            y: b * p.x + d * p.y + dy,
            onCurve: p.onCurve,
          })),
        );
      }
      hasMore = (flags & 32) !== 0;
    }
    return allContours;
  }

  return [];
}

function encodeContoursToFigmaCommandsBlob(contours: readonly GlyphContourPoint[][]): Uint8Array {
  const bytes: number[] = [];
  const f32Buf = new ArrayBuffer(4);
  const f32View = new DataView(f32Buf);
  const f32U8 = new Uint8Array(f32Buf);
  const pushF32 = (v: number) => {
    f32View.setFloat32(0, Number.isFinite(v) ? v : 0, true);
    bytes.push(f32U8[0]!, f32U8[1]!, f32U8[2]!, f32U8[3]!);
  };

  for (const pts of contours) {
    const n = pts.length;
    if (n < 2) continue;
    const first = pts[0]!;
    const last = pts[n - 1]!;
    let startX: number;
    let startY: number;
    let startIndex: number;
    if (first.onCurve) {
      startX = first.x;
      startY = first.y;
      startIndex = 1;
    } else if (last.onCurve) {
      startX = last.x;
      startY = last.y;
      startIndex = 0;
    } else {
      startX = (last.x + first.x) / 2;
      startY = (last.y + first.y) / 2;
      startIndex = 0;
    }

    // 1 = M(x, y)
    bytes.push(1);
    pushF32(startX);
    pushF32(startY);

    let i = startIndex;
    const count = first.onCurve ? n - 1 : last.onCurve ? n - 1 : n;
    let processed = 0;
    while (processed < count) {
      const curr = pts[i % n]!;
      if (curr.onCurve) {
        bytes.push(2); // L(x, y)
        pushF32(curr.x);
        pushF32(curr.y);
        i += 1;
        processed += 1;
      } else {
        const nextIdx = (i + 1) % n;
        const next = pts[nextIdx]!;
        if (processed + 1 < count && next.onCurve) {
          bytes.push(3); // Q(cx, cy, x, y)
          pushF32(curr.x);
          pushF32(curr.y);
          pushF32(next.x);
          pushF32(next.y);
          i += 2;
          processed += 2;
        } else if (processed + 1 < count && !next.onCurve) {
          bytes.push(3); // Q(cx, cy, midX, midY)
          pushF32(curr.x);
          pushF32(curr.y);
          pushF32((curr.x + next.x) / 2);
          pushF32((curr.y + next.y) / 2);
          i += 1;
          processed += 1;
        } else {
          // Last point in contour is off-curve -> curve back to startX, startY
          bytes.push(3);
          pushF32(curr.x);
          pushF32(curr.y);
          pushF32(startX);
          pushF32(startY);
          i += 1;
          processed += 1;
        }
      }
    }
    bytes.push(0); // Z
  }

  return new Uint8Array(bytes);
}

function bakeCharFromFont(font: ParsedTtfFont, cp: number): BakedFigmaGlyph | null {
  if (font.glyphCache.has(cp)) {
    return font.glyphCache.get(cp) ?? null;
  }
  const gid = font.cmap.get(cp);
  if (gid === undefined || gid === 0) {
    font.glyphCache.set(cp, null);
    return null;
  }
  const adv = readGlyphAdvance(font, gid);
  const contours = extractGlyphContours(font, gid);
  const blob = encodeContoursToFigmaCommandsBlob(contours);
  const result: BakedFigmaGlyph = {
    b64: Buffer.from(blob).toString("base64"),
    adv,
  };
  font.glyphCache.set(cp, result);
  return result;
}

interface FontBank {
  readonly cjkRegular: ParsedTtfFont | null;
  readonly cjkBold: ParsedTtfFont | null;
  readonly latinRegular: ParsedTtfFont | null;
  readonly latinBold: ParsedTtfFont | null;
}

let cachedFontBank: FontBank | null = null;

function pickFirstFont(candidates: readonly string[]): ParsedTtfFont | null {
  for (const path of candidates) {
    const parsed = loadTrueTypeFontFile(path);
    if (parsed) return parsed;
  }
  return null;
}

function getFontBank(): FontBank {
  if (!cachedFontBank) {
    cachedFontBank = {
      cjkRegular: pickFirstFont(CJK_REGULAR_CANDIDATES),
      cjkBold: pickFirstFont(CJK_BOLD_CANDIDATES),
      latinRegular: pickFirstFont(LATIN_REGULAR_CANDIDATES),
      latinBold: pickFirstFont(LATIN_BOLD_CANDIDATES),
    };
  }
  return cachedFontBank;
}

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xffef)
  );
}

function bakeSingleChar(bank: FontBank, ch: string, bold: boolean): BakedFigmaGlyph | null {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return null;
  const order = isCjkCodePoint(cp)
    ? bold
      ? [bank.cjkBold, bank.cjkRegular, bank.latinBold, bank.latinRegular]
      : [bank.cjkRegular, bank.cjkBold, bank.latinRegular]
    : bold
      ? [bank.latinBold, bank.latinRegular, bank.cjkBold, bank.cjkRegular]
      : [bank.latinRegular, bank.cjkRegular, bank.latinBold];

  for (const font of order) {
    if (!font) continue;
    const baked = bakeCharFromFont(font, cp);
    if (baked) return baked;
  }
  return null;
}

export function bakeFigmaGlyphOutlines(input: {
  readonly regularChars: string;
  readonly boldChars?: string;
}): BakeGlyphsResult {
  const bank = getFontBank();
  const regular: Record<string, BakedFigmaGlyph> = {};
  const bold: Record<string, BakedFigmaGlyph> = {};

  const seenReg = new Set<string>();
  for (const ch of input.regularChars) {
    if (seenReg.size >= 4096) break;
    if (seenReg.has(ch) || ch === "\n" || ch === "\r") continue;
    seenReg.add(ch);
    const baked = bakeSingleChar(bank, ch, false);
    if (baked) regular[ch] = baked;
  }

  const seenBold = new Set<string>();
  for (const ch of input.boldChars ?? "") {
    if (seenBold.size >= 4096) break;
    if (seenBold.has(ch) || ch === "\n" || ch === "\r") continue;
    seenBold.add(ch);
    const baked = bakeSingleChar(bank, ch, true);
    if (baked) bold[ch] = baked;
  }

  const refFont = bank.cjkRegular ?? bank.latinRegular;
  const ascent = refFont ? refFont.ascender / refFont.unitsPerEm : 0.86;
  return { regular, bold, ascent };
}
