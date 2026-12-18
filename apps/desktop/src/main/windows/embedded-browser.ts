import { existsSync } from "node:fs";
import path from "node:path";
import type { BrowserViewportMode } from "@designpod/adapters/browser-protocol";
import {
  assertSafeBrowserHttpUrl,
  BROWSER_DESKTOP_CHROME_USER_AGENT,
  BROWSER_MOBILE_USER_AGENT,
  BROWSER_TABLET_USER_AGENT,
  BROWSER_VIEWPORT_PRESETS,
  buildExtractPageScript,
  normalizeBrowserUrl,
  normalizeBrowserViewportMode,
  sanitizeBrowserSessionId,
  stripBrowserSessionSpacePrefix,
} from "@designpod/adapters/browser-protocol";
import type {
  OdbDesktopBrowserAiActivity,
  OdbDesktopBrowserBounds,
  OdbDesktopBrowserCollectEvent,
  OdbDesktopBrowserExtractResult,
  OdbDesktopBrowserFetchedImage,
  OdbDesktopBrowserState,
} from "@designpod/contracts";
import { bestEffort } from "@designpod/logging";
import type { WebContents } from "electron";
import { app, BrowserWindow, ipcMain, WebContentsView } from "electron";
import { desktop } from "../desktop-state.js";
import { desktopLocale } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";
import type { EmbeddedBrowserBridgeHandle } from "./embedded-browser-bridge.js";
import { startEmbeddedBrowserBridge } from "./embedded-browser-bridge.js";
import type { EmbeddedGridMode } from "./embedded-browser-grid.js";
import { gridOverlayScript, normalizeGridMode } from "./embedded-browser-grid.js";
import { fetchImageViaWebContents } from "./embedded-browser-media.js";
import { showEmbeddedBrowserContextMenu } from "./embedded-browser-menu.js";

function isZhDesktop(): boolean {
  return desktopLocale().startsWith("zh");
}

function dl(en: string, zh: string): string {
  return isZhDesktop() ? zh : en;
}

type EmbeddedViewportMode = BrowserViewportMode;

function userAgentForViewportMode(mode: EmbeddedViewportMode): string {
  if (mode === "mobile") return BROWSER_MOBILE_USER_AGENT;
  if (mode === "tablet") return BROWSER_TABLET_USER_AGENT;
  return BROWSER_DESKTOP_CHROME_USER_AGENT;
}

interface EmbeddedBrowserEntry {
  readonly sessionId: string;
  readonly view: WebContentsView;
  readonly owner: BrowserWindow;
  attached: boolean;
  visible: boolean;
  lastBounds: OdbDesktopBrowserBounds | null;
  gridMode: EmbeddedGridMode;
  viewportMode: EmbeddedViewportMode;
  url: string;
  title: string;
  loading: boolean;
  loadError: string | null;
  controlMode: "idle" | "ai" | "user";
  aiActivity: OdbDesktopBrowserAiActivity | null;
  inspectorEnabled: boolean;
  cdpChain: Promise<unknown>;
}

function sanitizeSessionId(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  return sanitizeBrowserSessionId(raw, "");
}

function assertSafeHttpUrl(url: string): string {
  return assertSafeBrowserHttpUrl(url, desktopLocale());
}

function validBounds(bounds: unknown): bounds is OdbDesktopBrowserBounds {
  if (!bounds || typeof bounds !== "object") return false;
  const b = bounds as Record<string, unknown>;
  return (
    typeof b.x === "number" &&
    typeof b.y === "number" &&
    typeof b.width === "number" &&
    typeof b.height === "number" &&
    Number.isFinite(b.x) &&
    Number.isFinite(b.y) &&
    Number.isFinite(b.width) &&
    Number.isFinite(b.height) &&
    b.width >= 20 &&
    b.height >= 20
  );
}

function snapshotOf(entry: EmbeddedBrowserEntry): OdbDesktopBrowserState {
  const wc = entry.view.webContents;
  const history = wc.navigationHistory;
  const currentUrl = entry.url || wc.getURL();
  const safeUrl = currentUrl === "about:blank" ? "" : currentUrl;
  const preset = BROWSER_VIEWPORT_PRESETS[entry.viewportMode];
  const bounds = entry.view.getBounds();
  return {
    sessionId: entry.sessionId,
    url: safeUrl,
    title: entry.title || (safeUrl ? wc.getTitle() : ""),
    loading: entry.loading,
    canGoBack: Boolean(safeUrl && history?.canGoBack()),
    canGoForward: Boolean(safeUrl && history?.canGoForward()),
    viewportMode: entry.viewportMode,
    viewportWidth: bounds.width >= 20 ? bounds.width : preset.width,
    viewportHeight: bounds.height >= 20 ? bounds.height : preset.height,
    loadError: entry.loadError,
    controlMode: entry.controlMode,
    aiActivity: entry.aiActivity,
    inspectorEnabled: entry.inspectorEnabled,
  };
}

function collectorPreloadPath(): string | undefined {
  const bundled = path.join(import.meta.dirname, "browser-collector-preload.cjs");
  if (existsSync(bundled)) return bundled;
  const source = path.join(
    import.meta.dirname,
    "..",
    "..",
    "preload",
    "browser-collector-preload.cjs",
  );
  return existsSync(source) ? source : undefined;
}

async function fetchImageViaSession(
  entry: EmbeddedBrowserEntry,
  imageUrl: string,
): Promise<OdbDesktopBrowserFetchedImage> {
  return fetchImageViaWebContents(entry.view.webContents, entry.url, imageUrl, desktopLocale());
}

export function startEmbeddedBrowser(userDataDir?: string): void {
  const entries = new Map<string, EmbeddedBrowserEntry>();
  const trackedOwners = new WeakSet<BrowserWindow>();
  const preloadFile = collectorPreloadPath();
  let bridgeHandle: EmbeddedBrowserBridgeHandle | null = null;

  const pushState = (entry: EmbeddedBrowserEntry) => {
    if (entry.owner.isDestroyed() || entry.owner.webContents.isDestroyed()) return;
    entry.owner.webContents.send("desktop.browser.state", snapshotOf(entry));
  };

  const pushCollect = (entry: EmbeddedBrowserEntry, payload: OdbDesktopBrowserCollectEvent) => {
    if (entry.owner.isDestroyed() || entry.owner.webContents.isDestroyed()) return;
    entry.owner.webContents.send("desktop.browser.collect", payload);
  };

  const emitImageCollect = async (
    entry: EmbeddedBrowserEntry,
    target: "canvas" | "library",
    imageUrl: string,
    title?: string,
    pageUrl?: string,
    pageTitle?: string,
  ) => {
    let image: OdbDesktopBrowserFetchedImage | undefined;
    try {
      image = await fetchImageViaSession(entry, imageUrl);
    } catch {
      // Fallback gracefully so renderer can still surface an explicit error or fallback route
    }
    pushCollect(entry, {
      sessionId: entry.sessionId,
      kind: "image",
      target,
      pageUrl: pageUrl || entry.url,
      pageTitle: pageTitle || entry.title || entry.url,
      ...(title ? { title } : {}),
      imageUrl,
      ...(image ? { image } : {}),
    });
  };

  const syncAiCursorOverlay = (entry: EmbeddedBrowserEntry, forceHide = false) => {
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
  };

  const withAiCursorHidden = async <T>(
    entry: EmbeddedBrowserEntry,
    task: () => Promise<T>,
  ): Promise<T> => {
    const hidden =
      entry.attached && entry.controlMode === "ai" && Boolean(entry.aiActivity?.cursor);
    if (hidden) syncAiCursorOverlay(entry, true);
    try {
      return await task();
    } finally {
      if (hidden) syncAiCursorOverlay(entry);
    }
  };

  const hideEntry = (entry: EmbeddedBrowserEntry) => {
    syncAiCursorOverlay(entry, true);
    if (!entry.owner.isDestroyed() && entry.attached) {
      try {
        entry.owner.contentView.removeChildView(entry.view);
      } catch {
        // Ignore if already removed
      }
    }
    try {
      entry.view.setVisible(false);
      if (!entry.view.webContents.isDestroyed()) {
        entry.view.webContents.setAudioMuted(true);
      }
    } catch {
      // Ignore if view was already torn down
    }
    entry.attached = false;
    entry.visible = false;
    entry.lastBounds = null;
  };

  const hideEntriesForOwner = (owner: BrowserWindow) => {
    for (const candidate of entries.values()) {
      if (candidate.owner === owner && (candidate.attached || candidate.visible)) {
        hideEntry(candidate);
      }
    }
  };

  const destroyEntry = (sessionId: string) => {
    const entry = entries.get(sessionId);
    if (!entry) return;
    entries.delete(sessionId);
    hideEntry(entry);
    try {
      const wc = entry.view.webContents;
      if (!wc.isDestroyed()) {
        if (wc.debugger.isAttached()) {
          wc.debugger.detach();
        }
        wc.close({ waitForBeforeUnload: false });
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  const bindOwnerLifecycle = (owner: BrowserWindow) => {
    if (trackedOwners.has(owner)) return;
    trackedOwners.add(owner);
    owner.on("hide", () => {
      hideEntriesForOwner(owner);
    });
    owner.webContents.on("did-start-navigation", (_evt, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        hideEntriesForOwner(owner);
      }
    });
    owner.webContents.on("render-process-gone", () => {
      hideEntriesForOwner(owner);
    });
    owner.once("closed", () => {
      for (const candidate of Array.from(entries.values())) {
        if (candidate.owner === owner) {
          destroyEntry(candidate.sessionId);
        }
      }
    });
  };

  const resolveEntryForSession = (rawSessionId: string): EmbeddedBrowserEntry | undefined => {
    const clean = sanitizeSessionId(rawSessionId);
    if (!clean) return undefined;
    const direct = entries.get(clean);
    if (direct && !direct.view.webContents.isDestroyed()) return direct;
    const stripped = stripBrowserSessionSpacePrefix(clean);
    if (stripped && stripped !== clean) {
      const matched = entries.get(stripped);
      if (matched && !matched.view.webContents.isDestroyed()) return matched;
    }
    return undefined;
  };

  const getOrCreateEntryForOwner = (
    owner: BrowserWindow,
    rawSessionId: string,
  ): EmbeddedBrowserEntry | null => {
    const sessionId = sanitizeSessionId(rawSessionId);
    if (!sessionId || owner.isDestroyed()) return null;

    const existing = entries.get(sessionId);
    if (existing) {
      if (existing.owner === owner && !existing.view.webContents.isDestroyed()) {
        return existing;
      }
      destroyEntry(sessionId);
    }

    const view = new WebContentsView({
      webPreferences: {
        partition: "persist:loom-browser",
        ...(preloadFile ? { preload: preloadFile } : {}),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: true,
        webgl: true,
        plugins: false,
        backgroundThrottling: false,
      },
    });

    const initialViewportMode: EmbeddedViewportMode =
      sessionId === "collector" ? "mobile" : "desktop";
    const initialPreset = BROWSER_VIEWPORT_PRESETS[initialViewportMode];
    view.setBounds({ x: 0, y: 0, width: initialPreset.width, height: initialPreset.height });
    view.webContents.setUserAgent(userAgentForViewportMode(initialViewportMode));

    const entry: EmbeddedBrowserEntry = {
      sessionId,
      view,
      owner,
      attached: false,
      visible: false,
      lastBounds: null,
      gridMode: "off",
      viewportMode: initialViewportMode,
      url: "",
      title: "",
      loading: false,
      loadError: null,
      controlMode: "idle",
      aiActivity: null,
      inspectorEnabled: false,
      cdpChain: Promise.resolve(),
    };
    entries.set(sessionId, entry);
    bindOwnerLifecycle(owner);

    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      try {
        const safe = assertSafeHttpUrl(url);
        entry.loadError = null;
        bestEffort("embedded-browser.window-open", wc.loadURL(safe));
      } catch {
        // Block non-http popups
      }
      return { action: "deny" };
    });

    wc.on("will-navigate", (navEvent, url) => {
      if (url === "about:blank") return;
      try {
        assertSafeHttpUrl(url);
      } catch {
        navEvent.preventDefault();
      }
    });

    wc.on("did-start-loading", () => {
      if (!entry.url && wc.getURL() === "about:blank") return;
      entry.loading = true;
      pushState(entry);
    });

    wc.on("did-stop-loading", () => {
      entry.loading = false;
      const nextUrl = wc.getURL();
      if (nextUrl && nextUrl !== "about:blank") {
        entry.url = nextUrl;
      }
      if (!entry.title) {
        const pageTitle = wc.getTitle();
        if (pageTitle && pageTitle !== "about:blank") {
          entry.title = pageTitle;
        }
      }
      pushState(entry);
    });

    wc.on("did-finish-load", () => {
      if (entry.gridMode !== "off" && entry.url) {
        bestEffort(
          "embedded-browser.grid-overlay",
          wc.executeJavaScript(gridOverlayScript(entry.gridMode, isZhDesktop())),
        );
      }
      if (entry.inspectorEnabled && entry.url) {
        wc.send("__loom_browser_inspector_mode__", { enabled: true });
      }
      syncAiCursorOverlay(entry);
    });

    wc.on("did-navigate", (_evt, url) => {
      if (url === "about:blank") {
        entry.url = "";
        entry.title = "";
      } else {
        entry.url = url;
        entry.title = "";
        entry.loadError = null;
      }
      pushState(entry);
    });

    wc.on("did-navigate-in-page", (_evt, url, isMainFrame) => {
      if (!isMainFrame || url === "about:blank") return;
      entry.url = url;
      pushState(entry);
    });

    wc.on("page-title-updated", (_evt, title) => {
      if (title && title !== "about:blank") {
        entry.title = title;
        pushState(entry);
      }
    });

    wc.on("did-fail-load", (_evt, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || validatedURL === "about:blank") return;
      entry.loading = false;
      entry.loadError =
        errorDescription || dl(`Page failed to load (${errorCode})`, `页面加载失败 (${errorCode})`);
      pushState(entry);
    });

    wc.on("context-menu", (_evt, params) => {
      showEmbeddedBrowserContextMenu({
        owner: entry.owner,
        webContents: wc,
        params,
        sessionId: entry.sessionId,
        url: entry.url,
        title: entry.title,
        locale: desktopLocale(),
        onCollectImage: (target, srcUrl) => {
          void emitImageCollect(entry, target, srcUrl, entry.title);
        },
        onCollectSelection: (collectEvent) => {
          pushCollect(entry, collectEvent);
        },
      });
    });

    return entry;
  };

  const getOrCreateEntry = (
    event: { sender: WebContents },
    rawSessionId: string,
  ): EmbeddedBrowserEntry | null => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner || owner.isDestroyed()) return null;
    return getOrCreateEntryForOwner(owner, rawSessionId);
  };

  const resolveDefaultOwnerWindow = (): BrowserWindow | null => {
    if (desktop.mainWindow && !desktop.mainWindow.isDestroyed()) {
      return desktop.mainWindow;
    }
    return BrowserWindow.getAllWindows().find((win) => !win.isDestroyed()) ?? null;
  };

  const runCdpSerialized = <T>(
    entry: EmbeddedBrowserEntry,
    task: (wc: WebContents) => Promise<T>,
  ): Promise<T> => {
    const run = async (): Promise<T> => {
      const wc = entry.view.webContents;
      if (wc.isDestroyed()) {
        throw new Error("Embedded browser session is destroyed");
      }
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach("1.3");
      }
      return task(wc);
    };
    const queued = entry.cdpChain.then(run, run);
    entry.cdpChain = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  };

  app.on("before-quit", () => {
    if (bridgeHandle) {
      bestEffort("embedded-browser.bridge-stop", bridgeHandle.stop());
      bridgeHandle = null;
    }
    for (const id of Array.from(entries.keys())) {
      destroyEntry(id);
    }
  });

  handleIpc("desktop.browser.getState", (_event, rawSessionId) => {
    const existing = resolveEntryForSession(String(rawSessionId ?? ""));
    if (!existing) return null;
    return snapshotOf(existing);
  });

  handleIpc("desktop.browser.setControlMode", (_event, rawSessionId, rawMode) => {
    const existing = resolveEntryForSession(String(rawSessionId ?? ""));
    if (!existing) return null;
    const mode = rawMode === "user" ? "user" : "idle";
    existing.controlMode = mode;
    existing.aiActivity =
      mode === "user"
        ? {
            active: false,
            actionKind: "idle",
            label: dl("Controlled by you", "已由你接管操作"),
            updatedAt: Date.now(),
          }
        : null;
    syncAiCursorOverlay(existing);
    pushState(existing);
    return snapshotOf(existing);
  });

  handleIpc("desktop.browser.sync", (event, rawInput) => {
    if (!rawInput || typeof rawInput !== "object") return null;
    const input = rawInput as {
      sessionId?: string;
      visible?: boolean;
      bounds?: OdbDesktopBrowserBounds;
    };
    const sessionId = sanitizeSessionId(input.sessionId);
    if (!sessionId) return null;

    if (!input.visible) {
      const existing = entries.get(sessionId);
      if (!existing) return null;
      const wasVisible = existing.attached || existing.visible;
      hideEntry(existing);
      if (wasVisible && existing.url) {
        pushState(existing);
      }
      return snapshotOf(existing);
    }

    if (!validBounds(input.bounds)) return null;
    const entry = getOrCreateEntry(event, sessionId);
    if (!entry) return null;

    for (const other of entries.values()) {
      if (other !== entry && other.owner === entry.owner && other.attached) {
        hideEntry(other);
      }
    }

    const justAttached = !entry.attached;
    if (justAttached) {
      entry.owner.contentView.addChildView(entry.view);
      entry.attached = true;
    }
    const nextBounds: OdbDesktopBrowserBounds = {
      x: Math.round(input.bounds.x),
      y: Math.round(input.bounds.y),
      width: Math.round(input.bounds.width),
      height: Math.round(input.bounds.height),
    };
    const prev = entry.lastBounds;
    if (
      justAttached ||
      !prev ||
      prev.x !== nextBounds.x ||
      prev.y !== nextBounds.y ||
      prev.width !== nextBounds.width ||
      prev.height !== nextBounds.height
    ) {
      entry.view.setBounds(nextBounds);
      entry.lastBounds = nextBounds;
    }
    if (justAttached || !entry.visible) {
      entry.view.setVisible(true);
      if (!entry.view.webContents.isDestroyed()) {
        entry.view.webContents.setAudioMuted(false);
      }
      entry.visible = true;
    }
    syncAiCursorOverlay(entry);
    return snapshotOf(entry);
  });

  const applyViewportMode = (
    entry: EmbeddedBrowserEntry,
    nextMode: EmbeddedViewportMode,
    reloadIfLoaded: boolean,
  ) => {
    if (entry.viewportMode === nextMode) return;
    entry.viewportMode = nextMode;
    const wc = entry.view.webContents;
    if (!wc.isDestroyed()) {
      wc.setUserAgent(userAgentForViewportMode(nextMode));
      if (reloadIfLoaded && entry.url) {
        entry.loadError = null;
        wc.reload();
      }
    }
    pushState(entry);
  };

  const navigateEntry = async (
    entry: EmbeddedBrowserEntry,
    input: {
      action: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
      url?: string;
      mode?: EmbeddedViewportMode;
    },
    waitForLoad: boolean,
  ): Promise<OdbDesktopBrowserState> => {
    const wc = entry.view.webContents;

    if (input.action === "set-mode") {
      const nextMode = normalizeBrowserViewportMode(input.mode, "desktop");
      applyViewportMode(entry, nextMode, true);
      if (!entry.attached) {
        const preset = BROWSER_VIEWPORT_PRESETS[nextMode];
        entry.view.setBounds({ x: 0, y: 0, width: preset.width, height: preset.height });
      }
      return snapshotOf(entry);
    }

    if (input.mode === "mobile" || input.mode === "tablet" || input.mode === "desktop") {
      applyViewportMode(entry, input.mode, false);
      if (!entry.attached) {
        const preset = BROWSER_VIEWPORT_PRESETS[input.mode];
        entry.view.setBounds({ x: 0, y: 0, width: preset.width, height: preset.height });
      }
    }

    if (input.action === "load") {
      const normalized = normalizeBrowserUrl(input.url ?? "");
      if (!normalized) return snapshotOf(entry);
      const safeUrl = assertSafeHttpUrl(normalized);
      entry.url = safeUrl;
      entry.title = "";
      entry.loading = true;
      entry.loadError = null;
      pushState(entry);
      const loadPromise = wc.loadURL(safeUrl).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("ERR_ABORTED")) return;
        entry.loading = false;
        entry.loadError = msg;
        pushState(entry);
      });
      if (waitForLoad) {
        await Promise.race([
          loadPromise,
          new Promise<void>((resolve) => {
            setTimeout(resolve, 20_000);
          }),
        ]);
      }
      return snapshotOf(entry);
    }

    if (input.action === "back" && wc.navigationHistory.canGoBack()) {
      entry.loadError = null;
      wc.navigationHistory.goBack();
    } else if (input.action === "forward" && wc.navigationHistory.canGoForward()) {
      entry.loadError = null;
      wc.navigationHistory.goForward();
    } else if (input.action === "reload" && entry.url) {
      entry.loadError = null;
      wc.reload();
    }
    return snapshotOf(entry);
  };

  handleIpc("desktop.browser.navigate", async (event, rawInput) => {
    if (!rawInput || typeof rawInput !== "object") return null;
    const input = rawInput as {
      sessionId?: string;
      action?: "load" | "back" | "forward" | "reload" | "home" | "set-mode";
      url?: string;
      mode?: EmbeddedViewportMode;
    };
    const sessionId = sanitizeSessionId(input.sessionId);
    if (!sessionId || !input.action) return null;

    if (input.action === "home") {
      const existing = entries.get(sessionId);
      if (!existing) return null;
      hideEntry(existing);
      existing.url = "";
      existing.title = "";
      existing.loading = false;
      existing.loadError = null;
      bestEffort("embedded-browser.home-blank", existing.view.webContents.loadURL("about:blank"));
      const snap = snapshotOf(existing);
      pushState(existing);
      return snap;
    }

    const entry = getOrCreateEntry(event, sessionId);
    if (!entry) return null;
    return navigateEntry(
      entry,
      {
        action: input.action,
        ...(input.url !== undefined ? { url: input.url } : {}),
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
      },
      false,
    );
  });

  handleIpc("desktop.browser.setGrid", async (_event, rawSessionId, mode) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry || entry.view.webContents.isDestroyed()) return false;
    entry.gridMode = normalizeGridMode(mode);
    if (!entry.url) return true;
    await entry.view.webContents
      .executeJavaScript(gridOverlayScript(entry.gridMode, isZhDesktop()))
      .catch(() => {
        // Ignore transient eval errors
      });
    return true;
  });

  handleIpc("desktop.browser.setInspector", (_event, rawSessionId, rawEnabled) => {
    const entry = resolveEntryForSession(String(rawSessionId ?? ""));
    if (!entry || entry.view.webContents.isDestroyed()) return false;
    entry.inspectorEnabled = Boolean(rawEnabled);
    entry.view.webContents.send("__loom_browser_inspector_mode__", {
      enabled: entry.inspectorEnabled,
    });
    pushState(entry);
    return true;
  });

  handleIpc("desktop.browser.extract", async (_event, rawSessionId) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry?.url || entry.view.webContents.isDestroyed()) return null;
    const extracted = await entry.view.webContents.executeJavaScript(
      buildExtractPageScript(isZhDesktop()),
      true,
    );
    if (!extracted || typeof extracted !== "object") return null;
    return extracted as OdbDesktopBrowserExtractResult;
  });

  handleIpc("desktop.browser.capture", async (_event, rawSessionId, fullPage) => {
    const entry = resolveEntryForSession(String(rawSessionId ?? ""));
    if (!entry?.url || entry.view.webContents.isDestroyed()) return null;
    const wc = entry.view.webContents;
    return withAiCursorHidden(entry, async () => {
      if (fullPage || !entry.attached) {
        try {
          const res = await runCdpSerialized(entry, (targetWc) =>
            targetWc.debugger.sendCommand("Page.captureScreenshot", {
              format: "png",
              ...(fullPage ? { captureBeyondViewport: true } : {}),
            }),
          );
          const data = (res as { data?: unknown })?.data;
          if (typeof data === "string" && data.length > 0) {
            return { base64: data, title: entry.title || entry.url, url: entry.url };
          }
        } catch {
          // Fallback to standard capturePage below when attached.
        }
      }
      if (wc.isDestroyed()) return null;
      const image = await wc.capturePage();
      return {
        base64: image.toPNG().toString("base64"),
        title: entry.title || entry.url,
        url: entry.url,
      };
    });
  });

  ipcMain.on("__loom_browser_collector__", (event, rawPayload) => {
    if (event.senderFrame !== event.sender.mainFrame) return;
    const entry = Array.from(entries.values()).find(
      (item) => item.view.webContents === event.sender,
    );
    if (!entry || !rawPayload || typeof rawPayload !== "object") return;
    const msg = rawPayload as {
      kind?: string;
      target?: string;
      imageUrl?: string;
      text?: string;
      title?: string;
      pageUrl?: string;
      pageTitle?: string;
      clip?: { x?: number; y?: number; width?: number; height?: number };
    };
    const target = msg.target === "library" ? "library" : "canvas";
    if (msg.kind === "inspector-exit") {
      entry.inspectorEnabled = false;
      pushState(entry);
      return;
    }
    if (msg.kind === "image" && typeof msg.imageUrl === "string" && msg.imageUrl.trim()) {
      void emitImageCollect(
        entry,
        target,
        msg.imageUrl.trim(),
        typeof msg.title === "string" ? msg.title.slice(0, 120) : undefined,
        typeof msg.pageUrl === "string" ? msg.pageUrl : undefined,
        typeof msg.pageTitle === "string" ? msg.pageTitle : undefined,
      );
      return;
    }
    if (
      msg.kind === "section" &&
      msg.clip &&
      typeof msg.clip.width === "number" &&
      typeof msg.clip.height === "number" &&
      msg.clip.width >= 8 &&
      msg.clip.height >= 8
    ) {
      const clip = {
        x: Math.max(0, Math.round(msg.clip.x ?? 0)),
        y: Math.max(0, Math.round(msg.clip.y ?? 0)),
        width: Math.max(8, Math.min(3000, Math.round(msg.clip.width))),
        height: Math.max(8, Math.min(4096, Math.round(msg.clip.height))),
        scale: 1,
      };
      entry.inspectorEnabled = false;
      pushState(entry);
      bestEffort(
        "embedded-browser.capture-section",
        runCdpSerialized(entry, (targetWc) =>
          targetWc.debugger.sendCommand("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: true,
            clip,
          }),
        ).then((res) => {
          const data = (res as { data?: unknown })?.data;
          if (typeof data !== "string" || !data) return;
          pushCollect(entry, {
            sessionId: entry.sessionId,
            kind: "section",
            target,
            pageUrl: typeof msg.pageUrl === "string" ? msg.pageUrl : entry.url,
            pageTitle: typeof msg.pageTitle === "string" ? msg.pageTitle : entry.title || entry.url,
            ...(typeof msg.title === "string" ? { title: msg.title.slice(0, 120) } : {}),
            image: { base64: data, mime: "image/png", ext: ".png" },
          });
        }),
      );
      return;
    }
    if (msg.kind === "design-token" && typeof msg.text === "string" && msg.text.trim()) {
      entry.inspectorEnabled = false;
      pushState(entry);
      pushCollect(entry, {
        sessionId: entry.sessionId,
        kind: "design-token",
        target,
        pageUrl: typeof msg.pageUrl === "string" ? msg.pageUrl : entry.url,
        pageTitle: typeof msg.pageTitle === "string" ? msg.pageTitle : entry.title || entry.url,
        ...(typeof msg.title === "string" ? { title: msg.title.slice(0, 120) } : {}),
        text: msg.text.slice(0, 12000),
      });
      return;
    }
    if (msg.kind === "selection" && typeof msg.text === "string" && msg.text.trim()) {
      pushCollect(entry, {
        sessionId: entry.sessionId,
        kind: "selection",
        target,
        pageUrl: typeof msg.pageUrl === "string" ? msg.pageUrl : entry.url,
        pageTitle: typeof msg.pageTitle === "string" ? msg.pageTitle : entry.title || entry.url,
        ...(typeof msg.title === "string" ? { title: msg.title.slice(0, 120) } : {}),
        text: msg.text.slice(0, 12000),
      });
    }
  });

  handleIpc("desktop.browser.fetchImage", async (_event, rawSessionId, rawImageUrl) => {
    const entry = entries.get(sanitizeSessionId(rawSessionId));
    if (!entry || entry.view.webContents.isDestroyed() || typeof rawImageUrl !== "string") {
      return null;
    }
    try {
      return await fetchImageViaSession(entry, rawImageUrl);
    } catch {
      return null;
    }
  });

  handleIpc("desktop.browser.close", (_event, rawSessionId) => {
    const sessionId = sanitizeSessionId(rawSessionId);
    if (!sessionId) return false;
    destroyEntry(sessionId);
    return true;
  });

  // Expose loopback authenticated CDP bridge so local API/Worker AI tools drive the exact native view.
  bestEffort(
    "embedded-browser.bridge-start",
    startEmbeddedBrowserBridge(
      {
        listSessions: () =>
          Array.from(entries.values())
            .filter((item) => !item.view.webContents.isDestroyed())
            .map(snapshotOf),
        getState: (rawId) => {
          const entry = resolveEntryForSession(rawId);
          return entry ? snapshotOf(entry) : null;
        },
        navigate: async (input) => {
          const nativeId = stripBrowserSessionSpacePrefix(input.sessionId);
          if (input.action === "home") {
            const existing = resolveEntryForSession(input.sessionId);
            if (!existing) return null;
            hideEntry(existing);
            existing.url = "";
            existing.title = "";
            existing.loading = false;
            existing.loadError = null;
            bestEffort(
              "embedded-browser.bridge-home",
              existing.view.webContents.loadURL("about:blank"),
            );
            pushState(existing);
            return snapshotOf(existing);
          }
          let entry = resolveEntryForSession(input.sessionId);
          if (!entry) {
            const owner = resolveDefaultOwnerWindow();
            if (!owner) return null;
            entry = getOrCreateEntryForOwner(owner, nativeId) ?? undefined;
          }
          if (!entry) return null;
          return navigateEntry(
            entry,
            {
              action: input.action,
              ...(input.url !== undefined ? { url: input.url } : {}),
              ...(input.mode !== undefined ? { mode: input.mode } : {}),
            },
            true,
          );
        },
        sendCdpCommand: async (rawId, method, params) => {
          const entry = resolveEntryForSession(rawId);
          if (!entry) throw new Error(`Embedded browser session not found: ${rawId}`);
          const exec = () =>
            runCdpSerialized(entry, (wc) => wc.debugger.sendCommand(method, params ?? {}));
          const res =
            method === "Page.captureScreenshot"
              ? await withAiCursorHidden(entry, exec)
              : await exec();
          return res && typeof res === "object" ? (res as Record<string, unknown>) : {};
        },
        setAiStatus: (input) => {
          const entry = resolveEntryForSession(input.sessionId);
          if (!entry) return null;
          entry.controlMode = input.controlMode;
          entry.aiActivity = input.aiActivity;
          syncAiCursorOverlay(entry);
          pushState(entry);
          return snapshotOf(entry);
        },
        fetchImage: async (rawId, imageUrl) => {
          const entry = resolveEntryForSession(rawId);
          if (!entry) return null;
          return fetchImageViaSession(entry, imageUrl);
        },
        closeSession: (rawId) => {
          const entry = resolveEntryForSession(rawId);
          if (!entry) return false;
          destroyEntry(entry.sessionId);
          return true;
        },
      },
      { ...(userDataDir ? { userDataDir } : {}) },
    ).then((handle) => {
      bridgeHandle = handle;
    }),
  );
}
