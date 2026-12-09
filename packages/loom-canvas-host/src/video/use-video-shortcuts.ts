import React from "react";
import { deleteClips, duplicateClip, splitClipAtTime } from "./engine";
import type { PlaybackClock } from "./playback-clock";
import type { LoomVideoProject } from "./types";

export function useVideoStudioShortcuts(opts: {
  disabled: boolean;
  clock: PlaybackClock;
  selectedClipId: string | null;
  setSelectedClipId: React.Dispatch<React.SetStateAction<string | null>>;
  updateProject: (
    updater: (prev: LoomVideoProject) => LoomVideoProject,
    coalesceKey?: string,
  ) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
}): void {
  const {
    disabled,
    clock,
    selectedClipId,
    setSelectedClipId,
    updateProject,
    onUndo,
    onRedo,
    onToggleLeft,
    onToggleRight,
  } = opts;

  React.useEffect(() => {
    if (disabled) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (ev.code === "Space") {
        ev.preventDefault();
        clock.toggle();
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        if (ev.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "d" && selectedClipId) {
        ev.preventDefault();
        updateProject((prev) => {
          const res = duplicateClip(prev, selectedClipId);
          if (res.duplicateId) setSelectedClipId(res.duplicateId);
          return res.project;
        });
        return;
      }
      if (ev.key.toLowerCase() === "s" && !ev.metaKey && !ev.ctrlKey && selectedClipId) {
        ev.preventDefault();
        const t = clock.getTime();
        updateProject((prev) => {
          const res = splitClipAtTime(prev, selectedClipId, t);
          if (res.rightClipId) setSelectedClipId(res.rightClipId);
          return res.project;
        });
        return;
      }
      if (ev.key === "Escape" && selectedClipId) {
        ev.preventDefault();
        setSelectedClipId(null);
        return;
      }
      if ((ev.key === "Delete" || ev.key === "Backspace") && selectedClipId) {
        ev.preventDefault();
        updateProject((prev) => deleteClips(prev, [selectedClipId]));
        setSelectedClipId(null);
        return;
      }
      if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        if (ev.shiftKey) clock.seek(clock.getTime() - 1);
        else clock.stepFrame(-1);
        return;
      }
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        if (ev.shiftKey) clock.seek(clock.getTime() + 1);
        else clock.stepFrame(1);
        return;
      }
      if (ev.key === "Home") {
        ev.preventDefault();
        clock.jumpStart();
      } else if (ev.key === "End") {
        ev.preventDefault();
        clock.jumpEnd();
      } else if (ev.key === "[") {
        ev.preventDefault();
        onToggleLeft();
      } else if (ev.key === "]") {
        ev.preventDefault();
        onToggleRight();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    clock,
    disabled,
    onRedo,
    onToggleLeft,
    onToggleRight,
    onUndo,
    selectedClipId,
    setSelectedClipId,
    updateProject,
  ]);
}
