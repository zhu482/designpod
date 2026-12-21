"use client";

import { ArrowUp, Maximize2, Minimize2, Plus } from "lucide-react";
import type * as React from "react";
import { cr } from "../locales/canvas-remainder";
import { CanvasComposerShell } from "./CanvasComposerChrome";

export type CanvasCardComposerVariant = "image" | "video" | "audio" | "web" | "text";

export interface CanvasCardComposerProps {
  ownerId: string;
  variant: CanvasCardComposerVariant;
  expanded: boolean;
  onToggleExpand: () => void;
  className?: string;
  ariaLabel?: string;
  dataActionUiId?: string;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  /**
   * Optional floating context pill hovering above the top-left of the composer
   * (echoes the main chat's "聚焦卡片" capsule — e.g. source image context on existing image cards).
   */
  floatingContextBadge?: React.ReactNode;
  /**
   * Optional capability-specific header/top slot (e.g. Video mode switcher + first/last frame slots
   * or omni media pool). When omitted, a lightweight top-right expand toggle floats gently over the
   * prompt area so the rich-inline body stays airy.
   */
  topSlot?: React.ReactNode;
  /** When `topSlot` renders its own header row with expand control, hide the floating expand toggle. */
  hideFloatingExpand?: boolean;
  /** Main rich-inline editor surface (or wrapped editor with mention popovers). */
  editor: React.ReactNode;
  /** Unified bottom-left circular `+` button (aligned with main chat composer). */
  showAddButton?: boolean;
  /** Optional custom `+` control (e.g. menu-wrapped circular `+` button on Video cards). */
  addControl?: React.ReactNode;
  addLabel?: string;
  addDisabled?: boolean;
  onAddPointerDown?: () => void;
  onAdd?: () => void;
  /** Capability-specific toolbar controls (model, ratio/resolution, camera move, count, etc.). */
  toolbarLeft?: React.ReactNode;
  /** Subtle tabular character counter rendered cleanly in the toolbar right cluster. */
  charCount?: number;
  maxLength?: number;
  submitDisabled?: boolean;
  submitBusy?: boolean;
  submitLabel: string;
  submitTitle?: string;
  submitButtonClassName?: string;
}

export function CanvasCardComposerExpandButton({
  expanded,
  onClick,
  className = "",
}: {
  expanded: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`loom-card-composer-expand${className ? ` ${className}` : ""}`}
      aria-label={expanded ? cr().collapseInput : cr().expandInput}
      title={expanded ? cr().collapse : cr().expand}
      onClick={onClick}
    >
      {expanded ? (
        <Minimize2 size={14} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * Unified canvas card bottom composer shell.
 *
 * Keeps `.minimax-image-composer` as the positioning anchor for existing canvas relation-line
 * avoidance (`StoryboardRelationOverlay`) while converging all styling, typography, spacing,
 * dark-mode polarity, `+` trigger, and submit affordances under `.loom-card-composer`.
 */
export function CanvasCardComposer({
  ownerId,
  variant,
  expanded,
  onToggleExpand,
  className = "",
  ariaLabel,
  dataActionUiId,
  onSubmit,
  floatingContextBadge,
  topSlot,
  hideFloatingExpand = false,
  editor,
  showAddButton = true,
  addControl,
  addLabel,
  addDisabled = false,
  onAddPointerDown,
  onAdd,
  toolbarLeft,
  charCount,
  maxLength = 7500,
  submitDisabled = false,
  submitBusy = false,
  submitLabel,
  submitTitle,
  submitButtonClassName = "",
}: CanvasCardComposerProps) {
  return (
    <CanvasComposerShell
      ownerId={ownerId}
      expanded={expanded}
      className={`loom-card-composer is-variant-${variant}${floatingContextBadge ? " has-floating-badge" : ""}${className ? ` ${className}` : ""}`}
      aria-label={ariaLabel}
      data-composer-variant={variant}
      data-action-ui-id={dataActionUiId}
      onSubmit={onSubmit}
    >
      {floatingContextBadge ? (
        <div className="loom-card-composer-floating-badge">{floatingContextBadge}</div>
      ) : null}

      {topSlot ? <div className="loom-card-composer-top">{topSlot}</div> : null}

      <div className="loom-card-composer-body">
        {!hideFloatingExpand ? (
          <CanvasCardComposerExpandButton
            expanded={expanded}
            onClick={onToggleExpand}
            className="is-floating"
          />
        ) : null}
        {editor}
      </div>

      <div className="loom-card-composer-toolbar">
        <div className="loom-card-composer-toolbar-left">
          {addControl ? (
            <>
              {addControl}
              {toolbarLeft ? <span className="loom-card-composer-sep" aria-hidden="true" /> : null}
            </>
          ) : showAddButton && onAdd ? (
            <>
              <button
                type="button"
                className="loom-card-composer-add"
                aria-label={addLabel || cr().attachedAssets}
                title={addLabel || cr().attachedAssets}
                disabled={addDisabled}
                onPointerDown={() => onAddPointerDown?.()}
                onMouseDown={(event) => {
                  // Keep editor selection intact before opening picker so picked images insert at cursor.
                  event.preventDefault();
                }}
                onClick={onAdd}
              >
                <Plus size={15} strokeWidth={2} aria-hidden="true" />
              </button>
              {toolbarLeft ? <span className="loom-card-composer-sep" aria-hidden="true" /> : null}
            </>
          ) : null}
          {toolbarLeft}
        </div>

        <div className="loom-card-composer-toolbar-right">
          {typeof charCount === "number" && (expanded || charCount >= 500) ? (
            <span className="loom-card-composer-counter" aria-hidden="true">
              {charCount} / {maxLength}
            </span>
          ) : null}
          <button
            type="submit"
            className={`loom-card-composer-submit${submitButtonClassName ? ` ${submitButtonClassName}` : ""}`}
            disabled={submitDisabled}
            aria-busy={submitBusy || undefined}
            aria-label={submitLabel}
            title={submitTitle ?? submitLabel}
          >
            {submitBusy ? (
              <span className="loom-card-composer-spinner" aria-hidden="true" />
            ) : (
              <ArrowUp size={15} strokeWidth={2.1} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </CanvasComposerShell>
  );
}
