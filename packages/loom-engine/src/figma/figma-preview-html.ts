/**
 * Editable hybrid Figma HTML preview renderer and resilient clipboard image downloader.
 *
 * Keeps layout containers, cards, buttons, typography (`<p>`), and photos (`<img>`) as native
 * HTML elements so ODB's detail-mode visual editor can select, edit text, swap images, restyle,
 * and delete them, while using exact CSS 2x3 affine matrices, bottom-to-top paint stacks, SVG
 * `mask-image` masks, and local leaf `<svg>` shapes for pure vector/boolean geometry.
 */

import { round2 } from "./fig-geometry.js";
import type { FigDecodedNode, FigDecodedTextRun, FigExtractedPaint } from "./fig-types.js";
import type { Matrix6 } from "./figma-leaf-svg.js";
import {
  buildCssMaskForNode,
  CSS_BLEND_MODE_MAP,
  cssColor,
  escapeAttr,
  escapeHtml,
  formatCssMatrix,
  invertMatrix6,
  isLinearIdentity,
  multiplyMatrix6,
  renderBooleanOperationSvg,
  renderLeafShapeSvg,
  resolveNodeAbsMatrix,
  resolveNodeLocalMatrix,
  transformedBoxBounds,
} from "./figma-leaf-svg.js";

const MAX_PREVIEW_NODES = 8000;
const MAX_CLIPBOARD_IMAGES = 64;
const IMAGE_FETCH_CONCURRENCY = 3;
const IMAGE_FETCH_TIMEOUT_MS = 45_000;
const IMAGE_FETCH_MAX_ATTEMPTS = 3;

const SYSTEM_FONT_PREFIXES = [
  "sf pro",
  "sf compact",
  "sf mono",
  "new york",
  "pingfang",
  "hiragino",
  "apple",
  "helvetica",
  "arial",
  "microsoft yahei",
  "simsun",
  "simhei",
  "kaiti",
  "fangsong",
  "segoe ui",
  "times new roman",
  "georgia",
  "courier",
  "lucida",
  "tahoma",
  "verdana",
  "trebuchet",
  "menlo",
  "monaco",
  "consolas",
  "system-ui",
  "sans-serif",
  "serif",
  "monospace",
];

export { cssColor, escapeAttr, escapeHtml };

function fontWeightFromStyle(style: string): number {
  const lower = style.toLowerCase();
  if (lower.includes("black") || lower.includes("heavy")) return 900;
  if (lower.includes("extrabold") || lower.includes("extra bold")) return 800;
  if (lower.includes("bold")) return 700;
  if (lower.includes("semibold") || lower.includes("semi bold") || lower.includes("demi"))
    return 600;
  if (lower.includes("medium")) return 500;
  if (lower.includes("light")) return 300;
  if (lower.includes("thin") || lower.includes("hairline")) return 100;
  return 400;
}

function isItalicStyle(style: string): boolean {
  const lower = style.toLowerCase();
  return lower.includes("italic") || lower.includes("oblique");
}

function computeLinearGradientAngleDeg(
  transform: Matrix6 | undefined,
  width: number,
  height: number,
): number {
  if (!transform || width <= 0 || height <= 0) return 180;
  const inv = invertMatrix6(transform);
  if (!inv) return 180;
  const p0x = inv[1] * 0.5 + inv[2];
  const p0y = inv[4] * 0.5 + inv[5];
  const p1x = inv[0] + inv[1] * 0.5 + inv[2];
  const p1y = inv[3] + inv[4] * 0.5 + inv[5];
  const dx = (p1x - p0x) * width;
  const dy = (p1y - p0y) * height;
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4)
  ) {
    return 180;
  }
  const rad = Math.atan2(dy, dx);
  const deg = ((rad * 180) / Math.PI + 90 + 360) % 360;
  return Math.round(deg * 10) / 10;
}

function computeRadialGradientCenter(transform: Matrix6 | undefined): string {
  if (!transform) return "circle";
  const inv = invertMatrix6(transform);
  if (!inv) return "circle";
  const cx = Math.round((inv[0] * 0.5 + inv[1] * 0.5 + inv[2]) * 1000) / 10;
  const cy = Math.round((inv[3] * 0.5 + inv[4] * 0.5 + inv[5]) * 1000) / 10;
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    cx < -100 ||
    cx > 200 ||
    cy < -100 ||
    cy > 200
  ) {
    return "circle";
  }
  return `circle at ${cx}% ${cy}%`;
}

function singleNonImagePaintCss(
  paint: FigExtractedPaint,
  width: number,
  height: number,
  asLayer: boolean,
): string | null {
  if (paint.type === "SOLID" && paint.color) {
    const c = cssColor(paint.color, paint.opacity);
    return asLayer ? `linear-gradient(${c}, ${c})` : c;
  }
  if (
    (paint.type === "GRADIENT_LINEAR" ||
      paint.type === "GRADIENT_RADIAL" ||
      paint.type === "GRADIENT_DIAMOND" ||
      paint.type === "GRADIENT_ANGULAR") &&
    paint.gradientStops?.length
  ) {
    const stops = paint.gradientStops
      .map((s) => `${cssColor(s.color, paint.opacity)} ${Math.round(s.position * 100)}%`)
      .join(", ");
    if (paint.type === "GRADIENT_RADIAL" || paint.type === "GRADIENT_DIAMOND") {
      return `radial-gradient(${computeRadialGradientCenter(paint.gradientTransform)}, ${stops})`;
    }
    return `linear-gradient(${computeLinearGradientAngleDeg(paint.gradientTransform, width, height)}deg, ${stops})`;
  }
  return null;
}

function paintCssBackground(
  fills: readonly FigExtractedPaint[] | undefined,
  width = 0,
  height = 0,
): { bg?: string; bgBlendModes?: string[] } {
  if (!fills?.length) return {};
  const layers: string[] = [];
  const blendModes: string[] = [];
  let hasNonNormalBlend = false;

  // CSS background stacks top-to-bottom (reverse of Figma's bottom-to-top fill list).
  for (let i = fills.length - 1; i >= 0; i -= 1) {
    const paint = fills[i]!;
    const mappedBlend = paint.blendMode ? CSS_BLEND_MODE_MAP[paint.blendMode] : undefined;
    const isBottom = layers.length === 0 && i === 0;
    const css = singleNonImagePaintCss(paint, width, height, !(isBottom && !mappedBlend));
    if (!css) continue;
    layers.push(css);
    blendModes.push(mappedBlend ?? "normal");
    if (mappedBlend) hasNonNormalBlend = true;
  }
  if (layers.length === 0) return {};
  return {
    bg: layers.length === 1 && !layers[0]!.includes("gradient") ? layers[0] : layers.join(", "),
    ...(layers.length >= 2 && hasNonNormalBlend ? { bgBlendModes: blendModes } : {}),
  };
}

function collectGoogleFontFamilies(nodes: readonly FigDecodedNode[]): string[] {
  const seen = new Set<string>();
  const add = (rawFamily: string | undefined) => {
    if (!rawFamily) return;
    const family = rawFamily.replace(/['"]/g, "").trim();
    if (!family || family.length > 64 || !/^[A-Za-z0-9 _-]+$/.test(family)) return;
    const lower = family.toLowerCase();
    if (SYSTEM_FONT_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix} `))) {
      return;
    }
    seen.add(family);
  };
  for (const node of nodes) {
    add(node.fontName?.family);
    if (node.textRuns) {
      for (const run of node.textRuns) add(run.fontName?.family);
    }
  }
  return [...seen].slice(0, 12);
}

function buildGoogleFontsLinkTag(families: readonly string[]): string {
  if (families.length === 0) return "";
  const query = families
    .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:wght@300;400;500;600;700`)
    .join("&");
  return `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${query}&amp;display=swap" />`;
}

type FetchResult = { ok: true; data: Uint8Array } | { ok: false; retryable: boolean };

async function fetchFigmaBlobOnce(url: string, maxBytes: number): Promise<FetchResult> {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS) });
    if (!resp.ok) {
      return { ok: false, retryable: resp.status === 429 || resp.status >= 500 };
    }
    const lenHeader = Number(resp.headers.get("content-length") ?? "0");
    if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
      return { ok: false, retryable: false };
    }
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (buf.byteLength > 0 && buf.byteLength <= maxBytes) {
      return { ok: true, data: buf };
    }
    return { ok: false, retryable: false };
  } catch {
    return { ok: false, retryable: true };
  }
}

export async function downloadClipboardMetaImages(
  clipboardMeta: Record<string, unknown> | undefined,
  existingImages: ReadonlyMap<string, Uint8Array>,
  maxBytes: number,
  usedImageHashes?: ReadonlySet<string>,
): Promise<Map<string, Uint8Array>> {
  const merged = new Map<string, Uint8Array>(existingImages);
  const rawHashes = clipboardMeta?.imageHashes;
  if (!rawHashes || typeof rawHashes !== "object" || Array.isArray(rawHashes)) {
    return merged;
  }

  const usedWave: Array<{ hash: string; url: string }> = [];
  const unusedWave: Array<{ hash: string; url: string }> = [];
  for (const [hashKey, rawUrl] of Object.entries(rawHashes as Record<string, unknown>)) {
    const normalizedHash = hashKey.trim().toLowerCase();
    if (!normalizedHash || merged.has(normalizedHash) || typeof rawUrl !== "string") continue;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }
    if (
      parsed.protocol !== "https:" ||
      (parsed.hostname !== "figma.com" && !parsed.hostname.endsWith(".figma.com"))
    ) {
      continue;
    }
    const item = { hash: normalizedHash, url: parsed.toString() };
    if (usedImageHashes?.has(normalizedHash)) usedWave.push(item);
    else unusedWave.push(item);
  }

  const remainingSlots = Math.max(0, MAX_CLIPBOARD_IMAGES - usedWave.length);
  const queue = [
    ...usedWave.slice(0, MAX_CLIPBOARD_IMAGES),
    ...unusedWave.slice(0, remainingSlots),
  ];
  if (queue.length === 0) return merged;

  let cursor = 0;
  const workerCount = Math.min(IMAGE_FETCH_CONCURRENCY, queue.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < queue.length) {
      const idx = cursor;
      cursor += 1;
      const item = queue[idx];
      if (!item) break;
      let res: FetchResult = { ok: false, retryable: true };
      for (let attempt = 0; attempt < IMAGE_FETCH_MAX_ATTEMPTS; attempt += 1) {
        res = await fetchFigmaBlobOnce(item.url, maxBytes);
        if (res.ok || !res.retryable) break;
      }
      if (res.ok) {
        merged.set(item.hash, res.data);
      }
    }
  });
  await Promise.all(workers);
  return merged;
}

function renderTextRunHtml(run: FigDecodedTextRun): string {
  const s: string[] = [];
  if (run.color) s.push(`color:${cssColor(run.color, run.opacity)}`);
  if (run.fontName?.family) {
    const cleanFamily = run.fontName.family.replace(/['"]/g, "");
    if (cleanFamily) {
      s.push(
        `font-family:'${cleanFamily}', system-ui, -apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif`,
      );
    }
    s.push(`font-weight:${fontWeightFromStyle(run.fontName.style)}`);
    if (isItalicStyle(run.fontName.style)) s.push("font-style:italic");
  }
  if (run.fontSize) s.push(`font-size:${run.fontSize}px`);
  if (run.letterSpacing) s.push(`letter-spacing:${run.letterSpacing}px`);
  if (run.textDecoration === "UNDERLINE") s.push("text-decoration:underline");
  else if (run.textDecoration === "STRIKETHROUGH") s.push("text-decoration:line-through");
  const escaped = escapeHtml(run.text);
  return s.length > 0 ? `<span style="${escapeAttr(s.join(";"))}">${escaped}</span>` : escaped;
}

function isLeafGraphicNode(node: FigDecodedNode): boolean {
  if (node.vectorPaths?.d) return true;
  return (
    node.type === "STAR" ||
    node.type === "REGULAR_POLYGON" ||
    node.type === "LINE" ||
    node.type === "BOOLEAN_OPERATION"
  );
}

function pushPositionStyles(
  styles: string[],
  matrix: Matrix6,
  width: number,
  height: number,
): void {
  styles.push("position:absolute");
  if (isLinearIdentity(matrix)) {
    styles.push(`left:${round2(matrix[2])}px`, `top:${round2(matrix[5])}px`);
  } else {
    styles.push("left:0", "top:0", `transform:${formatCssMatrix(matrix)}`, "transform-origin:0 0");
  }
  styles.push(`width:${width}px`, `height:${height}px`, "box-sizing:border-box");
}

function renderOrderedImageFillStack(args: {
  fills: readonly FigExtractedPaint[];
  width: number;
  height: number;
  nodeName: string;
  assetFileByHash: ReadonlyMap<string, string>;
  hasChildren: boolean;
  styles: string[];
}): string {
  const { fills, width, height, nodeName, assetFileByHash, hasChildren, styles } = args;
  const firstImageIdx = fills.findIndex((f) => f.type === "IMAGE" && f.imageHash);
  if (firstImageIdx < 0) return "";

  const belowFills = fills.slice(0, firstImageIdx);
  const belowBg = paintCssBackground(belowFills, width, height);
  if (belowBg.bg) styles.push(`background:${belowBg.bg}`);
  if (belowBg.bgBlendModes?.length) {
    styles.push(`background-blend-mode:${belowBg.bgBlendModes.join(", ")}`);
  }

  const layers: string[] = [];
  let hasBlendedLayer = false;

  for (let i = firstImageIdx; i < fills.length; i += 1) {
    const paint = fills[i]!;
    const mappedBlend = paint.blendMode ? CSS_BLEND_MODE_MAP[paint.blendMode] : undefined;
    if (mappedBlend) hasBlendedLayer = true;

    if (paint.type === "IMAGE" && paint.imageHash) {
      const hash = paint.imageHash.toLowerCase();
      const assetRel = assetFileByHash.get(hash);
      const opacityStyle =
        paint.opacity !== undefined && paint.opacity < 0.999
          ? `opacity:${round2(paint.opacity)};`
          : "";
      const blendStyle = mappedBlend ? `mix-blend-mode:${mappedBlend};` : "";

      if (!assetRel) {
        if (!belowBg.bg && !hasChildren && fills.length === 1) {
          layers.push(
            `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(128,128,128,0.14);color:rgba(160,160,160,0.85);border:1px dashed rgba(128,128,128,0.28);font-size:11px;font-family:system-ui,sans-serif;text-align:center;padding:6px;border-radius:inherit;"><span>${escapeHtml(nodeName)}</span></div>`,
          );
        }
        continue;
      }

      if (paint.imageScaleMode === "TILE") {
        const scale = paint.imageScale ?? 1;
        const sizeParts: string[] = [];
        if (paint.originalImageWidth) {
          const tw = Math.max(1, Math.round(paint.originalImageWidth * scale));
          const th = Math.max(
            1,
            Math.round((paint.originalImageHeight ?? paint.originalImageWidth) * scale),
          );
          sizeParts.push(`background-size:${tw}px ${th}px;`);
        }
        layers.push(
          `<div data-figma-image-tile="true" style="position:absolute;inset:0;border-radius:inherit;background-image:url('./${escapeAttr(assetRel)}');background-repeat:repeat;${sizeParts.join("")}${opacityStyle}${blendStyle}"></div>`,
        );
        continue;
      }

      if (paint.imageScaleMode === "STRETCH" && paint.imageTransform) {
        const inv = invertMatrix6(paint.imageTransform);
        if (inv) {
          const imgW = Math.max(1, Math.round(paint.originalImageWidth ?? Math.max(256, width)));
          const imgH = Math.max(1, Math.round(paint.originalImageHeight ?? Math.max(256, height)));
          const imgMat = multiplyMatrix6(multiplyMatrix6([width, 0, 0, 0, height, 0], inv), [
            1 / imgW,
            0,
            0,
            0,
            1 / imgH,
            0,
          ]);
          layers.push(
            `<div data-figma-image-crop="true" style="position:absolute;inset:0;overflow:hidden;border-radius:inherit;${opacityStyle}${blendStyle}">` +
              `<img src="./${escapeAttr(assetRel)}" alt="${escapeAttr(nodeName)}" style="position:absolute;left:0;top:0;width:${imgW}px;height:${imgH}px;max-width:none;transform:${formatCssMatrix(imgMat)};transform-origin:0 0;display:block;" />` +
              `</div>`,
          );
          continue;
        }
      }

      const fit =
        paint.imageScaleMode === "FIT"
          ? "contain"
          : paint.imageScaleMode === "STRETCH"
            ? "fill"
            : "cover";
      layers.push(
        `<img src="./${escapeAttr(assetRel)}" alt="${escapeAttr(nodeName)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};display:block;border-radius:inherit;${opacityStyle}${blendStyle}" />`,
      );
      continue;
    }

    const overlayCss = singleNonImagePaintCss(paint, width, height, false);
    if (!overlayCss) continue;
    const blendStyle = mappedBlend ? `mix-blend-mode:${mappedBlend};` : "";
    // Decorative fill overlays above an image use pointer-events:none so clicking selects the underlying <img>.
    layers.push(
      `<div data-figma-fill-overlay="true" style="position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:${escapeAttr(overlayCss)};${blendStyle}"></div>`,
    );
  }

  if (layers.length === 0) return "";
  if (layers.length >= 2 && hasBlendedLayer) {
    // Isolate multi-layer fill blends (e.g. portrait photo + MULTIPLY green tint) to this node's paint stack.
    return `<div data-figma-fill-stack="true" style="position:absolute;inset:0;border-radius:inherit;isolation:isolate;">${layers.join("")}</div>`;
  }
  return layers.join("");
}

export function buildFigmaPreviewHtml(args: {
  label: string;
  nodes: readonly FigDecodedNode[];
  assetFileByHash: ReadonlyMap<string, string>;
}): { html: string; frameSize: { width: number; height: number } } | null {
  const { label, nodes, assetFileByHash } = args;
  const byId = new Map<string, FigDecodedNode>();
  for (const node of nodes) byId.set(node.id, node);

  const rootNodes = nodes.filter((node) => {
    if (node.type === "DOCUMENT" || node.type === "CANVAS") return false;
    if (!node.box) return false;
    if (node.box.w <= 0 && node.box.h <= 0) return false;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    return !parent || parent.type === "DOCUMENT" || parent.type === "CANVAS";
  });

  if (rootNodes.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const root of rootNodes) {
    const absM = resolveNodeAbsMatrix(root);
    const b = transformedBoxBounds(absM, root.box?.w ?? 0, root.box?.h ?? 0);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;

  const rawWidth = Math.max(1, Math.round(maxX - minX));
  const rawHeight = Math.max(1, Math.round(maxY - minY));
  const frameSize = { width: rawWidth, height: rawHeight };

  const hasBlendedDescendantCache = new Map<string, boolean>();
  const hasBlendedDescendant = (nodeId: string): boolean => {
    const cached = hasBlendedDescendantCache.get(nodeId);
    if (cached !== undefined) return cached;
    const node = byId.get(nodeId);
    if (!node?.childrenIds?.length) {
      hasBlendedDescendantCache.set(nodeId, false);
      return false;
    }
    let found = false;
    for (const cid of node.childrenIds) {
      const child = byId.get(cid);
      if (!child) continue;
      if (child.blendMode && CSS_BLEND_MODE_MAP[child.blendMode]) {
        found = true;
        break;
      }
      if (hasBlendedDescendant(cid)) {
        found = true;
        break;
      }
    }
    hasBlendedDescendantCache.set(nodeId, found);
    return found;
  };

  let svgIdCounter = 0;
  let emittedCount = 0;

  const renderChildList = (
    children: FigDecodedNode[],
    parentNode: FigDecodedNode | undefined,
    shiftMatrix?: Matrix6,
  ): string => {
    const parts: string[] = [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]!;
      if (!child.isMask) {
        parts.push(renderNode(child, parentNode, false, shiftMatrix));
        continue;
      }

      const maskedSiblings: FigDecodedNode[] = [];
      let j = i + 1;
      while (j < children.length && !children[j]!.isMask) {
        maskedSiblings.push(children[j]!);
        j += 1;
      }
      i = j - 1;

      if (maskedSiblings.length === 0) continue;
      const rawMaskMat = resolveNodeLocalMatrix(child, parentNode);
      const effectiveMaskMat = shiftMatrix ? multiplyMatrix6(shiftMatrix, rawMaskMat) : rawMaskMat;
      const cssMask = buildCssMaskForNode(child, effectiveMaskMat, assetFileByHash);
      if (!cssMask) {
        for (const sib of maskedSiblings) {
          parts.push(renderNode(sib, parentNode, false, shiftMatrix));
        }
        continue;
      }

      const wrapperShift: Matrix6 = shiftMatrix
        ? multiplyMatrix6([1, 0, -cssMask.left, 0, 1, -cssMask.top], shiftMatrix)
        : [1, 0, -cssMask.left, 0, 1, -cssMask.top];
      const inner = maskedSiblings
        .map((sib) => renderNode(sib, parentNode, false, wrapperShift))
        .join("");

      const maskUrl = `url("${cssMask.dataUrl}")`;
      const wrapperStyles = [
        "position:absolute",
        `left:${cssMask.left}px`,
        `top:${cssMask.top}px`,
        `width:${cssMask.width}px`,
        `height:${cssMask.height}px`,
        "overflow:clip",
        `mask-image:${maskUrl}`,
        `-webkit-mask-image:${maskUrl}`,
        "mask-size:100% 100%",
        "-webkit-mask-size:100% 100%",
        "mask-repeat:no-repeat",
        "-webkit-mask-repeat:no-repeat",
        `mask-mode:${cssMask.maskMode}`,
      ];

      parts.push(
        `<div data-figma-mask="true" style="${escapeAttr(wrapperStyles.join(";"))}">${inner}</div>`,
      );
    }
    return parts.join("");
  };

  const renderNode = (
    node: FigDecodedNode,
    parentNode: FigDecodedNode | undefined,
    isRoot: boolean,
    shiftMatrix?: Matrix6,
  ): string => {
    if (emittedCount >= MAX_PREVIEW_NODES || !node.box) return "";
    emittedCount += 1;

    const rawMatrix = isRoot
      ? multiplyMatrix6([1, 0, -minX, 0, 1, -minY], resolveNodeAbsMatrix(node))
      : resolveNodeLocalMatrix(node, parentNode);
    const matrix = shiftMatrix ? multiplyMatrix6(shiftMatrix, rawMatrix) : rawMatrix;

    const width = Math.max(0, round2(node.box.w));
    const height = Math.max(0, round2(node.box.h));
    const styles: string[] = [];
    pushPositionStyles(
      styles,
      matrix,
      node.type === "LINE" ? Math.max(1, width) : width,
      node.type === "LINE" ? Math.max(1, height) : height,
    );

    const attrs: string[] = [
      `data-figma-type="${escapeAttr(node.type)}"`,
      `data-figma-name="${escapeAttr(node.name)}"`,
    ];
    if (node.autoLayout) {
      attrs.push(`data-figma-autolayout="${escapeAttr(node.autoLayout.mode)}"`);
    }

    if (node.opacity !== undefined && node.opacity < 0.999) {
      styles.push(`opacity:${node.opacity}`);
    }
    const mappedBlend = node.blendMode ? CSS_BLEND_MODE_MAP[node.blendMode] : undefined;
    if (mappedBlend) {
      styles.push(`mix-blend-mode:${mappedBlend}`);
    } else if (node.blendMode === "NORMAL" && hasBlendedDescendant(node.id)) {
      styles.push("isolation:isolate");
    }
    if (node.layerBlurPx && node.layerBlurPx > 0) {
      styles.push(`filter:blur(${node.layerBlurPx}px)`);
    }
    if (node.backdropBlurPx && node.backdropBlurPx > 0) {
      styles.push(
        `backdrop-filter:blur(${node.backdropBlurPx}px)`,
        `-webkit-backdrop-filter:blur(${node.backdropBlurPx}px)`,
      );
    }

    const childNodes = (node.childrenIds ?? [])
      .map((cid) => byId.get(cid))
      .filter((c): c is FigDecodedNode => Boolean(c));

    // Leaf pure vector / star / polygon / line / boolean shapes -> local <svg> inside HTML node.
    if (isLeafGraphicNode(node)) {
      svgIdCounter += 1;
      const prefix = `f${svgIdCounter}`;
      styles.push("overflow:visible");
      if (node.shadows?.length) {
        const dropFilters = node.shadows
          .filter((s) => s.type === "DROP_SHADOW")
          .map(
            (s) =>
              `drop-shadow(${s.offsetX}px ${s.offsetY}px ${round2(s.radius / 2)}px ${cssColor(s.color)})`,
          );
        if (dropFilters.length > 0) {
          const existing = styles.findIndex((st) => st.startsWith("filter:"));
          if (existing >= 0) styles[existing] = `${styles[existing]} ${dropFilters.join(" ")}`;
          else styles.push(`filter:${dropFilters.join(" ")}`);
        }
      }
      const svgMarkup =
        node.type === "BOOLEAN_OPERATION" && !node.vectorPaths && childNodes.length > 0
          ? renderBooleanOperationSvg(node, childNodes, prefix, assetFileByHash)
          : renderLeafShapeSvg(node, prefix, assetFileByHash);
      return `<div ${attrs.join(" ")} style="${escapeAttr(styles.join(";"))}">${svgMarkup}</div>`;
    }

    // Native editable HTML <p> for typography so detail-mode editor always treats it as text.
    if (node.type === "TEXT") {
      const solid =
        node.fills?.find((f) => f.type === "SOLID" && f.color) ?? node.fills?.find((f) => f.color);
      if (solid?.color) styles.push(`color:${cssColor(solid.color, solid.opacity)}`);
      const cleanFamily = node.fontName?.family ? node.fontName.family.replace(/['"]/g, "") : "";
      const family = cleanFamily ? `'${cleanFamily}', ` : "";
      styles.push(
        `font-family:${family}system-ui, -apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif`,
      );
      if (node.fontSize) styles.push(`font-size:${node.fontSize}px`);
      if (node.fontName?.style) {
        styles.push(`font-weight:${fontWeightFromStyle(node.fontName.style)}`);
        if (isItalicStyle(node.fontName.style)) styles.push("font-style:italic");
      }
      if (node.lineHeightPx) styles.push(`line-height:${node.lineHeightPx}px`);
      if (node.letterSpacing) styles.push(`letter-spacing:${node.letterSpacing}px`);
      if (node.textDecoration === "UNDERLINE") styles.push("text-decoration:underline");
      else if (node.textDecoration === "STRIKETHROUGH") styles.push("text-decoration:line-through");
      if (node.textCase === "UPPER") styles.push("text-transform:uppercase");
      else if (node.textCase === "LOWER") styles.push("text-transform:lowercase");
      else if (node.textCase === "TITLE") styles.push("text-transform:capitalize");

      const alignMap: Record<string, string> = {
        LEFT: "left",
        CENTER: "center",
        RIGHT: "right",
        JUSTIFIED: "justify",
      };
      const horiz = alignMap[(node.textAlignHorizontal ?? "LEFT").toUpperCase()] ?? "left";
      styles.push(`text-align:${horiz}`);

      const chars = (node.characters ?? "")
        .replace(/\r\n/g, "\n")
        .replace(/[\r\u2028\u2029]/g, "\n");
      const isEllipsis =
        node.textTruncation === "ENDING" && node.textAutoResize !== "WIDTH_AND_HEIGHT";
      const maxLines = node.maxLines ?? 1;
      const vert = node.textAlignVertical?.toUpperCase();
      let hasFlexAlign = false;

      if (isEllipsis && maxLines <= 1) {
        if (vert === "CENTER" && height > 0) styles.push(`line-height:${Math.round(height)}px`);
        styles.push("overflow:hidden", "text-overflow:ellipsis", "white-space:nowrap");
      } else if (isEllipsis && maxLines > 1) {
        styles.push(
          "overflow:hidden",
          "display:-webkit-box",
          `-webkit-line-clamp:${maxLines}`,
          "-webkit-box-orient:vertical",
          "white-space:pre-wrap",
          "word-break:break-word",
        );
      } else {
        const approxLineH = node.lineHeightPx ?? (node.fontSize ?? 14) * 1.45;
        const isSingleLine =
          !chars.includes("\n") &&
          (node.textAutoResize === "WIDTH_AND_HEIGHT" ||
            (node.textAutoResize !== "HEIGHT" && height > 0 && height <= approxLineH * 1.45));
        if (isSingleLine) {
          if (node.textAutoResize === "WIDTH_AND_HEIGHT" && horiz === "left") {
            const wIdx = styles.indexOf(`width:${width}px`);
            if (wIdx >= 0) styles.splice(wIdx, 1, `min-width:${width}px`, "width:auto");
          }
          styles.push("white-space:nowrap", "overflow:visible");
        } else {
          styles.push("white-space:pre-wrap", "word-break:break-word");
        }
        if (vert === "CENTER" || vert === "BOTTOM") {
          hasFlexAlign = true;
          styles.push(
            "display:flex",
            `align-items:${vert === "CENTER" ? "center" : "flex-end"}`,
            `justify-content:${horiz === "center" ? "center" : horiz === "right" ? "flex-end" : "flex-start"}`,
          );
        }
      }
      styles.push("margin:0", "padding:0");
      let innerTextHtml = node.textRuns?.length
        ? node.textRuns.map(renderTextRunHtml).join("")
        : escapeHtml(chars);
      if (hasFlexAlign && node.textRuns?.length) {
        innerTextHtml = `<span>${innerTextHtml}</span>`;
      }
      return `<p ${attrs.join(" ")} style="${escapeAttr(styles.join(";"))}">${innerTextHtml}</p>`;
    }

    // Container / Frame / Card / Button / Rectangle / Ellipse
    const hasImageFill = Boolean(node.fills?.some((f) => f.type === "IMAGE" && f.imageHash));
    let fillContentHtml = "";
    if (hasImageFill && node.fills) {
      fillContentHtml = renderOrderedImageFillStack({
        fills: node.fills,
        width,
        height,
        nodeName: node.name,
        assetFileByHash,
        hasChildren: childNodes.length > 0,
        styles,
      });
    } else {
      const paintResult = paintCssBackground(node.fills, width, height);
      if (paintResult.bg) styles.push(`background:${paintResult.bg}`);
      if (paintResult.bgBlendModes?.length) {
        styles.push(`background-blend-mode:${paintResult.bgBlendModes.join(", ")}`);
      }
    }

    const stroke = node.strokes?.find((s) => s.color);
    const shadowParts: string[] = [];
    if (stroke?.color) {
      const strokeCssColor = cssColor(stroke.color, stroke.opacity);
      const lineStyle = node.dashPattern?.length ? "dashed" : "solid";
      const bw = node.borderWeights;
      if (bw && !(bw[0] === bw[1] && bw[1] === bw[2] && bw[2] === bw[3])) {
        if (bw[0] > 0) styles.push(`border-top:${bw[0]}px ${lineStyle} ${strokeCssColor}`);
        if (bw[1] > 0) styles.push(`border-right:${bw[1]}px ${lineStyle} ${strokeCssColor}`);
        if (bw[2] > 0) styles.push(`border-bottom:${bw[2]}px ${lineStyle} ${strokeCssColor}`);
        if (bw[3] > 0) styles.push(`border-left:${bw[3]}px ${lineStyle} ${strokeCssColor}`);
      } else {
        const w = bw ? bw[0] : (node.strokeWeight ?? 1);
        if (w > 0) {
          if (node.strokeAlign === "OUTSIDE" && !node.dashPattern?.length) {
            shadowParts.push(`0 0 0 ${w}px ${strokeCssColor}`);
          } else {
            styles.push(`border:${w}px ${lineStyle} ${strokeCssColor}`);
          }
        }
      }
    }

    if (node.type === "ELLIPSE") {
      styles.push("border-radius:9999px");
    } else if (node.cornerRadii) {
      styles.push(`border-radius:${node.cornerRadii.map((v) => `${v}px`).join(" ")}`);
    } else if (node.cornerRadius && node.cornerRadius > 0) {
      styles.push(`border-radius:${node.cornerRadius}px`);
    }

    if (node.shadows?.length) {
      for (const s of node.shadows) {
        const prefix = s.type === "INNER_SHADOW" ? "inset " : "";
        shadowParts.push(
          `${prefix}${s.offsetX}px ${s.offsetY}px ${s.radius}px ${s.spread}px ${cssColor(s.color)}`,
        );
      }
    }
    if (shadowParts.length > 0) {
      styles.push(`box-shadow:${shadowParts.join(", ")}`);
    }

    // Preserve Figma PASS_THROUGH blend modes (e.g. luminosity grayscale logos) through transparent
    // AutoLayout frames when children stay within bounds, because `overflow:clip` creates a CSS
    // stacking/isolation boundary in some engines.
    const preservePassThroughBlend =
      node.clipsContent &&
      !node.fills?.length &&
      node.blendMode !== "NORMAL" &&
      hasBlendedDescendant(node.id) &&
      childNodes.every((c) => {
        if (!c.box) return true;
        const b = transformedBoxBounds(resolveNodeLocalMatrix(c, node), c.box.w, c.box.h);
        return b.minX >= -1 && b.minY >= -1 && b.maxX <= width + 1 && b.maxY <= height + 1;
      });
    if (node.clipsContent && !preservePassThroughBlend) {
      styles.push("overflow:clip");
    }

    const childrenHtml = childNodes.length > 0 ? renderChildList(childNodes, node) : "";

    return `<div ${attrs.join(" ")} style="${escapeAttr(styles.join(";"))}">${fillContentHtml}${childrenHtml}</div>`;
  };

  const rootsHtml = rootNodes.map((root) => renderNode(root, undefined, true)).join("\n");
  const fontFamilies = collectGoogleFontFamilies(nodes);
  const fontsLink = buildGoogleFontsLinkTag(fontFamilies);

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${rawWidth}" />
  <title>${escapeHtml(label)}</title>
  ${fontsLink}
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: transparent; }
    body { width: ${rawWidth}px; height: ${rawHeight}px; overflow: hidden; }
    .figma-canvas { position: relative; width: ${rawWidth}px; height: ${rawHeight}px; overflow: hidden; }
  </style>
</head>
<body data-figma-render="offline-kiwi-hybrid">
  <div class="figma-canvas">
${rootsHtml}
  </div>
</body>
</html>
`;

  return { html, frameSize };
}
