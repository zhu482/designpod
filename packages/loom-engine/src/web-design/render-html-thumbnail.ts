import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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
  const dir = await mkdtemp(join(tmpdir(), "loom-web-thumb-"));
  const htmlPath = join(dir, "thumb-target.html");
  const outPath = join(dir, "thumb.png");
  const sessionId = `loom-thumb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const isPresentation = Boolean(options.isPresentation);
  const vw = isPresentation
    ? 1280
    : Math.max(360, Math.min(1920, Math.round(options.viewportWidth ?? 1280)));
  const vh = isPresentation ? 720 : 900;
  const fullPage = Boolean(options.fullPage) && !isPresentation;

  const baseDir = dirname(options.absPath);
  const rewrittenHtml = html.replace(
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

  const hideScrollbarsCss =
    "<style>::-webkit-scrollbar{display:none!important}html,body{scrollbar-width:none!important}</style>";
  const baseTag = !/<base\b/i.test(rewrittenHtml)
    ? `<base href="${pathToFileURL(baseDir).href.replace(/\/?$/, "/")}" />`
    : "";
  const preparedHtml = /<head\b[^>]*>/i.test(rewrittenHtml)
    ? rewrittenHtml.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}${hideScrollbarsCss}`)
    : `${baseTag}${hideScrollbarsCss}${rewrittenHtml}`;

  const run = async (args: string[]): Promise<boolean> => {
    try {
      await execFileAsync("agent-browser", ["--session", sessionId, ...args], {
        encoding: "utf8",
        timeout: 15_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` },
      });
      return true;
    } catch {
      return false;
    }
  };

  try {
    await writeFile(htmlPath, preparedHtml, "utf8");
    if (!(await run(["set", "viewport", String(vw), String(vh)]))) return null;
    if (!(await run(["open", pathToFileURL(htmlPath).href]))) return null;
    await run(["wait", "650"]);
    const shotArgs = fullPage ? ["screenshot", "--full", outPath] : ["screenshot", outPath];
    if (!(await run(shotArgs))) return null;
    const bytes = await readFile(outPath);
    return bytes.byteLength > 0 ? bytes : null;
  } catch {
    return null;
  } finally {
    await run(["close"]).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
