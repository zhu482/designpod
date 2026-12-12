import { panelStore, togglePalette, toggleSection } from "../panel-state.js";
import { BREAKPOINT_WIDTH, setGroup, getGroup, GROUPS, parseToken } from "../../../core/class-groups.js";
import { renderPanel } from "../panel.js";
import { inspectorView, variant, val, srcOf, modeFor } from "../panel-model.js";
import { checkTags } from "../code-view.js";
import { groupOf, variantOf, twShown, hasScale, twValue, fromPx, tokenFor } from "../../../core/prop-tailwind.js";
import { normalizeValue } from "../css-props.js";
import { host } from "../host.js";
import { pageTheme } from "../../../core/theme.js";
import { TAILWIND_VERSION } from "../../../core/tailwind-defaults.js";
import { openConfig } from "./config-dialog.js";
import { newAnimation, ensureEntries } from "./animation-dialog.js";
import { REVEALS, EFFECT_ENTRIES, typewriterClasses } from "../../../core/text-effects.js";
import { triggerPlan, WIRING, ATTRS, delayClass, hasMotionScript, MOTION_SCRIPT } from "../../../core/animation-triggers.js";
import { ATTR as DO_ATTR, START_ATTR, INTERACT_SCRIPT, hasInteractScript, freshId, writeRules, parseRules } from "../../../core/interactions.js";
import { setPreviewTheme } from "../../playground/component-source.js";
import { $, S, data, model, send } from "./base.js";
import { clampSize, docs, queueBoardSave, rememberCustom, renameFrame, setFrameSize, setPageGroup } from "./designs.js";
import { curWidth, desktopWidthFor, fitTo, heightOfDoc, layout, positions, remeasureHeight, widthOf } from "./plane.js";
import { draftPage } from "./add-menu.js";
import { chooseModel } from "./model-samples.js";
import { cmd } from "./frame-messages.js";
import { setPanel } from "./color-ui.js";
import { elementRange } from "./code-panel.js";
import { loadFrame } from "./docs.js";
import { canvasLook, setCanvasLook } from "./canvas-mode.js";
import { compileItems } from "../../../core/intent.js";
import { offerScope, scopeMode } from "./scope-chip.js";

// ── Inspector (the panel is components: see panel.js; what it shows, panel-model.js; its state, panel-state.js) ──
export const insp = $("inspector");

/** The selected page's own properties, for the panel. */
function pageInfo() {
    const d = docs.get(S.curKey), p = positions()[S.curKey] || { x: 0, y: 0 };
    return { name: data.title || "", group: data.group || "", w: widthOf(d), h: heightOfDoc(d), auto: !(d.board && d.board.h), empty: model.markup.trim() === "", x: Math.round(p.x), y: Math.round(p.y), version: data.version, isNew: S.isNew, project: data.project && data.project.name, groups: (data.groups || []).map((g) => g.name).filter(Boolean) };
}
/** A page panel field (name, size, position) typed by the user: applied if it makes sense, otherwise the panel shows the old value again. */
function setPageField(key, text) {
    const v = text.trim();
    if (key === "group") return setPageGroup(S.curKey, v);
    if (key === "name") {
        const prev = data.title;
        if (v && v !== prev) renameFrame(S.curKey, v, prev); else renderInspector();
        return;
    }
    if (key === "h" && v === "") {
        const d = docs.get(S.curKey), b = { ...(d.board || {}) };
        delete b.h;
        d.board = { x: positions()[S.curKey].x, y: positions()[S.curKey].y, ...b };
        queueBoardSave(S.curKey);
        layout();
        return renderInspector();
    }
    const n = Number(v);
    if (v === "" || !Number.isFinite(n)) return renderInspector();
    setPageBox({ [key]: key === "w" ? clampSize(n, 8000) : key === "h" ? clampSize(n, 20000) : Math.round(n) });
    renderInspector();
}
function setPageBox(patch) {
    const d = docs.get(S.curKey), p = positions()[S.curKey];
    if (patch.w !== undefined) d.manualWidth = true;
    if (patch.w !== undefined && patch.w !== widthOf(d)) remeasureHeight(d);
    d.board = { x: p.x, y: p.y, ...(d.board || {}), ...patch };
    rememberCustom(d);
    queueBoardSave(S.curKey);
    layout();
}
/** What the panel's components ask of the editor (panel.js). */
const panelActions = {
    applyElement: applyElementCode,
    get canAI() { return typeof host.generate === "function"; }, // an app with no AI behind it gets no AI box and no AI tab
    askAI: (path, outer, prompt) => askAI(path, outer, prompt),
    draftPage: (prompt) => draftPage(prompt),
    setPageField,
    setDevice: (w) => {
        if (document.documentElement.classList.contains("loom-web-unified") && (w === 1280 || w === 768 || w === 390)) {
            const d = docs.get(S.curKey);
            if (d) d.manualWidth = false;
            S.vpPreset = String(w);
            S.viewTouched = false;
            S.viewScrolled = false;
            setDevice(w === 1280 ? desktopWidthFor(d) : w, { manual: false });
            fitTo([S.curKey], 1);
            window.dispatchEvent(new Event("wc-ui-change"));
            return;
        }
        setDevice(w);
    },
    fit: () => { S.viewTouched = false; S.viewScrolled = false; fitTo([S.curKey], 1); },
    // the canvas itself (nothing selected): its background, its dot grid, and every frame in view
    setCanvasBg: (bg) => setCanvasLook({ bg }),
    toggleDots: () => setCanvasLook({ dots: !canvasLook().dots }),
    // the project's "Auto-create elements" switch (in the canvas panel, only where the app can save it)
    setAutoParts: async (on) => {
        partsMsg = ""; partsBusy = true; renderInspector();
        try {
            const kept = await host.saveProjectSettings(data.project.id, { autoParts: on });
            data.project.autoParts = kept && typeof kept.autoParts === "boolean" ? kept.autoParts : on;
            partsMsg = on ? "On: elements are made when a frame is saved." : "Off: no elements are made.";
        } catch (err) { partsMsg = (err && err.message) || "Could not save it."; }
        partsBusy = false; renderInspector();
    },
    // the project's "Publish" switch: every frame in the gallery, or none (the frames here follow what the server did)
    setPublished: async (on) => {
        publishMsg = ""; publishBusy = true; renderInspector();
        try {
            const kept = await host.saveProjectSettings(data.project.id, { published: on });
            const now = kept && typeof kept.published === "boolean" ? kept.published : on;
            data.project.published = now;
            docs.forEach((d) => { if (d.meta.id) d.meta.isPublished = on; });
            if (data.id) data.isPublished = on;
            publishMsg = on ? "Every frame is in the gallery." : "No frame is in the gallery.";
        } catch (err) { publishMsg = (err && err.message) || "Could not save it."; }
        publishBusy = false; renderInspector();
    },
    fitAll: () => { S.viewTouched = true; fitTo([...docs.keys()]); },
    details: () => $("detailsBtn").click(),
    // the top of the Design tab (design-tab.js)
    select: (path) => send({ cmd: "select", path }),
    move: (dir) => { if (S.selected) cmd({ cmd: "move", path: S.selected.path, dir }); },
    duplicate: () => { if (S.selected) cmd({ cmd: "duplicate", path: S.selected.path }); },
    remove: () => { if (S.selected) cmd({ cmd: "remove", path: S.selected.path }); },
    setTag: (tag) => { if (S.selected) cmd({ cmd: "setTag", path: S.selected.path, tag }); },
    setTab: (tab) => panelStore.set({ tab }),
    openConfig,
    // Interactions (style-sections.js InteractionsSection): the page's elements to act on, an id for one (given when it has none), the rules on the selected element
    interactionTargets: () => {
        const out = [];
        const self = S.selected ? S.selected.path.join(".") : null;
        (function walk(n, depth) {
            if (!n) return;
            if (n.tag !== "body" && n.path.join(".") !== self) out.push({ key: n.path.join("."), path: n.path, id: n.label && n.label.startsWith("#") ? n.label.slice(1) : "", tag: n.tag, label: n.label || "", depth, start: Boolean(n.start), cls: n.cls || "", kids: (n.children || []).length });
            (n.children || []).forEach((c) => walk(c, depth + 1));
        })(S.tree, 0);
        return out;
    },
    // One-click setups (style-sections.js, the wand in Interactions): tabs and a modal, built from the same rules a person would add by hand
    setupTabs: (panelsPath, active = []) => {
        const sel = S.selected, tabsNode = sel && nodeAt(sel.path), panelsNode = nodeAt(panelsPath);
        const tabs = (tabsNode && tabsNode.children) || [], panels = (panelsNode && panelsNode.children) || [];
        if (tabs.length < 2) return { ok: false, message: "Select the element that holds the tab buttons: it needs two or more." };
        if (tabs.length !== panels.length) return { ok: false, message: `${tabs.length} tabs but ${panels.length} panels: they need to match, one panel for each tab.` };
        const panelIds = idsFor(panels.map((p) => p.path));
        const tabIds = idsFor(tabs.map((t) => t.path));
        ensureInteractScript();
        tabs.forEach((t, i) => {
            // what a click does: show its own panel, hide the others; and (when a look was chosen for the active tab) take that look itself and take it off the other tabs
            const ours = (r) => panelIds.includes(r.to) || (r.do === "classes" && tabIds.includes(r.to));
            const keep = parseRules(t.rules).filter((r) => !ours(r));
            const panelRules = panelIds.map((id, j) => ({ when: "click", do: j === i ? "show" : "hide", to: id }));
            const lookRules = active.length ? tabIds.map((id, k) => ({ when: "click", do: "classes", to: id, change: active.map((c) => `${k === i ? "+" : "-"}${c}`) })) : [];
            cmd({ cmd: "setAttr", path: t.path, name: DO_ATTR, value: writeRules([...keep, ...panelRules, ...lookRules]) || null }, "setup");
        });
        if (active.length) { // the first tab starts active, the others do not
            tabs.forEach((t, i) => {
                const have = String(t.cls || "").split(/\s+/).filter(Boolean).filter((c) => !active.includes(c));
                cmd({ cmd: "setClasses", path: t.path, value: [...have, ...(i === 0 ? active : [])].join(" ") }, "setup");
            });
        }
        panels.forEach((p, j) => cmd({ cmd: "setAttr", path: p.path, name: START_ATTR, value: j === 0 ? null : "hidden" }, "setup")); // the first panel shows, the rest wait
        return { ok: true };
    },
    setupModal: (modalPath, closePath) => {
        const sel = S.selected, openNode = sel && nodeAt(sel.path), modalNode = nodeAt(modalPath), closeNode = closePath ? nodeAt(closePath) : null;
        if (!openNode || !modalNode) return { ok: false, message: "Choose the modal." };
        if (modalNode.path.join(".") === openNode.path.join(".")) return { ok: false, message: "The modal can't be the button that opens it." };
        const [modalId] = idsFor([modalNode.path]);
        ensureInteractScript();
        // one write per element, from what it has now (two writes from the same snapshot would undo each other)
        const add = (node, rules) => { const keep = parseRules(node.rules).filter((r) => !rules.some((n) => n.to === r.to && n.do === r.do && n.when === r.when)); cmd({ cmd: "setAttr", path: node.path, name: DO_ATTR, value: writeRules([...keep, ...rules]) }, "setup"); };
        add(openNode, [{ when: "click", do: "show", to: modalId }]);
        add(modalNode, [{ when: "backdrop", do: "hide", to: modalId }]); // a click on the backdrop (not on what is inside) closes it
        if (closeNode) add(closeNode, [{ when: "click", do: "hide", to: modalId }]);
        cmd({ cmd: "setAttr", path: modalNode.path, name: START_ATTR, value: "hidden" }, "setup"); // closed when the page opens
        return { ok: true };
    },
    interactionPages: () => [...docs.values()].filter((d) => d.kind !== "section" && d.meta && d.meta.id).map((d) => ({ id: String(d.meta.id), title: (d.key === S.curKey ? data.title : d.meta.title) || "" })),
    targetId: (path) => {
        const all = [];
        (function walk(n) { if (!n) return; all.push(n); (n.children || []).forEach(walk); })(S.tree);
        const node = all.find((n) => n.path.join(".") === path.join("."));
        if (!node) return "";
        if (node.label && node.label.startsWith("#")) return node.label.slice(1);
        const id = freshId(node.tag, all.filter((n) => n.label && n.label.startsWith("#")).map((n) => n.label.slice(1)));
        cmd({ cmd: "setAttr", path, name: "id", value: id }, "attr-id");
        return id;
    },
    setRules: (rules) => {
        if (!S.selected) return;
        const value = writeRules(rules);
        if (value) ensureInteractScript();
        cmd({ cmd: "setAttr", path: S.selected.path, name: DO_ATTR, value: value || null }, "interactions");
        // "starts hidden" only makes sense for an element a rule shows or hides: when none does any more (the rule became Change classes, or was removed), the mark would
        // hide it for good, with nothing to bring it back
        const shown = new Set(), nodes = [], self = S.selected.path.join(".");
        (function walk(n) { if (!n) return; nodes.push(n); (n.children || []).forEach(walk); })(S.tree);
        nodes.forEach((n) => parseRules(n.path.join(".") === self ? value : n.rules).filter((r) => ["toggle", "show", "hide"].includes(r.do)).forEach((r) => shown.add(r.to)));
        nodes.filter((n) => n.start && !shown.has((n.label || "").replace(/^#/, ""))).forEach((n) => cmd({ cmd: "setAttr", path: n.path, name: START_ATTR, value: null }, "interactions"));
    },
    setStart: (id, on) => {
        const all = [];
        (function walk(n) { if (!n) return; all.push(n); (n.children || []).forEach(walk); })(S.tree);
        const node = all.find((n) => n.label === `#${id}`);
        if (node) cmd({ cmd: "setAttr", path: node.path, name: START_ATTR, value: on ? "hidden" : null }, "interactions");
    },
    pickTarget: (done) => { S.pickCb = done; send({ cmd: "pickTarget", on: true }); },
    cancelPick: () => { S.pickCb = null; send({ cmd: "pickTarget", on: false }); },
    newAnimation: () => newAnimation(({ name, trigger, reducedMotion, range }) => panelActions.setAnimation(name, trigger, reducedMotion, range)),
    // wire the selected element to an animation on a trigger (one history step); scroll and click bring the page a small script, once
    setAnimation: (name, trigger = "load", reducedMotion = true, range = "") => {
        if (!S.selected) return;
        const plan = triggerPlan(name, trigger, { reducedMotion, range });
        cmd({ cmd: "setAnimation", path: S.selected.path, strip: WIRING.source, classes: plan.classes, removeAttrs: ATTRS, attrs: plan.attrs });
        if (plan.needsScript) ensureMotionScript();
    },
    // ── effects ──
    // a heading's letters (or words) arrive one after another: the text is split into spans, each plays the entrance, child i delayed by i x gap
    effectReveal: async ({ by, preset, gap, trigger }) => {
        const r = REVEALS.find((x) => x.id === preset);
        if (!S.selected || !r) return;
        const ok = await ensureEntries([r.entry]);
        if (!ok.ok) return alert(ok.message);
        const plan = triggerPlan(r.id, trigger);
        cmd({ cmd: "revealText", path: S.selected.path, by, strip: WIRING.source, classes: [...plan.classes, delayClass(gap)], removeAttrs: ATTRS, attrs: plan.attrs });
        if (plan.needsScript) ensureMotionScript();
    },
    effectUnreveal: () => { if (S.selected) cmd({ cmd: "unsplitText", path: S.selected.path }); },
    // typed out with a blinking caret, as long as the text is (steps, one per character)
    effectTypewriter: async ({ secs, trigger }) => {
        const text = S.selected && S.selected.text;
        if (!text || !text.trim()) return;
        const ok = await ensureEntries([EFFECT_ENTRIES.typewriter, EFFECT_ENTRIES["blink-caret"]]);
        if (!ok.ok) return alert(ok.message);
        const plan = triggerPlan("typewriter", trigger);
        cmd({ cmd: "setAnimation", path: S.selected.path, strip: WIRING.source, classes: [...plan.classes, ...typewriterClasses(text.length, secs)], removeAttrs: ATTRS, attrs: plan.attrs });
        if (plan.needsScript) ensureMotionScript();
    },
    effectUntype: () => { if (S.selected) cmd({ cmd: "setAnimation", path: S.selected.path, strip: `${WIRING.source}|^(?:inline-block|overflow-hidden|whitespace-nowrap|border-r-2|border-current)$`, classes: [], removeAttrs: ATTRS, attrs: {} }); },
    // an SVG's lines drawn, one after another
    effectDraw: async ({ secs, gap, outline, trigger }) => {
        if (!S.selected) return;
        const ok = await ensureEntries([EFFECT_ENTRIES["draw-line"]]);
        if (!ok.ok) return alert(ok.message);
        const plan = triggerPlan("draw-line", trigger);
        cmd({ cmd: "drawSvg", path: S.selected.path, outline, strip: WIRING.source, classes: [...plan.classes, "[stroke-dasharray:var(--len)]", `[animation-duration:${Math.max(0.2, Math.min(30, Number(secs) || 1.6))}s]`, delayClass(gap)], removeAttrs: ATTRS, attrs: plan.attrs });
        if (plan.needsScript) ensureMotionScript();
    },
    effectUndraw: () => { if (S.selected) cmd({ cmd: "drawSvg", path: S.selected.path, clear: true, strip: WIRING.source, classes: [], removeAttrs: ATTRS, attrs: {} }); },
    clearAnimation: () => { if (S.selected) cmd({ cmd: "setAnimation", path: S.selected.path, strip: WIRING.source, classes: [], removeAttrs: ATTRS, attrs: {} }); },
    // every child of the selected element plays the animation, child i delayed by i x gap (each child carries --i)
    staggerChildren: ({ name, trigger = "load", step = 80, clear = false, reducedMotion = true }) => {
        if (!S.selected) return;
        const plan = clear ? { classes: [], attrs: {}, needsScript: false } : triggerPlan(name, trigger, { reducedMotion });
        cmd({ cmd: "stagger", path: S.selected.path, strip: WIRING.source, classes: clear ? [] : [...plan.classes, delayClass(step)], removeAttrs: ATTRS, attrs: plan.attrs });
        if (plan.needsScript) ensureMotionScript();
    },
    previewAnim: () => send({ cmd: "previewAnim", ms: 4000 }),
    closePanel: () => setPanel(false),
    // a breakpoint picked: the frame goes to its width, so what is edited is what is seen; All sizes leaves the frame as it is
    setBreakpoint: (bp) => { panelStore.set({ bp, all: bp === "" }); if (bp) setDevice(BREAKPOINT_WIDTH[bp]); },
    // the state picked: classes are written for it, and the selected element shows it on the canvas (its hover look...)
    setState: (st) => { panelStore.set({ st }); send({ cmd: "previewState", state: st }); },
    setText: (text) => { if (S.selected) cmd({ cmd: "setText", path: S.selected.path, text }, "text"); },
    // position and layout (figma-sections.js)
    setRotation: (deg) => setRotation(deg),
    setGeom: (key, text) => {
        if (!S.selected) return;
        const n = Number(text);
        if (text.trim() === "" || !Number.isFinite(n)) return renderInspector(); // not a number: show the old value again
        const prop = { w: "width", h: "height", x: "left", y: "top" }[key];
        if (prop) setProp(prop, `${prop === "width" || prop === "height" ? Math.max(1, n) : Math.round(n)}px`);
        else cmd({ cmd: "setGeom", path: S.selected.path, [key]: n });
    },
    setProps: (props, value, group, clear) => { if (S.selected) setProps(props, value, group, clear); },
    freePosition: (on) => { if (S.selected) cmd({ cmd: "freePosition", path: S.selected.path, on }); },
    align: (mode) => send({ cmd: "align", mode }),
    group: () => { if (S.selected) send({ cmd: "group" }); },
    ungroup: () => { if (S.selected) send({ cmd: "ungroup" }); },
    autoLayout: () => { if (S.selected) send({ cmd: "autoLayout" }); },
    sizeItMyself: () => { if (S.selected) sizeItMyself(); },
    // the class-group controls (group-controls.js): the Tailwind extras
    applyValue: (key, value) => { if (S.selected) applyValue(key, value); },
    applyColor: (key, name, op, undoKey) => { if (S.selected) applyColor(key, name, op, undoKey); },
    togglePalette,
    customColor: (key, hex, done, input) => {
        if (!S.selected) return;
        applyColor(key, hex, undefined, liveKey(`c-${key}`));
        if (done) pickerClosed(input);
    },
    redraw: () => renderInspector(),
    // the property sections (prop-sections.js)
    setProp: (prop, value, css, key) => { if (S.selected) setProp(prop, value, css, key); }, // css: what to write when it goes to CSS (fit -> fit-content)
    setPropLive: (prop, hex) => { if (S.selected) setProp(prop, hex, undefined, liveKey(`p-${prop}`)); },
    setPropDone: (prop, hex, input) => { if (S.selected) setProp(prop, hex, undefined, liveKey(`p-${prop}`)); pickerClosed(input); },
    // one colour on several properties at once (a stroke's four sides), dragged in the picker as one undo step
    setPropsLive: (props, hex, group) => { if (S.selected) setProps(props, hex, group, [], undefined, liveKey(`ps-${group}`)); },
    setPropsDone: (props, hex, group, input) => { if (S.selected) setProps(props, hex, group, [], undefined, liveKey(`ps-${group}`)); pickerClosed(input); },
    resetProp: (prop) => { if (S.selected) setProp(prop, ""); },
    arrange: (kind) => { if (S.selected) arrange(kind); },
    toggleSection,
    /** Puts new markup inside the selected element (a hotspot into a 3D model). */
    // the free 3D models dialog (over the canvas, like the wireframes): a pick becomes the selected model's file
    openSamples: () => chooseModel(cmd),
    addChild: (make) => { if (S.selected) cmd({ cmd: "insert", path: S.selected.path, html: make(model.markup), position: "inside" }); },
    setAttr: (name, value) => { if (S.selected) cmd({ cmd: "setAttr", path: S.selected.path, name, value: value === "" ? null : value }, `attr-${name}`); },
    // the classes, inline CSS and attributes below the element's code (classes-section.js)
    addClasses: (text) => {
        if (!S.selected) return;
        const add = text.split(/\s+/).filter(Boolean);
        if (!add.length) return;
        const cur = S.selected.classes.split(/\s+/).filter(Boolean);
        setClassString([...cur, ...add.filter((c) => !cur.includes(c))].join(" "));
    },
    setClassesText: (text) => { if (S.selected) { S.selected.classes = text.trim(); cmd({ cmd: "setClasses", path: S.selected.path, value: S.selected.classes }, "classes"); } },
    setStyle: (css) => { if (S.selected) cmd({ cmd: "setAttr", path: S.selected.path, name: "style", value: css }); },
    setAttribute: (name, value) => { if (S.selected) cmd({ cmd: "setAttr", path: S.selected.path, name, value }); },
    pickImage: typeof host.pickImage === "function" ? () => host.pickImage() : null,
};
/**
 * The page panel's styling sections edit the page's body. They use the same actions as an element's sections, run with the body
 * standing in as the selection for that one call, so every property works the same way on the page (classes or CSS, at its source).
 */
const bodyActions = Object.fromEntries(Object.entries(panelActions).map(([k, f]) => [k, typeof f !== "function" ? f : (...a) => {
    if (S.selected || !S.pageBody) return undefined;
    S.selected = S.pageBody;
    try { return f(...a); } finally { S.selected = null; }
}]));
/** The page needs its motion script (scroll and click triggers) once: added to the design's scripts, saved and exported with it. */
function ensureMotionScript() {
    if (S.parsed && !hasMotionScript(S.parsed.scripts)) S.parsed.scripts.push({ src: "", type: "", defer: false, text: MOTION_SCRIPT });
}
/** The tree node at a path (from the layers), and ids for elements that have none (given in one go, never the same twice). */
function nodeAt(path) {
    let found = null;
    (function walk(n) { if (!n || found) return; if (n.path.join(".") === path.join(".")) found = n; else (n.children || []).forEach(walk); })(S.tree);
    return found;
}
function idsFor(paths) {
    const all = [];
    (function walk(n) { if (!n) return; all.push(n); (n.children || []).forEach(walk); })(S.tree);
    const taken = all.filter((n) => n.label && n.label.startsWith("#")).map((n) => n.label.slice(1));
    return paths.map((path) => {
        const node = all.find((n) => n.path.join(".") === path.join("."));
        if (!node) return "";
        if (node.label && node.label.startsWith("#")) return node.label.slice(1);
        const id = freshId(node.tag, taken);
        taken.push(id);
        cmd({ cmd: "setAttr", path, name: "id", value: id }, "setup");
        return id;
    });
}
/** The page needs its interactions script once: added to the design's scripts, saved and exported with it. */
function ensureInteractScript() {
    if (S.parsed && !hasInteractScript(S.parsed.scripts)) S.parsed.scripts.push({ src: "", type: "", defer: false, text: INTERACT_SCRIPT });
}
let partsBusy = false, publishBusy = false; // a switch of the canvas panel is being saved: a spinner stands in for it
let publishMsg = ""; // what the canvas panel says about the Publish switch after it is used
let partsMsg = ""; // what the canvas panel says about the Auto-create elements switch after it is used
/** Draws the panel. Every part is a component that keeps its own typed text, so it can be redrawn at any time, whatever has focus. */
export function renderInspector() {
    const presentation = document.documentElement.classList.contains("loom-presentation-mode");
    const rawUi = { ...panelStore.get(), frameW: curWidth(), presentation }; // the panel's state, and the frame's width (for the Screen chips)
    const ui = presentation && rawUi.tab !== "design" ? { ...rawUi, tab: "design" } : rawUi;
    const sel = S.selected && S.selected === S.pageBody ? null : S.selected; // drawn while a body action runs: still the page
    const elementCode = sel && ui.tab === "classes" ? sourceOf(sel.path) : null;
    const top = insp.scrollTop;
    if (S.canvasOnly && !presentation) { // nothing selected: the canvas's own panel
        renderPanel(insp, { canvas: { ...canvasLook(), frames: docs.size, picked: S.framesSel.length, project: data.project && data.project.name, partsOn: data.project && host.saveProjectSettings ? data.project.autoParts === true : null, partsMsg, partsBusy, publishBusy, publishOn: data.project && host.saveProjectSettings && typeof data.project.published === "boolean" ? data.project.published : null, publishMsg } }, panelActions, ui);
        insp.scrollTop = top;
        return;
    }
    const view = inspectorView(sel, sel ? null : pageInfo(), elementCode);
    if (view.page && S.pageBody) view.pageBody = { s: S.pageBody, actions: bodyActions };
    renderPanel(insp, view, panelActions, ui);
    insp.scrollTop = top;
}
// a change to the panel's own state (its tab, the breakpoint, an open section...) redraws it, once however many changed
let panelDrawQueued = false;

// ── The Code tab's element code (panel.js): the element's source, editable in place ──
/** The element at `path` as written in the design: its code with its lines' common indentation taken off, and that indentation. */
function sourceOf(path) {
    if (!path || !path.length) return null;
    const r = elementRange(model.markup, path);
    if (!r) return null;
    const lines = model.markup.slice(r.start, r.end).split("\n");
    const indents = lines.slice(1).filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0]);
    const indent = indents.length ? indents.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }) : "";
    return { source: [lines[0], ...lines.slice(1).map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l))].join("\n"), indent };
}
/**
 * Puts the code typed for the element at `path` in its place (one undo step), if it is exactly one element with matching
 * tags, and that element is still the one the code came from (`original`). Returns { ok, message }.
 */
function applyElementCode(path, code, indent, original) {
    const v = code.trim();
    if (v === original.trim()) return { ok: true };
    const now = sourceOf(path);
    if (!now || now.source !== original) return { ok: false, message: "That element changed since, so what you typed was not applied." };
    const bad = checkTags(v);
    if (bad) return { ok: false, message: `Not applied. Line ${bad.line}: ${bad.message}` };
    const tpl = document.createElement("template");
    tpl.innerHTML = v;
    const nodes = [...tpl.content.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim()));
    if (nodes.length !== 1 || nodes[0].nodeType !== 1) return { ok: false, message: "Not applied: the code must be exactly one element (wrap several in one)." };
    cmd({ cmd: "replaceOuter", path, html: v.split("\n").map((l, i) => (i && l ? indent + l : l)).join("\n") });
    return { ok: true };
}

function applyValue(key, value, undoKey = "") {
    if (!S.selected) return;
    const next = setGroup(S.selected.classes, key, value, variant());
    if (next === null) return renderInspector();
    if (next === S.selected.classes) return; // nothing to change (a class it doesn't have, taken off): no empty undo step
    S.selected.classes = next;
    if (onAll([key], next, variant(), undoKey)) return;
    cmd({ cmd: "setClasses", path: S.selected.path, value: next }, undoKey);
}

function applyColor(key, name, op, undoKey = "") {
    const o = op === undefined ? (val(S.selected, key).match(/\/(\d+)$/) || [])[1] || "" : op;
    const base = /^(#|rgb|hsl)/.test(name) ? `[${name.replace(/\s+/g, "_")}]` : name;
    applyValue(key, base ? base + (o && o !== "100" ? `/${o}` : "") : "", undoKey);
}

// ── Colour pickers apply as they are dragged ─────────────────────────────────
// Every pick, from opening a picker to closing it, is one undo step: a "live:" key (merged by commit without the time limit)
// that moves on once the picker closes. The picker field is blurred then, so the bar and panel show the final value.
let liveSession = 0;
export const liveKey = (field) => `live:${field}:${liveSession}`;
export const pickerClosed = (t) => { liveSession++; t.blur(); };

// ── Which breakpoint and state a class gets ──────────────────────────────────
// Only the ones picked in the panel (the Screen and State chips): with none picked, an edit changes the class that gives the
// value where it is (md:p-6 stays md:), and anything new is a plain class for every size, as a frontend developer writes it.
/** The variant picked in the panel ("md:hover:"), or "" for none. */
const picked = () => (panelStore.get().bp || panelStore.get().st ? variant() : "");
/**
 * A multiple selection: the same class change goes to every element selected, in one undo step. `groups` are the class groups the
 * edit touched and `next` the primary element's classes after it (where the new class is read from). True when it handled the edit.
 */
function onAll(groups, next, vp, key) {
    const s = S.selected;
    if (!s || !s.others || !s.others.length || next === null) return false;
    const ops = groups.filter((g) => GROUPS[g]).map((g) => { const r = getGroup(next, g, vp); return { re: GROUPS[g].re.source, token: r ? parseToken(r.token).base : "" }; });
    cmd({ cmd: "groupOn", paths: [s.path, ...s.others], ops, vp, key }, key);
    return true;
}
/** The same edit written with an arbitrary value (rounded-[8px]), for when the design's theme gives the scale class another size. */
function altFor(classes, group, css, vp, clear = []) {
    const m = /^(-?\d*\.?\d+)px$/.exec(css || "");
    if (!m || !GROUPS[group]) return null;
    const tv = `[${Number(m[1])}px]`, built = GROUPS[group].build(tv);
    if (!GROUPS[group].re.test(built)) return null;
    let c = classes;
    for (const k of clear) { const n = setGroup(c, k, "", vp); if (n !== null) c = n; }
    const next = setGroup(c, group, tv, vp);
    return next === null ? null : { classes: everySize(next, group), token: vp + built };
}
/** "All" clicked on purpose: edits are plain classes for every size, not the md:/xl: class that gives the value at this width. */
const allPlain = () => Boolean(panelStore.get().all) && !picked();
/** One value for every size: the breakpoint classes of the group (sm:opacity-50, md:p-6) come off, so the plain one is what shows at every width. States (hover:) stay. */
const everySize = (classes, group) => (!allPlain() || classes === null ? classes : classes.split(/\s+/).filter((t) => {
    const v = parseToken(t).variant.split(":").filter(Boolean);
    return !(v.length && v.every((x) => BREAKPOINT_WIDTH[x] !== undefined) && GROUPS[group].re.test(parseToken(t).base));
}).join(" "));

/**
 * A property edited in the panel is written where its value comes from: a Tailwind class is replaced (at the same md: / hover:
 * variant), an inline style or the design's own CSS gets an inline style. A property nothing sets yet becomes a Tailwind class,
 * unless the element is styled only by its design's CSS. The frame checks the result and falls back to CSS when a class can't win.
 */
/**
 * The outline shorthand ("2px solid blue-500", "3px dashed #f00", "none") as the classes that make it on a Tailwind element:
 * outline (style), outline-2 (width), outline-blue-500 (colour). Returns false when the value is not one it can read.
 */
function setOutline(v, key) {
    const s = S.selected, vp = picked();
    let classes = s.classes;
    const put = (g, tv) => { const n = setGroup(classes, g, tv, vp); if (n !== null) classes = n; };
    if (v === "" || v === "none") { ["outlineStyle", "outlineW", "outlineColor"].forEach((g) => put(g, "")); }
    else {
        let width = null, style = "solid", color = null;
        for (const t of v.replace(/\s*,\s*/g, ",").match(/(?:rgba?|hsla?)\([^)]*\)|\S+/g) || []) {
            if (/^\d*\.?\d+(px)?$/.test(t)) width = parseFloat(t);
            else if (/^(solid|dashed|dotted|double)$/.test(t)) style = t;
            else color = t;
        }
        if (width === null && !color && style === "solid" && !/solid/.test(v)) return false;
        const wv = width === null ? "2" : [0, 1, 2, 4, 8].includes(width) ? String(width) : `[${width}px]`;
        put("outlineStyle", style === "solid" ? "outline" : `outline-${style}`);
        put("outlineW", wv);
        if (color) put("outlineColor", /^(#|rgb|hsl)/.test(color) ? color : color);
    }
    if (classes === s.classes) return true;
    s.classes = classes;
    cmd({ cmd: "setClasses", path: s.path, value: classes }, key);
    return true;
}

export function setProp(prop, raw, cssOverride, key) {
    if (!S.selected) return;
    if (prop === "outline" && modeFor(S.selected) === "tailwind" && setOutline(String(raw ?? "").trim(), key)) return;
    const s = S.selected, src = srcOf(s, prop), v = String(raw ?? "").trim();
    const group = groupOf(prop);
    const onTw = src.source === "tailwind";
    const winning = onTw ? variantOf(src.token) : "";
    // a breakpoint or state picked in the panel is where the edit goes; else the md:/xl: class that gives the value, where it is
    const vp = picked() || (allPlain() ? "" : winning);
    const send = (m) => cmd({ cmd: "setProp", path: s.path, prop, key, ...m }, key);
    if (v === "") {
        // the exact class that gives the value comes off (px-4 for padding-left), at the picked breakpoint / state if one is picked
        let tok = picked() || allPlain() ? tokenFor(s.classes, prop, vp) : onTw ? { token: src.token } : null;
        if (!tok || !tok.token) tok = tokenFor(s.classes, prop, vp); // a property whose source isn't found by its name (rotate) still has its class
        if (tok && tok.token) { const next = s.classes.split(/\s+/).filter((t) => t && t !== tok.token).join(" "); s.classes = next; if (group && onAll([group], next, vp, key)) return; return send({ route: "tw", classes: next }); }
        if (src.source === "inline") return send({ route: "css", css: null });
        return renderInspector();
    }
    // "500" means 500px, except on a row showing a Tailwind value (64 from w-64), where a bare number is Tailwind's scale
    const scale = onTw && twShown(prop, src.token) !== null && hasScale(group);
    const candidate = scale && /^-?\d*\.?\d+$/.test(v) ? v : normalizeValue(prop, v);
    const css = cssOverride !== undefined ? cssOverride : CSS.supports(prop, candidate) ? candidate : null;
    const tv = group ? twValue(prop, v, scale) : null;
    let token = null;
    if (tv !== null) { const built = GROUPS[group].build(tv); if (GROUPS[group].re.test(built)) token = built; }
    // a md: or hover: value can only be a class (a style attribute has no breakpoints or states)
    const toTw = Boolean(picked()) || onTw || src.source === "tie" || (src.source !== "inline" && src.source !== "design" && modeFor(s) === "tailwind");
    if (toTw && token) {
        const next = everySize(setGroup(s.classes, group, tv, vp), group);
        const alt = /\[/.test(token) ? null : altFor(s.classes, group, css, vp);
        // kept here at once, so an edit sent right after this one (a line style, then a width) builds on it
        if (next !== null) { s.classes = next; if (onAll([group], next, vp, key)) return; return send({ route: "tw", classes: next, token: vp + token, css, alt }); }
    }
    if (css === null && !token) return renderInspector(); // neither valid CSS nor a Tailwind value: put the old value back
    send({ route: "css", css, token }); // a Tailwind value on a CSS row (red-500): the frame measures what it means
}

/**
 * One value for several properties at once (all four paddings, the two sides of padding-h, every border width or corner), written
 * like setProp: as the `group` class when they are Tailwind's or unset on a Tailwind element (clearing the per-side classes in
 * `clear`, which would otherwise win), and as inline CSS on every one of them when any comes from CSS.
 */
export function setProps(props, raw, group, clear = [], cssOverride, key) {
    if (!S.selected) return;
    const s = S.selected, srcs = props.map((p) => srcOf(s, p));
    const v = String(raw ?? "").trim();
    const px = /^-?\d*\.?\d+(px)?$/.test(v);
    const n = parseFloat(v);
    const css = cssOverride !== undefined ? cssOverride : px ? `${n}px` : CSS.supports(props[0], v) ? v : null;
    const own = srcs.find((x) => x.source === "tailwind");
    const vp = picked() || (allPlain() ? "" : (own && variantOf(own.token)) || "");
    const fromCss = srcs.some((x) => x.source === "inline" || x.source === "design");
    const tv = group ? (px ? fromPx(group, n) : twValue(props[0], v, false) ?? v) : null;
    let token = null;
    if (tv !== null) { const built = GROUPS[group].build(tv); if (GROUPS[group].re.test(built)) token = built; }
    if ((!fromCss || picked()) && token && (own || picked() || modeFor(s) === "tailwind")) {
        let classes = s.classes;
        for (const k of clear) { const next = setGroup(classes, k, "", vp); if (next !== null) classes = next; }
        const next = everySize(setGroup(classes, group, tv, vp), group);
        const alt = /\[/.test(token) ? null : altFor(s.classes, group, css, vp, clear);
        if (next !== null) { s.classes = next; if (onAll([...clear, group], next, vp, key)) return; return cmd({ cmd: "setProp", path: s.path, props, route: "tw", classes: next, token: vp + token, css, alt, key }, key); }
    }
    cmd({ cmd: "setProp", path: s.path, props, route: "css", css, token, key }, key);
}

/**
 * A drag, resize or new shape has ended and its pixels are inline. Each value becomes a Tailwind class (at its own md: / hover:
 * variant if a class set it before) when the element is Tailwind's: made here, or the value came from a class, or nothing set it
 * on an element that uses Tailwind. A value that came from CSS stays CSS, and so does everything on an element styled only by its
 * design's CSS. The frame puts the classes on, checks them and saves the result as one undo step (agent.js applyGesture).
 */
export function convertGesture(items) {
    const blocked = items.find((it) => it.blocked);
    if (blocked) flashHint(`This element's ${blocked.blocked} is set by its flex layout. Use "Size it myself" in the panel to size it by hand.`);
    const out = compileGesture(items, scopeMode());
    send({ cmd: "applyGesture", items: out.map(({ path, classes, tokens, cleared }) => ({ path, classes, tokens, cleared })) });
    offerScope(items, out, compileGesture);
}
/**
 * The gesture as classes for a scope (core/intent.js): written for the device being edited (Mobile plain, Tablet md:, Desktop lg:)
 * unless a Screen chip or a state was picked in the panel, which says where. A bar over the canvas offers the other scopes.
 */
function compileGesture(items, mode) {
    const ui = panelStore.get();
    return compileItems(items, { tw: (it) => modeFor({ classes: it.classes }) === "tailwind", width: curWidth(), mode, picked: ui.bp, state: ui.st });
}

/** A flex child that grows to fill its row: stop flex from sizing it (flex-none, or flex: none in CSS), so a width or height set on it applies. */
function sizeItMyself() {
    if (!S.selected) return;
    if (modeFor(S.selected) !== "tailwind") return cmd({ cmd: "setStyleProps", path: S.selected.path, props: { flex: "none" } });
    let classes = setGroup(S.selected.classes, "grow", "", variant()) ?? S.selected.classes;
    classes = setGroup(classes, "flexNum", "flex-none", variant()) ?? classes;
    setClassString(classes);
}
/** A short note in the hint under the canvas, back to the usual text after a few seconds. */
let hintTimer = 0;
function flashHint(text) {
    const h = $("canvasHint");
    clearTimeout(hintTimer);
    h.textContent = text;
    hintTimer = setTimeout(() => { h.textContent = S.mode === "edit" ? "Click to select. Double-click text to edit it. Alt-drag to place freely. Scroll to pan, Ctrl/Cmd + scroll to zoom." : h.textContent; }, 4000);
}

/**
 * Row / Column / Grid for a box whose children are stacked in the flow, in one undo step: Tailwind classes (flex, flex-col,
 * grid grid-cols-N, gap-*) unless its display comes from CSS or it is a CSS-only element, then the same as inline CSS. The gap
 * keeps the children's current spacing (agent.js arrangeOf).
 */
function arrange(kind) {
    const a = S.selected && S.selected.arrange;
    if (!a) return;
    const gap = kind === "row" ? a.rowGap : a.colGap;
    const cols = Math.min(a.count, 3);
    const src = srcOf(S.selected, "display").source;
    if (src === "inline" || src === "design" || modeFor(S.selected) !== "tailwind") {
        return cmd({ cmd: "setStyleProps", path: S.selected.path, props: {
            display: kind === "grid" ? "grid" : "flex",
            "flex-direction": kind === "col" ? "column" : null,
            "grid-template-columns": kind === "grid" ? `repeat(${cols}, minmax(0, 1fr))` : null,
            gap: kind === "grid" ? `${a.colGap}px ${a.rowGap}px` : `${gap}px`, // row-gap column-gap
        } });
    }
    let c = S.selected.classes;
    const set = (k, v) => { const next = setGroup(c, k, v, ""); if (next !== null) c = next; };
    set("display", kind === "grid" ? "grid" : "flex");
    set("flexDir", kind === "col" ? "flex-col" : "");
    set("gridCols", kind === "grid" ? String(cols) : "");
    // a grid's columns get the spacing as gap-x; down the columns the children's own margins still space them (gap-y)
    if (kind === "grid") { set("gap", ""); set("gapX", a.rowGap ? fromPx("gapX", a.rowGap) : ""); set("gapY", a.colGap ? fromPx("gapY", a.colGap) : ""); } else set("gap", gap ? fromPx("gap", gap) : "");
    setClassString(c);
}

/** The turn of the selected element, in degrees: a class (rotate-45, rotate-[15deg]) where it is Tailwind's, a rotate style otherwise; 0 takes it off. */
export function setRotation(deg) {
    if (!S.selected) return;
    const n = Math.round(Number(deg) * 10) / 10;
    if (!Number.isFinite(n)) return renderInspector();
    setProp("rotate", n % 360 === 0 ? "" : `${n}deg`);
}

export function setDevice(w, opts) {
    // a preset is a whole size: its width, with the height following the content (a hand-set height belongs to Custom)
    setFrameSize({ w, h: null }, opts);
    if (S.mode === "preview") loadFrame();
}

const setClassString = (next) => { S.selected.classes = next; cmd({ cmd: "setClasses", path: S.selected.path, value: next }); };

// ── Ask AI about the selected element (the AI tab) ───────────────────────────
/** Changes the element at `path` (whose code is `outer`) as asked. Returns { ok, message? } for the AI tab to show. */
async function askAI(path, outer, prompt) {
    try {
        const html = await host.generate({
            prompt: `${prompt}\n\nReturn ONLY the full modified HTML of this single element, keeping the same root tag. No explanation and no code fences.`,
            currentHtml: outer,
            useLibrary: false,
        });
        if (!html.startsWith("<")) throw new Error("The AI didn't return HTML. Try rephrasing.");
        cmd({ cmd: "replaceOuter", path, html });
        return { ok: true };
    } catch (err) {
        return { ok: false, message: err.message };
    }
}

/** Registers this part's listeners and does its first draw (called once, in order, by editor.js). */
export function init() {
    panelStore.subscribe(() => {
        if (panelDrawQueued) return;
        panelDrawQueued = true;
        queueMicrotask(() => { panelDrawQueued = false; renderInspector(); });
    });
}
