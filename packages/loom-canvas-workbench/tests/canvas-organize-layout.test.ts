import assert from 'node:assert/strict';
import type { Edge, Node } from '@xyflow/react';
import {
  CREATION_ORIGIN_X,
  MODALITY_LANE_GAP_X,
  MOODBOARD_RIGHT_EDGE,
} from '@loom/contracts/canvas-layout';
import { computeTidyPositions, computeTypePositions } from '../src/workbench/model/canvas-layout';

function makeMoodboardImage(id: string, x = -200, y = 120): Node {
  return {
    id,
    type: 'imageAsset',
    position: { x, y },
    measured: { width: 300, height: 320 },
    data: {
      image: {
        id,
        name: id,
        path: `chat-sync/moodboard/${id}.png`,
        x,
        y,
        chatSyncZone: 'moodboard',
      },
    },
  };
}

function makeAiImage(id: string, x = 80, y = 80): Node {
  return {
    id,
    type: 'imageAsset',
    position: { x, y },
    measured: { width: 320, height: 320 },
    data: {
      image: {
        id,
        name: id,
        path: `assets/${id}.png`,
        x,
        y,
        model: 'seedream',
        chatSyncZone: 'creation',
      },
    },
  };
}

function makeAiBasicNode(
  id: string,
  kind: 'video' | 'page' | 'text',
  width: number,
  height: number,
  x = 80,
  y = 80,
): Node {
  return {
    id,
    type: 'basicCanvas',
    position: { x, y },
    measured: { width, height },
    data: {
      node: {
        id,
        kind,
        title: id,
        x,
        y,
        width,
        height,
        chatSyncZone: 'creation',
      },
    },
  };
}

const byId = (positions: Array<{ id: string; x: number; y: number }>) =>
  new Map(positions.map(p => [p.id, p]));

// 1. Both organize modes separate user moodboard (>=420px gap) & separate AI modalities (>=220px gap)
{
  const nodes: Node[] = [
    makeMoodboardImage('mb-1', 120, 80),
    makeMoodboardImage('insp-img-2', 400, 90),
    makeAiImage('ai-img-1', -600, 200),
    makeAiImage('ai-img-2', -300, 200),
    makeAiBasicNode('ai-vid-1', 'video', 480, 320, 90, 90),
    makeAiBasicNode('ai-page-1', 'page', 640, 400, 120, 400),
  ];

  for (const run of [computeTidyPositions, computeTypePositions]) {
    const map = byId(run(nodes, []));
    const mb1 = map.get('mb-1')!;
    const mb2 = map.get('insp-img-2')!;
    assert.ok(mb1.x + 300 <= MOODBOARD_RIGHT_EDGE, 'mb-1 stays in left moodboard with >=420px buffer');
    assert.ok(mb2.x + 300 <= MOODBOARD_RIGHT_EDGE, 'insp-img-2 stays in left moodboard with >=420px buffer');

    const img1 = map.get('ai-img-1')!;
    const img2 = map.get('ai-img-2')!;
    const vid1 = map.get('ai-vid-1')!;
    const page1 = map.get('ai-page-1')!;
    assert.ok(img1.x >= CREATION_ORIGIN_X);
    assert.ok(img2.x >= CREATION_ORIGIN_X);
    assert.ok(vid1.x >= CREATION_ORIGIN_X + 320 + MODALITY_LANE_GAP_X, 'video lane cleanly separated from image lane');
    assert.ok(page1.x >= vid1.x + 480 + MODALITY_LANE_GAP_X, 'page lane cleanly separated from video lane');
  }
}

// 2. Upstream/downstream connected chain (moodboard -> image -> video) stays cohesive left-to-right
{
  const nodes: Node[] = [
    makeMoodboardImage('mb-ref', 200, 200),
    makeAiImage('ai-gen', 50, 50),
    makeAiBasicNode('ai-clip', 'video', 480, 320, 900, 500),
    makeAiImage('ai-orphan', 10, 600),
    makeMoodboardImage('mb-orphan', 500, 600),
  ];
  const edges: Edge[] = [
    { id: 'e1', source: 'mb-ref', target: 'ai-gen' },
    { id: 'e2', source: 'ai-gen', target: 'ai-clip' },
  ];

  const tidyMap = byId(computeTidyPositions(nodes, edges));
  assert.ok(tidyMap.get('mb-ref')!.x < tidyMap.get('ai-gen')!.x);
  assert.ok(tidyMap.get('ai-gen')!.x < tidyMap.get('ai-clip')!.x);
  assert.ok(tidyMap.get('mb-orphan')!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.ok(tidyMap.get('ai-orphan')!.x >= CREATION_ORIGIN_X);

  const typeMap = byId(computeTypePositions(nodes, edges));
  assert.ok(typeMap.get('mb-ref')!.x < typeMap.get('ai-gen')!.x);
  assert.ok(typeMap.get('ai-gen')!.x < typeMap.get('ai-clip')!.x);
  assert.ok(typeMap.get('mb-orphan')!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.ok(typeMap.get('ai-orphan')!.x >= CREATION_ORIGIN_X);
}

console.log('canvas-organize-layout.test.ts passed');
