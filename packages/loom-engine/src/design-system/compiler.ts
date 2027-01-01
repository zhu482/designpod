import type {
  DesignSystemAuditGates,
  DesignSystemAuditReport,
  DesignSystemCompositionSpec,
  DesignSystemContrastAuditSummary,
  DesignSystemDepth,
  DesignSystemFacets,
  DesignSystemGranularity,
  DesignSystemMotionToken,
  DesignSystemPageArchetype,
  DesignSystemParsedView,
  DesignSystemSpecIR,
  DesignSystemThemeColors,
  DesignSystemThemeKey,
  DesignSystemTypographyTier,
  DesignSystemV3Blueprint,
} from "@designpod/canvas-contracts/design-system";
import { DESIGN_SYSTEM_REQUIRED_THEME_KEYS } from "@designpod/canvas-contracts/design-system";

export interface CompiledDesignSystemResult {
  readonly markdown: string;
  readonly tokensCss: string;
  readonly designTokensJson: string;
  readonly parsed: DesignSystemParsedView;
  readonly audit: DesignSystemAuditReport;
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const CJK_FALLBACK = "PingFang SC, Microsoft YaHei, sans-serif";
const MONO_FALLBACK = "ui-monospace, SFMono-Regular, Menlo, monospace";

const V6_MODULAR_ACTS_RE =
  /(?:^##\s+(?:9\.\s+[^\r\n]*(?:Modular\s+Acts|Full-Site|整站多幕)|2\.\s+MODULAR\s+ACTS)|^###\s+Act\s+[0-9]+)/im;

/**
 * Single source of truth for L2 2x2 depth classification (`full` vs `visual`).
 * Legacy v2.4 / v3.0 / v4.0 documents always resolve to `"visual"` with zero file migration.
 */
export function resolveDesignSystemDepth(input: {
  readonly schema?: string | undefined;
  readonly schemaVersion?: string | undefined;
  readonly explicitDepth?: string | undefined;
  readonly actsTotal?: number | undefined;
  readonly markdown?: string | undefined;
}): DesignSystemDepth {
  const rawDepth = (input.explicitDepth || "").trim().toLowerCase();
  if (rawDepth === "full" || rawDepth === "full-site") return "full";
  if (rawDepth === "visual" || rawDepth === "simple") return "visual";

  const isV6OrV7 =
    input.schema === "loom.design-system/v6" ||
    input.schema === "loom.design-system/v7" ||
    String(input.schemaVersion ?? "").trim() === "6.0" ||
    String(input.schemaVersion ?? "").trim() === "7.0";
  if (!isV6OrV7) return "visual";

  if (typeof input.actsTotal === "number" && input.actsTotal >= 2) return "full";
  if (input.markdown && V6_MODULAR_ACTS_RE.test(input.markdown)) return "full";
  return "visual";
}

function extractCssRootColorsFallback(markdown: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const orderedHexes: Array<[string, string]> = [];
  for (const rootMatch of markdown.matchAll(/:root\s*\{([\s\S]*?)\}/gi)) {
    for (const m of rootMatch[1]!.matchAll(/--([a-z0-9_-]+)\s*:\s*([^;}\r\n]+)/gi)) {
      const key = m[1]!.toLowerCase();
      const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(m[2]!);
      if (!hex) continue;
      const raw = hex[0]!;
      const norm =
        raw.length === 4
          ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toUpperCase()
          : raw.toUpperCase();
      if (!(key in vars)) {
        vars[key] = norm;
        orderedHexes.push([key, norm]);
      }
    }
  }
  if (orderedHexes.length === 0) return {};
  const out: Record<string, string> = {};
  const pick = (...keys: string[]) => keys.map((k) => vars[k]).find(Boolean);
  const pickByRe = (re: RegExp) => orderedHexes.find(([k]) => re.test(k))?.[1];

  const bg =
    pick(
      "surface-base",
      "bg-canvas",
      "bg-page",
      "bg-base",
      "bg-w",
      "bg",
      "canvas",
      "background",
      "w",
    ) || pickByRe(/^(?:bg|surface|canvas)(?:[-_]|$)/);
  const surface =
    pick(
      "surface-subtle",
      "surface-card",
      "bg-surface-soft",
      "bg-surface",
      "bg-a",
      "surface",
      "surface-1",
      "card",
      "a",
    ) || pickByRe(/(?:surface|card|panel|elev|subtle|soft)/);
  const ink =
    pick("ink-primary", "ink", "fg", "text-primary", "ik-d", "id") ||
    pickByRe(/^(?:ink|ik|fg|text)(?:[-_]|$)/);
  const inkMuted =
    pick("ink-muted", "ink-secondary", "ik-m", "im", "muted", "text-muted") ||
    pickByRe(/(?:muted|secondary|subtle-ink)/);
  const primary =
    pick("surface-accent", "accent-primary", "accent", "primary", "brand", "ac-lk", "alk") ||
    pickByRe(/(?:accent|primary|brand)/);
  const onPrimary = pick("ink-on-accent", "on-primary");
  const border =
    pick("border-subtle", "hairline", "border", "ln-l", "ll") ||
    pickByRe(/(?:border|hairline|divider|outline|line)/);

  if (bg) out.background = bg;
  if (surface) out.surface = surface;
  if (ink) out["on-background"] = ink;
  if (inkMuted) out["on-surface-variant"] = inkMuted;
  if (primary) out.primary = primary;
  if (onPrimary) out["on-primary"] = onPrimary;
  if (border) out["outline-variant"] = border;
  // Fallback: if author used ultra-short variable names, still surface first measured color as background
  if (Object.keys(out).length === 0) {
    out.background = orderedHexes[0]![1];
  }
  return out;
}

export function hexToRgb(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const h = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

function relLum(rgb: Rgb): number {
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(rgb.r) + 0.7152 * c(rgb.g) + 0.0722 * c(rgb.b);
}

export function contrastHex(fgHex: string, bgHex: string): number {
  const f = hexToRgb(fgHex);
  const b = hexToRgb(bgHex);
  if (!f || !b) return 1;
  const l1 = relLum(f);
  const l2 = relLum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function mixHex(aHex: string, bHex: string, t: number): string {
  const a = hexToRgb(aHex);
  const b = hexToRgb(bHex);
  if (!a || !b) return aHex;
  return rgbToHex({
    r: a.r * (1 - t) + b.r * t,
    g: a.g * (1 - t) + b.g * t,
    b: a.b * (1 - t) + b.b * t,
  });
}

function pickBestOn(bgHex: string): string {
  return contrastHex("#FFFFFF", bgHex) >= contrastHex("#111318", bgHex) ? "#FFFFFF" : "#111318";
}

export function ensureContrastPair(
  fgHex: string,
  bgHex: string,
  minRatio = 4.5,
): { fg: string; bg: string; tuned: boolean } {
  if (contrastHex(fgHex, bgHex) >= minRatio) {
    return { fg: fgHex.toUpperCase(), bg: bgHex.toUpperCase(), tuned: false };
  }
  const anchors =
    contrastHex("#FFFFFF", bgHex) >= contrastHex("#0A0B0E", bgHex)
      ? ["#FFFFFF", "#0A0B0E"]
      : ["#0A0B0E", "#FFFFFF"];
  for (const anchor of anchors) {
    if (contrastHex(anchor, bgHex) < minRatio) continue;
    for (let i = 1; i <= 24; i++) {
      const cand = mixHex(fgHex, anchor, i / 24);
      if (contrastHex(cand, bgHex) >= minRatio) {
        return { fg: cand, bg: bgHex.toUpperCase(), tuned: true };
      }
    }
    return { fg: anchor, bg: bgHex.toUpperCase(), tuned: true };
  }
  // Mid-luminance saturated brand colors (e.g. bright red / orange): subtly darken bg (<=12% luminance steps)
  for (let i = 1; i <= 16; i++) {
    const darkerBg = mixHex(bgHex, "#08090A", i * 0.025);
    if (contrastHex("#FFFFFF", darkerBg) >= minRatio) {
      return { fg: "#FFFFFF", bg: darkerBg, tuned: true };
    }
  }
  return { fg: "#FFFFFF", bg: mixHex(bgHex, "#08090A", 0.35), tuned: true };
}

function fillMissingThemeKeys(
  partial: Partial<DesignSystemThemeColors>,
  polarity: "light" | "dark",
): DesignSystemThemeColors {
  const isDark = polarity === "dark";
  const bg = partial.background || (isDark ? "#111318" : "#F5F5F7");
  const surface = partial.surface || (isDark ? "#1A1B1F" : "#FFFFFF");
  const primary = partial.primary || (isDark ? "#F5F5F7" : "#141518");
  const secondary = partial.secondary || (isDark ? "#A1A5AE" : "#5B5E66");
  const onBg = partial["on-background"] || (isDark ? "#F5F5F7" : "#141518");
  const onSurface = partial["on-surface"] || onBg;
  const defaults: DesignSystemThemeColors = {
    primary,
    "on-primary": partial["on-primary"] || pickBestOn(primary),
    "primary-container": partial["primary-container"] || mixHex(primary, surface, 0.8),
    "on-primary-container": partial["on-primary-container"] || onSurface,
    secondary,
    "on-secondary": partial["on-secondary"] || pickBestOn(secondary),
    "secondary-container": partial["secondary-container"] || (isDark ? "#26282E" : "#ECEEF1"),
    "on-secondary-container": partial["on-secondary-container"] || onSurface,
    success: partial.success || (isDark ? "#4ADE80" : "#15803D"),
    "on-success": partial["on-success"] || (isDark ? "#052E16" : "#FFFFFF"),
    "success-container": partial["success-container"] || (isDark ? "#14532D" : "#DCFCE7"),
    "on-success-container": partial["on-success-container"] || (isDark ? "#DCFCE7" : "#14532D"),
    warning: partial.warning || (isDark ? "#FBBF24" : "#B45309"),
    "on-warning": partial["on-warning"] || (isDark ? "#451A03" : "#FFFFFF"),
    "warning-container": partial["warning-container"] || (isDark ? "#78350F" : "#FEF3C7"),
    "on-warning-container": partial["on-warning-container"] || (isDark ? "#FEF3C7" : "#78350F"),
    error: partial.error || (isDark ? "#FFB4AB" : "#BA1A1A"),
    "on-error": partial["on-error"] || (isDark ? "#690005" : "#FFFFFF"),
    "error-container": partial["error-container"] || (isDark ? "#93000A" : "#FFDAD6"),
    "on-error-container": partial["on-error-container"] || (isDark ? "#FFDAD6" : "#93000A"),
    background: bg,
    "on-background": onBg,
    surface,
    "surface-container-lowest": partial["surface-container-lowest"] || bg,
    "surface-container-low": partial["surface-container-low"] || mixHex(bg, surface, 0.45),
    "surface-container": partial["surface-container"] || mixHex(surface, bg, 0.35),
    "surface-container-high":
      partial["surface-container-high"] ||
      (isDark ? mixHex(surface, "#FFFFFF", 0.1) : mixHex(surface, "#000000", 0.08)),
    "on-surface": onSurface,
    "on-surface-variant": partial["on-surface-variant"] || (isDark ? "#A1A5AE" : "#5B5E66"),
    outline: partial.outline || (isDark ? "#757880" : "#8E929B"),
    "outline-variant": partial["outline-variant"] || (isDark ? "#2E3037" : "#E6E7EB"),
  };
  const out = {} as DesignSystemThemeColors;
  for (const k of DESIGN_SYSTEM_REQUIRED_THEME_KEYS) {
    out[k] = (partial[k] || defaults[k]).toUpperCase();
  }
  return out;
}

const AUDIT_PAIRS: ReadonlyArray<readonly [DesignSystemThemeKey, DesignSystemThemeKey, number]> = [
  ["on-primary", "primary", 4.5],
  ["on-primary-container", "primary-container", 4.5],
  ["on-secondary", "secondary", 4.5],
  ["on-secondary-container", "secondary-container", 4.5],
  ["on-success", "success", 4.5],
  ["on-success-container", "success-container", 4.5],
  ["on-warning", "warning", 4.5],
  ["on-warning-container", "warning-container", 4.5],
  ["on-error", "error", 4.5],
  ["on-error-container", "error-container", 4.5],
  ["on-background", "background", 4.5],
  ["on-surface", "surface", 4.5],
  ["on-surface-variant", "surface", 4.5],
];

function tuneThemeContrast(theme: DesignSystemThemeColors): DesignSystemContrastAuditSummary {
  let beforePass = 0;
  let afterPass = 0;
  const fixes: string[] = [];
  for (const [fgKey, bgKey, req] of AUDIT_PAIRS) {
    const rawRatio = contrastHex(theme[fgKey], theme[bgKey]);
    if (rawRatio >= req) beforePass++;
    const res = ensureContrastPair(theme[fgKey], theme[bgKey], req);
    if (res.tuned) {
      fixes.push(
        `${fgKey} on ${bgKey}: (${theme[fgKey]}/${theme[bgKey]} ${rawRatio.toFixed(2)}) -> (${res.fg}/${res.bg} ${contrastHex(res.fg, res.bg).toFixed(2)})`,
      );
      theme[fgKey] = res.fg;
      theme[bgKey] = res.bg;
    }
    if (contrastHex(theme[fgKey], theme[bgKey]) >= req) afterPass++;
  }
  return { total: AUDIT_PAIRS.length, beforePass, afterPass, fixes };
}

function measureThemeContrast(
  theme: Readonly<Record<string, string>>,
): DesignSystemContrastAuditSummary {
  let pass = 0;
  for (const [fgKey, bgKey, req] of AUDIT_PAIRS) {
    const fg = theme[fgKey];
    const bg = theme[bgKey];
    if (fg && bg && contrastHex(fg, bg) >= req) pass++;
  }
  return { total: AUDIT_PAIRS.length, beforePass: pass, afterPass: pass, fixes: [] };
}

function quoteYaml(val: string | number | boolean): string {
  return JSON.stringify(String(val ?? ""));
}

function renderFlatMapYaml(obj: Readonly<Record<string, string>>, indent = "    "): string {
  return Object.entries(obj)
    .map(([k, v]) => `${indent}${k}: ${quoteYaml(v)}`)
    .join("\n");
}

function renderNestedYaml(obj: Readonly<Record<string, unknown>>, indent = "  "): string {
  return Object.entries(obj)
    .map(([k, v]) => {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        return `${indent}${k}:\n${renderNestedYaml(v as Record<string, unknown>, `${indent}  `)}`;
      }
      if (typeof v === "boolean" || typeof v === "number") {
        return `${indent}${k}: ${String(v)}`;
      }
      return `${indent}${k}: ${quoteYaml(String(v ?? ""))}`;
    })
    .join("\n");
}

function parseYamlScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    try {
      return trimmed.startsWith('"') ? JSON.parse(trimmed) : trimmed.slice(1, -1);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function splitTopLevelYamlCommas(inner: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      cur += ch;
      if (ch === quote && inner[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "{" || ch === "[" || ch === "(") {
      depth++;
      cur += ch;
    } else if (ch === "}" || ch === "]" || ch === ")") {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseInlineYamlValue(rawVal: string): unknown {
  // Strip trailing inline comment outside quotes
  let cleaned = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < rawVal.length; i++) {
    const ch = rawVal[i]!;
    if (quote) {
      cleaned += ch;
      if (ch === quote && rawVal[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cleaned += ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(rawVal[i - 1]!))) {
      break;
    } else {
      cleaned += ch;
    }
  }
  const val = cleaned.trim();
  if (val.startsWith("[") && val.endsWith("]")) {
    const inner = val.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevelYamlCommas(inner).map((item) => parseInlineYamlValue(item));
  }
  if (val.startsWith("{") && val.endsWith("}")) {
    const inner = val.slice(1, -1).trim();
    const map: Record<string, unknown> = {};
    if (!inner) return map;
    for (const entry of splitTopLevelYamlCommas(inner)) {
      const idx = entry.indexOf(":");
      if (idx === -1) continue;
      const k = entry
        .slice(0, idx)
        .trim()
        .replace(/^["']|["']$/g, "");
      const v = entry.slice(idx + 1).trim();
      if (k) map[k] = parseInlineYamlValue(v);
    }
    return map;
  }
  return parseYamlScalar(val);
}

/**
 * Lightweight deterministic YAML subset parser for DESIGN.md frontmatter and fenced blocks.
 * Supports nested maps, inline arrays (`["a", "b"]`), and inline flow maps (`{ font: "Inter" }`).
 */
export function parseYamlSubset(src: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const stack: Array<{
    indent: number;
    obj: Record<string, unknown>;
    lastKey?: string;
  }> = [{ indent: -1, obj: root }];
  let blockScalar: {
    obj: Record<string, unknown>;
    key: string;
    baseIndent: number;
    lines: string[];
  } | null = null;

  const flushBlockScalar = () => {
    if (!blockScalar) return;
    blockScalar.obj[blockScalar.key] = blockScalar.lines.join(" ").trim();
    blockScalar = null;
  };

  for (const rawLine of src.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const indent = rawLine.search(/\S/);
    if (blockScalar) {
      if (!trimmed) {
        continue;
      }
      if (indent > blockScalar.baseIndent) {
        blockScalar.lines.push(trimmed);
        continue;
      }
      flushBlockScalar();
    }
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("- ")) {
      while (stack.length > 1 && indent < stack[stack.length - 1]!.indent) {
        stack.pop();
      }
      // If we are inside an empty placeholder object created for `key:\n  - item`, convert it to an array on its parent.
      if (stack.length > 1) {
        const top = stack[stack.length - 1]!;
        const holder = stack[stack.length - 2]!;
        if (
          holder.lastKey &&
          holder.obj[holder.lastKey] === top.obj &&
          Object.keys(top.obj).length === 0
        ) {
          holder.obj[holder.lastKey] = [];
          stack.pop();
        }
      }
      const target = stack[stack.length - 1]!;
      const seqKey = target.lastKey;
      if (seqKey && Array.isArray(target.obj[seqKey])) {
        (target.obj[seqKey] as unknown[]).push(parseInlineYamlValue(trimmed.slice(2)));
      }
      continue;
    }
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1]!.indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1]!;
    parent.lastKey = key;
    if (rawVal === ">" || rawVal === "|" || rawVal === ">-" || rawVal === "|-") {
      blockScalar = { obj: parent.obj, key, baseIndent: indent, lines: [] };
    } else if (rawVal === "" || rawVal.startsWith("#")) {
      const child: Record<string, unknown> = {};
      parent.obj[key] = child;
      stack.push({ indent, obj: child });
    } else {
      parent.obj[key] = parseInlineYamlValue(rawVal);
    }
  }
  flushBlockScalar();
  return root;
}

function asStringMap(val: unknown): Record<string, string> {
  if (!val || typeof val !== "object" || Array.isArray(val)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = String(v);
    }
  }
  return out;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : ""))
    .filter(Boolean);
}

function extractMarkdownSection(markdown: string, headingPattern: RegExp): string {
  const match = headingPattern.exec(markdown);
  if (!match) return "";
  const rest = markdown.slice(match.index + match[0].length);
  const nextHeading = /\r?\n##\s+/.exec(rest);
  return (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim();
}

function extractLabeledBullets(sectionText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of sectionText.split(/\r?\n/)) {
    const m = /^\s*-\s+\*\*(.+?)\*\*[：:]\s*(.+)$/.exec(line);
    if (m) {
      out[m[1]!.trim()] = m[2]!.trim();
    }
  }
  return out;
}

function extractNumberedOrPlainBullets(sectionText: string, afterLabel?: RegExp): string[] {
  let scope = sectionText;
  if (afterLabel) {
    const m = afterLabel.exec(sectionText);
    if (!m) return [];
    scope = sectionText.slice(m.index + m[0].length);
    const nextSection = /\r?\n-\s+\*\*|\r?\n```|\r?\n###\s+/.exec(scope);
    if (nextSection) scope = scope.slice(0, nextSection.index);
  }
  const items: string[] = [];
  for (const line of scope.split(/\r?\n/)) {
    const m = /^\s*(?:\d+\.|-)\s+(.+)$/.exec(line);
    if (m) {
      const cleaned = m[1]!.trim();
      if (cleaned) items.push(cleaned);
    }
  }
  return items;
}

function buildThemeFromV3Colors(
  colorsRaw: Record<string, unknown>,
  polarity: "light" | "dark",
): {
  topLevel: Record<string, string>;
  light: Record<string, string>;
  dark: Record<string, string>;
} {
  const getHex = (keys: string[], fallback: string) => {
    for (const key of keys) {
      const v = colorsRaw[key];
      if (typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v.trim())) {
        return v.trim().toUpperCase();
      }
    }
    return fallback;
  };
  const isDark = polarity === "dark";
  const canvas = getHex(["canvas", "background"], isDark ? "#07080A" : "#F5F5F7");
  const surface = getHex(
    ["surface", "surface-container-low", "background"],
    isDark ? "#141518" : "#FFFFFF",
  );
  const surfaceElevated = getHex(
    ["surface-elevated", "surface-container-high", "surface-container"],
    isDark ? mixHex(surface, "#FFFFFF", 0.08) : mixHex(surface, "#000000", 0.04),
  );
  const ink = getHex(["ink", "on-background", "on-surface"], isDark ? "#FFFFFF" : "#141518");
  const inkMuted = getHex(
    ["ink-muted", "on-surface-variant", "secondary"],
    isDark ? "#9EA3B0" : "#5B5E66",
  );
  const primary = getHex(["primary"], isDark ? "#FFFFFF" : "#141518");
  const onPrimary = getHex(["on-primary"], pickBestOn(primary));
  const borderRaw = String(
    colorsRaw.border || colorsRaw["outline-variant"] || colorsRaw.hairline || "",
  ).trim();
  const borderHex = /^#[0-9A-Fa-f]{6}$/.test(borderRaw)
    ? borderRaw.toUpperCase()
    : isDark
      ? mixHex(surface, "#FFFFFF", 0.14)
      : mixHex(canvas, "#000000", 0.1);

  const topLevel: Record<string, string> = {};
  for (const [k, v] of Object.entries(colorsRaw)) {
    if (typeof v !== "string") continue;
    if (/^accent-[a-z0-9-]+$|^hero-gradient$|^gradient-/i.test(k)) {
      topLevel[k] = v.trim();
    }
  }

  const nativePartial: Partial<DesignSystemThemeColors> = {
    background: canvas,
    "on-background": ink,
    surface,
    "surface-container-lowest": canvas,
    "surface-container-low": mixHex(canvas, surface, 0.5),
    "surface-container": surface,
    "surface-container-high": surfaceElevated,
    "on-surface": ink,
    "on-surface-variant": inkMuted,
    primary,
    "on-primary": onPrimary,
    secondary: inkMuted,
    outline: mixHex(inkMuted, surface, 0.2),
    "outline-variant": borderHex,
  };
  const nativeFilled = fillMissingThemeKeys(nativePartial, polarity);
  // Provide clean fallback for opposite polarity only for visualizer preview toggle; v3 MD stays native-only
  const oppositeFilled = fillMissingThemeKeys(
    {
      primary:
        primary === "#FFFFFF" || primary === "#000000" || primary === "#141518"
          ? isDark
            ? "#141518"
            : "#F5F5F7"
          : primary,
    },
    isDark ? "light" : "dark",
  );
  return {
    topLevel,
    light: isDark ? oppositeFilled : nativeFilled,
    dark: isDark ? nativeFilled : oppositeFilled,
  };
}

export function parseDesignSystemMarkdown(markdown: string): DesignSystemParsedView {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  const rawFm = fmMatch ? parseYamlSubset(fmMatch[1]!) : {};
  const frontmatter: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(rawFm)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      frontmatter[k] = v;
    }
  }
  if (!frontmatter.description && typeof frontmatter.tagline === "string") {
    frontmatter.description = frontmatter.tagline;
  }

  const yamlBlocks = Array.from(markdown.matchAll(/```yaml\r?\n([\s\S]*?)```/g)).map((m) =>
    parseYamlSubset(m[1]!),
  );

  const fmObj = (key: string): Record<string, unknown> => {
    const v = rawFm[key];
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  };

  const fmColors = fmObj("colors");
  const yamlColors = (yamlBlocks.find((b) => b.colors)?.colors as Record<string, unknown>) || {};
  const isV7 =
    frontmatter.schema === "loom.design-system/v7" ||
    String(frontmatter.schema_version ?? "").trim() === "7.0";
  const isV6 =
    isV7 ||
    frontmatter.schema === "loom.design-system/v6" ||
    String(frontmatter.schema_version ?? "").trim() === "6.0";
  const cssRootFallback =
    isV6 && Object.keys(fmColors).length === 0 && Object.keys(yamlColors).length === 0
      ? extractCssRootColorsFallback(markdown)
      : {};
  const colorsRaw: Record<string, unknown> =
    Object.keys(fmColors).length > 0
      ? fmColors
      : Object.keys(yamlColors).length > 0
        ? yamlColors
        : cssRootFallback;
  const isV4 =
    isV6 ||
    frontmatter.schema === "loom.design-system/v4" ||
    (frontmatter.version === "alpha" &&
      Object.keys(fmObj("colors")).length > 0 &&
      Object.keys(fmObj("typography")).length > 0);
  const isV3 =
    isV4 ||
    frontmatter.schema === "loom.design-system/v3" ||
    (typeof colorsRaw.canvas === "string" && !colorsRaw.light && !colorsRaw.dark);

  if (isV6 && !frontmatter.name) {
    const fallbackName =
      (typeof frontmatter.template_id === "string" && frontmatter.template_id.trim()) ||
      (typeof frontmatter.archetype === "string" && frontmatter.archetype.trim());
    if (fallbackName) frontmatter.name = fallbackName;
  }

  const overviewMatch =
    /##\s+(?:Overview|1\.\s+(?:First Impression|Brand|Global World)[^\r\n]*|Brand[^\r\n]*)\r?\n+([\s\S]*?)(?=\r?\n##\s+|$)/i.exec(
      markdown,
    );
  const overview = overviewMatch
    ? overviewMatch[1]!.trim()
    : String(
        frontmatter.aesthetic_summary ||
          frontmatter.aestheticSummary ||
          frontmatter.description ||
          frontmatter.tagline ||
          "",
      );

  let topLevelColors: Record<string, string> = {};
  let lightColors: Record<string, string> = {};
  let darkColors: Record<string, string> = {};

  const explicitPolarity = String(frontmatter.polarity || colorsRaw.polarity || "")
    .trim()
    .toLowerCase();
  const polarityHint = String(frontmatter.palette_polarity || frontmatter.tone || "").toLowerCase();
  const bgHexCandidate =
    typeof colorsRaw.background === "string"
      ? colorsRaw.background
      : typeof colorsRaw.canvas === "string"
        ? colorsRaw.canvas
        : undefined;
  const bgRgb = bgHexCandidate ? hexToRgb(bgHexCandidate) : null;
  const v3Polarity: "light" | "dark" =
    explicitPolarity === "dark"
      ? "dark"
      : explicitPolarity === "light"
        ? "light"
        : bgRgb
          ? relLum(bgRgb) < 0.25
            ? "dark"
            : "light"
          : /(?:^(?:pure[-\s]?)?(?:dark|black|obsidian|charcoal|midnight|noir)|(?:dark|black|obsidian)[-\s](?:ground|canvas|bg))/.test(
                polarityHint,
              )
            ? "dark"
            : "light";

  if (isV3 && (typeof colorsRaw.canvas === "string" || typeof colorsRaw.background === "string")) {
    const built = buildThemeFromV3Colors(colorsRaw, v3Polarity);
    topLevelColors = built.topLevel;
    lightColors = built.light;
    darkColors = built.dark;
  } else {
    for (const [k, v] of Object.entries(colorsRaw)) {
      if (k === "light" || k === "dark") continue;
      if (typeof v === "string") topLevelColors[k] = v;
    }
    lightColors = asStringMap(colorsRaw.light);
    darkColors = asStringMap(colorsRaw.dark);
  }

  const typoRaw =
    Object.keys(fmObj("typography")).length > 0
      ? fmObj("typography")
      : (yamlBlocks.find((b) => b.typography)?.typography as Record<string, unknown>) || {};
  const typography: Record<string, DesignSystemTypographyTier> = {};
  for (const [tier, rawTier] of Object.entries(typoRaw)) {
    if (!rawTier || typeof rawTier !== "object") continue;
    const t = rawTier as Record<string, unknown>;
    const isMono = tier.includes("mono");
    const canonicalTier =
      tier === "display"
        ? "display-md"
        : tier === "h2"
          ? "headline-lg"
          : tier === "h3"
            ? "headline-md"
            : tier === "body"
              ? "body-md"
              : tier === "caption"
                ? "label-lg"
                : tier === "mono"
                  ? "mono-sm"
                  : tier;
    typography[canonicalTier] = {
      fontFamily: String(t.fontFamily || t.font || (isMono ? "JetBrains Mono" : "Inter")),
      substitute: String(
        t.substitute || t.fontFamily || t.font || (isMono ? "JetBrains Mono" : "Inter"),
      ),
      fallback: String(t.fallback || (isMono ? MONO_FALLBACK : CJK_FALLBACK)),
      fontSize: String(t.fontSize || t.size || "14px"),
      fontWeight: Number(t.fontWeight ?? t.weight ?? 400),
      lineHeight: String(t.lineHeight || "1.4"),
      letterSpacing: String(t.letterSpacing || t.tracking || "0px"),
    };
  }

  const spacingBlock =
    Object.keys(fmObj("spacing")).length > 0
      ? asStringMap(fmObj("spacing"))
      : asStringMap(yamlBlocks.find((b) => b.spacing)?.spacing);
  const layoutBlock = asStringMap(yamlBlocks.find((b) => b.layout)?.layout);
  const spacing =
    Object.keys(spacingBlock).length > 0
      ? spacingBlock
      : Object.keys(layoutBlock).length > 0
        ? {
            "max-width": layoutBlock.maxWidth || "1200px",
            section: layoutBlock.sectionGap || "96px",
            "card-gap": layoutBlock.cardGap || "16px",
            whitespace: layoutBlock.whitespaceTarget || ">= 40%",
          }
        : {};

  const compRaw =
    (yamlBlocks.find((b) => b.composition)?.composition as Record<string, unknown>) || null;
  let composition: DesignSystemCompositionSpec | undefined = compRaw
    ? {
        gridSystem: String(
          compRaw["grid-system"] || compRaw.gridSystem || "12-column",
        ) as DesignSystemCompositionSpec["gridSystem"],
        heroArchetype: String(
          compRaw["hero-archetype"] || compRaw.heroArchetype || "editorial-left",
        ) as DesignSystemCompositionSpec["heroArchetype"],
        heroAlignment:
          String(compRaw["hero-alignment"] || compRaw.heroAlignment || "left") === "center"
            ? "center"
            : "left",
        heroRestraint: String(
          compRaw["hero-restraint"] || compRaw.heroRestraint || "balanced",
        ) as DesignSystemCompositionSpec["heroRestraint"],
        whitespaceRatio: String(
          compRaw["whitespace-ratio"] || compRaw.whitespaceRatio || "balanced-editorial",
        ) as DesignSystemCompositionSpec["whitespaceRatio"],
        sectionRhythm: String(
          compRaw["section-rhythm"] ||
            compRaw.sectionRhythm ||
            "3x-4x card padding between major bands; alternate focal showcase and asymmetric grids",
        ),
        maxContentWidth: String(
          compRaw["max-content-width"] ||
            compRaw.maxContentWidth ||
            layoutBlock.maxWidth ||
            "1200px",
        ),
        navPattern: String(
          compRaw["nav-pattern"] || compRaw.navPattern || "minimal-pill-cta",
        ) as DesignSystemCompositionSpec["navPattern"],
      }
    : undefined;

  const surfacesRaw =
    (yamlBlocks.find((b) => b.surfaces)?.surfaces as Record<string, unknown>) || {};
  const elevationRaw = asStringMap(yamlBlocks.find((b) => b.elevation)?.elevation);
  const cardSurface = (surfacesRaw.card as Record<string, unknown> | undefined) || {};
  const btnSurface = (surfacesRaw["button-pri"] as Record<string, unknown> | undefined) || {};
  const inputSurface = (surfacesRaw.input as Record<string, unknown> | undefined) || {};
  const badgeSurface = (surfacesRaw.badge as Record<string, unknown> | undefined) || {};

  const elevation: Record<string, string> =
    Object.keys(elevationRaw).length > 0
      ? elevationRaw
      : Object.keys(surfacesRaw).length > 0
        ? {
            ...(typeof cardSurface.border === "string"
              ? { "flat-border": cardSurface.border }
              : {}),
            ...(typeof cardSurface.shadow === "string" ? { raised: cardSurface.shadow } : {}),
            ...(typeof cardSurface.highlight === "string"
              ? { highlight: cardSurface.highlight }
              : {}),
          }
        : {};

  const materialsBlock =
    (yamlBlocks.find((b) => b.materials)?.materials as Record<string, unknown>) || {};
  let materials: Record<string, unknown> =
    Object.keys(materialsBlock).length > 0
      ? materialsBlock
      : Object.keys(surfacesRaw).length > 0
        ? {
            archetype: String(
              surfacesRaw.archetype ||
                (v3Polarity === "dark" ? "matte-dark-studio" : "editorial-studio"),
            ),
            ...(typeof cardSurface.bg === "string" ? { "card-surface": cardSurface.bg } : {}),
            ...(typeof cardSurface.border === "string"
              ? { "card-border": cardSurface.border }
              : {}),
            ...(typeof cardSurface.highlight === "string"
              ? { "edge-highlight": cardSurface.highlight }
              : {}),
            ...(typeof inputSurface.blur === "string"
              ? { "backdrop-blur": inputSurface.blur }
              : {}),
          }
        : {};

  const roundedBlock =
    Object.keys(fmObj("rounded")).length > 0
      ? asStringMap(fmObj("rounded"))
      : asStringMap(yamlBlocks.find((b) => b.rounded)?.rounded);
  const rounded: Record<string, string> =
    Object.keys(roundedBlock).length > 0
      ? roundedBlock
      : Object.keys(surfacesRaw).length > 0
        ? {
            card: String(cardSurface.radius || "16px"),
            button: String(btnSurface.radius || "10px"),
            input: String(inputSurface.radius || "12px"),
            badge: String(badgeSurface.radius || "9999px"),
          }
        : {};

  const craftBlock = (yamlBlocks.find((b) => b.craft)?.craft as Record<string, unknown>) || {};
  let craft: Record<string, unknown> =
    Object.keys(craftBlock).length > 0
      ? craftBlock
      : Object.keys(surfacesRaw).length > 0
        ? {
            "element-radii": {
              cards: String(cardSurface.radius || "16px"),
              buttons: String(btnSurface.radius || "10px"),
              inputs: String(inputSurface.radius || "12px"),
              pills: String(badgeSurface.radius || "9999px"),
            },
          }
        : {};

  const motionRaw =
    Object.keys(fmObj("motion")).length > 0
      ? fmObj("motion")
      : (yamlBlocks.find((b) => b.motion)?.motion as Record<string, unknown>) || {};
  const motion: Record<string, DesignSystemMotionToken> = {};
  for (const [k, rawM] of Object.entries(motionRaw)) {
    if (!rawM || typeof rawM !== "object") continue;
    const m = rawM as Record<string, unknown>;
    motion[k] = {
      duration: String(m.duration || "160ms"),
      delay: m.delay ? String(m.delay) : "0ms",
      timingFunction: String(m.timingFunction || m.easing || "ease-out"),
    };
  }

  const fmComponentsObj = fmObj("components");
  const componentsMatch =
    /##\s+(?:7\.\s+)?Components[^\r\n]*\r?\n+([\s\S]*?)(?=\r?\n##\s+|$)/i.exec(markdown);
  const componentsFromBody = componentsMatch
    ? componentsMatch[1]!
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:###\s+|-\s*)/, "").trim())
        .filter((line) => Boolean(line) && !line.startsWith("-"))
    : [];
  const components =
    Object.keys(fmComponentsObj).length > 0 ? Object.keys(fmComponentsObj) : componentsFromBody;

  let v3: DesignSystemV3Blueprint | undefined;
  if (isV3) {
    const rawFacets = (rawFm.facets as Record<string, unknown> | undefined) || {};
    const facets: DesignSystemFacets = {
      ...(asStringArray(rawFacets.domain).length
        ? { domain: asStringArray(rawFacets.domain) }
        : {}),
      ...(asStringArray(rawFacets.style).length ? { style: asStringArray(rawFacets.style) } : {}),
      ...(asStringArray(rawFacets.layout).length
        ? { layout: asStringArray(rawFacets.layout) }
        : {}),
      ...(asStringArray(rawFacets.mood).length ? { mood: asStringArray(rawFacets.mood) } : {}),
      ...(asStringArray(rawFacets.pageType).length
        ? { pageType: asStringArray(rawFacets.pageType) }
        : {}),
    };
    const fmTags = asStringArray(rawFm.tags);

    // Validate {category.key} token references in frontmatter components
    const tokenRefErrors: string[] = [];
    if (fmMatch && Object.keys(fmComponentsObj).length > 0) {
      const fmRawStr = fmMatch[1]!;
      const refMatches = Array.from(fmRawStr.matchAll(/\{([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)\}/g));
      for (const m of refMatches) {
        const cat = m[1]!;
        const key = m[2]!;
        const catMap = fmObj(cat);
        if (!(key in catMap)) {
          const full = `${cat}.${key}`;
          if (!tokenRefErrors.includes(full)) tokenRefErrors.push(full);
        }
      }
    }

    const sec1 = extractMarkdownSection(
      markdown,
      /##\s+(?:1\.\s+)?(?:First Impression|Brand)[^\r\n]*/i,
    );
    const sec1Bullets = extractLabeledBullets(sec1);
    const firstImpression =
      sec1Bullets["一句话定调"] ||
      String(frontmatter.description || frontmatter.tagline || "") ||
      sec1.split(/\r?\n\r?\n/)[0]?.trim() ||
      "";
    const voiceRules = [sec1Bullets["Voice & Tone"], sec1Bullets["Content Rules"]]
      .filter(Boolean)
      .join(" | ");
    const aestheticDna: Record<string, string> = {};
    for (const key of [
      "物理材质隐喻",
      "空间呼吸感",
      "反差策略",
      "几何性格",
      "微细节与装饰语法",
      "文案密度与口吻",
      "Voice & Tone",
      "Content Rules",
    ]) {
      if (sec1Bullets[key]) aestheticDna[key] = sec1Bullets[key]!;
    }
    const visualSignatures = extractNumberedOrPlainBullets(
      sec1,
      /\*\*三大(?:视觉签名|设计基因)[^\r\n]*/,
    );

    const sec2 = extractMarkdownSection(markdown, /##\s+(?:2\.\s+)?Colors[^\r\n]*/i);
    const ratioMatch = /“([^”]*%[^”]*)”/.exec(sec2);
    const colorRatio =
      typeof colorsRaw.ratio === "string"
        ? colorsRaw.ratio
        : ratioMatch
          ? ratioMatch[1]!.trim()
          : undefined;

    const sec3 = extractMarkdownSection(markdown, /##\s+(?:3\.\s+)?Typography[^\r\n]*/i);
    const sec3Bullets = extractLabeledBullets(sec3);

    const sec4 = extractMarkdownSection(
      markdown,
      /##\s+(?:4\.\s+)?(?:Hero|Spatial|Layout|Composition)[^\r\n]*/i,
    );
    const sec4Bullets = extractLabeledBullets(sec4);
    let sectionCadence = extractNumberedOrPlainBullets(
      sec4,
      /\*\*(?:分屏节奏规律|空间与版式原则|节奏与构图原则|跨业务版式原则)[^\r\n]*/,
    );
    if (sectionCadence.length === 0 && isV4) {
      sectionCadence = sec4
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) =>
          /^-\s+\*\*(?:Header|Floating Nav|Section \d+|Hero|留白哲学|空间极性|布局还原)/i.test(l),
        )
        .map((l) => l.replace(/^-\s+/, ""));
    }

    const sec5Elev = isV4 ? extractMarkdownSection(markdown, /##\s+5\.\s+Elevation[^\r\n]*/i) : "";
    const microCraft = isV4
      ? sec5Elev
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => /^\d+\.\s+\*\*/.test(l))
          .map((l) => l.replace(/^\d+\.\s+/, ""))
      : [];

    const secImagery = extractMarkdownSection(
      markdown,
      isV6
        ? /##\s+\d+\.\s+Imagery[^\r\n]*/i
        : isV4
          ? /##\s+8\.\s+Imagery[^\r\n]*/i
          : /##\s+5\.\s+Imagery[^\r\n]*/i,
    );
    const secImageryBullets = extractLabeledBullets(secImagery);
    const mediaPlacement: Record<string, string> = {};
    for (const key of [
      "Hero 主视觉",
      "中段卡片配图",
      "构图角色原则",
      "图标与装饰",
      "主视觉标准",
      "辅助视觉标准",
      "图标规范",
      "光线与色温",
      "边界与出血规则（Edge & Bleed）",
    ]) {
      if (secImageryBullets[key]) mediaPlacement[key] = secImageryBullets[key]!;
    }
    const promptQuoteMatch = />\s*`([^`]+)`/.exec(secImagery) || />\s*([^\r\n]+)/.exec(secImagery);
    const imagePromptDna = promptQuoteMatch ? promptQuoteMatch[1]!.trim() : undefined;

    const secMotion = extractMarkdownSection(
      markdown,
      isV6
        ? /##\s+\d+\.\s+Motion[^\r\n]*/i
        : isV4
          ? /##\s+9\.\s+Motion[^\r\n]*/i
          : /##\s+7\.\s+Motion[^\r\n]*/i,
    );
    const secMotionBullets = extractLabeledBullets(secMotion);
    const motionRules: Record<string, string> = {};
    for (const key of [
      "首屏入场",
      "滚动显现",
      "悬浮反馈",
      "环境微动",
      "Durations & Easings",
      "Choreography",
    ]) {
      if (secMotionBullets[key]) motionRules[key] = secMotionBullets[key]!;
    }

    const sec8 = isV6
      ? extractMarkdownSection(
          markdown,
          /##\s+\d+\.\s+[^\r\n]*(?:Guardrails|Anti-AI-Slop|Do's & Don'ts)[^\r\n]*/i,
        )
      : !isV4
        ? extractMarkdownSection(markdown, /##\s+8\.\s+Guardrails[^\r\n]*/i)
        : "";
    const dos = sec8 ? extractNumberedOrPlainBullets(sec8, /-\s+\*\*Do\*\*[：:]/i) : [];
    const donts = sec8 ? extractNumberedOrPlainBullets(sec8, /-\s+\*\*Don't\*\*[：:]/i) : [];

    const secResp = isV6
      ? extractMarkdownSection(markdown, /##\s+\d+\.\s+Responsive[^\r\n]*/i)
      : isV4
        ? extractMarkdownSection(markdown, /##\s+10\.\s+Responsive[^\r\n]*/i)
        : "";
    const responsiveSummary = secResp
      ? secResp
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => /^-\s+/.test(l))
          .slice(0, 6)
          .map((l) => l.replace(/^-\s+/, ""))
      : [];

    const secGaps = isV6
      ? extractMarkdownSection(markdown, /##\s+\d+\.\s+[^\r\n]*Known Gaps[^\r\n]*/i) ||
        extractMarkdownSection(markdown, /###\s+Known Gaps[^\r\n]*/i)
      : isV4
        ? extractMarkdownSection(markdown, /##\s+11\.\s+Known Gaps[^\r\n]*/i)
        : "";
    const knownGaps = secGaps
      ? secGaps
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => /^(?:[-*]|\d+\.)\s+/.test(l))
          .map((l) => l.replace(/^(?:[-*]|\d+\.)\s+/, ""))
      : [];

    const rawTier = Number(frontmatter.motionTier ?? motionRaw.tier ?? 1);
    const motionTier = (rawTier >= 0 && rawTier <= 3 ? Math.round(rawTier) : 1) as 0 | 1 | 2 | 3;

    const resolvedSchema = isV7
      ? "loom.design-system/v7"
      : isV6
        ? "loom.design-system/v6"
        : isV4
          ? "loom.design-system/v4"
          : "loom.design-system/v3";
    const resolvedDepth = resolveDesignSystemDepth({
      schema: resolvedSchema,
      schemaVersion:
        typeof frontmatter.schema_version === "string" ? frontmatter.schema_version : undefined,
      explicitDepth: typeof frontmatter.depth === "string" ? frontmatter.depth : undefined,
      actsTotal: typeof frontmatter.acts_total === "number" ? frontmatter.acts_total : undefined,
      markdown,
    });
    const rawGranularity = String(frontmatter.granularity || "")
      .trim()
      .toLowerCase();
    const resolvedGranularity: DesignSystemGranularity =
      rawGranularity === "section" ? "section" : "site";
    const rawPageArchetype = String(frontmatter.page_archetype || "")
      .trim()
      .toLowerCase();
    const resolvedPageArchetype: DesignSystemPageArchetype | undefined =
      rawPageArchetype === "product-flagship" ||
      rawPageArchetype === "saas-tool" ||
      rawPageArchetype === "brand-commerce" ||
      rawPageArchetype === "editorial-story" ||
      rawPageArchetype === "studio-portfolio"
        ? rawPageArchetype
        : undefined;
    const readStrList = (key: string): string[] =>
      Array.isArray(rawFm[key])
        ? (rawFm[key] as unknown[]).filter(
            (t): t is string => typeof t === "string" && t.trim().length > 0,
          )
        : [];
    const sectionBlocks = readStrList("section_blocks");
    const motionPrimitives = readStrList("motion_primitives");
    const interactionPatterns = readStrList("interaction_patterns");
    const searchTags = readStrList("search_tags");
    const aesEn =
      (typeof frontmatter.aesthetic_summary === "string" && frontmatter.aesthetic_summary.trim()) ||
      (typeof frontmatter.aestheticSummary === "string" && frontmatter.aestheticSummary.trim()) ||
      "";
    const aesZh =
      (typeof frontmatter.aesthetic_summary_zh === "string" &&
        frontmatter.aesthetic_summary_zh.trim()) ||
      "";
    const resolvedAestheticSummary =
      (aesZh && aesEn ? `${aesZh} ${aesEn}` : aesZh || aesEn) ||
      (typeof frontmatter.tone === "string" && frontmatter.tone.trim()) ||
      undefined;
    const extraMoodTags = readStrList("mood_tags");
    const mergedV3Tags = Array.from(
      new Set([...(fmTags.length > 0 ? fmTags : extraMoodTags), ...searchTags]),
    );

    v3 = {
      schema: resolvedSchema,
      depth: resolvedDepth,
      granularity: resolvedGranularity,
      ...(resolvedPageArchetype ? { pageArchetype: resolvedPageArchetype } : {}),
      ...(sectionBlocks.length > 0 ? { sectionBlocks } : {}),
      ...(motionPrimitives.length > 0 ? { motionPrimitives } : {}),
      ...(interactionPatterns.length > 0 ? { interactionPatterns } : {}),
      ...(resolvedAestheticSummary ? { aestheticSummary: resolvedAestheticSummary } : {}),
      ...(typeof frontmatter.tagline === "string"
        ? { tagline: frontmatter.tagline }
        : typeof frontmatter.description === "string"
          ? { tagline: frontmatter.description }
          : resolvedAestheticSummary
            ? { tagline: resolvedAestheticSummary }
            : {}),
      ...(typeof frontmatter.liveUrl === "string" && frontmatter.liveUrl.trim()
        ? { liveUrl: frontmatter.liveUrl.trim() }
        : {}),
      polarity: v3Polarity,
      motionTier,
      facets,
      tags: mergedV3Tags,
      ...(firstImpression ? { firstImpression } : {}),
      aestheticDna,
      visualSignatures: visualSignatures.length > 0 ? visualSignatures : microCraft,
      ...(colorRatio ? { colorRatio } : {}),
      ...(typeof colorsRaw["hero-gradient"] === "string"
        ? { heroGradient: colorsRaw["hero-gradient"] }
        : {}),
      ...(sec3Bullets["排印气质"] || sec3Bullets["单一字族 + 极端字号比"]
        ? { typographyVoice: sec3Bullets["排印气质"] || sec3Bullets["单一字族 + 极端字号比"] }
        : {}),
      ...(sec3Bullets["中文适配建议"] ||
      sec3Bullets["光学字号与行高补偿"] ||
      sec3Bullets["暗底字重微调"]
        ? {
            cjkGuidance:
              sec3Bullets["中文适配建议"] ||
              sec3Bullets["光学字号与行高补偿"] ||
              sec3Bullets["暗底字重微调"],
          }
        : {}),
      ...(sec4Bullets["导航栏形态"] ||
      sec4Bullets["导航栏原则"] ||
      sec4Bullets["导航气质"] ||
      sec4Bullets["Header（顶栏）"] ||
      sec4Bullets["Floating Nav Dock（悬浮玻璃顶栏）"]
        ? {
            navPattern:
              sec4Bullets["导航栏形态"] ||
              sec4Bullets["导航栏原则"] ||
              sec4Bullets["导航气质"] ||
              sec4Bullets["Header（顶栏）"] ||
              sec4Bullets["Floating Nav Dock（悬浮玻璃顶栏）"],
          }
        : {}),
      ...(sec4Bullets["首屏构图范式"] ||
      sec4Bullets["首屏与信息架构自由度"] ||
      sec4Bullets["首屏气质"] ||
      sec4Bullets["空间骨架"] ||
      sec4Bullets["留白哲学"] ||
      sec4Bullets["留白哲学（Whitespace Philosophy）"]
        ? {
            heroArchetype:
              sec4Bullets["首屏构图范式"] ||
              sec4Bullets["首屏与信息架构自由度"] ||
              sec4Bullets["首屏气质"] ||
              sec4Bullets["空间骨架"] ||
              sec4Bullets["留白哲学"] ||
              sec4Bullets["留白哲学（Whitespace Philosophy）"],
          }
        : {}),
      sectionCadence,
      ...(secImageryBullets["视觉介质"] ? { imageryMedium: secImageryBullets["视觉介质"] } : {}),
      ...(secImageryBullets["美学与融合规则"] || secImageryBullets["光线与色温"]
        ? { imageryStyle: secImageryBullets["美学与融合规则"] || secImageryBullets["光线与色温"] }
        : {}),
      mediaPlacement,
      ...(imagePromptDna ? { imagePromptDna } : {}),
      ...(secMotionBullets["动效档位"] ? { motionCharacter: secMotionBullets["动效档位"] } : {}),
      motionRules,
      dos,
      donts,
      ...(voiceRules ? { voiceRules } : {}),
      ...(microCraft.length ? { microCraft } : {}),
      ...(responsiveSummary.length ? { responsiveSummary } : {}),
      ...(knownGaps.length ? { knownGaps } : {}),
      ...(tokenRefErrors.length ? { tokenRefErrors } : {}),
    };

    const nativeTheme = v3Polarity === "dark" ? darkColors : lightColors;
    const stylePrimary = facets.style?.[0] ?? "";
    const layoutText = [...(facets.layout ?? []), v3.heroArchetype || "", v3.navPattern || ""].join(
      " ",
    );
    const btnComp = (fmComponentsObj["button-primary"] ||
      fmComponentsObj["btn-primary"] ||
      fmComponentsObj["cta-primary"] ||
      {}) as Record<string, unknown>;
    const resolveRoundedToken = (raw: unknown, fallback: string): string => {
      if (typeof raw !== "string" || !raw.trim()) return fallback;
      const m = /^\{rounded\.([a-zA-Z0-9_-]+)\}$/.exec(raw.trim());
      if (m && rounded[m[1]!]) return rounded[m[1]!]!;
      return raw.trim();
    };
    const cardRadius = rounded.xl || rounded.lg || rounded.card || "16px";
    const buttonRadius = resolveRoundedToken(
      btnComp.rounded,
      rounded.md || rounded.button || rounded.sm || "8px",
    );
    const inputRadius = rounded.md || rounded.input || rounded.lg || "8px";
    const pillRadius = rounded.full || rounded.badge || "9999px";

    if (Object.keys(materials).length === 0) {
      const archetype = /玻璃|glass/i.test(stylePrimary)
        ? v3Polarity === "dark"
          ? "obsidian-glass"
          : "frosted-glass"
        : /暗黑|极客|obsidian/i.test(stylePrimary) || v3Polarity === "dark"
          ? "obsidian-beam"
          : /编辑|瑞士|editorial|swiss|极简/i.test(stylePrimary)
            ? "editorial-hairline"
            : "editorial-studio";
      materials = {
        archetype,
        polarity: v3Polarity,
        ...(stylePrimary ? { "style-family": stylePrimary } : {}),
        "surface-canvas": nativeTheme.background || (v3Polarity === "dark" ? "#07080A" : "#FFFFFF"),
        "surface-card": nativeTheme.surface || (v3Polarity === "dark" ? "#121316" : "#F8F9FA"),
        "card-radius": cardRadius,
        "control-radius": buttonRadius,
        ...(spacing["container-max"] ? { "container-max": spacing["container-max"] } : {}),
        ...(microCraft[0] || visualSignatures[0]
          ? { "craft-signature": microCraft[0] || visualSignatures[0] }
          : {}),
      };
    }

    if (Object.keys(craft).length === 0) {
      craft = {
        "element-radii": {
          cards: cardRadius,
          buttons: buttonRadius,
          inputs: inputRadius,
          pills: pillRadius,
        },
        ...(spacing.unit || spacing["container-max"]
          ? {
              "spacing-grid": `${spacing.unit || "8px"} base · max ${spacing["container-max"] || "1200px"}`,
            }
          : {}),
        ...(microCraft[0] ? { "micro-craft-1": microCraft[0] } : {}),
        ...(microCraft[1] ? { "micro-craft-2": microCraft[1] } : {}),
        ...(microCraft[2] ? { "micro-craft-3": microCraft[2] } : {}),
      };
    }

    if (!composition) {
      const gridSystem: DesignSystemCompositionSpec["gridSystem"] = /bento/i.test(layoutText)
        ? "bento-modular"
        : /分栏|split|不对称/i.test(layoutText)
          ? "asymmetric-split"
          : /侧栏|sidebar/i.test(layoutText)
            ? "sidebar-workbench"
            : /单栏|杂志|editorial/i.test(layoutText)
              ? "editorial-column"
              : "12-column";
      const heroArchetype: DesignSystemCompositionSpec["heroArchetype"] = /居中|center/i.test(
        layoutText,
      )
        ? "centered-focus"
        : /分栏|split/i.test(layoutText)
          ? "split-media"
          : /全幅|full-bleed|沉浸/i.test(layoutText)
            ? "full-bleed-immersive"
            : /工作台|workbench|preview/i.test(layoutText)
              ? "workbench-preview"
              : "editorial-left";
      const heroAlignment: DesignSystemCompositionSpec["heroAlignment"] = /居中|center/i.test(
        layoutText,
      )
        ? "center"
        : "left";
      const rawNavPattern = v3.navPattern || "";
      const navPatternValue: DesignSystemCompositionSpec["navPattern"] = /侧栏|rail|sidebar/i.test(
        rawNavPattern,
      )
        ? "sidebar-rail"
        : /胶囊|pill|dock|悬浮/i.test(rawNavPattern)
          ? "minimal-pill-cta"
          : "standard-links";
      const cadenceSummary =
        sectionCadence.length > 0
          ? sectionCadence
              .slice(0, 4)
              .map((s) => s.replace(/\*\*/g, "").split(/[：:]/)[0]?.trim() || s)
              .join(" → ")
          : `${spacing["section-gap"] || "96px"} section rhythm across structured content bands`;
      composition = {
        gridSystem,
        heroArchetype,
        heroAlignment,
        heroRestraint: v3Polarity === "dark" ? "minimal-quiet" : "balanced",
        whitespaceRatio: /极简|留白|airy|画廊/i.test(layoutText)
          ? "generous-gallery"
          : "balanced-editorial",
        sectionRhythm: cadenceSummary,
        maxContentWidth: spacing["container-max"] || spacing["max-width"] || "1200px",
        navPattern: navPatternValue,
      };
    }
  }

  return {
    frontmatter,
    overview,
    colors: {
      topLevel: topLevelColors,
      light: lightColors,
      dark: darkColors,
    },
    typography,
    spacing,
    ...(composition ? { composition } : {}),
    elevation,
    materials,
    rounded,
    craft,
    motion,
    components,
    ...(v3 ? { v3 } : {}),
  };
}

export function buildTokensCss(parsed: DesignSystemParsedView): string {
  const lightLines: string[] = [];
  for (const [k, v] of Object.entries(parsed.colors.topLevel)) {
    lightLines.push(`  --ds-${k}: ${v};`);
  }
  for (const [k, v] of Object.entries(parsed.colors.light)) {
    lightLines.push(`  --ds-${k}: ${v};`);
  }
  for (const [k, v] of Object.entries(parsed.spacing)) {
    lightLines.push(`  --ds-space-${k}: ${v};`);
  }
  for (const [k, v] of Object.entries(parsed.rounded)) {
    lightLines.push(`  --ds-radius-${k.toLowerCase()}: ${v};`);
  }
  for (const [k, v] of Object.entries(parsed.elevation)) {
    lightLines.push(`  --ds-elevation-${k}: ${v};`);
  }
  for (const [tier, t] of Object.entries(parsed.typography)) {
    lightLines.push(
      `  --ds-font-${tier}: ${t.fontWeight} ${t.fontSize}/${t.lineHeight} "${t.fontFamily}", "${t.substitute}", ${t.fallback};`,
    );
  }
  for (const [k, m] of Object.entries(parsed.motion)) {
    lightLines.push(`  --ds-motion-${k}: ${m.duration} ${m.timingFunction};`);
  }

  const darkLines = Object.entries(parsed.colors.dark).map(([k, v]) => `  --ds-${k}: ${v};`);

  return `:root {\n${lightLines.join("\n")}\n}\n\n[data-theme="dark"] {\n${darkLines.join("\n")}\n}\n`;
}

export function buildDesignTokensJson(parsed: DesignSystemParsedView): string {
  const tokenTree = {
    $schema: "https://tr.designtokens.org/format/",
    name: parsed.frontmatter.name || "DesignPod Design System",
    color: {
      accents: Object.fromEntries(
        Object.entries(parsed.colors.topLevel).map(([k, v]) => [k, { $type: "color", $value: v }]),
      ),
      light: Object.fromEntries(
        Object.entries(parsed.colors.light).map(([k, v]) => [k, { $type: "color", $value: v }]),
      ),
      dark: Object.fromEntries(
        Object.entries(parsed.colors.dark).map(([k, v]) => [k, { $type: "color", $value: v }]),
      ),
    },
    typography: Object.fromEntries(
      Object.entries(parsed.typography).map(([tier, t]) => [
        tier,
        { $type: "typography", $value: t },
      ]),
    ),
    spacing: Object.fromEntries(
      Object.entries(parsed.spacing).map(([k, v]) => [k, { $type: "dimension", $value: v }]),
    ),
    borderRadius: Object.fromEntries(
      Object.entries(parsed.rounded).map(([k, v]) => [k, { $type: "dimension", $value: v }]),
    ),
    elevation: Object.fromEntries(
      Object.entries(parsed.elevation).map(([k, v]) => [k, { $type: "shadow", $value: v }]),
    ),
    materials: parsed.materials,
    craft: parsed.craft,
  };
  return `${JSON.stringify(tokenTree, null, 2)}\n`;
}

export function auditDesignSystemMarkdown(
  markdown: string,
  options?: {
    lightAudit?: DesignSystemContrastAuditSummary;
    darkAudit?: DesignSystemContrastAuditSummary;
    colorFidelityScore?: number;
  },
): { parsed: DesignSystemParsedView; audit: DesignSystemAuditReport } {
  const parsed = parseDesignSystemMarkdown(markdown);
  const rawYamlMatches = Array.from(markdown.matchAll(/```yaml\r?\n([\s\S]*?)```/g));
  const rawYamlBlocks = rawYamlMatches.map((m) => m[1]!);

  // Native v3.0 / v4.0 / v6.0 Audit Path (Google-compatible superset; no fake opposite-polarity Material 3 keys required)
  if (parsed.v3) {
    const v3 = parsed.v3;
    const isV6Doc = v3.schema === "loom.design-system/v6" || v3.schema === "loom.design-system/v7";
    const isV4Doc = isV6Doc || v3.schema === "loom.design-system/v4";
    const tokenRefsValid = (v3.tokenRefErrors?.length ?? 0) === 0;
    const yamlParsedOk = isV6Doc
      ? Object.keys(parsed.colors.light).length > 0 && tokenRefsValid
      : isV4Doc
        ? Object.keys(parsed.colors.light).length > 0 &&
          Object.keys(parsed.typography).length >= 4 &&
          Object.keys(parsed.rounded).length >= 3 &&
          Object.keys(parsed.motion).length >= 1 &&
          tokenRefsValid
        : rawYamlBlocks.length >= 4;
    const frontmatterOk = Boolean(
      parsed.frontmatter.name &&
        (v3.tagline || parsed.frontmatter.description || v3.aestheticSummary),
    );
    const nativeTheme = v3.polarity === "dark" ? parsed.colors.dark : parsed.colors.light;
    const nativeAudit = measureThemeContrast(nativeTheme);
    const lightAudit =
      v3.polarity === "light"
        ? nativeAudit
        : { total: 13, beforePass: 13, afterPass: 13, fixes: [] };
    const darkAudit =
      v3.polarity === "dark"
        ? nativeAudit
        : { total: 13, beforePass: 13, afterPass: 13, fixes: [] };
    const contrastOk =
      contrastHex(nativeTheme["on-background"] || "#FFFFFF", nativeTheme.background || "#07080A") >=
        4.5 &&
      contrastHex(nativeTheme["on-primary"] || "#FFFFFF", nativeTheme.primary || "#141518") >= 4.5;
    const typoCompleteOk = isV6Doc
      ? Object.values(parsed.typography).length >= 4 ||
        Boolean(parsed.frontmatter.typography_pairing) ||
        Boolean(parsed.frontmatter.font_style)
      : Object.values(parsed.typography).length >= 4;
    const motionCleanOk = isV6Doc
      ? Object.keys(parsed.motion).length >= 1 ||
        Boolean(v3.motionCharacter) ||
        Boolean(parsed.frontmatter.motion_tier)
      : Object.keys(parsed.motion).length >= 1 && Boolean(v3.motionCharacter);
    const sigComponentsOk = isV6Doc
      ? Object.keys(parsed.rounded).length >= 3 || Boolean(v3.imagePromptDna) || v3.depth === "full"
      : Object.keys(parsed.rounded).length >= 3 && Boolean(v3.imagePromptDna);
    const dosDontsOk = isV6Doc
      ? (v3.knownGaps?.length ?? 0) >= 1 ||
        v3.dos.length + v3.donts.length >= 2 ||
        v3.depth === "full"
      : isV4Doc
        ? (v3.knownGaps?.length ?? 0) >= 1 || (v3.dos.length >= 2 && v3.donts.length >= 2)
        : v3.dos.length >= 2 && v3.donts.length >= 2;
    const materialsCraftOk = isV6Doc
      ? v3.depth === "full" ||
        (v3.microCraft?.length ?? 0) >= 2 ||
        Object.keys(v3.aestheticDna).length >= 2 ||
        Boolean(v3.aestheticSummary)
      : isV4Doc
        ? (v3.microCraft?.length ?? 0) >= 2 && v3.sectionCadence.length >= 2
        : Boolean(Object.keys(v3.aestheticDna).length >= 4 && v3.visualSignatures.length >= 2);
    const gates: DesignSystemAuditGates = {
      yamlParsedOk,
      yamlError: tokenRefsValid
        ? null
        : `Unresolved token references: ${(v3.tokenRefErrors || []).join(", ")}`,
      frontmatterOk,
      symmetryOk: true,
      contrastOk,
      typoCompleteOk,
      motionCleanOk,
      sigComponentsOk,
      dosDontsOk,
      elementRadiiOk:
        Object.keys(parsed.rounded).length >= 3 ||
        (isV6Doc && Boolean(parsed.frontmatter.surface_craft || parsed.frontmatter.corner_grammar)),
      proseYamlConsistentOk: true,
      materialsCraftOk,
      visualizerFlatCoreOk: true,
      strayProseHexes: [],
      allPassed:
        yamlParsedOk &&
        frontmatterOk &&
        contrastOk &&
        typoCompleteOk &&
        motionCleanOk &&
        sigComponentsOk &&
        dosDontsOk &&
        materialsCraftOk,
    };
    const scoreBreakdown = {
      schemaAndYaml: (yamlParsedOk ? 14 : 0) + (frontmatterOk ? 6 : 0),
      contrastAndSymmetry: contrastOk ? 15 : 8,
      typographyAndFallback: typoCompleteOk ? 15 : 8,
      componentsAndMotion:
        (sigComponentsOk ? 6 : 2) + (motionCleanOk ? 5 : 2) + (materialsCraftOk ? 4 : 1),
      guardrailsAndProvenance: (dosDontsOk ? 6 : 2) + (v3.tags.length >= 3 ? 4 : 2),
      colorFidelity: options?.colorFidelityScore ?? 25,
    };
    const totalScore = Object.values(scoreBreakdown).reduce((a, b) => a + b, 0);
    return {
      parsed,
      audit: { gates, lightAudit, darkAudit, scoreBreakdown, totalScore },
    };
  }

  let yamlParsedOk = rawYamlBlocks.length >= 6;
  let yamlError: string | null = null;
  const parsedObjects: Record<string, unknown>[] = [];
  for (const blk of rawYamlBlocks) {
    try {
      const obj = parseYamlSubset(blk);
      if (Object.keys(obj).length === 0) {
        yamlParsedOk = false;
        yamlError = "Empty YAML block detected";
      }
      parsedObjects.push(obj);
    } catch (err) {
      yamlParsedOk = false;
      yamlError = err instanceof Error ? err.message : String(err);
    }
  }

  const frontmatterOk = Boolean(parsed.frontmatter.name && parsed.frontmatter.description);

  const lightKeys = Object.keys(parsed.colors.light);
  const darkKeys = Object.keys(parsed.colors.dark);
  const symmetryOk =
    lightKeys.length >= 20 &&
    lightKeys.length === darkKeys.length &&
    lightKeys.every((k) => k in parsed.colors.dark);

  const lightAudit = options?.lightAudit ?? measureThemeContrast(parsed.colors.light);
  const darkAudit = options?.darkAudit ?? measureThemeContrast(parsed.colors.dark);
  const contrastOk =
    lightAudit.afterPass === lightAudit.total && darkAudit.afterPass === darkAudit.total;

  const typoTiers = Object.values(parsed.typography);
  const typoCompleteOk =
    typoTiers.length >= 6 &&
    typoTiers.every((t) => Boolean(t.fontFamily && t.substitute && t.fallback)) &&
    typoTiers.some((t) => t.fallback.includes("PingFang"));

  const motionBlock = rawYamlBlocks.find((b) => b.includes("motion:")) || "";
  const motionCleanOk =
    Object.keys(parsed.motion).length >= 2 &&
    !motionBlock.includes('cubic-bezier(0.25"') &&
    !/cubic-bezier\([^)]+$/.test(motionBlock);

  const sigHeadingCount = Array.from(markdown.matchAll(/^###\s+.+$/gm)).filter(
    (m) => !/^###\s+(Do|Don't)\s*$/i.test(m[0]),
  ).length;
  const sigComponentsOk = sigHeadingCount >= 3;

  const doMatch = /###\s+Do\r?\n([\s\S]*?)(?=\r?\n###\s+Don't|$)/.exec(markdown);
  const dontMatch = /###\s+Don't\r?\n([\s\S]*?)(?=\r?\n##\s+|$)/.exec(markdown);
  const doCount = doMatch ? (doMatch[1]!.match(/^\s*-\s+/gm) || []).length : 0;
  const dontCount = dontMatch ? (dontMatch[1]!.match(/^\s*-\s+/gm) || []).length : 0;
  const dosDontsOk = doCount >= 3 && dontCount >= 3;

  const craftElemRadii = parsed.craft["element-radii"];
  const elementRadiiOk =
    Boolean(
      craftElemRadii &&
        typeof craftElemRadii === "object" &&
        Object.keys(craftElemRadii).length >= 4,
    ) || Object.keys(parsed.rounded).length >= 5;

  // Prose-vs-YAML hex consistency gate
  const yamlHexSet = new Set(
    rawYamlBlocks.flatMap((b) =>
      Array.from(b.matchAll(/#[0-9A-Fa-f]{6}\b/g)).map((m) => m[0].toUpperCase()),
    ),
  );
  const proseOnly = markdown
    .replace(/^---[\s\S]*?---/, "")
    .replace(/```yaml[\s\S]*?```/g, "")
    .replace(/###\s+Don't[\s\S]*?(?=\r?\n##\s+|$)/, "");
  const proseHexes = Array.from(
    new Set(Array.from(proseOnly.matchAll(/#[0-9A-Fa-f]{6}\b/g)).map((m) => m[0].toUpperCase())),
  );
  const strayProseHexes = proseHexes.filter((h) => !yamlHexSet.has(h));
  const proseYamlConsistentOk = strayProseHexes.length === 0;

  // v2.4 Materials & Craft completeness gate
  const materialsCraftOk = Boolean(
    parsed.materials.archetype &&
      parsed.materials["ground-texture"] &&
      parsed.materials["edge-specular"] &&
      parsed.materials["shadow-craft"] &&
      parsed.materials["asset-icon-finish"],
  );

  // v2.4 Visualizer Flat-Core compatibility gate
  const colorsObj = (parsedObjects.find((o) => o.colors)?.colors as Record<string, unknown>) || {};
  const spacingObj =
    (parsedObjects.find((o) => o.spacing)?.spacing as Record<string, unknown>) || {};
  const roundedObj =
    (parsedObjects.find((o) => o.rounded)?.rounded as Record<string, unknown>) || {};
  const colorsFlat = Object.entries(colorsObj)
    .filter(([k]) => k !== "light" && k !== "dark")
    .every(([, v]) => typeof v === "string");
  const spacingFlat = Object.values(spacingObj).every(
    (v) => typeof v === "string" || typeof v === "number",
  );
  const roundedFlat = Object.values(roundedObj).every(
    (v) => typeof v === "string" || typeof v === "number",
  );
  const visualizerFlatCoreOk = colorsFlat && spacingFlat && roundedFlat;

  const gates: DesignSystemAuditGates = {
    yamlParsedOk,
    yamlError,
    frontmatterOk,
    symmetryOk,
    contrastOk,
    typoCompleteOk,
    motionCleanOk,
    sigComponentsOk,
    dosDontsOk,
    elementRadiiOk,
    proseYamlConsistentOk,
    materialsCraftOk,
    visualizerFlatCoreOk,
    strayProseHexes,
    allPassed:
      yamlParsedOk &&
      frontmatterOk &&
      symmetryOk &&
      contrastOk &&
      typoCompleteOk &&
      motionCleanOk &&
      sigComponentsOk &&
      dosDontsOk &&
      elementRadiiOk &&
      proseYamlConsistentOk &&
      materialsCraftOk &&
      visualizerFlatCoreOk,
  };

  const scoreBreakdown = {
    schemaAndYaml:
      (yamlParsedOk ? 10 : 0) +
      (frontmatterOk ? 3 : 0) +
      (proseYamlConsistentOk ? 4 : 0) +
      (visualizerFlatCoreOk ? 3 : 0),
    contrastAndSymmetry: (symmetryOk ? 7 : 0) + (contrastOk ? 8 : 0),
    typographyAndFallback: typoCompleteOk ? 15 : 8,
    componentsAndMotion:
      (sigComponentsOk ? 6 : 2) +
      (elementRadiiOk ? 3 : 0) +
      (motionCleanOk ? 3 : 0) +
      (materialsCraftOk ? 3 : 0),
    guardrailsAndProvenance:
      (dosDontsOk ? 6 : 2) + (markdown.includes("## Audit & Provenance") ? 4 : 2),
    colorFidelity: options?.colorFidelityScore ?? 25,
  };
  const totalScore = Object.values(scoreBreakdown).reduce((a, b) => a + b, 0);

  return {
    parsed,
    audit: {
      gates,
      lightAudit,
      darkAudit,
      scoreBreakdown,
      totalScore,
    },
  };
}

export function compileDesignSystemSpec(ir: DesignSystemSpecIR): CompiledDesignSystemResult {
  const light = fillMissingThemeKeys(ir.colors.light, "light");
  const dark = fillMissingThemeKeys(ir.colors.dark, "dark");
  const lightAudit = tuneThemeContrast(light);
  const darkAudit = tuneThemeContrast(dark);

  const typography: Record<string, DesignSystemTypographyTier> = {};
  for (const [tier, t] of Object.entries(ir.typography)) {
    const isMono = tier.includes("mono");
    typography[tier] = {
      fontFamily: t.fontFamily || (isMono ? "JetBrains Mono" : "Inter"),
      substitute: t.substitute || t.fontFamily || (isMono ? "JetBrains Mono" : "Inter"),
      fallback:
        t.fallback && (isMono || t.fallback.includes("PingFang"))
          ? t.fallback
          : isMono
            ? MONO_FALLBACK
            : CJK_FALLBACK,
      fontSize: t.fontSize || "14px",
      fontWeight: t.fontWeight ?? 400,
      lineHeight: t.lineHeight || "20px",
      letterSpacing: t.letterSpacing || "0px",
    };
  }

  const accentsEntries = Object.entries(ir.colors.accents ?? {});
  const gradientEntries = Object.entries(ir.colors.gradients ?? {});
  const flatTopLevelColors: string[] = [
    ...accentsEntries.map(([k, v]) => `  ${k}: ${quoteYaml(v)}`),
    ...gradientEntries.map(
      ([k, v]) => `  ${k.startsWith("gradient-") ? k : `gradient-${k}`}: ${quoteYaml(v)}`,
    ),
  ];

  const typoYaml = Object.entries(typography)
    .map(
      ([tier, t]) => `  ${tier}:
    fontFamily: ${quoteYaml(t.fontFamily)}
    substitute: ${quoteYaml(t.substitute)}
    fallback: ${quoteYaml(t.fallback)}
    fontSize: ${t.fontSize}
    fontWeight: ${t.fontWeight}
    lineHeight: ${t.lineHeight}
    letterSpacing: ${t.letterSpacing}`,
    )
    .join("\n");

  const spacingYaml = Object.entries(ir.spacing)
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n");

  const comp = ir.composition;
  const compositionBlock = comp
    ? `\n\n\`\`\`yaml\ncomposition:\n  grid-system: ${quoteYaml(comp.gridSystem)}\n  hero-archetype: ${quoteYaml(comp.heroArchetype)}\n  hero-alignment: ${quoteYaml(comp.heroAlignment)}\n  hero-restraint: ${quoteYaml(comp.heroRestraint)}\n  whitespace-ratio: ${quoteYaml(comp.whitespaceRatio)}\n  section-rhythm: ${quoteYaml(comp.sectionRhythm)}\n  max-content-width: ${quoteYaml(comp.maxContentWidth)}\n  nav-pattern: ${quoteYaml(comp.navPattern)}\n\`\`\``
    : "";

  const surfaceTable = ir.surfaceLevels
    .map((s) => `| ${s.level} | ${s.name} | \`${s.value}\` | ${s.purpose} |`)
    .join("\n");

  const elevationYaml = Object.entries(ir.elevation)
    .map(([k, v]) => `  ${k}: ${quoteYaml(v)}`)
    .join("\n");

  const materialsYaml = renderNestedYaml(ir.materials as unknown as Record<string, unknown>, "  ");

  const roundedYaml = Object.entries(ir.rounded)
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n");

  const craftYaml = renderNestedYaml(ir.craft as unknown as Record<string, unknown>, "  ");

  const sigComponentsMd = ir.signatureComponents
    .map((c) => `### ${c.name}\n**Role:** ${c.role}\n\n${c.recipe}`)
    .join("\n\n");

  const motionYaml = Object.entries(ir.motion)
    .map(
      ([k, m]) => `  ${k}:
    duration: ${m.duration}
    delay: ${m.delay ?? "0ms"}
    timingFunction: ${quoteYaml(m.timingFunction)}`,
    )
    .join("\n");

  const dosMd = ir.dos.map((d) => `- ${d}`).join("\n");
  const dontsMd = ir.donts.map((d) => `- ${d}`).join("\n");
  const componentsIndexMd = (
    ir.componentsIndex ?? [
      "`components/button.html` — `button-primary`, `button-secondary`, `button-primary-disabled`, `button-icon`, `button-with-icon`",
      "`components/card.html` — `card-outlined`, `card-filled`, `card-interactive`",
      "`components/searchbar.html` — `searchbar-standard`",
      "`components/typography.html` — `typography-display`, `typography-body`, `typography-label`",
    ]
  )
    .map((c) => `- ${c}`)
    .join("\n");

  const markdown = `---
name: ${quoteYaml(ir.name)}
description: ${quoteYaml(ir.description)}
source: ${quoteYaml(ir.source)}
modality: ${quoteYaml(ir.modality)}
captureMode: ${quoteYaml(ir.captureMode)}
density: ${quoteYaml(ir.density)}
confidence: ${ir.confidence}
---

## Overview

${ir.overview}

## Colors

${ir.colorsSummary}

\`\`\`yaml
colors:
${flatTopLevelColors.length > 0 ? `${flatTopLevelColors.join("\n")}\n` : ""}  light:
${renderFlatMapYaml(light, "    ")}
  dark:
${renderFlatMapYaml(dark, "    ")}
\`\`\`

## Typography

${ir.typographySummary}

\`\`\`yaml
typography:
${typoYaml}
\`\`\`

## Layout & Spacing

${ir.layoutSummary}

\`\`\`yaml
spacing:
${spacingYaml}
\`\`\`${compositionBlock}

## Elevation & Depth

${ir.elevationSummary}

| Level | Name | Value | Purpose |
| :--- | :--- | :--- | :--- |
${surfaceTable}

\`\`\`yaml
elevation:
${elevationYaml}
\`\`\`

## Materials & Surface Craft

${ir.materialsSummary}

\`\`\`yaml
materials:
${materialsYaml}
\`\`\`

## Shapes

${ir.shapesSummary}

\`\`\`yaml
rounded:
${roundedYaml}
\`\`\`

## Composition, Iconography & Craft Rules

${ir.craftSummary}

\`\`\`yaml
craft:
${craftYaml}
\`\`\`

## Conditional Pattern Recipes & Interaction States

${sigComponentsMd}

## Motion & Micro-interaction

${ir.motionSummary}

\`\`\`yaml
motion:
${motionYaml}
\`\`\`

## Imagery & Iconography

${ir.imagerySummary}

## Voice & Content Strategy

${ir.voiceSummary}

## Do's & Don'ts

### Do
${dosMd}

### Don't
${dontsMd}

## Components

${componentsIndexMd}

## Audit & Provenance

- **Contrast Audit:** Light ${lightAudit.afterPass}/${lightAudit.total} passed (pre-tune ${lightAudit.beforePass}/${lightAudit.total}, auto-tuned ${lightAudit.fixes.length}); Dark ${darkAudit.afterPass}/${darkAudit.total} passed (pre-tune ${darkAudit.beforePass}/${darkAudit.total}, auto-tuned ${darkAudit.fixes.length}).
- **Provenance:** ${ir.provenanceNote}
- **Elapsed Preprocessing:** ${ir.preprocessMs ?? 0}ms
`;

  const { parsed, audit } = auditDesignSystemMarkdown(markdown, {
    lightAudit,
    darkAudit,
    colorFidelityScore: ir.colorFidelityScore ?? 25,
  });

  return {
    markdown,
    tokensCss: buildTokensCss(parsed),
    designTokensJson: buildDesignTokensJson(parsed),
    parsed,
    audit,
  };
}
