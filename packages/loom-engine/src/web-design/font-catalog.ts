/**
 * Dynamic font lookup, pairing selection, prompt menu builder, and HTML webfont injector.
 * Curated 33-font definitions live in `./font-catalog-data.js`.
 */

import type { FontMood, FontPairingPreset, WebFontEntry } from "./font-catalog-data.js";
import { DESIGNPOD_FONT_CATALOG, DESIGNPOD_FONT_PAIRINGS } from "./font-catalog-data.js";
import type { WebpageTrack } from "./inspiration-retriever.js";

export type { FontMood, FontPairingPreset, WebFontEntry } from "./font-catalog-data.js";
export { DESIGNPOD_FONT_CATALOG, DESIGNPOD_FONT_PAIRINGS } from "./font-catalog-data.js";

function getEntryStylesheetUrls(entry: WebFontEntry): readonly string[] {
  if (entry.stylesheetUrls && entry.stylesheetUrls.length > 0) {
    return entry.stylesheetUrls;
  }
  return entry.stylesheetUrl ? [entry.stylesheetUrl] : [];
}

function normalizeFontLookupKey(raw: string): string {
  return raw.replace(/["'`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

const FONT_LOOKUP_INDEX: ReadonlyMap<string, WebFontEntry> = (() => {
  const map = new Map<string, WebFontEntry>();
  for (const entry of DESIGNPOD_FONT_CATALOG) {
    const keys = [
      entry.id,
      entry.name,
      entry.loadedFamily,
      ...entry.cssFamily.split(","),
      ...(entry.aliases ?? []),
    ];
    for (const rawKey of keys) {
      const key = normalizeFontLookupKey(rawKey);
      if (key && !map.has(key)) {
        map.set(key, entry);
      }
    }
  }
  return map;
})();

/** Resolves a single font name or alias to its curated catalog entry, if present. */
export function resolveCatalogFont(name: string | undefined): WebFontEntry | undefined {
  if (!name) return undefined;
  return FONT_LOOKUP_INDEX.get(normalizeFontLookupKey(name));
}

/**
 * Extracts curated catalog fonts explicitly referenced in CSS (`font-family:` / `--*font*:`),
 * `DESIGN.md` typography blocks, or explicit hints. Uses exact token lookup (linear-time,
 * zero false matches on body prose words like "interface" or "synergy").
 */
export function detectReferencedCatalogFonts(
  sources: {
    readonly html?: string | undefined;
    readonly designSystemText?: string | undefined;
    readonly fontFamilyHint?: string | undefined;
  },
  maxFonts = 6,
): readonly WebFontEntry[] {
  const found: WebFontEntry[] = [];
  const seenIds = new Set<string>();

  const addFromStack = (stack: string | undefined): void => {
    if (!stack || found.length >= maxFonts) return;
    for (const part of stack.split(",")) {
      const cleaned = part.replace(/!important/gi, "").trim();
      const entry = resolveCatalogFont(cleaned);
      if (entry && !seenIds.has(entry.id)) {
        seenIds.add(entry.id);
        found.push(entry);
        if (found.length >= maxFonts) return;
      }
    }
  };

  if (sources.fontFamilyHint) {
    addFromStack(sources.fontFamilyHint);
  }

  if (sources.html) {
    const cssChunks: string[] = [];
    for (const m of sources.html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
      if (m[1]) cssChunks.push(m[1]);
    }
    for (const m of sources.html.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const val = m[1] ?? m[2];
      if (val && /font/i.test(val)) cssChunks.push(val);
    }
    const combinedCss = cssChunks.join("\n");
    for (const m of combinedCss.matchAll(
      /(?:font-family|--[a-z0-9_-]*font[a-z0-9_-]*)\s*:\s*([^;}\r\n]+)/gi,
    )) {
      addFromStack(m[1]);
    }
  }

  if (sources.designSystemText) {
    for (const m of sources.designSystemText.matchAll(
      /(?:fontFamily|substitute|fallback|font-family|--[a-z0-9_-]*font[a-z0-9_-]*)\s*:\s*([^;}\r\n]+)/gi,
    )) {
      addFromStack(m[1]);
    }
  }

  return found;
}

export function searchFontCatalog(options?: {
  query?: string;
  mood?: FontMood;
  language?: "zh-CN" | "latin" | "mono";
}): readonly WebFontEntry[] {
  const q = (options?.query ?? "").trim().toLowerCase();
  return DESIGNPOD_FONT_CATALOG.filter((entry) => {
    if (options?.mood && !entry.moods.includes(options.mood)) return false;
    if (options?.language && entry.language !== options.language) return false;
    if (!q) return true;
    return (
      entry.id.includes(q) ||
      entry.name.toLowerCase().includes(q) ||
      entry.loadedFamily.toLowerCase().includes(q) ||
      entry.traits.toLowerCase().includes(q) ||
      entry.category.includes(q) ||
      Boolean(entry.aliases?.some((a) => a.toLowerCase().includes(q)))
    );
  });
}

export function pickFontPairing(hint?: {
  fontFamily?: string;
  mood?: FontMood;
  designSystemText?: string;
  track?: WebpageTrack;
}): FontPairingPreset {
  if (hint?.mood) {
    const direct = DESIGNPOD_FONT_PAIRINGS.find((p) => p.mood === hint.mood);
    if (direct) return direct;
  }
  // B-side admin consoles & dashboards ALWAYS lock crisp sans-serif + tabular mono (never editorial serif!)
  if (hint?.track === "b-side-admin") {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "swiss-finance")!;
  }
  if (hint?.track === "b-side-dashboard") {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "tech-precision")!;
  }
  // Extract explicit primary display/body font declarations from BOTH legacy YAML (`fontFamily:`)
  // and v6 CSS tokens (`--font-display:` / `--font-body:` / `--loom-font-*`), skipping bare `var(...)`
  // indirections and secondary utility vars (`--font-serif`) so sans-serif brands never misclassify.
  const dsText = hint?.designSystemText ?? "";
  const yamlFontMatches = Array.from(dsText.matchAll(/fontFamily:\s*["']?([^"'\r\n]+)["']?/gi)).map(
    (m) => m[1] || "",
  );
  const cssFontMatches = Array.from(
    dsText.matchAll(/--(?:loom-)?font-(?:display|body)\s*:\s*([^;}\r\n]+)/gi),
  )
    .map((m) => (m[1] || "").trim())
    .filter((v) => v.length > 0 && !/^var\(/i.test(v));
  const explicitFonts =
    `${hint?.fontFamily ?? ""} ${[...cssFontMatches, ...yamlFontMatches].slice(0, 6).join(" ")}`
      .trim()
      .toLowerCase();
  const target = explicitFonts || dsText.toLowerCase();

  if (/cormorant|静奢|quiet\s*luxury/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "quiet-luxury")!;
  }
  if (/kinghwa|京华老宋|huiwen|汇文明朝/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "vintage-editorial")!;
  }
  if (/zhuque|朱雀仿宋/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "oriental-poetic")!;
  }
  if (/wenkai|文楷|kaiti|楷/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "humanist-warm")!;
  }
  if (/shanggu|尚古圆|975maru|outfit/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "friendly-consumer")!;
  }
  if (
    /(?<!sans-)serif\b|playfair|instrument|fraunces|newsreader|georgia|garamond|times|song|宋|明朝|slab|domaine|antique|editorial\s+magazine/i.test(
      target,
    )
  ) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "editorial-magazine")!;
  }
  if (/ibm\s*plex/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "engineering-blueprint")!;
  }
  if (/space grotesk/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "tech-keynote")!;
  }
  if (/smiley|得意|syne|bebas|dingtalk|钉钉进步|brutalist|display\s+bold|unbounded/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "creative-bold")!;
  }
  if (/geist|neo\s*xihei|霞鹜新晰黑/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "vercel-swiss")!;
  }
  if (/jakarta|plus\s+jakarta|sora|manrope|dm\s*sans|bricolage|mist|obsidian/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "modern-studio")!;
  }
  if (/stripe|sohne|inter|sf\s+pro|helvetica|neue|cursor/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "tech-precision")!;
  }
  return DESIGNPOD_FONT_PAIRINGS[0]!;
}

/**
 * Concise, static, cache-friendly font menu injected into Webpage, App UI, and PPT prompts so
 * models know every verified commercial-free webfont DesignPod can auto-load on demand.
 */
export function buildCompactFontMenuPrompt(
  scope: "webpage" | "presentation" | "all" = "all",
): string {
  const scopeHint =
    scope === "presentation"
      ? "整套 PPT 锁定 2 个字族（展示+正文）+ 1 个等宽数字字族，写进 `DESIGN.md` 或 `:root` 的 `--loom-font-display` / `--loom-font-body` / `--loom-font-mono`。"
      : "全页锁定最多 2 个字族（展示+正文）+ 1 个等宽字族，写进 `:root` 的 `--loom-font-display` / `--loom-font-body` / `--loom-font-mono`（绑定 `DESIGN.md` 时严格遵循其字体）。";
  return [
    "[DesignPod 内置免费商用字体库（按名写进 CSS/DESIGN.md 即自动注入高速在线 WOFF2，无需手写外链）]",
    `- ${scopeHint}`,
    "- 现代精工 / SaaS / 科技：西文 `Inter`、`Geist`、`Plus Jakarta Sans`、`DM Sans`、`Manrope`、`Sora`、`IBM Plex Sans`；中文 `Noto Sans SC`（思源黑体，可变字重）、`LXGW Neo XiHei`（霞鹜新晰黑，轻盈细洁）、`Chill G Sans`（寒蝉高黑体）。",
    "- 杂志编辑 / 静奢画册 / 文化空间：西文 `Instrument Serif`、`Playfair Display`、`Cormorant Garamond`、`Fraunces`、`Newsreader`；中文 `Noto Serif SC`（思源宋体，可变字重）、`KingHwaOldSong`（京华老宋体，复古出版）、`Huiwen-mincho`（汇文明朝体，铅印文艺）、`Zhuque Fangsong`（朱雀仿宋，新中式清雅）。",
    "- 温暖人文 / 亲和消费：西文 `Outfit`、`Bricolage Grotesque`；中文 `LXGW WenKai`（霞鹜文楷，书卷人文）、`Shanggu Round`（尚古圆体，温润亲和）。",
    "- 先锋品牌 / 发布会首屏展示（仅限主标题/超大数字，严禁正文）：西文 `Space Grotesk`、`Syne`、`Bebas Neue`；中文 `Smiley Sans`（得意黑）、`DingTalk JinBuTi`（钉钉进步体）、`Alimama DongFangDaKai`（阿里妈妈东方大楷，限国风/博物馆封面）。",
    "- 等宽数字 / 代码标注：`JetBrains Mono`、`Geist Mono`、`IBM Plex Mono`、`Maple Mono CN`（中文等宽）。",
  ].join("\n");
}

const GENERIC_SYSTEM_FONT_TOKEN_RE =
  /^(?:pingfang\s*sc|hiragino\s*sans\s*gb|microsoft\s*yahei|ms\s*yh|noto\s*sans\s*cjk\s*sc|source\s*han\s*sans\s*sc|helvetica(?:\s*neue)?|arial|segoe\s*ui|roboto|-apple-system|blinkmacsystemfont|sf\s*pro(?:\s*(?:display|text))?|system-ui|ui-sans-serif|sans-serif|serif|monospace|ui-monospace|songti\s*sc|simsun|simhei|heiti\s*sc)$/i;

/** Returns true when a CSS font stack lists ONLY generic/system fonts and no real webfont. */
function isSystemOnlyFontStack(raw: string | undefined): boolean {
  if (!raw) return true;
  const tokens = raw
    .split(",")
    .map((part) => part.replace(/["']/g, "").trim())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every((token) => GENERIC_SYSTEM_FONT_TOKEN_RE.test(token));
}

function spliceLoadedAliasesIntoFontStack(
  stackValue: string,
  entries: readonly WebFontEntry[],
): string {
  const parts = stackValue.split(",");
  const existingKeys = new Set(parts.map((p) => normalizeFontLookupKey(p)));
  const entryMap = new Map<string, WebFontEntry>();
  for (const entry of entries) {
    for (const alias of [entry.name, ...(entry.aliases ?? [])]) {
      const k = normalizeFontLookupKey(alias);
      if (k && k !== normalizeFontLookupKey(entry.loadedFamily)) {
        entryMap.set(k, entry);
      }
    }
  }
  if (entryMap.size === 0) return stackValue;

  let changed = false;
  const out: string[] = [];
  for (const part of parts) {
    out.push(part);
    const key = normalizeFontLookupKey(part.replace(/!important/gi, ""));
    const matched = entryMap.get(key);
    if (matched) {
      const loadedKey = normalizeFontLookupKey(matched.loadedFamily);
      if (!existingKeys.has(loadedKey)) {
        existingKeys.add(loadedKey);
        out.push(` "${matched.loadedFamily}"`);
        changed = true;
      }
    }
  }
  return changed ? out.join(",") : stackValue;
}

/**
 * Ensures author CSS stacks referencing canonical aliases (e.g. `"Fraunces"`, `"Noto Serif SC"`)
 * seamlessly fall through to the exact loaded `@font-face` family (`"Fraunces Variable"`,
 * `"Noto Serif CJK"`) without mutating the author's primary token order or cascade.
 */
function ensureLoadedFamilyAliasesInHtml(html: string, entries: readonly WebFontEntry[]): string {
  const needsAlias = entries.filter((e) =>
    (e.aliases ?? []).some(
      (a) => normalizeFontLookupKey(a) !== normalizeFontLookupKey(e.loadedFamily),
    ),
  );
  if (needsAlias.length === 0) return html;

  const rewriteCssText = (css: string): string =>
    css.replace(
      /((?:font-family|--[a-z0-9_-]*font[a-z0-9_-]*)\s*:\s*)([^;}\r\n]+)/gi,
      (_full, prefix: string, value: string) =>
        `${prefix}${spliceLoadedAliasesIntoFontStack(value, needsAlias)}`,
    );

  return html
    .replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      (_full, open: string, body: string, close: string) =>
        `${open}${rewriteCssText(body)}${close}`,
    )
    .replace(/(\bstyle\s*=\s*")([^"]*)(")/gi, (_full, open: string, body: string, close: string) =>
      /font/i.test(body) ? `${open}${rewriteCssText(body)}${close}` : _full,
    );
}

/**
 * Injects reliable online open-source webfont links (with local safe fallback stacks)
 * plus universal typography craft discipline (balanced headings, tabular numerals, smoothing).
 * Automatically detects and loads ANY curated catalog font referenced by the author or DESIGN.md.
 * Idempotent: will not duplicate if already injected.
 */
export function injectWebFontsIntoHtml(
  html: string,
  options?: {
    pairing?: FontPairingPreset;
    fontFamilyHint?: string;
    designSystemText?: string;
    track?: WebpageTrack;
    enableOnlineLinks?: boolean;
  },
): {
  html: string;
  pairingId: string;
  injectedLinks: number;
  detectedFontIds?: readonly string[];
} {
  if (!html) {
    return { html, pairingId: options?.pairing?.id ?? "existing", injectedLinks: 0 };
  }
  const hasCraftStyle = html.includes('data-loom-webfont-bundle="true"');

  const authorDisplayFont = html.match(/--loom-font-display\s*:\s*([^;}\r\n]+)/i)?.[1]?.trim();
  const authorBodyFont = html.match(/--loom-font-body\s*:\s*([^;}\r\n]+)/i)?.[1]?.trim();
  const authorMonoFont = html.match(/--loom-font-mono\s*:\s*([^;}\r\n]+)/i)?.[1]?.trim();
  const displayIsSystemOnly = isSystemOnlyFontStack(authorDisplayFont);
  const bodyIsSystemOnly = isSystemOnlyFontStack(authorBodyFont);
  const monoIsSystemOnly = isSystemOnlyFontStack(authorMonoFont);
  const detectedAuthorFontHint = [
    displayIsSystemOnly ? "" : authorDisplayFont,
    bodyIsSystemOnly ? "" : authorBodyFont,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  const pairing =
    options?.pairing ??
    pickFontPairing({
      fontFamily: options?.fontFamilyHint || detectedAuthorFontHint || undefined,
      designSystemText: options?.designSystemText,
      track: options?.track,
    });

  // Detect any curated catalog fonts explicitly referenced in HTML CSS or DESIGN.md
  const referencedFonts = detectReferencedCatalogFonts({
    html,
    designSystemText: options?.designSystemText,
    fontFamilyHint: options?.fontFamilyHint,
  });

  const activeFonts: WebFontEntry[] = [];
  const activeIds = new Set<string>();
  const addActive = (entry: WebFontEntry): void => {
    if (!activeIds.has(entry.id)) {
      activeIds.add(entry.id);
      activeFonts.push(entry);
    }
  };
  for (const font of referencedFonts) {
    addActive(font);
  }
  // Ensure the fallback pairing is also loaded whenever display/body/mono vars need fallback
  // or no matching CJK/Latin/Mono webfont was explicitly declared.
  const hasExplicitLatin = referencedFonts.some((f) => f.language === "latin");
  const hasExplicitCjk = referencedFonts.some((f) => f.language === "zh-CN");
  const hasExplicitMono = referencedFonts.some((f) => f.language === "mono");
  if (!hasExplicitLatin || displayIsSystemOnly) {
    addActive(pairing.display);
  }
  if (!hasExplicitCjk) {
    addActive(pairing.body);
  }
  if (!hasExplicitMono || monoIsSystemOnly) {
    addActive(pairing.mono);
  }

  const enableOnline = options?.enableOnlineLinks !== false;
  const urls = new Set<string>();
  if (enableOnline) {
    for (const font of activeFonts) {
      for (const url of getEntryStylesheetUrls(font)) {
        if (!html.includes(url)) {
          urls.add(url);
        }
      }
    }
  }

  const linkTags = [...urls]
    .map(
      (url) =>
        `<link rel="stylesheet" href="${url}" crossorigin="anonymous" media="print" onload="this.media='all'" />`,
    )
    .join("\n  ");

  if (hasCraftStyle && urls.size === 0) {
    return {
      html,
      pairingId: options?.pairing?.id ?? "existing",
      injectedLinks: 0,
      detectedFontIds: activeFonts.map((f) => f.id),
    };
  }

  // Upgrade bare system-only `--loom-font-*` declarations so generated pages/decks never
  // accidentally clobber the bundled editorial/display webfonts with plain PingFang/Arial.
  let normalizedHtml = ensureLoadedFamilyAliasesInHtml(html, activeFonts);
  const displayValue = `${pairing.display.cssFamily}, ${pairing.body.cssFamily}, ${pairing.display.localFallback}`;
  const bodyValue = `${pairing.display.cssFamily}, ${pairing.body.cssFamily}, ${pairing.body.localFallback}`;
  const monoValue = `${pairing.mono.cssFamily}, ${pairing.mono.localFallback}`;
  if (authorDisplayFont && displayIsSystemOnly) {
    normalizedHtml = normalizedHtml.replace(
      /(--loom-font-display\s*:\s*)([^;}\r\n]+)/gi,
      `$1${displayValue}`,
    );
  }
  if (authorBodyFont && bodyIsSystemOnly && !hasExplicitCjk) {
    normalizedHtml = normalizedHtml.replace(
      /(--loom-font-body\s*:\s*)([^;}\r\n]+)/gi,
      `$1${bodyValue}`,
    );
  }
  if (authorMonoFont && monoIsSystemOnly) {
    normalizedHtml = normalizedHtml.replace(
      /(--loom-font-mono\s*:\s*)([^;}\r\n]+)/gi,
      `$1${monoValue}`,
    );
  }

  // Only declare fallback font CSS variables that the page author has NOT already defined,
  // so bespoke typography chosen by the author (e.g. serif editorial pairings) is never clobbered.
  const rootVarLines: string[] = [];
  if (!authorDisplayFont) {
    rootVarLines.push(`    --loom-font-display: ${displayValue};`);
  }
  if (!authorBodyFont) {
    rootVarLines.push(`    --loom-font-body: ${bodyValue};`);
  }
  if (!authorMonoFont) {
    rootVarLines.push(`    --loom-font-mono: ${monoValue};`);
  }
  const rootBlock = rootVarLines.length > 0 ? `  :root {\n${rootVarLines.join("\n")}\n  }\n` : "";

  const craftStyle = hasCraftStyle
    ? ""
    : `<style data-loom-webfont-bundle="true">
${rootBlock}  html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
  h1, h2, h3 { text-wrap: balance; text-rendering: optimizeLegibility; }
  table, td, th, code, pre, [data-tabular="true"], .tabular-nums { font-variant-numeric: tabular-nums; }
</style>`;

  const payload = [linkTags, craftStyle].filter(Boolean).join("\n  ");
  // Insert before the first <style> inside <head> when present so author styles always win cascade.
  const headMatch = /<head\b[^>]*>[\s\S]*?<\/head>/i.exec(normalizedHtml);
  if (headMatch) {
    const headContent = headMatch[0];
    const firstStyleIdx = headContent.search(/<style\b/i);
    const updatedHead =
      firstStyleIdx >= 0
        ? `${headContent.slice(0, firstStyleIdx)}${payload}\n  ${headContent.slice(firstStyleIdx)}`
        : headContent.replace(/<\/head>/i, `  ${payload}\n</head>`);
    return {
      html: `${normalizedHtml.slice(0, headMatch.index)}${updatedHead}${normalizedHtml.slice(headMatch.index + headContent.length)}`,
      pairingId: pairing.id,
      injectedLinks: urls.size,
      detectedFontIds: activeFonts.map((f) => f.id),
    };
  }
  if (/<html\b[^>]*>/i.test(normalizedHtml)) {
    return {
      html: normalizedHtml.replace(/<html\b[^>]*>/i, (m) => `${m}<head>\n  ${payload}\n</head>`),
      pairingId: pairing.id,
      injectedLinks: urls.size,
      detectedFontIds: activeFonts.map((f) => f.id),
    };
  }
  return {
    html: `${payload}\n${normalizedHtml}`,
    pairingId: pairing.id,
    injectedLinks: urls.size,
    detectedFontIds: activeFonts.map((f) => f.id),
  };
}
