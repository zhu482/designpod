/**
 * Curated open-source & commercial-free webfont catalog for Loom Web Design:
 * - Local zero-latency fallback stacks for offline / intranet safety
 * - Online fast-loading China-accessible WOFF2 stylesheets (ZeoSeven Fonts + jsDelivr Fontsource)
 * - Automatic typography craft CSS injection (balanced display wrapping, tabular numbers, CJK legibility)
 */

import type { WebpageTrack } from "./inspiration-retriever.js";

export type FontMood =
  | "tech-dark"
  | "modern-saas"
  | "editorial-serif"
  | "humanist-warm"
  | "swiss-finance"
  | "creative-brand";

export interface WebFontEntry {
  readonly id: string;
  readonly name: string;
  readonly cssFamily: string;
  readonly language: "zh-CN" | "latin" | "mono";
  readonly category: "sans" | "serif" | "display" | "handwriting" | "mono";
  readonly license: string;
  readonly moods: readonly FontMood[];
  readonly traits: string;
  readonly stylesheetUrl?: string;
  readonly localFallback: string;
}

export interface FontPairingPreset {
  readonly id: string;
  readonly label: string;
  readonly mood: FontMood;
  readonly description: string;
  readonly display: WebFontEntry;
  readonly body: WebFontEntry;
  readonly mono: WebFontEntry;
}

const CJK_SANS_FALLBACK =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, sans-serif';
const CJK_SERIF_FALLBACK =
  '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif';
const MONO_SAFE_FALLBACK =
  '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace';

export const DESIGNPOD_FONT_CATALOG: readonly WebFontEntry[] = [
  {
    id: "inter",
    name: "Inter",
    cssFamily: '"Inter"',
    language: "latin",
    category: "sans",
    license: "SIL OFL 1.1",
    moods: ["tech-dark", "modern-saas", "swiss-finance"],
    traits: "精准中性、极佳屏幕可读性、支持等宽数字特性，现代 SaaS 与开发者工具标配",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/inter@5/index.min.css",
    localFallback: `-apple-system, BlinkMacSystemFont, "SF Pro Text", ${CJK_SANS_FALLBACK}`,
  },
  {
    id: "plus-jakarta-sans",
    name: "Plus Jakarta Sans",
    cssFamily: '"Plus Jakarta Sans"',
    language: "latin",
    category: "sans",
    license: "SIL OFL 1.1",
    moods: ["modern-saas", "creative-brand"],
    traits: "几何微圆润、大标题极富现代设计感，适合 AI 产品与新锐品牌官网",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/plus-jakarta-sans@5/index.min.css",
    localFallback: `-apple-system, BlinkMacSystemFont, "SF Pro Display", ${CJK_SANS_FALLBACK}`,
  },
  {
    id: "space-grotesk",
    name: "Space Grotesk",
    cssFamily: '"Space Grotesk"',
    language: "latin",
    category: "display",
    license: "SIL OFL 1.1",
    moods: ["creative-brand", "tech-dark"],
    traits: "科技棱角与包豪斯几何性格鲜明，适合潮牌科技、创意工作室大标题",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/space-grotesk@5/index.min.css",
    localFallback: `"SF Pro Display", ${CJK_SANS_FALLBACK}`,
  },
  {
    id: "instrument-serif",
    name: "Instrument Serif",
    cssFamily: '"Instrument Serif"',
    language: "latin",
    category: "serif",
    license: "SIL OFL 1.1",
    moods: ["editorial-serif", "humanist-warm"],
    traits: "瘦长优雅的杂志衬线大标题，极适合人文编辑、建筑、高端消费品牌",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/instrument-serif@5/index.min.css",
    localFallback: `Georgia, "Times New Roman", ${CJK_SERIF_FALLBACK}`,
  },
  {
    id: "playfair-display",
    name: "Playfair Display",
    cssFamily: '"Playfair Display"',
    language: "latin",
    category: "serif",
    license: "SIL OFL 1.1",
    moods: ["editorial-serif", "creative-brand"],
    traits: "高对比度经典画报衬线，适合奢华品牌、时尚与策展型专题页",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/playfair-display@5/index.min.css",
    localFallback: `Georgia, ${CJK_SERIF_FALLBACK}`,
  },
  {
    id: "cormorant-garamond",
    name: "Cormorant Garamond",
    cssFamily: '"Cormorant Garamond"',
    language: "latin",
    category: "serif",
    license: "SIL OFL 1.1",
    moods: ["editorial-serif", "humanist-warm"],
    traits: "纤细高雅的静奢建筑画册衬线，极适合安缦式酒店、建筑空间与高端生活提案",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/cormorant-garamond@5/index.min.css",
    localFallback: `Georgia, ${CJK_SERIF_FALLBACK}`,
  },
  {
    id: "ibm-plex-sans",
    name: "IBM Plex Sans",
    cssFamily: '"IBM Plex Sans"',
    language: "latin",
    category: "sans",
    license: "SIL OFL 1.1",
    moods: ["tech-dark", "swiss-finance"],
    traits: "冷静克制的工业工程无衬线，适合大厂技术发布会、架构蓝图与精密数据报告",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/ibm-plex-sans@5/index.min.css",
    localFallback: `-apple-system, BlinkMacSystemFont, "SF Pro Text", ${CJK_SANS_FALLBACK}`,
  },
  {
    id: "jetbrains-mono",
    name: "JetBrains Mono",
    cssFamily: '"JetBrains Mono"',
    language: "mono",
    category: "mono",
    license: "SIL OFL 1.1",
    moods: ["tech-dark", "modern-saas", "swiss-finance"],
    traits: "高 x 高度等宽字体，数字与代码极清晰，适合控制台、金融指标与工程标注",
    stylesheetUrl: "https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono@5/index.min.css",
    localFallback: MONO_SAFE_FALLBACK,
  },
  {
    id: "noto-sans-sc",
    name: "思源黑体 (Noto Sans SC)",
    cssFamily: '"Noto Sans SC"',
    language: "zh-CN",
    category: "sans",
    license: "SIL OFL 1.1",
    moods: ["tech-dark", "modern-saas", "swiss-finance"],
    traits: "最稳重的开源现代黑体，国内 WOFF2 动态分片极速加载，全场景正文与标题通吃",
    stylesheetUrl: "https://fontsapi.zeoseven.com/292/main/result.css",
    localFallback: CJK_SANS_FALLBACK,
  },
  {
    id: "noto-serif-sc",
    name: "思源宋体 (Noto Serif SC)",
    cssFamily: '"Noto Serif SC"',
    language: "zh-CN",
    category: "serif",
    license: "SIL OFL 1.1",
    moods: ["editorial-serif", "humanist-warm"],
    traits: "典雅端庄的杂志级中文衬线，配建筑/人文/品牌故事大标题高级感拉满",
    stylesheetUrl: "https://fontsapi.zeoseven.com/285/main/result.css",
    localFallback: CJK_SERIF_FALLBACK,
  },
  {
    id: "lxgw-wenkai",
    name: "霞鹜文楷 (LXGW WenKai)",
    cssFamily: '"LXGW WenKai"',
    language: "zh-CN",
    category: "handwriting",
    license: "SIL OFL 1.1",
    moods: ["humanist-warm", "editorial-serif"],
    traits: "温润清爽的人文楷黑体，极具纸面书卷气，适合博客、文化产品与温暖品牌",
    stylesheetUrl: "https://fontsapi.zeoseven.com/442/main/result.css",
    localFallback: `"Kaiti SC", "STKaiti", ${CJK_SERIF_FALLBACK}`,
  },
  {
    id: "smiley-sans",
    name: "得意黑 (Smiley Sans)",
    cssFamily: '"Smiley Sans"',
    language: "zh-CN",
    category: "display",
    license: "SIL OFL 1.1",
    moods: ["creative-brand"],
    traits: "略带斜切张力的现代创意窄黑标题字，适合潮牌活动、创意作品集首屏大字",
    stylesheetUrl: "https://fontsapi.zeoseven.com/69/main/result.css",
    localFallback: CJK_SANS_FALLBACK,
  },
] as const;

function fontById(id: string): WebFontEntry {
  return DESIGNPOD_FONT_CATALOG.find((f) => f.id === id) ?? DESIGNPOD_FONT_CATALOG[0]!;
}

export const DESIGNPOD_FONT_PAIRINGS: readonly FontPairingPreset[] = [
  {
    id: "tech-precision",
    label: "极客精工暗黑 / 现代 SaaS",
    mood: "tech-dark",
    description: "Inter + 思源黑体 + JetBrains Mono，适合 Linear / Vercel 类开发者工具与 AI 平台",
    display: fontById("inter"),
    body: fontById("noto-sans-sc"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "modern-studio",
    label: "新锐 AI 工作室 / 现代消费",
    mood: "modern-saas",
    description: "Plus Jakarta Sans + 思源黑体 + JetBrains Mono，圆润克制且富有设计张力",
    display: fontById("plus-jakarta-sans"),
    body: fontById("noto-sans-sc"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "editorial-magazine",
    label: "人文杂志 / 建筑与高端品牌",
    mood: "editorial-serif",
    description: "Instrument Serif + 思源宋体 + JetBrains Mono，衬线大标题拉出画报呼吸感",
    display: fontById("instrument-serif"),
    body: fontById("noto-serif-sc"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "humanist-warm",
    label: "温暖人文 / 内容与独立品牌",
    mood: "humanist-warm",
    description: "Instrument Serif + 霞鹜文楷 + JetBrains Mono，温和亲近有温度",
    display: fontById("instrument-serif"),
    body: fontById("lxgw-wenkai"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "swiss-finance",
    label: "瑞士精密 / 金融与数据看板",
    mood: "swiss-finance",
    description: "Inter + 思源黑体 + JetBrains Mono，强调等宽数字与高密度清晰层级",
    display: fontById("inter"),
    body: fontById("noto-sans-sc"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "tech-keynote",
    label: "大厂硬件发布会 / 极简工业",
    mood: "tech-dark",
    description: "Space Grotesk + 思源黑体 + JetBrains Mono，几何大标题配纯净无衬线正文（绝不用斜体得意黑当正文）",
    display: fontById("space-grotesk"),
    body: fontById("noto-sans-sc"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "quiet-luxury",
    label: "静奢画册 / 建筑与高端空间",
    mood: "editorial-serif",
    description: "Cormorant Garamond + 思源宋体 + JetBrains Mono，纤细温润画册气韵",
    display: fontById("cormorant-garamond"),
    body: fontById("noto-serif-sc"),
    mono: fontById("jetbrains-mono"),
  },
  {
    id: "creative-bold",
    label: "创意潮牌 / 视觉冲击专题",
    mood: "creative-brand",
    description: "Space Grotesk + 思源黑体 + JetBrains Mono，干净现代几何张力",
    display: fontById("space-grotesk"),
    body: fontById("noto-sans-sc"),
    mono: fontById("jetbrains-mono"),
  },
] as const;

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
      entry.traits.toLowerCase().includes(q) ||
      entry.category.includes(q)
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
  // Extract explicit fontFamily values from DESIGN.md YAML first so generic prose words
  // like "balanced-editorial" or "editorial photography" do not misclassify sans-serif brands.
  const dsText = hint?.designSystemText ?? "";
  const yamlFontMatches = Array.from(dsText.matchAll(/fontFamily:\s*["']?([^"'\r\n]+)["']?/gi)).map(
    (m) => m[1] || "",
  );
  const explicitFonts = `${hint?.fontFamily ?? ""} ${yamlFontMatches.slice(0, 4).join(" ")}`
    .trim()
    .toLowerCase();
  const target = explicitFonts || dsText.toLowerCase();

  if (/cormorant|静奢|quiet\s*luxury/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "quiet-luxury")!;
  }
  if (/wenkai|文楷|kaiti|楷/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "humanist-warm")!;
  }
  if (
    /(?<!sans-)serif\b|playfair|instrument|georgia|garamond|times|song|宋|明朝|slab|domaine|antique|editorial\s+magazine/i.test(
      target,
    )
  ) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "editorial-magazine")!;
  }
  if (/space grotesk|ibm\s*plex/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "tech-keynote")!;
  }
  if (/smiley|得意|brutalist|display\s+bold|syne|unbounded/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "creative-bold")!;
  }
  if (/jakarta|plus\s+jakarta|sora|manrope|outfit|mist|obsidian/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "modern-studio")!;
  }
  if (/stripe|sohne|inter|geist|sf\s+pro|helvetica|neue|cursor/i.test(target)) {
    return DESIGNPOD_FONT_PAIRINGS.find((p) => p.id === "tech-precision")!;
  }
  return DESIGNPOD_FONT_PAIRINGS[0]!;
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

/**
 * Injects reliable online open-source webfont links (with local safe fallback stacks)
 * plus universal typography craft discipline (balanced headings, tabular numerals, smoothing).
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
): { html: string; pairingId: string; injectedLinks: number } {
  if (!html || html.includes('data-loom-webfont-bundle="true"')) {
    return { html, pairingId: options?.pairing?.id ?? "existing", injectedLinks: 0 };
  }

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

  const enableOnline = options?.enableOnlineLinks !== false;
  const urls = new Set<string>();
  if (enableOnline) {
    for (const font of [pairing.display, pairing.body, pairing.mono]) {
      if (font.stylesheetUrl && !html.includes(font.stylesheetUrl)) {
        urls.add(font.stylesheetUrl);
      }
    }
  }

  const linkTags = [...urls]
    .map((url) => `<link rel="stylesheet" href="${url}" crossorigin="anonymous" />`)
    .join("\n  ");

  // Upgrade bare system-only `--loom-font-*` declarations so generated pages/decks never
  // accidentally clobber the bundled editorial/display webfonts with plain PingFang/Arial.
  let normalizedHtml = html;
  const displayValue = `${pairing.display.cssFamily}, ${pairing.body.cssFamily}, ${pairing.display.localFallback}`;
  const bodyValue = `${pairing.display.cssFamily}, ${pairing.body.cssFamily}, ${pairing.body.localFallback}`;
  const monoValue = `${pairing.mono.cssFamily}, ${pairing.mono.localFallback}`;
  if (authorDisplayFont && displayIsSystemOnly) {
    normalizedHtml = normalizedHtml.replace(
      /(--loom-font-display\s*:\s*)([^;}\r\n]+)/gi,
      `$1${displayValue}`,
    );
  }
  if (authorBodyFont && bodyIsSystemOnly) {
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

  const craftStyle = `<style data-loom-webfont-bundle="true">
${rootBlock}  html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; text-rendering: optimizeLegibility; }
  h1, h2, h3 { text-wrap: balance; }
  p, li { text-wrap: pretty; }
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
    };
  }
  if (/<html\b[^>]*>/i.test(normalizedHtml)) {
    return {
      html: normalizedHtml.replace(/<html\b[^>]*>/i, (m) => `${m}<head>\n  ${payload}\n</head>`),
      pairingId: pairing.id,
      injectedLinks: urls.size,
    };
  }
  return {
    html: `${payload}\n${normalizedHtml}`,
    pairingId: pairing.id,
    injectedLinks: urls.size,
  };
}
