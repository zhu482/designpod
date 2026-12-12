/**
 * Component instance, Variant (`overriddenSymbolID` + `overrideKey`), prop assignment,
 * and `derivedSymbolData` override resolution helpers for Figma Kiwi node graphs.
 */

import { guidKey } from "./fig-geometry.js";
import type {
  FigComponentPropAssignment,
  FigGuid,
  FigGuidPath,
  FigNodeChange,
  FigSymbolOverride,
} from "./fig-types.js";

const OVERRIDE_SCALAR_KEYS = [
  "name",
  "visible",
  "opacity",
  "blendMode",
  "strokeAlign",
  "dashPattern",
  "borderStrokeWeightsIndependent",
  "borderTopWeight",
  "borderRightWeight",
  "borderBottomWeight",
  "borderLeftWeight",
  "borderTopHidden",
  "borderRightHidden",
  "borderBottomHidden",
  "borderLeftHidden",
  "mask",
  "maskType",
  "frameMaskDisabled",
  "fontName",
  "fontSize",
  "textAlignHorizontal",
  "textAlignVertical",
  "textAutoResize",
  "textTruncation",
  "maxLines",
  "textDecoration",
  "lineHeight",
  "letterSpacing",
  "strokeCap",
  "strokeJoin",
  "vectorData",
  "fillGeometry",
  "strokeGeometry",
  "strokeWeight",
  "cornerRadius",
  "rectangleTopLeftCornerRadius",
  "rectangleTopRightCornerRadius",
  "rectangleBottomRightCornerRadius",
  "rectangleBottomLeftCornerRadius",
  "stackMode",
  "stackSpacing",
  "stackVerticalPadding",
  "stackHorizontalPadding",
  "stackPaddingRight",
  "stackPaddingBottom",
  "stackPrimaryAlignItems",
  "stackCounterAlignItems",
  "stackPrimarySizing",
  "stackCounterSizing",
  "stackWrap",
  "size",
  "transform",
] as const;

const INHERITED_SYMBOL_KEYS = [
  "fillPaints",
  "strokePaints",
  "strokeWeight",
  "cornerRadius",
  "rectangleTopLeftCornerRadius",
  "rectangleTopRightCornerRadius",
  "rectangleBottomRightCornerRadius",
  "rectangleBottomLeftCornerRadius",
  "stackMode",
  "stackSpacing",
  "stackVerticalPadding",
  "stackHorizontalPadding",
  "stackPaddingRight",
  "stackPaddingBottom",
  "stackPrimaryAlignItems",
  "stackCounterAlignItems",
  "frameMaskDisabled",
  "blendMode",
  "strokeAlign",
  "dashPattern",
  "effects",
] as const;

export function effectiveSymbolGuid(change: {
  overriddenSymbolID?: FigGuid;
  symbolData?: { symbolID?: FigGuid };
}): FigGuid | undefined {
  return change.overriddenSymbolID ?? change.symbolData?.symbolID;
}

export function guidPathKey(path?: FigGuidPath): string {
  return (path?.guids ?? [])
    .map((g) => guidKey(g))
    .filter((k): k is string => Boolean(k))
    .join("/");
}

export function mergeTextData(
  base: FigNodeChange["textData"],
  top: FigNodeChange["textData"],
): FigNodeChange["textData"] {
  if (!top) return base;
  if (!base) return top;
  if (
    top.characters !== undefined &&
    top.characters !== base.characters &&
    top.characterStyleIDs === undefined
  ) {
    return {
      characters: top.characters,
      ...(top.styleOverrideTable ? { styleOverrideTable: top.styleOverrideTable } : {}),
    };
  }
  return { ...base, ...top };
}

export function mergeSymbolOverrides(
  base: FigSymbolOverride | undefined,
  top: FigSymbolOverride | undefined,
): FigSymbolOverride | undefined {
  if (!base) return top;
  if (!top) return base;
  const merged: FigSymbolOverride = { ...base };
  for (const [key, val] of Object.entries(top) as Array<[keyof FigSymbolOverride, unknown]>) {
    if (val !== undefined && key !== "symbolData" && key !== "textData") {
      (merged as Record<string, unknown>)[key] = val;
    }
  }
  if (top.textData !== undefined) {
    const nextText = mergeTextData(base.textData, top.textData);
    if (nextText !== undefined) merged.textData = nextText;
  }
  const topSwap = top.overriddenSymbolID ?? top.symbolData?.symbolID;
  if (topSwap) {
    merged.overriddenSymbolID = topSwap;
    merged.symbolData = { ...base.symbolData, ...top.symbolData, symbolID: topSwap };
  } else if (top.symbolData !== undefined) {
    merged.symbolData = { ...base.symbolData, ...top.symbolData };
  }
  return merged;
}

export function indexOverrides(list?: FigSymbolOverride[]): Map<string, FigSymbolOverride> {
  const map = new Map<string, FigSymbolOverride>();
  if (!Array.isArray(list)) return map;
  for (const item of list) {
    const k = guidPathKey(item.guidPath);
    if (!k) continue;
    const prev = map.get(k);
    const next = prev ? mergeSymbolOverrides(prev, item) : item;
    if (next) map.set(k, next);
  }
  return map;
}

export function distinctKeys(candidates: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of candidates) {
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

export function lookupOverride(
  map: ReadonlyMap<string, FigSymbolOverride>,
  keys: readonly string[],
): FigSymbolOverride | undefined {
  let acc: FigSymbolOverride | undefined;
  for (const k of keys) {
    const hit = map.get(k);
    if (hit) acc = acc ? mergeSymbolOverrides(acc, hit) : hit;
  }
  return acc;
}

export function stripHopPrefixes(
  map: ReadonlyMap<string, FigSymbolOverride>,
  hopKeys: readonly string[],
): Map<string, FigSymbolOverride> {
  const out = new Map<string, FigSymbolOverride>();
  if (hopKeys.length === 0 || map.size === 0) return out;
  for (const hk of hopKeys) {
    const prefix = `${hk}/`;
    for (const [p, ov] of map) {
      if (!p.startsWith(prefix)) continue;
      const tail = p.slice(prefix.length);
      if (!tail) continue;
      const prev = out.get(tail);
      const next = prev ? mergeSymbolOverrides(prev, ov) : ov;
      if (next) out.set(tail, next);
    }
  }
  return out;
}

export function layerOverrideMaps(
  innerBase: Map<string, FigSymbolOverride>,
  outerTop: ReadonlyMap<string, FigSymbolOverride>,
): Map<string, FigSymbolOverride> {
  if (outerTop.size === 0) return innerBase;
  const merged = new Map<string, FigSymbolOverride>(innerBase);
  for (const [p, ov] of outerTop) {
    const prev = merged.get(p);
    const next = prev ? mergeSymbolOverrides(prev, ov) : ov;
    if (next) merged.set(p, next);
  }
  return merged;
}

export function applySymbolOverride(
  base: FigNodeChange,
  ov: FigSymbolOverride | undefined,
  isDerivedData = false,
): FigNodeChange {
  if (!ov) return base;
  const merged: FigNodeChange = { ...base };
  const target = merged as Record<string, unknown>;
  const source = ov as Record<string, unknown>;
  for (const key of OVERRIDE_SCALAR_KEYS) {
    if (source[key] !== undefined) target[key] = source[key];
  }

  if (ov.textData !== undefined) {
    const nextText = mergeTextData(merged.textData, ov.textData);
    if (nextText !== undefined) merged.textData = nextText;
  }
  if (ov.derivedTextData !== undefined) {
    merged.derivedTextData = ov.derivedTextData;
  }

  if (!isDerivedData) {
    if (ov.effects !== undefined) merged.effects = ov.effects;
    if (ov.fillPaints !== undefined) merged.fillPaints = ov.fillPaints;
    if (ov.strokePaints !== undefined) merged.strokePaints = ov.strokePaints;
  } else {
    if (ov.effects?.length && merged.effects === undefined) merged.effects = ov.effects;
    if (ov.fillPaints?.length && merged.fillPaints === undefined) {
      merged.fillPaints = ov.fillPaints;
    }
    if (ov.strokePaints?.length && merged.strokePaints === undefined) {
      merged.strokePaints = ov.strokePaints;
    }
  }

  const swapId = ov.overriddenSymbolID ?? ov.symbolData?.symbolID;
  if (swapId) {
    merged.overriddenSymbolID = swapId;
    merged.symbolData = { ...merged.symbolData, symbolID: swapId };
  }
  return merged;
}

export function applyPropAssignments(
  base: FigNodeChange,
  assignments: ReadonlyMap<string, FigComponentPropAssignment>,
): FigNodeChange {
  if (!base.componentPropRefs?.length || assignments.size === 0) return base;
  let next: FigNodeChange = base;
  for (const ref of base.componentPropRefs) {
    const defKey = guidKey(ref.defID);
    if (!defKey) continue;
    const assignment = assignments.get(defKey);
    if (!assignment) continue;
    if (ref.componentPropNodeField === "TEXT_DATA") {
      const textObj = assignment.value?.textValue ?? assignment.varValue?.value?.textDataValue;
      if (typeof textObj?.characters === "string") {
        const mergedText = mergeTextData(next.textData, textObj);
        if (mergedText) next = { ...next, textData: mergedText };
      }
    } else if (ref.componentPropNodeField === "VISIBLE") {
      const vis = assignment.value?.boolValue ?? assignment.varValue?.value?.boolValue;
      if (typeof vis === "boolean") {
        next = { ...next, visible: vis };
      }
    } else if (
      ref.componentPropNodeField === "INSTANCE_SWAP" ||
      ref.componentPropNodeField === "OVERRIDDEN_SYMBOL_ID"
    ) {
      const swapGuid =
        assignment.value?.guidValue ?? assignment.varValue?.value?.symbolIdValue?.guid;
      if (swapGuid) {
        next = {
          ...next,
          overriddenSymbolID: swapGuid,
          symbolData: { ...next.symbolData, symbolID: swapGuid },
        };
      }
    }
  }
  return next;
}

export function inheritSymbolDefaults(
  instanceChange: FigNodeChange,
  symbolChange: FigNodeChange | undefined,
): FigNodeChange {
  if (!symbolChange) return instanceChange;
  const next: FigNodeChange = { ...instanceChange };
  const target = next as Record<string, unknown>;
  const inst = instanceChange as Record<string, unknown>;
  const sym = symbolChange as Record<string, unknown>;
  for (const key of INHERITED_SYMBOL_KEYS) {
    if (inst[key] === undefined && sym[key] !== undefined) {
      target[key] = sym[key];
    }
  }
  return next;
}
