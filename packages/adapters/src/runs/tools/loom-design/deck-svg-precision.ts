/**
 * Precision SVG Authoring & Quality-Gate Engine for Presentations (1280×720).
 *
 * Implements the "Keep Reference Craft, Re-Skin with Deck DESIGN.md" pipeline:
 * 1. Semantic dataviz query builder so L2 retrieves the exact matching chart/diagram morphology.
 * 2. Archetype-locked `viewBox` + HTML container `aspect-ratio` contract (1:1 zero shrink blur).
 * 3. Compact full-token `Deck DESIGN.md` extractor (never truncates `:root` palette or typography).
 * 4. Single-pass 4-layer precision authoring (`grid` → `geometry` → `accents` → `annotations`)
 *    under a bounded per-slide timeout (`70s`, parallel across up to 4 slides so thinking models
 *    like `gemini-4-hydrogen` finish even 180-primitive isometric/Sankey vectors cleanly).
 * 5. 0ms deterministic static quality gate + at most 1 targeted retry on bare/malformed drafts.
 */

import type { AgentInputImage, AgentRunModel, AgentRuntime } from "@designpod/adapter-kit";
import { getLogger } from "@designpod/logging";
import type { ComplexSlideStructureRef } from "./presentation-pipeline.js";
import type { SlideOutline, SlideOutlineSlide } from "./slide-outline.js";

export const MAX_DEDICATED_SVG_SLIDES_PER_DECK = 6;
export const MIN_PRECISION_SVG_PRIMITIVES = 12;

export interface SlideSvgSlotSpec {
  readonly kind: "chart" | "diagram";
  readonly width: number;
  readonly height: number;
  readonly viewBox: string;
  readonly aspectCss: string;
  readonly layoutHint: string;
}

export interface StandaloneSvgQualityReport {
  readonly ok: boolean;
  readonly svg: string | null;
  readonly primitiveCount: number;
  readonly layerCount: number;
  readonly issues: readonly string[];
}

const SVG_CRAFT_ROLES = new Set<SlideOutlineSlide["role"]>([
  "metrics",
  "comparison",
  "process",
  "trend",
  "breakdown",
]);

const SVG_CRAFT_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "chart-focus",
  "timeline-rail",
  "hub-spoke",
  "matrix-2x2",
  "layered-stack",
  "compare-columns",
  "kpi-band",
  "big-number",
]);

const SVG_CRAFT_CUE_RE =
  /图表|折线|柱状|面积|桑基|漏斗|雷达|热力|散点|时间轴|路线图|架构|流程|拓扑|等距|剖面|对比|矩阵|层级|机制|演变|演进|chart|diagram|timeline|workflow|architecture|isometric|matrix|sankey|funnel|stack/i;

const SVG_CRAFT_REF_CATEGORIES = new Set<string>([
  "架构 / 流程拆解",
  "路线图 / 时间轴",
  "数据图表",
  "对比 / 矩阵",
]);

const DEDICATED_HIGH_PRIORITY_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "chart-focus",
  "layered-stack",
  "hub-spoke",
  "timeline-rail",
  "matrix-2x2",
]);

const DEDICATED_SECONDARY_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "compare-columns",
  "kpi-band",
]);

const DEDICATED_SVG_CUE_RE =
  /图表|折线|柱状|面积|瀑布|桑基|漏斗|雷达|散点|热力|架构|拓扑|分层|系统链路|泳道|等距|剖面|时间轴|路线图|演进|对比|矩阵|飞轮|机制|chart|diagram|timeline|architecture|topology|sankey|funnel|matrix|benchmark/i;

const FULL_WIDTH_SVG_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "layered-stack",
  "timeline-rail",
  "compare-columns",
]);

const WIDE_CHART_SVG_ARCHETYPES = new Set<SlideOutlineSlide["archetype"]>([
  "chart-focus",
  "kpi-band",
]);

/**
 * Decides whether a single slide should receive inline SVG craft guidance (`slides-svg-craft.md`).
 */
export function slideNeedsSvgCraft(
  slide: SlideOutlineSlide,
  structureRefOrFlag: boolean | ComplexSlideStructureRef | undefined = false,
): boolean {
  if (slide.role === "cover" || slide.role === "closing" || slide.role === "image") {
    return false;
  }
  // Strict 1-slide-1-hero mutual exclusion: slides assigned a raster photo/cutout/plate do NOT also
  // generate a competing hero SVG.
  if (slide.image?.trim()) {
    return false;
  }
  if (typeof structureRefOrFlag === "boolean") {
    if (structureRefOrFlag) return true;
  } else if (structureRefOrFlag) {
    if (
      structureRefOrFlag.sourceKind === "dataviz" ||
      SVG_CRAFT_REF_CATEGORIES.has(structureRefOrFlag.item.category ?? "")
    ) {
      return true;
    }
  }
  if (SVG_CRAFT_ROLES.has(slide.role)) return true;
  if (SVG_CRAFT_ARCHETYPES.has(slide.archetype)) return true;
  const text = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
  return SVG_CRAFT_CUE_RE.test(text);
}

/**
 * Builds a clean semantic search query for dataviz/diagram reference lookup so L2 matches
 * the exact chart/diagram morphology (line/area, funnel, layered stack, timeline, matrix)
 * rather than pulling the same generic high-score image on every slide.
 */
export function buildSlideDatavizSearchQuery(slide: SlideOutlineSlide): string {
  const raw = `${slide.title} ${slide.visualAnchor ?? ""} ${slide.coreMessage}`.trim();
  const morphologyCues: string[] = [];

  // Structural archetype takes strict precedence over incidental words in copy
  // (e.g. a `chart-focus` trend chart mentioning "版本里程碑" must stay a trend chart, not a timeline).
  if (
    slide.archetype === "chart-focus" ||
    slide.archetype === "kpi-band" ||
    slide.role === "trend"
  ) {
    if (/桑基|漏斗|转化|流向|sankey|funnel/i.test(raw)) {
      morphologyCues.push("漏斗转化", "流向图");
    } else if (/折线|趋势|增长|增速|曲线|面积|双指标|双曲线|line|trend|area/i.test(raw)) {
      morphologyCues.push("折线趋势", "面积图");
    } else if (/柱状|瀑布|对比|占比|结构|分布|bar|column|waterfall|benchmark/i.test(raw)) {
      morphologyCues.push("柱状对比", "数据分布");
    } else {
      morphologyCues.push("数据趋势图", "折线柱状图");
    }
  } else if (slide.archetype === "timeline-rail") {
    morphologyCues.push("时间轴", "路线图", "里程碑");
  } else if (slide.archetype === "layered-stack") {
    morphologyCues.push("分层架构", "系统拓扑");
  } else if (slide.archetype === "hub-spoke") {
    morphologyCues.push("中心辐射", "闭环拓扑");
  } else if (slide.archetype === "matrix-2x2") {
    morphologyCues.push("四象限", "对比矩阵");
  } else if (/桑基|漏斗|转化|流向|sankey|funnel/i.test(raw)) {
    morphologyCues.push("漏斗转化", "流向图");
  } else if (/折线|趋势|增长|增速|曲线|面积|line|trend|area/i.test(raw)) {
    morphologyCues.push("折线趋势", "面积图");
  } else if (/柱状|瀑布|对比|占比|结构|分布|bar|column|waterfall|benchmark/i.test(raw)) {
    morphologyCues.push("柱状对比", "数据分布");
  } else if (/分层|栈|平台|治理|架构|stack|architecture/i.test(raw)) {
    morphologyCues.push("分层架构", "系统拓扑");
  } else if (/飞轮|闭环|中心|生态|联动|hub|flywheel/i.test(raw)) {
    morphologyCues.push("中心辐射", "闭环拓扑");
  } else if (/象限|矩阵|散点|定位|matrix|quadrant/i.test(raw)) {
    morphologyCues.push("四象限", "对比矩阵");
  } else if (/时间轴|路线图|里程碑|演进|阶段|timeline|roadmap/i.test(raw)) {
    morphologyCues.push("时间轴", "路线图", "里程碑");
  } else if (slide.role === "process" || /流程|链路|工作流|泳道|workflow|pipeline/i.test(raw)) {
    morphologyCues.push("流程图", "泳道架构");
  } else if (slide.role === "metrics") {
    morphologyCues.push("数据趋势图", "指标看板");
  }

  const cleanTopic = `${slide.title} ${slide.visualAnchor ?? ""}`
    .replace(/[《》「」【】（）()：:；;，,。！？!?/\\|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);

  return [...new Set([...morphologyCues, cleanTopic].filter(Boolean))].join(" ").trim();
}

/**
 * Resolves the exact deterministic `viewBox` and container `aspect-ratio` for a slide's SVG
 * so outer HTML and standalone SVG share one exact geometric contract (zero shrink-blur).
 */
export function resolveSlideSvgSlotSpec(
  slide: SlideOutlineSlide,
  structureRef?: ComplexSlideStructureRef,
): SlideSvgSlotSpec {
  const isChart =
    slide.role === "metrics" ||
    slide.role === "trend" ||
    slide.archetype === "chart-focus" ||
    (structureRef?.sourceKind === "dataviz" &&
      !/架构|流程|拓扑|时间轴/.test(structureRef.item.category ?? ""));
  const kind: "chart" | "diagram" = isChart ? "chart" : "diagram";

  if (FULL_WIDTH_SVG_ARCHETYPES.has(slide.archetype)) {
    return {
      kind,
      width: 1120,
      height: 430,
      viewBox: "0 0 1120 430",
      aspectCss: "1120 / 430",
      layoutHint: "全宽主舞台图（宽 1120 × 高 430，上下居中舒展，上方留单行标题 + 核心结论）",
    };
  }
  if (WIDE_CHART_SVG_ARCHETYPES.has(slide.archetype)) {
    return {
      kind,
      width: 1080,
      height: 440,
      viewBox: "0 0 1080 440",
      aspectCss: "1080 / 440",
      layoutHint: "宽幅出版级主图表（宽 1080 × 高 440，图内直接标注数据，不额外挤占侧栏）",
    };
  }
  return {
    kind,
    width: 760,
    height: 460,
    viewBox: "0 0 760 460",
    aspectCss: "760 / 460",
    layoutHint: "非对称右栏/主视觉图（宽 760 × 高 460，左侧配合精炼中文要点，1:1 铺满容器）",
  };
}

/**
 * Selects up to `maxCount` (default 6) genuinely complex visual-first chart/diagram/architecture/
 * timeline/matrix slides for the parallel precision SVG lane, strictly excluding cover, closing,
 * breathing big-number, raster-image, and simple typographic KPI/comparison-column slides (which
 * author cleanly in 1 single pass without extra standalone SVG LLM round-trips).
 */
export function selectDedicatedSvgSlideNumbers(
  outline: SlideOutline,
  structureRefsBySlide?: ReadonlyMap<number, ComplexSlideStructureRef>,
  maxCount = MAX_DEDICATED_SVG_SLIDES_PER_DECK,
): Set<number> {
  const candidates: Array<{ readonly slideNumber: number; readonly priority: number }> = [];
  for (let i = 1; i < outline.slides.length; i += 1) {
    const slideNumber = i + 1;
    const slide = outline.slides[i];
    if (!slide) continue;
    if (slide.role === "cover" || slide.role === "closing" || slide.role === "image") continue;
    if (slide.image?.trim()) continue;
    if (slide.rhythm === "breathing" && slide.archetype === "big-number") continue;

    const structureRef = structureRefsBySlide?.get(slideNumber);
    if (!slideNeedsSvgCraft(slide, structureRef)) continue;

    const isHighPriorityArchetype = DEDICATED_HIGH_PRIORITY_ARCHETYPES.has(slide.archetype);
    const text = `${slide.title} ${slide.coreMessage} ${slide.visualAnchor ?? ""}`;
    const hasExplicitComplexCue = DEDICATED_SVG_CUE_RE.test(text);
    // Simple typographic `kpi-band` / `compare-columns` slides stay single-pass unless they
    // explicitly call for a complex chart/diagram or carry a dataviz reference.
    if (
      DEDICATED_SECONDARY_ARCHETYPES.has(slide.archetype) &&
      !hasExplicitComplexCue &&
      structureRef?.sourceKind !== "dataviz"
    ) {
      continue;
    }

    let priority = 0;
    if (isHighPriorityArchetype) priority += 5;
    else if (DEDICATED_SECONDARY_ARCHETYPES.has(slide.archetype)) priority += 2;
    if (structureRef?.sourceKind === "dataviz") priority += 3;
    if (!isHighPriorityArchetype && (slide.role === "trend" || slide.role === "process")) {
      priority += 2;
    }
    if (hasExplicitComplexCue) priority += 2;
    if (priority >= 4) {
      candidates.push({ slideNumber, priority });
    }
  }
  candidates.sort((a, b) => b.priority - a.priority || a.slideNumber - b.slideNumber);
  return new Set(candidates.slice(0, maxCount).map((c) => c.slideNumber));
}

/**
 * Extracts the complete `:root` CSS variables, hex color tokens, typography, and border/line
 * rules from `DESIGN.md` + shared CSS with ZERO artificial character truncation so precision
 * SVG authoring (both PPT and Webpage) never loses palette or material details.
 */
export function extractDesignTokensForSvg(
  designSystemMarkdown?: string,
  sharedCss?: string,
): string {
  const sections: string[] = [];

  if (sharedCss?.trim()) {
    const rootMatch = /:root\s*\{[\s\S]*?\}/i.exec(sharedCss);
    if (rootMatch?.[0]) {
      sections.push(`/* 锁定 :root 色彩与字阶变量 */\n${rootMatch[0].trim()}`);
    }
  }

  if (designSystemMarkdown?.trim()) {
    const lines = designSystemMarkdown.split(/\r?\n/);
    const kept: string[] = [];
    let keepSection = true;
    for (const line of lines) {
      if (/^#{1,3}\s+/.test(line)) {
        keepSection =
          /色|配色|palette|color|字|排版|type|font|材质|线|边|圆角|surface|radius|stroke|token|视觉|风格|美学|grid|布局|polar|contrast|极性|质感/i.test(
            line,
          ) || kept.length < 6;
      }
      if (keepSection || /#[0-9A-Fa-f]{6}\b|--[a-z0-9-]+\s*:/i.test(line)) {
        kept.push(line);
      }
    }
    const distilled = kept.join("\n").trim();
    if (distilled) {
      sections.push(distilled);
    }
  }

  return sections.join("\n\n").trim();
}

export const PRECISION_SVG_SYSTEM_INSTRUCTIONS = [
  "You are a Principal Editorial Data-Visualization & Vector Architecture Illustrator with NO tools.",
  "Output ONLY ONE raw, borderless, self-contained inline `<svg ...>...</svg>` element matching the requested `viewBox`, with prefixed `<defs>` IDs (`sN-`) and 4 semantic `<g>` layers (`grid`, `geometry`, `accents`, `annotations`) — zero markdown fences, zero prose.",
  "Follow `<deck-design-tokens>` 100% for all colors & fonts, follow `<slides-svg-craft-directive>` for craft rules, preserve the reference's visual grammar (never force naked/bar/dot nodes into box soup), never draw an outer frame `<rect>`, and never duplicate the slide title inside `<svg>`.",
].join("\n");

function stripDuplicateTitleTextsFromSvg(svg: string, slideTitle?: string): string {
  if (!slideTitle || slideTitle.trim().length < 3) return svg;
  const normTitle = slideTitle.replace(/[\s，。！？：；、|｜·\-—/]+/g, "").toLowerCase();
  if (normTitle.length < 3) return svg;
  return svg.replace(
    /<text\b([^>]*)>([\s\S]*?)<\/text>/gi,
    (full, attrs: string, inner: string) => {
      const plain = inner
        .replace(/<[^>]+>/g, "")
        .replace(/[\s，。！？：；、|｜·\-—/]+/g, "")
        .toLowerCase();
      if (plain.length < 3) return full;
      const yMatch = /\by\s*=\s*["'](\d+(?:\.\d+)?)["']/i.exec(attrs);
      const fsMatch = /\bfont-size\s*=\s*["'](\d+(?:\.\d+)?)["']/i.exec(attrs);
      const yVal = yMatch ? Number.parseFloat(yMatch[1]!) : 999;
      const fsVal = fsMatch ? Number.parseFloat(fsMatch[1]!) : 14;
      const overlapsTitle =
        plain === normTitle ||
        (plain.length >= 4 &&
          normTitle.includes(plain) &&
          plain.length / normTitle.length >= 0.45) ||
        (normTitle.length >= 4 && plain.includes(normTitle));
      if (overlapsTitle && (yVal <= 145 || fsVal >= 22)) {
        return "";
      }
      return full;
    },
  );
}

function hasOuterBorderFrameRect(svg: string, vbW: number, vbH: number): boolean {
  if (vbW <= 0 || vbH <= 0) return false;
  for (const m of svg.matchAll(/<rect\b([^>]*)\/?>/gi)) {
    const attrs = m[1] ?? "";
    if (!/\bstroke\s*=\s*["'](?!none\b)[^"']+["']/i.test(attrs)) continue;
    const wM = /\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(%)?["']/i.exec(attrs);
    const hM = /\bheight\s*=\s*["'](\d+(?:\.\d+)?)(%)?["']/i.exec(attrs);
    if (!wM || !hM) continue;
    const wRatio =
      wM[2] === "%" ? Number.parseFloat(wM[1]!) / 100 : Number.parseFloat(wM[1]!) / vbW;
    const hRatio =
      hM[2] === "%" ? Number.parseFloat(hM[1]!) / 100 : Number.parseFloat(hM[1]!) / vbH;
    if (wRatio >= 0.92 && hRatio >= 0.92) {
      return true;
    }
  }
  return false;
}

/**
 * 0ms deterministic precision gate for standalone slide & webpage SVGs.
 * Blocks bare 3-box drafts, missing `<defs>`, outer border frames, and malformed viewBoxes.
 */
export function evaluateStandaloneSvgQuality(
  rawText: string,
  slideNumber: number,
  slideTitle?: string,
  options?: {
    readonly minPrimitives?: number;
    readonly mode?: "slides" | "web";
  },
): StandaloneSvgQualityReport {
  const issues: string[] = [];
  const mode = options?.mode ?? "slides";
  const cleaned = rawText
    .replace(/^```(?:svg|xml|html)?\s*\r?\n/i, "")
    .replace(/\r?\n```$/i, "")
    .trim();
  const match = /<svg\b[^>]*>[\s\S]*?<\/svg>/i.exec(cleaned);
  if (!match) {
    return {
      ok: false,
      svg: null,
      primitiveCount: 0,
      layerCount: 0,
      issues: ["缺少完整 <svg>...</svg> 标签"],
    };
  }
  let svg = match[0].trim();
  const opens = (svg.match(/<svg\b/gi) ?? []).length;
  const closes = (svg.match(/<\/svg>/gi) ?? []).length;
  if (opens !== 1 || closes !== 1) {
    return {
      ok: false,
      svg: null,
      primitiveCount: 0,
      layerCount: 0,
      issues: ["<svg> 开闭标签不唯一或嵌套损坏"],
    };
  }

  const vbMatch = /\bviewBox\s*=\s*["']\s*([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(
    svg,
  );
  if (!vbMatch) {
    issues.push('缺少合法的 viewBox="0 0 W H"');
  }
  const vbW = vbMatch ? Number.parseFloat(vbMatch[3]!) : 0;
  const vbH = vbMatch ? Number.parseFloat(vbMatch[4]!) : 0;

  const hasDefs = /<defs\b[\s\S]*?<\/defs>/i.test(svg);
  if (!hasDefs) {
    issues.push("缺少 <defs>（至少包含柔和线性渐变、箭头端帽或基准斜纹中的两项）");
  }

  const primitiveCount = (
    svg.match(/<(?:path|rect|circle|ellipse|polygon|polyline|line)\b/gi) ?? []
  ).length;
  const minPrimitives = options?.minPrimitives ?? MIN_PRECISION_SVG_PRIMITIVES;
  if (primitiveCount < minPrimitives) {
    issues.push(
      `图元过少（当前仅 ${primitiveCount} 个，需 >= ${minPrimitives} 个精细层次图元，含刻度、渐变面、双层锚点与引线）`,
    );
  }

  const layerCount = (svg.match(/<g\b/gi) ?? []).length;
  if (layerCount < 2 && primitiveCount < 18) {
    issues.push("缺少分层 <g> 结构（请拆分为 grid / geometry / accents / annotations 四层）");
  }

  if (hasOuterBorderFrameRect(svg, vbW, vbH)) {
    issues.push("存在套住整幅画布的外边框 <rect>，必须去框透明落底");
  }

  if (mode === "slides" && !/\bdata-loom-(?:chart|diagram)\s*=/i.test(svg)) {
    svg = svg.replace(/^<svg\b/i, `<svg data-loom-diagram="1"`);
  }
  svg = svg.replace(/^<svg\b([^>]*)>/i, (_m, rawAttrs: string) => {
    const cleanedAttrs = rawAttrs
      .replace(/\s+\b(?:width|height)\s*=\s*["'][^"']*["']/gi, "")
      .replace(/\s+\bpreserveAspectRatio\s*=\s*["'][^"']*["']/gi, "");
    return `<svg${cleanedAttrs} width="100%" height="100%" preserveAspectRatio="xMidYMid meet">`;
  });
  svg = stripDuplicateTitleTextsFromSvg(svg, slideTitle);
  void slideNumber;

  return {
    ok: issues.length === 0,
    svg: opens === 1 && closes === 1 && vbMatch ? svg : null,
    primitiveCount,
    layerCount,
    issues,
  };
}

/**
 * Backward-compatible extractor returning the normalized SVG if it passes the precision gate
 * (accepting `>= 6` primitives when called directly by legacy tests with minimal fixtures).
 */
export function extractValidStandaloneSlideSvg(
  rawText: string,
  slideNumber: number,
  slideTitle?: string,
): string | null {
  const report = evaluateStandaloneSvgQuality(rawText, slideNumber, slideTitle, {
    minPrimitives: 6,
  });
  return report.ok ? report.svg : null;
}

export function buildPrecisionSvgPrompt(input: {
  readonly slideNumber: number;
  readonly slide: SlideOutlineSlide;
  readonly slotSpec: SlideSvgSlotSpec;
  readonly structureBlueprint?: string;
  readonly structureRef?: ComplexSlideStructureRef;
  readonly designTokens: string;
  readonly svgCraftDirective?: string;
  readonly hasReferenceImage: boolean;
  readonly retryIssues?: readonly string[];
}): string {
  const n = input.slideNumber;
  const refDescEn = (input.structureRef?.item as { descriptionEn?: string } | undefined)
    ?.descriptionEn;
  const refBlock = input.structureRef
    ? [
        "<reference-micro-craft-transfer>",
        `参考图名称：「${input.structureRef.item.title}」（${input.structureRef.item.category ?? "专业信息图"}）`,
        refDescEn || input.structureRef.item.description
          ? `参考图工艺特征：${refDescEn ?? input.structureRef.item.description}`
          : "",
        input.hasReferenceImage
          ? [
              "【视觉语法忠实还原 + DESIGN.md 换肤规则（已附高清参考图）】",
              "1. 数量跟本页内容走，视觉语法跟参考图走：节点/列/分支的个数完全按本页真实数据排布（绝不为凑原图数量编造或删减）；但每个层级的**视觉形态**必须精准还原参考图——原图是裸文字、极细竖条锚点（3–6px bar）、小圆点或无框悬浮区的层级，**严禁擅自全部包进带边框的圆角白卡片（杜绝满屏方框海）**；原图某一层本身是实色标题栏卡片、立体瓦片或核心锚块，则忠实保留其扎实分量与视觉重心。",
              "2. 保住参考图的空间呼吸与连线张力：忠实还原参考图里「节点占宽 vs 连线跨度与留白」的比例关系——弯曲桑基丝带、弧形引线或放射连线必须有充分的横向舒展跨度，绝不被肥大文字框挤成短粗僵硬的连颈。",
              "3. 等比转译三级视觉反差到 Deck DESIGN.md：100% 切换为下方 `<deck-design-tokens>` 的精确色盘与字体，严禁残留参考图原色或暗黑底；同时等比例保留参考图的**轻重反差层级**（背景退后 → 辅助节点与通透彩色渐隐流带清晰舒展 → 主焦点允许用 DESIGN.md 深墨/主色实色顶栏或实心锚核压稳重心），绝不退化成全员灰扑扑的细线空框。",
            ].join("\n")
          : "按本页数据与结构指引构建出版级四层精工矢量图，色彩 100% 锁定下方 `<deck-design-tokens>`。",
        "</reference-micro-craft-transfer>",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const retryBlock =
    input.retryIssues && input.retryIssues.length > 0
      ? [
          "<precision-gate-retry>",
          "上一版未通过精细度门禁，请本次一次性补足以下问题并输出完整 `<svg>...</svg>`：",
          ...input.retryIssues.map((msg, idx) => `${idx + 1}. ${msg}`),
          "</precision-gate-retry>",
        ].join("\n")
      : "";

  return [
    `【独立高精 SVG 精绘任务 · 第 ${n} 页】`,
    `目标属性：\`${input.slotSpec.kind === "chart" ? 'data-loom-chart="1"' : 'data-loom-diagram="1"'}\` | \`viewBox="${input.slotSpec.viewBox}"\` | \`<defs>\` ID 前缀：\`s${n}-\``,
    `画幅契约：${input.slotSpec.layoutHint}`,
    `页面标题（仅作语义参考，严禁重复画进 SVG 内部）：${input.slide.title}`,
    `核心论点：${input.slide.coreMessage}`,
    input.slide.visualAnchor ? `视觉主角构想：${input.slide.visualAnchor}` : "",
    input.structureBlueprint ? `结构指引：${input.structureBlueprint}` : "",
    input.slide.items.length > 0
      ? `真实数据与要点（所有坐标、柱高、节点比例必须严格对应真实数值）：\n${input.slide.items.map((it, idx) => `${idx + 1}. ${it.label}：${it.detail}`).join("\n")}`
      : "",
    input.designTokens ? `<deck-design-tokens>\n${input.designTokens}\n</deck-design-tokens>` : "",
    refBlock,
    input.svgCraftDirective
      ? `<slides-svg-craft-directive>\n${input.svgCraftDirective}\n</slides-svg-craft-directive>`
      : "",
    retryBlock,
    [
      "<four-layer-output-contract>",
      `1. 严格使用 viewBox="${input.slotSpec.viewBox}"，主图形饱满占 82%–90%，无外边框 <rect>，不重复整页主标题。`,
      `2. 包含 <defs>（所有 id 以 s${n}- 开头）与 4 个语义图层：\`grid\` / \`geometry\` / \`accents\` / \`annotations\`（具体工艺按上方 \`<slides-svg-craft-directive>\` 执行）。`,
      "3. 直接输出唯一一段完整 `<svg ...>...</svg>`，不要围栏或解释文字。",
      "</four-layer-output-contract>",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface RunDedicatedPrecisionSvgInput {
  readonly runtime: AgentRuntime;
  readonly runModel: AgentRunModel;
  readonly botId: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly traceId?: string;
  readonly genRunId: string;
  readonly slideNumber: number;
  readonly slide: SlideOutlineSlide;
  readonly slotSpec: SlideSvgSlotSpec;
  readonly designSystemMarkdown?: string;
  readonly sharedCss?: string;
  readonly structureBlueprint?: string;
  readonly structureRef?: ComplexSlideStructureRef;
  readonly normalizedStructRefImg?: AgentInputImage;
  readonly svgCraftDirective?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly onActivity?: () => void;
}

export interface DedicatedPrecisionSvgResult {
  readonly svg?: string;
  readonly slotSpec: SlideSvgSlotSpec;
  readonly retried: boolean;
  readonly primitiveCount: number;
}

/**
 * Runs ONE precision-gated standalone SVG authoring pass for a single slide (with at most 1 fast
 * targeted retry if the 0ms static quality gate catches a bare/malformed draft). No artificial
 * generation timeout is imposed by default — only `input.signal` (or an explicit positive
 * `timeoutMs`) aborts. Never throws or blocks the rest of the parallel presentation pipeline.
 */
export async function runDedicatedPrecisionSvgPass(
  input: RunDedicatedPrecisionSvgInput,
): Promise<DedicatedPrecisionSvgResult> {
  const hasExplicitTimeout = typeof input.timeoutMs === "number" && input.timeoutMs > 0;
  const deadline = hasExplicitTimeout ? Date.now() + input.timeoutMs! : undefined;
  const designTokens = extractDesignTokensForSvg(input.designSystemMarkdown, input.sharedCss);

  let allowVisionForSvg = Boolean(input.normalizedStructRefImg);

  const invokeOnce = async (suffix: string, retryIssues?: readonly string[]): Promise<string> => {
    const remainingMs = deadline !== undefined ? deadline - Date.now() : undefined;
    if ((remainingMs !== undefined && remainingMs <= 2_500) || input.signal?.aborted) return "";

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    input.signal?.addEventListener("abort", onParentAbort, { once: true });
    const timer =
      remainingMs !== undefined ? setTimeout(() => controller.abort(), remainingMs) : undefined;

    // Release grok-cli from low thinking for geometry-critical vector math; keep other models' default.
    const effectiveSvgModel: AgentRunModel =
      input.runModel.provider === "grok-cli" && !input.runModel.thinkingLevel
        ? { ...input.runModel, thinkingLevel: "medium" }
        : input.runModel;

    const executeRun = async (useVision: boolean, runSuffix: string): Promise<string> => {
      const svgRunId = `${input.genRunId}-s${input.slideNumber}-svg${runSuffix}`;
      const prompt = buildPrecisionSvgPrompt({
        slideNumber: input.slideNumber,
        slide: input.slide,
        slotSpec: input.slotSpec,
        ...(input.structureBlueprint ? { structureBlueprint: input.structureBlueprint } : {}),
        ...(input.structureRef ? { structureRef: input.structureRef } : {}),
        designTokens,
        ...(input.svgCraftDirective ? { svgCraftDirective: input.svgCraftDirective } : {}),
        hasReferenceImage: useVision && Boolean(input.normalizedStructRefImg),
        ...(retryIssues && retryIssues.length > 0 ? { retryIssues } : {}),
      });
      const svgChunks: string[] = [];
      let svgDone: string | undefined;
      for await (const event of input.runtime.run(
        {
          botId: input.botId,
          threadId: svgRunId,
          runId: svgRunId,
          model: effectiveSvgModel,
          instructions: PRECISION_SVG_SYSTEM_INSTRUCTIONS,
          prompt,
          ...(useVision && input.normalizedStructRefImg
            ? { currentTurnImages: [input.normalizedStructRefImg] }
            : {}),
          history: [],
          tools: [],
          allowSilentEmpty: false,
          usageOperationKind: "answer",
        },
        {
          operationId: svgRunId,
          traceId: input.traceId ?? svgRunId,
          spaceId: input.spaceId,
          userId: input.userId,
          botId: input.botId,
          runId: svgRunId,
          signal: controller.signal,
        },
      )) {
        input.onActivity?.();
        if (event.type === "text" && event.text) svgChunks.push(event.text);
        else if (event.type === "done" && typeof event.text === "string" && event.text.trim()) {
          svgDone = event.text;
        }
      }
      return svgChunks.join("").trim() || (svgDone ?? "").trim();
    };

    try {
      try {
        return await executeRun(allowVisionForSvg, suffix);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          allowVisionForSvg &&
          !controller.signal.aborted &&
          /cannot read images|image/i.test(msg)
        ) {
          allowVisionForSvg = false;
          return await executeRun(false, `${suffix}-text`);
        }
        throw err;
      }
    } catch (err) {
      getLogger().warn("loom_artifact.deck_dedicated_svg_fallback", {
        slideNumber: input.slideNumber,
        suffix,
        error: err instanceof Error ? err.message : String(err),
      });
      return "";
    } finally {
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener("abort", onParentAbort);
    }
  };

  const firstRaw = await invokeOnce("");
  if (!firstRaw) {
    return { slotSpec: input.slotSpec, retried: false, primitiveCount: 0 };
  }

  const firstGate = evaluateStandaloneSvgQuality(firstRaw, input.slideNumber, input.slide.title);
  if (firstGate.ok && firstGate.svg) {
    return {
      svg: firstGate.svg,
      slotSpec: input.slotSpec,
      retried: false,
      primitiveCount: firstGate.primitiveCount,
    };
  }

  // At most ONE targeted retry if the 0ms gate caught a bare/malformed draft.
  if (!input.signal?.aborted && (deadline === undefined || deadline - Date.now() > 6_000)) {
    const retryRaw = await invokeOnce("-retry", firstGate.issues);
    if (retryRaw) {
      const retryGate = evaluateStandaloneSvgQuality(
        retryRaw,
        input.slideNumber,
        input.slide.title,
      );
      if (retryGate.ok && retryGate.svg) {
        return {
          svg: retryGate.svg,
          slotSpec: input.slotSpec,
          retried: true,
          primitiveCount: retryGate.primitiveCount,
        };
      }
      // Accept structurally valid fallback if retry improved primitive density (>= 8)
      if (retryGate.svg && retryGate.primitiveCount >= 8) {
        return {
          svg: retryGate.svg,
          slotSpec: input.slotSpec,
          retried: true,
          primitiveCount: retryGate.primitiveCount,
        };
      }
    }
  }

  // Graceful fallback: accept first structurally valid SVG if it at least has >= 6 primitives & <defs>
  const relaxedFirst = evaluateStandaloneSvgQuality(
    firstRaw,
    input.slideNumber,
    input.slide.title,
    {
      minPrimitives: 6,
    },
  );
  if (relaxedFirst.ok && relaxedFirst.svg) {
    return {
      svg: relaxedFirst.svg,
      slotSpec: input.slotSpec,
      retried: true,
      primitiveCount: relaxedFirst.primitiveCount,
    };
  }

  return { slotSpec: input.slotSpec, retried: true, primitiveCount: firstGate.primitiveCount };
}
