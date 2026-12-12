export interface ParsedFigmaClipboardPayload {
  readonly bufferBase64: string;
  readonly meta?: Record<string, unknown> | undefined;
  readonly fileKey?: string | undefined;
  /** First selected node id (`3463:17150`) parsed from Figma's `selectedNodeData`. */
  readonly nodeId?: string | undefined;
  readonly pasteID?: number | undefined;
  readonly dataType?: string | undefined;
}

export interface ParsedFigmaShareUrl {
  readonly valid: true;
  readonly kind: "design" | "file" | "board" | "slides" | "proto" | "make";
  readonly fileKey: string;
  readonly nodeId?: string | undefined;
  readonly normalizedUrl: string;
}

const FIGMA_META_COMMENT_RE =
  /(?:<!--|&lt;!--)\s*\(figmeta\)([A-Za-z0-9+/=\s]+?)(?:\(\/figmeta\))?\s*(?:-->|--&gt;)/i;
const FIGMA_BUFFER_COMMENT_RE =
  /(?:<!--|&lt;!--)\s*\(figma\)([A-Za-z0-9+/=\s]+?)(?:\(\/figma\))?\s*(?:-->|--&gt;)/i;
const DATA_BUFFER_ATTR_RE = /\bdata-buffer\s*=\s*(?:"([A-Za-z0-9+/=\s]+)"|'([A-Za-z0-9+/=\s]+)')/i;
const DATA_META_ATTR_RE = /\bdata-metadata\s*=\s*(?:"([A-Za-z0-9+/=\s]+)"|'([A-Za-z0-9+/=\s]+)')/i;

const FIGMA_NODE_ID_RE = /^\s*(\d+)[:-](\d+)/;

/**
 * Normalizes a Figma node id from any of its surface forms into the REST form `12:34`:
 * URL style `12-34`, URL-encoded `12%3A34`, or clipboard `selectedNodeData` (`12:34|4|0|0`).
 * Only the first node is returned when several are listed.
 */
export function normalizeFigmaNodeId(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  const match = FIGMA_NODE_ID_RE.exec(value);
  return match?.[1] && match[2] ? `${match[1]}:${match[2]}` : undefined;
}

function normalizeBase64(raw: string): string {
  return raw.replace(/\s+/g, "").trim();
}

function isPlausibleBase64(b64: string): boolean {
  if (!b64 || b64.length < 8) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(b64);
}

function decodeBase64Utf8(b64: string): string | null {
  try {
    const clean = normalizeBase64(b64);
    if (!clean) return null;
    if (typeof globalThis.atob === "function") {
      const binary = globalThis.atob(clean);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts Figma's native clipboard payload (`<!--(figma)...-->` Kiwi binary base64
 * and optional `<!--(figmeta)...-->` JSON metadata) from `text/html` clipboard content.
 */
export function extractFigmaClipboardPayload(html: string): ParsedFigmaClipboardPayload | null {
  if (!html || typeof html !== "string") return null;
  const commentBuf = FIGMA_BUFFER_COMMENT_RE.exec(html)?.[1];
  const attrBufMatch = DATA_BUFFER_ATTR_RE.exec(html);
  const attrBuf = attrBufMatch?.[1] ?? attrBufMatch?.[2];
  const rawBuffer = commentBuf ?? attrBuf;
  if (!rawBuffer) return null;

  const bufferBase64 = normalizeBase64(rawBuffer);
  if (!isPlausibleBase64(bufferBase64)) return null;

  let meta: Record<string, unknown> | undefined;
  let fileKey: string | undefined;
  let nodeId: string | undefined;
  let pasteID: number | undefined;
  let dataType: string | undefined;

  const commentMeta = FIGMA_META_COMMENT_RE.exec(html)?.[1];
  const attrMetaMatch = DATA_META_ATTR_RE.exec(html);
  const attrMeta = attrMetaMatch?.[1] ?? attrMetaMatch?.[2];
  const rawMeta = commentMeta ?? attrMeta;
  if (rawMeta) {
    const decodedJson = decodeBase64Utf8(rawMeta);
    if (decodedJson) {
      try {
        const parsed = JSON.parse(decodedJson) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          meta = parsed as Record<string, unknown>;
          if (typeof meta.fileKey === "string" && meta.fileKey.trim()) {
            fileKey = meta.fileKey.trim();
          }
          nodeId = normalizeFigmaNodeId(meta.selectedNodeData);
          if (typeof meta.pasteID === "number" && Number.isFinite(meta.pasteID)) {
            pasteID = meta.pasteID;
          }
          if (typeof meta.dataType === "string" && meta.dataType.trim()) {
            dataType = meta.dataType.trim();
          }
        }
      } catch {
        // Ignore malformed metadata JSON while keeping valid Kiwi buffer.
      }
    }
  }

  return {
    bufferBase64,
    ...(meta ? { meta } : {}),
    ...(fileKey ? { fileKey } : {}),
    ...(nodeId ? { nodeId } : {}),
    ...(pasteID !== undefined ? { pasteID } : {}),
    ...(dataType ? { dataType } : {}),
  };
}

/**
 * Parses a pasted single-line Figma share URL (`/design|file|board|slides|proto|make/<key>`).
 */
export function parseFigmaShareUrl(rawText: string): ParsedFigmaShareUrl | null {
  if (!rawText || typeof rawText !== "string") return null;
  const trimmed = rawText.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^(?:https?:\/\/)?(?:www\.)?figma\.com\//i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (!/^(?:www\.)?figma\.com$/i.test(parsed.hostname)) return null;
  const match = /^\/(design|file|board|slides|proto|make)\/([a-zA-Z0-9]+)/i.exec(parsed.pathname);
  if (!match?.[1] || !match?.[2]) return null;

  const kind = match[1].toLowerCase() as ParsedFigmaShareUrl["kind"];
  const fileKey = match[2];
  const nodeId = normalizeFigmaNodeId(parsed.searchParams.get("node-id"));

  return {
    valid: true,
    kind,
    fileKey,
    ...(nodeId ? { nodeId } : {}),
    normalizedUrl: parsed.toString(),
  };
}
