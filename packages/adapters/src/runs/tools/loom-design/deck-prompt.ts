import type { DeckReadingMode } from "@designpod/studio-engine/web-design";
import {
  buildDeckSpecBlock,
  DECK_MODES,
  DECK_STAGE,
  loadSlidesMediaMotionExportDirective,
} from "@designpod/studio-engine/web-design";

/** Compact output-form header for presentation prompts (craft rules live in `slides-craft-core.md`). */
export function buildDeckPromptHeader(input: {
  readonly slides?: number | undefined;
  readonly mode: DeckReadingMode;
  readonly hasOutline: boolean;
}): string[] {
  const spec = DECK_MODES[input.mode];
  const count = input.hasOutline
    ? "页数以 <deck-outline> 为准"
    : typeof input.slides === "number" && input.slides >= 2 && input.slides <= 30
      ? `共 ${Math.round(input.slides)} 页`
      : `${spec.defaultSlides.min}～${spec.defaultSlides.max} 页结构完整`;
  return [
    `输出形态：${DECK_STAGE.width}×${DECK_STAGE.height}（16:9）HTML 演示文稿（${count}），场合密度：${spec.label}。`,
    '结构标记：每页使用 `<section class="loom-slide" data-loom-slide="N" data-slide-title="..." data-slide-role="..." data-slide-archetype="..." data-slide-rhythm="anchor|dense|breathing" data-speaker-notes="...">` 包裹唯一 `<div data-loom-slide-root="1" style="width:1280px;height:720px;...">`，禁页内嵌套 `<section>`；视觉皮肤 100% 遵循 `Deck DESIGN.md`，其余工艺细节见系统指令中的核心手册。',
    buildDeckSpecBlock(input.mode),
  ];
}

/**
 * Loads the single-source slide imagery slot protocol directly from
 * `skills/dp-slides-design/references/slides-media-motion-export.md` (§1–§2)
 * instead of maintaining a duplicated TypeScript prose copy.
 */
export function buildDeckImageSlotProtocol(): string {
  const handbook = loadSlidesMediaMotionExportDirective();
  if (handbook) {
    const startIdx = handbook.indexOf("## 1.");
    const endIdx = handbook.indexOf("## 3.");
    const slice =
      startIdx >= 0
        ? (endIdx > startIdx ? handbook.slice(startIdx, endIdx) : handbook.slice(startIdx)).trim()
        : "";
    if (slice) {
      return `[演示文稿配图协议（单一真相源 · slides-media-motion-export.md）]\n${slice}`;
    }
  }
  return '[演示文稿配图协议]\n使用 `<img data-loom-image-prompt="..." data-loom-treatment="cutout|layered-depth|seamless-bleed|editorial-shape|illustrated-plate" data-loom-aspect="16:9|4:3|1:1" alt="..." />` 声明配图（短稿 3–5 张，长稿按页数动态至多 10 张；同一 `data-loom-img-slot` 每页仅 1 次；数据/架构页用 `<svg>`，不混用配图）。';
}
