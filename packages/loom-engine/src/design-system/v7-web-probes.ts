/**
 * DesignPod V7.7 Live Browser Probes (Single Source of Truth for ALL runtime & CLI extractions).
 *
 * Composes modular probe builders (`v7-web-probes-motion.ts` + style/tokens +
 * `v7-web-probes-modules.ts`) so every source file stays compact and maintainable while
 * achieving 100% forensic parity across Built-in Browser, Studio, Chat, MCP, and Batch CLI.
 */

import { V7_PROBE_MODULES_RECIPES_FN } from "./v7-web-probes-modules.js";
import { V7_PROBE_MOTION_MEDIA_FN } from "./v7-web-probes-motion.js";

export type {
  V7ProbeAnimatedCandidate,
  V7ProbeCanvasEntry,
  V7ProbeColorEntry,
  V7ProbeHoverInteraction,
  V7ProbeHoverTarget,
  V7ProbeLayeredDepthStage,
  V7ProbeMotionLibsDetail,
  V7ProbeNavAtTop,
  V7ProbePaletteSummary,
  V7ProbeParsedMotionTrack,
  V7ProbeScrollDeltaResult,
  V7ProbeScrollSample,
  V7ProbeScrollTriggerEntry,
  V7ProbeSpacingBaseUnit,
  V7ProbeVideoEntry,
  V7ProbeVisualModule,
} from "./v7-web-probes.types.js";
export {
  buildHoverStyleSnapshotScript,
  V7_SCROLL_DELTA_SCRIPT,
} from "./v7-web-probes-motion.js";

/**
 * Browser-side cookie/consent/promo/chat modal overlay dismissal script.
 * Safe and idempotent; removes blocking consent dialogs, delayed newsletter/discount popups,
 * and floating chat widgets before probing & screenshotting without touching headers or navbars.
 */
export const WEB_CLEAN_OVERLAYS_SCRIPT = String.raw`(() => {
  const clickLabels = new Set([
    "accept",
    "accept all",
    "accept cookies",
    "accept all cookies",
    "got it",
    "i agree",
    "allow all",
    "allow cookies",
    "agree",
    "ok",
    "okay",
    "i understand",
    "dismiss",
    "close",
    "no thanks",
    "no, thanks",
    "maybe later",
    "continue without accepting",
    "reject all",
    "decline",
    "accepter",
    "tout accepter",
    "akzeptieren",
    "alle akzeptieren",
    "接受",
    "同意",
    "知道了",
  ]);
  for (const el of document.querySelectorAll(
    '#onetrust-accept-btn-handler, #CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll, .cky-btn-accept, [data-testid*="cookie" i] button, [id*="cookie" i] button, [class*="cookie" i] button, [role="dialog"] button[aria-label*="close" i], [aria-modal="true"] button[aria-label*="close" i], button, a[role="button"]',
  )) {
    const t = (el.innerText || "").trim().toLowerCase();
    const aria = (el.getAttribute("aria-label") || "").trim().toLowerCase();
    if (
      el.id === "onetrust-accept-btn-handler" ||
      el.id === "CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll" ||
      clickLabels.has(t) ||
      (aria && (aria === "close" || aria === "dismiss" || aria.includes("close modal") || aria.includes("close dialog")))
    ) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.width < 360 && r.height < 90) {
        try { el.click(); } catch {}
      }
    }
  }
  if (!document.getElementById("__dp_v7_clean_overlays")) {
    const st = document.createElement("style");
    st.id = "__dp_v7_clean_overlays";
    st.textContent = [
      "#onetrust-consent-sdk, .onetrust-pc-dark-filter, #CybotCookiebotDialog, #CybotCookiebotDialogBodyUnderlay,",
      "#didomi-host, .didomi-popup-container, .cookie-banner, .cookie-consent, .cky-consent-container, #cky-consent,",
      '#usercentrics-root, [id*="usercentrics" i], [data-testid="uc-main-dialog"], #axeptio_overlay, .axeptio_mount,',
      "#termly-code-snippet-support, .osano-cm-window, .klaro, #cmplz-cookiebanner-container, #hs-eu-cookie-confirmation,",
      '[id*="cookie-banner" i], [id*="cookie-consent" i], [class*="cookie-banner" i], [class*="cookie-consent" i],',
      '[id*="cookiebanner" i], [class*="cookiebanner" i], [id*="cookie_notice" i], [class*="cookie-notice" i],',
      '[aria-label*="cookie" i][role="dialog"], [aria-label*="consent" i][role="dialog"],',
      "#intercom-container, .intercom-lightweight-app, #hubspot-messages-iframe-container, .crisp-client,",
      '#drift-widget, #drift-frame-controller, #launcher[title*="chat" i], iframe[title*="intercom" i],',
      'iframe[title*="chat" i], [class*="klaviyo-form" i], [id*="klaviyo" i][role="dialog"],',
      '[class*="attentive" i][role="dialog"], [id*="privy-container" i], [data-dp-hidden-overlay="1"] {',
      "  display: none !important;",
      "  visibility: hidden !important;",
      "  opacity: 0 !important;",
      "  pointer-events: none !important;",
      "}",
    ].join("\n");
    document.head.appendChild(st);
  }

  // Heuristic sweep: hide persistent fixed/floating cookie bars, promo modals, discount pills,
  // accessibility launchers, and chat widgets (including open Shadow DOM hosts)
  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  const OVERLAY_RE = /\b(cookies?|cookie settings|we use cookies|your privacy|privacy preferences|consent|accept all|reject all|manage preferences|subscribe to our|join our newsletter|get \d+%\s*off|\d+%\s*off|sign up for \d+%|first order|leave a message|chat with us|accessibility)\b/i;
  const ID_CLS_RE = /(cookie|consent|gdpr|ccpa|onetrust|cookiebot|cookieyes|didomi|usercentrics|transcend|ketch|trustarc|axeptio|klaviyo|intercom|crisp|drift|zendesk|gorgias|tidio|hubspot-messages|privy|optinmonster|justuno|accessibe|userway|audioeye|accessibility-widget|newsletter-popup|promo-modal|exit-intent|floating-cta|discount-badge)/i;

  const isNavLike = (el) => {
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "header" || tag === "nav") return true;
    if (el.getAttribute("role") === "banner" || el.getAttribute("role") === "navigation") return true;
    const r = el.getBoundingClientRect();
    return r.top <= 16 && r.height <= 120 && r.width >= vw * 0.4 && !ID_CLS_RE.test((el.id || "") + " " + (typeof el.className === "string" ? el.className : ""));
  };

  const hideEl = (el) => {
    el.setAttribute("data-dp-hidden-overlay", "1");
    try {
      el.style.setProperty("display", "none", "important");
      el.style.setProperty("visibility", "hidden", "important");
      el.style.setProperty("opacity", "0", "important");
      el.style.setProperty("pointer-events", "none", "important");
    } catch {}
  };

  const sweepRoot = (root) => {
    const candidates = root.querySelectorAll('div, aside, section, dialog, iframe, button, a, [role="dialog"], [aria-modal="true"]');
    for (let i = 0; i < Math.min(candidates.length, 1400); i += 1) {
      const el = candidates[i];
      if (!el || el === document.body || el === document.documentElement) continue;
      if (el.shadowRoot) {
        const hostIdCls = (el.id || "") + " " + (el.tagName || "") + " " + (typeof el.className === "string" ? el.className : "");
        if (ID_CLS_RE.test(hostIdCls)) {
          hideEl(el);
          continue;
        }
        try { sweepRoot(el.shadowRoot); } catch {}
      }
      if (el.getAttribute("data-dp-hidden-overlay") === "1") continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const pos = cs.position;
      const z = Number.parseInt(cs.zIndex, 10) || 0;
      const isDialog = el.tagName === "DIALOG" || el.getAttribute("role") === "dialog" || el.getAttribute("aria-modal") === "true";
      if (pos !== "fixed" && !isDialog) continue;
      if (isNavLike(el)) continue;

      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 24) continue;
      // Never hide full-page scroll containers that hold the actual site content
      if (r.width >= vw * 0.96 && r.height >= vh * 0.96 && !isDialog && z < 50 && (el.innerText || "").length > 900) continue;

      const idCls = (el.id || "") + " " + (typeof el.className === "string" ? el.className : "");
      const aria = (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "");
      const txt = ((el.innerText || "") + " " + aria).trim().slice(0, 700);
      const isFullBackdrop = r.width >= vw * 0.85 && r.height >= vh * 0.85 && z >= 20 && txt.length < 400;
      const isSmallCornerBubble =
        pos === "fixed" &&
        r.width <= 96 &&
        r.height <= 96 &&
        r.bottom >= vh - 120 &&
        (r.right >= vw - 120 || r.left <= 120);
      const isStickyBottomCardOrPill =
        pos === "fixed" &&
        r.bottom >= vh - 160 &&
        r.height <= vh * 0.72 &&
        r.width <= vw * 0.96;

      if (
        ID_CLS_RE.test(idCls) ||
        ID_CLS_RE.test(aria) ||
        isFullBackdrop ||
        isSmallCornerBubble ||
        (isDialog && (OVERLAY_RE.test(txt) || z >= 20)) ||
        (isStickyBottomCardOrPill && OVERLAY_RE.test(txt))
      ) {
        hideEl(el);
      }
    }
  };
  sweepRoot(document);

  // Unlock body/html scroll if a dismissed modal had locked overflow
  if (getComputedStyle(document.body).overflow === "hidden") {
    document.body.style.overflow = "auto";
  }
  if (getComputedStyle(document.documentElement).overflow === "hidden") {
    document.documentElement.style.overflow = "auto";
  }
  return "ok";
})()`;

const V7_PROBE_STYLE_TOKENS_FN = String.raw`
function probeStyleAndTokens(ctx) {
  const { vw, vh, origScrollY, toHex, isVisiblyRendered } = ctx;
  const rootStyle = getComputedStyle(document.documentElement);
  const cssRootVars = {};
  try {
    for (const sheet of Array.from(document.styleSheets || [])) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of Array.from(rules || [])) {
        if (rule.selectorText && /:root|html|body/i.test(rule.selectorText) && rule.style) {
          for (let i = 0; i < rule.style.length; i += 1) {
            const prop = rule.style[i];
            if (prop && prop.startsWith("--") && Object.keys(cssRootVars).length < 96) {
              const val = rootStyle.getPropertyValue(prop).trim() || rule.style.getPropertyValue(prop).trim();
              if (val) cssRootVars[prop] = val.slice(0, 140);
            }
          }
        }
      }
    }
  } catch {}

  const navCandidates = Array.from(document.querySelectorAll('header, nav, [role="banner"]')).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width >= vw * 0.35 && r.height >= 24 && r.height <= 220;
  });
  const sortByTop = (a, b) => Math.abs(a.getBoundingClientRect().top) - Math.abs(b.getBoundingClientRect().top);
  const topNavEl =
    navCandidates.filter((el) => isVisiblyRendered(el)).sort(sortByTop)[0] ||
    navCandidates.sort(sortByTop)[0] ||
    document.querySelector("header, nav");

  const navAtTop = topNavEl
    ? (() => {
        const r = topNavEl.getBoundingClientRect();
        const cs = getComputedStyle(topNavEl);
        return {
          visibleAtTop: isVisiblyRendered(topNavEl),
          top: Math.round(r.top),
          size: Math.round(r.width) + "x" + Math.round(r.height),
          opacity: cs.opacity,
          transform: cs.transform,
        };
      })()
    : null;

  const bgArea = {};
  const inkCounts = {};
  const accentCounts = {};
  const borderCounts = {};
  const gradients = [];
  const seenGradients = new Set();
  const bgTextures = [];
  const seenTextures = new Set();
  const shadows = new Set();
  const backdropBlurs = new Set();
  const radii = {};
  const containerMaxWidths = {};
  const fonts = new Set();
  const easings = new Set();
  const stickyTracks = [];

  for (const el of Array.from(document.querySelectorAll("*")).slice(0, 2200)) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.05) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) continue;

    const area = Math.min(r.width, vw) * Math.min(r.height, 1400);
    const bgHex = toHex(cs.backgroundColor);
    if (bgHex) {
      if (area > 25000) bgArea[bgHex] = (bgArea[bgHex] || 0) + Math.round(area / 1000);
      if (el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "button") {
        accentCounts[bgHex] = (accentCounts[bgHex] || 0) + 1;
      }
    }
    const inkHex = toHex(cs.color);
    if (inkHex && (el.innerText || "").trim().length > 2) inkCounts[inkHex] = (inkCounts[inkHex] || 0) + 1;
    const borderHex = cs.borderTopWidth && parseFloat(cs.borderTopWidth) > 0 ? toHex(cs.borderTopColor) : null;
    if (borderHex) borderCounts[borderHex] = (borderCounts[borderHex] || 0) + 1;

    if (cs.backgroundImage && cs.backgroundImage !== "none") {
      if (cs.backgroundImage.includes("gradient(") && !seenGradients.has(cs.backgroundImage) && gradients.length < 20) {
        seenGradients.add(cs.backgroundImage);
        gradients.push({ yVh: +((r.top + origScrollY) / vh).toFixed(2), size: Math.round(r.width) + "x" + Math.round(r.height), css: cs.backgroundImage });
      }
      if (cs.backgroundImage.includes("url(") && !seenTextures.has(cs.backgroundImage) && bgTextures.length < 10) {
        seenTextures.add(cs.backgroundImage);
        bgTextures.push({ yVh: +((r.top + origScrollY) / vh).toFixed(2), size: Math.round(r.width) + "x" + Math.round(r.height), css: cs.backgroundImage });
      }
    }
    if (cs.boxShadow && cs.boxShadow !== "none" && shadows.size < 14) shadows.add(cs.boxShadow);
    if (cs.backdropFilter && cs.backdropFilter !== "none" && backdropBlurs.size < 8) backdropBlurs.add(cs.backdropFilter.slice(0, 60));
    if (cs.borderRadius && cs.borderRadius !== "0px") {
      const k = cs.borderRadius.split(" ")[0];
      radii[k] = (radii[k] || 0) + 1;
    }
    if (cs.maxWidth && cs.maxWidth.endsWith("px")) {
      const mw = Math.round(parseFloat(cs.maxWidth));
      if (mw >= 760 && mw <= 1680) containerMaxWidths[mw + "px"] = (containerMaxWidths[mw + "px"] || 0) + 1;
    }
    if (cs.fontFamily) fonts.add(cs.fontFamily.split(",")[0].replace(/['"]/g, "").trim());
    if (cs.transitionTimingFunction && cs.transitionTimingFunction !== "ease") easings.add(cs.transitionTimingFunction.slice(0, 64));
    if (cs.position === "sticky" && r.height > 120) {
      const par = el.parentElement;
      const pr = par ? par.getBoundingClientRect() : r;
      stickyTracks.push({ cls: String(el.className || "").slice(0, 50), parentHeightVh: +(pr.height / vh).toFixed(2), yVh: +((r.top + origScrollY) / vh).toFixed(2) });
    }
  }

  const keyframesRules = [];
  const keyframeNames = [];
  const seenKf = new Set();
  const selectorTransitions = [];
  const opticalMasks = [];
  const blurCraftRules = [];
  const stickyCssRules = [];
  for (const sheet of Array.from(document.styleSheets || [])) {
    try {
      for (const rule of Array.from(sheet.cssRules || [])) {
        if (rule.type === 7 && rule.name && !seenKf.has(rule.name) && keyframesRules.length < 32) {
          seenKf.add(rule.name);
          keyframeNames.push(rule.name);
          keyframesRules.push({ name: rule.name, css: (rule.cssText || "").replace(/\s+/g, " ") });
        } else if (rule.type === 1 && rule.style) {
          const s = rule.style;
          const sel = (rule.selectorText || "").slice(0, 70);
          if (s.transition && s.transition.includes("cubic-bezier") && selectorTransitions.length < 28) selectorTransitions.push(sel + " => " + s.transition);
          const msk = s.maskImage && s.maskImage !== "none" ? s.maskImage : s.webkitMaskImage && s.webkitMaskImage !== "none" ? s.webkitMaskImage : "";
          if (msk && opticalMasks.length < 18) opticalMasks.push(sel + " => " + msk);
          if (((s.filter && s.filter.includes("blur")) || (s.backdropFilter && s.backdropFilter.includes("blur"))) && blurCraftRules.length < 22) {
            const parts = [];
            if (s.filter && s.filter.includes("blur")) parts.push("filter:" + s.filter);
            if (s.backdropFilter && s.backdropFilter.includes("blur")) parts.push("backdrop:" + s.backdropFilter);
            blurCraftRules.push(sel + " => " + parts.join(" | "));
          }
          if (s.position === "sticky" && stickyCssRules.length < 12) stickyCssRules.push(sel + " => top:" + (s.top || "auto") + " height:" + (s.height || "auto"));
        }
      }
    } catch {}
  }

  const loadedFonts = [];
  try {
    const seenFont = new Set();
    for (const f of document.fonts || []) {
      if (f.status !== "loaded") continue;
      const key = f.family + "|" + f.weight + "|" + f.style;
      if (seenFont.has(key)) continue;
      seenFont.add(key);
      loadedFonts.push({ family: f.family.replace(/['"]/g, ""), weight: f.weight, style: f.style });
    }
  } catch {}

  const pickType = (sel, root) => {
    const el = (root || document).querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      font: cs.fontFamily.split(",")[0].replace(/['"]/g, "").trim(),
      fontStack: cs.fontFamily.slice(0, 110),
      size: cs.fontSize,
      weight: cs.fontWeight,
      lineHeight: cs.lineHeight,
      letterSpacing: cs.letterSpacing,
      textTransform: cs.textTransform !== "none" ? cs.textTransform : undefined,
    };
  };
  const typography = {
    loadedFonts,
    h1: pickType("h1"),
    h2: pickType("h2"),
    h3: pickType("h3"),
    body: pickType("p, body"),
    nav: topNavEl ? pickType("a, button", topNavEl) : pickType("header a, nav a"),
    button: pickType('button, a[class*="btn" i], a[class*="cta" i]'),
  };

  const navLinks = topNavEl
    ? Array.from(topNavEl.querySelectorAll("a, button")).filter((a) => {
        const ar = a.getBoundingClientRect();
        return ar.width > 20 && ar.height > 12;
      })
    : [];
  const navGeometry = topNavEl
    ? (() => {
        const nr = topNavEl.getBoundingClientRect();
        const ncs = getComputedStyle(topNavEl);
        const sample = navLinks[1] || navLinks[0];
        const scs = sample ? getComputedStyle(sample) : null;
        return {
          visibleAtTop: navAtTop ? navAtTop.visibleAtTop : true,
          topOffset: Math.round(nr.top),
          leftOffset: Math.round(nr.left),
          size: Math.round(nr.width) + "x" + Math.round(nr.height),
          padding: ncs.padding,
          radius: ncs.borderRadius,
          linkFs: scs ? scs.fontSize : null,
          linkLh: scs ? scs.lineHeight : null,
          linkGap: navLinks.length >= 3 ? Math.round(navLinks[2].getBoundingClientRect().left - navLinks[1].getBoundingClientRect().right) : null,
        };
      })()
    : null;

  const topEntries = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    cssRootVars,
    bodyBg: toHex(getComputedStyle(document.body).backgroundColor) || "#FFFFFF",
    surfaceBgs: topEntries(bgArea, 10),
    textInks: topEntries(inkCounts, 8),
    accentCandidates: topEntries(accentCounts, 8),
    borderColors: topEntries(borderCounts, 5),
    topRadii: topEntries(radii, 8),
    containerMaxWidths: topEntries(containerMaxWidths, 5),
    fonts: Array.from(fonts).slice(0, 10),
    easings: Array.from(easings).slice(0, 14),
    navAtTop,
    navGeometry,
    gradients,
    bgTextures,
    shadows: Array.from(shadows),
    backdropBlurs: Array.from(backdropBlurs),
    typography,
    keyframeNames,
    keyframesRules,
    selectorTransitions,
    opticalMasks,
    blurCraftRules,
    stickyCssRules,
    stickyTracks,
  };
}
`;

/**
 * Composed single-shot V7.7 browser probe returning both backwards-compatible
 * `WebDeepStructureBundle` fields and complete V7.7 forensic data.
 */
export const V7_DEEP_PROBE_SCRIPT = `(() => {
  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  const docH = Math.min(Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, vh), 32000);
  const origScrollY = window.scrollY || 0;

  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  const probeCtx = probeCanvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const toHex = (raw) => {
    if (!raw || raw === "transparent" || raw === "none" || raw === "rgba(0, 0, 0, 0)") return null;
    if (colorCache.has(raw)) return colorCache.get(raw);
    let out = null;
    try {
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = "rgba(0,0,0,0)";
      probeCtx.fillStyle = raw;
      probeCtx.fillRect(0, 0, 1, 1);
      const d = probeCtx.getImageData(0, 0, 1, 1).data;
      if (d[3] >= 12) {
        const h = (v) => v.toString(16).padStart(2, "0").toUpperCase();
        out = "#" + h(d[0]) + h(d[1]) + h(d[2]);
      }
    } catch {}
    colorCache.set(raw, out);
    return out;
  };

  const isVisiblyRendered = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return false;
    if (r.bottom <= 0 || r.top >= vh) return false;
    let cur = el;
    for (let i = 0; i < 6 && cur && cur.nodeType === 1; i += 1) {
      const cs = getComputedStyle(cur);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.08) return false;
      cur = cur.parentElement;
    }
    return true;
  };

  const ctx = { vw, vh, docH, origScrollY, toHex, isVisiblyRendered };
  ${V7_PROBE_MOTION_MEDIA_FN}
  ${V7_PROBE_STYLE_TOKENS_FN}
  ${V7_PROBE_MODULES_RECIPES_FN}

  const mediaData = probeMotionAndMedia(ctx);
  const styleData = probeStyleAndTokens(ctx);
  const moduleData = probeModulesAndRecipes(ctx, mediaData, styleData.stickyTracks);
  const inlineScriptHints = Array.from(document.querySelectorAll("script:not([src])"))
    .map((s) => (s.textContent || "").trim())
    .filter((t) => /IntersectionObserver|requestAnimationFrame|scroll|gsap|lenis|transform|clip-path/i.test(t))
    .slice(0, 4)
    .map((t) => t.slice(0, 800));

  return {
    url: location.href,
    finalUrl: location.href,
    title: document.title || "",
    docH,
    scrollHeight: docH,
    viewportHeight: vh,
    heightVh: +(docH / vh).toFixed(1),
    ...styleData,
    ...mediaData,
    ...moduleData,
    inlineScriptHints,
  };
})()`;
