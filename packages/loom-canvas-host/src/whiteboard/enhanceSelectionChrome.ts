import { isRotating, ROTATE_HANDLE_DISTANCE_TO_ELEMENT, ROTATE_HANDLE_SIZE } from "@plait/common";
import type { PlaitBoard, PlaitElement, PlaitOptionsBoard } from "@plait/core";
import {
  getRectangleByElements,
  getSelectedElements,
  getSelectionAngle,
  isMainPointer,
  isSelectionMoving,
  PlaitBoard as PlaitBoardUtil,
  RESIZE_HANDLE_CLASS_NAME,
  RectangleClient,
  ROTATE_HANDLE_CLASS_NAME,
  rotatePoints,
  SELECTION_RECTANGLE_BOUNDING_CLASS_NAME,
  SELECTION_RECTANGLE_CLASS_NAME,
  setAngleForG,
  temporaryDisableSelection,
  toActivePoint,
  toActiveRectangleFromViewBoxRectangle,
} from "@plait/core";
import { PlaitDrawElement } from "@plait/draw";

const SVG_NS = "http://www.w3.org/2000/svg";
const ANGLE_BADGE_CLASS = "loom-wb-rotate-angle-badge";
const ROTATE_HOVER_CLASS = "loom-wb-rotate-hover";
const MULTI_SELECT_PADDING = 5;
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [data-composer-input="true"], [data-testid="composer-bar"]';

function isEditableElement(node: unknown): node is HTMLElement {
  if (!(node instanceof HTMLElement)) return false;
  const tag = node.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (node.isContentEditable) return true;
  return Boolean(node.closest?.(EDITABLE_SELECTOR));
}

function isEditableOutsideBoard(board: PlaitBoard, target: EventTarget | null): boolean {
  let container: HTMLElement | null = null;
  try {
    container = PlaitBoardUtil.getBoardContainer(board) ?? null;
  } catch {
    container = null;
  }
  const check = (node: unknown): boolean => {
    if (!isEditableElement(node)) return false;
    // Allow Plait's own Slate text editor inside the board to keep its internal handling,
    // while blocking any external composer / modal / input outside `.plait-board-container`.
    if (container?.contains(node)) return false;
    return true;
  };
  return check(target) || (typeof document !== "undefined" && check(document.activeElement));
}

function isAnyEditableOrComposing(board: PlaitBoard, event: KeyboardEvent): boolean {
  if (event.isComposing || event.keyCode === 229) return true;
  if (isEditableOutsideBoard(board, event.target)) return true;
  try {
    if (PlaitBoardUtil.hasBeenTextEditing(board)) return true;
  } catch {
    // ignore minimal mock board
  }
  if (isEditableElement(event.target)) return true;
  if (typeof document !== "undefined" && isEditableElement(document.activeElement)) return true;
  return false;
}

export interface SelectionChromeController {
  syncChrome: () => void;
  syncScrollLockstep: (scrollLeft: number, scrollTop: number, zoom: number) => void;
  cleanup: () => void;
}

const controllersByBoard = new WeakMap<PlaitBoard, SelectionChromeController>();

function createSvgEl<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tag);
}

function safeGetBBox(el: SVGGraphicsElement): DOMRect | null {
  try {
    if (typeof el.getBBox !== "function") return null;
    const box = el.getBBox();
    if (!Number.isFinite(box.x) || !Number.isFinite(box.y)) return null;
    return box;
  } catch {
    return null;
  }
}

function canRotateSelection(board: PlaitBoard, elements: readonly PlaitElement[]): boolean {
  if (elements.length === 0) return false;
  return elements.every(
    (el) =>
      (PlaitDrawElement.isDrawElement(el) && !PlaitDrawElement.isArrowLine(el)) ||
      PlaitDrawElement.isCustomGeometryElement(board, el),
  );
}

function getRotateHandleMetrics(
  board: PlaitBoard,
  elements: readonly PlaitElement[],
): {
  activeRectangle: RectangleClient;
  handleRect: RectangleClient;
  cx: number;
  cy: number;
  center: [number, number];
  angle: number;
} | null {
  try {
    const boundingRect = getRectangleByElements(board, [...elements], false);
    const activeRectangle = toActiveRectangleFromViewBoxRectangle(board, boundingRect);
    const handleRect: RectangleClient = {
      x: activeRectangle.x - ROTATE_HANDLE_DISTANCE_TO_ELEMENT - ROTATE_HANDLE_SIZE,
      y: activeRectangle.y + activeRectangle.height + ROTATE_HANDLE_DISTANCE_TO_ELEMENT,
      width: ROTATE_HANDLE_SIZE,
      height: ROTATE_HANDLE_SIZE,
    };
    const cx = handleRect.x + handleRect.width / 2;
    const cy = handleRect.y + handleRect.height / 2;
    const center = RectangleClient.getCenterPoint(activeRectangle);
    const angle = getSelectionAngle([...elements]) || 0;
    return { activeRectangle, handleRect, cx, cy, center, angle };
  } catch {
    return null;
  }
}

function isHitRotateHandle(board: PlaitBoard, event: PointerEvent): boolean {
  if (
    PlaitBoardUtil.isReadonly(board) ||
    PlaitBoardUtil.hasBeenTextEditing(board) ||
    isSelectionMoving(board)
  ) {
    return false;
  }
  const elements = getSelectedElements(board);
  if (!canRotateSelection(board, elements)) return false;
  const metrics = getRotateHandleMetrics(board, elements);
  if (!metrics) return false;
  try {
    const activePoint = toActivePoint(board, event.x, event.y);
    const hitPoint = metrics.angle
      ? rotatePoints(activePoint, metrics.center, -metrics.angle)
      : activePoint;
    return RectangleClient.isHit(
      RectangleClient.getRectangleByPoints([hitPoint, hitPoint]),
      metrics.handleRect,
    );
  } catch {
    return false;
  }
}

function buildRotateHandleVisual(cx: number, cy: number): SVGElement[] {
  const pill = createSvgEl("circle");
  pill.setAttribute("cx", String(cx));
  pill.setAttribute("cy", String(cy));
  pill.setAttribute("r", String(ROTATE_HANDLE_SIZE / 2));
  pill.setAttribute("class", "loom-wb-rotate-pill");

  const iconG = createSvgEl("g");
  iconG.setAttribute("class", "loom-wb-rotate-icon");
  iconG.setAttribute("transform", `translate(${cx - 5.5}, ${cy - 5.5}) scale(0.4583)`);
  iconG.setAttribute("fill", "none");
  iconG.setAttribute("stroke-width", "2.5");
  iconG.setAttribute("stroke-linecap", "round");
  iconG.setAttribute("stroke-linejoin", "round");

  const paths = [
    "M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",
    "M3 3v5h5",
    "M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16",
    "M16 16h5v5",
  ];
  for (const d of paths) {
    const path = createSvgEl("path");
    path.setAttribute("d", d);
    iconG.appendChild(path);
  }

  return [pill, iconG];
}

function syncAngleBadge(activeHost: SVGGElement, board: PlaitBoard, visible: boolean): void {
  const existing = activeHost.querySelector<SVGGElement>(`g.${ANGLE_BADGE_CLASS}`);
  if (!visible) {
    existing?.remove();
    return;
  }
  const elements = getSelectedElements(board);
  const metrics = getRotateHandleMetrics(board, elements);
  if (!metrics) {
    existing?.remove();
    return;
  }

  const degrees = Math.round(((((metrics.angle * 180) / Math.PI) % 360) + 360) % 360);
  const label = `${degrees === 360 ? 0 : degrees}°`;
  const rotatedHandleCenter = metrics.angle
    ? rotatePoints([metrics.cx, metrics.cy], metrics.center, metrics.angle)
    : ([metrics.cx, metrics.cy] as [number, number]);
  const [hx = metrics.cx, hy = metrics.cy] = rotatedHandleCenter;

  const badgeW = label.length >= 4 ? 42 : label.length === 3 ? 36 : 30;
  const badgeH = 20;
  const bx = hx - badgeW / 2;
  const by = hy + 15;

  const badgeG = existing ?? createSvgEl("g");
  badgeG.setAttribute("class", ANGLE_BADGE_CLASS);
  badgeG.replaceChildren();

  const bg = createSvgEl("rect");
  bg.setAttribute("x", String(bx));
  bg.setAttribute("y", String(by));
  bg.setAttribute("width", String(badgeW));
  bg.setAttribute("height", String(badgeH));
  bg.setAttribute("rx", "10");
  bg.setAttribute("ry", "10");
  bg.setAttribute("class", "loom-wb-rotate-angle-bg");

  const text = createSvgEl("text");
  text.setAttribute("x", String(bx + badgeW / 2));
  text.setAttribute("y", String(by + badgeH / 2 + 0.5));
  text.setAttribute("text-anchor", "middle");
  text.setAttribute("dominant-baseline", "central");
  text.setAttribute("class", "loom-wb-rotate-angle-text");
  text.textContent = label;

  badgeG.append(bg, text);
  if (!existing) {
    activeHost.appendChild(badgeG);
  }
}

/**
 * Replaces Plait Mindmap's oversized 22px RoughJS collapse (-) and add (+) buttons
 * with crisp 14px minimalist Ethereal Mist studio badges while preserving Plait's
 * exact geometric hit center and hover highlight state.
 */
function upgradeMindButtons(rootEl: Element): void {
  const buttons = rootEl.querySelectorAll<SVGGElement>(
    'g[plait-mind="true"] g.collapse-button:not([data-wb-chrome="v1"]), g[plait-mind="true"] g.add-button:not([data-wb-chrome="v1"]), g[plait-mind-temporary="true"] g.collapse-button:not([data-wb-chrome="v1"]), g[plait-mind-temporary="true"] g.add-button:not([data-wb-chrome="v1"])',
  );
  if (buttons.length === 0) return;

  for (const btnG of buttons) {
    const isAdd = btnG.classList.contains("add-button");
    const firstShape = btnG.querySelector<SVGGraphicsElement>("g, path, circle");
    if (!firstShape) continue;
    const bbox = safeGetBBox(firstShape);
    if (!bbox || (bbox.width <= 0 && bbox.height <= 0)) continue;

    const cx = bbox.x + bbox.width / 2;
    const cy = bbox.y + bbox.height / 2;

    // Preserve Plait's hover state (add button switches to #6698FF when pointer hits it)
    const hitPath = isAdd
      ? btnG.querySelector<SVGPathElement>('path[fill="#6698FF"], path[fill="#6698ff"]')
      : null;
    const isHit = Boolean(hitPath);

    // Preserve branch accent color on collapse button if present
    const strokeSource = !isAdd
      ? btnG.querySelector<SVGPathElement>("path[stroke]:not([stroke='none'])")
      : null;
    const branchStroke = strokeSource?.getAttribute("stroke") || null;

    btnG.replaceChildren();
    btnG.dataset.wbChrome = "v1";
    if (isHit) {
      btnG.dataset.wbHit = "true";
    } else {
      delete btnG.dataset.wbHit;
    }

    const bg = createSvgEl("circle");
    bg.setAttribute("cx", String(cx));
    bg.setAttribute("cy", String(cy));
    bg.setAttribute("r", "7");
    bg.setAttribute("class", isAdd ? "loom-wb-mind-add-bg" : "loom-wb-mind-collapse-bg");
    if (!isAdd && branchStroke && branchStroke !== "transparent") {
      bg.style.stroke = branchStroke;
    }
    btnG.appendChild(bg);

    const hLine = createSvgEl("line");
    hLine.setAttribute("x1", String(cx - 3));
    hLine.setAttribute("y1", String(cy));
    hLine.setAttribute("x2", String(cx + 3));
    hLine.setAttribute("y2", String(cy));
    hLine.setAttribute("class", isAdd ? "loom-wb-mind-add-glyph" : "loom-wb-mind-collapse-glyph");
    if (!isAdd && branchStroke && branchStroke !== "transparent") {
      hLine.style.stroke = branchStroke;
    }
    btnG.appendChild(hLine);

    if (isAdd) {
      const vLine = createSvgEl("line");
      vLine.setAttribute("x1", String(cx));
      vLine.setAttribute("y1", String(cy - 3));
      vLine.setAttribute("x2", String(cx));
      vLine.setAttribute("y2", String(cy + 3));
      vLine.setAttribute("class", "loom-wb-mind-add-glyph");
      btnG.appendChild(vLine);
    }
  }
}

/**
 * Keeps multi-selection bounding box visually refined (dashed rounded studio group frame)
 * AND mathematically locked to the selected elements' true screen coordinates so it never
 * detaches during zoom, drag, or layout reflows.
 */
function syncMultiSelectBoundingBox(activeHost: SVGGElement, board: PlaitBoard): void {
  const elements = getSelectedElements(board);
  const existingBoxes = activeHost.querySelectorAll<SVGGElement>(
    `g.${SELECTION_RECTANGLE_BOUNDING_CLASS_NAME}`,
  );

  if (elements.length <= 1 || isSelectionMoving(board)) {
    for (const box of existingBoxes) {
      box.remove();
    }
    return;
  }

  let activeRectangle: RectangleClient;
  try {
    const boundingRect = getRectangleByElements(board, elements, false);
    activeRectangle = toActiveRectangleFromViewBoxRectangle(board, boundingRect);
  } catch {
    return;
  }

  if (activeRectangle.width <= 0 || activeRectangle.height <= 0) return;

  const inflated = RectangleClient.inflate(activeRectangle, MULTI_SELECT_PADDING);
  const targetG = existingBoxes[0] ?? createSvgEl("g");
  for (let i = 1; i < existingBoxes.length; i++) {
    existingBoxes[i]?.remove();
  }

  if (!existingBoxes[0]) {
    targetG.classList.add(SELECTION_RECTANGLE_CLASS_NAME, SELECTION_RECTANGLE_BOUNDING_CLASS_NAME);
    activeHost.prepend(targetG);
  }

  let rect = targetG.querySelector<SVGRectElement>("rect.loom-wb-multi-sel-rect");
  if (!rect) {
    targetG.replaceChildren();
    rect = createSvgEl("rect");
    rect.setAttribute("rx", "6");
    rect.setAttribute("ry", "6");
    rect.setAttribute("class", "loom-wb-multi-sel-rect");
    targetG.appendChild(rect);
  }

  rect.setAttribute("x", String(inflated.x));
  rect.setAttribute("y", String(inflated.y));
  rect.setAttribute("width", String(inflated.width));
  rect.setAttribute("height", String(inflated.height));
  targetG.dataset.wbChrome = "v1";

  const angle = getSelectionAngle(elements);
  if (angle) {
    setAngleForG(targetG, RectangleClient.getCenterPoint(activeRectangle), angle);
  } else {
    targetG.removeAttribute("transform");
  }
}

/**
 * Upgrades Plait's RoughJS selection chrome & mindmap +/- buttons into crisp Ethereal Mist
 * vector chrome, fixes multi-select box scroll/zoom tracking with 120FPS GPU lockstep, and
 * fixes bottom-left rotate handle cursor, live angle readout, and click-never-deselects.
 */
export function enhanceSelectionChrome(board: PlaitBoard): SelectionChromeController {
  const existing = controllersByBoard.get(board);
  if (existing) return existing;

  let pressingRotate: { startX: number; startY: number; moved: boolean } | null = null;
  let hoveringRotate = false;
  let mindUpgradeRaf: number | null = null;
  let activeSnap = { left: 0, top: 0, zoom: 1, valid: false };

  const getActiveHostSafe = (): SVGGElement | null => {
    try {
      return PlaitBoardUtil.getActiveHost(board) ?? null;
    } catch {
      return null;
    }
  };

  const getContainerSafe = (): HTMLElement | null => {
    try {
      return PlaitBoardUtil.getBoardContainer(board) ?? null;
    } catch {
      return null;
    }
  };

  const getViewportElSafe = (): HTMLElement | null => {
    const container = getContainerSafe();
    return container?.querySelector<HTMLElement>(".viewport-container") ?? null;
  };

  const getActiveSvgSafe = (): SVGSVGElement | null => {
    const container = getContainerSafe();
    return container?.querySelector<SVGSVGElement>(".board-active-svg") ?? null;
  };

  const resetActiveSvgTransform = () => {
    const viewportEl = getViewportElSafe();
    const activeSvg = getActiveSvgSafe();
    if (viewportEl && activeSvg) {
      activeSnap = {
        left: viewportEl.scrollLeft,
        top: viewportEl.scrollTop,
        zoom: board.viewport?.zoom ?? 1,
        valid: true,
      };
      if (activeSvg.style.transform) {
        activeSvg.style.transform = "";
      }
    }
  };

  const setRotateHoverState = (next: boolean) => {
    if (hoveringRotate === next) return;
    hoveringRotate = next;
    const container = getContainerSafe();
    container?.classList.toggle(ROTATE_HOVER_CLASS, next);
  };

  const scheduleMindButtonUpgrade = () => {
    if (mindUpgradeRaf !== null) return;
    mindUpgradeRaf = requestAnimationFrame(() => {
      mindUpgradeRaf = null;
      const container = getContainerSafe();
      if (container) upgradeMindButtons(container);
    });
  };

  const upgradeActiveChrome = () => {
    resetActiveSvgTransform();

    const container = getContainerSafe();
    if (container) {
      upgradeMindButtons(container);
    }

    const activeHost = getActiveHostSafe();
    if (!activeHost) return;

    // 1. Multi-select bounding frame: crisp rounded dashed frame mathematically locked to elements
    syncMultiSelectBoundingBox(activeHost, board);

    // 2. Single-select bounding frame: replace RoughJS double-stroked path with crisp <rect>
    const selectionRects = activeHost.querySelectorAll<SVGGElement>(
      `g.${SELECTION_RECTANGLE_CLASS_NAME}:not(.${SELECTION_RECTANGLE_BOUNDING_CLASS_NAME}):not([data-wb-chrome="v1"])`,
    );
    for (const selG of selectionRects) {
      const roughPath = selG.querySelector<SVGPathElement>("path");
      if (!roughPath) continue;
      const bbox = safeGetBBox(roughPath);
      if (!bbox || (bbox.width <= 0 && bbox.height <= 0)) continue;
      const rect = createSvgEl("rect");
      rect.setAttribute("x", String(bbox.x));
      rect.setAttribute("y", String(bbox.y));
      rect.setAttribute("width", String(bbox.width));
      rect.setAttribute("height", String(bbox.height));
      rect.setAttribute("rx", "2");
      rect.setAttribute("ry", "2");
      rect.setAttribute("fill", "none");
      rect.setAttribute("class", "loom-wb-sel-rect");
      roughPath.remove();
      selG.appendChild(rect);
      selG.dataset.wbChrome = "v1";
    }

    // 3. Corner resize handles: 8px white Obsidian-ringed dots matching Loom main canvas
    const resizeHandles = activeHost.querySelectorAll<SVGGElement>(
      `g.${RESIZE_HANDLE_CLASS_NAME}:not([data-wb-chrome="v1"])`,
    );
    for (const handleG of resizeHandles) {
      const roughEl = handleG.querySelector<SVGGraphicsElement>("path, circle, ellipse");
      if (!roughEl) continue;
      const bbox = safeGetBBox(roughEl);
      if (!bbox || (bbox.width <= 0 && bbox.height <= 0)) continue;
      const cx = bbox.x + bbox.width / 2;
      const cy = bbox.y + bbox.height / 2;
      handleG.replaceChildren();
      const dot = createSvgEl("circle");
      dot.setAttribute("cx", String(cx));
      dot.setAttribute("cy", String(cy));
      dot.setAttribute("r", "4");
      dot.setAttribute("class", "loom-wb-resize-dot");
      handleG.appendChild(dot);
      handleG.dataset.wbChrome = "v1";
    }

    // 4. Connector ports: clean ringed white dots instead of muddy flat gray blobs
    const connectorPorts = activeHost.querySelectorAll<SVGGElement>(
      'g[class*="line-auto-complete-"]:not([data-wb-chrome="v1"])',
    );
    for (const portG of connectorPorts) {
      const roughEl = portG.querySelector<SVGGraphicsElement>("path, circle, ellipse");
      if (!roughEl) continue;
      const bbox = safeGetBBox(roughEl);
      if (!bbox || (bbox.width <= 0 && bbox.height <= 0)) continue;
      const cx = bbox.x + bbox.width / 2;
      const cy = bbox.y + bbox.height / 2;
      portG.replaceChildren();
      const dot = createSvgEl("circle");
      dot.setAttribute("cx", String(cx));
      dot.setAttribute("cy", String(cy));
      dot.setAttribute("r", "3.5");
      dot.setAttribute("class", "loom-wb-port-dot");
      portG.appendChild(dot);
      portG.dataset.wbChrome = "v1";
    }

    // 5. Rotate handle: circular floating pill at exact hit-box center + live degree readout
    const rotateG = activeHost.querySelector<SVGGElement>(`g.${ROTATE_HANDLE_CLASS_NAME}`);
    if (rotateG && rotateG.dataset.wbChrome !== "v1") {
      const elements = getSelectedElements(board);
      const metrics = getRotateHandleMetrics(board, elements);
      if (metrics) {
        rotateG.replaceChildren(...buildRotateHandleVisual(metrics.cx, metrics.cy));
        rotateG.dataset.wbChrome = "v1";
      }
    }

    let rotatingNow = false;
    try {
      rotatingNow = Boolean(isRotating(board) || pressingRotate?.moved);
    } catch {
      rotatingNow = Boolean(pressingRotate?.moved);
    }
    syncAngleBadge(activeHost, board, rotatingNow && Boolean(rotateG));
  };

  const originalAfterChange = board.afterChange;
  const originalPointerDown = board.pointerDown;
  const originalPointerMove = board.pointerMove;
  const originalPointerUp = board.pointerUp;
  const originalGlobalPointerUp = board.globalPointerUp;
  const originalGlobalKeyDown = board.globalKeyDown;
  const originalKeyDown = board.keyDown;
  const originalKeyUp = board.keyUp;

  board.globalKeyDown = (event: KeyboardEvent) => {
    if (isAnyEditableOrComposing(board, event)) return;
    originalGlobalKeyDown?.(event);
  };

  board.keyDown = (event: KeyboardEvent) => {
    if (isAnyEditableOrComposing(board, event)) return;
    originalKeyDown?.(event);
  };

  board.keyUp = (event: KeyboardEvent) => {
    if (isAnyEditableOrComposing(board, event)) return;
    originalKeyUp?.(event);
  };

  // Prevent clipboard events inside external editors (e.g. bottom AI composer's
  // contenteditable editor) from bubbling to `window` where Plait's copy/paste/cut
  // listeners run directly without checking contenteditable targets.
  // (keydown/keyup are already intercepted at board.globalKeyDown / keyDown / keyUp
  // so window-level modal Escape handlers elsewhere in ODB remain unaffected.)
  const onDocumentBubbleGuard = (event: Event) => {
    if (isEditableOutsideBoard(board, event.target)) {
      event.stopPropagation();
    }
  };
  const guardedEvents = ["copy", "paste", "cut"] as const;
  if (typeof document !== "undefined") {
    for (const evtName of guardedEvents) {
      document.addEventListener(evtName, onDocumentBubbleGuard, false);
    }
  }

  board.afterChange = () => {
    originalAfterChange?.();
    upgradeActiveChrome();
  };

  board.pointerDown = (event: PointerEvent) => {
    if (isMainPointer(event) && isHitRotateHandle(board, event)) {
      pressingRotate = { startX: event.x, startY: event.y, moved: false };
      setRotateHoverState(true);
      try {
        temporaryDisableSelection(board as PlaitOptionsBoard);
      } catch {
        // ignore minimal mock board
      }
    } else {
      pressingRotate = null;
    }
    originalPointerDown?.(event);
  };

  board.pointerMove = (event: PointerEvent) => {
    if (pressingRotate) {
      if (
        !pressingRotate.moved &&
        Math.hypot(event.x - pressingRotate.startX, event.y - pressingRotate.startY) >= 3
      ) {
        pressingRotate.moved = true;
      }
      originalPointerMove?.(event);
      return;
    }
    setRotateHoverState(isHitRotateHandle(board, event));
    originalPointerMove?.(event);
    // Mindmap hover +/- buttons are injected lazily on pointerMove; upgrade on next rAF
    if (event.buttons === 0) {
      scheduleMindButtonUpgrade();
    }
  };

  board.pointerUp = (event: PointerEvent) => {
    if (pressingRotate) {
      return;
    }
    originalPointerUp?.(event);
  };

  board.globalPointerUp = (event: PointerEvent) => {
    const wasRotating = pressingRotate !== null;
    pressingRotate = null;
    originalGlobalPointerUp?.(event);
    if (wasRotating) {
      setRotateHoverState(isHitRotateHandle(board, event));
      upgradeActiveChrome();
    }
  };

  const controller: SelectionChromeController = {
    syncChrome: upgradeActiveChrome,
    syncScrollLockstep: (scrollLeft: number, scrollTop: number, zoom: number) => {
      const activeSvg = getActiveSvgSafe();
      if (!activeSvg || !activeSnap.valid) return;
      if (Math.abs(zoom - activeSnap.zoom) > 1e-4) {
        upgradeActiveChrome();
        return;
      }
      const dx = activeSnap.left - scrollLeft;
      const dy = activeSnap.top - scrollTop;
      activeSvg.style.transform = dx === 0 && dy === 0 ? "" : `translate3d(${dx}px, ${dy}px, 0)`;
    },
    cleanup: () => {
      if (mindUpgradeRaf !== null) {
        cancelAnimationFrame(mindUpgradeRaf);
        mindUpgradeRaf = null;
      }
      if (typeof document !== "undefined") {
        for (const evtName of guardedEvents) {
          document.removeEventListener(evtName, onDocumentBubbleGuard, false);
        }
      }
      controllersByBoard.delete(board);
    },
  };

  controllersByBoard.set(board, controller);
  upgradeActiveChrome();
  return controller;
}
