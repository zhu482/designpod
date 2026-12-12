/**
 * Offline `.fig` / `.jam` / `.deck` decoder — no Figma account, API token, or MCP server required.
 * Extracts container blobs (`thumbnail.png`, `meta.json`, `images/<hash>`) with `fflate` and
 * decodes `canvas.fig` (Deflate or Zstd compressed Kiwi binary) via `node:zlib` + `kiwi-decode.ts`.
 */

import * as zlib from "node:zlib";
import { unzipSync } from "fflate";
import {
  composeMatrix,
  extractTextRuns,
  extractVectorPaths,
  guidKey,
  IDENTITY,
  mapPaints,
  normalizeFigmaText,
  round2,
  toMatrixTuple,
  withDefaults,
} from "./fig-geometry.js";
import {
  applyPropAssignments,
  applySymbolOverride,
  distinctKeys,
  effectiveSymbolGuid,
  indexOverrides,
  inheritSymbolDefaults,
  layerOverrideMaps,
  lookupOverride,
  stripHopPrefixes,
} from "./fig-overrides.js";
import type {
  FigBlob,
  FigComponentPropAssignment,
  FigDecodedNode,
  FigDecodedShadow,
  FigDecodeResult,
  FigMatrix,
  FigNodeChange,
  FigPaintColor,
  FigSymbolOverride,
  FigVariableValueRef,
} from "./fig-types.js";
import { decodeBinarySchema, decodeKiwiMessage } from "./kiwi-decode.js";

export type {
  FigAutoLayout,
  FigDecodedNode,
  FigDecodedShadow,
  FigDecodedTextRun,
  FigDecodeResult,
  FigExtractedPaint,
  FigGradientStop,
  FigPaintColor,
  FigVectorPath,
  FigVectorSubPath,
} from "./fig-types.js";

const PRELUDES: ReadonlyArray<{ magic: string; format: FigDecodeResult["format"] }> = [
  { magic: "fig-kiwi", format: "fig" },
  { magic: "fig-jam.", format: "jam" },
  { magic: "fig-deck", format: "deck" },
];

const TYPE_MAP: Record<string, string> = {
  ROUNDED_RECTANGLE: "RECTANGLE",
  SYMBOL: "COMPONENT",
};

const MAX_INSTANCE_DEPTH = 12;
const MAX_DECODED_NODES = 16000;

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
  if (
    data.length >= 4 &&
    data[0] === 0x28 &&
    data[1] === 0xb5 &&
    data[2] === 0x2f &&
    data[3] === 0xfd
  ) {
    if (typeof zstdDecompressSync !== "function") {
      throw new Error(
        "Zstd-compressed Figma chunk requires Node >= 22.15 (zlib.zstdDecompressSync)",
      );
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
  message: { nodeChanges?: FigNodeChange[]; blobs?: FigBlob[] };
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
    blobs?: FigBlob[];
  };
  return { format, message };
}

interface InstanceOverrideContext {
  symbolOverridesByPath: ReadonlyMap<string, FigSymbolOverride>;
  derivedByPath: ReadonlyMap<string, FigSymbolOverride>;
  propAssignments: ReadonlyMap<string, FigComponentPropAssignment>;
  symbolStack: ReadonlySet<string>;
  depth: number;
}

function buildNodes(
  message: { nodeChanges?: FigNodeChange[]; blobs?: FigBlob[] },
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
  const variableByKey = new Map<string, FigNodeChange>();
  const variableByGuid = new Map<string, FigNodeChange>();
  const childrenOf = new Map<string, Array<{ key: string; position: string }>>();
  let rootKey: string | null = null;

  for (const change of changes) {
    const key = guidKey(change.guid);
    if (!key) continue;
    byGuid.set(key, change);
    if (change.type === "VARIABLE") {
      variableByGuid.set(key, change);
      if (typeof change.key === "string" && change.key.trim()) {
        variableByKey.set(change.key.trim(), change);
      }
    }
    const parentKey = guidKey(change.parentIndex?.guid);
    if (parentKey) {
      const list = childrenOf.get(parentKey) ?? [];
      list.push({ key, position: change.parentIndex?.position ?? "" });
      childrenOf.set(parentKey, list);
    } else if (change.type === "DOCUMENT" || rootKey === null) {
      rootKey = key;
    }
  }

  const resolveColorVar = (
    ref: FigVariableValueRef | undefined,
    depth = 0,
  ): FigPaintColor | null => {
    if (!ref || depth > 8) return null;
    if (ref.colorValue) {
      return {
        r: ref.colorValue.r ?? 0,
        g: ref.colorValue.g ?? 0,
        b: ref.colorValue.b ?? 0,
        a: ref.colorValue.a ?? 1,
      };
    }
    const assetKey = ref.alias?.assetRef?.key?.trim();
    const targetVar =
      (assetKey ? variableByKey.get(assetKey) : undefined) ??
      (() => {
        const gk = guidKey(ref.alias?.guid);
        return gk ? variableByGuid.get(gk) : undefined;
      })();
    const nextData = targetVar?.variableDataValues?.entries?.[0]?.variableData;
    return nextData?.value ? resolveColorVar(nextData.value, depth + 1) : null;
  };

  if (!rootKey) {
    return { nodes: [], fonts: [], warnings: ["No root DOCUMENT node found in Figma canvas."] };
  }

  const fontSet = new Map<string, Set<string>>();
  const recordFont = (family: string, style: string) => {
    const set = fontSet.get(family) ?? new Set<string>();
    set.add(style);
    fontSet.set(family, set);
  };
  const visiting = new Set<string>();
  const flatNodes: FigDecodedNode[] = [];

  const visit = (
    key: string,
    parentId: string | undefined,
    parentMatrix: Required<FigMatrix>,
    instanceCtx?: InstanceOverrideContext,
  ): FigDecodedNode | null => {
    if (flatNodes.length >= MAX_DECODED_NODES) return null;
    const nodeId = parentId && instanceCtx ? `${parentId}>${key}` : key;
    if (visiting.has(nodeId)) return null;
    const rawChange = byGuid.get(key);
    if (!rawChange) return null;

    const rawMatchKeys = distinctKeys([guidKey(rawChange.overrideKey), guidKey(rawChange.guid)]);
    const outerSymOv = instanceCtx
      ? lookupOverride(instanceCtx.symbolOverridesByPath, rawMatchKeys)
      : undefined;
    const outerDrvOv = instanceCtx
      ? lookupOverride(instanceCtx.derivedByPath, rawMatchKeys)
      : undefined;

    let change: FigNodeChange = rawChange;
    if (rawChange.type === "INSTANCE") {
      // Precedence: master symbol defaults -> instance's own overrides -> outer prop & overrides
      const strippedOuterSym = instanceCtx
        ? stripHopPrefixes(instanceCtx.symbolOverridesByPath, rawMatchKeys)
        : undefined;
      const strippedOuterDrv = instanceCtx
        ? stripHopPrefixes(instanceCtx.derivedByPath, rawMatchKeys)
        : undefined;

      let symProbe = rawChange;
      if (instanceCtx) {
        symProbe = applyPropAssignments(symProbe, instanceCtx.propAssignments);
        symProbe = applySymbolOverride(symProbe, outerSymOv, false);
        const rawSymKey = guidKey(effectiveSymbolGuid(rawChange));
        const initialSelfKeys = distinctKeys([
          rawSymKey,
          guidKey(effectiveSymbolGuid(symProbe)),
          guidKey(rawSymKey ? byGuid.get(rawSymKey)?.overrideKey : undefined),
        ]);
        const initialSelfOv = strippedOuterSym
          ? lookupOverride(strippedOuterSym, initialSelfKeys)
          : undefined;
        symProbe = applySymbolOverride(symProbe, initialSelfOv, false);
      }
      const resolvedSymGuid = effectiveSymbolGuid(symProbe);
      const resolvedSymKey = guidKey(resolvedSymGuid);
      const symbolChange = resolvedSymKey ? byGuid.get(resolvedSymKey) : undefined;

      change = inheritSymbolDefaults(rawChange, symbolChange);
      if (resolvedSymGuid) {
        change = {
          ...change,
          overriddenSymbolID: resolvedSymGuid,
          symbolData: { ...change.symbolData, symbolID: resolvedSymGuid },
        };
      }

      const selfKeys = distinctKeys([
        guidKey(effectiveSymbolGuid(rawChange)),
        resolvedSymKey,
        guidKey(symbolChange?.overrideKey),
      ]);
      const innerSelfOv = lookupOverride(
        indexOverrides(rawChange.symbolData?.symbolOverrides),
        selfKeys,
      );
      const innerSelfDrv = lookupOverride(indexOverrides(rawChange.derivedSymbolData), selfKeys);
      change = applySymbolOverride(change, innerSelfOv, false);
      change = applySymbolOverride(change, innerSelfDrv, true);

      if (instanceCtx) {
        const outerSelfOv = strippedOuterSym
          ? lookupOverride(strippedOuterSym, selfKeys)
          : undefined;
        const outerSelfDrv = strippedOuterDrv
          ? lookupOverride(strippedOuterDrv, selfKeys)
          : undefined;
        change = applyPropAssignments(change, instanceCtx.propAssignments);
        change = applySymbolOverride(change, outerSymOv, false);
        change = applySymbolOverride(change, outerSelfOv, false);
        change = applySymbolOverride(change, outerDrvOv, true);
        change = applySymbolOverride(change, outerSelfDrv, true);
      }
    } else if (instanceCtx) {
      change = applyPropAssignments(change, instanceCtx.propAssignments);
      change = applySymbolOverride(change, outerSymOv, false);
      change = applySymbolOverride(change, outerDrvOv, true);
    }

    if (change.visible === false) return null;
    visiting.add(nodeId);

    const local = withDefaults(change.transform);
    const abs = composeMatrix(parentMatrix, local);
    const nodeType = TYPE_MAP[change.type ?? ""] ?? change.type ?? "FRAME";

    const decodedNode: FigDecodedNode = {
      id: nodeId,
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
      decodedNode.localPos = {
        x: round2(local.m02),
        y: round2(local.m12),
      };
    }

    if (nodeType !== "DOCUMENT" && nodeType !== "CANVAS") {
      decodedNode.localTransform = toMatrixTuple(local);
      decodedNode.absTransform = toMatrixTuple(abs);
    }

    const det = local.m00 * local.m11 - local.m01 * local.m10;
    const sx2 = local.m00 * local.m00 + local.m10 * local.m10;
    const sy2 = local.m01 * local.m01 + local.m11 * local.m11;
    if (det > 0.5 && Math.abs(sx2 - 1) < 0.05 && Math.abs(sy2 - 1) < 0.05) {
      const deg = round2((Math.atan2(local.m10, local.m00) * 180) / Math.PI);
      if (Math.abs(deg) >= 0.1) decodedNode.rotationDeg = deg;
    }

    if (typeof change.blendMode === "string" && change.blendMode && change.blendMode !== "UNSET") {
      decodedNode.blendMode = change.blendMode;
    }

    const fills = mapPaints(change.fillPaints, images, resolveColorVar);
    if (fills.length) decodedNode.fills = fills;
    const strokes = mapPaints(change.strokePaints, images, resolveColorVar);
    if (strokes.length) decodedNode.strokes = strokes;
    if (typeof change.strokeWeight === "number" && change.strokeWeight > 0) {
      decodedNode.strokeWeight = round2(change.strokeWeight);
    }
    if (typeof change.strokeAlign === "string" && change.strokeAlign) {
      decodedNode.strokeAlign = change.strokeAlign;
    }
    if (
      Array.isArray(change.dashPattern) &&
      change.dashPattern.some((v) => typeof v === "number" && v > 0)
    ) {
      decodedNode.dashPattern = change.dashPattern
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
        .map(round2);
    }
    if (
      change.borderStrokeWeightsIndependent ||
      change.borderTopHidden ||
      change.borderRightHidden ||
      change.borderBottomHidden ||
      change.borderLeftHidden
    ) {
      const baseW =
        typeof change.strokeWeight === "number" && change.strokeWeight > 0
          ? change.strokeWeight
          : 0;
      const sideW = (explicit: number | undefined, hidden: boolean | undefined) =>
        hidden ? 0 : round2(typeof explicit === "number" ? explicit : baseW);
      decodedNode.borderWeights = [
        sideW(change.borderTopWeight, change.borderTopHidden),
        sideW(change.borderRightWeight, change.borderRightHidden),
        sideW(change.borderBottomWeight, change.borderBottomHidden),
        sideW(change.borderLeftWeight, change.borderLeftHidden),
      ];
    }
    if (change.mask === true) {
      decodedNode.isMask = true;
      if (typeof change.maskType === "string" && change.maskType) {
        decodedNode.maskType = change.maskType;
      }
    }

    const tl = change.rectangleTopLeftCornerRadius;
    const tr = change.rectangleTopRightCornerRadius;
    const br = change.rectangleBottomRightCornerRadius;
    const bl = change.rectangleBottomLeftCornerRadius;
    const radius = change.cornerRadius ?? tl;
    if (typeof radius === "number" && radius > 0) {
      decodedNode.cornerRadius = round2(radius);
    }
    if (
      typeof tl === "number" ||
      typeof tr === "number" ||
      typeof br === "number" ||
      typeof bl === "number"
    ) {
      const fallback = typeof radius === "number" ? radius : 0;
      const tuple: [number, number, number, number] = [
        round2(tl ?? fallback),
        round2(tr ?? fallback),
        round2(br ?? fallback),
        round2(bl ?? fallback),
      ];
      if (tuple.some((v) => v > 0)) {
        decodedNode.cornerRadii = tuple;
      }
    }
    if (typeof change.opacity === "number" && change.opacity < 1) {
      decodedNode.opacity = round2(change.opacity);
    }
    if (change.frameMaskDisabled === false) {
      decodedNode.clipsContent = true;
    }

    if (change.type === "TEXT") {
      if (
        typeof change.textData?.characters === "string" &&
        change.textData.characters.length > 0
      ) {
        decodedNode.characters = normalizeFigmaText(change.textData.characters);
      }
      if (change.fontName?.family) {
        const family = change.fontName.family;
        const style = change.fontName.style ?? "Regular";
        decodedNode.fontName = { family, style };
        recordFont(family, style);
      }
      if (typeof change.fontSize === "number" && change.fontSize > 0) {
        decodedNode.fontSize = round2(change.fontSize);
      }
      const runs = extractTextRuns(
        change.textData,
        decodedNode.fontSize,
        images,
        resolveColorVar,
        recordFont,
      );
      if (runs) decodedNode.textRuns = runs;
      // Figma stores the authoritative resolved glyph size & line height in `derivedTextData`
      // after evaluating text styles, responsive Sites breakpoints, and instance overrides.
      const derivedGlyphs = change.derivedTextData?.glyphs;
      if (
        Array.isArray(derivedGlyphs) &&
        derivedGlyphs.length > 0 &&
        !runs?.some((r) => r.fontSize !== undefined)
      ) {
        const firstSize = derivedGlyphs[0]?.fontSize;
        if (
          typeof firstSize === "number" &&
          firstSize > 0 &&
          derivedGlyphs.every(
            (g) => typeof g.fontSize !== "number" || Math.abs(g.fontSize - firstSize) < 0.05,
          )
        ) {
          decodedNode.fontSize = round2(firstSize);
        }
      }
      if (typeof change.textAlignHorizontal === "string" && change.textAlignHorizontal) {
        decodedNode.textAlignHorizontal = change.textAlignHorizontal;
      }
      if (typeof change.textAlignVertical === "string" && change.textAlignVertical) {
        decodedNode.textAlignVertical = change.textAlignVertical;
      }
      if (typeof change.textAutoResize === "string" && change.textAutoResize) {
        decodedNode.textAutoResize = change.textAutoResize;
      }
      if (change.textTruncation === "ENDING") {
        decodedNode.textTruncation = change.textTruncation;
      }
      if (typeof change.maxLines === "number" && change.maxLines > 0) {
        decodedNode.maxLines = Math.round(change.maxLines);
      }
      if (change.textDecoration === "UNDERLINE" || change.textDecoration === "STRIKETHROUGH") {
        decodedNode.textDecoration = change.textDecoration;
      }
      if (
        typeof change.textCase === "string" &&
        change.textCase &&
        change.textCase !== "ORIGINAL"
      ) {
        decodedNode.textCase = change.textCase;
      }
      const derivedLineH = change.derivedTextData?.baselines?.[0]?.lineHeight;
      if (
        typeof derivedLineH === "number" &&
        derivedLineH > 0 &&
        !runs?.some((r) => r.fontSize !== undefined)
      ) {
        decodedNode.lineHeightPx = round2(derivedLineH);
      } else if (
        change.lineHeight &&
        typeof change.lineHeight.value === "number" &&
        change.lineHeight.value > 0
      ) {
        const units = change.lineHeight.units;
        if (units === "PERCENT") {
          if (decodedNode.fontSize) {
            decodedNode.lineHeightPx = round2(
              (decodedNode.fontSize * change.lineHeight.value) / 100,
            );
          }
        } else if (units === "RAW") {
          if (change.lineHeight.value < 20 && decodedNode.fontSize) {
            decodedNode.lineHeightPx = round2(decodedNode.fontSize * change.lineHeight.value);
          }
        } else if (units === "PIXELS" || change.lineHeight.value >= 6) {
          decodedNode.lineHeightPx = round2(change.lineHeight.value);
        }
      }
      if (
        change.letterSpacing &&
        typeof change.letterSpacing.value === "number" &&
        change.letterSpacing.value !== 0
      ) {
        decodedNode.letterSpacing =
          change.letterSpacing.units === "PERCENT" && decodedNode.fontSize
            ? round2((decodedNode.fontSize * change.letterSpacing.value) / 100)
            : round2(change.letterSpacing.value);
      }
    }

    if (change.stackMode && change.stackMode !== "NONE") {
      decodedNode.autoLayout = {
        mode: change.stackMode,
        ...(typeof change.stackSpacing === "number"
          ? { spacing: round2(change.stackSpacing) }
          : {}),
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
        ...(typeof change.stackPrimaryAlignItems === "string" && change.stackPrimaryAlignItems
          ? { primaryAxisAlign: change.stackPrimaryAlignItems }
          : {}),
        ...(typeof change.stackCounterAlignItems === "string" && change.stackCounterAlignItems
          ? { counterAxisAlign: change.stackCounterAlignItems }
          : {}),
        ...(typeof change.stackPrimarySizing === "string" && change.stackPrimarySizing
          ? { primarySizing: change.stackPrimarySizing }
          : {}),
        ...(typeof change.stackCounterSizing === "string" && change.stackCounterSizing
          ? { counterSizing: change.stackCounterSizing }
          : {}),
        ...(typeof change.stackWrap === "string" && change.stackWrap
          ? { wrap: change.stackWrap }
          : {}),
      };
    }

    if (Array.isArray(change.effects) && change.effects.length > 0) {
      decodedNode.effectsCount = change.effects.length;
      const shadows: FigDecodedShadow[] = [];
      for (const eff of change.effects) {
        if (!eff || eff.visible === false) continue;
        if (eff.type === "FOREGROUND_BLUR" || eff.type === "LAYER_BLUR") {
          if (typeof eff.radius === "number" && eff.radius > 0) {
            decodedNode.layerBlurPx = round2(eff.radius / 2);
          }
          continue;
        }
        if (eff.type === "BACKGROUND_BLUR") {
          if (typeof eff.radius === "number" && eff.radius > 0) {
            decodedNode.backdropBlurPx = round2(eff.radius / 2);
          }
          continue;
        }
        if (eff.type !== "DROP_SHADOW" && eff.type !== "INNER_SHADOW") continue;
        const varColor = resolveColorVar(eff.colorVar?.value);
        const rawColor = varColor ?? eff.color;
        if (!rawColor) continue;
        const effAlpha = varColor
          ? typeof eff.color?.a === "number" && eff.color.a < 0.999
            ? eff.color.a
            : (varColor.a ?? 1)
          : (rawColor.a ?? 1);
        if (effAlpha <= 0) continue;
        shadows.push({
          type: eff.type,
          color: {
            r: rawColor.r ?? 0,
            g: rawColor.g ?? 0,
            b: rawColor.b ?? 0,
            a: effAlpha,
          },
          offsetX: round2(eff.offset?.x ?? 0),
          offsetY: round2(eff.offset?.y ?? 0),
          radius: round2(eff.radius ?? 0),
          spread: round2(eff.spread ?? 0),
        });
      }
      if (shadows.length > 0) decodedNode.shadows = shadows;
    }

    const vectorPaths = extractVectorPaths(change, message.blobs);
    if (vectorPaths) decodedNode.vectorPaths = vectorPaths;
    if (
      (nodeType === "STAR" || nodeType === "REGULAR_POLYGON") &&
      typeof change.count === "number" &&
      change.count >= 3
    ) {
      decodedNode.pointCount = Math.round(change.count);
    }
    if (
      nodeType === "STAR" &&
      typeof change.starInnerScale === "number" &&
      change.starInnerScale > 0 &&
      change.starInnerScale <= 1
    ) {
      decodedNode.starInnerScale = round2(change.starInnerScale * 100) / 100;
    }
    if (
      nodeType === "BOOLEAN_OPERATION" &&
      typeof change.booleanOperation === "string" &&
      change.booleanOperation
    ) {
      decodedNode.booleanOperation = change.booleanOperation;
    }

    const symbolId = guidKey(effectiveSymbolGuid(change));
    if (symbolId) decodedNode.componentRef = symbolId;

    flatNodes.push(decodedNode);

    const isBooleanBaked = change.type === "BOOLEAN_OPERATION" && Boolean(decodedNode.vectorPaths);
    const isInstanceExpandable =
      change.type === "INSTANCE" &&
      Boolean(symbolId) &&
      (instanceCtx?.depth ?? 0) < MAX_INSTANCE_DEPTH &&
      !instanceCtx?.symbolStack.has(symbolId!);

    if (isInstanceExpandable && symbolId) {
      const symbolKids = childrenOf.get(symbolId);
      if (symbolKids?.length) {
        const hopKeys = distinctKeys([
          guidKey(rawChange.overrideKey),
          guidKey(rawChange.guid),
          guidKey(change.overrideKey),
        ]);
        const outerStrippedOverrides = instanceCtx
          ? stripHopPrefixes(instanceCtx.symbolOverridesByPath, hopKeys)
          : new Map<string, FigSymbolOverride>();
        const mergedOverrides = layerOverrideMaps(
          indexOverrides(rawChange.symbolData?.symbolOverrides),
          outerStrippedOverrides,
        );

        const outerStrippedDerived = instanceCtx
          ? stripHopPrefixes(instanceCtx.derivedByPath, hopKeys)
          : new Map<string, FigSymbolOverride>();
        const mergedDerived = layerOverrideMaps(
          indexOverrides(rawChange.derivedSymbolData),
          outerStrippedDerived,
        );

        // Inner component prop assignments sit underneath outer assignments so outer props win.
        const mergedProps = new Map<string, FigComponentPropAssignment>();
        for (const assign of rawChange.componentPropAssignments ?? []) {
          const dk = guidKey(assign.defID);
          if (dk) mergedProps.set(dk, assign);
        }
        for (const [dk, assign] of instanceCtx?.propAssignments ?? []) {
          mergedProps.set(dk, assign);
        }

        const nextSymbolStack = new Set(instanceCtx?.symbolStack ?? []);
        nextSymbolStack.add(symbolId);

        symbolKids.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
        const childIds: string[] = [];
        for (const kid of symbolKids) {
          const built = visit(kid.key, nodeId, abs, {
            symbolOverridesByPath: mergedOverrides,
            derivedByPath: mergedDerived,
            propAssignments: mergedProps,
            symbolStack: nextSymbolStack,
            depth: (instanceCtx?.depth ?? 0) + 1,
          });
          if (built) childIds.push(built.id);
        }
        if (childIds.length) decodedNode.childrenIds = childIds;
      }
    } else if (!isBooleanBaked) {
      const kids = childrenOf.get(key);
      if (kids?.length) {
        kids.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
        const childIds: string[] = [];
        for (const kid of kids) {
          const built = visit(kid.key, nodeId, abs, instanceCtx);
          if (built) childIds.push(built.id);
        }
        if (childIds.length) decodedNode.childrenIds = childIds;
      }
    }

    visiting.delete(nodeId);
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
      warnings.push(
        `kiwi: ${err instanceof Error ? err.message : String(err)} (degraded to assets-only)`,
      );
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
