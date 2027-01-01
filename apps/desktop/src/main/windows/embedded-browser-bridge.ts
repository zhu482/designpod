import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { BrowserViewportMode } from "@designpod/adapters/browser-protocol";
import type {
  OdbDesktopBrowserAiActivity,
  OdbDesktopBrowserFetchedImage,
  OdbDesktopBrowserState,
} from "@designpod/contracts";

export interface EmbeddedBrowserBridgeBackend {
  listSessions(): readonly OdbDesktopBrowserState[];
  getState(sessionId: string): OdbDesktopBrowserState | null;
  navigate(input: {
    readonly sessionId: string;
    readonly action: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
    readonly url?: string;
    readonly mode?: BrowserViewportMode;
  }): Promise<OdbDesktopBrowserState | null>;
  sendCdpCommand(
    sessionId: string,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  setAiStatus(input: {
    readonly sessionId: string;
    readonly controlMode: "idle" | "ai" | "user";
    readonly aiActivity: OdbDesktopBrowserAiActivity | null;
  }): OdbDesktopBrowserState | null;
  fetchImage(sessionId: string, imageUrl: string): Promise<OdbDesktopBrowserFetchedImage | null>;
  closeSession(sessionId: string): boolean;
}

export interface DesktopBrowserBridgeDescriptor {
  readonly port: number;
  readonly token: string;
  readonly pid: number;
  readonly updatedAt: number;
  readonly engineDataRoot?: string;
}

export interface EmbeddedBrowserBridgeHandle {
  readonly port: number;
  readonly token: string;
  readonly descriptorPaths: readonly string[];
  stop(): Promise<void>;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function writeDescriptorAtomic(filePath: string, descriptor: DesktopBrowserBridgeDescriptor): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(descriptor), { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, filePath);
}

function removeDescriptorSafe(filePath: string): void {
  try {
    rmSync(filePath, { force: true });
  } catch {
    // Best-effort cleanup on exit.
  }
}

function verifyBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader?.startsWith("Bearer ")) return false;
  const provided = Buffer.from(authHeader.slice("Bearer ".length).trim(), "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Request body exceeds limit"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          resolve({});
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
    "cache-control": "no-store",
  });
  res.end(body);
}

/**
 * Starts a loopback-only (127.0.0.1), bearer-token authenticated CDP & session bridge
 * so local API/Worker AI tools drive the exact same Electron WebContentsView the user sees.
 */
export async function startEmbeddedBrowserBridge(
  backend: EmbeddedBrowserBridgeBackend,
  options?: { readonly descriptorPaths?: readonly string[]; readonly userDataDir?: string },
): Promise<EmbeddedBrowserBridgeHandle> {
  const token = randomBytes(32).toString("hex");
  const descriptorPaths: string[] = [];
  if (options?.descriptorPaths) {
    descriptorPaths.push(...options.descriptorPaths);
  } else {
    if (options?.userDataDir) {
      descriptorPaths.push(
        path.join(
          options.userDataDir,
          "stack",
          "data",
          "loom-engine",
          "browser-profiles",
          "_desktop-bridge.json",
        ),
      );
    }
    descriptorPaths.push(path.join(os.homedir(), ".designpod", "desktop-browser-bridge.json"));
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      if (!verifyBearerToken(req.headers.authorization, token)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }

      const urlPath = (req.url ?? "/").split("?", 1)[0] ?? "/";
      try {
        if (req.method === "GET" && urlPath === "/health") {
          sendJson(res, 200, {
            ok: true,
            pid: process.pid,
            sessions: backend.listSessions(),
          });
          return;
        }

        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "Method not allowed" });
          return;
        }

        const body = await readJsonBody(req);
        const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";

        if (urlPath === "/session/state") {
          if (!sessionId) {
            sendJson(res, 400, { ok: false, error: "sessionId is required" });
            return;
          }
          sendJson(res, 200, { ok: true, state: backend.getState(sessionId) });
          return;
        }

        if (urlPath === "/session/navigate") {
          const action = body.action;
          if (
            !sessionId ||
            (action !== "load" &&
              action !== "back" &&
              action !== "forward" &&
              action !== "reload" &&
              action !== "home" &&
              action !== "set-mode")
          ) {
            sendJson(res, 400, { ok: false, error: "sessionId and valid action are required" });
            return;
          }
          const mode =
            body.mode === "mobile" || body.mode === "tablet" || body.mode === "desktop"
              ? body.mode
              : undefined;
          const state = await backend.navigate({
            sessionId,
            action,
            ...(typeof body.url === "string" ? { url: body.url } : {}),
            ...(mode ? { mode } : {}),
          });
          sendJson(res, 200, { ok: true, state });
          return;
        }

        if (urlPath === "/session/cdp") {
          const method = typeof body.method === "string" ? body.method.trim() : "";
          if (!sessionId || !method) {
            sendJson(res, 400, { ok: false, error: "sessionId and method are required" });
            return;
          }
          const params =
            body.params && typeof body.params === "object" && !Array.isArray(body.params)
              ? (body.params as Record<string, unknown>)
              : undefined;
          const result = await backend.sendCdpCommand(sessionId, method, params);
          sendJson(res, 200, { ok: true, result });
          return;
        }

        if (urlPath === "/session/ai-status") {
          const controlMode = body.controlMode;
          if (
            !sessionId ||
            (controlMode !== "idle" && controlMode !== "ai" && controlMode !== "user")
          ) {
            sendJson(res, 400, {
              ok: false,
              error: "sessionId and valid controlMode are required",
            });
            return;
          }
          const aiActivity =
            body.aiActivity && typeof body.aiActivity === "object"
              ? (body.aiActivity as OdbDesktopBrowserAiActivity)
              : null;
          const state = backend.setAiStatus({ sessionId, controlMode, aiActivity });
          sendJson(res, 200, { ok: true, state });
          return;
        }

        if (urlPath === "/session/fetch-image") {
          const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl.trim() : "";
          if (!sessionId || !imageUrl) {
            sendJson(res, 400, { ok: false, error: "sessionId and imageUrl are required" });
            return;
          }
          const image = await backend.fetchImage(sessionId, imageUrl);
          sendJson(res, 200, { ok: true, image });
          return;
        }

        if (urlPath === "/session/close") {
          if (!sessionId) {
            sendJson(res, 400, { ok: false, error: "sessionId is required" });
            return;
          }
          const closed = backend.closeSession(sessionId);
          sendJson(res, 200, { ok: closed });
          return;
        }

        sendJson(res, 404, { ok: false, error: "Not found" });
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        resolve(addr.port);
      } else {
        reject(new Error("Failed to resolve embedded browser bridge port"));
      }
    });
  });

  const engineDataRoot = options?.userDataDir
    ? path.join(options.userDataDir, "stack", "data", "loom-engine")
    : undefined;
  const descriptor: DesktopBrowserBridgeDescriptor = {
    port,
    token,
    pid: process.pid,
    updatedAt: Date.now(),
    ...(engineDataRoot ? { engineDataRoot } : {}),
  };

  for (const filePath of descriptorPaths) {
    try {
      writeDescriptorAtomic(filePath, descriptor);
    } catch {
      // Non-fatal if an optional secondary path is not writable.
    }
  }

  let stopped = false;
  return {
    port,
    token,
    descriptorPaths,
    async stop() {
      if (stopped) return;
      stopped = true;
      for (const filePath of descriptorPaths) {
        removeDescriptorSafe(filePath);
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
