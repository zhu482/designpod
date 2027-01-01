import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BrowserBatchStep,
  BrowserCaptureClip,
  BrowserDesignSnapshot,
  BrowserExtractedPageData,
  BrowserViewportMode,
  BrowserViewportSize,
  DesignBrowserTarget,
} from "@designpod/canvas-contracts/browser-protocol";
import {
  BROWSER_VIEWPORT_PRESETS,
  normalizeBrowserViewportMode,
  stripBrowserSessionSpacePrefix,
} from "@designpod/canvas-contracts/browser-protocol";
import type { CdpCommandTransport, CdpSendOptions } from "./cdp-client.js";
import type { CdpStepVisualEvent } from "./cdp-session-driver.js";
import { CdpSessionDriver } from "./cdp-session-driver.js";

export interface DesktopBridgeDescriptor {
  readonly port: number;
  readonly token: string;
  readonly pid: number;
  readonly updatedAt: number;
  readonly engineDataRoot?: string;
}

export interface DesktopBridgeAiActivity {
  readonly active: boolean;
  readonly actionKind: string;
  readonly label: string;
  readonly updatedAt: number;
  readonly cursor?: {
    readonly x: number;
    readonly y: number;
    readonly targetBox?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
    readonly gesture?: "move" | "click" | "type" | "scroll" | "scan";
    readonly seq: number;
  };
}

export interface DesktopBridgeSessionState {
  readonly sessionId: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly viewportMode?: BrowserViewportMode;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly loadError: string | null;
  readonly controlMode?: "idle" | "ai" | "user";
  readonly aiActivity?: DesktopBridgeAiActivity | null;
}

export interface DesktopBridgeFetchedImage {
  readonly base64: string;
  readonly mime: string;
  readonly ext: string;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as { code?: string }).code;
    return code === "EPERM";
  }
}

function readValidDescriptor(filePath: string): DesktopBridgeDescriptor | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Partial<DesktopBridgeDescriptor>;
    if (
      typeof raw.port !== "number" ||
      !Number.isInteger(raw.port) ||
      raw.port <= 0 ||
      raw.port > 65535 ||
      typeof raw.token !== "string" ||
      raw.token.length < 16 ||
      typeof raw.pid !== "number" ||
      !isProcessAlive(raw.pid)
    ) {
      return null;
    }
    return {
      port: raw.port,
      token: raw.token,
      pid: raw.pid,
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
      ...(typeof raw.engineDataRoot === "string" && raw.engineDataRoot.trim()
        ? { engineDataRoot: raw.engineDataRoot.trim() }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Discovers a running local DesignPod Desktop native browser bridge.
 * Checks the engine-local stack bridge first, then falls back to the per-user descriptor
 * outside unit-test environments so local `pnpm dev` + Electron works with zero config.
 */
export function discoverDesktopBrowserBridge(
  engineDataRoot: string,
): DesktopBridgeDescriptor | null {
  if (process.env.DP_DISABLE_DESKTOP_BRIDGE === "1") return null;

  const explicitEnv = process.env.DP_DESKTOP_BROWSER_BRIDGE_FILE?.trim();
  if (explicitEnv) {
    const found = readValidDescriptor(explicitEnv);
    if (found) return found;
  }

  const stackLocalPath = path.join(engineDataRoot, "browser-profiles", "_desktop-bridge.json");
  const stackLocal = readValidDescriptor(stackLocalPath);
  if (stackLocal) return stackLocal;

  if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") {
    return null;
  }

  const userFallbackPath = path.join(os.homedir(), ".designpod", "desktop-browser-bridge.json");
  const fallback = readValidDescriptor(userFallbackPath);
  if (!fallback) return null;
  // Never let an unrelated installed Desktop app hijack a standalone web / `pnpm dev` server's
  // browser sessions: accept the per-user fallback ONLY when this server belongs to the Desktop
  // stack (`DESIGNPOD_DESKTOP_STACK_TOKEN`) or matches the bridge's exact `engineDataRoot`.
  if (process.env.DESIGNPOD_DESKTOP_STACK_TOKEN?.trim()) {
    return fallback;
  }
  if (
    fallback.engineDataRoot &&
    path.resolve(fallback.engineDataRoot) === path.resolve(engineDataRoot)
  ) {
    return fallback;
  }
  return null;
}

export class DesktopNativeBridgeClient {
  readonly #baseUrl: string;
  readonly #token: string;

  constructor(descriptor: DesktopBridgeDescriptor) {
    this.#baseUrl = `http://127.0.0.1:${descriptor.port}`;
    this.#token = descriptor.token;
  }

  async health(timeoutMs = 2_000): Promise<{
    readonly ok: boolean;
    readonly pid: number;
    readonly sessions: readonly DesktopBridgeSessionState[];
  }> {
    return this.#request("GET", "/health", undefined, timeoutMs);
  }

  async getState(sessionId: string): Promise<DesktopBridgeSessionState | null> {
    const res = await this.#request<{ state?: DesktopBridgeSessionState | null }>(
      "POST",
      "/session/state",
      { sessionId },
      4_000,
    );
    return res.state ?? null;
  }

  async navigate(input: {
    readonly sessionId: string;
    readonly action: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
    readonly url?: string;
    readonly mode?: BrowserViewportMode;
  }): Promise<DesktopBridgeSessionState | null> {
    const res = await this.#request<{ state?: DesktopBridgeSessionState | null }>(
      "POST",
      "/session/navigate",
      input,
      25_000,
    );
    return res.state ?? null;
  }

  async sendCdp<T extends Record<string, unknown> = Record<string, unknown>>(
    sessionId: string,
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<T> {
    const res = await this.#request<{ result?: T }>(
      "POST",
      "/session/cdp",
      { sessionId, method, ...(params ? { params } : {}) },
      timeoutMs,
    );
    return (res.result ?? {}) as T;
  }

  async setAiStatus(input: {
    readonly sessionId: string;
    readonly controlMode: "idle" | "ai" | "user";
    readonly aiActivity: DesktopBridgeAiActivity | null;
  }): Promise<DesktopBridgeSessionState | null> {
    const res = await this.#request<{ state?: DesktopBridgeSessionState | null }>(
      "POST",
      "/session/ai-status",
      input,
      4_000,
    );
    return res.state ?? null;
  }

  async fetchImage(sessionId: string, imageUrl: string): Promise<DesktopBridgeFetchedImage | null> {
    const res = await this.#request<{ image?: DesktopBridgeFetchedImage | null }>(
      "POST",
      "/session/fetch-image",
      { sessionId, imageUrl },
      20_000,
    );
    return res.image ?? null;
  }

  async closeSession(sessionId: string): Promise<boolean> {
    const res = await this.#request<{ ok?: boolean }>(
      "POST",
      "/session/close",
      { sessionId },
      4_000,
    );
    return Boolean(res.ok);
  }

  async #request<T>(
    method: "GET" | "POST",
    urlPath: string,
    body: Record<string, unknown> | undefined,
    timeoutMs: number,
  ): Promise<T> {
    const res = await fetch(`${this.#baseUrl}${urlPath}`, {
      method,
      headers: {
        authorization: `Bearer ${this.#token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
    if (!res.ok || payload.ok === false) {
      throw new Error(payload.error || `Desktop browser bridge HTTP ${res.status} on ${urlPath}`);
    }
    return payload;
  }
}

class DesktopBridgeCdpTransport implements CdpCommandTransport {
  readonly #bridge: DesktopNativeBridgeClient;
  readonly #sessionId: string;

  constructor(bridge: DesktopNativeBridgeClient, sessionId: string) {
    this.#bridge = bridge;
    this.#sessionId = sessionId;
  }

  send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    options?: CdpSendOptions,
  ): Promise<T> {
    return this.#bridge.sendCdp<T>(this.#sessionId, method, params, options?.timeoutMs ?? 15_000);
  }

  close(): void {
    // Lifecycle is owned by the Electron main process.
  }
}

/**
 * Drives the user's live Electron WebContentsView through the exact same DesignBrowserTarget
 * and CdpSessionDriver kernel used for managed Chromium and User Chrome.
 */
export class ElectronNativeTarget implements DesignBrowserTarget {
  readonly kind = "electron" as const;
  readonly sessionId: string;
  readonly #bridge: DesktopNativeBridgeClient;
  readonly #driver: CdpSessionDriver;

  constructor(bridge: DesktopNativeBridgeClient, rawSessionId: string, spaceId?: string | null) {
    this.#bridge = bridge;
    this.sessionId = stripBrowserSessionSpacePrefix(rawSessionId, spaceId);
    const transport = new DesktopBridgeCdpTransport(bridge, this.sessionId);
    this.#driver = new CdpSessionDriver(transport, {
      kind: "electron",
      sessionId: this.sessionId,
      ownClient: false,
    });
  }

  getState(): Promise<DesktopBridgeSessionState | null> {
    return this.#bridge.getState(this.sessionId);
  }

  setAiStatus(
    controlMode: "idle" | "ai" | "user",
    aiActivity: DesktopBridgeAiActivity | null,
  ): Promise<DesktopBridgeSessionState | null> {
    return this.#bridge.setAiStatus({
      sessionId: this.sessionId,
      controlMode,
      aiActivity,
    });
  }

  fetchImage(imageUrl: string): Promise<DesktopBridgeFetchedImage | null> {
    return this.#bridge.fetchImage(this.sessionId, imageUrl);
  }

  async navigate(
    url: string,
    options?: { readonly timeoutMs?: number; readonly mode?: BrowserViewportMode },
  ): Promise<{ url: string; title: string }> {
    const state = await this.#bridge.navigate({
      sessionId: this.sessionId,
      action: "load",
      url,
      ...(options?.mode ? { mode: options.mode } : {}),
    });
    return {
      url: state?.url || url,
      title: state?.title || "",
    };
  }

  async home(): Promise<DesktopBridgeSessionState | null> {
    return this.#bridge.navigate({ sessionId: this.sessionId, action: "home" });
  }

  async back(): Promise<void> {
    await this.#bridge.navigate({ sessionId: this.sessionId, action: "back" });
  }

  async forward(): Promise<void> {
    await this.#bridge.navigate({ sessionId: this.sessionId, action: "forward" });
  }

  async reload(): Promise<void> {
    await this.#bridge.navigate({ sessionId: this.sessionId, action: "reload" });
  }

  async setViewport(
    mode: BrowserViewportMode,
    customSize?: BrowserViewportSize,
  ): Promise<BrowserViewportSize> {
    const normalized = normalizeBrowserViewportMode(mode);
    await this.#bridge.navigate({
      sessionId: this.sessionId,
      action: "set-mode",
      mode: normalized,
    });
    return customSize ?? BROWSER_VIEWPORT_PRESETS[normalized];
  }

  snapshot(options?: { readonly maxElements?: number }): Promise<BrowserDesignSnapshot> {
    return this.#driver.snapshot(options);
  }

  act(
    steps: readonly BrowserBatchStep[],
    options?: {
      readonly includeSnapshot?: boolean;
      readonly returnErrorReport?: boolean;
      readonly onStepVisual?: (event: CdpStepVisualEvent) => void | Promise<void>;
      readonly stepPacingMs?: number;
    },
  ): Promise<{
    readonly completed: number;
    readonly total?: number;
    readonly failedStepIndex?: number;
    readonly error?: string;
    readonly url: string;
    readonly title: string;
    readonly snapshot?: BrowserDesignSnapshot;
  }> {
    return this.#driver.act(steps, options);
  }

  capture(options?: {
    readonly fullPage?: boolean;
    readonly target?: string;
    readonly padding?: number;
    readonly clip?: BrowserCaptureClip;
    readonly format?: "png" | "jpeg" | "webp";
    readonly quality?: number;
  }): Promise<{
    readonly base64: string;
    readonly mime: string;
    readonly url: string;
    readonly title: string;
  }> {
    return this.#driver.capture(options);
  }

  extractPage(options?: { readonly isZh?: boolean }): Promise<BrowserExtractedPageData> {
    return this.#driver.extractPage(options);
  }

  async evaluateExpression<T = unknown>(expression: string): Promise<T> {
    const res = await this.#bridge.sendCdp<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(this.sessionId, "Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "Desktop native Runtime.evaluate failed",
      );
    }
    return res.result?.value as T;
  }

  async close(): Promise<void> {
    await this.#bridge.closeSession(this.sessionId);
  }
}

export function formatDesignSnapshotForLlm(snap: BrowserDesignSnapshot): {
  readonly text: string;
  readonly refs: Record<string, { name?: string; role?: string }>;
} {
  const refs: Record<string, { name?: string; role?: string }> = {};
  const lines: string[] = [
    `Page: ${snap.title || snap.url}`,
    `URL: ${snap.url}`,
    `Viewport: ${snap.viewport.width}x${snap.viewport.height} (scrollY=${snap.scrollY}/${snap.scrollHeight})`,
  ];

  if (snap.colors.length > 0 || snap.fonts.length > 0 || snap.imageCount > 0 || snap.designTokens) {
    const palette = snap.colors
      .slice(0, 6)
      .map((c) => `${c.hex}(${c.role})`)
      .join(", ");
    const fonts = snap.fonts
      .slice(0, 3)
      .map((f) => `${f.role}:${f.family} ${f.sizePx}px/${f.weight}`)
      .join(", ");
    const tokens = snap.designTokens;
    const tokenParts: string[] = [];
    if (tokens?.radii.length) tokenParts.push(`radii=[${tokens.radii.join(",")}]`);
    if (tokens?.spacings.length) tokenParts.push(`spacing=[${tokens.spacings.join(",")}]`);
    if (tokens?.gridCols) tokenParts.push(`grid=${tokens.gridCols}col`);
    if (tokens?.containerMaxWidth) tokenParts.push(`maxW=${tokens.containerMaxWidth}px`);
    if (tokens?.hasBackdropBlur) tokenParts.push("glass-blur");
    if (tokens?.hasShadows) tokenParts.push("shadows");
    lines.push(
      `Design: images=${snap.imageCount}${palette ? ` | colors=[${palette}]` : ""}${fonts ? ` | fonts=[${fonts}]` : ""}${tokenParts.length ? ` | tokens={${tokenParts.join(" ")}}` : ""}`,
    );
  }

  if (snap.sections.length > 0) {
    lines.push("Sections (pass @sN to collect screenshot for pixel-accurate crop):");
    for (const s of snap.sections.slice(0, 12)) {
      const refTag = s.ref ? `[@${s.ref}] ` : "";
      if (s.ref) {
        refs[s.ref] = { name: s.label, role: s.tag };
      }
      const dims =
        typeof s.width === "number" && typeof s.x === "number"
          ? `(${s.x},${s.y} ${s.width}x${s.height})`
          : `(y=${s.y}..${s.y + s.height})`;
      const bg = s.background ? ` bg=${s.background}` : "";
      lines.push(`  ${refTag}${s.tag} "${s.label}" ${dims}${bg}`);
    }
  }

  lines.push("Interactive elements:");
  for (const el of snap.elements) {
    refs[el.ref] = { name: el.name, role: el.role };
    const extra: string[] = [];
    if (el.value) extra.push(`value="${el.value}"`);
    else if (el.placeholder) extra.push(`placeholder="${el.placeholder}"`);
    if (el.href) extra.push(`href="${el.href}"`);
    if (el.disabled) extra.push("disabled");
    lines.push(
      `  [@${el.ref}] ${el.role}${el.name ? ` "${el.name}"` : ""}${extra.length ? ` (${extra.join(", ")})` : ""}`,
    );
  }

  return { text: lines.join("\n"), refs };
}
