/**
 * Adaptive cinematic motion choreography for 16:9 HTML presentations.
 *
 * Design principles:
 * - Adaptive, never one-size-fits-all: selects `keynote` / `editorial` / `precision` / `none`
 *   from the deck aesthetic, reading mode, and explicit user intent.
 * - Export & QA safe: `@media (prefers-reduced-motion: reduce)`, `@media print`, and
 *   `[data-loom-audit]` immediately lock all elements to their crisp final visible state
 *   (zero `opacity: 0` traps for headless Playwright audit, PDF, or PPTX export).
 * - Idempotent: running twice produces identical HTML without duplicate styles or scripts.
 */

export type DeckMotionProfile = "keynote" | "editorial" | "precision" | "none";

export interface DeckMotionSelectionInput {
  readonly prompt?: string | undefined;
  readonly deckAesthetic?: string | undefined;
  readonly deckMode?: "speaker" | "balanced" | "reading" | undefined;
  /** Optional active `Deck DESIGN.md` so motion adapts to bespoke design systems rather than 6 hardcoded names. */
  readonly designSystemMarkdown?: string | undefined;
}

const NO_MOTION_RE =
  /(?:不要动效|无动效|关闭动效|静态\s*ppt|纯静态|no\s+motion|no\s+animation|static\s+only)/i;
const FORCE_KEYNOTE_MOTION_RE =
  /(?:发布会动效|电影动效|丝滑动效|酷炫动效|加动效|带动画|keynote\s+motion|cinematic\s+motion)/i;

const SPEC_KEYNOTE_RE =
  /(?:obsidian[- ]?keynote|avant[- ]?garde|polarity:\s*["']?dark["']?|发布会|新品发布|品牌战役|高张力|电影感|戏剧光影|keynote|launch|campaign)/i;
const SPEC_EDITORIAL_RE =
  /(?:editorial|quiet[- ]?luxury|gallery|museum|serif|Playfair|Cormorant|KingHwaOldSong|Zhuque|画册|社论|博物馆|静奢|温润纸面|书册)/i;
const SPEC_PRECISION_RE =
  /(?:swiss[- ]?grid|blueprint|technical|IBM Plex|JetBrains Mono|工程蓝图|瑞士网格|财报|精密网格|技术架构|系统方案|数据看板)/i;

export function selectDeckMotionProfile(input: DeckMotionSelectionInput): DeckMotionProfile {
  const prompt = (input.prompt ?? "").trim();
  if (NO_MOTION_RE.test(prompt)) {
    return "none";
  }
  if (FORCE_KEYNOTE_MOTION_RE.test(prompt)) {
    return "keynote";
  }
  const aesthetic = (input.deckAesthetic ?? "").trim();
  if (aesthetic === "科技发布会" || aesthetic === "先锋品牌视觉") {
    return "keynote";
  }
  if (aesthetic === "静奢画册" || aesthetic === "当代编辑社论") {
    return "editorial";
  }
  if (aesthetic === "国际瑞士网格" || aesthetic === "工程蓝图") {
    return "precision";
  }
  const spec = (input.designSystemMarkdown ?? "").trim();
  if (spec) {
    if (SPEC_PRECISION_RE.test(spec) && !SPEC_KEYNOTE_RE.test(spec)) {
      return "precision";
    }
    if (SPEC_EDITORIAL_RE.test(spec)) {
      return "editorial";
    }
    if (SPEC_KEYNOTE_RE.test(spec)) {
      return "keynote";
    }
  }
  if (input.deckMode === "speaker") {
    return "keynote";
  }
  if (input.deckMode === "reading") {
    return "precision";
  }
  return "editorial";
}

interface MotionProfileParams {
  readonly durationMs: number;
  readonly staggerMs: number;
  readonly shiftPx: number;
  readonly imgScaleFrom: number;
  readonly animateNumbers: boolean;
  readonly animateSvgStroke: boolean;
}

const PROFILE_PARAMS: Readonly<Record<Exclude<DeckMotionProfile, "none">, MotionProfileParams>> = {
  keynote: {
    durationMs: 480,
    staggerMs: 85,
    shiftPx: 14,
    imgScaleFrom: 1.035,
    animateNumbers: true,
    animateSvgStroke: true,
  },
  editorial: {
    durationMs: 540,
    staggerMs: 95,
    shiftPx: 7,
    imgScaleFrom: 1.02,
    animateNumbers: false,
    animateSvgStroke: true,
  },
  precision: {
    durationMs: 320,
    staggerMs: 55,
    shiftPx: 5,
    imgScaleFrom: 1.0,
    animateNumbers: true,
    animateSvgStroke: true,
  },
};

function buildDeckMotionStyleTag(profile: Exclude<DeckMotionProfile, "none">): string {
  const p = PROFILE_PARAMS[profile];
  return [
    `<style data-loom-deck-motion="${profile}">`,
    `@keyframes loomSlideEnter{from{opacity:0;transform:translate3d(0,${p.shiftPx}px,0)}to{opacity:1;transform:translate3d(0,0,0)}}`,
    `@keyframes loomImgSettle{from{opacity:0;transform:scale(${p.imgScaleFrom})}to{opacity:1;transform:scale(1)}}`,
    `.loom-slide.is-active [data-loom-anim="1"]{animation:loomSlideEnter ${p.durationMs}ms cubic-bezier(0.22,1,0.36,1) both}`,
    `.loom-slide.is-active [data-loom-anim="2"]{animation:loomSlideEnter ${p.durationMs}ms cubic-bezier(0.22,1,0.36,1) ${p.staggerMs}ms both}`,
    `.loom-slide.is-active [data-loom-anim="3"]{animation:loomSlideEnter ${p.durationMs}ms cubic-bezier(0.22,1,0.36,1) ${p.staggerMs * 2}ms both}`,
    `.loom-slide.is-active [data-loom-anim="img"]{animation:loomImgSettle ${Math.round(p.durationMs * 1.25)}ms cubic-bezier(0.22,1,0.36,1) ${Math.round(p.staggerMs * 0.6)}ms both}`,
    `.loom-slide [data-loom-z-bg]{position:relative;z-index:1}`,
    `.loom-slide [data-loom-z-fg]{position:relative;z-index:2}`,
    `@media (prefers-reduced-motion:reduce),print{`,
    `.loom-slide [data-loom-anim]{animation:none!important;opacity:1!important;transform:none!important}`,
    `}`,
    `html[data-loom-audit="1"] .loom-slide [data-loom-anim]{animation:none!important;opacity:1!important;transform:none!important}`,
    `</style>`,
  ].join("\n");
}

function buildDeckMotionScriptTag(profile: Exclude<DeckMotionProfile, "none">): string {
  const p = PROFILE_PARAMS[profile];
  const cfg = JSON.stringify({
    profile,
    durationMs: p.durationMs,
    animateNumbers: p.animateNumbers,
    animateSvgStroke: p.animateSvgStroke,
  });
  return [
    `<script data-loom-deck-motion="${profile}">`,
    `(function(){`,
    `var C=${cfg};`,
    `if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;`,
    `function isAuditMode(){return document.documentElement.getAttribute("data-loom-audit")==="1"||!!document.querySelector("style[data-loom-audit]");}`,
    `var slides=[].slice.call(document.querySelectorAll(".loom-slide"));`,
    `if(!slides.length)return;`,
    `function tagSlide(s){`,
    `  if(s.dataset.loomMotionTagged==="1")return;`,
    `  s.dataset.loomMotionTagged="1";`,
    `  var root=s.querySelector("[data-loom-slide-root]")||s;`,
    `  var kids=[].slice.call(root.children).filter(function(el){`,
    `    return el.tagName!=="STYLE"&&el.tagName!=="SCRIPT"&&!el.hasAttribute("data-slide-footer")&&el.tagName!=="FOOTER";`,
    `  });`,
    `  kids.forEach(function(el,idx){`,
    `    if(el.hasAttribute("data-loom-anim"))return;`,
    `    if(el.tagName==="IMG"||(el.querySelector("img")&&el.textContent.trim().length<24)){el.setAttribute("data-loom-anim","img");return;}`,
    `    el.setAttribute("data-loom-anim",String(Math.min(3,idx+1)));`,
    `  });`,
    `}`,
    `function animateSvgStrokes(s){`,
    `  if(!C.animateSvgStroke||isAuditMode())return;`,
    `  var svgs=[].slice.call(s.querySelectorAll("svg[data-loom-chart],svg[data-loom-diagram]"));`,
    `  svgs.forEach(function(svg){`,
    `    var paths=[].slice.call(svg.querySelectorAll("path,line,polyline")).slice(0,24);`,
    `    paths.forEach(function(el){`,
    `      try{`,
    `        var st=getComputedStyle(el);`,
    `        if(!st.stroke||st.stroke==="none")return;`,
    `        if(st.strokeDasharray&&st.strokeDasharray!=="none")return;`,
    `        var len=typeof el.getTotalLength==="function"?el.getTotalLength():0;`,
    `        if(!len||len<24||len>2200)return;`,
    `        el.style.transition="none";`,
    `        el.style.strokeDasharray=String(len);`,
    `        el.style.strokeDashoffset=String(len);`,
    `        el.getBoundingClientRect();`,
    `        el.style.transition="stroke-dashoffset "+Math.round(C.durationMs*1.35)+"ms cubic-bezier(0.22,1,0.36,1) 120ms";`,
    `        el.style.strokeDashoffset="0";`,
    `      }catch(e){}`,
    `    });`,
    `  });`,
    `}`,
    `function animateBigNumbers(s){`,
    `  if(!C.animateNumbers||isAuditMode())return;`,
    `  var nodes=[].slice.call(s.querySelectorAll("div,span,p,h1,h2,h3,strong"));`,
    `  var count=0;`,
    `  nodes.forEach(function(el){`,
    `    if(count>=4||el.children.length>0||el.closest("svg")||el.closest("[data-slide-footer]"))return;`,
    `    var fs=parseFloat(getComputedStyle(el).fontSize)||0;`,
    `    if(fs<44)return;`,
    `    var raw=(el.dataset.loomNumRaw||el.textContent||"").trim();`,
    `    if(!raw||raw.length>14)return;`,
    `    if(/[:/]/.test(raw))return;`,
    `    if(/^(?:0?[1-9]|1[0-2])\\.(?:0[1-9]|[12]\\d|3[01])$/.test(raw))return;`,
    `    var m=/^([+\\-¥$€]?)(\\d+(?:,\\d{3})*(?:\\.\\d+)?)(.*)$/.exec(raw);`,
    `    if(!m)return;`,
    `    if(/[0-9:/]/.test(m[3]))return;`,
    `    var numStr=m[2].replace(/,/g,"");`,
    `    var target=parseFloat(numStr);`,
    `    if(!isFinite(target)||target===0)return;`,
    `    if(!m[1]&&!m[3].trim()&&target>=1900&&target<=2099&&Number.isInteger(target))return;`,
    `    el.dataset.loomNumRaw=raw;`,
    `    count++;`,
    `    var prefix=m[1],suffix=m[3],hasComma=m[2].indexOf(",")>=0;`,
    `    var decimals=(numStr.split(".")[1]||"").length;`,
    `    var dur=Math.max(360,Math.min(680,C.durationMs+140));`,
    `    var t0=performance.now();`,
    `    function fmt(v){`,
    `      var s2=decimals>0?v.toFixed(decimals):String(Math.round(v));`,
    `      if(hasComma){var parts=s2.split(".");parts[0]=parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g,",");s2=parts.join(".");}`,
    `      return prefix+s2+suffix;`,
    `    }`,
    `    function step(now){`,
    `      if(isAuditMode()){el.textContent=raw;return;}`,
    `      var k=Math.min(1,(now-t0)/dur);`,
    `      var eased=1-Math.pow(1-k,3);`,
    `      el.textContent=k>=1?raw:fmt(target*eased);`,
    `      if(k<1)requestAnimationFrame(step);`,
    `    }`,
    `    requestAnimationFrame(step);`,
    `  });`,
    `}`,
    `function snapToFinalState(){`,
    `  [].slice.call(document.querySelectorAll("[data-loom-num-raw]")).forEach(function(el){`,
    `    if(el.dataset.loomNumRaw)el.textContent=el.dataset.loomNumRaw;`,
    `  });`,
    `  [].slice.call(document.querySelectorAll("svg path,svg line,svg polyline")).forEach(function(el){`,
    `    if(el.style&&el.style.strokeDashoffset){el.style.transition="none";el.style.strokeDashoffset="0";}`,
    `  });`,
    `}`,
    `function runForSlide(s){`,
    `  if(!s||!s.classList.contains("is-active"))return;`,
    `  tagSlide(s);`,
    `  if(isAuditMode()){snapToFinalState();return;}`,
    `  animateSvgStrokes(s);`,
    `  animateBigNumbers(s);`,
    `}`,
    `var auditMo=new MutationObserver(function(){if(isAuditMode())snapToFinalState();});`,
    `auditMo.observe(document.documentElement,{attributes:true,attributeFilter:["data-loom-audit"]});`,
    `var mo=new MutationObserver(function(muts){`,
    `  muts.forEach(function(m){`,
    `    if(m.type==="attributes"&&m.attributeName==="class"&&m.target.classList.contains("is-active")){`,
    `      runForSlide(m.target);`,
    `    }`,
    `  });`,
    `});`,
    `slides.forEach(function(s){tagSlide(s);mo.observe(s,{attributes:true,attributeFilter:["class"]});});`,
    `var firstActive=slides.find(function(s){return s.classList.contains("is-active");})||slides[0];`,
    `if(firstActive)runForSlide(firstActive);`,
    `})();`,
    `</script>`,
  ].join("\n");
}

export interface InjectDeckMotionResult {
  readonly html: string;
  readonly profile: DeckMotionProfile;
  readonly injected: boolean;
}

const EXPORT_SAFETY_GUARD_STYLE = [
  `<style data-loom-deck-motion="authored-guard">`,
  `@media (prefers-reduced-motion:reduce),print{`,
  `.loom-slide *,.loom-slide [data-loom-anim]{animation:none!important;transition:none!important;opacity:1!important;transform:none!important}`,
  `}`,
  `html[data-loom-audit="1"] .loom-slide *,html[data-loom-audit="1"] .loom-slide [data-loom-anim]{animation:none!important;transition:none!important;opacity:1!important;transform:none!important}`,
  `</style>`,
].join("\n");

/** Detects bespoke author-written slide choreography so fallback fade-up never double-stacks over it. */
function hasBespokeAuthoredDeckMotion(html: string): boolean {
  const hasSlideKeyframes = /@keyframes\s+[a-z0-9_-]+/i.test(html);
  const targetsActiveSlide = /\.loom-slide\.is-active\b[^{]*\{[^}]*\banimation\s*:/i.test(html);
  const hasExplicitAnimAttr = /\bdata-loom-anim\s*=/i.test(html);
  return (hasSlideKeyframes && targetsActiveSlide) || (hasSlideKeyframes && hasExplicitAnimAttr);
}

/**
 * Injects an idempotent, adaptive, export-safe motion choreography layer into a presentation HTML document.
 * When the slide author already wrote bespoke choreography guided by the shared Motion Director skill,
 * preserves it verbatim and injects ONLY the lightweight print/reduced-motion/audit final-state guard.
 */
export function injectAdaptiveDeckMotionIntoHtml(
  html: string,
  options: { readonly profile: DeckMotionProfile },
): InjectDeckMotionResult {
  if (!html || options.profile === "none") {
    return { html, profile: options.profile, injected: false };
  }
  if (/data-loom-deck-motion=/i.test(html)) {
    return { html, profile: options.profile, injected: false };
  }
  if (!/loom-slide/i.test(html)) {
    return { html, profile: options.profile, injected: false };
  }

  if (hasBespokeAuthoredDeckMotion(html)) {
    const out = /<\/head>/i.test(html)
      ? html.replace(/<\/head>/i, `${EXPORT_SAFETY_GUARD_STYLE}\n</head>`)
      : `${EXPORT_SAFETY_GUARD_STYLE}\n${html}`;
    return { html: out, profile: options.profile, injected: true };
  }

  const styleTag = buildDeckMotionStyleTag(options.profile);
  const scriptTag = buildDeckMotionScriptTag(options.profile);
  let out = html;

  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${styleTag}\n</head>`);
  } else {
    out = `${styleTag}\n${out}`;
  }

  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${scriptTag}\n</body>`);
  } else {
    out = `${out}\n${scriptTag}`;
  }

  return { html: out, profile: options.profile, injected: true };
}
