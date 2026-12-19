import type { BrowserWindow, WebContentsView } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  dispatchEmbeddedBrowserInput,
  EmbeddedBrowserFramePump,
  runCdpSerializedWithTimeout,
} from "./embedded-browser-cdp.js";

describe("runCdpSerializedWithTimeout & EmbeddedBrowserFramePump", () => {
  it("recovers the CDP queue and detaches debugger when a command hangs", async () => {
    let attached = false;
    const attach = vi.fn(() => {
      attached = true;
    });
    const detach = vi.fn(() => {
      attached = false;
    });
    const fakeEntry = {
      view: {
        webContents: {
          isDestroyed: () => false,
          debugger: {
            isAttached: () => attached,
            attach,
            detach,
          },
        },
      } as unknown as WebContentsView,
      cdpChain: Promise.resolve(),
    };

    const hanging = runCdpSerializedWithTimeout(fakeEntry, () => new Promise<string>(() => {}), 40);
    const followUp = runCdpSerializedWithTimeout(fakeEntry, async () => "recovered", 200);

    await expect(hanging).rejects.toThrow("timed out after 40ms");
    await expect(followUp).resolves.toBe("recovered");
    expect(detach).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledTimes(2);
  });

  it("pushes deduplicated JPEG frames and stops cleanly when AI control ends", async () => {
    const emitted: Array<{ dataUrl: string; seq: number }> = [];
    const pump = new EmbeddedBrowserFramePump((_entry, frame) => {
      emitted.push({ dataUrl: frame.dataUrl, seq: frame.seq });
    });

    const payloads = ["FRAME_A", "FRAME_A", "FRAME_B"];
    let idx = 0;
    const entry = {
      sessionId: "sess-1",
      owner: { isDestroyed: () => false } as unknown as BrowserWindow,
      view: {
        getBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
        webContents: {
          isDestroyed: () => false,
          debugger: {
            isAttached: () => true,
            attach: vi.fn(),
            detach: vi.fn(),
            sendCommand: vi.fn(async () => ({
              data: payloads[Math.min(idx++, payloads.length - 1)],
            })),
          },
        },
      } as unknown as WebContentsView,
      attached: false,
      url: "https://www.apple.com/",
      controlMode: "ai" as "idle" | "ai" | "user",
      cdpChain: Promise.resolve(),
    };

    await pump.captureNow(entry);
    await pump.captureNow(entry);
    await pump.captureNow(entry);

    expect(emitted).toHaveLength(2);
    expect(emitted[0]?.dataUrl).toBe("data:image/jpeg;base64,FRAME_A");
    expect(emitted[1]?.dataUrl).toBe("data:image/jpeg;base64,FRAME_B");
    pump.clearAll();
  });

  it("forwards native pointer/wheel/keyboard input and refuses input while AI controls", () => {
    const sendInputEvent = vi.fn();
    const focus = vi.fn();
    const executeJavaScript = vi.fn(async () => true);
    const pump = new EmbeddedBrowserFramePump(() => {});
    const pulseSpy = vi.spyOn(pump, "pulseLiveBurst").mockImplementation(() => {});

    const entry = {
      sessionId: "sess-in",
      owner: { isDestroyed: () => false } as unknown as BrowserWindow,
      view: {
        getBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
        webContents: {
          isDestroyed: () => false,
          focus,
          sendInputEvent,
          executeJavaScript,
        },
      } as unknown as WebContentsView,
      attached: false,
      url: "https://linear.app/",
      controlMode: "idle" as "idle" | "ai" | "user",
      cdpChain: Promise.resolve(),
    };

    expect(
      dispatchEmbeddedBrowserInput(
        entry,
        { type: "input_mouse", eventType: "mousePressed", x: 120, y: 80, button: "left" },
        pump,
      ),
    ).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(sendInputEvent).toHaveBeenCalledWith({
      type: "mouseDown",
      x: 120,
      y: 80,
      button: "left",
      clickCount: 1,
    });

    expect(
      dispatchEmbeddedBrowserInput(
        entry,
        { type: "input_mouse", eventType: "mouseWheel", x: 200, y: 200, deltaX: 0, deltaY: 240 },
        pump,
      ),
    ).toBe(true);
    expect(executeJavaScript).toHaveBeenCalledTimes(1);
    expect(pulseSpy).toHaveBeenCalled();

    // Refuse manual input while AI holds control
    entry.controlMode = "ai";
    expect(
      dispatchEmbeddedBrowserInput(
        entry,
        { type: "input_keyboard", eventType: "char", text: "a" },
        pump,
      ),
    ).toBe(false);
    pump.clearAll();
  });
});
