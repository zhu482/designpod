import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type {
  EmbeddedBrowserBridgeBackend,
  EmbeddedBrowserBridgeHandle,
} from "./embedded-browser-bridge.js";
import { startEmbeddedBrowserBridge } from "./embedded-browser-bridge.js";

describe("embedded-browser-bridge", () => {
  const handles: EmbeddedBrowserBridgeHandle[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.stop();
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("enforces bearer auth, writes 0600 descriptor, routes CDP & AI status, and cleans up on stop", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dp-bridge-test-"));
    tempDirs.push(dir);
    const descriptorPath = path.join(dir, "_desktop-bridge.json");

    let controlMode: "idle" | "ai" | "user" = "idle";
    const cdpCalls: Array<{ sessionId: string; method: string; params?: Record<string, unknown> }> =
      [];

    const backend: EmbeddedBrowserBridgeBackend = {
      listSessions: () => [
        {
          sessionId: "node-card-1",
          url: "https://dribbble.com",
          title: "Dribbble",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          viewportMode: "desktop",
          loadError: null,
          controlMode,
          aiActivity: null,
        },
      ],
      getState: (sessionId) => ({
        sessionId,
        url: "https://dribbble.com",
        title: "Dribbble",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        viewportMode: "desktop",
        loadError: null,
        controlMode,
        aiActivity: null,
      }),
      navigate: async ({ sessionId, url }) => ({
        sessionId,
        url: url ?? "https://dribbble.com",
        title: "Loaded",
        loading: false,
        canGoBack: true,
        canGoForward: false,
        viewportMode: "desktop",
        loadError: null,
        controlMode,
        aiActivity: null,
      }),
      sendCdpCommand: async (sessionId, method, params) => {
        cdpCalls.push({ sessionId, method, ...(params ? { params } : {}) });
        return { result: { value: { ok: true } } };
      },
      setAiStatus: ({ sessionId, controlMode: nextMode, aiActivity }) => {
        controlMode = nextMode;
        return {
          sessionId,
          url: "https://dribbble.com",
          title: "Dribbble",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          viewportMode: "desktop",
          loadError: null,
          controlMode,
          aiActivity,
        };
      },
      fetchImage: async () => ({ base64: "aW1n", mime: "image/png", ext: ".png" }),
      closeSession: () => true,
    };

    const handle = await startEmbeddedBrowserBridge(backend, {
      descriptorPaths: [descriptorPath],
    });
    handles.push(handle);

    expect(existsSync(descriptorPath)).toBe(true);
    const mode = statSync(descriptorPath).mode & 0o777;
    expect(mode).toBe(0o600);
    const saved = JSON.parse(readFileSync(descriptorPath, "utf8")) as {
      port: number;
      token: string;
      pid: number;
    };
    expect(saved.port).toBe(handle.port);
    expect(saved.token).toBe(handle.token);
    expect(saved.pid).toBe(process.pid);

    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const unauth = await fetch(`${baseUrl}/health`);
    expect(unauth.status).toBe(401);

    const badToken = await fetch(`${baseUrl}/health`, {
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(badToken.status).toBe(401);

    const healthRes = await fetch(`${baseUrl}/health`, {
      headers: { authorization: `Bearer ${handle.token}` },
    });
    expect(healthRes.status).toBe(200);

    const cdpRes = await fetch(`${baseUrl}/session/cdp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${handle.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sessionId: "node-card-1",
        method: "Runtime.evaluate",
        params: { expression: "1+1", returnByValue: true },
      }),
    });
    expect(cdpRes.status).toBe(200);
    expect(cdpCalls).toHaveLength(1);
    expect(cdpCalls[0]?.method).toBe("Runtime.evaluate");

    const aiRes = await fetch(`${baseUrl}/session/ai-status`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${handle.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sessionId: "node-card-1",
        controlMode: "ai",
        aiActivity: { active: true, actionKind: "act", label: "Clicking", updatedAt: 1 },
      }),
    });
    expect(aiRes.status).toBe(200);
    expect(controlMode).toBe("ai");

    await handle.stop();
    handles.pop();
    expect(existsSync(descriptorPath)).toBe(false);
  });
});
