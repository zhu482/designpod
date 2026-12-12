'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@designpod/canvas-components';
import { CopyPlus, Download, Trash2 } from 'lucide-react';
import { canvasNodeActionChrome } from '../locales/chrome';
import { useCanvasLocale } from '../platform/canvas-locale';

type GroupMemberActionValue = { nodeId: string; onRemove: () => void } | null;

type GroupMemberActionStore = {
  current: GroupMemberActionValue;
  listeners: Map<string, Set<() => void>>;
  subscribe: (nodeId: string, listener: () => void) => () => void;
  notify: (prevId: string | null, nextId: string | null) => void;
};

function createGroupMemberActionStore(initial: GroupMemberActionValue): GroupMemberActionStore {
  const listeners = new Map<string, Set<() => void>>();
  return {
    current: initial,
    listeners,
    subscribe(nodeId, listener) {
      let set = listeners.get(nodeId);
      if (!set) {
        set = new Set();
        listeners.set(nodeId, set);
      }
      set.add(listener);
      return () => {
        set!.delete(listener);
        if (set!.size === 0) listeners.delete(nodeId);
      };
    },
    notify(prevId, nextId) {
      if (prevId && prevId !== nextId) {
        listeners.get(prevId)?.forEach((fn) => fn());
      }
      if (nextId) {
        listeners.get(nextId)?.forEach((fn) => fn());
      }
    },
  };
}

export const CanvasGroupMemberAction = React.createContext<GroupMemberActionStore | null>(null);

export function CanvasGroupMemberActionProvider({
  value,
  children,
}: {
  value: GroupMemberActionValue;
  children: React.ReactNode;
}) {
  const store = React.useMemo(() => createGroupMemberActionStore(value), []);
  const notifiedNodeIdRef = React.useRef<string | null>(value?.nodeId ?? null);
  store.current = value;
  const nextNodeId = value?.nodeId ?? null;
  React.useLayoutEffect(() => {
    const prevNodeId = notifiedNodeIdRef.current;
    if (prevNodeId === nextNodeId && !nextNodeId) return;
    notifiedNodeIdRef.current = nextNodeId;
    store.notify(prevNodeId, nextNodeId);
  }, [nextNodeId, store, value]);
  return (
    <CanvasGroupMemberAction.Provider value={store}>
      {children}
    </CanvasGroupMemberAction.Provider>
  );
}

/**
 * 卡片选中时浮出的节点级操作条（复制 / 删除）。
 *
 * 抽出来的原因：这套操作原本只存在于 BasicCanvasNode 的标题栏里，图片、视频、
 * 图片组等卡片要么只能用键盘 Backspace 删除（没有可见入口），要么完全没有。
 * 逐个卡片复制一遍 JSX 会把下面两个易漏的细节也复制三份：
 *
 *   1. `nodrag` —— 不加的话按钮会被 React Flow 当成拖拽把手，点一下就把整个
 *      节点拖走了。
 *   2. `stopPropagation` —— pointerdown 与 click 都要拦。前者防止拖拽，后者
 *      防止冒泡到卡片的选中/打开逻辑上。
 *
 * 所以这里只暴露语义化的回调，交互细节由组件统一兜住。
 */
export function CanvasNodeActions({
  onDuplicate,
  onRemove,
  onDownload,
  downloadLabel,
  downloadDisabled = false,
  duplicateLabel,
  removeLabel,
  floating: _floating,
  placement = 'outside',
  className,
  children,
}: {
  /** 省略即不渲染复制按钮（例如工作流产出的节点不允许复制）。 */
  onDuplicate?: () => void;
  /** 省略即不渲染删除按钮。 */
  onRemove?: () => void;
  onDownload?: () => void;
  downloadLabel?: string;
  downloadDisabled?: boolean;
  duplicateLabel?: string;
  removeLabel?: string;
  /**
   * @deprecated 所有卡片统一定位到节点外框，此参数仅保留兼容旧调用方。
   */
  floating?: boolean;
  /** 图片内容态使用卡内右上角；仍由同一节点级 portal 定位。 */
  placement?: 'outside' | 'inside';
  className?: string;
  /** 卡片自有的额外操作，排在复制/删除之前。 */
  children?: React.ReactNode;
}) {
  const anchor = React.useRef<HTMLSpanElement>(null);
  const memberActionStore = React.useContext(CanvasGroupMemberAction);
  const actionsChrome = canvasNodeActionChrome(useCanvasLocale());
  const resolvedDownloadLabel = downloadLabel ?? actionsChrome.download;
  const resolvedDuplicateLabel = duplicateLabel ?? actionsChrome.duplicateNode;
  const resolvedRemoveLabel = removeLabel ?? actionsChrome.removeNode;
  const [nodeHost, setNodeHost] = React.useState<Element | null>(null);
  const [hostNodeId, setHostNodeId] = React.useState<string | null>(null);
  const [frameTop, setFrameTop] = React.useState(0);
  const hasActions = Boolean(onDownload || onDuplicate || onRemove || children);
  const subscribeMemberAction = React.useCallback(
    (notify: () => void) =>
      memberActionStore && hostNodeId ? memberActionStore.subscribe(hostNodeId, notify) : () => {},
    [hostNodeId, memberActionStore],
  );
  const activeMemberAction = React.useSyncExternalStore(
    subscribeMemberAction,
    () =>
      memberActionStore && hostNodeId && memberActionStore.current?.nodeId === hostNodeId
        ? memberActionStore.current
        : null,
    () => null,
  );
  React.useLayoutEffect(() => {
    const node = anchor.current?.closest('.react-flow__node') ?? null;
    const nodeId = node?.getAttribute('data-id') ?? null;
    setHostNodeId((prev) => (prev === nodeId ? prev : nodeId));
    const imageFrame = node?.querySelector<HTMLElement>('.minimax-image-frame, .image-asset-frame') ?? null;
    setNodeHost(placement === 'inside' ? imageFrame ?? node : node);
    // Keep outside actions in the node portal (the generated image clips its
    // contents), but only attach ResizeObserver / read offsetTop when an image
    // frame actually exists — non-image cards always have frameTop === 0.
    if (placement !== 'outside' || !imageFrame) {
      setFrameTop((prev) => (prev === 0 ? prev : 0));
      return;
    }
    const measure = () => {
      let top = 0;
      let element: HTMLElement | null = imageFrame;
      while (element && element !== node) {
        top += element.offsetTop;
        element = element.offsetParent as HTMLElement | null;
      }
      const nextTop = element === node ? top : 0;
      setFrameTop((prev) => (prev === nextTop ? prev : nextTop));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (node) observer?.observe(node);
    observer?.observe(imageFrame);
    return () => observer?.disconnect();
  }, [hasActions, placement]);
  if (!hasActions) return null;
  const actions = (
    <div
      role="group"
      aria-label={actionsChrome.group}
      data-placement={placement}
      style={placement === 'outside' ? { '--node-actions-frame-top': `${frameTop}px` } as React.CSSProperties : undefined}
      className={`canvas-action-surface canvas-node-actions nodrag nopan${className ? ` ${className}` : ''}`}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      {children}
      {activeMemberAction
        ? <Button variant="ghost" onClick={activeMemberAction.onRemove}>{actionsChrome.removeFromGroup}</Button> : null}
      {onDownload ? (
        <Button variant="ghost" size="icon" aria-label={resolvedDownloadLabel} title={resolvedDownloadLabel}
          disabled={downloadDisabled} onClick={event => { event.stopPropagation(); onDownload(); }}>
          <Download size={15} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      ) : null}
      {onDuplicate ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={resolvedDuplicateLabel}
          title={actionsChrome.duplicate}
          onClick={event => {
            event.stopPropagation();
            onDuplicate();
          }}
        >
          <CopyPlus size={15} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      ) : null}
      {onRemove ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={resolvedRemoveLabel}
          title={actionsChrome.remove}
          onClick={event => {
            event.stopPropagation();
            // The focused button disappears with its node. Keep shortcuts such
            // as undo on the canvas instead of dropping focus onto the document.
            event.currentTarget.closest<HTMLElement>('.xy-flow-host')?.focus({ preventScroll: true });
            onRemove();
          }}
        >
          <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
  return <><span ref={anchor} hidden />{nodeHost ? createPortal(actions, nodeHost) : actions}</>;
}
