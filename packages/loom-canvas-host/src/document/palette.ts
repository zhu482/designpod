export interface LoomColorSwatch {
  id: string;
  labelZh: string;
  labelEn: string;
  /** Canonical hex value persisted to Markdown ("" means unset / default). */
  value: string;
  /** Visual preview swatch CSS color in UI pickers. */
  preview: string;
}

export const DESIGNPOD_TEXT_COLORS: readonly LoomColorSwatch[] = [
  { id: "default", labelZh: "默认", labelEn: "Default", value: "", preview: "currentColor" },
  { id: "red", labelZh: "红色", labelEn: "Red", value: "#c62222", preview: "#c62222" },
  { id: "orange", labelZh: "橙色", labelEn: "Orange", value: "#d34f0b", preview: "#d34f0b" },
  { id: "yellow", labelZh: "琥珀", labelEn: "Amber", value: "#b67c04", preview: "#b67c04" },
  { id: "green", labelZh: "绿色", labelEn: "Green", value: "#149343", preview: "#149343" },
  { id: "teal", labelZh: "青色", labelEn: "Teal", value: "#0782a0", preview: "#0782a0" },
  { id: "blue", labelZh: "蓝色", labelEn: "Blue", value: "#2159d3", preview: "#2159d3" },
  { id: "purple", labelZh: "紫色", labelEn: "Purple", value: "#842ed3", preview: "#842ed3" },
  { id: "grey", labelZh: "灰色", labelEn: "Gray", value: "#6b7280", preview: "#6b7280" },
];

export const DESIGNPOD_BG_COLORS: readonly LoomColorSwatch[] = [
  { id: "default", labelZh: "无背景", labelEn: "None", value: "", preview: "transparent" },
  { id: "red", labelZh: "浅红", labelEn: "Red", value: "#fee2e2", preview: "#fecaca" },
  { id: "orange", labelZh: "浅橙", labelEn: "Orange", value: "#ffedd5", preview: "#fed7aa" },
  { id: "yellow", labelZh: "浅黄", labelEn: "Yellow", value: "#fef3c7", preview: "#fde68a" },
  { id: "green", labelZh: "浅绿", labelEn: "Green", value: "#dcfce7", preview: "#bbf7d0" },
  { id: "teal", labelZh: "浅青", labelEn: "Teal", value: "#cffafe", preview: "#a5f3fc" },
  { id: "blue", labelZh: "浅蓝", labelEn: "Blue", value: "#dbeafe", preview: "#bfdbfe" },
  { id: "purple", labelZh: "浅紫", labelEn: "Purple", value: "#f3e8ff", preview: "#e9d5ff" },
  { id: "grey", labelZh: "浅灰", labelEn: "Gray", value: "#f3f4f6", preview: "#e5e7eb" },
];

export interface LoomTagColorDef {
  id: string;
  bg: string;
  fg: string;
  dot: string;
  legacyVar: string;
}

export const DESIGNPOD_TAG_COLORS: readonly LoomTagColorDef[] = [
  { id: "red", bg: "rgba(239, 68, 68, 0.14)", fg: "#b91c1c", dot: "#ef4444", legacyVar: "var(--affine-tag-red)" },
  { id: "orange", bg: "rgba(249, 115, 22, 0.14)", fg: "#c2410c", dot: "#f97316", legacyVar: "var(--affine-tag-orange)" },
  { id: "yellow", bg: "rgba(234, 179, 8, 0.16)", fg: "#a16207", dot: "#eab308", legacyVar: "var(--affine-tag-yellow)" },
  { id: "green", bg: "rgba(34, 197, 94, 0.14)", fg: "#15803d", dot: "#22c55e", legacyVar: "var(--affine-tag-green)" },
  { id: "teal", bg: "rgba(20, 184, 166, 0.14)", fg: "#0f766e", dot: "#14b8a6", legacyVar: "var(--affine-tag-teal)" },
  { id: "blue", bg: "rgba(59, 130, 246, 0.14)", fg: "#1d4ed8", dot: "#3b82f6", legacyVar: "var(--affine-tag-blue)" },
  { id: "purple", bg: "rgba(168, 85, 247, 0.14)", fg: "#7e22ce", dot: "#a855f7", legacyVar: "var(--affine-tag-purple)" },
  { id: "pink", bg: "rgba(236, 72, 153, 0.14)", fg: "#be185d", dot: "#ec4899", legacyVar: "var(--affine-tag-pink)" },
  { id: "gray", bg: "rgba(107, 114, 128, 0.14)", fg: "#374151", dot: "#6b7280", legacyVar: "var(--affine-tag-gray)" },
];

const AFFINE_FG_TO_HEX: Readonly<Record<string, string>> = {
  red: "#c62222",
  orange: "#d34f0b",
  yellow: "#b67c04",
  green: "#149343",
  teal: "#0782a0",
  blue: "#2159d3",
  purple: "#842ed3",
  grey: "#6b7280",
  gray: "#6b7280",
};

const AFFINE_BG_TO_HEX: Readonly<Record<string, string>> = {
  red: "#fee2e2",
  orange: "#ffedd5",
  yellow: "#fef3c7",
  green: "#dcfce7",
  teal: "#cffafe",
  blue: "#dbeafe",
  purple: "#f3e8ff",
  grey: "#f3f4f6",
  gray: "#f3f4f6",
};

const SAFE_CSS_COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s/%]+\)|hsla?\(\s*[\d.,\s/%deg]+\)|[a-z]{3,24})$/i;

/**
 * Normalizes incoming inline/CSS color strings (including legacy BlockSuite
 * `var(--affine-text-highlight-*, #hex)` expressions) into safe canonical CSS colors.
 */
export function normalizeIncomingColor(raw: string | null | undefined, kind: "color" | "background" = "color"): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const affineFg = /^var\(\s*--affine-text-highlight-foreground-([a-z]+)(?:\s*,\s*([^)]+))?\)$/i.exec(trimmed);
  if (affineFg) {
    const key = affineFg[1]?.toLowerCase() ?? "";
    const fallback = affineFg[2]?.trim();
    return AFFINE_FG_TO_HEX[key] ?? (fallback && SAFE_CSS_COLOR_RE.test(fallback) ? fallback : "");
  }

  const affineBg = /^var\(\s*--affine-text-highlight-([a-z]+)(?:\s*,\s*([^)]+))?\)$/i.exec(trimmed);
  if (affineBg) {
    const key = affineBg[1]?.toLowerCase() ?? "";
    const fallback = affineBg[2]?.trim();
    return AFFINE_BG_TO_HEX[key] ?? (fallback && SAFE_CSS_COLOR_RE.test(fallback) ? fallback : "");
  }

  // Handle var(--something, #fallback) by extracting safe fallback if needed
  const genericVar = /^var\(\s*--[a-z0-9_-]+\s*,\s*([^)]+)\)$/i.exec(trimmed);
  if (genericVar?.[1]) {
    const fallback = genericVar[1].trim();
    if (SAFE_CSS_COLOR_RE.test(fallback)) return fallback;
  }

  if (SAFE_CSS_COLOR_RE.test(trimmed)) {
    return trimmed;
  }

  void kind;
  return "";
}

export function resolveTagColorDef(rawColor: string | null | undefined, fallbackIndex = 0): LoomTagColorDef {
  const trimmed = (rawColor ?? "").trim().toLowerCase();
  if (trimmed) {
    const hit = DESIGNPOD_TAG_COLORS.find(
      (c) =>
        c.id === trimmed ||
        c.legacyVar.toLowerCase() === trimmed ||
        trimmed.includes(`--affine-tag-${c.id}`) ||
        c.dot.toLowerCase() === trimmed ||
        c.fg.toLowerCase() === trimmed,
    );
    if (hit) return hit;
  }
  return DESIGNPOD_TAG_COLORS[Math.abs(fallbackIndex) % DESIGNPOD_TAG_COLORS.length] ?? DESIGNPOD_TAG_COLORS[5]!;
}
