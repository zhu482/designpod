import type { DesignSystemAsset } from "@loom/contracts/design-system";
import {
  Check,
  Copy,
  Download,
  Layers,
  Moon,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";

export interface DesignSystemVisualizerCardProps {
  readonly asset: DesignSystemAsset;
  readonly compact?: boolean;
  readonly onRollbackVersion?: (versionId: string) => Promise<void> | void;
  readonly onExport?: () => Promise<void> | void;
  readonly onDelete?: () => Promise<void> | void;
}

const TOKEN_PURPOSE_MAP: Readonly<Record<string, string>> = {
  primary: "Primary interactive CTA, active anchors, and key selection states.",
  "on-primary": "High-contrast foreground text and icons placed on primary actions.",
  "primary-container": "Tonal fill for emphasized badges, active containers, and hover states.",
  "on-primary-container": "Readable ink paired with primary-container surfaces.",
  secondary: "Quiet supporting controls, metadata labels, and secondary actions.",
  "on-secondary": "Foreground ink placed on secondary pills and buttons.",
  "secondary-container": "Soft resting fill for recessed pills, tabs, and neutral chips.",
  "on-secondary-container": "High-contrast label color over secondary containers.",
  success: "Positive confirmation states, paid badges, and completed milestones.",
  warning: "Cautionary alerts, pending quotas, and attention indicators.",
  error: "Destructive actions, validation errors, and critical status alerts.",
  "error-container": "Soft tinted alert banner background for error callouts.",
  background: "Default page ground canvas establishing overall studio atmosphere.",
  "on-background": "Primary display headings and ink sitting directly on canvas ground.",
  surface: "Elevated cards, floating drawers, and primary structured panels.",
  "surface-container-lowest": "Crispest foreground sheet surface for focus cards.",
  "surface-container-low": "Quiet navigation rails and subtle secondary panes.",
  "surface-container": "Recessed tonal wells for composers, search bars, and filter toggles.",
  "surface-container-high": "Hover and pressed surface states with subtle depth shift.",
  "on-surface": "Primary headings and body copy on card surfaces.",
  "on-surface-variant": "Muted subtitles, timestamps, and quiet helper copy.",
  outline: "Prominent control strokes, focus outlines, and icon anchors.",
  "outline-variant": "Whisper-thin 1px hairlines separating cards, rows, and panels.",
};

function prettyTokenLabel(key: string): string {
  return key
    .replace(/^gradient-/, "Gradient ")
    .split("-")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

function isHexColor(v: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test((v || "").trim());
}

function flattenEntries(obj: unknown): Array<{ key: string; value: string }> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const rows: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
        rows.push({ key: `${k}.${nk}`, value: String(nv ?? "") });
      }
    } else {
      rows.push({ key: k, value: String(v ?? "") });
    }
  }
  return rows;
}

export interface MiniSpecimenPalette {
  readonly isDark: boolean;
  readonly background: string;
  readonly surface: string;
  readonly subtleSurface: string;
  readonly ink: string;
  readonly mutedInk: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly accent1: string;
  readonly accent2: string;
  readonly border: string;
  readonly displayFont: string;
  readonly archetype: string;
  readonly title: string;
}

/**
 * Reusable live miniature UI screen specimen driven 100% by a Design System's real tokens.
 * Used both inside Refero-style Gallery Cards and the 3-card Detail Showcase strip.
 */
export function DesignSystemMiniScreen({
  palette,
  variant = "hero",
}: {
  readonly palette: MiniSpecimenPalette;
  readonly variant?: "hero" | "dashboard" | "workspace";
}) {
  const isGlass = /glass/i.test(palette.archetype);
  const isDarkBeam = palette.isDark && /beam|dark/i.test(palette.archetype);
  const isHairline = /hairline|swiss|editorial/i.test(palette.archetype);

  const canvasBackground = isDarkBeam
    ? `linear-gradient(128deg, ${palette.background} 22%, ${palette.primary}38 50%, ${palette.background} 76%), ${palette.background}`
    : isGlass
      ? `radial-gradient(circle at 18% 12%, rgba(255,255,255,0.75) 0%, ${palette.background} 65%)`
      : `radial-gradient(circle at 50% 10%, ${palette.accent1}22 0%, transparent 55%), ${palette.background}`;

  const cardStyle = isGlass
    ? {
        backgroundColor: palette.isDark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.68)",
        border: `1px solid ${palette.isDark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.85)"}`,
        boxShadow: "0 6px 18px rgba(44,46,53,0.06), inset 0 1px 0 rgba(255,255,255,0.9)",
      }
    : isHairline
      ? {
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          boxShadow: "none",
        }
      : {
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          boxShadow: palette.isDark
            ? "0 8px 20px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.10)"
            : "0 4px 14px rgba(12,18,24,0.05)",
        };

  if (variant === "dashboard") {
    return (
      <div
        className="flex h-full w-full flex-col justify-between overflow-hidden p-4 select-none"
        style={{ background: canvasBackground, color: palette.ink }}
      >
        <div className="flex items-center justify-between">
          <div>
            <div
              className="text-[11px] font-semibold tracking-tight"
              style={{ fontFamily: `"${palette.displayFont}", sans-serif` }}
            >
              Plans & Metrics
            </div>
            <div className="text-[8.5px]" style={{ color: palette.mutedInk }}>
              Live token specimen
            </div>
          </div>
          <div
            className="flex items-center gap-1 rounded-full p-0.5 text-[8px]"
            style={{ backgroundColor: palette.subtleSurface }}
          >
            <span className="px-1.5 py-0.5" style={{ color: palette.mutedInk }}>
              Monthly
            </span>
            <span
              className="rounded-full px-1.5 py-0.5 font-medium"
              style={{ backgroundColor: palette.surface, color: palette.ink }}
            >
              Annual
            </span>
          </div>
        </div>

        <div className="my-2.5 grid grid-cols-3 gap-2">
          {[
            { name: "Starter", price: "$19", active: false },
            { name: "Studio", price: "$48", active: true },
            { name: "Scale", price: "$96", active: false },
          ].map((tier) => (
            <div
              key={tier.name}
              className="flex flex-col justify-between rounded-xl p-2"
              style={cardStyle}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[8.5px] font-semibold">{tier.name}</span>
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: tier.active ? palette.primary : palette.accent1 }}
                  />
                </div>
                <div
                  className="mt-1 text-[13px] font-semibold tabular-nums"
                  style={{ fontFamily: `"${palette.displayFont}", sans-serif` }}
                >
                  {tier.price}
                </div>
              </div>
              <div
                className="mt-2 rounded-full py-1 text-center text-[7.5px] font-medium"
                style={
                  tier.active
                    ? { backgroundColor: palette.primary, color: palette.onPrimary }
                    : { backgroundColor: palette.subtleSurface, color: palette.ink }
                }
              >
                {tier.active ? "Active" : "Select"}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl p-2" style={cardStyle}>
          <div className="mb-1.5 flex items-center justify-between text-[8px]">
            <span className="font-medium">Compute Allocation</span>
            <span className="font-mono" style={{ color: palette.mutedInk }}>
              72%
            </span>
          </div>
          <div
            className="h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: palette.subtleSurface }}
          >
            <div
              className="h-full w-[72%] rounded-full"
              style={{
                background: `linear-gradient(90deg, ${palette.accent2}, ${palette.accent1})`,
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "workspace") {
    return (
      <div
        className="flex h-full w-full gap-2.5 overflow-hidden p-3.5 select-none"
        style={{ background: canvasBackground, color: palette.ink }}
      >
        {/* Mini left rail */}
        <div
          className="flex w-[32%] flex-col justify-between rounded-xl p-2"
          style={{
            backgroundColor: palette.subtleSurface,
            border: `1px solid ${palette.border}`,
          }}
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 px-1">
              <span
                className="size-3 rounded-md"
                style={{ backgroundColor: palette.primary }}
              />
              <span className="truncate text-[8.5px] font-semibold">Studio</span>
            </div>
            <div
              className="rounded-full px-2 py-1 text-[8px] font-medium"
              style={{ backgroundColor: palette.surface, color: palette.ink }}
            >
              Overview
            </div>
            <div className="px-2 py-0.5 text-[8px]" style={{ color: palette.mutedInk }}>
              Library
            </div>
            <div className="px-2 py-0.5 text-[8px]" style={{ color: palette.mutedInk }}>
              Billing
            </div>
          </div>
          <div
            className="rounded-lg px-2 py-1.5 text-[7.5px] font-medium"
            style={{
              background: `linear-gradient(135deg, ${palette.accent1}66, ${palette.accent2}55)`,
              color: palette.ink,
            }}
          >
            Pro Plan
          </div>
        </div>

        {/* Mini right hairline stream */}
        <div className="flex flex-1 flex-col justify-between rounded-xl p-2.5" style={cardStyle}>
          <div className="flex items-center justify-between">
            <span className="text-[9.5px] font-semibold">Activity Stream</span>
            <span
              className="rounded-full px-2 py-0.5 text-[7.5px]"
              style={{ backgroundColor: palette.subtleSurface, color: palette.mutedInk }}
            >
              Search…
            </span>
          </div>
          <div className="my-2 space-y-1.5">
            {[
              { label: "Visual System Spec", tag: "Ready", dot: palette.accent1 },
              { label: "Spatial Audio Pass", tag: "Live", dot: palette.accent2 },
              { label: "Q4 Release Deck", tag: "Draft", dot: palette.primary },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between border-b pb-1.5 text-[8px] last:border-b-0 last:pb-0"
                style={{ borderColor: palette.border }}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="size-1.5 rounded-full" style={{ backgroundColor: row.dot }} />
                  <span className="truncate">{row.label}</span>
                </span>
                <span className="font-mono text-[7.5px]" style={{ color: palette.mutedInk }}>
                  {row.tag}
                </span>
              </div>
            ))}
          </div>
          <div
            className="rounded-full py-1 text-center text-[8px] font-medium"
            style={{ backgroundColor: palette.primary, color: palette.onPrimary }}
          >
            + Create new
          </div>
        </div>
      </div>
    );
  }

  // Default: Hero specimen
  return (
    <div
      className="flex h-full w-full flex-col justify-between overflow-hidden px-4 pt-3.5 pb-3 select-none"
      style={{ background: canvasBackground, color: palette.ink }}
    >
      {/* Mini Top Nav */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ backgroundColor: palette.primary }} />
          <span className="max-w-[110px] truncate text-[9px] font-semibold tracking-tight">
            {palette.title.split(" ")[0]}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[8px]" style={{ color: palette.mutedInk }}>
          <span>Product</span>
          <span>System</span>
          <span
            className="rounded-full px-2 py-0.5 font-medium"
            style={{ backgroundColor: palette.primary, color: palette.onPrimary }}
          >
            Start
          </span>
        </div>
      </div>

      {/* Center Hero Headline */}
      <div className="my-2 flex flex-col items-center text-center">
        <div
          className="mb-1.5 size-5 rounded-full opacity-90"
          style={{
            background: `radial-gradient(circle, ${palette.surface} 0%, ${palette.accent2} 45%, ${palette.accent1} 100%)`,
          }}
        />
        <div
          className="text-[14px] leading-tight font-semibold tracking-tight"
          style={{ fontFamily: `"${palette.displayFont}", sans-serif` }}
        >
          Crafted for clarity.
        </div>
        <div className="mt-0.5 text-[8.5px]" style={{ color: palette.mutedInk }}>
          {palette.displayFont} · {palette.archetype}
        </div>
      </div>

      {/* Bottom 3 Mini Surface Cards */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { t: "Generate", c: palette.accent1 },
          { t: "Refine", c: palette.accent2 },
          { t: "Publish", c: palette.primary },
        ].map((item) => (
          <div key={item.t} className="rounded-xl p-2" style={cardStyle}>
            <span
              className="mb-1.5 block size-2.5 rounded-md"
              style={{ backgroundColor: item.c }}
            />
            <div className="text-[8.5px] font-semibold">{item.t}</div>
            <div
              className="mt-1 h-1 w-4/5 rounded-full opacity-35"
              style={{ backgroundColor: palette.mutedInk }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Brand Squircle Emblem synthesized dynamically from the Design System's own palette.
 */
export function DesignSystemBrandMark({
  primary,
  accent1,
  accent2,
  size = "md",
}: {
  readonly primary: string;
  readonly accent1: string;
  readonly accent2: string;
  readonly size?: "sm" | "md" | "lg";
}) {
  const dims =
    size === "lg"
      ? "size-[72px] rounded-[20px]"
      : size === "sm"
        ? "size-9 rounded-[11px]"
        : "size-11 rounded-[14px]";
  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden shadow-[0_8px_22px_rgba(12,18,24,0.14)] ${dims}`}
      style={{
        background: `radial-gradient(circle at 26% 24%, ${accent2} 0%, ${primary} 72%)`,
      }}
    >
      <div
        className="absolute inset-0 opacity-60"
        style={{
          background: `radial-gradient(circle at 78% 76%, ${accent1} 0%, transparent 62%)`,
        }}
      />
      <div className="relative flex items-center gap-1">
        <span className="size-2.5 rounded-full bg-white/95 shadow-xs" />
        <span className="size-2 rounded-full bg-white/65" />
      </div>
    </div>
  );
}

const HERO_ARCHETYPE_LABELS: Record<string, string> = {
  "editorial-left": "左对齐编辑首屏",
  "centered-focus": "居中聚焦首屏",
  "split-media": "左右图文分栏",
  "full-bleed-immersive": "全幅沉浸大图",
  "workbench-preview": "首屏接产品工作台",
};

const GRID_SYSTEM_LABELS: Record<string, string> = {
  "12-column": "12 栏标准栅格",
  "asymmetric-split": "非对称 2:1 栅格",
  "bento-modular": "Bento 大小混排",
  "sidebar-workbench": "左侧栏工作台",
  "editorial-column": "编辑单栏长阅读",
};

const RESTRAINT_LABELS: Record<string, string> = {
  "minimal-quiet": "极简克制（无多余徽章）",
  balanced: "平衡有度",
  "rich-showcase": "丰富展示（多入口/数据）",
};

const WHITESPACE_LABELS: Record<string, string> = {
  "compact-dense": "紧凑工具型",
  "balanced-editorial": "标准均衡留白",
  "generous-gallery": "宽裕画廊呼吸感",
};

function CompositionWireframePreview({
  composition,
  palette,
}: {
  composition: NonNullable<DesignSystemAsset["parsed"]["composition"]>;
  palette: {
    background: string;
    surface: string;
    subtleSurface: string;
    ink: string;
    mutedInk: string;
    primary: string;
    border: string;
  };
}) {
  const isSidebar = composition.gridSystem === "sidebar-workbench" || composition.navPattern === "sidebar-rail";
  const isCentered = composition.heroAlignment === "center" || composition.heroArchetype === "centered-focus";
  const isSplit = composition.heroArchetype === "split-media";
  const isWorkbench = composition.heroArchetype === "workbench-preview";
  const isBento = composition.gridSystem === "bento-modular";
  const isQuiet = composition.heroRestraint === "minimal-quiet";
  const contentX = isSidebar ? 54 : 16;
  const contentW = isSidebar ? 190 : 228;

  return (
    <svg
      viewBox="0 0 260 154"
      className="h-auto w-full max-w-[260px] shrink-0 rounded-2xl"
      style={{
        backgroundColor: palette.background,
        border: `1px solid ${palette.border}`,
      }}
      role="img"
      aria-label="版式构图线框示意"
    >
      {/* Navigation Chrome */}
      {isSidebar ? (
        <g>
          <rect x="0" y="0" width="44" height="154" fill={palette.surface} />
          <line x1="44" y1="0" x2="44" y2="154" stroke={palette.border} strokeWidth="1" />
          <circle cx="14" cy="14" r="4" fill={palette.primary} />
          <rect x="10" y="28" width="24" height="4" rx="2" fill={palette.ink} opacity="0.55" />
          <rect x="10" y="38" width="20" height="3.5" rx="1.75" fill={palette.mutedInk} opacity="0.35" />
          <rect x="10" y="47" width="22" height="3.5" rx="1.75" fill={palette.mutedInk} opacity="0.35" />
          <rect x="10" y="56" width="18" height="3.5" rx="1.75" fill={palette.mutedInk} opacity="0.28" />
        </g>
      ) : (
        <g>
          <rect x="0" y="0" width="260" height="22" fill={palette.surface} opacity="0.88" />
          <line x1="0" y1="22" x2="260" y2="22" stroke={palette.border} strokeWidth="1" />
          <circle cx="18" cy="11" r="3.5" fill={palette.ink} opacity="0.8" />
          <rect x="26" y="9" width="22" height="4" rx="2" fill={palette.ink} opacity="0.6" />
          <rect x="104" y="9.5" width="14" height="3" rx="1.5" fill={palette.mutedInk} opacity="0.4" />
          <rect x="124" y="9.5" width="14" height="3" rx="1.5" fill={palette.mutedInk} opacity="0.4" />
          <rect x="144" y="9.5" width="14" height="3" rx="1.5" fill={palette.mutedInk} opacity="0.4" />
          <rect
            x="220"
            y="6"
            width="26"
            height="10"
            rx={composition.navPattern === "minimal-pill-cta" ? 5 : 3}
            fill={palette.primary}
          />
        </g>
      )}

      {/* Hero Band */}
      {isSplit ? (
        <g>
          {!isQuiet && <rect x={contentX} y="34" width="38" height="6" rx="3" fill={palette.subtleSurface} stroke={palette.border} strokeWidth="0.8" />}
          <rect x={contentX} y={isQuiet ? 38 : 45} width={contentW * 0.44} height="8" rx="3" fill={palette.ink} opacity="0.88" />
          <rect x={contentX} y={isQuiet ? 50 : 57} width={contentW * 0.36} height="6" rx="2.5" fill={palette.ink} opacity="0.72" />
          <rect x={contentX} y={isQuiet ? 62 : 68} width={contentW * 0.42} height="3.5" rx="1.75" fill={palette.mutedInk} opacity="0.45" />
          <rect x={contentX} y="78" width="36" height="11" rx="4" fill={palette.primary} />
          {!isQuiet && <rect x={contentX + 42} y="78" width="32" height="11" rx="4" fill={palette.surface} stroke={palette.border} strokeWidth="0.9" />}
          <rect x={contentX + contentW * 0.52} y="34" width={contentW * 0.48} height="58" rx="8" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
          <rect x={contentX + contentW * 0.56} y="42" width={contentW * 0.24} height="5" rx="2" fill={palette.primary} opacity="0.35" />
          <rect x={contentX + contentW * 0.56} y="52" width={contentW * 0.4} height="32" rx="5" fill={palette.subtleSurface} />
        </g>
      ) : isCentered ? (
        <g>
          {!isQuiet && (
            <rect
              x={contentX + contentW / 2 - 24}
              y="32"
              width="48"
              height="6"
              rx="3"
              fill={palette.subtleSurface}
              stroke={palette.border}
              strokeWidth="0.8"
            />
          )}
          <rect x={contentX + contentW / 2 - 58} y={isQuiet ? 36 : 43} width="116" height="8" rx="3" fill={palette.ink} opacity="0.88" />
          <rect x={contentX + contentW / 2 - 42} y={isQuiet ? 49 : 55} width="84" height="4" rx="2" fill={palette.mutedInk} opacity="0.45" />
          <rect x={contentX + contentW / 2 - (isQuiet ? 20 : 38)} y="65" width="38" height="11" rx="4" fill={palette.primary} />
          {!isQuiet && (
            <rect
              x={contentX + contentW / 2 + 4}
              y="65"
              width="34"
              height="11"
              rx="4"
              fill={palette.surface}
              stroke={palette.border}
              strokeWidth="0.9"
            />
          )}
        </g>
      ) : (
        <g>
          {!isQuiet && <rect x={contentX} y="32" width="42" height="6" rx="3" fill={palette.subtleSurface} stroke={palette.border} strokeWidth="0.8" />}
          <rect x={contentX} y={isQuiet ? 34 : 42} width={contentW * 0.62} height="8" rx="3" fill={palette.ink} opacity="0.88" />
          <rect x={contentX} y={isQuiet ? 46 : 54} width={contentW * 0.44} height="7" rx="3" fill={palette.ink} opacity="0.72" />
          <rect x={contentX} y={isQuiet ? 58 : 65} width={contentW * 0.56} height="3.5" rx="1.75" fill={palette.mutedInk} opacity="0.45" />
          {!isQuiet && <rect x={contentX} y="73" width="36" height="10" rx="4" fill={palette.primary} />}
        </g>
      )}

      {/* Lower Band: Grid / Workbench Showcase */}
      {isWorkbench ? (
        <g>
          <rect x={contentX} y="88" width={contentW} height="54" rx="8" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
          <rect x={contentX + 6} y="95" width={contentW * 0.22} height="40" rx="4" fill={palette.subtleSurface} />
          <rect x={contentX + contentW * 0.26} y="95" width={contentW * 0.44} height="40" rx="4" fill={palette.background} stroke={palette.border} strokeWidth="0.7" />
          <rect x={contentX + contentW * 0.73} y="95" width={contentW * 0.23} height="40" rx="4" fill={palette.subtleSurface} />
        </g>
      ) : isBento ? (
        <g>
          <rect x={contentX} y="98" width={contentW * 0.58} height="44" rx="7" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
          <rect x={contentX + contentW * 0.62} y="98" width={contentW * 0.38} height="20" rx="6" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
          <rect x={contentX + contentW * 0.62} y="122" width={contentW * 0.38} height="20" rx="6" fill={palette.subtleSurface} stroke={palette.border} strokeWidth="1" />
        </g>
      ) : (
        <g>
          <rect x={contentX} y="98" width={(contentW - 12) / 3} height="44" rx="7" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
          <rect x={contentX + (contentW - 12) / 3 + 6} y="98" width={(contentW - 12) / 3} height="44" rx="7" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
          <rect x={contentX + ((contentW - 12) / 3 + 6) * 2} y="98" width={(contentW - 12) / 3} height="44" rx="7" fill={palette.surface} stroke={palette.border} strokeWidth="1" />
        </g>
      )}
    </svg>
  );
}

export function DesignSystemVisualizerCard({
  asset,
  compact = false,
  onRollbackVersion,
  onExport,
  onDelete,
}: DesignSystemVisualizerCardProps) {
  const [view, setView] = useState<"preview" | "markdown">("preview");
  const isDarkDefault = /dark|beam/i.test(String(asset.parsed.materials.archetype || ""));
  const [themeMode, setThemeMode] = useState<"light" | "dark">(isDarkDefault ? "dark" : "light");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeTheme = useMemo(
    () => (themeMode === "dark" ? asset.parsed.colors.dark : asset.parsed.colors.light),
    [asset.parsed.colors, themeMode],
  );
  const topColors = asset.parsed.colors.topLevel;

  function copyValue(key: string, val: string) {
    void navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1400);
  }

  const flatHexAccents = useMemo(
    () => Object.entries(topColors).filter(([, v]) => isHexColor(v)),
    [topColors],
  );
  const flatGradients = useMemo(
    () => Object.entries(topColors).filter(([, v]) => !isHexColor(v)),
    [topColors],
  );

  const displayTypo = asset.parsed.typography["display-md"];
  const archetype = String(asset.parsed.materials.archetype || "custom");

  const miniPalette: MiniSpecimenPalette = useMemo(
    () => ({
      isDark: themeMode === "dark",
      background: activeTheme.background || (themeMode === "dark" ? "#0E1015" : "#F5F5F7"),
      surface: activeTheme.surface || (themeMode === "dark" ? "#171A21" : "#FFFFFF"),
      subtleSurface:
        activeTheme["surface-container"] || (themeMode === "dark" ? "#1F232D" : "#EFEFF2"),
      ink: activeTheme["on-surface"] || (themeMode === "dark" ? "#F5F5F7" : "#141518"),
      mutedInk: activeTheme["on-surface-variant"] || (themeMode === "dark" ? "#9EA4B0" : "#6C727B"),
      primary: activeTheme.primary || "#141518",
      onPrimary: activeTheme["on-primary"] || "#FFFFFF",
      accent1: flatHexAccents[0]?.[1] || "#C7BEDB",
      accent2: flatHexAccents[1]?.[1] || "#EFB490",
      border: activeTheme["outline-variant"] || (themeMode === "dark" ? "#292E3A" : "#E7E8EC"),
      displayFont: displayTypo?.fontFamily || "Inter",
      archetype,
      title: asset.name,
    }),
    [activeTheme, archetype, asset.name, displayTypo?.fontFamily, flatHexAccents, themeMode],
  );

  const brandSwatches = useMemo(
    () =>
      [
        "primary",
        "on-primary",
        "primary-container",
        "secondary",
        "secondary-container",
        "success",
        "warning",
        "error",
      ]
        .filter((k) => Boolean(activeTheme[k]))
        .map((k) => ({ key: k, value: activeTheme[k]! })),
    [activeTheme],
  );

  const accentSwatches = useMemo(
    () => [
      ...flatHexAccents.map(([key, value]) => ({ key, value })),
      ...flatGradients.map(([key, value]) => ({ key, value })),
    ],
    [flatGradients, flatHexAccents],
  );

  const neutralSwatches = useMemo(
    () =>
      [
        "background",
        "surface",
        "surface-container-low",
        "surface-container",
        "surface-container-high",
        "on-surface",
        "on-surface-variant",
        "outline",
        "outline-variant",
      ]
        .filter((k) => Boolean(activeTheme[k]))
        .map((k) => ({ key: k, value: activeTheme[k]! })),
    [activeTheme],
  );

  const materialRows = useMemo(
    () => flattenEntries(asset.parsed.materials),
    [asset.parsed.materials],
  );
  const craftRows = useMemo(() => flattenEntries(asset.parsed.craft), [asset.parsed.craft]);

  const primaryFill =
    topColors["gradient-obsidian"] && themeMode === "light" && activeTheme.primary === "#0C1218"
      ? topColors["gradient-obsidian"]
      : miniPalette.primary;
  const buttonRadius =
    (asset.parsed.craft["element-radii"] as Record<string, string> | undefined)?.buttons ||
    asset.parsed.rounded.full ||
    "9999px";

  return (
    <div className={compact ? "space-y-4 text-xs" : "mx-auto w-full max-w-[1160px] space-y-6 pb-10"}>
      {/* 1. Refero-Style Hero Banner */}
      <section className="flex flex-wrap items-center justify-between gap-5 rounded-[24px] border border-border/60 bg-muted/45 px-7 py-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.5px] text-foreground">
              {asset.name}
            </h1>
          </div>
          <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground">
            {asset.description}
          </p>
        </div>
        {asset.brandIconUrl ? (
          <img
            src={asset.brandIconUrl}
            alt={asset.name}
            className="size-[72px] shrink-0 rounded-[20px] border border-border/70 object-cover shadow-[0_8px_22px_rgba(12,18,24,0.12)]"
          />
        ) : (
          <DesignSystemBrandMark
            primary={miniPalette.primary}
            accent1={miniPalette.accent1}
            accent2={miniPalette.accent2}
            size="lg"
          />
        )}
      </section>

      {/* 2. Action Bar (Left: Preview | DESIGN.md, Right: 4 Icon Buttons) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="设计资产视图切换"
          className="inline-flex items-center rounded-full bg-muted p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={view === "preview"}
            onClick={() => setView("preview")}
            className={`rounded-full px-4 py-1.5 text-[12.5px] font-medium transition-all ${
              view === "preview"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "markdown"}
            onClick={() => setView("markdown")}
            className={`rounded-full px-4 py-1.5 text-[12.5px] font-medium transition-all ${
              view === "markdown"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            DESIGN.md
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            title={themeMode === "light" ? "切换暗色预览" : "切换浅色预览"}
            aria-label={themeMode === "light" ? "切换暗色预览" : "切换浅色预览"}
            onClick={() => setThemeMode((m) => (m === "light" ? "dark" : "light"))}
            className="flex size-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            {themeMode === "light" ? <Moon className="size-4" /> : <Sun className="size-4" />}
          </button>

          <button
            type="button"
            title={copiedKey === "top-md" ? "已复制 DESIGN.md" : "复制 DESIGN.md"}
            aria-label="复制 DESIGN.md"
            onClick={() => copyValue("top-md", asset.markdown)}
            className={`flex size-9 items-center justify-center rounded-full border bg-card transition-colors ${
              copiedKey === "top-md"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            }`}
          >
            {copiedKey === "top-md" ? <Check className="size-4" /> : <Copy className="size-4" />}
          </button>

          {onExport ? (
            <button
              type="button"
              title="下载 DESIGN.md"
              aria-label="下载 DESIGN.md"
              onClick={() => void onExport()}
              className="flex size-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <Download className="size-4" />
            </button>
          ) : null}

          {onDelete ? (
            <button
              type="button"
              disabled={asset.isPreset}
              title={asset.isPreset ? "官方精选受保护，不可删除" : "删除设计资产"}
              aria-label="删除设计资产"
              onClick={() => void onDelete()}
              className={`flex size-9 items-center justify-center rounded-full border border-border bg-card transition-colors ${
                asset.isPreset
                  ? "cursor-not-allowed text-muted-foreground/35"
                  : "text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
              }`}
            >
              <Trash2 className="size-4" />
            </button>
          ) : null}
        </div>
      </div>

      {view === "markdown" ? (
        <div className="rounded-[20px] border border-border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-mono text-[12px] text-muted-foreground">
              DESIGN.md · {asset.currentVersionId} · 100% Flat-Core Visualizer Standard
            </span>
            <button
              type="button"
              onClick={() => copyValue("raw-md", asset.markdown)}
              className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-[12px] font-medium text-foreground"
            >
              {copiedKey === "raw-md" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{copiedKey === "raw-md" ? "已复制" : "复制完整 DESIGN.md"}</span>
            </button>
          </div>
          <pre className="overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl bg-muted/60 p-5 font-mono text-[12px] leading-relaxed text-foreground">
            {asset.markdown}
          </pre>
        </div>
      ) : (
        <div className="space-y-10">
          {/* 3. Three-Screen Showcase Strip (Real Cover + Live Token Specimens) */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {asset.previewImages && asset.previewImages.length >= 3 ? (
              asset.previewImages.slice(0, 3).map((src, idx) => (
                <div
                  key={`${asset.id}-prev-${idx}`}
                  className="aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 bg-muted/40 shadow-[0_2px_12px_rgba(12,18,24,0.05)]"
                >
                  <img
                    src={src}
                    alt={`${asset.name} preview ${idx + 1}`}
                    className="h-full w-full object-cover object-top"
                  />
                </div>
              ))
            ) : asset.coverImageUrl ? (
              <>
                <div className="aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 bg-muted/40 shadow-[0_2px_12px_rgba(12,18,24,0.05)]">
                  <img
                    src={asset.coverImageUrl}
                    alt={`${asset.name} cover`}
                    className="h-full w-full object-cover object-top"
                  />
                </div>
                {(["dashboard", "workspace"] as const).map((variant) => (
                  <div
                    key={variant}
                    className="aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 shadow-[0_2px_12px_rgba(12,18,24,0.05)]"
                  >
                    <DesignSystemMiniScreen palette={miniPalette} variant={variant} />
                  </div>
                ))}
              </>
            ) : (
              (["hero", "dashboard", "workspace"] as const).map((variant) => (
                <div
                  key={variant}
                  className="aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 shadow-[0_2px_12px_rgba(12,18,24,0.05)]"
                >
                  <DesignSystemMiniScreen palette={miniPalette} variant={variant} />
                </div>
              ))
            )}
          </div>

          {/* 4. Editorial Overview Prose */}
          <p className="max-w-3xl text-[14.5px] leading-[1.75] text-foreground/85">
            {asset.parsed.overview || asset.description}
          </p>

          {/* 5. Grouped Color Swatches (Refero 6-column Editorial Grid) */}
          {(
            [
              { title: "Brand", items: brandSwatches },
              { title: "Accent", items: accentSwatches },
              { title: "Neutral", items: neutralSwatches },
            ] as const
          ).map((group) =>
            group.items.length > 0 ? (
              <section key={group.title} className="space-y-4">
                <h2 className="text-[18px] font-semibold tracking-[-0.3px] text-foreground">
                  {group.title}
                </h2>
                <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
                  {group.items.map((sw) => (
                    <button
                      key={sw.key}
                      type="button"
                      onClick={() => copyValue(`sw-${sw.key}`, sw.value)}
                      className="group text-left"
                    >
                      <div
                        className="relative mb-2.5 h-[78px] w-full rounded-[14px] border border-black/8 transition-transform duration-150 group-hover:-translate-y-0.5 dark:border-white/10"
                        style={{ background: sw.value }}
                      >
                        {copiedKey === `sw-${sw.key}` ? (
                          <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white">
                            已复制
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate text-[13px] font-semibold text-foreground">
                        {prettyTokenLabel(sw.key)}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground">
                        {sw.value.length > 20 ? "gradient" : sw.value}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-muted-foreground/85">
                        {TOKEN_PURPOSE_MAP[sw.key] ||
                          (sw.value.includes("gradient")
                            ? "Signature surface sheen or atmospheric light gradient."
                            : "Curated brand accent token.")}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            ) : null,
          )}

          {/* 6. Materials & Surface Craft */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-[18px] font-semibold tracking-[-0.3px] text-foreground">
                <Layers className="size-4.5 opacity-75" />
                <span>Materials & Surface Craft</span>
              </h2>
              <span className="rounded-full bg-muted px-3 py-1 font-mono text-[11.5px] text-muted-foreground">
                {archetype}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {materialRows.slice(0, 8).map((row) => (
                <div
                  key={row.key}
                  className="rounded-[18px] border border-border/70 bg-card p-4 shadow-[0_2px_8px_rgba(12,18,24,0.03)]"
                >
                  <div className="font-mono text-[11px] font-semibold text-muted-foreground">
                    {row.key}
                  </div>
                  <div className="mt-1.5 text-[12.5px] leading-relaxed text-foreground">
                    {row.value}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 7. Typography Specimen */}
          <section className="space-y-4">
            <h2 className="text-[18px] font-semibold tracking-[-0.3px] text-foreground">
              Typography
            </h2>
            <div className="divide-y divide-border/70 overflow-hidden rounded-[20px] border border-border/70 bg-card">
              {Object.entries(asset.parsed.typography).map(([tier, t]) => (
                <div
                  key={tier}
                  className="flex flex-wrap items-baseline justify-between gap-4 px-6 py-4"
                >
                  <div className="min-w-[200px]">
                    <div className="font-mono text-[12px] font-semibold text-foreground">{tier}</div>
                    <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {t.fontFamily} · w{t.fontWeight} · {t.fontSize} / {t.lineHeight}
                    </div>
                  </div>
                  <div
                    className="truncate text-foreground"
                    style={{
                      fontFamily: `"${t.fontFamily}", "${t.substitute}", ${t.fallback}`,
                      fontSize: t.fontSize,
                      fontWeight: t.fontWeight,
                      lineHeight: t.lineHeight,
                      letterSpacing: t.letterSpacing,
                    }}
                  >
                    Ethereal Studio · 设计师级视觉规范 2026
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 8. Components Showcase (Refero 3-Card Live Interactive Specimens) */}
          <section className="space-y-4">
            <h2 className="text-[18px] font-semibold tracking-[-0.3px] text-foreground">
              Components
            </h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Buttons & Badges */}
              <div
                className="flex min-h-[190px] flex-col justify-between rounded-[22px] p-5"
                style={{
                  backgroundColor: miniPalette.background,
                  color: miniPalette.ink,
                  border: `1px solid ${miniPalette.border}`,
                }}
              >
                <div className="text-[12px] font-semibold opacity-75">Buttons & Actions</div>
                <div className="flex flex-wrap items-center gap-2.5 py-4">
                  <button
                    type="button"
                    className="whitespace-nowrap px-4 py-2 text-[12.5px] font-medium"
                    style={{
                      background: primaryFill,
                      color: miniPalette.onPrimary,
                      borderRadius: buttonRadius,
                      boxShadow: asset.parsed.elevation["obsidian-lacquer"] || undefined,
                    }}
                  >
                    Create new
                  </button>
                  <button
                    type="button"
                    className="whitespace-nowrap px-4 py-2 text-[12.5px] font-medium"
                    style={{
                      backgroundColor: miniPalette.surface,
                      color: miniPalette.ink,
                      borderRadius: buttonRadius,
                      border: `1px solid ${miniPalette.border}`,
                    }}
                  >
                    Options
                  </button>
                  <span
                    className="rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: activeTheme["success-container"] || "#DCFCE7",
                      color: activeTheme["on-success-container"] || "#14532D",
                    }}
                  >
                    Active
                  </span>
                </div>
                <div className="font-mono text-[11px] opacity-60">
                  radius: {buttonRadius} · {asset.parsed.motion["state-change"]?.duration || "140ms"}
                </div>
              </div>

              {/* Cards & Surfaces */}
              <div
                className="flex min-h-[190px] flex-col justify-between rounded-[22px] p-5"
                style={{
                  backgroundColor: miniPalette.background,
                  color: miniPalette.ink,
                  border: `1px solid ${miniPalette.border}`,
                }}
              >
                <div className="text-[12px] font-semibold opacity-75">Surface & Elevation</div>
                <div
                  className="my-2 rounded-2xl p-4"
                  style={{
                    backgroundColor: miniPalette.surface,
                    border: `1px solid ${miniPalette.border}`,
                    boxShadow: asset.parsed.elevation.raised || undefined,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold">Studio Card</span>
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: miniPalette.accent2 }}
                    />
                  </div>
                  <p className="mt-1 text-[11.5px]" style={{ color: miniPalette.mutedInk }}>
                    Floating tactile surface with calibrated rim contrast.
                  </p>
                </div>
                <div className="font-mono text-[11px] opacity-60">
                  surface: {miniPalette.surface}
                </div>
              </div>

              {/* Search & Tonal Well */}
              <div
                className="flex min-h-[190px] flex-col justify-between rounded-[22px] p-5"
                style={{
                  backgroundColor: miniPalette.background,
                  color: miniPalette.ink,
                  border: `1px solid ${miniPalette.border}`,
                }}
              >
                <div className="text-[12px] font-semibold opacity-75">Search & Tonal Well</div>
                <div
                  className="my-2 rounded-2xl p-3"
                  style={{
                    backgroundColor: miniPalette.subtleSurface,
                    border: `1px solid ${miniPalette.border}`,
                  }}
                >
                  <div className="mb-2.5 flex items-center gap-2 text-[11.5px]" style={{ color: miniPalette.mutedInk }}>
                    <Search className="size-3.5" />
                    <span>Ask or search tokens…</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1.5">
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[10.5px] font-medium"
                        style={{ backgroundColor: miniPalette.surface, color: miniPalette.ink }}
                      >
                        Attach
                      </span>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[10.5px] font-medium"
                        style={{ backgroundColor: miniPalette.surface, color: miniPalette.ink }}
                      >
                        Filter
                      </span>
                    </div>
                    <span
                      className="flex size-6 items-center justify-center rounded-full"
                      style={{ background: primaryFill, color: miniPalette.onPrimary }}
                    >
                      <Sparkles className="size-3" />
                    </span>
                  </div>
                </div>
                <div className="font-mono text-[11px] opacity-60">
                  well: {miniPalette.subtleSurface}
                </div>
              </div>
            </div>
          </section>

          {/* 8.5 Layout & Composition Wireframe */}
          {(() => {
            const comp = asset.parsed.composition ?? {
              gridSystem: asset.density === "compact" ? "sidebar-workbench" : "bento-modular",
              heroArchetype: themeMode === "dark" ? "workbench-preview" : "editorial-left",
              heroAlignment: "left" as const,
              heroRestraint: themeMode === "dark" ? "minimal-quiet" : "balanced",
              whitespaceRatio:
                asset.density === "airy"
                  ? "generous-gallery"
                  : asset.density === "compact"
                    ? "compact-dense"
                    : "balanced-editorial",
              sectionRhythm: "大区块间距为卡片内边距 3~4 倍，交替使用主视觉与非对称栅格",
              maxContentWidth: "1200px",
              navPattern: "minimal-pill-cta" as const,
            };
            return (
              <section className="rounded-[20px] border border-border/70 bg-card p-5">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[14px] font-semibold text-foreground">
                    版式与构图骨架（Layout & Composition）
                  </h3>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    max-width: {comp.maxContentWidth}
                  </span>
                </div>
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                  <CompositionWireframePreview composition={comp} palette={miniPalette} />
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-[10.5px] text-muted-foreground">栅格骨架</div>
                      <div className="mt-0.5 text-[12.5px] font-medium text-foreground">
                        {GRID_SYSTEM_LABELS[comp.gridSystem] || comp.gridSystem}
                      </div>
                    </div>
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-[10.5px] text-muted-foreground">首屏构图</div>
                      <div className="mt-0.5 text-[12.5px] font-medium text-foreground">
                        {HERO_ARCHETYPE_LABELS[comp.heroArchetype] || comp.heroArchetype}
                      </div>
                    </div>
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-[10.5px] text-muted-foreground">元素克制度</div>
                      <div className="mt-0.5 text-[12.5px] font-medium text-foreground">
                        {RESTRAINT_LABELS[comp.heroRestraint] || comp.heroRestraint}
                      </div>
                    </div>
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-[10.5px] text-muted-foreground">留白密度</div>
                      <div className="mt-0.5 text-[12.5px] font-medium text-foreground">
                        {WHITESPACE_LABELS[comp.whitespaceRatio] || comp.whitespaceRatio}
                      </div>
                    </div>
                    <div className="col-span-2 rounded-xl bg-muted/30 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                      <span className="font-medium text-foreground">区块节奏：</span>
                      {comp.sectionRhythm}
                    </div>
                  </div>
                </div>
              </section>
            );
          })()}

          {/* 9. Craft Rules & Version History */}
          {craftRows.length > 0 || (asset.versions.length > 1 && onRollbackVersion) ? (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {craftRows.length > 0 ? (
                <div className="rounded-[20px] border border-border/70 bg-card p-5">
                  <h3 className="mb-3 text-[14px] font-semibold text-foreground">
                    设计师考究度纪律（Craft Rules）
                  </h3>
                  <div className="space-y-2">
                    {craftRows.slice(0, 6).map((row) => (
                      <div key={row.key} className="text-[12px]">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {row.key}:{" "}
                        </span>
                        <span className="text-foreground">{row.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {asset.versions.length > 1 && onRollbackVersion ? (
                <div className="rounded-[20px] border border-border/70 bg-card p-5">
                  <h3 className="mb-3 text-[14px] font-semibold text-foreground">
                    版本历史（共 {asset.versions.length} 版）
                  </h3>
                  <div className="space-y-2">
                    {[...asset.versions].reverse().map((ver) => (
                      <div
                        key={ver.versionId}
                        className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-[12px]"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-semibold">
                            {ver.versionId}
                          </span>
                          <span className="ms-2 text-muted-foreground">{ver.note}</span>
                        </div>
                        {ver.versionId === asset.currentVersionId ? (
                          <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
                            当前
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onRollbackVersion(ver.versionId)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-card px-2.5 py-1 text-[11px] font-medium text-foreground shadow-xs hover:opacity-80"
                          >
                            <RotateCcw className="size-3" />
                            <span>回退</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
