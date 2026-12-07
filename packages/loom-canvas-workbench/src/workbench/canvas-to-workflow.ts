import type { Node } from '@xyflow/react';
import type {
  CanvasWorkflowGraph,
  CanvasWorkflowGraphEdge,
  CanvasWorkflowGraphNode,
} from '../platform/workflow-bridge';
import type { CanvasBasicNode } from './BasicCanvasNode';
import type { WorkbenchImage } from './ImageAssetNode';
import type { CanvasEdge } from './model/canvas-domain';
import type { CanvasFormCardNode } from './CanvasFormCard';
import { getCanvasActiveLocale } from '../platform/canvas-locale';

export type CanvasToWorkflowInput = {
  selectedNodes: readonly Node[];
  basicNodes: readonly CanvasBasicNode[];
  images: readonly WorkbenchImage[];
  canvasForms?: readonly CanvasFormCardNode[];
  edges: readonly CanvasEdge[];
  defaultTitle?: string;
};

export type CanvasToWorkflowResult = {
  title: string;
  graph: CanvasWorkflowGraph;
  mappedCount: number;
};

const SUPPORTED_ASPECTS = new Set(['1:1', '4:3', '16:9', '9:16', '4:5', '5:4']);

function normalizeAspect(raw: string | undefined): string {
  if (!raw) return '1:1';
  if (SUPPORTED_ASPECTS.has(raw)) return raw;
  if (raw === '3:4') return '4:5';
  return '1:1';
}

function makeWorkflowNodeId(prefix: string, index: number): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${index + 1}-${rand}`;
}

/**
 * Converts a user-selected subgraph of native Design Canvas cards into an editable
 * 7-card Workflow graph (trigger + asset + canvas artifact nodes + preserved edges).
 */
export function buildWorkflowGraphFromCanvasSelection(input: CanvasToWorkflowInput): CanvasToWorkflowResult | null {
  const basicById = new Map(input.basicNodes.map(item => [item.id, item]));
  const imageById = new Map(input.images.map(item => [item.id, item]));
  const formById = new Map((input.canvasForms ?? []).map(item => [item.id, item]));

  // Keep only concrete creative/form nodes (skip groups and flow frames).
  const eligible = input.selectedNodes
    .filter(node =>
      node.type === 'basicCanvas'
      || node.type === 'imageAsset'
      || node.type === 'promptCard'
      || node.type === 'workbenchCard'
      || node.type === 'canvasForm',
    )
    .sort((left, right) => {
      const dx = left.position.x - right.position.x;
      if (Math.abs(dx) > 40) return dx;
      return left.position.y - right.position.y;
    });

  if (eligible.length === 0) return null;

  const selectedIds = new Set(eligible.map(node => node.id));
  const internalEdges = input.edges.filter(
    edge => selectedIds.has(edge.source) && selectedIds.has(edge.target) && edge.source !== edge.target,
  );
  const incomingCount = new Map<string, number>();
  for (const node of eligible) incomingCount.set(node.id, 0);
  for (const edge of internalEdges) {
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
  }

  // Assign column depths via BFS from root nodes so the generated workflow lays out cleanly left-to-right.
  const depthById = new Map<string, number>();
  const outgoingById = new Map<string, string[]>();
  for (const edge of internalEdges) {
    const list = outgoingById.get(edge.source);
    if (list) list.push(edge.target);
    else outgoingById.set(edge.source, [edge.target]);
  }
  const queue: string[] = [];
  for (const node of eligible) {
    if ((incomingCount.get(node.id) ?? 0) === 0) {
      depthById.set(node.id, 1);
      queue.push(node.id);
    }
  }
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentDepth = depthById.get(current) ?? 1;
    for (const target of outgoingById.get(current) ?? []) {
      const nextDepth = currentDepth + 1;
      if (nextDepth > (depthById.get(target) ?? 0) && nextDepth <= eligible.length + 1) {
        depthById.set(target, nextDepth);
        queue.push(target);
      }
    }
  }
  for (const node of eligible) {
    if (!depthById.has(node.id)) depthById.set(node.id, 1);
  }

  // Group by column to stack vertical siblings cleanly.
  const columnBuckets = new Map<number, Node[]>();
  for (const node of eligible) {
    const col = depthById.get(node.id) ?? 1;
    const bucket = columnBuckets.get(col);
    if (bucket) bucket.push(node);
    else columnBuckets.set(col, [node]);
  }
  const positionByOldId = new Map<string, { x: number; y: number }>();
  for (const [col, bucket] of columnBuckets.entries()) {
    bucket.sort((a, b) => a.position.y - b.position.y);
    const colX = 80 + col * 410;
    const totalHeight = (bucket.length - 1) * 340;
    const startY = Math.round(240 - totalHeight / 2);
    bucket.forEach((node, rowIndex) => {
      positionByOldId.set(node.id, { x: colX, y: startY + rowIndex * 340 });
    });
  }

  const isZh = getCanvasActiveLocale() === 'zh-CN';
  const triggerId = makeWorkflowNodeId('trigger', 0);
  const nodes: CanvasWorkflowGraphNode[] = [
    {
      id: triggerId,
      kind: 'trigger',
      at: { x: 80, y: 240 },
      fields: {
        trigger: 'manual',
        defaultPrompt: '',
      },
    },
  ];
  const edges: CanvasWorkflowGraphEdge[] = [];
  const oldToNewId = new Map<string, string>();
  const newNodeKinds = new Map<string, string>();
  const titleParts: string[] = [];

  eligible.forEach((rfNode, index) => {
    const at = positionByOldId.get(rfNode.id) ?? { x: 480 + index * 400, y: 240 };
    const hasUpstream = (incomingCount.get(rfNode.id) ?? 0) > 0;

    if (rfNode.type === 'imageAsset') {
      const image = imageById.get(rfNode.id);
      const prompt = (image?.prompt ?? '').trim();
      const name = (image?.name ?? (isZh ? '参考图片' : 'Reference image')).trim();
      if (prompt || hasUpstream) {
        const newId = makeWorkflowNodeId('image', index);
        oldToNewId.set(rfNode.id, newId);
        newNodeKinds.set(newId, 'image');
        titleParts.push(name);
        nodes.push({
          id: newId,
          kind: 'image',
          at,
          fields: {
            artifactKind: 'image',
            media: 'image',
            artifactTitle: name,
            prompt: prompt || (isZh ? `基于上游素材生成：${name}` : `Generate from upstream: ${name}`),
            aspect: normalizeAspect(image?.ratio),
            ...(image?.model ? { model: image.model } : {}),
            autoToCanvas: true,
          },
        });
      } else {
        const newId = makeWorkflowNodeId('asset', index);
        oldToNewId.set(rfNode.id, newId);
        newNodeKinds.set(newId, 'asset');
        titleParts.push(name);
        nodes.push({
          id: newId,
          kind: 'asset',
          at,
          fields: {
            label: name,
            text: `${isZh ? '参考图片：' : 'Reference image: '}${name}${image?.path ? ` (${image.path})` : ''}`,
          },
        });
      }
      return;
    }

    if (rfNode.type === 'promptCard') {
      const rawData = rfNode.data as { card?: { text?: string } } | undefined;
      const text = (rawData?.card?.text || '').trim();
      const label = text ? text.slice(0, 16) : (isZh ? '提示词素材' : 'Prompt asset');
      const newId = makeWorkflowNodeId('asset', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'asset');
      titleParts.push(label);
      nodes.push({
        id: newId,
        kind: 'asset',
        at,
        fields: {
          label,
          text,
        },
      });
      return;
    }

    if (rfNode.type === 'canvasForm') {
      const form = formById.get(rfNode.id);
      if (!form) return;
      const label = (form.title || (isZh ? '表单节点' : 'Form step')).trim();
      titleParts.push(label);
      const kind = form.role === 'trigger'
        ? 'trigger'
        : form.role === 'approval'
          ? 'approval'
          : form.role === 'condition'
            ? 'condition'
            : form.role === 'output'
              ? 'output'
              : 'asset';
      const newId = makeWorkflowNodeId(kind, index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, kind);
      nodes.push({
        id: newId,
        kind,
        at,
        fields: kind === 'trigger'
          ? { trigger: 'manual', defaultPrompt: (form.textValue || form.defaultText || '').trim() }
          : kind === 'approval'
            ? { confirmMode: 'form', formMode: 'manual', question: form.description || '', ...(form.questionsJson ? { questionsJson: form.questionsJson } : {}) }
            : kind === 'condition'
              ? { rule: form.description || '' }
              : kind === 'output'
                ? { target: form.outputTarget || 'notify', title: label }
                : { label, text: (form.textValue || form.defaultText || '').trim() },
      });
      return;
    }

    if (rfNode.type === 'workbenchCard') {
      const rawData = rfNode.data as { instance?: { title?: string; prompt?: string } } | undefined;
      const label = (rawData?.instance?.title || (isZh ? '生图任务' : 'Image task')).trim();
      const prompt = (rawData?.instance?.prompt || '').trim();
      const newId = makeWorkflowNodeId('image', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'image');
      titleParts.push(label);
      nodes.push({
        id: newId,
        kind: 'image',
        at,
        fields: {
          artifactKind: 'image',
          media: 'image',
          artifactTitle: label,
          prompt,
          aspect: '1:1',
          autoToCanvas: true,
        },
      });
      return;
    }

    // basicCanvas
    const basic = basicById.get(rfNode.id);
    if (!basic) return;
    const label = (basic.title || (isZh ? '画布卡片' : 'Canvas card')).trim();
    titleParts.push(label);

    if (basic.kind === 'video') {
      const newId = makeWorkflowNodeId('video', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'image');
      nodes.push({
        id: newId,
        kind: 'image',
        at,
        fields: {
          artifactKind: 'video',
          media: 'video',
          artifactTitle: label,
          prompt: (basic.text || '').trim(),
          aspect: normalizeAspect(basic.videoAspect),
          duration: basic.videoLength ?? 5,
          resolution: basic.videoResolution || '720p',
          autoToCanvas: true,
        },
      });
      return;
    }

    if (basic.kind === 'page') {
      const isSlides = basic.artifactFormat === 'presentation';
      const newId = makeWorkflowNodeId(isSlides ? 'slides' : 'page', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'image');
      nodes.push({
        id: newId,
        kind: 'image',
        at,
        fields: {
          artifactKind: isSlides ? 'presentation' : 'webpage',
          media: 'image',
          artifactTitle: label,
          prompt:
            (basic.text || '').trim() ||
            (isZh
              ? `生成${isSlides ? '演示文稿' : '网页'}：${label}`
              : `Generate ${isSlides ? 'slides' : 'webpage'}: ${label}`),
          autoToCanvas: true,
        },
      });
      return;
    }

    if (basic.kind === 'sketch') {
      const newId = makeWorkflowNodeId('board', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'image');
      nodes.push({
        id: newId,
        kind: 'image',
        at,
        fields: {
          artifactKind: 'whiteboard',
          media: 'image',
          artifactTitle: label,
          prompt:
            (basic.text || '').trim() ||
            (isZh ? `生成推演白板：${label}` : `Generate whiteboard: ${label}`),
          autoToCanvas: true,
        },
      });
      return;
    }

    if (basic.kind === 'image') {
      const newId = makeWorkflowNodeId('image', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'image');
      nodes.push({
        id: newId,
        kind: 'image',
        at,
        fields: {
          artifactKind: 'image',
          media: 'image',
          artifactTitle: label,
          prompt: (basic.text || '').trim(),
          aspect: '1:1',
          autoToCanvas: true,
        },
      });
      return;
    }

    // Text / storyboard / artifact cards:
    // If it sits at the start with no upstream and no generation instruction -> Asset card;
    // Otherwise -> Canvas Artifact (Doc) card.
    const isGenerativeText = Boolean(basic.textInstruction?.trim()) || hasUpstream;
    if (isGenerativeText) {
      const newId = makeWorkflowNodeId('doc', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'image');
      nodes.push({
        id: newId,
        kind: 'image',
        at,
        fields: {
          artifactKind: 'doc',
          media: 'image',
          artifactTitle: label,
          prompt:
            (basic.textInstruction || basic.text || '').trim() ||
            (isZh ? `根据上游内容整理文档：${label}` : `Synthesize document from upstream: ${label}`),
          autoToCanvas: true,
        },
      });
    } else {
      const newId = makeWorkflowNodeId('asset', index);
      oldToNewId.set(rfNode.id, newId);
      newNodeKinds.set(newId, 'asset');
      nodes.push({
        id: newId,
        kind: 'asset',
        at,
        fields: {
          label,
          text: (basic.text || '').trim(),
        },
      });
    }
  });

  if (oldToNewId.size === 0) return null;

  // Connect trigger to every root mapped node.
  let edgeSeq = 1;
  for (const rfNode of eligible) {
    const mappedId = oldToNewId.get(rfNode.id);
    if (!mappedId) continue;
    if ((incomingCount.get(rfNode.id) ?? 0) === 0) {
      edges.push({
        id: `e-start-${edgeSeq++}`,
        from: triggerId,
        to: mappedId,
        type: 'text',
      });
    }
  }

  // Preserve internal edges between mapped nodes.
  for (const edge of internalEdges) {
    const fromId = oldToNewId.get(edge.source);
    const toId = oldToNewId.get(edge.target);
    if (!fromId || !toId || fromId === toId) continue;
    const sourceKind = newNodeKinds.get(fromId);
    const targetKind = newNodeKinds.get(toId);
    const portType: 'text' | 'image' =
      sourceKind === 'image' && targetKind === 'image' ? 'image' : 'text';
    edges.push({
      id: `e-link-${edgeSeq++}`,
      from: fromId,
      to: toId,
      type: portType,
    });
  }

  const conciseTitle = input.defaultTitle?.trim()
    || (titleParts.length >= 2
      ? `${titleParts[0]!.slice(0, 10)} → ${titleParts[titleParts.length - 1]!.slice(0, 10)}`
      : isZh
        ? `${titleParts[0]?.slice(0, 18) || '画布流程'} 工作流`
        : `${titleParts[0]?.slice(0, 18) || 'Canvas'} Workflow`);

  return {
    title: conciseTitle,
    graph: { nodes, edges, strokes: [] },
    mappedCount: oldToNewId.size,
  };
}
