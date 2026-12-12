/**
 * Minimal, dependency-free Evan Wallace Kiwi binary schema & message codec.
 * Used for decoding Figma `.fig` / `.jam` / `.deck` (`canvas.fig`) payloads offline.
 */

const KIWI_TYPES = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"] as const;
const KIWI_KINDS = ["ENUM", "STRUCT", "MESSAGE"] as const;

export type KiwiFieldKind = "ENUM" | "STRUCT" | "MESSAGE";

export interface KiwiField {
  name: string;
  type: string | null;
  isArray: boolean;
  value: number;
}

export interface KiwiDefinition {
  name: string;
  kind: KiwiFieldKind;
  fields: KiwiField[];
}

export interface KiwiSchema {
  definitions: KiwiDefinition[];
}

const int32View = new Int32Array(1);
const float32View = new Float32Array(int32View.buffer);
const utf8Decoder = new TextDecoder();
const utf8Encoder = new TextEncoder();

export class KiwiByteBuffer {
  private data: Uint8Array;
  private index = 0;
  length: number;

  constructor(initial?: Uint8Array) {
    this.data = initial ?? new Uint8Array(256);
    this.length = initial ? initial.length : 0;
  }

  toUint8Array(): Uint8Array {
    return this.data.subarray(0, this.length);
  }

  readByte(): number {
    if (this.index + 1 > this.length) {
      throw new Error("Kiwi buffer readByte out of bounds");
    }
    return this.data[this.index++]!;
  }

  readByteArray(): Uint8Array {
    const len = this.readVarUint();
    const start = this.index;
    const end = start + len;
    if (end > this.length) {
      throw new Error("Kiwi buffer readByteArray out of bounds");
    }
    this.index = end;
    return this.data.slice(start, end);
  }

  readVarFloat(): number {
    const idx = this.index;
    if (idx + 1 > this.length) {
      throw new Error("Kiwi buffer readVarFloat out of bounds");
    }
    const first = this.data[idx]!;
    if (first === 0) {
      this.index = idx + 1;
      return 0;
    }
    if (idx + 4 > this.length) {
      throw new Error("Kiwi buffer readVarFloat out of bounds");
    }
    let bits =
      first |
      (this.data[idx + 1]! << 8) |
      (this.data[idx + 2]! << 16) |
      (this.data[idx + 3]! << 24);
    this.index = idx + 4;
    bits = (bits << 23) | (bits >>> 9);
    int32View[0] = bits;
    return float32View[0]!;
  }

  readVarUint(): number {
    let value = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = this.readByte();
      value |= (byte & 127) << shift;
      shift += 7;
    } while ((byte & 128) !== 0 && shift < 35);
    return value >>> 0;
  }

  readVarInt(): number {
    const value = this.readVarUint() | 0;
    return (value & 1) !== 0 ? ~(value >>> 1) : value >>> 1;
  }

  readVarUint64(): bigint {
    let value = 0n;
    let shift = 0n;
    let byte = 0;
    while (((byte = this.readByte()) & 128) !== 0 && shift < 56n) {
      value |= BigInt(byte & 127) << shift;
      shift += 7n;
    }
    value |= BigInt(byte) << shift;
    return value;
  }

  readVarInt64(): bigint {
    let value = this.readVarUint64();
    const sign = value & 1n;
    value >>= 1n;
    return sign !== 0n ? ~value : value;
  }

  readString(): string {
    const start = this.index;
    while (this.index < this.length && this.data[this.index] !== 0) {
      this.index += 1;
    }
    if (this.index >= this.length) {
      throw new Error("Kiwi buffer unterminated string");
    }
    const str = utf8Decoder.decode(this.data.subarray(start, this.index));
    this.index += 1;
    return str;
  }

  private growBy(amount: number): void {
    if (this.length + amount > this.data.length) {
      const next = new Uint8Array((this.length + amount) << 1);
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    this.length += amount;
  }

  writeByte(value: number): void {
    const idx = this.length;
    this.growBy(1);
    this.data[idx] = value & 0xff;
  }

  writeByteArray(bytes: Uint8Array): void {
    this.writeVarUint(bytes.length);
    const idx = this.length;
    this.growBy(bytes.length);
    this.data.set(bytes, idx);
  }

  writeVarFloat(value: number): void {
    float32View[0] = value;
    let bits = int32View[0]!;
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
  }

  writeVarUint(value: number): void {
    let v = value >>> 0;
    do {
      const byte = v & 127;
      v >>>= 7;
      this.writeByte(v !== 0 ? byte | 128 : byte);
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

  writeString(value: string): void {
    const encoded = utf8Encoder.encode(value);
    const idx = this.length;
    this.growBy(encoded.length + 1);
    this.data.set(encoded, idx);
    this.data[idx + encoded.length] = 0;
  }
}

export function decodeBinarySchema(input: Uint8Array): KiwiSchema {
  const bb = new KiwiByteBuffer(input);
  const defCount = bb.readVarUint();
  const rawDefs: Array<{
    name: string;
    kind: KiwiFieldKind;
    fields: Array<{ name: string; typeId: number | null; isArray: boolean; value: number }>;
  }> = [];

  for (let i = 0; i < defCount; i += 1) {
    const defName = bb.readString();
    const kindByte = bb.readByte();
    const kind = KIWI_KINDS[kindByte];
    if (!kind) {
      throw new Error(`Invalid Kiwi definition kind: ${kindByte}`);
    }
    const fieldCount = bb.readVarUint();
    const fields: Array<{ name: string; typeId: number | null; isArray: boolean; value: number }> =
      [];
    for (let j = 0; j < fieldCount; j += 1) {
      const fieldName = bb.readString();
      const rawType = bb.readVarInt();
      const isArray = (bb.readByte() & 1) !== 0;
      const value = bb.readVarUint();
      fields.push({
        name: fieldName,
        typeId: kind === "ENUM" ? null : rawType,
        isArray,
        value,
      });
    }
    rawDefs.push({ name: defName, kind, fields });
  }

  const definitions: KiwiDefinition[] = rawDefs.map((def) => ({
    name: def.name,
    kind: def.kind,
    fields: def.fields.map((field) => {
      let resolvedType: string | null = null;
      if (field.typeId !== null) {
        if (field.typeId < 0) {
          const primitive = KIWI_TYPES[~field.typeId];
          if (!primitive) throw new Error(`Invalid Kiwi primitive type index ${field.typeId}`);
          resolvedType = primitive;
        } else {
          const target = rawDefs[field.typeId];
          if (!target) throw new Error(`Invalid Kiwi definition type index ${field.typeId}`);
          resolvedType = target.name;
        }
      }
      return {
        name: field.name,
        type: resolvedType,
        isArray: field.isArray,
        value: field.value,
      };
    }),
  }));

  return { definitions };
}

export function encodeBinarySchema(schema: KiwiSchema): Uint8Array {
  const bb = new KiwiByteBuffer();
  const defIndex = new Map<string, number>();
  schema.definitions.forEach((def, index) => defIndex.set(def.name, index));

  bb.writeVarUint(schema.definitions.length);
  for (const def of schema.definitions) {
    bb.writeString(def.name);
    bb.writeByte(KIWI_KINDS.indexOf(def.kind));
    bb.writeVarUint(def.fields.length);
    for (const field of def.fields) {
      bb.writeString(field.name);
      if (def.kind === "ENUM" || field.type === null) {
        bb.writeVarInt(0);
      } else {
        const primitiveIdx = (KIWI_TYPES as readonly string[]).indexOf(field.type);
        if (primitiveIdx >= 0) {
          bb.writeVarInt(~primitiveIdx);
        } else {
          const refIdx = defIndex.get(field.type);
          if (refIdx === undefined) throw new Error(`Unknown Kiwi type "${field.type}"`);
          bb.writeVarInt(refIdx);
        }
      }
      bb.writeByte(field.isArray ? 1 : 0);
      bb.writeVarUint(field.value);
    }
  }
  return bb.toUint8Array();
}

function toJsonSafeInt64(value: bigint): number | string {
  if (value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  return value.toString();
}

export function decodeKiwiMessage(
  schema: KiwiSchema,
  rootName: string,
  input: Uint8Array,
): Record<string, unknown> {
  const byName = new Map<string, KiwiDefinition>();
  const enumByValue = new Map<string, Map<number, string>>();
  const messageByFieldId = new Map<string, Map<number, KiwiField>>();

  for (const def of schema.definitions) {
    byName.set(def.name, def);
    if (def.kind === "ENUM") {
      const m = new Map<number, string>();
      for (const f of def.fields) m.set(f.value, f.name);
      enumByValue.set(def.name, m);
    } else if (def.kind === "MESSAGE") {
      const m = new Map<number, KiwiField>();
      for (const f of def.fields) m.set(f.value, f);
      messageByFieldId.set(def.name, m);
    }
  }

  const bb = new KiwiByteBuffer(input);

  const readSingleValue = (type: string): unknown => {
    switch (type) {
      case "bool":
        return bb.readByte() !== 0;
      case "byte":
        return bb.readByte();
      case "int":
        return bb.readVarInt();
      case "uint":
        return bb.readVarUint();
      case "float":
        return bb.readVarFloat();
      case "string":
        return bb.readString();
      case "int64":
        return toJsonSafeInt64(bb.readVarInt64());
      case "uint64":
        return toJsonSafeInt64(bb.readVarUint64());
      default: {
        const def = byName.get(type);
        if (!def) throw new Error(`Unknown Kiwi definition: ${type}`);
        if (def.kind === "ENUM") {
          const raw = bb.readVarUint();
          return enumByValue.get(type)?.get(raw) ?? String(raw);
        }
        return readDefinition(def);
      }
    }
  };

  const readFieldValue = (field: KiwiField): unknown => {
    if (!field.type) return undefined;
    if (field.isArray) {
      if (field.type === "byte") {
        return bb.readByteArray();
      }
      const count = bb.readVarUint();
      const arr: unknown[] = new Array(count);
      for (let i = 0; i < count; i += 1) {
        arr[i] = readSingleValue(field.type);
      }
      return arr;
    }
    return readSingleValue(field.type);
  };

  const readDefinition = (def: KiwiDefinition): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (def.kind === "STRUCT") {
      for (const field of def.fields) {
        out[field.name] = readFieldValue(field);
      }
      return out;
    }
    const fieldMap = messageByFieldId.get(def.name);
    for (;;) {
      const id = bb.readVarUint();
      if (id === 0) break;
      const field = fieldMap?.get(id);
      if (!field) {
        throw new Error(`Attempted to parse invalid Kiwi field id ${id} in ${def.name}`);
      }
      out[field.name] = readFieldValue(field);
    }
    return out;
  };

  const root = byName.get(rootName);
  if (!root || root.kind === "ENUM") {
    throw new Error(`Kiwi root definition "${rootName}" not found`);
  }
  return readDefinition(root);
}

export function encodeKiwiMessage(
  schema: KiwiSchema,
  rootName: string,
  value: Record<string, unknown>,
): Uint8Array {
  const byName = new Map<string, KiwiDefinition>();
  for (const def of schema.definitions) byName.set(def.name, def);

  const bb = new KiwiByteBuffer();

  const writeSingleValue = (type: string, v: unknown): void => {
    switch (type) {
      case "bool":
        bb.writeByte(v ? 1 : 0);
        return;
      case "byte":
        bb.writeByte(Number(v ?? 0));
        return;
      case "int":
        bb.writeVarInt(Number(v ?? 0));
        return;
      case "uint":
        bb.writeVarUint(Number(v ?? 0));
        return;
      case "float":
        bb.writeVarFloat(Number(v ?? 0));
        return;
      case "string":
        bb.writeString(typeof v === "string" ? v : String(v ?? ""));
        return;
      case "int64":
        bb.writeVarInt64(
          BigInt(typeof v === "bigint" || typeof v === "number" || typeof v === "string" ? v : 0),
        );
        return;
      case "uint64":
        bb.writeVarUint64(
          BigInt(typeof v === "bigint" || typeof v === "number" || typeof v === "string" ? v : 0),
        );
        return;
      default: {
        const def = byName.get(type);
        if (!def) throw new Error(`Unknown Kiwi type "${type}"`);
        if (def.kind === "ENUM") {
          const found = def.fields.find((f) => f.name === v || f.value === v);
          bb.writeVarUint(found ? found.value : Number(v ?? 0));
          return;
        }
        writeDefinition(def, (v && typeof v === "object" ? v : {}) as Record<string, unknown>);
      }
    }
  };

  const writeFieldValue = (field: KiwiField, v: unknown): void => {
    if (!field.type) return;
    if (field.isArray) {
      if (field.type === "byte") {
        bb.writeByteArray(v instanceof Uint8Array ? v : new Uint8Array((v as number[]) ?? []));
        return;
      }
      const list = Array.isArray(v) ? v : [];
      bb.writeVarUint(list.length);
      for (const item of list) writeSingleValue(field.type, item);
      return;
    }
    writeSingleValue(field.type, v);
  };

  const writeDefinition = (def: KiwiDefinition, obj: Record<string, unknown>): void => {
    if (def.kind === "STRUCT") {
      for (const field of def.fields) writeFieldValue(field, obj[field.name]);
      return;
    }
    for (const field of def.fields) {
      if (obj[field.name] !== undefined) {
        bb.writeVarUint(field.value);
        writeFieldValue(field, obj[field.name]);
      }
    }
    bb.writeVarUint(0);
  };

  const root = byName.get(rootName);
  if (!root || root.kind === "ENUM") throw new Error(`Kiwi root "${rootName}" not found`);
  writeDefinition(root, value);
  return bb.toUint8Array();
}
