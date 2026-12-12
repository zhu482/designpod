/**
 * Subset of Figma v106 Kiwi binary schema + TypeScript DTOs required for
 * plugin-free browser clipboard export (`fig-kiwi` container).
 * Every field ID and enum value matches Figma desktop/web v106 wire format.
 */

export const FIG_CLIPBOARD_SCHEMA_VERSION = 106;

export type KiwiFieldKind = "ENUM" | "STRUCT" | "MESSAGE";

export interface KiwiFieldDef {
  readonly name: string;
  readonly type: string | null;
  readonly isArray: boolean;
  readonly value: number;
}

export interface KiwiDefinition {
  readonly name: string;
  readonly kind: KiwiFieldKind;
  readonly fields: readonly KiwiFieldDef[];
}

export interface KiwiSchema {
  readonly definitions: readonly KiwiDefinition[];
}

export interface FigGuid {
  readonly sessionID: number;
  readonly localID: number;
}

export interface FigVector {
  readonly x: number;
  readonly y: number;
}

export interface FigMatrix {
  readonly m00: number;
  readonly m01: number;
  readonly m02: number;
  readonly m10: number;
  readonly m11: number;
  readonly m12: number;
}

export interface FigColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface FigColorStop {
  readonly color: FigColor;
  readonly position: number;
}

export interface FigParentIndex {
  readonly guid: FigGuid;
  readonly position: string;
}

export type FigBlendMode =
  | "PASS_THROUGH"
  | "NORMAL"
  | "DARKEN"
  | "MULTIPLY"
  | "LINEAR_BURN"
  | "COLOR_BURN"
  | "LIGHTEN"
  | "SCREEN"
  | "LINEAR_DODGE"
  | "COLOR_DODGE"
  | "OVERLAY"
  | "SOFT_LIGHT"
  | "HARD_LIGHT"
  | "DIFFERENCE"
  | "EXCLUSION"
  | "HUE"
  | "SATURATION"
  | "COLOR"
  | "LUMINOSITY";

export interface FigImageRefInput {
  readonly hash: readonly number[] | Uint8Array;
  readonly name?: string;
  readonly dataBlob: number;
}

export interface FigPaintInput {
  readonly type:
    | "SOLID"
    | "GRADIENT_LINEAR"
    | "GRADIENT_RADIAL"
    | "GRADIENT_ANGULAR"
    | "GRADIENT_DIAMOND"
    | "IMAGE";
  readonly color?: FigColor;
  readonly opacity?: number;
  readonly visible?: boolean;
  readonly blendMode?: FigBlendMode;
  readonly stops?: readonly FigColorStop[];
  readonly transform?: FigMatrix;
  readonly image?: FigImageRefInput;
  readonly imageScaleMode?: "STRETCH" | "FIT" | "FILL" | "TILE";
  readonly rotation?: number;
  readonly scale?: number;
  readonly originalImageWidth?: number;
  readonly originalImageHeight?: number;
  readonly altText?: string;
}

export interface FigEffectInput {
  readonly type: "INNER_SHADOW" | "DROP_SHADOW" | "FOREGROUND_BLUR" | "BACKGROUND_BLUR";
  readonly color?: FigColor;
  readonly offset?: FigVector;
  readonly radius?: number;
  readonly visible?: boolean;
  readonly blendMode?: FigBlendMode;
  readonly spread?: number;
  readonly showShadowBehindNode?: boolean;
}

export interface FigFontName {
  readonly family: string;
  readonly style: string;
  readonly postscript: string;
}

export interface FigNumber {
  readonly value: number;
  readonly units: "RAW" | "PIXELS" | "PERCENT";
}

export interface FigTextLineData {
  readonly lineType: "PLAIN" | "ORDERED_LIST" | "UNORDERED_LIST";
  readonly indentationLevel: number;
  readonly directionality: "LTR" | "RTL";
  readonly listStartOffset: number;
  readonly isFirstLineOfList: boolean;
  readonly sourceDirectionality: "AUTO" | "LTR" | "RTL";
  readonly styleId: number;
}

export interface FigTextData {
  readonly characters: string;
  readonly characterStyleIDs?: readonly number[];
  readonly styleOverrideTable?: readonly FigNodeChangeInput[];
  readonly lines?: readonly FigTextLineData[];
}

export interface FigFontMetaData {
  readonly key: FigFontName;
  readonly fontLineHeight: number;
  readonly fontDigest?: readonly number[] | Uint8Array;
  readonly fontStyle: "NORMAL" | "ITALIC";
  readonly fontWeight: number;
}

export interface FigBaseline {
  readonly position: FigVector;
  readonly width: number;
  readonly lineY: number;
  readonly lineHeight: number;
  readonly firstCharacter: number;
  readonly endCharacter: number;
  readonly lineAscent: number;
}

export interface FigGlyph {
  readonly commandsBlob: number;
  readonly position: FigVector;
  readonly styleID?: number;
  readonly fontSize: number;
  readonly firstCharacter: number;
  readonly advance: number;
  readonly rotation: number;
}

export interface FigDerivedTextData {
  readonly layoutSize: FigVector;
  readonly baselines: readonly FigBaseline[];
  readonly glyphs: readonly FigGlyph[];
  readonly fontMetaData: readonly FigFontMetaData[];
  readonly truncationStartIndex: number;
  readonly truncatedHeight: number;
  readonly logicalIndexToCharacterOffsetMap: readonly number[];
  readonly derivedLines: ReadonlyArray<{ readonly directionality: "LTR" | "RTL" }>;
}

export interface FigPath {
  readonly windingRule: "NONZERO" | "ODD";
  readonly commandsBlob: number;
  readonly styleID: number;
}

export interface FigVectorData {
  readonly vectorNetworkBlob: number;
  readonly normalizedSize: FigVector;
  readonly styleOverrideTable?: readonly FigNodeChangeInput[];
}

export interface FigNodeChangeInput {
  readonly guid?: FigGuid;
  readonly phase?: "CREATED" | "REMOVED";
  readonly parentIndex?: FigParentIndex;
  readonly type?:
    | "NONE"
    | "DOCUMENT"
    | "CANVAS"
    | "GROUP"
    | "FRAME"
    | "BOOLEAN_OPERATION"
    | "VECTOR"
    | "STAR"
    | "LINE"
    | "ELLIPSE"
    | "RECTANGLE"
    | "REGULAR_POLYGON"
    | "ROUNDED_RECTANGLE"
    | "TEXT";
  readonly name?: string;
  readonly visible?: boolean;
  readonly locked?: boolean;
  readonly opacity?: number;
  readonly blendMode?: FigBlendMode;
  readonly size?: FigVector;
  readonly transform?: FigMatrix;
  readonly dashPattern?: readonly number[];
  readonly autoRename?: boolean;
  readonly mask?: boolean;
  readonly maskIsOutline?: boolean;
  readonly cornerRadius?: number;
  readonly fontSize?: number;
  readonly paragraphIndent?: number;
  readonly paragraphSpacing?: number;
  readonly miterLimit?: number;
  readonly strokeWeight?: number;
  readonly horizontalConstraint?: "MIN" | "CENTER" | "MAX" | "STRETCH" | "SCALE";
  readonly strokeAlign?: "CENTER" | "INSIDE" | "OUTSIDE";
  readonly strokeCap?: "NONE" | "ROUND" | "SQUARE";
  readonly strokeJoin?: "MITER" | "BEVEL" | "ROUND";
  readonly textAlignHorizontal?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  readonly textAlignVertical?: "TOP" | "CENTER" | "BOTTOM";
  readonly textCase?: "ORIGINAL" | "UPPER" | "LOWER" | "TITLE" | "SMALL_CAPS" | "SMALL_CAPS_FORCED";
  readonly textDecoration?: "NONE" | "UNDERLINE" | "STRIKETHROUGH";
  readonly verticalConstraint?: "MIN" | "CENTER" | "MAX" | "STRETCH" | "SCALE";
  readonly fillPaints?: readonly FigPaintInput[];
  readonly strokePaints?: readonly FigPaintInput[];
  readonly lineHeight?: FigNumber;
  readonly fontName?: FigFontName;
  readonly textData?: FigTextData;
  readonly effects?: readonly FigEffectInput[];
  readonly textAutoResize?: "NONE" | "WIDTH_AND_HEIGHT" | "HEIGHT";
  readonly vectorData?: FigVectorData;
  readonly styleID?: number;
  readonly backgroundColor?: FigColor;
  readonly fillGeometry?: readonly FigPath[];
  readonly strokeGeometry?: readonly FigPath[];
  readonly stackMode?: "NONE" | "HORIZONTAL" | "VERTICAL" | "GRID";
  readonly stackSpacing?: number;
  readonly stackPadding?: number;
  readonly frameMaskDisabled?: boolean;
  readonly resizeToFit?: boolean;
  readonly stackCounterAlign?: "MIN" | "CENTER" | "MAX" | "STRETCH" | "AUTO" | "BASELINE";
  readonly stackJustify?: "MIN" | "CENTER" | "MAX" | "SPACE_EVENLY" | "SPACE_BETWEEN";
  readonly fontVariantCommonLigatures?: boolean;
  readonly fontVariantContextualLigatures?: boolean;
  readonly fontVariantDiscretionaryLigatures?: boolean;
  readonly internalOnly?: boolean;
  readonly rectangleTopLeftCornerRadius?: number;
  readonly rectangleTopRightCornerRadius?: number;
  readonly rectangleBottomLeftCornerRadius?: number;
  readonly rectangleBottomRightCornerRadius?: number;
  readonly rectangleCornerRadiiIndependent?: boolean;
  readonly cornerSmoothing?: number;
  readonly letterSpacing?: FigNumber;
  readonly fontVersion?: string;
  readonly textUserLayoutVersion?: number;
  readonly stackHorizontalPadding?: number;
  readonly stackVerticalPadding?: number;
  readonly stackCounterSizing?: "FIXED" | "RESIZE_TO_FIT" | "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE";
  readonly stackPrimarySizing?: "FIXED" | "RESIZE_TO_FIT" | "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE";
  readonly stackPrimaryAlignItems?: "MIN" | "CENTER" | "MAX" | "SPACE_EVENLY" | "SPACE_BETWEEN";
  readonly stackCounterAlignItems?: "MIN" | "CENTER" | "MAX" | "BASELINE";
  readonly stackChildPrimaryGrow?: number;
  readonly stackPaddingRight?: number;
  readonly stackPaddingBottom?: number;
  readonly stackChildAlignSelf?: "MIN" | "CENTER" | "MAX" | "STRETCH" | "AUTO" | "BASELINE";
  readonly detachOpticalSizeFromFontSize?: boolean;
  readonly stackPositioning?: "AUTO" | "ABSOLUTE";
  readonly stackReverseZIndex?: boolean;
  readonly textBidiVersion?: number;
  readonly textTruncation?: "DISABLED" | "ENDING";
  readonly bordersTakeSpace?: boolean;
  readonly borderTopWeight?: number;
  readonly borderBottomWeight?: number;
  readonly borderLeftWeight?: number;
  readonly borderRightWeight?: number;
  readonly borderStrokeWeightsIndependent?: boolean;
  readonly maskType?: "ALPHA" | "OUTLINE" | "LUMINANCE";
  readonly stackWrap?: "NO_WRAP" | "WRAP";
  readonly stackCounterSpacing?: number;
  readonly minSize?: { readonly value: FigVector };
  readonly maxSize?: { readonly value: FigVector };
  readonly documentColorProfile?: "LEGACY" | "SRGB" | "DISPLAY_P3";
  readonly maxLines?: number;
  readonly derivedTextData?: FigDerivedTextData;
  readonly emojiImageSet?: "APPLE" | "NOTO";
  readonly textExplicitLayoutVersion?: number;
  readonly pageType?: "DESIGN" | "WHITEBOARD" | "SLIDES";
  readonly textDecorationSkipInk?: boolean;
  readonly targetAspectRatio?: { readonly value: FigVector };
}

export interface FigBlobInput {
  readonly bytes: Uint8Array | readonly number[];
}

export interface FigMessageInput {
  readonly type: "JOIN_START" | "NODE_CHANGES";
  readonly sessionID: number;
  readonly ackID: number;
  readonly nodeChanges: readonly FigNodeChangeInput[];
  readonly blobs: readonly FigBlobInput[];
  readonly pasteID: number;
  readonly pasteFileKey: string;
  readonly pasteIsPartiallyOutsideEnclosingFrame: boolean;
  readonly isCut: boolean;
  readonly pasteEditorType: "DESIGN" | "WHITEBOARD" | "SLIDES";
  readonly publishedAssetGuids: readonly FigGuid[];
  readonly pasteAssetType: "UNKNOWN" | "VARIABLE";
}

function enumDef(name: string, entries: ReadonlyArray<readonly [number, string]>): KiwiDefinition {
  return {
    name,
    kind: "ENUM",
    fields: entries.map(([value, fieldName]) => ({
      name: fieldName,
      type: null,
      isArray: false,
      value,
    })),
  };
}

function f(value: number, name: string, type: string, isArray = false): KiwiFieldDef {
  return { name, type, isArray, value };
}

/**
 * Produces strictly lexicographically ordered printable ASCII fractional index
 * strings (`!0000`, `!0001`, ..., `!zzzz`), avoiding `"10" < "2"` child ordering bugs.
 */
export function fractionalOrderPosition(index: number): string {
  const safe = Math.max(0, Math.floor(index));
  return `!${safe.toString(36).padStart(4, "0")}`;
}

export const FIG_CLIPBOARD_SCHEMA: KiwiSchema = {
  definitions: [
    enumDef("MessageType", [
      [0, "JOIN_START"],
      [1, "NODE_CHANGES"],
    ]),
    enumDef("NodePhase", [
      [0, "CREATED"],
      [1, "REMOVED"],
    ]),
    enumDef("NodeType", [
      [0, "NONE"],
      [1, "DOCUMENT"],
      [2, "CANVAS"],
      [3, "GROUP"],
      [4, "FRAME"],
      [5, "BOOLEAN_OPERATION"],
      [6, "VECTOR"],
      [7, "STAR"],
      [8, "LINE"],
      [9, "ELLIPSE"],
      [10, "RECTANGLE"],
      [11, "REGULAR_POLYGON"],
      [12, "ROUNDED_RECTANGLE"],
      [13, "TEXT"],
    ]),
    enumDef("BlendMode", [
      [0, "PASS_THROUGH"],
      [1, "NORMAL"],
      [2, "DARKEN"],
      [3, "MULTIPLY"],
      [4, "LINEAR_BURN"],
      [5, "COLOR_BURN"],
      [6, "LIGHTEN"],
      [7, "SCREEN"],
      [8, "LINEAR_DODGE"],
      [9, "COLOR_DODGE"],
      [10, "OVERLAY"],
      [11, "SOFT_LIGHT"],
      [12, "HARD_LIGHT"],
      [13, "DIFFERENCE"],
      [14, "EXCLUSION"],
      [15, "HUE"],
      [16, "SATURATION"],
      [17, "COLOR"],
      [18, "LUMINOSITY"],
    ]),
    enumDef("PaintType", [
      [0, "SOLID"],
      [1, "GRADIENT_LINEAR"],
      [2, "GRADIENT_RADIAL"],
      [3, "GRADIENT_ANGULAR"],
      [4, "GRADIENT_DIAMOND"],
      [5, "IMAGE"],
    ]),
    enumDef("ImageScaleMode", [
      [0, "STRETCH"],
      [1, "FIT"],
      [2, "FILL"],
      [3, "TILE"],
    ]),
    enumDef("EffectType", [
      [0, "INNER_SHADOW"],
      [1, "DROP_SHADOW"],
      [2, "FOREGROUND_BLUR"],
      [3, "BACKGROUND_BLUR"],
    ]),
    enumDef("ConstraintType", [
      [0, "MIN"],
      [1, "CENTER"],
      [2, "MAX"],
      [3, "STRETCH"],
      [4, "SCALE"],
    ]),
    enumDef("StrokeAlign", [
      [0, "CENTER"],
      [1, "INSIDE"],
      [2, "OUTSIDE"],
    ]),
    enumDef("StrokeCap", [
      [0, "NONE"],
      [1, "ROUND"],
      [2, "SQUARE"],
    ]),
    enumDef("StrokeJoin", [
      [0, "MITER"],
      [1, "BEVEL"],
      [2, "ROUND"],
    ]),
    enumDef("WindingRule", [
      [0, "NONZERO"],
      [1, "ODD"],
    ]),
    enumDef("MaskType", [
      [0, "ALPHA"],
      [1, "OUTLINE"],
      [2, "LUMINANCE"],
    ]),
    enumDef("StackMode", [
      [0, "NONE"],
      [1, "HORIZONTAL"],
      [2, "VERTICAL"],
      [3, "GRID"],
    ]),
    enumDef("StackAlign", [
      [0, "MIN"],
      [1, "CENTER"],
      [2, "MAX"],
      [3, "BASELINE"],
    ]),
    enumDef("StackCounterAlign", [
      [0, "MIN"],
      [1, "CENTER"],
      [2, "MAX"],
      [3, "STRETCH"],
      [4, "AUTO"],
      [5, "BASELINE"],
    ]),
    enumDef("StackJustify", [
      [0, "MIN"],
      [1, "CENTER"],
      [2, "MAX"],
      [3, "SPACE_EVENLY"],
      [4, "SPACE_BETWEEN"],
    ]),
    enumDef("StackSize", [
      [0, "FIXED"],
      [1, "RESIZE_TO_FIT"],
      [2, "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE"],
    ]),
    enumDef("StackPositioning", [
      [0, "AUTO"],
      [1, "ABSOLUTE"],
    ]),
    enumDef("StackWrap", [
      [0, "NO_WRAP"],
      [1, "WRAP"],
    ]),
    enumDef("TextAlignHorizontal", [
      [0, "LEFT"],
      [1, "CENTER"],
      [2, "RIGHT"],
      [3, "JUSTIFIED"],
    ]),
    enumDef("TextAlignVertical", [
      [0, "TOP"],
      [1, "CENTER"],
      [2, "BOTTOM"],
    ]),
    enumDef("TextAutoResize", [
      [0, "NONE"],
      [1, "WIDTH_AND_HEIGHT"],
      [2, "HEIGHT"],
    ]),
    enumDef("TextCase", [
      [0, "ORIGINAL"],
      [1, "UPPER"],
      [2, "LOWER"],
      [3, "TITLE"],
      [4, "SMALL_CAPS"],
      [5, "SMALL_CAPS_FORCED"],
    ]),
    enumDef("TextDecoration", [
      [0, "NONE"],
      [1, "UNDERLINE"],
      [2, "STRIKETHROUGH"],
    ]),
    enumDef("TextTruncation", [
      [0, "DISABLED"],
      [1, "ENDING"],
    ]),
    enumDef("NumberUnits", [
      [0, "RAW"],
      [1, "PIXELS"],
      [2, "PERCENT"],
    ]),
    enumDef("FontStyle", [
      [0, "NORMAL"],
      [1, "ITALIC"],
    ]),
    enumDef("LineType", [
      [0, "PLAIN"],
      [1, "ORDERED_LIST"],
      [2, "UNORDERED_LIST"],
    ]),
    enumDef("Directionality", [
      [0, "LTR"],
      [1, "RTL"],
    ]),
    enumDef("SourceDirectionality", [
      [0, "AUTO"],
      [1, "LTR"],
      [2, "RTL"],
    ]),
    enumDef("EmojiImageSet", [
      [0, "APPLE"],
      [1, "NOTO"],
    ]),
    enumDef("DocumentColorProfile", [
      [0, "LEGACY"],
      [1, "SRGB"],
      [2, "DISPLAY_P3"],
    ]),
    enumDef("EditorType", [
      [0, "DESIGN"],
      [1, "WHITEBOARD"],
      [2, "SLIDES"],
    ]),
    enumDef("PasteAssetType", [
      [0, "UNKNOWN"],
      [1, "VARIABLE"],
    ]),
    {
      name: "GUID",
      kind: "STRUCT",
      fields: [f(1, "sessionID", "uint"), f(2, "localID", "uint")],
    },
    {
      name: "Color",
      kind: "STRUCT",
      fields: [f(1, "r", "float"), f(2, "g", "float"), f(3, "b", "float"), f(4, "a", "float")],
    },
    {
      name: "Vector",
      kind: "STRUCT",
      fields: [f(1, "x", "float"), f(2, "y", "float")],
    },
    {
      name: "Matrix",
      kind: "STRUCT",
      fields: [
        f(1, "m00", "float"),
        f(2, "m01", "float"),
        f(3, "m02", "float"),
        f(4, "m10", "float"),
        f(5, "m11", "float"),
        f(6, "m12", "float"),
      ],
    },
    {
      name: "ParentIndex",
      kind: "STRUCT",
      fields: [f(1, "guid", "GUID"), f(2, "position", "string")],
    },
    {
      name: "Number",
      kind: "STRUCT",
      fields: [f(1, "value", "float"), f(2, "units", "NumberUnits")],
    },
    {
      name: "FontName",
      kind: "STRUCT",
      fields: [f(1, "family", "string"), f(2, "style", "string"), f(3, "postscript", "string")],
    },
    {
      name: "ColorStop",
      kind: "STRUCT",
      fields: [f(1, "color", "Color"), f(2, "position", "float")],
    },
    {
      name: "Blob",
      kind: "STRUCT",
      fields: [f(1, "bytes", "byte", true)],
    },
    {
      name: "OptionalVector",
      kind: "MESSAGE",
      fields: [f(1, "value", "Vector")],
    },
    {
      name: "Image",
      kind: "MESSAGE",
      fields: [f(1, "hash", "byte", true), f(2, "name", "string"), f(3, "dataBlob", "uint")],
    },
    {
      name: "Paint",
      kind: "MESSAGE",
      fields: [
        f(1, "type", "PaintType"),
        f(2, "color", "Color"),
        f(3, "opacity", "float"),
        f(4, "visible", "bool"),
        f(5, "blendMode", "BlendMode"),
        f(6, "stops", "ColorStop", true),
        f(7, "transform", "Matrix"),
        f(8, "image", "Image"),
        f(10, "imageScaleMode", "ImageScaleMode"),
        f(11, "rotation", "float"),
        f(12, "scale", "float"),
        f(19, "originalImageWidth", "uint"),
        f(20, "originalImageHeight", "uint"),
        f(33, "altText", "string"),
      ],
    },
    {
      name: "Effect",
      kind: "MESSAGE",
      fields: [
        f(1, "type", "EffectType"),
        f(2, "color", "Color"),
        f(3, "offset", "Vector"),
        f(4, "radius", "float"),
        f(5, "visible", "bool"),
        f(6, "blendMode", "BlendMode"),
        f(7, "spread", "float"),
        f(8, "showShadowBehindNode", "bool"),
      ],
    },
    {
      name: "Path",
      kind: "MESSAGE",
      fields: [
        f(1, "windingRule", "WindingRule"),
        f(2, "commandsBlob", "uint"),
        f(3, "styleID", "uint"),
      ],
    },
    {
      name: "VectorData",
      kind: "MESSAGE",
      fields: [
        f(1, "vectorNetworkBlob", "uint"),
        f(2, "normalizedSize", "Vector"),
        f(3, "styleOverrideTable", "NodeChange", true),
      ],
    },
    {
      name: "FontMetaData",
      kind: "MESSAGE",
      fields: [
        f(1, "key", "FontName"),
        f(2, "fontLineHeight", "float"),
        f(3, "fontDigest", "byte", true),
        f(4, "fontStyle", "FontStyle"),
        f(5, "fontWeight", "int"),
      ],
    },
    {
      name: "Baseline",
      kind: "MESSAGE",
      fields: [
        f(1, "position", "Vector"),
        f(2, "width", "float"),
        f(3, "lineY", "float"),
        f(4, "lineHeight", "float"),
        f(5, "firstCharacter", "uint"),
        f(6, "endCharacter", "uint"),
        f(7, "lineAscent", "float"),
      ],
    },
    {
      name: "Glyph",
      kind: "MESSAGE",
      fields: [
        f(1, "commandsBlob", "uint"),
        f(2, "position", "Vector"),
        f(3, "styleID", "uint"),
        f(4, "fontSize", "float"),
        f(5, "firstCharacter", "uint"),
        f(6, "advance", "float"),
        f(9, "rotation", "float"),
      ],
    },
    {
      name: "TextLineData",
      kind: "MESSAGE",
      fields: [
        f(1, "lineType", "LineType"),
        f(2, "indentationLevel", "int"),
        f(3, "directionality", "Directionality"),
        f(7, "listStartOffset", "int"),
        f(8, "isFirstLineOfList", "bool"),
        f(9, "sourceDirectionality", "SourceDirectionality"),
        f(10, "styleId", "int"),
      ],
    },
    {
      name: "DerivedTextLineData",
      kind: "MESSAGE",
      fields: [f(1, "directionality", "Directionality")],
    },
    {
      name: "TextData",
      kind: "MESSAGE",
      fields: [
        f(1, "characters", "string"),
        f(2, "characterStyleIDs", "uint", true),
        f(3, "styleOverrideTable", "NodeChange", true),
        f(12, "lines", "TextLineData", true),
      ],
    },
    {
      name: "DerivedTextData",
      kind: "MESSAGE",
      fields: [
        f(1, "layoutSize", "Vector"),
        f(2, "baselines", "Baseline", true),
        f(3, "glyphs", "Glyph", true),
        f(6, "fontMetaData", "FontMetaData", true),
        f(8, "truncationStartIndex", "int"),
        f(9, "truncatedHeight", "float"),
        f(10, "logicalIndexToCharacterOffsetMap", "float", true),
        f(12, "derivedLines", "DerivedTextLineData", true),
      ],
    },
    {
      name: "NodeChange",
      kind: "MESSAGE",
      fields: [
        f(1, "guid", "GUID"),
        f(2, "phase", "NodePhase"),
        f(3, "parentIndex", "ParentIndex"),
        f(4, "type", "NodeType"),
        f(5, "name", "string"),
        f(6, "visible", "bool"),
        f(7, "locked", "bool"),
        f(8, "opacity", "float"),
        f(9, "blendMode", "BlendMode"),
        f(11, "size", "Vector"),
        f(12, "transform", "Matrix"),
        f(13, "dashPattern", "float", true),
        f(14, "autoRename", "bool"),
        f(16, "mask", "bool"),
        f(18, "maskIsOutline", "bool"),
        f(20, "cornerRadius", "float"),
        f(21, "fontSize", "float"),
        f(22, "paragraphIndent", "float"),
        f(23, "paragraphSpacing", "float"),
        f(25, "miterLimit", "float"),
        f(26, "strokeWeight", "float"),
        f(28, "horizontalConstraint", "ConstraintType"),
        f(29, "strokeAlign", "StrokeAlign"),
        f(30, "strokeCap", "StrokeCap"),
        f(31, "strokeJoin", "StrokeJoin"),
        f(32, "textAlignHorizontal", "TextAlignHorizontal"),
        f(33, "textAlignVertical", "TextAlignVertical"),
        f(34, "textCase", "TextCase"),
        f(35, "textDecoration", "TextDecoration"),
        f(37, "verticalConstraint", "ConstraintType"),
        f(38, "fillPaints", "Paint", true),
        f(39, "strokePaints", "Paint", true),
        f(40, "lineHeight", "Number"),
        f(41, "fontName", "FontName"),
        f(42, "textData", "TextData"),
        f(43, "effects", "Effect", true),
        f(46, "textAutoResize", "TextAutoResize"),
        f(48, "vectorData", "VectorData"),
        f(49, "styleID", "uint"),
        f(50, "backgroundColor", "Color"),
        f(51, "fillGeometry", "Path", true),
        f(52, "strokeGeometry", "Path", true),
        f(105, "stackMode", "StackMode"),
        f(107, "stackSpacing", "float"),
        f(109, "stackPadding", "float"),
        f(115, "frameMaskDisabled", "bool"),
        f(117, "resizeToFit", "bool"),
        f(120, "stackCounterAlign", "StackCounterAlign"),
        f(121, "stackJustify", "StackJustify"),
        f(127, "fontVariantCommonLigatures", "bool"),
        f(128, "fontVariantContextualLigatures", "bool"),
        f(129, "fontVariantDiscretionaryLigatures", "bool"),
        f(142, "internalOnly", "bool"),
        f(145, "rectangleTopLeftCornerRadius", "float"),
        f(146, "rectangleTopRightCornerRadius", "float"),
        f(147, "rectangleBottomLeftCornerRadius", "float"),
        f(148, "rectangleBottomRightCornerRadius", "float"),
        f(149, "rectangleCornerRadiiIndependent", "bool"),
        f(160, "cornerSmoothing", "float"),
        f(165, "letterSpacing", "Number"),
        f(202, "fontVersion", "string"),
        f(203, "textUserLayoutVersion", "uint"),
        f(209, "stackHorizontalPadding", "float"),
        f(210, "stackVerticalPadding", "float"),
        f(221, "stackCounterSizing", "StackSize"),
        f(229, "stackPrimarySizing", "StackSize"),
        f(230, "stackPrimaryAlignItems", "StackJustify"),
        f(231, "stackCounterAlignItems", "StackAlign"),
        f(232, "stackChildPrimaryGrow", "float"),
        f(233, "stackPaddingRight", "float"),
        f(234, "stackPaddingBottom", "float"),
        f(236, "stackChildAlignSelf", "StackCounterAlign"),
        f(261, "detachOpticalSizeFromFontSize", "bool"),
        f(269, "stackPositioning", "StackPositioning"),
        f(271, "stackReverseZIndex", "bool"),
        f(279, "textBidiVersion", "uint"),
        f(280, "textTruncation", "TextTruncation"),
        f(294, "bordersTakeSpace", "bool"),
        f(295, "borderTopWeight", "float"),
        f(296, "borderBottomWeight", "float"),
        f(297, "borderLeftWeight", "float"),
        f(298, "borderRightWeight", "float"),
        f(299, "borderStrokeWeightsIndependent", "bool"),
        f(317, "maskType", "MaskType"),
        f(323, "stackWrap", "StackWrap"),
        f(324, "stackCounterSpacing", "float"),
        f(325, "minSize", "OptionalVector"),
        f(326, "maxSize", "OptionalVector"),
        f(349, "documentColorProfile", "DocumentColorProfile"),
        f(351, "maxLines", "int"),
        f(359, "derivedTextData", "DerivedTextData"),
        f(391, "emojiImageSet", "EmojiImageSet"),
        f(396, "textExplicitLayoutVersion", "uint"),
        f(397, "pageType", "EditorType"),
        f(412, "textDecorationSkipInk", "bool"),
        f(423, "targetAspectRatio", "OptionalVector"),
      ],
    },
    {
      name: "Message",
      kind: "MESSAGE",
      fields: [
        f(1, "type", "MessageType"),
        f(2, "sessionID", "uint"),
        f(3, "ackID", "uint"),
        f(4, "nodeChanges", "NodeChange", true),
        f(6, "blobs", "Blob", true),
        f(12, "pasteID", "int"),
        f(14, "pasteFileKey", "string"),
        f(19, "pasteIsPartiallyOutsideEnclosingFrame", "bool"),
        f(21, "isCut", "bool"),
        f(27, "pasteEditorType", "EditorType"),
        f(29, "publishedAssetGuids", "GUID", true),
        f(41, "pasteAssetType", "PasteAssetType"),
      ],
    },
  ],
};
