const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("loomScreenshotOverlay", {
  onInit: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("screenshot-overlay.init", handler);
    return () => ipcRenderer.off("screenshot-overlay.init", handler);
  },
  submit: (payload) => {
    ipcRenderer.send("screenshot-overlay.submit", payload);
  },
  cancel: () => {
    ipcRenderer.send("screenshot-overlay.cancel");
  },
});
