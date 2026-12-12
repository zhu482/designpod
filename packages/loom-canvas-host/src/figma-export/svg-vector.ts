import { parseCssColor } from "./css-parsers";
import type { Affine2D } from "./css-transform";
import { IDENTITY_AFFINE, invertAffine, mulAffine } from "./css-transform";
import type { FigGuid, FigMatrix, FigNodeChangeInput, FigPaintInput } from "./fig-schema";
import { fractionalOrderPosition } from "./fig-schema";
import type { FigmaBlobTable } from "./image-assets";

const SVG_SHAPE_TAGS = new Set([
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
]);

const COMPLEX_SVG_TAGS = new Set([
  "filter",
  "mask",
  "clippath",
  "lineargradient",
  "radialgradient",
  "pattern",
  "image",
  "foreignobject",
  "text",
  "tspan",
  "use",
]);

const MAX_EDITABLE_SVG_SHAPES = 48;

export function hasSvgForeignObject(svgEl: Element): boolean {
  return Boolean(svgEl.querySelector("foreignObject"));
}

export function isSimpleEditableSvg(svgEl: Element): boolean {
  const all = Array.from(svgEl.querySelectorAll("*"));
  let shapeCount = 0;
  for (const child of all) {
    const tag = child.localName.toLowerCase();
    if (COMPLEX_SVG_TAGS.has(tag)) return false;
    for (const attr of ["fill", "stroke", "filter", "clip-path", "mask"]) {
      const val = child.getAttribute(attr);
      if (val?.includes("url(")) return false;
    }
    if (SVG_SHAPE_TAGS.has(tag)) {
      shapeCount += 1;
      if (shapeCount > MAX_EDITABLE_SVG_SHAPES) return false;
    }
  }
  return shapeCount > 0;
}

const IDENTITY_2D: Affine2D = IDENTITY_AFFINE;

function applyAffine(m: Affine2D, x: number, y: number): { x: number; y: number } {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function parseSvgTransformAttr(raw: string | null): Affine2D {
  if (!raw) return IDENTITY_2D;
  let result = IDENTITY_2D;
  const cmdRe = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null = cmdRe.exec(raw);
  while (match !== null) {
    const fn = match[1]!.toLowerCase();
    const nums = match[2]!
      .trim()
      .split(/[\s,]+/)
      .map(Number.parseFloat)
      .filter(Number.isFinite);
    let m: Affine2D = IDENTITY_2D;
    if (fn === "translate" && nums.length >= 1) {
      m = [1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0];
    } else if (fn === "scale" && nums.length >= 1) {
      const sx = nums[0] ?? 1;
      const sy = nums.length >= 2 ? (nums[1] ?? sx) : sx;
      m = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "rotate" && nums.length >= 1) {
      const rad = ((nums[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = nums[1] ?? 0;
      const cy = nums[2] ?? 0;
      m = [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
    } else if (fn === "matrix" && nums.length >= 6) {
      m = [nums[0]!, nums[1]!, nums[2]!, nums[3]!, nums[4]!, nums[5]!];
    } else if (fn === "skewx" && nums.length >= 1) {
      m = [1, 0, Math.tan(((nums[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    } else if (fn === "skewy" && nums.length >= 1) {
      m = [1, Math.tan(((nums[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    result = mulAffine(result, m);
    match = cmdRe.exec(raw);
  }
  return result;
}

function computeSvgViewBoxTransform(
  svgEl: Element,
  box: { x?: number; y?: number; width: number; height: number },
  svgWorldMatrix?: Affine2D,
): { matrix: Affine2D; uniformScale: number } {
  if (
    (svgWorldMatrix || (typeof box.x === "number" && typeof box.y === "number")) &&
    typeof (svgEl as SVGSVGElement).getScreenCTM === "function"
  ) {
    try {
      const ctm = (svgEl as SVGSVGElement).getScreenCTM();
      if (
        ctm &&
        Number.isFinite(ctm.a) &&
        Number.isFinite(ctm.b) &&
        Number.isFinite(ctm.c) &&
        Number.isFinite(ctm.d) &&
        Number.isFinite(ctm.e) &&
        Number.isFinite(ctm.f)
      ) {
        const ctmAff: Affine2D = [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f];
        const invWorld = svgWorldMatrix
          ? invertAffine(svgWorldMatrix)
          : ([1, 0, 0, 1, -(box.x ?? 0), -(box.y ?? 0)] as Affine2D);
        const local = invWorld ? mulAffine(invWorld, ctmAff) : ctmAff;
        const sx = Math.hypot(local[0], local[1]);
        const sy = Math.hypot(local[2], local[3]);
        if (sx > 1e-4 && sy > 1e-4) {
          return {
            matrix: local,
            uniformScale: (sx + sy) / 2,
          };
        }
      }
    } catch {
      /* Fall back to viewBox calculation when getScreenCTM is unavailable. */
    }
  }
  const vbRaw = svgEl.getAttribute("viewBox")?.trim();
  if (!vbRaw) {
    const attrW = Number.parseFloat(svgEl.getAttribute("width") ?? "");
    const attrH = Number.parseFloat(svgEl.getAttribute("height") ?? "");
    if (Number.isFinite(attrW) && attrW > 0 && Number.isFinite(attrH) && attrH > 0) {
      const sx = box.width / attrW;
      const sy = box.height / attrH;
      return { matrix: [sx, 0, 0, sy, 0, 0], uniformScale: (sx + sy) / 2 };
    }
    return { matrix: IDENTITY_2D, uniformScale: 1 };
  }
  const nums = vbRaw.split(/[\s,]+/).map(Number.parseFloat);
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
    return { matrix: IDENTITY_2D, uniformScale: 1 };
  }
  const [vx, vy, vw, vh] = nums as [number, number, number, number];
  if (vw <= 0 || vh <= 0) return { matrix: IDENTITY_2D, uniformScale: 1 };

  const par = (svgEl.getAttribute("preserveAspectRatio") ?? "xMidYMid meet").trim();
  if (par.startsWith("none")) {
    const sx = box.width / vw;
    const sy = box.height / vh;
    return { matrix: [sx, 0, 0, sy, -vx * sx, -vy * sy], uniformScale: (sx + sy) / 2 };
  }
  const isSlice = par.includes("slice");
  const scale = isSlice
    ? Math.max(box.width / vw, box.height / vh)
    : Math.min(box.width / vw, box.height / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  let offsetX = (box.width - renderedW) / 2;
  let offsetY = (box.height - renderedH) / 2;
  if (par.includes("xMin")) offsetX = 0;
  else if (par.includes("xMax")) offsetX = box.width - renderedW;
  if (par.includes("YMin")) offsetY = 0;
  else if (par.includes("YMax")) offsetY = box.height - renderedH;

  return {
    matrix: [scale, 0, 0, scale, offsetX - vx * scale, offsetY - vy * scale],
    uniformScale: scale,
  };
}

function shapeToPathString(el: Element): string | null {
  const tag = el.localName.toLowerCase();
  const num = (attr: string, fallback = 0) => {
    const val = Number.parseFloat(el.getAttribute(attr) ?? "");
    return Number.isFinite(val) ? val : fallback;
  };
  switch (tag) {
    case "path":
      return el.getAttribute("d")?.trim() || null;
    case "rect": {
      const x = num("x", 0);
      const y = num("y", 0);
      const w = num("width", 0);
      const h = num("height", 0);
      if (w <= 0 || h <= 0) return null;
      let rx = num("rx", -1);
      let ry = num("ry", -1);
      if (rx < 0 && ry >= 0) rx = ry;
      if (ry < 0 && rx >= 0) ry = rx;
      rx = Math.max(0, Math.min(Math.max(0, rx), w / 2));
      ry = Math.max(0, Math.min(Math.max(0, ry), h / 2));
      if (rx === 0 && ry === 0) {
        return `M${x} ${y} L${x + w} ${y} L${x + w} ${y + h} L${x} ${y + h} Z`;
      }
      return [
        `M${x + rx} ${y}`,
        `L${x + w - rx} ${y}`,
        `A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}`,
        `L${x + w} ${y + h - ry}`,
        `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}`,
        `L${x + rx} ${y + h}`,
        `A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}`,
        `L${x} ${y + ry}`,
        `A${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`,
      ].join(" ");
    }
    case "circle": {
      const cx = num("cx", 0);
      const cy = num("cy", 0);
      const r = num("r", 0);
      if (r <= 0) return null;
      return `M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy} A${r} ${r} 0 0 1 ${cx - r} ${cy} Z`;
    }
    case "ellipse": {
      const cx = num("cx", 0);
      const cy = num("cy", 0);
      const rx = num("rx", 0);
      const ry = num("ry", 0);
      if (rx <= 0 || ry <= 0) return null;
      return `M${cx - rx} ${cy} A${rx} ${ry} 0 0 1 ${cx + rx} ${cy} A${rx} ${ry} 0 0 1 ${cx - rx} ${cy} Z`;
    }
    case "line": {
      const x1 = num("x1", 0);
      const y1 = num("y1", 0);
      const x2 = num("x2", 0);
      const y2 = num("y2", 0);
      return `M${x1} ${y1} L${x2} ${y2}`;
    }
    case "polyline":
    case "polygon": {
      const rawPoints = el.getAttribute("points")?.trim();
      if (!rawPoints) return null;
      const coords = rawPoints
        .split(/[\s,]+/)
        .map(Number.parseFloat)
        .filter(Number.isFinite);
      if (coords.length < 4) return null;
      const cmds: string[] = [`M${coords[0]} ${coords[1]}`];
      for (let i = 2; i + 1 < coords.length; i += 2) {
        cmds.push(`L${coords[i]} ${coords[i + 1]}`);
      }
      if (tag === "polygon") cmds.push("Z");
      return cmds.join(" ");
    }
    default:
      return null;
  }
}

function arcToCubicBeziers(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  angleDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
): Array<readonly [number, number, number, number, number, number]> {
  if ((x1 === x2 && y1 === y2) || rxIn === 0 || ryIn === 0) {
    return [[x1, y1, x2, y2, x2, y2]];
  }
  const phi = (angleDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const num = Math.max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq);
  const den = rxSq * y1pSq + rySq * x1pSq;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * (den > 0 ? Math.sqrt(num / den) : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * -((ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy);
    const ratio = len > 0 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (sweepFlag === 0 && dTheta > 0) dTheta -= 2 * Math.PI;
  if (sweepFlag === 1 && dTheta < 0) dTheta += 2 * Math.PI;

  const segCount = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segCount;
  const t = (4 / 3) * Math.tan(delta / 4);

  const curves: Array<readonly [number, number, number, number, number, number]> = [];
  for (let i = 0; i < segCount; i += 1) {
    const a1 = theta1 + i * delta;
    const a2 = a1 + delta;
    const cos1 = Math.cos(a1);
    const sin1 = Math.sin(a1);
    const cos2 = Math.cos(a2);
    const sin2 = Math.sin(a2);

    const p1x = cos1 - t * sin1;
    const p1y = sin1 + t * cos1;
    const p2x = cos2 + t * sin2;
    const p2y = sin2 - t * cos2;

    const mapPt = (px: number, py: number) =>
      [cosPhi * rx * px - sinPhi * ry * py + cx, sinPhi * rx * px + cosPhi * ry * py + cy] as const;

    const [c1x, c1y] = mapPt(p1x, p1y);
    const [c2x, c2y] = mapPt(p2x, p2y);
    const [ex, ey] = mapPt(cos2, sin2);
    curves.push([c1x, c1y, c2x, c2y, ex, ey]);
  }
  return curves;
}

type PathSegmentCmd =
  | { readonly type: "M"; readonly x: number; readonly y: number }
  | { readonly type: "L"; readonly x: number; readonly y: number }
  | {
      readonly type: "C";
      readonly c1x: number;
      readonly c1y: number;
      readonly c2x: number;
      readonly c2y: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: "Z" };

function parseAndNormalizeSvgPath(d: string): PathSegmentCmd[] {
  const tokens: Array<string | number> = [];
  const tokenRe = /([a-zA-Z])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;
  let m: RegExpExecArray | null = tokenRe.exec(d);
  while (m !== null) {
    if (m[1]) tokens.push(m[1]);
    else if (m[2]) {
      const val = Number.parseFloat(m[2]);
      if (Number.isFinite(val)) tokens.push(val);
    }
    m = tokenRe.exec(d);
  }

  const out: PathSegmentCmd[] = [];
  let idx = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastC2x = 0;
  let lastC2y = 0;
  let lastQx = 0;
  let lastQy = 0;
  let prevCmd = "";

  const nextNum = (): number => {
    const val = tokens[idx++];
    return typeof val === "number" ? val : 0;
  };
  const hasMoreNums = (): boolean => typeof tokens[idx] === "number";

  while (idx < tokens.length) {
    if (typeof tokens[idx] === "string") {
      cmd = tokens[idx++] as string;
    } else if (!cmd) {
      idx += 1;
      continue;
    }

    if (cmd === "Z" || cmd === "z") {
      out.push({ type: "Z" });
      cx = sx;
      cy = sy;
      prevCmd = cmd;
      cmd = "";
      continue;
    }

    do {
      const isRel = cmd === cmd.toLowerCase();
      const upper = cmd.toUpperCase();
      switch (upper) {
        case "M": {
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          out.push({ type: "M", x, y });
          cx = sx = x;
          cy = sy = y;
          prevCmd = cmd;
          cmd = isRel ? "l" : "L";
          break;
        }
        case "L": {
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          out.push({ type: "L", x, y });
          cx = x;
          cy = y;
          prevCmd = cmd;
          break;
        }
        case "H": {
          const x = nextNum() + (isRel ? cx : 0);
          out.push({ type: "L", x, y: cy });
          cx = x;
          prevCmd = cmd;
          break;
        }
        case "V": {
          const y = nextNum() + (isRel ? cy : 0);
          out.push({ type: "L", x: cx, y });
          cy = y;
          prevCmd = cmd;
          break;
        }
        case "C": {
          const c1x = nextNum() + (isRel ? cx : 0);
          const c1y = nextNum() + (isRel ? cy : 0);
          const c2x = nextNum() + (isRel ? cx : 0);
          const c2y = nextNum() + (isRel ? cy : 0);
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          out.push({ type: "C", c1x, c1y, c2x, c2y, x, y });
          lastC2x = c2x;
          lastC2y = c2y;
          cx = x;
          cy = y;
          prevCmd = cmd;
          break;
        }
        case "S": {
          const prevUpper = prevCmd.toUpperCase();
          const c1x = prevUpper === "C" || prevUpper === "S" ? 2 * cx - lastC2x : cx;
          const c1y = prevUpper === "C" || prevUpper === "S" ? 2 * cy - lastC2y : cy;
          const c2x = nextNum() + (isRel ? cx : 0);
          const c2y = nextNum() + (isRel ? cy : 0);
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          out.push({ type: "C", c1x, c1y, c2x, c2y, x, y });
          lastC2x = c2x;
          lastC2y = c2y;
          cx = x;
          cy = y;
          prevCmd = cmd;
          break;
        }
        case "Q": {
          const qx = nextNum() + (isRel ? cx : 0);
          const qy = nextNum() + (isRel ? cy : 0);
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          out.push({
            type: "C",
            c1x: cx + (2 / 3) * (qx - cx),
            c1y: cy + (2 / 3) * (qy - cy),
            c2x: x + (2 / 3) * (qx - x),
            c2y: y + (2 / 3) * (qy - y),
            x,
            y,
          });
          lastQx = qx;
          lastQy = qy;
          cx = x;
          cy = y;
          prevCmd = cmd;
          break;
        }
        case "T": {
          const prevUpper = prevCmd.toUpperCase();
          const qx = prevUpper === "Q" || prevUpper === "T" ? 2 * cx - lastQx : cx;
          const qy = prevUpper === "Q" || prevUpper === "T" ? 2 * cy - lastQy : cy;
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          out.push({
            type: "C",
            c1x: cx + (2 / 3) * (qx - cx),
            c1y: cy + (2 / 3) * (qy - cy),
            c2x: x + (2 / 3) * (qx - x),
            c2y: y + (2 / 3) * (qy - y),
            x,
            y,
          });
          lastQx = qx;
          lastQy = qy;
          cx = x;
          cy = y;
          prevCmd = cmd;
          break;
        }
        case "A": {
          const rx = nextNum();
          const ry = nextNum();
          const rot = nextNum();
          const largeArc = nextNum();
          const sweep = nextNum();
          const x = nextNum() + (isRel ? cx : 0);
          const y = nextNum() + (isRel ? cy : 0);
          for (const [c1x, c1y, c2x, c2y, ex, ey] of arcToCubicBeziers(
            cx,
            cy,
            rx,
            ry,
            rot,
            largeArc,
            sweep,
            x,
            y,
          )) {
            out.push({ type: "C", c1x, c1y, c2x, c2y, x: ex, y: ey });
          }
          cx = x;
          cy = y;
          prevCmd = cmd;
          break;
        }
        default:
          cmd = "";
          break;
      }
    } while (cmd && hasMoreNums());
  }
  return out;
}

interface NetworkSegment {
  readonly start: number;
  readonly end: number;
  readonly sdx: number;
  readonly sdy: number;
  readonly edx: number;
  readonly edy: number;
}

function encodeVectorNetworkBinary(
  vertices: ReadonlyArray<{ x: number; y: number }>,
  segments: readonly NetworkSegment[],
  regions: ReadonlyArray<{ windingRule: "NONZERO" | "ODD"; loops: number[][] }>,
): Uint8Array {
  const buf: number[] = [];
  const pushU32 = (v: number) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, v >>> 0, true);
    for (let i = 0; i < 4; i += 1) buf.push(view.getUint8(i));
  };
  const pushF32 = (v: number) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, Number.isFinite(v) ? v : 0, true);
    for (let i = 0; i < 4; i += 1) buf.push(view.getUint8(i));
  };

  pushU32(vertices.length);
  pushU32(segments.length);
  pushU32(regions.length);

  for (const v of vertices) {
    pushU32(0); // styleID
    pushF32(v.x);
    pushF32(v.y);
  }
  for (const s of segments) {
    pushU32(0); // styleID
    pushU32(s.start);
    pushF32(s.sdx);
    pushF32(s.sdy);
    pushU32(s.end);
    pushF32(s.edx);
    pushF32(s.edy);
  }
  for (const region of regions) {
    pushU32(region.windingRule === "NONZERO" ? 1 : 0);
    pushU32(region.loops.length);
    for (const loop of region.loops) {
      pushU32(loop.length);
      for (const segIdx of loop) pushU32(segIdx);
    }
  }
  return new Uint8Array(buf);
}

function resolveShapePaint(
  shapeEl: Element,
  computed: CSSStyleDeclaration | null,
  attrName: "fill" | "stroke",
): FigPaintInput[] {
  const attrVal = shapeEl.getAttribute(attrName)?.trim();
  const cssVal = attrName === "fill" ? computed?.fill || attrVal : computed?.stroke || attrVal;

  const raw =
    (cssVal && cssVal !== "" ? cssVal : attrVal) ?? (attrName === "fill" ? "black" : "none");
  if (raw.trim().toLowerCase() === "none" || raw.trim().toLowerCase() === "transparent") {
    return [];
  }
  const color = parseCssColor(raw);
  if (!color || color.a <= 0) return [];
  const opacityRaw = attrName === "fill" ? computed?.fillOpacity : computed?.strokeOpacity;
  const opacityFactor = opacityRaw ? Number.parseFloat(opacityRaw) : 1;
  const finalAlpha = Math.max(
    0,
    Math.min(1, color.a * (Number.isFinite(opacityFactor) ? opacityFactor : 1)),
  );
  if (finalAlpha <= 0) return [];

  return [
    {
      type: "SOLID",
      color: { r: color.r, g: color.g, b: color.b, a: 1 },
      opacity: finalAlpha,
      visible: true,
      blendMode: "NORMAL",
    },
  ];
}

export function buildEditableSvgVectorChildren(
  svgEl: Element,
  svgBox: { x?: number; y?: number; width: number; height: number },
  parentGuid: FigGuid,
  allocateGuid: () => FigGuid,
  blobTable: FigmaBlobTable,
  svgWorldMatrix?: Affine2D,
): FigNodeChangeInput[] {
  const { matrix: rootMatrix, uniformScale } = computeSvgViewBoxTransform(
    svgEl,
    svgBox,
    svgWorldMatrix,
  );
  const ownerView = svgEl.ownerDocument?.defaultView;

  const cumulativeMatrix = (el: Element): Affine2D => {
    const chain: Affine2D[] = [];
    let cur: Element | null = el;
    while (cur && cur !== svgEl) {
      chain.push(parseSvgTransformAttr(cur.getAttribute("transform")));
      cur = cur.parentElement;
    }
    let m = rootMatrix;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      m = mulAffine(m, chain[i]!);
    }
    return m;
  };

  const outNodes: FigNodeChangeInput[] = [];
  const shapeElements = Array.from(svgEl.querySelectorAll("*")).filter((el) =>
    SVG_SHAPE_TAGS.has(el.localName.toLowerCase()),
  );

  for (const shapeEl of shapeElements) {
    const rawPath = shapeToPathString(shapeEl);
    if (!rawPath) continue;
    const cmds = parseAndNormalizeSvgPath(rawPath);
    if (cmds.length === 0) continue;

    const matrix = cumulativeMatrix(shapeEl);
    const transformed: PathSegmentCmd[] = cmds.map((c) => {
      if (c.type === "Z") return c;
      if (c.type === "M" || c.type === "L") {
        const p = applyAffine(matrix, c.x, c.y);
        return { type: c.type, x: p.x, y: p.y };
      }
      const p1 = applyAffine(matrix, c.c1x, c.c1y);
      const p2 = applyAffine(matrix, c.c2x, c.c2y);
      const p = applyAffine(matrix, c.x, c.y);
      return {
        type: "C",
        c1x: p1.x,
        c1y: p1.y,
        c2x: p2.x,
        c2y: p2.y,
        x: p.x,
        y: p.y,
      };
    });

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    const trackPt = (x: number, y: number) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };
    for (const c of transformed) {
      if (c.type === "Z") continue;
      trackPt(c.x, c.y);
      if (c.type === "C") {
        trackPt(c.c1x, c.c1y);
        trackPt(c.c2x, c.c2y);
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) continue;

    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);

    const computed = ownerView ? ownerView.getComputedStyle(shapeEl) : null;
    const fillPaints = resolveShapePaint(shapeEl, computed, "fill");
    const strokePaints = resolveShapePaint(shapeEl, computed, "stroke");

    const vertices: Array<{ x: number; y: number }> = [];
    const segments: NetworkSegment[] = [];
    const loops: number[][] = [];

    let subpathStartVertex = -1;
    let curVertex = -1;
    let curLoop: number[] = [];

    const addVertex = (x: number, y: number) => {
      const idx = vertices.length;
      vertices.push({ x: x - minX, y: y - minY });
      return idx;
    };

    const closeOpenSubpath = (forceClose: boolean) => {
      if (curLoop.length === 0 || curVertex < 0 || subpathStartVertex < 0) {
        curLoop = [];
        return;
      }
      if (!forceClose) {
        curLoop = [];
        return;
      }
      const pCur = vertices[curVertex]!;
      const pStart = vertices[subpathStartVertex]!;
      const dist = Math.hypot(pCur.x - pStart.x, pCur.y - pStart.y);
      if (dist > 0.05) {
        const segIdx = segments.length;
        segments.push({
          start: curVertex,
          end: subpathStartVertex,
          sdx: 0,
          sdy: 0,
          edx: 0,
          edy: 0,
        });
        curLoop.push(segIdx);
      } else if (curVertex !== subpathStartVertex) {
        const lastIdx = curLoop[curLoop.length - 1]!;
        const lastSeg = segments[lastIdx]!;
        segments[lastIdx] = { ...lastSeg, end: subpathStartVertex };
      }
      if (curLoop.length > 0) loops.push(curLoop);
      curLoop = [];
      curVertex = subpathStartVertex;
    };

    for (const c of transformed) {
      if (c.type === "M") {
        closeOpenSubpath(fillPaints.length > 0);
        subpathStartVertex = addVertex(c.x, c.y);
        curVertex = subpathStartVertex;
      } else if (c.type === "L") {
        if (curVertex < 0) continue;
        const pCur = vertices[curVertex]!;
        const nx = c.x - minX;
        const ny = c.y - minY;
        if (Math.hypot(nx - pCur.x, ny - pCur.y) < 0.001) continue;
        const nextV = addVertex(c.x, c.y);
        const segIdx = segments.length;
        segments.push({ start: curVertex, end: nextV, sdx: 0, sdy: 0, edx: 0, edy: 0 });
        curLoop.push(segIdx);
        curVertex = nextV;
      } else if (c.type === "C") {
        if (curVertex < 0) continue;
        const p0 = vertices[curVertex]!;
        const p3 = { x: c.x - minX, y: c.y - minY };
        const nextV = vertices.length;
        vertices.push(p3);
        const segIdx = segments.length;
        segments.push({
          start: curVertex,
          end: nextV,
          sdx: c.c1x - minX - p0.x,
          sdy: c.c1y - minY - p0.y,
          edx: c.c2x - minX - p3.x,
          edy: c.c2y - minY - p3.y,
        });
        curLoop.push(segIdx);
        curVertex = nextV;
      } else if (c.type === "Z") {
        closeOpenSubpath(true);
      }
    }
    if (curLoop.length > 0 && fillPaints.length > 0) {
      closeOpenSubpath(true);
    }

    const rawStrokeW =
      Number.parseFloat(computed?.strokeWidth || shapeEl.getAttribute("stroke-width") || "0") || 0;
    const strokeWeight =
      strokePaints.length > 0 ? Math.max(0.5, (rawStrokeW || 1) * uniformScale) : 1;
    const fillRule =
      (computed?.fillRule || shapeEl.getAttribute("fill-rule"))?.toLowerCase() === "evenodd"
        ? "ODD"
        : "NONZERO";

    const regions = loops.length > 0 ? [{ windingRule: fillRule as "NONZERO" | "ODD", loops }] : [];

    const networkBytes = encodeVectorNetworkBinary(vertices, segments, regions);
    const { index: blobIndex } = blobTable.add(networkBytes);

    const capRaw = (
      computed?.strokeLinecap || shapeEl.getAttribute("stroke-linecap")
    )?.toLowerCase();
    const strokeCap = capRaw === "round" ? "ROUND" : capRaw === "square" ? "SQUARE" : "NONE";
    const joinRaw = (
      computed?.strokeLinejoin || shapeEl.getAttribute("stroke-linejoin")
    )?.toLowerCase();
    const strokeJoin = joinRaw === "round" ? "ROUND" : joinRaw === "bevel" ? "BEVEL" : "MITER";

    const childIdx = outNodes.length;
    const transform: FigMatrix = { m00: 1, m01: 0, m02: minX, m10: 0, m11: 1, m12: minY };

    outNodes.push({
      guid: allocateGuid(),
      phase: "CREATED",
      parentIndex: { guid: parentGuid, position: fractionalOrderPosition(childIdx) },
      type: "VECTOR",
      name: shapeEl.localName,
      visible: true,
      opacity: 1,
      size: { x: width, y: height },
      transform,
      fillPaints,
      strokePaints,
      strokeWeight,
      strokeAlign: "CENTER",
      strokeCap,
      strokeJoin,
      vectorData: {
        vectorNetworkBlob: blobIndex,
        normalizedSize: { x: width, y: height },
      },
      horizontalConstraint: "SCALE",
      verticalConstraint: "SCALE",
    });
  }

  return outNodes;
}
