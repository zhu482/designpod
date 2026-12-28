/**
 * Code-Layer Static & Bundle Analyzer.
 *
 * Captures loaded CSS stylesheets and JS bundles via Playwright network interception
 * and extracts structured motion-engineering parameters (NEVER copying upstream source code):
 *  - Spring physics clusters (stiffness, damping, mass, bounce)
 *  - Easing curves (cubic-bezier, linear(), named GSAP/Framer eases)
 *  - ScrollTrigger / Lenis / ViewTimeline configurations
 *  - Keyframe & Houdini @property definitions from raw CSS payloads
 *  - Motion architecture cues (split-flap, canvas topology/mesh, heatmap/chart, terminal/typewriter, etc.)
 */

export function attachCodeNetworkCollector(page, targetOrigin) {
  const cssPayloads = [];
  const jsPayloads = [];
  let totalJsBytes = 0;
  let totalCssBytes = 0;
  const MAX_JS_BYTES = 3_500_000;
  const MAX_CSS_BYTES = 1_500_000;

  page.on("response", async (res) => {
    try {
      const url = res.url();
      const status = res.status();
      if (status < 200 || status >= 300) return;
      const ct = (res.headers()["content-type"] || "").toLowerCase();
      const isSameOrigin = url.startsWith(targetOrigin) || url.includes("/_next/") || url.includes("/assets/");
      if (!isSameOrigin) return;

      if (ct.includes("text/css") || url.endsWith(".css")) {
        if (totalCssBytes >= MAX_CSS_BYTES) return;
        const text = await res.text().catch(() => "");
        if (!text) return;
        totalCssBytes += text.length;
        cssPayloads.push({ url: url.split("?")[0], bytes: text.length, text });
      } else if (ct.includes("javascript") || ct.includes("ecmascript") || url.endsWith(".js") || url.endsWith(".mjs")) {
        if (totalJsBytes >= MAX_JS_BYTES) return;
        const text = await res.text().catch(() => "");
        if (!text || text.length > 1_200_000) return;
        totalJsBytes += text.length;
        jsPayloads.push({ url: url.split("?")[0], bytes: text.length, text });
      }
    } catch {
      // Ignore aborted or opaque responses
    }
  });

  return {
    getStats: () => ({
      cssFiles: cssPayloads.length,
      cssBytes: totalCssBytes,
      jsFiles: jsPayloads.length,
      jsBytes: totalJsBytes,
    }),
    analyze: () => analyzeCapturedCode({ cssPayloads, jsPayloads }),
  };
}

function uniq(arr, limit = 24) {
  return [...new Set(arr)].slice(0, limit);
}

export function analyzeCapturedCode({ cssPayloads, jsPayloads }) {
  const springConfigs = [];
  const seenSprings = new Set();
  const cubicBeziers = [];
  const gsapEases = [];
  const scrollTriggerConfigs = [];
  const cssKeyframeNames = [];
  const cssScrollDrivenSnippets = [];
  const namedAnimationModules = [];
  const stateMachineSteps = [];
  const librarySignals = new Set();
  const patternCues = {
    splitFlap3d: false,
    canvasParticleOrMesh: false,
    webglOrShader: false,
    scrollRailOrProgress: false,
    tabSwitcherMorph: false,
    observabilityCharts: false,
    terminalOrTypewriter: false,
    borderConicGlow: false,
    elasticSpringScale: false,
    stackedLayerDepth: false,
  };

  // 1. Analyze CSS payloads
  for (const file of cssPayloads) {
    const t = file.text;

    for (const m of t.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)) {
      if (!m[1].startsWith("tw-")) cssKeyframeNames.push(m[1]);
    }
    for (const m of t.matchAll(/cubic-bezier\(\s*[-0-9.]+\s*,\s*[-0-9.]+\s*,\s*[-0-9.]+\s*,\s*[-0-9.]+\s*\)/g)) {
      cubicBeziers.push(m[0].replace(/\s+/g, ""));
    }
    for (const m of t.matchAll(/animation-timeline\s*:\s*([^;}{]+)/g)) {
      cssScrollDrivenSnippets.push(m[1].trim().slice(0, 80));
      librarySignals.add("css-scroll-driven");
      patternCues.scrollRailOrProgress = true;
    }
    if (/conic-gradient|@property\s+--[a-z0-9_-]*angle|border-spin|glow-rotate/i.test(t)) {
      patternCues.borderConicGlow = true;
    }
    if (/preserve-3d|rotateX\(180deg\)|backface-visibility/i.test(t)) {
      patternCues.splitFlap3d = true;
    }
  }

  // 2. Analyze JS bundle payloads for physics constants, motion libraries & component state machines
  for (const file of jsPayloads) {
    const t = file.text;
    const baseName = file.url.split("/").pop() || "";

    // Capture dedicated animation/choreography component chunks (e.g. ScaleAndGrowAnimation, MonitorAndObserveAnimation, SplitBoard)
    if (/(anim|motion|scroll|split|board|hero|showcase|stage|canvas|webgl|shader|scene|transition)/i.test(baseName)) {
      const steps = [...t.matchAll(/\bstep\s*:\s*[`"']([a-z0-9_-]{2,32})[`"']/gi)].map((m) => m[1]);
      const sheetMatch = /sheetName\s*:\s*[`"']([^`"']{2,60})[`"']/.exec(t);
      const trackNames = [...t.matchAll(/\ba\(\s*[`"']([^`"']{3,48})[`"']\s*\)/g)].map((m) => m[1]).slice(0, 16);
      const localTransitions = [...t.matchAll(/transition\s*:\s*\{[^{}]{0,120}\}/g)].map((m) => m[0].slice(0, 100)).slice(0, 8);
      if (steps.length >= 2 || sheetMatch || trackNames.length >= 2 || localTransitions.length >= 2) {
        namedAnimationModules.push({
          chunk: baseName,
          bytes: file.bytes,
          theatreSheet: sheetMatch ? sheetMatch[1] : undefined,
          steps: uniq(steps, 20),
          trackNames: uniq(trackNames, 16),
          transitions: uniq(localTransitions, 8),
        });
        for (const s of steps) stateMachineSteps.push(s);
      }
    }

    // Library detection
    if (/TheatreEditor|sheetName|theatre/i.test(t)) {
      librarySignals.add("theatre-js");
    }
    if (/framer-motion|useScroll|useSpring|useTransform|AnimatePresence|layoutId/.test(t)) {
      librarySignals.add("framer-motion");
    }
    if (/ScrollTrigger|gsap\.to|gsap\.fromTo|gsap\.timeline/.test(t)) {
      librarySignals.add("gsap");
    }
    if (/Lenis|lenis-smooth/.test(t)) {
      librarySignals.add("lenis");
    }
    if (/WebGLRenderingContext|ShaderMaterial|createShader|gl_FragColor|THREE\./.test(t)) {
      librarySignals.add("webgl-three");
      patternCues.webglOrShader = true;
    }
    if (/requestAnimationFrame|getContext\(["']2d["']\)/.test(t)) {
      librarySignals.add("canvas-2d-raf");
    }

    // Spring physics objects: { stiffness: 300, damping: 24, mass: 1 }
    for (const m of t.matchAll(/\{[^{}]{0,120}\bstiffness\s*:\s*(\d+(?:\.\d+)?)[^{}]{0,120}\bdamping\s*:\s*(\d+(?:\.\d+)?)(?:[^{}]{0,80}\bmass\s*:\s*(\d+(?:\.\d+)?))?[^{}]{0,80}\}/g)) {
      const stiffness = Number(m[1]);
      const damping = Number(m[2]);
      const mass = m[3] ? Number(m[3]) : 1;
      const key = `${stiffness}/${damping}/${mass}`;
      if (!seenSprings.has(key) && stiffness >= 20 && stiffness <= 2000 && damping >= 1 && damping <= 200) {
        seenSprings.add(key);
        springConfigs.push({ stiffness, damping, mass });
        patternCues.elasticSpringScale = true;
      }
      if (springConfigs.length >= 20) break;
    }

    // Framer array cubic-beziers: ease:[0.22,1,0.36,1]
    for (const m of t.matchAll(/\bease\s*:\s*\[\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\]/g)) {
      cubicBeziers.push(`cubic-bezier(${m[1]},${m[2]},${m[3]},${m[4]})`);
    }

    // Named GSAP / Framer eases
    for (const m of t.matchAll(/\bease\s*:\s*["'](power[1-4]\.(?:in|out|inOut)|expo\.(?:in|out|inOut)|back\.(?:in|out|inOut)|elastic\.(?:in|out)|circ\.(?:in|out|inOut)|easeInOut|easeOut|anticipate)["']/g)) {
      gsapEases.push(m[1]);
    }

    // ScrollTrigger configs
    for (const m of t.matchAll(/scrollTrigger\s*:\s*\{[^{}]{0,220}\}/g)) {
      if (scrollTriggerConfigs.length < 10) {
        scrollTriggerConfigs.push(m[0].replace(/\s+/g, " ").slice(0, 180));
      }
    }

    // Domain motion pattern cues
    if (/split-?flap|flipBoard|flapChar|rotateX\(/i.test(t)) patternCues.splitFlap3d = true;
    if (/getContext\(["']2d["']\)/.test(t) && /(particle|dot|mesh|beam|packet|pulse|lattice|grid)/i.test(t)) {
      patternCues.canvasParticleOrMesh = true;
    }
    if (/layoutId|TabsList|role:["']tab["']|activeTab/i.test(t)) patternCues.tabSwitcherMorph = true;
    if (/heatmap|latency|timeseries|sparkline|telemetry|logLines|chart/i.test(t)) patternCues.observabilityCharts = true;
    if (/typewriter|terminal|cursorBlink|prompt|stdin/i.test(t)) patternCues.terminalOrTypewriter = true;
    if (/stack|depth|parallax|clone|layer/i.test(t)) patternCues.stackedLayerDepth = true;
  }

  return {
    libraries: [...librarySignals],
    springConfigs: springConfigs.slice(0, 16),
    cubicBeziers: uniq(cubicBeziers, 24),
    namedEases: uniq(gsapEases, 16),
    scrollTriggerConfigs,
    cssKeyframeCount: uniq(cssKeyframeNames, 200).length,
    cssKeyframeNames: uniq(cssKeyframeNames, 60),
    cssScrollDrivenSnippets: uniq(cssScrollDrivenSnippets, 12),
    namedAnimationModules: namedAnimationModules.slice(0, 16),
    stateMachineSteps: uniq(stateMachineSteps, 32),
    patternCues,
  };
}
