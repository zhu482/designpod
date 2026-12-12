// Loom embedded editor bridge: wraps Windcraft's iframe communication with theme, locale, and selection telemetry.
import { mountEditor } from "./index.js";
import { applyLoomLocale } from "./loom-i18n.js";

const parentWin = window.parent;
const post = (msg) => parentWin.postMessage({ wc: "editor", ...msg }, "*");
let seq = 0;
const waiting = new Map();

const proxyHost = (names) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      (...args) =>
        new Promise((resolve, reject) => {
          const id = ++seq;
          waiting.set(id, { resolve, reject });
          post({ t: "rpc", id, method: name, args: args.filter((a) => typeof a !== "function") });
        }),
    ]),
  );

function applyLoomTheme(theme) {
  const normalized = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.loomTheme = normalized;
  document.documentElement.style.colorScheme = normalized;
}

let api = null;
addEventListener("message", async (e) => {
  const m = e.data;
  if (e.source !== parentWin || !m || m.wc !== "host") return;
  if (m.t === "init") {
    applyLoomTheme(m.theme);
    if (m.mode === "presentation") {
      document.documentElement.classList.add("loom-embedded-editor", "loom-single-page", "loom-presentation-mode");
    } else {
      document.documentElement.classList.add("loom-embedded-editor", "loom-single-page");
      if (m.unifiedToolbar) document.documentElement.classList.add("loom-web-unified");
    }
    api = await mountEditor(document.getElementById("root"), {
      host: proxyHost(m.hostMethods || []),
      data: m.data || {},
      ui: { ...(m.ui || {}), onDetails: (fields) => post({ t: "details", fields }) },
      tailwind: m.tailwind !== false,
    });
    if (m.slideSize && m.slideSize.width && m.slideSize.height) {
      api.setSlideSize(m.slideSize.width, m.slideSize.height);
    }
    api.release();
    applyLoomLocale(m.locale || "en");
    api.onChange((state) => post({ t: "change", state }));
    api.onSelection((selection) => post({ t: "selection", selection }));
    api.onSendAi((selection) => post({ t: "sendToAi", selection }));
    api.onUiState((ui) => post({ t: "uiState", ui }));
    const reportPanel = () => {
      const panelEl = document.getElementById("panel");
      const open = Boolean(panelEl && !panelEl.classList.contains("hidden"));
      const width = open ? Math.round(panelEl.getBoundingClientRect().width || 244) : 0;
      post({ t: "panelState", open, width });
    };
    const panelEl = document.getElementById("panel");
    if (panelEl) {
      new MutationObserver(reportPanel).observe(panelEl, { attributes: true, attributeFilter: ["class", "style"] });
      if (typeof ResizeObserver !== "undefined") new ResizeObserver(reportPanel).observe(panelEl);
      reportPanel();
    }
    post({ t: "mounted", html: api.getHtml(), details: api.details(), selection: api.getSelection(), ui: api.getUiState() });
    let told = false;
    const painted = () => {
      if (!told) {
        told = true;
        post({ t: "painted" });
      }
    };
    document.addEventListener("wc-editor-ready", painted, { once: true });
    setTimeout(painted, 4000);
  } else if (m.t === "setTheme") {
    applyLoomTheme(m.theme);
  } else if (m.t === "setLocale") {
    applyLoomLocale(m.locale || "en");
  } else if (m.t === "rpcResult") {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (w) m.ok ? w.resolve(m.value) : w.reject(new Error(m.error));
  } else if (api && m.t === "setHtml") {
    api.setHtml(m.html);
  } else if (api && m.t === "loadSlide") {
    api.loadSlide(m.html);
  } else if (api && m.t === "insertImage") {
    api.insertImage(m.url);
  } else if (api && m.t === "insertBlock") {
    api.insertBlock(m.html);
  } else if (api && m.t === "setTool") {
    api.setTool(m.tool);
  } else if (api && m.t === "setViewport") {
    api.setViewport(m.viewport);
  } else if (api && m.t === "setSlideSize") {
    api.setSlideSize(m.width, m.height);
  } else if (api && m.t === "fitCanvas") {
    api.fitCanvas();
  } else if (api && m.t === "undo") {
    api.undo();
  } else if (api && m.t === "redo") {
    api.redo();
  } else if (api && m.t === "setLeftOpen") {
    api.setLeftOpen(m.open);
  } else if (api && m.t === "setPanelOpen") {
    api.setPanelOpen(m.open);
  } else if (api && m.t === "setPreviewMode") {
    api.setPreviewMode(m.preview);
  } else if (api && m.t === "setAltKey") {
    api.setAltKey(m.down);
  } else if (api && m.t === "hostKey") {
    api.handleHostKey(m);
  } else if (api && m.t === "save") {
    api.save();
  } else if (api && m.t === "release") {
    api.release();
  } else if (api && m.t === "saveDetails") {
    try {
      await api.saveDetails(m.fields);
      post({ t: "detailsResult", id: m.id, ok: true });
    } catch (err) {
      post({ t: "detailsResult", id: m.id, ok: false, error: err?.message || "Could not save" });
    }
  }
});

post({ t: "ready" });
