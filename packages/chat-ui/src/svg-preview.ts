const SVG_FENCE_LANGUAGES = new Set(["svg", "xml+svg", "image/svg+xml", "diagram", "svg-diagram"]);
const DIAGRAM_FENCE_LANGUAGES = new Set(["diagram", "svg-diagram"]);
const MIN_PREVIEWABLE_LENGTH = 20;
const SVG_DOCUMENT_RE = /<svg\b[^>]*>[\s\S]*<\/svg>/i;
const SVG_OPEN_TAG_RE = /<svg\b([^>]*)>/i;
const DIAGRAM_ATTR_RE = /\bdata-diagram(?:\s*=|\b)/i;
const SCRIPT_TAG_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>|<script\b[^>]*\/>/gi;
const FOREIGN_OBJECT_RE =
  /<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject\s*>|<foreignObject\b[^>]*\/>/gi;
const EVENT_HANDLER_ATTR_RE =
  /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const UNSAFE_URL_ATTR_RE =
  /(\s+(?:xlink:)?(?:href|src)\s*=\s*)(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi;

/** Returns true when a fenced code block language tag denotes an SVG document. */
export function isSvgPreviewFence(language: string): boolean {
  return SVG_FENCE_LANGUAGES.has(language.trim().toLowerCase());
}

/** Returns true when a fenced code block explicitly targets the minimal architecture diagram renderer. */
export function isSvgDiagramFence(language: string): boolean {
  return DIAGRAM_FENCE_LANGUAGES.has(language.trim().toLowerCase());
}

/**
 * Returns true when an SVG represents a clean architecture/flow diagram rather than a standalone
 * icon or illustration, so the chat UI can render it borderless with hover-only controls.
 */
export function isDiagramSvgDocument(source: string, language = ""): boolean {
  if (isSvgDiagramFence(language)) return true;
  const openAttrs = SVG_OPEN_TAG_RE.exec(source)?.[1] ?? "";
  if (DIAGRAM_ATTR_RE.test(openAttrs)) return true;
  const { width } = parseSvgDimensions(source);
  if (width < 480) return false;
  const textCount = (source.match(/<text\b/gi) ?? []).length;
  if (textCount < 3) return false;
  const hasConnectors =
    /<marker\b/i.test(source) ||
    /\bmarker-end\s*=/i.test(source) ||
    ((source.match(/<(?:rect|polygon)\b/gi) ?? []).length >= 3 &&
      (source.match(/<(?:path|line|polyline)\b/gi) ?? []).length >= 2);
  return hasConnectors;
}

/** Returns true when fenced SVG source looks like a complete `<svg>...</svg>` document. */
export function isPreviewableSvgDocument(source: string): boolean {
  const trimmed = source.trim();
  if (trimmed.length < MIN_PREVIEWABLE_LENGTH) return false;
  return SVG_DOCUMENT_RE.test(trimmed);
}

/**
 * Normalizes and sanitizes an SVG document so it renders reliably inside `<img>` and export helpers:
 * - strips optional XML/DOCTYPE prolog and trailing non-SVG text
 * - strips `<script>`, `<foreignObject>`, inline `on*` handlers, and unsafe `javascript:` URLs
 * - injects `xmlns="http://www.w3.org/2000/svg"` when missing
 */
export function normalizeAndSanitizeSvg(source: string): string | null {
  const match = SVG_DOCUMENT_RE.exec(source);
  if (!match) return null;
  let svg = match[0]
    .replace(SCRIPT_TAG_RE, "")
    .replace(FOREIGN_OBJECT_RE, "")
    .replace(EVENT_HANDLER_ATTR_RE, "")
    .replace(UNSAFE_URL_ATTR_RE, '$1""');

  const openMatch = SVG_OPEN_TAG_RE.exec(svg);
  if (!openMatch) return null;
  const attrs = openMatch[1] ?? "";
  if (!/\bxmlns\s*=/i.test(attrs)) {
    svg = svg.replace(SVG_OPEN_TAG_RE, `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>`);
  }
  return svg;
}

/** Builds a UTF-8 `data:image/svg+xml` URL for safe rendering inside an `<img>` element. */
export function buildSvgImageDataUrl(source: string): string | null {
  const sanitized = normalizeAndSanitizeSvg(source);
  if (!sanitized) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitized)}`;
}

/** Extracts display/export dimensions from `<svg width/height/viewBox>`, falling back to 512x512. */
export function parseSvgDimensions(source: string): { width: number; height: number } {
  const open = SVG_OPEN_TAG_RE.exec(source)?.[1] ?? "";
  const parseNumericAttr = (name: string): number | undefined => {
    const match = new RegExp(`\\b${name}\\s*=\\s*["']?([0-9.]+)(?:px)?["']?`, "i").exec(open);
    if (!match?.[1]) return undefined;
    const value = Number(match[1]);
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };

  let width = parseNumericAttr("width");
  let height = parseNumericAttr("height");

  if (!width || !height) {
    const viewBoxMatch =
      /\bviewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["']/i.exec(open);
    const vbWidth = viewBoxMatch?.[1] ? Number(viewBoxMatch[1]) : undefined;
    const vbHeight = viewBoxMatch?.[2] ? Number(viewBoxMatch[2]) : undefined;
    if (vbWidth && Number.isFinite(vbWidth) && vbWidth > 0 && vbHeight && Number.isFinite(vbHeight) && vbHeight > 0) {
      if (!width && !height) {
        width = vbWidth;
        height = vbHeight;
      } else if (width && !height) {
        height = Math.round((width * vbHeight) / vbWidth);
      } else if (height && !width) {
        width = Math.round((height * vbWidth) / vbHeight);
      }
    }
  }

  return {
    width: Math.max(16, Math.min(2048, Math.round(width ?? 512))),
    height: Math.max(16, Math.min(2048, Math.round(height ?? 512))),
  };
}

/** Rasterizes sanitized SVG source to a PNG Blob in the browser for quick export. */
export async function svgToPngBlob(
  source: string,
  scale = 2,
  background?: string,
): Promise<Blob | null> {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const dataUrl = buildSvgImageDataUrl(source);
  if (!dataUrl) return null;

  const { width, height } = parseSvgDimensions(source);
  const clampedScale = Math.max(1, Math.min(4, scale));
  const targetWidth = Math.min(4096, Math.max(1, Math.round(width * clampedScale)));
  const targetHeight = Math.min(4096, Math.max(1, Math.round(height * clampedScale)));

  const image = new Image();
  const loaded = await new Promise<boolean>((resolve) => {
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = dataUrl;
  });
  if (!loaded) return null;

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }
  ctx.drawImage(image, 0, 0, targetWidth, targetHeight);
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
}
