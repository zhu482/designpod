// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostConnectionBanner } from "../../components/shell/HostConnectionBanner";
import { followStream } from "./follow-stream";
import {
  reportHostStreamState,
  resetHostConnectionStateForTests,
  useHostConnectionState,
} from "./host-connection";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: unknown }) => children ?? null,
}));

describe("host-connection + HostConnectionBanner", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    resetHostConnectionStateForTests();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetHostConnectionStateForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not flash on brief disconnects and surfaces reconnecting -> reconnected -> online", async () => {
    let observedState = "";
    function Probe() {
      observedState = useHostConnectionState();
      return <HostConnectionBanner />;
    }

    await act(async () => {
      root.render(<Probe />);
    });
    expect(observedState).toBe("online");
    expect(container.querySelector('[data-testid="host-connection-banner"]')).toBeNull();

    // Brief disconnect (<1500ms) followed by connect never shows the banner.
    await act(async () => {
      reportHostStreamState("reconnecting");
      vi.advanceTimersByTime(1000);
      reportHostStreamState("connected");
      vi.advanceTimersByTime(1000);
    });
    expect(observedState).toBe("online");
    expect(container.querySelector('[data-testid="host-connection-banner"]')).toBeNull();

    // Sustained disconnect (>=1500ms) surfaces reconnecting banner.
    await act(async () => {
      reportHostStreamState("reconnecting");
      vi.advanceTimersByTime(1600);
    });
    expect(observedState).toBe("reconnecting");
    const reconnectingBanner = container.querySelector('[data-testid="host-connection-banner"]');
    expect(reconnectingBanner?.getAttribute("data-state")).toBe("reconnecting");
    expect(reconnectingBanner?.textContent).toContain("Host disconnected — reconnecting…");

    // Reconnecting shows brief confirmation then settles back to online.
    await act(async () => {
      reportHostStreamState("connected");
    });
    expect(observedState).toBe("reconnected");
    const reconnectedBanner = container.querySelector('[data-testid="host-connection-banner"]');
    expect(reconnectedBanner?.getAttribute("data-state")).toBe("reconnected");
    expect(reconnectedBanner?.textContent).toContain("Reconnected to host");

    await act(async () => {
      vi.advanceTimersByTime(2600);
    });
    expect(observedState).toBe("online");
    expect(container.querySelector('[data-testid="host-connection-banner"]')).toBeNull();
  });

  it("reacts immediately to browser offline events", async () => {
    let observedState = "";
    function Probe() {
      observedState = useHostConnectionState();
      return <HostConnectionBanner />;
    }

    await act(async () => {
      root.render(<Probe />);
    });
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(observedState).toBe("reconnecting");
  });

  it("emits connected and reconnecting state changes from followStream", async () => {
    const states: string[] = [];
    let attempt = 0;
    const stop = followStream(
      async () => {
        attempt += 1;
        if (attempt === 1) {
          async function* first() {
            yield "ok";
            throw new TypeError("network reset");
          }
          return first();
        }
        async function* second(signal?: AbortSignal) {
          yield "recovered";
          await new Promise<void>((resolve) => {
            if (signal?.aborted) resolve();
            else signal?.addEventListener("abort", () => resolve(), { once: true });
          });
        }
        return second();
      },
      () => {},
      undefined,
      { onStateChange: (s) => states.push(s) },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(states).toEqual(["connected", "reconnecting"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500);
    });
    expect(states).toEqual(["connected", "reconnecting", "connected"]);
    stop();
  });
});
