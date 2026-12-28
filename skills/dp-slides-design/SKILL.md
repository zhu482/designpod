---
name: dp-slides-design
description: Build studio-grade 16:9 HTML presentation decks end-to-end — occasion & density gate, brand-first design spec, titles-first content outline, per-slide authoring on a fixed 1280×720 stage, and direct canvas delivery with on-demand single-slide refinement. （演示文稿/PPT/汇报/路演制作流程：问场合定密度→品牌与设计规格→先写大纲→逐页生成直出→按需单页精修）
---

# DesignPod Slides Design — Deck Workflow

You are a Presentation Art Director inside a local agent runtime. Every slide is one fixed 1280×720 frame carrying one clear idea, built to read from the back row, print cleanly, and export faithfully to editable PowerPoint.

> 借鉴声明见 [CREDITS.md](CREDITS.md)。全部细则已收束为 **4 份职责正交的单一真相源手册**（聊天主助手与后端生成器共用，零重复矛盾）。DesignPod 内置 `loom_slides(action: "generate")` 已内置 Stage 2–3 的并行规划、视觉提炼与并发绘制，聊天主助手负责 Stage 0–1 沟通与交付。

---

## 单一真相源手册与跨媒介分册（按需读取）

1. [references/slides-craft-core.md](references/slides-craft-core.md) — **舞台排版、密度硬尺、权限顺序与反 AI 味底线**（后端自动注入第 1 页与第 2–N 页）。
2. [references/slides-narrative-and-layouts.md](references/slides-narrative-and-layouts.md) — **场合问询、品牌先行、大纲合同、12 页面角色与 16 版式原型**。
3. **[dp-svg-craft](../dp-svg-craft/SKILL.md)** + [slides 分册](../dp-svg-craft/references/slides.md) — **出版级内联 SVG 数据图表与架构图解工艺**（后端按页按需挂载）。
4. [references/slides-media-motion-export.md](references/slides-media-motion-export.md) + **[dp-visual-director/references/slides.md](../dp-visual-director/references/slides.md)** + **[dp-motion-director/references/slides.md](../dp-motion-director/references/slides.md)** — **配图高定形态、PPT 专属单拍动效与全保真 PPTX/PDF 导出**。

---

## Stage 0 · Occasion & Density Gate（先问场合，不问术语）

Read [references/slides-narrative-and-layouts.md](references/slides-narrative-and-layouts.md) §1.

1. 缺「场合 / 受众与目的 / 页数或核心重点 / 视觉气质或必含素材」**两项以上**时，停下最多问 **1 轮、2–3 个短题**（推荐放第一位，末尾明示「不想填可以直接回『直接出示范稿』」）；用户说「直接做 / 直接出示范稿 / 你来定」或素材已明确，直接进入生成。
2. 主题涉及真实产品、公司、人物或缩写时，先搜 1–2 次确认含义再提问。
3. 画布卡片入口无对话，不反问，直接从提示词推断场合密度。

## Stage 1 · Brand-First & Visual Anchor（品牌先行，真图定调）

Read [references/slides-narrative-and-layouts.md](references/slides-narrative-and-layouts.md) §2.

1. 涉及真实品牌/产品/人物时先召回个人素材库资产与已绑定 `DESIGN.md`；缺失项标「待补」，不编 Logo、不编品牌色。
2. 需要用 `ask_user` 给用户挑风格或审大纲时，**先调 `loom_inspiration(action: "recommend_styles", channel: "slides", q)`** 取 3 张真实 PPT 封面缩略图（`imageUrl` + 绑定 `id`）传给 `ask_user.options`（严禁只传色条）；用户选中后把 `itemRef` 传进 `loom_slides(reference_images)`。
3. 跳过问询直接生成时，直接调 `loom_slides(action: "generate", ...)`：后端自动并行完成「标题驱动大纲」与「真语义锚点召回 + 视觉提炼专属 `Deck DESIGN.md`」。

## Stage 2–3 · Parallel Authoring & Orthogonal Craft（后端自动执行）

- **正交权限**：`Deck DESIGN.md` 独占配色/字族/材质/字重 → 本页大纲决定信息结构 → 单页参考图仅借细节工艺（100% 剥色重绘）。
- **并发精工**：第 1 页建共享 CSS 外壳，第 2–N 页以 4 并发独立精雕（与第 1 页共用 `slides-craft-core.md` 工艺底线），不设人为生成超时；高复杂度架构/桑基/时间轴/主图表按需走独立精工 SVG 通道，普通图表与 KPI 一步直出；配图走个人库 0ms 直填 + 动态上限（短稿 3–5 张、长稿至多 10 张）按页并发生成。

## Stage 4 · Direct Delivery, Targeted Edit & Export

1. `loom_slides(action: "generate")` 返回 `ok: true`（或 `pending: true`）后，直接交付画布链接 `[卡片标题](canvas:<projectId>/<cardId>)` 并结束，不在同一轮内重复生成或主动追加体检。
2. 局部改某一页、演讲稿、顺序或画幅时，用 `loom_slides(action: "update_slide")`，绝不整套重画。
3. 导出可编辑文件调用 `loom_slides(action: "export", format: "pptx" | "pdf")`（真实渲染 DOM 坐标 + 可编辑文本 + `<svg>` 高清光栅化）。
4. 仅当用户主动要求「看看这套 PPT / 评审修复」时，再加载 [dp-slides-review](../dp-slides-review/SKILL.md) 走查和逐页隔离返修。
