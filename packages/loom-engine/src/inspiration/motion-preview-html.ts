import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MotionItemMeta } from "./motion-library-service.js";

export type MotionPreviewTheme = "paper" | "obsidian" | "editorial";
export type MotionPreviewMode = "card" | "inspect";

export interface MotionPreviewOptions {
  readonly theme?: MotionPreviewTheme | undefined;
  readonly mode?: MotionPreviewMode | undefined;
  readonly autoplay?: boolean | undefined;
  readonly speed?: number | undefined;
  /**
   * Optional static asset URL prefix (e.g. `/api/loom/inspiration/motion/assets`).
   * When set, preview HTML references cached URLs instead of inlining ~900KB of base64 photos.
   */
  readonly assetBaseUrl?: string | undefined;
  /**
   * Optional initial deterministic progress value `t` in `[0, 1]` for golden-frame capture.
   */
  readonly initialProgress?: number | undefined;
}

const THEME_TOKENS: Readonly<Record<MotionPreviewTheme, Readonly<Record<string, string>>>> = {
  paper: {
    "--bg": "#f5f5f7",
    "--surface": "#ffffff",
    "--surface-subtle": "#f8f9fb",
    "--ink": "#141518",
    "--muted": "#666871",
    "--accent": "#141518",
    "--accent-soft": "#c7bedb",
    "--accent-warm": "#f0b699",
    "--line": "rgba(20, 21, 24, 0.085)",
    "--shadow-card": "0 14px 36px rgba(20, 21, 24, 0.075), 0 1px 2px rgba(20, 21, 24, 0.04)",
    "--shadow-elevated": "0 28px 64px rgba(20, 21, 24, 0.14), 0 2px 6px rgba(20, 21, 24, 0.05)",
  },
  obsidian: {
    "--bg": "#121316",
    "--surface": "#1a1b1f",
    "--surface-subtle": "#22242a",
    "--ink": "#f5f5f7",
    "--muted": "#8e9099",
    "--accent": "#f5f5f7",
    "--accent-soft": "#b9afd6",
    "--accent-warm": "#d9b98a",
    "--line": "rgba(245, 245, 247, 0.1)",
    "--shadow-card": "0 20px 50px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.06)",
    "--shadow-elevated": "0 32px 84px rgba(0, 0, 0, 0.64), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
  },
  editorial: {
    "--bg": "#f3f0ea",
    "--surface": "#fdfcfa",
    "--surface-subtle": "#f7f4ee",
    "--ink": "#16171b",
    "--muted": "#6b6963",
    "--accent": "#16171b",
    "--accent-soft": "#c7bedb",
    "--accent-warm": "#dfb895",
    "--line": "rgba(22, 23, 27, 0.095)",
    "--shadow-card": "0 14px 36px rgba(22, 23, 27, 0.07), 0 1px 2px rgba(22, 23, 27, 0.04)",
    "--shadow-elevated": "0 28px 64px rgba(22, 23, 27, 0.14), 0 2px 6px rgba(22, 23, 27, 0.05)",
  },
};

interface StudioPreviewFixtures {
  readonly hero: string;
  readonly outer: string;
  readonly xray: string;
  readonly gallery: readonly string[];
  readonly named?: Readonly<Record<string, string>> | undefined;
}

const PREVIEW_ASSETS_SUBPATH = path.join("resources", "inspiration", "motion", "preview-assets");
const SAFE_ASSET_FILENAME_RE = /^[a-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i;
const SAFE_MOTION_ID_RE = /^mb-[a-z0-9-]+$/;
let cachedFixtures: StudioPreviewFixtures | null = null;

function resolvePreviewAssetsDir(): string | null {
  const fromModule = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), PREVIEW_ASSETS_SUBPATH),
    path.resolve(fromModule, "../../../../", PREVIEW_ASSETS_SUBPATH),
    path.resolve(fromModule, "../../../../../", PREVIEW_ASSETS_SUBPATH),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

export function readMotionPreviewAsset(
  filename: string,
): { readonly body: Buffer; readonly contentType: string } | null {
  const clean = path.basename(filename);
  if (clean !== filename || !SAFE_ASSET_FILENAME_RE.test(clean)) return null;
  const dir = resolvePreviewAssetsDir();
  if (!dir) return null;
  const fullPath = path.resolve(dir, clean);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) return null;
  const contentType = clean.endsWith(".webp")
    ? "image/webp"
    : clean.endsWith(".png")
      ? "image/png"
      : "image/jpeg";
  return { body: fs.readFileSync(fullPath), contentType };
}

export function readMotionPosterAsset(
  id: string,
  theme: MotionPreviewTheme = "paper",
): { readonly body: Buffer; readonly contentType: string } | null {
  if (!SAFE_MOTION_ID_RE.test(id)) return null;
  const normalizedTheme: MotionPreviewTheme = theme === "obsidian" ? "obsidian" : "paper";
  const dir = resolvePreviewAssetsDir();
  if (!dir) return null;
  const postersDir = path.join(dir, "posters");
  for (const ext of ["webp", "jpg"]) {
    const fullPath = path.resolve(postersDir, `${id}.${normalizedTheme}.${ext}`);
    if (fullPath.startsWith(postersDir + path.sep) && fs.existsSync(fullPath)) {
      return {
        body: fs.readFileSync(fullPath),
        contentType: ext === "webp" ? "image/webp" : "image/jpeg",
      };
    }
  }
  return null;
}

function getUrlStudioFixtures(assetBaseUrl: string): StudioPreviewFixtures {
  const base = assetBaseUrl.replace(/\/+$/, "");
  const studioMac = `${base}/dp-studio-macbook.jpg`;
  const archPrism = `${base}/dp-arch-prism.jpg`;
  const sculpturalWave = `${base}/dp-sculptural-wave.jpg`;
  const lavenderSlope = `${base}/dp-lavender-slope.jpg`;
  const koboOuter = `${base}/dp-kobo-outer.jpg`;
  const koboXray = `${base}/dp-kobo-xray.jpg`;
  const archDay = `${base}/dp-arch-daylight.jpg`;
  const archNight = `${base}/dp-arch-twilight.jpg`;
  const archGolden = `${base}/dp-arch-golden.jpg`;
  return {
    hero: studioMac,
    outer: koboOuter,
    xray: koboXray,
    gallery: [studioMac, archPrism, sculpturalWave, lavenderSlope],
    named: {
      arch_day: archDay,
      arch_night: archNight,
      arch_golden: archGolden,
    },
  };
}

function readPhotoDataUri(assetsDir: string | null, filename: string): string {
  if (!assetsDir) return "";
  const fullPath = path.join(assetsDir, filename);
  if (!fs.existsSync(fullPath)) return "";
  const buf = fs.readFileSync(fullPath);
  const mime = filename.endsWith(".png")
    ? "image/png"
    : filename.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg";
  return `data:${mime};base64,${buf.toString("base64")}`;
}

/**
 * Loads bundled real studio photography (offline data URIs) so previews NEVER
 * fall back to ugly hand-drawn SVG illustrations.
 */
function getStudioFixtures(): StudioPreviewFixtures {
  if (cachedFixtures) return cachedFixtures;
  const dir = resolvePreviewAssetsDir();
  const studioMac = readPhotoDataUri(dir, "dp-studio-macbook.jpg");
  const archPrism = readPhotoDataUri(dir, "dp-arch-prism.jpg");
  const sculpturalWave = readPhotoDataUri(dir, "dp-sculptural-wave.jpg");
  const lavenderSlope = readPhotoDataUri(dir, "dp-lavender-slope.jpg");
  const koboOuter = readPhotoDataUri(dir, "dp-kobo-outer.jpg");
  const koboXray = readPhotoDataUri(dir, "dp-kobo-xray.jpg");
  const archDay = readPhotoDataUri(dir, "dp-arch-daylight.jpg");
  const archNight = readPhotoDataUri(dir, "dp-arch-twilight.jpg");
  const archGolden = readPhotoDataUri(dir, "dp-arch-golden.jpg");

  cachedFixtures = {
    hero: studioMac || koboOuter,
    outer: koboOuter || studioMac,
    xray: koboXray || archPrism || studioMac,
    gallery: [studioMac, archPrism, sculpturalWave, lavenderSlope].filter(Boolean),
    named: {
      ...(archDay ? { arch_day: archDay } : {}),
      ...(archNight ? { arch_night: archNight } : {}),
      ...(archGolden ? { arch_golden: archGolden } : {}),
    },
  };
  return cachedFixtures;
}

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
  const fixtures = input.options?.assetBaseUrl
    ? getUrlStudioFixtures(input.options.assetBaseUrl)
    : getStudioFixtures();
  const initialProgress =
    typeof input.options?.initialProgress === "number"
      ? Math.max(0, Math.min(1, input.options.initialProgress))
      : undefined;

  const configJson = escapeJsonForScript({
    id: input.id,
    theme,
    mode,
    autoplay,
    speed,
    initialProgress,
    supportsProgress,
    drivers,
    themes: THEME_TOKENS,
    fixtures,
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
    #dp-preview-stage:has([data-full-bleed="true"]) {
      padding: 0;
      overflow: hidden;
    }
    #dp-preview-stage:has([data-full-bleed="true"]) > * {
      max-width: none;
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
        const gallery = cfg.fixtures.gallery || [];
        const named = cfg.fixtures.named || {};
        imgs.forEach((img, idx) => {
          if (img.getAttribute("src")) return;
          const slot = (img.getAttribute("data-slot") || "").toLowerCase();
          const indexed = /^(?:image|photo)[_-]?(\\d+)$/.exec(slot);
          if (slot && named[slot]) {
            img.src = named[slot];
          } else if (indexed && gallery.length > 0) {
            const n = Math.max(0, Number.parseInt(indexed[1], 10) - 1);
            img.src = gallery[n % gallery.length];
          } else if (slot.includes("inner") || slot.includes("xray") || slot.includes("after")) {
            img.src = cfg.fixtures.xray;
          } else if (slot.includes("outer") || slot.includes("before")) {
            img.src = cfg.fixtures.outer;
          } else if (slot === "hero" || slot === "image") {
            img.src = cfg.fixtures.hero || cfg.fixtures.outer;
          } else if (gallery.length > 0) {
            img.src = gallery[idx % gallery.length];
          } else {
            img.src = cfg.fixtures.hero || cfg.fixtures.outer;
          }
        });

        const slidesSlot = el.querySelector('[data-slot="slides"]');
        if (slidesSlot && slidesSlot.children.length === 0 && gallery.length > 0) {
          const labels = [
            ["01 · STUDIO", "极简工作台"],
            ["02 · OPTICS", "建筑光棱镜"],
            ["03 · FORM", "参数曲面场"],
            ["04 · MIST", "雾紫雪坡"],
          ];
          slidesSlot.innerHTML = gallery
            .map((src, i) =>
              '<article class="mb-reel__slide">' +
                '<img src="' + src + '" alt="Slide ' + (i + 1) + '" style="display:block;width:100%;aspect-ratio:16/10;object-fit:cover;" />' +
                '<div style="padding:12px 14px;display:flex;justify-content:space-between;align-items:baseline;gap:8px;white-space:nowrap;">' +
                  '<strong style="font-size:13px;color:var(--ink);">' + labels[i][1] + '</strong>' +
                  '<span style="font-size:10px;letter-spacing:0.08em;color:var(--muted);font-family:ui-monospace,monospace;">' + labels[i][0] + '</span>' +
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
          } else if (inst.ownsLoop) {
            // Self-driven multi-act / real-time choreography manages its own true-speed rAF loop
            return;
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
        if (typeof cfg.initialProgress === "number") {
          inst.setProgress(cfg.initialProgress, 0);
        } else if (!inst.ownsLoop) {
          const initT = cfg.mode === "card" ? 0.62 : 0.45;
          inst.setProgress(initT, 0);
          if (playing) {
            requestAnimationFrame(tick);
          }
        } else if (playing && typeof inst.play === "function") {
          inst.play();
        }
      }

      window.addEventListener("message", (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "dp-motion-theme" && typeof msg.theme === "string") {
          applyTheme(msg.theme);
        }
        if (msg.type === "dp-motion-control") {
          if (typeof msg.playing === "boolean") {
            playing = msg.playing;
            if (inst && inst.ownsLoop) {
              if (playing && typeof inst.play === "function") inst.play();
              if (!playing && typeof inst.pause === "function") inst.pause();
            }
          }
          if (typeof msg.speed === "number" && msg.speed > 0) speed = msg.speed;
          if (typeof msg.progress === "number") {
            manualProgress = Math.max(0, Math.min(1, msg.progress));
            if (inst && typeof inst.setProgress === "function") {
              inst.setProgress(manualProgress, 0);
            }
          } else if (msg.progress === null) {
            manualProgress = null;
            if (inst && inst.ownsLoop && playing && typeof inst.play === "function") {
              inst.play();
            }
          }
        }
      });
    })();
  </script>
</body>
</html>`;
}
