"use client";

import { dispatchLoomToast } from "@loom/contracts";
import type { DesignSystemAsset } from "@loom/contracts/design-system";
import { Button } from "@loom/components";
import {
  Copy,
  FileText,
  Moon,
  Palette,
  Sparkles,
  Sun,
} from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { BasicCanvasNodeData } from "./BasicCanvasNode";
import { CanvasSendToChatButton } from "./BasicCanvasNode";
import { CanvasCardMoreMenu } from "./CanvasCardMoreMenu";
import { CanvasOutputNode } from "./CanvasOutputNode";
import { excludedCanvasDownstreamKinds } from "./canvas-node-catalog";

export const DESIGN_SYSTEM_CARD_DEFAULT_WIDTH = 860;
export const DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT = 980;

export interface DesignSystemCardSnapshot {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly source?: string;
  readonly coverImageUrl?: string;
  readonly brandIconUrl?: string;
  readonly displayFont?: string;
  readonly bodyFont?: string;
  readonly auditScore?: number;
  readonly previewTheme?: {
    readonly isDark: boolean;
    readonly background: string;
    readonly surface: string;
    readonly ink: string;
    readonly mutedInk: string;
    readonly primary: string;
    readonly onPrimary: string;
    readonly border: string;
    readonly dots: readonly string[];
  };
}

type SectionKey = "overview" | "color" | "typography" | "layout" | "identity" | "markdown";

const SECTION_TABS: readonly { id: SectionKey; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "color", label: "Color" },
  { id: "typography", label: "Typography" },
  { id: "layout", label: "Layout" },
  { id: "identity", label: "Identity" },
  { id: "markdown", label: "DESIGN.md" },
];

function hexLum(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0.9;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

function readableOn(hex: string): string {
  return hexLum(hex) < 0.36 ? "#FFFFFF" : "#141518";
}

function prettyTokenLabel(key: string): string {
  return key
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function parsePx(raw: string | undefined, fallback = 12): number {
  if (!raw) return fallback;
  const m = /(\d+(?:\.\d+)?)/.exec(raw);
  return m ? Number.parseFloat(m[1]!) : fallback;
}

/** Lightweight formatted Markdown + YAML code block renderer for the bottom DESIGN.md viewer. */
export const DesignSystemCanvasNode = memo(function DesignSystemCanvasNode({
  data,
  selected,
}: {
  data: BasicCanvasNodeData;
  selected: boolean;
}) {
  const item = data.node;
  const snap = item.designSystemSnapshot;
  const assetId = item.designSystemId || snap?.id || "";

  const [asset, setAsset] = useState<DesignSystemAsset | null>(null);
  const [themeMode, setThemeMode] = useState<"light" | "dark">(
    snap?.previewTheme?.isDark ? "dark" : "light",
  );
  const [activeTab, setActiveTab] = useState<SectionKey>("overview");
  const [demoInput, setDemoInput] = useState("");
  const [demoBtnClicks, setDemoBtnClicks] = useState(0);

  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<SectionKey, HTMLElement | null>>({
    overview: null,
    color: null,
    typography: null,
    layout: null,
    identity: null,
    markdown: null,
  });

  const flashNotice = (msg: string) => {
    dispatchLoomToast({
      tone: /失败|错误/.test(msg) ? "error" : "success",
      message: msg,
    });
  };

  useEffect(() => {
    if (!assetId) return;
    let active = true;
    void fetch(`/api/loom/design-systems/${encodeURIComponent(assetId)}`, {
      credentials: "include",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { ok?: boolean; asset?: DesignSystemAsset } | null) => {
        if (!active || !payload?.ok || !payload.asset) return;
        setAsset(payload.asset);
        const arch = String(payload.asset.parsed.materials.archetype || "");
        const prefersDark =
          /dark|obsidian-beam|metal-beams/i.test(arch) ||
          /dark|暗黑/i.test(`${payload.asset.name} ${payload.asset.tags.join(" ")}`);
        setThemeMode(prefersDark ? "dark" : "light");
        if (payload.asset.markdown && payload.asset.markdown !== item.text) {
          data.onPatch(item.id, { text: payload.asset.markdown });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [assetId]);

  const model = useMemo(() => {
    const isDark = themeMode === "dark";
    const shellBg = isDark ? "#141519" : "#FFFFFF";
    const shellSubtle = isDark ? "#1C1E24" : "#F4F4F2";
    const shellCard = isDark ? "#181A20" : "#FFFFFF";
    const shellBorder = isDark ? "rgba(255,255,255,0.10)" : "rgba(18,22,28,0.09)";
    const shellInk = isDark ? "#F5F5F7" : "#141518";
    const shellMuted = isDark ? "#9CA2AF" : "#6B707B";

    if (asset) {
      const c = isDark ? asset.parsed.colors.dark : asset.parsed.colors.light;
      const top = asset.parsed.colors.topLevel;
      const topEntries = Object.entries(top).filter(([, v]) => /^#[0-9A-Fa-f]{6}$/.test(v));

      const primary = c.primary || (isDark ? "#F5F5F7" : "#141518");
      const onPrimary = c["on-primary"] || readableOn(primary);
      const secondary = c.secondary || (isDark ? "#8A94A6" : "#4A5A7A");
      const tertiary = topEntries[0]?.[1] || c["primary-container"] || (isDark ? "#C7BEDB" : "#9E4A16");
      const surface = c.surface || (isDark ? "#181A20" : "#FFFFFF");
      const background = c.background || (isDark ? "#101216" : "#F5F5F7");
      const outline = c.outline || (isDark ? "#525866" : "#8E929B");
      const outlineVariant = c["outline-variant"] || shellBorder;

      const allColorEntries: Array<{ key: string; label: string; hex: string }> = [];
      const seenKey = new Set<string>();
      const pushColor = (key: string, hex: string | undefined) => {
        if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex) || seenKey.has(key)) return;
        seenKey.add(key);
        allColorEntries.push({ key, label: prettyTokenLabel(key), hex: hex.toUpperCase() });
      };

      const preferredOrder = [
        "primary",
        "primary-container",
        "secondary",
        "secondary-container",
        "surface",
        "surface-container-low",
        "surface-container",
        "surface-container-high",
        "background",
        "on-surface",
        "on-surface-variant",
        "outline",
        "outline-variant",
        "error",
        "success",
        "warning",
      ];
      for (const k of preferredOrder) pushColor(k, c[k]);
      for (const [k, v] of Object.entries(c)) pushColor(k, v);
      for (const [k, v] of topEntries) pushColor(k, v);

      const typoTiers = Object.entries(asset.parsed.typography).map(([tierKey, t]) => ({
        key: tierKey,
        label: prettyTokenLabel(tierKey),
        fontFamily: t.fontFamily || "Inter",
        fontSize: t.fontSize || "14px",
        fontWeight: t.fontWeight || 400,
        lineHeight: t.lineHeight || "20px",
        letterSpacing: t.letterSpacing || "0px",
      }));

      const spacingEntries = Object.entries(asset.parsed.spacing).map(([k, v]) => ({
        key: k,
        value: v,
        px: parsePx(v, 12),
      }));

      const radiusEntries = Object.entries(asset.parsed.rounded).map(([k, v]) => ({
        key: k,
        value: v,
        px: v === "9999px" ? 9999 : parsePx(v, 12),
      }));

      const displayFont = asset.parsed.typography["display-md"]?.fontFamily || "Inter";
      const bodyFont = asset.parsed.typography["body-md"]?.fontFamily || "Inter";
      const monoFont = asset.parsed.typography["mono-sm"]?.fontFamily || "JetBrains Mono";
      const btnRadius = asset.parsed.rounded.full || asset.parsed.rounded.md || "9999px";
      const cardRadius = asset.parsed.rounded.lg || "16px";
      const inputRadius = asset.parsed.rounded.md || "10px";

      return {
        isDark,
        shellBg,
        shellSubtle,
        shellCard,
        shellBorder,
        shellInk,
        shellMuted,
        primary,
        onPrimary,
        secondary,
        tertiary,
        surface,
        background,
        outline,
        outlineVariant,
        allColorEntries,
        typoTiers,
        spacingEntries,
        radiusEntries,
        displayFont,
        bodyFont,
        monoFont,
        btnRadius,
        cardRadius,
        inputRadius,
        overview: asset.parsed.overview || asset.description,
        dos: (() => {
          const m = /###\s*Do\s*\n([\s\S]*?)(?:\n###|\n##|$)/i.exec(asset.markdown || "");
          if (!m) return [] as string[];
          return m[1]!
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => /^[-*]\s+/.test(line))
            .map((line) => line.replace(/^[-*]\s+/, "").replace(/\*\*/g, ""));
        })(),
        donts: [] as string[],
      };
    }

    const pt = snap?.previewTheme;
    const primary = pt?.primary || (isDark ? "#F5F5F7" : "#141518");
    const onPrimary = pt?.onPrimary || readableOn(primary);
    const secondary = pt?.dots[1] || (isDark ? "#8A94A6" : "#4A5A7A");
    const tertiary = pt?.dots[2] || "#9E4A16";
    const surface = pt?.surface || (isDark ? "#181A20" : "#FFFFFF");
    const background = pt?.background || (isDark ? "#101216" : "#F5F5F7");
    const displayFont = snap?.displayFont || "Inter";
    const bodyFont = snap?.bodyFont || "Inter";
    return {
      isDark,
      shellBg,
      shellSubtle,
      shellCard,
      shellBorder,
      shellInk,
      shellMuted,
      primary,
      onPrimary,
      secondary,
      tertiary,
      surface,
      background,
      outline: "#8E929B",
      outlineVariant: shellBorder,
      allColorEntries: [
        { key: "primary", label: "Primary", hex: primary },
        { key: "secondary", label: "Secondary", hex: secondary },
        { key: "accent", label: "Accent", hex: tertiary },
        { key: "surface", label: "Surface", hex: surface },
        { key: "background", label: "Background", hex: background },
      ],
      typoTiers: [
        { key: "display-md", label: "Display MD", fontFamily: displayFont, fontSize: "32px", fontWeight: 600, lineHeight: "38px", letterSpacing: "-0.6px" },
        { key: "body-md", label: "Body MD", fontFamily: bodyFont, fontSize: "14px", fontWeight: 400, lineHeight: "21px", letterSpacing: "0px" },
        { key: "mono-sm", label: "Mono SM", fontFamily: "JetBrains Mono", fontSize: "12px", fontWeight: 500, lineHeight: "18px", letterSpacing: "0px" },
      ],
      spacingEntries: [
        { key: "gutter-xs", value: "4px", px: 4 },
        { key: "gutter-sm", value: "8px", px: 8 },
        { key: "gutter-md", value: "12px", px: 12 },
        { key: "gutter-lg", value: "16px", px: 16 },
        { key: "page-margin", value: "24px", px: 24 },
        { key: "section", value: "32px", px: 32 },
      ],
      radiusEntries: [
        { key: "sm", value: "8px", px: 8 },
        { key: "md", value: "12px", px: 12 },
        { key: "lg", value: "16px", px: 16 },
        { key: "full", value: "9999px", px: 9999 },
      ],
      displayFont,
      bodyFont,
      monoFont: "JetBrains Mono",
      btnRadius: "9999px",
      cardRadius: "16px",
      inputRadius: "10px",
      overview: snap?.description || "正在加载完整设计规范…",
      dos: [],
      donts: [],
    };
  }, [asset, snap, themeMode]);

  const title = asset?.name || snap?.name || item.title || "设计规范";
  const description = asset?.description || snap?.description || "";
  const coverUrl = asset?.coverImageUrl || snap?.coverImageUrl || "";
  const markdown = asset?.markdown || item.text || "";

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // ignore
    }
    flashNotice(`已复制 ${label}`);
  };

  const jumpToSection = (key: SectionKey) => {
    setActiveTab(key);
    const target = sectionRefs.current[key];
    const container = scrollBodyRef.current;
    if (target && container) {
      const top = target.offsetTop - 16;
      container.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  };

  const handleBodyScroll = () => {
    const container = scrollBodyRef.current;
    if (!container) return;
    const scrollTop = container.scrollTop + 48;
    let current: SectionKey = "overview";
    for (const tab of SECTION_TABS) {
      const el = sectionRefs.current[tab.id];
      if (el && el.offsetTop <= scrollTop) {
        current = tab.id;
      }
    }
    setActiveTab(current);
  };

  return (
    <CanvasOutputNode
      className="basic-page-node basic-design-system-node"
      excludedNodeKinds={excludedCanvasDownstreamKinds("design-system")}
      selected={selected}
      title={`${title} — Design System`}
      titleRight={<span className="basic-output-meta-badge">DESIGN.md</span>}
      hideNodeActions
      icon={<Palette size={15} />}
      minWidth={560}
      minHeight={460}
      onRemove={() => data.onRemove(item.id)}
      onDuplicate={() => data.onDuplicate(item.id)}
      onResizeEnd={(width, height) => data.onPatch(item.id, { width, height })}
      sourceOrigin={{
        x: item.x,
        y: item.y,
        width: Math.max(item.width || 0, DESIGN_SYSTEM_CARD_DEFAULT_WIDTH),
        height: Math.max(item.height || 0, DESIGN_SYSTEM_CARD_DEFAULT_HEIGHT),
      }}
      onAddConnectedNode={(kind, origin) => data.onAddConnectedNode(item.id, kind, origin)}
    >
      {/* Clean Selected Floating Capsule Toolbar (NO "设为默认" button!) */}
      {selected ? (
        <div
          className="minimax-image-upload basic-output-edit basic-output-primary-actions nodrag nopan"
          role="group"
          aria-label="设计规范卡片操作"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip={themeMode === "dark" ? "切换浅色模式" : "切换暗黑模式"}
            aria-label="切换明暗预览"
            onClick={() => setThemeMode((m) => (m === "dark" ? "light" : "dark"))}
          >
            {themeMode === "dark" ? <Sun size={14} strokeWidth={1.85} /> : <Moon size={14} strokeWidth={1.85} />}
            <span>{themeMode === "dark" ? "浅色" : "暗黑"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="basic-output-open loom-tooltip"
            data-tooltip="跳到底部查看 DESIGN.md"
            aria-label="查看 DESIGN.md"
            onClick={() => jumpToSection("markdown")}
          >
            <FileText size={14} strokeWidth={1.85} />
            <span>DESIGN.md</span>
          </Button>
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasSendToChatButton node={item} />
          <span className="basic-output-primary-divider" aria-hidden="true" />
          <CanvasCardMoreMenu
            extraItems={[
              {
                id: "copy-md",
                label: "复制 DESIGN.md",
                icon: <Copy size={14} strokeWidth={1.85} aria-hidden="true" />,
                disabled: !markdown,
                onSelect: () => void handleCopy(markdown, "完整 DESIGN.md"),
              },
            ]}
            onDuplicate={() => data.onDuplicate(item.id)}
            onRemove={() => data.onRemove(item.id)}
          />
        </div>
      ) : null}

      {/* Stitch-Style Interactive Scrollable Design System Studio */}
      <div
        className={selected ? "nowheel" : undefined}
        style={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
          height: "100%",
          width: "100%",
          borderRadius: 22,
          backgroundColor: model.shellBg,
          color: model.shellInk,
          overflow: "hidden",
          fontFamily: `"${model.bodyFont}", -apple-system, BlinkMacSystemFont, sans-serif`,
        }}
        onWheelCapture={(e) => {
          if (selected && !e.ctrlKey && !e.metaKey) {
            e.stopPropagation();
          }
        }}
        onWheel={(e) => {
          if (selected && !e.ctrlKey && !e.metaKey) {
            e.stopPropagation();
          }
        }}
      >
        {/* Sticky Top Header with Quick-Jump Anchor Pills (Stitch Signature!) */}
        <header
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "11px 16px",
            borderBottom: `1px solid ${model.shellBorder}`,
            backgroundColor: model.shellBg,
            flexShrink: 0,
            zIndex: 10,
          }}
        >
          {/* Left: 4-Quadrant Swatch Emblem + Name */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flexShrink: 1 }}>
            <span
              style={{
                width: 18,
                height: 18,
                borderRadius: 9999,
                overflow: "hidden",
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gridTemplateRows: "1fr 1fr",
                flexShrink: 0,
                border: `1px solid ${model.shellBorder}`,
              }}
            >
              <span style={{ background: model.primary }} />
              <span style={{ background: model.secondary }} />
              <span style={{ background: model.tertiary }} />
              <span style={{ background: model.background }} />
            </span>
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 650,
                letterSpacing: "-0.01em",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {title}
            </span>
          </div>

          {/* Center: Quick-Jump Pill Tabs */}
          <nav
            aria-label="设计规范快速跳转"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              padding: 3,
              borderRadius: 9999,
              backgroundColor: model.shellSubtle,
              border: `1px solid ${model.shellBorder}`,
              flexShrink: 0,
            }}
          >
            {SECTION_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => jumpToSection(tab.id)}
                  style={{
                    border: "none",
                    borderRadius: 9999,
                    padding: "4px 10px",
                    fontSize: 11,
                    fontWeight: active ? 600 : 500,
                    backgroundColor: active ? model.shellBg : "transparent",
                    color: active ? model.shellInk : model.shellMuted,
                    boxShadow: active ? "0 1px 3px rgba(12,18,24,0.08)" : "none",
                    cursor: "pointer",
                    transition: "all 120ms ease-out",
                    whiteSpace: "nowrap",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Right: Compact Theme Toggle + Copy */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              title={themeMode === "dark" ? "切换浅色" : "切换暗黑"}
              onClick={() => setThemeMode((m) => (m === "dark" ? "light" : "dark"))}
              style={{
                width: 26,
                height: 26,
                borderRadius: 9999,
                border: "none",
                background: "transparent",
                color: model.shellMuted,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              {themeMode === "dark" ? <Sun size={13.5} /> : <Moon size={13.5} />}
            </button>
            <button
              type="button"
              title="复制 DESIGN.md"
              onClick={() => void handleCopy(markdown, "DESIGN.md")}
              style={{
                width: 26,
                height: 26,
                borderRadius: 9999,
                border: "none",
                background: "transparent",
                color: model.shellMuted,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Copy size={13} />
            </button>
          </div>
        </header>

        {/* Smooth Scrollable Multi-Section Body (activates wheel scroll only after clicking into the card) */}
        <div
          ref={scrollBodyRef}
          onScroll={handleBodyScroll}
          onWheelCapture={(e) => {
            if (selected && !e.ctrlKey && !e.metaKey) {
              e.stopPropagation();
            }
          }}
          onWheel={(e) => {
            if (selected && !e.ctrlKey && !e.metaKey) {
              e.stopPropagation();
            }
          }}
          className={selected ? "rk-scroll nowheel nopan" : "rk-scroll"}
          style={{
            position: "relative",
            flex: 1,
            minHeight: 0,
            overflowY: selected ? "auto" : "hidden",
            overscrollBehavior: selected ? "contain" : "auto",
            padding: "18px 22px 32px",
            display: "flex",
            flexDirection: "column",
            gap: 28,
          }}
        >
          {/* SECTION 1: OVERVIEW BENTO HERO (Exact Stitch 3-Column Composition) */}
          <section
            ref={(el) => {
              sectionRefs.current.overview = el;
            }}
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1.08fr 1.12fr",
              gap: 10,
            }}
          >
            {/* Col 1: 4 Stacked Key Color Cards */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[
                { label: "Primary", hex: model.primary },
                { label: "Secondary", hex: model.secondary },
                { label: "Tertiary", hex: model.tertiary },
                { label: "Surface", hex: model.surface },
              ].map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => void handleCopy(c.hex, `${c.label} ${c.hex}`)}
                  style={{
                    flex: 1,
                    minHeight: 62,
                    borderRadius: 14,
                    padding: "10px 12px",
                    backgroundColor: c.hex,
                    color: readableOn(c.hex),
                    border: `1px solid ${model.shellBorder}`,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "flex-start",
                    alignItems: "flex-start",
                    gap: 2,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{c.label}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      opacity: 0.78,
                      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    {c.hex}
                  </span>
                </button>
              ))}
            </div>

            {/* Col 2: 3 Stacked Typography Specimen Cards */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[
                {
                  title: "Display MD",
                  meta: `${model.displayFont} · 600`,
                  font: model.displayFont,
                  weight: 600,
                  size: 40,
                },
                {
                  title: "Body MD",
                  meta: `${model.bodyFont} · 400`,
                  font: model.bodyFont,
                  weight: 400,
                  size: 36,
                },
                {
                  title: "Mono SM",
                  meta: `${model.monoFont} · 500`,
                  font: model.monoFont,
                  weight: 500,
                  size: 34,
                },
              ].map((t) => (
                <div
                  key={t.title}
                  style={{
                    flex: 1,
                    minHeight: 84,
                    borderRadius: 14,
                    padding: "11px 14px",
                    backgroundColor: model.shellSubtle,
                    border: `1px solid ${model.shellBorder}`,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: model.shellInk }}>{t.title}</div>
                    <div style={{ fontSize: 10.5, color: model.shellMuted, marginTop: 1 }}>{t.meta}</div>
                  </div>
                  <div
                    style={{
                      textAlign: "right",
                      fontSize: t.size,
                      lineHeight: 0.95,
                      fontWeight: t.weight,
                      fontFamily: `"${t.font}", sans-serif`,
                      color: model.shellMuted,
                      letterSpacing: "-0.03em",
                    }}
                  >
                    Aa
                  </div>
                </div>
              ))}
            </div>

            {/* Col 3: 3 Live Interactive Component Cards (Button / Card / Input Field) */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {/* Live Button Showcase */}
              <div
                style={{
                  borderRadius: 14,
                  padding: "11px 13px",
                  backgroundColor: model.shellSubtle,
                  border: `1px solid ${model.shellBorder}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600 }}>Button</span>
                  <span style={{ color: model.shellMuted, fontSize: 10.5 }}>Actions</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => setDemoBtnClicks((n) => n + 1)}
                    style={{
                      border: "none",
                      borderRadius: model.btnRadius,
                      backgroundColor: model.primary,
                      color: model.onPrimary,
                      padding: "6px 13px",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {demoBtnClicks > 0 ? `已点 ${demoBtnClicks}` : "主操作"}
                  </button>
                  <button
                    type="button"
                    onClick={() => flashNotice("触发次级按钮态")}
                    style={{
                      border: `1px solid ${model.shellBorder}`,
                      borderRadius: model.btnRadius,
                      backgroundColor: model.surface,
                      color: readableOn(model.surface),
                      padding: "5px 11px",
                      fontSize: 11,
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    次级按钮
                  </button>
                  <span style={{ fontSize: 11, color: model.shellMuted, paddingLeft: 2 }}>跳过</span>
                </div>
              </div>

              {/* Live Card Showcase */}
              <div
                style={{
                  borderRadius: 14,
                  padding: "11px 13px",
                  backgroundColor: model.shellSubtle,
                  border: `1px solid ${model.shellBorder}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600 }}>Card</span>
                  <span style={{ color: model.shellMuted, fontSize: 10.5 }}>Containment</span>
                </div>
                <div
                  style={{
                    borderRadius: model.cardRadius,
                    backgroundColor: model.surface,
                    color: readableOn(model.surface),
                    border: `1px solid ${model.shellBorder}`,
                    padding: "9px 11px",
                    boxShadow: "0 4px 12px rgba(12,18,24,0.05)",
                  }}
                >
                  <div style={{ fontSize: 11.5, fontWeight: 650, fontFamily: `"${model.displayFont}", sans-serif` }}>
                    {title.slice(0, 22)}
                  </div>
                  <div style={{ fontSize: 10.5, opacity: 0.72, marginTop: 2, lineHeight: 1.4 }}>
                    所有色彩、字体与圆角变量实时驱动组件预览。
                  </div>
                </div>
              </div>

              {/* Live Input Field Showcase */}
              <div
                style={{
                  flex: 1,
                  borderRadius: 14,
                  padding: "11px 13px",
                  backgroundColor: model.shellSubtle,
                  border: `1px solid ${model.shellBorder}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600 }}>Input Field</span>
                  <span style={{ color: model.shellMuted, fontSize: 10.5 }}>Forms</span>
                </div>
                <input
                  type="text"
                  value={demoInput}
                  onChange={(e) => setDemoInput(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="试着输入一段体验字体…"
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    borderRadius: model.inputRadius,
                    border: `1px solid ${model.shellBorder}`,
                    backgroundColor: model.surface,
                    color: readableOn(model.surface),
                    padding: "6px 10px",
                    fontSize: 11.5,
                    outline: "none",
                  }}
                />
                <span style={{ fontSize: 10, color: model.shellMuted }}>支持直接在画布卡片内交互试写</span>
              </div>
            </div>
          </section>

          {/* SECTION 2: FULL COLOR SWATCH GRID (Stitch 4-Column Grid) */}
          <section
            ref={(el) => {
              sectionRefs.current.color = el;
            }}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650 }}>Color</h3>
              <span
                style={{
                  fontSize: 12,
                  color: model.shellMuted,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                {model.allColorEntries.length}
              </span>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                gap: "14px 12px",
              }}
            >
              {model.allColorEntries.map((sw) => (
                <button
                  key={sw.key}
                  type="button"
                  onClick={() => void handleCopy(sw.hex, `${sw.label} ${sw.hex}`)}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <span
                    style={{
                      display: "block",
                      width: "100%",
                      height: 66,
                      borderRadius: 12,
                      backgroundColor: sw.hex,
                      border: `1px solid ${model.shellBorder}`,
                    }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: model.shellInk,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {sw.label}
                    </div>
                    <div
                      style={{
                        marginTop: 1,
                        fontSize: 10.5,
                        color: model.shellMuted,
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {sw.key} · {sw.hex}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* SECTION 3: TYPOGRAPHY SCALE TABLE (Stitch Hairline Rows) */}
          <section
            ref={(el) => {
              sectionRefs.current.typography = el;
            }}
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
          >
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650 }}>Typography</h3>
              <span
                style={{
                  fontSize: 12,
                  color: model.shellMuted,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                {model.typoTiers.length}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", borderTop: `1px solid ${model.shellBorder}` }}>
              {model.typoTiers.map((t) => (
                <div
                  key={t.key}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "180px 1fr",
                    alignItems: "center",
                    gap: 16,
                    padding: "12px 2px",
                    borderBottom: `1px solid ${model.shellBorder}`,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 650, color: model.shellInk }}>{t.label}</div>
                    <div style={{ fontSize: 10.5, color: model.shellMuted, marginTop: 2 }}>
                      {t.fontFamily} · {t.fontWeight}
                    </div>
                    <div
                      style={{
                        fontSize: 10,
                        color: model.shellMuted,
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        marginTop: 1,
                      }}
                    >
                      {t.fontSize}/{t.lineHeight} · {t.letterSpacing}
                    </div>
                  </div>
                  <div
                    style={{
                      fontFamily: `"${t.fontFamily}", sans-serif`,
                      fontSize: `${Math.min(30, parsePx(t.fontSize, 14))}px`,
                      fontWeight: t.fontWeight,
                      lineHeight: 1.25,
                      letterSpacing: t.letterSpacing,
                      color: model.shellInk,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {t.label} — 设计系统字阶样本 Aa
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* SECTION 4: SPACING & BORDER RADIUS VISUAL RULERS (Stitch 图 4) */}
          <section
            ref={(el) => {
              sectionRefs.current.layout = el;
            }}
            style={{ display: "flex", flexDirection: "column", gap: 18 }}
          >
            {/* Spacing Calipers */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650 }}>Spacing</h3>
                <span
                  style={{
                    fontSize: 12,
                    color: model.shellMuted,
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                >
                  {model.spacingEntries.length}
                </span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: 10,
                }}
              >
                {model.spacingEntries.map((sp) => (
                  <button
                    key={sp.key}
                    type="button"
                    onClick={() => void handleCopy(sp.value, `${sp.key}: ${sp.value}`)}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        height: 68,
                        borderRadius: 12,
                        backgroundColor: model.shellSubtle,
                        border: `1px solid ${model.shellBorder}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <div
                        style={{
                          height: 26,
                          width: Math.max(4, Math.min(48, sp.px)),
                          borderLeft: `1.5px solid ${model.shellMuted}`,
                          borderRight: `1.5px solid ${model.shellMuted}`,
                          backgroundColor: model.isDark
                            ? "rgba(255,255,255,0.12)"
                            : "rgba(20,21,24,0.09)",
                        }}
                      />
                    </div>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: model.shellInk }}>{sp.key}</div>
                      <div
                        style={{
                          fontSize: 10.5,
                          color: model.shellMuted,
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        }}
                      >
                        {sp.value}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Border Radius Tiles */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650 }}>Border radius</h3>
                <span
                  style={{
                    fontSize: 12,
                    color: model.shellMuted,
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                >
                  {model.radiusEntries.length}
                </span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: 10,
                }}
              >
                {model.radiusEntries.map((rd) => (
                  <button
                    key={rd.key}
                    type="button"
                    onClick={() => void handleCopy(rd.value, `radius-${rd.key}: ${rd.value}`)}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        height: 62,
                        borderRadius: 12,
                        backgroundColor: model.shellSubtle,
                        border: `1px solid ${model.shellBorder}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <div
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: rd.px >= 999 ? 9999 : Math.min(20, rd.px),
                          border: `1.5px solid ${model.shellInk}`,
                          backgroundColor: model.shellCard,
                          opacity: 0.8,
                        }}
                      />
                    </div>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: model.shellInk }}>{rd.key}</div>
                      <div
                        style={{
                          fontSize: 10.5,
                          color: model.shellMuted,
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        }}
                      >
                        {rd.value}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* SECTION 5: IDENTITY EDITORIAL GRID (Stitch 图 5 Top) */}
          <section
            ref={(el) => {
              sectionRefs.current.identity = el;
            }}
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={14} />
              <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650 }}>Identity</h3>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10 }}>
              <div
                style={{
                  borderRadius: 14,
                  padding: "14px 16px",
                  border: `1px solid ${model.shellBorder}`,
                  backgroundColor: model.shellCard,
                }}
              >
                <div style={{ fontSize: 11, color: model.shellMuted, marginBottom: 8 }}>Brand statement</div>
                <div
                  style={{
                    fontSize: 17.5,
                    lineHeight: 1.4,
                    fontWeight: 500,
                    letterSpacing: "-0.02em",
                    fontFamily: `"${model.displayFont}", sans-serif`,
                    color: model.shellInk,
                  }}
                >
                  {description || model.overview}
                </div>
              </div>

              <div
                style={{
                  borderRadius: 14,
                  padding: "12px 14px",
                  border: `1px solid ${model.shellBorder}`,
                  backgroundColor: model.shellCard,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 11, color: model.shellMuted }}>
                  {coverUrl ? "Captured preview" : "Brand mark"}
                </div>
                <div
                  style={{
                    flex: 1,
                    minHeight: 74,
                    borderRadius: 10,
                    overflow: "hidden",
                    backgroundColor: model.shellSubtle,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={title}
                      style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top" }}
                    />
                  ) : (
                    <span
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 9999,
                        overflow: "hidden",
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gridTemplateRows: "1fr 1fr",
                      }}
                    >
                      <span style={{ background: model.primary }} />
                      <span style={{ background: model.secondary }} />
                      <span style={{ background: model.tertiary }} />
                      <span style={{ background: model.background }} />
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1.35fr 1fr", gap: 10 }}>
              <div
                style={{
                  borderRadius: 14,
                  padding: "14px 16px",
                  backgroundColor: model.shellSubtle,
                  border: `1px solid ${model.shellBorder}`,
                }}
              >
                <div style={{ fontSize: 11, color: model.shellMuted, marginBottom: 6 }}>Description</div>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.65, color: model.shellInk }}>
                  {model.overview}
                </p>
              </div>

              <div
                style={{
                  borderRadius: 14,
                  padding: "14px 16px",
                  border: `1px solid ${model.shellBorder}`,
                  backgroundColor: model.shellCard,
                }}
              >
                <div style={{ fontSize: 11, color: model.shellMuted, marginBottom: 6 }}>Guardrails & Tone</div>
                {model.dos.length > 0 ? (
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, lineHeight: 1.6, color: model.shellInk }}>
                    {model.dos.slice(0, 3).map((d, i) => (
                      <li key={`do-${i}`}>{d}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, color: model.shellMuted }}>
                    严格复用上方语义色值、字体层级与 4px 间距标尺，连线给网页或 PPT 卡片后自动生效。
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* SECTION 6: FULL INTERACTIVE DESIGN.md AT THE BOTTOM (Stitch 图 5 Bottom) */}
          <section
            ref={(el) => {
              sectionRefs.current.markdown = el;
            }}
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <FileText size={14} />
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 650 }}>DESIGN.md</h3>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => void handleCopy(markdown, "完整 DESIGN.md")}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    border: `1px solid ${model.shellBorder}`,
                    borderRadius: 9999,
                    padding: "3px 10px",
                    fontSize: 11,
                    background: model.shellCard,
                    color: model.shellInk,
                    cursor: "pointer",
                  }}
                >
                  <Copy size={11.5} />
                  <span>复制</span>
                </button>
              </div>
            </div>

            <div
              className={selected ? "nodrag" : undefined}
              style={{
                borderRadius: 16,
                border: `1px solid ${model.shellBorder}`,
                backgroundColor: model.shellCard,
                padding: "16px 18px",
                overflowX: "hidden",
              }}
            >
              <pre
                style={{
                  margin: 0,
                  maxWidth: "100%",
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: 11.5,
                  lineHeight: 1.65,
                  color: model.shellInk,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  overflowWrap: "anywhere",
                  overflowX: "hidden",
                }}
              >
                {markdown || "正在加载 DESIGN.md…"}
              </pre>
            </div>
          </section>
        </div>
      </div>
    </CanvasOutputNode>
  );
});
