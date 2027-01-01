import type { KeyboardEvent, PointerEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import type { GalleryColorName, GalleryColorPick } from "./color-bar-model";
import { colorBarRgb, colorPickAt } from "./color-bar-model";

const KEY_STEP = 0.01;

export function GalleryColorBar({
  value,
  onChange,
  onArm,
  commitIntervalMs,
  ariaLabel,
  nameOf,
}: {
  value: GalleryColorPick | null;
  onChange: (pick: GalleryColorPick | null) => void;
  /** Called when the pointer or focus first reaches the bar, so results can be prepared early. */
  onArm?: () => void;
  /** While dragging, results refresh at most this often; releasing always applies the final color. */
  commitIntervalMs: number;
  ariaLabel: string;
  nameOf: (name: GalleryColorName) => string;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const lastCommitRef = useRef({ at: 0, hex: "" });
  const [draft, setDraft] = useState<GalleryColorPick | null>(null);
  const [hover, setHover] = useState<GalleryColorPick | null>(null);
  const shown = draft ?? value;
  const tip = draft ?? hover;

  useLayoutEffect(() => {
    const bar = barRef.current;
    const canvas = canvasRef.current;
    if (!bar || !canvas) return;
    const paint = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(bar.clientWidth * dpr));
      const height = Math.max(1, Math.round(bar.clientHeight * dpr));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const row = ctx.createImageData(width, 1);
      for (let x = 0; x < width; x += 1) {
        const [r, g, b] = colorBarRgb(x / Math.max(1, width - 1));
        row.data.set([r, g, b, 255], x * 4);
      }
      for (let y = 0; y < height; y += 1) ctx.putImageData(row, 0, y);
    };
    paint();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(paint);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const pickFrom = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return colorPickAt((event.clientX - rect.left) / Math.max(1, rect.width));
  };

  const commit = (pick: GalleryColorPick | null) => {
    const hex = pick?.hex ?? "";
    lastCommitRef.current.at = performance.now();
    if (hex === lastCommitRef.current.hex) return;
    lastCommitRef.current.hex = hex;
    onChange(pick);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    lastCommitRef.current.hex = value?.hex ?? "";
    const pick = pickFrom(event);
    setDraft(pick);
    commit(pick);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pick = pickFrom(event);
    setHover(pick);
    if (!draggingRef.current) return;
    setDraft(pick);
    if (performance.now() - lastCommitRef.current.at >= commitIntervalMs) commit(pick);
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (draft) commit(draft);
    setDraft(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    lastCommitRef.current.hex = value?.hex ?? "";
    if (event.key === "Escape" || event.key === "Backspace" || event.key === "Delete") {
      if (value) {
        event.preventDefault();
        commit(null);
      }
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = (event.shiftKey ? 5 : 1) * KEY_STEP * (event.key === "ArrowRight" ? 1 : -1);
    commit(colorPickAt((value?.position ?? 0.5) + step));
  };

  const thumbStyle = shown
    ? {
        left: `${shown.position * 100}%`,
        backgroundColor: shown.hex,
      }
    : undefined;

  return (
    <div className="rounded-full bg-background p-1 dark:bg-secondary/75">
      <div
        ref={barRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown ? Math.round(shown.position * 100) : undefined}
        aria-valuetext={shown ? nameOf(shown.name) : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerEnter={onArm}
        onFocus={onArm}
        onPointerLeave={() => setHover(null)}
        onKeyDown={handleKeyDown}
        className="group relative h-[22px] cursor-pointer touch-none select-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <canvas ref={canvasRef} className="block size-full rounded-full" />
        <span
          aria-hidden="true"
          style={thumbStyle}
          className={`pointer-events-none absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white shadow-[0_0_0_1px_rgba(20,21,24,0.14),0_3px_10px_rgba(20,21,24,0.28)] ${
            shown ? "scale-100 opacity-100" : "scale-0 opacity-0"
          } ${
            draft
              ? "scale-110 transition-transform duration-120 ease-out"
              : "transition-[left,background-color,transform,opacity] duration-240 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
          }`}
        />
        {tip ? (
          <span
            aria-hidden="true"
            style={{ left: `clamp(1.25rem, ${tip.position * 100}%, calc(100% - 1.25rem))` }}
            className="pointer-events-none absolute top-[calc(100%+10px)] -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-caption font-medium text-primary-foreground shadow-xs"
          >
            {nameOf(tip.name)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
