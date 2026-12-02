/**
 * Offline `.fig` / `.jam` / `.deck` decoder — no Figma account, API token, or MCP server required.
 * Extracts container blobs (`thumbnail.png`, `meta.json`, `images/<hash>`) with `fflate` and
 * decodes `canvas.fig` (Deflate or Zstd compressed Kiwi binary) via `node:zlib` + `kiwi-decode.ts`.
 */

import * as zlib from "node:zlib";
import { unzipSync } from "fflate";
import { decodeBinarySchema, decodeKiwiMessage } from "./kiwi-decode.js";

export interface FigPaintColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface FigExtractedPaint {
  type: string;
  color?: FigPaintColor | undefined;
  opacity?: number | undefined;
  imageHash?: string | undefined;
}

export interface FigAutoLayout {
  mode: string;
  spacing?: number | undefined;
  paddingTop?: number | undefined;
  paddingRight?: number | undefined;
  paddingBottom?: number | undefined;
  paddingLeft?: number | undefined;
}

export interface FigDecodedNode {
  id: string;
  name: string;
  type: string;
  parentId?: string | undefined;
  childrenIds?: string[] | undefined;
  box?: { x: number; y: number; w: number; h: number } | undefined;
  fills?: FigExtractedPaint[] | undefined;
  strokes?: FigExtractedPaint[] | undefined;
  strokeWeight?: number | undefined;
  cornerRadius?: number | undefined;
  opacity?: number | undefined;
  characters?: string | undefined;
  fontName?: { family: string; style: string } | undefined;
  fontSize?: number | undefined;
  autoLayout?: FigAutoLayout | undefined;
  effectsCount?: number | undefined;
  componentRef?: string | undefined;
}

export interface FigDecodeResult {
  format: "fig" | "jam" | "deck" | "unknown";
  nodes: FigDecodedNode[];
  images: Map<string, Uint8Array>;
  thumbnail: Uint8Array | null;
  meta: Record<string, unknown> | null;
  fonts: Array<{ family: string; styles: string[] }>;
  warnings: string[];
  decoded: boolean;
  source: "zip" | "raw";
  nodeCount: number;
}

const PRELUDES: ReadonlyArray<{ magic: string; format: FigDecodeResult["format"] }> = [
  { magic: "fig-kiwi", format: "fig" },
  { magic: "fig-jam.", format: "jam" },
  { magic: "fig-deck", format: "deck" },
];

const TYPE_MAP: Record<string, string> = {
  ROUNDED_RECTANGLE: "RECTANGLE",
  SYMBOL: "COMPONENT",
};

interface FigGuid {
  sessionID?: number;
  localID?: number;
}

interface FigMatrix {
  m00?: number;
  m01?: number;
  m02?: number;
  m10?: number;
  m11?: number;
  m12?: number;
}

interface FigPaint {
  type?: string;
  color?: { r?: number; g?: number; b?: number; a?: number };
  opacity?: number;
  visible?: boolean;
  image?: { hash?: Uint8Array | number[] };
}

interface FigNodeChange {
  guid?: FigGuid;
  parentIndex?: { guid?: FigGuid; position?: string };
  type?: string;
  name?: string;
  size?: { x?: number; y?: number };
  transform?: FigMatrix;
  fillPaints?: FigPaint[];
  strokePaints?: FigPaint[];
  strokeWeight?: number;
  cornerRadius?: number;
  rectangleTopLeftCornerRadius?: number;
  opacity?: number;
  visible?: boolean;
  fontName?: { family?: string; style?: string };
  fontSize?: number;
  textData?: { characters?: string };
  stackMode?: string;
  stackSpacing?: number;
  stackVerticalPadding?: number;
  stackHorizontalPadding?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  effects?: unknown[];
  symbolData?: { symbolID?: FigGuid };
}

const IDENTITY: Required<FigMatrix> = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

const zstdDecompressSync = (
  zlib as unknown as {
    zstdDecompressSync?: (buf: Uint8Array) => Buffer;
  }
).zstdDecompressSync;

function asciiAt(bytes: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = start; i < start + len && i < bytes.length; i += 1) {
    s += String.fromCharCode(bytes[i] ?? 0);
  }
  return s;
}

function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

function detectPrelude(bytes: Uint8Array): FigDecodeResult["format"] | null {
  if (bytes.length < 8) return null;
  const header = asciiAt(bytes, 0, 8);
  return PRELUDES.find((p) => p.magic === header)?.format ?? null;
}

function decompressChunk(data: Uint8Array): Uint8Array {
  if (data.length >= 4 && data[0] === 0x28 && data[1] === 0xb5 && data[2] === 0x2f && data[3] === 0xfd) {
    if (typeof zstdDecompressSync !== "function") {
      throw new Error("Zstd-compressed Figma chunk requires Node >= 22.15 (zlib.zstdDecompressSync)");
    }
    return new Uint8Array(zstdDecompressSync(data));
  }
  try {
    return new Uint8Array(zlib.inflateRawSync(data));
  } catch {
    return new Uint8Array(zlib.inflateSync(data));
  }
}

function decodeCanvasPayload(bytes: Uint8Array): {
  format: FigDecodeResult["format"];
  message: { nodeChanges?: FigNodeChange[] };
} {
  const format = detectPrelude(bytes);
  if (!format) {
    throw new Error(`Unexpected Figma binary header "${asciiAt(bytes, 0, 8)}"`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12; // 8-byte magic + 4-byte uint32 version
  const chunks: Uint8Array[] = [];
  while (offset + 4 <= bytes.length && chunks.length < 2) {
    const len = view.getUint32(offset, true);
    offset += 4;
    if (len === 0 || offset + len > bytes.length) break;
    chunks.push(bytes.subarray(offset, offset + len));
    offset += len;
  }
  const schemaChunk = chunks[0];
  const messageChunk = chunks[1];
  if (!schemaChunk || !messageChunk) {
    throw new Error("Missing schema or message chunk in Figma canvas payload");
  }
  const schema = decodeBinarySchema(decompressChunk(schemaChunk));
  const message = decodeKiwiMessage(schema, "Message", decompressChunk(messageChunk)) as {
    nodeChanges?: FigNodeChange[];
  };
  return { format, message };
}

function guidKey(guid: FigGuid | undefined): string | null {
  if (!guid || typeof guid.sessionID !== "number" || typeof guid.localID !== "number") return null;
  return `${guid.sessionID}:${guid.localID}`;
}

function withDefaults(m: FigMatrix | undefined): Required<FigMatrix> {
  if (!m) return IDENTITY;
  return {
    m00: m.m00 ?? 1,
    m01: m.m01 ?? 0,
    m02: m.m02 ?? 0,
    m10: m.m10 ?? 0,
    m11: m.m11 ?? 1,
    m12: m.m12 ?? 0,
  };
}

function composeMatrix(p: Required<FigMatrix>, n: Required<FigMatrix>): Required<FigMatrix> {
  return {
    m00: p.m00 * n.m00 + p.m01 * n.m10,
    m01: p.m00 * n.m01 + p.m01 * n.m11,
    m02: p.m00 * n.m02 + p.m01 * n.m12 + p.m02,
    m10: p.m10 * n.m00 + p.m11 * n.m10,
    m11: p.m10 * n.m01 + p.m11 * n.m11,
    m12: p.m10 * n.m02 + p.m11 * n.m12 + p.m12,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function hashHex(hash: Uint8Array | number[]): string | null {
  const arr = hash instanceof Uint8Array ? hash : Uint8Array.from(hash);
  if (arr.length === 0) return null;
  let out = "";
  for (const b of arr) out += b.toString(16).padStart(2, "0");
  return out.toLowerCase();
}

function mapPaints(paints: FigPaint[] | undefined, images: Map<string, Uint8Array>): FigExtractedPaint[] {
  if (!Array.isArray(paints)) return [];
  const out: FigExtractedPaint[] = [];
  for (const paint of paints) {
    if (!paint || paint.visible === false) continue;
    const type = paint.type ?? "SOLID";
    const entry: FigExtractedPaint = { type };
    if (paint.color) {
      entry.color = {
        r: paint.color.r ?? 0,
        g: paint.color.g ?? 0,
        b: paint.color.b ?? 0,
        a: paint.color.a ?? 1,
      };
    }
    if (typeof paint.opacity === "number") entry.opacity = paint.opacity;
    if (type === "IMAGE" && paint.image?.hash) {
      const hex = hashHex(paint.image.hash);
      if (hex) {
        entry.imageHash = hex;
        if (images.has(hex)) entry.opacity = entry.opacity ?? 1;
      }
    }
    out.push(entry);
  }
  return out;
}

function buildNodes(
  message: { nodeChanges?: FigNodeChange[] },
  images: Map<string, Uint8Array>,
): {
  nodes: FigDecodedNode[];
  fonts: Array<{ family: string; styles: string[] }>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const changes = Array.isArray(message.nodeChanges) ? message.nodeChanges : [];
  if (changes.length === 0) {
    return { nodes: [], fonts: [], warnings: ["Figma canvas contains no nodeChanges."] };
  }

  const byGuid = new Map<string, FigNodeChange>();
  const childrenOf = new Map<string, Array<{ key: string; position: string }>>();
  let rootKey: string | null = null;

  for (const change of changes) {
    const key = guidKey(change.guid);
    if (!key) continue;
    byGuid.set(key, change);
    const parentKey = guidKey(change.parentIndex?.guid);
    if (parentKey) {
      const list = childrenOf.get(parentKey) ?? [];
      list.push({ key, position: change.parentIndex?.position ?? "" });
      childrenOf.set(parentKey, list);
    } else if (change.type === "DOCUMENT" || rootKey === null) {
      if (change.type === "DOCUMENT" || rootKey === null) rootKey = key;
    }
  }

  if (!rootKey) {
    return { nodes: [], fonts: [], warnings: ["No root DOCUMENT node found in Figma canvas."] };
  }

  const fontSet = new Map<string, Set<string>>();
  const visiting = new Set<string>();
  const flatNodes: FigDecodedNode[] = [];

  const visit = (key: string, parentId: string | undefined, parentMatrix: Required<FigMatrix>): FigDecodedNode | null => {
    if (visiting.has(key)) return null;
    const change = byGuid.get(key);
    if (!change || change.visible === false) return null;
    visiting.add(key);

    const local = withDefaults(change.transform);
    const abs = composeMatrix(parentMatrix, local);
    const nodeType = TYPE_MAP[change.type ?? ""] ?? change.type ?? "FRAME";

    const decodedNode: FigDecodedNode = {
      id: key,
      name: change.name ?? change.type ?? "node",
      type: nodeType,
      ...(parentId ? { parentId } : {}),
    };

    if (change.size && (typeof change.size.x === "number" || typeof change.size.y === "number")) {
      decodedNode.box = {
        x: round2(abs.m02),
        y: round2(abs.m12),
        w: round2(change.size.x ?? 0),
        h: round2(change.size.y ?? 0),
      };
    }

    const fills = mapPaints(change.fillPaints, images);
    if (fills.length) decodedNode.fills = fills;
    const strokes = mapPaints(change.strokePaints, images);
    if (strokes.length) decodedNode.strokes = strokes;
    if (typeof change.strokeWeight === "number" && change.strokeWeight > 0) {
      decodedNode.strokeWeight = round2(change.strokeWeight);
    }

    const radius = change.cornerRadius ?? change.rectangleTopLeftCornerRadius;
    if (typeof radius === "number" && radius > 0) {
      decodedNode.cornerRadius = round2(radius);
    }
    if (typeof change.opacity === "number" && change.opacity < 1) {
      decodedNode.opacity = round2(change.opacity);
    }

    if (change.type === "TEXT") {
      if (typeof change.textData?.characters === "string" && change.textData.characters.length > 0) {
        decodedNode.characters = change.textData.characters;
      }
      if (change.fontName?.family) {
        const family = change.fontName.family;
        const style = change.fontName.style ?? "Regular";
        decodedNode.fontName = { family, style };
        const set = fontSet.get(family) ?? new Set<string>();
        set.add(style);
        fontSet.set(family, set);
      }
      if (typeof change.fontSize === "number" && change.fontSize > 0) {
        decodedNode.fontSize = round2(change.fontSize);
      }
    }

    if (change.stackMode && change.stackMode !== "NONE") {
      decodedNode.autoLayout = {
        mode: change.stackMode,
        ...(typeof change.stackSpacing === "number" ? { spacing: round2(change.stackSpacing) } : {}),
        ...(typeof change.stackVerticalPadding === "number"
          ? { paddingTop: round2(change.stackVerticalPadding) }
          : {}),
        ...(typeof change.stackHorizontalPadding === "number"
          ? { paddingLeft: round2(change.stackHorizontalPadding) }
          : {}),
        ...(typeof change.stackPaddingRight === "number"
          ? { paddingRight: round2(change.stackPaddingRight) }
          : {}),
        ...(typeof change.stackPaddingBottom === "number"
          ? { paddingBottom: round2(change.stackPaddingBottom) }
          : {}),
      };
    }

    if (Array.isArray(change.effects) && change.effects.length > 0) {
      decodedNode.effectsCount = change.effects.length;
    }

    const symbolId = guidKey(change.symbolData?.symbolID);
    if (symbolId) decodedNode.componentRef = symbolId;

    flatNodes.push(decodedNode);

    const kids = childrenOf.get(key);
    if (kids?.length) {
      kids.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
      const childIds: string[] = [];
      for (const kid of kids) {
        const built = visit(kid.key, key, abs);
        if (built) childIds.push(built.id);
      }
      if (childIds.length) decodedNode.childrenIds = childIds;
    }

    visiting.delete(key);
    return decodedNode;
  };

  visit(rootKey, undefined, IDENTITY);
  const fonts = [...fontSet.entries()].map(([family, styles]) => ({
    family,
    styles: [...styles].sort(),
  }));
  return { nodes: flatNodes, fonts, warnings };
}

export async function decodeFigFile(input: Uint8Array): Promise<FigDecodeResult> {
  const warnings: string[] = [];
  let canvas: Uint8Array | null = null;
  let thumbnail: Uint8Array | null = null;
  let meta: Record<string, unknown> | null = null;
  const images = new Map<string, Uint8Array>();
  let source: "zip" | "raw" = "raw";
  let format: FigDecodeResult["format"] = "unknown";

  if (isZip(input)) {
    source = "zip";
    try {
      const files = unzipSync(input);
      for (const [name, data] of Object.entries(files)) {
        if (name.endsWith("/")) continue;
        if (name === "canvas.fig" || name.endsWith("/canvas.fig")) {
          canvas = data;
        } else if (name === "thumbnail.png" || name.endsWith("/thumbnail.png")) {
          thumbnail = data;
        } else if (name === "meta.json" || name.endsWith("/meta.json")) {
          try {
            const parsed = JSON.parse(new TextDecoder().decode(data)) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              meta = parsed as Record<string, unknown>;
            }
          } catch {
            // ignore corrupt meta.json
          }
        } else if (/(^|\/)images\//.test(name)) {
          const hash = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
          if (hash) images.set(hash, data);
        }
      }
    } catch (err) {
      warnings.push(`zip: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    const rawFormat = detectPrelude(input);
    if (rawFormat) {
      format = rawFormat;
      canvas = input;
    } else {
      warnings.push("Input is neither a ZIP-packaged .fig/.jam/.deck nor a raw fig-kiwi stream.");
    }
  }

  let nodes: FigDecodedNode[] = [];
  let fonts: Array<{ family: string; styles: string[] }> = [];
  let decoded = false;

  if (canvas) {
    try {
      const payload = decodeCanvasPayload(canvas);
      format = payload.format;
      const built = buildNodes(payload.message, images);
      nodes = built.nodes;
      fonts = built.fonts;
      decoded = nodes.length > 0;
      for (const w of built.warnings) warnings.push(w);
    } catch (err) {
      warnings.push(`kiwi: ${err instanceof Error ? err.message : String(err)} (degraded to assets-only)`);
    }
  }

  return {
    format,
    nodes,
    images,
    thumbnail,
    meta,
    fonts,
    warnings,
    decoded,
    source,
    nodeCount: nodes.length,
  };
}
