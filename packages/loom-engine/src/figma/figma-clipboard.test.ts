import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as zlib from "node:zlib";
import { extractFigmaClipboardPayload, parseFigmaShareUrl } from "@designpod/canvas-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { auditDesignSystemMarkdown } from "../design-system/compiler.js";
import { importFigmaFromBytes } from "./figma-import.js";
import type { KiwiSchema } from "./kiwi-decode.js";
import { encodeKiwiMessage, KiwiByteBuffer } from "./kiwi-decode.js";

const KIWI_TYPES = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
const KIWI_KINDS = ["ENUM", "STRUCT", "MESSAGE"];

function encodeBinarySchema(schema: KiwiSchema): Uint8Array {
  const indexByName = new Map<string, number>();
  schema.definitions.forEach((d, idx) => {
    indexByName.set(d.name, idx);
  });

  const bb = new KiwiByteBuffer();
  bb.writeVarUint(schema.definitions.length);
  for (const def of schema.definitions) {
    bb.writeString(def.name);
    bb.writeByte(KIWI_KINDS.indexOf(def.kind));
    bb.writeVarUint(def.fields.length);
    for (const field of def.fields) {
      bb.writeString(field.name);
      let rawType = 0;
      if (def.kind !== "ENUM" && field.type) {
        const primIdx = KIWI_TYPES.indexOf(field.type);
        rawType = primIdx >= 0 ? ~primIdx : (indexByName.get(field.type) ?? 0);
      }
      bb.writeVarInt(rawType);
      bb.writeByte(field.isArray ? 1 : 0);
      bb.writeVarUint(field.value);
    }
  }
  return bb.toUint8Array();
}

function buildTestFigKiwiBytes(): Uint8Array {
  const schema: KiwiSchema = {
    definitions: [
      {
        name: "GUID",
        kind: "STRUCT",
        fields: [
          { name: "sessionID", type: "uint", isArray: false, value: 1 },
          { name: "localID", type: "uint", isArray: false, value: 2 },
        ],
      },
      {
        name: "ParentIndex",
        kind: "STRUCT",
        fields: [
          { name: "guid", type: "GUID", isArray: false, value: 1 },
          { name: "position", type: "string", isArray: false, value: 2 },
        ],
      },
      {
        name: "Vector",
        kind: "STRUCT",
        fields: [
          { name: "x", type: "float", isArray: false, value: 1 },
          { name: "y", type: "float", isArray: false, value: 2 },
        ],
      },
      {
        name: "Matrix",
        kind: "STRUCT",
        fields: [
          { name: "m00", type: "float", isArray: false, value: 1 },
          { name: "m01", type: "float", isArray: false, value: 2 },
          { name: "m02", type: "float", isArray: false, value: 3 },
          { name: "m10", type: "float", isArray: false, value: 4 },
          { name: "m11", type: "float", isArray: false, value: 5 },
          { name: "m12", type: "float", isArray: false, value: 6 },
        ],
      },
      {
        name: "Color",
        kind: "STRUCT",
        fields: [
          { name: "r", type: "float", isArray: false, value: 1 },
          { name: "g", type: "float", isArray: false, value: 2 },
          { name: "b", type: "float", isArray: false, value: 3 },
          { name: "a", type: "float", isArray: false, value: 4 },
        ],
      },
      {
        name: "FontName",
        kind: "STRUCT",
        fields: [
          { name: "family", type: "string", isArray: false, value: 1 },
          { name: "style", type: "string", isArray: false, value: 2 },
        ],
      },
      {
        name: "AssetRef",
        kind: "MESSAGE",
        fields: [{ name: "key", type: "string", isArray: false, value: 1 }],
      },
      {
        name: "Alias",
        kind: "MESSAGE",
        fields: [
          { name: "assetRef", type: "AssetRef", isArray: false, value: 1 },
          { name: "guid", type: "GUID", isArray: false, value: 2 },
        ],
      },
      {
        name: "VarValue",
        kind: "MESSAGE",
        fields: [
          { name: "colorValue", type: "Color", isArray: false, value: 1 },
          { name: "alias", type: "Alias", isArray: false, value: 2 },
        ],
      },
      {
        name: "VarData",
        kind: "MESSAGE",
        fields: [
          { name: "dataType", type: "string", isArray: false, value: 1 },
          { name: "value", type: "VarValue", isArray: false, value: 2 },
        ],
      },
      {
        name: "VarEntry",
        kind: "MESSAGE",
        fields: [{ name: "variableData", type: "VarData", isArray: false, value: 1 }],
      },
      {
        name: "VarDataValues",
        kind: "MESSAGE",
        fields: [{ name: "entries", type: "VarEntry", isArray: true, value: 1 }],
      },
      {
        name: "Paint",
        kind: "MESSAGE",
        fields: [
          { name: "type", type: "string", isArray: false, value: 1 },
          { name: "color", type: "Color", isArray: false, value: 2 },
          { name: "opacity", type: "float", isArray: false, value: 3 },
          { name: "visible", type: "bool", isArray: false, value: 4 },
          { name: "colorVar", type: "VarData", isArray: false, value: 5 },
        ],
      },
      {
        name: "TextData",
        kind: "MESSAGE",
        fields: [{ name: "characters", type: "string", isArray: false, value: 1 }],
      },
      {
        name: "PropRef",
        kind: "MESSAGE",
        fields: [
          { name: "defID", type: "GUID", isArray: false, value: 1 },
          { name: "componentPropNodeField", type: "string", isArray: false, value: 2 },
        ],
      },
      {
        name: "PropValue",
        kind: "MESSAGE",
        fields: [
          { name: "textValue", type: "TextData", isArray: false, value: 1 },
          { name: "guidValue", type: "GUID", isArray: false, value: 2 },
        ],
      },
      {
        name: "PropAssignment",
        kind: "MESSAGE",
        fields: [
          { name: "defID", type: "GUID", isArray: false, value: 1 },
          { name: "value", type: "PropValue", isArray: false, value: 2 },
        ],
      },
      {
        name: "SymbolOverride",
        kind: "MESSAGE",
        fields: [
          { name: "guidPath", type: "GuidPath", isArray: false, value: 1 },
          { name: "strokePaints", type: "Paint", isArray: true, value: 2 },
        ],
      },
      {
        name: "SymbolData",
        kind: "MESSAGE",
        fields: [
          { name: "symbolID", type: "GUID", isArray: false, value: 1 },
          { name: "symbolOverrides", type: "SymbolOverride", isArray: true, value: 2 },
        ],
      },
      {
        name: "DerivedItem",
        kind: "MESSAGE",
        fields: [
          { name: "guidPath", type: "GuidPath", isArray: false, value: 1 },
          { name: "size", type: "Vector", isArray: false, value: 2 },
          { name: "transform", type: "Matrix", isArray: false, value: 3 },
        ],
      },
      {
        name: "GuidPath",
        kind: "MESSAGE",
        fields: [{ name: "guids", type: "GUID", isArray: true, value: 1 }],
      },
      {
        name: "Effect",
        kind: "MESSAGE",
        fields: [
          { name: "type", type: "string", isArray: false, value: 1 },
          { name: "visible", type: "bool", isArray: false, value: 2 },
          { name: "color", type: "Color", isArray: false, value: 3 },
          { name: "offset", type: "Vector", isArray: false, value: 4 },
          { name: "radius", type: "float", isArray: false, value: 5 },
          { name: "spread", type: "float", isArray: false, value: 6 },
        ],
      },
      {
        name: "VectorData",
        kind: "MESSAGE",
        fields: [
          { name: "vectorNetworkBlob", type: "uint", isArray: false, value: 1 },
          { name: "normalizedSize", type: "Vector", isArray: false, value: 2 },
        ],
      },
      {
        name: "Blob",
        kind: "MESSAGE",
        fields: [{ name: "bytes", type: "byte", isArray: true, value: 1 }],
      },
      {
        name: "NodeChange",
        kind: "MESSAGE",
        fields: [
          { name: "guid", type: "GUID", isArray: false, value: 1 },
          { name: "parentIndex", type: "ParentIndex", isArray: false, value: 2 },
          { name: "type", type: "string", isArray: false, value: 3 },
          { name: "name", type: "string", isArray: false, value: 4 },
          { name: "size", type: "Vector", isArray: false, value: 5 },
          { name: "transform", type: "Matrix", isArray: false, value: 6 },
          { name: "fillPaints", type: "Paint", isArray: true, value: 7 },
          { name: "cornerRadius", type: "float", isArray: false, value: 8 },
          { name: "visible", type: "bool", isArray: false, value: 9 },
          { name: "fontName", type: "FontName", isArray: false, value: 10 },
          { name: "fontSize", type: "float", isArray: false, value: 11 },
          { name: "textData", type: "TextData", isArray: false, value: 12 },
          { name: "stackMode", type: "string", isArray: false, value: 13 },
          { name: "stackSpacing", type: "float", isArray: false, value: 14 },
          { name: "stackVerticalPadding", type: "float", isArray: false, value: 15 },
          { name: "stackHorizontalPadding", type: "float", isArray: false, value: 16 },
          { name: "stackPrimaryAlignItems", type: "string", isArray: false, value: 17 },
          { name: "stackCounterAlignItems", type: "string", isArray: false, value: 18 },
          { name: "stackPrimarySizing", type: "string", isArray: false, value: 19 },
          { name: "symbolData", type: "SymbolData", isArray: false, value: 20 },
          { name: "derivedSymbolData", type: "DerivedItem", isArray: true, value: 21 },
          { name: "componentPropAssignments", type: "PropAssignment", isArray: true, value: 22 },
          { name: "componentPropRefs", type: "PropRef", isArray: true, value: 23 },
          { name: "effects", type: "Effect", isArray: true, value: 24 },
          { name: "vectorData", type: "VectorData", isArray: false, value: 25 },
          { name: "strokePaints", type: "Paint", isArray: true, value: 26 },
          { name: "strokeWeight", type: "float", isArray: false, value: 27 },
          { name: "textAutoResize", type: "string", isArray: false, value: 28 },
          { name: "key", type: "string", isArray: false, value: 29 },
          { name: "variableResolvedType", type: "string", isArray: false, value: 30 },
          { name: "variableDataValues", type: "VarDataValues", isArray: false, value: 31 },
        ],
      },
      {
        name: "Message",
        kind: "MESSAGE",
        fields: [
          { name: "nodeChanges", type: "NodeChange", isArray: true, value: 1 },
          { name: "blobs", type: "Blob", isArray: true, value: 2 },
        ],
      },
    ],
  };

  const vecBlob = Buffer.alloc(12 + 2 * 12 + 28);
  vecBlob.writeUInt32LE(2, 0);
  vecBlob.writeUInt32LE(1, 4);
  vecBlob.writeUInt32LE(0, 8);
  let vo = 12;
  vecBlob.writeUInt32LE(0, vo);
  vecBlob.writeFloatLE(0, vo + 4);
  vecBlob.writeFloatLE(0, vo + 8);
  vo += 12;
  vecBlob.writeUInt32LE(0, vo);
  vecBlob.writeFloatLE(12, vo + 4);
  vecBlob.writeFloatLE(6, vo + 8);
  vo += 12;
  vecBlob.writeUInt32LE(0, vo);
  vecBlob.writeUInt32LE(0, vo + 4);
  vecBlob.writeFloatLE(0, vo + 8);
  vecBlob.writeFloatLE(0, vo + 12);
  vecBlob.writeUInt32LE(1, vo + 16);
  vecBlob.writeFloatLE(0, vo + 20);
  vecBlob.writeFloatLE(0, vo + 24);

  const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const msgBytes = encodeKiwiMessage(schema, "Message", {
    blobs: [{ bytes: Array.from(vecBlob) }],
    nodeChanges: [
      {
        guid: { sessionID: 0, localID: 0 },
        type: "DOCUMENT",
        name: "Document",
        visible: true,
      },
      {
        guid: { sessionID: 0, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 0 }, position: "!" },
        type: "CANVAS",
        name: "Internal Only Canvas",
        visible: true,
      },
      {
        guid: { sessionID: 0, localID: 2 },
        parentIndex: { guid: { sessionID: 0, localID: 0 }, position: '"' },
        type: "CANVAS",
        name: "Internal Only Canvas",
        visible: false,
      },
      {
        guid: { sessionID: 5, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 2 }, position: " " },
        type: "VARIABLE",
        name: "primitive/bg",
        key: "var-prim-bg",
        visible: false,
        variableResolvedType: "COLOR",
        variableDataValues: {
          entries: [
            {
              variableData: {
                dataType: "COLOR",
                value: { colorValue: { r: 1, g: 1, b: 1, a: 1 } },
              },
            },
          ],
        },
      },
      {
        guid: { sessionID: 5, localID: 2 },
        parentIndex: { guid: { sessionID: 0, localID: 2 }, position: " " },
        type: "VARIABLE",
        name: "bg",
        key: "var-bg",
        visible: false,
        variableResolvedType: "COLOR",
        variableDataValues: {
          entries: [
            {
              variableData: {
                dataType: "ALIAS",
                value: { alias: { assetRef: { key: "var-prim-bg" } } },
              },
            },
          ],
        },
      },
      {
        guid: { sessionID: 5, localID: 3 },
        parentIndex: { guid: { sessionID: 0, localID: 2 }, position: "!" },
        type: "VARIABLE",
        name: "border-subtle",
        key: "var-border-subtle",
        visible: false,
        variableResolvedType: "COLOR",
        variableDataValues: {
          entries: [
            {
              variableData: {
                dataType: "COLOR",
                value: { colorValue: { r: 0.1, g: 0.1, b: 0.1, a: 0.06 } },
              },
            },
          ],
        },
      },
      {
        guid: { sessionID: 3, localID: 10 },
        parentIndex: { guid: { sessionID: 0, localID: 2 }, position: "!" },
        type: "SYMBOL",
        name: "Icon/Plus",
        visible: true,
        size: { x: 12, y: 12 },
        transform: identity,
      },
      {
        guid: { sessionID: 3, localID: 11 },
        parentIndex: { guid: { sessionID: 0, localID: 2 }, position: '"' },
        type: "SYMBOL",
        name: "Icon/Arrow",
        visible: true,
        size: { x: 12, y: 12 },
        transform: identity,
      },
      {
        guid: { sessionID: 3, localID: 13 },
        parentIndex: { guid: { sessionID: 3, localID: 11 }, position: "!" },
        type: "FRAME",
        name: "Arrow SVG Container",
        visible: true,
        size: { x: 12, y: 12 },
        transform: identity,
      },
      {
        guid: { sessionID: 3, localID: 12 },
        parentIndex: { guid: { sessionID: 3, localID: 13 }, position: "!" },
        type: "VECTOR",
        name: "Swapped Arrow Vector",
        visible: true,
        size: { x: 12, y: 6 },
        transform: identity,
        strokePaints: [
          { type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.1, a: 1 }, opacity: 1, visible: true },
        ],
        strokeWeight: 1.5,
        vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: 12, y: 6 } },
      },
      {
        guid: { sessionID: 3, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 2 }, position: "#" },
        type: "SYMBOL",
        name: "V2/Button/Primary",
        visible: true,
        size: { x: 120, y: 36 },
        transform: identity,
        fillPaints: [
          { type: "SOLID", color: { r: 0.95, g: 0.95, b: 0.98, a: 1 }, opacity: 1, visible: true },
        ],
        cornerRadius: 8,
        effects: [
          {
            type: "DROP_SHADOW",
            visible: true,
            color: { r: 0, g: 0, b: 0, a: 0.1 },
            offset: { x: 0, y: 4 },
            radius: 12,
            spread: 0,
          },
        ],
      },
      {
        guid: { sessionID: 3, localID: 3 },
        parentIndex: { guid: { sessionID: 3, localID: 1 }, position: "!" },
        type: "INSTANCE",
        name: "Leading Icon",
        visible: true,
        size: { x: 12, y: 12 },
        transform: { ...identity, m02: 10, m12: 12 },
        symbolData: { symbolID: { sessionID: 3, localID: 10 } },
        componentPropRefs: [
          { defID: { sessionID: 9, localID: 2 }, componentPropNodeField: "OVERRIDDEN_SYMBOL_ID" },
        ],
      },
      {
        guid: { sessionID: 3, localID: 2 },
        parentIndex: { guid: { sessionID: 3, localID: 1 }, position: '"' },
        type: "TEXT",
        name: "Label",
        visible: true,
        size: { x: 40, y: 20 },
        transform: { ...identity, m02: 28, m12: 8 },
        fillPaints: [
          { type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.1, a: 1 }, opacity: 1, visible: true },
        ],
        fontName: { family: "Inter", style: "Medium" },
        fontSize: 13,
        textAutoResize: "WIDTH_AND_HEIGHT",
        textData: { characters: "Default" },
        componentPropRefs: [
          { defID: { sessionID: 9, localID: 1 }, componentPropNodeField: "TEXT_DATA" },
        ],
      },
      {
        guid: { sessionID: 1, localID: 10 },
        parentIndex: { guid: { sessionID: 0, localID: 1 }, position: "!" },
        type: "FRAME",
        name: "Hero / Pricing Card",
        visible: true,
        size: { x: 640, y: 360 },
        transform: { ...identity, m02: 100, m12: 200 },
        fillPaints: [
          { type: "SOLID", color: { r: 0.08, g: 0.12, b: 0.24, a: 1 }, opacity: 1, visible: true },
        ],
        strokePaints: [
          {
            type: "SOLID",
            color: { r: 0, g: 0, b: 0, a: 1 },
            opacity: 0.06,
            visible: true,
            colorVar: {
              dataType: "ALIAS",
              value: { alias: { assetRef: { key: "var-border-subtle" } } },
            },
          },
        ],
        strokeWeight: 1,
        cornerRadius: 16,
        stackMode: "HORIZONTAL",
        stackSpacing: 24,
        stackVerticalPadding: 32,
        stackHorizontalPadding: 28,
        stackPrimaryAlignItems: "CENTER",
        stackCounterAlignItems: "CENTER",
        stackPrimarySizing: "FIXED",
      },
      {
        guid: { sessionID: 1, localID: 11 },
        parentIndex: { guid: { sessionID: 1, localID: 10 }, position: "!" },
        type: "TEXT",
        name: "Heading",
        visible: true,
        size: { x: 260, y: 36 },
        transform: { ...identity, m02: 28, m12: 32 },
        fillPaints: [
          { type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true },
        ],
        fontName: { family: "Inter", style: "Bold" },
        fontSize: 28,
        textData: { characters: "Pro Studio Plan" },
      },
      {
        guid: { sessionID: 1, localID: 12 },
        parentIndex: { guid: { sessionID: 1, localID: 10 }, position: '"' },
        type: "INSTANCE",
        name: "CTA Button",
        visible: true,
        size: { x: 140, y: 36 },
        transform: { ...identity, m02: 28, m12: 96 },
        symbolData: {
          symbolID: { sessionID: 3, localID: 1 },
          symbolOverrides: [
            {
              guidPath: {
                guids: [
                  { sessionID: 3, localID: 3 },
                  { sessionID: 3, localID: 12 },
                ],
              },
              strokePaints: [
                {
                  type: "SOLID",
                  color: { r: 0, g: 0, b: 0, a: 1 },
                  opacity: 1,
                  visible: true,
                  colorVar: {
                    dataType: "ALIAS",
                    value: { alias: { assetRef: { key: "var-bg" } } },
                  },
                },
              ],
            },
          ],
        },
        derivedSymbolData: [
          {
            guidPath: { guids: [{ sessionID: 3, localID: 2 }] },
            size: { x: 80, y: 20 },
            transform: { ...identity, m02: 30, m12: 8 },
          },
        ],
        componentPropAssignments: [
          {
            defID: { sessionID: 9, localID: 1 },
            value: { textValue: { characters: "Get Started" } },
          },
          {
            defID: { sessionID: 9, localID: 2 },
            value: { guidValue: { sessionID: 3, localID: 11 } },
          },
        ],
      },
    ],
  });

  const schemaCompressed = zlib.deflateRawSync(encodeBinarySchema(schema));
  const msgCompressed = zlib.deflateRawSync(msgBytes);

  const out = Buffer.alloc(12 + 4 + schemaCompressed.length + 4 + msgCompressed.length);
  out.write("fig-kiwi", 0, "ascii");
  out.writeUInt32LE(20, 8);
  let cursor = 12;
  out.writeUInt32LE(schemaCompressed.length, cursor);
  cursor += 4;
  Buffer.from(schemaCompressed).copy(out, cursor);
  cursor += schemaCompressed.length;
  out.writeUInt32LE(msgCompressed.length, cursor);
  cursor += 4;
  Buffer.from(msgCompressed).copy(out, cursor);
  return new Uint8Array(out);
}

function buildEffectsFigKiwiBytes(): Uint8Array {
  const schema: KiwiSchema = {
    definitions: [
      {
        name: "GUID",
        kind: "STRUCT",
        fields: [
          { name: "sessionID", type: "uint", isArray: false, value: 1 },
          { name: "localID", type: "uint", isArray: false, value: 2 },
        ],
      },
      {
        name: "ParentIndex",
        kind: "STRUCT",
        fields: [
          { name: "guid", type: "GUID", isArray: false, value: 1 },
          { name: "position", type: "string", isArray: false, value: 2 },
        ],
      },
      {
        name: "Vector",
        kind: "STRUCT",
        fields: [
          { name: "x", type: "float", isArray: false, value: 1 },
          { name: "y", type: "float", isArray: false, value: 2 },
        ],
      },
      {
        name: "Matrix",
        kind: "STRUCT",
        fields: [
          { name: "m00", type: "float", isArray: false, value: 1 },
          { name: "m01", type: "float", isArray: false, value: 2 },
          { name: "m02", type: "float", isArray: false, value: 3 },
          { name: "m10", type: "float", isArray: false, value: 4 },
          { name: "m11", type: "float", isArray: false, value: 5 },
          { name: "m12", type: "float", isArray: false, value: 6 },
        ],
      },
      {
        name: "Color",
        kind: "STRUCT",
        fields: [
          { name: "r", type: "float", isArray: false, value: 1 },
          { name: "g", type: "float", isArray: false, value: 2 },
          { name: "b", type: "float", isArray: false, value: 3 },
          { name: "a", type: "float", isArray: false, value: 4 },
        ],
      },
      {
        name: "ColorStop",
        kind: "MESSAGE",
        fields: [
          { name: "color", type: "Color", isArray: false, value: 1 },
          { name: "position", type: "float", isArray: false, value: 2 },
        ],
      },
      {
        name: "Paint",
        kind: "MESSAGE",
        fields: [
          { name: "type", type: "string", isArray: false, value: 1 },
          { name: "color", type: "Color", isArray: false, value: 2 },
          { name: "opacity", type: "float", isArray: false, value: 3 },
          { name: "visible", type: "bool", isArray: false, value: 4 },
          { name: "blendMode", type: "string", isArray: false, value: 5 },
          { name: "stops", type: "ColorStop", isArray: true, value: 6 },
          { name: "transform", type: "Matrix", isArray: false, value: 7 },
        ],
      },
      {
        name: "Effect",
        kind: "MESSAGE",
        fields: [
          { name: "type", type: "string", isArray: false, value: 1 },
          { name: "visible", type: "bool", isArray: false, value: 2 },
          { name: "color", type: "Color", isArray: false, value: 3 },
          { name: "offset", type: "Vector", isArray: false, value: 4 },
          { name: "radius", type: "float", isArray: false, value: 5 },
          { name: "spread", type: "float", isArray: false, value: 6 },
        ],
      },
      {
        name: "VectorData",
        kind: "MESSAGE",
        fields: [
          { name: "vectorNetworkBlob", type: "uint", isArray: false, value: 1 },
          { name: "normalizedSize", type: "Vector", isArray: false, value: 2 },
        ],
      },
      {
        name: "TextData",
        kind: "MESSAGE",
        fields: [{ name: "characters", type: "string", isArray: false, value: 1 }],
      },
      {
        name: "NumberMsg",
        kind: "MESSAGE",
        fields: [
          { name: "value", type: "float", isArray: false, value: 1 },
          { name: "units", type: "string", isArray: false, value: 2 },
        ],
      },
      {
        name: "Blob",
        kind: "MESSAGE",
        fields: [{ name: "bytes", type: "byte", isArray: true, value: 1 }],
      },
      {
        name: "NodeChange",
        kind: "MESSAGE",
        fields: [
          { name: "guid", type: "GUID", isArray: false, value: 1 },
          { name: "parentIndex", type: "ParentIndex", isArray: false, value: 2 },
          { name: "type", type: "string", isArray: false, value: 3 },
          { name: "name", type: "string", isArray: false, value: 4 },
          { name: "size", type: "Vector", isArray: false, value: 5 },
          { name: "transform", type: "Matrix", isArray: false, value: 6 },
          { name: "fillPaints", type: "Paint", isArray: true, value: 7 },
          { name: "strokePaints", type: "Paint", isArray: true, value: 8 },
          { name: "strokeWeight", type: "float", isArray: false, value: 9 },
          { name: "strokeAlign", type: "string", isArray: false, value: 10 },
          { name: "dashPattern", type: "float", isArray: true, value: 11 },
          { name: "borderStrokeWeightsIndependent", type: "bool", isArray: false, value: 12 },
          { name: "borderBottomWeight", type: "float", isArray: false, value: 13 },
          { name: "borderTopHidden", type: "bool", isArray: false, value: 14 },
          { name: "borderRightHidden", type: "bool", isArray: false, value: 15 },
          { name: "borderLeftHidden", type: "bool", isArray: false, value: 16 },
          { name: "blendMode", type: "string", isArray: false, value: 17 },
          { name: "effects", type: "Effect", isArray: true, value: 18 },
          { name: "mask", type: "bool", isArray: false, value: 19 },
          { name: "maskType", type: "string", isArray: false, value: 20 },
          { name: "visible", type: "bool", isArray: false, value: 21 },
          { name: "vectorData", type: "VectorData", isArray: false, value: 22 },
          { name: "fontSize", type: "float", isArray: false, value: 23 },
          { name: "lineHeight", type: "NumberMsg", isArray: false, value: 24 },
          { name: "textData", type: "TextData", isArray: false, value: 25 },
          { name: "textTruncation", type: "string", isArray: false, value: 26 },
          { name: "maxLines", type: "uint", isArray: false, value: 27 },
        ],
      },
      {
        name: "Message",
        kind: "MESSAGE",
        fields: [
          { name: "nodeChanges", type: "NodeChange", isArray: true, value: 1 },
          { name: "blobs", type: "Blob", isArray: true, value: 2 },
        ],
      },
    ],
  };

  // Triangle vector mask path inside 40x40 box
  const triBlob = Buffer.alloc(12 + 3 * 12 + 3 * 28);
  triBlob.writeUInt32LE(3, 0);
  triBlob.writeUInt32LE(3, 4);
  triBlob.writeUInt32LE(0, 8);
  let off = 12;
  for (const [vx, vy] of [
    [20, 0],
    [40, 40],
    [0, 40],
  ] as const) {
    triBlob.writeUInt32LE(0, off);
    triBlob.writeFloatLE(vx, off + 4);
    triBlob.writeFloatLE(vy, off + 8);
    off += 12;
  }
  for (const [sv, ev] of [
    [0, 1],
    [1, 2],
    [2, 0],
  ] as const) {
    triBlob.writeUInt32LE(0, off);
    triBlob.writeUInt32LE(sv, off + 4);
    triBlob.writeFloatLE(0, off + 8);
    triBlob.writeFloatLE(0, off + 12);
    triBlob.writeUInt32LE(ev, off + 16);
    triBlob.writeFloatLE(0, off + 20);
    triBlob.writeFloatLE(0, off + 24);
    off += 28;
  }

  const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const cos45 = Math.cos(Math.PI / 4);
  const sin45 = Math.sin(Math.PI / 4);
  const msgBytes = encodeKiwiMessage(schema, "Message", {
    blobs: [{ bytes: Array.from(triBlob) }],
    nodeChanges: [
      { guid: { sessionID: 0, localID: 0 }, type: "DOCUMENT", name: "Document", visible: true },
      {
        guid: { sessionID: 0, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 0 }, position: "!" },
        type: "CANVAS",
        name: "Page 1",
        visible: true,
      },
      {
        guid: { sessionID: 1, localID: 1 },
        parentIndex: { guid: { sessionID: 0, localID: 1 }, position: "!" },
        type: "FRAME",
        name: "Effects Showcase",
        visible: true,
        size: { x: 800, y: 600 },
        transform: identity,
        blendMode: "PASS_THROUGH",
        fillPaints: [
          { type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true },
        ],
      },
      {
        guid: { sessionID: 1, localID: 2 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "!" },
        type: "FRAME",
        name: "Isolated Group",
        visible: true,
        size: { x: 200, y: 200 },
        transform: { ...identity, m02: 20, m12: 20 },
        blendMode: "NORMAL",
      },
      {
        guid: { sessionID: 1, localID: 3 },
        parentIndex: { guid: { sessionID: 1, localID: 2 }, position: "!" },
        type: "RECTANGLE",
        name: "Multiply Badge",
        visible: true,
        size: { x: 100, y: 80 },
        transform: { ...identity, m02: 10, m12: 10 },
        blendMode: "MULTIPLY",
        effects: [
          { type: "FOREGROUND_BLUR", visible: true, radius: 16 },
          { type: "BACKGROUND_BLUR", visible: true, radius: 24 },
        ],
        fillPaints: [
          {
            type: "GRADIENT_LINEAR",
            visible: true,
            opacity: 1,
            transform: identity,
            stops: [
              { color: { r: 1, g: 0, b: 0, a: 1 }, position: 0 },
              { color: { r: 0, g: 0, b: 1, a: 1 }, position: 1 },
            ],
          },
          {
            type: "SOLID",
            color: { r: 0.2, g: 0.8, b: 0.4, a: 0.5 },
            opacity: 1,
            visible: true,
            blendMode: "SCREEN",
          },
        ],
      },
      {
        guid: { sessionID: 1, localID: 4 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: '"' },
        type: "RECTANGLE",
        name: "Unsupported LinearBurn",
        visible: true,
        size: { x: 60, y: 40 },
        transform: { ...identity, m02: 250, m12: 20 },
        blendMode: "LINEAR_BURN",
        strokePaints: [
          { type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true },
        ],
        strokeWeight: 2,
        strokeAlign: "OUTSIDE",
      },
      {
        guid: { sessionID: 1, localID: 5 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "#" },
        type: "FRAME",
        name: "Bottom Border Tab",
        visible: true,
        size: { x: 180, y: 48 },
        transform: { ...identity, m02: 250, m12: 80 },
        strokePaints: [
          { type: "SOLID", color: { r: 0.1, g: 0.2, b: 0.9, a: 1 }, opacity: 1, visible: true },
        ],
        strokeWeight: 1,
        dashPattern: [4, 4],
        borderStrokeWeightsIndependent: true,
        borderTopHidden: true,
        borderRightHidden: true,
        borderLeftHidden: true,
        borderBottomWeight: 2,
      },
      {
        guid: { sessionID: 1, localID: 6 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "$" },
        type: "FRAME",
        name: "Rotated Box",
        visible: true,
        size: { x: 100, y: 50 },
        transform: { m00: cos45, m01: -sin45, m02: 400, m10: sin45, m11: cos45, m12: 200 },
      },
      {
        guid: { sessionID: 1, localID: 7 },
        parentIndex: { guid: { sessionID: 1, localID: 6 }, position: "!" },
        type: "RECTANGLE",
        name: "Rotated Inner Child",
        visible: true,
        size: { x: 20, y: 10 },
        transform: { ...identity, m02: 12, m12: 8 },
      },
      {
        guid: { sessionID: 1, localID: 8 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "%" },
        type: "ELLIPSE",
        name: "Avatar Mask",
        visible: true,
        mask: true,
        maskType: "OUTLINE",
        size: { x: 64, y: 64 },
        transform: { ...identity, m02: 40, m12: 300 },
      },
      {
        guid: { sessionID: 1, localID: 9 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "&" },
        type: "RECTANGLE",
        name: "Masked Photo",
        visible: true,
        size: { x: 80, y: 80 },
        transform: { ...identity, m02: 30, m12: 290 },
        fillPaints: [
          { type: "SOLID", color: { r: 0.9, g: 0.4, b: 0.2, a: 1 }, opacity: 1, visible: true },
        ],
      },
      {
        guid: { sessionID: 1, localID: 10 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "'" },
        type: "VECTOR",
        name: "Triangle Mask",
        visible: true,
        mask: true,
        maskType: "OUTLINE",
        size: { x: 40, y: 40 },
        transform: { ...identity, m02: 150, m12: 300 },
        vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: 40, y: 40 } },
      },
      {
        guid: { sessionID: 1, localID: 11 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: "(" },
        type: "RECTANGLE",
        name: "Clipped Content",
        visible: true,
        size: { x: 40, y: 40 },
        transform: { ...identity, m02: 150, m12: 300 },
        fillPaints: [
          { type: "SOLID", color: { r: 0.2, g: 0.3, b: 0.9, a: 1 }, opacity: 1, visible: true },
        ],
      },
      {
        guid: { sessionID: 1, localID: 12 },
        parentIndex: { guid: { sessionID: 1, localID: 1 }, position: ")" },
        type: "TEXT",
        name: "Ellipsis RawLineHeight",
        visible: true,
        size: { x: 140, y: 21 },
        transform: { ...identity, m02: 40, m12: 420 },
        fontSize: 14,
        lineHeight: { value: 1.5, units: "RAW" },
        textTruncation: "ENDING",
        maxLines: 1,
        textData: { characters: "Long conversation title clipped nicely" },
      },
    ],
  });

  const schemaCompressed = zlib.deflateRawSync(encodeBinarySchema(schema));
  const msgCompressed = zlib.deflateRawSync(msgBytes);
  const out = Buffer.alloc(12 + 4 + schemaCompressed.length + 4 + msgCompressed.length);
  out.write("fig-kiwi", 0, "ascii");
  out.writeUInt32LE(20, 8);
  let cursor = 12;
  out.writeUInt32LE(schemaCompressed.length, cursor);
  cursor += 4;
  Buffer.from(schemaCompressed).copy(out, cursor);
  cursor += schemaCompressed.length;
  out.writeUInt32LE(msgCompressed.length, cursor);
  cursor += 4;
  Buffer.from(msgCompressed).copy(out, cursor);
  return new Uint8Array(out);
}

describe("Figma clipboard extraction, URL parsing & offline Kiwi preview/DESIGN.md synthesis", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("extracts figmeta and fig-kiwi base64 buffer from Figma clipboard HTML", () => {
    const metaB64 = Buffer.from(
      JSON.stringify({ fileKey: "fk12345", pasteID: 99, dataType: "scene" }),
    ).toString("base64");
    const kiwiBytes = buildTestFigKiwiBytes();
    const figmaB64 = Buffer.from(kiwiBytes).toString("base64");

    const html = `<meta charset='utf-8'><span data-metadata="<!--(figmeta)${metaB64}(/figmeta)-->"></span><!--(figmeta)${metaB64}--><!--(figma)${figmaB64}-->`;
    const parsed = extractFigmaClipboardPayload(html);
    expect(parsed).not.toBeNull();
    expect(parsed?.fileKey).toBe("fk12345");
    expect(parsed?.pasteID).toBe(99);
    expect(parsed?.dataType).toBe("scene");
    expect(parsed?.bufferBase64).toBe(figmaB64);

    const htmlEscaped = `<meta charset='utf-8'><span data-metadata="&lt;!--(figmeta)${metaB64}(/figmeta)--&gt;"></span><span data-buffer="&lt;!--(figma)${figmaB64}(/figma)--&gt;"></span>`;
    const parsedEscaped = extractFigmaClipboardPayload(htmlEscaped);
    expect(parsedEscaped).toMatchObject({
      fileKey: "fk12345",
      pasteID: 99,
      dataType: "scene",
      bufferBase64: figmaB64,
    });

    expect(extractFigmaClipboardPayload("<p>Hello world</p>")).toBeNull();
  });

  it("parses single-line Figma URLs across design, slides, and board modes", () => {
    const parsed = parseFigmaShareUrl(
      "https://www.figma.com/design/AbCdEf1234/Brand-System?node-id=12-345&t=xyz",
    );
    expect(parsed).toEqual({
      valid: true,
      kind: "design",
      fileKey: "AbCdEf1234",
      nodeId: "12:345",
      normalizedUrl: "https://www.figma.com/design/AbCdEf1234/Brand-System?node-id=12-345&t=xyz",
    });

    expect(parseFigmaShareUrl("https://figma.com/slides/XYZ999/Deck")).toMatchObject({
      valid: true,
      kind: "slides",
      fileKey: "XYZ999",
    });
    expect(parseFigmaShareUrl("https://example.com/design/123")).toBeNull();
    expect(parseFigmaShareUrl("two words https://figma.com/design/123")).toBeNull();
  });

  it("decodes raw fig-kiwi clipboard stream with full AutoLayout, generates preview.html & DESIGN.md", async () => {
    const wsRoot = mkdtempSync(join(tmpdir(), "odb-figma-clip-"));
    dirs.push(wsRoot);

    const kiwiBytes = buildTestFigKiwiBytes();
    const result = await importFigmaFromBytes(kiwiBytes, {
      workspaceRoot: wsRoot,
      filename: "figma-clipboard.fig",
      source: "clipboard",
      clipboardMeta: { fileKey: "fk12345" },
    });

    expect(result.inventory.decoded).toBe(true);
    expect(result.label).toBe("Hero / Pricing Card");
    expect(result.source).toBe("clipboard");
    expect(result.frameSize).toEqual({ width: 640, height: 360 });
    expect(result.previewHtmlPath).toMatch(/^figma\/Hero-Pricing-Card\/preview\.html$/);
    expect(result.designSystemMarkdown).toContain('schema: "loom.design-system/v6"');
    expect(result.designSystemMarkdown).toContain('schema_version: "6.0"');
    expect(result.designSystemMarkdown).toContain('depth: "visual"');
    expect(result.designSystemMarkdown).toContain("# Hero / Pricing Card Design System");
    expect(result.designSystemMarkdown).toContain("AutoLayout HORIZONTAL · gap 24px");
    const figmaAudit = auditDesignSystemMarkdown(result.designSystemMarkdown);
    expect(figmaAudit.parsed.v3?.schema).toBe("loom.design-system/v6");
    expect(figmaAudit.audit.gates.allPassed).toBe(true);
    expect(figmaAudit.audit.totalScore).toBe(100);

    const previewHtml = readFileSync(join(wsRoot, result.previewHtmlPath!), "utf8");
    expect(previewHtml).toContain('data-figma-render="offline-kiwi-hybrid"');
    expect(previewHtml).not.toContain('font-family:"');
    expect(previewHtml).toContain("Pro Studio Plan");
    expect(previewHtml).toContain("Get Started");
    expect(previewHtml).toContain("Swapped Arrow Vector");
    expect(previewHtml).toContain('<path d="M0 0 L12 6"');
    expect(previewHtml).toContain('stroke="rgb(255, 255, 255)"');
    expect(previewHtml).toContain("border:1px solid rgba(26, 26, 26, 0.06)");
    expect(previewHtml).toContain("box-shadow:0px 4px 12px 0px");
    expect(previewHtml).toContain("white-space:nowrap");
    expect(previewHtml).toContain('data-figma-autolayout="HORIZONTAL"');
    expect(previewHtml).toContain('<p data-figma-type="TEXT"');
    expect(previewHtml).toContain("font-size:28px");

    const tree = JSON.parse(
      readFileSync(join(wsRoot, `${result.snapshotDir}/tree.json`), "utf8"),
    ) as Array<{
      name: string;
      autoLayout?: { primaryAxisAlign?: string; primarySizing?: string; spacing?: number };
    }>;
    const frameNode = tree.find((n) => n.name === "Hero / Pricing Card");
    expect(frameNode?.autoLayout).toMatchObject({
      spacing: 24,
      primaryAxisAlign: "CENTER",
      primarySizing: "FIXED",
    });
  });

  it("renders blur, blend modes with isolation guardrails, gradient angles, borders, rotation, and geometric masks cleanly", async () => {
    const wsRoot = mkdtempSync(join(tmpdir(), "odb-figma-effects-"));
    dirs.push(wsRoot);

    const kiwiBytes = buildEffectsFigKiwiBytes();
    const result = await importFigmaFromBytes(kiwiBytes, {
      workspaceRoot: wsRoot,
      filename: "effects.fig",
      source: "clipboard",
    });

    const previewHtml = readFileSync(join(wsRoot, result.previewHtmlPath!), "utf8");
    expect(previewHtml).toContain("mix-blend-mode:multiply");
    expect(previewHtml).toContain("filter:blur(8px)");
    expect(previewHtml).toContain("backdrop-filter:blur(12px)");
    expect(previewHtml).toContain("linear-gradient(90deg,");
    expect(previewHtml).toContain("background-blend-mode:screen, normal");
    expect(previewHtml).toContain("border-bottom:2px dashed rgb(26, 51, 229)");
    expect(previewHtml).not.toContain("border-top:");
    expect(previewHtml).toContain("box-shadow:0 0 0 2px rgb(0, 0, 0)");
    expect(previewHtml).toContain("transform:matrix(0.707107, 0.707107, -0.707107, 0.707107,");
    expect(previewHtml).toContain(
      'data-figma-name="Rotated Inner Child" style="position:absolute;left:12px;top:8px;width:20px;height:10px;box-sizing:border-box"',
    );

    // NORMAL parent with blended child gets isolation:isolate; PASS_THROUGH root does not.
    expect(previewHtml).toMatch(/data-figma-name="Isolated Group"[^>]*isolation:isolate/);
    expect(previewHtml).not.toMatch(/data-figma-name="Effects Showcase"[^>]*isolation:isolate/);
    // Unsupported LINEAR_BURN must not distort via approximate color-burn mapping.
    expect(previewHtml).not.toMatch(/data-figma-name="Unsupported LinearBurn"[^>]*mix-blend-mode/);

    // Native CSS SVG masks (ELLIPSE + VECTOR) keeping masked children editable HTML elements.
    expect(previewHtml).toMatch(
      /<div data-figma-mask="true"[^>]*mask-image:url\(&quot;data:image\/svg\+xml/,
    );
    expect(previewHtml).toContain(
      encodeURIComponent('<ellipse cx="32" cy="32" rx="32" ry="32" fill="white"'),
    );
    expect(previewHtml).toMatch(/data-figma-name="Masked Photo"[^>]*left:-8px;top:-8px/);
    expect(previewHtml).toContain("line-height:21px");
    expect(previewHtml).not.toContain("line-height:1.5px");
    expect(previewHtml).toContain("overflow:hidden;text-overflow:ellipsis;white-space:nowrap");
  });

  it("resolves nested variant swaps (overriddenSymbolID + overrideKey), outer precedence, empty fills, rich text runs, and boolean fillGeometry", async () => {
    const schema: KiwiSchema = {
      definitions: [
        {
          name: "GUID",
          kind: "STRUCT",
          fields: [
            { name: "sessionID", type: "uint", isArray: false, value: 1 },
            { name: "localID", type: "uint", isArray: false, value: 2 },
          ],
        },
        {
          name: "ParentIndex",
          kind: "STRUCT",
          fields: [
            { name: "guid", type: "GUID", isArray: false, value: 1 },
            { name: "position", type: "string", isArray: false, value: 2 },
          ],
        },
        {
          name: "Vector",
          kind: "STRUCT",
          fields: [
            { name: "x", type: "float", isArray: false, value: 1 },
            { name: "y", type: "float", isArray: false, value: 2 },
          ],
        },
        {
          name: "Matrix",
          kind: "STRUCT",
          fields: [
            { name: "m00", type: "float", isArray: false, value: 1 },
            { name: "m01", type: "float", isArray: false, value: 2 },
            { name: "m02", type: "float", isArray: false, value: 3 },
            { name: "m10", type: "float", isArray: false, value: 4 },
            { name: "m11", type: "float", isArray: false, value: 5 },
            { name: "m12", type: "float", isArray: false, value: 6 },
          ],
        },
        {
          name: "Color",
          kind: "STRUCT",
          fields: [
            { name: "r", type: "float", isArray: false, value: 1 },
            { name: "g", type: "float", isArray: false, value: 2 },
            { name: "b", type: "float", isArray: false, value: 3 },
            { name: "a", type: "float", isArray: false, value: 4 },
          ],
        },
        {
          name: "Paint",
          kind: "MESSAGE",
          fields: [
            { name: "type", type: "string", isArray: false, value: 1 },
            { name: "color", type: "Color", isArray: false, value: 2 },
            { name: "opacity", type: "float", isArray: false, value: 3 },
            { name: "visible", type: "bool", isArray: false, value: 4 },
          ],
        },
        {
          name: "GuidPath",
          kind: "MESSAGE",
          fields: [{ name: "guids", type: "GUID", isArray: true, value: 1 }],
        },
        {
          name: "Path",
          kind: "MESSAGE",
          fields: [
            { name: "windingRule", type: "string", isArray: false, value: 1 },
            { name: "commandsBlob", type: "uint", isArray: false, value: 2 },
          ],
        },
        {
          name: "Blob",
          kind: "MESSAGE",
          fields: [{ name: "bytes", type: "byte", isArray: true, value: 1 }],
        },
        {
          name: "TextData",
          kind: "MESSAGE",
          fields: [
            { name: "characters", type: "string", isArray: false, value: 1 },
            { name: "characterStyleIDs", type: "uint", isArray: true, value: 2 },
            { name: "styleOverrideTable", type: "NodeChange", isArray: true, value: 3 },
          ],
        },
        {
          name: "SymbolData",
          kind: "MESSAGE",
          fields: [
            { name: "symbolID", type: "GUID", isArray: false, value: 1 },
            { name: "symbolOverrides", type: "NodeChange", isArray: true, value: 2 },
          ],
        },
        {
          name: "NodeChange",
          kind: "MESSAGE",
          fields: [
            { name: "guid", type: "GUID", isArray: false, value: 1 },
            { name: "parentIndex", type: "ParentIndex", isArray: false, value: 2 },
            { name: "type", type: "string", isArray: false, value: 3 },
            { name: "name", type: "string", isArray: false, value: 4 },
            { name: "size", type: "Vector", isArray: false, value: 5 },
            { name: "transform", type: "Matrix", isArray: false, value: 6 },
            { name: "fillPaints", type: "Paint", isArray: true, value: 7 },
            { name: "visible", type: "bool", isArray: false, value: 8 },
            { name: "fontSize", type: "float", isArray: false, value: 9 },
            { name: "textData", type: "TextData", isArray: false, value: 10 },
            { name: "symbolData", type: "SymbolData", isArray: false, value: 11 },
            { name: "derivedSymbolData", type: "NodeChange", isArray: true, value: 12 },
            { name: "guidPath", type: "GuidPath", isArray: false, value: 13 },
            { name: "overrideKey", type: "GUID", isArray: false, value: 14 },
            { name: "overriddenSymbolID", type: "GUID", isArray: false, value: 15 },
            { name: "styleID", type: "uint", isArray: false, value: 16 },
            { name: "textAutoResize", type: "string", isArray: false, value: 17 },
            { name: "textTruncation", type: "string", isArray: false, value: 18 },
            { name: "fillGeometry", type: "Path", isArray: true, value: 19 },
            { name: "textDecoration", type: "string", isArray: false, value: 20 },
            { name: "frameMaskDisabled", type: "bool", isArray: false, value: 21 },
          ],
        },
        {
          name: "Message",
          kind: "MESSAGE",
          fields: [
            { name: "nodeChanges", type: "NodeChange", isArray: true, value: 1 },
            { name: "blobs", type: "Blob", isArray: true, value: 2 },
          ],
        },
      ],
    };

    // Build compiled path command blob: outer square + inner cutout (M 0 0 L 16 0 L 16 16 L 0 16 Z)
    const cmdParts: Buffer[] = [];
    const pushPt = (op: number, x: number, y: number) => {
      const b = Buffer.alloc(9);
      b.writeUInt8(op, 0);
      b.writeFloatLE(x, 1);
      b.writeFloatLE(y, 5);
      cmdParts.push(b);
    };
    pushPt(1, 0, 0);
    pushPt(2, 16, 0);
    pushPt(2, 16, 16);
    pushPt(2, 0, 16);
    cmdParts.push(Buffer.from([0]));
    const cmdBlob = Buffer.concat(cmdParts);

    const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
    const syntaxChars = "CodeReview\u2028+69";
    // "CodeReview\u2028" = 11 chars with base style (0), "+69" = 3 chars with styleID 2 (green)
    const charStyles = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2];

    const msgBytes = encodeKiwiMessage(schema, "Message", {
      blobs: [{ bytes: Array.from(cmdBlob) }],
      nodeChanges: [
        { guid: { sessionID: 0, localID: 0 }, type: "DOCUMENT", name: "Document", visible: true },
        {
          guid: { sessionID: 0, localID: 1 },
          parentIndex: { guid: { sessionID: 0, localID: 0 }, position: "!" },
          type: "CANVAS",
          name: "Page 1",
          visible: true,
        },
        {
          guid: { sessionID: 0, localID: 2 },
          parentIndex: { guid: { sessionID: 0, localID: 0 }, position: '"' },
          type: "CANVAS",
          name: "Internal Only Canvas",
          visible: false,
        },
        // VariantA (default) — label says "Review" with hover background
        {
          guid: { sessionID: 1, localID: 10 },
          parentIndex: { guid: { sessionID: 0, localID: 2 }, position: "!" },
          type: "SYMBOL",
          name: "Tab/Default",
          visible: true,
          size: { x: 200, y: 32 },
          transform: identity,
        },
        {
          guid: { sessionID: 1, localID: 11 },
          overrideKey: { sessionID: 9, localID: 1 },
          parentIndex: { guid: { sessionID: 1, localID: 10 }, position: "!" },
          type: "TEXT",
          name: "Tab Label",
          visible: true,
          size: { x: 42, y: 18 },
          transform: identity,
          fontSize: 12,
          fillPaints: [{ type: "SOLID", color: { r: 0.7, g: 0.7, b: 0.7, a: 1 }, visible: true }],
          textAutoResize: "WIDTH_AND_HEIGHT",
          textTruncation: "ENDING",
          textData: { characters: "Review" },
        },
        // VariantB (active) — different leaf guid, SAME overrideKey 9:1, active pill fill
        {
          guid: { sessionID: 1, localID: 20 },
          parentIndex: { guid: { sessionID: 0, localID: 2 }, position: '"' },
          type: "SYMBOL",
          name: "Tab/Active",
          visible: true,
          size: { x: 200, y: 32 },
          transform: identity,
          fillPaints: [{ type: "SOLID", color: { r: 0.25, g: 0.27, b: 0.3, a: 1 }, visible: true }],
        },
        {
          guid: { sessionID: 1, localID: 21 },
          overrideKey: { sessionID: 9, localID: 1 },
          parentIndex: { guid: { sessionID: 1, localID: 20 }, position: "!" },
          type: "TEXT",
          name: "Active Label",
          visible: true,
          size: { x: 64, y: 24 },
          transform: identity,
          fontSize: 12,
          fillPaints: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 }, visible: true }],
          textAutoResize: "WIDTH_AND_HEIGHT",
          textTruncation: "ENDING",
          textData: { characters: "Default Active" },
        },
        // Outer SYMBOL housing nested instances with master width = 920
        {
          guid: { sessionID: 1, localID: 30 },
          parentIndex: { guid: { sessionID: 0, localID: 2 }, position: "#" },
          type: "SYMBOL",
          name: "Split Pane",
          visible: true,
          size: { x: 920, y: 200 },
          transform: identity,
        },
        {
          guid: { sessionID: 1, localID: 31 },
          overrideKey: { sessionID: 9, localID: 31 },
          parentIndex: { guid: { sessionID: 1, localID: 30 }, position: "!" },
          type: "INSTANCE",
          name: "Tab Slot",
          visible: true,
          size: { x: 920, y: 32 },
          transform: identity,
          symbolData: {
            symbolID: { sessionID: 1, localID: 10 },
            // Inner override wants "Review" — outer override MUST beat this!
            symbolOverrides: [
              {
                guidPath: { guids: [{ sessionID: 9, localID: 1 }] },
                textData: { characters: "Inner Stale" },
              },
            ],
          },
          derivedSymbolData: [
            {
              guidPath: { guids: [{ sessionID: 1, localID: 31 }] },
              size: { x: 920, y: 32 },
            },
          ],
        },
        {
          guid: { sessionID: 1, localID: 32 },
          parentIndex: { guid: { sessionID: 1, localID: 30 }, position: "#" },
          type: "INSTANCE",
          name: "Sidebar Hover Row",
          visible: true,
          size: { x: 240, y: 28 },
          transform: { ...identity, m12: 40 },
          symbolData: {
            symbolID: { sessionID: 1, localID: 20 },
          },
        },
        // Rendered Frame containing OuterInstance (460px) + Boolean Operation icon
        {
          guid: { sessionID: 2, localID: 1 },
          parentIndex: { guid: { sessionID: 0, localID: 1 }, position: "#" },
          type: "FRAME",
          name: "Override Root",
          visible: true,
          frameMaskDisabled: false,
          size: { x: 480, y: 240 },
          transform: identity,
        },
        {
          guid: { sessionID: 2, localID: 2 },
          parentIndex: { guid: { sessionID: 2, localID: 1 }, position: "!" },
          type: "INSTANCE",
          name: "Outer Split Instance",
          visible: true,
          size: { x: 460, y: 200 },
          transform: identity,
          symbolData: {
            symbolID: { sessionID: 1, localID: 30 },
            symbolOverrides: [
              {
                // Swap nested Tab Slot from VariantA to VariantB via overriddenSymbolID
                guidPath: { guids: [{ sessionID: 9, localID: 31 }] },
                overriddenSymbolID: { sessionID: 1, localID: 20 },
              },
              {
                // Override VariantB label across swapped variant using overrideKey 9:1 + rich text + \u2028
                guidPath: {
                  guids: [
                    { sessionID: 9, localID: 31 },
                    { sessionID: 9, localID: 1 },
                  ],
                },
                textData: {
                  characters: syntaxChars,
                  characterStyleIDs: charStyles,
                  styleOverrideTable: [
                    {
                      styleID: 2,
                      fillPaints: [
                        {
                          type: "SOLID",
                          color: { r: 0.15, g: 0.76, b: 0.25, a: 1 },
                          visible: true,
                        },
                      ],
                      textDecoration: "UNDERLINE",
                    },
                  ],
                },
              },
              {
                // Explicitly clear Sidebar Hover Row background via 2-hop [nestedInst, nestedSymbol] path
                guidPath: {
                  guids: [
                    { sessionID: 1, localID: 32 },
                    { sessionID: 1, localID: 20 },
                  ],
                },
                fillPaints: [],
              },
            ],
          },
          derivedSymbolData: [
            {
              // Outer derived resize (460px) MUST beat inner 920px derived width
              guidPath: { guids: [{ sessionID: 9, localID: 31 }] },
              size: { x: 460, y: 32 },
            },
          ],
        },
        {
          guid: { sessionID: 2, localID: 3 },
          parentIndex: { guid: { sessionID: 2, localID: 1 }, position: "#" },
          type: "BOOLEAN_OPERATION",
          name: "Compound Icon",
          visible: true,
          size: { x: 16, y: 16 },
          transform: { ...identity, m02: 10, m12: 210 },
          fillPaints: [{ type: "SOLID", color: { r: 0.9, g: 0.9, b: 0.9, a: 1 }, visible: true }],
          fillGeometry: [{ windingRule: "EVENODD", commandsBlob: 0 }],
        },
        {
          guid: { sessionID: 2, localID: 4 },
          parentIndex: { guid: { sessionID: 2, localID: 3 }, position: "!" },
          type: "RECTANGLE",
          name: "Raw Operand Must Be Skipped",
          visible: true,
          size: { x: 16, y: 16 },
          transform: identity,
          fillPaints: [{ type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 }, visible: true }],
        },
      ],
    });

    const schemaCompressed = zlib.deflateRawSync(encodeBinarySchema(schema));
    const msgCompressed = zlib.deflateRawSync(msgBytes);
    const out = Buffer.alloc(12 + 4 + schemaCompressed.length + 4 + msgCompressed.length);
    out.write("fig-kiwi", 0, "ascii");
    out.writeUInt32LE(106, 8);
    let cursor = 12;
    out.writeUInt32LE(schemaCompressed.length, cursor);
    cursor += 4;
    Buffer.from(schemaCompressed).copy(out, cursor);
    cursor += schemaCompressed.length;
    out.writeUInt32LE(msgCompressed.length, cursor);
    cursor += 4;
    Buffer.from(msgCompressed).copy(out, cursor);

    const wsRoot = mkdtempSync(join(tmpdir(), "odb-figma-overrides-"));
    dirs.push(wsRoot);
    const result = await importFigmaFromBytes(new Uint8Array(out), {
      workspaceRoot: wsRoot,
      filename: "override-root.fig",
      source: "clipboard",
    });

    expect(result.files).toContain(`${result.snapshotDir}/source.fig`);

    const tree = JSON.parse(
      readFileSync(join(wsRoot, `${result.snapshotDir}/tree.json`), "utf8"),
    ) as Array<{
      id: string;
      name: string;
      box?: { w: number; h: number };
      characters?: string;
      fills?: Array<{ type: string }>;
      componentRef?: string;
      textRuns?: Array<{ text: string }>;
    }>;

    const tabSlot = tree.find((n) => n.id === "2:2>1:31");
    expect(tabSlot?.componentRef).toBe("1:20");
    expect(tabSlot?.box?.w).toBe(460);

    const activeLabel = tree.find((n) => n.id === "2:2>1:31>1:21");
    expect(activeLabel?.characters).toBe("CodeReview\n+69");
    expect(activeLabel?.textRuns?.length).toBe(2);
    expect(tree.some((n) => n.id === "2:2>1:31>1:11")).toBe(false);

    const clearedRow = tree.find((n) => n.id === "2:2>1:32");
    expect(clearedRow?.fills).toBeUndefined();

    expect(tree.some((n) => n.name === "Raw Operand Must Be Skipped")).toBe(false);

    const previewHtml = readFileSync(join(wsRoot, result.previewHtmlPath!), "utf8");
    expect(previewHtml).toContain("CodeReview\n");
    expect(previewHtml).toContain('color:rgb(38, 194, 64);text-decoration:underline">+69</span>');
    expect(previewHtml).not.toContain("Inner Stale");
    expect(previewHtml).not.toContain("text-overflow:ellipsis");
    expect(previewHtml).toContain('fill-rule="evenodd"');
    expect(previewHtml).not.toContain("Raw Operand Must Be Skipped");
    expect(previewHtml).toMatch(/data-figma-name="Override Root"[^>]*overflow:clip/);
  });

  it("renders editable HTML skeleton with flipped matrices, multi-layer image+multiply stacks, cropped images, stroke-only masks, stars, and unbaked boolean unions", async () => {
    const { buildFigmaPreviewHtml } = await import("./figma-preview-html.js");
    const preview = buildFigmaPreviewHtml({
      label: "Hybrid Editable Showcase",
      assetFileByHash: new Map([
        ["img1", "assets/img1.jpg"],
        ["img2", "assets/img2.png"],
      ]),
      nodes: [
        {
          id: "1:1",
          name: "Root",
          type: "FRAME",
          box: { x: 0, y: 0, w: 1200, h: 5200 },
          localTransform: [1, 0, 0, 0, 1, 0],
          absTransform: [1, 0, 0, 0, 1, 0],
          fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1 }],
          childrenIds: ["1:2", "1:3", "1:4", "1:5", "1:6", "1:7", "1:10"],
        },
        // 1. Horizontally flipped cropped image
        {
          id: "1:2",
          parentId: "1:1",
          name: "Flipped Crop Illustration",
          type: "RECTANGLE",
          box: { x: 550, y: 60, w: 210, h: 192 },
          localTransform: [-1, 0, 550, 0, 1, 60],
          fills: [
            {
              type: "IMAGE",
              imageHash: "img2",
              imageScaleMode: "STRETCH",
              originalImageWidth: 256,
              originalImageHeight: 256,
              imageTransform: [0.7, 0, 0.15, 0, 0.65, 0.17],
              opacity: 1,
            },
          ],
        },
        // 2. Photo + MULTIPLY green overlay fill stack (bottom-to-top, isolated, overlay pointer-events:none)
        {
          id: "1:3",
          parentId: "1:1",
          name: "Duotone Avatar",
          type: "RECTANGLE",
          box: { x: 40, y: 300, w: 100, h: 100 },
          localTransform: [1, 0, 40, 0, 1, 300],
          fills: [
            { type: "IMAGE", imageHash: "img1", imageScaleMode: "FILL", opacity: 1 },
            {
              type: "SOLID",
              color: { r: 0.725, g: 1, b: 0.4, a: 1 },
              opacity: 1,
              blendMode: "MULTIPLY",
            },
          ],
        },
        // 3. Stroke-only vector mask masking a solid rectangle (sunburst rays)
        {
          id: "1:4",
          parentId: "1:1",
          name: "Sunburst Mask",
          type: "VECTOR",
          isMask: true,
          box: { x: 600, y: 300, w: 200, h: 200 },
          localTransform: [1, 0, 600, 0, 1, 300],
          strokes: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1 }],
          strokeWeight: 1,
          vectorPaths: { d: "M0 100 L200 100 M100 0 L100 200" },
        },
        {
          id: "1:5",
          parentId: "1:1",
          name: "Sunburst Fill Rect",
          type: "RECTANGLE",
          box: { x: 580, y: 280, w: 240, h: 240 },
          localTransform: [1, 0, 580, 0, 1, 280],
          fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1 }],
        },
        // 4. Parametric 10-point star (leaf SVG)
        {
          id: "1:6",
          parentId: "1:1",
          name: "Burst Star",
          type: "STAR",
          pointCount: 10,
          starInnerScale: 0.382,
          box: { x: 40, y: 500, w: 120, h: 120 },
          localTransform: [1, 0, 40, 0, 1, 500],
          strokes: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1 }],
          strokeWeight: 1,
        },
        // 5. Unbaked BOOLEAN_OPERATION UNION (leaf SVG speech bubble + triangle)
        {
          id: "1:7",
          parentId: "1:1",
          name: "Speech Bubble",
          type: "BOOLEAN_OPERATION",
          booleanOperation: "UNION",
          box: { x: 40, y: 700, w: 400, h: 220 },
          localTransform: [1, 0, 40, 0, 1, 700],
          fills: [{ type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.14, a: 1 }, opacity: 1 }],
          strokes: [{ type: "SOLID", color: { r: 0.725, g: 1, b: 0.4, a: 1 }, opacity: 1 }],
          strokeWeight: 1,
          childrenIds: ["1:8", "1:9"],
        },
        {
          id: "1:8",
          parentId: "1:7",
          name: "Bubble Body",
          type: "RECTANGLE",
          cornerRadius: 40,
          box: { x: 40, y: 700, w: 400, h: 190 },
          localTransform: [1, 0, 0, 0, 1, 0],
        },
        {
          id: "1:9",
          parentId: "1:7",
          name: "Bubble Pointer",
          type: "REGULAR_POLYGON",
          pointCount: 3,
          box: { x: 100, y: 880, w: 60, h: 40 },
          localTransform: [-1, 0, 120, 0, -1, 220],
        },
        // 6. Editable HTML <p> text node
        {
          id: "1:10",
          parentId: "1:1",
          name: "Editable Headline",
          type: "TEXT",
          characters: "Navigating the digital landscape",
          fontName: { family: "Space Grotesk", style: "Medium" },
          fontSize: 48,
          box: { x: 40, y: 40, w: 480, h: 120 },
          localTransform: [1, 0, 40, 0, 1, 40],
        },
      ],
    });

    expect(preview).not.toBeNull();
    // No 4000px truncation on tall pages
    expect(preview!.frameSize).toEqual({ width: 1200, height: 5200 });
    // Native editable HTML <p> + automatic Google Fonts stylesheet
    expect(preview!.html).toContain(
      '<p data-figma-type="TEXT" data-figma-name="Editable Headline"',
    );
    expect(preview!.html).toContain("fonts.googleapis.com/css2?family=Space+Grotesk");
    // Exact negative-scale horizontal flip preserved in CSS matrix
    expect(preview!.html).toContain("transform:matrix(-1, 0, 0, 1, 550, 60)");
    // Cropped STRETCH image uses native pixel dimensions + inverse crop CSS matrix inside real <img>
    expect(preview!.html).toContain('data-figma-image-crop="true"');
    expect(preview!.html).toContain('src="./assets/img2.png"');
    expect(preview!.html).toContain("width:256px;height:256px");
    // Multi-layer IMAGE + SOLID MULTIPLY isolated in bottom-to-top order, overlay pointer-events:none
    const avatarIdx = preview!.html.indexOf('data-figma-name="Duotone Avatar"');
    const imgIdx = preview!.html.indexOf("./assets/img1.jpg", avatarIdx);
    const multIdx = preview!.html.indexOf("mix-blend-mode:multiply", avatarIdx);
    expect(imgIdx).toBeGreaterThan(avatarIdx);
    expect(multIdx).toBeGreaterThan(imgIdx);
    expect(preview!.html.slice(avatarIdx, multIdx)).toContain("isolation:isolate");
    expect(preview!.html.slice(imgIdx, multIdx + 40)).toContain("pointer-events:none");
    // Stroke-only vector mask encodes stroke="white" with fill="none" inside CSS SVG mask-image
    expect(preview!.html).toContain(
      encodeURIComponent(
        '<path d="M0 100 L200 100 M100 0 L100 200" fill="none" stroke="white" stroke-width="1"',
      ),
    );
    // Leaf SVG shapes for STAR and unbaked BOOLEAN_OPERATION UNION
    expect(preview!.html).toContain('data-figma-name="Burst Star"');
    expect(preview!.html).toContain('data-figma-name="Speech Bubble"');
    expect(preview!.html).toContain('stroke="rgb(185, 255, 102)" stroke-width="2"');
  });
});
