/**
 * Multi-style open-source icon catalog (6 distinct families via Iconify standard)
 * + deterministic server-side HTML icon hydrator (`<i data-loom-icon="lucide:cpu">`).
 *
 * Design rules:
 * - One locked icon family per generated webpage to guarantee stroke/corner consistency.
 * - Tier 1: Live batch fetch from Iconify JSON API (`api.iconify.design`) with in-memory cache.
 * - Tier 2: Offline built-in crisp 24x24 geometric SVG dictionary so air-gapped / sandboxed pages
 *   never render blank icon placeholders.
 */

export type IconFamilyId = "lucide" | "phosphor" | "tabler" | "remix" | "heroicons" | "solar";

export interface IconFamilySpec {
  readonly id: IconFamilyId;
  readonly iconifyPrefix: string;
  readonly label: string;
  readonly styleSummary: string;
  readonly defaultStroke: string;
  readonly bestFor: string;
  readonly sampleIcons: readonly string[];
}

export const DESIGNPOD_ICON_FAMILIES: readonly IconFamilySpec[] = [
  {
    id: "lucide",
    iconifyPrefix: "lucide",
    label: "Lucide（极简等宽线框）",
    styleSummary: "24×24 几何极简线条，圆角端点，克制清晰",
    defaultStroke: "1.5",
    bestFor: "科技 SaaS、AI 平台、开发者工具、极简现代官网",
    sampleIcons: [
      "cpu",
      "sparkles",
      "layers",
      "shield-check",
      "terminal",
      "activity",
      "arrow-right",
      "zap",
    ],
  },
  {
    id: "phosphor",
    iconifyPrefix: "ph",
    label: "Phosphor（6 档粗细含双色/实心）",
    styleSummary: "支持 light / regular / bold / fill / duotone，质感极为精工优雅",
    defaultStroke: "1.5",
    bestFor: "高端消费品牌、设计工作室、精致工具产品（可用 -duotone / -fill 后缀）",
    sampleIcons: [
      "sparkle-duotone",
      "cpu-duotone",
      "compass-duotone",
      "lightning-fill",
      "shield-check-duotone",
      "sliders-horizontal",
    ],
  },
  {
    id: "tabler",
    iconifyPrefix: "tabler",
    label: "Tabler（6000+ 严谨全业务符号）",
    styleSummary: "结构严谨、业务覆盖最全、视觉均匀稳定",
    defaultStroke: "1.5",
    bestFor: "企业级后台、金融风控、医疗政务、复杂多维数据看板",
    sampleIcons: [
      "chart-area-line",
      "database",
      "server-2",
      "lock-access",
      "building-bank",
      "adjustments-alt",
    ],
  },
  {
    id: "remix",
    iconifyPrefix: "ri",
    label: "Remix Icon（微圆润线面成对）",
    styleSummary: "中性亲和微圆润，所有图标均带 -line 与 -fill 成对变体",
    defaultStroke: "1.5",
    bestFor: "C 端消费应用、中文互联网产品、生活服务与社区",
    sampleIcons: [
      "sparkling-2-line",
      "compass-3-line",
      "heart-3-fill",
      "shopping-bag-3-line",
      "chat-smile-3-line",
      "user-star-line",
    ],
  },
  {
    id: "heroicons",
    iconifyPrefix: "heroicons",
    label: "Heroicons（Tailwind 官方利落紧凑）",
    styleSummary: "比例紧凑干练，带 20-solid / 24-outline 变体",
    defaultStroke: "1.5",
    bestFor: "现代 Web 应用、轻量仪表盘、表单与效率工具",
    sampleIcons: [
      "sparkles",
      "bolt",
      "command-line",
      "shield-check",
      "squares-2x2",
      "arrow-up-right",
    ],
  },
  {
    id: "solar",
    iconifyPrefix: "solar",
    label: "Solar（双色断线潮流设计感）",
    styleSummary: "大圆角断线与双色玻璃感（-bold-duotone / -line-duotone），潮流吸睛",
    defaultStroke: "1.5",
    bestFor: "新锐 AI 产品、创意机构、年轻化营销页与潮牌站点",
    sampleIcons: [
      "stars-minimalistic-bold-duotone",
      "cpu-bolt-bold-duotone",
      "shield-check-bold-duotone",
      "layers-minimalistic-bold-duotone",
    ],
  },
] as const;

const PREFIX_MAP: Record<string, string> = {
  lucide: "lucide",
  phosphor: "ph",
  ph: "ph",
  tabler: "tabler",
  remix: "ri",
  ri: "ri",
  heroicons: "heroicons",
  solar: "solar",
};

/** Offline crisp 24x24 fallback paths (stroke-based, currentColor) so hydration never fails offline. */
const OFFLINE_CORE_ICONS: Record<string, string> = {
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  sparkles:
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v3M17.5 4.5h3M5 17v2M4 18h2"/>',
  sparkle: '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>',
  "arrow-right": '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  "arrow-up-right": '<path d="M7 17L17 7"/><path d="M8 7h9v9"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  "check-circle": '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  layers:
    '<path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5l9 4.5 9-4.5"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/>',
  "shield-check":
    '<path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
  activity: '<path d="M3 12h4l2.5-7 5 14 2.5-7h4"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13 13 0 0 1 0 18 13 13 0 0 1 0-18z"/>',
  code: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  terminal: '<path d="M4 17l6-5-6-5M12 19h8"/>',
  sliders:
    '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  "bar-chart": '<path d="M5 20v-7M12 20V5M19 20v-11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  users:
    '<circle cx="9" cy="8" r="3.5"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14a5 5 0 0 1 5 5"/>',
  play: '<polygon points="7,5 19,12 7,19"/>',
  download: '<path d="M12 4v11M8 11l4 4 4-4M4 19h16"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  star: '<path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.9L12 3z"/>',
  heart:
    '<path d="M12 20s-7.5-4.7-9-9.5C1.9 6.9 4.5 4 7.7 4c1.9 0 3.4 1 4.3 2.4C12.9 5 14.4 4 16.3 4c3.2 0 5.8 2.9 4.7 6.5-1.5 4.8-9 9.5-9 9.5z"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4s2-1.5 2-6.5"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M4 7l8 6 8-6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
  "file-text": '<path d="M6 3h8l5 5v13H6V3z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.5"/><path d="M4 17l5-5 4 4 3-3 4 4"/>',
  music:
    '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  "chevron-right": '<path d="M9 6l6 6-6 6"/>',
  "chevron-down": '<path d="M6 9l6 6 6-6"/>',
  "external-link":
    '<path d="M14 4h6v6M10 14L20 4M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/>',
  database:
    '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  server:
    '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle cx="7" cy="7" r="0.8"/><circle cx="7" cy="17" r="0.8"/>',
  cloud: '<path d="M6.5 19h11a4.5 4.5 0 0 0 .8-8.9A6 6 0 0 0 6.8 8.3 4 4 0 0 0 6.5 19z"/>',
  compass:
    '<circle cx="12" cy="12" r="9"/><polygon points="15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5"/>',
  award: '<circle cx="12" cy="9" r="5"/><path d="M9 13.5L8 21l4-2 4 2-1-7.5"/>',
  "message-square": '<path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4V5z"/>',
};

interface CachedIconData {
  readonly body: string;
  readonly width: number;
  readonly height: number;
  readonly isStrokeFallback?: boolean;
}

const iconifyCache = new Map<string, CachedIconData>();

function normalizeIconSpec(raw: string): { prefix: string; name: string } {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned.includes(":")) {
    const [rawPrefix, rawName] = cleaned.split(":", 2);
    const prefix = PREFIX_MAP[rawPrefix || "lucide"] ?? rawPrefix ?? "lucide";
    return { prefix, name: (rawName || "sparkles").replace(/[^a-z0-9-]/g, "") };
  }
  return { prefix: "lucide", name: cleaned.replace(/[^a-z0-9-]/g, "") || "sparkles" };
}

function lookupOfflineFallback(name: string): CachedIconData {
  const base = name
    .replace(/-(duotone|fill|bold|light|thin|line|outline|solid|minimalistic)$/g, "")
    .replace(/-(2|3)$/g, "");
  const body =
    OFFLINE_CORE_ICONS[name] ??
    OFFLINE_CORE_ICONS[base] ??
    Object.entries(OFFLINE_CORE_ICONS).find(([k]) => base.includes(k) || k.includes(base))?.[1] ??
    OFFLINE_CORE_ICONS.sparkles!;
  return { body, width: 24, height: 24, isStrokeFallback: true };
}

async function fetchIconifyBatch(
  prefix: string,
  names: readonly string[],
  timeoutMs = 3500,
): Promise<void> {
  const missing = names.filter((n) => !iconifyCache.has(`${prefix}:${n}`));
  if (missing.length === 0) return;

  const url = `https://api.iconify.design/${encodeURIComponent(prefix)}.json?icons=${encodeURIComponent(missing.join(","))}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return;
    const json = (await res.json()) as {
      width?: number;
      height?: number;
      icons?: Record<string, { body: string; width?: number; height?: number }>;
    };
    const defaultW = json.width ?? 24;
    const defaultH = json.height ?? 24;
    for (const [iconName, iconVal] of Object.entries(json.icons ?? {})) {
      if (iconVal?.body) {
        iconifyCache.set(`${prefix}:${iconName}`, {
          body: iconVal.body,
          width: iconVal.width ?? defaultW,
          height: iconVal.height ?? defaultH,
        });
      }
    }
  } catch {
    // Offline or network timeout: gracefully fall back to offline core paths below.
  } finally {
    clearTimeout(timer);
  }
}

function extractAttr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

const ICON_TAG_RE =
  /<(i|span)\b([^>]*?\bdata-(?:loom-)?icon\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)(?:\/>|>\s*<\/\1>)/gi;

export interface HydrateIconsResult {
  readonly html: string;
  readonly replacedCount: number;
  readonly onlineHits: number;
  readonly offlineFallbacks: number;
  readonly familiesUsed: readonly string[];
}

/**
 * Replaces semantic `<i data-loom-icon="lucide:cpu"></i>` or `<span data-icon="ph:sparkle-duotone"></span>`
 * placeholders with crisp, zero-dependency inline `<svg>` elements.
 */
export async function hydrateLoomIconsInHtml(
  html: string,
  options?: { allowNetwork?: boolean; timeoutMs?: number },
): Promise<HydrateIconsResult> {
  if (!html || !/data-(?:loom-)?icon=/i.test(html)) {
    return { html, replacedCount: 0, onlineHits: 0, offlineFallbacks: 0, familiesUsed: [] };
  }

  // Mask <script> and <style> blocks so JS template literals containing `<i data-loom-icon="...">`
  // are NEVER corrupted during HTML icon hydration.
  const preservedBlocks: string[] = [];
  let scriptManipulatesIconHost = false;
  const maskedHtml = html.replace(
    /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (block, tagName: string) => {
      if (
        tagName.toLowerCase() === "script" &&
        /(?:querySelector(?:All)?\([^)]*data-(?:loom-)?icon|setAttribute\([^)]*data-(?:loom-)?icon)/i.test(
          block,
        )
      ) {
        scriptManipulatesIconHost = true;
      }
      const token = `<!--__LOOM_ICON_MASK_${preservedBlocks.length}__-->`;
      preservedBlocks.push(block);
      return token;
    },
  );

  const matches: Array<{ full: string; attrs: string; rawSpec: string }> = [];
  for (const m of maskedHtml.matchAll(ICON_TAG_RE)) {
    matches.push({ full: m[0], attrs: m[2] || "", rawSpec: (m[3] || m[4] || "").trim() });
  }
  if (matches.length === 0) {
    return { html, replacedCount: 0, onlineHits: 0, offlineFallbacks: 0, familiesUsed: [] };
  }

  const byPrefix = new Map<string, Set<string>>();
  for (const item of matches) {
    const { prefix, name } = normalizeIconSpec(item.rawSpec);
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, new Set());
    byPrefix.get(prefix)!.add(name);
  }

  if (options?.allowNetwork !== false) {
    await Promise.all(
      [...byPrefix.entries()].map(([prefix, names]) =>
        fetchIconifyBatch(prefix, [...names], options?.timeoutMs ?? 3500),
      ),
    );
  }

  let replacedCount = 0;
  let onlineHits = 0;
  let offlineFallbacks = 0;
  const familiesUsed = new Set<string>();

  const hydratedMasked = maskedHtml.replace(
    ICON_TAG_RE,
    (_full, tag: string, attrs: string, specDbl?: string, specSgl?: string) => {
      const rawSpec = (specDbl || specSgl || "").trim();
      const { prefix, name } = normalizeIconSpec(rawSpec);
      familiesUsed.add(prefix);

      const cached = iconifyCache.get(`${prefix}:${name}`);
      const iconData = cached ?? lookupOfflineFallback(name);
      if (cached) onlineHits++;
      else offlineFallbacks++;
      replacedCount++;

      const idAttr = extractAttr(attrs, "id");
      const cls = extractAttr(attrs, "class");
      const style = extractAttr(attrs, "style");
      const size = extractAttr(attrs, "data-size") || "1em";
      const stroke = extractAttr(attrs, "data-stroke") || "1.5";
      const ariaLabel = extractAttr(attrs, "aria-label");

      const svgAttrs = [
        'xmlns="http://www.w3.org/2000/svg"',
        `viewBox="0 0 ${iconData.width} ${iconData.height}"`,
        `width="${size}"`,
        `height="${size}"`,
        !scriptManipulatesIconHost && idAttr ? `id="${idAttr}"` : "",
        `data-loom-icon-resolved="${prefix}:${name}"`,
        !scriptManipulatesIconHost && cls ? `class="${cls}"` : "",
        !scriptManipulatesIconHost && style
          ? `style="${style}"`
          : 'style="display:inline-block;vertical-align:-0.125em;flex-shrink:0;"',
        ariaLabel ? `role="img" aria-label="${ariaLabel}"` : 'aria-hidden="true"',
        iconData.isStrokeFallback
          ? `fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"`
          : 'fill="currentColor"',
      ]
        .filter(Boolean)
        .join(" ");

      const body =
        !iconData.isStrokeFallback && stroke !== "2"
          ? iconData.body.replace(/stroke-width="2"/g, `stroke-width="${stroke}"`)
          : iconData.body;

      const svgMarkup = `<svg ${svgAttrs}>${body}</svg>`;
      if (scriptManipulatesIconHost) {
        // Keep the original host element (id, class, data-loom-icon) intact when page JS queries/mutates it.
        const cleanTag = tag.toLowerCase();
        return `<${cleanTag}${attrs} data-loom-icon-resolved="${prefix}:${name}">${svgMarkup}</${cleanTag}>`;
      }
      return svgMarkup;
    },
  );

  const nextHtml = hydratedMasked.replace(
    /<!--__LOOM_ICON_MASK_(\d+)__-->/g,
    (_m, idxStr: string) => preservedBlocks[Number(idxStr)] ?? "",
  );

  return {
    html: nextHtml,
    replacedCount,
    onlineHits,
    offlineFallbacks,
    familiesUsed: [...familiesUsed],
  };
}
