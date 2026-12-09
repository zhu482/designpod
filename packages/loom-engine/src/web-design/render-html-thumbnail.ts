import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MAX_CONCURRENT_RENDERS = 2;
let activeRenderCount = 0;
const renderWaitQueue: Array<() => void> = [];

async function withRenderSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeRenderCount >= MAX_CONCURRENT_RENDERS) {
    await new Promise<void>((resolve) => {
      renderWaitQueue.push(resolve);
    });
  }
  activeRenderCount += 1;
  try {
    return await task();
  } finally {
    activeRenderCount = Math.max(0, activeRenderCount - 1);
    const next = renderWaitQueue.shift();
    if (next) next();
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
export function prepareThumbnailHtml(
  html: string,
  options: PrepareThumbnailHtmlOptions,
): string {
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
    await Promise.race([waitImages, new Promise((r) => setTimeout(r, 6000))]);
    if (${fullPage ? "true" : "false"}) {
      const deadline = Date.now() + 1500;
      const limit = Math.min(imgs.length, 24);
      for (let i = 0; i < limit && Date.now() < deadline; i += 1) {
        imgs[i].scrollIntoView({ behavior: "instant", block: "center" });
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
  })()`;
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
): Promise<Buffer | null> {
  return withRenderSlot(async () => {
    const dir = await mkdtemp(join(tmpdir(), "loom-web-thumb-"));
    const htmlPath = join(dir, "thumb-target.html");
    const outPath = join(dir, "thumb.png");
    const sessionId = `loom-thumb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const isPresentation = Boolean(options.isPresentation);
    const vw = isPresentation
      ? 1280
      : Math.max(360, Math.min(1920, Math.round(options.viewportWidth ?? 1280)));
    const vh = isPresentation ? 720 : vw <= 420 ? 844 : vw <= 900 ? 1024 : 900;
    const fullPage = Boolean(options.fullPage) && !isPresentation;

    const preparedHtml = prepareThumbnailHtml(html, {
      absPath: options.absPath,
      workspaceDir: options.workspaceDir,
    });

    const run = async (args: string[], quiet = false): Promise<boolean> => {
      try {
        await execFileAsync("agent-browser", ["--session", sessionId, ...args], {
          encoding: "utf8",
          timeout: 25_000,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` },
        });
        return true;
      } catch (error) {
        if (!quiet) {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(
            `[render-html-thumbnail] step "${args[0] ?? "unknown"}" failed for ${options.absPath}: ${message}`,
          );
        }
        return false;
      }
    };

    try {
      await writeFile(htmlPath, preparedHtml, "utf8");
      if (!(await run(["set", "viewport", String(vw), String(vh)]))) return null;
      if (!(await run(["open", pathToFileURL(htmlPath).href]))) return null;
      await run(["wait", "350"], true);
      await run(["eval", buildThumbnailSettleScript(fullPage)], true);
      const shotArgs = fullPage ? ["screenshot", "--full", outPath] : ["screenshot", outPath];
      if (!(await run(shotArgs))) return null;
      const bytes = await readFile(outPath);
      return bytes.byteLength > 0 ? bytes : null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[render-html-thumbnail] unexpected error for ${options.absPath}: ${message}`);
      return null;
    } finally {
      await run(["close"], true).catch(() => undefined);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}
