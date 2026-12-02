import assert from 'node:assert/strict';
import {
  computeLayeredZIndices,
  getNextCycledNodeId,
  isCanvasShortcutBlockedElement,
  sortNodesSpatially,
} from '../src/workbench/canvas-shortcuts';
import { CANVAS_INPUT_SELECTOR } from '../src/workbench/canvas-interaction';

// 1. Focus / overlay blocking checks
const fakeInput = {
  closest: (sel: string) => (sel.includes('textarea') ? {} : null),
};
const fakeSettingsOverlay = {
  closest: (sel: string) => (sel.includes('user-settings') ? {} : null),
};
const fakeCanvasBody = {
  closest: () => null,
};

assert.equal(isCanvasShortcutBlockedElement(fakeInput, CANVAS_INPUT_SELECTOR), true);
assert.equal(isCanvasShortcutBlockedElement(fakeSettingsOverlay, CANVAS_INPUT_SELECTOR), true);
assert.equal(isCanvasShortcutBlockedElement(fakeCanvasBody, CANVAS_INPUT_SELECTOR), false);
assert.equal(isCanvasShortcutBlockedElement(null, CANVAS_INPUT_SELECTOR), false);

// 2. Spatial Tab / Shift+Tab node cycling
const boxes = [
  { id: 'c', x: 500, y: 300, width: 320, height: 220 },
  { id: 'b', x: 480, y: 40, width: 320, height: 220 },
  { id: 'a', x: 60, y: 55, width: 320, height: 220 },
];
assert.deepEqual(sortNodesSpatially(boxes).map(b => b.id), ['a', 'b', 'c']);
assert.equal(getNextCycledNodeId(boxes, [], 1), 'a');
assert.equal(getNextCycledNodeId(boxes, [], -1), 'c');
assert.equal(getNextCycledNodeId(boxes, ['a'], 1), 'b');
assert.equal(getNextCycledNodeId(boxes, ['c'], 1), 'a');
assert.equal(getNextCycledNodeId(boxes, ['a'], -1), 'c');

// 3. Layering ] / [ z-index computation (keeps groups untouched)
const nodes = [
  { id: 'grp', zIndex: -1, isGroup: true },
  { id: 'n1', zIndex: 1 },
  { id: 'n2', zIndex: 2 },
  { id: 'n3', zIndex: 3 },
];

const toFront = computeLayeredZIndices(nodes, new Set(['n1']), 'front');
assert.equal(toFront.grp, undefined);
assert.ok((toFront.n1 ?? 0) > (toFront.n2 ?? 0));
assert.ok((toFront.n1 ?? 0) > (toFront.n3 ?? 0));

const toBack = computeLayeredZIndices(nodes, new Set(['n3']), 'back');
assert.equal(toBack.grp, undefined);
assert.equal(toBack.n3, 1);
assert.ok((toBack.n1 ?? 0) > (toBack.n3 ?? 0));
assert.ok((toBack.n2 ?? 0) > (toBack.n3 ?? 0));

console.log('canvas-shortcuts.test.ts passed');
