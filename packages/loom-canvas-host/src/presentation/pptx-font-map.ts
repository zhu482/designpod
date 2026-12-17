const PPTX_GENERIC_FONT_RE =
  /^(?:system-ui|-apple-system|blinkmacsystemfont|ui-sans-serif|ui-serif|ui-monospace|sans-serif|serif|monospace)$/i;
const PPTX_CJK_FONT_RE =
  /(?:pingfang|hiragino|yahei|songti|stsong|kaiti|stkaiti|fangsong|heiti|simsun|simhei|noto\s*(?:sans|serif)\s*(?:sc|cjk)|source\s*han|lxgw|kinghwa|huiwen|zhuque|shanggu|smiley|dingtalk|alimama|chill\s*g|maple\s*mono|[\u4e00-\u9fff])/i;

/**
 * Splits a computed CSS `font-family` stack into PowerPoint-compatible `<a:latin>` and `<a:ea>`
 * typefaces: strips `" Variable"` suffixes (which desktop PowerPoint cannot match) and assigns
 * a style-matched system CJK fallback (`Songti SC` for serif/mincho/fangsong, `Kaiti SC` for
 * kai/calligraphy, `PingFang SC` for sans/display) so exported decks keep their visual voice.
 */
export function resolvePptxFonts(raw: string): { readonly latin: string; readonly ea: string } {
  const tokens = raw
    .split(",")
    .map((part) => part.replace(/["']/g, "").trim())
    .filter((token) => token.length > 0 && !PPTX_GENERIC_FONT_RE.test(token));

  const cleaned = tokens.map((token) => token.replace(/\s+Variable$/i, "").trim());
  const latin = cleaned[0] || "PingFang SC";

  const explicitEa = cleaned.find((token) => PPTX_CJK_FONT_RE.test(token));
  if (explicitEa) {
    if (
      /(?:noto\s*serif|source\s*han\s*serif|kinghwa|huiwen|zhuque|fangsong|songti|stsong|simsun)/i.test(
        explicitEa,
      )
    ) {
      return { latin, ea: /songti|stsong|simsun/i.test(explicitEa) ? explicitEa : "Songti SC" };
    }
    if (/(?:wenkai|kaiti|stkaiti|dongfangdakai)/i.test(explicitEa)) {
      return { latin, ea: /kaiti/i.test(explicitEa) ? explicitEa : "Kaiti SC" };
    }
    if (/(?:pingfang|yahei|hiragino|heiti)/i.test(explicitEa)) {
      return { latin, ea: explicitEa };
    }
    return { latin, ea: "PingFang SC" };
  }

  const stackLower = raw.toLowerCase();
  if (
    /(?<!sans-)serif\b|playfair|instrument|cormorant|fraunces|newsreader|garamond|georgia|song|mincho/i.test(
      stackLower,
    )
  ) {
    return { latin, ea: "Songti SC" };
  }
  if (/kaiti|wenkai/i.test(stackLower)) {
    return { latin, ea: "Kaiti SC" };
  }
  return { latin, ea: "PingFang SC" };
}
