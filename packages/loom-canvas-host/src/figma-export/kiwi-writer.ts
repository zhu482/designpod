import { deflateSync } from "fflate";
import type { FigMessageInput, KiwiDefinition, KiwiFieldDef, KiwiSchema } from "./fig-schema";
import { FIG_CLIPBOARD_SCHEMA, FIG_CLIPBOARD_SCHEMA_VERSION } from "./fig-schema";

const KIWI_PRIMITIVE_TYPES = [
  "bool",
  "byte",
  "int",
  "uint",
  "float",
  "string",
  "int64",
  "uint64",
] as const;

const KIWI_KINDS: Record<KiwiDefinition["kind"], number> = {
  ENUM: 0,
  STRUCT: 1,
  MESSAGE: 2,
};

const FIG_KIWI_MAGIC = new Uint8Array([0x66, 0x69, 0x67, 0x2d, 0x6b, 0x69, 0x77, 0x69]); // "fig-kiwi"

const int32Scratch = new Int32Array(1);
const float32Scratch = new Float32Array(int32Scratch.buffer);
const utf8Encoder = new TextEncoder();

export interface FigmaClipboardMeta {
  readonly dataType: "scene";
  readonly fileKey: string;
  readonly pasteID: number;
}

export class KiwiWriter {
  private data: Uint8Array;
  private length = 0;

  constructor(initialCapacity = 512) {
    this.data = new Uint8Array(initialCapacity);
  }

  private growBy(amount: number): void {
    const needed = this.length + amount;
    if (needed <= this.data.length) return;
    let nextCap = this.data.length << 1;
    while (nextCap < needed) nextCap <<= 1;
    const next = new Uint8Array(nextCap);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }

  toUint8Array(): Uint8Array {
    return this.data.slice(0, this.length);
  }

  writeByte(value: number): void {
    const idx = this.length;
    this.growBy(1);
    this.data[idx] = value & 0xff;
    this.length = idx + 1;
  }

  writeBool(value: boolean): void {
    this.writeByte(value ? 1 : 0);
  }

  writeBytes(bytes: Uint8Array): void {
    const idx = this.length;
    this.growBy(bytes.length);
    this.data.set(bytes, idx);
    this.length = idx + bytes.length;
  }

  writeByteArray(bytes: Uint8Array): void {
    this.writeVarUint(bytes.length);
    this.writeBytes(bytes);
  }

  writeVarUint(value: number): void {
    let v = value >>> 0;
    do {
      const b = v & 127;
      v >>>= 7;
      this.writeByte(v !== 0 ? b | 128 : b);
    } while (v !== 0);
  }

  writeVarInt(value: number): void {
    const v = value | 0;
    this.writeVarUint(v < 0 ? (~v << 1) | 1 : v << 1);
  }

  writeVarUint64(value: bigint): void {
    let v = BigInt.asUintN(64, value);
    for (let i = 0; v > 127n && i < 8; i += 1) {
      this.writeByte(Number(v & 127n) | 128);
      v >>= 7n;
    }
    this.writeByte(Number(v));
  }

  writeVarInt64(value: bigint): void {
    const encoded = value < 0n ? (~value << 1n) | 1n : value << 1n;
    this.writeVarUint64(encoded);
  }

  writeVarFloat(value: number): void {
    const safe = Number.isFinite(value) ? value : 0;
    float32Scratch[0] = safe;
    let bits = int32Scratch[0] ?? 0;
    bits = (bits >>> 23) | (bits << 9);
    if ((bits & 255) === 0) {
      this.writeByte(0);
      return;
    }
    const idx = this.length;
    this.growBy(4);
    this.data[idx] = bits & 0xff;
    this.data[idx + 1] = (bits >> 8) & 0xff;
    this.data[idx + 2] = (bits >> 16) & 0xff;
    this.data[idx + 3] = (bits >> 24) & 0xff;
    this.length = idx + 4;
  }

  writeString(value: string): void {
    const encoded = utf8Encoder.encode(value);
    const idx = this.length;
    this.growBy(encoded.length + 1);
    this.data.set(encoded, idx);
    this.data[idx + encoded.length] = 0;
    this.length = idx + encoded.length + 1;
  }
}

export function encodeBinarySchema(schema: KiwiSchema): Uint8Array {
  const indexByName = new Map<string, number>();
  schema.definitions.forEach((def, idx) => {
    indexByName.set(def.name, idx);
  });

  const writer = new KiwiWriter(4096);
  writer.writeVarUint(schema.definitions.length);
  for (const def of schema.definitions) {
    writer.writeString(def.name);
    writer.writeByte(KIWI_KINDS[def.kind]);
    writer.writeVarUint(def.fields.length);
    for (const field of def.fields) {
      writer.writeString(field.name);
      let rawType = 0;
      if (def.kind !== "ENUM" && field.type) {
        const primIdx = KIWI_PRIMITIVE_TYPES.indexOf(
          field.type as (typeof KIWI_PRIMITIVE_TYPES)[number],
        );
        if (primIdx >= 0) {
          rawType = ~primIdx;
        } else {
          const targetIdx = indexByName.get(field.type);
          if (targetIdx === undefined) {
            throw new Error(
              `Unknown Kiwi field type '${field.type}' in '${def.name}.${field.name}'`,
            );
          }
          rawType = targetIdx;
        }
      }
      writer.writeVarInt(rawType);
      writer.writeBool(field.isArray);
      writer.writeVarUint(field.value);
    }
  }
  return writer.toUint8Array();
}

function toUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return new Uint8Array(value as number[]);
  return new Uint8Array(0);
}

export function encodeKiwiMessage(schema: KiwiSchema, rootName: string, value: object): Uint8Array {
  const byName = new Map<string, KiwiDefinition>();
  for (const def of schema.definitions) byName.set(def.name, def);

  const writer = new KiwiWriter(8192);

  const writeSingleValue = (typeName: string, v: unknown): void => {
    switch (typeName) {
      case "bool":
        writer.writeBool(Boolean(v));
        return;
      case "byte":
        writer.writeByte(Number(v ?? 0));
        return;
      case "int":
        writer.writeVarInt(Number(v ?? 0));
        return;
      case "uint":
        writer.writeVarUint(Number(v ?? 0));
        return;
      case "float":
        writer.writeVarFloat(Number(v ?? 0));
        return;
      case "string":
        writer.writeString(typeof v === "string" ? v : String(v ?? ""));
        return;
      case "int64":
        writer.writeVarInt64(
          BigInt(typeof v === "bigint" || typeof v === "number" || typeof v === "string" ? v : 0),
        );
        return;
      case "uint64":
        writer.writeVarUint64(
          BigInt(typeof v === "bigint" || typeof v === "number" || typeof v === "string" ? v : 0),
        );
        return;
      default: {
        const def = byName.get(typeName);
        if (!def) throw new Error(`Unknown Kiwi definition '${typeName}'`);
        if (def.kind === "ENUM") {
          const found = def.fields.find((item) => item.name === v || item.value === v);
          if (!found) {
            throw new Error(`Unknown enum value '${String(v)}' for '${def.name}'`);
          }
          writer.writeVarUint(found.value);
          return;
        }
        const obj = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
        writeDefinition(def, obj);
      }
    }
  };

  const writeFieldValue = (field: KiwiFieldDef, v: unknown): void => {
    if (!field.type) return;
    if (field.isArray) {
      if (field.type === "byte") {
        writer.writeByteArray(toUint8Array(v));
        return;
      }
      const list = Array.isArray(v) ? v : [];
      writer.writeVarUint(list.length);
      for (const item of list) {
        writeSingleValue(field.type, item);
      }
      return;
    }
    writeSingleValue(field.type, v);
  };

  const writeDefinition = (def: KiwiDefinition, obj: Record<string, unknown>): void => {
    if (def.kind === "STRUCT") {
      for (const field of def.fields) {
        if (obj[field.name] === undefined) {
          throw new Error(`Missing required field '${field.name}' in struct '${def.name}'`);
        }
        writeFieldValue(field, obj[field.name]);
      }
      return;
    }
    for (const field of def.fields) {
      if (obj[field.name] !== undefined) {
        writer.writeVarUint(field.value);
        writeFieldValue(field, obj[field.name]);
      }
    }
    writer.writeVarUint(0);
  };

  const root = byName.get(rootName);
  if (!root || root.kind === "ENUM") {
    throw new Error(`Kiwi root definition '${rootName}' not found`);
  }
  writeDefinition(root, value as Record<string, unknown>);
  return writer.toUint8Array();
}

let cachedCompressedSchema: Uint8Array | null = null;

function getCompressedSchemaBytes(): Uint8Array {
  if (!cachedCompressedSchema) {
    const raw = encodeBinarySchema(FIG_CLIPBOARD_SCHEMA);
    cachedCompressedSchema = deflateSync(raw, { level: 6 });
  }
  return cachedCompressedSchema;
}

export function encodeFigKiwiBytes(
  message: FigMessageInput,
  version = FIG_CLIPBOARD_SCHEMA_VERSION,
): Uint8Array {
  const compressedSchema = getCompressedSchemaBytes();
  const dataRaw = encodeKiwiMessage(FIG_CLIPBOARD_SCHEMA, "Message", message);
  const compressedData = deflateSync(dataRaw, { level: 6 });

  const totalSize =
    FIG_KIWI_MAGIC.length + 4 + 4 + compressedSchema.length + 4 + compressedData.length;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  out.set(FIG_KIWI_MAGIC, 0);
  let offset = FIG_KIWI_MAGIC.length;
  view.setUint32(offset, version, true);
  offset += 4;
  view.setUint32(offset, compressedSchema.length, true);
  offset += 4;
  out.set(compressedSchema, offset);
  offset += compressedSchema.length;
  view.setUint32(offset, compressedData.length, true);
  offset += 4;
  out.set(compressedData, offset);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 32768;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function encodeUtf8Base64(text: string): string {
  return bytesToBase64(utf8Encoder.encode(text));
}

export function composeFigmaClipboardHtml(
  figBytes: Uint8Array,
  meta: FigmaClipboardMeta = {
    dataType: "scene",
    fileKey: "DESIGNPOD_EXPORT",
    pasteID: Math.floor(Math.random() * 1_000_000_000),
  },
): string {
  const metaBase64 = encodeUtf8Base64(JSON.stringify(meta));
  const bufferBase64 = bytesToBase64(figBytes);
  return `<meta charset="utf-8"><div><span data-metadata="<!--(figmeta)${metaBase64}(/figmeta)-->"></span><span data-buffer="<!--(figma)${bufferBase64}(/figma)-->"></span></div>`;
}

function fallbackExecCommandCopyHtml(html: string, plainText?: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const container = document.createElement("div");
  container.setAttribute("contenteditable", "true");
  container.style.cssText =
    "position:fixed;left:-99999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;";
  container.innerHTML = html;
  document.body.appendChild(container);
  const selection = window.getSelection();
  const prevRanges: Range[] = [];
  if (selection) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      prevRanges.push(selection.getRangeAt(i));
    }
  }
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.clipboardData?.setData("text/html", html);
    if (plainText !== undefined) {
      event.clipboardData?.setData("text/plain", plainText);
    }
  };
  document.addEventListener("copy", onCopy, true);
  try {
    const range = document.createRange();
    range.selectNodeContents(container);
    selection?.removeAllRanges();
    selection?.addRange(range);
    return document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
    selection?.removeAllRanges();
    for (const prev of prevRanges) selection?.addRange(prev);
    container.remove();
  }
}

/**
 * Writes Figma's `text/html` envelope to the system clipboard (optionally alongside
 * a `text/plain` marker so in-canvas Cmd+C/Cmd+V still clones the card locally while
 * Cmd+V in Figma pastes native editable layers).
 * Prefers synchronous `ClipboardItem({ "text/html": blobPromise })` to preserve
 * Safari/Chromium user activation across async image fetches, then falls back
 * to awaited `ClipboardItem` and `execCommand("copy")`.
 */
export async function writeFigmaHtmlToSystemClipboard(
  htmlPromise: Promise<string>,
  options?: { readonly plainText?: string },
): Promise<string> {
  const plainText = options?.plainText;
  const canUseClipboardItem =
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined";

  if (canUseClipboardItem) {
    let resolvedHtml: string | null = null;
    const blobPromise = htmlPromise.then((html) => {
      resolvedHtml = html;
      return new Blob([html], { type: "text/html" });
    });
    const asyncPayload: Record<string, Blob | Promise<Blob>> = { "text/html": blobPromise };
    if (plainText !== undefined) {
      asyncPayload["text/plain"] = Promise.resolve(new Blob([plainText], { type: "text/plain" }));
    }
    try {
      await navigator.clipboard.write([new ClipboardItem(asyncPayload)]);
      return resolvedHtml ?? (await htmlPromise);
    } catch {
      const html = resolvedHtml ?? (await htmlPromise);
      const syncPayload: Record<string, Blob> = {
        "text/html": new Blob([html], { type: "text/html" }),
      };
      if (plainText !== undefined) {
        syncPayload["text/plain"] = new Blob([plainText], { type: "text/plain" });
      }
      try {
        await navigator.clipboard.write([new ClipboardItem(syncPayload)]);
        return html;
      } catch {
        if (fallbackExecCommandCopyHtml(html, plainText)) return html;
        throw new Error("Clipboard write permission denied");
      }
    }
  }

  const html = await htmlPromise;
  if (fallbackExecCommandCopyHtml(html, plainText)) return html;
  throw new Error("System clipboard HTML API is unavailable in this environment");
}
