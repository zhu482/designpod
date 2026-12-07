import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  ArrowUpRight,
  Check,
  Copy,
  FolderPlus,
  Image as ImagePlus,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type ScreenshotAnnotationTool = "none" | "rect" | "arrow" | "text";

export type ScreenshotActionKind = "send-to-ai" | "add-to-canvas" | "save-to-library" | "copy";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type AnnotationItem =
  | {
      id: string;
      type: "rect";
      color: string;
      x: number;
      y: number;
      w: number;
      h: number;
      note?: string;
    }
  | {
      id: string;
      type: "arrow";
      color: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      note?: string;
    }
  | { id: string; type: "text"; color: string; x: number; y: number; note: string };

const COLORS = [
  { id: "red", value: "#EF4444", label: msg`Red` },
  { id: "amber", value: "#F59E0B", label: msg`Amber` },
  { id: "blue", value: "#2563EB", label: msg`Blue` },
  { id: "obsidian", value: "#18191B", label: msg`Obsidian` },
] as const;

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface LoomScreenshotOverlayProps {
  imageDataUrl: string;
  imageWidth: number;
  imageHeight: number;
  onClose: () => void;
  onAction: (
    action: ScreenshotActionKind,
    result: { dataUrl: string; width: number; height: number },
  ) => Promise<void> | void;
}

function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function getNoteAnchor(item: AnnotationItem, sel: Rect): { x: number; y: number } {
  if (item.type === "rect") {
    const belowY = item.y + item.h + 8;
    const useAbove = belowY + 34 > sel.h && item.y > 38;
    return {
      x: clamp(item.x, 4, Math.max(4, sel.w - 180)),
      y: useAbove ? Math.max(4, item.y - 34) : Math.min(Math.max(4, sel.h - 32), belowY),
    };
  }
  if (item.type === "arrow") {
    return {
      x: clamp(item.x1 - 8, 4, Math.max(4, sel.w - 180)),
      y: clamp(item.y1 - 14, 4, Math.max(4, sel.h - 32)),
    };
  }
  return {
    x: clamp(item.x, 4, Math.max(4, sel.w - 180)),
    y: clamp(item.y, 4, Math.max(4, sel.h - 32)),
  };
}

export function LoomScreenshotOverlay({
  imageDataUrl,
  imageWidth,
  imageHeight,
  onClose,
  onAction,
}: LoomScreenshotOverlayProps) {
  const { t, i18n } = useLingui();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const noteInputRef = useRef<HTMLInputElement | null>(null);

  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [selection, setSelection] = useState<Rect | null>(null);
  const [tool, setTool] = useState<ScreenshotAnnotationTool>("none");
  const [color, setColor] = useState<string>(COLORS[0].value);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [draftAnnotation, setDraftAnnotation] = useState<AnnotationItem | null>(null);
  const [noteEditor, setNoteEditor] = useState<
    | null
    | {
        mode: "edit";
        id: string;
        x: number;
        y: number;
        color: string;
        value: string;
      }
    | {
        mode: "new-text";
        relX: number;
        relY: number;
        x: number;
        y: number;
        color: string;
        value: string;
      }
  >(null);
  const [busyAction, setBusyAction] = useState<ScreenshotActionKind | null>(null);

  const dragRef = useRef<
    | null
    | { mode: "create"; startX: number; startY: number }
    | { mode: "move"; startX: number; startY: number; origin: Rect }
    | { mode: "resize"; handle: ResizeHandle; startX: number; startY: number; origin: Rect }
    | { mode: "draw"; startX: number; startY: number; id: string }
  >(null);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (noteEditor) {
      requestAnimationFrame(() => {
        noteInputRef.current?.focus();
        noteInputRef.current?.select();
      });
    }
  }, [noteEditor?.mode, noteEditor && "id" in noteEditor ? noteEditor.id : noteEditor?.x]);

  const commitNoteEditor = useCallback(
    (save: boolean) => {
      if (!noteEditor) return;
      const value = noteEditor.value.trim();
      if (save) {
        if (noteEditor.mode === "edit") {
          setAnnotations(
            (prev) =>
              prev
                .map((item) => {
                  if (item.id !== noteEditor.id) return item;
                  if (item.type === "text") {
                    return value ? { ...item, note: value } : null;
                  }
                  return { ...item, note: value || undefined };
                })
                .filter(Boolean) as AnnotationItem[],
          );
        } else if (value) {
          setAnnotations((prev) => [
            ...prev,
            {
              id: `text-${Date.now().toString(36)}`,
              type: "text",
              color: noteEditor.color,
              x: noteEditor.relX,
              y: noteEditor.relY,
              note: value,
            },
          ]);
        }
      }
      setNoteEditor(null);
    },
    [noteEditor],
  );

  const openEditorForItem = useCallback(
    (item: AnnotationItem, sel: Rect) => {
      const anchor = getNoteAnchor(item, sel);
      setNoteEditor({
        mode: "edit",
        id: item.id,
        x: clamp(sel.x + anchor.x, 12, Math.max(12, viewport.w - 252)),
        y: clamp(sel.y + anchor.y, 12, Math.max(12, viewport.h - 48)),
        color: item.color,
        value: item.note ?? "",
      });
    },
    [viewport.h, viewport.w],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (noteEditor) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (!selection) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setAnnotations((prev) => prev.slice(0, -1));
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === "1") setTool((t) => (t === "rect" ? "none" : "rect"));
        else if (e.key === "2") setTool((t) => (t === "arrow" ? "none" : "arrow"));
        else if (e.key === "3") setTool((t) => (t === "text" ? "none" : "text"));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [noteEditor, onClose, selection]);

  const renderCroppedImage = useCallback(async (): Promise<{
    dataUrl: string;
    width: number;
    height: number;
  } | null> => {
    if (!selection || selection.w < 4 || selection.h < 4) return null;
    const img = imgRef.current;
    if (!img) return null;

    const natW = img.naturalWidth || imageWidth || viewport.w;
    const natH = img.naturalHeight || imageHeight || viewport.h;
    const scaleX = natW / viewport.w;
    const scaleY = natH / viewport.h;

    const sx = Math.round(selection.x * scaleX);
    const sy = Math.round(selection.y * scaleY);
    const sw = Math.max(1, Math.round(selection.w * scaleX));
    const sh = Math.max(1, Math.round(selection.h * scaleY));

    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    const k = (scaleX + scaleY) / 2;

    for (const item of annotations) {
      ctx.save();
      if (item.type === "rect") {
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2.5 * k;
        ctx.shadowColor = "rgba(0,0,0,0.22)";
        ctx.shadowBlur = 4 * k;
        drawRoundedRect(
          ctx,
          item.x * scaleX,
          item.y * scaleY,
          item.w * scaleX,
          item.h * scaleY,
          4 * k,
        );
        ctx.stroke();
      } else if (item.type === "arrow") {
        const x1 = item.x1 * scaleX;
        const y1 = item.y1 * scaleY;
        const x2 = item.x2 * scaleX;
        const y2 = item.y2 * scaleY;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len >= 4) {
          const angle = Math.atan2(dy, dx);
          const headLen = Math.min(16 * k, Math.max(10 * k, len * 0.25));
          const spread = Math.PI / 6.5;

          ctx.strokeStyle = item.color;
          ctx.fillStyle = item.color;
          ctx.lineWidth = 2.8 * k;
          ctx.lineCap = "round";
          ctx.shadowColor = "rgba(0,0,0,0.22)";
          ctx.shadowBlur = 4 * k;

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(
            x2 - Math.cos(angle) * (headLen * 0.55),
            y2 - Math.sin(angle) * (headLen * 0.55),
          );
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(
            x2 - headLen * Math.cos(angle - spread),
            y2 - headLen * Math.sin(angle - spread),
          );
          ctx.lineTo(
            x2 - headLen * Math.cos(angle + spread),
            y2 - headLen * Math.sin(angle + spread),
          );
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();

      if (item.note?.trim()) {
        ctx.save();
        const anchor = getNoteAnchor(item, selection);
        const fontSize = Math.round(12.5 * k);
        ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
        const padX = 10 * k;
        const padY = 5 * k;
        const dotR = 3.5 * k;
        const gap = 6 * k;
        const textW = ctx.measureText(item.note).width;
        const boxW = Math.min(sw - 8 * k, padX + dotR * 2 + gap + textW + padX);
        const boxH = fontSize + padY * 2 + 2 * k;
        const bx = clamp(anchor.x * scaleX, 4 * k, Math.max(4 * k, sw - boxW - 4 * k));
        const by = clamp(anchor.y * scaleY, 4 * k, Math.max(4 * k, sh - boxH - 4 * k));

        ctx.shadowColor = "rgba(15, 23, 42, 0.2)";
        ctx.shadowBlur = 12 * k;
        ctx.shadowOffsetY = 3 * k;
        ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
        drawRoundedRect(ctx, bx, by, boxW, boxH, 8 * k);
        ctx.fill();

        ctx.shadowColor = "transparent";
        ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
        ctx.lineWidth = 1 * k;
        ctx.stroke();

        ctx.fillStyle = item.color;
        ctx.beginPath();
        ctx.arc(bx + padX + dotR, by + boxH / 2, dotR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#18191B";
        ctx.textBaseline = "middle";
        ctx.fillText(item.note, bx + padX + dotR * 2 + gap, by + boxH / 2 + 0.5 * k);
        ctx.restore();
      }
    }

    return { dataUrl: canvas.toDataURL("image/png"), width: sw, height: sh };
  }, [annotations, imageHeight, imageWidth, selection, viewport.h, viewport.w]);

  const handleActionClick = useCallback(
    async (action: ScreenshotActionKind) => {
      if (busyAction) return;
      commitNoteEditor(true);
      setBusyAction(action);
      try {
        const rendered = await renderCroppedImage();
        if (rendered) {
          await onAction(action, rendered);
        }
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, commitNoteEditor, onAction, renderCroppedImage],
  );

  const handlePointerDownStage = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (noteEditor) commitNoteEditor(true);
    dragRef.current = { mode: "create", startX: e.clientX, startY: e.clientY };
    setSelection({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
    setAnnotations([]);
    setTool("none");
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerDownSelection = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !selection) return;
    e.stopPropagation();
    if (noteEditor) commitNoteEditor(true);

    const rx = clamp(e.clientX - selection.x, 0, selection.w);
    const ry = clamp(e.clientY - selection.y, 0, selection.h);

    if (tool === "none") {
      dragRef.current = {
        mode: "move",
        startX: e.clientX,
        startY: e.clientY,
        origin: { ...selection },
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === "text") {
      setNoteEditor({
        mode: "new-text",
        relX: rx,
        relY: ry,
        x: clamp(selection.x + rx, 12, Math.max(12, viewport.w - 252)),
        y: clamp(selection.y + ry - 14, 12, Math.max(12, viewport.h - 48)),
        color,
        value: "",
      });
      return;
    }

    const id = `${tool}-${Date.now().toString(36)}`;
    dragRef.current = { mode: "draw", startX: rx, startY: ry, id };
    if (tool === "rect") {
      setDraftAnnotation({ id, type: "rect", color, x: rx, y: ry, w: 0, h: 0 });
    } else if (tool === "arrow") {
      setDraftAnnotation({ id, type: "arrow", color, x1: rx, y1: ry, x2: rx, y2: ry });
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerDownHandle = (handle: ResizeHandle, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !selection) return;
    e.stopPropagation();
    dragRef.current = {
      mode: "resize",
      handle,
      startX: e.clientX,
      startY: e.clientY,
      origin: { ...selection },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const cx = clamp(e.clientX, 0, viewport.w);
    const cy = clamp(e.clientY, 0, viewport.h);

    if (drag.mode === "create") {
      setSelection(normalizeRect(drag.startX, drag.startY, cx, cy));
      return;
    }
    if (drag.mode === "move") {
      setSelection({
        ...drag.origin,
        x: clamp(drag.origin.x + (cx - drag.startX), 0, viewport.w - drag.origin.w),
        y: clamp(drag.origin.y + (cy - drag.startY), 0, viewport.h - drag.origin.h),
      });
      return;
    }
    if (drag.mode === "resize") {
      const dx = cx - drag.startX;
      const dy = cy - drag.startY;
      let left = drag.origin.x;
      let top = drag.origin.y;
      let right = drag.origin.x + drag.origin.w;
      let bottom = drag.origin.y + drag.origin.h;
      if (drag.handle.includes("w")) left = Math.min(right - 24, clamp(left + dx, 0, viewport.w));
      if (drag.handle.includes("e")) right = Math.max(left + 24, clamp(right + dx, 0, viewport.w));
      if (drag.handle.includes("n")) top = Math.min(bottom - 24, clamp(top + dy, 0, viewport.h));
      if (drag.handle.includes("s")) bottom = Math.max(top + 24, clamp(bottom + dy, 0, viewport.h));
      setSelection({ x: left, y: top, w: right - left, h: bottom - top });
      return;
    }
    if (drag.mode === "draw" && selection && draftAnnotation) {
      const rx = clamp(cx - selection.x, 0, selection.w);
      const ry = clamp(cy - selection.y, 0, selection.h);
      if (draftAnnotation.type === "rect") {
        setDraftAnnotation({
          ...draftAnnotation,
          x: Math.min(drag.startX, rx),
          y: Math.min(drag.startY, ry),
          w: Math.abs(rx - drag.startX),
          h: Math.abs(ry - drag.startY),
        });
      } else if (draftAnnotation.type === "arrow") {
        setDraftAnnotation({ ...draftAnnotation, x2: rx, y2: ry });
      }
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (drag.mode === "create") {
      setSelection((prev) => (prev && prev.w >= 10 && prev.h >= 10 ? prev : null));
      return;
    }

    if (drag.mode === "draw" && draftAnnotation && selection) {
      const committed = draftAnnotation;
      setDraftAnnotation(null);
      const valid =
        (committed.type === "rect" && committed.w >= 14 && committed.h >= 14) ||
        (committed.type === "arrow" &&
          Math.hypot(committed.x2 - committed.x1, committed.y2 - committed.y1) >= 18);
      if (valid) {
        setAnnotations((prev) => [...prev, committed]);
        openEditorForItem(committed, selection);
      }
    }
  };

  const toolbarPos = useMemo(() => {
    if (!selection || selection.w < 10 || selection.h < 10) return null;
    const tbW = 580;
    const tbH = 44;
    const left = clamp(selection.x + selection.w - tbW, 12, Math.max(12, viewport.w - tbW - 12));
    let top = selection.y + selection.h + 10;
    if (top + tbH > viewport.h - 12) {
      top =
        selection.y - tbH - 10 >= 12
          ? selection.y - tbH - 10
          : clamp(selection.y + selection.h - tbH - 10, 12, viewport.h - tbH - 12);
    }
    return { left, top };
  }, [selection, viewport.h, viewport.w]);

  const allItems = draftAnnotation ? [...annotations, draftAnnotation] : annotations;
  const handles: ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

  return (
    <div
      className="fixed inset-0 z-[1000] select-none overflow-hidden"
      style={{ cursor: selection ? "default" : "crosshair" }}
      onPointerDown={handlePointerDownStage}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      <img
        ref={imgRef}
        src={imageDataUrl}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-fill"
      />

      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        <defs>
          <mask id="web-screenshot-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {selection && selection.w > 0 && selection.h > 0 ? (
              <rect
                x={selection.x}
                y={selection.y}
                width={selection.w}
                height={selection.h}
                rx={2}
                fill="black"
              />
            ) : null}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(15, 16, 20, 0.36)"
          mask="url(#web-screenshot-mask)"
        />
      </svg>

      {!selection ? (
        <div className="pointer-events-none fixed left-1/2 top-5 z-20 -translate-x-1/2 rounded-full border border-white/15 bg-[#18191B]/85 px-3.5 py-1.5 text-label font-medium text-white/95 shadow-lg backdrop-blur-md">
          {t`Drag to select region · Esc to exit`}
        </div>
      ) : null}

      {selection && selection.w > 0 && selection.h > 0 ? (
        <div
          className="absolute border-[1.5px] border-white/95 shadow-[0_0_0_1px_rgba(24,25,27,0.32),0_14px_36px_rgba(15,16,20,0.22)]"
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.w,
            height: selection.h,
            cursor: tool === "none" ? "move" : "crosshair",
          }}
          onPointerDown={handlePointerDownSelection}
        >
          <div
            className="pointer-events-none absolute rounded-full bg-[#18191B]/85 px-2.5 py-0.5 text-caption font-medium text-white shadow backdrop-blur-md"
            style={{ left: selection.y < 36 ? 8 : 0, top: selection.y < 36 ? 8 : -28 }}
          >
            {Math.round(selection.w)} × {Math.round(selection.h)}
          </div>

          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
            {allItems.map((item) => {
              if (item.type === "rect") {
                return (
                  <rect
                    key={item.id}
                    x={item.x}
                    y={item.y}
                    width={Math.max(1, item.w)}
                    height={Math.max(1, item.h)}
                    rx={4}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={2.5}
                  />
                );
              }
              if (item.type === "arrow") {
                const dx = item.x2 - item.x1;
                const dy = item.y2 - item.y1;
                const len = Math.hypot(dx, dy);
                if (len < 4) return null;
                const angle = Math.atan2(dy, dx);
                const headLen = Math.min(15, Math.max(10, len * 0.25));
                const spread = Math.PI / 6.5;
                const p2x = item.x2 - headLen * Math.cos(angle - spread);
                const p2y = item.y2 - headLen * Math.sin(angle - spread);
                const p3x = item.x2 - headLen * Math.cos(angle + spread);
                const p3y = item.y2 - headLen * Math.sin(angle + spread);
                return (
                  <g key={item.id}>
                    <line
                      x1={item.x1}
                      y1={item.y1}
                      x2={item.x2 - Math.cos(angle) * (headLen * 0.55)}
                      y2={item.y2 - Math.sin(angle) * (headLen * 0.55)}
                      stroke={item.color}
                      strokeWidth={2.8}
                      strokeLinecap="round"
                    />
                    <polygon
                      points={`${item.x2},${item.y2} ${p2x},${p2y} ${p3x},${p3y}`}
                      fill={item.color}
                    />
                  </g>
                );
              }
              return null;
            })}
          </svg>

          {annotations.map((item) => {
            if (!item.note?.trim()) return null;
            if (noteEditor?.mode === "edit" && noteEditor.id === item.id) return null;
            const anchor = getNoteAnchor(item, selection);
            return (
              <button
                key={`note-${item.id}`}
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  openEditorForItem(item, selection);
                }}
                className="absolute inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-border bg-popover/95 px-2.5 py-1 text-left text-label font-medium text-foreground shadow-md backdrop-blur-md transition hover:-translate-y-0.5"
                style={{ left: anchor.x, top: anchor.y }}
              >
                <span
                  className="size-[7px] shrink-0 rounded-full"
                  style={{ background: item.color }}
                />
                <span className="break-words">{item.note}</span>
              </button>
            );
          })}

          {handles.map((h) => {
            const posClass =
              h === "nw"
                ? "left-0 top-0 cursor-nwse-resize"
                : h === "n"
                  ? "left-1/2 top-0 cursor-ns-resize"
                  : h === "ne"
                    ? "left-full top-0 cursor-nesw-resize"
                    : h === "e"
                      ? "left-full top-1/2 cursor-ew-resize"
                      : h === "se"
                        ? "left-full top-full cursor-nwse-resize"
                        : h === "s"
                          ? "left-1/2 top-full cursor-ns-resize"
                          : h === "sw"
                            ? "left-0 top-full cursor-nesw-resize"
                            : "left-0 top-1/2 cursor-ew-resize";
            return (
              <div
                key={h}
                className={`absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-primary bg-background shadow ${posClass}`}
                onPointerDown={(e) => handlePointerDownHandle(h, e)}
              />
            );
          })}
        </div>
      ) : null}

      {noteEditor ? (
        <div
          className="fixed z-40 inline-flex h-[34px] min-w-[210px] max-w-[320px] items-center gap-1.5 rounded-[10px] border border-border bg-popover/98 pl-2.5 pr-1 shadow-xl backdrop-blur-xl"
          style={{ left: noteEditor.x, top: noteEditor.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="size-2 shrink-0 rounded-full" style={{ background: noteEditor.color }} />
          <input
            ref={noteInputRef}
            type="text"
            value={noteEditor.value}
            onChange={(e) => setNoteEditor({ ...noteEditor, value: e.target.value })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitNoteEditor(true);
              } else if (e.key === "Escape") {
                e.preventDefault();
                commitNoteEditor(false);
              }
            }}
            placeholder={t`Add annotation note, press Enter…`}
            className="min-w-[140px] flex-1 bg-transparent text-body-sm font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
          />
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              commitNoteEditor(true);
            }}
            className="inline-flex size-6 items-center justify-center rounded-[7px] bg-primary text-primary-foreground hover:opacity-90"
          >
            <Check className="size-3.5" />
          </button>
        </div>
      ) : null}

      {toolbarPos && !dragRef.current ? (
        <div
          className="fixed z-30 inline-flex h-[44px] items-center gap-1.5 rounded-[14px] border border-border bg-popover/95 px-2 shadow-[0_14px_36px_rgba(15,23,42,0.18)] backdrop-blur-xl"
          style={{ left: toolbarPos.left, top: toolbarPos.top }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              commitNoteEditor(true);
              setTool((t) => (t === "rect" ? "none" : "rect"));
            }}
            className={`inline-flex h-[30px] items-center gap-1 rounded-[9px] px-2.5 text-label font-medium transition ${
              tool === "rect"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <Square className="size-3.5" />
            <span>{t`Box`}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              commitNoteEditor(true);
              setTool((t) => (t === "arrow" ? "none" : "arrow"));
            }}
            className={`inline-flex h-[30px] items-center gap-1 rounded-[9px] px-2.5 text-label font-medium transition ${
              tool === "arrow"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <ArrowUpRight className="size-3.5" />
            <span>{t`Arrow`}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              commitNoteEditor(true);
              setTool((t) => (t === "text" ? "none" : "text"));
            }}
            className={`inline-flex h-[30px] items-center gap-1 rounded-[9px] px-2.5 text-label font-medium transition ${
              tool === "text"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <Type className="size-3.5" />
            <span>{t`Text`}</span>
          </button>

          <div className="mx-0.5 h-[18px] w-px bg-border" />

          <div className="flex items-center gap-1.5 px-1">
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                title={i18n._(c.label)}
                onClick={() => setColor(c.value)}
                className="size-3.5 rounded-full transition hover:scale-110"
                style={{
                  background: c.value,
                  boxShadow:
                    color === c.value ? `0 0 0 2px var(--popover), 0 0 0 3.5px ${c.value}` : undefined,
                }}
              />
            ))}
          </div>

          <div className="mx-0.5 h-[18px] w-px bg-border" />

          <button
            type="button"
            title={t`Undo (⌘Z)`}
            disabled={annotations.length === 0}
            onClick={() => setAnnotations((prev) => prev.slice(0, -1))}
            className="inline-flex size-[30px] items-center justify-center rounded-[9px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
          >
            <Undo2 className="size-3.5" />
          </button>
          <button
            type="button"
            title={t`Clear annotations`}
            disabled={annotations.length === 0}
            onClick={() => setAnnotations([])}
            className="inline-flex size-[30px] items-center justify-center rounded-[9px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
          >
            <Trash2 className="size-3.5" />
          </button>

          <div className="mx-0.5 h-[18px] w-px bg-border" />

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleActionClick("copy")}
            className="inline-flex h-[30px] items-center gap-1 rounded-[9px] px-2.5 text-label font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Copy className="size-3.5" />
            <span>{t`Copy`}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleActionClick("save-to-library")}
            className="inline-flex h-[30px] items-center gap-1 rounded-[9px] px-2.5 text-label font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <FolderPlus className="size-3.5" />
            <span>{t`Library`}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleActionClick("add-to-canvas")}
            className="inline-flex h-[30px] items-center gap-1 rounded-[9px] px-2.5 text-label font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ImagePlus className="size-3.5" />
            <span>{t`Canvas`}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleActionClick("send-to-ai")}
            className="ml-0.5 inline-flex h-[30px] items-center gap-1 rounded-full bg-primary px-3 text-label font-medium text-primary-foreground shadow-md hover:bg-primary-hover"
          >
            <Sparkles className="size-3" />
            <span>{t`Send to AI`}</span>
          </button>
          <button
            type="button"
            title={t`Cancel (Esc)`}
            onClick={onClose}
            className="inline-flex size-[30px] items-center justify-center rounded-[9px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
