import {
  buildCssMaskNodeIfPresent,
  createFreeformLayoutForMaskedContainer,
  hasActiveCssMaskImage,
} from "./css-mask";
import {
  extractPixelFilterCss,
  mapCssBlendMode,
  mapCssFrameBlendMode,
  parseCssBackgroundLayers,
  parseCssEffectsAndBorders,
} from "./css-parsers";
import type { Affine2D } from "./css-transform";
import { affineToFigMatrix, isIdentityLinear, resolveElementAffineGeometry } from "./css-transform";
import type { FigGuid, FigNodeChangeInput, FigPaintInput } from "./fig-schema";
import { fractionalOrderPosition } from "./fig-schema";
import {
  buildPseudoChildIfVisible,
  buildStyledFrameNode,
  cornerRadiusFields,
} from "./frame-helpers";
import { bakeDerivedTextDataForNodes } from "./glyph-baker";
import type { FigmaImageLoadOptions, RegisteredFigmaImage } from "./image-assets";
import {
  FigmaBlobTable,
  loadAndRegisterFigmaImage,
  rasterizeCanvasElementForFigma,
  rasterizeComplexSvgForFigma,
} from "./image-assets";
import { composeFigmaClipboardHtml, encodeFigKiwiBytes } from "./kiwi-writer";
import type { ChildGeometryInput, InferredContainerLayout } from "./layout-infer";
import { inferVerifiedAutoLayout } from "./layout-infer";
import {
  buildEditableSvgVectorChildren,
  hasSvgForeignObject,
  isSimpleEditableSvg,
} from "./svg-vector";
import type { BoxRect } from "./text-nodes";
import {
  buildFigmaTextNode,
  collectInlineTextSegments,
  elementHasVisibleBoxChrome,
  isIgnoredDomElement,
  isPureInlineTextContainer,
  measureTextContentBounds,
  normalizeWhitespace,
  resolveLineHeightPx,
} from "./text-nodes";

export interface ConvertDomToFigmaOptions {
  readonly title?: string;
  readonly viewportWidth?: number;
  readonly baseUrl?: string;
  readonly apiBaseUrl?: string;
  readonly fetcher?: typeof fetch;
}

export interface ConvertDomToFigmaResult {
  readonly html: string;
  readonly nodeCount: number;
  readonly imageCount: number;
  readonly rootWidth: number;
  readonly rootHeight: number;
}

function getBoxRect(el: Element): BoxRect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

function isVisiblyHidden(el: Element, style: CSSStyleDeclaration, rect: BoxRect): boolean {
  if (style.display === "none") return true;
  if (style.visibility === "hidden" || style.visibility === "collapse") return true;
  const op = Number.parseFloat(style.opacity || "1");
  if (Number.isFinite(op) && op <= 0.001) return true;
  if (style.display !== "contents" && (rect.width <= 0.1 || rect.height <= 0.1)) {
    // Preserve 0-height/0-width line or arrow wrappers (e.g. Figma LINE/arrow divs) that wrap a visible <svg>.
    if (rect.width + rect.height > 0.5 && el.querySelector("svg")) {
      return false;
    }
    return (
      style.overflow === "hidden" || style.overflow === "clip" || rect.width + rect.height <= 0.1
    );
  }
  return false;
}

function mapObjectFitScaleMode(objectFit: string | null | undefined): "FILL" | "FIT" | "STRETCH" {
  switch ((objectFit ?? "fill").trim().toLowerCase()) {
    case "cover":
      return "FILL";
    case "contain":
    case "scale-down":
      return "FIT";
    default:
      return "STRETCH";
  }
}

function makeImagePaint(
  img: RegisteredFigmaImage,
  altText: string,
  scaleMode: "FILL" | "FIT" | "STRETCH" | "TILE",
): FigPaintInput {
  return {
    type: "IMAGE",
    opacity: 1,
    visible: true,
    blendMode: "NORMAL",
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    image: { hash: img.hash, name: altText.slice(0, 64) || "image", dataBlob: img.dataBlob },
    imageScaleMode: scaleMode,
    originalImageWidth: img.width,
    originalImageHeight: img.height,
    ...(altText ? { altText: altText.slice(0, 120) } : {}),
  };
}

interface ChildRenderCandidate {
  readonly kind: "element" | "text-node";
  readonly node: Node;
  readonly el?: Element;
  readonly rect: BoxRect;
  readonly isAbsolute: boolean;
  readonly flexGrow: number;
  readonly zIndex: number;
  readonly domOrder: number;
}

function computeStackingOrderKey(style: CSSStyleDeclaration): number {
  if (style.position === "static" && style.zIndex === "auto") return 0;
  const parsed = Number.parseInt(style.zIndex || "0", 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function collectDirectCandidates(
  container: Element,
  win: Window,
  doc: Document,
  fallbackParentRect: BoxRect,
): ChildRenderCandidate[] {
  const candidates: ChildRenderCandidate[] = [];
  let domOrder = 0;

  const isClosedDetails =
    container.tagName.toUpperCase() === "DETAILS" && !(container as HTMLDetailsElement).open;
  let sawSummary = false;

  const pushFromNode = (parent: Node) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (isClosedDetails && parent === container) {
        if (child.nodeType !== 1) continue;
        const childTag = (child as Element).tagName.toUpperCase();
        if (childTag !== "SUMMARY" || sawSummary) continue;
        sawSummary = true;
      }
      if (child.nodeType === 3) {
        const text = normalizeWhitespace(child.textContent ?? "", "normal").trim();
        if (!text) continue;
        const measured = measureTextContentBounds(doc, child, fallbackParentRect);
        candidates.push({
          kind: "text-node",
          node: child,
          rect: measured.rect,
          isAbsolute: false,
          flexGrow: 0,
          zIndex: 0,
          domOrder: domOrder++,
        });
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (isIgnoredDomElement(el)) continue;
      const style = win.getComputedStyle(el);
      if (style.display === "none") continue;
      if (style.display === "contents") {
        pushFromNode(el);
        continue;
      }
      const rect = getBoxRect(el);
      if (isVisiblyHidden(el, style, rect)) continue;
      candidates.push({
        kind: "element",
        node: el,
        el,
        rect,
        isAbsolute: style.position === "absolute" || style.position === "fixed",
        flexGrow: Math.max(0, Number.parseFloat(style.flexGrow) || 0),
        zIndex: computeStackingOrderKey(style),
        domOrder: domOrder++,
      });
    }
  };

  pushFromNode(container);
  if (candidates.some((c) => c.zIndex !== 0)) {
    candidates.sort((a, b) => a.zIndex - b.zIndex || a.domOrder - b.domOrder);
  }
  return candidates;
}

async function resolveBackgroundPaints(
  style: CSSStyleDeclaration,
  box: { width: number; height: number },
  imageOptions: FigmaImageLoadOptions,
): Promise<FigPaintInput[]> {
  const specs = parseCssBackgroundLayers(style.backgroundColor, style.backgroundImage, box);
  const bgClip =
    style.backgroundClip ||
    (style as unknown as { webkitBackgroundClip?: string }).webkitBackgroundClip ||
    "";
  const paints: FigPaintInput[] = [];
  for (const spec of specs) {
    if (spec.kind === "paint" && spec.paint) {
      if (bgClip.includes("text") && spec.paint.type !== "SOLID") continue;
      paints.push(spec.paint);
    } else if (spec.kind === "image-url" && spec.url) {
      const reg = await loadAndRegisterFigmaImage(spec.url, imageOptions, box);
      if (reg) paints.push(makeImagePaint(reg, "", "FILL"));
    }
  }
  return paints;
}

export async function convertDocumentToFigmaClipboard(
  doc: Document,
  options: ConvertDomToFigmaOptions = {},
): Promise<ConvertDomToFigmaResult> {
  const win = doc.defaultView ?? window;
  const rootEl = doc.body ?? doc.documentElement;
  if (!rootEl) {
    throw new Error("Document has no renderable body element");
  }

  const bodyRect = getBoxRect(rootEl);
  const rootWidth = Math.max(
    1,
    Math.round(options.viewportWidth || bodyRect.width || doc.documentElement?.scrollWidth || 1440),
  );
  const rootHeight = Math.max(
    1,
    Math.round(
      Math.max(
        bodyRect.height,
        rootEl.scrollHeight || 0,
        doc.documentElement?.scrollHeight || 0,
        900,
      ),
    ),
  );

  let nextLocalId = 1;
  const allocateGuid = (): FigGuid => ({ sessionID: 1, localID: nextLocalId++ });
  const blobTable = new FigmaBlobTable();
  const imageCache = new Map<string, Promise<RegisteredFigmaImage | null>>();
  let imageCount = 0;

  const baseUrl =
    options.baseUrl ||
    (doc.baseURI && doc.baseURI !== "about:blank" ? doc.baseURI : undefined) ||
    (doc.location?.href && doc.location.href !== "about:blank" ? doc.location.href : undefined);

  const imageOptions: FigmaImageLoadOptions = {
    ...(baseUrl ? { baseUrl } : {}),
    ...(options.apiBaseUrl ? { apiBaseUrl: options.apiBaseUrl } : {}),
    ...(options.fetcher ? { fetcher: options.fetcher } : {}),
    blobTable,
    cache: imageCache,
  };

  const docGuid: FigGuid = { sessionID: 0, localID: 0 };
  const canvasGuid: FigGuid = { sessionID: 0, localID: 1 };
  const rootFrameGuid = allocateGuid();

  const rootStyle = win.getComputedStyle(rootEl);
  const rootBgPaints = await resolveBackgroundPaints(
    rootStyle,
    { width: rootWidth, height: rootHeight },
    imageOptions,
  );
  const htmlStyle = doc.documentElement ? win.getComputedStyle(doc.documentElement) : null;
  const htmlBgPaints = htmlStyle
    ? await resolveBackgroundPaints(
        htmlStyle,
        { width: rootWidth, height: rootHeight },
        imageOptions,
      )
    : [];
  const effectiveRootFills: FigPaintInput[] =
    rootBgPaints.length > 0
      ? rootBgPaints
      : htmlBgPaints.length > 0
        ? htmlBgPaints
        : [
            {
              type: "SOLID",
              color: { r: 1, g: 1, b: 1, a: 1 },
              opacity: 1,
              visible: true,
              blendMode: "NORMAL",
            },
          ];

  const nodeChanges: FigNodeChangeInput[] = [
    {
      guid: docGuid,
      phase: "CREATED",
      type: "DOCUMENT",
      name: "Document",
      visible: true,
      opacity: 1,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      strokeWeight: 1,
      strokeAlign: "CENTER",
      strokeJoin: "MITER",
      documentColorProfile: "SRGB",
    },
    {
      guid: canvasGuid,
      phase: "CREATED",
      parentIndex: { guid: docGuid, position: fractionalOrderPosition(0) },
      type: "CANVAS",
      name: "Page 1",
      visible: true,
      opacity: 1,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      strokeWeight: 1,
      strokeAlign: "CENTER",
      strokeJoin: "MITER",
      pageType: "DESIGN",
    },
    {
      guid: rootFrameGuid,
      phase: "CREATED",
      parentIndex: { guid: canvasGuid, position: fractionalOrderPosition(0) },
      type: "FRAME",
      name: options.title?.trim() || doc.title?.trim() || "Webpage",
      visible: true,
      opacity: 1,
      blendMode: "PASS_THROUGH",
      size: { x: rootWidth, y: rootHeight },
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      fillPaints: effectiveRootFills,
      strokePaints: [],
      strokeWeight: 0,
      strokeAlign: "INSIDE",
      strokeJoin: "MITER",
      frameMaskDisabled: false,
      resizeToFit: false,
      stackMode: "NONE",
    },
  ];

  const rootRect: BoxRect = { x: bodyRect.x, y: bodyRect.y, width: rootWidth, height: rootHeight };
  const rootWorldMatrix: Affine2D = [1, 0, 0, 1, rootRect.x, rootRect.y];

  async function walkElement(
    el: Element,
    parentGuid: FigGuid,
    parentRect: BoxRect,
    orderIndex: number,
    layoutChildSpec?: { positioning?: "AUTO" | "ABSOLUTE"; grow?: number },
    depth = 0,
    parentWorldMatrix: Affine2D = [1, 0, 0, 1, parentRect.x, parentRect.y],
  ): Promise<void> {
    if (depth > 48 || isIgnoredDomElement(el)) return;
    const style = win.getComputedStyle(el);
    const rect = getBoxRect(el);
    if (isVisiblyHidden(el, style, rect)) return;

    const affine = resolveElementAffineGeometry(el, style, rect, parentWorldMatrix);
    if (!affine) return;
    const localRect: BoxRect = {
      x: rect.x,
      y: rect.y,
      width: affine.localWidth,
      height: affine.localHeight,
    };
    const relX = affine.relMatrix[4];
    const relY = affine.relMatrix[5];
    const figTransform = affineToFigMatrix(affine.relMatrix);
    const hasRotationOrScale =
      affine.hasNonIdentityTransform || !isIdentityLinear(affine.worldMatrix);

    const tag = el.tagName.toUpperCase();
    const posStr = fractionalOrderPosition(orderIndex);
    const opacity = Math.max(0, Math.min(1, Number.parseFloat(style.opacity || "1") || 1));
    const be = parseCssEffectsAndBorders(style, localRect);
    const hasNestedOverflowVisibleSvg =
      localRect.width <= 32 &&
      localRect.height <= 32 &&
      Boolean(
        el.querySelector("svg") &&
          Array.from(el.querySelectorAll("svg")).some(
            (s) => win.getComputedStyle(s).overflow === "visible",
          ),
      );
    const clipsContent =
      !((localRect.width <= 1 || localRect.height <= 1) && Boolean(el.querySelector("svg"))) &&
      !hasNestedOverflowVisibleSvg &&
      (style.overflow === "hidden" ||
        style.overflow === "clip" ||
        style.overflowX === "hidden" ||
        style.overflowY === "hidden" ||
        style.overflow === "scroll" ||
        style.overflow === "auto");

    if (tag === "IMG") {
      const imgEl = el as HTMLImageElement;
      const src = imgEl.currentSrc || imgEl.getAttribute("src") || "";
      const imgFilter = extractPixelFilterCss(style.filter);
      const reg = src
        ? await loadAndRegisterFigmaImage(
            src,
            imageOptions,
            {
              width: Math.max(1, Math.round(localRect.width)),
              height: Math.max(1, Math.round(localRect.height)),
            },
            imgFilter,
          )
        : null;
      if (reg) imageCount += 1;
      const fills: FigPaintInput[] = reg
        ? [makeImagePaint(reg, imgEl.alt || "Image", mapObjectFitScaleMode(style.objectFit))]
        : await resolveBackgroundPaints(style, localRect, imageOptions);
      if (!reg && fills.length === 0) {
        fills.push({
          type: "SOLID",
          color: { r: 0.92, g: 0.93, b: 0.95, a: 1 },
          opacity: 1,
          visible: true,
          blendMode: "NORMAL",
        });
      }
      nodeChanges.push({
        guid: allocateGuid(),
        phase: "CREATED",
        parentIndex: { guid: parentGuid, position: posStr },
        type: "RECTANGLE",
        name: imgEl.alt?.trim().slice(0, 48) || "Image",
        visible: true,
        opacity,
        blendMode: mapCssBlendMode(style.mixBlendMode),
        size: { x: Math.max(1, localRect.width), y: Math.max(1, localRect.height) },
        transform: figTransform,
        fillPaints: fills,
        strokePaints: be.strokePaints,
        strokeWeight: be.strokeWeight,
        strokeAlign: be.strokeAlign,
        effects: be.effects,
        ...cornerRadiusFields(be),
        ...(layoutChildSpec?.positioning ? { stackPositioning: layoutChildSpec.positioning } : {}),
      });
      return;
    }

    if (tag === "CANVAS") {
      const [reg, canvasBgPaints] = await Promise.all([
        rasterizeCanvasElementForFigma(el as HTMLCanvasElement, blobTable),
        resolveBackgroundPaints(style, localRect, imageOptions),
      ]);
      if (reg) imageCount += 1;
      const fills: FigPaintInput[] = reg
        ? [...canvasBgPaints, makeImagePaint(reg, "Canvas", "FILL")]
        : canvasBgPaints;
      if (fills.length === 0 && be.strokePaints.length === 0 && be.effects.length === 0) {
        return;
      }
      nodeChanges.push({
        guid: allocateGuid(),
        phase: "CREATED",
        parentIndex: { guid: parentGuid, position: posStr },
        type: "RECTANGLE",
        name: "Canvas",
        visible: true,
        opacity,
        blendMode: mapCssBlendMode(style.mixBlendMode),
        size: { x: Math.max(1, localRect.width), y: Math.max(1, localRect.height) },
        transform: figTransform,
        fillPaints: fills,
        strokePaints: be.strokePaints,
        strokeWeight: be.strokeWeight,
        strokeAlign: be.strokeAlign,
        effects: be.effects,
        ...cornerRadiusFields(be),
        ...(layoutChildSpec?.positioning ? { stackPositioning: layoutChildSpec.positioning } : {}),
      });
      return;
    }

    if (el.namespaceURI === "http://www.w3.org/2000/svg" && el.localName.toLowerCase() === "svg") {
      if (hasSvgForeignObject(el)) {
        const fo = el.querySelector("foreignObject");
        if (fo) {
          await walkElement(
            fo,
            parentGuid,
            parentRect,
            orderIndex,
            layoutChildSpec,
            depth + 1,
            parentWorldMatrix,
          );
          return;
        }
      }
      if (isSimpleEditableSvg(el)) {
        const svgGuid = allocateGuid();
        const children = buildEditableSvgVectorChildren(
          el,
          localRect,
          svgGuid,
          allocateGuid,
          blobTable,
          affine.worldMatrix,
        );
        if (children.length > 0) {
          nodeChanges.push({
            guid: svgGuid,
            phase: "CREATED",
            parentIndex: { guid: parentGuid, position: posStr },
            type: "FRAME",
            name: el.getAttribute("aria-label") || "Icon",
            visible: true,
            opacity,
            blendMode: mapCssFrameBlendMode(style.mixBlendMode, style.isolation),
            size: { x: Math.max(1, localRect.width), y: Math.max(1, localRect.height) },
            transform: figTransform,
            fillPaints: [],
            strokePaints: [],
            strokeWeight: 0,
            strokeAlign: "INSIDE",
            frameMaskDisabled: style.overflow === "visible" || !clipsContent,
            resizeToFit: false,
            stackMode: "NONE",
            ...(layoutChildSpec?.positioning
              ? { stackPositioning: layoutChildSpec.positioning }
              : {}),
          });
          nodeChanges.push(...children);
          return;
        }
      }
      const raster = await rasterizeComplexSvgForFigma(el, localRect, imageOptions);
      if (raster) imageCount += 1;
      nodeChanges.push({
        guid: allocateGuid(),
        phase: "CREATED",
        parentIndex: { guid: parentGuid, position: posStr },
        type: "RECTANGLE",
        name: el.getAttribute("aria-label") || "Illustration",
        visible: true,
        opacity,
        blendMode: mapCssBlendMode(style.mixBlendMode),
        size: { x: Math.max(1, localRect.width), y: Math.max(1, localRect.height) },
        transform: figTransform,
        fillPaints: raster ? [makeImagePaint(raster, "SVG", "FIT")] : [],
        strokePaints: [],
        strokeWeight: 0,
        strokeAlign: "INSIDE",
        ...(layoutChildSpec?.positioning ? { stackPositioning: layoutChildSpec.positioning } : {}),
      });
      return;
    }

    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      const formGuid = allocateGuid();
      const bgPaints = await resolveBackgroundPaints(style, rect, imageOptions);
      const rawText =
        tag === "SELECT"
          ? ((el as HTMLSelectElement).selectedOptions?.[0]?.textContent ?? "")
          : (el as HTMLInputElement).value || (el as HTMLInputElement).placeholder || "";

      nodeChanges.push(
        buildStyledFrameNode({
          guid: formGuid,
          parentGuid,
          position: posStr,
          name: tag.toLowerCase(),
          opacity,
          style,
          rect,
          relX,
          relY,
          fills: bgPaints,
          be,
          clipsContent: true,
          inferred: {
            stackMode: "HORIZONTAL",
            stackSpacing: 0,
            stackHorizontalPadding: Math.max(0, Number.parseFloat(style.paddingLeft) || 12),
            stackVerticalPadding: Math.max(0, Number.parseFloat(style.paddingTop) || 8),
            stackPaddingRight: Math.max(0, Number.parseFloat(style.paddingRight) || 12),
            stackPaddingBottom: Math.max(0, Number.parseFloat(style.paddingBottom) || 8),
            stackPrimarySizing: "FIXED",
            stackCounterSizing: "FIXED",
            stackPrimaryAlignItems: "MIN",
            stackCounterAlignItems: "CENTER",
            childSpecs: [],
          },
          layoutChildSpec,
        }),
      );

      const trimmedVal = rawText.trim();
      if (trimmedVal) {
        const padL = Number.parseFloat(style.paddingLeft) || 12;
        const padR = Number.parseFloat(style.paddingRight) || 12;
        const fs = Math.max(1, Number.parseFloat(style.fontSize) || 14);
        nodeChanges.push(
          buildFigmaTextNode({
            guid: allocateGuid(),
            parentGuid: formGuid,
            position: fractionalOrderPosition(0),
            relX: padL,
            relY: Math.max(0, (rect.height - fs * 1.2) / 2),
            boxWidth: Math.max(10, rect.width - padL - padR),
            boxHeight: Math.max(fs * 1.2, rect.height - 8),
            isSingleLine: tag !== "TEXTAREA",
            hostStyle: style,
            segments: [{ text: trimmedVal, style }],
            positioning: "AUTO",
          }),
        );
      }
      return;
    }

    const hasChrome = elementHasVisibleBoxChrome(style);
    if (!hasChrome && isPureInlineTextContainer(el, win)) {
      const segments = collectInlineTextSegments(el, win, style);
      if (segments.length > 0) {
        const measured = measureTextContentBounds(doc, el, localRect);
        const textNode = buildFigmaTextNode({
          guid: allocateGuid(),
          parentGuid,
          position: posStr,
          relX: hasRotationOrScale ? relX : measured.rect.x - parentWorldMatrix[4],
          relY: hasRotationOrScale ? relY : measured.rect.y - parentWorldMatrix[5],
          boxWidth: hasRotationOrScale ? localRect.width : measured.rect.width,
          boxHeight: hasRotationOrScale ? localRect.height : measured.rect.height,
          isSingleLine: measured.isSingleVisualLine,
          hostStyle: style,
          segments,
          opacity,
          positioning: layoutChildSpec?.positioning,
          childGrow: layoutChildSpec?.grow,
        });
        nodeChanges.push(hasRotationOrScale ? { ...textNode, transform: figTransform } : textNode);
        return;
      }
    }

    const bgPaints = await resolveBackgroundPaints(style, rect, imageOptions);
    if (bgPaints.some((p) => p.type === "IMAGE")) {
      imageCount += bgPaints.filter((p) => p.type === "IMAGE").length;
    }

    if (hasChrome && isPureInlineTextContainer(el, win)) {
      const segments = collectInlineTextSegments(el, win, style);
      const frameGuid = allocateGuid();
      const measuredText =
        segments.length > 0 ? measureTextContentBounds(doc, el, localRect) : null;
      const singleTextGeo: ChildGeometryInput[] = measuredText
        ? [{ rect: measuredText.rect, isAbsolute: false, flexGrow: 0 }]
        : [];
      const inferred = hasRotationOrScale
        ? createFreeformLayoutForMaskedContainer(singleTextGeo.length)
        : inferVerifiedAutoLayout(style, localRect, singleTextGeo);

      nodeChanges.push(
        buildStyledFrameNode({
          guid: frameGuid,
          parentGuid,
          position: posStr,
          name:
            el.getAttribute("aria-label") ||
            segments
              .map((s) => s.text)
              .join("")
              .slice(0, 32) ||
            tag.toLowerCase(),
          opacity,
          style,
          rect: localRect,
          relX,
          relY,
          transform: figTransform,
          fills: bgPaints,
          be,
          clipsContent,
          inferred,
          layoutChildSpec,
        }),
      );

      if (segments.length > 0 && measuredText) {
        const padL = Number.parseFloat(style.paddingLeft) || 0;
        const padT = Number.parseFloat(style.paddingTop) || 0;
        nodeChanges.push(
          buildFigmaTextNode({
            guid: allocateGuid(),
            parentGuid: frameGuid,
            position: fractionalOrderPosition(0),
            relX: hasRotationOrScale ? padL : measuredText.rect.x - rect.x,
            relY: hasRotationOrScale ? padT : measuredText.rect.y - rect.y,
            boxWidth: hasRotationOrScale
              ? Math.max(1, localRect.width - padL - (Number.parseFloat(style.paddingRight) || 0))
              : measuredText.rect.width,
            boxHeight: hasRotationOrScale
              ? Math.max(1, localRect.height - padT - (Number.parseFloat(style.paddingBottom) || 0))
              : measuredText.rect.height,
            isSingleLine: measuredText.isSingleVisualLine,
            hostStyle: style,
            segments,
            positioning: inferred.childSpecs[0]?.positioning,
          }),
        );
      }
      return;
    }

    const candidates = collectDirectCandidates(el, win, doc, rect);
    const hasCssMask = hasActiveCssMaskImage(style);
    const hasVisualBox =
      hasChrome ||
      be.effects.length > 0 ||
      be.strokePaints.length > 0 ||
      clipsContent ||
      hasCssMask;

    if (!hasVisualBox && candidates.length === 0) {
      return;
    }

    const frameGuid = allocateGuid();
    const layoutInputs: ChildGeometryInput[] = candidates.map((c) => ({
      rect: c.rect,
      isAbsolute: c.isAbsolute,
      flexGrow: c.flexGrow,
    }));
    const inferred: InferredContainerLayout =
      hasCssMask || hasRotationOrScale
        ? createFreeformLayoutForMaskedContainer(layoutInputs.length)
        : inferVerifiedAutoLayout(style, localRect, layoutInputs);
    const frameName =
      el.getAttribute("aria-label")?.trim() || (el.id ? `#${el.id}` : tag.toLowerCase());

    nodeChanges.push(
      buildStyledFrameNode({
        guid: frameGuid,
        parentGuid,
        position: posStr,
        name: frameName,
        opacity,
        style,
        rect: localRect,
        relX,
        relY,
        transform: figTransform,
        fills: bgPaints,
        be,
        clipsContent,
        inferred,
        layoutChildSpec,
      }),
    );

    let childEmitIndex = 0;
    if (hasCssMask) {
      const maskNode = await buildCssMaskNodeIfPresent({
        style,
        box: localRect,
        parentGuid: frameGuid,
        positionStr: fractionalOrderPosition(childEmitIndex),
        allocateGuid,
        imageOptions,
      });
      if (maskNode) {
        nodeChanges.push(maskNode);
        childEmitIndex += 1;
      }
    }
    const beforePseudo = buildPseudoChildIfVisible(
      el,
      "::before",
      win,
      rect,
      frameGuid,
      fractionalOrderPosition(childEmitIndex),
      allocateGuid,
    );
    if (beforePseudo) {
      nodeChanges.push(beforePseudo);
      childEmitIndex += 1;
    }

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i]!;
      const cSpec = inferred.childSpecs[i];
      if (candidate.kind === "text-node") {
        const text = normalizeWhitespace(candidate.node.textContent ?? "", style.whiteSpace).trim();
        if (!text) continue;
        nodeChanges.push(
          buildFigmaTextNode({
            guid: allocateGuid(),
            parentGuid: frameGuid,
            position: fractionalOrderPosition(childEmitIndex++),
            relX: candidate.rect.x - rect.x,
            relY: candidate.rect.y - rect.y,
            boxWidth: candidate.rect.width,
            boxHeight: candidate.rect.height,
            isSingleLine:
              candidate.rect.height <=
              resolveLineHeightPx(style, Number.parseFloat(style.fontSize) || 14) * 1.4,
            hostStyle: style,
            segments: [{ text, style }],
            opacity: 1,
            positioning: cSpec?.positioning,
            childGrow: cSpec?.stackChildPrimaryGrow,
          }),
        );
        continue;
      }
      if (candidate.el) {
        await walkElement(
          candidate.el,
          frameGuid,
          localRect,
          childEmitIndex++,
          {
            positioning: cSpec?.positioning,
            grow: cSpec?.stackChildPrimaryGrow,
          },
          depth + 1,
          affine.worldMatrix,
        );
      }
    }

    const afterPseudo = buildPseudoChildIfVisible(
      el,
      "::after",
      win,
      rect,
      frameGuid,
      fractionalOrderPosition(childEmitIndex),
      allocateGuid,
    );
    if (afterPseudo) {
      nodeChanges.push(afterPseudo);
    }
  }

  const rootCandidates = collectDirectCandidates(rootEl, win, doc, rootRect);
  for (let i = 0; i < rootCandidates.length; i += 1) {
    const candidate = rootCandidates[i]!;
    if (candidate.kind === "text-node") {
      const text = normalizeWhitespace(
        candidate.node.textContent ?? "",
        rootStyle.whiteSpace,
      ).trim();
      if (!text) continue;
      nodeChanges.push(
        buildFigmaTextNode({
          guid: allocateGuid(),
          parentGuid: rootFrameGuid,
          position: fractionalOrderPosition(i),
          relX: candidate.rect.x - rootRect.x,
          relY: candidate.rect.y - rootRect.y,
          boxWidth: candidate.rect.width,
          boxHeight: candidate.rect.height,
          isSingleLine: true,
          hostStyle: rootStyle,
          segments: [{ text, style: rootStyle }],
          positioning: "ABSOLUTE",
        }),
      );
      continue;
    }
    if (candidate.el) {
      await walkElement(
        candidate.el,
        rootFrameGuid,
        rootRect,
        i,
        { positioning: "ABSOLUTE" },
        1,
        rootWorldMatrix,
      );
    }
  }

  await bakeDerivedTextDataForNodes(nodeChanges, blobTable, {
    apiBaseUrl: options.apiBaseUrl,
    fetcher: options.fetcher,
  });

  const figBytes = encodeFigKiwiBytes({
    type: "NODE_CHANGES",
    sessionID: 0,
    ackID: 0,
    nodeChanges,
    blobs: blobTable.getBlobs(),
    pasteID: Math.floor(Math.random() * 1_000_000_000),
    pasteFileKey: "DESIGNPOD_WEB_EXPORT",
    pasteIsPartiallyOutsideEnclosingFrame: false,
    isCut: false,
    pasteEditorType: "DESIGN",
    publishedAssetGuids: [],
    pasteAssetType: "UNKNOWN",
  });

  const html = composeFigmaClipboardHtml(figBytes);
  return {
    html,
    nodeCount: Math.max(0, nodeChanges.length - 2),
    imageCount,
    rootWidth,
    rootHeight,
  };
}
