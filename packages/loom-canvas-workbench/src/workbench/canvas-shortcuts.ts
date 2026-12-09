import type { CanvasNodeBox } from "./canvas-power-ops";

const BLOCKED_CONTAINER_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-testid="user-settings"]',
  ".clip-canvas-node",
  ".composer-editor-surface",
  ".rk-chat-composer",
  ".rk-loom-detail-pane",
  ".loom-doc-editor-root",
].join(", ");

/** Returns true when a canvas host/root element is actually visible in the viewport. */
export function isCanvasElementVisible(el: HTMLElement | null): el is HTMLElement {
  if (!el || el.offsetParent === null) return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  return getComputedStyle(el).visibility !== "hidden";
}

/** Returns true when a keyboard event originates from text entry or a blocking overlay. */
export function isCanvasShortcutBlockedElement(
  target: EventTarget | null,
  inputSelector: string,
): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { closest?: (selector: string) => unknown };
  if (typeof el.closest !== "function") return false;
  return Boolean(el.closest(inputSelector) || el.closest(BLOCKED_CONTAINER_SELECTOR));
}

/** Sorts canvas cards top-to-bottom (48px row band), then left-to-right. */
export function sortNodesSpatially(boxes: readonly CanvasNodeBox[]): CanvasNodeBox[] {
  return [...boxes].sort((a, b) => {
    const rowDiff = Math.round(a.y / 48) - Math.round(b.y / 48);
    if (rowDiff !== 0) return rowDiff;
    if (a.x !== b.x) return a.x - b.x;
    return a.y - b.y;
  });
}

/** Picks the next or previous selectable node ID in spatial reading order. */
export function getNextCycledNodeId(
  boxes: readonly CanvasNodeBox[],
  selectedIds: readonly string[],
  direction: 1 | -1,
): string | null {
  if (boxes.length === 0) return null;
  const ordered = sortNodesSpatially(boxes);
  if (selectedIds.length === 0) {
    return (direction === 1 ? ordered[0] : ordered[ordered.length - 1])?.id ?? null;
  }
  const activeId = selectedIds[0];
  const idx = ordered.findIndex((item) => item.id === activeId);
  if (idx < 0) {
    return ordered[0]?.id ?? null;
  }
  const nextIdx = (idx + direction + ordered.length) % ordered.length;
  return ordered[nextIdx]?.id ?? null;
}

/** Computes clean positive z-indices for non-group cards on Bring to Front (`]`) or Send to Back (`[`). */
export function computeLayeredZIndices(
  nodes: readonly { id: string; zIndex?: number | undefined; isGroup?: boolean | undefined }[],
  selectedIds: ReadonlySet<string>,
  direction: "front" | "back",
): Record<string, number> {
  const result: Record<string, number> = {};
  const movable = nodes.filter((node) => !node.isGroup);
  if (movable.length === 0) return result;

  const sorted = [...movable].sort((a, b) => (a.zIndex ?? 1) - (b.zIndex ?? 1));
  const selectedList = sorted.filter((node) => selectedIds.has(node.id));
  const unselectedList = sorted.filter((node) => !selectedIds.has(node.id));
  const ordered =
    direction === "front"
      ? [...unselectedList, ...selectedList]
      : [...selectedList, ...unselectedList];

  ordered.forEach((node, index) => {
    result[node.id] = index + 1;
  });
  return result;
}

/** Trims, drops empty IDs, and deduplicates while preserving insertion order. */
export function normalizeNodeIdList(nodeIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of nodeIds) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** Resolves pending multi-node activation IDs against the latest desired node set. */
export function resolvePendingActivationIds(
  pendingIds: readonly string[] | null,
  desiredIds: ReadonlySet<string>,
): { matchedIds: string[]; remainingPending: string[] | null } {
  if (!pendingIds || pendingIds.length === 0) {
    return { matchedIds: [], remainingPending: null };
  }
  const matchedIds = pendingIds.filter((id) => desiredIds.has(id));
  if (matchedIds.length === 0) {
    return { matchedIds: [], remainingPending: [...pendingIds] };
  }
  return { matchedIds, remainingPending: null };
}

/** Collects newly restored top-level visible cards after an undo/redo history step. */
export function collectRestoredNodeIds(
  desiredNodes: readonly {
    id: string;
    parentId?: string | null;
    type?: string;
    hidden?: boolean;
  }[],
  previousIds: ReadonlySet<string>,
): string[] {
  const restored: string[] = [];
  for (const node of desiredNodes) {
    if (previousIds.has(node.id)) continue;
    if (node.parentId || node.type === "promptCard" || node.hidden) continue;
    restored.push(node.id);
  }
  return restored;
}

/** Splits selected nodes into deletable unlocked items and reports when locks block all deletion. */
export function partitionDeletableNodes<
  T extends { id: string; type?: string; deletable?: boolean },
>(
  selected: readonly T[],
  lockedIds: ReadonlySet<string>,
  isDeletable: (node: T) => boolean,
): { toDelete: T[]; blockedByLock: boolean } {
  const unlocked = selected.filter((node) => !lockedIds.has(node.id));
  const toDelete = unlocked.filter(isDeletable);
  const blockedByLock = toDelete.length === 0 && selected.some((node) => lockedIds.has(node.id));
  return { toDelete, blockedByLock };
}
