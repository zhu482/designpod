import {
  DESIGN_SYSTEM_REQUIRED_THEME_KEYS,
  type DesignSystemAuditGates,
  type DesignSystemAuditReport,
  type DesignSystemCompositionSpec,
  type DesignSystemContrastAuditSummary,
  type DesignSystemMotionToken,
  type DesignSystemParsedView,
  type DesignSystemSpecIR,
  type DesignSystemThemeColors,
  type DesignSystemThemeKey,
  type DesignSystemTypographyTier,
} from "@loom/contracts/design-system";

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

function measureThemeContrast(theme: Readonly<Record<string, string>>): DesignSystemContrastAuditSummary {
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

/**
 * Lightweight deterministic YAML subset parser for DESIGN.md frontmatter and fenced blocks.
 * Zero external runtime dependencies, preserves nested maps and scalar types.
 */
export function parseYamlSubset(src: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const stack: Array<{ indent: number; obj: Record<string, unknown> }> = [{ indent: -1, obj: root }];
  for (const rawLine of src.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = rawLine.search(/\S/);
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1]!.indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1]!.obj;
    if (rawVal === "") {
      const child: Record<string, unknown> = {};
      parent[key] = child;
      stack.push({ indent, obj: child });
    } else if (rawVal === "true") {
      parent[key] = true;
    } else if (rawVal === "false") {
      parent[key] = false;
    } else if (/^-?\d+(\.\d+)?$/.test(rawVal)) {
      parent[key] = Number(rawVal);
    } else if (
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      try {
        parent[key] = rawVal.startsWith('"') ? JSON.parse(rawVal) : rawVal.slice(1, -1);
      } catch {
        parent[key] = rawVal.slice(1, -1);
      }
    } else {
      parent[key] = rawVal;
    }
  }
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

export function parseDesignSystemMarkdown(markdown: string): DesignSystemParsedView {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  const rawFm = fmMatch ? parseYamlSubset(fmMatch[1]!) : {};
  const frontmatter: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(rawFm)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      frontmatter[k] = v;
    }
  }

  const overviewMatch = /##\s+Overview\r?\n+([\s\S]*?)(?=\r?\n##\s+|$)/.exec(markdown);
  const overview = overviewMatch ? overviewMatch[1]!.trim() : "";

  const yamlBlocks = Array.from(markdown.matchAll(/```yaml\r?\n([\s\S]*?)```/g)).map((m) =>
    parseYamlSubset(m[1]!),
  );

  const colorsRaw = (yamlBlocks.find((b) => b.colors)?.colors as Record<string, unknown>) || {};
  const topLevelColors: Record<string, string> = {};
  for (const [k, v] of Object.entries(colorsRaw)) {
    if (k === "light" || k === "dark") continue;
    if (typeof v === "string") topLevelColors[k] = v;
  }
  const lightColors = asStringMap(colorsRaw.light);
  const darkColors = asStringMap(colorsRaw.dark);

  const typoRaw = (yamlBlocks.find((b) => b.typography)?.typography as Record<string, unknown>) || {};
  const typography: Record<string, DesignSystemTypographyTier> = {};
  for (const [tier, rawTier] of Object.entries(typoRaw)) {
    if (!rawTier || typeof rawTier !== "object") continue;
    const t = rawTier as Record<string, unknown>;
    const isMono = tier.includes("mono");
    typography[tier] = {
      fontFamily: String(t.fontFamily || (isMono ? "JetBrains Mono" : "Inter")),
      substitute: String(t.substitute || t.fontFamily || (isMono ? "JetBrains Mono" : "Inter")),
      fallback: String(t.fallback || (isMono ? MONO_FALLBACK : CJK_FALLBACK)),
      fontSize: String(t.fontSize || "14px"),
      fontWeight: Number(t.fontWeight ?? 400),
      lineHeight: String(t.lineHeight || "20px"),
      letterSpacing: String(t.letterSpacing || "0px"),
    };
  }

  const spacing = asStringMap(yamlBlocks.find((b) => b.spacing)?.spacing);
  const compRaw = (yamlBlocks.find((b) => b.composition)?.composition as Record<string, unknown>) || null;
  const composition: DesignSystemCompositionSpec | undefined = compRaw
    ? {
        gridSystem: String(compRaw["grid-system"] || compRaw.gridSystem || "12-column") as DesignSystemCompositionSpec["gridSystem"],
        heroArchetype: String(compRaw["hero-archetype"] || compRaw.heroArchetype || "editorial-left") as DesignSystemCompositionSpec["heroArchetype"],
        heroAlignment: String(compRaw["hero-alignment"] || compRaw.heroAlignment || "left") === "center" ? "center" : "left",
        heroRestraint: String(compRaw["hero-restraint"] || compRaw.heroRestraint || "balanced") as DesignSystemCompositionSpec["heroRestraint"],
        whitespaceRatio: String(compRaw["whitespace-ratio"] || compRaw.whitespaceRatio || "balanced-editorial") as DesignSystemCompositionSpec["whitespaceRatio"],
        sectionRhythm: String(
          compRaw["section-rhythm"] ||
            compRaw.sectionRhythm ||
            "3x-4x card padding between major bands; alternate focal showcase and asymmetric grids",
        ),
        maxContentWidth: String(compRaw["max-content-width"] || compRaw.maxContentWidth || "1200px"),
        navPattern: String(compRaw["nav-pattern"] || compRaw.navPattern || "minimal-pill-cta") as DesignSystemCompositionSpec["navPattern"],
      }
    : undefined;
  const elevation = asStringMap(yamlBlocks.find((b) => b.elevation)?.elevation);
  const materials = (yamlBlocks.find((b) => b.materials)?.materials as Record<string, unknown>) || {};
  const rounded = asStringMap(yamlBlocks.find((b) => b.rounded)?.rounded);
  const craft = (yamlBlocks.find((b) => b.craft)?.craft as Record<string, unknown>) || {};

  const motionRaw = (yamlBlocks.find((b) => b.motion)?.motion as Record<string, unknown>) || {};
  const motion: Record<string, DesignSystemMotionToken> = {};
  for (const [k, rawM] of Object.entries(motionRaw)) {
    if (!rawM || typeof rawM !== "object") continue;
    const m = rawM as Record<string, unknown>;
    motion[k] = {
      duration: String(m.duration || "140ms"),
      delay: m.delay ? String(m.delay) : "0ms",
      timingFunction: String(m.timingFunction || "ease-out"),
    };
  }

  const componentsMatch = /##\s+Components\r?\n+([\s\S]*?)(?=\r?\n##\s+|$)/.exec(markdown);
  const components = componentsMatch
    ? componentsMatch[1]!
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*-\s*/, "").trim())
        .filter(Boolean)
    : [];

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
    lightLines.push(`  --ds-font-${tier}: ${t.fontWeight} ${t.fontSize}/${t.lineHeight} "${t.fontFamily}", "${t.substitute}", ${t.fallback};`);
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
    name: parsed.frontmatter.name || "Loom Design System",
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
      Object.entries(parsed.typography).map(([tier, t]) => [tier, { $type: "typography", $value: t }]),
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
    Boolean(craftElemRadii && typeof craftElemRadii === "object" && Object.keys(craftElemRadii).length >= 4) ||
    Object.keys(parsed.rounded).length >= 5;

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
  const spacingObj = (parsedObjects.find((o) => o.spacing)?.spacing as Record<string, unknown>) || {};
  const roundedObj = (parsedObjects.find((o) => o.rounded)?.rounded as Record<string, unknown>) || {};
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
    guardrailsAndProvenance: (dosDontsOk ? 6 : 2) + (markdown.includes("## Audit & Provenance") ? 4 : 2),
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
    ...gradientEntries.map(([k, v]) => `  ${k.startsWith("gradient-") ? k : `gradient-${k}`}: ${quoteYaml(v)}`),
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

  const materialsYaml = renderNestedYaml(
    ir.materials as unknown as Record<string, unknown>,
    "  ",
  );

  const roundedYaml = Object.entries(ir.rounded)
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n");

  const craftYaml = renderNestedYaml(
    ir.craft as unknown as Record<string, unknown>,
    "  ",
  );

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
