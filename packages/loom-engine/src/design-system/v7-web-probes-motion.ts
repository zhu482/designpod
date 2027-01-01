/**
 * Browser-side V7.7 Motion & Media Forensic Probes (`probeMotionAndMedia`),
 * 24-Step Scroll-Delta Motion Tracker, and Interactive Hover Snapshot Helpers.
 */

export const V7_PROBE_MOTION_MEDIA_FN = String.raw`
function probeMotionAndMedia(ctx) {
  const { vw, vh, origScrollY } = ctx;
  const motionLibsDetail = {
    gsap: Boolean(window.gsap),
    scrollTrigger: Boolean(window.ScrollTrigger && typeof window.ScrollTrigger.getAll === "function"),
    lenis: Boolean(
      window.Lenis ||
      document.documentElement.classList.contains("lenis") ||
      document.querySelector('script[src*="lenis" i]'),
    ),
    splitText: Boolean(window.SplitText || document.querySelector('script[src*="SplitText" i]')),
    drawSvg: Boolean(window.DrawSVGPlugin || document.querySelector('script[src*="DrawSVG" i]')),
    draggable: Boolean(
      window.Draggable ||
      document.querySelector('[data-draggable-marquee-init], script[src*="Draggable" i]'),
    ),
    three: Boolean(window.THREE),
    framer: Boolean(document.querySelector("[data-framer-appear-id], [data-framer-name]")),
    hlsVideo: Boolean(
      window.Hls ||
      document.querySelector('[data-bunny-background-init], [data-player-src*=".m3u8"]'),
    ),
  };

  const motionLibs = [];
  if (motionLibsDetail.gsap) motionLibs.push("GSAP");
  if (motionLibsDetail.scrollTrigger) motionLibs.push("ScrollTrigger");
  if (motionLibsDetail.lenis) motionLibs.push("Lenis");
  if (motionLibsDetail.splitText) motionLibs.push("SplitText");
  if (motionLibsDetail.drawSvg) motionLibs.push("DrawSVG");
  if (motionLibsDetail.draggable) motionLibs.push("Draggable");
  if (motionLibsDetail.three) motionLibs.push("Three.js");
  if (motionLibsDetail.framer) motionLibs.push("Framer-Motion");
  if (motionLibsDetail.hlsVideo) motionLibs.push("HLS-Video");
  if (document.querySelector("[data-aos]")) motionLibs.push("AOS");

  const scrollTriggers = [];
  if (motionLibsDetail.scrollTrigger) {
    try {
      const extractVars = (vars) => {
        const v = {};
        if (!vars) return v;
        for (const key of [
          "x", "y", "xPercent", "yPercent", "scale", "opacity", "rotation",
          "clipPath", "strokeDashoffset", "autoAlpha", "duration", "ease", "stagger",
        ]) {
          if (vars[key] !== undefined) v[key] = typeof vars[key] === "function" ? "fn()" : vars[key];
        }
        return v;
      };
      const fmtTargets = (arr) =>
        (arr || []).slice(0, 3).map((el) => {
          if (!el || !el.tagName) return String(el);
          const cls = el.className && typeof el.className === "string"
            ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
            : "";
          return el.tagName.toLowerCase() + cls;
        });
      for (const st of window.ScrollTrigger.getAll()) {
        const trig = st.trigger;
        const anim = st.animation;
        let targets = [];
        try {
          if (anim && typeof anim.getChildren === "function") {
            targets = anim.getChildren(true, true, false).slice(0, 10).map((k) => ({
              targets: fmtTargets(k.targets ? k.targets() : []),
              vars: extractVars(k.vars),
            }));
          } else if (anim && anim.vars) {
            targets = [{ targets: fmtTargets(anim.targets ? anim.targets() : []), vars: extractVars(anim.vars) }];
          }
        } catch {}
        const tr = trig && trig.getBoundingClientRect ? trig.getBoundingClientRect() : null;
        scrollTriggers.push({
          trigger: trig && trig.tagName
            ? trig.tagName.toLowerCase() + "." + String(trig.className || "").trim().split(/\s+/).slice(0, 2).join(".")
            : null,
          triggerTopVh: tr ? +((tr.top + origScrollY) / vh).toFixed(2) : null,
          triggerHeightVh: tr ? +(tr.height / vh).toFixed(2) : null,
          startVh: +((st.start || 0) / vh).toFixed(2),
          endVh: +((st.end || 0) / vh).toFixed(2),
          scrub: st.vars && st.vars.scrub !== undefined ? st.vars.scrub : false,
          pin: Boolean(st.pin),
          pinEl: st.pin && st.pin.tagName
            ? st.pin.tagName.toLowerCase() + "." + String(st.pin.className || "").trim().split(/\s+/).slice(0, 2).join(".")
            : null,
          hasOnUpdate: Boolean(st.vars && st.vars.onUpdate),
          targets: targets.filter((t) => t.targets.length > 0 || Object.keys(t.vars).length > 0),
        });
      }
    } catch {}
  }

  const videos = [];
  const seenVidKeys = new Set();
  for (const el of document.querySelectorAll("video, [data-bunny-background-init], [data-bunny-lightbox-src], [data-player-src]")) {
    const r = el.getBoundingClientRect();
    const absY = Math.round(r.top + origScrollY);
    const yVh = +(absY / vh).toFixed(2);
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (w < 60 || h < 40) continue;
    const isVideoTag = el.tagName === "VIDEO";
    const host = el.closest("[data-bunny-background-init], [data-bunny-player-init], [data-bunny-lightbox-init], [data-bunny-lightbox-src], [data-media-init]") || el;
    const src =
      (isVideoTag ? el.currentSrc || el.src || el.getAttribute("data-src") : "") ||
      host.getAttribute("data-player-src") ||
      host.getAttribute("data-bunny-lightbox-src") ||
      "";
    const isLightbox = Boolean(
      host.hasAttribute("data-bunny-lightbox-src") ||
      host.hasAttribute("data-bunny-lightbox-init") ||
      /lightbox|showreel/i.test(String(host.className || "")),
    );
    const isAutoplay = Boolean(
      (isVideoTag && (el.autoplay || !el.paused)) ||
      host.getAttribute("data-player-autoplay") === "true" ||
      host.getAttribute("data-media-mode") === "autoplay",
    );
    const isOnce = host.getAttribute("data-media-mode") === "once";
    const fullBleed = w >= vw * 0.88 && h >= vh * 0.65;
    const srcHintShort = src ? (src.split("/").pop() || "").slice(0, 32) : "";
    const key = Math.round(absY / 40) + ":" + Math.round(r.left / 40) + ":" + w + "x" + h + ":" + srcHintShort + ":" + (isLightbox ? "lb" : "v");
    if (seenVidKeys.has(key)) continue;
    seenVidKeys.add(key);
    const role = isLightbox && !fullBleed
      ? "mini-showreel-lightbox-trigger"
      : isLightbox && fullBleed
        ? "fullscreen-lightbox-player"
        : fullBleed && isOnce
          ? "hero-intro-video"
          : fullBleed
            ? "ambient-loop-fullbleed"
            : "inline-video-card";
    videos.push({
      role,
      cls: String(el.className || host.className || "").slice(0, 60),
      absY,
      yVh,
      w,
      h,
      aspect: h > 0 ? +(w / h).toFixed(2) : 0,
      fullBleed,
      autoplay: isAutoplay,
      loop: Boolean(isVideoTag && el.loop),
      duration: isVideoTag && Number.isFinite(el.duration) ? +el.duration.toFixed(2) : 0,
      hasHlsOrStream: /\.m3u8/i.test(src) || host.hasAttribute("data-bunny-background-init"),
      srcHint: src ? (src.split("/").pop() || "").slice(0, 64) : "",
    });
  }

  const canvases = [];
  for (const c of document.querySelectorAll("canvas")) {
    const r = c.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (w < 240 || h < 180) continue;
    const absY = Math.round(r.top + origScrollY);
    const stickyPar = c.closest('[class*="sticky" i]');
    const stickyAnc = c.closest("section") || (stickyPar ? stickyPar.parentElement : null);
    const insideSticky = Boolean(stickyPar || (stickyAnc && stickyAnc.getBoundingClientRect().height >= vh * 1.6));
    canvases.push({
      role: insideSticky && w >= vw * 0.8 ? "scroll-scrub-canvas" : "interactive-canvas",
      cls: String(c.className || "").slice(0, 60),
      parentCls: c.parentElement ? String(c.parentElement.className || "").slice(0, 60) : "",
      absY,
      yVh: +(absY / vh).toFixed(2),
      w,
      h,
      insideSticky,
      trackHeightVh: stickyAnc ? +(stickyAnc.getBoundingClientRect().height / vh).toFixed(2) : +(h / vh).toFixed(2),
    });
  }

  const layeredDepthStages = [];
  const seenLayerContainers = new Set();
  for (const container of document.querySelectorAll('[data-parallax-layers], section, [class*="parallax" i]')) {
    if (seenLayerContainers.has(container)) continue;
    const cr = container.getBoundingClientRect();
    if (cr.width < vw * 0.7 || cr.height < 520) continue;
    const imgs = Array.from(container.querySelectorAll("img")).filter((img) => {
      const ir = img.getBoundingClientRect();
      const ics = getComputedStyle(img);
      const pcs = img.parentElement ? getComputedStyle(img.parentElement) : null;
      return ir.width >= vw * 0.45 && ir.height >= 260 && ics.display !== "none" && ics.visibility !== "hidden" && parseFloat(ics.opacity || "1") >= 0.5 && (!pcs || parseFloat(pcs.opacity || "1") >= 0.5);
    });
    if (imgs.length < 2 || imgs.length > 8) continue;
    let overlaps = 0;
    for (let i = 0; i < imgs.length; i += 1) {
      const a = imgs[i].getBoundingClientRect();
      for (let j = i + 1; j < imgs.length; j += 1) {
        const b = imgs[j].getBoundingClientRect();
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        const minArea = Math.min(a.width * a.height, b.width * b.height);
        if (minArea > 0 && (ox * oy) / minArea >= 0.3) overlaps += 1;
      }
    }
    if (overlaps === 0 && !container.hasAttribute("data-parallax-layers")) continue;
    const absY = Math.round(cr.top + origScrollY);
    if (layeredDepthStages.some((prev) => Math.abs(prev.absY - absY) < 320)) continue;
    seenLayerContainers.add(container);
    layeredDepthStages.push({
      cls: String(container.className || "").slice(0, 60),
      absY,
      yVh: +(absY / vh).toFixed(2),
      heightVh: +(cr.height / vh).toFixed(2),
      layerCount: imgs.length,
      hasSandwichedTitle: Boolean(container.querySelector('h1, h2, [class*="title" i]')),
      layers: imgs.slice(0, 6).map((img) => {
        const ir = img.getBoundingClientRect();
        const srcStr = img.currentSrc || img.src || "";
        const plHost = img.closest("[data-parallax-layer]");
        return {
          cls: String(img.className || "").slice(0, 48),
          parallaxLayer: img.getAttribute("data-parallax-layer") || (plHost ? plHost.getAttribute("data-parallax-layer") : null),
          size: Math.round(ir.width) + "x" + Math.round(ir.height),
          srcName: decodeURIComponent(srcStr.split("/").pop() || "").slice(0, 56),
        };
      }),
    });
  }

  return { motionLibs, motionLibsDetail, scrollTriggers, videos, canvases, layeredDepthStages };
}
`;

export const V7_SCROLL_DELTA_SCRIPT = String.raw`(async () => {
  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  const docH = Math.min(
    Math.max(
      document.documentElement.scrollHeight || 0,
      document.body ? document.body.scrollHeight : 0,
      vh,
    ),
    32000,
  );
  const candidates = [];
  let uid = 0;
  const seenSpanClasses = {};

  for (const el of document.querySelectorAll("section, article, img, video, svg, div, span, p")) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const cls = el.className && typeof el.className === "string" ? el.className : String(el.className || "");
    const isInlineAnim = el.tagName === "SPAN" || el.tagName === "P";
    if (isInlineAnim) {
      const hasInlineMotion =
        cs.translate !== "none" ||
        cs.scale !== "none" ||
        cs.rotate !== "none" ||
        cs.transform !== "none" ||
        cs.filter !== "none" ||
        cs.opacity !== "1" ||
        (cs.transition && cs.transition.includes("cubic-bezier"));
      if (!hasInlineMotion || r.width < 12 || r.height < 10) continue;
      const clsKey = cls.split(/\s+/).slice(0, 2).join(".") || el.tagName;
      seenSpanClasses[clsKey] = (seenSpanClasses[clsKey] || 0) + 1;
      if (seenSpanClasses[clsKey] > 3) continue;
    } else {
      if (r.width < 90 || r.height < 55) continue;
      const isGiantStage = r.width > vw + 600 || r.height > 2800;
      const giantInteresting =
        isGiantStage &&
        (cs.scale !== "none" ||
          cs.rotate !== "none" ||
          cs.transform !== "none" ||
          cs.filter !== "none" ||
          /dial|orb|glow|bg|canvas|stage|hero/i.test(cls));
      if (isGiantStage && !giantInteresting) continue;
      const interesting =
        giantInteresting ||
        cs.transform !== "none" ||
        cs.translate !== "none" ||
        cs.scale !== "none" ||
        cs.rotate !== "none" ||
        cs.filter !== "none" ||
        cs.willChange !== "auto" ||
        cs.opacity !== "1" ||
        cs.clipPath !== "none" ||
        el.tagName === "IMG" ||
        el.tagName === "VIDEO" ||
        /card|key|keyboard|hero|stage|marquee|parallax|sticky|layer|slide|grid|reveal|dial|plan|faq|hand|blur/i.test(
          cls,
        );
      if (!interesting) continue;
    }
    if (candidates.length >= 340) break;
    uid += 1;
    const id = "v7m" + uid;
    el.dataset.__v7m = id;
    candidates.push({
      id,
      tag: el.tagName.toLowerCase(),
      cls: cls.slice(0, 60),
      text: (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 42),
      w: Math.round(r.width),
      h: Math.round(r.height),
      yVh: +((r.top + window.scrollY) / vh).toFixed(2),
      samples: [],
    });
  }

  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const y = Math.round(Math.max(0, docH - vh) * (i / steps));
    window.scrollTo({ top: y, behavior: "instant" });
    await new Promise((r) => setTimeout(r, 140));
    for (const c of candidates) {
      const el = document.querySelector('[data-__v7m="' + c.id + '"]');
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom < -400 || r.top > vh + 400) continue;
      const cs = getComputedStyle(el);
      c.samples.push({
        y,
        t: cs.transform,
        tr: cs.translate || "none",
        sc: cs.scale || "none",
        ro: cs.rotate || "none",
        op: +parseFloat(cs.opacity || "1").toFixed(3),
        flt: cs.filter,
        clip: cs.clipPath !== "none" ? cs.clipPath.slice(0, 50) : "none",
      });
    }
  }
  window.scrollTo({ top: 0, behavior: "instant" });

  const animated = [];
  for (const c of candidates) {
    if (c.samples.length < 2) continue;
    const ts = new Set(c.samples.map((s) => s.t));
    const trs = new Set(c.samples.map((s) => s.tr));
    const scs = new Set(c.samples.map((s) => s.sc));
    const ros = new Set(c.samples.map((s) => s.ro));
    const ops = new Set(c.samples.map((s) => s.op));
    const flts = new Set(c.samples.map((s) => s.flt));
    const clips = new Set(c.samples.map((s) => s.clip));
    const score =
      (ts.size > 1 ? ts.size : 0) +
      (trs.size > 1 ? trs.size : 0) +
      (scs.size > 1 ? scs.size : 0) +
      (ros.size > 1 ? ros.size : 0) +
      (ops.size > 1 ? ops.size : 0) +
      (flts.size > 1 ? flts.size : 0) +
      (clips.size > 1 ? clips.size : 0);
    if (score > 0) {
      animated.push({
        tag: c.tag,
        cls: c.cls,
        text: c.text,
        size: c.w + "x" + c.h,
        yVh: c.yVh,
        score,
        tSteps: ts.size,
        trSteps: trs.size,
        scSteps: scs.size,
        roSteps: ros.size,
        opSteps: ops.size,
        fltSteps: flts.size,
        clipSteps: clips.size,
        first: c.samples[0],
        mid: c.samples[Math.floor(c.samples.length / 2)],
        last: c.samples[c.samples.length - 1],
      });
    }
  }
  animated.sort((a, b) => b.score - a.score);

  const hoverTargets = [];
  for (const el of document.querySelectorAll('a, button, article, [class*="card" i]')) {
    const r = el.getBoundingClientRect();
    if (r.top < 20 || r.top > vh * 2.5 || r.width < 60 || r.height < 28 || r.width > 640) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    if (!cs.transitionDuration || cs.transitionDuration === "0s") continue;
    const hid = "v7h" + (hoverTargets.length + 1);
    el.dataset.__v7h = hid;
    hoverTargets.push({
      id: hid,
      tag: el.tagName.toLowerCase(),
      cls: String(el.className || "").slice(0, 48),
      text: (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 32),
      transition:
        cs.transitionProperty.slice(0, 40) +
        " " +
        cs.transitionDuration +
        " " +
        cs.transitionTimingFunction.slice(0, 40),
    });
    if (hoverTargets.length >= 6) break;
  }

  return JSON.stringify({
    animatedCount: animated.length,
    topAnimated: animated.slice(0, 28),
    hoverTargets,
  });
})()`;

export function buildHoverStyleSnapshotScript(hoverId: string): string {
  const safeId = hoverId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `(() => {
    const el = document.querySelector('[data-__v7h="${safeId}"]');
    if (!el) return "null";
    const cs = getComputedStyle(el);
    return JSON.stringify({
      transform: cs.transform,
      boxShadow: cs.boxShadow,
      backgroundColor: cs.backgroundColor,
      color: cs.color,
      borderColor: cs.borderTopColor,
      opacity: cs.opacity,
    });
  })()`;
}
