---
name: dp-svg-craft
description: DesignPod 跨媒介精密矢量与数据图表总导演（薄共用内功 + 按媒介分册）：出版级数据图表、技术架构图、硬件解剖图与精细微图标；100% 绑定当前 DESIGN.md 语义变量，严禁替代真实摄影。
---

# DesignPod SVG Craft — 跨媒介矢量内功（Kernel）

> **分层加载铁律**：本文件为网页与演示文稿共用的唯一矢量底座；执行时按当前媒介只加载对应 1 本分册（[references/web.md](references/web.md) 或 [references/slides.md](references/slides.md)）。

---

## 不可妥协的 4 条矢量红线

1. **严禁替代真实摄影**：只要当前环境具备生图或素材库能力，**严禁手绘大尺寸 SVG（>120px 或复杂插画）冒充产品摄影、人物肖像、地理实景、建筑或氛围主视觉**。
2. **配色 100% 绑定语义变量**：所有描边、填充与渐变必须引用当前激活 `DESIGN.md` 的 CSS 变量（`var(--*)` / `currentColor`），绝不自带割裂配色。
3. **单一光向与四层结构纪律**：
   - 统一主光方向（默认左上 45°）、精准网格对齐、克制字阶与有序微细节（0.5–1px 细网格、清晰折线引出）；杜绝满屏空方框和线条穿字；
   - 复杂图表与图解严格分为 4 个语义图层：`<g data-layer="grid">`（淡基线刻度）→ `<g data-layer="geometry">`（成比例主体与平滑零交叉贝塞尔连线）→ `<g data-layer="accents">`（柔和渐隐/焦点双层圆点）→ `<g data-layer="annotations">`（直接数据标注，线上文字垫页底色块防穿线）。
4. **防 ID 冲突**：每个 `<svg>` 的 `<defs>` 内所有渐变、滤镜与遮罩 ID 必须加局部唯一前缀（网页用 `svg1-`/`chart2-`，PPT 用页码 `sN-`），严禁全局重名碰撞。

---

## 按媒介路由（仅挂载当前唯一分册）

| 当前媒介 | 加载分册 | 核心增量 |
| :--- | :--- | :--- |
| **网页 / 应用界面** | [references/web.md](references/web.md) | 5 类微图标质感栈、交互悬停十字准星图表、`stroke-dashoffset` 描边动效、30° 等轴投影 |
| **演示文稿（PPT 1280×720）** | [references/slides.md](references/slides.md) | 双属性标记、禁画外框与重复大标题（保 PPTX 双击编辑）、5 米后排可读字号与防年份扎堆 |
