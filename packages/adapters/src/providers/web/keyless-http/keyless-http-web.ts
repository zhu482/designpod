import { Readability } from "@mozilla/readability";
import type {
  AdapterContext,
  WebFetchRequest,
  WebFetchResult,
  WebProvider,
  WebSearchHit,
  WebSearchRequest,
} from "@opendesignbot/adapter-kit";
import { isToolImage } from "../../../media/tool-result-image.js";
import {
  clampMaxChars,
  clampMaxResults,
  clampOffset,
  pageWindow,
} from "../../../web/web-limits.js";
import type { ResolveHostname } from "../../../web/web-ssrf.js";
import { decodeWebText, fetchSafeWebBytes, fetchSafeWebText } from "../../../web/web-ssrf.js";

export {
  clampMaxChars,
  clampMaxResults,
  DEFAULT_WEB_FETCH_MAX_CHARS,
  DEFAULT_WEB_SEARCH_MAX_RESULTS,
  MAX_WEB_FETCH_MAX_CHARS,
  MAX_WEB_SEARCH_RESULTS,
  MIN_WEB_FETCH_MAX_CHARS,
} from "../../../web/web-limits.js";

const DEFAULT_SEARCH_ENDPOINT = "https://html.duckduckgo.com/html/";
const BING_SEARCH_ENDPOINT = "https://www.bing.com/search";
const BROWSER_SEARCH_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type KeylessHtmlSearchBackend = {
  id: string;
  endpoint: string;
  userAgent?: string;
  parse(html: string, maxResults: number): Promise<WebSearchHit[]>;
};

export type KeylessHttpWebOptions = {
  fetch?: typeof globalThis.fetch;
  resolveHostname?: ResolveHostname;
  searchBackend?: KeylessHtmlSearchBackend;
  fallbackSearchBackends?: readonly KeylessHtmlSearchBackend[];
  searchTimeoutMs?: number;
  fetchTimeoutMs?: number;
  maxBufferBytes?: number;
  userAgent?: string;
};

/** HTML search backend using DuckDuckGo’s public HTML form. One keyless option, not the interface. */
export const duckDuckGoHtmlSearchBackend: KeylessHtmlSearchBackend = {
  id: "duckduckgo-html",
  endpoint: DEFAULT_SEARCH_ENDPOINT,
  parse: parseDuckDuckGoResults,
};

/** Keyless HTML search fallback using Bing web search (works when DuckDuckGo returns bot challenges). */
export const bingHtmlSearchBackend: KeylessHtmlSearchBackend = {
  id: "bing-html",
  endpoint: BING_SEARCH_ENDPOINT,
  userAgent: BROWSER_SEARCH_USER_AGENT,
  parse: parseBingResults,
};

/** Every PDF starts with `%PDF-`, whatever type the server labels it. */
function isPdf(body: Uint8Array): boolean {
  return new TextDecoder().decode(body.subarray(0, 5)) === "%PDF-";
}

/** No API key, no sandbox, no JS execution. */
export class KeylessHttpWebProvider implements WebProvider {
  private readonly fetchImpl?: typeof globalThis.fetch;
  private readonly resolveHostname?: ResolveHostname;
  private readonly searchBackend: KeylessHtmlSearchBackend;
  private readonly fallbackSearchBackends: readonly KeylessHtmlSearchBackend[];
  private readonly searchTimeoutMs: number;
  private readonly fetchTimeoutMs: number;
  private readonly maxBufferBytes: number;
  private readonly userAgent: string;

  constructor(options: KeylessHttpWebOptions = {}) {
    this.fetchImpl = options.fetch;
    this.resolveHostname = options.resolveHostname;
    this.searchBackend = options.searchBackend ?? duckDuckGoHtmlSearchBackend;
    this.fallbackSearchBackends =
      options.fallbackSearchBackends ?? (options.searchBackend ? [] : [bingHtmlSearchBackend]);
    this.searchTimeoutMs = options.searchTimeoutMs ?? 15_000;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? 15_000;
    this.maxBufferBytes = options.maxBufferBytes ?? 5 * 1024 * 1024;
    this.userAgent =
      options.userAgent ??
      "Open DesignBot/0.1 (+https://github.com/opendesignbot/open-designbot; web tools)";
  }

  describe() {
    return {
      id: "keyless-http",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        search: true,
        fetch: true,
        keyless: true,
        native: false,
        readability: true,
      },
    };
  }

  async search(request: WebSearchRequest, context: AdapterContext): Promise<WebSearchHit[]> {
    const query = request.query.trim();
    if (!query) throw new Error("query is required");
    const maxResults = clampMaxResults(request.maxResults);
    const backends = [this.searchBackend, ...this.fallbackSearchBackends];
    let lastError: unknown;
    for (let i = 0; i < backends.length; i += 1) {
      const backend = backends[i]!;
      const searchUrl = new URL(backend.endpoint);
      searchUrl.searchParams.set("q", query);
      try {
        const { body } = await fetchSafeWebText(searchUrl.href, {
          fetch: this.fetchImpl,
          resolveHostname: this.resolveHostname,
          timeoutMs: this.searchTimeoutMs,
          maxBytes: 1024 * 1024,
          userAgent: backend.userAgent ?? this.userAgent,
          signal: request.signal ?? context.signal,
        });
        const hits = await backend.parse(body, maxResults);
        if (hits.length > 0 || i === backends.length - 1) {
          return hits;
        }
      } catch (error) {
        lastError = error;
        if (i === backends.length - 1) {
          throw error;
        }
      }
    }
    if (lastError) throw lastError;
    return [];
  }

  async fetch(request: WebFetchRequest, context: AdapterContext): Promise<WebFetchResult> {
    const maxChars = clampMaxChars(request.maxChars);
    const offset = clampOffset(request.offset);
    const response = await fetchSafeWebBytes(request.url, {
      fetch: this.fetchImpl,
      resolveHostname: this.resolveHostname,
      timeoutMs: this.fetchTimeoutMs,
      maxBytes: this.maxBufferBytes,
      userAgent: this.userAgent,
      signal: request.signal ?? context.signal,
    });
    const { url, contentType } = response;
    // The bytes decide, not the label: servers often send pictures as octet-stream.
    if (isToolImage(response.body))
      return { url, title: "", text: "", truncated: false, image: response.body };
    const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase();
    if (mediaType?.startsWith("image/") && mediaType !== "image/svg+xml")
      throw new Error(`${url} is an image in a format that cannot be read (${mediaType}).`);
    if (isPdf(response.body)) throw new Error(`${url} is a PDF, which cannot be read as text.`);
    const body = decodeWebText(response.body, contentType);
    if (!body.trim()) throw new Error(`Failed to fetch content from ${url}`);
    const extracted =
      mediaType === "text/plain" ||
      mediaType === "text/markdown" ||
      mediaType === "application/json" ||
      mediaType?.endsWith("+json")
        ? { title: "Untitled", text: body }
        : await extractReadableText(body, url);
    return {
      url,
      title: extracted.title,
      ...pageWindow(extracted.text.slice(offset), maxChars, offset),
    };
  }
}

export async function parseDuckDuckGoResults(
  html: string,
  maxResults: number,
): Promise<WebSearchHit[]> {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(html, { url: DEFAULT_SEARCH_ENDPOINT });
  const document = dom.window.document;
  const results: WebSearchHit[] = [];

  for (const node of Array.from(document.querySelectorAll(".result"))) {
    const link = node.querySelector("a.result__a");
    if (!link) continue;
    const title = normalizeWhitespace(link.textContent ?? "");
    let url: string;
    try {
      url = unwrapDuckDuckGoUrl(link.getAttribute("href") ?? "");
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      url = parsed.href;
    } catch {
      continue;
    }
    const snippet = normalizeWhitespace(node.querySelector(".result__snippet")?.textContent ?? "");
    if (title && url) results.push({ title, url, snippet });
    if (results.length >= maxResults) break;
  }
  return results;
}

function unwrapDuckDuckGoUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, DEFAULT_SEARCH_ENDPOINT);
    const target = parsed.searchParams.get("uddg");
    if (target) return target;
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

export function unwrapBingUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, BING_SEARCH_ENDPOINT);
    if (parsed.hostname.endsWith("bing.com") && parsed.pathname.startsWith("/ck/a")) {
      const encoded = parsed.searchParams.get("u");
      if (encoded && encoded.startsWith("a1")) {
        const payload = encoded.slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, "=");
        const decoded = Buffer.from(padded, "base64").toString("utf8");
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    }
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

export async function parseBingResults(html: string, maxResults: number): Promise<WebSearchHit[]> {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(html, { url: BING_SEARCH_ENDPOINT });
  const document = dom.window.document;
  const results: WebSearchHit[] = [];

  for (const node of Array.from(document.querySelectorAll("li.b_algo"))) {
    const link = node.querySelector("h2 a");
    if (!link) continue;
    const title = normalizeWhitespace(link.textContent ?? "");
    let url: string;
    try {
      url = unwrapBingUrl(link.getAttribute("href") ?? "");
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      url = parsed.href;
    } catch {
      continue;
    }
    const snippet = normalizeWhitespace(node.querySelector(".b_caption p, p")?.textContent ?? "");
    if (title && url) results.push({ title, url, snippet });
    if (results.length >= maxResults) break;
  }
  return results;
}

export async function extractReadableText(
  html: string,
  url: string,
): Promise<{ title: string; text: string }> {
  const readable = await extractWithReadability(html, url);
  if (readable) return readable;
  return stripHtmlFallback(html);
}

// Readability runs synchronously and slows sharply on element-heavy pages (tens of seconds past
// tens of thousands of elements), freezing the server. Bigger pages take the linear fallback.
const MAX_READABILITY_ELEMENTS = 10_000;

async function extractWithReadability(
  html: string,
  url: string,
): Promise<{ title: string; text: string } | null> {
  const { JSDOM } = await import("jsdom");
  try {
    const dom = new JSDOM(html, { url });
    const article = new Readability(dom.window.document, {
      maxElemsToParse: MAX_READABILITY_ELEMENTS,
    }).parse();
    if (article?.textContent && article.textContent.length > 0) {
      return {
        title: article.title?.trim() || "Untitled",
        text: normalizeArticleText(article.textContent),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Read visible text before and after removing elements selected by the caller. */
export async function htmlTextWithOmissions(
  html: string,
  omitSelector: string,
): Promise<{ text: string; filteredText: string }> {
  const { JSDOM } = await import("jsdom");
  // JSDOM runs no scripts and loads nothing unless asked to.
  const { document } = new JSDOM(html).window;
  for (const element of document.querySelectorAll("head, script, style, template")) {
    element.remove();
  }
  for (const element of document.querySelectorAll("br")) element.replaceWith("\n");
  for (const element of document.querySelectorAll("p, div, li, tr, h1, h2, h3, h4, h5, h6")) {
    element.append("\n");
  }
  const text = normalizeArticleText(document.body?.textContent ?? "");
  const omitted = document.querySelectorAll(omitSelector);
  if (!omitted.length) return { text, filteredText: text };
  for (const element of omitted) element.remove();
  return { text, filteredText: normalizeArticleText(document.body?.textContent ?? "") };
}

// These scans give the same result as the obvious regexes (/<title[^>]*>([\s\S]*?)<\/title>/i,
// /<script[^>]*>[\s\S]*?<\/script>/gi, /<[^>]+>/g), which backtrack quadratically on unclosed tags.
function stripHtmlFallback(html: string): { title: string; text: string } {
  const titleOpen = forwardSearch(html, "<title")(0);
  const titleEnd = titleOpen === -1 ? -1 : html.indexOf(">", titleOpen);
  const titleClose = titleEnd === -1 ? -1 : forwardSearch(html, "</title>")(titleEnd + 1);
  const title = titleClose === -1 ? "" : html.slice(titleEnd + 1, titleClose);
  return {
    title: normalizeWhitespace(title) || "Untitled",
    text: normalizeArticleText(stripTags(removeElements(removeElements(html, "script"), "style"))),
  };
}

/** Finds a case-insensitive literal at or after `from`; calls must not move backwards. */
function forwardSearch(text: string, literal: string): (from: number) => number {
  const pattern = new RegExp(literal, "gi");
  let found = -2;
  return (from) => {
    if (found === -1 || found >= from) return found;
    pattern.lastIndex = from;
    found = pattern.exec(text)?.index ?? -1;
    return found;
  };
}

function removeElements(html: string, name: string): string {
  const open = forwardSearch(html, `<${name}`);
  const end = forwardSearch(html, ">");
  const close = forwardSearch(html, `</${name}>`);
  let kept = "";
  let position = 0;
  for (;;) {
    const start = open(position);
    const startEnd = start === -1 ? -1 : end(start);
    const finish = startEnd === -1 ? -1 : close(startEnd + 1);
    // A later opener cannot find a closer this one missed.
    if (finish === -1) break;
    kept += html.slice(position, start);
    position = finish + name.length + 3;
  }
  return kept + html.slice(position);
}

function stripTags(html: string): string {
  let text = "";
  let position = 0;
  for (;;) {
    const start = html.indexOf("<", position);
    const end = start === -1 ? -1 : html.indexOf(">", start + 1);
    if (end === -1) break;
    // "<>" is text, not an empty tag.
    text += end === start + 1 ? html.slice(position, end) : `${html.slice(position, start)} `;
    position = end === start + 1 ? end : end + 1;
  }
  return text + html.slice(position);
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normalizeArticleText(text: string): string {
  // Collapse runs before trimming line ends: /[ \t]+\n/ rescans long runs quadratically.
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
