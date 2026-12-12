/**
 * Official Figma REST renderer (Tier 1 of Figma paste fidelity).
 *
 * With a user's Personal Access Token we ask Figma itself to render the selected node as SVG
 * (`GET /v1/images`) and read the resolved node tree (`GET /v1/files/:key/nodes`). The SVG is
 * Figma's own rasterizer output, so the canvas card matches the design file exactly; the node
 * tree feeds `tree.json`, tokens and DESIGN.md. Every failure is reported as a typed error so the
 * caller can fall back to the offline fig-kiwi decoder without failing the paste.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  FigAutoLayout,
  FigDecodedNode,
  FigDecodedShadow,
  FigDecodeResult,
  FigExtractedPaint,
  FigPaintColor,
} from "./fig-types.js";

const FIGMA_API_BASE = "https://api.figma.com";
const REQUEST_TIMEOUT_MS = 20_000;
const SVG_DOWNLOAD_TIMEOUT_MS = 45_000;
const MAX_SVG_BYTES = 60 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_REST_NODES = 16_000;
const CACHE_VERSION = 1;
const TOP_LEVEL_TYPES = new Set(["FRAME", "SECTION", "COMPONENT", "COMPONENT_SET", "GROUP"]);

export type FigmaFetch = (input: string, init?: RequestInit) => Promise<Response>;

export class FigmaRestError extends Error {
  readonly status: number;
  readonly code:
    | "unauthorized"
    | "forbidden"
    | "not_found"
    | "rate_limited"
    | "network"
    | "bad_response";
  constructor(status: number, message: string) {
    super(message);
    this.name = "FigmaRestError";
    this.status = status;
    this.code =
      status === 401
        ? "unauthorized"
        : status === 403
          ? "forbidden"
          : status === 404
            ? "not_found"
            : status === 429
              ? "rate_limited"
              : status === 0
                ? "network"
                : "bad_response";
  }
}

export type FigmaTokenVerification =
  | { ok: true; id: string; handle: string; email?: string | undefined; accountLabel: string }
  | { ok: false; status: number; error: string };

export interface OfficialFigmaSnapshot {
  readonly fileKey: string;
  readonly nodeId: string;
  readonly fileName: string;
  readonly nodeName: string;
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly decoded: FigDecodeResult;
  readonly lastModified?: string | undefined;
  readonly fromCache: boolean;
}

export function maskFigmaToken(token: string): string {
  const clean = token.trim();
  if (clean.length <= 8) return "••••";
  return `${clean.slice(0, 5)}••••${clean.slice(-4)}`;
}

export function looksLikeFigmaToken(token: string): boolean {
  const clean = token.trim();
  return clean.length >= 20 && clean.length <= 256 && !/\s/.test(clean);
}

function extractFigmaErrorMessage(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as { err?: unknown; message?: unknown };
    const msg =
      typeof parsed.err === "string"
        ? parsed.err
        : typeof parsed.message === "string"
          ? parsed.message
          : "";
    if (msg.trim()) return msg.replace(/\s+/g, " ").trim().slice(0, 160);
  } catch {
    // Plain-text body fallback below.
  }
  return trimmed.replace(/\s+/g, " ").slice(0, 160);
}

function describeStatus(status: number, body: string): string {
  const detail = extractFigmaErrorMessage(body);
  if (status === 401 || status === 403) {
    return detail
      ? `Figma rejected the token (${detail}). Check account access and file_content:read scope.`
      : "Figma rejected the token. Check that it is valid and can read this file.";
  }
  if (status === 404) {
    return detail
      ? `Figma could not find this file or node (${detail}). Check the link and access.`
      : "Figma could not find this file or node. Check the link and access.";
  }
  if (status === 429) return "Figma API rate limit reached. Try again later.";
  return `Figma API returned ${status}${detail ? `: ${detail}` : ""}`;
}

async function figmaJson<T>(
  fetchImpl: FigmaFetch,
  token: string,
  apiPath: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(`${FIGMA_API_BASE}${apiPath}`, {
      headers: { "X-Figma-Token": token.trim() },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new FigmaRestError(
      0,
      `Could not reach Figma: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new FigmaRestError(res.status, describeStatus(res.status, body));
  }
  return (await res.json()) as T;
}

/** Validates a Personal Access Token against `GET /v1/me` before anything is saved. */
export async function verifyFigmaPersonalAccessToken(
  token: string,
  fetchImpl: FigmaFetch = fetch,
): Promise<FigmaTokenVerification> {
  if (!looksLikeFigmaToken(token)) {
    return { ok: false, status: 400, error: "This does not look like a Figma access token." };
  }
  try {
    const me = await figmaJson<{ id?: string; handle?: string; email?: string }>(
      fetchImpl,
      token,
      "/v1/me",
      10_000,
    );
    const handle = (me.handle ?? "").trim() || "Figma user";
    const email = me.email?.trim() || undefined;
    return {
      ok: true,
      id: String(me.id ?? ""),
      handle,
      ...(email ? { email } : {}),
      accountLabel: email ? `${handle} (${email})` : handle,
    };
  } catch (error) {
    if (error instanceof FigmaRestError) {
      return { ok: false, status: error.status, error: error.message };
    }
    return { ok: false, status: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

// ---------------------------------------------------------------------------
// REST node tree -> FigDecodedNode[]
// ---------------------------------------------------------------------------

type RestColor = { r?: number; g?: number; b?: number; a?: number };
type RestPaint = {
  type?: string;
  visible?: boolean;
  opacity?: number;
  color?: RestColor;
  blendMode?: string;
  scaleMode?: string;
  imageRef?: string;
  gradientStops?: Array<{ color?: RestColor; position?: number }>;
};
type RestEffect = {
  type?: string;
  visible?: boolean;
  color?: RestColor;
  offset?: { x?: number; y?: number };
  radius?: number;
  spread?: number;
};
export interface RestNode {
  id?: string;
  name?: string;
  type?: string;
  visible?: boolean;
  children?: RestNode[];
  absoluteBoundingBox?: { x?: number; y?: number; width?: number; height?: number } | null;
  fills?: RestPaint[];
  strokes?: RestPaint[];
  strokeWeight?: number;
  strokeAlign?: string;
  strokeDashes?: number[];
  individualStrokeWeights?: { top?: number; right?: number; bottom?: number; left?: number };
  cornerRadius?: number;
  rectangleCornerRadii?: number[];
  opacity?: number;
  blendMode?: string;
  clipsContent?: boolean;
  isMask?: boolean;
  characters?: string;
  style?: {
    fontFamily?: string;
    fontStyle?: string;
    fontWeight?: number;
    italic?: boolean;
    fontSize?: number;
    lineHeightPx?: number;
    letterSpacing?: number;
    textAlignHorizontal?: string;
    textAlignVertical?: string;
    textAutoResize?: string;
    textTruncation?: string;
    maxLines?: number;
  };
  layoutMode?: string;
  itemSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  primaryAxisSizingMode?: string;
  counterAxisSizingMode?: string;
  layoutWrap?: string;
  effects?: RestEffect[];
  componentId?: string;
}

function toColor(c: RestColor | undefined): FigPaintColor | undefined {
  if (!c) return undefined;
  return { r: c.r ?? 0, g: c.g ?? 0, b: c.b ?? 0, a: c.a ?? 1 };
}

function toPaints(list: RestPaint[] | undefined): FigExtractedPaint[] | undefined {
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const out: FigExtractedPaint[] = [];
  for (const p of list) {
    if (!p || p.visible === false || !p.type) continue;
    const color = toColor(p.color);
    const stops = p.gradientStops
      ?.map((s) => {
        const sc = toColor(s.color);
        return sc ? { color: sc, position: s.position ?? 0 } : null;
      })
      .filter((s): s is { color: FigPaintColor; position: number } => s !== null);
    out.push({
      type: p.type,
      ...(color ? { color } : {}),
      ...(typeof p.opacity === "number" ? { opacity: p.opacity } : {}),
      ...(p.blendMode && p.blendMode !== "NORMAL" ? { blendMode: p.blendMode } : {}),
      ...(p.imageRef ? { imageHash: p.imageRef } : {}),
      ...(p.scaleMode ? { imageScaleMode: p.scaleMode } : {}),
      ...(stops?.length ? { gradientStops: stops } : {}),
    });
  }
  return out.length ? out : undefined;
}

function weightToStyle(weight: number | undefined, italic: boolean | undefined): string {
  const names: Record<number, string> = {
    100: "Thin",
    200: "ExtraLight",
    300: "Light",
    400: "Regular",
    500: "Medium",
    600: "SemiBold",
    700: "Bold",
    800: "ExtraBold",
    900: "Black",
  };
  const base = names[Math.round((weight ?? 400) / 100) * 100] ?? "Regular";
  return italic ? `${base} Italic` : base;
}

function toAutoLayout(node: RestNode): FigAutoLayout | undefined {
  if (!node.layoutMode || node.layoutMode === "NONE") return undefined;
  return {
    mode: node.layoutMode,
    ...(typeof node.itemSpacing === "number" ? { spacing: node.itemSpacing } : {}),
    ...(typeof node.paddingTop === "number" ? { paddingTop: node.paddingTop } : {}),
    ...(typeof node.paddingRight === "number" ? { paddingRight: node.paddingRight } : {}),
    ...(typeof node.paddingBottom === "number" ? { paddingBottom: node.paddingBottom } : {}),
    ...(typeof node.paddingLeft === "number" ? { paddingLeft: node.paddingLeft } : {}),
    ...(node.primaryAxisAlignItems ? { primaryAxisAlign: node.primaryAxisAlignItems } : {}),
    ...(node.counterAxisAlignItems ? { counterAxisAlign: node.counterAxisAlignItems } : {}),
    ...(node.primaryAxisSizingMode ? { primarySizing: node.primaryAxisSizingMode } : {}),
    ...(node.counterAxisSizingMode ? { counterSizing: node.counterAxisSizingMode } : {}),
    ...(node.layoutWrap ? { wrap: node.layoutWrap } : {}),
  };
}

function toEffects(node: RestNode): {
  shadows?: FigDecodedShadow[];
  layerBlurPx?: number;
  backdropBlurPx?: number;
  effectsCount?: number;
} {
  const visible = (node.effects ?? []).filter((e) => e && e.visible !== false);
  if (!visible.length) return {};
  const shadows: FigDecodedShadow[] = [];
  let layerBlurPx: number | undefined;
  let backdropBlurPx: number | undefined;
  for (const e of visible) {
    if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") {
      shadows.push({
        type: e.type,
        color: toColor(e.color) ?? { r: 0, g: 0, b: 0, a: 0.25 },
        offsetX: e.offset?.x ?? 0,
        offsetY: e.offset?.y ?? 0,
        radius: e.radius ?? 0,
        spread: e.spread ?? 0,
      });
    } else if (e.type === "LAYER_BLUR") layerBlurPx = e.radius ?? 0;
    else if (e.type === "BACKGROUND_BLUR") backdropBlurPx = e.radius ?? 0;
  }
  return {
    ...(shadows.length ? { shadows } : {}),
    ...(layerBlurPx !== undefined ? { layerBlurPx } : {}),
    ...(backdropBlurPx !== undefined ? { backdropBlurPx } : {}),
    effectsCount: visible.length,
  };
}

/** Flattens Figma's official REST subtree into the same node shape the offline decoder emits. */
export function convertRestNodeTree(root: RestNode): FigDecodedNode[] {
  const out: FigDecodedNode[] = [];
  const originX = root.absoluteBoundingBox?.x ?? 0;
  const originY = root.absoluteBoundingBox?.y ?? 0;
  const visit = (node: RestNode, parentId: string | undefined) => {
    if (out.length >= MAX_REST_NODES || !node || node.visible === false) return;
    const id = node.id ?? `rest-${out.length}`;
    const bb = node.absoluteBoundingBox;
    const children = (node.children ?? []).filter((c) => c && c.visible !== false);
    const radii = node.rectangleCornerRadii;
    const style = node.style;
    const iw = node.individualStrokeWeights;
    const decodedNode: FigDecodedNode = {
      id,
      name: node.name ?? "",
      type: node.type ?? "FRAME",
      ...(parentId ? { parentId } : {}),
      ...(children.length ? { childrenIds: children.map((c, i) => c.id ?? `${id}-${i}`) } : {}),
      ...(bb && typeof bb.width === "number" && typeof bb.height === "number"
        ? {
            box: {
              x: Math.round(((bb.x ?? 0) - originX) * 100) / 100,
              y: Math.round(((bb.y ?? 0) - originY) * 100) / 100,
              w: Math.round(bb.width * 100) / 100,
              h: Math.round(bb.height * 100) / 100,
            },
          }
        : {}),
      ...(node.blendMode && node.blendMode !== "PASS_THROUGH" && node.blendMode !== "NORMAL"
        ? { blendMode: node.blendMode }
        : {}),
      ...(toPaints(node.fills) ? { fills: toPaints(node.fills) } : {}),
      ...(toPaints(node.strokes) ? { strokes: toPaints(node.strokes) } : {}),
      ...(typeof node.strokeWeight === "number" ? { strokeWeight: node.strokeWeight } : {}),
      ...(node.strokeAlign ? { strokeAlign: node.strokeAlign } : {}),
      ...(node.strokeDashes?.length ? { dashPattern: node.strokeDashes } : {}),
      ...(iw
        ? {
            borderWeights: [iw.top ?? 0, iw.right ?? 0, iw.bottom ?? 0, iw.left ?? 0] as [
              number,
              number,
              number,
              number,
            ],
          }
        : {}),
      ...(typeof node.cornerRadius === "number" ? { cornerRadius: node.cornerRadius } : {}),
      ...(Array.isArray(radii) && radii.length === 4
        ? {
            cornerRadii: [radii[0] ?? 0, radii[1] ?? 0, radii[2] ?? 0, radii[3] ?? 0] as [
              number,
              number,
              number,
              number,
            ],
          }
        : {}),
      ...(typeof node.opacity === "number" && node.opacity < 1 ? { opacity: node.opacity } : {}),
      ...(node.clipsContent ? { clipsContent: true } : {}),
      ...(node.isMask ? { isMask: true } : {}),
      ...(typeof node.characters === "string" ? { characters: node.characters } : {}),
      ...(style?.fontFamily
        ? {
            fontName: {
              family: style.fontFamily,
              style: style.fontStyle || weightToStyle(style.fontWeight, style.italic),
            },
          }
        : {}),
      ...(typeof style?.fontSize === "number" ? { fontSize: style.fontSize } : {}),
      ...(style?.textAlignHorizontal ? { textAlignHorizontal: style.textAlignHorizontal } : {}),
      ...(style?.textAlignVertical ? { textAlignVertical: style.textAlignVertical } : {}),
      ...(style?.textAutoResize ? { textAutoResize: style.textAutoResize } : {}),
      ...(style?.textTruncation ? { textTruncation: style.textTruncation } : {}),
      ...(typeof style?.maxLines === "number" ? { maxLines: style.maxLines } : {}),
      ...(typeof style?.lineHeightPx === "number" ? { lineHeightPx: style.lineHeightPx } : {}),
      ...(typeof style?.letterSpacing === "number" ? { letterSpacing: style.letterSpacing } : {}),
      ...(toAutoLayout(node) ? { autoLayout: toAutoLayout(node) } : {}),
      ...toEffects(node),
      ...(node.componentId ? { componentRef: node.componentId } : {}),
    };
    out.push(decodedNode);
    children.forEach((child, index) => {
      visit(child.id ? child : { ...child, id: `${id}-${index}` }, id);
    });
  };
  visit(root, undefined);
  return out;
}

function collectFonts(
  nodes: readonly FigDecodedNode[],
): Array<{ family: string; styles: string[] }> {
  const byFamily = new Map<string, Set<string>>();
  for (const n of nodes) {
    if (!n.fontName?.family) continue;
    const set = byFamily.get(n.fontName.family) ?? new Set<string>();
    set.add(n.fontName.style);
    byFamily.set(n.fontName.family, set);
  }
  return [...byFamily.entries()].map(([family, styles]) => ({
    family,
    styles: [...styles].sort(),
  }));
}

// ---------------------------------------------------------------------------
// SVG hygiene
// ---------------------------------------------------------------------------

/** Replaces remote `<image href="https://...">` references with data URIs so the SVG never expires. */
async function inlineRemoteSvgImages(svg: string, fetchImpl: FigmaFetch): Promise<string> {
  const re = /(\s(?:xlink:)?href=")(https?:\/\/[^"]+)(")/g;
  const urls = [...new Set([...svg.matchAll(re)].map((m) => m[2]).filter(Boolean))] as string[];
  if (!urls.length) return svg;
  const resolved = new Map<string, string>();
  await Promise.all(
    urls.map(async (url) => {
      try {
        const res = await fetchImpl(url.replace(/&amp;/g, "&"), {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) return;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > MAX_INLINE_IMAGE_BYTES) return;
        const mime = res.headers.get("content-type")?.split(";")[0]?.trim() || "image/png";
        resolved.set(url, `data:${mime};base64,${buf.toString("base64")}`);
      } catch {
        // Keep the remote URL when the image cannot be fetched; the SVG still renders online.
      }
    }),
  );
  return svg.replace(re, (whole, pre: string, url: string, post: string) => {
    const data = resolved.get(url);
    return data ? `${pre}${data}${post}` : whole;
  });
}

function readSvgSize(svg: string): { width: number; height: number } | null {
  const head = svg.slice(0, 2048);
  const w = /\bwidth="([\d.]+)"/.exec(head)?.[1];
  const h = /\bheight="([\d.]+)"/.exec(head)?.[1];
  if (w && h && Number(w) > 0 && Number(h) > 0) return { width: Number(w), height: Number(h) };
  const vb = /\bviewBox="[\d.\-\s]+?\s([\d.]+)\s([\d.]+)"/.exec(head);
  if (vb?.[1] && vb[2]) return { width: Number(vb[1]), height: Number(vb[2]) };
  return null;
}

/** A self-contained page that shows Figma's SVG at exactly its native frame size. */
export function buildOfficialSvgPreviewHtml(args: {
  label: string;
  svg: string;
  width: number;
  height: number;
}): string {
  const body = args.svg.replace(/^\s*<\?xml[^>]*>\s*/i, "").replace(/^\s*<!DOCTYPE[^>]*>\s*/i, "");
  const title = args.label.replace(/[<>&"]/g, " ");
  const w = Math.max(1, Math.round(args.width));
  const h = Math.max(1, Math.round(args.height));
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8" />',
    `<meta name="viewport" content="width=${w}" />`,
    `<title>${title}</title>`,
    `<style>html,body{margin:0;padding:0;background:transparent;}body{width:${w}px;height:${h}px;overflow:hidden;}`,
    `.figma-official{display:block;width:${w}px;height:${h}px;}.figma-official>svg{display:block;width:${w}px;height:${h}px;}</style>`,
    `</head><body data-figma-render="official-rest-svg"><div class="figma-official">${body}</div></body></html>`,
  ].join("");
}

// ---------------------------------------------------------------------------
// Fetch + cache
// ---------------------------------------------------------------------------

interface CachedRender {
  version: number;
  fileKey: string;
  nodeId: string;
  lastModified: string;
  svg: string;
}

function cachePathFor(cacheDir: string, fileKey: string, nodeId: string): string {
  const safeKey = fileKey.replace(/[^a-zA-Z0-9]/g, "").slice(0, 64) || "file";
  const digest = createHash("sha1").update(nodeId).digest("hex").slice(0, 16);
  return path.join(cacheDir, safeKey, `${digest}.json`);
}

async function readCache(file: string): Promise<CachedRender | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as CachedRender;
    return parsed.version === CACHE_VERSION && typeof parsed.svg === "string" ? parsed : null;
  } catch {
    return null;
  }
}

async function resolveDefaultNodeId(
  fetchImpl: FigmaFetch,
  token: string,
  fileKey: string,
): Promise<{ nodeId: string; fileName: string }> {
  const file = await figmaJson<{ name?: string; document?: RestNode }>(
    fetchImpl,
    token,
    `/v1/files/${encodeURIComponent(fileKey)}?depth=2`,
  );
  for (const page of file.document?.children ?? []) {
    const top = (page.children ?? []).find(
      (c) => c.visible !== false && c.type && TOP_LEVEL_TYPES.has(c.type) && c.id,
    );
    if (top?.id) return { nodeId: top.id, fileName: file.name ?? "Figma" };
  }
  throw new FigmaRestError(404, "This Figma file has no frame to import.");
}

/**
 * Fetches the official SVG render + resolved node tree for one node. The node tree call also
 * returns the file's `lastModified`, which keys the disk cache so re-pasting an unchanged design
 * skips the rate-limited image render entirely, while any edit in Figma is picked up immediately.
 */
export async function fetchOfficialFigmaSnapshot(args: {
  token: string;
  fileKey: string;
  nodeId?: string | undefined;
  cacheDir?: string | undefined;
  bypassCache?: boolean | undefined;
  fetchImpl?: FigmaFetch | undefined;
}): Promise<OfficialFigmaSnapshot> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const token = args.token.trim();
  const fileKey = args.fileKey.trim();
  let nodeId = args.nodeId?.trim();
  let fileName = "";
  if (!nodeId) {
    const resolved = await resolveDefaultNodeId(fetchImpl, token, fileKey);
    nodeId = resolved.nodeId;
    fileName = resolved.fileName;
  }

  const nodesRes = await figmaJson<{
    name?: string;
    lastModified?: string;
    nodes?: Record<string, { document?: RestNode } | null>;
  }>(
    fetchImpl,
    token,
    `/v1/files/${encodeURIComponent(fileKey)}/nodes?ids=${encodeURIComponent(nodeId)}`,
  );
  const document = nodesRes.nodes?.[nodeId]?.document;
  if (!document) throw new FigmaRestError(404, "Figma could not find this node in the file.");
  fileName = fileName || nodesRes.name || "Figma";
  const lastModified = nodesRes.lastModified ?? "";

  const cacheFile = args.cacheDir ? cachePathFor(args.cacheDir, fileKey, nodeId) : null;
  const cached = cacheFile && !args.bypassCache ? await readCache(cacheFile) : null;
  let svg: string;
  let fromCache = false;
  if (cached && lastModified && cached.lastModified === lastModified) {
    svg = cached.svg;
    fromCache = true;
  } else {
    const images = await figmaJson<{ err?: string | null; images?: Record<string, string | null> }>(
      fetchImpl,
      token,
      `/v1/images/${encodeURIComponent(fileKey)}?ids=${encodeURIComponent(nodeId)}&format=svg&svg_include_id=true&svg_simplify_stroke=true`,
      60_000,
    );
    const url = images.images?.[nodeId];
    if (!url) {
      throw new FigmaRestError(502, images.err || "Figma did not return a render for this node.");
    }
    let svgRes: Response;
    try {
      svgRes = await fetchImpl(url, { signal: AbortSignal.timeout(SVG_DOWNLOAD_TIMEOUT_MS) });
    } catch (error) {
      throw new FigmaRestError(
        0,
        `Could not download Figma render: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!svgRes.ok) throw new FigmaRestError(svgRes.status, "Could not download Figma render.");
    const raw = await svgRes.text();
    if (raw.length > MAX_SVG_BYTES || !/<svg[\s>]/i.test(raw)) {
      throw new FigmaRestError(502, "Figma render is too large or not an SVG.");
    }
    svg = await inlineRemoteSvgImages(raw, fetchImpl);
    if (cacheFile && lastModified) {
      await mkdir(path.dirname(cacheFile), { recursive: true });
      const entry: CachedRender = { version: CACHE_VERSION, fileKey, nodeId, lastModified, svg };
      await writeFile(cacheFile, JSON.stringify(entry), "utf8").catch(() => undefined);
    }
  }

  const nodes = convertRestNodeTree(document);
  const bb = document.absoluteBoundingBox;
  const size = readSvgSize(svg) ?? {
    width: Math.max(1, bb?.width ?? 1),
    height: Math.max(1, bb?.height ?? 1),
  };
  const decoded: FigDecodeResult = {
    format: "fig",
    nodes,
    images: new Map(),
    thumbnail: null,
    meta: { fileKey, nodeId, fileName, lastModified, renderer: "figma-rest" },
    fonts: collectFonts(nodes),
    warnings:
      nodes.length >= MAX_REST_NODES ? [`Node tree truncated at ${MAX_REST_NODES} nodes.`] : [],
    decoded: true,
    source: "raw",
    nodeCount: nodes.length,
  };
  return {
    fileKey,
    nodeId,
    fileName,
    nodeName: document.name?.trim() || fileName,
    svg,
    width: size.width,
    height: size.height,
    decoded,
    ...(lastModified ? { lastModified } : {}),
    fromCache,
  };
}
