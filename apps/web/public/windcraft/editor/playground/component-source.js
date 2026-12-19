import { themeHead } from "../../core/theme.js";
import {
    extractExternalCssImportLinks,
    isExternalLinkTag,
    resolveLocalTailwindSrc,
    stripExternalCssImports,
    tailwindTag,
    toNonBlockingLinkTag,
    WEBGL_PREMULTIPLIED_ALPHA_GUARD_SCRIPT,
} from "../../core/config-file.js";
import { INTERACT_MARK, INTERACT_SCRIPT } from "../../core/interactions.js";
import { MOTION_MARK, MOTION_SCRIPT } from "../../core/animation-triggers.js";
import { MODEL_MARK, MODEL_SCRIPT, withModelScript } from "../../core/model3d.js";
const TAILWIND_RE = /tailwindcss|@tailwindcss\/browser/i;

const isTailwindScript = (s) => s.src && TAILWIND_RE.test(s.src);

const VIEWPORT_WIDTH_RE = /(?:^|[\s,;])width\s*=\s*(\d{3,4})(?:\.\d+)?(?=$|[\s,;])/i;
const INLINE_WIDTH_PX_RE = /(?:^|;)\s*width\s*:\s*(\d{3,4}(?:\.\d+)?)\s*px\b/i;
const FIXED_ROOT_SELECTOR_RE = /^(?:body(?:\[[^\]]*\])?|\.figma-(?:canvas|official))$/i;

function clampIntrinsicWidth(value) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 320 && n <= 8000 ? Math.round(n) : null;
}

/** Extracts top-level CSS rules (ignoring @media / @supports / @keyframes blocks) to find fixed artboard widths. */
function detectCssIntrinsicWidth(cssText) {
    const clean = String(cssText || "").replace(/\/\*[\s\S]*?\*\//g, "");
    let i = 0;
    const len = clean.length;
    while (i < len) {
        while (i < len && /\s/.test(clean[i])) i++;
        if (i >= len) break;
        const brace = clean.indexOf("{", i);
        const semi = clean.indexOf(";", i);
        if (brace < 0) break;
        if (semi >= 0 && semi < brace) {
            i = semi + 1;
            continue;
        }
        const header = clean.slice(i, brace).trim();
        let depth = 1;
        let j = brace + 1;
        while (j < len && depth > 0) {
            if (clean[j] === "{") depth++;
            else if (clean[j] === "}") depth--;
            j++;
        }
        const body = clean.slice(brace + 1, Math.max(brace + 1, j - 1));
        i = j;
        if (!header || header.startsWith("@")) continue;
        const selectors = header.split(",").map((s) => s.trim());
        if (selectors.some((sel) => FIXED_ROOT_SELECTOR_RE.test(sel))) {
            const match = INLINE_WIDTH_PX_RE.exec(body);
            const width = match ? clampIntrinsicWidth(match[1]) : null;
            if (width) return width;
        }
    }
    return null;
}

/**
 * Detects whether a document declares an intrinsic fixed design width (e.g. Figma exports with
 * `<meta name="viewport" content="width=1440">` or `body { width: 1440px }`), returning null for
 * responsive pages so desktop full-bleed behavior stays intact.
 */
export function detectIntrinsicWidth(dom, styles, bodyAttrs) {
    const vpMeta = dom.querySelector('meta[name="viewport" i]');
    if (vpMeta) {
        const vpMatch = VIEWPORT_WIDTH_RE.exec(vpMeta.getAttribute("content") || "");
        const vpWidth = vpMatch ? clampIntrinsicWidth(vpMatch[1]) : null;
        if (vpWidth) return vpWidth;
    }
    if (bodyAttrs && typeof bodyAttrs.style === "string") {
        const bodyMatch = INLINE_WIDTH_PX_RE.exec(bodyAttrs.style);
        const bodyWidth = bodyMatch ? clampIntrinsicWidth(bodyMatch[1]) : null;
        if (bodyWidth) return bodyWidth;
    }
    for (const s of styles || []) {
        const cssWidth = detectCssIntrinsicWidth(s && s.text);
        if (cssWidth) return cssWidth;
    }
    const visibleRoots = Array.from(dom.body.children).filter(
        (el) => !/^(SCRIPT|STYLE|LINK|META|TITLE)$/i.test(el.tagName),
    );
    if (visibleRoots.length === 1) {
        const rootStyle = visibleRoots[0].getAttribute("style") || "";
        const rootMatch = INLINE_WIDTH_PX_RE.exec(rootStyle);
        const rootWidth = rootMatch ? clampIntrinsicWidth(rootMatch[1]) : null;
        if (rootWidth && rootWidth >= 900) return rootWidth;
    }
    return null;
}

/**
 * Splits whatever the user pasted (fragment, full document, with <style>,
 * <link>, <script>, body attributes) into separately usable parts.
 */
export function parseComponentSource(code) {
    const hasHtmlTag = /<html[\s>]/i.test(code || "");
    const hasBodyTag = /<body[\s>]/i.test(code || "");
    // A fragment (no <html>, <head> or <body>) is parsed as what the body holds: parsed as a whole document, a comment before the
    // first element (<!-- component --> on a copied snippet) would go before <html> and be lost from the code.
    const fragment = !/<(?:html|head|body)[\s>]/i.test(code || "") && !/^\s*<!doctype/i.test(code || "");
    const dom = new DOMParser().parseFromString(fragment ? `<body>${code || ""}` : code || "", "text/html");
    const htmlAttrs = {};
    if (hasHtmlTag && dom.documentElement) {
        Array.from(dom.documentElement.attributes).forEach((a) => (htmlAttrs[a.name] = a.value));
    }
    const bodyAttrs = {};
    if (hasBodyTag) {
        Array.from(dom.body.attributes).forEach((a) => (bodyAttrs[a.name] = a.value));
    }
    const rawStyles = Array.from(dom.querySelectorAll("style")).map((el) => ({
        type: el.getAttribute("type") || "",
        text: el.textContent,
    }));
    const intrinsicWidth = detectIntrinsicWidth(dom, rawStyles, bodyAttrs);
    // what a document parse would have moved into <head> (and so out of the markup) stays out of it, as before
    if (fragment) dom.body.querySelectorAll(":scope > meta, :scope > title, :scope > base").forEach((el) => el.remove());

    const styles = [];
    const links = [];
    const scripts = [];

    dom.querySelectorAll("style").forEach((el) => {
        styles.push({ type: el.getAttribute("type") || "", text: el.textContent });
        el.remove();
    });

    dom.querySelectorAll("link").forEach((el) => {
        const rel = (el.getAttribute("rel") || "").toLowerCase();
        if (rel === "stylesheet" || rel === "preconnect" || rel === "preload") {
            links.push(el.outerHTML);
        }
        el.remove();
    });

    dom.querySelectorAll("script").forEach((el) => {
        const src = el.getAttribute("src") || "";
        // the editor's own scripts (interactions, animation triggers) are copies saved inside the page: whichever version a page has, it gets the current one
        const mine = !src && [[INTERACT_MARK, INTERACT_SCRIPT], [MOTION_MARK, MOTION_SCRIPT], [MODEL_MARK, MODEL_SCRIPT]].find(([mark]) => el.textContent.trimStart().startsWith(mark)); // (at the start: a mark inside a script someone wrote is only a comment)
        scripts.push({
            src,
            type: el.getAttribute("type") || "",
            defer: el.hasAttribute("defer"),
            text: mine ? mine[1] : el.textContent,
        });
        el.remove();
    });

    return {
        markup: dom.body.innerHTML.trim(),
        styles,
        links,
        scripts,
        htmlAttrs,
        bodyAttrs,
        intrinsicWidth,
        hasTailwindScript: scripts.some(isTailwindScript),
        hasCss: styles.length > 0 || links.length > 0,
        hasJs: scripts.some((s) => !isTailwindScript(s)),
    };
}

/**
 * Content sized by the screen (min-h-screen, h-screen, 100vh...) in a frame that follows its content's height: the frame is the
 * screen, so it is as tall as the content, which is as tall as the frame... Two of them (or one plus a header) grow without end.
 * Where a frame follows its content (the editor's canvas), a screen is the device's for that width instead (as the wireframe tiles
 * and the Interact tool show it): 800 tall on a desktop, 1024 on a tablet, 844 on a phone.
 */
export const screenHeightFor = (w) => (w >= 1024 ? 900 : w >= 768 ? 1024 : 844);
const SCREEN_SIZED = ["h-screen", "min-h-screen", "max-h-screen", "h-dvh", "min-h-dvh", "max-h-dvh", "h-svh", "min-h-svh", "max-h-svh", "h-lvh", "min-h-lvh", "max-h-lvh", "h-[100vh]", "min-h-[100vh]", "h-[100dvh]", "min-h-[100dvh]"];
export function screenHeightCss(px) {
    return SCREEN_SIZED.map((c) => `.${c.replace(/[[\]]/g, "\\$&")}{${c.startsWith("min-") ? "min-height" : c.startsWith("max-") ? "max-height" : "height"}:${px}px !important}`).join("");
}

const escapeAttr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const escapeScript = (t) => t.replace(/<\/script/gi, "<\\/script");

const HEIGHT_REPORTER = `
(function () {
    var last = 0;
    function report() {
        var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
        if (h && h !== last) { last = h; parent.postMessage({ type: "preview-height", height: h }, "*"); }
    }
    new ResizeObserver(report).observe(document.documentElement);
    window.addEventListener("load", report);
    // Esc in the live page goes back to editing (the editor's Interact tool listens for it)
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") parent.postMessage({ type: "key", key: "escape" }, "*"); });
})();`;

// The project's theme for every document built here (set by the page that shows designs; see core/theme.js).
// The theme's Tailwind config is added only where this adds Tailwind itself: a design that brings its own script keeps its own config.
let previewTheme = null;
export const setPreviewTheme = (theme) => { previewTheme = theme || null; };
/** The Tailwind script tag for the open design: the play CDN with the project's official plugins. */
export const tailwindMarkup = () => tailwindTag(previewTheme);
/** Disables Tailwind's base Preflight reset while keeping utility generation active for user tweaks. */
export const preflightOffScript = () =>
    `<script data-wc-preflight-off>window.tailwind=window.tailwind||{};window.tailwind.config=Object.assign({},window.tailwind.config,{corePlugins:Object.assign({},(window.tailwind.config&&window.tailwind.config.corePlugins)||{},{preflight:false})});<\/script>`;
/** The head markup for the theme (the font and the config), or nothing without one. */
export const themeMarkup = () => (previewTheme ? themeHead(previewTheme) : "");

/** True when the markup contains genuine Tailwind utility class tokens (not bare generic names like `grid` or `hidden`). */
export function usesTailwindClasses(markup) {
    const tokens = [];
    String(markup || "").replace(/\bclass\s*=\s*"([^"]*)"|\bclass\s*=\s*'([^']*)'/g, (_, a, b) => {
        tokens.push(...(a ?? b).split(/\s+/).filter(Boolean));
        return "";
    });
    return tokens.some(
        (t) =>
            /^-?(?:p|m|px|py|pt|pr|pb|pl|mx|my|mt|mr|mb|ml|w|h|min-w|max-w|min-h|max-h|gap|space-x|space-y|inset|top|right|bottom|left)-(?:\d|px|auto|full|screen|\[)/.test(t) ||
            /^(?:text|bg|border|ring|fill|stroke)-(?:xs|sm|base|lg|xl|\d?xl|[a-z]+-\d{2,3}|black|white|transparent|current|\[)/.test(t) ||
            /^(?:grid-cols|col-span|row-span|items|justify|content|self|place|rounded|shadow|font|tracking|leading|opacity|z|flex-col|flex-row|flex-wrap|shrink|grow|overflow|object)-/.test(t),
    );
}

/** Skip Tailwind runtime injection on pure custom-CSS documents that neither reference Tailwind nor use utility classes. */
export function needsTailwindRuntime(parsed, markup, hasTheme = false) {
    return Boolean(
        (parsed && parsed.hasTailwindScript) ||
            hasTheme ||
            !parsed ||
            !Array.isArray(parsed.styles) ||
            parsed.styles.length === 0 ||
            usesTailwindClasses(markup),
    );
}

/** Builds a complete, standalone document for an iframe's srcdoc. */
/** `still`: a design at rest (the board and the ghost), animations and transitions off; they play in Interact and Preview. */
/** `fixedScreen`: the frame follows its content's height, so screen-sized content gets the device's screen height (screenHeightCss). */
export function buildPreviewDocument(parsed, { width, fixedScreen = false, theme = null, still = false } = {}) {
    const head = [
        '<meta charset="utf-8">',
        `<meta name="viewport" content="width=${width || "device-width"}, initial-scale=1">`,
    ];

    const resolvedTheme = theme || previewTheme;
    if (!parsed.hasTailwindScript && needsTailwindRuntime(parsed, parsed.markup, Boolean(resolvedTheme))) {
        head.push(tailwindTag(resolvedTheme));
        if (resolvedTheme) head.push(theme ? themeHead(theme) : themeMarkup()); // `theme`: this one page's own (the project's with the page's config over it)
        else if (parsed.styles.length > 0) head.push(preflightOffScript());
    } else if (!parsed.hasTailwindScript && resolvedTheme) {
        head.push(theme ? themeHead(theme) : themeMarkup());
    }
    head.push(WEBGL_PREMULTIPLIED_ALPHA_GUARD_SCRIPT);
    head.push(...parsed.links.map((tag) => (isExternalLinkTag(tag) ? toNonBlockingLinkTag(tag) : tag)));
    parsed.styles.forEach((s) => {
        head.push(...extractExternalCssImportLinks(s.text));
        const type = s.type ? ` type="${escapeAttr(s.type)}"` : "";
        head.push(`<style${type}>${stripExternalCssImports(s.text).replace(/<\/style/gi, "<\\/style")}</style>`);
    });

    const bodyAttrs = Object.entries(parsed.bodyAttrs)
        .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
        .join("");

    const scripts = withModelScript(parsed.scripts, parsed.markup)
        .map((s) => {
            const src = s.src && isTailwindScript(s) ? resolveLocalTailwindSrc(s.src) : s.src;
            const attrs =
                (src ? ` src="${escapeAttr(src)}"` : "") +
                (s.type ? ` type="${escapeAttr(s.type)}"` : "") +
                (s.defer ? " defer" : "");
            return `<script${attrs}>${src ? "" : escapeScript(s.text)}<\/script>`;
        })
        .join("\n");

    const revealStillCss = still
        ? "[data-reveal]:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),[data-aos]:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),[data-scroll]:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.reveal:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.reveal-up:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.reveal-item:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.fade-up:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.fade-in:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.scroll-reveal:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.animate-on-scroll:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden),.stagger-item:not([aria-hidden=\"true\"]):not([hidden]):not(.is-hidden){opacity:1!important;transform:none!important;visibility:visible!important}"
        : "";
    return `<!DOCTYPE html>
<html>
<head>
${head.join("\n")}
<style>html,body{margin:0}${still ? "*,*::before,*::after{transition:none!important;animation:none!important}" : ""}${revealStillCss}${fixedScreen ? screenHeightCss(screenHeightFor(width || 1440)) : ""}</style>
</head>
<body${bodyAttrs}>
${parsed.markup}
${scripts}
<script>${HEIGHT_REPORTER}<\/script>
</body>
</html>`;
}
