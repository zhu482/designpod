import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { pollUntil } from "@opendesignbot/core/retry";
import type { HostScreen, HostScreenAction, HostScreenObservation } from "./host-screen.js";
import {
  actThenObserve,
  boundedHostScreenTree,
  HOST_SCREEN_MAX_ELEMENTS,
  HOST_SCREEN_MAX_IMAGE_DIMENSION,
  HostScreenError,
} from "./host-screen.js";

/** What the driver returns for one tool call: MCP content blocks and structured output. */
export interface CuaToolResult {
  isError?: boolean;
  content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  structuredContent?: Record<string, unknown>;
}

export interface CuaToolClient {
  call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<CuaToolResult>;
  close(): Promise<void>;
}

export interface CuaOcrHit {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly h?: number;
  readonly confidence?: number;
}

export interface CuaHostScreenOptions {
  /** Starts a driver process. Called again after the previous one exits or idles out. */
  connect: () => Promise<CuaToolClient>;
  /** Resolves once the OS lets this app read and drive other apps; throws a HostScreenError otherwise. */
  permissions: () => Promise<void>;
  /** This app's own process. Driving it could answer its own approval cards. */
  selfPid: number;
  idleMs?: number;
  /** Reopens a hidden or minimized app onto the active screen (macOS Dock-click equivalent). */
  reopenApp?: (app: { name: string; bundleId?: string }, signal: AbortSignal) => Promise<void>;
  /**
   * Optional fast local OCR fallback (e.g. macOS Apple Vision `odb-ocr`) invoked ONLY when a
   * window's accessibility tree is sparse (e.g. WeChat, Qt, Canvas apps).
   */
  ocr?: (
    image: { data: string; mimeType: string; width: number; height: number },
    signal: AbortSignal,
  ) => Promise<readonly CuaOcrHit[]>;
}

interface CuaApp {
  name: string;
  bundle_id?: string;
  pid: number;
  running: boolean;
  active?: boolean;
}

interface CuaWindow {
  window_id: number;
  pid: number;
  title?: string;
  layer?: number;
  is_on_screen?: boolean;
  on_current_space?: boolean;
  z_index?: number | null;
  bounds?: { width?: number; height?: number };
}

interface Target {
  name: string;
  bundleId?: string;
  pid: number;
  windowId: number;
  title?: string;
  isOnScreen?: boolean;
}

const LAUNCH_WAIT_MS = 4_000;
const REOPEN_WAIT_MS = 1_500;
const execFileAsync = promisify(execFile);

const SPARSE_AX_TREE_ELEMENT_THRESHOLD = 12;
const MAX_OCR_TARGETS = 80;
const OCR_TIMEOUT_MS = 6_000;

/** Counts numbered actionable elements in cua-driver's tree markdown (`[1]` or `[element_index 1]`). */
export function countActionableTreeElements(tree: string): number {
  const matches = tree.match(/\[(?:element_index\s+)?\d+\]/g);
  return matches ? matches.length : 0;
}

/** Formats local OCR hits as compact, click-ready pixel targets appended to sparse AX trees. */
export function formatOcrFallbackSection(hits: readonly CuaOcrHit[], query?: string): string {
  const cleaned = hits
    .map((hit) => ({
      text: hit.text.replace(/\s+/g, " ").trim(),
      x: Math.round(hit.x),
      y: Math.round(hit.y),
    }))
    .filter((hit) => hit.text.length > 0 && Number.isFinite(hit.x) && Number.isFinite(hit.y));
  if (!cleaned.length) return "";
  const needle = query?.trim().toLowerCase();
  const ordered = needle
    ? [
        ...cleaned.filter((h) => h.text.toLowerCase().includes(needle)),
        ...cleaned.filter((h) => !h.text.toLowerCase().includes(needle)),
      ]
    : cleaned;
  const shown = ordered.slice(0, MAX_OCR_TARGETS);
  const lines = shown.map((h) => `- ${JSON.stringify(h.text)} @(${h.x}, ${h.y})`);
  return [
    "",
    "## OCR Text Targets (sparse accessibility tree fallback — click via x,y in screenshot pixels)",
    ...lines,
  ].join("\n");
}

/** Runs the bundled macOS Apple Vision OCR helper (`odb-ocr`) on a base64 screenshot. */
export function createMacVisionOcr(helperPath: string): NonNullable<CuaHostScreenOptions["ocr"]> {
  return async (image, signal) => {
    if (process.platform !== "darwin" || !helperPath || !existsSync(helperPath)) return [];
    if (signal.aborted) return [];
    const bytes = Buffer.from(image.data, "base64");
    if (!bytes.length) return [];
    return await new Promise<readonly CuaOcrHit[]>((resolve) => {
      const child = spawn(helperPath, ["-"], { stdio: ["pipe", "pipe", "ignore"] });
      const chunks: Buffer[] = [];
      let settled = false;
      const done = (result: readonly CuaOcrHit[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const onAbort = () => {
        child.kill("SIGKILL");
        done([]);
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        done([]);
      }, OCR_TIMEOUT_MS);
      timer.unref?.();
      signal.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.on("error", () => done([]));
      child.on("close", (code) => {
        if (code !== 0) {
          done([]);
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
          if (!Array.isArray(parsed)) {
            done([]);
            return;
          }
          const valid: CuaOcrHit[] = [];
          for (const item of parsed) {
            if (
              item &&
              typeof item === "object" &&
              typeof (item as { text?: unknown }).text === "string" &&
              typeof (item as { x?: unknown }).x === "number" &&
              typeof (item as { y?: unknown }).y === "number"
            ) {
              const rec = item as CuaOcrHit;
              valid.push({
                text: rec.text,
                x: rec.x,
                y: rec.y,
                ...(typeof rec.w === "number" ? { w: rec.w } : {}),
                ...(typeof rec.h === "number" ? { h: rec.h } : {}),
                ...(typeof rec.confidence === "number" ? { confidence: rec.confidence } : {}),
              });
            }
          }
          done(valid);
        } catch {
          done([]);
        }
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(bytes);
    });
  };
}

async function defaultReopenApp(app: { name: string; bundleId?: string }, signal: AbortSignal) {
  if (process.platform !== "darwin") return;
  const args = app.bundleId ? ["-b", app.bundleId] : ["-a", app.name];
  await execFileAsync("/usr/bin/open", args, { signal }).catch(() => undefined);
}

/** Starts the driver as this app's child, so the OS credits its permissions to this app. */
export function cuaDriverConnector(options: {
  command: string;
  /** The driver's own state and config, kept apart from any standalone install. */
  home: string;
}): () => Promise<CuaToolClient> {
  return async () => {
    const transport = new StdioClientTransport({
      command: options.command,
      args: ["mcp", "--direct"],
      env: {
        ...getDefaultEnvironment(),
        CUA_DRIVER_RS_HOME: options.home,
        CUA_DRIVER_RS_TELEMETRY_ENABLED: "0",
        CUA_TELEMETRY_ENABLED: "0",
        CUA_DRIVER_RS_UPDATE_CHECK: "0",
        CUA_DRIVER_DISABLE_RUN_SCRIPT: "1",
        CUA_DRIVER_DISABLE_UNRESTRICTED: "1",
      },
      stderr: "ignore",
    });
    const client = new Client({ name: "odb", version: "1" });
    await client.connect(transport);
    return {
      async call(name, args, signal) {
        return (await client.callTool({ name, arguments: args }, undefined, {
          signal,
          timeout: 60_000,
        })) as CuaToolResult;
      },
      close: () => client.close(),
    };
  };
}

export function createCuaHostScreen(options: CuaHostScreenOptions): HostScreen {
  let client: Promise<CuaToolClient> | undefined;
  let idle: NodeJS.Timeout | undefined;
  let active = 0;
  // The latest snapshot per window: element numbers in actions refer to it.
  const snapshots = new Map<number, string>();

  function release() {
    const current = client;
    client = undefined;
    snapshots.clear();
    void current?.then((c) => c.close()).catch(() => undefined);
  }

  async function call(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    clearTimeout(idle);
    active += 1;
    try {
      if (!client) {
        // Stored before the first await, so a call that arrives meanwhile shares this start.
        const starting: Promise<CuaToolClient> = (async () => {
          await options.permissions();
          return options.connect();
        })();
        client = starting;
        starting.catch(() => {
          if (client === starting) client = undefined;
        });
      }
      let result: CuaToolResult;
      try {
        result = await (await client).call(name, args, signal);
      } catch (error) {
        if (signal.aborted || error instanceof HostScreenError) throw error;
        // A driver that crashed or hung starts fresh on the next call.
        release();
        throw new HostScreenError("Screen control stopped responding. Try again.");
      }
      if (result.isError) throw new HostScreenError(text(result) || `${name} failed`);
      return result;
    } finally {
      active -= 1;
      if (active === 0) {
        idle = setTimeout(release, options.idleMs ?? 5 * 60_000);
        idle.unref();
      }
    }
  }

  async function listApps(signal: AbortSignal): Promise<CuaApp[]> {
    const result = await call("list_apps", {}, signal);
    const apps = result.structuredContent?.apps;
    return Array.isArray(apps) ? (apps as CuaApp[]).filter((app) => app?.name) : [];
  }

  /** Only the exact name or bundle id the user approved; a near name could be another app. */
  function matchApp(apps: CuaApp[], query: string): CuaApp {
    const wanted = query.trim().toLowerCase();
    const ranked = [...apps].sort((a, b) => Number(b.running) - Number(a.running));
    const app =
      ranked.find((app) => app.name.toLowerCase() === wanted) ??
      ranked.find((app) => app.bundle_id?.toLowerCase() === wanted);
    if (app) return app;
    const near = [
      ...new Set(
        ranked.filter((app) => app.name.toLowerCase().includes(wanted)).map((app) => app.name),
      ),
    ].slice(0, 3);
    throw new HostScreenError(
      near.length
        ? `No app is named exactly "${query}". Installed apps with similar names: ${near.join(", ")}.`
        : `No app named "${query}" is installed. Ask the user for the app's exact name.`,
    );
  }

  async function frontWindow(pid: number, signal: AbortSignal): Promise<CuaWindow | undefined> {
    const result = await call("list_windows", { pid }, signal);
    const windows = (
      Array.isArray(result.structuredContent?.windows) ? result.structuredContent.windows : []
    ) as CuaWindow[];
    const area = (w: CuaWindow) => (w.bounds?.width ?? 0) * (w.bounds?.height ?? 0);
    return windows
      .filter((window) => window.pid === pid && (window.layer ?? 0) === 0)
      .sort(
        (a, b) =>
          Number(Boolean(b.is_on_screen)) - Number(Boolean(a.is_on_screen)) ||
          Number(Boolean(b.on_current_space)) - Number(Boolean(a.on_current_space)) ||
          // macOS CGWindowList orders front-to-back, so a smaller z_index is closer to the front.
          (a.z_index ?? Number.MAX_SAFE_INTEGER) - (b.z_index ?? Number.MAX_SAFE_INTEGER) ||
          area(b) - area(a),
      )[0];
  }

  async function launch(app: CuaApp, signal: AbortSignal) {
    const launched = await call(
      "launch_app",
      app.bundle_id ? { bundle_id: app.bundle_id } : { name: app.name },
      signal,
    );
    return Number(launched.structuredContent?.pid) || 0;
  }

  function windowWithin(pid: number, ms: number, signal: AbortSignal) {
    return pollUntil(() => frontWindow(pid, signal), {
      intervalMs: 400,
      timeoutMs: ms,
      signal,
      onTimeout: () => undefined,
    });
  }

  async function resolveWindow(
    app: CuaApp,
    pid: number,
    wasRunning: boolean,
    signal: AbortSignal,
  ): Promise<Target> {
    // An app started in the background may open no window; launching it again asks it to
    // reopen one, as clicking its Dock icon does, still without bringing it to the front.
    const window =
      (await windowWithin(pid, wasRunning ? 0 : LAUNCH_WAIT_MS, signal)) ??
      ((await launch(app, signal)) && (await windowWithin(pid, LAUNCH_WAIT_MS, signal)));
    if (!window)
      throw new HostScreenError(
        `${app.name} is open but shows no window. Ask the user to open one, then try again.`,
      );
    return {
      name: app.name,
      bundleId: app.bundle_id,
      pid,
      windowId: window.window_id,
      title: window.title,
      isOnScreen: window.is_on_screen,
    };
  }

  async function resolveApp(
    query: string,
    signal: AbortSignal,
  ): Promise<{ app: CuaApp; pid: number }> {
    const app = matchApp(await listApps(signal), query);
    if (app.running && app.pid === options.selfPid)
      throw new HostScreenError("Open DesignBot can't use its own window.");
    const pid = app.running ? app.pid : await launch(app, signal);
    if (!pid) throw new HostScreenError(`${app.name} did not open.`);
    return { app, pid };
  }

  async function target(query: string, signal: AbortSignal): Promise<Target> {
    const { app, pid } = await resolveApp(query, signal);
    return resolveWindow(app, pid, app.running, signal);
  }

  async function observeTarget(
    found: Target,
    signal: AbortSignal,
    query?: string,
  ): Promise<HostScreenObservation> {
    const result = await call(
      "get_window_state",
      {
        pid: found.pid,
        window_id: found.windowId,
        max_elements: HOST_SCREEN_MAX_ELEMENTS,
        max_image_dimension: HOST_SCREEN_MAX_IMAGE_DIMENSION,
        ...(query ? { query } : {}),
      },
      signal,
    );
    const structured = result.structuredContent ?? {};
    const snapshot = typeof structured.snapshot_id === "string" ? structured.snapshot_id : "";
    if (snapshot) snapshots.set(found.windowId, snapshot);
    else snapshots.delete(found.windowId);
    let tree = boundedHostScreenTree(
      typeof structured.tree_markdown === "string" ? structured.tree_markdown : text(result),
      structured.truncated === true,
    );
    const title =
      typeof structured.window_title === "string" && structured.window_title
        ? structured.window_title
        : found.title;
    const image = result.content?.find((block) => block.type === "image" && block.data);
    const size = imageSize(structured);
    if (
      options.ocr &&
      image?.data &&
      size &&
      countActionableTreeElements(tree) < SPARSE_AX_TREE_ELEMENT_THRESHOLD
    ) {
      const ocrHits = await options
        .ocr(
          {
            data: image.data,
            mimeType: image.mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
            width: size.width,
            height: size.height,
          },
          signal,
        )
        .catch(() => [] as readonly CuaOcrHit[]);
      const ocrSection = formatOcrFallbackSection(ocrHits, query);
      if (ocrSection) {
        tree = `${tree}${ocrSection}`;
      }
    }
    return {
      app: found.name,
      ...(title ? { title } : {}),
      tree,
      ...(image?.data && size
        ? {
            image: {
              mimeType: image.mimeType === "image/jpeg" ? "image/jpeg" : "image/png",
              data: image.data,
              ...size,
            },
          }
        : {}),
    };
  }

  function token(found: Target, element: number | undefined) {
    if (element === undefined) return undefined;
    const snapshot = snapshots.get(found.windowId);
    if (!snapshot) throw new HostScreenError(`Observe ${found.name} before using element numbers.`);
    return `${snapshot}:${element}`;
  }

  const reopenApp = options.reopenApp ?? defaultReopenApp;

  async function ensureWindowVisible(found: Target, signal: AbortSignal): Promise<Target> {
    let activeTarget = found;
    if (activeTarget.isOnScreen === false) {
      await reopenApp({ name: activeTarget.name, bundleId: activeTarget.bundleId }, signal);
      const visible = await pollUntil(
        async () => {
          const win = await frontWindow(activeTarget.pid, signal);
          return win?.is_on_screen ? win : undefined;
        },
        { intervalMs: 150, timeoutMs: REOPEN_WAIT_MS, signal, onTimeout: () => undefined },
      );
      if (visible) {
        activeTarget = {
          ...activeTarget,
          windowId: visible.window_id,
          title: visible.title ?? activeTarget.title,
          isOnScreen: true,
        };
      }
    }
    try {
      await call(
        "bring_to_front",
        { pid: activeTarget.pid, window_id: activeTarget.windowId },
        signal,
      );
    } catch {
      await call("bring_to_front", { pid: activeTarget.pid }, signal).catch(() => undefined);
    }
    return activeTarget;
  }

  /**
   * Runs a background-capable driver action and escalates once to `delivery_mode: "foreground"`
   * (bringing hidden/minimized windows on-screen first if needed) when the target window
   * is off-screen or the app (e.g. Qt/Electron/Catalyst) refuses background delivery.
   */
  async function callInputAction(
    found: Target,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    preferForeground: boolean,
  ) {
    const foregroundArgs = (targetWindow: Target) => ({
      ...args,
      pid: targetWindow.pid,
      window_id: targetWindow.windowId,
      delivery_mode: "foreground",
    });
    const runForeground = async () => {
      let current = found;
      if (current.isOnScreen === false) current = await ensureWindowVisible(current, signal);
      try {
        return await call(name, foregroundArgs(current), signal);
      } catch (error) {
        if (
          current.isOnScreen !== false &&
          error instanceof HostScreenError &&
          /not a visible window|cannot take keyboard focus/i.test(error.message)
        ) {
          current = await ensureWindowVisible({ ...current, isOnScreen: false }, signal);
          return call(name, foregroundArgs(current), signal);
        }
        throw error;
      }
    };
    if (preferForeground) return runForeground();
    try {
      const result = await call(name, args, signal);
      if (result.structuredContent?.effect === "refused") {
        return await runForeground();
      }
      return result;
    } catch (error) {
      if (
        error instanceof HostScreenError &&
        /background|foreground|off[_ -]?screen|focus|not visible|not a visible window|unfocused/i.test(
          error.message,
        )
      ) {
        return runForeground();
      }
      throw error;
    }
  }

  async function perform(
    found: Target,
    action: HostScreenAction,
    signal: AbortSignal,
    lastPixelClick?: { x: number; y: number },
  ) {
    const window = { pid: found.pid, window_id: found.windowId };
    const offScreen = found.isOnScreen === false;
    switch (action.kind) {
      case "click": {
        const element_token = token(found, action.element);
        if (!element_token && (action.x === undefined || action.y === undefined))
          throw new HostScreenError("click needs an element or both x and y.");
        if (action.double) {
          await callInputAction(
            found,
            "double_click",
            element_token ? { element_token } : { ...window, x: action.x, y: action.y },
            signal,
            offScreen && !element_token,
          );
          return;
        }
        await callInputAction(
          found,
          "click",
          {
            ...(element_token ? { element_token } : { ...window, x: action.x, y: action.y }),
            ...(action.button === "right" ? { button: "right" } : {}),
          },
          signal,
          offScreen && !element_token,
        );
        return;
      }
      case "type": {
        const element_token = token(found, action.element);
        const pixelTarget =
          !element_token && lastPixelClick
            ? { window_id: found.windowId, x: lastPixelClick.x, y: lastPixelClick.y }
            : {};
        await callInputAction(
          found,
          "type_text",
          {
            pid: found.pid,
            text: action.text,
            ...(element_token ? { element_token } : pixelTarget),
          },
          signal,
          (offScreen || Boolean(lastPixelClick)) && !element_token,
        );
        return;
      }
      case "set":
        await call(
          "set_value",
          { element_token: token(found, action.element), value: action.value },
          signal,
        );
        return;
      case "key": {
        const element_token = token(found, action.element);
        const target = { pid: found.pid, ...(element_token ? { element_token } : {}) };
        if (action.modifiers?.length)
          await callInputAction(
            found,
            "hotkey",
            { ...target, keys: [...action.modifiers, action.key] },
            signal,
            offScreen && !element_token,
          );
        else
          await callInputAction(
            found,
            "press_key",
            { ...target, key: action.key },
            signal,
            offScreen && !element_token,
          );
        return;
      }
      case "scroll": {
        const element_token = token(found, action.element);
        const at =
          element_token !== undefined
            ? { element_token }
            : action.x !== undefined && action.y !== undefined
              ? { window_id: found.windowId, x: action.x, y: action.y }
              : {};
        await call(
          "scroll",
          { pid: found.pid, direction: action.direction, amount: action.amount ?? 3, ...at },
          signal,
        );
        return;
      }
      case "menu":
        await call("invoke_menu", { ...window, path: action.path }, signal);
        return;
      case "wait":
        await sleep(action.ms, undefined, { signal });
        return;
    }
  }

  return {
    async observe(scope, app, observeOptions) {
      return observeTarget(await target(app, scope.signal), scope.signal, observeOptions?.query);
    },
    async act(scope, app, actions) {
      // Resolve the app once for this batch, and only re-check the front window per non-wait
      // action (an action can close a window or open another, like File > New).
      let resolved: { app: CuaApp; pid: number } | undefined;
      let lastPixelClick: { x: number; y: number } | undefined;
      const currentTarget = async () => {
        if (!resolved) {
          resolved = await resolveApp(app, scope.signal);
          return resolveWindow(resolved.app, resolved.pid, resolved.app.running, scope.signal);
        }
        return resolveWindow(resolved.app, resolved.pid, true, scope.signal);
      };
      return actThenObserve(
        scope.signal,
        actions,
        async (action) => {
          if (action.kind === "wait") {
            await sleep(action.ms, undefined, { signal: scope.signal });
            return;
          }
          await perform(await currentTarget(), action, scope.signal, lastPixelClick);
          if (
            action.kind === "click" &&
            action.element === undefined &&
            action.x !== undefined &&
            action.y !== undefined &&
            !action.double &&
            action.button !== "right"
          ) {
            lastPixelClick = { x: action.x, y: action.y };
          } else {
            lastPixelClick = undefined;
          }
        },
        async () => observeTarget(await currentTarget(), scope.signal),
      );
    },
    async close() {
      clearTimeout(idle);
      release();
    },
  };
}

function text(result: CuaToolResult) {
  return (result.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function imageSize(structured: Record<string, unknown>) {
  const width = Number(structured.screenshot_width);
  const height = Number(structured.screenshot_height);
  return width > 0 && height > 0 ? { width, height } : undefined;
}
