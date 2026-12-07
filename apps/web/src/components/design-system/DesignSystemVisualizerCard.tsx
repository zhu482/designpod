import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { DesignSystemAsset } from "@loom/contracts/design-system";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Moon,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { MediaLightbox } from "../MediaLightbox";

export interface DesignSystemVisualizerCardProps {
  readonly asset: DesignSystemAsset;
  readonly compact?: boolean;
  readonly allowDeletePreset?: boolean;
  readonly onSelectTag?: (tag: string) => void;
  readonly onUseInChat?: () => void;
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

function isFullPageFrame(frame: { readonly url: string; readonly label: string }): boolean {
  return /fullpage|full-page/i.test(frame.url) || /全站长图|全站完整/.test(frame.label);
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
              className="text-caption font-semibold tracking-tight"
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
                  className="mt-1 text-body-sm font-semibold tabular-nums"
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
              <span className="size-3 rounded-md" style={{ backgroundColor: palette.primary }} />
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
          className="text-body leading-tight font-semibold tracking-tight"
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

const HERO_ARCHETYPE_LABELS: Record<string, MessageDescriptor> = {
  "editorial-left": msg`Left-aligned editorial hero`,
  "centered-focus": msg`Centered focus hero`,
  "split-media": msg`Split media columns`,
  "full-bleed-immersive": msg`Full-bleed immersive hero`,
  "workbench-preview": msg`Hero into product workbench`,
};

const GRID_SYSTEM_LABELS: Record<string, MessageDescriptor> = {
  "12-column": msg`12-column standard grid`,
  "asymmetric-split": msg`Asymmetric 2:1 grid`,
  "bento-modular": msg`Modular bento grid`,
  "sidebar-workbench": msg`Left-sidebar workbench`,
  "editorial-column": msg`Single editorial column`,
};

const RESTRAINT_LABELS: Record<string, MessageDescriptor> = {
  "minimal-quiet": msg`Minimal & restrained (no extra badges)`,
  balanced: msg`Balanced`,
  "rich-showcase": msg`Rich showcase (multi-entry / metrics)`,
};

const WHITESPACE_LABELS: Record<string, MessageDescriptor> = {
  "compact-dense": msg`Compact utility density`,
  "balanced-editorial": msg`Balanced editorial whitespace`,
  "generous-gallery": msg`Generous gallery breathing room`,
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
  const { t } = useLingui();
  const isSidebar =
    composition.gridSystem === "sidebar-workbench" || composition.navPattern === "sidebar-rail";
  const isCentered =
    composition.heroAlignment === "center" || composition.heroArchetype === "centered-focus";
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
      aria-label={t`Layout composition wireframe`}
    >
      {/* Navigation Chrome */}
      {isSidebar ? (
        <g>
          <rect x="0" y="0" width="44" height="154" fill={palette.surface} />
          <line x1="44" y1="0" x2="44" y2="154" stroke={palette.border} strokeWidth="1" />
          <circle cx="14" cy="14" r="4" fill={palette.primary} />
          <rect x="10" y="28" width="24" height="4" rx="2" fill={palette.ink} opacity="0.55" />
          <rect
            x="10"
            y="38"
            width="20"
            height="3.5"
            rx="1.75"
            fill={palette.mutedInk}
            opacity="0.35"
          />
          <rect
            x="10"
            y="47"
            width="22"
            height="3.5"
            rx="1.75"
            fill={palette.mutedInk}
            opacity="0.35"
          />
          <rect
            x="10"
            y="56"
            width="18"
            height="3.5"
            rx="1.75"
            fill={palette.mutedInk}
            opacity="0.28"
          />
        </g>
      ) : (
        <g>
          <rect x="0" y="0" width="260" height="22" fill={palette.surface} opacity="0.88" />
          <line x1="0" y1="22" x2="260" y2="22" stroke={palette.border} strokeWidth="1" />
          <circle cx="18" cy="11" r="3.5" fill={palette.ink} opacity="0.8" />
          <rect x="26" y="9" width="22" height="4" rx="2" fill={palette.ink} opacity="0.6" />
          <rect
            x="104"
            y="9.5"
            width="14"
            height="3"
            rx="1.5"
            fill={palette.mutedInk}
            opacity="0.4"
          />
          <rect
            x="124"
            y="9.5"
            width="14"
            height="3"
            rx="1.5"
            fill={palette.mutedInk}
            opacity="0.4"
          />
          <rect
            x="144"
            y="9.5"
            width="14"
            height="3"
            rx="1.5"
            fill={palette.mutedInk}
            opacity="0.4"
          />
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
          {!isQuiet && (
            <rect
              x={contentX}
              y="34"
              width="38"
              height="6"
              rx="3"
              fill={palette.subtleSurface}
              stroke={palette.border}
              strokeWidth="0.8"
            />
          )}
          <rect
            x={contentX}
            y={isQuiet ? 38 : 45}
            width={contentW * 0.44}
            height="8"
            rx="3"
            fill={palette.ink}
            opacity="0.88"
          />
          <rect
            x={contentX}
            y={isQuiet ? 50 : 57}
            width={contentW * 0.36}
            height="6"
            rx="2.5"
            fill={palette.ink}
            opacity="0.72"
          />
          <rect
            x={contentX}
            y={isQuiet ? 62 : 68}
            width={contentW * 0.42}
            height="3.5"
            rx="1.75"
            fill={palette.mutedInk}
            opacity="0.45"
          />
          <rect x={contentX} y="78" width="36" height="11" rx="4" fill={palette.primary} />
          {!isQuiet && (
            <rect
              x={contentX + 42}
              y="78"
              width="32"
              height="11"
              rx="4"
              fill={palette.surface}
              stroke={palette.border}
              strokeWidth="0.9"
            />
          )}
          <rect
            x={contentX + contentW * 0.52}
            y="34"
            width={contentW * 0.48}
            height="58"
            rx="8"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
          <rect
            x={contentX + contentW * 0.56}
            y="42"
            width={contentW * 0.24}
            height="5"
            rx="2"
            fill={palette.primary}
            opacity="0.35"
          />
          <rect
            x={contentX + contentW * 0.56}
            y="52"
            width={contentW * 0.4}
            height="32"
            rx="5"
            fill={palette.subtleSurface}
          />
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
          <rect
            x={contentX + contentW / 2 - 58}
            y={isQuiet ? 36 : 43}
            width="116"
            height="8"
            rx="3"
            fill={palette.ink}
            opacity="0.88"
          />
          <rect
            x={contentX + contentW / 2 - 42}
            y={isQuiet ? 49 : 55}
            width="84"
            height="4"
            rx="2"
            fill={palette.mutedInk}
            opacity="0.45"
          />
          <rect
            x={contentX + contentW / 2 - (isQuiet ? 20 : 38)}
            y="65"
            width="38"
            height="11"
            rx="4"
            fill={palette.primary}
          />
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
          {!isQuiet && (
            <rect
              x={contentX}
              y="32"
              width="42"
              height="6"
              rx="3"
              fill={palette.subtleSurface}
              stroke={palette.border}
              strokeWidth="0.8"
            />
          )}
          <rect
            x={contentX}
            y={isQuiet ? 34 : 42}
            width={contentW * 0.62}
            height="8"
            rx="3"
            fill={palette.ink}
            opacity="0.88"
          />
          <rect
            x={contentX}
            y={isQuiet ? 46 : 54}
            width={contentW * 0.44}
            height="7"
            rx="3"
            fill={palette.ink}
            opacity="0.72"
          />
          <rect
            x={contentX}
            y={isQuiet ? 58 : 65}
            width={contentW * 0.56}
            height="3.5"
            rx="1.75"
            fill={palette.mutedInk}
            opacity="0.45"
          />
          {!isQuiet && (
            <rect x={contentX} y="73" width="36" height="10" rx="4" fill={palette.primary} />
          )}
        </g>
      )}

      {/* Lower Band: Grid / Workbench Showcase */}
      {isWorkbench ? (
        <g>
          <rect
            x={contentX}
            y="88"
            width={contentW}
            height="54"
            rx="8"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
          <rect
            x={contentX + 6}
            y="95"
            width={contentW * 0.22}
            height="40"
            rx="4"
            fill={palette.subtleSurface}
          />
          <rect
            x={contentX + contentW * 0.26}
            y="95"
            width={contentW * 0.44}
            height="40"
            rx="4"
            fill={palette.background}
            stroke={palette.border}
            strokeWidth="0.7"
          />
          <rect
            x={contentX + contentW * 0.73}
            y="95"
            width={contentW * 0.23}
            height="40"
            rx="4"
            fill={palette.subtleSurface}
          />
        </g>
      ) : isBento ? (
        <g>
          <rect
            x={contentX}
            y="98"
            width={contentW * 0.58}
            height="44"
            rx="7"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
          <rect
            x={contentX + contentW * 0.62}
            y="98"
            width={contentW * 0.38}
            height="20"
            rx="6"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
          <rect
            x={contentX + contentW * 0.62}
            y="122"
            width={contentW * 0.38}
            height="20"
            rx="6"
            fill={palette.subtleSurface}
            stroke={palette.border}
            strokeWidth="1"
          />
        </g>
      ) : (
        <g>
          <rect
            x={contentX}
            y="98"
            width={(contentW - 12) / 3}
            height="44"
            rx="7"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
          <rect
            x={contentX + (contentW - 12) / 3 + 6}
            y="98"
            width={(contentW - 12) / 3}
            height="44"
            rx="7"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
          <rect
            x={contentX + ((contentW - 12) / 3 + 6) * 2}
            y="98"
            width={(contentW - 12) / 3}
            height="44"
            rx="7"
            fill={palette.surface}
            stroke={palette.border}
            strokeWidth="1"
          />
        </g>
      )}
    </svg>
  );
}

export function DesignSystemVisualizerCard({
  asset,
  compact = false,
  allowDeletePreset = false,
  onSelectTag,
  onUseInChat,
  onRollbackVersion,
  onExport,
  onDelete,
}: DesignSystemVisualizerCardProps) {
  const { t, i18n } = useLingui();
  const [view, setView] = useState<"preview" | "markdown">("preview");
  const v3 = asset.parsed.v3;
  const isDarkDefault =
    v3?.polarity !== undefined
      ? v3.polarity === "dark"
      : /dark|beam/i.test(String(asset.parsed.materials.archetype || ""));
  const [themeMode, setThemeMode] = useState<"light" | "dark">(isDarkDefault ? "dark" : "light");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [zoomedFrame, setZoomedFrame] = useState<{ url: string; label: string } | null>(null);

  const resolvedLiveUrl = useMemo(() => {
    const raw = (asset.liveUrl || v3?.liveUrl || "").trim();
    return /^https?:\/\//i.test(raw) ? raw : undefined;
  }, [asset.liveUrl, v3?.liveUrl]);

  const displayTags = useMemo(() => {
    const facets = asset.facets || v3?.facets;
    const primary: string[] = [];
    const secondary: string[] = [];
    const ignore = new Set([
      "官方精选",
      "官方预置",
      "浅色风格",
      "暗黑风格",
      "来自灵感",
      "Official Pick",
      "Official Preset",
      "Light",
      "Dark",
      "From Inspiration",
    ]);
    if (facets) {
      for (const t of [...(facets.style ?? []), ...(facets.mood ?? [])]) {
        if (t && !ignore.has(t) && !primary.includes(t)) primary.push(t);
      }
      for (const t of [
        ...(facets.domain ?? []),
        ...(facets.layout ?? []),
        ...(facets.pageType ?? []),
      ]) {
        if (t && !ignore.has(t) && !primary.includes(t) && !secondary.includes(t))
          secondary.push(t);
      }
    }
    for (const t of [...(v3?.tags ?? []), ...asset.tags]) {
      if (t && !ignore.has(t) && !primary.includes(t) && !secondary.includes(t)) secondary.push(t);
    }
    return [
      ...primary.slice(0, 4).map((label) => ({ label, tier: "primary" as const })),
      ...secondary.slice(0, 5).map((label) => ({ label, tier: "secondary" as const })),
    ].slice(0, 8);
  }, [asset.facets, asset.tags, v3?.facets, v3?.tags]);

  const resolvedFrames = useMemo<Array<{ url: string; label: string }>>(() => {
    if (asset.previewFrames && asset.previewFrames.length > 0) {
      return asset.previewFrames.slice(0, 3).map((f, idx) => ({
        url: f.url,
        label:
          f.label ||
          (idx === 0 ? t`Hero fold` : idx === 1 ? t`Mid-page content` : t`Features & components`),
      }));
    }
    if (asset.previewImages && asset.previewImages.length > 0) {
      return asset.previewImages.slice(0, 3).map((url, idx) => ({
        url,
        label:
          idx === 0 ? t`Hero fold` : idx === 1 ? t`Mid-page content` : t`Features & components`,
      }));
    }
    return [];
  }, [asset.previewFrames, asset.previewImages, t]);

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

  const displayTypo =
    asset.parsed.typography["display-xl"] ||
    asset.parsed.typography["display-md"] ||
    asset.parsed.typography["headline-lg"] ||
    Object.values(asset.parsed.typography)[0];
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
    asset.parsed.rounded.button ||
    asset.parsed.rounded.md ||
    asset.parsed.rounded.full ||
    "9999px";

  return (
    <div
      className={compact ? "space-y-4 text-xs" : "mx-auto w-full max-w-[1160px] space-y-6 pb-10"}
    >
      {/* 1. Refero-Style Hero Banner */}
      <section className="flex flex-wrap items-center justify-between gap-5 rounded-[24px] border border-border/60 bg-muted/45 px-7 py-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.5px] text-foreground">
              {asset.name}
            </h1>
            {v3 ? (
              <span className="rounded-full border border-border/80 bg-card px-2.5 py-0.5 font-mono text-caption font-medium text-muted-foreground">
                {v3.schema === "loom.design-system/v4" ? "v4.0" : "v3.0"}
              </span>
            ) : null}
          </div>
          <p className="mt-2 max-w-2xl text-body leading-relaxed text-muted-foreground">
            {v3?.tagline || asset.description}
          </p>
          {displayTags.length > 0 ? (
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5" aria-label={t`Design system tags`}>
              {displayTags.map((tag) => (
                <button
                  key={tag.label}
                  type="button"
                  onClick={() => onSelectTag?.(tag.label)}
                  title={onSelectTag ? t`Filter gallery by "${tag.label}"` : tag.label}
                  className={`inline-flex h-6 items-center rounded-full px-2.5 text-label font-medium transition-colors ${
                    tag.tier === "primary"
                      ? "border border-foreground/15 bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.13]"
                      : "border border-border/75 bg-card/85 text-muted-foreground hover:border-foreground/20 hover:text-foreground"
                  } ${onSelectTag ? "cursor-pointer" : "cursor-default"}`}
                >
                  {tag.label}
                </button>
              ))}
            </div>
          ) : null}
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
          aria-label={t`Design system view switcher`}
          className="inline-flex items-center rounded-full bg-muted p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={view === "preview"}
            onClick={() => setView("preview")}
            className={`rounded-full px-4 py-1.5 text-body-sm font-medium transition-all ${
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
            className={`rounded-full px-4 py-1.5 text-body-sm font-medium transition-all ${
              view === "markdown"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            DESIGN.md
          </button>
        </div>

        <div className="flex items-center gap-2">
          {onUseInChat ? (
            <button
              type="button"
              onClick={onUseInChat}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-body-sm font-medium text-primary-foreground shadow-[0_4px_14px_rgba(20,21,24,0.14)] transition-colors hover:bg-primary/90"
            >
              <Sparkles className="size-3.5" />
              <span>{t`Use in chat`}</span>
            </button>
          ) : null}

          {resolvedLiveUrl ? (
            <a
              href={resolvedLiveUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={t`Visit live site: ${resolvedLiveUrl}`}
              aria-label={t`Visit site`}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-3.5 text-body-sm font-medium text-foreground shadow-2xs transition-colors hover:bg-muted/70"
            >
              <ExternalLink className="size-3.5 text-muted-foreground" />
              <span>{t`Visit site`}</span>
            </a>
          ) : null}

          <button
            type="button"
            title={themeMode === "light" ? t`Switch to dark preview` : t`Switch to light preview`}
            aria-label={
              themeMode === "light" ? t`Switch to dark preview` : t`Switch to light preview`
            }
            onClick={() => setThemeMode((m) => (m === "light" ? "dark" : "light"))}
            className="flex size-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            {themeMode === "light" ? <Moon className="size-4" /> : <Sun className="size-4" />}
          </button>

          <button
            type="button"
            title={copiedKey === "top-md" ? t`Copied DESIGN.md` : t`Copy DESIGN.md`}
            aria-label={t`Copy DESIGN.md`}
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
              title={t`Download DESIGN.md`}
              aria-label={t`Download DESIGN.md`}
              onClick={() => void onExport()}
              className="flex size-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <Download className="size-4" />
            </button>
          ) : null}

          {onDelete ? (
            <button
              type="button"
              disabled={asset.isPreset && !allowDeletePreset}
              title={
                asset.isPreset && !allowDeletePreset
                  ? t`Official presets are protected and cannot be deleted`
                  : asset.isPreset
                    ? t`Remove from market (added to server sync deletion list)`
                    : t`Delete design system`
              }
              aria-label={t`Delete design system`}
              onClick={() => void onDelete()}
              className={`flex size-9 items-center justify-center rounded-full border border-border bg-card transition-colors ${
                asset.isPreset && !allowDeletePreset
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
            <span className="font-mono text-label text-muted-foreground">
              DESIGN.md · {asset.currentVersionId} ·{" "}
              {v3
                ? v3.schema === "loom.design-system/v4"
                  ? "ODB v4.0 Standard"
                  : "ODB v3.0 Standard"
                : "100% Flat-Core Visualizer Standard"}
            </span>
            <button
              type="button"
              onClick={() => copyValue("raw-md", asset.markdown)}
              className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-label font-medium text-foreground"
            >
              {copiedKey === "raw-md" ? (
                <Check className="size-3.5" />
              ) : (
                <Copy className="size-3.5" />
              )}
              <span>{copiedKey === "raw-md" ? t`Copied` : t`Copy full DESIGN.md`}</span>
            </button>
          </div>
          <pre className="overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl bg-muted/60 p-5 font-mono text-label leading-relaxed text-foreground">
            {asset.markdown}
          </pre>
        </div>
      ) : (
        <div className="space-y-10">
          {/* 3. Multi-Fold Real Screenshot Showcase Strip (2-3 WebP folds with click-to-zoom) */}
          <div
            className={`grid grid-cols-1 gap-4 ${
              resolvedFrames.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"
            }`}
          >
            {resolvedFrames.length >= 2 ? (
              resolvedFrames.map((frame, idx) =>
                isFullPageFrame(frame) ? (
                  <div
                    key={`${asset.id}-frame-${idx}`}
                    className="group relative aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 bg-muted/40 text-left shadow-[0_2px_12px_rgba(12,18,24,0.05)]"
                  >
                    <div
                      title={t`Scroll vertically to browse full-page screenshot`}
                      className="h-full w-full overflow-y-auto overscroll-contain"
                    >
                      <img
                        src={frame.url}
                        alt={`${asset.name} ${frame.label}`}
                        className="block h-auto w-full"
                      />
                    </div>
                    <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full bg-black/65 px-2.5 py-0.5 text-caption font-medium text-white backdrop-blur-xs">
                      {frame.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoomedFrame(frame)}
                      title={t`Zoom in: ${frame.label}`}
                      className="absolute top-2.5 right-2.5 rounded-full border border-white/15 bg-black/65 px-2.5 py-1 text-caption font-medium text-white backdrop-blur-xs transition-colors hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t`Expand full page`}
                    </button>
                  </div>
                ) : (
                  <button
                    key={`${asset.id}-frame-${idx}`}
                    type="button"
                    onClick={() => setZoomedFrame(frame)}
                    title={t`Click to zoom: ${frame.label}`}
                    className="group relative aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 bg-muted/40 text-left shadow-[0_2px_12px_rgba(12,18,24,0.05)] transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <img
                      src={frame.url}
                      alt={`${asset.name} ${frame.label}`}
                      className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                    <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full bg-black/60 px-2.5 py-0.5 text-caption font-medium text-white backdrop-blur-xs">
                      {frame.label}
                    </span>
                  </button>
                ),
              )
            ) : asset.coverImageUrl ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setZoomedFrame({ url: asset.coverImageUrl!, label: t`Hero fold` })
                  }
                  className="group relative aspect-[16/10] overflow-hidden rounded-[18px] border border-border/80 bg-muted/40 text-left shadow-[0_2px_12px_rgba(12,18,24,0.05)]"
                >
                  <img
                    src={asset.coverImageUrl}
                    alt={`${asset.name} cover`}
                    className="h-full w-full object-cover object-top"
                  />
                </button>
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

          {/* 4. v3.0 First Impression, Imagery Direction & Motion Blueprint (or legacy overview) */}
          {v3 ? (
            <div className="space-y-6">
              {/* First Impression & 6-Dim Aesthetic DNA */}
              <section className="rounded-[20px] border border-border/75 bg-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[16px] font-semibold tracking-[-0.25px] text-foreground">
                    {t`First impression & visual soul`}
                  </h2>
                  {v3.colorRatio ? (
                    <span className="rounded-full bg-muted px-3 py-0.5 font-mono text-caption text-muted-foreground">
                      {v3.colorRatio}
                    </span>
                  ) : null}
                </div>
                {v3.firstImpression ? (
                  <p className="mt-2.5 text-body leading-relaxed text-foreground/90">
                    {v3.firstImpression}
                  </p>
                ) : null}
                {Object.keys(v3.aestheticDna).length > 0 ? (
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(v3.aestheticDna).map(([k, val]) => (
                      <div
                        key={k}
                        className="rounded-2xl border border-border/60 bg-muted/35 px-4 py-3"
                      >
                        <div className="text-label font-semibold text-muted-foreground">{k}</div>
                        <div className="mt-1 text-body-sm leading-relaxed text-foreground">
                          {val}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
                {v3.visualSignatures.length > 0 ? (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-border/50 pt-4">
                    {v3.visualSignatures.map((sig, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 rounded-xl bg-muted/45 px-3 py-2 text-body-sm leading-snug text-foreground/90"
                      >
                        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-foreground/10 font-mono text-caption font-semibold text-foreground">
                          {i + 1}
                        </span>
                        <span>{sig}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>

              {/* Imagery Direction & Media Placement + AI Prompt DNA */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <section className="flex flex-col justify-between rounded-[20px] border border-border/75 bg-card p-6">
                  <div>
                    <div className="flex items-center gap-2">
                      <ImageIcon className="size-4 text-muted-foreground" />
                      <h2 className="text-[15.5px] font-semibold tracking-[-0.2px] text-foreground">
                        {t`Imagery style & placement rules`}
                      </h2>
                    </div>
                    <div className="mt-3.5 space-y-2.5 text-body-sm leading-relaxed">
                      {v3.imageryMedium ? (
                        <div>
                          <span className="font-semibold text-foreground">{t`Visual medium:`} </span>
                          <span className="text-muted-foreground">{v3.imageryMedium}</span>
                        </div>
                      ) : null}
                      {v3.imageryStyle ? (
                        <div>
                          <span className="font-semibold text-foreground">{t`Aesthetic blend:`} </span>
                          <span className="text-muted-foreground">{v3.imageryStyle}</span>
                        </div>
                      ) : null}
                      {Object.entries(v3.mediaPlacement).map(([role, desc]) => (
                        <div key={role}>
                          <span className="font-semibold text-foreground">{role}: </span>
                          <span className="text-muted-foreground">{desc}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  {v3.imagePromptDna ? (
                    <div className="mt-4 rounded-2xl border border-border/70 bg-muted/50 p-3.5">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                          {t`AI image style anchor (de-branded Prompt DNA)`}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyValue("prompt-dna", v3.imagePromptDna!)}
                          className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-0.5 text-caption font-medium text-foreground shadow-2xs hover:bg-muted"
                        >
                          {copiedKey === "prompt-dna" ? (
                            <Check className="size-3 text-emerald-600" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                          <span>{copiedKey === "prompt-dna" ? t`Copied` : t`Copy`}</span>
                        </button>
                      </div>
                      <p className="font-mono text-label leading-relaxed text-foreground/85">
                        {v3.imagePromptDna}
                      </p>
                    </div>
                  ) : null}
                </section>

                {/* Hero Cadence & Motion Choreography */}
                <section className="space-y-4 rounded-[20px] border border-border/75 bg-card p-6">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[15.5px] font-semibold tracking-[-0.2px] text-foreground">
                        {t`Hero structure & section cadence`}
                      </h2>
                      <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-caption text-muted-foreground">
                        Motion Tier {v3.motionTier}
                      </span>
                    </div>
                    <div className="mt-3 space-y-2 text-body-sm leading-relaxed">
                      {v3.navPattern ? (
                        <div>
                          <span className="font-semibold text-foreground">{t`Navigation:`} </span>
                          <span className="text-muted-foreground">{v3.navPattern}</span>
                        </div>
                      ) : null}
                      {v3.heroArchetype ? (
                        <div>
                          <span className="font-semibold text-foreground">{t`Hero composition:`} </span>
                          <span className="text-muted-foreground">{v3.heroArchetype}</span>
                        </div>
                      ) : null}
                      {v3.sectionCadence.length > 0 ? (
                        <ul className="mt-1.5 space-y-1 pl-4 text-muted-foreground list-disc">
                          {v3.sectionCadence.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </div>

                  {Object.keys(v3.motionRules).length > 0 ? (
                    <div className="border-t border-border/60 pt-4">
                      <div className="mb-2 text-body-sm font-semibold text-foreground">
                        {t`Motion choreography`}
                        {v3.motionCharacter ? ` · ${v3.motionCharacter}` : ""}
                      </div>
                      <div className="space-y-1.5 text-body-sm leading-relaxed">
                        {Object.entries(v3.motionRules).map(([k, val]) => (
                          <div key={k}>
                            <span className="font-semibold text-foreground">{k}: </span>
                            <span className="text-muted-foreground">{val}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </section>
              </div>
            </div>
          ) : (
            <p className="max-w-3xl text-[14.5px] leading-[1.75] text-foreground/85">
              {asset.parsed.overview || asset.description}
            </p>
          )}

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
                          <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-0.5 text-caption font-medium text-white">
                            {t`Copied`}
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate text-body-sm font-semibold text-foreground">
                        {prettyTokenLabel(sw.key)}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-label text-muted-foreground">
                        {sw.value.length > 20 ? "gradient" : sw.value}
                      </div>
                      <p className="mt-1 line-clamp-2 text-label leading-snug text-muted-foreground/85">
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
              <span className="rounded-full bg-muted px-3 py-1 font-mono text-label text-muted-foreground">
                {archetype}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {materialRows.slice(0, 8).map((row) => (
                <div
                  key={row.key}
                  className="rounded-[18px] border border-border/70 bg-card p-4 shadow-[0_2px_8px_rgba(12,18,24,0.03)]"
                >
                  <div className="font-mono text-caption font-semibold text-muted-foreground">
                    {row.key}
                  </div>
                  <div className="mt-1.5 text-body-sm leading-relaxed text-foreground">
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
              {Object.entries(asset.parsed.typography).map(([tier, typo]) => (
                <div
                  key={tier}
                  className="flex flex-wrap items-baseline justify-between gap-4 px-6 py-4"
                >
                  <div className="min-w-[200px]">
                    <div className="font-mono text-label font-semibold text-foreground">{tier}</div>
                    <div className="mt-0.5 text-label text-muted-foreground">
                      {typo.fontFamily} · w{typo.fontWeight} · {typo.fontSize} / {typo.lineHeight}
                    </div>
                  </div>
                  <div
                    className="truncate text-foreground"
                    style={{
                      fontFamily: `"${typo.fontFamily}", "${typo.substitute}", ${typo.fallback}`,
                      fontSize: typo.fontSize,
                      fontWeight: typo.fontWeight,
                      lineHeight: typo.lineHeight,
                      letterSpacing: typo.letterSpacing,
                    }}
                  >
                    {t`Ethereal Studio · Designer Visual System 2026`}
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
                <div className="text-label font-semibold opacity-75">Buttons & Actions</div>
                <div className="flex flex-wrap items-center gap-2.5 py-4">
                  <button
                    type="button"
                    className="whitespace-nowrap px-4 py-2 text-body-sm font-medium"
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
                    className="whitespace-nowrap px-4 py-2 text-body-sm font-medium"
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
                    className="rounded-full px-3 py-1 text-caption font-medium"
                    style={{
                      backgroundColor: activeTheme["success-container"] || "#DCFCE7",
                      color: activeTheme["on-success-container"] || "#14532D",
                    }}
                  >
                    Active
                  </span>
                </div>
                <div className="font-mono text-caption opacity-60">
                  radius: {buttonRadius} ·{" "}
                  {asset.parsed.motion["state-change"]?.duration ||
                    asset.parsed.motion.micro?.duration ||
                    Object.values(asset.parsed.motion)[0]?.duration ||
                    "140ms"}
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
                <div className="text-label font-semibold opacity-75">Surface & Elevation</div>
                <div
                  className="my-2 rounded-2xl p-4"
                  style={{
                    backgroundColor: miniPalette.surface,
                    border: `1px solid ${miniPalette.border}`,
                    boxShadow: asset.parsed.elevation.raised || undefined,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-body-sm font-semibold">Studio Card</span>
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: miniPalette.accent2 }}
                    />
                  </div>
                  <p className="mt-1 text-label" style={{ color: miniPalette.mutedInk }}>
                    Floating tactile surface with calibrated rim contrast.
                  </p>
                </div>
                <div className="font-mono text-caption opacity-60">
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
                <div className="text-label font-semibold opacity-75">Search & Tonal Well</div>
                <div
                  className="my-2 rounded-2xl p-3"
                  style={{
                    backgroundColor: miniPalette.subtleSurface,
                    border: `1px solid ${miniPalette.border}`,
                  }}
                >
                  <div
                    className="mb-2.5 flex items-center gap-2 text-label"
                    style={{ color: miniPalette.mutedInk }}
                  >
                    <Search className="size-3.5" />
                    <span>Ask or search tokens…</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1.5">
                      <span
                        className="rounded-full px-2.5 py-0.5 text-caption font-medium"
                        style={{ backgroundColor: miniPalette.surface, color: miniPalette.ink }}
                      >
                        Attach
                      </span>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-caption font-medium"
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
                <div className="font-mono text-caption opacity-60">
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
              sectionRhythm: t`Section gaps are 3–4x card padding, alternating focal visuals and asymmetric grids`,
              maxContentWidth: "1200px",
              navPattern: "minimal-pill-cta" as const,
            };
            const gridLabel = GRID_SYSTEM_LABELS[comp.gridSystem];
            const heroLabel = HERO_ARCHETYPE_LABELS[comp.heroArchetype];
            const restraintLabel = RESTRAINT_LABELS[comp.heroRestraint];
            const whitespaceLabel = WHITESPACE_LABELS[comp.whitespaceRatio];
            return (
              <section className="rounded-[20px] border border-border/70 bg-card p-5">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-body font-semibold text-foreground">
                    {t`Layout & Composition`}
                  </h3>
                  <span className="font-mono text-caption text-muted-foreground">
                    max-width: {comp.maxContentWidth}
                  </span>
                </div>
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                  <CompositionWireframePreview composition={comp} palette={miniPalette} />
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-caption text-muted-foreground">{t`Grid structure`}</div>
                      <div className="mt-0.5 text-body-sm font-medium text-foreground">
                        {gridLabel ? i18n._(gridLabel) : comp.gridSystem}
                      </div>
                    </div>
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-caption text-muted-foreground">{t`Hero composition`}</div>
                      <div className="mt-0.5 text-body-sm font-medium text-foreground">
                        {heroLabel ? i18n._(heroLabel) : comp.heroArchetype}
                      </div>
                    </div>
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-caption text-muted-foreground">{t`Visual restraint`}</div>
                      <div className="mt-0.5 text-body-sm font-medium text-foreground">
                        {restraintLabel ? i18n._(restraintLabel) : comp.heroRestraint}
                      </div>
                    </div>
                    <div className="rounded-xl bg-muted/45 px-3 py-2">
                      <div className="text-caption text-muted-foreground">{t`Whitespace density`}</div>
                      <div className="mt-0.5 text-body-sm font-medium text-foreground">
                        {whitespaceLabel ? i18n._(whitespaceLabel) : comp.whitespaceRatio}
                      </div>
                    </div>
                    <div className="col-span-2 rounded-xl bg-muted/30 px-3 py-2 text-label leading-relaxed text-muted-foreground">
                      <span className="font-medium text-foreground">{t`Section cadence:`} </span>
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
                  <h3 className="mb-3 text-body font-semibold text-foreground">{t`Craft Rules`}</h3>
                  <div className="space-y-2">
                    {craftRows.slice(0, 6).map((row) => (
                      <div key={row.key} className="text-label">
                        <span className="font-mono text-caption text-muted-foreground">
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
                  <h3 className="mb-3 text-body font-semibold text-foreground">
                    {t`Version history (${asset.versions.length})`}
                  </h3>
                  <div className="space-y-2">
                    {[...asset.versions].reverse().map((ver) => (
                      <div
                        key={ver.versionId}
                        className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-label"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-caption font-semibold">
                            {ver.versionId}
                          </span>
                          <span className="ms-2 text-muted-foreground">{ver.note}</span>
                        </div>
                        {ver.versionId === asset.currentVersionId ? (
                          <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-caption text-emerald-700 dark:text-emerald-300">
                            {t`Current`}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onRollbackVersion(ver.versionId)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-card px-2.5 py-1 text-caption font-medium text-foreground shadow-xs hover:opacity-80"
                          >
                            <RotateCcw className="size-3" />
                            <span>{t`Rollback`}</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {v3 && (v3.dos.length > 0 || v3.donts.length > 0) ? (
            <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {v3.dos.length > 0 ? (
                <div className="rounded-[20px] border border-emerald-500/20 bg-emerald-500/[0.04] p-5">
                  <h3 className="text-body font-semibold text-foreground">{t`Do`}</h3>
                  <ul className="mt-2.5 space-y-1.5 pl-4 text-body-sm leading-relaxed text-foreground/85 list-disc">
                    {v3.dos.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {v3.donts.length > 0 ? (
                <div className="rounded-[20px] border border-rose-500/20 bg-rose-500/[0.04] p-5">
                  <h3 className="text-body font-semibold text-foreground">{t`Don't`}</h3>
                  <ul className="mt-2.5 space-y-1.5 pl-4 text-body-sm leading-relaxed text-foreground/85 list-disc">
                    {v3.donts.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}

      <MediaLightbox
        open={Boolean(zoomedFrame)}
        onClose={() => setZoomedFrame(null)}
        title={zoomedFrame ? `${asset.name} · ${zoomedFrame.label}` : asset.name}
        downloadHref={zoomedFrame?.url}
        downloadFilename={zoomedFrame ? `${asset.name}-${zoomedFrame.label}` : asset.name}
        closeLabel={t`Close image preview`}
      >
        {zoomedFrame ? (
          isFullPageFrame(zoomedFrame) ? (
            <div
              data-lightbox-keep=""
              className="h-full w-full overflow-y-auto overscroll-contain rounded-xl bg-black/40 shadow-2xl"
            >
              <img
                src={zoomedFrame.url}
                alt={`${asset.name} ${zoomedFrame.label}`}
                className="block h-auto w-full"
              />
            </div>
          ) : (
            <img
              src={zoomedFrame.url}
              alt={`${asset.name} ${zoomedFrame.label}`}
              data-lightbox-keep=""
              className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
            />
          )
        ) : null}
      </MediaLightbox>
    </div>
  );
}
