"use client";

import React from "react";
import { useCanvasLocale } from "../platform/canvas-locale";
import { CANVAS_INPUT_SELECTOR } from "./canvas-interaction";

/**
 * Shared inline-editable card title used across canvas nodes.
 * Double-clicking the title enters compact inline rename mode (`Enter` / blur commits, `Escape` cancels).
 */
export function CanvasEditableTitle({
  title,
  onRename,
  className = "basic-node-label-text",
  inputClassName = "basic-node-inline-title-input",
  placeholder,
  prefix,
}: {
  title: string;
  onRename?: (nextTitle: string) => void;
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  prefix?: React.ReactNode;
}) {
  const isZh = useCanvasLocale() === "zh-CN";
  const resolvedPlaceholder = placeholder ?? (isZh ? "未命名卡片" : "Untitled card");
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(title);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!editing) setDraft(title);
  }, [editing, title]);

  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (onRename && trimmed && trimmed !== title) {
      onRename(trimmed);
    } else {
      setDraft(title);
    }
  };

  if (editing && onRename) {
    return (
      <input
        ref={inputRef}
        type="text"
        className={`${inputClassName} nodrag nopan`}
        aria-label={isZh ? "重命名卡片标题" : "Rename card title"}
        placeholder={resolvedPlaceholder}
        value={draft}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(title);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Single-click drags the canvas card; double-click triggers inline rename.
    <span
      className={className}
      title={onRename ? (isZh ? `${title}（双击重命名）` : `${title} (double-click to rename)`) : title}
      onDoubleClick={
        onRename
          ? (event) => {
              event.stopPropagation();
              setDraft(title);
              setEditing(true);
            }
          : undefined
      }
    >
      {prefix}
      {title}
    </span>
  );
}

/**
 * Shared keyboard contract for canvas card root `<article>` elements:
 * - Never intercepts keys while the user is typing inside an input/textarea/contenteditable.
 * - Handles `Backspace` / `Delete` on the focused card root to remove the card cleanly.
 */
export function handleCanvasCardKeyDown(
  event: React.KeyboardEvent<HTMLElement>,
  options: {
    onRemove: () => void;
    onEscape?: () => void;
  },
): void {
  const target = event.target as HTMLElement | null;
  if (target && target !== event.currentTarget && target.closest(CANVAS_INPUT_SELECTOR)) {
    return;
  }
  if (
    (event.key === "Backspace" || event.key === "Delete") &&
    event.target === event.currentTarget
  ) {
    event.preventDefault();
    options.onRemove();
    return;
  }
  if (event.key === "Escape" && options.onEscape) {
    event.preventDefault();
    options.onEscape();
  }
}
