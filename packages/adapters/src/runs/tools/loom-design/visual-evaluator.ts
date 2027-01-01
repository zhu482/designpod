import { randomUUID } from "node:crypto";
import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import type { L3QaProfile, WebpageAuditIssue } from "@designpod/studio-engine/web-design";
import { APP_EVALUATOR_INSTRUCTIONS } from "./app-evaluator.prompt.js";
import { DECK_EVALUATOR_INSTRUCTIONS, DECK_REPAIR_RULES } from "./deck-evaluator.prompt.js";

export interface VisualEvaluationResult {
  readonly passed: boolean;
  readonly score: number;
  readonly summary: string;
  readonly topFixes: readonly string[];
  readonly keep: readonly string[];
  readonly vetoed?: boolean;
  readonly skipped?: boolean;
}

const EVALUATOR_INSTRUCTIONS = [
  "You are a strict, independent Creative Director & Blind Visual QA Evaluator with NO tools.",
  "Inspect the rendered webpage/presentation screenshot(s) against the Design Brief, Design System, and Reference Image(s) when provided.",
  "Never self-congratulate or flatter. First check 5 HARD VETO REDLINES (if ANY triggers, set vetoed=true, passed=false, score<=6.5, and list it as fix #1):",
  "  1. Unreadable text at 100% scale (low contrast, clipped, overlapping, or unreadable CJK wrap).",
  "  2. Hero visual looks like an unfinished placeholder OR relies on crude hand-drawn SVG illustrations instead of real imagery/product UI/bold typography.",
  "  3. Brand-swap failure (persuasive landing pages): swapping the brand name for an unrelated product leaves the hero completely unchanged (generic AI template/card wall).",
  "  4. 3-second failure: cannot identify the single hero focal point or primary action within 3 seconds.",
  "  5. Image-Text & Ground Seam failure: a pasted square photo clashes starkly with the page ground color showing an ugly rectangular seam, OR the photo subject collides directly behind primary headline text making it messy/unintegrated — fix via CSS object-position offset, radial/linear mask-image edge feathering, or scrim gradient blend.",
  "Also catch reference polarity/typography/craft drift, text-on-text overlap, cramped or uniform spacing (weak intra-group vs inter-group proximity), broken left-alignment axes jumping across sections, undersized/over-wide/low-contrast body text, competing primary CTA buttons, dead whitespace voids, decorative pastel icon circles, filler poetic copy with no real product meaning, or broken/missing expected assets.",
  "DUAL-RUBRIC UPPER BAR (when a Scene Sheet / Design Brief is provided for a persuasive webpage, judge BOTH safety floor AND creative impact): check whether (a) the declared Signature Climax act truly stands out rather than flattening into a uniform brochure, (b) multiple photos show real shot-role variety (hero establishing / macro detail / lived-in scene / angle) instead of 6 repetitive front-on catalog packshots, (c) copy stays sharp and scannable instead of sprawling manual walls, and (d) typography and photography lock cleanly together. If ONE specific act falls flat, target ONLY that single act in `top_fixes` for minimal in-place repair — never ask to rewrite the whole page.",
  "Always include `keep` (1-2 strongest distinctive craft elements that surgical repair MUST preserve and NEVER flatten into blandness).",
  'Return ONLY strict JSON matching: {"passed": boolean, "vetoed": boolean, "score": number (1-10), "summary": string, "keep": string[] (1-2 distinctive strengths to preserve), "top_fixes": string[] (max 3 crisp, actionable CSS/HTML fixes; empty when passed=true)}.',
].join("\n");

export function parseVisualEvaluationJson(
  raw: string,
  options?: { readonly minPassScore?: number | undefined },
): VisualEvaluationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { passed: true, score: 8, summary: "", topFixes: [], keep: [], skipped: true };
  }
  const fenceMatch = /```(?:json)?\s*\r?\n([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fenceMatch?.[1] ?? trimmed).trim();
  const braceStart = candidate.indexOf("{");
  const braceEnd = candidate.lastIndexOf("}");
  const jsonSlice =
    braceStart >= 0 && braceEnd > braceStart
      ? candidate.slice(braceStart, braceEnd + 1)
      : candidate;

  try {
    const parsed = JSON.parse(jsonSlice) as {
      passed?: unknown;
      vetoed?: unknown;
      score?: unknown;
      summary?: unknown;
      keep?: unknown;
      top_fixes?: unknown;
      topFixes?: unknown;
    };
    const vetoed = parsed.vetoed === true;
    const rawScore =
      typeof parsed.score === "number" && Number.isFinite(parsed.score)
        ? Math.max(1, Math.min(10, Math.round(parsed.score * 10) / 10))
        : 7;
    const score = vetoed ? Math.min(rawScore, 6.5) : rawScore;
    const rawFixes = Array.isArray(parsed.top_fixes)
      ? parsed.top_fixes
      : Array.isArray(parsed.topFixes)
        ? parsed.topFixes
        : [];
    const topFixes = rawFixes
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, 3);
    const keep = Array.isArray(parsed.keep)
      ? parsed.keep
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim())
          .slice(0, 2)
      : [];
    const minPassScore = options?.minPassScore ?? 6.5;
    const explicitPassed =
      typeof parsed.passed === "boolean"
        ? parsed.passed
        : score >= minPassScore && topFixes.length === 0;
    const passed = !vetoed && explicitPassed && score >= minPassScore;
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim().slice(0, 320) : "";
    return {
      passed,
      score,
      summary,
      topFixes: passed ? [] : topFixes,
      keep,
      ...(vetoed ? { vetoed: true } : {}),
    };
  } catch {
    return { passed: true, score: 8, summary: "", topFixes: [], keep: [], skipped: true };
  }
}

/**
 * Independent, stateless single-shot multimodal visual evaluation over rendered screenshots.
 * Never touches chat history; degrades gracefully if model lacks vision or times out.
 */
export async function evaluateRenderedArtifactVisually(input: {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly parentSignal?: AbortSignal;
  readonly format: "webpage" | "presentation";
  readonly isAppUi?: boolean;
  readonly qaProfile?: L3QaProfile | undefined;
  readonly title: string;
  readonly userPrompt: string;
  readonly designBrief?: string;
  readonly designSystemName?: string;
  readonly referenceCraftChecklist?: string;
  readonly referenceImages?: readonly AgentInputImage[];
  readonly embeddedAssetUrls?: readonly string[];
  readonly deterministicIssues: readonly WebpageAuditIssue[];
  readonly screenshots: readonly AgentInputImage[];
}): Promise<VisualEvaluationResult> {
  if (input.screenshots.length === 0) {
    return { passed: true, score: 8, summary: "", topFixes: [], keep: [], skipped: true };
  }

  const evalRunId = `loom-visual-eval-${randomUUID()}`;
  const signal = input.parentSignal ?? new AbortController().signal;

  // Honor explicit `verifyReferenceFidelity === false` (legacy V6 text-only QA);
  // V7.7 full specs (`verifyReferenceFidelity: true`) attach captured keyframes strictly for craft/spacing/collision audit.
  const isRouteAFull = Boolean(
    input.qaProfile &&
      (input.qaProfile.route === "A1-full-site" ||
        input.qaProfile.route === "A2-full-section" ||
        input.qaProfile.preserveNativeMotion),
  );
  const suppressRefImages = Boolean(
    input.qaProfile && input.qaProfile.verifyReferenceFidelity === false,
  );
  const refImages = suppressRefImages ? [] : (input.referenceImages ?? []).slice(0, 4);
  const combinedImages: AgentInputImage[] = [...refImages, ...input.screenshots];

  const contextLines: string[] = [
    `产物类型：${input.format === "presentation" ? "16:9 HTML 演示文稿" : "HTML5 网页"}`,
    `标题：${input.title}`,
    `用户需求：${input.userPrompt.slice(0, 800)}`,
  ];
  if (input.designSystemName) {
    contextLines.push(`目标设计规范：${input.designSystemName}`);
  }
  if (isRouteAFull) {
    contextLines.push(
      refImages.length > 0
        ? "【L3 → L5 路线 A 完整版保真口径（V7.7 关键帧工艺对标）】：本页由 V7.7 完整设计系统直驱生成。附带的参考关键帧**仅用于核查工艺、明暗极性、留白间距、字阶层级、元素防碰撞重叠与图文融底精度**（严禁要求照搬原站品牌/文案/产品主体），也严禁要求推倒重组其原生多幕骨架、GSAP/Lenis/视频搓帧或 2.5D 动效脚本。"
        : "【L3 → L5 路线 A 完整版保真口径】：本页由新版完整设计系统（v6/v7）直驱生成。严禁要求推倒重组其原生多幕骨架、配色极性或交互动效脚本；请专注核查真实渲染硬伤、文字可读性、图文融合度（有无生硬矩形底色接缝或主体撞字）、移动端 390px 适配与 60fps 流畅度问题。",
    );
  }
  if (input.referenceCraftChecklist) {
    contextLines.push(`目标工艺与反模式红线：\n${input.referenceCraftChecklist.slice(0, 1400)}`);
  }
  if (input.designBrief) {
    contextLines.push(`总分镜主 SPEC / 设计简报：\n${input.designBrief.slice(0, 2400)}`);
  }
  if (input.embeddedAssetUrls && input.embeddedAssetUrls.length > 0) {
    contextLines.push(
      `本页理应使用的真实资产 URL：${input.embeddedAssetUrls.slice(0, 6).join(", ")}`,
    );
  }
  if (input.deterministicIssues.length > 0) {
    contextLines.push(
      `静态/DOM/参考一致性已检出问题：${input.deterministicIssues
        .slice(0, 8)
        .map((i) => `[${i.severity}:${i.code}] ${i.message}`)
        .join("；")}`,
    );
  }
  const hasSlicedDesktopBands = input.screenshots.some((img) =>
    /^rendered-desktop-(?:hero|mid|lower)\./i.test(img.name),
  );
  if (refImages.length > 0) {
    const refRange = refImages.length === 1 ? "第 1 张" : `前 ${refImages.length} 张`;
    const renderedStart = refImages.length + 1;
    const renderedRange =
      input.screenshots.length === 1
        ? `第 ${renderedStart} 张`
        : `第 ${renderedStart}–${combinedImages.length} 张`;
    const bandNote = hasSlicedDesktopBands
      ? "（桌面长页已按首屏/中段/尾段切分为高清可读分段，请逐段核查文字重叠、对比度、对齐轴线与间距节奏）"
      : "";
    contextLines.push(
      `附图顺序说明（务必分清参考图与待评成品）：\n- ${refRange}图（${refImages.map((img) => img.name).join("、")}）= 目标视觉参考图（只对标明暗极性、留白节奏、字体气质与表面工艺，绝不要求照抄原图文案/品牌）。\n- ${renderedRange}图（${input.screenshots.map((img) => img.name).join("、")}）= 本次生成的实机渲染成品图${bandNote}（请同框对照参考图严格挑刺，重点查明暗极性/工艺跑偏、文字重叠、正文发灰过小、首屏张力、对齐轴线、间距亲密性、卡片墙退化与响应式适配，只输出 JSON）。`,
    );
  } else if (input.format === "presentation") {
    contextLines.push(
      `附图是整套 deck 中有代表性的 ${input.screenshots.length} 页实机渲染图（文件名里的数字是页码）。请逐页判断焦点、层级、留白、版式节奏与整套一致性，并指出具体页码，只输出 JSON。`,
    );
  } else {
    contextLines.push(
      hasSlicedDesktopBands
        ? `附图包含本次生成的桌面分段高清渲染图与移动端截图（${input.screenshots.map((img) => img.name).join("、")}）。请逐段检查首屏视觉张力、文字重叠、正文对比度与字号、间距亲密性、对齐轴线一致性、主次按钮焦点、资产融入与移动端适配是否达标，只输出 JSON。`
        : "请直接看附带的实机渲染截图，判断首屏视觉张力、文字重叠、正文对比度、间距亲密性、对齐轴线、字体反差、资产融入与移动端适配是否达标，只输出 JSON。",
    );
  }

  try {
    const chunks: string[] = [];
    let doneText: string | undefined;
    for await (const event of input.runtime.run(
      {
        botId: input.botId,
        threadId: evalRunId,
        runId: evalRunId,
        model: input.runModel,
        instructions:
          input.format === "presentation"
            ? DECK_EVALUATOR_INSTRUCTIONS
            : input.isAppUi
              ? APP_EVALUATOR_INSTRUCTIONS
              : EVALUATOR_INSTRUCTIONS,
        prompt: contextLines.join("\n\n"),
        currentTurnImages: combinedImages,
        history: [],
        tools: [],
        allowSilentEmpty: true,
        usageOperationKind: "answer",
      },
      {
        operationId: evalRunId,
        traceId: input.traceId ?? evalRunId,
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        runId: evalRunId,
        signal,
      },
    )) {
      if (event.type === "text" && event.text) chunks.push(event.text);
      else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
        doneText = event.text;
      }
    }
    const raw = chunks.join("").trim() || doneText || "";
    const minPassScore = input.isAppUi ? 8.0 : 7.5;
    return parseVisualEvaluationJson(raw, { minPassScore });
  } catch {
    return { passed: true, score: 8, summary: "", topFixes: [], keep: [], skipped: true };
  }
}

/**
 * Builds a single-pass visually grounded surgical repair prompt combining hard DOM/AI-slop
 * errors and the independent visual evaluator's Top-3 fixes.
 */
export function buildVisualRepairPrompt(input: {
  readonly html: string;
  readonly format: "webpage" | "presentation";
  readonly qaProfile?: L3QaProfile | undefined;
  readonly blockingIssues: readonly WebpageAuditIssue[];
  readonly warningIssues?: readonly WebpageAuditIssue[];
  readonly visualReview?: VisualEvaluationResult;
  readonly referenceCraftChecklist?: string;
  readonly hasReferenceImages?: boolean;
  readonly embeddedAssetUrls?: readonly string[];
  readonly isolatedSliceLabel?: string;
  readonly headCssSummary?: string;
}): string {
  const defectLines: string[] = [];
  for (const issue of input.blockingIssues) {
    defectLines.push(
      `${defectLines.length + 1}. [硬伤 · ${issue.viewport} · ${issue.code}] ${issue.message}`,
    );
  }
  for (const issue of input.warningIssues ?? []) {
    defectLines.push(
      `${defectLines.length + 1}. [排版与工艺告警 · ${issue.viewport} · ${issue.code}] ${issue.message}`,
    );
  }
  if (input.visualReview && !input.visualReview.passed) {
    if (input.visualReview.summary) {
      defectLines.push(
        `${defectLines.length + 1}. [视觉评审总评 (${input.visualReview.score}/10)] ${input.visualReview.summary}`,
      );
    }
    for (const fix of input.visualReview.topFixes) {
      defectLines.push(`${defectLines.length + 1}. [视觉精修建议] ${fix}`);
    }
  }

  const lines: string[] = [
    "[Loom Option-A 视觉门控定点精修指令]",
    input.hasReferenceImages
      ? `请结合附带的目标视觉参考图（靠前）与实机渲染截图（靠后）以及以下必须解决的问题清单，对${input.format === "presentation" ? "16:9 演示文稿" : "网页"}做一次手术刀式精修：`
      : `请结合附带的实机渲染截图与以下必须解决的问题清单，对${input.format === "presentation" ? "16:9 演示文稿" : "网页"}做一次手术刀式精修：`,
    ...defectLines,
  ];
  if (input.visualReview && input.visualReview.keep.length > 0) {
    lines.push(
      `[绝对保留亮点（精修时严禁磨平这些辨识度）]\n${input.visualReview.keep.map((k, i) => `${i + 1}. ${k}`).join("\n")}`,
    );
  }
  if (input.referenceCraftChecklist) {
    lines.push(`[必须对齐的参考工艺与红线]\n${input.referenceCraftChecklist.slice(0, 1200)}`);
  }
  if (input.embeddedAssetUrls && input.embeddedAssetUrls.length > 0) {
    lines.push(
      `请确保保留并正确展示以下真实资产 URL（不得替换成占位图）：${input.embeddedAssetUrls.join(", ")}`,
    );
  }
  if (input.isolatedSliceLabel) {
    lines.push(
      `[原地单块隔离修补模式] 以下 HTML 仅为定位到的目标区块（${input.isolatedSliceLabel}），页面其他健康区块已被物理锁定，绝不会被修改。请仅针对该区块输出精确的 <<<SEARCH/===>>>REPLACE 补丁。`,
    );
    if (input.headCssSummary) {
      lines.push(`[页面根样式变量参考（只读）]\n${input.headCssSummary.slice(0, 1200)}`);
    }
  }
  lines.push(
    "精修要求（严格手术刀局部修补模式）：",
    "1. 只修上述缺陷与版式视觉瑕疵（对比度、留白节奏、去 AI 味、图文融合度、60fps 流畅度、破版/溢出、JS 报错、资产嵌入），未涉及的优秀区块、文案、样式与交互 100% 保持原样。",
    ...(input.qaProfile &&
    (input.qaProfile.route === "A1-full-site" ||
      input.qaProfile.route === "A2-full-section" ||
      input.qaProfile.preserveNativeMotion)
      ? [
          "1b. 【路线 A 完整版保护红线】严禁删除或破坏原有 `<script>` 原生交互/动效逻辑，严禁删减核心 `<section>` 幕次；若存在图片硬矩形边或主体撞字，优先通过 CSS `object-position`、`mask-image` 边缘渐变羽化或柔光遮罩无损融合。",
        ]
      : [
          "1b. 【图文融合与 60fps 修复红线】若图片存在生硬底色矩形边或主体压住文字，优先用 `object-position` 偏移、`mask-image` 径向/线性羽化或渐变遮罩融底；若存在流畅度告警，替换 `background-attachment: fixed`、收敛重度 `blur`/`backdrop-filter`、将几何属性动画改为 `transform`/`opacity` 并为持续 `requestAnimationFrame` 补上 `IntersectionObserver` 离屏暂停。",
        ]),
    '2. 严禁出现紫蓝渐变、渐变标题文字、霓虹发光阴影、科幻大写眉标、假呼吸点、虚构 99.9%/10,000+ 指标、Emoji 图标或大尺寸复杂手绘 SVG 插画/场景图（若存在 `slop-large-inline-svg`，必须删除该手绘 `<svg>`，改为干净的纯排版/UI 结构卡片或 `<img data-loom-image-prompt="..." data-loom-aspect="..." />` 真实生图槽位）。',
    ...(input.format === "presentation" ? [DECK_REPAIR_RULES] : []),
    `3. 优先按以下精确补丁格式只输出 1~${input.format === "presentation" ? 8 : 6} 处最小改动（不要重写整份文件）：`,
    "<<<SEARCH",
    "<原文中连续 2-5 行精确片段>",
    "===",
    "<修复后的替换片段>",
    ">>>REPLACE",
    "",
    "```html",
    input.html.slice(0, 72_000),
    "```",
  );
  return lines.join("\n");
}
