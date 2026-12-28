/**
 * Browser-side metrics collector for the per-slide deck audit. It only measures; every
 * judgement lives in `deck-audit-eval.ts` so the rules stay unit-testable without a browser.
 */

export interface DeckTextMetric {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly fs: number;
  readonly fw: number;
  readonly chars: number;
  readonly color: readonly [number, number, number, number];
  /** Effective opaque background under the text, or null when it cannot be known. */
  readonly bg: readonly [number, number, number] | null;
  readonly footer: boolean;
  readonly text: string;
}

export interface DeckBoxMetric {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DeckSlideMetrics {
  readonly index: number;
  readonly title: string;
  readonly role: string;
  readonly archetype: string;
  readonly rhythm: string;
  readonly width: number;
  readonly height: number;
  readonly rootScrollWidth: number;
  readonly rootScrollHeight: number;
  readonly texts: readonly DeckTextMetric[];
  readonly media: readonly (DeckBoxMetric & { readonly broken: boolean; readonly src: string })[];
  readonly boxes: readonly DeckBoxMetric[];
  readonly clipped: readonly { readonly tag: string; readonly text: string }[];
  readonly svgTextOverlaps?: readonly string[];
  readonly svgTextClipped?: readonly string[];
  readonly microTextCount?: number;
  readonly accentBarCount?: number;
  readonly frostedGlassCount?: number;
  readonly heavyCjkBoldCount?: number;
  readonly borderedBoxCount?: number;
  readonly hairlineRuleCount?: number;
  readonly corruptedMarkup?: readonly string[];
  readonly footerOccluded?: boolean;
  readonly pills: number;
  readonly hasBackgroundImage: boolean;
}

export const DECK_ACTIVATE_FN = "__loomDeckActivate";

/** Evaluates to a JSON string holding `DeckSlideMetrics[]`; also installs `window.__loomDeckActivate(i)`. */
export const DECK_METRICS_SCRIPT = `(() => {
  const FRAME_W = 1280, FRAME_H = 720;
  const slides = Array.from(new Set(Array.from(document.querySelectorAll("[data-loom-slide], .loom-slide"))));
  const css = document.createElement("style");
  css.setAttribute("data-loom-audit", "1");
  document.documentElement.setAttribute("data-loom-audit", "1");
  css.textContent = "*{transition:none!important;animation:none!important}.loom-deck-controls,.loom-hud,[data-loom-hud],.loom-deck-nav,.loom-slide-hud,[data-loom-deck-controls]{display:none!important}";
  document.head.appendChild(css);
  const canvas = document.createElement("canvas");
  canvas.width = 1; canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const parseRgba = (str) => {
    if (!ctx || !str) return null;
    if (colorCache.has(str)) return colorCache.get(str);
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = str;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    const out = [d[0], d[1], d[2], d[3] / 255];
    colorCache.set(str, out);
    return out;
  };
  window.${DECK_ACTIVATE_FN} = (i) => {
    slides.forEach((s, j) => {
      const on = i === j;
      s.classList.toggle("is-active", on);
      s.style.setProperty("display", on ? "block" : "none", "important");
      s.style.setProperty("transform", "none", "important");
    });
    return slides.length;
  };
  const round = (n) => Math.round(n * 10) / 10;
  const visible = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.02;
  };
  const effectiveBg = (el, imgRects, textRect) => {
    const chain = [];
    let uncertain = false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== "none") uncertain = true;
      const c = parseRgba(cs.backgroundColor);
      if (c && c[3] > 0) {
        chain.push(c);
        if (c[3] >= 0.99) break;
      }
    }
    let base = [255, 255, 255];
    for (let k = chain.length - 1; k >= 0; k--) {
      const c = chain[k];
      base = [c[0] * c[3] + base[0] * (1 - c[3]), c[1] * c[3] + base[1] * (1 - c[3]), c[2] * c[3] + base[2] * (1 - c[3])];
    }
    for (const r of imgRects) {
      if (textRect.left < r.right && textRect.right > r.left && textRect.top < r.bottom && textRect.bottom > r.top) uncertain = true;
    }
    return uncertain ? null : base.map((v) => Math.round(v));
  };
  const result = slides.map((slide, index) => {
    window.${DECK_ACTIVATE_FN}(index);
    const frame = slide.getBoundingClientRect();
    const scale = frame.width > 0 ? frame.width / FRAME_W : 1;
    const rel = (r) => ({ x: round((r.left - frame.left) / scale), y: round((r.top - frame.top) / scale), w: round(r.width / scale), h: round(r.height / scale) });
    const root = slide.querySelector("[data-loom-slide-root]") || slide;
    const imgs = Array.from(slide.querySelectorAll("img")).filter(visible);
    const imgRects = imgs.map((img) => img.getBoundingClientRect());
    const texts = [];
    const boxes = [];
    const clipped = [];
    let pills = 0;
    let accentBarCount = 0;
    let frostedGlassCount = 0;
    let heavyCjkBoldCount = 0;
    let borderedBoxCount = 0;
    let hairlineRuleCount = 0;
    const corruptedMarkup = [];
    const ORPHAN_SVG_TAGS = new Set(["g", "text", "tspan", "defs", "pattern", "lineargradient", "radialgradient", "rect", "circle", "path", "line", "polygon", "polyline"]);
    const isSaturatedColor = (c) => {
      if (!c || c[3] < 0.25) return false;
      const mx = Math.max(c[0], c[1], c[2]);
      const mn = Math.min(c[0], c[1], c[2]);
      return mx - mn >= 35;
    };
    const all = Array.from(slide.querySelectorAll("*"));
    for (const el of all) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "svg" || tag === "img") continue;
      if (el.closest("svg")) continue;
      if (ORPHAN_SVG_TAGS.has(tag) && corruptedMarkup.length < 4) {
        corruptedMarkup.push("裸露 <" + tag + "> 标签落在了 <svg> 外部");
        continue;
      }
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const bg = parseRgba(cs.backgroundColor);
      // Detect AI-slop colored left vertical accent bars / top short horizontal accent bars on HTML boxes
      const blw = parseFloat(cs.borderLeftWidth) || 0;
      const brw = parseFloat(cs.borderRightWidth) || 0;
      const btw = parseFloat(cs.borderTopWidth) || 0;
      const bbw = parseFloat(cs.borderBottomWidth) || 0;
      if (blw >= 2 && blw > brw + 0.5 && rect.height >= 28 && isSaturatedColor(parseRgba(cs.borderLeftColor))) {
        accentBarCount++;
      }
      if (btw >= 2 && btw > bbw + 0.5 && rect.width >= 24 && isSaturatedColor(parseRgba(cs.borderTopColor))) {
        accentBarCount++;
      }
      if (
        bg &&
        isSaturatedColor(bg) &&
        !(el.textContent || "").trim() &&
        ((rect.width <= 6 && rect.height >= 24) || (rect.height <= 5 && rect.width >= 16 && rect.width <= 140))
      ) {
        accentBarCount++;
      }
      // Detect cheap frosted glass (backdrop-filter blur) or muddy translucent rounded dark glass boxes
      const bdf = (cs.backdropFilter || cs.webkitBackdropFilter || "").toLowerCase();
      const bRad = parseFloat(cs.borderTopLeftRadius) || 0;
      const hasBorder = (parseFloat(cs.borderTopWidth) || 0) >= 0.5 && (parseRgba(cs.borderTopColor)?.[3] ?? 0) > 0.04;
      if (bdf.includes("blur(") && rect.width >= 80 && rect.height >= 40) {
        frostedGlassCount++;
      } else if (
        bg &&
        bg[3] > 0.015 &&
        bg[3] < 0.22 &&
        hasBorder &&
        bRad >= 6 &&
        rect.width >= 120 &&
        rect.height >= 64
      ) {
        frostedGlassCount++;
      }
      if (bg && bg[3] > 0.05 && rect.width >= 40 && rect.height >= 24 && boxes.length < 80) boxes.push(rel(rect));
      // Count visible 4-sided bordered boxes (box-clutter detector; excludes slide root & tiny icons)
      const allFourBorders =
        btw >= 0.5 && bbw >= 0.5 && blw >= 0.5 && brw >= 0.5 &&
        (parseRgba(cs.borderTopColor)?.[3] ?? 0) > 0.06 &&
        (parseRgba(cs.borderBottomColor)?.[3] ?? 0) > 0.06 &&
        el !== slide && el !== root &&
        rect.width >= 96 && rect.height >= 44 && rect.width < FRAME_W - 20;
      if (allFourBorders) borderedBoxCount++;
      // Count horizontal/vertical hairline divider rules (>=120px long)
      const topOrBottomLine =
        !allFourBorders &&
        ((btw >= 0.5 && (parseRgba(cs.borderTopColor)?.[3] ?? 0) > 0.06) ||
          (bbw >= 0.5 && (parseRgba(cs.borderBottomColor)?.[3] ?? 0) > 0.06)) &&
        rect.width >= 120 && el !== slide && el !== root && !el.closest("[data-slide-footer]");
      const emptyRuleDiv =
        (tag === "hr" || (bg && bg[3] > 0.06 && !(el.textContent || "").trim() && ((rect.height <= 2 && rect.width >= 120) || (rect.width <= 2 && rect.height >= 120))));
      if (topOrBottomLine || emptyRuleDiv) hairlineRuleCount++;
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;
      const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3 && (n.textContent || "").trim());
      const ownText = own.map((n) => n.textContent || "").join(" ").replace(/\\s+/g, " ").trim();
      if (bg && bg[3] > 0.05 && radius >= rect.height / 2 - 1 && rect.height <= 56 && ownText.length > 0 && ownText.length <= 8) pills++;
      if ((cs.overflow === "hidden" || cs.overflowX === "hidden" || cs.overflowY === "hidden" || cs.overflow === "clip") && el !== slide && el !== root) {
        if ((el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) && (el.textContent || "").trim() && clipped.length < 20) {
          clipped.push({ tag, text: (el.textContent || "").trim().slice(0, 30) });
        }
      }
      if (own.length === 0 || texts.length >= 160) continue;
      const color = parseRgba(cs.color) || [0, 0, 0, 1];
      const fs = round(parseFloat(cs.fontSize) || 16);
      const fw = parseInt(cs.fontWeight, 10) || 400;
      const isFooter = !!el.closest("[data-slide-footer]");
      if (!isFooter && fs >= 36 && fw >= 700 && /[\\u4e00-\\u9fff]{2,}/.test(ownText)) {
        heavyCjkBoldCount++;
      }
      if (corruptedMarkup.length < 4 && /(?:^|s)(?:<<<SEARCH|>>>REPLACE|===)(?:s|$)/.test(ownText)) {
        corruptedMarkup.push("页面混入原始补丁标记「" + ownText.slice(0, 16) + "」");
      }
      // Measure each direct text node separately so inline child spans ("foo <span>bar</span> baz")
      // never create a hollow parent union bounding box that falsely overlaps the inline child.
      for (const node of own) {
        if (texts.length >= 160) break;
        const nodeText = (node.textContent || "").replace(/\\s+/g, " ").trim();
        if (!nodeText) continue;
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of Array.from(range.getClientRects())) {
          if (r.width < 1 || r.height < 1) continue;
          left = Math.min(left, r.left); top = Math.min(top, r.top);
          right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
        }
        if (!isFinite(left)) continue;
        const tr = { left, top, right, bottom, width: right - left, height: bottom - top };
        texts.push({
          ...rel(tr),
          fs,
          fw,
          chars: nodeText.length,
          color,
          bg: effectiveBg(el, imgRects, tr),
          footer: isFooter,
          text: nodeText.slice(0, 40),
        });
      }
    }
    // Measure <svg> <text> bounding-box collisions & out-of-bounds clipping inside chart/diagram SVGs
    const svgTextOverlaps = [];
    const svgTextClipped = [];
    const diagramSvgs = Array.from(slide.querySelectorAll("svg")).filter((svgEl) => {
      if (!visible(svgEl)) return false;
      const r = svgEl.getBoundingClientRect();
      return r.width >= 180 || svgEl.hasAttribute("data-loom-chart") || svgEl.hasAttribute("data-loom-diagram");
    });
    for (const svgEl of diagramSvgs) {
      const sr = svgEl.getBoundingClientRect();
      // Detect AI-slop narrow colored vertical/horizontal decorative accent <rect> bars inside diagram SVGs
      if (svgEl.hasAttribute("data-loom-diagram")) {
        for (const rectEl of Array.from(svgEl.querySelectorAll("rect"))) {
          if (!visible(rectEl)) continue;
          const rr = rectEl.getBoundingClientRect();
          const fc = parseRgba(getComputedStyle(rectEl).fill);
          if (
            isSaturatedColor(fc) &&
            ((rr.width >= 1.5 && rr.width <= 6 && rr.height >= 28) ||
              (rr.height >= 1.5 && rr.height <= 5 && rr.width >= 16 && rr.width <= 120))
          ) {
            accentBarCount++;
          }
        }
      }
      const svgTexts = Array.from(svgEl.querySelectorAll("text"))
        .filter((t) => visible(t) && (t.textContent || "").trim().length >= 2)
        .map((t) => ({ txt: (t.textContent || "").trim().slice(0, 14), r: t.getBoundingClientRect() }))
        .filter((x) => x.r.width >= 4 && x.r.height >= 4);
      for (const st of svgTexts) {
        if (
          svgTextClipped.length < 4 &&
          (st.r.left < sr.left - 3 || st.r.right > sr.right + 3 || st.r.top < sr.top - 3 || st.r.bottom > sr.bottom + 3)
        ) {
          svgTextClipped.push("「" + st.txt + "」");
        }
      }
      for (let a = 0; a < svgTexts.length && svgTextOverlaps.length < 4; a++) {
        for (let b = a + 1; b < svgTexts.length; b++) {
          const ra = svgTexts[a].r;
          const rb = svgTexts[b].r;
          const ix = Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left));
          const iy = Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
          const minA = Math.min(ra.width * ra.height, rb.width * rb.height);
          if (minA > 0 && (ix * iy) / minA > 0.18) {
            svgTextOverlaps.push("「" + svgTexts[a].txt + "」与「" + svgTexts[b].txt + "」");
            break;
          }
        }
      }
    }
    const microTextCount = texts.filter((t) => !t.footer && t.fs < 15 && t.chars >= 2).length;
    // Check whether a foreground <img> visually overlaps the bottom footer / page-number band,
    // or footer text collides with the bottom-right deck controls pill (x > 1070, y > 665).
    // Intentional full-bleed backdrop images painted BEHIND the footer (e.g. cover seamless-bleed)
    // are NOT occluding the footer.
    const footerTexts = texts.filter((t) => t.footer || t.y >= 655);
    const mediaRel = imgs.map((img, k) => ({
      ...rel(imgRects[k]),
      broken: img.complete && img.naturalWidth === 0,
      src: (img.getAttribute("src") || "").slice(0, 80),
    }));
    const mediaBackdropFlags = imgs.map((img, k) => {
      const m = mediaRel[k];
      const treatment = (img.getAttribute("data-loom-treatment") || "").toLowerCase();
      const coversFullStage = m.w >= FRAME_W * 0.85 && m.h >= FRAME_H * 0.85;
      const isSeamlessFullHeight =
        treatment === "seamless-bleed" && m.w >= FRAME_W * 0.55 && m.h >= FRAME_H * 0.82;
      return coversFullStage || isSeamlessFullHeight;
    });
    const isImagePaintedAboveFooter = (imgEl, ft) => {
      const cx = frame.left + (ft.x + ft.w / 2) * scale;
      const cy = frame.top + (ft.y + ft.h / 2) * scale;
      if (typeof document.elementsFromPoint !== "function") return false;
      const stack = document.elementsFromPoint(cx, cy);
      const imgIdx = stack.findIndex((el) => el === imgEl || el.contains(imgEl));
      if (imgIdx < 0) return false;
      const footerIdx = stack.findIndex(
        (el) =>
          el !== imgEl &&
          !el.contains(imgEl) &&
          (el.tagName === "FOOTER" ||
            el.hasAttribute("data-slide-footer") ||
            !!el.closest("footer,[data-slide-footer],[class*='footer']") ||
            (el.textContent || "").includes(ft.text.slice(0, 6))),
      );
      return footerIdx < 0 || imgIdx < footerIdx;
    };
    const footerOccluded =
      footerTexts.some((ft) =>
        mediaRel.some((m, k) => {
          if (m.w < 60 || m.h < 60) return false;
          const ix = Math.max(0, Math.min(ft.x + ft.w, m.x + m.w) - Math.max(ft.x, m.x));
          const iy = Math.max(0, Math.min(ft.y + ft.h, m.y + m.h) - Math.max(ft.y, m.y));
          if (ix * iy <= 12) return false;
          if (mediaBackdropFlags[k] && !isImagePaintedAboveFooter(imgs[k], ft)) return false;
          return true;
        }),
      ) ||
      footerTexts.some((ft) => ft.x + ft.w > 1085 && ft.y + ft.h > 668 && ft.chars >= 6);
    const rootBg = getComputedStyle(root).backgroundImage;
    return {
      index: index + 1,
      title: slide.getAttribute("data-slide-title") || "",
      role: slide.getAttribute("data-slide-role") || "",
      archetype: slide.getAttribute("data-slide-archetype") || "",
      rhythm: slide.getAttribute("data-slide-rhythm") || "",
      width: round(frame.width / scale),
      height: round(frame.height / scale),
      rootScrollWidth: root.scrollWidth,
      rootScrollHeight: root.scrollHeight,
      texts,
      media: mediaRel,
      boxes,
      clipped,
      svgTextOverlaps,
      svgTextClipped,
      microTextCount,
      accentBarCount,
      frostedGlassCount,
      heavyCjkBoldCount,
      borderedBoxCount,
      hairlineRuleCount,
      corruptedMarkup,
      footerOccluded,
      pills,
      hasBackgroundImage: !!rootBg && rootBg !== "none",
    };
  });
  window.${DECK_ACTIVATE_FN}(0);
  return JSON.stringify(result);
})()`;
