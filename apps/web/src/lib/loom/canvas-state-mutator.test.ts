// @vitest-environment jsdom
import type { LoomCanvasBackend } from "@designpod/canvas-host";
import type { LoomCanvasJsonValue } from "@designpod/canvas-host/canvas";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import { describe, expect, it, vi } from "vitest";
import { mutateCanvasStateWithRetry } from "./canvas-state-mutator";

describe("mutateCanvasStateWithRetry", () => {
  it("retries once on revision conflict with a fresh snapshot and emits canvas refresh", async () => {
    let revision = 1;
    let patchCalls = 0;
    const refreshSpy = vi.fn();
    const off = onLoomCanvasEvent("loom:canvas-refresh-now", () => refreshSpy());

    const getCanvasState = vi.fn(async () => ({
      state: { workbenchBasicNodes: [{ id: `existing-r${revision}` }] } as Record<
        string,
        LoomCanvasJsonValue
      >,
      revision,
    }));
    const patchCanvasState = vi.fn(async () => {
      patchCalls += 1;
      if (patchCalls === 1) {
        revision = 2;
        throw new Error("revision conflict");
      }
      return { state: {} as Record<string, LoomCanvasJsonValue>, revision: 3 };
    });
    const backend: Pick<LoomCanvasBackend, "getCanvasState" | "patchCanvasState"> = {
      getCanvasState,
      patchCanvasState,
    };

    try {
      const result = await mutateCanvasStateWithRetry({
        backend,
        agentId: "agent-1",
        projectId: "proj-1",
        plan: (remoteState, rev) => ({
          changes: {
            workbenchBasicNodes: [
              ...((remoteState.workbenchBasicNodes as LoomCanvasJsonValue[]) ?? []),
              { id: `added-on-r${rev}` },
            ],
          },
          result: { rev },
        }),
      });

      expect(result).toEqual({ rev: 2 });
      expect(getCanvasState).toHaveBeenCalledTimes(2);
      expect(patchCanvasState).toHaveBeenCalledTimes(2);
      expect(patchCanvasState).toHaveBeenLastCalledWith(
        expect.objectContaining({
          agentId: "agent-1",
          projectId: "proj-1",
          expectedRevision: 2,
          base: { workbenchBasicNodes: [{ id: "existing-r2" }] },
        }),
      );
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it("skips patching and refresh notification when plan returns skip: true", async () => {
    const refreshSpy = vi.fn();
    const off = onLoomCanvasEvent("loom:canvas-refresh-now", () => refreshSpy());

    const getCanvasState = vi.fn(async () => ({
      state: {} as Record<string, LoomCanvasJsonValue>,
      revision: 5,
    }));
    const patchCanvasState = vi.fn(async () => ({
      state: {} as Record<string, LoomCanvasJsonValue>,
      revision: 6,
    }));
    const backend: Pick<LoomCanvasBackend, "getCanvasState" | "patchCanvasState"> = {
      getCanvasState,
      patchCanvasState,
    };

    try {
      const result = await mutateCanvasStateWithRetry({
        backend,
        agentId: "agent-1",
        plan: () => ({ skip: true, result: "noop" }),
      });
      expect(result).toBe("noop");
      expect(patchCanvasState).not.toHaveBeenCalled();
      expect(refreshSpy).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });
});
