import { NEWS_SOURCE_EMBLEMS } from "./loom-news-source-emblems";

interface SourceIconProps {
  readonly id: string;
  readonly name?: string;
  readonly mark?: string;
  readonly bg?: string;
  readonly fg?: string;
  readonly className?: string;
}

/**
 * Renders a bespoke 32x32-based brand emblem for each curated design/AI news source,
 * with a clean rounded monogram fallback for future custom sources.
 */
export function LoomNewsSourceIcon({
  id,
  name,
  mark,
  bg,
  fg,
  className = "size-8 shrink-0",
}: SourceIconProps) {
  const shapes = NEWS_SOURCE_EMBLEMS[id];
  if (shapes) {
    return (
      <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        {shapes.map((shape, idx) => {
          if (shape.kind === "rect") {
            return (
              <rect
                key={idx}
                x={shape.x}
                y={shape.y}
                width={shape.width}
                height={shape.height}
                rx={shape.rx}
                fill={shape.fill}
              />
            );
          }
          if (shape.kind === "circle") {
            return (
              <circle
                key={idx}
                cx={shape.cx}
                cy={shape.cy}
                r={shape.r}
                fill={shape.fill}
                stroke={shape.stroke}
                strokeWidth={shape.strokeWidth}
                strokeOpacity={shape.strokeOpacity}
              />
            );
          }
          if (shape.kind === "ellipse") {
            return (
              <ellipse
                key={idx}
                cx={shape.cx}
                cy={shape.cy}
                rx={shape.rx}
                ry={shape.ry}
                fill={shape.fill}
              />
            );
          }
          return (
            <path
              key={idx}
              d={shape.d}
              fill={shape.fill}
              stroke={shape.stroke}
              strokeWidth={shape.strokeWidth}
              strokeLinecap={shape.strokeLinecap}
              strokeLinejoin={shape.strokeLinejoin}
            />
          );
        })}
      </svg>
    );
  }

  const fallbackLabel = (mark || name || "?").slice(0, 2);
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-lg font-mono text-caption font-semibold ${className}`}
      style={{
        backgroundColor: bg || "var(--secondary)",
        color: fg || "var(--foreground)",
      }}
    >
      {fallbackLabel}
    </span>
  );
}
