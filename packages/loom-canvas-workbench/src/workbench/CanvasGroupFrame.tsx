import type { HTMLAttributes } from 'react';

/** Shared group surface; business adapters retain ownership of their children. */
export function CanvasGroupFrame({
  selected,
  color,
  collapsed,
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  selected?: boolean;
  color?: string;
  collapsed?: boolean;
}) {
  return (
    <div
      {...props}
      data-group-color={color && color !== 'neutral' ? color : undefined}
      className={`image-group-node ${selected ? 'is-selected' : ''} ${collapsed ? 'is-collapsed' : ''} ${className}`}
    />
  );
}
