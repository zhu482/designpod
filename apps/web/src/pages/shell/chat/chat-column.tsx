import { useLingui } from "@lingui/react/macro";
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CallReturnBar } from "../../../components/call/CallCard";
import { AttachmentPlaybackPausedContext } from "../../../lib/pages/attachment-playback-context";
import { FileDropZoneContext } from "../composer/use-composer-file-drop";
import { ChatFindBar } from "./chat-find-bar";
import "./chat-top-fade.css";

export interface FloatingDrawerController {
  setOpen: (open: boolean) => void;
  isOpen: () => boolean;
}

export type FloatingChatPlacement = "bottom" | "right";

const FLOATING_DRAWER_HEIGHT_KEY = "loom.canvas.floatingChatHeight";
const FLOATING_DRAWER_WIDTH_KEY = "loom.canvas.floatingChatRightWidth";
const FLOATING_DRAWER_RIGHT_HEIGHT_KEY = "loom.canvas.floatingChatRightHeight";
const FLOATING_DRAWER_RIGHT_OFFSET_KEY = "loom.canvas.floatingChatRightOffset";
const FLOATING_CHAT_PLACEMENT_KEY = "loom.canvas.floatingChatPlacement";
const DEFAULT_FLOATING_DRAWER_HEIGHT = 340;
const MIN_FLOATING_DRAWER_HEIGHT = 160;
const DEFAULT_RIGHT_PANEL_WIDTH = 350;
const MIN_RIGHT_PANEL_WIDTH = 320;
const MAX_RIGHT_PANEL_WIDTH = 620;
const MIN_RIGHT_PANEL_HEIGHT = 320;
/** Top bar (56) + top safe gap (24) + bottom gap (16) + drawer header (44) + composer (~120). */
const FLOATING_DRAWER_CHROME_RESERVE = 260;

interface FloatingOffset {
  x: number;
  y: number;
}

function readSavedRightOffset(): FloatingOffset {
  try {
    const raw = window.localStorage.getItem(FLOATING_DRAWER_RIGHT_OFFSET_KEY);
    if (!raw) return { x: 0, y: 0 };
    const parsed = JSON.parse(raw) as Partial<FloatingOffset>;
    const x = typeof parsed.x === "number" && Number.isFinite(parsed.x) ? Math.round(parsed.x) : 0;
    const y = typeof parsed.y === "number" && Number.isFinite(parsed.y) ? Math.round(parsed.y) : 0;
    return { x, y };
  } catch {
    return { x: 0, y: 0 };
  }
}

function writeSavedRightOffset(offset: FloatingOffset): void {
  try {
    window.localStorage.setItem(FLOATING_DRAWER_RIGHT_OFFSET_KEY, JSON.stringify(offset));
  } catch {
    // Ignore storage quota / disabled localStorage errors.
  }
}

function readSavedRightHeight(): number | null {
  try {
    const raw = window.localStorage.getItem(FLOATING_DRAWER_RIGHT_HEIGHT_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MIN_RIGHT_PANEL_HEIGHT ? Math.round(parsed) : null;
  } catch {
    return null;
  }
}

function writeSavedRightHeight(height: number | null): void {
  try {
    if (height === null) {
      window.localStorage.removeItem(FLOATING_DRAWER_RIGHT_HEIGHT_KEY);
    } else {
      window.localStorage.setItem(FLOATING_DRAWER_RIGHT_HEIGHT_KEY, String(Math.round(height)));
    }
  } catch {
    // Ignore storage quota / disabled localStorage errors.
  }
}

const placementListeners = new Set<() => void>();

export function readFloatingChatPlacement(): FloatingChatPlacement {
  try {
    const raw = window.localStorage.getItem(FLOATING_CHAT_PLACEMENT_KEY);
    return raw === "bottom" ? "bottom" : "right";
  } catch {
    return "right";
  }
}

export function setFloatingChatPlacement(next: FloatingChatPlacement): void {
  try {
    window.localStorage.setItem(FLOATING_CHAT_PLACEMENT_KEY, next);
  } catch {
    // Ignore storage quota / disabled localStorage errors.
  }
  for (const listener of placementListeners) {
    listener();
  }
}

export function useFloatingChatPlacement(): readonly [
  FloatingChatPlacement,
  (next: FloatingChatPlacement) => void,
] {
  const [placement, setPlacementState] = useState<FloatingChatPlacement>(() =>
    readFloatingChatPlacement(),
  );

  useEffect(() => {
    const sync = () => setPlacementState(readFloatingChatPlacement());
    placementListeners.add(sync);
    window.addEventListener("storage", sync);
    return () => {
      placementListeners.delete(sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((next: FloatingChatPlacement) => {
    setFloatingChatPlacement(next);
  }, []);

  return [placement, update] as const;
}

function clampRightPanelWidth(width: number): number {
  const maxAllowed =
    typeof window === "undefined"
      ? MAX_RIGHT_PANEL_WIDTH
      : Math.min(MAX_RIGHT_PANEL_WIDTH, Math.max(MIN_RIGHT_PANEL_WIDTH, window.innerWidth - 48));
  return Math.min(maxAllowed, Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(width)));
}

function readSavedRightPanelWidth(): number {
  try {
    const raw = window.localStorage.getItem(FLOATING_DRAWER_WIDTH_KEY);
    if (!raw) return DEFAULT_RIGHT_PANEL_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0
      ? clampRightPanelWidth(parsed)
      : DEFAULT_RIGHT_PANEL_WIDTH;
  } catch {
    return DEFAULT_RIGHT_PANEL_WIDTH;
  }
}

function writeSavedRightPanelWidth(width: number): void {
  try {
    window.localStorage.setItem(FLOATING_DRAWER_WIDTH_KEY, String(width));
  } catch {
    // Ignore storage quota / disabled localStorage errors.
  }
}

function maxFloatingDrawerHeight(): number {
  if (typeof window === "undefined") return 560;
  return Math.max(
    MIN_FLOATING_DRAWER_HEIGHT,
    Math.round(window.innerHeight - FLOATING_DRAWER_CHROME_RESERVE),
  );
}

function clampFloatingDrawerHeight(height: number): number {
  return Math.min(
    maxFloatingDrawerHeight(),
    Math.max(MIN_FLOATING_DRAWER_HEIGHT, Math.round(height)),
  );
}

function readSavedFloatingDrawerHeight(): number {
  try {
    const raw = window.localStorage.getItem(FLOATING_DRAWER_HEIGHT_KEY);
    if (!raw) return DEFAULT_FLOATING_DRAWER_HEIGHT;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0
      ? clampFloatingDrawerHeight(parsed)
      : DEFAULT_FLOATING_DRAWER_HEIGHT;
  } catch {
    return DEFAULT_FLOATING_DRAWER_HEIGHT;
  }
}

function writeSavedFloatingDrawerHeight(height: number): void {
  try {
    window.localStorage.setItem(FLOATING_DRAWER_HEIGHT_KEY, String(height));
  } catch {
    // Ignore storage quota / disabled localStorage errors.
  }
}

/** The open chat's column beside the sidebar: its floating header, find bar, body and composer. */
export function ChatColumn({
  drawerOpen,
  covered,
  hideTopFade = false,
  floatingComposer = false,
  floatingDrawerEnabled = true,
  floatingDrawerOpen,
  floatingDrawerControllerRef,
  floatingDrawer,
  floatingStatus,
  floatingPlacement,
  dockedRightComposer = false,
  onFloatingComposerInteract,
  onFloatingDrawerClose,
  findOpen,
  findInputRef,
  onCloseFind,
  header,
  children,
  composer,
}: {
  /** The phone drawer is open over the chat. */
  drawerOpen: boolean;
  /** A side panel covers the chat. */
  covered: boolean;
  /** Hide the transcript top gradient fade (e.g. in full-bleed canvas mode). */
  hideTopFade?: boolean;
  /** Float the composer over the bottom of the full-bleed stage (canvas mode). */
  floatingComposer?: boolean;
  /** Enable expanding the floating mini-chat drawer above the canvas composer. */
  floatingDrawerEnabled?: boolean;
  /** Controlled expanded state (optional; uncontrolled when omitted and driven via floatingDrawerControllerRef). */
  floatingDrawerOpen?: boolean;
  /** Optional imperative handle to open/close the uncontrolled floating mini-chat drawer without re-rendering parents. */
  floatingDrawerControllerRef?: RefObject<FloatingDrawerController | null>;
  /** Optional floating mini-chat window above the canvas composer when expanded. */
  floatingDrawer?: ReactNode;
  /** Background-free running indicator floated above the collapsed canvas composer. */
  floatingStatus?: ReactNode;
  /** Position of the floating canvas chat ("bottom" centered or "right" floating panel). */
  floatingPlacement?: FloatingChatPlacement;
  /** Dock the right-side chat panel inline beside the stage (side-by-side split, zero overlap). */
  dockedRightComposer?: boolean;
  /** Called when the user clicks or focuses into the floating canvas composer input to wake the chat popover. */
  onFloatingComposerInteract?: () => void;
  /** Called when the user clicks outside the expanded floating chat popover to collapse it. */
  onFloatingDrawerClose?: () => void;
  findOpen: boolean;
  findInputRef: RefObject<HTMLInputElement | null>;
  onCloseFind: () => void;
  header: ReactNode;
  children: ReactNode;
  composer: ReactNode;
}) {
  const chatColumnRef = useRef<HTMLDivElement>(null);
  const [dropZone, setDropZone] = useState<HTMLElement | null>(null);

  return (
    // Keep the composer's z-index inside the chat so phone overlays like the side panel cover it.
    <main
      ref={setDropZone}
      data-space-switch="main"
      aria-hidden={drawerOpen || undefined}
      inert={drawerOpen || covered}
      className="relative isolate flex min-w-0 flex-1 flex-col bg-transparent"
    >
      {/* Inside main so the composer and its menus stay above it. */}
      {!drawerOpen ? (
        <div
          data-testid="mobile-sidebar-swipe-edge"
          aria-hidden="true"
          className="absolute bottom-20 start-0 top-16 z-20 w-8 touch-none md:hidden"
        />
      ) : null}
      <CallReturnBar />
      {/* The header floats so the transcript scrolls under its buttons. */}
      <div
        ref={chatColumnRef}
        data-finding={findOpen || undefined}
        className="relative flex min-h-0 flex-1 flex-col"
      >
        {/* Fades the transcript where it scrolls under the unified titlebar. */}
        {hideTopFade ? null : (
          <div
            aria-hidden="true"
            data-testid="chat-top-fade"
            className="chat-top-fade pointer-events-none absolute inset-x-0 top-0 z-[5] print:hidden"
          />
        )}
        {findOpen ? (
          <div className="absolute end-3 top-3 z-20">
            <ChatFindBar scope={chatColumnRef} inputRef={findInputRef} onClose={onCloseFind} />
          </div>
        ) : null}
        {header}
        <div
          className={
            dockedRightComposer && floatingComposer
              ? "relative flex min-h-0 flex-1 flex-row overflow-hidden"
              : "contents"
          }
        >
          <div
            className={
              dockedRightComposer && floatingComposer
                ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                : "contents"
            }
          >
            <AttachmentPlaybackPausedContext value={drawerOpen || covered}>
              {children}
            </AttachmentPlaybackPausedContext>
          </div>
          {composer ? (
            <FloatingCanvasDock
              floating={floatingComposer}
              dockedRight={dockedRightComposer}
              dropZone={dropZone}
              floatingDrawerEnabled={floatingDrawerEnabled}
              floatingDrawerOpen={floatingDrawerOpen}
              floatingDrawerControllerRef={floatingDrawerControllerRef}
              floatingDrawer={floatingDrawer}
              floatingStatus={floatingStatus}
              placement={floatingPlacement}
              rightTopOffsetClass="top-6"
              onFloatingComposerInteract={onFloatingComposerInteract}
              onFloatingDrawerClose={onFloatingDrawerClose}
              composer={composer}
            />
          ) : null}
        </div>
      </div>
    </main>
  );
}

export function FloatingCanvasDock({
  floating,
  dockedRight = false,
  dropZone,
  floatingDrawerEnabled = true,
  floatingDrawerOpen,
  floatingDrawerControllerRef,
  floatingDrawer,
  floatingStatus,
  placement: controlledPlacement,
  rightTopOffsetClass = "top-6",
  onFloatingComposerInteract,
  onFloatingDrawerClose,
  composer,
}: {
  floating: boolean;
  /** Dock the right panel side-by-side inline instead of floating absolutely over the stage. */
  dockedRight?: boolean;
  dropZone: HTMLElement | null;
  floatingDrawerEnabled?: boolean;
  floatingDrawerOpen?: boolean;
  floatingDrawerControllerRef?: RefObject<FloatingDrawerController | null>;
  floatingDrawer?: ReactNode;
  floatingStatus?: ReactNode;
  placement?: FloatingChatPlacement;
  /** Top offset class applied in right-floating panel mode so the card clears any overlying header bar. */
  rightTopOffsetClass?: string;
  onFloatingComposerInteract?: () => void;
  onFloatingDrawerClose?: () => void;
  composer: ReactNode;
}) {
  const { t } = useLingui();
  const [savedPlacement] = useFloatingChatPlacement();
  const placement: FloatingChatPlacement = controlledPlacement ?? savedPlacement;
  const isRightDocked = floating && floatingDrawerEnabled && dockedRight;
  const isRightFloating =
    floating && floatingDrawerEnabled && !dockedRight && placement === "right";
  const isRightPanel = isRightDocked || isRightFloating;
  const isControlled = floatingDrawerOpen !== undefined;
  const [localOpen, setLocalOpen] = useState(false);
  const effectiveOpen =
    floating &&
    floatingDrawerEnabled &&
    (isRightPanel || (isControlled ? floatingDrawerOpen : localOpen));
  const effectiveOpenRef = useRef(effectiveOpen);
  effectiveOpenRef.current = effectiveOpen;

  const floatingContainerRef = useRef<HTMLDivElement>(null);
  const floatingCardRef = useRef<HTMLDivElement>(null);
  const [floatingCardEl, setFloatingCardEl] = useState<HTMLElement | null>(null);
  const setFloatingCardNode = useCallback((node: HTMLDivElement | null) => {
    floatingCardRef.current = node;
    setFloatingCardEl(node);
  }, []);
  const [hasOpened, setHasOpened] = useState(effectiveOpen);
  const [drawerHeight, setDrawerHeight] = useState<number>(() => readSavedFloatingDrawerHeight());
  const [rightWidth, setRightWidth] = useState<number>(() => readSavedRightPanelWidth());
  const [rightHeight, setRightHeight] = useState<number | null>(() => readSavedRightHeight());
  const [rightOffset, setRightOffset] = useState<FloatingOffset>(() => readSavedRightOffset());
  const [resizing, setResizing] = useState(false);
  const [draggingPosition, setDraggingPosition] = useState(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const prevEffectiveOpenRef = useRef(effectiveOpen);

  const clampRightOffset = useCallback((candidate: FloatingOffset): FloatingOffset => {
    const container = floatingContainerRef.current;
    const card = floatingCardRef.current;
    if (!container || !card) {
      return {
        x: Math.min(16, Math.max(-1600, Math.round(candidate.x))),
        y: Math.min(16, Math.max(-1200, Math.round(candidate.y))),
      };
    }
    const cRect = container.getBoundingClientRect();
    const cardWidth = card.offsetWidth || DEFAULT_RIGHT_PANEL_WIDTH;
    const cardHeight = card.offsetHeight || MIN_RIGHT_PANEL_HEIGHT;
    const padX = 20;
    const minX = Math.min(0, -(cRect.width - cardWidth - padX * 2));
    const maxX = 12;
    const minY = Math.min(0, -(cRect.height - cardHeight));
    const maxY = 12;
    return {
      x: Math.min(maxX, Math.max(minX, Math.round(candidate.x))),
      y: Math.min(maxY, Math.max(minY, Math.round(candidate.y))),
    };
  }, []);

  useEffect(() => {
    if (effectiveOpen) setHasOpened(true);
  }, [effectiveOpen]);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    if (!floatingDrawerControllerRef) return;
    floatingDrawerControllerRef.current = {
      setOpen: (nextOpen: boolean) => {
        if (nextOpen) {
          if (!isControlled) setLocalOpen(true);
          onFloatingComposerInteract?.();
        } else {
          if (!isControlled) setLocalOpen(false);
          onFloatingDrawerClose?.();
        }
      },
      isOpen: () => effectiveOpenRef.current,
    };
    return () => {
      floatingDrawerControllerRef.current = null;
    };
  }, [
    floatingDrawerControllerRef,
    isControlled,
    onFloatingComposerInteract,
    onFloatingDrawerClose,
  ]);

  useEffect(() => {
    const onResize = () => {
      setDrawerHeight((prev) => clampFloatingDrawerHeight(prev));
      setRightWidth((prev) => clampRightPanelWidth(prev));
      setRightOffset((prev) => clampRightOffset(prev));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampRightOffset]);

  useEffect(() => {
    const wasOpen = prevEffectiveOpenRef.current;
    prevEffectiveOpenRef.current = effectiveOpen;
    if (!wasOpen || effectiveOpen) return;
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && floatingCardRef.current?.contains(activeEl)) {
      activeEl.blur();
    }
  }, [effectiveOpen]);

  const startResizeDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 && event.pointerType !== "touch") return;
      event.preventDefault();
      event.stopPropagation();
      dragCleanupRef.current?.();

      const startY = event.clientY;
      const startHeight = drawerHeight;
      let latestHeight = startHeight;
      let frame: number | null = null;
      setResizing(true);

      const paintHeight = () => {
        frame = null;
        floatingCardRef.current?.style.setProperty("--floating-drawer-height", `${latestHeight}px`);
      };

      const onMove = (moveEvent: PointerEvent) => {
        const next = clampFloatingDrawerHeight(startHeight + (startY - moveEvent.clientY));
        latestHeight = next;
        if (frame === null) {
          frame = window.requestAnimationFrame(paintHeight);
        }
      };

      const finish = () => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        paintHeight();
        setResizing(false);
        setDrawerHeight(latestHeight);
        writeSavedFloatingDrawerHeight(latestHeight);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
      dragCleanupRef.current = () => {
        if (frame !== null) {
          window.cancelAnimationFrame(frame);
          frame = null;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
      };
    },
    [drawerHeight],
  );

  const startRightWidthResizeDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 && event.pointerType !== "touch") return;
      event.preventDefault();
      event.stopPropagation();
      dragCleanupRef.current?.();

      const startX = event.clientX;
      const startWidth = rightWidth;
      let latestWidth = startWidth;
      let frame: number | null = null;
      setResizing(true);

      const paintWidth = () => {
        frame = null;
        floatingCardRef.current?.style.setProperty("--floating-right-width", `${latestWidth}px`);
      };

      const onMove = (moveEvent: PointerEvent) => {
        const next = clampRightPanelWidth(startWidth + (startX - moveEvent.clientX));
        latestWidth = next;
        if (frame === null) {
          frame = window.requestAnimationFrame(paintWidth);
        }
      };

      const finish = () => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        paintWidth();
        setResizing(false);
        setRightWidth(latestWidth);
        writeSavedRightPanelWidth(latestWidth);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
      dragCleanupRef.current = () => {
        if (frame !== null) {
          window.cancelAnimationFrame(frame);
          frame = null;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
      };
    },
    [rightWidth],
  );

  const startRightHeightResizeDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 && event.pointerType !== "touch") return;
      event.preventDefault();
      event.stopPropagation();
      dragCleanupRef.current?.();

      const containerHeight = floatingContainerRef.current?.clientHeight ?? window.innerHeight - 96;
      const startY = event.clientY;
      const startHeight =
        rightHeight ??
        floatingCardRef.current?.offsetHeight ??
        Math.max(MIN_RIGHT_PANEL_HEIGHT, containerHeight);
      let latestHeight = startHeight;
      let frame: number | null = null;
      setResizing(true);

      const paintHeight = () => {
        frame = null;
        floatingCardRef.current?.style.setProperty("height", `${latestHeight}px`);
      };

      const onMove = (moveEvent: PointerEvent) => {
        const maxH = Math.max(MIN_RIGHT_PANEL_HEIGHT, containerHeight);
        const next = Math.min(
          maxH,
          Math.max(MIN_RIGHT_PANEL_HEIGHT, Math.round(startHeight + (startY - moveEvent.clientY))),
        );
        latestHeight = next;
        if (frame === null) {
          frame = window.requestAnimationFrame(paintHeight);
        }
      };

      const finish = () => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        const maxH = Math.max(MIN_RIGHT_PANEL_HEIGHT, containerHeight);
        const snapFull = latestHeight >= maxH - 12;
        if (snapFull) {
          floatingCardRef.current?.style.removeProperty("height");
          setRightHeight(null);
          writeSavedRightHeight(null);
        } else {
          paintHeight();
          setRightHeight(latestHeight);
          writeSavedRightHeight(latestHeight);
        }
        setResizing(false);
        setRightOffset((prev) => {
          const clamped = clampRightOffset(prev);
          writeSavedRightOffset(clamped);
          return clamped;
        });
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
      dragCleanupRef.current = () => {
        if (frame !== null) {
          window.cancelAnimationFrame(frame);
          frame = null;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
      };
    },
    [clampRightOffset, rightHeight],
  );

  const handleRightPanelPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.pointerType !== "touch") return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const handle = target.closest("[data-floating-drag-handle='true']");
      if (!handle) return;
      if (target.closest("button, a, input, textarea, select, [role='button']")) return;

      event.preventDefault();
      event.stopPropagation();
      dragCleanupRef.current?.();

      const startX = event.clientX;
      const startY = event.clientY;
      const startOffset = rightOffset;
      let latest = startOffset;
      let frame: number | null = null;
      setDraggingPosition(true);

      const paintTransform = () => {
        frame = null;
        if (floatingCardRef.current) {
          floatingCardRef.current.style.transform = `translate3d(${latest.x}px, ${latest.y}px, 0)`;
        }
      };

      const onMove = (moveEvent: PointerEvent) => {
        latest = clampRightOffset({
          x: startOffset.x + (moveEvent.clientX - startX),
          y: startOffset.y + (moveEvent.clientY - startY),
        });
        if (frame === null) {
          frame = window.requestAnimationFrame(paintTransform);
        }
      };

      const finish = () => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        paintTransform();
        setDraggingPosition(false);
        setRightOffset(latest);
        writeSavedRightOffset(latest);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
      dragCleanupRef.current = () => {
        if (frame !== null) {
          window.cancelAnimationFrame(frame);
          frame = null;
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
      };
    },
    [clampRightOffset, rightOffset],
  );

  const handleRightPanelDoubleClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (!target.closest("[data-floating-drag-handle='true']")) return;
    if (target.closest("button, a, input, textarea, select, [role='button']")) return;
    const reset = { x: 0, y: 0 };
    setRightOffset(reset);
    writeSavedRightOffset(reset);
    setRightHeight(null);
    writeSavedRightHeight(null);
  }, []);

  // Collapse the expanded bottom-center popover when clicking outside on the canvas.
  // In right-floating mode, keep the panel pinned open so the user can interact with the canvas side-by-side.
  useEffect(() => {
    if (!effectiveOpen || isRightPanel) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (floatingCardRef.current?.contains(target)) return;
      // Do not collapse when interacting with portaled popovers/menus opened from inside the composer (model picker, '+' menu, etc.)
      if (
        target.closest(
          "[data-slot='popover-content'], [role='dialog'], [role='listbox'], [role='menu'], [data-radix-popper-content-wrapper]",
        )
      ) {
        return;
      }
      if (!isControlled) setLocalOpen(false);
      onFloatingDrawerClose?.();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [effectiveOpen, isControlled, isRightPanel, onFloatingDrawerClose]);

  const handleCollapsedComposerInteract = (event: React.SyntheticEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    // Portaled popovers/dialogs opened from the composer (e.g. model picker) still bubble React synthetic
    // focus/pointer events up through React's tree; ignore anything outside the card DOM node itself.
    if (!floatingCardRef.current?.contains(target)) return;
    // Clicking the model picker, '+' button, voice, queue tray, or any action button should NOT expand the chat drawer.
    if (
      target.closest(
        "button, [data-testid='composer-queue-tray'], [data-composer-model-trigger], [role='button'], [data-slot='popover-content'], [role='dialog'], [role='listbox'], [role='menu']",
      )
    ) {
      return;
    }
    if (!isControlled) setLocalOpen(true);
    onFloatingComposerInteract?.();
  };

  const isBottomFloating = floating && !isRightPanel;

  // Keep an identical outer/card/composer element hierarchy across Chat mode,
  // right-sidebar docked/floating mode, and bottom floating mode so toggling modes or
  // placements never unmounts and remounts `composer` (preserving draft/focus state).
  return (
    <FileDropZoneContext value={floating ? floatingCardEl : dropZone}>
      <div
        ref={floatingContainerRef}
        data-floating-placement={floating ? (isRightPanel ? "right" : "bottom") : undefined}
        className={
          isRightFloating
            ? `pointer-events-none absolute inset-x-0 bottom-6 ${rightTopOffsetClass} z-40 flex flex-col items-end justify-end px-5`
            : isBottomFloating
              ? "pointer-events-none absolute inset-x-0 bottom-4 top-6 z-40 flex flex-col items-center justify-end px-4"
              : "contents"
        }
      >
        {isBottomFloating && !effectiveOpen && floatingStatus ? (
          <button
            type="button"
            data-testid="floating-collapsed-status"
            onClick={() => {
              if (!isControlled) setLocalOpen(true);
              onFloatingComposerInteract?.();
            }}
            className="pointer-events-auto mb-2 flex w-full max-w-[620px] items-center bg-transparent px-3 text-left transition-opacity duration-150 hover:opacity-80 focus:outline-none"
          >
            {floatingStatus}
          </button>
        ) : null}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: floating chat card delegates header drag/double-click reset and focus-expand capture */}
        <div
          ref={setFloatingCardNode}
          data-testid={
            isRightDocked
              ? "docked-right-chat-panel"
              : isRightFloating
                ? "floating-right-chat-panel"
                : undefined
          }
          data-floating-chat-drop-zone={floating ? "true" : undefined}
          data-floating-placement={isRightPanel ? "right" : undefined}
          data-dragging={isRightFloating && draggingPosition ? "true" : undefined}
          style={
            isRightDocked
              ? ({
                  "--floating-right-width": `${rightWidth}px`,
                  width: "min(var(--floating-right-width, 350px), 44vw)",
                  willChange: resizing ? "width" : undefined,
                } as CSSProperties)
              : isRightFloating
                ? ({
                    "--floating-right-width": `${rightWidth}px`,
                    width: "min(var(--floating-right-width, 350px), calc(100vw - 40px))",
                    ...(rightHeight !== null ? { height: `${rightHeight}px` } : {}),
                    transform: `translate3d(${rightOffset.x}px, ${rightOffset.y}px, 0)`,
                    willChange:
                      draggingPosition || resizing ? "transform, width, height" : undefined,
                  } as CSSProperties)
                : isBottomFloating
                  ? ({ "--floating-drawer-height": `${drawerHeight}px` } as CSSProperties)
                  : undefined
          }
          onPointerDown={isRightFloating ? handleRightPanelPointerDown : undefined}
          onDoubleClick={isRightFloating ? handleRightPanelDoubleClick : undefined}
          onPointerDownCapture={
            isBottomFloating && !effectiveOpen ? handleCollapsedComposerInteract : undefined
          }
          onFocusCapture={
            isBottomFloating && !effectiveOpen ? handleCollapsedComposerInteract : undefined
          }
          className={
            isRightDocked
              ? "rk-canvas-floating-dock--right relative z-20 flex h-full shrink-0 flex-col overflow-hidden border-s border-black/[0.08] bg-white dark:border-border dark:bg-card"
              : isRightFloating
                ? `rk-canvas-floating-dock--right pointer-events-auto relative flex flex-col overflow-hidden rounded-[24px] border border-black/[0.08] bg-white shadow-[0_18px_48px_rgba(20,21,24,0.12),0_2px_10px_rgba(20,21,24,0.05)] dark:border-border dark:bg-card ${
                    rightHeight === null ? "h-full" : ""
                  }`
                : isBottomFloating
                  ? "pointer-events-auto relative w-full max-w-[620px]"
                  : "contents"
          }
        >
          {isRightPanel ? (
            <button
              type="button"
              data-testid="floating-right-resize-handle"
              aria-label={t`Drag to resize chat width`}
              title={t`Drag horizontally to resize, double-click to reset`}
              onPointerDown={startRightWidthResizeDrag}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const reset = clampRightPanelWidth(DEFAULT_RIGHT_PANEL_WIDTH);
                setRightWidth(reset);
                writeSavedRightPanelWidth(reset);
              }}
              className="group/resize-x absolute inset-y-6 start-0 z-20 flex w-2.5 cursor-ew-resize touch-none items-center justify-start ps-0.5 outline-none"
            >
              <span
                aria-hidden="true"
                className={`w-[2.5px] rounded-full transition-[height,opacity,background-color] duration-150 ${
                  resizing
                    ? "h-12 bg-foreground/40 opacity-100"
                    : "h-8 bg-foreground/22 opacity-0 group-hover/resize-x:opacity-100 group-focus-visible/resize-x:opacity-100"
                }`}
              />
            </button>
          ) : null}
          {isRightFloating ? (
            <button
              type="button"
              data-testid="floating-right-height-handle"
              aria-label={t`Drag to resize chat window`}
              title={t`Drag vertically to resize, double-click to reset`}
              onPointerDown={startRightHeightResizeDrag}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setRightHeight(null);
                writeSavedRightHeight(null);
              }}
              className="group/resize-y absolute inset-x-8 top-0 z-20 flex h-2.5 cursor-ns-resize touch-none items-start justify-center pt-0.5 outline-none"
            >
              <span
                aria-hidden="true"
                className={`h-[2.5px] rounded-full transition-[width,opacity,background-color] duration-150 ${
                  resizing
                    ? "w-12 bg-foreground/40 opacity-100"
                    : "w-8 bg-foreground/22 opacity-0 group-hover/resize-y:opacity-100 group-focus-visible/resize-y:opacity-100"
                }`}
              />
            </button>
          ) : null}
          {/* Keep the mini-chat transcript mounted once and pre-rasterized via inert for smooth 120Hz GPU translate/opacity animation */}
          {isRightPanel ? (
            floatingDrawer ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{floatingDrawer}</div>
            ) : null
          ) : isBottomFloating && floatingDrawer ? (
            <div
              aria-hidden={!effectiveOpen || undefined}
              inert={!effectiveOpen}
              style={{
                contain: "layout paint style",
                willChange: "transform, opacity",
                transform: effectiveOpen ? "translate3d(0, 0, 0)" : "translate3d(0, 18px, 0)",
                opacity: effectiveOpen ? 1 : 0,
                transition: resizing
                  ? "none"
                  : effectiveOpen
                    ? "transform 260ms cubic-bezier(0.32, 0.72, 0, 1), opacity 200ms cubic-bezier(0.2, 0, 0, 1)"
                    : "transform 240ms cubic-bezier(0.32, 0.72, 0, 1), opacity 160ms cubic-bezier(0.2, 0, 0, 1)",
              }}
              className={`absolute inset-x-0 bottom-[calc(100%-1px)] z-[1] overflow-hidden rounded-t-[24px] border border-b-0 border-black/[0.08] bg-white shadow-[0_-10px_32px_rgba(20,21,24,0.09)] dark:border-border dark:bg-card ${
                effectiveOpen ? "pointer-events-auto" : "pointer-events-none"
              }`}
            >
              <button
                type="button"
                data-testid="floating-drawer-resize-handle"
                aria-label={t`Drag to resize chat window`}
                title={t`Drag vertically to resize, double-click to reset`}
                tabIndex={effectiveOpen ? 0 : -1}
                onPointerDown={startResizeDrag}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const reset = clampFloatingDrawerHeight(DEFAULT_FLOATING_DRAWER_HEIGHT);
                  setDrawerHeight(reset);
                  writeSavedFloatingDrawerHeight(reset);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  const delta = event.key === "ArrowUp" ? 40 : -40;
                  const next = clampFloatingDrawerHeight(drawerHeight + delta);
                  setDrawerHeight(next);
                  writeSavedFloatingDrawerHeight(next);
                }}
                className={`group/resize absolute inset-x-0 top-0 z-20 flex h-3 cursor-ns-resize touch-none items-start justify-center pt-1 outline-none ${
                  effectiveOpen ? "" : "pointer-events-none"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-[2.5px] rounded-full transition-[width,opacity,background-color] duration-150 ${
                    resizing
                      ? "w-12 bg-foreground/40 opacity-100"
                      : "w-8 bg-foreground/22 opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100"
                  }`}
                />
              </button>
              {hasOpened || effectiveOpen ? floatingDrawer : null}
            </div>
          ) : null}
          <div
            style={
              isBottomFloating
                ? {
                    transition: effectiveOpen
                      ? "border-radius 180ms cubic-bezier(0.32, 0.72, 0, 1), border-color 160ms ease-out"
                      : "border-radius 200ms cubic-bezier(0.32, 0.72, 0, 1) 50ms, border-color 180ms ease-out 40ms",
                  }
                : undefined
            }
            className={
              isRightPanel
                ? "rk-canvas-floating-composer rk-canvas-floating-composer--docked rk-canvas-floating-composer--right-card relative z-[2] mx-3 mb-3 mt-1.5 rounded-[18px] border border-black/[0.08] bg-white shadow-[0_2px_10px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card"
                : isBottomFloating
                  ? `rk-canvas-floating-composer rk-canvas-floating-composer--docked relative z-[2] border border-black/[0.08] bg-white shadow-[0_12px_36px_rgba(20,21,24,0.08),0_2px_6px_rgba(20,21,24,0.04)] dark:border-border dark:bg-card ${
                      effectiveOpen
                        ? "rk-canvas-floating-composer--expanded rounded-b-[24px] border-t-black/[0.06] dark:border-t-border/70"
                        : "rounded-[24px]"
                    }`
                  : "contents"
            }
          >
            {composer}
          </div>
        </div>
      </div>
    </FileDropZoneContext>
  );
}
