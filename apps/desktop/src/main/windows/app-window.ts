import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AppIcon,
  OdbDesktopAppBehavior,
  OdbDesktopScreenshotCaptureResult,
  OdbDesktopScreenshotConfig,
} from "@designpod/contracts";
import { DEFAULT_APP_ICON } from "@designpod/contracts";
import { requestDeadline, withAbort } from "@designpod/core";
import type { Session } from "electron";
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  globalShortcut,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  screen,
  session,
  shell,
  systemPreferences,
} from "electron";
import {
  mcpLoopbackRefusalFrom,
  mcpOAuthCallbackFrom,
  oauthCallbackFrom,
} from "../auth/oauth-callback.js";
import { appWindowTargets, desktop } from "../desktop-state.js";
import { desktopLocale, t, withDetail } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";
import { PAGE_APPS_ARGUMENT, pageAppsSupported } from "../page-apps/page-apps-support.js";
import {
  probeFailureMessage,
  safeExternalUrl,
  serverHeadersFor,
  servesBundledRenderer,
  sessionPartitionForServerUrl,
} from "../setup/setup-config.js";
import {
  appIconFile,
  createAppIconSetHandler,
  currentAppIcon,
  loadAppIcon,
} from "../system/app-icon.js";
import { reportDesktopError } from "../system/monitoring.js";
import { BACKGROUND_CHECK_INTERVAL_MS, LAUNCH_CHECK_DELAY_MS } from "../updates/auto-update.js";
import type { AppDocumentState } from "./app-document-state.js";
import { waitForMountedAppDocument } from "./app-document-state.js";
import { syncAgentDockTarget } from "./agent-dock-window.js";
import { contextMenuTemplate } from "./context-menu.js";
import { historyTarget } from "./history-navigation.js";
import { captureHtmlThumbnail } from "./html-thumbnail.js";
import { openNativeScreenshotOverlay } from "./screenshot-window.js";
import {
  bundledRendererCandidates,
  bundledRendererHeaders,
  forwardedRendererRequestInit,
  isRendererAssetMiss,
} from "./renderer-assets.js";
import { installRendererRecovery } from "./renderer-recovery.js";
import {
  mcpOAuthPartition,
  mcpOAuthPopupServerId,
  oauthPopupSessionPreferences,
  shouldOpenInAppPopup,
} from "./window-open.js";
import type { SavedBackground, SavedWindowBounds } from "./window-options.js";
import {
  appWindowBackground,
  browserWindowOptions,
  developmentIconFile,
  paintedBackground,
  parseSavedBackground,
  parseSavedWindowBounds,
  restorableWindowBounds,
  systemWindowBackground,
  warmWindowTtlMs,
} from "./window-options.js";

export const PROBE_TIMEOUT_MS = 8_000;
/** The server or the network refused the page; the setup window says so and the server logs its side. */
export class ServerUnavailable extends Error {}
const bundledRendererInstallations = new Set<string>();
const WARM_WINDOW_TTL_MS = warmWindowTtlMs(process.env.DESIGNPOD_WARM_WINDOW_TTL_MS);
/** Test hook: how long a loaded page may take to mount the app before the server is rejected. */
const appMountTimeout = Number(process.env.DESIGNPOD_APP_MOUNT_TIMEOUT_MS);
const APP_MOUNT_TIMEOUT_MS = appMountTimeout > 0 ? appMountTimeout : undefined;
export function markOnce(name: string) {
  if (performance.getEntriesByName(name).length === 0) performance.mark(name);
}
/** Dock/taskbar icon for unpackaged launches; packaged builds get theirs from electron-builder. */
function developmentIcon() {
  if (app.isPackaged) return undefined;
  const icon = path.join(app.getAppPath(), "assets", developmentIconFile(process.platform));
  return existsSync(icon) ? icon : undefined;
}
function appIconsDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app-icons")
    : path.join(app.getAppPath(), "assets", "app-icons");
}
function applyAppIcon(icon: AppIcon) {
  const file = appIconFile(appIconsDir(), icon, process.platform);
  if (process.platform === "darwin") app.dock?.setIcon(file);
  else for (const win of BrowserWindow.getAllWindows()) win.setIcon(file);
}
/** Before any window opens, so the first one already wears the saved icon. */
export async function startAppIcon(userDataDir: string) {
  await loadAppIcon(userDataDir);
  const icon = windowIcon();
  if (process.platform === "darwin" && icon) app.dock?.setIcon(icon);
  handleIpc("desktop.appIcon.get", currentAppIcon, currentAppIcon);
  handleIpc(
    "desktop.appIcon.set",
    createAppIconSetHandler(userDataDir, applyAppIcon, (error) =>
      reportDesktopError(error, "desktop.ipc"),
    ),
  );
}

const DEFAULT_APP_BEHAVIOR: OdbDesktopAppBehavior = {
  launchAtLogin: false,
  closeToTray: true,
  globalShortcut: "",
};
let currentAppBehavior: OdbDesktopAppBehavior = { ...DEFAULT_APP_BEHAVIOR };
let registeredGlobalShortcut = "";

function applyGlobalShortcut(accelerator: string) {
  if (registeredGlobalShortcut) {
    try {
      globalShortcut.unregister(registeredGlobalShortcut);
    } catch {
      // Ignore invalid/unregistered shortcuts during updates.
    }
    registeredGlobalShortcut = "";
  }
  const trimmed = accelerator.trim();
  if (!trimmed) return;
  try {
    const ok = globalShortcut.register(trimmed, () => {
      const win = desktop.mainWindow;
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    });
    if (ok) registeredGlobalShortcut = trimmed;
  } catch {
    // Unsupported or conflicting accelerator: leave unregistered without crashing.
  }
}

function applyAppBehavior(behavior: OdbDesktopAppBehavior) {
  try {
    app.setLoginItemSettings({ openAtLogin: behavior.launchAtLogin });
  } catch {
    // Non-packaged or unsupported platform: persist preference cleanly.
  }
  applyGlobalShortcut(behavior.globalShortcut);
}

export async function startAppBehavior(userDataDir: string) {
  const filePath = path.join(userDataDir, "app-behavior.json");
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<OdbDesktopAppBehavior>;
    currentAppBehavior = {
      launchAtLogin:
        typeof parsed.launchAtLogin === "boolean"
          ? parsed.launchAtLogin
          : DEFAULT_APP_BEHAVIOR.launchAtLogin,
      closeToTray:
        typeof parsed.closeToTray === "boolean"
          ? parsed.closeToTray
          : DEFAULT_APP_BEHAVIOR.closeToTray,
      globalShortcut:
        typeof parsed.globalShortcut === "string"
          ? parsed.globalShortcut.trim()
          : DEFAULT_APP_BEHAVIOR.globalShortcut,
    };
  } catch {
    currentAppBehavior = { ...DEFAULT_APP_BEHAVIOR };
  }
  applyAppBehavior(currentAppBehavior);

  handleIpc("desktop.appBehavior.get", () => currentAppBehavior);
  handleIpc("desktop.appBehavior.set", async (_event, rawPatch) => {
    const patch =
      rawPatch && typeof rawPatch === "object"
        ? (rawPatch as Partial<OdbDesktopAppBehavior>)
        : {};
    const next: OdbDesktopAppBehavior = {
      launchAtLogin:
        typeof patch.launchAtLogin === "boolean"
          ? patch.launchAtLogin
          : currentAppBehavior.launchAtLogin,
      closeToTray:
        typeof patch.closeToTray === "boolean"
          ? patch.closeToTray
          : currentAppBehavior.closeToTray,
      globalShortcut:
        typeof patch.globalShortcut === "string"
          ? patch.globalShortcut.trim()
          : currentAppBehavior.globalShortcut,
    };
    currentAppBehavior = next;
    applyAppBehavior(next);
    try {
      mkdirSync(userDataDir, { recursive: true });
      await writeFile(filePath, JSON.stringify(next, null, 2), "utf8");
    } catch (error) {
      reportDesktopError(error, "desktop.ipc");
    }
    return currentAppBehavior;
  });

  await startScreenshotSupport(userDataDir);
}

const DEFAULT_SCREENSHOT_CONFIG: OdbDesktopScreenshotConfig = {
  enabled: true,
  shortcut: "CommandOrControl+Shift+X",
  hideWindowOnCapture: false,
  autoCopy: false,
  autoAiSummary: true,
};
let currentScreenshotConfig: OdbDesktopScreenshotConfig = { ...DEFAULT_SCREENSHOT_CONFIG };
let registeredScreenshotShortcut = "";

async function captureActiveDisplay(
  hideWindow: boolean,
): Promise<OdbDesktopScreenshotCaptureResult> {
  if (process.platform === "darwin") {
    try {
      const status = systemPreferences.getMediaAccessStatus("screen");
      if (status === "denied" || status === "restricted") {
        return {
          ok: false,
          permissionDenied: true,
          error: desktopLocale().startsWith("zh")
            ? "请在「系统设置 → 隐私与安全性 → 录屏与系统录音」中开启权限后重试。"
            : "Enable Screen & System Audio Recording permission in System Settings → Privacy & Security, then try again.",
        };
      }
    } catch {
      // Proceed to desktopCapturer if status check is unavailable.
    }
  }

  const win = desktop.mainWindow;
  const shouldRestore = Boolean(hideWindow && win && !win.isDestroyed() && win.isVisible());
  if (shouldRestore && win) {
    win.hide();
    await new Promise((resolve) => setTimeout(resolve, 220));
  }

  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor) ?? screen.getPrimaryDisplay();
    const scale = Math.min(Math.max(display.scaleFactor || 1, 1), 2);
    const targetW = Math.min(Math.round(display.size.width * scale), 3840);
    const targetH = Math.min(Math.round(display.size.height * scale), 2160);

    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: targetW, height: targetH },
      fetchWindowIcons: false,
    });
    const matched =
      sources.find((s) => String(s.display_id) === String(display.id)) ?? sources[0];
    if (!matched || matched.thumbnail.isEmpty()) {
      return {
        ok: false,
        permissionDenied: process.platform === "darwin",
        error:
          process.platform === "darwin"
            ? desktopLocale().startsWith("zh")
              ? "未能获取屏幕画面，请确认已授予「录屏与系统录音」权限。"
              : "Could not capture the screen. Confirm that Screen & System Audio Recording permission is granted."
            : desktopLocale().startsWith("zh")
              ? "未能获取屏幕画面，请重试。"
              : "Could not capture the screen. Try again.",
      };
    }

    const size = matched.thumbnail.getSize();
    return {
      ok: true,
      dataUrl: matched.thumbnail.toDataURL(),
      width: size.width,
      height: size.height,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : desktopLocale().startsWith("zh")
            ? "截图失败，请重试。"
            : "Screenshot failed. Try again.",
    };
  } finally {
    if (shouldRestore && win && !win.isDestroyed()) {
      win.show();
      win.focus();
    }
  }
}

function applyScreenshotShortcut(config: OdbDesktopScreenshotConfig) {
  if (registeredScreenshotShortcut) {
    try {
      globalShortcut.unregister(registeredScreenshotShortcut);
    } catch {
      // Ignore already-unregistered shortcuts.
    }
    registeredScreenshotShortcut = "";
  }
  const accel = config.shortcut.trim();
  if (!config.enabled || !accel) return;
  try {
    const ok = globalShortcut.register(accel, () => {
      void (async () => {
        const result = await openNativeScreenshotOverlay(
          currentScreenshotConfig.hideWindowOnCapture,
        );
        if (!result.ok) {
          const win = desktop.mainWindow;
          if (win && !win.isDestroyed()) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
            win.webContents.send("desktop.screenshot.captured", result);
          }
        }
      })();
    });
    if (ok) registeredScreenshotShortcut = accel;
  } catch {
    // Unsupported or conflicting accelerator: keep app stable.
  }
}

async function startScreenshotSupport(userDataDir: string) {
  const filePath = path.join(userDataDir, "screenshot-config.json");
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<OdbDesktopScreenshotConfig>;
    currentScreenshotConfig = {
      enabled:
        typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_SCREENSHOT_CONFIG.enabled,
      shortcut:
        typeof parsed.shortcut === "string"
          ? parsed.shortcut.trim()
          : DEFAULT_SCREENSHOT_CONFIG.shortcut,
      hideWindowOnCapture:
        typeof parsed.hideWindowOnCapture === "boolean"
          ? parsed.hideWindowOnCapture
          : DEFAULT_SCREENSHOT_CONFIG.hideWindowOnCapture,
      autoCopy:
        typeof parsed.autoCopy === "boolean" ? parsed.autoCopy : DEFAULT_SCREENSHOT_CONFIG.autoCopy,
      autoAiSummary:
        typeof parsed.autoAiSummary === "boolean"
          ? parsed.autoAiSummary
          : DEFAULT_SCREENSHOT_CONFIG.autoAiSummary,
    };
  } catch {
    currentScreenshotConfig = { ...DEFAULT_SCREENSHOT_CONFIG };
  }
  applyScreenshotShortcut(currentScreenshotConfig);

  handleIpc("desktop.screenshot.get", () => currentScreenshotConfig);
  handleIpc("desktop.screenshot.set", async (_event, rawPatch) => {
    const patch =
      rawPatch && typeof rawPatch === "object"
        ? (rawPatch as Partial<OdbDesktopScreenshotConfig>)
        : {};
    const next: OdbDesktopScreenshotConfig = {
      enabled:
        typeof patch.enabled === "boolean" ? patch.enabled : currentScreenshotConfig.enabled,
      shortcut:
        typeof patch.shortcut === "string" ? patch.shortcut.trim() : currentScreenshotConfig.shortcut,
      hideWindowOnCapture:
        typeof patch.hideWindowOnCapture === "boolean"
          ? patch.hideWindowOnCapture
          : currentScreenshotConfig.hideWindowOnCapture,
      autoCopy:
        typeof patch.autoCopy === "boolean" ? patch.autoCopy : currentScreenshotConfig.autoCopy,
      autoAiSummary:
        typeof patch.autoAiSummary === "boolean"
          ? patch.autoAiSummary
          : currentScreenshotConfig.autoAiSummary,
    };
    currentScreenshotConfig = next;
    applyScreenshotShortcut(next);
    try {
      mkdirSync(userDataDir, { recursive: true });
      await writeFile(filePath, JSON.stringify(next, null, 2), "utf8");
    } catch (error) {
      reportDesktopError(error, "desktop.ipc");
    }
    return currentScreenshotConfig;
  });
  handleIpc("desktop.screenshot.capture", async (_event, rawOptions) => {
    const opts =
      rawOptions && typeof rawOptions === "object"
        ? (rawOptions as { hideWindow?: boolean })
        : undefined;
    const hideWindow =
      typeof opts?.hideWindow === "boolean"
        ? opts.hideWindow
        : currentScreenshotConfig.hideWindowOnCapture;
    return openNativeScreenshotOverlay(hideWindow);
  });
  handleIpc("desktop.thumbnail.captureHtml", async (event, rawInput) => {
    if (!rawInput || typeof rawInput !== "object") {
      return { ok: false, error: "Invalid thumbnail capture request" };
    }
    let senderOrigin: string | null = null;
    try {
      const frameUrl = event.senderFrame?.url || event.sender.getURL();
      if (frameUrl) senderOrigin = new URL(frameUrl).origin;
    } catch {
      senderOrigin = null;
    }
    return captureHtmlThumbnail(
      rawInput as Parameters<typeof captureHtmlThumbnail>[0],
      event.sender.session,
      senderOrigin,
    );
  });
  handleIpc("desktop.screenshot.copyImage", (_event, rawDataUrl) => {
    if (typeof rawDataUrl !== "string" || !rawDataUrl.startsWith("data:image/")) return false;
    try {
      const img = nativeImage.createFromDataURL(rawDataUrl);
      if (img.isEmpty()) return false;
      clipboard.writeImage(img);
      return true;
    } catch {
      return false;
    }
  });
  const loadCoreGraphicsScreenFns = async (): Promise<{
    preflight: () => boolean;
    request: () => boolean;
  } | null> => {
    if (process.platform !== "darwin") return null;
    try {
      const koffiMod = await import("koffi");
      const koffi = koffiMod.default ?? koffiMod;
      const cg = koffi.load("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
      return {
        preflight: cg.func("bool CGPreflightScreenCaptureAccess()") as () => boolean,
        request: cg.func("bool CGRequestScreenCaptureAccess()") as () => boolean,
      };
    } catch {
      return null;
    }
  };

  handleIpc("desktop.screenshot.permissionStatus", async () => {
    if (process.platform !== "darwin") return "granted";
    try {
      const cg = await loadCoreGraphicsScreenFns();
      if (cg && cg.preflight()) return "granted";
      const status = systemPreferences.getMediaAccessStatus("screen");
      if (
        status === "granted" ||
        status === "denied" ||
        status === "not-determined" ||
        status === "restricted"
      ) {
        return status;
      }
      return "unknown";
    } catch {
      return "unknown";
    }
  });
  handleIpc("desktop.screenshot.openPermissionSettings", async () => {
    if (process.platform !== "darwin") return true;
    try {
      // Trigger macOS's official native Screen Recording permission prompt & register the app in TCC.
      const cg = await loadCoreGraphicsScreenFns();
      const alreadyGranted = cg ? cg.request() : false;
      if (alreadyGranted) return true;
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
      );
      return true;
    } catch {
      return false;
    }
  });
  handleIpc("desktop.screenshot.accessibilityStatus", async () => {
    if (process.platform !== "darwin") return "granted";
    try {
      return systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "denied";
    } catch {
      return "unknown";
    }
  });
  handleIpc("desktop.screenshot.openAccessibilitySettings", async () => {
    if (process.platform !== "darwin") return true;
    try {
      const trusted = systemPreferences.isTrustedAccessibilityClient(true);
      if (trusted) return true;
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
      return true;
    } catch {
      return false;
    }
  });
}
/** The icon the person picked, else the development icon for unpackaged launches. */
export function windowIcon() {
  const icon = currentAppIcon();
  if (icon === DEFAULT_APP_ICON) return developmentIcon();
  return appIconFile(appIconsDir(), icon, process.platform);
}
function sessionPartitionKey(targetUrl: string) {
  return sessionPartitionForServerUrl(targetUrl);
}
function legacyDefaultSessionFlag(partition: string) {
  return path.join(
    app.getPath("userData"),
    `legacy-default-${partition.replace(/[^a-zA-Z0-9_-]/g, "_")}.flag`,
  );
}
/**
 * Prefer the default session when that origin already has cookies or site
 * storage there, so upgrades keep localStorage/IndexedDB. Fresh origins get
 * an isolated partition.
 */
export async function resolveSessionForTarget(targetUrl: string) {
  const partition = sessionPartitionKey(targetUrl);
  if (partition === null) {
    return { partition: null, value: session.defaultSession };
  }
  if (existsSync(legacyDefaultSessionFlag(partition))) {
    return { partition: null, value: session.defaultSession };
  }
  const origin = safeOrigin(targetUrl);
  if (origin !== null) {
    try {
      const defaultCookies = await session.defaultSession.cookies.get({ url: origin });
      if (defaultCookies.length > 0) {
        await writeFile(legacyDefaultSessionFlag(partition), new Date().toISOString(), "utf8");
        return { partition: null, value: session.defaultSession };
      }
    } catch {
      // Continue with a storage probe when the profile looks pre-partition.
    }
    if (defaultSessionProfileExists()) {
      const originData = await defaultSessionHasOriginData(origin);
      if (originData === "present") {
        try {
          await writeFile(legacyDefaultSessionFlag(partition), new Date().toISOString(), "utf8");
        } catch {
          // Flag is best-effort; still stay on the default session this launch.
        }
        return { partition: null, value: session.defaultSession };
      }
      if (originData === "unknown") {
        // The probe did not read the default profile. Keep an isolated partition
        // that already has this origin's cookies; otherwise stay on the default
        // session without recording a legacy flag.
        const isolated = session.fromPartition(partition);
        try {
          const cookies = await isolated.cookies.get({ url: origin });
          if (cookies.length > 0) return { partition, value: isolated };
        } catch {
          // The partition's cookies could not be read; its session is undetermined.
        }
        return { partition: null, value: session.defaultSession };
      }
    }
  }
  return { partition, value: session.fromPartition(partition) };
}
/** Gets the showing window's session when available, without opening a profile probe window. */
export function sessionLoading(url: string): Session {
  const showing = desktop.mainWindow;
  if (showing !== null && !showing.isDestroyed() && appWindowTargets.get(showing) === url)
    return showing.webContents.session;
  const partition = sessionPartitionForServerUrl(url);
  return partition === null ? session.defaultSession : session.fromPartition(partition);
}
function defaultSessionProfileExists() {
  const root = app.getPath("userData");
  return (
    existsSync(path.join(root, "Local Storage")) ||
    existsSync(path.join(root, "IndexedDB")) ||
    existsSync(path.join(root, "Cookies")) ||
    existsSync(path.join(root, "Network", "Cookies")) ||
    existsSync(path.join(root, "Cache Storage"))
  );
}
/**
 * Page storage in the default session means a pre-partition install for this origin.
 * "unknown" means the probe timed out or its window closed before it could read storage.
 */
async function defaultSessionHasOriginData(
  origin: string,
): Promise<"present" | "absent" | "unknown"> {
  const probe = new BrowserWindow({
    show: false,
    width: 1,
    height: 1,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  // Increment only after construction succeeds so a throw cannot leave the
  // counter stuck > 0 and permanently block quit on Windows/Linux.
  desktop.liveProbeWindows++;
  const cancel = new AbortController();
  probe.once("closed", () => cancel.abort());
  const deadline = requestDeadline(PROBE_TIMEOUT_MS, "Session probe timed out.", cancel.signal);
  try {
    await withAbort(probe.loadURL(origin), deadline.signal);
    if (probe.isDestroyed()) return "unknown";
    const hasData = await withAbort(
      probe.webContents.executeJavaScript(`(async () => {
      if (localStorage.length > 0 || sessionStorage.length > 0) return true;
      if (typeof indexedDB !== "undefined" && indexedDB.databases) {
        try {
          const databases = await indexedDB.databases();
          if (databases.length > 0) return true;
        } catch {}
      }
      if (typeof caches !== "undefined") {
        try {
          const keys = await caches.keys();
          if (keys.length > 0) return true;
        } catch {}
      }
      return false;
    })()`),
      deadline.signal,
    );
    return hasData === true ? "present" : "absent";
  } catch {
    return deadline.signal.aborted || probe.isDestroyed() ? "unknown" : "absent";
  } finally {
    deadline.dispose();
    if (!probe.isDestroyed()) {
      probe.webContents.stop();
      probe.destroy();
    }
    desktop.liveProbeWindows--;
  }
}
function windowBackgroundFile() {
  return path.join(app.getPath("userData"), "window-background");
}
function lastPaintedBackground() {
  try {
    return parseSavedBackground(readFileSync(windowBackgroundFile(), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      reportDesktopError(error, "desktop.startup");
    return null;
  }
}
/** Written at once: a few bytes, only when the page's colors change, and a quit cannot drop it. */
function saveBackground(saved: SavedBackground) {
  try {
    writeFileSync(windowBackgroundFile(), JSON.stringify(saved));
  } catch (error) {
    reportDesktopError(error, "desktop.startup");
  }
}
const SAVE_BOUNDS_DELAY_MS = 500;
function windowBoundsFile() {
  return path.join(app.getPath("userData"), "window-bounds.json");
}
function savedWindowBounds() {
  let text: string;
  try {
    text = readFileSync(windowBoundsFile(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      reportDesktopError(error, "desktop.startup");
    return null;
  }
  return restorableWindowBounds(
    parseSavedWindowBounds(text),
    screen.getAllDisplays().map((display) => display.workArea),
  );
}
export function readSavedWindowBounds(): SavedWindowBounds | null {
  if (typeof app.getPath !== "function" || typeof screen.getAllDisplays !== "function") {
    return null;
  }
  return savedWindowBounds();
}
function currentWindowBounds(win: BrowserWindow): SavedWindowBounds {
  return { ...win.getNormalBounds(), maximized: win.isMaximized(), fullScreen: win.isFullScreen() };
}
/** Synchronous, so a later save can never land before an earlier one and quitting cannot lose it. */
function saveWindowBounds(win: BrowserWindow) {
  try {
    writeFileSync(windowBoundsFile(), JSON.stringify(currentWindowBounds(win)), "utf8");
  } catch (error) {
    reportDesktopError(error, "desktop.startup");
  }
}
/** Remembers where the app window is so the next one opens there; a replaced window stops counting. */
function rememberWindowBounds(win: BrowserWindow) {
  let timer: NodeJS.Timeout | undefined;
  const current = () => desktop.mainWindow === win && !win.isDestroyed();
  const saveSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (current()) saveWindowBounds(win);
    }, SAVE_BOUNDS_DELAY_MS);
  };
  win.on("move", saveSoon);
  win.on("resize", saveSoon);
  win.on("maximize", saveSoon);
  win.on("unmaximize", saveSoon);
  win.on("enter-full-screen", saveSoon);
  win.on("leave-full-screen", saveSoon);
  win.on("close", () => {
    clearTimeout(timer);
    if (current()) saveWindowBounds(win);
  });
  win.once("closed", () => clearTimeout(timer));
}
export function createWindow(
  url: string,
  partition: string | null,
  options?: {
    deferShow?: boolean;
    fallbackBounds?: { x: number; y: number; width: number; height: number } | null;
  },
) {
  markOnce("rk:main:window-create-start");
  const icon = windowIcon();
  // A window being replaced may have moved within the save delay; record it so this one opens there.
  if (desktop.mainWindow && !desktop.mainWindow.isDestroyed()) saveWindowBounds(desktop.mainWindow);
  const saved = savedWindowBounds();
  const deferShow = options?.deferShow === true;
  const fallback = saved === null ? options?.fallbackBounds : null;
  const win = new BrowserWindow({
    ...browserWindowOptions(process.platform, screen.getPrimaryDisplay().workAreaSize),
    ...(deferShow ? { show: false } : {}),
    backgroundColor: appWindowBackground(lastPaintedBackground(), nativeTheme.shouldUseDarkColors),
    ...(saved !== null
      ? {
          x: saved.x,
          y: saved.y,
          width: saved.width,
          height: saved.height,
          ...(deferShow ? {} : { fullscreen: saved.fullScreen }),
        }
      : fallback
        ? {
            x: fallback.x,
            y: fallback.y,
            width: fallback.width,
            height: fallback.height,
          }
        : {}),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // Cache the page's compiled scripts on their first load, not only after Chromium has
      // seen them run a few times, so the launch right after an update is fast too.
      v8CacheOptions: "bypassHeatCheck",
      ...(partition === null ? {} : { partition }),
      ...(pageAppsSupported() ? { additionalArguments: [PAGE_APPS_ARGUMENT] } : {}),
    },
  });
  if (!deferShow && saved?.maximized === true && !saved.fullScreen) win.maximize();
  // The page names its background in its theme-color meta tag, including an appearance picked
  // in settings; the window keeps it for resizes and opens in it next time.
  win.webContents.on("did-change-theme-color", (_event, color) => {
    const background = paintedBackground(color);
    if (background === null) return;
    win.setBackgroundColor(background);
    saveBackground({ color: background, systemUsesDarkColors: nativeTheme.shouldUseDarkColors });
  });
  win.on("unresponsive", () =>
    reportDesktopError(new Error("Renderer unresponsive"), "desktop.unresponsive"),
  );
  const targetOrigin = safeOrigin(url);
  desktop.mainWindow = win;
  appWindowTargets.set(win, targetOrigin ?? url);
  syncAgentDockTarget(targetOrigin ?? url, partition);
  rememberWindowBounds(win);
  // Intentional OAuth flows open the provider's authorize page via a named
  // window; give those and same-origin popups a normal frame. Everything else
  // opens in the system browser so a connected server cannot navigate us away.
  // Hoisted for loopback OAuth capture so MCP/in-app localhost callbacks are skipped.
  const appOrigin = targetOrigin ?? safeOrigin(url);
  win.webContents.setWindowOpenHandler(({ url: childUrl, frameName }) => {
    if (shouldOpenInAppPopup(appOrigin, childUrl, frameName)) {
      // An MCP server signs in through a jar of its own so accounts never mix.
      const mcpServerId = mcpOAuthPopupServerId(frameName);
      const icon = windowIcon();
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          ...oauthPopupWindowOptions(
            mcpServerId === null ? partition : mcpOAuthPartition(url, mcpServerId),
          ),
          ...(icon ? { icon } : {}),
        },
      };
    }
    const external = safeExternalUrl(childUrl);
    if (external !== null) void shell.openExternal(external);
    return { action: "deny" };
  });
  // Signing in lands on a new page; pair then instead of waiting for the next launch.
  const pairAfterNavigation = () => {
    if (desktop.mainWindow === win) void desktop.userDevices?.pair();
  };
  win.webContents.on("did-navigate", pairAfterNavigation);
  win.webContents.on("did-navigate-in-page", pairAfterNavigation);
  // Server redirects skip will-navigate, so a same-origin link could otherwise land elsewhere.
  const keepOnAppOrigin = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
    if (!event.isMainFrame) return;
    if (targetOrigin !== null && safeOrigin(event.url) === targetOrigin) return;
    event.preventDefault();
    const external = safeExternalUrl(event.url);
    if (external !== null) void shell.openExternal(external);
  };
  win.webContents.on("context-menu", (_event, params) => {
    Menu.buildFromTemplate(contextMenuTemplate(params)).popup({ window: win });
  });
  // Trackpad swipes and mouse side buttons step through the app's history, as in a browser.
  // Each server has its own window, so its history starts at this server's first page.
  const stepHistory = (gesture: string) => {
    const history = win.webContents.navigationHistory;
    const index = historyTarget(
      gesture,
      {
        urls: history.getAllEntries().map((entry) => entry.url),
        activeIndex: history.getActiveIndex(),
      },
      targetOrigin,
    );
    if (index !== null) history.goToIndex(index);
  };
  win.on("swipe", (_event, direction) => stepHistory(direction));
  win.on("app-command", (_event, command) => stepHistory(command));
  win.webContents.on("will-navigate", keepOnAppOrigin);
  win.webContents.on("will-redirect", keepOnAppOrigin);
  // The popup has no address bar, so a loopback redirect would otherwise strand
  // the user on a blank window holding the authorization code in a URL they
  // cannot read. Capture it here and hand it to the app instead.
  win.webContents.on("did-create-window", (popup, { frameName }) => {
    const mcpServerId = mcpOAuthPopupServerId(frameName);
    const capture = (details: {
      preventDefault: () => void;
      url: string;
      isMainFrame?: boolean;
    }) => {
      // will-redirect can fire for iframes; only the top-level callback counts.
      if (details.isMainFrame === false) return;
      if (mcpServerId !== null && appOrigin !== null) {
        // The app's own callback, or a refusal on a loopback redirect that is not the app's.
        const mcpCallback =
          mcpOAuthCallbackFrom(details.url, appOrigin) ??
          (safeOrigin(details.url) === appOrigin ? undefined : mcpLoopbackRefusalFrom(details.url));
        if (mcpCallback) {
          details.preventDefault();
          if (!win.isDestroyed())
            win.webContents.send("desktop.mcpBrowser.callback", {
              serverId: mcpServerId,
              ...mcpCallback,
            });
          if (!popup.isDestroyed()) popup.close();
          return;
        }
      }
      const callback = oauthCallbackFrom(details.url, {
        frameName,
        excludeOrigins: appOrigin !== null ? [appOrigin] : [],
      });
      if (!callback) return;
      details.preventDefault();
      if (!win.isDestroyed()) win.webContents.send("desktop.oauth.callback", callback);
      if (!popup.isDestroyed()) popup.close();
    };
    popup.webContents.on("will-redirect", (details) => capture(details));
    popup.webContents.on("will-navigate", (details) => capture(details));
  });
  win.on("close", (event) => {
    if (
      currentAppBehavior.closeToTray &&
      !desktop.quitting &&
      process.env.DESIGNPOD_DISABLE_WARM_WINDOW !== "1"
    ) {
      event.preventDefault();
      win.hide();
      if (process.platform === "darwin") {
        clearTimeout(desktop.warmWindowTimer);
        desktop.warmWindowTimer = setTimeout(() => {
          if (desktop.mainWindow === win && !win.isDestroyed() && !win.isVisible()) win.destroy();
        }, WARM_WINDOW_TTL_MS);
      }
    }
  });
  win.once("closed", () => {
    clearTimeout(desktop.warmWindowTimer);
    if (desktop.mainWindow === win) desktop.mainWindow = null;
  });
  markOnce("rk:main:window-created");
  if (win.isVisible()) markOnce("rk:main:window-shown");
  win.once("show", () => markOnce("rk:main:window-shown"));
  let markReadyToShow: (() => void) | undefined;
  const readyToShow = win.isVisible()
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        markReadyToShow = resolve;
      });
  win.once("ready-to-show", () => {
    markOnce("rk:main:ready-to-show");
    markReadyToShow?.();
  });
  win.once("closed", () => markReadyToShow?.());
  win.webContents.once("dom-ready", () => markOnce("rk:main:dom-ready"));
  win.webContents.once("did-finish-load", () => markOnce("rk:main:did-finish-load"));
  win.webContents.once("did-stop-loading", () => markOnce("rk:main:did-stop-loading"));
  markOnce("rk:main:load-url-start");
  const loaded = loadAppUrl(win, url).then(
    (state) => {
      installRendererRecovery(win, () => desktop.quitting);
      markOnce("rk:main:load-url-resolved");
      return state;
    },
    (error: unknown) => {
      markOnce("rk:main:load-url-rejected");
      throw error;
    },
  );
  if (!desktop.launchUpdateCheckScheduled) {
    desktop.launchUpdateCheckScheduled = true;
    setTimeout(() => void desktop.desktopUpdater.check(false), LAUNCH_CHECK_DELAY_MS).unref();
    setInterval(
      () => void desktop.desktopUpdater.check(false),
      BACKGROUND_CHECK_INTERVAL_MS,
    ).unref();
  }
  const reveal = async () => {
    if (win.isDestroyed()) return;
    if (!win.isVisible()) {
      await Promise.race([readyToShow, new Promise<void>((resolve) => setTimeout(resolve, 150))]);
      if (win.isDestroyed()) return;
      if (saved?.fullScreen === true) win.setFullScreen(true);
      else if (saved?.maximized === true) win.maximize();
      win.show();
    }
    win.focus();
  };
  return { loaded, win, reveal };
}
export async function probeDocument(url: string): Promise<ServerUnavailable | null> {
  // Test/dev harnesses may load data: or file: documents; only probe real servers.
  if (!url.startsWith("http://") && !url.startsWith("https://")) return null;
  try {
    const response = await net.fetch(url, {
      method: "GET",
      ...(desktop.currentSetup?.headers
        ? { headers: serverHeadersFor(url, desktop.currentSetup) }
        : {}),
      redirect: "manual",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    // Allow 3xx (e.g. / → /login); reject hard HTTP errors before opening a window.
    if (response.status >= 400) {
      return withDetail(
        new ServerUnavailable(`The server answered with HTTP ${response.status}.`),
        t("The server answered with HTTP {status}.", { status: response.status }),
      );
    }
    return null;
  } catch (error) {
    const detail = probeFailureMessage(error);
    return withDetail(new ServerUnavailable(detail), detail);
  }
}
/**
 * loadURL alone treats many HTTP error documents as success. Reject main-frame
 * failures, renderer crashes during load, HTTP 4xx/5xx main-frame responses, and
 * shells that never mount application content.
 */
function loadAppUrl(win: BrowserWindow, url: string): Promise<AppDocumentState> {
  const contents = win.webContents;
  const targetSession = contents.session;
  let mainStatus: number | undefined;

  targetSession.webRequest.onCompleted({ urls: ["*://*/*"] }, (details) => {
    if (details.webContentsId === contents.id && details.resourceType === "mainFrame") {
      mainStatus = details.statusCode;
    }
  });

  return new Promise<AppDocumentState>((resolve, reject) => {
    let settled = false;
    const settle = (error?: Error) => {
      if (settled) return;
      settled = true;
      contents.removeListener("did-fail-load", onFail);
      // Keep render-process-gone until document readiness finishes so a crash
      // during mount still fails the switch.
      targetSession.webRequest.onCompleted(null);
      if (error) {
        contents.removeListener("render-process-gone", onGone);
        reject(error);
        return;
      }
      if (mainStatus !== undefined && mainStatus >= 400) {
        contents.removeListener("render-process-gone", onGone);
        reject(
          withDetail(
            new ServerUnavailable(`The server answered with HTTP ${mainStatus}.`),
            t("The server answered with HTTP {status}.", { status: mainStatus }),
          ),
        );
        return;
      }
      void waitForMountedAppDocument(contents, APP_MOUNT_TIMEOUT_MS)
        .then((state) => {
          contents.removeListener("render-process-gone", onGone);
          if (contents.isCrashed()) {
            reject(
              withDetail(
                new Error("Renderer stopped after load."),
                t("Renderer stopped after load."),
              ),
            );
            return;
          }
          resolve(state);
        })
        .catch((inspectError: unknown) => {
          contents.removeListener("render-process-gone", onGone);
          reject(inspectError instanceof Error ? inspectError : new Error(String(inspectError)));
        });
    };

    const onFail = (
      _event: Electron.Event,
      _errorCode: number,
      errorDescription: string,
      _validatedURL: string,
      isMainFrame: boolean,
    ) => {
      if (!isMainFrame) return;
      settle(
        errorDescription
          ? new ServerUnavailable(errorDescription)
          : withDetail(new ServerUnavailable("Page failed to load."), t("Page failed to load.")),
      );
    };
    const onGone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
      settle(
        withDetail(
          new Error(`Renderer stopped (${details.reason}).`),
          t("Renderer stopped ({reason}).", { reason: details.reason }),
        ),
      );
    };

    contents.on("did-fail-load", onFail);
    contents.on("render-process-gone", onGone);
    void contents.loadURL(url).then(
      async () => {
        // onCompleted can lag loadURL; wait briefly for the main-frame status.
        const deadline = Date.now() + 500;
        while (mainStatus === undefined && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 10));
        }
        settle();
      },
      (error: unknown) => {
        settle(new ServerUnavailable(error instanceof Error ? error.message : String(error)));
      },
    );
  });
}
export async function installBundledRenderer(
  targetUrl: string,
  targetSession: Session,
  partition: string | null,
  managedLocalStack: boolean,
  getWebRoot: () => string = () => path.join(process.resourcesPath, "web"),
) {
  if (!app.isPackaged || process.env.DESIGNPOD_DISABLE_BUNDLED_RENDERER === "1") return;
  if (!servesBundledRenderer(targetUrl, managedLocalStack)) return;
  const webUrl = new URL(targetUrl);
  const installationKey = `${partition ?? "default"}:${webUrl.protocol}`;
  if (bundledRendererInstallations.has(installationKey)) return;

  await targetSession.protocol.handle(webUrl.protocol.slice(0, -1), async (request) => {
    const forward = () => {
      return targetSession.fetch(request, forwardedRendererRequestInit(request, webUrl.origin));
    };
    // Mode can change on the same origin/session; only managed "new" keeps the overlay.
    if (desktop.currentSetup?.mode !== "new") {
      return forward();
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return forward();
    }
    const acceptsHtml = request.headers.get("accept")?.includes("text/html") ?? false;
    const candidates = bundledRendererCandidates(getWebRoot(), request.url, webUrl.origin, acceptsHtml);
    if (!candidates) return forward();
    for (const file of candidates) {
      let body: Buffer | null = null;
      try {
        if (request.method === "HEAD") {
          if (!(await stat(file)).isFile()) continue;
        } else {
          body = await readFile(file);
        }
      } catch (error) {
        if (isRendererAssetMiss(error)) continue;
        throw error;
      }
      return new Response(body, { headers: bundledRendererHeaders(file, request.url) });
    }
    return forward();
  });
  bundledRendererInstallations.add(installationKey);
  markOnce("rk:main:bundled-renderer-ready");
}
function oauthPopupWindowOptions(partition: string | null) {
  return {
    width: 560,
    height: 720,
    frame: true,
    titleBarStyle: "default" as const,
    autoHideMenuBar: true,
    backgroundColor: systemWindowBackground(nativeTheme.shouldUseDarkColors),
    webPreferences: oauthPopupSessionPreferences(partition),
  };
}
/** The server the app window shows, unless it is the app-managed local stack. */
export function remoteServerOrigin() {
  if (
    desktop.currentSetup?.mode === "new" ||
    desktop.mainWindow === null ||
    desktop.mainWindow.isDestroyed()
  )
    return null;
  const target = appWindowTargets.get(desktop.mainWindow);
  return target === undefined ? null : safeOrigin(target);
}
function safeOrigin(targetUrl: string) {
  try {
    return new URL(targetUrl).origin;
  } catch {
    return null;
  }
}
