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
const FIXED_TOP = 16;
const FIXED_SIDE = 16;
const FIXED_BOTTOM = 24;
const PPT_TOP = 20;
const PPT_BOTTOM = 124;
const isSinglePage = () => document.documentElement.classList.contains("loom-single-page");
const isPresentationMode = () => document.documentElement.classList.contains("loom-presentation-mode");
const isWebUnified = () => document.documentElement.classList.contains("loom-web-unified");
export const intrinsicWidthOf = (d = docs.get(S.curKey)) => {
    const p = d && (d.key === S.curKey ? S.parsed : d.parsed);
    const w = p && Number(p.intrinsicWidth);
    return Number.isFinite(w) && w >= 320 && w <= 8000 ? Math.round(w) : null;
};
const MIN_FULL_BLEED_DESKTOP_W = 1200;
const isDesktopPreset = () => S.vpPreset === "1280" || S.vpPreset === "fill";
export const isFixedDesktop = (d = docs.get(S.curKey)) =>
    isWebUnified() && isDesktopPreset() && intrinsicWidthOf(d) !== null;
const isFullBleedDesktop = (d = docs.get(S.curKey)) =>
    isWebUnified() &&
    isDesktopPreset() &&
    intrinsicWidthOf(d) === null &&
    (canvas.clientWidth === 0 || canvas.clientWidth >= MIN_FULL_BLEED_DESKTOP_W);
const singlePageTop = () => (isPresentationMode() ? PPT_TOP : isWebUnified() ? (isFixedDesktop() ? FIXED_TOP : 0) : SP_TOP);
const singlePageSide = () => (isWebUnified() ? (isFixedDesktop() ? FIXED_SIDE : 0) : SP_SIDE);
const singlePageBottom = () => (isPresentationMode() ? PPT_BOTTOM : isWebUnified() ? (isFixedDesktop() ? FIXED_BOTTOM : 0) : SP_BOTTOM);
export const fillViewportWidth = () =>
    canvas.clientWidth > 0 ? Math.max(360, Math.round(canvas.clientWidth - (isWebUnified() ? 0 : 32))) : DEFAULT_W;
export const desktopWidthFor = (d = docs.get(S.curKey)) =>
    intrinsicWidthOf(d) ?? (canvas.clientWidth >= MIN_FULL_BLEED_DESKTOP_W ? fillViewportWidth() : DEFAULT_W);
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
    S.viewScrolled = false;
    layout();
}
// a frame has its own width, and a height that follows its content unless it was set by hand
export const widthOf = (d) => (isPresentationMode() ? pptSize.w : (d.board && d.board.w) || d.frameW || intrinsicWidthOf(d) || DEFAULT_W);
export const curWidth = () => widthOf(docs.get(S.curKey));
/** A device's screen height for a frame width (desktop, tablet, phone): the live page (Interact) is shown on a screen that size. */
export const deviceHeight = (w) => (w >= 1024 ? 900 : w >= 768 ? 1024 : 844);
function previewHeightFor(d) {
    const w = widthOf(d);
    const base = deviceHeight(w);
    if (!isWebUnified()) return base;
    const W = canvas.clientWidth || 0;
    const H = canvas.clientHeight || 0;
    if (W > 0 && H > 0 && w > 0 && (isFixedDesktop(d) || (isDesktopPreset() && W < w))) {
        const side = singlePageSide();
        const top = singlePageTop();
        const bottom = singlePageBottom();
        const fitZ = Math.min(1, Math.max(MIN_Z, (W - side * 2) / w));
        const availH = Math.max(0, H - top - bottom);
        return Math.max(base, Math.round(availH / fitZ));
    }
    return Math.max(base, H);
}
export const heightOfDoc = (d) => (isPresentationMode()
    ? pptSize.h
    : (d.board && d.board.h) || (d.key === S.curKey
        ? (S.mode === "preview"
            ? previewHeightFor(d)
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

export function applyView({ panOnly = false } = {}) {
    const planeEl = $("plane");
    planeEl.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.z})`;
    if (!panOnly) {
        planeEl.style.setProperty("--iz", String(1 / view.z));
        // dot grid: always about 16-32 screen pixels apart (the spacing doubles or halves as you zoom), and whole pixels so the dots stay crisp
        let dot = 24 * view.z;
        while (dot < 16) dot *= 2;
        while (dot >= 32) dot /= 2;
        dot = Math.round(dot);
        canvas.style.backgroundSize = `${dot}px ${dot}px`;
    }
    canvas.style.backgroundPosition = `${Math.round(view.x)}px ${Math.round(view.y)}px`;
    updatePixelGrid();
    if (!panOnly && S.sentZoom !== view.z) { S.sentZoom = view.z; send({ cmd: "view", zoom: view.z }); }
    renderFrameSel(); // the selection is in screen pixels, so it is redrawn on every pan and zoom
    if (!panOnly) syncZoomSel();
    placeFloat();
    if (!panOnly) window.dispatchEvent(new Event("wc-ui-change"));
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

export function fitTo(keys, maxZ = 1, { preserveScroll = false } = {}) {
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
        const top = singlePageTop();
        const prevZ = view.z || 1;
        const scrollDesignY = preserveScroll ? Math.max(0, (top - p.y * prevZ - view.y) / prevZ) : 0;
        const z = (isFullBleedDesktop(d) || (S.vpPreset === "fill" && !intrinsicWidthOf(d)))
            ? 1
            : Math.min(maxZ, Math.max(MIN_Z, (W - side * 2) / w));
        view.z = z;
        view.x = Math.round((W - w * z) / 2 - p.x * z);
        view.y = Math.round(top - (p.y + scrollDesignY) * z);
        clampSinglePageView();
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
    const curDoc = docs.get(S.curKey);
    if (isWebUnified()) {
        document.documentElement.dataset.loomVp = String(S.vpPreset || "1280");
        document.documentElement.dataset.loomFixedFrame = isFixedDesktop(curDoc) ? "1" : "0";
    }
    if (isSinglePage() && curDoc && !curDoc.manualWidth && (S.vpPreset === "fill" || isDesktopPreset()) && !isPresentationMode()) {
        const intrinsic = intrinsicWidthOf(curDoc);
        const targetW = intrinsic ?? (canvas.clientWidth >= MIN_FULL_BLEED_DESKTOP_W ? fillViewportWidth() : DEFAULT_W);
        if (targetW && widthOf(curDoc) !== targetW) {
            curDoc.board = { ...(curDoc.board || { x: 0, y: 0 }), w: targetW };
            delete curDoc.board.h;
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
        if (!S.viewTouched) {
            fitTo([S.curKey], 1, { preserveScroll: Boolean(S.viewScrolled) });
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

function normalizeWheelUnits(dx, dy, deltaMode) {
    const H = canvas.clientHeight || 800;
    const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(320, H * 0.85) : 1;
    return {
        dx: Number.isFinite(dx) ? dx * unit : 0,
        dy: Number.isFinite(dy) ? dy * unit : 0,
    };
}

/**
 * Soft-knee damping for single-page Detail Mode scrolling:
 * - Fine trackpad deltas (<= 36px) stay responsive and linear (0.65x).
 * - Discrete mouse-wheel notches (100-120px) and macOS accelerated spikes (300-1000px)
 *   compress smoothly instead of teleporting across sections.
 * - Multiplies by min(1, zoom) so zoomed-out fixed artboards don't scroll faster in design units.
 */
function dampSinglePagePan(raw, zoomScale) {
    const abs = Math.abs(raw);
    if (abs === 0) return 0;
    const KNEE = 36;
    const compressed = abs <= KNEE
        ? abs * 0.65
        : KNEE * 0.65 + Math.pow(abs - KNEE, 0.72) * 1.15;
    return Math.sign(raw) * Math.min(compressed, 110) * zoomScale;
}

function computeWheelZoomStep(dy, deltaMode, ctrlKey, metaKey) {
    const isPinch = Boolean(ctrlKey) && !metaKey && deltaMode === 0 && Math.abs(dy) < 50;
    const rate = isPinch ? 0.006 : 0.0018;
    const maxStep = isPinch ? 0.12 : 0.14;
    return Math.max(-maxStep, Math.min(maxStep, -dy * rate));
}

const wheelPending = { raf: 0, dx: 0, dy: 0, zoomStep: 0, cx: 0, cy: 0 };

function flushWheel() {
    wheelPending.raf = 0;
    const { dx, dy, zoomStep, cx, cy } = wheelPending;
    wheelPending.dx = 0;
    wheelPending.dy = 0;
    wheelPending.zoomStep = 0;
    if (zoomStep !== 0) {
        S.viewTouched = true;
        const clamped = Math.max(-0.22, Math.min(0.22, zoomStep));
        zoomAt(Math.exp(clamped), cx, cy);
    }
    if (dx !== 0 || dy !== 0) {
        if (isSinglePage()) {
            const maxFramePan = 140;
            view.x -= Math.max(-maxFramePan, Math.min(maxFramePan, dx));
            view.y -= Math.max(-maxFramePan, Math.min(maxFramePan, dy));
            S.viewScrolled = true;
            clampSinglePageView();
            applyView({ panOnly: true });
        } else {
            S.viewTouched = true;
            view.x -= dx;
            view.y -= dy;
            applyView({ panOnly: true });
        }
    }
}

export function handleWheel({ dx, dy, deltaMode = 0, zoomKey = false, ctrlKey = false, metaKey = false, cx = 0, cy = 0 }) {
    const n = normalizeWheelUnits(dx, dy, deltaMode);
    if (zoomKey) {
        wheelPending.zoomStep += computeWheelZoomStep(n.dy, deltaMode, ctrlKey, metaKey);
        wheelPending.cx = cx;
        wheelPending.cy = cy;
    } else if (n.dx !== 0 || n.dy !== 0) {
        if (isSinglePage()) {
            const zoomScale = Math.min(1, Math.max(0.45, view.z));
            wheelPending.dx += dampSinglePagePan(n.dx, zoomScale);
            wheelPending.dy += dampSinglePagePan(n.dy, zoomScale);
        } else {
            wheelPending.dx += n.dx;
            wheelPending.dy += n.dy;
        }
    } else {
        return;
    }
    if (!wheelPending.raf) {
        wheelPending.raf = requestAnimationFrame(flushWheel);
    }
}
