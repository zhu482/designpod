// @vitest-environment jsdom
import React, { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasCompatProvider, mergeDirtyCanvasValue, useCanvasState } from "./canvas-compat";

function TestCanvasEditor() {
  const [title, setTitle] = useCanvasState("testTitle", "initial");
  return (
    <button type="button" data-testid="mutate-btn" onClick={() => setTitle(`${title}-edited`)}>
      {title}
    </button>
  );
}

describe("CanvasProvider save-error visibility and beforeunload protection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("shows a retryable save-error banner when PATCH fails, guards beforeunload, and clears once retry succeeds", async () => {
    let shouldFailPatch = true;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/canvas/state")) {
        return new Response(
          JSON.stringify({ ok: true, state: { testTitle: "initial" }, revision: 1 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "PATCH" && url.includes("/canvas/state")) {
        if (shouldFailPatch) {
          return new Response(JSON.stringify({ error: "disk full" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ ok: true, state: { testTitle: "initial-edited" }, revision: 2 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true, revision: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await act(async () => {
      root.render(
        <CanvasCompatProvider requestContext={{ agentId: "agent-1", projectId: "proj-1" }}>
          <TestCanvasEditor />
        </CanvasCompatProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Clean state: no banner and beforeunload is NOT intercepted.
    expect(container.querySelector('[data-testid="canvas-save-error-banner"]')).toBeNull();
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    // Mutate canvas state -> pending debounce -> beforeunload MUST intercept.
    const mutateBtn = container.querySelector('[data-testid="mutate-btn"]') as HTMLButtonElement;
    expect(mutateBtn).not.toBeNull();
    await act(async () => {
      mutateBtn.click();
    });
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    await act(async () => {
      window.dispatchEvent(dirtyUnload);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(dirtyUnload.defaultPrevented).toBe(true);

    // PATCH failed -> visible save-error banner appears and beforeunload keeps guarding.
    const banner = container.querySelector('[data-testid="canvas-save-error-banner"]');
    expect(banner).not.toBeNull();
    const failedUnload = new Event("beforeunload", { cancelable: true });
    await act(async () => {
      window.dispatchEvent(failedUnload);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(failedUnload.defaultPrevented).toBe(true);

    // Click "Retry now" after server recovers -> banner disappears and beforeunload is clear.
    shouldFailPatch = false;
    const retryBtn = banner?.querySelector("button") as HTMLButtonElement;
    expect(retryBtn).not.toBeNull();
    await act(async () => {
      retryBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(container.querySelector('[data-testid="canvas-save-error-banner"]')).toBeNull();
    const recoveredUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(recoveredUnload);
    expect(recoveredUnload.defaultPrevented).toBe(false);
  });

  it("merges locally dirty card geometry with concurrent server completion fields at node-field granularity", () => {
    const base = [{ id: "page-1", x: 100, y: 100, height: 400, generation: { status: "running" } }];
    const local = [
      { id: "page-1", x: 140, y: 100, height: 1280, generation: { status: "running" } },
    ];
    const remote = [
      {
        id: "page-1",
        x: 100,
        y: 100,
        height: 400,
        projectFilePath: "outputs/pages/demo.html",
        artifact: { status: "ready" },
      },
      { id: "proc-bp-1", kind: "text", title: "蓝图" },
    ];

    const merged = mergeDirtyCanvasValue(base, local, remote) as Array<Record<string, unknown>>;
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({
      id: "page-1",
      x: 140,
      y: 100,
      height: 1280,
      projectFilePath: "outputs/pages/demo.html",
      artifact: { status: "ready" },
    });
    expect("generation" in merged[0]!).toBe(false);
    expect(merged[1]?.id).toBe("proc-bp-1");
  });

  it("ignores explicit undefined local keys absent in base so server fields are never erased", () => {
    const base = [{ id: "page-1", x: 100, height: 400 }];
    const local = [{ id: "page-1", x: 120, height: 400, projectFilePath: undefined }];
    const remote = [
      { id: "page-1", x: 100, height: 400, projectFilePath: "outputs/pages/final.html" },
    ];

    const merged = mergeDirtyCanvasValue(base, local, remote) as Array<Record<string, unknown>>;
    expect(merged[0]).toEqual({
      id: "page-1",
      x: 120,
      height: 400,
      projectFilePath: "outputs/pages/final.html",
    });
  });
});
