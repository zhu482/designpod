/**
 * Zero-dependency lightweight XML (RSS 2.0 / Atom) and HTML attribute/tag helpers
 * replacing cheerio for daily-report and Jimeng SSR parsing.
 */

export interface XmlNode {
  readonly attrs: Readonly<Record<string, string>>;
  readonly innerXml: string;
}

export function decodeBasicXmlText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export function parseTagAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of attrText.matchAll(attrRe)) {
    const name = (match[1] ?? "").toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    if (name) attrs[name] = decodeBasicXmlText(val);
  }
  return attrs;
}

/** Find matching <tag ...>...</tag> blocks (case-insensitive, supports namespaces like media:thumbnail). */
export function extractTagBlocks(xml: string, tagName: string): XmlNode[] {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pairRe = new RegExp(`<${escaped}(?:\\s+([^>]*?))?(?:/>|>([\\s\\S]*?)</${escaped}>)`, "gi");
  const out: XmlNode[] = [];
  for (const match of xml.matchAll(pairRe)) {
    out.push({
      attrs: parseTagAttrs(match[1] ?? ""),
      innerXml: match[2] ?? "",
    });
  }
  return out;
}

/** First matching tag's decoded text (or empty string). */
export function firstTagText(xml: string, tagName: string): string {
  const blocks = extractTagBlocks(xml, tagName);
  if (blocks.length === 0) return "";
  const inner = blocks[0]!.innerXml;
  const unwrapped = inner.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeBasicXmlText(unwrapped.replace(/<[^>]+>/g, " ")).trim();
}

/** First matching tag's raw inner XML/CDATA content (without stripping inner HTML tags). */
export function firstTagRaw(xml: string, tagName: string): string {
  const blocks = extractTagBlocks(xml, tagName);
  if (blocks.length === 0) return "";
  return blocks[0]!.innerXml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

export function extractHtmlImgSrcs(html: string): string[] {
  const urls: string[] = [];
  const imgRe = /<img\b([^>]*?)>/gi;
  for (const match of html.matchAll(imgRe)) {
    const attrs = parseTagAttrs(match[1] ?? "");
    const candidate = attrs.src || attrs["data-src"] || attrs["data-original"];
    if (candidate) urls.push(candidate.trim());
  }
  return urls;
}

export function extractScriptBodies(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    out.push(match[1] ?? "");
  }
  return out;
}

export function extractMetaContent(html: string, keys: readonly string[]): string | undefined {
  const metaRe = /<meta\b([^>]*?)>/gi;
  const keySet = new Set(keys.map((k) => k.toLowerCase()));
  const byKey = new Map<string, string>();
  for (const match of html.matchAll(metaRe)) {
    const attrs = parseTagAttrs(match[1] ?? "");
    const prop = (attrs.property || attrs.name || "").toLowerCase();
    const content = attrs.content?.trim();
    if (prop && content && keySet.has(prop) && !byKey.has(prop)) {
      byKey.set(prop, content);
    }
  }
  for (const key of keys) {
    const found = byKey.get(key.toLowerCase());
    if (found) return found;
  }
  return undefined;
}
