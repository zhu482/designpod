import type { DeckReadingMode } from "@designpod/studio-engine/web-design";
import { buildDeckSpecBlock, DECK_MODES, DECK_STAGE } from "@designpod/studio-engine/web-design";

/** Output-form header for presentation prompts (replaces the old two-sentence description). */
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
    `输出形态：${DECK_STAGE.width}×${DECK_STAGE.height}（16:9）发布会/顶级咨询水准 HTML 演示文稿（${count}），场合密度：${spec.label}。`,
    '结构硬规范：每一页必须使用 `<section class="loom-slide" data-loom-slide="N" data-slide-title="页面标题" data-slide-role="角色" data-slide-archetype="版式原型" data-slide-rhythm="anchor|dense|breathing" data-speaker-notes="演讲备注">` 包裹，内部只有一个 `<div data-loom-slide-root="1" style="width:1280px;height:720px;...">`，页内禁止再嵌套 `<section>`。舞台外壳与翻页脚本按系统指令里的「舞台外壳」原样复制。',
    '视觉与资产硬规范：直接使用 `var(--loom-font-display)` / `var(--loom-font-body)` / `var(--loom-font-mono)`（严禁在 `:root` 中覆写为纯 PingFang/Arial 系统字体）；中文大标题与超大数字优先 `font-weight: 400–500` 靠字号阶差拉张力（禁 `700` 笨重粗黑体）；主动使用 `<i data-loom-icon="lucide:..." data-size="20" data-stroke="1.75"></i>` 图标与按真实比例绘制的内联 `<svg>` 数据图表/架构流图；严禁做出灰白线框稿，也严禁用 CSS `<div>` 拼粗糙机器/建筑简笔画。',
    "内容装不下就拆页，不缩字、不压行距；整套标题同一种语法；屏上不出现演讲者提示与工程黑话，这些进 data-speaker-notes。严禁在幻灯片正文里堆满 `〔姓名〕` `〔能力一〕` `〔待填〕` 这类空壳括号占位符——若是示范稿，用真实自然的高质感示例文案呈现并在页脚轻标「示例 · 单击可改」。",
    buildDeckSpecBlock(input.mode),
  ];
}

/** Streaming image-slot protocol for decks: varied treatments, zero monotonous bordered rectangles. */
export function buildDeckImageSlotProtocol(): string {
  return [
    "[演示文稿配图协议 · 5 种高定视觉形态（拒绝清一色 1px 矩形方框 · 禁止同页重复贴图）]",
    "当前已开启 AI 配图能力：封面与 2～4 个关键叙事/器物/地图/遗址/案例页**务必**声明 3～5 个同世界观配图（整套不超过 5 个，且**同一 `data-loom-img-slot` 严禁在同一页出现两次**）。按画面主角挑选以下 5 种形态之一并在标签上写 `data-loom-treatment`（整套至少混用 2–3 种形态，严禁全套都套 `border:1px solid` 死板矩形框）：",
    '1. **透明抠图悬浮（`data-loom-treatment="cutout"` + `data-loom-cutout="true"`）**：器物/硬件/雕像/孤品原生透明 PNG，去掉外框，配克制 `filter: drop-shadow(...)` 悬空破框。',
    '2. **前后分层叠压（`data-loom-treatment="layered-depth"` + `data-loom-cutout="true"`）**：底景微网格/柔光 → 中层巨型展示标题 → 前景透明抠图主体轻微压过标题边缘，文字层 100% 可编辑。',
    '3. **同底融边出血（`data-loom-treatment="seamless-bleed"` + `data-loom-bg-hex="#..."` + `data-loom-safe-zone="left-50"`）**：图像融入页面底色，加平滑 `mask-image` 羽化渐隐（零边框线）。',
    '4. **建筑感非矩形画幅（`data-loom-treatment="editorial-shape"`）**：拱门（`border-radius: 999px 999px 0 0`）、胶囊、切角 `clip-path` 或半屏贴边纯出血。',
    '5. **版画/地图图版（`data-loom-treatment="illustrated-plate"` + `data-loom-bg-hex="#..."`）**：接管历史疆域地图、建筑遗址与宏大场景，AI 出同底色极简版画并融底，说明文字与地名/部位条目放在图外侧结构化排印（严禁在图上盲贴 `position: absolute` 覆盖文字，严禁手写 `<svg>` 瞎画地图或建筑遗址）。',
    '- `data-loom-aspect` 与容器比例一致；画内零文字零水印；数据图表页、纯架构/时间轴页改用专精 `<svg data-loom-chart="1">` / `<svg data-loom-diagram="1">`。',
  ].join("\n");
}
