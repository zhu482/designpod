import assert from 'node:assert/strict';
import { planDownstreamCascade } from '../src/workbench/canvas-cascade-refresh';

// 1. Diamond DAG topological ordering: A -> B, A -> C, B -> D, C -> D
const diamondEdges = [
  { id: 'e1', source: 'A', target: 'B' },
  { id: 'e2', source: 'A', target: 'C' },
  { id: 'e3', source: 'B', target: 'D' },
  { id: 'e4', source: 'C', target: 'D' },
];
const diamondPlan = planDownstreamCascade(new Set(['A']), diamondEdges);
assert.equal(diamondPlan.orderedNodeIds.length, 3);
assert.ok(diamondPlan.orderedNodeIds.indexOf('B') < diamondPlan.orderedNodeIds.indexOf('D'));
assert.ok(diamondPlan.orderedNodeIds.indexOf('C') < diamondPlan.orderedNodeIds.indexOf('D'));
assert.deepEqual(diamondPlan.skippedPausedNodeIds, []);

// 2. Paused wire skips isolated downstream branch automatically
const pausedEdges = [
  { id: 'e1', source: 'A', target: 'B' },
  { id: 'e2', source: 'B', target: 'C' },
  { id: 'e3', source: 'A', target: 'P', paused: true },
  { id: 'e4', source: 'P', target: 'Q' },
];
const pausedPlan = planDownstreamCascade(
  new Set(['A']),
  pausedEdges,
  new Set(['B', 'C', 'P', 'Q']),
  new Set(['B', 'C', 'P', 'Q']),
);
assert.deepEqual(pausedPlan.orderedNodeIds, ['B', 'C']);
assert.deepEqual(pausedPlan.staleNodeIds, ['B', 'C']);
assert.deepEqual(pausedPlan.skippedPausedNodeIds.sort(), ['P', 'Q']);

// 3. Stale subset filter keeps topological order
const stalePlan = planDownstreamCascade(
  new Set(['A']),
  diamondEdges,
  new Set(['D', 'B']),
  new Set(['B', 'C', 'D']),
);
assert.deepEqual(stalePlan.staleNodeIds, ['B', 'D']);

// 4. Cycle safety (never hangs)
const cyclicEdges = [
  { id: 'e1', source: 'A', target: 'B' },
  { id: 'e2', source: 'B', target: 'C' },
  { id: 'e3', source: 'C', target: 'B' },
];
const cyclicPlan = planDownstreamCascade(new Set(['A']), cyclicEdges);
assert.equal(cyclicPlan.orderedNodeIds.length, 2);

console.log('CANVAS_CASCADE_REFRESH_TESTS_OK');
