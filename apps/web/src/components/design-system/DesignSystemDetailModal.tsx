import type {
  DesignSystemAsset,
  DesignSystemAssetSummary,
} from "@designpod/canvas-contracts/design-system";
import { useTimeout } from "@designpod/chat-ui/hooks";
import { bestEffort } from "@designpod/logging/best-effort";
import { useLingui } from "@lingui/react/macro";
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Moon,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveGalleryImageSources } from "../../lib/loom/gallery-image-url";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";
import {
  AssetIconButton,
  AssetPrimaryButton,
  AssetSecondaryButton,
  AssetTagPills,
  LoomAssetPreviewModal,
} from "../../pages/shell/loom/LoomAssetPreviewModal";
import type { MiniSpecimenPalette } from "./DesignSystemVisualizerCard";
import { DesignSystemMiniScreen } from "./DesignSystemVisualizerCard";

export interface DesignSystemDetailModalProps {
  /** Lightweight summary available immediately on click for 0ms optimistic open. */
  readonly summary?: DesignSystemAssetSummary | null;
  /** Full design system detail (markdown + parsed tokens), hydrated in background. */
  readonly asset: DesignSystemAsset | null;
  readonly isAdopted?: boolean;
  readonly isAdopting?: boolean;
  readonly showSaveToLibrary?: boolean;
  readonly prevVisualUrl?: string;
  readonly nextVisualUrl?: string;
  readonly onClose: () => void;
  readonly onPrev?: () => void;
  readonly onNext?: () => void;
  readonly onSelectSimilar?: (id: string, summary?: DesignSystemAssetSummary) => void;
  readonly onSelectTag?: (tag: string) => void;
  readonly onSaveToLibrary?: () => Promise<void> | void;
  readonly onUseInChat?: () => void;
  readonly onExport?: () => Promise<void> | void;
  /** Only provided for user-owned personal assets in Library — never in Inspiration Market. */
  readonly onDelete?: () => Promise<void> | void;
}

type DetailStageTab = "visual" | "spec" | "markdown";

const FULLPAGE_URL_RE = /fullpage|full-page/i;
const TALL_ASPECT_RATIO = 1.15;

/** Remembers natural image dimensions across opens/preloads to eliminate layout jump & flash. */
const naturalDimCache = new Map<string, { readonly w: number; readonly h: number }>();

function recordNaturalDim(url: string, w: number, h: number): void {
  if (!url || w <= 0 || h <= 0) return;
  if (naturalDimCache.size > 400) {
    const firstKey = naturalDimCache.keys().next().value;
    if (firstKey) naturalDimCache.delete(firstKey);
  }
  naturalDimCache.set(url, { w, h });
}

function isHexColor(v: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test((v || "").trim());
}

function stripVersionSuffix(name: string): string {
  return name.replace(/\s*·\s*v\d+(?:\.\d+)?$/i, "").trim() || name;
}

function extractHostname(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function prettyTokenLabel(key: string): string {
  return key
    .split("-")
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function extractYamlField(markdown: string, key: string): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1] ?? "";
  const match = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(fm);
  return match ? match[1]!.trim().replace(/^["']|["']$/g, "") : "";
}

function extractYamlList(markdown: string, key: string): string[] {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1] ?? "";
  const match = new RegExp(`^${key}:\\s*\\n((?:[ \\t]*-\\s*[^\\n]+\\n?)+)`, "m").exec(fm);
  if (!match) return [];
  return match[1]!
    .split("\n")
    .map((line) =>
      line
        .replace(/^[ \t]*-\s*/, "")
        .trim()
        .replace(/^["']|["']$/g, ""),
    )
    .filter(Boolean);
}

function flattenMaterialRows(obj: unknown): Array<{ key: string; value: string }> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const rows: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (typeof v === "string" || typeof v === "number") {
      rows.push({ key: k, value: String(v) });
    }
  }
  return rows;
}

export interface DesignSystemStageFrame {
  readonly url: string;
  readonly label?: string | undefined;
}

/**
 * Extracts ordered single-viewport preview screens for the detail modal stage,
 * preferring segmented keyframes (`kf_XX`) over heavy stitched `fullpage` dumps.
 */
export function resolveDesignSystemPreviewFrames(
  item: Pick<DesignSystemAssetSummary, "previewFrames" | "coverImageUrl"> & {
    readonly previewImages?: readonly string[];
  },
): readonly DesignSystemStageFrame[] {
  const seen = new Set<string>();
  const screens: DesignSystemStageFrame[] = [];
  const pushUnique = (url: string | undefined, label?: string) => {
    const clean = url?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    screens.push({ url: clean, ...(label ? { label } : {}) });
  };

  const frames = item.previewFrames ?? [];
  for (const f of frames) {
    if (!FULLPAGE_URL_RE.test(f.url)) {
      pushUnique(f.url, f.label);
    }
  }
  if (screens.length === 0) {
    for (const imgUrl of item.previewImages ?? []) {
      if (!FULLPAGE_URL_RE.test(imgUrl)) {
        pushUnique(imgUrl);
      }
    }
  }
  if (screens.length === 0 && item.coverImageUrl) {
    pushUnique(item.coverImageUrl);
  }
  if (screens.length === 0) {
    const fullpageFrame = frames.find((f) => FULLPAGE_URL_RE.test(f.url));
    if (fullpageFrame?.url) pushUnique(fullpageFrame.url, fullpageFrame.label);
  }
  return screens;
}

export function resolveDesignSystemPrimaryVisualUrl(
  item: Pick<DesignSystemAssetSummary, "previewFrames" | "coverImageUrl"> & {
    readonly previewImages?: readonly string[];
  },
): string | undefined {
  return resolveDesignSystemPreviewFrames(item)[0]?.url;
}

function SimilarDesignSystemTile({
  item,
  onSelect,
}: {
  readonly item: DesignSystemAssetSummary;
  readonly onSelect: () => void;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);
  const sources = useMemo(
    () => resolveGalleryImageSources(item.coverImageUrl, { allowDirectCdn: item.isPreset }),
    [item.coverImageUrl, item.isPreset],
  );
  const src = useFallback ? sources.fallback : sources.primary;
  const displayName = stripVersionSuffix(item.name);

  return (
    <button
      type="button"
      onClick={onSelect}
      title={displayName}
      className="group relative aspect-[16/10.5] w-full overflow-hidden rounded-[11px] bg-muted text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {src && !imgBroken ? (
        <img
          src={src}
          alt={displayName}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (!useFallback && sources.fallback && sources.fallback !== sources.primary) {
              setUseFallback(true);
              return;
            }
            setImgBroken(true);
          }}
          className="block size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
        />
      ) : (
        <div
          className="flex size-full flex-col justify-between p-2.5"
          style={{
            backgroundColor: item.previewTheme?.background || undefined,
            color: item.previewTheme?.ink || undefined,
          }}
        >
          <span className="line-clamp-1 text-caption font-semibold">{displayName}</span>
          <div className="flex items-center gap-1">
            {(item.previewTheme?.dots ?? item.previewSwatches.map((s) => s.value))
              .slice(0, 4)
              .map((color, idx) => (
                <span
                  key={`${item.id}-dot-${idx}`}
                  className="size-3 rounded-full border border-border/60"
                  style={{ background: color }}
                />
              ))}
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2.5 pt-5 pb-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        <span className="block truncate text-caption font-medium text-white">{displayName}</span>
      </div>
    </button>
  );
}

export function DesignSystemDetailModal({
  summary = null,
  asset,
  isAdopted = false,
  isAdopting = false,
  showSaveToLibrary = false,
  prevVisualUrl,
  nextVisualUrl,
  onClose,
  onPrev,
  onNext,
  onSelectSimilar,
  onSelectTag,
  onSaveToLibrary,
  onUseInChat,
  onExport,
  onDelete,
}: DesignSystemDetailModalProps) {
  const { t } = useLingui();
  const [activeTab, setActiveTab] = useState<DetailStageTab>("visual");
  const [specTheme, setSpecTheme] = useState<"light" | "dark">("light");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // Full asset only applies when it matches the currently opened summary (or when summary is omitted)
  const activeId = summary?.id ?? asset?.id ?? null;
  const fullAsset = asset && (!summary || asset.id === summary.id) ? asset : null;
  const headerSource = fullAsset ?? summary;

  const isPresetVisual = Boolean(headerSource?.isPreset);
  const stageFrames = useMemo(() => {
    if (fullAsset) return resolveDesignSystemPreviewFrames(fullAsset);
    if (summary) return resolveDesignSystemPreviewFrames(summary);
    return [];
  }, [fullAsset, summary]);
  const [frameIndex, setFrameIndex] = useState(0);
  const pendingEntrySideRef = useRef<"first" | "last">("first");
  const safeFrameIndex = stageFrames.length > 0 ? Math.min(frameIndex, stageFrames.length - 1) : 0;
  const activeFrame = stageFrames[safeFrameIndex] ?? null;
  const rawVisualUrl = activeFrame?.url;

  const visualSources = useMemo(
    () => resolveGalleryImageSources(rawVisualUrl, { allowDirectCdn: isPresetVisual }),
    [isPresetVisual, rawVisualUrl],
  );
  const coverUnderlaySrc = useMemo(() => {
    const rawCover = headerSource?.coverImageUrl;
    if (!rawCover) return "";
    return resolveGalleryImageSources(rawCover, { allowDirectCdn: isPresetVisual }).primary;
  }, [headerSource?.coverImageUrl, isPresetVisual]);
  const [fallbackForPrimary, setFallbackForPrimary] = useState<string | null>(null);
  const visualSrc =
    fallbackForPrimary === visualSources.primary &&
    visualSources.fallback &&
    visualSources.fallback !== visualSources.primary
      ? visualSources.fallback
      : visualSources.primary;

  // Image loading & dynamic geometry state (seeded synchronously from naturalDimCache)
  const [loadedSrc, setLoadedSrc] = useState<string | null>(() =>
    visualSrc && naturalDimCache.has(visualSrc) ? visualSrc : null,
  );
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [naturalDim, setNaturalDim] = useState<{ w: number; h: number } | null>(() =>
    visualSrc ? (naturalDimCache.get(visualSrc) ?? null) : null,
  );
  const imgRef = useRef<HTMLImageElement | null>(null);
  const longpageScrollRef = useRef<HTMLDivElement | null>(null);

  // Similar design systems
  const [similarItems, setSimilarItems] = useState<readonly DesignSystemAssetSummary[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(false);

  useTimeout(
    () => {
      setCopiedKey(null);
    },
    copiedKey ? 1400 : null,
  );

  const assetPolarityIsDark = useMemo(() => {
    if (fullAsset) {
      const v3Polarity = fullAsset.parsed.v3?.polarity;
      if (v3Polarity === "dark") return true;
      if (v3Polarity === "light") return false;
      if (fullAsset.taxonomy?.tone === "dark") return true;
      return String(fullAsset.parsed.materials.polarity || "").toLowerCase() === "dark";
    }
    if (summary) {
      if (summary.previewTheme) return summary.previewTheme.isDark;
      if (summary.taxonomy?.tone === "dark") return true;
      return /dark|beam/i.test(summary.materialArchetype || "");
    }
    return false;
  }, [fullAsset, summary]);

  // Reset per-item UI state when switching items (landing on first frame forward, last frame backward)
  const stageFrameCount = stageFrames.length;
  useEffect(() => {
    if (!activeId) return;
    const targetSide = pendingEntrySideRef.current;
    pendingEntrySideRef.current = "first";
    setFrameIndex(targetSide === "last" && stageFrameCount > 1 ? stageFrameCount - 1 : 0);
    setSpecTheme(assetPolarityIsDark ? "dark" : "light");
    setDescExpanded(false);
    setFullscreen(false);
    setFailedSrc(null);
    if (longpageScrollRef.current) longpageScrollRef.current.scrollTop = 0;
  }, [activeId, assetPolarityIsDark, stageFrameCount]);

  // Sync natural dimensions immediately from cache or already-complete DOM image
  useEffect(() => {
    if (!visualSrc) {
      setNaturalDim(null);
      setLoadedSrc(null);
      return;
    }
    const cached = naturalDimCache.get(visualSrc);
    if (cached) {
      setNaturalDim(cached);
      setLoadedSrc(visualSrc);
      return;
    }
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      recordNaturalDim(visualSrc, el.naturalWidth, el.naturalHeight);
      setNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
      setLoadedSrc(visualSrc);
    } else {
      setNaturalDim(null);
    }
  }, [visualSrc]);

  // Silently preload adjacent screens within the current site + neighboring sites' hero screens
  useEffect(() => {
    if (!activeId) return;
    const nextInSite = stageFrames[safeFrameIndex + 1]?.url;
    const prevInSite = safeFrameIndex > 0 ? stageFrames[safeFrameIndex - 1]?.url : undefined;
    const targets = [nextInSite, prevInSite, prevVisualUrl, nextVisualUrl];
    for (const raw of targets) {
      const url = resolveGalleryImageSources(raw, { allowDirectCdn: isPresetVisual }).primary;
      if (!url || url === visualSrc || naturalDimCache.has(url)) continue;
      const preloader = new Image();
      preloader.decoding = "async";
      preloader.referrerPolicy = "no-referrer";
      if ("fetchPriority" in preloader) {
        (preloader as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
      }
      preloader.onload = () => {
        if (preloader.naturalWidth > 0 && preloader.naturalHeight > 0) {
          recordNaturalDim(url, preloader.naturalWidth, preloader.naturalHeight);
        }
      };
      preloader.src = url;
    }
  }, [
    activeId,
    isPresetVisual,
    nextVisualUrl,
    prevVisualUrl,
    safeFrameIndex,
    stageFrames,
    visualSrc,
  ]);

  // Fetch similar design systems
  useEffect(() => {
    if (!activeId) {
      setSimilarItems([]);
      setLoadingSimilar(false);
      return;
    }
    let cancelled = false;
    setLoadingSimilar(true);
    loomDesignSystemsApi
      .similar(activeId, 12)
      .then((res) => {
        if (!cancelled) setSimilarItems(res.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setSimilarItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSimilar(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const v3 = fullAsset?.parsed.v3;
  const resolvedLiveUrl = useMemo(() => {
    const raw = (fullAsset?.liveUrl || v3?.liveUrl || summary?.liveUrl || "").trim();
    return /^https?:\/\//i.test(raw) ? raw : undefined;
  }, [fullAsset?.liveUrl, summary?.liveUrl, v3?.liveUrl]);

  const activeTheme = useMemo(() => {
    if (!fullAsset) return {} as Record<string, string | undefined>;
    return specTheme === "dark" ? fullAsset.parsed.colors.dark : fullAsset.parsed.colors.light;
  }, [fullAsset, specTheme]);

  const specSwatches = useMemo(() => {
    if (!fullAsset) return [];
    const orderedKeys = [
      "primary",
      "primary-container",
      "secondary",
      "background",
      "surface",
      "surface-container-high",
      "on-surface",
      "on-surface-variant",
      "outline-variant",
    ];
    const items: Array<{ key: string; value: string }> = [];
    const seen = new Set<string>();
    for (const key of orderedKeys) {
      const value = activeTheme[key];
      if (value && !seen.has(value.toLowerCase())) {
        seen.add(value.toLowerCase());
        items.push({ key, value });
      }
    }
    for (const [key, value] of Object.entries(fullAsset.parsed.colors.topLevel)) {
      if (isHexColor(value) && !seen.has(value.toLowerCase())) {
        seen.add(value.toLowerCase());
        items.push({ key, value });
      }
    }
    return items.slice(0, 8);
  }, [activeTheme, fullAsset]);

  const quickSwatches = useMemo(() => {
    if (fullAsset) {
      const basePalette = assetPolarityIsDark
        ? fullAsset.parsed.colors.dark
        : fullAsset.parsed.colors.light;
      const keys = [
        "primary",
        "primary-container",
        "background",
        "surface",
        "surface-container-high",
        "on-surface",
      ];
      const out: Array<{ key: string; value: string }> = [];
      const seen = new Set<string>();
      for (const k of keys) {
        const val = basePalette[k];
        if (val && !seen.has(val.toLowerCase())) {
          seen.add(val.toLowerCase());
          out.push({ key: k, value: val });
        }
      }
      return out.slice(0, 6);
    }
    if (summary) {
      const dots = summary.previewTheme?.dots ?? summary.previewSwatches.map((s) => s.value);
      return dots.slice(0, 6).map((value, idx) => ({ key: `swatch-${idx + 1}`, value }));
    }
    return [];
  }, [assetPolarityIsDark, fullAsset, summary]);

  const displayTags = useMemo(() => {
    if (!headerSource) return [];
    const ignore = new Set([
      "Official Pick",
      "Official Preset",
      "Light",
      "Dark",
      "From Inspiration",
    ]);
    const pool = [...headerSource.tags, ...(v3?.tags ?? [])];
    const unique: string[] = [];
    for (const raw of pool) {
      const tag = raw.trim();
      if (!tag || ignore.has(tag) || unique.includes(tag)) continue;
      unique.push(tag);
      if (unique.length >= 3) break;
    }
    return unique;
  }, [headerSource, v3?.tags]);

  const actRoles = useMemo(
    () => (fullAsset ? extractYamlList(fullAsset.markdown, "act_roles") : []),
    [fullAsset],
  );
  const dnaMetrics = useMemo(() => {
    if (!fullAsset) return [];
    const typoPairing = extractYamlField(fullAsset.markdown, "typography_pairing");
    const cornerGrammar = extractYamlField(fullAsset.markdown, "corner_grammar");
    const whitespace = extractYamlField(fullAsset.markdown, "whitespace_density");
    const motionFeel = extractYamlField(fullAsset.markdown, "motion_feel");
    const materialRows = flattenMaterialRows(fullAsset.parsed.materials);
    const items: Array<{ label: string; value: string }> = [];
    if (typoPairing) items.push({ label: t`Typography`, value: typoPairing });
    if (cornerGrammar) items.push({ label: t`Corner radius`, value: cornerGrammar });
    if (whitespace) items.push({ label: t`Whitespace density`, value: whitespace });
    if (motionFeel) items.push({ label: t`Motion`, value: motionFeel });
    if (items.length < 4) {
      for (const row of materialRows) {
        if (items.length >= 4) break;
        if (row.key === "polarity") continue;
        items.push({ label: prettyTokenLabel(row.key), value: row.value });
      }
    }
    return items.slice(0, 4);
  }, [fullAsset, t]);

  const miniPalette: MiniSpecimenPalette | null = useMemo(() => {
    if (!headerSource) return null;
    if (fullAsset) {
      const isDark = specTheme === "dark";
      const typoValues = Object.values(fullAsset.parsed.typography);
      const displayFont =
        fullAsset.parsed.typography["display-xl"]?.fontFamily ||
        fullAsset.parsed.typography["display-md"]?.fontFamily ||
        typoValues[0]?.fontFamily ||
        "Inter";
      const bg = activeTheme.background || "var(--background)";
      const surface = activeTheme.surface || "var(--card)";
      const subtleSurface = activeTheme["surface-container"] || "var(--muted)";
      const ink = activeTheme["on-surface"] || "var(--foreground)";
      const mutedInk = activeTheme["on-surface-variant"] || "var(--muted-foreground)";
      const primary = activeTheme.primary || "var(--primary)";
      const onPrimary = activeTheme["on-primary"] || "var(--primary-foreground)";
      const border = activeTheme["outline-variant"] || "var(--border)";
      return {
        isDark,
        background: bg,
        surface,
        subtleSurface,
        ink,
        mutedInk,
        primary,
        onPrimary,
        accent1: activeTheme["primary-container"] || primary,
        accent2: activeTheme.secondary || mutedInk,
        border,
        displayFont,
        archetype: String(fullAsset.parsed.materials.archetype || "custom"),
        title: stripVersionSuffix(fullAsset.name),
      };
    }
    const pt = summary?.previewTheme;
    return {
      isDark: assetPolarityIsDark,
      background: pt?.background || "var(--background)",
      surface: pt?.surface || "var(--card)",
      subtleSurface: "var(--muted)",
      ink: pt?.ink || "var(--foreground)",
      mutedInk: pt?.mutedInk || "var(--muted-foreground)",
      primary: pt?.primary || "var(--primary)",
      onPrimary: pt?.onPrimary || "var(--primary-foreground)",
      accent1: pt?.dots[1] || "var(--primary)",
      accent2: pt?.dots[2] || "var(--muted-foreground)",
      border: pt?.border || "var(--border)",
      displayFont: summary?.displayFont || "Inter",
      archetype: summary?.materialArchetype || "custom",
      title: stripVersionSuffix(headerSource.name),
    };
  }, [activeTheme, assetPolarityIsDark, fullAsset, headerSource, specTheme, summary]);

  if (!headerSource || !activeId) return null;

  const copyValue = (key: string, val: string) => {
    if (navigator.clipboard) {
      bestEffort("copy-design-system-value", navigator.clipboard.writeText(val));
    }
    setCopiedKey(key);
  };

  const isImgReady =
    Boolean(visualSrc) &&
    (loadedSrc === visualSrc || naturalDimCache.has(visualSrc)) &&
    failedSrc !== visualSrc;
  const hasUsableVisual = Boolean(visualSrc) && failedSrc !== visualSrc;
  const isTallLongpage =
    naturalDim !== null && naturalDim.w > 0 && naturalDim.h / naturalDim.w > TALL_ASPECT_RATIO;

  const cleanTitle = stripVersionSuffix(headerSource.name);
  const host = extractHostname(resolvedLiveUrl);
  const granularityLabel =
    headerSource.granularity === "section" ? t`Section Module` : t`Full Site`;
  const categoryBadge = `${t`Web`} · ${granularityLabel}`;
  const toneLabel = assetPolarityIsDark ? t`Dark` : t`Light`;
  const subtitleSpecs = [
    host || undefined,
    toneLabel,
    actRoles.length > 0 ? `${actRoles.length} Acts` : undefined,
  ].filter(Boolean) as string[];

  const descriptionText = (headerSource.description || "").trim();
  const showDeleteButton = Boolean(onDelete && !headerSource.isPreset);

  const buttonRadius =
    (fullAsset?.parsed.craft["element-radii"] as Record<string, string> | undefined)?.buttons ||
    fullAsset?.parsed.rounded.button ||
    fullAsset?.parsed.rounded.md ||
    "9999px";

  const saveButton =
    showSaveToLibrary && onSaveToLibrary ? (
      <AssetSecondaryButton
        disabled={isAdopting}
        active={isAdopted}
        onClick={() => void onSaveToLibrary()}
        className="py-2.5 text-body-sm"
      >
        {isAdopting ? (
          <LoaderCircle className="size-4 animate-spin" />
        ) : isAdopted ? (
          <BookmarkCheck className="size-4" />
        ) : (
          <BookmarkPlus className="size-4" />
        )}
        <span>{isAdopting ? t`Saving…` : isAdopted ? t`Saved` : t`Save to Library`}</span>
      </AssetSecondaryButton>
    ) : null;

  const useInChatButton = onUseInChat ? (
    <AssetPrimaryButton onClick={onUseInChat}>
      <Sparkles className="size-4" />
      <span>{t`Use in chat`}</span>
    </AssetPrimaryButton>
  ) : null;

  const stageHeader = (
    <>
      <div
        role="tablist"
        aria-label={t`Design system view switcher`}
        className="inline-flex items-center rounded-full border border-border/50 bg-card p-[3px] shadow-[0_2px_8px_rgba(20,21,24,0.04)]"
      >
        {(
          [
            { id: "visual", label: t`Preview` },
            { id: "spec", label: t`Tokens` },
            { id: "markdown", label: "DESIGN.md" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-full px-3.5 py-1 text-label font-medium transition-colors ${
              activeTab === tab.id
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        {activeTab === "visual" && hasUsableVisual && stageFrames.length > 1 ? (
          <span className="font-mono text-caption font-medium tabular-nums text-muted-foreground">
            {safeFrameIndex + 1} / {stageFrames.length}
          </span>
        ) : null}
        {activeTab === "visual" && hasUsableVisual ? (
          <button
            type="button"
            onClick={() => setFullscreen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-card px-3 py-1.5 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <Maximize2 className="size-3.5" />
            <span>{t`Fullscreen`}</span>
          </button>
        ) : null}

        {activeTab === "spec" ? (
          <button
            type="button"
            onClick={() => setSpecTheme((m) => (m === "light" ? "dark" : "light"))}
            aria-label={
              specTheme === "light" ? t`Switch to dark preview` : t`Switch to light preview`
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-card px-3 py-1.5 text-label font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {specTheme === "light" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
            <span>{specTheme === "light" ? t`Dark` : t`Light`}</span>
          </button>
        ) : null}

        {activeTab === "markdown" && fullAsset ? (
          <button
            type="button"
            onClick={() => copyValue("raw-md", fullAsset.markdown)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-card px-3 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted"
          >
            {copiedKey === "raw-md" ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
            <span>{copiedKey === "raw-md" ? t`Copied` : t`Copy full DESIGN.md`}</span>
          </button>
        ) : null}
      </div>
    </>
  );

  const hasMultiFrame = stageFrames.length > 1;
  const showCoverUnderlay =
    safeFrameIndex === 0 && Boolean(coverUnderlaySrc) && coverUnderlaySrc !== visualSrc;
  const canStepPrev = safeFrameIndex > 0 || Boolean(onPrev);
  const canStepNext = safeFrameIndex < stageFrames.length - 1 || Boolean(onNext);
  const handleUnifiedPrev = () => {
    if (safeFrameIndex > 0) {
      setFrameIndex(safeFrameIndex - 1);
      return;
    }
    if (onPrev) {
      pendingEntrySideRef.current = "last";
      onPrev();
    }
  };
  const handleUnifiedNext = () => {
    if (safeFrameIndex < stageFrames.length - 1) {
      setFrameIndex(safeFrameIndex + 1);
      return;
    }
    if (onNext) {
      pendingEntrySideRef.current = "first";
      onNext();
    }
  };

  const stageContent =
    activeTab === "markdown" ? (
      fullAsset ? (
        <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border/70 bg-card">
          <pre className="rk-scroll min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] p-5 font-mono text-label leading-relaxed text-foreground">
            {fullAsset.markdown}
          </pre>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
        </div>
      )
    ) : activeTab === "spec" ? (
      fullAsset ? (
        <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pe-1 pb-4">
          {specSwatches.length > 0 ? (
            <section>
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-label font-semibold text-foreground">{t`Brand`}</h3>
                <span className="text-caption text-muted-foreground">
                  {specTheme === "dark" ? t`Dark` : t`Light`}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {specSwatches.map((sw) => (
                  <button
                    key={sw.key}
                    type="button"
                    onClick={() => copyValue(`sw-${sw.key}`, sw.value)}
                    className="group rounded-xl border border-border/70 bg-card p-2 text-left transition-colors hover:border-foreground/25"
                  >
                    <div
                      className="relative mb-1.5 h-11 w-full rounded-lg border border-border/40"
                      style={{ background: sw.value }}
                    >
                      {copiedKey === `sw-${sw.key}` ? (
                        <span className="absolute top-1 right-1 rounded-full bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                          {t`Copied`}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-caption font-semibold text-foreground">
                      {prettyTokenLabel(sw.key)}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {sw.value.length > 18 ? "gradient" : sw.value}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {dnaMetrics.length > 0 ? (
            <section>
              <h3 className="mb-2.5 text-label font-semibold text-foreground">
                {t`Materials & Surface Craft`}
              </h3>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {dnaMetrics.map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded-xl border border-border/70 bg-card px-3.5 py-3"
                  >
                    <div className="text-caption text-muted-foreground">{metric.label}</div>
                    <div className="mt-1 text-label font-medium leading-snug text-foreground">
                      {metric.value}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {miniPalette ? (
            <section>
              <h3 className="mb-2.5 text-label font-semibold text-foreground">{t`Components`}</h3>
              <div
                className="grid grid-cols-1 gap-3 rounded-2xl border p-4 sm:grid-cols-2"
                style={{
                  backgroundColor: miniPalette.background,
                  color: miniPalette.ink,
                  borderColor: miniPalette.border,
                }}
              >
                <div
                  className="flex flex-col justify-between gap-3 rounded-xl border p-3.5"
                  style={{
                    backgroundColor: miniPalette.surface,
                    borderColor: miniPalette.border,
                  }}
                >
                  <span className="text-caption font-medium opacity-70">Actions</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="px-3.5 py-1.5 text-label font-medium"
                      style={{
                        background: miniPalette.primary,
                        color: miniPalette.onPrimary,
                        borderRadius: buttonRadius,
                      }}
                    >
                      Primary
                    </span>
                    <span
                      className="border px-3.5 py-1.5 text-label font-medium"
                      style={{
                        borderColor: miniPalette.border,
                        color: miniPalette.ink,
                        borderRadius: buttonRadius,
                      }}
                    >
                      Secondary
                    </span>
                  </div>
                </div>

                <div
                  className="flex flex-col justify-between gap-2 rounded-xl border p-3.5"
                  style={{
                    backgroundColor: miniPalette.surface,
                    borderColor: miniPalette.border,
                  }}
                >
                  <span className="text-caption font-medium opacity-70">Surface</span>
                  <div>
                    <div className="text-body-sm font-semibold">{cleanTitle}</div>
                    <div className="mt-0.5 text-caption" style={{ color: miniPalette.mutedInk }}>
                      {miniPalette.displayFont}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {actRoles.length > 0 ? (
            <section>
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-label font-semibold text-foreground">{t`Section cadence`}</h3>
                <span className="font-mono text-caption text-muted-foreground">
                  {actRoles.length} Acts
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {actRoles.map((role, idx) => (
                  <span
                    key={`${role}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-1 text-caption text-foreground"
                  >
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span>{role}</span>
                  </span>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
        </div>
      )
    ) : (
      /* Dynamic Visual Stage:
         - Defaults to segmented hero screen (`kf_00`) with instant 0ms cached cover underlay (zero white flash)
         - Single unified left/right controls step through this site's screens first, then advance to prev/next site */
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {hasUsableVisual ? (
          <div
            ref={longpageScrollRef}
            className={
              isTallLongpage
                ? "rk-scroll h-full w-full overflow-y-auto overscroll-contain rounded-xl border border-border/60 bg-card shadow-[0_12px_34px_rgba(20,21,24,0.10)]"
                : "relative flex aspect-[16/10] max-h-[min(600px,74vh)] w-full max-w-[960px] items-center justify-center overflow-hidden rounded-[14px] bg-muted/40 shadow-[0_18px_48px_rgba(20,21,24,0.14)] ring-1 ring-border/40"
            }
          >
            {!isTallLongpage && showCoverUnderlay ? (
              <img
                src={coverUnderlaySrc}
                alt=""
                aria-hidden="true"
                draggable={false}
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 size-full object-cover object-top"
              />
            ) : null}
            <img
              ref={imgRef}
              key={visualSrc}
              src={visualSrc}
              alt={cleanTitle}
              draggable={false}
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                const { naturalWidth, naturalHeight } = e.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) {
                  recordNaturalDim(visualSrc, naturalWidth, naturalHeight);
                  setNaturalDim({ w: naturalWidth, h: naturalHeight });
                }
                setLoadedSrc(visualSrc);
              }}
              onError={() => {
                if (
                  visualSrc === visualSources.primary &&
                  visualSources.fallback &&
                  visualSources.fallback !== visualSources.primary
                ) {
                  setFallbackForPrimary(visualSources.primary);
                  return;
                }
                setFailedSrc(visualSrc);
              }}
              className={
                isTallLongpage
                  ? `block h-auto w-full ${isImgReady ? "opacity-100" : "opacity-0"}`
                  : `relative z-10 block size-full object-contain transition-opacity duration-150 ${
                      isImgReady ? "opacity-100" : "opacity-0"
                    }`
              }
            />
          </div>
        ) : miniPalette ? (
          <div className="aspect-[16/10] w-full max-w-[560px] overflow-hidden rounded-[14px] border border-border/70 shadow-[0_18px_48px_rgba(20,21,24,0.14)]">
            <DesignSystemMiniScreen palette={miniPalette} variant="hero" />
          </div>
        ) : null}
      </div>
    );

  return (
    <>
      <LoomAssetPreviewModal
        open
        itemKey={activeId}
        onClose={() => {
          if (fullscreen) {
            setFullscreen(false);
          } else {
            onClose();
          }
        }}
        onPrev={canStepPrev ? handleUnifiedPrev : undefined}
        onNext={canStepNext ? handleUnifiedNext : undefined}
        prevLabel={safeFrameIndex > 0 ? t`Previous screen (←)` : undefined}
        nextLabel={safeFrameIndex < stageFrames.length - 1 ? t`Next screen (→)` : undefined}
        stageMode="bare"
        stageHeader={stageHeader}
        hideNavArrows={activeTab !== "visual"}
        allowZoom={false}
        allowFullscreen={false}
        stageContent={stageContent}
        actionDock="bottom"
        pinnedBody
        categoryBadge={categoryBadge}
        categoryBadgeVariant="plain"
        title={cleanTitle}
        subtitleSpecs={subtitleSpecs.length > 0 ? subtitleSpecs : undefined}
        topRightActions={
          <>
            {resolvedLiveUrl ? (
              <AssetIconButton
                label={t`Visit live site: ${resolvedLiveUrl}`}
                onClick={() => {
                  window.open(resolvedLiveUrl, "_blank", "noopener,noreferrer");
                }}
              >
                <ExternalLink className="size-4" />
              </AssetIconButton>
            ) : null}
            <AssetIconButton
              disabled={!fullAsset}
              label={copiedKey === "top-md" ? t`Copied` : t`Copy DESIGN.md`}
              onClick={() => {
                if (fullAsset) copyValue("top-md", fullAsset.markdown);
              }}
            >
              {copiedKey === "top-md" ? (
                <Check className="size-4 text-emerald-600" />
              ) : (
                <Copy className="size-4" />
              )}
            </AssetIconButton>
            {onExport ? (
              <AssetIconButton label={t`Download DESIGN.md`} onClick={() => void onExport()}>
                <Download className="size-4" />
              </AssetIconButton>
            ) : null}
            {showDeleteButton ? (
              <AssetIconButton
                danger
                label={t`Delete design system`}
                onClick={() => void onDelete?.()}
              >
                <Trash2 className="size-4" />
              </AssetIconButton>
            ) : null}
          </>
        }
        headerExtra={
          <>
            {displayTags.length > 0 ? (
              onSelectTag ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {displayTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onSelectTag(tag)}
                      className="rounded-full bg-muted/75 px-3 py-1 text-label font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              ) : (
                <AssetTagPills tags={displayTags} limit={3} />
              )
            ) : null}

            {descriptionText ? (
              <button
                type="button"
                onClick={() => setDescExpanded((prev) => !prev)}
                className="text-left"
              >
                <p
                  className={`text-body-sm leading-relaxed text-muted-foreground ${
                    descExpanded ? "" : "line-clamp-2"
                  }`}
                >
                  {descriptionText}
                </p>
              </button>
            ) : null}

            {quickSwatches.length > 0 ? (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1.5">
                  {quickSwatches.map((sw) => (
                    <button
                      key={sw.key}
                      type="button"
                      title={`${prettyTokenLabel(sw.key)} · ${sw.value}`}
                      aria-label={`${prettyTokenLabel(sw.key)} ${sw.value}`}
                      onClick={() => copyValue(`dot-${sw.key}`, sw.value)}
                      className="size-5 rounded-full border border-border/70 transition-transform duration-150 hover:scale-110"
                      style={{ background: sw.value }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab((cur) => (cur === "spec" ? "visual" : "spec"))}
                  className="text-caption font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {activeTab === "spec" ? t`Preview` : t`Tokens`}
                </button>
              </div>
            ) : null}
          </>
        }
        primaryAction={saveButton && useInChatButton ? undefined : (useInChatButton ?? saveButton)}
        secondaryActions={
          saveButton && useInChatButton ? (
            <>
              {saveButton}
              {useInChatButton}
            </>
          ) : undefined
        }
      >
        {loadingSimilar || similarItems.length > 0 ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-2 pb-2.5">
              <span className="text-body-sm font-medium text-foreground">
                {t`Similar aesthetics`}
              </span>
            </div>
            <div className="rk-scroll flex-1 overflow-y-auto pe-1 pb-5">
              {loadingSimilar && similarItems.length === 0 ? (
                <div className="flex items-center gap-2 py-4 text-caption text-muted-foreground">
                  <LoaderCircle className="size-3.5 animate-spin" />
                  <span>{t`Loading…`}</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {similarItems.map((sim) => (
                    <SimilarDesignSystemTile
                      key={sim.id}
                      item={sim}
                      onSelect={() => onSelectSimilar?.(sim.id, sim)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </LoomAssetPreviewModal>

      {/* Scrollable Fullscreen Overlay for Longpage / High-Res Visual Inspection */}
      {fullscreen && hasUsableVisual && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={cleanTitle}
              style={{ zIndex: "var(--z-popover, 70)" }}
              onClick={(e) => {
                if (e.target === e.currentTarget) setFullscreen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFullscreen(false);
              }}
              className="fixed inset-0 flex items-center justify-center bg-black/90 p-6 backdrop-blur-lg"
            >
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="fixed end-5 top-5 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3.5 py-1.5 text-label font-medium text-white backdrop-blur-md transition-colors hover:bg-black/75"
              >
                <Minimize2 className="size-3.5" />
                <span>{t`Exit fullscreen`}</span>
              </button>
              {isTallLongpage ? (
                <div className="rk-scroll h-full w-full max-w-5xl overflow-y-auto overscroll-contain rounded-2xl shadow-2xl">
                  <img
                    src={visualSrc}
                    alt={cleanTitle}
                    referrerPolicy="no-referrer"
                    className="block h-auto w-full"
                  />
                </div>
              ) : (
                <img
                  src={visualSrc}
                  alt={cleanTitle}
                  referrerPolicy="no-referrer"
                  className="max-h-[88vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
                />
              )}
              {canStepPrev ? (
                <button
                  type="button"
                  onClick={handleUnifiedPrev}
                  aria-label={safeFrameIndex > 0 ? t`Previous screen (←)` : t`Previous (←)`}
                  className="fixed start-5 top-1/2 z-20 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <ChevronLeft className="size-5" />
                </button>
              ) : null}
              {canStepNext ? (
                <button
                  type="button"
                  onClick={handleUnifiedNext}
                  aria-label={
                    safeFrameIndex < stageFrames.length - 1 ? t`Next screen (→)` : t`Next (→)`
                  }
                  className="fixed end-5 top-1/2 z-20 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <ChevronRight className="size-5" />
                </button>
              ) : null}
              {hasMultiFrame ? (
                <span className="fixed start-5 top-5 z-20 rounded-full border border-white/15 bg-black/55 px-3 py-1 font-mono text-label font-medium tabular-nums text-white/90 backdrop-blur-md">
                  {safeFrameIndex + 1} / {stageFrames.length}
                </span>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
