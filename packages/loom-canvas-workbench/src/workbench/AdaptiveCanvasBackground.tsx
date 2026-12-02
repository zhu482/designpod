import React from 'react';
import { Background, BackgroundVariant, useStore } from '@xyflow/react';
import { canvasBackgroundMetrics } from './canvas-background';
import { useCanvasIdleWork } from '../platform/canvas-idle-work';

/** Subscribe only this decoration to settled zoom so active pinch-zoom never rebuilds SVG patterns per frame. */
export function AdaptiveCanvasBackground({ pattern }: { pattern: 'dots' | 'grid' }) {
  const idleWork = useCanvasIdleWork();
  const liveZoom = useStore(state => Math.round(state.transform[2] * 25) / 25);
  const [settledZoom, setSettledZoom] = React.useState(liveZoom);

  React.useEffect(() => {
    if (liveZoom === settledZoom) return;
    return idleWork.schedule(() => setSettledZoom(liveZoom), 90);
  }, [idleWork, liveZoom, settledZoom]);

  const { layers, dotSize, lineWidth } = canvasBackgroundMetrics(settledZoom);
  const dots = pattern === 'dots';
  return <>{layers.map(layer => <Background
    key={layer.level}
    id={`adaptive-${pattern}-${layer.level}`}
    variant={dots ? BackgroundVariant.Dots : BackgroundVariant.Lines}
    gap={layer.gap}
    size={dotSize}
    lineWidth={lineWidth}
    // Explicit offsets align both levels with the same world origin.
    offset={dots ? dotSize / 2 : layer.gap / 2}
    color={dots
      ? 'color-mix(in srgb, var(--text-primary) 18%, transparent)'
      : 'color-mix(in srgb, var(--text-primary) 8%, transparent)'}
    bgColor="transparent"
    style={{ opacity: layer.opacity, pointerEvents: 'none' }}
    className="xy-background"
  />)}</>;
}
