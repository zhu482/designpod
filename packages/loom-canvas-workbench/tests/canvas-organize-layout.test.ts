import assert from 'node:assert/strict';
import type { Edge, Node } from '@xyflow/react';
import {
  CREATION_ORIGIN_X,
  FLOW_BAND_GAP_Y,
  MODALITY_LANE_GAP_X,
  MOODBOARD_RIGHT_EDGE,
} from '@loom/contracts/canvas-layout';
import {
  computeSelectionTidyPositions,
  computeTidyPositions,
  computeTypePositions,
} from '../src/workbench/model/canvas-layout';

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

// 1. Unified single-baseline tidy stacks standalone AI outputs above unconnected reference images along CREATION_ORIGIN_X (no negative-x teleportation)
{
  const nodes: Node[] = [
    makeMoodboardImage('mb-1', 120, 80),
    makeMoodboardImage('insp-img-2', 400, 90),
    makeAiImage('ai-img-1', -600, 200),
    makeAiImage('ai-img-2', -300, 200),
    makeAiBasicNode('ai-vid-1', 'video', 480, 320, 90, 90),
    makeAiBasicNode('ai-page-1', 'page', 640, 400, 120, 400),
  ];

  const tidyMap = byId(computeTidyPositions(nodes, []));
  // Standalone AI outputs start cleanly at CREATION_ORIGIN_X in boxy top-aligned rows
  assert.equal(tidyMap.get('ai-vid-1')!.x, CREATION_ORIGIN_X);
  assert.equal(tidyMap.get('ai-img-1')!.y, tidyMap.get('ai-vid-1')!.y);
  assert.equal(tidyMap.get('ai-img-2')!.y, tidyMap.get('ai-vid-1')!.y);
  // Unconnected reference images sit cleanly in their own band below AI outputs, aligned to CREATION_ORIGIN_X
  const mb1 = tidyMap.get('mb-1')!;
  const mb2 = tidyMap.get('insp-img-2')!;
  const aiPage1 = tidyMap.get('ai-page-1')!;
  assert.equal(mb1.x, CREATION_ORIGIN_X);
  assert.equal(mb2.y, mb1.y);
  assert.ok(mb1.y >= aiPage1.y + 400 + FLOW_BAND_GAP_Y, 'reference band cleanly separated below AI band');

  // Legacy type mode still supports modality separation if invoked directly
  const typeMap = byId(computeTypePositions(nodes, []));
  assert.ok(typeMap.get('mb-1')!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.ok(typeMap.get('insp-img-2')!.x + 300 <= MOODBOARD_RIGHT_EDGE);
  assert.ok(typeMap.get('ai-img-1')!.x >= CREATION_ORIGIN_X);
  assert.ok(typeMap.get('ai-vid-1')!.x >= CREATION_ORIGIN_X + 320 + MODALITY_LANE_GAP_X, 'video lane cleanly separated from image lane');
  assert.ok(typeMap.get('ai-page-1')!.x >= typeMap.get('ai-vid-1')!.x + 480 + MODALITY_LANE_GAP_X, 'page lane cleanly separated from video lane');
}

// 2. Unified 3-band tidy: Connected workflow on top -> standalone AI in middle -> unconnected reference at bottom, all on CREATION_ORIGIN_X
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
  assert.equal(tidyMap.get('mb-ref')!.x, CREATION_ORIGIN_X);
  assert.ok(tidyMap.get('mb-ref')!.x < tidyMap.get('ai-gen')!.x);
  assert.ok(tidyMap.get('ai-gen')!.x < tidyMap.get('ai-clip')!.x);
  // Strict top-aligned spine across connected columns
  assert.equal(tidyMap.get('mb-ref')!.y, tidyMap.get('ai-gen')!.y);
  assert.equal(tidyMap.get('ai-gen')!.y, tidyMap.get('ai-clip')!.y);
  // Standalone AI in middle band, unconnected reference in bottom band, all left-aligned to CREATION_ORIGIN_X
  assert.equal(tidyMap.get('ai-orphan')!.x, CREATION_ORIGIN_X);
  assert.equal(tidyMap.get('mb-orphan')!.x, CREATION_ORIGIN_X);
  assert.ok(tidyMap.get('ai-orphan')!.y > tidyMap.get('ai-clip')!.y + 320);
  assert.ok(tidyMap.get('mb-orphan')!.y >= tidyMap.get('ai-orphan')!.y + 320 + FLOW_BAND_GAP_Y);
}

// 4. Selection-scoped tidy rearranges ONLY selected nodes in place without moving unselected cards
{
  const nodes: Node[] = [
    makeAiImage('keep-1', 80, 80),
    makeAiImage('sel-a', 900, 700),
    makeAiImage('sel-b', 1100, 920),
  ];
  const partial = computeSelectionTidyPositions(nodes, [], new Set(['sel-a', 'sel-b']));
  const partialMap = byId(partial);
  assert.equal(partialMap.has('keep-1'), false, 'unselected cards must not move');
  assert.deepEqual(partialMap.get('sel-a'), { id: 'sel-a', x: 900, y: 700 });
  assert.equal(partialMap.get('sel-b')!.y, 700, 'selected cards align cleanly top-to-top in place');
  assert.ok(partialMap.get('sel-b')!.x > 900 + 320);
}

// 3. Barycenter ordering uncrosses swapped parent->child edges in Layer 1
{
  const nodes: Node[] = [
    makeAiImage('p-top', 80, 80),
    makeAiImage('p-bottom', 80, 480),
    // Deliberately placed in swapped Y order before tidy
    makeAiBasicNode('c-from-bottom', 'text', 420, 260, 600, 40),
    makeAiBasicNode('c-from-top', 'text', 420, 260, 600, 600),
  ];
  const edges: Edge[] = [
    { id: 'e-top', source: 'p-top', target: 'c-from-top' },
    { id: 'e-bot', source: 'p-bottom', target: 'c-from-bottom' },
    // Tie both into one connected component via shared sink
    { id: 'e-m1', source: 'c-from-top', target: 'sink' },
    { id: 'e-m2', source: 'c-from-bottom', target: 'sink' },
  ];
  nodes.push(makeAiBasicNode('sink', 'page', 640, 800, 1200, 200));

  const tidyMap = byId(computeTidyPositions(nodes, edges));
  assert.ok(tidyMap.get('p-top')!.y < tidyMap.get('p-bottom')!.y);
  assert.ok(tidyMap.get('c-from-top')!.y < tidyMap.get('c-from-bottom')!.y, 'barycenter uncrosses edges');
  // Tall webpage sink stays top-aligned with band spine instead of floating predecessors downward
  assert.equal(tidyMap.get('sink')!.y, tidyMap.get('p-top')!.y);
}

console.log('canvas-organize-layout.test.ts passed');
