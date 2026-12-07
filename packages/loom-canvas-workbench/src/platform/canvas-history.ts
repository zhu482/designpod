type State = Record<string, unknown>;
type Part = string | { id: string; index: number };
type Change = { path: Part[]; before: unknown; after: unknown };
type HistoryEntry = { changes: Change[]; mergeKey?: string; timestamp: number };
export type CanvasHistoryRecordOptions = {
  mergeKey?: string;
  mergeWindowMs?: number;
  now?: number;
};
export type CanvasHistoryStepStatus = 'empty' | 'applied' | 'skipped-conflict';
const MAX_HISTORY_STEPS = 50;
const DEFAULT_MERGE_WINDOW_MS = 2000;
const keys = new Set([
  'dismissedWorkflowResults',
  'workbenchInstances',
  'workbenchBasicNodes',
  'workbenchImages',
  'workbenchImageGroups',
  'workbenchOrganizationGroups',
  'workbenchWorkflowRunGroups',
  'workbenchCanvasForms',
  'workbenchWorkflowFlows',
  'workbenchPromptCards',
  'workbenchEdges',
  'workbenchWorkflowStagePositionsV2',
  'workbenchTaskDrafts',
  'storyboardAssetGroupPositions',
  'workbenchStoryboardAssets',
  'workbenchLockedNodeIds',
  'workbenchNodeZIndices',
]);
const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!equal(a[i], b[i])) return false;
    }
    return true;
  }
  const aRec = a as Record<string, unknown>;
  const bRec = b as Record<string, unknown>;
  const aKeys = Object.keys(aRec);
  const bKeys = Object.keys(bRec);
  let aDefined = 0;
  for (let i = 0; i < aKeys.length; i += 1) {
    const k = aKeys[i]!;
    if (aRec[k] === undefined) continue;
    aDefined += 1;
    if (!equal(aRec[k], bRec[k])) return false;
  }
  let bDefined = 0;
  for (let i = 0; i < bKeys.length; i += 1) {
    if (bRec[bKeys[i]!] !== undefined) bDefined += 1;
  }
  return aDefined === bDefined;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const entities = (v: unknown): v is Array<Record<string, unknown> & { id: string }> => Array.isArray(v) && v.every(item => object(item) && typeof item.id === 'string');

function pathKey(path: Part[]): string {
  return path.map(part => (typeof part === 'string' ? `k:${part}` : `i:${part.id}`)).join('/');
}

function diff(before: unknown, after: unknown, path: Part[], output: Change[]) {
  if (equal(before, after)) return;
  if (entities(before) && entities(after)) {
    const old = new Map(before.map(item => [item.id, item]));
    const indexes = new Map(before.map((item, index) => [item.id, index]));
    const next = new Map(after.map(item => [item.id, item]));
    for (const id of new Set([...old.keys(), ...next.keys()])) diff(old.get(id), next.get(id), [...path, { id, index: indexes.get(id) ?? -1 }], output);
  } else if (object(before) && object(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) diff(before[key], after[key], [...path, key], output);
  } else output.push({ path, before, after });
}

function changes(before: State, after: State) {
  const result: Change[] = [];
  for (const key of keys) {
    if (Object.is(before[key], after[key])) continue;
    const fallback =
      key === 'workbenchWorkflowRunGroups' ||
      key === 'dismissedWorkflowResults' ||
      key === 'workbenchTaskDrafts' ||
      key === 'workbenchWorkflowStagePositionsV2' ||
      key === 'storyboardAssetGroupPositions' ||
      key === 'workbenchNodeZIndices'
        ? {}
        : [];
    diff(before[key] ?? fallback, after[key] ?? fallback, [key], result);
  }
  return result;
}

function mergeChanges(existing: Change[], incoming: Change[]): Change[] {
  const merged = existing.map(change => ({ ...change }));
  const indexByKey = new Map(merged.map((change, idx) => [pathKey(change.path), idx]));
  for (const next of incoming) {
    const key = pathKey(next.path);
    const idx = indexByKey.get(key);
    if (idx === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(next);
    } else {
      merged[idx] = { path: merged[idx]!.path, before: merged[idx]!.before, after: next.after };
    }
  }
  return merged.filter(change => !equal(change.before, change.after));
}

function restore(current: unknown, path: Part[], expected: unknown, value: unknown): unknown {
  if (!path.length) return equal(current, expected) ? value : current;
  const [part, ...rest] = path;
  if (typeof part === 'string') {
    if (!object(current)) return current;
    const next = restore(current[part], rest, expected, value);
    if (equal(next, current[part])) return current;
    const result = { ...current };
    if (next === undefined) delete result[part]; else result[part] = next;
    return result;
  }
  if (!part || !entities(current)) return current;
  const index = current.findIndex(item => item.id === part.id);
  const next = restore(current[index], rest, expected, value);
  if (equal(next, current[index])) return current;
  const result = [...current];
  if (next === undefined) result.splice(index, 1);
  else if (index < 0) result.splice(part.index < 0 ? result.length : part.index, 0, next as typeof current[number]);
  else result[index] = next as typeof current[number];
  return result;
}

/** Session-local field deltas. Remote changes to the same field win over undo. */
export class CanvasHistory {
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  clear() { this.past = []; this.future = []; }
  record(before: State, after: State, options?: CanvasHistoryRecordOptions) {
    const entryChanges = changes(before, after);
    if (!entryChanges.length) return false;
    const now = options?.now ?? Date.now();
    const mergeKey = options?.mergeKey;
    const mergeWindowMs = options?.mergeWindowMs ?? DEFAULT_MERGE_WINDOW_MS;
    const top = this.past.at(-1);
    if (mergeKey && top && top.mergeKey === mergeKey && now - top.timestamp <= mergeWindowMs) {
      const combined = mergeChanges(top.changes, entryChanges);
      if (combined.length === 0) {
        this.past = this.past.slice(0, -1);
      } else {
        this.past = [
          ...this.past.slice(0, -1),
          { changes: combined, mergeKey, timestamp: now },
        ];
      }
      this.future = [];
      return true;
    }
    this.past = [
      ...this.past.slice(-(MAX_HISTORY_STEPS - 1)),
      { changes: entryChanges, ...(mergeKey ? { mergeKey } : {}), timestamp: now },
    ];
    this.future = [];
    return true;
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get undoCount() { return this.past.length; }
  get redoCount() { return this.future.length; }
  stepWithResult(current: State, redo = false): { next: State; status: CanvasHistoryStepStatus } {
    const from = redo ? this.future : this.past;
    const to = redo ? this.past : this.future;
    const entry = from.pop();
    if (!entry) return { next: current, status: 'empty' };
    let next: unknown = current;
    for (const change of [...entry.changes].reverse()) next = restore(next, change.path, change.after, change.before);
    // Only the changes actually applied can be redone; preserve concurrent updates.
    const inverse = changes(current, next as State);
    if (!inverse.length) {
      return { next: current, status: 'skipped-conflict' };
    }
    to.push({ changes: inverse, timestamp: Date.now() });
    if (to.length > MAX_HISTORY_STEPS) to.shift();
    return { next: next as State, status: 'applied' };
  }
  step(current: State, redo = false): State {
    return this.stepWithResult(current, redo).next;
  }
}
