import type { CSSProperties } from "react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { resolveAmbientPlaceholderStyle, trackPriorityImageLoad } from "./inspiration-prefetch";

export type InspirationSkeletonVariant =
  | "visual"
  | "web"
  | "mobile"
  | "design-system"
  | "news"
  | "similar";

const VISUAL_RATIOS = ["3 / 4", "4 / 5", "1 / 1", "4 / 3", "2 / 3", "5 / 6", "3 / 4", "5 / 4"];
const SIMILAR_RATIOS = ["3 / 4", "1 / 1", "4 / 5", "4 / 3", "3 / 4", "5 / 6"];
const NEWS_RATIOS = ["16 / 10", "4 / 3", "16 / 9", "4 / 3"];

function pickSkeletonRatio(variant: InspirationSkeletonVariant, seed: number): string {
  if (variant === "mobile") return "9 / 16";
  if (variant === "web" || variant === "design-system") return "16 / 10";
  if (variant === "news") return NEWS_RATIOS[seed % NEWS_RATIOS.length] ?? "16 / 10";
  if (variant === "similar") return SIMILAR_RATIOS[seed % SIMILAR_RATIOS.length] ?? "3 / 4";
  return VISUAL_RATIOS[seed % VISUAL_RATIOS.length] ?? "3 / 4";
}

/**
 * Ultra-thin 2px indeterminate shimmer bar anchored to the top of a scrollable gallery
 * while filter/sort changes fetch in the background (keeping prior cards visible).
 * Uses zero-layout-footprint absolute positioning inside a `relative` container so toggling
 * active state never shifts cards vertically.
 */
export const InspirationTopProgressBar = memo(function InspirationTopProgressBar({
  active,
}: {
  readonly active: boolean;
}) {
  if (!active) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-muted/40"
    >
      <div className="loom-insp-progress-runner h-full w-2/5 rounded-full bg-foreground/45" />
    </div>
  );
});

/**
 * Full-area isomorphic masonry/grid skeleton for initial online gallery loads.
 * Renders a screen-reader label when provided so accessibility tools and existing
 * loading assertions remain intact without visual spinner clutter.
 */
export const InspirationMasonrySkeleton = memo(function InspirationMasonrySkeleton({
  variant,
  columns = 4,
  itemsPerColumn = 3,
  srLabel,
  className,
}: {
  readonly variant: InspirationSkeletonVariant;
  readonly columns?: number;
  readonly itemsPerColumn?: number;
  readonly srLabel?: string;
  readonly className?: string;
}) {
  const showFooter = variant === "web" || variant === "mobile" || variant === "design-system";
  const showNewsLines = variant === "news";

  if (variant === "design-system") {
    const count = Math.max(8, columns * itemsPerColumn);
    return (
      <div role="status" aria-busy="true" className={`@container ${className ?? ""}`}>
        {srLabel ? <span className="sr-only">{srLabel}</span> : null}
        <div className="grid grid-cols-1 gap-x-4 gap-y-5 @min-[580px]:grid-cols-2 @min-[840px]:grid-cols-3 @min-[1340px]:grid-cols-4">
          {Array.from({ length: count }).map((_, idx) => (
            <div key={idx} className="flex min-w-0 flex-col">
              <div
                className="loom-insp-shimmer w-full rounded-2xl border border-border/60 bg-muted/90"
                style={{ aspectRatio: "16 / 10" }}
              />
              <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                <div className="loom-insp-shimmer h-3.5 w-2/5 rounded-full bg-muted" />
                <div className="flex items-center gap-1">
                  <span className="size-2 rounded-full bg-muted-foreground/25" />
                  <span className="size-2 rounded-full bg-muted-foreground/20" />
                  <span className="size-2 rounded-full bg-muted-foreground/15" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const gapClass = variant === "visual" ? "gap-3" : variant === "similar" ? "gap-2.5" : "gap-4";
  const radiusClass = variant === "visual" || variant === "similar" ? "rounded-xl" : "rounded-2xl";
  const colCount = Math.max(1, columns);

  return (
    <div
      role="status"
      aria-busy="true"
      className={`flex items-start ${gapClass} ${className ?? ""}`}
    >
      {srLabel ? <span className="sr-only">{srLabel}</span> : null}
      {Array.from({ length: colCount }).map((_, colIdx) => (
        <div key={colIdx} className={`flex min-w-0 flex-1 flex-col ${gapClass}`}>
          {Array.from({ length: itemsPerColumn }).map((__, rowIdx) => {
            const seed = colIdx * 5 + rowIdx * 3;
            const ratio = pickSkeletonRatio(variant, seed);
            return (
              <div key={rowIdx} className="flex min-w-0 flex-col">
                <div
                  className={`loom-insp-shimmer w-full border border-border/55 bg-muted/90 ${radiusClass}`}
                  style={{ aspectRatio: ratio }}
                />
                {showFooter ? (
                  <div className="mt-2 flex items-center justify-between gap-2 px-1">
                    <div className="loom-insp-shimmer h-3.5 w-3/5 rounded-full bg-muted" />
                    <div className="loom-insp-shimmer h-3 w-12 rounded-full bg-muted/85" />
                  </div>
                ) : null}
                {showNewsLines ? (
                  <div className="mt-2.5 flex flex-col gap-2 px-1">
                    <div className="loom-insp-shimmer h-3.5 w-4/5 rounded-full bg-muted/70" />
                    <div className="loom-insp-shimmer h-3 w-3/5 rounded-full bg-muted/50" />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
});

/**
 * Appends 1-2 staggered skeleton cards seamlessly onto the tail of each masonry column
 * when a fast scroller catches up to background prefetching.
 */
export const InspirationColumnTailSkeletons = memo(function InspirationColumnTailSkeletons({
  variant,
  columnIndex,
  count = 1,
}: {
  readonly variant: "visual" | "web" | "mobile";
  readonly columnIndex: number;
  readonly count?: number;
}) {
  const showFooter = variant === "web" || variant === "mobile";
  const radiusClass = variant === "visual" ? "rounded-xl" : "rounded-2xl";

  return (
    <>
      {Array.from({ length: count }).map((_, rowIdx) => {
        const ratio = pickSkeletonRatio(variant, columnIndex * 3 + rowIdx + 1);
        return (
          <div
            key={`tail-${columnIndex}-${rowIdx}`}
            aria-hidden="true"
            className="flex min-w-0 flex-col"
          >
            <div
              className={`loom-insp-shimmer w-full border border-border/35 bg-muted/55 ${radiusClass}`}
              style={{ aspectRatio: ratio }}
            />
            {showFooter ? (
              <div className="mt-2 flex items-center justify-between gap-2 px-1">
                <div className="loom-insp-shimmer h-3.5 w-1/2 rounded-full bg-muted/65" />
                <div className="loom-insp-shimmer h-3 w-10 rounded-full bg-muted/50" />
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
});

/**
 * Computes the exact number of trailing skeleton cards for a CSS Grid so the bottom edge
 * always lands on a clean full row (never dangling 3+1 orphan blocks).
 */
export function computeAlignedGridTailCount(itemCount: number, columns: number): number {
  const cols = Math.max(1, Math.floor(columns));
  const rem = Math.max(0, itemCount) % cols;
  return rem === 0 ? cols : cols - rem;
}

/**
 * Column-aligned trailing skeletons for CSS Grid inspiration galleries (e.g. Design Systems).
 */
export const InspirationGridTailSkeletons = memo(function InspirationGridTailSkeletons({
  itemCount,
  columns,
  aspectClass = "aspect-[16/10]",
}: {
  readonly itemCount: number;
  readonly columns: number;
  readonly aspectClass?: string;
}) {
  const count = computeAlignedGridTailCount(itemCount, columns);
  return (
    <>
      {Array.from({ length: count }, (_, idx) => (
        <div key={`grid-tail-${idx}`} aria-hidden="true" className="flex min-w-0 flex-col">
          <div
            className={`loom-insp-shimmer ${aspectClass} w-full rounded-2xl border border-border/35 bg-muted/40`}
          />
          <div className="mt-2 flex items-center justify-between gap-2 px-1">
            <div className="loom-insp-shimmer h-3.5 w-2/3 rounded-full bg-muted/50" />
            <div className="flex items-center gap-1">
              <span className="size-2 rounded-full bg-muted/60" />
              <span className="size-2 rounded-full bg-muted/60" />
            </div>
          </div>
        </div>
      ))}
    </>
  );
});

/**
 * Progressive gallery image with dominant-color ambient underlay, subtle mist shimmer,
 * automatic CDN-to-proxy fallback, first-fold priority gating, and zero-flash cached display.
 */
export const ProgressiveGalleryImage = memo(function ProgressiveGalleryImage({
  primarySrc,
  fallbackSrc,
  alt,
  colorHint,
  hueHint,
  eager = false,
  trackPriority = false,
  className = "block size-full object-cover",
  containerClassName = "relative size-full overflow-hidden bg-muted/45",
  containerStyle,
  onBroken,
  onLoaded,
}: {
  readonly primarySrc: string;
  readonly fallbackSrc?: string;
  readonly alt: string;
  readonly colorHint?: string | null;
  readonly hueHint?: string | null;
  readonly eager?: boolean;
  readonly trackPriority?: boolean;
  readonly className?: string;
  readonly containerClassName?: string;
  readonly containerStyle?: CSSProperties;
  readonly onBroken?: () => void;
  readonly onLoaded?: () => void;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const priorityReleaseRef = useRef<(() => void) | null>(null);
  const activeSrc = useFallback && fallbackSrc ? fallbackSrc : primarySrc;

  useLayoutEffect(() => {
    setUseFallback(false);
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [primarySrc]);

  useEffect(() => {
    if (!trackPriority || !activeSrc) return;
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) return;
    const release = trackPriorityImageLoad();
    priorityReleaseRef.current = release;
    return () => {
      release();
      if (priorityReleaseRef.current === release) {
        priorityReleaseRef.current = null;
      }
    };
  }, [activeSrc, trackPriority]);

  const releasePriority = () => {
    priorityReleaseRef.current?.();
    priorityReleaseRef.current = null;
  };

  const ambientStyle = resolveAmbientPlaceholderStyle(colorHint, hueHint);
  const mergedStyle: CSSProperties | undefined =
    ambientStyle || containerStyle ? { ...ambientStyle, ...containerStyle } : undefined;

  return (
    <div style={mergedStyle} className={containerClassName}>
      {!loaded ? (
        <div
          aria-hidden="true"
          className="loom-insp-shimmer pointer-events-none absolute inset-0 opacity-75"
        />
      ) : null}
      <img
        ref={imgRef}
        src={activeSrc}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        decoding={eager ? "sync" : "async"}
        fetchPriority={eager ? "high" : "low"}
        referrerPolicy="no-referrer"
        onLoad={() => {
          releasePriority();
          setLoaded(true);
          onLoaded?.();
        }}
        onError={() => {
          if (!useFallback && fallbackSrc && fallbackSrc !== primarySrc) {
            setUseFallback(true);
            return;
          }
          releasePriority();
          setLoaded(true);
          onBroken?.();
        }}
        className={`${className} transition-all duration-200 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
});
