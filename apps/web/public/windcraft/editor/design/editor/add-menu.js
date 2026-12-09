import { host } from "../host.js";
import { config } from "../config.js";
import { loomT } from "../../loom-i18n.js";
import { parseComponentSource } from "../../playground/component-source.js";
import { $, S, data, esc, model } from "./base.js";
import { cmd } from "./frame-messages.js";
import { assemble, commit, loadFrame, updateChrome } from "./docs.js";
import { renderInspector } from "./inspector.js";
import { modelMarkup, storyMarkup } from "../../../core/model3d.js";
import { anyDirty, boardPayload, docs, extrasOf, pinBoard, remapKey, saveBoard } from "./designs.js";

// ── Add menu: build from blocks ──────────────────────────────────────────────
const BLOCKS = [
    ["Section", '<section class="p-10"><h2 class="text-2xl font-bold">Section title</h2><p class="mt-2 text-gray-600">Describe this section.</p></section>'],
    ["Container", '<div class="mx-auto max-w-5xl p-6"></div>'],
    ["Columns (2)", '<div class="grid grid-cols-1 gap-6 md:grid-cols-2"><div class="p-6">Column one</div><div class="p-6">Column two</div></div>'],
    ["Heading", '<h2 class="text-3xl font-bold">Heading</h2>'],
    ["Text", '<p class="text-gray-600">Write something here.</p>'],
    ["Button", '<a href="#" class="inline-block rounded-md bg-black px-5 py-2.5 text-sm font-medium text-white">Button</a>'],
    ["Image", '<img src="https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=800&q=60" alt="Image" class="rounded-lg">'],
    ["3D model", modelMarkup({ controls: true, shadow: true }, "block h-80 w-full rounded-lg bg-neutral-100")], // no effect is on to begin with: they are chosen in its Effects menu
    ["3D scroll story", storyMarkup()],
    ["Card", '<div class="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"><h3 class="font-semibold">Card title</h3><p class="mt-1 text-sm text-gray-600">Card text.</p></div>'],
    ["Input", '<input type="text" placeholder="Type here" class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm">'],
];
const PPT_BLOCKS = [
    ["Main heading", () => `<h2 style="margin:0;font-size:44px;font-weight:700;line-height:1.2;color:#0f172a;">${loomT("输入页面主标题", "Enter slide heading")}</h2>`],
    ["Body paragraph", () => `<p style="margin:0;font-size:20px;line-height:1.65;color:#475569;">${loomT("在这里输入核心观点或补充说明。", "Enter your key point or supporting details here.")}</p>`],
    ["Bullet list", () => `<ul style="margin:0;padding-left:24px;font-size:20px;line-height:1.75;color:#334155;"><li>${loomT("关键要点一", "Key point one")}</li><li>${loomT("关键要点二", "Key point two")}</li><li>${loomT("关键要点三", "Key point three")}</li></ul>`],
    ["Local image…", "__PICK_IMAGE__"],
    ["Placeholder image", () => `<img src="https://images.unsplash.com/photo-1557683316-973673baf926?auto=format&fit=crop&w=960&q=80" alt="${loomT("配图", "Slide image")}" style="display:block;width:420px;height:260px;object-fit:cover;border-radius:16px;" />`],
    ["Content card", () => `<div style="padding:24px 28px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:22px;font-weight:600;color:#0f172a;">${loomT("卡片标题", "Card title")}</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">${loomT("简要阐述这部分内容的核心结论。", "Summarize the core takeaway for this section.")}</p></div>`],
    ["Metric card", () => `<div style="padding:24px 28px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><div style="font-size:44px;font-weight:700;line-height:1.1;color:#0f172a;">98.6%</div><div style="margin-top:8px;font-size:15px;color:#64748b;">${loomT("核心指标说明", "Key metric description")}</div></div>`],
    ["Two columns", () => `<div style="display:flex;gap:24px;width:100%;"><div style="flex:1;padding:24px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#0f172a;">${loomT("左侧栏", "Left column")}</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">${loomT("填写第一栏内容。", "Add content for the first column.")}</p></div><div style="flex:1;padding:24px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0;"><h3 style="margin:0 0 8px;font-size:20px;font-weight:600;color:#0f172a;">${loomT("右侧栏", "Right column")}</h3><p style="margin:0;font-size:16px;line-height:1.6;color:#475569;">${loomT("填写第二栏内容。", "Add content for the second column.")}</p></div></div>`],
    ["Divider", '<hr style="border:0;border-top:1px solid #cbd5e1;width:100%;margin:16px 0;" />'],
];
const CONTAINERS = new Set(["body", "div", "section", "header", "footer", "main", "nav", "ul", "ol", "form", "article", "aside"]);
export function addToEmpty(html) {
    model.markup = html;
    commit(html);
    loadFrame();
}

// ── An empty page: draft it with AI (the Page panel's Generate) ──────────────
/** Drafts the whole (empty) page from a description. Returns { ok, message? } for the page panel to show. */
export async function draftPage(prompt) {
    try {
        const html = await host.generate({ prompt, useLibrary: true });
        if (!html.startsWith("<")) throw new Error("The AI didn't return HTML. Try rephrasing.");
        S.parsed = parseComponentSource(html);
        commit(S.parsed.markup);
        loadFrame();
        if (!data.title) data.title = prompt.slice(0, 60);
        updateChrome();
        renderInspector();
        return { ok: true };
    } catch (err) {
        return { ok: false, message: err.message };
    }
}

// ── Details dialog: name, category, tags, visibility ─────────────────────────
const dlg = $("detailsDlg");

function fillProjects() {
    const cur = data.project ? data.project.id : "";
    $("dProject").innerHTML = `<option value="" disabled>Choose a project</option>` + (data.projects || []).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("") + `<option value="__new__">New project...</option>`;
    const first = (data.projects || [])[0];
    $("dProject").value = cur || (first ? first.id : ""); // every design belongs to a project
}

/** What the details dialog shows now: the design's name, category, tags... (also what the app's own details form starts from). */
export const detailsOf = () => ({
    title: data.title || "", category: data.category || "", description: data.description || "", tags: (data.tags || []).join(", "),
    isPublished: data.isPublished, useAsReference: data.useAsReference !== false, project: data.project ? data.project.id : "", isNew: S.isNew,
});

/** The two switches in the details: Type (on: a page, off: a component) and Visibility (on: public in the gallery, off: private). */
const KIND_HINT = { page: "A screen of your project: Preview plays it, and its elements (header, hero, footer…) are found automatically.", component: "A reusable piece you keep to use in other frames." };
function setKind(kind) {
    const sw = $("dKind");
    sw.dataset.value = kind;
    sw.setAttribute("aria-checked", String(kind === "page"));
    $("dKindLabel").textContent = kind === "page" ? "This is a page" : "This is a component";
    $("dKindHint").textContent = KIND_HINT[kind];
}
function setVisible(on) {
    const sw = $("dVis");
    sw.dataset.value = String(on);
    sw.setAttribute("aria-checked", String(on));
    $("dVisHint").textContent = on ? "Anyone can find it in the gallery." : "Only you can see it.";
}

export function openDetails() {
    if (S.mode !== "edit") return; // Interact uses the page as it is: name, category and the rest are not changed there
    if (config.hooks.details) return config.hooks.details(detailsOf()); // the app shows its own form and answers with saveDetails()
    fillProjects();
    $("dTitle").value = data.title || "";
    $("dCategory").value = data.category || "";
    const cur = docs.get(S.curKey);
    setKind(cur && cur.kind === "component" ? "component" : "page"); // what the design is now (a design made on the canvas is a page)
    $("dDesc").value = data.description || "";
    $("dTags").value = (data.tags || []).join(", ");
    setVisible(Boolean(data.isPublished)); // private unless it was made public
    $("dRef").checked = data.useAsReference !== false;
    const credit = $("dSources"), src = data.sources || [];
    credit.classList.toggle("hidden", !src.length);
    credit.textContent = src.length ? `Contains designs from the gallery: ${src.map((x) => `${x.title} by ${x.author}`).join(", ")}.` : "";
    $("dDesc").required = false; // optional: it defaults to the name
    $("detailsTitle").textContent = S.isNew ? "Name and save your component" : "Component details";
    $("detailsSave").textContent = S.isNew ? "Create component" : "Save details";
    $("detailsError").classList.add("hidden");
    dlg.showModal();
}

/** A gallery design was put into this one: its source is kept with the design (shown in the details, not in the code). */
export function addSource(from) {
    if (!from || !from.id) return;
    const list = data.sources || (data.sources = []);
    if (list.some((x) => x.id === from.id)) return;
    list.push({ id: from.id, title: from.title, author: from.author });
    if (!S.isNew && data.id && typeof host.updateComponent === "function") host.updateComponent(data.id, { sources: list }).catch(() => {}); // kept with the design; a failure here is not worth interrupting the work
}

/** Saves the design's details (and, the first time, the design itself). Rejects with the reason when it can't. */
export async function saveDetails(fields) {
    const fromDraft = S.isNew && S.draftKey && S.draftKey === S.curKey; // a design opened from a Figma draft: its Figma data moves to the new page
    const saved = S.isNew ? await host.createComponent({ ...fields, htmlCode: assemble(), sources: data.sources || [], ...(fromDraft ? { draftId: data.draftId } : {}) }) : await host.updateComponent(data.id, fields);
    const movedProject = (data.project ? data.project.id : "") !== (fields.project || "");
    if (fields.kind) { const d = docs.get(S.curKey); if (d) d.kind = fields.kind; }
    if (movedProject) data.project = (data.projects || []).find((p) => p.id === fields.project) || null; // (the same project keeps what it carries: whether all its frames are in the gallery)
    if (data.project && String(fields.isPublished) !== "true") data.project.published = false;
    Object.assign(data, { title: fields.title, category: fields.category, description: fields.description, tags: String(fields.tags || "").split(",").map((t) => t.trim()).filter(Boolean), isPublished: String(fields.isPublished) === "true", useAsReference: fields.useAsReference !== false && fields.useAsReference !== "false" });
    if (S.isNew) {
        data.id = saved._id;
        data.version = saved.version || 1;
        S.isNew = false;
        S.savedMarkup = model.markup;
        host.showDesign(data.id);
        const d = docs.get(S.curKey);
        d.savedExtras = extrasOf(S.parsed);
        if (data.project) pinBoard(S.curKey, false);
        if (d.board && data.project) saveBoard([boardPayload([data.id, d.board])]);
        remapKey(S.curKey, data.id);
        if (fromDraft) { S.draftKey = null; if (saved.figmaSource) document.dispatchEvent(new CustomEvent("figma-source-ready", { detail: { info: saved.figmaSource, id: data.id } })); }
    }
    updateChrome();
    // the plane belongs to a project, so a design that moved to another one reloads onto that project's plane
    if (movedProject && !anyDirty()) host.openDesign(data.id);
    return data;
}

/** Registers this part's listeners and does its first draw (called once, in order, by editor.js). */
export function init() {
    const isPpt = document.documentElement.classList.contains("loom-presentation-mode");
    const activeBlocks = isPpt ? PPT_BLOCKS : BLOCKS;
    $("addMenu").innerHTML = activeBlocks.map(([name], i) => `<button type="button" data-block="${i}" class="block w-full rounded px-3 py-1.5 text-left text-xs hover:bg-neutral-100">${name}</button>`).join("");
    $("addBtn").addEventListener("click", (e) => { e.stopPropagation(); $("addMenu").classList.toggle("hidden"); });
    document.addEventListener("click", () => $("addMenu").classList.add("hidden"));
    // puts a block on the page: the whole page when it is empty, else inside the selected container (or after the selected element)
    const insertBlock = (html) => {
        if (model.markup.trim() === "" || !S.selected) {
            if (model.markup.trim() === "") { if (html.includes("data-wc-view")) S.storyNext = true; addToEmpty(html); return; } // a 3D scroll story: its Motion strip opens once the page is in
            if (isPpt && S.tree && S.tree.children && S.tree.children[0]) {
                return cmd({ cmd: "insert", path: S.tree.children[0].path, html, position: "inside" });
            }
            return cmd({ cmd: "insert", path: [], html, position: "inside" });
        }
        cmd({ cmd: "insert", path: S.selected.path, html, position: CONTAINERS.has(S.selected.tag) ? "inside" : "after" });
    };
    $("addMenu").addEventListener("click", (e) => {
        const b = e.target.closest("[data-block]");
        if (!b) return;
        const rawHtml = activeBlocks[Number(b.dataset.block)][1];
        const html = typeof rawHtml === "function" ? rawHtml() : rawHtml;
        if (html === "__PICK_IMAGE__") {
            $("addMenu").classList.add("hidden");
            if (typeof host.pickImage === "function") {
                void host.pickImage().then((url) => {
                    if (!url) return;
                    const safeUrl = String(url).replace(/"/g, "&quot;");
                    insertBlock(`<img src="${safeUrl}" alt="${loomT("配图", "Slide image")}" style="display:block;width:440px;height:280px;object-fit:cover;border-radius:16px;" />`);
                });
            }
            return;
        }
        insertBlock(html);
    });
$("dCategory").innerHTML += (data.categories || []).map((g) => `<optgroup label="${esc(g.group)}">${g.items.map((i) => `<option value="${i.slug}">${esc(i.name)}</option>`).join("")}</optgroup>`).join("");
    $("dProject").addEventListener("change", async (e) => {
        if (e.target.value !== "__new__") return;
        const name = prompt("Project name");
        if (!name || !name.trim()) { fillProjects(); return; }
        let project;
        try { project = await host.createProject(name); } catch (err) { alert(err.message || "Could not create the project"); return fillProjects(); }
        (data.projects ||= []).push(project);
        fillProjects();
        $("dProject").value = project.id;
    });
    $("dKind").addEventListener("click", () => setKind($("dKind").dataset.value === "page" ? "component" : "page"));
    $("dVis").addEventListener("click", () => setVisible($("dVis").dataset.value !== "true"));
    $("detailsBtn").addEventListener("click", openDetails);
    $("detailsCancel").addEventListener("click", () => dlg.close());

    $("detailsForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fields = { title: $("dTitle").value.trim(), category: $("dCategory").value, description: $("dDesc").value.trim(), tags: $("dTags").value, isPublished: $("dVis").dataset.value, useAsReference: $("dRef").checked, project: $("dProject").value, kind: $("dKind").dataset.value };
        if (!fields.description) fields.description = fields.title;
        if (!fields.title || !fields.category || !fields.description) return;
        const err = $("detailsError");
        $("detailsSave").disabled = true;
        try {
            await saveDetails(fields);
            dlg.close();
        } catch (error) {
            err.textContent = error.message || "Could not save";
            err.classList.remove("hidden");
        } finally {
            $("detailsSave").disabled = false;
        }
    });
}
