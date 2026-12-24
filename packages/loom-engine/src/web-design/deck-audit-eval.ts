import { parsePresentationDeckSlides } from "../surgical-edits.js";
import type { DeckSlideMetrics, DeckTextMetric } from "./deck-audit-script.js";
import type { DeckReadingMode } from "./deck-spec.js";
import {
  countDeckChars,
  DECK_CONTRAST_ERROR,
  DECK_CONTRAST_LARGE_TEXT,
  DECK_CONTRAST_TEXT,
  DECK_MIN_HIERARCHY_RATIO,
  DECK_MODES,
  DECK_STAGE,
  DECK_TEXT_ERROR_PX,
  DECK_TEXT_WARN_PX,
} from "./deck-spec.js";
import type { WebpageAuditIssue } from "./visual-audit.js";

export interface DeckAuditOptions {
  readonly mode?: DeckReadingMode | undefined;
  /** Optional bound `Deck DESIGN.md` so legitimate glass, bold poster display, or brand cards are never falsely vetoed. */
  readonly designSystemMarkdown?: string | undefined;
}

function designSystemPermitsGlass(md?: string): boolean {
  if (!md) return false;
  return /(?:liquid[- ]?glass|glassmorphism|backdrop-filter|frosted|translucent|液态玻璃|毛玻璃|磨砂玻璃|半透明玻璃)/i.test(
    md,
  );
}

function designSystemPermitsBoldDisplay(md?: string): boolean {
  if (!md) return false;
  return /(?:fontWeight\s*:\s*(?:700|800)|font-weight\s*:\s*(?:700|800)|粗黑|特粗|poster[- ]?bold|brutalist|野兽派)/i.test(
    md,
  );
}

function designSystemPermitsCardGrid(md?: string): boolean {
  if (!md) return false;
  return /(?:bento|card[- ]?grid|rounded[- ]?card|卡片网格|圆角卡片|看板卡片)/i.test(md);
}

function issue(
  severity: "error" | "warning",
  code: WebpageAuditIssue["code"],
  slideIndex: number | undefined,
  message: string,
): WebpageAuditIssue {
  const prefix = slideIndex ? `第 ${slideIndex} 页：` : "";
  return {
    severity,
    code,
    message: `${prefix}${message}`,
    viewport: "desktop",
    ...(slideIndex ? { slideIndex } : {}),
  };
}

// ---------------------------------------------------------------------------------------
// Colour math (WCAG 2.x relative luminance)
// ---------------------------------------------------------------------------------------

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: readonly [number, number, number]): number {
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** Contrast of a (possibly translucent) foreground over an opaque background. */
export function contrastRatio(
  fg: readonly [number, number, number, number],
  bg: readonly [number, number, number],
): number {
  const a = Math.max(0, Math.min(1, fg[3]));
  const blended: [number, number, number] = [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
  const l1 = relativeLuminance(blended);
  const l2 = relativeLuminance(bg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

// ---------------------------------------------------------------------------------------
// Rendered metrics evaluation
// ---------------------------------------------------------------------------------------

/** Text rects include font ascent and descent; shrink vertically so tight line-heights are not flagged. */
const GLYPH_INSET = 0.18;

function glyphBox(t: DeckTextMetric): { x: number; y: number; w: number; h: number } {
  return { x: t.x, y: t.y + t.h * GLYPH_INSET, w: t.w, h: t.h * (1 - GLYPH_INSET * 2) };
}

function overlapArea(a: DeckTextMetric, b: DeckTextMetric): number {
  const ga = glyphBox(a);
  const gb = glyphBox(b);
  const w = Math.min(ga.x + ga.w, gb.x + gb.w) - Math.max(ga.x, gb.x);
  const h = Math.min(ga.y + ga.h, gb.y + gb.h) - Math.max(ga.y, gb.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

const FREE_LAYOUT_ROLES = new Set(["cover", "section", "statement", "closing", "image"]);

export function evaluateDeckSlideMetrics(
  slides: readonly DeckSlideMetrics[],
  options: DeckAuditOptions = {},
): WebpageAuditIssue[] {
  const issues: WebpageAuditIssue[] = [];
  const { width: FW, height: FH } = DECK_STAGE;
  const specAllowsGlass = designSystemPermitsGlass(options.designSystemMarkdown);
  const specAllowsBold = designSystemPermitsBoldDisplay(options.designSystemMarkdown);
  const specAllowsCards = designSystemPermitsCardGrid(options.designSystemMarkdown);
  const hasExplicitSpec = Boolean(options.designSystemMarkdown?.trim());

  for (const slide of slides) {
    const n = slide.index;
    const body = slide.texts.filter((t) => !t.footer);
    const totalChars = slide.texts.reduce((sum, t) => sum + t.chars, 0);

    if (totalChars === 0 && slide.media.length === 0 && !slide.hasBackgroundImage) {
      issues.push(issue("error", "deck-empty-slide", n, "整页没有可见文字或图片。"));
      continue;
    }

    if (slide.rootScrollHeight > FH + 2 || slide.rootScrollWidth > FW + 2) {
      issues.push(
        issue(
          "error",
          "deck-overflow",
          n,
          `内容超出 ${FW}×${FH} 舞台被裁切（内容 ${slide.rootScrollWidth}×${slide.rootScrollHeight}）。请拆页，不要缩字。`,
        ),
      );
    }

    const outside = slide.texts.filter(
      (t) => t.x < -2 || t.y < -2 || t.x + t.w > FW + 2 || t.y + t.h > FH + 2,
    );
    if (outside.length > 0) {
      issues.push(
        issue(
          "error",
          "deck-overflow",
          n,
          `${outside.length} 处文字落到画面之外（如「${outside[0]?.text ?? ""}」）。`,
        ),
      );
    }

    const tight = body.filter(
      (t) =>
        t.x >= -2 &&
        t.y >= -2 &&
        t.x + t.w <= FW + 2 &&
        t.y + t.h <= FH + 2 &&
        (t.x < 32 || t.y < 28 || t.x + t.w > FW - 32 || t.y + t.h > FH - 28) &&
        !(slide.role === "cover" && slide.hasBackgroundImage),
    );
    if (tight.length > 0) {
      issues.push(
        issue(
          "warning",
          "deck-edge-tight",
          n,
          `${tight.length} 处文字贴近页边（距边小于 32px），应保持 ${DECK_STAGE.marginX}px 边距。`,
        ),
      );
    }

    if (slide.clipped.length > 0) {
      issues.push(
        issue(
          "error",
          "deck-text-clipped",
          n,
          `${slide.clipped.length} 个容器里的文字被裁切（如「${slide.clipped[0]?.text ?? ""}」）。`,
        ),
      );
    }

    const overlaps: string[] = [];
    const candidates = slide.texts.filter((t) => t.chars >= 2).slice(0, 120);
    for (let a = 0; a < candidates.length && overlaps.length < 4; a += 1) {
      for (let b = a + 1; b < candidates.length; b += 1) {
        const ta = candidates[a];
        const tb = candidates[b];
        if (!ta || !tb) continue;
        const ga = glyphBox(ta);
        const gb = glyphBox(tb);
        const smaller = Math.min(ga.w * ga.h, gb.w * gb.h);
        if (smaller <= 0) continue;
        if (overlapArea(ta, tb) / smaller > 0.3) {
          overlaps.push(`「${ta.text.slice(0, 10)}」与「${tb.text.slice(0, 10)}」`);
          break;
        }
      }
    }
    if (overlaps.length > 0) {
      issues.push(issue("error", "deck-text-overlap", n, `文字互相压住：${overlaps.join("、")}。`));
    }
    if (slide.svgTextOverlaps && slide.svgTextOverlaps.length > 0) {
      issues.push(
        issue(
          "error",
          "deck-text-overlap",
          n,
          `SVG 图表内文字互相重叠：${slide.svgTextOverlaps.join("、")}。`,
        ),
      );
    }
    if (slide.svgTextClipped && slide.svgTextClipped.length > 0) {
      issues.push(
        issue(
          "error",
          "deck-text-clipped",
          n,
          `SVG 图表内文字超出画幅被裁切：${slide.svgTextClipped.join("、")}，请向内收拢坐标或缩短标签。`,
        ),
      );
    }
    if (typeof slide.microTextCount === "number" && slide.microTextCount >= 10) {
      issues.push(
        issue(
          "warning",
          "deck-small-text",
          n,
          `页内堆砌了 ${slide.microTextCount} 处小于 15px 的零碎小字/装饰微标签，画面显得杂乱，请删减无信息增量的装饰小字并恢复呼吸留白。`,
        ),
      );
    }
    if (typeof slide.accentBarCount === "number" && slide.accentBarCount >= 2) {
      issues.push(
        issue(
          hasExplicitSpec ? "warning" : "error",
          "deck-pill-badges",
          n,
          `检测到 ${slide.accentBarCount} 处彩色装饰竖条或顶横条（border-left/border-top 或 SVG 窄彩条），若非设计规范刻意要求请移除并改用留白与字号层级。`,
        ),
      );
    }
    if (
      !specAllowsGlass &&
      typeof slide.frostedGlassCount === "number" &&
      slide.frostedGlassCount >= 2
    ) {
      issues.push(
        issue(
          hasExplicitSpec ? "warning" : "error",
          "deck-pill-badges",
          n,
          `检测到 ${slide.frostedGlassCount} 处磨砂玻璃或半透描边圆角框，若非设计规范明确授权请改用无框排印 + 1px 结构线或实色哑光面块。`,
        ),
      );
    }
    if (
      !specAllowsBold &&
      typeof slide.heavyCjkBoldCount === "number" &&
      slide.heavyCjkBoldCount >= 1
    ) {
      issues.push(
        issue(
          "warning",
          "deck-weak-hierarchy",
          n,
          `中文大标题使用了 700 粗黑体（${slide.heavyCjkBoldCount} 处），默认建议用 400–500 精致字重靠字号反差立层级（海报风规范除外）。`,
        ),
      );
    }
    if (
      !specAllowsCards &&
      typeof slide.borderedBoxCount === "number" &&
      slide.borderedBoxCount >= 4
    ) {
      issues.push(
        issue(
          "warning",
          "deck-weak-hierarchy",
          n,
          `出现 ${slide.borderedBoxCount} 个带全边框矩形盒子（画面显碎、焦点分散）；请拆除多余外框与框套框，让图表直接落底，改用隐形 12 列栅格与 8px 亲密间距排布。`,
        ),
      );
    }
    if (typeof slide.hairlineRuleCount === "number" && slide.hairlineRuleCount >= 7) {
      issues.push(
        issue(
          "warning",
          "deck-weak-hierarchy",
          n,
          `出现 ${slide.hairlineRuleCount} 条分割线（线条过碎切乱页面）；请删减至 ≤2 条，改用留白距离与字阶区分层级。`,
        ),
      );
    }
    if (slide.corruptedMarkup && slide.corruptedMarkup.length > 0) {
      issues.push(
        issue(
          "error",
          "deck-placeholder-text",
          n,
          `检测到补丁结构损坏（${slide.corruptedMarkup.join("、")}），必须回滚或完整恢复 <svg> 外壳并清除补丁标记。`,
        ),
      );
    }
    if (slide.footerOccluded) {
      issues.push(
        issue(
          "error",
          "deck-text-overlap",
          n,
          "底部页脚或页码被图片或右下角播放控制胶囊遮挡，请收短图片底边并在页脚右侧留净 ≥200px 空白。",
        ),
      );
    }

    const tiny = slide.texts.filter((t) => t.fs < DECK_TEXT_ERROR_PX);
    const small = body.filter((t) => t.fs >= DECK_TEXT_ERROR_PX && t.fs < DECK_TEXT_WARN_PX);
    if (tiny.length > 0) {
      const min = Math.min(...tiny.map((t) => t.fs));
      issues.push(
        issue(
          "error",
          "deck-small-text",
          n,
          `${tiny.length} 处文字小于 ${DECK_TEXT_ERROR_PX}px（最小 ${min}px），导出后不可读。`,
        ),
      );
    } else if (small.length > 0) {
      const min = Math.min(...small.map((t) => t.fs));
      issues.push(
        issue(
          "warning",
          "deck-small-text",
          n,
          `${small.length} 处页脚以外的文字小于 ${DECK_TEXT_WARN_PX}px（最小 ${min}px）。`,
        ),
      );
    }

    let worst: { ratio: number; text: string; large: boolean } | undefined;
    for (const t of slide.texts) {
      if (!t.bg || t.chars < 2) continue;
      const ratio = contrastRatio(t.color, t.bg);
      const large = t.fs >= 24 || (t.fs >= 19 && t.fw >= 700);
      const need = large ? DECK_CONTRAST_LARGE_TEXT : DECK_CONTRAST_TEXT;
      if (ratio < need && (!worst || ratio < worst.ratio)) worst = { ratio, text: t.text, large };
    }
    if (worst) {
      const unreadable = worst.ratio < DECK_CONTRAST_ERROR;
      issues.push(
        issue(
          unreadable ? "error" : "warning",
          "low-contrast-text",
          n,
          `「${worst.text.slice(0, 12)}」对比度仅 ${worst.ratio.toFixed(1)}:1（${worst.large ? "大字应不低于 3:1" : "正文应不低于 4.5:1"}）。`,
        ),
      );
    }

    if (slide.media.some((m) => m.broken)) {
      const bad = slide.media.find((m) => m.broken);
      issues.push(
        issue("error", "deck-broken-image", n, `图片加载失败（${bad?.src || "空地址"}）。`),
      );
    }

    if (slide.pills >= 2) {
      issues.push(
        issue(
          "warning",
          "deck-pill-badges",
          n,
          `出现 ${slide.pills} 个行内胶囊标签，请改为纯净无框文字排印。`,
        ),
      );
    }

    const sized = body.filter((t) => t.chars >= 2);
    if (sized.length >= 3) {
      const biggest = Math.max(...sized.map((t) => t.fs));
      const bodySize = median(sized.map((t) => t.fs));
      if (bodySize > 0 && biggest / bodySize < DECK_MIN_HIERARCHY_RATIO) {
        issues.push(
          issue(
            "warning",
            "deck-weak-hierarchy",
            n,
            `标题与正文字号接近（最大 ${biggest}px，正文约 ${bodySize}px），层级不清。`,
          ),
        );
      }
    }

    if (
      !FREE_LAYOUT_ROLES.has(slide.role) &&
      slide.rhythm !== "breathing" &&
      slide.rhythm !== "anchor"
    ) {
      const parts = [
        ...body.map((t) => ({ x: t.x, y: t.y, w: t.w, h: t.h })),
        ...slide.media.map((m) => ({ x: m.x, y: m.y, w: m.w, h: m.h })),
        ...slide.boxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
      ].filter((p) => p.h > 0 && p.w > 0);
      if (parts.length > 0) {
        const top = Math.min(...parts.map((p) => p.y));
        const bottom = Math.max(...parts.map((p) => p.y + p.h));
        const usedY = (Math.min(bottom, FH) - Math.max(top, 0)) / FH;
        if (usedY < 0.45) {
          issues.push(
            issue(
              "warning",
              "deck-hollow-slide",
              n,
              `内容只占画面高度的 ${Math.round(usedY * 100)}%，页面空洞；加内容或改成呼吸页。`,
            ),
          );
        }
      }
    }
  }

  const sizeUse = new Map<number, number>();
  for (const slide of slides) {
    for (const t of slide.texts) {
      if (t.footer || t.chars < 2) continue;
      const key = Math.round(t.fs);
      sizeUse.set(key, (sizeUse.get(key) ?? 0) + 1);
    }
  }
  const recurring = [...sizeUse.entries()].filter(([, count]) => count >= 2).length;
  if (recurring > 8) {
    issues.push(
      issue(
        "warning",
        "deck-type-scale-drift",
        undefined,
        `整套使用了 ${recurring} 档反复出现的字号，建议收敛到 4–5 档加至多 2 个展示字号。`,
      ),
    );
  }

  return issues;
}

// ---------------------------------------------------------------------------------------
// Static (source-level) audit, works without a browser
// ---------------------------------------------------------------------------------------

const PLACEHOLDER_RE =
  /请输入|在这里输入|此处输入|占位文字|示例文字|lorem ipsum|\bTODO\b|\bTBD\b|\bXXX+\b|\{\{[^}]+\}\}/i;
const STOCK_IMAGE_RE =
  /(?:src|url\()\s*=?\s*["']?https?:\/\/(?:[a-z0-9-]+\.)?(?:unsplash\.com|placehold\.co|picsum\.photos|placeholder\.com|via\.placeholder\.com|dummyimage\.com)/i;

function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<([a-z0-9]+)\b[^>]*data-slide-footer[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function attrOf(attrs: string, name: string): string {
  return attrs.match(new RegExp(`${name}=["']([^"']*)["']`, "i"))?.[1]?.trim() ?? "";
}

/** Source-level checks (structure, placeholder text, density, adjacent archetypes). */
export function auditDeckStatic(html: string, options: DeckAuditOptions = {}): WebpageAuditIssue[] {
  const issues: WebpageAuditIssue[] = [];
  const slides = parsePresentationDeckSlides(html);
  const mode = DECK_MODES[options.mode ?? "balanced"];

  if (slides.length === 0) {
    issues.push(
      issue("error", "deck-empty-slide", undefined, "没有找到任何 `data-loom-slide` 幻灯片页。"),
    );
    return issues;
  }

  const sectionOpens = (html.match(/<section\b/gi) ?? []).length;
  if (sectionOpens > slides.length) {
    issues.push(
      issue(
        "error",
        "deck-nested-section",
        undefined,
        `检测到页内嵌套的 <section>（共 ${sectionOpens} 个，幻灯片 ${slides.length} 页），会破坏解析，请改用 <div>。`,
      ),
    );
  }

  let prevArchetype = "";
  for (const slide of slides) {
    const n = slide.index;
    const text = visibleText(slide.bodyHtml);
    const chars = countDeckChars(text);
    const role = attrOf(slide.attrs, "data-slide-role");
    const archetype = attrOf(slide.attrs, "data-slide-archetype");
    const cap = role === "cover" ? mode.coverMaxChars : mode.maxChars;

    if (!attrOf(slide.attrs, "data-slide-title") || !/data-loom-slide-root/i.test(slide.bodyHtml)) {
      issues.push(
        issue(
          "warning",
          "deck-missing-attrs",
          n,
          "缺少 data-slide-title 或根容器 data-loom-slide-root。",
        ),
      );
    }
    if (PLACEHOLDER_RE.test(text)) {
      issues.push(issue("error", "deck-placeholder-text", n, "残留未替换的占位文字。"));
    }
    if (STOCK_IMAGE_RE.test(slide.bodyHtml)) {
      issues.push(
        issue("error", "deck-stock-image", n, "使用了外链占位图（unsplash / placehold 等）。"),
      );
    }
    if (chars > cap * 1.5) {
      issues.push(
        issue(
          "error",
          "deck-over-density",
          n,
          `可见文字约 ${Math.round(chars)} 字，远超${mode.label}上限 ${cap}；请拆页。`,
        ),
      );
    } else if (chars > cap) {
      issues.push(
        issue(
          "warning",
          "deck-over-density",
          n,
          `可见文字约 ${Math.round(chars)} 字，超过${mode.label}上限 ${cap}。`,
        ),
      );
    }
    if (archetype && archetype === prevArchetype) {
      issues.push(
        issue(
          "warning",
          "deck-adjacent-archetype",
          n,
          `与上一页使用同一版式原型「${archetype}」。`,
        ),
      );
    }
    prevArchetype = archetype;
  }
  return issues;
}

// ---------------------------------------------------------------------------------------
// Screenshot selection
// ---------------------------------------------------------------------------------------

/** Picks up to `max` 0-based slide indices: first, last, problem slides, then an even spread. */
export function pickDeckScreenshotIndices(
  count: number,
  max: number,
  priority: readonly number[] = [],
): number[] {
  if (count <= 0 || max <= 0) return [];
  const chosen = new Set<number>();
  const add = (i: number): void => {
    if (i >= 0 && i < count && chosen.size < max) chosen.add(i);
  };
  add(0);
  add(count - 1);
  for (const p of priority) add(p);
  const step = count / max;
  for (let k = 0; chosen.size < max && k < max; k += 1) add(Math.floor(k * step + step / 2));
  for (let i = 0; chosen.size < Math.min(max, count); i += 1) add(i);
  return [...chosen].sort((a, b) => a - b);
}
