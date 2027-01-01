/**
 * Deterministic Hard QA Gate for LLM-distilled Full Design System Capsules (`v7.0` primary +
 * legacy `v6.0` backwards compatibility).
 *
 * Single Source of Truth shared across ALL runtime product entrypoints AND offline CLI / batch
 * catalog builds:
 * - Compiler audit & YAML token integrity (`>= 80/100`)
 * - Full V7.7 frontmatter contract & code-first density check (`>= 45%` when enforced)
 * - Word-boundary source brand/domain leak scanner (outside `liveUrl:`)
 * - Real JS syntax verification via `node:vm` on every ` ```js ` / ` ```javascript ` block
 * - Synchronous Lucide CDN check (bans `defer` on lucide script)
 * - Probe-grounded fidelity checks for `<video data-loom-video-slot>`, `has_video: true`,
 *   `scroll-scrub`, `layered-25d`, `GSAP` / `Lenis`, and hidden-at-top nav warnings
 */

import { Script } from "node:vm";
import { auditDesignSystemMarkdown } from "./compiler.js";
import type { WebDeepStructureBundle } from "./preprocessors.js";

export interface DistilledFullValidationOptions {
  readonly sourceUrl?: string;
  readonly structure?: WebDeepStructureBundle;
  readonly extraBanTokens?: readonly string[];
  /** When true (default for CLI/catalog verification), enforces `>= 45%` code-first ratio on V7. */
  readonly enforceCodeDensity?: boolean;
}

export interface DistilledFullValidationStats {
  readonly chars: number;
  readonly lines: number;
  readonly codePct: number;
  readonly acts: number;
  readonly visualModules: number;
  readonly jsPassed: number;
  readonly jsTotal: number;
  readonly videosInProbe: number;
  readonly leaks: readonly string[];
}

export interface DistilledFullValidationResult {
  readonly valid: boolean;
  readonly schemaVersion?: "7.0" | "6.0";
  readonly reasons: readonly string[];
  readonly warnings: readonly string[];
  readonly stats: DistilledFullValidationStats;
}

const GENERIC_DOMAIN_TOKENS = new Set([
  "www",
  "app",
  "get",
  "try",
  "use",
  "the",
  "studio",
  "design",
  "labs",
  "lab",
  "health",
  "cloud",
  "tech",
  "digital",
  "creative",
  "agency",
  "works",
  "work",
  "site",
  "web",
  "home",
  "official",
  "page",
  "hq",
  "inc",
  "llc",
  "ltd",
  "co",
  "io",
  "ai",
  "com",
  "org",
  "net",
  "dev",
  "new",
  "one",
  "pro",
  "plus",
  "ride",
  "go",
  "my",
  "for",
  "and",
  "with",
  "from",
  "your",
  "our",
  "motion",
]);

const REQUIRED_V7_FRONTMATTER_KEYS = [
  "template_id:",
  "page_archetype:",
  "tone:",
  "section_blocks:",
  "aesthetic_summary:",
  "aesthetic_summary_zh:",
] as const;

export function deriveSourceBrandTokens(
  rawUrl: string | undefined,
  extraBanTokens?: readonly string[],
): string[] {
  const tokens = new Set<string>();
  if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      const strippedHost = host.replace(/^www\./, "");
      if (strippedHost.length >= 5) tokens.add(strippedHost);
      const parts = host.split(".").filter((p) => p && !GENERIC_DOMAIN_TOKENS.has(p));
      const stem = parts[0];
      if (stem && stem.length >= 4 && !GENERIC_DOMAIN_TOKENS.has(stem)) {
        tokens.add(stem);
        for (const sub of stem.split(/[-_]/)) {
          if (sub.length >= 4 && !GENERIC_DOMAIN_TOKENS.has(sub)) tokens.add(sub);
        }
      }
    } catch {
      // Ignore unparseable URL
    }
  }
  for (const extra of extraBanTokens ?? []) {
    const clean = extra.trim().toLowerCase();
    if (clean) tokens.add(clean);
  }
  return Array.from(tokens).sort();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validateJavaScriptCodeFences(markdown: string): {
  readonly jsPassed: number;
  readonly jsTotal: number;
  readonly errors: readonly string[];
} {
  const errors: string[] = [];
  const fenceRe = /```(?:js|javascript)\s*\r?\n([\s\S]*?)```/gi;
  let jsTotal = 0;
  let jsPassed = 0;
  for (const match of markdown.matchAll(fenceRe)) {
    const code = (match[1] ?? "").trim();
    if (!code) continue;
    jsTotal += 1;
    try {
      new Script(code, { filename: `v7-act-block-${jsTotal}.js` });
      jsPassed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
      errors.push(`JS syntax error in code block #${jsTotal}: ${msg}`);
    }
  }
  return { jsPassed, jsTotal, errors };
}

/**
 * Validates an LLM-distilled `depth: "full"` design system Markdown document.
 * Accepts BOTH `loom.design-system/v7` (primary) and legacy `loom.design-system/v6`.
 */
export function validateDistilledFullMarkdown(
  markdown: string,
  options?: DistilledFullValidationOptions,
): DistilledFullValidationResult {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const text = markdown.trim();
  const emptyStats: DistilledFullValidationStats = {
    chars: text.length,
    lines: text ? text.split("\n").length : 0,
    codePct: 0,
    acts: 0,
    visualModules: options?.structure?.visualModules?.length ?? 0,
    jsPassed: 0,
    jsTotal: 0,
    videosInProbe: options?.structure?.videos?.length ?? 0,
    leaks: [],
  };

  if (!text.startsWith("---")) {
    return { valid: false, reasons: ["Missing YAML frontmatter"], warnings, stats: emptyStats };
  }

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const fmText = fmMatch?.[1] ?? "";
  const { parsed, audit } = auditDesignSystemMarkdown(text);
  const schema = parsed.v3?.schema;
  const isV7 = schema === "loom.design-system/v7";
  const isV6 = schema === "loom.design-system/v6";
  if (!parsed.v3 || (!isV7 && !isV6)) {
    reasons.push(
      "Frontmatter must declare schema: loom.design-system/v7 (or legacy loom.design-system/v6)",
    );
  }
  if (parsed.v3?.depth !== "full") {
    reasons.push('Frontmatter must resolve depth: "full"');
  }
  if (!audit.gates.yamlParsedOk || !audit.gates.frontmatterOk || audit.totalScore < 80) {
    reasons.push(`Design system compiler audit failed (${audit.totalScore}/100)`);
  }
  if (!/##\s*1\.\s+/i.test(text) || !/##\s*2\.\s+/i.test(text)) {
    reasons.push("Missing required Section 1 (Global World Kernel) or Section 2 (Modular Acts)");
  }

  const sec2Match = /##\s*2\.[^\n]*\n([\s\S]*?)(?=\n##\s*3\.|$)/i.exec(text);
  const sec2Body = sec2Match?.[1] ?? "";
  const actHeaders = sec2Body.match(/^###\s+Act\s+\d+/gim) ?? [];
  if (actHeaders.length < 3) {
    reasons.push(`Need at least 3 modular Acts in Section 2 (found ${actHeaders.length})`);
  }

  const visualModulesCount = options?.structure?.visualModules?.length ?? 0;
  if (
    visualModulesCount >= 6 &&
    actHeaders.length < Math.max(3, Math.floor(visualModulesCount / 3))
  ) {
    warnings.push(
      `Act count (${actHeaders.length}) is notably lower than detected visualModules (${visualModulesCount}).`,
    );
  }

  // Compute code-first density
  let codeChars = 0;
  for (const m of text.matchAll(/```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g)) {
    codeChars += (m[1] ?? "").length;
  }
  const codePct = Math.round((codeChars / Math.max(1, text.length)) * 1000) / 10;

  // Legacy v6 strict no-hex rule inside Section 2; v7 allows micro-accent hex specs in Section 2.
  if (isV6 && /#[0-9a-fA-F]{3,8}\b/.test(sec2Body)) {
    reasons.push("Section 2 must not contain raw #HEX values (use Section 1 CSS variables only)");
  }

  const bodyWithoutFm = text.replace(/^---[\s\S]*?---/, "");
  const textWithoutLiveUrl = text.replace(/^liveUrl:.*$/gm, "");
  const brandTokens = deriveSourceBrandTokens(
    options?.sourceUrl ?? options?.structure?.url,
    options?.extraBanTokens,
  );
  const leaks: string[] = [];
  for (const tok of brandTokens) {
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(tok)}(?![a-z0-9])`, "i");
    if (pattern.test(textWithoutLiveUrl)) leaks.push(tok);
  }
  if (leaks.length > 0) {
    reasons.push(`Leaked source brand/domain token(s) outside liveUrl: ${leaks.join(", ")}`);
  }

  let jsPassed = 0;
  let jsTotal = 0;
  if (isV7) {
    for (const reqKey of REQUIRED_V7_FRONTMATTER_KEYS) {
      if (!fmText.includes(reqKey)) {
        reasons.push(`Missing required V7 frontmatter key: ${reqKey}`);
      }
    }
    if (options?.enforceCodeDensity && codePct < 45.0) {
      reasons.push(
        `Code-first ratio too low (${codePct}% < 45%); capsule must be code-first CSS/JS/HTML recipes`,
      );
    }

    const jsRes = validateJavaScriptCodeFences(bodyWithoutFm);
    jsPassed = jsRes.jsPassed;
    jsTotal = jsRes.jsTotal;
    for (const e of jsRes.errors.slice(0, 3)) {
      reasons.push(e);
    }

    if (/<script[^>]*lucide[^>]*\bdefer\b/i.test(bodyWithoutFm)) {
      reasons.push("Lucide CDN <script> must load synchronously (remove `defer` attribute)");
    }

    const probe = options?.structure;
    if (probe) {
      if ((probe.videos?.length ?? 0) > 0) {
        if (!/has_video:\s*true/i.test(fmText)) {
          reasons.push(
            `Probe detected ${probe.videos!.length} video(s), but YAML frontmatter lacks \`has_video: true\``,
          );
        }
        if (!/data-loom-video-slot|<video\b/i.test(bodyWithoutFm)) {
          reasons.push(
            `Source has ${probe.videos!.length} video stage(s) but Section 2 declares no \`data-loom-video-slot\``,
          );
        }
      }
      if (
        probe.canvases?.some((c) => c.role === "scroll-scrub-canvas") &&
        !/scroll-scrub/i.test(bodyWithoutFm)
      ) {
        reasons.push(
          'Source has a scroll-scrub canvas track but Section 2 omits `data-loom-media-stage="scroll-scrub"`',
        );
      }
      if ((probe.layeredDepthStages?.length ?? 0) > 0 && !/layered-25d/i.test(bodyWithoutFm)) {
        reasons.push(
          'Source has multi-plane 2.5D depth cutouts but Section 2 omits `data-loom-media-stage="layered-25d"`',
        );
      }
      if (
        (probe.motionLibsDetail?.gsap || probe.motionLibsDetail?.lenis) &&
        !/gsap|lenis/i.test(bodyWithoutFm)
      ) {
        reasons.push(
          "Source uses GSAP/Lenis motion stack but template omits GSAP/Lenis engine declarations",
        );
      }
      if (
        probe.navAtTop?.visibleAtTop === false &&
        !/visibleAtTop|opacity:\s*0/i.test(bodyWithoutFm)
      ) {
        warnings.push(
          "Source hides nav at scrollY=0 (`visibleAtTop: false`); verify nav starts hidden.",
        );
      }
    }
  }

  return {
    valid: reasons.length === 0,
    ...(isV7 ? { schemaVersion: "7.0" as const } : isV6 ? { schemaVersion: "6.0" as const } : {}),
    reasons,
    warnings,
    stats: {
      chars: text.length,
      lines: text.split("\n").length,
      codePct,
      acts: actHeaders.length,
      visualModules: visualModulesCount,
      jsPassed,
      jsTotal,
      videosInProbe: options?.structure?.videos?.length ?? 0,
      leaks,
    },
  };
}
