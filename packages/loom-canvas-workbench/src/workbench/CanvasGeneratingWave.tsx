"use client";

export type CanvasGeneratingWaveVariant = "create" | "revise";

export interface CanvasGeneratingWaveProps {
  /**
   * - `create`: 0 -> 1 full-card pastel rainbow light wave.
   * - `revise`: 1 -> N clockwise rainbow light wave overlaid on top of existing content.
   */
  variant: CanvasGeneratingWaveVariant;
  /** Accessible status announcement for screen readers (not shown visually on the wave). */
  label?: string;
  className?: string;
}

/**
 * Unified Stitch-inspired iridescent generating surface shared across all canvas cards.
 */
export function CanvasGeneratingWave({
  variant,
  label,
  className = "",
}: CanvasGeneratingWaveProps) {
  const rootClassName = className
    ? `canvas-generating-wave ${className}`
    : "canvas-generating-wave";

  return (
    <div
      className={rootClassName}
      data-wave-variant={variant}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {variant === "create" ? (
        <>
          <span className="canvas-wave-create-ribbon" aria-hidden="true" />
          <span className="canvas-wave-create-sheen" aria-hidden="true" />
          <span className="canvas-wave-revise-rim" aria-hidden="true">
            <span className="canvas-wave-revise-rim-rotor" />
          </span>
        </>
      ) : (
        <>
          <span className="canvas-wave-revise-glow-clip" aria-hidden="true">
            <span className="canvas-wave-revise-glow-blur">
              <span className="canvas-wave-revise-glow-ring">
                <span className="canvas-wave-revise-rotor" />
              </span>
            </span>
          </span>
          <span className="canvas-wave-revise-rim" aria-hidden="true">
            <span className="canvas-wave-revise-rim-rotor" />
          </span>
        </>
      )}
      {label ? <span className="canvas-generating-wave-sr">{label}</span> : null}
    </div>
  );
}
