import type {
  OdbDesktopHtmlThumbnailInput,
  OdbDesktopHtmlThumbnailResult,
} from "@opendesignbot/contracts";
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
.loom-slide:first-of-type,
section[data-loom-slide]:first-of-type {
  display: block !important;
  opacity: 1 !important;
  visibility: visible !important;
  transform: none !important;
  width: 1280px !important;
  height: 720px !important;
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
::-webkit-scrollbar { display: none !important; }
`;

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
    if (!parsed.pathname.startsWith("/api/loom/files/")) return null;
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
  const maxHeight = Math.max(800, Math.min(6400, Math.round(input.maxHeight ?? 5600)));
  const outputWidth = Math.max(
    240,
    Math.min(1200, Math.round(input.outputWidth ?? (fullPage ? 1080 : 560))),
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

    // Allow fonts, layout, and inline render scripts a brief frame to settle.
    await new Promise<void>((resolve) => setTimeout(resolve, POST_LOAD_SETTLE_MS));
    if (win.isDestroyed()) {
      return { ok: false, error: "Capture window destroyed" };
    }

    if (fullPage) {
      try {
        const measured = await win.webContents.executeJavaScript(
          `Math.max(
            document.documentElement ? document.documentElement.scrollHeight : 0,
            document.body ? document.body.scrollHeight : 0
          )`,
          true,
        );
        if (typeof measured === "number" && Number.isFinite(measured) && measured > initialHeight) {
          const targetHeight = Math.max(initialHeight, Math.min(maxHeight, Math.ceil(measured)));
          win.setContentSize(viewportWidth, targetHeight, false);
          await new Promise<void>((resolve) => setTimeout(resolve, 140));
          if (win.isDestroyed()) {
            return { ok: false, error: "Capture window destroyed" };
          }
        }
      } catch {
        // Fall back to initial viewport height if DOM measurement fails.
      }
    }

    // Force eager decoding of all images and wait for layout/fonts before capturing.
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

    const captured = await win.webContents.capturePage();
    if (captured.isEmpty()) {
      return { ok: false, error: "Empty snapshot" };
    }
    const resized = captured.resize({ width: outputWidth, quality: "good" });
    const jpeg = resized.toJPEG(fullPage ? 86 : 82);
    const dataUrl = `data:image/jpeg;base64,${jpeg.toString("base64")}`;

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
