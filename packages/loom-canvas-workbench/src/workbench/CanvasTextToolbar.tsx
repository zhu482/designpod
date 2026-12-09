import React from 'react';
import styles from './CanvasTextToolbar.module.css';

/** Keep editing controls inside the canvas even when the card crosses its edges. */
export function CanvasTextToolbar({ container, children }: { container: HTMLElement; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const toolbar = ref.current;
    const canvas = container.closest('.xy-flow-host');
    if (!toolbar || !canvas) return;
    let rafId: number | null = null;
    let lastMaxWidth = '';
    let lastInset = '';
    const updateNow = () => {
      // Reset before measuring so repeated pan/resize events cannot accumulate offsets.
      toolbar.style.transform = '';
      const bounds = canvas.getBoundingClientRect();
      const rect = toolbar.getBoundingClientRect();
      const card = container.getBoundingClientRect();
      const zoom = card.width / container.offsetWidth || 1;
      const dx = Math.max(bounds.left + 8 - rect.left, Math.min(0, bounds.right - 8 - rect.right));
      const topEdge = bounds.top + 8;
      const bottomEdge = bounds.bottom - 8;
      const below = card.bottom + 8;
      // Flip below the card when its top toolbar would obscure the first line.
      const preferredTop = rect.top < topEdge && below + rect.height <= bottomEdge ? below : rect.top;
      const top = Math.max(topEdge, Math.min(preferredTop, bottomEdge - rect.height));
      const dy = top - rect.top;
      const overlapsBody = top < card.bottom && top + rect.height > card.top;
      const nextInset = overlapsBody ? `${Math.max(0, top + rect.height - card.top + 8) / zoom}px` : '0px';
      const nextMaxWidth = `${Math.max(0, bounds.width - 16) / zoom}px`;
      if (nextInset !== lastInset) {
        lastInset = nextInset;
        container.style.setProperty('--text-toolbar-inset', nextInset);
      }
      if (nextMaxWidth !== lastMaxWidth) {
        lastMaxWidth = nextMaxWidth;
        toolbar.style.maxWidth = nextMaxWidth;
      }
      toolbar.style.transform = `translate(${dx / zoom}px, ${dy / zoom}px)`;
    };
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateNow();
      });
    };
    updateNow();
    const resize = new ResizeObserver(scheduleUpdate);
    [canvas, container, toolbar].forEach(element => resize.observe(element));
    const movement = new MutationObserver(scheduleUpdate);
    for (const element of [container.closest('.react-flow__viewport'), container.closest('.react-flow__node')]) {
      if (element) movement.observe(element, { attributes: true, attributeFilter: ['style'] });
    }
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resize.disconnect();
      movement.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
      container.style.removeProperty('--text-toolbar-inset');
    };
  }, [container]);
  return <div ref={ref} className={`basic-text-floating-toolbar-host nodrag nopan nowheel ${styles.toolbar}`}>{children}</div>;
}
