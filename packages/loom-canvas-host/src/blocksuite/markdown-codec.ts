import {
  AttachmentBlockSchema,
  BookmarkBlockSchema,
  DatabaseBlockSchema,
  defaultBlockMarkdownAdapterMatchers,
  EmbedLinkedDocBlockSchema,
  MarkdownAdapter,
  ParagraphBlockSchema,
} from "@blocksuite/blocks";
import { getAssetName, type Job, nanoid } from "@blocksuite/store";

function formatDateYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export const LOOM_DOC_LINK_BASE_URL = "loom-doc://doc";
const LOOM_DOC_PAGE_ID_PREFIX = "loomdoc_";
const LOOM_BOOKMARK_MARKER = "loom-bookmark";
const LOOM_ATTACHMENT_MARKER = "loom-attachment";
const LOOM_DB_META_PREFIX = "<!-- loom-db:";
const LOOM_DB_META_SUFFIX = "-->";

type DeltaInsert = {
  insert: string;
  attributes?: Record<string, unknown>;
};

type MdastNode = {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  alt?: string | null;
  depth?: number;
  ordered?: boolean;
  spread?: boolean;
  checked?: boolean | null;
  lang?: string | null;
  meta?: string | null;
  children?: MdastNode[];
};

interface LoomDbColumnMeta {
  name: string;
  type: string;
  width?: number;
  hide?: boolean;
  data?: Record<string, unknown>;
}

interface LoomDbViewMeta {
  name?: string;
  mode: string;
  columns?: Array<{ colIdx: number; width?: number; hide?: boolean }>;
  filter?: Record<string, unknown>;
  groupBy?: Record<string, unknown> & { colIdx?: number };
  sort?: Record<string, unknown>;
  groupProperties?: Array<Record<string, unknown>>;
  header?: { titleColumnIdx?: number; iconColumn?: string };
}

interface LoomDatabaseMeta {
  v: 1;
  title?: string;
  columns: LoomDbColumnMeta[];
  views?: LoomDbViewMeta[];
}

const LOOM_COLOR_FALLBACKS: Readonly<Record<string, string>> = {
  "var(--affine-text-highlight-foreground-red)": "var(--affine-text-highlight-foreground-red, #c62222)",
  "var(--affine-text-highlight-foreground-orange)": "var(--affine-text-highlight-foreground-orange, #d34f0b)",
  "var(--affine-text-highlight-foreground-yellow)": "var(--affine-text-highlight-foreground-yellow, #b67c04)",
  "var(--affine-text-highlight-foreground-green)": "var(--affine-text-highlight-foreground-green, #149343)",
  "var(--affine-text-highlight-foreground-teal)": "var(--affine-text-highlight-foreground-teal, #0782a0)",
  "var(--affine-text-highlight-foreground-blue)": "var(--affine-text-highlight-foreground-blue, #2159d3)",
  "var(--affine-text-highlight-foreground-purple)": "var(--affine-text-highlight-foreground-purple, #842ed3)",
  "var(--affine-text-highlight-foreground-grey)": "var(--affine-text-highlight-foreground-grey, #7a7a7a)",
  "var(--affine-text-highlight-red)": "var(--affine-text-highlight-red, #fed5d5)",
  "var(--affine-text-highlight-orange)": "var(--affine-text-highlight-orange, #ffe4cc)",
  "var(--affine-text-highlight-yellow)": "var(--affine-text-highlight-yellow, #fef3a1)",
  "var(--affine-text-highlight-green)": "var(--affine-text-highlight-green, #d4f4e0)",
  "var(--affine-text-highlight-teal)": "var(--affine-text-highlight-teal, #d1f3fa)",
  "var(--affine-text-highlight-blue)": "var(--affine-text-highlight-blue, #cce2fe)",
  "var(--affine-text-highlight-purple)": "var(--affine-text-highlight-purple, #ebd9fc)",
  "var(--affine-text-highlight-grey)": "var(--affine-text-highlight-grey, #e6e6e6)",
};

const DB_META_BY_TABLE = new WeakMap<object, LoomDatabaseMeta>();
const DEFAULT_TAG_COLORS = [
  "var(--affine-tag-red)",
  "var(--affine-tag-orange)",
  "var(--affine-tag-yellow)",
  "var(--affine-tag-green)",
  "var(--affine-tag-teal)",
  "var(--affine-tag-blue)",
  "var(--affine-tag-purple)",
  "var(--affine-tag-pink)",
  "var(--affine-tag-gray)",
];

function nextTagColor(seedIndex: number): string {
  return DEFAULT_TAG_COLORS[seedIndex % DEFAULT_TAG_COLORS.length] ?? "var(--affine-tag-blue)";
}

export function normalizeDocRelPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(encoded: string): Uint8Array | null {
  try {
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function encodeLinkedDocPageId(filePath: string): string {
  const normalized = normalizeDocRelPath(filePath);
  const bytes = new TextEncoder().encode(normalized);
  return `${LOOM_DOC_PAGE_ID_PREFIX}${bytesToBase64Url(bytes)}`;
}

export function decodeLinkedDocPageId(pageId: string): string | null {
  if (!pageId.startsWith(LOOM_DOC_PAGE_ID_PREFIX)) return null;
  const raw = pageId.slice(LOOM_DOC_PAGE_ID_PREFIX.length);
  if (!raw) return null;
  const bytes = base64UrlToBytes(raw);
  if (!bytes) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function parseLoomDocUrl(rawUrl: string | undefined | null): {
  pageId: string;
  filePath: string | null;
  isEmbed: boolean;
  mode?: "page" | "edgeless";
  blockIds?: string[];
  elementIds?: string[];
} | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let pathAndQuery = "";
  if (rawUrl.startsWith(`${LOOM_DOC_LINK_BASE_URL}/`)) {
    pathAndQuery = rawUrl.slice(`${LOOM_DOC_LINK_BASE_URL}/`.length);
  } else if (rawUrl.startsWith("loom-doc:///")) {
    pathAndQuery = rawUrl.slice("loom-doc:///".length);
  } else if (rawUrl.startsWith("loom-doc://")) {
    pathAndQuery = rawUrl.slice("loom-doc://".length);
  } else {
    return null;
  }
  const qIndex = pathAndQuery.indexOf("?");
  const rawPageId = qIndex >= 0 ? pathAndQuery.slice(0, qIndex) : pathAndQuery;
  const search = qIndex >= 0 ? pathAndQuery.slice(qIndex) : "";
  const pageId = decodeURIComponent(rawPageId.replace(/^\/+/, ""));
  if (!pageId) return null;
  const params = search ? new URLSearchParams(search) : null;
  const modeParam = params?.get("mode");
  const mode = modeParam === "page" || modeParam === "edgeless" ? modeParam : undefined;
  const blockIds = params?.get("blockIds")?.split(",").filter(Boolean);
  const elementIds = params?.get("elementIds")?.split(",").filter(Boolean);
  return {
    pageId,
    filePath: decodeLinkedDocPageId(pageId),
    isEmbed: params?.get("embed") === "1",
    ...(mode ? { mode } : {}),
    ...(blockIds?.length ? { blockIds } : {}),
    ...(elementIds?.length ? { elementIds } : {}),
  };
}

export function extractLinkedDocPathsFromMarkdown(markdown: string): Array<{ pageId: string; filePath: string; titleHint: string }> {
  const results = new Map<string, { pageId: string; filePath: string; titleHint: string }>();
  const linkRegex = /\[([^\]]*)\]\((loom-doc:\/\/[^)\s]+)\)/g;
  for (let match = linkRegex.exec(markdown); match; match = linkRegex.exec(markdown)) {
    const titleHint = (match[1] ?? "").trim();
    const parsed = parseLoomDocUrl(match[2]);
    if (parsed?.filePath) {
      results.set(parsed.pageId, {
        pageId: parsed.pageId,
        filePath: parsed.filePath,
        titleHint,
      });
    }
  }
  return Array.from(results.values());
}

export function extractAttachmentAssetPathsFromMarkdown(markdown: string): string[] {
  const paths = new Set<string>();
  const linkRegex = /\[[^\]]*\]\((?:<([^>\n]+)>|([^)\s]+))\s+["']loom-attachment["']\)/g;
  for (let match = linkRegex.exec(markdown); match; match = linkRegex.exec(markdown)) {
    const relPath = (match[1] ?? match[2] ?? "").trim();
    if (relPath && !/^(?:https?:|data:|blob:)/i.test(relPath)) {
      paths.add(relPath);
    }
  }
  return Array.from(paths);
}

export function formatStyleColorForMarkdown(rawColor: string): string {
  const trimmed = rawColor.trim();
  if (!trimmed) return "";
  if (trimmed in LOOM_COLOR_FALLBACKS) {
    return LOOM_COLOR_FALLBACKS[trimmed] ?? trimmed;
  }
  return trimmed.replace(/["<>]/g, "");
}

export function parseStyleColorFromMarkdown(rawColor: string): string {
  const trimmed = rawColor.trim();
  if (!trimmed) return "";
  const affineVarMatch = /^var\(\s*(--affine-text-highlight-(?:foreground-)?[a-z]+)(?:\s*,[^)]+)?\)$/i.exec(trimmed);
  if (affineVarMatch?.[1]) {
    return `var(${affineVarMatch[1]})`;
  }
  if (/^(?:#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-z0-9_-]+(?:\s*,[^)]+)?\)|[a-z]{3,24})$/i.test(trimmed)) {
    return trimmed;
  }
  return "";
}

function parseStyleDeclarations(styleAttr: string): { color?: string; background?: string } {
  const out: { color?: string; background?: string } = {};
  const declarations = styleAttr.split(";");
  for (const decl of declarations) {
    const colon = decl.indexOf(":");
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!val) continue;
    if (prop === "color") {
      const parsed = parseStyleColorFromMarkdown(val);
      if (parsed) out.color = parsed;
    } else if (prop === "background-color" || prop === "background") {
      const parsed = parseStyleColorFromMarkdown(val);
      if (parsed) out.background = parsed;
    }
  }
  return out;
}

function mergeDeltaAttrs(
  base: Record<string, unknown> | undefined,
  extra: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!base && !extra) return undefined;
  const merged: Record<string, unknown> = { ...(base ?? {}), ...(extra ?? {}) };
  for (const key of Object.keys(merged)) {
    if (merged[key] === undefined || merged[key] === null || merged[key] === false) {
      delete merged[key];
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function parseHtmlTagToken(rawValue: string):
  | { kind: "open"; tag: "u" | "span" | "mark"; attrs: Record<string, unknown> }
  | { kind: "close"; tag: "u" | "span" | "mark" }
  | { kind: "inline-block"; tag: "u" | "span" | "mark"; attrs: Record<string, unknown>; inner: string }
  | { kind: "br" }
  | null {
  const trimmed = rawValue.trim();
  if (/^<br\s*\/?>$/i.test(trimmed)) {
    return { kind: "br" };
  }
  const completeMatch = /^<(u|span|mark)(?:\s+([^>]*))?>([\s\S]*?)<\/\1>$/i.exec(trimmed);
  if (completeMatch) {
    const tag = completeMatch[1]!.toLowerCase() as "u" | "span" | "mark";
    const attrStr = completeMatch[2] ?? "";
    const styleMatch = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrStr);
    const parsedStyle = styleMatch ? parseStyleDeclarations(styleMatch[1] ?? styleMatch[2] ?? "") : {};
    const attrs: Record<string, unknown> = {};
    if (tag === "u") attrs.underline = true;
    if (tag === "mark") attrs.background = parsedStyle.background ?? "var(--affine-text-highlight-yellow)";
    if (parsedStyle.color) attrs.color = parsedStyle.color;
    if (parsedStyle.background) attrs.background = parsedStyle.background;
    return { kind: "inline-block", tag, attrs, inner: completeMatch[3] ?? "" };
  }
  const closeMatch = /^<\/(u|span|mark)\s*>$/i.exec(trimmed);
  if (closeMatch) {
    return { kind: "close", tag: closeMatch[1]!.toLowerCase() as "u" | "span" | "mark" };
  }
  const openMatch = /^<(u|span|mark)(?:\s+([^>]*))?>$/i.exec(trimmed);
  if (openMatch) {
    const tag = openMatch[1]!.toLowerCase() as "u" | "span" | "mark";
    const attrStr = openMatch[2] ?? "";
    const styleMatch = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrStr);
    const parsedStyle = styleMatch ? parseStyleDeclarations(styleMatch[1] ?? styleMatch[2] ?? "") : {};
    const attrs: Record<string, unknown> = {};
    if (tag === "u") attrs.underline = true;
    if (tag === "mark") attrs.background = parsedStyle.background ?? "var(--affine-text-highlight-yellow)";
    if (parsedStyle.color) attrs.color = parsedStyle.color;
    if (parsedStyle.background) attrs.background = parsedStyle.background;
    return { kind: "open", tag, attrs };
  }
  return null;
}

function getParagraphSingleLinkChild(node: MdastNode): MdastNode | null {
  if (node.type !== "paragraph" || !Array.isArray(node.children)) return null;
  const meaningful = node.children.filter((c) => !(c.type === "text" && !(c.value ?? "").trim()));
  if (meaningful.length !== 1) return null;
  const only = meaningful[0];
  return only?.type === "link" && typeof only.url === "string" ? only : null;
}

function isSpecialLoomParagraph(node: MdastNode): boolean {
  const link = getParagraphSingleLinkChild(node);
  if (!link) return false;
  if (link.title === LOOM_BOOKMARK_MARKER) return true;
  if (link.title === LOOM_ATTACHMENT_MARKER) return true;
  const docUrl = parseLoomDocUrl(link.url);
  if (docUrl?.isEmbed) return true;
  return false;
}

function parseDbMetaComment(rawHtml: string | undefined): LoomDatabaseMeta | null {
  if (!rawHtml) return null;
  const trimmed = rawHtml.trim();
  if (!trimmed.startsWith(LOOM_DB_META_PREFIX) || !trimmed.endsWith(LOOM_DB_META_SUFFIX)) return null;
  const payload = trimmed
    .slice(LOOM_DB_META_PREFIX.length, trimmed.length - LOOM_DB_META_SUFFIX.length)
    .trim()
    .replace(/--\\>/g, "-->");
  try {
    const parsed = JSON.parse(payload) as LoomDatabaseMeta;
    if (parsed && parsed.v === 1 && Array.isArray(parsed.columns)) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function preprocessMarkdownAst(root: MdastNode): MdastNode {
  if (!Array.isArray(root.children)) return root;
  const nextChildren: MdastNode[] = [];
  for (let i = 0; i < root.children.length; i += 1) {
    const child = root.children[i]!;
    if (child.type === "html") {
      const meta = parseDbMetaComment(child.value);
      const prev = nextChildren.at(-1);
      if (meta && prev?.type === "table") {
        DB_META_BY_TABLE.set(prev, meta);
        continue;
      }
      if (meta) {
        // Stray metadata comment without preceding table — strip cleanly.
        continue;
      }
    }
    nextChildren.push(child);
  }
  root.children = nextChildren;
  return root;
}

function extractPlainTextFromAst(node: MdastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (Array.isArray(node.children)) {
    return node.children.map((c) => extractPlainTextFromAst(c)).join("");
  }
  return "";
}

function createAstCell(children: MdastNode[]): MdastNode {
  return {
    type: "tableCell",
    children: children.length > 0 ? children : [{ type: "text", value: "" }],
  };
}

function buildColumnSnapshot(
  colDef: LoomDbColumnMeta | undefined,
  colName: string,
  colId: string,
  fallbackIndex: number,
): Record<string, unknown> {
  const type = colDef?.type ?? (fallbackIndex === 0 ? "title" : "rich-text");
  const rawData = colDef?.data && typeof colDef.data === "object" ? { ...colDef.data } : {};
  if ((type === "select" || type === "multi-select") && !Array.isArray(rawData.options)) {
    rawData.options = [];
  }
  return {
    type,
    name: colName,
    data: rawData,
    id: colId,
  };
}

function parseCellValueForColumn(
  col: Record<string, unknown>,
  cellAst: MdastNode | undefined,
  deltaToBlockDelta: (ast: MdastNode) => DeltaInsert[],
): unknown {
  const type = String(col.type ?? "rich-text");
  const rawText = extractPlainTextFromAst(cellAst).trim();

  switch (type) {
    case "rich-text": {
      const delta = cellAst ? deltaToBlockDelta(cellAst) : [];
      return {
        "$blocksuite:internal:text$": true,
        delta,
      };
    }
    case "checkbox": {
      const lower = rawText.toLowerCase();
      return lower === "true" || lower === "yes" || lower === "1" || rawText === "x" || rawText === "✓" || rawText === "☑";
    }
    case "number":
    case "progress": {
      if (!rawText) return null;
      const num = Number(rawText.replace(/%$/, ""));
      return Number.isFinite(num) ? num : null;
    }
    case "date": {
      if (!rawText) return null;
      const ms = Date.parse(rawText);
      return Number.isFinite(ms) ? ms : null;
    }
    case "link": {
      return rawText || "";
    }
    case "select": {
      if (!rawText) return null;
      const data = (col.data ?? {}) as { options?: Array<{ id: string; value: string; color: string }> };
      const options = Array.isArray(data.options) ? data.options : [];
      let opt = options.find((o) => o.value === rawText);
      if (!opt) {
        opt = { id: nanoid(), value: rawText, color: nextTagColor(options.length) };
        options.push(opt);
        data.options = options;
        col.data = data;
      }
      return opt.id;
    }
    case "multi-select": {
      if (!rawText) return [];
      const data = (col.data ?? {}) as { options?: Array<{ id: string; value: string; color: string }> };
      const options = Array.isArray(data.options) ? data.options : [];
      const values = rawText
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      const ids: string[] = [];
      for (const val of values) {
        let opt = options.find((o) => o.value === val);
        if (!opt) {
          opt = { id: nanoid(), value: val, color: nextTagColor(options.length) };
          options.push(opt);
        }
        ids.push(opt.id);
      }
      data.options = options;
      col.data = data;
      return ids;
    }
    default:
      return rawText;
  }
}

const baseParagraphMatcher = defaultBlockMarkdownAdapterMatchers.find(
  (m) => m.flavour === ParagraphBlockSchema.model.flavour,
)!;

export const loomParagraphBlockMarkdownAdapterMatcher = {
  ...baseParagraphMatcher,
  toMatch: (o: { node: MdastNode; parent?: { node?: MdastNode } | null }) => {
    const type = o.node.type;
    if (type === "paragraph") {
      return !isSpecialLoomParagraph(o.node);
    }
    if (type === "html") {
      // Only treat top-level HTML nodes as blocks; inline <u>/<span...>/<mark...> inside
      // paragraphs, headings, lists, and table cells are handled by LoomMarkdownAdapter's astToDelta.
      const parentType = o.parent?.node?.type;
      return !parentType || parentType === "root";
    }
    return type === "heading" || type === "blockquote";
  },
  toBlockSnapshot: {
    ...baseParagraphMatcher.toBlockSnapshot,
    enter: async (
      o: { node: MdastNode },
      context: Parameters<NonNullable<typeof baseParagraphMatcher.toBlockSnapshot.enter>>[1],
    ) => {
      if (o.node.type === "html") {
        const parsed = parseHtmlTagToken(o.node.value ?? "");
        if (parsed) {
          context.walkerContext
            .openNode(
              {
                type: "block",
                id: nanoid(),
                flavour: ParagraphBlockSchema.model.flavour,
                props: {
                  type: "text",
                  text: {
                    "$blocksuite:internal:text$": true,
                    delta: context.deltaConverter.astToDelta(o.node as never),
                  },
                },
                children: [],
              } as never,
              "children",
            )
            .closeNode();
          context.walkerContext.skipAllChildren();
          return;
        }
      }
      await baseParagraphMatcher.toBlockSnapshot.enter?.(o as never, context);
      if (o.node.type === "paragraph" || o.node.type === "heading") {
        context.walkerContext.skipAllChildren();
      }
    },
  },
};

export const loomEmbedLinkedDocMarkdownAdapterMatcher = {
  flavour: EmbedLinkedDocBlockSchema.model.flavour,
  toMatch: (o: { node: MdastNode }) => {
    const link = getParagraphSingleLinkChild(o.node);
    const parsed = link ? parseLoomDocUrl(link.url) : null;
    return Boolean(parsed?.isEmbed);
  },
  fromMatch: (o: { node: { flavour: string } }) =>
    o.node.flavour === EmbedLinkedDocBlockSchema.model.flavour,
  toBlockSnapshot: {
    enter: (
      o: { node: MdastNode },
      context: { walkerContext: { openNode: (node: unknown, prop?: string) => { closeNode: () => void }; skipAllChildren: () => void } },
    ) => {
      const link = getParagraphSingleLinkChild(o.node);
      const parsed = link ? parseLoomDocUrl(link.url) : null;
      if (!parsed) return;
      const titleText = extractPlainTextFromAst(link ?? undefined).trim();
      context.walkerContext
        .openNode(
          {
            type: "block",
            id: nanoid(),
            flavour: EmbedLinkedDocBlockSchema.model.flavour,
            props: {
              pageId: parsed.pageId,
              title: titleText || undefined,
              style: "horizontal",
              caption: link?.title && link.title !== LOOM_BOOKMARK_MARKER ? link.title : null,
              ...(parsed.mode || parsed.blockIds || parsed.elementIds
                ? {
                    params: {
                      ...(parsed.mode ? { mode: parsed.mode } : {}),
                      ...(parsed.blockIds ? { blockIds: parsed.blockIds } : {}),
                      ...(parsed.elementIds ? { elementIds: parsed.elementIds } : {}),
                    },
                  }
                : {}),
            },
            children: [],
          },
          "children",
        )
        .closeNode();
      context.walkerContext.skipAllChildren();
    },
  },
  fromBlockSnapshot: {
    enter: (
      o: { node: { props: { pageId?: unknown; title?: unknown; caption?: unknown; params?: Record<string, unknown> } } },
      context: { configs: Map<string, string>; walkerContext: { openNode: (node: unknown, prop?: string) => { openNode: (node: unknown, prop?: string) => { closeNode: () => { closeNode: () => void } } } } },
    ) => {
      const rawPageId = o.node.props.pageId;
      if (!rawPageId) return;
      const pageId = String(rawPageId);
      const explicitTitle = typeof o.node.props.title === "string" ? o.node.props.title.trim() : "";
      const title = explicitTitle || context.configs.get(`title:${pageId}`) || "Untitled";
      const search = new URLSearchParams();
      search.set("embed", "1");
      const params = o.node.props.params;
      if (params && typeof params.mode === "string") search.set("mode", params.mode);
      if (params && Array.isArray(params.blockIds) && params.blockIds.length > 0) {
        search.set("blockIds", params.blockIds.map(String).join(","));
      }
      if (params && Array.isArray(params.elementIds) && params.elementIds.length > 0) {
        search.set("elementIds", params.elementIds.map(String).join(","));
      }
      const url = `${LOOM_DOC_LINK_BASE_URL}/${encodeURIComponent(pageId)}?${search.toString()}`;
      context.walkerContext
        .openNode({ type: "paragraph", children: [] }, "children")
        .openNode(
          {
            type: "link",
            url,
            title: typeof o.node.props.caption === "string" ? o.node.props.caption : null,
            children: [{ type: "text", value: title }],
          },
          "children",
        )
        .closeNode()
        .closeNode();
    },
  },
};

export const loomBookmarkMarkdownAdapterMatcher = {
  flavour: BookmarkBlockSchema.model.flavour,
  toMatch: (o: { node: MdastNode }) => {
    const link = getParagraphSingleLinkChild(o.node);
    return Boolean(link && link.title === LOOM_BOOKMARK_MARKER);
  },
  fromMatch: (o: { node: { flavour: string } }) =>
    o.node.flavour === BookmarkBlockSchema.model.flavour,
  toBlockSnapshot: {
    enter: (
      o: { node: MdastNode },
      context: { walkerContext: { openNode: (node: unknown, prop?: string) => { closeNode: () => void }; skipAllChildren: () => void } },
    ) => {
      const link = getParagraphSingleLinkChild(o.node);
      if (!link?.url) return;
      const titleText = extractPlainTextFromAst(link).trim();
      context.walkerContext
        .openNode(
          {
            type: "block",
            id: nanoid(),
            flavour: BookmarkBlockSchema.model.flavour,
            props: {
              url: link.url,
              title: titleText && titleText !== link.url ? titleText : null,
              description: null,
              icon: null,
              image: null,
              style: "horizontal",
              caption: null,
            },
            children: [],
          },
          "children",
        )
        .closeNode();
      context.walkerContext.skipAllChildren();
    },
  },
  fromBlockSnapshot: {
    enter: (
      o: { node: { props: { title?: unknown; url?: unknown } } },
      context: { walkerContext: { openNode: (node: unknown, prop?: string) => { openNode: (node: unknown, prop?: string) => { closeNode: () => { closeNode: () => void } } } } },
    ) => {
      const url = typeof o.node.props.url === "string" ? o.node.props.url : "";
      if (!url) return;
      const rawTitle = typeof o.node.props.title === "string" ? o.node.props.title.trim() : "";
      const displayText = rawTitle || url;
      context.walkerContext
        .openNode({ type: "paragraph", children: [] }, "children")
        .openNode(
          {
            type: "link",
            url,
            title: LOOM_BOOKMARK_MARKER,
            children: [{ type: "text", value: displayText }],
          },
          "children",
        )
        .closeNode()
        .closeNode();
    },
  },
};

export const loomAttachmentMarkdownAdapterMatcher = {
  flavour: AttachmentBlockSchema.model.flavour,
  toMatch: (o: { node: MdastNode }) => {
    const link = getParagraphSingleLinkChild(o.node);
    return Boolean(link && link.title === LOOM_ATTACHMENT_MARKER);
  },
  fromMatch: (o: { node: { flavour: string } }) =>
    o.node.flavour === AttachmentBlockSchema.model.flavour,
  toBlockSnapshot: {
    enter: async (
      o: { node: MdastNode },
      context: {
        assets?: {
          getPathBlobIdMap: () => Map<string, string>;
          getAssets: () => Map<string, Blob>;
        };
        walkerContext: { openNode: (node: unknown, prop?: string) => { closeNode: () => void }; skipAllChildren: () => void };
      },
    ) => {
      const link = getParagraphSingleLinkChild(o.node);
      if (!link?.url) return;
      const nameFromText = extractPlainTextFromAst(link).trim();
      const rawUrl = link.url.trim();
      let blobId = "";
      if (context.assets) {
        const pathBlobMap = context.assets.getPathBlobIdMap();
        const urlSegments = rawUrl.split("/");
        while (urlSegments.length > 0) {
          const candidate = decodeURIComponent(urlSegments.join("/"));
          const hit = pathBlobMap.get(candidate) ?? pathBlobMap.get(urlSegments.join("/"));
          if (hit) {
            blobId = hit;
            break;
          }
          urlSegments.shift();
        }
      }
      const blob = blobId ? context.assets?.getAssets().get(blobId) : undefined;
      const fileName = nameFromText || rawUrl.split("/").at(-1) || "attachment";
      context.walkerContext
        .openNode(
          {
            type: "block",
            id: nanoid(),
            flavour: AttachmentBlockSchema.model.flavour,
            props: {
              name: fileName,
              size: blob?.size ?? 0,
              type: blob?.type ?? "",
              embed: false,
              style: "horizontalThin",
              sourceId: blobId || undefined,
            },
            children: [],
          },
          "children",
        )
        .closeNode();
      context.walkerContext.skipAllChildren();
    },
  },
  fromBlockSnapshot: {
    enter: async (
      o: { node: { props: { sourceId?: unknown; name?: unknown } } },
      context: {
        assets?: {
          readFromBlob: (id: string) => Promise<void>;
          getAssets: () => Map<string, Blob>;
        };
        updateAssetIds?: (id: string) => void;
        walkerContext: { openNode: (node: unknown, prop?: string) => { openNode: (node: unknown, prop?: string) => { closeNode: () => { closeNode: () => void } } } };
      },
    ) => {
      const blobId = typeof o.node.props.sourceId === "string" ? o.node.props.sourceId : "";
      const fallbackName = typeof o.node.props.name === "string" && o.node.props.name.trim()
        ? o.node.props.name.trim()
        : "attachment";
      if (!blobId || !context.assets) return;
      await context.assets.readFromBlob(blobId);
      const blob = context.assets.getAssets().get(blobId);
      if (!blob) return;
      const blobName = getAssetName(context.assets.getAssets(), blobId);
      context.updateAssetIds?.(blobId);
      context.walkerContext
        .openNode({ type: "paragraph", children: [] }, "children")
        .openNode(
          {
            type: "link",
            url: `assets/${blobName}`,
            title: LOOM_ATTACHMENT_MARKER,
            children: [{ type: "text", value: fallbackName }],
          },
          "children",
        )
        .closeNode()
        .closeNode();
    },
  },
};

export const loomDatabaseMarkdownAdapterMatcher = {
  flavour: DatabaseBlockSchema.model.flavour,
  toMatch: (o: { node: MdastNode }) => o.node.type === "table" || o.node.type === "tableRow",
  fromMatch: (o: { node: { flavour: string } }) =>
    o.node.flavour === DatabaseBlockSchema.model.flavour,
  toBlockSnapshot: {
    enter: (
      o: { node: MdastNode },
      context: {
        walkerContext: {
          openNode: (node: unknown, prop?: string) => { closeNode: () => void };
          setNodeContext: (key: string, val: unknown) => void;
          getNodeContext: (key: string) => unknown;
          skipChildren: (n: number) => void;
          skipAllChildren: () => void;
        };
        deltaConverter: {
          astToDelta: (ast: MdastNode) => DeltaInsert[];
        };
      },
    ) => {
      const { walkerContext, deltaConverter } = context;
      if (o.node.type === "table") {
        const tableRows = Array.isArray(o.node.children) ? o.node.children : [];
        const headerRow = tableRows[0];
        const headerCells = Array.isArray(headerRow?.children) ? headerRow.children : [];
        const meta = DB_META_BY_TABLE.get(o.node);

        const columnIds = headerCells.map(() => nanoid());
        const metaColsByName = new Map<string, LoomDbColumnMeta>();
        for (const mc of meta?.columns ?? []) {
          metaColsByName.set(mc.name, mc);
        }

        const columns = headerCells.map((cell, index) => {
          const name = extractPlainTextFromAst(cell).trim() || `Column ${index + 1}`;
          const colMeta =
            meta?.columns[index]?.name === name
              ? meta.columns[index]
              : metaColsByName.get(name) ?? meta?.columns[index];
          return buildColumnSnapshot(colMeta, name, columnIds[index]!, index);
        });

        let titleColIdx = columns.findIndex((c) => c.type === "title");
        if (titleColIdx < 0) {
          titleColIdx = 0;
          if (columns[0]) columns[0].type = "title";
        }
        const titleColId = columnIds[titleColIdx];

        const cells: Record<string, Record<string, unknown>> = Object.create(null);
        const rowIds: string[] = [];
        const bodyRows = tableRows.slice(1);
        for (const row of bodyRows) {
          const rowId = nanoid();
          rowIds.push(rowId);
          cells[rowId] = Object.create(null);
          const rowCells = Array.isArray(row.children) ? row.children : [];
          for (let colIdx = 0; colIdx < columns.length; colIdx += 1) {
            if (colIdx === titleColIdx) continue;
            const col = columns[colIdx]!;
            const colId = columnIds[colIdx]!;
            const cellAst = rowCells[colIdx];
            const parsedVal = parseCellValueForColumn(col, cellAst, (ast) =>
              deltaConverter.astToDelta(ast),
            );
            if (parsedVal !== null && parsedVal !== undefined) {
              cells[rowId]![colId] = {
                columnId: colId,
                value: parsedVal,
              };
            }
          }
        }

        const buildDefaultTableView = () => ({
          id: nanoid(),
          name: "Table View",
          mode: "table",
          columns: columnIds.map((id, idx) => {
            const colMeta = meta?.columns[idx];
            return {
              id,
              hide: Boolean(colMeta?.hide),
              width: typeof colMeta?.width === "number" ? colMeta.width : 180,
            };
          }),
          filter: {
            type: "group",
            op: "and",
            conditions: [],
          },
          header: {
            titleColumn: titleColId,
            iconColumn: "type",
          },
        });

        const views =
          meta?.views && meta.views.length > 0
            ? meta.views.map((v) => {
                const viewCols =
                  Array.isArray(v.columns) && v.columns.length > 0
                    ? v.columns
                        .map((vc) => {
                          const targetId = columnIds[vc.colIdx];
                          if (!targetId) return null;
                          return {
                            id: targetId,
                            hide: Boolean(vc.hide),
                            width: typeof vc.width === "number" ? vc.width : 180,
                          };
                        })
                        .filter((item): item is { id: string; hide: boolean; width: number } => item !== null)
                    : columnIds.map((id, idx) => ({
                        id,
                        hide: Boolean(meta.columns[idx]?.hide),
                        width: typeof meta.columns[idx]?.width === "number" ? meta.columns[idx]!.width! : 180,
                      }));
                // Include any new columns added directly in Markdown
                for (const id of columnIds) {
                  if (!viewCols.some((c) => c.id === id)) {
                    viewCols.push({ id, hide: false, width: 180 });
                  }
                }
                const headerColId =
                  typeof v.header?.titleColumnIdx === "number"
                    ? (columnIds[v.header.titleColumnIdx] ?? titleColId)
                    : titleColId;
                const rebuilt: Record<string, unknown> = {
                  id: nanoid(),
                  name: v.name || (v.mode === "kanban" ? "Kanban View" : "Table View"),
                  mode: v.mode || "table",
                  columns: viewCols,
                  filter: v.filter ?? { type: "group", op: "and", conditions: [] },
                  header: {
                    titleColumn: headerColId,
                    iconColumn: v.header?.iconColumn || "type",
                  },
                };
                if (v.sort) rebuilt.sort = v.sort;
                if (v.groupBy) {
                  const { colIdx, ...restGroup } = v.groupBy;
                  const mappedGroupId = typeof colIdx === "number" ? (columnIds[colIdx] ?? restGroup.columnId) : restGroup.columnId;
                  if (mappedGroupId) {
                    rebuilt.groupBy = { ...restGroup, columnId: mappedGroupId };
                  }
                }
                if (v.mode === "kanban") {
                  rebuilt.groupProperties = Array.isArray(v.groupProperties) ? v.groupProperties : [];
                  if (!rebuilt.groupBy) {
                    const groupCol = columns.find((c) => c.type === "select" || c.type === "multi-select") ?? columns[0];
                    if (groupCol) {
                      rebuilt.groupBy = {
                        columnId: String(groupCol.id),
                        type: "groupBy",
                        name: groupCol.type === "multi-select" ? "tags" : groupCol.type === "select" ? "select" : "text",
                      };
                    }
                  }
                }
                return rebuilt;
              })
            : [buildDefaultTableView()];

        walkerContext.openNode(
          {
            type: "block",
            id: nanoid(),
            flavour: DatabaseBlockSchema.model.flavour,
            props: {
              views,
              title: {
                "$blocksuite:internal:text$": true,
                delta: meta?.title ? [{ insert: meta.title }] : [],
              },
              cells,
              columns,
            },
            children: [],
          },
          "children",
        );
        walkerContext.setNodeContext("affine:table:rowid", rowIds);
        walkerContext.setNodeContext("affine:table:titleColIdx", titleColIdx);
        walkerContext.skipChildren(1);
        return;
      }

      if (o.node.type === "tableRow") {
        const rowIds = (walkerContext.getNodeContext("affine:table:rowid") as string[] | undefined) ?? [];
        const titleColIdx = (walkerContext.getNodeContext("affine:table:titleColIdx") as number | undefined) ?? 0;
        const rowCells = Array.isArray(o.node.children) ? o.node.children : [];
        const titleCell = rowCells[titleColIdx] ?? rowCells[0];
        walkerContext
          .openNode({
            type: "block",
            id: rowIds.shift() ?? nanoid(),
            flavour: "affine:paragraph",
            props: {
              text: {
                "$blocksuite:internal:text$": true,
                delta: titleCell ? deltaConverter.astToDelta(titleCell) : [],
              },
              type: "text",
            },
            children: [],
          })
          .closeNode();
        walkerContext.skipAllChildren();
      }
    },
    leave: (
      o: { node: MdastNode },
      context: { walkerContext: { closeNode: () => void } },
    ) => {
      if (o.node.type === "table") {
        context.walkerContext.closeNode();
      }
    },
  },
  fromBlockSnapshot: {
    enter: (
      o: {
        node: {
          props: {
            title?: { delta?: DeltaInsert[] };
            views?: Array<Record<string, unknown>>;
            columns?: Array<{ id: string; name: string; type: string; data?: Record<string, unknown> }>;
            cells?: Record<string, Record<string, { columnId: string; value: unknown }>>;
          };
          children?: Array<{ id: string; props: { text?: { delta?: DeltaInsert[] } } }>;
        };
      },
      context: {
        walkerContext: {
          openNode: (node: unknown) => { closeNode: () => void };
          skipAllChildren: () => void;
        };
        deltaConverter: {
          deltaToAST: (delta: DeltaInsert[]) => MdastNode[];
        };
      },
    ) => {
      const { walkerContext, deltaConverter } = context;
      const columns = Array.isArray(o.node.props.columns) ? o.node.props.columns : [];
      const children = Array.isArray(o.node.children) ? o.node.children : [];
      const cells = o.node.props.cells ?? {};
      const views = Array.isArray(o.node.props.views) ? o.node.props.views : [];

      if (columns.length === 0) {
        walkerContext.skipAllChildren();
        return;
      }

      const mdRows: MdastNode[] = [
        {
          type: "tableRow",
          children: columns.map((col, idx) =>
            createAstCell([{ type: "text", value: col.name?.trim() || `Column ${idx + 1}` }]),
          ),
        },
      ];

      for (const rowBlock of children) {
        const rowCells = columns.map((col) => {
          if (col.type === "title") {
            const delta = Array.isArray(rowBlock.props?.text?.delta) ? rowBlock.props.text.delta : [];
            return createAstCell(delta.length > 0 ? deltaConverter.deltaToAST(delta) : []);
          }
          const cell = cells[rowBlock.id]?.[col.id];
          if (!cell || cell.value === null || cell.value === undefined) {
            return createAstCell([]);
          }
          const val = cell.value;
          switch (col.type) {
            case "rich-text": {
              if (typeof val === "object" && val !== null && Array.isArray((val as { delta?: DeltaInsert[] }).delta)) {
                const delta = (val as { delta: DeltaInsert[] }).delta;
                return createAstCell(delta.length > 0 ? deltaConverter.deltaToAST(delta) : []);
              }
              return createAstCell([{ type: "text", value: String(val) }]);
            }
            case "select": {
              const options = Array.isArray(col.data?.options)
                ? (col.data.options as Array<{ id: string; value?: string }>)
                : [];
              const opt = options.find((item) => item.id === val);
              return createAstCell([{ type: "text", value: opt?.value ?? "" }]);
            }
            case "multi-select": {
              const options = Array.isArray(col.data?.options)
                ? (col.data.options as Array<{ id: string; value?: string }>)
                : [];
              const selectedIds = Array.isArray(val) ? val : [];
              const labels = selectedIds
                .map((id) => options.find((opt) => opt.id === id)?.value ?? "")
                .filter(Boolean)
                .join(", ");
              return createAstCell([{ type: "text", value: labels }]);
            }
            case "date": {
              if (typeof val === "number" || typeof val === "string") {
                const d = new Date(val);
                if (!Number.isNaN(d.getTime())) {
                  return createAstCell([{ type: "text", value: formatDateYmd(d) }]);
                }
              }
              return createAstCell([]);
            }
            case "checkbox": {
              return createAstCell([{ type: "text", value: val ? "true" : "false" }]);
            }
            case "number":
            case "progress":
            case "link":
            default: {
              return createAstCell([{ type: "text", value: String(val) }]);
            }
          }
        });
        mdRows.push({ type: "tableRow", children: rowCells });
      }

      walkerContext
        .openNode({
          type: "table",
          children: mdRows,
        })
        .closeNode();

      // Emit metadata comment when database has custom title, column types/options/widths, or kanban/multi-view state.
      const dbTitle = (o.node.props.title?.delta ?? []).map((d) => d.insert).join("").trim();
      const firstView = views[0] as
        | {
            mode?: string;
            columns?: Array<{ id: string; width?: number; hide?: boolean }>;
          }
        | undefined;
      const colIdToIndex = new Map<string, number>();
      columns.forEach((col, idx) => colIdToIndex.set(col.id, idx));

      const hasRichColumns = columns.some(
        (c, idx) =>
          (idx === 0 ? c.type !== "title" : c.type !== "rich-text") ||
          (c.data && Object.keys(c.data).length > 0),
      );
      const hasRichView =
        views.length > 1 ||
        (firstView?.mode && firstView.mode !== "table") ||
        (firstView?.columns ?? []).some((vc) => vc.hide || (typeof vc.width === "number" && vc.width !== 180));

      if (dbTitle || hasRichColumns || hasRichView) {
        const viewColsById = new Map((firstView?.columns ?? []).map((vc) => [vc.id, vc]));
        const meta: LoomDatabaseMeta = {
          v: 1,
          ...(dbTitle ? { title: dbTitle } : {}),
          columns: columns.map((c) => {
            const vc = viewColsById.get(c.id);
            return {
              name: c.name,
              type: c.type,
              ...(typeof vc?.width === "number" && vc.width !== 180 ? { width: vc.width } : {}),
              ...(vc?.hide ? { hide: true } : {}),
              ...(c.data && Object.keys(c.data).length > 0 ? { data: c.data } : {}),
            };
          }),
          ...(views.length > 0 && (hasRichView || dbTitle || hasRichColumns)
            ? {
                views: views.map((rawView) => {
                  const v = rawView as {
                    name?: string;
                    mode?: string;
                    columns?: Array<{ id: string; width?: number; hide?: boolean }>;
                    filter?: Record<string, unknown>;
                    groupBy?: Record<string, unknown> & { columnId?: string };
                    sort?: Record<string, unknown>;
                    groupProperties?: Array<Record<string, unknown>>;
                    header?: { titleColumn?: string; iconColumn?: string };
                  };
                  const viewMeta: LoomDbViewMeta = {
                    ...(v.name ? { name: v.name } : {}),
                    mode: v.mode || "table",
                    ...(Array.isArray(v.columns) && v.columns.length > 0
                      ? {
                          columns: v.columns
                            .map((vc) => {
                              const idx = colIdToIndex.get(vc.id);
                              if (idx === undefined) return null;
                              return {
                                colIdx: idx,
                                ...(vc.hide ? { hide: true } : {}),
                                ...(typeof vc.width === "number" ? { width: vc.width } : {}),
                              };
                            })
                            .filter(
                              (item): item is { colIdx: number; hide?: boolean; width?: number } =>
                                item !== null,
                            ),
                        }
                      : {}),
                    ...(v.filter ? { filter: v.filter } : {}),
                    ...(v.sort ? { sort: v.sort } : {}),
                    ...(v.groupBy
                      ? {
                          groupBy: {
                            ...v.groupBy,
                            ...(typeof v.groupBy.columnId === "string"
                              ? { colIdx: colIdToIndex.get(v.groupBy.columnId) }
                              : {}),
                          },
                        }
                      : {}),
                    ...(Array.isArray(v.groupProperties) ? { groupProperties: v.groupProperties } : {}),
                    ...(v.header
                      ? {
                          header: {
                            ...(typeof v.header.titleColumn === "string"
                              ? { titleColumnIdx: colIdToIndex.get(v.header.titleColumn) }
                              : {}),
                            ...(v.header.iconColumn ? { iconColumn: v.header.iconColumn } : {}),
                          },
                        }
                      : {}),
                  };
                  return viewMeta;
                }),
              }
            : {}),
        };
        const serialized = JSON.stringify(meta).replace(/-->/g, "--\\>");
        walkerContext
          .openNode({
            type: "html",
            value: `${LOOM_DB_META_PREFIX} ${serialized} ${LOOM_DB_META_SUFFIX}`,
          })
          .closeNode();
      }

      walkerContext.skipAllChildren();
    },
  },
};

export const loomBlockMarkdownAdapterMatchers = [
  ...defaultBlockMarkdownAdapterMatchers.filter(
    (m) =>
      m.flavour !== ParagraphBlockSchema.model.flavour &&
      m.flavour !== DatabaseBlockSchema.model.flavour &&
      m.flavour !== EmbedLinkedDocBlockSchema.model.flavour &&
      m.flavour !== BookmarkBlockSchema.model.flavour &&
      m.flavour !== AttachmentBlockSchema.model.flavour,
  ),
  loomParagraphBlockMarkdownAdapterMatcher,
  loomDatabaseMarkdownAdapterMatcher,
  loomEmbedLinkedDocMarkdownAdapterMatcher,
  loomBookmarkMarkdownAdapterMatcher,
  loomAttachmentMarkdownAdapterMatcher,
];

function wrapSingleDeltaWithStyleNodes(
  delta: DeltaInsert,
  baseDeltaToAst: (d: DeltaInsert) => MdastNode,
): MdastNode[] {
  const attrs = delta.attributes;
  if (!attrs || !delta.insert) {
    return [baseDeltaToAst(delta)];
  }
  const hasUnderline = Boolean(attrs.underline);
  const rawColor = typeof attrs.color === "string" ? attrs.color.trim() : "";
  const rawBg = typeof attrs.background === "string" ? attrs.background.trim() : "";

  if (!hasUnderline && !rawColor && !rawBg) {
    return [baseDeltaToAst(delta)];
  }

  // Strip `underline` before delegating to BlockSuite's base converter, because
  // BlockSuite's `applyTextFormatting` injects literal `<u>` into a `text` node
  // which `remark-stringify` escapes as `\<u\>`.
  const sanitizedAttrs: Record<string, unknown> = { ...attrs };
  delete sanitizedAttrs.underline;
  delete sanitizedAttrs.color;
  delete sanitizedAttrs.background;

  const baseDelta: DeltaInsert = {
    insert: delta.insert,
    ...(Object.keys(sanitizedAttrs).length > 0 ? { attributes: sanitizedAttrs } : {}),
  };

  const nodes: MdastNode[] = [baseDeltaToAst(baseDelta)];

  if (hasUnderline) {
    nodes.unshift({ type: "html", value: "<u>" });
    nodes.push({ type: "html", value: "</u>" });
  }

  const formattedColor = rawColor ? formatStyleColorForMarkdown(rawColor) : "";
  const formattedBg = rawBg ? formatStyleColorForMarkdown(rawBg) : "";

  if (formattedColor && formattedBg) {
    nodes.unshift({
      type: "html",
      value: `<span style="color: ${formattedColor}; background-color: ${formattedBg}">`,
    });
    nodes.push({ type: "html", value: "</span>" });
  } else if (formattedColor) {
    nodes.unshift({
      type: "html",
      value: `<span style="color: ${formattedColor}">`,
    });
    nodes.push({ type: "html", value: "</span>" });
  } else if (formattedBg) {
    nodes.unshift({
      type: "html",
      value: `<mark style="background-color: ${formattedBg}">`,
    });
    nodes.push({ type: "html", value: "</mark>" });
  }

  return nodes;
}

export class LoomMarkdownAdapter extends MarkdownAdapter {
  private readonly _loomParseMarkdownToAst: (markdown: string) => MdastNode;

  constructor(job: Job) {
    super(job, loomBlockMarkdownAdapterMatchers as never);
    const selfInternal = this as unknown as {
      _markdownToAst: (markdown: string) => MdastNode;
    };
    const origMarkdownToAst = selfInternal._markdownToAst.bind(this);
    const wrappedParse = (markdown: string): MdastNode => {
      return preprocessMarkdownAst(origMarkdownToAst(markdown));
    };
    selfInternal._markdownToAst = wrappedParse;
    this._loomParseMarkdownToAst = wrappedParse;

    const converter = this.deltaConverter as unknown as {
      configs: Map<string, string>;
      applyTextFormatting: (delta: DeltaInsert) => MdastNode;
      deltaToAST: (deltas: DeltaInsert[], depth?: number) => MdastNode[];
      astToDelta: (ast: MdastNode) => DeltaInsert[];
    };

    const origApply = converter.applyTextFormatting.bind(converter);
    const origAstToDelta = converter.astToDelta.bind(converter);

    converter.deltaToAST = (deltas: DeltaInsert[], depth = 0): MdastNode[] => {
      const list = [...deltas];
      if (depth > 0) {
        list.unshift({ insert: " ".repeat(4).repeat(depth) });
      }
      return list.flatMap((d) => wrapSingleDeltaWithStyleNodes(d, origApply));
    };

    const convertChildrenWithHtmlStack = (
      children: MdastNode[],
      inheritedAttrs?: Record<string, unknown>,
    ): DeltaInsert[] => {
      const result: DeltaInsert[] = [];
      const stack: Array<{ tag: "u" | "span" | "mark"; attrs: Record<string, unknown> }> = [];

      const activeAttrs = (): Record<string, unknown> | undefined => {
        let merged = inheritedAttrs;
        for (const item of stack) {
          merged = mergeDeltaAttrs(merged, item.attrs);
        }
        return merged;
      };

      const applyAttrsToDeltas = (
        deltas: DeltaInsert[],
        extra: Record<string, unknown> | undefined,
      ): DeltaInsert[] => {
        if (!extra) return deltas;
        return deltas.map((d) => {
          // LinkedPage reference chips keep their reference payload intact
          if (d.attributes?.reference) return d;
          const nextAttrs = mergeDeltaAttrs(extra, d.attributes);
          return {
            insert: d.insert,
            ...(nextAttrs ? { attributes: nextAttrs } : {}),
          };
        });
      };

      for (const child of children) {
        if (child.type === "html") {
          const parsed = parseHtmlTagToken(child.value ?? "");
          if (parsed?.kind === "open") {
            stack.push({ tag: parsed.tag, attrs: parsed.attrs });
            continue;
          }
          if (parsed?.kind === "close") {
            for (let s = stack.length - 1; s >= 0; s -= 1) {
              if (stack[s]?.tag === parsed.tag) {
                stack.splice(s, 1);
                break;
              }
            }
            continue;
          }
          if (parsed?.kind === "inline-block") {
            const innerAst = this._loomParseMarkdownToAst(parsed.inner);
            const nestedNodes =
              innerAst.type === "root" &&
              innerAst.children?.length === 1 &&
              innerAst.children[0]?.type === "paragraph"
                ? (innerAst.children[0].children ?? [])
                : (innerAst.children ?? [{ type: "text", value: parsed.inner }]);
            const combined = mergeDeltaAttrs(activeAttrs(), parsed.attrs);
            result.push(...convertChildrenWithHtmlStack(nestedNodes, combined));
            continue;
          }
          if (parsed?.kind === "br") {
            const curAttrs = activeAttrs();
            result.push({
              insert: "\n",
              ...(curAttrs ? { attributes: curAttrs } : {}),
            });
            continue;
          }
          if (child.value) {
            const curAttrs = activeAttrs();
            result.push({
              insert: child.value,
              ...(curAttrs ? { attributes: curAttrs } : {}),
            });
          }
          continue;
        }

        const curAttrs = activeAttrs();
        result.push(...convertNodeWithInheritedAttrs(child, curAttrs));
      }

      return result;

      function convertNodeWithInheritedAttrs(
        node: MdastNode,
        attrs: Record<string, unknown> | undefined,
      ): DeltaInsert[] {
        switch (node.type) {
          case "text":
            return node.value
              ? [{ insert: node.value, ...(attrs ? { attributes: { ...attrs } } : {}) }]
              : [];
          case "inlineCode":
            return [
              {
                insert: node.value ?? "",
                attributes: mergeDeltaAttrs(attrs, { code: true })!,
              },
            ];
          case "inlineMath":
            return [
              {
                insert: " ",
                attributes: mergeDeltaAttrs(attrs, { latex: node.value ?? "" })!,
              },
            ];
          case "strong":
            return Array.isArray(node.children)
              ? convertChildrenWithHtmlStack(node.children, mergeDeltaAttrs(attrs, { bold: true }))
              : [];
          case "emphasis":
            return Array.isArray(node.children)
              ? convertChildrenWithHtmlStack(node.children, mergeDeltaAttrs(attrs, { italic: true }))
              : [];
          case "delete":
            return Array.isArray(node.children)
              ? convertChildrenWithHtmlStack(node.children, mergeDeltaAttrs(attrs, { strike: true }))
              : [];
          case "link": {
            const docUrl = parseLoomDocUrl(node.url);
            if (docUrl) {
              return [
                {
                  insert: " ",
                  attributes: {
                    reference: {
                      type: "LinkedPage",
                      pageId: docUrl.pageId,
                      params: {
                        ...(docUrl.mode ? { mode: docUrl.mode } : {}),
                        ...(docUrl.blockIds ? { blockIds: docUrl.blockIds } : {}),
                        ...(docUrl.elementIds ? { elementIds: docUrl.elementIds } : {}),
                      },
                    },
                  },
                },
              ];
            }
            if (!Array.isArray(node.children)) return [];
            return convertChildrenWithHtmlStack(
              node.children,
              mergeDeltaAttrs(attrs, { link: node.url ?? "" }),
            );
          }
          default: {
            if (Array.isArray(node.children)) {
              return convertChildrenWithHtmlStack(node.children, attrs);
            }
            return applyAttrsToDeltas(origAstToDelta(node), attrs);
          }
        }
      }
    };

    converter.astToDelta = (ast: MdastNode): DeltaInsert[] => {
      if (ast.type === "html") {
        return convertChildrenWithHtmlStack([ast]);
      }
      if (Array.isArray(ast.children)) {
        return convertChildrenWithHtmlStack(ast.children);
      }
      return origAstToDelta(ast);
    };
  }
}
