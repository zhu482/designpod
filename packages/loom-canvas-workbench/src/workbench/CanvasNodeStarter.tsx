'use client';

import React from 'react';
import { Icon, type IconName } from '../ui/Icon';
import { cr } from '../locales/canvas-remainder';
import { getCanvasHostContext } from '../platform/api-base';

/**
 * Shared empty-state composition for canvas cards.
 *
 * The surrounding node owns its border, selection and connection semantics;
 * this primitive keeps the central glyph, hint and action rhythm identical.
 */
export function CanvasNodeStarter({
  actions,
  icon,
}: {
  actions: React.ReactNode;
  icon: IconName;
}) {
  const readOnly = Boolean(getCanvasHostContext().preview);
  return (
    <div className="canvas-node-starter node-drag-surface">
      <div className="canvas-node-starter-content">
        <Icon className="canvas-node-starter-glyph" name={icon} size={56} strokeWidth={1.8} />
        <div className="canvas-node-starter-action-stack">
          <span className="canvas-node-starter-hint">{readOnly ? cr().previewEmptyNode : cr().tryLabel}</span>
          {!readOnly && <div className="canvas-node-starter-actions nodrag nowheel" onDoubleClick={event => event.stopPropagation()}>
            {actions}
          </div>}
        </div>
      </div>
    </div>
  );
}
