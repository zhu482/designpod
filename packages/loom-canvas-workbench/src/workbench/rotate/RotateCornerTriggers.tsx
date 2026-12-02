'use client';

import React from 'react';
import { useCanvasLocale } from '../../platform/canvas-locale';
import { rotateCopy } from '../../locales/rotate-copy';
import type { InitialRotateDrag, RotateCorner } from './rotate-geometry';
import styles from './RotateEditor.module.css';

const CORNERS: readonly RotateCorner[] = ['nw', 'ne', 'sw', 'se'];

export type RotateCornerTriggersProps = {
  disabled?: boolean;
  onStartDrag: (drag: InitialRotateDrag) => void;
};

/**
 * Outer-corner hotzones rendered around a selected image card so dragging any
 * corner smoothly enters RotateEditor just like Figma / Keynote / Photoshop.
 */
export function RotateCornerTriggers({ disabled, onStartDrag }: RotateCornerTriggersProps) {
  const copy = rotateCopy(useCanvasLocale());

  const handlePointerDown = (corner: RotateCorner, event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    const frameRect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!frameRect || frameRect.width <= 0 || frameRect.height <= 0) return;
    onStartDrag({
      corner,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      centerX: frameRect.left + frameRect.width / 2,
      centerY: frameRect.top + frameRect.height / 2,
    });
  };

  return (
    <>
      {CORNERS.map(corner => (
        <button
          key={corner}
          type="button"
          className={`${styles.cornerTrigger} nodrag nopan`}
          data-rotate-corner-trigger={corner}
          aria-label={copy[corner]}
          title={copy.dragCorner}
          disabled={disabled}
          onPointerDown={event => handlePointerDown(corner, event)}
          onClick={event => event.stopPropagation()}
        />
      ))}
    </>
  );
}
