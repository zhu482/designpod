import { readFile } from "node:fs/promises";
import path from "node:path";

export interface CdpSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  addEventListener(type: "close", listener: () => void): void;
}

export interface CdpTargetInfo {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly url: string;
  readonly webSocketDebuggerUrl?: string;
}

export interface CdpSendOptions {
  readonly sessionId?: string;
  readonly timeoutMs?: number;
}

export interface CdpCommandTransport {
  send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    options?: CdpSendOptions,
  ): Promise<T>;
  waitForEvent?(
    method: string,
    options?: {
      readonly timeoutMs?: number;
      readonly predicate?: (params: Record<string, unknown>, sessionId?: string) => boolean;
    },
  ): Promise<Record<string, unknown>>;
  close(): void;
}

type CdpEventListener = (params: Record<string, unknown>, sessionId?: string) => void;

interface PendingRequest {
  readonly method: string;
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;
const WS_OPEN_STATE = 1;

function toTextMessage(data: unknown): string {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return String(data ?? "");
}

/**
 * Persistent zero-dependency Chrome DevTools Protocol client built on Node's native WebSocket.
 * Works uniformly against managed Chromium, Electron WebContents CDP bridges, and user Chrome.
 */
export class CdpClient {
  readonly #socket: CdpSocketLike;
  readonly #pending = new Map<number, PendingRequest>();
  readonly #listeners = new Map<string, Set<CdpEventListener>>();
  #nextId = 1;
  #closed = false;

  constructor(socket: CdpSocketLike) {
    this.#socket = socket;
    this.#socket.addEventListener("message", (event) => {
      this.#handleMessage(toTextMessage(event.data));
    });
    this.#socket.addEventListener("close", () => {
      this.#handleClose("CDP connection closed");
    });
    this.#socket.addEventListener("error", () => {
      this.#handleClose("CDP socket error");
    });
  }

  static async connect(
    wsUrl: string,
    options?: {
      readonly timeoutMs?: number;
      readonly socketFactory?: (url: string) => CdpSocketLike;
    },
  ): Promise<CdpClient> {
    const timeoutMs = options?.timeoutMs ?? 8_000;
    const socket = options?.socketFactory
      ? options.socketFactory(wsUrl)
      : (new WebSocket(wsUrl) as unknown as CdpSocketLike);

    if (socket.readyState === WS_OPEN_STATE) {
      return new CdpClient(socket);
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          socket.close();
        } catch {
          // Socket was never fully opened.
        }
        reject(new Error(`Timed out connecting to CDP endpoint (${timeoutMs}ms): ${wsUrl}`));
      }, timeoutMs);

      socket.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener("error", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Failed to connect to CDP endpoint: ${wsUrl}`));
      });
      socket.addEventListener("close", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`CDP endpoint closed before handshake completed: ${wsUrl}`));
      });
    });

    return new CdpClient(socket);
  }

  get closed(): boolean {
    return this.#closed;
  }

  send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    options?: CdpSendOptions,
  ): Promise<T> {
    if (this.#closed || this.#socket.readyState !== WS_OPEN_STATE) {
      return Promise.reject(new Error(`CDP client is closed (cannot call ${method})`));
    }

    const id = this.#nextId++;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP command timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);

      this.#pending.set(id, {
        method,
        resolve: resolve as (value: Record<string, unknown>) => void,
        reject,
        timer,
      });

      const payload: Record<string, unknown> = { id, method };
      if (params && Object.keys(params).length > 0) {
        payload.params = params;
      }
      if (options?.sessionId) {
        payload.sessionId = options.sessionId;
      }

      try {
        this.#socket.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  on(method: string, listener: CdpEventListener): () => void {
    let bucket = this.#listeners.get(method);
    if (!bucket) {
      bucket = new Set();
      this.#listeners.set(method, bucket);
    }
    bucket.add(listener);
    return () => {
      bucket?.delete(listener);
      if (bucket && bucket.size === 0) {
        this.#listeners.delete(method);
      }
    };
  }

  waitForEvent(
    method: string,
    options?: {
      readonly timeoutMs?: number;
      readonly predicate?: (params: Record<string, unknown>, sessionId?: string) => boolean;
    },
  ): Promise<Record<string, unknown>> {
    if (this.#closed) {
      return Promise.reject(new Error(`CDP client is closed while waiting for ${method}`));
    }
    const timeoutMs = options?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      let unsub: (() => void) | null = null;
      const timer = setTimeout(() => {
        unsub?.();
        reject(new Error(`Timed out waiting for CDP event ${method} (${timeoutMs}ms)`));
      }, timeoutMs);

      unsub = this.on(method, (params, sessionId) => {
        if (options?.predicate && !options.predicate(params, sessionId)) return;
        clearTimeout(timer);
        unsub?.();
        resolve(params);
      });
    });
  }

  close(): void {
    if (this.#closed) return;
    this.#handleClose("CDP client closed by caller");
    try {
      this.#socket.close(1000, "normal closure");
    } catch {
      // Ignore already-closed sockets.
    }
  }

  #handleMessage(raw: string): void {
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object") return;
      parsed = value as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof parsed.id === "number") {
      const pending = this.#pending.get(parsed.id);
      if (!pending) return;
      this.#pending.delete(parsed.id);
      clearTimeout(pending.timer);

      const errorObj = parsed.error as { message?: string; code?: number } | undefined;
      if (errorObj) {
        pending.reject(
          new Error(
            `CDP ${pending.method} failed (${errorObj.code ?? "error"}): ${errorObj.message ?? "unknown error"}`,
          ),
        );
        return;
      }
      const result =
        parsed.result && typeof parsed.result === "object"
          ? (parsed.result as Record<string, unknown>)
          : {};
      pending.resolve(result);
      return;
    }

    if (typeof parsed.method === "string") {
      const bucket = this.#listeners.get(parsed.method);
      if (!bucket || bucket.size === 0) return;
      const params =
        parsed.params && typeof parsed.params === "object"
          ? (parsed.params as Record<string, unknown>)
          : {};
      const sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : undefined;
      for (const listener of Array.from(bucket)) {
        try {
          listener(params, sessionId);
        } catch {
          // Isolate listener errors so other subscribers still receive events.
        }
      }
    }
  }

  #handleClose(reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    const error = new Error(reason);
    for (const [id, pending] of this.#pending.entries()) {
      clearTimeout(pending.timer);
      this.#pending.delete(id);
      pending.reject(error);
    }
    this.#listeners.clear();
  }
}

export async function readDevToolsActivePort(userDataDir: string): Promise<string | null> {
  try {
    const raw = await readFile(path.join(userDataDir, "DevToolsActivePort"), "utf8");
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const port = Number.parseInt(lines[0] ?? "", 10);
    const wsPath = lines[1] ?? "";
    if (!Number.isFinite(port) || port <= 0 || !wsPath.startsWith("/")) {
      return null;
    }
    return `ws://127.0.0.1:${port}${wsPath}`;
  } catch {
    return null;
  }
}

function normalizeHttpEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{2,5}$/.test(trimmed)) {
    return `http://127.0.0.1:${trimmed}`;
  }
  return trimmed.replace(/\/+$/, "");
}

export async function listCdpTargets(
  endpoint: string,
  timeoutMs = 3_000,
): Promise<readonly CdpTargetInfo[]> {
  const base = normalizeHttpEndpoint(endpoint);
  const res = await fetch(`${base}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Failed to query CDP targets at ${base}/json/list (${res.status})`);
  }
  const raw = (await res.json()) as unknown;
  if (!Array.isArray(raw)) return [];
  const targets: CdpTargetInfo[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || typeof record.type !== "string") continue;
    targets.push({
      id: record.id,
      type: record.type,
      title: typeof record.title === "string" ? record.title : "",
      url: typeof record.url === "string" ? record.url : "",
      ...(typeof record.webSocketDebuggerUrl === "string"
        ? { webSocketDebuggerUrl: record.webSocketDebuggerUrl }
        : {}),
    });
  }
  return targets;
}

export async function resolveCdpWebSocketUrl(
  endpoint: string,
  options?: { readonly preferPageTarget?: boolean; readonly timeoutMs?: number },
): Promise<string> {
  const trimmed = endpoint.trim();
  if (/^wss?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const timeoutMs = options?.timeoutMs ?? 3_000;
  const base = normalizeHttpEndpoint(trimmed);

  if (options?.preferPageTarget) {
    const targets = await listCdpTargets(base, timeoutMs);
    const pageTarget = targets.find(
      (target) => target.type === "page" && Boolean(target.webSocketDebuggerUrl),
    );
    if (pageTarget?.webSocketDebuggerUrl) {
      return pageTarget.webSocketDebuggerUrl;
    }
  }

  const res = await fetch(`${base}/json/version`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Failed to query CDP version at ${base}/json/version (${res.status})`);
  }
  const data = (await res.json()) as { webSocketDebuggerUrl?: unknown };
  if (typeof data.webSocketDebuggerUrl !== "string" || !data.webSocketDebuggerUrl) {
    throw new Error(`CDP endpoint ${base}/json/version returned no webSocketDebuggerUrl`);
  }
  return data.webSocketDebuggerUrl;
}
