import React from 'react';
import { CopyPlus, MoreHorizontal, Trash2 } from 'lucide-react';
import { useCanvasLocale } from '../platform/canvas-locale';

export interface CanvasCardMoreMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly shortcut?: string | readonly string[];
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

function renderShortcut(shortcut?: string | readonly string[]) {
  if (!shortcut) return null;
  const keys = typeof shortcut === 'string' ? [shortcut] : shortcut;
  if (keys.length === 0) return null;
  return (
    <span className="loom-card-more-kbd-group" aria-hidden="true">
      {keys.map((key, index) => (
        <kbd key={`${key}-${index}`} className="loom-card-more-kbd">
          {key}
        </kbd>
      ))}
    </span>
  );
}

export function CanvasCardMoreMenu({
  extraItems = [],
  onDuplicate,
  duplicateLabel,
  onRemove,
  removeLabel,
  align = 'right',
}: {
  extraItems?: readonly CanvasCardMoreMenuItem[];
  onDuplicate?: (() => void) | undefined;
  duplicateLabel?: string;
  onRemove?: (() => void) | undefined;
  removeLabel?: string;
  align?: 'left' | 'right';
}) {
  const isEn = useCanvasLocale() === 'en';
  const resolvedDuplicateLabel = duplicateLabel ?? (isEn ? 'Duplicate card' : '复制卡片');
  const resolvedRemoveLabel = removeLabel ?? (isEn ? 'Delete card' : '删除卡片');
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const topItems: CanvasCardMoreMenuItem[] = [
    ...extraItems,
    ...(onDuplicate
      ? [
          {
            id: '__duplicate',
            label: resolvedDuplicateLabel,
            icon: <CopyPlus size={14} strokeWidth={1.85} aria-hidden="true" />,
            shortcut: ['⌘', 'D'],
            onSelect: onDuplicate,
          } satisfies CanvasCardMoreMenuItem,
        ]
      : []),
  ];

  const dangerItems: CanvasCardMoreMenuItem[] = onRemove
    ? [
        {
          id: '__remove',
          label: resolvedRemoveLabel,
          icon: <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />,
          shortcut: ['Del'],
          danger: true,
          onSelect: onRemove,
        },
      ]
    : [];

  if (topItems.length === 0 && dangerItems.length === 0) return null;

  return (
    <div
      ref={wrapRef}
      className="loom-card-more-wrap nodrag nopan"
      onPointerDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <button
        type="button"
        className={`loom-card-more-trigger loom-tooltip${open ? ' is-open' : ''}`}
        data-tooltip={open ? undefined : isEn ? 'More actions' : '更多操作'}
        aria-label={isEn ? 'More actions' : '更多操作'}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={event => event.preventDefault()}
        onClick={event => {
          event.stopPropagation();
          setOpen(prev => !prev);
        }}
      >
        <MoreHorizontal size={15} strokeWidth={1.9} aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={isEn ? 'Card actions' : '卡片管理'}
          className={`loom-card-more-menu${align === 'left' ? ' is-left' : ''}`}
        >
          {topItems.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`loom-card-more-item${item.danger ? ' is-danger' : ''}`}
              onClick={event => {
                event.stopPropagation();
                setOpen(false);
                item.onSelect();
              }}
            >
              <span className="loom-card-more-item-left">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {renderShortcut(item.shortcut)}
            </button>
          ))}
          {topItems.length > 0 && dangerItems.length > 0 ? (
            <div className="loom-card-more-sep" role="separator" />
          ) : null}
          {dangerItems.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className="loom-card-more-item is-danger"
              onClick={event => {
                event.stopPropagation();
                setOpen(false);
                item.onSelect();
              }}
            >
              <span className="loom-card-more-item-left">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {renderShortcut(item.shortcut)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
