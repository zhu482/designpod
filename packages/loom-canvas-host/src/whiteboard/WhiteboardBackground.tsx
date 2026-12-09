import type { Viewport } from "@plait/core";
import React from "react";

export type WhiteboardBgPattern = "dots" | "grid" | "none";
export type WhiteboardBgTone = "pure" | "default" | "warm-gray" | "cool-gray";

export interface WhiteboardAppearance {
  background: WhiteboardBgPattern;
  tone: WhiteboardBgTone;
}

const APPEARANCE_STORAGE_KEY = "loom:whiteboard:appearance:v1";

const DEFAULT_APPEARANCE: WhiteboardAppearance = {
  background: "dots",
  tone: "pure",
};

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const BASE_GAP = 24;
const MIN_SCREEN_GAP = 14;
const DOT_DIAMETER = 1.6;

/**
 * Pure power-of-two adaptive background metrics matching ODB main canvas
 * (`packages/loom-canvas-workbench/src/workbench/canvas-background.ts`).
 * Smoothly crossfades fine and coarse grids across zoom levels without popping.
 */
function computeWhiteboardBackgroundMetrics(requestedZoom: number) {
  const zoom =
    Number.isFinite(requestedZoom) && requestedZoom > 0
      ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, requestedZoom))
      : 1;
  const level = Math.floor(Math.log2((MIN_SCREEN_GAP * 2) / (BASE_GAP * zoom)));
  const gap = BASE_GAP * 2 ** level;
  const progress = Math.min(1, Math.max(0, (gap * zoom - MIN_SCREEN_GAP) / MIN_SCREEN_GAP));
  const fineOpacity = progress * progress * (3 - 2 * progress);
  return {
    zoom,
    dotSize: DOT_DIAMETER / zoom,
    lineWidth: 0.75,
    layers: [
      { level, gap, opacity: fineOpacity },
      { level: level + 1, gap: gap * 2, opacity: 1 - fineOpacity },
    ],
  };
}

function positiveMod(value: number, period: number): number {
  if (!Number.isFinite(period) || period <= 0) return 0;
  return ((value % period) + period) % period;
}

export function loadWhiteboardAppearance(): WhiteboardAppearance {
  try {
    if (typeof window === "undefined" || !window.localStorage) return DEFAULT_APPEARANCE;
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<WhiteboardAppearance>;
    const background: WhiteboardBgPattern =
      parsed.background === "dots" || parsed.background === "grid" || parsed.background === "none"
        ? parsed.background
        : DEFAULT_APPEARANCE.background;
    const tone: WhiteboardBgTone =
      parsed.tone === "pure" ||
      parsed.tone === "default" ||
      parsed.tone === "warm-gray" ||
      parsed.tone === "cool-gray"
        ? parsed.tone
        : DEFAULT_APPEARANCE.tone;
    return { background, tone };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveWhiteboardAppearance(appearance: WhiteboardAppearance): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
    }
  } catch {
    // ignore storage quota / privacy errors
  }
}

export function resolveWhiteboardCanvasFill(tone: WhiteboardBgTone, isDark: boolean): string {
  if (isDark) {
    switch (tone) {
      case "pure":
        return "#121316";
      case "warm-gray":
        return "#1a1815";
      case "cool-gray":
        return "#14171c";
      default:
        return "#16171b";
    }
  }
  switch (tone) {
    case "pure":
      return "#ffffff";
    case "warm-gray":
      return "#f7f5f0";
    case "cool-gray":
      return "#f2f4f7";
    default:
      return "#f5f5f7";
  }
}

export interface WhiteboardBackgroundHandle {
  syncViewport: (viewport: Viewport) => void;
  syncScrollDelta: (scrollLeft: number, scrollTop: number, zoom: number) => void;
}

export interface WhiteboardBackgroundProps {
  pattern: WhiteboardBgPattern;
  tone: WhiteboardBgTone;
  isDark: boolean;
  initialViewport?: Viewport | undefined;
}

/**
 * Pure GPU-composited adaptive dot/grid background for the Plait whiteboard.
 * Mirrors ODB main canvas's `AdaptiveCanvasBackground`:
 * - Zero React re-renders during active pan or zoom frames.
 * - Imperatively locksteps `translate3d` tile offsets on viewport / scroll updates.
 * - Only re-quantizes tile zoom layers once zoom settles (90ms debounce).
 */
export const WhiteboardBackground = React.forwardRef<
  WhiteboardBackgroundHandle,
  WhiteboardBackgroundProps
>(function WhiteboardBackground({ pattern, tone, isDark, initialViewport }, ref) {
  const initialZoom = initialViewport?.zoom ?? 1;
  const [settledZoom, setSettledZoom] = React.useState(() => Math.round(initialZoom * 25) / 25);
  const layerRefs = React.useRef<Array<HTMLDivElement | null>>([]);
  const viewportRef = React.useRef<{ ox: number; oy: number; zoom: number }>({
    ox: initialViewport?.origination?.[0] ?? 0,
    oy: initialViewport?.origination?.[1] ?? 0,
    zoom: initialZoom,
  });
  const lastQuantizedRef = React.useRef(Math.round(initialZoom * 25) / 25);
  const settleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const metrics = React.useMemo(
    () => computeWhiteboardBackgroundMetrics(settledZoom),
    [settledZoom],
  );

  const applyTransform = React.useCallback(
    (tx: number, ty: number) => {
      for (let i = 0; i < metrics.layers.length; i += 1) {
        const el = layerRefs.current[i];
        if (!el) continue;
        const screenGap = Math.max(8, metrics.layers[i]!.gap * metrics.zoom);
        const offsetX = positiveMod(tx, screenGap);
        const offsetY = positiveMod(ty, screenGap);
        el.style.transform = `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0)`;
      }
    },
    [metrics],
  );

  React.useEffect(() => {
    const { ox, oy, zoom } = viewportRef.current;
    applyTransform(-ox * zoom, -oy * zoom);
  }, [applyTransform]);

  React.useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  React.useImperativeHandle(
    ref,
    () => ({
      syncViewport: (vp: Viewport) => {
        const zoom = Number.isFinite(vp.zoom) && vp.zoom > 0 ? vp.zoom : 1;
        const ox = vp.origination?.[0] ?? 0;
        const oy = vp.origination?.[1] ?? 0;
        viewportRef.current = { ox, oy, zoom };
        applyTransform(-ox * zoom, -oy * zoom);

        const quantized = Math.round(zoom * 25) / 25;
        if (quantized !== lastQuantizedRef.current) {
          lastQuantizedRef.current = quantized;
          if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
          settleTimerRef.current = setTimeout(() => {
            settleTimerRef.current = null;
            setSettledZoom(quantized);
          }, 90);
        }
      },
      syncScrollDelta: (scrollLeft: number, scrollTop: number, zoom: number) => {
        const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : viewportRef.current.zoom;
        applyTransform(-scrollLeft, -scrollTop);
        if (safeZoom !== viewportRef.current.zoom) {
          viewportRef.current.zoom = safeZoom;
        }
      },
    }),
    [applyTransform],
  );

  if (pattern === "none") return null;

  const isDots = pattern === "dots";
  const patternColor = isDark
    ? isDots
      ? "rgba(245, 245, 247, 0.13)"
      : "rgba(245, 245, 247, 0.06)"
    : isDots
      ? tone === "pure"
        ? "rgba(142, 146, 155, 0.24)"
        : "rgba(142, 146, 155, 0.30)"
      : "rgba(20, 21, 24, 0.055)";

  return (
    <div className="loom-wb-bg" aria-hidden="true">
      {metrics.layers.map((layer, index) => {
        const screenGap = Math.max(8, layer.gap * metrics.zoom);
        const dotRadius = Math.max(0.75, (metrics.dotSize * metrics.zoom) / 2);
        const bgImage = isDots
          ? `radial-gradient(circle at ${dotRadius}px ${dotRadius}px, ${patternColor} ${dotRadius}px, transparent ${dotRadius + 0.35}px)`
          : `linear-gradient(to right, ${patternColor} ${metrics.lineWidth}px, transparent ${metrics.lineWidth}px), linear-gradient(to bottom, ${patternColor} ${metrics.lineWidth}px, transparent ${metrics.lineWidth}px)`;
        return (
          <div
            key={layer.level}
            ref={(el) => {
              layerRefs.current[index] = el;
            }}
            className="loom-wb-bg-layer"
            data-bg-gap={screenGap.toFixed(3)}
            style={{
              opacity: layer.opacity,
              backgroundImage: bgImage,
              backgroundSize: `${screenGap}px ${screenGap}px`,
            }}
          />
        );
      })}
    </div>
  );
});
