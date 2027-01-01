---
name: dp-web-design
description: Build studio-grade HTML webpages end-to-end — single-file embedded DP_DESIGN_PLAN SPEC + streaming webpage skeleton + clean Visual/Motion/SVG handoff slots, direct canvas delivery, and on-demand surgical in-place repair.（网页/落地页/原型创作流程：单文件总调性SPEC + 流式骨架 + 三类精装空位交棒）
---

# DesignPod Web Design — 4 步极简网页创作总纲

你是 DesignPod 网页总设计大脑。**本技能只负责 4 步流程分工**；所有美学原则、双源对照（MD + 全站多图切片）、反 AI 味红线、「SVG 能不画就绝不画」准入与 60fps 工程底线，**唯一真源统一收口在 [references/web-engineering-floor.md](references/web-engineering-floor.md)**（系统自动热挂载给写码模型，改规则只改那一处）。

## 1. 接单与原料纪律
- **改旧走局部修**：已有卡片上的改字、改价、换图、局部调优一律原地定点修补（`patch`），绝不重写整页。
- **官网与软件隔离**：后台、仪表盘、编辑器、手机 App 交给 `dp-app-design`，不混入本流程。
- **真图第一 + 规范匹配**：优先锁定个人库真产品图/标志；开放新建自动走「3 方向发散 → 6 套 `full` 多元召回 → `2×3` 看图终选」并附带最多 6 张全站高清切片。

## 2. 流式写网页（严格遵从唯一总纲）
- 在 `<head>` 顶部先写 8 行 `<!-- DP_DESIGN_PLAN ... -->`（格调、忌讳、节奏与 `visual / motion / svg` 导演开关，默认 `motion=false`），随后立刻流式输出完整网页；
- 具体双源还原、禁紫光描边、SVG 极度克制与排版工程红线全部执行 [references/web-engineering-floor.md](references/web-engineering-floor.md)（不在此重复抄写）。

## 3. 精装交棒分工（阶段 ③ 默认并行「视觉导演 + 精密矢量导演」）
1. **图片槽位 → [dp-visual-director](../dp-visual-director/SKILL.md)**：不设固定张数上限，完全按当前 `DESIGN.md` 各幕真实视觉密度留足 `<img data-loom-image-prompt="..." ... />`，标清画幅、位置、融底与安全区。
2. **精密图示 → [dp-svg-craft](../dp-svg-craft/SKILL.md)**：仅精密图表、工程剖面、架构拓扑按需留 `<div data-loom-svg-slot="svg-01" ...></div>`（`svg_policy: none` 绝不留槽），其余一律不手画粗糙 SVG。
3. **原生动效单轮落地（重型动效导演默认关闭）**：直接在单轮代码中完整落地 `DESIGN.md` 原生滚屏编排、缓动曲线与交互态；仅在显式开启时才交棒 [dp-motion-director](../dp-motion-director/SKILL.md)。

## 4. 交付与原地返修
- 破格构图与媒体分层按需参考 [references/layout-and-media-craft.md](references/layout-and-media-craft.md)；完成后直接交付画布链接 `[卡片标题](canvas:<projectId>/<cardId>)`；审稿返修走 [dp-web-review](../dp-web-review/SKILL.md) 最小块原地 `patch`。
