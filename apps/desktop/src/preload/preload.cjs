const { contextBridge, ipcRenderer } = require("electron");

// A sandboxed preload can only require electron, so channels are named here as literals.
// ipc-channels.ts lists who may call each one; ipc-channels.test.ts fails when the two disagree.

/** Listen for a main-process signal without handing the IPC event to the renderer. */
function subscribe(channel) {
  return (listener) => {
    const handler = () => listener();
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };
}

contextBridge.exposeInMainWorld("odbDesktop", {
  platform: process.platform,
  nativeWindowFrame: process.platform === "win32",
  clipboard: {
    writeText: (text) => ipcRenderer.invoke("desktop.clipboard.write", text),
  },
  agentDock: {
    get: () => ipcRenderer.invoke("desktop.agentDock.get"),
    set: (patch) => ipcRenderer.invoke("desktop.agentDock.set", patch),
    setExpanded: (expanded) => ipcRenderer.invoke("desktop.agentDock.setExpanded", expanded),
    openInMain: (botId) => ipcRenderer.invoke("desktop.agentDock.openInMain", botId),
  },
  appBehavior: {
    get: () => ipcRenderer.invoke("desktop.appBehavior.get"),
    set: (patch) => ipcRenderer.invoke("desktop.appBehavior.set", patch),
  },
  screenshot: {
    get: () => ipcRenderer.invoke("desktop.screenshot.get"),
    set: (patch) => ipcRenderer.invoke("desktop.screenshot.set", patch),
    capture: (options) => ipcRenderer.invoke("desktop.screenshot.capture", options),
    copyImage: (dataUrl) => ipcRenderer.invoke("desktop.screenshot.copyImage", dataUrl),
    permissionStatus: () => ipcRenderer.invoke("desktop.screenshot.permissionStatus"),
    openPermissionSettings: () => ipcRenderer.invoke("desktop.screenshot.openPermissionSettings"),
    accessibilityStatus: () => ipcRenderer.invoke("desktop.screenshot.accessibilityStatus"),
    openAccessibilitySettings: () =>
      ipcRenderer.invoke("desktop.screenshot.openAccessibilitySettings"),
    onCaptured: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the capture result.
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on("desktop.screenshot.captured", handler);
      return () => ipcRenderer.off("desktop.screenshot.captured", handler);
    },
    onAction: (listener) => {
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on("desktop.screenshot.action", handler);
      return () => ipcRenderer.off("desktop.screenshot.action", handler);
    },
  },
  thumbnail: {
    captureHtml: (input) => ipcRenderer.invoke("desktop.thumbnail.captureHtml", input),
  },
  appIcon: {
    get: () => ipcRenderer.invoke("desktop.appIcon.get"),
    set: (icon) => ipcRenderer.invoke("desktop.appIcon.set", icon),
  },
  badge: {
    set: (count) => ipcRenderer.invoke("desktop.badge.set", count),
  },
  browser: {
    getState: (sessionId) => ipcRenderer.invoke("desktop.browser.getState", sessionId),
    setControlMode: (sessionId, mode) =>
      ipcRenderer.invoke("desktop.browser.setControlMode", sessionId, mode),
    sync: (input) => ipcRenderer.invoke("desktop.browser.sync", input),
    navigate: (input) => ipcRenderer.invoke("desktop.browser.navigate", input),
    setGrid: (sessionId, mode) => ipcRenderer.invoke("desktop.browser.setGrid", sessionId, mode),
    setInspector: (sessionId, enabled) =>
      ipcRenderer.invoke("desktop.browser.setInspector", sessionId, enabled),
    extract: (sessionId) => ipcRenderer.invoke("desktop.browser.extract", sessionId),
    capture: (sessionId, fullPage) =>
      ipcRenderer.invoke("desktop.browser.capture", sessionId, fullPage),
    fetchImage: (sessionId, imageUrl) =>
      ipcRenderer.invoke("desktop.browser.fetchImage", sessionId, imageUrl),
    sendInput: (sessionId, event) => ipcRenderer.invoke("desktop.browser.input", sessionId, event),
    close: (sessionId) => ipcRenderer.invoke("desktop.browser.close", sessionId),
    onState: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the state snapshot.
      const handler = (_event, state) => listener(state);
      ipcRenderer.on("desktop.browser.state", handler);
      return () => ipcRenderer.off("desktop.browser.state", handler);
    },
    onFrame: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the live frame payload.
      const handler = (_event, frame) => listener(frame);
      ipcRenderer.on("desktop.browser.frame", handler);
      return () => ipcRenderer.off("desktop.browser.frame", handler);
    },
    onCollect: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the collect payload.
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on("desktop.browser.collect", handler);
      return () => ipcRenderer.off("desktop.browser.collect", handler);
    },
  },
  computer: {
    managesHostChoice: true,
    requestAccess: () => ipcRenderer.invoke("desktop.computer.requestAccess"),
    revokeAccess: () => ipcRenderer.invoke("desktop.computer.revokeAccess"),
    onConfigure: subscribe("desktop.computer.configure"),
  },
  server: {
    change: () => ipcRenderer.invoke("desktop.server.change"),
    connectInvite: (inviteUrl) => ipcRenderer.invoke("desktop.server.connectInvite", inviteUrl),
  },
  settings: {
    onOpen: subscribe("desktop.settings.open"),
  },
  device: {
    state: () => ipcRenderer.invoke("desktop.device.state"),
    setAllowed: (allowed) => ipcRenderer.invoke("desktop.device.setAllowed", allowed),
  },
  locale: {
    set: (locale) => ipcRenderer.invoke("desktop.locale.set", locale),
  },
  menu: {
    onCommand: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the command.
      const handler = (_event, command) => listener(command);
      ipcRenderer.on("desktop.menu.command", handler);
      return () => ipcRenderer.off("desktop.menu.command", handler);
    },
  },
  monitoring: {
    enabled: () => ipcRenderer.invoke("desktop.monitoring.enabled"),
  },
  passkeys: {
    rpIds: () => ipcRenderer.invoke("desktop.passkeys.rpIds"),
  },
  // Only macOS ships a system recognizer helper; elsewhere dictation keeps its provider path.
  ...(process.platform === "darwin"
    ? {
        speech: {
          start: (language, session) =>
            ipcRenderer.invoke("desktop.speech.start", language, session),
          stop: (session) => ipcRenderer.invoke("desktop.speech.stop", session),
          abort: (session) => ipcRenderer.invoke("desktop.speech.abort", session),
          onEvent: (listener) => {
            // The IpcRendererEvent stays in the preload: the renderer only sees the payload.
            const handler = (_event, payload) => listener(payload);
            ipcRenderer.on("desktop.speech.event", handler);
            return () => ipcRenderer.off("desktop.speech.event", handler);
          },
        },
      }
    : {}),
  // Main starts the window with this argument where it can install pages as apps.
  ...(process.argv.includes("--odb-page-apps")
    ? {
        pageApps: {
          install: (input) => ipcRenderer.invoke("desktop.pageApps.install", input),
          installed: () => ipcRenderer.invoke("desktop.pageApps.installed"),
          open: (appId) => ipcRenderer.invoke("desktop.pageApps.open", appId),
          uninstall: (appId) => ipcRenderer.invoke("desktop.pageApps.uninstall", appId),
        },
      }
    : {}),
  window: {
    close: () => ipcRenderer.invoke("desktop.window.close"),
    minimize: () => ipcRenderer.invoke("desktop.window.minimize"),
    toggleMaximize: () => ipcRenderer.invoke("desktop.window.toggleMaximize"),
    state: () => ipcRenderer.invoke("desktop.window.state"),
  },
  update: {
    state: () => ipcRenderer.invoke("desktop.update.state"),
    check: () => ipcRenderer.invoke("desktop.update.check"),
    download: () => ipcRenderer.invoke("desktop.update.download"),
    install: () => ipcRenderer.invoke("desktop.update.install"),
  },
  oauth: {
    open: (url) => ipcRenderer.invoke("desktop.oauth.open", url),
    cancel: (url) => ipcRenderer.invoke("desktop.oauth.cancel", url),
    onCallback: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the code.
      const handler = (_event, callback) => listener(callback);
      ipcRenderer.on("desktop.oauth.callback", handler);
      return () => ipcRenderer.off("desktop.oauth.callback", handler);
    },
  },
  mcpBrowser: {
    clear: (serverId) => ipcRenderer.invoke("desktop.mcpBrowser.clear", serverId),
    onOAuthCallback: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the code.
      const handler = (_event, callback) => listener(callback);
      ipcRenderer.on("desktop.mcpBrowser.callback", handler);
      return () => ipcRenderer.off("desktop.mcpBrowser.callback", handler);
    },
  },
});

// A mouse's side buttons step through history, as in a browser. Windows and Linux report them to
// the main process as app commands; macOS only hands them to the page.
if (process.platform === "darwin") {
  window.addEventListener("mouseup", (event) => {
    if (event.button === 3) history.back();
    if (event.button === 4) history.forward();
  });
}
