import assert from 'node:assert/strict';
import {
  computeAlignedNodePositions,
  computeLineageHighlight,
  computeMiniMapGeometry,
  computeNudgedPositions,
  computeSmartAlignmentGuides,
  miniMapPointToViewport,
  type CanvasNodeBox,
} from '../src/workbench/canvas-power-ops';

// 1. Multi-select alignment & distribution
const boxes: CanvasNodeBox[] = [
  { id: 'a', x: 100, y: 50, width: 200, height: 100 },
  { id: 'b', x: 420, y: 180, width: 100, height: 120 },
  { id: 'c', x: 700, y: 90, width: 200, height: 100 },
];

const alignedLeft = computeAlignedNodePositions(boxes, 'left');
assert.deepEqual(alignedLeft.map(item => item.x), [100, 100, 100]);

const alignedTop = computeAlignedNodePositions(boxes, 'top');
assert.deepEqual(alignedTop.map(item => item.y), [50, 50, 50]);

const distributedX = computeAlignedNodePositions(boxes, 'distribute-x');
// Total span = 900 - 100 = 800, sum widths = 500, gap = 150 -> b should land at 100 + 200 + 150 = 450
assert.equal(distributedX.find(item => item.id === 'a')?.x, 100);
assert.equal(distributedX.find(item => item.id === 'b')?.x, 450);
assert.equal(distributedX.find(item => item.id === 'c')?.x, 700);

// 2. Magnetic smart alignment guides
const snap = computeSmartAlignmentGuides(
  { id: 'moving', x: 104, y: 205, width: 200, height: 100 },
  [{ id: 'ref', x: 100, y: 200, width: 200, height: 100 }],
  7,
);
assert.equal(snap.snappedX, 100);
assert.equal(snap.snappedY, 200);
assert.equal(snap.guides.length, 2);
assert.equal(snap.guides[0]?.orientation, 'vertical');
assert.equal(snap.guides[1]?.orientation, 'horizontal');

// Outside threshold does not snap
const noSnap = computeSmartAlignmentGuides(
  { id: 'moving', x: 130, y: 230, width: 200, height: 100 },
  [{ id: 'ref', x: 100, y: 200, width: 200, height: 100 }],
  7,
);
assert.equal(noSnap.snappedX, 130);
assert.equal(noSnap.snappedY, 230);
assert.equal(noSnap.guides.length, 0);

// 3. Full multi-hop lineage highlighting (A -> B -> C -> D, unrelated X -> Y)
const graphEdges = [
  { id: 'e1', source: 'A', target: 'B' },
  { id: 'e2', source: 'B', target: 'C' },
  { id: 'e3', source: 'C', target: 'D' },
  { id: 'e4', source: 'X', target: 'Y' },
];
const lineage = computeLineageHighlight(new Set(['B']), graphEdges);
assert.deepEqual([...lineage.upstreamNodeIds], ['A']);
assert.deepEqual([...lineage.downstreamNodeIds].sort(), ['C', 'D']);
assert.deepEqual([...lineage.upstreamEdgeIds], ['e1']);
assert.deepEqual([...lineage.downstreamEdgeIds].sort(), ['e2', 'e3']);
assert.equal(lineage.relatedEdgeIds.has('e4'), false);
assert.equal(lineage.relatedNodeIds.has('X'), false);

// 4. Arrow nudge
const nudged = computeNudgedPositions([boxes[0]!], 16, -16);
assert.deepEqual(nudged, [{ id: 'a', x: 116, y: 34 }]);

// 5. MiniMap projection & click-to-pan round-trip
const vp = { x: 0, y: 0, zoom: 1, width: 1000, height: 700 };
const mapGeo = computeMiniMapGeometry(boxes, vp, 196, 128, 10);
assert.equal(mapGeo.nodes.length, 3);
const targetNodeRect = mapGeo.nodes[0]!;
const panned = miniMapPointToViewport(
  targetNodeRect.x + targetNodeRect.width / 2,
  targetNodeRect.y + targetNodeRect.height / 2,
  mapGeo,
  vp,
);
// Center of box 'a' is (200, 100); viewport center should land at x = 500 - 200 = 300, y = 350 - 100 = 250
assert.ok(Math.abs(panned.x - 300) < 1);
assert.ok(Math.abs(panned.y - 250) < 1);

console.log('CANVAS_POWER_OPS_TESTS_OK');
