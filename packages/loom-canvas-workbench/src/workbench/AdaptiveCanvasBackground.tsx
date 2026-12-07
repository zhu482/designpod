import React from 'react';
import { useStoreApi } from '@xyflow/react';
import { canvasBackgroundMetrics } from './canvas-background';
import { useCanvasIdleWork } from '../platform/canvas-idle-work';

function positiveMod(value: number, period: number): number {
  if (!Number.isFinite(period) || period <= 0) return 0;
  return ((value % period) + period) % period;
}

/**
 * Pure GPU-composited adaptive dot/grid background.
 * - Subscribes React only to quantized settled zoom (never x/y pan frames).
 * - Syncs pan offsets imperatively via `translate3d(x % gap, y % gap, 0)` on two
 *   oversized CSS tile layers (zero SVG `<pattern>` DOM mutations, zero React re-renders).
 * - Exposes `data-bg-gap` on each layer so pure-GPU wheel pan/zoom can lockstep the grid at 120fps.
 */
export function AdaptiveCanvasBackground({ pattern }: { pattern: 'dots' | 'grid' }) {
  const idleWork = useCanvasIdleWork();
  const storeApi = useStoreApi();
  const [settledZoom, setSettledZoom] = React.useState(
    () => Math.round(storeApi.getState().transform[2] * 25) / 25,
  );
  const layerRefs = React.useRef<Array<HTMLDivElement | null>>([]);

  // Subscribe imperatively to zoom quantization and defer React re-render until
  // zoom settles — zero React re-renders during active pinch/wheel zoom gestures.
  React.useEffect(() => {
    let lastQuantized = Math.round(storeApi.getState().transform[2] * 25) / 25;
    let cancelIdle: (() => void) | undefined;
    const unsub = storeApi.subscribe((state) => {
      const nextQuantized = Math.round(state.transform[2] * 25) / 25;
      if (nextQuantized === lastQuantized) return;
      lastQuantized = nextQuantized;
      cancelIdle?.();
      cancelIdle = idleWork.schedule(() => setSettledZoom(nextQuantized), 90);
    });
    return () => {
      cancelIdle?.();
      unsub();
    };
  }, [idleWork, storeApi]);

  const metrics = React.useMemo(() => canvasBackgroundMetrics(settledZoom), [settledZoom]);
  const dots = pattern === 'dots';

  React.useEffect(() => {
    const syncTransform = (tx: number, ty: number) => {
      for (let i = 0; i < metrics.layers.length; i += 1) {
        const el = layerRefs.current[i];
        if (!el) continue;
        const screenGap = metrics.layers[i]!.gap * metrics.zoom;
        const ox = positiveMod(tx, screenGap);
        const oy = positiveMod(ty, screenGap);
        el.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0)`;
      }
    };

    const [tx, ty] = storeApi.getState().transform;
    syncTransform(tx, ty);

    let lastX = tx;
    let lastY = ty;
    return storeApi.subscribe((state) => {
      const [nx, ny] = state.transform;
      if (nx === lastX && ny === lastY) return;
      lastX = nx;
      lastY = ny;
      syncTransform(nx, ny);
    });
  }, [metrics, storeApi]);

  const color = dots
    ? 'color-mix(in srgb, var(--text-primary) 18%, transparent)'
    : 'color-mix(in srgb, var(--text-primary) 8%, transparent)';

  return (
    <div
      className="xy-background"
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: 0,
        contain: 'strict',
      }}
    >
      {metrics.layers.map((layer, index) => {
        const screenGap = Math.max(8, layer.gap * metrics.zoom);
        const dotRadius = Math.max(0.65, (metrics.dotSize * metrics.zoom) / 2);
        const bgImage = dots
          ? `radial-gradient(circle at ${dotRadius}px ${dotRadius}px, ${color} ${dotRadius}px, transparent ${dotRadius + 0.35}px)`
          : `linear-gradient(to right, ${color} ${metrics.lineWidth}px, transparent ${metrics.lineWidth}px), linear-gradient(to bottom, ${color} ${metrics.lineWidth}px, transparent ${metrics.lineWidth}px)`;
        return (
          <div
            key={layer.level}
            ref={(el) => {
              layerRefs.current[index] = el;
            }}
            className="xy-background-layer"
            data-bg-gap={screenGap.toFixed(3)}
            style={{
              position: 'absolute',
              inset: -96,
              opacity: layer.opacity,
              backgroundImage: bgImage,
              backgroundSize: `${screenGap}px ${screenGap}px`,
              backgroundRepeat: 'repeat',
              willChange: 'transform',
              pointerEvents: 'none',
            }}
          />
        );
      })}
    </div>
  );
}
