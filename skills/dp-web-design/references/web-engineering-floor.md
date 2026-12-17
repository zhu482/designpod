# 网页硬工程与中文排版底线（极薄静态前缀 · A/B 双轨共用）

> 本文件作为官网 HTML 生成子模型的极薄静态前缀自动挂载（保留 Prompt Cache），**只管绝不与任何 `DESIGN.md` 冲突的硬工程底线与中文排版纪律**；版式骨架、动效脚本与高阶玩法由 L3 导演按轨道动态编排。

1. **视觉权威优先**：`用户明确要求 ＞ 绑定 DESIGN.md 规范 ＞ 参考图`。严禁强行篡改绑定规范的配色、明暗极性、留白尺度或原生动效；严禁抄袭参考站的品牌名、客户案例或原始文案。
2. **中文排版硬尺**：中文正文 `15–16px`、无单位行高 `1.65–1.75`；中文展示标题优先 `400–500` 字重（防笨重黑体），多行标题行高 `1.2–1.35`（禁硬缩中文字距）；正文与背景对比度 `≥ 4.5:1`（大标题 `≥ 3.0:1`）；数字与价格开启 `font-variant-numeric: tabular-nums`；数字+单位与短按钮加 `white-space: nowrap` 防孤字；移动端输入框 `>= 16px`。
3. **真实业务文案**：所有可见文案严格跟随用户请求语言，使用不整齐的真实数值与具体动作词；严禁 `Lorem ipsum`、`99.9%`、`10,000+`、`张三/李四`、`了解更多` 等假指标与占位词。
4. **图标与媒体边界**：常规图标统一走 `<i data-loom-icon="lucide:..." data-size="18" data-stroke="1.5"></i>`（动态渲染克隆静态 `<template>` 预水合 SVG，严禁 Emoji 充当 UI 图标）；具备生图能力时优先使用个人真实资产或声明 `<img data-loom-image-prompt="..." />` 槽位，严禁手绘 `> 120px` 或 `≥ 8` 图元的大尺寸装饰/人物/产品 SVG，严禁外链 `unsplash.com` / `placehold.co` / `picsum.photos`。
5. **交付硬门槛与工程避坑**：首屏核心内容首帧立即可见（禁 `opacity: 0` 死坑）；禁止 `transition: all`；实现真 `@media (prefers-reduced-motion: reduce)`（归零位移缩放，保留 `120–180ms` 原位 `opacity`）；弹窗打开锁背景滚动并支持 `Escape` 关闭；`390px` 移动端真实重排、外层 `0px` 横向溢出、零运行时 JS 报错。
6. **60fps 流畅度硬铁律**：动画与滚动联动只改 GPU 合成属性（`transform` / `opacity`），严禁在动效或滚动回调里改 `width`/`height`/`top`/`left`/`margin`/`padding` 引发全页重排；`scroll` 监听必加 `{ passive: true }` 并经 `requestAnimationFrame` 节流；禁用 `background-attachment: fixed`、全屏动态 SVG `feTurbulence` 噪点与大面积重度模糊（`blur > 24px` 或 `backdrop-filter` 满屏堆叠）；Canvas/WebGL/粒子动画循环必须配 `IntersectionObserver` 离屏自动暂停。
