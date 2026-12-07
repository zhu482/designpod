import type * as React from "react";
import { cr } from "../locales/canvas-remainder";
import { getCanvasHostContext } from "../platform/api-base";
import { useCanvasLocale } from "../platform/canvas-locale";
import type { IconName } from "../ui/Icon";
import { Icon } from "../ui/Icon";

/**
 * Shared physical-ticket perforated tear line (semicircular cutouts + dashed line).
 * Strictly matches 03.html cards 01, 02, and 03.
 */
export function CanvasTicketTearLine() {
  return (
    <div className="loom-ticket-tear" aria-hidden="true">
      <div className="loom-ticket-tear-notch is-left" />
      <div className="loom-ticket-tear-line" />
      <div className="loom-ticket-tear-notch is-right" />
    </div>
  );
}

/**
 * Pattern 1: Unified Ticket Starter Card (01 · 文本空态 & 02 · 镜头脚本空态).
 */
export function CanvasNodeStarter({
  icon,
  title,
  subtitle,
  actionsLabel,
  onHeaderClick,
  onHeaderDoubleClick,
  actions,
  readOnly = Boolean(getCanvasHostContext().preview),
}: {
  icon: IconName | React.ReactNode;
  title?: string;
  subtitle?: string;
  actionsLabel?: string;
  onHeaderClick?: (event: React.MouseEvent<HTMLElement>) => void;
  onHeaderDoubleClick?: (event: React.MouseEvent<HTMLElement>) => void;
  actions: React.ReactNode;
  readOnly?: boolean;
}) {
  const isZh = useCanvasLocale() === "zh-CN";
  const resolvedActionsLabel = actionsLabel ?? (isZh ? "快捷指令" : "Quick actions");
  const iconNode =
    typeof icon === "string" ? <Icon name={icon as IconName} size={22} strokeWidth={1.75} /> : icon;
  const clickableHeader = Boolean(onHeaderClick && !readOnly);

  const headerInner = (
    <>
      <div className="canvas-node-starter-copy">
        {title ? <span className="canvas-node-starter-title">{title}</span> : null}
        {subtitle ? <span className="canvas-node-starter-subtitle">{subtitle}</span> : null}
      </div>
      <div className="loom-card-icon-badge" aria-hidden="true">
        {iconNode}
      </div>
    </>
  );

  return (
    <div className="canvas-node-starter node-drag-surface">
      {clickableHeader ? (
        <button
          type="button"
          className="canvas-node-starter-head is-clickable"
          onClick={onHeaderClick}
        >
          {headerInner}
        </button>
      ) : (
        <div
          className="canvas-node-starter-head"
          onDoubleClick={!readOnly ? onHeaderDoubleClick : undefined}
        >
          {headerInner}
        </div>
      )}

      <CanvasTicketTearLine />

      <div className="canvas-node-starter-body">
        <div className="canvas-node-starter-bar">
          <span className="canvas-node-starter-hint">
            {readOnly ? cr().previewEmptyNode : resolvedActionsLabel}
          </span>
        </div>
        {!readOnly ? (
          <fieldset
            className="canvas-node-starter-actions nodrag nowheel"
            aria-label={resolvedActionsLabel}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {actions}
          </fieldset>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Pattern 1B: Unified Filled Text Card Bottom Action Footer (03 · 文本有内容态).
 */
export function CanvasTicketFooter({
  ariaLabel,
  className,
  children,
}: {
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset
      className={className ? `loom-ticket-footer ${className}` : "loom-ticket-footer"}
      aria-label={ariaLabel}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <CanvasTicketTearLine />
      <div className="loom-ticket-footer-grid">{children}</div>
    </fieldset>
  );
}

/**
 * Pattern 2: Unified Dotted Empty Card Surface (04 图片 / 05 白板 / 06 视频 / 07 网页 / 08 PPT).
 */
export function CanvasEmptyCardSurface({
  icon,
  hint,
  interactive = true,
  className,
  frameClassName,
  ariaLabel,
  tabIndex,
  onClick,
  onDoubleClick,
  onKeyDown,
  onDragOver,
  onDrop,
  children,
}: {
  icon: React.ReactNode;
  hint: React.ReactNode;
  interactive?: boolean;
  className?: string;
  frameClassName?: string;
  ariaLabel?: string;
  tabIndex?: number;
  onClick?: React.MouseEventHandler<HTMLElement>;
  onDoubleClick?: React.MouseEventHandler<HTMLElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>;
  onDragOver?: React.DragEventHandler<HTMLElement>;
  onDrop?: React.DragEventHandler<HTMLElement>;
  children?: React.ReactNode;
}) {
  const frameClasses = [
    "loom-empty-card-frame",
    interactive ? "is-interactive" : "",
    frameClassName || "",
  ]
    .filter(Boolean)
    .join(" ");

  const hasHandlers = Boolean(onClick || onDoubleClick || onKeyDown || onDragOver || onDrop);

  const frameInner = (
    <>
      <div className="loom-card-icon-badge" aria-hidden="true">
        {icon}
      </div>
      <span className="loom-empty-card-hint">{hint}</span>
    </>
  );

  return (
    <section
      className={className ? `loom-empty-card-wrap ${className}` : "loom-empty-card-wrap"}
      aria-label={ariaLabel}
    >
      {hasHandlers ? (
        <button
          type="button"
          className={frameClasses}
          tabIndex={tabIndex}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          {frameInner}
        </button>
      ) : (
        <div className={frameClasses}>{frameInner}</div>
      )}
      {children}
    </section>
  );
}
