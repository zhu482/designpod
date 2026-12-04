const EDITABLE_INPUT_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

const FREE_SCROLL_OUTSIDE_NODE_SELECTOR =
  'textarea, [contenteditable]:not([contenteditable="false"]), [data-canvas-wheel-capture="always"]';

function isScrollableOverflow(value: string): boolean {
  return value === "auto" || value === "scroll";
}

function elementCanConsumeWheel(el: Element, dx: number, dy: number): boolean {
  const style = window.getComputedStyle(el);
  const allowY = isScrollableOverflow(style.overflowY);
  const allowX = isScrollableOverflow(style.overflowX);
  if (!allowY && !allowX) return false;

  const overflowsY = allowY && el.scrollHeight > el.clientHeight + 1;
  const overflowsX = allowX && el.scrollWidth > el.clientWidth + 1;

  // Trap vertical wheel across the full scroll range (including top/bottom bounds)
  // so hitting the end of a selected card never flings the infinite canvas away.
  if (overflowsY && Math.abs(dy) >= Math.abs(dx)) {
    return true;
  }
  if (overflowsX && Math.abs(dx) > Math.abs(dy)) {
    return true;
  }
  return false;
}

/**
 * Unified canvas wheel scroll contract across all canvas cards:
 * - Unselected cards (without an actively focused editor) NEVER hijack wheel/trackpad gestures.
 * - Selected cards (or cards with an actively focused text input) automatically delegate wheel
 *   scrolling to any genuinely overflowing scroll container inside that card, or any element
 *   explicitly opting in via `data-canvas-wheel-capture="selected"` (e.g. live browser stage).
 * - Short non-overflowing cards still fall through to canvas panning without creating dead zones.
 */
export function canInnerCanvasElementScroll(
  root: Element,
  target: Element,
  dx: number,
  dy: number,
): boolean {
  if (root.classList.contains("is-space-panning")) return false;

  const nodeEl = target.closest(".react-flow__node");
  if (nodeEl && root.contains(nodeEl)) {
    const isSelected = nodeEl.classList.contains("selected");
    const activeEl = typeof document !== "undefined" ? document.activeElement : null;
    const isEditingInside = Boolean(
      activeEl &&
        activeEl !== document.body &&
        nodeEl.contains(activeEl) &&
        target.closest(EDITABLE_INPUT_SELECTOR),
    );
    if (!isSelected && !isEditingInside) {
      return false;
    }

    let cursor: Element | null = target;
    while (cursor && cursor !== nodeEl) {
      if (isSelected && cursor.matches('[data-canvas-wheel-capture="selected"]')) {
        return true;
      }
      if (elementCanConsumeWheel(cursor, dx, dy)) {
        return true;
      }
      cursor = cursor.parentElement;
    }
    return false;
  }

  let cursor: Element | null = target;
  while (cursor && cursor !== root) {
    if (cursor.matches(FREE_SCROLL_OUTSIDE_NODE_SELECTOR)) {
      if (cursor.matches('[data-canvas-wheel-capture="always"]')) return true;
      if (elementCanConsumeWheel(cursor, dx, dy)) return true;
    }
    cursor = cursor.parentElement;
  }
  return false;
}
