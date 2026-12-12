import type { FigBlobInput } from "./fig-schema";

const FIGMA_MAX_IMAGE_DIM = 4096;

function leftRotate(n: number, bits: number): number {
  return ((n << bits) | (n >>> (32 - bits))) >>> 0;
}

/** Deterministic 20-byte SHA-1 (works synchronously in both browser and non-HTTPS test realms). */
export function sha1Bytes(input: Uint8Array): Uint8Array {
  const ml = input.length * 8;
  const withOneLen = input.length + 1;
  const padZeroLen = (56 - (withOneLen % 64) + 64) % 64;
  const totalLen = withOneLen + padZeroLen + 8;
  const msg = new Uint8Array(totalLen);
  msg.set(input, 0);
  msg[input.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(totalLen - 8, Math.floor(ml / 0x1_0000_0000), false);
  view.setUint32(totalLen - 4, ml >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i += 1) {
      w[i] = leftRotate(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (leftRotate(a, 5) + f + e + k + w[i]!) >>> 0;
      e = d;
      d = c;
      c = leftRotate(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const digest = new Uint8Array(20);
  const outView = new DataView(digest.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return digest;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export class FigmaBlobTable {
  private readonly blobs: FigBlobInput[] = [];
  private readonly byKey = new Map<string, number>();

  add(bytes: Uint8Array): { index: number; hash: Uint8Array } {
    const hash = sha1Bytes(bytes);
    const key = bytesToHex(hash);
    const existing = this.byKey.get(key);
    if (existing !== undefined) {
      return { index: existing, hash };
    }
    const index = this.blobs.length;
    this.blobs.push({ bytes });
    this.byKey.set(key, index);
    return { index, hash };
  }

  getBlobs(): readonly FigBlobInput[] {
    return this.blobs;
  }
}

export interface RegisteredFigmaImage {
  readonly hash: number[];
  readonly dataBlob: number;
  readonly width: number;
  readonly height: number;
}

export interface FigmaImageLoadOptions {
  readonly baseUrl?: string;
  readonly apiBaseUrl?: string;
  readonly fetcher?: typeof fetch;
  readonly blobTable: FigmaBlobTable;
  readonly cache?: Map<string, Promise<RegisteredFigmaImage | null>>;
}

function isPngOrJpegBytes(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

function resolveImageUrl(rawSrc: string, baseUrl?: string): string {
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
    return trimmed;
  }
  try {
    return baseUrl ? new URL(trimmed, baseUrl).toString() : trimmed;
  } catch {
    return trimmed;
  }
}

async function fetchImageBytesWithProxyFallback(
  resolvedUrl: string,
  options: FigmaImageLoadOptions,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const fetcher = options.fetcher ?? fetch;
  const tryFetch = async (url: string, withCredentials: boolean) => {
    const res = await fetcher(url, {
      ...(withCredentials ? { credentials: "include" as const } : {}),
    });
    if (!res.ok) return null;
    const arr = new Uint8Array(await res.arrayBuffer());
    const mimeType = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "";
    return { bytes: arr, mimeType };
  };

  if (resolvedUrl.startsWith("data:") || resolvedUrl.startsWith("blob:")) {
    try {
      return await tryFetch(resolvedUrl, false);
    } catch {
      return null;
    }
  }

  const isSameOrigin =
    typeof globalThis.location !== "undefined" &&
    Boolean(globalThis.location.origin) &&
    resolvedUrl.startsWith(globalThis.location.origin);

  try {
    const direct = await tryFetch(resolvedUrl, isSameOrigin);
    if (direct && direct.bytes.byteLength > 0) return direct;
  } catch {
    /* Fall through to backend image proxy for cross-origin URLs without CORS. */
  }

  if (/^https?:\/\//i.test(resolvedUrl)) {
    const apiBase = (options.apiBaseUrl ?? "").replace(/\/+$/, "");
    const proxyUrl = `${apiBase}/api/loom/figma/image-proxy?url=${encodeURIComponent(resolvedUrl)}`;
    try {
      const proxied = await tryFetch(proxyUrl, true);
      if (proxied && proxied.bytes.byteLength > 0) return proxied;
    } catch {
      return null;
    }
  }
  return null;
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1]!;
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (offset + 2 > bytes.length) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 7 <= bytes.length) {
      return {
        height: view.getUint16(offset + 3, false),
        width: view.getUint16(offset + 5, false),
      };
    }
    offset += segLen;
  }
  return null;
}

function decodeImageElementFromBlob(blob: Blob): Promise<HTMLImageElement | null> {
  if (
    typeof Image === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), 2500);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = objectUrl;
  });
}

async function normalizeImageBytesForFigma(
  bytes: Uint8Array,
  mimeType: string,
  fallbackDims?: { width: number; height: number },
  cssFilter?: string,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const nativeType = isPngOrJpegBytes(bytes);
  const headerDims =
    nativeType === "image/png"
      ? readPngDimensions(bytes)
      : nativeType === "image/jpeg"
        ? readJpegDimensions(bytes)
        : null;

  const maxTargetDim = fallbackDims
    ? Math.min(
        FIGMA_MAX_IMAGE_DIM,
        Math.max(1200, Math.ceil(Math.max(fallbackDims.width, fallbackDims.height) * 2.5)),
      )
    : FIGMA_MAX_IMAGE_DIM;

  if (
    !cssFilter &&
    nativeType &&
    headerDims &&
    headerDims.width <= maxTargetDim &&
    headerDims.height <= maxTargetDim &&
    bytes.byteLength <= 1_500_000
  ) {
    return { bytes, width: headerDims.width, height: headerDims.height };
  }

  const effectiveMime = nativeType ?? (mimeType || "image/png");
  const blob = new Blob([new Uint8Array(bytes).buffer], { type: effectiveMime });
  const img = await decodeImageElementFromBlob(blob);
  const naturalWidth = img?.naturalWidth || headerDims?.width || fallbackDims?.width || 100;
  const naturalHeight = img?.naturalHeight || headerDims?.height || fallbackDims?.height || 100;

  const needsDownscale = naturalWidth > maxTargetDim || naturalHeight > maxTargetDim;
  const needsTranscode = nativeType === null || Boolean(cssFilter);

  if (!needsDownscale && !needsTranscode) {
    return { bytes, width: naturalWidth, height: naturalHeight };
  }

  if (!img || typeof document === "undefined") {
    return nativeType ? { bytes, width: naturalWidth, height: naturalHeight } : null;
  }

  const scale = needsDownscale
    ? Math.min(1, maxTargetDim / Math.max(naturalWidth, naturalHeight, 1))
    : 1;
  const targetW = Math.max(1, Math.round(naturalWidth * scale));
  const targetH = Math.max(1, Math.round(naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return nativeType ? { bytes, width: naturalWidth, height: naturalHeight } : null;

  if (cssFilter) {
    ctx.filter = cssFilter;
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const outMime = nativeType === "image/jpeg" ? "image/jpeg" : "image/png";
  const outBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, outMime, outMime === "image/jpeg" ? 0.9 : undefined),
  );
  if (!outBlob) return nativeType ? { bytes, width: naturalWidth, height: naturalHeight } : null;
  return {
    bytes: new Uint8Array(await outBlob.arrayBuffer()),
    width: targetW,
    height: targetH,
  };
}

export async function loadAndRegisterFigmaImage(
  rawSrc: string,
  options: FigmaImageLoadOptions,
  fallbackDims?: { width: number; height: number },
  cssFilter?: string,
): Promise<RegisteredFigmaImage | null> {
  const resolved = resolveImageUrl(rawSrc, options.baseUrl);
  if (!resolved) return null;
  const cacheKey = cssFilter ? `${resolved}::filter=${cssFilter}` : resolved;
  const cache = options.cache;
  if (cache?.has(cacheKey)) {
    return cache.get(cacheKey)!;
  }

  const work = (async (): Promise<RegisteredFigmaImage | null> => {
    const fetched = await fetchImageBytesWithProxyFallback(resolved, options);
    if (!fetched) return null;
    const normalized = await normalizeImageBytesForFigma(
      fetched.bytes,
      fetched.mimeType,
      fallbackDims,
      cssFilter,
    );
    if (!normalized) return null;
    const { index, hash } = options.blobTable.add(normalized.bytes);
    return {
      hash: Array.from(hash),
      dataBlob: index,
      width: normalized.width,
      height: normalized.height,
    };
  })();

  if (cache) cache.set(cacheKey, work);
  return work;
}

/**
 * Samples a canvas onto a tiny 16x16 2D scratch buffer to detect:
 *  - completely empty/transparent canvases (all alpha === 0)
 *  - cleared WebGL/WebGPU buffers (`preserveDrawingBuffer: false` with `alpha: false` reads back
 *    as solid opaque `#000000` black, which would otherwise paint a black backdrop under the page).
 * Per the HTML Canvas spec, calling `getContext("2d")` on a canvas that already holds a WebGL
 * context deterministically returns `null`, distinguishing unpreserved WebGL from real 2D art.
 */
function isBlankOrClearedWebGlCanvas(canvasEl: HTMLCanvasElement): boolean {
  try {
    const probe = document.createElement("canvas");
    probe.width = 16;
    probe.height = 16;
    const probeCtx = probe.getContext("2d");
    if (!probeCtx) return false;
    probeCtx.clearRect(0, 0, 16, 16);
    probeCtx.drawImage(canvasEl, 0, 0, 16, 16);
    const { data } = probeCtx.getImageData(0, 0, 16, 16);
    let allTransparent = true;
    let allOpaqueBlack = true;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const a = data[i + 3]!;
      if (a > 0) allTransparent = false;
      if (r > 0 || g > 0 || b > 0 || a < 255) allOpaqueBlack = false;
      if (!allTransparent && !allOpaqueBlack) return false;
    }
    if (allTransparent) return true;
    if (allOpaqueBlack) {
      const is2d = canvasEl.getContext("2d") !== null;
      if (!is2d) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function rasterizeCanvasElementForFigma(
  canvasEl: HTMLCanvasElement,
  blobTable: FigmaBlobTable,
): Promise<RegisteredFigmaImage | null> {
  if (typeof document === "undefined" || canvasEl.width === 0 || canvasEl.height === 0) {
    return null;
  }
  if (isBlankOrClearedWebGlCanvas(canvasEl)) {
    return null;
  }
  const scale = Math.min(1, FIGMA_MAX_IMAGE_DIM / Math.max(canvasEl.width, canvasEl.height, 1));
  const targetW = Math.max(1, Math.round(canvasEl.width * scale));
  const targetH = Math.max(1, Math.round(canvasEl.height * scale));
  let sourceCanvas = canvasEl;
  if (scale < 1) {
    const downscaled = document.createElement("canvas");
    downscaled.width = targetW;
    downscaled.height = targetH;
    const ctx = downscaled.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvasEl, 0, 0, targetW, targetH);
    sourceCanvas = downscaled;
  }
  try {
    const blob = await new Promise<Blob | null>((resolve) =>
      sourceCanvas.toBlob(resolve, "image/png"),
    );
    if (!blob) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const { index, hash } = blobTable.add(bytes);
    return {
      hash: Array.from(hash),
      dataBlob: index,
      width: targetW,
      height: targetH,
    };
  } catch {
    return null;
  }
}

async function uint8ToDataUrl(bytes: Uint8Array, mimeType: string): Promise<string> {
  const blob = new Blob([new Uint8Array(bytes).buffer], { type: mimeType || "image/png" });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
}

export async function rasterizeComplexSvgForFigma(
  svgEl: Element,
  box: { width: number; height: number },
  options: FigmaImageLoadOptions,
): Promise<RegisteredFigmaImage | null> {
  if (typeof document === "undefined" || box.width <= 0 || box.height <= 0) {
    return null;
  }
  const clone = svgEl.cloneNode(true) as Element;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(box.width));
  clone.setAttribute("height", String(box.height));

  // Inline any external <image href> so offscreen SVG rasterization does not taint <canvas>.
  const nestedImages = Array.from(clone.querySelectorAll("image"));
  await Promise.all(
    nestedImages.map(async (imgNode) => {
      const href = imgNode.getAttribute("href") || imgNode.getAttribute("xlink:href") || "";
      if (!href || href.startsWith("data:")) return;
      const resolved = resolveImageUrl(href, options.baseUrl);
      const fetched = await fetchImageBytesWithProxyFallback(resolved, options);
      if (!fetched) return;
      const normalized = await normalizeImageBytesForFigma(fetched.bytes, fetched.mimeType);
      if (!normalized) return;
      const dataUrl = await uint8ToDataUrl(normalized.bytes, "image/png");
      imgNode.setAttribute("href", dataUrl);
      imgNode.removeAttribute("xlink:href");
    }),
  );

  // Resolve CSS color currentColor if inherited on the SVG root.
  const ownerView = svgEl.ownerDocument?.defaultView;
  if (ownerView && !clone.getAttribute("color")) {
    const computedColor = ownerView.getComputedStyle(svgEl).color;
    if (computedColor) clone.setAttribute("color", computedColor);
  }

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
  const img = await decodeImageElementFromBlob(svgBlob);
  if (!img) return null;

  const dpr = Math.min(2, FIGMA_MAX_IMAGE_DIM / Math.max(box.width, box.height, 1));
  const pixelW = Math.max(1, Math.round(box.width * dpr));
  const pixelH = Math.max(1, Math.round(box.height * dpr));
  const canvas = document.createElement("canvas");
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, pixelW, pixelH);
    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!outBlob) return null;
    const bytes = new Uint8Array(await outBlob.arrayBuffer());
    const { index, hash } = options.blobTable.add(bytes);
    return {
      hash: Array.from(hash),
      dataBlob: index,
      width: pixelW,
      height: pixelH,
    };
  } catch {
    return null;
  }
}
