/**
 * Browser-side V7.7 Module & Recipe Probe Function (`probeModulesAndRecipes`).
 *
 * Extracted into its own compact module to keep every source file well under 500 lines
 * while retaining 100% feature parity: semantic sections, per-section cards/grids/microAccents/
 * complexSvgStages/microSpacing, visual-first modules (`fontSize >= 22px` + trust-logo-strips),
 * per-band media/video/canvas/2.5D inventory, spacingBaseUnit GCD, and componentRecipes.
 */

export const V7_PROBE_MODULES_RECIPES_FN = String.raw`
function probeModulesAndRecipes(ctx, mediaData, stickyTracks) {
  const { vw, vh, docH, origScrollY, toHex } = ctx;
  const { videos, canvases, layeredDepthStages } = mediaData;

  // 1. Semantic Sections + Per-Section Micro-Accents, Cards, Complex SVGs & Micro-Spacing
  const candidates = Array.from(
    document.querySelectorAll("header, nav, main > section, main > div, body > section, section, footer"),
  ).filter((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return cs.display !== "none" && r.width >= vw * 0.55 && r.height >= 80 && r.height <= docH * 0.88;
  });
  const sections = [];
  const seenRanges = [];
  const gapY = (a, b) => (a && b ? Math.round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom) : null);

  for (const el of candidates) {
    if (sections.length >= 24) break;
    const r = el.getBoundingClientRect();
    const yStart = Math.max(0, Math.round(r.top + origScrollY));
    const yEnd = Math.round(r.bottom + origScrollY);
    if (seenRanges.some((pair) => Math.abs(pair[0] - yStart) < 60 && Math.abs(pair[1] - yEnd) < 80)) continue;
    seenRanges.push([yStart, yEnd]);
    const cs = getComputedStyle(el);
    const hEl = el.querySelector("h1, h2, h3");
    const gridCols = cs.display === "grid" && cs.gridTemplateColumns !== "none" ? cs.gridTemplateColumns.split(" ").length : 0;
    const layoutHint = cs.display === "grid" ? "grid-" + gridCols + "col" : cs.display === "flex" ? "flex-" + cs.flexDirection : "block";

    const cards = Array.from(
      el.querySelectorAll('article, [class*="card" i], [class*="plan" i], [class*="tile" i], [class*="item" i]'),
    ).filter((c) => {
      const cr = c.getBoundingClientRect();
      return cr.width >= 140 && cr.height >= 80 && cr.width <= vw * 0.95;
    });
    const gridEl = Array.from(el.querySelectorAll("div, ul")).find((g) => {
      const gcs = getComputedStyle(g);
      return (gcs.display === "grid" || gcs.display === "flex") && g.children.length >= 2 && g.children.length <= 12 && g.getBoundingClientRect().width >= 400;
    });
    const microAccents = [];
    const seenAccent = new Set();
    for (const c of el.querySelectorAll('span, i, b, svg, button, a, [class*="dot" i], [class*="chip" i], [class*="badge" i]')) {
      const ccs = getComputedStyle(c);
      const cr = c.getBoundingClientRect();
      if (cr.width < 2 || cr.height < 2) continue;
      for (const pair of [["bg", ccs.backgroundColor], ["text", ccs.color], ["border", ccs.borderTopColor]]) {
        const hx = toHex(pair[1]);
        if (!hx) continue;
        const rv = parseInt(hx.slice(1, 3), 16);
        const gv = parseInt(hx.slice(3, 5), 16);
        const bv = parseInt(hx.slice(5, 7), 16);
        const key = hx + ":" + pair[0];
        if (Math.max(rv, gv, bv) - Math.min(rv, gv, bv) >= 45 && !seenAccent.has(key) && microAccents.length < 8) {
          seenAccent.add(key);
          microAccents.push({
            hex: hx,
            role: pair[0],
            size: Math.round(cr.width) + "x" + Math.round(cr.height),
            tag: c.tagName.toLowerCase(),
            sample: (c.innerText || "").trim().replace(/\s+/g, " ").slice(0, 20),
          });
        }
      }
    }
    const bigSvgs = Array.from(el.querySelectorAll("svg")).filter((s) => {
      const sr = s.getBoundingClientRect();
      return sr.width >= 160 && sr.height >= 120;
    });
    const pEl = Array.from(el.querySelectorAll("p")).find((p) => {
      const pr = p.getBoundingClientRect();
      return pr.height >= 16 && (p.innerText || "").trim().length >= 16;
    });
    const btnEl = Array.from(el.querySelectorAll("a, button")).find((b) => {
      const br = b.getBoundingClientRect();
      return br.width >= 60 && br.width <= 340 && br.height >= 26 && br.height <= 56 && (b.innerText || "").trim().length > 0;
    });
    let ebEl = null;
    let headingStyle;
    if (hEl) {
      const hr = hEl.getBoundingClientRect();
      ebEl = Array.from(el.querySelectorAll("span, div, p")).find((c) => {
        if (c === hEl || c.contains(hEl)) return false;
        const cr = c.getBoundingClientRect();
        const t = (c.innerText || "").trim();
        return t.length >= 3 && t.length <= 40 && cr.height >= 14 && cr.height <= 36 && cr.bottom <= hr.top + 4 && hr.top - cr.bottom < 110;
      }) || null;
      const hcs = getComputedStyle(hEl);
      const fs = parseFloat(hcs.fontSize) || 1;
      const lh = parseFloat(hcs.lineHeight) || fs;
      headingStyle = {
        tag: hEl.tagName.toLowerCase(),
        size: hcs.fontSize,
        lineHeight: hcs.lineHeight,
        lhRatio: +(lh / fs).toFixed(2),
        letterSpacing: hcs.letterSpacing,
        weight: hcs.fontWeight,
        maxWidth: Math.round(hr.width),
      };
    }
    let bodyStyle;
    if (pEl) {
      const pcs = getComputedStyle(pEl);
      const fs = parseFloat(pcs.fontSize) || 1;
      const lh = parseFloat(pcs.lineHeight) || fs;
      bodyStyle = {
        size: pcs.fontSize,
        lineHeight: pcs.lineHeight,
        lhRatio: +(lh / fs).toFixed(2),
        weight: pcs.fontWeight,
        width: Math.round(pEl.getBoundingClientRect().width),
      };
    }
    const innerBox = Array.from(el.children).find((c) => c.getBoundingClientRect().width >= 900) || el;
    const ics = getComputedStyle(innerBox);

    const secObj = {
      index: sections.length,
      tag: el.tagName.toLowerCase(),
      idOrClass: (el.id || String(el.className || "").split(/\s+/).slice(0, 2).join(".")).slice(0, 48),
      yStart,
      yEnd,
      yVh: +(yStart / vh).toFixed(2),
      heightPx: Math.round(r.height),
      heightVh: +(r.height / vh).toFixed(2),
      bgHex: toHex(cs.backgroundColor) || (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" ? cs.backgroundColor : undefined),
      heading: (hEl && hEl.textContent ? hEl.textContent : "").replace(/\s+/g, " ").trim().slice(0, 70) || undefined,
      layoutHint,
      imageCount: el.querySelectorAll("img, video, svg, canvas").length,
      buttonCount: el.querySelectorAll("button, a").length,
      cardCount: cards.length,
      cardSizes: cards.slice(0, 6).map((c) => {
        const cr = c.getBoundingClientRect();
        return Math.round(cr.width) + "x" + Math.round(cr.height);
      }),
      microSpacing: {
        sideMargin: Math.round(innerBox.getBoundingClientRect().left) || Math.round(parseFloat(ics.paddingLeft) || 0),
        padTop: cs.paddingTop,
        padBottom: cs.paddingBottom,
        gapEyebrowToH: gapY(ebEl, hEl),
        gapHToP: gapY(hEl, pEl),
        gapHToBtn: gapY(hEl, btnEl),
        eyebrowText: ebEl ? (ebEl.innerText || "").trim().slice(0, 32) : null,
      },
    };
    if (gridEl) {
      const gcs = getComputedStyle(gridEl);
      secObj.gridLayout = {
        display: gcs.display,
        cols: gcs.gridTemplateColumns !== "none" ? gcs.gridTemplateColumns.split(" ").length : gridEl.children.length,
        gap: gcs.gap,
      };
    }
    if (microAccents.length > 0) secObj.microAccents = microAccents;
    if (bigSvgs.length > 0) {
      secObj.complexSvgStages = bigSvgs.slice(0, 2).map((s) => {
        const sr = s.getBoundingClientRect();
        return {
          size: Math.round(sr.width) + "x" + Math.round(sr.height),
          viewBox: s.getAttribute("viewBox") || "",
          paths: s.querySelectorAll("path").length,
          circles: s.querySelectorAll("circle, ellipse").length,
        };
      });
    }
    if (headingStyle) secObj.headingStyle = headingStyle;
    if (bodyStyle) secObj.bodyStyle = bodyStyle;
    sections.push(secObj);
  }

  // 2. Micro-Component Real CSS Recipes
  const extractElCss = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const css = {};
    const bgHex = toHex(cs.backgroundColor);
    if (bgHex) css.backgroundColor = bgHex;
    if (cs.backgroundImage && cs.backgroundImage !== "none") css.backgroundImage = cs.backgroundImage;
    const inkHex = toHex(cs.color);
    if (inkHex) css.color = inkHex;
    if (cs.padding && cs.padding !== "0px") css.padding = cs.padding;
    if (cs.borderRadius && cs.borderRadius !== "0px") css.borderRadius = cs.borderRadius;
    if (cs.borderTopWidth && parseFloat(cs.borderTopWidth) > 0) {
      css.border = cs.borderTopWidth + " " + cs.borderTopStyle + " " + (toHex(cs.borderTopColor) || cs.borderTopColor);
    }
    if (cs.boxShadow && cs.boxShadow !== "none") css.boxShadow = cs.boxShadow;
    if (cs.backdropFilter && cs.backdropFilter !== "none") css.backdropFilter = cs.backdropFilter;
    css.font = cs.fontWeight + " " + cs.fontSize + "/" + cs.lineHeight + " " + cs.fontFamily.split(",")[0].replace(/['"]/g, "").trim();
    if (cs.letterSpacing && cs.letterSpacing !== "normal") css.letterSpacing = cs.letterSpacing;
    if (cs.gap && cs.gap !== "normal" && cs.gap !== "0px") css.gap = cs.gap;
    return {
      tag: el.tagName.toLowerCase(),
      cls: String(el.className || "").slice(0, 56),
      size: Math.round(r.width) + "x" + Math.round(r.height),
      sample: (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 28),
      css,
    };
  };
  const pickUnique = (selector, maxN, minW, minH, maxW) => {
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(selector)) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < minW || r.height < minH || r.width > maxW) continue;
      const sig = el.tagName + ":" + String(el.className || "").split(/\s+/).slice(0, 2).join(".");
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(extractElCss(el));
      if (out.length >= maxN) break;
    }
    return out;
  };
  const componentRecipes = {
    buttons: pickUnique('button, a[class*="btn" i], a[class*="cta" i], a[class*="pill" i]', 6, 48, 26, 460),
    chipsAndBadges: pickUnique('[class*="chip" i], [class*="badge" i], [class*="pill" i], [class*="tag" i], [class*="eyebrow" i], [class*="kicker" i], [class*="flip" i], [class*="new" i]', 8, 20, 14, 520),
    cards: pickUnique('article, [class*="card" i], [class*="plan" i], [class*="tile" i], [class*="stage" i], [class*="sheet" i]', 6, 160, 100, 1180),
    togglesAndTabs: pickUnique('[role="tablist"], [role="tab"], [class*="seg" i], [class*="toggle" i], [class*="switch" i]', 4, 40, 20, 460),
    accordions: pickUnique('details, [class*="faq" i] button, [aria-expanded]', 3, 180, 32, 900),
  };

  // 3. Visual-First Module Discovery (computed fontSize >= 22px + low-fs trust-logo-strips)
  const allRealMedia = Array.from(document.querySelectorAll("img, video, canvas"))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const absY = Math.round(r.top + origScrollY);
      return {
        tag: el.tagName.toLowerCase(),
        absY,
        yVh: +(absY / vh).toFixed(2),
        w: Math.round(r.width),
        h: Math.round(r.height),
        src: String(el.src || el.currentSrc || "").slice(0, 96),
      };
    })
    .filter((m) => m.w >= 16 && m.h >= 16);

  const rawVisualHeadings = [];
  const seenVH = new Set();
  for (const el of document.querySelectorAll("h1, h2, h3, p, div, span")) {
    if (el.children.length > 3) continue;
    const txt = (el.innerText || "").trim().replace(/\s+/g, " ");
    if (txt.length < 4 || txt.length > 100) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.1) continue;
    const fs = parseFloat(cs.fontSize) || 0;
    if (fs < 22) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 20 || r.top + origScrollY < 0) continue;
    const parTxt = el.parentElement ? (el.parentElement.innerText || "").trim().replace(/\s+/g, " ") : "";
    const parFs = el.parentElement ? parseFloat(getComputedStyle(el.parentElement).fontSize) || 0 : 0;
    if (el.tagName === "SPAN" && parFs >= 22 && parTxt.length <= 100) continue;
    const absY = Math.round(r.top + origScrollY);
    const dedupeKey = Math.round(absY / 36) + ":" + txt.slice(0, 18).toLowerCase();
    if (seenVH.has(dedupeKey)) continue;
    seenVH.add(dedupeKey);

    const spanChildren = Array.from(el.querySelectorAll("span")).filter((s) => (s.innerText || "").trim().length > 1);
    const twoToneParts = [];
    if (spanChildren.length >= 2 && spanChildren.length <= 4) {
      const colors = new Set(spanChildren.map((s) => toHex(getComputedStyle(s).color) || getComputedStyle(s).color));
      if (colors.size >= 2) {
        for (const s of spanChildren) {
          twoToneParts.push({
            text: (s.innerText || "").trim().slice(0, 32),
            color: toHex(getComputedStyle(s).color) || getComputedStyle(s).color,
            weight: getComputedStyle(s).fontWeight,
          });
        }
      }
    }

    let wrap = el.parentElement;
    for (let i = 0; i < 5 && wrap && (wrap.getBoundingClientRect().width < 600 || wrap.getBoundingClientRect().height < 160); i += 1) {
      wrap = wrap.parentElement;
    }
    const wr = wrap ? wrap.getBoundingClientRect() : r;
    const wcs = wrap ? getComputedStyle(wrap) : cs;
    const scopeEl = wrap || el.parentElement || document.body;

    const eb = Array.from(scopeEl.querySelectorAll("span, div, p, a")).find((c) => {
      if (c === el || c.contains(el) || el.contains(c)) return false;
      const cr = c.getBoundingClientRect();
      const t = (c.innerText || "").trim();
      const cfs = parseFloat(getComputedStyle(c).fontSize) || 0;
      return t.length >= 3 && t.length <= 40 && cfs <= 16 && cr.height >= 12 && cr.height <= 36 && cr.bottom <= r.top + 4 && r.top - cr.bottom <= 110 && Math.abs(cr.left - r.left) < 300;
    });
    const sub = Array.from(scopeEl.querySelectorAll("p, div")).find((c) => {
      if (c === el || c.contains(el) || el.contains(c) || c.children.length > 2) return false;
      const cr = c.getBoundingClientRect();
      const t = (c.innerText || "").trim().replace(/\s+/g, " ");
      const cfs = parseFloat(getComputedStyle(c).fontSize) || 0;
      return t.length >= 18 && t.length <= 260 && cfs >= 12 && cfs <= 20 && cr.top >= r.bottom - 2 && cr.top - r.bottom <= 72 && Math.abs(cr.left - r.left) < 260;
    });
    const companion = Array.from(scopeEl.querySelectorAll("p, div")).find((c) => {
      if (c === el || c === sub || c.contains(el) || el.contains(c) || c.children.length > 2) return false;
      const cr = c.getBoundingClientRect();
      const t = (c.innerText || "").trim().replace(/\s+/g, " ");
      const cfs = parseFloat(getComputedStyle(c).fontSize) || 0;
      return t.length >= 24 && t.length <= 280 && cfs >= 13 && cfs <= 20 && cr.left >= r.right + 40 && Math.abs(cr.top - r.top) <= 80;
    });

    const lhVal = parseFloat(cs.lineHeight) || fs;
    const modEntry = {
      absY,
      yVh: +(absY / vh).toFixed(2),
      tag: el.tagName.toLowerCase(),
      text: txt.slice(0, 64),
      fs: cs.fontSize,
      lh: cs.lineHeight,
      lhRatio: +(lhVal / fs).toFixed(2),
      ls: cs.letterSpacing,
      fw: cs.fontWeight,
      color: toHex(cs.color) || cs.color,
      align: cs.textAlign,
      eyebrow: eb ? { text: (eb.innerText || "").trim().slice(0, 32), color: toHex(getComputedStyle(eb).color) || getComputedStyle(eb).color, fs: getComputedStyle(eb).fontSize, gapToH: Math.round(r.top - eb.getBoundingClientRect().bottom) } : null,
      hasSubtitle: Boolean(sub),
      subtitle: sub ? { sample: (sub.innerText || "").trim().replace(/\s+/g, " ").slice(0, 64), fs: getComputedStyle(sub).fontSize, lh: getComputedStyle(sub).lineHeight, color: toHex(getComputedStyle(sub).color) || getComputedStyle(sub).color, gapFromH: Math.round(sub.getBoundingClientRect().top - r.bottom) } : null,
      container: {
        size: Math.round(wr.width) + "x" + Math.round(wr.height),
        bg: toHex(wcs.backgroundColor) || wcs.backgroundColor,
        borders: wcs.borderTopWidth + "/" + wcs.borderRightWidth + "/" + wcs.borderBottomWidth + "/" + wcs.borderLeftWidth + " " + (toHex(wcs.borderTopColor) || wcs.borderTopColor),
        radii: wcs.borderTopLeftRadius + " " + wcs.borderTopRightRadius + " " + wcs.borderBottomRightRadius + " " + wcs.borderBottomLeftRadius,
      },
    };
    if (twoToneParts.length > 0) modEntry.twoToneParts = twoToneParts;
    if (companion) {
      modEntry.companionRightDesc = {
        sample: (companion.innerText || "").trim().replace(/\s+/g, " ").slice(0, 72),
        fs: getComputedStyle(companion).fontSize,
        width: Math.round(companion.getBoundingClientRect().width),
      };
    }
    rawVisualHeadings.push(modEntry);
  }

  // Low-fontSize trust-logo strips ("Trusted by...", >= 4 nearby logos/SVGs)
  for (const el of document.querySelectorAll("p, h2, h3, div, span")) {
    if (el.children.length > 2) continue;
    const txt = (el.innerText || "").trim().replace(/\s+/g, " ");
    if (txt.length < 10 || txt.length > 85) continue;
    if (!/(?:trusted by|used by|backed by|powering|loved by|built with|partner)/i.test(txt)) continue;
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize) || 0;
    if (fs < 12 || fs >= 22) continue;
    const r = el.getBoundingClientRect();
    const absY = Math.round(r.top + origScrollY);
    if (rawVisualHeadings.some((h) => Math.abs(h.absY - absY) < 120)) continue;
    const nearbyLogos = allRealMedia.filter((im) => Math.abs(im.absY - absY) <= 180 && im.w >= 20 && im.w <= 220 && im.h <= 90).length;
    const nearbySvgs = Array.from(document.querySelectorAll("svg")).filter((s) => {
      const sr = s.getBoundingClientRect();
      return Math.abs(sr.top + origScrollY - absY) <= 180 && sr.width >= 36 && sr.width <= 200 && sr.height <= 64;
    }).length;
    if (nearbyLogos + nearbySvgs >= 4) {
      rawVisualHeadings.push({
        absY,
        yVh: +(absY / vh).toFixed(2),
        tag: el.tagName.toLowerCase(),
        role: "trust-logo-strip",
        text: txt.slice(0, 64),
        fs: cs.fontSize,
        lh: cs.lineHeight,
        lhRatio: +((parseFloat(cs.lineHeight) || fs) / fs).toFixed(2),
        ls: cs.letterSpacing,
        fw: cs.fontWeight,
        color: toHex(cs.color) || cs.color,
        align: cs.textAlign,
        eyebrow: null,
        hasSubtitle: false,
        subtitle: null,
        container: { size: Math.round(r.width) + "x" + Math.round(r.height), bg: "transparent", borders: "none", radii: "0px" },
      });
    }
  }
  rawVisualHeadings.sort((a, b) => a.absY - b.absY);

  const visualModules = [];
  for (const cur of rawVisualHeadings) {
    if (visualModules.length > 0 && Math.abs(cur.absY - visualModules[visualModules.length - 1].absY) < 110) continue;
    visualModules.push(cur);
  }
  for (let i = 0; i < visualModules.length; i += 1) {
    const m = visualModules[i];
    const yStart = i === 0 ? 0 : Math.max(0, m.absY - 220);
    const yEnd = i + 1 < visualModules.length ? visualModules[i + 1].absY - 60 : docH;
    const bandMedia = allRealMedia.filter((im) => im.absY >= yStart && im.absY < yEnd);
    const bandVideos = videos.filter((v) => v.absY >= yStart - 120 && v.absY < yEnd + 120);
    const bandCanvases = canvases.filter((c) => c.absY >= yStart - 220 && c.absY < yEnd + 120);
    const bandLayered = layeredDepthStages.filter((l) => l.absY >= yStart - 300 && l.absY < yEnd + 120);
    const largePhotos = bandMedia.filter((im) => im.tag === "img" && im.w >= 200 && im.h >= 140);
    const mediumAssets = bandMedia.filter((im) => im.tag === "img" && im.w >= 48 && im.w < 200);
    const hasScrubCanvas = bandCanvases.some((c) => c.role === "scroll-scrub-canvas");
    m.mediaInventory = {
      totalAssets: bandMedia.length,
      videoCount: bandVideos.length,
      videoRoles: Array.from(new Set(bandVideos.map((v) => v.role))),
      canvasScrubCount: bandCanvases.length,
      layeredDepthCount: bandLayered.length ? bandLayered[0].layerCount : 0,
      largePhotoCount: largePhotos.length,
      largeSizes: Array.from(new Set(largePhotos.map((x) => x.w + "x" + x.h))).slice(0, 5),
      mediumIconCount: mediumAssets.length,
      mediaDependency: hasScrubCanvas
        ? "scroll-scrub-canvas-or-video"
        : bandLayered.length > 0
          ? "multiplane-cutout-25d"
          : bandVideos.length > 0
            ? "video-and-photo-required"
            : largePhotos.length >= 3
              ? "thumbnails-or-cards-photo-required"
              : largePhotos.length >= 1
                ? "photo-required"
                : mediumAssets.length >= 4
                  ? "icons-or-logos-required"
                  : "ui-code-only",
    };
  }

  // 4. Spacing Base Unit GCD Detection
  const spacingSamples = [];
  for (const s of sections) {
    const ms = s.microSpacing || {};
    for (const v of [ms.sideMargin, ms.gapEyebrowToH, ms.gapHToBtn, parseFloat(ms.padTop || "0"), parseFloat(ms.padBottom || "0")]) {
      if (typeof v === "number" && v >= 8 && v <= 160) spacingSamples.push(Math.round(v));
    }
  }
  let spacingBaseUnit = null;
  if (spacingSamples.length >= 3) {
    let bestUnit = 8;
    let bestHits = 0;
    for (const u of [17, 16, 12, 10, 8]) {
      const hits = spacingSamples.filter((v) => v % u <= 1 || u - (v % u) <= 1).length;
      if (hits > bestHits) {
        bestHits = hits;
        bestUnit = u;
      }
    }
    spacingBaseUnit = { unitPx: bestUnit, matchedSamples: bestHits + "/" + spacingSamples.length };
  }

  const heroH1El = document.querySelector("h1");
  const heroTopOffsetPx = heroH1El ? Math.round(heroH1El.getBoundingClientRect().top + origScrollY) : null;
  const fullText = (document.body ? document.body.innerText : "").toLowerCase();
  const htmlLower = (document.body ? document.body.innerHTML : "").toLowerCase();
  const detectedBlocks = [];
  const interactionPatterns = [];
  if (heroH1El) detectedBlocks.push("hero");
  if (videos.length > 0) detectedBlocks.push("video-stage");
  if (stickyTracks.some((s) => s.parentHeightVh >= 1.5)) detectedBlocks.push("sticky-scrollytelling");
  if (/(?:pricing|per month|\/mo\b|billed annually|free plan|pro plan|enterprise plan)/i.test(fullText)) {
    detectedBlocks.push("pricing");
    if (/monthly|yearly|annual/i.test(fullText)) interactionPatterns.push("billing-cycle-toggle");
  }
  if (/frequently asked|faq\b/i.test(fullText) || document.querySelectorAll("details, [aria-expanded]").length >= 3) {
    detectedBlocks.push("faq-accordion");
    interactionPatterns.push("faq-accordion");
  }
  if (/testimonial|what .* say|loved by|trusted by|customers say/i.test(fullText)) detectedBlocks.push("testimonials-trust");
  if (/marquee/i.test(htmlLower)) detectedBlocks.push("infinite-marquee");
  if (/compare|before|after|vs\./i.test(fullText)) detectedBlocks.push("comparison");
  if (document.querySelectorAll('[role="tab"]').length >= 2) {
    detectedBlocks.push("interactive-tabs");
    interactionPatterns.push("tab-content-switch");
  }
  if (document.querySelector("footer")) detectedBlocks.push("footer");

  return {
    heroTopOffsetPx,
    spacingBaseUnit,
    visualModules,
    sections,
    componentRecipes,
    detectedBlocks,
    interactionPatterns,
  };
}
`;
