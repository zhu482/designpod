import { describe, expect, it } from "vitest";
import {
  collectRestoredNodeIds,
  normalizeNodeIdList,
  partitionDeletableNodes,
  resolvePendingActivationIds,
} from "./canvas-shortcuts";

describe("canvas-shortcuts selection & deletion helpers", () => {
  it("normalizes node ID lists by trimming, removing blanks, and preserving first occurrence", () => {
    expect(normalizeNodeIdList([" a ", "", "b", "a", "  ", "c ", "b"])).toEqual(["a", "b", "c"]);
    expect(normalizeNodeIdList([])).toEqual([]);
  });

  it("resolves pending multi-node activation once mounted and keeps pending while waiting", () => {
    const waiting = resolvePendingActivationIds(["n1", "n2"], new Set(["other"]));
    expect(waiting).toEqual({ matchedIds: [], remainingPending: ["n1", "n2"] });

    const mounted = resolvePendingActivationIds(["n1", "n2", "n3"], new Set(["n1", "n3"]));
    expect(mounted).toEqual({ matchedIds: ["n1", "n3"], remainingPending: null });

    expect(resolvePendingActivationIds(null, new Set(["n1"]))).toEqual({
      matchedIds: [],
      remainingPending: null,
    });
  });

  it("collects only newly restored top-level visible cards after undo/redo", () => {
    const prevIds = new Set(["existing-1"]);
    const desired = [
      { id: "existing-1", type: "basicCanvas" },
      { id: "restored-1", type: "basicCanvas" },
      { id: "restored-2", type: "imageAsset" },
      { id: "restored-child", type: "imageAsset", parentId: "restored-group" },
      { id: "restored-prompt", type: "promptCard" },
      { id: "restored-hidden", type: "basicCanvas", hidden: true },
    ];
    expect(collectRestoredNodeIds(desired, prevIds)).toEqual(["restored-1", "restored-2"]);
  });

  it("partitions deletable nodes and reports blockedByLock only when locks block all deletions", () => {
    type TestNode = { id: string; type?: string; deletable?: boolean };
    const isDeletable = (node: TestNode) =>
      node.deletable !== false && node.type !== "storyboardAssetGroup";

    // All selected nodes are locked -> blockedByLock = true, nothing deleted
    expect(
      partitionDeletableNodes(
        [
          { id: "a", type: "basicCanvas" },
          { id: "b", type: "imageAsset" },
        ],
        new Set(["a", "b"]),
        isDeletable,
      ),
    ).toEqual({ toDelete: [], blockedByLock: true });

    // Mix of locked and unlocked -> deletes only unlocked items, not blocked
    expect(
      partitionDeletableNodes(
        [
          { id: "a", type: "basicCanvas" },
          { id: "b", type: "imageAsset" },
        ],
        new Set(["a"]),
        isDeletable,
      ),
    ).toEqual({ toDelete: [{ id: "b", type: "imageAsset" }], blockedByLock: false });

    // Non-deletable unlocked node without locks -> blockedByLock = false, nothing deleted
    expect(
      partitionDeletableNodes([{ id: "s1", type: "storyboardAssetGroup" }], new Set(), isDeletable),
    ).toEqual({ toDelete: [], blockedByLock: false });
  });
});
