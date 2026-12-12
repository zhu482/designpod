import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Button } from '@designpod/canvas-components';
import type { StoryboardGallery } from './storyboard-gallery';
import { CanvasGroupFrame } from './CanvasGroupFrame';
import { Icon } from '../ui/Icon';
import { cr } from '../locales/canvas-remainder';

type StoryboardGalleryNodeData = StoryboardGallery & {
  onSendToTimeline?: () => void;
};

export const StoryboardGalleryNode = memo(function StoryboardGalleryNode({ data, selected }: NodeProps<Node<StoryboardGalleryNodeData>>) {
  const count = data.members.filter(m => !m.id.startsWith('storyboard-assets:')).length;
  return <CanvasGroupFrame selected={selected} className="storyboard-gallery-frame" data-storyboard-scope={data.storyboardId} data-storyboard-gallery-kind={data.kind}>
    {(data.kind === 'character' || data.kind === 'scene') && <>
      <Handle id="input-left" type="target" position={Position.Left} isConnectable={false} className="storyboard-gallery-relation-handle" />
      <Handle id="input-right" type="target" position={Position.Right} isConnectable={false} className="storyboard-gallery-relation-handle" />
      <Handle id="relation-left" type="source" position={Position.Left} isConnectable={false} className="storyboard-gallery-relation-handle" />
      <Handle id="relation-right" type="source" position={Position.Right} isConnectable={false} className="storyboard-gallery-relation-handle" />
    </>}
    {data.kind === 'video' && <>
      <Handle id="input-left" type="target" position={Position.Left} isConnectable={false} className="storyboard-gallery-relation-handle" />
      <Handle id="input-right" type="target" position={Position.Right} isConnectable={false} className="storyboard-gallery-relation-handle" />
      <Handle id="relation-left" type="source" position={Position.Left} isConnectable={false} className="storyboard-gallery-relation-handle" />
      <Handle id="relation-right" type="source" position={Position.Right} isConnectable={false} className="storyboard-gallery-relation-handle" />
    </>}
    <div className="image-group-chrome storyboard-gallery-chrome">
      <div className="image-group-label node-drag-surface" title={cr().dragWholeGroup}>
        <Icon name={data.kind === 'video' ? 'video' : 'layers'} size={16} />
        <span>{data.title} · {data.kind === 'video' ? cr().videoCount(count) : cr().memberCount(count)}</span>
      </div>
      {data.kind === 'video' && data.onSendToTimeline && count > 0 && (
        <Button
          type="button"
          variant="primary"
          className="storyboard-video-group-clip-btn nodrag nopan"
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); data.onSendToTimeline?.(); }}
        >
          <Icon name="clip" size={13} />
          <span>{cr().sendToTimeline}</span>
        </Button>
      )}
    </div>
  </CanvasGroupFrame>;
});
