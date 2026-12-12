#!/usr/bin/env tsx
/**
 * Places specified Design System cards onto a Loom workspace canvas project
 * in a clean horizontal row below existing cards without overlapping.
 *
 * Usage:
 *   npx tsx scripts/batch-v4-place-on-canvas.ts \
 *     --space f9fdc5523575b91995814a0e6dff5543 \
 *     --agent cmx477cd1lu5gws41xbsbeiot \
 *     --project proj-11dc2a20 \
 *     --ids ref-linear-3affd07f,ref-stripe-13ed6122,ref-apple-c4475712,ref-daylight-defb0ad4,ref-polestar-9a2e9add
 */

import { join } from "node:path";
import type { LoomCanvasRecord, LoomJsonValue } from "@designpod/canvas-contracts/ipc";
import { applyQueuedOp, LoomCanvasStore } from "../packages/loom-engine/src/canvas-store.js";
import { LoomDesignSystemStore, summarizeAsset } from "../packages/loom-engine/src/design-system/store.js";

const DEFAULT_DATA_ROOT = "/Users/zhuzhiheng/Desktop/loom-new/data";
const DEFAULT_WIDTH = 860;
const DEFAULT_HEIGHT = 980;
const COL_GAP = 72;

function getArg(flag: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required flag ${flag}`);
}

function getNumArg(flag: string): number | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    const n = Number(process.argv[idx + 1]!);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

async function main() {
  const dataRoot = getArg("--data-root", DEFAULT_DATA_ROOT);
  const spaceId = getArg("--space", "f9fdc5523575b91995814a0e6dff5543");
  const agentId = getArg("--agent", "cmx477cd1lu5gws41xbsbeiot");
  const projectId = getArg("--project", "proj-11dc2a20");
  const ids = getArg("--ids")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const dsStore = new LoomDesignSystemStore(join(dataRoot, "loom-engine", "design-systems", spaceId));
  const workspaceDir = join(dataRoot, "loom-workspaces", spaceId, agentId);
  const canvasStore = new LoomCanvasStore(() => workspaceDir);

  const initial = await canvasStore.getCanvasState(agentId, projectId);
  const baseState = (initial.state ?? {}) as LoomCanvasRecord;
  const basicNodes = Array.isArray(baseState.workbenchBasicNodes)
    ? (baseState.workbenchBasicNodes as LoomCanvasRecord[])
    : [];
  const images = Array.isArray(baseState.workbenchImages)
    ? (baseState.workbenchImages as LoomCanvasRecord[])
    : [];
  const instances = Array.isArray(baseState.workbenchInstances)
    ? (baseState.workbenchInstances as LoomCanvasRecord[])
    : [];

  // Place cleanly in one horizontal row
  const replacingIds = new Set(ids);
  const anchorNodes = [...basicNodes, ...images, ...instances].filter(
    (n) => !replacingIds.has(String(n.designSystemId || "")),
  );
  const maxExistingY =
    anchorNodes.length > 0
      ? Math.max(...anchorNodes.map((n) => Number(n.y || 0) + Number(n.height || 300)))
      : 0;
  const startY = getNumArg("--start-y") ?? Math.round(maxExistingY + 220);
  const startX = getNumArg("--start-x") ?? 1330;

  let workingState: LoomCanvasRecord = baseState;
  const placedNodes: Array<{
    id: string;
    name: string;
    designSystemId: string;
    x: number;
    y: number;
  }> = [];

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const asset = dsStore.get(id);
    if (!asset) throw new Error(`Design system asset "${id}" not found in ${spaceId}`);
    const summary = summarizeAsset(asset);
    const existingDs = (
      Array.isArray(workingState.workbenchBasicNodes)
        ? (workingState.workbenchBasicNodes as LoomCanvasRecord[])
        : []
    ).find((n) => n.kind === "design-system" && n.designSystemId === id);

    const cardId =
      typeof existingDs?.id === "string" && existingDs.id
        ? existingDs.id
        : `ds-${id.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 28)}`;
    const x = startX + i * (DEFAULT_WIDTH + COL_GAP);
    const y = startY;

    const next = applyQueuedOp(workingState, {
      type: "add-design-system",
      id: cardId,
      designSystemId: asset.id,
      designSystemSnapshot: summary as unknown as LoomJsonValue,
      title: asset.name,
      text: asset.markdown,
      x,
      y,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
    });
    if (!next) throw new Error(`Failed to apply add-design-system for ${id}`);
    workingState = next;
    placedNodes.push({ id: cardId, name: asset.name, designSystemId: asset.id, x, y });
  }

  const nextNodes = Array.isArray(workingState.workbenchBasicNodes)
    ? workingState.workbenchBasicNodes
    : [];
  const patched = await canvasStore.patchCanvasState({
    agentId,
    projectId,
    changes: {
      workbenchBasicNodes: nextNodes,
      ...(workingState.loomLastAiEdit ? { loomLastAiEdit: workingState.loomLastAiEdit } : {}),
    },
    base: baseState,
    expectedRevision: initial.revision,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        projectId,
        previousRevision: initial.revision,
        newRevision: patched.revision,
        placed: placedNodes,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
