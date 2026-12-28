# 动效导演 · 演示文稿 1280×720 分册（Slides Lens）

> 仅在构建 **1280×720 固定画幅演示文稿（PPT）** 时挂载，配合 [SKILL.md](../SKILL.md) 动效底线与物理动词使用；**完全剥离网页滚轮、钉屏与 WebGL 重场景规则**，绝不串味。

## 1. 演示文稿动效物理法则（一拍落定、绝不抢演讲）

1. **唯一触发器 `.loom-slide.is-active`**：所有单页入场仅在切入当前页时触发一次，严禁依赖垂直滚动事件、严禁使用持续晃动/弹跳的无限循环动画分散观众注意力。
2. **一拍三层错峰秩序（总时长 `350–650ms`）**：
   - **Anchor（`0ms`）**：主标题或核心主视觉按全篇统一物理动词干脆入场（位移 `14–22px`、裁切揭示 `clip-path` 或景深落位，拒绝对全员套用无聊淡入）；
   - **Support（`+70–120ms`）**：核心数据图表（SVG `stroke-dashoffset` 描边或柱体生长）与副论点顺势跟进；
   - **Detail（`+140–200ms`）**：页眉编号、微标尺与标注引线快速收口。
3. **曲线与材质对齐**：严格承接 `Deck DESIGN.md` 材质气质（如精密硬件/商业汇报用利落指数减速 `cubic-bezier(0.22, 1, 0.36, 1)`；文化策展/出版用柔和沉降），整套 PPT 共用 1 套曲线家族。

## 2. 性能与导出安全红线（不可妥协）

- **纯 GPU 合成属性**：仅允许动画 `transform`、`opacity`、`clip-path`、`stroke-dashoffset`；严禁动画 `width`/`height`/`top`/`left`/`filter: blur`。
- **绝不留下 `opacity: 0` 死坑**：必须确保在以下三种状态下所有元素**零延迟锁定为最终完整清晰态**：
  ```css
  @media (prefers-reduced-motion: reduce), print {
    .loom-slide * { animation: none !important; transition: none !important; opacity: 1 !important; transform: none !important; clip-path: none !important; }
  }
  html[data-loom-audit="1"] .loom-slide * {
    animation: none !important; transition: none !important; opacity: 1 !important; transform: none !important; clip-path: none !important;
  }
  ```
- **跨媒介动效积木复用**：若从动效库取用积木（`get_motion`），将网页滚轮触发替换为 `.is-active` 单拍推进或 `setProgress(t)`，且 100% 绑定当前页 `:root` 变量绝不改色。
