/**
 * Page-Layer Runtime Probes for the Dual-Layer Motion Extraction Engine.
 *
 * Responsibilities:
 *  1. Dismiss cookie/consent overlays cleanly (CN + EN).
 *  2. Partition page into semantic bands PLUS global sticky/fixed scroll-driven rails.
 *  3. Extract full CSS @keyframes, @property, animation-timeline, and computed transitions.
 *  4. Introspect live WAAPI document.getAnimations() timings, keyframes, and timelines.
 *  5. Run 60fps rAF trajectory sampling across smooth scroll, stationary dwell, and
 *     automated interactive control sweeps (tabs, segmented switches, run buttons, hover cards).
 *  6. Measure each band's visual-craft blueprint (radii, borders, elevation, typography, luminance).
 */

export async function dismissConsentOverlays(page) {
  // 1. Press Escape first to cleanly close standard marketing/promo/newsletter dialogs
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(180);

  await page.evaluate(() => {
    const acceptPatterns = [
      /^全部接受$/,
      /^接受全部$/,
      /^同意$/,
      /^接受$/,
      /^拒绝非必要的$/,
      /^仅必要$/,
      /^accept(\s+all)?$/i,
      /^agree$/i,
      /^got\s+it$/i,
      /^dismiss$/i,
      /^reject(\s+all)?$/i,
      /^allow\s+all$/i,
      /^close$/i,
      /^no\s+thanks$/i,
      /^maybe\s+later$/i,
      /^×$/,
      /^✕$/,
      /^✖$/,
    ];

    // Click explicit close buttons on open fixed/dialog modals (promo popups, email capture, cookie banners)
    const closeCandidates = [
      ...document.querySelectorAll(
        "[role='dialog'] button, [aria-modal='true'] button, button[aria-label*='close' i], button[aria-label*='dismiss' i], button, [role='button'], a",
      ),
    ];
    for (const btn of closeCandidates) {
      const r = btn.getBoundingClientRect();
      if (r.width < 16 || r.height < 16 || r.height > 84 || r.width > 320) continue;
      const text = (btn.textContent || "").replace(/\s+/g, " ").trim();
      const aria = (btn.getAttribute("aria-label") || "").trim();
      const inModalOrConsent = Boolean(
        btn.closest(
          "[role='dialog'], [aria-modal='true'], [class*='modal' i], [class*='popup' i], [class*='promo' i], [class*='overlay' i], [class*='osano' i], [id*='osano' i], [class*='cookie' i], [id*='cookie' i], [class*='consent' i], [id*='onetrust' i]",
        ),
      );
      const isTopRightCloseIcon =
        r.right > window.innerWidth - 120 &&
        r.top < 120 &&
        r.width <= 64 &&
        r.height <= 64 &&
        (text === "" || /^[×✕✖xX]$/.test(text) || /close|dismiss/i.test(aria));

      if ((inModalOrConsent || r.top > window.innerHeight * 0.55) && (acceptPatterns.some((re) => re.test(text)) || /close|dismiss/i.test(aria))) {
        try {
          btn.click();
        } catch {
          // ignore
        }
      } else if (isTopRightCloseIcon && (inModalOrConsent || getComputedStyle(btn).position === "fixed" || btn.closest("[style*='fixed']"))) {
        try {
          btn.click();
        } catch {
          // ignore
        }
      }
    }

    // Hide any stubborn fixed full-screen promo modals or cookie bars that survive clicking
    const selectors = [
      ".osano-cm-window",
      "[class*='osano-cm']",
      "#onetrust-consent-sdk",
      "[id*='cookie-banner' i]",
      "[class*='cookie-banner' i]",
      "[aria-label*='Cookie' i]",
      "[aria-label*='cookie' i]",
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        el.style.setProperty("display", "none", "important");
        el.style.setProperty("visibility", "hidden", "important");
      }
    }

    // Also hide any fixed full-viewport promo/email modal covering >65% of the screen
    for (const el of document.querySelectorAll("div, section, aside, [role='dialog'], [aria-modal='true']")) {
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed") continue;
      const z = Number.parseInt(cs.zIndex || "0", 10);
      if (Number.isNaN(z) || z < 20) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.65 && r.height >= window.innerHeight * 0.55) {
        const hasEmailOrOffer = /email|offer|off\s+baseline|subscribe|newsletter|discount|sign\s+up|waitlist/i.test(el.textContent || "");
        const isRoleDialog = el.getAttribute("role") === "dialog" || el.getAttribute("aria-modal") === "true";
        if (hasEmailOrOffer || isRoleDialog) {
          el.style.setProperty("display", "none", "important");
        }
      }
    }
    document.body.style.overflow = "";
    document.documentElement.style.overflow = "";
  });
}

export async function collectGlobalCssAndPageMap(page) {
  return page.evaluate(() => {
    const keyframesMap = {};
    const propertiesMap = {};
    const scrollTimelineRules = [];
    const transform3dRules = [];
    const customEasings = new Set();
    const cssVarTimings = {};

    const visitRule = (rule) => {
      if (!rule) return;
      if (rule.type === CSSRule.KEYFRAMES_RULE) {
        const name = rule.name;
        if (name && !keyframesMap[name]) {
          const stops = [...rule.cssRules].map((kr) => ({
            keyText: kr.keyText,
            style: kr.style.cssText,
          }));
          keyframesMap[name] = {
            name,
            stopCount: stops.length,
            stops: stops.slice(0, 14),
            cssText: rule.cssText.slice(0, 1800),
          };
        }
        return;
      }
      if (rule.cssRules && rule.cssRules.length > 0 && rule.type !== CSSRule.STYLE_RULE) {
        for (const child of [...rule.cssRules]) visitRule(child);
        return;
      }
      if (rule.type === CSSRule.STYLE_RULE) {
        const st = rule.style;
        const cssText = rule.cssText || "";
        const sel = rule.selectorText || "";

        // CSS variables related to motion
        for (let i = 0; i < st.length; i++) {
          const prop = st[i];
          if (prop.startsWith("--") && /(ease|curve|spring|dur|time|motion|delay|stagger)/i.test(prop)) {
            cssVarTimings[prop] = st.getPropertyValue(prop).trim();
          }
        }

        // Cubic-bezier / linear() easings
        const timingStr = `${st.transitionTimingFunction || ""} ${st.animationTimingFunction || ""}`;
        for (const m of timingStr.matchAll(/cubic-bezier\([^)]+\)|linear\([^)]+\)/g)) {
          customEasings.add(m[0]);
        }

        // CSS Scroll-Driven Animations
        if (/animation-timeline\s*:/i.test(cssText) || /view\(|scroll\(/i.test(cssText)) {
          scrollTimelineRules.push({
            selector: sel.slice(0, 140),
            cssText: cssText.slice(0, 420),
          });
        }

        // 3D perspective / preserve-3d / rotateX / rotateY
        if (/preserve-3d|perspective\s*:|rotateX|rotateY|backface-visibility/i.test(cssText)) {
          transform3dRules.push({
            selector: sel.slice(0, 140),
            cssText: cssText.slice(0, 360),
          });
        }
      } else if (rule.cssText && rule.cssText.trim().startsWith("@property")) {
        const m = /@property\s+(--[a-zA-Z0-9_-]+)/.exec(rule.cssText);
        if (m) propertiesMap[m[1]] = rule.cssText.slice(0, 320);
      }
    };

    for (const sheet of [...document.styleSheets]) {
      try {
        for (const rule of [...sheet.cssRules]) visitRule(rule);
      } catch {
        // Cross-origin stylesheet skipped safely
      }
    }

    // Detect global runtime libraries
    const win = window;
    const detectedLibs = [
      win.gsap ? "gsap" : null,
      win.ScrollTrigger ? "scrolltrigger" : null,
      win.Lenis || document.documentElement.classList.contains("lenis") ? "lenis" : null,
      win.THREE ? "threejs" : null,
      document.querySelector("[data-framer-appear-id], [data-projection-id]") ? "framer-motion" : null,
      scrollTimelineRules.length > 0 ? "css-scroll-driven" : null,
      document.querySelectorAll("canvas").length > 0 ? `canvas(${document.querySelectorAll("canvas").length})` : null,
      document.querySelectorAll("video").length > 0 ? `video(${document.querySelectorAll("video").length})` : null,
    ].filter(Boolean);

    const scrollHeight = document.documentElement.scrollHeight;
    const viewportHeight = window.innerHeight;

    // Detect global sticky / fixed scroll-driven rails or chrome (outside/spanning sections)
    const globalRails = [];
    for (const el of document.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const animTimeline = cs.getPropertyValue("animation-timeline") || "";
      const animName = cs.animationName && cs.animationName !== "none" ? cs.animationName : "";
      const isScrollDriven = animTimeline && animTimeline !== "auto" && animTimeline !== "none";
      const isStickyTall =
        (cs.position === "sticky" || cs.position === "fixed") &&
        el.getBoundingClientRect().height >= 80 &&
        el.getBoundingClientRect().width <= 220;
      if (isScrollDriven || (isStickyTall && animName)) {
        const r = el.getBoundingClientRect();
        globalRails.push({
          tag: el.tagName.toLowerCase(),
          className: String(el.className || "").slice(0, 120),
          position: cs.position,
          animationName: animName,
          animationDuration: cs.animationDuration,
          animationTimingFunction: cs.animationTimingFunction,
          animationTimeline: animTimeline,
          rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        });
      }
    }

    // Partition page into semantic sections
    const candidates = [
      ...document.querySelectorAll("main > section, body > section, main > div > section, [data-section], header + div > section, main > article"),
    ]
      .map((el) => {
        const r = el.getBoundingClientRect();
        const top = Math.round(r.top + window.scrollY);
        const height = Math.round(r.height);
        const headingEl = el.querySelector("h1, h2, h3");
        const heading = (headingEl?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 90);
        const subtext = (el.querySelector("p")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 140);
        const tabs = [...el.querySelectorAll("[role='tab'], [aria-selected], button")].filter((b) => {
          const br = b.getBoundingClientRect();
          return br.width >= 36 && br.height >= 20 && br.width <= 360 && br.height <= 68;
        }).length;
        return {
          top,
          height,
          heading,
          subtext,
          tag: el.tagName.toLowerCase(),
          idAttr: el.id || "",
          canvases: el.querySelectorAll("canvas").length,
          videos: el.querySelectorAll("video").length,
          svgs: el.querySelectorAll("svg").length,
          interactiveButtons: tabs,
        };
      })
      .filter((s) => s.height >= 220 && s.height <= 5200 && s.top < scrollHeight - 80);

    candidates.sort((a, b) => a.top - b.top);
    const bands = [];
    for (const s of candidates) {
      const prev = bands[bands.length - 1];
      if (prev && s.top < prev.top + prev.height - 140) continue;
      bands.push({ index: bands.length + 1, ...s });
    }

    // Ensure Hero (top 0) is always included if first detected section starts below 350px
    if (bands.length > 0 && bands[0].top > 350) {
      const h1 = (document.querySelector("h1")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 90);
      bands.unshift({
        index: 0,
        top: 0,
        height: Math.min(bands[0].top, 1100),
        heading: h1 || "Hero Section",
        subtext: "",
        tag: "hero",
        idAttr: "hero",
        canvases: 0,
        videos: 0,
        svgs: 0,
        interactiveButtons: 0,
      });
      bands.forEach((b, i) => {
        b.index = i + 1;
      });
    }

    // Fallback to clean viewport strides if semantic sections are missing
    if (bands.length < 3) {
      bands.length = 0;
      const count = Math.min(12, Math.max(1, Math.ceil(scrollHeight / Math.max(760, viewportHeight))));
      for (let i = 0; i < count; i++) {
        const top = Math.min(Math.max(0, scrollHeight - viewportHeight), i * 860);
        bands.push({
          index: i + 1,
          top,
          height: viewportHeight,
          heading: `Viewport Band ${i + 1}`,
          subtext: "",
          tag: "band",
          idAttr: "",
          canvases: 0,
          videos: 0,
          svgs: 0,
          interactiveButtons: 0,
        });
      }
    }

    return {
      title: document.title,
      finalUrl: location.href,
      scrollHeight,
      viewportWidth: window.innerWidth,
      viewportHeight,
      detectedLibs,
      keyframes: keyframesMap,
      cssProperties: propertiesMap,
      cssVarTimings,
      customEasings: [...customEasings].slice(0, 40),
      scrollTimelineRules: scrollTimelineRules.slice(0, 30),
      transform3dRules: transform3dRules.slice(0, 30),
      globalRails: globalRails.slice(0, 20),
      bands: bands.slice(0, 14),
    };
  });
}

/**
 * Inspect all CSS animations, transitions, WAAPI instances, canvases, 3D transforms,
 * interactive control clusters, and visual craft blueprint currently visible in the viewport.
 */
export async function probeViewportCodeLayer(page) {
  return page.evaluate(() => {
    const vh = window.innerHeight;
    const vw = window.innerWidth;

    const describeEl = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const r = el.getBoundingClientRect();
      const cls = typeof el.className === "string" ? el.className.trim().slice(0, 90) : "";
      const role = el.getAttribute("role") || "";
      const aria = el.getAttribute("aria-label") || "";
      const txt = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 48);
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        className: cls || undefined,
        role: role || undefined,
        aria: aria || undefined,
        text: txt || undefined,
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      };
    };

    // 1. Live WAAPI animations inside or touching viewport
    const waapiAnimations = [];
    const seenWaapi = new Set();
    for (const anim of document.getAnimations ? document.getAnimations({ subtree: true }) : []) {
      const effect = anim.effect;
      const target = effect && "target" in effect ? effect.target : null;
      if (!target || target.nodeType !== 1) continue;
      const r = target.getBoundingClientRect();
      if (r.width < 2 && r.height < 2) continue;
      if (r.bottom < -180 || r.top > vh + 180) continue;

      const timing = effect.getTiming ? effect.getTiming() : {};
      let keyframes = [];
      try {
        keyframes = effect.getKeyframes ? effect.getKeyframes().slice(0, 10) : [];
      } catch {
        keyframes = [];
      }
      const timelineType = anim.timeline?.constructor?.name || "DocumentTimeline";
      const animName = anim.animationName || anim.id || "";
      const key = `${animName}|${timing.duration}|${timing.easing}|${timelineType}|${target.tagName}|${Math.round(r.width / 10)}`;
      if (seenWaapi.has(key)) continue;
      seenWaapi.add(key);

      // Sanitize keyframes to only meaningful motion properties
      const cleanKfs = keyframes.map((kf) => {
        const out = {};
        for (const [k, v] of Object.entries(kf)) {
          if (v === undefined || v === null || k === "composite" || k === "computedOffset") continue;
          if (k === "offset" || k === "easing" || /^(transform|opacity|clipPath|filter|background|border|color|scale|translate|rotate|strokeDashoffset|width|height|boxShadow|--)/.test(k)) {
            out[k] = typeof v === "string" ? v.slice(0, 140) : v;
          }
        }
        return out;
      });

      waapiAnimations.push({
        type: anim.constructor?.name || "Animation",
        name: animName || undefined,
        playState: anim.playState,
        timeline: timelineType,
        duration: typeof timing.duration === "number" ? Math.round(timing.duration) : timing.duration,
        delay: typeof timing.delay === "number" ? Math.round(timing.delay) : timing.delay,
        easing: timing.easing,
        iterations: timing.iterations === Infinity ? "infinite" : timing.iterations,
        direction: timing.direction,
        fill: timing.fill,
        keyframes: cleanKfs,
        target: describeEl(target),
      });
    }

    // 2. Computed CSS animations, transitions, 3D transforms, sticky nodes, canvases, videos
    const cssAnimatedNodes = [];
    const transitionNodes = [];
    const transform3dNodes = [];
    const stickyNodes = [];
    const canvasNodes = [];
    const videoNodes = [];
    const largeSvgs = [];

    const seenAnimKeys = new Set();
    const seenTransKeys = new Set();

    for (const el of document.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 && r.height < 4) continue;
      if (r.bottom < -120 || r.top > vh + 120) continue;
      const cs = getComputedStyle(el);

      if (cs.animationName && cs.animationName !== "none") {
        const timeline = cs.getPropertyValue("animation-timeline") || "auto";
        const k = `${cs.animationName}|${cs.animationDuration}|${cs.animationTimingFunction}|${timeline}`;
        if (!seenAnimKeys.has(k)) {
          seenAnimKeys.add(k);
          cssAnimatedNodes.push({
            animationName: cs.animationName,
            duration: cs.animationDuration,
            timingFunction: cs.animationTimingFunction,
            delay: cs.animationDelay,
            iterationCount: cs.animationIterationCount,
            animationTimeline: timeline,
            target: describeEl(el),
          });
        }
      }

      if (cs.transitionProperty && cs.transitionProperty !== "none" && cs.transitionDuration !== "0s") {
        const k = `${cs.transitionProperty}|${cs.transitionDuration}|${cs.transitionTimingFunction}`;
        if (!seenTransKeys.has(k) && seenTransKeys.size < 24) {
          seenTransKeys.add(k);
          transitionNodes.push({
            property: cs.transitionProperty.slice(0, 100),
            duration: cs.transitionDuration,
            timingFunction: cs.transitionTimingFunction,
            delay: cs.transitionDelay,
            target: describeEl(el),
          });
        }
      }

      if (
        r.top >= -20 &&
        r.bottom <= vh + 20 &&
        (cs.transformStyle === "preserve-3d" ||
          (cs.perspective && cs.perspective !== "none") ||
          (cs.transform && cs.transform.startsWith("matrix3d(")))
      ) {
        if (transform3dNodes.length < 18) {
          transform3dNodes.push({
            transform: cs.transform,
            transformStyle: cs.transformStyle,
            perspective: cs.perspective,
            backfaceVisibility: cs.backfaceVisibility,
            target: describeEl(el),
          });
        }
      }

      if (cs.position === "sticky") {
        stickyNodes.push({
          top: cs.top,
          target: describeEl(el),
        });
      }

      if (el.tagName === "CANVAS" && r.width >= 40 && r.height >= 40) {
        canvasNodes.push({
          intrinsic: [el.width, el.height],
          target: describeEl(el),
        });
      }

      if (el.tagName === "VIDEO" && r.width >= 60 && r.height >= 60) {
        videoNodes.push({
          src: (el.currentSrc || el.getAttribute("src") || "").slice(0, 140),
          paused: el.paused,
          target: describeEl(el),
        });
      }

      if (el.tagName === "SVG" && r.width >= 80 && r.height >= 80 && largeSvgs.length < 12) {
        const paths = el.querySelectorAll("path, circle, rect, line, polyline").length;
        const animatedSvgChildren = el.querySelectorAll("animate, animateTransform, animateMotion, [style*='stroke-dashoffset']").length;
        largeSvgs.push({
          paths,
          animatedSvgChildren,
          viewBox: el.getAttribute("viewBox") || undefined,
          target: describeEl(el),
        });
      }
    }

    // 3. Discover interactive control clusters inside viewport (tabs, segmented controls, trigger buttons)
    const interactiveControls = [];
    const seenLabels = new Set();
    const candidates = [...document.querySelectorAll("[role='tab'], [aria-pressed], [aria-selected], button")];
    for (const btn of candidates) {
      const r = btn.getBoundingClientRect();
      if (r.top < 68 || r.bottom > vh - 16 || r.left < 0 || r.right > vw) continue;
      if (r.width < 28 || r.width > 340 || r.height < 22 || r.height > 64) continue;
      const txt = (btn.textContent || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length > 36) continue;
      // Skip nav/CTA links that navigate away or open login modals
      if (/^(sign in|log in|login|sign up|get started|start|pricing|docs|blog|changelog|careers|contact|deploy a new|book a demo|talk to|try|buy|download)/i.test(txt)) {
        continue;
      }
      if (btn.closest("nav, header, footer")) continue;
      if (seenLabels.has(txt)) continue;
      seenLabels.add(txt);

      // Assign stable hook attribute so Node caller can click it cleanly
      const hookId = `mctrl_${interactiveControls.length + 1}`;
      btn.setAttribute("data-mctrl", hookId);
      interactiveControls.push({
        hookId,
        label: txt,
        role: btn.getAttribute("role") || "button",
        ariaSelected: btn.getAttribute("aria-selected"),
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      });
      if (interactiveControls.length >= 12) break;
    }

    // 4. Visual Craft Blueprint (surfaces, radii, typography, contrast)
    const bodyCs = getComputedStyle(document.body);
    const headings = [...document.querySelectorAll("h1, h2, h3")]
      .filter((h) => {
        const r = h.getBoundingClientRect();
        return r.bottom > 0 && r.top < vh && r.height > 12;
      })
      .slice(0, 4)
      .map((h) => {
        const cs = getComputedStyle(h);
        return {
          tag: h.tagName.toLowerCase(),
          text: (h.textContent || "").replace(/\s+/g, " ").trim().slice(0, 70),
          fontFamily: cs.fontFamily.split(",")[0].replace(/['"]/g, "").trim(),
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          lineHeight: cs.lineHeight,
          letterSpacing: cs.letterSpacing,
          color: cs.color,
        };
      });

    const cards = [];
    for (const el of document.querySelectorAll("div, article, aside, section")) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > vh || r.width < 180 || r.width > vw * 0.92 || r.height < 90 || r.height > vh * 0.85) continue;
      const cs = getComputedStyle(el);
      const hasBorder = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopColor !== "rgba(0, 0, 0, 0)";
      const hasRadius = parseFloat(cs.borderTopLeftRadius) >= 6;
      const hasSurface = cs.backgroundColor !== "rgba(0, 0, 0, 0)" || cs.backdropFilter !== "none";
      if (hasRadius && (hasBorder || hasSurface)) {
        cards.push({
          width: Math.round(r.width),
          height: Math.round(r.height),
          borderRadius: cs.borderTopLeftRadius,
          border: hasBorder ? `${cs.borderTopWidth} ${cs.borderTopColor}` : "none",
          backgroundColor: cs.backgroundColor,
          backdropFilter: cs.backdropFilter !== "none" ? cs.backdropFilter : undefined,
          boxShadow: cs.boxShadow !== "none" ? cs.boxShadow.slice(0, 120) : undefined,
        });
        if (cards.length >= 6) break;
      }
    }

    return {
      waapiAnimations: waapiAnimations.slice(0, 28),
      cssAnimatedNodes: cssAnimatedNodes.slice(0, 24),
      transitionNodes: transitionNodes.slice(0, 20),
      transform3dNodes,
      stickyNodes: stickyNodes.slice(0, 10),
      canvasNodes: canvasNodes.slice(0, 12),
      videoNodes: videoNodes.slice(0, 6),
      largeSvgs,
      interactiveControls,
      visualCraft: {
        bodyBg: bodyCs.backgroundColor,
        bodyColor: bodyCs.color,
        bodyFont: bodyCs.fontFamily.split(",")[0].replace(/['"]/g, "").trim(),
        headings,
        surfaceCards: cards,
      },
    };
  });
}

/**
 * Run a smooth 60fps rAF scroll sweep AND stationary dwell inside the browser,
 * recording real 60Hz transform/opacity/clipPath trajectories + canvas pixel activity
 * without blocking rendering.
 */
export async function runSmooth60HzBandProbe(page, { startY, endY, scrollDurationMs = 2400, dwellMs = 1800 }) {
  return page.evaluate(
    async ({ startY: y0, endY: y1, scrollDurationMs: sDur, dwellMs: dDur }) => {
      const parseMatrix = (t) => {
        if (!t || t === "none") return { tx: 0, ty: 0, sx: 1, sy: 1, rotZ: 0, is3d: false, m3d: null };
        if (t.startsWith("matrix3d(")) {
          const vals = t.slice(9, -1).split(",").map(Number);
          return {
            tx: Math.round((vals[12] || 0) * 100) / 100,
            ty: Math.round((vals[13] || 0) * 100) / 100,
            tz: Math.round((vals[14] || 0) * 100) / 100,
            sx: Math.round(Math.hypot(vals[0] || 1, vals[1] || 0, vals[2] || 0) * 1000) / 1000,
            sy: Math.round(Math.hypot(vals[4] || 0, vals[5] || 1, vals[6] || 0) * 1000) / 1000,
            is3d: true,
            // rough X-axis tilt indicator (vals[5]=cos(rx), vals[6]=sin(rx))
            rotXDeg: Math.round((Math.atan2(vals[6] || 0, vals[5] || 1) * 180) / Math.PI),
            rotYDeg: Math.round((Math.atan2(-(vals[2] || 0), vals[0] || 1) * 180) / Math.PI),
            m3d: vals.map((n) => Math.round(n * 1000) / 1000),
          };
        }
        const m = /^matrix\(([^)]+)\)$/.exec(t);
        if (!m) return { tx: 0, ty: 0, sx: 1, sy: 1, rotZ: 0, is3d: false };
        const [a, b, c, d, e, f] = m[1].split(",").map(Number);
        return {
          tx: Math.round(e * 100) / 100,
          ty: Math.round(f * 100) / 100,
          sx: Math.round(Math.hypot(a, b) * 1000) / 1000,
          sy: Math.round(Math.hypot(c, d) * 1000) / 1000,
          rotZ: Math.round((Math.atan2(b, a) * 180) / Math.PI),
          is3d: false,
        };
      };

      const candidateEls = [];
      const seen = new Set();
      const collectTargets = () => {
        for (const el of document.querySelectorAll("*")) {
          if (seen.has(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 12 || r.height < 12 || r.bottom < -160 || r.top > window.innerHeight + 160) continue;
          const cs = getComputedStyle(el);
          const interesting =
            cs.transform !== "none" ||
            cs.opacity !== "1" ||
            cs.clipPath !== "none" ||
            cs.animationName !== "none" ||
            cs.willChange !== "auto" ||
            cs.position === "sticky" ||
            el.tagName === "CANVAS" ||
            (el.tagName.toLowerCase() === "g" && el.id && (el.getAttribute("style") || "").includes("transform"));
          if (!interesting) continue;
          seen.add(el);
          candidateEls.push({
            id: `n${candidateEls.length + 1}`,
            el,
            tag: el.tagName.toLowerCase(),
            className: typeof el.className === "string" ? el.className.slice(0, 70) : "",
            text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 36),
            samples: [],
          });
          if (candidateEls.length >= 90) break;
        }
      };

      // Check whether canvases actually repaint across dwell
      const sampleCanvasHash = (c) => {
        try {
          const ctx = c.getContext("2d");
          if (!ctx || c.width < 8 || c.height < 8) return null;
          const d = ctx.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.min(32, c.width >> 1), Math.min(32, c.height >> 1)).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 17) sum = (sum + d[i]) % 1000003;
          return sum;
        } catch {
          return null;
        }
      };

      window.scrollTo(0, y0);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      collectTargets();

      const tStart = performance.now();
      let frameCount = 0;
      const canvasHashes = new Map();

      // Phase A: Smooth 60fps rAF scroll from y0 -> y1
      await new Promise((resolve) => {
        const step = (now) => {
          const elapsed = now - tStart;
          const p = Math.min(1, elapsed / Math.max(200, sDur));
          // Smooth easeInOutSine scroll so wheel motion feels natural on video
          const eased = 0.5 - 0.5 * Math.cos(Math.PI * p);
          const curY = Math.round(y0 + (y1 - y0) * eased);
          window.scrollTo(0, curY);

          frameCount++;
          if (frameCount % 3 === 0) {
            if (frameCount % 15 === 0) collectTargets();
            const relMs = Math.round(elapsed);
            for (const item of candidateEls) {
              const cs = getComputedStyle(item.el);
              item.samples.push({
                t: relMs,
                phase: "scroll",
                scrollY: curY,
                m: parseMatrix(cs.transform),
                o: Math.round(parseFloat(cs.opacity || "1") * 1000) / 1000,
                clip: cs.clipPath !== "none" ? cs.clipPath : undefined,
              });
            }
          }

          if (p < 1) {
            requestAnimationFrame(step);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(step);
      });

      // Phase B: Stationary ambient dwell (catch live split-flaps, pulsing beams, canvases, loops)
      const dwellStart = performance.now();
      collectTargets();
      const visibleCanvases = [...document.querySelectorAll("canvas")].filter((c) => {
        const r = c.getBoundingClientRect();
        return r.width >= 40 && r.height >= 40 && r.bottom > 0 && r.top < window.innerHeight;
      });
      for (const c of visibleCanvases) canvasHashes.set(c, new Set());

      await new Promise((resolve) => {
        const step = (now) => {
          const elapsed = now - dwellStart;
          const totalMs = Math.round(now - tStart);
          frameCount++;
          if (frameCount % 3 === 0) {
            for (const item of candidateEls) {
              const cs = getComputedStyle(item.el);
              item.samples.push({
                t: totalMs,
                phase: "dwell",
                scrollY: Math.round(window.scrollY),
                m: parseMatrix(cs.transform),
                o: Math.round(parseFloat(cs.opacity || "1") * 1000) / 1000,
                clip: cs.clipPath !== "none" ? cs.clipPath : undefined,
              });
            }
            for (const c of visibleCanvases) {
              const h = sampleCanvasHash(c);
              if (h !== null) canvasHashes.get(c)?.add(h);
            }
          }
          if (elapsed < dDur) {
            requestAnimationFrame(step);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(step);
      });

      // Analyze trajectories: keep only nodes that actually moved, scaled, rotated, faded, or clipped
      const activeTrajectories = [];
      for (const item of candidateEls) {
        if (item.samples.length < 3) continue;
        const first = item.samples[0];
        const last = item.samples[item.samples.length - 1];

        let minTx = Infinity, maxTx = -Infinity;
        let minTy = Infinity, maxTy = -Infinity;
        let minSx = Infinity, maxSx = -Infinity;
        let minO = Infinity, maxO = -Infinity;
        let maxRotX = 0, maxRotY = 0, maxRotZ = 0;
        let is3d = false;
        let clipChanged = false;
        let dwellMoved = false;
        let scrollMoved = false;
        let firstMoveT = null;
        let lastMoveT = null;
        let overshootDetected = false;

        let prevS = first;
        for (const s of item.samples) {
          minTx = Math.min(minTx, s.m.tx); maxTx = Math.max(maxTx, s.m.tx);
          minTy = Math.min(minTy, s.m.ty); maxTy = Math.max(maxTy, s.m.ty);
          minSx = Math.min(minSx, s.m.sx); maxSx = Math.max(maxSx, s.m.sx);
          minO = Math.min(minO, s.o); maxO = Math.max(maxO, s.o);
          if (s.m.is3d) {
            is3d = true;
            maxRotX = Math.max(maxRotX, Math.abs(s.m.rotXDeg || 0));
            maxRotY = Math.max(maxRotY, Math.abs(s.m.rotYDeg || 0));
          } else {
            maxRotZ = Math.max(maxRotZ, Math.abs(s.m.rotZ || 0));
          }
          if (s.clip !== first.clip) clipChanged = true;

          const delta =
            Math.abs(s.m.tx - prevS.m.tx) +
            Math.abs(s.m.ty - prevS.m.ty) +
            Math.abs(s.m.sx - prevS.m.sx) * 100 +
            Math.abs(s.o - prevS.o) * 100 +
            (s.m.is3d && prevS.m.is3d ? Math.abs((s.m.rotXDeg || 0) - (prevS.m.rotXDeg || 0)) : 0);

          if (delta > 0.35) {
            if (firstMoveT === null) firstMoveT = s.t;
            lastMoveT = s.t;
            if (s.phase === "dwell") dwellMoved = true;
            if (s.phase === "scroll") scrollMoved = true;
          }
          prevS = s;
        }

        const spanTx = Math.round((maxTx - minTx) * 10) / 10;
        const spanTy = Math.round((maxTy - minTy) * 10) / 10;
        const spanSx = Math.round((maxSx - minSx) * 1000) / 1000;
        const spanO = Math.round((maxO - minO) * 1000) / 1000;

        if (spanTx < 1 && spanTy < 1 && spanSx < 0.01 && spanO < 0.04 && maxRotX < 2 && maxRotY < 2 && maxRotZ < 2 && !clipChanged) {
          continue;
        }

        // Detect spring overshoot: peak exceeds endpoint range
        if (spanSx >= 0.02 && (maxSx > Math.max(first.m.sx, last.m.sx) + 0.015 || minSx < Math.min(first.m.sx, last.m.sx) - 0.015)) {
          overshootDetected = true;
        }
        if (spanTy >= 6 && (maxTy > Math.max(first.m.ty, last.m.ty) + 3 || minTy < Math.min(first.m.ty, last.m.ty) - 3)) {
          overshootDetected = true;
        }

        // Compact keyframe summary (5 evenly spaced samples)
        const picks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
          const idx = Math.min(item.samples.length - 1, Math.round(f * (item.samples.length - 1)));
          const s = item.samples[idx];
          return {
            t: s.t,
            tx: s.m.tx,
            ty: s.m.ty,
            sx: s.m.sx,
            o: s.o,
            ...(s.m.is3d ? { rotX: s.m.rotXDeg, rotY: s.m.rotYDeg } : {}),
            ...(s.clip ? { clip: s.clip } : {}),
          };
        });

        activeTrajectories.push({
          tag: item.tag,
          className: item.className,
          text: item.text,
          phases: [scrollMoved ? "scroll" : null, dwellMoved ? "ambient-dwell" : null].filter(Boolean),
          activeDurationMs: firstMoveT !== null && lastMoveT !== null ? Math.max(16, lastMoveT - firstMoveT) : 0,
          firstMoveMs: firstMoveT,
          span: { tx: spanTx, ty: spanTy, scale: spanSx, opacity: spanO, rotX: maxRotX, rotY: maxRotY, rotZ: maxRotZ },
          is3d,
          clipChanged,
          overshootDetected,
          keySamples: picks,
        });
      }

      // Estimate sibling stagger if multiple trajectories share similar start times
      const startTimes = activeTrajectories
        .map((t) => t.firstMoveMs)
        .filter((v) => typeof v === "number")
        .sort((a, b) => a - b);
      const deltas = [];
      for (let i = 1; i < startTimes.length; i++) {
        const d = startTimes[i] - startTimes[i - 1];
        if (d >= 16 && d <= 260) deltas.push(d);
      }
      const estimatedStaggerMs = deltas.length > 0 ? Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length) : null;

      let animatedCanvasCount = 0;
      for (const hashes of canvasHashes.values()) {
        if (hashes.size >= 2) animatedCanvasCount++;
      }

      return {
        measuredFps: Math.round((frameCount / Math.max(0.2, (performance.now() - tStart) / 1000)) * 10) / 10,
        activeTrajectoryCount: activeTrajectories.length,
        estimatedStaggerMs,
        animatedCanvasCount,
        totalVisibleCanvases: visibleCanvases.length,
        trajectories: activeTrajectories.slice(0, 18),
      };
    },
    { startY, endY, scrollDurationMs, dwellMs },
  );
}

/**
 * Click interactive tabs / segmented controls / trigger buttons inside the current band,
 * measuring DOM + WAAPI + visual state changes on every click while video is recording!
 */
export async function sweepInteractiveControls(page, controls, maxClicks = 5) {
  const results = [];
  const list = (controls || []).slice(0, maxClicks);

  for (const ctrl of list) {
    const beforeUrl = page.url();
    const clickReport = await page.evaluate(async (hookId) => {
      const btn = document.querySelector(`[data-mctrl="${hookId}"]`);
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return null;

      const beforeAnims = document.getAnimations ? document.getAnimations({ subtree: true }).length : 0;
      const beforeSelected = btn.getAttribute("aria-selected") || btn.getAttribute("data-state") || "";

      // Move pointer + click
      btn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
      btn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      btn.click();

      // Observe WAAPI animations spawned during the next 550ms
      const spawned = [];
      const seen = new Set();
      const t0 = performance.now();
      await new Promise((resolve) => {
        const tick = (now) => {
          for (const a of document.getAnimations ? document.getAnimations({ subtree: true }) : []) {
            const timing = a.effect?.getTiming ? a.effect.getTiming() : {};
            const key = `${a.animationName || a.id || a.constructor?.name}|${timing.duration}|${timing.easing}`;
            if (!seen.has(key) && a.playState === "running") {
              seen.add(key);
              spawned.push({
                name: a.animationName || a.id || a.constructor?.name,
                duration: typeof timing.duration === "number" ? Math.round(timing.duration) : timing.duration,
                easing: timing.easing,
              });
            }
          }
          if (now - t0 < 580) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });

      const afterSelected = btn.getAttribute("aria-selected") || btn.getAttribute("data-state") || "";
      return {
        beforeAnims,
        afterAnims: document.getAnimations ? document.getAnimations({ subtree: true }).length : 0,
        stateChanged: beforeSelected !== afterSelected || spawned.length > 0,
        spawnedAnimations: spawned.slice(0, 8),
      };
    }, ctrl.hookId);

    // If clicking accidentally navigated to another page, go back cleanly and stop
    if (page.url() !== beforeUrl) {
      await page.goBack({ waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(500);
      break;
    }

    if (clickReport) {
      results.push({
        label: ctrl.label,
        role: ctrl.role,
        ...clickReport,
      });
    }
    await page.waitForTimeout(320);
  }

  return results;
}
