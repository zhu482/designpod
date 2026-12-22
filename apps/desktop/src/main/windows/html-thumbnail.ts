import type {
  OdbDesktopHtmlThumbnailInput,
  OdbDesktopHtmlThumbnailResult,
} from "@designpod/contracts";
import type { Session } from "electron";
import { app, BrowserWindow } from "electron";

const IDLE_DESTROY_MS = 20_000;
const LOAD_TIMEOUT_MS = 3_600;
const POST_LOAD_SETTLE_MS = 180;
const MAX_INLINE_HTML_BYTES = 2 * 1024 * 1024;

const PRESENTATION_SNAPSHOT_CSS = `
html, body {
  width: 1280px !important;
  height: 720px !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: hidden !important;
}
.loom-deck-stage {
  width: 1280px !important;
  height: 720px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  overflow: hidden !important;
}
:where(.loom-slide:first-of-type, section[data-loom-slide]:first-of-type) {
  display: block;
}
.loom-slide:first-of-type,
section[data-loom-slide]:first-of-type {
  opacity: 1 !important;
  visibility: visible !important;
  width: 1280px !important;
  height: 720px !important;
}
.loom-slide [data-loom-anim] {
  animation: none !important;
  opacity: 1 !important;
  transform: none !important;
}
.loom-deck-controls,
.loom-deck-nav,
[data-loom-deck-controls],
.loom-slide-hud {
  display: none !important;
}
::-webkit-scrollbar { display: none !important; }
`;

const WEBPAGE_SNAPSHOT_CSS = `
html, body {
  overflow: hidden !important;
}
p, li { text-wrap: auto !important; }
*, *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
::-webkit-scrollbar { display: none !important; }
[data-reveal]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
[data-aos]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
[data-scroll]:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.reveal:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.reveal-up:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.reveal-item:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.fade-up:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.fade-in:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.scroll-reveal:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.animate-on-scroll:not([aria-hidden="true"]):not([hidden]):not(.is-hidden),
.stagger-item:not([aria-hidden="true"]):not([hidden]):not(.is-hidden) {
  opacity: 1 !important;
  transform: none !important;
  visibility: visible !important;
}
`;

function buildDesktopFullPagePrepareScript(foldHeight: number): string {
  return `(() => {
    const fold = ${Math.max(320, Math.round(foldHeight))};
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || fold;
    const unpremRe = /\\b(?:gl_FragColor|outColor|fragColor|color)\\s*=\\s*vec4\\(\\s*([^,()]+(?:\\([^)]*\\)[^,()]*)*),\\s*(0?\\.\\d+)\\s*\\)/gi;
    const hasUnprem = (src) => {
      if (!src) return false;
      unpremRe.lastIndex = 0;
      let m;
      while ((m = unpremRe.exec(src)) !== null) {
        const a = parseFloat(m[2] || "");
        if (Number.isFinite(a) && a > 0.01 && a < 0.98 && !/\\*/.test(m[1] || "")) return true;
      }
      return false;
    };
    const fixedBackdrops = [];
    const fixedTopBars = [];
    const fixedBottomBars = [];
    for (const el of Array.from(document.body?.querySelectorAll("*") || [])) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.tagName === "CANVAS") {
        try {
          const gl = el.getContext("webgl2") || el.getContext("webgl");
          const attrs = gl && gl.getContextAttributes ? gl.getContextAttributes() : null;
          if (gl && attrs && attrs.alpha && attrs.premultipliedAlpha) {
            let bad = false;
            const prog = gl.getParameter(gl.CURRENT_PROGRAM);
            if (prog) {
              for (const sh of gl.getAttachedShaders(prog) || []) {
                if (hasUnprem(gl.getShaderSource(sh) || "")) { bad = true; break; }
              }
            }
            if (!bad) {
              for (const sc of Array.from(document.scripts || [])) {
                if (!sc.src && /getContext\\(\\s*['"]webgl2?['"]/i.test(sc.textContent || "") && !/premultipliedAlpha\\s*:\\s*false/i.test(sc.textContent || "") && hasUnprem(sc.textContent || "")) {
                  bad = true; break;
                }
              }
            }
            if (bad) {
              el.style.setProperty("opacity", "0", "important");
              continue;
            }
          }
        } catch (_) {}
      }
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const op = parseFloat(cs.opacity || "1");
      if (!Number.isFinite(op) || op <= 0.01) continue;
      const rect = el.getBoundingClientRect();
      if (cs.position === "fixed") {
        const z = parseInt(cs.zIndex || "0", 10);
        if (Number.isFinite(z) && z <= 0 && rect.width >= vw * 0.9 && rect.height >= vh * 0.85) {
          fixedBackdrops.push(el);
        } else if (rect.top >= vh * 0.5 && rect.height > 0 && rect.height <= vh * 0.35) {
          const bottomGap = Math.max(0, vh - rect.bottom);
          fixedBottomBars.push({ el, height: rect.height, bottomGap });
        } else if (rect.top <= 48 && rect.height > 0 && rect.height <= vh * 0.25) {
          fixedTopBars.push({ el, top: Math.max(0, rect.top) });
        }
        continue;
      }
      if (rect.height >= fold * 1.55 && el.children.length > 0) {
        let hasSticky = false;
        let childSum = 0;
        let hasDeepAbs = false;
        for (const ch of Array.from(el.children)) {
          const ccs = getComputedStyle(ch);
          if (ccs.display === "none" || ccs.visibility === "hidden") continue;
          const cr = ch.getBoundingClientRect();
          if (ccs.position === "sticky") {
            hasSticky = true;
            childSum += Math.max(0, cr.height);
          } else if (ccs.position === "absolute") {
            if (cr.bottom - rect.top > fold * 1.25) hasDeepAbs = true;
          } else if (ccs.position !== "fixed") {
            childSum += Math.max(0, cr.height);
          }
        }
        if (hasSticky && !hasDeepAbs && childSum > 0 && rect.height >= childSum * 1.45) {
          el.setAttribute("data-loom-canvas-sticky-track", "1");
        }
      }
    }
    const st = document.createElement("style");
    st.textContent = "[data-loom-canvas-sticky-track='1']{height:auto!important;min-height:0!important;}";
    (document.head || document.documentElement).appendChild(st);
    const nonContent = new Set(["SCRIPT","STYLE","LINK","META","TITLE","NOSCRIPT","TEMPLATE"]);
    const scrollY = window.scrollY || 0;
    const measureBottom = (node, depth) => {
      if (nonContent.has(node.tagName) || node.hasAttribute("hidden")) return 0;
      const ncs = getComputedStyle(node);
      if (ncs.display === "none" || ncs.position === "fixed") return 0;
      const r = node.getBoundingClientRect();
      const bottom = Number.isFinite(r.bottom) ? r.bottom + scrollY : 0;
      const mb = Math.max(0, parseFloat(ncs.marginBottom) || 0);
      if (depth < 3 && node.children.length > 0 && r.height <= 0) {
        let inner = 0;
        for (const c of Array.from(node.children)) inner = Math.max(inner, measureBottom(c, depth + 1));
        if (inner > 0) return inner + mb;
      }
      return bottom > 0 ? bottom + mb : 0;
    };
    let contentBottom = 0;
    for (const c of Array.from(document.body?.children || [])) {
      contentBottom = Math.max(contentBottom, measureBottom(c, 0));
    }
    if (contentBottom > 0 && document.body) {
      contentBottom += Math.max(0, parseFloat(getComputedStyle(document.body).paddingBottom) || 0);
    }
    const docH = Math.max(
      contentBottom > 0 ? Math.ceil(contentBottom) : Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0),
      fold,
    );
    for (const el of fixedBackdrops) {
      el.style.setProperty("position", "absolute", "important");
      el.style.setProperty("top", "0px", "important");
      el.style.setProperty("left", "0px", "important");
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("height", docH + "px", "important");
    }
    if (docH > vh + 24) {
      const anchorFixedToDocY = (el, targetDocTop) => {
        el.style.setProperty("position", "absolute", "important");
        el.style.setProperty("bottom", "auto", "important");
        const offsetParent = el.offsetParent;
        const parentTop =
          offsetParent && offsetParent !== document.documentElement
            ? offsetParent.getBoundingClientRect().top + (window.scrollY || 0)
            : 0;
        el.style.setProperty("top", Math.max(0, Math.round(targetDocTop - parentTop)) + "px", "important");
      };
      for (const item of fixedTopBars) anchorFixedToDocY(item.el, item.top);
      for (const item of fixedBottomBars) {
        anchorFixedToDocY(item.el, Math.max(0, docH - item.height - item.bottomGap));
      }
    }
    return docH;
  })()`;
}

async function capturePageViaCdp(
  win: BrowserWindow,
  options: {
    readonly width: number;
    readonly height: number;
    readonly outputWidth: number;
    readonly fullPage: boolean;
    readonly quality: number;
  },
): Promise<string | null> {
  if (win.isDestroyed()) return null;
  const wc = win.webContents;
  const alreadyAttached = wc.debugger.isAttached();
  try {
    if (!alreadyAttached) {
      wc.debugger.attach("1.3");
    }
    const scale = Math.max(0.1, Math.min(1, options.outputWidth / Math.max(1, options.width)));
    const result = (await wc.debugger.sendCommand("Page.captureScreenshot", {
      format: "jpeg",
      quality: options.quality,
      fromSurface: true,
      captureBeyondViewport: options.fullPage,
      clip: {
        x: 0,
        y: 0,
        width: options.width,
        height: options.height,
        scale,
      },
    })) as { data?: string } | undefined;
    if (typeof result?.data === "string" && result.data.length > 0) {
      return `data:image/jpeg;base64,${result.data}`;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (!alreadyAttached && !win.isDestroyed() && wc.debugger.isAttached()) {
      try {
        wc.debugger.detach();
      } catch {
        // Ignore detach race on window teardown.
      }
    }
  }
}

interface CaptureQueueEntry {
  readonly input: OdbDesktopHtmlThumbnailInput;
  readonly callerSession: Session;
  readonly senderOrigin: string | null;
  readonly resolve: (result: OdbDesktopHtmlThumbnailResult) => void;
}

let captureWin: BrowserWindow | null = null;
let captureSession: Session | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let captureBusy = false;
const highPriorityQueue: CaptureQueueEntry[] = [];
const lowPriorityQueue: CaptureQueueEntry[] = [];
let quitHookInstalled = false;

function destroyCaptureWindow(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (captureWin && !captureWin.isDestroyed()) {
    try {
      captureWin.destroy();
    } catch {
      // Ignore already destroyed window.
    }
  }
  captureWin = null;
  captureSession = null;
}

function scheduleIdleDestroy(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    destroyCaptureWindow();
  }, IDLE_DESTROY_MS);
}

function ensureQuitHook(): void {
  if (quitHookInstalled) return;
  quitHookInstalled = true;
  app.once("before-quit", () => {
    destroyCaptureWindow();
  });
}

function ensureCaptureWindow(targetSession: Session, width: number, height: number): BrowserWindow {
  ensureQuitHook();
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (captureWin && !captureWin.isDestroyed() && captureSession === targetSession) {
    captureWin.setContentSize(width, height, false);
    return captureWin;
  }
  destroyCaptureWindow();

  const win = new BrowserWindow({
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: "#ffffff",
    width,
    height,
    useContentSize: true,
    skipTaskbar: true,
    focusable: false,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      autoplayPolicy: "document-user-activation-required",
      session: targetSession,
    },
  });

  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("closed", () => {
    if (captureWin === win) {
      captureWin = null;
      captureSession = null;
    }
  });

  captureWin = win;
  captureSession = targetSession;
  return win;
}

function isAllowedLoopbackHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function resolveAllowedTargetUrl(rawUrl: string, senderOrigin: string | null): string | null {
  try {
    const parsed = new URL(rawUrl, senderOrigin ?? undefined);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const allowedOrigin =
      (senderOrigin && parsed.origin === senderOrigin) ||
      (parsed.protocol === "http:" && isAllowedLoopbackHost(parsed.hostname));
    if (!allowedOrigin) return null;
    if (
      !parsed.pathname.startsWith("/api/loom/files/") &&
      !/^\/api\/loom\/spaces\/[^/]+\/files\//.test(parsed.pathname)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function waitForPageReady(win: BrowserWindow, targetUrl: string): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      win.webContents.off("did-finish-load", onFinish);
      win.webContents.off("did-fail-load", onFail);
      resolve();
    };
    const onFinish = () => finish();
    const onFail = () => finish();
    const timer = setTimeout(finish, LOAD_TIMEOUT_MS);

    win.webContents.once("did-finish-load", onFinish);
    win.webContents.once("did-fail-load", onFail);
    void win.loadURL(targetUrl).catch(() => finish());
  });
}

async function runSingleCapture(
  input: OdbDesktopHtmlThumbnailInput,
  callerSession: Session,
  senderOrigin: string | null,
): Promise<OdbDesktopHtmlThumbnailResult> {
  const isPresentation = Boolean(input.isPresentation);
  const fullPage = Boolean(input.fullPage) && !isPresentation;
  const viewportWidth = isPresentation
    ? 1280
    : Math.max(360, Math.min(1920, Math.round(input.viewportWidth ?? 1280)));
  const initialHeight = isPresentation
    ? 720
    : fullPage
      ? viewportWidth <= 420
        ? 844
        : viewportWidth <= 900
          ? 1024
          : 900
      : 800;
  const maxHeight = Math.max(800, Math.min(16_000, Math.round(input.maxHeight ?? 16_000)));
  const outputWidth = Math.max(
    240,
    Math.min(1920, Math.round(input.outputWidth ?? (fullPage ? 1440 : 560))),
  );

  let targetUrl: string | null = null;
  if (typeof input.url === "string" && input.url.trim()) {
    targetUrl = resolveAllowedTargetUrl(input.url.trim(), senderOrigin);
    if (!targetUrl) {
      return { ok: false, error: "Unsupported thumbnail source URL" };
    }
  } else if (typeof input.html === "string" && input.html.trim()) {
    if (Buffer.byteLength(input.html, "utf8") > MAX_INLINE_HTML_BYTES) {
      return { ok: false, error: "HTML content too large for thumbnail" };
    }
    const baseHref =
      typeof input.baseUrl === "string" && input.baseUrl.trim()
        ? resolveAllowedTargetUrl(input.baseUrl.trim(), senderOrigin)
        : null;
    const htmlWithBase =
      baseHref && !/<base\b/i.test(input.html)
        ? input.html.replace(
            /<head([^>]*)>/i,
            `<head$1><base href="${baseHref.replace(/"/g, "&quot;")}">`,
          )
        : input.html;
    targetUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlWithBase)}`;
  } else {
    return { ok: false, error: "Missing url or html for thumbnail capture" };
  }

  try {
    const win = ensureCaptureWindow(callerSession, viewportWidth, initialHeight);
    await waitForPageReady(win, targetUrl);
    if (win.isDestroyed()) {
      return { ok: false, error: "Capture window destroyed" };
    }

    await win.webContents
      .insertCSS(isPresentation ? PRESENTATION_SNAPSHOT_CSS : WEBPAGE_SNAPSHOT_CSS)
      .catch(() => undefined);

    if (isPresentation) {
      // Snap deck entrance animations, big-number counters, and SVG strokes to their final state,
      // and activate Slide 1 only when hidden (preserving authored display:flex / display:grid).
      await win.webContents
        .executeJavaScript(
          `(() => {
            document.documentElement.setAttribute("data-loom-audit", "1");
            const first = document.querySelector(".loom-slide, section[data-loom-slide]");
            if (first instanceof HTMLElement) {
              first.classList.add("is-active");
              if (getComputedStyle(first).display === "none") {
                first.style.display = "block";
              }
            }
          })()`,
          true,
        )
        .catch(() => undefined);
    }

    // Allow fonts, layout, and inline render scripts a brief frame to settle.
    await new Promise<void>((resolve) => setTimeout(resolve, POST_LOAD_SETTLE_MS));
    if (win.isDestroyed()) {
      return { ok: false, error: "Capture window destroyed" };
    }

    // Force eager decoding of all images, sweep scroll on fullPage captures to trigger
    // IntersectionObserver scroll-reveal sections & below-the-fold lazy images, and wait for fonts.
    try {
      await win.webContents.executeJavaScript(
        `(async () => {
          const imgs = Array.from(document.images);
          for (const img of imgs) {
            img.loading = "eager";
            img.decoding = "sync";
          }
          const waitImages = Promise.all(
            imgs.map(async (img) => {
              if (!img.complete) {
                await new Promise((resolve) => {
                  const done = () => {
                    img.removeEventListener("load", done);
                    img.removeEventListener("error", done);
                    resolve(undefined);
                  };
                  img.addEventListener("load", done, { once: true });
                  img.addEventListener("error", done, { once: true });
                });
              }
              if (typeof img.decode === "function") {
                await img.decode().catch(() => undefined);
              }
            }),
          );
          await Promise.race([waitImages, new Promise((r) => setTimeout(r, 2500))]);
          if (${fullPage ? "true" : "false"}) {
            const totalH = Math.max(
              document.documentElement?.scrollHeight || 0,
              document.body?.scrollHeight || 0,
            );
            const vh = Math.max(300, window.innerHeight || ${initialHeight});
            const maxScrollY = Math.max(0, totalH - vh);
            if (maxScrollY > 0) {
              const deadline = Date.now() + 700;
              const step = Math.max(320, Math.round(vh * 0.85));
              for (let y = step; y <= maxScrollY + step && Date.now() < deadline; y += step) {
                window.scrollTo({ top: Math.min(maxScrollY, y), left: 0, behavior: "instant" });
                await new Promise((r) => requestAnimationFrame(() => r(undefined)));
              }
              window.scrollTo({ top: 0, left: 0, behavior: "instant" });
              await new Promise((r) => requestAnimationFrame(() => r(undefined)));
            }
            const pending = imgs.filter((img) => !img.complete || img.naturalWidth === 0);
            if (pending.length > 0) {
              await Promise.race([
                Promise.all(
                  pending.map((img) =>
                    typeof img.decode === "function" ? img.decode().catch(() => undefined) : Promise.resolve(),
                  ),
                ),
                new Promise((r) => setTimeout(r, 900)),
              ]);
            }
          }
          if (document.fonts && document.fonts.ready) {
            await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]);
          }
          await new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))),
          );
        })()`,
        true,
      );
      if (win.isDestroyed()) {
        return { ok: false, error: "Capture window destroyed" };
      }
    } catch {
      // Proceed with capture if settle script fails.
    }

    let captureHeight = initialHeight;
    if (fullPage) {
      try {
        const measured = await win.webContents.executeJavaScript(
          buildDesktopFullPagePrepareScript(initialHeight),
          true,
        );
        if (typeof measured === "number" && Number.isFinite(measured) && measured > initialHeight) {
          captureHeight = Math.max(initialHeight, Math.min(maxHeight, Math.ceil(measured)));
        }
        await win.webContents
          .executeJavaScript(
            "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))))",
            true,
          )
          .catch(() => undefined);
      } catch {
        // Fall back to initial viewport height if DOM measurement fails.
      }
    }

    // Use Chromium CDP native `Page.captureScreenshot({ captureBeyondViewport: true })` so the
    // offscreen window stays at true fold height (`1440x900`) and never triggers macOS window/GPU
    // clipping that turns the lower portion of tall webpages solid white.
    let dataUrl = await capturePageViaCdp(win, {
      width: viewportWidth,
      height: captureHeight,
      outputWidth,
      fullPage,
      quality: fullPage ? 86 : 82,
    });

    if (!dataUrl) {
      if (fullPage && captureHeight > initialHeight) {
        return { ok: false, error: "CDP full-page screenshot unavailable" };
      }
      const captured = await win.webContents.capturePage();
      if (captured.isEmpty()) {
        return { ok: false, error: "Empty snapshot" };
      }
      const resized = captured.resize({ width: outputWidth, quality: "good" });
      const jpeg = resized.toJPEG(fullPage ? 86 : 82);
      dataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    }

    // Release heavy page DOM/images immediately between captures.
    if (!win.isDestroyed()) {
      void win.loadURL("about:blank").catch(() => undefined);
    }
    scheduleIdleDestroy();
    return { ok: true, dataUrl };
  } catch (error) {
    destroyCaptureWindow();
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Thumbnail capture failed",
    };
  }
}

function drainCaptureQueue(): void {
  if (captureBusy) return;
  const next = highPriorityQueue.shift() ?? lowPriorityQueue.shift();
  if (!next) return;
  captureBusy = true;
  void runSingleCapture(next.input, next.callerSession, next.senderOrigin)
    .then(
      (result) => next.resolve(result),
      (error) =>
        next.resolve({
          ok: false,
          error: error instanceof Error ? error.message : "Thumbnail capture failed",
        }),
    )
    .finally(() => {
      captureBusy = false;
      drainCaptureQueue();
    });
}

export function captureHtmlThumbnail(
  input: OdbDesktopHtmlThumbnailInput,
  callerSession: Session,
  senderOrigin: string | null,
): Promise<OdbDesktopHtmlThumbnailResult> {
  return new Promise<OdbDesktopHtmlThumbnailResult>((resolve) => {
    const entry: CaptureQueueEntry = { input, callerSession, senderOrigin, resolve };
    if (input.priority === "low") {
      lowPriorityQueue.push(entry);
    } else {
      highPriorityQueue.push(entry);
    }
    drainCaptureQueue();
  });
}
