import { extractCssUrl, parseCssGradientPaint, splitTopLevelCommaList } from "./css-parsers";
import type { FigGuid, FigNodeChangeInput } from "./fig-schema";
import type { FigmaImageLoadOptions } from "./image-assets";
import { loadAndRegisterFigmaImage, rasterizeComplexSvgForFigma } from "./image-assets";
import type { InferredContainerLayout } from "./layout-infer";
import { buildEditableSvgVectorChildren, isSimpleEditableSvg } from "./svg-vector";

function readRawCssMaskImage(style: CSSStyleDeclaration): string {
  const direct =
    style.maskImage ||
    style.getPropertyValue("mask-image") ||
    style.getPropertyValue("-webkit-mask-image") ||
    (style as unknown as { webkitMaskImage?: string }).webkitMaskImage ||
    "";
  const trimmed = direct.trim();
  return !trimmed || trimmed === "none" ? "" : trimmed;
}

export function hasActiveCssMaskImage(style: CSSStyleDeclaration): boolean {
  return readRawCssMaskImage(style).length > 0;
}

export function createFreeformLayoutForMaskedContainer(
  childCount: number,
): InferredContainerLayout {
  return {
    stackMode: "NONE",
    stackSpacing: 0,
    stackHorizontalPadding: 0,
    stackVerticalPadding: 0,
    stackPaddingRight: 0,
    stackPaddingBottom: 0,
    stackPrimarySizing: "FIXED",
    stackCounterSizing: "FIXED",
    stackPrimaryAlignItems: "MIN",
    stackCounterAlignItems: "MIN",
    childSpecs: Array.from({ length: childCount }, () => ({})),
  };
}

function decodeSvgDataUrl(url: string): string | null {
  const match = /^data:image\/svg\+xml([^,]*),(.*)$/is.exec(url.trim());
  if (!match) return null;
  const meta = (match[1] ?? "").toLowerCase();
  const payload = match[2] ?? "";
  try {
    if (meta.includes(";base64")) {
      if (typeof atob === "function") return atob(payload);
      return Buffer.from(payload, "base64").toString("utf8");
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

/**
 * Translates CSS `mask-image` / `-webkit-mask-image` (inline SVG data URL, CSS gradient, or image
 * URL) into a native Figma mask child (`mask: true`, `maskType: "ALPHA" | "LUMINANCE"`) placed as
 * the first child of the masked container so subsequent siblings are natively masked in Figma.
 */
export async function buildCssMaskNodeIfPresent(params: {
  style: CSSStyleDeclaration;
  box: { width: number; height: number };
  parentGuid: FigGuid;
  positionStr: string;
  allocateGuid: () => FigGuid;
  imageOptions: FigmaImageLoadOptions;
}): Promise<FigNodeChangeInput | null> {
  const rawMask = readRawCssMaskImage(params.style);
  if (!rawMask) return null;

  const firstLayer = splitTopLevelCommaList(rawMask)[0]?.trim();
  if (!firstLayer || firstLayer === "none") return null;

  const modeRaw = (
    params.style.getPropertyValue("mask-mode") ||
    params.style.getPropertyValue("-webkit-mask-source-type") ||
    ""
  )
    .trim()
    .toLowerCase();
  const maskType: "ALPHA" | "LUMINANCE" = modeRaw === "luminance" ? "LUMINANCE" : "ALPHA";

  const url = extractCssUrl(firstLayer);
  if (url) {
    const svgXml = decodeSvgDataUrl(url);
    if (svgXml && typeof DOMParser !== "undefined") {
      const parsedDoc = new DOMParser().parseFromString(svgXml, "image/svg+xml");
      const svgEl = parsedDoc.documentElement;
      if (svgEl && svgEl.localName.toLowerCase() === "svg") {
        if (isSimpleEditableSvg(svgEl)) {
          const vectors = buildEditableSvgVectorChildren(
            svgEl,
            { width: params.box.width, height: params.box.height },
            params.parentGuid,
            params.allocateGuid,
            params.imageOptions.blobTable,
          );
          if (vectors.length === 1) {
            return {
              ...vectors[0]!,
              parentIndex: { guid: params.parentGuid, position: params.positionStr },
              name: "Mask",
              mask: true,
              maskType,
              maskIsOutline: false,
              stackPositioning: "ABSOLUTE",
            };
          }
        }
        const raster = await rasterizeComplexSvgForFigma(svgEl, params.box, params.imageOptions);
        if (raster) {
          return {
            guid: params.allocateGuid(),
            phase: "CREATED",
            parentIndex: { guid: params.parentGuid, position: params.positionStr },
            type: "RECTANGLE",
            name: "Mask",
            visible: true,
            opacity: 1,
            size: { x: Math.max(1, params.box.width), y: Math.max(1, params.box.height) },
            transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
            fillPaints: [
              {
                type: "IMAGE",
                opacity: 1,
                visible: true,
                blendMode: "NORMAL",
                transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
                image: { hash: raster.hash, name: "mask", dataBlob: raster.dataBlob },
                imageScaleMode: "STRETCH",
                originalImageWidth: raster.width,
                originalImageHeight: raster.height,
              },
            ],
            mask: true,
            maskType,
            maskIsOutline: false,
            stackPositioning: "ABSOLUTE",
          };
        }
      }
      return null;
    }

    const reg = await loadAndRegisterFigmaImage(url, params.imageOptions, params.box);
    if (!reg) return null;
    return {
      guid: params.allocateGuid(),
      phase: "CREATED",
      parentIndex: { guid: params.parentGuid, position: params.positionStr },
      type: "RECTANGLE",
      name: "Mask",
      visible: true,
      opacity: 1,
      size: { x: Math.max(1, params.box.width), y: Math.max(1, params.box.height) },
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      fillPaints: [
        {
          type: "IMAGE",
          opacity: 1,
          visible: true,
          blendMode: "NORMAL",
          transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
          image: { hash: reg.hash, name: "mask", dataBlob: reg.dataBlob },
          imageScaleMode: "STRETCH",
          originalImageWidth: reg.width,
          originalImageHeight: reg.height,
        },
      ],
      mask: true,
      maskType,
      maskIsOutline: false,
      stackPositioning: "ABSOLUTE",
    };
  }

  const gradient = parseCssGradientPaint(firstLayer, params.box);
  if (!gradient) return null;
  return {
    guid: params.allocateGuid(),
    phase: "CREATED",
    parentIndex: { guid: params.parentGuid, position: params.positionStr },
    type: "RECTANGLE",
    name: "Mask",
    visible: true,
    opacity: 1,
    size: { x: Math.max(1, params.box.width), y: Math.max(1, params.box.height) },
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    fillPaints: [gradient],
    mask: true,
    maskType,
    maskIsOutline: false,
    stackPositioning: "ABSOLUTE",
  };
}
