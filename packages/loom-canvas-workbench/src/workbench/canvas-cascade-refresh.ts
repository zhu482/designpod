import React from 'react';

export interface CascadeEdgeInfo {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly paused?: boolean;
}

export interface CascadePlan {
  /** All reachable downstream nodes in topological execution order (excluding seeds). */
  readonly orderedNodeIds: string[];
  /** Subset of orderedNodeIds that are currently stale (or all if staleNodeIds omitted). */
  readonly staleNodeIds: string[];
  /** Reachable only through paused edges (skipped during cascade). */
  readonly skippedPausedNodeIds: string[];
}

export interface CascadeNodeRunner {
  readonly title: () => string;
  readonly trigger: () => void | Promise<void>;
  readonly isRunning: () => boolean;
  readonly isStale: () => boolean;
  readonly canRun: () => boolean;
}

export interface CascadeRunProgress {
  readonly active: boolean;
  readonly currentIndex: number;
  readonly total: number;
  readonly currentNodeId: string | null;
  readonly currentTitle: string;
  readonly completedCount: number;
  readonly skippedCount: number;
}

export interface CanvasCascadeController {
  readonly registerRunner: (nodeId: string, runner: CascadeNodeRunner) => () => void;
  readonly refreshNode: (nodeId: string) => void;
  readonly refreshDownstream: (sourceNodeId: string, options?: { onlyStale?: boolean }) => void;
  readonly getDownstreamStatus: (sourceNodeId: string) => { total: number; stale: number; skippedPaused: number };
  readonly progress: CascadeRunProgress;
  readonly stop: () => void;
}

export const CanvasCascadeContext = React.createContext<CanvasCascadeController | null>(null);

export function useCanvasCascade(): CanvasCascadeController | null {
  return React.useContext(CanvasCascadeContext);
}

export function useRegisterCascadeRunner(nodeId: string, runner: CascadeNodeRunner): void {
  const cascade = useCanvasCascade();
  const runnerRef = React.useRef(runner);
  runnerRef.current = runner;

  React.useEffect(() => {
    if (!cascade || !nodeId) return;
    return cascade.registerRunner(nodeId, {
      title: () => runnerRef.current.title(),
      trigger: () => runnerRef.current.trigger(),
      isRunning: () => runnerRef.current.isRunning(),
      isStale: () => runnerRef.current.isStale(),
      canRun: () => runnerRef.current.canRun(),
    });
  }, [cascade, nodeId]);
}

/**
 * Computes topological downstream execution order from one or more source nodes.
 * Active edges (`!paused`) define runnable flow; nodes only reachable via paused edges
 * are reported in `skippedPausedNodeIds` and never executed.
 */
export function planDownstreamCascade(
  sourceNodeIds: ReadonlySet<string>,
  edges: readonly CascadeEdgeInfo[],
  staleNodeIds?: ReadonlySet<string>,
  runnableNodeIds?: ReadonlySet<string>,
): CascadePlan {
  if (sourceNodeIds.size === 0 || edges.length === 0) {
    return { orderedNodeIds: [], staleNodeIds: [], skippedPausedNodeIds: [] };
  }

  const activeOut = new Map<string, string[]>();
  const allOut = new Map<string, string[]>();

  for (const edge of edges) {
    if (!edge.source || !edge.target || edge.source === edge.target) continue;
    const allList = allOut.get(edge.source);
    if (allList) allList.push(edge.target);
    else allOut.set(edge.source, [edge.target]);

    if (!edge.paused) {
      const actList = activeOut.get(edge.source);
      if (actList) actList.push(edge.target);
      else activeOut.set(edge.source, [edge.target]);
    }
  }

  // 1. Reachable via active (non-paused) edges
  const reachableActive = new Set<string>();
  const activeQueue = [...sourceNodeIds];
  while (activeQueue.length > 0) {
    const current = activeQueue.shift()!;
    for (const next of activeOut.get(current) ?? []) {
      if (sourceNodeIds.has(next) || reachableActive.has(next)) continue;
      reachableActive.add(next);
      activeQueue.push(next);
    }
  }

  // 2. Reachable via any edge (to report nodes skipped due to paused wires)
  const reachableAll = new Set<string>();
  const allQueue = [...sourceNodeIds];
  while (allQueue.length > 0) {
    const current = allQueue.shift()!;
    for (const next of allOut.get(current) ?? []) {
      if (sourceNodeIds.has(next) || reachableAll.has(next)) continue;
      reachableAll.add(next);
      allQueue.push(next);
    }
  }

  const skippedPausedNodeIds = [...reachableAll].filter(
    id => !reachableActive.has(id) && (!runnableNodeIds || runnableNodeIds.has(id)),
  );

  // 3. Topological sort (Kahn) over reachableActive subgraph
  const inDegree = new Map<string, number>();
  const subAdj = new Map<string, string[]>();
  for (const id of reachableActive) {
    inDegree.set(id, 0);
    subAdj.set(id, []);
  }
  for (const edge of edges) {
    if (edge.paused) continue;
    if (reachableActive.has(edge.source) && reachableActive.has(edge.target)) {
      subAdj.get(edge.source)!.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }

  const ready: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(id);
  }

  const sorted: string[] = [];
  const visited = new Set<string>();
  while (ready.length > 0) {
    const node = ready.shift()!;
    if (visited.has(node)) continue;
    visited.add(node);
    sorted.push(node);
    for (const next of subAdj.get(node) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) ready.push(next);
    }
  }
  // Append any remaining nodes in case of cycle so execution never hangs
  for (const id of reachableActive) {
    if (!visited.has(id)) sorted.push(id);
  }

  const orderedNodeIds = runnableNodeIds ? sorted.filter(id => runnableNodeIds.has(id)) : sorted;
  const staleOrdered = staleNodeIds
    ? orderedNodeIds.filter(id => staleNodeIds.has(id))
    : orderedNodeIds;

  return {
    orderedNodeIds,
    staleNodeIds: staleOrdered,
    skippedPausedNodeIds,
  };
}
