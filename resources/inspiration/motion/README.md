# DesignPod Motion Library — 动效积木库入库与检索规范

> **第一性原则：动效是「可换皮、可改触发」的物理动作单元。**
> 视觉风格（极简 / 暗黑 / 杂志 / 瑞士网格）属于 `DESIGN.md` 的皮肤层，使用端（网页 / PPT / 视频 / App）属于触发适配层——**两者均不作为动效库的硬过滤墙**，避免把可改造的高质量动效藏死。

---

## 1. 唯一真相源与 5 个本质不变量标签

每条动效位于 `resources/inspiration/motion/items/<mb-id>/`，包含：
- `template.html`：零外部框架依赖的纯 HTML + CSS + JS 积木（100% 绑定 `DESIGN.md` 语义变量，零硬编码色值，零 `transition: all`，必含 `@media (prefers-reduced-motion: reduce)`；支持时间轴推进的必须暴露 `setProgress(t ∈ [0, 1])`）。
- `meta.json`：结构化检索元数据，核心靠 **5 个换皮也改不掉的本质不变量** + **1 个物理硬门槛** 描述：

| 维度 | 字段 | 标准枚举值 | 决定什么 |
| :--- | :--- | :--- | :--- |
| **① 内容形态** | `content_shape` | `headline-only` / `before-after-pair` / `feature-to-metric-pair` / `multi-item-cards` / `single-hero-media` / `single-kpi-number` / `nav-links-or-icons` / `action-button` / `sortable-list` / `logo-or-gallery-strip` / `metric-series` / `overlay-sheet` | 板块手里装了什么料（AI 最确定的已知条件） |
| **② 叙事动作** | `narrative_jobs` | `prove-contrast` / `reveal-payoff` / `unpack-steps` / `focus-on-detail` / `elevate-number` / `reward-interaction` / `establish-atmosphere` / `organize-items` | 想让观众大脑完成什么理解或交互闭环 |
| **③ 能量档位** | `energy_role` | `signature`（招牌高潮，整页 ≤1） / `choreographed`（主叙事，1~2） / `micro`（克制微动效） | 控制整页/整片的节奏音量，防高潮打架 |
| **④ 物理手感** | `feel` | `crisp`（干脆快门） / `heavy`（沉稳惯性） / `smooth`（顺滑推轨） / `fluid`（温润弹性） / `light`（轻盈呼吸） | 保证一整套作品的运动气质统一 |
| **⑤ 空间占位** | `footprint` | `full-viewport` / `section-block` / `card-unit` / `inline-control` | 区分整屏大戏、独立章节、单卡与行内控件 |
| **唯一硬门槛** | `requires_assets` | `none` / `single-image` / `multi-image` / `cutout-png` / `dual-aligned-image` / `data-series` / `video-frames` | 只有物理素材缺失才硬拦截 |

> **关于 `mediums` 与 `drivers`**：仅作**原生能力说明与弱排序提示**，检索时不做硬拦截（除非调用方显式传 `supports_progress_t: true` 要求严格确定性逐帧时间轴）。

---

## 2. 双层打标与入库验真纪律

未来批量扩库时严禁只凭代码盲猜手感，统一走两层打标闭环：

1. **Layer 1 · 机械静态事实自动校验**（`node scripts/motion-library/build-index.mjs` 强制把关）：
   - 核验 `meta.id` 与目录名一致、5 维枚举全部合法；
   - 核验 `<style>` 零硬编码 hex、零 `transition: all`、必带 `prefers-reduced-motion`；
   - **杜绝自画插画/产品 SVG**：模板与预览宿主严禁手绘装饰性/产品/图表类 `<svg>`（仅允许 `≤ 32px` 极简 UI 图标如 `+` / `×` / 箭头，或 `0×0` 滤镜定义）；凡需要展示产品、建筑、静物、配图，一律使用 `<img>` 槽位配合真实高清摄影图（离线预览自动注入 `preview-assets/` 真实样图）；
   - 核验 `supports_progress_t: true` 时源码确实暴露 `setProgress`；
   - 核验素材声明与模板 DOM 一致（需要 `single-image` / `dual-aligned-image` 的模板必含对应 `<img>` 槽位）。
2. **Layer 2 · 源码 + 真实渲染画面双看打标**：
   - `energy_role`、`feel`、`narrative_jobs`、`use_when` / `avoid_when` 必须结合原版源码曲线与真实浏览器渲染画面（或实录预览）判定；
   - 新入库条目必须先经离线预览（`paper` / `obsidian` / `editorial` 主题）验证零报错、交互不被自动播覆盖，再写入 `index.json`。

---

## 3. AI 的 3 种标准调用方式

1. **整页导演一次性配角（推荐首选）**：`loom_inspiration({ action: "plan_motion_cast", sections: [...], preferred_feel?, diversify? })`
   - AI 提交整页/整套 PPT/视频的板块清单（每个板块标出内容形态、叙事意图或简述与可用素材），引擎自动按「≤1 `signature` + ≤2 `choreographed` + 同手感 `micro`」控死节奏预算、绝不重复 ID，一次返回完整选角表。
2. **按内容形态 + 叙事动作单块精准查**：`loom_inspiration({ action: "search_motion", content_shape?, narrative_job?, energy_role?, feel?, footprint?, available_assets?, q? })`
   - 彻底替代低效的「文字动效 / 开头动效」猜词搜索；若组合条件过严，引擎自动在内存中阶梯软降级兜底，绝不返回 0 条。
3. **无损拉源码装配**：`loom_inspiration({ action: "get_motion", item_id, target?: "html" | "react" | "vue" })`
   - 原样保留核心物理曲线与无障碍兜底，只填真实业务槽位、绑当前 `DESIGN.md` 变量，按需改触发方式（滚轮 / 点击 / `setProgress(t)`）。

---

## 4. 版权合规红线
- 仅允许 **MIT / Apache-2.0 / 原创** 动效入库，每条 `meta.json` 的 `source` 必须如实标注来源与协议。
- 严禁从带再分发禁令的组件库（如 ReactDrops Custom License、ReactBits Commons Clause、Aceternity、Skiper）复制或改写源码。
