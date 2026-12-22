import path from "node:path";
import type { DesktopReachability, DesktopSetup } from "@designpod/contracts";
import { parseServerHeaders } from "@designpod/contracts";
import { bestEffort } from "@designpod/logging";
import type { Session } from "electron";
import { app, BrowserWindow, nativeTheme, screen, shell } from "electron";
import { desktop } from "../desktop-state.js";
import { desktopDirection, desktopLocale, desktopMessages, t } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";
import { dockerDownloadUrl, isDesktopSetupLink } from "../this-computer/docker-cli.js";
import type { LeftBehindStop } from "../this-computer/stop-local-stack.js";
import type { createAppOpener } from "../windows/app-opener.js";
import { markOnce, readSavedWindowBounds, windowIcon } from "../windows/app-window.js";
import { setupWindowOptions } from "../windows/window-options.js";
import {
  DESIGNPOD_CLOUD_URL,
  managedLocalOpenUrl,
  parseSetupInput,
  parseTeamInviteUrl,
} from "./setup-config.js";
import { writeSetup } from "./setup-store.js";

let setupSaveInProgress = false;
let onAppReadyCallback: (() => void) | undefined;

export function isSetupSaveInProgress(): boolean {
  return setupSaveInProgress;
}

/** Stops the stack a switch left behind, and tells when that has decided and when it has settled. */
type StopLeftBehind = (
  previousMode: DesktopSetup["mode"] | undefined,
) => LeftBehindStop | undefined;
/**
 * The left-behind checks of switches that have not decided yet. Another switch and a stack start
 * wait for all of them, so a check still running cannot stop the stack chosen after it. A check
 * leaves the set once it has decided, so none of them waits any longer.
 */
const leftBehindDecided = new Set<Promise<unknown>>();
/**
 * Switches that can leave a stack running, including their pending stops. Quit and update
 * installation wait for these together so a switch can finish registering its stop.
 */
const leftBehindSettled = new Set<Promise<unknown>>();

function trackLeftBehindStop(stop: LeftBehindStop | undefined) {
  if (stop === undefined) return;
  // A rejected check must not hold back the next switch or a quit, so both are best effort here.
  const decided = bestEffort("stop the stack left behind", stop.decided);
  leftBehindDecided.add(decided);
  trackLeftBehindWork(bestEffort("stop the stack left behind", stop.settled));
  void decided.finally(() => {
    leftBehindDecided.delete(decided);
  });
}

function trackLeftBehindWork(work: Promise<unknown>) {
  leftBehindSettled.add(work);
  void work.finally(() => {
    leftBehindSettled.delete(work);
  });
}

/** Resolves once every left-behind check still running has decided, or null when none is. */
function leftBehindChecksDecided(): Promise<unknown> | null {
  if (leftBehindDecided.size === 0) return null;
  return drainAll(leftBehindDecided);
}

/** Waits for exits from the managed stack and their stops, or returns null when none is in flight. */
export function leftBehindStopSettled(): Promise<unknown> | null {
  if (leftBehindSettled.size === 0) return null;
  return drainAll(leftBehindSettled);
}

/** A stop may begin while another is being waited out, so the set is drained until it empties. */
async function drainAll(stops: Set<Promise<unknown>>): Promise<void> {
  while (stops.size > 0) await Promise.all([...stops]);
}

function createSetupWindow() {
  const icon = windowIcon();
  const savedBounds = readSavedWindowBounds();
  const win = new BrowserWindow({
    ...setupWindowOptions(
      process.platform,
      screen.getPrimaryDisplay().workAreaSize,
      nativeTheme?.shouldUseDarkColors ?? false,
      savedBounds,
    ),
    show: false,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "setup-preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // A long pull runs while this window sits behind others; throttled timers would freeze it.
      backgroundThrottling: false,
    },
  });
  desktop.setupWindow = win;
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let revealed = false;
  const revealSetup = () => {
    if (revealed || win.isDestroyed() || desktop.setupWindow !== win) return;
    revealed = true;
    win.show();
    win.focus();
  };
  // Wait for `ready-to-show` so the first frame paints before appearing; keep a 1.5s safety
  // fallback (instead of 300ms) so cold launches never flash a blank unpainted frame.
  const fallbackShowTimer = setTimeout(revealSetup, 1_500);
  fallbackShowTimer.unref?.();
  // Register ready-to-show before closed so single-listener test mocks preserve the closed handler.
  win.once("ready-to-show", () => {
    clearTimeout(fallbackShowTimer);
    revealSetup();
  });
  win.once("closed", () => {
    clearTimeout(fallbackShowTimer);
    if (desktop.setupWindow === win) desktop.setupWindow = null;
    // Closing setup without saving restores a connected session (Change Server cancel).
    restoreAppWindowAfterSetup();
  });
  void win.loadFile(path.join(import.meta.dirname, "setup.html"));
  markOnce("rk:main:setup-window-created");
  return win;
}
/** Hide the app while setup is open; do not clear the saved target until a new one opens. */
export function showSetupWindow(error: string | null = null) {
  desktop.setupError = error;

  let win: BrowserWindow;
  let created = false;
  if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) {
    // A save the page is awaiting answers with the error itself; reloading would drop what was typed.
    if (error !== null && !setupSaveInProgress) desktop.setupWindow.reload();
    win = desktop.setupWindow;
  } else {
    win = createSetupWindow();
    created = true;
  }
  if (desktop.mainWindow !== null && !desktop.mainWindow.isDestroyed()) desktop.mainWindow.hide();
  if (!created) {
    win.show();
    win.focus();
  }
  return win;
}
function restoreAppWindowAfterSetup() {
  if (desktop.quitting) return;
  if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) return;
  if (
    desktop.mainWindow === null ||
    desktop.mainWindow.isDestroyed() ||
    desktop.currentTargetUrl === null
  )
    return;
  clearTimeout(desktop.warmWindowTimer);
  desktop.mainWindow.show();
  desktop.mainWindow.focus();
  if (!setupSaveInProgress) onAppReadyCallback?.();
}
/** Watch for a renderer crash until setup is persisted (or the switch is abandoned). */
function watchRendererUntilCommitted(win: BrowserWindow) {
  let crashed = false;
  const onGone = () => {
    crashed = true;
  };
  win.webContents.once("render-process-gone", onGone);
  return {
    crashed: () => crashed || (!win.isDestroyed() && win.webContents.isCrashed()),
    dispose: () => {
      if (!win.isDestroyed()) win.webContents.removeListener("render-process-gone", onGone);
    },
  };
}
export function destroySetupWindow() {
  const setup = desktop.setupWindow;
  desktop.setupWindow = null;
  if (setup !== null && !setup.isDestroyed()) setup.destroy();
}
type SetupIpcDeps = {
  userDataDir: string;
  appOpener: ReturnType<typeof createAppOpener>;
  probeServer: (
    rawUrl: string,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ) => Promise<DesktopReachability>;
  configureHeaderSession: (value: Session | undefined) => void;
  syncHostComputerAccess: () => void;
  commitPendingAppSwitch: () => void;
  abandonPendingAppSwitch: (
    previousSetup: DesktopSetup | null,
    previousUrl: string | null,
  ) => "restored" | "kept";
  recoverFromCrashedSave: (
    userDataDir: string,
    previousSetup: DesktopSetup | null,
    previousUrl: string | null,
  ) => Promise<string>;
  stopStackLeftBehind: StopLeftBehind;
  /** Picks the stack This computer runs on, if launch left that open. */
  settleLocalStack: () => Promise<void>;
  /** Runs once the app window is committed and setup is closed (e.g. pending deep link). */
  onAppReady?: () => void;
  /** Non-null while the main process is already auto-opening the local stack after `start()`. */
  inFlightInitialLocalOpen?: () => Promise<boolean> | null;
};

/** The setup window's IPC. The channel map keeps a connected DesignPod server from calling any of it. */
export function registerSetupIpc({
  userDataDir,
  appOpener,
  probeServer,
  configureHeaderSession,
  syncHostComputerAccess,
  commitPendingAppSwitch,
  abandonPendingAppSwitch,
  recoverFromCrashedSave,
  stopStackLeftBehind,
  settleLocalStack,
  onAppReady,
  inFlightInitialLocalOpen,
}: SetupIpcDeps) {
  onAppReadyCallback = onAppReady;
  // Synchronous so the setup page has its language before it first paints.
  handleIpc("desktop.setup.locale", () => ({
    lang: desktopLocale(),
    dir: desktopDirection(),
    messages: desktopMessages(),
  }));
  handleIpc("desktop.setup.state", () => ({
    defaultLocalUrl: desktop.localStack.webUrl(),
    cloudUrl: DESIGNPOD_CLOUD_URL,
    saved: desktop.currentSetup,
    error: desktop.setupError ?? undefined,
  }));

  handleIpc("desktop.setup.test", async (_event, url, headers) => {
    if (typeof url !== "string") return { ok: false, error: t("Enter a server address.") };
    const parsedHeaders = parseServerHeaders(headers ?? {});
    if (parsedHeaders === null) return { ok: false, error: t("Invalid custom headers") };
    return probeServer(url, undefined, parsedHeaders);
  });

  let inFlightLocalSave: Promise<{ ok: boolean; error?: string }> | null = null;

  handleIpc("desktop.setup.save", async (_event, payload) => {
    const setup = parseSetupInput(payload);
    if (setup?.mode === "new") {
      if (inFlightLocalSave) return inFlightLocalSave;
      const pending = inFlightInitialLocalOpen?.();
      if (pending) {
        const opened = await pending;
        return opened
          ? { ok: true }
          : {
              ok: false,
              error:
                desktop.setupError ?? t("Failed to connect to local studio. Please try again."),
            };
      }
      const inFlightOpen = appOpener.current?.();
      const inFlightUrl = appOpener.currentTargetUrl?.();
      const matchesManagedOpen =
        inFlightUrl != null &&
        managedLocalOpenUrl(inFlightUrl, desktop.localStack.webUrl()) !== null;
      if (inFlightOpen && (desktop.currentSetup?.mode === "new" || matchesManagedOpen)) {
        const opened = await inFlightOpen;
        return opened
          ? { ok: true }
          : {
              ok: false,
              error:
                desktop.setupError ?? t("Failed to connect to local studio. Please try again."),
            };
      }
      if (
        !setupSaveInProgress &&
        !appOpener.busy() &&
        desktop.currentSetup?.mode === "new" &&
        desktop.mainWindow !== null &&
        !desktop.mainWindow.isDestroyed()
      ) {
        destroySetupWindow();
        return { ok: true };
      }
    }
    if (desktop.quitting || setupSaveInProgress || appOpener.busy())
      return { ok: false, error: t("A connection attempt is already running.") };
    if (setup === null) {
      return {
        ok: false,
        error: t(
          "Enter a valid server address. Public servers require HTTPS; a new local instance must use localhost.",
        ),
      };
    }
    const saving = saveSetup(setup);
    if (setup.mode === "new") {
      const tracked = saving.finally(() => {
        if (inFlightLocalSave === tracked) inFlightLocalSave = null;
      });
      inFlightLocalSave = tracked;
      return tracked;
    }
    if (setup.mode === "existing") {
      trackLeftBehindWork(bestEffort("complete the server switch before quitting", saving));
    }
    return saving;
  });

  handleIpc("desktop.server.connectInvite", (_event, rawUrl) => {
    if (desktop.quitting || setupSaveInProgress || appOpener.busy())
      return { ok: false, error: t("A connection attempt is already running.") };
    const parsed = typeof rawUrl === "string" ? parseTeamInviteUrl(rawUrl) : null;
    if (parsed === null) {
      return {
        ok: false,
        error: t(
          "Enter a valid server address. Public servers require HTTPS; a new local instance must use localhost.",
        ),
      };
    }
    const saving = saveSetup(
      { mode: "existing", serverUrl: parsed.serverUrl },
      { openUrl: parsed.inviteUrl },
    );
    trackLeftBehindWork(bestEffort("complete the server switch before quitting", saving));
    return saving;
  });

  async function saveSetup(setup: DesktopSetup, options?: { openUrl?: string }) {
    setupSaveInProgress = true;
    desktop.setupError = null;
    const previousSetup = desktop.currentSetup;
    const previousUrl = desktop.currentTargetUrl;
    try {
      // The left-behind checks of earlier switches settle first, or one could stop the stack chosen now.
      const deciding = leftBehindChecksDecided();
      if (deciding !== null) await deciding;

      // Only open the exact origin selected and authenticated by the managed stack.
      let openSetup = setup;
      if (setup.mode === "new") {
        await settleLocalStack();
        const managedUrl = managedLocalOpenUrl(setup.serverUrl, desktop.localStack.webUrl());
        if (managedUrl === null || !(await desktop.localStack.matchesDesiredStack())) {
          return {
            ok: false,
            error: t("The app-managed DesignPod services are not ready. Retry setup."),
          };
        }
        openSetup = { mode: "new", serverUrl: managedUrl };
      }

      const reachability = await probeServer(openSetup.serverUrl, undefined, openSetup.headers);
      if (!reachability.ok) return { ok: false, error: reachability.error };

      // Open before persisting so a failed renderer load keeps the last working setup.
      desktop.currentSetup = openSetup;
      const opened = await appOpener.open(options?.openUrl ?? openSetup.serverUrl, {
        switching: true,
      });
      if (!opened) {
        desktop.currentSetup = previousSetup;
        configureHeaderSession(desktop.mainWindow?.webContents.session);
        syncHostComputerAccess();
        // The opener reports why through showSetupWindow; hand it to the page as this answer.
        const detail = desktop.setupError;
        desktop.setupError = null;
        return {
          ok: false,
          error:
            detail ?? t("Could not open that server. The previous instance was left unchanged."),
        };
      }

      const appWindow = desktop.mainWindow;
      const rendererWatch =
        appWindow !== null && !appWindow.isDestroyed()
          ? watchRendererUntilCommitted(appWindow)
          : null;
      try {
        await writeSetup(userDataDir, openSetup);
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(userDataDir, previousSetup, previousUrl);
          return { ok: false, error: message };
        }
        // Commit while the crash listener is still armed.
        commitPendingAppSwitch();
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(userDataDir, previousSetup, previousUrl);
          return { ok: false, error: message };
        }
        destroySetupWindow();
        // Final check after setup closes — a crash in this gap still rolls back.
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(userDataDir, previousSetup, previousUrl);
          return { ok: false, error: message };
        }
        // Only now is the switch final; a crash rollback above may restore the local server.
        trackLeftBehindStop(stopStackLeftBehind(previousSetup?.mode));
        return { ok: true };
      } catch {
        const outcome = abandonPendingAppSwitch(previousSetup, previousUrl);
        return {
          ok: false,
          error:
            outcome === "restored"
              ? t("Could not save setup. The previous instance was restored.")
              : t("Connected, but could not save setup for the next launch. Try Continue again."),
        };
      } finally {
        rendererWatch?.dispose();
      }
    } finally {
      setupSaveInProgress = false;
      if (desktop.setupWindow === null) onAppReadyCallback?.();
    }
  }

  handleIpc("desktop.setup.quit", () => {
    app.quit();
  });
  handleIpc("desktop.setup.openLink", async (_event, link) => {
    if (!isDesktopSetupLink(link)) return;
    // An x64 build under Rosetta still needs the Apple silicon installer.
    const arch = app.runningUnderARM64Translation ? "arm64" : process.arch;
    await shell.openExternal(dockerDownloadUrl(process.platform, arch));
  });
  handleIpc("desktop.setup.stack.state", () => desktop.localStack.state());
  handleIpc("desktop.setup.stack.start", async () => {
    const deciding = leftBehindChecksDecided();
    if (deciding !== null) await deciding;
    await settleLocalStack();
    // Respond right away; the setup window polls `stack.state` until a terminal phase.
    void desktop.localStack.start();
    return desktop.localStack.state();
  });
}
