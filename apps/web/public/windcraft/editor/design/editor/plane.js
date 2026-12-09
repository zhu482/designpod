import { computeLayout } from "../../../core/board-layout.js";
import { $, DEFAULT_W, S, data, frame, send } from "./base.js";
import { docs, wraps } from "./designs.js";
import { placeFloat, renderFloat, renderFrameSel } from "./frame-handles.js";
import { renderInspector } from "./inspector.js";

// ── The plane: every design in the project on one infinite surface ───────────
const MIN_Z = 0.02, MAX_Z = 256; // 2% to 25600%
const GRID_FROM = 4; // the pixel grid appears at 400%
const SP_TOP = 60;
const SP_SIDE = 20;
const SP_BOTTOM = 28;
const PPT_TOP = 20;
const PPT_BOTTOM = 124;
const isSinglePage = () => document.documentElement.classList.contains("loom-single-page");
const isPresentationMode = () => document.documentElement.classList.contains("loom-presentation-mode");
const isWebUnified = () => document.documentElement.classList.contains("loom-web-unified");
const singlePageTop = () => (isWebUnified() ? 0 : isPresentationMode() ? PPT_TOP : SP_TOP);
const singlePageSide = () => (isWebUnified() ? 0 : SP_SIDE);
const singlePageBottom = () => (isWebUnified() ? 0 : isPresentationMode() ? PPT_BOTTOM : SP_BOTTOM);
const isFullBleedDesktop = () => isWebUnified() && (S.vpPreset === "1280" || S.vpPreset === "fill");
export const fillViewportWidth = () =>
    canvas.clientWidth > 0 ? Math.max(360, Math.round(canvas.clientWidth - (isWebUnified() ? 0 : 32))) : DEFAULT_W;
export const view = { x: 0, y: 0, z: 1 };
export const canvas = $("canvas");

export const MIN_H = 720;
let pptSize = { w: 1280, h: 720 };
export const getPresentationSize = () => ({ ...pptSize });
export function setPresentationSize(w, h) {
    const nw = Math.max(320, Math.round(Number(w) || 1280));
    const nh = Math.max(320, Math.round(Number(h) || 720));
    if (pptSize.w === nw && pptSize.h === nh) return;
    pptSize = { w: nw, h: nh };
    S.viewTouched = false;
    layout();
}
// a frame has its own width, and a height that follows its content unless it was set by hand
export const widthOf = (d) => (isPresentationMode() ? pptSize.w : (d.board && d.board.w) || d.frameW || DEFAULT_W);
export const curWidth = () => widthOf(docs.get(S.curKey));
/** A device's screen height for a frame width (desktop, tablet, phone): the live page (Interact) is shown on a screen that size. */
export const deviceHeight = (w) => (w >= 1024 ? 800 : w >= 768 ? 1024 : 844);
export const heightOfDoc = (d) => (isPresentationMode()
    ? pptSize.h
    : (d.board && d.board.h) || (d.key === S.curKey
        ? (S.mode === "preview"
            ? (isWebUnified() ? Math.max(deviceHeight(widthOf(d)), canvas.clientHeight || 0) : deviceHeight(widthOf(d)))
            : (isWebUnified() ? Math.max(MIN_H, canvas.clientHeight || 0, S.frameHeight) : Math.max(MIN_H, S.frameHeight)))
        : Math.max(MIN_H, d.height || 0)));
export const canvasSize = () => [canvas.clientWidth, canvas.clientHeight];
/**
 * The frame gets a new width: a height that follows the content starts again from the smallest frame. Content sized by the screen
 * (min-h-screen, h-screen) is as tall as the frame, so it would otherwise keep the height the last width gave it (a phone width makes a
 * page tall; back at Desktop it stayed that tall, with empty space at the bottom).
 */
export function remeasureHeight(d) {
    if (d && d.key === S.curKey && !(d.board && d.board.h)) S.frameHeight = MIN_H;
}

/** The group a design belongs to in its project ("Public site"), or "". */
/** A saved frame whose group is no longer the one on the canvas (it was changed here): it stays until the group is switched. */
export const movedOut = (key) => typeof data.planeGroup === "string" && Boolean((docs.get(key) || {}).meta?.id) && pageGroupOf(key) !== data.planeGroup;
export const pageGroupOf = (key) => ((key === S.curKey ? data.group : (docs.get(key) || {}).meta?.group) || "");

export function positions() {
    return computeLayout([...docs.values()].map((d) => ({ id: d.key, kind: d.kind, parent: d.parent, group: pageGroupOf(d.key), board: d.board })), { frameW: DEFAULT_W, widthOf: (it) => widthOf(docs.get(it.id)), heightOf: (it) => heightOfDoc(docs.get(it.id)) });
}

export function applyView() {
    $("plane").style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    $("plane").style.setProperty("--iz", String(1 / view.z));
    // dot grid: always about 16-32 screen pixels apart (the spacing doubles or halves as you zoom), and whole pixels so the dots stay crisp
    let dot = 24 * view.z;
    while (dot < 16) dot *= 2;
    while (dot >= 32) dot /= 2;
    dot = Math.round(dot);
    canvas.style.backgroundSize = `${dot}px ${dot}px`;
    canvas.style.backgroundPosition = `${Math.round(view.x)}px ${Math.round(view.y)}px`;
    updatePixelGrid();
    if (S.sentZoom !== view.z) { S.sentZoom = view.z; send({ cmd: "view", zoom: view.z }); }
    renderFrameSel(); // the selection is in screen pixels, so it is redrawn on every pan and zoom
    syncZoomSel();
    placeFloat();
    window.dispatchEvent(new Event("wc-ui-change"));
}

/** From 400% every design pixel gets a hairline, over the designs and under the selection, like Figma's pixel grid. */
function updatePixelGrid() {
    const g = $("pgrid");
    if (view.z < GRID_FROM) return g.classList.add("hidden");
    g.classList.remove("hidden");
    // cover just what is on screen, in the plane's own units, snapped to whole pixels
    const x0 = Math.floor(-view.x / view.z), y0 = Math.floor(-view.y / view.z);
    Object.assign(g.style, { left: `${x0}px`, top: `${y0}px`, width: `${Math.ceil(canvas.clientWidth / view.z) + 2}px`, height: `${Math.ceil(canvas.clientHeight / view.z) + 2}px` });
}

function syncZoomSel() {
    const sel = $("zoomSel");
    const hit = [...sel.options].find((o) => Number(o.value) && Math.abs(Number(o.value) - view.z) < 0.005);
    if (hit) { sel.value = hit.value; return; }
    let custom = [...sel.options].find((o) => o.value === "custom");
    if (!custom) { custom = new Option("", "custom"); sel.add(custom); }
    custom.textContent = `${Math.round(view.z * 100)}%`;
    sel.value = "custom";
    placePills(); // the zoom label changes the right group's width
}

function clampSinglePageView() {
    const d = docs.get(S.curKey);
    const p = positions()[S.curKey];
    if (!d || !p) return;
    const [W, H] = canvasSize();
    if (W <= 0 || H <= 0) return;
    const w = widthOf(d), h = heightOfDoc(d), z = view.z;
    const fw = w * z;
    const side = singlePageSide();
    if (fw <= W - side * 2) {
        view.x = Math.round((W - fw) / 2 - p.x * z);
    } else {
        const minX = W - side - (p.x + w) * z;
        const maxX = side - p.x * z;
        view.x = Math.round(Math.min(maxX, Math.max(minX, view.x)));
    }
    const maxY = singlePageTop() - p.y * z;
    const minY = Math.min(maxY, H - singlePageBottom() - (p.y + h) * z);
    if (isPresentationMode() && h * z <= H - PPT_TOP - PPT_BOTTOM) {
        view.y = Math.round(PPT_TOP + (H - PPT_TOP - PPT_BOTTOM - h * z) / 2 - p.y * z);
    } else {
        view.y = Math.round(Math.min(maxY, Math.max(minY, view.y)));
    }
}

export function zoomAt(factor, cx, cy) {
    const z = Math.min(MAX_Z, Math.max(MIN_Z, view.z * factor));
    const k = z / view.z;
    view.x = cx - (cx - view.x) * k;
    view.y = cy - (cy - view.y) * k;
    view.z = z;
    if (isSinglePage()) clampSinglePageView();
    applyView();
}

export function fitTo(keys, maxZ = 1) {
    if (isPresentationMode()) {
        const k = S.curKey;
        const d = docs.get(k);
        const p = positions()[k];
        if (!d || !p) return;
        const [W, H] = canvasSize();
        if (W <= 0 || H <= 0) return;
        const availW = Math.max(200, W - 48);
        const availH = Math.max(120, H - PPT_TOP - PPT_BOTTOM);
        const sw = pptSize.w, sh = pptSize.h;
        const z = Math.min(maxZ, Math.max(MIN_Z, Math.min(availW / sw, availH / sh)));
        view.z = z;
        view.x = Math.round((W - sw * z) / 2 - p.x * z);
        view.y = Math.round(PPT_TOP + (availH - sh * z) / 2 - p.y * z);
        applyView();
        return;
    }
    if (isSinglePage()) {
        const k = S.curKey;
        const d = docs.get(k);
        const p = positions()[k];
        if (!d || !p) return;
        const [W] = canvasSize();
        if (W <= 0) return;
        const w = widthOf(d);
        const side = singlePageSide();
        const z = (isFullBleedDesktop() || S.vpPreset === "fill") ? 1 : Math.min(maxZ, Math.max(MIN_Z, (W - side * 2) / w));
        view.z = z;
        view.x = Math.round((W - w * z) / 2 - p.x * z);
        view.y = Math.round(singlePageTop() - p.y * z);
        applyView();
        return;
    }
    const pos = positions();
    const list = keys.filter((k) => pos[k]);
    if (!list.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    list.forEach((k) => {
        const p = pos[k];
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y - 30);
        x1 = Math.max(x1, p.x + widthOf(docs.get(k))); y1 = Math.max(y1, p.y + heightOfDoc(docs.get(k)));
    });
    const [W, H] = canvasSize();
    const z = Math.min(maxZ, Math.max(MIN_Z, Math.min((W - 120) / (x1 - x0), (H - 120) / (y1 - y0))));
    view.z = z;
    view.x = (W - (x1 - x0) * z) / 2 - x0 * z;
    view.y = (H - (y1 - y0) * z) / 2 - y0 * z;
    applyView();
}

/** Sizes and places every frame. The live frame and the previews all follow the same positions. */
export function layout() {
    if (!S.selected) setTimeout(renderInspector, 0); // the page panel (shown while no element is selected) follows its size and position
    if (isWebUnified()) document.documentElement.dataset.loomVp = String(S.vpPreset || "1280");
    if (isSinglePage() && (S.vpPreset === "fill" || isFullBleedDesktop())) {
        const d = docs.get(S.curKey);
        if (d && canvas.clientWidth > 0) {
            const fw = fillViewportWidth();
            if (widthOf(d) !== fw) {
                d.board = { ...(d.board || { x: 0, y: 0 }), w: fw };
                delete d.board.h;
            }
        }
    }
    const pos = positions();
    docs.forEach((d, key) => {
        const en = wraps.get(key);
        const p = pos[key];
        if (!en || !p) return;
        const h = heightOfDoc(d);
        Object.assign(en.wrap.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${widthOf(d)}px`, height: `${h}px` });
        // the live iframe never changes parent (that would reload it); it just sits over the active frame (over the page being
        // left, while a switch is under way)
        if (!S.switching) S.frameAt = S.curKey;
        if (key === S.frameAt) Object.assign(frame.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${widthOf(d)}px`, height: `${h}px` });
    });
    placePills();
    if (isSinglePage()) {
        if (!S.viewTouched || S.vpPreset === "fill" || isFullBleedDesktop()) {
            fitTo([S.curKey], 1);
        } else {
            clampSinglePageView();
            applyView();
        }
    } else {
        applyView();
    }
    renderFloat();
}

/** The two tool groups share the top row; when the canvas is too narrow for both side by side, the right one drops under the left. */
export function placePills() {
    if (isSinglePage() && $("topDock")) return;
    const left = $("pillL"), right = $("pillR");
    right.style.top = "";
    left.style.maxWidth = "none";
    left.classList.remove("tight");
    const natural = left.offsetWidth; // the left group at its full width
    left.style.maxWidth = "calc(100% - 24px)"; // beyond that the design name shrinks...
    if (canvas.clientWidth < natural - 100) left.classList.add("tight"); // ...and finally disappears
    if (canvas.clientWidth < natural + right.offsetWidth + 12 * 3) right.style.top = "60px";
}

export function handleWheel({ dx, dy, zoomKey, cx, cy }) {
    if (isSinglePage()) {
        if (zoomKey) {
            S.viewTouched = true;
            zoomAt(Math.exp(-dy * 0.01), cx, cy);
        } else {
            view.x -= dx;
            view.y -= dy;
            clampSinglePageView();
            applyView();
        }
        return;
    }
    S.viewTouched = true;
    if (zoomKey) zoomAt(Math.exp(-dy * 0.01), cx, cy);
    else { view.x -= dx; view.y -= dy; applyView(); }
}
