import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { resolveAgentBrowserBin } from "../browser/agent-browser-service.js";

const execFileAsync = promisify(execFile);

export type ThumbnailRenderPriority = "high" | "low";

export interface RenderedHtmlThumbnails {
  readonly hero: Buffer | null;
  readonly canvas: Buffer | null;
  readonly secondSlide?: Buffer | null;
}

export type ThumbnailBrowserRunner = (
  sessionId: string,
  args: string[],
  options?: { quiet?: boolean; timeoutMs?: number },
) => Promise<boolean>;

const MAX_CONCURRENT_RENDERS = 2;
const WORKER_IDLE_CLOSE_MS = 60_000;

interface ThumbnailWorkerSlot {
  readonly id: number;
  readonly sessionId: string;
  busy: boolean;
  alive: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

interface QueuedRenderWaiter {
  readonly priority: ThumbnailRenderPriority;
  readonly signal?: AbortSignal | undefined;
  resolved: boolean;
  resolve: (slot: ThumbnailWorkerSlot | null) => void;
  cleanup: () => void;
}

// agent-browser scopes tabs by session name across processes, while this queue
// belongs to a single module instance. Share a session only within that pool.
const poolId = randomBytes(6).toString("hex");
const workerSlots: ThumbnailWorkerSlot[] = Array.from(
  { length: MAX_CONCURRENT_RENDERS },
  (_, index) => ({
    id: index,
    sessionId: `loom-thumb-${poolId}-${index}`,
    busy: false,
    alive: false,
    idleTimer: null,
  }),
);

const renderWaitQueue: QueuedRenderWaiter[] = [];

function dequeueNextWaiter(): QueuedRenderWaiter | undefined {
  while (renderWaitQueue.length > 0) {
    const highIdx = renderWaitQueue.findIndex(
      (item) => item.priority === "high" && !item.signal?.aborted && !item.resolved,
    );
    const idx = highIdx >= 0 ? highIdx : 0;
    const next = renderWaitQueue.splice(idx, 1)[0];
    if (!next) return undefined;
    next.cleanup();
    if (next.resolved || next.signal?.aborted) {
      if (!next.resolved) {
        next.resolved = true;
        next.resolve(null);
      }
      continue;
    }
    return next;
  }
  return undefined;
}

async function runAgentBrowserCommand(
  sessionId: string,
  args: string[],
  options?: { quiet?: boolean; timeoutMs?: number },
): Promise<boolean> {
  try {
    const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` };
    const browserBin = resolveAgentBrowserBin(env);
    await execFileAsync(browserBin, ["--session", sessionId, ...args], {
      encoding: "utf8",
      timeout: options?.timeoutMs ?? 20_000,
      maxBuffer: 8 * 1024 * 1024,
      env,
    });
    return true;
  } catch (error) {
    if (!options?.quiet) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[render-html-thumbnail] step "${args[0] ?? "unknown"}" failed: ${message}`);
    }
    return false;
  }
}

let exitHookRegistered = false;
function ensureThumbnailPoolExitHook(): void {
  if (exitHookRegistered || typeof process === "undefined") return;
  exitHookRegistered = true;
  process.once("beforeExit", () => {
    exitHookRegistered = false;
    void disposeThumbnailWorkers().catch(() => undefined);
  });
}

function scheduleWorkerIdleClose(slot: ThumbnailWorkerSlot, runner: ThumbnailBrowserRunner): void {
  if (slot.idleTimer) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  }
  if (!slot.alive) return;
  ensureThumbnailPoolExitHook();
  slot.idleTimer = setTimeout(() => {
    slot.idleTimer = null;
    if (slot.busy || !slot.alive) return;
    // Keep the slot leased until close finishes. A new open in the same
    // session would otherwise race the previous idle timeout.
    slot.busy = true;
    slot.alive = false;
    void runner(slot.sessionId, ["close"], { quiet: true, timeoutMs: 5_000 })
      .catch(() => undefined)
      .finally(() => releaseWorkerSlot(slot, runner));
  }, WORKER_IDLE_CLOSE_MS);
  slot.idleTimer.unref?.();
}

async function acquireWorkerSlot(
  priority: ThumbnailRenderPriority,
  signal?: AbortSignal,
): Promise<ThumbnailWorkerSlot | null> {
  if (signal?.aborted) return null;
  const freeSlot = workerSlots.find((slot) => !slot.busy);
  if (freeSlot) {
    if (freeSlot.idleTimer) {
      clearTimeout(freeSlot.idleTimer);
      freeSlot.idleTimer = null;
    }
    freeSlot.busy = true;
    return freeSlot;
  }

  return await new Promise<ThumbnailWorkerSlot | null>((resolve) => {
    const waiter: QueuedRenderWaiter = {
      priority,
      signal,
      resolved: false,
      resolve,
      cleanup: () => undefined,
    };
    if (signal) {
      const onAbort = () => {
        if (waiter.resolved) return;
        waiter.resolved = true;
        const idx = renderWaitQueue.indexOf(waiter);
        if (idx >= 0) renderWaitQueue.splice(idx, 1);
        waiter.cleanup();
        resolve(null);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      waiter.cleanup = () => signal.removeEventListener("abort", onAbort);
    }
    renderWaitQueue.push(waiter);
  });
}

function releaseWorkerSlot(slot: ThumbnailWorkerSlot, runner: ThumbnailBrowserRunner): void {
  const next = dequeueNextWaiter();
  if (next) {
    next.resolved = true;
    next.resolve(slot);
    return;
  }
  slot.busy = false;
  scheduleWorkerIdleClose(slot, runner);
}

/**
 * Closes any warm persistent `agent-browser` worker sessions immediately.
 * Safe to call multiple times during server shutdown or tests.
 */
export async function disposeThumbnailWorkers(
  runner: ThumbnailBrowserRunner = runAgentBrowserCommand,
): Promise<void> {
  await Promise.all(
    workerSlots.map(async (slot) => {
      if (slot.idleTimer) {
        clearTimeout(slot.idleTimer);
        slot.idleTimer = null;
      }
      if (!slot.alive) return;
      slot.alive = false;
      await runner(slot.sessionId, ["close"], { quiet: true, timeoutMs: 5_000 }).catch(
        () => undefined,
      );
    }),
  );
}

export interface WarmBrowserCommandResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export interface WarmBrowserSessionHandle {
  readonly sessionId: string;
  readonly run: (args: string[], timeoutMs?: number) => Promise<WarmBrowserCommandResult>;
  readonly markAlive: () => void;
  readonly markUnhealthy: () => void;
}

/**
 * Runs a headless `agent-browser` task (thumbnail render or DOM/visual audit) on a pooled
 * persistent warm session so consecutive audits & thumbnails avoid cold Chromium startups.
 * Automatically tracks session liveness, resets clean sessions to `about:blank` on release,
 * and force-closes unhealthy/timed-out/errored sessions so no daemon or dirty tab leaks.
 */
export async function withWarmBrowserSession<T>(
  options: {
    readonly priority?: ThumbnailRenderPriority | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly defaultTimeoutMs?: number | undefined;
  },
  work: (session: WarmBrowserSessionHandle) => Promise<T>,
): Promise<T | null> {
  const slot = await acquireWorkerSlot(options.priority ?? "high", options.signal);
  if (!slot) return null;

  let unhealthy = false;
  let invoked = false;
  const run = async (args: string[], timeoutMs?: number): Promise<WarmBrowserCommandResult> => {
    invoked = true;
    try {
      const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` };
      const { stdout, stderr } = await execFileAsync(
        resolveAgentBrowserBin(env),
        ["--session", slot.sessionId, ...args],
        {
          encoding: "utf8",
          timeout: timeoutMs ?? options.defaultTimeoutMs ?? 20_000,
          maxBuffer: 16 * 1024 * 1024,
          env,
        },
      );
      if (args[0] !== "close") {
        slot.alive = true;
      }
      return { ok: true, stdout: stdout ?? "", stderr: stderr ?? "" };
    } catch (err) {
      const e = err as {
        stdout?: string;
        stderr?: string;
        message?: string;
        killed?: boolean;
        signal?: string | null;
      };
      if (e.killed || e.signal) {
        unhealthy = true;
      }
      return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr ?? e.message ?? "" };
    }
  };

  try {
    return await work({
      sessionId: slot.sessionId,
      run,
      markAlive: () => {
        slot.alive = true;
      },
      markUnhealthy: () => {
        unhealthy = true;
      },
    });
  } catch (err) {
    unhealthy = true;
    throw err;
  } finally {
    if (unhealthy) {
      slot.alive = false;
      if (invoked) {
        await run(["close"], 5_000).catch(() => undefined);
      }
    } else if (slot.alive) {
      const resetRes = await run(["open", "about:blank"], 5_000).catch(() => ({
        ok: false,
        stdout: "",
        stderr: "",
      }));
      if (!resetRes.ok) {
        slot.alive = false;
        await run(["close"], 5_000).catch(() => undefined);
      }
    }
    releaseWorkerSlot(slot, runAgentBrowserCommand);
  }
}

export interface RenderHtmlThumbnailOptions {
  /** Absolute path of the HTML file on disk (used as `<base>` and relative asset root). */
  readonly absPath: string;
  /** Root directory of the agent workspace for rewriting `/api/loom/files/agent/...` URLs. */
  readonly workspaceDir: string;
  /** CSS viewport width (defaults to 1280). */
  readonly viewportWidth?: number | undefined;
  /** When true, captures the full vertical height of the webpage; otherwise captures hero fold. */
  readonly fullPage?: boolean | undefined;
  /** Presentation decks capture a 1280x720 first slide instead of tall scroll height. */
  readonly isPresentation?: boolean | undefined;
  /** When true alongside `isPresentation`, also attempts to capture slide 2 for dual preview. */
  readonly captureSecondSlide?: boolean | undefined;
  /** High priority (canvas cards / hover preview) always preempts low priority (drawer batch prewarm). */
  readonly priority?: ThumbnailRenderPriority | undefined;
  /** Optional abort signal to cancel queued work when client disconnects or scrolls away. */
  readonly signal?: AbortSignal | undefined;
}

export interface PrepareThumbnailHtmlOptions {
  /** Absolute path of the HTML file on disk (used as `<base>` and relative asset root). */
  readonly absPath: string;
  /** Root directory of the agent workspace for rewriting `/api/loom/files/agent/...` URLs. */
  readonly workspaceDir: string;
  /** When true, normalizes presentation decks to match Detail View's 1280x720 single-slide stage. */
  readonly isPresentation?: boolean | undefined;
}

const EXTERNAL_CSS_IMPORT_RE =
  /@import\s+(?:url\(\s*(?:"((?:https?:)?\/\/[^"]*)"|'((?:https?:)?\/\/[^']*)'|([^)\s]*\/\/[^)\s]*))\s*\)|"((?:https?:)?\/\/[^"]*)"|'((?:https?:)?\/\/[^']*)')[^;]*;?/gi;

const THUMBNAIL_SCROLL_REVEAL_CSS = [
  "::-webkit-scrollbar{display:none!important}",
  "html,body{scrollbar-width:none!important}",
  "p,li{text-wrap:auto!important}",
  "*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}",
  "[data-reveal]:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  "[data-aos]:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  "[data-scroll]:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".reveal:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".reveal-up:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".reveal-item:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".fade-up:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".fade-in:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".scroll-reveal:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".animate-on-scroll:not([aria-hidden='true']):not([hidden]):not(.is-hidden),",
  ".stagger-item:not([aria-hidden='true']):not([hidden]):not(.is-hidden){",
  "opacity:1!important;transform:none!important;visibility:visible!important;",
  "}",
].join("");

/**
 * Prevents non-premultiplied semi-transparent WebGL shaders (common when authors call
 * `getContext('webgl2', { alpha: true })` without `premultipliedAlpha: false` and output
 * `vec4(rgb, 0.55)`) from blowing out to solid `#FFFFFF` white over light backgrounds.
 */
export const THUMBNAIL_WEBGL_PREMULTIPLIED_GUARD_SCRIPT = `<script data-loom-thumb-webgl-guard="1">(function(){try{var p=HTMLCanvasElement.prototype,o=p.getContext;if(!o||o.__loomWglGuard)return;var w=function(t,a){if((t==="webgl"||t==="webgl2"||t==="experimental-webgl")&&a&&typeof a==="object"&&a.alpha!==false&&a.premultipliedAlpha===undefined){var n=Object.assign({},a,{premultipliedAlpha:false});return o.call(this,t,n);}return o.call(this,t,a);};w.__loomWglGuard=true;p.getContext=w;}catch(_){}})();</script>`;

/**
 * Rewrites `/api/loom[/spaces/:spaceId]/files/(agent|group)/:id/:relPath` asset URLs to local
 * `file://` URLs when the target file exists in `workspaceDir`, shared across thumbnail rendering
 * and headless webpage/deck audits.
 */
export function rewriteWorkspaceFileUrlsForHeadlessHtml(
  html: string,
  workspaceDir: string | undefined,
): string {
  if (!html || !workspaceDir) return html;
  return html.replace(
    /\/api\/loom(?:\/spaces\/[^/"'\s)]+)?\/files\/(?:agent|group)\/[^/"'\s)]+\/([^"'\s)?]+)(?:\?[^"'\s)]*)?/gi,
    (match, rawRel: string) => {
      try {
        const decodedRel = decodeURIComponent(rawRel).replace(/^\/+/, "");
        const resolved = join(workspaceDir, decodedRel);
        if (existsSync(resolved)) {
          return pathToFileURL(resolved).href;
        }
      } catch {
        // Leave original URL if decoding fails.
      }
      return match;
    },
  );
}

function convertExternalStyleImports(html: string): { html: string; importLinks: string[] } {
  const seen = new Set<string>();
  const importLinks: string[] = [];
  const nextHtml = html.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_m, open: string, css: string, close: string) => {
      const cleaned = css.replace(
        EXTERNAL_CSS_IMPORT_RE,
        (_im, u1?: string, u2?: string, u3?: string, u4?: string, u5?: string) => {
          const rawUrl = (u1 || u2 || u3 || u4 || u5 || "").trim();
          const href = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl;
          if (href && /^https?:\/\//i.test(href) && !seen.has(href)) {
            seen.add(href);
            const escaped = href.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
            importLinks.push(
              `<link rel="stylesheet" href="${escaped}" media="print" onload="this.media='all'" />`,
            );
          }
          return "";
        },
      );
      return `${open}${cleaned}${close}`;
    },
  );
  return { html: nextHtml, importLinks };
}

/**
 * Rewrites workspace asset URLs, forces `<img>` tags to eager/sync loading, injects `<base>`,
 * guards WebGL premultiplied-alpha blowouts, ensures scroll-reveal blocks stay visible,
 * and hides scrollbars so headless screenshots render all illustrations cleanly.
 */
export function prepareThumbnailHtml(html: string, options: PrepareThumbnailHtmlOptions): string {
  const baseDir = dirname(options.absPath);
  const rewrittenUrls = rewriteWorkspaceFileUrlsForHeadlessHtml(html, options.workspaceDir);

  // Static attributes like loading="lazy" and decoding="async" cause headless full-page captures
  // at scroll y=0 to leave below-the-fold images blank until scrolled into view.
  const eagerImgs = rewrittenUrls.replace(/<img\b[^>]*>/gi, (imgTag) =>
    imgTag
      .replace(/\bloading\s*=\s*(["'])lazy\1/gi, "loading=$1eager$1")
      .replace(/\bloading\s*=\s*lazy\b/gi, 'loading="eager"')
      .replace(/\bdecoding\s*=\s*(["'])async\1/gi, "decoding=$1sync$1")
      .replace(/\bdecoding\s*=\s*async\b/gi, 'decoding="sync"'),
  );

  // Make external http(s) font/icon stylesheets non-render-blocking so slow or blocked
  // CDNs never stall headless navigation past its timeout, while fast CDNs still resolve
  // before capture via document.fonts.ready. Local/file:// stylesheets stay blocking.
  const nonBlockingStyles = eagerImgs.replace(/<link\b[^>]*>/gi, (linkTag) => {
    if (!/\brel\s*=\s*(["']?)stylesheet\1/i.test(linkTag)) return linkTag;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(linkTag);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "";
    if (!/^https?:\/\//i.test(href)) return linkTag;
    if (/\bmedia\s*=/i.test(linkTag) || /\bonload\s*=/i.test(linkTag)) return linkTag;
    return linkTag.replace(
      /\s*\/?>\s*$/,
      (end) => ` media="print" onload="this.media='all'"${end.includes("/") ? " />" : ">"}`,
    );
  });

  const { html: withSafeImports, importLinks } = convertExternalStyleImports(nonBlockingStyles);
  const presentationSingleSlideCss = options.isPresentation
    ? `<style data-loom-presentation-thumb-unify="1">
html, body {
  width: 1280px !important;
  height: 720px !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: hidden !important;
}
.loom-deck-viewport, .loom-deck-stage {
  width: 1280px !important;
  height: 720px !important;
  margin: 0 !important;
  padding: 0 !important;
  transform: none !important;
  box-shadow: none !important;
  border-radius: 0 !important;
  overflow: hidden !important;
  position: relative !important;
}
.loom-slide:first-of-type, section[data-loom-slide]:first-of-type {
  position: relative !important;
  inset: auto !important;
  width: 1280px !important;
  height: 720px !important;
  opacity: 1 !important;
  visibility: visible !important;
  transform: none !important;
  transition: none !important;
}
.loom-slide [data-loom-anim] {
  animation: none !important;
  opacity: 1 !important;
  transform: none !important;
}
.loom-hud, [data-loom-hud], .loom-deck-controls, .loom-deck-nav, .loom-slide-hud, [data-loom-deck-controls] {
  display: none !important;
}
</style>`
    : "";
  const injectedHead = [
    !/<base\b/i.test(withSafeImports)
      ? `<base href="${pathToFileURL(baseDir).href.replace(/\/?$/, "/")}" />`
      : "",
    THUMBNAIL_WEBGL_PREMULTIPLIED_GUARD_SCRIPT,
    ...importLinks,
    `<style data-loom-thumb-stabilizer="1">${THUMBNAIL_SCROLL_REVEAL_CSS}</style>`,
  ]
    .filter(Boolean)
    .join("");
  let output = /<head\b[^>]*>/i.test(withSafeImports)
    ? withSafeImports.replace(/<head\b[^>]*>/i, (m) => `${m}${injectedHead}`)
    : `${injectedHead}${withSafeImports}`;
  if (presentationSingleSlideCss) {
    output = /<\/head>/i.test(output)
      ? output.replace(/<\/head>/i, `${presentationSingleSlideCss}\n</head>`)
      : `${output}${presentationSingleSlideCss}`;
  }
  return output;
}

function buildThumbnailSettleScript(fullPage: boolean): string {
  return `(async () => {
    if (document.querySelector(".loom-slide, [data-loom-slide]")) {
      document.documentElement.setAttribute("data-loom-audit", "1");
    }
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
    await Promise.race([waitImages, new Promise((r) => setTimeout(r, 3000))]);
    if (${fullPage ? "true" : "false"}) {
      // Sweep top-level window scroll once so IntersectionObserver-driven scroll-reveal
      // sections and any pending below-the-fold lazy images settle visible before full capture.
      const totalH = Math.max(
        document.documentElement?.scrollHeight ?? 0,
        document.body?.scrollHeight ?? 0,
      );
      const vh = Math.max(300, window.innerHeight || 900);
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
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1000))]);
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
  })()`;
}

/**
 * Promotes full-viewport `position: fixed` background layers (`z-index <= 0`, visible, covering
 * the viewport) to span the full document height right before `--full` screenshot capture so
 * tall canvas thumbnails never exhibit a hard horizontal cut seam at the 900px fold line.
 */
export function buildFullPageBackdropExpandScript(): string {
  return `(() => {
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    // Collapse scroll-driven sticky spacer tracks (e.g. 300vh outer wrapper with a single 100vh
    // sticky stage) before measuring full-page height so static thumbnails never show 2x blank space.
    for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
      if (!(el instanceof HTMLElement)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      if (cs.position === "fixed") continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < vh * 1.55 || el.children.length === 0) continue;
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
          if (cr.bottom - rect.top > vh * 1.25) hasDeepAbs = true;
        } else if (ccs.position !== "fixed") {
          childSum += Math.max(0, cr.height);
        }
      }
      if (hasSticky && !hasDeepAbs && childSum > 0 && rect.height >= childSum * 1.45) {
        el.style.setProperty("height", "auto", "important");
        el.style.setProperty("min-height", "0", "important");
      }
    }
    const docH = Math.max(
      document.documentElement?.scrollHeight ?? 0,
      document.body?.scrollHeight ?? 0,
      vh,
    );
    if (docH <= vh + 24) return;
    const anchorFixedToDocY = (el, targetDocTop) => {
      el.style.setProperty("position", "absolute", "important");
      el.style.setProperty("bottom", "auto", "important");
      const offsetParent = el.offsetParent;
      const parentTop =
        offsetParent && offsetParent !== document.documentElement && offsetParent !== document.body
          ? offsetParent.getBoundingClientRect().top + (window.scrollY || 0)
          : offsetParent === document.body
            ? offsetParent.getBoundingClientRect().top + (window.scrollY || 0)
            : 0;
      el.style.setProperty("top", Math.max(0, Math.round(targetDocTop - parentTop)) + "px", "important");
    };
    const fixedBackdrops = [];
    const fixedTopBars = [];
    const fixedBottomBars = [];
    for (const el of Array.from(document.body?.querySelectorAll("*") ?? [])) {
      if (!(el instanceof HTMLElement)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed") continue;
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const opacity = Number.parseFloat(cs.opacity || "1");
      if (!Number.isFinite(opacity) || opacity <= 0.01) continue;
      const z = Number.parseInt(cs.zIndex || "0", 10);
      const rect = el.getBoundingClientRect();
      if (Number.isFinite(z) && z <= 0 && rect.width >= vw * 0.9 && rect.height >= vh * 0.85) {
        fixedBackdrops.push(el);
      } else if (rect.top >= vh * 0.5 && rect.height > 0 && rect.height <= vh * 0.35) {
        const bottomGap = Math.max(0, vh - rect.bottom);
        fixedBottomBars.push({ el, targetDocTop: Math.max(0, docH - rect.height - bottomGap) });
      } else if (rect.top <= 48 && rect.height > 0 && rect.height <= vh * 0.25) {
        fixedTopBars.push({ el, targetDocTop: Math.max(0, rect.top) });
      }
    }
    for (const el of fixedBackdrops) {
      el.style.setProperty("position", "absolute", "important");
      el.style.setProperty("top", "0px", "important");
      el.style.setProperty("left", "0px", "important");
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("height", docH + "px", "important");
    }
    for (const item of fixedTopBars) anchorFixedToDocY(item.el, item.targetDocTop);
    for (const item of fixedBottomBars) anchorFixedToDocY(item.el, item.targetDocTop);
  })()`;
}

export interface RenderHtmlThumbnailsOptions extends RenderHtmlThumbnailOptions {
  /** Also capture a full-page canvas JPEG from the same open page session (ignored for presentations). */
  readonly alsoFullPage?: boolean | undefined;
}

const INTRINSIC_VIEWPORT_WIDTH_RE = /(?:^|[\s,;])width\s*=\s*(\d{3,4})(?:\.\d+)?(?=$|[\s,;])/i;
const INTRINSIC_WIDTH_PX_RE = /(?:^|;)\s*width\s*:\s*(\d{3,4}(?:\.\d+)?)\s*px\b/i;
const INTRINSIC_HEIGHT_PX_RE = /(?:^|;)\s*height\s*:\s*(\d{3,5}(?:\.\d+)?)\s*px\b/i;
const INTRINSIC_SELECTOR_RE = /^(?:body(?:\[[^\]]*\])?|\.figma-(?:canvas|official))$/i;

function clampIntrinsicDimension(value: unknown, min: number, max: number): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : undefined;
}

/**
 * Detects an explicit fixed design viewport declared in HTML (`<meta name="viewport">`,
 * `body` inline width, or top-level `body`/`.figma-canvas`/`.figma-official` CSS rules) so
 * wide desktop artboards such as 1728px or 2583px Figma frames are captured at native width.
 */
export function detectHtmlIntrinsicViewport(
  html: string,
): { width: number; height?: number } | null {
  const source = String(html || "");
  if (!source) return null;

  const metaMatches = source.matchAll(/<meta\b[^>]*>/gi);
  for (const m of metaMatches) {
    const tag = m[0];
    if (!/\bname\s*=\s*(?:"viewport"|'viewport'|viewport\b)/i.test(tag)) continue;
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const content = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? "";
    const widthMatch = INTRINSIC_VIEWPORT_WIDTH_RE.exec(content);
    const width = widthMatch ? clampIntrinsicDimension(widthMatch[1], 320, 4096) : undefined;
    if (width) return { width };
  }

  const bodyMatch = /<body\b([^>]*)>/i.exec(source);
  if (bodyMatch?.[1]) {
    const styleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(bodyMatch[1]);
    const inlineStyle = styleMatch?.[1] ?? styleMatch?.[2] ?? "";
    const widthMatch = INTRINSIC_WIDTH_PX_RE.exec(inlineStyle);
    const width = widthMatch ? clampIntrinsicDimension(widthMatch[1], 320, 4096) : undefined;
    if (width) {
      const heightMatch = INTRINSIC_HEIGHT_PX_RE.exec(inlineStyle);
      const height = heightMatch ? clampIntrinsicDimension(heightMatch[1], 240, 16000) : undefined;
      return height ? { width, height } : { width };
    }
  }

  const styleMatches = source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi);
  for (const sm of styleMatches) {
    const clean = (sm[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
    let i = 0;
    const len = clean.length;
    while (i < len) {
      while (i < len && /\s/.test(clean[i] ?? "")) i++;
      if (i >= len) break;
      const brace = clean.indexOf("{", i);
      const semi = clean.indexOf(";", i);
      if (brace < 0) break;
      if (semi >= 0 && semi < brace) {
        i = semi + 1;
        continue;
      }
      const header = clean.slice(i, brace).trim();
      let depth = 1;
      let j = brace + 1;
      while (j < len && depth > 0) {
        if (clean[j] === "{") depth++;
        else if (clean[j] === "}") depth--;
        j++;
      }
      const body = clean.slice(brace + 1, Math.max(brace + 1, j - 1));
      i = j;
      if (!header || header.startsWith("@")) continue;
      const selectors = header.split(",").map((s) => s.trim());
      if (selectors.some((sel) => INTRINSIC_SELECTOR_RE.test(sel))) {
        const widthMatch = INTRINSIC_WIDTH_PX_RE.exec(body);
        const width = widthMatch ? clampIntrinsicDimension(widthMatch[1], 320, 4096) : undefined;
        if (width) {
          const heightMatch = INTRINSIC_HEIGHT_PX_RE.exec(body);
          const height = heightMatch
            ? clampIntrinsicDimension(heightMatch[1], 240, 16000)
            : undefined;
          return height ? { width, height } : { width };
        }
      }
    }
  }

  return null;
}

/**
 * Renders compressed JPEG thumbnail(s) (`hero` viewport fold + optional `canvas` full-page)
 * in a persistent warm `agent-browser` worker pool with high/low priority and abort support.
 */
export async function renderHtmlThumbnailsToBuffers(
  html: string,
  options: RenderHtmlThumbnailsOptions,
  runner: ThumbnailBrowserRunner = runAgentBrowserCommand,
): Promise<RenderedHtmlThumbnails> {
  if (options.signal?.aborted) {
    return { hero: null, canvas: null };
  }

  const isPresentation = Boolean(options.isPresentation);
  const requestedVw = Math.max(360, Math.min(4096, Math.round(options.viewportWidth ?? 1440)));
  const intrinsic =
    !isPresentation && requestedVw >= 1280 ? detectHtmlIntrinsicViewport(html) : null;
  const vw = isPresentation ? 1280 : (intrinsic?.width ?? requestedVw);
  const vh = isPresentation ? 720 : vw <= 420 ? 844 : vw <= 900 ? 1024 : 900;
  const wantFullPage = !isPresentation && Boolean(options.fullPage || options.alsoFullPage);
  const wantHero = isPresentation || !options.fullPage || Boolean(options.alsoFullPage);

  // Prepare HTML before acquiring a browser worker slot so prep failures never leak `slot.busy`.
  const preparedHtml = prepareThumbnailHtml(html, {
    absPath: options.absPath,
    workspaceDir: options.workspaceDir,
    isPresentation,
  });

  const priority = options.priority ?? "high";
  const slot = await acquireWorkerSlot(priority, options.signal);
  if (!slot) {
    return { hero: null, canvas: null };
  }

  const run = (args: string[], quiet = false): Promise<boolean> =>
    runner(slot.sessionId, args, { quiet });

  let dir: string | null = null;
  let healthy = false;
  try {
    if (options.signal?.aborted) return { hero: null, canvas: null };
    dir = await mkdtemp(join(tmpdir(), "loom-web-thumb-"));
    const htmlPath = join(dir, "thumb-target.html");
    const outHeroPath = join(dir, "thumb-hero.jpg");
    const outCanvasPath = join(dir, "thumb-canvas.jpg");
    await writeFile(htmlPath, preparedHtml, "utf8");
    if (!(await run(["set", "viewport", String(vw), String(vh)]))) {
      return { hero: null, canvas: null };
    }
    if (options.signal?.aborted) return { hero: null, canvas: null };
    if (!(await run(["open", pathToFileURL(htmlPath).href]))) {
      return { hero: null, canvas: null };
    }
    slot.alive = true;
    await run(["wait", "150"], true);
    if (options.signal?.aborted) return { hero: null, canvas: null };
    await run(["eval", buildThumbnailSettleScript(wantFullPage)], true);
    if (options.signal?.aborted) return { hero: null, canvas: null };

    let heroBytes: Buffer | null = null;
    if (wantHero) {
      if (
        await run([
          "screenshot",
          "--screenshot-format",
          "jpeg",
          "--screenshot-quality",
          "80",
          outHeroPath,
        ])
      ) {
        const read = await readFile(outHeroPath).catch(() => null);
        if (read && read.byteLength > 0) heroBytes = read;
      }
    }

    if (isPresentation) {
      let secondSlideBytes: Buffer | null = null;
      if (options.captureSecondSlide && heroBytes && !options.signal?.aborted) {
        const outSecondPath = join(dir, "thumb-slide2.jpg");
        const advanceScript = `(() => {
          const slides = Array.from(document.querySelectorAll('[data-loom-slide], .loom-slide, .slide, section.slide, section[data-slide]'));
          if (slides.length >= 2) {
            slides.forEach((el, idx) => {
              el.classList.toggle('active', idx === 1);
              el.classList.toggle('is-active', idx === 1);
              if (el instanceof HTMLElement) {
                if (idx === 1) {
                  el.style.display = '';
                  el.style.visibility = 'visible';
                  el.style.opacity = '1';
                }
              }
            });
            slides[1].scrollIntoView({ behavior: 'instant', block: 'start' });
            return true;
          }
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
          const h = window.innerHeight || 720;
          if (document.documentElement.scrollHeight > h * 1.4) {
            window.scrollTo(0, h);
            return true;
          }
          return false;
        })()`;
        await run(["eval", advanceScript], true);
        await run(["wait", "140"], true);
        if (
          await run([
            "screenshot",
            "--screenshot-format",
            "jpeg",
            "--screenshot-quality",
            "80",
            outSecondPath,
          ])
        ) {
          const read = await readFile(outSecondPath).catch(() => null);
          if (read && read.byteLength > 0 && !read.equals(heroBytes)) {
            secondSlideBytes = read;
          }
        }
      }
      healthy = Boolean(heroBytes);
      return {
        hero: heroBytes,
        canvas: heroBytes,
        ...(secondSlideBytes ? { secondSlide: secondSlideBytes } : {}),
      };
    }

    let canvasBytes: Buffer | null = null;
    if (wantFullPage && !options.signal?.aborted) {
      await run(["eval", buildFullPageBackdropExpandScript()], true);
      if (
        await run([
          "screenshot",
          "--full",
          "--screenshot-format",
          "jpeg",
          "--screenshot-quality",
          "78",
          outCanvasPath,
        ])
      ) {
        const read = await readFile(outCanvasPath).catch(() => null);
        if (read && read.byteLength > 0) canvasBytes = read;
      }
    }

    healthy = Boolean(heroBytes || canvasBytes);
    return {
      hero: heroBytes ?? canvasBytes,
      canvas: canvasBytes ?? heroBytes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[render-html-thumbnail] unexpected error for ${options.absPath}: ${message}`);
    return { hero: null, canvas: null };
  } finally {
    if (slot.alive) {
      if (healthy && !options.signal?.aborted) {
        await run(["open", "about:blank"], true).catch(() => undefined);
      } else {
        slot.alive = false;
        await run(["close"], true).catch(() => undefined);
      }
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    releaseWorkerSlot(slot, runner);
  }
}

/**
 * Renders an HTML workspace file to an image Buffer via headless `agent-browser`
 * so zoomed-out canvas cards still show real webpage thumbnails in browser-only sessions
 * (where Electron's offscreen `captureHtml` bridge is unavailable).
 * Fails soft (`null`) when headless browser is unavailable.
 */
export async function renderHtmlThumbnailToBuffer(
  html: string,
  options: RenderHtmlThumbnailOptions,
  runner?: ThumbnailBrowserRunner,
): Promise<Buffer | null> {
  const result = await renderHtmlThumbnailsToBuffers(html, options, runner);
  return options.fullPage && !options.isPresentation ? result.canvas : result.hero;
}
