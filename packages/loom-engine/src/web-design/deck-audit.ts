import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { DeckAuditOptions } from "./deck-audit-eval.js";
import {
  auditDeckStatic,
  evaluateDeckSlideMetrics,
  pickDeckScreenshotIndices,
} from "./deck-audit-eval.js";
import type { DeckSlideMetrics } from "./deck-audit-script.js";
import { DECK_ACTIVATE_FN, DECK_METRICS_SCRIPT } from "./deck-audit-script.js";
import { DECK_STAGE } from "./deck-spec.js";
import {
  rewriteWorkspaceFileUrlsForHeadlessHtml,
  withWarmBrowserSession,
} from "./render-html-thumbnail.js";
import type { WebpageAuditIssue } from "./visual-audit.js";
import { auditAiSlopSignals } from "./visual-audit.js";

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
  const effectiveWorkspaceDir = options.baseDir
    ? options.baseDir.replace(/\/outputs(?:\/[^/]+)*\/?$/, "")
    : undefined;
  const rewrittenHtml = rewriteWorkspaceFileUrlsForHeadlessHtml(
    html,
    effectiveWorkspaceDir,
  ).replace(/\s*\bloading\s*=\s*(?:"lazy"|'lazy')/gi, "");
  const baseTag =
    options.baseDir && !/<base\b/i.test(rewrittenHtml)
      ? `<base href="${pathToFileURL(`${options.baseDir.replace(/\/+$/, "")}/`).href}" />`
      : "";
  const auditHtml = /<head\b[^>]*>/i.test(rewrittenHtml)
    ? rewrittenHtml.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}${RUNTIME_ERROR_TRAP}`)
    : `${baseTag}${RUNTIME_ERROR_TRAP}${rewrittenHtml}`;
  writeFileSync(htmlPath, auditHtml, "utf8");

  try {
    const report = await withWarmBrowserSession({ priority: "high" }, async (session) => {
      await session.run(["set", "viewport", String(DECK_STAGE.width), String(DECK_STAGE.height)]);
      const open = await session.run(["open", pathToFileURL(htmlPath).href]);
      if (!open.ok) {
        return staticReport(`agent-browser unavailable: ${open.stderr.trim().slice(0, 120)}`);
      }

      // Single collapsed fonts/images settle + metrics collection + runtime error snapshot
      const combinedRes = await session.run(
        [
          "eval",
          `(async () => {
            try { if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 700))]); } catch {}
            await new Promise(r => setTimeout(r, 500));
            const rawMetrics = ${DECK_METRICS_SCRIPT};
            const metrics = typeof rawMetrics === "string" ? JSON.parse(rawMetrics) : rawMetrics;
            return JSON.stringify({ metrics, runtimeErrors: window.__loomRuntimeErrors || [] });
          })()`,
        ],
        25_000,
      );
      const parsed = combinedRes.ok
        ? parseEvalJson<{ metrics?: DeckSlideMetrics[]; runtimeErrors?: string[] }>(
            combinedRes.stdout,
          )
        : undefined;
      const metrics = parsed?.metrics;
      if (!metrics || metrics.length === 0) {
        return staticReport("deck metrics unavailable");
      }
      issues.push(...evaluateDeckSlideMetrics(metrics, options));

      const runtimeErrors = parsed?.runtimeErrors ?? [];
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
          // Collapsed slide activation + paint settle in one eval call
          await session.run([
            "eval",
            `(async () => { window.${DECK_ACTIVATE_FN}(${idx}); await new Promise(r => setTimeout(r, 150)); return true; })()`,
          ]);
          const shot = await session.run(["screenshot", path]);
          if (shot.ok) screenshots.push({ slide: idx + 1, path });
        }
      }

      return {
        passed: !issues.some((i) => i.severity === "error"),
        issues,
        slideCount: metrics.length,
        screenshots,
        elapsedMs: Date.now() - start,
      } satisfies DeckAuditReport;
    });

    return report ?? staticReport("warm browser session unavailable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
