import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasLineageStoreReader } from "./personal-asset-lineage-cache.js";
import { PersonalAssetLineageCache } from "./personal-asset-lineage-cache.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
});

function makeAsset(id: string, name: string): LoomPersonalAsset {
  return {
    id,
    owner: "local-personal",
    kind: "image",
    name,
    parentId: null,
    spaceId: "default",
    description: "",
    tags: [],
    favorite: false,
    source: { filename: name },
    versions: [
      { id: "v1", hash: `h-${id}`, filename: name, mime: "image/png", size: 10, createdAt: 1 },
    ],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    revision: 1,
  };
}

describe("PersonalAssetLineageCache", () => {
  it("skips re-reading unchanged canvas snapshots and invalidates only when canvas revision changes", async () => {
    const root = mkdtempSync(join(tmpdir(), "odb-lineage-cache-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));

    // Seed workspace directory for space-1 / bot-1 with default project.
    const projDir = join(root, "space-1", "bot-1", ".loom");
    mkdirSync(projDir, { recursive: true });
    writeFileSync(
      join(projDir, "projects.json"),
      JSON.stringify({ projects: [{ id: "default", title: "Main Canvas", updatedAt: 1 }] }),
    );

    let rev = 1;
    let state: Record<string, unknown> = {
      nodes: [
        { id: "n1", data: { assetId: "pa_1", title: "a.png" } },
        { id: "n2", data: { assetId: "pa_2", title: "b.png" } },
      ],
      edges: [{ source: "n1", target: "n2", label: "主视觉延展" }],
    };

    const getCanvasRevision = vi.fn(async () => rev);
    const getCanvasState = vi.fn(async () => ({ state, revision: rev }));
    const canvasStore: CanvasLineageStoreReader = { getCanvasRevision, getCanvasState };

    const cache = new PersonalAssetLineageCache();
    const assets = [makeAsset("pa_1", "a.png"), makeAsset("pa_2", "b.png")];

    // First call reads state from canvasStore.
    const first = await cache.collectCanvasLineage({
      workspacesRoot: root,
      spaceKey: "space-1",
      activeAssets: assets,
      canvasStore,
    });
    expect(first).toHaveLength(1);
    expect(first[0]?.edges).toEqual([
      { fromFileId: "pa_1", toFileId: "pa_2", label: "主视觉延展" },
    ]);
    expect(getCanvasState).toHaveBeenCalledTimes(1);

    // Second call with same revision hits cache (zero getCanvasState reads).
    const second = await cache.collectCanvasLineage({
      workspacesRoot: root,
      spaceKey: "space-1",
      activeAssets: assets,
      canvasStore,
    });
    expect(second).toEqual(first);
    expect(getCanvasState).toHaveBeenCalledTimes(1);

    // Bumping revision invalidates the cached canvas and re-reads updated edges.
    rev = 2;
    state = {
      nodes: [
        { id: "n1", data: { assetId: "pa_1", title: "a.png" } },
        { id: "n2", data: { assetId: "pa_2", title: "b.png" } },
      ],
      edges: [{ source: "n1", target: "n2", label: "二次精修" }],
    };
    const third = await cache.collectCanvasLineage({
      workspacesRoot: root,
      spaceKey: "space-1",
      activeAssets: assets,
      canvasStore,
    });
    expect(getCanvasState).toHaveBeenCalledTimes(2);
    expect(third[0]?.edges).toEqual([{ fromFileId: "pa_1", toFileId: "pa_2", label: "二次精修" }]);
  });
});
