import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const DIST_DIR = path.dirname(fileURLToPath(import.meta.url));
import type {
  OdbDesktopScreenshotAction,
  OdbDesktopScreenshotCaptureResult,
} from "@opendesignbot/contracts";
import {
  BrowserWindow,
  clipboard,
  desktopCapturer,
  ipcMain,
  nativeImage,
  screen,
  systemPreferences,
} from "electron";
import type { Display } from "electron";
import { desktop } from "../desktop-state.js";
import { desktopLocale } from "../i18n.js";

const execFileAsync = promisify(execFile);

export interface DetectedWindowRect {
  owner: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ScreenshotOverlaySubmitPayload {
  action: OdbDesktopScreenshotAction;
  dataUrl: string;
  width: number;
  height: number;
}

let activeOverlayWindow: BrowserWindow | null = null;
let ipcRegistered = false;
let shouldRestoreMainOnCancel = false;

const IGNORED_OWNERS = new Set([
  "Window Server",
  "Dock",
  "ControlCenter",
  "Control Center",
  "NotificationCenter",
  "Notification Center",
  "Wallpaper",
  "Cua Driver",
  "Spotlight",
  "SystemUIServer",
]);

async function detectVisibleWindowsForDisplay(
  display: Display,
  excludePid?: number,
): Promise<DetectedWindowRect[]> {
  if (process.platform !== "darwin") return [];
  const script = `
ObjC.import("CoreGraphics");
ObjC.import("Foundation");
const ref = $.CGWindowListCopyWindowInfo(
  $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
  $.kCGNullWindowID
);
const arr = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
const out = [];
for (const w of arr) {
  if (w.kCGWindowLayer !== 0) continue;
  if (typeof w.kCGWindowAlpha === "number" && w.kCGWindowAlpha <= 0.01) continue;
  const b = w.kCGWindowBounds;
  if (!b || b.Width < 60 || b.Height < 40) continue;
  out.push({
    owner: String(w.kCGWindowOwnerName || ""),
    title: String(w.kCGWindowName || ""),
    pid: Number(w.kCGWindowOwnerPID || 0),
    x: Math.round(b.X),
    y: Math.round(b.Y),
    w: Math.round(b.Width),
    h: Math.round(b.Height),
  });
}
JSON.stringify(out);
`;
  try {
    const { stdout } = await execFileAsync("osascript", ["-l", "JavaScript", "-e", script], {
      timeout: 450,
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(stdout.trim() || "[]") as Array<
      DetectedWindowRect & { pid?: number }
    >;
    const dx = display.bounds.x;
    const dy = display.bounds.y;
    const dw = display.bounds.width;
    const dh = display.bounds.height;

    const results: DetectedWindowRect[] = [];
    for (const item of parsed) {
      if (!item || IGNORED_OWNERS.has(item.owner)) continue;
      if (excludePid && item.pid === excludePid) continue;
      // Clip to active display bounds and convert to display-local coords
      const left = Math.max(dx, item.x);
      const top = Math.max(dy, item.y);
      const right = Math.min(dx + dw, item.x + item.w);
      const bottom = Math.min(dy + dh, item.y + item.h);
      const w = right - left;
      const h = bottom - top;
      if (w < 60 || h < 40) continue;
      results.push({
        owner: item.owner || (desktopLocale().startsWith("zh") ? "窗口" : "Window"),
        title: item.title || "",
        x: left - dx,
        y: top - dy,
        w,
        h,
      });
    }
    return results;
  } catch {
    return [];
  }
}

function closeActiveOverlay(restoreMain: boolean) {
  const overlay = activeOverlayWindow;
  activeOverlayWindow = null;
  if (overlay && !overlay.isDestroyed()) {
    overlay.destroy();
  }
  if (restoreMain) {
    const main = desktop.mainWindow;
    if (main && !main.isDestroyed()) {
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    }
  }
}

function ensureOverlayIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.on("screenshot-overlay.cancel", (event) => {
    if (!activeOverlayWindow || activeOverlayWindow.isDestroyed()) return;
    if (event.sender !== activeOverlayWindow.webContents) return;
    const restore = shouldRestoreMainOnCancel;
    shouldRestoreMainOnCancel = false;
    closeActiveOverlay(restore);
  });

  ipcMain.on(
    "screenshot-overlay.submit",
    (event, rawPayload: ScreenshotOverlaySubmitPayload) => {
      if (!activeOverlayWindow || activeOverlayWindow.isDestroyed()) return;
      if (event.sender !== activeOverlayWindow.webContents) return;
      shouldRestoreMainOnCancel = false;

      const action = rawPayload?.action;
      const dataUrl = typeof rawPayload?.dataUrl === "string" ? rawPayload.dataUrl : "";
      const width = Number(rawPayload?.width) || 0;
      const height = Number(rawPayload?.height) || 0;

      if (action === "copy") {
        if (dataUrl.startsWith("data:image/")) {
          try {
            const img = nativeImage.createFromDataURL(dataUrl);
            if (!img.isEmpty()) clipboard.writeImage(img);
          } catch {
            // Ignore clipboard errors.
          }
        }
        closeActiveOverlay(false);
        const main = desktop.mainWindow;
        if (main && !main.isDestroyed()) {
          main.webContents.send("desktop.screenshot.action", {
            action: "copy",
            dataUrl,
            width,
            height,
          });
        }
        return;
      }

      closeActiveOverlay(true);
      const main = desktop.mainWindow;
      if (main && !main.isDestroyed() && dataUrl.startsWith("data:image/")) {
        main.webContents.send("desktop.screenshot.action", {
          action,
          dataUrl,
          width,
          height,
        });
      }
    },
  );
}

export async function openNativeScreenshotOverlay(
  hideWindow: boolean,
): Promise<OdbDesktopScreenshotCaptureResult> {
  ensureOverlayIpc();

  if (activeOverlayWindow && !activeOverlayWindow.isDestroyed()) {
    activeOverlayWindow.focus();
    return { ok: true };
  }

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
      // Proceed to desktopCapturer.
    }
  }

  const main = desktop.mainWindow;
  const didHideMain = Boolean(hideWindow && main && !main.isDestroyed() && main.isVisible());
  if (didHideMain && main) {
    main.hide();
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor) ?? screen.getPrimaryDisplay();
    const scale = Math.min(Math.max(display.scaleFactor || 1, 1), 2);
    const targetW = Math.min(Math.round(display.size.width * scale), 3840);
    const targetH = Math.min(Math.round(display.size.height * scale), 2160);

    const [sources, windows] = await Promise.all([
      desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: targetW, height: targetH },
        fetchWindowIcons: false,
      }),
      detectVisibleWindowsForDisplay(display, didHideMain ? process.pid : undefined),
    ]);

    const matched =
      sources.find((s) => String(s.display_id) === String(display.id)) ?? sources[0];
    if (!matched || matched.thumbnail.isEmpty()) {
      if (didHideMain && main && !main.isDestroyed()) {
        main.show();
        main.focus();
      }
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

    const imgSize = matched.thumbnail.getSize();
    const dataUrl = matched.thumbnail.toDataURL();

    shouldRestoreMainOnCancel = didHideMain;

    const overlay = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      show: false,
      enableLargerThanScreen: true,
      webPreferences: {
        preload: path.join(DIST_DIR, "screenshot-preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    activeOverlayWindow = overlay;
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Ensure the overlay covers the full display including menu bar & dock on macOS.
    overlay.setBounds(display.bounds);

    overlay.on("closed", () => {
      if (activeOverlayWindow === overlay) {
        activeOverlayWindow = null;
      }
    });

    await overlay.loadFile(path.join(DIST_DIR, "screenshot.html"));
    if (overlay.isDestroyed()) return { ok: true };

    overlay.webContents.send("screenshot-overlay.init", {
      dataUrl,
      imageWidth: imgSize.width,
      imageHeight: imgSize.height,
      displayWidth: display.bounds.width,
      displayHeight: display.bounds.height,
      windows,
    });

    overlay.setBounds(display.bounds);
    overlay.show();
    overlay.focus();

    return { ok: true };
  } catch (error) {
    if (didHideMain && main && !main.isDestroyed()) {
      main.show();
      main.focus();
    }
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : desktopLocale().startsWith("zh")
            ? "截图失败，请重试。"
            : "Screenshot failed. Try again.",
    };
  }
}
