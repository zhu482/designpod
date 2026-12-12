import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ThumbnailRenderPriority = "high" | "low";

export interface RenderedHtmlThumbnails {
  readonly hero: Buffer | null;
  readonly canvas: Buffer | null;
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

const workerSlots: ThumbnailWorkerSlot[] = Array.from(
  { length: MAX_CONCURRENT_RENDERS },
  (_, index) => ({
    id: index,
    sessionId: `loom-thumb-pool-${index}`,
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
    await execFileAsync("agent-browser", ["--session", sessionId, ...args], {
      encoding: "utf8",
      timeout: options?.timeoutMs ?? 20_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` },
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

function scheduleWorkerIdleClose(slot: ThumbnailWorkerSlot, runner: ThumbnailBrowserRunner): void {
  if (slot.idleTimer) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  }
  if (!slot.alive) return;
  slot.idleTimer = setTimeout(() => {
    slot.idleTimer = null;
    if (slot.busy || !slot.alive) return;
    slot.alive = false;
    void runner(slot.sessionId, ["close"], { quiet: true, timeoutMs: 5_000 }).catch(
      () => undefined,
    );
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
}

/**
 * Rewrites workspace asset URLs, forces `<img>` tags to eager/sync loading, injects `<base>`,
 * and hides scrollbars so headless screenshots render all illustrations cleanly.
 */
export function prepareThumbnailHtml(html: string, options: PrepareThumbnailHtmlOptions): string {
  const baseDir = dirname(options.absPath);
  const rewrittenUrls = html.replace(
    /\/api\/loom\/files\/(?:agent|group)\/[^/"'\s)]+\/([^"'\s)?]+)(?:\?[^"'\s)]*)?/gi,
    (match, rawRel: string) => {
      try {
        const decodedRel = decodeURIComponent(rawRel).replace(/^\/+/, "");
        const resolved = join(options.workspaceDir, decodedRel);
        if (existsSync(resolved)) {
          return pathToFileURL(resolved).href;
        }
      } catch {
        // Leave original URL if decoding fails.
      }
      return match;
    },
  );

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

  const hideScrollbarsCss =
    "<style>::-webkit-scrollbar{display:none!important}html,body{scrollbar-width:none!important}</style>";
  const baseTag = !/<base\b/i.test(nonBlockingStyles)
    ? `<base href="${pathToFileURL(baseDir).href.replace(/\/?$/, "/")}" />`
    : "";
  return /<head\b[^>]*>/i.test(nonBlockingStyles)
    ? nonBlockingStyles.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}${hideScrollbarsCss}`)
    : `${baseTag}${hideScrollbarsCss}${nonBlockingStyles}`;
}

function buildThumbnailSettleScript(fullPage: boolean): string {
  return `(async () => {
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
      // Scroll only the top-level window so pending below-the-fold lazy images load
      // without mutating nested overflow:hidden containers or clipped artboard frames.
      const pending = imgs.filter((img) => !img.complete || img.naturalWidth === 0);
      const maxScrollY = Math.max(
        0,
        (document.documentElement?.scrollHeight ?? document.body?.scrollHeight ?? 0) - window.innerHeight,
      );
      if (pending.length > 0 && maxScrollY > 0) {
        const deadline = Date.now() + 800;
        const limit = Math.min(pending.length, 24);
        for (let i = 0; i < limit && Date.now() < deadline; i += 1) {
          const rect = pending[i].getBoundingClientRect();
          const targetY = Math.max(
            0,
            Math.min(maxScrollY, Math.round(rect.top + window.scrollY - window.innerHeight / 2)),
          );
          window.scrollTo({ top: targetY, left: 0, behavior: "instant" });
          await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        }
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
    }
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1000))]);
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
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
  const priority = options.priority ?? "high";
  const slot = await acquireWorkerSlot(priority, options.signal);
  if (!slot) {
    return { hero: null, canvas: null };
  }

  const dir = await mkdtemp(join(tmpdir(), "loom-web-thumb-"));
  const htmlPath = join(dir, "thumb-target.html");
  const outHeroPath = join(dir, "thumb-hero.jpg");
  const outCanvasPath = join(dir, "thumb-canvas.jpg");

  const isPresentation = Boolean(options.isPresentation);
  const requestedVw = Math.max(360, Math.min(4096, Math.round(options.viewportWidth ?? 1440)));
  const intrinsic =
    !isPresentation && requestedVw >= 1280 ? detectHtmlIntrinsicViewport(html) : null;
  const vw = isPresentation ? 1280 : (intrinsic?.width ?? requestedVw);
  const vh = isPresentation ? 720 : vw <= 420 ? 844 : vw <= 900 ? 1024 : 900;
  const wantFullPage = !isPresentation && Boolean(options.fullPage || options.alsoFullPage);
  const wantHero = isPresentation || !options.fullPage || Boolean(options.alsoFullPage);

  const preparedHtml = prepareThumbnailHtml(html, {
    absPath: options.absPath,
    workspaceDir: options.workspaceDir,
  });

  const run = (args: string[], quiet = false): Promise<boolean> =>
    runner(slot.sessionId, args, { quiet });

  let healthy = false;
  try {
    if (options.signal?.aborted) return { hero: null, canvas: null };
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
      healthy = Boolean(heroBytes);
      return { hero: heroBytes, canvas: heroBytes };
    }

    let canvasBytes: Buffer | null = null;
    if (wantFullPage && !options.signal?.aborted) {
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
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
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
