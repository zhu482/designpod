import type { Node } from '@xyflow/react';
import { fitGroupBounds } from './canvas-group-operations';

export function didParentRebase(parentId: string | undefined, before: Map<string, { x: number; y: number }>, after: Map<string, { x: number; y: number }>) {
  const previous = parentId ? before.get(parentId) : undefined;
  const next = parentId ? after.get(parentId) : undefined;
  return Boolean(previous && next && (previous.x !== next.x || previous.y !== next.y));
}

/** Translate only a script's owned galleries, never arbitrary connected nodes. */
export function followStoryboardDrag(nodes: Node[], before: Node[], moving: Set<string>): Node[] {
  const old = new Map(before.map(n => [n.id, n]));
  const current = new Map(nodes.map(n => [n.id, n]));
  return nodes.map(node => {
    if (node.type !== 'storyboardGallery' || moving.has(node.id)) return node;
    const owner = node.data.storyboardId as string;
    if (!moving.has(owner)) return node;
    const script = current.get(owner), previous = old.get(owner), group = old.get(node.id);
    if (!script || !previous || !group) return node;
    return { ...node, position: { x: group.position.x + script.position.x - previous.position.x, y: group.position.y + script.position.y - previous.position.y } };
  });
}

/** Fit actual measured children on every frame; rebasing keeps world positions and guarantees zero overflow. */
export function fitStoryboardDragBounds(nodes: Node[]): Node[] {
  const changes = new Map<string, Node>();
  for (const group of nodes) {
    const isGallery = group.type === 'storyboardGallery';
    const isOrgGroup = group.type === 'organizationGroup';
    const isWorkflowGroup =
      group.type === 'workflowFlowFrame'
      && !(group.data as { flow?: { collapsed?: boolean } } | undefined)?.flow?.collapsed;
    if (!isGallery && !isOrgGroup && !isWorkflowGroup) continue;
    const children = nodes.filter(n => n.parentId === group.id && !n.hidden);
    if (!children.length) continue;
    const measuredChildren = children.map(n => {
      const styleW = typeof n.style?.width === 'number' ? n.style.width : Number(n.style?.width || 0);
      const styleH = typeof n.style?.height === 'number' ? n.style.height : Number(n.style?.height || 0);
      const videoNode = n.type === 'basicCanvas' ? (n.data as { node?: { kind?: string; videoResults?: unknown[] } } | undefined)?.node : undefined;
      const videoVersionExtraH = videoNode?.kind === 'video' && (videoNode.videoResults?.length || 0) > 1 ? 54 : 0;
      const width = Math.max(n.measured?.width ?? 0, n.width ?? 0, styleW);
      const height = Math.max(n.measured?.height ?? 0, n.height ?? 0, styleH) + videoVersionExtraH;
      return { ...n.position, id: n.id, width, height };
    });
    if (measuredChildren.some(child => child.width <= 0 || child.height <= 0)) continue;
    const padding = isGallery ? 24 : 16;
    const bounds = fitGroupBounds(measuredChildren, padding);
    if (!bounds) continue;
    const curW = typeof group.style?.width === 'number' ? group.style.width : Number(group.style?.width || group.width || 0);
    const curH = typeof group.style?.height === 'number' ? group.style.height : Number(group.style?.height || group.height || 0);
    if (bounds.x === 0 && bounds.y === 0 && curW === bounds.width && curH === bounds.height && group.width === bounds.width && group.height === bounds.height) continue;
    changes.set(group.id, {
      ...group,
      position: { x: group.position.x + bounds.x, y: group.position.y + bounds.y },
      style: { ...group.style, width: bounds.width, height: bounds.height },
      width: bounds.width,
      height: bounds.height,
      measured: { width: bounds.width, height: bounds.height },
    });
    if (bounds.x !== 0 || bounds.y !== 0) {
      for (const child of children) {
        changes.set(child.id, { ...child, position: { x: child.position.x - bounds.x, y: child.position.y - bounds.y } });
      }
    }
  }
  return changes.size ? nodes.map(n => changes.get(n.id) || n) : nodes;
}
