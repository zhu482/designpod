const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  sbquo: "‚", bdquo: "„", laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", deg: "°", times: "×", divide: "÷", euro: "€", pound: "£", yen: "¥",
  cent: "¢", sect: "§", para: "¶", dagger: "†", Dagger: "‡", prime: "′", Prime: "″", minus: "−",
  shy: "", zwj: "", zwnj: "", iexcl: "¡", iquest: "¿", frac12: "½", frac14: "¼", frac34: "¾",
  eacute: "é", Eacute: "É", egrave: "è", agrave: "à", aacute: "á", acirc: "â", auml: "ä", ouml: "ö",
  uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", ccedil: "ç", ntilde: "ñ", oacute: "ó",
  iacute: "í", uacute: "ú", ecirc: "ê", ocirc: "ô", larr: "←", rarr: "→", uarr: "↑", darr: "↓",
};

export function decodeHtmlEntities(text: string): string {
  return (text ?? "").replace(/&(#[xX][0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return m;
      if (code === 0xa0) return " ";
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    return NAMED_ENTITIES[body] ?? m;
  });
}

function stripTags(text: string): string {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

const TAIL_PATTERNS: RegExp[] = [
  /\s*Continue reading(?: on [^»]*)?\s*»?\s*$/i,
  /\s*The post .{1,300}? appeared first on .{1,200}$/i,
  /\s*\[?(?:Read|Learn) more(?: here)?\s*(?:»|›|→|\.{3}|…)?\]?\s*$/i,
  /\s*\[(?:…|\.\.\.|&hellip;)\]\s*$/,
  /\s*阅读(?:全文|原文|更多)\s*»?\s*$/,
];

export function stripBoilerplateTails(text: string): string {
  let out = text.trim();
  for (let guard = 0; guard < 4; guard += 1) {
    const before = out;
    for (const re of TAIL_PATTERNS) out = out.replace(re, "").trim();
    if (out === before) break;
  }
  return out;
}

export function cleanSummary(html: string, limit = 600): string {
  const once = decodeHtmlEntities(stripTags(html ?? ""));
  const text = stripTags(once)
    .replace(/https?:\/\/medium\.com\/media\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripBoilerplateTails(text).slice(0, limit).trim();
}
