'use client';

import React from 'react';
import { Button } from '@designpod/canvas-components';
import { Icon } from '../ui/Icon';
import { cr } from '../locales/canvas-remainder';
import { emitLoomCanvasEvent } from '../platform/canvas-event-bus';
import { CanvasPreviewImage } from './CanvasPreviewImage';

type ComposerFocusStore = {
  activeOwnerId: string | null;
  listeners: Map<string, Set<() => void>>;
  subscribe: (ownerId: string, listener: () => void) => () => void;
  notify: (prevId: string | null, nextId: string | null) => void;
};

function createComposerFocusStore(initialOwnerId: string | null): ComposerFocusStore {
  const listeners = new Map<string, Set<() => void>>();
  return {
    activeOwnerId: initialOwnerId,
    listeners,
    subscribe(ownerId, listener) {
      let set = listeners.get(ownerId);
      if (!set) {
        set = new Set();
        listeners.set(ownerId, set);
      }
      set.add(listener);
      return () => {
        set!.delete(listener);
        if (set!.size === 0) listeners.delete(ownerId);
      };
    },
    notify(prevId, nextId) {
      if (prevId && prevId !== nextId) {
        listeners.get(prevId)?.forEach((fn) => fn());
      }
      if (nextId && nextId !== prevId) {
        listeners.get(nextId)?.forEach((fn) => fn());
      }
    },
  };
}

const CanvasComposerFocusContext = React.createContext<ComposerFocusStore | null>(null);

export function CanvasComposerFocusProvider({
  activeOwnerId,
  children,
}: {
  activeOwnerId: string | null;
  children: React.ReactNode;
}) {
  const store = React.useMemo(() => createComposerFocusStore(activeOwnerId), []);
  const notifiedOwnerRef = React.useRef<string | null>(activeOwnerId);
  store.activeOwnerId = activeOwnerId;
  React.useLayoutEffect(() => {
    const prevId = notifiedOwnerRef.current;
    if (prevId === activeOwnerId) return;
    notifiedOwnerRef.current = activeOwnerId;
    store.notify(prevId, activeOwnerId);
  }, [activeOwnerId, store]);
  return (
    <CanvasComposerFocusContext.Provider value={store}>
      {children}
    </CanvasComposerFocusContext.Provider>
  );
}

type CanvasComposerShellProps = Omit<React.ComponentPropsWithoutRef<'form'>, 'className'> & {
  expanded: boolean;
  className?: string;
  /** Canvas node that owns this composer. Only the focused owner is rendered. */
  ownerId: string;
};

export function openCanvasProjectAssets() {
  emitLoomCanvasEvent('loom:toggle-project-assets');
}

/**
 * Returns true when this card is the sole active canvas selection owner
 * (or when rendered standalone without CanvasComposerFocusProvider).
 */
export function useIsCanvasComposerOwner(ownerId: string): boolean {
  const focusStore = React.useContext(CanvasComposerFocusContext);
  const subscribeOwner = React.useCallback(
    (notify: () => void) => (focusStore ? focusStore.subscribe(ownerId, notify) : () => {}),
    [focusStore, ownerId],
  );
  return React.useSyncExternalStore(
    subscribeOwner,
    () => !focusStore || focusStore.activeOwnerId === ownerId,
    () => true,
  );
}

export function CanvasComposerShell({
  expanded,
  className = '',
  ownerId,
  children,
  onMouseDown,
  onPointerDown,
  onClick,
  onDoubleClick,
  onWheel,
  onSubmit,
  ...props
}: CanvasComposerShellProps) {
  const isOwnerActive = useIsCanvasComposerOwner(ownerId);
  // The composer belongs to the node's canvas coordinates. CSS anchors it
  // below its owner; viewport clamping would move it over the card at edges.
  if (!isOwnerActive) return null;

  return (
    <form
      {...props}
      className={`minimax-image-composer nodrag nopan nowheel${expanded ? ' is-expanded' : ''}${className ? ` ${className}` : ''}`}
      onMouseDown={event => {
        event.stopPropagation();
        onMouseDown?.(event);
      }}
      onPointerDown={event => {
        event.stopPropagation();
        onPointerDown?.(event);
      }}
      onClick={event => {
        event.stopPropagation();
        onClick?.(event);
      }}
      onDoubleClick={event => {
        event.stopPropagation();
        onDoubleClick?.(event);
      }}
      onWheel={event => {
        event.stopPropagation();
        onWheel?.(event);
      }}
      onSubmit={event => {
        event.stopPropagation();
        onSubmit?.(event);
      }}
    >
      {children}
    </form>
  );
}

export function CanvasComposerAttachment({
  name,
  mimeType,
  src,
  className = '',
  indexLabel,
  draggable = false,
  dropTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  children,
}: {
  name: string;
  mimeType: string;
  src?: string;
  className?: string;
  indexLabel?: string;
  draggable?: boolean;
  dropTarget?: boolean;
  onDragStart?: React.DragEventHandler<HTMLDivElement>;
  onDragOver?: React.DragEventHandler<HTMLDivElement>;
  onDragLeave?: React.DragEventHandler<HTMLDivElement>;
  onDrop?: React.DragEventHandler<HTMLDivElement>;
  onDragEnd?: React.DragEventHandler<HTMLDivElement>;
  children?: React.ReactNode;
}) {
  const image = mimeType.startsWith('image/') && src;
  return (
    <div
      className={`minimax-image-attachment${className ? ` ${className}` : ''}${draggable ? ' is-draggable' : ''}${dropTarget ? ' is-drop-target' : ''}`}
      title={draggable ? `${name} · ${cr().dragToReorderInput}` : name}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      {indexLabel ? <span className="minimax-image-attachment-order" aria-hidden="true">{indexLabel}</span> : null}
      {image ? <CanvasPreviewImage src={src} previewSize={96} alt={name} draggable={false} /> : (
        <span className="minimax-image-attachment-file">
          <Icon name="file" size={18} />
          <small>{name}</small>
        </span>
      )}
      {children}
    </div>
  );
}

export function CanvasComposerExpandButton({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="minimax-image-expand" aria-label={expanded ? cr().collapseInput : cr().expandInput} title={expanded ? cr().collapse : cr().expand} onClick={onClick}>
      <Icon name={expanded ? 'collapse' : 'expand'} size={16} />
    </Button>
  );
}

export function CanvasComposerAddButton({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="minimax-image-add-reference" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <Icon name="plus" size={18} />
    </Button>
  );
}

type CanvasComposerHeaderBaseProps = {
  children?: React.ReactNode;
  attachmentsLabel?: string;
  expanded: boolean;
  onExpand: () => void;
};

type CanvasComposerHeaderProps = CanvasComposerHeaderBaseProps & ({
  showAdd?: true;
  addLabel: string;
  addDisabled?: boolean;
  onAdd: () => void;
} | {
  showAdd: false;
  addLabel?: never;
  addDisabled?: never;
  onAdd?: never;
});

export function CanvasComposerHeader({
  children,
  attachmentsLabel = cr().attachedAssets,
  addLabel,
  addDisabled = false,
  showAdd = true,
  onAdd,
  expanded,
  onExpand,
}: CanvasComposerHeaderProps) {
  return (
    <div className="minimax-image-composer-head">
      <div className="minimax-image-attachments" aria-label={attachmentsLabel}>
        {children}
        {showAdd && addLabel && onAdd ? <CanvasComposerAddButton label={addLabel} disabled={addDisabled} onClick={onAdd} /> : null}
      </div>
      <CanvasComposerExpandButton expanded={expanded} onClick={onExpand} />
    </div>
  );
}
