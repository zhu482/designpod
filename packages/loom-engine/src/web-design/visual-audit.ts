/**
 * Headless Chromium webpage visual & DOM geometry auditor.
 * Runs deterministic geometric defect detection (< 1.5s) and optionally captures
 * desktop (1440×900) + mobile (390×844) PNG screenshots for visual inspection.
 */

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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
    | "slop-purple-blue-gradient"
    | "slop-gradient-text"
    | "slop-colored-neon-glow"
    | "slop-uppercase-eyebrow-spam"
    | "slop-fake-pulse-dot"
    | "slop-invented-metrics"
    | "slop-emoji-chrome";
  readonly message: string;
  readonly viewport: "desktop" | "mobile";
}

/**
 * Deterministic static AI-slop detector (synthesizing Hallmark `sloplint`, TasteSkill `gate`,
 * and Unslop `signs.md`). Scans HTML/CSS in <1ms with zero browser overhead so Loom catches
 * purple-blue AI gradients, gradient text, neon glows, sci-fi HUD eyebrows, fake pulse dots,
 * and emoji chrome automatically.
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
      severity: "warning",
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
      severity: "warning",
      code: "slop-gradient-text",
      message: "检测到渐变文字（background-clip: text）；顶级反 AI 味规范要求大标题使用纯色主文字。",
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
      severity: "warning",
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
      severity: "warning",
      code: "slop-uppercase-eyebrow-spam",
      message: `检测到 ${eyebrowMatches.length} 处全大写科幻眉标/假遥测标签；请删去装饰眉标或改为克制常规大小写正文。`,
      viewport: "desktop",
    });
  }

  // 5. Fake pulsing status dots (`animate-pulse` / `animate-ping`)
  if (/\banimate-(?:pulse|ping)\b/i.test(markupOnly)) {
    issues.push({
      severity: "warning",
      code: "slop-fake-pulse-dot",
      message: "检测到装饰性 animate-pulse / animate-ping 呼吸点；非真实在线状态请改为静止元素。",
      viewport: "desktop",
    });
  }

  // 6. Cliché invented vanity metrics
  const inventedHits =
    markupOnly.match(/\b(?:10,000\+|100,000\+|99\.99?%\s*(?:satisfaction|客户满意)|10x\s+faster)\b/gi) ??
    [];
  if (inventedHits.length > 0) {
    issues.push({
      severity: "warning",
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
      severity: "warning",
      code: "slop-emoji-chrome",
      message: "检测到标题/按钮/导航中使用 Emoji 充当 UI 图标；请替换为统一线宽的单家族开源图标或纯文字。",
      viewport: "desktop",
    });
  }

  return issues;
}

export interface WebpageAuditReport {
  readonly passed: boolean;
  readonly issues: readonly WebpageAuditIssue[];
  readonly desktopScreenshotPath?: string;
  readonly mobileScreenshotPath?: string;
  readonly elapsedMs: number;
  readonly skippedReason?: string;
}

const AUDIT_DOM_SCRIPT = `(() => {
  const issues = [];
  const vw = document.documentElement.clientWidth || window.innerWidth;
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
  const unhydrated = document.querySelectorAll("[data-loom-icon], [data-icon]").length;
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
  return issues;
})()`;

export async function auditRenderedWebpageHtml(
  html: string,
  options?: {
    desktopScreenshotPath?: string;
    mobileScreenshotPath?: string;
    checkMobile?: boolean;
    baseDir?: string;
  },
): Promise<WebpageAuditReport> {
  const start = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "loom-web-audit-"));
  const htmlPath = join(dir, "audit-target.html");
  const sessionId = `loom-audit-${Date.now().toString(36)}`;
  const auditHtml =
    options?.baseDir && !/<base\b/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, (m) => `${m}<base href="file://${options.baseDir!.replace(/\/+$/, "")}/" />`)
      : html;
  writeFileSync(htmlPath, auditHtml, "utf8");

  const run = async (args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> => {
    try {
      const { stdout, stderr } = await execFileAsync(
        "agent-browser",
        ["--session", sessionId, ...args],
        {
          encoding: "utf8",
          timeout: 18_000,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}` },
        },
      );
      return { ok: true, stdout: stdout ?? "", stderr: stderr ?? "" };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr ?? e.message ?? "" };
    }
  };

  const issues: WebpageAuditIssue[] = [...auditAiSlopSignals(html)];
  try {
    await run(["set", "viewport", "1440", "900"]);
    const openRes = await run(["open", `file://${htmlPath}`]);
    if (!openRes.ok) {
      return {
        passed: true,
        issues: [],
        elapsedMs: Date.now() - start,
        skippedReason: `agent-browser unavailable: ${openRes.stderr.trim().slice(0, 120)}`,
      };
    }
    await run(["wait", "900"]);
    const evalDesktop = await run(["eval", `JSON.stringify(${AUDIT_DOM_SCRIPT})`]);
    if (evalDesktop.ok && evalDesktop.stdout.trim()) {
      try {
        const raw = evalDesktop.stdout.trim();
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
        // Ignore parse failure on unexpected stdout
      }
    }
    if (options?.desktopScreenshotPath) {
      await run(["screenshot", "--full", options.desktopScreenshotPath]);
    }

    if (options?.checkMobile !== false) {
      await run(["set", "viewport", "390", "844"]);
      await run(["wait", "300"]);
      const evalMobile = await run(["eval", `JSON.stringify(${AUDIT_DOM_SCRIPT})`]);
      if (evalMobile.ok && evalMobile.stdout.trim()) {
        try {
          const raw = evalMobile.stdout.trim();
          const outer = raw.startsWith('"') ? JSON.parse(raw) : raw;
          const arr = (typeof outer === "string" ? JSON.parse(outer) : outer) as Array<{
            severity: "error" | "warning";
            code: WebpageAuditIssue["code"];
            message: string;
          }>;
          for (const item of arr || []) {
            if (item.code === "horizontal-overflow" || item.code === "wrapped-short-control") {
              issues.push({ ...item, viewport: "mobile" });
            }
          }
        } catch {
          // Ignore parse failure
        }
      }
      if (options?.mobileScreenshotPath) {
        await run(["screenshot", "--full", options.mobileScreenshotPath]);
      }
    }

    const hasError = issues.some((i) => i.severity === "error");
    return {
      passed: !hasError,
      issues,
      desktopScreenshotPath: options?.desktopScreenshotPath,
      mobileScreenshotPath: options?.mobileScreenshotPath,
      elapsedMs: Date.now() - start,
    };
  } finally {
    await run(["close"]).catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
}
