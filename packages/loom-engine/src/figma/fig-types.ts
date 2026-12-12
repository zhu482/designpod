/**
 * Type definitions for offline Figma `.fig` / `.jam` / `.deck` Kiwi decoding.
 */

export interface FigPaintColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface FigGradientStop {
  color: FigPaintColor;
  position: number;
}

export interface FigDecodedShadow {
  type: "DROP_SHADOW" | "INNER_SHADOW";
  color: FigPaintColor;
  offsetX: number;
  offsetY: number;
  radius: number;
  spread: number;
}

export interface FigVectorSubPath {
  d: string;
  windingRule?: "NONZERO" | "EVENODD" | undefined;
}

export interface FigVectorPath {
  d: string;
  strokeCap?: string | undefined;
  strokeJoin?: string | undefined;
  fillPaths?: FigVectorSubPath[] | undefined;
  strokePaths?: FigVectorSubPath[] | undefined;
}

export interface FigDecodedTextRun {
  text: string;
  color?: FigPaintColor | undefined;
  opacity?: number | undefined;
  fontName?: { family: string; style: string } | undefined;
  fontSize?: number | undefined;
  letterSpacing?: number | undefined;
  textDecoration?: "UNDERLINE" | "STRIKETHROUGH" | undefined;
}

export interface FigExtractedPaint {
  type: string;
  color?: FigPaintColor | undefined;
  opacity?: number | undefined;
  blendMode?: string | undefined;
  gradientTransform?: [number, number, number, number, number, number] | undefined;
  imageTransform?: [number, number, number, number, number, number] | undefined;
  imageHash?: string | undefined;
  imageScaleMode?: string | undefined;
  imageScale?: number | undefined;
  originalImageWidth?: number | undefined;
  originalImageHeight?: number | undefined;
  gradientStops?: FigGradientStop[] | undefined;
}

export interface FigAutoLayout {
  mode: string;
  spacing?: number | undefined;
  paddingTop?: number | undefined;
  paddingRight?: number | undefined;
  paddingBottom?: number | undefined;
  paddingLeft?: number | undefined;
  primaryAxisAlign?: string | undefined;
  counterAxisAlign?: string | undefined;
  primarySizing?: string | undefined;
  counterSizing?: string | undefined;
  wrap?: string | undefined;
}

export interface FigDecodedNode {
  id: string;
  name: string;
  type: string;
  parentId?: string | undefined;
  childrenIds?: string[] | undefined;
  box?: { x: number; y: number; w: number; h: number } | undefined;
  localPos?: { x: number; y: number } | undefined;
  /** Exact local 2x3 affine matrix [m00, m01, m02, m10, m11, m12] relative to parent. */
  localTransform?: [number, number, number, number, number, number] | undefined;
  /** Exact world 2x3 affine matrix [m00, m01, m02, m10, m11, m12] from canvas root. */
  absTransform?: [number, number, number, number, number, number] | undefined;
  rotationDeg?: number | undefined;
  blendMode?: string | undefined;
  fills?: FigExtractedPaint[] | undefined;
  strokes?: FigExtractedPaint[] | undefined;
  strokeWeight?: number | undefined;
  strokeAlign?: string | undefined;
  dashPattern?: number[] | undefined;
  borderWeights?: [number, number, number, number] | undefined;
  cornerRadius?: number | undefined;
  cornerRadii?: [number, number, number, number] | undefined;
  opacity?: number | undefined;
  clipsContent?: boolean | undefined;
  isMask?: boolean | undefined;
  maskType?: string | undefined;
  characters?: string | undefined;
  textRuns?: FigDecodedTextRun[] | undefined;
  fontName?: { family: string; style: string } | undefined;
  fontSize?: number | undefined;
  textAlignHorizontal?: string | undefined;
  textAlignVertical?: string | undefined;
  textAutoResize?: string | undefined;
  textTruncation?: string | undefined;
  maxLines?: number | undefined;
  textDecoration?: string | undefined;
  textCase?: string | undefined;
  lineHeightPx?: number | undefined;
  letterSpacing?: number | undefined;
  autoLayout?: FigAutoLayout | undefined;
  shadows?: FigDecodedShadow[] | undefined;
  layerBlurPx?: number | undefined;
  backdropBlurPx?: number | undefined;
  vectorPaths?: FigVectorPath | undefined;
  /** Vertex count for STAR and REGULAR_POLYGON nodes without compiled fillGeometry. */
  pointCount?: number | undefined;
  /** Inner-to-outer radius ratio for STAR nodes. */
  starInnerScale?: number | undefined;
  /** Operation kind for BOOLEAN_OPERATION nodes (UNION / SUBTRACT / INTERSECT / EXCLUDE). */
  booleanOperation?: string | undefined;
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

export interface FigGuid {
  sessionID?: number;
  localID?: number;
}

export interface FigMatrix {
  m00?: number;
  m01?: number;
  m02?: number;
  m10?: number;
  m11?: number;
  m12?: number;
}

export interface FigPaintStop {
  color?: { r?: number; g?: number; b?: number; a?: number };
  position?: number;
}

export interface FigVariableValueRef {
  alias?: {
    assetRef?: { key?: string };
    guid?: FigGuid;
  };
  colorValue?: { r?: number; g?: number; b?: number; a?: number };
}

export interface FigVariableData {
  dataType?: string;
  value?: FigVariableValueRef;
}

export interface FigPaint {
  type?: string;
  color?: { r?: number; g?: number; b?: number; a?: number };
  colorVar?: FigVariableData;
  stops?: FigPaintStop[];
  opacity?: number;
  visible?: boolean;
  blendMode?: string;
  transform?: FigMatrix;
  image?: { hash?: Uint8Array | number[] };
  imageScaleMode?: string;
  scale?: number;
  originalImageWidth?: number;
  originalImageHeight?: number;
}

export interface FigEffect {
  type?: string;
  visible?: boolean;
  color?: { r?: number; g?: number; b?: number; a?: number };
  colorVar?: FigVariableData;
  offset?: { x?: number; y?: number };
  radius?: number;
  spread?: number;
}

export interface FigCompiledPath {
  windingRule?: string;
  commandsBlob?: number;
  styleID?: number;
}

export interface FigVectorData {
  vectorNetworkBlob?: number;
  normalizedSize?: { x?: number; y?: number };
}

export interface FigBlob {
  bytes?: Uint8Array;
}

export interface FigGuidPath {
  guids?: FigGuid[];
}

export interface FigTextData {
  characters?: string;
  characterStyleIDs?: number[];
  styleOverrideTable?: FigNodeChange[];
}

export interface FigDerivedTextData {
  layoutSize?: { x?: number; y?: number };
  baselines?: Array<{
    lineHeight?: number;
    lineAscent?: number;
    firstCharacter?: number;
    endCharacter?: number;
  }>;
  glyphs?: Array<{
    fontSize?: number;
    firstCharacter?: number;
  }>;
}

export interface FigComponentPropRef {
  defID?: FigGuid;
  componentPropNodeField?: string;
}

export interface FigComponentPropAssignment {
  defID?: FigGuid;
  value?: {
    boolValue?: boolean;
    textValue?: FigTextData;
    guidValue?: FigGuid;
  };
  varValue?: {
    value?: {
      boolValue?: boolean;
      textDataValue?: FigTextData;
      symbolIdValue?: { guid?: FigGuid };
    };
  };
}

export interface FigSymbolOverride {
  guidPath?: FigGuidPath;
  overrideKey?: FigGuid;
  overriddenSymbolID?: FigGuid;
  name?: string;
  size?: { x?: number; y?: number };
  transform?: FigMatrix;
  fillPaints?: FigPaint[];
  strokePaints?: FigPaint[];
  strokeWeight?: number;
  cornerRadius?: number;
  rectangleTopLeftCornerRadius?: number;
  rectangleTopRightCornerRadius?: number;
  rectangleBottomRightCornerRadius?: number;
  rectangleBottomLeftCornerRadius?: number;
  opacity?: number;
  visible?: boolean;
  blendMode?: string;
  strokeAlign?: string;
  dashPattern?: number[];
  borderStrokeWeightsIndependent?: boolean;
  borderTopWeight?: number;
  borderRightWeight?: number;
  borderBottomWeight?: number;
  borderLeftWeight?: number;
  borderTopHidden?: boolean;
  borderRightHidden?: boolean;
  borderBottomHidden?: boolean;
  borderLeftHidden?: boolean;
  mask?: boolean;
  maskType?: string;
  frameMaskDisabled?: boolean;
  fontName?: { family?: string; style?: string };
  fontSize?: number;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textAutoResize?: string;
  textTruncation?: string;
  maxLines?: number;
  textDecoration?: string;
  textCase?: string;
  lineHeight?: { value?: number; units?: string };
  letterSpacing?: { value?: number; units?: string };
  textData?: FigTextData;
  derivedTextData?: FigDerivedTextData;
  strokeCap?: string;
  strokeJoin?: string;
  count?: number;
  starInnerScale?: number;
  booleanOperation?: string;
  vectorData?: FigVectorData;
  fillGeometry?: FigCompiledPath[];
  strokeGeometry?: FigCompiledPath[];
  effects?: FigEffect[];
  stackMode?: string;
  stackSpacing?: number;
  stackVerticalPadding?: number;
  stackHorizontalPadding?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  stackPrimaryAlignItems?: string;
  stackCounterAlignItems?: string;
  stackPrimarySizing?: string;
  stackCounterSizing?: string;
  stackWrap?: string;
  symbolData?: { symbolID?: FigGuid };
}

export interface FigNodeChange {
  guid?: FigGuid;
  key?: string;
  styleID?: number;
  overrideKey?: FigGuid;
  overriddenSymbolID?: FigGuid;
  variableResolvedType?: string;
  variableDataValues?: {
    entries?: Array<{
      variableData?: FigVariableData;
    }>;
  };
  parentIndex?: { guid?: FigGuid; position?: string };
  type?: string;
  name?: string;
  size?: { x?: number; y?: number };
  transform?: FigMatrix;
  fillPaints?: FigPaint[];
  strokePaints?: FigPaint[];
  strokeWeight?: number;
  strokeCap?: string;
  strokeJoin?: string;
  cornerRadius?: number;
  rectangleTopLeftCornerRadius?: number;
  rectangleTopRightCornerRadius?: number;
  rectangleBottomRightCornerRadius?: number;
  rectangleBottomLeftCornerRadius?: number;
  opacity?: number;
  visible?: boolean;
  blendMode?: string;
  strokeAlign?: string;
  dashPattern?: number[];
  borderStrokeWeightsIndependent?: boolean;
  borderTopWeight?: number;
  borderRightWeight?: number;
  borderBottomWeight?: number;
  borderLeftWeight?: number;
  borderTopHidden?: boolean;
  borderRightHidden?: boolean;
  borderBottomHidden?: boolean;
  borderLeftHidden?: boolean;
  mask?: boolean;
  maskType?: string;
  frameMaskDisabled?: boolean;
  fontName?: { family?: string; style?: string };
  fontSize?: number;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textAutoResize?: string;
  textTruncation?: string;
  maxLines?: number;
  textDecoration?: string;
  textCase?: string;
  lineHeight?: { value?: number; units?: string };
  letterSpacing?: { value?: number; units?: string };
  textData?: FigTextData;
  derivedTextData?: FigDerivedTextData;
  count?: number;
  starInnerScale?: number;
  booleanOperation?: string;
  vectorData?: FigVectorData;
  fillGeometry?: FigCompiledPath[];
  strokeGeometry?: FigCompiledPath[];
  stackMode?: string;
  stackSpacing?: number;
  stackVerticalPadding?: number;
  stackHorizontalPadding?: number;
  stackPaddingRight?: number;
  stackPaddingBottom?: number;
  stackPrimaryAlignItems?: string;
  stackCounterAlignItems?: string;
  stackPrimarySizing?: string;
  stackCounterSizing?: string;
  stackWrap?: string;
  effects?: FigEffect[];
  symbolData?: { symbolID?: FigGuid; symbolOverrides?: FigSymbolOverride[] };
  derivedSymbolData?: FigSymbolOverride[];
  componentPropAssignments?: FigComponentPropAssignment[];
  componentPropRefs?: FigComponentPropRef[];
}
