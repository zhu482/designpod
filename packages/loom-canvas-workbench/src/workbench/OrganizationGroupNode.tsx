'use client';

import { Button } from '@loom/components';
import { memo } from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import { CanvasGroupFrame } from './CanvasGroupFrame';
import { CanvasNodeActions } from './CanvasNodeActions';
import { CanvasGroupName } from './CanvasGroupName';
import { Icon } from '../ui/Icon';
import type { OrganizationGroup } from './canvas-organization-groups';
import { CanvasNodeSourceHandle } from './CanvasNodeSourceHandle';
import type { CanvasNodeCreationKind } from './canvas-node-catalog';
import { cr } from '../locales/canvas-remainder';
import { notifyCanvasToast } from '../platform/canvas-toast';

export type OrganizationGroupData = {
  group: OrganizationGroup;
  count: number;
  onRename: (name: string) => void;
  onDissolve: () => string | void;
  onAddNode: (kind: CanvasNodeCreationKind) => string | void;
  referenceReady: boolean;
};

export const OrganizationGroupNode = memo(function OrganizationGroupNode({ data, selected }: NodeProps<Node<OrganizationGroupData>>) {
  return <CanvasGroupFrame selected={selected}>
    <CanvasNodeSourceHandle
      level="group"
      onAddNode={kind => {
        const error = data.onAddNode(kind);
        if (error) notifyCanvasToast(error, 'error');
      }}
      excludedKinds={['clip', 'video', 'storyboard', 'text']}
    />
    <div className="image-group-chrome nopan">
      <div className="image-group-anchor">
        <div className="image-group-label node-drag-surface" title={cr().dragWholeGroup}>
          <Icon name="layers" size={16} />
          <span>{data.group.name} · {cr().itemCount(data.count)}</span>
        </div>
        <CanvasNodeActions>
          <CanvasGroupName name={data.group.name} onRename={data.onRename} />
          <Button
            variant="ghost"
            onClick={() => {
              const error = data.onDissolve();
              if (error) notifyCanvasToast(error, 'error');
            }}
          >
            {cr().ungroup}
          </Button>
        </CanvasNodeActions>
      </div>
    </div>
  </CanvasGroupFrame>;
});
