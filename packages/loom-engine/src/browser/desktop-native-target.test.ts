import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DesktopNativeBridgeClient,
  discoverDesktopBrowserBridge,
  ElectronNativeTarget,
} from "./desktop-native-target.js";

describe("ElectronNativeTarget & desktop bridge discovery", () => {
  const servers: http.Server[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("discovers stack-local bridge descriptor, strips space prefix, and drives CDP snapshot + act", async () => {
    const token = "a".repeat(64);
    const seenSessions: string[] = [];
    const seenMethods: string[] = [];

    const server = http.createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401);
        res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<
          string,
          unknown
        >;
        if (typeof body.sessionId === "string") seenSessions.push(body.sessionId);

        if (req.url === "/session/navigate") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              ok: true,
              state: {
                sessionId: body.sessionId,
                url: body.url ?? "https://example.com",
                title: "Example Studio",
                loading: false,
                canGoBack: false,
                canGoForward: false,
                viewportMode: "desktop",
                loadError: null,
              },
            }),
          );
          return;
        }
        if (req.url === "/session/cdp") {
          const method = String(body.method ?? "");
          seenMethods.push(method);
          const params = (body.params ?? {}) as Record<string, unknown>;
          let result: Record<string, unknown> = {};
          if (method === "Runtime.evaluate") {
            const expr = String(params.expression ?? "");
            if (expr.includes("found: rect.width > 0")) {
              result = { result: { value: { x: 120, y: 60, found: true } } };
            } else if (expr.includes("data-dp-ref")) {
              result = {
                result: {
                  value: {
                    url: "https://example.com",
                    title: "Example Studio",
                    viewport: { width: 1440, height: 900 },
                    scrollY: 0,
                    scrollHeight: 1600,
                    elements: [
                      {
                        ref: "e1",
                        role: "button",
                        tag: "button",
                        name: "Explore",
                        x: 120,
                        y: 60,
                        width: 90,
                        height: 36,
                      },
                    ],
                    sections: [],
                    colors: [{ hex: "#FFFFFF", count: 100, role: "background" }],
                    fonts: [{ family: "Inter", role: "body", sizePx: 14, weight: "400" }],
                    imageCount: 4,
                    textPreview: "Example Studio",
                  },
                },
              };
            } else {
              result = {
                result: { value: { url: "https://example.com", title: "Example Studio" } },
              };
            }
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, result }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    servers.push(server);

    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        resolve(addr && typeof addr === "object" ? addr.port : 0);
      });
    });

    const dataRoot = mkdtempSync(path.join(os.tmpdir(), "dp-native-target-"));
    tempDirs.push(dataRoot);
    const profilesDir = path.join(dataRoot, "browser-profiles");
    mkdirSync(profilesDir, { recursive: true });
    writeFileSync(
      path.join(profilesDir, "_desktop-bridge.json"),
      JSON.stringify({ port, token, pid: process.pid, updatedAt: Date.now() }),
      "utf8",
    );

    const found = discoverDesktopBrowserBridge(dataRoot);
    expect(found?.port).toBe(port);

    const client = new DesktopNativeBridgeClient(found!);
    const target = new ElectronNativeTarget(
      client,
      "space_alpha_0123-node-card-9",
      "space_alpha_0123456",
    );
    expect(target.sessionId).toBe("node-card-9");

    const nav = await target.navigate("https://example.com");
    expect(nav.title).toBe("Example Studio");

    const snap = await target.snapshot();
    expect(snap.elements[0]?.ref).toBe("e1");

    const act = await target.act([{ action: "click", target: "@e1" }], { includeSnapshot: true });
    expect(act.completed).toBe(1);
    expect(seenSessions.every((id) => id === "node-card-9")).toBe(true);
    expect(seenMethods).toContain("Input.dispatchMouseEvent");
  });

  it("ignores unrelated per-user desktop bridges when engineDataRoot does not match and DESIGNPOD_DESKTOP_STACK_TOKEN is unset", () => {
    const isolatedRoot = mkdtempSync(path.join(os.tmpdir(), "dp-web-isolated-"));
    tempDirs.push(isolatedRoot);
    const prevNodeEnv = process.env.NODE_ENV;
    const prevVitest = process.env.VITEST;
    const prevStackToken = process.env.DESIGNPOD_DESKTOP_STACK_TOKEN;
    try {
      process.env.NODE_ENV = "development";
      delete process.env.VITEST;
      delete process.env.DESIGNPOD_DESKTOP_STACK_TOKEN;
      expect(discoverDesktopBrowserBridge(isolatedRoot)).toBeNull();
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevVitest === undefined) delete process.env.VITEST;
      else process.env.VITEST = prevVitest;
      if (prevStackToken === undefined) delete process.env.DESIGNPOD_DESKTOP_STACK_TOKEN;
      else process.env.DESIGNPOD_DESKTOP_STACK_TOKEN = prevStackToken;
    }
  });
});
