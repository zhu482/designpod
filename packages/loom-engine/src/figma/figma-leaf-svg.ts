/**
 * Leaf-level SVG shape & mask builders for the editable hybrid Figma renderer.
 *
 * Containers, cards, buttons, photos, and text stay native editable HTML elements so ODB's
 * detail-mode visual editor can select, edit text, swap images, restyle, and delete them.
 * Pure vector primitives (VECTOR, STAR, REGULAR_POLYGON, LINE, BOOLEAN_OPERATION) and SVG
 * masks (including stroke-only, alpha, and luminance masks) use these exact 2D SVG helpers.
 */

import {
  buildRegularPolygonPath,
  buildRoundedRectPath,
  buildStarPath,
  round2,
  round6,
} from "./fig-geometry.js";
import type { FigDecodedNode, FigExtractedPaint, FigPaintColor } from "./fig-types.js";

export type Matrix6 = readonly [number, number, number, number, number, number];

export const CSS_BLEND_MODE_MAP: Readonly<Record<string, string>> = {
  DARKEN: "darken",
  MULTIPLY: "multiply",
  COLOR_BURN: "color-burn",
  LIGHTEN: "lighten",
  SCREEN: "screen",
  COLOR_DODGE: "color-dodge",
  OVERLAY: "overlay",
  SOFT_LIGHT: "soft-light",
  HARD_LIGHT: "hard-light",
  DIFFERENCE: "difference",
  EXCLUSION: "exclusion",
  HUE: "hue",
  SATURATION: "saturation",
  COLOR: "color",
  LUMINOSITY: "luminosity",
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function cssColor(c: FigPaintColor, opacityOverride?: number): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r * 255)));
  const g = Math.max(0, Math.min(255, Math.round(c.g * 255)));
  const b = Math.max(0, Math.min(255, Math.round(c.b * 255)));
  const alpha = Math.max(
    0,
    Math.min(1, opacityOverride !== undefined ? c.a * opacityOverride : c.a),
  );
  if (alpha >= 0.995) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`;
}

export function splitRgbAndAlpha(
  c: FigPaintColor,
  opacityOverride?: number,
): { rgb: string; alpha: number } {
  const r = Math.max(0, Math.min(255, Math.round(c.r * 255)));
  const g = Math.max(0, Math.min(255, Math.round(c.g * 255)));
  const b = Math.max(0, Math.min(255, Math.round(c.b * 255)));
  const alpha = Math.max(
    0,
    Math.min(1, opacityOverride !== undefined ? c.a * opacityOverride : c.a),
  );
  return { rgb: `rgb(${r}, ${g}, ${b})`, alpha: Math.round(alpha * 1000) / 1000 };
}

export function invertMatrix6(m: Matrix6): Matrix6 | null {
  const [m00, m01, m02, m10, m11, m12] = m;
  const det = m00 * m11 - m01 * m10;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  return [
    m11 / det,
    -m01 / det,
    (m01 * m12 - m11 * m02) / det,
    -m10 / det,
    m00 / det,
    (m10 * m02 - m00 * m12) / det,
  ];
}

export function multiplyMatrix6(a: Matrix6, b: Matrix6): Matrix6 {
  return [
    a[0] * b[0] + a[1] * b[3],
    a[0] * b[1] + a[1] * b[4],
    a[0] * b[2] + a[1] * b[5] + a[2],
    a[3] * b[0] + a[4] * b[3],
    a[3] * b[1] + a[4] * b[4],
    a[3] * b[2] + a[4] * b[5] + a[5],
  ];
}

export function applyPoint(m: Matrix6, x: number, y: number): { x: number; y: number } {
  return {
    x: m[0] * x + m[1] * y + m[2],
    y: m[3] * x + m[4] * y + m[5],
  };
}

export function isLinearIdentity(m: Matrix6): boolean {
  return (
    Math.abs(m[0] - 1) < 1e-5 &&
    Math.abs(m[1]) < 1e-5 &&
    Math.abs(m[3]) < 1e-5 &&
    Math.abs(m[4] - 1) < 1e-5
  );
}

export function formatSvgTransform(m: Matrix6): string | null {
  const [m00, m01, m02, m10, m11, m12] = m;
  if (isLinearIdentity(m)) {
    if (Math.abs(m02) < 1e-3 && Math.abs(m12) < 1e-3) return null;
    return `translate(${round2(m02)} ${round2(m12)})`;
  }
  return `matrix(${round6(m00)} ${round6(m10)} ${round6(m01)} ${round6(m11)} ${round2(m02)} ${round2(m12)})`;
}

export function formatCssMatrix(m: Matrix6): string {
  const [m00, m01, m02, m10, m11, m12] = m;
  return `matrix(${round6(m00)}, ${round6(m10)}, ${round6(m01)}, ${round6(m11)}, ${round2(m02)}, ${round2(m12)})`;
}

export function resolveNodeLocalMatrix(node: FigDecodedNode, parent?: FigDecodedNode): Matrix6 {
  if (node.localTransform) return node.localTransform;
  const tx =
    node.localPos?.x ?? (node.box && parent?.box ? node.box.x - parent.box.x : (node.box?.x ?? 0));
  const ty =
    node.localPos?.y ?? (node.box && parent?.box ? node.box.y - parent.box.y : (node.box?.y ?? 0));
  if (node.rotationDeg) {
    const rad = (node.rotationDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [c, -s, tx, s, c, ty];
  }
  return [1, 0, tx, 0, 1, ty];
}

export function resolveNodeAbsMatrix(node: FigDecodedNode): Matrix6 {
  if (node.absTransform) return node.absTransform;
  const tx = node.box?.x ?? 0;
  const ty = node.box?.y ?? 0;
  if (node.rotationDeg) {
    const rad = (node.rotationDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [c, -s, tx, s, c, ty];
  }
  return [1, 0, tx, 0, 1, ty];
}

export function transformedBoxBounds(
  m: Matrix6,
  w: number,
  h: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const pts = [applyPoint(m, 0, 0), applyPoint(m, w, 0), applyPoint(m, 0, h), applyPoint(m, w, h)];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function svgStrokeCap(cap?: string): "round" | "square" | "butt" {
  const upper = cap?.toUpperCase();
  if (upper === "ROUND") return "round";
  if (upper === "SQUARE") return "square";
  return "butt";
}

function svgStrokeJoin(join?: string): "round" | "bevel" | "miter" {
  const upper = join?.toUpperCase();
  if (upper === "ROUND") return "round";
  if (upper === "BEVEL") return "bevel";
  return "miter";
}

interface ShapeSubPath {
  d: string;
  windingRule?: "nonzero" | "evenodd" | undefined;
}

export interface NodeShapeGeometry {
  kind: "paths" | "ellipse" | "line" | "rect";
  width: number;
  height: number;
  fillPaths?: ShapeSubPath[] | undefined;
  strokePaths?: ShapeSubPath[] | undefined;
  outlinePath: string;
  strokeCap?: string | undefined;
  strokeJoin?: string | undefined;
}

function isAxisAlignedRectVectorPath(d: string, w: number, h: number): boolean {
  const nums = d.match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 8 || nums.length % 2 !== 0) return false;
  const eps = Math.max(0.5, Math.min(w, h) * 0.005);
  let hasTL = false;
  let hasTR = false;
  let hasBR = false;
  let hasBL = false;
  for (let i = 0; i < nums.length; i += 2) {
    const x = Number(nums[i]);
    const y = Number(nums[i + 1]);
    const onLeft = Math.abs(x) <= eps;
    const onRight = Math.abs(x - w) <= eps;
    const onTop = Math.abs(y) <= eps;
    const onBottom = Math.abs(y - h) <= eps;
    if (!onLeft && !onRight && !onTop && !onBottom) return false;
    if (onLeft && onTop) hasTL = true;
    if (onRight && onTop) hasTR = true;
    if (onRight && onBottom) hasBR = true;
    if (onLeft && onBottom) hasBL = true;
  }
  return hasTL && hasTR && hasBR && hasBL;
}

export function resolveNodeShape(node: FigDecodedNode): NodeShapeGeometry {
  const width = Math.max(0, round2(node.box?.w ?? 0));
  const height = Math.max(0, round2(node.box?.h ?? 0));
  const vp = node.vectorPaths;

  if (vp?.d) {
    const fillPaths: ShapeSubPath[] | undefined = vp.fillPaths?.length
      ? vp.fillPaths.map((fp) => ({
          d: fp.d,
          windingRule: fp.windingRule === "EVENODD" ? "evenodd" : "nonzero",
        }))
      : undefined;
    const strokePaths: ShapeSubPath[] | undefined = vp.strokePaths?.length
      ? vp.strokePaths.map((sp) => ({
          d: sp.d,
          windingRule: sp.windingRule === "EVENODD" ? "evenodd" : "nonzero",
        }))
      : undefined;
    if (
      !fillPaths?.length &&
      !strokePaths?.length &&
      node.cornerRadius &&
      node.cornerRadius > 0 &&
      width > 0 &&
      height > 0 &&
      isAxisAlignedRectVectorPath(vp.d, width, height)
    ) {
      return {
        kind: "rect",
        width,
        height,
        outlinePath: buildRoundedRectPath(width, height, node.cornerRadii ?? node.cornerRadius),
        strokeCap: vp.strokeCap,
        strokeJoin: vp.strokeJoin,
      };
    }
    return {
      kind: "paths",
      width,
      height,
      fillPaths,
      strokePaths,
      outlinePath: fillPaths?.length ? fillPaths.map((p) => p.d).join(" ") : vp.d,
      strokeCap: vp.strokeCap,
      strokeJoin: vp.strokeJoin,
    };
  }

  if (node.type === "LINE") {
    return { kind: "line", width, height, outlinePath: `M0 0 L${width} 0` };
  }

  if (node.type === "ELLIPSE") {
    const rx = round2(width / 2);
    const ry = round2(height / 2);
    const ellipseD =
      rx > 0 && ry > 0
        ? `M${rx} 0 A${rx} ${ry} 0 1 1 ${rx} ${height} A${rx} ${ry} 0 1 1 ${rx} 0 Z`
        : "";
    return { kind: "ellipse", width, height, outlinePath: ellipseD };
  }

  if (node.type === "STAR") {
    return {
      kind: "paths",
      width,
      height,
      outlinePath: buildStarPath(
        width,
        height,
        node.pointCount ?? 5,
        node.starInnerScale ?? 0.381966,
        node.cornerRadius ?? 0,
      ),
    };
  }

  if (node.type === "REGULAR_POLYGON") {
    return {
      kind: "paths",
      width,
      height,
      outlinePath: buildRegularPolygonPath(
        width,
        height,
        node.pointCount ?? 3,
        node.cornerRadius ?? 0,
      ),
    };
  }

  return {
    kind: "rect",
    width,
    height,
    outlinePath: buildRoundedRectPath(width, height, node.cornerRadii ?? node.cornerRadius),
  };
}

function renderGeometryFillElements(
  geom: NodeShapeGeometry,
  fillAttr: string,
  extraAttrs = "",
): string {
  if (geom.kind === "line") return "";
  if (geom.kind === "ellipse" && geom.width > 0 && geom.height > 0) {
    return `<ellipse cx="${round2(geom.width / 2)}" cy="${round2(geom.height / 2)}" rx="${round2(geom.width / 2)}" ry="${round2(geom.height / 2)}" fill="${fillAttr}"${extraAttrs} />`;
  }
  if (geom.fillPaths?.length) {
    return geom.fillPaths
      .map(
        (fp) =>
          `<path d="${escapeAttr(fp.d)}" fill="${fillAttr}" fill-rule="${fp.windingRule ?? "nonzero"}"${extraAttrs} />`,
      )
      .join("");
  }
  if (!geom.outlinePath) return "";
  return `<path d="${escapeAttr(geom.outlinePath)}" fill="${fillAttr}"${extraAttrs} />`;
}

function renderGeometryStrokeElements(
  geom: NodeShapeGeometry,
  strokeAttr: string,
  strokeWidth: number,
  extraAttrs = "",
): string {
  if (strokeWidth <= 0) return "";
  if (geom.kind === "line") {
    return `<line x1="0" y1="0" x2="${geom.width}" y2="0" fill="none" stroke="${strokeAttr}" stroke-width="${strokeWidth}"${extraAttrs} />`;
  }
  if (geom.kind === "ellipse" && geom.width > 0 && geom.height > 0) {
    return `<ellipse cx="${round2(geom.width / 2)}" cy="${round2(geom.height / 2)}" rx="${round2(geom.width / 2)}" ry="${round2(geom.height / 2)}" fill="none" stroke="${strokeAttr}" stroke-width="${strokeWidth}"${extraAttrs} />`;
  }
  if (geom.fillPaths?.length) {
    return geom.fillPaths
      .map(
        (fp) =>
          `<path d="${escapeAttr(fp.d)}" fill="none" stroke="${strokeAttr}" stroke-width="${strokeWidth}"${extraAttrs} />`,
      )
      .join("");
  }
  if (!geom.outlinePath) return "";
  return `<path d="${escapeAttr(geom.outlinePath)}" fill="none" stroke="${strokeAttr}" stroke-width="${strokeWidth}"${extraAttrs} />`;
}

function registerLocalGradient(
  defs: string[],
  idPrefix: string,
  paint: FigExtractedPaint,
  width: number,
  height: number,
): string | null {
  if (!paint.gradientStops?.length) return null;
  const stopsXml = paint.gradientStops
    .map((s) => {
      const { rgb, alpha } = splitRgbAndAlpha(s.color, paint.opacity);
      return `<stop offset="${round2(s.position * 100)}%" stop-color="${rgb}" stop-opacity="${alpha}" />`;
    })
    .join("");
  const gradId = `${idPrefix}-g${defs.length + 1}`;
  if (paint.type === "GRADIENT_RADIAL" || paint.type === "GRADIENT_DIAMOND") {
    const inv = paint.gradientTransform ? invertMatrix6(paint.gradientTransform) : null;
    const gMat = inv
      ? multiplyMatrix6([width, 0, 0, 0, height, 0], inv)
      : ([width, 0, 0, 0, height, 0] as Matrix6);
    const tf = formatSvgTransform(gMat);
    defs.push(
      `<radialGradient id="${gradId}" cx="0.5" cy="0.5" r="0.5" gradientUnits="userSpaceOnUse"${tf ? ` gradientTransform="${tf}"` : ""}>${stopsXml}</radialGradient>`,
    );
    return `url(#${gradId})`;
  }
  const inv = paint.gradientTransform ? invertMatrix6(paint.gradientTransform) : null;
  let x1 = 0;
  let y1 = 0;
  let x2 = 0;
  let y2 = height;
  if (inv) {
    const p0 = applyPoint(inv, 0, 0.5);
    const p1 = applyPoint(inv, 1, 0.5);
    x1 = round2(p0.x * width);
    y1 = round2(p0.y * height);
    x2 = round2(p1.x * width);
    y2 = round2(p1.y * height);
  }
  defs.push(
    `<linearGradient id="${gradId}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stopsXml}</linearGradient>`,
  );
  return `url(#${gradId})`;
}

function renderLocalShapeFills(
  defs: string[],
  idPrefix: string,
  fills: readonly FigExtractedPaint[] | undefined,
  geom: NodeShapeGeometry,
  assetFileByHash: ReadonlyMap<string, string>,
): string {
  if (!fills?.length) return "";
  const parts: string[] = [];
  let hasBlend = false;
  for (const paint of fills) {
    const mappedBlend = paint.blendMode ? CSS_BLEND_MODE_MAP[paint.blendMode] : undefined;
    if (mappedBlend) hasBlend = true;
    const styleAttr = mappedBlend ? ` style="mix-blend-mode:${mappedBlend}"` : "";
    if (paint.type === "SOLID" && paint.color) {
      const { rgb, alpha } = splitRgbAndAlpha(paint.color, paint.opacity);
      const opAttr = alpha < 0.999 ? ` fill-opacity="${alpha}"` : "";
      parts.push(renderGeometryFillElements(geom, rgb, `${opAttr}${styleAttr}`));
    } else if (
      (paint.type === "GRADIENT_LINEAR" ||
        paint.type === "GRADIENT_RADIAL" ||
        paint.type === "GRADIENT_DIAMOND" ||
        paint.type === "GRADIENT_ANGULAR") &&
      paint.gradientStops?.length
    ) {
      const ref = registerLocalGradient(defs, idPrefix, paint, geom.width, geom.height);
      if (ref) parts.push(renderGeometryFillElements(geom, ref, styleAttr));
    } else if (paint.type === "IMAGE" && paint.imageHash) {
      const assetRel = assetFileByHash.get(paint.imageHash.toLowerCase());
      if (assetRel) {
        const clipId = `${idPrefix}-c${defs.length + 1}`;
        const shapeEl = renderGeometryFillElements(geom, "white");
        if (shapeEl) {
          defs.push(
            `<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">${shapeEl}</clipPath>`,
          );
          const par = paint.imageScaleMode === "FIT" ? "xMidYMid meet" : "xMidYMid slice";
          parts.push(
            `<g clip-path="url(#${clipId})"${styleAttr}><image href="./${escapeAttr(assetRel)}" x="0" y="0" width="${geom.width}" height="${geom.height}" preserveAspectRatio="${par}" /></g>`,
          );
        }
      }
    }
  }
  if (parts.length >= 2 && hasBlend) {
    return `<g style="isolation:isolate">${parts.join("")}</g>`;
  }
  return parts.join("");
}

function renderLocalShapeStrokes(
  defs: string[],
  idPrefix: string,
  node: FigDecodedNode,
  geom: NodeShapeGeometry,
): string {
  if (!node.strokes?.length) return "";
  const parts: string[] = [];
  const cap = svgStrokeCap(geom.strokeCap);
  const join = svgStrokeJoin(geom.strokeJoin);
  const dashAttr = node.dashPattern?.length
    ? ` stroke-dasharray="${node.dashPattern.join(" ")}"`
    : "";
  const capJoinAttr = `${cap !== "butt" ? ` stroke-linecap="${cap}"` : ""}${join !== "miter" ? ` stroke-linejoin="${join}"` : ""}${dashAttr}`;

  for (const stroke of node.strokes) {
    let paintRef: string | null = null;
    let opAttr = "";
    if (stroke.type === "SOLID" && stroke.color) {
      const { rgb, alpha } = splitRgbAndAlpha(stroke.color, stroke.opacity);
      paintRef = rgb;
      if (alpha < 0.999) opAttr = ` stroke-opacity="${alpha}"`;
    } else if (
      (stroke.type === "GRADIENT_LINEAR" ||
        stroke.type === "GRADIENT_RADIAL" ||
        stroke.type === "GRADIENT_DIAMOND") &&
      stroke.gradientStops?.length
    ) {
      paintRef = registerLocalGradient(defs, idPrefix, stroke, geom.width, geom.height);
    }
    if (!paintRef) continue;

    if (geom.strokePaths?.length) {
      const fillOp = opAttr.replace("stroke-opacity", "fill-opacity");
      for (const sp of geom.strokePaths) {
        parts.push(
          `<path d="${escapeAttr(sp.d)}" fill="${paintRef}" fill-rule="${sp.windingRule ?? "nonzero"}"${fillOp} />`,
        );
      }
      continue;
    }

    const sw = node.strokeWeight ?? 1;
    if (sw <= 0) continue;
    const isClosedShape =
      geom.kind === "rect" ||
      geom.kind === "ellipse" ||
      (geom.kind === "paths" && /z\s*$/i.test(geom.outlinePath));

    if (isClosedShape && node.strokeAlign === "INSIDE") {
      const clipId = `${idPrefix}-in${defs.length + 1}`;
      const shapeEl = renderGeometryFillElements(geom, "white");
      if (shapeEl) {
        defs.push(`<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">${shapeEl}</clipPath>`);
        parts.push(
          `<g clip-path="url(#${clipId})">${renderGeometryStrokeElements(geom, paintRef, round2(sw * 2), `${opAttr}${capJoinAttr}`)}</g>`,
        );
        continue;
      }
    }
    parts.push(renderGeometryStrokeElements(geom, paintRef, sw, `${opAttr}${capJoinAttr}`));
  }
  return parts.join("");
}

/**
 * Renders a leaf vector/star/polygon/line node as a self-contained local `<svg>` element.
 */
export function renderLeafShapeSvg(
  node: FigDecodedNode,
  idPrefix: string,
  assetFileByHash: ReadonlyMap<string, string>,
): string {
  const geom = resolveNodeShape(node);
  const defs: string[] = [];
  const fillsXml = renderLocalShapeFills(defs, idPrefix, node.fills, geom, assetFileByHash);
  const strokesXml = renderLocalShapeStrokes(defs, idPrefix, node, geom);
  const svgW = Math.max(1, Math.ceil(geom.width));
  const svgH = Math.max(1, Math.ceil(geom.height));
  const defsXml = defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" style="position:absolute;left:0;top:0;overflow:visible;display:block;">` +
    defsXml +
    fillsXml +
    strokesXml +
    `</svg>`
  );
}

/**
 * Renders an unbaked `BOOLEAN_OPERATION` (e.g. UNION speech bubble or SUBTRACT shape) as a
 * self-contained local `<svg>` element compositing its children with the boolean node's paints.
 */
export function renderBooleanOperationSvg(
  node: FigDecodedNode,
  children: readonly FigDecodedNode[],
  idPrefix: string,
  assetFileByHash: ReadonlyMap<string, string>,
): string {
  const width = Math.max(1, Math.ceil(node.box?.w ?? 1));
  const height = Math.max(1, Math.ceil(node.box?.h ?? 1));
  const defs: string[] = [];
  const op = (node.booleanOperation ?? "UNION").toUpperCase();

  const renderChild = (
    child: FigDecodedNode,
    mode: "fill" | "stroke" | "mask-white" | "mask-black",
    strokeWidthOverride?: number,
  ): string => {
    const tf = formatSvgTransform(resolveNodeLocalMatrix(child, node));
    const geom = resolveNodeShape(child);
    let body = "";
    if (mode === "mask-white") {
      body = renderGeometryFillElements(geom, "white");
    } else if (mode === "mask-black") {
      body = renderGeometryFillElements(geom, "black");
    } else if (mode === "fill") {
      body = renderLocalShapeFills(defs, idPrefix, node.fills, geom, assetFileByHash);
    } else {
      const sw = strokeWidthOverride ?? node.strokeWeight ?? 1;
      const cap = svgStrokeCap(geom.strokeCap);
      const join = svgStrokeJoin(geom.strokeJoin);
      const dashAttr = node.dashPattern?.length
        ? ` stroke-dasharray="${node.dashPattern.join(" ")}"`
        : "";
      const parts: string[] = [];
      for (const stroke of node.strokes ?? []) {
        let paintRef: string | null = null;
        let opAttr = "";
        if (stroke.type === "SOLID" && stroke.color) {
          const { rgb, alpha } = splitRgbAndAlpha(stroke.color, stroke.opacity);
          paintRef = rgb;
          if (alpha < 0.999) opAttr = ` stroke-opacity="${alpha}"`;
        } else if (stroke.gradientStops?.length) {
          paintRef = registerLocalGradient(defs, idPrefix, stroke, width, height);
        }
        if (!paintRef) continue;
        parts.push(
          renderGeometryStrokeElements(
            geom,
            paintRef,
            sw,
            `${opAttr} stroke-linecap="${cap}" stroke-linejoin="${join}"${dashAttr}`,
          ),
        );
      }
      body = parts.join("");
    }
    if (!body) return "";
    return tf ? `<g transform="${tf}">${body}</g>` : body;
  };

  let content = "";
  if (op === "SUBTRACT" && children.length >= 2) {
    const maskId = `${idPrefix}-sub`;
    const pad = Math.max(16, (node.strokeWeight ?? 0) * 4);
    const baseMask = renderChild(children[0]!, "mask-white");
    const cutMasks = children
      .slice(1)
      .map((c) => renderChild(c, "mask-black"))
      .join("");
    defs.push(
      `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${-pad}" y="${-pad}" width="${width + pad * 2}" height="${height + pad * 2}">${baseMask}${cutMasks}</mask>`,
    );
    content = `<g mask="url(#${maskId})">${renderChild(children[0]!, "fill")}</g>`;
  } else {
    const hasStrokes = Boolean(node.strokes?.length && (node.strokeWeight ?? 1) > 0);
    const hasOpaqueFill = Boolean(
      node.fills?.some(
        (f) => f.type === "SOLID" && f.color && (f.opacity ?? 1) * f.color.a >= 0.99,
      ),
    );
    const sw = node.strokeWeight ?? 1;
    if (hasStrokes && hasOpaqueFill) {
      const strokePass = children.map((c) => renderChild(c, "stroke", round2(sw * 2))).join("");
      const fillPass = children.map((c) => renderChild(c, "fill")).join("");
      content = `${strokePass}${fillPass}`;
    } else if (hasStrokes) {
      const maskId = `${idPrefix}-uni`;
      const pad = Math.max(16, sw * 4);
      const interior = children.map((c) => renderChild(c, "mask-black")).join("");
      defs.push(
        `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${-pad}" y="${-pad}" width="${width + pad * 2}" height="${height + pad * 2}">` +
          `<rect x="${-pad}" y="${-pad}" width="${width + pad * 2}" height="${height + pad * 2}" fill="white" />` +
          interior +
          `</mask>`,
      );
      const strokePass = children.map((c) => renderChild(c, "stroke", round2(sw * 2))).join("");
      const fillPass = children.map((c) => renderChild(c, "fill")).join("");
      content = `${fillPass}<g mask="url(#${maskId})">${strokePass}</g>`;
    } else {
      content = children.map((c) => renderChild(c, "fill")).join("");
    }
  }

  const defsXml = defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" style="position:absolute;left:0;top:0;overflow:visible;display:block;">` +
    defsXml +
    content +
    `</svg>`
  );
}

/**
 * Builds a CSS `mask-image: url("data:image/svg+xml,...")` data URL for any Figma mask node
 * (filled geometric/vector masks, stroke-only wireframe masks, alpha masks, and luminance masks),
 * allowing masked siblings to remain ordinary editable HTML elements.
 */
export function buildCssMaskForNode(
  maskNode: FigDecodedNode,
  maskLocalMatrix: Matrix6,
  assetFileByHash: ReadonlyMap<string, string>,
): {
  left: number;
  top: number;
  width: number;
  height: number;
  dataUrl: string;
  maskMode: "alpha" | "luminance";
} | null {
  const geom = resolveNodeShape(maskNode);
  const bounds = transformedBoxBounds(maskLocalMatrix, geom.width, geom.height);
  const pad = Math.max(2, Math.ceil((maskNode.strokeWeight ?? 0) * 2));
  const left = round2(bounds.minX - pad);
  const top = round2(bounds.minY - pad);
  const width = round2(Math.max(1, bounds.maxX - bounds.minX) + pad * 2);
  const height = round2(Math.max(1, bounds.maxY - bounds.minY) + pad * 2);

  const shiftedMat = multiplyMatrix6([1, 0, -left, 0, 1, -top], maskLocalMatrix);
  const tf = formatSvgTransform(shiftedMat);

  const maskType = maskNode.maskType?.toUpperCase();
  const isLuminance = maskType === "LUMINANCE";
  const isAlpha = maskType === "ALPHA";
  const hasFills = Boolean(maskNode.fills?.length);
  const hasStrokes = Boolean(maskNode.strokes?.length);

  const defs: string[] = [];
  let shapeXml = "";
  if (isLuminance || isAlpha) {
    shapeXml =
      renderLocalShapeFills(defs, "m", maskNode.fills, geom, assetFileByHash) +
      renderLocalShapeStrokes(defs, "m", maskNode, geom);
  } else if (!hasFills && hasStrokes) {
    // Stroke-only vector mask (e.g. 1px wireframe sunburst masking a solid fill rectangle).
    const cap = svgStrokeCap(geom.strokeCap);
    const join = svgStrokeJoin(geom.strokeJoin);
    const dashAttr = maskNode.dashPattern?.length
      ? ` stroke-dasharray="${maskNode.dashPattern.join(" ")}"`
      : "";
    const capJoinAttr = `${cap !== "butt" ? ` stroke-linecap="${cap}"` : ""}${join !== "miter" ? ` stroke-linejoin="${join}"` : ""}${dashAttr}`;
    if (geom.strokePaths?.length) {
      shapeXml = geom.strokePaths
        .map(
          (sp) =>
            `<path d="${escapeAttr(sp.d)}" fill="white" fill-rule="${sp.windingRule ?? "nonzero"}" />`,
        )
        .join("");
    } else {
      shapeXml = renderGeometryStrokeElements(
        geom,
        "white",
        maskNode.strokeWeight ?? 1,
        capJoinAttr,
      );
    }
  } else {
    shapeXml = renderGeometryFillElements(geom, "white");
    if (hasStrokes) {
      shapeXml += renderGeometryStrokeElements(geom, "white", maskNode.strokeWeight ?? 1);
    }
  }

  if (!shapeXml) return null;
  const opacityAttr =
    maskNode.opacity !== undefined && maskNode.opacity < 0.999
      ? ` opacity="${maskNode.opacity}"`
      : "";
  const defsXml = defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "";
  const wrapped =
    tf || opacityAttr
      ? `<g${tf ? ` transform="${tf}"` : ""}${opacityAttr}>${shapeXml}</g>`
      : shapeXml;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defsXml}${wrapped}</svg>`;
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return {
    left,
    top,
    width,
    height,
    dataUrl,
    maskMode: isLuminance ? "luminance" : "alpha",
  };
}
