/**
 * Pure geometry, paint, path-command, and rich-text run extractors for Figma Kiwi nodes.
 */

import type {
  FigBlob,
  FigCompiledPath,
  FigDecodedTextRun,
  FigExtractedPaint,
  FigGradientStop,
  FigGuid,
  FigMatrix,
  FigNodeChange,
  FigPaint,
  FigPaintColor,
  FigTextData,
  FigVariableValueRef,
  FigVectorPath,
  FigVectorSubPath,
} from "./fig-types.js";

export const IDENTITY: Required<FigMatrix> = {
  m00: 1,
  m01: 0,
  m02: 0,
  m10: 0,
  m11: 1,
  m12: 0,
};

const VECTOR_PATH_NODE_TYPES = new Set([
  "VECTOR",
  "BOOLEAN_OPERATION",
  "STAR",
  "REGULAR_POLYGON",
  "LINE",
]);

export function guidKey(guid: FigGuid | undefined): string | null {
  if (!guid || typeof guid.sessionID !== "number" || typeof guid.localID !== "number") return null;
  return `${guid.sessionID}:${guid.localID}`;
}

export function withDefaults(m: FigMatrix | undefined): Required<FigMatrix> {
  if (!m) return IDENTITY;
  return {
    m00: m.m00 ?? 1,
    m01: m.m01 ?? 0,
    m02: m.m02 ?? 0,
    m10: m.m10 ?? 0,
    m11: m.m11 ?? 1,
    m12: m.m12 ?? 0,
  };
}

export function composeMatrix(p: Required<FigMatrix>, n: Required<FigMatrix>): Required<FigMatrix> {
  return {
    m00: p.m00 * n.m00 + p.m01 * n.m10,
    m01: p.m00 * n.m01 + p.m01 * n.m11,
    m02: p.m00 * n.m02 + p.m01 * n.m12 + p.m02,
    m10: p.m10 * n.m00 + p.m11 * n.m10,
    m11: p.m10 * n.m01 + p.m11 * n.m11,
    m12: p.m10 * n.m02 + p.m11 * n.m12 + p.m12,
  };
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

export function toMatrixTuple(
  m: Required<FigMatrix>,
): [number, number, number, number, number, number] {
  return [round6(m.m00), round6(m.m01), round6(m.m02), round6(m.m10), round6(m.m11), round6(m.m12)];
}

export function buildRoundedRectPath(
  w: number,
  h: number,
  radii?: readonly [number, number, number, number] | number,
): string {
  const width = Math.max(0, w);
  const height = Math.max(0, h);
  let tl = 0;
  let tr = 0;
  let br = 0;
  let bl = 0;
  if (typeof radii === "number" && radii > 0) {
    tl = tr = br = bl = radii;
  } else if (Array.isArray(radii)) {
    tl = Math.max(0, radii[0] ?? 0);
    tr = Math.max(0, radii[1] ?? 0);
    br = Math.max(0, radii[2] ?? 0);
    bl = Math.max(0, radii[3] ?? 0);
  }
  if (tl <= 0 && tr <= 0 && br <= 0 && bl <= 0) {
    return `M0 0 H${round2(width)} V${round2(height)} H0 Z`;
  }
  const scale = Math.min(
    1,
    width / Math.max(1e-6, tl + tr),
    width / Math.max(1e-6, bl + br),
    height / Math.max(1e-6, tl + bl),
    height / Math.max(1e-6, tr + br),
  );
  tl = round2(tl * scale);
  tr = round2(tr * scale);
  br = round2(br * scale);
  bl = round2(bl * scale);
  const rw = round2(width);
  const rh = round2(height);
  const parts: string[] = [`M${tl} 0`];
  parts.push(`H${round2(rw - tr)}`);
  if (tr > 0) parts.push(`A${tr} ${tr} 0 0 1 ${rw} ${tr}`);
  parts.push(`V${round2(rh - br)}`);
  if (br > 0) parts.push(`A${br} ${br} 0 0 1 ${round2(rw - br)} ${rh}`);
  parts.push(`H${bl}`);
  if (bl > 0) parts.push(`A${bl} ${bl} 0 0 1 0 ${round2(rh - bl)}`);
  parts.push(`V${tl}`);
  if (tl > 0) parts.push(`A${tl} ${tl} 0 0 1 ${tl} 0`);
  parts.push("Z");
  return parts.join(" ");
}

function buildPolygonVerticesPath(
  points: ReadonlyArray<{ x: number; y: number }>,
  cornerRadius = 0,
): string {
  const n = points.length;
  if (n < 3) return "";
  if (!cornerRadius || cornerRadius <= 0) {
    return (
      points.map((p, idx) => `${idx === 0 ? "M" : "L"}${round2(p.x)} ${round2(p.y)}`).join(" ") +
      " Z"
    );
  }
  const parts: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n]!;
    const curr = points[i]!;
    const next = points[(i + 1) % n]!;
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-4 || len2 < 1e-4) {
      parts.push(`${i === 0 ? "M" : "L"}${round2(curr.x)} ${round2(curr.y)}`);
      continue;
    }
    const r = Math.min(cornerRadius, len1 / 2, len2 / 2);
    const pStartX = curr.x + (v1x / len1) * r;
    const pStartY = curr.y + (v1y / len1) * r;
    const pEndX = curr.x + (v2x / len2) * r;
    const pEndY = curr.y + (v2y / len2) * r;
    parts.push(`${i === 0 ? "M" : "L"}${round2(pStartX)} ${round2(pStartY)}`);
    parts.push(`Q${round2(curr.x)} ${round2(curr.y)} ${round2(pEndX)} ${round2(pEndY)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

/**
 * Generates a Figma REGULAR_POLYGON SVG path inscribed in the ellipse [0..w] x [0..h].
 */
export function buildRegularPolygonPath(
  w: number,
  h: number,
  count: number,
  cornerRadius = 0,
): string {
  const sides = Math.max(3, Math.min(60, Math.round(count || 3)));
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / sides;
    pts.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
  }
  return buildPolygonVerticesPath(pts, cornerRadius);
}

/**
 * Generates a Figma STAR SVG path inscribed in the ellipse [0..w] x [0..h].
 */
export function buildStarPath(
  w: number,
  h: number,
  count: number,
  innerScale = 0.381966,
  cornerRadius = 0,
): string {
  const spikes = Math.max(3, Math.min(60, Math.round(count || 5)));
  const ratio = Math.max(0.01, Math.min(1, innerScale));
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < spikes * 2; i += 1) {
    const angle = -Math.PI / 2 + (Math.PI * i) / spikes;
    const scale = i % 2 === 0 ? 1 : ratio;
    pts.push({ x: cx + rx * scale * Math.cos(angle), y: cy + ry * scale * Math.sin(angle) });
  }
  return buildPolygonVerticesPath(pts, cornerRadius);
}

export function hashHex(hash: Uint8Array | number[]): string | null {
  const arr = hash instanceof Uint8Array ? hash : Uint8Array.from(hash);
  if (arr.length === 0) return null;
  let out = "";
  for (const b of arr) out += b.toString(16).padStart(2, "0");
  return out.toLowerCase();
}

export function normalizeFigmaText(raw: string): string {
  return raw.replace(/\r\n/g, "\n").replace(/[\r\u2028\u2029]/g, "\n");
}

export function decodeVectorNetworkBlob(blob: Uint8Array, sx: number, sy: number): string | null {
  if (blob.byteLength < 12) return null;
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let off = 0;
  const vCount = dv.getUint32(off, true);
  off += 4;
  const sCount = dv.getUint32(off, true);
  off += 4;
  off += 4; // regionCount
  if (vCount === 0 || sCount === 0 || off + vCount * 12 + sCount * 28 > blob.byteLength) {
    return null;
  }
  const verts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < vCount; i += 1) {
    off += 4; // styleID
    const x = dv.getFloat32(off, true) * sx;
    off += 4;
    const y = dv.getFloat32(off, true) * sy;
    off += 4;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    verts.push({ x, y });
  }
  const parts: string[] = [];
  let curV = -1;
  for (let i = 0; i < sCount; i += 1) {
    off += 4; // styleID
    const sv = dv.getUint32(off, true);
    off += 4;
    const sdx = dv.getFloat32(off, true) * sx;
    off += 4;
    const sdy = dv.getFloat32(off, true) * sy;
    off += 4;
    const ev = dv.getUint32(off, true);
    off += 4;
    const edx = dv.getFloat32(off, true) * sx;
    off += 4;
    const edy = dv.getFloat32(off, true) * sy;
    off += 4;
    const p0 = verts[sv];
    const p1 = verts[ev];
    if (!p0 || !p1) return null;
    if (curV !== sv) parts.push(`M${round2(p0.x)} ${round2(p0.y)}`);
    const isStraight =
      Math.abs(sdx) < 1e-4 && Math.abs(sdy) < 1e-4 && Math.abs(edx) < 1e-4 && Math.abs(edy) < 1e-4;
    if (isStraight) {
      parts.push(`L${round2(p1.x)} ${round2(p1.y)}`);
    } else {
      parts.push(
        `C${round2(p0.x + sdx)} ${round2(p0.y + sdy)} ${round2(p1.x + edx)} ${round2(p1.y + edy)} ${round2(p1.x)} ${round2(p1.y)}`,
      );
    }
    curV = ev;
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

export function decodePathCommandsBlob(blob: Uint8Array): string | null {
  if (blob.byteLength === 0) return null;
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let off = 0;
  const parts: string[] = [];
  while (off < blob.byteLength) {
    const cmd = blob[off];
    off += 1;
    if (cmd === 0) {
      parts.push("Z");
    } else if (cmd === 1 || cmd === 2) {
      if (off + 8 > blob.byteLength) return null;
      const x = dv.getFloat32(off, true);
      const y = dv.getFloat32(off + 4, true);
      off += 8;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      parts.push(`${cmd === 1 ? "M" : "L"}${round2(x)} ${round2(y)}`);
    } else if (cmd === 3) {
      if (off + 16 > blob.byteLength) return null;
      const cx = dv.getFloat32(off, true);
      const cy = dv.getFloat32(off + 4, true);
      const x = dv.getFloat32(off + 8, true);
      const y = dv.getFloat32(off + 12, true);
      off += 16;
      if (
        !Number.isFinite(cx) ||
        !Number.isFinite(cy) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y)
      ) {
        return null;
      }
      parts.push(`Q${round2(cx)} ${round2(cy)} ${round2(x)} ${round2(y)}`);
    } else if (cmd === 4) {
      if (off + 24 > blob.byteLength) return null;
      const c1x = dv.getFloat32(off, true);
      const c1y = dv.getFloat32(off + 4, true);
      const c2x = dv.getFloat32(off + 8, true);
      const c2y = dv.getFloat32(off + 12, true);
      const x = dv.getFloat32(off + 16, true);
      const y = dv.getFloat32(off + 20, true);
      off += 24;
      if (
        !Number.isFinite(c1x) ||
        !Number.isFinite(c1y) ||
        !Number.isFinite(c2x) ||
        !Number.isFinite(c2y) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y)
      ) {
        return null;
      }
      parts.push(
        `C${round2(c1x)} ${round2(c1y)} ${round2(c2x)} ${round2(c2y)} ${round2(x)} ${round2(y)}`,
      );
    } else {
      return null;
    }
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

function decodeCompiledGeometryList(
  list: FigCompiledPath[] | undefined,
  blobs: readonly FigBlob[] | undefined,
): FigVectorSubPath[] {
  if (!Array.isArray(list) || !Array.isArray(blobs)) return [];
  const out: FigVectorSubPath[] = [];
  for (const item of list) {
    if (typeof item?.commandsBlob !== "number") continue;
    const rawBlob = blobs[item.commandsBlob]?.bytes;
    if (!(rawBlob instanceof Uint8Array)) continue;
    const d = decodePathCommandsBlob(rawBlob);
    if (!d) continue;
    out.push({
      d,
      windingRule: item.windingRule === "EVENODD" ? "EVENODD" : "NONZERO",
    });
  }
  return out;
}

export function extractVectorPaths(
  change: FigNodeChange,
  blobs: readonly FigBlob[] | undefined,
): FigVectorPath | undefined {
  if (!change.type || !VECTOR_PATH_NODE_TYPES.has(change.type)) return undefined;
  const strokeMeta = {
    ...(typeof change.strokeCap === "string" ? { strokeCap: change.strokeCap } : {}),
    ...(typeof change.strokeJoin === "string" ? { strokeJoin: change.strokeJoin } : {}),
  };

  const fillPaths = decodeCompiledGeometryList(change.fillGeometry, blobs);
  const strokePaths = decodeCompiledGeometryList(change.strokeGeometry, blobs);
  if (fillPaths.length > 0 || strokePaths.length > 0) {
    const joined = [...fillPaths, ...strokePaths].map((p) => p.d).join(" ");
    return {
      d: joined,
      ...strokeMeta,
      ...(fillPaths.length > 0 ? { fillPaths } : {}),
      ...(strokePaths.length > 0 ? { strokePaths } : {}),
    };
  }

  if (change.vectorData?.vectorNetworkBlob !== undefined && Array.isArray(blobs)) {
    const rawBlob = blobs[change.vectorData.vectorNetworkBlob]?.bytes;
    if (rawBlob instanceof Uint8Array && rawBlob.byteLength >= 12) {
      const ns = change.vectorData.normalizedSize;
      const sx = ns?.x && ns.x > 0 && typeof change.size?.x === "number" ? change.size.x / ns.x : 1;
      const sy = ns?.y && ns.y > 0 && typeof change.size?.y === "number" ? change.size.y / ns.y : 1;
      const d = decodeVectorNetworkBlob(rawBlob, sx, sy);
      if (d) {
        return { d, ...strokeMeta };
      }
    }
  }
  return undefined;
}

export function mapPaints(
  paints: FigPaint[] | undefined,
  images: Map<string, Uint8Array>,
  resolveColorVar?: (ref: FigVariableValueRef | undefined) => FigPaintColor | null,
): FigExtractedPaint[] {
  if (!Array.isArray(paints)) return [];
  const out: FigExtractedPaint[] = [];
  for (const paint of paints) {
    if (!paint || paint.visible === false) continue;
    if (typeof paint.opacity === "number" && paint.opacity <= 0) continue;
    const type = paint.type ?? "SOLID";
    const entry: FigExtractedPaint = { type };
    const varColor = resolveColorVar ? resolveColorVar(paint.colorVar?.value) : null;
    const rawColor = varColor ?? paint.color;
    if (rawColor) {
      const a = varColor
        ? typeof paint.opacity === "number" && paint.opacity < 0.999
          ? paint.opacity
          : (varColor.a ?? 1)
        : (rawColor.a ?? 1);
      if (a <= 0 && !paint.stops?.length && type === "SOLID") continue;
      entry.color = {
        r: rawColor.r ?? 0,
        g: rawColor.g ?? 0,
        b: rawColor.b ?? 0,
        a,
      };
    }
    if (Array.isArray(paint.stops) && paint.stops.length > 0) {
      const gradientStops: FigGradientStop[] = [];
      for (const stop of paint.stops) {
        if (!stop?.color) continue;
        gradientStops.push({
          position: typeof stop.position === "number" ? round2(stop.position) : 0,
          color: {
            r: stop.color.r ?? 0,
            g: stop.color.g ?? 0,
            b: stop.color.b ?? 0,
            a: stop.color.a ?? 1,
          },
        });
      }
      if (gradientStops.length > 0) entry.gradientStops = gradientStops;
    }
    if (varColor) {
      entry.opacity = 1;
    } else if (typeof paint.opacity === "number") {
      entry.opacity = paint.opacity;
    }
    if (
      typeof paint.blendMode === "string" &&
      paint.blendMode !== "PASS_THROUGH" &&
      paint.blendMode !== "NORMAL" &&
      paint.blendMode !== "UNSET"
    ) {
      entry.blendMode = paint.blendMode;
    }
    if (
      paint.transform &&
      (type === "GRADIENT_LINEAR" ||
        type === "GRADIENT_RADIAL" ||
        type === "GRADIENT_ANGULAR" ||
        type === "GRADIENT_DIAMOND")
    ) {
      const m = withDefaults(paint.transform);
      entry.gradientTransform = [m.m00, m.m01, m.m02, m.m10, m.m11, m.m12];
    }
    if (type === "IMAGE" && paint.image?.hash) {
      const hex = hashHex(paint.image.hash);
      if (hex) {
        entry.imageHash = hex;
        if (paint.imageScaleMode) entry.imageScaleMode = paint.imageScaleMode;
        if (paint.transform) {
          const m = withDefaults(paint.transform);
          const isIdentity =
            Math.abs(m.m00 - 1) < 1e-5 &&
            Math.abs(m.m01) < 1e-5 &&
            Math.abs(m.m02) < 1e-5 &&
            Math.abs(m.m10) < 1e-5 &&
            Math.abs(m.m11 - 1) < 1e-5 &&
            Math.abs(m.m12) < 1e-5;
          if (!isIdentity) {
            entry.imageTransform = toMatrixTuple(m);
          }
        }
        if (typeof paint.scale === "number" && paint.scale > 0) entry.imageScale = paint.scale;
        if (typeof paint.originalImageWidth === "number" && paint.originalImageWidth > 0) {
          entry.originalImageWidth = paint.originalImageWidth;
        }
        if (typeof paint.originalImageHeight === "number" && paint.originalImageHeight > 0) {
          entry.originalImageHeight = paint.originalImageHeight;
        }
        if (images.has(hex)) entry.opacity = entry.opacity ?? 1;
      }
    }
    out.push(entry);
  }
  return out;
}

export function extractTextRuns(
  textData: FigTextData | undefined,
  baseFontSize: number | undefined,
  images: Map<string, Uint8Array>,
  resolveColorVar: (ref: FigVariableValueRef | undefined) => FigPaintColor | null,
  recordFont: (family: string, style: string) => void,
): FigDecodedTextRun[] | undefined {
  const rawChars = textData?.characters;
  const charStyleIds = textData?.characterStyleIDs;
  const overrideTable = textData?.styleOverrideTable;
  if (
    typeof rawChars !== "string" ||
    rawChars.length === 0 ||
    !Array.isArray(charStyleIds) ||
    charStyleIds.length === 0 ||
    !Array.isArray(overrideTable) ||
    overrideTable.length === 0
  ) {
    return undefined;
  }

  const styleById = new Map<number, FigNodeChange>();
  for (const entry of overrideTable) {
    if (typeof entry?.styleID === "number" && entry.styleID > 0) {
      styleById.set(entry.styleID, entry);
    }
  }
  if (styleById.size === 0) return undefined;

  let hasMappedOverride = false;
  for (const sid of charStyleIds) {
    if (sid > 0 && styleById.has(sid)) {
      hasMappedOverride = true;
      break;
    }
  }
  if (!hasMappedOverride) return undefined;

  const runs: FigDecodedTextRun[] = [];
  let currentSid = -1;
  let buffer = "";

  const flushRun = () => {
    if (!buffer) return;
    const ov = currentSid > 0 ? styleById.get(currentSid) : undefined;
    if (!ov) {
      runs.push({ text: buffer });
      buffer = "";
      return;
    }
    const run: FigDecodedTextRun = { text: buffer };
    const paints = mapPaints(ov.fillPaints, images, resolveColorVar);
    const solid = paints.find((p) => p.type === "SOLID" && p.color) ?? paints.find((p) => p.color);
    if (solid?.color) {
      run.color = solid.color;
      if (solid.opacity !== undefined) run.opacity = solid.opacity;
    }
    if (ov.fontName?.family) {
      const family = ov.fontName.family;
      const style = ov.fontName.style ?? "Regular";
      run.fontName = { family, style };
      recordFont(family, style);
    }
    if (typeof ov.fontSize === "number" && ov.fontSize > 0) {
      run.fontSize = round2(ov.fontSize);
    }
    if (
      ov.letterSpacing &&
      typeof ov.letterSpacing.value === "number" &&
      ov.letterSpacing.value !== 0
    ) {
      const effectiveSize = run.fontSize ?? baseFontSize;
      run.letterSpacing =
        ov.letterSpacing.units === "PERCENT" && effectiveSize
          ? round2((effectiveSize * ov.letterSpacing.value) / 100)
          : round2(ov.letterSpacing.value);
    }
    if (ov.textDecoration === "UNDERLINE" || ov.textDecoration === "STRIKETHROUGH") {
      run.textDecoration = ov.textDecoration;
    }
    runs.push(run);
    buffer = "";
  };

  for (let i = 0; i < rawChars.length; i += 1) {
    const code = rawChars.charCodeAt(i);
    if (code === 0x0d && rawChars.charCodeAt(i + 1) === 0x0a) {
      // Collapse CRLF into a single LF while keeping index alignment with trailing chars.
      continue;
    }
    const rawSid = i < charStyleIds.length ? (charStyleIds[i] ?? 0) : 0;
    const sid = rawSid > 0 && styleById.has(rawSid) ? rawSid : 0;
    if (sid !== currentSid && buffer.length > 0) {
      flushRun();
    }
    currentSid = sid;

    if (code === 0x0d || code === 0x2028 || code === 0x2029) {
      buffer += "\n";
      continue;
    }
    // Keep UTF-16 surrogate pairs together in the same run.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < rawChars.length) {
      buffer += rawChars[i]! + rawChars[i + 1]!;
      i += 1;
      continue;
    }
    buffer += rawChars[i]!;
  }
  flushRun();

  const hasAnyStyledRun = runs.some(
    (r) =>
      r.color !== undefined ||
      r.fontName !== undefined ||
      r.fontSize !== undefined ||
      r.letterSpacing !== undefined ||
      r.textDecoration !== undefined,
  );
  return hasAnyStyledRun ? runs : undefined;
}
