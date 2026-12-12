import type { ParsedBorderAndEffects } from "./css-parsers";
import { mapCssFrameBlendMode, parseCssColor, parseCssEffectsAndBorders } from "./css-parsers";
import type { FigGuid, FigMatrix, FigNodeChangeInput, FigPaintInput } from "./fig-schema";
import type { InferredContainerLayout } from "./layout-infer";
import type { BoxRect } from "./text-nodes";

export function cornerRadiusFields(be: ParsedBorderAndEffects): Partial<FigNodeChangeInput> {
  if (be.cornerRadius !== undefined) return { cornerRadius: be.cornerRadius };
  if (be.rectangleCornerRadiiIndependent) {
    return {
      rectangleCornerRadiiIndependent: true,
      rectangleTopLeftCornerRadius: be.rectangleTopLeftCornerRadius,
      rectangleTopRightCornerRadius: be.rectangleTopRightCornerRadius,
      rectangleBottomRightCornerRadius: be.rectangleBottomRightCornerRadius,
      rectangleBottomLeftCornerRadius: be.rectangleBottomLeftCornerRadius,
    };
  }
  return {};
}

export function buildStyledFrameNode(params: {
  guid: FigGuid;
  parentGuid: FigGuid;
  position: string;
  name: string;
  opacity: number;
  style: CSSStyleDeclaration;
  rect: BoxRect;
  relX: number;
  relY: number;
  transform?: FigMatrix;
  fills: FigPaintInput[];
  be: ParsedBorderAndEffects;
  clipsContent: boolean;
  inferred: InferredContainerLayout;
  layoutChildSpec?: { positioning?: "AUTO" | "ABSOLUTE"; grow?: number };
}): FigNodeChangeInput {
  const { be, inferred, layoutChildSpec } = params;
  return {
    guid: params.guid,
    phase: "CREATED",
    parentIndex: { guid: params.parentGuid, position: params.position },
    type: "FRAME",
    name: params.name.slice(0, 64),
    visible: true,
    opacity: params.opacity,
    blendMode: mapCssFrameBlendMode(params.style.mixBlendMode, params.style.isolation),
    size: { x: Math.max(1, params.rect.width), y: Math.max(1, params.rect.height) },
    transform: params.transform ?? {
      m00: 1,
      m01: 0,
      m02: params.relX,
      m10: 0,
      m11: 1,
      m12: params.relY,
    },
    fillPaints: params.fills,
    strokePaints: be.strokePaints,
    strokeWeight: be.strokeWeight,
    strokeAlign: be.strokeAlign,
    ...(be.borderStrokeWeightsIndependent
      ? {
          borderStrokeWeightsIndependent: true,
          borderTopWeight: be.borderTopWeight,
          borderRightWeight: be.borderRightWeight,
          borderBottomWeight: be.borderBottomWeight,
          borderLeftWeight: be.borderLeftWeight,
        }
      : {}),
    ...(be.dashPattern ? { dashPattern: be.dashPattern } : {}),
    effects: be.effects,
    ...cornerRadiusFields(be),
    frameMaskDisabled: !params.clipsContent,
    resizeToFit: false,
    stackMode: inferred.stackMode,
    ...(inferred.stackMode !== "NONE"
      ? {
          stackSpacing: inferred.stackSpacing,
          stackHorizontalPadding: inferred.stackHorizontalPadding,
          stackVerticalPadding: inferred.stackVerticalPadding,
          stackPaddingRight: inferred.stackPaddingRight,
          stackPaddingBottom: inferred.stackPaddingBottom,
          stackPrimarySizing: inferred.stackPrimarySizing,
          stackCounterSizing: inferred.stackCounterSizing,
          stackPrimaryAlignItems: inferred.stackPrimaryAlignItems,
          stackCounterAlignItems: inferred.stackCounterAlignItems,
        }
      : {}),
    ...(layoutChildSpec?.positioning ? { stackPositioning: layoutChildSpec.positioning } : {}),
    ...(layoutChildSpec?.grow && layoutChildSpec.grow > 0
      ? { stackChildPrimaryGrow: layoutChildSpec.grow }
      : {}),
  };
}

export function buildPseudoChildIfVisible(
  el: Element,
  pseudo: "::before" | "::after",
  win: Window,
  parentBox: BoxRect,
  parentGuid: FigGuid,
  positionStr: string,
  allocateGuid: () => FigGuid,
): FigNodeChangeInput | null {
  let ps: CSSStyleDeclaration;
  try {
    ps = win.getComputedStyle(el, pseudo);
  } catch {
    return null;
  }
  const content = ps.content?.trim();
  if (!content || content === "none" || content === "normal") return null;
  const w = Number.parseFloat(ps.width);
  const h = Number.parseFloat(ps.height);
  const bg = parseCssColor(ps.backgroundColor);
  if (!bg || bg.a <= 0.01 || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0.5 || h <= 0.5) {
    return null;
  }
  const leftVal = Number.parseFloat(ps.left);
  const rightVal = Number.parseFloat(ps.right);
  const topVal = Number.parseFloat(ps.top);
  const bottomVal = Number.parseFloat(ps.bottom);
  const x = Number.isFinite(leftVal)
    ? leftVal
    : Number.isFinite(rightVal)
      ? parentBox.width - rightVal - w
      : 0;
  const y = Number.isFinite(topVal)
    ? topVal
    : Number.isFinite(bottomVal)
      ? parentBox.height - bottomVal - h
      : 0;

  const be = parseCssEffectsAndBorders(ps, { width: w, height: h });
  return {
    guid: allocateGuid(),
    phase: "CREATED",
    parentIndex: { guid: parentGuid, position: positionStr },
    type: "RECTANGLE",
    name: pseudo,
    visible: true,
    opacity: Number.parseFloat(ps.opacity || "1") || 1,
    size: { x: w, y: h },
    transform: { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y },
    fillPaints: [
      {
        type: "SOLID",
        color: { r: bg.r, g: bg.g, b: bg.b, a: 1 },
        opacity: bg.a,
        visible: true,
        blendMode: "NORMAL",
      },
    ],
    strokeWeight: be.strokeWeight,
    strokeAlign: be.strokeAlign,
    strokePaints: be.strokePaints,
    effects: be.effects,
    ...cornerRadiusFields(be),
    stackPositioning: "ABSOLUTE",
  };
}
