import { useLingui } from "@lingui/react/macro";
import type { CSSProperties, ReactNode, PointerEvent as ReactPointerEvent, RefObject } from "react";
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

const FLOATING_DRAWER_HEIGHT_KEY = "loom.canvas.floatingChatHeight";
const DEFAULT_FLOATING_DRAWER_HEIGHT = 340;
const MIN_FLOATING_DRAWER_HEIGHT = 160;
/** Top bar (56) + top safe gap (24) + bottom gap (16) + drawer header (44) + composer (~120). */
const FLOATING_DRAWER_CHROME_RESERVE = 260;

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
        <AttachmentPlaybackPausedContext value={drawerOpen || covered}>
          {children}
        </AttachmentPlaybackPausedContext>
      </div>
      {composer ? (
        <FloatingCanvasDock
          floating={floatingComposer}
          dropZone={dropZone}
          floatingDrawerEnabled={floatingDrawerEnabled}
          floatingDrawerOpen={floatingDrawerOpen}
          floatingDrawerControllerRef={floatingDrawerControllerRef}
          floatingDrawer={floatingDrawer}
          floatingStatus={floatingStatus}
          onFloatingComposerInteract={onFloatingComposerInteract}
          onFloatingDrawerClose={onFloatingDrawerClose}
          composer={composer}
        />
      ) : null}
    </main>
  );
}

function FloatingCanvasDock({
  floating,
  dropZone,
  floatingDrawerEnabled = true,
  floatingDrawerOpen,
  floatingDrawerControllerRef,
  floatingDrawer,
  floatingStatus,
  onFloatingComposerInteract,
  onFloatingDrawerClose,
  composer,
}: {
  floating: boolean;
  dropZone: HTMLElement | null;
  floatingDrawerEnabled?: boolean;
  floatingDrawerOpen?: boolean;
  floatingDrawerControllerRef?: RefObject<FloatingDrawerController | null>;
  floatingDrawer?: ReactNode;
  floatingStatus?: ReactNode;
  onFloatingComposerInteract?: () => void;
  onFloatingDrawerClose?: () => void;
  composer: ReactNode;
}) {
  const { t } = useLingui();
  const isControlled = floatingDrawerOpen !== undefined;
  const [localOpen, setLocalOpen] = useState(false);
  const effectiveOpen =
    floating && floatingDrawerEnabled && (isControlled ? floatingDrawerOpen : localOpen);
  const effectiveOpenRef = useRef(effectiveOpen);
  effectiveOpenRef.current = effectiveOpen;

  const floatingCardRef = useRef<HTMLDivElement>(null);
  const [floatingCardEl, setFloatingCardEl] = useState<HTMLElement | null>(null);
  const setFloatingCardNode = useCallback((node: HTMLDivElement | null) => {
    floatingCardRef.current = node;
    setFloatingCardEl(node);
  }, []);
  const [hasOpened, setHasOpened] = useState(effectiveOpen);
  const [drawerHeight, setDrawerHeight] = useState<number>(() => readSavedFloatingDrawerHeight());
  const [resizing, setResizing] = useState(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const prevEffectiveOpenRef = useRef(effectiveOpen);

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
  }, [floatingDrawerControllerRef, isControlled, onFloatingComposerInteract, onFloatingDrawerClose]);

  useEffect(() => {
    const onResize = () => {
      setDrawerHeight((prev) => clampFloatingDrawerHeight(prev));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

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

  // Collapse the expanded canvas chat popover when clicking outside on the canvas.
  useEffect(() => {
    if (!effectiveOpen) return;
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
  }, [effectiveOpen, isControlled, onFloatingDrawerClose]);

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

  return (
    <FileDropZoneContext value={floating ? floatingCardEl : dropZone}>
      <div
        className={
          floating
            ? "pointer-events-none absolute inset-x-0 bottom-4 top-6 z-40 flex flex-col items-center justify-end px-4"
            : "contents"
        }
      >
        {floating && !effectiveOpen && floatingStatus ? (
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
        <div
          ref={setFloatingCardNode}
          data-floating-chat-drop-zone={floating ? "true" : undefined}
          style={floating ? ({ "--floating-drawer-height": `${drawerHeight}px` } as CSSProperties) : undefined}
          onPointerDownCapture={
            floating && !effectiveOpen ? handleCollapsedComposerInteract : undefined
          }
          onFocusCapture={
            floating && !effectiveOpen ? handleCollapsedComposerInteract : undefined
          }
          className={floating ? "pointer-events-auto relative w-full max-w-[620px]" : "contents"}
        >
          {/* Keep the mini-chat transcript mounted once and pre-rasterized via inert for smooth 120Hz GPU translate/opacity animation */}
          {floating && floatingDrawer ? (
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
                  className={`h-1 rounded-full transition-[width,opacity,background-color] duration-150 ${
                    resizing
                      ? "w-14 bg-foreground/45 opacity-100"
                      : "w-9 bg-foreground/25 opacity-0 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100"
                  }`}
                />
              </button>
              {hasOpened || effectiveOpen ? floatingDrawer : null}
            </div>
          ) : null}
          <div
            style={
              floating
                ? {
                    transition: effectiveOpen
                      ? "border-radius 180ms cubic-bezier(0.32, 0.72, 0, 1), border-color 160ms ease-out"
                      : "border-radius 200ms cubic-bezier(0.32, 0.72, 0, 1) 50ms, border-color 180ms ease-out 40ms",
                  }
                : undefined
            }
            className={
              floating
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
