import type { BrowserViewportMode } from "@designpod/adapters/browser-protocol";
import {
  BROWSER_DESKTOP_CHROME_USER_AGENT,
  BROWSER_MOBILE_USER_AGENT,
  BROWSER_TABLET_USER_AGENT,
  sanitizeBrowserSessionId,
} from "@designpod/adapters/browser-protocol";
import type {
  OdbDesktopBrowserAiActivity,
  OdbDesktopBrowserBounds,
  OdbDesktopBrowserFrameEvent,
  OdbDesktopBrowserInputEvent,
} from "@designpod/contracts";
import type { WebContents, WebContentsView } from "electron";
import { BrowserWindow } from "electron";

const DEFAULT_CDP_TASK_TIMEOUT_MS = 12_000;

export interface AiCursorEntry {
  readonly view: WebContentsView;
  readonly attached: boolean;
  readonly visible: boolean;
  readonly controlMode: "idle" | "ai" | "user";
  readonly aiActivity: OdbDesktopBrowserAiActivity | null;
}

export function syncAiCursorOverlay(entry: AiCursorEntry, forceHide = false): void {
  const wc = entry.view.webContents;
  if (wc.isDestroyed()) return;
  const active =
    !forceHide &&
    entry.attached &&
    entry.visible &&
    entry.controlMode === "ai" &&
    Boolean(entry.aiActivity?.active && entry.aiActivity.cursor);
  wc.send(
    "__loom_browser_ai_cursor__",
    active && entry.aiActivity?.cursor
      ? { active: true, cursor: entry.aiActivity.cursor, label: entry.aiActivity.label }
      : { active: false },
  );
}

export async function withAiCursorHidden<T>(
  entry: AiCursorEntry,
  task: () => Promise<T>,
): Promise<T> {
  const hidden = entry.attached && entry.controlMode === "ai" && Boolean(entry.aiActivity?.cursor);
  if (hidden) syncAiCursorOverlay(entry, true);
  try {
    return await task();
  } finally {
    if (hidden) syncAiCursorOverlay(entry);
  }
}

export function userAgentForViewportMode(mode: BrowserViewportMode): string {
  if (mode === "mobile") return BROWSER_MOBILE_USER_AGENT;
  if (mode === "tablet") return BROWSER_TABLET_USER_AGENT;
  return BROWSER_DESKTOP_CHROME_USER_AGENT;
}

export function sanitizeEmbeddedSessionId(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  return sanitizeBrowserSessionId(raw, "");
}

export function validEmbeddedBounds(bounds: unknown): bounds is OdbDesktopBrowserBounds {
  if (!bounds || typeof bounds !== "object") return false;
  const { x, y, width, height } = bounds as Record<string, unknown>;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    typeof width === "number" &&
    typeof height === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width >= 20 &&
    height >= 20
  );
}

/**
 * Keeps detached embedded browser `WebContentsView` instances attached to a
 * single hidden offscreen `BrowserWindow` with `paintWhenInitiallyHidden: true`.
 *
 * In Electron 45 on macOS, calling `Page.captureScreenshot` repeatedly on an
 * unparented `WebContentsView` stalls Chromium's compositor frame sink and
 * hangs the CDP call indefinitely. Parking detached views in a hidden host
 * window keeps a live compositor active (~50ms captures) without showing any
 * window or stealing focus.
 */
export class EmbeddedBrowserOffscreenHost {
  #host: BrowserWindow | null = null;
  readonly #parked = new WeakSet<WebContentsView>();

  #ensureHost(): BrowserWindow | null {
    if (this.#host && !this.#host.isDestroyed()) {
      return this.#host;
    }
    try {
      const win = new BrowserWindow({
        show: false,
        width: 1440,
        height: 900,
        paintWhenInitiallyHidden: true,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        acceptFirstMouse: false,
      });
      win.setIgnoreMouseEvents(true);
      this.#host = win;
      return win;
    } catch {
      return null;
    }
  }

  isHostWindow(win: BrowserWindow): boolean {
    return this.#host !== null && win === this.#host;
  }

  park(view: WebContentsView): void {
    if (view.webContents.isDestroyed()) return;
    const host = this.#ensureHost();
    if (!host || host.isDestroyed()) return;
    if (!this.#parked.has(view)) {
      try {
        host.contentView.addChildView(view);
        this.#parked.add(view);
      } catch {
        // Ignore if view was already attached or torn down
      }
    }
    try {
      view.setVisible(true);
    } catch {
      // Ignore if torn down
    }
  }

  unpark(view: WebContentsView): void {
    if (!this.#parked.has(view)) return;
    this.#parked.delete(view);
    if (this.#host && !this.#host.isDestroyed()) {
      try {
        this.#host.contentView.removeChildView(view);
      } catch {
        // Ignore if already removed
      }
    }
  }

  destroy(): void {
    if (this.#host && !this.#host.isDestroyed()) {
      try {
        this.#host.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
    this.#host = null;
  }
}

export function runCdpSerializedWithTimeout<T>(
  entry: { readonly view: WebContentsView; cdpChain: Promise<unknown> },
  task: (wc: WebContents) => Promise<T>,
  timeoutMs = DEFAULT_CDP_TASK_TIMEOUT_MS,
): Promise<T> {
  const run = async (): Promise<T> => {
    const wc = entry.view.webContents;
    if (wc.isDestroyed()) {
      throw new Error("Embedded browser session is destroyed");
    }
    if (!wc.debugger.isAttached()) {
      wc.debugger.attach("1.3");
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        task(wc),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            // Detach debugger on timeout so any wedged Chromium CDP command is aborted
            // and subsequent calls on this session can re-attach cleanly.
            try {
              if (!wc.isDestroyed() && wc.debugger.isAttached()) {
                wc.debugger.detach();
              }
            } catch {
              // Ignore detach errors
            }
            reject(new Error(`Embedded browser CDP command timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };
  const queued = entry.cdpChain.then(run, run);
  entry.cdpChain = queued.then(
    () => undefined,
    () => undefined,
  );
  return queued;
}

/**
 * Guards Electron sessions against orphaned `controlMode: "ai"` state if a
 * backend tool call throws or restarts without sending an idle reset.
 */
export class AiControlWatchdog {
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();

  arm(sessionId: string, onExpire: () => void, timeoutMs = 25_000): void {
    this.clear(sessionId);
    const timer = setTimeout(() => {
      this.#timers.delete(sessionId);
      onExpire();
    }, timeoutMs);
    this.#timers.set(sessionId, timer);
  }

  clear(sessionId: string): void {
    const existing = this.#timers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
      this.#timers.delete(sessionId);
    }
  }

  clearAll(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
  }
}

export interface FramePumpEntry {
  readonly sessionId: string;
  readonly view: WebContentsView;
  readonly owner: BrowserWindow;
  readonly attached: boolean;
  readonly url: string;
  readonly controlMode: "idle" | "ai" | "user";
  cdpChain: Promise<unknown>;
}

const LIVE_FRAME_INTERVAL_MS = 55;

interface FramePumpSlot {
  inFlight: boolean;
  pendingForce: boolean;
  seq: number;
  lastRawB64: string;
  lastFrame: OdbDesktopBrowserFrameEvent | null;
  burstUntil: number;
  liveTimer: ReturnType<typeof setInterval> | null;
  settleTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Main-process push-based live JPEG frame stream for detached canvas browser
 * cards. Eliminates renderer-side pull-capture ping-pong and delivers ~5-6fps
 * live video while AI operates a page, plus instant frames on load/navigation
 * and Detail-Tab exit.
 */
export class EmbeddedBrowserFramePump {
  readonly #slots = new Map<string, FramePumpSlot>();
  readonly #onEmit: (entry: FramePumpEntry, frame: OdbDesktopBrowserFrameEvent) => void;

  constructor(onEmit: (entry: FramePumpEntry, frame: OdbDesktopBrowserFrameEvent) => void) {
    this.#onEmit = onEmit;
  }

  #slotFor(sessionId: string): FramePumpSlot {
    let slot = this.#slots.get(sessionId);
    if (!slot) {
      slot = {
        inFlight: false,
        pendingForce: false,
        seq: 0,
        lastRawB64: "",
        lastFrame: null,
        burstUntil: 0,
        liveTimer: null,
        settleTimer: null,
      };
      this.#slots.set(sessionId, slot);
    }
    return slot;
  }

  getLastFrame(sessionId: string): OdbDesktopBrowserFrameEvent | null {
    return this.#slots.get(sessionId)?.lastFrame ?? null;
  }

  /**
   * Re-emits the cached frame immediately (zero CDP cost) when a card remounts,
   * and triggers a fresh offscreen capture right behind it.
   */
  replayAndRefresh(entry: FramePumpEntry): void {
    const cached = this.#slots.get(entry.sessionId)?.lastFrame;
    if (cached && entry.url) {
      this.#onEmit(entry, cached);
    }
    void this.captureNow(entry, { forceEmit: true });
  }

  /**
   * Starts or extends a ~15-18fps live capture burst while the user is actively
   * interacting with a canvas browser card, then drops back to 0fps once idle.
   */
  pulseLiveBurst(entry: FramePumpEntry, durationMs = 1_400): void {
    if (entry.attached || !entry.url || entry.view.webContents.isDestroyed()) return;
    const slot = this.#slotFor(entry.sessionId);
    slot.burstUntil = Math.max(slot.burstUntil, Date.now() + durationMs);
    this.syncLiveStream(entry);
  }

  syncLiveStream(entry: FramePumpEntry): void {
    const slot = this.#slotFor(entry.sessionId);
    const hasActiveBurst = slot.burstUntil > Date.now();
    const shouldStream =
      (entry.controlMode === "ai" || hasActiveBurst) &&
      !entry.attached &&
      Boolean(entry.url) &&
      !entry.view.webContents.isDestroyed();
    if (shouldStream && !slot.liveTimer) {
      void this.captureNow(entry);
      slot.liveTimer = setInterval(() => {
        const stillStreaming =
          (entry.controlMode === "ai" || slot.burstUntil > Date.now()) &&
          !entry.attached &&
          Boolean(entry.url) &&
          !entry.view.webContents.isDestroyed();
        if (!stillStreaming) {
          this.stopLiveStream(entry.sessionId);
          return;
        }
        void this.captureNow(entry);
      }, LIVE_FRAME_INTERVAL_MS);
    } else if (!shouldStream && slot.liveTimer) {
      this.stopLiveStream(entry.sessionId);
    }
  }

  stopLiveStream(sessionId: string): void {
    const slot = this.#slots.get(sessionId);
    if (!slot?.liveTimer) return;
    clearInterval(slot.liveTimer);
    slot.liveTimer = null;
  }

  scheduleSettleCapture(entry: FramePumpEntry, delayMs = 350): void {
    const slot = this.#slotFor(entry.sessionId);
    if (slot.settleTimer) clearTimeout(slot.settleTimer);
    slot.settleTimer = setTimeout(() => {
      slot.settleTimer = null;
      void this.captureNow(entry);
    }, delayMs);
  }

  async captureNow(
    entry: FramePumpEntry,
    options?: { readonly forceEmit?: boolean },
  ): Promise<void> {
    if (entry.attached || !entry.url || entry.view.webContents.isDestroyed()) return;
    const slot = this.#slotFor(entry.sessionId);
    if (slot.inFlight) {
      if (options?.forceEmit) slot.pendingForce = true;
      return;
    }
    slot.inFlight = true;
    try {
      const res = await runCdpSerializedWithTimeout(
        entry,
        (wc) =>
          wc.debugger.sendCommand("Page.captureScreenshot", {
            format: "jpeg",
            quality: 75,
          }),
        3_500,
      );
      const data = (res as { data?: unknown })?.data;
      if (typeof data !== "string" || data.length === 0) return;
      if (!options?.forceEmit && data === slot.lastRawB64) return;
      slot.lastRawB64 = data;
      slot.seq += 1;
      const bounds = entry.view.getBounds();
      const frame: OdbDesktopBrowserFrameEvent = {
        sessionId: entry.sessionId,
        dataUrl: `data:image/jpeg;base64,${data}`,
        width: bounds.width >= 20 ? bounds.width : 1440,
        height: bounds.height >= 20 ? bounds.height : 900,
        seq: slot.seq,
      };
      slot.lastFrame = frame;
      this.#onEmit(entry, frame);
    } catch {
      // Transient load/navigation capture error; next tick or settle capture recovers cleanly.
    } finally {
      slot.inFlight = false;
      if (slot.pendingForce) {
        slot.pendingForce = false;
        void this.captureNow(entry, { forceEmit: true });
      }
    }
  }

  clear(sessionId: string): void {
    const slot = this.#slots.get(sessionId);
    if (!slot) return;
    if (slot.liveTimer) clearInterval(slot.liveTimer);
    if (slot.settleTimer) clearTimeout(slot.settleTimer);
    this.#slots.delete(sessionId);
  }

  clearAll(): void {
    for (const id of Array.from(this.#slots.keys())) {
      this.clear(id);
    }
  }
}

function normalizeElectronButton(
  button?: "left" | "right" | "middle" | "none",
): "left" | "middle" | "right" {
  if (button === "right") return "right";
  if (button === "middle") return "middle";
  return "left";
}

function normalizeElectronKeyCode(key?: string, code?: string): string {
  const raw = (key || code || "").trim();
  if (!raw) return "";
  if (raw === "ArrowUp") return "Up";
  if (raw === "ArrowDown") return "Down";
  if (raw === "ArrowLeft") return "Left";
  if (raw === "ArrowRight") return "Right";
  if (raw === " ") return "Space";
  return raw;
}

/**
 * Forwards canvas-card pointer, wheel, and keyboard input directly into the
 * backing Electron `WebContents` via native `sendInputEvent` (zero CDP queue
 * contention) and pulses the high-FPS live burst stream so updates feel live.
 */
export function dispatchEmbeddedBrowserInput(
  entry: FramePumpEntry,
  rawEvent: unknown,
  framePump: EmbeddedBrowserFramePump,
): boolean {
  if (!rawEvent || typeof rawEvent !== "object") return false;
  if (entry.controlMode === "ai" || !entry.url) return false;
  const wc = entry.view.webContents;
  if (wc.isDestroyed()) return false;

  const ev = rawEvent as Partial<OdbDesktopBrowserInputEvent>;
  if (ev.type === "input_mouse") {
    const x = Math.max(0, Math.round(typeof ev.x === "number" ? ev.x : 0));
    const y = Math.max(0, Math.round(typeof ev.y === "number" ? ev.y : 0));
    if (ev.eventType === "mouseMoved") {
      wc.sendInputEvent({ type: "mouseMove", x, y });
      framePump.pulseLiveBurst(entry, 350);
      return true;
    }
    if (ev.eventType === "mousePressed") {
      wc.focus();
      wc.sendInputEvent({
        type: "mouseDown",
        x,
        y,
        button: normalizeElectronButton(ev.button),
        clickCount: Math.max(1, Math.round(ev.clickCount ?? 1)),
      });
      framePump.pulseLiveBurst(entry, 1_400);
      return true;
    }
    if (ev.eventType === "mouseReleased") {
      wc.sendInputEvent({
        type: "mouseUp",
        x,
        y,
        button: normalizeElectronButton(ev.button),
        clickCount: Math.max(1, Math.round(ev.clickCount ?? 1)),
      });
      framePump.pulseLiveBurst(entry, 1_400);
      return true;
    }
    if (ev.eventType === "mouseWheel") {
      const dx = Math.max(
        -2400,
        Math.min(2400, Math.round(typeof ev.deltaX === "number" ? ev.deltaX : 0)),
      );
      const dy = Math.max(
        -2400,
        Math.min(2400, Math.round(typeof ev.deltaY === "number" ? ev.deltaY : 0)),
      );
      if (dx !== 0 || dy !== 0) {
        // Scroll the nearest scrollable ancestor under (x, y), falling back to window.
        // Executes in ~1-3ms on hidden offscreen hosts where synthetic wheel gestures stall.
        const scrollScript = `(() => {
          let el = document.elementFromPoint(${x}, ${y});
          while (el && el !== document.body && el !== document.documentElement) {
            const st = getComputedStyle(el);
            const canY = ${dy} !== 0 && (st.overflowY === "auto" || st.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1;
            const canX = ${dx} !== 0 && (st.overflowX === "auto" || st.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1;
            if (canY || canX) {
              const beforeY = el.scrollTop, beforeX = el.scrollLeft;
              el.scrollBy(${dx}, ${dy});
              if (el.scrollTop !== beforeY || el.scrollLeft !== beforeX) return true;
            }
            el = el.parentElement;
          }
          window.scrollBy(${dx}, ${dy});
          return true;
        })()`;
        void wc.executeJavaScript(scrollScript, true).catch(() => undefined);
      }
      framePump.pulseLiveBurst(entry, 1_200);
      return true;
    }
    return false;
  }

  if (ev.type === "input_keyboard") {
    if (ev.eventType === "char") {
      const charText = typeof ev.text === "string" && ev.text.length > 0 ? ev.text : ev.key || "";
      if (!charText) return false;
      wc.sendInputEvent({ type: "char", keyCode: charText });
      framePump.pulseLiveBurst(entry, 1_200);
      return true;
    }
    const keyCode = normalizeElectronKeyCode(ev.key, ev.code);
    if (!keyCode) return false;
    if (ev.eventType === "keyDown" || ev.eventType === "rawKeyDown") {
      wc.sendInputEvent({ type: "keyDown", keyCode });
      framePump.pulseLiveBurst(entry, 1_200);
      return true;
    }
    if (ev.eventType === "keyUp") {
      wc.sendInputEvent({ type: "keyUp", keyCode });
      return true;
    }
  }
  return false;
}
