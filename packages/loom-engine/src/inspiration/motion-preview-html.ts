import type { MotionItemMeta } from "./motion-library-service.js";

export type MotionPreviewTheme = "paper" | "obsidian" | "editorial";
export type MotionPreviewMode = "card" | "inspect";

export interface MotionPreviewOptions {
  readonly theme?: MotionPreviewTheme | undefined;
  readonly mode?: MotionPreviewMode | undefined;
  readonly autoplay?: boolean | undefined;
  readonly speed?: number | undefined;
}

const THEME_TOKENS: Readonly<Record<MotionPreviewTheme, Readonly<Record<string, string>>>> = {
  paper: {
    "--bg": "#f5f3ee",
    "--surface": "#ffffff",
    "--ink": "#141312",
    "--muted": "#6c6860",
    "--accent": "#c84b31",
    "--line": "rgba(20, 19, 18, 0.12)",
  },
  obsidian: {
    "--bg": "#0e1014",
    "--surface": "#171a21",
    "--ink": "#f3f1eb",
    "--muted": "#95928a",
    "--accent": "#e06d42",
    "--line": "rgba(243, 241, 235, 0.13)",
  },
  editorial: {
    "--bg": "#f1eadf",
    "--surface": "#fbf8f2",
    "--ink": "#161d29",
    "--muted": "#636b78",
    "--accent": "#2255c2",
    "--line": "rgba(22, 29, 41, 0.13)",
  },
};

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

/**
 * Self-contained high-craft studio & engineering SVG plates so every media block
 * previews crisply offline with zero external CDN dependencies.
 */
const STUDIO_OUTER_PLATE = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 640" width="960" height="640">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1d2026"/>
      <stop offset="52%" stop-color="#111318"/>
      <stop offset="100%" stop-color="#090a0d"/>
    </linearGradient>
    <radialGradient id="rim" cx="38%" cy="28%" r="60%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="60%" stop-color="#ffffff" stop-opacity="0.03"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="body" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3a3f4a"/>
      <stop offset="45%" stop-color="#22262e"/>
      <stop offset="100%" stop-color="#12141a"/>
    </linearGradient>
    <radialGradient id="cone" cx="44%" cy="40%" r="55%">
      <stop offset="0%" stop-color="#484e5b"/>
      <stop offset="55%" stop-color="#1d2027"/>
      <stop offset="100%" stop-color="#0b0c10"/>
    </radialGradient>
  </defs>
  <rect width="960" height="640" fill="url(#bg)"/>
  <rect width="960" height="640" fill="url(#rim)"/>
  <g opacity="0.16" stroke="#ffffff" stroke-width="0.75">
    <line x1="0" y1="120" x2="960" y2="120"/>
    <line x1="0" y1="520" x2="960" y2="520"/>
    <line x1="240" y1="0" x2="240" y2="640"/>
    <line x1="720" y1="0" x2="720" y2="640"/>
  </g>
  <rect x="270" y="96" width="420" height="448" rx="44" fill="url(#body)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
  <rect x="292" y="118" width="376" height="404" rx="30" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1.5"/>
  <circle cx="480" cy="242" r="76" fill="url(#cone)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
  <circle cx="480" cy="242" r="24" fill="#111318" stroke="rgba(255,255,255,0.26)" stroke-width="1.5"/>
  <circle cx="480" cy="412" r="102" fill="url(#cone)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
  <circle cx="480" cy="412" r="34" fill="#0d0f13" stroke="rgba(224,109,66,0.55)" stroke-width="2"/>
  <circle cx="628" cy="148" r="5" fill="#e06d42"/>
  <text x="312" y="152" fill="rgba(255,255,255,0.55)" font-family="ui-monospace,monospace" font-size="13" letter-spacing="3">MONOLITH 01 · STUDIO SHELL</text>
</svg>
`);

const STUDIO_XRAY_PLATE = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 640" width="960" height="640">
  <defs>
    <linearGradient id="xbg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b131d"/>
      <stop offset="100%" stop-color="#06090e"/>
    </linearGradient>
    <radialGradient id="coil" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ff8a5b" stop-opacity="0.72"/>
      <stop offset="60%" stop-color="#e06d42" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#e06d42" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="640" fill="url(#xbg)"/>
  <g opacity="0.2" stroke="#7dd3fc" stroke-width="0.7" stroke-dasharray="4 6">
    <line x1="0" y1="120" x2="960" y2="120"/>
    <line x1="0" y1="320" x2="960" y2="320"/>
    <line x1="0" y1="520" x2="960" y2="520"/>
    <line x1="240" y1="0" x2="240" y2="640"/>
    <line x1="480" y1="0" x2="480" y2="640"/>
    <line x1="720" y1="0" x2="720" y2="640"/>
  </g>
  <rect x="270" y="96" width="420" height="448" rx="44" fill="rgba(125,211,252,0.04)" stroke="#7dd3fc" stroke-width="1.8" stroke-dasharray="10 6"/>
  <path d="M320 510 L320 350 Q320 295 385 295 L575 295 Q640 295 640 230 L640 135" fill="none" stroke="#e06d42" stroke-width="3" opacity="0.85"/>
  <circle cx="480" cy="242" r="76" fill="url(#coil)" stroke="#7dd3fc" stroke-width="1.8"/>
  <circle cx="480" cy="242" r="52" fill="none" stroke="#7dd3fc" stroke-width="1" stroke-dasharray="3 4"/>
  <circle cx="480" cy="242" r="24" fill="none" stroke="#ff8a5b" stroke-width="2.2"/>
  <circle cx="480" cy="412" r="102" fill="url(#coil)" stroke="#7dd3fc" stroke-width="1.8"/>
  <circle cx="480" cy="412" r="68" fill="none" stroke="#ff8a5b" stroke-width="1.4" stroke-dasharray="6 4"/>
  <circle cx="480" cy="412" r="34" fill="none" stroke="#ff8a5b" stroke-width="2.5"/>
  <text x="312" y="152" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="13" letter-spacing="3">INTERNAL WAVEGUIDE · X-RAY</text>
  <text x="708" y="246" fill="#ff8a5b" font-family="ui-monospace,monospace" font-size="12">28MM BERYLLIUM</text>
  <text x="708" y="416" fill="#7dd3fc" font-family="ui-monospace,monospace" font-size="12">NEODYMIUM COIL</text>
</svg>
`);

const STUDIO_GALLERY_PLATES = [
  svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520">
  <defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2b2622"/><stop offset="100%" stop-color="#121110"/></linearGradient></defs>
  <rect width="800" height="520" fill="url(#g1)"/>
  <circle cx="560" cy="180" r="160" fill="#d97745" opacity="0.24"/>
  <rect x="76" y="76" width="290" height="368" rx="18" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.18)"/>
  <text x="104" y="132" fill="rgba(255,255,255,0.6)" font-family="ui-monospace,monospace" font-size="14" letter-spacing="3">ACT 01 · ARCHITECTURE</text>
  <text x="104" y="392" fill="#f5f3ee" font-family="system-ui,sans-serif" font-size="38" font-weight="600">Monolith Light</text>
</svg>
  `),
  svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520">
  <defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#19232c"/><stop offset="100%" stop-color="#0b1015"/></linearGradient></defs>
  <rect width="800" height="520" fill="url(#g2)"/>
  <polygon points="480,70 720,440 280,440" fill="rgba(96,165,250,0.18)" stroke="rgba(147,197,253,0.4)" stroke-width="1.5"/>
  <text x="72" y="120" fill="rgba(191,219,254,0.75)" font-family="ui-monospace,monospace" font-size="14" letter-spacing="3">ACT 02 · OPTICS</text>
  <text x="72" y="420" fill="#f3f5f8" font-family="system-ui,sans-serif" font-size="38" font-weight="600">Refraction Study</text>
</svg>
  `),
  svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520">
  <defs><linearGradient id="g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2c241d"/><stop offset="100%" stop-color="#15120f"/></linearGradient></defs>
  <rect width="800" height="520" fill="url(#g3)"/>
  <circle cx="400" cy="260" r="150" fill="none" stroke="rgba(251,191,36,0.4)" stroke-width="2"/>
  <circle cx="400" cy="260" r="95" fill="rgba(251,191,36,0.12)" stroke="rgba(255,255,255,0.22)"/>
  <text x="72" y="120" fill="rgba(253,230,138,0.75)" font-family="ui-monospace,monospace" font-size="14" letter-spacing="3">ACT 03 · ACOUSTICS</text>
  <text x="72" y="420" fill="#f8f5ef" font-family="system-ui,sans-serif" font-size="38" font-weight="600">Brass Chamber</text>
</svg>
  `),
  svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520">
  <defs><linearGradient id="g4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1f2723"/><stop offset="100%" stop-color="#0d1210"/></linearGradient></defs>
  <rect width="800" height="520" fill="url(#g4)"/>
  <rect x="380" y="96" width="320" height="320" rx="160" fill="rgba(52,211,153,0.16)" stroke="rgba(110,231,183,0.38)" stroke-width="1.5"/>
  <text x="72" y="120" fill="rgba(167,243,208,0.75)" font-family="ui-monospace,monospace" font-size="14" letter-spacing="3">ACT 04 · SURFACE</text>
  <text x="72" y="420" fill="#f3f7f5" font-family="system-ui,sans-serif" font-size="38" font-weight="600">Anodized Grain</text>
</svg>
  `),
];

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function buildThemeCss(theme: MotionPreviewTheme): string {
  const tokens = THEME_TOKENS[theme] ?? THEME_TOKENS.paper;
  return Object.entries(tokens)
    .map(([key, val]) => `${key}: ${val};`)
    .join(" ");
}

/**
 * Shared zero-dependency offline HTML preview host for any DesignPod motion block.
 * Used identically by the local curation workbench AND DesignPod's user-facing
 * Inspiration Center preview iframes so every curated block is guaranteed live-previewable.
 */
export function buildMotionPreviewHtml(input: {
  readonly id: string;
  readonly templateHtml: string;
  readonly meta?: Partial<MotionItemMeta> | undefined;
  readonly options?: MotionPreviewOptions | undefined;
}): string {
  const theme: MotionPreviewTheme = input.options?.theme ?? "paper";
  const mode: MotionPreviewMode = input.options?.mode ?? "card";
  const autoplay = input.options?.autoplay ?? true;
  const speed = typeof input.options?.speed === "number" ? input.options.speed : 1;
  const supportsProgress = Boolean(input.meta?.runtime?.supports_progress_t);
  const drivers = input.meta?.drivers ?? [];

  const configJson = escapeJsonForScript({
    id: input.id,
    theme,
    mode,
    autoplay,
    speed,
    supportsProgress,
    drivers,
    themes: THEME_TOKENS,
    fixtures: {
      outer: STUDIO_OUTER_PLATE,
      xray: STUDIO_XRAY_PLATE,
      gallery: STUDIO_GALLERY_PLATES,
    },
  });

  return `<!doctype html>
<html lang="zh-CN" data-preview-mode="${mode}" data-preview-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>DesignPod Motion Preview · ${input.id}</title>
  <style>
    :root {
      ${buildThemeCss(theme)}
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Inter", system-ui, sans-serif;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      min-height: 100%;
      background: var(--bg);
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
      transition: background-color 240ms ease, color 240ms ease;
    }
    #dp-preview-stage {
      width: 100%;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: ${mode === "card" ? "18px" : "36px"};
      position: relative;
      overflow: ${mode === "card" ? "hidden" : "auto"};
    }
    #dp-preview-stage > * {
      width: 100%;
      max-width: ${mode === "card" ? "100%" : "1120px"};
    }
    /* Normalize full-page scroll tracks to fit smoothly inside preview cards */
    html[data-preview-mode="card"] .mb-portal,
    html[data-preview-mode="card"] .mb-reel,
    html[data-preview-mode="card"] .mb-stack,
    html[data-preview-mode="card"] .mb-cols {
      height: calc(100vh - 36px) !important;
      min-height: 240px !important;
    }
    html[data-preview-mode="card"] .mb-portal__sticky,
    html[data-preview-mode="card"] .mb-reel__sticky,
    html[data-preview-mode="card"] .mb-stack__sticky,
    html[data-preview-mode="card"] .mb-cols__sticky {
      position: relative !important;
      height: 100% !important;
    }
    html[data-preview-mode="card"] .mb-xray__stage {
      max-width: 360px !important;
      margin: 0 auto !important;
    }
    html[data-preview-mode="card"] .mb-kinetic-line {
      font-size: clamp(22px, 5.2vw, 34px) !important;
    }
    html[data-preview-mode="card"] .mb-flash-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      gap: 8px !important;
    }
    html[data-preview-mode="card"] .mb-flash-card__inner {
      padding: 12px 10px !important;
      gap: 6px !important;
    }
    html[data-preview-mode="card"] .mb-flash-card__inner strong {
      font-size: 18px !important;
    }
    html[data-preview-mode="card"] .mb-flash-card__inner span {
      font-size: 10.5px !important;
    }
    html[data-preview-mode="card"] .mb-reel__slide {
      flex: 0 0 210px !important;
    }
    html[data-preview-mode="card"] .mb-reel__track {
      padding-left: 16px !important;
      gap: 12px !important;
    }
  </style>
</head>
<body>
  <main id="dp-preview-stage">
    ${input.templateHtml}
  </main>
  <script>
    (function () {
      const cfg = ${configJson};
      const stage = document.getElementById("dp-preview-stage");
      const root = stage.querySelector("[data-motion-id]") || stage.firstElementChild;

      function applyTheme(name) {
        const map = cfg.themes[name] || cfg.themes.paper;
        const docEl = document.documentElement;
        docEl.setAttribute("data-preview-theme", name);
        for (const [k, v] of Object.entries(map)) {
          docEl.style.setProperty(k, v);
        }
      }

      function hydratePreviewFixtures(el) {
        if (!el) return;
        const imgs = el.querySelectorAll("img");
        imgs.forEach((img, idx) => {
          if (img.getAttribute("src")) return;
          const slot = (img.getAttribute("data-slot") || "").toLowerCase();
          if (slot.includes("inner") || slot.includes("xray") || slot.includes("after")) {
            img.src = cfg.fixtures.xray;
          } else if (/image_d+/.test(slot)) {
            img.src = cfg.fixtures.gallery[idx % cfg.fixtures.gallery.length];
          } else if (slot.includes("outer") || slot.includes("before") || slot.includes("hero") || slot.includes("image")) {
            img.src = idx % 2 === 1 && imgs.length === 2 ? cfg.fixtures.xray : cfg.fixtures.outer;
          } else {
            img.src = cfg.fixtures.gallery[idx % cfg.fixtures.gallery.length];
          }
        });

        const slidesSlot = el.querySelector('[data-slot="slides"]');
        if (slidesSlot && slidesSlot.children.length === 0) {
          const labels = [
            ["01 · MONOLITH", "全铝声学腔体"],
            ["02 · OPTICS", "多层光场折射"],
            ["03 · ACOUSTICS", "折叠低音迷宫"],
            ["04 · SURFACE", "微砂阳极氧化"],
          ];
          slidesSlot.innerHTML = cfg.fixtures.gallery
            .map((src, i) =>
              '<article class="mb-reel__slide">' +
                '<img src="' + src + '" alt="Slide ' + (i + 1) + '" style="display:block;width:100%;aspect-ratio:16/10;object-fit:cover;" />' +
                '<div style="padding:12px 14px;display:flex;justify-content:space-between;align-items:baseline;gap:8px;">' +
                  '<strong style="font-size:13px;color:var(--ink);">' + labels[i][1] + '</strong>' +
                  '<span style="font-size:10px;letter-spacing:0.1em;color:var(--muted);font-family:ui-monospace,monospace;">' + labels[i][0] + '</span>' +
                '</div>' +
              '</article>'
            )
            .join("");
        }
      }

      hydratePreviewFixtures(root);

      const registry = window.DesignPodMotion || {};
      const mountFn = registry[cfg.id];
      let inst = null;
      if (typeof mountFn === "function" && root) {
        try {
          inst = mountFn(root, {
            scroll: false,
            autoDemo: cfg.mode === "card",
          });
        } catch (err) {
          console.error("[dp-motion-preview] mount failed:", err);
        }
      }

      let playing = cfg.autoplay;
      let speed = cfg.speed;
      let manualProgress = null;
      let phase = 0;
      let lastTs = performance.now();
      let userInteracting = false;

      if (root) {
        root.addEventListener("pointerenter", () => { userInteracting = true; });
        root.addEventListener("pointerleave", () => { userInteracting = false; });
      }

      function computeCycleProgress(p) {
        // 0..0.42 forward, 0.42..0.62 hold peak, 0.62..0.88 return, 0.88..1.0 rest
        const cyc = p % 1;
        if (cyc < 0.42) return cyc / 0.42;
        if (cyc < 0.62) return 1;
        if (cyc < 0.88) return 1 - (cyc - 0.62) / 0.26;
        return 0;
      }

      function tick(now) {
        const dt = Math.min((now - lastTs) / 1000, 0.05);
        lastTs = now;
        if (inst && typeof inst.setProgress === "function") {
          if (typeof manualProgress === "number") {
            inst.setProgress(manualProgress, 0);
          } else if (playing && !(userInteracting && cfg.drivers.includes("pointer"))) {
            phase += (dt * speed) / 4.8;
            const t = computeCycleProgress(phase);
            const vel = phase % 1 < 0.42 ? 6.5 * speed : (phase % 1 > 0.62 && phase % 1 < 0.88 ? -5.5 * speed : 0);
            inst.setProgress(t, vel);
          }
        }
        requestAnimationFrame(tick);
      }
      if (inst && typeof inst.setProgress === "function") {
        inst.setProgress(cfg.mode === "card" ? 0.62 : 0.45, 0);
        requestAnimationFrame(tick);
      }

      window.addEventListener("message", (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "dp-motion-theme" && typeof msg.theme === "string") {
          applyTheme(msg.theme);
        }
        if (msg.type === "dp-motion-control") {
          if (typeof msg.playing === "boolean") playing = msg.playing;
          if (typeof msg.speed === "number" && msg.speed > 0) speed = msg.speed;
          if (typeof msg.progress === "number") {
            manualProgress = Math.max(0, Math.min(1, msg.progress));
            if (inst && typeof inst.setProgress === "function") {
              inst.setProgress(manualProgress, 0);
            }
          } else if (msg.progress === null) {
            manualProgress = null;
          }
        }
      });
    })();
  </script>
</body>
</html>`;
}
