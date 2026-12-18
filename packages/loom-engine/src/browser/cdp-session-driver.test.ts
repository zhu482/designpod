import { describe, expect, it } from "vitest";
import type { CdpSocketLike } from "./cdp-client.js";
import { CdpClient } from "./cdp-client.js";
import type { CdpStepVisualEvent } from "./cdp-session-driver.js";
import { CdpSessionDriver } from "./cdp-session-driver.js";

class MockCdpSocket implements CdpSocketLike {
  readyState = 1;
  readonly sent: Array<{ id: number; method: string; params?: Record<string, unknown> }> = [];
  readonly #listeners = new Map<string, Set<(arg: unknown) => void>>();
  readonly #handler: (
    msg: { id: number; method: string; params?: Record<string, unknown> },
    socket: MockCdpSocket,
  ) => void;

  constructor(
    handler: (
      msg: { id: number; method: string; params?: Record<string, unknown> },
      socket: MockCdpSocket,
    ) => void,
  ) {
    this.#handler = handler;
  }

  send(data: string): void {
    const parsed = JSON.parse(data) as {
      id: number;
      method: string;
      params?: Record<string, unknown>;
    };
    this.sent.push(parsed);
    queueMicrotask(() => {
      this.#handler(parsed, this);
    });
  }

  emitMessage(payload: Record<string, unknown>): void {
    const listeners = this.#listeners.get("message");
    if (!listeners) return;
    const raw = JSON.stringify(payload);
    for (const fn of listeners) {
      fn({ data: raw });
    }
  }

  close(): void {
    this.readyState = 3;
    const listeners = this.#listeners.get("close");
    if (!listeners) return;
    for (const fn of listeners) {
      fn(undefined);
    }
  }

  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: string, listener: (...args: never[]) => void): void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(listener as (arg: unknown) => void);
  }
}

describe("CdpClient & CdpSessionDriver", () => {
  it("runs batched click/fill/press steps and returns a fresh design snapshot in one flow", async () => {
    const socket = new MockCdpSocket((msg, sock) => {
      if (msg.method === "Page.enable" || msg.method === "Runtime.enable") {
        sock.emitMessage({ id: msg.id, result: {} });
        return;
      }
      if (msg.method === "Runtime.evaluate") {
        const expr = String(msg.params?.expression ?? "");
        if (expr.includes("found: rect.width > 0") || expr.includes("el.focus()")) {
          sock.emitMessage({
            id: msg.id,
            result: {
              result: {
                value: {
                  x: 240,
                  y: 120,
                  box: { x: 90, y: 100, width: 300, height: 40 },
                  found: true,
                },
              },
            },
          });
          return;
        }
        if (expr.includes("data-dp-ref")) {
          sock.emitMessage({
            id: msg.id,
            result: {
              result: {
                value: {
                  url: "https://example.com/search?q=minimal",
                  title: "Search",
                  viewport: { width: 1440, height: 900 },
                  scrollY: 0,
                  scrollHeight: 1800,
                  elements: [
                    {
                      ref: "e1",
                      role: "textbox",
                      tag: "input",
                      name: "Search",
                      x: 240,
                      y: 120,
                      width: 300,
                      height: 40,
                    },
                  ],
                  sections: [
                    { selector: "main", tag: "main", label: "Results", y: 80, height: 900 },
                  ],
                  colors: [{ hex: "#FFFFFF", count: 100, role: "background" }],
                  fonts: [{ family: "Inter", role: "body", sizePx: 14, weight: "400" }],
                  imageCount: 6,
                  textPreview: "Minimal design inspiration",
                },
              },
            },
          });
          return;
        }
        if (expr.includes("location.href")) {
          sock.emitMessage({
            id: msg.id,
            result: {
              result: { value: { url: "https://example.com/search?q=minimal", title: "Search" } },
            },
          });
          return;
        }
        sock.emitMessage({ id: msg.id, result: { result: { value: true } } });
        return;
      }
      sock.emitMessage({ id: msg.id, result: {} });
    });

    const client = new CdpClient(socket);
    const driver = new CdpSessionDriver(client, {
      kind: "user-chrome",
      sessionId: "test-session",
    });

    const visuals: CdpStepVisualEvent[] = [];
    const result = await driver.act(
      [
        { action: "fill", target: "@e1", value: "minimal" },
        { action: "press", key: "Enter" },
        { action: "click", target: "@e1" },
      ],
      {
        includeSnapshot: true,
        onStepVisual: (ev) => {
          visuals.push(ev);
        },
      },
    );

    expect(result.completed).toBe(3);
    expect(result.url).toBe("https://example.com/search?q=minimal");
    expect(result.snapshot?.elements).toHaveLength(1);
    expect(socket.sent.some((m) => m.method === "Input.insertText")).toBe(true);
    expect(socket.sent.some((m) => m.method === "Input.dispatchKeyEvent")).toBe(true);
    expect(socket.sent.some((m) => m.method === "Input.dispatchMouseEvent")).toBe(true);
    expect(visuals.some((v) => v.phase === "before" && v.gesture === "type" && v.x === 240)).toBe(
      true,
    );
    expect(
      visuals.some(
        (v) =>
          v.phase === "before" &&
          v.gesture === "click" &&
          v.targetBox?.width === 300 &&
          v.targetBox?.height === 40,
      ),
    ).toBe(true);
    expect(visuals.some((v) => v.phase === "after" && v.step.action === "click")).toBe(true);
  });

  it("applies real mobile emulation and captures clipped section screenshots", async () => {
    const socket = new MockCdpSocket((msg, sock) => {
      if (msg.method === "Page.captureScreenshot") {
        sock.emitMessage({ id: msg.id, result: { data: "aW1hZ2U=" } });
        return;
      }
      if (msg.method === "Runtime.evaluate") {
        sock.emitMessage({
          id: msg.id,
          result: { result: { value: { url: "https://example.com", title: "Home" } } },
        });
        return;
      }
      sock.emitMessage({ id: msg.id, result: {} });
    });

    const client = new CdpClient(socket);
    const driver = new CdpSessionDriver(client, {
      kind: "managed",
      sessionId: "sec-shot",
    });

    const viewport = await driver.setViewport("mobile");
    expect(viewport).toEqual({ width: 390, height: 844 });
    expect(
      socket.sent.find((m) => m.method === "Emulation.setDeviceMetricsOverride")?.params,
    ).toMatchObject({ width: 390, height: 844, mobile: true });
    expect(
      socket.sent.find((m) => m.method === "Emulation.setTouchEmulationEnabled")?.params,
    ).toMatchObject({ enabled: true });

    const shot = await driver.capture({
      format: "webp",
      quality: 85,
      clip: { x: 0, y: 100, width: 390, height: 420 },
    });
    expect(shot.mime).toBe("image/webp");
    expect(shot.base64).toBe("aW1hZ2U=");
    expect(socket.sent.find((m) => m.method === "Page.captureScreenshot")?.params).toMatchObject({
      format: "webp",
      quality: 85,
      clip: { x: 0, y: 100, width: 390, height: 420, scale: 1 },
    });
  });

  it("resolves @sN section targets for clipped capture and reports mid-batch failure cleanly", async () => {
    const socket = new MockCdpSocket((msg, sock) => {
      if (msg.method === "Page.captureScreenshot") {
        sock.emitMessage({ id: msg.id, result: { data: "c2VjdGlvbg==" } });
        return;
      }
      if (msg.method === "Runtime.evaluate") {
        const expr = String(msg.params?.expression ?? "");
        if (expr.includes("data-dp-section")) {
          sock.emitMessage({
            id: msg.id,
            result: {
              result: { value: { x: 40, y: 680, width: 1200, height: 520, found: true } },
            },
          });
          return;
        }
        if (expr.includes("found: rect.width > 0")) {
          if (expr.includes("#missing")) {
            sock.emitMessage({
              id: msg.id,
              result: { result: { value: { x: 0, y: 0, found: false } } },
            });
            return;
          }
          sock.emitMessage({
            id: msg.id,
            result: { result: { value: { x: 100, y: 100, found: true } } },
          });
          return;
        }
        if (expr.includes("location.href")) {
          sock.emitMessage({
            id: msg.id,
            result: { result: { value: { url: "https://example.com/pricing", title: "Pricing" } } },
          });
          return;
        }
        sock.emitMessage({ id: msg.id, result: { result: { value: true } } });
        return;
      }
      sock.emitMessage({ id: msg.id, result: {} });
    });

    const client = new CdpClient(socket);
    const driver = new CdpSessionDriver(client, {
      kind: "electron",
      sessionId: "m3-test",
    });

    const sectionShot = await driver.capture({ target: "@s2", padding: 12 });
    expect(sectionShot.base64).toBe("c2VjdGlvbg==");
    expect(socket.sent.find((m) => m.method === "Page.captureScreenshot")?.params).toMatchObject({
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 40, y: 680, width: 1200, height: 520, scale: 1 },
    });

    const partial = await driver.act(
      [
        { action: "click", target: "@e1" },
        { action: "click", target: "#missing" },
        { action: "scroll", direction: "down", amount: 300 },
      ],
      { returnErrorReport: true },
    );
    expect(partial.completed).toBe(1);
    expect(partial.total).toBe(3);
    expect(partial.failedStepIndex).toBe(1);
    expect(partial.error).toMatch(/#missing/);
  });

  it("rejects in-flight commands immediately when the CDP socket closes", async () => {
    const socket = new MockCdpSocket(() => {
      // Intentionally never reply before close.
    });
    const client = new CdpClient(socket);
    const pending = client.send("Page.navigate", { url: "https://example.com" });
    socket.close();
    await expect(pending).rejects.toThrow(/CDP connection closed/i);
  });
});
