import { describe, expect, it } from 'vitest';
import { CanvasHistory } from './canvas-history';

describe('CanvasHistory', () => {
  it('coalesces consecutive edits with the same mergeKey within the merge window into one undo step', () => {
    const history = new CanvasHistory();
    const s0 = { workbenchBasicNodes: [{ id: 'n1', title: 'Old', text: 'Hello' }] };
    const s1 = { workbenchBasicNodes: [{ id: 'n1', title: 'Old', text: 'Hello W' }] };
    const s2 = { workbenchBasicNodes: [{ id: 'n1', title: 'Old', text: 'Hello World' }] };

    expect(history.record(s0, s1, { mergeKey: 'text:n1', mergeWindowMs: 2500, now: 1000 })).toBe(true);
    expect(history.record(s1, s2, { mergeKey: 'text:n1', mergeWindowMs: 2500, now: 1600 })).toBe(true);
    expect(history.undoCount).toBe(1);

    const undone = history.stepWithResult(s2, false);
    expect(undone.status).toBe('applied');
    expect((undone.next.workbenchBasicNodes as Array<{ text: string }>)[0]?.text).toBe('Hello');
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);

    const redone = history.stepWithResult(undone.next, true);
    expect(redone.status).toBe('applied');
    expect((redone.next.workbenchBasicNodes as Array<{ text: string }>)[0]?.text).toBe('Hello World');
  });

  it('drops phantom undo entry when edits revert back to the original value inside the merge window', () => {
    const history = new CanvasHistory();
    const s0 = { workbenchBasicNodes: [{ id: 'n1', title: 'Draft', text: 'abc' }] };
    const s1 = { workbenchBasicNodes: [{ id: 'n1', title: 'Draft', text: 'abcdef' }] };

    expect(history.record(s0, s1, { mergeKey: 'text:n1', mergeWindowMs: 2500, now: 1000 })).toBe(true);
    expect(history.record(s1, s0, { mergeKey: 'text:n1', mergeWindowMs: 2500, now: 1300 })).toBe(true);
    expect(history.undoCount).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it('starts a separate undo step after the merge window expires', () => {
    const history = new CanvasHistory();
    const s0 = { workbenchBasicNodes: [{ id: 'n1', text: 'a' }] };
    const s1 = { workbenchBasicNodes: [{ id: 'n1', text: 'ab' }] };
    const s2 = { workbenchBasicNodes: [{ id: 'n1', text: 'abc' }] };

    history.record(s0, s1, { mergeKey: 'text:n1', mergeWindowMs: 2000, now: 1000 });
    history.record(s1, s2, { mergeKey: 'text:n1', mergeWindowMs: 2000, now: 4000 });
    expect(history.undoCount).toBe(2);
  });

  it('reports skipped-conflict when remote/AI updates overwrote the same field', () => {
    const history = new CanvasHistory();
    const s0 = { workbenchBasicNodes: [{ id: 'n1', text: 'v1' }] };
    const s1 = { workbenchBasicNodes: [{ id: 'n1', text: 'v2' }] };
    const remote = { workbenchBasicNodes: [{ id: 'n1', text: 'ai-v3' }] };

    history.record(s0, s1, { now: 1000 });
    const result = history.stepWithResult(remote, false);
    expect(result.status).toBe('skipped-conflict');
    expect((result.next.workbenchBasicNodes as Array<{ text: string }>)[0]?.text).toBe('ai-v3');
  });

  it('tracks locked node IDs and layer z-indices in undo/redo history', () => {
    const history = new CanvasHistory();
    const s0 = { workbenchLockedNodeIds: [], workbenchNodeZIndices: {} };
    const s1 = { workbenchLockedNodeIds: ['card-1'], workbenchNodeZIndices: { 'card-1': 12 } };

    expect(history.record(s0, s1, { now: 1000 })).toBe(true);
    const undone = history.stepWithResult(s1, false);
    expect(undone.status).toBe('applied');
    expect(undone.next.workbenchLockedNodeIds).toEqual([]);
    expect(undone.next.workbenchNodeZIndices).toEqual({});

    const redone = history.stepWithResult(undone.next, true);
    expect(redone.status).toBe('applied');
    expect(redone.next.workbenchLockedNodeIds).toEqual(['card-1']);
    expect(redone.next.workbenchNodeZIndices).toEqual({ 'card-1': 12 });
  });
});
