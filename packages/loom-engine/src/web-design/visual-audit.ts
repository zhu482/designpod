/**
 * Headless Chromium webpage visual & DOM geometry auditor.
 * Runs deterministic geometric defect detection (< 1.5s) and optionally captures
 * desktop (1440×900) + mobile (390×844) PNG screenshots for visual inspection.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { DeckAuditIssueCode } from "./deck-audit-codes.js";
import {
  buildFullPageBackdropExpandScript,
  rewriteWorkspaceFileUrlsForHeadlessHtml,
  THUMBNAIL_WEBGL_PREMULTIPLIED_GUARD_SCRIPT,
  withWarmBrowserSession,
} from "./render-html-thumbnail.js";

export interface WebpageAuditIssue {
  readonly severity: "error" | "warning";
  readonly code:
    | "horizontal-overflow"
    | "broken-image"
    | "unhydrated-icon"
    | "wrapped-short-control"
    | "placeholder-text"
    | "empty-svg"
    | "console-error"
    | "runtime-js-error"
    | "low-contrast-text"
    | "text-overlap"
    | "body-too-small-or-wide"
    | "multiple-primary-ctas"
    | "non-tabular-numerals"
    | "hero-stuck-invisible"
    | "mobile-input-zoom"
    | "slop-rounded-card-wall"
    | "slop-boxed-groups"
    | "slop-filled-card-wall"
    | "slop-deco-icon-circles"
    | "slop-heavy-weight-overuse"
    | "slop-heavy-display-num"
    | "slop-ai-status-slop"
    | "slop-chunky-sliders"
    | "slop-bilingual-leakage"
    | "motion-transition-all"
    | "motion-reduced-missing"
    | "flat-missing-webfont"
    | "flat-zero-motion"
    | "weak-type-hierarchy"
    | "slop-purple-blue-gradient"
    | "slop-gradient-text"
    | "slop-colored-neon-glow"
    | "slop-uppercase-eyebrow-spam"
    | "slop-fake-pulse-dot"
    | "slop-invented-metrics"
    | "slop-emoji-chrome"
    | "slop-large-inline-svg"
    | "ref-polarity-mismatch"
    | "ref-font-family-mismatch"
    | "ref-craft-violation"
    | "ref-mobile-shell-missing"
    | "perf-background-fixed"
    | "perf-heavy-filter-or-blur"
    | "perf-layout-thrash-anim"
    | "perf-unpaused-raf-loop"
    | "perf-bloated-dom"
    | "app-missing-surface-attr"
    | "app-script-unhydrated-icon"
    | "app-native-select-chrome"
    | "app-dead-interaction"
    | "app-mobile-small-touch-target"
    | DeckAuditIssueCode;
  readonly message: string;
  readonly viewport: "desktop" | "tablet" | "mobile";
  /** 1-based slide number for per-slide deck audit issues. */
  readonly slideIndex?: number;
}

export interface ReferenceFidelityTarget {
  readonly referenceName?: string;
  readonly tone?: "light" | "dark";
  readonly fontStyle?: "sans" | "serif" | "mono" | "geometric";
  readonly surfaceCraft?: string;
  readonly surfaceScope?: string;
}

function parseColorToLuminance(raw: string): number | null {
  const clean = raw.trim().toLowerCase();
  let r: number;
  let g: number;
  let b: number;
  const hex6 = /^#([0-9a-f]{6})$/.exec(clean);
  const hex3 = /^#([0-9a-f]{3})$/.exec(clean);
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/.exec(clean);
  if (hex6?.[1]) {
    r = Number.parseInt(hex6[1].slice(0, 2), 16);
    g = Number.parseInt(hex6[1].slice(2, 4), 16);
    b = Number.parseInt(hex6[1].slice(4, 6), 16);
  } else if (hex3?.[1]) {
    r = Number.parseInt(hex3[1][0]! + hex3[1][0]!, 16);
    g = Number.parseInt(hex3[1][1]! + hex3[1][1]!, 16);
    b = Number.parseInt(hex3[1][2]! + hex3[1][2]!, 16);
  } else if (rgb?.[1] && rgb[2] && rgb[3]) {
    r = Math.min(255, Number.parseInt(rgb[1], 10));
    g = Math.min(255, Number.parseInt(rgb[2], 10));
    b = Math.min(255, Number.parseInt(rgb[3], 10));
  } else if (clean === "white") {
    r = 255;
    g = 255;
    b = 255;
  } else if (clean === "black") {
    r = 0;
    g = 0;
    b = 0;
  } else {
    return null;
  }
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function detectRootBackgroundSample(
  html: string,
  cssBlocks: string,
): { readonly raw: string; readonly luminance: number } | null {
  // 1. Inspect explicit CSS `body` / `html` background declarations first
  const bodyRuleRe = /(?:^|[}\s])(?:html\s*,\s*)?body\s*\{([^}]+)\}/gi;
  for (const bodyMatch of cssBlocks.matchAll(bodyRuleRe)) {
    const block = bodyMatch[1] ?? "";
    const bgProp =
      /background(?:-color)?\s*:\s*(#[0-9a-f]{3,6}|rgba?\([^)]+\)|white|black)\b/i.exec(block);
    if (bgProp?.[1]) {
      const lum = parseColorToLuminance(bgProp[1]);
      if (lum !== null) return { raw: bgProp[1], luminance: lum };
    }
    const varRef = /background(?:-color)?\s*:\s*var\(\s*(--[a-z0-9_-]+)\s*\)/i.exec(block);
    if (varRef?.[1]) {
      const escaped = varRef[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const varDef = new RegExp(
        `${escaped}\\s*:\\s*(#[0-9a-f]{3,6}|rgba?\\([^)]+\\)|white|black)\\b`,
        "i",
      ).exec(cssBlocks);
      if (varDef?.[1]) {
        const lum = parseColorToLuminance(varDef[1]);
        if (lum !== null) return { raw: varDef[1], luminance: lum };
      }
    }
  }

  // 2. Inspect inline `<body style="..." class="...">`
  const bodyTag = /<body\b([^>]*)>/i.exec(html)?.[1] ?? "";
  if (bodyTag) {
    const inlineBg =
      /background(?:-color)?\s*:\s*(#[0-9a-f]{3,6}|rgba?\([^)]+\)|white|black)\b/i.exec(bodyTag);
    if (inlineBg?.[1]) {
      const lum = parseColorToLuminance(inlineBg[1]);
      if (lum !== null) return { raw: inlineBg[1], luminance: lum };
    }
    const twHex = /\bbg-\[(#[0-9a-f]{3,6})\]/i.exec(bodyTag);
    if (twHex?.[1]) {
      const lum = parseColorToLuminance(twHex[1]);
      if (lum !== null) return { raw: twHex[1], luminance: lum };
    }
    if (/\bbg-(?:black|(?:slate|gray|zinc|neutral|stone)-(?:900|950))\b/i.test(bodyTag)) {
      return { raw: "dark utility class", luminance: 0.02 };
    }
    if (/\bbg-(?:white|(?:slate|gray|zinc|neutral|stone)-50)\b/i.test(bodyTag)) {
      return { raw: "light utility class", luminance: 0.96 };
    }
  }

  return null;
}

/**
 * Deterministic reference-fidelity auditor (<2ms, zero LLM calls).
 * Cross-checks generated HTML/CSS against the selected Design System / Inspiration reference's
 * tone polarity, typography family, surface craft discipline, and mobile shell constraint.
 */
export function auditReferenceFidelity(
  html: string,
  target: ReferenceFidelityTarget | undefined,
): readonly WebpageAuditIssue[] {
  const issues: WebpageAuditIssue[] = [];
  if (!html?.trim() || !target) return issues;

  const cssBlocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] || "")
    .join("\n");
  const markupOnly = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  const refLabel = target.referenceName ? `（${target.referenceName}）` : "";

  // 1. Background polarity check
  if (target.tone === "light" || target.tone === "dark") {
    const detectedBg = detectRootBackgroundSample(html, cssBlocks);
    if (detectedBg) {
      if (target.tone === "light" && detectedBg.luminance < 0.18) {
        issues.push({
          severity: "error",
          code: "ref-polarity-mismatch",
          message: `参考规范${refLabel}要求浅色画布（light），但生成页面根背景偏深（${detectedBg.raw}）；请恢复浅色画布与高对比深色主字。`,
          viewport: "desktop",
        });
      } else if (target.tone === "dark" && detectedBg.luminance > 0.72) {
        issues.push({
          severity: "error",
          code: "ref-polarity-mismatch",
          message: `参考规范${refLabel}要求暗色画布（dark），但生成页面根背景偏亮（${detectedBg.raw}）；请恢复暗色画布与浅色文字层次。`,
          viewport: "desktop",
        });
      }
    }
  }

  // 2. Typography family alignment check (exclude `sans-serif` when checking for true serif!)
  if (target.fontStyle === "serif") {
    const hasSerif =
      /(?:(?<!sans-)\bserif\b|\b(?:playfair|instrument\s+serif|newsreader|fraunces|cormorant|lora|merriweather|noto\s+serif|source\s+han\s+serif|georgia|garamond|baskerville|crimson|bodoni|editorial\s+new|font-serif)\b)/i.test(
        `${cssBlocks}\n${html.slice(0, 6000)}`,
      );
    if (!hasSerif) {
      issues.push({
        severity: "error",
        code: "ref-font-family-mismatch",
        message: `参考规范${refLabel}要求衬线标题气质（serif），但当前页面未见衬线字体声明；请为展示标题接入衬线字体。`,
        viewport: "desktop",
      });
    }
  } else if (target.fontStyle === "mono") {
    const hasMono =
      /\b(?:monospace|jetbrains\s+mono|ibm\s+plex\s+mono|fira\s+code|space\s+mono|geist\s+mono|font-mono|--loom-font-mono)\b/i.test(
        `${cssBlocks}\n${html.slice(0, 6000)}`,
      );
    if (!hasMono) {
      issues.push({
        severity: "warning",
        code: "ref-font-family-mismatch",
        message: `参考规范${refLabel}以等宽字体（mono）为核心语言，但当前页面未见等宽字体声明；请在元数据/代码/标题标签中补足等宽字体。`,
        viewport: "desktop",
      });
    }
  }

  // 3. Surface craft discipline check (catch heavy drop-shadow card walls on hairline/flat refs)
  if (target.surfaceCraft === "hairline-grid" || target.surfaceCraft === "flat-open") {
    const heavyShadowCss =
      cssBlocks.match(/box-shadow\s*:[^;{}]*\b(?:2[0-9]|[3-9]\d|\d{3})px\b/gi) ?? [];
    const heavyShadowTw = markupOnly.match(/\bshadow-(?:xl|2xl)\b/gi) ?? [];
    const totalHeavyShadows = heavyShadowCss.length + heavyShadowTw.length;
    if (totalHeavyShadows >= 4) {
      issues.push({
        severity: "error",
        code: "ref-craft-violation",
        message: `参考工艺${refLabel}为极细线/平面无阴影风（${target.surfaceCraft}），但页面检测到 ${totalHeavyShadows} 处大模糊重投影；请改为 1px 低透分割线与清晰留白层级。`,
        viewport: "desktop",
      });
    }
  }

  // 4. Mobile shell constraint when explicitly grounded on a mobile-screen reference
  if (target.surfaceScope === "mobile-screen") {
    const hasMobileShell =
      /(?:max-width\s*:\s*(?:3[6-9]\d|4[0-8]\d)px|\bmax-w-(?:xs|sm|md)\b|\bmax-w-\[(?:3[6-9]\d|4[0-8]\d)px\])/i.test(
        `${cssBlocks}\n${markupOnly}`,
      );
    if (!hasMobileShell) {
      issues.push({
        severity: "warning",
        code: "ref-mobile-shell-missing",
        message: `参考素材${refLabel}为 390px 移动端界面，但当前页面缺少移动端视口壳/窄幅容器约束（建议居中 390–430px 移动容器与底部触控导航）。`,
        viewport: "mobile",
      });
    }
  }

  return issues;
}

export interface LargeInlineSvgFinding {
  readonly primitiveCount: number;
  readonly approxSize: number;
  readonly markupLength: number;
}

const SVG_BLOCK_RE = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi;
const SVG_PRIMITIVE_RE = /<(?:path|circle|rect|ellipse|polygon|polyline|line)\b/gi;
const SVG_TEXT_RE = /<text\b[^>]*>([\s\S]*?)<\/text>/gi;

function parseSvgNumericAttr(attrs: string, name: "width" | "height"): number | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']\\s*(\\d+(?:\\.\\d+)?)(?:px)?\\s*["']`, "i").exec(
    attrs,
  );
  if (!m?.[1]) return undefined;
  const parsed = Number.parseFloat(m[1]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseSvgViewBoxMax(attrs: string): number | undefined {
  const m =
    /\bviewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*["']/i.exec(
      attrs,
    );
  if (!m?.[1] || !m[2]) return undefined;
  const w = Number.parseFloat(m[1]);
  const h = Number.parseFloat(m[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return undefined;
  return Math.max(w, h);
}

/**
 * Detects oversized, multi-primitive hand-drawn inline `<svg>` illustrations/mockups/scenes
 * while exempting hydrated Lucide icons, small ≤48px UI icons, minimal ≤6-primitive brand marks,
 * and genuine labeled data charts.
 */
export function detectLargeHandDrawnSvgs(html: string): readonly LargeInlineSvgFinding[] {
  const findings: LargeInlineSvgFinding[] = [];
  if (!html?.includes("<svg")) return findings;

  for (const match of html.matchAll(SVG_BLOCK_RE)) {
    const full = match[0] ?? "";
    const attrs = match[1] ?? "";
    const inner = match[2] ?? "";

    // Exempt hydrated icons, explicit data charts / flow diagrams, and precision SVG slots
    if (/\bdata-loom-icon-hydrated\s*=\s*["']true["']/i.test(attrs)) continue;
    if (/\bdata-loom-(?:chart|diagram|svg-slot)\b/i.test(attrs)) continue;
    if (
      /\bclass\s*=\s*["'][^"']*(?:\blucide\b|\bchart\b|\bgraph\b|\bsparkline\b|\brecharts\b|\becharts\b)[^"']*["']/i.test(
        attrs,
      )
    ) {
      continue;
    }

    const primitiveCount = (inner.match(SVG_PRIMITIVE_RE) ?? []).length;
    if (primitiveCount < 8) continue;

    // Exempt labeled data charts (4+ text labels containing numeric values)
    const textMatches = [...inner.matchAll(SVG_TEXT_RE)];
    if (textMatches.length >= 4 && textMatches.some((tm) => /\d/.test(tm[1] ?? ""))) {
      continue;
    }

    const explicitW = parseSvgNumericAttr(attrs, "width");
    const explicitH = parseSvgNumericAttr(attrs, "height");
    const explicitMax =
      explicitW !== undefined || explicitH !== undefined
        ? Math.max(explicitW ?? 0, explicitH ?? 0)
        : undefined;
    // Small explicit icon (<= 48px) is always allowed
    if (explicitMax !== undefined && explicitMax <= 48) continue;

    const viewBoxMax = parseSvgViewBoxMax(attrs);
    const isResponsiveWide =
      /\bwidth\s*=\s*["']\s*100%\s*["']/i.test(attrs) ||
      /\bclass\s*=\s*["'][^"']*(?:\bw-full\b|\bh-full\b)[^"']*["']/i.test(attrs) ||
      /\bstyle\s*=\s*["'][^"']*width\s*:\s*100%/i.test(attrs);
    const approxSize = Math.round(explicitMax ?? viewBoxMax ?? (isResponsiveWide ? 320 : 0));

    if (approxSize >= 120 || isResponsiveWide || (full.length >= 1800 && primitiveCount >= 10)) {
      findings.push({
        primitiveCount,
        approxSize: approxSize || 200,
        markupLength: full.length,
      });
    }
  }

  return findings.sort((a, b) => b.primitiveCount - a.primitiveCount);
}

function authoredPageLength(html: string): number {
  // Compare the authored page before and after post-processing. The host's
  // lifecycle script and font bundle must not push a small page over a size gate.
  return html.replace(
    /<script\b[^>]*\bdata-loom-lifecycle-shim\s*=[^>]*>[\s\S]*?<\/script>|<style\b[^>]*\bdata-loom-webfont-bundle\s*=[^>]*>[\s\S]*?<\/style>/gi,
    "",
  ).length;
}

/**
 * Deterministic static AI-slop detector (synthesizing Hallmark `sloplint`, TasteSkill `gate`,
 * and Unslop `signs.md`). Scans HTML/CSS in <1ms with zero browser overhead so Loom catches
 * purple-blue AI gradients, gradient text, neon glows, sci-fi HUD eyebrows, fake pulse dots,
 * emoji chrome, and oversized hand-drawn inline SVGs automatically.
 */
export function auditAiSlopSignals(html: string): readonly WebpageAuditIssue[] {
  const issues: WebpageAuditIssue[] = [];
  if (!html || !html.trim()) return issues;

  const cssBlocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] || "")
    .join("\n");
  const markupOnly = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

  // 1. Purple/violet-to-blue/cyan hue gradients
  const hasPurpleBlueGradient =
    /(?:linear|radial|conic)-gradient\([^;{}]*(?:#(?:8b5cf6|7c3aed|a855f7|6366f1|9333ea|c084fc)|purple|violet|indigo)[^;{}]*(?:#(?:3b82f6|06b6d4|22d3ee|38bdf8|60a5fa|0ea5e9)|cyan|blue)[^;{}]*\)/i.test(
      cssBlocks + "\n" + markupOnly,
    ) ||
    /(?:linear|radial|conic)-gradient\([^;{}]*(?:#(?:3b82f6|06b6d4|22d3ee|38bdf8|60a5fa)|cyan|blue)[^;{}]*(?:#(?:8b5cf6|7c3aed|a855f7|6366f1|9333ea|c084fc)|purple|violet|indigo)[^;{}]*\)/i.test(
      cssBlocks + "\n" + markupOnly,
    ) ||
    /\bfrom-(?:purple|violet|indigo)-\d+\b[\s\S]{0,60}\bto-(?:blue|cyan|sky|pink|fuchsia)-\d+\b/i.test(
      markupOnly,
    );
  if (hasPurpleBlueGradient) {
    issues.push({
      severity: "error",
      code: "slop-purple-blue-gradient",
      message: "检测到典型 AI 紫蓝/粉紫跨色相渐变；请改用单一中性灰阶微明暗过渡 + 唯一品牌强调色。",
      viewport: "desktop",
    });
  }

  // 2. Gradient text (`background-clip: text` + transparent fill)
  if (
    /-webkit-background-clip\s*:\s*text|background-clip\s*:\s*text/i.test(cssBlocks) &&
    /-webkit-text-fill-color\s*:\s*transparent|color\s*:\s*transparent/i.test(cssBlocks)
  ) {
    issues.push({
      severity: "error",
      code: "slop-gradient-text",
      message:
        "检测到渐变文字（background-clip: text）；顶级反 AI 味规范要求大标题使用纯色主文字。",
      viewport: "desktop",
    });
  }

  // 3. Colored neon zero-offset glow box-shadows
  const hasNeonGlow =
    /box-shadow\s*:[^;{}]*\b0(?:px)?\s+0(?:px)?\s+(?:1[6-9]|[2-9]\d|\d{3})px\s+rgba?\(\s*(?:1[2-9]\d|9[0-9]|5[0-9]|99|139|168|79|59|6|34)\s*,\s*(?:92|102|85|130|182|211|70)\s*,\s*(?:246|241|247|229|212|238)/i.test(
      cssBlocks,
    ) || /shadow-\[0_0_(?:1[6-9]|[2-9]\d)px_rgba\(/i.test(markupOnly);
  if (hasNeonGlow) {
    issues.push({
      severity: "error",
      code: "slop-colored-neon-glow",
      message: "检测到彩色零偏移霓虹光晕投影；暗色质感请靠表面层级阶梯与 6%–10% 低透细线建立。",
      viewport: "desktop",
    });
  }

  // 4. Uppercase tracked sci-fi eyebrow kicker spam
  const eyebrowMatches =
    markupOnly.match(
      />[\s]*(?:0[1-9]\s*\/\s*[A-Z][A-Z0-9\s·-]{4,}|(?:SYSTEM|ENGINE|TIER|MODULE|PROTOCOL)\s+[A-Z0-9·\s-]{3,})[\s]*</g,
    ) ?? [];
  if (eyebrowMatches.length >= 2) {
    issues.push({
      severity: "error",
      code: "slop-uppercase-eyebrow-spam",
      message: `检测到 ${eyebrowMatches.length} 处全大写科幻眉标/假遥测标签；请删去装饰眉标或改为克制常规大小写正文。`,
      viewport: "desktop",
    });
  }

  // 5. Fake pulsing status dots (`animate-pulse` / `animate-ping`)
  if (/\banimate-(?:pulse|ping)\b/i.test(markupOnly)) {
    issues.push({
      severity: "error",
      code: "slop-fake-pulse-dot",
      message: "检测到装饰性 animate-pulse / animate-ping 呼吸点；非真实在线状态请改为静止元素。",
      viewport: "desktop",
    });
  }

  // 6. Cliché invented vanity metrics
  const inventedHits =
    markupOnly.match(
      /\b(?:10,000\+|100,000\+|99\.99?%\s*(?:satisfaction|客户满意)|10x\s+faster)\b/gi,
    ) ?? [];
  if (inventedHits.length > 0) {
    issues.push({
      severity: "error",
      code: "slop-invented-metrics",
      message: `检测到疑似虚构的 AI 营销指标 (${inventedHits.slice(0, 2).join(", ")})；无真实依据请删除。`,
      viewport: "desktop",
    });
  }

  // 7. Emoji used as UI chrome in headings, nav links, or buttons
  const emojiChrome =
    /<(?:h[1-6]|button|a|nav|th)\b[^>]*>[^<]*[🚀✨🔥💡⚡🎉👋🎯💎🏆][^<]*<\/(?:h[1-6]|button|a|nav|th)>/u;
  if (emojiChrome.test(markupOnly)) {
    issues.push({
      severity: "error",
      code: "slop-emoji-chrome",
      message:
        "检测到标题/按钮/导航中使用 Emoji 充当 UI 图标；请替换为统一线宽的单家族开源图标或纯文字。",
      viewport: "desktop",
    });
  }

  // 7b. Large hand-drawn decorative/illustration inline <svg> (AI slop SVG scenes/mockups/portraits)
  const largeHandDrawnSvgs = detectLargeHandDrawnSvgs(markupOnly);
  if (largeHandDrawnSvgs.length > 0) {
    const worst = largeHandDrawnSvgs[0]!;
    issues.push({
      severity: "error",
      code: "slop-large-inline-svg",
      message: `检测到 ${largeHandDrawnSvgs.length} 处大尺寸复杂手绘内联 SVG（最大含 ${worst.primitiveCount} 个图形路径，约 ${worst.approxSize}px）；严禁用手绘 SVG 充当插画、人物、设备或场景图，请替换为真实图片槽位或精致纯排版/交互 UI 模块（小图标限 ≤48px 用 lucide，品牌标限 ≤6 个几何图元）。`,
      viewport: "desktop",
    });
  }

  // 8. Static motion engineering checks (from oil-motion-effect, zero runtime overhead)
  const transitionAllHits = cssBlocks.match(/\btransition\s*:\s*all\b/gi) ?? [];
  if (transitionAllHits.length >= 2) {
    issues.push({
      severity: "warning",
      code: "motion-transition-all",
      message: `检测到 ${transitionAllHits.length} 处 transition: all；请仅列出实际变化的属性（如 transform, opacity, background-color），避免布局属性误触发重排。`,
      viewport: "desktop",
    });
  }
  const hasKeyframeOrMotion =
    /@keyframes\b/i.test(cssBlocks) ||
    /\b(?:animation|scroll-timeline|ScrollTrigger)\b/i.test(`${cssBlocks}\n${html}`);
  if (hasKeyframeOrMotion && !/prefers-reduced-motion/i.test(cssBlocks)) {
    issues.push({
      severity: "warning",
      code: "motion-reduced-missing",
      message:
        "页面包含动画或滚动编排但缺少 @media (prefers-reduced-motion: reduce) 降级规则；请在减少动态效果时剥离位移与缩放、仅保留柔和透明度过渡。",
      viewport: "desktop",
    });
  }

  // Anti-flatness floor: discourage defensive barebones static pages that omit typography & motion
  if (authoredPageLength(html) >= 2500) {
    const hasWebFont =
      /(?:fonts\.googleapis\.com|fonts\.loli\.net|fonts\.gstatic\.com|fontsapi\.zeoseven\.com|cn-fontsource|@free-fonts|@font-face|fontsource|typekit)/i.test(
        html,
      );
    if (!hasWebFont) {
      issues.push({
        severity: "warning",
        code: "flat-missing-webfont",
        message:
          "页面未加载任何 Web 字体（全页退化为系统默认字体）；请按绑定 DESIGN.md 或字体搭配加载展示字体与正文字体，拉开排版气质与层级。",
        viewport: "desktop",
      });
    }
    const strippedReduced = cssBlocks.replace(
      /@media\s*\([^)]*prefers-reduced-motion[^)]*\)\s*\{[\s\S]*?\}\s*\}/gi,
      "",
    );
    const hasInteractiveControls = /<(?:button|a\b|input|select)/i.test(html);
    const hasActiveTransition =
      /transition(?:-property)?\s*:\s*(?!none\b|initial\b|inherit\b)[^;}{]+/i.test(
        strippedReduced,
      ) || /@keyframes\s+[a-z0-9_-]+/i.test(strippedReduced);
    if (hasInteractiveControls && !hasActiveTransition) {
      issues.push({
        severity: "error",
        code: "flat-zero-motion",
        message:
          "页面缺少任何有效交互过渡或入场动效（纯静态死页）；请遵循动效导演手册至少补齐入场/滚入揭示、主操作微反馈与指数缓动 cubic-bezier(0.22, 1, 0.36, 1)。",
        viewport: "desktop",
      });
    }
  }

  return [...issues, ...auditWebpageRuntimePerfSignals(html), ...auditAppUiStaticSignals(html)];
}

/**
 * Deterministic <1ms App UI hard probes (zero browser overhead), absorbing core checks from
 * `skills/dp-app-design/scripts/verify-app.ts` directly into L5:
 * 1. `app-script-unhydrated-icon` (ERROR): raw `<i data-loom-icon=...` inside `<script>` template
 *    strings instead of cloning pre-hydrated `<template>` SVGs (leaves blank holes at runtime!).
 * 2. `app-native-select-chrome` (WARNING): raw native browser `<select>` inside modern App UI.
 * 3. `app-dead-interaction` (ERROR): `software-app` with zero JS event listeners / state bindings.
 * 4. `app-missing-surface-attr` (WARNING): explicit `isAppUi` call missing `data-ui-surface="software-app"`.
 */
export function auditAppUiStaticSignals(
  html: string,
  options?: { readonly isAppUi?: boolean | undefined; readonly isMobileApp?: boolean | undefined },
): readonly WebpageAuditIssue[] {
  const issues: WebpageAuditIssue[] = [];
  if (!html || !html.trim()) return issues;

  const hasAppSurfaceAttr =
    /<(?:html|body)\b[^>]*\bdata-ui-surface\s*=\s*(?:"software-app"|'software-app'|software-app\b)/i.test(
      html,
    );
  const isAppTarget = Boolean(options?.isAppUi || hasAppSurfaceAttr);
  if (!isAppTarget) return issues;

  const viewport: "desktop" | "mobile" = options?.isMobileApp ? "mobile" : "desktop";

  if (options?.isAppUi && !hasAppSurfaceAttr) {
    issues.push({
      severity: "warning",
      code: "app-missing-surface-attr",
      message:
        '应用界面缺少 `data-ui-surface="software-app"` 语义标识；请在 `<html>` 标签上补齐以启用组件令牌桥接与软件级质检口径。',
      viewport,
    });
  }

  const scriptBlocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bdata-loom-lifecycle-shim\s*=/i.test(m[1] || ""))
    .map((m) => m[2] || "")
    .join("\n");

  // 1. Unhydrated `<i data-loom-icon=...>` injected via JS template strings
  if (/<i\b[^>]*\bdata-loom-icon\s*=/i.test(scriptBlocks)) {
    issues.push({
      severity: "error",
      code: "app-script-unhydrated-icon",
      message:
        '检测到 `<script>` 动态字符串中直接拼接了 `<i data-loom-icon="...">`，运行时不会被后处理水合从而留下空白图标；请改用静态隐藏 `<template id="ico-..."><i data-loom-icon="..."></i></template>` 并在 JS 中读取 `.innerHTML`。',
      viewport,
    });
  }

  // 2. Raw native browser `<select>` chrome
  const markupWithoutScript = html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  if (/<select\b/i.test(markupWithoutScript)) {
    issues.push({
      severity: "warning",
      code: "app-native-select-chrome",
      message:
        "检测到浏览器原生 `<select>` 下拉控件（容易显得廉价割裂）；请替换为轻量胶囊筛选芯片或自定义极简 Popover 菜单。",
      viewport,
    });
  }

  // 3. Dead static app (zero JS interaction bindings)
  const hasRealJsBinding =
    /\b(?:addEventListener|onclick|oninput|onchange|onsubmit|onkeydown)\b/i.test(
      `${scriptBlocks}\n${markupWithoutScript}`,
    );
  if (authoredPageLength(html) >= 1200 && !hasRealJsBinding) {
    issues.push({
      severity: "error",
      code: "app-dead-interaction",
      message:
        "应用界面未检测到任何真实客户端交互事件绑定（纯静态死页）；请补齐导航切换、搜索筛选、抽屉开关或状态变更逻辑。",
      viewport,
    });
  }

  return issues;
}

/**
 * Deterministic <1ms 60fps runtime performance probe (zero browser overhead).
 * Catches the biggest GPU/scroll frame-drop traps in generated HTML webpages:
 * 1. `background-attachment: fixed` (forces software full-page repaint on every scroll tick),
 * 2. Excessive `backdrop-filter` (>6 layers), oversized `blur(>30px)`, or live `<feTurbulence>` filters,
 * 3. `@keyframes` animating geometry properties (`width`/`height`/`top`/`left`/`margin`/`padding`), or non-passive `scroll` listeners,
 * 4. Continuous `requestAnimationFrame` loops without `IntersectionObserver` / `visibilitychange` off-screen pause.
 */
export function auditWebpageRuntimePerfSignals(html: string): readonly WebpageAuditIssue[] {
  const issues: WebpageAuditIssue[] = [];
  if (!html || !html.trim()) return issues;

  const cssBlocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1] || "")
    .join("\n");
  const scriptBlocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bdata-loom-lifecycle-shim\s*=/i.test(m[1] || ""))
    .map((m) => m[2] || "")
    .join("\n");

  // 1. background-attachment: fixed
  if (/background-attachment\s*:\s*fixed\b/i.test(`${cssBlocks}\n${html}`)) {
    issues.push({
      severity: "warning",
      code: "perf-background-fixed",
      message:
        "检测到 background-attachment: fixed，滚动时会触发整页软件重绘导致严重掉帧；请改用 position: fixed 独立背景层或 transform: translate3d 视差。",
      viewport: "desktop",
    });
  }

  // 2. Heavy GPU blur / backdrop-filter spam / live SVG feTurbulence filter
  const backdropCount = (cssBlocks.match(/backdrop-filter\s*:\s*blur\(/gi) ?? []).length;
  const extremeBlurHits = [
    ...cssBlocks.matchAll(/(?:backdrop-)?filter\s*:[^;{}]*\bblur\(\s*(\d+(?:\.\d+)?)px\s*\)/gi),
  ].filter((m) => Number.parseFloat(m[1] ?? "0") > 30);
  const hasLiveTurbulence =
    /<feTurbulence\b/i.test(html) && /filter\s*:\s*url\(#/i.test(`${cssBlocks}\n${html}`);
  if (backdropCount > 6 || extremeBlurHits.length >= 2 || hasLiveTurbulence) {
    issues.push({
      severity: "warning",
      code: "perf-heavy-filter-or-blur",
      message: `检测到重度 GPU 滤镜负担（backdrop-filter ${backdropCount} 处、超大 blur(>30px) ${extremeBlurHits.length} 处${hasLiveTurbulence ? "、实时 SVG feTurbulence 滤镜" : ""}）；请收敛毛玻璃至 <=4 处且 blur <=16px，改用柔和 radial-gradient 或预烘焙纹理保证 60fps。`,
      viewport: "desktop",
    });
  }

  // 3. @keyframes animating layout-thrashing geometry properties OR non-passive scroll listener
  const cssWithoutComments = cssBlocks.replace(/\/\*[\s\S]*?\*\//g, "");
  const keyframeBlocks: string[] = [];
  const kfHeaderRe = /@keyframes\s+[^{]+\{/gi;
  for (
    let kfMatch = kfHeaderRe.exec(cssWithoutComments);
    kfMatch !== null;
    kfMatch = kfHeaderRe.exec(cssWithoutComments)
  ) {
    let depth = 1;
    let cursor = kfMatch.index + kfMatch[0].length;
    const bodyStart = cursor;
    while (cursor < cssWithoutComments.length && depth > 0) {
      const ch = cssWithoutComments[cursor];
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      cursor += 1;
    }
    if (depth === 0) {
      keyframeBlocks.push(cssWithoutComments.slice(bodyStart, cursor - 1));
    }
  }
  const hasGeometryKeyframe = keyframeBlocks.some((block) =>
    /(?:^|[;{\s])(?:width|height|top|left|right|bottom|margin(?:-[a-z]+)?|padding(?:-[a-z]+)?)\s*:/i.test(
      block,
    ),
  );
  let hasNonPassiveScroll = false;
  const scrollCallRe = /addEventListener\(\s*['"]scroll['"]\s*,/gi;
  for (
    let scMatch = scrollCallRe.exec(scriptBlocks);
    scMatch !== null;
    scMatch = scrollCallRe.exec(scriptBlocks)
  ) {
    let depth = 1;
    let cursor = scMatch.index + scMatch[0].length;
    const argsStart = cursor;
    while (cursor < scriptBlocks.length && depth > 0 && cursor - argsStart < 2000) {
      const ch = scriptBlocks[cursor];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      cursor += 1;
    }
    const callArgs = scriptBlocks.slice(argsStart, depth === 0 ? cursor - 1 : cursor);
    if (!/passive\s*:\s*true/i.test(callArgs)) {
      hasNonPassiveScroll = true;
      break;
    }
  }
  if (hasGeometryKeyframe || hasNonPassiveScroll) {
    issues.push({
      severity: "warning",
      code: "perf-layout-thrash-anim",
      message: hasGeometryKeyframe
        ? "检测到 @keyframes 动画直接修改宽高/定位/边距（触发每帧整页重排）；请改用 GPU 合成属性 transform / opacity 实现同样动效。"
        : "检测到 scroll 事件监听未声明 { passive: true }；请补充 { passive: true } 并配合 requestAnimationFrame 节流，避免阻塞滚动线程。",
      viewport: "desktop",
    });
  }

  // 4. Continuous self-scheduling requestAnimationFrame loop without pause guard
  // Matches named function `fn` that calls `requestAnimationFrame(fn)` recursively, avoiding
  // false positives on double-rAF transition commits or independent event-driven rAF throttles.
  const hasRecursiveRafLoop =
    /(?:function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{[\s\S]{0,1600}?\brequestAnimationFrame\s*\(\s*\1\s*\)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{[\s\S]{0,1600}?\brequestAnimationFrame\s*\(\s*\2\s*\))/i.test(
      scriptBlocks,
    );
  const hasBoundedExit =
    /\b(?:if\s*\(\s*(?:progress|t|p|elapsed|ratio|step)\s*<\s*1|done\s*=\s*true)\b/i.test(
      scriptBlocks,
    );
  const hasPauseGuard =
    /\b(?:IntersectionObserver|visibilitychange|document\.hidden|cancelAnimationFrame|dp-canvas-suspend|dp:suspend)\b/.test(
      scriptBlocks,
    );
  if (hasRecursiveRafLoop && !hasBoundedExit && !hasPauseGuard) {
    issues.push({
      severity: "warning",
      code: "perf-unpaused-raf-loop",
      message:
        "检测到持续运行的 requestAnimationFrame 循环但缺少离屏/切后台暂停守卫；请接入 IntersectionObserver 或 visibilitychange 在元素不可见时暂停渲染，防止风扇狂转和滚动卡顿。",
      viewport: "desktop",
    });
  }

  return issues;
}

export interface WebpageAuditReport {
  readonly passed: boolean;
  readonly issues: readonly WebpageAuditIssue[];
  readonly desktopScreenshotPath?: string;
  readonly tabletScreenshotPath?: string;
  readonly mobileScreenshotPath?: string;
  readonly elapsedMs: number;
  readonly skippedReason?: string;
}

const AUDIT_DOM_SCRIPT = `(() => {
  const issues = [];
  const vw = document.documentElement.clientWidth || window.innerWidth;
  // Count layout HTML nodes in body only (exclude internal SVG primitives, script/style/template)
  const totalDomNodes = Array.from(document.body ? document.body.querySelectorAll("*") : []).filter((el) => {
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    if (tag === "script" || tag === "style" || tag === "template" || tag === "noscript") return false;
    if (el instanceof SVGElement && tag !== "svg") return false;
    return true;
  }).length;
  if (totalDomNodes > 1800) {
    issues.push({
      severity: "warning",
      code: "perf-bloated-dom",
      message: "页面 DOM 节点过多 (" + totalDomNodes + " > 1800)，易导致滚动卡顿与高内存占用；请精简冗余嵌套与重复装饰节点。",
    });
  }
  if (document.documentElement.scrollWidth > vw + 3) {
    issues.push({
      severity: "error",
      code: "horizontal-overflow",
      message: "页面存在横向滚动溢出 (scrollWidth=" + document.documentElement.scrollWidth + " > clientWidth=" + vw + ")",
    });
  }
  const brokenImgs = Array.from(document.querySelectorAll("img")).filter(
    (img) => img.complete && img.naturalWidth === 0
  );
  if (brokenImgs.length > 0) {
    issues.push({
      severity: "error",
      code: "broken-image",
      message: "存在 " + brokenImgs.length + " 张加载失败的裂图 (" + (brokenImgs[0].getAttribute("src") || "empty") + ")",
    });
  }
  const unhydrated = Array.from(document.querySelectorAll("[data-loom-icon], [data-icon]")).filter(
    (el) => !el.hasAttribute("data-loom-icon-resolved") && !el.querySelector("svg"),
  ).length;
  if (unhydrated > 0) {
    issues.push({
      severity: "error",
      code: "unhydrated-icon",
      message: "仍有 " + unhydrated + " 个未替换的图标占位标签",
    });
  }
  const wrappedControls = [];
  for (const el of Array.from(document.querySelectorAll("button, a, [role='tab'], .badge, .pill")).slice(0, 120)) {
    const txt = (el.textContent || "").trim();
    if (!txt || txt.length > 8) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const lineTops = new Set(
      Array.from(range.getClientRects())
        .filter((r) => r.width > 1 && r.height > 1)
        .map((r) => Math.round(r.top / 4)),
    );
    if (lineTops.size > 1) {
      wrappedControls.push(txt);
    }
  }
  if (wrappedControls.length > 0) {
    issues.push({
      severity: "warning",
      code: "wrapped-short-control",
      message: "短按钮/胶囊标签发生意外折行: " + wrappedControls.slice(0, 4).join("、"),
    });
  }
  const bodyText = (document.body.innerText || "").slice(0, 8000);
  if (/\\b(lorem ipsum|todo:|tbd|placeholder text)\\b|\\{\\{[^}]+\\}\\}/i.test(bodyText)) {
    issues.push({
      severity: "error",
      code: "placeholder-text",
      message: "页面正文中残留未替换的占位词 (Lorem ipsum / TODO / {{...}})",
    });
  }
  const emptySvgs = Array.from(document.querySelectorAll("svg")).filter((s) => {
    const r = s.getBoundingClientRect();
    return (r.width === 0 || r.height === 0) && getComputedStyle(s).display !== "none";
  });
  if (emptySvgs.length > 0) {
    issues.push({
      severity: "warning",
      code: "empty-svg",
      message: "存在 " + emptySvgs.length + " 个宽高为 0 的 SVG 元素",
    });
  }
  const largeHandDrawnSvgs = Array.from(document.querySelectorAll("svg")).filter((s) => {
    if (s.getAttribute("data-loom-icon-hydrated") === "true") return false;
    if (s.hasAttribute("data-loom-chart") || s.hasAttribute("data-loom-diagram") || s.hasAttribute("data-loom-svg-slot")) return false;
    const cls = typeof s.className === "string" ? s.className : (s.className && s.className.baseVal) || "";
    if (/\\blucide\\b|\\bchart\\b|\\bgraph\\b|\\bsparkline\\b|\\brecharts\\b|\\becharts\\b/i.test(cls)) return false;
    if (s.closest("[data-loom-chart], [data-loom-diagram], [data-loom-svg-slot], .chart, .recharts-wrapper, .echarts")) return false;
    const r = s.getBoundingClientRect();
    if (Math.max(r.width, r.height) < 120) return false;
    const primitives = s.querySelectorAll("path,circle,rect,ellipse,polygon,polyline,line").length;
    if (primitives < 8) return false;
    const textNodes = s.querySelectorAll("text").length;
    // Allow genuine labeled data charts (axis/tick labels)
    if (textNodes >= 4 && /\\d/.test(s.textContent || "")) return false;
    return true;
  });
  if (largeHandDrawnSvgs.length > 0) {
    const maxDim = Math.round(
      Math.max(...largeHandDrawnSvgs.map((s) => {
        const r = s.getBoundingClientRect();
        return Math.max(r.width, r.height);
      }))
    );
    issues.push({
      severity: "error",
      code: "slop-large-inline-svg",
      message:
        "检测到 " +
        largeHandDrawnSvgs.length +
        " 处实机渲染超大复杂手绘 SVG（最大边 " +
        maxDim +
        "px）；请删除手绘插画/场景 SVG，改为真实图片槽位或干净的纯排版/UI 卡片。",
    });
  }
  // Real rendered color parser via 1x1 canvas (handles oklch, color-mix, hsl, rgb, rgba accurately)
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const parseRgba = (str) => {
    if (!colorCtx || !str) return null;
    if (colorCache.has(str)) return colorCache.get(str);
    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = "rgba(0,0,0,0)";
    colorCtx.fillStyle = str;
    colorCtx.fillRect(0, 0, 1, 1);
    const d = colorCtx.getImageData(0, 0, 1, 1).data;
    const out = [d[0], d[1], d[2], d[3] / 255];
    colorCache.set(str, out);
    return out;
  };
  const rgbToHsl = (c) => {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    return { h, s, l };
  };
  const isChromatic = (c, minS = 0.22) => {
    if (!c || c[3] < 0.08) return false;
    const chroma = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
    if (chroma < 24) return false;
    const hsl = rgbToHsl(c);
    if (hsl.l < 0.22 && chroma < 48) return false;
    return hsl.s >= minS && hsl.l > 0.08 && hsl.l < 0.94;
  };
  const blendOver = (fg, bg) => {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
      1,
    ];
  };
  const relLum = (rgb) => {
    const c = rgb.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.7152 * 0 + 0.0722 * c[2];
  };
  const contrastRatio = (c1, c2) => {
    const l1 = relLum(c1);
    const l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const effectiveBg = (el, rect) => {
    const layers = [];
    const cx = Math.min(vw - 2, Math.max(2, Math.round(rect.left + rect.width / 2)));
    const cy = Math.min(window.innerHeight - 2, Math.max(2, Math.round(rect.top + rect.height / 2)));
    const stack = rect.top >= 0 && rect.top < window.innerHeight ? document.elementsFromPoint(cx, cy) : [];
    const visibleBackdrops = Array.from(document.querySelectorAll("section, [class*='slide'], [class*='hero'], [class*='stage']")).filter((node) => {
      const s = getComputedStyle(node);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.5) return false;
      const r = node.getBoundingClientRect();
      return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom && node !== el;
    });
    const stackNonRoot = stack.filter((n) => n !== document.body && n !== document.documentElement);
    const ancestorChain = [];
    if (stackNonRoot.length === 0) {
      for (let cur = el; cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
        ancestorChain.push(cur);
      }
    }
    const chain = [...stackNonRoot, ...ancestorChain, ...visibleBackdrops.reverse(), document.body, document.documentElement];
    for (const cur of chain) {
      if (!cur || cur.nodeType !== 1) continue;
      const style = getComputedStyle(cur);
      const bg = parseRgba(style.backgroundColor);
      if (bg && bg[3] > 0.02) {
        layers.push(bg);
        if (bg[3] >= 0.99) break;
      } else if (style.backgroundImage && style.backgroundImage !== "none") {
        const gm = /rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,\\s/]+([\\d.]+))?\\s*\\)/i.exec(style.backgroundImage);
        if (gm) {
          const ga = gm[4] === undefined ? 1 : Number(gm[4]);
          if (ga > 0.2) {
            layers.push([Number(gm[1]), Number(gm[2]), Number(gm[3]), ga]);
            if (ga >= 0.95) break;
          }
        }
      }
    }
    let acc = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = blendOver(layers[i], acc);
    }
    return acc;
  };
  const mediaBackdropRects = Array.from(document.querySelectorAll("img, video, canvas")).filter((m) => {
    const ms = getComputedStyle(m);
    if (ms.display === "none" || ms.visibility === "hidden" || Number(ms.opacity) < 0.2) return false;
    const mr = m.getBoundingClientRect();
    return mr.width >= 48 && mr.height >= 48;
  }).map((m) => m.getBoundingClientRect());
  const hasOpaqueOwnOrAncestorBg = (el) => {
    for (let cur = el; cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      const bg = parseRgba(getComputedStyle(cur).backgroundColor);
      if (bg && bg[3] >= 0.85) return true;
    }
    return false;
  };
  const overlapsMediaWithoutCard = (el, rect) => {
    if (hasOpaqueOwnOrAncestorBg(el)) return false;
    for (const mr of mediaBackdropRects) {
      if (rect.left < mr.right && rect.right > mr.left && rect.top < mr.bottom && rect.bottom > mr.top) {
        return true;
      }
    }
    return false;
  };
  const isAppUiSurface = document.documentElement.getAttribute("data-ui-surface") === "software-app";
  const lowContrastSamples = [];
  for (const el of Array.from(document.querySelectorAll("h1, h2, h3, p, li, button, a, label, th, td, span")).slice(0, 320)) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.25) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 10) continue;
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent || "").trim())
      .join(" ")
      .trim();
    if (!directText || directText.length < 2) continue;
    const fs = parseFloat(cs.fontSize) || 14;
    const fw = parseInt(cs.fontWeight, 10) || 400;
    if (fs >= 96 || el.getAttribute("aria-hidden") === "true") continue;
    if (overlapsMediaWithoutCard(el, rect)) continue;
    const fgRaw = parseRgba(cs.color);
    if (!fgRaw || fgRaw[3] < 0.35) continue;
    const bg = effectiveBg(el, rect);
    const fg = blendOver(fgRaw, bg);
    const ratio = contrastRatio(fg, bg);
    const isLarge = fs >= 22 || (fs >= 18 && fw >= 600);
    const isAppMicroMeta = isAppUiSurface && fs <= 12.5 && directText.length <= 24;
    const threshold = isAppMicroMeta ? 3.0 : el.tagName === "SPAN" ? (isLarge ? 3.0 : 3.5) : (isLarge ? 3.0 : 4.5);
    if (ratio < threshold) {
      lowContrastSamples.push(directText.slice(0, 16) + "(" + ratio.toFixed(1) + ":1)");
    }
  }
  if (lowContrastSamples.length > 0) {
    issues.push({
      severity: "error",
      code: "low-contrast-text",
      message: "存在 " + lowContrastSamples.length + " 处低于 WCAG AA 对比度门槛的弱可读文字（正文需 >=4.5:1、大标题 >=3.0:1）: " + lowContrastSamples.slice(0, 4).join("、"),
    });
  }

  // Oil-UI Code-over-Prose Runtime DOM Guards (9 computed-style anti-AI-slop & mobile checks)
  const allVisible = Array.from(document.body.querySelectorAll("*")).filter((el) => {
    if (el.closest("svg,script,style,noscript,template,[aria-hidden='true']")) return false;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }).slice(0, 450);

  // Guard 1: Above-the-fold stuck invisible content (opacity: 0 trap)
  let stuckCount = 0;
  for (const el of allVisible) {
    const r = el.getBoundingClientRect();
    if (r.top >= window.innerHeight || r.bottom <= 0 || r.width < 40 || r.height < 16) continue;
    const txt = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (txt.length < 4 && !(el.tagName === "IMG" && el.complete)) continue;
    if (el.closest("[role='dialog'],[role='tooltip'],[role='menu'],[hidden],dialog:not([open]),details:not([open])")) continue;
    let alpha = 1;
    let hider = null;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const o = parseFloat(getComputedStyle(node).opacity);
      if (o < 0.5 && !hider) hider = node;
      alpha *= o;
    }
    if (alpha < 0.05 && hider) {
      const hs = getComputedStyle(hider);
      if (!/absolute|fixed/.test(hs.position) && hs.pointerEvents !== "none") stuckCount++;
    }
  }
  if (stuckCount > 0) {
    issues.push({
      severity: "error",
      code: "hero-stuck-invisible",
      message: "首屏存在 " + stuckCount + " 处停留在透明状态（opacity: 0）的可见内容（出场动画未触发）；首屏关键内容必须在首帧立即可见。",
    });
  }

  // Guard 2: Mobile input < 16px triggers iOS Safari auto-zoom
  if (vw <= 480) {
    const smallInputs = Array.from(document.querySelectorAll("input, textarea, select")).filter((el) => {
      if (el.tagName === "INPUT" && ["hidden","checkbox","radio","range","color","file","button","submit","reset"].includes(el.type)) return false;
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (parseFloat(s.fontSize) || 16) < 16;
    });
    if (smallInputs.length > 0) {
      issues.push({
        severity: "warning",
        code: "mobile-input-zoom",
        message: "移动端存在 " + smallInputs.length + " 个字号小于 16px 的输入框（iOS 聚焦时会自动放大页面）；请将移动端表单输入字号设为 >= 16px。",
      });
    }
  }

  // Guard 3: Decorative pastel/chromatic icon circles (>= 3 per viewport)
  let decoIconCircles = 0;
  for (const el of allVisible) {
    if (el.matches("button, a, [role='button'], input, img")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 22 || r.width > 64 || r.height < 22 || r.height > 64) continue;
    if (Math.abs(r.width - r.height) > 8) continue;
    if (!el.querySelector("svg")) continue;
    if ((el.innerText || "").trim().length > 2) continue;
    const s = getComputedStyle(el);
    const rad = parseFloat(s.borderTopLeftRadius) || 0;
    const bg = parseRgba(s.backgroundColor);
    if (rad >= r.width * 0.3 && isChromatic(bg, 0.18)) {
      decoIconCircles++;
    }
  }
  if (decoIconCircles >= 3) {
    issues.push({
      severity: "warning",
      code: "slop-deco-icon-circles",
      message: "页面存在 " + decoIconCircles + " 处彩底圆壳小图标（高频 AI 模板味）；请去掉装饰性彩底圆圈，直接用克制单色线性图标。",
    });
  }

  // Guard 4 & 5: Body/list bold overuse & heavy bold display KPI numerals
  let nonHeadingTextCount = 0;
  let heavyNonHeadingCount = 0;
  let heavyDisplayNums = 0;
  for (const el of allVisible) {
    if (el.matches("h1, h2, h3, h4, button, [role='button'], th, strong, b")) continue;
    const txt = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (txt.length < 2) continue;
    const s = getComputedStyle(el);
    const fw = parseInt(s.fontWeight, 10) || 400;
    const fs = parseFloat(s.fontSize) || 14;
    if (fs >= 24 && fw >= 600 && /^[¥$€£+-]?[\\d,]+(?:\\.[\\d]+)?[%+xXkKmM万亿]?$/.test(txt)) {
      heavyDisplayNums++;
    } else if (fs <= 18 && !el.closest("h1, h2, h3, button")) {
      nonHeadingTextCount++;
      if (fw >= 600) heavyNonHeadingCount++;
    }
  }
  if (nonHeadingTextCount >= 8 && heavyNonHeadingCount / nonHeadingTextCount > 0.35) {
    issues.push({
      severity: "warning",
      code: "slop-heavy-weight-overuse",
      message: "正文与列表字重整体偏重（" + Math.round((heavyNonHeadingCount / nonHeadingTextCount) * 100) + "% 文本使用了 >=600 粗体）；请改用 400 正文配 400–500 列表，靠字号与墨色深浅拉层级。",
    });
  }
  if (heavyDisplayNums >= 3) {
    issues.push({
      severity: "warning",
      code: "slop-heavy-display-num",
      message: "页面有 " + heavyDisplayNums + " 处大号指标数字同时加粗（>=24px 且 >=600），容易显得满屏粗黑读数；建议大数字用 400–500 配合 tabular-nums。",
    });
  }

  // Guard 6: Bordered/shadowed card wall & filled card wall on contrasting gray canvas
  let roundedBorderedBoxes = 0;
  let filledCards = 0;
  let nestedBoxedParents = 0;
  const bodyBg = parseRgba(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 1];
  const bodyLum = relLum(bodyBg);
  const borderedSet = new Set();
  for (const el of Array.from(document.querySelectorAll("div, article, section")).slice(0, 260)) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 140 || r.height < 64 || r.width > vw * 0.92) continue;
    if (/absolute|fixed/.test(cs.position)) continue;
    const rad = parseFloat(cs.borderTopLeftRadius) || 0;
    const bw = parseFloat(cs.borderTopWidth) || 0;
    const hasBorder = bw >= 0.5 && cs.borderTopStyle !== "none" && (parseRgba(cs.borderTopColor)?.[3] ?? 0) >= 0.08;
    const hasShadow = cs.boxShadow && cs.boxShadow !== "none" && !/^none$/i.test(cs.boxShadow);
    if (rad >= 12 && hasBorder) {
      roundedBorderedBoxes++;
    }
    if (hasBorder || hasShadow) {
      borderedSet.add(el);
    } else if (rad >= 6 && (el.innerText || "").trim().length > 0) {
      const ownBg = parseRgba(cs.backgroundColor);
      if (ownBg && ownBg[3] >= 0.4 && Math.abs(relLum(blendOver(ownBg, bodyBg)) - bodyLum) >= 0.03) {
        filledCards++;
      }
    }
  }
  for (const el of borderedSet) {
    let childBoxCount = 0;
    for (const candidate of borderedSet) {
      if (candidate !== el && el.contains(candidate)) childBoxCount++;
    }
    if (childBoxCount >= 2) nestedBoxedParents++;
  }
  if (roundedBorderedBoxes >= 12) {
    issues.push({
      severity: "error",
      code: "slop-rounded-card-wall",
      message: "页面存在 " + roundedBorderedBoxes + " 个圆角细线边框盒子，视觉容易趋同成 AI 卡片墙；建议部分区块改用无框留白、分割线或满出血色带。",
    });
  } else if (nestedBoxedParents >= 2) {
    issues.push({
      severity: "warning",
      code: "slop-boxed-groups",
      message: "检测到 " + nestedBoxedParents + " 处「框里套框」的多层边框/投影容器嵌套；请遵循「用块不用框」，优先靠留白与微明度面块分层。",
    });
  }
  if (filledCards >= 6) {
    issues.push({
      severity: "warning",
      code: "slop-filled-card-wall",
      message: "画布上堆叠了 " + filledCards + " 张独立圆角填充白卡/面块；建议保留 1–2 处聚焦面块，其余改用通透画布与留白分层。",
    });
  }

  // Guard 7: AI status slop (repeated colored status pills / status dot + chromatic badge)
  const statusWordRe = /^(?:运行中|生效中|正常|在线|使用中|已完成|进行中|待处理|已暂停|已启用|异常|故障|警告|成功|active|online|running|healthy|normal|enabled|live|ready|pending|paused|done|completed)$/i;
  let coloredStatusPills = 0;
  for (const el of allVisible) {
    if (el.matches("button, a, h1, h2, h3, nav *")) continue;
    const txt = (el.innerText || "").trim();
    if (!txt || txt.length > 14 || !statusWordRe.test(txt)) continue;
    const s = getComputedStyle(el);
    const bg = parseRgba(s.backgroundColor);
    const fg = parseRgba(s.color);
    if (isChromatic(bg, 0.16) || isChromatic(fg, 0.25)) {
      coloredStatusPills++;
    }
  }
  if (coloredStatusPills >= 4) {
    issues.push({
      severity: "warning",
      code: "slop-ai-status-slop",
      message: "页面重复堆砌了 " + coloredStatusPills + " 个彩色状态胶囊/状态词；常规状态请改用克制中性灰文字，仅对真正需要处理的异常高亮。",
    });
  }

  // Guard 8: Chunky progress bars / sliders (> 6px height)
  let chunkySliders = 0;
  for (const el of Array.from(document.querySelectorAll("progress, input[type='range'], [role='progressbar'], [role='slider']")).slice(0, 40)) {
    const r = el.getBoundingClientRect();
    if (r.width >= 60 && r.height > 8 && r.height < 40 && el.tagName !== "INPUT") {
      chunkySliders++;
    }
  }
  if (chunkySliders >= 2) {
    issues.push({
      severity: "warning",
      code: "slop-chunky-sliders",
      message: "检测到 " + chunkySliders + " 处偏粗的进度条/滑条轨道（>8px）；请收细至 2–4px 精致轨道。",
    });
  }

  // Guard 9: Bilingual leakage on Chinese-primary webpages (long English headings/sentences mixed into zh page)
  const zhCharCount = (bodyText.match(/[\\u4e00-\\u9fff]/g) || []).length;
  if (zhCharCount >= 40) {
    const leakedHeadings = [];
    for (const h of Array.from(document.querySelectorAll("h1, h2, h3, p")).slice(0, 60)) {
      const t = (h.innerText || "").trim();
      if (t.length < 18 || /[\\u4e00-\\u9fff]/.test(t)) continue;
      const words = t.split(/\\s+/).filter((w) => /^[A-Za-z][A-Za-z'-]{2,}$/.test(w));
      if (words.length >= 4 && !/^(?:Copyright|All rights reserved|©)/i.test(t)) {
        leakedHeadings.push(t.slice(0, 28));
      }
    }
    if (leakedHeadings.length >= 2) {
      issues.push({
        severity: "warning",
        code: "slop-bilingual-leakage",
        message: "中文页面混入了 " + leakedHeadings.length + " 处整句英文标题/说明（如「" + leakedHeadings[0] + "」）；请统一为自然中文，仅保留真实品牌与技术专名。",
      });
    }
  }
  // Guard 10: Rendered text-on-text overlap detection (using per-text-node Range rects)
  const textRects = [];
  for (const el of allVisible) {
    if (textRects.length >= 220) break;
    if (el.closest("[role='dialog'],[role='tooltip'],[role='menu'],[hidden],dialog:not([open]),details:not([open])")) continue;
    const s = getComputedStyle(el);
    if (parseFloat(s.opacity) < 0.25) continue;
    const fs = parseFloat(s.fontSize) || 14;
    if (fs >= 96) continue;
    const ownTextNodes = Array.from(el.childNodes).filter((n) => n.nodeType === 3 && (n.textContent || "").trim().length >= 2);
    for (const node of ownTextNodes) {
      if (textRects.length >= 220) break;
      const txt = (node.textContent || "").replace(/\\s+/g, " ").trim();
      if (txt.length < 2) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const r of Array.from(range.getClientRects())) {
        if (r.width < 2 || r.height < 2) continue;
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.right);
        bottom = Math.max(bottom, r.bottom);
      }
      if (!isFinite(left) || right - left < 8 || bottom - top < 8) continue;
      textRects.push({ el, left, top, right, bottom, w: right - left, h: bottom - top, txt: txt.slice(0, 14) });
    }
  }
  const overlapPairs = [];
  for (let i = 0; i < textRects.length && overlapPairs.length < 3; i++) {
    const a = textRects[i];
    for (let j = i + 1; j < textRects.length && overlapPairs.length < 3; j++) {
      const b = textRects[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox < 6 || oy < 6) continue;
      const minH = Math.min(a.h, b.h);
      const minArea = Math.min(a.w * a.h, b.w * b.h);
      if (oy >= minH * 0.35 && (ox * oy) / minArea >= 0.22) {
        overlapPairs.push("「" + a.txt + "」与「" + b.txt + "」");
      }
    }
  }
  if (overlapPairs.length > 0) {
    issues.push({
      severity: "error",
      code: "text-overlap",
      message: "检测到 " + overlapPairs.length + " 处实机渲染文字重叠碰撞（" + overlapPairs.join("；") + "）；请修正定位、栅格留白或移除冲突叠层。",
    });
  }

  // Guard 11: Desktop body paragraph floor (>=14px) and readable line width (<=44 CJK chars)
  if (vw >= 960) {
    let tinyBodyCount = 0;
    let overwideBodyCount = 0;
    for (const p of Array.from(document.querySelectorAll("p")).slice(0, 120)) {
      if (p.closest("nav, header, footer, figcaption, table, [role='dialog'], [aria-hidden='true']")) continue;
      const s = getComputedStyle(p);
      if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) < 0.25) continue;
      const txt = (p.innerText || "").replace(/\\s+/g, " ").trim();
      if (txt.length < 28) continue;
      const r = p.getBoundingClientRect();
      if (r.width < 80 || r.height < 14) continue;
      const fs = parseFloat(s.fontSize) || 14;
      if (fs < 14) tinyBodyCount++;
      const cjkChars = (txt.match(/[\\u4e00-\\u9fff]/g) || []).length;
      if (cjkChars >= 24 && r.width > 760 && r.width / fs > 44) {
        overwideBodyCount++;
      }
    }
    if (tinyBodyCount >= 2 || overwideBodyCount >= 2) {
      const reasons = [];
      if (tinyBodyCount >= 2) reasons.push(tinyBodyCount + " 段正文字号小于 14px");
      if (overwideBodyCount >= 2) reasons.push(overwideBodyCount + " 段中文正文单行超过 44 字");
      issues.push({
        severity: "warning",
        code: "body-too-small-or-wide",
        message: "正文阅读尺失衡（" + reasons.join("，") + "）；中文正文请锁定 15–16px、行高 1.65–1.75、段宽限 max-width: 62ch（每行 <=40 字）。",
      });
    }

    // Guard 12: Competing filled primary CTA buttons in the first screen (>=3 solid buttons)
    let primaryCtaCount = 0;
    for (const btn of Array.from(document.querySelectorAll("button, a")).slice(0, 120)) {
      if (btn.matches("[role='tab'], [aria-selected]") || btn.closest("[role='tablist']")) continue;
      const s = getComputedStyle(btn);
      if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) < 0.5) continue;
      const r = btn.getBoundingClientRect();
      if (r.top < 0 || r.top >= 950 || r.width < 72 || r.height < 30 || r.height > 64) continue;
      const txt = (btn.innerText || "").trim();
      if (txt.length < 2 || txt.length > 16) continue;
      const bg = parseRgba(s.backgroundColor);
      if (!bg || bg[3] < 0.85) continue;
      const bgLum = relLum(blendOver(bg, bodyBg));
      if (isChromatic(bg, 0.22) || Math.abs(bgLum - bodyLum) >= 0.38) {
        primaryCtaCount++;
      }
    }
    if (primaryCtaCount >= 3) {
      issues.push({
        severity: "warning",
        code: "multiple-primary-ctas",
        message: "首屏同时存在 " + primaryCtaCount + " 个实底主按钮争夺焦点；每屏只保留 1 个实底主按钮，其余降级为描边或纯文字按钮。",
      });
    }
  }

  // Guard 13: Numeric tables/KPI readouts missing tabular-nums
  const numericReadoutRe = /^[¥$€£+-]?[\\d,]+(?:\\.[\\d]+)?(?:%|ms|s|px|元|万|亿|年|岁|x|X|\\+)?$/;
  let totalNumericCells = 0;
  let nonTabularCells = 0;
  for (const el of Array.from(document.querySelectorAll("td, time, [data-metric], [class*='metric'], [class*='kpi'], [class*='stat'], [class*='price'], [class*='num'], [class*='year']")).slice(0, 140)) {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 10) continue;
    const txt = (el.innerText || "").trim();
    if (!txt || txt.length > 18 || !/\\d{2,}/.test(txt) || !numericReadoutRe.test(txt)) continue;
    totalNumericCells++;
    if (!String(s.fontVariantNumeric || "").includes("tabular-nums")) {
      nonTabularCells++;
    }
  }
  if (totalNumericCells >= 4 && nonTabularCells >= 3) {
    issues.push({
      severity: "warning",
      code: "non-tabular-numerals",
      message: "页面有 " + nonTabularCells + "/" + totalNumericCells + " 处表格或指标数字未开启等宽数字（font-variant-numeric: tabular-nums）；请对数据列与指标统一开启等宽数字并右对齐。",
    });
  }

  const rtErrors = Array.isArray(window.__loomRuntimeErrors) ? window.__loomRuntimeErrors : [];
  if (rtErrors.length > 0) {
    issues.push({
      severity: "error",
      code: "runtime-js-error",
      message: "页面脚本存在 " + rtErrors.length + " 处运行时报错: " + rtErrors.slice(0, 2).join("；"),
    });
  }
  return issues;
})()`;

export async function auditRenderedWebpageHtml(
  html: string,
  options?: {
    desktopScreenshotPath?: string;
    tabletScreenshotPath?: string;
    mobileScreenshotPath?: string;
    checkTablet?: boolean;
    checkMobile?: boolean;
    baseDir?: string;
    workspaceDir?: string;
    referenceTarget?: ReferenceFidelityTarget;
  },
): Promise<WebpageAuditReport> {
  const start = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "loom-web-audit-"));
  const htmlPath = join(dir, "audit-target.html");
  const runtimeErrorTrap =
    '<script>(function(){window.__loomRuntimeErrors=[];window.addEventListener("error",function(e){if(e&&e.message)window.__loomRuntimeErrors.push(String(e.message).slice(0,140));});window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;window.__loomRuntimeErrors.push(String(r&&r.message||r||"Unhandled rejection").slice(0,140));});})();</script>';
  const effectiveWorkspaceDir =
    options?.workspaceDir ||
    (options?.baseDir ? options.baseDir.replace(/\/outputs(?:\/[^/]+)*\/?$/, "") : undefined);
  const rewrittenHtml = rewriteWorkspaceFileUrlsForHeadlessHtml(html, effectiveWorkspaceDir);
  const baseTag =
    options?.baseDir && !/<base\b/i.test(rewrittenHtml)
      ? `<base href="${pathToFileURL(`${options.baseDir.replace(/\/+$/, "")}/`).href}" />`
      : "";
  // Strip `loading="lazy"` in the temporary audit copy so full-page screenshots and DOM probes
  // eagerly load all below-the-fold images without altering the delivered HTML's runtime perf.
  const eagerAuditBody = rewrittenHtml.replace(/\s*\bloading\s*=\s*(?:"lazy"|'lazy')/gi, "");
  const headPreamble = `${baseTag}${runtimeErrorTrap}${THUMBNAIL_WEBGL_PREMULTIPLIED_GUARD_SCRIPT}`;
  const auditHtml = /<head\b[^>]*>/i.test(eagerAuditBody)
    ? eagerAuditBody.replace(/<head\b[^>]*>/i, (m) => `${m}${headPreamble}`)
    : `${headPreamble}${eagerAuditBody}`;
  writeFileSync(htmlPath, auditHtml, "utf8");

  const issues: WebpageAuditIssue[] = [
    ...auditAiSlopSignals(html),
    ...auditReferenceFidelity(html, options?.referenceTarget),
  ];

  const parseAuditArray = (stdout: string) => {
    const raw = stdout.trim();
    if (!raw) return [];
    const outer = raw.startsWith('"') ? JSON.parse(raw) : raw;
    return (typeof outer === "string" ? JSON.parse(outer) : outer) as Array<{
      severity: "error" | "warning";
      code: WebpageAuditIssue["code"];
      message: string;
    }>;
  };

  try {
    const report = await withWarmBrowserSession(
      { priority: "high", defaultTimeoutMs: 18_000 },
      async (session) => {
        await session.run(["set", "viewport", "1440", "900"]);
        const openRes = await session.run(["open", pathToFileURL(htmlPath).href]);
        if (!openRes.ok) {
          session.markUnhealthy();
          return {
            passed: !issues.some((i) => i.severity === "error"),
            issues,
            elapsedMs: Date.now() - start,
            skippedReason: `agent-browser unavailable: ${openRes.stderr.trim().slice(0, 120)}`,
          } satisfies WebpageAuditReport;
        }
        session.markAlive();

        // Single collapsed desktop pass: settle + walk scroll-reveals + decode images + run DOM audit
        // in ONE eval process instead of 3–4 separate CLI forks.
        const evalDesktop = await session.run([
          "eval",
          `(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          await wait(350);
          const maxH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
          const step = Math.max(420, Math.round((window.innerHeight || 900) * 0.75));
          const maxSteps = Math.min(18, Math.ceil(maxH / step));
          for (let i = 1; i <= maxSteps; i++) {
            window.scrollTo(0, Math.min(maxH, i * step));
            await wait(55);
          }
          const imgs = Array.from(document.querySelectorAll('img')).filter((img) => img.currentSrc || img.getAttribute('src'));
          await Promise.race([
            Promise.all(imgs.map((img) => (typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve()))),
            wait(2200),
          ]);
          window.scrollTo(0, 0);
          await wait(250);
          return JSON.stringify(${AUDIT_DOM_SCRIPT});
        })()`,
        ]);
        if (!evalDesktop.ok) {
          session.markUnhealthy();
          return {
            passed: !issues.some((i) => i.severity === "error"),
            issues,
            elapsedMs: Date.now() - start,
            skippedReason: `desktop audit eval failed: ${evalDesktop.stderr.trim().slice(0, 120)}`,
          } satisfies WebpageAuditReport;
        }
        if (evalDesktop.stdout.trim()) {
          try {
            for (const item of parseAuditArray(evalDesktop.stdout)) {
              issues.push({ ...item, viewport: "desktop" });
            }
          } catch {
            // Ignore parse failure on unexpected stdout
          }
        }
        let savedDesktopShot: string | undefined;
        let savedTabletShot: string | undefined;
        let savedMobileShot: string | undefined;
        if (options?.desktopScreenshotPath) {
          // Prepare clean full-page thumbnail parity right after DOM measurements finish
          // (hide scrollbars + expand full-viewport fixed backdrops + collapse sticky scroll tracks).
          await session.run([
            "eval",
            `(() => {
              const s = document.createElement("style");
              s.setAttribute("data-loom-shot-clean", "1");
              s.textContent = "html,body{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}";
              document.head && document.head.appendChild(s);
              ${buildFullPageBackdropExpandScript()}
            })()`,
          ]);
          const shot = await session.run(["screenshot", "--full", options.desktopScreenshotPath]);
          if (shot.ok) savedDesktopShot = options.desktopScreenshotPath;
        }

        if (options?.checkTablet) {
          await session.run(["set", "viewport", "768", "1024"]);
          const evalTablet = await session.run([
            "eval",
            `(async () => { await new Promise((r) => setTimeout(r, 220)); return JSON.stringify(${AUDIT_DOM_SCRIPT}); })()`,
          ]);
          if (evalTablet.ok && evalTablet.stdout.trim()) {
            try {
              for (const item of parseAuditArray(evalTablet.stdout)) {
                if (
                  item.code === "horizontal-overflow" ||
                  item.code === "wrapped-short-control" ||
                  item.code === "broken-image"
                ) {
                  issues.push({ ...item, viewport: "tablet" });
                }
              }
            } catch {
              // Ignore parse failure
            }
          }
          if (options?.tabletScreenshotPath) {
            const shot = await session.run(["screenshot", "--full", options.tabletScreenshotPath]);
            if (shot.ok) savedTabletShot = options.tabletScreenshotPath;
          }
        }

        if (options?.checkMobile !== false) {
          await session.run(["set", "viewport", "390", "844"]);
          const evalMobile = await session.run([
            "eval",
            `(async () => { await new Promise((r) => setTimeout(r, 220)); return JSON.stringify(${AUDIT_DOM_SCRIPT}); })()`,
          ]);
          if (evalMobile.ok && evalMobile.stdout.trim()) {
            try {
              for (const item of parseAuditArray(evalMobile.stdout)) {
                if (
                  item.code === "horizontal-overflow" ||
                  item.code === "wrapped-short-control" ||
                  item.code === "mobile-input-zoom"
                ) {
                  issues.push({ ...item, viewport: "mobile" });
                }
              }
            } catch {
              // Ignore parse failure
            }
          }
          if (options?.mobileScreenshotPath) {
            const shot = await session.run(["screenshot", "--full", options.mobileScreenshotPath]);
            if (shot.ok) savedMobileShot = options.mobileScreenshotPath;
          }
        }

        const hasError = issues.some((i) => i.severity === "error");
        return {
          passed: !hasError,
          issues,
          desktopScreenshotPath: savedDesktopShot,
          tabletScreenshotPath: savedTabletShot,
          mobileScreenshotPath: savedMobileShot,
          elapsedMs: Date.now() - start,
        } satisfies WebpageAuditReport;
      },
    );

    if (!report) {
      return {
        passed: !issues.some((i) => i.severity === "error"),
        issues,
        elapsedMs: Date.now() - start,
        skippedReason: "warm browser session unavailable",
      };
    }
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Headless Chromium 16:9 HTML presentation deck auditor:
 * runs static AI-slop rules + DOM geometry/contrast checks on Slide 1 and Slide 2,
 * and captures real 1280x720 screenshots for multimodal visual evaluation.
 */
export async function auditRenderedPresentationHtml(
  html: string,
  options?: {
    coverScreenshotPath?: string;
    secondSlideScreenshotPath?: string;
    baseDir?: string;
    referenceTarget?: ReferenceFidelityTarget;
  },
): Promise<WebpageAuditReport> {
  const start = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "loom-deck-audit-"));
  const htmlPath = join(dir, "audit-deck.html");
  const runtimeErrorTrap =
    '<script>(function(){window.__loomRuntimeErrors=[];window.addEventListener("error",function(e){if(e&&e.message)window.__loomRuntimeErrors.push(String(e.message).slice(0,140));});window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;window.__loomRuntimeErrors.push(String(r&&r.message||r||"Unhandled rejection").slice(0,140));});})();</script>';
  const effectiveWorkspaceDir = options?.baseDir
    ? options.baseDir.replace(/\/outputs(?:\/[^/]+)*\/?$/, "")
    : undefined;
  const rewrittenHtml = rewriteWorkspaceFileUrlsForHeadlessHtml(
    html,
    effectiveWorkspaceDir,
  ).replace(/\s*\bloading\s*=\s*(?:"lazy"|'lazy')/gi, "");
  const baseTag =
    options?.baseDir && !/<base\b/i.test(rewrittenHtml)
      ? `<base href="${pathToFileURL(`${options.baseDir.replace(/\/+$/, "")}/`).href}" />`
      : "";
  const auditHtml = /<head\b[^>]*>/i.test(rewrittenHtml)
    ? rewrittenHtml.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}${runtimeErrorTrap}`)
    : `${baseTag}${runtimeErrorTrap}${rewrittenHtml}`;
  writeFileSync(htmlPath, auditHtml, "utf8");

  const issues: WebpageAuditIssue[] = [
    ...auditAiSlopSignals(html),
    ...auditReferenceFidelity(html, options?.referenceTarget),
  ];
  try {
    const report = await withWarmBrowserSession({ priority: "high" }, async (session) => {
      await session.run(["set", "viewport", "1280", "720"]);
      const openRes = await session.run(["open", pathToFileURL(htmlPath).href]);
      if (!openRes.ok) {
        return {
          passed: !issues.some((i) => i.severity === "error"),
          issues,
          elapsedMs: Date.now() - start,
          skippedReason: `agent-browser unavailable: ${openRes.stderr.trim().slice(0, 120)}`,
        } satisfies WebpageAuditReport;
      }

      // Single collapsed wait + fonts/images settle + DOM audit
      const evalSlide1 = await session.run([
        "eval",
        `(async () => {
          try { if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 700))]); } catch {}
          await new Promise(r => setTimeout(r, 450));
          return JSON.stringify(${AUDIT_DOM_SCRIPT});
        })()`,
      ]);
      if (evalSlide1.ok && evalSlide1.stdout.trim()) {
        try {
          const raw = evalSlide1.stdout.trim();
          const outer = raw.startsWith('"') ? JSON.parse(raw) : raw;
          const arr = (typeof outer === "string" ? JSON.parse(outer) : outer) as Array<{
            severity: "error" | "warning";
            code: WebpageAuditIssue["code"];
            message: string;
          }>;
          for (const item of arr || []) {
            issues.push({ ...item, viewport: "desktop" });
          }
        } catch {
          // Ignore unexpected eval output
        }
      }
      let savedCoverShot: string | undefined;
      let savedSecondShot: string | undefined;
      if (options?.coverScreenshotPath) {
        const shot = await session.run(["screenshot", options.coverScreenshotPath]);
        if (shot.ok) savedCoverShot = options.coverScreenshotPath;
      }
      if (options?.secondSlideScreenshotPath) {
        await session.run(["press", "ArrowRight"]);
        await session.run(["eval", "new Promise(r => setTimeout(r, 350))"]);
        const shot = await session.run(["screenshot", options.secondSlideScreenshotPath]);
        if (shot.ok) savedSecondShot = options.secondSlideScreenshotPath;
      }
      return {
        passed: !issues.some((i) => i.severity === "error"),
        issues,
        desktopScreenshotPath: savedCoverShot,
        tabletScreenshotPath: savedSecondShot,
        elapsedMs: Date.now() - start,
      } satisfies WebpageAuditReport;
    });

    if (!report) {
      return {
        passed: !issues.some((i) => i.severity === "error"),
        issues,
        elapsedMs: Date.now() - start,
        skippedReason: "warm browser session unavailable",
      };
    }
    return report;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
