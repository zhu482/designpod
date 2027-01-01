import { useCallback, useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { clampZoomColumns } from "./layout-engine";

export type VisualGalleryViewMode = "masonry" | "infinite";

const VIEW_MODE_STORAGE_KEY = "loom:visual-gallery-view-mode:v1";

function readPersistedViewMode(): VisualGalleryViewMode {
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (raw === "infinite" || raw === "masonry") return raw;
  } catch {
    // Ignore restricted storage environments
  }
  return "masonry";
}

function writePersistedViewMode(mode: VisualGalleryViewMode): void {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore restricted storage environments
  }
}

export interface UseGalleryZoomOptions {
  readonly enabled: boolean;
  readonly autoColumns: number;
  readonly scrollContainer: HTMLElement | null;
}

export interface GalleryViewModeController {
  readonly viewMode: VisualGalleryViewMode;
  readonly isInfiniteMode: boolean;
  readonly entryColumns: number;
  readonly setViewMode: (mode: VisualGalleryViewMode) => void;
}

/**
 * Manages the clean split between standard Masonry waterfall (default) and
 * the 2D Infinite Wall mode, persisting user preference in localStorage and
 * allowing seamless trackpad pinch-to-zoom entry directly from Masonry mode.
 */
export function useGalleryZoom({
  enabled,
  autoColumns,
  scrollContainer,
}: UseGalleryZoomOptions): GalleryViewModeController {
  const [viewMode, setViewModeState] = useState<VisualGalleryViewMode>(() =>
    readPersistedViewMode(),
  );
  const [entryColumns, setEntryColumns] = useState<number>(() => Math.max(6, autoColumns));

  const isInfiniteMode = enabled && viewMode === "infinite";

  const setViewMode = useCallback(
    (next: VisualGalleryViewMode) => {
      if (next === "infinite") {
        setEntryColumns(Math.max(6, autoColumns));
      }
      setViewModeState(next);
      writePersistedViewMode(next);
    },
    [autoColumns],
  );

  // Seamless pinch-to-zoom entry: pinching out inside Masonry mode smoothly enters Infinite Wall
  useEventListener(
    enabled && viewMode === "masonry" ? scrollContainer : null,
    "wheel",
    (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      // Start infinite canvas at a slightly wider view than current masonry columns so the transition feels continuous
      const initial = clampZoomColumns(e.deltaY > 0 ? autoColumns + 2 : autoColumns);
      setEntryColumns(initial);
      setViewModeState("infinite");
      writePersistedViewMode("infinite");
    },
    { passive: false },
  );

  return {
    viewMode,
    isInfiniteMode,
    entryColumns,
    setViewMode,
  };
}
