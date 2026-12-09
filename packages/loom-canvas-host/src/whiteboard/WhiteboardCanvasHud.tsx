import type { PlaitBoard } from "@plait/core";
import { ATTACHED_ELEMENT_CLASS_NAME, BoardTransforms } from "@plait/core";
import { Maximize2, Minus, Plus, Redo2, SlidersHorizontal, Undo2 } from "lucide-react";
import React from "react";
import { pickLocaleText } from "../locale-utils";
import type {
  WhiteboardAppearance,
  WhiteboardBgPattern,
  WhiteboardBgTone,
} from "./WhiteboardBackground";

export interface WhiteboardCanvasHudHandle {
  syncZoom: (zoom: number) => void;
  syncHistory: (board: PlaitBoard | null) => void;
}

export interface WhiteboardCanvasHudProps {
  boardRef: React.RefObject<PlaitBoard | null>;
  initialZoom: number;
  appearance: WhiteboardAppearance;
  onAppearanceChange: (patch: Partial<WhiteboardAppearance>) => void;
  readOnly?: boolean | undefined;
  locale?: string | null | undefined;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15;

const PATTERN_OPTIONS: ReadonlyArray<{ id: WhiteboardBgPattern; zh: string; en: string }> = [
  { id: "dots", zh: "点阵", en: "Dots" },
  { id: "grid", zh: "网格", en: "Grid" },
  { id: "none", zh: "纯净", en: "Clean" },
];

const TONE_OPTIONS: ReadonlyArray<{ id: WhiteboardBgTone; zh: string; en: string }> = [
  { id: "pure", zh: "纯白", en: "White" },
  { id: "default", zh: "雾灰", en: "Mist" },
  { id: "warm-gray", zh: "暖灰", en: "Warm" },
  { id: "cool-gray", zh: "冷灰", en: "Cool" },
];

/**
 * Unified Ethereal Mist bottom-left canvas HUD capsule matching ODB main canvas
 * (`LoomCanvasStage.tsx` CanvasBottomHudCapsule):
 * `[ 100% | Fit | Undo | Redo | Appearance Popover (Zoom · Background · Tone) ]`
 *
 * Replaces Drawnix's built-in `app-toolbar`, `zoom-toolbar`, and `theme-toolbar`.
 * Zoom label updates are ref-driven so active pan/zoom triggers zero React re-renders.
 */
export const WhiteboardCanvasHud = React.forwardRef<
  WhiteboardCanvasHudHandle,
  WhiteboardCanvasHudProps
>(function WhiteboardCanvasHud(
  { boardRef, initialZoom, appearance, onAppearanceChange, readOnly, locale },
  ref,
) {
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [historyState, setHistoryState] = React.useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });

  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const zoomTextRef = React.useRef<HTMLSpanElement | null>(null);
  const currentZoomRef = React.useRef<number>(
    Number.isFinite(initialZoom) && initialZoom > 0 ? initialZoom : 1,
  );
  const lastHistoryRef = React.useRef({ canUndo: false, canRedo: false });

  const updateZoomDom = React.useCallback((zoom: number) => {
    const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    currentZoomRef.current = safeZoom;
    if (zoomTextRef.current) {
      zoomTextRef.current.textContent = `${Math.round(safeZoom * 100)}%`;
    }
  }, []);

  const syncHistory = React.useCallback((board: PlaitBoard | null) => {
    const canUndo = Boolean(
      board && !board.options?.readonly && (board.history?.undos?.length ?? 0) > 0,
    );
    const canRedo = Boolean(
      board && !board.options?.readonly && (board.history?.redos?.length ?? 0) > 0,
    );
    if (lastHistoryRef.current.canUndo === canUndo && lastHistoryRef.current.canRedo === canRedo) {
      return;
    }
    lastHistoryRef.current = { canUndo, canRedo };
    setHistoryState({ canUndo, canRedo });
  }, []);

  React.useImperativeHandle(
    ref,
    () => ({
      syncZoom: updateZoomDom,
      syncHistory,
    }),
    [syncHistory, updateZoomDom],
  );

  React.useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setSettingsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSettingsOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [settingsOpen]);

  const applyZoom = (nextZoom: number) => {
    const board = boardRef.current;
    if (!board) return;
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
    try {
      BoardTransforms.updateZoom(board, clamped);
      updateZoomDom(clamped);
    } catch {
      // ignore mock board without zoom implementation
    }
  };

  const handleFitView = () => {
    const board = boardRef.current;
    if (!board) return;
    try {
      BoardTransforms.fitViewport(board);
      if (typeof board.viewport?.zoom === "number") {
        updateZoomDom(board.viewport.zoom);
      }
    } catch {
      // ignore mock board
    }
  };

  const handleUndo = () => {
    const board = boardRef.current;
    if (!board || readOnly) return;
    try {
      board.undo();
      syncHistory(board);
    } catch {
      // ignore mock board
    }
  };

  const handleRedo = () => {
    const board = boardRef.current;
    if (!board || readOnly) return;
    try {
      board.redo();
      syncHistory(board);
    } catch {
      // ignore mock board
    }
  };

  return (
    <div
      ref={rootRef}
      data-loom-wb-hud
      className={`loom-wb-hud ${settingsOpen ? "is-open" : ""} ${ATTACHED_ELEMENT_CLASS_NAME}`}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="loom-wb-hud-zoom-btn"
        data-wb-tip={pickLocaleText(locale, "重置缩放 100% — ⌘0", "Reset Zoom 100% — ⌘0")}
        data-wb-tip-align="start"
        aria-label={pickLocaleText(locale, "重置缩放", "Reset zoom to 100%")}
        onClick={() => applyZoom(1)}
      >
        <span ref={zoomTextRef}>{`${Math.round(currentZoomRef.current * 100)}%`}</span>
      </button>

      <button
        type="button"
        className="loom-wb-hud-icon-btn"
        data-wb-tip={pickLocaleText(locale, "适应画布 — ⌘1", "Fit View — ⌘1")}
        aria-label={pickLocaleText(locale, "适应画布", "Fit view")}
        onClick={handleFitView}
      >
        <Maximize2 size={12.5} strokeWidth={1.9} />
      </button>

      <span className="loom-wb-hud-sep" aria-hidden="true" />

      <button
        type="button"
        className="loom-wb-hud-icon-btn"
        disabled={readOnly || !historyState.canUndo}
        data-wb-tip={pickLocaleText(locale, "撤销 — ⌘Z", "Undo — ⌘Z")}
        aria-label={pickLocaleText(locale, "撤销", "Undo")}
        onClick={handleUndo}
      >
        <Undo2 size={13.5} strokeWidth={1.9} />
      </button>

      <button
        type="button"
        className="loom-wb-hud-icon-btn"
        disabled={readOnly || !historyState.canRedo}
        data-wb-tip={pickLocaleText(locale, "重做 — ⇧⌘Z", "Redo — ⇧⌘Z")}
        aria-label={pickLocaleText(locale, "重做", "Redo")}
        onClick={handleRedo}
      >
        <Redo2 size={13.5} strokeWidth={1.9} />
      </button>

      <span className="loom-wb-hud-sep" aria-hidden="true" />

      <button
        type="button"
        className={`loom-wb-hud-icon-btn ${settingsOpen ? "is-active" : ""}`}
        data-wb-tip={pickLocaleText(locale, "画布外观与缩放", "Canvas Appearance & Zoom")}
        aria-label={pickLocaleText(locale, "画布外观与缩放", "Canvas appearance & zoom")}
        aria-expanded={settingsOpen}
        onClick={() => setSettingsOpen((prev) => !prev)}
      >
        <SlidersHorizontal size={12.5} strokeWidth={1.9} />
      </button>

      {settingsOpen ? (
        <div
          className="loom-wb-hud-popover"
          role="dialog"
          aria-label={pickLocaleText(locale, "画布外观设置", "Canvas appearance settings")}
        >
          <div className="loom-wb-hud-section">
            <span className="loom-wb-hud-section-label">
              {pickLocaleText(locale, "视图缩放", "Zoom")}
            </span>
            <div className="loom-wb-hud-zoom-row">
              <button
                type="button"
                className="loom-wb-hud-mini-btn"
                aria-label={pickLocaleText(locale, "缩小", "Zoom out")}
                onClick={() => applyZoom(currentZoomRef.current - ZOOM_STEP)}
              >
                <Minus size={13} strokeWidth={2} />
              </button>
              <button
                type="button"
                className="loom-wb-hud-mini-btn is-grow"
                onClick={() => applyZoom(1)}
              >
                100%
              </button>
              <button
                type="button"
                className="loom-wb-hud-mini-btn"
                aria-label={pickLocaleText(locale, "放大", "Zoom in")}
                onClick={() => applyZoom(currentZoomRef.current + ZOOM_STEP)}
              >
                <Plus size={13} strokeWidth={2} />
              </button>
            </div>
          </div>

          <span className="loom-wb-hud-divider" aria-hidden="true" />

          <div className="loom-wb-hud-section">
            <span className="loom-wb-hud-section-label">
              {pickLocaleText(locale, "背景样式", "Background Style")}
            </span>
            <div className="loom-wb-hud-segment is-cols-3">
              {PATTERN_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`loom-wb-hud-seg-btn ${appearance.background === opt.id ? "is-selected" : ""}`}
                  onClick={() => onAppearanceChange({ background: opt.id })}
                >
                  {pickLocaleText(locale, opt.zh, opt.en)}
                </button>
              ))}
            </div>
          </div>

          <div className="loom-wb-hud-section">
            <span className="loom-wb-hud-section-label">
              {pickLocaleText(locale, "画布色调", "Canvas Tone")}
            </span>
            <div className="loom-wb-hud-segment is-cols-4">
              {TONE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`loom-wb-hud-seg-btn ${appearance.tone === opt.id ? "is-selected" : ""}`}
                  onClick={() => onAppearanceChange({ tone: opt.id })}
                >
                  {pickLocaleText(locale, opt.zh, opt.en)}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
});
