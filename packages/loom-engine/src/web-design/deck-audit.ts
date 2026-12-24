import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { resolveAgentBrowserBin } from "../browser/agent-browser-service.js";
import type { DeckAuditOptions } from "./deck-audit-eval.js";
import {
  auditDeckStatic,
  evaluateDeckSlideMetrics,
  pickDeckScreenshotIndices,
} from "./deck-audit-eval.js";
import type { DeckSlideMetrics } from "./deck-audit-script.js";
import { DECK_ACTIVATE_FN, DECK_METRICS_SCRIPT } from "./deck-audit-script.js";
import { DECK_STAGE } from "./deck-spec.js";
import type { WebpageAuditIssue } from "./visual-audit.js";
import { auditAiSlopSignals } from "./visual-audit.js";

const execFileAsync = promisify(execFile);

export interface DeckAuditReport {
  readonly passed: boolean;
  readonly issues: readonly WebpageAuditIssue[];
  readonly slideCount: number;
  /** Rendered 1280×720 PNGs keyed by 1-based slide number, ascending. */
  readonly screenshots: readonly { readonly slide: number; readonly path: string }[];
  readonly elapsedMs: number;
  readonly skippedReason?: string;
}

export interface AuditRenderedDeckOptions extends DeckAuditOptions {
  /** Directory receiving `slide-NN.png`; no screenshots are taken when omitted. */
  readonly screenshotDir?: string | undefined;
  readonly maxScreenshots?: number | undefined;
  readonly baseDir?: string | undefined;
}

/** Webpage-only slop signals that do not apply to fixed-frame decks (static slides and system fonts are fine). */
const WEB_ONLY_SLOP_CODES = new Set<WebpageAuditIssue["code"]>([
  "flat-missing-webfont",
  "flat-zero-motion",
  "weak-type-hierarchy",
]);

const RUNTIME_ERROR_TRAP =
  '<script>(function(){window.__loomRuntimeErrors=[];window.addEventListener("error",function(e){if(e&&e.message)window.__loomRuntimeErrors.push(String(e.message).slice(0,140));});})();</script>';

function parseEvalJson<T>(stdout: string): T | undefined {
  const raw = stdout.trim();
  if (!raw) return undefined;
  try {
    let value: unknown = JSON.parse(raw);
    if (typeof value === "string") value = JSON.parse(value);
    return value as T;
  } catch {
    return undefined;
  }
}

/**
 * Renders the deck in headless Chromium at the 1280×720 stage and audits EVERY slide:
 * geometry, clipping, overlap, type size, contrast and hierarchy, plus the static source
 * checks. Takes representative per-slide screenshots for the multimodal evaluator.
 */
export async function auditRenderedDeckHtml(
  html: string,
  options: AuditRenderedDeckOptions = {},
): Promise<DeckAuditReport> {
  const start = Date.now();
  const issues: WebpageAuditIssue[] = [
    ...auditDeckStatic(html, options),
    ...auditAiSlopSignals(html).filter((i) => !WEB_ONLY_SLOP_CODES.has(i.code)),
  ];
  const staticReport = (reason: string): DeckAuditReport => ({
    passed: !issues.some((i) => i.severity === "error"),
    issues,
    slideCount: 0,
    screenshots: [],
    elapsedMs: Date.now() - start,
    skippedReason: reason,
  });

  const dir = mkdtempSync(join(tmpdir(), "loom-deck-audit-"));
  const htmlPath = join(dir, "audit-deck.html");
  const sessionId = `loom-deck-audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const effectiveWorkspaceDir = options.baseDir
    ? options.baseDir.replace(/\/outputs(?:\/[^/]+)*\/?$/, "")
    : undefined;
  const rewrittenHtml = effectiveWorkspaceDir
    ? html.replace(
        /\/api\/loom\/files\/(?:agent|group)\/[^/"'\s)]+\/([^"'\s)?]+)(?:\?[^"'\s)]*)?/gi,
        (match, rawRel: string) => {
          try {
            const decodedRel = decodeURIComponent(rawRel).replace(/^\/+/, "");
            const absPath = join(effectiveWorkspaceDir, decodedRel);
            if (existsSync(absPath)) {
              return pathToFileURL(absPath).href;
            }
          } catch {
            // Fall back to original URL if decode fails
          }
          return match;
        },
      )
    : html;
  const baseTag =
    options.baseDir && !/<base\b/i.test(rewrittenHtml)
      ? `<base href="${pathToFileURL(`${options.baseDir.replace(/\/+$/, "")}/`).href}" />`
      : "";
  const auditHtml = /<head\b[^>]*>/i.test(rewrittenHtml)
    ? rewrittenHtml.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}${RUNTIME_ERROR_TRAP}`)
    : `${baseTag}${RUNTIME_ERROR_TRAP}${rewrittenHtml}`;
  writeFileSync(htmlPath, auditHtml, "utf8");

  const run = async (args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> => {
    try {
      const env = { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` };
      const { stdout, stderr } = await execFileAsync(
        resolveAgentBrowserBin(env),
        ["--session", sessionId, ...args],
        {
          encoding: "utf8",
          timeout: 25_000,
          maxBuffer: 16 * 1024 * 1024,
          env,
        },
      );
      return { ok: true, stdout: stdout ?? "", stderr: stderr ?? "" };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr ?? e.message ?? "" };
    }
  };

  try {
    await run(["set", "viewport", String(DECK_STAGE.width), String(DECK_STAGE.height)]);
    const open = await run(["open", pathToFileURL(htmlPath).href]);
    if (!open.ok)
      return staticReport(`agent-browser unavailable: ${open.stderr.trim().slice(0, 120)}`);
    await run(["wait", "900"]);

    const metricsRes = await run(["eval", DECK_METRICS_SCRIPT]);
    const metrics = metricsRes.ok
      ? parseEvalJson<DeckSlideMetrics[]>(metricsRes.stdout)
      : undefined;
    if (!metrics || metrics.length === 0) {
      return staticReport("deck metrics unavailable");
    }
    issues.push(...evaluateDeckSlideMetrics(metrics, options));

    const errorsRes = await run(["eval", "JSON.stringify(window.__loomRuntimeErrors || [])"]);
    const runtimeErrors = parseEvalJson<string[]>(errorsRes.stdout) ?? [];
    if (runtimeErrors.length > 0) {
      issues.push({
        severity: "error",
        code: "runtime-js-error",
        message: `运行时 JS 报错：${runtimeErrors[0]}`,
        viewport: "desktop",
      });
    }

    const screenshots: { slide: number; path: string }[] = [];
    if (options.screenshotDir) {
      mkdirSync(options.screenshotDir, { recursive: true });
      const priority = [
        ...new Set(
          issues
            .filter((i) => i.slideIndex)
            .sort((a, b) => (a.severity === "error" ? -1 : 1) - (b.severity === "error" ? -1 : 1))
            .map((i) => (i.slideIndex as number) - 1),
        ),
      ];
      const picks = pickDeckScreenshotIndices(
        metrics.length,
        options.maxScreenshots ?? 12,
        priority,
      );
      for (const idx of picks) {
        const path = join(options.screenshotDir, `slide-${String(idx + 1).padStart(2, "0")}.png`);
        await run(["eval", `window.${DECK_ACTIVATE_FN}(${idx})`]);
        await run(["wait", "180"]);
        const shot = await run(["screenshot", path]);
        if (shot.ok) screenshots.push({ slide: idx + 1, path });
      }
    }

    return {
      passed: !issues.some((i) => i.severity === "error"),
      issues,
      slideCount: metrics.length,
      screenshots,
      elapsedMs: Date.now() - start,
    };
  } finally {
    await run(["close"]).catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
}
