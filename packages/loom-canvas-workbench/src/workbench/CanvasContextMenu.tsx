'use client';

import React from 'react';
import { createPortal } from 'react-dom';

export type CanvasContextMenuItem =
  | { kind: 'separator'; id: string }
  | {
      kind: 'action';
      id: string;
      label: string;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    };

export function CanvasContextMenu({
  open,
  position,
  items,
  onClose,
}: {
  open: boolean;
  position: { x: number; y: number };
  items: readonly CanvasContextMenuItem[];
  onClose: () => void;
}) {
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = React.useState(position);

  React.useLayoutEffect(() => {
    if (!open) return;
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 210;
    const height = el?.offsetHeight ?? 280;
    const margin = 10;
    setCoords({
      x: Math.max(margin, Math.min(position.x, window.innerWidth - width - margin)),
      y: Math.max(margin, Math.min(position.y, window.innerHeight - height - margin)),
    });
  }, [open, position]);

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined' || items.length === 0) return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-loom-portal-layer="menu"
      className="canvas-workbench canvas-context-menu nodrag nopan"
      style={{ left: coords.x, top: coords.y }}
      onContextMenu={event => event.preventDefault()}
    >
      {items.map(item => {
        if (item.kind === 'separator') {
          return <div key={item.id} className="canvas-context-menu-sep" role="separator" />;
        }
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`canvas-context-menu-item${item.danger ? ' is-danger' : ''}`}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            <span>{item.label}</span>
            {item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
