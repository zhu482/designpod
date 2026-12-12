// What an app can do with a mounted editor (the object mountEditor() resolves to):
//   getHtml()          the component's source as it is now
//   setHtml(html)      replaces it (one undo step); a change made this way is reported with source "host"
//   onChange(fn)       fn({ html, dirty, status, source }) after every change; source says where it came from: "host" (your setHtml), "editor" (the markup changed there) or "status" (only the save state). Returns an unsubscribe
//   isDirty()          whether there is anything unsaved
//   save()             the editor's own save (a first save that needs a name asks the app through ui.onDetails, else shows its dialog)
//   saveDetails(f)     finishes that first save with { title, category, description, tags, isPublished, useAsReference, project }; rejects with the reason
//   details()          what the details form starts from
//   release()          the app is leaving the page on purpose and has kept the work: no "Leave site?" question
import { config } from "../config.js";
import { loomT } from "../../loom-i18n.js";
import { parseComponentSource } from "../../playground/component-source.js";
import { S, model, send } from "./base.js";
import { assemble, commit, loadFrame, loadFrameOrSwapBody, step, updateChrome } from "./docs.js";
import { anyDirty, docs } from "./designs.js";
import { handleKey, save, setTool, setViewportPreset } from "./toolbar.js";
import { setLeft, setPanel } from "./color-ui.js";
import { fitTo, getPresentationSize, layout, setPresentationSize, view } from "./plane.js";
import { addToEmpty, detailsOf, saveDetails } from "./add-menu.js";
import { elementRange } from "./code-panel.js";
import { cmd } from "./frame-messages.js";

const listeners = new Set();
const selectionListeners = new Set();
const uiListeners = new Set();
const sendAiListeners = new Set();
let fromHost = false, lastMarkup = model.markup;
let lastEmittedHtml = null, lastEmittedDirty = null, lastEmittedStatus = null, lastEmittedSource = null;
let cachedAssembleParsed = null, cachedAssembleMarkup = null, cachedAssembleHtml = "";
function assembleCached() {
    if (cachedAssembleParsed === S.parsed && cachedAssembleMarkup === model.markup) {
        return cachedAssembleHtml;
    }
    cachedAssembleParsed = S.parsed;
    cachedAssembleMarkup = model.markup;
    cachedAssembleHtml = assemble();
    return cachedAssembleHtml;
}
let savedPanelsBeforePreview = null;
const statusText = () => (document.getElementById("saveState") || {}).textContent || "";

function findTreeLabel(tree, key) {
    if (!tree) return "";
    const curKey = (tree.path || []).join(".");
    if (curKey === key) return tree.label || "";
    for (const child of tree.children || []) {
        const hit = findTreeLabel(child, key);
        if (hit) return hit;
    }
    return "";
}

function currentSelectionSnapshot() {
    const sel = S.selected;
    if (!sel || !sel.tag || sel.tag === "body") return null;
    const pathArr = Array.isArray(sel.path) ? sel.path : [];
    const path = pathArr.join(".");
    const range = pathArr.length ? elementRange(model.markup, pathArr) : null;
    const html = range ? model.markup.slice(range.start, range.end) : "";
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
    const label = findTreeLabel(S.tree, path) || (text ? `${sel.tag} · ${text.slice(0, 24)}` : `<${sel.tag}>`);
    return {
        tag: String(sel.tag),
        path,
        label: String(label),
        text,
        html: html.slice(0, 4000),
    };
}

let lastSelectionJson = "";
function emitSelection() {
    const snapshot = currentSelectionSnapshot();
    const json = JSON.stringify(snapshot);
    if (json === lastSelectionJson) return;
    lastSelectionJson = json;
    selectionListeners.forEach((fn) => fn(snapshot));
}

function currentUiState() {
    return {
        tool: String(S.tool || "move"),
        viewport: String(S.vpPreset || "1280"),
        zoom: Number.isFinite(view.z) ? view.z : 1,
        canUndo: S.hIndex > 0,
        canRedo: S.hIndex < S.history.length - 1,
        leftOpen: Boolean(S.leftOpen),
        panelOpen: !document.getElementById("panel")?.classList.contains("hidden"),
        previewMode: S.mode === "preview",
    };
}

let lastUiJson = "";
function emitUiState() {
    const snapshot = currentUiState();
    const json = JSON.stringify(snapshot);
    if (json === lastUiJson) return;
    lastUiJson = json;
    uiListeners.forEach((fn) => fn(snapshot));
}

window.addEventListener("wc-selection-change", emitSelection);
window.addEventListener("wc-ui-change", emitUiState);
document.addEventListener("wc-send-ai", () => {
    const snapshot = currentSelectionSnapshot();
    sendAiListeners.forEach((fn) => fn(snapshot));
});

config.hooks.chrome = () => {
    // "host": the app's own setHtml; "editor": the markup changed in the editor (canvas, undo, code); "status": only the save state moved
    const source = fromHost ? "host" : model.markup !== lastMarkup ? "editor" : "status";
    lastMarkup = model.markup;
    if (listeners.size > 0) {
        const html = assembleCached();
        const dirty = anyDirty();
        const status = statusText().trim();
        if (
            html !== lastEmittedHtml ||
            dirty !== lastEmittedDirty ||
            status !== lastEmittedStatus ||
            source !== lastEmittedSource
        ) {
            lastEmittedHtml = html;
            lastEmittedDirty = dirty;
            lastEmittedStatus = status;
            lastEmittedSource = source;
            const state = { html, dirty, status, source };
            listeners.forEach((fn) => fn(state));
        }
    }
    emitSelection();
    emitUiState();
};

export const api = {
    getHtml: assembleCached,
    setHtml(html) {
        const nextHtml = String(html);
        if (nextHtml === assembleCached()) return;
        fromHost = true;
        try {
            const prevIntrinsic = S.parsed && S.parsed.intrinsicWidth;
            S.parsed = parseComponentSource(nextHtml);
            const curDoc = docs.get(S.curKey);
            if (curDoc) curDoc.parsed = S.parsed;
            commit(S.parsed.markup, "code");
            loadFrameOrSwapBody();
            if (S.parsed.intrinsicWidth !== prevIntrinsic) {
                if (curDoc) curDoc.manualWidth = false;
                S.viewTouched = false;
                S.viewScrolled = false;
                layout();
            }
        } finally { fromHost = false; }
    },
    loadSlide(html) {
        fromHost = true;
        try {
            S.parsed = parseComponentSource(String(html));
            model.markup = S.parsed.markup;
            S.history = [S.parsed.markup];
            S.hIndex = 0;
            S.lastKey = "";
            S.lastTime = 0;
            S.savedMarkup = S.parsed.markup;
            S.selected = null;
            S.selData = null;
            S.frameSel = null;
            loadFrameOrSwapBody();
            updateChrome();
        } finally {
            fromHost = false;
        }
    },
    insertImage(url) {
        const safeUrl = String(url || "").trim();
        if (!safeUrl) return;
        if (S.selected && S.selected.tag === "img") {
            cmd({ cmd: "setAttr", path: S.selected.path, name: "src", value: safeUrl });
            return;
        }
        const escaped = safeUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const isPpt = document.documentElement.classList.contains("loom-presentation-mode");
        const isSlideRootSel = !S.selected || S.selected.tag === "body" || (Array.isArray(S.selected.path) && S.selected.path.length <= 1);
        if (isPpt && isSlideRootSel) {
            const { w, h } = getPresentationSize();
            const imgW = Math.min(440, Math.max(240, w - 96));
            const imgH = Math.round((imgW / 440) * 280);
            const left = Math.max(24, Math.round((w - imgW) / 2));
            const top = Math.max(24, Math.round((h - imgH) / 2));
            const html = `<img src="${escaped}" alt="${loomT("配图", "Slide image")}" style="position:absolute;left:${left}px;top:${top}px;z-index:2;display:block;width:${imgW}px;height:${imgH}px;object-fit:cover;border-radius:16px;" />`;
            const rootPath = S.tree && S.tree.children && S.tree.children[0] ? S.tree.children[0].path : [];
            cmd({ cmd: "insert", path: rootPath, html, position: "inside", ensureRelative: true });
            return;
        }
        const html = `<img src="${escaped}" alt="${loomT("配图", "Slide image")}" style="display:block;width:440px;height:280px;object-fit:cover;border-radius:16px;" />`;
        if (S.selected && S.selected.path && S.selected.path.length) {
            const containers = new Set(["body", "div", "section", "main", "article", "aside", "header", "footer"]);
            cmd({ cmd: "insert", path: S.selected.path, html, position: containers.has(S.selected.tag) ? "inside" : "after" });
            return;
        }
        const rootPath = S.tree && S.tree.children && S.tree.children[0] ? S.tree.children[0].path : [];
        cmd({ cmd: "insert", path: rootPath, html, position: "inside" });
    },
    insertBlock(html) {
        const snippet = String(html || "").trim();
        if (!snippet) return;
        if (model.markup.trim() === "") {
            addToEmpty(snippet);
            return;
        }
        const isPpt = document.documentElement.classList.contains("loom-presentation-mode");
        const containers = new Set(["body", "div", "section", "header", "footer", "main", "nav", "ul", "ol", "form", "article", "aside"]);
        const isSlideRootSel = !S.selected || S.selected.tag === "body" || (Array.isArray(S.selected.path) && S.selected.path.length <= 1);
        if (isPpt && isSlideRootSel) {
            const tpl = document.createElement("template");
            tpl.innerHTML = snippet;
            const node = tpl.content.firstElementChild;
            let placedHtml = snippet;
            if (node && node instanceof HTMLElement && !node.style.position) {
                const { w, h } = getPresentationSize();
                const blockW = Math.min(560, Math.max(280, w - 128));
                const left = Math.max(32, Math.round((w - blockW) / 2));
                const top = Math.max(48, Math.round(h * 0.36));
                node.style.position = "absolute";
                node.style.left = `${left}px`;
                node.style.top = `${top}px`;
                if (!node.style.width) node.style.width = `${blockW}px`;
                node.style.zIndex = "2";
                placedHtml = node.outerHTML;
            }
            const rootPath = S.tree && S.tree.children && S.tree.children[0] ? S.tree.children[0].path : [];
            cmd({ cmd: "insert", path: rootPath, html: placedHtml, position: "inside", ensureRelative: true });
            return;
        }
        if (!S.selected) {
            cmd({ cmd: "insert", path: [], html: snippet, position: "inside" });
            return;
        }
        cmd({ cmd: "insert", path: S.selected.path, html: snippet, position: containers.has(S.selected.tag) ? "inside" : "after" });
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    getSelection: currentSelectionSnapshot,
    onSelection(fn) { selectionListeners.add(fn); return () => selectionListeners.delete(fn); },
    onSendAi(fn) { sendAiListeners.add(fn); return () => sendAiListeners.delete(fn); },
    getUiState: currentUiState,
    onUiState(fn) { uiListeners.add(fn); return () => uiListeners.delete(fn); },
    setTool(tool) {
        setTool(String(tool || "move"));
        emitUiState();
    },
    setViewport(vp) {
        setViewportPreset(vp);
        emitUiState();
    },
    setSlideSize(width, height) {
        setPresentationSize(width, height);
        emitUiState();
    },
    fitCanvas() {
        S.viewTouched = false;
        S.viewScrolled = false;
        fitTo([S.curKey], 1);
        emitUiState();
    },
    undo() {
        step(-1);
        emitUiState();
    },
    redo() {
        step(1);
        emitUiState();
    },
    setLeftOpen(open) {
        setLeft(Boolean(open));
        emitUiState();
    },
    setPanelOpen(open) {
        setPanel(Boolean(open));
        emitUiState();
    },
    setPreviewMode(preview) {
        const next = Boolean(preview);
        if (next && S.mode !== "preview") {
            savedPanelsBeforePreview = {
                left: Boolean(S.leftOpen),
                panel: !document.getElementById("panel")?.classList.contains("hidden"),
            };
            S.viewTouched = false;
            S.viewScrolled = false;
            setTool("interact");
            setLeft(false);
            setPanel(false);
        } else if (!next && S.mode === "preview") {
            S.viewTouched = false;
            S.viewScrolled = false;
            setTool("move");
            setLeft(savedPanelsBeforePreview ? savedPanelsBeforePreview.left : true);
            setPanel(savedPanelsBeforePreview ? savedPanelsBeforePreview.panel : true);
            savedPanelsBeforePreview = null;
        }
        emitUiState();
    },
    setAltKey(down) {
        send({ cmd: "altKey", down: Boolean(down) });
    },
    handleHostKey({ key, meta, shift, code }) {
        const normKey = String(key || "").toLowerCase();
        if (!normKey) return;
        if (S.mode !== "edit" && normKey !== "escape") return;
        handleKey({
            key: normKey,
            meta: Boolean(meta),
            shift: Boolean(shift),
            code: String(code || ""),
        });
        emitUiState();
    },
    isDirty: anyDirty,
    save,
    saveDetails,
    details: detailsOf,
    /** The app is about to leave the page itself (and keeps the work): the browser's "leave site?" question is skipped. */
    release() { config.leaving = true; },
};
