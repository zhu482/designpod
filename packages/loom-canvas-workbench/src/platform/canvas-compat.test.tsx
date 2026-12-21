// @vitest-environment jsdom
import { act } from "react";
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

  it("retries a single transient 502 blip silently without flashing the banner, then surfaces on consecutive failures", async () => {
    let patchAttempts = 0;
    let failCount = 1;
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
        patchAttempts += 1;
        if (patchAttempts <= failCount) {
          return new Response("Bad Gateway", { status: 502 });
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

    const mutateBtn = container.querySelector('[data-testid="mutate-btn"]') as HTMLButtonElement;
    await act(async () => {
      mutateBtn.click();
    });
    // Flush via beforeunload -> 1st PATCH returns 502 (transient) -> banner stays hidden!
    await act(async () => {
      window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(patchAttempts).toBe(1);
    expect(container.querySelector('[data-testid="canvas-save-error-banner"]')).toBeNull();

    // Trigger a 2nd consecutive 502 failure -> banner MUST appear now.
    failCount = 2;
    await act(async () => {
      window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(patchAttempts).toBe(2);
    expect(container.querySelector('[data-testid="canvas-save-error-banner"]')).not.toBeNull();

    // 3rd attempt succeeds -> banner clears cleanly.
    const retryBtn = container.querySelector(
      '[data-testid="canvas-save-error-banner"] button',
    ) as HTMLButtonElement;
    await act(async () => {
      retryBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(patchAttempts).toBe(3);
    expect(container.querySelector('[data-testid="canvas-save-error-banner"]')).toBeNull();
  });

  it("carries the earlier baseValue forward when a newer edit arrives during a failed PATCH", async () => {
    const patchBodies: Array<{ base: Record<string, unknown>; changes: Record<string, unknown> }> =
      [];
    let resolveFirstPatch!: (resp: Response) => void;
    let attempt = 0;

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
        attempt += 1;
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          base: Record<string, unknown>;
          changes: Record<string, unknown>;
        };
        patchBodies.push(parsed);
        if (attempt === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstPatch = resolve;
          });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            state: { testTitle: parsed.changes.testTitle },
            revision: 2,
          }),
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

    const mutateBtn = container.querySelector('[data-testid="mutate-btn"]') as HTMLButtonElement;
    // First edit -> start PATCH #1 (held open)
    await act(async () => {
      mutateBtn.click();
    });
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
    });
    expect(attempt).toBe(1);

    // Second edit while PATCH #1 is still in flight
    await act(async () => {
      mutateBtn.click();
    });

    // Fail PATCH #1 with 500 -> retry must carry original base "initial" (not "initial-edited")
    await act(async () => {
      resolveFirstPatch(new Response(JSON.stringify({ error: "transient" }), { status: 500 }));
      await new Promise((r) => setTimeout(r, 20));
    });

    const retryBtn = container.querySelector(
      '[data-testid="canvas-save-error-banner"] button',
    ) as HTMLButtonElement;
    await act(async () => {
      retryBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(patchBodies).toHaveLength(2);
    expect(patchBodies[1]?.base.testTitle).toBe("initial");
    expect(patchBodies[1]?.changes.testTitle).toBe("initial-edited-edited");
  });
});
