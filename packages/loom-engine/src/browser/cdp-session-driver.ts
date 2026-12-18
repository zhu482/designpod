import type {
  BrowserBatchStep,
  BrowserCaptureClip,
  BrowserDesignSnapshot,
  BrowserExtractedPageData,
  BrowserViewportMode,
  BrowserViewportSize,
  DesignBrowserTarget,
  DesignBrowserTargetKind,
} from "@designpod/canvas-contracts/browser-protocol";
import {
  BROWSER_DESKTOP_CHROME_USER_AGENT,
  BROWSER_MOBILE_USER_AGENT,
  BROWSER_TABLET_USER_AGENT,
  BROWSER_VIEWPORT_PRESETS,
  buildDesignSnapshotScript,
  buildExtractPageScript,
  normalizeBrowserViewportMode,
} from "@designpod/canvas-contracts/browser-protocol";
import type { CdpCommandTransport } from "./cdp-client.js";

export interface CdpSessionDriverOptions {
  readonly kind: DesignBrowserTargetKind;
  readonly sessionId: string;
  readonly cdpSessionId?: string;
  readonly ownClient?: boolean;
}

export interface CdpStepVisualEvent {
  readonly phase: "before" | "after";
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly step: BrowserBatchStep;
  readonly x: number;
  readonly y: number;
  readonly targetBox?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly gesture: "move" | "click" | "type" | "scroll" | "scan";
}

interface ResolvedPoint {
  readonly x: number;
  readonly y: number;
  readonly box?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly found: boolean;
}

const KEY_DEFINITIONS: Record<
  string,
  { readonly code: string; readonly keyCode: number; readonly text?: string }
> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  Space: { code: "Space", keyCode: 32, text: " " },
  " ": { code: "Space", keyCode: 32, text: " " },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  PageDown: { code: "PageDown", keyCode: 34 },
  PageUp: { code: "PageUp", keyCode: 33 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
};

interface ResolvedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly found: boolean;
}

function targetToSelector(rawTarget: string): string {
  const trimmed = rawTarget.trim();
  if (/^@?e\d+$/i.test(trimmed)) {
    const ref = trimmed.startsWith("@") ? trimmed.slice(1).toLowerCase() : trimmed.toLowerCase();
    return `[data-dp-ref="${ref}"]`;
  }
  if (/^@?s\d+$/i.test(trimmed)) {
    const ref = trimmed.startsWith("@") ? trimmed.slice(1).toLowerCase() : trimmed.toLowerCase();
    return `[data-dp-section="${ref}"]`;
  }
  return trimmed;
}

function userAgentForViewportMode(mode: BrowserViewportMode): string {
  if (mode === "mobile") return BROWSER_MOBILE_USER_AGENT;
  if (mode === "tablet") return BROWSER_TABLET_USER_AGENT;
  return BROWSER_DESKTOP_CHROME_USER_AGENT;
}

/**
 * Unified, persistent CDP page driver shared across managed Chromium,
 * user Chrome sessions, and Electron WebContents CDP bridges.
 */
export class CdpSessionDriver implements DesignBrowserTarget {
  readonly kind: DesignBrowserTargetKind;
  readonly sessionId: string;
  readonly #client: CdpCommandTransport;
  readonly #cdpSessionId: string | undefined;
  readonly #ownClient: boolean;
  #domainsEnabled = false;

  constructor(client: CdpCommandTransport, options: CdpSessionDriverOptions) {
    this.#client = client;
    this.kind = options.kind;
    this.sessionId = options.sessionId;
    this.#cdpSessionId = options.cdpSessionId;
    this.#ownClient = options.ownClient ?? false;
  }

  async ensureDomains(): Promise<void> {
    if (this.#domainsEnabled) return;
    await Promise.all([this.#send("Page.enable"), this.#send("Runtime.enable")]);
    this.#domainsEnabled = true;
  }

  async navigate(
    url: string,
    options?: { readonly timeoutMs?: number },
  ): Promise<{ url: string; title: string }> {
    await this.ensureDomains();
    const timeoutMs = options?.timeoutMs ?? 20_000;
    const loadWait = this.#client.waitForEvent
      ? this.#client
          .waitForEvent("Page.loadEventFired", {
            timeoutMs,
            predicate: (_params, sid) => !this.#cdpSessionId || sid === this.#cdpSessionId,
          })
          .catch(() => undefined)
      : null;

    const navResult = await this.#send<{ errorText?: string }>("Page.navigate", { url }, timeoutMs);
    if (typeof navResult.errorText === "string" && navResult.errorText) {
      throw new Error(`Navigation failed: ${navResult.errorText}`);
    }

    if (loadWait) {
      await loadWait;
    }
    return this.#readPageIdentity();
  }

  async back(): Promise<void> {
    await this.ensureDomains();
    const history = await this.#send<{
      currentIndex?: number;
      entries?: Array<{ id?: number }>;
    }>("Page.getNavigationHistory");
    const idx = typeof history.currentIndex === "number" ? history.currentIndex : 0;
    const prev = Array.isArray(history.entries) ? history.entries[idx - 1] : undefined;
    if (prev && typeof prev.id === "number") {
      await this.#send("Page.navigateToHistoryEntry", { entryId: prev.id });
    }
  }

  async forward(): Promise<void> {
    await this.ensureDomains();
    const history = await this.#send<{
      currentIndex?: number;
      entries?: Array<{ id?: number }>;
    }>("Page.getNavigationHistory");
    const idx = typeof history.currentIndex === "number" ? history.currentIndex : 0;
    const next = Array.isArray(history.entries) ? history.entries[idx + 1] : undefined;
    if (next && typeof next.id === "number") {
      await this.#send("Page.navigateToHistoryEntry", { entryId: next.id });
    }
  }

  async reload(): Promise<void> {
    await this.ensureDomains();
    await this.#send("Page.reload");
  }

  async setViewport(
    mode: BrowserViewportMode,
    customSize?: BrowserViewportSize,
  ): Promise<BrowserViewportSize> {
    await this.ensureDomains();
    const normalized = normalizeBrowserViewportMode(mode);
    const preset = BROWSER_VIEWPORT_PRESETS[normalized];
    const width = Math.max(320, Math.min(2560, Math.round(customSize?.width ?? preset.width)));
    const height = Math.max(320, Math.min(2000, Math.round(customSize?.height ?? preset.height)));
    const mobile = normalized !== "desktop";

    await Promise.all([
      this.#send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        screenWidth: width,
        screenHeight: height,
        deviceScaleFactor: mobile ? 2 : 1,
        mobile,
      }),
      this.#send("Emulation.setUserAgentOverride", {
        userAgent: userAgentForViewportMode(normalized),
      }),
      this.#send("Emulation.setTouchEmulationEnabled", {
        enabled: mobile,
        maxTouchPoints: mobile ? 5 : 1,
      }),
    ]);

    return { width, height };
  }

  async snapshot(options?: { readonly maxElements?: number }): Promise<BrowserDesignSnapshot> {
    await this.ensureDomains();
    const raw = await this.#evaluateValue<BrowserDesignSnapshot>(
      buildDesignSnapshotScript({ maxElements: options?.maxElements }),
    );
    if (!raw || typeof raw !== "object") {
      throw new Error("Failed to evaluate browser design snapshot");
    }
    return raw;
  }

  async act(
    steps: readonly BrowserBatchStep[],
    options?: {
      readonly includeSnapshot?: boolean;
      readonly returnErrorReport?: boolean;
      readonly onStepVisual?: (event: CdpStepVisualEvent) => void | Promise<void>;
      readonly stepPacingMs?: number;
    },
  ): Promise<{
    readonly completed: number;
    readonly total: number;
    readonly failedStepIndex?: number;
    readonly error?: string;
    readonly url: string;
    readonly title: string;
    readonly snapshot?: BrowserDesignSnapshot;
  }> {
    await this.ensureDomains();
    let completed = 0;
    let failedStepIndex: number | undefined;
    let errorMessage: string | undefined;

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i]!;
      try {
        await this.#executeStep(step, {
          stepIndex: i,
          totalSteps: steps.length,
          onStepVisual: options?.onStepVisual,
          stepPacingMs: options?.stepPacingMs ?? 0,
        });
        completed += 1;
      } catch (err) {
        if (!options?.returnErrorReport) {
          throw err;
        }
        failedStepIndex = i;
        errorMessage = err instanceof Error ? err.message : String(err);
        break;
      }
    }

    const identity = await this.#readPageIdentity();
    const errorFields =
      failedStepIndex !== undefined
        ? { failedStepIndex, ...(errorMessage ? { error: errorMessage } : {}) }
        : {};
    if (options?.includeSnapshot) {
      const snap = await this.snapshot();
      return {
        completed,
        total: steps.length,
        ...errorFields,
        url: snap.url || identity.url,
        title: snap.title || identity.title,
        snapshot: snap,
      };
    }

    return {
      completed,
      total: steps.length,
      ...errorFields,
      url: identity.url,
      title: identity.title,
    };
  }

  async capture(options?: {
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
    await this.ensureDomains();
    const format = options?.format ?? "png";
    const params: Record<string, unknown> = { format };
    if (format !== "png" && typeof options?.quality === "number") {
      params.quality = Math.max(10, Math.min(100, Math.round(options.quality)));
    }

    let resolvedClip = options?.clip;
    if (!resolvedClip && options?.target?.trim()) {
      resolvedClip = await this.#resolveTargetClip(options.target, options.padding ?? 0);
    }

    if (options?.fullPage || resolvedClip) {
      params.captureBeyondViewport = true;
    }
    if (resolvedClip) {
      params.clip = {
        x: Math.max(0, resolvedClip.x),
        y: Math.max(0, resolvedClip.y),
        width: Math.max(1, resolvedClip.width),
        height: Math.max(1, resolvedClip.height),
        scale: resolvedClip.scale ?? 1,
      };
    }

    const [shot, identity] = await Promise.all([
      this.#send<{ data?: string }>("Page.captureScreenshot", params, 20_000),
      this.#readPageIdentity(),
    ]);
    if (typeof shot.data !== "string" || !shot.data) {
      throw new Error("CDP screenshot returned empty image data");
    }

    const mime = format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
    return {
      base64: shot.data,
      mime,
      url: identity.url,
      title: identity.title,
    };
  }

  async extractPage(options?: { readonly isZh?: boolean }): Promise<BrowserExtractedPageData> {
    await this.ensureDomains();
    const data = await this.#evaluateValue<BrowserExtractedPageData>(
      buildExtractPageScript(Boolean(options?.isZh)),
    );
    if (!data || typeof data !== "object") {
      throw new Error("Failed to extract page design data");
    }
    return data;
  }

  async close(): Promise<void> {
    if (this.#ownClient) {
      this.#client.close();
    }
  }

  async #pace(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  async #executeStep(
    step: BrowserBatchStep,
    visual?: {
      readonly stepIndex: number;
      readonly totalSteps: number;
      readonly onStepVisual?: (event: CdpStepVisualEvent) => void | Promise<void>;
      readonly stepPacingMs: number;
    },
  ): Promise<void> {
    const emit = async (
      phase: "before" | "after",
      x: number,
      y: number,
      gesture: CdpStepVisualEvent["gesture"],
      targetBox?: CdpStepVisualEvent["targetBox"],
    ) => {
      if (!visual?.onStepVisual) return;
      await visual.onStepVisual({
        phase,
        stepIndex: visual.stepIndex,
        totalSteps: visual.totalSteps,
        step,
        x,
        y,
        ...(targetBox ? { targetBox } : {}),
        gesture,
      });
    };

    switch (step.action) {
      case "click": {
        const pt = await this.#locateTarget(step.target);
        await emit("before", pt.x, pt.y, "click", pt.box);
        if (visual?.stepPacingMs) await this.#pace(visual.stepPacingMs);
        await this.#send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: pt.x,
          y: pt.y,
        });
        await this.#send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: pt.x,
          y: pt.y,
          button: "left",
          clickCount: 1,
        });
        await this.#send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: pt.x,
          y: pt.y,
          button: "left",
          clickCount: 1,
        });
        if (visual?.stepPacingMs) await this.#pace(Math.round(visual.stepPacingMs * 0.6));
        await emit("after", pt.x, pt.y, "click", pt.box);
        return;
      }
      case "hover": {
        const pt = await this.#locateTarget(step.target);
        await emit("before", pt.x, pt.y, "move", pt.box);
        await this.#send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: pt.x,
          y: pt.y,
        });
        if (visual?.stepPacingMs) await this.#pace(visual.stepPacingMs);
        await emit("after", pt.x, pt.y, "move", pt.box);
        return;
      }
      case "fill": {
        const selector = targetToSelector(step.target);
        const targetInfo = await this.#evaluateValue<ResolvedPoint>(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return { x: 0, y: 0, found: false };
          el.scrollIntoView({ block: "center", inline: "center" });
          el.focus();
          if (${JSON.stringify(step.clear !== false)} && "value" in el) {
            el.value = "";
            el.dispatchEvent(new Event("input", { bubbles: true }));
          }
          const rect = el.getBoundingClientRect();
          return {
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
            box: {
              x: Math.round(rect.left),
              y: Math.round(rect.top),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            found: true,
          };
        })()`);
        if (!targetInfo?.found) {
          throw new Error(`Element not found for fill: ${step.target}`);
        }
        await emit("before", targetInfo.x, targetInfo.y, "type", targetInfo.box);
        if (visual?.stepPacingMs) await this.#pace(visual.stepPacingMs);
        if (step.value) {
          await this.#send("Input.insertText", { text: step.value });
        }
        await this.#evaluateValue<boolean>(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return false;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        })()`);
        await emit("after", targetInfo.x, targetInfo.y, "type", targetInfo.box);
        return;
      }
      case "select": {
        const selector = targetToSelector(step.target);
        const targetInfo = await this.#evaluateValue<ResolvedPoint>(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el || el.tagName.toLowerCase() !== "select") return { x: 0, y: 0, found: false };
          el.scrollIntoView({ block: "center", inline: "center" });
          const rect = el.getBoundingClientRect();
          el.value = ${JSON.stringify(step.value)};
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return {
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
            box: {
              x: Math.round(rect.left),
              y: Math.round(rect.top),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            found: true,
          };
        })()`);
        if (!targetInfo?.found) {
          throw new Error(`Select element not found: ${step.target}`);
        }
        await emit("before", targetInfo.x, targetInfo.y, "click", targetInfo.box);
        if (visual?.stepPacingMs) await this.#pace(visual.stepPacingMs);
        await emit("after", targetInfo.x, targetInfo.y, "click", targetInfo.box);
        return;
      }
      case "press": {
        let pt: ResolvedPoint = { x: 640, y: 360, found: true };
        if (step.target) {
          pt = await this.#locateTarget(step.target);
          await emit("before", pt.x, pt.y, "type", pt.box);
          await this.#send("Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: pt.x,
            y: pt.y,
            button: "left",
            clickCount: 1,
          });
          await this.#send("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: pt.x,
            y: pt.y,
            button: "left",
            clickCount: 1,
          });
        } else {
          await emit("before", pt.x, pt.y, "type");
        }
        const def = KEY_DEFINITIONS[step.key];
        const keyPayload: Record<string, unknown> = {
          key: step.key,
          code: def?.code ?? step.key,
          windowsVirtualKeyCode: def?.keyCode ?? 0,
          ...(def?.text ? { text: def.text } : step.key.length === 1 ? { text: step.key } : {}),
        };
        await this.#send("Input.dispatchKeyEvent", { type: "keyDown", ...keyPayload });
        await this.#send("Input.dispatchKeyEvent", { type: "keyUp", ...keyPayload });
        if (visual?.stepPacingMs) await this.#pace(Math.round(visual.stepPacingMs * 0.5));
        await emit("after", pt.x, pt.y, "type", pt.box);
        return;
      }
      case "scroll": {
        const amount = Math.max(40, Math.min(5000, Math.round(step.amount ?? 640)));
        const dir = step.direction ?? "down";
        const dx = dir === "right" ? amount : dir === "left" ? -amount : 0;
        const dy = dir === "down" ? amount : dir === "up" ? -amount : 0;
        const selector = step.target ? targetToSelector(step.target) : "";
        const scrollX = 640;
        const scrollY = dir === "up" ? 280 : 520;
        await emit("before", scrollX, scrollY, "scroll");
        if (visual?.stepPacingMs) await this.#pace(Math.round(visual.stepPacingMs * 0.5));
        await this.#evaluateValue<boolean>(`(() => {
          const target = ${JSON.stringify(selector)}
            ? document.querySelector(${JSON.stringify(selector)})
            : null;
          if (target && typeof target.scrollBy === "function") {
            target.scrollBy({ left: ${dx}, top: ${dy}, behavior: "instant" });
            return true;
          }
          window.scrollBy({ left: ${dx}, top: ${dy}, behavior: "instant" });
          return true;
        })()`);
        if (visual?.stepPacingMs) await this.#pace(Math.round(visual.stepPacingMs * 0.6));
        await emit("after", scrollX, scrollY, "scroll");
        return;
      }
      case "wait": {
        const ms = Math.max(10, Math.min(10_000, Math.round(step.ms ?? 300)));
        await emit("before", 640, 360, "scan");
        await new Promise<void>((resolve) => {
          setTimeout(resolve, ms);
        });
        await emit("after", 640, 360, "scan");
      }
    }
  }

  async #resolveTargetClip(rawTarget: string, rawPadding: number): Promise<BrowserCaptureClip> {
    const selector = targetToSelector(rawTarget);
    const pad = Math.max(0, Math.min(80, Math.round(rawPadding || 0)));
    const box = await this.#evaluateValue<ResolvedRect>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { x: 0, y: 0, width: 0, height: 0, found: false };
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) {
        return { x: 0, y: 0, width: 0, height: 0, found: false };
      }
      const docW = Math.max(document.documentElement?.scrollWidth || 0, window.innerWidth || 0);
      const docH = Math.max(document.documentElement?.scrollHeight || 0, window.innerHeight || 0);
      const absX = Math.max(0, Math.floor(rect.left + window.scrollX - ${pad}));
      const absY = Math.max(0, Math.floor(rect.top + window.scrollY - ${pad}));
      const maxW = Math.max(1, docW - absX);
      const maxH = Math.max(1, Math.min(4096, docH - absY));
      return {
        x: absX,
        y: absY,
        width: Math.min(maxW, Math.ceil(rect.width + ${pad} * 2)),
        height: Math.min(maxH, Math.ceil(rect.height + ${pad} * 2)),
        found: true,
      };
    })()`);
    if (!box?.found) {
      throw new Error(`Capture target not found or not visible: ${rawTarget}`);
    }
    return {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      scale: 1,
    };
  }

  async #locateTarget(rawTarget: string): Promise<ResolvedPoint> {
    const selector = targetToSelector(rawTarget);
    const point = await this.#evaluateValue<ResolvedPoint>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { x: 0, y: 0, found: false };
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      return {
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
        box: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        found: rect.width > 0 && rect.height > 0,
      };
    })()`);
    if (!point?.found) {
      throw new Error(`Interactive target not found or not visible: ${rawTarget}`);
    }
    return point;
  }

  async #readPageIdentity(): Promise<{ readonly url: string; readonly title: string }> {
    const info = await this.#evaluateValue<{ url?: string; title?: string }>(
      "({ url: location.href, title: document.title || '' })",
    );
    return {
      url: typeof info?.url === "string" ? info.url : "",
      title: typeof info?.title === "string" ? info.title : "",
    };
  }

  async #evaluateValue<T>(expression: string): Promise<T> {
    const res = await this.#send<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "Runtime.evaluate exception";
      throw new Error(detail);
    }
    return res.result?.value as T;
  }

  #send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T> {
    return this.#client.send<T>(method, params, {
      ...(this.#cdpSessionId ? { sessionId: this.#cdpSessionId } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
  }
}
