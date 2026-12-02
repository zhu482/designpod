import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RakazoDesktopAgentDockConfig } from "@rakazo/contracts";
import { BrowserWindow, globalShortcut, screen } from "electron";
import { appWindowTargets, desktop } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import { reportDesktopError } from "../system/monitoring.js";

const DEFAULT_DOCK_CONFIG: RakazoDesktopAgentDockConfig = {
  enabled: false,
  side: "right",
  trigger: "click",
  autoHideOnBlur: true,
  shortcut: "Alt+D",
  offsetYPercent: 50,
};

const COLLAPSED_WIDTH = 76;
const COLLAPSED_HEIGHT = 480;
const EXPANDED_WIDTH = 480;

function clampOffsetYPercent(raw: unknown, fallback = 50): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.min(86, Math.max(14, Math.round(raw)));
}

let config: RakazoDesktopAgentDockConfig = { ...DEFAULT_DOCK_CONFIG };
let expanded = false;
let targetBaseUrl: string | null = null;
let targetPartition: string | null = null;
let registeredShortcut = "";

function preloadPath(): string {
  const bundled = path.join(import.meta.dirname, "preload.cjs");
  if (existsSync(bundled)) return bundled;
  return path.join(import.meta.dirname, "..", "..", "preload", "preload.cjs");
}

function dockBounds(isExpanded: boolean) {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const ratio = Math.min(1, Math.max(0, ((config.offsetYPercent ?? 50) - 14) / 72));
  if (!isExpanded) {
    return {
      width: COLLAPSED_WIDTH,
      height: COLLAPSED_HEIGHT,
      x: config.side === "left" ? area.x : area.x + area.width - COLLAPSED_WIDTH,
      y: Math.round(area.y + (area.height - COLLAPSED_HEIGHT) * ratio),
    };
  }
  const height = Math.min(760, Math.max(500, Math.round(area.height * 0.78)));
  return {
    width: EXPANDED_WIDTH,
    height,
    x: config.side === "left" ? area.x + 10 : area.x + area.width - EXPANDED_WIDTH - 10,
    y: Math.round(area.y + (area.height - height) * ratio),
  };
}

function setDockExpanded(nextExpanded: boolean): boolean {
  expanded = nextExpanded;
  const win = desktop.dockWindow;
  if (!win || win.isDestroyed()) return false;
  win.setBounds(dockBounds(nextExpanded), true);
  if (nextExpanded) {
    win.show();
    win.focus();
  }
  return true;
}

function applyDockShortcut() {
  if (registeredShortcut) {
    try {
      globalShortcut.unregister(registeredShortcut);
    } catch {
      // Ignore cleanup failures during updates.
    }
    registeredShortcut = "";
  }
  const shortcut = config.shortcut.trim();
  if (!config.enabled || !shortcut) return;
  try {
    const ok = globalShortcut.register(shortcut, () => {
      if (!desktop.dockWindow || desktop.dockWindow.isDestroyed()) {
        ensureDockWindow();
      }
      setDockExpanded(!expanded);
    });
    if (ok) registeredShortcut = shortcut;
  } catch {
    // Unsupported accelerator on platform; keep persisted safely.
  }
}

function dockUrlFor(baseUrl: string): string | null {
  try {
    const origin = new URL(baseUrl).origin;
    return `${origin}/app/dock?desktop=1`;
  } catch {
    return null;
  }
}

function ensureDockWindow() {
  if (!config.enabled || !targetBaseUrl) {
    if (desktop.dockWindow && !desktop.dockWindow.isDestroyed()) {
      desktop.dockWindow.close();
      desktop.dockWindow = null;
    }
    expanded = false;
    return;
  }
  const url = dockUrlFor(targetBaseUrl);
  if (!url) return;

  if (desktop.dockWindow && !desktop.dockWindow.isDestroyed()) {
    desktop.dockWindow.setBounds(dockBounds(expanded), false);
    if (appWindowTargets.get(desktop.dockWindow) !== url) {
      appWindowTargets.set(desktop.dockWindow, url);
      void desktop.dockWindow.loadURL(url);
    }
    return;
  }

  const bounds = dockBounds(expanded);
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: preloadPath(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      ...(targetPartition === null ? {} : { partition: targetPartition }),
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  desktop.dockWindow = win;
  appWindowTargets.set(win, url);

  win.on("blur", () => {
    if (expanded && config.autoHideOnBlur && !win.isDestroyed()) {
      setDockExpanded(false);
    }
  });
  win.once("ready-to-show", () => {
    if (!win.isDestroyed() && config.enabled) win.showInactive();
  });
  win.once("closed", () => {
    if (desktop.dockWindow === win) desktop.dockWindow = null;
    expanded = false;
  });
  void win.loadURL(url);
}

export function syncAgentDockTarget(url: string, partition: string | null) {
  targetBaseUrl = url;
  targetPartition = partition;
  if (config.enabled) ensureDockWindow();
}

export async function startAgentDock(userDataDir: string) {
  const filePath = path.join(userDataDir, "agent-dock.json");
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<RakazoDesktopAgentDockConfig>;
    config = {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_DOCK_CONFIG.enabled,
      side: parsed.side === "left" || parsed.side === "right" ? parsed.side : DEFAULT_DOCK_CONFIG.side,
      trigger:
        parsed.trigger === "click" || parsed.trigger === "hover"
          ? parsed.trigger
          : DEFAULT_DOCK_CONFIG.trigger,
      autoHideOnBlur:
        typeof parsed.autoHideOnBlur === "boolean"
          ? parsed.autoHideOnBlur
          : DEFAULT_DOCK_CONFIG.autoHideOnBlur,
      shortcut:
        typeof parsed.shortcut === "string" ? parsed.shortcut.trim() : DEFAULT_DOCK_CONFIG.shortcut,
      offsetYPercent: clampOffsetYPercent(parsed.offsetYPercent, DEFAULT_DOCK_CONFIG.offsetYPercent),
    };
  } catch {
    config = { ...DEFAULT_DOCK_CONFIG };
  }
  applyDockShortcut();
  if (config.enabled && targetBaseUrl) ensureDockWindow();

  handleIpc("desktop.agentDock.get", () => config);
  handleIpc("desktop.agentDock.set", async (_event, rawPatch) => {
    const patch =
      rawPatch && typeof rawPatch === "object"
        ? (rawPatch as Partial<RakazoDesktopAgentDockConfig>)
        : {};
    config = {
      enabled: typeof patch.enabled === "boolean" ? patch.enabled : config.enabled,
      side: patch.side === "left" || patch.side === "right" ? patch.side : config.side,
      trigger:
        patch.trigger === "click" || patch.trigger === "hover" ? patch.trigger : config.trigger,
      autoHideOnBlur:
        typeof patch.autoHideOnBlur === "boolean" ? patch.autoHideOnBlur : config.autoHideOnBlur,
      shortcut: typeof patch.shortcut === "string" ? patch.shortcut.trim() : config.shortcut,
      offsetYPercent: clampOffsetYPercent(patch.offsetYPercent, config.offsetYPercent ?? 50),
    };
    applyDockShortcut();
    ensureDockWindow();
    try {
      mkdirSync(userDataDir, { recursive: true });
      await writeFile(filePath, JSON.stringify(config, null, 2), "utf8");
    } catch (error) {
      reportDesktopError(error, "desktop.ipc");
    }
    return config;
  });
  handleIpc("desktop.agentDock.setExpanded", (_event, nextExpanded) => {
    if (!config.enabled) return false;
    return setDockExpanded(Boolean(nextExpanded));
  });
  handleIpc("desktop.agentDock.openInMain", (_event, botId) => {
    const main = desktop.mainWindow;
    if (!main || main.isDestroyed()) return false;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    if (typeof botId === "string" && /^[a-zA-Z0-9_-]+$/.test(botId) && targetBaseUrl) {
      try {
        const origin = new URL(targetBaseUrl).origin;
        void main.loadURL(`${origin}/app/${botId}`);
      } catch {
        // Focus main window cleanly even if URL parsing fails.
      }
    }
    setDockExpanded(false);
    return true;
  });
}
